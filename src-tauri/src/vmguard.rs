//! Voicemeeter crashed: start it again and put the mix back.
//!
//! Voicemeeter only saves its settings when it closes properly, so after a crash it starts with
//! an older mix. Sleekmeeter remembers the last one it saw and puts the levels, mutes, routing
//! and bus modes back.
//!
//! Closing Voicemeeter yourself, ending it in Task Manager or updating it isn't a crash: only
//! an exit code Windows gives to a program that failed (0xC0000005 and the like) counts.

use crate::LockExt;

use crate::{audio_events, fades, settings, show_osd_alert, show_osd_text, Settings, Vm};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// The program that's running, held so its exit code can be read once it's gone.
static PROGRAM: Mutex<Option<imp::Program>> = Mutex::new(None);
/// The mix from before a crash, and when that was.
static MIX: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
/// When Sleekmeeter last started Voicemeeter again, newest last.
static STARTS: Mutex<Vec<Instant>> = Mutex::new(Vec::new());

/// A mix older than this isn't put back any more.
const MIX_FOR: Duration = Duration::from_secs(600);
/// Give up when it keeps crashing: this many starts in this long.
const MAX_STARTS: usize = 3;
const STARTS_IN: Duration = Duration::from_secs(600);

/// Exit codes of a crash are Windows' own error codes, which have the top two bits set.
fn crashed(code: u32) -> bool {
    code >= 0xC000_0000
}

/// May it be started again now? Notes that it is.
fn may_start(starts: &mut Vec<Instant>, now: Instant) -> bool {
    starts.retain(|t| now.duration_since(*t) < STARTS_IN);
    if starts.len() >= MAX_STARTS {
        return false;
    }
    starts.push(now);
    true
}

/// Voicemeeter is running: hold on to it. Called again a little later, because its window, which
/// is how it's found, can take a moment to appear.
pub fn connected() {
    let mut p = PROGRAM.locked();
    if p.is_none() {
        *p = imp::find();
    }
}

/// Voicemeeter is gone. `mix` is the last mixer state from before.
pub fn disconnected(app: &AppHandle, mix: Option<Value>) {
    let Some(program) = PROGRAM.locked().take() else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        // Writing a crash report can keep a crashed program around for a while.
        let Some(code) = program.exit_code(Duration::from_secs(30)) else {
            return;
        };
        if !crashed(code) {
            log_info!("Voicemeeter closed (exit code {code})");
            return;
        }
        log_warn!("Voicemeeter crashed (exit code {code:#010X})");
        audio_events::record(&app, "engine", "Voicemeeter crashed", "", "");
        let s = app.state::<Settings>().0.locked().clone();
        let what = s["vmCrash"].as_str().unwrap_or("restart").to_string();
        if what == "off" {
            return;
        }
        *MIX.locked() = mix.map(|m| (Instant::now(), m));
        let again = what == "restart" && {
            std::thread::sleep(Duration::from_millis(1500));
            !imp::running() && may_start(&mut STARTS.locked(), Instant::now())
        };
        if again {
            let api = app.state::<Vm>().api.clone();
            let started = api.ok_or("Voicemeeter isn't installed".to_string()).and_then(|a| {
                a.launch(crate::last_edition(&s), settings::flag(&s, "hideVoicemeeter"))
            });
            match started {
                Ok(()) => {
                    log_info!("Started Voicemeeter again");
                    show_osd_alert(&app, "Voicemeeter crashed", "Starting it again", "speaker");
                    let _ = app.emit("vm-crash", json!({ "started": true }));
                    return;
                }
                Err(e) => log_warn!("Couldn't start Voicemeeter again: {e}"),
            }
        }
        if !imp::running() {
            show_osd_alert(&app, "Voicemeeter crashed", "Open Sleekmeeter to start it", "speaker");
            let _ = app.emit("vm-crash", json!({ "started": false }));
        }
    });
}

