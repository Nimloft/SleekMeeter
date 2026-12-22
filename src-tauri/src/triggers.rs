//! What can start a "Switch automatically" rule besides an app: an audio device connecting, a
//! time of day, joining a Discord voice channel, OBS going live or recording.
//!
//! main.rs already works with the set of running apps ("valorant.exe"). Each of these is given
//! a name of its own there ("@discord"), present while the thing is true, so one piece of code
//! handles every kind: what starts first, what goes back when it ends.
//!
//! A rule can ask for more than one thing at once: `"and": [{ "when": "device", ... , "not":
//! true }]`. Its name is then all of theirs together, and it's there while all are true.

use serde_json::Value;

/// Local time, as far as rules need it.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Now {
    /// Minutes since midnight.
    pub minute: u32,
    /// 0 = Sunday.
    pub weekday: u32,
    /// Counts days, so a rule that ran today isn't run again when Sleekmeeter restarts.
    pub day: i64,
}

#[cfg(windows)]
pub fn now() -> Now {
    use windows_sys::Win32::System::SystemInformation::GetLocalTime;
    let t: windows_sys::Win32::Foundation::SYSTEMTIME = unsafe {
        let mut t = std::mem::zeroed();
        GetLocalTime(&mut t);
        t
    };
    Now {
        minute: t.wHour as u32 * 60 + t.wMinute as u32,
        weekday: t.wDayOfWeek as u32,
        day: day_number(t.wYear as i64, t.wMonth as i64, t.wDay as i64),
    }
}

#[cfg(not(windows))]
pub fn now() -> Now {
    Now {
        minute: 0,
        weekday: 0,
        day: 0,
    }
}

/// Days since 1970-01-01.
fn day_number(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468
}

fn minutes(s: &str) -> Option<u32> {
    let (h, m) = s.trim().split_once(':')?;
    let (h, m) = (h.parse::<u32>().ok()?, m.parse::<u32>().ok()?);
    (h < 24 && m < 60).then_some(h * 60 + m)
}

/// The day the time window we're in began on, or None outside it. A window that ends before it
/// starts runs past midnight and belongs to the day it began on. No days means every day.
fn window(from: u32, to: u32, days: &[u32], now: Now) -> Option<i64> {
    let on = |d: u32| days.is_empty() || days.contains(&d);
    if from < to {
        return (now.minute >= from && now.minute < to && on(now.weekday)).then_some(now.day);
    }
    if now.minute >= from && on(now.weekday) {
        return Some(now.day);
    }
    (now.minute < to && on((now.weekday + 6) % 7)).then_some(now.day - 1)
}

/// The name a rule goes by in the set of running things: the app, or "@..." for the others.
/// Empty when the rule isn't filled in.
pub fn key(rule: &Value) -> String {
    let first = key_of(rule);
    let more: Vec<String> = extras(rule)
        .map(|c| format!("{}{}", if c["not"] == true { "!" } else { "" }, key_of(c)))
        .collect();
    if first.is_empty() || more.is_empty() {
        return first;
    }
    format!("@all:{first}&{}", more.join("&"))
}

/// The conditions after the first that are filled in.
fn extras(rule: &Value) -> impl Iterator<Item = &Value> {
    rule["and"]
        .as_array()
        .into_iter()
        .flatten()
        .take(5)
        .filter(|c| !key_of(c).is_empty())
}

fn key_of(rule: &Value) -> String {
    let text = |k: &str| rule[k].as_str().unwrap_or("").trim().to_string();
    match rule["when"].as_str().unwrap_or("") {
        "device" => match text("device") {
            d if d.is_empty() => d,
            d => format!("@device:{d}"),
        },
        "time" => match (minutes(&text("from")), minutes(&text("to"))) {
            (Some(_), Some(_)) => {
                let days: Vec<String> = days(rule).iter().map(u32::to_string).collect();
                format!("@time:{}-{}:{}", text("from"), text("to"), days.join(""))
            }
            _ => String::new(),
        },
        w @ ("discord" | "live" | "recording") => format!("@{w}"),
        _ => text("app").to_lowercase(),
    }
}

fn days(rule: &Value) -> Vec<u32> {
    let mut v: Vec<u32> = rule["days"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|d| d.as_u64().filter(|d| *d < 7).map(|d| d as u32))
        .collect();
    v.sort_unstable();
    v.dedup();
    v
}

/// What the rule is called on screen and in the log: what it asks for, all of it.
pub fn label(rule: &Value) -> String {
    let mut all = label_of(rule);
    for c in extras(rule).filter(|c| c["not"] != true) {
        all = format!("{all} + {}", label_of(c));
    }
    all
}

