/* Sleekmeeter mixer UI, part 18 of 20: Mix tabs, mixer views, mix history, comparing two mixes, and which buttons the header shows.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- tabs: whose mix the input faders set (Potato) ---------- */
// Everything, or one output's own mix, named after the output. The bay takes the output's colour
// while its mix is being set, so it's clear the faders aren't moving everything.
const mixTabs = $("#mixTabs"), inputsBay = $("#inputs").closest(".group");
function pickMix(i) {
  // Voicemeeter lets several be selected through its API; Sleekmeeter keeps it to one.
  const buses = chans.filter((c) => c.kind === "bus");
  buses.forEach((b) => sendFloat(`Bus[${b.i}].Sel`, b.i === i ? 1 : 0));
  const bus = buses.find((b) => b.i === i);
  toast(bus ? `Input faders now set only what ${displayName(bus)} gets` : "Faders set every output again");
}
function paintMixTabs() {
  const sel = mixSel ?? -1;
  // An output nothing is sent to has no mix to set (the list box still offers it).
  const buses = mixSel === null ? [] : orderList("bus").map((i) => chans.find((c) => c.kind === "bus" && c.i === i))
    .filter((b) => b && (b.i === sel || (!look(b).hidden && feedsOf(b).length)));
  const key = JSON.stringify(buses.map((b) => [b.i, displayName(b), look(b).color]));
  if (mixTabs.dataset.built !== key) {
    mixTabs.dataset.built = key;
    const tab = (i, text, title) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "mix-tab", textContent: text, title });
      b.dataset.mix = i;
      b.addEventListener("click", () => pickMix(i));
      return b;
    };
    mixTabs.replaceChildren(...(buses.length ? [tab(-1, "Everything", "The faders set what every output gets")] : []), ...buses.map((b) => {
      const t = tab(b.i, displayName(b), `The faders set only what ${displayName(b)} (${b.info.id}) gets`);
      t.dataset.color = look(b).color;
      return t;
    }));
    fitMixTabs();
  }
  for (const t of mixTabs.children) {
    const pressed = String(+t.dataset.mix === sel);
    if (t.getAttribute("aria-pressed") !== pressed) t.setAttribute("aria-pressed", pressed);
  }
  const bus = sel < 0 ? null : chans.find((c) => c.kind === "bus" && c.i === sel), color = bus ? look(bus).color : "";
  if ((inputsBay.dataset.color || "") !== color) { if (color) inputsBay.dataset.color = color; else delete inputsBay.dataset.color; }
}
// Too many names for the room there is: the same choice as a list box.
function fitMixTabs() {
  if (SIDE) return;
  $("#mixForWrap").classList.remove("as-list");
  $("#mixForWrap").classList.toggle("as-list", mixTabs.scrollWidth > mixTabs.clientWidth + 1);
}
if (!SIDE) new ResizeObserver(() => requestAnimationFrame(fitMixTabs)).observe($("#mixForWrap").parentElement);
document.addEventListener("sleek:language", () => requestAnimationFrame(fitMixTabs));

