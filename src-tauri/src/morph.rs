//! Scene morph: one slider that glides between two scenes. Levels move along the way a fader does,
//! a channel that's muted in one of them fades out toward it, and sends switch halfway. Only what
//! both scenes cover moves; an equalizer, effects or devices change when a scene is loaded.
//!
//! The app, shortcuts, MIDI knobs and the Stream Deck dial share it. The mix from before the first
//! move is kept for Undo, the way it is for a scene.

use crate::midi::{db_to_pos, pos_to_db};
use crate::{api, fades, layers, partial_scene, scene_path, sceneundo, Settings, Vm};
use crate::LockExt;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const FLOOR: f32 = -60.0;
/// The first move goes from the mix as it is to the blend; after that the slider leads.
const FIRST_MS: u64 = 350;
const STEP_MS: u64 = 60;

struct Live {
    pair: [String; 2],
    ends: [Map<String, Value>; 2],
    /// 0 is the first scene, 100 the second.
    position: f32,
    /// What each channel was last set to.
    sent: HashMap<String, Blend>,
    began: Instant,
    moved: Instant,
    /// The scene that counted as loaded: loading another ends this.
    last: String,
}

static LIVE: Mutex<Option<Live>> = Mutex::new(None);
/// Which glide is running; a newer one, or a hand on the slider, ends it.
static GLIDE: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Debug, PartialEq, Default)]
struct Blend {
    gain: Option<f32>,
    mute: Option<bool>,
    layers: Option<Vec<f32>>,
    /// "A1" → on.
    sends: Vec<(String, bool)>,
}

/// One channel, `t` of the way (0 to 1) from how it is in `a` to how it is in `b`.
fn blend(a: &Value, b: &Value, t: f32) -> Blend {
    let db = |v: &Value| v.as_f64().map(|v| (v as f32).clamp(FLOOR, 12.0));
    let muted = [a["mute"] == true, b["mute"] == true];
    // At either end it's exactly what the scene has: its own level, muted or not.
    let end = if t <= 0.0 { Some(0) } else if t >= 1.0 { Some(1) } else { None };
    let level = |x: f32, y: f32| match end {
        Some(0) => x,
        Some(_) => y,
        None => {
            let p = |v: f32, off: bool| if off && !(muted[0] && muted[1]) { 0.0 } else { db_to_pos(v) };
            let (p, q) = (p(x, muted[0]), p(y, muted[1]));
            pos_to_db(p + (q - p) * t)
        }
    };
    let list = |v: &Value| -> Option<Vec<f32>> {
        let l = v["layers"].as_array().filter(|l| l.len() == layers::LAYERS)?;
        l.iter().map(db).collect()
    };
    let uneven = |l: &[f32]| l.iter().any(|v| (v - l[0]).abs() >= 0.05);
    let layered = match (list(a), list(b)) {
        (Some(x), Some(y)) if uneven(&x) || uneven(&y) => {
            Some(x.iter().zip(&y).map(|(x, y)| level(*x, *y)).collect())
        }
        _ => None,
    };
    let near = if t < 0.5 { a } else { b };
    let mut sends = Vec::new();
    for (field, bus) in [("a", "A"), ("b", "B")] {
        if let (Some(_), Some(list)) = (a[field].as_array().and(b[field].as_array()), near[field].as_array()) {
            for (i, v) in list.iter().enumerate() {
                let on = v.as_bool().unwrap_or(v.as_u64() == Some(1));
                sends.push((format!("{bus}{}", i + 1), on));
            }
        }
    }
    Blend {
        gain: db(&a["gain"]).zip(db(&b["gain"])).map(|(x, y)| level(x, y)),
        mute: (a["mute"].is_boolean() && b["mute"].is_boolean()).then(|| match end {
            Some(i) => muted[i],
            None => muted[0] && muted[1],
        }),
        layers: layered,
        sends,
    }
}

/// The channels a scene covers, with the parts of each it saved.
fn read(name: &str) -> Result<Map<String, Value>, String> {
    let xml = scene_path(name)?;
    let gone = || format!("The scene “{name}” no longer exists");
    if !xml.is_file() {
        return Err(gone());
    }
    let json = |p| -> Option<Value> { serde_json::from_slice(&std::fs::read(p).ok()?).ok() };
    let partial = partial_scene::path(&xml);
    if partial.exists() {
        let scene: Value = json(partial).ok_or("Couldn't read partial scene")?;
        return Ok(covered(&scene));
    }
    json(fades::levels_path(&xml))
        .and_then(|v| v.as_object().cloned())
        .ok_or_else(|| format!("Load “{name}” once first, so its levels are known"))
}

