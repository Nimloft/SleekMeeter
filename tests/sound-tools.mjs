// 0.25: the equalizer, voice and effects, redo, renaming scenes and typed commands, against the simulator.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const root = resolve('src'), output = resolve('dist/sound-tools', String(Date.now()));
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
  ['--headless=new', '--remote-debugging-port=9342', `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9342/json/list')).json()).find(t => t.type === 'page'); } catch {}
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
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html?edition=3` });
  await sleep(1200);
  await run(`localStorage.setItem('sleekmeeter-preview-settings', JSON.stringify({usagePing:false,setupGuide:'done',theme:'clay',themeMotion:'off'})); window.beforeReload = true; location.reload()`);
  await waitFor(`!window.beforeReload && typeof settings !== 'undefined' && typeof chans !== 'undefined' && chans.some(ch => ch.mixerEl)`, 'Potato mixer loads');
  // Channels are sized once the fonts are in: don't measure or click before that.
  await run(`document.fonts.ready.then(() => new Promise(ok => setTimeout(ok, 500)))`);

  // Typing a level: right-click the fader, type, Enter. Nothing keeps a focus ring after it.
  const at = await run(`(() => { const el = chans[0].mixerEl.querySelector('[role=slider]'), r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; })()`);
  const mouse = (type, button = 'right') => send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button, clickCount: 1 });
  const key = async (k, code, modifiers = 0) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, code: k.length === 1 ? 'Key' + k.toUpperCase() : k, windowsVirtualKeyCode: code, modifiers, ...(k === 'Enter' && type === 'keyDown' ? { text: '\r' } : {}) }); };
  await mouse('mousePressed'); await mouse('mouseReleased');
  await waitFor(`document.activeElement === gainInput`, 'Right-clicking the fader opens the level field');
  await send('Input.insertText', { text: '-12' });
  await key('Enter', 13);
  await sleep(600);
  const ring = await run(`(() => { const el = document.activeElement, s = getComputedStyle(el); return { gain: chans[0].gain, on: el.className || el.tagName, ring: s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0 }; })()`);
  assert.equal(ring.gain, -12, 'The typed level is set');
  assert.equal(ring.ring, false, `No outline is left on ${ring.on}`);
  await run(`document.querySelector('#undoMixer').focus()`);
  await key('Tab', 9);
  assert.equal(await run(`getComputedStyle(document.activeElement).outlineStyle !== 'none'`), true, 'The keyboard still gets a focus outline');

  // Undo and redo, by button and by key.
  await run(`document.activeElement.blur(); document.querySelector('#undoMixer').click()`);
  await sleep(500);
  const undone = await run(`chans[0].gain`);
  assert.notEqual(undone, -12, 'Undo puts the level back');
  await key('y', 89, 2);
  await waitFor(`chans[0].gain === -12`, 'Ctrl+Y brings it back');
  assert.equal(await run(`document.querySelector('#redoMixer').disabled`), true);
  await run(`openDrawer(chans[0], 'sound'); (() => { const el = document.querySelector('#fComp'); el.value = 6; el.dispatchEvent(new Event('input')); el.dispatchEvent(new Event('change')); })()`);
  await sleep(300);
  assert.equal(await run(`chans[0].data.comp`), 6);
  await run(`document.querySelector('#undoMixer').click()`);
  await waitFor(`chans[0].data.comp !== 6`, 'Undo covers a slider in the channel panel');
  await run(`closeDrawer?.()`);

  // The equalizer: one change goes to every speaker, presets save and load, and the window puts it back.
  await run(`openEq(chans.find(c => c.prefix === 'Bus[0]'))`);
  await waitFor(`!!eqNow`, 'The EQ is read');
  await run(`eqSetBand(2, { gain: 6, f: 1000, q: 1 }); eqFlush()`);
  assert.deepEqual(await run(`engine.getFloats(['Bus[0].EQ.channel[0].cell[2].gain','Bus[0].EQ.channel[7].cell[2].gain','Bus[0].EQ.channel[0].cell[1].gain'])`), [6, 6, 0]);
  assert.ok(await run(`Math.abs(eqBandDb({ on: true, type: 0, f: 1000, gain: 6, q: 1 }, 1000) - 6) < 0.01 && Math.abs(eqBandDb({ on: true, type: 3, f: 1000, gain: 0, q: 5 }, 1000) + 3.01) < 0.05 && eqBandDb({ on: true, type: 1, f: 1000, gain: 0, q: 5 }, 1000) < -60 && Math.abs(eqBandDb({ on: true, type: 5, f: 1000, gain: 6, q: 1 }, 20) - 6) < 0.1 && Math.abs(eqBandDb({ on: true, type: 6, f: 1000, gain: 6, q: 1 }, 20000) - 6) < 0.1`), 'The curve of each kind of band');
  await run(`document.querySelector('#eqSave').click(); document.querySelector('#eqName').value = 'Test'; document.querySelector('#eqSaveGo').click(); document.querySelector('#eqRevert').click(); eqFlush()`);
  assert.deepEqual(await run(`engine.getFloats(['Bus[0].EQ.channel[3].cell[2].gain'])`), [0]);
  await run(`(() => { const s = document.querySelector('#eqPreset'); s.value = 'mine:Test'; s.dispatchEvent(new Event('change')); return eqFlush(); })()`);
  assert.deepEqual(await run(`engine.getFloats(['Bus[0].EQ.channel[3].cell[2].gain', 'Bus[0].EQ.on'])`), [6, 1]);
  const parsed = await run(`eqParse('Preamp: -6.2 dB\\nFilter 1: ON PK Fc 105 Hz Gain -5.4 dB Q 0.30\\nFilter 2: OFF PK Fc 50 Hz Gain 3 dB Q 1\\nFilter 3: ON LSC Fc 1.5 kHz Gain 14 dB Q 1.1\\nFilter 4: ON XX Fc 10 Hz')`);
  assert.deepEqual([parsed.trim, parsed.raised, parsed.cut, parsed.skipped, parsed.bands.map(b => [b.type, b.f, b.gain, b.q])], [-6.2, 1, 1, 1, [[0, 105, -5.4, 1], [5, 1500, 12, 1]]]);
  // Bands sound as measured on a real Voicemeeter Potato 3.1.3.4, in dB at 250, 500, 707, 1000, 2000 and
  // 4000 Hz: wider than their Q says. Other equalizers' filters keep their shape on the way in and out.
  const measured = [[0, 12, 1, [6.3, 10.2, 11.5, 12, 10.2, 6.1]], [0, 6, 1, [2.2, 4.6, 5.6, 6, 4.6, 2]], [0, -12, 4, [-1, -3.9, -7.7, -12, -3.9, -1.1]], [0, -6, 8, [-0.1, -0.3, -1.2, -6, -0.4, -0.1]],
    [1, 0, 2, [-0.3, -1.6, -4.7, null, -1.6, -0.6]], [2, 0, 1, [-6.6, -1.9, -0.5, 0, -2, -6.7]], [2, 0, 4, [-17.6, -10, -4.8, 0, -10.1, -17.9]],
    [5, 12, 1, [11.9, 11.1, 9.3, 6, 0.9, -0.2]], [5, 12, 4, [11.9, 11.1, 9.3, 6, 0.9, -0.2]], [6, -12, 2, [-0.1, -0.9, -2.7, -6, -11.1, -12.2]]];
  const worst = await run(`Math.max(...${JSON.stringify(measured)}.flatMap(([type, gain, q, db]) => [250, 500, 707, 1000, 2000, 4000].map((hz, i) => db[i] === null ? 0 : Math.abs(eqBandDb({ on: true, type, f: 1000, gain, q }, hz) - db[i]))))`);
  assert.ok(worst < 0.6, `The curve is what Voicemeeter plays (${worst} dB off)`);
  const same = await run(`(() => { const text = 'Filter 1: ON PK Fc 1000 Hz Gain -6.0 dB Q 1.40\\nFilter 2: ON LSC Fc 105 Hz Gain 5.0 dB Q 0.71'; const b = eqParse(text).bands; return [eqExport(b, 0), eqBandDb(b[0], 2000), eqBandDb({ on: true, type: 0, f: 1000, gain: -6, q: 1 }, 2000, 1.4)]; })()`);
  assert.equal(same[0], 'Preamp: 0.0 dB\nFilter 1: ON PK Fc 1000 Hz Gain -6.0 dB Q 1.40\nFilter 2: ON LSC Fc 105 Hz Gain 5.0 dB Q 0.71');
  assert.ok(Math.abs(same[1] - same[2]) < 0.05, `${same}`);
  await run(`eqDlg.close()`);

  // Voice and effects.
  await run(`openVoice()`);
  await sleep(300);
  await run(`document.querySelector('[data-voice=deep]').click()`);
  await sleep(300);
  assert.deepEqual(await run(`engine.getFloats([voiceWhich.value + '.Pitch.On', voiceWhich.value + '.Pitch.PitchValue'])`), [1, -4]);
  await run(`voiceDlg.close()`);

  // Renaming a scene follows into what loads it. Updating a partial scene keeps its scope.
  const renamed = await run(`(async () => {
    settings.hotkeys = [{ keys: 'Ctrl+1', action: 'scene', target: 'Gaming' }, { keys: 'Ctrl+2', action: 'mute', target: 'Gaming' }];
    settings.sceneRules = [{ app: 'a.exe', scene: 'Gaming', restore: 'Streaming' }];
    const to = await engine.renameScene('Gaming', 'Playing');
    renameEverywhere('scene', 'Gaming', to);
    const scope = { channels: ['Strip[0]'], levels: true, mutes: false, routes: false, micProcessing: false, busModes: false };
    await engine.saveScene('Partial', scope);
    await updateScene('Partial');
    const after = await engine.scenePreview('Partial');
    return [(await engine.listScenes()).includes('Playing'), settings.hotkeys.map(h => h.target), settings.sceneRules[0].scene, !!after.partial, after.scope?.channels];
  })()`);
  assert.deepEqual(renamed, [true, ['Playing', 'Gaming'], 'Playing', true, ['Strip[0]']]);

  // Typed commands.
  const typed = await run(`['mic -10', 'mute mic', 'unsolo mic', 'zzz -4', 'mute zzz'].map(q => quickCommands(q).map(a => a[0])[0] || '')`);
  assert.deepEqual(typed, ['Set Mic to −10.0 dB', 'Mute Mic', 'Turn off Solo on Mic', '', '']);
  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log('PASS: typed levels leave no outline, undo and redo, equalizer, voice and effects, scene renaming and updating, and typed commands.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
