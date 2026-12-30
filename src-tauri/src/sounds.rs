//! Soundboard: play short clips into your stream mix.
//!
//! Clips are played to one output device. Point it at one of Voicemeeter's virtual inputs
//! (like "Voicemeeter Aux Input") and the clip shows up as a channel in the mixer, so it goes
//! wherever you route that channel and you control its level with its fader.

use crate::LockExt;

use crate::Settings;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

/// How one sound plays: which part of the file, its fades, and what a second press does.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Shape {
    /// Seconds into the file to start and stop at (`end` 0 = the end of the file).
    pub start: f32,
    pub end: f32,
    pub fade_in: f32,
    pub fade_out: f32,
    pub looped: bool,
    /// Pressed again while it plays: "" plays it over itself, "stop", or "restart".
    pub again: String,
}

impl Shape {
    fn from_json(v: &Value) -> Shape {
        let secs = |k: &str, max: f64| {
            v[k].as_f64()
                .filter(|n| n.is_finite())
                .unwrap_or(0.0)
                .clamp(0.0, max) as f32
        };
        Shape {
            start: secs("start", 36_000.0),
            end: secs("end", 36_000.0),
            fade_in: secs("fadeIn", 30.0),
            fade_out: secs("fadeOut", 30.0),
            looped: v["loop"] == true,
            again: v["again"].as_str().unwrap_or("").to_string(),
        }
    }

    /// The file can be streamed as it is, from start to end.
    fn plain(&self) -> bool {
        self.start == 0.0
            && self.end == 0.0
            && self.fade_in == 0.0
            && self.fade_out == 0.0
            && !self.looped
    }

    /// Cut to the chosen part and fade its ends. `data` is interleaved.
    fn cut(&self, data: &[f32], channels: usize, rate: u32) -> Vec<f32> {
        let frames = data.len() / channels.max(1);
        let at = |s: f32| ((s * rate as f32) as usize).min(frames);
        let from = at(self.start);
        let to = if self.end > self.start {
            at(self.end)
        } else {
            frames
        };
        let mut out = data[from * channels..to.max(from) * channels].to_vec();
        let n = out.len() / channels.max(1);
        // Fades longer than the clip share it.
        let (mut fi, mut fo) = (
            self.fade_in * rate as f32,
            self.fade_out * rate as f32,
        );
        if fi + fo > n as f32 {
            let k = n as f32 / (fi + fo);
            fi *= k;
            fo *= k;
        }
        for (i, frame) in out.chunks_mut(channels.max(1)).enumerate() {
            let up = if fi >= 1.0 { (i as f32 / fi).min(1.0) } else { 1.0 };
            let down = if fo >= 1.0 {
                ((n - 1 - i) as f32 / fo).min(1.0)
            } else {
                1.0
            };
            for s in frame {
                *s *= up * down;
            }
        }
        out
    }
}

/// Copy how a sound plays (trim, fades, loop, second press) to another entry, tidied up: it can
/// come from someone else's file. What's as usual isn't written.
pub fn copy_shape(from: &Value, to: &mut Value) {
    let s = Shape::from_json(from);
    for (key, secs) in [
        ("start", s.start),
        ("end", s.end),
        ("fadeIn", s.fade_in),
        ("fadeOut", s.fade_out),
    ] {
        if secs > 0.0 {
            to[key] = json!((secs as f64 * 1000.0).round() / 1000.0);
        }
    }
    if s.looped {
        to["loop"] = json!(true);
    }
    if matches!(s.again.as_str(), "stop" | "restart") {
        to["again"] = json!(s.again);
    }
}

/// Notices a sound that stopped moving: Windows took its device away (unplugged, or its format
/// changed), and nothing plays on that stream any more.
struct Progress {
    at: std::time::Duration,
    since: std::time::Instant,
}

