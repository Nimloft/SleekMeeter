//! Measure how late each set of speakers is: a short sweep out of every output in turn, heard
//! by your mic. The latest one sets the pace and the others get a delay, so they play together.
//!
//! Both ends are in Voicemeeter's audio inserts (micfx.rs): the sweeps go into the outputs there
//! and the mic is read there, in the same audio clock. That leaves out everything that would
//! blur the measurement, like how long Windows takes to start playing a sound. What's measured
//! is how the outputs differ, which is all lining them up needs.

use crate::LockExt;

use crate::vm::{Api, Layout};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// Every output plays this often; the middle of what was heard counts.
const ROUNDS: usize = 3;
/// Quiet before the first sweep, and the time each one gets: Bluetooth can be 300 ms late, on
/// top of up to 500 ms of delay that's already set.
const LEAD_SECS: f64 = 0.4;
const SLOT_SECS: f64 = 1.1;
const SWEEP_SECS: f64 = 0.1;
/// About -14 dBFS.
const LEVEL: f32 = 0.2;
/// How far the sweep has to stand out of what else the mic hears.
const CLEAR: f32 = 8.0;
/// Two rounds that agree this closely are believed.
const AGREE_MS: f64 = 3.0;
/// Voicemeeter's longest output delay.
pub const MAX_DELAY_MS: f64 = 500.0;

static WANT: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);
/// Sample rate the inserts run at; blocks each of the two has had; the position in the test.
static RATE: AtomicU32 = AtomicU32::new(0);
static SEEN: [AtomicU64; 2] = [AtomicU64::new(0), AtomicU64::new(0)];
static AT: AtomicU64 = AtomicU64::new(0);

struct Out {
    sweep: Vec<f32>,
    /// (first sample, output)
    plan: Vec<(usize, usize)>,
    outputs: usize,
    at: usize,
}

struct In {
    c0: usize,
    heard: Vec<f32>,
}

/// One lock per insert, so the two never wait for each other; the test takes them only before
/// and after.
static OUT: Mutex<Option<Out>> = Mutex::new(None);
static IN: Mutex<Option<In>> = Mutex::new(None);

/// The test needs Voicemeeter's inserts (micfx.rs joins them).
pub fn want_inserts() -> bool {
    WANT.load(Ordering::Relaxed)
}

/// From the input insert's audio callback, with the mic as it arrives. Never waits.
///
/// # Safety
/// `r` holds Voicemeeter's channel pointers, each valid for `n` samples, for `chans` channels.
pub unsafe fn listen(r: &[*mut f32; 128], chans: usize, n: usize, rate: u32) {
    if !WANT.load(Ordering::Relaxed) || n == 0 {
        return;
    }
    RATE.store(rate, Ordering::Relaxed);
    SEEN[0].fetch_add(1, Ordering::Relaxed);
    let Ok(mut g) = IN.try_lock() else { return };
    let Some(s) = g.as_mut() else { return };
    if s.c0 + 1 >= chans || r[s.c0].is_null() || r[s.c0 + 1].is_null() {
        return;
    }
    let (a, b) = unsafe {
        (
            std::slice::from_raw_parts(r[s.c0], n),
            std::slice::from_raw_parts(r[s.c0 + 1], n),
        )
    };
    let room = s.heard.capacity() - s.heard.len();
    s.heard.extend(a.iter().zip(b).take(room).map(|(a, b)| a + b));
}

