//! Smooth fades and talk-over ducking, wired to Voicemeeter. The timing logic is in gain.rs.
//!
//! - Mute fades out and then mutes; unmute fades back in.
//! - Typed levels, double-click to 0 dB and volume shortcuts glide instead of jumping.
//! - Scenes fade to their levels before the rest of the scene loads.
//! - Ducking: while the chosen input (usually the mic) is above the threshold, the chosen
//!   channels fade down by a set amount, and fade back after a short quiet spell.

use crate::LockExt;

use crate::gain::{fade_line, CEIL, FLOOR};
use crate::vm::{Api, Layout};
use crate::{Settings, Vm};
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Glide time for typed levels and double-click to 0 dB.
const GLIDE_MS: u64 = 300;
/// Glide time for each press of a volume shortcut.
const NUDGE_MS: u64 = 120;

pub struct Fades {
    pub on: bool,
    pub mute_ms: u64,
    pub scene_ms: u64,
}

pub fn fades(s: &Value) -> Fades {
    let f = &s["fades"];
    Fades {
        on: f["on"].as_bool().unwrap_or(true),
        mute_ms: f["muteMs"].as_u64().unwrap_or(250).clamp(20, 3000),
        scene_ms: f["sceneMs"].as_u64().unwrap_or(1200).clamp(100, 10_000),
    }
}

pub struct Ducking {
    pub on: bool,
    pub trigger: usize,
    /// Other channels that also start ducking when they talk (a friend on Discord).
    pub also: Vec<usize>,
    pub targets: Vec<String>,
    pub amount: f32,
    pub threshold: f32,
    pub voice_aware: bool,
    pub speech_threshold: f32,
    pub attack_ms: u64,
    pub release_ms: u64,
    pub hold_ms: u64,
    /// Also duck while someone else talks in your Discord voice channel (discord.rs).
    pub discord: bool,
}

/// "Strip[3]" → 3
fn strip_index(key: &str) -> Option<usize> {
    key.strip_prefix("Strip[")?.strip_suffix(']')?.parse().ok()
}

pub fn ducking(s: &Value) -> Ducking {
    let d = &s["ducking"];
    let trigger = d["trigger"].as_str().and_then(strip_index).unwrap_or(0);
    let also: Vec<usize> = d["also"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|t| t.as_str().and_then(strip_index))
                .filter(|i| *i != trigger)
                .collect()
        })
        .unwrap_or_default();
    let targets = d["targets"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|t| t.as_str())
                .filter(|t| {
                    strip_index(t)
                        .map(|i| i != trigger && !also.contains(&i))
                        .unwrap_or(false)
                })
                .map(String::from)
                .collect()
        })
        .unwrap_or_default();
    Ducking {
        on: d["on"].as_bool().unwrap_or(false),
        trigger,
        also,
        targets,
        amount: d["amount"].as_f64().unwrap_or(12.0).clamp(1.0, 60.0) as f32,
        threshold: d["threshold"].as_f64().unwrap_or(-40.0).clamp(-80.0, 0.0) as f32,
        voice_aware: d["voiceAware"].as_bool().unwrap_or(false),
        speech_threshold: d["speechThreshold"].as_f64().unwrap_or(0.6).clamp(0.0, 1.0) as f32,
        attack_ms: d["attackMs"].as_u64().unwrap_or(150).clamp(10, 3000),
        release_ms: d["releaseMs"].as_u64().unwrap_or(800).clamp(50, 5000),
        hold_ms: d["holdMs"].as_u64().unwrap_or(700).clamp(0, 5000),
        discord: d["discord"].as_bool().unwrap_or(false),
    }
}

/// Gate each trigger independently, so loud noise cannot borrow speech on a quiet input.
fn trigger_level(d: &Ducking, level: f32, speech: Option<f32>) -> f32 {
    if !d.voice_aware
        || speech
            .map(|p| p.is_finite() && p >= d.speech_threshold)
            .unwrap_or(false)
    {
        level
    } else {
        f32::NEG_INFINITY
    }
}

fn sense_ducking(
    d: &Ducking,
    smooth: &mut crate::gain::Smooth,
    level: f32,
    speech_available: bool,
    now: Instant,
) -> Option<bool> {
    if d.voice_aware && !speech_available {
        smooth.ducked.then_some(false)
    } else {
        smooth.sense(level, d.threshold, d.hold_ms, now)
    }
}

#[cfg(test)]
mod speech_duck_tests {
    use super::*;

    #[test]
    fn legacy_ducking_keeps_level_detection_and_voice_defaults() {
        let d = ducking(&json!({"ducking": {"on": true}}));
        assert!(!d.voice_aware);
        assert_eq!(d.speech_threshold, 0.6);
        assert_eq!(trigger_level(&d, -20.0, None), -20.0);
    }

    #[test]
    fn speech_gate_requires_both_probability_and_level_per_trigger() {
        let d = ducking(&json!({"ducking": {"voiceAware": true, "threshold": -40}}));
        assert_eq!(trigger_level(&d, -20.0, Some(0.6)), -20.0);
        assert!(trigger_level(&d, -20.0, Some(0.59)) < d.threshold);
        assert!(trigger_level(&d, -20.0, None) < d.threshold);
        assert!(trigger_level(&d, -20.0, Some(f32::NAN)) < d.threshold);
        assert!(trigger_level(&d, -50.0, Some(0.95)) < d.threshold);
        // Noise on one trigger cannot borrow speech from another quiet trigger.
        let level = trigger_level(&d, -10.0, Some(0.1)).max(trigger_level(&d, -55.0, Some(0.9)));
        assert!(level < d.threshold);
    }

