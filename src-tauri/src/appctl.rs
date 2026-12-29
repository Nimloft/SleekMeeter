//! One app's volume in Windows from a shortcut, macro, MIDI button or chat command. The target is
//! the app ("spotify.exe"), with a number after it where the action needs one ("spotify.exe:10"),
//! or `FRONT` for whichever app you're using.

use crate::{appvol, show_osd_own_text, LockExt, Settings};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

/// The app in front, instead of one by name.
pub const FRONT: &str = "@front";

/// The actions this does (actions.rs).
pub const KINDS: &[&str] = &["appvolup", "appvoldown", "appvol", "appmute", "appmuteon", "appmuteoff"];

/// Process id → (its parent's id, its program).
pub type Tree = HashMap<u32, (u32, String)>;

/// "spotify.exe:10" → ("spotify.exe", Some(10.0)). Program names can't have a colon.
fn parse(target: &str) -> Option<(&str, Option<f32>)> {
    let (exe, n) = match target.split_once(':') {
        Some((exe, n)) => (exe, Some(n.trim().parse::<f32>().ok().filter(|v| v.is_finite())?)),
        None => (target, None),
    };
    (!exe.trim().is_empty()).then_some((exe.trim(), n))
}

/// What the action makes of an app at `volume` (0-100) and `muted`: the new volume, or mute.
fn change(kind: &str, n: Option<f32>, volume: f32, muted: bool) -> Option<(Option<f32>, Option<bool>)> {
    let step = n.unwrap_or(10.0).abs().clamp(1.0, 100.0);
    Some(match kind {
        "appvolup" => (Some((volume + step).min(100.0)), None),
        "appvoldown" => (Some((volume - step).max(0.0)), None),
        "appvol" => (Some(n?.clamp(0.0, 100.0)), None),
        "appmute" => (None, Some(!muted)),
        "appmuteon" => (None, Some(true)),
        "appmuteoff" => (None, Some(false)),
        _ => return None,
    })
}

fn has_pid(row: &Value, pid: u32) -> bool {
    row["pids"].as_array().is_some_and(|l| l.iter().any(|p| p.as_u64() == Some(pid.into())))
}

/// Which of the apps with sound (`rows`, from appvol::list) the process `front` belongs to: the
/// same program, or for a WebView2 app the one whose sound comes from a process it started.
pub fn app_of(rows: &[Value], tree: &Tree, front: u32) -> Option<String> {
    let exe = &tree.get(&front)?.1;
    let name = |r: &Value| r["exe"].as_str().map(str::to_string);
    if let Some(r) = rows.iter().find(|r| r["exe"].as_str() == Some(exe) || has_pid(r, front)) {
        return name(r);
    }
    // The app is what started WebView2, not what started the app (Explorer started them all).
    let started = |mut pid: u32| {
        // Process ids are used again, so a chain could go round: stop after a few steps.
        for _ in 0..12 {
            match tree.get(&pid) {
                Some((parent, name)) if name == "msedgewebview2.exe" => pid = *parent,
                Some((_, name)) => return pid == front || name == exe,
                None => return false,
            }
        }
        false
    };
    rows.iter()
        .filter(|r| r["webview"] == true)
        .find(|r| {
            r["pids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_u64)
                .any(|p| started(p as u32))
        })
        .and_then(name)
}

/// The process whose window is in front. A Store app's window belongs to Windows' own frame
/// program, with the app's window inside it.
#[cfg(windows)]
pub fn front_pid(tree: &Tree) -> Option<u32> {
    use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumChildWindows, GetForegroundWindow, GetWindowThreadProcessId,
    };
    unsafe extern "system" fn inside(h: HWND, out: LPARAM) -> BOOL {
        let found = &mut *(out as *mut (u32, u32));
        let mut pid = 0;
        GetWindowThreadProcessId(h, &mut pid);
        if pid != 0 && pid != found.0 {
            found.1 = pid;
            return 0;
        }
        1
    }
    unsafe {
        let h = GetForegroundWindow();
        if h.is_null() {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(h, &mut pid);
        if pid == 0 {
            return None;
        }
        if tree.get(&pid).is_some_and(|(_, n)| n == "applicationframehost.exe") {
            let mut found = (pid, 0u32);
            EnumChildWindows(h, Some(inside), &mut found as *mut _ as LPARAM);
            if found.1 != 0 {
                pid = found.1;
            }
        }
        Some(pid)
    }
}

#[cfg(not(windows))]
pub fn front_pid(_tree: &Tree) -> Option<u32> {
    None
}

/// The app of `rows` a target means.
fn find<'a>(app: &AppHandle, rows: &'a [Value], wanted: &str) -> Result<&'a Value, &'static str> {
    let exe = if wanted == FRONT {
        let tree = crate::apps::process_tree();
        front_pid(&tree)
            .and_then(|pid| app_of(rows, &tree, pid))
            .ok_or("The app in front isn't playing sound")?
    } else {
        let s = app.state::<Settings>().0.locked().clone();
        crate::settings::renamed(&s, "app", &wanted.to_lowercase(), |n| rows.iter().any(|r| r["exe"] == n))
    };
    rows.iter().find(|r| r["exe"] == exe.as_str()).ok_or("That app isn't playing sound")
}