impl Progress {
    fn new(now: std::time::Instant) -> Progress {
        Progress {
            at: std::time::Duration::ZERO,
            since: now,
        }
    }
    fn stuck(&mut self, at: std::time::Duration, now: std::time::Instant) -> bool {
        if at != self.at {
            self.at = at;
            self.since = now;
        }
        now.duration_since(self.since) >= std::time::Duration::from_millis(1500)
    }
}

/// Loudest sample in each of `count` equal parts, 0 to 1: the waveform in the editor.
fn peaks(data: &[f32], count: usize) -> Vec<f32> {
    if data.is_empty() || count == 0 {
        return Vec::new();
    }
    (0..count)
        .map(|i| {
            let (a, b) = (i * data.len() / count, (i + 1) * data.len() / count);
            data[a..b.max(a + 1).min(data.len())]
                .iter()
                .fold(0f32, |m, s| m.max(s.abs()))
                .min(1.0)
        })
        .collect()
}

#[cfg(windows)]
mod player {
    use super::{Progress, Shape};
    use crate::LockExt;
    use rodio::buffer::SamplesBuffer;
    use rodio::cpal::traits::{DeviceTrait, HostTrait};
    use rodio::{Decoder, OutputStream, OutputStreamHandle, Sink, Source};
    use std::fs::File;
    use std::io::BufReader;
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    /// A clip that's trimmed, faded or looped is held in memory: up to this many seconds.
    const MAX_SECS: usize = 300;

    pub struct Play {
        pub name: String,
        pub path: String,
        pub volume: f32,
        pub device: String,
        pub shape: Shape,
    }

    enum Cmd {
        Play(Box<Play>),
        Stop,
        StopOne(String),
    }

    static TX: OnceLock<Mutex<Sender<Cmd>>> = OnceLock::new();
    /// What's playing now, for the sound buttons.
    static PLAYING: Mutex<Vec<String>> = Mutex::new(Vec::new());

    fn send(cmd: Cmd) {
        let tx = TX.get_or_init(|| {
            let (tx, rx) = channel();
            std::thread::spawn(move || worker(rx));
            Mutex::new(tx)
        });
        let _ = tx.locked().send(cmd);
    }

    /// Names of all output devices Windows has.
    pub fn devices() -> Vec<String> {
        rodio::cpal::default_host()
            .output_devices()
            .map(|list| list.filter_map(|d| d.name().ok()).collect())
            .unwrap_or_default()
    }

    /// The device used when none is chosen: a Voicemeeter virtual input if there is one.
    pub fn auto_device() -> String {
        let all = devices();
        for want in ["voicemeeter aux input", "voicemeeter input"] {
            if let Some(d) = all.iter().find(|d| d.to_lowercase().contains(want)) {
                return d.clone();
            }
        }
        String::new()
    }

    pub fn play(p: Play) {
        send(Cmd::Play(Box::new(p)));
    }

    pub fn stop() {
        send(Cmd::Stop);
    }

    pub fn stop_one(name: &str) {
        send(Cmd::StopOne(name.to_string()));
    }

    pub fn playing() -> Vec<String> {
        PLAYING.locked().clone()
    }

    fn open(name: &str) -> Result<(OutputStream, OutputStreamHandle), String> {
        let wanted = if name.is_empty() {
            auto_device()
        } else {
            name.to_string()
        };
        if !wanted.is_empty() {
            let found = rodio::cpal::default_host()
                .output_devices()
                .ok()
                .and_then(|mut list| {
                    list.find(|d| d.name().ok().as_deref() == Some(wanted.as_str()))
                });
            if let Some(device) = found {
                return OutputStream::try_from_device(&device).map_err(|e| e.to_string());
            }
        }
        OutputStream::try_default().map_err(|e| e.to_string())
    }