/// From the output insert's audio callback, last: nothing but the sweeps comes out of the
/// hardware outputs while the test runs. Virtual outputs (the stream) are left alone.
///
/// # Safety
/// `w` holds Voicemeeter's channel pointers, each valid for `n` samples, for `chans` channels.
pub unsafe fn play(w: &[*mut f32; 128], chans: usize, n: usize) {
    if !WANT.load(Ordering::Relaxed) || n == 0 {
        return;
    }
    SEEN[1].fetch_add(1, Ordering::Relaxed);
    let Ok(mut g) = OUT.try_lock() else { return };
    let Some(s) = g.as_mut() else { return };
    for (c, p) in w.iter().enumerate().take(chans.min(s.outputs * 8)) {
        if p.is_null() {
            continue;
        }
        let buf = unsafe { std::slice::from_raw_parts_mut(*p, n) };
        buf.fill(0.0);
        // Front left and right.
        if c % 8 < 2 {
            for &(from, bus) in &s.plan {
                if bus == c / 8 && from < s.at + n && from + s.sweep.len() > s.at {
                    for (k, v) in buf.iter_mut().enumerate() {
                        if let Some(x) = (s.at + k).checked_sub(from).and_then(|i| s.sweep.get(i)) {
                            *v = *x;
                        }
                    }
                }
            }
        }
    }
    s.at += n;
    AT.store(s.at as u64, Ordering::Relaxed);
}

/// A rising sweep, 400 Hz to 4 kHz: every speaker plays it and a room doesn't blur it much.
fn sweep(rate: f64) -> Vec<f32> {
    let n = (rate * SWEEP_SECS) as usize;
    let (f0, f1) = (400.0, 4000.0);
    (0..n)
        .map(|i| {
            let t = i as f64 / rate;
            let phase = std::f64::consts::TAU * (f0 * t + (f1 - f0) * t * t / (2.0 * SWEEP_SECS));
            let edge = (i.min(n - 1 - i) as f64 / (rate * 0.01)).min(1.0);
            (phase.sin() * edge) as f32
        })
        .collect()
}

/// Fewer samples per second, enough for the sweep: comparing goes many times faster.
fn thin(data: &[f32], by: usize) -> Vec<f32> {
    data.chunks_exact(by)
        .map(|c| c.iter().sum::<f32>() / by as f32)
        .collect()
}

/// Where the sweep starts in `heard`, in samples, or None if it can't be made out.
fn find(heard: &[f32], sweep: &[f32]) -> Option<usize> {
    if heard.len() <= sweep.len() {
        return None;
    }
    let score: Vec<f32> = (0..heard.len() - sweep.len())
        .map(|i| {
            heard[i..i + sweep.len()]
                .iter()
                .zip(sweep)
                .map(|(a, b)| a * b)
                .sum::<f32>()
                .abs()
        })
        .collect();
    let max = score.iter().fold(0f32, |m, v| m.max(*v));
    // How much the rest of the time looks like the sweep: the middle value, so the sweep itself
    // and its echoes don't count.
    let mut sorted = score.clone();
    sorted.sort_by(f32::total_cmp);
    let usual = sorted[sorted.len() / 2].max(1e-9);
    if max < usual * CLEAR {
        return None;
    }
    // An echo off a wall can be louder than the speaker itself: the first clear one is it.
    let first = score.iter().position(|v| *v >= max * 0.6)?;
    let end = (first + sweep.len() / 20).min(score.len());
    (first..end).max_by(|a, b| score[*a].total_cmp(&score[*b]))
}

/// The middle of the rounds, if at least two of them agree.
fn settle(rounds: &[f64]) -> Option<f64> {
    let mut v = rounds.to_vec();
    v.sort_by(f64::total_cmp);
    v.windows(2)
        .filter(|w| w[1] - w[0] <= AGREE_MS)
        .min_by(|a, b| (a[1] - a[0]).total_cmp(&(b[1] - b[0])))
        .map(|w| (w[0] + w[1]) / 2.0)
}

/// `heard` is how late each output was (ms) with the delay it has now. Returns the delay each
/// needs so all of them are as late as the latest.
fn line_up(heard: &[(f64, f64)]) -> Vec<f64> {
    let own: Vec<f64> = heard.iter().map(|(late, set)| late - set).collect();
    let latest = own.iter().copied().fold(f64::MIN, f64::max);
    own.iter()
        .map(|o| (latest - o).round().clamp(0.0, MAX_DELAY_MS))
        .collect()
}

/// Puts the sound back however the test ends.
struct Done;
impl Drop for Done {
    fn drop(&mut self) {
        WANT.store(false, Ordering::Relaxed);
        *OUT.locked() = None;
        *IN.locked() = None;
    }
}

