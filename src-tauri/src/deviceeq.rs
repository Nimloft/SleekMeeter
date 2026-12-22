//! EQ that follows your headphones. You pick a device and one of your EQ presets once
//! (`deviceEq: [{ "device", "preset" }]`); whenever that device is on an output, whether from an
//! output profile, Voicemeeter's menu or plugging it in, the preset goes on that output. When
//! another device takes its place, the output's EQ goes back to what it was before.
//!
//! What was replaced is kept in `deviceEqLive` so it survives a restart. Changing the EQ by hand
//! is left alone until the device next changes.
//!
//! Finding headphones: AutoEq (github.com/jaakkopasanen/AutoEq, MIT licence) publishes measured
//! corrections for thousands of models. Sleekmeeter reads its list only when you search.

use crate::devwatch::same_device;
use crate::vm::{Api, Layout};
use crate::{sound, LockExt, Settings, Vm};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

/// A scene was loaded, which can bring its own EQ: check that the headphones' is still on.
static SCENE: AtomicBool = AtomicBool::new(false);

pub fn scene_loaded() {
    SCENE.store(true, Ordering::Relaxed);
}

#[derive(Debug, PartialEq)]
enum Do {
    Nothing,
    /// Put this preset on (the whole preset, as saved).
    Load {
        device: String,
        preset: Value,
    },
    /// Put back what was there before.
    Restore,
}

/// What an output needs, given its device now and what was put on it last.
fn decide(settings: &Value, device: &str, live: &Value) -> Do {
    let wanted = settings["deviceEq"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|a| {
            a["device"]
                .as_str()
                .is_some_and(|d| !d.is_empty() && same_device(d, device))
        });
    let preset = wanted.and_then(|a| {
        settings["eqPresets"]
            .as_array()?
            .iter()
            .find(|p| p["name"] == a["preset"])
    });
    match (wanted, preset) {
        (Some(a), Some(p)) => {
            if live["device"] == a["device"] && live["preset"] == *p {
                Do::Nothing
            } else {
                Do::Load {
                    device: a["device"].as_str().unwrap_or("").to_string(),
                    preset: p.clone(),
                }
            }
        }
        _ if live.is_null() => Do::Nothing,
        // The device is off for now: nothing plays here, so wait to see what comes next.
        _ if device.is_empty() => Do::Nothing,
        _ => Do::Restore,
    }
}

/// Every EQ setting of an output, to put back later.
fn read(api: &Api, target: &str) -> Vec<(String, f32)> {
    let mut names = vec![format!("{target}.EQ.on")];
    for c in 0..sound::EQ_CHANNELS {
        names.push(format!("{target}.EQ.channel[{c}].Trim"));
        for k in 0..sound::EQ_BANDS {
            for p in ["type", "f", "gain", "q", "on"] {
                names.push(format!("{target}.EQ.channel[{c}].cell[{k}].{p}"));
            }
        }
    }
    names
        .into_iter()
        .filter_map(|n| api.get_float(&n).map(|v| (n, v)))
        .collect()
}

/// Is what's on the output (nearly) these values?
fn same(now: &[(String, f32)], want: &[(String, f32)]) -> bool {
    want.iter().all(|(n, v)| {
        now.iter()
            .find(|(m, _)| m == n)
            .is_none_or(|(_, x)| (x - v).abs() <= 0.02 * v.abs().max(5.0))
    })
}

