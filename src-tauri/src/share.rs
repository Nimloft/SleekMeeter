//! Two kinds of file: a full backup (settings, scenes and sounds) and a share, which holds only
//! the scenes, macros and EQ presets you pick, for a friend.
//!
//! A share never overwrites anything on the other PC: what has a name that's taken gets a number.
//! It leaves out what's yours alone (network addresses in Voicemeeter's setup, plugin paths), and
//! a scene's devices are matched to the friend's own before it's saved.

use crate::LockExt;

use crate::{files, migration, settings, Settings, Vm};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

const BACKUP: &str = "sleekmeeter-backup";
const SHARE: &str = "sleekmeeter-share";
const MB: u64 = 1024 * 1024;
/// All sounds in one backup. More than this and the largest are left out, and you're told.
const MAX_BACKUP_SOUNDS: u64 = 400 * MB;
const MAX_BACKUP: u64 = 700 * MB;
const MAX_SHARE: u64 = 64 * MB;
const MAX_SHARED_SOUND: u64 = 16 * MB;
/// Stands for the sounds folder in a backup, which is somewhere else on another PC.
const SOUNDS_MARK: &str = "{sounds}";

fn sounds_dir() -> PathBuf {
    settings::app_dir().join("sounds")
}

/// One part of a path that's safe to create in our own folders.
fn safe_name(n: &str) -> bool {
    let stem = n.split('.').next().unwrap_or("").to_uppercase();
    !n.is_empty()
        && n.chars().count() < 200
        && !n.starts_with('.')
        && !n.ends_with(['.', ' '])
        && !n
            .chars()
            .any(|c| c.is_control() || "\\/:*?\"<>|".contains(c))
        && !["CON", "PRN", "AUX", "NUL"].contains(&stem.as_str())
        && !((stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.chars().count() == 4
            && stem.ends_with(|c: char| c.is_ascii_digit() || "¹²³".contains(c)))
}

fn sound_file(n: &str) -> bool {
    let n = n.to_lowercase();
    [".wav", ".mp3", ".ogg", ".flac"]
        .iter()
        .any(|e| n.ends_with(e))
}

/// "scenes/Gaming.levels.json", "sounds/boo.wav", "sounds/Cheers/yay.mp3".
fn safe_path(p: &str) -> bool {
    let parts: Vec<&str> = p.split('/').collect();
    parts.iter().all(|n| safe_name(n))
        && match parts[0] {
            "scenes" => parts.len() == 2 && (p.ends_with(".xml") || p.ends_with(".json")),
            "sounds" => (parts.len() == 2 || parts.len() == 3) && sound_file(p),
            _ => false,
        }
}

fn read_json(path: &str, limit: u64) -> Result<Value, String> {
    let size = std::fs::metadata(path)
        .map_err(|e| format!("Couldn't read that file: {e}"))?
        .len();
    if size > limit {
        return Err("That file is too big".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Couldn't read that file: {e}"))?;
    serde_json::from_slice(&bytes).map_err(|_| "That file isn't one of Sleekmeeter's".into())
}

/* ---------------- backups ---------------- */

/// Every sound under our own folder: ("sounds/pack/a.wav", where it is, size), smallest first.
fn own_sounds() -> Vec<(String, PathBuf, u64)> {
    let mut out = Vec::new();
    let mut look = |dir: &Path, prefix: String| -> Vec<PathBuf> {
        let mut folders = Vec::new();
        for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
            let name = format!("{prefix}/{}", e.file_name().to_string_lossy());
            let Ok(meta) = e.metadata() else { continue };
            if meta.is_dir() {
                folders.push(e.path());
            } else if safe_path(&name) {
                out.push((name, e.path(), meta.len()));
            }
        }
        folders
    };
    for folder in look(&sounds_dir(), "sounds".into()) {
        let name = folder
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        look(&folder, format!("sounds/{name}"));
    }
    out.sort_by_key(|(_, _, size)| *size);
    out
}

/// Swap one folder for another at the start of every sound's paths.
fn move_sounds(s: &mut Value, from: &str, to: &str) {
    for sound in s["soundboard"]["sounds"]
        .as_array_mut()
        .into_iter()
        .flatten()
    {
        for k in ["path", "folder"] {
            let Some(p) = sound[k].as_str() else { continue };
            let head = p.get(..from.len()).unwrap_or("");
            if head.eq_ignore_ascii_case(from) {
                sound[k] = json!(format!("{to}{}", &p[from.len()..]));
            }
        }
    }
}

/// Write a backup of `value` (settings already without secrets) with the scenes and sounds.
pub fn write_backup(path: &str, mut value: Value) -> Result<Value, String> {
    let mut list = Vec::new();
    let mut scenes = 0;
    for e in std::fs::read_dir(crate::scenes_dir()?)
        .map_err(|e| e.to_string())?
        .flatten()
    {
        let name = format!("scenes/{}", e.file_name().to_string_lossy());
        if !safe_path(&name) || !e.path().is_file() {
            continue;
        }
        let bytes = std::fs::read(e.path()).map_err(|x| format!("Couldn't read {name}: {x}"))?;
        scenes += usize::from(name.ends_with(".xml"));
        list.push(json!({ "path": name, "data": STANDARD.encode(bytes) }));
    }
    let (mut sounds, mut left_out, mut total) = (0, 0, 0);
    for (name, file, size) in own_sounds() {
        if total + size > MAX_BACKUP_SOUNDS {
            left_out += 1;
            continue;
        }
        let bytes = std::fs::read(&file).map_err(|x| format!("Couldn't read {name}: {x}"))?;
        total += size;
        sounds += 1;
        list.push(json!({ "path": name, "data": STANDARD.encode(bytes) }));
    }
    move_sounds(&mut value, &sounds_dir().to_string_lossy(), SOUNDS_MARK);
    let all = json!({ "format": BACKUP, "version": 1, "settings": value, "files": list });
    let text = serde_json::to_vec(&all).map_err(|e| e.to_string())?;
    settings::write_atomic(Path::new(path), &text)
        .map_err(|e| format!("Couldn't save the backup: {e}"))?;
    Ok(json!({ "path": path, "scenes": scenes, "sounds": sounds, "leftOut": left_out }))
}

/// Read a backup: its settings and its files, checked but not written yet. Files saved before
/// 0.25 are the settings alone.
#[allow(clippy::type_complexity)]
pub fn read_backup(path: &str) -> Result<(Map<String, Value>, Vec<(String, Vec<u8>)>), String> {
    let mut all = read_json(path, MAX_BACKUP)?;
    if all["format"].is_null() {
        let Value::Object(m) = all else {
            return Err("That file isn't a Sleekmeeter backup".into());
        };
        return Ok((m, Vec::new()));
    }
    if all["format"] == SHARE {
        return Err(
            "That file holds shared scenes or macros. Open it with “Import…” in Scenes".into(),
        );
    }
    if all["format"] != BACKUP {
        return Err("That file isn't a Sleekmeeter backup".into());
    }
    if all["version"] != 1 {
        return Err("That backup was made by a newer Sleekmeeter".into());
    }
    let mut out = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for f in all["files"].as_array().into_iter().flatten() {
        let name = f["path"].as_str().unwrap_or("");
        if !safe_path(name) || !seen.insert(name.to_lowercase()) {
            return Err(format!("The backup holds a file it shouldn't: {name}"));
        }
        let bytes = STANDARD
            .decode(f["data"].as_str().unwrap_or(""))
            .map_err(|_| "The backup is damaged")?;
        out.push((name.to_string(), bytes));
    }
    move_sounds(
        &mut all["settings"],
        SOUNDS_MARK,
        &sounds_dir().to_string_lossy(),
    );
    match all["settings"].take() {
        Value::Object(m) => Ok((m, out)),
        _ => Err("The backup is damaged".into()),
    }
}

/// Put a backup's scenes and sounds in place. What they replace is kept in migration-backups.
pub fn restore_files(list: &[(String, Vec<u8>)]) -> Result<(), String> {
    let root = settings::app_dir();
    let changed: Vec<(String, Vec<u8>)> = list
        .iter()
        .filter(|(n, b)| std::fs::read(root.join(n)).map_or(true, |old| old != *b))
        .cloned()
        .collect();
    // A scene that had a side file the backup hasn't would keep the old levels: take it out.
    let mut gone = Vec::new();
    for (n, _) in list.iter().filter(|(n, _)| n.ends_with(".xml")) {
        for side in ["partial.json", "levels.json", "micfx.json"] {
            let name = Path::new(n).with_extension(side);
            let name = name.to_string_lossy().replace('\\', "/");
            if root.join(&name).exists() && !list.iter().any(|(x, _)| x.eq_ignore_ascii_case(&name))
            {
                gone.push(name);
            }
        }
    }
    if changed.is_empty() && gone.is_empty() {
        return Ok(());
    }
    migration::transaction_deleting(&root, &changed, &gone).map(|_| ())
}

/* ---------------- sharing ---------------- */

/// Voicemeeter's setup as text. It's UTF-8, but a name from an old driver may not be.
fn xml_text(bytes: &[u8]) -> (String, bool) {
    match std::str::from_utf8(bytes) {
        Ok(t) => (t.to_string(), true),
        Err(_) => (bytes.iter().map(|b| *b as char).collect(), false),
    }
}

fn xml_bytes(text: &str, utf8: bool) -> Vec<u8> {
    if utf8 {
        text.as_bytes().to_vec()
    } else {
        text.chars()
            .map(|c| u8::try_from(c as u32).unwrap_or(b'?'))
            .collect()
    }
}

fn unescape(s: &str) -> String {
    s.replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

/// Where the value of `attr` is in one tag, between its quotes.
fn attr(tag: &str, name: &str) -> Option<(usize, usize)> {
    let mut from = 0;
    while let Some(i) = tag[from..].find(name) {
        let at = from + i;
        let end = at + name.len();
        let quote = tag[end..].strip_prefix('=').and_then(|r| r.chars().next());
        if tag[..at].ends_with(char::is_whitespace) {
            if let Some(q @ ('"' | '\'')) = quote {
                let start = end + 2;
                return tag[start..].find(q).map(|n| (start, start + n));
            }
        }
        from = end;
    }
    None
}

/// Go over every tag of these names and give back the text with what `f` makes of each.
fn map_tags(xml: &str, names: &[&str], mut f: impl FnMut(&str, String) -> String) -> String {
    let mut out = String::with_capacity(xml.len());
    let mut rest = xml;
    while let Some(at) = rest.find('<') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        let Some(end) = rest.find('>') else { break };
        let tag = &rest[..=end];
        let name = tag[1..]
            .split(|c: char| c.is_whitespace() || c == '>' || c == '/')
            .next()
            .unwrap_or("");
        match names.iter().find(|n| **n == name) {
            Some(n) => out.push_str(&f(n, tag.to_string())),
            None => out.push_str(tag),
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

const DEVICES: [&str; 2] = ["InputDev", "OutputDev"];

/// The devices a setup uses: ("in" or "out", channel index, name).
fn xml_devices(xml: &str) -> Vec<(&'static str, usize, String)> {
    let mut out = Vec::new();
    map_tags(xml, &DEVICES, |kind, tag| {
        let get = |a: &str| attr(&tag, a).map(|(s, e)| unescape(&tag[s..e]));
        let index = get("index").and_then(|i| i.parse::<usize>().ok());
        if let (Some(name), Some(i @ 1..=8)) = (get("name"), index) {
            if !name.is_empty() && name != "-" {
                out.push((if kind == "InputDev" { "in" } else { "out" }, i - 1, name));
            }
        }
        tag
    });
    out
}

/// Take a device out of the setup: Voicemeeter writes an empty one as name="-" with no type.
fn without_device(tag: &str) -> String {
    let mut tag = tag.to_string();
    if let Some((s, e)) = attr(&tag, "name") {
        tag.replace_range(s..e, "-");
    }
    if let Some((s, e)) = attr(&tag, "type") {
        // From the space before it to its closing quote.
        let start = tag[..s].rfind("type").map_or(s, |i| i - 1);
        tag.replace_range(start..=e, "");
    }
    tag
}

/// Your network's addresses and passwords stay with you, and nothing sends on arrival.
fn without_network(xml: &str) -> String {
    const VBAN: [&str; 8] = [
        "VBAN",
        "VBANStreamIn",
        "VBANStreamOut",
        "VBANDataIn",
        "VBANDataOut",
        "VBANCommandIn",
        "VBANFrameOut",
        "VBANFrameIn",
    ];
    map_tags(xml, &VBAN, |_, mut tag| {
        for (a, v) in [("ip", ""), ("pw", ""), ("username", ""), ("status", "0")] {
            if let Some((s, e)) = attr(&tag, a) {
                tag.replace_range(s..e, v);
            }
        }
        tag
    })
}

fn names_of(list: &Value) -> Vec<String> {
    list.as_array()
        .into_iter()
        .flatten()
        .filter_map(|x| x["name"].as_str().map(str::to_string))
        .collect()
}

fn add(list: &mut Vec<String>, name: &str) {
    if !name.is_empty() && !list.iter().any(|n| n == name) {
        list.push(name.to_string());
    }
}

/// What a macro needs from the rest of your setup.
fn needs(m: &Value, scenes: &mut Vec<String>, sounds: &mut Vec<String>, presets: &mut Vec<String>) {
    for s in m["steps"].as_array().into_iter().flatten() {
        let t = s["target"].as_str().unwrap_or("");
        match s["action"].as_str().unwrap_or("") {
            "scene" => add(scenes, t),
            "if" => add(
                scenes,
                t.trim_start_matches('!')
                    .strip_prefix("scene:")
                    .unwrap_or(""),
            ),
            "sound" | "soundstopone" => add(sounds, t),
            "eqpreset" => add(presets, t.split_once(':').map_or("", |(_, p)| p)),
            _ => {}
        }
    }
}

/// Save the picked scenes, macros and EQ presets, and what the macros use, to one file.
pub fn export(app: &AppHandle, picked: &Value) -> Result<Option<Value>, String> {
    let list = |k: &str| -> Vec<String> {
        picked[k]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_string))
            .collect()
    };
    let (mut scenes, macros, mut presets) = (list("scenes"), list("macros"), list("eqPresets"));
    let s = app.state::<Settings>().0.locked().clone();
    let mut sounds = Vec::new();
    let mine: Vec<Value> = s["macros"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| macros.iter().any(|n| m["name"] == *n))
        .cloned()
        .collect();
    for m in &mine {
        needs(m, &mut scenes, &mut sounds, &mut presets);
    }
    let mut out_scenes = Vec::new();
    for name in &scenes {
        let path = crate::scene_path(name)?;
        let Ok(bytes) = std::fs::read(&path) else {
            continue; // a step for a scene that's gone
        };
        let side = |ext: &str| -> Value {
            let v = std::fs::read(path.with_extension(ext))
                .ok()
                .and_then(|b| serde_json::from_slice::<Value>(&b).ok());
            let mut v = v.unwrap_or(Value::Null);
            migration::plugins(&mut v, &[], &mut Vec::new());
            v
        };
        let (text, utf8) = xml_text(&bytes);
        let text = without_network(&text);
        let (mut partial, mut mics) = (side("partial.json"), side("micfx.json"));
        if !crate::sceneapps::leave_out(&mut partial, &mut mics) {
            if list("scenes").contains(name) {
                return Err(format!("“{name}” only has app volumes, which can't be shared"));
            }
            continue;
        }
        out_scenes.push(
            json!({ "name": name, "xml": STANDARD.encode(xml_bytes(&text, utf8)),
            "partial": partial, "levels": side("levels.json"), "micfx": mics }),
        );
    }
    let mut out_sounds = Vec::new();
    let mut left_out = Vec::new();
    for sound in s["soundboard"]["sounds"].as_array().into_iter().flatten() {
        let name = sound["name"].as_str().unwrap_or("");
        if !sounds.iter().any(|n| n == name) {
            continue;
        }
        let path = Path::new(sound["path"].as_str().unwrap_or(""));
        let file = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let fits =
            std::fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() <= MAX_SHARED_SOUND);
        if !fits || !safe_name(&file) || !sound_file(&file) {
            left_out.push(name.to_string());
            continue;
        }
        let bytes = std::fs::read(path).map_err(|e| format!("Couldn't read {file}: {e}"))?;
        let mut out = json!({ "name": name, "file": file, "volume": sound["volume"],
            "data": STANDARD.encode(bytes) });
        crate::sounds::copy_shape(sound, &mut out);
        out_sounds.push(out);
    }
    let out_presets: Vec<Value> = s["eqPresets"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|p| presets.iter().any(|n| p["name"] == *n))
        .cloned()
        .collect();
    if out_scenes.is_empty() && mine.is_empty() && out_presets.is_empty() {
        return Err("Pick at least one scene, macro or EQ preset".into());
    }
    let first = [
        &names_of(&json!(out_scenes)),
        &names_of(&json!(mine)),
        &presets,
    ]
    .iter()
    .find_map(|l| l.first().cloned())
    .unwrap_or_default();
    let counts = json!({ "scenes": out_scenes.len(), "macros": mine.len(),
        "eqPresets": out_presets.len(), "sounds": out_sounds.len(), "leftOut": left_out });
    let all = json!({
        "format": SHARE, "version": 1,
        "edition": app.state::<Vm>().last.locked()["edition"],
        "scenes": out_scenes, "macros": mine, "eqPresets": out_presets, "sounds": out_sounds,
    });
    let text = serde_json::to_vec(&all).map_err(|e| e.to_string())?;
    if text.len() as u64 > MAX_SHARE {
        return Err("That's more than 64 MB. Share fewer sounds at once".into());
    }
    let clean: String = first
        .chars()
        .filter(|c| safe_name(&c.to_string()) || *c == ' ')
        .collect();
    let Some(path) = files::share_dialog(true, &format!("{}.sleekshare", clean.trim())) else {
        return Ok(None);
    };
    std::fs::write(&path, text).map_err(|e| format!("Couldn't save the file: {e}"))?;
    log_info!("Shared scenes and macros to {path}");
    Ok(Some(counts))
}

static PENDING: Mutex<Option<Value>> = Mutex::new(None);

/// Check a share before anything of it is used.
fn validate(v: &Value) -> Result<(), String> {
    if v["format"] == BACKUP {
        return Err("That file is a backup. Restore it in Settings → System & backup → Backups".into());
    }
    if v["format"] != SHARE {
        return Err("That file isn't one of Sleekmeeter's".into());
    }
    if v["version"] != 1 {
        return Err("That file was made by a newer Sleekmeeter".into());
    }
    let bad = |what: &str| Err(format!("The file is damaged ({what})"));
    for (key, max) in [
        ("scenes", 100),
        ("macros", 100),
        ("eqPresets", 100),
        ("sounds", 100),
    ] {
        let Some(list) = v[key].as_array().filter(|l| l.len() <= max) else {
            return bad(key);
        };
        for x in list {
            let name = x["name"].as_str().unwrap_or("").trim();
            if name.is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) {
                return bad(key);
            }
        }
    }
    for s in v["scenes"].as_array().into_iter().flatten() {
        if !s["xml"]
            .as_str()
            .is_some_and(|d| STANDARD.decode(d).is_ok())
        {
            return bad("scenes");
        }
        if ["partial", "levels", "micfx"]
            .iter()
            .any(|k| !s[*k].is_null() && !s[*k].is_object())
        {
            return bad("scenes");
        }
    }
    for m in v["macros"].as_array().into_iter().flatten() {
        let ok = m["steps"].as_array().is_some_and(|l| {
            l.iter().all(|s| {
                s["action"].is_string() && (s["target"].is_null() || s["target"].is_string())
            })
        });
        if !ok {
            return bad("macros");
        }
    }
    for p in v["eqPresets"].as_array().into_iter().flatten() {
        if !p["bands"].as_array().is_some_and(|b| b.len() <= 6) {
            return bad("eqPresets");
        }
    }
    for s in v["sounds"].as_array().into_iter().flatten() {
        let file = s["file"].as_str().unwrap_or("");
        if !safe_name(file)
            || !sound_file(file)
            || !s["data"]
                .as_str()
                .is_some_and(|d| STANDARD.decode(d).is_ok())
        {
            return bad("sounds");
        }
    }
    Ok(())
}

/// The friend's device most like this one: the same, or the same thing under another driver's
/// name ("Speakers (Realtek" / "Speakers (Realtek USB Audio)"), or "".
fn closest(name: &str, local: &[String]) -> String {
    local
        .iter()
        .find(|l| l.as_str() == name)
        .or_else(|| local.iter().find(|l| crate::devwatch::same_device(name, l)))
        .cloned()
        .unwrap_or_default()
}

type Devices = Vec<(String, String)>;
fn local_devices(app: &AppHandle) -> (Devices, Devices) {
    let vm = app.state::<Vm>();
    let all = vm.api.as_ref().map(|a| a.devices()).unwrap_or(Value::Null);
    let list = |k: &str| {
        let mut out: Vec<(String, String)> = Vec::new();
        // WDM first: it's what Sleekmeeter picks itself.
        for wanted in ["wdm", "ks", "mme", "asio"] {
            for d in all[k].as_array().into_iter().flatten() {
                let name = d["name"].as_str().unwrap_or("");
                if d["type"] == wanted && !name.is_empty() && !out.iter().any(|(n, _)| n == name) {
                    out.push((name.to_string(), wanted.to_string()));
                }
            }
        }
        out
    };
    (list("inputs"), list("outputs"))
}

/// Open a share and say what's in it, and which of its devices this PC hasn't got.
pub fn preview(app: &AppHandle) -> Result<Option<Value>, String> {
    let Some(path) = files::share_dialog(false, "") else {
        return Ok(None);
    };
    let v = read_json(&path, MAX_SHARE + MB)?;
    validate(&v)?;
    let (ins, outs) = local_devices(app);
    let names = |l: &[(String, String)]| l.iter().map(|(n, _)| n.clone()).collect::<Vec<_>>();
    let (ins, outs) = (names(&ins), names(&outs));
    let mut devices: Vec<Value> = Vec::new();
    for s in v["scenes"].as_array().into_iter().flatten() {
        if s["partial"].is_object() {
            continue; // those hold no devices
        }
        let bytes = STANDARD
            .decode(s["xml"].as_str().unwrap_or(""))
            .unwrap_or_default();
        for (kind, _, name) in xml_devices(&xml_text(&bytes).0) {
            if !devices
                .iter()
                .any(|d| d["kind"] == kind && d["name"] == name)
            {
                let near = closest(&name, if kind == "in" { &ins } else { &outs });
                devices.push(json!({ "kind": kind, "name": name, "local": near }));
            }
        }
    }
    let here = app.state::<Vm>().last.locked()["edition"]
        .as_i64()
        .unwrap_or(0);
    let there = v["edition"].as_i64().unwrap_or(0);
    let whole = v["scenes"]
        .as_array()
        .into_iter()
        .flatten()
        .any(|s| !s["partial"].is_object());
    let out = json!({
        "scenes": names_of(&v["scenes"]), "macros": names_of(&v["macros"]),
        "eqPresets": names_of(&v["eqPresets"]), "sounds": names_of(&v["sounds"]),
        "devices": devices, "inputs": ins, "outputs": outs,
        "otherEdition": whole && here > 0 && there > 0 && here != there,
    });
    *PENDING.locked() = Some(v);
    Ok(Some(out))
}

/// "Gaming", or "Gaming (2)" when that's taken.
fn free_name(want: &str, taken: impl Fn(&str) -> bool) -> String {
    let want = want.trim();
    let mut name = want.to_string();
    let mut n = 2;
    while taken(&name) {
        name = format!("{want} ({n})");
        n += 1;
    }
    name
}

/// Put matched devices in a scene. One that's the same on this PC stays in the file; for another,
/// the file's slot is emptied and the device goes in the list the scene sets as it loads.
fn match_devices(
    xml: &str,
    choice: &BTreeMap<String, String>,
    ins: &[(String, String)],
    outs: &[(String, String)],
) -> (String, Vec<Value>) {
    let mut set = Vec::new();
    let out = map_tags(xml, &DEVICES, |tag_name, tag| {
        let get = |a: &str| attr(&tag, a).map(|(s, e)| unescape(&tag[s..e]));
        let name = get("name").unwrap_or_default();
        let (kind, prefix, local) = if tag_name == "InputDev" {
            ("in", "Strip", ins)
        } else {
            ("out", "Bus", outs)
        };
        let index = get("index")
            .and_then(|i| i.parse::<usize>().ok())
            .unwrap_or(0);
        if name.is_empty() || name == "-" || !(1..=8).contains(&index) {
            return tag;
        }
        let to = choice
            .get(&format!("{kind}:{name}"))
            .cloned()
            .unwrap_or_default();
        if to == name {
            return tag;
        }
        if let Some((n, ty)) = local.iter().find(|(n, _)| *n == to) {
            set.push(json!({ "ch": format!("{prefix}[{}]", index - 1), "type": ty, "name": n }));
        }
        without_device(&tag)
    });
    (out, set)
}

/// Add what's in the share that was previewed. `choice` is "in:Their mic" → "Your mic" ("" =
/// none). Says what everything is called now.
pub fn apply(app: &AppHandle, choice: BTreeMap<String, String>) -> Result<Value, String> {
    let v = PENDING.locked().take().ok_or("Choose a file first")?;
    let (ins, outs) = local_devices(app);
    let mut renamed: BTreeMap<(&str, String), String> = BTreeMap::new();
    let mut made: Vec<PathBuf> = Vec::new();
    let undo = |made: &[PathBuf], e: String| {
        for p in made {
            let _ = std::fs::remove_file(p);
        }
        e
    };
    let mut scenes = Vec::new();
    for s in v["scenes"].as_array().into_iter().flatten() {
        let was = s["name"].as_str().unwrap_or("").to_string();
        let name = free_name(&was, |n| crate::scene_path(n).is_ok_and(|p| p.exists()));
        let path = crate::scene_path(&name).map_err(|e| undo(&made, e))?;
        let bytes = STANDARD
            .decode(s["xml"].as_str().unwrap_or(""))
            .unwrap_or_default();
        let (text, utf8) = xml_text(&bytes);
        let (text, set) = match_devices(&without_network(&text), &choice, &ins, &outs);
        let mut levels = s["levels"].clone();
        if !set.is_empty() {
            if !levels.is_object() {
                levels = json!({});
            }
            levels["devices"] = json!(set);
        }
        let side = |mut x: Value| {
            migration::plugins(&mut x, &[], &mut Vec::new());
            x.is_object().then(|| x.to_string().into_bytes())
        };
        let (mut partial, mut mics) = (s["partial"].clone(), s["micfx"].clone());
        crate::sceneapps::leave_out(&mut partial, &mut mics);
        let (partial, levels, mics) = (side(partial), side(levels), side(mics));
        crate::partial_scene::replace_files(
            &path,
            &xml_bytes(&text, utf8),
            partial.as_deref(),
            levels.as_deref(),
            mics.as_deref(),
        )
        .map_err(|e| undo(&made, e))?;
        made.push(path.clone());
        for ext in ["partial.json", "levels.json", "micfx.json"] {
            made.push(path.with_extension(ext));
        }
        renamed.insert(("scene", was), name.clone());
        scenes.push(name);
    }
    // The sounds' files first, so a full disk leaves the settings as they were.
    let mut sounds = Vec::new();
    let dir = sounds_dir();
    std::fs::create_dir_all(&dir).map_err(|e| undo(&made, e.to_string()))?;
    let mine = app.state::<Settings>().0.locked()["soundboard"]["sounds"].clone();
    for s in v["sounds"].as_array().into_iter().flatten() {
        let was = s["name"].as_str().unwrap_or("").to_string();
        let bytes = STANDARD
            .decode(s["data"].as_str().unwrap_or(""))
            .unwrap_or_default();
        // The very same sound is here already: use that one.
        let same = mine.as_array().into_iter().flatten().any(|m| {
            m["name"] == *was
                && std::fs::read(m["path"].as_str().unwrap_or("")).is_ok_and(|b| b == bytes)
        });
        if same {
            continue;
        }
        let mut taken = names_of(&mine);
        taken.extend(names_of(&json!(sounds)));
        let name = free_name(&was, |n| taken.iter().any(|t| t.eq_ignore_ascii_case(n)));
        let file = Path::new(s["file"].as_str().unwrap_or(""));
        let stem = file
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let ext = file
            .extension()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        let stem = free_name(&stem, |n| dir.join(format!("{n}.{ext}")).exists());
        let path = dir.join(format!("{stem}.{ext}"));
        std::fs::write(&path, bytes).map_err(|e| undo(&made, e.to_string()))?;
        made.push(path.clone());
        let volume = s["volume"].as_f64().unwrap_or(100.0).clamp(0.0, 200.0);
        let mut sound = json!({ "name": name, "path": path.to_string_lossy(), "volume": volume });
        crate::sounds::copy_shape(s, &mut sound);
        sounds.push(sound);
        renamed.insert(("sound", was), name);
    }
    let snapshot = {
        let st = app.state::<Settings>();
        let mut s = st.0.locked();
        for key in ["eqPresets", "macros"] {
            if !s[key].is_array() {
                s[key] = json!([]);
            }
        }
        for p in v["eqPresets"].as_array().into_iter().flatten() {
            let was = p["name"].as_str().unwrap_or("").to_string();
            let have = names_of(&s["eqPresets"]);
            let same = s["eqPresets"].as_array().is_some_and(|l| l.contains(p));
            if same {
                continue;
            }
            let name = free_name(&was, |n| have.iter().any(|t| t.eq_ignore_ascii_case(n)));
            let mut p = p.clone();
            p["name"] = json!(name);
            if let Some(l) = s["eqPresets"].as_array_mut() {
                l.push(p);
            }
            renamed.insert(("preset", was), name);
        }
        for m in v["macros"].as_array().into_iter().flatten() {
            let mut m = m.clone();
            follow(&mut m, &renamed);
            let was = m["name"].as_str().unwrap_or("").to_string();
            let have = names_of(&s["macros"]);
            m["name"] = json!(free_name(&was, |n| have
                .iter()
                .any(|t| t.eq_ignore_ascii_case(n))));
            if let Some(l) = s["macros"].as_array_mut() {
                l.push(m);
            }
        }
        if !sounds.is_empty() {
            if !s["soundboard"].is_object() {
                s["soundboard"] = settings::defaults()["soundboard"].clone();
            }
            if !s["soundboard"]["sounds"].is_array() {
                s["soundboard"]["sounds"] = json!([]);
            }
            if let Some(l) = s["soundboard"]["sounds"].as_array_mut() {
                l.extend(sounds.iter().cloned());
            }
        }
        s.clone()
    };
    settings::save(&snapshot)?;
    let _ = app.emit("settings-changed", snapshot);
    log_info!("Added shared scenes: {scenes:?}");
    Ok(
        json!({ "scenes": scenes.len(), "macros": v["macros"].as_array().map_or(0, Vec::len),
        "eqPresets": v["eqPresets"].as_array().map_or(0, Vec::len), "sounds": sounds.len() }),
    )
}

/// Point a macro's steps at the names things got here.
fn follow(m: &mut Value, renamed: &BTreeMap<(&str, String), String>) {
    let to = |kind, name: &str| renamed.get(&(kind, name.to_string())).cloned();
    for s in m["steps"].as_array_mut().into_iter().flatten() {
        let t = s["target"].as_str().unwrap_or("").to_string();
        let next = match s["action"].as_str().unwrap_or("") {
            "scene" => to("scene", &t),
            "sound" | "soundstopone" => to("sound", &t),
            "eqpreset" => t
                .split_once(':')
                .and_then(|(ch, p)| Some(format!("{ch}:{}", to("preset", p)?))),
            "if" => t
                .split_once("scene:")
                .and_then(|(not, n)| Some(format!("{not}scene:{}", to("scene", n)?))),
            _ => None,
        };
        if let Some(n) = next {
            s["target"] = json!(n);
        }
    }
}

/// Set the devices a shared scene was matched to, once Voicemeeter has the scene in.
pub fn scene_devices(api: &crate::vm::Api, levels: &Map<String, Value>) {
    for d in levels
        .get("devices")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let (ch, ty, name) = (
            d["ch"].as_str().unwrap_or(""),
            d["type"].as_str().unwrap_or(""),
            d["name"].as_str().unwrap_or(""),
        );
        if !(ch.starts_with("Strip[") || ch.starts_with("Bus["))
            || !["wdm", "ks", "mme", "asio"].contains(&ty)
        {
            continue;
        }
        if let Err(e) = api.set_string(&format!("{ch}.device.{ty}"), name) {
            log_warn!("Shared scene: couldn't set {ch} to its device: {e}");
        }
    }
}

