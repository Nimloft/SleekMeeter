// A page of src/ in headless Edge, with the bundled simulator, for the tests that need one.
//   const p = await openPage('name', 9360); await p.run('settings.theme'); await p.close();
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' };
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** `answer(url, req)` may serve a request itself: { type, body, status }, or a promise of one. */
export async function openPage(name, debugPort, { path = 'index.html?edition=3', settings, size = [1440, 1000], answer, ready = 'typeof chans !== "undefined" && chans.some((c) => c.mixerEl)' } = {}) {
  const root = resolve('src'), output = resolve('dist', name, `${Date.now()}-${process.pid}`);
  mkdirSync(output, { recursive: true });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const own = answer && await answer(url, req);
    if (own) { res.writeHead(own.status || 200, { 'Content-Type': own.type || 'application/json' }); res.end(typeof own.body === 'string' || Buffer.isBuffer(own.body) ? own.body : JSON.stringify(own.body ?? {})); return; }
    const file = resolve(root, '.' + url.pathname);
    if (!file.startsWith(root + '\\')) { res.writeHead(403).end(); return; }
    try { const body = readFileSync(file); res.setHeader('Content-Type', TYPES[extname(file)] || 'application/octet-stream'); res.end(body); } catch { res.writeHead(404).end(); }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const edge = spawn(process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${output}/profile`, '--mute-audio', `--window-size=${size.join(',')}`, 'about:blank'],
    { stdio: 'ignore', windowsHide: true });
  let socket;
  const close = async () => { try { socket?.close(); } catch {} await endEdge(edge, `${output}/profile`); server.close(); };
  try {
    let target;
    for (let i = 0; i < 100 && !target; i++) {
      try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find((t) => t.type === 'page'); } catch {}
      if (!target) await sleep(100);
    }
    assert(target, 'Headless Edge started');
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok) => socket.addEventListener('open', ok, { once: true }));
    let id = 0;
    const pending = new Map(), errors = [];
    socket.addEventListener('message', ({ data }) => {
      const v = JSON.parse(data);
      if (v.method === 'Runtime.exceptionThrown') errors.push(v.params.exceptionDetails.exception?.description || v.params.exceptionDetails.text);
      if (pending.has(v.id)) { const { ok, fail } = pending.get(v.id); pending.delete(v.id); v.error ? fail(new Error(v.error.message)) : ok(v.result); }
    });
    const send = (method, params = {}) => new Promise((ok, fail) => { const n = ++id; pending.set(n, { ok, fail }); socket.send(JSON.stringify({ id: n, method, params })); });
    const run = async (expression) => {
      const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const waitFor = async (expression, message = expression, ms = 8000) => {
      for (const end = Date.now() + ms; Date.now() < end;) { if (await run(expression)) return; await sleep(60); }
      assert.fail(`Timed out: ${message}`);
    };
    const shot = async (file) => { const at = `${output}/${file}.png`; writeFileSync(at, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); return at; };
    const resize = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile });
    await send('Runtime.enable'); await send('Page.enable');
    await resize(...size);
    const go = async (to, until = ready) => { await send('Page.navigate', { url: `${origin}/${to}` }); await waitFor(`document.readyState === 'complete' && (${until})`, `${to} loaded`, 15000); };
    if (path) {
      if (settings !== false) await send('Page.addScriptToEvaluateOnNewDocument', { source: `if (!localStorage.getItem('sleekmeeter-preview-settings')) localStorage.setItem('sleekmeeter-preview-settings', ${JSON.stringify(JSON.stringify({ usagePing: false, setupGuide: 'done', theme: 'graphite', themeMotion: 'off', ...settings }))});` });
      await go(path);
      await run('document.fonts.ready.then(() => new Promise((ok) => setTimeout(ok, 300)))');
    }
    return { run, send, shot, waitFor, resize, go, errors, origin, output, close };
  } catch (e) { await close(); throw e; }
}
