//! Windows' own volume and sample rate for each audio device, the two settings hidden under
//! Properties → Levels and Properties → Advanced in the Sound control panel. Voicemeeter Potato
//! alone adds 16 devices, so changing them there one by one takes a while, a driver update puts
//! them back, and an app that turns one down is hard to track down.
//!
//! This lists them, sets them all at once, and when asked keeps them that way.

use crate::LockExt;

use crate::endpoints::{self, Endpoint};
use crate::{policy, settings, Settings, Vm};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

/// How often volumes are looked at while they're kept.
const EVERY: Duration = Duration::from_secs(5);
/// How often the device list and its sample rates are read again when no device changed.
const RELIST: Duration = Duration::from_secs(60);
/// Windows (or a driver installer) may still be settling on a device that just arrived.
const SETTLE: Duration = Duration::from_millis(2500);
/// Sample rates put back per device in [`WINDOW`]; past that, something else insists on its own.
const MAX_AUTO: usize = 3;
const WINDOW: Duration = Duration::from_secs(300);
/// A volume that keeps moving is in Audio Event History once per this long.
const TELL_EVERY: Duration = Duration::from_secs(600);

/// Until then the watcher holds off: the window is changing devices, and the settings that say
/// what to keep are saved just after.
static HOLD_UNTIL: Mutex<Option<Instant>> = Mutex::new(None);
const HOLD_WHILE: Duration = Duration::from_secs(60);
const HOLD_AFTER: Duration = Duration::from_secs(4);

fn hold(for_: Duration) {
    *HOLD_UNTIL.locked() = Some(Instant::now() + for_);
}

fn held() -> bool {
    HOLD_UNTIL.locked().is_some_and(|t| t > Instant::now())
}

/// Holds the watcher off while it lives, and a little longer.
struct Holding;
impl Holding {
    fn start() -> Holding {
        hold(HOLD_WHILE);
        Holding
    }
}
impl Drop for Holding {
    fn drop(&mut self) {
        hold(HOLD_AFTER);
    }
}

const RATES: [u32; 6] = [44_100, 48_000, 88_200, 96_000, 176_400, 192_000];

/// One of Voicemeeter's own devices, whatever it's been renamed to: the driver's name stays.
fn is_voicemeeter(name: &str) -> bool {
    name.to_lowercase().contains("voicemeeter")
}

/// What to keep, from settings.windowsDevices.
#[derive(Debug, Clone, PartialEq, Default)]
struct Keep {
    /// 0 to 1.
    level: Option<f32>,
    rate: Option<u32>,
    /// Voicemeeter devices left alone, and other devices included (ids in lower case).
    skip: HashSet<String>,
    extra: HashSet<String>,
}

impl Keep {
    fn read(s: &Value) -> Keep {
        let w = &s["windowsDevices"];
        let on = |k: &str| w[k].as_bool().unwrap_or(false);
        let ids = |k: &str| {
            w[k].as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str().map(str::to_lowercase))
                .collect()
        };
        Keep {
            level: w["level"]
                .as_f64()
                .filter(|_| on("keepLevel"))
                .map(|l| (l.clamp(0.0, 100.0) / 100.0) as f32),
            rate: w["rate"]
                .as_u64()
                .map(|r| r as u32)
                .filter(|r| on("keepRate") && RATES.contains(r)),
            skip: ids("skip"),
            extra: ids("extra"),
        }
    }

    fn any(&self) -> bool {
        self.level.is_some() || self.rate.is_some()
    }

    fn wants(&self, e: &Endpoint) -> bool {
        let id = e.id().to_lowercase();
        if is_voicemeeter(&e.full) {
            !self.skip.contains(&id)
        } else {
            self.extra.contains(&id)
        }
    }
}

fn percent(level: f32) -> u32 {
    (level * 100.0).round() as u32
}

