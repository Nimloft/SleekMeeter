//! Balance my mix, live: while you play, keeps each kind of sound at its distance under the
//! voices. It moves faders slowly, never further than the limit from where you left them, and
//! only while the sound is playing.
//!
//! Your own moves always count: a fader you move takes its limits along, and what you moved it
//! by is kept as your taste, so nothing creeps back. A scene starts it afresh.

use crate::vm::{Api, Layout};
use crate::{brb, chat_balance, fades, show_osd_text, LockExt, Settings, Vm};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// Quieter than this at the source is silence or noise.
const FLOOR_DB: f32 = -50.0;
/// Heard this long before it says anything about how loud it is.
const LEARN: f32 = 3.0;
/// How often a fader may move, and the most it moves then: 1 dB a second down, half that up.
const STEP: Duration = Duration::from_millis(500);
const DOWN: f32 = 0.5;
const UP: f32 = 0.25;
/// Closer than this it's left alone, so the faders aren't always moving.
const NEAR: f32 = 1.0;
/// After you move a fader it's yours for this long.
const HANDS_OFF: Duration = Duration::from_secs(4);
const LOWEST: f32 = -59.0;
const HIGHEST: f32 = 12.0;

#[derive(Clone, Copy, PartialEq, Debug)]
enum Role {
    Voice,
    Game,
    Other,
    Music,
}

impl Role {
    fn from(s: &str) -> Option<Role> {
        Some(match s {
            "voice" => Role::Voice,
            "game" => Role::Game,
            "other" => Role::Other,
            "music" => Role::Music,
            _ => return None,
        })
    }
    /// Distance to the voices; the same numbers as MIX_ROLES in 19-guides.js.
    fn under(self) -> f32 {
        match self {
            Role::Voice => 0.0,
            Role::Game => -6.0,
            Role::Other => -8.0,
            Role::Music => -12.0,
        }
    }
}

/// One input as it is right now.
struct Now {
    /// The fader, and the loudness at the source (before the fader); None while it can't be
    /// judged: muted, ducked, or held by something else.
    gain: f32,
    level: Option<f32>,
}

struct Chan {
    role: Role,
    /// Where the fader would be without live balance.
    base: f32,
    /// What live balance adds to that.
    auto: f32,
    /// How far you moved it by hand from where the roles would have it.
    taste: f32,
    /// Where the fader was before the last step, and where it went.
    from: f32,
    at: f32,
    settled: Instant,
    yours_until: Instant,
    /// Slow average of the source's power, and how long that was heard.
    power: f32,
    heard: f32,
    last_heard: Option<Instant>,
    moving: bool,
    /// Be right back or Game / Chat has it now: left alone, but where you had it is remembered.
    held: bool,
}

impl Chan {
    fn new(role: Role, gain: f32, now: Instant) -> Chan {
        Chan {
            role,
            base: gain,
            auto: 0.0,
            taste: 0.0,
            from: gain,
            at: gain,
            settled: now,
            yours_until: now,
            power: 0.0,
            heard: 0.0,
            last_heard: None,
            moving: false,
            held: false,
        }
    }
    fn loud(&self) -> f32 {
        10.0 * self.power.max(1e-9).log10()
    }
    fn known(&self) -> bool {
        self.heard >= LEARN
    }
}

struct Mix {
    chans: BTreeMap<usize, Chan>,
    /// How loud the voices are after their faders; everything else follows from this.
    anchor: Option<(Role, f32)>,
    looked: Instant,
    stepped: Instant,
}

impl Mix {
    fn new(now: Instant) -> Mix {
        Mix { chans: BTreeMap::new(), anchor: None, looked: now, stepped: now }
    }

