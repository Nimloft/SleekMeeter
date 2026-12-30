//! Your year in sound: which apps you listened to, which scenes, sounds and artists came up
//! most, and when. Counted while Sleekmeeter runs, in recap.json next to the settings. It stays
//! on this PC: nothing here is ever sent anywhere. Setting: `recap` (on unless switched off).

use crate::{appvol, backups, LockExt, Settings};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const EVERY: u64 = 15;
const SAVE_EVERY: Duration = Duration::from_secs(120);
const KEEP_YEARS: usize = 5;
/// The most names kept in each list; the ones used least go first.
const MOST: usize = 300;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct AppTime {
    name: String,
    secs: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
struct Year {
    apps: BTreeMap<String, AppTime>,
    scenes: BTreeMap<String, u64>,
    sounds: BTreeMap<String, u64>,
    artists: BTreeMap<String, u64>,
    songs: u64,
    /// Seconds with any sound, by month, by hour of the day and by day of the year.
    months: [u64; 12],
    hours: [u64; 24],
    days: BTreeMap<String, u64>,
    /// Seconds live in OBS.
    live: u64,
}

type Years = BTreeMap<String, Year>;

#[derive(Default)]
struct Store {
    years: Years,
    loaded: bool,
    unsaved: bool,
}
static STORE: Mutex<Option<Store>> = Mutex::new(None);
static ON: AtomicBool = AtomicBool::new(true);

fn file() -> PathBuf {
    crate::settings::app_dir().join("recap.json")
}

fn with<T>(run: impl FnOnce(&mut Store) -> T) -> T {
    let mut store = STORE.locked();
    let s = store.get_or_insert_with(Store::default);
    if !s.loaded {
        s.loaded = true;
        if let Ok(text) = std::fs::read_to_string(file()) {
            match serde_json::from_str::<Years>(&text) {
                Ok(y) => s.years = y,
                Err(e) => log_warn!("Your year in sound couldn't be read and starts again: {e}"),
            }
        }
    }
    run(s)
}

fn save(s: &mut Store) {
    if !std::mem::take(&mut s.unsaved) {
        return;
    }
    for y in s.years.values_mut() {
        y.trim();
    }
    while s.years.len() > KEEP_YEARS {
        s.years.pop_first();
    }
    let done = serde_json::to_string(&s.years).map_err(|e| e.to_string()).and_then(|text| {
        // Written next to it first: the PC going off halfway doesn't lose the year.
        let part = file().with_extension("json.new");
        std::fs::write(&part, text).and_then(|()| std::fs::rename(&part, file())).map_err(|e| e.to_string())
    });
    if let Err(e) = done {
        log_warn!("Couldn't save your year in sound: {e}");
    }
}

fn least_first<T>(list: &mut BTreeMap<String, T>, worth: impl Fn(&T) -> u64) {
    while list.len() > MOST {
        let Some(k) = list.iter().min_by_key(|(_, v)| worth(v)).map(|(k, _)| k.clone()) else { return };
        list.remove(&k);
    }
}

impl Year {
    fn trim(&mut self) {
        least_first(&mut self.apps, |a| a.secs);
        for l in [&mut self.scenes, &mut self.sounds, &mut self.artists] {
            least_first(l, |n| *n);
        }
    }

    /// `secs` more in which these apps played. `day` is "2026-12-29", `hour` 0 to 23.
    fn listened(&mut self, apps: &[(String, String)], secs: u64, day: &str, hour: usize) {
        if apps.is_empty() {
            return;
        }
        for (exe, name) in apps {
            let a = self.apps.entry(exe.clone()).or_default();
            a.secs += secs;
            if !name.is_empty() {
                a.name.clone_from(name);
            }
        }
        if let Some(m) = day.get(5..7).and_then(|m| m.parse::<usize>().ok()).filter(|m| (1..=12).contains(m)) {
            self.months[m - 1] += secs;
        }
        self.hours[hour.min(23)] += secs;
        *self.days.entry(day.to_string()).or_default() += secs;
    }
}

/// Days in a row with sound: the longest run.
fn streak(days: &BTreeMap<String, u64>) -> u64 {
    let numbers: BTreeSet<i64> = days.iter().filter(|(_, s)| **s >= 60).filter_map(|(d, _)| day_number(d)).collect();
    let (mut best, mut run, mut last) = (0, 0, None);
    for n in numbers {
        run = if last == Some(n - 1) { run + 1 } else { 1 };
        last = Some(n);
        best = best.max(run);
    }
    best
}

/// Days since 1970 (Howard Hinnant's civil calendar formula).
fn day_number(day: &str) -> Option<i64> {
    let mut p = day.split('-').map(|x| x.parse::<i64>().ok());
    let (y, m, d) = (p.next()??, p.next()??, p.next()??);
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    Some(era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468)
}

fn now() -> (String, usize) {
    let (day, time) = backups::now_local();
    (day, time.get(..2).and_then(|h| h.parse().ok()).unwrap_or(0))
}

fn change(run: impl FnOnce(&mut Year, &str, usize)) {
    if !ON.load(Ordering::Relaxed) {
        return;
    }
    let (day, hour) = now();
    let Some(year) = day.get(..4).map(str::to_string) else { return };
    with(|s| {
        run(s.years.entry(year).or_default(), &day, hour);
        s.unsaved = true;
    });
}

/// A scene was loaded, or a sound played.
pub fn scene(name: &str) {
    if !name.is_empty() {
        change(|y, _, _| *y.scenes.entry(name.to_string()).or_default() += 1);
    }
}
pub fn sound(name: &str) {
    if !name.is_empty() {
        change(|y, _, _| *y.sounds.entry(name.to_string()).or_default() += 1);
    }
}

/// The audio setup itself isn't something you listened to.
fn counts(exe: &str) -> bool {
    !(exe.is_empty() || exe == "system sounds" || ["sleekmeeter", "voicemeeter", "vban", "audiodg", "obs64", "obs32"].iter().any(|p| exe.starts_with(p)))
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut saved = Instant::now();
        let (mut song, mut told) = (String::new(), true);
        loop {
            std::thread::sleep(Duration::from_secs(EVERY));
            let on = app.state::<Settings>().0.locked()["recap"] != false;
            ON.store(on, Ordering::Relaxed);
            if !on {
                continue;
            }
            let _ = crate::perf::guarded("Your year in sound", || {
                let playing: Vec<(String, String)> = appvol::snapshot()
                    .unwrap_or_default()
                    .iter()
                    .filter(|r| r["active"] == true && r["mute"] != true)
                    .map(|r| (r["exe"].as_str().unwrap_or("").to_string(), r["name"].as_str().unwrap_or("").to_string()))
                    .filter(|(exe, _)| counts(exe))
                    .collect();
                let live = crate::obs::status()["live"] == true;
                if !playing.is_empty() || live {
                    change(|y, day, hour| {
                        y.listened(&playing, EVERY, day, hour);
                        y.live += if live { EVERY } else { 0 };
                    });
                }
                // A song counts once it's still the same one on the next look.
                let s = crate::media::song(false);
                let (title, artist) = (s["title"].as_str().unwrap_or(""), s["artist"].as_str().unwrap_or("").to_string());
                let key = format!("{title}\n{artist}");
                if key != song {
                    (song, told) = (key, title.is_empty());
                } else if !told {
                    told = true;
                    change(|y, _, _| {
                        y.songs += 1;
                        if !artist.is_empty() {
                            *y.artists.entry(artist).or_default() += 1;
                        }
                    });
                }
            });
            if saved.elapsed() > SAVE_EVERY {
                saved = Instant::now();
                with(save);
            }
        }
    });
}

