//! Pictures on soundboard buttons: small WebP files the mixer window has already shrunk, kept in
//! the sounds folder and named after what's in them.

use crate::settings;
use base64::Engine;
use serde_json::{json, Map, Value};
use std::path::PathBuf;

const MOST: usize = 120_000;
const HEAD: &str = "data:image/webp;base64,";

fn dir() -> PathBuf {
    settings::app_dir().join("sounds").join("pictures")
}

fn file(id: &str) -> Option<PathBuf> {
    let ok = id.len() == 16 && id.bytes().all(|b| b.is_ascii_hexdigit());
    ok.then(|| dir().join(format!("{id}.webp")))
}

/// The picture in a data address, if it is a WebP of a sensible size.
fn decode(data: &str) -> Option<Vec<u8>> {
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.strip_prefix(HEAD)?).ok()?;
    let webp = bytes.len() <= MOST && bytes.len() > 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WEBP";
    webp.then_some(bytes)
}

fn id_of(bytes: &[u8]) -> String {
    // FNV-1a: the same name for the same picture, also after an update.
    let h = bytes.iter().fold(0xcbf2_9ce4_8422_2325u64, |h, b| (h ^ *b as u64).wrapping_mul(0x100_0000_01b3));
    format!("{h:016x}")
}

/// Keep a picture; its id goes in the sound's settings.
pub fn save(data: &str) -> Result<String, String> {
    let bytes = decode(data).ok_or("That picture can't be used")?;
    let id = id_of(&bytes);
    std::fs::create_dir_all(dir()).map_err(|e| e.to_string())?;
    std::fs::write(file(&id).ok_or("That picture can't be used")?, bytes).map_err(|e| e.to_string())?;
    Ok(id)
}

pub fn bytes(id: &str) -> Option<Vec<u8>> {
    std::fs::read(file(id)?).ok()
}

/// `{ id: data address }` for the ones that are there.
pub fn read(ids: &[String]) -> Value {
    let mut out = Map::new();
    for id in ids {
        if let Some(b) = bytes(id) {
            out.insert(id.clone(), json!(format!("{HEAD}{}", base64::engine::general_purpose::STANDARD.encode(b))));
        }
    }
    Value::Object(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_small_webp_pictures_and_safe_names() {
        let make = |b: &[u8]| format!("{HEAD}{}", base64::engine::general_purpose::STANDARD.encode(b));
        assert!(decode(&make(b"RIFF1234WEBPVP8 ")).is_some());
        assert!(decode(&make(b"\x89PNG12345678901")).is_none());
        assert!(decode("data:text/html;base64,PGI+").is_none());
        let mut big = b"RIFF1234WEBP".to_vec();
        big.resize(MOST + 1, 0);
        assert!(decode(&make(&big)).is_none());
        assert_eq!(id_of(b"a"), id_of(b"a"));
        assert!(file(&id_of(b"a")).is_some());
        assert!(file("../../../settings").is_none() && file("..\\..\\abcdefabcd").is_none());
    }
}
