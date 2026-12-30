/* Sleekmeeter mixer UI, part 4 of 20: The header (pin, mini mode, more menu) and the settings dialog.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- header: pin, mini mode, more menu ---------- */
const pinBtn = $("#pinBtn"), miniBtn = $("#miniBtn");
pinBtn.addEventListener("click", () => {
  settings.alwaysOnTop = !settings.alwaysOnTop;
  pinBtn.setAttribute("aria-pressed", String(settings.alwaysOnTop));
  paintHeaderButtons();
  toast(settings.alwaysOnTop ? "Sleekmeeter stays on top" : "Sleekmeeter no longer stays on top");
  saveSettings();
});
/* ---------- the padlock and a window that stays put ---------- */
const lockBtn = $("#lockBtn");
const LOCK_HOLD_MS = 700;
function applyWindowLocks() {
  if (SIDE) return;
  const on = !!settings.uiLocked;
  document.body.classList.toggle("ui-locked", on);
  document.body.classList.toggle("win-fixed", !!settings.windowFixed);
  lockBtn.setAttribute("aria-pressed", String(on));
  lockBtn.ariaLabel = on ? "Unlock the mixer" : "Lock the mixer";
  lockBtn.title = on ? "The mixer is locked. Hold this for a second to unlock it" : "Lock the mixer: ignores clicks, so you can't change anything by accident";
  $('#moreMenu [data-action="fixwindow"]').setAttribute("aria-checked", String(!!settings.windowFixed));
}
function setWindowFixed(on) {
  settings.windowFixed = on;
  applyWindowLocks(); syncChecks(); saveSettings();
  toast(on ? "The window stays where it is now" : "The window can be moved again");
}
function setUiLock(on) {
  if (on) {
    setMenu(false); setStreamMenu(false); closeGainEdit();
    if (drawerCh) closeDrawer();
  }
  settings.uiLocked = on;
  applyWindowLocks(); saveSettings(); paintHeaderButtons();
  toast(on ? "Mixer locked. Stream Deck, shortcuts and the phone page still work. Hold the padlock to unlock it." : "Mixer unlocked");
}
// Locked: nothing you click, scroll or type in the mixer does anything. Only real input is stopped
// (isTrusted), so what a shortcut, a Stream Deck key or the phone starts still runs, and so does a
// window that such a key opened. On window and capturing, so it comes before every other listener.
if (!SIDE) for (const type of ["pointerdown", "mousedown", "touchstart", "click", "dblclick", "auxclick", "contextmenu", "wheel", "keydown", "dragstart", "dragover", "drop"]) {
  window.addEventListener(type, (e) => {
    if (!settings.uiLocked || !e.isTrusted || document.querySelector("dialog:modal")) return;
    // The padlock itself works, but it keeps the focus after a click: Ctrl+K there is still the mixer's.
    if (e.composedPath().includes(lockBtn) && (type !== "keydown" || ["Enter", " "].includes(e.key))) return;
    e.stopImmediatePropagation();
    // Tab still reaches the padlock, and the wheel still scrolls a mixer that's wider than its window.
    if (type !== "wheel" && !(type === "keydown" && e.key === "Tab")) e.preventDefault();
  }, { capture: true, passive: false });
}
// One click locks. Unlocking takes a hold, so a stray click can't do it; from the keyboard, Enter is enough.
let lockHold = 0, lockHeld = false;
const endLockHold = () => { clearTimeout(lockHold); lockHold = 0; lockBtn.classList.remove("holding"); };
lockBtn.addEventListener("pointerdown", (e) => {
  lockHeld = false;
  if (e.button !== 0 || !settings.uiLocked) return;
  endLockHold();
  lockBtn.classList.add("holding");
  lockHold = setTimeout(() => { endLockHold(); lockHeld = true; setUiLock(false); }, LOCK_HOLD_MS);
});
for (const type of ["pointerup", "pointerleave", "pointercancel"]) lockBtn.addEventListener(type, endLockHold);
lockBtn.addEventListener("click", (e) => {
  if (lockHeld) { lockHeld = false; return; } // the end of the hold that unlocked it
  if (!settings.uiLocked) setUiLock(true);
  else if (e.detail === 0) setUiLock(false);
  else toast("Hold the padlock for a second to unlock the mixer");
});
function setMini(on, save) {
  settings.mini = on;
  document.body.classList.toggle("is-mini", on);
  $("#desk").hidden = on;
  $("#miniView").hidden = !on;
  wakeMeters();
  miniBtn.setAttribute("aria-pressed", String(on));
  miniBtn.title = miniBtn.ariaLabel = on ? "Full mixer" : "Mini mode";
  if (on && drawerCh) closeDrawer();
  syncMiniWindow(on);
  if (save) saveSettings();
}
miniBtn.addEventListener("click", () => setMini(!settings.mini, true));

