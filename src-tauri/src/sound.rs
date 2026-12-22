//! Voicemeeter's own sound settings that used to need its window: the parametric EQ on outputs
//! (Banana and Potato) and on Potato's hardware inputs, Potato's voice effect, compressor, gate
//! and denoiser details, karaoke and the reverb and delay sends. Also Macro Buttons.
//!
//! The windows (15-eq.js, 16-voice.js) read and write whole groups of settings at once, so every
//! name goes through `param` first: only these settings, only in the ranges VB-Audio documents.

use crate::vm::Api;
use crate::{LockExt, Settings, Vm};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

/// EQ channels (8 for 7.1) and bands on each of them.
pub const EQ_CHANNELS: usize = 8;
pub const EQ_BANDS: usize = 6;

/// "name[3]" → 3, when it's below `max`.
fn index(s: &str, name: &str, max: usize) -> Option<usize> {
    s.strip_prefix(name)?
        .strip_prefix('[')?
        .strip_suffix(']')?
        .parse::<usize>()
        .ok()
        .filter(|i| *i < max)
}

/// The range of an EQ setting, from the part after "EQ.".
fn eq_range(tail: &str, bus: bool) -> Option<(f32, f32)> {
    let mut parts = tail.split('.');
    let first = parts.next()?;
    if first == "on" || first == "AB" {
        return parts.next().is_none().then_some((0.0, 1.0));
    }
    index(first, "channel", EQ_CHANNELS)?;
    let second = parts.next()?;
    let range = match second {
        "Trim" if bus => (-24.0, 24.0),
        "Delay" if bus => (0.0, 500.0),
        _ => {
            index(second, "cell", EQ_BANDS)?;
            match parts.next()? {
                "on" => (0.0, 1.0),
                "type" => (0.0, 6.0),
                "f" => (20.0, 20000.0),
                "gain" => (-12.0, 12.0),
                "q" => (1.0, 100.0),
                _ => return None,
            }
        }
    };
    parts.next().is_none().then_some(range)
}

/// Voicemeeter's system settings and patches that the Advanced window sets.
fn system_range(name: &str) -> Option<(f32, f32)> {
    let (group, tail) = name.split_once('.')?;
    if group == "Option" {
        return (index(tail, "LimTypeIn", 8).is_some() || index(tail, "LimTypeOut", 8).is_some())
            .then_some((0.0, 1.0));
    }
    // ASIO inputs per strip channel (0 = not patched), and which channels the extra ASIO
    // outputs use. No ASIO driver has more than 128.
    if index(tail, "asio", 10).is_some()
        || ["OutA2", "OutA3", "OutA4", "OutA5"]
            .iter()
            .any(|o| index(tail, o, 8).is_some())
    {
        return Some((0.0, 128.0));
    }
    if index(tail, "composite", 8).is_some() {
        return Some((0.0, 34.0));
    }
    (index(tail, "insert", 34).is_some() || matches!(tail, "PostFaderComposite" | "PostFxInsert"))
        .then_some((0.0, 1.0))
}

