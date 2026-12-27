//! Windows' default devices: the output, the output for calls, the mic and the mic for calls.
//! Driver and Voicemeeter updates, and some apps, change them. This sets the ones picked in
//! ⋯ → Windows volumes and rates, and when asked keeps them that way.
//!
//! Only while Voicemeeter runs: without it, a default on one of its devices is silence.

use crate::LockExt;

use crate::endpoints::{self, Endpoint};
use crate::{policy, winout, Settings};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri::{AppHandle, Emitter};

/// A check this often anyway: Voicemeeter connecting, or settings changing.
const IDLE: Duration = Duration::from_secs(15);
/// Time between checks without Windows' device notifications.
const EVERY: Duration = Duration::from_secs(2);
/// Windows (or an installer) may still be settling on a device that just arrived.
const SETTLE: Duration = Duration::from_millis(2500);

/// One of the four, and the roles Windows knows it by (0 = everything, 1 = media, 2 = calls).
pub struct Slot {
    pub key: &'static str,
    capture: bool,
    roles: &'static [i32],
}

#[rustfmt::skip]
pub const SLOTS: [Slot; 4] = [
    Slot { key: "play", capture: false, roles: &[0, 1] },
    Slot { key: "calls", capture: false, roles: &[2] },
    Slot { key: "mic", capture: true, roles: &[0, 1] },
    Slot { key: "micCalls", capture: true, roles: &[2] },
];

/// One change at a time: "Set now", "Fix my audio" and the watcher can meet.
static BUSY: Mutex<()> = Mutex::new(());

/// "Speakers (2- USB Audio)" → "speakers (usb audio)": Windows numbers a device it installs again.
fn plain(name: &str) -> String {
    let name = name.to_lowercase();
    let Some((desc, adapter)) = name.split_once('(') else {
        return name;
    };
    let rest = adapter.trim_start_matches(|c: char| c.is_ascii_digit());
    match rest.strip_prefix("- ") {
        Some(rest) if rest.len() < adapter.len() - 2 => format!("{desc}({rest}"),
        _ => name,
    }
}

/// The working device a choice (`{ id, name }`) means. An update can give a device a new id, so
/// it's found by name then.
fn resolve<'a>(list: &'a [Endpoint], choice: &Value, capture: bool) -> Option<&'a Endpoint> {
    let id = choice["id"].as_str().filter(|id| !id.is_empty())?;
    let working = || list.iter().filter(|e| e.active && e.capture == capture);
    working()
        .find(|e| e.id().eq_ignore_ascii_case(id))
        .or_else(|| {
            let name = plain(choice["name"].as_str().filter(|n| !n.is_empty())?);
            working().find(|e| plain(&e.full) == name)
        })
}

fn choices(app: &AppHandle) -> Value {
    app.state::<Settings>().0.locked()["windowsDefaults"].clone()
}

fn picked(choices: &Value) -> bool {
    SLOTS.iter().any(|s| choices[s.key].is_object())
}

/// The chosen output and output for calls, as ids of working devices.
pub fn outputs(app: &AppHandle) -> [Option<String>; 2] {
    let c = choices(app);
    if !picked(&c) {
        return [None, None];
    }
    let list = endpoints::list();
    ["play", "calls"].map(|k| resolve(&list, &c[k], false).map(Endpoint::id))
}

fn uses(slot: &Slot, id: &str) -> bool {
    slot.roles.iter().all(|&role| {
        policy::default_device_of(slot.capture, role)
            .is_some_and(|now| now.eq_ignore_ascii_case(id))
    })
}

/// `{ now: { play: { id, name }, … }, chosen: { play: id | null, … } }`: what Windows uses, and the
/// working device each saved choice means.
pub fn status(app: &AppHandle) -> Value {
    let (list, c) = (endpoints::list(), choices(app));
    let (mut now, mut chosen) = (Map::new(), Map::new());
    for s in &SLOTS {
        let id = policy::default_device_of(s.capture, s.roles[0]);
        let name = id
            .as_ref()
            .and_then(|id| list.iter().find(|e| e.id().eq_ignore_ascii_case(id)))
            .map(|e| e.full.clone());
        now.insert(s.key.into(), json!({ "id": id, "name": name }));
        chosen.insert(
            s.key.into(),
            json!(resolve(&list, &c[s.key], s.capture).map(Endpoint::id)),
        );
    }
    json!({ "now": now, "chosen": chosen })
}