const moreBtn = $("#moreBtn"), moreMenu = $("#moreMenu");
const menuItems = () => [...moreMenu.querySelectorAll("button")].filter((b) => !b.hidden && !b.disabled);
const setMenu = (open, last = false) => {
  moreMenu.hidden = !open;
  moreBtn.setAttribute("aria-expanded", String(open));
  if (open) {
    // One output has nothing to line up with, or balance against.
    for (const a of ["delay", "outbalance"]) $(`#moreMenu [data-action="${a}"]`).hidden = !connected || layout.edition < 2;
    const items = menuItems();
    (last ? items[items.length - 1] : items[0])?.focus();
  }
};
moreBtn.addEventListener("click", () => { if (moreMenu.hidden) paintHeaderButtons(); setMenu(moreMenu.hidden); });
moreBtn.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setMenu(true, e.key === "ArrowUp"); }
});
document.addEventListener("click", (e) => { if (!e.target.closest(".menu-wrap")) setMenu(false); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !moreMenu.hidden) { setMenu(false); moreBtn.focus(); } });
moreMenu.addEventListener("keydown", (e) => {
  if (e.key === "Tab") { setMenu(false); moreBtn.focus(); return; }
  if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
  e.preventDefault();
  const items = menuItems(), at = items.indexOf(document.activeElement);
  const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
    : (at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
  items[next]?.focus();
});
moreMenu.addEventListener("click", (e) => {
  const a = e.target.closest("button")?.dataset.action;
  if (!a) return;
  setMenu(false);
  moreBtn.focus();
  menuAction(a);
});
// The ⋯ menu's actions; Settings → Mixer layout reuses the layout ones.
function menuAction(a) {
  if (a === "quick") openQuickActions();
  if (a === "events") openAudioEvents();
  if (a === "show") engine.showWindow().catch(fail);
  if (a === "restart") engine.setFloat("Command.Restart", 1).then(() => toast("Restarting audio engine")).catch(fail);
  if (a === "options") openOptions();
  if (a === "windevs") openWinDevs();
  if (a === "setup") openSetup();
  if (a === "eq") openEq();
  if (a === "mixhistory") openMixHistory();
  if (a === "mixcoach") openMixCoach();
  if (a === "views") openViews();
  if (a === "map") openSignalMap();
  if (a === "recap") openRecap();
  if (a === "voice") openVoice();
  if (a === "balance") openBalance();
  if (a === "outbalance") openOutBal();
  if (a === "hear") openHear();
  if (a === "sleep") openSleep();
  if (a === "delay") openDelay();
  if (a === "chain") openChain();
  if (a === "coach") openCoach();
  if (a === "crackle") openCrackle();
  if (a === "drivers") openDrivers();
  if (a === "history") openHistory();
  if (a === "subs") {
    // One click: if any device line is showing, hide them all; otherwise show them all.
    const chs = chans;
    const hide = chs.some((c) => !look(c).hideSub);
    settings.appearance = settings.appearance || {};
    for (const c of chs) settings.appearance[c.key] = Object.assign({}, settings.appearance[c.key], { hideSub: hide });
    saveSettings(); chs.forEach(paintLook); applyVisibility();
    toast(hide ? "Device names hidden" : "Device names shown");
  }
  if (a === "simple") setSimple(!settings.simpleMode);
  if (a === "resetorder") { settings.order = {}; applyOrder(); saveSettings(); toast("Channels are back in Voicemeeter's order"); }
  if (a === "fixwindow") setWindowFixed(!settings.windowFixed);
  if (a === "unsolo") chans.forEach((ch) => { if (ch.kind === "strip" && ch.data && ch.data.solo) sendFloat(`${ch.prefix}.Solo`, 0); });
}
$("#setFocused").addEventListener("change", (e) => setSimple(e.target.checked));
// Shown only while an input is soloed, since Solo silences everything else.
const clearSolosBtn = $("#clearSolosBtn");
clearSolosBtn.addEventListener("click", () => menuAction("unsolo"));
function paintSoloClear() {
  const any = chans.some((c) => c.kind === "strip" && c.data && c.data.solo);
  if (clearSolosBtn.hidden === any) clearSolosBtn.hidden = !any;
}
$("#layoutSubs").addEventListener("click", () => menuAction("subs"));
$("#layoutResetOrder").addEventListener("click", () => menuAction("resetorder"));

/* ---------- settings dialog ---------- */
const streamBtn = $("#streamBtn"), streamMenu = $("#streamMenu"), streamWrap = $("#streamWrap");
let obsRecording = false;
const mixerRecording = () => $("#recBtn").dataset.state === "recording" && !$("#recBtn").hidden;
const streamTools = [
  ["goLiveBtn", "Go-live check"], ["obsBtn", "OBS controls"], ["brbBtn", "Be right back"], ["recBtn", "Recorder"], ["soundsBtn", "Soundboard"],
  ["musicBtn", "Music off stream"], ["replayBtn", "Save a replay"],
].map(([id, title]) => {
  const original = $(`#${id}`);
  const row = Object.assign(document.createElement("div"), { className: "stream-item" });
  const action = Object.assign(document.createElement("button"), { type: "button", textContent: title });
  const label = document.createElement("label"), pin = Object.assign(document.createElement("input"), { type: "checkbox" });
  pin.setAttribute("aria-label", `Pin ${title} to the toolbar`);
  label.append(pin, "Pin");
  row.append(action, label);
  streamMenu.append(row);
  action.addEventListener("click", () => { setStreamMenu(false, true); original.click(); });
  pin.addEventListener("change", () => {
    const pins = new Set(Array.isArray(settings.streamPins) ? settings.streamPins : []);
    if (pin.checked) pins.add(id); else pins.delete(id);
    settings.streamPins = [...pins];
    saveSettings();
    paintStreamToolbar();
  });
  return { id, title, original, row, action, pin };
});
{
  const row = Object.assign(document.createElement("div"), { className: "stream-item" });
  const open = Object.assign(document.createElement("button"), { type: "button", textContent: "After-stream reports…" });
  open.addEventListener("click", () => { setStreamMenu(false, true); openReports(); });
  row.append(open);
  streamMenu.append(row);
}
function paintStreamToolbar() {
  const pins = Array.isArray(settings.streamPins) ? settings.streamPins : [];
  const recording = mixerRecording();
  const away = $("#brbBtn").getAttribute("aria-pressed") === "true";
  for (const { id, title, original, row, action, pin } of streamTools) {
    const pinned = pins.includes(id);
    original.toggleAttribute("data-unpinned", !pinned);
    row.hidden = original.hidden;
    action.disabled = original.disabled;
    pin.checked = pinned;
    const text = id === "brbBtn" && away ? "Back live" : id === "recBtn" && recording ? "Recorder · recording" : title;
    if (action.textContent !== text) action.textContent = text;
  }
  const badge = $("#recordingBadge");
  badge.hidden = !obsRecording && (!recording || (pins.includes("recBtn") && settings.streamerMode !== false));
  // Only the text: at narrow widths the badge folds to its dot, and the label still names it.
  const recText = obsRecording ? "OBS Rec" : "Recording";
  badge.querySelector(".badge-text").textContent = recText;
  badge.setAttribute("aria-label", recText);
  badge.title = recording ? "Open Recorder" : "Open OBS Studio settings";
  $("#awayBadge").hidden = !away || (pins.includes("brbBtn") && settings.streamerMode !== false);
}
function setStreamMenu(open, focus = false) {
  if (open) paintStreamToolbar();
  streamMenu.hidden = !open;
  streamBtn.setAttribute("aria-expanded", String(open));
  if (focus) (open ? streamMenu.querySelector(".stream-item:not([hidden]) > button:not(:disabled)") || streamBtn : streamBtn).focus();
}
streamBtn.addEventListener("click", () => setStreamMenu(streamMenu.hidden, streamMenu.hidden));
streamWrap.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || streamMenu.hidden) return;
  e.preventDefault();
  e.stopPropagation();
  setStreamMenu(false, true);
});
streamWrap.addEventListener("focusout", (e) => {
  if (e.relatedTarget && !streamWrap.contains(e.relatedTarget)) setStreamMenu(false);
});
document.addEventListener("click", (e) => { if (!streamWrap.contains(e.target)) setStreamMenu(false); });
$("#liveTag").addEventListener("click", () => $("#goLiveBtn").click());
$("#recordingBadge").addEventListener("click", () => {
  if (mixerRecording()) $("#recBtn").click();
  else {
    openSettings("connections");
    const fold = $("#obsFold");
    fold.open = true;
    $("summary", fold).focus();
    fold.scrollIntoView({ block: "nearest" });
  }
});
$("#awayBadge").addEventListener("click", () => $("#brbBtn").click());
paintStreamToolbar();

const settingsDlg = $("#settingsDlg");
function faderGroups() {
  return Array.isArray(settings.faderGroups) ? settings.faderGroups : (settings.faderGroups = []);
}
function renderFaderGroups() {
  const root = $("#faderGroupList");
  root.replaceChildren();
  for (const group of faderGroups()) {
    const field = document.createElement("fieldset");
    field.className = "inspect-panel";
    field.append(Object.assign(document.createElement("legend"), { textContent: group.name }));
    const members = Array.isArray(group.members) ? group.members : (group.members = []);
    for (const ch of chans) {
      const label = document.createElement("label");
      label.className = "check";
      const box = Object.assign(document.createElement("input"), { type: "checkbox", checked: members.includes(ch.prefix) });
      box.disabled = faderGroups().some((g) => g !== group && g.members?.includes(ch.prefix));
      box.addEventListener("change", () => {
        group.members = box.checked ? [...members, ch.prefix] : members.filter((p) => p !== ch.prefix);
        saveSettings();
        renderFaderGroups();
        [...root.querySelectorAll("fieldset")][faderGroups().indexOf(group)]?.querySelectorAll("input")[chans.indexOf(ch)]?.focus();
      });
      label.append(box, document.createTextNode(displayName(ch)));
      field.append(label);
    }
    const remove = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: "Remove group" });
    remove.addEventListener("click", () => {
      settings.faderGroups = faderGroups().filter((g) => g !== group);
      saveSettings();
      renderFaderGroups();
      $("#faderGroupName").focus();
    });
    field.append(remove);
    root.append(field);
  }
}
$("#faderGroupAdd").addEventListener("click", () => {
  const input = $("#faderGroupName");
  const name = input.value.trim();
  if (!name || faderGroups().some((g) => g.name.toLowerCase() === name.toLowerCase())) return;
  faderGroups().push({ name, members: [] });
  input.value = "";
  saveSettings();
  renderFaderGroups();
});
// Overlay screen and tray panel choices (selects, not checkboxes).
async function syncDisplayOptions() {
  const screen = $("#setOverlayScreen");
  const list = await engine.screens().catch(() => []);
  screen.innerHTML = "";
  const add = (value, label) => screen.appendChild(Object.assign(document.createElement("option"), { value, textContent: label }));
  add("", "The screen the mixer is on");
  add("primary", "The main screen");
  for (const m of list) add(m.name, m.label);
  if (settings.overlayScreen && ![...screen.options].some((o) => o.value === settings.overlayScreen)) add(settings.overlayScreen, "A screen that isn't connected");
  screen.value = settings.overlayScreen || "";
  $("#setPanelLayout").value = settings.panelLayout === "columns" ? "columns" : "rows";
  $("#setPanelScale").value = String(settings.panelScale || 100);
  $("#uiScale").value = String(settings.uiScale || 100);
  $("#setVmCrash").value = ["ask", "off"].includes(settings.vmCrash) ? settings.vmCrash : "restart";
  $("#setPanelOpacity").value = String(settings.panelOpacity || 100);
}
$("#setOverlayScreen").addEventListener("change", (e) => { settings.overlayScreen = e.target.value; saveSettings(); });
$("#setBalanceButton").addEventListener("change", (e) => { settings.balanceButton = e.target.value; saveSettings(); paintBalanceButton(); });
$("#setPanelLayout").addEventListener("change", (e) => { settings.panelLayout = e.target.value; paintPanelSetup(); saveSettings(); });
$("#uiScale").addEventListener("change", (e) => setUiScale(+e.target.value));
$("#setVmCrash").addEventListener("change", (e) => { settings.vmCrash = e.target.value; saveSettings(); });
$("#setPanelScale").addEventListener("change", (e) => { settings.panelScale = +e.target.value; paintPanelSetup(); saveSettings(); });
$("#setPanelOpacity").addEventListener("change", (e) => { settings.panelOpacity = +e.target.value; paintPanelSetup(); saveSettings(); });

