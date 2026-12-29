//! The in-game mixer: hold a shortcut and a small mixer shows over the game, let go and it's gone.
//!
//! The window never takes the focus and lets clicks through, so the game carries on underneath.
//! While it's open the mouse wheel turns the chosen channel up and down, left and right click choose
//! another and the middle button mutes; the game doesn't get those. The arrow keys and a gamepad's
//! D-pad and A work too, and those the game does see. All of it is read here and the page
//! (gamemix.html) only draws. It can't show over a game in exclusive fullscreen: nothing can
//! without changing the game.

use crate::{
    appctl, appvol, bgmute, buttons, channel_name, fades, osd_memory, recover, settings, window_shown_or_hidden, LockExt,
    Settings, Vm,
};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

pub const LABEL: &str = "gamemix";
const SIZE: (f64, f64) = (1024.0, 250.0);
/// As many channels as fit, with the app in front beside them.
const MOST: usize = 10;
const STEP_DB: f32 = 2.0;
/// The app in front: what it's called among the channels, and its step in percent.
const APP: &str = "App";
const STEP_APP: f32 = 5.0;
/// A release that never arrives (the PC locked, a game took the keys) doesn't leave it up.
const LONGEST: Duration = Duration::from_secs(60);

static OPEN: AtomicBool = AtomicBool::new(false);
/// Which opening this is: an older one's thread stops when it changes.
static TURN: AtomicU64 = AtomicU64::new(0);
/// The channel chosen last time, chosen again next time.
static CHOSEN: Mutex<Option<String>> = Mutex::new(None);
/// The app you're using, when it has sound.
#[derive(Clone, Debug, PartialEq)]
struct Front {
    exe: String,
    name: String,
    volume: f32,
    mute: bool,
}
/// With when it was last changed here: what Windows says is a moment behind that.
static FRONT: Mutex<(Option<Front>, Option<Instant>)> = Mutex::new((None, None));

/// What the mouse did since the loop last looked: wheel notches, channels to move, mutes.
static WHEEL: AtomicI32 = AtomicI32::new(0);
static MOVES: AtomicI32 = AtomicI32::new(0);
static MUTES: AtomicI32 = AtomicI32::new(0);

pub fn is_open() -> bool {
    OPEN.load(Ordering::Relaxed)
}

/// Whether a shortcut opens it. Only then is its window kept ready.
fn wanted(app: &AppHandle) -> bool {
    app.state::<Settings>().0.locked()["hotkeys"]
        .as_array()
        .is_some_and(|l| l.iter().any(|h| h["action"] == "gamemixer"))
}

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        return Ok(w);
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|c| c.label == LABEL)
        .cloned()
        .ok_or("no in-game mixer window in the config")?;
    let w = tauri::WebviewWindowBuilder::from_config(app, &config)
        .and_then(|b| b.build())
        .map_err(|e| e.to_string())?;
    recover::watch(&w);
    let _ = w.set_ignore_cursor_events(true);
    osd_memory(&w, true);
    Ok(w)
}

/// Have the window ready while a shortcut opens it, and close it when none does. Run every few
/// seconds by the window janitor.
pub fn reconcile(app: &AppHandle) {
    let want = wanted(app);
    if want {
        if let Err(e) = window(app) {
            log_error!("Couldn't make the in-game mixer's window: {e}");
        }
    } else if !is_open() {
        if let Some(w) = app.get_webview_window(LABEL) {
            let _ = w.destroy();
        }
    }
}

/// The channels to show: what the mixer shows, in its order, without the ones not in use.
fn channels(s: &Value, snap: &Value) -> Vec<(&'static str, usize)> {
    let mut out = Vec::new();
    for (kind, list) in [("strip", "strips"), ("bus", "buses")] {
        let n = snap[list].as_array().map_or(0, Vec::len);
        let mut order: Vec<usize> = s["order"][kind]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_u64().map(|v| v as usize))
            .filter(|i| *i < n)
            .collect();
        order.extend((0..n).filter(|i| !order.contains(i)).collect::<Vec<_>>());
        let layout = crate::Layout::for_edition(snap["edition"].as_i64().unwrap_or(2) as i32);
        let hw = if kind == "strip" {
            layout.hw_strips
        } else {
            layout.hw_buses
        };
        out.extend(
            order
                .into_iter()
                .filter(|i| s["appearance"][format!("{kind}-{i}")]["hidden"] != true)
                .filter(|i| *i >= hw || !snap[list][*i]["device"].as_str().unwrap_or("").is_empty())
                .map(|i| (kind, i)),
        );
    }
    out.truncate(MOST);
    out
}

