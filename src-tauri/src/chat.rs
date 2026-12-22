//! YouTube chat: the same commands and events as Twitch chat (twitch.rs), read only.
//!
//! It uses the official live chat API with an API key you make yourself (free). A key can read
//! public chats without anyone signing in. Each look costs 5 of the key's 10,000 free units a
//! day, so chat is read every 8 seconds: about four hours of streaming a day.
//!
//! Kick isn't here: it has no way for an app on a PC to read chat (its events only go to web
//! servers), and the undocumented feed its website uses turns other apps away.

use crate::twitch::{self, Chat, Event};
use crate::{LockExt, Settings};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

const YOUTUBE: &str = "https://youtube.googleapis.com/youtube/v3";
/// How often YouTube chat is read, at least (YouTube can ask for longer).
const LOOK: Duration = Duration::from_secs(8);
/// How often to look for a live stream while there is none.
const FIND: Duration = Duration::from_secs(120);

static STATUS: Mutex<[Option<Value>; 1]> = Mutex::new([None]);
const SITES: [&str; 1] = ["youtube"];

/// `{ youtube: { connected, message } }`, part of the chat status for Settings.
pub fn status() -> Value {
    let s = STATUS.locked();
    let one = |i: usize| {
        s[i].clone()
            .unwrap_or_else(|| json!({ "connected": false, "message": "Off" }))
    };
    json!({ "youtube": one(0) })
}

fn say(app: &AppHandle, site: usize, connected: bool, message: &str) {
    let v = json!({ "connected": connected, "message": message });
    let mut s = STATUS.locked();
    if s[site].as_ref() == Some(&v) {
        return;
    }
    s[site] = Some(v);
    drop(s);
    twitch::changed(app);
}

#[derive(Clone, PartialEq)]
struct Cfg {
    on: bool,
    channel: String,
    key: String,
}

fn cfg(app: &AppHandle, site: usize) -> Cfg {
    let state = app.state::<Settings>();
    let s = state.0.locked();
    let c = &s[SITES[site]];
    Cfg {
        on: c["on"] == true,
        channel: c["channel"].as_str().unwrap_or("").trim().into(),
        key: c["key"].as_str().unwrap_or("").trim().into(),
    }
}

/// Wait, but not past a change of the settings. True when they changed.
fn pause(app: &AppHandle, site: usize, c: &Cfg, time: Duration) -> bool {
    let end = Instant::now() + time;
    while Instant::now() < end {
        if cfg(app, site) != *c {
            return true;
        }
        std::thread::sleep(Duration::from_millis(400));
    }
    false
}

pub fn spawn(app: AppHandle) {
    for site in 0..SITES.len() {
        let app = app.clone();
        std::thread::spawn(move || run(app, site));
    }
}

fn run(app: AppHandle, site: usize) {
    let mut last_error = String::new();
    loop {
        let c = cfg(&app, site);
        let missing = match site {
            _ if !c.on => "Off",
            _ if c.key.is_empty() => "Enter your API key",
            _ if c.channel.is_empty() => "Enter your channel name",
            _ => "",
        };
        if !missing.is_empty() {
            say(&app, site, false, missing);
            last_error.clear();
            let mut gen = crate::settings::generation();
            if cfg(&app, site) == c {
                crate::settings::wait_changed(&mut gen, Duration::from_secs(10));
            }
            continue;
        }
        let result = youtube(&app, &c);
        if let Err((message, wait)) = result {
            if message != last_error {
                log_warn!("{}: {message}", SITES[site]);
                last_error = message.clone();
            }
            say(&app, site, false, &message);
            pause(&app, site, &c, wait);
        }
    }
}

type Failed = (String, Duration);

fn get(url: &str, key: Option<&str>) -> Result<Value, (u16, Value)> {
    let mut r = ureq::get(url)
        .timeout(Duration::from_secs(12))
        .set("User-Agent", "Sleekmeeter")
        .set("Accept", "application/json");
    if let Some(k) = key {
        r = r.set("X-Goog-Api-Key", k);
    }
    let read = |r: ureq::Response| {
        r.into_string()
            .ok()
            .and_then(|t| serde_json::from_str::<Value>(&t).ok())
            .unwrap_or(Value::Null)
    };
    match r.call() {
        Ok(r) => Ok(read(r)),
        Err(ureq::Error::Status(code, r)) => Err((code, read(r))),
        Err(_) => Err((0, Value::Null)),
    }
}

/* ---------------- YouTube ---------------- */

/// What was typed as the channel: a stream's link or id, a channel's id, or its @name.
#[derive(Debug, PartialEq)]
enum Place {
    Video(String),
    Channel(String),
    Handle(String),
}

