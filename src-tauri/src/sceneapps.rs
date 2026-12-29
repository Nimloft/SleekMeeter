//! App volumes and channels in a scene: each app's volume and mute in Windows, and the channel it
//! was given in Apps. Kept only when you tick it as you save, and only touching the apps in it.
//!
//! A whole scene keeps them beside its mics (`KEY`), a scene of selected controls in its own "apps".

use crate::{appvol, bgmute, LockExt, Settings};
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Emitter, Manager};

/// Among a whole scene's mics, like micfx::SCENE_SOUND_FX.
pub const KEY: &str = "_apps";

/// Every app with sound, or a channel, as it is now:
/// `{ "spotify.exe": { name, volume, mute, route, input } }`, route "" being Windows' default.
pub fn now(app: &AppHandle) -> Value {
    // A scene can be saved on the thread that draws the windows, where COM runs another way.
    let rows = std::thread::spawn(appvol::list).join().ok().and_then(Result::ok).unwrap_or_default();
    let s = app.state::<Settings>().0.locked().clone();
    let mut out = Map::new();
    for r in &rows {
        let Some(exe) = r["exe"].as_str() else { continue };
        let volume = crate::autolevel::own(exe).or_else(|| bgmute::own(exe)).map_or(r["volume"].clone(), |v| json!(v.round()));
        out.insert(
            exe.into(),
            json!({ "name": r["name"], "volume": volume, "mute": r["mute"] == true && !bgmute::muted(exe) }),
        );
    }
    add_routes(&mut out, &s);
    Value::Object(out)
}

fn add_routes(out: &mut Map<String, Value>, s: &Value) {
    for exe in s["appRoutes"].as_object().into_iter().flat_map(|m| m.keys()) {
        out.entry(exe.clone()).or_insert_with(|| json!({}));
    }
    for (exe, a) in out.iter_mut().filter(|(exe, _)| *exe != "system sounds") {
        a["route"] = json!(s["appRoutes"][exe].as_str().unwrap_or(""));
        if s["appRouteInputs"][exe].is_object() {
            a["input"] = s["appRouteInputs"][exe].clone();
        }
    }
}

/// `all`, but only the apps `scene` changes: what has to be kept to undo it.
pub fn only(mut all: Value, scene: &Value) -> Value {
    if let Some(m) = all.as_object_mut() {
        m.retain(|exe, _| scene.get(exe).is_some());
    }
    all
}

/// Put the scene's channels into the settings. `here` says whether a playback device exists on
/// this PC. Returns whether anything changed; routing.rs moves the apps.
fn put_routes(s: &mut Value, saved: &Map<String, Value>, here: impl Fn(&str) -> bool) -> bool {
    let mut changed = false;
    for (exe, a) in saved {
        let Some(route) = a["route"].as_str() else { continue };
        let now = s["appRoutes"][exe].as_str().unwrap_or("").to_string();
        if now.eq_ignore_ascii_case(route) || (!route.is_empty() && !here(route)) {
            continue;
        }
        for k in ["appRoutes", "appRouteInputs"] {
            if !s[k].is_object() {
                s[k] = json!({});
            }
        }
        // "" gives it back to Windows' default the next time it plays, then goes (routing.rs).
        s["appRoutes"][exe] = json!(route);
        if a["input"].is_object() && !route.is_empty() {
            s["appRouteInputs"][exe] = a["input"].clone();
        } else if let Some(m) = s["appRouteInputs"].as_object_mut() {
            m.remove(exe);
        }
        changed = true;
    }
    changed
}

/// A scene loaded: put back what it saved. An app that isn't open keeps the volume it has.
pub fn apply(app: &AppHandle, saved: &Value) {
    let Some(saved) = saved.as_object().filter(|m| !m.is_empty()) else { return };
    let devices: Vec<String> = crate::routing::devices()
        .iter()
        .filter_map(|d| d["id"].as_str().map(str::to_string))
        .collect();
    let routes = {
        let state = app.state::<Settings>();
        let mut s = state.0.locked();
        put_routes(&mut s, saved, |id| devices.iter().any(|d| d.eq_ignore_ascii_case(id)))
            .then(|| json!({ "routes": s["appRoutes"], "inputs": s["appRouteInputs"] }))
    };
    if let Some(routes) = routes {
        crate::save_soon(app);
        let _ = app.emit_to("main", "app-routes", routes);
        crate::routing::wake();
    }
    for r in appvol::list().unwrap_or_default() {
        let Some((exe, a)) = r["exe"].as_str().and_then(|e| Some((e, saved.get(e)?))) else {
            continue;
        };
        let volume = a["volume"].as_f64().filter(|v| v.is_finite()).map(|v| v.clamp(0.0, 100.0) as f32);
        // Turned down because it's in the background: it gets this volume when you go back to it.
        let volume = volume.filter(|v| !bgmute::keep(app, exe, *v));
        // Muted because it's in the background: it stays so until you go back to it.
        let mute = a["mute"].as_bool().filter(|m| *m || !bgmute::muted(exe));
        if mute == Some(true) {
            bgmute::forget(app, exe, false, true);
        }
        if volume.is_some() || mute.is_some() {
            if let Err(e) = appvol::set(exe, volume, mute) {
                log_warn!("Scene: {e}");
            }
        }
    }
    appvol::invalidate_snapshot();
    let _ = app.emit_to("main", "apps-changed", ());
}

