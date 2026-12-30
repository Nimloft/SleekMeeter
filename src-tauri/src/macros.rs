//! Macros: one shortcut, MIDI button, Stream Deck key or chat command that runs several actions
//! in order, with waits between them ("fade the music, mute the mic, load a scene, play a sound").
//!
//! In settings.json: `"macros": [{ "name": "Start the show", "steps": [{ "action": "level",
//! "target": "Strip[3]:-30:2" }, { "action": "wait", "target": "500" }, ...] }]`. Every step but
//! three is an ordinary action (actions.rs): "wait" (milliseconds), "if" (the steps after it only
//! run while its condition is true, see triggers::holds) and "endif" (from here on, always). Two
//! "if"s in a row must both be true; one after other steps starts over. "repeat" runs the lot
//! more than once, 0 until it's stopped.
//!
//! A macro runs on its own thread. Running it again while it's still going stops it. A step that
//! fails doesn't end the rest, but the overlay and the window say which one it was and why.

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
const MAX_REPEAT: u64 = 1000;
/// A macro that repeats without a wait in it still leaves Voicemeeter this long to breathe.
const REPEAT_GAP_MS: u64 = 100;

static RUNNING: Mutex<Option<HashMap<String, Arc<AtomicBool>>>> = Mutex::new(None);

#[derive(Clone, Debug, PartialEq)]
pub struct Step {
    action: String,
    target: String,
}

/// Actions a macro can't use: another macro (it could call itself for ever) and the ones that
/// need a key held down.
fn allowed(action: &str) -> bool {
    !matches!(action, "" | "macro" | "ptt" | "ptm" | "gamemixer" | "fader")
}

/// Actions a cue of the show can't use: moving the show on (showrunner.rs), and the held ones.
pub fn allowed_in_cue(action: &str) -> bool {
    action == "macro" || (action != "cue" && allowed(action))
}

fn find<'a>(settings: &'a Value, name: &str) -> Option<&'a Value> {
    settings["macros"].as_array()?.iter().find(|m| {
        m["name"]
            .as_str()
            .is_some_and(|n| n.trim().eq_ignore_ascii_case(name.trim()))
    })
}

/// The macro's name as you wrote it, however a shortcut or chat command spells it.
fn own_name(settings: &Value, name: &str) -> Option<String> {
    Some(find(settings, name)?["name"].as_str()?.trim().to_string())
}

fn steps(settings: &Value, name: &str) -> Option<Vec<Step>> {
    Some(read_steps(&find(settings, name)?["steps"], allowed))
}

/// `[{ action, target }]` from the settings, without the ones that aren't `allowed`.
pub fn read_steps(list: &Value, allowed: fn(&str) -> bool) -> Vec<Step> {
    list.as_array()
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
        .collect()
}

/// How many times a macro runs: once, a number, or None until it's stopped.
fn repeats(settings: &Value, name: &str) -> Option<u64> {
    let n = settings["macros"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|m| {
            m["name"]
                .as_str()
                .is_some_and(|n| n.trim().eq_ignore_ascii_case(name.trim()))
        })
        .and_then(|m| m["repeat"].as_u64())
        .unwrap_or(1);
    (n > 0).then_some(n.min(MAX_REPEAT))
}

/// Whether the steps that follow run, as "if" and "endif" steps go by.
struct Gate {
    open: bool,
    /// The step before was an "if" too, so the next one adds to it.
    adding: bool,
}

