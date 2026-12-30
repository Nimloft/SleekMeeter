/* Sleekmeeter mixer UI, part 19d: Trying a scene before keeping it, a fade time for each scene,
   and the scene morph: one slider that glides between two scenes (morph.rs).
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- a fade for each scene (fades.rs) ---------- */
const SCENE_FADES = [["", "Fade like other scenes"], ["0", "No fade"], ...[500, 1000, 2000, 3000, 5000, 10000, 20000].map((ms) => [String(ms), `Fade over ${ms / 1000} s`])];
const sceneFadePick = $("#sceneFade");
for (const [value, text] of SCENE_FADES) sceneFadePick.append(new Option(text, value));
function paintSceneFade(name) { sceneFadePick.value = String(settings.sceneFades?.[name] ?? ""); }
sceneFadePick.addEventListener("change", () => {
  if (!previewScene) return;
  const fades = settings.sceneFades || (settings.sceneFades = {});
  if (sceneFadePick.value === "") delete fades[previewScene]; else fades[previewScene] = +sceneFadePick.value;
  saveSettings();
});

/* ---------- trying a scene ---------- */
// The scene is loaded, and a bar over the mixer switches between it and the mix from before until
// one of them is kept. It goes through Undo, so anything changed meanwhile is stepped over too.
let sceneTrial = null; // { name, steps: how many redo steps lead back to the scene, busy }
const trialBar = $("#sceneTrial");
const isTrialStep = (s) => !!s?.[0].scene && s[0].name === sceneTrial?.name;
function paintTrial() {
  trialBar.hidden = !sceneTrial;
  if (!sceneTrial) return;
  $("#trialName").textContent = sceneTrial.name;
  const mine = sceneTrial.steps > 0;
  $("#trialScene").textContent = sceneTrial.name;
  $("#trialMine").setAttribute("aria-pressed", String(mine));
  $("#trialScene").setAttribute("aria-pressed", String(!mine));
  for (const b of trialBar.querySelectorAll("button")) b.disabled = sceneTrial.busy;
}
async function tryScene(name) {
  if (sceneTrial) await trialMine();
  sceneTrial = { name, steps: 0, busy: true };
  dlg.close();
  paintTrial();
  try {
    await engine.loadScene(name);
    setScene(name);
    // The step for Undo comes once the old mix has been kept.
    for (let i = 0; i < 40 && sceneTrial && !mixerUndo.some(isTrialStep); i++) await new Promise((ok) => setTimeout(ok, 100));
    if (sceneTrial && !mixerUndo.some(isTrialStep)) { sceneTrial = null; toast(`Loaded “${name}”`); }
  } catch (e) { sceneTrial = null; fail(e); }
  if (sceneTrial) sceneTrial.busy = false;
  paintTrial();
}
async function trialMine() {
  const t = sceneTrial;
  if (!t || t.steps) return true;
  if (!mixerUndo.some(isTrialStep)) { sceneTrial = null; paintTrial(); toast("The mixer has changed since that action"); return false; }
  t.busy = true; paintTrial();
  for (let last = false; !last;) {
    last = isTrialStep(mixerUndo.at(-1));
    if (!await stepMixer(false, true)) { sceneTrial = null; break; }
    t.steps++;
  }
  t.busy = false; paintTrial();
  return !!sceneTrial;
}
async function trialScene() {
  const t = sceneTrial;
  if (!t?.steps) return;
  t.busy = true; paintTrial();
  while (t.steps && await stepMixer(true, true)) t.steps--;
  if (t.steps) { sceneTrial = null; toast("The mixer has changed since that action"); }
  t.busy = false; paintTrial();
}
async function endTrial(keep) {
  const t = sceneTrial;
  if (!t || t.busy) return;
  if (keep) await trialScene(); else await trialMine();
  if (!sceneTrial) return;
  sceneTrial = null;
  paintTrial();
  if (keep) toast(`Kept “${t.name}”`, sceneUndoButton(t.name)); else toast("Your mix is back");
}
$("#sceneTry").addEventListener("click", () => { if (previewScene) tryScene(previewScene); });
$("#trialMine").addEventListener("click", trialMine);
$("#trialScene").addEventListener("click", trialScene);
$("#trialKeep").addEventListener("click", () => endTrial(true));
$("#trialBack").addEventListener("click", () => endTrial(false));

