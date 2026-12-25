//! The song that's playing, for the OBS overlay: what Windows shows in its own media controls
//! (Spotify, browsers, most players). Only read while an overlay asks and the setting is on.
//! Also play, pause, next and previous for them, as shortcuts, macros and the phone use it.

use crate::LockExt;
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// The last answer from Windows, and whether it's being asked again now.
struct Song {
    at: Option<Instant>,
    value: Value,
    asking: Option<Instant>,
}

const NEW: Song = Song {
    at: None,
    value: Value::Null,
    asking: None,
};

/// Without web browsers, and with them.
static SONGS: [Mutex<Song>; 2] = [Mutex::new(NEW), Mutex::new(NEW)];

/// An answer is used this long before Windows is asked again.
const FRESH: Duration = Duration::from_secs(1);
/// The longest anyone waits for an answer. After that they get the last one.
const PATIENCE: Duration = Duration::from_millis(400);
/// With no newer answer for this long, a song isn't shown as playing any more.
const STALE: Duration = Duration::from_secs(10);
/// A player that never answers is asked again this much later.
const GIVE_UP: Duration = Duration::from_secs(60);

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
    song_from(&SONGS[browsers as usize], move || {
        imp::playing(browsers)
            .map(|(title, artist)| {
                let cut = |s: String| s.trim().chars().take(120).collect::<String>();
                json!({ "title": cut(title), "artist": cut(artist) })
            })
            .filter(|v| v["title"] != "")
            .unwrap_or(Value::Null)
    })
}

/// Windows passes the question on to the player, and one that hangs never answers. So it's asked
/// on a thread of its own: the phone page and the Stream Deck wait for this.
fn song_from(slot: &'static Mutex<Song>, ask: impl FnOnce() -> Value + Send + 'static) -> Value {
    let last = |s: &Song| match s.at {
        Some(at) if at.elapsed() < STALE => s.value.clone(),
        _ => Value::Null,
    };
    let (tx, rx) = std::sync::mpsc::channel();
    {
        let mut s = slot.locked();
        if s.at.is_some_and(|t| t.elapsed() < FRESH)
            || s.asking.is_some_and(|t| t.elapsed() < GIVE_UP)
        {
            return last(&s);
        }
        s.asking = Some(Instant::now());
    }
    std::thread::spawn(move || {
        let value = ask();
        {
            let mut s = slot.locked();
            *s = Song {
                at: Some(Instant::now()),
                value,
                asking: None,
            };
        }
        let _ = tx.send(());
    });
    let _ = rx.recv_timeout(PATIENCE);
    last(&slot.locked())
}

/// The players Sleekmeeter paused last, so "play" starts those again and not some other one.
static PAUSED: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// "toggle", "play", "pause", "next" or "previous". Pausing pauses everything that plays.
/// Windows answers on a thread of its own: this is also called from the one that draws windows.
pub fn control(what: &str) -> Result<(), String> {
    let what = what.to_string();
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(imp::control(&what, &PAUSED));
    });
    rx.recv_timeout(Duration::from_secs(3))
        .unwrap_or_else(|_| Err("The music player didn't answer".into()))
}

/// Which of the players (app id, playing now) to start: the ones paused from here if they're
/// still open, or else the first, which is the one Windows shows.
fn to_start(players: &[(String, bool)], paused: &[String]) -> Vec<usize> {
    let ours: Vec<usize> = (0..players.len())
        .filter(|i| paused.contains(&players[*i].0))
        .collect();
    if ours.is_empty() && !players.is_empty() {
        vec![0]
    } else {
        ours
    }
}

#[cfg(windows)]
mod imp {
    use super::{is_browser, to_start};
    use crate::LockExt;
    use std::sync::Mutex;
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