/* ---------- mixer views: which channels show, and in what order ---------- */
// { name, hidden: ["strip-2"…], order: { strip: [], bus: [] }, scene }. Scenes and rules can switch
// them too: rules and shortcuts through views.rs, which works with this window closed.
const viewsDlg = $("#viewsDlg"), viewBtn = $("#viewBtn"), viewMenu = $("#viewMenu");
const mixerViews = () => (Array.isArray(settings.mixerViews) ? settings.mixerViews : (settings.mixerViews = []));
const viewNow = () => ({ hidden: chans.filter((c) => look(c).hidden).map((c) => c.key), order: { strip: orderList("strip"), bus: orderList("bus") } });
const sameView = (a, b) => [...a.hidden].sort().join() === [...b.hidden].sort().join() && ["strip", "bus"].every((k) => (a.order?.[k] || []).join() === b.order[k].join());
function setView(v, name) {
  settings.appearance = { ...(settings.appearance || {}) };
  for (const c of chans) settings.appearance[c.key] = { ...settings.appearance[c.key], hidden: v.hidden.includes(c.key) };
  if (v.order) settings.order = clone(v.order);
  settings.mixerView = name;
  saveSettings();
  viewChanged();
}
function viewChanged() {
  reveal.strip = reveal.bus = false;
  applyVisibility();
  clearPicked();
  paintViewButton();
}
function showView(name, say = true) {
  const v = name ? mixerViews().find((x) => x.name === name) : { hidden: [] };
  if (!v) return;
  const before = viewNow(), was = settings.mixerView || "";
  setView(v, name);
  if (say) toast(name ? `Showing the “${name}” view` : "Showing every channel", { label: "Undo", run: () => setView(before, was) });
}
function paintViewButton() {
  if (SIDE) return;
  const name = mixerViews().some((v) => v.name === settings.mixerView) ? settings.mixerView : "";
  const label = $("#viewName");
  label.textContent = name || (chans.some((c) => look(c).hidden) ? "My layout" : "Everything");
  label.toggleAttribute("data-no-i18n", !!name);
}
function setViewMenu(open) {
  viewMenu.hidden = !open;
  viewBtn.setAttribute("aria-expanded", String(open));
  if (!open) return;
  const item = (text, on, run, own) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: text });
    b.setAttribute("role", on === null ? "menuitem" : "menuitemradio");
    if (on !== null) b.setAttribute("aria-checked", String(on));
    if (own) b.dataset.noI18n = "";
    b.addEventListener("click", () => { setViewMenu(false); viewBtn.focus(); run(); });
    return b;
  };
  const now = viewNow(), current = mixerViews().find((v) => v.name === settings.mixerView);
  viewMenu.replaceChildren(item("Everything", !current && !now.hidden.length, () => showView("")),
    ...mixerViews().map((v) => item(v.name, v === current, () => showView(v.name), true)), document.createElement("hr"),
    ...(current && !sameView(current, now) ? [item(`Save the changes to “${current.name}”`, null, () => saveView(current.name))] : []),
    item(mixerViews().length ? "Edit views…" : "Make a view…", null, openViews));
  const r = viewBtn.getBoundingClientRect();
  viewMenu.style.left = `${Math.max(4, Math.min(r.right - viewMenu.offsetWidth, innerWidth - viewMenu.offsetWidth - 4))}px`;
  viewMenu.style.top = `${r.bottom + 4}px`;
  viewMenu.querySelector("button").focus({ preventScroll: true });
}
addEventListener("resize", () => { if (!viewMenu.hidden) setViewMenu(false); });
viewBtn.addEventListener("click", () => setViewMenu(viewMenu.hidden));
document.addEventListener("click", (e) => { if (!viewMenu.hidden && !e.target.closest("#viewWrap, #viewMenu")) setViewMenu(false); });
viewMenu.addEventListener("keydown", (e) => {
  const items = [...viewMenu.querySelectorAll("button")], at = items.indexOf(document.activeElement), n = items.length;
  const next = { ArrowDown: (at + 1) % n, ArrowUp: (at - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
  if (next !== undefined) { e.preventDefault(); items[next].focus(); }
  if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); setViewMenu(false); viewBtn.focus(); }
});
function saveView(name) {
  const now = viewNow(), old = mixerViews().find((v) => v.name.toLowerCase() === name.toLowerCase());
  if (old) Object.assign(old, now); else mixerViews().push({ name, ...now, scene: "" });
  settings.mixerView = old ? old.name : name;
  saveSettings();
  paintViewButton();
  toast(`Saved the “${settings.mixerView}” view`);
}
async function renderViews() {
  const scenes = await engine.listScenes().catch(() => []);
  const list = $("#viewList");
  list.replaceChildren(...mixerViews().map((v) => {
    const li = document.createElement("li");
    const load = Object.assign(document.createElement("button"), { type: "button", className: "load", textContent: v.name });
    load.dataset.noI18n = "";
    load.addEventListener("click", () => showView(v.name));
    const scene = document.createElement("select");
    scene.setAttribute("aria-label", `Scene that shows ${v.name}`);
    scene.append(new Option("No scene", ""), ...scenes.map((n) => { const o = new Option(n, n); o.dataset.noI18n = ""; return o; }));
    if (v.scene && !scenes.includes(v.scene)) scene.append(new Option(`${v.scene} (deleted)`, v.scene));
    scene.value = v.scene || "";
    scene.title = "Show this view when this scene loads";
    scene.addEventListener("change", () => {
      for (const x of mixerViews()) if (x !== v && x.scene === scene.value) x.scene = "";
      v.scene = scene.value; saveSettings(); renderViews();
    });
    const rename = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Rename" });
    rename.setAttribute("aria-label", `Rename ${v.name}`);
    rename.addEventListener("click", () => renameForm(li, v.name, "New view name", renderViews, async (want) => {
      if (mixerViews().some((x) => x !== v && x.name.toLowerCase() === want.toLowerCase())) throw new Error("There's already a view with that name");
      renameEverywhere("view", v.name, want);
      if (settings.mixerView === v.name) settings.mixerView = want;
      v.name = want; saveSettings(); renderViews(); paintViewButton();
    }));
    li.append(load, scene, rename, confirmButton("Delete", `Delete ${v.name}`, () => {
      settings.mixerViews = mixerViews().filter((x) => x !== v);
      if (settings.mixerView === v.name) settings.mixerView = "";
      saveSettings(); renderViews(); paintViewButton();
    }));
    return li;
  }));
  if (!mixerViews().length) list.append(Object.assign(document.createElement("li"), { className: "empty", textContent: "No views yet. Hide and drag channels until the mixer looks right, then save it here." }));
}
function openViews() { renderViews(); if (!viewsDlg.open) viewsDlg.showModal(); }
$("#viewSave").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("#viewNameInput"), n = input.value.trim().replace(/\s+/g, " ");
  if (!n) return;
  saveView(n);
  input.value = "";
  renderViews();
});
viewsDlg.addEventListener("click", (e) => { if (e.target === viewsDlg) viewsDlg.close(); });
// A rule, a shortcut or a Stream Deck key switched it (views.rs).
function onMixerView(v) {
  if (!v) return;
  Object.assign(settings, { appearance: v.appearance || {}, order: v.order || {}, mixerView: v.mixerView || "" });
  viewChanged();
}