fn prefix(kind: &str, i: usize) -> String {
    if kind == "strip" {
        format!("Strip[{i}]")
    } else {
        format!("Bus[{i}]")
    }
}

/// Which channel is chosen after moving `by` from `now`, going round at the ends.
fn chosen_after(list: &[String], now: Option<&str>, by: i32) -> Option<usize> {
    if list.is_empty() {
        return None;
    }
    let at = now
        .and_then(|n| list.iter().position(|p| p == n))
        .unwrap_or(0) as i32;
    Some((at + by).rem_euclid(list.len() as i32) as usize)
}

/// The shortcut went down.
pub fn press(app: &AppHandle) {
    open(app, LONGEST);
}

/// Show it for a few seconds, from Settings.
pub fn try_it(app: &AppHandle) {
    open(app, Duration::from_secs(8));
}

/// The shortcut came up, or the shortcuts changed.
pub fn close() {
    OPEN.store(false, Ordering::SeqCst);
}

fn open(app: &AppHandle, longest: Duration) {
    if OPEN.swap(true, Ordering::SeqCst) {
        return; // Windows repeats a held key
    }
    let turn = TURN.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    std::thread::spawn(move || {
        let w = match window(&app) {
            Ok(w) => w,
            Err(e) => {
                log_error!("Couldn't open the in-game mixer: {e}");
                close();
                return;
            }
        };
        run(&app, &w, turn, longest);
        // Opened again already: the new one keeps the window up.
        if TURN.load(Ordering::SeqCst) == turn && !is_open() {
            let _ = w.hide();
            osd_memory(&w, true);
            window_shown_or_hidden();
        }
    });
}

/// Keep FRONT right while this opening lasts. Not on the thread that reads the mouse: reading
/// every app's sound takes long enough to make the pointer stick.
fn watch_front(turn: u64) {
    std::thread::spawn(move || {
        while is_open() && TURN.load(Ordering::SeqCst) == turn {
            let rows = appvol::list().unwrap_or_default();
            let tree = crate::apps::process_tree();
            let exe = appctl::front_pid(&tree).and_then(|p| appctl::app_of(&rows, &tree, p));
            let now = rows.iter().find(|r| r["exe"].as_str() == exe.as_deref()).map(|r| Front {
                exe: exe.clone().unwrap_or_default(),
                name: r["name"].as_str().unwrap_or_default().to_string(),
                volume: appctl::volume_of(r),
                mute: r["mute"] == true,
            });
            let mut front = FRONT.locked();
            let same = front.0.as_ref().map(|f| &f.exe) == now.as_ref().map(|f| &f.exe);
            if !same || front.1.is_none_or(|t| t.elapsed() > Duration::from_millis(900)) {
                front.0 = now;
            }
            drop(front);
            std::thread::sleep(Duration::from_millis(400));
        }
    });
}

/// Turn the app in front by `wheel` notches, and mute or unmute it.
fn change_front(app: &AppHandle, wheel: i32, mutes: i32) {
    let mut front = FRONT.locked();
    let Some(f) = front.0.as_mut() else { return };
    if wheel != 0 {
        f.volume = (f.volume + wheel as f32 * STEP_APP).clamp(0.0, 100.0);
        appctl::turn(app, &f.exe, appctl::Turn::Set(f.volume), false);
    }
    if mutes % 2 != 0 {
        f.mute = !f.mute;
        let (app, exe, mute) = (app.clone(), f.exe.clone(), f.mute);
        std::thread::spawn(move || {
            bgmute::forget(&app, &exe, false, true);
            if let Err(e) = appvol::set(&exe, None, Some(mute)) {
                log_warn!("In-game mixer: {e}");
            }
            appvol::invalidate_snapshot();
        });
    }
    front.1 = Some(Instant::now());
}

