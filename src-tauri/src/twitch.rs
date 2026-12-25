//! Twitch chat commands.
//!
//! Sleekmeeter joins your channel's chat as a silent, anonymous viewer (no sign-in, nothing is
//! ever posted) and watches for the commands you set up, like `!brb` or `!sound airhorn`.
//! A command only runs when it comes from someone you allow: just you, you and your mods, or
//! everyone. Chat text is never run as anything else: only a command you added can do something.
//!
//! Channel point rewards: a reward that asks the viewer to type something shows up in chat
//! with the reward's id, so Sleekmeeter can play a sound (or run any other action) for it.
//! Rewards without text never reach chat, so they can't be used. Anyone who redeems a reward
//! can run it (they paid for it), with the same wait between runs as commands.
//!
//! Subs, gifted subs, raids and bits show up in chat too, and can run an action each. YouTube
//! chat (chat.rs) hands what it reads to the same commands and events.

use crate::LockExt;

use crate::{actions, Settings};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const SERVER: &str = "irc.chat.twitch.tv:6667";
const RETRY: Duration = Duration::from_secs(5);

static STATUS: Mutex<Value> = Mutex::new(Value::Null);
/// The last channel point redemption seen in chat, so Settings can add it as a reward:
/// `{ id, user, text, at }` (`at` in ms since 1970, to tell a new one from an old one).
static REWARD: Mutex<Value> = Mutex::new(Value::Null);

/// When each command, reward and event last ran, over all chats.
static RAN: Mutex<Option<HashMap<String, Instant>>> = Mutex::new(None);
/// The last thing chat ran, for Settings.
static LAST: Mutex<String> = Mutex::new(String::new());

/// May this run again yet? Counts as running when it may.
fn ready(key: &str, wait: f64) -> bool {
    let mut ran = RAN.locked();
    let ran = ran.get_or_insert_with(HashMap::new);
    if ran.get(key).is_some_and(|at| at.elapsed().as_secs_f64() < wait) {
        return false;
    }
    ran.insert(key.to_string(), Instant::now());
    true
}

fn idle(message: &str) -> Value {
    json!({ "connected": false, "message": message, "last": "" })
}

pub fn status() -> Value {
    let s = STATUS.locked().clone();
    let mut s = if s.is_null() { idle("Off") } else { s };
    s["reward"] = REWARD.locked().clone();
    s["last"] = json!(LAST.locked().clone());
    s["sites"] = crate::chat::status();
    s
}

/// Something about chat changed: tell the window.
pub fn changed(app: &AppHandle) {
    let _ = app.emit("twitch-status", status());
}

fn note(app: &AppHandle, ran: Option<String>) {
    if let Some(ran) = ran {
        *LAST.locked() = ran;
        changed(app);
    }
}

fn publish(app: &AppHandle, v: Value) {
    *STATUS.locked() = v;
    changed(app);
}

#[derive(PartialEq, Clone)]
struct Cfg {
    on: bool,
    channel: String,
}

/// Lower case, no #, only letters, digits and underscores (what Twitch channel names allow).
fn clean_channel(s: &str) -> String {
    s.trim()
        .trim_start_matches('#')
        .to_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
        .take(25)
        .collect()
}

fn cfg(app: &AppHandle) -> Cfg {
    let state = app.state::<Settings>();
    let s = state.0.locked();
    let t = &s["twitch"];
    let c = Cfg {
        on: t["on"].as_bool().unwrap_or(false),
        channel: clean_channel(t["channel"].as_str().unwrap_or("")),
    };
    c
}

pub struct Chat {
    pub name: String,
    pub broadcaster: bool,
    pub moderator: bool,
    pub text: String,
    /// The channel point reward this message redeems ("" for a normal message).
    pub reward: String,
}

/// Something that happened on the channel: "sub", "gift" (how many), "raid" (viewers), "cheer"
/// (bits) or "superchat" (money, in the viewer's currency).
#[derive(Debug, PartialEq)]
pub struct Event {
    pub kind: &'static str,
    pub name: String,
    pub amount: f64,
}

fn tag<'a>(line: &'a str, name: &str) -> &'a str {
    line.strip_prefix('@')
        .and_then(|l| l.split(' ').next())
        .into_iter()
        .flat_map(|t| t.split(';'))
        .find_map(|t| t.split_once('=').filter(|(k, _)| *k == name))
        .map(|(_, v)| v)
        .unwrap_or("")
}