    /// The whole file as samples: (interleaved, channels, rate, longer than we keep).
    pub fn decode(path: &str) -> Result<(Vec<f32>, u16, u32, bool), String> {
        let file = File::open(path).map_err(|e| format!("Couldn't open {path}: {e}"))?;
        let source =
            Decoder::new(BufReader::new(file)).map_err(|e| format!("Couldn't play {path}: {e}"))?;
        let (channels, rate) = (source.channels().max(1), source.sample_rate().max(1));
        let max = MAX_SECS * rate as usize * channels as usize;
        let mut source = source.convert_samples::<f32>();
        let data: Vec<f32> = source.by_ref().take(max).collect();
        let more = data.len() == max && source.next().is_some();
        Ok((data, channels, rate, more))
    }

    /// How loud the part that plays is: (LUFS, loudest sample).
    pub fn measure(path: &str, shape: &Shape) -> Result<(f64, f32), String> {
        let (data, channels, rate, _) = decode(path)?;
        Ok(super::loudness_of(&shape.cut(&data, channels as usize, rate), channels as usize, rate))
    }

    /// Put a sound on a sink of its own.
    fn start(handle: &OutputStreamHandle, p: &Play) -> Result<Sink, String> {
        let sink = Sink::try_new(handle).map_err(|e| e.to_string())?;
        sink.set_volume(p.volume);
        if p.shape.plain() {
            let file = File::open(&p.path).map_err(|e| e.to_string())?;
            sink.append(Decoder::new(BufReader::new(file)).map_err(|e| e.to_string())?);
            return Ok(sink);
        }
        let (data, channels, rate, _) = decode(&p.path)?;
        let data = p.shape.cut(&data, channels as usize, rate);
        if data.is_empty() {
            return Err("nothing is left after trimming".into());
        }
        let clip = SamplesBuffer::new(channels, rate, data);
        if p.shape.looped {
            sink.append(clip.repeat_infinite());
        } else {
            sink.append(clip);
        }
        Ok(sink)
    }

    /// The open output, and what it was opened for.
    struct Output {
        wanted: String,
        /// Windows' device changes at that time (devnotify.rs).
        changes: u64,
        handle: OutputStreamHandle,
        _stream: OutputStream,
    }

    fn output(wanted: &str) -> Option<Output> {
        let changes = crate::devnotify::now();
        match open(wanted) {
            Ok((stream, handle)) => Some(Output {
                wanted: wanted.to_string(),
                changes,
                handle,
                _stream: stream,
            }),
            Err(e) => {
                log_warn!("Soundboard: couldn't open the output device: {e}");
                None
            }
        }
    }

    struct Playing {
        name: String,
        sink: Sink,
        progress: Progress,
        /// To start it once more on a new stream; gone after that.
        again: Option<Box<Play>>,
    }

    /// Start a sound on the open output and add it to the ones playing.
    fn add(sinks: &mut Vec<Playing>, stream: &Option<Output>, p: Box<Play>, retry: bool) {
        let Some(out) = stream else { return };
        match start(&out.handle, &p) {
            Ok(sink) => sinks.push(Playing {
                name: p.name.clone(),
                sink,
                progress: Progress::new(Instant::now()),
                again: retry.then_some(p),
            }),
            Err(e) => log_warn!("Soundboard: couldn't play {}: {e}", p.path),
        }
    }