    #[test]
    fn speech_probability_and_timings_are_bounded() {
        let d = ducking(&json!({"ducking": {"voiceAware": true,
            "speechThreshold": 5, "attackMs": 0, "holdMs": 99999, "releaseMs": 0}}));
        assert!(d.voice_aware);
        assert_eq!(d.speech_threshold, 1.0);
        assert_eq!((d.attack_ms, d.hold_ms, d.release_ms), (10, 5000, 50));
        let d = ducking(&json!({"ducking": {"speechThreshold": -1}}));
        assert_eq!(d.speech_threshold, 0.0);
    }

    #[test]
    fn unavailable_detection_releases_without_waiting_for_hold() {
        let d = ducking(&json!({"ducking": {"voiceAware": true, "holdMs": 5000}}));
        let t = Instant::now();
        let mut smooth = crate::gain::Smooth::new();
        assert_eq!(sense_ducking(&d, &mut smooth, -20.0, true, t), Some(true));
        smooth.duck(&[("Strip[3]".into(), -4.0)], 12.0, d.attack_ms, t);
        // Ordinary non-speech keeps the hold; an unavailable detector releases immediately.
        assert_eq!(
            sense_ducking(&d, &mut smooth, f32::NEG_INFINITY, true, t),
            None
        );
        assert_eq!(sense_ducking(&d, &mut smooth, -20.0, false, t), Some(false));
        smooth.unduck(d.release_ms, t);
        assert!(!smooth.ducked);
    }
}

/// "Strip[3].Gain" → ("Strip[3]", "Gain"), only for strips and buses.
fn split(name: &str) -> Option<(&str, &str)> {
    if !(name.starts_with("Strip[") || name.starts_with("Bus[")) {
        return None;
    }
    let i = name.find("].")?;
    Some((&name[..=i], &name[i + 2..]))
}

fn current_fades(app: &AppHandle) -> Fades {
    fades(&app.state::<Settings>().0.locked())
}

fn gain_of(api: &Api, key: &str) -> f32 {
    api.get_float(&format!("{key}.Gain")).unwrap_or(0.0)
}

/// Every write from the mixer goes through here: mutes fade, and a ducked fader keeps
/// ducking while you move it.
pub fn set_float(app: &AppHandle, api: &Api, name: &str, value: f32) -> Result<(), String> {
    if let Some((key, param)) = split(name) {
        match param {
            "Mute" => return mute(app, api, key, value != 0.0),
            "Gain" => {
                let lines =
                    app.state::<Vm>()
                        .smooth
                        .lock()
                        .unwrap()
                        .set_direct(key, value, Instant::now());
                if let Some(lines) = lines {
                    return api.script(&lines);
                }
            }
            _ => {}
        }
    }
    api.set_float(name, value)
}

/// Mute or unmute, fading when fades are on.
pub fn mute(app: &AppHandle, api: &Api, key: &str, want: bool) -> Result<(), String> {
    let f = current_fades(app);
    let vm = app.state::<Vm>();
    if !f.on {
        // A fade may still be running from before fades were turned off.
        if vm.smooth.locked().is_managed(key) {
            let lines = vm.smooth.locked().mute(
                key,
                gain_of(api, key),
                api.get_bool(&format!("{key}.Mute")),
                want,
                20,
                Instant::now(),
            );
            return api.script(&lines);
        }
        return api.set_float(&format!("{key}.Mute"), if want { 1.0 } else { 0.0 });
    }
    let gain = gain_of(api, key);
    let muted = api.get_bool(&format!("{key}.Mute"));
    let lines = vm
        .smooth
        .lock()
        .unwrap()
        .mute(key, gain, muted, want, f.mute_ms, Instant::now());
    api.script(&lines)
}

/// Mute or unmute within `ms`, whatever the fade setting (push to talk needs to be quick).
pub fn mute_quick(
    app: &AppHandle,
    api: &Api,
    key: &str,
    want: bool,
    ms: u64,
) -> Result<(), String> {
    let gain = gain_of(api, key);
    let muted = api.get_bool(&format!("{key}.Mute"));
    let lines =
        app.state::<Vm>()
            .smooth
            .lock()
            .unwrap()
            .mute(key, gain, muted, want, ms, Instant::now());
    api.script(&lines)
}

/// Flip mute (shortcuts). Returns the new state.
pub fn toggle_mute(app: &AppHandle, api: &Api, key: &str) -> Result<bool, String> {
    let actual = api.get_bool(&format!("{key}.Mute"));
    let shown = app
        .state::<Vm>()
        .smooth
        .lock()
        .unwrap()
        .is_muted(key, actual);
    mute(app, api, key, !shown)?;
    Ok(!shown)
}

/// Glide to a level (typed values, double-click to 0 dB).
pub fn glide(app: &AppHandle, api: &Api, key: &str, target: f32) -> Result<(), String> {
    glide_ms(app, api, key, target, GLIDE_MS)
}