    /// Look at every input. Returns the faders to move: (input, new level). The `held` ones come
    /// back to the level they had, live balance's part included.
    fn tick(&mut self, inputs: &[(usize, Role, Now)], held: &[usize], limit: f32, now: Instant) -> Vec<(usize, f32)> {
        let dt = now.duration_since(self.looked).as_secs_f32().min(0.5);
        self.looked = now;
        self.chans.retain(|i, c| {
            c.held = held.contains(i);
            c.moving &= !c.held;
            c.held || inputs.iter().any(|(n, ..)| n == i)
        });
        for (i, role, n) in inputs {
            let c = self.chans.entry(*i).or_insert_with(|| Chan::new(*role, n.gain, now));
            if c.role != *role {
                c.role = *role;
                c.taste = 0.0;
            }
            // Still on its way after a step, or moved by someone else?
            let (lo, hi) = if now < c.settled { (c.from.min(c.at), c.from.max(c.at)) } else { (c.at, c.at) };
            if n.gain < lo - 0.3 || n.gain > hi + 0.3 {
                let by = n.gain - c.at;
                c.base += by;
                c.taste += by;
                (c.from, c.at) = (n.gain, n.gain);
                c.yours_until = now + HANDS_OFF;
                c.moving = false;
            }
            let Some(level) = n.level.filter(|l| *l > FLOOR_DB) else { continue };
            // Averaged over what was heard so far, then over the last ten seconds or so.
            c.heard = (c.heard + dt).min(600.0);
            c.last_heard = Some(now);
            let share = (dt / c.heard.min(10.0)).min(1.0);
            c.power += (10f32.powf(level / 10.0) - c.power) * share;
        }
        if now.duration_since(self.stepped) < STEP {
            return Vec::new();
        }
        let dt = now.duration_since(self.stepped).as_secs_f32().min(2.0);
        self.stepped = now;
        let Some(anchor) = self.settle_anchor(dt) else { return Vec::new() };
        let mut out = Vec::new();
        for (i, c) in self.chans.iter_mut().filter(|(_, c)| !c.held) {
            let playing = c.last_heard.is_some_and(|t| now.duration_since(t) < Duration::from_secs(1));
            if !c.known() || !playing || now < c.yours_until || c.at <= LOWEST {
                c.moving = false;
                continue;
            }
            let want = (anchor + c.role.under() + c.taste - c.loud() - c.base).clamp(-limit, limit);
            // A smaller limit than before counts straight away.
            let off = want - c.auto;
            if off.abs() < if c.moving { 0.2 } else { NEAR } && c.auto.abs() <= limit {
                c.moving = false;
                continue;
            }
            let to = (c.at + off.clamp(-DOWN, UP)).clamp(LOWEST, HIGHEST);
            if (to - c.at).abs() < 0.05 {
                c.moving = false;
                continue;
            }
            c.moving = true;
            c.auto += to - c.at;
            (c.from, c.at) = (c.at, to);
            c.settled = now + STEP + Duration::from_millis(400);
            out.push((*i, to));
        }
        out
    }

    /// The voices' loudness where you put them, drifting along slowly. Without a voice it's
    /// worked out from the game, then other sound, then music, so the mix stays as loud as it is.
    fn settle_anchor(&mut self, dt: f32) -> Option<f32> {
        let (role, now) = [Role::Voice, Role::Game, Role::Other, Role::Music].into_iter().find_map(|r| {
            let all: Vec<f32> = self.chans.values().filter(|c| !c.held && c.role == r && c.known() && c.at > LOWEST).map(|c| c.loud() + c.base - c.taste - r.under()).collect();
            (!all.is_empty()).then(|| (r, all.iter().sum::<f32>() / all.len() as f32))
        })?;
        let next = match self.anchor {
            Some((r, was)) if r == role => was + (now - was) * (dt / 30.0),
            _ => now,
        };
        self.anchor = Some((role, next));
        Some(next)
    }

    /// Where the faders go when it ends.
    fn back(&self) -> Vec<(usize, f32)> {
        self.chans.iter().filter(|(_, c)| !c.held && c.auto.abs() > 0.05).map(|(i, c)| (*i, (c.at - c.auto).clamp(-60.0, HIGHEST))).collect()
    }
}

static MIX: Mutex<Option<Mix>> = Mutex::new(None);
static QUITTING: AtomicBool = AtomicBool::new(false);

struct Cfg {
    limit: f32,
    roles: BTreeMap<usize, Role>,
}

fn cfg(app: &AppHandle) -> Option<Cfg> {
    let state = app.state::<Settings>();
    let s = state.0.locked();
    let l = &s["liveMix"];
    (l["on"] == true).then(|| Cfg {
        limit: l["limit"].as_f64().unwrap_or(6.0).clamp(1.0, 12.0) as f32,
        roles: l["roles"]
            .as_object()
            .into_iter()
            .flatten()
            .filter_map(|(k, v)| Some((chat_balance::index(k, "Strip")?, Role::from(v.as_str()?)?)))
            .collect(),
    })
}