#[cfg(windows)]
mod volume {
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_ALL};

    pub use crate::appvol::sessions::Com;

    /// A device's volume in Windows. Stays on the thread that asked for it.
    pub struct Volume(IAudioEndpointVolume);

    impl Volume {
        pub fn open(id: &str) -> Option<Volume> {
            unsafe {
                let all: IMMDeviceEnumerator =
                    CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
                let device = all.GetDevice(&windows::core::HSTRING::from(id)).ok()?;
                device.Activate(CLSCTX_ALL, None).ok().map(Volume)
            }
        }

        pub fn level(&self) -> Option<f32> {
            unsafe { self.0.GetMasterVolumeLevelScalar().ok() }
        }

        pub fn muted(&self) -> bool {
            unsafe { self.0.GetMute().is_ok_and(|m| m.as_bool()) }
        }

        pub fn set_level(&self, level: f32) -> bool {
            unsafe {
                self.0
                    .SetMasterVolumeLevelScalar(level.clamp(0.0, 1.0), std::ptr::null())
                    .is_ok()
            }
        }

        pub fn unmute(&self) -> bool {
            unsafe { self.0.SetMute(false, std::ptr::null()).is_ok() }
        }
    }
}

#[cfg(not(windows))]
mod volume {
    pub struct Com;
    impl Com {
        pub fn start() -> Com {
            Com
        }
    }
    pub struct Volume;
    impl Volume {
        pub fn open(_: &str) -> Option<Volume> {
            None
        }
        pub fn level(&self) -> Option<f32> {
            None
        }
        pub fn muted(&self) -> bool {
            false
        }
        pub fn set_level(&self, _: f32) -> bool {
            false
        }
        pub fn unmute(&self) -> bool {
            false
        }
    }
}
use volume::{Com, Volume};

/// Voicemeeter's preferred rate as it stores it: in Hz, or in kHz on some versions.
fn vm_option(app: &AppHandle) -> Option<f32> {
    let api = app.state::<Vm>().api.clone()?;
    api.get_float("Option.sr").filter(|&v| v >= 8.0)
}

fn to_hz(option: f32) -> u32 {
    (if option < 1000.0 {
        option * 1000.0
    } else {
        option
    })
    .round() as u32
}

/// The working devices, Voicemeeter's first: `{ devices: [{ id, name, capture, voicemeeter,
/// rate, level, muted }], vmRate }`. `level` is 0 to 100, as Windows shows it.
pub fn status(app: &AppHandle) -> Value {
    let _com = Com::start();
    let mut list: Vec<Endpoint> = endpoints::list().into_iter().filter(|e| e.active).collect();
    list.sort_by_key(|e| (!is_voicemeeter(&e.full), e.capture, e.full.to_lowercase()));
    let devices: Vec<Value> = list
        .iter()
        .map(|e| {
            let volume = Volume::open(&e.id());
            json!({
                "id": e.id(),
                "name": e.full,
                "capture": e.capture,
                "voicemeeter": is_voicemeeter(&e.full),
                "rate": e.rate,
                "level": volume.as_ref().and_then(Volume::level).map(percent),
                "muted": volume.as_ref().is_some_and(Volume::muted),
            })
        })
        .collect();
    json!({ "devices": devices, "vmRate": vm_option(app).map(to_hz) })
}

fn restart_engine(app: &AppHandle) -> bool {
    app.state::<Vm>()
        .api
        .clone()
        .is_some_and(|api| api.set_float("Command.Restart", 1.0).is_ok())
}

