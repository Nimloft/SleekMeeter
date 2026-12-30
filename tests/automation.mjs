// 0.25: macros, shortcuts with levels, rules, OBS, sounds, replays, headphone EQ and the phone page, against the simulator.
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const root = resolve('src'), output = resolve('dist/automation', String(Date.now()));
mkdirSync(output, { recursive: true });
// The phone page talks to a PC that isn't there: a fixed state, and a list of what it was asked to do.
const asked = [];
const phone = {
  edition: 3, connected: true, brb: false, brbSet: true, scene: 'Gaming', scenes: ['Gaming', 'Late night'], sounds: ['Horn'], soundsPlaying: ['Horn'],
  macros: ['Start show'], macrosRunning: [], outputs: ['Desk', 'Headphones'], outputNow: 'Desk', renames: [], duck: true, replay: true,
  strips: [{ key: 'Strip[0]', name: 'Mic', gain: -3, mute: false, solo: false, a: [true, false], b: [true] }, { key: 'Strip[1]', name: 'Game with a really long name that has to be cut', gain: 0, mute: true, solo: true, a: [true, true], b: [false] }],
  buses: [{ key: 'Bus[0]', name: 'Headphones', gain: 0, mute: false, mode: 'normal' }],
  autoUpmix: { available: true, on: false, bus: '', mode: 'UpMix41' }, micFx: { 'Strip[0]': { on: true } }, musicGuardSet: true, musicGuard: false,
  sound: { eq: { 'Bus[0]': true, 'Strip[0]': false }, ab: { 'Bus[0]': 'A' }, voice: {}, presets: ['Night'] }, discord: { ready: true, mute: false },
  loudness: { running: true, integrated: -15.2, target: -14 }, obs: { on: true, connected: true, live: true, recording: false, replay: true, scene: 'Game', scenes: ['Game', 'Break'] },
};
phone.media = { song: { title: 'Night Drive', artist: 'The Band' } };
phone.sleep = { on: true, left: 700, minutes: 30, fading: false };
// The guest address: only what was switched on (remote.rs, guest_json).
const guestState = { guest: true, connected: true, strips: [{ key: 'Strip[4]', name: 'Music', gain: -6, mute: false }], buses: [], sounds: ['Horn'], soundsPlaying: [], media: { song: null } };
const phoneApi = { '/api/state': phone, '/api/levels': { levels: { inputs: [[-20, -18], [-60, -60]], outputs: [[-12, -10]] } },
  '/api/apps': { apps: [{ exe: 'spotify.exe', name: 'Spotify', volume: 60, mute: false }] },
  '/api/golive': { items: [{ state: 'ok', label: 'Mic', detail: 'Working' }, { state: 'bad', label: 'Stream', detail: 'No sound' }] } };
