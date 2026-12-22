// The Stream Deck plugin's settings panel: every action's settings draw without errors, and
// everything on them has a translation. `--list` prints what's missing instead of failing.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const plugin = resolve('streamdeck/com.nimloft.sleekmeeter.sdPlugin'), output = resolve('dist/streamdeck-ui', String(Date.now()));
mkdirSync(output, { recursive: true });
const actions = JSON.parse(readFileSync(`${plugin}/manifest.json`, 'utf8')).Actions.map(a => a.UUID.split('.').pop());
const server = createServer((req, res) => {
  const file = new URL(req.url, 'http://localhost').pathname;
  try { res.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : 'text/html'); res.end(readFileSync(`${plugin}/ui${file}`)); }
  catch { res.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const edge = spawn(process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ['--headless=new', '--remote-debugging-port=9344', `--user-data-dir=${output}/profile`, 'about:blank'], { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 80 && !target; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9344/json/list')).json()).find(t => t.type === 'page'); } catch {}
    if (!target) await sleep(100);
  }
  assert(target, 'Headless Edge started');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(ok => socket.addEventListener('open', ok, { once: true }));
  let id = 0;
  const pending = new Map(), errors = [];
  socket.addEventListener('message', ({ data }) => {
    const m = JSON.parse(data);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    pending.get(m.id)?.(m); pending.delete(m.id);
  });
  const send = (method, params = {}) => new Promise(ok => { pending.set(++id, ok); socket.send(JSON.stringify({ id, method, params })); });
  const run = async expression => {
    const { result } = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/pi.html` });
  for (let i = 0; i < 50 && !(await run(`typeof buildFields === 'function'`).catch(() => false)); i++) await sleep(100);
  const missing = await run(`(async () => {
    const all = {}, tick = () => new Promise(ok => setTimeout(ok, 0));
    for (const code of ['de', 'fr', 'es', 'ja']) {
      SleekI18n.use(code);
      const found = new Set();
      lists = { status: 'ok', strips: [{ key: 'Strip[0]', name: 'Solo' }], buses: [{ key: 'Bus[0]', name: 'Desk' }], scenes: ['Evening'], sounds: ['Horn'], macros: ['Go'], outputs: ['Couch'],
        obsScenes: ['Cam'], apps: [{ exe: 'x.exe', name: 'Xapp' }], themes: [], busModes: [['Amix', 'Mix down A'], ['UpMix41', 'Up mix 4.1']], sound: { eq: { 'Bus[0]': true }, voice: { 'Strip[0]': true }, presets: ['Flat one'] } };
      keepNames();
      for (action of ${JSON.stringify(actions)}) for (settings of [{}, { mode: 'set', what: 'preset' }, { mode: 'game', what: 'stream' }, { what: 'replay', exe: 'gone.exe', appName: 'Xapp' }]) {
        buildFields(); await tick();
        if (code === 'de' && action === 'mute' && document.querySelector('option[value="Strip[0]"]').textContent !== 'Solo') found.add('A channel name was translated');
        SleekI18n.missing().forEach(m => found.add(m));
      }
      for (const s of ['ok', 'novm', 'key', 'offline']) { lists.status = s; showStatus(); await tick(); SleekI18n.missing().forEach(m => found.add(m)); }
      all[code] = [...found].filter(s => !/^(https?:.*|Bus|OBS|Spotify desktop|EQ|Xapp|(Only on )?[AB]\\d)$/.test(s));
    }
    return all;
  })()`);
  if (process.argv.includes('--list')) console.log(missing.de.join('\n'));
  else for (const [code, list] of Object.entries(missing)) assert.deepEqual(list, [], `Everything in the panel is translated (${code})`);
  assert.deepEqual(errors, [], 'No errors in the panel');
  if (!process.argv.includes('--list')) console.log(`PASS: the Stream Deck settings of ${actions.length} actions, in four languages.`);
} finally {
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