fn place(text: &str) -> Place {
    let t = text.trim();
    let id = |s: &str| -> String {
        s.chars()
            .take_while(|c| c.is_ascii_alphanumeric() || "-_.".contains(*c))
            .collect()
    };
    for mark in ["watch?v=", "&v=", "youtu.be/", "/live/"] {
        if let Some((_, v)) = t.split_once(mark) {
            return Place::Video(id(v));
        }
    }
    let c = t.split_once("/channel/").map(|(_, c)| id(c));
    if let Some(c) = c.or_else(|| (t.len() == 24 && t.starts_with("UC")).then(|| id(t))) {
        return Place::Channel(c);
    }
    let name = t.rsplit_once('@').map(|(_, n)| n).unwrap_or(t);
    Place::Handle(format!(
        "@{}",
        name.chars()
            .take_while(|c| c.is_alphanumeric() || "-_.".contains(*c))
            .collect::<String>()
    ))
}

/// Letters outside plain ASCII in a channel's @name, written for a web address.
fn escape(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn youtube_error((code, v): (u16, Value)) -> Failed {
    let reason = v["error"]["errors"][0]["reason"].as_str().unwrap_or("");
    let detail = v["error"]["details"][0]["reason"].as_str().unwrap_or("");
    let min = |m: u64| Duration::from_secs(m * 60);
    match (code, reason) {
        (0, _) => ("Couldn't reach YouTube".into(), Duration::from_secs(15)),
        (_, "quotaExceeded" | "dailyLimitExceeded") => (
            "Your API key's free use for today is used up. It starts again at midnight Pacific time"
                .into(),
            min(30),
        ),
        (_, "rateLimitExceeded") => ("YouTube asked for a pause".into(), min(1)),
        (_, "accessNotConfigured") => (
            "Turn on YouTube Data API v3 for your key's project in Google Cloud".into(),
            min(2),
        ),
        (_, "liveChatEnded" | "liveChatNotFound" | "liveChatDisabled") => {
            ("The stream's chat has ended".into(), FIND)
        }
        (400 | 401 | 403, _) if detail == "API_KEY_INVALID" || code == 401 => {
            ("YouTube doesn't accept that API key".into(), min(2))
        }
        _ => (format!("YouTube answered with error {code}"), min(1)),
    }
}

/// The chat of the stream that's live now, if there is one.
fn live_chat(c: &Cfg) -> Result<Option<String>, Failed> {
    let ask = |path: String| get(&format!("{YOUTUBE}/{path}"), Some(&c.key)).map_err(youtube_error);
    let (ids, exact) = match place(&c.channel) {
        Place::Video(id) => (id, true),
        other => {
            let uploads = match other {
                // A channel's list of uploads has the channel's id with UU for UC.
                Place::Channel(id) => format!("UU{}", id.get(2..).unwrap_or("")),
                Place::Handle(h) => {
                    let v = ask(format!(
                        "channels?part=contentDetails&forHandle={}",
                        escape(&h)
                    ))?;
                    v["items"][0]["contentDetails"]["relatedPlaylists"]["uploads"]
                        .as_str()
                        .ok_or((format!("YouTube has no channel called {h}"), FIND))?
                        .to_string()
                }
                Place::Video(_) => String::new(),
            };
            let v = ask(format!(
                "playlistItems?part=contentDetails&maxResults=10&playlistId={}",
                escape(&uploads)
            ))?;
            let ids: Vec<&str> = v["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|i| i["contentDetails"]["videoId"].as_str())
                .collect();
            (ids.join(","), false)
        }
    };
    if ids.is_empty() {
        return Ok(None);
    }
    let v = ask(format!("videos?part=liveStreamingDetails&id={ids}"))?;
    Ok(pick_live(&v, exact))
}

/// `exact`: one stream was named, so its chat counts before it starts too.
fn pick_live(v: &Value, exact: bool) -> Option<String> {
    v["items"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|i| &i["liveStreamingDetails"])
        .filter(|d| exact || d["actualStartTime"].is_string())
        .find_map(|d| d["activeLiveChatId"].as_str().map(String::from))
}

enum Said {
    Chat(Chat),
    Event(Event),
}

/// One item of YouTube's chat.
fn youtube_item(i: &Value) -> Option<Said> {
    let (s, a) = (&i["snippet"], &i["authorDetails"]);
    let name: String = a["displayName"]
        .as_str()
        .unwrap_or("")
        .trim_start_matches('@')
        .chars()
        .take(30)
        .collect();
    let event = |kind: &'static str, amount: f64| {
        Some(Said::Event(Event {
            kind,
            name: name.clone(),
            amount,
        }))
    };
    match s["type"].as_str()? {
        "textMessageEvent" => {
            let broadcaster = a["isChatOwner"] == true;
            Some(Said::Chat(Chat {
                name,
                broadcaster,
                moderator: broadcaster || a["isChatModerator"] == true,
                text: s["textMessageDetails"]["messageText"]
                    .as_str()
                    .or(s["displayMessage"].as_str())?
                    .to_string(),
                reward: String::new(),
            }))
        }
        "newSponsorEvent" | "memberMilestoneChatEvent" => event("sub", 1.0),
        "membershipGiftingEvent" => event(
            "gift",
            s["membershipGiftingDetails"]["giftMembershipsCount"]
                .as_f64()
                .unwrap_or(1.0),
        ),
        kind @ ("superChatEvent" | "superStickerEvent") => {
            let d = &s[if kind == "superChatEvent" {
                "superChatDetails"
            } else {
                "superStickerDetails"
            }];
            // Sent as text or as a number, in millionths.
            let micros = d["amountMicros"]
                .as_str()
                .and_then(|n| n.parse::<f64>().ok())
                .or(d["amountMicros"].as_f64())
                .unwrap_or(0.0);
            event("superchat", micros / 1e6)
        }
        _ => None,
    }
}

fn act(app: &AppHandle, said: Said) {
    match said {
        Said::Chat(c) => twitch::command(app, &c),
        Said::Event(e) => twitch::event(app, &e),
    }
}

/// One stream's chat, until it ends or the settings change.
fn youtube(app: &AppHandle, c: &Cfg) -> Result<(), Failed> {
    let Some(chat) = live_chat(c)? else {
        return Err(("Waiting for your stream to start".into(), FIND));
    };
    let mut page = String::new();
    loop {
        let v = get(
            &format!(
                "{YOUTUBE}/liveChat/messages?part=snippet,authorDetails&maxResults=2000&liveChatId={}&pageToken={}",
                escape(&chat),
                escape(&page)
            ),
            Some(&c.key),
        )
        .map_err(youtube_error)?;
        if cfg(app, 0) != *c {
            return Ok(());
        }
        // The first page is what was said before Sleekmeeter joined.
        if !page.is_empty() {
            for said in v["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(youtube_item)
            {
                act(app, said);
            }
        }
        if v["offlineAt"].is_string() {
            return Err(("The stream's chat has ended".into(), FIND));
        }
        say(app, 0, true, "In your stream's chat");
        page = v["nextPageToken"].as_str().unwrap_or("").to_string();
        let wait = Duration::from_millis(v["pollingIntervalMillis"].as_u64().unwrap_or(0));
        if pause(app, 0, c, wait.clamp(LOOK, FIND)) {
            return Ok(());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_what_was_typed() {
        let v = |s: &str| Place::Video(s.into());
        assert_eq!(
            place("https://www.youtube.com/watch?v=jfKfPfyJRdk&t=1"),
            v("jfKfPfyJRdk")
        );
        assert_eq!(place("https://youtu.be/jfKfPfyJRdk"), v("jfKfPfyJRdk"));
        assert_eq!(place("youtube.com/live/jfKfPfyJRdk?si=x"), v("jfKfPfyJRdk"));
        let ch = "UCSJ4gkVC6NrvII8umztf0Ow";
        assert_eq!(place(ch), Place::Channel(ch.into()));
        assert_eq!(
            place(&format!("https://www.youtube.com/channel/{ch}/live")),
            Place::Channel(ch.into())
        );
        let h = Place::Handle("@LofiGirl".into());
        assert_eq!(place("https://www.youtube.com/@LofiGirl/streams"), h);
        assert_eq!(place(" LofiGirl "), h);
        assert_eq!(escape("@a b"), "%40a%20b");
    }

    #[test]
    fn only_a_running_stream_counts() {
        let v = json!({ "items": [
            {}, { "liveStreamingDetails": { "activeLiveChatId": "planned" } },
            { "liveStreamingDetails": { "activeLiveChatId": "now", "actualStartTime": "2026-12-22T10:00:00Z" } } ] });
        assert_eq!(pick_live(&v, false).as_deref(), Some("now"));
        assert_eq!(pick_live(&v, true).as_deref(), Some("planned"));
    }

    #[test]
    fn reads_youtube_items() {
        let msg = json!({ "snippet": { "type": "textMessageEvent", "textMessageDetails": { "messageText": "!brb" } },
            "authorDetails": { "displayName": "@me", "isChatOwner": false, "isChatModerator": true } });
        let Some(Said::Chat(c)) = youtube_item(&msg) else {
            panic!()
        };
        assert!(c.moderator && !c.broadcaster && c.text == "!brb" && c.name == "me");
        let sc = json!({ "snippet": { "type": "superChatEvent", "superChatDetails": { "amountMicros": "1750000" } },
            "authorDetails": { "displayName": "x" } });
        let Some(Said::Event(e)) = youtube_item(&sc) else {
            panic!()
        };
        assert_eq!((e.kind, e.amount), ("superchat", 1.75));
        let gift = json!({ "snippet": { "type": "membershipGiftingEvent", "membershipGiftingDetails": { "giftMembershipsCount": 5 } } });
        let Some(Said::Event(e)) = youtube_item(&gift) else {
            panic!()
        };
        assert_eq!((e.kind, e.amount), ("gift", 5.0));
        assert!(youtube_item(&json!({ "snippet": { "type": "tombstone" } })).is_none());
    }
}
