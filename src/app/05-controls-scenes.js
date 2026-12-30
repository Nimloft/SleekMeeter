/* Sleekmeeter mixer UI, part 5 of 20: MIDI controllers, scenes and automatic scene switching.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- MIDI controller (midi.rs) ---------- */
// Learned controls, each with an action like a shortcut's. "fader" moves a level.
const MI = () => (settings.midi = Object.assign({}, DEFAULT_SETTINGS.midi, settings.midi, { maps: (settings.midi && settings.midi.maps) || [] }));
const MIDI_ACTIONS = [["fader", "Move the level"], ["appfader", "App volume: move with a knob or fader"], ["morphfader", "Scene morph: move with a knob or fader"], ...ACTIONS.filter(([v]) => !["ptt", "ptm", "gamemixer"].includes(v))];
let midiLearning = false, midiLearnTimer = null, midiStatusTimer = null;
const midiName = (m) => (m.kind === "pb" ? `Pitch bend · ch ${m.ch + 1}` : `${m.kind === "cc" ? "CC" : "Note"} ${m.num} · ch ${m.ch + 1}`);
function stopMidiLearn() {
  if (!midiLearning) return;
  midiLearning = false;
  clearTimeout(midiLearnTimer);
  engine.midiLearn(false).catch(() => {});
  renderMidi();
}
function renderMidi() {
  const list = $("#midiList");
  list.textContent = "";
  MI().maps.forEach((m, idx) => {
    const row = document.createElement("div");
    row.className = "hotkey";
    const ctl = document.createElement("span");
    ctl.className = "midi-control";
    ctl.append(midiName(m));
    if (m.dev) ctl.append(Object.assign(document.createElement("small"), { textContent: ` · ${m.dev}` }));
    ctl.title = `${midiName(m)}${m.dev ? ` on ${m.dev}` : ""}`;
    const boxes = actionBoxes(m, MIDI_ACTIONS, `What ${midiName(m)} does`, saveSettings);
    row.append(ctl, ...boxes,
      removeButton(`Remove ${midiName(m)}`, () => { MI().maps.splice(idx, 1); saveSettings(); renderMidi(); }));
    if (m.kind === "cc") {
      const rel = document.createElement("select");
      rel.className = "midi-rel";
      rel.setAttribute("aria-label", "Kind of knob");
      rel.append(new Option("Knob or fader with an end", "0"), ...[1, 2, 3].map((n) => new Option(`Endless knob, type ${n}`, n)));
      rel.value = String(m.rel || 0);
      const turns = () => ["fader", "appfader", "morphfader"].includes(m.action);
      rel.hidden = !turns();
      rel.addEventListener("change", () => { if (+rel.value) m.rel = +rel.value; else delete m.rel; saveSettings(); });
      boxes[0].addEventListener("change", () => { rel.hidden = !turns(); });
      row.append(rel);
    }
    list.appendChild(row);
  });
  const add = $("#addMidi");
  add.textContent = midiLearning ? "Cancel" : "Add a control";
  if (midiLearning) {
    const row = document.createElement("div");
    row.className = "hotkey";
    row.append(Object.assign(document.createElement("span"), { className: "midi-control learning", textContent: "Move a fader or knob, or press a button…" }));
    list.appendChild(row);
  }
}
async function refreshMidiStatus() {
  const el = $("#midiStatus");
  if (!MI().on) { el.textContent = ""; return; }
  let st;
  try { st = await engine.midiStatus(); } catch (_) { return; }
  el.textContent = "";
  const devices = st.devices || [];
  if (!devices.length) { el.textContent = "No MIDI controllers found. Plug one in; Sleekmeeter finds it within a second."; return; }
  const open = devices.filter((d) => d.open).map((d) => d.name);
  const parts = [];
  if (open.length) parts.push(`Listening to ${open.join(", ")}.`);
  if ((st.feedback || []).length) parts.push(`Sending levels and lights to ${st.feedback.join(", ")}.`);
  else if (open.length && MI().feedback) parts.push("None of them takes levels and lights back.");
  else if (!midiLearning && !MI().maps.length) parts.push(`Found ${devices.map((d) => d.name).join(", ")}. Add a control to start.`);
  el.append(parts.join(" "));
  for (const d of devices.filter((d) => d.error)) {
    el.append(" ", Object.assign(document.createElement("span"), { className: "bad", textContent: `${d.name}: ${d.error}` }));
  }
}
function syncMidi() {
  const on = !!MI().on;
  $("#midiOn").checked = on;
  $("#midiFeedback").checked = !!MI().feedback;
  $('[data-needs="midi"]').hidden = !on;
  if (!on) stopMidiLearn();
  renderMidi();
  refreshMidiStatus();
  clearInterval(midiStatusTimer);
  if (on && settingsDlg.open) midiStatusTimer = setInterval(() => { if (settingsDlg.open) refreshMidiStatus(); else clearInterval(midiStatusTimer); }, 2000);
}
$("#midiOn").addEventListener("change", (e) => { MI().on = e.target.checked; saveSettings(); syncMidi(); });
$("#midiFeedback").addEventListener("change", (e) => { MI().feedback = e.target.checked; saveSettings(); setTimeout(refreshMidiStatus, 1200); });
$("#addMidi").addEventListener("click", () => {
  if (midiLearning) { stopMidiLearn(); return; }
  midiLearning = true;
  engine.midiLearn(true).catch(fail);
  renderMidi();
  clearTimeout(midiLearnTimer);
  midiLearnTimer = setTimeout(() => { stopMidiLearn(); toast("Nothing heard from a MIDI controller. Is it plugged in?"); }, 20000);
});
function onMidiLearned(c) {
  if (!midiLearning || !c) return;
  midiLearning = false;
  clearTimeout(midiLearnTimer);
  // Pads and keys send notes, so they start as buttons; faders and knobs move a level.
  const m = { dev: c.dev || "", kind: c.kind, ch: c.ch, num: c.num, action: c.kind === "note" ? "mute" : "fader", target: "Strip[0]" };
  MI().maps.push(m);
  saveSettings();
  renderMidi();
  refreshMidiStatus();
  toast(`Learned ${midiName(m)}. Choose what it does.`);
}
settingsDlg.addEventListener("close", stopMidiLearn);