/* ---------- mix history: what changed, in words, and back to any point ---------- */
const histDlg = $("#mixHistoryDlg");
const SLIDER_NAMES = { Pan_x: "Pan", Comp: "Compressor", Gate: "Gate", EQGain1: "Bass", EQGain2: "Mid", EQGain3: "Treble", Limit: "Limiter" };
const busAt = (i) => chans.find((c) => c.kind === "bus" && c.i === i);
function describeChange({ ch, param, before, after, scope }) {
  const who = displayName(ch);
  if (param === "Gain") return scope >= 0 && busAt(scope) ? `${who} on ${displayName(busAt(scope))} ${fmtDb(before)} → ${fmtDb(after)} dB` : `${who} ${fmtDb(before)} → ${fmtDb(after)} dB`;
  if (param === "Mute") return after ? `${who} muted` : `${who} unmuted`;
  if (ROUTE.test(param)) { const bus = routeName(param); return after ? `${who} sent to ${bus}` : `${who} no longer sent to ${bus}`; }
  if (param === "soundFx") return `${who}: sound preset`;
  const layer = /^GainLayer\[(\d)\]$/.exec(param);
  if (layer) return `${who} on ${displayName(busAt(+layer[1]) || ch)} ${fmtDb(before)} → ${fmtDb(after)} dB`;
  if (typeof after === "boolean") { const what = param === "EQ.on" ? "EQ" : param === "MC" ? "M.C." : param; return after ? `${who}: ${what} on` : `${who}: ${what} off`; }
  return `${who}: ${SleekI18n.t(SLIDER_NAMES[param] || param)} ${+before.toFixed(2)} → ${+after.toFixed(2)}`;
}
function describeStep(step) {
  const first = step[0];
  if (first.scene) return `Loaded “${first.name}”`;
  if (first.values) return "Equalizer or effects changed";
  if (step.length === 1) return describeChange(first);
  return step.length <= 3 ? step.map(describeChange).map((t) => SleekI18n.t(t)).join(" · ") : `${SleekI18n.t(describeChange(first))} and ${step.length - 1} more`;
}
function paintMixHistory() {
  if (!histDlg.open) return;
  const all = [...mixerUndo, ...[...mixerRedo].reverse()], at = mixerUndo.length;
  const clock = new Intl.DateTimeFormat(SleekI18n.current(), { timeStyle: "medium" });
  const row = (n, text, when) => {
    const li = document.createElement("li"), b = Object.assign(document.createElement("button"), { type: "button", className: "load" });
    b.append(Object.assign(document.createElement("span"), { textContent: text }), Object.assign(document.createElement("time"), { textContent: when }));
    b.lastChild.dataset.noI18n = "";
    li.classList.toggle("undone", n > at);
    if (n === at) b.setAttribute("aria-current", "step");
    b.addEventListener("click", () => jumpMix(n));
    li.append(b);
    return li;
  };
  $("#mixHistoryList").replaceChildren(...all.map((step, i) => row(i + 1, describeStep(step), step.at ? clock.format(step.at) : "")).reverse(),
    row(0, all.length ? "Before these changes" : "Nothing has changed yet", ""));
  paintCompare();
}
let mixJumping = false;
async function jumpMix(n) {
  if (mixJumping) return;
  mixJumping = true;
  try {
    for (let first = true; mixerUndo.length !== n; first = false) {
      const redo = mixerUndo.length < n;
      // These are checked against what Voicemeeter says, which takes a moment to follow the last step.
      if (!first && (redo ? mixerRedo : mixerUndo).at(-1)?.some((c) => c.slider || c.values)) await new Promise((ok) => setTimeout(ok, 250));
      if (!(await stepMixer(redo, true))) break;
    }
  } finally { mixJumping = false; }
  paintMixHistory();
  $("#mixHistoryList [aria-current]")?.focus();
}
function openMixHistory() { if (!histDlg.open) histDlg.showModal(); paintMixHistory(); $("#mixHistoryList [aria-current]")?.focus(); }
histDlg.addEventListener("click", (e) => { if (e.target === histDlg) histDlg.close(); });
$("#undoMixer").addEventListener("contextmenu", (e) => { e.preventDefault(); openMixHistory(); });

