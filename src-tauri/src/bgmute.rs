//! In the background: apps you picked in Apps → Volumes are muted, or turned down, while another
//! window is in front, and come back when you return to them.
//!
//! Windows remembers an app's mute and volume after it closes, so what Sleekmeeter did is kept in
//! the settings ("bgMutedNow") until it's undone, also after a crash.

use crate::{appctl, appvol, autolevel, LockExt, Settings};
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const EVERY: Duration = Duration::from_millis(250);
/// Apps that open more sound without the window in front changing are found this often.
const LOOK: Duration = Duration::from_secs(3);

/// What was done to an app and isn't undone yet. Volumes are 0 to 100.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Did {
    Muted,
    Down { from: f32, to: f32 },
}

/// What to do to an app now. `Back(None)`: its volume was changed since, so that's kept.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Step {
    Do(Did),
    Unmute,
    Back(Option<f32>),
}

type Ours = BTreeMap<String, Did>;
/// An app and the most it plays at in the background, None for not at all.
type Want = (String, Option<f32>);

static OURS: Mutex<Ours> = Mutex::new(BTreeMap::new());
static QUITTING: AtomicBool = AtomicBool::new(false);
/// Held while apps are being changed, so closing waits for the last one.
static BUSY: Mutex<()> = Mutex::new(());

/// Muted because it's in the background, not by you.
pub fn muted(exe: &str) -> bool {
    OURS.locked().get(exe) == Some(&Did::Muted)
}

/// The volume an app that's turned down here goes back to.
pub fn own(exe: &str) -> Option<f32> {
    match OURS.locked().get(exe) {
        Some(Did::Down { from, .. }) => Some(*from),
        _ => None,
    }
}

/// Give an app that's turned down here another volume to go back to. False if it isn't.
pub fn keep(app: &AppHandle, exe: &str, volume: f32) -> bool {
    match OURS.locked().get_mut(exe) {
        Some(Did::Down { from, .. }) => *from = volume,
        _ => return false,
    }
    remember(app);
    true
}

/// You (or a scene) chose this app's volume or mute: it isn't undone when you come back to it.
pub fn forget(app: &AppHandle, exe: &str, volume: bool, mute: bool) {
    let mut ours = OURS.locked();
    let yours = match ours.get(exe) {
        Some(Did::Muted) => mute,
        Some(Did::Down { .. }) => volume,
        None => false,
    };
    if yours {
        ours.remove(exe);
        drop(ours);
        remember(app);
    }
}

