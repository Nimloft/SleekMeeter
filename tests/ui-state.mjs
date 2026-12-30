// Nothing in the window may depend on how it got there: after any switch, the mixer has to look
// exactly as it does when Sleekmeeter starts with those settings, and switching back has to give
// exactly what there was before. Runs every checkbox in Settings, the layout actions, themes,
// languages, channel looks and dialogs through that, in two setups.
// "panel" is the tray panel, which follows what's saved in the mixer.
//   node tests/ui-state.mjs [plain|hidden|panel] [part/parts] [only]
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import assert from 'node:assert/strict';
import { endEdge } from './edge.mjs';

const setup = process.argv[2] || 'plain', [part, parts] = (process.argv[3] || '1/1').split('/').map(Number), only = process.argv[4];
const debugPort = +process.env.STATE_PORT || 9361;
const root = resolve('src'), output = resolve('dist/ui-state', `${Date.now()}-${process.pid}`);
mkdirSync(output, { recursive: true });
const server = createServer((req, res) => {
  const path = resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!path.startsWith(root + '\\')) { res.writeHead(403).end(); return; }
  try {
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
    res.setHeader('Content-Type', types[extname(path)] || 'application/octet-stream');
    // The simulator tells no other window that settings were saved: here it can.
    if (path.endsWith('engine.js')) { res.end(readFileSync(path, 'utf8').replace('onSettingsChanged() {', 'onSettingsChanged(cb) { (window.told ||= []).push(cb);')); return; }
    res.end(readFileSync(path));
  } catch (e) { if (e.code !== 'ENOENT') console.error(`Couldn't serve ${path}: ${e.message}`); res.writeHead(404).end(); }
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok));
const port = server.address().port;
const edge = spawn(process.env.EDGE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ['--headless=new', `--remote-debugging-port=${debugPort}`, `--user-data-dir=${output}/profile`, '--mute-audio', '--window-size=1440,1000', 'about:blank'],
  { stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let socket;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try { target = (await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json()).find(t => t.type === 'page'); } catch {}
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

  await send('Runtime.enable'); await send('Page.enable');
  const url = `http://127.0.0.1:${port}/index.html?edition=3${setup === 'panel' ? '&panel' : '&chrome'}`;
  const start = {
    plain: { theme: 'graphite' }, panel: { theme: 'graphite' },
    // As many people use it: no device names, no Solo, Mono and EQ, a few channels away.
    hidden: { theme: 'clay', hideSoloMono: true, appearance: Object.fromEntries([0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => [[`strip-${i}`, { hideSub: true, hidden: i === 4 }], [`bus-${i}`, { hideSub: true, hidden: i > 1 }]])) },
  }[setup];
  assert(start, 'plain, hidden or panel');
  // The real app doesn't send its state again just because settings were saved.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `addEventListener('DOMContentLoaded', () => {
    const t = setInterval(() => { if (typeof engine === 'undefined') return; clearInterval(t);
      const save = engine.saveSettings; engine.saveSettings = function (v) { const on = this.onState; this.onState = null; try { return save.call(this, v); } finally { this.onState = on; } }; }, 1);
  });` });
  await send('Page.navigate', { url });
  await sleep(1000);
  const base = JSON.stringify({ usagePing: false, setupGuide: 'done', themeMotion: 'off', askNewApps: false, ...start });
  const ready = async () => {
    for (let i = 0; i < 100; i++) {
      if (await run(`!window.beforeReload && typeof settings !== 'undefined' && typeof chans !== 'undefined' && chans.some(ch => ch.mixerEl && ch.data) && document.fonts.status === 'loaded'`).catch(() => false)) break;
      await sleep(50);
    }
    // A script that didn't arrive or stopped halfway: say that, not what breaks later because of it.
    assert(await run(`typeof chans !== 'undefined' && chans.length > 0`).catch(() => false), `The page didn't start: ${errors.join('; ') || 'no error'}`);
    await run(FINGERPRINT);
    await sleep(450);
  };
  // What there is to see: every visible element's place, text and state. Not what moves by itself.
  const FINGERPRINT = `window.sees = () => {
    document.activeElement?.blur();
    document.getAnimations().forEach(a => { try { if (a instanceof CSSTransition) a.finish(); } catch {} });
    const out = { body: [...document.body.classList].filter(c => !/^(kbd|modal|is-idle)/.test(c)).sort().join(' ') }, n = {};
    const skip = '.meter, .toast, .travel, .readout, .app-chips, .status, #updateWrap, svg *';
    for (const e of document.querySelectorAll('.bar, .bar *, #desk, #desk *, #miniView, #miniView *, .app-tray, .app-tray *')) {
      if (e.closest(skip)) continue;
      const r = e.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') continue;
      const strip = e.closest('.strip, .mini-row'), ch = strip && chans.findIndex(c => c.mixerEl === strip || c.miniEl === strip);
      const name = (strip ? 'ch' + ch + ' ' : '') + e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + [...e.classList].sort().map(c => '.' + c).join('');
      const key = name + ' ' + (n[name] = (n[name] || 0) + 1);
      const s = getComputedStyle(e);
      out[key] = [r.x, r.y, r.width, r.height].map(Math.round).join(',') + ' ' + (e.children.length ? '' : (e.textContent || '').trim()) + ' ' + (e.disabled ? 'off ' : '') + (e.getAttribute('aria-pressed') || '') + ' ' + s.color + ' ' + (+s.opacity).toFixed(1);
    }
    return out;
  };
  window.sets = () => Object.fromEntries([...document.querySelectorAll('#settingsContent [id]')].map(e => [e.id, [e.hidden, !!e.disabled, e.type === 'checkbox' ? e.checked : e.tagName === 'SELECT' ? e.value : ''].join(' ')]));
  0`;
  const look = async () => JSON.parse(await run(`(async () => { settingsDlg.open && settingsDlg.close(); document.querySelectorAll('dialog[open]').forEach(d => d.close()); await new Promise(ok => setTimeout(ok, 420)); await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok))); const mixer = sees(); ${setup === 'panel' ? 'return JSON.stringify({ mixer, settings: {} });' : ''} openSettings(); await new Promise(ok => setTimeout(ok, 60)); const s = sets(); settingsDlg.close(); return JSON.stringify({ mixer, settings: s }); })()`));
  const near = (a, b) => {
    if (a === b) return true;
    const [p, ...x] = (a || '').split(' '), [q, ...y] = (b || '').split(' ');
    if (x.join(' ') !== y.join(' ')) return false;
    const m = p.split(','), k = q.split(',');
    return m.length === 4 && k.length === 4 && m.every((v, i) => Math.abs(v - k[i]) <= 1);
  };
  const differs = (a, b) => ['mixer', 'settings'].flatMap((w) => [...new Set([...Object.keys(a[w]), ...Object.keys(b[w])])]
    .filter((k) => !near(a[w][k], b[w][k])).map((k) => `${w} ${k}: ${a[w][k] ?? 'not there'}  ⟷  ${b[w][k] ?? 'not there'}`));
  const fresh = async (saved) => {
    await run(`localStorage.setItem('sleekmeeter-preview-settings', ${JSON.stringify(saved)}); window.beforeReload = true; location.reload()`);
    await ready();
  };
  await fresh(base);

  // [name, do it, undo it]. Without an undo it's only compared with a fresh start.
  if (setup === 'panel') {
    const away = { 'strip-0': { hidden: true }, 'strip-1': { color: 'pink', icon: 'music' }, 'strip-2': { panel: false }, 'bus-1': { hideSub: true, panel: false } };
    const changes = [{ panelIcons: false }, { panelMute: false }, { panelMeters: false }, { panelScale: 80 }, { panelOpacity: 60 }, { panelDocked: true }, { panelRestore: true }, { panelDiscord: true }, { panelMicFx: true }, { panelAppIcons: false },
      { appearance: away }, { order: { strip: [3, 2, 1, 0, 4, 5, 6, 7], bus: [1, 0, 2, 3, 4, 5, 6, 7] } }, { language: 'de' }, { theme: 'clay' }, { theme: 'terminal', appearance: away, panelIcons: false }];
    const bad = [];
    for (const c of changes) {
      await fresh(base);
      const before = await look(), was = await run('JSON.stringify(engine.settings)'), next = JSON.stringify({ ...JSON.parse(was), ...c });
      const tell = (v) => run(`(() => { const s = ${v}; engine.settings = JSON.parse(JSON.stringify(s)); for (const cb of told) cb(JSON.parse(JSON.stringify(s))); })()`);
      await tell(next);
      const after = await look();
      await tell(was);
      const back = differs(await look(), before);
      await fresh(next);
      const other = differs(after, await look());
      for (const [what, l] of [['put back', back], ['not as after a restart', other]]) if (l.length) bad.push(`${JSON.stringify(c)}, ${what} (${l.length}):\n    ${l.slice(0, 5).join('\n    ')}`);
    }
    if (errors.length) bad.push('Uncaught errors: ' + [...new Set(errors)].join('; '));
    if (bad.length) throw new Error(`The tray panel doesn't follow:\n${bad.join('\n')}`);
    console.log(`PASS: the tray panel follows ${changes.length} changes made in the mixer.`);
  } else {
  const boxes = await run(`(() => { openSettings(); const l = [...document.querySelectorAll('#settingsContent input[type=checkbox][id]')].map(e => e.id); settingsDlg.close(); return l; })()`);
  assert(boxes.length > 50, 'Settings has its checkboxes');
  const act = (a) => `menuAction('${a}')`, sel = (id, v) => `$('#${id}').value = '${v}'; $('#${id}').dispatchEvent(new Event('change', { bubbles: true }))`;
  const themes = await run('THEMES.map(t => t[0])');
  const steps = [
    ...boxes.map((id) => [id, `$('#${id}').click()`, `$('#${id}').click()`]),
    ['device names', act('subs'), act('subs')],
    ['focused mixer', act('simple'), act('simple')],
    ['window in place', act('fixwindow'), act('fixwindow')],
    ['app tray', 'settings.appTray = !settings.appTray; saveSettings(); applyTray(); await pollTray()', 'settings.appTray = !settings.appTray; saveSettings(); applyTray()'],
    ['mini mode', 'setMini(true, true)', 'setMini(false, true)'],
    ['Game / Chat button', sel('setBalanceButton', 'never'), sel('setBalanceButton', 'always')],
    ['one device name', 'setLook(chans[2], { hideSub: !look(chans[2]).hideSub })', 'setLook(chans[2], { hideSub: !look(chans[2]).hideSub })'],
    ['hide a channel', 'setLook(chans[0], { hidden: true })', 'setLook(chans[0], { hidden: false })'],
    ['hide an output', 'const b = chans.find(c => c.kind === "bus"); setLook(b, { hidden: true })', 'const b = chans.find(c => c.kind === "bus"); setLook(b, { hidden: false })'],
    ['a channel\'s color and icon', 'setLook(chans[1], { color: "pink", icon: "music" })', null],
    ['language', sel('setLanguage', 'de'), sel('setLanguage', '')],
    ...themes.filter((t) => t !== start.theme).map((t) => [`theme ${t}`, `settings.theme = '${t}'; applyTheme(); saveSettings()`, `settings.theme = '${start.theme}'; applyTheme(); saveSettings()`]),
    ['channel order', 'reorderAnimated("strip", [...orderList("strip")].reverse()); saveSettings(); await new Promise(ok => setTimeout(ok, 400))', act('resetorder')],
    // From a shortcut, a Stream Deck key or a scene: the window is only told what's saved now.
    ['sound settings from elsewhere', 'const fx = { [chans[1].prefix]: { eq: "bass", level: "night" } }; engine._soundFx(fx); await engine.saveSettings(settings)', 'engine._soundFx({}); await engine.saveSettings(settings)'],
    ['mic clean-up from elsewhere', 'window.was = settings.micFx; engine._micEngine({ ...settings.micFx, chains: [{ id: "x", target: chans[2].prefix, on: true, plugins: [] }] }); await engine.saveSettings(settings)', 'engine._micEngine(window.was); await engine.saveSettings(settings)'],
    ['showing hidden channels', '$$("[data-reveal]").forEach(b => b.hidden || b.click())', '$$("[data-reveal]").forEach(b => b.hidden || b.click())', true],
    ['channel drawer', 'openDrawer(chans[0])', 'closeDrawer()', true],
    ['picking channels', 'togglePicked(chans[0]); togglePicked(chans[1])', 'clearPicked()', true],
    ['lighting up an output\'s inputs', 'setFeedFocus(chans.find(c => c.kind === "bus"))', 'setFeedFocus(null)', true],
    ['an output\'s mix', 'pickMix(chans.find(c => c.kind === "bus").i)', 'pickMix(-1)', true],
    ...['quick', 'events', 'options', 'windevs', 'eq', 'mixhistory', 'mixcoach', 'views', 'voice', 'balance', 'outbalance', 'sleep', 'delay', 'chain', 'coach', 'crackle', 'drivers', 'history', 'spectrum']
      .map((a) => [`window: ${a}`, `${act(a)}; await new Promise(ok => setTimeout(ok, 250))`, '0', true]),
    ['a battery', 'engine._battery([{ device: chans.find(c => c.kind === "bus").data.device, percent: 80 }])', 'engine._battery([])', true],
  ];
  // Live readings, which say something else a moment later, and one that's never kept.
  const LIVE = { loudOn: 1300 }, NOT = /^settings (micSound\w+|setupEnableControls):|#loudValue/;
  // Several changes in a row, in any order: what one leaves behind only shows after another.
  // Always the same ones. WALKS=40 WALK_SEED=7 tries others.
  const alone = new Set(['loudOn', 'setDuck', 'setFades', 'setupEnableControls', 'mini mode']);
  const kept = steps.filter(([name, , , passing]) => !passing && !alone.has(name));
  let seed = (+process.env.WALK_SEED || 1) * 7919 + (setup === 'plain' ? 0 : 1);
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  // Switches of the mixer itself more often than the others.
  const layoutOnes = kept.filter(([name]) => !name.startsWith('theme ') && (!boxes.includes(name) || /^set(Hide|Focused|Surround|RouteNames|Extra|Streamer|WhySilent|Lock|Window)/.test(name)));
  for (let w = 1; w <= (+process.env.WALKS || 8); w++) {
    const names = [], js = [], on = new Set();
    for (let i = 0; i < 10; i++) {
      const list = random(4) ? layoutOnes : kept, [name, go, back] = list[random(list.length)];
      const undo = on.has(name) && back;
      if (undo) on.delete(name); else on.add(name);
      names.push(undo ? `${name} back` : name);
      js.push(`{ ${undo ? back : go}; } await new Promise(ok => setTimeout(ok, 60));`);
    }
    steps.push([`one after another: ${names.join(', ')}`, js.join('\n'), null]);
  }
  const mine = steps.filter((s, i) => (only ? s[0].includes(only) : i % parts === part - 1));
  const bad = [];
  const go = (js) => run(`(async () => { const $$ = (q) => [...document.querySelectorAll(q)]; ${js} })()`);
  for (const [name, on, off, passing] of mine) {
    await fresh(base);
    const before = await look();
    const told = (what, all) => { const list = all.filter((d) => !NOT.test(d)); if (list.length) bad.push(`${name}, ${what} (${list.length}):\n    ${list.slice(0, 5).join('\n    ')}`); };
    try {
      await go(on);
      if (LIVE[name]) await sleep(LIVE[name]);
      const after = await look();
      if (off) { await go(off); told('switched back', differs(await look(), before)); }
      if (passing) continue;
      // Again (it was undone), then as it looks after starting with that saved.
      if (off) { await go(on); await sleep(LIVE[name] || 0); told('a second time', differs(await look(), after)); }
      await sleep(300);
      await fresh(await run(`localStorage.getItem('sleekmeeter-preview-settings')`));
      if (LIVE[name]) await sleep(LIVE[name]);
      told('not as after a restart', differs(after, await look()));
    } catch (e) { bad.push(`${name}: ${e.message}`); }
  }
  // A small window and back.
  if (part === 1 && !only) {
    const size = async (width, height) => { await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(500); };
    await size(1440, 900); await fresh(base);
    const big = await look();
    for (const [w, h] of [[760, 520], [1440, 420], [1000, 330]]) {
      await size(w, h);
      const small = await look();
      await fresh(base);
      const told = differs(small, await look());
      if (told.length) bad.push(`${w}x${h}, not as after a restart (${told.length}):\n    ${told.slice(0, 5).join('\n    ')}`);
      await size(1440, 900);
      const back = differs(await look(), big);
      if (back.length) bad.push(`back from ${w}x${h} (${back.length}):\n    ${back.slice(0, 5).join('\n    ')}`);
    }
  }
  if (errors.length) bad.push('Uncaught errors: ' + [...new Set(errors)].join('; '));
  if (bad.length) { console.log(bad.join('\n')); process.exitCode = 1; }
  else console.log(`PASS: ${mine.length} changes in the ${setup} setup look the same as after a restart, and go back.`);
  }
} finally {
  if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ id: 999999, method: 'Browser.close' }));
  socket?.close(); await endEdge(edge, `${output}/profile`); server.close();
}
