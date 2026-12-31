/* Sleekmeeter mixer UI, part 15 of 20: The equalizer: Voicemeeter's parametric EQ on outputs (Banana and Potato) and Potato's hardware inputs, EQ presets and imports.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- the filters ---------- */
// Voicemeeter's EQ has 6 bands on each of 8 speaker channels. A band's type is a number.
const EQ_TYPES = [["0", "Bell"], ["1", "Notch"], ["2", "Band pass"], ["3", "Low pass"], ["4", "High pass"], ["5", "Low shelf"], ["6", "High shelf"]];
const EQ_PEAK = 0, EQ_NOTCH = 1, EQ_BANDPASS = 2, EQ_LOWPASS = 3, EQ_HIGHPASS = 4, EQ_LOWSHELF = 5, EQ_HIGHSHELF = 6;
const EQ_BANDS = 6, EQ_SPEAKERS = 8, EQ_FIELDS = ["on", "type", "f", "gain", "q"];
const EQ_LIMITS = { f: [20, 20000], gain: [-12, 12], q: [1, 100], trim: [-24, 24], delay: [0, 500] };
const EQ_FLAT_HZ = [50, 200, 800, 2000, 8000, 12000]; // where Voicemeeter starts its bands
const eqClamp = (key, v) => Math.min(EQ_LIMITS[key][1], Math.max(EQ_LIMITS[key][0], v));
const eqHasGain = (type) => type === EQ_PEAK || type === EQ_LOWSHELF || type === EQ_HIGHSHELF;
// Voicemeeter's shelves, low pass and high pass have one fixed shape: Q does nothing on them.
const eqHasQ = (type) => type === EQ_PEAK || type === EQ_NOTCH || type === EQ_BANDPASS;
// Voicemeeter's Q isn't the one other equalizers use. Measured on Voicemeeter Potato 3.1.3.4
// (tests/live.mjs checks it): a band is twice as wide as its number says, and a bell wider still the
// more it turns up or down. These turn its Q into the usual one (Equalizer APO, AutoEq) and back.
const eqQScale = (type, gain) => 2 * (type === EQ_PEAK ? Math.pow(10, Math.abs(gain) / 40) : 1);
const eqUsualQ = (b) => (eqHasQ(b.type) ? b.q / eqQScale(b.type, b.gain) : Math.SQRT1_2);
const eqVoicemeeterQ = (type, gain, q) => (eqHasQ(type) ? q * eqQScale(type, gain) : 1);
const eqFlat = () => EQ_FLAT_HZ.map((f) => ({ on: true, type: EQ_PEAK, f, gain: 0, q: 3 }));

// What one band does at one frequency, in dB (the usual biquad formulas at 48 kHz). "q" is the
// usual Q, for a filter from elsewhere.
function eqBandDb(b, hz, q = eqUsualQ(b)) {
  if (!b.on || (eqHasGain(b.type) && !b.gain)) return 0;
  const w0 = 2 * Math.PI * Math.min(b.f, 23000) / 48000, cos = Math.cos(w0), sin = Math.sin(w0);
  const A = Math.pow(10, b.gain / 40), alpha = sin / (2 * q), r = 2 * Math.sqrt(A) * alpha;
  const [b0, b1, b2, a0, a1, a2] = b.type === EQ_NOTCH ? [1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha]
    : b.type === EQ_BANDPASS ? [alpha, 0, -alpha, 1 + alpha, -2 * cos, 1 - alpha]
    : b.type === EQ_LOWPASS ? [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, -2 * cos, 1 - alpha]
    : b.type === EQ_HIGHPASS ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha]
    : b.type === EQ_LOWSHELF ? [A * (A + 1 - (A - 1) * cos + r), 2 * A * (A - 1 - (A + 1) * cos), A * (A + 1 - (A - 1) * cos - r),
      A + 1 + (A - 1) * cos + r, -2 * (A - 1 + (A + 1) * cos), A + 1 + (A - 1) * cos - r]
    : b.type === EQ_HIGHSHELF ? [A * (A + 1 + (A - 1) * cos + r), -2 * A * (A - 1 + (A + 1) * cos), A * (A + 1 + (A - 1) * cos - r),
      A + 1 - (A - 1) * cos + r, 2 * (A - 1 - (A + 1) * cos), A + 1 - (A - 1) * cos - r]
    : [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
  const w = 2 * Math.PI * hz / 48000, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w);
  const num = (b0 + b1 * c1 + b2 * c2) ** 2 + (b1 * s1 + b2 * s2) ** 2;
  const den = (a0 + a1 * c1 + a2 * c2) ** 2 + (a1 * s1 + a2 * s2) ** 2;
  return 10 * Math.log10(Math.max(1e-9, num / den));
}
const EQ_CURVE = Array.from({ length: 241 }, (_, i) => 20 * Math.pow(1000, i / 240));
const eqCurve = (bands) => EQ_CURVE.map((hz) => bands.reduce((sum, b) => sum + eqBandDb(b, hz), 0));
// How far down the trim has to go so no frequency ends up louder than it came in.
const eqSafeTrim = (bands) => { const top = Math.max(...eqCurve(bands)); return top > 0.05 ? -Math.min(24, Math.ceil(top * 10) / 10) : 0; };

/* ---------- presets and imports ---------- */
const eqBand = (type, f, gain, q = 1) => ({ on: true, type, f, gain, q });
// The same with the usual Q.
const eqUsualBand = (type, f, gain, q = 1) => eqBand(type, f, gain, Math.round(eqClamp("q", eqVoicemeeterQ(type, gain, q)) * 100) / 100);
const eqFill = (bands) => [...bands, ...eqFlat().slice(bands.length)].slice(0, EQ_BANDS);
const EQ_BUILT_IN = [
  ["Flat", []],
  ["Bass boost", [eqUsualBand(EQ_LOWSHELF, 90, 6), eqUsualBand(EQ_PEAK, 300, -1.5)]],
  ["Less boom", [eqUsualBand(EQ_PEAK, 120, -3), eqUsualBand(EQ_PEAK, 220, -4, 1.4)]],
  ["Voice clarity", [eqUsualBand(EQ_HIGHPASS, 80, 0), eqUsualBand(EQ_PEAK, 250, -3, 1.2), eqUsualBand(EQ_PEAK, 3200, 3.5), eqUsualBand(EQ_HIGHSHELF, 10000, 2)]],
  ["Footsteps", [eqUsualBand(EQ_LOWSHELF, 110, -6), eqUsualBand(EQ_PEAK, 320, -2), eqUsualBand(EQ_PEAK, 2500, 4), eqUsualBand(EQ_PEAK, 5000, 3, 1.4)]],
  ["Warmer", [eqUsualBand(EQ_LOWSHELF, 160, 3), eqUsualBand(EQ_HIGHSHELF, 6000, -3)]],
  ["Brighter", [eqUsualBand(EQ_PEAK, 3500, 1.5), eqUsualBand(EQ_HIGHSHELF, 8000, 4)]],
  ["Loudness (quiet listening)", [eqUsualBand(EQ_LOWSHELF, 100, 6), eqUsualBand(EQ_PEAK, 1000, -1.5), eqUsualBand(EQ_HIGHSHELF, 9000, 4)]],
  ["Small speakers", [eqUsualBand(EQ_HIGHPASS, 100, 0), eqUsualBand(EQ_PEAK, 180, 3), eqUsualBand(EQ_PEAK, 500, -2), eqUsualBand(EQ_PEAK, 3000, 2)]],
];
const eqPresets = () => (Array.isArray(settings.eqPresets) ? settings.eqPresets : (settings.eqPresets = []));