/// Scenes you share say nothing about the apps you use, and theirs mean nothing on your PC.
/// `partial` is the scene's own file for selected controls, `mics` a whole scene's. Returns
/// whether anything is left: a scene of only app volumes has nothing to share.
pub fn leave_out(partial: &mut Value, mics: &mut Value) -> bool {
    if let Some(m) = mics.as_object_mut() {
        m.remove(KEY);
    }
    if let Some(m) = partial.as_object_mut() {
        m.remove("apps");
        if let Some(scope) = m.get_mut("scope").and_then(Value::as_object_mut) {
            scope.remove("apps");
            return scope.values().any(|v| v == true)
                && scope.get("channels").and_then(Value::as_array).is_some_and(|c| !c.is_empty());
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn channels_come_back_only_where_the_device_exists() {
        let mut s = json!({ "appRoutes": { "a.exe": "ONE", "b.exe": "one", "c.exe": "two" },
            "appRouteInputs": { "a.exe": { "strip": "Strip[1]" }, "c.exe": { "strip": "Strip[2]" } } });
        let saved = json!({
            "a.exe": { "route": "one" }, "b.exe": { "route": "gone" },
            "c.exe": { "route": "", "volume": 10 },
            "d.exe": { "route": "two", "input": { "strip": "Strip[2]" } }, "system sounds": { "volume": 5 }
        });
        let saved = saved.as_object().unwrap();
        let here = |id: &str| id == "one" || id == "two";
        assert!(put_routes(&mut s, saved, here));
        assert_eq!(s["appRoutes"], json!({ "a.exe": "ONE", "b.exe": "one", "c.exe": "", "d.exe": "two" }));
        assert_eq!(s["appRouteInputs"], json!({ "a.exe": { "strip": "Strip[1]" }, "d.exe": { "strip": "Strip[2]" } }));
        assert!(!put_routes(&mut s, saved, here), "nothing left to change");
    }

    #[test]
    fn saving_covers_assigned_apps_that_are_closed() {
        let s = json!({ "appRoutes": { "game.exe": "one" }, "appRouteInputs": { "game.exe": { "strip": "Strip[1]" } } });
        let mut out = json!({ "chrome.exe": { "volume": 40, "mute": false }, "system sounds": { "volume": 9 } })
            .as_object().unwrap().clone();
        add_routes(&mut out, &s);
        assert_eq!(out["game.exe"], json!({ "route": "one", "input": { "strip": "Strip[1]" } }));
        assert_eq!(out["chrome.exe"]["route"], "");
        assert!(out["system sounds"].get("route").is_none());
    }

    #[test]
    fn undo_and_shares_keep_no_more_than_they_should() {
        assert_eq!(only(json!({ "a.exe": 1, "b.exe": 2 }), &json!({ "b.exe": {}, "c.exe": {} })), json!({ "b.exe": 2 }));
        let mut partial = json!({ "scope": { "channels": ["Bus[0]"], "levels": true, "apps": true }, "apps": { "a.exe": {} } });
        assert!(leave_out(&mut partial, &mut Value::Null));
        assert_eq!(partial, json!({ "scope": { "channels": ["Bus[0]"], "levels": true } }));
        let mut mics = json!({ "Strip[0]": {}, "_apps": { "a.exe": {} } });
        assert!(leave_out(&mut Value::Null, &mut mics));
        assert_eq!(mics, json!({ "Strip[0]": {} }));
        let mut only_apps = json!({ "scope": { "channels": [], "levels": false, "apps": true } });
        assert!(!leave_out(&mut only_apps, &mut Value::Null));
    }
}
