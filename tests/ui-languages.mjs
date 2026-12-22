// Every view of the mixer window in every language: anything still in English fails. It opens what
// tests/views.mjs lists (the mixer, menus, Settings sections and dialogs), so it finds text put
// together while the app runs, which scripts/i18n-check.mjs can't see in the code.
//   node tests/ui-languages.mjs [language ...] [--report]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { open, allViews } from './views.mjs';
import { endEdge } from './edge.mjs';

const args = process.argv.slice(2), report = args.includes('--report'), only = args.filter((a) => !a.startsWith('--'));
// The same in every language: brands, units, names of formats, and what the simulated PC calls things.
const SAME = readFileSync(resolve('tests/ui-languages-ignore.txt'), 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'))
  .map((l) => new RegExp(`^(?:${l})$`));
const root = resolve('src'), output = resolve('dist/ui-languages', `${Date.now()}-${process.pid}`);
mkdirSync(output, { recursive: true });
const server = createServer((req, res) => {
  const path = resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!path.startsWith(root + '\\') && !path.startsWith(root + '/')) { res.writeHead(403).end(); return; }
  try {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
    res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream');
    res.end(readFileSync(path));
  } catch { res.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const port = server.address().port, DEBUG_PORT = +process.env.LANGUAGES_PORT || 9341;
const edge = spawn(process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1280,800', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`)).json()).find(t => t.type === 'page'); } catch {}
    if (!target) await sleep(100);
  }
  assert(target, 'Headless Edge started');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(ok => socket.addEventListener('open', ok, { once: true }));
  let id = 0; const pending = new Map();
  socket.addEventListener('message', ({ data }) => {
    const v = JSON.parse(data);
    if (pending.has(v.id)) { const { ok, fail } = pending.get(v.id); pending.delete(v.id); v.error ? fail(v.error) : ok(v.result); }
  });
  const send = (method, params = {}) => new Promise((ok, fail) => { const n = ++id; pending.set(n, { ok, fail }); socket.send(JSON.stringify({ id: n, method, params })); });
  const run = async expression => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  const load = async (query) => {
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html?${query}` });
    for (let i = 0; i < 60 && !(await run(`typeof chans !== 'undefined' && chans.some(ch => ch.mixerEl)`).catch(() => false)); i++) await sleep(100);
    await sleep(400);
  };
  const prefs = (language) => run(`localStorage.setItem('sleekmeeter-preview-settings', JSON.stringify({usagePing:false,setupGuide:'done',language:${JSON.stringify(language)}})), 1`);
  await load('edition=3'); await prefs('en'); await load('edition=3');
  // The views are named by their English headings, so list them (and the order of the Settings
  // sections, which a language changes the names of) before translating.
  const { sections, views } = await allViews(run);
  const languages = only.length ? only : await run(`SleekI18n.languages().map(([c]) => c).filter(c => c !== 'en')`);
  const left = {};
  for (const lang of languages) {
    const found = new Map();
    const take = async (view) => { for (const s of await run(`SleekI18n.missing()`)) // A sentence with tags is listed whole and in pieces: the pieces say what's left.
      if (!s.includes('</') && !SAME.some((re) => re.test(s)) && !found.has(s)) found.set(s, view); };
    await prefs(lang);
    for (const edition of [3, 1]) {
      await load(`edition=${edition}`);
      const names = await run(`[...document.querySelectorAll('.settings-nav .btn')].map(b => (b.innerText || b.textContent).trim())`);
      for (const view of views) {
        const name = view.startsWith('settings:') ? 'settings:' + names[sections.indexOf(view.slice(9))] : view;
        await run(`(${open})(${JSON.stringify(name)})`).catch(() => null);
        await take(view);
      }
      // The channel panel, for one of each kind of channel, on every tab.
      await run(`document.querySelectorAll('dialog[open]').forEach(d => d.close())`);
      for (const key of ['strip-0', 'strip-5', 'strip-2', 'bus-0', 'bus-3'])
        for (const tab of ['routing', 'sound', 'apps', 'look']) {
          await run(`(() => { const c = chans.find(c => c.key === ${JSON.stringify(key)}); if (c) openDrawer(c, ${JSON.stringify(tab)}); return new Promise(ok => setTimeout(ok, 40)); })()`);
          await take(`channel ${key} · ${tab}`);
        }
    }
    await load('panel&edition=3'); await take('tray panel');
    await load('offline'); await take('offline');
    left[lang] = [...found].map(([s, view]) => `${lang} · ${view} · ${s}`);
    if (report) console.log(left[lang].join('\n'));
  }
  const all = Object.values(left).flat();
  if (!report) assert.deepEqual(all, [], `Still in English:\n  ${all.join('\n  ')}`);
  console.log(`${all.length ? all.length + ' left' : 'PASS'}: ${views.length} views and the channel panel in ${languages.length} languages.`);
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
