//! The show runner: the parts of your stream in order (intro, game, break, outro), each with the
//! things that happen when it starts. One Next button, key or chat command takes you through.
//!
//! In settings.json: `"show": { "cues": [{ "name": "Break", "mins": 5, "auto": true, "note": "Drink
//! something", "steps": [{ "action": "brbon" }] }] }`. Steps are a macro's (macros.rs). `mins` is
//! how long you mean it to take; with `auto` the next cue starts by itself after that.

use crate::{macros, LockExt, Settings};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Two presses this close are one: a cue isn't skipped by a finger that bounces.
const BOUNCE: Duration = Duration::from_millis(400);

struct Live {
    at: usize,
    /// The cue as it was called when it started, to find it again after the list was changed.
    name: String,
    since: Instant,
    began: Instant,
    /// Stops its steps when the next cue starts.
    stop: Arc<AtomicBool>,
}
static LIVE: Mutex<Option<Live>> = Mutex::new(None);

#[derive(Clone, Debug, PartialEq)]
struct Cue {
    name: String,
    mins: f64,
    auto: bool,
}

fn cues(s: &Value) -> Vec<Cue> {
    s["show"]["cues"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| Cue {
            name: c["name"].as_str().unwrap_or("").trim().to_string(),
            mins: c["mins"].as_f64().filter(|m| m.is_finite()).unwrap_or(0.0).clamp(0.0, 1440.0),
            auto: c["auto"] == true,
        })
        .collect()
}

/// Where the show is now: at the same place, or where that cue was moved to.
fn place(list: &[Cue], at: usize, name: &str) -> Option<usize> {
    if list.get(at).is_some_and(|c| c.name == name) {
        return Some(at);
    }
    list.iter().position(|c| c.name == name).or_else(|| (!list.is_empty()).then(|| at.min(list.len() - 1)))
}

/// Where `to` leads from `now`: Ok(None) is the end of the show.
fn towards(list: &[Cue], now: Option<usize>, to: &str) -> Result<Option<usize>, String> {
    if list.is_empty() {
        return Err("Your show has no cues yet: Stream → Show runner".into());
    }
    Ok(match to {
        "" | "next" => match now {
            None => Some(0),
            Some(i) => (i + 1 < list.len()).then_some(i + 1),
        },
        "prev" => now.map(|i| i.saturating_sub(1)),
        "stop" => None,
        _ => match to.strip_prefix('#').and_then(|n| n.parse::<usize>().ok()) {
            Some(n) if (1..=list.len()).contains(&n) => Some(n - 1),
            _ => Some(list.iter().position(|c| c.name.eq_ignore_ascii_case(to.trim())).ok_or_else(|| format!("There's no cue “{to}”"))?),
        },
    })
}

/// Go to the "next" or "prev" cue, "stop" the show, or go to a cue by name or number ("#2").
pub fn go(app: &AppHandle, to: &str) -> Result<Value, String> {
    let s = app.state::<Settings>().0.locked().clone();
    let list = cues(&s);
    let now = Instant::now();
    {
        let mut live = LIVE.locked();
        if matches!(to, "" | "next" | "prev") && live.as_ref().is_some_and(|l| now.duration_since(l.since) < BOUNCE) {
            drop(live);
            return Ok(status(app));
        }
        let at = live.as_ref().and_then(|l| place(&list, l.at, &l.name));
        let next = if to == "stop" && list.is_empty() { None } else { towards(&list, at, to)? };
        let before = live.take();
        if let Some(l) = &before {
            l.stop.store(true, Ordering::Relaxed);
        }
        let Some(i) = next else {
            let ended = before.is_some();
            drop(live);
            if ended {
                log_info!("Show: over");
                crate::show_osd_text(app, "Show", "Over", false, "stream");
            }
            changed(app);
            return Ok(status(app));
        };
        let cue = &list[i];
        let stop = Arc::new(AtomicBool::new(false));
        *live = Some(Live { at: i, name: cue.name.clone(), since: now, began: before.map_or(now, |l| l.began), stop: stop.clone() });
        drop(live);
        log_info!("Show: cue {} of {}, {:?}", i + 1, list.len(), cue.name);
        crate::show_osd_own_text(app, "Show", &cue.name, true, "stream", false, true);
        let steps = macros::read_steps(&s["show"]["cues"][i]["steps"], macros::allowed_in_cue);
        let (app, name) = (app.clone(), cue.name.clone());
        std::thread::spawn(move || {
            let mut told = false;
            macros::perform(&app, &steps, &stop, |n, e| {
                log_warn!("Show, cue {name:?}, step {n}: {e}");
                if !told {
                    told = true;
                    let _ = app.emit("show-error", json!({ "name": name, "step": n, "error": e }));
                    crate::show_osd_alert(&app, &format!("Cue step {n} didn't work"), e, "stream");
                }
            });
        });
    }
    changed(app);
    Ok(status(app))
}