/// The range a setting may be written in, or None for anything these windows don't use.
pub fn param(name: &str) -> Option<(f32, f32)> {
    if let Some(fx) = name.strip_prefix("Fx.") {
        return matches!(fx, "Reverb.On" | "Reverb.AB" | "Delay.On" | "Delay.AB")
            .then_some((0.0, 1.0));
    }
    let (channel, tail) = name.split_once('.')?;
    if matches!(channel, "Option" | "Patch") {
        return system_range(name);
    }
    let bus = channel.starts_with("Bus");
    index(channel, if bus { "Bus" } else { "Strip" }, 8)?;
    if let Some(eq) = tail.strip_prefix("EQ.") {
        return eq_range(eq, bus);
    }
    if bus {
        return matches!(
            tail,
            "ReturnReverb" | "ReturnDelay" | "ReturnFx1" | "ReturnFx2"
        )
        .then_some((0.0, 10.0));
    }
    Some(match tail {
        "Karaoke" => (0.0, 4.0),
        // The position, colour and effect panels. A virtual input's 5.1 position goes from
        // -0.5 (front) to 0.5 (back); a hardware input's from 0 to 1.
        "Pan_x" | "Color_x" | "fx_x" => (-0.5, 0.5),
        "Pan_y" => (-0.5, 1.0),
        "Color_y" | "fx_y" => (0.0, 1.0),
        "Comp" | "Gate" | "Denoiser" => (0.0, 10.0),
        "Comp.GainIn" | "Comp.GainOut" => (-24.0, 24.0),
        "Comp.Ratio" => (1.0, 8.0),
        "Comp.Threshold" => (-40.0, -3.0),
        "Comp.Attack" => (0.0, 200.0),
        "Comp.Release" => (0.0, 5000.0),
        "Comp.Knee" | "Comp.MakeUp" => (0.0, 1.0),
        "Gate.Threshold" | "Gate.Damping" => (-60.0, -10.0),
        "Gate.BPSidechain" => (100.0, 4000.0),
        "Gate.Attack" => (0.0, 1000.0),
        "Gate.Hold" | "Gate.Release" => (0.0, 5000.0),
        "Denoiser.Threshold" => (0.0, 10.0),
        "Pitch.On" | "Denoiser.Bypass" => (0.0, 1.0),
        "Pitch.DryWet" => (-100.0, 100.0),
        "Pitch.PitchValue" | "Pitch.LoFormant" | "Pitch.MedFormant" | "Pitch.HiFormant" => {
            (-12.0, 12.0)
        }
        "Reverb" | "Delay" | "Fx1" | "Fx2" => (0.0, 10.0),
        "PostReverb" | "PostDelay" | "PostFx1" | "PostFx2" => (0.0, 1.0),
        _ => return None,
    })
}

/// Every EQ setting of a channel, in the order they're put back: the type before what it uses.
pub fn eq_names(key: &str) -> Vec<String> {
    let mut out = Vec::new();
    for c in 0..EQ_CHANNELS {
        for k in 0..EQ_BANDS {
            for p in ["type", "f", "gain", "q", "on"] {
                out.push(format!("{key}.EQ.channel[{c}].cell[{k}].{p}"));
            }
        }
        if key.starts_with("Bus") {
            out.push(format!("{key}.EQ.channel[{c}].Trim"));
            out.push(format!("{key}.EQ.channel[{c}].Delay"));
        }
    }
    out.push(format!("{key}.EQ.on"));
    out
}

/// Every voice and effects setting of a Potato channel. The compressor and gate knobs move the
/// settings under them, so they come first. Virtual inputs only have the effect sends.
pub fn effect_names(key: &str, hardware: bool) -> Vec<String> {
    let tails: &[&str] = if key.starts_with("Bus") {
        &["ReturnReverb", "ReturnDelay", "ReturnFx1", "ReturnFx2"]
    } else {
        &[
            "Reverb",
            "Delay",
            "Fx1",
            "Fx2",
            "PostReverb",
            "PostDelay",
            "PostFx1",
            "PostFx2",
            "Comp",
            "Gate",
            "Denoiser",
            "Comp.GainIn",
            "Comp.GainOut",
            "Comp.Ratio",
            "Comp.Threshold",
            "Comp.Attack",
            "Comp.Release",
            "Comp.Knee",
            "Comp.MakeUp",
            "Gate.Threshold",
            "Gate.Damping",
            "Gate.BPSidechain",
            "Gate.Attack",
            "Gate.Hold",
            "Gate.Release",
            "Denoiser.Threshold",
            "Denoiser.Bypass",
            "Pitch.PitchValue",
            "Pitch.LoFormant",
            "Pitch.MedFormant",
            "Pitch.HiFormant",
            "Pitch.DryWet",
            "Pitch.On",
        ]
    };
    let n = if hardware || key.starts_with("Bus") { tails.len() } else { 8 };
    tails[..n].iter().map(|t| format!("{key}.{t}")).collect()
}

/// One script line for a setting, kept inside its range.
fn line(name: &str, value: f32) -> Result<String, String> {
    let (lo, hi) = param(name).ok_or_else(|| format!("{name} can't be set here"))?;
    if !value.is_finite() {
        return Err(format!("{name} needs a number"));
    }
    Ok(format!("{name} = {:.3};", value.clamp(lo, hi)))
}