/// Of a scene with only some parts, just those.
pub fn covered(scene: &Value) -> Map<String, Value> {
    let keys = scene["scope"]["channels"].as_array().cloned().unwrap_or_default();
    let mut out = Map::new();
    for key in keys.iter().filter_map(|k| k.as_str()) {
        let ch = &scene["channels"][key];
        let mut part = Map::new();
        for (scope, fields) in [("levels", &["gain", "layers"][..]), ("mutes", &["mute"]), ("routes", &["a", "b"])] {
            if scene["scope"][scope] == true {
                for f in fields.iter().filter(|f| !ch[**f].is_null()) {
                    part.insert(f.to_string(), ch[*f].clone());
                }
            }
        }
        out.insert(key.to_string(), Value::Object(part));
    }
    out
}

fn picked(app: &AppHandle) -> Option<[String; 2]> {
    let state = app.state::<Settings>();
    let s = state.0.locked();
    let name = |k: &str| s["morph"][k].as_str().filter(|n| !n.is_empty()).map(String::from);
    Some([name("a")?, name("b")?])
}

/// Whether someone moved a level since the last step: then their mix is where the next move
/// starts, and it's kept for Undo.
fn disturbed(live: &Live, snap: &Value) -> bool {
    live.moved.elapsed() > Duration::from_secs(2)
        && live.sent.iter().any(|(key, b)| {
            let Some(ch) = channel(snap, key) else { return false };
            b.layers.is_none() && b.gain.is_some_and(|g| (ch["gain"].as_f64().unwrap_or(0.0) as f32 - g).abs() > 0.3)
                || b.mute.is_some_and(|m| ch["mute"].as_bool().is_some_and(|now| now != m))
        })
}

fn channel<'a>(snap: &'a Value, key: &str) -> Option<&'a Value> {
    let (list, i) = match key.strip_prefix("Strip[") {
        Some(r) => ("strips", r),
        None => ("buses", key.strip_prefix("Bus[")?),
    };
    snap[list].as_array()?.get(i.strip_suffix(']')?.parse::<usize>().ok()?)
}

fn begin(app: &AppHandle, pair: [String; 2], snap: &Value) -> Result<Live, String> {
    if pair[0] == pair[1] {
        return Err("Choose two different scenes".into());
    }
    let mut ends = [read(&pair[0])?, read(&pair[1])?];
    for i in [0, 1] {
        let other = ends[1 - i].clone();
        ends[i].retain(|k, _| other.contains_key(k) && channel(snap, k).is_some());
    }
    if ends[0].is_empty() {
        return Err("These two scenes have no channels in common".into());
    }
    let last = fades::last_scene();
    let keys: Vec<&String> = ends[0].keys().collect();
    sceneundo::Before::new(app, &format!("{} ↔ {}", pair[0], pair[1]), &last).save_partial(
        app,
        &json!({ "scope": { "channels": keys, "levels": true, "mutes": true, "routes": true } }),
    );
    let now = Instant::now();
    Ok(Live { pair, ends, position: 0.0, sent: HashMap::new(), began: now, moved: now, last })
}

/// Move the slider to `amount` (0 to 100), or by `amount` with `relative`. No pair means the one
/// chosen in Scenes.
pub fn change(app: &AppHandle, pair: Option<[String; 2]>, amount: f32, relative: bool) -> Result<Value, String> {
    GLIDE.fetch_add(1, Ordering::SeqCst);
    step(app, pair, amount, relative)
}

