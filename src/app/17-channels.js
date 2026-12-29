/* Sleekmeeter mixer UI, part 17 of 20: What feeds each output, why a channel is silent, the right-click menu, and picking several channels.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others. */
"use strict";

/* ---------- outputs show what feeds them ---------- */
// A row of the inputs' own icons on every output, in the space the inputs use for A1-B3. Dimmed:
// it's sent there, but nothing arrives (muted, or muted on this output only). Click: those inputs
// stay lit and the rest of the mixer steps back.
let feedFocus = null;
function buildFeeds(ch, modes) {
  const b = Object.assign(document.createElement("button"), { type: "button", className: "feeds" });
  b.setAttribute("aria-pressed", "false");
  b.addEventListener("click", () => setFeedFocus(feedFocus === ch ? null : ch));
  modes.prepend(b);
  ch.feedsBtn = b;
}
const feedsOf = (bus) => strips().filter((s) => s.data && (routeOn(s, bus.info.param) || partMuted(s).includes(bus.info.param)));
const feedQuiet = (s, bus) => !!s.data.mute || partMuted(s).includes(bus.info.param);
function paintFeeds(bus) {
  const b = bus.feedsBtn, from = feedsOf(bus);
  // The row is shared with Mono and EQ, and with the bus mode when there is one. With all three
  // showing there's only room for how many, and with none of them the icons get both lines.
  const mode = !!bus.modeBtn && !bus.modeBtn.hidden, modes = b.parentElement;
  const keys = !document.body.classList.contains("hide-solo-mono") || [...modes.querySelectorAll(".mono, .eq")].some((t) => t.getAttribute("aria-pressed") === "true");
  const layoutKey = mode ? (keys ? "tight" : "mode") : keys ? "" : "all";
  if (modes.dataset.feeds !== layoutKey) modes.dataset.feeds = layoutKey;
  const order = orderList("strip");
  const list = from.map((s) => ({ s, quiet: feedQuiet(s, bus) })).sort((x, y) => x.quiet - y.quiet || order.indexOf(x.s.i) - order.indexOf(y.s.i));
  const key = JSON.stringify([layoutKey, list.map(({ s, quiet }) => [s.i, quiet, displayName(s), look(s).icon, look(s).color])]);
  if (b._feeds === key) return;
  b._feeds = key;
  const names = list.map(({ s, quiet }) => (quiet ? `${displayName(s)} (${SleekI18n.t("muted")})` : displayName(s))).join(", ");
  b.disabled = !list.length;
  b.title = list.length ? `Gets: ${names}. Click to light them up` : "No input is sent to this output";
  b.setAttribute("aria-label", b.title);
  if (!list.length) { b.replaceChildren(Object.assign(document.createElement("span"), { className: "feeds-none", textContent: "No inputs" })); return; }
  if (layoutKey === "tight") { b.replaceChildren(Object.assign(document.createElement("span"), { className: "feeds-more", textContent: String(list.length) })); return; }
  const line = document.body.classList.contains("dense") ? 5 : 6, room = layoutKey === "all" ? line * 2 - 2 : line;
  // Two even lines rather than one full and one icon under it.
  b.style.setProperty("--per-line", list.length > line - 1 ? Math.ceil(Math.min(list.length, room) / 2) : line);
  const show = list.length > room ? list.slice(0, room - 1) : list;
  b.replaceChildren(...show.map(({ s, quiet }) => {
    const i = Object.assign(document.createElement("i"), { className: "feed" + (quiet ? " quiet" : "") });
    i.dataset.color = look(s).color;
    i.setAttribute("aria-hidden", "true");
    i.innerHTML = svg(look(s).icon, layoutKey === "all" ? 15 : 13);
    return i;
  }));
  if (show.length < list.length) b.append(Object.assign(document.createElement("span"), { className: "feeds-more", textContent: `+${list.length - show.length}` }));
}
function setFeedFocus(bus) {
  feedFocus = bus;
  paintFeedFocus();
}
function paintFeedFocus() {
  if (feedFocus && (!chans.includes(feedFocus) || feedFocus.mixerEl.hidden)) feedFocus = null;
  document.body.classList.toggle("feed-focus", !!feedFocus);
  for (const ch of chans) {
    const lit = !!feedFocus && (ch === feedFocus || (ch.kind === "strip" && !!ch.data && routeOn(ch, feedFocus.info.param)));
    ch.mixerEl.classList.toggle("feed-lit", lit);
    ch.feedsBtn?.setAttribute("aria-pressed", String(ch === feedFocus));
  }
}
// Clicking anywhere that isn't a channel, or Escape, ends it.
document.addEventListener("click", (e) => { if (feedFocus && !e.target.closest(".strip, dialog, .menu, .toast, .drawer")) setFeedFocus(null); });

