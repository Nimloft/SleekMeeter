//! Auto-leveling: keeps every app at a similar loudness by turning the loud ones down.
//!
//! Each app's own meter in Windows (its peaks, ten times a second) gives a slow idea of how
//! loud it plays. Its Windows volume then follows, so it lands near the loudness you chose.
//! Windows can't turn an app up past 100%, so quiet apps stay as they are. The volume you set
//! yourself is the most an app ever gets, and it's put back when auto-leveling ends.

use crate::{LockExt, Settings};
use serde_json::json;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// Below this an app is as good as silent, and says nothing about how loud it is.
const FLOOR_DB: f32 = -50.0;
const TICK: f32 = 0.1;

/// One app, over all its sounds.
#[derive(Debug, Clone)]
struct App {
    /// Slow average of its peaks in dB, before its Windows volume.
    loud: Option<f32>,
    heard: f32,
    /// The volume you gave it (0–1), and the one set last.
    own: f32,
    set: f32,
}

impl App {
    fn new(volume: f32) -> App {
        App {
            loud: None,
            heard: 0.0,
            own: volume,
            set: volume,
        }
    }

    /// One tick: its loudest peak now (0–1) and its volume in Windows. Returns a new volume.
    fn tick(&mut self, peak: f32, volume: f32, target: f32) -> Option<f32> {
        if (volume - self.set).abs() > 0.015 {
            // You (or the app) moved it: that's the new most.
            self.own = volume;
            self.set = volume;
        }
        let db = 20.0 * peak.max(1e-6).log10();
        if db > FLOOR_DB {
            self.heard += TICK;
            // Loud things count at once-ish, quiet passages slowly: 1 s up, 6 s down.
            let loud = self.loud.get_or_insert(db);
            let secs = if db > *loud { 1.0 } else { 6.0 };
            *loud += (db - *loud) * (TICK / secs);
        }
        // Listen for half a second before touching it.
        let loud = self.loud.filter(|_| self.heard >= 0.5 && db > FLOOR_DB)?;
        let want = (10f32.powf((target - loud) / 20.0))
            .clamp(0.05, 1.0)
            .min(self.own);
        // At most 6 dB a second down and 2 dB a second up, so it's never heard as a jump.
        let down = self.set * 10f32.powf(-6.0 * TICK / 20.0);
        let up = self.set.max(0.02) * 10f32.powf(2.0 * TICK / 20.0);
        let next = want.clamp(down.min(up), up).min(self.own);
        if (next - self.set).abs() < 0.004 {
            return None;
        }
        self.set = next;
        Some(next)
    }

    /// The volume to put back later, when it isn't the one already on the list (`known`): it was
    /// turned down from there, or you chose another one since.
    fn to_keep(&self, known: Option<f32>) -> Option<f32> {
        let new = match known {
            Some(k) => k != self.own,
            None => (self.set - self.own).abs() > 0.004,
        };
        new.then_some(self.own)
    }
}

/// Volumes to put back: app → the one you gave it.
static OWN: Mutex<BTreeMap<String, f32>> = Mutex::new(BTreeMap::new());
/// Sleekmeeter is closing: nothing is turned down any more.
static QUITTING: AtomicBool = AtomicBool::new(false);
/// Held while volumes are being set, so closing waits for the last one.
static BUSY: Mutex<()> = Mutex::new(());

/// The volume (0-100) you gave an app that's turned down now.
pub fn own(exe: &str) -> Option<f32> {
    OWN.locked().get(exe).map(|v| v * 100.0)
}

/// Nothing is turned up or down while this is kept: another change isn't taken for yours.
pub fn hold() -> std::sync::MutexGuard<'static, ()> {
    BUSY.locked()
}

struct Cfg {
    on: bool,
    target: f32,
    skip: Vec<String>,
}

fn cfg(app: &AppHandle) -> Cfg {
    let state = app.state::<Settings>();
    let s = state.0.locked();
    let a = &s["autoLevel"];
    Cfg {
        on: a["on"] == true,
        target: a["target"].as_f64().unwrap_or(-18.0).clamp(-40.0, -6.0) as f32,
        skip: a["skip"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|e| e.as_str().map(str::to_lowercase))
            .collect(),
    }
}

/// Keep the volumes to put back in the settings too, in case Sleekmeeter ends without a goodbye.
fn remember(app: &AppHandle) {
    let own = json!(*OWN.locked());
    let state = app.state::<Settings>();
    let mut s = state.0.locked();
    if s["autoLevelOwn"] != own {
        s["autoLevelOwn"] = own;
        let copy = s.clone();
        drop(s);
        let _ = crate::settings::save(&copy);
    }
}

fn restore(app: &AppHandle, only: Option<&dyn Fn(&str) -> bool>) {
    let mut own = OWN.locked().clone();
    own.retain(|exe, volume| {
        if only.is_some_and(|f| !f(exe)) {
            return true;
        }
        // Turned down while it's in the background: it gets this one when you go back to it.
        if crate::bgmute::keep(app, exe, *volume * 100.0) {
            return false;
        }
        // Not running or silent for good: nothing to put back now, so it stays on the list.
        crate::appvol::set(exe, Some(*volume * 100.0), None).is_err()
    });
    *OWN.locked() = own;
    remember(app);
}

