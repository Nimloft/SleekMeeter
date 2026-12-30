/* Sleekmeeter mixer UI, part 1 of 20: Shared helpers, settings, the channel model, faders, meters and incoming state.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

const { layoutFor, BUS_MODES, DEFAULT_SETTINGS, createEngine } = window.Sleekmeeter;
const { ICONS, COLORS, svg } = window.SleekIcons;
const engine = createEngine();
const $ = (s, el = document) => el.querySelector(s);
const clone = (o) => JSON.parse(JSON.stringify(o));

// The focus ring is for moving around with the keyboard. The browser also draws it whenever focus
// comes back from a text field, so typing a level into a box opened with the mouse left a ring on
// the channel. body.kbd (styles.css) is on from a navigation key until the next click.
const NAV_KEYS = /^(Tab|F6|Arrow(Up|Down|Left|Right)|Home|End|PageUp|PageDown)$/;
document.addEventListener("keydown", (e) => {
  if (!NAV_KEYS.test(e.key) || (e.key !== "Tab" && e.target.matches?.("input:not([type=range]):not([type=checkbox]):not([type=radio]), textarea, select"))) return;
  document.body.classList.add("kbd");
}, true);
document.addEventListener("pointerdown", () => document.body.classList.remove("kbd"), true);

function bindTabs(root, change) {
  const tabs = [...root.querySelectorAll("[role=tab]")];
  function select(id, focus = false) {
    const active = tabs.find((b) => !b.hidden && b.dataset.tab === id) || tabs.find((b) => !b.hidden);
    for (const b of tabs) {
      b.tabIndex = b === active ? 0 : -1;
      b.setAttribute("aria-selected", String(b === active));
      document.getElementById(b.getAttribute("aria-controls")).hidden = b !== active;
    }
    if (focus) active.focus();
    change(active.dataset.tab);
  }
  root.addEventListener("click", (e) => {
    const tab = e.target.closest("[role=tab]");
    if (tab) select(tab.dataset.tab);
  });
  root.addEventListener("keydown", (e) => {
    const visible = tabs.filter((b) => !b.hidden), i = visible.indexOf(e.target);
    if (i < 0) return;
    const next = { ArrowLeft: (i - 1 + visible.length) % visible.length, ArrowRight: (i + 1) % visible.length,
      Home: 0, End: visible.length - 1 }[e.key];
    if (next == null) return;
    e.preventDefault();
    select(visible[next].dataset.tab, true);
  });
  return select;
}

// The tray volume panel loads this same page with SLEEK_FLYOUT set (or ?panel in a browser).
const PANEL = !!window.SLEEK_FLYOUT || /[?&]panel\b/.test(location.search);
// The Output mix popped out into its own window (?mixwin in the browser preview).
const MIXWIN = !!window.SLEEK_MIXWIN || /[?&]mixwin\b/.test(location.search);
// Extra windows show a part of the mixer; the main window alone does updates, prompts and the like.
const SIDE = PANEL || MIXWIN;
let settings = clone(DEFAULT_SETTINGS);
let connected = null;
// False once Voicemeeter turns out not to be installed (for the setup guide).
let vmInstalled = true;
const reveal = { strip: false, bus: false };

/* ---------- fader taper (shared by faders, meters and the scale) ---------- */
// Piecewise taper: more travel around the useful -20…+6 dB range, like a real console.
const TAPER = [[-60, 0], [-40, 0.17], [-20, 0.44], [-10, 0.64], [0, 0.84], [12, 1]];
const MIN_DB = -60, MAX_DB = 12;
function dbToPos(db) {
  if (!(db > MIN_DB)) return 0;
  if (db >= MAX_DB) return 1;
  for (let i = 1; i < TAPER.length; i++) {
    const [d1, p1] = TAPER[i], [d0, p0] = TAPER[i - 1];
    if (db <= d1) return p0 + ((db - d0) / (d1 - d0)) * (p1 - p0);
  }
  return 1;
}
function posToDb(p) {
  p = Math.max(0, Math.min(1, p));
  for (let i = 1; i < TAPER.length; i++) {
    const [d1, p1] = TAPER[i], [d0, p0] = TAPER[i - 1];
    if (p <= p1) return d0 + ((p - p0) / (p1 - p0)) * (d1 - d0);
  }
  return MAX_DB;
}
const rootStyle = document.documentElement.style;
rootStyle.setProperty("--p-yellow", dbToPos(-9) * 100 + "%");
rootStyle.setProperty("--p-zero", dbToPos(0) * 100 + "%");
rootStyle.setProperty("--p-zero-f", dbToPos(0));
const fmtDb = (db) => (db <= MIN_DB ? "−∞" : (db > 0.04 ? "+" : db < -0.04 ? "−" : "") + Math.abs(db).toFixed(1));

/* ---------- outgoing writes, coalesced to one per frame per parameter ---------- */
const pending = new Map();
let flushQueued = false;
function sendFloat(name, value) {
  pending.set(name, value);
  if (!flushQueued) {
    flushQueued = true;
    requestAnimationFrame(() => {
      flushQueued = false;
      for (const [n, v] of pending) engine.setFloat(n, v).catch(fail);
      pending.clear();
    });
  }
}
function fail(err) {
  const msg = String(err && err.message ? err.message : err);
  toast(msg);
  engine.log("warn", msg).catch(() => {});
}
document.addEventListener("click", (e) => {
  const link = e.target.closest("a[data-setup-page]");
  if (!window.__TAURI__ || !link || e.defaultPrevented) return;
  e.preventDefault();
  engine.openSetupPage(link.dataset.setupPage).catch(fail);
});
// Anything that breaks in the window goes in the log file too.
window.addEventListener("error", (e) => {
  engine.log("error", `${e.message} at ${(e.filename || "").split("/").pop()}:${e.lineno}`).catch(() => {});
});
window.addEventListener("unhandledrejection", (e) => {
  const r = e.reason;
  engine.log("error", `Unhandled: ${r && r.message ? r.message : r}`).catch(() => {});
});

/* ---------- settings persistence ---------- */
let saveTimer;
let migrationApplying = false, migrationReloading = false;
function reloadImportedSetup(payload) {
  if (payload?.backup) sessionStorage.setItem("setupImportedBackup", payload.backup);
  if (migrationReloading || !payload?.settings) return;
  migrationReloading = true;
  clearTimeout(saveTimer);
  settings = Object.assign(clone(DEFAULT_SETTINGS), payload.settings);
  delete settings.autoTheme;
  document.body.inert = true;
  location.reload();
}
function saveSettings() {
  keepSettingsNames();
  try { paintAllFxTags(); } catch (e) { /* the mixer isn't built yet */ }
  clearTimeout(saveTimer);
  if (migrationApplying || migrationReloading) return;
  saveTimer = setTimeout(async () => {
    if (migrationApplying || migrationReloading) return;
    try {
      const res = await engine.saveSettings(settings);
      showProblems((res && res.problems) || []);
    } catch (e) { fail(e); }
  }, 250);
}
// Save right away (before something that reads the saved settings, like switching profiles).
async function saveNow() {
  clearTimeout(saveTimer);
  if (migrationApplying || migrationReloading) return false;
  try {
    const res = await engine.saveSettings(settings);
    showProblems((res && res.problems) || []);
    return true;
  } catch (e) { fail(e); return false; }
}
function showProblems(list) {
  const el = $("#hotkeyProblems");
  el.hidden = !list.length;
  el.textContent = list.join(". ") + (list.length ? "." : "");
}

/* ---------- channels: one model, shown in the full mixer and in mini mode ---------- */
// Built for the running edition (Standard, Banana or Potato) and rebuilt if it changes.
const chans = [];
let layout = null;
function buildChannels(edition) {
  layout = layoutFor(edition);
  let hw = 0;
  for (const b of layout.buses) if (b.kind === "hw" && ++hw > 3) b.extra = true;
  if (drawerCh) closeDrawer();
  for (const id of ["#inputs", "#outputs", "#miniInputs", "#miniOutputs"]) $(id).textContent = "";
  chans.length = 0;
  layout.strips.forEach((info, i) => chans.push({ kind: "strip", i, key: `strip-${i}`, prefix: `Strip[${i}]`, info }));
  layout.buses.forEach((info, j) => chans.push({ kind: "bus", i: j, key: `bus-${j}`, prefix: `Bus[${j}]`, info }));
  for (const ch of chans) {
    Object.assign(ch, {
      data: null, gain: 0, dragging: false, lockUntil: 0,
      faders: [], carriers: [], readouts: [], meterEls: [], toggles: [], chips: [], names: [], miniNames: [], subs: [], rows: [],
      meter: { shown: [-200, -200], peak: [-200, -200], peakAt: [0, 0], target: [-200, -200] },
    });
    buildMixerStrip(ch);
    buildMiniRow(ch);
    paintLook(ch);
    renderFaders(ch);
  }
  // Potato has 16 channels: narrower strips so they still fit.
  document.body.classList.toggle("dense", chans.length > 10);
  applyVisibility();
  applyExtraBuses();
  applySoloMono();
  applySurroundMeters();
  applyStreamer();
  applyArrangementLock();
  applyWindowLocks();
  applyRouteNames();
  sizeToNames();
  paintStripApps();
}

/* ---------- size strips and the mini/panel name column to the names ---------- */
const measureCtx = document.createElement("canvas").getContext("2d");
let lastSizes = "";
function textWidth(text, el) {
  const cs = getComputedStyle(el);
  measureCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const spacing = parseFloat(cs.letterSpacing) || 0;  // canvas doesn't include letter-spacing
  if (cs.textTransform === "uppercase") text = text.toUpperCase();  // themes that capitalise names are wider
  return measureCtx.measureText(text).width + spacing * text.length + 2;
}
// Strips are a fixed width, so a name that doesn't fit shrinks its font a little (to 80%)
// before "…" cuts it: wide and uppercase theme fonts still show "Headphones" in full.
function fitName(el) {
  el.style.fontSize = "";
  const avail = el.clientWidth, need = el.scrollWidth;
  if (!avail || need <= avail + 1) return;
  const base = parseFloat(getComputedStyle(el).fontSize);
  el.style.fontSize = Math.max(base * 0.8, Math.floor(base * avail / need * 10) / 10) + "px";
}
function fitNames() { for (const ch of chans) for (const n of ch.names) fitName(n); }
// The translation of a new name lands after the observer in i18n.js runs, so measure a frame
// later, or "Mix de stream" is sized as "Stream mix" and gets cut short instead of shrunk.
const namesToFit = new Set();
function fitNameSoon(el) {
  if (!namesToFit.size) requestAnimationFrame(() => { for (const n of namesToFit) fitName(n); namesToFit.clear(); });
  namesToFit.add(el);
}
// Another language changes every name's width, and the mini rows' name column with it.
document.addEventListener("sleek:language", () => { lastSizes = ""; requestAnimationFrame(sizeToNames); });
// Each strip gets the width its own name needs (within limits), so names show in full
// without making every strip wide. The mini rows share one name column.
function sizeToNames() {
  if (!chans.length) return;
  // Every strip is the same width in every theme, whatever its name: long names are cut
  // short with "…" (hover for the full name). Only the mini rows' name column fits its names.
  const dense = document.body.classList.contains("dense");
  const widths = chans.map(() => (dense ? 124 : 148) + spareWidth);
  const miniNameW = Math.round(Math.min(240, Math.max(84, ...chans
    .filter((ch) => !look(ch).hidden && (!PANEL || look(ch).panel))
    .map((ch) => textWidth(ch.miniNames[0].textContent, ch.miniNames[0]) + 2))));
  const key = widths.join(",") + "|" + miniNameW;
  if (key === lastSizes) return;
  lastSizes = key;
  chans.forEach((ch, k) => ch.mixerEl.style.setProperty("--w", widths[k] + "px"));
  fitNames();
  document.body.style.setProperty("--mini-name", miniNameW + "px");
  if (PANEL) requestAnimationFrame(fitPanel);
  else if (settings.mini) syncMiniWindow(true);
}
// A little room left over in the window goes to the channels, the same to each, instead of
// staying empty at the sides. A much wider window still shows the mixer in the middle.
let spareWidth = 0;
function shareSpareWidth() {
  if (SIDE || settings.mini || !chans.length || drawerCh) return;
  const desk = $("#desk"), cs = getComputedStyle(desk), strips = chans.map((ch) => ch.mixerEl).filter((e) => e.offsetWidth);
  const groups = [...desk.querySelectorAll(".group")].filter((g) => g.offsetWidth);
  if (!strips.length) return;
  const inside = desk.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - (groups.length - 1) * (parseFloat(cs.columnGap) || 0);
  const used = groups.reduce((w, g) => w + g.offsetWidth, 0) - strips.length * spareWidth;
  const next = Math.max(0, Math.min(24, Math.floor((inside - used) / strips.length)));
  if (next === spareWidth) return;
  spareWidth = next;
  sizeToNames();
}
if (!SIDE) {
  const room = new ResizeObserver(() => requestAnimationFrame(shareSpareWidth));
  for (const id of ["#desk", "#inputs", "#outputs"]) room.observe($(id));
}
// Window width for mini mode and the panel: padding + chip + name column + fader + mute button.
function miniWidth() {
  const name = parseFloat(getComputedStyle(document.body).getPropertyValue("--mini-name")) || 96;
  return Math.ceil(24 + 12 + 12 + 24 + 8 + name + 8 + 180 + 8 + 54 + 2);
}
const isHw = (ch) => ch.info.kind === "hw";