fn step(app: &AppHandle, pair: Option<[String; 2]>, amount: f32, relative: bool) -> Result<Value, String> {
    let pair = pair
        .or_else(|| picked(app))
        .ok_or("Choose two scenes under Scenes → Scene morph")?;
    let vm = app.state::<Vm>();
    let api = api(&vm)?;
    let snap = vm.last.locked().clone();
    if snap["connected"] != true {
        return Err("Voicemeeter isn't running".into());
    }
    let mut slot = LIVE.locked();
    let fresh = slot.as_ref().is_none_or(|l| l.pair != pair || l.last != fades::last_scene() || disturbed(l, &snap));
    if fresh {
        let from = slot.as_ref().filter(|l| l.pair == pair).map_or(0.0, |l| l.position);
        let mut live = begin(app, pair, &snap)?;
        live.position = from;
        *slot = Some(live);
    }
    let live = slot.as_mut().ok_or("Nothing to move")?;
    let position = if relative { live.position + amount } else { amount }.clamp(0.0, 100.0);
    let now = Instant::now();
    let ms = (FIRST_MS.saturating_sub(live.began.elapsed().as_millis() as u64)).max(STEP_MS);
    let mut lines = Vec::new();
    let mut smooth = vm.smooth.locked();
    let mut next = HashMap::new();
    for (key, a) in &live.ends[0] {
        let want = blend(a, &live.ends[1][key], position / 100.0);
        let was = live.sent.get(key);
        let current = channel(&snap, key);
        if let Some(mute) = want.mute {
            let now_muted = was.and_then(|w| w.mute).or(current.and_then(|c| c["mute"].as_bool()));
            if now_muted != Some(mute) {
                lines.extend(smooth.scene_mute(key, mute, now));
                if !mute {
                    lines.push(format!("{key}.Gain = {FLOOR:.2};")); // comes up from silence
                }
                lines.push(format!("{key}.Mute = {};", u8::from(mute)));
            }
        }
        let moved = |x: Option<f32>, y: Option<f32>| x.zip(y).is_none_or(|(x, y)| (x - y).abs() >= 0.05);
        let index = key.strip_prefix("Strip[").and_then(|k| k.strip_suffix(']')).and_then(|k| k.parse::<usize>().ok());
        match (&want.layers, index, want.gain) {
            (Some(l), Some(i), Some(gain)) => {
                if was.is_none_or(|w| w.layers != want.layers || w.mute != want.mute) {
                    let mut all = [0f32; layers::LAYERS];
                    all.copy_from_slice(l);
                    smooth.forget_channels(std::slice::from_ref(key));
                    lines.extend(layers::lines(i, &all, Some(ms)));
                    api.adopt_layers(i, gain, &all);
                }
            }
            (_, _, Some(gain)) if moved(was.and_then(|w| w.gain), Some(gain)) || was.is_some_and(|w| w.mute != want.mute) => {
                lines.extend(smooth.glide(key, gain, ms, now));
            }
            _ => {}
        }
        for (i, (bus, on)) in want.sends.iter().enumerate() {
            if was.and_then(|w| w.sends.get(i)).map(|s| s.1) != Some(*on) {
                lines.push(format!("{key}.{bus} = {};", u8::from(*on)));
            }
        }
        next.insert(key.clone(), want);
    }
    drop(smooth);
    api.script(&lines)?;
    live.sent = next;
    live.position = position;
    live.moved = now;
    let value = summary(live);
    drop(slot);
    let _ = app.emit("scene-morph", &value);
    Ok(value)
}

