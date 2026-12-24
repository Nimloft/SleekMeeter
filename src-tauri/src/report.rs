//! After-stream report: what a stream sounded like, once OBS says it has ended.
//!
//! While you're live, watch.rs hands over a reading ten times a second: how loud the stream
//! output is, whether you're talking into a muted mic, and how your voice compares with
//! everything else the stream gets. Only the totals are kept: nothing is recorded and nothing
//! leaves the PC. The last few reports stay in reports.json.

use crate::LockExt;

use crate::{loudness, settings, Settings};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const KEEP: usize = 10;
/// Shorter than this was a test.
const MIN_SECS: f64 = 60.0;
/// OBS can lose its connection for a moment: the stream goes on until it says otherwise, or
/// until it's been gone this long.
const LOST: Duration = Duration::from_secs(180);
/// Your mic is louder than this: you're talking.
const TALK_DB: f32 = -45.0;

/// One reading, a tenth of a second.
#[derive(Clone, Copy, Default)]
pub struct Reading {
    pub clipping: bool,
    pub silent: bool,
    pub brb: bool,
    /// Talking while muted (None: the "You're muted" check is off).
    pub muted_talk: Option<bool>,
    /// Your mic as the stream gets it (None: muted, or not sent to the stream).
    pub voice_db: Option<f32>,
    /// The loudest other input the stream gets.
    pub other_db: Option<f32>,
}

#[derive(Default)]
struct Totals {
    secs: f64,
    clip: f64,
    silent: f64,
    /// None until the "You're muted" check has looked.
    muted: Option<f64>,
    talk: f64,
    /// While you talk over something: how far your voice is above it, added up.
    gap: f64,
    gap_secs: f64,
}

impl Totals {
    fn add(&mut self, r: &Reading, dt: f64) {
        self.secs += dt;
        if r.clipping {
            self.clip += dt;
        }
        // Be right back can be silent on purpose.
        if r.silent && !r.brb {
            self.silent += dt;
        }
        if let Some(muted) = r.muted_talk {
            *self.muted.get_or_insert(0.0) += if muted { dt } else { 0.0 };
        }
        if let Some(v) = r.voice_db.filter(|v| *v > TALK_DB) {
            self.talk += dt;
            if let Some(o) = r.other_db.filter(|o| *o > -60.0) {
                self.gap += f64::from(v - o) * dt;
                self.gap_secs += dt;
            }
        }
    }

    fn json(&self) -> Value {
        json!({
            "secs": self.secs.round(),
            "clip": self.clip.round(),
            "silent": self.silent.round(),
            "muted": self.muted.map(f64::round),
            "talk": self.talk.round(),
            // Less than ten seconds of talking over something says nothing.
            "voice": if self.gap_secs >= 10.0 { json!((self.gap / self.gap_secs * 10.0).round() / 10.0) } else { Value::Null },
        })
    }
}

struct Stream {
    totals: Totals,
    last: Instant,
    lost: Option<Instant>,
    mic_gone: u32,
}

static NOW: Mutex<Option<Stream>> = Mutex::new(None);
static RUNNING: AtomicBool = AtomicBool::new(false);
static MIC_GONE: AtomicU32 = AtomicU32::new(0);

/// A stream is being measured, so the loudness meter has to run too.
pub fn running() -> bool {
    RUNNING.load(Ordering::Relaxed)
}

/// Your mic was unplugged (devwatch.rs).
pub fn mic_gone() {
    MIC_GONE.fetch_add(1, Ordering::Relaxed);
}

/// Called ten times a second (watch.rs). `reading` is only asked for while you're live.
pub fn tick(app: &AppHandle, connected: bool, live: bool, on: bool, reading: impl FnOnce() -> Reading) {
    let now = Instant::now();
    let mut g = NOW.locked();
    if !on {
        if g.take().is_some() {
            RUNNING.store(false, Ordering::Relaxed);
        }
        return;
    }
    if live {
        if g.is_none() {
            *g = Some(Stream {
                totals: Totals::default(),
                last: now,
                lost: None,
                mic_gone: MIC_GONE.load(Ordering::Relaxed),
            });
            RUNNING.store(true, Ordering::Relaxed);
            // The whole-stream loudness starts with the stream.
            loudness::reset();
            settings::changed();
            log_info!("After-stream report: started");
        }
        let s = g.as_mut().unwrap();
        s.lost = None;
        // After a pause (Voicemeeter restarting) only count the last second of it.
        let dt = (now - s.last).as_secs_f64().min(1.0);
        s.last = now;
        s.totals.add(&reading(), dt);
        return;
    }
    let Some(s) = g.as_mut() else { return };
    if !connected && now - *s.lost.get_or_insert(now) < LOST {
        return;
    }
    let s = g.take().unwrap();
    drop(g);
    let loud = loudness::status()["integrated"].clone();
    RUNNING.store(false, Ordering::Relaxed);
    if s.totals.secs < MIN_SECS {
        log_info!("After-stream report: too short to say anything");
        return;
    }
    let mut r = s.totals.json();
    r["lufs"] = loud;
    r["target"] = app.state::<Settings>().0.locked()["loudness"]["target"].clone();
    r["micGone"] = json!(MIC_GONE.load(Ordering::Relaxed).wrapping_sub(s.mic_gone));
    r["at"] = json!(std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64));
    log_info!("After-stream report: {r}");
    let app = app.clone();
    // Not on the thread that reads the meters.
    std::thread::spawn(move || {
        keep(&r);
        let _ = app.emit_to("main", "stream-report", r);
    });
}

fn file() -> std::path::PathBuf {
    settings::app_dir().join("reports.json")
}

/// The reports that were kept, newest first.
pub fn list() -> Vec<Value> {
    std::fs::read(file())
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn keep(r: &Value) {
    let mut all = list();
    all.insert(0, r.clone());
    all.truncate(KEEP);
    if let Err(e) = settings::write_atomic(&file(), json!(all).to_string().as_bytes()) {
        log_warn!("After-stream report: couldn't save it: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stream_adds_up() {
        let mut t = Totals::default();
        let talk = Reading { voice_db: Some(-20.0), other_db: Some(-26.0), ..Default::default() };
        for _ in 0..200 {
            t.add(&talk, 0.1);
        }
        // Clipping, a silent break on purpose, and a real silence.
        t.add(&Reading { clipping: true, ..Default::default() }, 1.0);
        t.add(&Reading { silent: true, brb: true, ..Default::default() }, 30.0);
        t.add(&Reading { silent: true, ..Default::default() }, 5.0);
        assert_eq!(t.json()["muted"], Value::Null, "nothing looked for it yet");
        t.add(&Reading { muted_talk: Some(true), ..Default::default() }, 4.0);
        let j = t.json();
        assert_eq!((&j["secs"], &j["clip"], &j["silent"], &j["muted"]), (&json!(60.0), &json!(1.0), &json!(5.0), &json!(4.0)));
        assert_eq!(j["voice"], json!(6.0));
    }

    #[test]
    fn little_talking_says_nothing_about_the_balance() {
        let mut t = Totals::default();
        t.add(&Reading { voice_db: Some(-20.0), other_db: Some(-30.0), ..Default::default() }, 5.0);
        // Breathing isn't talking, and there has to be something to talk over.
        t.add(&Reading { voice_db: Some(-55.0), other_db: Some(-30.0), ..Default::default() }, 60.0);
        t.add(&Reading { voice_db: Some(-20.0), other_db: Some(-90.0), ..Default::default() }, 60.0);
        assert_eq!(t.json()["voice"], Value::Null);
        assert_eq!(t.json()["talk"], json!(65.0));
    }
}
