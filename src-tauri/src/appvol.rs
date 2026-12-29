//! Volume and mute for each app, the same controls as Windows' own volume mixer.
//!
//! Every program that plays sound has an "audio session" on the device it plays to. Windows
//! lets other programs read and change a session's volume and mute. Apps that play into
//! Voicemeeter's virtual inputs have their session on those devices, so this works for them too:
//! it turns the app down before Voicemeeter ever hears it, on top of the strip's own fader.

use crate::LockExt;

use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

type Snapshot = (Instant, Vec<Value>);
static SNAPSHOT: Mutex<Option<Snapshot>> = Mutex::new(None);

static CHANGES: AtomicU64 = AtomicU64::new(0);

/// How often Sleekmeeter changed an app, to see whether what was read before is still right.
pub fn changes() -> u64 {
    CHANGES.load(Ordering::Relaxed)
}

/// UI readers share one recent scan, including requests that arrive while it runs.
pub fn snapshot() -> Result<Vec<Value>, String> {
    let mut cached = SNAPSHOT.locked();
    if let Some((at, rows)) = cached.as_ref() {
        if at.elapsed() < Duration::from_millis(900) {
            return Ok(rows.clone());
        }
    }
    let rows = list()?;
    *cached = Some((Instant::now(), rows.clone()));
    Ok(rows)
}

/// An app whose settings moved to another name (it used to be listed as WebView2 itself): the
/// name it has now. The apps are only read when there is such a move.
pub fn moved(settings: &Value, exe: &str) -> String {
    let any = settings["renames"]
        .as_array()
        .is_some_and(|l| l.iter().any(|r| r["kind"] == "app" && r["from"] == exe));
    if !any {
        return exe.to_string();
    }
    let rows = snapshot().unwrap_or_default();
    crate::settings::renamed(settings, "app", exe, |n| rows.iter().any(|r| r["exe"] == n))
}

pub fn invalidate_snapshot() {
    CHANGES.fetch_add(1, Ordering::Relaxed);
    *SNAPSHOT.locked() = None;
}

/// Programs that are part of the audio setup itself; turning them down would only confuse.
const HIDDEN: &[&str] = &[
    "sleekmeeter.exe",
    "voicemeeter.exe",
    "voicemeeter_x64.exe",
    "voicemeeterpro.exe",
    "voicemeeterpro_x64.exe",
    "voicemeeter8.exe",
    "voicemeeter8x64.exe",
    "audiodg.exe",
];

/// Many apps show their pages, and play their sound, through this one Windows program.
const WEBVIEW: &str = "msedgewebview2.exe";
/// Ends the made-up program name of a WebView2 app that gives a name but no program.
const WEBVIEW_APP: &str = ".webview2.exe";

/// The name an app gave its sound, as Windows' own mixer shows it. None when it gave none, or
/// one only Windows can look up ("@%SystemRoot%\System32\AudioSrv.Dll,-202").
fn session_name(raw: &str) -> Option<String> {
    let name: String = raw.chars().filter(|c| !c.is_control()).take(60).collect();
    let name = name.trim();
    (!name.is_empty() && !name.starts_with('@') && !name.contains('\\')).then(|| name.to_string())
}