    fn worker(rx: Receiver<Cmd>) {
        let mut stream: Option<Output> = None;
        let mut sinks: Vec<Playing> = Vec::new();
        loop {
            // While something plays, look every 200 ms for what has ended.
            let cmd = if sinks.is_empty() {
                match rx.recv() {
                    Ok(c) => Some(c),
                    Err(_) => return,
                }
            } else {
                rx.recv_timeout(Duration::from_millis(200)).ok()
            };
            sinks.retain(|s| !s.sink.empty());
            // The device went away under a sound: open it again and start what was on it afresh.
            let now = Instant::now();
            if sinks.iter_mut().any(|s| s.progress.stuck(s.sink.get_pos(), now)) {
                log_warn!("Soundboard: the output device stopped, opening it again");
                stream = None;
                let lost: Vec<Box<Play>> = sinks.drain(..).filter_map(|s| s.again).collect();
                if let Some(first) = lost.first() {
                    stream = output(&first.device);
                }
                for p in lost {
                    add(&mut sinks, &stream, p, false);
                }
            }
            match cmd {
                None => {}
                Some(Cmd::Stop) => sinks.clear(),
                Some(Cmd::StopOne(name)) => {
                    sinks.retain(|s| !s.name.eq_ignore_ascii_case(name.trim()))
                }
                Some(Cmd::Play(p)) => {
                    let on = sinks.iter().any(|s| s.name == p.name);
                    if on && matches!(p.shape.again.as_str(), "stop" | "restart") {
                        sinks.retain(|s| s.name != p.name);
                    }
                    if !(on && p.shape.again == "stop") {
                        // Opened afresh too when devices came or went since and nothing plays:
                        // the one you chose may be back, or this one may have been away.
                        let good = stream.as_ref().is_some_and(|s| {
                            s.wanted == p.device
                                && (!sinks.is_empty() || s.changes == crate::devnotify::now())
                        });
                        if !good {
                            sinks.clear();
                            // Closed before it's opened again.
                            drop(stream.take());
                            stream = output(&p.device);
                        }
                        add(&mut sinks, &stream, p, true);
                    }
                }
            }
            let mut names: Vec<String> = sinks.iter().map(|s| s.name.clone()).collect();
            names.sort();
            names.dedup();
            *PLAYING.locked() = names;
        }
    }
}

/// Every sound at this loudness when "Match loudness" is on: about what a voice on a stream has.
const MATCH_LUFS: f64 = -18.0;
/// The loudest sample may end up here (-1 dBFS).
const MATCH_PEAK: f32 = 0.89;

/// (LUFS, loudest sample) of a clip. One shorter than the meter's window is measured as if it
/// repeated, so a click isn't taken for silence.
fn loudness_of(data: &[f32], channels: usize, rate: u32) -> (f64, f32) {
    let peak = data.iter().fold(0f32, |m, s| m.max(s.abs()));
    if data.is_empty() || peak == 0.0 {
        return (f64::NEG_INFINITY, peak);
    }
    let mut m = crate::loudness::Meter::new(rate, channels);
    let enough = rate as usize * channels * 6 / 10;
    let mut fed = 0;
    while fed < enough {
        m.push(data, channels);
        fed += data.len();
    }
    (m.integrated(), peak)
}

/// What to multiply a clip by so it's as loud as the others. A quiet recording isn't turned up
/// so far that only its noise is heard.
fn match_gain(lufs: f64, peak: f32) -> f32 {
    if !lufs.is_finite() || peak <= 0.0 {
        return 1.0;
    }
    let gain = 10f64.powf((MATCH_LUFS - lufs).clamp(-30.0, 18.0) / 20.0) as f32;
    // Turning up stops where it would clip. A clip that's already hotter isn't turned down for it.
    gain.min((MATCH_PEAK / peak).max(1.0))
}

/// Measured clips: what was measured → (LUFS, peak). Kept in sound-loudness.json.
type Measured = std::collections::HashMap<String, (f64, f32)>;
static MEASURED: std::sync::Mutex<Option<Measured>> = std::sync::Mutex::new(None);

fn measured_file() -> std::path::PathBuf {
    crate::settings::app_dir().join("sound-loudness.json")
}

/// The file, its size and date, and the part of it that plays: changed means measured again.
fn measure_key(path: &str, shape: &Shape) -> String {
    let about = std::fs::metadata(path).ok();
    let when = about
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    format!("{path}|{}|{when}|{}|{}", about.map_or(0, |m| m.len()), shape.start, shape.end)
}

fn measured(key: &str) -> Option<(f64, f32)> {
    let mut g = MEASURED.locked();
    g.get_or_insert_with(|| {
        std::fs::read(measured_file())
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    })
    .get(key)
    .copied()
}