/* ---------- channels say why they're silent ---------- */
// The first thing that keeps an input from being heard, with a button that puts it right. Mute
// already says so itself, and an input without a device isn't in use, so neither is mentioned.
const whyOff = (bus, input) => {
  const d = bus.data || {}, layer = input.data.layers?.[bus.i];
  if (d.mute) return { text: `${displayName(bus)} is muted`, fix: "Unmute it", run: () => setToggles([[bus, "Mute", false]]) };
  if (d.gain <= MIN_DB) return { text: `${displayName(bus)} is turned all the way down`, fix: "Turn it up", run: () => glideGain(bus, -10, true) };
  if (layer != null && layer <= MIN_DB && input.data.gain > MIN_DB) return { text: `Turned all the way down on ${displayName(bus)}`, fix: "Turn it up", run: () => {
    const after = Math.max(-20, Math.min(0, input.data.gain));
    recordMixerChange([{ ch: input, param: `GainLayer[${bus.i}]`, before: layer, after, slider: true }]);
    sendFloat(`${input.prefix}.GainLayer[${bus.i}]`, after);
  } };
  return null;
};
function silentBecause(ch) {
  const d = ch.data;
  if (!d || !connected || d.mute || (isHw(ch) && !d.device && !d.vaio)) return null;
  if (!d.solo && strips().some((s) => s.data?.solo)) return { text: "Another input is soloed", fix: "Clear solos", run: () => menuAction("unsolo") };
  const buses = chans.filter((c) => c.kind === "bus"), to = buses.filter((b) => routeOn(ch, b.info.param)), part = partMuted(ch);
  if (!to.length) {
    if (part.length) return { text: "Muted on every output", fix: "Unmute it", run: () => { for (const p of part) partMuteOutput(ch, p, false); } };
    const home = buses.find((b) => isHw(b) && b.data?.device && !look(b).hidden) || buses.find((b) => isHw(b)) || buses[0];
    return { text: "Not sent anywhere", fix: `Send to ${displayName(home)}`, run: () => setToggles([[ch, home.info.param, true]]) };
  }
  if (d.gain <= MIN_DB) return { text: "Fader is all the way down", fix: "Turn it up", run: () => glideGain(ch, -10, true) };
  const off = to.map((b) => whyOff(b, ch));
  if (off.every(Boolean)) return off[0];
  // Only your viewers miss it. Worth saying when it was muted there, not when it never went there.
  const stream = settings.streamerMode === false ? null : streamBus();
  if (stream && part.includes(stream.info.param)) return { text: "Only silent on stream", fix: "Unmute it there", run: () => partMuteOutput(ch, stream.info.param, false) };
  return null;
}
// Mutes, sends and the like on one or more channels, as one step to undo.
function setToggles(list) {
  const changes = [];
  for (const [ch, param, on] of list) {
    const t = ch.toggles.find((x) => x.param === param);
    if (!t || (t.btn.getAttribute("aria-pressed") === "true") === on) continue;
    changes.push({ ch, param, before: !on, after: on, wasPartMuted: on && ROUTE.test(param) && partMuted(ch).includes(param) });
  }
  recordMixerChange(changes);
  for (const { ch, param, after } of changes) writeMixerToggle(ch, param, after);
  return changes.length;
}
function paintWhy(ch) {
  const why = settings.whySilent === false || settings.simpleMode ? null : silentBecause(ch);
  const key = why ? `${why.text}|${why.fix}` : "";
  if (ch.whyKey === key) return;
  ch.whyKey = key;
  let b = ch.whyBtn;
  if (!b) {
    if (!why) return;
    b = ch.whyBtn = Object.assign(document.createElement("button"), { type: "button", className: "why" });
    b.append(document.createElement("span"), Object.assign(document.createElement("strong"), { className: "why-fix" }));
    b.addEventListener("click", () => silentBecause(ch)?.run());
    $(".routes", ch.mixerEl).append(b);
  }
  b.hidden = !why;
  if (!why) return;
  b.firstChild.textContent = why.text;
  b.lastChild.textContent = why.fix;
  b.title = why.text; // a short window shows only the fix
}
// Called with every new state, so each part writes only what changed.
function paintChannelHelp() {
  if (SIDE || !connected) return;
  for (const ch of chans) if (ch.data) { if (ch.kind === "bus") paintFeeds(ch); else paintWhy(ch); }
  if (feedFocus) paintFeedFocus();
  paintMixTabs();
}