/// Which app a sound belongs to, as a program name. That's its own program, except for a WebView2
/// app that names its sound: then the program its icon comes from ("furrow.exe"), or else one
/// made from its name. Volumes, routes and levels are saved under this, so it has to stay the
/// same from one start to the next.
fn app_key(exe: &str, name: Option<&str>, icon: Option<&str>) -> String {
    let Some(name) = name.filter(|_| exe == WEBVIEW) else {
        return exe.to_string();
    };
    let program = icon
        .and_then(crate::appicon::icon_source)
        .and_then(|(path, _)| path.rsplit('\\').next().map(str::to_lowercase))
        .filter(|p| p.ends_with(".exe") && p.len() > 4 && p != WEBVIEW);
    program.unwrap_or_else(|| {
        let safe: String = name
            .to_lowercase()
            .chars()
            .map(|c| if r#"/:*?"<>|"#.contains(c) { ' ' } else { c })
            .collect();
        format!("{}{WEBVIEW_APP}", safe.trim().trim_start_matches('.'))
    })
}

/// WebView2 processes that named a sound: process id → (app, its name). Each video can open a
/// new sound that has no name for its first seconds; it's still the same app.
static WEBVIEW_APPS: Mutex<Option<HashMap<u32, (String, String)>>> = Mutex::new(None);

/// The app and the name it gave itself, for one sound of process `pid` running `exe`.
fn identify(pid: u32, exe: &str, name: &str, icon: &str) -> (String, Option<String>) {
    let name = session_name(name);
    if exe != WEBVIEW {
        return (exe.to_string(), name);
    }
    let mut known = WEBVIEW_APPS.locked();
    let known = known.get_or_insert_with(HashMap::new);
    match name {
        Some(name) => {
            let key = app_key(exe, Some(&name), Some(icon));
            known.insert(pid, (key.clone(), name.clone()));
            (key, Some(name))
        }
        None => match known.get(&pid) {
            Some((key, name)) => (key.clone(), Some(name.clone())),
            None => (exe.to_string(), None),
        },
    }
}

/// Process ids are used again: forget those that are no longer WebView2.
fn forget_closed(names: &HashMap<u32, String>) {
    if let Some(known) = WEBVIEW_APPS.locked().as_mut() {
        known.retain(|pid, _| names.get(pid).is_some_and(|n| n == WEBVIEW));
    }
}

/// What to call the app behind a WebView2 process, when it has named its sound.
pub fn webview_app(pid: u32) -> Option<String> {
    let known = WEBVIEW_APPS.locked();
    known.as_ref()?.get(&pid).map(|(_, name)| name.clone())
}

/// "discord.exe" → "Discord"
fn nice_name(exe: &str) -> String {
    let stem = exe
        .strip_suffix(WEBVIEW_APP)
        .or_else(|| exe.strip_suffix(".exe"))
        .unwrap_or(exe);
    let mut chars = stem.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

/// One line per program, merged from its sessions on every device.
#[derive(Default, Debug)]
struct Row {
    volume: f32,
    muted: bool,
    active: bool,
    seen: bool,
    /// The names its sounds have. Used only when they agree.
    names: Vec<String>,
    /// Its sound comes from WebView2, whose apps share one output device in Windows.
    webview: bool,
    /// Process ids with a session, so the app's output device can be changed.
    pids: Vec<u32>,
    endpoints: Vec<String>,
    active_endpoints: Vec<String>,
}

/// Fold one session into its program's row: loudest volume, muted only if all are, active if any is.
fn merge(row: &mut Row, volume: f32, muted: bool, active: bool) {
    if !row.seen {
        *row = Row {
            volume,
            muted,
            active,
            seen: true,
            names: std::mem::take(&mut row.names),
            webview: row.webview,
            pids: std::mem::take(&mut row.pids),
            endpoints: std::mem::take(&mut row.endpoints),
            active_endpoints: std::mem::take(&mut row.active_endpoints),
        };
        return;
    }
    row.volume = row.volume.max(volume);
    row.muted = row.muted && muted;
    row.active = row.active || active;
}

fn rows_to_json(rows: BTreeMap<String, Row>) -> Vec<Value> {
    let mut list: Vec<(String, Row)> = rows.into_iter().collect();
    // Playing now first, then by name.
    list.sort_by(|a, b| b.1.active.cmp(&a.1.active).then(a.0.cmp(&b.0)));
    list.into_iter()
        .map(|(exe, r)| {
            let name = if exe == "system sounds" {
                "System sounds".to_string()
            } else if let [name] = &r.names[..] {
                name.clone()
            } else {
                nice_name(&exe)
            };
            json!({
                "exe": exe,
                "name": name,
                "volume": (r.volume * 100.0).round(),
                "mute": r.muted,
                "active": r.active,
                "webview": r.webview,
                "pids": r.pids,
                "endpoints": r.endpoints,
                "activeEndpoints": r.active_endpoints,
            })
        })
        .collect()
}

#[cfg(windows)]
pub mod sessions {
    use windows::core::Interface;
    use windows::Win32::Foundation::BOOL;
    use windows::Win32::Media::Audio::{
        eRender, AudioSessionStateActive, IAudioSessionControl, IAudioSessionControl2, IAudioSessionManager2,
        IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
    };
    use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED,
    };

    /// Keeps COM initialised on this thread while it lives.
    pub struct Com(bool);
    impl Com {
        pub fn start() -> Com {
            // Fails harmlessly if the thread already runs COM in another mode.
            Com(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok())
        }
    }
    impl Drop for Com {
        fn drop(&mut self) {
            if self.0 {
                unsafe { CoUninitialize() };
            }
        }
    }

    /// The name and icon an app gave this sound, empty when it gave none.
    pub fn labels(control: &IAudioSessionControl) -> (String, String) {
        let text = |raw: windows::core::Result<windows::core::PWSTR>| {
            raw.map(|raw| unsafe {
                let s = raw.to_string().unwrap_or_default();
                CoTaskMemFree(Some(raw.0.cast()));
                s
            })
            .unwrap_or_default()
        };
        unsafe { (text(control.GetDisplayName()), text(control.GetIconPath())) }
    }

    /// One sound an app plays, with its meter. Stays on the thread that asked for it.
    pub struct Metered {
        meter: IAudioMeterInformation,
        volume: ISimpleAudioVolume,
    }

    impl Metered {
        pub fn new(control: &IAudioSessionControl, volume: &ISimpleAudioVolume) -> Option<Metered> {
            Some(Metered {
                meter: control.cast().ok()?,
                volume: volume.clone(),
            })
        }

        /// Its peak just now, before its volume, and that volume. None once it's gone.
        pub fn read(&self) -> Option<(f32, f32)> {
            unsafe {
                let volume = self.volume.GetMasterVolume().ok()?;
                Some((self.meter.GetPeakValue().ok()?, volume))
            }
        }

        pub fn set(&self, level: f32) {
            set_volume(&self.volume, level);
        }
    }

    /// Calls `f(process id, session, volume control, playing, device)` for every audio session
    /// on every active playback device.
    pub fn each_control(
        mut f: impl FnMut(u32, &IAudioSessionControl, &ISimpleAudioVolume, bool, &str),
    ) -> Result<(), String> {
        let _com = Com::start();
        let mut go = || -> windows::core::Result<()> {
            unsafe {
                let enumerator: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
                let devices = enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE)?;
                for d in 0..devices.GetCount()? {
                    let Ok(device) = devices.Item(d) else {
                        continue;
                    };
                    let endpoint = device
                        .GetId()
                        .map(|raw| {
                            let id = raw.to_string().unwrap_or_default();
                            CoTaskMemFree(Some(raw.0.cast()));
                            id
                        })
                        .unwrap_or_default();
                    let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None)
                    else {
                        continue;
                    };
                    let Ok(list) = manager.GetSessionEnumerator() else {
                        continue;
                    };
                    for s in 0..list.GetCount().unwrap_or(0) {
                        let Ok(control) = list.GetSession(s) else {
                            continue;
                        };
                        let Ok(control2) = control.cast::<IAudioSessionControl2>() else {
                            continue;
                        };
                        let Ok(volume) = control.cast::<ISimpleAudioVolume>() else {
                            continue;
                        };
                        let pid = control2.GetProcessId().unwrap_or(0);
                        let active = control
                            .GetState()
                            .map(|st| st == AudioSessionStateActive)
                            .unwrap_or(false);
                        f(pid, &control, &volume, active, &endpoint);
                    }
                }
                Ok(())
            }
        };
        go().map_err(|e| format!("Couldn't read the apps' volumes from Windows: {e}"))
    }

    pub fn read(v: &ISimpleAudioVolume) -> (f32, bool) {
        unsafe {
            (
                v.GetMasterVolume().unwrap_or(1.0),
                v.GetMute().map(|m| m.as_bool()).unwrap_or(false),
            )
        }
    }

    pub fn set_volume(v: &ISimpleAudioVolume, level: f32) {
        unsafe {
            let _ = v.SetMasterVolume(level.clamp(0.0, 1.0), std::ptr::null());
        }
    }

    pub fn set_mute(v: &ISimpleAudioVolume, mute: bool) {
        unsafe {
            let _ = v.SetMute(BOOL::from(mute), std::ptr::null());
        }
    }
}