/// Glide to `to` over `ms`, until it's there, something else moves the slider or `stop` says so.
fn glide(app: &AppHandle, to: f32, ms: u64, stop: &AtomicBool) -> Result<(), String> {
    let turn = GLIDE.fetch_add(1, Ordering::SeqCst) + 1;
    let from = step(app, None, 0.0, true)?["position"].as_f64().unwrap_or(0.0) as f32;
    let began = Instant::now();
    loop {
        let t = (began.elapsed().as_millis() as f32 / ms.max(1) as f32).min(1.0);
        if GLIDE.load(Ordering::SeqCst) != turn || stop.load(Ordering::Relaxed) {
            return Ok(());
        }
        // Eased: a fade that starts and lands softly.
        let soft = t * t * (3.0 - 2.0 * t);
        step(app, None, from + (to - from) * soft, false)?;
        if t >= 1.0 {
            return Ok(());
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

/// A shortcut's target: "0", "50", "100" or "other" (the scene it's further from), and after a
/// colon the seconds it takes.
fn parse(target: &str, now: f32) -> Option<(f32, Option<f32>)> {
    let (to, secs) = match target.split_once(':') {
        Some((t, s)) => (t, Some(s.trim().parse::<f32>().ok().filter(|s| s.is_finite())?.clamp(0.0, 60.0))),
        None => (target, None),
    };
    let to = match to {
        "other" | "" => if now < 50.0 { 100.0 } else { 0.0 },
        n => n.parse::<f32>().ok().filter(|n| (0.0..=100.0).contains(n))?,
    };
    Some((to, secs))
}

/// The shortcut: starts gliding, and says why if it can't.
pub fn perform(app: &AppHandle, target: &str) -> Result<(), String> {
    static NEVER: AtomicBool = AtomicBool::new(false);
    if picked(app).is_none() {
        return Err("Choose two scenes under Scenes → Scene morph".into());
    }
    let (app, target) = (app.clone(), target.to_string());
    std::thread::spawn(move || {
        if let Err(e) = run(&app, &target, &NEVER) {
            log_warn!("Scene morph: {e}");
            crate::show_osd_alert(&app, "Scene morph", &e, "scene");
        }
    });
    Ok(())
}

/// The same for a macro, which goes on once it's there.
pub fn run(app: &AppHandle, target: &str, stop: &AtomicBool) -> Result<(), String> {
    let now = status(app)["position"].as_f64().unwrap_or(0.0) as f32;
    let (to, secs) = parse(target, now).ok_or("Choose where the scene morph goes")?;
    let secs = secs.or_else(|| app.state::<Settings>().0.locked()["morph"]["secs"].as_f64().map(|s| s as f32));
    glide(app, to, (secs.unwrap_or(3.0).clamp(0.0, 60.0) * 1000.0) as u64, stop)
}

fn summary(live: &Live) -> Value {
    json!({ "position": live.position.round(), "a": live.pair[0], "b": live.pair[1] })
}

/// `{ position, a, b }`; without `a` and `b` no scenes are chosen yet.
pub fn status(app: &AppHandle) -> Value {
    let pair = picked(app);
    if let Some(live) = LIVE.locked().as_ref() {
        if pair.as_ref() == Some(&live.pair) && live.last == fades::last_scene() {
            return summary(live);
        }
    }
    match pair {
        Some([a, b]) => json!({ "position": if fades::last_scene() == b { 100 } else { 0 }, "a": a, "b": b }),
        None => json!({ "position": 0 }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ch(gain: f32, mute: bool) -> Value {
        json!({ "gain": gain, "mute": mute, "a": [true, false], "b": [false] })
    }

    #[test]
    fn each_end_is_exactly_that_scene() {
        let (a, b) = (ch(-3.7, false), ch(-21.3, true));
        assert_eq!(blend(&a, &b, 0.0).gain, Some(-3.7));
        assert_eq!(blend(&a, &b, 0.0).mute, Some(false));
        let end = blend(&a, &b, 1.0);
        assert_eq!((end.gain, end.mute), (Some(-21.3), Some(true)), "unmuting it later brings its own level");
    }

    #[test]
    fn a_channel_muted_in_one_scene_fades_out_toward_it() {
        let (a, b) = (ch(0.0, false), ch(0.0, true));
        let at = |t| blend(&a, &b, t);
        assert!(at(0.25).gain > at(0.5).gain && at(0.5).gain > at(0.9).gain);
        assert!(at(0.99).gain.unwrap() < -45.0);
        assert_eq!(at(0.99).mute, Some(false), "only muted once it's silent");
        let both = blend(&ch(0.0, true), &ch(-10.0, true), 0.5);
        assert_eq!(both.mute, Some(true));
        assert!(both.gain.unwrap() > -10.0);
    }

    #[test]
    fn sends_switch_halfway_and_only_what_both_cover_moves() {
        let a = json!({ "gain": 0.0, "a": [true, 0], "b": [1] });
        let b = json!({ "gain": -6.0, "a": [false, 1], "b": [1] });
        let on = |t| blend(&a, &b, t).sends;
        assert_eq!(on(0.49), [("A1".into(), true), ("A2".into(), false), ("B1".into(), true)]);
        assert_eq!(on(0.5), [("A1".into(), false), ("A2".into(), true), ("B1".into(), true)]);
        assert_eq!(blend(&a, &b, 0.5).mute, None);
        assert!(blend(&json!({ "mute": true }), &b, 0.5).gain.is_none());
        assert!(blend(&json!({ "gain": 0.0 }), &b, 0.5).sends.is_empty());
    }

    #[test]
    fn levels_per_output_glide_too() {
        let flat = json!({ "gain": 0.0, "layers": [0, 0, 0, 0, 0, 0, 0, 0] });
        let mix = json!({ "gain": 0.0, "layers": [0, -10, 0, 0, 0, 0, 0, -60] });
        assert_eq!(blend(&flat, &flat, 0.5).layers, None, "all the same: the channel's own level does it");
        let l = blend(&flat, &mix, 0.5).layers.unwrap();
        assert_eq!(l[0], 0.0);
        assert!(l[1] < -3.0 && l[1] > -7.0 && l[7] < -12.0, "{l:?}");
        assert_eq!(blend(&flat, &mix, 1.0).layers.unwrap()[7], -60.0);
    }

    #[test]
    fn a_partial_scene_gives_only_its_parts() {
        let s = json!({ "scope": { "channels": ["Strip[0]"], "levels": true, "mutes": false, "routes": false },
            "channels": { "Strip[0]": { "gain": -4.0, "mute": true, "a": [true] }, "Bus[0]": { "gain": 0.0 } } });
        assert_eq!(Value::Object(covered(&s)), json!({ "Strip[0]": { "gain": -4.0 } }));
    }

    #[test]
    fn targets() {
        assert_eq!(parse("100", 0.0), Some((100.0, None)));
        assert_eq!(parse("other", 0.0), Some((100.0, None)));
        assert_eq!(parse("other:1.5", 80.0), Some((0.0, Some(1.5))));
        assert_eq!(parse("120", 0.0), None);
        assert_eq!(parse("50:x", 0.0), None);
    }
}