/// How much to turn this clip up or down, measuring it if that hasn't been done.
#[cfg(windows)]
fn gain_for(path: &str, shape: &Shape) -> f32 {
    let key = measure_key(path, shape);
    if let Some((lufs, peak)) = measured(&key) {
        return match_gain(lufs, peak);
    }
    match player::measure(path, shape) {
        Ok((lufs, peak)) => {
            // JSON has no infinity: silence is a very low number.
            let lufs = lufs.max(-200.0);
            MEASURED.locked().get_or_insert_default().insert(key, (lufs, peak));
            match_gain(lufs, peak)
        }
        Err(e) => {
            log_warn!("Soundboard: couldn't measure {path}: {e}");
            1.0
        }
    }
}

/// Measure every clip on the soundboard that hasn't been, so the first press doesn't wait for it.
/// Runs on a thread of its own, one at a time.
pub fn measure_soon(app: &AppHandle) {
    static BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    use std::sync::atomic::Ordering;
    let sb = app.state::<Settings>().0.locked()["soundboard"].clone();
    if sb["match"] != true || BUSY.swap(true, Ordering::SeqCst) {
        return;
    }
    std::thread::spawn(move || {
        #[cfg(windows)]
        {
            let mut keys = Vec::new();
            let mut new = 0;
            for x in sb["sounds"].as_array().into_iter().flatten() {
                let shape = Shape::from_json(x);
                let folder = x["folder"].as_str().unwrap_or("");
                let files = if folder.is_empty() {
                    vec![x["path"].as_str().unwrap_or("").to_string()]
                } else {
                    crate::files::audio_in(std::path::Path::new(folder))
                };
                for f in files.into_iter().filter(|f| std::path::Path::new(f).exists()) {
                    let key = measure_key(&f, &shape);
                    if measured(&key).is_none() {
                        new += 1;
                        gain_for(&f, &shape);
                    }
                    keys.push(key);
                }
            }
            // Clips that left the soundboard are forgotten.
            let text = {
                let mut g = MEASURED.locked();
                let all = g.get_or_insert_default();
                let before = all.len();
                all.retain(|k, _| keys.contains(k));
                (new > 0 || all.len() != before).then(|| json!(all).to_string())
            };
            if let Some(text) = text {
                log_info!("Soundboard: measured {new} sounds");
                if let Err(e) = crate::settings::write_atomic(&measured_file(), text.as_bytes()) {
                    log_warn!("Soundboard: couldn't keep the measurements: {e}");
                }
            }
        }
        #[cfg(not(windows))]
        let _ = sb;
        BUSY.store(false, Ordering::SeqCst);
    });
}

/// The names of the sounds playing right now.
pub fn playing() -> Vec<String> {
    #[cfg(windows)]
    {
        player::playing()
    }
    #[cfg(not(windows))]
    {
        Vec::new()
    }
}

/// Length and waveform of a sound file, for the editor: `{ secs, peaks, cut }`. `cut`: it's
/// longer than Sleekmeeter keeps for trimming and looping.
pub fn wave(path: &str) -> Result<Value, String> {
    #[cfg(windows)]
    {
        let (data, channels, rate, more) = player::decode(path)?;
        let secs = data.len() as f32 / channels as f32 / rate as f32;
        Ok(json!({ "secs": secs, "peaks": peaks(&data, 240), "cut": more }))
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err("Only available on Windows".into())
    }
}

/// Stop one sound; the others keep playing.
pub fn stop(name: &str) {
    #[cfg(windows)]
    player::stop_one(name);
    #[cfg(not(windows))]
    let _ = name;
}

/// { devices: [names], auto: name used when none is chosen }
pub fn devices() -> Value {
    #[cfg(windows)]
    {
        json!({ "devices": player::devices(), "auto": player::auto_device() })
    }
    #[cfg(not(windows))]
    {
        json!({ "devices": [], "auto": "" })
    }
}

static PACK_LAST: std::sync::Mutex<Vec<(String, String)>> = std::sync::Mutex::new(Vec::new());

