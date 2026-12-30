/* Sleekmeeter mixer UI, part 19f: The show runner (showrunner.rs): the parts of a stream in order,
   what happens when each starts, and the bar that takes you through them.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

const showDlg = $("#showDlg"), showCueList = $("#showCues");
const SHOW_CUES = 30;
const CUE_ACTIONS = [...MACRO_ACTIONS.filter(([v]) => v !== "cue"), ["macro", "Run a macro"]];
const showCues = () => { const s = settings.show && Array.isArray(settings.show.cues) ? settings.show : (settings.show = { cues: [] }); return s.cues; };
let showNow = { at: null }, showSeen = 0, showOpenCue = -1, showTimer = 0;

// 65 → "1:05", 3700 → "1:01:40".
const showClock = (secs) => { const s = Math.max(0, Math.round(secs)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return `${h ? `${h}:${String(m).padStart(2, "0")}` : m}:${String(s % 60).padStart(2, "0")}`; };
const showSecs = (key) => (showNow.at === null || showNow.at === undefined ? 0 : showNow[key] + (performance.now() - showSeen) / 1000);
const showRunning = () => Number.isInteger(showNow.at) && !!showCues()[showNow.at];

function onShow(state) {
  if (!state) return;
  showNow = state; showSeen = performance.now();
  paintShow();
  clearInterval(showTimer);
  if (showRunning()) showTimer = setInterval(paintShowClock, 500);
}
async function showGo(to) {
  try { await saveNow(); onShow(await engine.showGo(to)); } catch (e) { fail(e); }
}
function paintShowClock() {
  if (!showRunning()) return;
  const cue = showCues()[showNow.at], been = showSecs("secs"), mins = +cue.mins || 0, left = mins * 60 - been;
  const text = !mins ? showClock(been) : left >= 0 ? `${showClock(left)} left` : `${showClock(-left)} over`;
  for (const el of [$("#showPinTime"), $("#showTime")]) {
    if (el.textContent !== text) el.textContent = text;
    el.classList.toggle("over", !!mins && left < 0);
  }
  const total = `Show time ${showClock(showSecs("total"))}`;
  if ($("#showTotal").textContent !== total) $("#showTotal").textContent = total;
}
function paintShow() {
  const list = showCues(), on = showRunning(), cue = on ? list[showNow.at] : null, next = on ? list[showNow.at + 1] : list[0];
  $("#showPin").hidden = SIDE || !on;
  $("#showPinName").textContent = $("#showNow").textContent = cue ? cue.name : "";
  $("#showStage").classList.toggle("on", on);
  $("#showStage").hidden = !list.length;
  $("#showTime").hidden = !on;
  $("#showTotal").textContent = on ? $("#showTotal").textContent : "Ready when you are";
  $("#showNote").textContent = cue?.note || "";
  $("#showNote").hidden = !cue?.note;
  if (!on) $("#showNow").textContent = list.length ? SleekI18n.t("Not started") : "";
  const go = on ? (next ? `Next: ${next.name}` : "End the show") : next ? `Start: ${next.name}` : "Start";
  for (const b of [$("#showNext"), $("#showPinNext")]) if (b.textContent !== go) b.textContent = go;
  $("#showBack").disabled = !on || showNow.at === 0;
  $("#showEnd").hidden = !on;
  [...showCueList.children].forEach((li, i) => { li.classList.toggle("now", on && i === showNow.at); li.classList.toggle("done", on && i < showNow.at); });
  $("#showEmpty").hidden = !!list.length;
  $("#showAdd").disabled = list.length >= SHOW_CUES;
  paintShowClock();
}
function renderShow() {
  showCueList.replaceChildren(...showCues().map((cue, i) => {
    cue.steps = Array.isArray(cue.steps) ? cue.steps : [];
    const li = Object.assign(document.createElement("li"), { className: "cue" });
    const go = Object.assign(document.createElement("button"), { type: "button", className: "cue-go", textContent: String(i + 1), title: "Go to this cue" });
    go.setAttribute("aria-label", `Go to ${cue.name}`);
    go.addEventListener("click", () => showGo(`#${i + 1}`));
    const name = Object.assign(document.createElement("input"), { type: "text", value: cue.name, maxLength: 40, autocomplete: "off", spellcheck: false, className: "cue-name" });
    name.setAttribute("aria-label", "Cue name");
    name.addEventListener("change", () => {
      const to = name.value.trim().replace(/\s+/g, " ");
      if (!to || showCues().some((c) => c !== cue && c.name.toLowerCase() === to.toLowerCase())) { if (to) toast("Another cue has that name"); name.value = cue.name; return; }
      renameEverywhere("cue", cue.name, to);
      cue.name = to; saveSettings(); paintShow();
    });
    const sum = Object.assign(document.createElement("span"), { className: "cue-sum", textContent: [cue.mins ? `${cue.mins} min` : "", cue.steps.length === 1 ? "1 step" : cue.steps.length ? `${cue.steps.length} steps` : "Nothing happens yet"].filter(Boolean).join(" · ") });
    const open = showOpenCue === i;
    const edit = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: open ? "Done" : "Edit" });
    edit.setAttribute("aria-expanded", String(open));
    edit.addEventListener("click", () => { showOpenCue = open ? -1 : i; renderShow(); showCueList.children[i].querySelector(".cue-head .btn").focus(); });
    const head = Object.assign(document.createElement("div"), { className: "cue-head" });
    head.append(go, name, sum, edit);
    li.append(head);
    if (open) li.append(cueEditor(cue, i));
    return li;
  }));
  paintShow();
}
function cueEditor(cue, i) {
  const box = Object.assign(document.createElement("div"), { className: "cue-edit" });
  const again = () => { saveSettings(); renderShow(); };
  const move = (list, from, to) => list.splice(to, 0, list.splice(from, 1)[0]);
  const arrow = (label, off, path, run) => {
    const b = removeButton(label, run);
    b.innerHTML = `<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="${path}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
    b.disabled = off;
    return b;
  };
  const UP = "M5 12l5-5 5 5", DOWN = "M5 8l5 5 5-5";
  // How long, and whether the next one follows by itself.
  const time = Object.assign(document.createElement("div"), { className: "cue-time" });
  const mins = Object.assign(document.createElement("input"), { type: "number", min: 0, max: 600, step: 1, value: cue.mins || "", placeholder: "–" });
  const minsLabel = document.createElement("label"), autoLabel = Object.assign(document.createElement("label"), { className: "check" }), auto = Object.assign(document.createElement("input"), { type: "checkbox", checked: !!cue.auto, disabled: !cue.mins });
  minsLabel.append(Object.assign(document.createElement("span"), { textContent: "Minutes" }), mins);
  autoLabel.append(auto, Object.assign(document.createElement("span"), { textContent: "Then go on by itself" }));
  mins.addEventListener("change", () => { const n = Math.max(0, Math.min(600, Math.round(+mins.value * 10) / 10 || 0)); if (n) cue.mins = n; else { delete cue.mins; delete cue.auto; } again(); });
  auto.addEventListener("change", () => { if (auto.checked) cue.auto = true; else delete cue.auto; saveSettings(); });
  time.append(minsLabel, autoLabel);
  const note = Object.assign(document.createElement("input"), { type: "text", value: cue.note || "", maxLength: 200, placeholder: "A note to yourself, shown while it's on", autocomplete: "off", className: "cue-note" });
  note.setAttribute("aria-label", "Note");
  note.addEventListener("change", () => { const t = note.value.trim(); if (t) cue.note = t; else delete cue.note; saveSettings(); paintShow(); });
  const steps = Object.assign(document.createElement("ol"), { className: "macro-steps" });
  cue.steps.forEach((s, n) => {
    const row = Object.assign(document.createElement("li"), { className: "hotkey macro-step" });
    row.append(...actionBoxes(s, CUE_ACTIONS, `Step ${n + 1}`, saveSettings),
      arrow("Move up", n === 0, UP, () => { move(cue.steps, n, n - 1); again(); }), arrow("Move down", n === cue.steps.length - 1, DOWN, () => { move(cue.steps, n, n + 1); again(); }),
      removeButton("Remove step", () => { cue.steps.splice(n, 1); again(); }));
    steps.append(row);
  });
  const foot = Object.assign(document.createElement("div"), { className: "macro-foot" });
  const add = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Add a step", disabled: cue.steps.length >= MACRO_STEPS });
  add.addEventListener("click", () => { cue.steps.push({ action: "scene", target: "" }); again(); [...showCueList.querySelectorAll(".macro-step")].pop()?.querySelector("select")?.focus(); });
  const place = (to) => { move(showCues(), i, to); showOpenCue = to; again(); };
  foot.append(add, Object.assign(document.createElement("span"), { className: "cue-gap" }), arrow("Move this cue up", i === 0, UP, () => place(i - 1)), arrow("Move this cue down", i === showCues().length - 1, DOWN, () => place(i + 1)),
    confirmButton("Delete", `Delete ${cue.name}`, () => { showCues().splice(i, 1); showOpenCue = -1; again(); }));
  box.append(time, note, steps, foot);
  return box;
}
const freeCueName = (base) => { let name = base, n = 2; while (showCues().some((c) => c.name.toLowerCase() === name.toLowerCase())) name = `${base} ${n++}`; return name; };
$("#showAdd").addEventListener("click", () => {
  showCues().push({ name: freeCueName(SleekI18n.t("New cue")), steps: [] });
  showOpenCue = showCues().length - 1;
  saveSettings(); renderShow();
  const name = showCueList.lastElementChild.querySelector(".cue-name");
  name.focus(); name.select();
});
// A show to start from. Only things that do no harm before you've set them up.
$("#showStarter").addEventListener("click", () => {
  const t = (s) => SleekI18n.t(s);
  showCues().push({ name: t("Intro"), mins: 5, note: t("Starting soon: say hello in chat"), steps: [{ action: "brbon", target: "" }] }, { name: t("Game"), steps: [{ action: "brboff", target: "" }] },
    { name: t("Break"), mins: 5, steps: [{ action: "brbon", target: "" }] }, { name: t("Back to it"), steps: [{ action: "brboff", target: "" }] }, { name: t("Outro"), mins: 3, note: t("Thank everyone and pick someone to raid"), steps: [] });
  showOpenCue = -1;
  saveSettings(); renderShow();
});
function openShow() {
  refreshScenes();
  showOpenCue = -1;
  renderShow();
  if (!showDlg.open) showDlg.showModal();
  engine.showStatus().then(onShow).catch(() => {});
}
for (const b of [$("#showNext"), $("#showPinNext")]) b.addEventListener("click", () => showGo("next"));
$("#showBack").addEventListener("click", () => showGo("prev"));
$("#showEnd").addEventListener("click", () => showGo("stop"));
$("#showPinOpen").addEventListener("click", openShow);
showDlg.addEventListener("click", (e) => { if (e.target === showDlg) showDlg.close(); });
{
  const row = Object.assign(document.createElement("div"), { className: "stream-item" });
  const open = Object.assign(document.createElement("button"), { type: "button", textContent: "Show runner…" });
  open.addEventListener("click", () => { setStreamMenu(false, true); openShow(); });
  row.append(open);
  streamMenu.append(row);
}
if (!SIDE) {
  engine.onShow(onShow).catch(() => {});
  engine.onShowError((e) => { if (e) toast(`“${e.name}”, step ${e.step}: ${e.error}`); }).catch(() => {});
}
