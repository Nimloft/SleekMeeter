//! Link to OBS Studio (its built-in WebSocket server, obs-websocket 5, OBS 28 and newer).
//!
//! Sleekmeeter listens to OBS and reacts:
//! - when OBS switches scene, run the rule you set for that scene (load a Voicemeeter scene,
//!   start or end Be right back);
//! - when you go live or the stream ends, do the same;
//! - show a LIVE marker in the mixer;
//! - know when OBS records, so music can be kept off the stream (watch.rs);
//! - on your command only (the OBS window, a shortcut, a macro, the phone, the Stream Deck):
//!   switch scene, start and stop the stream, recording and replay buffer.
//!
//! Streaming to Twitch from OBS is covered by this: OBS tells us when the stream starts and
//! stops.
//!
//! OBS: Tools → WebSocket Server Settings → Enable (the default port is 4455).

use crate::LockExt;

use crate::{brb, load_scene_auto, Settings};
use base64::Engine as _;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::net::TcpStream;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Message, WebSocket};

type Ws = WebSocket<MaybeTlsStream<TcpStream>>;

/// Scene and stream events (4 = scenes, 64 = outputs).
const EVENTS: u64 = 4 | 64;
const RETRY: Duration = Duration::from_secs(3);
const WAITING: &str = "Waiting for OBS to start";

static STATUS: Mutex<Value> = Mutex::new(Value::Null);

fn idle(message: &str) -> Value {
    json!({ "connected": false, "live": false, "recording": false, "replay": null, "scene": null, "scenes": [], "message": message })
}

/// What the mixer shows about OBS right now.
pub fn status() -> Value {
    let s = STATUS.locked().clone();
    if s.is_null() {
        idle("Off")
    } else {
        s
    }
}

fn publish(app: &AppHandle, v: Value) {
    *STATUS.locked() = v.clone();
    let _ = app.emit("obs-status", v);
}

struct Cfg {
    on: bool,
    host: String,
    port: u16,
    password: String,
}

impl PartialEq for Cfg {
    fn eq(&self, o: &Cfg) -> bool {
        self.on == o.on && self.host == o.host && self.port == o.port && self.password == o.password
    }
}

fn cfg(app: &AppHandle) -> Cfg {
    let state = app.state::<Settings>();
    let s = state.0.locked();
    let o = &s["obs"];
    let host = o["host"]
        .as_str()
        .map(|h| h.trim().to_string())
        .filter(|h| !h.is_empty())
        .unwrap_or_else(|| "127.0.0.1".to_string());
    let port = o["port"]
        .as_u64()
        .filter(|p| *p > 0 && *p < 65536)
        .unwrap_or(4455) as u16;
    let c = Cfg {
        on: o["on"].as_bool().unwrap_or(false),
        host,
        port,
        password: o["password"].as_str().unwrap_or("").to_string(),
    };
    c
}

/// obs-websocket 5's password proof: base64(sha256(base64(sha256(password + salt)) + challenge)).
fn auth_string(password: &str, salt: &str, challenge: &str) -> String {
    let b64 = base64::engine::general_purpose::STANDARD;
    let secret = b64.encode(Sha256::digest(format!("{password}{salt}").as_bytes()));
    b64.encode(Sha256::digest(format!("{secret}{challenge}").as_bytes()))
}

fn is_timeout(e: &tungstenite::Error) -> bool {
    match e {
        tungstenite::Error::Io(io) => matches!(
            io.kind(),
            std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
        ),
        _ => false,
    }
}

/// Wait up to `wait` for the next JSON message. `Ok(None)` when nothing arrived in time.
fn read_json(ws: &mut Ws, wait: Duration) -> Result<Option<Value>, String> {
    let until = Instant::now() + wait;
    loop {
        match ws.read() {
            Ok(Message::Text(t)) => {
                let text: &str = &t;
                return serde_json::from_str(text)
                    .map(Some)
                    .map_err(|e| format!("OBS sent something unreadable: {e}"));
            }
            Ok(Message::Close(frame)) => {
                let code: u16 = frame.map(|f| u16::from(f.code)).unwrap_or(0);
                return Err(if code == 4009 {
                    "OBS refused the password".to_string()
                } else {
                    format!("OBS closed the connection ({code})")
                });
            }
            Ok(_) => {}
            Err(e) if is_timeout(&e) => {
                if Instant::now() >= until {
                    return Ok(None);
                }
            }
            Err(e) => return Err(e.to_string()),
        }
    }
}

