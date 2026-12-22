//! What can start a "Switch automatically" rule besides an app: an audio device connecting, a
//! time of day, joining a Discord voice channel, OBS going live or recording.
//!
//! main.rs already works with the set of running apps ("valorant.exe"). Each of these is given
//! a name of its own there ("@discord"), present while the thing is true, so one piece of code
//! handles every kind: what starts first, what goes back when it ends.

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

/// What the rule is called on screen and in the log.
pub fn label(rule: &Value) -> String {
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
    /// Audio devices Windows has working.
    pub devices: &'a [String],
    pub discord: bool,
    pub live: bool,
    pub recording: bool,
}

/// Is a rule that isn't about an app true right now? Some(day) for a time rule gives the day
/// its window began on.
pub fn is_true(rule: &Value, w: &World) -> (bool, Option<i64>) {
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
        _ => (false, None),
    }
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