/// Save what hasn't been yet (when Sleekmeeter closes).
pub fn flush() {
    with(save);
}

pub fn clear() {
    with(|s| {
        s.years.clear();
        s.unsaved = false;
    });
    let _ = std::fs::remove_file(file());
}

fn top(list: &BTreeMap<String, u64>) -> Vec<Value> {
    let mut l: Vec<_> = list.iter().collect();
    l.sort_by(|a, b| b.1.cmp(a.1).then(a.0.cmp(b.0)));
    l.into_iter().take(5).map(|(n, c)| json!({ "name": n, "count": c })).collect()
}

fn summary(y: &Year) -> Value {
    let mut apps: Vec<_> = y.apps.iter().collect();
    apps.sort_by(|a, b| b.1.secs.cmp(&a.1.secs).then(a.0.cmp(b.0)));
    let busiest = y.days.iter().max_by_key(|(_, s)| **s);
    json!({
        "secs": y.days.values().sum::<u64>(),
        "days": y.days.values().filter(|s| **s >= 60).count(),
        "streak": streak(&y.days),
        "busiest": busiest.map(|(d, s)| json!({ "day": d, "secs": s })),
        "apps": apps.iter().take(5).map(|(exe, a)| json!({ "exe": exe, "name": a.name, "secs": a.secs })).collect::<Vec<_>>(),
        "appCount": y.apps.len(),
        "scenes": top(&y.scenes), "sceneCount": y.scenes.values().sum::<u64>(),
        "sounds": top(&y.sounds), "soundCount": y.sounds.values().sum::<u64>(),
        "artists": top(&y.artists), "songs": y.songs,
        "months": y.months, "hours": y.hours, "live": y.live,
    })
}