/// Its volume, 0 to 100. While auto-leveling holds it down, that's the one you gave it.
pub fn volume_of(row: &Value) -> f32 {
    let own = row["exe"].as_str().and_then(crate::autolevel::own);
    own.unwrap_or(row["volume"].as_f64().unwrap_or(100.0) as f32)
}

/// Volume and mute of the apps some MIDI controls are for, for their lights. An app without
/// sound isn't in it.
pub fn states<'a>(app: &AppHandle, targets: impl Iterator<Item = &'a str>) -> HashMap<String, (f32, bool)> {
    let rows = appvol::snapshot().unwrap_or_default();
    let mut out = HashMap::new();
    for t in targets {
        let Some((wanted, _)) = parse(t) else { continue };
        if out.contains_key(t) {
            continue;
        }
        if let Ok(row) = find(app, &rows, wanted) {
            out.insert(t.to_string(), (volume_of(row), row["mute"] == true));
        }
    }
    out
}

/// How a knob, fader or wheel moves an app's volume (0 to 100).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Turn {
    /// By this much.
    By(f32),
    /// To where a fader is, once it has passed the app's volume.
    Fader(f32),
    /// To this.
    Set(f32),
}

/// Two turns that came in while the last one was being done, as one.
fn both(a: Turn, b: Turn) -> Turn {
    match (a, b) {
        (Turn::By(x), Turn::By(y)) => Turn::By(x + y),
        (Turn::Set(x), Turn::By(y)) => Turn::Set((x + y).clamp(0.0, 100.0)),
        _ => b,
    }
}

type Turned = (String, Turn, bool);
static TURNS: Mutex<Option<Sender<Turned>>> = Mutex::new(None);

/// Move an app's volume, on a thread of its own: a knob sends faster than Windows changes it.
/// `overlay`: show the new volume.
pub fn turn(app: &AppHandle, target: &str, by: Turn, overlay: bool) {
    let mut tx = TURNS.locked();
    let tx = tx.get_or_insert_with(|| {
        let (tx, rx) = channel::<Turned>();
        let app = app.clone();
        std::thread::spawn(move || {
            let mut pickups = HashMap::new();
            let mut said = String::new();
            while let Ok(first) = rx.recv() {
                let mut todo = vec![first];
                for t in rx.try_iter() {
                    match todo.iter_mut().find(|x| x.0 == t.0) {
                        Some(x) => *x = (t.0, both(x.1, t.1), t.2),
                        None => todo.push(t),
                    }
                }
                for (target, by, overlay) in todo {
                    let r = turned(&app, &target, by, overlay, &mut pickups);
                    let e = r.err().unwrap_or_default();
                    // Once, not for every step of the knob.
                    if !e.is_empty() && e != said {
                        log_warn!("App volume: {e}");
                    }
                    said = e;
                }
            }
        });
        tx
    });
    let _ = tx.send((target.to_string(), by, overlay));
}

fn turned(
    app: &AppHandle,
    target: &str,
    by: Turn,
    overlay: bool,
    pickups: &mut HashMap<String, crate::midi::Pickup>,
) -> Result<(), String> {
    let (wanted, _) = parse(target).ok_or("Choose an app")?;
    let _busy = BUSY.locked();
    let rows = appvol::list()?;
    let row = find(app, &rows, wanted)?;
    let exe = row["exe"].as_str().unwrap_or_default();
    let now = volume_of(row);
    let want = match by {
        Turn::By(v) => now + v,
        Turn::Set(v) => v,
        Turn::Fader(v) => {
            // Per app: "the app in front" is another one each time. Half, as the limits are in dB.
            let p = pickups.entry(exe.to_string()).or_default();
            if !crate::midi::pick_up(p, v / 2.0, now / 2.0) {
                return Ok(());
            }
            p.set(v.round() / 2.0);
            v
        }
    };
    let want = want.clamp(0.0, 100.0).round();
    if (want - now).abs() >= 0.5 {
        crate::bgmute::forget(app, exe, true, false);
        appvol::set(exe, Some(want), None)?;
        appvol::invalidate_snapshot();
    }
    if overlay {
        show_osd_own_text(app, row["name"].as_str().unwrap_or(exe), &format!("{want} %"), true, "music", true, false);
    }
    Ok(())
}

/// One at a time: holding a key down sends the next step before the last one is done.
static BUSY: Mutex<()> = Mutex::new(());