fn wanted(s: &Value) -> Vec<Want> {
    s["bgMute"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .map(|e| {
            let to = s["bgVolume"][e].as_f64().filter(|v| (1.0..100.0).contains(v));
            (e.to_lowercase(), to.map(|v| v as f32))
        })
        .collect()
}

fn to_json(ours: &Ours) -> Value {
    let one = |d: &Did| match d {
        Did::Muted => json!(true),
        Did::Down { from, to } => json!({ "from": from, "to": to }),
    };
    Value::Object(ours.iter().map(|(e, d)| (e.clone(), one(d))).collect::<Map<_, _>>())
}

fn from_json(v: &Value) -> Ours {
    let volume = |v: &Value| v.as_f64().map(|v| v.clamp(0.0, 100.0) as f32);
    v.as_object()
        .into_iter()
        .flatten()
        .filter_map(|(e, d)| {
            let did = match d {
                Value::Bool(true) => Did::Muted,
                _ => Did::Down { from: volume(&d["from"])?, to: volume(&d["to"])? },
            };
            Some((e.clone(), did))
        })
        .collect()
}

fn remember(app: &AppHandle) {
    let ours = to_json(&OURS.locked());
    let state = app.state::<Settings>();
    let mut s = state.0.locked();
    if s["bgMutedNow"] != ours {
        s["bgMutedNow"] = ours;
        let copy = s.clone();
        drop(s);
        let _ = crate::settings::save(&copy);
    }
}

fn undo(did: Did, row: &Value) -> Step {
    match did {
        Did::Muted => Step::Unmute,
        Did::Down { from, to } => {
            let now = row["volume"].as_f64().unwrap_or(0.0) as f32;
            Step::Back(((now - to).abs() <= 1.5).then_some(from))
        }
    }
}

/// What to do now. `done` is, for each app in the background, the processes already dealt with:
/// an app you unmute or turn up by hand there stays that way.
fn decide(
    rows: &[Value],
    front: Option<&str>,
    want: &[Want],
    ours: &Ours,
    done: &mut BTreeMap<String, BTreeSet<u64>>,
) -> Vec<(String, Step)> {
    let mut out = Vec::new();
    for r in rows {
        let Some(exe) = r["exe"].as_str() else { continue };
        let did = ours.get(exe).copied();
        let Some((_, to)) = want.iter().find(|(w, _)| w == exe).filter(|_| front != Some(exe)) else {
            done.remove(exe);
            if let Some(did) = did {
                out.push((exe.to_string(), undo(did, r)));
            }
            continue;
        };
        // It was closed while you chose something else for it: undo the old one first.
        if let Some(did) = did.filter(|d| matches!(d, Did::Muted) != to.is_none()) {
            done.remove(exe);
            out.push((exe.to_string(), undo(did, r)));
            continue;
        }
        let pids: BTreeSet<u64> = r["pids"].as_array().into_iter().flatten().filter_map(Value::as_u64).collect();
        let before = done.insert(exe.to_string(), pids.clone());
        if before.is_some_and(|b| pids.is_subset(&b)) {
            continue;
        }
        let now = r["volume"].as_f64().unwrap_or(0.0) as f32;
        match (to, did) {
            // Muted already: by you, unless it's on the list.
            (None, _) if r["mute"] != true => out.push((exe.to_string(), Step::Do(Did::Muted))),
            // Another process of an app that's down already: the volume to go back to stays.
            (Some(to), Some(Did::Down { from, .. })) => {
                out.push((exe.to_string(), Step::Do(Did::Down { from, to: *to })))
            }
            // Auto-leveling may hold it lower than that now, and would turn it up again.
            (Some(to), _) if now.max(r["own"].as_f64().unwrap_or(0.0) as f32) > *to => {
                out.push((exe.to_string(), Step::Do(Did::Down { from: now, to: *to })))
            }
            _ => {}
        }
    }
    done.retain(|exe, _| rows.iter().any(|r| r["exe"] == exe.as_str()));
    out
}

/// Do it, with auto-leveling waiting: it would take the change for yours.
fn carry_out(app: &AppHandle, moves: Vec<(String, Step)>) {
    if moves.is_empty() {
        return;
    }
    let _level = autolevel::hold();
    for (exe, step) in &moves {
        if let Step::Do(did) = step {
            OURS.locked().insert(exe.clone(), *did);
        }
    }
    // Written down first: a crash in between leaves nothing muted for good.
    remember(app);
    for (exe, step) in moves {
        let (volume, mute) = match step {
            Step::Do(Did::Muted) => (None, Some(true)),
            Step::Do(Did::Down { to, .. }) => (Some(to), None),
            Step::Unmute => (None, Some(false)),
            Step::Back(v) => (v, None),
        };
        let set = if volume.is_none() && mute.is_none() { Ok(()) } else { appvol::set(&exe, volume, mute) };
        match set {
            Err(e) => log_warn!("In the background: {e}"),
            Ok(()) if !matches!(step, Step::Do(_)) => {
                OURS.locked().remove(&exe);
            }
            Ok(()) => {}
        }
    }
    appvol::invalidate_snapshot();
    remember(app);
}

/// Undo everything `which` says. An app that isn't open keeps its place, for when it is.
fn put_back(app: &AppHandle, which: impl Fn(&str, Did) -> bool) -> Vec<String> {
    let ours = OURS.locked().clone();
    let drop: Vec<(String, Did)> = ours.into_iter().filter(|(e, d)| which(e, *d)).collect();
    if drop.is_empty() {
        return Vec::new();
    }
    // Sleekmeeter closes on the thread that draws the windows, where COM runs another way.
    let rows = std::thread::spawn(appvol::list).join().ok().and_then(Result::ok).unwrap_or_default();
    let moves: Vec<(String, Step)> = drop
        .into_iter()
        .filter_map(|(e, d)| {
            let step = undo(d, rows.iter().find(|r| r["exe"] == e.as_str())?);
            Some((e, step))
        })
        .collect();
    let names = moves.iter().map(|(e, _)| e.clone()).collect();
    carry_out(app, moves);
    names
}

/// Sleekmeeter closes: nothing stays muted or turned down because of it.
pub fn release(app: &AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    let _busy = BUSY.locked();
    put_back(app, |_, _| true);
}

/// Undo what isn't wanted any more, or not like this.
fn changed(app: &AppHandle, want: &[Want]) -> Vec<String> {
    let _busy = BUSY.locked();
    put_back(app, |exe, did| {
        !want.iter().any(|(e, to)| {
            e == exe
                && match did {
                    Did::Muted => to.is_none(),
                    Did::Down { to: now, .. } => *to == Some(now),
                }
        })
    })
}

/// Sleekmeeter's own windows in front (the in-game mixer, the tray panel) change
/// nothing, so you can still set an app's volume while you hear it.
fn passing(exe: &str) -> bool {
    exe == "sleekmeeter.exe" || exe.starts_with("voicemeeter")
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        *OURS.locked() = from_json(&app.state::<Settings>().0.locked()["bgMutedNow"]);
        let mut done = BTreeMap::new();
        // The process in front, and the one last acted on.
        let (mut seen, mut acted) = (None, None);
        let mut looked: Option<(Instant, u64)> = None;
        let mut settled = None;
        loop {
            let mut gen = crate::settings::generation();
            let want = wanted(&app.state::<Settings>().0.locked());
            if want.is_empty() && OURS.locked().is_empty() {
                done.clear();
                crate::settings::wait_changed(&mut gen, Duration::from_secs(60));
                continue;
            }
            // Switched off: back on at once, also while Sleekmeeter's own window is in front.
            if settled.replace(gen) != Some(gen) {
                for exe in changed(&app, &want) {
                    done.remove(&exe);
                }
            }
            std::thread::sleep(EVERY);
            if QUITTING.load(Ordering::SeqCst) {
                return;
            }
            let now = window_pid();
            // In front for two looks in a row: Alt+Tab's own window doesn't count.
            let steady = now == seen;
            seen = now;
            let changes = crate::routing::session_changes();
            // Nothing ticked, only an app that closed while muted to put right when it's back.
            let every = if want.is_empty() { LOOK * 5 } else { LOOK };
            let due = looked.is_none_or(|(at, n)| at.elapsed() >= every || n != changes);
            if !steady || (now == acted && !due) {
                continue;
            }
            let tree = crate::apps::process_tree();
            let Some(pid) = appctl::front_pid(&tree) else { continue };
            if tree.get(&pid).is_none_or(|(_, exe)| passing(exe)) {
                continue;
            }
            looked = Some((Instant::now(), changes));
            acted = now;
            let Ok(mut rows) = appvol::list() else { continue };
            for r in &mut rows {
                if let Some(own) = r["exe"].as_str().and_then(autolevel::own) {
                    r["own"] = json!(own);
                }
            }
            let front = appctl::app_of(&rows, &tree, pid);
            let _busy = BUSY.locked();
            if QUITTING.load(Ordering::SeqCst) {
                return;
            }
            let ours = OURS.locked().clone();
            carry_out(&app, decide(&rows, front.as_deref(), &want, &ours, &mut done));
        }
    });
}

