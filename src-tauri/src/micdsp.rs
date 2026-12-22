//! Two small mic fixes that need no model and add no delay: taking out mains hum, and softening
//! harsh "s" sounds (a de-esser). Both run in the mic clean-up worker (micfx.rs) on mono frames.

use serde_json::{json, Value};

/// Hum's overtones that get a notch each: the mains frequency and the next five.
const HARMONICS: usize = 6;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Config {
    pub hum: bool,
    /// Mains frequency: 50 Hz in most of the world, 60 Hz in the Americas and parts of Asia.
    pub hum_hz: u32,
    pub deess: bool,
    /// 0 to 1: how far an "s" is turned down, up to 15 dB.
    pub deess_amount: f32,
    /// Where "s" starts, in Hz.
    pub deess_hz: f32,
}

impl Config {
    /// From a mic's chain: `hum: { on, hz }`, `deess: { on, amount, hz }`.
    pub fn from_json(chain: &Value) -> Config {
        let num = |v: &Value, or: f64, lo: f64, hi: f64| {
            v.as_f64()
                .filter(|v| v.is_finite())
                .unwrap_or(or)
                .clamp(lo, hi) as f32
        };
        let (h, d) = (&chain["hum"], &chain["deess"]);
        Config {
            hum: h["on"] == true,
            hum_hz: if h["hz"].as_u64() == Some(60) { 60 } else { 50 },
            deess: d["on"] == true,
            deess_amount: num(&d["amount"], 50.0, 0.0, 100.0) / 100.0,
            deess_hz: num(&d["hz"], 5500.0, 3000.0, 10_000.0),
        }
    }

    /// The two settings as a chain keeps them, tidied up (for mic presets from someone else).
    pub fn to_json(&self) -> (Value, Value) {
        (
            json!({ "on": self.hum, "hz": self.hum_hz }),
            json!({ "on": self.deess, "amount": (self.deess_amount * 100.0).round(), "hz": self.deess_hz.round() }),
        )
    }

    pub fn on(&self) -> bool {
        self.hum || self.deess
    }

    /// For the status line: "hum removal and de-esser".
    pub fn words(&self) -> Vec<String> {
        let mut v = Vec::new();
        if self.hum {
            v.push("hum removal".to_string());
        }
        if self.deess {
            v.push("de-esser".to_string());
        }
        v
    }
}

/// A second-order filter (transposed direct form II), in f64 so narrow low notches stay exact.
#[derive(Clone, Default)]
struct Biquad {
    b: [f64; 3],
    a: [f64; 2],
    z: [f64; 2],
}

impl Biquad {
    fn new(b: [f64; 3], a0: f64, a: [f64; 2]) -> Biquad {
        Biquad {
            b: b.map(|v| v / a0),
            a: a.map(|v| v / a0),
            z: [0.0; 2],
        }
    }

    fn notch(rate: f64, hz: f64, q: f64) -> Biquad {
        let w = std::f64::consts::TAU * hz / rate;
        let (sin, cos) = w.sin_cos();
        let alpha = sin / (2.0 * q);
        Biquad::new(
            [1.0, -2.0 * cos, 1.0],
            1.0 + alpha,
            [-2.0 * cos, 1.0 - alpha],
        )
    }

    fn low_pass(rate: f64, hz: f64) -> Biquad {
        let w = std::f64::consts::TAU * hz.min(rate * 0.45) / rate;
        let (sin, cos) = w.sin_cos();
        let alpha = sin / std::f64::consts::SQRT_2;
        let b = (1.0 - cos) / 2.0;
        Biquad::new([b, 1.0 - cos, b], 1.0 + alpha, [-2.0 * cos, 1.0 - alpha])
    }

    fn high_pass(rate: f64, hz: f64) -> Biquad {
        let w = std::f64::consts::TAU * hz.min(rate * 0.45) / rate;
        let (sin, cos) = w.sin_cos();
        let alpha = sin / std::f64::consts::SQRT_2;
        let b = (1.0 + cos) / 2.0;
        Biquad::new([b, -(1.0 + cos), b], 1.0 + alpha, [-2.0 * cos, 1.0 - alpha])
    }

    fn run(&mut self, x: f64) -> f64 {
        let y = self.b[0] * x + self.z[0];
        self.z[0] = self.b[1] * x - self.a[0] * y + self.z[1];
        self.z[1] = self.b[2] * x - self.a[1] * y;
        y
    }
}

pub struct MicDsp {
    cfg: Config,
    notches: Vec<Biquad>,
    /// The voice in two bands that add up to an even response (a Linkwitz-Riley crossover:
    /// each filter twice).
    below: [Biquad; 2],
    above: [Biquad; 2],
    /// Average level of the "s" band and of the whole voice.
    high: f64,
    all: f64,
    gain: f64,
    fast: f64,
    attack: f64,
    release: f64,
}