pub fn stop() {
    STOP.store(true, Ordering::Relaxed);
}

fn stopped() -> Result<(), String> {
    if STOP.load(Ordering::Relaxed) {
        Err("Stopped".into())
    } else {
        Ok(())
    }
}

/// Run the test. `[{ bus, state: "ok" | "unheard" | "muted" | "none", now, late, delay }]`, with
/// `delay` the one it should get.
pub fn measure(app: &AppHandle, api: &Api, snap: &Value, mic: &str) -> Result<Vec<Value>, String> {
    let layout = Layout::for_edition(snap["edition"].as_i64().unwrap_or(2) as i32);
    let (c0, output) = crate::micfx::insert_slot(mic, &layout).ok_or("Pick one of Voicemeeter's inputs.")?;
    if output {
        return Err("Pick one of Voicemeeter's inputs.".into());
    }
    if crate::obs::status()["live"] == true {
        return Err("You're live: the test sounds would be on your stream".into());
    }
    if WANT.swap(true, Ordering::SeqCst) {
        return Err("The test is already running".into());
    }
    let _done = Done;
    STOP.store(false, Ordering::Relaxed);
    let outputs = layout.hw_buses;
    let now: Vec<f64> = (0..outputs)
        .map(|j| f64::from(api.get_float(&format!("Option.delay[{j}]")).unwrap_or(0.0)))
        .collect();
    let state: Vec<&str> = (0..outputs)
        .map(|j| {
            let b = &snap["buses"][j];
            if b["device"].as_str().unwrap_or("").is_empty() {
                "none"
            } else if api.get_bool(&format!("Bus[{j}].Mute")) {
                "muted"
            } else {
                "ok"
            }
        })
        .collect();
    let test: Vec<usize> = (0..outputs).filter(|j| state[*j] == "ok").collect();
    if test.len() < 2 {
        return Err("This compares outputs, so at least two need a device and must not be muted".into());
    }
    // Wait until both inserts get audio.
    let seen = [SEEN[0].load(Ordering::Relaxed), SEEN[1].load(Ordering::Relaxed)];
    let began = Instant::now();
    while (0..2).any(|i| SEEN[i].load(Ordering::Relaxed) < seen[i] + 3) {
        stopped()?;
        if began.elapsed() > Duration::from_secs(8) {
            return Err("Sleekmeeter isn't getting Voicemeeter's audio. If another app uses Voicemeeter's inserts, close it and try again".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let rate = RATE.load(Ordering::Relaxed);
    if rate < 8000 {
        return Err("Voicemeeter's audio engine isn't running".into());
    }
    let hz = f64::from(rate);
    let wave = sweep(hz);
    let plan: Vec<(usize, usize)> = (0..ROUNDS)
        .flat_map(|_| test.iter().copied())
        .enumerate()
        .map(|(k, bus)| (((LEAD_SECS + k as f64 * SLOT_SECS) * hz) as usize, bus))
        .collect();
    let total = ((LEAD_SECS + plan.len() as f64 * SLOT_SECS) * hz) as usize;
    AT.store(0, Ordering::Relaxed);
    // The mic first: a block more or less at the start is the same for every output.
    *IN.locked() = Some(In { c0, heard: Vec::with_capacity(total + rate as usize) });
    *OUT.locked() = Some(Out {
        sweep: wave.iter().map(|v| v * LEVEL).collect(),
        plan: plan.clone(),
        outputs,
        at: 0,
    });
    let limit = Duration::from_secs_f64(total as f64 / hz + 4.0);
    let began = Instant::now();
    let mut told = usize::MAX;
    loop {
        stopped()?;
        let at = AT.load(Ordering::Relaxed) as usize;
        let step = plan.iter().filter(|(from, _)| *from <= at).count();
        if step != told {
            told = step;
            let _ = app.emit_to("main", "speaker-delay", json!({ "step": step, "of": plan.len() }));
        }
        if at >= total {
            break;
        }
        if began.elapsed() > limit || RATE.load(Ordering::Relaxed) != rate {
            return Err("Voicemeeter's audio stopped during the test. Try again".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    let heard = IN.locked().take().map(|i| i.heard).unwrap_or_default();
    // Sound is back on while this is worked out.
    drop(_done);

    let by = (rate as usize / 11_000).max(1);
    let (wave, heard) = (thin(&wave, by), thin(&heard, by));
    let slot = (SLOT_SECS * hz) as usize / by;
    let mut late: Vec<Vec<f64>> = vec![Vec::new(); outputs];
    for (from, bus) in &plan {
        let from = from / by;
        if let Some(part) = heard.get(from..(from + slot).min(heard.len())) {
            if let Some(at) = find(part, &wave) {
                late[*bus].push((at * by) as f64 / hz * 1000.0);
            }
        }
    }
    let late: Vec<Option<f64>> = late.iter().map(|r| settle(r)).collect();
    log_info!("Speaker delay: heard {late:?} ms, set {now:?} ms");
    let ok: Vec<usize> = test.iter().copied().filter(|j| late[*j].is_some()).collect();
    let set = line_up(&ok.iter().map(|j| (late[*j].unwrap(), now[*j])).collect::<Vec<_>>());
    Ok((0..outputs)
        .map(|j| {
            let i = ok.iter().position(|k| *k == j);
            json!({
                "bus": j,
                "state": if state[j] == "ok" && i.is_none() { "unheard" } else { state[j] },
                "now": now[j],
                // One output on its own can't be compared with anything.
                "delay": i.filter(|_| ok.len() > 1).map(|i| set[i]),
            })
        })
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The sweep arriving after `ms`, with an echo and noise.
    fn room(ms: f64, rate: f64, noise: f32) -> Vec<f32> {
        let s = sweep(rate);
        let mut out = vec![0f32; (SLOT_SECS * rate) as usize];
        for (after, level) in [(ms, 0.02f32), (ms + 9.0, 0.015)] {
            let from = (after / 1000.0 * rate) as usize;
            for (i, v) in s.iter().enumerate() {
                if let Some(o) = out.get_mut(from + i) {
                    *o += v * level;
                }
            }
        }
        let mut seed = 1u32;
        for o in &mut out {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            *o += ((seed >> 8) as f32 / (1u32 << 23) as f32 - 1.0) * noise;
        }
        out
    }

    #[test]
    fn hears_how_late_a_speaker_is() {
        for rate in [44_100.0, 48_000.0, 96_000.0] {
            let by = (rate as usize / 11_000).max(1);
            for ms in [3.0, 41.0, 320.0] {
                let at = find(&thin(&room(ms, rate, 0.01), by), &thin(&sweep(rate), by)).unwrap();
                let heard = (at * by) as f64 / rate * 1000.0;
                assert!((heard - ms).abs() < 0.5, "{ms} ms at {rate}: {heard}");
            }
        }
    }

    #[test]
    fn headphones_the_mic_cannot_hear_are_not_guessed() {
        let rate = 48_000.0;
        let silent = room(5000.0, rate, 0.01);
        assert_eq!(find(&thin(&silent, 4), &thin(&sweep(rate), 4)), None);
        assert_eq!(settle(&[12.0]), None);
        assert_eq!(settle(&[12.0, 80.0, 300.0]), None);
        assert_eq!(settle(&[12.0, 12.4, 300.0]), Some(12.2));
    }

    #[test]
    fn everything_waits_for_the_latest() {
        // Bluetooth 180 ms late, wired ones 20 and 35.
        assert_eq!(line_up(&[(180.0, 0.0), (20.0, 0.0), (35.0, 0.0)]), [0.0, 160.0, 145.0]);
        // Measured again with those delays set: the same answer.
        assert_eq!(line_up(&[(180.0, 0.0), (180.0, 160.0), (180.0, 145.0)]), [0.0, 160.0, 145.0]);
        // Further apart than Voicemeeter can delay.
        assert_eq!(line_up(&[(900.0, 0.0), (0.0, 0.0)]), [0.0, 500.0]);
    }
}