/// Voicemeeter is back and has settled: put the mix from before a crash back.
pub fn settled(app: &AppHandle, api: &crate::vm::Api, now: &Value) {
    let Some((at, mix)) = MIX.locked().take() else {
        return;
    };
    if at.elapsed() > MIX_FOR || mix["edition"] != now["edition"] {
        return;
    }
    let result = scene(&mix).and_then(|s| fades::apply_partial(app, api, &s));
    match result {
        Ok(()) => {
            log_info!("Put the mix from before the crash back");
            show_osd_text(app, "Voicemeeter", "Your mix is back", true, "speaker");
            let _ = app.emit("vm-crash", json!({ "back": true }));
        }
        Err(e) => log_warn!("Couldn't put the mix from before the crash back: {e}"),
    }
}

/// Every channel's level, mute, routing and bus mode, as a scene.
fn scene(mix: &Value) -> Result<Value, String> {
    let mut channels = Vec::new();
    for (list, prefix) in [("strips", "Strip"), ("buses", "Bus")] {
        for i in 0..mix[list].as_array().map_or(0, Vec::len) {
            channels.push(json!(format!("{prefix}[{i}]")));
        }
    }
    let scope = json!({ "channels": channels, "levels": true, "mutes": true, "routes": true, "busModes": true });
    crate::partial_scene::capture(&scope, mix, json!({}), &Value::Null)
}

#[cfg(windows)]
mod imp {
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE, WAIT_OBJECT_0};
    use windows_sys::Win32::System::Threading::{
        GetExitCodeProcess, OpenProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION,
        PROCESS_SYNCHRONIZE,
    };

    pub struct Program(HANDLE);
    // A process handle can be used from any thread.
    unsafe impl Send for Program {}

    impl Drop for Program {
        fn drop(&mut self) {
            unsafe { CloseHandle(self.0) };
        }
    }

    impl Program {
        /// None: it's still running after `wait` (it only stopped answering).
        pub fn exit_code(&self, wait: Duration) -> Option<u32> {
            unsafe {
                if WaitForSingleObject(self.0, wait.as_millis() as u32) != WAIT_OBJECT_0 {
                    return None;
                }
                let mut code = 0u32;
                (GetExitCodeProcess(self.0, &mut code) != 0).then_some(code)
            }
        }
    }

    pub fn find() -> Option<Program> {
        let pid = crate::win::voicemeeter_pid()?;
        let h = unsafe {
            OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, 0, pid)
        };
        (!h.is_null()).then_some(Program(h))
    }

    pub fn running() -> bool {
        crate::win::voicemeeter_pid().is_some()
    }
}

#[cfg(not(windows))]
mod imp {
    pub struct Program;
    impl Program {
        pub fn exit_code(&self, _wait: std::time::Duration) -> Option<u32> {
            None
        }
    }
    pub fn find() -> Option<Program> {
        None
    }
    pub fn running() -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_windows_error_codes_are_crashes() {
        // Closed normally, ended in Task Manager, stopped with Ctrl+C-like status 1.
        for fine in [0, 1, 259, 0x4001_0004] {
            assert!(!crashed(fine), "{fine:#X}");
        }
        // Access violation, heap corruption, stack buffer overrun.
        for bad in [0xC000_0005, 0xC000_0374, 0xC000_0409] {
            assert!(crashed(bad), "{bad:#X}");
        }
    }

    #[test]
    fn it_stops_starting_one_that_keeps_crashing() {
        let mut starts = Vec::new();
        let t = Instant::now();
        assert!((0..MAX_STARTS).all(|_| may_start(&mut starts, t)));
        assert!(!may_start(&mut starts, t));
        assert!(may_start(&mut starts, t + STARTS_IN));
    }

    #[test]
    fn the_mix_covers_every_channel() {
        let mix = json!({ "edition": 2,
            "strips": [{ "gain": -3.0, "mute": true, "a": [true, false, false], "b": [true, false] }],
            "buses": [{ "gain": 0.0, "mute": false, "mode": "normal" }] });
        let s = scene(&mix).unwrap();
        let lines = crate::partial_scene::script(&s, &mix).unwrap().join("");
        for want in ["Strip[0].Gain = -3", "Strip[0].Mute = 1", "Bus[0].Mute = 0", "Bus[0].mode.normal = 1"] {
            assert!(lines.contains(want), "{want} in {lines}");
        }
    }
}