/// Sets the volume (0 to 100, unmuting too) or the sample rate of these devices, and with
/// `voicemeeter` Voicemeeter's own rate. Returns `{ changed, failed: [{ name, why }] }`.
pub fn apply(
    app: &AppHandle,
    ids: &[String],
    level: Option<f32>,
    rate: Option<u32>,
    voicemeeter: bool,
) -> Result<Value, String> {
    if rate.is_some_and(|r| !RATES.contains(&r)) {
        return Err("Choose a sample rate like 48000".into());
    }
    let _holding = Holding::start();
    let _com = Com::start();
    let mut changed = 0;
    let mut failed: Vec<Value> = Vec::new();
    let mut rates_changed = false;
    for e in endpoints::list().iter().filter(|e| e.active) {
        let id = e.id();
        if !ids.iter().any(|i| i.eq_ignore_ascii_case(&id)) {
            continue;
        }
        let mut touched = false;
        if let Some(want) = level.map(|l| (l / 100.0).clamp(0.0, 1.0)) {
            match Volume::open(&id).and_then(|v| Some((v.level()?, v))) {
                None => {
                    failed.push(json!({ "name": e.full, "why": "Windows didn't open its volume" }))
                }
                Some((now, v)) => {
                    if percent(now) != percent(want) {
                        if v.set_level(want) {
                            touched = true;
                        } else {
                            failed.push(json!({ "name": e.full, "why": "Windows didn't change its volume" }));
                        }
                    }
                    if want > 0.0 && v.muted() && v.unmute() {
                        touched = true;
                    }
                }
            }
        }
        if let Some(want) = rate {
            match policy::set_device_rate(&id, want) {
                Ok(done) => {
                    touched |= done;
                    rates_changed |= done;
                }
                Err(why) => {
                    log_warn!("Sample rate of {}: {why}", e.full);
                    failed.push(json!({ "name": e.full, "why": why }));
                }
            }
        }
        changed += touched as u32;
    }
    // Voicemeeter last, so its engine starts again with every device already at the new rate.
    // Changing its own rate restarts it; otherwise it's restarted to pick the devices up again.
    let mut restarted = false;
    if let (Some(want), true, Some(now)) = (rate, voicemeeter, vm_option(app)) {
        if to_hz(now) != want {
            let value = if now < 1000.0 {
                want as f32 / 1000.0
            } else {
                want as f32
            };
            let api = app.state::<Vm>().api.clone();
            restarted = api.is_some_and(|a| a.set_float("Option.sr", value).is_ok());
            if !restarted {
                failed.push(
                    json!({ "name": "Voicemeeter", "why": "It didn't change its sample rate" }),
                );
            }
        }
    }
    if rates_changed && !restarted {
        restart_engine(app);
    }
    log_info!(
        "Windows devices: level {level:?}, rate {rate:?}: {changed} changed, {} failed",
        failed.len()
    );
    Ok(json!({ "changed": changed, "failed": failed }))
}

/// Whether `id` may have its rate put back once more, counting this time.
pub fn may_fix(done: &mut HashMap<String, Vec<Instant>>, id: &str, now: Instant) -> bool {
    let times = done.entry(id.to_string()).or_default();
    times.retain(|t| now.duration_since(*t) < WINDOW);
    if times.len() >= MAX_AUTO {
        return false;
    }
    times.push(now);
    true
}

fn keep(app: &AppHandle) -> Keep {
    Keep::read(&app.state::<Settings>().0.locked())
}

/// Puts volumes and sample rates back while "Keep" is on for them.
pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let _com = Com::start();
        let mut gen = settings::generation();
        let mut seen = crate::devnotify::now();
        let mut want = keep(&app);
        let mut open: Vec<(Endpoint, Volume)> = Vec::new();
        let mut listed: Option<Instant> = None;
        let mut fixed: HashMap<String, Vec<Instant>> = HashMap::new();
        // Devices that can't do the rate: not tried again until the settings change.
        let mut refused: HashSet<String> = HashSet::new();
        let mut told: HashMap<String, Instant> = HashMap::new();
        loop {
            if !want.any() {
                open.clear();
                listed = None;
                settings::wait_changed(&mut gen, Duration::from_secs(30));
                want = keep(&app);
                continue;
            }
            if held() {
                std::thread::sleep(Duration::from_millis(500));
                let next = keep(&app);
                if next != want {
                    want = next;
                    listed = None;
                    fixed.clear();
                    refused.clear();
                }
                continue;
            }
            let devices_now = crate::devnotify::now();
            if devices_now != seen {
                std::thread::sleep(SETTLE);
                seen = crate::devnotify::now();
                listed = None;
            }
            if listed.is_none_or(|t| t.elapsed() >= RELIST) {
                listed = Some(Instant::now());
                let list: Vec<Endpoint> = endpoints::list()
                    .into_iter()
                    .filter(|e| e.active && want.wants(e))
                    .collect();
                if let Some(rate) = want.rate {
                    keep_rates(&app, &list, rate, &mut fixed, &mut refused);
                }
                open = list
                    .into_iter()
                    .filter_map(|e| Volume::open(&e.id()).map(|v| (e, v)))
                    .collect();
            }
            if let Some(level) = want.level {
                for (e, v) in &open {
                    let Some(now) = v.level().filter(|n| percent(*n) != percent(level)) else {
                        continue;
                    };
                    if !v.set_level(level) {
                        continue;
                    }
                    if told.get(&e.guid).is_none_or(|t| t.elapsed() >= TELL_EVERY) {
                        told.insert(e.guid.clone(), Instant::now());
                        let (from, to) = (percent(now), percent(level));
                        log_info!("Put {}'s Windows volume back to {to} (was {from})", e.full);
                        crate::audio_events::record(
                            &app,
                            "device",
                            "Windows volume put back",
                            &format!("{}: {from}% → {to}%", e.full),
                            "",
                        );
                    }
                }
            }
            if settings::wait_changed(&mut gen, EVERY) {
                let next = keep(&app);
                if next != want {
                    want = next;
                    listed = None;
                    fixed.clear();
                    refused.clear();
                }
            }
        }
    });
}