/// Take the passwords and sign-ins out of settings that go into a backup.
pub fn strip_secrets(value: &mut Value) {
    if value["obs"].is_object() {
        value["obs"]["password"] = json!("");
    }
    if value["remote"].is_object() {
        value["remote"]["key"] = json!("");
        if value["remote"]["guest"].is_object() {
            value["remote"]["guest"]["key"] = json!("");
        }
    }
    // Secrets for other services stay on this PC.
    if let Value::Object(m) = value {
        m.remove("discordToken");
        m.remove("autoLevelOwn");
        m.remove("bgMutedNow");
        m.remove("brbLive");
    }
    if value["discord"].is_object() {
        value["discord"]["clientSecret"] = json!("");
    }
    if value["youtube"].is_object() {
        value["youtube"]["key"] = json!("");
    }
    if value["hooks"]["mqtt"].is_object() {
        value["hooks"]["mqtt"]["password"] = json!("");
    }
    if value["hooks"].is_object() {
        value["hooks"]["webhooks"] = json!([]);
    }
}

/// Backups don't carry passwords and sign-ins: a restored one keeps those this PC has.
pub fn keep_secrets(value: &mut Value, cur: &Value) {
    let mine = cur["obs"]["password"].as_str().unwrap_or("").to_string();
    if !mine.is_empty() && value["obs"]["password"].as_str().unwrap_or("").is_empty() {
        value["obs"]["password"] = json!(mine);
    }
    let key = cur["remote"]["key"].as_str().unwrap_or("").to_string();
    if !key.is_empty() && value["remote"].is_object() {
        value["remote"]["key"] = json!(key);
    }
    let guest = cur["remote"]["guest"]["key"].as_str().unwrap_or("").to_string();
    if value["remote"]["guest"].is_object() {
        // Without one of its own the guest address stays off.
        value["remote"]["guest"]["on"] =
            json!(value["remote"]["guest"]["on"] == true && !guest.is_empty());
        value["remote"]["guest"]["key"] = json!(guest);
    }
    if value["youtube"].is_object() {
        value["youtube"]["key"] = cur["youtube"]["key"].clone();
    }
    if value["hooks"].is_object() {
        value["hooks"]["webhooks"] = cur["hooks"]["webhooks"].clone();
    }
    // These two belong to one Discord app and one MQTT server: another one doesn't get them.
    if value["discord"].is_object() && value["discord"]["clientId"] == cur["discord"]["clientId"] {
        value["discord"]["clientSecret"] = cur["discord"]["clientSecret"].clone();
    }
    let (new, old) = (&value["hooks"]["mqtt"], &cur["hooks"]["mqtt"]);
    if new.is_object() && ["host", "port", "user"].iter().all(|k| new[k] == old[k]) {
        let password = old["password"].clone();
        value["hooks"]["mqtt"]["password"] = password;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_restored_backup_keeps_this_pcs_passwords_and_sign_ins() {
        let mine = json!({
            "obs": { "on": true, "password": "a" },
            "remote": { "on": true, "key": "b", "guest": { "on": true, "key": "c" } },
            "discord": { "on": true, "clientId": "1", "clientSecret": "d" },
            "youtube": { "on": true, "key": "e" },
            "hooks": { "on": true, "webhooks": [{ "url": "https://example.com/x" }],
                       "mqtt": { "on": true, "host": "10.0.0.5", "user": "u", "password": "f" } },
        });
        let mut backup = mine.clone();
        strip_secrets(&mut backup);
        let text = backup.to_string();
        assert!(!text.contains("example.com") && !text.contains(r#""password":"f""#));
        keep_secrets(&mut backup, &mine);
        assert_eq!(backup, mine);
        // Another broker or Discord app in the backup doesn't get this PC's password for the old one.
        let mut other = mine.clone();
        other["hooks"]["mqtt"]["host"] = json!("evil.example");
        other["discord"]["clientId"] = json!("2");
        strip_secrets(&mut other);
        keep_secrets(&mut other, &mine);
        assert_eq!(other["hooks"]["mqtt"]["password"], "");
        assert_eq!(other["discord"]["clientSecret"], "");
    }

    const XML: &str = "<A>\n\t<InputDev index='1' type='4' name=\"Mic (Shure &amp; Co)\" />\n\t<InputDev index='2' name=\"-\" />\n\t<OutputDev index='1' type='4' name=\"Speakers (X)\" pOut1='0' />\n<VBANStreamIn index='1' status='1' name='S' ip='192.168.1.5' port='6980' pw='abc' /></A>";

    #[test]
    fn paths_stay_in_our_folders() {
        for ok in [
            "scenes/Gaming.xml",
            "scenes/Gaming.levels.json",
            "sounds/a.wav",
            "sounds/Cheers/b.MP3",
            // Only COM1 and the like are Windows' own names.
            "scenes/Comp.xml",
            "sounds/coma.wav",
        ] {
            assert!(safe_path(ok), "{ok}");
        }
        for bad in [
            "scenes/../a.xml",
            "../a.xml",
            "sounds/a.exe",
            "scenes/a/b.xml",
            "settings.json",
            "sounds/a/b/c.wav",
            "scenes/con.xml",
            "scenes/com1.xml",
            "sounds/LPT9.wav",
            "scenes\\a.xml",
            "sounds/C:/a.wav",
            "/a.xml",
            "",
        ] {
            assert!(!safe_path(bad), "{bad}");
        }
    }

    #[test]
    fn devices_are_found_and_matched() {
        assert_eq!(
            xml_devices(XML),
            [
                ("in", 0, "Mic (Shure & Co)".to_string()),
                ("out", 0, "Speakers (X)".to_string())
            ]
        );
        let choice = BTreeMap::from([
            ("in:Mic (Shure & Co)".to_string(), "My mic".to_string()),
            ("out:Speakers (X)".to_string(), "Speakers (X)".to_string()),
        ]);
        let local = [("My mic".to_string(), "wdm".to_string())];
        let (xml, set) = match_devices(XML, &choice, &local, &[]);
        assert_eq!(
            set,
            [json!({ "ch": "Strip[0]", "type": "wdm", "name": "My mic" })]
        );
        assert!(xml.contains("<InputDev index='1' name=\"-\" />"), "{xml}");
        assert!(xml.contains("type='4' name=\"Speakers (X)\" pOut1='0'"));
        // Not chosen: the slot is empty, never a device this PC hasn't got.
        let (xml, set) = match_devices(XML, &BTreeMap::new(), &local, &[]);
        assert!(set.is_empty() && !xml.contains("Speakers") && !xml.contains("Shure"));
    }

    #[test]
    fn a_share_has_no_network_addresses() {
        let xml = without_network(XML);
        assert!(
            xml.contains("status='0' name='S' ip='' port='6980' pw=''"),
            "{xml}"
        );
        assert!(xml.contains("Shure"));
    }

    #[test]
    fn macros_follow_new_names() {
        let mut m = json!({ "name": "A", "steps": [{ "action": "scene", "target": "G" },
            { "action": "if", "target": "!scene:G" }, { "action": "eqpreset", "target": "Bus[0]:P" },
            { "action": "sound", "target": "Boo" }, { "action": "mute", "target": "G" }] });
        let (mut sc, mut so, mut pr) = (vec![], vec![], vec![]);
        needs(&m, &mut sc, &mut so, &mut pr);
        assert_eq!(
            (sc, so, pr),
            (
                vec!["G".to_string()],
                vec!["Boo".to_string()],
                vec!["P".to_string()]
            )
        );
        let r = BTreeMap::from([
            (("scene", "G".to_string()), "G (2)".to_string()),
            (("preset", "P".to_string()), "P (2)".to_string()),
        ]);
        follow(&mut m, &r);
        let t: Vec<&str> = m["steps"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| s["target"].as_str().unwrap())
            .collect();
        assert_eq!(t, ["G (2)", "!scene:G (2)", "Bus[0]:P (2)", "Boo", "G"]);
    }

    #[test]
    fn damaged_shares_are_refused() {
        let ok = json!({ "format": SHARE, "version": 1, "scenes": [], "sounds": [], "eqPresets": [],
            "macros": [{ "name": "A", "steps": [] }] });
        assert!(validate(&ok).is_ok());
        for (k, v) in [
            ("format", json!("x")),
            ("version", json!(2)),
            ("macros", json!([{ "name": "A" }])),
            (
                "sounds",
                json!([{ "name": "a", "file": "../a.wav", "data": "" }]),
            ),
            ("scenes", json!([{ "name": "a", "xml": "%%" }])),
        ] {
            let mut bad = ok.clone();
            bad[k] = v;
            assert!(validate(&bad).is_err(), "{k}");
        }
    }

    #[test]
    fn sound_paths_move_between_pcs() {
        let mut s = json!({ "soundboard": { "sounds": [{ "path": "C:\\App\\Sounds\\a.wav" },
            { "path": "D:\\x.wav", "folder": "C:\\app\\sounds\\Pack" }] } });
        move_sounds(&mut s, "C:\\App\\sounds", SOUNDS_MARK);
        assert_eq!(s["soundboard"]["sounds"][0]["path"], "{sounds}\\a.wav");
        assert_eq!(s["soundboard"]["sounds"][1]["path"], "D:\\x.wav");
        move_sounds(&mut s, SOUNDS_MARK, "E:\\s");
        assert_eq!(s["soundboard"]["sounds"][1]["folder"], "E:\\s\\Pack");
    }
}
