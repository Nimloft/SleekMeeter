// Undoing a scene, Voicemeeter crashing, the sleep timer, after-stream reports, lining up speakers, the
// interface size and the guest address, against the simulator.
//   node tests/new-tools.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const root = resolve('src'), output = resolve('dist/new-tools', String(Date.now()));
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
  ['--headless=new', '--remote-debugging-port=9349', `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9349/json/list')).json()).find(t => t.type === 'page'); } catch {}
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

  const step = (js) => run(`(async () => { const sleep = (ms) => new Promise(ok => setTimeout(ok, ms)); ${js} })()`);
  const key = async (k, code) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: k, windowsVirtualKeyCode: code, modifiers: 2 }); await sleep(150); };

  // A scene load can be undone, redone, and undone from its own message.
  const loaded = await step(`
    const ch = chans[0], start = ch.gain;
    engine.setFloat('Strip[0].Gain', -21); await sleep(150);
    await engine.saveScene('Quiet'); engine.setFloat('Strip[0].Gain', -3); await sleep(150);
    await openScenePreview('Quiet'); $('#sceneApply').click(); await sleep(250);
    const after = ch.gain, toastText = $('#toast span').textContent;
    $('#toast button').click(); await sleep(250);
    const undone = ch.gain;
    await stepMixer(true); await sleep(200);
    const redone = ch.gain;
    await stepMixer(false); await sleep(200);
    return { after, toastText, undone, redone, again: ch.gain };`);
  assert.deepEqual(loaded, { after: -21, toastText: 'Loaded “Quiet”', undone: -3, redone: -21, again: -3 });
  // Something else changed since: the message's Undo leaves it alone.
  assert.deepEqual(await step(`
    await engine.loadScene('Quiet'); await sleep(100);
    recordMixerChange([{ ch: chans[1], param: 'Mute', before: false, after: true }]);
    await undoScene('Quiet'); await sleep(100);
    return [chans[0].gain, $('#toast span').textContent];`), [-21, 'The mixer has changed since that action']);

  // A crash: started again, or asking first.
  assert.deepEqual(await step(`
    const said = [];
    for (const e of [{ started: true }, { back: true }, { started: false }]) { engine._vmCrash(e); said.push($('#toast').textContent); }
    return said;`), ['Voicemeeter crashed. Sleekmeeter is starting it again…', 'Voicemeeter is back, with your levels and mutes', 'Voicemeeter crashedStart Voicemeeter']);

  // The sleep timer.
  const timer = await step(`
    menuAction('sleep'); await sleep(100);
    [...$('#sleepPresets').children].find(b => b.textContent === '45 min').click();
    $('#sleepBus').value = 'Bus[0]'; $('#sleepBus').dispatchEvent(new Event('change'));
    $('#sleepGo').click(); await sleep(150);
    const on = { open: sleepDlg.open, saved: settings.sleepTimer, menu: $('#moreMenu [data-action="sleep"]').textContent };
    menuAction('sleep'); await sleep(100);
    const status = $('#sleepStatus').textContent;
    $('#sleepGo').click(); await sleep(100);
    return { ...on, status, after: $('#moreMenu [data-action="sleep"]').textContent, go: $('#sleepGo').textContent };`);
  assert.deepEqual(timer, { open: false, saved: { minutes: 45, bus: 'Bus[0]', fadeSecs: 60, pause: true }, menu: 'Sleep timer… (45 min left)', status: 'Silence in 45 min.', after: 'Sleep timer…', go: 'Start' });
  await step(`sleepDlg.close();`);

  // The after-stream report: the worst first, and a good stream says so.
  const report = await step(`
    engine._report((await engine.streamReports())[0]);
    const said = $('#toast span').textContent;
    $('#toast button').click(); await sleep(150);
    const read = () => ({ rows: [...document.querySelectorAll('#reportRows dd')].map(d => d.textContent), tips: [...document.querySelectorAll('#reportTips b')].map(b => b.textContent) });
    const bad = read();
    $('#reportPick').value = '1'; $('#reportPick').dispatchEvent(new Event('change'));
    return { said, bad, good: read() };`);
  assert.deepEqual(report, { said: 'Your stream has ended. Your mic was gone',
    bad: { rows: ['2 h 34 min', '-18.2 LUFS, aiming for -14', '6 s', 'None', '41 s', '1 dB above the rest'], tips: ['Your mic was gone', 'You talked while muted', 'The stream was distorted at times'] },
    good: { rows: ['1 h 30 min', '-14.3 LUFS, aiming for -14', 'None', 'None', 'None', '6 dB above the rest'], tips: ['Nothing to fix'] } });
  await shot('report');
  await step(`reportDlg.close(); engine.reports = []; await openReports();`);
  assert.equal(await run(`!$('#reportNone').hidden && $('#reportPickRow').hidden`), true, 'Without reports it says how to get one');
  await step(`reportDlg.close();`);

  // Only one output heard: nothing to compare, so nothing to set.
  assert.deepEqual(await step(`
    engine.setFloat('Bus[1].Mute', 1); menuAction('delay'); $('#delayGo').click(); await sleep(1000);
    const out = [$('#delayApply').hidden, document.querySelector('#delayList .detail').textContent]; delayDlg.close(); return out;`), [true, "Heard, but there's nothing to compare it with."]);

  // Lining up speakers: measured, set, put back, and stopped halfway.
  const delay = await step(`
    engine.setFloat('Option.delay[0]', 5); engine.setFloat('Bus[1].Mute', 0);
    menuAction('delay'); await sleep(50);
    $('#delayGo').click(); await sleep(200);
    const busy = [$('#delayGo').textContent, $('#delayStatus').textContent];
    await sleep(900);
    const items = [...document.querySelectorAll('#delayList li')].map(li => li.dataset.state);
    $('#delayApply').click(); await sleep(150);
    const set = await engine.getFloats(['Option.delay[0]', 'Option.delay[1]']), apply = $('#delayApply').hidden;
    $('#delayBack').click(); await sleep(150);
    const back = (await engine.getFloats(['Option.delay[0]']))[0];
    $('#delayGo').click(); await sleep(150); $('#delayGo').click(); await sleep(250);
    return { busy, items, set, apply, back, stopped: $('#delayStatus').textContent };`);
  assert.equal(delay.busy[0], 'Stop'); assert.match(delay.busy[1], /^Playing sweep \d of 6…$/);
  assert.deepEqual([delay.items, delay.set, delay.apply, delay.back, delay.stopped], [['ok', 'ok', 'warn'], [142, 0], true, 5, 'Stopped']);
  await shot('delay');
  await step(`delayDlg.close(); openSleep();`); await shot('sleep'); await step(`sleepDlg.close();`);
  await step(`delayDlg.close();`);

  // Interface size from the keyboard, and not while typing.
  await key('+', 187); assert.equal(await run('settings.uiScale'), 110);
  await key('-', 189); await key('-', 189); assert.equal(await run('settings.uiScale'), 90);
  await key('0', 48); assert.equal(await run('settings.uiScale'), 100);
  await run(`openSettings(); settingsSearch.focus()`); await key('+', 187);
  assert.equal(await run('settings.uiScale'), 100, 'Typing in a box is left alone');

  // The settings that came with them, and what they save.
  const saved = await step(`
    const set = (id, v) => { const e = $('#' + id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('change', { bubbles: true })); };
    set('setMicGone', false); set('setVmCrash', 'ask'); set('streamReport', false); set('soundMatch', true); set('uiScale', '125');
    set('remoteOn', true); set('guestOn', true); set('guestMedia', false); set('guestChannel', 'Strip[3]'); await sleep(900);
    await refreshRemote();
    const s = await engine.getSettings(), g = s.remote.guest;
    return { mic: s.micGone, crash: s.vmCrash, report: s.streamReport, match: s.soundboard.match, size: s.uiScale, guest: [g.on, g.sounds, g.media, g.channel], own: g.key.length >= 16 && g.key !== s.remote.key,
      url: $('#guestUrlText').textContent.endsWith('k=' + g.key), qr: !!$('#guestQr svg') && $('#guestQr svg path').getAttribute('d') !== $('#remoteQr svg path').getAttribute('d') };`);
  assert.deepEqual(saved, { mic: false, crash: 'ask', report: false, match: true, size: 125, guest: [true, true, false, 'Strip[3]'], own: true, url: true, qr: true });

  // The new actions are offered wherever actions are, with the right second box.
  const actions = await step(`
    const row = { action: 'sleeptimer', target: '' }, sel = document.createElement('select');
    fillTarget(sel, row);
    return { minutes: row.target, all: ['mediatoggle', 'mediaplay', 'mediapause', 'medianext', 'mediaprev'].every(a => NO_TARGET.has(a) && [ACTIONS, MIDI_ACTIONS, MACRO_ACTIONS].every(l => l.some(([v]) => v === a))) };`);
  assert.deepEqual(actions, { minutes: '30', all: true });

  // Renamed: shortcuts and macro steps follow. Deleted: they keep the name and say so.
  const kept = await step(`
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    for (const n of ['Alpha', 'Music']) await engine.saveScene(n);
    settings.macros = [{ name: 'One', steps: [{ action: 'scene', target: 'Music' }] }, { name: 'Two', steps: [] }];
    settings.eqPresets = [];
    settings.hotkeys = [{ keys: 'Ctrl+1', action: 'scene', target: 'Music' }, { keys: 'Ctrl+2', action: 'macro', target: 'Two' }, { keys: 'Ctrl+3', action: 'eqpreset', target: 'Bus[0]:Old' }, { keys: 'Ctrl+4', action: 'solo', target: 'Strip[40]' }];
    const now = () => [...settings.hotkeys.map(h => h.target), settings.macros[0].steps[0].target].join();
    const seen = async () => { openSettings('controls'); await sleep(250); const r = [now(), document.querySelector('#hotkeyList .target select').selectedOptions[0].text]; settingsDlg.close(); return r; };
    const out = [await seen()];
    renameEverywhere('scene', 'Music', await engine.renameScene('Music', 'Tunes'));
    out.push(await seen(), await seen());
    await engine.deleteScene('Tunes'); settings.macros.pop();
    out.push(await seen(), await seen());
    openSettings('controls'); await sleep(250);
    out.push([...document.querySelectorAll('#hotkeyList .target select')].map(s => s.selectedOptions[0].text));
    const row = { action: 'mute', target: 'Strip[0]' }; switchAction(row, 'autoupmix'); out.push(row.target);
    settingsDlg.close(); return out;`);
  const rest = 'Two,Bus[0]:Old,Strip[40]';
  assert.deepEqual(kept, [[`Music,${rest},Music`, 'Music'], [`Tunes,${rest},Tunes`, 'Tunes'], [`Tunes,${rest},Tunes`, 'Tunes'],
    [`Tunes,${rest},Tunes`, 'Tunes (deleted)'], [`Tunes,${rest},Tunes`, 'Tunes (deleted)'], ['Tunes (deleted)', 'Two (deleted)', 'Old (deleted)', 'Strip[40] (gone)'], '']);

  // Lining up twice: "put back" still means the delays from before the first time.
  assert.deepEqual(await step(`
    engine.setFloat('Option.delay[0]', 5); engine.setFloat('Option.delay[1]', 0);
    openDelay(); $('#delayGo').click(); await sleep(1000); $('#delayApply').click(); await sleep(150);
    delayFound = delayFound.map(r => r.delay == null ? r : { ...r, now: r.delay, delay: r.delay + 7 }); paintDelay();
    $('#delayApply').click(); await sleep(150);
    const twice = (await engine.getFloats(['Option.delay[0]']))[0];
    $('#delayBack').click(); await sleep(150);
    const back = (await engine.getFloats(['Option.delay[0]']))[0]; delayDlg.close(); return [twice, back];`), [149, 5]);

  // Another channel picked while Match my voice listens: it stops and says why.
  assert.deepEqual(await step(`
    const mics = eqChannels().filter(c => c.kind === 'strip'); openEq(mics[0]); await sleep(150);
    await toneListen(); const was = !!toneTimer;
    eqWhich.value = mics[1].prefix; eqWhich.dispatchEvent(new Event('change')); await sleep(900);
    const r = [was, !!toneTimer, $('#eqToneNote').textContent, $('#eqToneGo').textContent]; eqDlg.close(); return r;`),
  [true, false, 'Stopped, because you picked another channel.', 'Start listening']);

  // Mono on one input, with Solo and Mono hidden: its fader is as tall as the others, and the words fit.
  const mono = await step(`
    settings.hideSoloMono = true; document.body.classList.add('hide-solo-mono');
    const strips = [...document.querySelectorAll('.strip:not(.bus)')], [a, b] = strips.map(s => s.querySelector('.toggles'));
    for (const t of a.children) t.setAttribute('aria-pressed', String(!t.classList.contains('mute')));
    await sleep(100);
    const high = s => Math.round(s.querySelector('.fader').getBoundingClientRect().height);
    return [high(strips[0]) - high(strips[1]), Math.round(a.offsetHeight - b.offsetHeight), [...a.children].filter(t => t.scrollWidth > t.clientWidth + 1).map(t => t.textContent)];`);
  assert.deepEqual(mono, [0, 0, []]); await shot('mono-beside-mute');

  // A channel called like one of Sleekmeeter's own words doesn't stop that word being translated.
  assert.deepEqual(await step(`
    SleekI18n.use('de'); SleekI18n.keep(['Speakers', 'Game'], 'channels'); await sleep(50);
    openMixCoach(); await sleep(100);
    const name = Object.assign(document.createElement('p'), { textContent: 'Speakers' }); document.body.append(name); await sleep(50);
    const r = [document.querySelector('label[for=eqSpeaker]').textContent, document.querySelector('#mixCoachList option[value=game]').textContent, name.textContent];
    name.remove(); mixCoachDlg.close(); SleekI18n.use('en'); return r;`), ['Lautsprecher', 'Spiel', 'Speakers']);

  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log('PASS: scene undo, crash messages, sleep timer, reports, speaker delays, interface size and the guest address.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
