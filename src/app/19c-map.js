/* Sleekmeeter mixer UI, part 19c: The signal map: apps, inputs and outputs with cables between them.
   The parts load in order from index.html as plain scripts sharing one global scope (see
   src/app/README.md), so anything declared at the top of one part is visible in the others.
   Pulling a cable from an app to an input moves the app; from an input to an output switches that
   send on. Both can be undone like the same change made in the mixer. */
"use strict";

const mapDlg = $("#mapDlg"), mapBoard = $("#mapBoard"), mapCables = $("#mapCables");
let mapNodes = new Map(); // id → { el, kind, ch | app, meter }
let mapEdges = [];        // { from, to, path, glow, kind, dead }
let mapSignature = "", mapPull = null, mapTimer = null, mapFrame = 0, mapPicked = "", mapCut = "";
const mapStrips = () => chans.filter((c) => c.kind === "strip" && (!look(c).hidden || $("#mapHidden").checked));
const mapBuses = () => chans.filter((c) => c.kind === "bus" && (!look(c).hidden || $("#mapHidden").checked));
const mapSay = (t) => { $("#mapStatus").textContent = t; };
const sendOn = (input, bus) => !!input.data?.[bus.info.param[0].toLowerCase()]?.[+(bus.info.param.slice(1) || 1) - 1];

