//! Things Sleekmeeter can do on request, shared by shortcuts, Twitch chat commands and the
//! Sleekmeeter Remote: "mute the mic", "be right back", "load a scene", "play a sound".

use crate::LockExt;

use crate::{
    brb, fades, outputs, partmute, recorder, replay, settings, show_osd_own_text, show_osd_text,
    sounds, watch, Settings, Vm,
};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

fn is_channel(target: &str) -> bool {
    target.starts_with("Strip[") || target.starts_with("Bus[")
}

/// "Strip[0].B3": one input's route to one A or B bus.
fn is_route(target: &str) -> bool {
    let Some((strip, bus)) = target.rsplit_once('.') else {
        return false;
    };
    let mut chars = bus.chars();
    let (kind_ch, num_ch) = (chars.next(), chars.next());
    strip.starts_with("Strip[")
        && is_channel(strip)
        && chars.next().is_none()
        && matches!(kind_ch, Some('A') | Some('B'))
        && matches!(num_ch, Some('1'..='9'))
}

/// "Strip[0].B2|Strip[3].B2": two different routes to swap between.
fn swap_pair(target: &str) -> Result<(&str, &str), String> {
    match target.split_once('|') {
        Some((a, b)) if is_route(a) && is_route(b) && a != b => Ok((a, b)),
        _ => Err("Pick two different routes to swap between".to_string()),
    }
}

/// "Strip[0]:5" → ("Strip[0]", Some(5.0)); "Strip[0]" → ("Strip[0]", None).
fn channel_step(target: &str) -> Option<(&str, Option<f32>)> {
    let (ch, step) = match target.split_once(':') {
        Some((c, s)) => (c, Some(s.trim().parse::<f32>().ok().filter(|v| v.is_finite())?)),
        None => (target, None),
    };
    is_channel(ch).then_some((ch, step))
}

/// "Strip[0]:-12.5" or, fading there over 3 seconds, "Strip[0]:-12.5:3".
fn channel_level(target: &str) -> Option<(&str, f32, Option<u64>)> {
    let mut parts = target.split(':');
    let ch = parts.next().filter(|c| is_channel(c))?;
    let num = |s: &str| s.trim().parse::<f32>().ok().filter(|v| v.is_finite());
    let db = num(parts.next()?)?;
    let secs = match parts.next() {
        Some(s) => Some((num(s)?.clamp(0.0, 60.0) * 1000.0) as u64),
        None => None,
    };
    parts.next().is_none().then_some((ch, db, secs))
}

/// A random theme other than `now`: from `themePool` if two or more valid ids are ticked, else all.
fn random_theme(s: &serde_json::Value, now: &str) -> String {
    let all: Vec<String> = all_themes(s).into_iter().map(|(t, _)| t).collect();
    let ticked: Vec<String> = s["themePool"]
        .as_array()
        .map(|a| {
            all.iter()
                .filter(|t| a.iter().any(|v| v.as_str() == Some(t)))
                .cloned()
                .collect()
        })
        .unwrap_or_default();
    let pool = if ticked.len() >= 2 { ticked } else { all };
    let left: Vec<String> = pool.iter().filter(|t| *t != now).cloned().collect();
    let pick = if left.is_empty() { &pool } else { &left };
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.subsec_nanos() as u64 ^ d.as_secs().wrapping_mul(2_654_435_761))
        .unwrap_or(0);
    pick[(seed % pick.len() as u64) as usize].clone()
}

/// Every theme a command can pick, as (id, name): the bundled ones, then your own.
pub fn all_themes(s: &serde_json::Value) -> Vec<(String, String)> {
    let own = s["customThemes"].as_array().into_iter().flatten().filter_map(|l| {
        let id = l["id"].as_str().filter(|id| id.starts_with("my-"))?;
        Some((id.to_string(), l["name"].as_str().unwrap_or("My theme").to_string()))
    });
    THEMES
        .iter()
        .map(|(t, n)| (t.to_string(), n.to_string()))
        .chain(own)
        .collect()
}