fn request(ws: &mut Ws, kind: &str, id: &str) -> Result<(), String> {
    let msg = json!({ "op": 6, "d": { "requestType": kind, "requestId": id } });
    ws.send(Message::Text(msg.to_string()))
        .map_err(|e| e.to_string())
}

/// One request and its answer, on a connection of its own.
fn ask(ws: &mut Ws, kind: &str, data: Value) -> Result<Value, String> {
    let msg = json!({ "op": 6, "d": { "requestType": kind, "requestId": "do", "requestData": data } });
    ws.send(Message::Text(msg.to_string()))
        .map_err(|e| e.to_string())?;
    let until = Instant::now() + Duration::from_secs(6);
    while let Some(m) = read_json(ws, until.saturating_duration_since(Instant::now()))? {
        if m["op"] == 7 && m["d"]["requestId"] == "do" {
            let s = &m["d"]["requestStatus"];
            if s["result"] == true {
                return Ok(m["d"]["responseData"].clone());
            }
            return Err(refusal(
                s["code"].as_u64().unwrap_or(0),
                s["comment"].as_str().unwrap_or(""),
            ));
        }
        if Instant::now() >= until {
            break;
        }
    }
    Err("OBS didn't answer".into())
}

/// Why OBS turned a request down (its RequestStatus codes), in words.
fn refusal(code: u64, comment: &str) -> String {
    match code {
        500 => "OBS is already doing that".into(),
        501 => "OBS isn't doing that right now".into(),
        600 => "OBS doesn't have that scene any more".into(),
        604 => "Switch on the replay buffer in OBS first (Settings → Output → Replay Buffer)".into(),
        _ if !comment.is_empty() => format!("OBS: {comment}"),
        _ => format!("OBS refused (code {code})"),
    }
}

/// The request for an action, and what the overlay says when it worked.
/// `how` is "start", "stop", "save" or "" to switch between on and off.
fn request_for(what: &str, target: &str) -> Result<(&'static str, Value, &'static str), String> {
    Ok(match (what, target) {
        ("obsscene", "") => return Err("Choose an OBS scene".into()),
        ("obsscene", name) => (
            "SetCurrentProgramScene",
            json!({ "sceneName": name }),
            "",
        ),
        ("obsstream", "start") => ("StartStream", json!({}), "Going live"),
        ("obsstream", "stop") => ("StopStream", json!({}), "Stream ended"),
        ("obsstream", "") => ("ToggleStream", json!({}), "Stream switched"),
        ("obsrecord", "start") => ("StartRecord", json!({}), "Recording"),
        ("obsrecord", "stop") => ("StopRecord", json!({}), "Recording stopped"),
        ("obsrecord", "") => ("ToggleRecord", json!({}), "Recording switched"),
        ("obsreplay", "" | "save") => ("SaveReplayBuffer", json!({}), "Replay saved"),
        ("obsreplay", "start") => ("StartReplayBuffer", json!({}), "Replay buffer on"),
        ("obsreplay", "stop") => ("StopReplayBuffer", json!({}), "Replay buffer off"),
        _ => return Err("OBS can't do that from here".into()),
    })
}

/// Tell OBS to do something and wait for its answer.
pub fn control(app: &AppHandle, what: &str, target: &str) -> Result<(), String> {
    let (kind, data, done) = request_for(what, target)?;
    let c = cfg(app);
    if !c.on {
        return Err("Switch on the OBS link in Settings → Connected apps first".into());
    }
    let mut ws = connect(&c)?;
    let answer = ask(&mut ws, kind, data)?;
    let _ = ws.close(None);
    // A switch says which way it went.
    let text = match (kind, answer["outputActive"].as_bool()) {
        ("ToggleStream", Some(true)) => "Going live",
        ("ToggleStream", Some(false)) => "Stream ended",
        ("ToggleRecord", Some(true)) => "Recording",
        ("ToggleRecord", Some(false)) => "Recording stopped",
        _ => done,
    };
    log_info!("OBS: {kind} {target:?}");
    if what == "obsscene" {
        crate::show_osd_own_text(app, "OBS", target, true, "scene", false, true);
    } else {
        crate::show_osd_text(app, "OBS", text, true, "stream");
    }
    Ok(())
}