/* ---------- comparing two mixes: A and B ---------- */
let mixCompare = null; // { at: "A", A, B }
const abBtn = $("#abBtn");
const mixSnapshot = () => new Map(chans.filter((c) => c.data).map((c) => [c.key, { gain: c.gain,
  on: c.toggles.filter((t, i, l) => l.findIndex((x) => x.param === t.param) === i).map((t) => [t.param, t.btn.getAttribute("aria-pressed") === "true"]), layers: [...(c.data.layers || [])] }]));
function loadMix(snap) {
  const changes = [];
  for (const ch of chans) {
    const want = snap.get(ch.key);
    if (!want || !ch.data) continue;
    if (want.gain !== ch.gain) changes.push({ ch, param: "Gain", before: ch.gain, after: want.gain, scope: -1 });
    // The main level moves an input's level on every output with it, so those are set after it.
    want.layers.forEach((v, j) => {
      const now = ch.data.layers?.[j];
      if (now != null && (Math.abs(now - v) > 0.05 || want.gain !== ch.gain)) changes.push({ ch, param: `GainLayer[${j}]`, before: now, after: v, slider: true });
    });
    for (const [param, on] of want.on) {
      const t = ch.toggles.find((x) => x.param === param), now = t?.btn.getAttribute("aria-pressed") === "true";
      if (t && now !== on) changes.push({ ch, param, before: now, after: on, wasPartMuted: on && ROUTE.test(param) && partMuted(ch).includes(param) });
    }
  }
  recordMixerChange(changes);
  for (const { ch, param, before, after, slider } of changes) {
    if (before === after) continue;
    if (slider) sendFloat(`${ch.prefix}.${param}`, after);
    else if (param === "Gain") { if (ch.data.layers?.length || !fadesOn()) writeGain(ch, after); else writeGlide(ch, after); }
    else writeMixerToggle(ch, param, after);
  }
}
const oneMixOnly = () => { if (chans.some((c) => gainScope(c) >= 0)) { toast("Choose Everything above the inputs first"); return true; } return false; };
function startCompare() {
  if (!connected || oneMixOnly()) return;
  const now = mixSnapshot();
  mixCompare = { at: "B", A: now, B: now };
  histDlg.close();
  paintCompare();
  toast("This mix is A. Change what you like, then click Mix B at the top to switch between the two.", null, 7000);
}
function flipCompare() {
  if (!mixCompare || oneMixOnly()) return;
  mixCompare[mixCompare.at] = mixSnapshot();
  mixCompare.at = mixCompare.at === "A" ? "B" : "A";
  loadMix(mixCompare[mixCompare.at]);
  paintCompare();
}
function endCompare() { const kept = mixCompare?.at; mixCompare = null; paintCompare(); if (kept) toast(`Kept mix ${kept}`); }
function paintCompare() {
  abBtn.hidden = !mixCompare;
  if (mixCompare) abBtn.textContent = `Mix ${mixCompare.at}`;
  $("#compareStart").hidden = !!mixCompare;
  $("#compareFlip").hidden = $("#compareEnd").hidden = !mixCompare;
  if (mixCompare) $("#compareFlip").textContent = `Switch to mix ${mixCompare.at === "A" ? "B" : "A"}`;
  if (mixCompare) $("#compareEnd").textContent = `Keep mix ${mixCompare.at}`;
}
$("#compareStart").addEventListener("click", startCompare);
$("#compareFlip").addEventListener("click", flipCompare);
$("#compareEnd").addEventListener("click", endCompare);
abBtn.addEventListener("click", flipCompare);
abBtn.addEventListener("contextmenu", (e) => { e.preventDefault(); openMixHistory(); });