/* ---------- scene morph ---------- */
const MO = () => (settings.morph = Object.assign({}, DEFAULT_SETTINGS.morph, settings.morph));
const morphSlider = $("#morphValue"), morphPin = $("#morphPinValue"), morphPicks = [$("#morphA"), $("#morphB")];
let morphAt = 0, morphBusy = false, morphQueued = null, morphTimer = 0;
const morphReady = () => { const m = MO(); return !!m.a && !!m.b && m.a !== m.b && (!scenesLoaded || (knownScenes.includes(m.a) && knownScenes.includes(m.b))); };
function paintMorph() {
  if (SIDE) return;
  const m = MO(), names = knownScenes, ready = morphReady();
  $("#morphEmpty").hidden = names.length > 1;
  $("#morphBody").hidden = names.length < 2;
  for (const [i, el] of morphPicks.entries()) {
    const now = i ? m.b : m.a;
    if ([...el.options].slice(1).map((o) => o.value).join("|") !== names.join("|")) {
      el.replaceChildren(new Option("Choose a scene", ""), ...names.map((n) => { const o = new Option(n, n); o.dataset.noI18n = ""; return o; }));
    }
    el.value = names.includes(now) ? now : "";
  }
  $("#morphSecs").value = String(m.secs);
  $("#morphPinToggle").checked = !!m.pinned;
  $("#morphPin").hidden = !m.pinned || !ready || !connected;
  const at = Math.round(morphQueued ?? morphAt);
  const text = !ready ? "" : at <= 0 ? m.a : at >= 100 ? m.b : `${100 - at} % ${m.a} · ${at} % ${m.b}`;
  for (const el of [morphSlider, morphPin]) {
    if (document.activeElement !== el || !morphBusy) el.value = at;
    el.disabled = !ready || !connected;
    el.setAttribute("aria-valuetext", text);
  }
  $("#morphStatus").textContent = text;
  $("#morphPinA").textContent = $("#morphPinA").title = m.a;
  $("#morphPinB").textContent = $("#morphPinB").title = m.b;
  for (const b of [$("#morphGlide"), $("#morphPinGlide")]) { b.disabled = !ready || !connected; b.textContent = at < 50 ? "Glide →" : "← Glide"; b.setAttribute("aria-label", `Glide to ${at < 50 ? m.b : m.a}`); }
}
function queueMorph(position) {
  morphQueued = position;
  paintMorph();
  if (morphBusy || morphTimer) return;
  morphTimer = setTimeout(async () => {
    morphTimer = 0;
    const next = morphQueued, m = MO();
    morphQueued = null;
    morphBusy = true;
    try { morphAt = (await engine.morphSet(m.a, m.b, next)).position; } catch (e) { fail(e); }
    morphBusy = false;
    if (morphQueued !== null) queueMorph(morphQueued); else paintMorph();
  }, 40);
}
function refreshMorph() { engine.morphStatus().then((s) => { if (!morphBusy && morphQueued === null) { morphAt = s.position; paintMorph(); } }).catch(() => {}); }
for (const [i, el] of morphPicks.entries()) el.addEventListener("change", async () => {
  const m = MO(), was = [m.a, m.b];
  // Picking the scene on the other side swaps the two.
  if (el.value && el.value === was[1 - i]) m[i ? "a" : "b"] = was[i];
  m[i ? "b" : "a"] = el.value;
  await saveNow();
  refreshMorph(); paintMorph();
});
for (const el of [morphSlider, morphPin]) el.addEventListener("input", () => queueMorph(+el.value));
for (const b of [$("#morphGlide"), $("#morphPinGlide")]) b.addEventListener("click", () => engine.actionRun("morph", "other").catch(fail));
$("#morphSecs").addEventListener("change", (e) => { MO().secs = +e.target.value; saveSettings(); });
$("#morphPinToggle").addEventListener("change", (e) => { MO().pinned = e.target.checked; saveSettings(); paintMorph(); });
$("#scenesBtn").addEventListener("click", refreshMorph);
engine.onMorph((s) => { if (!morphBusy && morphQueued === null) { morphAt = s.position; paintMorph(); } }).catch(() => {});