fn label_of(rule: &Value) -> String {
    let text = |k: &str| rule[k].as_str().unwrap_or("").trim().to_string();
    match rule["when"].as_str().unwrap_or("") {
        "device" => text("device"),
        "time" => format!("{}–{}", text("from"), text("to")),
        "discord" => "Discord".into(),
        "live" => "OBS (live)".into(),
        "recording" => "OBS (recording)".into(),
        _ => text("app").to_lowercase(),
    }
}

/// Everything rules can look at, read once per pass.
pub struct World<'a> {
    pub now: Now,
    /// Apps running ("valorant.exe").
    pub apps: &'a std::collections::BTreeSet<String>,
    /// Audio devices Windows has working.
    pub devices: &'a [String],
    pub discord: bool,
    pub live: bool,
    pub recording: bool,
}

/// Is a rule that isn't about an app true right now? Some(day) for a time rule gives the day
/// its window began on. With more conditions all of them have to be true.
pub fn is_true(rule: &Value, w: &World) -> (bool, Option<i64>) {
    let (mut yes, mut day) = one(rule, w);
    for c in extras(rule) {
        let (also, its_day) = one(c, w);
        yes &= also != (c["not"] == true);
        if c["not"] != true {
            day = day.or(its_day);
        }
    }
    (yes, day.filter(|_| yes))
}

fn one(rule: &Value, w: &World) -> (bool, Option<i64>) {
    match rule["when"].as_str().unwrap_or("") {
        "device" => {
            let want = rule["device"].as_str().unwrap_or("");
            let there = w
                .devices
                .iter()
                .any(|d| crate::devwatch::same_device(want, d));
            (there, None)
        }
        "time" => {
            let m = |k: &str| rule[k].as_str().and_then(minutes);
            let day = match (m("from"), m("to")) {
                (Some(a), Some(b)) => window(a, b, &days(rule), w.now),
                _ => None,
            };
            (day.is_some(), day)
        }
        "discord" => (w.discord, None),
        "live" => (w.live, None),
        "recording" => (w.recording, None),
        _ => {
            let app = key_of(rule);
            (!app.is_empty() && w.apps.contains(&app), None)
        }
    }
}

/// Do any of the rules, or their extra conditions, look at this?
pub fn any(rules: &[Value], when: &str) -> bool {
    rules
        .iter()
        .any(|r| r["when"] == when || extras(r).any(|c| c["when"] == when))
}

/// Which of the rules that are on now is in charge: the highest priority, then the one that
/// started last. `active` is in the order they started.
pub fn top<'a>(active: &'a [String], priority: impl Fn(&str) -> i64) -> Option<&'a String> {
    // max_by_key keeps the last of equals.
    active.iter().max_by_key(|k| priority(k))
}

