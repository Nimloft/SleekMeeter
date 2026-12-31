// Presses every button, tab, switch, link and fold in every window, menu and Settings section, in
// the real page with the bundled simulator. Each has to be reachable (nothing lying on top of it),
// and pressing it may not cause a script error or leave "undefined" or "NaN" on screen.
//   node tests/every-button.mjs [theme ...] [--edition=3] [--view=dialog:eqDlg] [--report]
// Without a name: every theme. --report also lists the messages Sleekmeeter showed as errors.
import { readFileSync } from 'node:fs';
import { openPage, sleep } from './page.mjs';
import { open, allViews } from './views.mjs';

const args = process.argv.slice(2), flag = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split('=')[1];
const themes = args.filter((a) => !a.startsWith('--')), edition = flag('edition') || '3', onlyView = flag('view');
if (!themes.length) {
  const start = readFileSync('src/app/20-start.js', 'utf8');
  themes.push(...[...start.slice(start.indexOf('const THEMES'), start.indexOf('\n];')).matchAll(/^\s*\["([a-z]+)"/gm)].map((m) => m[1]));
}

// Runs in the page. Presses what hasn't been pressed yet; `done` survives a page that reloads itself.
async function press(view, root, theme) {
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), KEY = 'pressed ' + view;
  const done = new Set(JSON.parse(sessionStorage.getItem(KEY) || '[]')), found = [];
  const box = () => document.querySelector(root);
  const seen = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().height > 1;
  const label = (e) => (e.getAttribute('aria-label') || e.title || e.innerText || e.closest('label')?.innerText || '').trim().replace(/\s+/g, ' ').slice(0, 50);
  const txt = (e) => (e.innerText || '').trim();
  const list = () => {
    const n = {}, tabs = [...(box()?.querySelectorAll('[role="tab"][aria-selected="true"]') || [])].filter(seen).map((t) => t.dataset.tab || txt(t)).join('/');
    const late = (e) => e.matches('#drawerClose, [value="cancel"]') || /^(close|full mixer|mini mode)/i.test(label(e)) ? 2 : e.matches('[role="tab"]') ? 1 : 0;
    return [...(box()?.querySelectorAll('button, [role="button"], [role="tab"], a[href], summary, input[type="checkbox"], input[type="radio"]') || [])].filter((e) => !e.disabled && seen(e)).map((e) => {
      // Text changes with what's pressed: count places instead, so nothing is pressed forever.
      const base = e.id ? '#' + e.id : e.tagName.toLowerCase() + [...e.classList].filter((c) => !/^(on|active|sel|open|busy|seen)/.test(c)).map((c) => '.' + c).join('') + (e.dataset.act || e.dataset.tool || e.dataset.tab || '');
      const tab = e.matches('[role="tab"]') ? '' : tabs;
      return { e, late: late(e), n: n[base] = (n[base] || 0) + 1, key: `${tab} ${base} ${n[base]}` };
      // What's in a tab before the next tab, and what closes the window last.
      // Rows that "Add" keeps adding are all alike: 60 of a kind is enough.
    }).filter((x) => x.n <= 60).sort((a, b) => a.late - b.late);
  };
  const mini = view === 'mini';
  const shown = () => { const b = box(); return b && seen(b) && (!b.matches('dialog') || b.open) && (!view.startsWith('panel:') || document.body.classList.contains('is-panel')) && (!/^(mixer|mini)$/.test(view) || document.body.classList.contains('is-mini') === mini); };
  let last = 0;
  for (let i = 0; i < 1500; i++) {
    if (!shown()) return { again: true, found };
    const next = list().find((x) => !done.has(x.key));
    if (!next) return { again: false, found, pressed: done.size };
    const { e, key } = next, name = label(e), errors = window.__errors.length, warned = window.__warned.length;
    done.add(key); sessionStorage.setItem(KEY, JSON.stringify([...done]));
    e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
    const control = e.closest('label') || e;
    let top, toast;
    const free = () => {
      const r = e.getClientRects()[0] || e.getBoundingClientRect();
      top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      toast = top?.closest?.('.toast');
      return toast || (top && (control.contains(top) || top.contains(e) && e.matches('input')));
    };
    // Still moving into place, or a menu from the press before that opened late: look again once that's done.
    if (!free()) { await wait(400); if (view === 'mixer') document.body.click(); document.querySelectorAll('[popover]').forEach((p) => { if (p !== box() && !p.contains(box()) && p.id !== 'toast' && p.matches(':popover-open')) p.hidePopover(); }); if (e.isConnected && seen(e)) e.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' }); }
    if (e.isConnected && seen(e) && !free()) found.push({ kind: 'covered', key, name, by: top ? (top.closest('button') ? `button ${label(top.closest('button'))} > ` : '') + top.tagName.toLowerCase() + (top.id ? '#' + top.id : '') + '.' + [...top.classList].join('.') : 'outside the window' });
    window.__now = `${view} ${key} "${name}"`;
    const stay = (ev) => ev.preventDefault();
    if (e.matches('a[href]')) e.addEventListener('click', stay, { once: true });
    e.click();
    await wait(35);
    for (const m of window.__errors.slice(errors)) found.push({ kind: 'error', key, name, what: m });
    for (const m of window.__warned.slice(warned)) found.push({ kind: 'message', key, name, what: m });
    const words = document.body.innerText.match(/.{0,30}(\bundefined\b|\bNaN\b|\[object \w+\]|\bInfinity\b).{0,30}/);
    if (words && words[0] !== last) { last = words[0]; found.push({ kind: 'text', key, name, what: words[0] }); }
    // Whatever it opened goes again, and the theme under test stays.
    const mine = box();
    if (typeof gainEdit !== 'undefined' && gainEdit !== mine) gainEdit.matches('[popover]') ? gainEdit.matches(':popover-open') && gainEdit.hidePopover() : gainEdit.hidden = true;
    if (typeof drawerCh !== 'undefined' && drawerCh && !view.startsWith('drawer')) closeDrawer();
    if (typeof clearPicked === 'function') clearPicked();
    document.querySelectorAll('dialog[open]').forEach((d) => { if (d !== mine && !d.contains(mine)) d.close(); });
    document.querySelectorAll('[popover]').forEach((p) => { if (p !== mine && !p.contains(mine) && p.id !== 'toast' && p.matches(':popover-open')) p.hidePopover(); });
    if (typeof settings !== 'undefined' && typeof applyTheme === 'function' && settings.theme !== theme) { settings.theme = theme; applyTheme(); }
  }
  return { again: false, found: [...found, { kind: 'endless', key: view, name: '' }], pressed: done.size };
}
const HOOK = `window.__errors = []; window.__warned = []; window.__now = 'start';
  addEventListener('error', (e) => window.__errors.push(String(e.error?.stack || e.message).slice(0, 400)));
  addEventListener('unhandledrejection', (e) => window.__errors.push('promise: ' + String(e.reason?.stack || e.reason).slice(0, 400)));
  { const was = console.error; console.error = (...a) => { window.__errors.push('console: ' + a.map(String).join(' ').slice(0, 400)); was(...a); }; }
  window.confirm = () => true; window.alert = () => {}; window.prompt = () => null; window.open = () => null; window.close = () => {};
  addEventListener('DOMContentLoaded', () => { const t = setInterval(() => { if (typeof engine === 'undefined') return; clearInterval(t);
    const log = engine.log; engine.log = function (level, msg) { if (level !== 'info') window.__warned.push(level + ': ' + msg); return log.call(this, level, msg); }; }, 1); });`;

// The windows that aren't the mixer's: the tray panel, the mix in its own window and the phone page.
const panelReady = `typeof chans !== 'undefined' && document.querySelectorAll('main *').length > 20`;
const WINDOWS = {
  'panel:rows': { path: `index.html?edition=${edition}&panel`, size: [430, 700], ready: panelReady },
  'panel:columns': { path: `index.html?edition=${edition}&panel`, size: [912, 500], ready: panelReady },
  mixwin: { path: `index.html?edition=${edition}&mixwin`, size: [1180, 520], ready: panelReady },
  phone: { path: 'phone?k=test', size: [390, 800], ready: `document.querySelectorAll('#tab-mix .row').length > 1` },
};
const phone = {
  edition: 3, language: 'en', look: null, connected: true, brb: false, brbSet: true, scene: 'Gaming', scenes: ['Gaming', 'Late night'], sounds: ['Horn', 'Drums'], soundsPlaying: ['Horn'],
  macros: ['Start show'], macrosRunning: [], outputs: ['Desk', 'Headphones'], outputNow: 'Desk', renames: [], duck: true, replay: true,
  strips: ['Mic', 'Game', 'Music'].map((name, i) => ({ key: `Strip[${i}]`, name, color: 'cyan', gain: -3 * i, mute: i === 1, solo: false, a: [true, false, false, false, false], b: [true, false, false], layers: [0, 0, 0, 0, 0, 0, 0, 0] })),
  buses: ['Headphones', 'Speakers', 'A3', 'A4', 'A5', 'Stream', 'B2', 'B3'].map((name, i) => ({ key: `Bus[${i}]`, name, color: 'rose', gain: 0, mute: false, mode: 'normal' })),
  autoUpmix: { available: true, on: false, bus: '', mode: 'UpMix41' }, micFx: { 'Strip[0]': { on: true } }, musicGuardSet: true, musicGuard: false,
  sound: { eq: { 'Bus[0]': true, 'Strip[0]': false }, ab: { 'Bus[0]': 'A' }, voice: {}, presets: ['Night'] }, discord: { ready: true, mute: false },
  loudness: { running: true, integrated: -15.2, target: -14 }, obs: { on: true, connected: true, live: true, recording: false, replay: true, scene: 'Game', scenes: ['Game', 'Break'] },
  media: { song: { title: 'Night Drive', artist: 'The Band' } }, sleep: { on: true, left: 700, minutes: 30, fading: false },
};
const phoneApi = { '/api/state': phone, '/api/levels': { levels: { inputs: phone.strips.map(() => [-20, -18]), outputs: phone.buses.map(() => [-12, -10]) } },
  '/api/apps': { apps: [{ exe: 'spotify.exe', name: 'Spotify', volume: 60, mute: false }] },
  '/api/golive': { items: [{ state: 'ok', label: 'Mic', detail: 'Working' }, { state: 'bad', label: 'Stream', detail: 'No sound' }] }, '/api/manifest': { start_url: '/', scope: '/', icons: [] } };
const answer = (url, req) => url.pathname === '/phone' ? { type: 'text/html', body: readFileSync('src-tauri/remote.html') }
  : url.pathname.startsWith('/api/') ? { body: req.method === 'GET' ? phoneApi[url.pathname] || {} : {} } : null;
let bad = 0, total = 0;
const port = +process.env.BUTTONS_PORT || 9379;
for (const theme of themes) {
  const settings = { usagePing: false, setupGuide: 'done', theme, themeMotion: 'off', askNewApps: false };
  const p = await openPage('every-button', port, { path: `index.html?edition=${edition}`, settings, answer });
  const reports = new Map(), add = (view, f) => { const k = `${f.kind} | ${view} | ${f.name || f.key}${f.by ? ' | under ' + f.by : ''}${f.what ? ' | ' + f.what : ''}`; reports.set(k, f.kind); };
  try {
    await p.send('Page.addScriptToEvaluateOnNewDocument', { source: HOOK });
    // Standard has fewer channels, and the app doesn't open these windows there.
    const none = { 1: /^drawer:.*:5$|^dialog:(eqDlg|voiceDlg|outBalDlg|delayDlg|recDlg)$/, 2: /^drawer:.*:5$|^dialog:voiceDlg$/ }[edition];
    const views = onlyView ? onlyView.split(',') : ['drawer:strip:0', 'drawer:strip:5', 'drawer:bus:0', 'drawer:bus:5', ...Object.keys(WINDOWS), ...(await allViews(p.run)).views].filter((v) => !none?.test(v));
    for (const view of views) {
      await p.run(`localStorage.setItem('sleekmeeter-preview-settings', ${JSON.stringify(JSON.stringify(settings))}); sessionStorage.clear()`);
      if (view === 'panel:columns') await p.run(`localStorage.setItem('sleekmeeter-preview-settings', ${JSON.stringify(JSON.stringify({ ...settings, panelLayout: 'columns' }))})`);
      await p.resize(...(WINDOWS[view]?.size || [1440, 1000]));
      if (view === 'phone') phone.theme = theme;
      await p.go(WINDOWS[view]?.path || `index.html?edition=${edition}`, WINDOWS[view]?.ready);
      let count = 0, opened = 0;
      for (let tries = 0; tries < 120; tries++) {
        try {
          // The preview's tray panel turns into the full mixer when that's opened: go back to it.
          if (view.startsWith('panel:') && !(await p.run(`document.body.classList.contains('is-panel')`))) await p.go(WINDOWS[view].path, panelReady);
          const root = WINDOWS[view] ? 'body' : view.startsWith('drawer:') ? await p.run(`(async () => { openDrawer(chans.filter((c) => c.kind === '${view.split(':')[1]}')[${view.split(':')[2]}]); await new Promise((ok) => setTimeout(ok, 120)); return '#drawer'; })()`)
            : await p.run(`(${open})(${JSON.stringify(view)})`);
          if (!root) break;
          opened++;
          const r = await p.run(`(${press})(${JSON.stringify(view)}, ${JSON.stringify(root)}, ${JSON.stringify(theme)})`);
          for (const f of r.found) add(view, f);
          count = r.pressed ?? count;
          if (!r.again) break;
        } catch (e) {
          // The button started the page again (restoring a backup does): go on from there.
          if (!/context|navigat|Inspected|not defined/i.test(e.message)) { add(view, { kind: 'error', key: 'crawler', what: e.message.slice(0, 300) }); break; }
          await sleep(900);
          await p.waitFor(WINDOWS[view]?.ready || 'document.readyState === "complete" && typeof chans !== "undefined" && chans.some((c) => c.mixerEl)', 'the page came back', 15000);
        }
      }
      if (!opened) add(view, { kind: 'unopened', key: view });
      total += count;
      if (args.includes('--report')) console.log(`  ${theme} ${view}: ${count}`);
    }
  } finally { await p.close(); }
  const real = [...reports].filter(([, kind]) => kind !== 'message');
  bad += real.length;
  for (const [text, kind] of reports) if (kind !== 'message' || args.includes('--report')) console.log(`${theme} ${text}`);
}
console.log(`${bad ? `FAIL: ${bad} problems` : 'PASS'}: pressed ${total} buttons in ${themes.join(', ')} (edition ${edition})`);
process.exitCode = bad ? 1 : 0;