let panelChecklistKey = "", panelPreviewKey = "";
function paintPanelSetup() {
  if (!settingsShowing("setPanelLayout")) return;
  const order = ["strip", "bus"].map(kind =>
    orderList(kind).map(i => chans.find(ch => ch.kind === kind && ch.i === i)).filter(Boolean));
  const checklistKey = JSON.stringify(order.map(group => group.map(ch => [ch.key, displayName(ch), look(ch).hidden])));
  const choices = $("#panelChannelChoices");
  if (checklistKey !== panelChecklistKey) {
    panelChecklistKey = checklistKey;
    choices.replaceChildren(...order.map((group, i) => {
      const list = document.createElement("div");
      list.append(Object.assign(document.createElement("strong"), { textContent: i === 0 ? "Inputs" : "Outputs" }));
      for (const ch of group) {
        const label = document.createElement("label");
        const box = Object.assign(document.createElement("input"), { type: "checkbox", value: ch.key });
        box.disabled = look(ch).hidden;
        if (box.disabled) label.title = "Hidden in the mixer";
        label.append(box, document.createTextNode(displayName(ch)));
        list.append(label);
      }
      return list;
    }));
  }
  for (const box of choices.querySelectorAll("input")) {
    const ch = chans.find(c => c.key === box.value);
    box.checked = !box.disabled && look(ch).panel;
  }
  const visible = order.flat().filter(ch => !look(ch).hidden && look(ch).panel);
  const preview = $("#panelPreview");
  const key = JSON.stringify([settings.panelLayout, settings.panelScale, settings.panelOpacity, settings.panelIcons,
    settings.panelMeters, settings.panelMute, visible.map(ch => [ch.key, displayName(ch), look(ch).icon, look(ch).color])]);
  if (key === panelPreviewKey) return;
  panelPreviewKey = key;
  preview.classList.toggle("columns", settings.panelLayout === "columns");
  preview.style.zoom = String((+settings.panelScale || 100) / 100);
  preview.style.opacity = String((+settings.panelOpacity || 100) / 100);
  $("#panelPreviewEmpty").hidden = !!visible.length;
  preview.replaceChildren(...visible.map(ch => {
    const row = Object.assign(document.createElement("div"), { className: "panel-preview-channel", title: displayName(ch) });
    const style = look(ch);
    row.dataset.color = style.color;
    if (settings.panelIcons !== false) {
      const icon = document.createElement("span");
      icon.innerHTML = svg(style.icon, 14);
      icon.setAttribute("aria-hidden", "true");
      row.append(icon);
    }
    row.append(Object.assign(document.createElement("span"), { className: "panel-preview-name", textContent: displayName(ch) }));
    const fader = Object.assign(document.createElement("span"), { className: "panel-preview-fader" });
    fader.classList.toggle("with-meter", settings.panelMeters !== false);
    fader.setAttribute("aria-hidden", "true");
    row.append(fader);
    if (settings.panelMute !== false) row.append(Object.assign(document.createElement("span"), { className: "panel-preview-mute", textContent: "Mute" }));
    return row;
  }));
}
$("#panelChannelChoices").addEventListener("change", (e) => {
  const ch = chans.find(c => c.key === e.target.value);
  if (ch) setLook(ch, { panel: e.target.checked });
});
const CHECKS = {
  setStartWithWindows: "startWithWindows", setStartInTray: "startInTray",
  setLaunchVoicemeeter: "launchVoicemeeter", setHideVoicemeeter: "hideVoicemeeter", setLockVoicemeeter: "lockVoicemeeter", setVmButton: "vmButton", setOsdOn: "osdOn", setOverlay: "overlay",
  setCheckUpdates: "checkUpdates", setBetaUpdates: "betaUpdates", setAutoRestart: "autoRestart", setBtWarn: "btWarn", setBatteryWarn: "batteryWarn", setBtd700: "btd700Gaming", setBtd700Battery: "btd700Battery", setMicGone: "micGone", streamReport: "streamReport", setKeepWindowsOutput: "keepWindowsOutput", setUsagePing: "usagePing", setPanelDocked: "panelDocked", setPanelIcons: "panelIcons", setPanelMeters: "panelMeters", setPanelMute: "panelMute", setExtraBuses: "showExtraBuses",
  setHideSoloMono: "hideSoloMono", setHideFxTags: "hideFxTags", setStreamerMode: "streamerMode", setLockArrangement: "lockArrangement", setWindowFixed: "windowFixed",
  setWhySilent: "whySilent", setAskNewApps: "askNewApps", setRouteNames: "routeNames", setSurroundMeters: "surroundMeters",
  setPanelRestore: "panelRestore", setPanelDiscord: "panelDiscord", setPanelMicFx: "panelMicFx",
  setOsdDiscord: "osdDiscord", setOsdAppIcons: "osdAppIcons", setPanelAppIcons: "panelAppIcons",
};
for (const [id, key] of Object.entries(CHECKS)) {
  $("#" + id).addEventListener("change", (e) => {
    settings[key] = e.target.checked;
    syncChecks();
    paintPanelSetup();
    saveSettings();
    if (key === "showExtraBuses") applyExtraBuses();
    if (key === "hideSoloMono") applySoloMono();
    if (key === "whySilent" || key === "hideSoloMono") paintChannelHelp();
    if (key === "askNewApps") { if (settings.askNewApps) checkNewApps(); else closeNewApp(); }
    if (key === "routeNames") applyRouteNames();
    if (key === "surroundMeters") applySurroundMeters();
    if (key === "streamerMode") applyStreamer();
    if (key === "lockArrangement") applyArrangementLock();
    if (key === "windowFixed") applyWindowLocks();
    if (key === "checkUpdates") { if (e.target.checked) checkForUpdate(); else $("#updateWrap").hidden = true; }
    if (key === "betaUpdates") { $("#updateWrap").hidden = true; checkForUpdate(); }
  });
}
function syncChecks() {
  for (const [id, key] of Object.entries(CHECKS)) $("#" + id).checked = key === "osdOn" || key === "osdAppIcons" || key === "panelAppIcons" || key === "vmButton" || key === "micGone" || key === "streamReport" || key === "whySilent" || key === "askNewApps" ? settings[key] !== false : !!settings[key];
  syncHeaderButtons();
  const tray = $("#setStartInTray");
  tray.disabled = !settings.startWithWindows;
  tray.closest(".check").classList.toggle("disabled", tray.disabled);
  // With the overlay off, where it shows and whether levels show don't apply.
  const osdOff = settings.osdOn === false;
  $("#setOverlayScreen").disabled = osdOff;
  $("#setOverlay").disabled = osdOff;
  $("#setOverlay").closest(".check").classList.toggle("disabled", osdOff);
  $("#setOsdDiscord").disabled = osdOff;
  $("#setOsdDiscord").closest(".check").classList.toggle("disabled", osdOff);
  // Only Potato has the extra hardware buses (A4, A5) to show.
  $("#extraBusesRow").hidden = !hasExtraBuses();
  $("#setFocused").checked = !!settings.simpleMode;
  $("#setBalanceButton").value = ["setup", "never"].includes(settings.balanceButton) ? settings.balanceButton : "always";
}
const hasExtraBuses = () => !!layout && layout.buses.some((b) => b.extra);
// A4 and A5 stay out of the way unless you turn them on (or a strip already sends there).
function applyExtraBuses() {
  document.body.classList.toggle("show-extra-buses", !!settings.showExtraBuses);
}
// Streamer mode off hides Be right back, Rec and Sounds from the header.
function applyStreamer() {
  document.body.classList.toggle("no-streamer", settings.streamerMode === false);
  if (settings.streamerMode === false) setStreamMenu(false);
  paintStreamToolbar();
}
function applyArrangementLock() {
  document.body.classList.toggle("arrangement-locked", !!settings.lockArrangement);
  for (const ch of chans) for (const n of ch.names) n.title = channelNameHint(displayName(ch));
}
function channelNameHint(name) {
  return `${name}\nClick: show or hide the device name. Double-click: rename. ${settings.lockArrangement ? "Channel arrangement is locked" : "Drag the top of the channel to move it"}`;
}
// Output names on the routing buttons ("Headphones" instead of "A1"), for people new to Voicemeeter.
// A name that starts the same as another output's keeps its full name; long ones end in "…".
let routeNamesKey = "", routeNamesQueued = false;
function queueRouteNames() {
  if (routeNamesQueued) return;
  routeNamesQueued = true;
  // A timer rather than an animation frame, so it still runs while the window is in the background.
  setTimeout(() => { routeNamesQueued = false; applyRouteNames(); }, 0);
}
function routeName(param) {
  const j = layout.buses.findIndex((b) => b.param === param);
  const bus = chans.find((c) => c.kind === "bus" && c.i === j);
  return bus ? displayName(bus) : param;
}
function applyRouteNames() {
  if (!layout) return;
  const on = !!settings.routeNames;
  const full = layout.buses.map((b) => routeName(b.param));
  const key = on + "|" + full.join("|");
  if (key === routeNamesKey) return;
  routeNamesKey = key;
  document.body.classList.toggle("route-names", on);
  const words = full.map((n) => n.split(/\s+/));
  const short = full.map((n, k) => {
    const id = layout.buses[k].id;
    if (n.endsWith(id)) return id; // an output nobody named ("Output A3")
    const [head, ...rest] = words[k];
    const clash = words.filter((w) => w[0].toLowerCase() === head.toLowerCase()).length > 1;
    // "Stream mic" and "Stream mix" keep their whole names, so they can be told apart.
    return !clash || !rest.length ? head : n;
  });
  for (const ch of chans) {
    if (ch.kind !== "strip") continue;
    for (const t of ch.toggles) {
      const k = layout.buses.findIndex((b) => b.param === t.param);
      if (k < 0) continue;
      t.btn.textContent = on ? short[k] : t.param;
      t.btn.title = `Send to ${t.param} · ${full[k]}`;
    }
  }
}
function applySoloMono() {
  document.body.classList.toggle("hide-solo-mono", !!settings.hideSoloMono);
  document.body.classList.toggle("focused-mixer", !!settings.simpleMode);
  $('#moreMenu [data-action="simple"]').setAttribute("aria-checked", String(!!settings.simpleMode));
  if (drawerCh) buildDrawerBody();
}
// Simple mode hides Solo, Mono and EQ, every device line and the A4/A5 buttons in one go;
// turning it off puts back what you had before.
function setSimple(on) {
  settings.appearance = settings.appearance || {};
  const setSubs = (hidden) => {
    for (const c of chans) settings.appearance[c.key] = Object.assign({}, settings.appearance[c.key], { hideSub: hidden(c) });
  };
  if (on) {
    settings.simplePrev = {
      hideSoloMono: !!settings.hideSoloMono, showExtraBuses: !!settings.showExtraBuses,
      hideSub: chans.filter((c) => look(c).hideSub).map((c) => c.key),
    };
    settings.hideSoloMono = true; settings.showExtraBuses = false;
    setSubs(() => true);
  } else {
    const p = Object.assign({ hideSoloMono: false, showExtraBuses: false, hideSub: [] }, settings.simplePrev);
    settings.hideSoloMono = p.hideSoloMono; settings.showExtraBuses = p.showExtraBuses;
    setSubs((c) => p.hideSub.includes(c.key));
    delete settings.simplePrev;
  }
  settings.simpleMode = on;
  saveSettings(); chans.forEach(paintLook); applyExtraBuses(); applySoloMono(); applyVisibility();
  syncChecks();
  toast(on ? "Focused mixer on" : "Full mixer restored");
}
const settingsCategories = [
  ["appearance", "Appearance & layout", "Themes, animation, mixer layout, the tray panel and the volume overlay."],
  ["mixer", "Mixing", "Linked faders, smooth fades and talk-over ducking."],
  ["devices", "Audio devices", "Devices coming back, waking from sleep, Windows sound, output profiles and fallbacks."],
  ["microphone", "Microphone", "Your mic, the muted-mic warning, levels, noise clean-up and VST3 processing."],
  ["streaming", "Streaming", "Be right back, going live, stream loudness and instant replay."],
  ["connections", "Connected apps", "OBS Studio, Twitch and YouTube chat, Discord, webhooks and MQTT."],
  ["controls", "Controls & remote", "Shortcuts, MIDI controllers, Stream Deck and Sleekmeeter Remote."],
  ["system", "System & backup", "Startup, language, privacy, updates, backups, performance and diagnostics."],
  ["tools", "Tools", "Every tool in Sleekmeeter, one click away. They're also in the ⋯ menu and Quick Actions (Ctrl+K)."],
];
const settingsSearch = $("#settingsSearch"), settingsContent = $("#settingsContent");
const settingsCards = [...settingsContent.querySelectorAll("[data-settings-category]")].map((el) => ({
  el, detail: el.querySelector(":scope > details"),
  name: el.querySelector("h3")?.textContent,
  text: `${el.dataset.settingsKeywords || ""} ${el.textContent}`.toLowerCase().replace(/\s+/g, " "),
}));
const settingsOpenFolds = new Map();
let settingsCategory = "appearance";
function renderSettingsCategory() {
  const query = settingsSearch.value.trim().toLowerCase();
  const words = query.split(/\s+/);
  const [, label, description] = settingsCategories.find(([id]) => id === settingsCategory);
  let matches = 0;
  for (const { el, text, detail } of settingsCards) {
    const category = settingsCategories.find(([id]) => id === el.dataset.settingsCategory);
    const show = query ? words.every((word) => (text + " " + category[1].toLowerCase()).includes(word)) : category[0] === settingsCategory;
    el.classList.toggle("settings-filtered", !show);
    if (show && !el.hidden) matches++;
    if (detail && query && show && !settingsOpenFolds.has(detail)) {
      settingsOpenFolds.set(detail, detail.open);
      detail.open = true;
    } else if (detail && (!query || !show) && settingsOpenFolds.has(detail)) {
      detail.open = settingsOpenFolds.get(detail);
      settingsOpenFolds.delete(detail);
    }
  }
  $("#settingsCategory").textContent = query ? "Search results" : label;
  $("#settingsDescription").textContent = query ? (matches ? (matches === 1 ? "1 matching section" : `${matches} matching sections`) : "No matching settings. Try a shorter search.") : description;
  $("#settingsClear").hidden = !settingsSearch.value;
  $("#settingsNav").querySelectorAll("button").forEach((b) => {
    if (!query && b.dataset.category === settingsCategory) b.setAttribute("aria-current", "true");
    else b.removeAttribute("aria-current");
  });
  settingsContent.scrollTop = 0;
  paintPanelSetup();
  if (!settingsShowing("micFxFold")) stopListening();
}
function settingsShowing(id) { return settingsDlg.open && !$(`#${id}`).closest("section")?.classList.contains("settings-filtered"); }
function selectSettingsCategory(id) {
  settingsCategory = id;
  settingsSearch.value = "";
  renderSettingsCategory();
}
for (const [id, name] of settingsCategories) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "btn", textContent: name });
  b.dataset.category = id;
  b.addEventListener("click", () => selectSettingsCategory(id));
  $("#settingsNav").append(b);
}
settingsSearch.addEventListener("input", renderSettingsCategory);
$("#settingsClear").addEventListener("click", () => { settingsSearch.value = ""; renderSettingsCategory(); settingsSearch.focus(); });
// Repaints what Settings shows, keeping the page, search and scroll position.
function refreshSettings() {
  renderFaderGroups();
  paintSettingsTools();
  syncChecks();
  renderThemes();
  renderAbout();
  syncFadeDuck();
  syncBrb();
  syncObs();
  syncClip();
  syncMicFx();
  syncTwitch();
  syncLive();
  syncReplay();
  syncRemote();
  renderHotkeys();
  renderMacros();
  refreshStreamDeck();
  syncDisplayOptions();
  renderBackups();
}
function openSettings(category = settingsCategory) {
  refreshSettings();
  selectSettingsCategory(category);
  if (!settingsDlg.open) settingsDlg.showModal();
  paintPanelSetup();
  syncMidi();
  syncExtras();
}
// A tool opened from Settings sits on top of it; when the tool closes, Settings shows what it changed.
document.addEventListener("close", (e) => {
  if (e.target instanceof HTMLDialogElement && e.target !== settingsDlg && settingsDlg.open) { refreshSettings(); paintPanelSetup(); syncMidi(); syncExtras(); }
}, true);
$("#settingsBtn").addEventListener("click", () => openSettings());
settingsDlg.addEventListener("click", (e) => { if (e.target === settingsDlg) settingsDlg.close(); });
// Quick Actions: the output mix straight in its Personal / Stream view.
async function openPairMix() {
  if (!connected || layout.edition !== 3) { toast("Personal / Stream mix requires Voicemeeter Potato"); return; }
  if (!await setMixPreference("mixViewMode", "pair")) return;
  mixViewBtn.click();
}