/// A sub, gift or raid (USERNOTICE), or the bits on a chat message.
fn parse_event(line: &str) -> Option<Event> {
    let number = |n: &str| tag(line, n).parse::<f64>().ok().filter(|n| *n > 0.0);
    let (kind, amount) = if line.contains(" PRIVMSG ") {
        ("cheer", number("bits")?)
    } else {
        match tag(line, "msg-id") {
            "sub" | "resub" => ("sub", 1.0),
            "subgift" => ("gift", 1.0),
            "submysterygift" => ("gift", number("msg-param-mass-gift-count").unwrap_or(1.0)),
            "raid" => ("raid", number("msg-param-viewerCount").unwrap_or(1.0)),
            _ => return None,
        }
    };
    let name = [tag(line, "display-name"), tag(line, "login"), "Someone"]
        .into_iter()
        .find(|n| !n.is_empty())?;
    Some(Event {
        kind,
        name: name.chars().take(30).collect(),
        amount,
    })
}

/// A gift of many subs is announced once, then once more for each viewer who got one: those
/// belong to the first and don't count again.
#[derive(Default)]
struct Gifts(HashMap<String, (f64, Option<Instant>)>);

impl Gifts {
    fn counts(&mut self, line: &str, e: &Event) -> bool {
        if e.kind != "gift" {
            return true;
        }
        let who = tag(line, "login").to_string();
        if tag(line, "msg-id") == "submysterygift" {
            let left = self.0.entry(who).or_default();
            *left = (left.0 + e.amount, Some(Instant::now()));
            return true;
        }
        match self.0.get_mut(&who) {
            Some((left, Some(at))) if *left >= 1.0 && at.elapsed() < Duration::from_secs(120) => {
                *left -= 1.0;
                false
            }
            _ => true,
        }
    }
}

/// Of the actions set up for events, the ones this event runs: those asking for the most it
/// reaches, so 100 viewers can get a bigger sound than 10.
fn event_actions(list: &Value, e: &Event) -> Vec<(usize, Value)> {
    let min = |x: &Value| x["min"].as_f64().unwrap_or(0.0);
    let fits: Vec<(usize, &Value)> = list
        .as_array()
        .into_iter()
        .flatten()
        .enumerate()
        .filter(|(_, x)| x["event"] == e.kind && min(x) <= e.amount)
        .collect();
    let most = fits.iter().map(|(_, x)| min(x)).fold(0.0, f64::max);
    fits.into_iter()
        .filter(|(_, x)| min(x) == most)
        .map(|(i, x)| (i, x.clone()))
        .collect()
}

pub fn event(app: &AppHandle, e: &Event) {
    let (actions, wait) = {
        let state = app.state::<Settings>();
        let s = state.0.locked();
        let t = &s["twitch"];
        (
            event_actions(&t["events"], e),
            t["cooldown"].as_f64().unwrap_or(3.0).clamp(0.0, 600.0),
        )
    };
    for (i, a) in actions {
        if !ready(&format!("event:{i}:{}", e.kind), wait) {
            continue;
        }
        let action = a["action"].as_str().unwrap_or("");
        log_info!("Chat: {} by {} ({}) runs {action}", e.kind, e.name, e.amount);
        if let Err(err) = actions::perform(app, action, a["target"].as_str().unwrap_or("")) {
            log_warn!("Chat event {}: {err}", e.kind);
        }
        let label = match e.kind {
            "sub" => "Sub",
            "gift" => "Gifted subs",
            "raid" => "Raid",
            "cheer" => "Bits",
            _ => "Super Chat",
        };
        note(app, Some(format!("{label} · {}", e.name)));
    }
}

/// Run the command a chat message starts with, from any chat.
pub fn command(app: &AppHandle, c: &Chat) {
    let ran = handle(app, c);
    note(app, ran);
}