/// A random sound from the pack's folder, never the same one twice in a row.
fn pick_random(name: &str, folder: &str) -> Result<String, String> {
    let files = crate::files::audio_in(std::path::Path::new(folder));
    if files.is_empty() {
        return Err(format!("No sounds found in {folder}"));
    }
    let mut last = PACK_LAST.locked();
    let before = last
        .iter()
        .find(|(n, _)| n == name)
        .map(|(_, p)| p.clone())
        .unwrap_or_default();
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as u64 ^ d.as_secs().wrapping_mul(2_654_435_761))
        .unwrap_or(0);
    let mut i = (seed % files.len() as u64) as usize;
    if files.len() > 1 && files[i] == before {
        i = (i + 1) % files.len();
    }
    let chosen = files[i].clone();
    last.retain(|(n, _)| n != name);
    last.push((name.to_string(), chosen.clone()));
    Ok(chosen)
}

static LAST: std::sync::Mutex<(String, Option<std::time::Instant>)> =
    std::sync::Mutex::new((String::new(), None));

/// The sound that played most recently and how many milliseconds ago.
pub fn last_played() -> (String, u64) {
    let l = LAST.locked();
    match l.1 {
        Some(t) => (l.0.clone(), t.elapsed().as_millis() as u64),
        None => (String::new(), 0),
    }
}

fn remember(name: &str) {
    *LAST.locked() = (name.to_string(), Some(std::time::Instant::now()));
}

/// Play the sound called `name` (not case sensitive) from the soundboard.
pub fn play(app: &AppHandle, name: &str) -> Result<(), String> {
    let found = {
        let state = app.state::<Settings>();
        let s = state.0.locked();
        let sb = &s["soundboard"];
        let master = sb["volume"].as_f64().unwrap_or(100.0).clamp(0.0, 100.0) as f32 / 100.0;
        let device = sb["device"].as_str().unwrap_or("").to_string();
        let hit = sb["sounds"].as_array().and_then(|list| {
            list.iter()
                .find(|x| {
                    x["name"]
                        .as_str()
                        .map(|n| n.trim().eq_ignore_ascii_case(name.trim()))
                        .unwrap_or(false)
                })
                .cloned()
        });
        hit.map(|x| {
            // A quiet clip can be turned up to twice its level.
            let own = x["volume"].as_f64().unwrap_or(100.0).clamp(0.0, 200.0) as f32 / 100.0;
            (
                x["path"].as_str().unwrap_or("").to_string(),
                x["folder"].as_str().unwrap_or("").to_string(),
                master * own,
                device,
                sb["match"] == true,
                Shape::from_json(&x),
                x["name"].as_str().unwrap_or("").trim().to_string(),
            )
        })
    };
    let Some((mut path, folder, volume, device, matched, shape, own_name)) = found else {
        return Err(format!("No sound called {name:?}"));
    };
    if !folder.is_empty() {
        path = pick_random(name, &folder)?;
    }
    if path.is_empty() || !std::path::Path::new(&path).exists() {
        return Err(format!("The file for {name:?} is missing: {path}"));
    }
    remember(name.trim());
    crate::recap::sound(&own_name);
    #[cfg(windows)]
    {
        let volume = if matched { volume * gain_for(&path, &shape) } else { volume };
        player::play(player::Play {
            name: own_name,
            path,
            volume,
            device,
            shape,
        });
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (volume, device, matched, shape, own_name);
        Err("Only available on Windows".into())
    }
}

