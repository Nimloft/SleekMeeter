//! MIDI controllers: faders and knobs move a channel's level, and buttons or pads run the same
//! actions as shortcuts (mute, a scene, a sound, Be right back...). Settings → Controls → MIDI
//! controller learns each control: press Add, then move or press it.
//!
//! Sleekmeeter opens only the controllers its mappings use (all of them while learning), so a
//! keyboard you play in a music app stays free. Windows lets one app at a time open a MIDI
//! device, so a controller that Voicemeeter's own MIDI mapping holds shows as in use.
//!
//! Faders pick up: one that's far from the channel's level does nothing until it passes it, so
//! the level never jumps when you first touch it. An endless knob ("rel": 1 to 3, the three ways
//! controllers send one) moves the level from where it is, so it needs none of that.
//!
//! Feedback, when it's on: the mixer's state goes back to the controller, so motor faders move
//! and buttons light up while what they do is on. A control you're touching is left alone.

use crate::LockExt;

use crate::{actions, fades, Settings, Vm};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// One message from a controller, as Sleekmeeter uses it.
#[derive(Clone, Debug, PartialEq)]
pub struct Control {
    /// "cc" (most faders, knobs and buttons), "note" (pads and keys), "pb" (pitch bend, which
    /// motor faders on Mackie-style controllers send).
    pub kind: &'static str,
    /// MIDI channel, 0 to 15.
    pub ch: u8,
    /// Controller or note number (0 for pitch bend).
    pub num: u8,
    /// 0 to 1.
    pub value: f32,
    /// For buttons: pressed (note on, CC 64 and up) or released.
    pub pressed: bool,
}

/// Read a short MIDI message as winmm packs it: status | data1 << 8 | data2 << 16.
pub fn parse(m: u32) -> Option<Control> {
    let status = (m & 0xff) as u8;
    let d1 = ((m >> 8) & 0x7f) as u8;
    let d2 = ((m >> 16) & 0x7f) as u8;
    let ch = status & 0x0f;
    match status & 0xf0 {
        0xB0 => Some(Control {
            kind: "cc",
            ch,
            num: d1,
            value: d2 as f32 / 127.0,
            pressed: d2 >= 64,
        }),
        0x90 if d2 > 0 => Some(Control {
            kind: "note",
            ch,
            num: d1,
            value: d2 as f32 / 127.0,
            pressed: true,
        }),
        0x90 | 0x80 => Some(Control {
            kind: "note",
            ch,
            num: d1,
            value: 0.0,
            pressed: false,
        }),
        0xE0 => {
            let v = ((d2 as u32) << 7) | d1 as u32;
            Some(Control {
                kind: "pb",
                ch,
                num: 0,
                value: v as f32 / 16383.0,
                pressed: false,
            })
        }
        _ => None,
    }
}

/// The mixer's fader curve (src/app/01-core.js TAPER): a fader position 0..1 to dB, so a hardware fader
/// halfway up sits where the on-screen one does.
const TAPER: [(f32, f32); 6] = [
    (-60.0, 0.0),
    (-40.0, 0.17),
    (-20.0, 0.44),
    (-10.0, 0.64),
    (0.0, 0.84),
    (12.0, 1.0),
];

pub fn pos_to_db(p: f32) -> f32 {
    let p = p.clamp(0.0, 1.0);
    for w in TAPER.windows(2) {
        let ((d0, p0), (d1, p1)) = (w[0], w[1]);
        if p <= p1 {
            let db = d0 + (p - p0) / (p1 - p0) * (d1 - d0);
            return (db * 10.0).round() / 10.0;
        }
    }
    12.0
}

/// The other way round: where on a fader a level is, 0 to 1.
pub fn db_to_pos(db: f32) -> f32 {
    let db = db.clamp(TAPER[0].0, 12.0);
    for w in TAPER.windows(2) {
        let ((d0, p0), (d1, p1)) = (w[0], w[1]);
        if db <= d1 {
            return p0 + (db - d0) / (d1 - d0) * (p1 - p0);
        }
    }
    1.0
}

/// One mapping from Settings: `{ dev, kind, ch, num, action, target }`. `dev` "" = any device.
#[derive(Clone, Debug, PartialEq)]
struct Map {
    dev: String,
    kind: String,
    ch: u8,
    num: u8,
    action: String,
    target: String,
    /// 0 for a knob or fader with a position; else how an endless one says which way it turned.
    rel: u8,
}