/// The same from a shortcut or key: connecting can take a moment, so it isn't waited for.
pub fn control_soon(app: &AppHandle, what: &str, target: &str) -> Result<(), String> {
    request_for(what, target)?;
    let (app, what, target) = (app.clone(), what.to_string(), target.to_string());
    std::thread::spawn(move || {
        if let Err(e) = control(&app, &what, &target) {
            log_warn!("{e}");
            crate::show_osd_alert(&app, "OBS", &e, "stream");
        }
    });
    Ok(())
}

fn read_batch(ws: &mut Ws, requests: Vec<Value>) -> Result<Vec<Value>, String> {
    let msg = json!({ "op": 8, "d": { "requestId": "audio-check", "haltOnFailure": false, "requests": requests } });
    ws.send(Message::Text(msg.to_string()))
        .map_err(|e| e.to_string())?;
    let until = Instant::now() + Duration::from_secs(8);
    while let Some(msg) = read_json(ws, until.saturating_duration_since(Instant::now()))? {
        if msg["op"] == 9 && msg["d"]["requestId"] == "audio-check" {
            return msg["d"]["results"]
                .as_array()
                .cloned()
                .ok_or("OBS did not return an audio report.".into());
        }
        if Instant::now() >= until {
            break;
        }
    }
    Err("OBS did not finish the audio track check.".into())
}

fn response(results: &[Value], id: &str) -> Value {
    results
        .iter()
        .find(|r| r["requestId"] == id && r["requestStatus"]["result"] == true)
        .map(|r| r["responseData"].clone())
        .unwrap_or_default()
}