/// Glide explicit Potato layers, independently of the output currently selected.
pub fn glide_layers(
    app: &AppHandle,
    api: &Api,
    strip: usize,
    targets: &[f32; crate::layers::LAYERS],
    touched: &[bool; crate::layers::LAYERS],
    immediate: bool,
) -> Result<(), String> {
    let fade = (!immediate && current_fades(app).on).then_some(GLIDE_MS);
    let lines = crate::layers::lines(strip, targets, fade)
        .into_iter()
        .zip(touched)
        .filter_map(|(line, changed)| changed.then_some(line))
        .collect::<Vec<_>>();
    if lines.is_empty() {
        return Ok(());
    }
    api.script(&lines)
}

fn glide_ms(app: &AppHandle, api: &Api, key: &str, target: f32, ms: u64) -> Result<(), String> {
    let target = target.clamp(FLOOR, CEIL);
    if !current_fades(app).on {
        return set_float(app, api, &format!("{key}.Gain"), target);
    }
    let lines = app
        .state::<Vm>()
        .smooth
        .lock()
        .unwrap()
        .glide(key, target, ms, Instant::now());
    api.script(&lines)
}

/// Fade to a level over a chosen time (macros and level shortcuts), even with fades switched
/// off in Settings: the time was asked for.
pub fn glide_over(
    app: &AppHandle,
    api: &Api,
    key: &str,
    target: f32,
    ms: u64,
) -> Result<(), String> {
    let lines = app.state::<Vm>().smooth.lock().unwrap().glide(
        key,
        target.clamp(FLOOR, CEIL),
        ms,
        Instant::now(),
    );
    api.script(&lines)
}

/// Turn a channel up or down (shortcuts). Quick repeated presses add up.
pub fn nudge(app: &AppHandle, api: &Api, key: &str, delta: f32) -> Result<f32, String> {
    let actual = gain_of(api, key);
    let from = app
        .state::<Vm>()
        .smooth
        .lock()
        .unwrap()
        .current(key, actual, Instant::now());
    let target = (from + delta).clamp(FLOOR, CEIL);
    glide_ms(app, api, key, target, NUDGE_MS)?;
    Ok(target)
}

/// "A1" → 0 … "A5" → 4, "B1" → 5 … "B3" → 7: the output's gain layer on Potato.
fn layer_of(out: &str) -> Option<usize> {
    let n: usize = out.get(1..)?.parse().ok()?;
    match out.as_bytes().first()? {
        b'A' if (1..=5).contains(&n) => Some(n - 1),
        b'B' if (1..=3).contains(&n) => Some(4 + n),
        _ => None,
    }
}

/// Output mutes whose fade is still running: (strip, layer) → (which press, the layer's own
/// level, fade done by). A press during the fade must use that level, not the half-faded one.
type Pending = std::collections::HashMap<(usize, usize), (u64, f32, Instant)>;
static ROUTE_FADES: std::sync::Mutex<Option<Pending>> = std::sync::Mutex::new(None);
static ROUTE_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Mute an input on one output only (right-click Mute): turn its send to that output off or
/// back on. On Potato, with fades on, the input's own level on that output (its gain layer)
/// fades out first, then the send switches off and the layer goes back to where it was, so the
/// per-output mix is kept. Unmuting starts the layer at the floor and fades it back up.
pub fn route_mute(
    app: &AppHandle,
    api: &std::sync::Arc<Api>,
    strip: usize,
    out: &str,
    mute: bool,
) -> Result<(), String> {
    let j = layer_of(out).ok_or("Not an output")?;
    let key = format!("Strip[{strip}]");
    let send = format!("{key}.{out}");
    let f = current_fades(app);
    if !f.on || api.edition() != Some(3) {
        return api.set_float(&send, if mute { 0.0 } else { 1.0 });
    }
    let layer = format!("{key}.GainLayer[{j}]");
    let ms = f.mute_ms;
    let now = Instant::now();
    let seq = ROUTE_SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed) + 1;
    let (level, fading) = {
        let mut guard = ROUTE_FADES.locked();
        let map = guard.get_or_insert_with(Pending::new);
        let running = map
            .get(&(strip, j))
            .filter(|(_, _, until)| now < *until)
            .map(|(_, v, _)| *v);
        let level = match running {
            Some(v) => v,
            None => api
                .get_float(&layer)
                .ok_or("This input has no level on that output")?,
        };
        map.insert(
            (strip, j),
            (seq, level, now + Duration::from_millis(ms + 60)),
        );
        (level, running.is_some())
    };
    if mute {
        api.script(&[format!("{layer}.FadeTo = ({FLOOR:.1}, {ms});")])?;
        let api = api.clone();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(ms + 30));
            {
                let mut guard = ROUTE_FADES.locked();
                let map = guard.get_or_insert_with(Pending::new);
                // Unmuted (or pressed again) during the fade: that press decides.
                if map.get(&(strip, j)).map(|e| e.0) != Some(seq) {
                    return;
                }
                map.remove(&(strip, j));
            }
            let lines = [format!("{send} = 0;"), format!("{layer} = {level:.2};")];
            if let Err(e) = api.script(&lines) {
                log_warn!("Output mute rejected: {e} ({})", lines.join(" "));
            }
        });
        return Ok(());
    }
    // Still sending (unmuted during the fade-out): just fade back up from where it is.
    let mut lines = Vec::new();
    if !fading && !api.get_bool(&send) {
        lines.push(format!("{layer} = {FLOOR:.2};"));
        lines.push(format!("{send} = 1;"));
    }
    lines.push(format!("{layer}.FadeTo = ({level:.1}, {ms});"));
    api.script(&lines)
}