fn changed(app: &AppHandle) {
    let _ = app.emit("show-changed", status(app));
}

/// `{ cues: [{ name, mins }], at, secs, total }`: `at` is null while no show runs.
pub fn status(app: &AppHandle) -> Value {
    let list = cues(&app.state::<Settings>().0.locked());
    let live = LIVE.locked();
    let now = live.as_ref().and_then(|l| Some((place(&list, l.at, &l.name)?, l)));
    json!({
        "cues": list.iter().map(|c| json!({ "name": c.name, "mins": c.mins, "auto": c.auto })).collect::<Vec<_>>(),
        "at": now.as_ref().map(|(i, _)| i),
        "secs": now.as_ref().map(|(_, l)| l.since.elapsed().as_secs()),
        "total": now.as_ref().map(|(_, l)| l.began.elapsed().as_secs()),
    })
}

/// Whether this cue's time is up and the next one starts by itself.
fn due(cue: &Cue, been: Duration) -> bool {
    cue.auto && cue.mins > 0.0 && been.as_secs_f64() >= cue.mins * 60.0
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(500));
        let been = LIVE.locked().as_ref().map(|l| (l.at, l.name.clone(), l.since.elapsed()));
        let Some((at, name, been)) = been else { continue };
        let list = cues(&app.state::<Settings>().0.locked());
        if place(&list, at, &name).is_some_and(|i| due(&list[i], been)) {
            if let Err(e) = go(&app, "next") {
                log_warn!("Show: {e}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn show() -> Vec<Cue> {
        cues(&json!({ "show": { "cues": [{ "name": "Intro", "mins": 2, "auto": true }, { "name": "Game" }, { "name": " Break ", "mins": -5 }] } }))
    }

    #[test]
    fn next_goes_through_the_show_and_ends_it() {
        let l = show();
        assert_eq!(towards(&l, None, "next"), Ok(Some(0)));
        assert_eq!(towards(&l, Some(1), ""), Ok(Some(2)));
        assert_eq!(towards(&l, Some(2), "next"), Ok(None));
        assert_eq!(towards(&l, Some(0), "prev"), Ok(Some(0)));
        assert_eq!(towards(&l, None, "prev"), Ok(None));
        assert_eq!(towards(&l, Some(0), "stop"), Ok(None));
        assert_eq!(towards(&l, None, "break"), Ok(Some(2)));
        assert_eq!(towards(&l, None, "#2"), Ok(Some(1)));
        assert!(towards(&l, None, "Nope").is_err());
        assert!(towards(&[], None, "next").is_err());
    }

    #[test]
    fn it_keeps_its_place_when_the_list_changes() {
        let mut l = show();
        assert_eq!(place(&l, 1, "Game"), Some(1));
        l.remove(0);
        assert_eq!(place(&l, 1, "Game"), Some(0));
        // Renamed or removed: the one in its place.
        assert_eq!(place(&l, 1, "Gone"), Some(1));
        assert_eq!(place(&l, 9, "Gone"), Some(1));
        assert_eq!(place(&[], 0, "Game"), None);
    }

    #[test]
    fn only_a_cue_with_a_time_goes_on_by_itself() {
        let l = show();
        assert!(!due(&l[0], Duration::from_secs(119)) && due(&l[0], Duration::from_secs(120)));
        assert!(!due(&l[1], Duration::from_secs(9999)));
        assert_eq!(l[2].mins, 0.0);
    }

    #[test]
    fn a_cue_can_run_a_macro_but_not_move_the_show_on() {
        assert!(macros::allowed_in_cue("macro") && macros::allowed_in_cue("brbon") && macros::allowed_in_cue("wait"));
        assert!(!macros::allowed_in_cue("cue") && !macros::allowed_in_cue("ptt") && !macros::allowed_in_cue(""));
    }
}