fn keep_rates(
    app: &AppHandle,
    list: &[Endpoint],
    rate: u32,
    fixed: &mut HashMap<String, Vec<Instant>>,
    refused: &mut HashSet<String>,
) {
    let mut any = false;
    for e in list {
        let Some(was) = e.rate.filter(|&r| r != rate) else {
            continue;
        };
        if refused.contains(&e.guid) || !may_fix(fixed, &e.guid, Instant::now()) {
            continue;
        }
        match policy::set_device_rate(&e.id(), rate) {
            Ok(false) => {}
            Ok(true) => {
                any = true;
                log_info!("Put {} back to {rate} Hz (was {was})", e.full);
                crate::audio_events::record(
                    app,
                    "device",
                    "Windows sample rate put back",
                    &format!(
                        "{}: {} → {}",
                        e.full,
                        crate::crackle::khz(was),
                        crate::crackle::khz(rate)
                    ),
                    "",
                );
            }
            Err(why) => {
                log_warn!("Couldn't put {} back to {rate} Hz: {why}", e.full);
                refused.insert(e.guid.clone());
            }
        }
    }
    if any {
        restart_engine(app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(guid: &str, full: &str) -> Endpoint {
        Endpoint {
            guid: guid.into(),
            full: full.into(),
            active: true,
            ..Default::default()
        }
    }

    #[test]
    fn keeps_only_what_is_switched_on() {
        assert!(!Keep::read(&json!({})).any());
        let s = |level: bool, rate: bool| json!({ "windowsDevices": { "level": 100, "rate": 96000, "keepLevel": level, "keepRate": rate } });
        assert!(!Keep::read(&s(false, false)).any());
        assert_eq!(Keep::read(&s(true, false)).level, Some(1.0));
        assert_eq!(Keep::read(&s(true, false)).rate, None);
        assert_eq!(Keep::read(&s(false, true)).rate, Some(96_000));
        let odd = json!({ "windowsDevices": { "level": 400, "rate": 12345, "keepLevel": true, "keepRate": true } });
        assert_eq!(Keep::read(&odd).level, Some(1.0));
        assert_eq!(Keep::read(&odd).rate, None);
    }

    #[test]
    fn voicemeeters_devices_are_in_and_others_out_unless_picked() {
        let k = Keep::read(&json!({ "windowsDevices": {
            "skip": ["{0.0.0.00000000}.{B}"], "extra": ["{0.0.0.00000000}.{d}"]
        } }));
        assert!(k.wants(&device(
            "{a}",
            "Voicemeeter In 6 (VB-Audio Voicemeeter VAIO)"
        )));
        assert!(
            k.wants(&device("{e}", "Game (VB-Audio Voicemeeter VAIO)")),
            "renamed"
        );
        assert!(!k.wants(&device(
            "{b}",
            "Voicemeeter Input (VB-Audio Voicemeeter VAIO)"
        )));
        assert!(!k.wants(&device("{c}", "Speakers (Realtek)")));
        assert!(k.wants(&device("{D}", "Headphones (FiiO K11)")));
    }

    #[test]
    fn stops_when_something_else_insists() {
        let mut done = HashMap::new();
        let t = Instant::now();
        for _ in 0..MAX_AUTO {
            assert!(may_fix(&mut done, "a", t));
        }
        assert!(!may_fix(&mut done, "a", t));
        assert!(may_fix(&mut done, "b", t));
        assert!(may_fix(&mut done, "a", t + WINDOW));
    }

    #[test]
    fn reads_voicemeeters_rate_in_hz_or_khz() {
        assert_eq!(to_hz(48000.0), 48_000);
        assert_eq!(to_hz(44.1), 44_100);
        assert_eq!(percent(0.996), 100);
    }
}