function look(ch) {
  const saved = (settings.appearance || {})[ch.key] || {};
  return { color: saved.color || "slate", icon: saved.icon || ch.info.icon, hidden: !!saved.hidden, hideSub: !!saved.hideSub, osd: saved.osd !== false, panel: saved.panel !== false, mix: saved.mix !== false };
}
function setLook(ch, patch) {
  settings.appearance = settings.appearance || {};
  settings.appearance[ch.key] = Object.assign({}, settings.appearance[ch.key], patch);
  saveSettings();
  paintLook(ch);
  applyVisibility();
  if (drawerCh === ch) renderDrawerHead();
}
// Names the user typed (channel labels, scenes, output profiles, sounds…) and names Windows or
// other apps gave (devices, apps, OBS scenes, Discord speakers) are shown as they are in every
// language: "Desktop" isn't turned into "Bureau". Each kind is one group for the translator,
// told before the names are painted so they never flash.
const ownNameKeys = {};
function keepNames(group, names) {
  const list = [...(names || [])].filter((s) => typeof s === "string" && s.trim());
  const key = list.join("\n");
  if (ownNameKeys[group] === key) return;
  ownNameKeys[group] = key;
  window.SleekI18n?.keep(list, group);
}
function keepOwnNames(st) {
  keepNames("channels", [...(st.strips || []), ...(st.buses || [])].flatMap((d) => [d && d.label, d && d.device]));
}
// In the settings, a name is any text kept under one of these keys, at any depth: output
// profiles and their devices, soundboard sounds and tabs, fader groups, VBAN remotes and
// commands, Twitch rewards, plugins, OBS scenes in stream rules.
const OWN_NAME_KEYS = new Set(["name", "label", "tab", "scene", "liveScene", "offScene", "remote", "obs"]);
function settingsNames(v, key = "", out = []) {
  if (typeof v === "string") { if (OWN_NAME_KEYS.has(key) && v.length <= 120) out.push(v); }
  else if (Array.isArray(v)) for (const x of v) settingsNames(x, key, out);
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) settingsNames(x, k, out);
  return out;
}
const keepSettingsNames = () => keepNames("settings", settingsNames(settings));
// Settings saved in another window (the tray panel, the mix window) carry their names too.
engine.onSettingsChanged((s) => { if (s) keepNames("settings", settingsNames(s)); }).catch(() => {});
// Scenes are files, listed by the engine: every list of them passes through here.
{
  const listScenes = engine.listScenes.bind(engine);
  engine.listScenes = () => listScenes().then((names) => { keepNames("scenes", names); return names; });
}
function displayName(ch) {
  const d = ch.data || {};
  if (d.label) return d.label;
  if (ch.kind === "strip") return isHw(ch) ? d.device || ch.info.fallback : ch.info.fallback;
  return isHw(ch) ? d.device || `Output ${ch.info.id}` : `Virtual output ${ch.info.id}`;
}
// Bluetooth headsets that say how full their battery is: [{device, percent}] (btbattery.rs).
let headsetBattery = [];
// Is the device Voicemeeter names `a` the one Windows lists as `b`? As same_device in devwatch.rs:
// Windows' older audio API cuts names at 31 characters, and some names are only the part in brackets.
function sameDeviceName(a, b) {
  const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " "), inner = (s) => /\((.*)\)/.exec(s)?.[1].trim() || "";
  const x = norm(a), y = norm(b);
  if (!x || !y) return false;
  return x === y || (x.length >= 31 && y.startsWith(x)) || (y.length >= 31 && x.startsWith(y))
    || (inner(y).length >= 8 && x.includes(inner(y))) || (inner(x).length >= 8 && y.includes(inner(x)));
}
const batteryOf = (ch) => ch.kind === "bus" && isHw(ch) && ch.data?.device
  ? headsetBattery.find((b) => sameDeviceName(ch.data.device, b.device))?.percent ?? null : null;
const isBatteryTag = (t) => /^\d+%$/.test(t);
const subLine = (ch) => {
  const sub = subText(ch), now = batteryOf(ch);
  if (!Array.isArray(sub)) return sub;
  return sub.filter((t) => !isBatteryTag(t)).join(" ") + (now == null ? "" : ` · Battery ${now}%`);
};
function subText(ch) {
  const d = ch.data || {};
  if (ch.kind === "strip") {
    if (!isHw(ch)) return "Virtual input";
    // The VAIO extension makes a hardware input a virtual input too: tag it, as outputs are.
    // Without a device it's only a virtual input, so "No device" would mislead.
    if (!d.device) return d.vaio ? ["VAIO", "Virtual input"] : "No device";
    const rest = displayName(ch) === d.device ? "Hardware input" : d.device;
    return d.vaio ? ["VAIO", rest] : rest;
  }
  const rest = isHw(ch) ? (d.label ? d.device || "No device" : "Hardware output") : "Virtual output";
  const battery = batteryOf(ch);
  return [ch.info.id, ...(d.vaio ? ["VAIO"] : []), ...(battery == null ? [] : [`${battery}%`]), rest];
}
// Writes a channel's device line where it changed.
function paintSub(ch) {
  const sub = subText(ch), subKey = JSON.stringify(sub);
  for (const s of ch.subs) {
    if (s._sub === subKey) continue;
    s._sub = subKey;
    if (Array.isArray(sub)) {
      s.textContent = "";
      sub.slice(0, -1).forEach((tag, k) => {
        const el = Object.assign(document.createElement("span"), { className: "bus-tag", textContent: tag });
        if (isBatteryTag(tag)) { el.classList.add("battery"); el.classList.toggle("low", parseInt(tag, 10) <= 20); }
        s.append(...(k ? [" "] : []), el);
      });
      s.append(" ", Object.assign(document.createElement("span"), { className: "sub-rest", textContent: sub.at(-1) }));
    } else s.textContent = sub;
    // Kept when the device line is hidden (paintNoSubs, and .has-battery in the styles).
    s.classList.toggle("has-battery", Array.isArray(sub) && sub.some(isBatteryTag));
    s.title = subTitle(ch, sub);
  }
}
// The tooltip of a channel's device line: what the VAIO tag means, when there is one.
function subTitle(ch, sub) {
  if (!Array.isArray(sub)) return sub;
  if (!sub.includes("VAIO")) return subLine(ch);
  const line = subLine(ch).replace(" VAIO", "");
  if (ch.kind === "bus") return `VAIO extension on: ${line}`;
  return ch.data?.device ? `VAIO extension on: this input is also a virtual input. ${sub.at(-1)}` : "VAIO extension on: this input works as a virtual input";
}

/* ---------- what changes a channel's sound, as small tags under its name ---------- */
// Everything that shapes how a channel sounds, so it shows without opening Voicemeeter or the
// channel's Sound tab: Voicemeeter's own processing and Sleekmeeter's. Each tag is a button:
// mic clean-up opens the input's effects, the rest its Sound tab.
const FX_EQ_SHORT = { footsteps: "Footsteps", bass: "Bass boost", voice: "Voice clarity", bright: "Brighter", warm: "Warmer",
  night: "Late night", pops: "Fewer pops", esses: "Softer S", speech: "Fewer pops, softer S" };
