//! One slider between two outputs, such as headphones on A1 and speakers on A2. It only ever
//! turns one of them down; the centre is the volume each had. The app, shortcuts and the Stream
//! Deck share it.
//!
//! Scenes, the sleep timer and people move the same faders. When the output that's turned down
//! was moved by something else, that volume counts and the slider is back at the centre, so an
//! old volume never comes back.

use crate::LockExt;

use crate::chat_balance::{index, near, target_levels};
use crate::{api, fades, sleeptimer, vm::Api, Layout, Settings, SettingsDirty, Vm};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

/// The two outputs ("Bus[0]"): `a` is on the left of the slider, `b` on the right.
#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
pub struct Selection {
    a: String,
    b: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
struct Balance {
    selection: Selection,
    edition: i32,
    /// -100 (only `a`) to 100 (only `b`), never 0.
    position: i32,
    centre: [f32; 2],
    applied: [f32; 2],
}

impl Balance {
    /// Whether the output it turned down is still where it was put.
    fn holds(&self, now: [f32; 2]) -> bool {
        let quiet = if self.position > 0 { 0 } else { 1 };
        near(now[quiet], self.applied[quiet])
    }

    /// The volumes the centre stands for: its own, or the current one where a fader was moved.
    fn centre(&self, now: [f32; 2]) -> [f32; 2] {
        std::array::from_fn(|i| {
            if near(now[i], self.applied[i]) {
                self.centre[i]
            } else {
                now[i]
            }
        })
    }
}

static LIVE: Mutex<Option<Balance>> = Mutex::new(None);

fn load(app: &AppHandle, live: &mut Option<Balance>) {
    if live.is_none() {
        *live =
            serde_json::from_value(app.state::<Settings>().0.locked()["outputBalanceLive"].clone())
                .ok();
    }
}

fn remember(app: &AppHandle, live: &Option<Balance>) {
    app.state::<Settings>().0.locked()["outputBalanceLive"] = json!(live);
    app.state::<SettingsDirty>().0.store(true, Ordering::SeqCst);
}

/// The volume each output was set to, not where ducking or a mute fade has it right now.
fn levels(app: &AppHandle, api: &Api, s: &Selection) -> Result<[f32; 2], String> {
    let read = |key: &str| {
        let actual = api
            .get_float(&format!("{key}.Gain"))
            .filter(|v| v.is_finite())
            .ok_or_else(|| format!("Voicemeeter did not report {key}."))?;
        let vm = app.state::<Vm>();
        let level = vm.smooth.locked().current(key, actual, Instant::now());
        Ok::<f32, String>(level)
    };
    Ok([read(&s.a)?, read(&s.b)?])
}

/// The sleep timer is turning outputs down, and puts them back by itself.
fn fading() -> bool {
    sleeptimer::status()["fading"] == true
}

fn summary(live: &Option<Balance>) -> Value {
    match live {
        Some(b) => json!({ "position": b.position, "levels": b.applied,
            "selection": b.selection, "edition": b.edition }),
        None => json!({ "position": 0 }),
    }
}

/// `{ position, levels, selection, edition }`, only `position` (0) at the centre.
pub fn status(app: &AppHandle) -> Value {
    let mut live = LIVE.locked();
    load(app, &mut live);
    if let Some(b) = live.as_ref() {
        let vm = app.state::<Vm>();
        if let Ok(api) = api(&vm) {
            // Not forgotten here, only in `change`: Voicemeeter may just be starting.
            let moved = api.edition().is_some_and(|e| e != b.edition)
                || (api.edition().is_some()
                    && !fading()
                    && levels(app, api, &b.selection).is_ok_and(|now| !b.holds(now)));
            if moved {
                return summary(&None);
            }
        }
    }
    summary(&live)
}

fn check(s: &Selection, layout: &Layout) -> Result<(), String> {
    for key in [&s.a, &s.b] {
        index(key, "Bus")
            .filter(|&i| i < layout.hw_buses)
            .ok_or("Choose two hardware outputs, such as A1 and A2.")?;
    }
    if s.a == s.b {
        return Err("Choose two different outputs.".into());
    }
    Ok(())
}

/// Move the slider to `amount`, or by `amount` with `relative`. No selection means the live one,
/// then the saved one.
pub fn change(
    app: &AppHandle,
    selection: Option<Selection>,
    amount: i32,
    relative: bool,
) -> Result<Value, String> {
    let vm = app.state::<Vm>();
    let api = api(&vm)?;
    let edition = api
        .edition()
        .ok_or("Start Voicemeeter to balance two outputs.")?;
    if edition < 2 {
        return Err("This needs Voicemeeter Banana or Potato".into());
    }
    if fading() {
        return Err("The sleep timer is turning your sound down. Stop it first.".into());
    }
    let layout = Layout::for_edition(edition);
    let mut live = LIVE.locked();
    load(app, &mut live);
    // Another edition, or something else moved the output that was turned down: start over.
    let over = match live.as_ref() {
        Some(b) => b.edition != edition || !b.holds(levels(app, api, &b.selection)?),
        None => false,
    };
    let before = live.clone();
    if over {
        *live = None;
        remember(app, &live);
    }
    let selection = match (selection, live.as_ref()) {
        (Some(s), _) => s,
        (None, Some(b)) => b.selection.clone(),
        (None, None) => {
            serde_json::from_value(app.state::<Settings>().0.locked()["outputBalance"].clone())
                .map_err(|_| "Open Output balance and choose your two outputs.")?
        }
    };
    check(&selection, &layout)?;
    if live.as_ref().is_some_and(|b| b.selection != selection) {
        return Err("Restore centre before choosing other outputs.".into());
    }
    let from = live.as_ref().map_or(0, |b| b.position);
    let position = if relative { from + amount } else { amount }.clamp(-100, 100);
    if position == 0 && live.is_none() {
        let value = summary(&live);
        if before.is_some() {
            let _ = app.emit("output-balance", &value);
        }
        return Ok(value);
    }
    let current = levels(app, api, &selection)?;
    let centre = live.as_ref().map_or(current, |b| b.centre(current));
    let next = target_levels(centre, position);
    let write = |targets: [f32; 2]| -> Result<(), String> {
        for ((key, target), now) in [&selection.a, &selection.b]
            .into_iter()
            .zip(targets)
            .zip(current)
        {
            // The other output stays untouched, so a fade on it carries on.
            if (target - now).abs() > 0.005 || targets == current {
                fades::set_float(app, api, &format!("{key}.Gain"), target)?;
            }
        }
        Ok(())
    };
    write(next).inspect_err(|_| {
        let _ = write(current);
    })?;
    // Voicemeeter reports a new volume a moment after it's set.
    for _ in 0..12 {
        if let Ok(actual) = levels(app, api, &selection) {
            if actual.iter().zip(next).all(|(&a, b)| near(a, b)) {
                *live = (position != 0).then_some(Balance {
                    selection,
                    edition,
                    position,
                    centre,
                    applied: actual,
                });
                remember(app, &live);
                let mut value = summary(&live);
                value["levels"] = json!(actual);
                let _ = app.emit("output-balance", &value);
                return Ok(value);
            }
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let _ = write(current);
    Err("Voicemeeter did not confirm the new volume. Try again.".into())
}

/// For the Stream Deck: `{ available, set, position, a, b }`.
pub fn api_state(app: &AppHandle, edition: i64) -> Value {
    let now = status(app);
    let saved = app.state::<Settings>().0.locked()["outputBalance"].clone();
    let picked = if now["selection"].is_object() {
        &now["selection"]
    } else {
        &saved
    };
    let set = serde_json::from_value::<Selection>(picked.clone())
        .is_ok_and(|s| check(&s, &Layout::for_edition(edition as i32)).is_ok());
    json!({ "available": edition >= 2, "set": edition >= 2 && set, "position": now["position"],
        "a": picked["a"], "b": picked["b"] })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pick(a: &str, b: &str) -> Selection {
        Selection {
            a: a.into(),
            b: b.into(),
        }
    }

    fn balance(position: i32, centre: [f32; 2]) -> Balance {
        Balance {
            selection: pick("Bus[0]", "Bus[1]"),
            edition: 3,
            position,
            centre,
            applied: target_levels(centre, position),
        }
    }

    #[test]
    fn turns_down_only_the_side_you_move_away_from() {
        assert_eq!(balance(-50, [-10.0, -6.0]).applied, [-10.0, -21.0]);
        assert_eq!(balance(50, [-10.0, -6.0]).applied, [-25.0, -6.0]);
        assert_eq!(balance(-100, [0.0, 0.0]).applied, [0.0, -60.0]);
    }

    #[test]
    fn centre_puts_back_your_own_volumes() {
        for position in [-100, -35, 20, 100] {
            let b = balance(position, [-10.0, -6.0]);
            assert!(b.holds(b.applied));
            assert_eq!(target_levels(b.centre(b.applied), 0), [-10.0, -6.0]);
        }
    }

    #[test]
    fn a_moved_fader_never_gets_its_old_volume_back() {
        // Speakers (right) turned down to -21; a scene or a hand then puts them at -30.
        let b = balance(-50, [-10.0, -6.0]);
        let now = [-10.0, -30.0];
        assert!(!b.holds(now), "the slider is back at the centre");
        assert_eq!(b.centre(now), now);
        // Moving the output that isn't turned down keeps the balance, with its new volume.
        let now = [-14.0, -21.0];
        assert!(b.holds(now));
        assert_eq!(b.centre(now), [-14.0, -6.0]);
    }

    #[test]
    fn needs_two_different_hardware_outputs() {
        let banana = Layout::for_edition(2);
        assert!(check(&pick("Bus[0]", "Bus[2]"), &banana).is_ok());
        assert!(check(&pick("Bus[0]", "Bus[0]"), &banana).is_err());
        assert!(check(&pick("Bus[0]", "Bus[3]"), &banana).is_err(), "B1");
        assert!(check(&pick("Bus[0]", "Bus[4]"), &Layout::for_edition(3)).is_ok());
        assert!(check(&pick("Bus[0]", ""), &banana).is_err());
    }
}
