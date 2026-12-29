//! A Bluetooth headset's battery, on the output it plays through, with a warning when it's low.
//!
//! Windows keeps the last level a Bluetooth headset reported with the headset's own device, not
//! with its sound device; the two share a container id. Many headsets report nothing, and one on
//! its own USB dongle looks like any USB sound card, so those show no battery.

use crate::{endpoints, LockExt, Settings};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// How often the level is read, while a Bluetooth headset is connected.
const EVERY: Duration = Duration::from_secs(60);
/// Without one, nothing is read until Windows says a device changed (or this long passes).
const IDLE: Duration = Duration::from_secs(600);
/// Warned about at these, and again only after charging past `CHARGED`.
const LOW: [u8; 2] = [20, 10];
const CHARGED: u8 = 30;

/// `[{ device, percent }]`, the device as Windows' sound settings name it.
static NOW: Mutex<Vec<(String, u8)>> = Mutex::new(Vec::new());

/// The same for headphones on a BTD 700 (lebattery.rs), under every output the dongle has.
static DONGLE: Mutex<Vec<(String, u8)>> = Mutex::new(Vec::new());

pub fn status() -> Value {
    json!(NOW.locked().iter().chain(DONGLE.locked().iter()).map(|(d, p)| json!({ "device": d, "percent": p })).collect::<Vec<_>>())
}

/// What lebattery.rs read, or None when it isn't known (any more). `warned` as in `low`.
#[cfg(windows)]
pub fn dongle(app: &AppHandle, percent: Option<u8>, warned: &mut usize) {
    let now: Vec<(String, u8)> = percent
        .map(|p| {
            let ours = |e: &endpoints::Endpoint| !e.capture && e.active && e.full.contains("BTD 700");
            endpoints::list().into_iter().filter(ours).map(|e| (e.full, p)).collect()
        })
        .unwrap_or_default();
    if *DONGLE.locked() != now {
        *DONGLE.locked() = now;
        let _ = app.emit("headset-battery", status());
    }
    if let Some(p) = percent.filter(|p| low(*p, warned)) {
        warn(app, "BTD 700", p);
    }
}

fn warn(app: &AppHandle, name: &str, percent: u8) {
    if crate::settings::flag_or(&app.state::<Settings>().0.locked(), "batteryWarn", true) {
        log_info!("{name}: battery at {percent}%");
        crate::show_osd_alert(app, name, &format!("Battery low: {percent} %"), "headphones");
    }
}

/// Should this level be warned about? `warned` is how many of `LOW` it has been warned about.
fn low(percent: u8, warned: &mut usize) -> bool {
    if percent >= CHARGED {
        *warned = 0;
    }
    let at = LOW.iter().filter(|l| percent <= **l).count();
    let new = at > *warned;
    *warned = at.max(*warned);
    new
}

/// Container id → battery percentage, for every Bluetooth device that's here and reported one.
#[cfg(windows)]
fn levels() -> HashMap<[u8; 16], u8> {
    use windows_sys::core::GUID;
    use windows_sys::Win32::Devices::DeviceAndDriverInstallation::{
        CM_Get_DevNode_PropertyW, CM_Get_Device_ID_ListW, CM_Get_Device_ID_List_SizeW,
        CM_Locate_DevNodeW, CM_GETIDLIST_FILTER_ENUMERATOR, CM_GETIDLIST_FILTER_PRESENT,
        CM_LOCATE_DEVNODE_NORMAL, CR_SUCCESS,
    };
    use windows_sys::Win32::Devices::Properties::{DEVPROPKEY, DEVPROPTYPE, DEVPROP_TYPE_BYTE, DEVPROP_TYPE_GUID};
    // DEVPKEY_Bluetooth_Battery, which Windows' own Bluetooth settings read, and
    // DEVPKEY_Device_ContainerId.
    const BATTERY: DEVPROPKEY = DEVPROPKEY {
        fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5),
        pid: 2,
    };
    const CONTAINER: DEVPROPKEY = DEVPROPKEY {
        fmtid: GUID::from_u128(0x8c7ed206_3f8a_4827_b3ab_ae9e1faefc6c),
        pid: 2,
    };
    unsafe fn read<const N: usize>(node: u32, key: &DEVPROPKEY, want: DEVPROPTYPE) -> Option<[u8; N]> {
        let (mut kind, mut buf, mut len): (DEVPROPTYPE, [u8; N], u32) = (0, [0; N], N as u32);
        let r = CM_Get_DevNode_PropertyW(node, key, &mut kind, buf.as_mut_ptr(), &mut len, 0);
        (r == CR_SUCCESS && kind == want && len as usize == N).then_some(buf)
    }
    let mut out = HashMap::new();
    for bus in ["BTHENUM", "BTHLE", "BTHLEDEVICE", "BTHHFENUM"] {
        let filter: Vec<u16> = bus.encode_utf16().chain([0]).collect();
        let flags = CM_GETIDLIST_FILTER_ENUMERATOR | CM_GETIDLIST_FILTER_PRESENT;
        unsafe {
            let mut len = 0;
            if CM_Get_Device_ID_List_SizeW(&mut len, filter.as_ptr(), flags) != CR_SUCCESS || len == 0 {
                continue;
            }
            let mut ids = vec![0u16; len as usize];
            if CM_Get_Device_ID_ListW(filter.as_ptr(), ids.as_mut_ptr(), len, flags) != CR_SUCCESS {
                continue;
            }
            for id in ids.split(|c| *c == 0).filter(|id| !id.is_empty()) {
                let id: Vec<u16> = id.iter().copied().chain([0]).collect();
                let mut node = 0;
                if CM_Locate_DevNodeW(&mut node, id.as_ptr(), CM_LOCATE_DEVNODE_NORMAL) != CR_SUCCESS {
                    continue;
                }
                let Some([percent]) = read::<1>(node, &BATTERY, DEVPROP_TYPE_BYTE) else { continue };
                if let Some(c) = read::<16>(node, &CONTAINER, DEVPROP_TYPE_GUID).filter(|_| percent <= 100) {
                    out.insert(c, percent);
                }
            }
        }
    }
    out
}