pub fn audio_check(app: &AppHandle) -> Result<Value, String> {
    let c = cfg(app);
    if !c.on {
        return Err("Enable the OBS link in Streaming settings first.".into());
    }
    let mut ws = connect(&c)?;
    let parameter = |id: &str, category: &str, name: &str| {
        json!({
            "requestType": "GetProfileParameter", "requestId": id,
            "requestData": { "parameterCategory": category, "parameterName": name }
        })
    };
    let overview = read_batch(
        &mut ws,
        vec![
            json!({"requestType":"GetInputList","requestId":"inputs"}),
            json!({"requestType":"GetSpecialInputs","requestId":"special"}),
            parameter("mode", "Output", "Mode"),
            parameter("live", "AdvOut", "TrackIndex"),
            parameter("vod", "AdvOut", "VodTrackIndex"),
            parameter("vod-on", "AdvOut", "VodTrackEnabled"),
            parameter("simple-vod", "SimpleOutput", "VodTrackEnabled"),
            parameter("record", "AdvOut", "RecTracks"),
            parameter("simple-record", "SimpleOutput", "RecTracks"),
        ],
    )?;
    let inputs = response(&overview, "inputs");
    let input_list = inputs["inputs"]
        .as_array()
        .ok_or("OBS did not provide its source list.")?;
    let special = response(&overview, "special");
    let mut names: Vec<(String, String)> = input_list
        .iter()
        .filter_map(|i| {
            Some((
                i["inputName"].as_str()?.to_string(),
                i["inputKind"].as_str().unwrap_or("").to_string(),
            ))
        })
        .collect();
    for (key, value) in special.as_object().into_iter().flatten() {
        if let Some(name) = value.as_str().filter(|n| !n.is_empty()) {
            let kind = if key.starts_with("desktop") {
                "wasapi_output_capture"
            } else {
                "wasapi_input_capture"
            };
            if !names.iter().any(|(n, _)| n == name) {
                names.push((name.into(), kind.into()));
            }
        }
    }
    let count = names.len();
    names.truncate(120);
    let devices: Vec<Value> = crate::routing::devices()
        .into_iter()
        .chain(crate::routing::capture_devices())
        .collect();
    let mut sources = Vec::new();
    for group in names.chunks(30) {
        let requests = group
            .iter()
            .enumerate()
            .flat_map(|(i, (name, _))| {
                [
                    "GetInputAudioTracks",
                    "GetInputSettings",
                    "GetInputMute",
                    "GetSourceActive",
                ]
                .into_iter()
                .map(move |kind| {
                    let data = if kind == "GetSourceActive" {
                        json!({"sourceName":name})
                    } else {
                        json!({"inputName":name})
                    };
                    json!({"requestType":kind,"requestId":format!("{i}-{kind}"),"requestData":data})
                })
            })
            .collect();
        let result = read_batch(&mut ws, requests)?;
        for (i, (name, kind)) in group.iter().enumerate() {
            let tracks = response(&result, &format!("{i}-GetInputAudioTracks"));
            let Some(tracks) = tracks["inputAudioTracks"].as_object() else {
                continue;
            };
            let tracks = (1..=6)
                .filter(|n| tracks.get(&n.to_string()).and_then(Value::as_bool) == Some(true))
                .collect::<Vec<_>>();
            let settings = response(&result, &format!("{i}-GetInputSettings"));
            let mute = response(&result, &format!("{i}-GetInputMute"));
            let active = response(&result, &format!("{i}-GetSourceActive"));
            let global = special
                .as_object()
                .is_some_and(|inputs| inputs.values().any(|value| value == name));
            let device = settings["inputSettings"]["device_id"]
                .as_str()
                .unwrap_or("");
            let device_name = devices
                .iter()
                .find(|d| {
                    d["id"]
                        .as_str()
                        .is_some_and(|id| id.eq_ignore_ascii_case(device))
                })
                .and_then(|d| d["name"].as_str())
                .unwrap_or("");
            sources.push(json!({
                "name": name, "kind": kind, "tracks": tracks, "mute": mute["inputMuted"],
                "device": device, "deviceName": device_name, "active": if global { json!(true) } else { active["videoActive"].clone() }
            }));
        }
    }
    let param = |id: &str| {
        let r = response(&overview, id);
        r["parameterValue"]
            .as_str()
            .or_else(|| r["defaultParameterValue"].as_str())
            .unwrap_or("")
            .to_string()
    };
    let mode = param("mode");
    let advanced = mode.eq_ignore_ascii_case("Advanced");
    let live: Option<u32> = if advanced {
        param("live").parse().ok()
    } else {
        (mode.eq_ignore_ascii_case("Simple")).then_some(1)
    };
    let enabled = |id| matches!(param(id).as_str(), "true" | "1");
    let vod: Option<u32> = if advanced && enabled("vod-on") {
        param("vod").parse().ok()
    } else if !advanced && enabled("simple-vod") {
        Some(2)
    } else {
        None
    };
    let recording = param(if advanced { "record" } else { "simple-record" })
        .parse::<u32>()
        .ok()
        .map(|mask| {
            (1..=6)
                .filter(|n| mask & (1 << (n - 1)) != 0)
                .collect::<Vec<_>>()
        });
    Ok(
        json!({"sources":sources,"live":live,"vod":vod,"recording":recording,"limited":count > names.len()}),
    )
}

pub fn check_cue_output(app: &AppHandle, output: &str) -> Result<(), String> {
    let state = status();
    if state["live"] != true && state["recording"] != true {
        return Ok(());
    }
    let report = audio_check(app)?;
    if report["limited"] == true {
        return Err("OBS has too many sources to verify that cue playback stays private.".into());
    }
    let captured = report["sources"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|source| {
            if source["kind"] != "wasapi_output_capture"
                || source["active"] == false
                || source["mute"] == true
            {
                return false;
            }
            let name = source["deviceName"].as_str().unwrap_or("");
            // An unresolved or default Desktop Audio device cannot be ruled out safely.
            name.is_empty() || name.eq_ignore_ascii_case(output)
        });
    if captured {
        Err("OBS may capture cue playback on that device. Select headphones outside OBS Desktop Audio.".into())
    } else {
        Ok(())
    }
}