/// Runs on every poll tick while Voicemeeter is connected (poll thread only: reads levels).
/// Whether the poller must run at full speed: ducking listens for the trigger, or a fade
/// or a timed mute is still going.
pub fn wants_fast(app: &AppHandle) -> bool {
    ducking(&app.state::<Settings>().0.locked()).on || !app.state::<Vm>().smooth.locked().is_idle()
}

pub fn tick(app: &AppHandle, api: &Api, layout: &Layout) {
    let now = Instant::now();
    let d = ducking(&app.state::<Settings>().0.locked());
    let vm = app.state::<Vm>();
    let mut smooth = vm.smooth.locked();
    let mut lines = smooth.tick(now);
    let mut used = vm.duck_targets.locked();
    let usable = d.on && d.trigger < layout.strips() && !d.targets.is_empty();
    if usable {
        // The targets changed while ducking: let go, and duck the new ones next time.
        if smooth.ducked && *used != d.targets {
            lines.extend(smooth.unduck(300, now));
        }
        let mut speech_available = !d.voice_aware;
        let level = std::iter::once(d.trigger)
            .chain(d.also.iter().copied())
            .filter(|i| *i < layout.strips())
            .map(|i| {
                let speech = if d.voice_aware {
                    crate::micfx::speech_level(i)
                } else {
                    None
                };
                speech_available |= speech.map(|p| p.is_finite()).unwrap_or(false);
                trigger_level(&d, api.strip_level(layout, i), speech)
            })
            .fold(f32::MIN, f32::max);
        // A friend talking in Discord counts as speech well above any threshold.
        let level = if d.discord && crate::discord::someone_speaking() {
            speech_available = true;
            level.max(0.0)
        } else {
            level
        };
        // Missing/stale detection must release, never fall back to a level-only trigger.
        let sensed = sense_ducking(&d, &mut smooth, level, speech_available, now);
        match sensed {
            Some(true) => {
                let targets: Vec<(String, f32)> = d
                    .targets
                    .iter()
                    .filter(|k| strip_index(k).map(|i| i < layout.strips()).unwrap_or(false))
                    .map(|k| (k.clone(), gain_of(api, k)))
                    .collect();
                lines.extend(smooth.duck(&targets, d.amount, d.attack_ms, now));
                *used = d.targets.clone();
            }
            Some(false) => lines.extend(smooth.unduck(d.release_ms, now)),
            None => {}
        }
    } else if smooth.ducked {
        lines.extend(smooth.unduck(d.release_ms, now));
    }
    drop(used);
    drop(smooth);
    if !lines.is_empty() {
        if let Err(e) = api.script(&lines) {
            log_warn!("Fade/ducking command rejected: {e} ({})", lines.join(" "));
        }
    }
}

/// Show each channel at the level the person chose, not the level ducking or a mute fade
/// has it at right now. Someone else moving a managed channel ends the management.
pub fn dress(app: &AppHandle, snap: &mut Value) {
    let now = Instant::now();
    let vm = app.state::<Vm>();
    let mut smooth = vm.smooth.locked();
    for (list, prefix) in [("strips", "Strip"), ("buses", "Bus")] {
        let Some(items) = snap[list].as_array_mut() else {
            continue;
        };
        for (i, ch) in items.iter_mut().enumerate() {
            let key = format!("{prefix}[{i}]");
            let actual = ch["gain"].as_f64().unwrap_or(0.0) as f32;
            smooth.reconcile(&key, actual, now);
            if let Some(v) = smooth.view(&key) {
                ch["gain"] = json!(((v.gain as f64) * 100.0).round() / 100.0);
                if let Some(m) = v.mute {
                    ch["mute"] = json!(m);
                }
                if v.ducked {
                    ch["ducked"] = json!(true);
                }
            }
        }
    }
}

/// Voicemeeter went away or Sleekmeeter is quitting: put ducked levels straight back.
pub fn release(app: &AppHandle, api: Option<&Api>) {
    let lines = app.state::<Vm>().smooth.locked().release_all();
    if let Some(api) = api {
        let _ = api.script(&lines);
    }
}

/* ---------------- scenes ---------------- */

/// Each scene gets a small file with its levels next to the XML, so loading it can fade.
pub fn levels_path(xml: &Path) -> PathBuf {
    xml.with_extension("levels.json")
}

/// Record the levels of the mix being saved as a scene (the levels the person chose).
pub fn save_levels(app: &AppHandle, xml: &Path) {
    let levels = levels_snapshot(app);
    if levels.as_object().is_some_and(|m| !m.is_empty()) {
        let _ = std::fs::write(levels_path(xml), levels.to_string());
    }
}