const fxDb = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(Math.round(v * 10) / 10);
const fxRatio = (v) => `${Math.round(v * 100) / 100}:1`;
function fxTags(ch) {
  const d = ch.data || {}, tags = [];
  const add = (text, title, open = "sound") => tags.push({ text, title, open });
  if (ch.kind === "strip") {
    // On Potato the knobs only preset the compressor's ratio and the gate's threshold, which its
    // dialogs then change freely: those say whether they work. Elsewhere the knobs are all there is.
    if (d.compRatio != null ? d.compRatio > 1 : d.comp > 0)
      add("Comp", `Voicemeeter's compressor: ${d.compRatio != null ? fxRatio(d.compRatio) : d.comp.toFixed(1)}`);
    if (d.gateThreshold != null ? d.gateThreshold > -60 : d.gate > 0)
      add("Gate", `Voicemeeter's gate: ${d.gateThreshold != null ? `${fxDb(d.gateThreshold)} dB` : d.gate.toFixed(1)}`);
    if (d.denoiser > 0) add("Denoiser", `Voicemeeter's denoiser: ${d.denoiser.toFixed(1)}`);
    if (d.voiceFx) add("Voice modeler", "Voicemeeter's voice modeler changes the pitch or tone");
    if (d.limit != null && d.limit < 12) add(`Limiter ${fxDb(d.limit)}`, `Voicemeeter's input limiter: ${fxDb(d.limit)} dB`);
    if ((d.eq || []).some((g) => Math.abs(g) >= 0.05)) add("EQ", "Voicemeeter's bass, mid and treble are changed");
    for (const c of settings.micFx?.chains || []) {
      if (c.target !== ch.prefix) continue;
      if (!c.stereo && c.on) add("Clean-up", "Mic clean-up removes noise", c.id);
      if (!c.stereo && c.aec) add("Echo removal", "Speaker echo removal", c.id);
      if (!c.stereo && c.rider?.on) add("Level rider", "Level riding keeps your voice at a steady level", c.id);
      if (!c.stereo && c.hum?.on) add("Hum removal", "Mains hum is taken out", c.id);
      if (!c.stereo && c.deess?.on) add("De-esser", "Harsh S sounds are softened", c.id);
      const plugins = (c.plugins || []).filter((p) => p.on !== false);
      if (plugins.length) add(plugins.length > 1 ? `VST ×${plugins.length}` : "VST", plugins.map((p) => p.name).join(" · "), c.id);
    }
  }
  const sfx = (settings.soundFx || {})[ch.prefix] || {};
  if (sfx.eq && sfx.eq !== "off") add(FX_EQ_SHORT[sfx.eq] || sfx.eq, "EQ preset");
  if (sfx.level === "gentle") add("Steadier", "Steadier volume: Gentle");
  if (sfx.level === "night") add("Night mode", "Steadier volume: Night mode");
  if (sfx.limit && sfx.limit !== "off") add(`Limit ${fxDb(+sfx.limit)}`, `Volume limit: ${fxDb(+sfx.limit)} dB`);
  return tags;
}
function paintFxTags(ch) {
  const line = ch.fxLine;
  if (!line) return false;
  const tags = settings.hideFxTags ? [] : fxTags(ch), key = JSON.stringify(tags);
  if (line._key !== key) {
    line._key = key;
    line.replaceChildren(...tags.map((t) => {
      const b = Object.assign(document.createElement("button"), { type: "button", className: "fx-tag", textContent: t.text, title: t.title });
      b.addEventListener("click", () => (t.open === "sound" ? openDrawer(ch, "sound") : openInputEffects(ch, t.open)));
      return b;
    }));
    // After the translation has swapped the words in, so their real widths are measured.
    requestAnimationFrame(() => fitFxLine(ch));
  }
  return tags.length > 0;
}
// Show the tags when they all fit, else one "7 effects" tag (its tooltip names them).
function fitFxLine(ch) {
  const line = ch.fxLine;
  if (!line || !line.offsetParent) return;
  line.querySelector(".fx-more")?.remove();
  const tags = [...line.children];
  tags.forEach((t) => { t.hidden = false; });
  if (line.scrollWidth <= line.clientWidth + 1) return;
  const more = Object.assign(document.createElement("button"), { type: "button", className: "fx-tag fx-more" });
  more.addEventListener("click", () => openDrawer(ch, "sound"));
  // One long tag is cut short rather than counted: "1 effects" would say less than its name.
  // Beside the icon there's no room for that either.
  const small = !!line.closest(".head");
  if (tags.length < 2 && !small) return;
  for (const t of tags) t.hidden = true;
  more.textContent = small ? `FX ${tags.length}` : `${tags.length} effects`;
  more.title = tags.map((t) => `${t.textContent}: ${t.title}`).join(" · ");
  line.append(more);
}
let fxFitTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(fxFitTimer);
  fxFitTimer = setTimeout(() => chans.forEach(fitFxLine), 150);
});
// The line keeps its space on every channel while any channel has a tag, so faders stay lined up.
function paintAllFxTags() {
  let any = false;
  for (const ch of chans) if (paintFxTags(ch)) any = true;
  if (document.body.classList.contains("has-fx-tags") === any) return;
  document.body.classList.toggle("has-fx-tags", any);
  fitStripsSoon();
}

function paintLook(ch) {
  const lk = look(ch);
  for (const c of ch.chips) {
    c.dataset.color = lk.color; c.dataset.icon = lk.icon;
    // The tray panel shows the app on an input by its own icon (see paintPanelAppIcons).
    const app = PANEL && ch.appIcon && c.closest(".mini-row");
    c.classList.toggle("app-icon", !!app);
    if (app) {
      const img = Object.assign(document.createElement("img"), { src: ch.appIcon, alt: "", draggable: false });
      c.replaceChildren(img);
    } else c.innerHTML = svg(lk.icon, c.classList.contains("small") ? 14 : 18);
  }
  for (const r of ch.rows) { r.dataset.color = lk.color; r.classList.toggle("sub-off", lk.hideSub); }
}

/* ---------- fader component (vertical in the mixer, horizontal in mini mode) ---------- */
const mixerUndo = [], mixerRedo = [];
let gainGesture = null;
const gainScope = (ch) => ch.kind === "strip" ? (lastState?.buses || []).findIndex((b) => b.sel) : -1;
function recordMixerChange(changes) {
  const changed = changes.filter((c) => c.before !== c.after);
  if (!changed.length) return;
  changed.at = Date.now();
  // Scrolling a fader is one step, not one for every notch.
  const last = mixerUndo.at(-1), one = changed[0], was = last?.[0];
  if (changed.length === last?.length && one.param === "Gain" && changed.at - last.at < 900 && !mixerRedo.length
    && changed.every((c, i) => c.param === "Gain" && last[i].param === "Gain" && last[i].ch === c.ch && last[i].scope === c.scope && last[i].after === c.before)
    && Math.sign(one.after - one.before) === Math.sign(was.after - was.before)) {
    changed.forEach((c, i) => { last[i].after = c.after; });
    last.at = changed.at;
    return paintUndo();
  }
  mixerUndo.push(changed);
  if (mixerUndo.length > 100) mixerUndo.shift();
  mixerRedo.length = 0;
  paintUndo();
}
function paintUndo() {
  $("#undoMixer").disabled = !mixerUndo.length;
  $("#redoMixer").disabled = !mixerRedo.length;
  paintMixHistory?.();
  // The equalizer and Voice and effects have their own pair, for what's done in them.
  for (const b of document.querySelectorAll("[data-step]")) b.disabled = !(b.dataset.step === "redo" ? mixerRedo : mixerUndo).at(-1)?.[0].values;
}
// Undo for windows that write many Voicemeeter settings by name (equalizer, voice and effects).
// Tell it what was read ("seen") and what's sent ("sent"); everything sent within a moment of
// each other, such as one drag, is one step.
function valueRecorder() {
  const known = new Map();
  let open = null, timer = 0;
  const done = () => {
    clearTimeout(timer);
    if (!open) return;
    const values = [...open].map(([name, before]) => [name, before, known.get(name)]).filter(([, a, b]) => a !== b);
    open = null;
    if (values.length) recordMixerChange([{ values, before: 0, after: 1 }]);
  };
  return {
    done,
    seen(name, v) { if (v != null && !open?.has(name)) known.set(name, +v); },
    sent(name, v) {
      open ||= new Map();
      if (!open.has(name) && known.has(name)) open.set(name, known.get(name));
      known.set(name, +v);
      clearTimeout(timer);
      timer = setTimeout(done, 700);
    },
  };
}
// One step of such a window back or forward, unless Voicemeeter has moved on since.
async function stepValues(values, redo) {
  const from = redo ? 1 : 2, to = redo ? 2 : 1;
  const now = await engine.getFloats(values.map(([name]) => name));
  if (!values.every((v, i) => now[i] == null || Math.abs(now[i] - v[from]) <= 0.02 * Math.max(5, Math.abs(v[from])))) return false;
  await engine.setFloats(values.map((v) => [v[0], v[to]]));
  return true;
}
function gainMembers(ch) {
  // Channels picked with Ctrl+click move together (17-channels.js), whatever groups they're in.
  if (isPicked(ch)) return pickedChannels().filter((c) => gainScope(c) === gainScope(ch));
  if (gainScope(ch) >= 0) return [ch];
  const group = faderGroups().find((g) => Array.isArray(g.members) && g.members.includes(ch.prefix));
  const members = group ? chans.filter((c) => group.members.includes(c.prefix)) : [ch];
  return members.some((c) => gainScope(c) >= 0) ? [ch] : members;
}
function gainSnapshot(ch, unlinked = false) {
  return (unlinked ? [ch] : gainMembers(ch)).map((c) => ({ ch: c, before: c.gain, scope: gainScope(c) }));
}
function recordGains(snapshot) {
  recordMixerChange(snapshot.map(({ ch, before, scope }) => ({ ch, param: "Gain", before, after: ch.gain, scope })));
}
function moveGain(ch, v, glide, unlinked) {
  const dragging = gainGesture?.leader === ch;
  const snapshot = dragging ? gainGesture.snapshot : gainSnapshot(ch, unlinked);
  const leader = snapshot.find((entry) => entry.ch === ch);
  const minDelta = Math.max(...snapshot.map(({ before }) => MIN_DB - before));
  const maxDelta = Math.min(...snapshot.map(({ before }) => MAX_DB - before));
  const delta = Math.max(minDelta, Math.min(maxDelta, v - leader.before));
  for (const entry of snapshot) {
    if (glide && fadesOn()) writeGlide(entry.ch, entry.before + delta);
    else writeGain(entry.ch, entry.before + delta);
  }
  if (!dragging) recordGains(snapshot);
}
function setGain(ch, v, unlinked) { moveGain(ch, v, false, unlinked); }
function writeGain(ch, v) {
  v = Math.round(Math.max(MIN_DB, Math.min(MAX_DB, v)) * 10) / 10;
  ch.lockUntil = performance.now() + 500;
  if (v === ch.gain) return;
  ch.gain = v;
  renderFaders(ch);
  sendFloat(`${ch.prefix}.Gain`, v);
}
// Faders only ever change `transform`, so moving one never repaints the page.
function renderFaders(ch) {
  const p = dbToPos(ch.gain), text = fmtDb(ch.gain);
  for (const c of ch.carriers) c.el.style.transform = c.h ? `translateX(${(p * 100).toFixed(2)}%)` : `translateY(${((1 - p) * 100).toFixed(2)}%)`;
  for (const f of ch.faders) {
    f.style.setProperty("--p", p.toFixed(4)); // how far up: the look themes fill the track with it
    const db = f.querySelector(".db");
    if (db) db.textContent = text;
    f.setAttribute("aria-valuenow", ch.gain.toFixed(1));
    f.setAttribute("aria-valuetext", text + " dB");
  }
  for (const r of ch.readouts) r.textContent = text;
}
function remoteGain(ch, v) {
  if (ch.dragging || performance.now() < ch.lockUntil) return;
  if (Math.abs(v - ch.gain) > 0.001) { ch.gain = v; renderFaders(ch); }
}
// Typed levels and double-click to 0 dB glide there (Voicemeeter fades; the cap follows).
const fadesOn = () => !settings.fades || settings.fades.on !== false;
function glideGain(ch, v, unlinked) { moveGain(ch, v, true, unlinked); }
function writeGlide(ch, v) {
  v = Math.round(Math.max(MIN_DB, Math.min(MAX_DB, v)) * 10) / 10;
  ch.lockUntil = performance.now() + 450;
  if (v === ch.gain) return;
  ch.gain = v;
  for (const c of ch.carriers) c.el.classList.add("glide");
  renderFaders(ch);
  clearTimeout(ch.glideTimer);
  ch.glideTimer = setTimeout(() => { for (const c of ch.carriers) c.el.classList.remove("glide"); }, 360);
  pending.delete(`${ch.prefix}.Gain`);
  engine.glide(ch.prefix, v).catch(fail);
}