/// From the meter loop, about ten times a second or more.
pub fn tick(app: &AppHandle, api: &Api, layout: &Layout) {
    let now = Instant::now();
    let mut mix = MIX.locked();
    if mix.as_ref().is_some_and(|m| now.duration_since(m.looked) < Duration::from_millis(90)) {
        return;
    }
    if QUITTING.load(Ordering::SeqCst) {
        return;
    }
    let Some(c) = cfg(app) else {
        if let Some(m) = mix.take() {
            for (i, to) in m.back() {
                let _ = fades::glide_over(app, api, &format!("Strip[{i}]"), to, 800);
            }
        }
        return;
    };
    // Loading a scene sets every fader: start again from there.
    if fades::scene_arriving() {
        *mix = None;
        return;
    }
    let m = mix.get_or_insert_with(|| Mix::new(now));
    let held = chat_balance::holding(app);
    let away = brb::is_on(app);
    let (mut inputs, mut left) = (Vec::new(), Vec::new());
    for (&i, &role) in c.roles.iter().filter(|(i, _)| **i < layout.strips()) {
        let key = format!("Strip[{i}]");
        let Some(actual) = api.get_float(&format!("{key}.Gain")).filter(|v| v.is_finite()) else { return };
        let (gain, busy) = {
            let vm = app.state::<Vm>();
            let smooth = vm.smooth.locked();
            (smooth.current(&key, actual, now), smooth.is_managed(&key))
        };
        // Held somewhere on purpose: not a level you chose, and not one to work with.
        if held.contains(&key) || away {
            left.push(i);
            continue;
        }
        let level = (!busy && !api.get_bool(&format!("{key}.Mute")) && actual > LOWEST).then(|| api.strip_level(layout, i) - actual);
        inputs.push((i, role, Now { gain, level }));
    }
    for (i, to) in m.tick(&inputs, &left, c.limit, now) {
        let key = format!("Strip[{i}]");
        if let Err(e) = fades::glide_over(app, api, &key, to, STEP.as_millis() as u64) {
            log_warn!("Live balance: {key} wasn't moved: {e}");
        }
    }
}

/// Whether live balance moved this input a moment ago, so the volume overlay stays away.
pub fn moved(strip: usize) -> bool {
    MIX.locked().as_ref().and_then(|m| m.chans.get(&strip)).is_some_and(|c| c.auto != 0.0 && Instant::now() < c.settled + Duration::from_secs(1))
}

/// `{ on, channels: { "Strip[0]": { by, heard, moving } } }`: `by` is what it adds, in dB.
pub fn status(app: &AppHandle) -> Value {
    let on = app.state::<Settings>().0.locked()["liveMix"]["on"] == true;
    let mix = MIX.locked();
    let channels: serde_json::Map<String, Value> = mix
        .iter()
        .flat_map(|m| &m.chans)
        .filter(|(_, c)| !c.held)
        .map(|(i, c)| (format!("Strip[{i}]"), json!({ "by": (c.auto * 10.0).round() / 10.0, "heard": c.known(), "moving": c.moving })))
        .collect();
    json!({ "on": on, "channels": channels })
}

/// On or off, from a shortcut, the Stream Deck, a phone or chat.
pub fn toggle(app: &AppHandle) -> Result<bool, String> {
    let on = {
        let st = app.state::<Settings>();
        let mut s = st.0.locked();
        let on = s["liveMix"]["on"] != true;
        if on && !s["liveMix"]["roles"].as_object().is_some_and(|r| !r.is_empty()) {
            return Err("Set up live balance first: Balance my mix → Keep it balanced while I play".into());
        }
        s["liveMix"]["on"] = json!(on);
        crate::save_soon(app);
        let _ = app.emit("settings-changed", s.clone());
        on
    };
    show_osd_text(app, "Live balance", if on { "On" } else { "Off" }, on, "mic");
    Ok(on)
}

/// Voicemeeter went away: what it knew is gone.
pub fn forget() {
    *MIX.locked() = None;
}