/// Pick a chat message apart: `@tags :nick!nick@nick.tmi.twitch.tv PRIVMSG #chan :text`.
fn parse_message(line: &str) -> Option<Chat> {
    let (tags, rest) = match line.strip_prefix('@') {
        Some(r) => r.split_once(' ')?,
        None => ("", line),
    };
    let (head, text) = rest.split_once(" PRIVMSG ")?;
    let text = text.split_once(" :")?.1.to_string();
    let nick = head.trim_start_matches(':').split('!').next()?.to_string();
    let mut name = nick;
    let (mut broadcaster, mut moderator) = (false, false);
    let mut reward = String::new();
    for tag in tags.split(';') {
        let Some((k, v)) = tag.split_once('=') else {
            continue;
        };
        match k {
            "display-name" if !v.is_empty() => name = v.to_string(),
            "mod" => moderator = v == "1",
            "badges" => {
                broadcaster = v.split(',').any(|b| b.starts_with("broadcaster/"));
            }
            "custom-reward-id" => {
                reward = v
                    .chars()
                    .filter(|c| c.is_ascii_alphanumeric() || *c == '-')
                    .take(64)
                    .collect()
            }
            _ => {}
        }
    }
    Some(Chat {
        name: name.chars().take(30).collect(),
        broadcaster,
        moderator: moderator || broadcaster,
        text,
        reward,
    })
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// A channel point redemption: run the reward's action, if one is set up for it.
fn handle_reward(app: &AppHandle, c: &Chat) -> Option<String> {
    let text: String = c.text.trim().chars().take(100).collect();
    *REWARD.locked() =
        json!({ "id": c.reward, "user": c.name, "text": text, "at": now_ms() });
    let (found, cooldown) = {
        let state = app.state::<Settings>();
        let s = state.0.locked();
        let t = &s["twitch"];
        let hit = t["rewards"].as_array().and_then(|list| {
            list.iter()
                .find(|x| x["id"].as_str() == Some(c.reward.as_str()))
                .cloned()
        });
        (hit, t["cooldown"].as_f64().unwrap_or(3.0).clamp(0.0, 600.0))
    };
    let Some(reward) = found else {
        return Some(format!("an unknown reward · {}", c.name));
    };
    let key = format!("reward:{}", c.reward);
    if !ready(&key, cooldown) {
        return None;
    }
    let action = reward["action"].as_str().unwrap_or("").to_string();
    let label = reward["name"].as_str().unwrap_or("A reward").to_string();
    // No fixed target: use what the viewer typed, like a sound's name.
    let fixed = reward["target"].as_str().unwrap_or("").to_string();
    let target = if fixed.is_empty() { text } else { fixed };
    log_info!("Twitch: {} redeemed {label} ({action})", c.name);
    if let Err(e) = actions::perform(app, &action, &target) {
        log_warn!("Twitch reward {label}: {e}");
    }
    Some(format!("{label} · {}", c.name))
}

fn allowed(who: &str, c: &Chat) -> bool {
    match who {
        "everyone" => true,
        "broadcaster" => c.broadcaster,
        _ => c.moderator,
    }
}

/// Run the command a chat message starts with, if there is one set up for it.
fn handle(app: &AppHandle, c: &Chat) -> Option<String> {
    let mut words = c.text.trim().splitn(2, char::is_whitespace);
    let first = words.next()?.to_lowercase();
    let arg = words.next().unwrap_or("").trim().to_string();
    if !first.starts_with('!') {
        return None;
    }
    let (found, cooldown, who) = {
        let state = app.state::<Settings>();
        let s = state.0.locked();
        let t = &s["twitch"];
        let hit = t["commands"].as_array().and_then(|list| {
            list.iter()
                .find(|x| {
                    x["cmd"]
                        .as_str()
                        .map(|n| n.trim().to_lowercase() == first)
                        .unwrap_or(false)
                })
                .cloned()
        });
        (
            hit,
            t["cooldown"].as_f64().unwrap_or(3.0).clamp(0.0, 600.0),
            t["who"].as_str().unwrap_or("mods").to_string(),
        )
    };
    let command = found?;
    if !allowed(&who, c) || !ready(&first, cooldown) {
        return None;
    }
    let action = command["action"].as_str().unwrap_or("").to_string();
    // A command with no fixed target uses what was typed after it: "!sound airhorn".
    let fixed = command["target"].as_str().unwrap_or("").to_string();
    let target = if fixed.is_empty() { arg } else { fixed };
    log_info!("Twitch: {} ran {first} ({action})", c.name);
    if let Err(e) = actions::perform(app, &action, &target) {
        log_warn!("Twitch {first}: {e}");
    }
    Some(format!("{first} · {}", c.name))
}

fn connect(channel: &str) -> Result<TcpStream, String> {
    let addr = SERVER
        .to_socket_addrs()
        .map_err(|e| format!("Couldn't find Twitch: {e}"))?
        .next()
        .ok_or("Couldn't find Twitch")?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(8))
        .map_err(|e| format!("Couldn't reach Twitch chat: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(5)));
    // An anonymous "justinfan" login can read chat but never post.
    let hello = format!(
        "CAP REQ :twitch.tv/tags twitch.tv/commands\r\nPASS SCHMOOPIIE\r\nNICK justinfan48213\r\nJOIN #{channel}\r\n"
    );
    stream
        .write_all(hello.as_bytes())
        .map_err(|e| format!("Couldn't join chat: {e}"))?;
    Ok(stream)
}

/// Twitch sends something at least every five minutes. After this long without a word it's asked
/// whether it's still there, and has to answer within ANSWER.
const QUIET: Duration = Duration::from_secs(180);
const ANSWER: Duration = Duration::from_secs(30);


#[derive(Debug, PartialEq)]
enum Line {
    Fine,
    Ask,
    Dead,
}

/// What to do after hearing nothing for `quiet`, having `asked` already or not.
fn line_check(quiet: Duration, asked: bool) -> Line {
    if quiet >= QUIET + ANSWER {
        Line::Dead
    } else if quiet >= QUIET && !asked {
        Line::Ask
    } else {
        Line::Fine
    }
}

/// One connection, until it drops or the settings change.
fn session(app: &AppHandle, c: &Cfg) -> Result<(), String> {
    let stream = connect(&c.channel)?;
    let mut writer = stream.try_clone().map_err(|e| e.to_string())?;
    let mut reader = BufReader::new(stream);
    let mut buf: Vec<u8> = Vec::new();
    let mut gifts = Gifts::default();
    let mut joined = false;
    let mut heard = Instant::now();
    let mut asked = false;
    publish(
        app,
        json!({ "connected": false, "message": "Joining chat…", "last": "" }),
    );
    loop {
        if cfg(app) != *c {
            return Ok(());
        }
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) => return Err("Twitch closed the connection".into()),
            Ok(_) if buf.ends_with(b"\n") => {}
            Ok(_) => continue,
            Err(e)
                if matches!(
                    e.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                // A connection can die without either end being told (sleep, a router restart).
                match line_check(heard.elapsed(), asked) {
                    Line::Fine => {}
                    Line::Ask => {
                        asked = true;
                        writer
                            .write_all(b"PING :sleekmeeter\r\n")
                            .map_err(|e| format!("Lost the Twitch chat connection: {e}"))?;
                    }
                    Line::Dead => {
                        return Err("Lost the Twitch chat connection: no answer".into())
                    }
                }
                continue;
            }
            Err(e) => return Err(format!("Lost the Twitch chat connection: {e}")),
        }
        heard = Instant::now();
        asked = false;
        let line = String::from_utf8_lossy(&buf).trim_end().to_string();
        buf.clear();
        if line.starts_with("PING") {
            let _ = writer.write_all(b"PONG :tmi.twitch.tv\r\n");
        } else if line.contains(" PRIVMSG ") {
            if let Some(chat) = parse_message(&line) {
                if chat.reward.is_empty() {
                    command(app, &chat);
                } else {
                    let ran = handle_reward(app, &chat);
                    note(app, ran);
                }
            }
            if let Some(e) = parse_event(&line) {
                event(app, &e);
            }
        } else if line.contains(" USERNOTICE ") {
            if let Some(e) = parse_event(&line).filter(|e| gifts.counts(&line, e)) {
                event(app, &e);
            }
        } else if !joined && line.contains(" 366 ") {
            joined = true;
            publish(
                app,
                json!({ "connected": true, "message": format!("In #{} chat", c.channel) }),
            );
        } else if line.contains(" NOTICE ") && line.to_lowercase().contains("login") {
            return Err("Twitch refused the connection".into());
        }
    }
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last_error = String::new();
        loop {
            let c = cfg(&app);
            if !c.on || c.channel.is_empty() {
                let msg = if c.on {
                    "Enter your channel name"
                } else {
                    "Off"
                };
                if status()["message"] != json!(msg) {
                    publish(&app, idle(msg));
                }
                last_error.clear();
                std::thread::sleep(Duration::from_secs(2));
                continue;
            }
            let message = match session(&app, &c) {
                Ok(()) => String::new(),
                Err(e) => e,
            };
            if message.is_empty() {
                continue;
            }
            if message != last_error {
                log_warn!("Twitch: {message}");
                last_error = message.clone();
            }
            publish(&app, idle(&message));
            std::thread::sleep(RETRY);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_chat_message_with_badges() {
        let line = "@badges=moderator/1,subscriber/6;display-name=SomeMod;mod=1 :somemod!somemod@somemod.tmi.twitch.tv PRIVMSG #me :!brb now";
        let c = parse_message(line).unwrap();
        assert_eq!(c.name, "SomeMod");
        assert!(c.moderator && !c.broadcaster);
        assert_eq!(c.text, "!brb now");
        assert!(allowed("mods", &c));
        assert!(!allowed("broadcaster", &c));
    }

    #[test]
    fn a_long_name_in_any_script_is_cut_between_letters() {
        let long = "配信者".repeat(12);
        let c = parse_message(&format!(
            "@display-name={long} :a!a@a.tmi.twitch.tv PRIVMSG #me :hi"
        ))
        .unwrap();
        assert_eq!(c.name, long.chars().take(30).collect::<String>());
    }

    #[test]
    fn a_silent_connection_is_asked_once_and_then_given_up() {
        let s = Duration::from_secs;
        assert_eq!(line_check(s(179), false), Line::Fine);
        assert_eq!(line_check(s(181), false), Line::Ask);
        assert_eq!(line_check(s(182), true), Line::Fine);
        assert_eq!(line_check(s(211), true), Line::Dead);
    }

    #[test]
    fn the_broadcaster_counts_as_a_mod() {
        let line =
            "@badges=broadcaster/1;display-name=Me :me!me@me.tmi.twitch.tv PRIVMSG #me :hello";
        let c = parse_message(line).unwrap();
        assert!(c.broadcaster && c.moderator);
    }

    #[test]
    fn viewers_are_only_allowed_when_everyone_is() {
        let c = parse_message(":v!v@v.tmi.twitch.tv PRIVMSG #me :!brb").unwrap();
        assert!(!allowed("mods", &c));
        assert!(allowed("everyone", &c));
    }

    #[test]
    fn reads_a_channel_point_redemption() {
        let line = "@badges=;custom-reward-id=27c8e486-a386-40cc-9a4b-dbb5cf01e439;display-name=Viewer :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #me :airhorn";
        let c = parse_message(line).unwrap();
        assert_eq!(c.reward, "27c8e486-a386-40cc-9a4b-dbb5cf01e439");
        assert_eq!(c.text, "airhorn");
        let plain = parse_message(":v!v@v.tmi.twitch.tv PRIVMSG #me :hi").unwrap();
        assert!(plain.reward.is_empty());
    }

    #[test]
    fn subs_gifts_raids_and_bits_are_events() {
        let notice = |tags: &str| format!("@{tags} :tmi.twitch.tv USERNOTICE #me :hello");
        let e = |tags: &str| parse_event(&notice(tags)).map(|e| (e.kind, e.amount, e.name));
        assert_eq!(e("display-name=Ann;login=ann;msg-id=resub"), Some(("sub", 1.0, "Ann".into())));
        assert_eq!(
            e("display-name=;login=raider;msg-id=raid;msg-param-viewerCount=42"),
            Some(("raid", 42.0, "raider".into()))
        );
        assert_eq!(e("login=a;msg-id=announcement"), None);
        let bits = "@bits=100;display-name=V :v!v@v.tmi.twitch.tv PRIVMSG #me :cheer100";
        assert_eq!(parse_event(bits).unwrap().kind, "cheer");
        assert!(parse_event(":v!v@v.tmi.twitch.tv PRIVMSG #me :hi").is_none());

        // Five gifted at once count as one event of five, not six.
        let mut g = Gifts::default();
        let mut counts = |tags: &str| {
            let l = notice(tags);
            g.counts(&l, &parse_event(&l).unwrap())
        };
        assert!(counts("login=a;msg-id=submysterygift;msg-param-mass-gift-count=2"));
        assert!(!counts("login=a;msg-id=subgift"));
        assert!(counts("login=b;msg-id=subgift"));
        assert!(!counts("login=a;msg-id=subgift"));
        assert!(counts("login=a;msg-id=subgift"));
    }

    #[test]
    fn the_biggest_amount_reached_runs() {
        let list = json!([
            { "event": "raid", "min": 1, "target": "small" },
            { "event": "raid", "min": 50, "target": "big" },
            { "event": "sub", "target": "sub" },
        ]);
        let run = |kind, amount| {
            let e = Event { kind, name: "x".into(), amount };
            event_actions(&list, &e)
                .iter()
                .map(|(_, a)| a["target"].as_str().unwrap().to_string())
                .collect::<Vec<_>>()
        };
        assert_eq!(run("raid", 10.0), ["small"]);
        assert_eq!(run("raid", 50.0), ["big"]);
        assert_eq!(run("sub", 1.0), ["sub"]);
        assert!(run("gift", 1.0).is_empty());
    }

    #[test]
    fn channel_names_are_cleaned() {
        assert_eq!(clean_channel("  #MyChannel_1 "), "mychannel_1");
        assert_eq!(clean_channel("a b/c"), "abc");
    }
}