/* ---------- which buttons the header shows; the rest are under ⋯ ---------- */
const HEADER_BUTTONS = [["appsBtn", "Apps"], ["mixViewBtn", "Mix"], ["outputsBtn", "Outputs"], ["scenesBtn", "Scenes"], ["undoMixer", "Undo"], ["redoMixer", "Redo"],
  ["pinBtn", "Keep on top"], ["lockBtn", "Lock the mixer"], ["miniBtn", "Mini mode"]];
const tuckedButtons = () => (Array.isArray(settings.headerHidden) ? settings.headerHidden : ["redoMixer", "pinBtn"]);
function paintHeaderButtons() {
  if (SIDE) return;
  const off = tuckedButtons(), box = $("#moreTucked");
  // One that's switched on stays in sight, so it can be switched off where it is.
  const busy = { pinBtn: settings.alwaysOnTop, lockBtn: settings.uiLocked };
  for (const [id] of HEADER_BUTTONS) $(`#${id}`).toggleAttribute("data-tucked", off.includes(id) && !busy[id]);
  box.replaceChildren(...HEADER_BUTTONS.filter(([id]) => $(`#${id}`).hasAttribute("data-tucked") && !$(`#${id}`).hidden).map(([id, name]) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: name, disabled: $(`#${id}`).disabled });
    b.setAttribute("role", "menuitem");
    b.addEventListener("click", (e) => { e.stopPropagation(); setMenu(false); moreBtn.focus(); $(`#${id}`).click(); });
    return b;
  }));
}
{
  const list = $("#headerButtons");
  for (const [id, name] of HEADER_BUTTONS) {
    const label = Object.assign(document.createElement("label"), { className: "check" }), box = Object.assign(document.createElement("input"), { type: "checkbox", value: id });
    box.addEventListener("change", () => {
      const off = new Set(tuckedButtons());
      if (box.checked) off.delete(id); else off.add(id);
      settings.headerHidden = [...off];
      saveSettings();
      paintHeaderButtons();
    });
    label.append(box, Object.assign(document.createElement("span"), { textContent: name }));
    list.append(label);
  }
}
function syncHeaderButtons() { const off = tuckedButtons(); for (const box of $("#headerButtons").querySelectorAll("input")) box.checked = !off.includes(box.value); }