impl Gate {
    fn new() -> Self {
        Gate {
            open: true,
            adding: false,
        }
    }
    fn condition(&mut self, yes: bool) {
        self.open = yes && (self.open || !self.adding);
        self.adding = true;
    }
    fn end(&mut self) {
        *self = Self::new();
    }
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

/// Do one step and wait until it's done, so the next one finds things as this one left them.
fn step(app: &AppHandle, s: &Step, stop: &AtomicBool) -> Result<(), String> {
    match s.action.as_str() {
        // OBS answers whether it worked; a shortcut doesn't wait for that, a macro does.
        "obsscene" | "obsstream" | "obsrecord" | "obsreplay" => {
            crate::obs::control(app, &s.action, &s.target)
        }
        // A scene fades in and would undo a mute or a level set meanwhile.
        "scene" | "scenenext" | "sceneprev" => {
            actions::perform(app, &s.action, &s.target)?;
            crate::fades::scene_settled(stop)
        }
        "morph" => crate::morph::run(app, &s.target, stop),
        _ => actions::perform(app, &s.action, &s.target),
    }
}

/// Do the steps in order until they're done or stopped. `failed` hears which step (from 1) can't
/// run and why; a deleted scene or OBS being closed doesn't end the rest.
pub fn perform(app: &AppHandle, list: &[Step], stop: &AtomicBool, mut failed: impl FnMut(usize, &str)) {
    let mut gate = Gate::new();
    for (i, s) in list.iter().enumerate() {
        if stop.load(Ordering::Relaxed) {
            return;
        }
        let wrong = match s.action.as_str() {
            "endif" => {
                gate.end();
                None
            }
            "if" => {
                let got = crate::triggers::holds(app, &s.target);
                gate.condition(got.as_ref().is_ok_and(|yes| *yes));
                got.err()
            }
            _ => {
                gate.adding = false;
                match s.action.as_str() {
                    _ if !gate.open => None,
                    "wait" => {
                        pause(s.target.trim().parse().unwrap_or(0), stop);
                        None
                    }
                    _ => step(app, s, stop).err(),
                }
            }
        };
        if let Some(e) = wrong {
            failed(i + 1, &e);
        }
    }
}

/// Start a macro, or stop it if it's running.
pub fn run(app: &AppHandle, name: &str) -> Result<(), String> {
    let (list, times, own) = {
        let st = app.state::<Settings>();
        let s = st.0.locked();
        (steps(&s, name), repeats(&s, name), own_name(&s, name))
    };
    let list = list.ok_or_else(|| format!("There's no macro “{name}”"))?;
    if list.is_empty() {
        return Err(format!("The macro “{name}” has no steps yet"));
    }
    let name = own.unwrap_or_else(|| name.trim().to_string());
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
        let mut told = false;
        let mut round = 0;
        while times.is_none_or(|n| round < n) && !stop.load(Ordering::Relaxed) {
            if round > 0 {
                pause(REPEAT_GAP_MS, &stop);
            }
            round += 1;
            perform(&app, &list, &stop, |i, e| {
                log_warn!("Macro {name:?}, step {i}: {e}");
                // Said once a run: a macro that repeats would say it for ever.
                if !told {
                    told = true;
                    let _ = app.emit("macro-error", json!({ "name": name, "step": i, "error": e }));
                    crate::show_osd_alert(&app, &format!("Macro step {i} didn't work"), e, "stream");
                }
            });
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
        assert_eq!(own_name(&s, " sTART "), Some("Start".into()));
        assert_eq!(names(&s), ["Start", "Empty"]);
    }

    #[test]
    fn repeats_and_conditions() {
        let s = json!({ "macros": [{ "name": "A" }, { "name": "B", "repeat": 3 },
            { "name": "C", "repeat": 0 }, { "name": "D", "repeat": 5000000 }] });
        assert_eq!(repeats(&s, "a"), Some(1));
        assert_eq!(repeats(&s, "B"), Some(3));
        assert_eq!(repeats(&s, "C"), None);
        assert_eq!(repeats(&s, "D"), Some(MAX_REPEAT));
        // Two in a row must both be true; one after other steps starts over.
        let mut g = Gate::new();
        g.condition(false);
        g.condition(true);
        assert!(!g.open);
        g.adding = false;
        g.condition(true);
        assert!(g.open);
        g.condition(false);
        assert!(!g.open);
        g.end();
        assert!(g.open && !g.adding);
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