const H = () => (settings.hold = Object.assign({}, DEFAULT_SETTINGS.hold, settings.hold));
// One app's volume in Windows (appctl.rs): "spotify.exe", "spotify.exe:10", or the app in front.
const APP_ACTIONS = [["appvolup", "App volume: turn up"], ["appvoldown", "App volume: turn down"], ["appvol", "App volume: set"],
  ["appmute", "App volume: mute or unmute"], ["appmuteon", "App volume: mute"], ["appmuteoff", "App volume: unmute"]];
// "appfader" is only for MIDI knobs and faders (05-controls-scenes.js).
const APP_KINDS_OF_ACTION = new Set([...APP_ACTIONS.map(([v]) => v), "appfader"]);
const FRONT_APP = "@front";
const ACTIONS = [["mute", "Mute or unmute"], ["ptt", "Push to talk (hold)"], ["ptm", "Push to mute (hold)"], ["gamemixer", "In-game mixer (hold)"],
  ["muteon", "Mute"], ["muteoff", "Unmute"], ["solo", "Solo on or off"],
  ["volup", "Turn up"], ["voldown", "Turn down"], ["level", "Set the level"], ...APP_ACTIONS,
  ["routeon", "Send to an output"], ["routeoff", "Stop sending to an output"], ["macro", "Run a macro"], ["cue", "Show: go to a cue"],
  ["output", "Switch to an output profile"], ["outputnext", "Next output profile"],
  ["window", "Show or hide Sleekmeeter"], ["duck", "Talk-over ducking on or off"], ["record", "Start or stop recording"],
  ["brb", "Be right back on or off"], ["brbon", "Start Be right back"], ["brboff", "End Be right back"],
  ["scene", "Load a scene"], ["morph", "Scene morph: glide"], ["view", "Show a mixer view"], ["sound", "Play a sound"], ["soundstopone", "Stop one sound"], ["soundstop", "Stop all sounds"],
  ["obsscene", "OBS: switch scene"], ["obsstream", "OBS: streaming"], ["obsrecord", "OBS: recording"], ["obsreplay", "OBS: replay buffer"],
  ["replay", "Save an instant replay"], ["musicguard", "Music off stream on or off"], ["livemix", "Live balance on or off"],
  ["micfx", "Mic clean-up on or off"], ["micengine", "Noise removal: NVIDIA or CPU"], ["volumelimit", "Volume limit on or off"],
  ["autoupmix", "Auto upmix on or off"], ["busmode", "Switch an output's bus mode"], ["chatgame", "Game / Chat toward game"],
  ["chatchat", "Game / Chat toward chat"], ["chatcentre", "Game / Chat restore centre"],
  ["outbala", "Output balance toward the left output"], ["outbalb", "Output balance toward the right output"], ["outbalcentre", "Output balance restore centre"],
  ["eq", "Equalizer on or off"], ["eqpreset", "Load an EQ preset"], ["eqab", "Switch between EQ A and B"], ["voicefx", "Voice effect on or off"],
  ["macrobutton", "Press a Macro Button"],
  ["mediatoggle", "Music: play or pause"], ["mediaplay", "Music: play"], ["mediapause", "Music: pause"], ["medianext", "Music: next track"], ["mediaprev", "Music: previous track"],
  ["sleeptimer", "Sleep timer on or off"],
  ["discordmute", "Discord mute on or off"], ["discorddeaf", "Discord deafen on or off"], ["vban", "Send a VBAN command"]];
