//! The song that's playing, for the OBS overlay: what Windows shows in its own media controls
//! (Spotify, browsers, most players). Only read while an overlay asks and the setting is on.

use crate::LockExt;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

static SONG: Mutex<Option<(Instant, Value)>> = Mutex::new(None);

/// Web browsers play videos too, and their titles aren't always for the stream.
fn is_browser(app: &str) -> bool {
    let a = app.to_lowercase();
    [
        "chrome",
        "msedge",
        "firefox",
        "opera",
        "brave",
        "vivaldi",
        "308046b0af4a39cb",
        "arc.exe",
        "zen",
        "librewolf",
        "chromium",
    ]
    .iter()
    .any(|b| a.contains(b))
}

/// `{ title, artist }`, or null when nothing plays. Asks Windows at most once a second.
pub fn song(browsers: bool) -> Value {
    let mut s = SONG.locked();
    if let Some((at, v)) = s.as_ref() {
        if at.elapsed() < Duration::from_secs(1) {
            return v.clone();
        }
    }
    let v = imp::playing(browsers)
        .map(|(title, artist)| {
            let cut = |s: String| s.trim().chars().take(120).collect::<String>();
            json!({ "title": cut(title), "artist": cut(artist) })
        })
        .filter(|v| v["title"] != "")
        .unwrap_or(Value::Null);
    *s = Some((Instant::now(), v.clone()));
    v
}

#[cfg(windows)]
mod imp {
    use super::is_browser;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };

    pub fn playing(browsers: bool) -> Option<(String, String)> {
        let go = || -> windows::core::Result<Option<(String, String)>> {
            let sessions = Manager::RequestAsync()?.get()?.GetSessions()?;
            for i in 0..sessions.Size()? {
                let s = sessions.GetAt(i)?;
                if s.GetPlaybackInfo()?.PlaybackStatus()? != Status::Playing {
                    continue;
                }
                if !browsers && is_browser(&s.SourceAppUserModelId()?.to_string()) {
                    continue;
                }
                let p = s.TryGetMediaPropertiesAsync()?.get()?;
                return Ok(Some((p.Title()?.to_string(), p.Artist()?.to_string())));
            }
            Ok(None)
        };
        go().ok().flatten()
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn playing(_browsers: bool) -> Option<(String, String)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browsers_are_told_from_players() {
        for b in ["Chrome", "MSEdge", "308046B0AF4A39CB", "firefox.exe"] {
            assert!(is_browser(b), "{b}");
        }
        assert!(!is_browser("Spotify.exe"));
        assert!(!is_browser("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"));
    }

    /// Asks Windows for real: must not crash or hang, whatever is playing.
    #[test]
    fn asking_windows_works() {
        let v = song(true);
        assert!(v.is_null() || v["title"].is_string());
    }
}