/* ---------- macros (macros.rs) ---------- */
// Several actions in a row under one name: { name, steps: [{ action, target }] }.
const MACRO_STEPS = 40;
const macros = () => (Array.isArray(settings.macros) ? settings.macros : (settings.macros = []));
const MACRO_ACTIONS = [["wait", "Wait"], ["if", "Only if…"], ["endif", "From here, always"], ...ACTIONS.filter(([v]) => !["ptt", "ptm", "gamemixer", "macro"].includes(v))];
const MACRO_REPEATS = [1, 2, 3, 4, 5, 10, 20, 50, 100, 0];
let macrosRunning = [], macroApps = [];
// What went wrong last time a macro ran: name → { step, error }.
const macroErrors = new Map();
function onMacroError(e) {
  if (!e?.name) return;
  macroErrors.set(e.name, e);
  toast(`“${e.name}”, step ${e.step}: ${e.error}`);
  paintMacros(macrosRunning);
}
const freeMacroName = (base) => {
  let name = base.slice(0, 40), n = 2;
  while (macros().some((m) => m.name.toLowerCase() === name.toLowerCase())) name = `${base.slice(0, 35)} (${n++})`;
  return name;
};
function renderMacros() {
  refreshScenes();
  if (!macroApps.length) engine.runningApps().then((a) => { macroApps = a; }).catch(() => {});
  const box = $("#macroList");
  box.textContent = "";
  macros().forEach((m, idx) => {
    m.steps = Array.isArray(m.steps) ? m.steps : [];
    const card = Object.assign(document.createElement("div"), { className: "macro" });
    card.dataset.name = m.name;
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", m.name);
    const head = Object.assign(document.createElement("div"), { className: "macro-head" });
    const name = Object.assign(document.createElement("input"), { type: "text", value: m.name, maxLength: 40, autocomplete: "off", spellcheck: false });
    name.setAttribute("aria-label", "Macro name");
    name.addEventListener("change", () => {
      const to = name.value.trim().replace(/\s+/g, " ");
      if (!to || macros().some((o) => o !== m && o.name.toLowerCase() === to.toLowerCase())) { if (to) toast("Another macro has that name"); name.value = m.name; return; }
      const from = m.name;
      m.name = card.dataset.name = to;
      renameEverywhere("macro", from, to);
      renderHotkeys(); renderMidi();
    });
    const run = Object.assign(document.createElement("button"), { type: "button", className: "btn macro-run" });
    run.addEventListener("click", async () => {
      macroErrors.delete(m.name);
      try { await saveNow(); await engine.macroRun(m.name); } catch (e) { fail(e); }
    });
    const copy = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Duplicate" });
    copy.addEventListener("click", () => {
      macros().splice(macros().indexOf(m) + 1, 0, { ...clone(m), name: freeMacroName(m.name) });
      saveSettings(); renderMacros();
      $("#macroList").children[idx + 1]?.querySelector("input")?.focus();
    });
    head.append(name, run, copy, confirmButton("Delete", `Delete ${m.name}`, () => { macros().splice(macros().indexOf(m), 1); saveSettings(); renderMacros(); }));
    const steps = Object.assign(document.createElement("ol"), { className: "macro-steps" });
    m.steps.forEach((s, i) => {
      const li = Object.assign(document.createElement("li"), { className: "hotkey macro-step" });
      const move = (label, to, path) => {
        const b = removeButton(label, () => { m.steps.splice(to, 0, m.steps.splice(i, 1)[0]); saveSettings(); renderMacros(); $("#macroList").children[idx]?.querySelectorAll(".macro-step")[to]?.querySelector("select")?.focus(); });
        b.innerHTML = `<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
        b.disabled = to < 0 || to >= m.steps.length;
        return b;
      };
      li.append(...actionBoxes(s, MACRO_ACTIONS, `Step ${i + 1}`, saveSettings),
        move("Move up", i - 1, "M5 12l5-5 5 5"), move("Move down", i + 1, "M5 8l5 5 5-5"),
        removeButton("Remove step", () => { m.steps.splice(i, 1); saveSettings(); renderMacros(); }));
      steps.append(li);
    });
    const add = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Add a step" });
    add.disabled = m.steps.length >= MACRO_STEPS;
    add.addEventListener("click", () => {
      m.steps.push({ action: "mute", target: "Strip[0]" });
      saveSettings(); renderMacros();
      [...$("#macroList").children[idx].querySelectorAll(".macro-step")].pop()?.querySelector("select")?.focus();
    });
    const foot = Object.assign(document.createElement("div"), { className: "macro-foot" });
    const repeat = document.createElement("select"), times = Number.isInteger(m.repeat) ? m.repeat : 1;
    repeat.setAttribute("aria-label", "Repeat");
    for (const n of MACRO_REPEATS.includes(times) ? MACRO_REPEATS : [...MACRO_REPEATS, times]) repeat.append(new Option(n === 1 ? "Run once" : n ? `Run ${n} times` : "Repeat until I stop it", n));
    repeat.value = times;
    repeat.addEventListener("change", () => { if (+repeat.value === 1) delete m.repeat; else m.repeat = +repeat.value; saveSettings(); });
    foot.append(add, repeat);
    card.append(head, steps, foot);
    box.append(card);
  });
  paintMacros(macrosRunning);
}
function paintMacros(names) {
  macrosRunning = names || [];
  for (const card of $("#macroList").children) {
    const on = macrosRunning.includes(card.dataset.name);
    card.classList.toggle("running", on);
    $(".macro-run", card).textContent = on ? "Stop" : "Run";
    // Under the step it was: what went wrong last time.
    const wrong = macroErrors.get(card.dataset.name);
    [...card.querySelectorAll(".macro-step")].forEach((li, i) => {
      li.querySelector(".problems")?.remove();
      if (wrong?.step === i + 1) li.append(Object.assign(document.createElement("p"), { className: "problems", textContent: wrong.error }));
    });
  }
}
$("#addMacro").addEventListener("click", () => {
  let n = macros().length + 1;
  while (macros().some((m) => m.name === `Macro ${n}`)) n++;
  macros().push({ name: `Macro ${n}`, steps: [{ action: "mute", target: "Strip[0]" }, { action: "wait", target: "1000" }] });
  saveSettings();
  renderMacros();
  const input = [...document.querySelectorAll("#macroList .macro-head input")].pop();
  input.focus(); input.select();
});

/* ---------- renaming things other settings point to ---------- */
// Everything that names a scene, an output profile, a sound or a macro: rules, shortcuts, MIDI, Twitch, OBS
// and macro steps follow a new name. Stream Deck keys and phones keep the old one, so it's
// remembered in "renames" for them.
function renameEverywhere(kind, from, to) {
  const swap = (o, key) => { if (o && o[key] === from) o[key] = to; };
  const tw = settings.twitch || {}, obs = settings.obs || {};
  for (const r of settings.sceneRules || []) {
    if (kind === "scene") { swap(r, "scene"); swap(r, "restore"); }
    if (kind === "output") swap(r, "outputs");
    if (kind === "view") swap(r, "view");
    if (kind === "macro") { swap(r, "macro"); swap(r, "endMacro"); }
  }
  if (kind === "eqpreset") for (const r of settings.deviceEq || []) swap(r, "preset");
  const uses = [...(settings.hotkeys || []), ...((settings.midi || {}).maps || []), ...(tw.commands || []), ...(tw.rewards || []), ...(tw.events || []), ...macros().flatMap((m) => m.steps || []), ...(settings.show?.cues || []).flatMap((c) => c.steps || [])];
  for (const a of uses) {
    if (kind === "eqpreset") { // "Bus[0]:My EQ"
      const at = String(a.target || "").indexOf(":");
      if (a.action === kind && at > 0 && a.target.slice(at + 1) === from) a.target = a.target.slice(0, at + 1) + to;
    } else if (a.action === kind || (kind === "sound" && a.action === "soundstopone")) swap(a, "target");
    else if (a.action === "if") for (const not of ["", "!"]) if (a.target === `${not}${kind}:${from}`) { a.target = `${not}${kind}:${to}`; break; }
  }
  if (kind === "scene") {
    swap(settings.morph, "a"); swap(settings.morph, "b");
    if (settings.sceneFades && from in settings.sceneFades) { settings.sceneFades[to] = settings.sceneFades[from]; delete settings.sceneFades[from]; }
    knownScenes = knownScenes.map((n) => (n === from ? to : n));
    for (const r of obs.rules || []) swap(r, "scene");
    swap(obs, "liveScene"); swap(obs, "offScene");
    for (const v of mixerViews()) swap(v, "scene");
  }
  settings.renames = [...(settings.renames || []).filter((r) => !(r.kind === kind && (r.from === from || r.from === to))), { kind, from, to }].slice(-50);
  saveSettings();
}
// A new scene or profile takes over a name that was once renamed to something else.
function nameTaken(kind, name) {
  const before = (settings.renames || []).length;
  settings.renames = (settings.renames || []).filter((r) => !(r.kind === kind && r.from === name));
  if (settings.renames.length !== before) saveSettings();
}

/* ---------- scenes ---------- */
const dlg = $("#scenesDlg"), list = $("#sceneList");
let previewScene = "";
let previewGeneration = 0;
function closeScenePreview() {
  previewGeneration++;
  previewScene = "";
  $("#scenePreview").hidden = true;
}
dlg.addEventListener("close", closeScenePreview);
$("#scenePreviewCancel").addEventListener("click", closeScenePreview);
$("#sceneApply").addEventListener("click", async () => {
  const name = previewScene;
  if (!name) return;
  $("#sceneApply").disabled = true;
  try { await engine.loadScene(name); setScene(name); toast(`Loaded “${name}”`, sceneUndoButton(name)); dlg.close(); }
  catch (e) { fail(e); if (previewScene === name) $("#sceneApply").disabled = false; }
});
async function openScenePreview(name) {
  const generation = ++previewGeneration;
  const result = $("#sceneChanges");
  const add = (text) => result.append(Object.assign(document.createElement("li"), { textContent: text }));
  previewScene = "";
  paintSceneFade(name);
  $("#scenePreviewTitle").textContent = `Preview “${name}”`;
  $("#scenePreview").hidden = false;
  $("#sceneApply").disabled = $("#sceneTry").disabled = $("#sceneFade").disabled = true;
  result.textContent = "";
  add("Reading saved mix…");
  try {
    const saved = await engine.scenePreview(name);
    if (generation !== previewGeneration) return;
    result.textContent = "";
    let hasRoutes = false;
    const differs = (a, b) => typeof a === "number" && typeof b === "number" ? Math.abs(a - b) >= 0.05 : a !== b;
    const compare = (label, a, b, format) => {
      if (a != null && b != null && differs(a, b)) add(`${label} · ${format(a)} → ${format(b)}`);
    };
    const db = (x) => `${Number(x).toFixed(1)} dB`;
    const on = (x) => x ? "on" : "off";
    for (const ch of chans) {
      const target = saved.channels?.[ch.prefix], live = ch.data;
      if (!target || !live) continue;
      const label = displayName(ch);
      compare(`${label} level`, live.gain, target.gain, db);
      compare(`${label} mute`, live.mute, target.mute, on);
      if (ch.kind === "bus") compare(`${label} bus mode`, live.mode, target.mode, (m) => BUS_MODE_NAMES[String(m).toLowerCase()] || m);
      for (const bus of chans.filter((c) => c.kind === "bus")) {
        const id = bus.info.id, kind = id[0].toLowerCase(), index = Number(id.slice(1) || "1") - 1;
        hasRoutes ||= Array.isArray(target[kind]);
        compare(`${label} → ${displayName(bus)} route`, live[kind]?.[index], target[kind]?.[index], on);
        compare(`${label} → ${displayName(bus)} level`, live.layers?.[bus.i], target.layers?.[bus.i], db);
      }
    }
    // Many settings each, so say whether they differ rather than list them.
    for (const part of ["eq", "effects"]) {
      for (const ch of chans) {
        const want = saved.channels?.[ch.prefix]?.[part], names = Object.keys(want || {});
        if (!names.length) continue;
        const now = await engine.getFloats(names).catch(() => []);
        if (generation !== previewGeneration) return;
        if (names.some((n, i) => now[i] != null && Math.abs(now[i] - want[n]) > 0.02 * Math.max(1, Math.abs(want[n])))) add(part === "eq" ? `${displayName(ch)} · the equalizer will change` : `${displayName(ch)} · voice and effects will change`);
      }
    }
    for (const [key, target] of Object.entries(saved.mics || {})) {
      const live = saved.currentMics?.[key];
      if (key === "_soundFx") {
        // The Sound tab of every channel (EQ preset, Steadier volume, Volume limit).
        for (const prefix of new Set([...Object.keys(target || {}), ...Object.keys(live || {})])) {
          const ch = chans.find((c) => c.prefix === prefix);
          if (JSON.stringify(live?.[prefix] || {}) !== JSON.stringify(target?.[prefix] || {})) add(`${ch ? displayName(ch) : prefix} · EQ preset, Steadier volume or Volume limit will change`);
        }
        continue;
      }
      if (key === "_autoUpmix") {
        // Auto upmix: on or off, and which output, input and up mix (saved since 0.24.0-beta.6).
        const was = { on: false, ...live }, will = { ...was, ...target };
        compare("Auto upmix", !!was.on, !!will.on, on);
        if (was.on && will.on && ["bus", "source", "mode"].some((k) => was[k] !== will[k])) add("Auto upmix · its output, input or up mix will change");
        continue;
      }
      if (key === "_apps") {
        // App volumes and channels. An app that isn't open keeps its volume, so it's left out.
        const plays = (id) => (id ? displayNameSafe(channelForDevice(id)) || playbackName(id) : "Windows default");
        for (const [exe, want] of Object.entries(target || {})) {
          const app = want.name || exeName(exe), is = live?.[exe] || {};
          compare(`${app} volume`, is.volume, want.volume, (x) => `${Math.round(x)}%`);
          compare(`${app} mute`, is.mute, want.mute, on);
          if (want.route != null && !samePlaybackDevice(is.route || "", want.route)) add(`${app} plays through · ${plays(is.route)} → ${plays(want.route)}`);
        }
        continue;
      }
      const ch = chans.find((c) => c.prefix === key);
      const label = ch ? displayName(ch) : key;
      if (saved.partial) {
        if (!target.chain && live?.chain) add(`${label} processing · remove chain`);
        else if (target.chain && !live?.chain) add(`${label} processing · restore saved chain`);
        else if (target.chain) {
          for (const field of new Set([...Object.keys(live.chain), ...Object.keys(target.chain)])) {
            if (["id", "target"].includes(field)) continue;
            if (JSON.stringify(live.chain[field]) !== JSON.stringify(target.chain[field])) add(`${label} processing · ${field} will change`);
          }
        }
        if (JSON.stringify(live?.live) !== JSON.stringify(target.live)) add(`${label} processing · bypass or live strength will change`);
        if (JSON.stringify(live?.states) !== JSON.stringify(target.states)) add(`${label} processing · saved plugin settings will change`);
        continue;
      }
      if (!live) continue;
      compare(`${label} mic chain bypass`, live.off, target.off, on);
      compare(`${label} mic strength`, live.strength, target.strength, (x) => `${x}%`);
    }
    if (!result.childElementCount) add(saved.channels ? "No differences found in the available preview data." : "This scene has no saved preview data.");
    if (!saved.partial && !hasRoutes) add("Routing preview is unavailable for this scene. Save it again to capture routes.");
    add(saved.partial ? "Only the selected channels and controls will change. Devices stay as they are." : "Applying also restores the Voicemeeter settings stored in the scene file.");
    previewScene = name;
    $("#sceneApply").disabled = $("#sceneTry").disabled = $("#sceneFade").disabled = false;
    $("#sceneApply").focus();
  } catch (e) {
    if (generation !== previewGeneration) return;
    result.textContent = "";
    add(String(e));
  }
}
// Save the mix as it is now over a scene, keeping what that scene covers (all of it, or parts).
async function updateScene(name) {
  const saved = await engine.scenePreview(name);
  await engine.saveScene(name, saved?.partial ? saved.scope : null, !!saved?.mics?._apps);
}
// Two clicks for anything that can't be taken back: the button asks "Confirm" for 3 seconds.
function confirmButton(label, about, run) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "btn del", textContent: label });
  b.setAttribute("aria-label", about);
  let armed = 0;
  b.addEventListener("click", async () => {
    if (!armed) { b.textContent = "Confirm"; armed = setTimeout(() => { armed = 0; b.textContent = label; }, 3000); return; }
    clearTimeout(armed);
    armed = 0;
    b.textContent = label;
    try { await run(); } catch (e) { fail(e); }
  });
  return b;
}
// A list row turns into a small form: a name, Rename and Cancel. `run(newName)` may throw.
function renameForm(li, name, label, cancelled, run) {
  const form = Object.assign(document.createElement("form"), { className: "scene-rename" });
  const input = Object.assign(document.createElement("input"), { type: "text", value: name, maxLength: 48, autocomplete: "off", spellcheck: false });
  input.setAttribute("aria-label", label);
  const cancel = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Cancel" });
  form.append(input, Object.assign(document.createElement("button"), { type: "submit", className: "btn primary", textContent: "Rename" }), cancel);
  cancel.addEventListener("click", cancelled);
  input.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelled(); } });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const want = input.value.trim().replace(/\s+/g, " ");
    if (!want || want === name) return cancelled();
    try { await run(want); } catch (err) { fail(err); input.focus(); }
  });
  li.replaceChildren(form);
  input.focus();
  input.select();
}
function startSceneRename(li, name) {
  renameForm(li, name, "New scene name", renderScenes, async (want) => {
    const to = await engine.renameScene(name, want);
    renameEverywhere("scene", name, to);
    if ($("#sceneNow b")?.textContent === name) setScene(to);
    if (previewScene === name) closeScenePreview();
    toast(`Renamed to “${to}”`);
    await renderScenes();
    renderRules();
  });
}
async function renderScenes() {
  const names = await engine.listScenes().then((n) => { setKnownScenes(n); return n; }, (e) => { fail(e); return []; });
  paintMorph();
  list.textContent = "";
  if (!names.length) {
    list.appendChild(Object.assign(document.createElement("li"), { className: "empty", textContent: "No scenes yet. Set up your mix, name it below and save it." }));
    return;
  }
  for (const n of names) {
    const li = document.createElement("li");
    const load = Object.assign(document.createElement("button"), { type: "button", className: "load", textContent: n });
    load.addEventListener("click", () => openScenePreview(n));
    const update = confirmButton("Update", `Save the current mix over ${n}`, async () => { await updateScene(n); setScene(n); if (previewScene === n) closeScenePreview(); toast(`Updated “${n}”`); });
    update.title = "Save the mix as it is now over this scene";
    const rename = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Rename" });
    rename.setAttribute("aria-label", `Rename ${n}`);
    rename.addEventListener("click", () => startSceneRename(li, n));
    const del = confirmButton("Delete", `Delete ${n}`, async () => { await engine.deleteScene(n); if (settings.sceneFades?.[n] != null) { delete settings.sceneFades[n]; saveSettings(); } if ($("#sceneNow b")?.textContent === n) $("#sceneNow").hidden = true; toast(`Deleted “${n}”`); renderScenes(); });
    li.append(load, update, rename, del);
    list.appendChild(li);
  }
}
function setScene(n) {
  const el = $("#sceneNow");
  el.hidden = false; el.textContent = "";
  el.append("Scene: ", Object.assign(document.createElement("b"), { textContent: n }));
}
$("#scenesBtn").addEventListener("click", () => {
  renderScenes();
  renderRules();
  const choices = $("#sceneChannels");
  choices.textContent = "";
  for (const ch of chans) {
    const label = document.createElement("label"), input = document.createElement("input");
    label.className = "check"; input.type = "checkbox"; input.value = ch.prefix; input.checked = true;
    label.append(input, document.createTextNode(displayName(ch))); choices.append(label);
  }
  engine.runningApps().then((apps) => {
    const dl = $("#appList");
    dl.textContent = "";
    for (const a of apps) dl.appendChild(new Option(a));
  }).catch(() => {});
  dlg.showModal();
});

/* ---------- automatic switching (main.rs, triggers.rs) ---------- */
let sceneNames = [], ruleDevices = [];
const RULE_MORE = 3;
const RULE_WHEN = [["", "An app runs"], ["device", "A device connects"], ["time", "At a time of day"], ["discord", "I join a Discord call"],
  ["live", "I go live (OBS)"], ["recording", "OBS is recording"]];
// Monday first, as Windows shows weeks in most places. 0 = Sunday, like the app counts them.
const RULE_DAYS = [1, 2, 3, 4, 5, 6, 0];
const dayName = (d, weekday) => new Intl.DateTimeFormat(SleekI18n.current(), { weekday }).format(new Date(2024, 8, 1 + d)); // 1 September 2024 was a Sunday
// A list box of [value, text] pairs that saves what's picked under r[key].
function ruleSelect(r, key, label, pairs) {
  const sel = document.createElement("select");
  sel.setAttribute("aria-label", label);
  for (const [v, text] of pairs) sel.appendChild(new Option(text, v));
  if (r[key] && ![...sel.options].some((o) => o.value === r[key])) sel.appendChild(new Option(`${r[key]} (deleted)`, r[key]));
  sel.value = r[key] || "";
  sel.addEventListener("change", () => { r[key] = sel.value; saveSettings(); });
  return sel;
}
// What the rule waits for, next to the "when" box.
function ruleWhat(r) {
  const box = Object.assign(document.createElement("div"), { className: "rule-what" });
  if (r.when === "device") {
    const sel = ruleSelect(r, "device", "Device", [["", "Choose a device…"], ...ruleDevices.map((n) => [n, n])]);
    const gone = [...sel.options].find((o) => o.value === r.device && !ruleDevices.includes(r.device));
    if (gone && r.device) gone.textContent = `${r.device} (not connected)`;
    box.append(sel);
  } else if (r.when === "time") {
    r.from ||= "20:00"; r.to ||= "23:00";
    const time = (key, label) => {
      const el = Object.assign(document.createElement("input"), { type: "time", value: r[key], required: true });
      el.setAttribute("aria-label", label);
      el.addEventListener("change", () => { if (el.value) { r[key] = el.value; saveSettings(); } else el.value = r[key]; });
      return el;
    };
    const days = Object.assign(document.createElement("span"), { className: "rule-days" });
    days.setAttribute("role", "group");
    days.setAttribute("aria-label", "Days");
    const on = () => (Array.isArray(r.days) && r.days.length ? r.days : [0, 1, 2, 3, 4, 5, 6]);
    for (const d of RULE_DAYS) {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "tog", textContent: dayName(d, "short") });
      b.dataset.noI18n = "";
      b.setAttribute("aria-label", dayName(d, "long"));
      b.setAttribute("aria-pressed", String(on().includes(d)));
      b.addEventListener("click", () => {
        const set = new Set(on());
        if (!set.delete(d)) set.add(d);
        if (!set.size) return toast("Keep at least one day");
        r.days = [...set].sort();
        b.setAttribute("aria-pressed", String(set.has(d)));
        saveSettings();
      });
      days.append(b);
    }
    box.append(time("from", "From"), Object.assign(document.createElement("span"), { textContent: "to" }), time("to", "Until"), days);
  } else if (r.when === "discord") {
    if (!settings.discord?.on) box.append(Object.assign(document.createElement("span"), { className: "hint", textContent: "Needs the Discord link in Settings → Connected apps." }));
  } else if (r.when === "live" || r.when === "recording") {
    if (!settings.obs?.on) box.append(Object.assign(document.createElement("span"), { className: "hint", textContent: "Needs the OBS link in Settings → Connected apps." }));
  } else {
    const app = Object.assign(document.createElement("input"), { type: "text", value: r.app || "", placeholder: "e.g. valorant.exe", spellcheck: false, autocomplete: "off" });
    app.setAttribute("list", "appList"); app.setAttribute("aria-label", "App");
    app.addEventListener("change", () => { r.app = app.value.trim().toLowerCase(); app.value = r.app; saveSettings(); });
    box.append(app);
  }
  return box;
}
async function renderRules() {
  const [names, devices] = await Promise.all([engine.listScenes().catch(() => []), engine.devices().catch(() => ({}))]);
  sceneNames = names;
  ruleDevices = [...new Set([...(devices.outputs || []), ...(devices.inputs || [])].filter((d) => d.type === "wdm").map((d) => d.name))].sort((x, y) => x.localeCompare(y));
  const listEl = $("#ruleList");
  listEl.textContent = "";
  const rules = settings.sceneRules || (settings.sceneRules = []);
  const profileNames = (settings.outputProfiles || []).map((p) => p.name), macroNames = macros().map((m) => m.name);
  $("#rulesEmpty").hidden = sceneNames.length > 0 || profileNames.length > 0 || macroNames.length > 0 || rules.length > 0;
  rules.forEach((r, idx) => {
    const wrap = Object.assign(document.createElement("div"), { className: "rule-wrap" });
    wrap.setAttribute("role", "group");
    wrap.setAttribute("aria-label", `Rule ${idx + 1}`);
    const row = Object.assign(document.createElement("div"), { className: "rule rule-when" });
    const when = ruleSelect(r, "when", "When", RULE_WHEN);
    let what = ruleWhat(r);
    when.addEventListener("change", () => { const next = ruleWhat(r); what.replaceWith(next); what = next; saveSettings(); });
    row.append(when, what, removeButton("Remove rule", () => { rules.splice(idx, 1); saveSettings(); renderRules(); }));
    // More things that have to be true (or not) at the same time.
    r.and = Array.isArray(r.and) ? r.and : [];
    const more = r.and.map((c, n) => {
      const line = Object.assign(document.createElement("div"), { className: "rule rule-when rule-and" });
      const how = document.createElement("select");
      how.setAttribute("aria-label", "And, or and not");
      how.append(new Option("and", ""), new Option("and not", "not"));
      how.value = c.not ? "not" : "";
      how.addEventListener("change", () => { c.not = how.value === "not"; saveSettings(); });
      const also = ruleSelect(c, "when", "When", RULE_WHEN);
      let its = ruleWhat(c);
      also.addEventListener("change", () => { const next = ruleWhat(c); its.replaceWith(next); its = next; saveSettings(); });
      line.append(how, also, its, removeButton("Remove condition", () => { r.and.splice(n, 1); saveSettings(); renderRules(); }));
      return line;
    });
    const another = Object.assign(document.createElement("button"), { type: "button", className: "btn rule-more", textContent: "Add a condition" });
    another.disabled = r.and.length >= RULE_MORE;
    another.addEventListener("click", async () => {
      r.and.push({ when: "discord" });
      saveSettings();
      await renderRules();
      [...$("#ruleList").children[idx].querySelectorAll(".rule-and")].pop()?.querySelectorAll("select")[1].focus();
    });
    const part = (label, ...boxes) => {
      const line = Object.assign(document.createElement("div"), { className: "rule-part" });
      const grid = Object.assign(document.createElement("div"), { className: "rule-boxes" });
      grid.append(...boxes);
      line.append(Object.assign(document.createElement("span"), { textContent: label }), grid);
      return line;
    };
    const theme = ruleSelect({ theme: RETIRED[r.theme] || r.theme || "" }, "theme", "Theme while it lasts", [["", "Keep my theme"], ...allThemes().map(([id, name]) => [id, `Theme: ${name}`])]);
    theme.addEventListener("change", () => { r.theme = theme.value; saveSettings(); });
    // Keep NVIDIA's mic clean-up off the GPU while a heavy game runs, before it can fall behind.
    const mic = document.createElement("select");
    mic.setAttribute("aria-label", "Mic clean-up while it runs");
    mic.append(new Option("Mic clean-up as usual", ""), new Option("Mic clean-up: keep it off the GPU", "cpu"));
    mic.value = r.micCpu ? "cpu" : "";
    mic.title = "Noise removal uses CPU · RNNoise and NVIDIA's echo removal pauses while the app runs, so a heavy game can't make your voice robotic";
    mic.addEventListener("change", () => { r.micCpu = mic.value === "cpu"; saveSettings(); });
    const runs = (none) => [["", none], ...macroNames.map((n) => [n, `Run: ${n}`])];
    wrap.append(row, ...more, another,
      part("Then", ruleSelect(r, "scene", "Scene to load", [["", "Keep the mix"], ...sceneNames.map((n) => [n, n])]),
        ruleSelect(r, "outputs", "Output profile while it lasts", [["", "Keep my outputs"], ...profileNames.map((n) => [n, `Outputs: ${n}`])]),
        ruleSelect(r, "view", "Mixer view while it lasts", [["", "Keep the view"], ...mixerViews().map((v) => [v.name, `View: ${v.name}`])]),
        theme, mic, ruleSelect(r, "macro", "Macro to run", runs("No macro"))),
      part("When it ends", ruleSelect(r, "restore", "Scene to load when it ends", [["", "Keep the scene"], ...sceneNames.map((n) => [n, `Load ${n}`])]),
        ruleSelect(r, "endMacro", "Macro to run when it ends", runs("No macro"))));
    if (rules.length > 1) wrap.append(part("If several apply", ruleSelect(r, "priority", "Which rule wins", [["", "The latest one wins"], ["high", "This one wins"], ["low", "The others win"]])));
    listEl.appendChild(wrap);
  });
}
$("#addRule").addEventListener("click", async () => {
  settings.sceneRules = settings.sceneRules || [];
  settings.sceneRules.push({ when: "", app: "", scene: sceneNames[0] || "", restore: "", outputs: "", theme: "" });
  await renderRules();
  [...document.querySelectorAll("#ruleList .rule-when select")].pop()?.focus();
});

/* ---------- sharing scenes, macros and EQ presets (share.rs) ---------- */
const shareDlg = $("#shareDlg");
let shareRun = null;
shareDlg.addEventListener("click", (e) => { if (e.target === shareDlg) shareDlg.close(); });
$("#shareGo").addEventListener("click", async () => {
  if (!shareRun) return;
  $("#shareGo").disabled = true;
  try { await shareRun(); } catch (e) { fail(e); } finally { $("#shareGo").disabled = false; }
});
const shareGroup = (title, ...els) => {
  const f = Object.assign(document.createElement("fieldset"), { className: "share-group" });
  f.append(Object.assign(document.createElement("legend"), { textContent: title }), ...els);
  return f;
};
const shareCount = (r) => [[r.scenes, "1 scene", "{1} scenes"], [r.macros, "1 macro", "{1} macros"], [r.eqPresets, "1 EQ preset", "{1} EQ presets"], [r.sounds, "1 sound", "{1} sounds"]]
  .filter(([n]) => n).map(([n, one, many]) => SleekI18n.t(n === 1 ? one : many.replace("{1}", n))).join(", ");
// Choose what goes in the file. "ticked" says which kind starts ticked.
async function openShare(ticked) {
  await saveNow();
  const scenes = await engine.listScenes().catch(() => []);
  const picks = [["scenes", "Scenes", scenes], ["macros", "Macros", macros().map((m) => m.name)], ["eqPresets", "EQ presets", eqPresets().map((p) => p.name)]].filter(([, , l]) => l.length);
  if (!picks.length) return toast("Save a scene, a macro or an EQ preset first");
  $("#shareTitle").textContent = "Share scenes and macros";
  $("#shareHint").textContent = "Pick what goes in the file. A macro brings the scenes, sounds and EQ presets it uses. Network addresses, passwords and plugin folders are left out.";
  $("#shareGo").textContent = "Save the file…";
  $("#shareBody").replaceChildren(...picks.map(([kind, title, list]) => shareGroup(title, ...list.map((n) => {
    const label = Object.assign(document.createElement("label"), { className: "check" });
    const box = Object.assign(document.createElement("input"), { type: "checkbox", value: n, checked: kind === ticked && list.length === 1 });
    box.dataset.kind = kind;
    const text = Object.assign(document.createElement("span"), { textContent: n });
    text.dataset.noI18n = "";
    label.append(box, text);
    return label;
  }))));
  shareRun = async () => {
    const picked = { scenes: [], macros: [], eqPresets: [] };
    for (const b of $("#shareBody").querySelectorAll("input:checked")) picked[b.dataset.kind].push(b.value);
    if (!Object.values(picked).some((l) => l.length)) return toast("Pick at least one scene, macro or EQ preset");
    const r = await engine.shareExport(picked);
    if (!r) return;
    shareDlg.close();
    toast(`Saved: ${shareCount(r)}`);
    if (r.leftOut?.length) toast(`Too big to share, so left out: ${r.leftOut.join(", ")}`);
  };
  shareDlg.showModal();
}
// Look at a file someone shared, match its devices to this PC's, then add what's in it.
async function openShared() {
  await saveNow();
  const p = await engine.sharePreview().catch((e) => { fail(e); return null; });
  if (!p) return;
  $("#shareTitle").textContent = "Import shared scenes and macros";
  $("#shareHint").textContent = "Nothing of yours is replaced: a name that's taken gets a number. Macros don't run until you run them.";
  $("#shareGo").textContent = "Add to Sleekmeeter";
  const listed = [["scenes", "Scenes"], ["macros", "Macros"], ["eqPresets", "EQ presets"], ["sounds", "Sounds"]].filter(([k]) => p[k].length).map(([k, title]) => {
    const ul = Object.assign(document.createElement("ul"), { className: "share-list" });
    ul.dataset.noI18n = "";
    ul.append(...p[k].map((n) => Object.assign(document.createElement("li"), { textContent: n })));
    return shareGroup(title, ul);
  });
  const boxes = p.devices.map((d) => {
    const row = Object.assign(document.createElement("label"), { className: "share-device" });
    const was = Object.assign(document.createElement("span"), { textContent: d.name });
    was.dataset.noI18n = "";
    const sel = document.createElement("select");
    sel.append(new Option("No device", ""), ...(d.kind === "in" ? p.inputs : p.outputs).map((n) => { const o = new Option(n, n); o.dataset.noI18n = ""; return o; }));
    sel.value = d.local || "";
    sel.dataset.key = `${d.kind}:${d.name}`;
    row.append(was, sel);
    return row;
  });
  if (boxes.length) listed.push(shareGroup("Their devices, and yours in their place", ...boxes));
  if (p.otherEdition) listed.unshift(Object.assign(document.createElement("p"), { className: "problems", textContent: "These scenes come from another edition of Voicemeeter, so some of their settings may not fit yours." }));
  $("#shareBody").replaceChildren(...listed);
  shareRun = async () => {
    const devices = Object.fromEntries([...$("#shareBody").querySelectorAll("select")].map((s) => [s.dataset.key, s.value]));
    const r = await engine.shareApply(devices);
    // The app added them to the settings: take them over, so the next save here keeps them.
    const now = await engine.getSettings();
    for (const k of ["macros", "eqPresets", "soundboard"]) settings[k] = now[k];
    shareDlg.close();
    toast(`Added: ${shareCount(r)}`);
    setKnownScenes(await engine.listScenes().catch(() => knownScenes));
    if (dlg.open) { renderScenes(); renderRules(); }
    if (settingsDlg.open) { renderMacros(); renderHotkeys(); renderMidi(); }
  };
  shareDlg.showModal();
}
$("#shareOpen").addEventListener("click", () => openShare("scenes"));
$("#macroShare").addEventListener("click", () => openShare("macros"));
$("#shareImport").addEventListener("click", openShared);
$("#macroImport").addEventListener("click", openShared);