function makeFader(el, ch) {
  const horizontal = el.classList.contains("h");
  const track = $(".track", el), travel = $(".travel", el);
  ch.faders.push(el);
  ch.carriers.push({ el: $(".carrier", el), h: horizontal });
  const meters = [$(".meter.l", el), $(".meter.r", el)];
  ch.meterEls.push({ lit: meters.map((m) => $(".lit", m)), led: meters.map((m) => $(".lit b", m)), pk: meters.map((m) => $(".pk", m)), glow: meters.map((m) => $(".glow", m)), corona: $(".corona", el), h: horizontal, mini: !!el.closest(".mini-row") });

  let start = 0, startPos = 0, span = 1;
  const posAt = (e, r) => horizontal ? (e.clientX - r.left) / span : (r.bottom - e.clientY) / span;
  const coord = (e) => (horizontal ? e.clientX : -e.clientY);
  track.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    const r = travel.getBoundingClientRect();
    span = Math.max(1, horizontal ? r.width : r.height);
    const onThumb = !!e.target.closest(".thumb");
    gainGesture = { leader: ch, snapshot: gainSnapshot(ch, e.altKey) };
    startPos = onThumb ? dbToPos(ch.gain) : posAt(e, r);
    start = coord(e);
    if (!onThumb) setGain(ch, posToDb(startPos));
    ch.dragging = true; el.classList.add("dragging");
    track.setPointerCapture(e.pointerId);
    el.focus({ preventScroll: true });
  });
  track.addEventListener("pointermove", (e) => {
    if (!ch.dragging || !el.classList.contains("dragging")) return;
    const fine = e.shiftKey ? 0.2 : 1;
    setGain(ch, posToDb(startPos + ((coord(e) - start) / span) * fine));
    if (e.shiftKey) { startPos = dbToPos(ch.gain); start = coord(e); }
  });
  const end = () => {
    if (!el.classList.contains("dragging")) return;
    ch.dragging = false; el.classList.remove("dragging"); ch.lockUntil = performance.now() + 500;
    if (gainGesture?.leader === ch) {
      recordGains(gainGesture.snapshot);
      gainGesture = null;
    }
  };
  track.addEventListener("pointerup", end);
  track.addEventListener("pointercancel", end);
  track.addEventListener("lostpointercapture", end);
  track.addEventListener("dblclick", (e) => glideGain(ch, 0, e.altKey));
  el.addEventListener("wheel", (e) => {
    e.preventDefault();
    const dir = (horizontal ? (e.deltaY || e.deltaX) : e.deltaY) < 0 ? 1 : -1;
    setGain(ch, ch.gain + dir * (e.altKey ? 0.1 : 1), e.altKey);
  }, { passive: false });
  el.addEventListener("keydown", (e) => {
    const step = e.shiftKey ? 0.1 : 0.5;
    const k = e.key;
    let v = null;
    if (k === "ArrowUp" || k === "ArrowRight") v = ch.gain + step;
    else if (k === "ArrowDown" || k === "ArrowLeft") v = ch.gain - step;
    else if (k === "PageUp") v = ch.gain + 3;
    else if (k === "PageDown") v = ch.gain - 3;
    else if (k === "Home") v = MIN_DB;
    else if (k === "End") v = MAX_DB;
    else if (k === "0") v = 0;
    else if (k === "Enter") {
      e.preventDefault();
      if (e.repeat) return; // still held from setting a level: don't open the box again
      const r = el.getBoundingClientRect();
      return openGainEdit(ch, r.left + r.width / 2, r.top + r.height / 2, el);
    }
    if (v !== null) { e.preventDefault(); setGain(ch, v, e.altKey); }
  });
  el.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    openGainEdit(ch, e.clientX, e.clientY, el);
  });
  el.setAttribute("aria-label", `${displayName(ch)} level`);
}

