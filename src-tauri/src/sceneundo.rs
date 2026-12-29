//! Undo for a loaded scene. Just before a scene loads, the setup as it was is kept as a scene
//! file of its own in the "undo" folder, so going back is loading that. A scene that only
//! covers some channels keeps just those, so undoing it doesn't touch the rest either.
//!
//! The mixer window keeps the order of things to undo (01-core.js); this only knows the files.

use crate::LockExt;

use crate::{backups, fades, micfx, partial_scene, sceneapps, settings, Settings, Vm};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

/// How many scene loads back can be undone.
const KEEP: usize = 12;

/// Held while a scene is loading, so an undo waits for the load it takes back.
pub static LOADING: Mutex<()> = Mutex::new(());

/// Files are named by a number that only goes up; the oldest are the lowest.
static NEXT: AtomicU64 = AtomicU64::new(1);

fn dir() -> PathBuf {
    settings::app_dir().join("undo")
}

/// What's here belongs to an earlier run, whose undo list is gone.
pub fn clear() {
    let _ = std::fs::remove_dir_all(dir());
}

fn file(id: &str) -> Result<PathBuf, String> {
    if id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit()) {
        return Err("There's nothing to go back to".into());
    }
    Ok(dir().join(format!("{id}.xml")))
}

/// The setup before a scene loads. What Sleekmeeter knows is read when this is made, before the
/// scene changes any of it; Voicemeeter's own part when it's saved.
pub struct Before {
    scene: String,
    last: String,
    levels: Value,
    mics: Value,
}

impl Before {
    /// `scene` is the one about to load, `last` the one that was loaded before it.
    pub fn new(app: &AppHandle, scene: &str, last: &str) -> Before {
        Before {
            scene: scene.to_string(),
            last: last.to_string(),
            levels: fades::levels_snapshot(app),
            mics: micfx::scene_snapshot(app),
        }
    }

    /// The scene changes these apps too: keep how they are.
    pub fn keep_apps(&mut self, app: &AppHandle, scene: &Value) {
        self.mics[sceneapps::KEY] = sceneapps::only(sceneapps::now(app), scene);
    }

    /// Keep the whole setup. Gives back Voicemeeter's file, for the backup made at the same time.
    pub fn save(self, app: &AppHandle) -> Option<Vec<u8>> {
        match self.write(app) {
            Ok((id, xml)) => {
                self.tell(app, &id);
                Some(xml)
            }
            Err(e) => {
                log_warn!("Loading {:?} can't be undone: {e}", self.scene);
                None
            }
        }
    }

    /// Keep only what a partial scene is about to change.
    pub fn save_partial(self, app: &AppHandle, scene: &Value) {
        match partial_now(app, scene).and_then(|s| write_partial(&s, &self.last)) {
            Ok(id) => self.tell(app, &id),
            Err(e) => log_warn!("Loading {:?} can't be undone: {e}", self.scene),
        }
    }

    fn write(&self, app: &AppHandle) -> Result<(String, Vec<u8>), String> {
        let api = app
            .state::<Vm>()
            .api
            .clone()
            .ok_or("Voicemeeter isn't installed")?;
        let (id, path) = next()?;
        let xml = backups::capture_xml(&dir(), |p| {
            api.set_string("Command.Save", &p.to_string_lossy())
        })?;
        partial_scene::replace_files(
            &path,
            &xml,
            None,
            Some(self.levels.to_string().as_bytes()),
            Some(self.mics.to_string().as_bytes()),
        )?;
        note(&path, &self.last)?;
        Ok((id, xml))
    }

    /// The mixer window adds it to what Undo goes back through.
    fn tell(&self, app: &AppHandle, id: &str) {
        let _ = app.emit_to("main", "scene-undo", json!({ "id": id, "scene": self.scene }));
    }
}

/// The parts `saved` covers, as they are now.
fn partial_now(app: &AppHandle, saved: &Value) -> Result<Value, String> {
    let scope = &saved["scope"];
    let vm = app.state::<Vm>();
    let snap = vm.last.locked().clone();
    let auto = app.state::<Settings>().0.locked()["autoUpmix"].clone();
    let mut scene =
        partial_scene::capture(scope, &snap, micfx::partial_scene_snapshot(app), &auto)?;
    if let Some(api) = &vm.api {
        let edition = snap["edition"].as_i64().unwrap_or(2);
        partial_scene::add_sound(&mut scene, edition, |n| api.get_float(n));
    }
    if scope["apps"] == true {
        scene["apps"] = sceneapps::only(sceneapps::now(app), &saved["apps"]);
    }
    partial_scene::script(&scene, &snap)?;
    Ok(scene)
}

fn write_partial(scene: &Value, last: &str) -> Result<String, String> {
    let (id, path) = next()?;
    partial_scene::replace_files(
        &path,
        b"<!-- Sleekmeeter partial scene: see .partial.json -->",
        Some(scene.to_string().as_bytes()),
        None,
        None,
    )?;
    note(&path, last)?;
    Ok(id)
}

/// Which scene counted as loaded, kept beside the file.
fn note(path: &Path, last: &str) -> Result<(), String> {
    let text = json!({ "last": last }).to_string();
    std::fs::write(path.with_extension("undo.json"), text).map_err(|e| e.to_string())
}

/// A place for the next one, after making room.
fn next() -> Result<(String, PathBuf), String> {
    std::fs::create_dir_all(dir()).map_err(|e| format!("Couldn't make the undo folder: {e}"))?;
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    if let Some(old) = n.checked_sub(KEEP as u64).filter(|o| *o > 0) {
        remove(&dir().join(format!("{old}.xml")));
    }
    let id = n.to_string();
    let path = file(&id)?;
    Ok((id, path))
}

fn remove(xml: &Path) {
    let _ = std::fs::remove_file(xml);
    let _ = std::fs::remove_file(xml.with_extension("undo.json"));
    fades::delete_levels(xml);
}

/// Go back to the setup kept as `id`. What's there now is kept first, so this can be redone:
/// `{ id, scene }`, where `scene` is the one that counts as loaded again.
pub fn undo(app: &AppHandle, id: &str) -> Result<Value, String> {
    let path = file(id)?;
    let _loading = LOADING.locked();
    if !path.is_file() {
        return Err("That scene was loaded too long ago to undo".into());
    }
    if !app.state::<Vm>().last.locked()["connected"]
        .as_bool()
        .unwrap_or(false)
    {
        return Err("Voicemeeter isn't running".into());
    }
    let read = |p: PathBuf| -> Option<Value> { serde_json::from_slice(&std::fs::read(p).ok()?).ok() };
    let last = read(path.with_extension("undo.json"))
        .and_then(|v| v["last"].as_str().map(String::from))
        .unwrap_or_default();
    let mut now = Before::new(app, "", &fades::last_scene());
    if let Some(apps) = read(path.with_extension("micfx.json")).and_then(|m| m.get(sceneapps::KEY).cloned()) {
        now.keep_apps(app, &apps);
    }
    let back = match read(partial_scene::path(&path)) {
        Some(scene) => write_partial(&partial_now(app, &scene)?, &now.last)?,
        None => now.write(app)?.0,
    };
    fades::load_kept(app, path, &last)?;
    log_info!("Went back to the setup from before a scene was loaded");
    Ok(json!({ "id": back, "scene": last }))
}

#[cfg(test)]
mod tests {
    use super::file;

    #[test]
    fn only_numbers_name_an_undo_file() {
        assert!(file("12").is_ok());
        for bad in ["", "..", "1/2", "a", "1.xml", "-1"] {
            assert!(file(bad).is_err(), "{bad}");
        }
    }
}