const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost').pathname;
  if (url === '/phone') { res.setHeader('Content-Type', 'text/html'); res.end(readFileSync('src-tauri/remote.html')); return; }
  if (url.startsWith('/api/')) {
    res.setHeader('Content-Type', 'application/json');
    const guest = req.headers['x-key'] === 'guest';
    if (req.headers['x-key'] !== 'test' && !guest) { res.writeHead(401).end('{}'); return; }
    if (guest && req.method === 'GET') {
      if (url === '/api/state') { res.end(JSON.stringify(guestState)); return; }
      if (url !== '/api/manifest') asked.push([url, 'not for guests']);
      res.writeHead(400).end('{}'); return;
    }
    if (req.method === 'GET') { res.end(JSON.stringify(phoneApi[url] || {})); return; }
    let body = '';
    req.on('data', d => { body += d; }).on('end', () => { asked.push([url, JSON.parse(body)]); res.end('{}'); });
    return;
  }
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
  ['--headless=new', '--remote-debugging-port=9343', `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9343/json/list')).json()).find(t => t.type === 'page'); } catch {}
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

  // A macro: made, given steps with a level and a wait, renamed, run.
  await run(`openSettings?.(); document.querySelector('#addMacro').click()`);
  const macro = await run(`(async () => {
    const card = () => document.querySelector('#macroList .macro');
    [...card().querySelectorAll('button')].find(b => b.textContent === 'Add a step').click();
    const step = () => [...card().querySelectorAll('.macro-step')].pop();
    const act = step().querySelector('select');
    act.value = 'level'; act.dispatchEvent(new Event('change'));
    const num = step().querySelector('input[type=number]');
    num.value = '-9.5'; num.dispatchEvent(new Event('change', { bubbles: true }));
    settings.hotkeys = [{ keys: 'Ctrl+1', action: 'macro', target: 'Macro 1' }];
    const name = card().querySelector('.macro-head input');
    name.value = 'Start show'; name.dispatchEvent(new Event('change'));
    await saveNow();
    card().querySelector('.macro-run').click();
    await new Promise(ok => setTimeout(ok, 100));
    return { macro: settings.macros[0], key: settings.hotkeys[0].target, renames: settings.renames, run: card().querySelector('.macro-run').textContent };
  })()`);
  assert.deepEqual(macro.macro, { name: 'Start show', steps: [{ action: 'mute', target: 'Strip[0]' }, { action: 'wait', target: '1000' }, { action: 'level', target: 'Strip[0]:-9.5' }] });
  assert.equal(macro.key, 'Start show', 'Shortcuts follow a renamed macro');
  assert.deepEqual(macro.renames, [{ kind: 'macro', from: 'Macro 1', to: 'Start show' }], 'The Stream Deck and phones are told');
  assert.equal(macro.run, 'Stop');

  // Renaming twice, then making something new under the first name: the old name is its own again.
  assert.deepEqual(await run(`(() => {
    settings.renames = []; settings.sceneRules = [{ when: 'time', from: '20:00', to: '23:00', scene: 'A', restore: 'A', macro: 'Start show' }];
    settings.macros.push({ name: 'Other', steps: [{ action: 'scene', target: 'A' }] });
    renameEverywhere('scene', 'A', 'B'); renameEverywhere('scene', 'B', 'C');
    const chain = settings.renames.map(r => r.from + r.to);
    nameTaken('scene', 'A');
    return [chain, settings.renames.map(r => r.from + r.to), settings.sceneRules[0].scene, settings.sceneRules[0].restore, settings.macros[1].steps[0].target];
  })()`), [['AB', 'BC'], ['BC'], 'C', 'C', 'C']);

  // Every kind of rule draws, and choosing another kind swaps its boxes.
  assert.deepEqual(await run(`(async () => {
    settings.sceneRules = ['', 'device', 'time', 'discord', 'live', 'recording'].map(when => ({ when, scene: '' }));
    await renderRules();
    const rows = [...document.querySelectorAll('#ruleList .rule-wrap')], days = rows[2].querySelectorAll('.rule-days button');
    days[0].click();
    const when = rows[0].querySelector('.rule-when select');
    when.value = 'time'; when.dispatchEvent(new Event('change'));
    return [rows.length, days.length, settings.sceneRules[2].days, rows[0].querySelectorAll('input[type=time]').length];
  })()`), [6, 7, [0, 2, 3, 4, 5, 6], 2]);

  // Headphones with more filters than Voicemeeter has bands are fitted closely enough.
  const fit = await run(`(async () => { const g = eqParse(await engine.headphonesEq('x')); return [g.bands.length, g.off, g.bands.every(b => b.gain >= -36 && b.gain <= 18 && b.q > 0 && b.f >= 20 && b.f <= 20000)]; })()`);
  assert(fit[0] === 6 && fit[1] < 3.5 && fit[2], `10 filters fit in 6 bands (${fit})`);

  // OBS: a click on a scene switches it. A replay is held, trimmed and saved under a name.
  assert.equal(await run(`(async () => {
    settings.obs = { ...settings.obs, on: true }; await saveNow(); await openObsControls();
    await engine.obsControl('obsscene', 'Break'); const now = (await engine.obsStatus()).scene; obsDlg.close(); return now;
  })()`), 'Break');
  assert.equal(await run(`(async () => { settings.replay = { ...settings.replay, on: true }; await saveNow(); await openReplay(); const open = replayDlg.open && document.querySelector('#replayDlg canvas, #replayDlg svg') !== null; replayDlg.close(); return open; })()`), true);
  await shot('app');

  // Loudness between apps: the switch shows its options and a button per app that leaves it out.
  assert.deepEqual(await run(`(async () => {
    openAppVolumes(); await new Promise(ok => setTimeout(ok, 400));
    const level = document.querySelector('.app-row:not(.call-row) .app-level'), hidden = level.hidden;
    document.querySelector('#autoLevelOn').click();
    const shown = !level.hidden && !document.querySelector('#autoLevelOpts').hidden;
    level.click(); const skipped = settings.autoLevel.skip.length;
    level.click(); const back = settings.autoLevel.skip.length;
    appsDlg.close(); return [hidden, shown, settings.autoLevel.on, skipped, back];
  })()`), [true, true, true, 1, 0]);

  // Match my voice: a boomy, dull voice gets less low end and more highs, gently, and undo works.
  const tone = await run(`(async () => {
    openEq(chans.find(c => c.prefix === 'Strip[0]')); await new Promise(ok => setTimeout(ok, 300));
    const before = JSON.stringify(eqShown().bands);
    document.querySelector('#eqToneOpen').click(); document.querySelector('#eqToneGo').click();
    for (let i = 0; i < 50 && !toneHeard; i++) await new Promise(ok => setTimeout(ok, 100));
    const bands = eqShown().bands.map(b => ({ type: b.type, f: b.f, gain: b.gain })), at = hz => eqShown().bands.reduce((s, b) => s + eqBandDb(b, hz), 0);
    const curve = [at(170), at(6000)];
    const natural = JSON.stringify(eqShown().bands);
    const kind = document.querySelector('#eqToneKind'); kind.value = 'broadcast'; kind.dispatchEvent(new Event('change'));
    const changed = JSON.stringify(eqShown().bands) !== natural;
    await eqFlush(); eqDlg.close();
    return { same: JSON.stringify(eqShown?.()?.bands ?? '') === before, bands, curve, changed, hint: toneTimer, where: eqWhich.value };
  })()`);
  assert(tone.bands.length === 6 && tone.curve[0] < -1 && tone.curve[1] > 1 && tone.bands.every(b => Math.abs(b.gain) <= 8), `A gentle correction (${JSON.stringify(tone)})`);
  assert.equal(tone.where, 'Strip[0]');
  assert(tone.changed && !tone.same && !tone.hint, 'Another sound changes the EQ, and listening has stopped');

  // The song on the overlay, the QR code and the tray's words.
  assert.deepEqual(await run(`(async () => {
    openSettings('controls'); document.querySelector('#remoteOn').checked || document.querySelector('#remoteOn').click();
    await saveNow(); await refreshRemote();
    const row = document.querySelector('#overlaySongBrowsersRow'), was = row.hidden;
    document.querySelector('#overlaySongOn').click();
    const paths = document.querySelectorAll('#remoteQr svg path').length;
    settingsDlg.close();
    return [was, row.hidden, settings.overlaySong.on, paths, qrMatrix('x'.repeat(107)), trayWords().length];
  })()`), [true, false, true, 1, null, 3]);

  // The tour in What's new opens every feature on top of the notes.
  assert.deepEqual(await run(`(async () => {
    const out = [];
    document.querySelector('#whatsNewBtn').click(); await new Promise(ok => setTimeout(ok, 200));
    for (const b of document.querySelectorAll('.tour-item')) {
      const before = document.querySelectorAll('dialog[open]').length;
      b.click(); await new Promise(ok => setTimeout(ok, 250));
      const open = [...document.querySelectorAll('dialog[open]')].filter(d => d.id !== 'whatsNewDlg');
      // The right-click menu isn't a window: it opens on the mixer itself.
      const menu = /^Right-click/.test(b.textContent) && !chanMenu.hidden;
      if ((!open.length && !menu) || (/^Match/.test(b.textContent) && (eqWhich.value !== 'Strip[0]' || $('#eqTone').hidden))) out.push(b.textContent);
      open.forEach(d => d.close());
    }
    const n = document.querySelectorAll('.tour-item').length; whatsNewDlg.close(); return [n, out];
  })()`), [18, []]);

  // The phone page.
  await send('Emulation.setDeviceMetricsOverride', { width: 375, height: 760, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/phone?k=test` });
  await waitFor(`document.querySelectorAll('#tab-mix .card').length === 3`, 'The phone page shows every channel');
  const tap = async (tab, text) => { await run(`[...document.querySelectorAll('#tab-${tab} button')].find(b => b.textContent === ${JSON.stringify(text)}).click()`); await sleep(150); };
  const last = () => asked.at(-1)[1];
  assert.equal(await run('location.search'), '', 'The key leaves the address bar');
  for (const tab of ['mix', 'play', 'apps', 'eq', 'live']) {
    await run(`document.querySelector('#tabs [data-tab=${tab}]').click()`);
    await sleep(350);
    assert.equal(await run('document.documentElement.scrollWidth <= innerWidth'), true, `Nothing is wider than the phone (${tab})`);
    await shot(`phone-${tab}`);
  }
  await tap('mix', 'Solo'); assert.deepEqual(last(), { action: 'solo', target: 'Strip[0]' });
  await tap('mix', 'B1'); assert.deepEqual(last(), { action: 'route', target: 'Strip[0].B1' });
  await run(`(() => { document.querySelector('[data-tab="mix"]').click(); const s = document.querySelector('#tab-mix .fader'), r = s.getBoundingClientRect(), at = (type, x) => s.dispatchEvent(new PointerEvent(type, { pointerId: 1, clientX: x, clientY: r.top + 20, bubbles: true })); s.setPointerCapture = () => {}; const from = +s.getAttribute('aria-valuenow'); at('pointerdown', 100); at('pointermove', 100 + (-12 - from) / 72 * (r.width - 30)); at('pointerup', 100); })()`); await sleep(200);
  assert.deepEqual(asked.at(-1), ['/api/gain', { key: 'Strip[0]', db: -12 }]);
  await tap('play', 'Start show'); assert.deepEqual(last(), { action: 'macro', target: 'Start show' });
  await tap('play', 'Horn'); assert.deepEqual(last(), { action: 'soundstopone', target: 'Horn' }, 'A sound that is playing stops');
  await tap('eq', 'Night'); assert.deepEqual(last(), { action: 'eqpreset', target: 'Bus[0]:Night' });
  await tap('live', 'Break'); assert.deepEqual(last(), { action: 'obsscene', target: 'Break' });
  await tap('play', 'Play or pause'); assert.deepEqual(last(), { action: 'mediatoggle', target: '' });
  await tap('play', 'Stop: 12 min left'); assert.deepEqual(last(), { action: 'sleeptimer', target: '' });
  assert.equal(await run(`document.querySelector('#tab-play .hint').textContent`), 'Night Drive · The Band');
  const before = asked.length;
  await tap('live', 'End stream'); assert.equal(asked.length, before, 'Ending the stream asks first');
  await tap('live', 'Tap again to confirm'); assert.deepEqual(last(), { action: 'obsstream', target: 'stop' });

  // In German, with the names people chose left alone.
  phone.language = 'de';
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/phone?k=test` });
  await waitFor(`[...document.querySelectorAll('#tabs button')].some(b => b.textContent.includes('Szenen'))`, 'The phone page follows the language of the window');
  await run(`document.querySelector('#tabs [data-tab=live]').click()`); await sleep(400);
  assert.deepEqual(await run(`SleekI18n.missing().filter(s => !/^(OBS|LIVE|Sleekmeeter <small>.*)$/.test(s))`), [], 'Everything on the phone page is translated');
  await shot('phone-german');
  delete phone.language;

  // Someone with the guest address gets one page: their channel, the music and the sounds.
  guestState.language = 'de';
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/phone?k=guest` });
  await waitFor(`document.querySelectorAll('#tab-play button').length === 5`, 'The guest page shows the music and the sounds');
  asked.length = 0; await sleep(2300);
  assert.deepEqual(asked, [], 'It asks for nothing a guest may not see');
  assert.deepEqual(await run(`({ tabs: $id('tabs').hidden, brb: $id('brb').hidden, cards: document.querySelectorAll('#tab-mix .card').length, chips: document.querySelectorAll('#tab-mix .chips').length, live: $id('tab-live').hidden, missing: SleekI18n.missing().filter(s => !/^(OBS|LIVE|Sleekmeeter <small>.*)$/.test(s)), fits: document.documentElement.scrollWidth <= innerWidth })`.replaceAll('$id(', 'document.getElementById(')),
    { tabs: true, brb: true, cards: 1, chips: 0, live: true, missing: [], fits: true });
  assert(await run(`[...document.querySelectorAll('#tab-play button')].some(b => b.textContent === 'Alle stoppen')`), '“Stop all” has its own translation');
  await run(`[...document.querySelectorAll('#tab-play button')].find(b => b.textContent === 'Horn').click()`); await sleep(200);
  assert.deepEqual(asked, [['/api/action', { action: 'sound', target: 'Horn' }]]);
  await shot('phone-guest');

  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log('PASS: macros, renaming, rules, headphone EQ, OBS controls, replays and the phone page.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
