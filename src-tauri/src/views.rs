//! Mixer views: which channels the mixer shows, and in what order. The window switches them itself
//! (18-mixes.js); here they're switched by a shortcut, a scene or an automatic rule, which work with
//! the window closed.

use crate::{save_soon, LockExt, Settings, FLYOUT, MIXWIN};
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// What the mixer showed before a rule changed it, to put back when the rule ends.
static BEFORE_RULE: Mutex<Option<Value>> = Mutex::new(None);

/// Every channel key an edition can have: Potato's 8 inputs and 8 outputs.
fn keys() -> impl Iterator<Item = String> {
    ["strip", "bus"]
        .into_iter()
        .flat_map(|kind| (0..8).map(move |i| format!("{kind}-{i}")))
}

/// Put a view into the settings. "" is every channel, in the order they're already in.
/// None: there's no view with that name.
fn put(s: &mut Value, name: &str) -> Option<()> {
    let view = if name.is_empty() {
        json!({ "name": "", "hidden": [] })
    } else {
        s["mixerViews"]
            .as_array()?
            .iter()
            .find(|v| {
                v["name"]
                    .as_str()
                    .is_some_and(|n| n.eq_ignore_ascii_case(name))
            })?
            .clone()
    };
    let hidden: Vec<&str> = view["hidden"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    if !s["appearance"].is_object() {
        s["appearance"] = json!({});
    }
    for key in keys() {
        let hide = hidden.contains(&key.as_str());
        if s["appearance"][&key].is_object() {
            s["appearance"][&key]["hidden"] = json!(hide);
        } else if hide {
            s["appearance"][&key] = json!({ "hidden": true });
        }
    }
    if view["order"].is_object() {
        s["order"] = view["order"].clone();
    }
    s["mixerView"] = view["name"].clone();
    Some(())
}

/// What `put` changes, as it is now.
fn now(s: &Value) -> Value {
    let hidden: Vec<String> = keys()
        .filter(|k| s["appearance"][k]["hidden"] == true)
        .collect();
    json!({ "name": s["mixerView"].as_str().unwrap_or(""), "hidden": hidden, "order": s["order"] })
}

fn tell(app: &AppHandle, s: &Value) {
    save_soon(app);
    let _ = app.emit_to(
        "main",
        "mixer-view",
        json!({ "appearance": s["appearance"], "order": s["order"], "mixerView": s["mixerView"] }),
    );
    let _ = app.emit_to(FLYOUT, "settings-changed", s);
    let _ = app.emit_to(MIXWIN, "settings-changed", s);
}

/// Show a view. "" shows every channel.
pub fn show(app: &AppHandle, name: &str) -> Result<(), String> {
    let s = {
        let state = app.state::<Settings>();
        let mut s = state.0.locked();
        put(&mut s, name).ok_or_else(|| format!("There's no mixer view called {name:?}"))?;
        s.clone()
    };
    tell(app, &s);
    Ok(())
}

/// A scene has loaded: show the view that goes with it, if one does.
pub fn for_scene(app: &AppHandle, scene: &str) {
    let name = {
        let state = app.state::<Settings>();
        let s = state.0.locked();
        s["mixerViews"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|v| !scene.is_empty() && v["scene"].as_str() == Some(scene))
            .and_then(|v| v["name"].as_str())
            .filter(|n| s["mixerView"].as_str() != Some(n))
            .map(str::to_string)
    };
    if let Some(name) = name {
        if let Err(e) = show(app, &name) {
            log_warn!("Scene {scene:?}: {e}");
        }
    }
}

/// A rule with a view began.
pub fn rule_began(app: &AppHandle, name: &str) {
    let before = now(&app.state::<Settings>().0.locked());
    match show(app, name) {
        Ok(()) => {
            BEFORE_RULE.locked().get_or_insert(before);
        }
        Err(e) => log_warn!("Automatic switch: {e}"),
    }
}

/// The last rule ended: back to what the mixer showed before.
pub fn rules_ended(app: &AppHandle) {
    let Some(before) = BEFORE_RULE.locked().take() else {
        return;
    };
    let s = {
        let state = app.state::<Settings>();
        let mut s = state.0.locked();
        restore(&mut s, &before);
        s.clone()
    };
    tell(app, &s);
}

fn restore(s: &mut Value, before: &Value) {
    let views = s["mixerViews"].take();
    s["mixerViews"] = json!([before]);
    let name = before["name"].as_str().unwrap_or("");
    if name.is_empty() {
        // "" would mean every channel: use a name nothing else has for a moment.
        s["mixerViews"][0]["name"] = json!("\u{1}");
        put(s, "\u{1}");
        s["mixerView"] = json!("");
    } else {
        put(s, name);
    }
    s["mixerViews"] = views;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn settings() -> Value {
        json!({
            "appearance": { "strip-0": { "icon": "mic", "hidden": true }, "bus-1": { "color": "rose" } },
            "order": { "strip": [1, 0], "bus": [] }, "mixerView": "",
            "mixerViews": [{ "name": "Gaming", "hidden": ["strip-2", "bus-1"], "order": { "strip": [2, 1, 0], "bus": [1, 0] } }]
        })
    }

    #[test]
    fn a_view_hides_shows_and_reorders_and_keeps_the_looks() {
        let mut s = settings();
        assert!(put(&mut s, "gaming").is_some());
        assert_eq!(s["mixerView"], "Gaming");
        assert_eq!(
            s["appearance"]["strip-0"],
            json!({ "icon": "mic", "hidden": false })
        );
        assert_eq!(
            s["appearance"]["bus-1"],
            json!({ "color": "rose", "hidden": true })
        );
        assert_eq!(s["appearance"]["strip-2"]["hidden"], true);
        assert!(s["appearance"]["strip-5"].is_null());
        assert_eq!(s["order"]["strip"], json!([2, 1, 0]));
        assert!(put(&mut s, "No such view").is_none());
    }

    #[test]
    fn everything_shows_every_channel_and_keeps_the_order() {
        let mut s = settings();
        put(&mut s, "Gaming");
        put(&mut s, "").unwrap();
        assert!(keys().all(|k| s["appearance"][&k]["hidden"] != true));
        assert_eq!(s["order"]["strip"], json!([2, 1, 0]));
    }

    #[test]
    fn a_rule_puts_back_what_was_there() {
        let mut s = settings();
        let before = now(&s);
        put(&mut s, "Gaming");
        restore(&mut s, &before);
        assert_eq!(s["mixerView"], "");
        assert_eq!(s["appearance"]["strip-0"]["hidden"], true);
        assert_eq!(s["appearance"]["strip-2"]["hidden"], false);
        assert_eq!(s["order"], json!({ "strip": [1, 0], "bus": [] }));
        assert_eq!(s["mixerViews"][0]["name"], "Gaming");
    }
}