// Equalizer APO and AutoEq text: "Preamp: -6.2 dB", "Filter 1: ON PK Fc 105 Hz Gain -5.4 dB Q 0.70".
const EQ_APO = { PK: EQ_PEAK, PEQ: EQ_PEAK, MODAL: EQ_PEAK, NO: EQ_NOTCH, BP: EQ_BANDPASS, LP: EQ_LOWPASS, LPQ: EQ_LOWPASS, HP: EQ_HIGHPASS, HPQ: EQ_HIGHPASS,
  LS: EQ_LOWSHELF, LSC: EQ_LOWSHELF, LSQ: EQ_LOWSHELF, HS: EQ_HIGHSHELF, HSC: EQ_HIGHSHELF, HSQ: EQ_HIGHSHELF };
function eqParse(text) {
  const num = (s) => parseFloat(String(s).replace("−", "-").replace(",", "."));
  const found = [], asked = [];
  let trim = null, skipped = 0, raised = 0, cut = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const pre = /^preamp:\s*([-+−]?[\d.,]+)\s*db/i.exec(line);
    if (pre) { trim = eqClamp("trim", num(pre[1])); continue; }
    const m = /^filter\s*\d*:\s*(on|off)\s+([a-z]+)\b(.*)$/i.exec(line);
    if (!m || m[1].toLowerCase() === "off") continue;
    const type = EQ_APO[m[2].toUpperCase()];
    const f = /\bfc\s+([\d.,]+)\s*(k?)hz/i.exec(m[3]), gain = /\bgain\s+([-+−]?[\d.,]+)\s*db/i.exec(m[3]), q = /\bq\s+([\d.,]+)/i.exec(m[3]);
    const hz = f ? num(f[1]) * (f[2] ? 1000 : 1) : NaN;
    if (type === undefined || !(hz > 0) || (eqHasGain(type) && !gain)) { skipped++; continue; }
    const wantQ = q ? num(q[1]) : 1, wantGain = gain ? num(gain[1]) : 0;
    const f0 = Math.round(eqClamp("f", hz)), g0 = Math.round(eqClamp("gain", wantGain) * 10) / 10, q0 = wantQ > 0 ? wantQ : 1;
    if (eqHasQ(type) && eqVoicemeeterQ(type, g0, q0) < 0.95) raised++;
    if (Math.abs(wantGain) > 12) cut++;
    asked.push(eqBand(type, eqClamp("f", hz), wantGain, q0));
    found.push(eqUsualBand(type, f0, g0, q0));
  }
  // More filters than bands: find six that together sound the same, as near as can be.
  const fixed = asked.filter((b) => !eqHasGain(b.type)).length;
  if (found.length > EQ_BANDS && fixed < EQ_BANDS) {
    const { bands, off } = eqFit(asked);
    return { bands, trim, dropped: 0, fitted: found.length, off, skipped, raised: 0, cut: 0 };
  }
  const weight = (b) => (eqHasGain(b.type) ? Math.abs(b.gain) / Math.sqrt(eqUsualQ(b)) : 99);
  const best = [...found].sort((a, b) => weight(b) - weight(a)).slice(0, EQ_BANDS);
  const bands = found.filter((b) => best.includes(b));
  return { bands, trim, dropped: found.length - bands.length, skipped, raised, cut };
}
// Six bands that follow the curve of more than six: leave out the ones that matter least, then
// nudge each of the rest until the curves are as close as they get. Headphone corrections come as
// ten filters. They have the usual Q. Returns the bands and how far off the curve still is at its worst, in dB.
function eqFit(all) {
  const at = EQ_CURVE.filter((hz, i) => i % 2 === 0 && hz <= 16000);
  const curve = (b) => at.map((hz) => eqBandDb(b, hz));
  const want = at.map((hz) => all.reduce((sum, b) => sum + eqBandDb(b, hz, b.q), 0));
  const error = (curves) => { let e = 0; for (let i = 0; i < at.length; i++) { let d = -want[i]; for (const c of curves) d += c[i]; e += d * d; } return e; };
  const limit = (b) => ({ ...b, f: eqClamp("f", b.f), gain: eqClamp("gain", b.gain), q: eqClamp("q", b.q) });
  let bands = all.map((b) => limit({ ...b, q: eqVoicemeeterQ(b.type, eqClamp("gain", b.gain), b.q) })), curves = bands.map(curve);
  while (bands.length > EQ_BANDS) {
    let drop = -1, least = Infinity;
    bands.forEach((b, k) => { if (!eqHasGain(b.type)) return; const e = error(curves.filter((_, i) => i !== k)); if (e < least) { least = e; drop = k; } });
    bands.splice(drop, 1); curves.splice(drop, 1);
  }
  let best = error(curves);
  for (let step = 1; step > 0.04; step /= 1.6) {
    for (let round = 0, better = true; better && round < 12; round++) {
      better = false;
      bands.forEach((b, k) => {
        if (!eqHasGain(b.type)) return;
        for (const change of [{ gain: b.gain + step }, { gain: b.gain - step }, { f: b.f * (1 + 0.2 * step) }, { f: b.f / (1 + 0.2 * step) }, ...(eqHasQ(b.type) ? [{ q: Math.min(32, b.q * (1 + 0.4 * step)) }, { q: b.q / (1 + 0.4 * step) }] : [])]) {
          const next = limit({ ...bands[k], ...change }), c = curve(next), e = error(curves.map((old, i) => (i === k ? c : old)));
          if (e < best - 1e-6) { best = e; bands[k] = next; curves[k] = c; better = true; }
        }
      });
    }
  }
  bands = bands.map((b) => ({ ...b, f: Math.round(b.f), gain: Math.round(b.gain * 10) / 10, q: Math.round(b.q * 100) / 100 })).sort((a, b) => a.f - b.f);
  curves = bands.map(curve);
  return { bands, off: Math.max(...at.map((_, i) => Math.abs(curves.reduce((sum, c) => sum + c[i], 0) - want[i]))) };
}
const eqExport = (bands, trim) => [`Preamp: ${(trim || 0).toFixed(1)} dB`, ...bands.map((b, i) => {
  const kind = ["PK", "NO", "BP", "LP", "HP", "LSC", "HSC"][b.type] || "PK";
  return `Filter ${i + 1}: ${b.on ? "ON" : "OFF"} ${kind} Fc ${Math.round(b.f)} Hz${eqHasGain(b.type) ? ` Gain ${b.gain.toFixed(1)} dB` : ""}${eqHasQ(b.type) || eqHasGain(b.type) ? ` Q ${eqUsualQ(b).toFixed(2)}` : ""}`;
})].join("\n");