impl MicDsp {
    pub fn new(cfg: &Config, rate: u32) -> MicDsp {
        let r = rate.max(8000) as f64;
        // How much of the way to go per sample to get there in about `ms`.
        let step = |ms: f64| 1.0 - (-1.0 / (r * ms / 1000.0)).exp();
        MicDsp {
            notches: if cfg.hum {
                (1..=HARMONICS)
                    // Wider in proportion lower down, where mains drifts and hum is loudest.
                    .map(|h| Biquad::notch(r, (cfg.hum_hz * h as u32) as f64, 8.0 + 4.0 * h as f64))
                    .collect()
            } else {
                Vec::new()
            },
            below: std::array::from_fn(|_| Biquad::low_pass(r, cfg.deess_hz as f64)),
            above: std::array::from_fn(|_| Biquad::high_pass(r, cfg.deess_hz as f64)),
            cfg: cfg.clone(),
            high: 0.0,
            all: 0.0,
            gain: 1.0,
            fast: step(3.0),
            attack: step(1.0),
            release: step(60.0),
        }
    }

    /// Before anything else on the mic: hum only gets harder to find later.
    pub fn hum(&mut self, audio: &mut [f32]) {
        if self.notches.is_empty() {
            return;
        }
        for s in audio {
            let mut x = if s.is_finite() { *s as f64 } else { 0.0 };
            for n in &mut self.notches {
                x = n.run(x);
            }
            *s = x as f32;
        }
    }

    /// Turn the top of the voice down while it's most of what there is, which is what an "s" is.
    pub fn deess(&mut self, audio: &mut [f32]) {
        if !self.cfg.deess {
            return;
        }
        let floor = 10f64.powf(-15.0 * self.cfg.deess_amount as f64 / 20.0);
        for s in audio {
            let x = if s.is_finite() { *s as f64 } else { 0.0 };
            let lo = self.below.iter_mut().fold(x, |v, f| f.run(v));
            let hi = self.above.iter_mut().fold(x, |v, f| f.run(v));
            self.high += (hi * hi - self.high) * self.fast;
            self.all += (x * x - self.all) * self.fast;
            // The share of the sound above the split: vowels are far below 0.2, "s" well above.
            let share = if self.all > 1e-7 {
                (self.high / self.all).clamp(0.0, 1.0)
            } else {
                0.0
            };
            let how = ((share - 0.2) / 0.4).clamp(0.0, 1.0);
            let want = 1.0 + (floor - 1.0) * how;
            let step = if want < self.gain {
                self.attack
            } else {
                self.release
            };
            self.gain += (want - self.gain) * step;
            // Only what's above the split is turned down.
            *s = (lo + self.gain * hi) as f32;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const RATE: u32 = 48_000;

    fn tone(hz: f32, secs: f32) -> Vec<f32> {
        (0..(RATE as f32 * secs) as usize)
            .map(|i| 0.3 * (i as f32 / RATE as f32 * hz * std::f32::consts::TAU).sin())
            .collect()
    }

    /// Level change in dB over the last quarter, once the filters have settled.
    fn change(before: &[f32], after: &[f32]) -> f32 {
        let rms = |v: &[f32]| {
            let v = &v[v.len() * 3 / 4..];
            (v.iter().map(|s| s * s).sum::<f32>() / v.len() as f32).sqrt()
        };
        20.0 * (rms(after) / rms(before)).max(1e-6).log10()
    }

    fn run(cfg: &Config, hz: f32) -> f32 {
        let before = tone(hz, 2.0);
        let mut after = before.clone();
        let mut d = MicDsp::new(cfg, RATE);
        for f in after.chunks_mut(480) {
            d.hum(f);
            d.deess(f);
        }
        change(&before, &after)
    }

    #[test]
    fn hum_goes_and_the_voice_stays() {
        let c = Config::from_json(&json!({ "hum": { "on": true, "hz": 60 } }));
        assert!(c.on() && c.hum_hz == 60);
        for hz in [60.0, 120.0, 180.0, 360.0] {
            assert!(run(&c, hz) < -30.0, "{hz} Hz: {}", run(&c, hz));
        }
        for hz in [90.0, 210.0, 1000.0, 5000.0] {
            assert!(run(&c, hz).abs() < 1.5, "{hz} Hz: {}", run(&c, hz));
        }
    }

    #[test]
    fn s_sounds_are_turned_down_and_vowels_are_not() {
        let c = Config::from_json(&json!({ "deess": { "on": true, "amount": 100 } }));
        let s = run(&c, 8000.0);
        assert!((-16.0..-10.0).contains(&s), "{s}");
        assert!(run(&c, 500.0).abs() < 0.3);
        let half = Config::from_json(&json!({ "deess": { "on": true, "amount": 40 } }));
        assert!(run(&half, 8000.0) > s + 5.0);
        let off = Config::from_json(&json!({ "deess": { "on": true, "amount": 0 } }));
        assert!(run(&off, 8000.0).abs() < 0.1);
    }

    #[test]
    fn nothing_on_changes_nothing() {
        let c = Config::from_json(&json!({}));
        assert!(!c.on() && c.words().is_empty());
        let mut a = vec![0.1, f32::NAN, -0.2];
        MicDsp::new(&c, RATE).hum(&mut a);
        assert_eq!((a[0], a[2]), (0.1, -0.2));
    }
}