pub fn levels_snapshot(app: &AppHandle) -> Value {
    let snap = app.state::<Vm>().last.locked().clone();
    let mut map = Map::new();
    for (list, prefix) in [("strips", "Strip"), ("buses", "Bus")] {
        for (i, ch) in snap[list].as_array().into_iter().flatten().enumerate() {
            map.insert(
                format!("{prefix}[{i}]"),
                // Potato's gain layers: Voicemeeter's scene file only keeps one level per input.
                // Outputs' bus mode too (Banana and Potato), put back by restore_modes.
                json!({ "gain": ch["gain"], "mute": ch["mute"], "layers": ch["layers"],
                    "a": ch["a"], "b": ch["b"], "mode": ch["mode"] }),
            );
        }
    }
    Value::Object(map)
}

/// The script that puts each output back in the bus mode a scene saved, where it differs.
/// `now` reads an output's current mode ("Bus[0]" → "UpMix41").
fn mode_lines(levels: &Map<String, Value>, now: impl Fn(&str) -> Option<String>) -> Vec<String> {
    let mut lines = Vec::new();
    for (key, lv) in levels {
        let Some(want) = lv["mode"]
            .as_str()
            .and_then(|m| crate::vm::BUS_MODES.iter().find(|x| **x == m))
        else {
            continue;
        };
        if !key.starts_with("Bus[") {
            continue;
        }
        if now(key).is_some_and(|m| m != *want) {
            lines.push(format!("{key}.mode.{want} = 1;"));
        }
    }
    lines
}

/// Put back the bus modes a scene saved, in case Voicemeeter's scene file doesn't carry them.
fn restore_modes(api: &Api, levels: &Map<String, Value>) {
    let lines = mode_lines(levels, |key| {
        api.get_float(&format!("{key}.Gain"))?;
        crate::vm::BUS_MODES
            .iter()
            .find(|m| api.get_bool(&format!("{key}.mode.{m}")))
            .map(|m| m.to_string())
    });
    if !lines.is_empty() {
        if let Err(e) = api.script(&lines) {
            log_warn!("Scene bus modes not restored: {e}");
        }
    }
}

/// Put back each input's gain layers (Potato), which Voicemeeter's scene file doesn't keep.
/// Returns the inputs whose layers were set.
fn restore_layers(api: &Api, levels: &Map<String, Value>) -> Vec<String> {
    let mut lines = Vec::new();
    let mut set = Vec::new();
    for (key, lv) in levels {
        let Some(layers) = lv["layers"]
            .as_array()
            .filter(|l| l.len() == crate::layers::LAYERS)
        else {
            continue;
        };
        let vals: Vec<f32> = layers
            .iter()
            .map(|v| v.as_f64().unwrap_or(0.0) as f32)
            .collect();
        let (lo, hi) = vals
            .iter()
            .fold((f32::MAX, f32::MIN), |(a, b), &v| (a.min(v), b.max(v)));
        if hi - lo < 0.05 {
            continue; // all the same: the scene's own level already did it
        }
        let Some(i) = key
            .strip_prefix("Strip[")
            .and_then(|k| k.strip_suffix(']'))
            .and_then(|k| k.parse::<usize>().ok())
        else {
            continue;
        };
        let main = lv["gain"].as_f64().unwrap_or(0.0) as f32;
        for (j, v) in vals.iter().enumerate() {
            lines.push(format!("Strip[{i}].GainLayer[{j}] = {v:.2};"));
        }
        let mut arr = [0f32; crate::layers::LAYERS];
        arr.copy_from_slice(&vals);
        api.adopt_layers(i, main, &arr);
        set.push(key.clone());
    }
    if let Err(e) = api.script(&lines) {
        log_warn!("Scene gain layers not restored: {e}");
    }
    set
}

pub fn delete_levels(xml: &Path) {
    let _ = std::fs::remove_file(crate::partial_scene::path(xml));
    let _ = std::fs::remove_file(levels_path(xml));
    let _ = std::fs::remove_file(xml.with_extension("micfx.json"));
}

/// The scene loaded last (by name), so Next scene and Previous scene know where they are.
static LAST_SCENE: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
pub fn last_scene() -> String {
    LAST_SCENE.locked().clone()
}
/// A renamed scene is still the one loaded last.
pub fn rename_scene(from: &str, to: &str) {
    let mut last = LAST_SCENE.locked();
    if *last == from {
        *last = to.to_string();
    }
}
/// A deleted scene is no longer the one loaded last.
pub fn forget_scene(name: &str) {
    let mut last = LAST_SCENE.locked();
    if *last == name {
        last.clear();
    }
}

/// Scenes on their way in, and why the last one failed after it had started. Loading goes on in
/// the background (the fade, Voicemeeter reading the file, levels put right after it).
static ARRIVING: Mutex<(usize, Option<String>)> = Mutex::new((0, None));

/// Counts as a scene on its way in until it's dropped.
struct Arriving;

impl Arriving {
    fn begin() -> Arriving {
        let mut a = ARRIVING.locked();
        a.0 += 1;
        a.1 = None;
        Arriving
    }
    fn failed(&self, why: &str) {
        ARRIVING.locked().1 = Some(why.to_string());
    }
}