// Mic clean-up targets: every mic, or one hardware input. [label, target] pairs.
const micTargets = () => {
  const hw = layout.strips.filter((s) => s.kind === "hw").length;
  return [["Every mic", ""], ...chans.filter((ch) => { const m = /^Strip\[(\d+)\]$/.exec(ch.prefix); return m && +m[1] < hw; }).map((ch) => [displayName(ch), ch.prefix])];
};
// Bus modes and auto upmix: Banana and Potato only (Standard has no bus modes).
const offerAction = (v, now) => v === now || (v === "voicefx" ? layout.edition === 3 : layout.edition >= 2 || !["autoupmix", "busmode", "eq", "eqpreset", "eqab", "outbala", "outbalb", "outbalcentre"].includes(v));
// Actions whose second box holds something other than one channel ("Bus[0]:My EQ", "12:toggle").
const COMBINED = new Set(["morph", "cue", "view", "busmode", "eqpreset", "macrobutton", "routeon", "routeoff", "obsstream", "obsrecord", "obsreplay", "wait", "if", "sleeptimer", ...APP_KINDS_OF_ACTION]);
// Actions that aren't about one channel.
const NO_TARGET = new Set(["morphfader", "window", "gamemixer", "duck", "record", "outputnext", "brb", "brbon", "brboff", "soundstop", "replay", "musicguard", "livemix", "chatgame", "chatchat", "chatcentre", "outbala", "outbalb", "outbalcentre", "discordmute", "discorddeaf", "endif", "mediatoggle", "mediaplay", "mediapause", "medianext", "mediaprev"]);
// Actions whose second box is a list of names, not channels.
const NAMED = { output: "Output profile", scene: "Scene", sound: "Sound", soundstopone: "Sound", vban: "VBAN command", macro: "Macro", obsscene: "OBS scene" };
const NONE_YET = { output: "Save a profile first", scene: "Save a scene first", vban: "Save a VBAN command first", macro: "Make a macro first", obsscene: "Connect OBS first" };
let knownScenes = [], scenesLoaded = false;
// The scenes there are, for every list that offers them. Open lists follow when that changes.
function setKnownScenes(names) {
  const same = scenesLoaded && names.join("|") === knownScenes.join("|");
  knownScenes = names; scenesLoaded = true;
  if (!same && settingsDlg.open) { renderHotkeys(); renderMacros(); renderMidi(); }
}
const refreshScenes = () => { engine.listScenes().then(setKnownScenes).catch(() => {}); };
// What a row is set to but can't be picked any more (deleted, or not in this edition of
// Voicemeeter) stays chosen and says so, instead of quietly becoming the first in the list.
function keepTarget(tgt, h, name, gone = "deleted") {
  if (!h.target || [...tgt.options].some((o) => o.value === h.target)) return;
  tgt.prepend(new Option(gone ? `${name} (${gone})` : name, h.target));
}
const keepChannel = (tgt, h) => keepTarget(tgt, h, h.target, "gone");
const namesFor = (action) => action === "output" ? (settings.outputProfiles || []).map((p) => p.name)
  : action === "macro" ? (settings.macros || []).map((m) => m.name).filter(Boolean)
  : action === "obsscene" ? obsState?.scenes || []
  : action === "scene" ? knownScenes : action === "sound" || action === "soundstopone" ? ((settings.soundboard || {}).sounds || []).map((s) => s.name)
  : action === "vban" ? ((settings.vban || {}).commands || []).map((c) => c.name).filter(Boolean) : [];