/// Every sound playing now with its app and meter, for auto-leveling (autolevel.rs).
#[cfg(windows)]
pub fn metered() -> Vec<(String, sessions::Metered)> {
    let names = crate::apps::process_names();
    let mut out = Vec::new();
    let _ = sessions::each_control(|pid, control, volume, active, _| {
        let Some(exe) = names.get(&pid).filter(|_| pid != 0 && active) else {
            return;
        };
        let (name, icon) = sessions::labels(control);
        let (exe, _) = identify(pid, exe, &name, &icon);
        if !HIDDEN.contains(&exe.as_str()) {
            out.extend(sessions::Metered::new(control, volume).map(|m| (exe, m)));
        }
    });
    out
}

/// Every program that has an audio session, with its volume and mute.
#[cfg(windows)]
pub fn list() -> Result<Vec<Value>, String> {
    let mut laps = crate::perf::Laps::start();
    let names = crate::apps::process_names();
    laps.mark("Read running processes");
    forget_closed(&names);
    let mut rows: BTreeMap<String, Row> = BTreeMap::new();
    let result = sessions::each_control(|pid, control, volume, active, endpoint| {
        let mut webview = false;
        let (exe, name) = if pid == 0 {
            ("system sounds".to_string(), None)
        } else {
            let Some(exe) = names.get(&pid) else {
                return;
            };
            webview = exe == WEBVIEW;
            let (name, icon) = sessions::labels(control);
            let (exe, name) = identify(pid, exe, &name, &icon);
            crate::appicon::note_session_icon(&exe, &icon);
            (exe, name)
        };
        if HIDDEN.contains(&exe.as_str()) {
            return;
        }
        let (level, muted) = sessions::read(volume);
        let row = rows.entry(exe).or_default();
        if let Some(name) = name.filter(|n| !row.names.contains(n)) {
            row.names.push(name);
        }
        row.webview |= webview;
        if pid != 0 && !row.pids.contains(&pid) {
            row.pids.push(pid);
        }
        if !endpoint.is_empty() && !row.endpoints.iter().any(|id| id == endpoint) {
            row.endpoints.push(endpoint.to_owned());
        }
        if active && !endpoint.is_empty() && !row.active_endpoints.iter().any(|id| id == endpoint) {
            row.active_endpoints.push(endpoint.to_owned());
        }
        merge(row, level, muted, active);
    });
    laps.mark("Enumerate Windows sessions");
    let rows = result.map(|()| rows_to_json(rows));
    laps.mark("Prepare app list");
    laps.finish("Windows app discovery", Duration::from_millis(100));
    rows
}