/* ---------- picking several channels: Ctrl+click ---------- */
const pickedKeys = new Set();
const pickedChannels = () => chans.filter((c) => pickedKeys.has(c.key));
// One picked channel behaves as usual: only from two on do they act together.
const isPicked = (ch) => pickedKeys.size > 1 && pickedKeys.has(ch.key);
function pickChannel(ch, on = !pickedKeys.has(ch.key)) {
  if (on) pickedKeys.add(ch.key); else pickedKeys.delete(ch.key);
  paintPicked();
}
function clearPicked() { if (pickedKeys.size) { pickedKeys.clear(); paintPicked(); } }
function paintPicked() {
  for (const key of [...pickedKeys]) { const ch = chans.find((c) => c.key === key); if (!ch || ch.mixerEl.hidden) pickedKeys.delete(key); }
  for (const ch of chans) ch.mixerEl.classList.toggle("picked", pickedKeys.has(ch.key));
  const n = pickedKeys.size;
  $("#pickBar").hidden = !n;
  $("#pickCount").textContent = n === 1 ? "1 channel selected. Ctrl+click more" : `${n} channels selected`;
  // Over the row above the channels: at the bottom it would cover their Mute buttons.
  if (n) $("#pickBar").style.top = `${Math.round($("#desk").getBoundingClientRect().top + 2)}px`;
}
// A button on a picked channel does the same on the others that have it.
function togglePicked(param, on) { setToggles(pickedChannels().map((c) => [c, param, on])); return true; }
if (!SIDE) {
  const onStrip = (e) => (e.ctrlKey && !e.altKey && e.button === 0 && !e.target.closest("input") ? chans.find((c) => c.mixerEl === e.target.closest("#desk .strip")) : null);
  // Before the fader, the drag to reorder and every button sees it.
  for (const type of ["pointerdown", "mousedown", "click", "dblclick"]) window.addEventListener(type, (e) => {
    const ch = onStrip(e);
    if (!ch) return;
    e.preventDefault(); e.stopPropagation();
    if (type === "click") pickChannel(ch);
  }, true);
  $("#pickMute").addEventListener("click", () => setToggles(pickedChannels().map((c) => [c, "Mute", true])));
  $("#pickUnmute").addEventListener("click", () => setToggles(pickedChannels().map((c) => [c, "Mute", false])));
  $("#pickMore").addEventListener("click", (e) => openChannelMenu(pickedChannels(), e.currentTarget));
  $("#pickDone").addEventListener("click", clearPicked);
}
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || e.defaultPrevented || document.querySelector("dialog[open], .menu:not([hidden]):not([popover]), #drawer:not([hidden])")) return;
  if (feedFocus) setFeedFocus(null); else clearPicked();
});