function mapApps() {
  const list = new Map(trayRunning.filter((a) => a.pids?.length).map((a) => [a.exe, a]));
  for (const exe of Object.keys(settings.appRoutes || {})) if (!list.has(exe) && settings.appRoutes[exe]) list.set(exe, { exe, name: exeName(exe), waiting: true });
  return [...list.values()].sort((a, b) => !!a.waiting - !!b.waiting || a.name.localeCompare(b.name)).slice(0, 24);
}
// The input an app plays into now: where Windows has it, or where it's assigned.
function mapInputOf(app) {
  const id = playbackEndpoints(app)[0] || settings.appRoutes?.[app.exe] || windowsDefault;
  return id ? channelForDevice(id) : null;
}
function mapNode(kind, id, title, detail, icon, color) {
  const el = document.createElement("button");
  el.type = "button"; el.className = `map-node ${kind}`; el.dataset.id = id;
  if (color) el.dataset.color = color;
  el.innerHTML = `<span class="map-icon">${window.SleekIcons.svg(icon, 18)}</span><span class="map-text"><b data-no-i18n></b><small></small></span><span class="map-level"><i></i></span>`;
  el.querySelector("b").textContent = title;
  el.querySelector("small").textContent = detail;
  return el;
}
function paintMap(force = false) {
  if (!mapDlg.open || mapPull) return;
  const apps = mapApps(), inputs = mapStrips(), outs = mapBuses(), solo = chans.some((c) => c.kind === "strip" && c.data?.solo);
  const edges = [], detail = new Map();
  for (const a of apps) { const input = mapInputOf(a); if (input && inputs.includes(input)) edges.push([`app:${a.exe}`, input.prefix, a.waiting || !a.active || a.mute]); }
  for (const c of inputs) {
    const off = !!c.data?.mute || (solo && !c.data?.solo);
    detail.set(c.prefix, c.data?.mute ? "Muted" : solo && !c.data?.solo ? "Another input is soloed" : isHw(c) ? c.data?.device || "No input device" : "Virtual input");
    for (const b of outs) if (sendOn(c, b)) edges.push([c.prefix, b.prefix, off || !!b.data?.mute]);
  }
  for (const b of outs) detail.set(b.prefix, b.data?.mute ? "Muted" : isHw(b) ? b.data?.device || "No playback device" : "Virtual output, for OBS or Discord");
  const sig = JSON.stringify([apps.map((a) => [a.exe, a.name, a.waiting, a.active, a.mute, appIcons.has(a.exe)]), [...inputs, ...outs].map((c) => [c.prefix, displayName(c), look(c).color, look(c).icon, detail.get(c.prefix)]), edges, connected]);
  if (sig === mapSignature && !force) return;
  mapSignature = sig;
  const focused = document.activeElement?.dataset?.id;
  mapNodes = new Map();
  const put = (host, nodes) => $(host).replaceChildren(...nodes.map(([id, el, more]) => { mapNodes.set(id, { el, level: el.querySelector(".map-level i"), ...more }); return el; }));
  put("#mapApps", apps.map((a) => {
    const el = mapNode("app", `app:${a.exe}`, a.name, a.waiting ? "Not running" : a.mute ? "Muted in Windows" : a.active ? "Playing" : "Quiet", "game", "slate");
    fillAvatar(el.querySelector(".map-icon"), a.exe, a.name);
    return [`app:${a.exe}`, el, { kind: "app", app: a }];
  }));
  put("#mapInputs", inputs.map((c) => [c.prefix, mapNode("input", c.prefix, displayName(c), detail.get(c.prefix), look(c).icon, look(c).color), { kind: "input", ch: c }]));
  put("#mapOutputs", outs.map((c) => [c.prefix, mapNode("output", c.prefix, `${c.info.id} · ${displayName(c)}`, detail.get(c.prefix), look(c).icon, look(c).color), { kind: "output", ch: c }]));
  $("#mapNoApps").hidden = apps.length > 0;
  for (const [id, n] of mapNodes) bindMapNode(id, n);
  mapCables.replaceChildren();
  mapEdges = edges.filter(([a, b]) => mapNodes.has(a) && mapNodes.has(b)).map(([from, to, dead]) => {
    const g = document.createElementNS("http://www.w3.org/2000/svg", "g"), hit = document.createElementNS(g.namespaceURI, "path"), path = hit.cloneNode(), glow = hit.cloneNode();
    const color = mapNodes.get(from).kind === "app" ? mapNodes.get(to).el.dataset.color : mapNodes.get(from).el.dataset.color;
    g.dataset.color = color; hit.setAttribute("class", "hit"); path.setAttribute("class", "cable"); glow.setAttribute("class", "flow");
    g.classList.toggle("dead", dead);
    g.append(glow, path, hit); mapCables.append(g);
    const e = { from, to, dead, g, paths: [hit, path, glow] };
    hit.addEventListener("click", () => pickCable(e));
    hit.addEventListener("dblclick", () => unplug(e));
    return e;
  });
  mapNodes.get(focused)?.el.focus({ preventScroll: true });
  layCables(); lightMap();
}
// Places inside the board, not on the screen: the window is still growing while it opens.
const mapEnd = (id, right) => {
  const el = mapNodes.get(id).el;
  let x = right ? el.offsetWidth : 0, y = el.offsetHeight / 2;
  for (let e = el; e && e !== mapBoard; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; }
  return [x, y];
};
// A cable hangs a little: it leaves each socket straight and sags in between.
const cablePath = ([x1, y1], [x2, y2]) => { const d = Math.max(40, Math.abs(x2 - x1) * 0.5), s = Math.min(26, Math.abs(x2 - x1) * 0.09); return `M${x1} ${y1}C${x1 + d} ${y1 + s} ${x2 - d} ${y2 + s} ${x2} ${y2}`; };
function layCables() {
  if (!mapDlg.open) return;
  mapCables.setAttribute("width", mapBoard.clientWidth); mapCables.setAttribute("height", mapBoard.clientHeight);
  for (const e of mapEdges) { const d = cablePath(mapEnd(e.from, true), mapEnd(e.to, false)); e.paths.forEach((p) => p.setAttribute("d", d)); }
}
// What's connected to the node pointed at or chosen stays bright; the rest dims.
function lightMap(id = mapPicked) {
  const near = new Set(id ? [id] : []);
  if (id) for (let i = 0; i < 2; i++) for (const e of mapEdges) {
    const from = mapNodes.get(id)?.kind;
    if (near.has(e.from) && (from !== "output")) near.add(e.to);
    if (near.has(e.to) && (from !== "app")) near.add(e.from);
  }
  for (const [k, n] of mapNodes) n.el.classList.toggle("dim", !!id && !near.has(k));
  for (const e of mapEdges) { e.g.classList.toggle("dim", !!id && !(near.has(e.from) && near.has(e.to))); e.g.classList.toggle("cut", mapCut === `${e.from}>${e.to}`); }
}
/* ---------- plugging in ---------- */
const canPlug = (a, b) => (a?.kind === "app" && b?.kind === "input" && !!deviceForChannel(b.ch)) || (a?.kind === "input" && b?.kind === "output" && connected);
function plug(fromId, toId) {
  const a = mapNodes.get(fromId), b = mapNodes.get(toId);
  if (!canPlug(a, b)) { mapSay(a?.kind === "app" ? "An app plugs into an input that Windows can play to" : "An input plugs into an output"); return; }
  if (a.kind === "app") {
    const device = deviceForChannel(b.ch);
    moveAppAssignment({ exe: a.app.exe, name: a.app.name }, device.id, inputReference(b.ch, device.id), displayName(b.ch), mapNotice).then(() => { pollTray(true).then(() => paintMap(true)); });
    return;
  }
  if (sendOn(a.ch, b.ch)) { mapSay("Those two are already connected"); return; }
  setToggles([[a.ch, b.ch.info.param, true]]);
  mapNotice(`${displayName(a.ch)} now goes to ${displayName(b.ch)}`, { label: "Undo", run: () => setToggles([[a.ch, b.ch.info.param, false]]) });
}
function unplug(e) {
  const a = mapNodes.get(e.from), b = mapNodes.get(e.to);
  mapCut = ""; $("#mapUnplug").hidden = true;
  if (a.kind === "app") {
    moveAppAssignment({ exe: a.app.exe, name: a.app.name }, "", null, SleekI18n.t("Windows default"), mapNotice).then(() => { pollTray(true).then(() => paintMap(true)); });
    return;
  }
  setToggles([[a.ch, b.ch.info.param, false]]);
  mapNotice(`${displayName(a.ch)} no longer goes to ${displayName(b.ch)}`, { label: "Undo", run: () => setToggles([[a.ch, b.ch.info.param, true]]) });
}
const mapNotice = (msg, action, ms) => toast(msg, action, ms, $("#mapNotice"));
function pickCable(e) {
  mapCut = `${e.from}>${e.to}`; mapPicked = "";
  const b = $("#mapUnplug");
  b.hidden = false;
  b.textContent = `Unplug ${mapNodes.get(e.from).el.querySelector("b").textContent} from ${mapNodes.get(e.to).el.querySelector("b").textContent}`;
  b.onclick = () => unplug(e);
  lightMap("");
}
function bindMapNode(id, n) {
  const el = n.el;
  el.addEventListener("pointerenter", () => { if (!mapPull && !mapPicked && !mapCut) lightMap(id); });
  el.addEventListener("pointerleave", () => { if (!mapPull) lightMap(); });
  // Chosen with a click or Enter, then the other end: the same as pulling a cable, without dragging.
  el.addEventListener("click", () => {
    if (el.dataset.pulled) { delete el.dataset.pulled; return; }
    mapCut = ""; $("#mapUnplug").hidden = true;
    const was = mapPicked;
    if (was && was !== id && canPlug(mapNodes.get(was), n)) { mapPicked = ""; plug(was, id); lightMap(); return; }
    mapPicked = was === id ? "" : id;
    mapSay(!mapPicked ? "" : n.kind === "app" ? "Now choose the input it should play into" : n.kind === "input" ? "Now choose an output to send it to" : "");
    lightMap();
  });
  if (n.kind === "output") return;
  el.addEventListener("pointerdown", (e) => {
    if (e.button || mapPull) return;
    mapPull = { id, x: e.clientX, y: e.clientY, line: null, to: "" };
    el.setPointerCapture(e.pointerId);
  });
  el.addEventListener("pointermove", (e) => {
    const p = mapPull;
    if (!p || p.id !== id) return;
    if (!p.line) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return;
      p.line = document.createElementNS("http://www.w3.org/2000/svg", "path");
      p.line.setAttribute("class", "cable pulled");
      const g = document.createElementNS("http://www.w3.org/2000/svg", "g"); g.dataset.color = el.dataset.color; g.append(p.line); mapCables.append(g);
      mapBoard.classList.add("pulling");
      for (const [, x] of mapNodes) x.el.classList.toggle("socket", canPlug(n, x));
    }
    const b = mapBoard.getBoundingClientRect(), over = document.elementsFromPoint(e.clientX, e.clientY).find((x) => x.closest?.(".map-node"))?.closest(".map-node");
    p.to = over && canPlug(n, mapNodes.get(over.dataset.id)) ? over.dataset.id : "";
    for (const [k, x] of mapNodes) x.el.classList.toggle("aim", k === p.to);
    p.line.setAttribute("d", cablePath(mapEnd(id, true), p.to ? mapEnd(p.to, false) : [e.clientX - b.left, e.clientY - b.top]));
  });
  const drop = (e) => {
    const p = mapPull;
    if (!p || p.id !== id) return;
    mapPull = null;
    if (!p.line) return;
    el.dataset.pulled = "1"; setTimeout(() => { delete el.dataset.pulled; }, 0);
    p.line.parentNode.remove(); mapBoard.classList.remove("pulling");
    for (const [, x] of mapNodes) x.el.classList.remove("socket", "aim");
    if (e.type === "pointerup" && p.to) plug(id, p.to);
    paintMap();
  };
  el.addEventListener("pointerup", drop); el.addEventListener("pointercancel", drop);
}
/* ---------- the sound going through ---------- */
// About 20 times a second, only opacity and transforms, and nothing while the window is hidden.
function flowMap() {
  if (!mapDlg.open) return;
  if (!document.hidden) {
    const level = (id) => { const n = mapNodes.get(id); return n?.ch ? dbToPos(Math.max(...n.ch.meter.shown)) : 0; };
    for (const [id, n] of mapNodes) if (n.ch) n.level.style.transform = `scaleX(${level(id).toFixed(3)})`;
    for (const e of mapEdges) {
      const p = e.dead ? 0 : level(mapNodes.get(e.from)?.kind === "app" ? e.to : e.from);
      e.paths[2].style.opacity = (p * 0.9).toFixed(2);
    }
  }
  mapFrame = setTimeout(flowMap, 50);
}
function openSignalMap() {
  mapPicked = mapCut = ""; mapSay(""); $("#mapUnplug").hidden = true;
  if (!mapDlg.open) mapDlg.showModal();
  paintMap(true);
  clearInterval(mapTimer); clearTimeout(mapFrame);
  const poll = () => pollTray(false).then(() => paintMap());
  poll(); flowMap(); wakeMeters();
  let n = 0;
  mapTimer = setInterval(() => { if (document.hidden) return; if (++n % 6 === 0) poll(); else paintMap(); }, 350);
}
mapDlg.addEventListener("close", () => { clearInterval(mapTimer); clearTimeout(mapFrame); mapPull = null; });
$("#mapHidden").addEventListener("change", () => paintMap(true));
new ResizeObserver(layCables).observe(mapBoard);
mapBoard.addEventListener("click", (e) => { if (e.target === mapBoard || e.target.classList.contains("map-col")) { mapPicked = mapCut = ""; $("#mapUnplug").hidden = true; mapSay(""); lightMap(); } });
document.querySelectorAll("[data-open-map]").forEach((b) => b.addEventListener("click", () => { if (appsDlg.open) appsDlg.close(); openSignalMap(); }));