/// Set many settings together, so a whole EQ curve arrives as one change.
pub fn set_many(api: &Api, values: &[(String, f32)]) -> Result<(), String> {
    if values.len() > 600 {
        return Err("Too many settings at once".into());
    }
    let lines: Vec<String> = values
        .iter()
        .map(|(n, v)| line(n, *v))
        .collect::<Result<_, _>>()?;
    // Voicemeeter takes a script of up to 48 kB; 120 lines stay far below that.
    lines.chunks(120).try_for_each(|c| api.script(c))
}

/* ---------------- shortcuts, Stream Deck, MIDI, Twitch ---------------- */

/// The channel's own name for the overlay ("Headphones"), or its place if it has none.
fn channel_name(app: &AppHandle, target: &str) -> String {
    let snap = app.state::<Vm>().last.locked().clone();
    let (list, kind) = if target.starts_with("Bus") {
        ("buses", "Bus")
    } else {
        ("strips", "Strip")
    };
    index(target, kind, 8)
        .and_then(|i| snap[list][i]["label"].as_str().map(str::to_string))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| target.to_string())
}

fn osd(app: &AppHandle, target: &str, text: &str, on: bool, own: bool) {
    let icon = if target.starts_with("Bus") {
        "speaker"
    } else {
        "mic"
    };
    crate::show_osd_own_text(app, &channel_name(app, target), text, on, icon, true, own);
}

/// Flip a 0/1 setting. Voicemeeter not knowing it means this edition doesn't have it.
fn flip(api: &Api, name: &str) -> Result<bool, String> {
    let now = api
        .get_float(name)
        .ok_or("This Voicemeeter doesn't have that")?;
    let on = now == 0.0;
    api.set_float(name, if on { 1.0 } else { 0.0 })?;
    Ok(on)
}

/// Is this a channel, "Bus[0]" or "Strip[2]"?
fn channel(target: &str) -> Result<&str, String> {
    if index(target, "Bus", 8)
        .or(index(target, "Strip", 8))
        .is_some()
    {
        Ok(target)
    } else {
        Err("Choose a channel".into())
    }
}

/// The EQ on or off.
pub fn toggle_eq(app: &AppHandle, api: &Api, target: &str) -> Result<(), String> {
    let on = flip(api, &format!("{}.EQ.on", channel(target)?))?;
    osd(app, target, if on { "EQ on" } else { "EQ off" }, on, false);
    log_info!("Command: {target} EQ {}", if on { "on" } else { "off" });
    Ok(())
}

/// The other one of the EQ's two memories, A and B.
pub fn toggle_ab(app: &AppHandle, api: &Api, target: &str) -> Result<(), String> {
    let b = flip(api, &format!("{}.EQ.AB", channel(target)?))?;
    osd(app, target, if b { "EQ B" } else { "EQ A" }, true, false);
    Ok(())
}

/// Potato's voice effect on or off.
pub fn toggle_voice(app: &AppHandle, api: &Api, target: &str) -> Result<(), String> {
    let on = flip(api, &format!("{}.Pitch.On", channel(target)?))?;
    osd(
        app,
        target,
        if on {
            "Voice effect on"
        } else {
            "Voice effect off"
        },
        on,
        false,
    );
    Ok(())
}

/// A saved EQ preset as settings for one channel: the same six bands on all eight speakers.
pub fn preset_values(target: &str, preset: &Value) -> Result<Vec<(String, f32)>, String> {
    let bands = preset["bands"]
        .as_array()
        .filter(|b| b.len() == EQ_BANDS)
        .ok_or("That EQ preset is damaged")?;
    let mut out = Vec::new();
    for c in 0..EQ_CHANNELS {
        for (k, b) in bands.iter().enumerate() {
            let p = format!("{target}.EQ.channel[{c}].cell[{k}]");
            let n = |key: &str, or: f64| b[key].as_f64().unwrap_or(or) as f32;
            let on = b["on"].as_bool().unwrap_or(true);
            out.push((format!("{p}.type"), n("type", 0.0)));
            out.push((format!("{p}.f"), n("f", 1000.0)));
            out.push((format!("{p}.gain"), n("gain", 0.0)));
            out.push((format!("{p}.q"), n("q", 1.0)));
            out.push((format!("{p}.on"), if on { 1.0 } else { 0.0 }));
        }
        if target.starts_with("Bus") {
            if let Some(t) = preset["trim"].as_f64() {
                out.push((format!("{target}.EQ.channel[{c}].Trim"), t as f32));
            }
        }
    }
    out.push((format!("{target}.EQ.on"), 1.0));
    Ok(out)
}