impl Drop for Arriving {
    fn drop(&mut self) {
        let mut a = ARRIVING.locked();
        a.0 = a.0.saturating_sub(1);
    }
}

/// A scene is on its way in.
pub fn scene_arriving() -> bool {
    ARRIVING.locked().0 > 0
}

/// Wait until no scene is on its way in any more, so what comes next isn't overwritten by it.
/// Gives up when `stop` says so.
pub fn scene_settled(stop: &AtomicBool) -> Result<(), String> {
    // Longer than the longest fade: only a safety net.
    let until = Instant::now() + Duration::from_secs(60);
    while ARRIVING.locked().0 > 0 && !stop.load(Ordering::Relaxed) && Instant::now() < until {
        std::thread::sleep(Duration::from_millis(20));
    }
    ARRIVING.locked().1.take().map_or(Ok(()), Err)
}

/// Load a scene. With fades on, levels fade to the scene's first, then the scene loads.
/// `done` is emitted as "scene-auto" when the scene is in (automatic switching).
pub fn load_scene(app: &AppHandle, xml: PathBuf, done: Option<Value>) -> Result<(), String> {
    let name = xml
        .file_stem()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let before = crate::sceneundo::Before::new(app, &name, &last_scene());
    let own = scene_fade(&app.state::<Settings>().0.locked(), &name);
    remember(&LAST_SCENE, &name, || load(app, xml, done, Some(before), own))?;
    crate::recap::scene(&name);
    crate::views::for_scene(app, &name);
    Ok(())
}

/// The fade a scene has of its own, in ms; 0 is none at all.
fn scene_fade(s: &Value, name: &str) -> Option<u64> {
    s["sceneFades"][name].as_u64().map(|ms| ms.min(30_000))
}

/// Load a setup kept by sceneundo.rs. `last` is the scene that counts as loaded again.
pub fn load_kept(app: &AppHandle, xml: PathBuf, last: &str) -> Result<(), String> {
    remember(&LAST_SCENE, last, || load(app, xml, None, None, None))
}

/// Load a scene; once it has loaded it counts as the one loaded last.
fn remember(
    last: &Mutex<String>,
    name: &str,
    load: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    load()?;
    *last.locked() = name.to_string();
    Ok(())
}

/// A copy of the setup from before a scene: for Undo (`before`), and now and then as a backup.
fn keep_before(app: &AppHandle, before: Option<crate::sceneundo::Before>) {
    let xml = before.and_then(|b| b.save(app));
    crate::backups::before_with(app, "loading a scene", xml.as_deref());
}

/// Put back the channels and controls a partial scene covers.
pub fn apply_partial(app: &AppHandle, api: &Api, scene: &Value) -> Result<(), String> {
    let snapshot = app.state::<Vm>().last.locked().clone();
    let mut lines = crate::partial_scene::script(scene, &snapshot)?;
    let keys = crate::partial_scene::validate_scope(&scene["scope"], &snapshot)?;
    if scene["scope"]["levels"].as_bool().unwrap_or(false) {
        app.state::<Vm>()
            .smooth
            .lock()
            .unwrap()
            .forget_channels(&keys);
    } else if scene["scope"]["mutes"].as_bool().unwrap_or(false) {
        let vm = app.state::<Vm>();
        let mut smooth = vm.smooth.locked();
        for key in &keys {
            lines.extend(smooth.scene_mute(
                key,
                scene["channels"][key]["mute"].as_bool().unwrap_or(false),
                Instant::now(),
            ));
        }
    }
    api.script(&lines)?;
    for part in crate::partial_scene::sound_values(scene, &snapshot)?.chunks(500) {
        crate::sound::set_many(api, part)?;
    }
    if scene["scope"]["levels"].as_bool().unwrap_or(false) {
        if let Some(channels) = scene["channels"].as_object() {
            let selected: Map<String, Value> = channels
                .iter()
                .filter(|(k, _)| keys.contains(k))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            restore_layers(api, &selected);
        }
    }
    if scene["scope"]["busModes"].as_bool().unwrap_or(false) {
        crate::upmix::apply_saved(app, &scene["autoUpmix"]);
    }
    if scene["scope"]["micProcessing"].as_bool().unwrap_or(false) {
        let mics = Value::Object(
            scene["mics"]
                .as_object()
                .into_iter()
                .flatten()
                .filter(|(k, _)| keys.contains(k))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect(),
        );
        crate::micfx::partial_scene_apply(app, &mics);
    }
    if scene["scope"]["apps"] == true {
        crate::sceneapps::apply(app, &scene["apps"]);
    }
    Ok(())
}

