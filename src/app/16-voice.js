/* Sleekmeeter mixer UI, part 16 of 17: Voice and effects: Potato's voice effect, full compressor, gate and denoiser settings, and the reverb and delay sends.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

const voiceDlg = $("#voiceDlg"), voiceWhich = $("#voiceWhich");
const vNum = (unit, digits = 1) => (v) => `${v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}${unit}`;
const vSigned = (unit, digits = 1) => (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(digits)}${unit}`;
// Each tab's settings: [parameter, label, min, max, step, how it's shown, what it does]. A step
// of 0 is an on/off switch. "to" sets which way is neutral, so the slider fills from there.
const VOICE_TABS = {
  pitch: [
    ["Pitch.On", "Voice effect", 0, 1, 0, null, "Turns the pitch and formant changes below on or off."],
    ["Pitch.PitchValue", "Pitch", -12, 12, 0.5, vSigned(""), "In semitones. Lower is deeper, higher is lighter.", 0],
    ["Pitch.LoFormant", "Low formant", -12, 12, 0.5, vSigned(""), "How big your voice sounds. Lower sounds like a bigger person.", 0],
    ["Pitch.MedFormant", "Middle formant", -12, 12, 0.5, vSigned(""), "The character of the vowels.", 0],
    ["Pitch.HiFormant", "High formant", -12, 12, 0.5, vSigned(""), "The brightness of the voice.", 0],
    ["Pitch.DryWet", "Mix", -100, 100, 5, vSigned("%", 0), "+100% is only the effect. Lower blends in your own voice.", 0],
  ],
  comp: [
    ["Comp", "Compressor knob", 0, 10, 0.1, vNum(""), "Sets everything below in one move. Fine-tune it from there."],
    ["Comp.Threshold", "Threshold", -40, -3, 0.5, vNum(" dB"), "Sound louder than this gets turned down."],
    ["Comp.Ratio", "Ratio", 1, 8, 0.1, vNum(":1"), "How hard it's turned down. 3:1 is usual for a voice."],
    ["Comp.Attack", "Attack", 0, 200, 1, fmtMs, "How fast it reacts."],
    ["Comp.Release", "Release", 0, 5000, 10, fmtMs, "How fast it lets go again."],
    ["Comp.Knee", "Knee", 0, 1, 0.05, vNum("", 2), "0 starts suddenly, 1 eases in."],
    ["Comp.GainIn", "Input gain", -24, 24, 0.5, vSigned(" dB"), "Level going into the compressor.", 0],
    ["Comp.GainOut", "Output gain", -24, 24, 0.5, vSigned(" dB"), "Level coming out of it.", 0],
    ["Comp.MakeUp", "Automatic make-up", 0, 1, 0, null, "Brings the level back up after turning loud parts down."],
  ],
  gate: [
    ["Gate", "Gate knob", 0, 10, 0.1, vNum(""), "Sets the threshold in one move."],
    ["Gate.Threshold", "Threshold", -60, -10, 0.5, vNum(" dB"), "The gate closes when the sound is quieter than this."],
    ["Gate.Damping", "Damping", -60, -10, 0.5, vNum(" dB"), "How quiet a closed gate gets. −10 dB is gentle, −60 dB is silent."],
    ["Gate.BPSidechain", "Listens around", 100, 4000, 10, (v) => fmtHz(v), "The frequency that opens the gate. Your voice sits between 150 Hz and 1 kHz."],
    ["Gate.Attack", "Attack", 0, 1000, 1, fmtMs, "How fast it opens. Too slow cuts off the start of words."],
    ["Gate.Hold", "Hold", 0, 5000, 10, fmtMs, "How long it stays open after you stop talking."],
    ["Gate.Release", "Release", 0, 5000, 10, fmtMs, "How gently it closes."],
  ],
  noise: [
    ["Denoiser", "Denoiser", 0, 10, 0.1, vNum(""), "How much steady hiss and fan noise is taken out."],
    ["Denoiser.Threshold", "Noise floor", 0, 10, 0.1, vNum(""), "How loud a noise can be and still count as noise."],
    ["Denoiser.Bypass", "Bypass the denoiser", 0, 1, 0, null, "Hear the input without it, and keep the settings above."],
  ],
  fx: [
    ["Reverb", "Reverb", 0, 10, 0.1, vNum(""), "How much of this input goes to the reverb."],
    ["Delay", "Delay", 0, 10, 0.1, vNum(""), "How much goes to the delay (echo)."],
    ["Fx1", "External effect 1", 0, 10, 0.1, vNum(""), "How much goes to effect send 1, for hardware or an ASIO app."],
    ["Fx2", "External effect 2", 0, 10, 0.1, vNum(""), "How much goes to effect send 2."],
    ["PostReverb", "Reverb follows the fader", 0, 1, 0, null, "Turning the input down turns its reverb down too."],
    ["PostDelay", "Delay follows the fader", 0, 1, 0, null, "Turning the input down turns its delay down too."],
    ["PostFx1", "External effect 1 follows the fader", 0, 1, 0, null, "Turning the input down turns its send to effect 1 down too."],
    ["PostFx2", "External effect 2 follows the fader", 0, 1, 0, null, "Turning the input down turns its send to effect 2 down too."],
  ],
};
// Voices: pitch, then low, middle and high formant.
const VOICE_PRESETS = {
  deep: ["Deep", -4, -3, -2, -1], giant: ["Giant", -8, -8, -6, -3], light: ["Lighter", 4, 3, 2, 1],
  tiny: ["Tiny", 9, 8, 6, 4], disguise: ["Disguise", -2, 4, -3, 2],
};
let voiceTab = "pitch", voiceInputs = {}, voiceGeneration = 0, voiceTimer = 0, voiceTouched = 0;
const selectVoiceTab = bindTabs($("#voiceTabs"), (tab) => { voiceTab = tab; });
const voiceCh = () => chans.find((c) => c.prefix === voiceWhich.value);
const voiceUndo = valueRecorder();
const voiceStepped = () => { if (voiceDlg.open) { voiceTouched = 0; document.activeElement?.blur?.(); setTimeout(voiceRead, 120); } };
function voiceSend(name, value) { voiceTouched = performance.now(); voiceUndo.sent(name, value); sendFloat(name, value); }
// One setting's row. `name` is the whole parameter name. Returns { set(value) }.
function voiceRow(parent, name, [, label, min, max, step, format, hint, neutral]) {
  const id = `v_${name.replace(/\W/g, "_")}`, row = document.createElement("div");
  const about = Object.assign(document.createElement("p"), { className: "hint", id: `${id}_about`, textContent: hint });
  if (!step) {
    row.className = "voice-row";
    const wrap = Object.assign(document.createElement("label"), { className: "check" });
    const box = Object.assign(document.createElement("input"), { type: "checkbox", id });
    box.setAttribute("aria-describedby", about.id);
    wrap.append(box, Object.assign(document.createElement("span"), { textContent: label }));
    row.append(wrap, about);
    box.addEventListener("change", () => voiceSend(name, box.checked ? 1 : 0));
    parent.append(row);
    return { el: box, set: (v) => { box.checked = !!v; } };
  }
  row.className = "voice-row";
  const field = Object.assign(document.createElement("div"), { className: "field wide" });
  const range = Object.assign(document.createElement("input"), { type: "range", id });
  Object.assign(range, { min, max, step });
  range.setAttribute("aria-describedby", about.id);
  const out = document.createElement("output");
  out.htmlFor = id;
  field.append(Object.assign(document.createElement("label"), { htmlFor: id, textContent: label }), range, out);
  row.append(field, about);
  const paint = () => {
    const v = +range.value, at = (x) => ((x - min) / (max - min)) * 100, from = at(neutral ?? min), to = at(v);
    out.textContent = format(v);
    const [a, b] = from < to ? [from, to] : [to, from];
    range.style.setProperty("--track-bg", `linear-gradient(to right, var(--track) ${a}%, var(--acc) ${a}%, var(--acc) ${b}%, var(--track) ${b}%)`);
  };
  range.addEventListener("input", () => { paint(); voiceSend(name, +range.value); });
  if (neutral !== undefined) range.addEventListener("dblclick", () => { range.value = neutral; range.dispatchEvent(new Event("input")); });
  parent.append(row);
  return { el: range, set: (v) => { if (document.activeElement === range && performance.now() - voiceTouched < 900) return; range.value = v; paint(); } };
}
async function voiceBuild() {
  const ch = voiceCh(), generation = ++voiceGeneration;
  if (!ch) return;
  voiceInputs = {};
  const hw = isHw(ch);
  for (const [tab, rows] of Object.entries(VOICE_TABS)) {
    // Virtual inputs only have the effect sends.
    $(`#voiceTabs [data-tab="${tab}"]`).hidden = !hw && tab !== "fx";
    const box = $(`#voice_${tab}_rows`);
    box.replaceChildren();
    if (hw || tab === "fx") for (const r of rows) voiceInputs[`${ch.prefix}.${r[0]}`] = voiceRow(box, `${ch.prefix}.${r[0]}`, r);
  }
  const shared = $("#voice_fx_shared");
  shared.replaceChildren();
  for (const [name, label] of [["Fx.Reverb.On", "Reverb is on"], ["Fx.Reverb.AB", "Reverb: use memory B"], ["Fx.Delay.On", "Delay is on"], ["Fx.Delay.AB", "Delay: use memory B"]]) voiceInputs[name] = voiceRow(shared, name, [name, label, 0, 1, 0, null, ""]);
  const back = $("#voice_fx_returns");
  back.replaceChildren();
  const which = $("#voiceReturn").value;
  for (const [p, label] of [["ReturnReverb", "Reverb"], ["ReturnDelay", "Delay"], ["ReturnFx1", "External effect 1"], ["ReturnFx2", "External effect 2"]]) {
    voiceInputs[`${which}.${p}`] = voiceRow(back, `${which}.${p}`, [p, label, 0, 10, 0.1, vNum(""), ""]);
  }
  for (const about of [...shared.querySelectorAll(".hint"), ...back.querySelectorAll(".hint")]) about.remove();
  for (const el of [...shared.querySelectorAll("input"), ...back.querySelectorAll("input")]) el.removeAttribute("aria-describedby");
  selectVoiceTab(voiceTab);
  await voiceRead(generation);
}
async function voiceRead(generation = voiceGeneration) {
  const names = Object.keys(voiceInputs);
  const values = await engine.getFloats(names).catch((e) => { fail(e); return []; });
  if (generation !== voiceGeneration || !voiceDlg.open) return;
  names.forEach((n, i) => {
    const row = voiceInputs[n], missing = values[i] == null;
    row.el.closest(".voice-row").hidden = missing;
    voiceUndo.seen(n, values[i]);
    if (!missing) row.set(values[i]);
  });
}
function openVoice(ch, tab = "pitch") {
  if (!connected || !layout) return toast("Start Voicemeeter to change its effects");
  if (layout.edition !== 3) return toast("These effects need Voicemeeter Potato");
  if (voiceDlg.open) return;
  const last = voiceWhich.value, strips = chans.filter((c) => c.kind === "strip");
  voiceWhich.replaceChildren(...strips.map((c) => new Option(displayName(c), c.prefix)));
  const want = ch?.prefix || last || settings.ducking?.trigger || "Strip[0]";
  if (strips.some((c) => c.prefix === want)) voiceWhich.value = want;
  $("#voiceReturn").replaceChildren(...chans.filter((c) => c.kind === "bus").map((c) => new Option(`${c.info.id} · ${displayName(c)}`, c.prefix)));
  voiceTab = tab;
  voiceDlg.showModal();
  voiceBuild();
  clearInterval(voiceTimer);
  // The compressor and gate knobs move the settings under them, so keep reading.
  voiceTimer = setInterval(() => { if (!document.hidden && performance.now() - voiceTouched > 500) voiceRead(); }, 700);
}
voiceWhich.addEventListener("change", voiceBuild);
$("#voiceReturn").addEventListener("change", voiceBuild);
$("#voicePresets").addEventListener("click", (e) => {
  const id = e.target.closest("[data-voice]")?.dataset.voice, ch = voiceCh();
  if (!id || !ch) return;
  const set = (p, v) => { const n = `${ch.prefix}.${p}`; voiceInputs[n]?.set(v); voiceSend(n, v); };
  if (id === "off") return set("Pitch.On", 0);
  const [, pitch, lo, mid, hi] = VOICE_PRESETS[id];
  set("Pitch.PitchValue", pitch); set("Pitch.LoFormant", lo); set("Pitch.MedFormant", mid); set("Pitch.HiFormant", hi);
  set("Pitch.DryWet", 100); set("Pitch.On", 1);
});
$("#voicePresets").prepend(...Object.entries(VOICE_PRESETS).map(([id, [name]]) => {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: name });
  b.dataset.voice = id;
  return b;
}));
$("#voiceHear").addEventListener("click", () => { voiceDlg.close(); openHear(); });
voiceDlg.addEventListener("click", (e) => { if (e.target === voiceDlg) voiceDlg.close(); });
voiceDlg.addEventListener("close", () => { voiceGeneration++; voiceUndo.done(); clearInterval(voiceTimer); });

/* ---------- karaoke (the drawer's Sound tab, Banana and Potato) ---------- */
function karaokeField(parent, ch) {
  const row = Object.assign(document.createElement("div"), { className: "field wide" });
  const sel = Object.assign(document.createElement("select"), { id: "fKaraoke" });
  sel.append(new Option("Off", "0"), ...[1, 2, 3, 4].map((n) => new Option(`Way ${n}`, String(n))));
  row.append(Object.assign(document.createElement("label"), { htmlFor: "fKaraoke", textContent: "Remove vocals" }), sel);
  const hint = Object.assign(document.createElement("p"), { className: "hint", textContent: "Voicemeeter's karaoke: takes the singer out of music. It has four ways of doing it, so try which suits the song." });
  row.hidden = hint.hidden = true;
  parent.append(row, hint);
  engine.getFloats([`${ch.prefix}.Karaoke`]).then(([v]) => { if (v != null) { row.hidden = hint.hidden = false; sel.value = String(Math.round(v)); } }).catch(() => {});
  sel.addEventListener("change", () => sendFloat(`${ch.prefix}.Karaoke`, +sel.value));
}