/// "Bus[0]:My headphones": put one of your EQ presets on a channel and switch its EQ on.
pub fn load_preset(app: &AppHandle, api: &Api, target: &str) -> Result<(), String> {
    let (target, name) = target
        .split_once(':')
        .ok_or("Choose a channel and an EQ preset")?;
    channel(target)?;
    let s = app.state::<Settings>().0.locked().clone();
    let find = |n: &str| {
        s["eqPresets"]
            .as_array()
            .and_then(|l| l.iter().find(|p| p["name"].as_str() == Some(n)))
            .cloned()
    };
    // One renamed since this was set up is still found.
    let name = &crate::settings::renamed(&s, "eqpreset", name, |n| find(n).is_some());
    let preset = find(name)
        .ok_or_else(|| format!("There's no EQ preset “{name}”"))?;
    set_many(api, &preset_values(target, &preset)?)?;
    osd(app, target, name, true, true);
    log_info!("Command: EQ preset {name:?} on {target}");
    Ok(())
}

/// "12" presses Macro Button 12 and lets go; "12:toggle" switches it on or off.
fn parse_macro(target: &str) -> Option<(i32, bool)> {
    let (n, how) = target.split_once(':').unwrap_or((target, ""));
    let n = n
        .trim()
        .parse::<i32>()
        .ok()
        .filter(|n| (0..80).contains(n))?;
    match how {
        "" => Some((n, false)),
        "toggle" => Some((n, true)),
        _ => None,
    }
}

pub fn macro_button(
    app: &AppHandle,
    api: &std::sync::Arc<Api>,
    target: &str,
) -> Result<(), String> {
    let (n, toggle) = parse_macro(target).ok_or("Choose a Macro Button from 0 to 79")?;
    let now = api
        .macro_get(n)
        .ok_or("Macro Buttons isn't running. Start it from Voicemeeter's menu")?;
    if toggle {
        let on = !now;
        api.macro_set(n, on)?;
        crate::show_osd_text(
            app,
            "Macro Button",
            if on { "On" } else { "Off" },
            on,
            "settings",
        );
        return Ok(());
    }
    api.macro_set(n, true)?;
    let api = api.clone();
    // Long enough for Macro Buttons to see it go down, off the caller's thread.
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(120));
        if let Err(e) = api.macro_set(n, false) {
            log_warn!("Letting go of Macro Button {n} failed: {e}");
        }
    });
    Ok(())
}