/* ---------- reading and writing Voicemeeter ---------- */
const eqDlg = $("#eqDlg"), eqWhich = $("#eqWhich"), eqSpeaker = $("#eqSpeaker"), eqSvg = $("#eqGraph"), eqRows = $("#eqRows");
// The channel being edited: { ch, on, ab, speakers: [{ bands, trim, delay }] }, null until it's read.
let eqNow = null, eqBefore = null, eqPick = 0, eqTimer = 0, eqTouched = 0, eqGeneration = 0, eqLive = null, eqKeep = 0;
const eqWrites = new Map();
let eqFlushing = 0;
const eqChannels = () => (!layout || layout.edition < 2 ? [] : [...chans.filter((c) => c.kind === "bus"), ...(layout.edition === 3 ? hwInputs() : [])]);
const eqCan = (ch) => eqChannels().includes(ch);
const eqBase = (c) => `${eqNow.ch.prefix}.EQ.channel[${c}]`;
// A hardware input is stereo: only its first two speaker channels carry sound.
const eqSpeakerCount = (ch) => (ch.kind === "bus" ? EQ_SPEAKERS : 2);
const eqEdited = () => (eqSpeaker.value === "all" ? Array.from({ length: EQ_SPEAKERS }, (_, c) => c) : [+eqSpeaker.value]);
const eqShown = () => eqNow.speakers[eqSpeaker.value === "all" ? 0 : +eqSpeaker.value];
const eqUndo = valueRecorder();
// After an undo or redo: read the bands again.
const eqStepped = () => { if (eqDlg.open && eqNow) { eqTouched = 0; setTimeout(() => { if (eqDlg.open && eqNow) eqLoad(eqNow.ch, false); }, 120); } };
function eqSend(name, value) {
  eqUndo.sent(name, value);
  eqWrites.set(name, value);
  eqTouched = performance.now();
  // Dragging sends at most about 30 changes a second, each with all its speakers.
  if (!eqFlushing) eqFlushing = setTimeout(eqFlush, 30);
}
function eqFlush() {
  clearTimeout(eqFlushing);
  eqFlushing = 0;
  if (!eqWrites.size) return Promise.resolve();
  const values = [...eqWrites];
  eqWrites.clear();
  return engine.setFloats(values).catch(fail);
}
async function eqRead(ch) {
  const names = [`${ch.prefix}.EQ.on`, `${ch.prefix}.EQ.AB`];
  for (let c = 0; c < EQ_SPEAKERS; c++) {
    for (let k = 0; k < EQ_BANDS; k++) for (const p of EQ_FIELDS) names.push(`${ch.prefix}.EQ.channel[${c}].cell[${k}].${p}`);
    names.push(`${ch.prefix}.EQ.channel[${c}].Trim`, `${ch.prefix}.EQ.channel[${c}].Delay`);
  }
  const v = await engine.getFloats(names);
  if (v[0] == null || v[4] == null) return null;
  names.forEach((n, i) => eqUndo.seen(n, v[i]));
  let at = 2;
  const speakers = Array.from({ length: EQ_SPEAKERS }, () => {
    const bands = Array.from({ length: EQ_BANDS }, () => {
      const [on, type, f, gain, q] = v.slice(at, at += EQ_FIELDS.length);
      return { on: !!on, type: Math.round(type || 0), f: f || 1000, gain: Math.round((gain || 0) * 10) / 10, q: Math.round((q || 1) * 100) / 100 };
    });
    return { bands, trim: v[at++], delay: v[at++] };
  });
  return { ch, on: !!v[0], ab: !!v[1], speakers };
}
async function eqLoad(ch, fresh = true) {
  const generation = fresh ? ++eqGeneration : eqGeneration;
  await eqFlush();
  const got = await eqRead(ch).catch((e) => { if (fresh) fail(e); return null; });
  if (generation !== eqGeneration || !eqDlg.open) return;
  if (!fresh && performance.now() - eqTouched < 900) return; // edited while it was being read
  if (!got) { if (fresh) { eqNow = null; eqPaint(); } return; }
  // The same as before: nothing to draw.
  if (!fresh && eqNow && JSON.stringify([got.on, got.ab, got.speakers]) === JSON.stringify([eqNow.on, eqNow.ab, eqNow.speakers])) return;
  const swapped = eqNow && !fresh && got.ab !== eqNow.ab;
  eqNow = got;
  if (fresh || swapped) eqBefore = structuredClone({ ab: got.ab, speakers: got.speakers });
  eqPaint();
}
function eqSetBand(k, patch) {
  if (!eqNow) return;
  for (const c of eqEdited()) {
    Object.assign(eqNow.speakers[c].bands[k], patch);
    for (const [key, v] of Object.entries(patch)) eqSend(`${eqBase(c)}.cell[${k}].${key}`, +v);
  }
  eqPaint();
}
function eqSetSide(key, value) {
  if (!eqNow || eqNow.ch.kind !== "bus") return;
  for (const c of eqEdited()) {
    eqNow.speakers[c][key] = value;
    eqSend(`${eqBase(c)}.${key === "trim" ? "Trim" : "Delay"}`, value);
  }
  eqPaint();
}
// A whole curve on the speakers being edited. trim: a number, or null to leave it alone.
function eqPut(bands, trim = null) {
  if (!eqNow) return;
  for (const c of eqEdited()) {
    eqNow.speakers[c].bands = structuredClone(bands);
    bands.forEach((b, k) => { for (const p of EQ_FIELDS) eqSend(`${eqBase(c)}.cell[${k}].${p}`, +b[p]); });
    if (trim != null && eqNow.ch.kind === "bus") { eqNow.speakers[c].trim = trim; eqSend(`${eqBase(c)}.Trim`, trim); }
  }
  eqPaint();
}
function eqSetOn(on) {
  if (!eqNow) return;
  eqNow.on = on;
  eqSend(`${eqNow.ch.prefix}.EQ.on`, on ? 1 : 0);
  eqPaint();
}