/// The process of the window in front, cheaply.
#[cfg(windows)]
fn window_pid() -> Option<u32> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let mut pid = 0;
    unsafe {
        let h = GetForegroundWindow();
        if !h.is_null() {
            GetWindowThreadProcessId(h, &mut pid);
        }
    }
    (pid != 0).then_some(pid)
}

#[cfg(not(windows))]
fn window_pid() -> Option<u32> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Pc {
        want: Vec<Want>,
        ours: Ours,
        done: BTreeMap<String, BTreeSet<u64>>,
        volume: f32,
        mute: bool,
    }
    impl Pc {
        fn new(to: Option<f32>) -> Pc {
            Pc { want: vec![("game.exe".into(), to)], ours: Ours::new(), done: BTreeMap::new(), volume: 80.0, mute: false }
        }
        /// Look with this window in front, and do what it says, as Windows would.
        fn look(&mut self, front: &str, pids: &[u64]) -> Option<Step> {
            let rows = [
                json!({ "exe": "game.exe", "mute": self.mute, "volume": self.volume, "pids": pids }),
                json!({ "exe": "chrome.exe", "mute": false, "volume": 100, "pids": [9] }),
            ];
            let mut moves = decide(&rows, Some(front), &self.want, &self.ours, &mut self.done);
            assert!(moves.len() <= 1);
            let (exe, step) = moves.pop()?;
            assert_eq!(exe, "game.exe");
            match step {
                Step::Do(did) => {
                    match did {
                        Did::Muted => self.mute = true,
                        Did::Down { to, .. } => self.volume = to,
                    }
                    self.ours.insert(exe, did);
                }
                Step::Unmute => {
                    self.mute = false;
                    self.ours.remove(&exe);
                }
                Step::Back(v) => {
                    self.volume = v.unwrap_or(self.volume);
                    self.ours.remove(&exe);
                }
            }
            Some(step)
        }
    }

    #[test]
    fn mutes_behind_another_window_and_unmutes_in_front() {
        let mut pc = Pc::new(None);
        assert_eq!(pc.look("game.exe", &[1]), None);
        assert_eq!(pc.look("chrome.exe", &[1]), Some(Step::Do(Did::Muted)));
        assert_eq!(pc.look("chrome.exe", &[1]), None);
        assert_eq!(pc.look("game.exe", &[1]), Some(Step::Unmute));
        assert!(pc.ours.is_empty() && !pc.mute);
    }

    #[test]
    fn turns_down_behind_another_window_and_back_up_in_front() {
        let mut pc = Pc::new(Some(20.0));
        assert_eq!(pc.look("game.exe", &[1]), None);
        pc.look("chrome.exe", &[1]);
        assert_eq!((pc.volume, pc.mute), (20.0, false));
        // It opens another process, at its old volume: down as well, and still back to 80.
        pc.volume = 80.0;
        pc.look("chrome.exe", &[1, 2]);
        assert_eq!(pc.volume, 20.0);
        pc.look("game.exe", &[1, 2]);
        assert_eq!(pc.volume, 80.0);
        assert!(pc.ours.is_empty());
        // Quieter than that already: left alone.
        pc.volume = 10.0;
        assert_eq!(pc.look("chrome.exe", &[1, 2]), None);
    }

    #[test]
    fn your_own_changes_are_left_alone() {
        // Muted by you before switching away: still muted when you come back.
        let mut pc = Pc::new(None);
        pc.mute = true;
        assert_eq!(pc.look("chrome.exe", &[1]), None);
        assert_eq!(pc.look("game.exe", &[1]), None);
        // Unmuted by you while it's in the background: not muted again, unless it opens another process.
        pc.mute = false;
        assert!(pc.look("chrome.exe", &[1]).is_some());
        pc.mute = false;
        assert_eq!(pc.look("chrome.exe", &[1]), None);
        assert_eq!(pc.look("chrome.exe", &[1, 2]), Some(Step::Do(Did::Muted)));
        // Turned up by you in the background: that volume stays.
        let mut pc = Pc::new(Some(20.0));
        pc.look("chrome.exe", &[1]);
        pc.volume = 55.0;
        assert_eq!(pc.look("chrome.exe", &[1]), None);
        assert_eq!(pc.look("game.exe", &[1]), Some(Step::Back(None)));
        assert_eq!(pc.volume, 55.0);
    }

    #[test]
    fn switching_it_off_or_starting_again_after_a_crash_puts_it_back() {
        for to in [None, Some(20.0)] {
            let mut pc = Pc::new(to);
            pc.look("chrome.exe", &[1]);
            pc.want.clear();
            pc.look("chrome.exe", &[1]);
            assert_eq!((pc.volume, pc.mute, pc.ours.len()), (80.0, false, 0));
            let mut pc = Pc::new(to);
            pc.look("chrome.exe", &[1]);
            pc.ours = from_json(&to_json(&pc.ours));
            pc.done.clear();
            pc.look("game.exe", &[5]);
            assert_eq!((pc.volume, pc.mute, pc.ours.len()), (80.0, false, 0));
        }
    }

    #[test]
    fn another_choice_while_the_app_is_closed_undoes_the_old_one() {
        for (old, new) in [(None, Some(20.0)), (Some(20.0), None)] {
            let mut pc = Pc::new(old);
            pc.look("chrome.exe", &[1]);
            pc.want = vec![("game.exe".into(), new)];
            pc.done.clear();
            // It opens again, still in the background.
            pc.look("chrome.exe", &[2]);
            assert_eq!((pc.volume, pc.mute), (80.0, false));
            pc.look("chrome.exe", &[2]);
            assert_eq!((pc.volume, pc.mute), if new.is_none() { (80.0, true) } else { (20.0, false) });
            pc.look("game.exe", &[2]);
            assert_eq!((pc.volume, pc.mute, pc.ours.len()), (80.0, false, 0));
        }
    }

    #[test]
    fn an_app_auto_leveling_holds_down_is_kept_down() {
        let row = |own| [json!({ "exe": "game.exe", "mute": false, "volume": 15, "own": own, "pids": [1] })];
        let want = [("game.exe".to_string(), Some(20.0))];
        let look = |own| decide(&row(own), None, &want, &Ours::new(), &mut BTreeMap::new());
        assert_eq!(look(80), [("game.exe".to_string(), Step::Do(Did::Down { from: 15.0, to: 20.0 }))]);
        assert_eq!(look(18), []);
    }

    #[test]
    fn settings_say_which_apps_and_how_far_down() {
        let s = json!({ "bgMute": ["Game.exe", "a.exe", "b.exe"], "bgVolume": { "a.exe": 20, "b.exe": 0, "c.exe": 10 } });
        assert_eq!(wanted(&s), [("game.exe".to_string(), None), ("a.exe".to_string(), Some(20.0)), ("b.exe".to_string(), None)]);
        assert!(from_json(&json!(["game.exe"])).is_empty());
    }
}