/// EQ and voice effect state, and the names of your EQ presets, for the Stream Deck.
pub fn api_state(app: &AppHandle) -> Value {
    let vm = app.state::<Vm>();
    let snap = vm.last.locked().clone();
    let edition = snap["edition"].as_i64().unwrap_or(0);
    let (mut eq, mut ab, mut voice) = (json!({}), json!({}), json!({}));
    if let (Some(api), true) = (vm.api.as_ref(), edition >= 2 && snap["connected"] == true) {
        let mut read = |key: String, eq_too: bool, voice_too: bool| {
            if eq_too {
                if let Some(v) = api.get_float(&format!("{key}.EQ.on")) {
                    eq[&key] = json!(v != 0.0);
                }
                if let Some(v) = api.get_float(&format!("{key}.EQ.AB")) {
                    ab[&key] = json!(if v != 0.0 { "B" } else { "A" });
                }
            }
            if voice_too {
                if let Some(v) = api.get_float(&format!("{key}.Pitch.On")) {
                    voice[&key] = json!(v != 0.0);
                }
            }
        };
        for i in 0..snap["buses"].as_array().map_or(0, Vec::len) {
            read(format!("Bus[{i}]"), true, false);
        }
        if edition == 3 {
            for i in 0..crate::vm::Layout::for_edition(3).hw_strips {
                read(format!("Strip[{i}]"), true, true);
            }
        }
    }
    let presets: Vec<Value> = app.state::<Settings>().0.locked()["eqPresets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|p| p["name"].as_str().map(|n| json!(n)))
        .collect();
    json!({ "eq": eq, "ab": ab, "voice": voice, "presets": presets })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_settings_can_be_set() {
        assert_eq!(
            param("Bus[7].EQ.channel[7].cell[5].gain"),
            Some((-12.0, 12.0))
        );
        assert_eq!(
            param("Strip[0].EQ.channel[0].cell[0].f"),
            Some((20.0, 20000.0))
        );
        assert_eq!(param("Bus[0].EQ.channel[1].Delay"), Some((0.0, 500.0)));
        assert_eq!(param("Bus[1].EQ.AB"), Some((0.0, 1.0)));
        assert_eq!(param("Strip[2].Pitch.LoFormant"), Some((-12.0, 12.0)));
        assert_eq!(param("Fx.Delay.AB"), Some((0.0, 1.0)));
        assert_eq!(param("Strip[5].Pan_y"), Some((-0.5, 1.0)));
        assert_eq!(param("Option.LimTypeOut[4]"), Some((0.0, 1.0)));
        assert_eq!(param("Patch.asio[9]"), Some((0.0, 128.0)));
        assert_eq!(param("Patch.OutA3[7]"), Some((0.0, 128.0)));
        assert_eq!(param("Patch.insert[0]"), Some((0.0, 1.0)));
        assert_eq!(param("Patch.PostFxInsert"), Some((0.0, 1.0)));
        for bad in [
            "Option.sr",
            "Option.LimTypeIn[8]",
            "Patch.asio[10]",
            "Patch.OutA1[0]",
            "Patch.insert[0].x",
            "Bus[0].Pan_x",
            "Bus[8].EQ.on",
            "Bus[0].EQ.channel[8].cell[0].f",
            "Bus[0].EQ.channel[0].cell[6].f",
            "Bus[0].EQ.channel[0].cell[0].f.x",
            "Bus[0].EQ.on.x",
            "Strip[0].EQ.channel[0].Trim",
            "Strip[0].Gain",
            "Bus[0].Comp",
            "Command.Shutdown",
            "Strip[0].Comp = 1; Command.Shutdown",
            "Fx.Reverb",
        ] {
            assert_eq!(param(bad), None, "{bad}");
        }
    }

    #[test]
    fn values_stay_in_range() {
        assert_eq!(line("Bus[0].EQ.on", 9.0).unwrap(), "Bus[0].EQ.on = 1.000;");
        assert_eq!(
            line("Bus[0].EQ.channel[0].cell[0].gain", -99.0).unwrap(),
            "Bus[0].EQ.channel[0].cell[0].gain = -12.000;"
        );
        assert!(line("Bus[0].EQ.on", f32::NAN).is_err());
        assert!(line("Command.Shutdown", 1.0).is_err());
    }

    #[test]
    fn a_preset_goes_on_every_speaker() {
        let band = json!({ "on": true, "type": 5, "f": 105, "gain": 4.5, "q": 1 });
        let preset = json!({ "name": "x", "trim": -4.5, "bands": vec![band; EQ_BANDS] });
        let bus = preset_values("Bus[0]", &preset).unwrap();
        assert_eq!(bus.len(), EQ_CHANNELS * (EQ_BANDS * 5 + 1) + 1);
        assert!(bus.iter().all(|(n, _)| param(n).is_some()));
        // Voicemeeter's input EQ has no trim.
        let strip = preset_values("Strip[1]", &preset).unwrap();
        assert!(strip.iter().all(|(n, _)| param(n).is_some()));
        assert_eq!(strip.len(), EQ_CHANNELS * EQ_BANDS * 5 + 1);
        assert!(preset_values("Bus[0]", &json!({ "bands": [] })).is_err());
    }

    #[test]
    fn macro_button_targets() {
        assert_eq!(parse_macro("12"), Some((12, false)));
        assert_eq!(parse_macro("0:toggle"), Some((0, true)));
        for bad in ["", "80", "-1", "3:hold", "x"] {
            assert_eq!(parse_macro(bad), None, "{bad}");
        }
    }
}