/// Set the volume (0–100) and/or mute of every session of one program.
#[cfg(windows)]
pub fn set(exe: &str, volume: Option<f32>, mute: Option<bool>) -> Result<(), String> {
    let wanted = exe.to_lowercase();
    let names = crate::apps::process_names();
    let mut found = false;
    sessions::each_control(|pid, session, control, _, _| {
        let app = if pid == 0 {
            "system sounds".to_string()
        } else {
            let Some(exe) = names.get(&pid) else {
                return;
            };
            let (name, icon) = sessions::labels(session);
            identify(pid, exe, &name, &icon).0
        };
        if app != wanted {
            return;
        }
        found = true;
        if let Some(v) = volume {
            sessions::set_volume(control, v / 100.0);
        }
        if let Some(m) = mute {
            sessions::set_mute(control, m);
        }
    })?;
    if found {
        Ok(())
    } else {
        Err(format!(
            "{} isn't playing audio any more",
            nice_name(&wanted)
        ))
    }
}

#[cfg(not(windows))]
pub fn list() -> Result<Vec<Value>, String> {
    Err("Per-app volume is only available on Windows".into())
}

#[cfg(not(windows))]
pub fn set(_exe: &str, _volume: Option<f32>, _mute: Option<bool>) -> Result<(), String> {
    Err("Per-app volume is only available on Windows".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Is an app's meter read before its own volume, as auto-leveling expects? Plays a second of
    /// a very quiet tone. `cargo test meter_is_before -- --ignored`
    #[cfg(windows)]
    #[test]
    #[ignore = "plays a quiet tone"]
    fn the_meter_is_before_the_volume() {
        use rodio::Source;
        let (_stream, out) = rodio::OutputStream::try_default().unwrap();
        let tone = rodio::source::SineWave::new(440.0)
            .amplify(0.004)
            .take_duration(Duration::from_secs(3));
        out.play_raw(tone).unwrap();
        std::thread::sleep(Duration::from_millis(400));
        let _com = sessions::Com::start();
        let me = std::process::id();
        let mut mine = Vec::new();
        sessions::each_control(|pid, c, v, _, _| {
            if pid == me {
                mine.extend(sessions::Metered::new(c, v));
            }
        })
        .unwrap();
        let peak = |vol: f32| {
            mine.iter().for_each(|m| m.set(vol));
            std::thread::sleep(Duration::from_millis(500));
            mine.iter().filter_map(|m| m.read()).fold(0.0f32, |a, (p, _)| a.max(p))
        };
        let (full, quarter) = (peak(1.0), peak(0.25));
        peak(1.0);
        println!("full {full}, quarter {quarter}");
        assert!(full > 0.001 && (quarter / full - 1.0).abs() < 0.2);
    }

    #[test]
    fn names_are_readable() {
        assert_eq!(nice_name("discord.exe"), "Discord");
        assert_eq!(nice_name("obs64.exe"), "Obs64");
        assert_eq!(nice_name(""), "");
    }

    #[test]
    fn a_webview_app_that_names_its_sound_is_its_own_program() {
        let furrow = Some(r"C:\Users\me\AppData\Local\Programs\Furrow\Furrow.exe");
        assert_eq!(app_key(WEBVIEW, Some("Furrow"), furrow), "furrow.exe");
        assert_eq!(app_key(WEBVIEW, Some("Furrow"), Some(r"C:\F\furrow.exe,-101")), "furrow.exe");
        // No name, or not WebView2: as before.
        assert_eq!(app_key(WEBVIEW, None, furrow), WEBVIEW);
        assert_eq!(app_key("discord.exe", Some("Call"), furrow), "discord.exe");
        // An icon that says nothing about the program: its name, never mixed up with a real one.
        for icon in [None, Some(""), Some(r"C:\a\app.ico"), Some(r"\\pc\share\x.exe"), Some(r"C:\Edge\msedgewebview2.exe")] {
            assert_eq!(app_key(WEBVIEW, Some("My: App"), icon), "my  app.webview2.exe", "{icon:?}");
        }
        assert_eq!(nice_name("notes.webview2.exe"), "Notes");
    }

    #[test]
    fn only_plain_names_are_used() {
        assert_eq!(session_name(" Furrow\u{0} ").as_deref(), Some("Furrow"));
        for raw in ["", "  ", "@%SystemRoot%\\System32\\AudioSrv.Dll,-202", r"C:\Games\game.exe"] {
            assert_eq!(session_name(raw), None, "{raw}");
        }
    }

    #[test]
    fn webview_apps_stay_apart_and_keep_their_name_between_sounds() {
        // Process ids no real process has.
        let (furrow, other, plain) = (u32::MAX - 1, u32::MAX - 2, u32::MAX - 3);
        let app = |pid, name, icon| identify(pid, WEBVIEW, name, icon).0;
        assert_eq!(app(furrow, "", ""), WEBVIEW);
        assert_eq!(app(furrow, "Furrow", r"C:\F\furrow.exe"), "furrow.exe");
        assert_eq!(app(other, "Other", r"C:\O\other.exe"), "other.exe");
        assert_eq!(identify(furrow, WEBVIEW, "", ""), ("furrow.exe".into(), Some("Furrow".into())));
        assert_eq!(app(plain, "", ""), WEBVIEW);
        assert_eq!(webview_app(furrow).as_deref(), Some("Furrow"));
        // Closed, and its process id used by another program.
        forget_closed(&HashMap::from([(furrow, "game.exe".to_string())]));
        assert_eq!(webview_app(furrow), None);
    }

    #[test]
    fn a_name_counts_when_all_its_sounds_agree() {
        let mut rows: BTreeMap<String, Row> = BTreeMap::new();
        let mut add = |exe: &str, names: &[&str]| {
            let row = rows.entry(exe.into()).or_default();
            row.names = names.iter().map(|n| n.to_string()).collect();
            merge(row, 1.0, false, false);
        };
        add("a.exe", &["Real Name"]);
        add("b.exe", &["One", "Two"]);
        add("c.exe", &[]);
        let list = rows_to_json(rows);
        let names: Vec<&str> = list.iter().map(|r| r["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Real Name", "B", "C"]);
    }

    /// The apps as the mixer lists them now: `cargo test live_apps -- --ignored --nocapture`
    #[cfg(windows)]
    #[test]
    #[ignore]
    fn live_apps() {
        for a in list().unwrap() {
            println!("{} = {} {}", a["exe"], a["name"], a["pids"]);
        }
    }

    #[test]
    fn one_row_per_program() {
        let mut rows: BTreeMap<String, Row> = BTreeMap::new();
        // Chrome plays on two devices: loudest volume, muted only if every session is.
        merge(
            rows.entry("chrome.exe".into()).or_default(),
            0.4,
            true,
            false,
        );
        merge(
            rows.entry("chrome.exe".into()).or_default(),
            0.8,
            false,
            true,
        );
        merge(
            rows.entry("discord.exe".into()).or_default(),
            1.0,
            false,
            false,
        );
        merge(
            rows.entry("spotify.exe".into()).or_default(),
            0.5,
            false,
            true,
        );
        let list = rows_to_json(rows);
        let names: Vec<&str> = list.iter().map(|r| r["exe"].as_str().unwrap()).collect();
        assert_eq!(names, ["chrome.exe", "spotify.exe", "discord.exe"]); // playing first
        assert_eq!(list[0]["volume"], 80.0);
        assert_eq!(list[0]["mute"], false);
        assert_eq!(list[0]["active"], true);
        assert_eq!(list[2]["volume"], 100.0);
    }
}
