// Apps built on WebView2, app volumes in actions and scenes, muting in the background and a
// headset's battery, against the simulator.
//   node tests/app-tools.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const root = resolve('src'), output = resolve('dist/app-tools', String(Date.now()));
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
  ['--headless=new', '--remote-debugging-port=9351', `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9351/json/list')).json()).find(t => t.type === 'page'); } catch {}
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
  await step(`settings.knownApps = engine.apps.map(a => a.exe); settings.appRoutes = {}; await pollTray();`);

  // A WebView2 app is asked about by its own name: not as WebView2 while it hasn't said it yet.
  assert.deepEqual(await step(`
    const app = { exe: 'msedgewebview2.exe', name: 'Msedgewebview2', volume: 80, mute: false, active: true, pids: [900], webview: true };
    engine.apps.push(app); await pollTray();
    const early = newAppCard.hidden;
    Object.assign(app, { exe: 'furrow.exe', name: 'Furrow' }); await pollTray();
    const text = $('#newAppText').textContent; closeNewApp(true);
    Object.assign(app, { exe: 'msedgewebview2.exe', name: 'Msedgewebview2' }); await pollTray(); webviewSince -= 11000; await pollTray();
    const late = $('#newAppText').textContent, browser = appKind(app.exe); closeNewApp();
    settings.knownApps.push(app.exe);
    return { early, text, late, browser, edge: appKind('msedge.exe') };`), {
    early: true, text: 'Furrow is making sound for the first time. Where should it play?',
    late: 'Msedgewebview2 is making sound for the first time. Where should it play?', browser: '', edge: 'browser' });

  // Its old settings move to its own name, once, and Stream Deck dials can follow.
  assert.deepEqual(await step(`
    const [main, aux] = virtualStrips(), id = deviceForChannel(aux).id, app = engine.apps.find(a => a.webview);
    settings.appRoutes = { [WEBVIEW]: id }; settings.appRouteInputs = { [WEBVIEW]: inputReference(aux, id) }; AL().skip = [WEBVIEW, 'chrome.exe'];
    Object.assign(app, { exe: 'furrow.exe', name: 'Furrow' }); await pollTray();
    const offer = $('#toast button').textContent; $('#toast button').click(); await sleep(300);
    const said = $('#toast').textContent;
    webviewOffer = ''; $('#toast').classList.remove('show'); await pollTray();
    return { offer, said, routes: settings.appRoutes['furrow.exe'] === id && !(WEBVIEW in settings.appRoutes), input: settings.appRouteInputs['furrow.exe'].strip === aux.prefix,
      skip: AL().skip, rename: settings.renames.at(-1), again: $('#toast').classList.contains('show') };`), {
    offer: 'Move to Furrow', said: 'Furrow has the settings of Msedgewebview2 now', routes: true, input: true,
    skip: ['furrow.exe', 'chrome.exe'], rename: { kind: 'app', from: 'msedgewebview2.exe', to: 'furrow.exe' }, again: false });

  // Two WebView2 apps on different channels: said, and one click puts them together.
  assert.deepEqual(await step(`
    const [main, aux] = virtualStrips(); engine.apps.push({ exe: 'notes.webview2.exe', name: 'Notes', volume: 60, mute: false, active: true, pids: [901], webview: true });
    settings.knownApps.push('notes.webview2.exe'); await pollTray();
    await dropAppAssignment(trayRunning.find(a => a.exe === 'notes.webview2.exe'), aux); await sleep(100);
    const same = /WebView2/.test($('#toast').textContent);
    await dropAppAssignment(trayRunning.find(a => a.exe === 'notes.webview2.exe'), main); await sleep(100);
    const said = $('#toast span').textContent.replaceAll(displayName(main), 'MAIN'), buttons = [...$('#toast').querySelectorAll('button')].map(b => b.textContent);
    $('#toast button').click(); await sleep(300);
    return { same, said, buttons, together: settings.appRoutes['furrow.exe'] === settings.appRoutes['notes.webview2.exe'], other: webviewClash('chrome.exe', 'x') };`), {
    same: false, said: 'Windows keeps one output for Notes, Furrow, because they all use WebView2. Moving Notes to MAIN moves the rest too.',
    buttons: ['Move Furrow too', 'Undo'], together: true, other: [] });

  // App volumes in shortcuts, macros, MIDI and chat, for one app or the one in front.
  assert.deepEqual(await step(`
    const h = { keys: 'Ctrl+Alt+K', action: 'mute', target: 'Strip[0]' }, [act, box] = actionBoxes(h, ACTIONS, 'x', () => {});
    const holder = document.createElement('div'); holder.append(act, box);
    const pick = (el, v) => { el.value = v; el.dispatchEvent(new Event('change')); };
    pick(act, 'appvolup'); const first = [h.target, holder.querySelectorAll('select')[1].selectedOptions[0].textContent];
    pick(holder.querySelectorAll('select')[1], 'spotify.exe'); pick(holder.querySelector('input'), '25'); const up = h.target;
    pick(act, 'appmute'); const mute = h.target; pick(act, 'appvol'); const set = h.target; pick(act, 'solo');
    const lists = [ACTIONS, MIDI_ACTIONS, MACRO_ACTIONS, TW_ACTIONS].map(l => l.filter(([v]) => v.startsWith('app')).length);
    const cmd = { action: 'appmute', target: '' }, sel = document.createElement('select'); twTarget(sel, cmd);
    const gone = { action: 'appmute', target: 'closed.exe' }; fillTarget(sel, gone);
    return { first, up, mute, set, solo: /^Strip/.test(h.target) || h.target === '', lists, chat: cmd.target, gone: [gone.target, sel.selectedOptions[0].textContent] };`), {
    first: ['@front:10', 'The app in front'], up: 'spotify.exe:25', mute: 'spotify.exe', set: 'spotify.exe:50', solo: true,
    lists: [6, 7, 6, 6], chat: '@front', gone: ['closed.exe', 'Closed'] });

  // Scenes with app volumes: only when ticked, previewed, loaded, updated and undone.
  assert.deepEqual(await step(`
    const app = engine.apps.find(a => a.exe === 'spotify.exe'), [main, aux] = virtualStrips(); app.volume = 70; app.mute = false;
    const save = async (name, partial, apps) => {
      $('#scenePartial').checked = partial; $('#scenePartial').dispatchEvent(new Event('change')); $('#sceneApps').checked = apps;
      $('#sceneChannels').querySelectorAll('input').forEach(i => { i.checked = false; });
      $('#sceneName').value = name; $('#sceneSave').requestSubmit(); await sleep(250);
    };
    dlg.showModal(); await save('Plain', false, false); await save('With apps', false, true); await save('Only apps', true, true);
    await save('Nothing', true, false); const refused = $('#toast').textContent;
    app.volume = 20; app.mute = true; await saveAssignment('spotify.exe', aux); await sleep(100);
    await openScenePreview('Only apps'); const preview = [...$('#sceneChanges').children].map(li => li.textContent).filter(t => /Spotify/.test(t)).map(t => t.replaceAll(displayName(aux), 'AUX'));
    await openScenePreview('Plain'); const plain = /Spotify/.test($('#sceneChanges').textContent);
    await openScenePreview('With apps'); $('#sceneApply').click(); await sleep(250);
    const loaded = [app.volume, app.mute, settings.appRoutes['spotify.exe'] || ''];
    $('#toast button').click(); await sleep(250);
    const undone = [app.volume, app.mute, settings.appRoutes['spotify.exe'] === deviceForChannel(aux).id];
    await updateScene('Only apps'); await updateScene('Plain');
    return { refused, preview, plain, loaded, undone, updated: engine.sceneMixes.get('Only apps').apps['spotify.exe'].volume, still: !engine.sceneMixes.get('Plain').apps };`), {
    refused: 'Select at least one channel and control.',
    preview: ['Spotify volume · 20% → 70%', 'Spotify mute · on → off', 'Spotify plays through · AUX → Windows default'],
    plain: false, loaded: [70, false, ''], undone: [20, true, true], updated: 20, still: true });
  await run(`dlg.showModal()`); await sleep(200); await shot('scenes'); await run(`dlg.close()`);

  // Muted in the background: ticked per app, not for Windows' own sounds.
  assert.deepEqual(await step(`
    openAppVolumes(); await sleep(400);
    const row = appRows.get('spotify.exe'), pick = (v) => { row.bg.value = v; row.bg.dispatchEvent(new Event('change')); return [settings.bgMute, settings.bgVolume['spotify.exe'] || 0, row.bg.classList.contains('on')]; };
    const muted = pick('mute'), off = pick(''), on = pick('20');
    AL().on = true; syncAutoLevel(); await refreshApps();
    return { muted, off, on, shown: row.bg.selectedOptions[0].textContent, system: appRows.get('system sounds').bg.hidden };`), {
    muted: [['spotify.exe'], 0, true], off: [[], 0, false], on: [['spotify.exe'], 20, true], shown: 'Background: 20%', system: true });
  await sleep(200); await shot('apps');
  await send('Emulation.setDeviceMetricsOverride', { width: 760, height: 520, deviceScaleFactor: 1, mobile: false }); await sleep(200); await shot('apps-small');
  // The last app can be scrolled to in the smallest window.
  assert.deepEqual(await step(`
    const list = $('#appVolList'), row = [...appRows.values()].at(-1); row.bg.scrollIntoView({ block: 'nearest' }); await sleep(50);
    const r = row.bg.getBoundingClientRect(), dlg = $('#appsDlg').getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return [/auto|scroll/.test(getComputedStyle(list).overflowY), r.bottom <= dlg.bottom, at === row.bg];`), [true, true, true]);
  await shot('apps-small-end');
  await send('Emulation.clearDeviceMetricsOverride');
  assert.deepEqual(await step(`const b = appRows.get('spotify.exe').bg; b.value = ''; b.dispatchEvent(new Event('change')); AL().on = false; appsDlg.close(); return [settings.bgMute, settings.bgVolume];`), [[], {}]);

  // A MIDI knob for an app's volume keeps its app and offers the kinds of knob.
  assert.deepEqual(await step(`
    MI().maps = [{ dev: '', kind: 'cc', ch: 0, num: 7, action: 'appmute', target: 'spotify.exe' }]; renderMidi();
    const act = $('#midiList select'), rel = $('#midiList .midi-rel'), before = rel.hidden;
    act.value = 'appfader'; act.dispatchEvent(new Event('change'));
    const out = { m: [MI().maps[0].action, MI().maps[0].target], before, now: rel.hidden, elsewhere: [ACTIONS, MACRO_ACTIONS].some((l) => l.some(([v]) => v === 'appfader')) };
    MI().maps = []; renderMidi(); return out;`), { m: ['appfader', 'spotify.exe'], before: true, now: false, elsewhere: false });

  // A headset's battery beside its output, and gone with the headset.
  assert.deepEqual(await step(`
    const out = chans.find(c => c.kind === 'bus'), name = out.data.device, line = () => out.subs[0].textContent;
    const before = line(); engine._battery([{ device: name, percent: 45 }]);
    const on = [line().includes(' 45% '), /Battery 45%$/.test(out.subs[0].title), !!out.subs[0].querySelector('.battery:not(.low)')];
    engine._battery([{ device: name, percent: 9 }]); const low = !!out.subs[0].querySelector('.battery.low');
    engine._battery([{ device: 'Headphones (Some Other Set)', percent: 9 }]); const other = line() === before;
    engine._battery([{ device: name, percent: 45 }]);
    return { on, low, other, cut: sameDeviceName('Headphones (WH-1000XM5 Stereo Ha', 'Headphones (WH-1000XM5 Stereo Handsfree)') };`), {
    on: [true, true, true], low: true, other: true, cut: true });
  await shot('battery');
  // With every device line hidden, the battery still shows, on its own.
  assert.deepEqual(await step(`
    const old = JSON.stringify(settings.appearance), out = chans.find(c => c.kind === 'bus');
    for (const ch of chans) setLook(ch, { hideSub: true }); applyVisibility();
    const sub = out.subs[0], seen = () => sub.offsetHeight ? sub.innerText.trim() : '', other = chans.find(c => c.kind === 'bus' && c !== out && !c.mixerEl.hidden);
    const withIt = [seen(), other.subs[0].offsetHeight, document.body.classList.contains('no-subs')];
    // It stands beside the icon, and takes no height from the faders.
    const box = (e) => e.getBoundingClientRect(), icon = box($('.chip', out.mixerEl)), tag = box($('.battery', sub)), full = box($('.fader', out.mixerEl)).height;
    withIt.push(tag.left >= icon.right && tag.top < icon.bottom && tag.right <= box(out.mixerEl).right);
    engine._battery([]); await sleep(60); withIt.push(box($('.fader', out.mixerEl)).height === full); engine._battery([{ device: out.data.device, percent: 45 }]);
    // The sound tags stand on its other side, counted when there are too many.
    const mic = chans[0], tags = $('.fx-line', mic.mixerEl), more = $('.fx-more', tags), at = box(more), mine = box($('.chip', mic.mixerEl));
    withIt.push([more.textContent, at.right <= mine.left, at.top < mine.bottom, at.left >= box(mic.mixerEl).left]);
    window.__old = old; await sleep(60); return withIt;`), ['45%', 0, true, true, true, ['FX 2', true, true, true]]);
  await shot('battery-hidden');
  assert.deepEqual(await step(`
    engine._battery([]); const gone = [chans.find(c => c.kind === 'bus').subs[0].offsetHeight, document.body.classList.contains('no-subs')];
    settings.appearance = JSON.parse(window.__old); chans.forEach(paintLook); applyVisibility(); return gone;`), [0, true]);
  // The menu's "Show / hide all device names" and Focused mixer give the space back too, every time.
  assert.deepEqual(await step(`
    const old = JSON.stringify(settings.appearance), mic = chans[0], seen = () => [document.body.classList.contains('no-subs'), !!$('.head .fx-line', mic.mixerEl)], tall = () => $('.fader', mic.mixerEl).offsetHeight;
    // The battery stands beside the icon, not under the name.
    const out = chans.find(c => c.kind === 'bus'), box = (q) => $(q, out.mixerEl).getBoundingClientRect(), beside = () => box('.battery').top < box('.chip').bottom && box('.battery').left >= box('.chip').right;
    engine._battery([{ device: out.data.device, percent: 80 }]);
    for (const ch of chans) setLook(ch, { hideSub: true }); await sleep(60);
    const full = tall(), all = [];
    for (let i = 0; i < 4; i++) { menuAction('subs'); await sleep(60); all.push([...seen(), tall() === full, beside()]); }
    menuAction('subs'); await sleep(60); all.push(seen()[0]);
    setSimple(true); await sleep(60); all.push([...seen(), beside()]); setSimple(false); await sleep(60); all.push(seen());
    engine._battery([]); settings.appearance = JSON.parse(old); chans.forEach(paintLook); applyVisibility(); return all;`), [
    [false, false, false, false], [true, true, true, true], [false, false, false, false], [true, true, true, true], false, [true, true, true], [false, false]]);

  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log('PASS: WebView2 apps, app volume actions, app volumes in scenes, muting in the background and headset battery.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