/* ---------- the graph ---------- */
const EQ_VIEW_DB = 18;
let eqW = 900, eqH = 300;
const eqX = (hz) => (Math.log(hz / 20) / Math.log(1000)) * eqW;
const eqHz = (x) => 20 * Math.pow(1000, Math.min(1, Math.max(0, x / eqW)));
const eqY = (db) => eqH / 2 - (Math.max(-EQ_VIEW_DB, Math.min(EQ_VIEW_DB, db)) / EQ_VIEW_DB) * (eqH / 2 - 8);
const eqDbAt = (y) => ((eqH / 2 - y) / (eqH / 2 - 8)) * EQ_VIEW_DB;
const eqEl = (tag, attrs = {}) => { const el = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
const eqPath = (ys) => ys.map((y, i) => `${i ? "L" : "M"}${eqX(EQ_CURVE[i]).toFixed(1)} ${eqY(y).toFixed(1)}`).join("");
const eqGrid = eqEl("g", { class: "eq-grid" }), eqSpectrum = eqEl("path", { class: "eq-live" });
const eqFillPath = eqEl("path", { class: "eq-fill" }), eqOne = eqEl("path", { class: "eq-one" }), eqLine = eqEl("path", { class: "eq-line" });
eqSvg.append(eqGrid, eqSpectrum, eqFillPath, eqOne, eqLine);
const eqDots = Array.from({ length: EQ_BANDS }, (_, k) => {
  const g = eqEl("g", { class: "eq-dot", tabindex: "0", role: "slider", "data-band": k, "aria-valuemin": "20", "aria-valuemax": "20000" });
  const label = eqEl("text", { "text-anchor": "middle", dy: "4" });
  label.textContent = String(k + 1);
  g.append(eqEl("circle", { r: 18, class: "eq-hit" }), eqEl("circle", { r: 11 }), label);
  eqSvg.append(g);
  g.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !eqNow) return;
    e.preventDefault();
    g.focus({ preventScroll: true });
    eqSelect(k);
    g.setPointerCapture(e.pointerId);
    const r = eqSvg.getBoundingClientRect(), b = eqShown().bands[k];
    // Keep hold of the dot where it was grabbed, so it doesn't jump to the pointer.
    const dx = eqX(b.f) - (e.clientX - r.left), dy = eqDotY(b) - (e.clientY - r.top);
    const move = (m) => {
      const band = eqShown()?.bands[k];
      if (!band) return;
      const patch = { f: Math.round(eqHz(m.clientX - r.left + dx)) };
      if (eqHasGain(band.type)) patch.gain = Math.round(eqClamp("gain", eqDbAt(m.clientY - r.top + dy)) * 2) / 2;
      eqSetBand(k, patch);
    };
    const end = () => { g.removeEventListener("pointermove", move); g.removeEventListener("pointerup", end); g.removeEventListener("pointercancel", end); };
    g.addEventListener("pointermove", move);
    g.addEventListener("pointerup", end);
    g.addEventListener("pointercancel", end);
  });
  g.addEventListener("focus", () => eqSelect(k));
  g.addEventListener("dblclick", () => { if (eqNow && eqHasGain(eqShown().bands[k].type)) eqSetBand(k, { gain: 0 }); });
  g.addEventListener("wheel", (e) => {
    if (!eqNow || !eqHasQ(eqShown().bands[k].type)) return;
    e.preventDefault();
    eqSelect(k);
    eqNudgeQ(k, e.deltaY < 0 ? 1.15 : 1 / 1.15);
  }, { passive: false });
  g.addEventListener("keydown", (e) => {
    if (!eqNow) return;
    const b = eqShown().bands[k], fine = e.shiftKey;
    const step = Math.pow(2, fine ? 1 / 48 : 1 / 12), up = fine ? 0.1 : 0.5;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") eqSetBand(k, { f: Math.round(eqClamp("f", e.key === "ArrowRight" ? Math.max(b.f + 1, b.f * step) : Math.min(b.f - 1, b.f / step))) });
    else if ((e.key === "ArrowUp" || e.key === "ArrowDown") && eqHasGain(b.type)) eqSetBand(k, { gain: Math.round(eqClamp("gain", b.gain + (e.key === "ArrowUp" ? up : -up)) * 10) / 10 });
    else if ((e.key === "PageUp" || e.key === "PageDown") && eqHasQ(b.type)) eqNudgeQ(k, e.key === "PageUp" ? 1.15 : 1 / 1.15);
    else if (e.key === " ") eqSetBand(k, { on: !b.on });
    else return;
    e.preventDefault();
  });
  return g;
});
const eqNudgeQ = (k, by) => eqSetBand(k, { q: Math.round(eqClamp("q", eqShown().bands[k].q * by) * 100) / 100 });
// Bands with a gain sit at that gain; the others sit on the 0 dB line.
const eqDotY = (b) => eqY(eqHasGain(b.type) ? b.gain : 0);
function eqSelect(k) {
  if (eqPick === k) return;
  eqPick = k;
  eqPaint();
}
function eqSize() {
  const w = Math.max(300, eqSvg.clientWidth), h = Math.max(160, eqSvg.clientHeight);
  if (w === eqW && h === eqH && eqGrid.childElementCount) return;
  eqW = w; eqH = h;
  eqSvg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  eqGrid.replaceChildren();
  for (const db of [-12, -6, 0, 6, 12]) {
    const y = eqY(db);
    eqGrid.append(eqEl("line", { x1: 0, x2: w, y1: y, y2: y, class: db ? "" : "zero" }));
    const t = eqEl("text", { x: 6, y: y - 4 });
    t.textContent = fmtDbShort(db);
    eqGrid.append(t);
  }
  for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const x = eqX(hz);
    eqGrid.append(eqEl("line", { x1: x, x2: x, y1: 0, y2: h }));
    const t = eqEl("text", { x: x + 4, y: h - 6 });
    t.textContent = fmtHz(hz);
    eqGrid.append(t);
  }
}
const eqHzText = (hz) => (hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`);
const eqTypeName = (type) => (EQ_TYPES[type] || EQ_TYPES[0])[1];

/* ---------- the band list ---------- */
const eqBandRows = Array.from({ length: EQ_BANDS }, (_, k) => {
  const row = Object.assign(document.createElement("div"), { className: "eq-row" });
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", `Band ${k + 1}`);
  const on = Object.assign(document.createElement("input"), { type: "checkbox", title: "Band on or off" });
  on.setAttribute("aria-label", "Band on or off");
  const name = Object.assign(document.createElement("span"), { className: "eq-num", textContent: String(k + 1) });
  const type = document.createElement("select");
  type.setAttribute("aria-label", "Filter type");
  for (const [v, label] of EQ_TYPES) type.appendChild(new Option(label, v));
  const number = (label, key, step) => {
    const el = Object.assign(document.createElement("input"), { type: "number", min: EQ_LIMITS[key][0], max: EQ_LIMITS[key][1], step });
    el.setAttribute("aria-label", label);
    el.addEventListener("change", () => {
      const v = parseFloat(el.value);
      if (Number.isFinite(v)) eqSetBand(k, { [key]: eqClamp(key, key === "f" ? Math.round(v) : v) });
      else eqPaint();
    });
    return el;
  };
  const f = number("Frequency (Hz)", "f", 1), gain = number("Gain (dB)", "gain", 0.5), q = number("Q (width)", "q", 0.1);
  on.addEventListener("change", () => eqSetBand(k, { on: on.checked }));
  type.addEventListener("change", () => eqSetBand(k, { type: +type.value }));
  row.addEventListener("focusin", () => eqSelect(k));
  row.append(on, name, type, f, gain, q);
  eqRows.append(row);
  return { row, on, type, f, gain, q };
});
const eqWriteField = (el, v) => { if (document.activeElement !== el) el.value = v; };
function eqPaint() {
  const ready = !!eqNow;
  $("#eqMissing").hidden = ready;
  $("#eqBody").inert = !ready;
  if (!ready) return;
  eqSize();
  $("#eqToneOpen").hidden = eqNow.ch.kind === "bus";
  if (eqNow.ch.kind === "bus") $("#eqTone").hidden = true;
  const sp = eqShown(), bus = eqNow.ch.kind === "bus", all = eqSpeaker.value === "all";
  const curve = eqCurve(sp.bands), d = eqPath(curve);
  eqSvg.classList.toggle("off", !eqNow.on);
  eqLine.setAttribute("d", d);
  eqFillPath.setAttribute("d", `${d}L${eqW} ${eqY(0)}L0 ${eqY(0)}Z`);
  eqOne.setAttribute("d", eqPath(EQ_CURVE.map((hz) => eqBandDb(sp.bands[eqPick], hz))));
  sp.bands.forEach((b, k) => {
    const g = eqDots[k], r = eqBandRows[k];
    g.setAttribute("transform", `translate(${eqX(b.f).toFixed(1)} ${eqDotY(b).toFixed(1)})`);
    g.classList.toggle("picked", k === eqPick);
    g.classList.toggle("off", !b.on);
    g.setAttribute("aria-label", `Band ${k + 1}`);
    g.setAttribute("aria-valuenow", String(Math.round(b.f)));
    g.setAttribute("aria-valuetext", eqHasGain(b.type) ? `${eqHzText(b.f)}, ${fmtDb(b.gain)} dB` : eqHzText(b.f));
    r.row.classList.toggle("picked", k === eqPick);
    r.on.checked = b.on;
    r.type.value = String(b.type);
    eqWriteField(r.f, Math.round(b.f));
    eqWriteField(r.gain, b.gain);
    eqWriteField(r.q, b.q);
    r.gain.disabled = !eqHasGain(b.type);
    r.q.disabled = !eqHasQ(b.type);
  });
  // The dot being edited stays on top when two are close together.
  if (eqSvg.lastChild !== eqDots[eqPick] && !eqSvg.contains(document.activeElement)) eqSvg.append(eqDots[eqPick]);
  $("#eqOn").setAttribute("aria-pressed", String(eqNow.on));
  $("#eqOn").textContent = eqNow.on ? "EQ on" : "EQ off";
  $("#eqA").setAttribute("aria-pressed", String(!eqNow.ab));
  $("#eqB").setAttribute("aria-pressed", String(eqNow.ab));
  $("#eqSides").hidden = !bus;
  if (bus) {
    eqWriteField($("#eqTrim"), Math.round((sp.trim || 0) * 10) / 10);
    eqWriteField($("#eqDelay"), Math.round((sp.delay || 0) * 10) / 10);
  }
  const peak = Math.max(...curve) + (bus ? sp.trim || 0 : 0);
  const clip = $("#eqClip");
  clip.hidden = !(eqNow.on && peak > 0.5);
  if (!clip.hidden) clip.textContent = bus
    ? `The loudest part is ${fmtDb(peak)} dB above where it came in, so loud sounds could distort. “Match the trim” brings it back down.`
    : `The loudest part is ${fmtDb(peak)} dB above where it came in, so loud sounds could distort. Turn the boosted bands down a little.`;
  $("#eqSafe").hidden = !bus;
  const count = eqSpeakerCount(eqNow.ch);
  const differ = all && eqNow.speakers.slice(1, count).some((s) => JSON.stringify([s.bands, bus && s.trim, bus && s.delay]) !== JSON.stringify([sp.bands, bus && sp.trim, bus && sp.delay]));
  $("#eqDiffer").hidden = !differ;
  $("#eqRevert").disabled = JSON.stringify(eqBefore?.speakers) === JSON.stringify(eqNow.speakers) || eqBefore?.ab !== eqNow.ab;
}

/* ---------- opening it ---------- */
function eqFillSpeakers() {
  const ch = chans.find((c) => c.prefix === eqWhich.value), n = ch ? eqSpeakerCount(ch) : 2, keep = eqSpeaker.value;
  eqSpeaker.replaceChildren(new Option("All speakers", "all"), ...MC_NAMES.slice(0, n).map((name, i) => new Option(name, String(i))));
  eqSpeaker.value = [...eqSpeaker.options].some((o) => o.value === keep) ? keep : "all";
}
function eqFillPresets(pick = "") {
  const sel = $("#eqPreset"), mine = eqPresets();
  const group = (label, list) => { const g = Object.assign(document.createElement("optgroup"), { label }); g.append(...list); return g; };
  sel.replaceChildren(new Option("Choose a preset…", ""), group("Built in", EQ_BUILT_IN.map(([name], i) => new Option(name, `built:${i}`))));
  if (mine.length) sel.append(group("Your presets", mine.map((p) => { const o = new Option(p.name, `mine:${p.name}`); o.dataset.noI18n = ""; return o; })));
  sel.value = pick;
  if (sel.selectedIndex < 0) sel.value = "";
  $("#eqPresetDelete").hidden = $("#eqPresetRename").hidden = !sel.value.startsWith("mine:");
}
function openEq(ch) {
  if (!connected || !layout) return toast("Start Voicemeeter to use the equalizer");
  if (layout.edition < 2) return toast("The equalizer needs Voicemeeter Banana or Potato");
  if (eqDlg.open) return;
  const list = eqChannels(), group = (label, items) => { const g = Object.assign(document.createElement("optgroup"), { label }); g.append(...items.map((c) => new Option(c.kind === "bus" ? `${c.info.id} · ${displayName(c)}` : displayName(c), c.prefix))); return g; };
  const last = eqWhich.value;
  eqWhich.replaceChildren(group("Outputs", list.filter((c) => c.kind === "bus")));
  if (layout.edition === 3) eqWhich.append(group("Inputs", list.filter((c) => c.kind === "strip")));
  const want = ch?.prefix || last;
  if (list.some((c) => c.prefix === want)) eqWhich.value = want;
  eqSpeaker.value = "all";
  eqFillSpeakers();
  eqFillPresets();
  eqRenderFollow();
  $("#eqSaveRow").hidden = $("#eqRenameRow").hidden = $("#eqFind").hidden = $("#eqImport").hidden = $("#eqCopyRow").hidden = $("#eqTone").hidden = true;
  eqNow = null;
  eqDlg.showModal();
  eqPaint();
  eqLoad(list.find((c) => c.prefix === eqWhich.value));
  clearInterval(eqTimer);
  // Follow changes made in Voicemeeter's own EQ window, a shortcut or a scene.
  eqTimer = setInterval(() => { if (eqNow && !document.hidden && performance.now() - eqTouched > 900) eqLoad(eqNow.ch, false); }, 1000);
  $("#eqShowLive").checked = !!settings.eqLive;
  $("#eqLiveNote").textContent = "";
  if (settings.eqLive) eqStartLive();
}
eqWhich.addEventListener("change", () => {
  // What Match my voice hears belongs to the input it listens to.
  if (toneTimer || toneHeard) {
    const listening = !!toneTimer;
    toneHeard = null; toneStop();
    $("#eqToneGo").textContent = "Start listening";
    $("#eqToneNote").textContent = listening ? "Stopped, because you picked another channel." : "";
  }
  eqFillSpeakers();
  eqLoad(chans.find((c) => c.prefix === eqWhich.value));
  if ($("#eqShowLive").checked) eqStartLive();
});
eqSpeaker.addEventListener("change", eqPaint);
$("#eqOn").addEventListener("click", () => { if (eqNow) eqSetOn(!eqNow.on); });
for (const [id, ab] of [["eqA", 0], ["eqB", 1]]) $(`#${id}`).addEventListener("click", async () => {
  if (!eqNow || +eqNow.ab === ab) return;
  const ch = eqNow.ch;
  eqSend(`${ch.prefix}.EQ.AB`, ab);
  await eqFlush();
  // Voicemeeter needs a moment before the other memory's bands can be read.
  setTimeout(() => { if (eqDlg.open && eqNow?.ch === ch) eqLoad(ch); }, 120);
});
for (const [id, key] of [["eqTrim", "trim"], ["eqDelay", "delay"]]) $(`#${id}`).addEventListener("change", (e) => {
  const v = parseFloat(e.target.value);
  if (Number.isFinite(v)) eqSetSide(key, eqClamp(key, v));
  eqPaint();
});
$("#eqSafe").addEventListener("click", () => { if (eqNow) eqSetSide("trim", eqSafeTrim(eqShown().bands)); });
$("#eqRevert").addEventListener("click", () => {
  if (!eqNow || !eqBefore) return;
  eqNow.speakers = structuredClone(eqBefore.speakers);
  eqNow.speakers.forEach((s, c) => {
    s.bands.forEach((b, k) => { for (const p of EQ_FIELDS) eqSend(`${eqBase(c)}.cell[${k}].${p}`, +b[p]); });
    if (eqNow.ch.kind === "bus") { eqSend(`${eqBase(c)}.Trim`, s.trim || 0); eqSend(`${eqBase(c)}.Delay`, s.delay || 0); }
  });
  eqPaint();
});
eqDlg.addEventListener("click", (e) => { if (e.target === eqDlg) eqDlg.close(); });
eqDlg.addEventListener("close", () => { eqGeneration++; eqUndo.done(); clearInterval(eqTimer); eqFlush(); eqStopLive(); });
new ResizeObserver(() => { if (eqDlg.open) { eqPaint(); eqDrawLive(); } }).observe(eqSvg);