#[cfg(not(windows))]
fn levels() -> HashMap<[u8; 16], u8> {
    HashMap::new()
}

/// The Bluetooth headsets and speakers that are connected.
fn connected() -> Vec<endpoints::Endpoint> {
    endpoints::list()
        .into_iter()
        .filter(|e| !e.capture && e.active && e.is_bluetooth() && e.container.is_some())
        .collect()
}

fn matched(list: &[endpoints::Endpoint], levels: &HashMap<[u8; 16], u8>) -> Vec<(String, u8)> {
    list.iter()
        .filter_map(|e| Some((e.full.clone(), *levels.get(&e.container?)?)))
        .collect()
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut seen = crate::devnotify::now();
        // Headset (container) → how often it has been warned about.
        let mut warned: HashMap<[u8; 16], usize> = HashMap::new();
        loop {
            let list = connected();
            let levels = if list.is_empty() { HashMap::new() } else { levels() };
            let now = matched(&list, &levels);
            let changed = *NOW.locked() != now;
            if changed {
                *NOW.locked() = now;
                let _ = app.emit("headset-battery", status());
            }
            for (c, percent) in &levels {
                let Some(e) = list.iter().find(|e| e.container.as_ref() == Some(c)) else { continue };
                if low(*percent, warned.entry(*c).or_default()) {
                    warn(&app, &crate::btwatch::headset_name(&e.full), *percent);
                }
            }
            crate::devnotify::wait(&mut seen, if list.is_empty() { IDLE } else { EVERY }, EVERY);
            // A headset that just connected takes a moment to say its level.
            std::thread::sleep(Duration::from_secs(3));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn warns_twice_on_the_way_down_and_again_after_charging() {
        let mut warned = 0;
        let heard: Vec<u8> = [50, 21, 20, 20, 15, 25, 18, 10, 5, 30, 19]
            .into_iter()
            .filter(|p| low(*p, &mut warned))
            .collect();
        assert_eq!(heard, [20, 10, 19]);
        // First seen almost empty: one warning, not two.
        let mut warned = 0;
        assert!(low(4, &mut warned) && !low(4, &mut warned));
    }

    #[test]
    fn a_level_goes_to_the_sound_device_of_the_same_headset() {
        let e = |full: &str, c: Option<u8>| endpoints::Endpoint {
            full: full.into(),
            container: c.map(|c| [c; 16]),
            ..Default::default()
        };
        let list = [e("Headphones (Buds)", Some(1)), e("Headset (Buds)", Some(1)), e("Speakers", Some(2)), e("X", None)];
        assert_eq!(
            matched(&list, &HashMap::from([([1; 16], 45)])),
            [("Headphones (Buds)".to_string(), 45), ("Headset (Buds)".to_string(), 45)]
        );
    }

    /// What this PC's headsets say: `cargo test battery_on_this_pc -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn battery_on_this_pc() {
        println!("connected: {:?}", connected().iter().map(|e| &e.full).collect::<Vec<_>>());
        println!("levels: {:?}", levels());
    }
}
