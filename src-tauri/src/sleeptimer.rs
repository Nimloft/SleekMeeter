//! Sleep timer: after a while, fade the outputs you listen on out, mute them and pause the music.
//!
//! The fade is the last part of the time, so 30 minutes means silence after 30 minutes. Once an
//! output is muted its level goes back to where it was: unmuting is all it takes the next day.
//! Stopping the timer during the fade brings the sound back.

use crate::LockExt;

use crate::vm::{Api, Layout};
use crate::{fades, media, show_osd_text, Settings, Vm};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

pub const MAX_MINUTES: u64 = 600;

struct Timer {
    /// Which start this is: a worker whose timer was stopped or replaced ends by itself.
    id: u64,
    until: Instant,
    minutes: u64,
    /// While fading: the outputs and the level each had.
    fading: Vec<(String, f32)>,
}

static TIMER: Mutex<Option<Timer>> = Mutex::new(None);
static IDS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// `{ on, left (seconds), minutes, fading }`
pub fn status() -> Value {
    match TIMER.locked().as_ref() {
        Some(t) => json!({ "on": true, "minutes": t.minutes, "fading": !t.fading.is_empty(),
            "left": t.until.saturating_duration_since(Instant::now()).as_secs() }),
        None => json!({ "on": false }),
    }
}

fn tell(app: &AppHandle) {
    let _ = app.emit("sleep-timer", status());
}

/// The outputs to fade: the one that was chosen, or every hardware output.
fn outputs(bus: &str, edition: i32) -> Vec<String> {
    let l = Layout::for_edition(edition);
    let one = (0..l.buses())
        .map(|j| format!("Bus[{j}]"))
        .find(|k| k == bus);
    match one {
        Some(k) => vec![k],
        None => (0..l.hw_buses).map(|j| format!("Bus[{j}]")).collect(),
    }
}

/// How long the fade is, never longer than half the timer.
fn fade_for(secs: u64, minutes: u64) -> Duration {
    Duration::from_secs(secs.clamp(1, 300).min(minutes * 30))
}

pub fn start(app: &AppHandle, minutes: u64) -> Result<(), String> {
    if !(1..=MAX_MINUTES).contains(&minutes) {
        return Err(format!("Choose between 1 and {MAX_MINUTES} minutes"));
    }
    if app.state::<Vm>().api.is_none() {
        return Err("Voicemeeter isn't running".into());
    }
    stop_quietly(app);
    let id = IDS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let until = Instant::now() + Duration::from_secs(minutes * 60);
    *TIMER.locked() = Some(Timer { id, until, minutes, fading: Vec::new() });
    log_info!("Sleep timer: {minutes} minutes");
    tell(app);
    let app = app.clone();
    std::thread::spawn(move || run(&app, id, until, minutes));
    Ok(())
}

/// Wait until `until`. False: the timer was stopped, or started again.
fn wait(id: u64, until: Instant) -> bool {
    loop {
        if TIMER.locked().as_ref().map(|t| t.id) != Some(id) {
            return false;
        }
        let left = until.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return true;
        }
        std::thread::sleep(left.min(Duration::from_millis(250)));
    }
}