/* ---------- presets, copy, import ---------- */
$("#eqPreset").addEventListener("change", (e) => {
  const [kind, id] = [e.target.value.split(":")[0], e.target.value.slice(e.target.value.indexOf(":") + 1)];
  $("#eqPresetDelete").hidden = $("#eqPresetRename").hidden = kind !== "mine";
  $("#eqRenameRow").hidden = true;
  if (!kind || !eqNow) return;
  if (kind === "built") {
    const bands = eqFill(EQ_BUILT_IN[+id][1]);
    eqPut(bands, eqSafeTrim(bands));
  } else {
    const p = eqPresets().find((x) => x.name === id);
    if (!p) return;
    eqPut(eqFill(p.bands || []), p.trim ?? null);
  }
  if (!eqNow.on) eqSetOn(true);
});
const eqPanel = (id) => { for (const p of ["eqSaveRow", "eqRenameRow", "eqImport", "eqCopyRow", "eqFind", "eqTone"]) $(`#${p}`).hidden = p !== id || !$(`#${p}`).hidden; return !$(`#${id}`).hidden; };
$("#eqSave").addEventListener("click", () => {
  if (!eqPanel("eqSaveRow")) return;
  const sel = $("#eqPreset").value;
  $("#eqName").value = sel.startsWith("mine:") ? sel.slice(5) : "";
  $("#eqName").focus();
});
/* ---------- match my voice (coach.rs listens) ---------- */
// How each sound differs from everyday speech, in dB by frequency.
const TONES = {
  natural: () => 0,
  broadcast: (hz) => (hz < 180 ? 3 : hz > 280 && hz < 600 ? -2 : hz > 2800 && hz < 5500 ? 2.5 : hz > 7500 ? 2 : 0),
  warm: (hz) => (hz < 280 ? 3 : hz > 4500 ? -3 : hz > 2500 ? -1.5 : 0),
  clear: (hz) => (hz < 180 ? -4 : hz < 350 ? -2 : hz > 1900 && hz < 5500 ? 3 : hz > 7500 ? 2 : 0),
};
// Six gentle bands that bring a voice ([hz, voice, speech]) closer to a sound.
function toneBands(heard, kind, amount) {
  const top = Math.max(...heard.map((b) => b[1]));
  let want = heard.map(([hz, voice, speech]) => {
    const d = speech + TONES[kind](hz) - voice;
    // Nothing down there to turn up: below a high voice there's only room noise.
    if (d > 0 && hz < 200 && voice < top - 22) return 0;
    return Math.max(-8, Math.min(hz > 7000 ? 4 : 6, d)) * amount;
  });
  want = want.map((w, i) => (w * 2 + (want[i - 1] ?? w) + (want[i + 1] ?? w)) / 4);
  const at = heard.map((b) => b[0]);
  const bands = [eqBand(EQ_HIGHPASS, 75, 0), eqBand(EQ_LOWSHELF, 170, 0), eqBand(EQ_PEAK, 380, 0, 2), eqBand(EQ_PEAK, 1100, 0, 2), eqBand(EQ_PEAK, 3200, 0, 2), eqBand(EQ_HIGHSHELF, 7000, 0)];
  // The low cut is a given, so the rest isn't bent to make up for it.
  const off = () => at.reduce((e, hz, i) => { const d = bands.slice(1).reduce((s, b) => s + eqBandDb(b, hz), 0) - want[i]; return e + d * d; }, 0);
  let best = off();
  for (let step = 2; step >= 0.1; step /= 2) {
    for (let round = 0, better = true; better && round < 20; round++) {
      better = false;
      for (const b of bands.slice(1)) {
        for (const g of [b.gain + step, b.gain - step]) {
          const was = b.gain;
          b.gain = Math.max(-8, Math.min(6, g));
          const e = off();
          if (e < best - 1e-6) { best = e; better = true; } else b.gain = was;
        }
      }
    }
  }
  return bands.map((b) => ({ ...b, gain: Math.round(b.gain * 10) / 10 }));
}
let toneTimer = 0, toneHeard = null, toneFor = null;
function toneStop() {
  if (!toneTimer) return;
  clearInterval(toneTimer); toneTimer = 0;
  engine.coachStop().catch(() => {});
  $("#eqToneGo").textContent = toneHeard ? "Listen again" : "Start listening";
}
function toneUse() {
  $("#eqToneAmount").nextElementSibling.textContent = `${$("#eqToneAmount").value}%`;
  if (!toneHeard || !eqNow || eqNow.ch.prefix !== toneFor) return;
  eqPut(toneBands(toneHeard, $("#eqToneKind").value, +$("#eqToneAmount").value / 100));
  if (!eqNow.on) eqSetOn(true);
}
async function toneListen() {
  if (toneTimer) { $("#eqToneNote").textContent = ""; toneStop(); return; }
  if (!eqNow || eqNow.ch.kind === "bus") return;
  toneHeard = null; toneFor = eqNow.ch.prefix;
  try { await engine.coachStart(toneFor, true); } catch (e) { return fail(e); }
  $("#eqToneGo").textContent = "Stop";
  $("#eqToneNote").textContent = "Starting to listen…";
  toneTimer = setInterval(async () => {
    const timer = toneTimer, r = await engine.coachTone().catch(() => null);
    if (!r || !toneTimer || timer !== toneTimer) return;
    if (r.speechSecs >= 12 && r.enough) {
      toneHeard = r.bands;
      toneStop();
      toneUse();
      $("#eqToneNote").textContent = "Done. Talk and compare it with the EQ off, and change the sound or how much of it you want.";
    } else if (r.secs > 20 && !r.message) {
      toneStop();
      $("#eqToneNote").textContent = "Not enough talking to judge. Try again and keep talking.";
    } else $("#eqToneNote").textContent = r.message || `Keep talking… ${Math.min(99, Math.round(r.speechSecs / 12 * 100))}%`;
  }, 700);
}
$("#eqToneOpen").addEventListener("click", () => { toneStop(); eqPanel("eqTone"); });
$("#eqToneGo").addEventListener("click", toneListen);
$("#eqToneKind").addEventListener("change", toneUse);
$("#eqToneAmount").addEventListener("input", toneUse);
eqDlg.addEventListener("close", () => { toneStop(); toneHeard = null; $("#eqToneNote").textContent = ""; $("#eqToneGo").textContent = "Start listening"; });
function eqKeepPreset(entry) {
  const list = eqPresets(), at = list.findIndex((p) => p.name.toLowerCase() === entry.name.toLowerCase());
  if (at >= 0) list[at] = entry; else { list.push(entry); nameTaken("eqpreset", entry.name); }
  list.sort((a, b) => a.name.localeCompare(b.name));
  saveSettings();
  eqFillPresets(`mine:${entry.name}`);
  eqRenderFollow();
}
function eqSavePreset() {
  const name = $("#eqName").value.trim();
  if (!name || !eqNow) return $("#eqName").focus();
  const sp = eqShown(), entry = { name, bands: structuredClone(sp.bands) };
  if (eqNow.ch.kind === "bus") entry.trim = sp.trim || 0;
  eqKeepPreset(entry);
  $("#eqSaveRow").hidden = true;
  toast(`Saved EQ preset “${name}”. Shortcuts and Stream Deck keys can load it.`);
}
$("#eqSaveGo").addEventListener("click", eqSavePreset);
$("#eqName").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); eqSavePreset(); } });
$("#eqPresetRename").addEventListener("click", () => {
  if (!eqPanel("eqRenameRow")) return;
  $("#eqNewName").value = $("#eqPreset").value.slice(5);
  $("#eqNewName").focus();
  $("#eqNewName").select();
});
// Shortcuts, MIDI, Twitch, macros, "EQ for each device" and Stream Deck keys follow the new name.
function eqRenamePreset() {
  const from = $("#eqPreset").value.slice(5), to = $("#eqNewName").value.trim().replace(/\s+/g, " ");
  const p = eqPresets().find((x) => x.name === from);
  if (!to || !p) return $("#eqNewName").focus();
  if (to !== from) {
    if (eqPresets().some((x) => x !== p && x.name.toLowerCase() === to.toLowerCase())) return toast("Another preset has that name");
    p.name = to;
    eqPresets().sort((a, b) => a.name.localeCompare(b.name));
    renameEverywhere("eqpreset", from, to);
    eqFillPresets(`mine:${to}`);
    eqRenderFollow();
    toast(`Renamed to “${to}”`);
  }
  $("#eqRenameRow").hidden = true;
}
$("#eqRenameGo").addEventListener("click", eqRenamePreset);
$("#eqNewName").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); eqRenamePreset(); } });
$("#eqPresetDelete").addEventListener("click", () => {
  const name = $("#eqPreset").value.slice(5), at = eqPresets().findIndex((p) => p.name === name);
  if (at < 0) return;
  const [gone] = eqPresets().splice(at, 1);
  saveSettings();
  eqFillPresets();
  eqRenderFollow();
  toast(`Deleted “${name}”`, { label: "Undo", run: () => { eqPresets().splice(at, 0, gone); saveSettings(); eqFillPresets(`mine:${name}`); eqRenderFollow(); } });
});
$("#eqCopy").addEventListener("click", () => {
  if (!eqNow || !eqPanel("eqCopyRow")) return;
  $("#eqCopyTo").replaceChildren(...eqChannels().filter((c) => c !== eqNow.ch).map((c) => new Option(displayName(c), c.prefix)));
  $("#eqCopyTo").focus();
});
$("#eqCopyGo").addEventListener("click", async () => {
  const to = chans.find((c) => c.prefix === $("#eqCopyTo").value);
  if (!eqNow || !to) return;
  const values = [];
  eqNow.speakers.forEach((s, c) => {
    // From a stereo input to an output: the other speakers get the left one's curve.
    const from = c < eqSpeakerCount(eqNow.ch) ? s : eqNow.speakers[0], base = `${to.prefix}.EQ.channel[${c}]`;
    from.bands.forEach((b, k) => { for (const p of EQ_FIELDS) values.push([`${base}.cell[${k}].${p}`, +b[p]]); });
    if (to.kind === "bus" && eqNow.ch.kind === "bus") values.push([`${base}.Trim`, from.trim || 0]);
  });
  values.push([`${to.prefix}.EQ.on`, eqNow.on ? 1 : 0]);
  try {
    // Read first, so Undo can put the other channel back.
    const names = values.map(([n]) => n), was = await engine.getFloats(names);
    names.forEach((n, i) => eqUndo.seen(n, was[i]));
    await engine.setFloats(values);
    for (const [n, v] of values) eqUndo.sent(n, v);
    $("#eqCopyRow").hidden = true; toast(`Copied this EQ to ${displayName(to)}`); } catch (e) { fail(e); }
});
$("#eqImportOpen").addEventListener("click", () => {
  if (!eqPanel("eqImport")) return;
  $("#eqText").value = "";
  $("#eqImportNote").textContent = "";
  $("#eqText").focus();
});
$("#eqImportGo").addEventListener("click", () => {
  const got = eqParse($("#eqText").value), note = $("#eqImportNote");
  if (!got.bands.length) { note.textContent = "No filters found. Paste lines such as “Filter 1: ON PK Fc 105 Hz Gain -5.4 dB Q 0.70”."; return; }
  const bands = eqFill(got.bands);
  eqPut(bands, got.trim ?? eqSafeTrim(bands));
  if (!eqNow.on) eqSetOn(true);
  $("#eqPreset").value = "";
  const parts = [`Loaded ${got.bands.length} bands.`];
  if (got.fitted) parts.push(`Voicemeeter has 6 bands, so ${got.fitted} filters were worked into them. At most ${got.off.toFixed(1)} dB off.`);
  if (got.dropped) parts.push(`Voicemeeter has 6 bands, so the smallest filters were left out (${got.dropped}).`);
  if (got.raised) parts.push("Voicemeeter's Q starts at 1, so wider filters are a little narrower here.");
  if (got.cut) parts.push("Gains stop at 12 dB in Voicemeeter, so bigger ones were shortened.");
  if (got.skipped) parts.push(`Lines Voicemeeter can't do: ${got.skipped}.`);
  note.textContent = parts.join(" ");
});
$("#eqExport").addEventListener("click", async () => {
  if (!eqNow) return;
  const sp = eqShown();
  try { await navigator.clipboard.writeText(eqExport(sp.bands, sp.trim)); toast("EQ copied as Equalizer APO text"); }
  catch (e) { fail(e); }
});