/// Run one of `KINDS`. Reads every app's sound first, so not on the thread that draws windows.
pub fn perform(app: &AppHandle, kind: &str, target: &str) -> Result<(), String> {
    let (wanted, n) = parse(target).ok_or("Choose an app")?;
    let _busy = BUSY.locked();
    let rows = appvol::list()?;
    let row = find(app, &rows, wanted)?;
    let exe = row["exe"].as_str().unwrap_or_default().to_string();
    let volume = volume_of(row);
    let (volume, mute) = change(kind, n, volume, row["mute"] == true).ok_or("Choose a volume")?;
    // Yours now: coming back to the app doesn't undo it.
    crate::bgmute::forget(app, &exe, volume.is_some(), mute.is_some());
    appvol::set(&exe, volume, mute)?;
    appvol::invalidate_snapshot();
    let name = row["name"].as_str().unwrap_or(&exe);
    let (text, on) = match (volume, mute) {
        (Some(v), _) => (format!("{} %", v.round()), true),
        (_, Some(true)) => ("Muted".to_string(), false),
        _ => ("Unmuted".to_string(), true),
    };
    show_osd_own_text(app, name, &text, on, "music", true, false);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn targets_are_an_app_and_maybe_a_number() {
        assert_eq!(parse("spotify.exe"), Some(("spotify.exe", None)));
        assert_eq!(parse("@front:5"), Some((FRONT, Some(5.0))));
        assert_eq!(parse("my app.webview2.exe:40"), Some(("my app.webview2.exe", Some(40.0))));
        for bad in ["", ":5", "a.exe:", "a.exe:x", "a.exe:NaN"] {
            assert_eq!(parse(bad), None, "{bad}");
        }
    }

    #[test]
    fn volumes_stay_between_silent_and_full() {
        assert_eq!(change("appvolup", None, 95.0, false), Some((Some(100.0), None)));
        assert_eq!(change("appvoldown", Some(25.0), 40.0, false), Some((Some(15.0), None)));
        assert_eq!(change("appvoldown", Some(25.0), 4.0, false), Some((Some(0.0), None)));
        assert_eq!(change("appvol", Some(140.0), 4.0, false), Some((Some(100.0), None)));
        assert_eq!(change("appvol", None, 4.0, false), None);
        assert_eq!(change("appmute", None, 4.0, true), Some((None, Some(false))));
        assert_eq!(change("appmuteon", None, 4.0, true), Some((None, Some(true))));
        assert!(KINDS.iter().all(|k| change(k, Some(1.0), 1.0, false).is_some()));
    }

    #[test]
    fn turns_that_pile_up_become_one() {
        assert_eq!(both(Turn::By(2.0), Turn::By(-6.0)), Turn::By(-4.0));
        assert_eq!(both(Turn::Fader(10.0), Turn::Fader(40.0)), Turn::Fader(40.0));
        assert_eq!(both(Turn::Set(98.0), Turn::By(6.0)), Turn::Set(100.0));
    }

    /// Which app counts as in front now: `cargo test front_on_this_pc -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn front_on_this_pc() {
        let tree = crate::apps::process_tree();
        let rows = appvol::list().unwrap();
        let front = front_pid(&tree);
        println!("front: {:?}", front.and_then(|p| tree.get(&p)));
        println!("its sound: {:?}", front.and_then(|p| app_of(&rows, &tree, p)));
        // Every app with sound is found from its own process.
        for r in rows.iter().filter(|r| r["exe"] != "system sounds") {
            let pid = r["pids"][0].as_u64().unwrap() as u32;
            assert_eq!(app_of(&rows, &tree, pid).as_deref(), r["exe"].as_str());
        }
    }

    #[test]
    fn the_app_in_front_is_found_through_its_own_or_its_webviews_sound() {
        let tree: Tree = [
            (4, 0, "explorer.exe"),
            (10, 4, "chrome.exe"),
            (11, 10, "chrome.exe"),
            (20, 4, "notes.exe"),
            (21, 20, "msedgewebview2.exe"),
            (22, 21, "msedgewebview2.exe"),
            (30, 4, "game.exe"),
        ]
        .into_iter()
        .map(|(pid, parent, exe)| (pid, (parent, exe.to_string())))
        .collect();
        let rows = [
            json!({ "exe": "chrome.exe", "pids": [11] }),
            json!({ "exe": "my notes.webview2.exe", "pids": [22], "webview": true }),
        ];
        let at = |pid| app_of(&rows, &tree, pid);
        assert_eq!(at(10).as_deref(), Some("chrome.exe"));
        assert_eq!(at(20).as_deref(), Some("my notes.webview2.exe"));
        // A silent app, and the desktop, which started everything but is in front of nothing.
        assert_eq!(at(30), None);
        assert_eq!(at(4), None);
        assert_eq!(at(99), None);
    }
}