fn run(app: &AppHandle, w: &WebviewWindow, turn: u64, longest: Duration) {
    for n in [&WHEEL, &MOVES, &MUTES] {
        n.store(0, Ordering::Relaxed);
    }
    *FRONT.locked() = (None, None);
    watch_front(turn);
    place(w);
    osd_memory(w, false);
    let started = Instant::now();
    let mut sent = Value::Null;
    let mut sent_at: Option<Instant> = None;
    let mut keys = Keys::default();
    let _mouse = imp::Mouse::hook();
    let mut shown = false;
    while is_open() && TURN.load(Ordering::SeqCst) == turn {
        if started.elapsed() > longest {
            close();
            break;
        }
        imp::pump(15);
        keys.read();
        act(app);
        let state = state(app);
        // Sent again now and then: a page that has only just loaded missed the first.
        if state != sent || sent_at.is_none_or(|t| t.elapsed() > Duration::from_millis(250)) {
            let _ = app.emit_to(LABEL, "gamemix", &state);
            sent = state;
            sent_at = Some(Instant::now());
        }
        if !shown {
            shown = true;
            let _ = w.show();
            let _ = w.set_always_on_top(true);
            window_shown_or_hidden();
        }
    }
}

/// Do what the mouse, keys and gamepad asked for.
fn act(app: &AppHandle) {
    let (wheel, moves, mutes) = (
        WHEEL.swap(0, Ordering::Relaxed),
        MOVES.swap(0, Ordering::Relaxed),
        MUTES.swap(0, Ordering::Relaxed),
    );
    if wheel == 0 && moves == 0 && mutes == 0 {
        return;
    }
    let vm = app.state::<Vm>();
    let Some(api) = vm.api.clone() else { return };
    let list = prefixes(app);
    let now = CHOSEN.locked().clone();
    let Some(at) = chosen_after(&list, now.as_deref(), moves) else {
        return;
    };
    let key = list[at].clone();
    *CHOSEN.locked() = Some(key.clone());
    if key == APP {
        return change_front(app, wheel, mutes);
    }
    let done = if wheel != 0 {
        fades::nudge(app, &api, &key, wheel as f32 * STEP_DB).map(|_| ())
    } else {
        Ok(())
    };
    let done = done.and_then(|()| {
        if mutes % 2 != 0 {
            fades::toggle_mute(app, &api, &key).map(|_| ())
        } else {
            Ok(())
        }
    });
    if let Err(e) = done {
        log_warn!("In-game mixer: {e}");
    }
}

