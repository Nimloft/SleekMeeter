//! Macros: one shortcut, MIDI button, Stream Deck key or chat command that runs several actions
//! in order, with waits between them ("fade the music, mute the mic, load a scene, play a sound").
//!
//! In settings.json: `"macros": [{ "name": "Start the show", "steps": [{ "action": "level",
//! "target": "Strip[3]:-30:2" }, { "action": "wait", "target": "500" }, ...] }]`. Every step but
//! "wait" (milliseconds) is an ordinary action (actions.rs). A macro runs on its own thread.
//! Running it again while it's still going stops it.

use crate::{actions, LockExt, Settings};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// The longest one step may wait.
pub const MAX_WAIT_MS: u64 = 600_000;
const MAX_STEPS: usize = 40;

static RUNNING: Mutex<Option<HashMap<String, Arc<AtomicBool>>>> = Mutex::new(None);

#[derive(Clone, Debug, PartialEq)]
struct Step {
    action: String,
    target: String,
}

/// Actions a macro can't use: another macro (it could call itself for ever) and the two that
/// need a key held down.
fn allowed(action: &str) -> bool {
    !matches!(action, "" | "macro" | "ptt" | "ptm" | "fader")
}

fn steps(settings: &Value, name: &str) -> Option<Vec<Step>> {
    let m = settings["macros"].as_array()?.iter().find(|m| {
        m["name"]
            .as_str()
            .is_some_and(|n| n.trim().eq_ignore_ascii_case(name.trim()))
    })?;
    Some(
        m["steps"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| {
                Some(Step {
                    action: s["action"].as_str()?.to_string(),
                    target: s["target"].as_str().unwrap_or("").to_string(),
                })
            })
            .filter(|s| allowed(&s.action))
            .take(MAX_STEPS)
            .collect(),
    )
}

/// The names of your macros, in order.
pub fn names(settings: &Value) -> Vec<String> {
    settings["macros"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| m["name"].as_str().map(str::to_string))
        .collect()
}

/// The macros running right now.
pub fn running() -> Vec<String> {
    let mut v: Vec<String> = RUNNING
        .locked()
        .as_ref()
        .map(|m| m.keys().cloned().collect())
        .unwrap_or_default();
    v.sort();
    v
}

fn changed(app: &AppHandle) {
    let _ = app.emit("macros-running", json!(running()));
}

/// Wait, but give up at once when the macro is stopped.
fn pause(ms: u64, stop: &AtomicBool) {
    let until = Instant::now() + Duration::from_millis(ms.min(MAX_WAIT_MS));
    while !stop.load(Ordering::Relaxed) {
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return;
        }
        std::thread::sleep(left.min(Duration::from_millis(50)));
    }
}

/// Start a macro, or stop it if it's running.
pub fn run(app: &AppHandle, name: &str) -> Result<(), String> {
    let list = steps(&app.state::<Settings>().0.locked(), name)
        .ok_or_else(|| format!("There's no macro “{name}”"))?;
    if list.is_empty() {
        return Err(format!("The macro “{name}” has no steps yet"));
    }
    let name = name.trim().to_string();
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut running = RUNNING.locked();
        let running = running.get_or_insert_with(HashMap::new);
        if let Some(now) = running.get(&name) {
            now.store(true, Ordering::Relaxed);
            log_info!("Macro {name:?} stopped");
            return Ok(());
        }
        running.insert(name.clone(), stop.clone());
    }
    log_info!("Macro {name:?}: {} steps", list.len());
    crate::show_osd_own_text(app, "Macro", &name, true, "stream", false, true);
    changed(app);
    let app = app.clone();
    std::thread::spawn(move || {
        for (i, s) in list.iter().enumerate() {
            if stop.load(Ordering::Relaxed) {
                break;
            }
            if s.action == "wait" {
                pause(s.target.trim().parse().unwrap_or(0), &stop);
                continue;
            }
            // One step that can't run (a deleted scene, OBS closed) doesn't end the rest.
            if let Err(e) = actions::perform(&app, &s.action, &s.target) {
                log_warn!("Macro {name:?}, step {}: {e}", i + 1);
            }
        }
        if let Some(r) = RUNNING.locked().as_mut() {
            r.remove(&name);
        }
        changed(&app);
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_are_read_and_nested_macros_left_out() {
        let s = json!({ "macros": [
            { "name": "Start", "steps": [
                { "action": "mute", "target": "Strip[0]" }, { "action": "wait", "target": "500" },
                { "action": "macro", "target": "Start" }, { "action": "ptt", "target": "Strip[0]" },
                { "target": "x" }, { "action": "soundstop" }
            ] },
            { "name": "Empty" }
        ] });
        let l = steps(&s, " start ").unwrap();
        assert_eq!(
            l.iter().map(|s| s.action.as_str()).collect::<Vec<_>>(),
            ["mute", "wait", "soundstop"]
        );
        assert_eq!(l[2].target, "");
        assert_eq!(steps(&s, "Empty"), Some(vec![]));
        assert_eq!(steps(&s, "Nope"), None);
        assert_eq!(names(&s), ["Start", "Empty"]);
    }

    #[test]
    fn a_stopped_wait_ends_at_once() {
        let t = Instant::now();
        pause(5000, &AtomicBool::new(true));
        assert!(t.elapsed() < Duration::from_millis(500));
        pause(20, &AtomicBool::new(false));
        assert!(t.elapsed() >= Duration::from_millis(20));
    }
}