// Fill the second box of a shortcut row: channels for most actions, profile names for "output".
function fillTarget(tgt, h) {
  tgt.textContent = "";
  if (NAMED[h.action]) {
    tgt.setAttribute("aria-label", NAMED[h.action]);
    const names = namesFor(h.action);
    if (!names.length && !h.target) { tgt.appendChild(new Option(NONE_YET[h.action] || "Add a sound first", "")); tgt.value = ""; return; }
    for (const n of names) tgt.appendChild(new Option(n, n));
    // OBS is often closed while you set things up, and scenes take a moment to list.
    keepTarget(tgt, h, h.target, h.action === "obsscene" || (h.action === "scene" && !scenesLoaded) ? "" : "deleted");
    h.target ||= names[0];
    tgt.value = h.target;
    return;
  }
  if (h.action === "routeon" || h.action === "routeoff") {
    // "Strip[0].A1": one input's button for one output, grouped by input.
    tgt.setAttribute("aria-label", "Input and output");
    for (const ch of chans.filter((c) => c.kind === "strip")) {
      const group = Object.assign(document.createElement("optgroup"), { label: displayName(ch) });
      for (const b of chans.filter((c) => c.kind === "bus")) group.appendChild(new Option(`${displayName(ch)} → ${b.info.id}`, `${ch.prefix}.${b.info.param}`));
      tgt.appendChild(group);
    }
    keepChannel(tgt, h);
    h.target ||= tgt.options[0]?.value || "";
    tgt.value = h.target;
    return;
  }
  if (h.action === "obsstream" || h.action === "obsrecord" || h.action === "obsreplay") {
    tgt.setAttribute("aria-label", "What to do");
    if (h.action === "obsreplay") tgt.append(new Option("Save a replay", "save"), new Option("Turn it on", "start"), new Option("Turn it off", "stop"));
    else tgt.append(new Option("Start or stop", ""), new Option("Start", "start"), new Option("Stop", "stop"));
    if (![...tgt.options].some((o) => o.value === (h.target || ""))) h.target = tgt.options[0].value;
    tgt.value = h.target || "";
    return;
  }
  if (h.action === "morph") {
    tgt.setAttribute("aria-label", "Where to");
    tgt.append(new Option("To the other scene", "other"), new Option("To the first scene", "0"), new Option("Halfway", "50"), new Option("To the second scene", "100"));
    if (![...tgt.options].some((o) => o.value === h.target)) h.target = "other";
    tgt.value = h.target;
    return;
  }
  if (h.action === "cue") {
    tgt.setAttribute("aria-label", "Cue");
    tgt.append(new Option("The next cue", "next"), new Option("The one before", "prev"), new Option("End the show", "stop"));
    for (const c of settings.show?.cues || []) { const o = new Option(c.name, c.name); o.dataset.noI18n = ""; tgt.append(o); }
    keepTarget(tgt, h, h.target);
    tgt.value = h.target ||= "next";
    return;
  }
  if (h.action === "view") {
    tgt.setAttribute("aria-label", "Mixer view");
    tgt.appendChild(new Option("Everything", ""));
    for (const v of mixerViews()) { const o = new Option(v.name, v.name); o.dataset.noI18n = ""; tgt.appendChild(o); }
    keepTarget(tgt, h, h.target);
    h.target ||= "";
    tgt.value = h.target;
    return;
  }
  if (APP_KINDS_OF_ACTION.has(h.action)) {
    // Apps with sound now come first, then the ones Sleekmeeter has heard before.
    tgt.setAttribute("aria-label", "App");
    tgt.appendChild(new Option("The app in front", FRONT_APP));
    const playing = trayRunning.map((a) => a.exe), before = [...Object.keys(settings.appRoutes || {}), ...(settings.knownApps || [])];
    const byName = (a, b) => exeName(a).localeCompare(exeName(b));
    const exes = new Set([...playing.sort(byName), ...[...before].sort(byName)]);
    if (h.target && h.target !== FRONT_APP) exes.add(h.target);
    for (const exe of exes) {
      const o = new Option(exeName(exe), exe);
      if (exe !== "system sounds") o.dataset.noI18n = "";
      tgt.appendChild(o);
    }
    tgt.value = h.target ||= FRONT_APP;
    return;
  }
  if (h.action === "sleeptimer") {
    tgt.setAttribute("aria-label", "Minutes");
    for (const m of [5, 10, ...SLEEP_MINUTES, 120]) tgt.appendChild(new Option(`${m} minutes`, String(m)));
    if (![...tgt.options].some((o) => o.value === h.target)) h.target = "30";
    tgt.value = h.target;
    return;
  }
  if (h.action === "solo") {
    tgt.setAttribute("aria-label", "Input");
    const list = chans.filter((c) => c.kind === "strip");
    for (const ch of list) tgt.appendChild(new Option(displayName(ch), ch.prefix));
    keepChannel(tgt, h);
    h.target ||= list[0]?.prefix || "";
    tgt.value = h.target;
    return;
  }
  if (h.action === "micfx" || h.action === "micengine") {
    tgt.setAttribute("aria-label", "Mic");
    for (const [l, v] of micTargets()) tgt.appendChild(new Option(l, v));
    keepChannel(tgt, h);
    tgt.value = h.target ||= "";
    return;
  }
  if (h.action === "volumelimit") {
    // Outputs first: the limit is mostly for headphones.
    tgt.setAttribute("aria-label", "Channel");
    for (const ch of [...chans.filter((c) => c.kind === "bus"), ...chans.filter((c) => c.kind !== "bus")]) tgt.appendChild(new Option(displayName(ch), ch.prefix));
    if (!/^(Strip|Bus)\[/.test(h.target || "")) h.target = "Bus[0]";
    keepChannel(tgt, h);
    tgt.value = h.target;
    return;
  }
  if (h.action === "autoupmix") {
    // Pressing it for another output than the one it's on moves it there (upmix.rs).
    tgt.setAttribute("aria-label", "Output");
    const outs = chans.filter((c) => c.kind === "bus");
    for (const ch of outs) tgt.appendChild(new Option(displayName(ch), ch.prefix));
    keepChannel(tgt, h);
    if (!h.target) h.target = outs.some((c) => c.prefix === settings.autoUpmix?.bus) ? settings.autoUpmix.bus : "Bus[0]";
    tgt.value = h.target;
    return;
  }
  if (h.action === "eq" || h.action === "eqab" || h.action === "voicefx") {
    tgt.setAttribute("aria-label", "Channel");
    const list = h.action === "voicefx" ? hwInputs() : eqChannels();
    for (const ch of list) tgt.appendChild(new Option(displayName(ch), ch.prefix));
    keepChannel(tgt, h);
    h.target ||= list[0]?.prefix || "";
    tgt.value = h.target;
    return;
  }
  if (h.action === "eqpreset") {
    // "Bus[0]:My headphones": one of your own presets on one channel, grouped by channel.
    tgt.setAttribute("aria-label", "Channel and EQ preset");
    if (!eqPresets().length && !h.target) { tgt.appendChild(new Option("Save an EQ preset first", "")); tgt.value = h.target = ""; return; }
    for (const ch of eqChannels()) {
      const group = Object.assign(document.createElement("optgroup"), { label: displayName(ch) });
      for (const p of eqPresets()) group.appendChild(new Option(p.name, `${ch.prefix}:${p.name}`));
      tgt.appendChild(group);
    }
    const at = String(h.target || "").indexOf(":"), preset = String(h.target || "").slice(at + 1);
    if (eqPresets().some((p) => p.name === preset)) keepChannel(tgt, h); else keepTarget(tgt, h, preset);
    h.target ||= tgt.options[0]?.value || "";
    tgt.value = h.target;
    return;
  }
  if (h.action === "if") {
    // A macro's "Only if": "muted:Strip[0]", "app:discord.exe", "live"… with "!" for the opposite.
    tgt.setAttribute("aria-label", "What has to be true");
    const group = (label, pairs) => {
      if (!pairs.length) return;
      const g = Object.assign(document.createElement("optgroup"), { label });
      for (const [v, yes, no] of pairs) g.append(new Option(yes, v), new Option(no, `!${v}`));
      tgt.appendChild(g);
    };
    const now = String(h.target || "").replace(/^!/, ""), apps = [...macroApps];
    if (now.startsWith("app:") && !apps.includes(now.slice(4))) apps.unshift(now.slice(4));
    group("Streaming and calls", [["live", "I'm live (OBS)", "I'm not live (OBS)"], ["recording", "OBS is recording", "OBS isn't recording"],
      ["discord", "I'm in a Discord call", "I'm not in a Discord call"], ["brb", "Be right back is on", "Be right back is off"]]);
    group("Mutes", chans.map((c) => [`muted:${c.prefix}`, `${displayName(c)} is muted`, `${displayName(c)} isn't muted`]));
    group("Scenes", knownScenes.map((n) => [`scene:${n}`, `Scene “${n}” is loaded`, `Scene “${n}” isn't loaded`]));
    group("Output profiles", (settings.outputProfiles || []).map((p) => [`output:${p.name}`, `Outputs “${p.name}” are on`, `Outputs “${p.name}” aren't on`]));
    group("Apps", apps.map((a) => [`app:${a}`, `${a} is running`, `${a} isn't running`]));
    if (h.target && ![...tgt.options].some((o) => o.value === h.target)) tgt.prepend(new Option(`${now.slice(now.indexOf(":") + 1)} (deleted)`, h.target));
    h.target ||= "live";
    tgt.value = h.target;
    return;
  }
  if (h.action === "macrobutton") {
    tgt.setAttribute("aria-label", "Macro Button");
    const group = (label, how) => {
      const g = Object.assign(document.createElement("optgroup"), { label });
      for (let n = 0; n < 80; n++) g.appendChild(new Option(`Button ${n}`, `${n}${how}`));
      tgt.appendChild(g);
    };
    group("Press and let go", ""); group("Switch on or off", ":toggle");
    if (!/^\d+(:toggle)?$/.test(h.target || "")) h.target = "0";
    tgt.value = h.target;
    return;
  }
  if (h.action === "busmode") {
    // "Bus[0]:UpMix41": one output and one mode, grouped by output. A second press goes back to Normal.
    tgt.setAttribute("aria-label", "Output and bus mode");
    for (const ch of chans.filter((c) => c.kind === "bus")) {
      const group = Object.assign(document.createElement("optgroup"), { label: displayName(ch) });
      for (const [mode, label] of BUS_MODES) if (mode !== "normal") group.appendChild(new Option(label, `${ch.prefix}:${mode}`));
      group.appendChild(new Option(BUS_MODE_NAMES.normal, `${ch.prefix}:normal`));
      tgt.appendChild(group);
    }
    keepChannel(tgt, h);
    h.target ||= "Bus[0]:UpMix41";
    tgt.value = h.target;
    return;
  }
  tgt.setAttribute("aria-label", "Channel");
  for (const ch of chans) tgt.appendChild(new Option(displayName(ch), ch.prefix));
  if (!/^(Strip|Bus)\[/.test(h.target || "")) h.target = "Strip[0]";
  keepChannel(tgt, h);
  tgt.value = h.target;
}
// Numbers some actions carry after their channel, as "Strip[0]:5" or "Strip[0]:-12:3":
// [name for screen readers, unit, lowest, highest, step, value to start with, text shown before it].
const STEP_DB = [["How much (dB)", "dB", 0.5, 24, 0.5, 2]];
const ACTION_NUMBERS = {
  volup: STEP_DB, voldown: STEP_DB,
  level: [["Level (dB)", "dB", -60, 12, 0.5, -10], ["Fade over (seconds)", "s", 0, 60, 0.5, 0, "Fade over"]],
  appvolup: [["How much (%)", "%", 1, 100, 1, 10]], appvoldown: [["How much (%)", "%", 1, 100, 1, 10]],
  appvol: [["Volume (%)", "%", 0, 100, 1, 50]],
  wait: [["Wait (seconds)", "s", 0, 600, 0.1, 1]],
  morph: [["Glide over (seconds)", "s", 0, 60, 0.5, 3, "Glide over"]],
};
// Everything after an action's name: what it's for (a channel, a scene, …) and its numbers.
// "fill" fills the list; Twitch has its own.
function targetBox(h, changed, fill = fillTarget) {
  const box = Object.assign(document.createElement("span"), { className: "target" });
  const sel = document.createElement("select"), numbers = ACTION_NUMBERS[h.action];
  if (!numbers) {
    fill(sel, h);
    if (NO_TARGET.has(h.action)) sel.disabled = true;
    sel.addEventListener("change", () => { h.target = sel.value; changed(); });
    box.append(sel);
    return box;
  }
  const wait = h.action === "wait", parts = String(h.target || "").split(":");
  const part = { action: h.action, target: wait ? "" : parts.shift() };
  if (!wait) { fillTarget(sel, part); box.append(sel); }
  const inputs = numbers.map(([label, unit, min, max, step, start, before], i) => {
    const saved = parseFloat(parts[i]), wrap = Object.assign(document.createElement("label"), { className: "num" });
    const input = Object.assign(document.createElement("input"), { type: "number", min, max, step });
    input.value = Number.isFinite(saved) ? (wait ? saved / 1000 : saved) : start;
    input.setAttribute("aria-label", label);
    if (before) wrap.append(Object.assign(document.createElement("span"), { textContent: before }));
    wrap.append(input, Object.assign(document.createElement("span"), { textContent: unit }));
    box.append(wrap);
    return input;
  });
  const write = () => {
    const values = inputs.map((el, i) => {
      const [, , min, max, , start] = numbers[i], v = parseFloat(el.value);
      const kept = Math.min(max, Math.max(min, Number.isFinite(v) ? v : start));
      if (kept !== v) el.value = kept;
      return kept;
    });
    if (wait) h.target = String(Math.round(values[0] * 1000));
    // No fade and the usual 2 dB aren't written, so the setting stays as earlier versions wrote it.
    else h.target = [part.target, ...(numbers === STEP_DB && values[0] === 2 ? [] : values[1] === 0 ? [values[0]] : values)].join(":");
  };
  write();
  for (const el of [sel, ...inputs]) el.addEventListener("change", () => { if (el === sel) part.target = sel.value; write(); changed(); });
  return box;
}
// Changing what a row does keeps its channel when the new action is about one too.
function switchAction(h, to) {
  const ch = /^(?:Strip|Bus)\[\d+\]/.exec(h.target || "")?.[0];
  if (APP_KINDS_OF_ACTION.has(h.action) && APP_KINDS_OF_ACTION.has(to)) { h.action = to; h.target = String(h.target || "").split(":")[0]; return; }
  h.action = to;
  const only = { solo: () => chans.filter((c) => c.kind === "strip"), voicefx: hwInputs, eq: eqChannels, eqab: eqChannels, autoupmix: () => chans.filter((c) => c.kind === "bus"), micfx: hwInputs, micengine: hwInputs }[to];
  const fits = ch && !NAMED[to] && !COMBINED.has(to) && !NO_TARGET.has(to) && (!only || only().some((c) => c.prefix === ch));
  h.target = fits ? ch : "";
}
// The two boxes of a row (action, what it's for). Returns them ready to put in place.
function actionBoxes(h, actions, label, changed) {
  const act = document.createElement("select");
  act.setAttribute("aria-label", label);
  for (const [v, l] of actions) if (offerAction(v, h.action)) act.appendChild(new Option(l, v));
  act.value = h.action;
  if (act.selectedIndex < 0) { h.action = act.value = actions[0][0]; h.target = ""; }
  let box = targetBox(h, changed);
  act.addEventListener("change", () => {
    switchAction(h, act.value);
    const next = targetBox(h, changed);
    box.replaceWith(next);
    box = next;
    changed();
  });
  return [act, box];
}
const removeButton = (label, run) => {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "btn icon" });
  b.setAttribute("aria-label", label);
  b.innerHTML = `<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 5l10 10M15 5L5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`;
  b.addEventListener("click", run);
  return b;
};
// "PadLB+PadA" → "Gamepad LB + A", "Ctrl+Mouse4" → "Ctrl+Mouse 4".
function keysText(keys) {
  if (/(^|\+)Pad/.test(keys || "")) return SleekI18n.t("Gamepad {1}").replace("{1}", keys.split("+").map((k) => k.replace(/^Pad/, "")).join(" + "));
  return (keys || "").replace(/Mouse(\d)/, (_, n) => SleekI18n.t("Mouse {1}").replace("{1}", n));
}
function renderHotkeys() {
  paintGameMix();
  refreshScenes();
  const list = $("#hotkeyList");
  list.textContent = "";
  (settings.hotkeys || []).forEach((h, idx) => {
    const row = document.createElement("div");
    row.className = "hotkey";
    const [act, tgt] = actionBoxes(h, ACTIONS, "Action", () => { syncHold(); saveSettings(); });
    const keys = document.createElement("button");
    keys.type = "button";
    keys.className = "keys" + (h.keys ? "" : " empty");
    keys.textContent = keysText(h.keys) || "Set shortcut";
    keys.setAttribute("aria-label", h.keys ? `Shortcut ${keysText(h.keys)}, click to change` : "Set shortcut");
    keys.addEventListener("click", () => recordKeys(keys, h));
    row.append(act, tgt, keys, removeButton("Remove shortcut", () => { settings.hotkeys.splice(idx, 1); renderHotkeys(); saveSettings(); }));
    list.appendChild(row);
  });
  syncHold();
}
// "Mic stays open" only matters once there's a push-to-talk shortcut.
const holdRange = bindRange("holdTail", () => H().releaseMs, (v) => { H().releaseMs = v; }, (v) => fmtMs(v));
function syncHold() {
  const any = (settings.hotkeys || []).some((h) => h.action === "ptt");
  $("#holdRow").hidden = !any;
  $("#holdHint").hidden = !any;
  if (any) holdRange._sync();
}
$("#addHotkey").addEventListener("click", () => {
  settings.hotkeys = settings.hotkeys || [];
  settings.hotkeys.push({ keys: "", action: "mute", target: "Strip[0]" });
  renderHotkeys();
  const all = document.querySelectorAll("#hotkeyList .keys");
  all[all.length - 1].click();
});