    pub fn control(what: &str, paused: &Mutex<Vec<String>>) -> Result<(), String> {
        let go = || -> windows::core::Result<Option<bool>> {
            let manager = Manager::RequestAsync()?.get()?;
            let sessions = manager.GetSessions()?;
            let mut open = Vec::new();
            for i in 0..sessions.Size()? {
                let s = sessions.GetAt(i)?;
                let on = s.GetPlaybackInfo()?.PlaybackStatus()? == Status::Playing;
                open.push((s.SourceAppUserModelId()?.to_string(), on, s));
            }
            // The one Windows' own media keys work first.
            if let Ok(id) = manager.GetCurrentSession().and_then(|s| s.SourceAppUserModelId()) {
                let id = id.to_string();
                open.sort_by_key(|(app, _, _)| *app != id);
            }
            if open.is_empty() {
                return Ok(None);
            }
            let playing = open.iter().any(|(_, on, _)| *on);
            let mut ok = false;
            match what {
                "next" | "previous" => {
                    let s = &open.iter().find(|(_, on, _)| *on).unwrap_or(&open[0]).2;
                    ok = if what == "next" {
                        s.TrySkipNextAsync()?.get()?
                    } else {
                        s.TrySkipPreviousAsync()?.get()?
                    };
                }
                "pause" | "toggle" if playing => {
                    let mut stopped = Vec::new();
                    for (app, _, s) in open.iter().filter(|(_, on, _)| *on) {
                        if s.TryPauseAsync()?.get()? {
                            ok = true;
                            stopped.push(app.clone());
                        }
                    }
                    *paused.locked() = stopped;
                }
                "pause" => ok = true, // nothing plays: that's what was asked for
                "play" if playing => ok = true,
                _ => {
                    let list: Vec<(String, bool)> =
                        open.iter().map(|(a, on, _)| (a.clone(), *on)).collect();
                    let ours = std::mem::take(&mut *paused.locked());
                    for i in to_start(&list, &ours) {
                        ok |= open[i].2.TryPlayAsync()?.get()?;
                    }
                }
            }
            Ok(Some(ok))
        };
        match go() {
            Ok(Some(true)) => Ok(()),
            Ok(Some(false)) => Err("The music player doesn't allow that right now".into()),
            Ok(None) => Err("No music player is open".into()),
            Err(e) => Err(e.message()),
        }
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn playing(_browsers: bool) -> Option<(String, String)> {
        None
    }
    pub fn control(_what: &str, _paused: &std::sync::Mutex<Vec<String>>) -> Result<(), String> {
        Err("Only available on Windows".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_player_that_hangs_holds_nobody_up() {
        static SLOT: Mutex<Song> = Mutex::new(NEW);
        let song = json!({ "title": "A", "artist": "B" });
        let answer = song.clone();
        assert_eq!(song_from(&SLOT, move || answer), song);
        SLOT.locked().at = Some(Instant::now() - Duration::from_secs(2));
        // This one never answers: the last song is given, soon.
        let began = Instant::now();
        let hang = || {
            std::thread::sleep(Duration::from_secs(5));
            Value::Null
        };
        assert_eq!(song_from(&SLOT, hang), song);
        assert!(began.elapsed() < Duration::from_secs(2));
        // And the next to ask doesn't wait at all.
        let began = Instant::now();
        song_from(&SLOT, || unreachable!("asked twice"));
        assert!(began.elapsed() < Duration::from_millis(200));
    }

    #[test]
    fn browsers_are_told_from_players() {
        for b in ["Chrome", "MSEdge", "308046B0AF4A39CB", "firefox.exe"] {
            assert!(is_browser(b), "{b}");
        }
        assert!(!is_browser("Spotify.exe"));
        assert!(!is_browser("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"));
    }

    #[test]
    fn play_starts_what_was_paused_from_here() {
        let open = [("Chrome".to_string(), false), ("Spotify.exe".to_string(), false)];
        assert_eq!(to_start(&open, &["Spotify.exe".into()]), [1]);
        // Nothing paused from here, or it was closed since: the one Windows shows.
        assert_eq!(to_start(&open, &[]), [0]);
        assert_eq!(to_start(&open, &["vlc.exe".into()]), [0]);
        assert!(to_start(&[], &[]).is_empty());
    }

    /// Asks Windows for real: must not crash or hang, whatever is playing.
    #[test]
    fn asking_windows_works() {
        let v = song(true);
        assert!(v.is_null() || v["title"].is_string());
    }
}
