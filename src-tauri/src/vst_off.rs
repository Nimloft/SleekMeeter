//! VST3 plugins are Windows-only (see vst.rs); elsewhere the mic chain has none.

use serde_json::{json, Value};
use tauri::AppHandle;

#[derive(Clone, PartialEq, Debug)]
pub struct Want {
    pub id: String,
    pub path: String,
    pub cid: String,
    pub name: String,
    pub on: bool,
}

pub fn init(_app: AppHandle) {}
pub fn sync(_want: Vec<Want>, _rate: u32) {}
pub fn process(_buf: &mut [f32]) {}
pub fn status() -> Value {
    json!({})
}
pub fn scan_files(_extra: &[String]) -> Vec<std::path::PathBuf> {
    Vec::new()
}
pub fn scan_file(path: String) -> Result<Value, String> {
    describe(path).map(Value::from)
}
pub fn describe(_path: String) -> Result<Vec<Value>, String> {
    Err("VST3 plugins only work on Windows".into())
}
pub fn open_editor(_id: String) -> Result<(), String> {
    Err("VST3 plugins only work on Windows".into())
}
pub fn shutdown() {}