// Turn a key press into a shortcut string Windows understands, e.g. "Ctrl+Alt+M".
function keyName(code) {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit\d$/.test(code)) return code.slice(5);
  if (/^F\d{1,2}$/.test(code)) return code;
  if (/^Numpad\d$/.test(code)) return code;
  const map = { ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right", Space: "Space",
    PageUp: "PageUp", PageDown: "PageDown", Home: "Home", End: "End", Insert: "Insert",
    Minus: "Minus", Equal: "Equal", Comma: "Comma", Period: "Period", Slash: "Slash", Backquote: "Backquote",
    BracketLeft: "BracketLeft", BracketRight: "BracketRight", Semicolon: "Semicolon", Quote: "Quote",
    MediaPlayPause: "MediaPlayPause", AudioVolumeMute: "AudioVolumeMute", AudioVolumeUp: "AudioVolumeUp", AudioVolumeDown: "AudioVolumeDown" };
  return map[code] || null;
}
let learnedButton = null;
engine.onButtonLearned((keys) => learnedButton?.(keys)).catch(() => {});
function recordKeys(btn, h) {
  btn.classList.add("recording");
  btn.classList.remove("empty");
  btn.textContent = "Press keys or a button… (Esc to cancel)";
  btn.focus();
  const modsOf = (e) => [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
  // The mouse's middle and side buttons, anywhere in the window. Left and right stay as they are.
  const onMouse = (e) => {
    const name = { 1: "Mouse3", 3: "Mouse4", 4: "Mouse5" }[e.button];
    if (!name) return;
    e.preventDefault(); e.stopPropagation();
    if (e.type !== "mousedown") return;
    h.keys = [...modsOf(e), name].join("+");
    // The side buttons go back a page when they come up: keep listening until then.
    window.addEventListener("mouseup", (up) => up.preventDefault(), { capture: true, once: true });
    done(true);
  };
  window.addEventListener("mousedown", onMouse, true);
  learnedButton = (keys) => { h.keys = keys; done(true); };
  engine.buttonLearn(true).catch(() => {});
  const onKey = (e) => {
    e.preventDefault(); e.stopPropagation();
    if (e.key === "Escape") return done();
    if (e.key === "Backspace" || e.key === "Delete") { h.keys = ""; return done(true); }
    const key = keyName(e.code);
    if (!key) return; // a modifier on its own, keep listening
    const mods = modsOf(e);
    if (!mods.length && !/^F\d/.test(key) && !/^Media|^Audio/.test(key)) {
      btn.textContent = "Add Ctrl, Alt or Shift";
      return;
    }
    h.keys = [...mods, key].join("+");
    done(true);
  };
  const done = (changed) => {
    if (learnedButton) engine.buttonLearn(false).catch(() => {});
    learnedButton = null;
    window.removeEventListener("mousedown", onMouse, true);
    btn.removeEventListener("keydown", onKey, true);
    btn.removeEventListener("blur", cancel);
    btn.classList.remove("recording");
    renderHotkeys();
    if (changed) saveSettings();
  };
  const cancel = () => done();
  btn.addEventListener("keydown", onKey, true);
  btn.addEventListener("blur", cancel);
}