/// Connect, sign in, and return a socket that times out every 400 ms so the caller can poll.
fn connect(c: &Cfg) -> Result<Ws, String> {
    let url = format!("ws://{}:{}", c.host, c.port);
    let (mut ws, _) = tungstenite::connect(url).map_err(|e| {
        let text = e.to_string();
        if text.contains("10061") || text.to_lowercase().contains("refused") {
            "OBS isn't running, or its WebSocket server is off (OBS: Tools → WebSocket Server Settings)"
                .to_string()
        } else {
            format!("Couldn't reach OBS: {text}")
        }
    })?;
    if let MaybeTlsStream::Plain(s) = ws.get_mut() {
        let _ = s.set_read_timeout(Some(Duration::from_millis(400)));
        let _ = s.set_write_timeout(Some(Duration::from_secs(3)));
    }
    let hello = read_json(&mut ws, Duration::from_secs(5))?.ok_or("OBS didn't answer")?;
    let mut identify = json!({ "op": 1, "d": { "rpcVersion": 1, "eventSubscriptions": EVENTS } });
    if let (Some(challenge), Some(salt)) = (
        hello["d"]["authentication"]["challenge"].as_str(),
        hello["d"]["authentication"]["salt"].as_str(),
    ) {
        if c.password.is_empty() {
            return Err("OBS needs a password: enter it in Settings → OBS".into());
        }
        identify["d"]["authentication"] = json!(auth_string(&c.password, salt, challenge));
    }
    ws.send(Message::Text(identify.to_string()))
        .map_err(|e| e.to_string())?;
    loop {
        match read_json(&mut ws, Duration::from_secs(5))? {
            Some(m) if m["op"].as_u64() == Some(2) => return Ok(ws),
            Some(_) => {}
            None => return Err("OBS didn't finish signing in".into()),
        }
    }
}

#[derive(Default)]
struct Obs {
    scenes: Vec<String>,
    scene: Option<String>,
    /// None until OBS has answered.
    live: Option<bool>,
    recording: Option<bool>,
    /// The replay buffer: None when OBS has it switched off in its settings.
    replay: Option<bool>,
}

impl Obs {
    /// (live, recording), once OBS has said both.
    fn outputs(&self) -> Option<(bool, bool)> {
        self.live.zip(self.recording)
    }
}

fn publish_state(app: &AppHandle, o: &Obs) {
    let Some((live, recording)) = o.outputs() else { return };
    publish(
        app,
        json!({ "connected": true, "live": live, "recording": recording, "replay": o.replay, "scene": o.scene, "scenes": o.scenes,
                "message": if live { "Connected to OBS, live" } else { "Connected to OBS" } }),
    );
}

/// What a rule or the live/offline settings can do.
fn act(app: &AppHandle, what: &str, scene: &str, because: &str) {
    match what {
        "scene" if !scene.is_empty() => {
            let _ = load_scene_auto(app, scene, because);
        }
        "brb-on" => brb::set(app, true),
        "brb-off" => brb::set(app, false),
        _ => {}
    }
}

/// OBS switched to `name`: run the first rule for it.
fn on_scene(app: &AppHandle, name: &str) {
    let rule = {
        let state = app.state::<Settings>();
        let s = state.0.locked();
        let found = s["obs"]["rules"].as_array().and_then(|rules| {
            rules
                .iter()
                .find(|r| {
                    r["obs"]
                        .as_str()
                        .map(|n| n.trim().eq_ignore_ascii_case(name))
                        .unwrap_or(false)
                })
                .cloned()
        });
        found
    };
    if let Some(r) = rule {
        let because = format!("OBS scene {name}");
        act(
            app,
            r["do"].as_str().unwrap_or("scene"),
            r["scene"].as_str().unwrap_or(""),
            &because,
        );
    }
}

/// The stream started or ended.
fn on_live(app: &AppHandle, live: bool) {
    let (what, scene) = {
        let state = app.state::<Settings>();
        let s = state.0.locked();
        let o = &s["obs"];
        let (d, sc) = if live {
            ("liveDo", "liveScene")
        } else {
            ("offDo", "offScene")
        };
        let out = (
            o[d].as_str().unwrap_or("").to_string(),
            o[sc].as_str().unwrap_or("").to_string(),
        );
        out
    };
    let because = if live {
        "going live"
    } else {
        "the stream ending"
    };
    log_info!("OBS: {because}");
    act(app, &what, &scene, because);
    if live {
        crate::golive::on_live(app);
    }
}