/// Sleekmeeter closes: every app gets its own volume back.
pub fn release(app: &AppHandle) {
    QUITTING.store(true, Ordering::SeqCst);
    let _busy = BUSY.locked();
    if !OWN.locked().is_empty() {
        restore(app, None);
    }
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        // Left over from a time Sleekmeeter didn't close by itself.
        if let Some(m) = app.state::<Settings>().0.locked()["autoLevelOwn"].as_object() {
            *OWN.locked() = m
                .iter()
                .filter_map(|(k, v)| Some((k.clone(), v.as_f64()? as f32)))
                .collect();
        }
        loop {
            let mut gen = crate::settings::generation();
            if cfg(&app).on {
                run(&app);
            }
            if QUITTING.load(Ordering::SeqCst) {
                return;
            }
            if !OWN.locked().is_empty() {
                restore(&app, None);
            }
            crate::settings::wait_changed(&mut gen, Duration::from_secs(30));
        }
    });
}

#[cfg(windows)]
fn run(app: &AppHandle) {
    use crate::appvol::sessions;
    log_info!("Auto-leveling: on");
    let _com = sessions::Com::start();
    let mut apps: BTreeMap<String, App> = BTreeMap::new();
    let mut open: Vec<(String, sessions::Metered)> = Vec::new();
    let mut looked: Option<Instant> = None;
    let mut saved = Instant::now();
    loop {
        let busy = BUSY.locked();
        if QUITTING.load(Ordering::SeqCst) {
            return;
        }
        let c = cfg(app);
        if !c.on {
            log_info!("Auto-leveling: off");
            return;
        }
        // Which apps play sound: looked up every two seconds.
        if looked.is_none_or(|t| t.elapsed() > Duration::from_secs(2)) {
            looked = Some(Instant::now());
            open = crate::appvol::metered();
        }
        let skipped = |exe: &str| c.skip.iter().any(|s| s == exe);
        let mut now: BTreeMap<&str, (f32, f32)> = BTreeMap::new();
        for (exe, s) in &open {
            if skipped(exe) || crate::bgmute::own(exe).is_some() {
                continue;
            }
            let Some((peak, volume)) = s.read() else {
                continue;
            };
            let e = now.entry(exe).or_insert((0.0, volume));
            e.0 = e.0.max(peak);
        }
        let mut moved: Vec<(String, f32)> = Vec::new();
        for (exe, (peak, volume)) in now {
            let known = OWN.locked().get(exe).copied();
            let a = apps.entry(exe.to_string()).or_insert_with(|| {
                let mut a = App::new(volume);
                a.own = known.unwrap_or(volume);
                a
            });
            if let Some(v) = a.tick(peak, volume, c.target) {
                moved.push((exe.to_string(), v));
            }
            if let Some(own) = a.to_keep(known) {
                OWN.locked().insert(exe.to_string(), own);
            }
        }
        for (exe, v) in moved {
            for (_, s) in open.iter().filter(|(e, _)| *e == exe) {
                s.set(v);
            }
        }
        let left: Vec<String> = apps.keys().filter(|e| skipped(e)).cloned().collect();
        if !left.is_empty() {
            apps.retain(|e, _| !left.contains(e));
            restore(app, Some(&|e: &str| left.iter().any(|l| l == e)));
        }
        if saved.elapsed() > Duration::from_secs(10) {
            saved = Instant::now();
            remember(app);
        }
        drop(busy);
        std::thread::sleep(Duration::from_secs_f32(TICK));
    }
}

#[cfg(not(windows))]
fn run(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn play(a: &mut App, peak: f32, secs: f32, target: f32) -> f32 {
        for _ in 0..(secs / TICK) as usize {
            let v = a.set;
            a.tick(peak, v, target);
        }
        a.set
    }

    #[test]
    fn loud_apps_come_down_and_quiet_ones_stay() {
        // -6 dB peaks, aimed at -18: down 12 dB, a quarter of the volume.
        let mut loud = App::new(1.0);
        let v = play(&mut loud, 0.5, 15.0, -18.0);
        assert!((v - 0.25).abs() < 0.02, "{v}");
        let mut quiet = App::new(0.8);
        assert_eq!(play(&mut quiet, 0.05, 15.0, -18.0), 0.8);
    }

    #[test]
    fn it_moves_gently_and_silence_moves_nothing() {
        let mut a = App::new(1.0);
        let v = play(&mut a, 1.0, 1.0, -30.0);
        assert!(v > 0.45, "no jumps: {v}");
        let held = a.set;
        assert_eq!(play(&mut a, 0.0, 30.0, -30.0), held);
    }

    #[test]
    fn your_own_volume_is_the_most() {
        let mut a = App::new(1.0);
        play(&mut a, 0.5, 15.0, -18.0);
        // You turn it down to 10%: it isn't turned back up.
        a.tick(0.5, 0.1, -18.0);
        assert_eq!(a.own, 0.1);
        assert!(play(&mut a, 0.5, 20.0, -18.0) <= 0.1);
    }

    #[test]
    fn what_is_put_back_follows_the_volume_you_chose_last() {
        let mut a = App::new(1.0);
        assert_eq!(a.to_keep(None), None, "not touched yet");
        play(&mut a, 0.5, 15.0, -18.0);
        assert_eq!(a.to_keep(None), Some(1.0));
        assert_eq!(a.to_keep(Some(1.0)), None);
        // Turned down below where leveling had it: 10% is what comes back, not 100%.
        a.tick(0.5, 0.1, -18.0);
        assert_eq!(a.to_keep(Some(1.0)), Some(0.1));
    }
}