function writeMixerToggle(ch, param, on) {
  for (const t of ch.toggles) if (t.param === param) t.btn.setAttribute("aria-pressed", String(on));
  if (param === "Mute") markMuted(ch, on);
  if (on && ROUTE.test(param) && partMuted(ch).includes(param)) setPartMuted(ch, partMuted(ch).filter((p) => p !== param));
  sendFloat(`${ch.prefix}.${param}`, on ? 1 : 0);
}
// One step back or forward. Redo is undo with before and after swapped.
// Returns whether it worked; "quiet" says nothing (jumping several steps in the mix history).
async function stepMixer(redo, quiet = false) {
  if (gainGesture) return false;
  const say = (text) => { if (!quiet) toast(text); };
  const step = (redo ? mixerRedo : mixerUndo).pop();
  if (!step) return false;
  const other = redo ? mixerUndo : mixerRedo;
  if (step[0].scene) {
    // A whole scene: Sleekmeeter kept the mix from before it (sceneundo.rs).
    const { scene, name } = step[0];
    paintUndo();
    let back;
    try { back = await engine.sceneUndo(scene); } catch (e) { fail(e); return false; }
    other.push(Object.assign([{ ...step[0], scene: back.id }], { at: step.at }));
    paintUndo();
    if (back.scene) setScene(back.scene); else $("#sceneNow").hidden = true;
    say(redo ? `Loaded “${name}” again` : `Your mix is back as it was before “${name}”`);
    return true;
  }
  if (step[0].values) {
    paintUndo();
    try {
      if (!(await stepValues(step[0].values, redo))) {
        if (redo) mixerRedo.length = 0;
        paintUndo();
        toast("The mixer has changed since that action");
        return false;
      }
    } catch (e) { fail(e); return false; }
    other.push(step);
    paintUndo();
    eqStepped(); voiceStepped();
    say(redo ? "Mixer change redone" : "Mixer change undone");
    return true;
  }
  const changes = redo ? step.map((c) => ({ ...c, before: c.after, after: c.before, wasPartMuted: false })) : step;
  const stillMatches = ({ ch, param, after, scope, slider }) => {
    if (!chans.includes(ch)) return false;
    if (param === "Gain" && scope !== gainScope(ch)) return false;
    if (param === "soundFx") return JSON.stringify(soundFxOf(ch)) === after;
    if (slider) return Math.abs((drawerParams(ch)[param] ?? NaN) - after) < 0.06;
    const current = param === "Gain" ? ch.gain : ch.toggles.find((t) => t.param === param)?.btn.getAttribute("aria-pressed") === "true";
    return current === after;
  };
  if (!changes.every(stillMatches)) {
    // What was undone no longer fits what's there: nothing after it can be redone either.
    if (redo) mixerRedo.length = 0;
    paintUndo();
    toast("The mixer has changed since that action");
    return false;
  }
  for (const { ch, param, before, wasPartMuted, slider } of changes) {
    if (param === "soundFx") writeSoundFx(ch, JSON.parse(before));
    else if (slider) sendFloat(`${ch.prefix}.${param}`, before);
    else if (param === "Gain") {
      // A fade would drag the levels per output along after they're set.
      const layered = changes.some((c) => c.ch === ch && c.param.startsWith("GainLayer"));
      if (fadesOn() && !layered) writeGlide(ch, before);
      else writeGain(ch, before);
    } else if (wasPartMuted) {
      pending.delete(`${ch.prefix}.${param}`);
      partMuteOutput(ch, param, true);
    } else writeMixerToggle(ch, param, before);
  }
  other.push(step);
  paintUndo();
  say(redo ? "Mixer change redone" : "Mixer change undone");
  return true;
}
// "Loaded “Gaming”" with Undo. The step arrives once the old mix has been kept, a moment later.
async function undoScene(name) {
  for (let i = 0; i < 30; i++) {
    if (mixerUndo.at(-1)?.[0].scene && mixerUndo.at(-1)[0].name === name) return stepMixer(false);
    if (mixerUndo.some((s) => s[0].scene && s[0].name === name)) break;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  toast("The mixer has changed since that action");
}
const sceneUndoButton = (name) => ({ label: "Undo", run: () => undoScene(name) });
$("#undoMixer").addEventListener("click", () => stepMixer(false));
$("#redoMixer").addEventListener("click", () => stepMixer(true));
document.addEventListener("click", (e) => { const b = e.target.closest("[data-step]"); if (b) stepMixer(b.dataset.step === "redo"); });
document.addEventListener("keydown", (e) => {
  const key = e.key.toLowerCase(), redo = key === "y" ? !e.shiftKey : key === "z" && e.shiftKey;
  if (e.ctrlKey && !e.altKey && (redo || (key === "z" && !e.shiftKey))
    && !e.target.closest?.("input:not([type=range], [type=checkbox]), textarea, select, [contenteditable]")) {
    // In the equalizer and in Voice and effects, only what those changed.
    const open = document.querySelector("dialog[open]"), next = (redo ? mixerRedo : mixerUndo).at(-1);
    if (!next || (open && !(["eqDlg", "voiceDlg"].includes(open.id) && next[0].values))) return;
    e.preventDefault();
    stepMixer(redo);
  }
});
function makeToggle(btn, ch, param) {
  btn.setAttribute("aria-pressed", "false");
  ch.toggles.push({ btn, param });
  btn.addEventListener("click", () => {
    const on = btn.getAttribute("aria-pressed") !== "true";
    if (isPicked(ch) && togglePicked(param, on)) return;
    if (param === "Mute" && ch.kind === "strip" && on && scopedMute(ch)) return;
    const returnFocus = !on && settings.simpleMode && ROUTE.test(param) && document.activeElement === btn
      && ch.routeExpand && !ch.routeExpand.parentElement.classList.contains("expanded");
    recordMixerChange([{ ch, param, before: !on, after: on, wasPartMuted: on && ROUTE.test(param) && partMuted(ch).includes(param) }]);
    writeMixerToggle(ch, param, on);
    if (returnFocus) ch.routeExpand.focus();
  });
  if (param === "Mute" && ch.kind === "strip") {
    btn.addEventListener("contextmenu", (e) => { e.preventDefault(); openMuteMenu(ch, btn, e); });
  }
}

/* ---------- pointing at a send button shows the output it feeds ---------- */
let routeHintTimer = 0, routeHintFor = null;
function hideRouteHint() {
  clearTimeout(routeHintTimer);
  if (!routeHintFor) return;
  if (!routeHintFor.btn.title && routeHintFor.title) routeHintFor.btn.title = routeHintFor.title;
  routeHintFor.tip.remove();
  routeHintFor.bus.mixerEl.classList.remove("route-target");
  document.body.classList.remove("route-hint");
  routeHintFor = null;
}
function showRouteHint(btn, ch, param, pointed) {
  hideRouteHint();
  const bus = chans.find((c) => c.kind === "bus" && c.info.param === param);
  if (!bus || !btn.isConnected) return;
  const tip = Object.assign(document.createElement("div"), { className: "route-tip", textContent: `${displayName(ch)} → ${displayName(bus)}` });
  tip.setAttribute("aria-hidden", "true"); // the button's title already says it to a screen reader
  routeHintFor = { btn, bus, tip, title: btn.title };
  if (pointed) btn.removeAttribute("title"); // Windows' own tooltip would say the same on top of it
  document.body.append(tip);
  const at = btn.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 8))}px`;
  tip.style.top = `${at.bottom + 7}px`;
  if (!bus.mixerEl.hidden) {
    bus.mixerEl.classList.add("route-target");
    document.body.classList.add("route-hint");
  }
}
function hintRoute(btn, ch, param) {
  btn.addEventListener("pointerenter", (e) => {
    if (e.pointerType === "touch" || e.buttons) return;
    clearTimeout(routeHintTimer);
    // A short wait, so crossing the buttons on the way elsewhere doesn't flicker.
    routeHintTimer = setTimeout(() => showRouteHint(btn, ch, param, true), routeHintFor ? 0 : 200);
  });
  btn.addEventListener("pointerleave", hideRouteHint);
  btn.addEventListener("focus", () => { if (btn.matches(":focus-visible")) showRouteHint(btn, ch, param); });
  btn.addEventListener("blur", hideRouteHint);
}
window.addEventListener("blur", hideRouteHint);
document.addEventListener("scroll", hideRouteHint, true);

/* ---------- muting an input on some outputs only (right-click Mute) ---------- */
// Sleekmeeter turns the input's send to those outputs off and remembers which ones it turned off,
// so unmuting puts back exactly those (and survives a restart).
const ROUTE = /^[AB]\d$/;
function muteDestination(ch) {
  const cfg = settings.muteDestinations?.[ch.key] || {};
  const buses = chans.filter((c) => c.kind === "bus");
  if (cfg.mode === "personal") return buses.find((c) => c.prefix === (settings.personalBus || settings.chatBalance?.bus) && isHw(c)) || buses.find(isHw);
  if (cfg.mode === "audience") return buses.find((c) => c.prefix === settings.audienceBus && !isHw(c)) || streamBus();
  if (cfg.mode === "chat") return buses.find((c) => c.prefix === cfg.bus && !isHw(c));
  return null;
}
function scopedMute(ch) {
  const mode = settings.muteDestinations?.[ch.key]?.mode;
  if (!["personal", "audience", "chat"].includes(mode)) return false;
  const bus = muteDestination(ch);
  if (!bus) { toast("Choose a mute destination in the channel’s Routing tab"); return true; }
  const route = bus.info.param, muted = partMuted(ch).includes(route);
  if (!muted && !routeOn(ch, route)) { toast(`${displayName(ch)} is already off on ${displayName(bus)}`); return true; }
  partMuteOutput(ch, route, !muted);
  return true;
}
const partMuted = (ch) => ((settings.partMute || {})[ch.key] || []).filter((p) => ROUTE.test(p));
function setPartMuted(ch, list) {
  settings.partMute = Object.assign({}, settings.partMute);
  if (list.length) settings.partMute[ch.key] = list; else delete settings.partMute[ch.key];
  ch.partAt = performance.now();
  saveSettings();
  paintPartMute(ch);
}
const routeOn = (ch, param) => {
  const d = ch.data;
  if (!d) return false;
  return !!(param[0] === "A" ? d.a : d.b)[+param.slice(1) - 1];
};
function partMuteOutput(ch, param, mute) {
  const list = partMuted(ch);
  if (mute === list.includes(param)) return;
  setPartMuted(ch, mute ? [...list, param] : list.filter((p) => p !== param));
  for (const t of ch.toggles) if (t.param === param) t.btn.setAttribute("aria-pressed", String(!mute));
  // On Potato this fades the input's level on that output first (fades.rs route_mute).
  engine.routeMute(ch.i, param, mute).catch(fail);
}
function busLabel(param) {
  const j = layout.buses.findIndex((b) => b.param === param);
  const bus = chans.find((c) => c.kind === "bus" && c.i === j);
  const name = bus && bus.data && bus.data.label;
  return name ? `${param} · ${name}` : param;
}
function paintPartMute(ch) {
  const list = partMuted(ch);
  for (const t of ch.toggles) {
    if (t.param === "Mute") {
      t.btn.classList.toggle("part", list.length > 0);
      if (list.length) {
        t.btn.dataset.part = list.join(" ");
        t.btn.title = `Muted on ${list.map(busLabel).join(", ")}. Right-click to change`;
      } else {
        delete t.btn.dataset.part;
        const destination = muteDestination(ch);
        t.btn.title = destination ? `Mute to ${displayName(destination)} · Right-click for other outputs`
          : "Right-click to mute on some outputs only";
      }
    } else if (ROUTE.test(t.param)) {
      t.btn.classList.toggle("part-muted", list.includes(t.param));
    }
  }
}
// Someone sent the input to that output again elsewhere (Voicemeeter, a scene): forget the mute.
// Right after Sleekmeeter changes it, the state can still be a poll behind, so wait a moment.
function reconcilePartMute(ch) {
  // The app keeps the list (partmute.rs), so a Stream Deck key or the phone can change it too:
  // follow it, except right after a change made here, while the app catches up.
  const d = ch.data;
  if (d && Array.isArray(d.partMute)) {
    if (performance.now() - (ch.partAt || 0) >= 2000) {
      const now = d.partMute.filter((p) => ROUTE.test(p));
      if (now.join() !== partMuted(ch).join()) {
        settings.partMute = Object.assign({}, settings.partMute);
        if (now.length) settings.partMute[ch.key] = now; else delete settings.partMute[ch.key];
      }
    }
    return paintPartMute(ch);
  }
  const list = partMuted(ch);
  if (!list.length || performance.now() - (ch.partAt || 0) < 2000) return paintPartMute(ch);
  const left = list.filter((p) => !routeOn(ch, p));
  if (left.length !== list.length) setPartMuted(ch, left); else paintPartMute(ch);
}

const muteMenu = Object.assign(document.createElement("div"), { className: "menu mute-menu", id: "muteMenu", hidden: true });
muteMenu.setAttribute("role", "menu");
document.body.appendChild(muteMenu);
let muteMenuBack = null;
function closeMuteMenu(focusBack) {
  if (muteMenu.hidden) return;
  muteMenu.hidden = true;
  if (focusBack && muteMenuBack) muteMenuBack.focus({ preventScroll: true });
  muteMenuBack = null;
}
function openMuteMenu(ch, btn, e) {
  if (!ch.data) return;
  muteMenuBack = btn;
  muteMenu.textContent = "";
  const item = (text, checked, run) => {
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: text });
    b.setAttribute("role", "menuitemcheckbox");
    b.setAttribute("aria-checked", String(checked));
    b.addEventListener("click", () => { closeMuteMenu(true); run(); });
    muteMenu.appendChild(b);
    return b;
  };
  const head = Object.assign(document.createElement("div"), { className: "menu-head", textContent: displayName(ch) });
  muteMenu.appendChild(head);
  const full = !!ch.data.mute;
  // Not a click on Mute: that can be set to one output only (scopedMute).
  item("Mute everywhere", full, () => (isPicked(ch) ? togglePicked("Mute", !full) : setToggles([[ch, "Mute", !full]])));
  muteMenu.appendChild(Object.assign(document.createElement("hr"), {}));
  const list = partMuted(ch);
  let any = false;
  for (const bus of layout.buses) {
    const muted = list.includes(bus.param);
    if (!muted && !routeOn(ch, bus.param)) continue;
    any = true;
    item(`Mute on ${busLabel(bus.param)}`, muted, () => partMuteOutput(ch, bus.param, !muted));
  }
  if (!any) {
    const none = Object.assign(document.createElement("p"), { className: "menu-note", textContent: "Not sent to any output. Turn on A1–B3 above the fader first." });
    muteMenu.appendChild(none);
  }
  if (list.length > 1) {
    muteMenu.appendChild(document.createElement("hr"));
    const b = item("Unmute all outputs", false, () => { for (const p of list) partMuteOutput(ch, p, false); });
    b.setAttribute("role", "menuitem");
    b.removeAttribute("aria-checked");
  }
  muteMenu.hidden = false;
  // Keyboard (Shift+F10, Menu key) has no pointer position: open under the button.
  const r = btn.getBoundingClientRect();
  const fromKey = !e || (e.clientX === 0 && e.clientY === 0);
  let x = fromKey ? r.left : e.clientX, y = fromKey ? r.bottom + 4 : e.clientY;
  const w = muteMenu.offsetWidth, h = muteMenu.offsetHeight;
  x = Math.max(4, Math.min(x, innerWidth - w - 4));
  if (y + h > innerHeight - 4) y = Math.max(4, (fromKey ? r.top - 4 : y) - h);
  muteMenu.style.left = `${x}px`;
  muteMenu.style.top = `${y}px`;
  muteMenu.querySelector("button")?.focus({ preventScroll: true });
}
document.addEventListener("pointerdown", (e) => { if (!muteMenu.hidden && !muteMenu.contains(e.target)) closeMuteMenu(false); }, true);
addEventListener("blur", () => closeMuteMenu(false));
addEventListener("resize", () => closeMuteMenu(false));
muteMenu.addEventListener("keydown", (e) => {
  const items = [...muteMenu.querySelectorAll("button")];
  const at = items.indexOf(document.activeElement);
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMuteMenu(true); }
  else if (e.key === "Tab") { e.preventDefault(); closeMuteMenu(true); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    const n = items.length;
    items[(at + (e.key === "ArrowDown" ? 1 : -1) + n) % n].focus();
  } else if (e.key === "Home") { e.preventDefault(); items[0].focus(); }
  else if (e.key === "End") { e.preventDefault(); items[items.length - 1].focus(); }
});
function markMuted(ch, on) {
  // A mute or unmute fades levels inside Voicemeeter. The fader's own level doesn't change, so while
  // that runs the cap ignores incoming levels and can't wobble with the fade's in-between values.
  if (ch.mutedShown !== on) {
    if (ch.mutedShown !== undefined) ch.lockUntil = Math.max(ch.lockUntil, performance.now() + 900);
    ch.mutedShown = on;
  }
  for (const f of ch.faders) f.closest(".strip, .mini-row").classList.toggle("muted", on);
}

function makeName(btn, input, ch) {
  let original = "";
  const open = () => {
    original = (ch.data && ch.data.label) || "";
    input.value = original;
    btn.hidden = true; input.hidden = false; input.focus(); input.select();
  };
  ch.rename = open;
  const close = (commit) => {
    if (input.hidden) return;
    input.hidden = true; btn.hidden = false;
    const v = input.value.trim();
    if (commit && v !== original) engine.setString(`${ch.prefix}.Label`, v).catch(fail);
  };
  // One click shows or hides the device line under the name; a double-click renames.
  let clickTimer = null;
  btn.addEventListener("click", () => {
    clearTimeout(clickTimer);
    clickTimer = setTimeout(() => setLook(ch, { hideSub: !look(ch).hideSub }), 230);
  });
  btn.addEventListener("dblclick", () => { clearTimeout(clickTimer); open(); });
  btn.addEventListener("keydown", (e) => { if (e.key === "F2" || e.key === "Enter") { e.preventDefault(); open(); } });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); close(true); btn.focus(); }
    if (e.key === "Escape") { e.preventDefault(); close(false); btn.focus(); }
  });
  input.addEventListener("blur", () => close(true));
  ch.names.push(btn);
}

function buildScale(el) {
  for (const db of [12, 0, -10, -20, -40, -60]) {
    const s = document.createElement("span");
    s.textContent = db > 0 ? "+" + db : db === 0 ? "0" : "−" + Math.abs(db);
    if (db === 0) s.className = "zero";
    s.style.bottom = `calc(var(--cap-h) / 2 + (100% - var(--cap-h)) * ${dbToPos(db)})`;
    el.appendChild(s);
  }
}

function positionAppList(strip, box) {
  const { left, right, top } = strip.getBoundingClientRect();
  const roomRight = innerWidth - right;
  const width = Math.min(200, Math.max(120, Math.max(left, roomRight) - 8), innerWidth - 16);
  const x = roomRight >= width + 8 || roomRight >= left ? right : left - width;
  box.style.width = `${width}px`;
  box.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
  const height = box.getBoundingClientRect().height;
  box.style.top = `${Math.max(8, Math.min(top + 8, innerHeight - height - 8))}px`;
}

// Pointing at a channel shows the apps on it, beside it.
function syncAppList(strip, box) {
  if (box.childElementCount && strip.classList.contains("apps-hover")) {
    if (!box.matches(":popover-open")) box.showPopover();
    positionAppList(strip, box);
  } else if (box.matches(":popover-open")) {
    box.hidePopover();
  }
}

function closeAppLists(except = null, restoreFocus = false) {
  let closed = false, focus = null;
  document.querySelectorAll(".strip").forEach((strip) => {
    const box = $(".app-chips", strip);
    if (strip === except || !box?.matches(":popover-open")) return;
    if (box.contains(document.activeElement)) focus = $(".head .chip", strip);
    strip.classList.remove("apps-hover");
    syncAppList(strip, box);
    closed = true;
  });
  if (restoreFocus && focus) focus.focus();
  return closed;
}
document.addEventListener("click", (e) => {
  // Removal can rebuild a row before this click reaches document. Use its original path.
  if (!e.composedPath().some((node) => node.matches?.(".app-chips"))) closeAppLists();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.querySelector("dialog[open]") && closeAppLists(null, true)) e.preventDefault();
});
window.addEventListener("resize", () => closeAppLists());
document.addEventListener("scroll", (e) => {
  if (e.target === $("#desk")) closeAppLists();
}, true);

function buildMixerStrip(ch) {
  const tpl = ch.kind === "strip" ? "#inputTpl" : "#outputTpl";
  const el = $(tpl).content.firstElementChild.cloneNode(true);
  el.dataset.kind = ch.info.kind;
  ch.mixerEl = el;
  ch.rows.push(el);
  const chip = $(".chip", el);
  ch.chips.push(chip);
  $(".head", el).addEventListener("pointerdown", (e) => startReorder(e, ch));
  chip.addEventListener("click", () => openDrawer(ch));
  if (ch.kind === "strip") {
    if (isHw(ch)) {
      const warning = Object.assign(document.createElement("button"), { type: "button", className: "input-fx-warning", textContent: "!", hidden: true });
      warning.addEventListener("click", () => openInputEffects(ch, warning.dataset.chain));
      el.append(warning);
      ch.fxWarning = warning;
    }
    const box = Object.assign(document.createElement("div"), { className: "app-chips", id: `apps-${ch.key}` });
    box.setAttribute("popover", "manual");
    box.setAttribute("role", "group");
    el.addEventListener("pointerleave", () => {
      if (box.contains(document.activeElement)) return;
      el.classList.remove("apps-hover");
      syncAppList(el, box);
    });
    el.addEventListener("pointerenter", (e) => {
      if (e.pointerType === "touch" || e.buttons || !box.childElementCount) return;
      closeAppLists(el);
      el.classList.add("apps-hover");
      syncAppList(el, box);
    });
    box.addEventListener("focusout", (e) => {
      if (el.matches(":hover") || box.contains(e.relatedTarget)) return;
      el.classList.remove("apps-hover");
      syncAppList(el, box);
    });
    $(".head", el).after(box);
  }
  makeName($(".name", el), $(".name-edit", el), ch);
  ch.subs.push($(".sub", el));
  const fxLine = Object.assign(document.createElement("div"), { className: "fx-line" });
  fxLine.setAttribute("role", "group");
  fxLine.setAttribute("aria-label", "What changes the sound");
  $(".head", el).after(fxLine);
  ch.fxLine = fxLine;
  buildScale($(".scale", el));
  makeFader($(".fader", el), ch);
  buildSurroundMeter(ch, $(".well", el));
  const readout = $(".readout", el);
  ch.readouts.push(readout);
  readout.addEventListener("click", () => {
    const r = readout.getBoundingClientRect();
    openGainEdit(ch, r.left, r.top - 40, $(".fader", el));
  });
  readout.addEventListener("contextmenu", (e) => { e.preventDefault(); readout.click(); });
  makeToggle($(".mute", el), ch, "Mute");
  if (ch.kind === "strip") {
    const routes = $(".routes", el);
    routes.classList.add("strip-routes");
    routes.id = `routes-${ch.key}`;
    let firstB = true;
    for (const bus of layout.buses) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `route ${bus.kind === "hw" ? "a" : "b"}`;
      if (bus.extra) b.classList.add("extra");
      if (bus.kind === "virt" && firstB) { b.classList.add("first-b"); firstB = false; }
      b.textContent = bus.id;
      b.title = `Send to ${bus.id}`;
      routes.appendChild(b);
      makeToggle(b, ch, bus.param);
      hintRoute(b, ch, bus.param);
    }
    const expand = Object.assign(document.createElement("button"), { type: "button", className: "btn route-expand", textContent: "All routes" });
    expand.setAttribute("aria-controls", routes.id);
    expand.setAttribute("aria-expanded", "false");
    expand.addEventListener("click", () => {
      const open = routes.classList.toggle("expanded");
      expand.setAttribute("aria-expanded", String(open));
      expand.textContent = open ? "Active routes" : "All routes";
    });
    routes.prepend(expand);
    ch.routeExpand = expand;
    makeToggle($(".solo", el), ch, "Solo");
    const mono = $(".mono", el);
    if (!isHw(ch)) { mono.textContent = "M.C."; mono.title = "Mute center channel"; }
    makeToggle(mono, ch, isHw(ch) ? "Mono" : "MC");
    $("#inputs").appendChild(el);
  } else {
    makeToggle($(".mono", el), ch, "Mono");
    makeToggle($(".eq", el), ch, "EQ.on");
    $(".eq", el).addEventListener("contextmenu", (e) => { if (layout.edition >= 2) { e.preventDefault(); openEq(ch); } });
    // The bus mode, under Mono and EQ, when it isn't Normal (or auto upmix switches it), so what
    // Voicemeeter plays is visible without its window. Click: the Sound tab, where it's set.
    const mode = Object.assign(document.createElement("button"), { type: "button", className: "tog bus-mode", hidden: true });
    buildFeeds(ch, $(".modes", el));
    mode.addEventListener("click", () => openDrawer(ch, "sound"));
    $(".modes", el).appendChild(mode);
    ch.modeBtn = mode;
    $("#outputs").appendChild(el);
  }
}

const BUS_MODE_NAMES = Object.fromEntries(BUS_MODES.map(([v, label]) => [v.toLowerCase(), label]));
function paintBusMode(ch) {
  const mode = String(ch.data?.mode || "normal"), au = settings.autoUpmix;
  const auto = !!(au && au.on && au.bus === ch.prefix && layout.edition >= 2);
  const label = BUS_MODE_NAMES[mode.toLowerCase()] || mode;
  const show = auto || mode.toLowerCase() !== "normal";
  const key = show ? (auto ? "a:" : "") + label : "";
  const b = ch.modeBtn;
  if (b._mode === key) return;  // state comes many times a second: write only on a change
  b._mode = key;
  b.hidden = !show;
  if (!show) return;
  b.textContent = auto ? `Auto: ${label}` : label;
  b.title = auto ? "Bus mode, switched automatically. Click to change" : "Bus mode. Click to change";
}
const paintBusModes = () => { for (const ch of chans) if (ch.modeBtn && ch.data) paintBusMode(ch); };

function buildMiniRow(ch) {
  const el = $("#miniTpl").content.firstElementChild.cloneNode(true);
  ch.miniEl = el;
  ch.rows.push(el);
  const chip = $(".chip", el);
  ch.chips.push(chip);
  ch.miniNames.push($(".mini-name", el));
  // Columns: the mixer's own vertical fader (every theme already styles it), level underneath.
  if (PANEL && settings.panelLayout === "columns") {
    const vertical = $("#inputTpl").content.querySelector(".fader").cloneNode(true);
    $(".fader", el).replaceWith(vertical);
    buildScale($(".scale", vertical));
    const level = Object.assign(document.createElement("span"), { className: "mini-db" });
    vertical.after(level);
    ch.readouts.push(level);
  }
  makeFader($(".fader", el), ch);
  makeToggle($(".mute", el), ch, "Mute");
  $(ch.kind === "strip" ? "#miniInputs" : "#miniOutputs").appendChild(el);
}

/* ---------- incoming state ---------- */
const EDITIONS = { 1: "Voicemeeter", 2: "Voicemeeter Banana", 3: "Voicemeeter Potato" };

let lastState = null;
// The Game / Chat button above the inputs: Settings → Appearance & layout → Mixer layout can show it
// always, only once Game / Chat has a game and a chat channel, or never (⋯ and Quick Actions keep it).
const balanceSetUp = () => !!(settings.chatBalance && settings.chatBalance.game && settings.chatBalance.chat);
function paintBalanceButton() {
  const mode = ["setup", "never"].includes(settings.balanceButton) ? settings.balanceButton : "always";
  const wanted = mode === "always" || (mode === "setup" && balanceSetUp());
  const hide = SIDE || !connected || !(lastState && lastState.strips) || !wanted;
  const btn = $("#balanceMixer");
  if (btn.hidden !== hide) btn.hidden = hide;
}
function applyState(st) {
  lastState = st;
  const status = $("#status"), text = $("#statusText");
  if (!st.installed) {
    status.dataset.state = "offline"; text.textContent = "Voicemeeter isn't installed";
  } else if (!st.connected) {
    status.dataset.state = "offline"; text.textContent = "Voicemeeter isn't running";
  } else {
    status.dataset.state = "online";
    const ed = EDITIONS[st.edition] || "Voicemeeter";
    text.textContent = engine.simulated ? `Preview with a simulated ${ed}` : `${ed} ${st.version || ""}`.trim();
  }
  const statusLabel = `${text.textContent}. Check my setup`;
  if (status.title !== statusLabel) {
    status.title = statusLabel;
    status.setAttribute("aria-label", statusLabel);
  }
  showOffline(!st.installed ? "missing" : !st.connected ? "stopped" : null);
  const wasConnected = connected;
  connected = !!st.connected;
  vmInstalled = !!st.installed;
  if (setupDlg.open && setup.step === 0) paintSetupStart();
  paintBalanceButton();
  $("#balancePin").hidden = SIDE || !connected || !settings.chatBalancePinned || !settings.chatBalance;
  if (!st.connected || !st.strips) {
    if (balanceDlg.open) paintBalance();
    paintOutBal();
    paintMorph();
    scheduleRouteTrace();
    if (outputsDlg.open) paintOutputDevices();
    return;
  }
  if (st.edition && st.edition !== layout.edition) buildChannels(st.edition);
  keepOwnNames(st);

  let panelNamesChanged = false;
  for (const ch of chans) {
    const d = (ch.kind === "strip" ? st.strips : st.buses)[ch.i];
    if (!d) continue;
    ch.data = d;
    const name = displayName(ch);
    if (ch.kind === "bus") queueRouteNames();
    // State arrives up to 30 times a second while a fader, fade or ducking moves something, so
    // only what changed is written: every write makes the page restyle.
    const hint = channelNameHint(name);
    for (const n of ch.names) {
      if (n.textContent !== name) { n.textContent = name; fitNameSoon(n); }
      if (n.title !== hint) n.title = hint;
    }
    for (const n of ch.miniNames) if (n.textContent !== name) { n.textContent = name; n.title = name; panelNamesChanged = true; }
    paintSub(ch);
    const faderLabel = `${name} level`;
    for (const f of ch.faders) if (f.getAttribute("aria-label") !== faderLabel) f.setAttribute("aria-label", faderLabel);
    remoteGain(ch, d.gain);
    for (const t of ch.toggles) {
      let on;
      if (/^[AB]\d$/.test(t.param)) on = t.param[0] === "A" ? d.a[+t.param[1] - 1] : d.b[+t.param[1] - 1];
      else on = { Mute: d.mute, Solo: d.solo, Mono: d.mono, MC: d.mc, "EQ.on": d.eq }[t.param];
      const pressed = String(!!on);
      if (t.btn.getAttribute("aria-pressed") !== pressed) t.btn.setAttribute("aria-pressed", pressed);
    }
    if (settings.simpleMode && ch.routeExpand && ch.routeExpand.parentElement.contains(document.activeElement)
        && document.activeElement.matches('.route[aria-pressed="false"]') && !ch.routeExpand.parentElement.classList.contains("expanded")) ch.routeExpand.focus();
    markMuted(ch, !!d.mute);
    if (ch.modeBtn) paintBusMode(ch);
    if (ch.kind === "strip") reconcilePartMute(ch);
    for (const r of ch.rows) r.classList.toggle("ducked", !!d.ducked);
  }
  paintAllFxTags();
  scheduleRouteTrace();
  paintSoloClear();
  applyMixFor(st);
  paintChannelHelp(); // after applyMixFor, which reads whose mix the faders set
  if (balanceDlg.open || !$("#balancePin").hidden) {
    if (!balanceDlg.open && !balanceBusy && balanceQueued === null && !balanceSession) populateBalance();
    paintBalance();
  }
  if (!wasConnected && !SIDE) refreshBalanceStatus();
  if (!SIDE) followOutBal(!wasConnected);
  if (!SIDE && !wasConnected) refreshMorph();
  applyRecorder(st.recorder);
  applyOutputs(st);
  applyBrb(st);
  applyStreamButtons(st);
  if (!wasConnected && !SIDE) pollInputEffects();
  sizeToNames();
  if (panelNamesChanged && settingsDlg.open) paintPanelSetup();
  if (drawerCh) renderDrawerValues();
  if (!fitted) { fitted = true; requestAnimationFrame(fitWindowToMixer); }
}

// First launch only (Rust ignores it once a size is saved): make the window as wide as the mixer.
let fitted = false;
function fitWindowToMixer() {
  if (SIDE || settings.mini) return;
  const desk = $("#desk"), cs = getComputedStyle(desk);
  const groups = [...desk.querySelectorAll(".group")].filter((g) => g.offsetWidth > 0);
  const width = groups.reduce((w, g) => w + g.offsetWidth, 0)
    + Math.max(0, groups.length - 1) * parseFloat(cs.columnGap || cs.gap || 0)
    + parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + 4;
  engine.fitWindow(Math.ceil(width)).catch(() => {});
}

/* ---------- channel order: drag the top of a channel to move it ---------- */
function orderList(kind) {
  const all = chans.filter((c) => c.kind === kind).map((c) => c.i);
  const out = (((settings.order || {})[kind]) || []).filter((i) => all.includes(i));
  for (const i of all) if (!out.includes(i)) out.push(i);
  return out;
}
// The window shows channels in this order (CSS `order`), so the underlying lists never change.
function applyOrder() {
  for (const kind of ["strip", "bus"]) {
    orderList(kind).forEach((idx, pos) => {
      const ch = chans.find((c) => c.kind === kind && c.i === idx);
      if (ch && ch.mixerEl) { ch.mixerEl.style.order = pos; ch.miniEl.style.order = pos; }
    });
  }
  // The outputs' icons and the mix tabs follow the channels' order, colors, icons and which are hidden.
  paintChannelHelp();
}
// Slide the channels from where they were to where they are now.
function reorderAnimated(kind, list) {
  const els = chans.filter((c) => c.kind === kind).map((c) => c.mixerEl);
  const before = new Map(els.map((el) => [el, el.getBoundingClientRect().left]));
  settings.order = Object.assign({}, settings.order, { [kind]: list });
  applyOrder();
  for (const el of els) {
    const dx = before.get(el) - el.getBoundingClientRect().left;
    if (!dx) continue;
    el.style.transition = "none";
    el.style.transform = `translateX(${dx}px)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      el.style.transition = "transform .18s ease";
      el.style.transform = "";
      setTimeout(() => { el.style.transition = ""; }, 220);
    }));
  }
}
function startReorder(e, ch) {
  if (settings.lockArrangement || e.button !== 0 || e.target.closest(".name-edit")) return;
  const sx = e.clientX, sy = e.clientY;
  let dragging = false;
  const move = (ev) => {
    if (!dragging) {
      if (Math.hypot(ev.clientX - sx, ev.clientY - sy) < 8) return;
      dragging = true;
      ch.mixerEl.classList.add("reordering");
      document.body.classList.add("reorder-active");
    }
    const box = ch.mixerEl.parentElement.getBoundingClientRect();
    if (ev.clientX < box.left || ev.clientX > box.right) return;
    // Layout positions, so the sliding animation of the others doesn't confuse the hit test.
    const x0 = box.left - ch.mixerEl.parentElement.scrollLeft;
    const target = chans.find((c) => c.kind === ch.kind && c !== ch && !c.mixerEl.hidden
      && ev.clientX >= x0 + c.mixerEl.offsetLeft - ch.mixerEl.parentElement.offsetLeft
      && ev.clientX <= x0 + c.mixerEl.offsetLeft - ch.mixerEl.parentElement.offsetLeft + c.mixerEl.offsetWidth);
    if (!target) return;
    const list = orderList(ch.kind);
    const from = list.indexOf(ch.i), to = list.indexOf(target.i);
    if (from < 0 || to < 0 || from === to) return;
    list.splice(from, 1);
    list.splice(to, 0, ch.i);
    reorderAnimated(ch.kind, list);
  };
  const end = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", end);
    window.removeEventListener("pointercancel", end);
    ch.mixerEl.classList.remove("reordering");
    document.body.classList.remove("reorder-active");
    if (dragging) {
      saveSettings();
      // The release must not count as a click on the icon or name underneath.
      const swallow = (c) => { c.stopPropagation(); c.preventDefault(); };
      window.addEventListener("click", swallow, true);
      setTimeout(() => window.removeEventListener("click", swallow, true), 60);
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", end);
  window.addEventListener("pointercancel", end);
}

/* ---------- visibility (hidden strips) ---------- */
/* ---------- short windows: channels save space rather than spill over ---------- */
const SHORT_STEPS = ["short-1", "short-2", "short-3"];
function stripsSpill() {
  return chans.some(({ mixerEl: el }) => {
    if (!el.offsetHeight) return false;
    const floor = el.getBoundingClientRect().bottom - 4;
    return [...el.querySelectorAll("button")].some((b) => b.offsetHeight && b.getBoundingClientRect().bottom > floor && getComputedStyle(b).visibility !== "hidden");
  });
}
function fitStrips() {
  if (SIDE || settings.mini || !chans.length || !$("#inputs").offsetHeight) return;
  const was = SHORT_STEPS.filter((c) => document.body.classList.contains(c)).length;
  document.body.classList.remove(...SHORT_STEPS);
  let now = 0;
  while (now < SHORT_STEPS.length && stripsSpill()) document.body.classList.add(SHORT_STEPS[now++]);
  if (now !== was) fitNames();
}
let stripsFitQueued = false;
function fitStripsSoon() {
  if (stripsFitQueued) return;
  stripsFitQueued = true;
  requestAnimationFrame(() => { stripsFitQueued = false; fitStrips(); });
}
{
  // Straight away: this runs before the new size is drawn, so nothing is seen spilling over.
  const size = new ResizeObserver(fitStrips);
  size.observe($("#inputs")); size.observe($("#outputs"));
}
document.fonts?.ready.then(fitStripsSoon);

// No channel shows its device line: the space under the names goes to the faders. A headset's
// battery and the sound tags then stand on either side of the channel's icon.
function paintNoSubs() {
  const none = !chans.some((ch) => !ch.mixerEl.hidden && (!look(ch).hideSub || look(ch).hidden));
  document.body.classList.toggle("no-subs", none);
  for (const ch of chans) {
    const head = $(".head", ch.mixerEl);
    if ((ch.fxLine.parentElement === head) === none) continue;
    if (none) head.append(ch.fxLine); else head.after(ch.fxLine);
  }
  // Also on a channel that was hidden until now: its tags couldn't be measured before.
  requestAnimationFrame(() => chans.forEach(fitFxLine));
}
function applyVisibility() {
  applyOrder();
  const hiddenCount = { strip: 0, bus: 0 };
  for (const ch of chans) {
    const h = look(ch).hidden;
    if (h) hiddenCount[ch.kind]++;
    ch.mixerEl.hidden = h && !reveal[ch.kind];
    ch.mixerEl.classList.toggle("is-hidden", h);
    ch.miniEl.hidden = h || (PANEL && !look(ch).panel);
  }
  paintNoSubs();
  requestAnimationFrame(fitNames);
  fitStripsSoon();
  document.querySelectorAll("[data-reveal]").forEach((b) => {
    const k = b.dataset.reveal, n = hiddenCount[k];
    b.hidden = n === 0;
    if (n === 0) reveal[k] = false;
    b.textContent = reveal[k] ? "Done" : `Show hidden (${n})`;
  });
  lastSizes = "";
  sizeToNames();
  if (settingsDlg.open) paintPanelSetup();
  if (settings.mini && !PANEL) syncMiniWindow(true);
  if (PANEL) requestAnimationFrame(fitPanel);
}
document.querySelectorAll("[data-reveal]").forEach((b) => b.addEventListener("click", () => {
  reveal[b.dataset.reveal] = !reveal[b.dataset.reveal];
  applyVisibility();
}));
const miniRows = () => chans.filter((c) => !look(c).hidden).length;

/* ---------- meters: fast attack, smooth release, 1.5 s peak hold ---------- */
function applyLevels(lv) {
  chans.forEach((ch) => {
    const pair = (ch.kind === "strip" ? lv.inputs : lv.outputs || [])[ch.i];
    if (pair) ch.meter.target = pair;
    const mc = ch.mc && (ch.kind === "strip" ? lv.inputsMc : lv.outputsMc)?.[ch.i];
    if (mc) ch.mc.target = mc;
  });
  wakeMeters();
  if (mcMeter) paintMultichannel(lv);
  if (mixCoach) mixCoachLevels(lv);
  if (settingsDlg.open) paintDuckLevel(false, lv);
  if (recDlg.open) paintRecLevel(lv);
  checkClip(lv);
  if (micDlg.open) micLevels(lv);
  if (tuneDlg.open) micTuneLevels(lv);
  if (chainDlg.open) chainLevels(lv);
  if (balanceDlg.open) paintBalanceSignal(lv);
  if (setupDlg.open) setupLevels(lv);
  loudLevels(lv);
}
// Meters move with `transform` only (scale for the bar, translate for the peak line), so they
// are composited on the GPU without repainting. The loop stops when every meter is at rest
// and starts again when new levels arrive.
let lastT = performance.now(), running = false, lastLevels = 0;
let lastMeterView = "";
let coronaFollows = false; // the Totality theme, unless Windows asks for less motion (applyTheme)
const writeMeter = (ch, c, p, pk, mini) => {
  const off = ((1 - p) * 100).toFixed(2);
  const opacity = pk > 0.01 ? "1" : "0";
  const lit = p > 0.005 ? "1" : "0";
  for (const v of ch.meterEls) {
    if (v.mini !== mini) continue;
    const slide = v.h ? `translateX(-${off}%)` : `translateY(${off}%)`;
    v.lit[c].style.transform = slide;
    // The glow (glowing themes only) rides on the lit edge; nothing lit, no glow.
    const g = v.glow[c];
    if (g) {
      g.style.transform = slide;
      if (g.style.opacity !== lit) g.style.opacity = lit;
    }
    v.led[c].style.transform = v.h ? `translateX(${off}%)` : `translateY(-${off}%)`;
    v.pk[c].style.transform = v.h ? `translateX(${(pk * 100).toFixed(2)}%)` : `translateY(${((1 - pk) * 100).toFixed(2)}%)`;
    if (v.pk[c].style.opacity !== opacity) v.pk[c].style.opacity = opacity;
    // Behind the fader cap, the louder side sets how far the corona reaches.
    if (coronaFollows && v.corona) {
      const loud = Math.max(...ch.meter.drawn);
      v.corona.style.transform = `scale(${(0.68 + 0.4 * loud).toFixed(3)})`;
      v.corona.style.opacity = (0.3 + 0.7 * Math.min(1, loud * 1.2)).toFixed(2);
    }
  }
};
// One meter channel towards its target: instant rise, 26 dB/s fall, peak held 1.5 s then
// falling 20 dB/s. True if anything moved.
function stepLevel(M, c, target, t, dt) {
  const cur = M.shown[c];
  const next = target >= cur ? target : Math.max(target, cur - 26 * dt);
  let changed = false;
  if (next !== cur) { M.shown[c] = next; changed = true; }
  if (next > M.peak[c]) { M.peak[c] = next; M.peakAt[c] = t; changed = true; }
  else if (t - M.peakAt[c] > 1500 && M.peak[c] > next) { M.peak[c] = Math.max(next, M.peak[c] - 20 * dt); changed = true; }
  return changed;
}

/* ---------- "every channel" meters in the mixer (Settings → Mixer layout) ---------- */
// Virtual inputs and outputs carry 8 channels, which the mixer normally folds into a left/right
// pair. With this on, their well shows all 8 (L R C LFE SL SR BL BR) in the full mixer; mini
// mode and the tray panel keep the pair. The app sends the 8 levels only while it's on.
const MC_ORDER = ["L", "R", "C", "LFE", "SL", "SR", "BL", "BR"];
const surroundMetersOn = () => !!settings.surroundMeters;
function buildSurroundMeter(ch, well) {
  if (ch.kind !== "bus" && isHw(ch)) return;
  well.classList.add("has-mc");
  const bars = MC_ORDER.map(() => {
    const m = Object.assign(document.createElement("div"), { className: "meter mc" });
    m.innerHTML = `<div class="unlit"></div><div class="glow"></div><div class="lit"><b></b></div><div class="pk"><i></i></div>`;
    well.appendChild(m);
    return { lit: $(".lit", m), led: $(".lit b", m), pk: $(".pk", m), glow: $(".glow", m) };
  });
  const quiet = () => MC_ORDER.map(() => -200);
  ch.mc = { bars, target: quiet(), shown: quiet(), peak: quiet(), peakAt: MC_ORDER.map(() => 0), drawn: MC_ORDER.map(() => -1), drawnPk: MC_ORDER.map(() => -1) };
}
function stepSurroundMeter(ch, t, dt, redraw) {
  const M = ch.mc;
  let busy = false;
  for (let c = 0; c < MC_ORDER.length; c++) {
    const changed = stepLevel(M, c, connected ? M.target[c] ?? -200 : -200, t, dt);
    busy ||= changed;
    if (!changed && !redraw) continue;
    const p = dbToPos(M.shown[c]), pk = dbToPos(M.peak[c]);
    if (!redraw && Math.abs(p - M.drawn[c]) <= 0.0015 && Math.abs(pk - M.drawnPk[c]) <= 0.0015) continue;
    M.drawn[c] = p; M.drawnPk[c] = pk;
    const b = M.bars[c], off = ((1 - p) * 100).toFixed(2), slide = `translateY(${off}%)`;
    b.lit.style.transform = slide;
    b.led.style.transform = `translateY(-${off}%)`;
    b.glow.style.transform = slide;
    const lit = p > 0.005 ? "1" : "0", seen = pk > 0.01 ? "1" : "0";
    if (b.glow.style.opacity !== lit) b.glow.style.opacity = lit;
    b.pk.style.transform = `translateY(${((1 - pk) * 100).toFixed(2)}%)`;
    if (b.pk.style.opacity !== seen) b.pk.style.opacity = seen;
  }
  return busy;
}
function applySurroundMeters() {
  const on = surroundMetersOn();
  document.body.classList.toggle("surround-meters", on);
  // Only the main window asks for the levels: the panel and the output mix window share the flag.
  if (!PANEL && !MIXWIN) engine.meterAll?.(on)?.catch(() => {});
  if (!on) for (const ch of chans) if (ch.mc) ch.mc.target = MC_ORDER.map(() => -200);
  lastMeterView = ""; // draw every bar again on the next frame
  wakeMeters();
}

// A modal dialog (Settings, a tool) covers the mixer with a blurred backdrop. Meters moving
// behind it make the graphics card redo that blur on every frame, for meters nobody can read,
// so while one is open the mixer's own meters aren't drawn and its theme effects pause
// (body.dlg-open, themes.css). Dialogs that show levels have meters of their own, which carry on.
let dialogCovers = false;
new MutationObserver(() => {
  const covers = [...document.querySelectorAll("dialog[open]")].some((d) => d.matches(":modal"));
  if (covers === dialogCovers) return;
  dialogCovers = covers;
  document.body.classList.toggle("dlg-open", covers);
  if (!covers) wakeMeters();
}).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
function wakeMeters() {
  lastLevels = performance.now();
  if (MIXWIN) return; // the output mix window has no meters to draw
  if (!running) { running = true; lastT = performance.now(); requestAnimationFrame(frame); }
}
// About 60 draws a second, even on 144 Hz+ screens: levels only arrive 30 times a second. The
// next frame is asked for only once it's nearly due: every frame asked for makes the browser do
// its whole frame work (style, layers) even when nothing is drawn, 240 times a second on a
// 240 Hz screen.
// While Sleekmeeter isn't the window in front (body.is-idle, 20-start.js), for example on a second
// screen during a game, about 30 draws a second: one per levels update, at half the GPU and CPU.
const DRAW_EVERY_MS = 16, IDLE_DRAW_EVERY_MS = 33;
const drawEvery = () => (dialogCovers || document.body.classList.contains("is-idle") ? IDLE_DRAW_EVERY_MS : DRAW_EVERY_MS);
function nextFrame() {
  const wait = drawEvery() - (performance.now() - lastT) - 3;
  if (wait > 1) setTimeout(() => requestAnimationFrame(frame), wait);
  else requestAnimationFrame(frame);
}
function frame(t) {
  if (t - lastT < drawEvery() - 4) { nextFrame(); return; }
  // Hidden in the tray: nothing to draw. The next levels to arrive wake the loop again.
  if (document.hidden) { running = false; return; }
  const dt = Math.min(0.1, (t - lastT) / 1000); lastT = t;
  const mini = document.body.classList.contains("is-mini");
  const show = !MIXWIN && !dialogCovers && !(PANEL && document.body.classList.contains("panel-no-meters"));
  const view = show ? (mini ? "mini" : "full") : "hidden";
  const viewChanged = view !== lastMeterView;
  lastMeterView = view;
  let busy = false;
  const showMc = surroundMetersOn() && view === "full";
  for (const ch of chans) {
    if (showMc && ch.mc) busy = stepSurroundMeter(ch, t, dt, viewChanged) || busy;
    const M = ch.meter;
    for (let c = 0; c < 2; c++) {
      const changed = stepLevel(M, c, connected ? M.target[c] : -200, t, dt);
      busy ||= changed;
      if (show && (changed || viewChanged)) {
        const p = dbToPos(M.shown[c]), pk = dbToPos(M.peak[c]);
        if (viewChanged || Math.abs(p - (M.drawn ? M.drawn[c] : -1)) > 0.0015 || Math.abs(pk - (M.drawnPk ? M.drawnPk[c] : -1)) > 0.0015) {
          M.drawn = M.drawn || [0, 0]; M.drawnPk = M.drawnPk || [0, 0];
          M.drawn[c] = p; M.drawnPk[c] = pk;
          writeMeter(ch, c, p, pk, mini);
        }
      }
    }
  }
  // keep running while levels are arriving or anything is still falling
  if (busy || t - lastLevels < 250) nextFrame();
  else running = false;
}

/* ---------- type-a-value box: right-click a fader (or press Enter on it) ---------- */
const gainEdit = $("#gainEdit"), gainInput = $("#gainInput"), gainHint = $("#gainHint");
let editCh = null, editReturn = null;
const HINT = "−60 to +12, Enter to set";

function openGainEdit(ch, x, y, returnTo) {
  editCh = ch; editReturn = returnTo;
  $("#gainLabel").textContent = `Set ${displayName(ch)}`;
  gainInput.value = ch.gain <= MIN_DB ? "-60" : String(+ch.gain.toFixed(1));
  gainEdit.classList.remove("invalid");
  gainHint.textContent = HINT;
  gainEdit.hidden = false;
  const r = gainEdit.getBoundingClientRect();
  gainEdit.style.left = Math.max(8, Math.min(x + 10, innerWidth - r.width - 8)) + "px";
  gainEdit.style.top = Math.max(8, Math.min(y - 24, innerHeight - r.height - 8)) + "px";
  gainInput.focus();
  gainInput.select();
}
function closeGainEdit() {
  if (gainEdit.hidden) return;
  gainEdit.hidden = true;
  const back = editReturn;
  editCh = editReturn = null;
  if (back && document.activeElement === document.body) back.focus({ preventScroll: true });
}
// Accepts "-10", "-10db", "+3 dB", "−4,5", "0", "-inf".
function parseDb(text) {
  const t = text.trim().toLowerCase().replace(/[−–—]/g, "-").replace(",", ".").replace(/\s+/g, "").replace(/db$/, "");
  if (/^-?(inf|∞)/.test(t)) return MIN_DB;
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(t)) return null;
  return parseFloat(t);
}
gainEdit.addEventListener("submit", (e) => {
  e.preventDefault();
  const v = parseDb(gainInput.value);
  if (v === null) {
    gainEdit.classList.add("invalid");
    gainHint.textContent = "Type a number, like -10";
    gainInput.select();
    return;
  }
  const ch = editCh, back = editReturn;
  glideGain(ch, v);
  if (v < MIN_DB || v > MAX_DB) toast(`${displayName(ch)} set to ${fmtDb(ch.gain)} dB, the closest Voicemeeter allows`);
  closeGainEdit();
  if (back) back.focus({ preventScroll: true });
});
gainInput.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); const back = editReturn; closeGainEdit(); if (back) back.focus({ preventScroll: true }); }
});
gainInput.addEventListener("input", () => { gainEdit.classList.remove("invalid"); gainHint.textContent = HINT; });
gainInput.addEventListener("blur", () => setTimeout(closeGainEdit, 0));
// Keep the browser's own right-click menu (Reload, Inspect…) out of the app, except in text fields.
document.addEventListener("contextmenu", (e) => {
  if (!e.target.closest("input, textarea")) e.preventDefault();
});

/* ---------- settings sliders (used while the later parts load) ---------- */
const fmtMs = (ms) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms % 1000 ? 1 : 0)} s`);
const fmtDbShort = (v) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + " dB";
// A settings slider: amber fill up to the knob, value on the right.
function bindRange(id, get, set, format) {
  const input = $("#" + id), out = $(`output[for="${id}"]`);
  const paint = () => {
    const v = +input.value, min = +input.min, max = +input.max;
    out.textContent = format(v);
    if (input.classList.contains("level-range")) return; // painted by the live level instead
    const p = ((v - min) / (max - min)) * 100;
    input.style.setProperty("--track-bg", `linear-gradient(to right, var(--amber) ${p}%, var(--rail) ${p}%)`);
  };
  input.addEventListener("input", () => { set(+input.value); paint(); saveSettings(); });
  input._sync = () => { input.value = get(); paint(); };
  return input;
}