/// One connection, from signing in until it drops or the settings change.
fn session(app: &AppHandle, c: &Cfg) -> Result<(), String> {
    let mut ws = connect(c)?;
    log_info!("Connected to OBS at {}:{}", c.host, c.port);
    let mut o = Obs::default();
    request(&mut ws, "GetSceneList", "scenes")?;
    request(&mut ws, "GetStreamStatus", "stream")?;
    request(&mut ws, "GetRecordStatus", "record")?;
    request(&mut ws, "GetReplayBufferStatus", "replay")?;
    publish_state(app, &o);
    loop {
        if cfg(app) != *c {
            let _ = ws.close(None);
            return Ok(());
        }
        let Some(m) = read_json(&mut ws, Duration::from_millis(900))? else {
            continue;
        };
        match m["op"].as_u64() {
            Some(7) => {
                let d = &m["d"]["responseData"];
                match m["d"]["requestId"].as_str() {
                    Some("scenes") => {
                        // OBS lists scenes bottom to top; show them like OBS does.
                        o.scenes = d["scenes"]
                            .as_array()
                            .map(|a| {
                                a.iter()
                                    .rev()
                                    .filter_map(|s| s["sceneName"].as_str().map(String::from))
                                    .collect()
                            })
                            .unwrap_or_default();
                        o.scene = d["currentProgramSceneName"].as_str().map(String::from);
                    }
                    Some("stream") => o.live = Some(d["outputActive"].as_bool().unwrap_or(false)),
                    Some("record") => o.recording = Some(d["outputActive"].as_bool().unwrap_or(false)),
                    // OBS answers with an error while the replay buffer is off in its settings.
                    Some("replay") => o.replay = d["outputActive"].as_bool(),
                    _ => continue,
                }
                publish_state(app, &o);
            }
            Some(5) => {
                let d = &m["d"]["eventData"];
                match m["d"]["eventType"].as_str() {
                    Some("CurrentProgramSceneChanged") => {
                        if let Some(name) = d["sceneName"].as_str() {
                            o.scene = Some(name.to_string());
                            publish_state(app, &o);
                            on_scene(app, name);
                        }
                    }
                    Some("StreamStateChanged") => {
                        let live = d["outputActive"].as_bool().unwrap_or(false);
                        if live != (o.live == Some(true)) {
                            o.live = Some(live);
                            publish_state(app, &o);
                            on_live(app, live);
                        }
                    }
                    Some("RecordStateChanged") => {
                        let rec = d["outputActive"].as_bool().unwrap_or(false);
                        if rec != (o.recording == Some(true)) {
                            o.recording = Some(rec);
                            log_info!("OBS: recording {}", if rec { "started" } else { "stopped" });
                            publish_state(app, &o);
                        }
                    }
                    Some("ReplayBufferStateChanged") => {
                        o.replay = d["outputActive"].as_bool();
                        publish_state(app, &o);
                    }
                    Some("SceneListChanged")
                    | Some("SceneCreated")
                    | Some("SceneRemoved")
                    | Some("SceneNameChanged") => request(&mut ws, "GetSceneList", "scenes")?,
                    _ => {}
                }
            }
            _ => {}
        }
    }
}

/// OBS on this PC (the usual setup), as opposed to OBS on a second streaming PC.
fn local_host(host: &str) -> bool {
    matches!(
        host.trim().to_lowercase().as_str(),
        "" | "localhost" | "127.0.0.1" | "::1" | "[::1]"
    )
}

fn obs_running() -> bool {
    let running = crate::apps::running();
    ["obs64.exe", "obs32.exe", "obs.exe"]
        .iter()
        .any(|exe| running.contains(*exe))
}

/// Waits between attempts: 3 s, then longer each time OBS doesn't answer, up to a minute.
fn backoff(failures: u32) -> Duration {
    RETRY * 2u32.pow(failures.min(5)).min(20)
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_error = String::new();
        let mut failures = 0u32;
        loop {
            let c = cfg(&app);
            if !c.on {
                if status()["message"] != json!("Off") {
                    publish(&app, idle("Off"));
                }
                last_error.clear();
                failures = 0;
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
            // OBS on this PC isn't open: wait for it quietly instead of knocking every few seconds.
            if local_host(&c.host) && !obs_running() {
                if status()["message"] != json!(WAITING) {
                    publish(&app, idle(WAITING));
                }
                last_error.clear();
                failures = 0;
                std::thread::sleep(RETRY);
                continue;
            }
            let started = std::time::Instant::now();
            let message = match session(&app, &c) {
                Ok(()) => String::new(), // settings changed: reconnect straight away
                Err(e) => e,
            };
            if message.is_empty() {
                failures = 0;
                continue;
            }
            // A session that ran a while before ending wasn't a failure to connect.
            failures = if started.elapsed() > Duration::from_secs(30) {
                0
            } else {
                failures + 1
            };
            if message != last_error {
                log_warn!("OBS: {message}");
                last_error = message.clone();
            }
            publish(&app, idle(&message));
            std::thread::sleep(backoff(failures));
        }
    });
}