/// Sets every choice Windows doesn't already use. `may` can hold one back. Returns
/// `{ changed: [names], failed: [{ key, name, why }] }`.
pub fn apply(choices: &Value, mut may: impl FnMut(&str) -> bool) -> Value {
    let _one = BUSY.locked();
    let list = endpoints::list();
    let (mut changed, mut failed) = (Vec::<String>::new(), Vec::new());
    for s in SLOTS.iter().filter(|s| choices[s.key].is_object()) {
        let choice = &choices[s.key];
        let name = choice["name"].as_str().unwrap_or("");
        let Some(e) = resolve(&list, choice, s.capture) else {
            failed.push(json!({ "key": s.key, "name": name, "why": "It isn't connected" }));
            continue;
        };
        let id = e.id();
        if uses(s, &id) || !may(s.key) {
            continue;
        }
        match policy::set_default_roles(&id, s.roles) {
            Ok(()) => {
                log_info!("Windows default ({}): {}", s.key, e.full);
                if !changed.contains(&e.full) {
                    changed.push(e.full.clone());
                }
            }
            Err(why) => {
                log_warn!("Windows default ({}), {}: {why}", s.key, e.full);
                failed.push(
                    json!({ "key": s.key, "name": e.full, "why": "Windows didn't accept the change" }),
                );
            }
        }
    }
    json!({ "changed": changed, "failed": failed })
}

/// Puts every saved choice back ("Fix my audio"). Returns the devices that changed.
pub fn restore(app: &AppHandle) -> Vec<String> {
    names(&apply(&choices(app), |_| true))
}

fn names(result: &Value) -> Vec<String> {
    result["changed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|n| n.as_str().map(str::to_string))
        .collect()
}

/// Puts the choices back while "Keep them there" is on.
pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut fixed: HashMap<String, Vec<Instant>> = HashMap::new();
        let mut seen = crate::devnotify::now();
        // Voicemeeter gets a moment to connect first.
        std::thread::sleep(EVERY);
        loop {
            let c = choices(&app);
            if c["keep"] == true && picked(&c) && winout::connected(&app) {
                winout::wait_quiet();
                let put = names(&apply(&c, |key| {
                    crate::windevs::may_fix(&mut fixed, key, Instant::now())
                }));
                if !put.is_empty() {
                    let put = put.join(", ");
                    crate::audio_events::record(
                        &app,
                        "device",
                        "Windows default device put back",
                        &put,
                        "",
                    );
                    let _ = app.emit("windows-defaults", json!({ "put": put }));
                }
            }
            let before = seen;
            crate::devnotify::wait(&mut seen, IDLE, EVERY);
            if seen != before {
                std::thread::sleep(SETTLE);
                seen = crate::devnotify::now();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(guid: &str, full: &str, capture: bool, active: bool) -> Endpoint {
        Endpoint {
            guid: guid.into(),
            full: full.into(),
            capture,
            active,
            ..Default::default()
        }
    }
    const IN6: &str = "Voicemeeter In 6 (VB-Audio Voicemeeter VAIO)";

    #[test]
    fn finds_a_device_again_after_an_update() {
        let choice = json!({ "id": "{0.0.0.00000000}.{OLD}", "name": IN6 });
        let found = |list: &[Endpoint]| resolve(list, &choice, false).map(|e| e.guid.clone());
        // The id counts first, whatever the device is called now.
        let list = [
            device("{new}", IN6, false, true),
            device("{old}", "Game", false, true),
        ];
        assert_eq!(found(&list).as_deref(), Some("{old}"));
        // A new id, and a number Windows added: the name finds it. The dead one doesn't count.
        let list = [
            device("{old}", IN6, false, false),
            device("{mic}", IN6, true, true),
            device(
                "{new}",
                "Voicemeeter In 6 (2- VB-Audio Voicemeeter VAIO)",
                false,
                true,
            ),
        ];
        assert_eq!(found(&list).as_deref(), Some("{new}"));
        assert_eq!(found(&list[..2]), None, "never a recording device");
    }

    #[test]
    fn nothing_picked_means_nothing_to_set() {
        assert!(!picked(&json!({ "keep": true })));
        assert!(!picked(&json!({ "play": null, "mic": null })));
        assert!(picked(&json!({ "mic": { "id": "x", "name": "y" } })));
        assert!(resolve(
            &[device("{a}", "", false, true)],
            &json!({ "id": "", "name": "" }),
            false
        )
        .is_none());
    }

    #[test]
    fn only_a_number_windows_adds_is_left_out_of_a_name() {
        assert_eq!(plain("Speakers (2- USB Audio)"), "speakers (usb audio)");
        assert_eq!(plain("Speakers (12- USB Audio)"), "speakers (usb audio)");
        assert_eq!(plain("Line (2i2 USB)"), "line (2i2 usb)");
        assert_eq!(plain("Voicemeeter In 6"), "voicemeeter in 6");
    }

    /// Only reads. Windows' own defaults have to be found in the device list by their ids.
    #[test]
    #[ignore = "reads this PC's default devices"]
    fn reads_this_pcs_defaults() {
        let list = endpoints::list();
        for s in &SLOTS {
            let Some(id) = policy::default_device_of(s.capture, s.roles[0]) else {
                continue;
            };
            let found = list.iter().find(|e| e.id().eq_ignore_ascii_case(&id));
            assert!(
                found.is_some_and(|e| e.active && e.capture == s.capture),
                "{}: {id}",
                s.key
            );
            assert!(uses(s, &id) || s.roles.len() > 1);
        }
    }
}