fn run(app: &AppHandle, id: u64, until: Instant, minutes: u64) {
    let s = app.state::<Settings>().0.locked()["sleepTimer"].clone();
    let fade = fade_for(s["fadeSecs"].as_u64().unwrap_or(60), minutes);
    if !wait(id, until - fade) {
        return;
    }
    let vm = app.state::<Vm>();
    let Some(api) = vm.api.clone() else { return };
    let edition = api.edition().unwrap_or(2);
    // Read now, not at the start: the bus and its level may have changed since.
    let s = app.state::<Settings>().0.locked()["sleepTimer"].clone();
    let list: Vec<(String, f32)> = outputs(s["bus"].as_str().unwrap_or(""), edition)
        .into_iter()
        .filter(|k| !api.get_bool(&format!("{k}.Mute")))
        .filter_map(|k| api.get_float(&format!("{k}.Gain")).map(|g| (k, g)))
        .collect();
    {
        let mut t = TIMER.locked();
        match t.as_mut().filter(|t| t.id == id) {
            Some(t) => t.fading = list.clone(),
            None => return,
        }
    }
    tell(app);
    show_osd_text(app, "Sleep timer", "Fading out", true, "speaker");
    for (key, _) in &list {
        if let Err(e) = fades::glide_over(app, &api, key, -60.0, fade.as_millis() as u64) {
            log_warn!("Sleep timer: couldn't fade {key}: {e}");
        }
    }
    if !wait(id, until) {
        return;
    }
    // Muted first, so the level going back isn't heard.
    for (key, _) in &list {
        let _ = fades::set_float(app, &api, &format!("{key}.Mute"), 1.0);
    }
    if s["pause"].as_bool().unwrap_or(true) {
        if let Err(e) = media::control("pause") {
            log_info!("Sleep timer: {e}");
        }
    }
    std::thread::sleep(Duration::from_millis(200));
    put_back(app, &api, &list, 0);
    {
        let mut t = TIMER.locked();
        if t.as_ref().map(|t| t.id) == Some(id) {
            *t = None;
        }
    }
    log_info!("Sleep timer: done");
    tell(app);
}

fn put_back(app: &AppHandle, api: &Api, list: &[(String, f32)], ms: u64) {
    for (key, gain) in list {
        let r = if ms == 0 {
            fades::set_float(app, api, &format!("{key}.Gain"), *gain)
        } else {
            fades::glide_over(app, api, key, *gain, ms)
        };
        if let Err(e) = r {
            log_warn!("Sleep timer: couldn't put {key} back: {e}");
        }
    }
}

/// Stop it, bringing back what it had started to fade. Returns whether it was on.
fn stop_quietly(app: &AppHandle) -> bool {
    let Some(t) = TIMER.locked().take() else {
        return false;
    };
    if let Some(api) = app.state::<Vm>().api.clone() {
        put_back(app, &api, &t.fading, 800);
    }
    true
}

pub fn stop(app: &AppHandle) {
    if stop_quietly(app) {
        log_info!("Sleep timer: stopped");
    }
    tell(app);
}

/// Sleekmeeter is quitting: don't leave the outputs half faded.
pub fn release(app: &AppHandle) {
    let Some(t) = TIMER.locked().take() else { return };
    if let Some(api) = app.state::<Vm>().api.clone() {
        put_back(app, &api, &t.fading, 0);
    }
}

/// The shortcut: start it, or stop it if it's on. `target` is the number of minutes.
pub fn toggle(app: &AppHandle, target: &str) -> Result<(), String> {
    if TIMER.locked().is_some() {
        stop(app);
        show_osd_text(app, "Sleep timer", "Off", false, "speaker");
        return Ok(());
    }
    let saved = app.state::<Settings>().0.locked()["sleepTimer"]["minutes"].as_u64();
    let minutes = target.trim().parse().ok().or(saved).unwrap_or(30);
    start(app, minutes)?;
    show_osd_text(app, "Sleep timer", &format!("{minutes} minutes"), true, "speaker");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn it_fades_one_output_or_every_hardware_one() {
        assert_eq!(outputs("Bus[1]", 2), ["Bus[1]"]);
        assert_eq!(outputs("", 2), ["Bus[0]", "Bus[1]", "Bus[2]"]);
        // An output this edition doesn't have: all of them, rather than none.
        assert_eq!(outputs("Bus[7]", 1), ["Bus[0]"]);
    }

    #[test]
    fn the_fade_fits_in_the_timer() {
        assert_eq!(fade_for(60, 30), Duration::from_secs(60));
        assert_eq!(fade_for(60, 1), Duration::from_secs(30));
        assert_eq!(fade_for(0, 30), Duration::from_secs(1));
    }
}