/// Live and recording, for everything that acts when they change. OBS keeps streaming when the
/// link to it drops, so what it said last counts for a while.
#[derive(Default)]
struct Steady {
    last: (bool, bool),
    gone: Option<Instant>,
}

/// How long a dropped link may take to come back.
const HOLD: Duration = Duration::from_secs(60);
static STEADY: Mutex<Steady> = Mutex::new(Steady { last: (false, false), gone: None });

/// (live, recording), not counting a short break in the link to OBS.
pub fn steady() -> (bool, bool) {
    let s = status();
    // Switched off, or OBS itself isn't there: nothing to wait for.
    let sure = s["connected"] == true || s["message"] == "Off" || s["message"] == WAITING;
    let now = sure.then(|| (s["live"] == true, s["recording"] == true));
    STEADY.locked().look(now, Instant::now())
}

impl Steady {
    /// `now` is what OBS says, or None while it isn't connected.
    fn look(&mut self, now: Option<(bool, bool)>, at: Instant) -> (bool, bool) {
        if let Some(now) = now {
            self.last = now;
            self.gone = None;
        } else if at.duration_since(*self.gone.get_or_insert(at)) >= HOLD {
            self.last = (false, false);
        }
        self.last
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_dropped_link_isnt_the_end_of_the_stream() {
        let t = Instant::now();
        let at = |s: u64| t + Duration::from_secs(s);
        let mut s = Steady::default();
        assert_eq!(s.look(Some((true, false)), at(0)), (true, false));
        // The link drops and is back some seconds later.
        assert_eq!(s.look(None, at(1)), (true, false));
        // Signed in again, but OBS hasn't said yet whether it's live.
        let mut o = Obs::default();
        assert_eq!(s.look(o.outputs(), at(9)), (true, false));
        o.live = Some(true);
        o.recording = Some(false);
        assert_eq!(s.look(o.outputs(), at(9)), (true, false));
        // OBS says so: over at once.
        assert_eq!(s.look(Some((false, false)), at(20)), (false, false));
        // Gone for good while live: over after a while.
        s.look(Some((true, true)), at(30));
        assert_eq!(s.look(None, at(31)), (true, true));
        assert_eq!(s.look(None, at(31 + 600)), (false, false));
    }

    #[test]
    fn actions_become_obs_requests() {
        let (kind, data, _) = request_for("obsscene", "Just chatting").unwrap();
        assert_eq!(kind, "SetCurrentProgramScene");
        assert_eq!(data["sceneName"], "Just chatting");
        assert_eq!(request_for("obsstream", "").unwrap().0, "ToggleStream");
        assert_eq!(request_for("obsreplay", "").unwrap().0, "SaveReplayBuffer");
        assert!(request_for("obsscene", "").is_err());
        assert!(request_for("obsstream", "now").is_err());
        assert!(refusal(604, "").contains("replay buffer"));
        assert_eq!(refusal(999, "why"), "OBS: why");
    }

    #[test]
    fn retries_slow_down_to_a_minute() {
        assert_eq!(backoff(0), Duration::from_secs(3));
        assert_eq!(backoff(1), Duration::from_secs(6));
        assert_eq!(backoff(3), Duration::from_secs(24));
        assert_eq!(backoff(9), Duration::from_secs(60));
        assert!(local_host("LocalHost") && local_host("127.0.0.1") && !local_host("192.168.1.9"));
    }

    #[test]
    fn password_proof_matches_the_obs_websocket_example() {
        // From the obs-websocket 5 protocol documentation.
        let proof = auth_string(
            "supersecretpassword",
            "lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=",
            "+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=",
        );
        assert_eq!(proof, "1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=");
    }
}
