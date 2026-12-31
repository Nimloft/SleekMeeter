// What feeds each output, why a channel is silent, the channel menu, mix tabs, views, mix history, comparing,
// Balance my mix, new apps, the in-game mixer's page and the header, against the simulator.
//   node tests/mixer-tools.mjs
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const root = resolve('src'), output = resolve('dist/mixer-tools', String(Date.now()));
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
  ['--headless=new', '--remote-debugging-port=9350', `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch('http://127.0.0.1:9350/json/list')).json()).find(t => t.type === 'page'); } catch {}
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
  await run(`localStorage.setItem('sleekmeeter-preview-settings', JSON.stringify({usagePing:false,setupGuide:'done',theme:'graphite',knownApps:['spotify.exe','chrome.exe','valorant.exe'],themeMotion:'off'})); window.beforeReload = true; location.reload()`);
  await waitFor(`!window.beforeReload && typeof settings !== 'undefined' && typeof chans !== 'undefined' && chans.some(ch => ch.mixerEl)`, 'Potato mixer loads');
  // Channels are sized once the fonts are in: don't measure or click before that.
  await run(`document.fonts.ready.then(() => new Promise(ok => setTimeout(ok, 500)))`);

  const step = (js) => run(`(async () => { const sleep = (ms) => new Promise(ok => setTimeout(ok, ms)); ${js} })()`);

  const input = (i) => "chans.find((c) => c.key === 'strip-" + i + "')", bus = (i) => "chans.find((c) => c.key === 'bus-" + i + "')";

  // Just opened, before anything changes in Voicemeeter: the tabs and what feeds each output are there.
  assert.deepEqual(await step("return [mixTabs.children.length > 2, chans.filter((c) => c.kind === 'bus').every((c) => c.feedsBtn.childElementCount > 0)];"), [true, true]);

  // A channel whose device isn't connected any more: its settings still open in full.
  assert.deepEqual(await step(`
    const mic = ${input(0)}, was = mic.data.device, seen = [];
    openDrawer(mic); await sleep(300); // the list of devices is known from here on
    for (const device of ['Old mic (unplugged)', '']) {
      mic.data.device = device;
      openDrawer(mic); await sleep(50);
      const sel = $('#deviceSelect');
      seen.push(sel.selectedOptions[0].textContent, sel.options[0].textContent, !!$('.drawer-routes', drawerBody), !!$('#fPan'));
    }
    mic.data.device = was;
    closeDrawer();
    return seen;`), ['Old mic (unplugged) (current)', 'No device', true, true, 'No device', 'No device', true, true]);

  // 1. Every output shows what feeds it, dimmed when it's muted, and a click lights those inputs up.
  const feeds = await step(`
    const out = ${bus(0)}, mic = ${input(0)}, count = () => out.feedsBtn.querySelectorAll('.feed').length + (parseInt($('.feeds-more', out.feedsBtn)?.textContent.slice(1)) || 0);
    const before = count(), sent = strips().filter((s) => routeOn(s, 'A1')).length;
    setToggles([[mic, 'Mute', true]]); await sleep(300);
    const quiet = out.feedsBtn.title.includes('(muted)');
    setToggles([[mic, 'Mute', false], [mic, 'A1', false]]); await sleep(300);
    const less = count();
    out.feedsBtn.click();
    const lit = strips().filter((s) => s.mixerEl.classList.contains('feed-lit')).length, dark = !mic.mixerEl.classList.contains('feed-lit');
    document.body.click();
    const over = !document.body.classList.contains('feed-focus');
    setToggles([[mic, 'A1', true]]); await sleep(300);
    return { same: before === sent, quiet, less: before - less, lit: lit === less, dark, over };`);
  assert.deepEqual(feeds, { same: true, quiet: true, less: 1, lit: true, dark: true, over: true });

  // 2. A channel says why it can't be heard, and the button puts it right.
  const why = await step(`
    const ch = ${input(5)}, out = [], say = () => (ch.whyBtn && !ch.whyBtn.hidden ? ch.whyBtn.textContent : '');
    const buses = chans.filter((c) => c.kind === 'bus').map((c) => c.info.param), had = buses.filter((p) => routeOn(ch, p));
    setToggles(had.map((p) => [ch, p, false])); await sleep(300); out.push(say());
    ch.whyBtn.click(); await sleep(300); out.push(say(), routeOn(ch, 'A1'));
    sendFloat('Strip[5].Gain', -60); await sleep(300); out.push(say());
    ch.whyBtn.click(); await sleep(900); out.push(say());
    sendFloat('Bus[0].Mute', 1); await sleep(300); out.push(say());
    ch.whyBtn.click(); await sleep(300); out.push(say());
    sendFloat('Strip[6].Solo', 1); await sleep(300); out.push(say());
    ch.whyBtn.click(); await sleep(300); out.push(say());
    settings.whySilent = false; setToggles([[ch, 'A1', false]]); await sleep(300); out.push(say());
    settings.whySilent = true; setToggles(had.map((p) => [ch, p, true])); await sleep(300);
    return out;`);
  assert.deepEqual(why, ['Not sent anywhereSend to Headphones', '', true, 'Fader is all the way downTurn it up', '', 'Headphones is mutedUnmute it', '', 'Another input is soloedClear solos', '', '']);

  // 3. Right-click: the menu, copying settings to another channel, hiding with an Undo.
  const menu = await step(`
    const from = ${input(5)}, to = ${input(7)}, open = () => $('.name', from.mixerEl).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 200, clientY: 200 }));
    const pick = async (text) => { [...chanMenu.querySelectorAll('button')].find((b) => b.textContent === text).click(); await sleep(250); };
    open(); const title = $('.menu-head', chanMenu).textContent === displayName(from), items = chanMenu.querySelectorAll('button').length > 8;
    writeGain(from, -7); sendFloat('Strip[5].B2', 1); await sleep(400);
    const was = [to.gain, routeOn(to, 'B2')];
    open(); await pick('Copy settings to'); await pick(displayName(to)); await sleep(300);
    const copied = [to.gain, routeOn(to, 'B2')];
    await stepMixer(false, true); await sleep(400);
    const back = JSON.stringify([to.gain, routeOn(to, 'B2')]) === JSON.stringify(was);
    open(); await pick('Hide'); const hidden = from.mixerEl.hidden;
    $('#toast button').click(); await sleep(100);
    return { title, items, copied, back, hidden, shown: !from.mixerEl.hidden, closed: chanMenu.hidden };`);
  assert.deepEqual(menu, { title: true, items: true, copied: [-7, true], back: true, hidden: true, shown: true, closed: true });

  // 4. Tabs: one output's own mix, in its colour.
  const tabs = await step(`
    const names = [...mixTabs.children].map((t) => t.textContent);
    mixTabs.querySelector('[data-mix="0"]').click(); await sleep(400);
    const one = [lastState.buses.findIndex((b) => b.sel), inputsBay.dataset.color === look(${bus(0)}).color, document.body.classList.contains('mixing-output'), mixTabs.querySelector('[aria-pressed="true"]').textContent];
    mixTabs.querySelector('[data-mix="-1"]').click(); await sleep(400);
    return { first: names.slice(0, 2), one, all: [lastState.buses.findIndex((b) => b.sel), inputsBay.dataset.color || ''] };`);
  assert.deepEqual(tabs, { first: ['Everything', 'Headphones'], one: [0, true, true, 'Headphones'], all: [-1, ''] });

  // 5. Balance my mix: the sums, then trying it and putting it back as one step.
  const coach = await step(`
    const sums = [
      planMix([{ role: 'voice', level: -20, gain: 0 }, { role: 'game', level: -10, gain: 0 }, { role: 'music', level: -20, gain: 0 }, { role: 'skip', level: -5, gain: 3 }]),
      planMix([{ role: 'game', level: -10, gain: -4 }, { role: 'music', level: -10, gain: 0 }]), planMix([])];
    const a = ${input(5)}, b = ${input(7)}, was = [a.gain, b.gain], steps = mixerUndo.length;
    openMixCoach(); startMixCoach();
    // Held down by talk-over ducking: not its own level, so it isn't counted.
    const lv = { inputs: { 5: [-20, -20], 7: [-20, -20] }, outputs: [] }, duck = b.data.ducked, mute = [a.data.mute, b.data.mute];
    a.data.mute = b.data.mute = false; b.data.ducked = true; mixCoach.heard = new Map(); mixCoachLevels(lv);
    const counted = [mixCoach.heard.has(a), mixCoach.heard.has(b)];
    b.data.ducked = duck; [a.data.mute, b.data.mute] = mute;
    settings.mixRoles = { 'Strip[5]': 'voice', 'Strip[7]': 'music' };
    mixCoach.heard = new Map([[a, { power: 0.01 * 20, secs: 20 }], [b, { power: 0.01 * 20, secs: 20 }]]);
    finishMixCoach();
    const untouched = a.gain === was[0] && b.gain === was[1];
    $('#mixCoachTry').click(); await sleep(900);
    const tried = b.gain === Math.round((was[0] - 12) * 2) / 2, oneStep = mixerUndo.length === steps + 1;
    $('#mixCoachBack').click(); await sleep(900);
    mixCoachDlg.close();
    return { sums, counted, untouched, tried, oneStep, back: a.gain === was[0] && b.gain === was[1] };`);
  assert.deepEqual(coach, { sums: [[0, -16, -12, null], [-4, -10, ], []].map((l) => l), counted: [true, false], untouched: true, tried: true, oneStep: true, back: true });

  // 6. The in-game mixer: its shortcut, and what its page draws.
  const shortcut = await step(`
    openSettings('controls'); $('#gameMixAdd').click(); await sleep(100);
    const h = settings.hotkeys.at(-1);
    const out = { h: [h.keys, h.action], hint: $('#gameMixKeys').textContent, added: $('#gameMixAdd').hidden, elsewhere: [MIDI_ACTIONS, MACRO_ACTIONS].some((l) => l.some(([v]) => v === 'gamemixer')) };
    settingsDlg.close(); return out;`);
  assert.deepEqual(shortcut, { h: ['Ctrl+Alt+G', 'gamemixer'], hint: 'Hold Ctrl+Alt+G to show it.', added: true, elsewhere: false });

  // 7. A new app: asked once, with the likely channel first, and sent where you say.
  const asked = await step(`
    settings.appRoutes = {}; settings.appearance = { ...settings.appearance, 'strip-6': { ...settings.appearance['strip-6'], hidden: false } };
    await pollTray();
    const text = $('#newAppText').textContent, first = $('#newAppChannels .primary')?.textContent, order = $('#newAppChannels').firstElementChild.textContent;
    $('#newAppChannels').firstElementChild.click(); await sleep(400);
    const route = !!settings.appRoutes['discord.exe'], known = settings.knownApps.includes('discord.exe');
    await pollTray();
    return { text, best: first === order && /discord/i.test(first), route, known, again: !newAppCard.hidden };`);
  assert.deepEqual(asked, { text: 'Discord is making sound for the first time. Where should it play?', best: true, route: true, known: true, again: false });

  // 8. Views: saved, switched, linked to a scene, and followed by rules and shortcuts when renamed.
  const views = await step(`
    hideChannels([${input(1)}]); saveView('Gaming'); showView(''); const all = !${input(1)}.mixerEl.hidden;
    showView('Gaming'); const gaming = [${input(1)}.mixerEl.hidden, $('#viewName').textContent];
    settings.sceneRules = [{ when: '', app: 'x.exe', view: 'Gaming' }]; settings.hotkeys.push({ keys: 'Ctrl+Alt+V', action: 'view', target: 'Gaming' });
    renameEverywhere('view', 'Gaming', 'Play'); mixerViews()[0].name = 'Play'; settings.mixerView = 'Play';
    const followed = [settings.sceneRules[0].view, settings.hotkeys.at(-1).target];
    showView(''); mixerViews()[0].scene = 'Evening'; await engine.saveScene('Evening'); await saveNow();
    await engine.loadScene('Evening'); await sleep(200);
    const scene = [settings.mixerView, ${input(1)}.mixerEl.hidden];
    await renderRules(); const rule = !!document.querySelector('#ruleList [aria-label="Mixer view while it lasts"]');
    settings.sceneRules = []; showView('');
    return { all, gaming, followed, scene, rule };`);
  assert.deepEqual(views, { all: true, gaming: [true, 'Gaming'], followed: ['Play', 'Play'], scene: ['Play', true], rule: true });

  // 9. History: plain words, back to any point, and two mixes to compare.
  const history = await step(`
    const ch = ${input(5)}, music = ${input(7)}, gain = (c, v) => { recordMixerChange([{ ch: c, param: 'Gain', before: c.gain, after: v, scope: -1 }]); writeGain(c, v); };
    mixerUndo.length = 0; const start = ch.gain;
    gain(ch, start - 1); gain(ch, start - 2); gain(ch, start - 3); await sleep(200);
    const merged = mixerUndo.length;
    setToggles([[music, 'Mute', true]]); await sleep(200);
    openMixHistory();
    const lines = [...$('#mixHistoryList').querySelectorAll('.load > span')].map((s) => s.textContent);
    $('#mixHistoryList').lastElementChild.querySelector('button').click(); await sleep(700);
    const first = [ch.gain === start, !!music.data.mute, mixerRedo.length];
    $('#mixHistoryList').firstElementChild.querySelector('button').click(); await sleep(700);
    const latest = [ch.gain === start - 3, !!music.data.mute];
    startCompare(); const chip = [abBtn.hidden, abBtn.textContent];
    setToggles([[music, 'Mute', false]]); gain(ch, -20); await sleep(300);
    abBtn.click(); await sleep(900); const a = [ch.gain === start - 3, !!music.data.mute, abBtn.textContent];
    abBtn.click(); await sleep(900); const b = [ch.gain, !!music.data.mute, abBtn.textContent];
    endCompare();
    return { merged, muted: lines[0] === displayName(music) + ' muted', count: lines.length, last: lines.at(-1), first, latest, chip, a, b, over: abBtn.hidden };`);
  assert.deepEqual(history, { merged: 1, muted: true, count: 3, last: 'Before these changes', first: [true, false, 2], latest: [true, true], chip: [false, 'Mix B'],
    a: [true, true, 'Mix A'], b: [-20, false, 'Mix B'], over: true });

  // Several changes of one slider, and a level with its levels per output: a jump gets all the way.
  const jumped = await step(`
    const ch = ${input(5)}, pan = (v) => { recordMixerChange([{ ch, param: "Pan_x", before: ch.data.pan, after: v, slider: true }]); sendFloat(ch.prefix + ".Pan_x", v); };
    mixerUndo.length = mixerRedo.length = 0; const was = ch.data.pan, from = { gain: ch.gain, layers: [...ch.data.layers] };
    pan(0.2); await sleep(300); pan(0.4); await sleep(300);
    const mix = mixSnapshot(); mix.get(ch.key).gain = -30; mix.get(ch.key).layers[0] = -12; loadMix(mix); await sleep(700);
    const set = [ch.gain, ch.data.layers[0], mixerUndo.length];
    await jumpMix(0); await sleep(900);
    const back = [Math.abs(ch.data.pan - was) < 0.01, ch.gain === from.gain, ch.data.layers.every((v, j) => Math.abs(v - from.layers[j]) < 0.06), mixerUndo.length];
    await jumpMix(3); await sleep(900);
    return { set, back, again: [Math.abs(ch.data.pan - 0.4) < 0.01, ch.gain, ch.data.layers[0], mixerUndo.length] };`);
  assert.deepEqual(jumped, { set: [-30, -12, 3], back: [true, true, true, 0], again: [true, -30, -12, 3] });

  // 10. Several channels: Ctrl+click picks, then faders and buttons act on all of them.
  const at = (sel, i) => step("const r = chans.find((c) => c.key === 'strip-" + i + "').mixerEl.querySelector('" + sel + "').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2];");
  const click = async ([x, y], modifiers = 0) => { for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, modifiers }); await sleep(200); };
  await step("const b = document.querySelectorAll('dialog[open]'); b.forEach((d) => d.close()); document.querySelector('#desk').scrollLeft = 0; setToggles([[chans.find((c) => c.key === 'strip-2'), 'Mute', false]]); await sleep(300);");
  await click(await at('.mute', 0), 2); await click(await at('.name', 2), 2);
  const picked = await step(`
    const a = ${input(0)}, b = ${input(2)}, bar = $('#pickCount').textContent, clean = !a.data.mute && $('.name-edit', b.mixerEl).hidden;
    const members = gainMembers(a).length; return { bar, clean, members };`);
  await click(await at('.mute', 0));
  const together = await step(`
    const a = ${input(0)}, b = ${input(2)}, both = [!!a.data.mute, !!b.data.mute, !!${input(5)}.data.mute];
    await stepMixer(false, true); await sleep(200); const undone = [!!a.data.mute, !!b.data.mute];
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return { both, undone, cleared: $('#pickBar').hidden };`);
  assert.deepEqual({ ...picked, ...together }, { bar: '2 channels selected', clean: true, members: 2, both: [true, true, false], undone: [false, false], cleared: true });

  // The header: buttons you hide move to the menu, one in use stays, and Outputs says which it is.
  const header = await step(`
    settings.headerHidden = ['scenesBtn', 'lockBtn', 'pinBtn']; paintHeaderButtons();
    const shows = (id) => getComputedStyle($(id)).display !== 'none', out = [shows('#scenesBtn'), shows('#lockBtn'), shows('#appsBtn'), shows('#settingsBtn')];
    moreBtn.click(); const listed = [...$('#moreTucked').children].map((b) => b.textContent);
    $('#moreTucked').firstElementChild.click(); await sleep(100); const opened = dlg.open; dlg.close();
    settings.alwaysOnTop = true; paintHeaderButtons(); const pin = shows('#pinBtn'); settings.alwaysOnTop = false;
    applyOutputs({ outputProfile: 'Desk' }); const label = outputsBtn.textContent; applyOutputs({}); 
    settings.headerHidden = undefined; paintHeaderButtons();
    return { out, listed, opened, pin, label, back: outputsBtn.textContent };`);
  assert.deepEqual(header, { out: [false, false, true, true], listed: ['Scenes', 'Keep on top', 'Lock the mixer'], opened: true, pin: true, label: 'Desk', back: 'Outputs' });

  // Too many effects for the strip: one tag that counts them.
  assert.deepEqual(await step(`
    const line = Object.assign(document.createElement('div'), { className: 'fx-line' }); line.style.cssText = 'display:flex;width:70px;overflow:hidden'; document.body.append(line);
    for (const t of ['Comp 3', 'Gate 2', 'Clean-up', 'Limit']) line.append(Object.assign(document.createElement('button'), { className: 'fx-tag', textContent: t }));
    fitFxLine({ fxLine: line }); const seen = [...line.children].filter((t) => !t.hidden).map((t) => t.textContent); line.remove(); return seen;`), ['4 effects']);

  // Output balance: one slider between two outputs.
  const outBal = await step(`
    const gains = async () => (await engine.getFloats(['Bus[0].Gain', 'Bus[1].Gain'])).map((v) => Math.round(v * 10) / 10);
    const slide = async (el, v) => { el.value = v; el.dispatchEvent(new Event('input')); await sleep(350); return gains(); };
    await engine.setFloat('Bus[0].Gain', -4); await engine.setFloat('Bus[1].Gain', -10); await sleep(300);
    menuAction('outbalance'); await sleep(150);
    const [a, b] = [$('#outBalA'), $('#outBalB')], r = {};
    a.value = 'Bus[0]'; a.dispatchEvent(new Event('change')); b.value = 'Bus[1]'; b.dispatchEvent(new Event('change'));
    r.picked = [a.value, b.value];
    b.value = 'Bus[0]'; b.dispatchEvent(new Event('change'));
    r.swapped = [a.value, b.value];
    a.value = 'Bus[0]'; a.dispatchEvent(new Event('change'));
    r.left = await slide(outBalSlider, -50);
    r.locked = a.disabled && b.disabled;
    r.right = await slide(outBalSlider, 100);
    r.centre = await slide(outBalSlider, 0);
    // The pinned slider is the same one.
    $('#outBalPinToggle').click(); outBalDlg.close(); await sleep(100);
    r.pinned = !$('#outBalPin').hidden && $('#outBalPin').offsetHeight > 0;
    r.pin = await slide(outBalPin, -50);
    r.other = await (async () => { await engine.setFloat('Bus[0].Gain', -8); await sleep(1200); return [+outBalPin.value, ...await gains()]; })();
    // A scene or a hand moves the output that's turned down: its volume counts, and the old one stays gone.
    await engine.setFloat('Bus[1].Gain', -30); await sleep(1500);
    r.moved = [+outBalPin.value, ...await gains()];
    r.after = await slide(outBalPin, 20);
    $('#outBalPinReset').click(); await sleep(350);
    r.reset = await gains();
    r.saved = settings.outputBalance;
    r.offered = [offerAction('outbala'), NO_TARGET.has('outbalcentre')];
    settings.outputBalancePinned = false; paintOutBal();
    return r;`);
  assert.deepEqual(outBal, { picked: ['Bus[0]', 'Bus[1]'], swapped: ['Bus[1]', 'Bus[0]'], left: [-4, -25], locked: true, right: [-60, -10], centre: [-4, -10],
    pinned: true, pin: [-4, -25], other: [-50, -8, -25], moved: [0, -8, -30], after: [-14, -30], reset: [-8, -30], saved: { a: 'Bus[0]', b: 'Bus[1]' }, offered: [true, true] }, 'Output balance');
  assert.deepEqual(errors, [], 'Output balance: no page errors');

  await send('Page.navigate', { url: `http://127.0.0.1:${port}/gamemix.html` });
  await waitFor("typeof showGameMix === 'function'", 'The in-game mixer page loads');
  assert.deepEqual(await run(`(() => {
    const channels = Array.from({ length: 10 }, (_, i) => ({ kind: i < 7 ? 'strip' : 'bus', i, name: 'A long channel name ' + i, own: true, gain: -6, mute: i === 3 }));
    channels.push({ kind: 'app', i: 0, name: 'A game with a long name', own: true, volume: 80, mute: false });
    document.body.style.width = '1024px'; showGameMix({ theme: 'glass', chosen: 3, channels });
    const on = [...document.querySelectorAll('.ch.on')];
    return [document.querySelectorAll('.ch').length, on.length, on[0].querySelector('.value').textContent, document.getElementById('panel').offsetWidth <= 1012, document.getElementById('panel').offsetHeight <= 318];
  })()`), [11, 1, 'Muted', true, true]);
  assert.deepEqual(await run(`(() => {
    showGameMix({ theme: 'glass', chosen: 1, channels: [{ kind: 'strip', i: 0, name: 'Mic', gain: 0 }], cards: [{ kind: 'scene', text: 'Late night', at: 2, of: 5, picked: true }, { kind: 'music', text: 'Song', more: 'Band' }] });
    const c = [...document.querySelectorAll('.card')];
    return [c.length, c[0].className, c[0].innerText.replace(/\\s+/g, ' ').trim(), document.getElementById('hint').textContent, document.querySelectorAll('.ch.on').length, document.getElementById('panel').offsetHeight <= 318];
  })()`), [2, 'card on picked', 'Late night Scene 2/5', 'Wheel: choose a scene · Let go: load it', 0, true], 'The in-game mixer: scene, output and music cards');
  await run(`showGameMix({ theme: 'glass', chosen: 3, channels: [...Array(4)].map((_, i) => ({ kind: 'strip', i, name: 'Ch ' + i, gain: -6 })).concat({ kind: 'app', i: 0, name: 'A game', own: true, volume: 80, mute: false }) })`);
  assert.deepEqual(await run(`(() => { const app = [...document.querySelectorAll('.ch')].at(-1); return [app.querySelector('.value').textContent, app.classList.contains('first-out'), app.querySelector('.fill').style.transform]; })()`), ['80%', true, 'scaleY(0.8)']);

  assert.deepEqual(errors, [], 'No uncaught browser exceptions');
  console.log('PASS: Output balance, feeds, silent channels, the right-click menu, mix tabs, Balance my mix, the in-game mixer, new apps, views, history, A/B, several channels and the header.');
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