/* ---------- your headphones: measured corrections, and EQ that follows a device (deviceeq.rs) ---------- */
const deviceEq = () => (Array.isArray(settings.deviceEq) ? settings.deviceEq : (settings.deviceEq = []));
async function eqRenderFollow() {
  const list = $("#eqFollowList"), rows = deviceEq(), presets = eqPresets().map((p) => p.name);
  const found = await engine.devices().catch(() => ({}));
  const names = [...new Set((found.outputs || []).filter((d) => d.type !== "mme").map((d) => d.name))].sort((a, b) => a.localeCompare(b));
  $("#eqFollowAdd").disabled = !presets.length;
  $("#eqFollowAdd").title = presets.length ? "" : "Save an EQ preset first";
  list.replaceChildren(...rows.map((r, i) => {
    const row = Object.assign(document.createElement("div"), { className: "rule eq-follow-row" });
    const pick = (key, label, options, missing) => {
      const sel = document.createElement("select");
      sel.setAttribute("aria-label", label);
      for (const n of options) sel.append(new Option(n, n));
      if (r[key] && !options.includes(r[key])) sel.append(new Option(missing(r[key]), r[key]));
      sel.value = r[key];
      sel.addEventListener("change", () => { r[key] = sel.value; saveSettings(); });
      return sel;
    };
    row.append(pick("device", "Device", names, (n) => `${n} (not connected)`), pick("preset", "EQ preset", presets, (n) => `${n} (deleted)`),
      removeButton("Remove device", () => { rows.splice(i, 1); saveSettings(); eqRenderFollow(); }));
    return row;
  }));
}
// This output's device, as Voicemeeter names it.
const eqDevice = () => (eqNow?.ch.kind === "bus" && eqNow.ch.data?.device) || "";
function eqFollow(device, preset) {
  const list = deviceEq(), at = list.findIndex((r) => r.device === device);
  if (at >= 0) list[at].preset = preset; else list.push({ device, preset });
  saveSettings();
  eqRenderFollow();
}
$("#eqFollowAdd").addEventListener("click", async () => {
  const found = await engine.devices().catch(() => ({})), used = new Set(deviceEq().map((r) => r.device));
  const device = [eqDevice(), ...(found.outputs || []).map((d) => d.name)].find((n) => n && !used.has(n));
  if (!device) return toast("Every device you have is already in the list");
  const now = $("#eqPreset").value;
  eqFollow(device, now.startsWith("mine:") ? now.slice(5) : eqPresets()[0].name);
});
$("#eqFindOpen").addEventListener("click", () => {
  if (!eqPanel("eqFind")) return;
  $("#eqFindNote").textContent = "";
  $("#eqFound").textContent = "";
  $("#eqFindText").focus();
});
$("#eqFindForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const query = $("#eqFindText").value.trim(), note = $("#eqFindNote"), list = $("#eqFound");
  if (query.length < 2) return;
  list.textContent = "";
  note.textContent = "Searching…";
  try {
    const found = await engine.headphonesFind(query);
    note.textContent = found.length ? "" : "No headphones found with that name. Try only the model, such as “DT 770”.";
    list.replaceChildren(...found.map((h) => {
      const li = document.createElement("li"), b = Object.assign(document.createElement("button"), { type: "button", className: "btn" });
      b.append(Object.assign(document.createElement("b"), { textContent: h.name }), Object.assign(document.createElement("small"), { textContent: `Measured by ${h.by}` }));
      b.addEventListener("click", () => eqUseHeadphones(h));
      li.append(b);
      return li;
    }));
  } catch (err) { note.textContent = String(err?.message || err); }
});
async function eqUseHeadphones(h) {
  const note = $("#eqFindNote");
  note.textContent = "Getting the correction…";
  try {
    const got = eqParse(await engine.headphonesEq(h.path));
    if (!got.bands.length) throw new Error("That correction couldn't be read");
    const name = h.name.slice(0, 40), bands = eqFill(got.bands), trim = eqSafeTrim(bands);
    eqKeepPreset({ name, bands: structuredClone(bands), trim });
    if (eqNow?.ch.kind === "bus") {
      eqPut(bands, trim);
      if (!eqNow.on) eqSetOn(true);
    }
    note.textContent = got.fitted ? `Saved as the preset “${name}”. Worked into Voicemeeter's 6 bands, at most ${got.off.toFixed(1)} dB off.` : `Saved as the preset “${name}”.`;
    const device = eqDevice();
    if (device) toast(`“${name}” is on`, { label: `Always use it with ${device}`, run: () => { eqFollow(device, name); $("#eqFollow").open = true; } });
  } catch (err) { note.textContent = String(err?.message || err); }
}

