// Makes the guide's pictures of the equalizer, macros, OBS controls and the phone page from the
// browser preview, in headless Microsoft Edge.
//   node scripts/docs-capture.mjs [name …]
// Writes docs/screenshots/<name>.webp. With --look, the other windows new in 0.25 go to
// dist/look instead, to check them by eye.
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), look = process.argv.includes("--look");
const only = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const OUT = look ? join(root, "dist", "look") : join(root, "docs", "screenshots");
mkdirSync(OUT, { recursive: true });
const profile = join(tmpdir(), "sleekmeeter-docs-" + process.pid);

const strip = (key, name, gain, extra = {}) => ({ key, name, gain, mute: false, solo: false, a: [true, false, false], b: [true, false], ...extra });
const phone = {
  connected: true, edition: 2, brb: false, brbSet: true, language: "en",
  strips: [strip("Strip[0]", "Mic", 0, { a: [false, false, false], b: [true, true] }), strip("Strip[1]", "Guitar", -8), strip("Strip[3]", "Game", -4), strip("Strip[4]", "Discord", -2)],
  buses: [{ key: "Bus[0]", name: "Headphones", gain: -3, mute: false, mode: "normal" }],
  scenes: ["Gaming", "Streaming", "Podcast"], sceneNow: "Streaming", sounds: ["Airhorn", "Rimshot", "Intro"], soundsPlaying: [], macros: ["Start show", "End show"], macrosRunning: [],
  outputs: ["Desk", "Headphones"], outputNow: "Desk", renames: [], duck: true, replay: true, sound: { eq: {}, voice: {}, ab: {}, presets: [] },
  obs: { on: true, connected: true, live: false, recording: false, replay: true, scene: "Main", scenes: ["Main", "Starting soon", "Break"] },
};
const api = { "/api/state": phone, "/api/levels": { levels: { inputs: [[-14, -13], [-60, -60], [-60, -60], [-18, -16], [-24, -26]], outputs: [[-12, -10]] } }, "/api/apps": { apps: [] } };
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  if (path.startsWith("/api/")) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(api[path] || {})); return; }
  const file = path === "/phone" ? join(root, "src-tauri", "remote.html") : join(root, "src", path);
  try { res.setHeader("Content-Type", types[extname(file)] || "application/octet-stream"); res.end(readFileSync(file)); } catch { res.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const BASE = `http://127.0.0.1:${server.address().port}`;

const edge = spawn(process.env.EDGE || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ["--headless=new", "--remote-debugging-port=9346", `--user-data-dir=${profile}`, "--hide-scrollbars", "--mute-audio", "about:blank"], { stdio: "ignore", windowsHide: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
try {
  let page;
  for (let i = 0; i < 50 && !page; i++) {
    try { page = (await (await fetch("http://127.0.0.1:9346/json/list")).json()).find((t) => t.type === "page"); } catch { /* Edge is starting */ }
    if (!page) await sleep(200);
  }
  if (!page) throw new Error("Edge didn't start");
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));
  let id = 0;
  const waiting = new Map();
  ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  const send = (method, params = {}) => new Promise((ok, no) => { waiting.set(++id, (m) => (m.error ? no(new Error(m.error.message)) : ok(m.result))); ws.send(JSON.stringify({ id, method, params })); });
  const run = async (expression) => {
    const r = await send("Runtime.evaluate", { expression: `(async () => { ${expression} })()`, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  const size = (width, height, mobile = false) => send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile });
  // A picture of one element, as WebP.
  async function shot(name, selector) {
    const r = await run(`const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return [b.x, b.y, b.width, b.height];`);
    const clip = { x: Math.max(0, r[0]), y: Math.max(0, r[1]), width: r[2], height: Math.min(r[3], await run("return innerHeight;")), scale: 1 };
    const { data } = await send("Page.captureScreenshot", look ? { format: "png", clip } : { format: "webp", quality: 86, clip });
    writeFileSync(join(OUT, name + (look ? ".png" : ".webp")), Buffer.from(data, "base64"));
    console.log("wrote", name);
  }
  await send("Page.enable");
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const app = async (settings = {}) => {
    await size(1280, 900);
    await send("Page.navigate", { url: `${BASE}/index.html?edition=3` });
    await sleep(700);
    await run(`localStorage.setItem("sleekmeeter-preview-settings", JSON.stringify(${JSON.stringify({ theme: "graphite", usagePing: false, setupGuide: "done", streamDeckOffered: "x", language: "en", ...settings })}));`);
    await send("Page.navigate", { url: `${BASE}/index.html?edition=3` });
    await sleep(1800);
  };
  const pictures = look ? {
    apps: async () => { await app({ autoLevel: { on: true, target: -18, skip: [] }, discord: { on: true } }); await run(`openAppVolumes(); await new Promise(r => setTimeout(r, 900));`); await shot("apps", "#appsDlg"); },
    tone: async () => { await app(); await run(`openEq(chans.find(c => c.prefix === "Strip[0]")); await new Promise(r => setTimeout(r, 300)); $("#eqToneOpen").click(); $("#eqToneGo").click(); await new Promise(r => setTimeout(r, 4200));`); await shot("tone", "#eqDlg"); },
    remote: async () => { await app(); await run(`tourSetting("#remoteOn"); if (!$("#remoteOn").checked) $("#remoteOn").click(); await saveNow(); await refreshRemote(); $("#overlaySongOn").click(); $("#remoteQr").scrollIntoView({ block: "center" }); await new Promise(r => setTimeout(r, 400));`); await shot("remote", "#settingsDlg"); },
    news: async () => { await app(); await run(`$("#whatsNewBtn").click(); await new Promise(r => setTimeout(r, 400));`); await shot("news", "#whatsNewDlg"); },
    contrast: async () => {
      await app();
      await send("Emulation.setEmulatedMedia", { features: [{ name: "forced-colors", value: "active" }, { name: "prefers-reduced-motion", value: "reduce" }] });
      await sleep(400); await shot("contrast-mixer", "body");
      await run(`openAppVolumes(); await new Promise(r => setTimeout(r, 700)); $("#autoLevelOn").click();`); await shot("contrast-apps", "#appsDlg"); await run(`appsDlg.close();`);
      await run(`openEq(); await new Promise(r => setTimeout(r, 400));`); await shot("contrast-eq", "#eqDlg");
      await send("Emulation.setEmulatedMedia", { features: [] });
    },
  } : {
    equalizer: async () => {
      await app();
      await run(`openEq(chans.find(c => c.prefix === "Bus[0]")); await new Promise(r => setTimeout(r, 300)); const s = $("#eqPreset"); const o = [...s.options].find(o => /Footsteps/.test(o.textContent)); s.value = o.value; s.dispatchEvent(new Event("change")); await new Promise(r => setTimeout(r, 500)); document.activeElement.blur();`);
      await shot("equalizer", "#eqDlg");
    },
    macros: async () => {
      await app({ macros: [{ name: "Start show", steps: [{ action: "scene", target: "Streaming" }, { action: "obsstream", target: "start" }, { action: "wait", target: "5000" }, { action: "muteoff", target: "Strip[0]" }] }] });
      await run(`tourSetting("#macrosSection"); await new Promise(r => setTimeout(r, 500)); document.activeElement.blur();`);
      await shot("macros", "#macrosSection");
    },
    "obs-controls": async () => {
      await app({ obs: { on: true, host: "127.0.0.1", port: 4455 } });
      await run(`await saveNow(); await openObsControls(); await new Promise(r => setTimeout(r, 500)); document.activeElement.blur();`);
      await shot("obs-controls", "#obsDlg");
    },
    phone: async () => {
      await size(390, 780, true);
      await send("Page.navigate", { url: `${BASE}/phone?k=picture` });
      await sleep(1500);
      await shot("phone", "body");
    },
  };
  for (const [name, take] of Object.entries(pictures)) if (!only.length || only.includes(name)) await take();
} finally {
  ws?.close(); edge.kill(); server.close();
  await sleep(300);
  try { rmSync(profile, { recursive: true, force: true }); } catch { /* Edge still has it open */ }
}