/// The themes a command can pick, in the order of Settings → Appearance (20-start.js THEMES).
pub const THEMES: &[(&str, &str)] = &[
    ("graphite", "Graphite"),
    ("oled", "OLED black"),
    ("holo", "Holo"),
    ("abyss", "Abyss"),
    ("totality", "Totality"),
    ("glass", "Glass"),
    ("lacquer", "Lacquer"),
    ("neon", "Neon"),
    ("terminal", "Terminal"),
    ("glitch", "Glitch"),
    ("arcade", "Arcade"),
    ("ceramic", "Ceramic"),
    ("block", "Block"),
    ("transit", "Transit"),
    ("nordic", "Nordic"),
    ("sakura", "Sakura"),
    ("aero", "Aero"),
    ("riso", "Riso"),
    ("bricks", "Bricks"),
    ("clay", "Clay"),
    ("bubblegum", "Bubblegum"),
];

/// Run one action. `kind` is the same word shortcuts use ("mute", "volup", "brb", ...).
pub fn perform(app: &AppHandle, kind: &str, target: &str) -> Result<(), String> {
    let vm = app.state::<Vm>();
    let api = vm.api.clone();
    let need_api = || {
        api.clone()
            .ok_or_else(|| "Voicemeeter isn't running".to_string())
    };
    match kind {
        // One app's volume or mute in Windows, or the app in front's (appctl.rs).
        k if crate::appctl::KINDS.contains(&k) => crate::appctl::perform(app, k, target)?,
        "mute" if is_channel(target) => {
            let api = need_api()?;
            fades::toggle_mute(app, &api, target)?;
        }
        // Always muted, or always unmuted: for macros and keys that must not flip.
        "muteon" | "muteoff" if is_channel(target) => {
            fades::mute(app, &*need_api()?, target, kind == "muteon")?;
        }
        // Up or down by 2 dB, or by the step in "Strip[0]:5".
        "volup" | "voldown" => {
            let (ch, step) = channel_step(target).ok_or("Choose a channel")?;
            let step = step.unwrap_or(2.0).abs().clamp(0.1, 24.0);
            let step = if kind == "volup" { step } else { -step };
            fades::nudge(app, &*need_api()?, ch, step)?;
        }
        // One exact level, straight away or faded over some seconds.
        "level" => {
            let (ch, db, ms) = channel_level(target).ok_or("Choose a channel and a level")?;
            let api = need_api()?;
            match ms {
                Some(ms) if ms > 0 => fades::glide_over(app, &api, ch, db, ms)?,
                _ => fades::glide(app, &api, ch, db)?,
            }
        }
        // Hear one input on its own.
        "solo" if target.starts_with("Strip[") => {
            let api = need_api()?;
            let name = format!("{target}.Solo");
            let on = !api.get_bool(&name);
            api.set_float(&name, if on { 1.0 } else { 0.0 })?;
        }
        "routeon" | "routeoff" => {
            if !is_route(target) {
                return Err("Not a bus route".to_string());
            }
            let v = if kind == "routeon" { 1.0 } else { 0.0 };
            fades::set_float(app, &*need_api()?, target, v)?;
        }
        "route" => {
            // target looks like "Strip[0].B3": switch that input's A or B bus on or off.
            let api = need_api()?;
            if !is_route(target) {
                return Err("Not a bus route".to_string());
            }
            let on = api.get_bool(target);
            fades::set_float(app, &api, target, if on { 0.0 } else { 1.0 })?;
        }
        "routeswap" => {
            // target looks like "Strip[0].B2|Strip[3].B2": one press turns the first on and
            // the second off, the next press the other way round, for example which mic goes
            // to B2. Read from Voicemeeter, so changes made elsewhere are followed.
            let api = need_api()?;
            let (first, second) = swap_pair(target)?;
            let to_second = api.get_bool(first) && !api.get_bool(second);
            let (on, off) = if to_second {
                (second, first)
            } else {
                (first, second)
            };
            // Off first: never both on for a moment (no doubled mic or echo).
            fades::set_float(app, &api, off, 0.0)?;
            fades::set_float(app, &api, on, 1.0)?;
            log_info!("Command: route swap to {on}");
        }
        "partmute" => {
            // target looks like "Strip[0]:B1,B2,B3": mute that input on those outputs only,
            // or unmute it there if it's muted on any of them.
            let api = need_api()?;
            let (i, outs) =
                partmute::parse_target(target).ok_or("Choose an input and its outputs")?;
            partmute::toggle(app, &api, i, &outs)?;
        }
        "chatgame" | "chatchat" | "chatcentre" => {
            let (amount, relative) = match kind {
                "chatgame" => (-10, true),
                "chatchat" => (10, true),
                _ => (0, false),
            };
            crate::chat_balance::change(app, None, amount, relative, false)?;
        }
        "outbala" | "outbalb" | "outbalcentre" => {
            let (amount, relative) = match kind {
                "outbala" => (-10, true),
                "outbalb" => (10, true),
                _ => (0, false),
            };
            crate::output_balance::change(app, None, amount, relative)?;
        }
        // Glide between the two scenes chosen for the scene morph.
        "morph" => crate::morph::perform(app, target)?,
        "window" => crate::toggle_main(app),
        "output" if !target.is_empty() => outputs::switch_with_osd(app, target, "shortcut")?,
        "outputnext" => outputs::cycle(app)?,
        // Which channels the mixer shows; "" is all of them.
        "view" => crate::views::show(app, target)?,
        "brb" => {
            if let Err(e) = brb::toggle(app) {
                show_osd_text(app, "Stream mode", "Not set up", false, "mic");
                return Err(e);
            }
        }
        "brbon" | "brboff" => brb::set(app, kind == "brbon"),
        "scene" if !target.is_empty() => {
            // A scene renamed since this was set up is still found.
            let name = {
                let s = app.state::<Settings>().0.locked().clone();
                settings::renamed(&s, "scene", target, |n| {
                    crate::scene_path(n).is_ok_and(|p| p.exists())
                })
            };
            crate::load_scene_auto(app, &name, "a command")?;
        }
        "macro" if !target.is_empty() => {
            // One renamed since this was set up is still found.
            let s = app.state::<Settings>().0.locked().clone();
            let name = settings::renamed(&s, "macro", target, |n| {
                crate::macros::names(&s).iter().any(|m| m == n)
            });
            crate::macros::run(app, &name)?;
        }
        // OBS (obs.rs): a scene, or start and stop the stream, recording and replay buffer.
        "obsscene" | "obsstream" | "obsrecord" | "obsreplay" => {
            crate::obs::control_soon(app, kind, target)?;
        }
        "sound" if !target.is_empty() => {
            let s = app.state::<Settings>().0.locked().clone();
            let name = settings::renamed(&s, "sound", target, |n| {
                s["soundboard"]["sounds"]
                    .as_array()
                    .is_some_and(|l| l.iter().any(|x| x["name"] == n))
            });
            sounds::play(app, &name)?;
        }
        "soundstop" => sounds::stop_all(),
        "soundstopone" if !target.is_empty() => sounds::stop(target),
        "duck" => {
            let on = {
                let st = app.state::<Settings>();
                let mut s = st.0.locked();
                let on = !s["ducking"]["on"].as_bool().unwrap_or(false);
                if !s["ducking"].is_object() {
                    s["ducking"] = settings::defaults()["ducking"].clone();
                }
                s["ducking"]["on"] = json!(on);
                log_info!(
                    "Command: talk-over ducking {}",
                    if on { "on" } else { "off" }
                );
                crate::save_soon(app);
                let _ = app.emit("settings-changed", s.clone());
                on
            };
            show_osd_text(
                app,
                "Talk-over ducking",
                if on { "On" } else { "Off" },
                on,
                "mic",
            );
        }
        "record" => {
            let api = need_api()?;
            let rec = recorder::toggle_record(app, &api)?;
            let text = if rec { "Recording" } else { "Stopped" };
            show_osd_text(app, "Recorder", text, rec, "record");
        }
        // Save the last seconds of the stream output (instant replay).
        "replay" => {
            if !replay::status()["running"].as_bool().unwrap_or(false) {
                show_osd_text(app, "Instant replay", "Not on", false, "record");
                return Err("Instant replay isn't running (Settings → Instant replay)".into());
            }
            let app = app.clone();
            // Writing a minute of audio takes a moment: don't hold up the shortcut or chat.
            std::thread::spawn(move || {
                if let Err(e) = replay::save(&app) {
                    log_warn!("Instant replay: {e}");
                }
            });
        }
        // Music off stream, now, until OBS next starts or stops.
        // The show: "next", "prev", "stop" or a cue's name (showrunner.rs).
        "cue" => {
            crate::showrunner::go(app, target)?;
        }
        "livemix" => {
            crate::livemix::toggle(app)?;
        }
        "musicguard" => {
            watch::toggle_guard(app)?;
        }
        // A mic's clean-up and plugins off or back on ("Strip[0]"; "" = every mic).
        "micfx" => {
            crate::micfx::toggle(app, target)?;
        }
        // A mic's noise removal engine, NVIDIA or the CPU, swapped ("Strip[0]"; "" = every mic).
        "micengine" => {
            crate::micfx::switch_engine(app, target, "")?;
        }
        // Volume limit (ear protection) on one output or input, off or back on (soundfx.rs).
        "volumelimit" => {
            crate::soundfx::toggle_limit(app, target)?;
        }
        // Auto upmix on or off for one output ("Bus[0]"; "" = the one it's set for) (upmix.rs).
        "autoupmix" => {
            crate::upmix::toggle(app, target)?;
        }
        // One output's bus mode ("Bus[0]:UpMix41"), or back to Normal if it's in it already.
        "busmode" => {
            let api = need_api()?;
            crate::upmix::set_mode(app, &api, target)?;
        }
        // The EQ, its A/B memory, one of your EQ presets, Potato's voice effect, Macro Buttons
        // (sound.rs).
        "eq" => crate::sound::toggle_eq(app, &*need_api()?, target)?,
        "eqab" => crate::sound::toggle_ab(app, &*need_api()?, target)?,
        "eqpreset" => crate::sound::load_preset(app, &*need_api()?, target)?,
        "voicefx" => crate::sound::toggle_voice(app, &*need_api()?, target)?,
        "macrobutton" => crate::sound::macro_button(app, &need_api()?, target)?,
        // Discord's own mute and deafen (discord.rs).
        "discordmute" | "discorddeaf" => {
            let what = if kind == "discordmute" {
                "mute"
            } else {
                "deaf"
            };
            let on = crate::discord::set_voice(what, None).inspect_err(|_| {
                show_osd_text(app, "Discord", "Not connected", false, "chat");
            })?;
            let label = match (what, on) {
                ("mute", true) => "Muted",
                ("mute", false) => "Unmuted",
                (_, true) => "Deafened",
                _ => "Undeafened",
            };
            show_osd_text(app, "Discord", label, on, "chat");
        }
        // A saved VBAN command to another PC's Voicemeeter, by name.
        "vban" if !target.is_empty() => {
            let s = app.state::<Settings>().0.locked().clone();
            crate::vban::run_saved(&s, target)?;
            show_osd_own_text(app, "VBAN", target, true, "stream", false, true);
        }
        // The next or previous scene in the Scenes list, after the one loaded last.
        "scenenext" | "sceneprev" => {
            let names = crate::scene_list()?;
            if names.is_empty() {
                return Err("There are no scenes yet".into());
            }
            let at = names.iter().position(|n| *n == fades::last_scene());
            let n = names.len();
            let i = match (at, kind == "scenenext") {
                (Some(i), true) => (i + 1) % n,
                (Some(i), false) => (i + n - 1) % n,
                (None, true) => 0,
                (None, false) => n - 1,
            };
            crate::load_scene_auto(app, &names[i], "a command")?;
            show_osd_own_text(app, "Scene", &names[i], true, "scene", false, true);
        }
        // A theme by id, "" for the next one in the list, or "random" for a random one (from the
        // themes ticked for Theme on start if two or more are, never the one in use).
        "theme" => {
            let s = {
                let st = app.state::<Settings>();
                let mut s = st.0.locked();
                let now = settings::theme(&s);
                let all = all_themes(&s);
                let id = if target == "random" {
                    random_theme(&s, &now)
                } else if target.is_empty() {
                    let i = all
                        .iter()
                        .position(|(t, _)| *t == now)
                        .map_or(0, |i| (i + 1) % all.len());
                    all[i].0.clone()
                } else {
                    // A key or macro set to a theme retired since gets the one that took its place.
                    let target = if target.starts_with("my-") {
                        target.to_string()
                    } else {
                        settings::theme(&json!({ "theme": target }))
                    };
                    all.iter()
                        .find(|(t, _)| *t == target)
                        .map(|(t, _)| t.clone())
                        .ok_or_else(|| format!("Unknown theme {target:?}"))?
                };
                s["theme"] = json!(id);
                crate::save_soon(app);
                s.clone()
            };
            let _ = app.emit("settings-changed", s.clone());
            let now = settings::theme(&s);
            let name = all_themes(&s)
                .into_iter()
                .find(|(t, _)| *t == now)
                .map_or(String::new(), |(_, n)| n);
            if now.starts_with("my-") {
                show_osd_own_text(app, "Theme", &name, true, "settings", false, true);
            } else {
                show_osd_text(app, "Theme", &name, true, "settings");
            }
        }
        "restart" => {
            need_api()?.set_float("Command.Restart", 1.0)?;
            show_osd_text(app, "Audio engine", "Restarting", true, "settings");
        }
        // Fix my audio: Windows' sound back on Voicemeeter, then restart the audio engine.
        "fixaudio" => {
            if !crate::winout::connected(app) {
                show_osd_text(app, "Fix my audio", "Not connected", false, "settings");
            }
            crate::winout::fix_all(app)?;
            show_osd_text(app, "Fix my audio", "Done", true, "settings");
        }
        // Start the whole-stream loudness reading again.
        "loudreset" => crate::loudness::reset(),
        // The music player Windows shows in its media controls (media.rs).
        "mediatoggle" | "mediaplay" | "mediapause" | "medianext" | "mediaprev" => {
            crate::media::control(match kind {
                "mediaplay" => "play",
                "mediapause" => "pause",
                "medianext" => "next",
                "mediaprev" => "previous",
                _ => "toggle",
            })?;
        }
        // Fade out, mute and pause after some minutes, or stop waiting for that (sleeptimer.rs).
        "sleeptimer" => crate::sleeptimer::toggle(app, target)?,
        // Talk-over ducking: turn down by more or less ("+2", "-2"), 3 to 40 dB.
        "duckamount" => {
            let delta: f64 = target
                .parse()
                .map_err(|_| "Give a number of dB".to_string())?;
            let by = {
                let st = app.state::<Settings>();
                let mut s = st.0.locked();
                if !s["ducking"].is_object() {
                    s["ducking"] = settings::defaults()["ducking"].clone();
                }
                let by = (s["ducking"]["amount"].as_f64().unwrap_or(12.0) + delta)
                    .clamp(3.0, 40.0)
                    .round();
                s["ducking"]["amount"] = json!(by);
                crate::save_soon(app);
                let _ = app.emit("settings-changed", s.clone());
                by
            };
            show_osd_text(
                app,
                "Talk-over ducking",
                &format!("Down {by} dB"),
                true,
                "mic",
            );
        }
        _ => return Err(format!("Unknown action {kind:?}")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn random_theme_skips_the_current_one_and_keeps_to_the_ticked_ones() {
        for _ in 0..50 {
            assert_ne!(random_theme(&json!({}), "graphite"), "graphite");
            let two = json!({ "themePool": ["sakura", "clay", "halo"] });
            assert_eq!(random_theme(&two, "sakura"), "clay");
            // One ticked is too few: any theme but the current one.
            let one = json!({ "themePool": ["clay"] });
            assert_ne!(random_theme(&one, "clay"), "clay");
        }
    }

    #[test]
    fn channel_targets_with_numbers() {
        assert_eq!(channel_step("Bus[0]"), Some(("Bus[0]", None)));
        assert_eq!(channel_step("Strip[2]:5"), Some(("Strip[2]", Some(5.0))));
        assert_eq!(channel_step("Strip[2]:x"), None);
        assert_eq!(channel_step("Fx:5"), None);
        assert_eq!(
            channel_level("Strip[0]:-12.5"),
            Some(("Strip[0]", -12.5, None))
        );
        assert_eq!(
            channel_level("Bus[1]:-20:2.5"),
            Some(("Bus[1]", -20.0, Some(2500)))
        );
        for bad in ["Strip[0]", "Strip[0]:", "x:1", "Strip[0]:1:2:3", "Strip[0]:NaN"] {
            assert_eq!(channel_level(bad), None, "{bad}");
        }
    }

    #[test]
    fn route_swaps_need_two_different_routes() {
        assert_eq!(
            swap_pair("Strip[0].B2|Strip[3].B2"),
            Ok(("Strip[0].B2", "Strip[3].B2"))
        );
        assert!(swap_pair("Strip[2].A1|Strip[2].A2").is_ok());
        assert!(swap_pair("Strip[0].B2|Strip[0].B2").is_err());
        assert!(swap_pair("Strip[0].B2").is_err());
        assert!(swap_pair("Bus[0].B2|Strip[0].B2").is_err());
        assert!(swap_pair("Strip[0].Gain|Strip[1].B1").is_err());
    }
}