fn load(
    app: &AppHandle,
    xml: PathBuf,
    done: Option<Value>,
    mut before: Option<crate::sceneundo::Before>,
    own_fade: Option<u64>,
) -> Result<(), String> {
    crate::deviceeq::scene_loaded();
    let api = app
        .state::<Vm>()
        .api
        .clone()
        .ok_or("Voicemeeter isn't installed")?;
    let partial = crate::partial_scene::path(&xml);
    if partial.exists() {
        // A broken sidecar must fail closed, never fall through to whole-setup loading.
        let scene: Value =
            serde_json::from_slice(&std::fs::read(partial).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        // Checked before anything is kept or changed.
        let snapshot = app.state::<Vm>().last.locked().clone();
        crate::partial_scene::script(&scene, &snapshot)?;
        if let Some(b) = before {
            b.save_partial(app, &scene);
        }
        crate::backups::before(app, "loading a partial scene");
        // Parts load at once, unless this scene was given a fade.
        let lines = own_fade.filter(|ms| *ms > 0).map(|ms| (ms, partial_fade(&api, &scene, ms)));
        let Some((ms, lines)) = lines.filter(|(_, l)| !l.is_empty()) else {
            apply_partial(app, &api, &scene)?;
            if let Some(e) = done {
                let _ = app.emit("scene-auto", e);
            }
            return Ok(());
        };
        let (app, arriving) = (app.clone(), Arriving::begin());
        std::thread::spawn(move || {
            let _loading = crate::sceneundo::LOADING.locked();
            app.state::<Vm>().smooth.locked().forget(Instant::now(), Duration::from_millis(ms + 300));
            if let Err(e) = api.script(&lines) {
                log_warn!("Scene fade rejected: {e}");
            }
            std::thread::sleep(Duration::from_millis(ms + 60));
            if let Err(e) = apply_partial(&app, &api, &scene) {
                log_error!("Loading a partial scene failed: {e}");
                arriving.failed(&e);
                return;
            }
            if let Some(e) = done {
                let _ = app.emit("scene-auto", e);
            }
        });
        return Ok(());
    }
    // Each mic's clean-up on or off and its strength, if the scene saved them (main.rs).
    if let Some(v) = std::fs::read_to_string(xml.with_extension("micfx.json"))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
    {
        crate::micfx::scene_apply(app, &v);
        if let Some(apps) = v.get(crate::sceneapps::KEY) {
            if let Some(b) = &mut before {
                b.keep_apps(app, apps);
            }
            crate::sceneapps::apply(app, apps);
        }
    }
    let mut f = current_fades(app);
    if let Some(ms) = own_fade {
        f.on = ms > 0;
        f.scene_ms = ms.max(20);
    }
    let levels: Option<Map<String, Value>> = std::fs::read_to_string(levels_path(&xml))
        .ok()
        .and_then(|t| serde_json::from_str::<Value>(&t).ok())
        .and_then(|v| v.as_object().cloned());
    let app = app.clone();
    let saved = levels.clone();
    let Some(levels) = levels.filter(|_| f.on) else {
        app.state::<Vm>()
            .smooth
            .lock()
            .unwrap()
            .forget(Instant::now(), Duration::from_millis(1500));
        keep_before(&app, before);
        api.set_string("Command.Load", &xml.to_string_lossy())?;
        if let Some(e) = done {
            let _ = app.emit("scene-auto", e);
        }
        let arriving = Arriving::begin();
        std::thread::spawn(move || {
            let _arriving = arriving;
            // Bus modes once Voicemeeter has the scene in, as with the levels below.
            std::thread::sleep(Duration::from_millis(500));
            if let Some(saved) = saved {
                after_load(&api, &saved, false);
            }
            // An older scene without a levels file: record its levels so it fades next time.
            if !levels_path(&xml).exists() {
                std::thread::sleep(Duration::from_millis(400));
                if xml.exists() {
                    save_levels(&app, &xml);
                }
            }
        });
        return Ok(());
    };
    let arriving = Arriving::begin();
    std::thread::spawn(move || {
        let _loading = crate::sceneundo::LOADING.locked();
        keep_before(&app, before);
        let ms = f.scene_ms;
        app.state::<Vm>()
            .smooth
            .lock()
            .unwrap()
            .forget(Instant::now(), Duration::from_millis(ms + 1500));
        if let Err(e) = api.script(&fade_to(&api, &levels, ms)) {
            log_warn!("Scene fade rejected: {e}");
        }
        std::thread::sleep(Duration::from_millis(ms + 60));
        if let Err(e) = api.set_string("Command.Load", &xml.to_string_lossy()) {
            log_error!("Loading scene file failed: {e}");
            forget_scene(&xml.file_stem().unwrap_or_default().to_string_lossy());
            arriving.failed(&e);
            return;
        }
        if let Some(e) = done {
            let _ = app.emit("scene-auto", e);
        }
        // A scene saved while ducking holds the ducked level: bring those back up.
        std::thread::sleep(Duration::from_millis(500));
        if after_load(&api, &levels, true) {
            std::thread::sleep(Duration::from_millis(300));
        }
        drop(arriving);
    });
    Ok(())
}

/// The fades to where a scene has each channel, for what can be heard now.
fn fade_to(api: &Api, levels: &Map<String, Value>, ms: u64) -> Vec<String> {
    let mut lines = Vec::new();
    for (key, lv) in levels {
        if api.get_float(&format!("{key}.Gain")).is_none() || api.get_bool(&format!("{key}.Mute")) {
            continue; // not in this edition, or muted now: nothing to hear
        }
        if lv["mute"] == true {
            lines.push(fade_line(key, FLOOR, ms));
        } else if let Some(gain) = lv["gain"].as_f64() {
            lines.push(fade_line(key, gain as f32, ms));
        }
    }
    lines
}

/// The same for a scene with only some parts: just the levels and mutes it covers.
fn partial_fade(api: &Api, scene: &Value, ms: u64) -> Vec<String> {
    let covered: Map<String, Value> = crate::morph::covered(scene);
    // Without its level saved, a channel that ends up muted couldn't get its level back.
    let levels = covered.into_iter().filter(|(_, v)| !v["gain"].is_null()).collect();
    fade_to(api, &levels, ms)
}

/// What Voicemeeter's scene file leaves out or has wrong, once it's in: each input's level on
/// each output, devices, bus modes, and levels saved while ducking held them down. Returns
/// whether any level had to be put right.
fn after_load(api: &Api, levels: &Map<String, Value>, fade: bool) -> bool {
    let layered = restore_layers(api, levels);
    crate::share::scene_devices(api, levels);
    restore_modes(api, levels);
    let fix = level_lines(levels, &layered, fade, |key| api.get_float(&format!("{key}.Gain")));
    if let Err(e) = api.script(&fix) {
        log_warn!("Scene levels not put right: {e}");
    }
    !fix.is_empty()
}

/// The levels that aren't what the scene saved. `layered` are done already.
fn level_lines(
    levels: &Map<String, Value>,
    layered: &[String],
    fade: bool,
    now: impl Fn(&str) -> Option<f32>,
) -> Vec<String> {
    levels
        .iter()
        .filter(|(key, _)| !layered.contains(key))
        .filter_map(|(key, lv)| {
            let want = lv["gain"].as_f64()? as f32;
            ((now(key)? - want).abs() > 0.2).then(|| {
                if fade {
                    fade_line(key, want, 250)
                } else {
                    format!("{key}.Gain = {want:.2};")
                }
            })
        })
        .collect()
}

#[cfg(test)]
mod arriving_tests {
    use super::{remember, scene_settled, Arriving};
    use crate::LockExt;
    use std::sync::atomic::AtomicBool;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    #[test]
    fn a_scene_that_didnt_load_isnt_the_last_one() {
        let last = Mutex::new("Gaming".to_string());
        assert!(remember(&last, "Streaming", || Err("Voicemeeter isn't running".into())).is_err());
        assert_eq!(*last.locked(), "Gaming");
        assert!(remember(&last, "Streaming", || Ok(())).is_ok());
        assert_eq!(*last.locked(), "Streaming");
    }

    #[test]
    fn a_macro_waits_until_the_scene_is_in() {
        let go = AtomicBool::new(false);
        let a = Arriving::begin();
        let began = Instant::now();
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            a.failed("no such file");
        });
        assert_eq!(scene_settled(&go), Err("no such file".to_string()));
        assert!(began.elapsed() >= Duration::from_millis(140));
        assert_eq!(scene_settled(&go), Ok(()), "a failure is told once");
        // A macro that's stopped doesn't wait for the scene.
        let _still = Arriving::begin();
        let began = Instant::now();
        let _ = scene_settled(&AtomicBool::new(true));
        assert!(began.elapsed() < Duration::from_millis(100));
    }
}

