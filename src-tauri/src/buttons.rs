//! Mouse buttons and gamepad buttons as shortcuts: "Mouse4", "Ctrl+Mouse5", "PadA", "PadLB+PadX".
//!
//! Windows' own shortcuts (RegisterHotKey) only know keys, so these are looked at 100 times a
//! second, and only while a shortcut uses one or Settings is learning one. Looking changes
//! nothing: the game or app in front still gets the button. Gamepads are read through XInput,
//! which covers Xbox pads and whatever Steam or DS4Windows presents as one.

use crate::LockExt;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Condvar, Mutex};
use tauri::{AppHandle, Emitter};

const MOUSE: [&str; 3] = ["Mouse3", "Mouse4", "Mouse5"];
const MODS: [&str; 4] = ["Ctrl", "Alt", "Shift", "Super"];
/// Gamepad buttons by XInput's bit; the triggers are past the end of those.
const PAD: [(&str, u32); 16] = [
    ("PadUp", 0x0001),
    ("PadDown", 0x0002),
    ("PadLeft", 0x0004),
    ("PadRight", 0x0008),
    ("PadStart", 0x0010),
    ("PadBack", 0x0020),
    ("PadLS", 0x0040),
    ("PadRS", 0x0080),
    ("PadLB", 0x0100),
    ("PadRB", 0x0200),
    ("PadA", 0x1000),
    ("PadB", 0x2000),
    ("PadX", 0x4000),
    ("PadY", 0x8000),
    ("PadLT", 0x1_0000),
    ("PadRT", 0x2_0000),
];

type Chord = BTreeSet<&'static str>;

/// A shortcut made of buttons, or None when it's an ordinary keyboard one.
fn chord(keys: &str) -> Option<Result<Chord, ()>> {
    if !keys.contains("Mouse") && !keys.contains("Pad") || keys.contains("Numpad") {
        return None;
    }
    let mut out = Chord::new();
    for part in keys.split('+').map(str::trim) {
        let known = MOUSE
            .iter()
            .chain(&MODS)
            .chain(PAD.iter().map(|(n, _)| n))
            .find(|n| **n == part);
        match known {
            Some(n) => out.insert(*n),
            None => return Some(Err(())),
        };
    }
    // Ctrl on its own is no shortcut.
    Some(if out.iter().any(|k| !MODS.contains(k)) {
        Ok(out)
    } else {
        Err(())
    })
}

/// Is this shortcut ours rather than Windows'?
pub fn is_buttons(keys: &str) -> bool {
    chord(keys).is_some()
}

struct Shortcut {
    chord: Chord,
    action: Value,
    on: bool,
}

static LIST: Mutex<Vec<Shortcut>> = Mutex::new(Vec::new());
static WAKE: Condvar = Condvar::new();
static LEARNING: AtomicBool = AtomicBool::new(false);

/// Take the shortcuts that use buttons. Returns what's wrong with them, if anything.
pub fn set(hotkeys: &[Value]) -> Vec<String> {
    let mut problems = Vec::new();
    let mut list: Vec<Shortcut> = Vec::new();
    for h in hotkeys {
        let keys = h["keys"].as_str().unwrap_or("").trim();
        match chord(keys) {
            None => {}
            Some(Err(())) => problems.push(format!("{keys} isn't a button Sleekmeeter knows")),
            Some(Ok(c)) if list.iter().any(|s| s.chord == c) => {
                problems.push(format!("{keys} is used twice"));
            }
            Some(Ok(chord)) => list.push(Shortcut {
                chord,
                action: h.clone(),
                on: false,
            }),
        }
    }
    let mut now = LIST.locked();
    // Held while the settings were saved: it's still down, so it isn't pressed again.
    for s in &mut list {
        s.on = now.iter().any(|o| o.chord == s.chord && o.on);
    }
    *now = list;
    WAKE.notify_all();
    problems
}

/// How many button shortcuts are working.
pub fn count() -> usize {
    LIST.locked().len()
}

/// Start or stop learning a gamepad button: what's pressed is sent to the window as
/// "button-learned" once it's let go.
pub fn learn(on: bool) {
    LEARNING.store(on, Ordering::Relaxed);
    WAKE.notify_all();
}

/// Which shortcuts start and end with these buttons held. One that's part of a longer one that's
/// held too (A, while LB and A are) stays quiet.
fn step(list: &mut [Shortcut], held: &Chord) -> Vec<(Value, bool)> {
    let full: Vec<bool> = list.iter().map(|s| s.chord.is_subset(held)).collect();
    let mut out = Vec::new();
    for i in 0..list.len() {
        let longer =
            (0..list.len()).any(|j| full[j] && j != i && list[i].chord.is_subset(&list[j].chord));
        // Once it's going, only letting go ends it: adding a button mustn't cut off a push to talk.
        let on = full[i] && (!longer || list[i].on);
        if on != list[i].on {
            list[i].on = on;
            out.push((list[i].action.clone(), on));
        }
    }
    out
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut pads = imp::Pads::default();
        let mut learned = Chord::new();
        loop {
            let (mouse, pad) = {
                let mut list = LIST.locked();
                while list.is_empty() && !LEARNING.load(Ordering::Relaxed) {
                    list = WAKE.wait(list).unwrap_or_else(|e| e.into_inner());
                }
                let uses = |head: &str| {
                    list.iter()
                        .any(|s| s.chord.iter().any(|k| k.starts_with(head)))
                };
                (uses("Mouse"), uses("Pad"))
            };
            let learning = LEARNING.load(Ordering::Relaxed);
            let mut held = Chord::new();
            if mouse {
                imp::mouse(&mut held);
            }
            if pad || learning {
                pads.read(&mut held);
            }
            if learning {
                let now: Chord = held
                    .iter()
                    .filter(|k| k.starts_with("Pad"))
                    .copied()
                    .collect();
                if !now.is_empty() {
                    learned.extend(now);
                } else if !learned.is_empty() {
                    LEARNING.store(false, Ordering::Relaxed);
                    let keys: Vec<&str> = learned.iter().copied().take(3).collect();
                    let _ = app.emit("button-learned", json!(keys.join("+")));
                    learned.clear();
                }
                // Nothing runs while a button is being learned.
                std::thread::sleep(std::time::Duration::from_millis(10));
                continue;
            }
            learned.clear();
            let events = step(&mut LIST.locked(), &held);
            for (action, on) in events {
                crate::run_shortcut(&app, &action, on);
            }
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    });
}