/// `{ on, year, years: { "2026": summary } }`.
pub fn get(app: &AppHandle) -> Value {
    let on = app.state::<Settings>().0.locked()["recap"] != false;
    let years: serde_json::Map<String, Value> = with(|s| s.years.iter().map(|(y, d)| (y.clone(), summary(d))).collect());
    json!({ "on": on, "year": now().0.get(..4), "years": years })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_year_adds_up() {
        let mut y = Year::default();
        let app = |e: &str, n: &str| (e.to_string(), n.to_string());
        y.listened(&[app("game.exe", "Game"), app("spotify.exe", "Spotify")], 15, "2026-03-01", 22);
        y.listened(&[app("spotify.exe", "")], 60, "2026-03-02", 9);
        y.listened(&[], 15, "2026-03-03", 9);
        *y.sounds.entry("Horn".into()).or_default() += 3;
        let s = summary(&y);
        assert_eq!(s["secs"], 75, "two apps at once are the same time");
        assert_eq!(s["apps"][0], json!({ "exe": "spotify.exe", "name": "Spotify", "secs": 75 }));
        assert_eq!((s["months"][2].as_u64(), s["hours"][22].as_u64()), (Some(75), Some(15)));
        assert_eq!(s["busiest"]["day"], "2026-03-02");
        assert_eq!(s["days"], 1, "a day needs a minute");
        assert_eq!(s["sounds"][0]["count"], 3);
        // What was written is read back, also by a version that knows more.
        let back: Year = serde_json::from_str(&serde_json::to_string(&y).unwrap()).unwrap();
        assert_eq!(back, y);
        assert_eq!(serde_json::from_str::<Year>(r#"{"songs":4,"later":1}"#).unwrap().songs, 4);
    }

    #[test]
    fn a_streak_goes_over_months_and_leap_days() {
        let days = |l: &[&str]| l.iter().map(|d| (d.to_string(), 100)).collect::<BTreeMap<_, _>>();
        assert_eq!(streak(&days(&["2028-02-28", "2028-02-29", "2028-03-01", "2028-03-05"])), 3);
        assert_eq!(streak(&days(&["2026-12-30", "2026-12-31"])), 2);
        assert_eq!(streak(&days(&[])), 0);
        assert_eq!(day_number("1970-01-02"), Some(1));
        assert_eq!(day_number("later"), None);
    }

    #[test]
    fn the_least_used_go_first_and_the_audio_setup_is_left_out() {
        let mut y = Year::default();
        for n in 0..MOST as u64 + 5 {
            y.scenes.insert(format!("s{n}"), n + 1);
        }
        y.trim();
        assert_eq!(y.scenes.len(), MOST);
        assert!(!y.scenes.contains_key("s0") && y.scenes.contains_key("s304"));
        assert!(counts("spotify.exe") && !counts("voicemeeter8x64.exe") && !counts("system sounds"));
    }
}