/// How far an endless knob turned, up or down, in the way it sends it: 1 = 1 up and 127 down,
/// 2 = 65 up and 63 down, 3 = 1 up and 65 down. Bigger numbers are faster turns.
fn turn(rel: u8, value: f32) -> i32 {
    let v = (value * 127.0).round() as i32;
    match rel {
        1 if v > 64 => v - 128,
        1 => v,
        2 => v - 64,
        3 if v > 64 => 64 - v,
        3 => v % 64,
        _ => 0,
    }
}

fn maps(s: &Value) -> Vec<Map> {
    s["midi"]["maps"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|m| {
                    Some(Map {
                        dev: m["dev"].as_str().unwrap_or("").to_string(),
                        kind: m["kind"].as_str()?.to_string(),
                        ch: m["ch"].as_u64()? as u8,
                        num: m["num"].as_u64().unwrap_or(0) as u8,
                        action: m["action"].as_str()?.to_string(),
                        target: m["target"].as_str().unwrap_or("").to_string(),
                        rel: m["rel"].as_u64().filter(|r| *r <= 3).unwrap_or(0) as u8,
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

impl Map {
    fn key(&self) -> String {
        format!(
            "{}|{}|{}|{}|{}|{}",
            self.dev, self.kind, self.ch, self.num, self.action, self.target
        )
    }
}

/// The message that puts a control at `value` (0 to 1), packed for winmm: lit or dark for a
/// button, a position for a fader.
fn message(m: &Map, value: f32) -> Option<u32> {
    let v = value.clamp(0.0, 1.0);
    let ch = (m.ch & 0x0f) as u32;
    let seven = (v * 127.0).round() as u32;
    match m.kind.as_str() {
        "cc" => Some(0xB0 | ch | (m.num as u32) << 8 | seven << 16),
        "note" => Some(0x90 | ch | (m.num as u32) << 8 | seven << 16),
        "pb" => {
            let n = (v * 16383.0).round() as u32;
            Some(0xE0 | ch | (n & 0x7f) << 8 | (n >> 7) << 16)
        }
        _ => None,
    }
}

/// Volume (0 to 100) and mute of the apps the controls are for, by target.
type Apps = HashMap<String, (f32, bool)>;
const APP_LIGHTS: [&str; 4] = ["appfader", "appmute", "appmuteon", "appmuteoff"];

/// What a control should show: a level, or 1 while what the button does is on. None for
/// buttons with nothing to show (a restart, the next scene).
fn shown(app: &AppHandle, api: &crate::vm::Api, s: &Value, apps: &Apps, m: &Map) -> Option<f32> {
    let t = m.target.as_str();
    let flag = |b: bool| Some(if b { 1.0 } else { 0.0 });
    let channel = t.starts_with("Strip[") || t.starts_with("Bus[");
    let param = |tail: &str| api.get_float(&format!("{t}.{tail}")).map(|v| v.min(1.0));
    let obs = |k: &str| crate::obs::status()[k] == true;
    match m.action.as_str() {
        "fader" if channel && m.kind != "note" => {
            Some(db_to_pos(api.get_float(&format!("{t}.Gain"))?))
        }
        "appfader" if m.kind != "note" => apps.get(t).map(|(volume, _)| volume / 100.0),
        "morphfader" if m.kind != "note" => {
            crate::morph::status(app)["position"].as_f64().map(|p| p as f32 / 100.0)
        }
        "appmute" | "appmuteon" => flag(apps.get(t).is_some_and(|a| a.1)),
        "appmuteoff" => flag(apps.get(t).is_some_and(|a| !a.1)),
        "mute" | "muteon" if channel => param("Mute"),
        "muteoff" if channel => param("Mute").map(|v| 1.0 - v),
        "solo" if channel => param("Solo"),
        "route" | "routeon" => api.get_float(t).map(|v| v.min(1.0)),
        "eq" if channel => param("EQ.on"),
        "eqab" if channel => param("EQ.AB"),
        "voicefx" if channel => param("Pitch.On"),
        "brb" | "brbon" => flag(crate::brb::is_on(app)),
        "duck" => flag(s["ducking"]["on"] == true),
        "replay" => flag(crate::replay::status()["running"] == true),
        "record" => {
            flag(app.state::<Vm>().last.locked()["recorder"]["recording"] == true)
        }
        "livemix" => flag(crate::livemix::status(app)["on"] == true),
        "musicguard" => flag(app.state::<Vm>().last.locked()["musicGuard"] == true),
        "scene" => flag(fades::last_scene() == t),
        "output" => flag(app.state::<Vm>().last.locked()["outputProfile"].as_str() == Some(t)),
        "sound" => flag(crate::sounds::playing().iter().any(|n| n == t)),
        "macro" => flag(crate::macros::running().iter().any(|n| n == t)),
        "obsstream" => flag(obs("live")),
        "obsrecord" => flag(obs("recording")),
        "obsscene" => flag(crate::obs::status()["scene"].as_str() == Some(t)),
        "discordmute" => flag(crate::discord::status()["mute"] == true),
        "discorddeaf" => flag(crate::discord::status()["deaf"] == true),
        "theme" => flag(!t.is_empty() && crate::settings::theme(s) == t),
        "micfx" => {
            let all = crate::micfx::api_state(app);
            let on = |v: &Value| v["on"] == true;
            if t.is_empty() {
                flag(all.as_object()?.values().any(on))
            } else {
                flag(on(&all[t]))
            }
        }
        _ => None,
    }
}

/// When each control was last touched (feedback waits for the hand to leave it).
static TOUCHED: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);

/// Send the mixer's state to the controllers while feedback is on.
fn feedback_loop(app: AppHandle) {
    #[cfg(windows)]
    {
        let mut out: Vec<(String, imp::Out)> = Vec::new();
        // The last message sent for each device and control.
        let mut sent: HashMap<(String, String), u32> = HashMap::new();
        let mut looked = Instant::now() - Duration::from_secs(60);
        // Copying the settings 16 times a second would be a waste: twice is plenty.
        let mut copied: Option<Instant> = None;
        let (mut s, mut list) = (Value::Null, Vec::new());
        let (mut apps, mut apps_at) = (Apps::new(), None::<(Instant, u64)>);
        loop {
            let mut gen = crate::settings::generation();
            if copied.is_none_or(|t| t.elapsed() > Duration::from_millis(500)) {
                copied = Some(Instant::now());
                let st = app.state::<Settings>();
                let all = st.0.locked();
                s = json!({ "midi": all["midi"], "ducking": all["ducking"], "theme": all["theme"], "oled": all["oled"] });
                let on = s["midi"]["on"] == true && s["midi"]["feedback"] == true;
                list = if on { maps(&s) } else { Vec::new() };
            }
            if list.is_empty() {
                // Leave no lights on.
                for ((dev, _), msg) in sent.drain() {
                    if let Some((_, o)) = out.iter().find(|(n, _)| *n == dev) {
                        if matches!(msg & 0xf0, 0x90) {
                            o.send(msg & 0xffff);
                        }
                    }
                }
                out.clear();
                FEEDBACK.locked().clear();
                looked = Instant::now() - Duration::from_secs(60);
                crate::settings::wait_changed(&mut gen, Duration::from_secs(10));
                copied = None;
                continue;
            }
            // The outputs that belong to the controllers in use, looked up every 3 s.
            if looked.elapsed() > Duration::from_secs(3) {
                looked = Instant::now();
                let inputs = NAMES.locked().clone();
                let wanted: Vec<String> = inputs
                    .iter()
                    .filter(|n| list.iter().any(|m| m.dev.is_empty() || m.dev == **n))
                    .cloned()
                    .collect();
                let names = imp::out_names();
                let gone = |n: &String| {
                    !wanted.contains(n) || !names.iter().any(|o| *o == out_name(n))
                };
                out.retain(|(n, _)| !gone(n));
                sent.retain(|(n, _), _| !gone(n));
                for n in &wanted {
                    if out.iter().any(|(o, _)| o == n) {
                        continue;
                    }
                    let Some(i) = names.iter().position(|o| *o == out_name(n)) else {
                        continue;
                    };
                    if let Some(o) = imp::open_out(i) {
                        log_info!("MIDI: sending the mixer's state to {n}");
                        out.push((n.clone(), o));
                    }
                }
                *FEEDBACK.locked() = out.iter().map(|(n, _)| n.clone()).collect();
            }
            // Apps take longer to read: every second, and at once after Sleekmeeter changed one.
            let app_maps = || list.iter().filter(|m| APP_LIGHTS.contains(&m.action.as_str()));
            let changes = crate::appvol::changes();
            if !out.is_empty()
                && app_maps().next().is_some()
                && apps_at.is_none_or(|(at, n)| n != changes || at.elapsed() > Duration::from_secs(1))
            {
                apps = crate::appctl::states(&app, app_maps().map(|m| m.target.as_str()));
                apps_at = Some((Instant::now(), changes));
            }
            if let (false, Some(api)) = (out.is_empty(), app.state::<Vm>().api.clone()) {
                for m in &list {
                    let key = m.key();
                    let wait = if matches!(m.action.as_str(), "fader" | "appfader" | "morphfader") { 700 } else { 200 };
                    let touched = TOUCHED
                        .locked()
                        .as_ref()
                        .and_then(|t| t.get(&key).copied());
                    if touched.is_some_and(|t| t.elapsed() < Duration::from_millis(wait)) {
                        // Send again once it's let go: some buttons switch their own light.
                        sent.retain(|(_, k), _| *k != key);
                        continue;
                    }
                    let Some(msg) = shown(&app, &api, &s, &apps, m).and_then(|v| message(m, v)) else {
                        continue;
                    };
                    for (n, o) in out.iter().filter(|(n, _)| m.dev.is_empty() || m.dev == *n) {
                        let slot = (n.clone(), key.clone());
                        if sent.get(&slot) != Some(&msg) {
                            o.send(msg);
                            sent.insert(slot, msg);
                        }
                    }
                }
            }
            std::thread::sleep(Duration::from_millis(60));
        }
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

/// Controllers feedback goes to, for Settings.
static FEEDBACK: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Windows names the two halves of one controller alike, but for "MIDIIN2 (X)" / "MIDIOUT2 (X)".
fn out_name(input: &str) -> String {
    input.replace("MIDIIN", "MIDIOUT")
}

/// Soft takeover for one fader.
#[derive(Default)]
pub struct Pickup {
    picked: bool,
    last_want: Option<f32>,
    /// The level Sleekmeeter set last; a different level means someone else moved it.
    last_set: Option<f32>,
    set_at: Option<Instant>,
}

impl Pickup {
    pub fn set(&mut self, level: f32) {
        self.last_set = Some(level);
        self.set_at = Some(Instant::now());
    }

    /// The level now, given what Voicemeeter says it is. It says so a moment late: until then
    /// it's the one that was just set, or a quickly moved fader would seem to be moved by
    /// someone else and let go.
    fn level(&self, read: f32) -> f32 {
        let fresh = self.set_at.is_some_and(|t| t.elapsed() < Duration::from_millis(400));
        self.last_set.filter(|_| fresh).unwrap_or(read)
    }
}

/// Should this fader move the level yet? Picks up within 1.5 dB, or when it passes the level.
pub fn pick_up(p: &mut Pickup, want: f32, current: f32) -> bool {
    if let Some(set) = p.last_set {
        if (current - set).abs() > 0.6 {
            p.picked = false;
            p.last_set = None;
        }
    }
    if !p.picked {
        let crossed = p
            .last_want
            .is_some_and(|prev| (prev - current).signum() != (want - current).signum());
        if (want - current).abs() <= 1.5 || crossed {
            p.picked = true;
        }
    }
    p.last_want = Some(want);
    p.picked
}

static TX: Mutex<Option<Sender<(usize, u32)>>> = Mutex::new(None);
/// Device names by the index winmm opened them with.
static NAMES: Mutex<Vec<String>> = Mutex::new(Vec::new());
static LEARNING: AtomicBool = AtomicBool::new(false);
static STATUS: Mutex<Value> = Mutex::new(Value::Null);

/// `{ on, devices: [{ name, open, error }] }` for Settings.
pub fn status() -> Value {
    let s = STATUS.locked().clone();
    if s.is_null() {
        json!({ "on": false, "devices": [], "feedback": [] })
    } else {
        let mut s = s;
        s["feedback"] = json!(FEEDBACK.locked().clone());
        s
    }
}

/// Start or stop learning: the next control moved is sent to the UI as "midi-learned".
pub fn learn(on: bool) {
    LEARNING.store(on, Ordering::Relaxed);
}

pub fn spawn(app: AppHandle) {
    let (tx, rx) = channel();
    *TX.locked() = Some(tx);
    let devices_app = app.clone();
    std::thread::spawn(move || device_loop(devices_app));
    let feedback_app = app.clone();
    std::thread::spawn(move || feedback_loop(feedback_app));
    std::thread::spawn(move || handle_loop(app, rx));
}

/// Open the controllers the mappings use (every one while learning), and keep them open.
fn device_loop(app: AppHandle) {
    #[cfg(windows)]
    {
        let mut open: Vec<(String, imp::Port)> = Vec::new();
        // Why a device couldn't be opened, and when that was (it's tried again after 10 s).
        let mut errors: HashMap<String, (String, Instant)> = HashMap::new();
        let mut names_seen: Vec<String> = Vec::new();
        loop {
            let mut gen = crate::settings::generation();
            let (on, wanted_devs) = {
                let state = app.state::<Settings>();
                let s = state.0.locked();
                let on = s["midi"]["on"].as_bool().unwrap_or(false);
                (on, maps(&s).into_iter().map(|m| m.dev).collect::<Vec<_>>())
            };
            let names = imp::names();
            if names != names_seen {
                // Plugged in or out: indexes may have moved, so open everything again.
                open.clear();
                errors.clear();
                *NAMES.locked() = names.clone();
                names_seen = names.clone();
            }
            let learning = LEARNING.load(Ordering::Relaxed);
            let want =
                |n: &String| on && (learning || wanted_devs.iter().any(|d| d.is_empty() || d == n));
            open.retain(|(n, _)| want(n));
            for (i, n) in names.iter().enumerate() {
                let waiting = errors
                    .get(n)
                    .is_some_and(|(_, at)| at.elapsed() < Duration::from_secs(10));
                if !want(n) || open.iter().any(|(o, _)| o == n) || (waiting && !learning) {
                    continue;
                }
                match imp::open(i) {
                    Ok(p) => {
                        log_info!("MIDI: listening to {n}");
                        errors.remove(n);
                        open.push((n.clone(), p));
                    }
                    Err(e) => {
                        if errors.get(n).map(|(m, _)| m) != Some(&e) {
                            log_warn!("MIDI: couldn't open {n}: {e}");
                        }
                        errors.insert(n.clone(), (e, Instant::now()));
                    }
                }
            }
            if !on {
                errors.clear();
            }
            let devices: Vec<Value> = names
                .iter()
                .map(|n| {
                    json!({
                        "name": n,
                        "open": open.iter().any(|(o, _)| o == n),
                        "error": errors.get(n).map(|(m, _)| m.clone()).unwrap_or_default(),
                    })
                })
                .collect();
            *STATUS.locked() = json!({ "on": on, "devices": devices });
            // On: look again every second, for new devices, settings and learning. Off: nothing is
            // open, so wait for a settings change, refreshing the device list every 10 s for Settings.
            if on {
                std::thread::sleep(Duration::from_secs(1));
            } else {
                crate::settings::wait_changed(&mut gen, Duration::from_secs(10));
            }
        }
    }
    #[cfg(not(windows))]
    {
        let _ = app;
    }
}

/// Turn messages into level changes and actions.
fn handle_loop(app: AppHandle, rx: Receiver<(usize, u32)>) {
    let mut pickups: HashMap<String, Pickup> = HashMap::new();
    let mut held: HashMap<String, bool> = HashMap::new();
    // Where an endless knob left a level: Voicemeeter reports it a moment later.
    let mut turned: HashMap<String, (Instant, f32)> = HashMap::new();
    let mut cached: (Instant, Vec<Map>) = (Instant::now() - Duration::from_secs(10), Vec::new());
    for (index, raw) in rx {
        let Some(c) = parse(raw) else { continue };
        let dev = NAMES
            .lock()
            .unwrap()
            .get(index)
            .cloned()
            .unwrap_or_default();
        if LEARNING.load(Ordering::Relaxed) {
            // A note off or a button let go isn't something to learn.
            if c.kind == "note" && !c.pressed {
                continue;
            }
            LEARNING.store(false, Ordering::Relaxed);
            let _ = app.emit(
                "midi-learned",
                json!({ "dev": dev, "kind": c.kind, "ch": c.ch, "num": c.num }),
            );
            continue;
        }
        if cached.0.elapsed() > Duration::from_millis(500) {
            let state = app.state::<Settings>();
            let s = state.0.locked();
            cached = (
                Instant::now(),
                if s["midi"]["on"].as_bool().unwrap_or(false) {
                    maps(&s)
                } else {
                    Vec::new()
                },
            );
        }
        for m in cached.1.iter().filter(|m| {
            m.kind == c.kind && m.ch == c.ch && m.num == c.num && (m.dev.is_empty() || m.dev == dev)
        }) {
            let key = m.key();
            TOUCHED
                .locked()
                .get_or_insert_with(HashMap::new)
                .insert(key.clone(), Instant::now());
            if m.action == "appfader" {
                use crate::appctl::Turn;
                let by = match m.kind.as_str() {
                    "note" => continue,
                    "cc" if m.rel > 0 => match turn(m.rel, c.value).clamp(-12, 12) {
                        0 => continue,
                        n => Turn::By(n as f32 * 2.0),
                    },
                    _ => Turn::Fader(c.value * 100.0),
                };
                crate::appctl::turn(&app, &m.target, by, true);
                continue;
            }
            if m.action == "morphfader" {
                let (amount, relative) = match m.kind.as_str() {
                    "note" => continue,
                    "cc" if m.rel > 0 => match turn(m.rel, c.value).clamp(-12, 12) {
                        0 => continue,
                        n => (n as f32 * 2.0, true),
                    },
                    _ => (c.value * 100.0, false),
                };
                if let Err(e) = crate::morph::change(&app, None, amount, relative) {
                    log_warn!("MIDI: {e}");
                }
                continue;
            }
            if m.action == "fader" {
                if !(m.target.starts_with("Strip[") || m.target.starts_with("Bus[")) {
                    continue;
                }
                let Some(api) = app.state::<Vm>().api.clone() else {
                    continue;
                };
                let gain = format!("{}.Gain", m.target);
                if m.rel > 0 && m.kind == "cc" {
                    let by = turn(m.rel, c.value).clamp(-12, 12) as f32 * 0.5;
                    let from = turned
                        .get(&key)
                        .filter(|(at, _)| at.elapsed() < Duration::from_millis(400))
                        .map(|(_, v)| *v)
                        .or_else(|| api.get_float(&gain))
                        .unwrap_or(0.0);
                    let want = ((from + by) * 10.0).round() / 10.0;
                    let want = want.clamp(TAPER[0].0, 12.0);
                    turned.insert(key, (Instant::now(), want));
                    if by != 0.0 {
                        if let Err(e) = fades::set_float(&app, &api, &gain, want) {
                            log_warn!("MIDI: {e}");
                        }
                    }
                    continue;
                }
                let want = pos_to_db(c.value);
                let p = pickups.entry(key).or_default();
                let current = p.level(api.get_float(&gain).unwrap_or(0.0));
                if pick_up(p, want, current) && (want - current).abs() >= 0.05 {
                    match fades::set_float(&app, &api, &gain, want) {
                        Ok(()) => p.set(want),
                        Err(e) => log_warn!("MIDI: {e}"),
                    }
                }
                continue;
            }
            // Buttons: act once per press (a CC button sends a value when pressed and again
            // when let go).
            let was = held.insert(key, c.pressed).unwrap_or(false);
            if c.pressed && (!was || c.kind == "note") {
                if let Err(e) = actions::perform(&app, &m.action, &m.target) {
                    log_warn!("MIDI: {e}");
                }
            }
        }
    }
}

#[cfg(windows)]
mod imp {
    use super::TX;
    use windows_sys::Win32::Media::Audio::{
        midiInClose, midiInGetDevCapsW, midiInGetNumDevs, midiInOpen, midiInReset, midiInStart,
        midiInStop, midiOutClose, midiOutGetDevCapsW, midiOutGetNumDevs, midiOutOpen, midiOutShortMsg,
        CALLBACK_FUNCTION, CALLBACK_NULL, HMIDIIN, HMIDIOUT, MIDIINCAPSW, MIDIOUTCAPSW,
    };

    const MIM_DATA: u32 = 0x3C3;
    const MMSYSERR_ALLOCATED: u32 = 4;

    pub fn count() -> usize {
        unsafe { midiInGetNumDevs() as usize }
    }

    pub fn names() -> Vec<String> {
        (0..count())
            .map(|i| {
                let mut caps: MIDIINCAPSW = unsafe { std::mem::zeroed() };
                let r = unsafe {
                    midiInGetDevCapsW(i, &mut caps, std::mem::size_of::<MIDIINCAPSW>() as u32)
                };
                if r != 0 {
                    return format!("MIDI device {}", i + 1);
                }
                let name = caps.szPname;
                let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
                String::from_utf16_lossy(&name[..end])
            })
            .collect()
    }

    pub fn out_names() -> Vec<String> {
        (0..unsafe { midiOutGetNumDevs() } as usize)
            .map(|i| {
                let mut caps: MIDIOUTCAPSW = unsafe { std::mem::zeroed() };
                let size = std::mem::size_of::<MIDIOUTCAPSW>() as u32;
                if unsafe { midiOutGetDevCapsW(i, &mut caps, size) } != 0 {
                    return String::new();
                }
                let name = caps.szPname;
                let end = name.iter().position(|&c| c == 0).unwrap_or(name.len());
                String::from_utf16_lossy(&name[..end])
            })
            .collect()
    }

    /// The sending half of a controller.
    pub struct Out(HMIDIOUT);

    impl Out {
        pub fn send(&self, msg: u32) {
            unsafe { midiOutShortMsg(self.0, msg) };
        }
    }

    impl Drop for Out {
        fn drop(&mut self) {
            unsafe { midiOutClose(self.0) };
        }
    }

    /// None when another app has it: tried again on the next look.
    pub fn open_out(index: usize) -> Option<Out> {
        let mut h: HMIDIOUT = std::ptr::null_mut();
        let r = unsafe { midiOutOpen(&mut h, index as u32, 0, 0, CALLBACK_NULL) };
        (r == 0).then_some(Out(h))
    }

    /// Runs on winmm's thread: hand the message on and return straight away.
    unsafe extern "system" fn on_midi(
        _h: HMIDIIN,
        msg: u32,
        instance: usize,
        p1: usize,
        _p2: usize,
    ) {
        if msg == MIM_DATA {
            if let Ok(tx) = TX.try_lock() {
                if let Some(tx) = tx.as_ref() {
                    let _ = tx.send((instance, p1 as u32));
                }
            }
        }
    }

    pub struct Port(HMIDIIN);
    // The handle is only used to close the device, from whichever thread owns the Port.
    unsafe impl Send for Port {}

    impl Drop for Port {
        fn drop(&mut self) {
            unsafe {
                midiInStop(self.0);
                midiInReset(self.0);
                midiInClose(self.0);
            }
        }
    }

    pub fn open(index: usize) -> Result<Port, String> {
        let mut h: HMIDIIN = std::ptr::null_mut();
        let r = unsafe {
            midiInOpen(
                &mut h,
                index as u32,
                on_midi as *const () as usize,
                index,
                CALLBACK_FUNCTION,
            )
        };
        match r {
            0 => {}
            MMSYSERR_ALLOCATED => {
                return Err("Another app is using it. If that's Voicemeeter, set its MIDI Mapping input to none.".into())
            }
            n => return Err(format!("Windows couldn't open it (error {n})")),
        }
        let port = Port(h);
        if unsafe { midiInStart(h) } != 0 {
            return Err("Windows couldn't start it".into());
        }
        Ok(port)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn messages_are_read_as_controls() {
        // CC 7 on channel 1 at 127.
        let c = parse(0xB0 | 7 << 8 | 127 << 16).unwrap();
        assert_eq!(
            (c.kind, c.ch, c.num, c.value, c.pressed),
            ("cc", 0, 7, 1.0, true)
        );
        // Note 36 on channel 10, then the same note with velocity 0 (a note off).
        let on = parse(0x99 | 36 << 8 | 100 << 16).unwrap();
        assert_eq!((on.kind, on.ch, on.num, on.pressed), ("note", 9, 36, true));
        assert!(!parse(0x99 | 36 << 8).unwrap().pressed);
        assert!(!parse(0x89 | 36 << 8 | 64 << 16).unwrap().pressed);
        // Pitch bend at full scale, and clock messages are ignored.
        assert_eq!(parse(0xE2 | 0x7f << 8 | 0x7f << 16).unwrap().value, 1.0);
        assert!(parse(0xF8).is_none());
    }

    #[test]
    fn fader_positions_follow_the_mixer_curve() {
        assert_eq!(pos_to_db(0.0), -60.0);
        assert_eq!(pos_to_db(0.84), 0.0);
        assert_eq!(pos_to_db(1.0), 12.0);
        assert_eq!(pos_to_db(0.44), -20.0);
    }

    #[test]
    fn feedback_messages_match_what_the_control_sends() {
        for db in [-60.0, -30.0, -20.0, -3.0, 0.0, 6.0, 12.0] {
            assert!((pos_to_db(db_to_pos(db)) - db).abs() < 0.11, "{db}");
        }
        assert_eq!(db_to_pos(-90.0), 0.0);
        let map = |kind: &str| Map {
            dev: String::new(),
            kind: kind.into(),
            ch: 2,
            num: 7,
            action: "fader".into(),
            target: "Strip[0]".into(),
            rel: 0,
        };
        for (kind, v) in [("cc", 1.0), ("note", 1.0), ("pb", 1.0), ("pb", 0.0), ("cc", 0.0)] {
            let c = parse(message(&map(kind), v).unwrap()).unwrap();
            assert_eq!((c.kind, c.ch), (kind, 2));
            assert!((c.value - v).abs() < 0.001, "{kind} {v}: {}", c.value);
        }
        assert!(message(&map("x"), 1.0).is_none());
        assert_eq!(out_name("MIDIIN2 (X-Touch)"), "MIDIOUT2 (X-Touch)");
    }

    #[test]
    fn a_far_away_fader_waits_until_it_reaches_the_level() {
        let mut p = Pickup::default();
        // The channel is at -10 dB; the hardware fader starts at the bottom.
        assert!(!pick_up(&mut p, -60.0, -10.0));
        assert!(!pick_up(&mut p, -30.0, -10.0));
        // Passing the level picks it up.
        assert!(pick_up(&mut p, -5.0, -10.0));
        p.last_set = Some(-5.0);
        assert!(pick_up(&mut p, -4.0, -5.0));
        // Someone moves the level elsewhere: the fader waits again.
        assert!(!pick_up(&mut p, -3.0, -20.0));
    }

    #[test]
    fn a_quickly_moved_fader_isnt_let_go() {
        let mut p = Pickup::default();
        assert!(pick_up(&mut p, -20.0, -20.0));
        // Voicemeeter still says -20 while the fader is well on its way.
        for want in [-16.0, -11.0, -5.0, 0.0] {
            let current = p.level(-20.0);
            assert!(pick_up(&mut p, want, current), "{want}");
            p.set(want);
        }
        // Later on, what Voicemeeter says counts again.
        p.set_at = Instant::now().checked_sub(Duration::from_secs(1));
        let current = p.level(-20.0);
        assert!(!pick_up(&mut p, 0.5, current));
    }

    #[test]
    fn two_actions_on_one_button_are_kept_apart() {
        let s = json!({ "midi": { "maps": [
            { "kind": "cc", "ch": 0, "num": 40, "action": "brb", "target": "" },
            { "kind": "cc", "ch": 0, "num": 40, "action": "record", "target": "" }
        ] } });
        let m = maps(&s);
        assert_ne!(m[0].key(), m[1].key());
    }

    #[test]
    fn endless_knobs_say_which_way() {
        let t = |rel, v: i32| turn(rel, v as f32 / 127.0);
        assert_eq!((t(1, 1), t(1, 127), t(1, 3)), (1, -1, 3));
        assert_eq!((t(2, 65), t(2, 63), t(2, 64)), (1, -1, 0));
        assert_eq!((t(3, 1), t(3, 65), t(3, 67)), (1, -1, -3));
    }

    #[test]
    fn mappings_are_read_from_settings() {
        let s = json!({ "midi": { "maps": [
            { "dev": "nanoKONTROL2", "kind": "cc", "ch": 0, "num": 0, "action": "fader", "target": "Strip[0]" },
            { "kind": "note", "ch": 9, "num": 36, "action": "brb", "target": "" },
            { "kind": "cc" }
        ] } });
        let m = maps(&s);
        assert_eq!(m.len(), 2);
        assert_eq!(m[1].dev, "");
        assert_eq!(m[0].target, "Strip[0]");
    }
}