pub fn stop_all() {
    #[cfg(windows)]
    player::stop();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_shared_sound_keeps_how_it_plays() {
        let mine = json!({ "name": "Boo", "path": "C:\\a.wav", "start": 1.25, "end": 3.5, "fadeIn": 0.2,
            "fadeOut": 0.4, "loop": true, "again": "restart" });
        let mut out = json!({ "name": "Boo" });
        copy_shape(&mine, &mut out);
        assert_eq!(out, json!({ "name": "Boo", "start": 1.25, "end": 3.5, "fadeIn": 0.2,
            "fadeOut": 0.4, "loop": true, "again": "restart" }));
        // Nothing special stays short, and nonsense from someone else's file is left out.
        let mut plain = json!({});
        copy_shape(&json!({ "start": -4, "fadeIn": "x", "loop": 1, "again": "explode" }), &mut plain);
        assert_eq!(plain, json!({}));
    }

    #[test]
    fn a_sound_that_stops_moving_is_noticed() {
        use std::time::{Duration, Instant};
        let (t, ms) = (Instant::now(), Duration::from_millis);
        let mut p = Progress::new(t);
        assert!(!p.stuck(ms(200), t + ms(200)));
        assert!(!p.stuck(ms(1400), t + ms(1400)));
        assert!(!p.stuck(ms(1400), t + ms(2000)));
        assert!(p.stuck(ms(1400), t + ms(3000)));
    }

    #[test]
    fn loud_and_quiet_clips_come_out_alike() {
        let tone = |amp: f32, secs: f32| -> Vec<f32> {
            (0..(48_000.0 * secs) as usize)
                .map(|i| amp * (i as f32 * 1000.0 / 48_000.0 * std::f32::consts::TAU).sin())
                .collect()
        };
        let after = |amp: f32, secs: f32| {
            let data = tone(amp, secs);
            let (lufs, peak) = loudness_of(&data, 1, 48_000);
            let g = match_gain(lufs, peak);
            (lufs + 20.0 * f64::from(g).log10(), peak * g)
        };
        for (amp, secs) in [(0.9, 2.0), (0.05, 2.0), (0.4, 0.1)] {
            let (lufs, peak) = after(amp, secs);
            assert!((lufs - MATCH_LUFS).abs() < 0.5, "{amp} for {secs} s: {lufs}");
            assert!(peak <= 0.9);
        }
        // Silence and near silence are left alone or only turned up so far.
        assert_eq!(match_gain(f64::NEG_INFINITY, 0.0), 1.0);
        assert!(match_gain(-60.0, 0.002) < 8.0);
        // Turning up never clips.
        assert!(match_gain(-30.0, 0.8) * 0.8 <= 0.9);
    }

    #[test]
    fn a_clip_is_cut_and_faded() {
        // 4 s of stereo at 10 Hz, all ones.
        let data = vec![1f32; 80];
        let s = Shape {
            start: 1.0,
            end: 3.0,
            fade_in: 0.5,
            fade_out: 0.5,
            ..Default::default()
        };
        let out = s.cut(&data, 2, 10);
        assert_eq!(out.len(), 40);
        assert_eq!((out[0], out[1]), (0.0, 0.0));
        assert_eq!(out[20], 1.0);
        assert_eq!(out[39], 0.0);
        // No end means the end of the file; a start past it leaves nothing.
        let rest = Shape { start: 3.0, ..Default::default() };
        assert_eq!(rest.cut(&data, 2, 10).len(), 20);
        let past = Shape { start: 9.0, end: 12.0, ..Default::default() };
        assert!(past.cut(&data, 2, 10).is_empty());
        // Fades longer than the clip meet in the middle instead of going wrong.
        let long = Shape { fade_in: 9.0, fade_out: 9.0, ..Default::default() };
        assert!(long.cut(&data, 2, 10).iter().all(|v| (0.0..=1.0).contains(v)));
    }

    #[test]
    fn shapes_are_read_from_settings() {
        assert!(Shape::from_json(&json!({ "name": "x", "volume": 80 })).plain());
        let s = Shape::from_json(&json!({ "start": 1.5, "loop": true, "again": "stop", "end": -4 }));
        assert_eq!((s.start, s.end, s.looped), (1.5, 0.0, true));
        assert_eq!(s.again, "stop");
        assert!(!s.plain());
    }

    #[test]
    fn waveforms_have_the_asked_for_length() {
        assert_eq!(peaks(&[0.0, -0.5, 0.25, 2.0], 2), [0.5, 1.0]);
        assert_eq!(peaks(&[0.5], 3).len(), 3);
        assert!(peaks(&[], 3).is_empty());
    }
}