/// Is a macro's "Only if" true right now? "muted:Strip[0]", "app:discord.exe", "scene:Gaming",
/// "live"... with "!" in front for the opposite.
pub fn holds(app: &tauri::AppHandle, condition: &str) -> Result<bool, String> {
    use crate::LockExt;
    use tauri::Manager;
    let (not, what) = match condition.strip_prefix('!') {
        Some(rest) => (true, rest),
        None => (false, condition),
    };
    let (kind, of) = what.split_once(':').unwrap_or((what, ""));
    let yes = match kind {
        "muted" => {
            let vm = app.state::<crate::Vm>();
            let api = vm.api.clone().ok_or("Voicemeeter isn't running")?;
            let is = api
                .get_float(&format!("{of}.Mute"))
                .ok_or("Voicemeeter isn't running")?;
            let shown = vm.smooth.locked().is_muted(of, is != 0.0);
            shown
        }
        "app" => crate::apps::running().contains(&of.to_lowercase()),
        "scene" => crate::fades::last_scene() == of,
        "output" => {
            app.state::<crate::Vm>().last.locked()["outputProfile"].as_str() == Some(of)
        }
        "live" => crate::obs::status()["live"] == true,
        "recording" => crate::obs::status()["recording"] == true,
        "discord" => crate::discord::status()["channel"]
            .as_str()
            .is_some_and(|c| !c.is_empty()),
        "brb" => crate::brb::is_on(app),
        _ => return Err("Choose what this step should check".into()),
    };
    Ok(yes != not)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn at(h: u32, m: u32, weekday: u32) -> Now {
        Now {
            minute: h * 60 + m,
            weekday,
            day: 100,
        }
    }

    #[test]
    fn rules_can_ask_for_more_than_one_thing() {
        let apps = ["game.exe".to_string()].into();
        let w = World {
            now: at(20, 0, 1),
            apps: &apps,
            devices: &[],
            discord: true,
            live: false,
            recording: false,
        };
        let rule = |more: Value| json!({ "when": "", "app": "Game.exe", "and": more });
        assert_eq!(key(&rule(json!([]))), "game.exe");
        let r = rule(json!([{ "when": "discord" }, { "when": "live", "not": true }, { "when": "device", "device": "" }]));
        assert_eq!(key(&r), "@all:game.exe&@discord&!@live");
        assert_eq!(label(&r), "game.exe + Discord");
        assert_eq!(is_true(&r, &w), (true, None));
        assert!(!is_true(&rule(json!([{ "when": "live" }])), &w).0);
        assert!(!is_true(&rule(json!([{ "when": "discord", "not": true }])), &w).0);
        // The day comes from the hours, wherever they are in the rule.
        let hours = json!({ "when": "time", "from": "19:00", "to": "21:00" });
        assert_eq!(is_true(&rule(json!([hours])), &w), (true, Some(100)));
        assert!(any(&[r], "live"));
    }

    #[test]
    fn the_highest_priority_then_the_latest_is_in_charge() {
        let on: Vec<String> = ["a", "b", "c"].iter().map(|s| s.to_string()).collect();
        assert_eq!(top(&on, |_| 0), Some(&on[2]));
        assert_eq!(top(&on, |k| i64::from(k == "a")), Some(&on[0]));
        assert_eq!(top(&on, |k| -i64::from(k == "c")), Some(&on[1]));
        assert_eq!(top(&[], |_| 0), None);
    }

    #[test]
    fn days_are_counted() {
        assert_eq!(day_number(1970, 1, 1), 0);
        assert_eq!(day_number(2000, 3, 1), 11_017);
        assert_eq!(day_number(2026, 12, 31) + 1, day_number(2027, 1, 1));
        assert_eq!(day_number(2028, 2, 28) + 2, day_number(2028, 3, 1));
    }

    #[test]
    fn time_windows_can_cross_midnight() {
        let (from, to) = (18 * 60, 23 * 60);
        assert_eq!(window(from, to, &[], at(18, 0, 1)), Some(100));
        assert_eq!(window(from, to, &[], at(23, 0, 1)), None);
        assert_eq!(window(from, to, &[2], at(19, 0, 1)), None);
        // Friday 22:00 to 02:00: still on at 01:00 on Saturday, and not on Friday at 01:00.
        let (from, to) = (22 * 60, 2 * 60);
        assert_eq!(window(from, to, &[5], at(23, 0, 5)), Some(100));
        assert_eq!(window(from, to, &[5], at(1, 0, 6)), Some(99));
        assert_eq!(window(from, to, &[5], at(1, 0, 5)), None);
        assert_eq!(window(from, to, &[5], at(12, 0, 5)), None);
        // The same time twice is the whole day.
        assert_eq!(window(60, 60, &[], at(0, 30, 3)), Some(99));
    }

    #[test]
    fn rules_get_a_name_only_when_filled_in() {
        assert_eq!(key(&json!({ "app": " OBS64.exe " })), "obs64.exe");
        assert_eq!(key(&json!({ "when": "device", "device": "" })), "");
        assert_eq!(
            key(&json!({ "when": "device", "device": "Speakers (X)" })),
            "@device:Speakers (X)"
        );
        assert_eq!(
            key(&json!({ "when": "time", "from": "25:00", "to": "1:00" })),
            ""
        );
        assert_eq!(
            key(&json!({ "when": "time", "from": "18:00", "to": "23:30", "days": [5, 1, 5, 9] })),
            "@time:18:00-23:30:15"
        );
        assert_eq!(key(&json!({ "when": "live", "app": "x.exe" })), "@live");
    }

    #[test]
    fn conditions_are_checked() {
        let devices = vec!["Headphones (Arctis Nova Pro Wireless)".to_string()];
        let w = World {
            now: at(12, 0, 3),
            devices: &devices,
            discord: true,
            live: false,
            recording: false,
            apps: &["game.exe".to_string()].into(),
        };
        let yes = |r: Value| is_true(&r, &w).0;
        assert!(yes(
            json!({ "when": "device", "device": "Headphones (Arctis Nova Pro Wireless)" })
        ));
        assert!(!yes(
            json!({ "when": "device", "device": "Speakers (Realtek Audio)" })
        ));
        assert!(yes(json!({ "when": "discord" })));
        assert!(!yes(json!({ "when": "live" })));
        assert!(yes(
            json!({ "when": "time", "from": "11:00", "to": "13:00" })
        ));
        assert!(!yes(json!({ "app": "x.exe" })));
    }
}