#[cfg(test)]
mod mode_tests {
    use super::{level_lines, mode_lines};
    use serde_json::json;

    #[test]
    fn levels_a_scene_got_wrong_are_put_right_with_and_without_fades() {
        let saved = json!({
            "Strip[0]": { "gain": -6.0 },
            "Strip[1]": { "gain": -12.0 },
            "Strip[2]": { "gain": -3.0 },
            "Bus[0]": { "gain": null },
            "Bus[7]": { "gain": -1.0 },
        });
        let now = |key: &str| (key != "Bus[7]").then_some(-12.0);
        let lines = |fade| level_lines(saved.as_object().unwrap(), &["Strip[2]".to_string()], fade, now);
        assert_eq!(lines(false), vec!["Strip[0].Gain = -6.00;"]);
        assert_eq!(lines(true), vec!["Strip[0].FadeTo = (-6.0, 250);"]);
    }

    #[test]
    fn only_outputs_in_another_mode_are_put_back() {
        let saved = json!({
            "Bus[0]": { "mode": "UpMix41" },
            "Bus[1]": { "mode": "normal" },
            "Bus[2]": { "mode": "Loud" },
            "Bus[3]": {},
            "Strip[0]": { "mode": "UpMix41" },
        });
        let lines = mode_lines(saved.as_object().unwrap(), |key| match key {
            "Bus[0]" | "Bus[1]" => Some("normal".into()),
            _ => Some("Composite".into()),
        });
        assert_eq!(lines, vec!["Bus[0].mode.UpMix41 = 1;".to_string()]);
        // An output this edition doesn't have: left alone.
        assert!(mode_lines(saved.as_object().unwrap(), |_| None).is_empty());
    }
}

#[cfg(test)]
mod route_tests {
    use super::layer_of;

    #[test]
    fn outputs_map_to_potatos_gain_layers() {
        assert_eq!(layer_of("A1"), Some(0));
        assert_eq!(layer_of("A5"), Some(4));
        assert_eq!(layer_of("B1"), Some(5));
        assert_eq!(layer_of("B3"), Some(7));
        assert_eq!(layer_of("B4"), None);
        assert_eq!(layer_of("A0"), None);
        assert_eq!(layer_of("Mute"), None);
    }
}