/// Sleekmeeter closes: the faders go back to where you left them.
pub fn release(app: &AppHandle, api: Option<&Api>) {
    QUITTING.store(true, Ordering::SeqCst);
    if let (Some(m), Some(api)) = (MIX.locked().take(), api) {
        for (i, to) in m.back() {
            let _ = fades::set_float(app, api, &format!("Strip[{i}].Gain"), to);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Inputs that play at a steady source loudness, on faders that go where they're told.
    struct Rig {
        mix: Mix,
        at: Instant,
        gains: Vec<f32>,
        roles: Vec<Role>,
        limit: f32,
    }
    impl Rig {
        fn new(list: &[(Role, f32)]) -> Rig {
            let at = Instant::now();
            Rig { mix: Mix::new(at), at, gains: list.iter().map(|x| x.1).collect(), roles: list.iter().map(|x| x.0).collect(), limit: 6.0 }
        }
        /// The biggest single step, in dB.
        fn play(&mut self, levels: &[f32], secs: f32) -> f32 {
            let mut most = 0f32;
            for _ in 0..(secs * 10.0) as usize {
                self.at += Duration::from_millis(100);
                let inputs: Vec<_> = (0..self.gains.len()).map(|i| (i, self.roles[i], Now { gain: self.gains[i], level: Some(levels[i]) })).collect();
                for (i, to) in self.mix.tick(&inputs, &[], self.limit, self.at) {
                    most = most.max((to - self.gains[i]).abs());
                    self.gains[i] = to;
                }
            }
            most
        }
        fn close(&self, i: usize, want: f32) {
            assert!((self.gains[i] - want).abs() <= NEAR + 0.05, "input {i} is at {}, not {want}", self.gains[i]);
        }
    }

    #[test]
    fn everything_ends_up_at_its_distance_under_the_voice() {
        let mut r = Rig::new(&[(Role::Voice, 0.0), (Role::Game, 0.0), (Role::Music, -10.0)]);
        let step = r.play(&[-20.0, -22.0, -20.0], 40.0);
        r.close(0, 0.0);
        r.close(1, -4.0); // -22 - 4 = -26: 6 under the voice
        r.close(2, -12.0);
        assert!(step <= DOWN + 0.001, "gently: {step}");
    }

    #[test]
    fn never_further_than_the_limit() {
        let mut r = Rig::new(&[(Role::Voice, 0.0), (Role::Game, 0.0)]);
        r.play(&[-30.0, -8.0], 60.0);
        assert!((r.gains[1] + 6.0).abs() < 0.3, "{}", r.gains[1]);
        assert_eq!(r.mix.back(), [(1, 0.0)], "and it knows the way back");
    }

    #[test]
    fn breaks_dont_add_up_past_the_limit() {
        let mut r = Rig::new(&[(Role::Voice, 0.0), (Role::Game, 0.0)]);
        for _ in 0..4 {
            r.play(&[-30.0, -8.0], 40.0);
            // Be right back takes both for a while and puts them back where they were.
            for _ in 0..50 {
                r.at += Duration::from_millis(100);
                assert!(r.mix.tick(&[], &[0, 1], r.limit, r.at).is_empty());
                assert!(r.mix.back().is_empty(), "not while something else has them");
            }
        }
        r.play(&[-30.0, -8.0], 40.0);
        assert!((r.gains[1] + 6.0).abs() < 0.3, "{}", r.gains[1]);
        assert_eq!(r.mix.back(), [(1, 0.0)], "still knows where you had it");
    }

    #[test]
    fn silence_moves_nothing() {
        let mut r = Rig::new(&[(Role::Voice, 0.0), (Role::Music, 0.0)]);
        r.play(&[-20.0, -80.0], 30.0);
        assert_eq!(r.gains, [0.0, 0.0]);
    }

    #[test]
    fn your_own_move_stays() {
        let mut r = Rig::new(&[(Role::Voice, 0.0), (Role::Game, -4.0)]);
        r.play(&[-20.0, -22.0], 20.0);
        let before = r.gains[1];
        r.gains[1] += 5.0;
        r.play(&[-20.0, -22.0], 40.0);
        r.close(1, before + 5.0);
        // The game gets 4 dB louder: it's brought down by that from where you like it.
        r.play(&[-20.0, -18.0], 60.0);
        r.close(1, before + 1.0);
        // The voice moved by hand doesn't take the rest along.
        let game = r.gains[1];
        r.gains[0] += 3.0;
        r.play(&[-20.0, -18.0], 90.0);
        r.close(0, 3.0);
        r.close(1, game);
    }

    #[test]
    fn without_a_voice_it_stays_as_loud_as_it_is() {
        let mut r = Rig::new(&[(Role::Game, -3.0), (Role::Music, -3.0)]);
        r.play(&[-20.0, -20.0], 40.0);
        r.close(0, -3.0);
        r.close(1, -9.0);
    }
}