fn step(app: &AppHandle, api: &Api, j: usize, device: &str, scene: bool) {
    let settings = app.state::<Settings>().0.locked().clone();
    let target = format!("Bus[{j}]");
    let live = settings["deviceEqLive"][&target].clone();
    let what = decide(&settings, device, &live);
    let result = match &what {
        Do::Nothing => {
            if !scene || live.is_null() || device.is_empty() {
                return;
            }
            // After a scene: if its EQ replaced the headphones', that's the new "before".
            let Ok(want) = sound::preset_values(&target, &live["preset"]) else {
                return;
            };
            let now = read(api, &target);
            if same(&now, &want) {
                return;
            }
            sound::set_many(api, &want).map(|()| {
                let mut l = live.clone();
                l["before"] = json!(now);
                l
            })
        }
        Do::Load { device, preset } => sound::preset_values(&target, preset).and_then(|want| {
            let before = if live.is_null() {
                json!(read(api, &target))
            } else {
                live["before"].clone()
            };
            sound::set_many(api, &want)?;
            let name = preset["name"].as_str().unwrap_or("");
            log_info!("EQ {name:?} loaded for {device:?} on {target}");
            crate::show_osd_own_text(app, "EQ", name, true, "headphones", false, true);
            Ok(json!({ "device": device, "preset": preset, "before": before }))
        }),
        Do::Restore => {
            let before: Vec<(String, f32)> =
                serde_json::from_value(live["before"].clone()).unwrap_or_default();
            log_info!("EQ on {target} put back ({device:?} has none of its own)");
            sound::set_many(api, &before).map(|()| Value::Null)
        }
    };
    match result {
        Ok(new) => {
            let st = app.state::<Settings>();
            let mut s = st.0.locked();
            if !s["deviceEqLive"].is_object() {
                s["deviceEqLive"] = json!({});
            }
            if let Some(m) = s["deviceEqLive"].as_object_mut() {
                if new.is_null() {
                    m.remove(&target);
                } else {
                    m.insert(target, new);
                }
            }
            crate::save_soon(app);
            let _ = app.emit("settings-changed", s.clone());
        }
        Err(e) => log_warn!("EQ for {device:?} on {target}: {e}"),
    }
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        // Each output's device on the last look: it has to stay the same for two.
        let mut seen: Vec<String> = Vec::new();
        loop {
            let mut gen = crate::settings::generation();
            let idle = {
                let st = app.state::<Settings>();
                let s = st.0.locked();
                s["deviceEq"].as_array().is_none_or(Vec::is_empty)
                    && s["deviceEqLive"].as_object().is_none_or(|m| m.is_empty())
            };
            if idle {
                seen.clear();
                SCENE.store(false, Ordering::Relaxed);
                crate::settings::wait_changed(&mut gen, Duration::from_secs(30));
                continue;
            }
            std::thread::sleep(Duration::from_millis(1500));
            let (snap, api) = {
                let vm = app.state::<Vm>();
                let snap = vm.last.locked().clone();
                (snap, vm.api.clone())
            };
            let edition = snap["edition"].as_i64().unwrap_or(0) as i32;
            // Voicemeeter Standard has no EQ.
            let (Some(api), true) = (api, snap["connected"] == true && edition >= 2) else {
                seen.clear();
                continue;
            };
            let now: Vec<String> = (0..Layout::for_edition(edition).hw_buses)
                .map(|j| {
                    snap["buses"][j]["device"]
                        .as_str()
                        .unwrap_or("")
                        .to_string()
                })
                .collect();
            // A scene takes a moment to arrive: checked on the look after.
            let scene = SCENE.swap(false, Ordering::Relaxed);
            if scene {
                std::thread::sleep(Duration::from_millis(2500));
            }
            for (j, device) in now.iter().enumerate() {
                if seen.get(j) == Some(device) {
                    step(&app, &api, j, device, scene);
                }
            }
            seen = now;
        }
    });
}

/* ---------------- finding headphones (AutoEq) ---------------- */

const AUTOEQ: &str = "https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results/";

#[derive(Clone, Debug, PartialEq)]
struct Found {
    name: String,
    by: String,
    path: String,
}

static LIST: Mutex<Vec<Found>> = Mutex::new(Vec::new());

/// "- [Name](./folder/Name) by who on what" → its parts.
fn parse_line(line: &str) -> Option<Found> {
    let rest = line.strip_prefix("- [")?;
    // Names can hold brackets themselves, so split at the link.
    let (name, rest) = rest.split_once("](./")?;
    let at = rest.rfind(") by ")?;
    let (path, by) = (&rest[..at], &rest[at + 5..]);
    // Only plain folders below AutoEq's results.
    let ok = !path.is_empty()
        && !path.contains("..")
        && !path.contains("//")
        && path
            .chars()
            .all(|c| c.is_ascii_graphic() && !matches!(c, '?' | '#' | '\\' | '"' | '<' | '>'));
    ok.then(|| Found {
        name: name.trim().to_string(),
        by: by.trim().to_string(),
        path: path.to_string(),
    })
}

/// Every word typed has to be in the name; names that start with it come first.
fn search(list: &[Found], query: &str) -> Vec<Found> {
    let q = query.trim().to_lowercase();
    let words: Vec<&str> = q.split_whitespace().collect();
    if words.is_empty() {
        return Vec::new();
    }
    let mut hits: Vec<(bool, usize, &Found)> = list
        .iter()
        .filter_map(|f| {
            let n = f.name.to_lowercase();
            words
                .iter()
                .all(|w| n.contains(w))
                .then(|| (!n.starts_with(&q), n.chars().count(), f))
        })
        .collect();
    hits.sort_by(|a, b| (a.0, a.1, &a.2.name).cmp(&(b.0, b.1, &b.2.name)));
    hits.into_iter()
        .take(40)
        .map(|(_, _, f)| f.clone())
        .collect()
}