/// The gamepad buttons down right now, for the in-game mixer (gamemix.rs).
#[derive(Default)]
pub struct PadReader(imp::Pads);

impl PadReader {
    pub fn held(&mut self) -> BTreeSet<&'static str> {
        let mut held = Chord::new();
        self.0.read(&mut held);
        held
    }
}

#[cfg(windows)]
mod imp {
    use super::{Chord, PAD};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_CONTROL, VK_LWIN, VK_MBUTTON, VK_MENU, VK_RWIN, VK_SHIFT, VK_XBUTTON1,
        VK_XBUTTON2,
    };
    use windows_sys::Win32::UI::Input::XboxController::{XInputGetState, XINPUT_STATE};

    pub fn mouse(held: &mut Chord) {
        let down = |vk: u16| unsafe { GetAsyncKeyState(vk as i32) } < 0;
        for (vk, name) in [
            (VK_MBUTTON, "Mouse3"),
            (VK_XBUTTON1, "Mouse4"),
            (VK_XBUTTON2, "Mouse5"),
            (VK_CONTROL, "Ctrl"),
            (VK_MENU, "Alt"),
            (VK_SHIFT, "Shift"),
            (VK_LWIN, "Super"),
            (VK_RWIN, "Super"),
        ] {
            if down(vk) {
                held.insert(name);
            }
        }
    }

    /// Asking for a pad that isn't there is slow, so an empty slot is tried every 3 seconds.
    #[derive(Default)]
    pub struct Pads([Option<Instant>; 4]);

    impl Pads {
        pub fn read(&mut self, held: &mut Chord) {
            for (i, gone) in self.0.iter_mut().enumerate() {
                if gone.is_some_and(|t| t.elapsed() < Duration::from_secs(3)) {
                    continue;
                }
                let mut state: XINPUT_STATE = unsafe { std::mem::zeroed() };
                if unsafe { XInputGetState(i as u32, &mut state) } != 0 {
                    *gone = Some(Instant::now());
                    continue;
                }
                *gone = None;
                let pad = state.Gamepad;
                let bits = pad.wButtons as u32
                    | u32::from(pad.bLeftTrigger > 100) << 16
                    | u32::from(pad.bRightTrigger > 100) << 17;
                for (name, bit) in PAD {
                    if bits & bit != 0 {
                        held.insert(name);
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::Chord;
    pub fn mouse(_held: &mut Chord) {}
    #[derive(Default)]
    pub struct Pads;
    impl Pads {
        pub fn read(&mut self, _held: &mut Chord) {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn list(keys: &[&str]) -> Vec<Shortcut> {
        keys.iter()
            .map(|k| Shortcut {
                chord: chord(k).unwrap().unwrap(),
                action: json!(k),
                on: false,
            })
            .collect()
    }

    #[test]
    fn button_shortcuts_are_told_from_keys() {
        for k in ["Ctrl+Alt+M", "F13", "Ctrl+Numpad4", "MediaPlayPause", ""] {
            assert!(!is_buttons(k), "{k}");
        }
        assert!(matches!(chord("Ctrl+Mouse4"), Some(Ok(c)) if c.len() == 2));
        assert!(matches!(chord("PadLB+PadA"), Some(Ok(_))));
        assert!(matches!(chord("PadZ"), Some(Err(()))));
        assert!(matches!(chord("Mouse4+M"), Some(Err(()))));
    }

    #[test]
    fn the_longer_shortcut_wins_and_holds_last() {
        let mut l = list(&["PadA", "PadLB+PadA", "Mouse4"]);
        let held = |k: &[&'static str]| k.iter().copied().collect::<Chord>();
        let ran = |v: Vec<(Value, bool)>| {
            v.into_iter()
                .map(|(a, on)| format!("{}{}", a.as_str().unwrap(), if on { "+" } else { "-" }))
                .collect::<Vec<_>>()
        };
        assert!(step(&mut l, &held(&["PadLB"])).is_empty());
        assert_eq!(
            ran(step(&mut l, &held(&["PadLB", "PadA"]))),
            ["PadLB+PadA+"]
        );
        assert!(step(&mut l, &held(&["PadLB", "PadA"])).is_empty());
        assert_eq!(ran(step(&mut l, &held(&[]))), ["PadLB+PadA-"]);
        // Running in a game (Shift held) doesn't stop a plain mouse button, and pressing
        // more afterwards doesn't let it go.
        assert_eq!(ran(step(&mut l, &held(&["Shift", "Mouse4"]))), ["Mouse4+"]);
        assert!(step(&mut l, &held(&["Shift", "Ctrl", "Mouse4"])).is_empty());
        assert_eq!(ran(step(&mut l, &held(&["Shift"]))), ["Mouse4-"]);
    }
}