/// What can be chosen, in order: the channels, then the app in front.
fn names(list: &[(&'static str, usize)], front: bool) -> Vec<String> {
    let app = front.then(|| APP.to_string());
    list.iter().map(|(k, i)| prefix(k, *i)).chain(app).collect()
}

fn prefixes(app: &AppHandle) -> Vec<String> {
    let snap = app.state::<Vm>().last.locked().clone();
    let state = app.state::<Settings>();
    let s = state.0.locked();
    names(&channels(&s, &snap), FRONT.locked().0.is_some())
}

/// Everything the page draws.
fn state(app: &AppHandle) -> Value {
    let snap = app.state::<Vm>().last.locked().clone();
    let store = app.state::<Settings>();
    let s = store.0.locked();
    let list = channels(&s, &snap);
    let front = FRONT.locked().0.clone();
    let names = names(&list, front.is_some());
    let chosen = chosen_after(&names, CHOSEN.locked().as_deref(), 0);
    let mut shown: Vec<Value> = list
        .iter()
        .map(|(kind, i)| {
            let ch = &snap[if *kind == "strip" { "strips" } else { "buses" }][*i];
            let look = &s["appearance"][format!("{kind}-{i}")];
            let (name, own) = channel_name(&snap, kind, *i);
            json!({ "kind": kind, "i": i, "name": name, "own": own, "gain": ch["gain"], "mute": ch["mute"],
                    "icon": look["icon"], "color": look["color"] })
        })
        .collect();
    if let Some(f) = front {
        shown.push(json!({ "kind": "app", "i": 0, "name": f.name, "own": true, "volume": f.volume.round(),
                           "mute": f.mute, "icon": "game", "color": "slate" }));
    }
    json!({ "theme": settings::theme(&s), "language": s["language"].as_str().unwrap_or(""),
            "channels": shown, "chosen": chosen })
}

/// Bottom centre of the screen the game is on.
fn place(w: &WebviewWindow) {
    let (x, y) = imp::foreground_centre().unwrap_or((0, 0));
    let screens = w.available_monitors().unwrap_or_default();
    let on = screens.iter().find(|m| {
        let (p, s) = (m.position(), m.size());
        x >= p.x && y >= p.y && x < p.x + s.width as i32 && y < p.y + s.height as i32
    });
    let Some(m) = on.or(screens.first()) else {
        return;
    };
    let scale = m.scale_factor();
    let width = (SIZE.0 * scale).min(m.size().width as f64);
    let height = SIZE.1 * scale;
    let left = m.position().x as f64 + (m.size().width as f64 - width) / 2.0;
    let top = m.position().y as f64 + m.size().height as f64 - height - 70.0 * scale;
    // Moved first: on a screen with another scale Windows resizes a window as it arrives.
    let _ = w.set_position(PhysicalPosition::new(left as i32, top as i32));
    let _ = w.set_size(PhysicalSize::new(width as u32, height as u32));
}

/// The arrow keys and the gamepad: once as they go down, then repeating while held.
#[derive(Default)]
struct Keys {
    pads: buttons::PadReader,
    held: Vec<(&'static str, Instant)>,
}

impl Keys {
    fn read(&mut self) {
        let mut down = self.pads.held();
        imp::arrows(&mut down);
        self.held.retain(|(k, _)| down.contains(k));
        let now = Instant::now();
        for k in down {
            let (counter, by) = match k {
                "Up" | "PadUp" => (&WHEEL, 1),
                "Down" | "PadDown" => (&WHEEL, -1),
                "Right" | "PadRight" => (&MOVES, 1),
                "Left" | "PadLeft" => (&MOVES, -1),
                "PadA" => (&MUTES, 1),
                _ => continue,
            };
            match self.held.iter_mut().find(|(h, _)| *h == k) {
                None => {
                    self.held.push((k, now + Duration::from_millis(380)));
                    counter.fetch_add(by, Ordering::Relaxed);
                }
                Some((_, next)) if k != "PadA" && now >= *next => {
                    *next = now + Duration::from_millis(110);
                    counter.fetch_add(by, Ordering::Relaxed);
                }
                _ => {}
            }
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::{MOVES, MUTES, WHEEL};
    use std::collections::BTreeSet;
    use std::sync::atomic::{AtomicI32, AtomicU32, Ordering};
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, VK_DOWN, VK_LEFT, VK_RIGHT, VK_UP,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, GetForegroundWindow, GetWindowRect, MsgWaitForMultipleObjects,
        PeekMessageW, SetWindowsHookExW, UnhookWindowsHookEx, HHOOK, MSG, MSLLHOOKSTRUCT,
        PM_REMOVE, QS_ALLINPUT, WH_MOUSE_LL, WM_LBUTTONDOWN, WM_LBUTTONUP, WM_MBUTTONDOWN,
        WM_MBUTTONUP, WM_MOUSEWHEEL, WM_RBUTTONDOWN, WM_RBUTTONUP,
    };

    /// Buttons whose press was kept from the game, so their release is too.
    static TAKEN: AtomicU32 = AtomicU32::new(0);
    /// Part of a notch, from a wheel or touchpad that sends less than one at a time.
    static PART: AtomicI32 = AtomicI32::new(0);

    unsafe extern "system" fn on_mouse(code: i32, what: WPARAM, info: LPARAM) -> LRESULT {
        if code >= 0 {
            let press = |bit: u32, count: &AtomicI32, by: i32| {
                TAKEN.fetch_or(bit, Ordering::Relaxed);
                count.fetch_add(by, Ordering::Relaxed);
                true
            };
            let release = |bit: u32| TAKEN.fetch_and(!bit, Ordering::Relaxed) & bit != 0;
            let ours = match what as u32 {
                WM_MOUSEWHEEL => {
                    let info = unsafe { &*(info as *const MSLLHOOKSTRUCT) };
                    let turned = (info.mouseData >> 16) as i16 as i32;
                    let total = PART.load(Ordering::Relaxed) + turned;
                    PART.store(total % 120, Ordering::Relaxed);
                    WHEEL.fetch_add(total / 120, Ordering::Relaxed);
                    true
                }
                WM_LBUTTONDOWN => press(1, &MOVES, -1),
                WM_RBUTTONDOWN => press(2, &MOVES, 1),
                WM_MBUTTONDOWN => press(4, &MUTES, 1),
                WM_LBUTTONUP => release(1),
                WM_RBUTTONUP => release(2),
                WM_MBUTTONUP => release(4),
                _ => false,
            };
            if ours {
                return 1;
            }
        }
        unsafe { CallNextHookEx(std::ptr::null_mut(), code, what, info) }
    }

    /// Reads the mouse for as long as it's kept, on the thread that made it.
    pub struct Mouse(HHOOK);
    impl Mouse {
        pub fn hook() -> Self {
            TAKEN.store(0, Ordering::Relaxed);
            PART.store(0, Ordering::Relaxed);
            let h =
                unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(on_mouse), std::ptr::null_mut(), 0) };
            if h.is_null() {
                log_warn!("The in-game mixer can't read the mouse; the arrow keys and a gamepad still work");
            }
            Mouse(h)
        }
    }
    impl Drop for Mouse {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe { UnhookWindowsHookEx(self.0) };
            }
        }
    }

    /// Wait a moment. The hook is called while this thread waits for messages.
    pub fn pump(ms: u32) {
        unsafe {
            MsgWaitForMultipleObjects(0, std::ptr::null(), 0, ms, QS_ALLINPUT);
            let mut msg: MSG = std::mem::zeroed();
            while PeekMessageW(&mut msg, std::ptr::null_mut(), 0, 0, PM_REMOVE) != 0 {}
        }
    }

    pub fn arrows(down: &mut BTreeSet<&'static str>) {
        for (vk, name) in [
            (VK_UP, "Up"),
            (VK_DOWN, "Down"),
            (VK_LEFT, "Left"),
            (VK_RIGHT, "Right"),
        ] {
            if unsafe { GetAsyncKeyState(vk as i32) } < 0 {
                down.insert(name);
            }
        }
    }

    pub fn foreground_centre() -> Option<(i32, i32)> {
        let mut r = RECT {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let h = unsafe { GetForegroundWindow() };
        (!h.is_null() && unsafe { GetWindowRect(h, &mut r) } != 0)
            .then_some(((r.left + r.right) / 2, (r.top + r.bottom) / 2))
    }
}

#[cfg(not(windows))]
mod imp {
    use std::collections::BTreeSet;
    pub struct Mouse;
    impl Mouse {
        pub fn hook() -> Self {
            Mouse
        }
    }
    pub fn pump(ms: u32) {
        std::thread::sleep(std::time::Duration::from_millis(ms as u64));
    }
    pub fn arrows(_down: &mut BTreeSet<&'static str>) {}
    pub fn foreground_centre() -> Option<(i32, i32)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shows_what_the_mixer_shows_without_unused_channels() {
        let snap = json!({ "edition": 2,
            "strips": [{ "device": "Mic" }, { "device": "" }, { "device": "" }, {}, {}],
            "buses": [{ "device": "Headphones" }, { "device": "" }, { "device": "" }, {}, {}] });
        let s = json!({ "appearance": { "strip-4": { "hidden": true }, "bus-4": { "hidden": true } }, "order": { "strip": [3, 0, 9] } });
        assert_eq!(
            channels(&s, &snap),
            [("strip", 3), ("strip", 0), ("bus", 0), ("bus", 3)]
        );
    }

    #[test]
    fn choosing_goes_round_and_survives_a_channel_that_went_away() {
        let list = ["Strip[0]", "Strip[3]", "Bus[0]"].map(String::from);
        assert_eq!(chosen_after(&list, None, 0), Some(0));
        assert_eq!(chosen_after(&list, Some("Bus[0]"), 1), Some(0));
        assert_eq!(chosen_after(&list, Some("Strip[0]"), -1), Some(2));
        assert_eq!(chosen_after(&list, Some("Strip[7]"), 0), Some(0));
        assert_eq!(chosen_after(&[], None, 1), None);
        // The app in front is last, and only there when it has sound.
        let list = names(&[("strip", 0), ("bus", 0)], true);
        assert_eq!(list, ["Strip[0]", "Bus[0]", APP]);
        assert_eq!(chosen_after(&list, Some("Strip[0]"), -1), Some(2));
        assert_eq!(chosen_after(&names(&[("strip", 0)], false), Some(APP), 0), Some(0));
    }
}