/* ---------- the right-click menu ---------- */
const chanMenu = Object.assign(document.createElement("div"), { className: "menu mute-menu chan-menu", id: "chanMenu", hidden: true });
chanMenu.setAttribute("role", "menu");
document.body.appendChild(chanMenu);
let chanMenuBack = null, chanMenuAt = null;
function closeChannelMenu(focusBack) {
  if (chanMenu.hidden) return;
  chanMenu.hidden = true;
  if (focusBack && chanMenuBack?.isConnected) chanMenuBack.focus({ preventScroll: true });
}
// items: { text, run, checked, more, disabled }, "-" for a line, or a ready element.
function fillChannelMenu(title, items, own = true) {
  const head = Object.assign(document.createElement("div"), { className: "menu-head", textContent: title });
  if (own) head.dataset.noI18n = "";
  chanMenu.replaceChildren(head, ...items.filter(Boolean).map((it) => {
    if (it === "-") return document.createElement("hr");
    if (it instanceof Element) return it;
    const b = Object.assign(document.createElement("button"), { type: "button", textContent: it.text, disabled: !!it.disabled });
    b.setAttribute("role", it.checked === undefined ? "menuitem" : "menuitemcheckbox");
    if (it.checked !== undefined) b.setAttribute("aria-checked", String(it.checked));
    if (it.more) { b.classList.add("has-more"); b.setAttribute("aria-haspopup", "menu"); }
    b.addEventListener("click", () => {
      if (it.more) return it.run();
      closeChannelMenu(true);
      it.run();
    });
    return b;
  }));
  chanMenu.hidden = false;
  const { x, y } = chanMenuAt, w = chanMenu.offsetWidth, h = chanMenu.offsetHeight;
  chanMenu.style.left = `${Math.max(4, Math.min(x, innerWidth - w - 4))}px`;
  chanMenu.style.top = `${Math.max(4, Math.min(y, innerHeight - h - 4))}px`;
  chanMenu.querySelector("button:not(:disabled)")?.focus({ preventScroll: true });
}
function colourRow(list) {
  const row = Object.assign(document.createElement("div"), { className: "menu-colours" });
  row.setAttribute("role", "group");
  row.setAttribute("aria-label", "Color");
  for (const [key, label] of Object.entries(COLORS)) {
    const b = Object.assign(document.createElement("button"), { type: "button", className: "swatch", title: label });
    b.dataset.color = key;
    b.setAttribute("aria-label", label);
    b.setAttribute("aria-pressed", String(list.every((c) => look(c).color === key)));
    b.addEventListener("click", () => { closeChannelMenu(true); for (const c of list) setLook(c, { color: key }); });
    row.append(b);
  }
  return row;
}
function hideChannels(list) {
  for (const c of list) setLook(c, { hidden: true });
  clearPicked();
  toast(list.length === 1 ? `${displayName(list[0])} is hidden. “Show hidden” above the channels brings it back` : `${list.length} channels hidden. “Show hidden” above the channels brings them back`,
    { label: "Undo", run: () => { for (const c of list) setLook(c, { hidden: false }); } });
}
function openChannelMenu(list, from, e) {
  if (!list.length || !connected) return;
  const r = from.getBoundingClientRect(), key = !e || (!e.clientX && !e.clientY);
  chanMenuBack = from;
  chanMenuAt = key ? { x: r.left, y: r.bottom + 4 } : { x: e.clientX, y: e.clientY };
  if (list.length > 1) manyMenu(list); else oneMenu(list[0]);
}
const inMix = (ch) => !look(ch).hidden;
function oneMenu(ch) {
  const input = ch.kind === "strip", others = chans.filter((c) => c.kind === ch.kind && c !== ch);
  const canEq = eqChannels().includes(ch);
  fillChannelMenu(displayName(ch), [
    { text: "Rename", run: () => ch.rename() },
    { text: "Icon and color…", run: () => openDrawer(ch, "look") },
    { text: "Channel settings…", run: () => openDrawer(ch) },
    "-",
    input && { text: "Solo", checked: !!ch.data.solo, run: () => setToggles([[ch, "Solo", !ch.data.solo]]) },
    input && { text: "Cue in my headphones…", run: () => openMonitor(ch) },
    input && { text: "Apps on this channel…", run: () => openAppVolumes("assignments", ch.prefix) },
    !input && { text: "Light up what feeds it", checked: feedFocus === ch, run: () => setFeedFocus(feedFocus === ch ? null : ch) },
    { text: "Equalizer…", run: () => (canEq ? openEq(ch) : openDrawer(ch, "sound")) },
    "-",
    { text: "Copy settings to", more: true, run: () => copyMenu(ch, others) },
    { text: "Select with other channels", checked: pickedKeys.has(ch.key), run: () => pickChannel(ch) },
    look(ch).hidden ? { text: "Show in the mixer", run: () => setLook(ch, { hidden: false }) } : { text: "Hide", run: () => hideChannels([ch]) },
  ]);
}
function copyMenu(ch, others) {
  fillChannelMenu(`Copy settings to`, [
    { text: "Back", more: true, run: () => oneMenu(ch) }, "-",
    ...others.filter(inMix).map((to) => ({ text: displayName(to), run: () => copyChannel(ch, to) })),
  ], false);
}
function manyMenu(list) {
  const inputs = list.filter((c) => c.kind === "strip"), all = (param) => inputs.every((c) => routeOn(c, param));
  const shown = layout.buses.filter((b) => !b.extra || settings.showExtraBuses);
  fillChannelMenu(`${list.length} channels selected`, [
    { text: "Mute", run: () => setToggles(list.map((c) => [c, "Mute", true])) },
    { text: "Unmute", run: () => setToggles(list.map((c) => [c, "Mute", false])) },
    ...(inputs.length ? ["-", ...shown.map((b) => ({ text: `Send to ${busLabel(b.param)}`, checked: all(b.param), run: () => setToggles(inputs.map((c) => [c, b.param, !all(b.param)])) }))] : []),
    "-", colourRow(list), "-",
    { text: "Hide", run: () => hideChannels(list) },
    { text: "Clear the selection", run: clearPicked },
  ], false);
}
// Level, sends, sound: everything about how it plays. Not its name, look, device, Mute or Solo.
function copyChannel(from, to) {
  const changes = [], same = isHw(from) === isHw(to);
  if (gainScope(from) < 0) changes.push({ ch: to, param: "Gain", before: to.gain, after: from.gain, scope: gainScope(to) });
  for (const t of from.toggles) {
    if (["Mute", "Solo"].includes(t.param) || changes.some((c) => c.param === t.param)) continue;
    const mine = to.toggles.find((x) => x.param === t.param);
    if (mine) changes.push({ ch: to, param: t.param, before: mine.btn.getAttribute("aria-pressed") === "true", after: t.btn.getAttribute("aria-pressed") === "true", wasPartMuted: false });
  }
  if (from.kind === "strip") {
    const a = drawerParams(from), b = drawerParams(to);
    for (const [param, v] of Object.entries(a)) {
      if (!Number.isFinite(v) || !Number.isFinite(b[param]) || (!same && /^(Comp|Gate|EQGain\d)$/.test(param))) continue;
      changes.push({ ch: to, param, before: b[param], after: v, slider: true });
    }
  }
  changes.push({ ch: to, param: "soundFx", before: JSON.stringify(soundFxOf(to)), after: JSON.stringify(soundFxOf(from)) });
  recordMixerChange(changes);
  for (const c of changes) {
    if (c.before === c.after) continue;
    if (c.param === "soundFx") writeSoundFx(to, JSON.parse(c.after));
    else if (c.param === "Gain") writeGain(to, c.after);
    else if (c.slider) sendFloat(`${to.prefix}.${c.param}`, c.after);
    else writeMixerToggle(to, c.param, c.after);
  }
  toast(`Copied ${displayName(from)}'s settings to ${displayName(to)}`, { label: "Undo", run: () => stepMixer(false) });
}
if (!SIDE) $("#desk").addEventListener("contextmenu", (e) => {
  const el = e.target.closest(".strip");
  // The fader, its level, Mute and EQ have right-clicks of their own.
  if (!el || e.defaultPrevented || e.target.closest("input")) return;
  const ch = chans.find((c) => c.mixerEl === el);
  e.preventDefault();
  openChannelMenu(isPicked(ch) ? pickedChannels() : [ch], e.target.closest("button") || $(".head .chip", el), e);
});
document.addEventListener("pointerdown", (e) => { if (!chanMenu.contains(e.target)) closeChannelMenu(false); }, true);
addEventListener("blur", () => closeChannelMenu(false));
addEventListener("resize", () => closeChannelMenu(false));
chanMenu.addEventListener("keydown", (e) => {
  const items = [...chanMenu.querySelectorAll("button:not(:disabled)")], at = items.indexOf(document.activeElement), n = items.length;
  const next = { ArrowDown: (at + 1) % n, ArrowRight: (at + 1) % n, ArrowUp: (at - 1 + n) % n, ArrowLeft: (at - 1 + n) % n, Home: 0, End: n - 1 }[e.key];
  if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closeChannelMenu(true); }
  else if (next !== undefined) { e.preventDefault(); items[next].focus(); }
});
