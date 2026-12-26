// The padlock (nothing real clicks do gets through, what a Stream Deck key or shortcut starts does)
// and the window that stays in place.
//   node tests/lock.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const root = resolve('src'), output = resolve('dist/lock', String(Date.now()));
mkdirSync(output, { recursive: true });
const server = createServer((req, res) => {
  const path = resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!path.startsWith(root + '\\')) { res.writeHead(403).end(); return; }
  try {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
    res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream');
    res.end(readFileSync(path));
  } catch { res.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;
const edge = spawn(process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ['--headless=new', '--remote-debugging-port=9345', `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9345/json/list')).json()).find(t => t.type === 'page'); } catch {}
    if (!target) await sleep(100);
  }
  assert(target, 'Headless Edge started');
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(ok => socket.addEventListener('open', ok, { once: true }));
  let id = 0;
  const pending = new Map(), errors = [];
  socket.addEventListener('message', ({ data }) => {
    const value = JSON.parse(data);
    if (value.method === 'Runtime.exceptionThrown') errors.push(value.params.exceptionDetails.exception?.description || value.params.exceptionDetails.text);
    if (pending.has(value.id)) { const { ok, fail } = pending.get(value.id); pending.delete(value.id); value.error ? fail(value.error) : ok(value.result); }
  });
  const send = (method, params = {}) => new Promise((ok, fail) => {
    const n = ++id; pending.set(n, { ok, fail }); socket.send(JSON.stringify({ id: n, method, params }));
  });
  const run = async expression => {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text);
    return result.result.value;
  };
  const shot = async name => writeFileSync(`${output}/${name}.png`, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
  const waitFor = async (expression, message) => {
    for (let i = 0; i < 50; i++) {
      if (await run(expression)) return;
      await sleep(100);
    }
    assert.fail(message);
  };
  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html?edition=3&chrome` });
  await sleep(1200);
  await run(`localStorage.setItem('sleekmeeter-preview-settings', JSON.stringify({usagePing:false,setupGuide:'done',theme:'clay',themeMotion:'off'})); window.beforeReload = true; location.reload()`);
  await waitFor(`!window.beforeReload && typeof settings !== 'undefined' && typeof chans !== 'undefined' && chans.some(ch => ch.mixerEl)`, 'Potato mixer loads');
  // Channels are sized once the fonts are in: don't measure or click before that.
  await run(`document.fonts.ready.then(() => new Promise(ok => setTimeout(ok, 500)))`);

  const mouse = (type, [x, y], extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
  const click = async (at, extra) => { await mouse('mousePressed', at, extra); await mouse('mouseReleased', at, extra); await sleep(60); };
  const key = async (k, code, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, windowsVirtualKeyCode: code, modifiers }); await sleep(60); };
  const at = (js) => run(`(() => { const r = (${js}).getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const lock = await at('lockBtn'), mute = await at("chans[0].mixerEl.querySelector('.mute')"), fader = await at("chans[0].mixerEl.querySelector('[role=slider]')"), gear = await at("$('#settingsBtn')");
  const state = () => run(`({ locked: settings.uiLocked, mute: chans[0].mixerEl.querySelector('.mute').getAttribute('aria-pressed'), gain: chans[0].gain, dialog: document.querySelector('dialog[open]')?.id || '', edit: document.activeElement === gainInput, menu: !moreMenu.hidden })`);

  const before = await state();
  await click(mute);
  assert.notEqual((await state()).mute, before.mute, 'Mute works while unlocked');
  await click(mute);
  await click(lock);
  const start = await state();
  assert.equal(start.locked, true, 'One click locks');
  // Everything a hand could do by accident.
  await click(mute);
  await mouse('mousePressed', fader); await mouse('mouseMoved', [fader[0], fader[1] + 80]); await mouse('mouseReleased', [fader[0], fader[1] + 80]);
  await click(fader, { clickCount: 2 });
  await click(fader, { button: 'right' });
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: fader[0], y: fader[1], deltaX: 0, deltaY: 120 });
  await click(gear);
  await key('k', 75, 2); await key('z', 90, 2);
  await run(`chans[0].mixerEl.querySelector('.mute').focus()`); await key('Enter', 13);
  await run(`chans[0].mixerEl.querySelector('[role=slider]').focus()`); await key('ArrowDown', 40);
  await sleep(300);
  assert.deepEqual(await state(), start, 'Nothing changes while locked');
  await shot('locked');
  // What a Stream Deck key, a shortcut or the phone starts still runs, and its window can be used.
  await run(`sendFloat('Strip[0].Mute', 1)`);
  await waitFor(`chans[0].mixerEl.querySelector('.mute').getAttribute('aria-pressed') === 'true'`, 'Changes from elsewhere still show');
  await run(`$('#soundsBtn').click()`);
  await waitFor(`!!document.querySelector('dialog[open]')`, 'A key can still open a window');
  await click(await at("document.querySelector('dialog[open] .dlg-head button:last-of-type')"));
  assert.equal((await state()).dialog, '', 'That window can be closed');
  // A stray click on the padlock doesn't unlock it, a hold does.
  await click(lock);
  assert.equal((await state()).locked, true, 'A short click stays locked');
  await mouse('mousePressed', lock); await sleep(900); await mouse('mouseReleased', lock); await sleep(60);
  assert.equal((await state()).locked, false, 'Holding unlocks, and letting go does not lock again');
  await click(lock); await run('lockBtn.focus()');
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  assert.equal((await state()).locked, false, 'Enter unlocks from the keyboard');

  // It stays locked after a restart, in mini mode too.
  await click(lock); await run('saveNow()'); await run('location.reload()'); await sleep(300);
  await waitFor(`typeof chans !== 'undefined' && chans.some(ch => ch.mixerEl)`, 'Loads again');
  assert.equal(await run(`document.body.classList.contains('ui-locked') && lockBtn.getAttribute('aria-pressed')`), 'true');
  await run('setUiLock(false); setMini(true, false)');
  assert(await run('lockBtn.offsetWidth > 0'), 'The padlock is there in mini mode');
  await run('setMini(false, false)');

  // The window that stays put.
  assert(await run(`$('#wcMax').offsetWidth > 0`));
  await run(`menuAction('fixwindow')`);
  const fixed = await run(`({ on: settings.windowFixed, max: $('#wcMax').offsetWidth, menu: $('#moreMenu [data-action="fixwindow"]').getAttribute('aria-checked'), box: $('#setWindowFixed').checked })`);
  assert.deepEqual(fixed, { on: true, max: 0, menu: 'true', box: true });
  await run(`menuAction('fixwindow')`);
  assert.equal(await run('settings.windowFixed'), false);
  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log('PASS: the padlock stops clicks, drags, the wheel and keys, lets keys and remotes through, unlocks with a hold, and the window can be kept in place.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