fn get(path: &str) -> Result<String, String> {
    ureq::get(&format!("{AUTOEQ}{path}"))
        .set(
            "User-Agent",
            concat!("Sleekmeeter/", env!("CARGO_PKG_VERSION")),
        )
        .timeout(Duration::from_secs(15))
        .call()
        .map_err(|_| {
            "Couldn't reach AutoEq. Check your internet connection and try again.".to_string()
        })?
        .into_string()
        .map_err(|e| format!("Couldn't read AutoEq's answer: {e}"))
}

/// Headphones whose name matches: `[{ name, by, path }]`. The list is fetched once per session.
pub fn find(query: &str) -> Result<Value, String> {
    let mut list = LIST.locked().clone();
    if list.is_empty() {
        list = get("INDEX.md")?.lines().filter_map(parse_line).collect();
        if list.is_empty() {
            return Err("AutoEq's list couldn't be read.".into());
        }
        *LIST.locked() = list.clone();
    }
    Ok(search(&list, query)
        .into_iter()
        .map(|f| json!({ "name": f.name, "by": f.by, "path": f.path }))
        .collect())
}

/// One model's correction as Equalizer APO text. Only paths from AutoEq's own list are read.
pub fn correction(path: &str) -> Result<String, String> {
    if !LIST.locked().iter().any(|f| f.path == path) {
        return Err("Search for your headphones first.".into());
    }
    let folder = path.rsplit('/').next().unwrap_or("");
    get(&format!("{path}/{folder}%20ParametricEQ.txt"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Value {
        json!({
            "deviceEq": [{ "device": "Headphones (Arctis Nova Pro Wireless)", "preset": "Arctis" },
                         { "device": "Speakers (Realtek Audio)", "preset": "Gone" }],
            "eqPresets": [{ "name": "Arctis", "bands": [] }]
        })
    }

    #[test]
    fn the_preset_follows_the_device() {
        let s = settings();
        let arctis = "Headphones (Arctis Nova Pro Wireless)";
        let on = json!({ "device": arctis, "preset": s["eqPresets"][0], "before": [] });
        assert!(matches!(decide(&s, arctis, &Value::Null), Do::Load { .. }));
        assert_eq!(decide(&s, arctis, &on), Do::Nothing);
        // Edited since: loaded again.
        let mut edited = s.clone();
        edited["eqPresets"][0]["trim"] = json!(-3);
        assert!(matches!(decide(&edited, arctis, &on), Do::Load { .. }));
        // Unplugged: wait. Another device: put the old EQ back, once.
        assert_eq!(decide(&s, "", &on), Do::Nothing);
        assert_eq!(decide(&s, "Speakers (Something Else)", &on), Do::Restore);
        assert_eq!(
            decide(&s, "Speakers (Something Else)", &Value::Null),
            Do::Nothing
        );
        // A preset that was deleted does nothing.
        assert_eq!(
            decide(&s, "Speakers (Realtek Audio)", &Value::Null),
            Do::Nothing
        );
    }

    #[test]
    fn close_enough_counts_as_the_same() {
        let v = |g: f32, f: f32| vec![("g".to_string(), g), ("f".to_string(), f)];
        assert!(same(&v(4.52, 1001.0), &v(4.5, 1000.0)));
        assert!(!same(&v(0.0, 1000.0), &v(4.5, 1000.0)));
        assert!(same(&[], &v(4.5, 1000.0)));
    }

    #[test]
    fn autoeqs_list_is_read_and_searched() {
        let text = "# Index\n\n- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600) by oratory1990\n- [Sennheiser HD 600](./crinacle/GRAS%2043AG-7%20over-ear/Sennheiser%20HD%20600) by crinacle on GRAS 43AG-7\n- [HD (new) [x]](./a/b%20(new)/HD%20(new)) by x\n- [Bad](./../../etc) by x\n- [Bad](./a?b) by x\n";
        let l: Vec<Found> = text.lines().filter_map(parse_line).collect();
        assert_eq!(l.len(), 3);
        assert_eq!(l[1].by, "crinacle on GRAS 43AG-7");
        assert_eq!(l[2].path, "a/b%20(new)/HD%20(new)");
        assert_eq!(search(&l, "600 senn").len(), 2);
        assert_eq!(search(&l, "hd")[0].name, "HD (new) [x]");
        assert!(search(&l, "  ").is_empty());
        assert!(correction("a/b").is_err());
    }
}