/* ---------- live sound behind the curve ---------- */
async function eqStartLive() {
  eqStopLive();
  const ch = chans.find((c) => c.prefix === eqWhich.value), note = $("#eqLiveNote");
  note.textContent = "";
  if (!ch) return;
  const list = await engine.spectrumSources().catch(() => []);
  const device = String(ch.data?.device || "").toLowerCase();
  // An output: its own Voicemeeter recording device, or what its playback device plays. A mic: the mic.
  const own = ch.kind === "bus" ? captureForBus(ch, list.filter((s) => s.kind === "output").map((s) => s.name)) : "";
  const src = list.find((s) => own && s.name === own)
    || (device && list.find((s) => s.kind === (ch.kind === "bus" ? "loopback" : "input") && s.name.toLowerCase().includes(device)));
  if (!src) { note.textContent = "Windows has no way to listen to this channel, so its live sound can't be shown."; return; }
  if (!eqDlg.open || !$("#eqShowLive").checked) return;
  try { await engine.spectrumStart(src.id); } catch (e) { note.textContent = String(e); return; }
  clearInterval(eqKeep);
  eqKeep = setInterval(() => engine.spectrumKeepalive().catch(() => {}), 2000);
}
function eqStopLive() {
  if (eqKeep) engine.spectrumStop().catch(() => {});
  clearInterval(eqKeep);
  eqKeep = 0;
  eqLive = null;
  eqDrawLive();
}
// Called with every spectrum reading (14-extras.js) while this window listens.
function eqSpectrumIn(bands) {
  if (!eqKeep || !eqDlg.open) return;
  eqLive = bands.map((v, i) => (eqLive && eqLive[i] > v ? Math.max(v, eqLive[i] - 1.5) : v));
  eqDrawLive();
}
function eqDrawLive() {
  if (!eqLive) { eqSpectrum.removeAttribute("d"); return; }
  const n = eqLive.length, y = (db) => eqH * (1 - Math.max(0, Math.min(1, (db + 90) / 90)));
  eqSpectrum.setAttribute("d", `M0 ${eqH}${eqLive.map((v, i) => `L${(((i + 0.5) / n) * eqW).toFixed(1)} ${y(v).toFixed(1)}`).join("")}L${eqW} ${eqH}Z`);
}
$("#eqShowLive").addEventListener("change", (e) => { settings.eqLive = e.target.checked; saveSettings(); if (e.target.checked) eqStartLive(); else { $("#eqLiveNote").textContent = ""; eqStopLive(); } });
