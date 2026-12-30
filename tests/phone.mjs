// The phone page: the mixer's theme, faders that only move when dragged, a real desk when the phone
// is on its side, and a separate mix for each output (Potato).
//   node tests/phone.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { openPage, sleep } from './page.mjs';

const L = createRequire(import.meta.url)('../src/theme-maker.js');
const colours = ['rose', 'violet', 'cyan', 'green', 'amber', 'blue', 'magenta', 'coral'];
const names = ['Mic', 'Guitar', 'Capture card', 'Line in', 'Phone', 'Desktop', 'Music', 'Discord'];
const outs = ['Headphones', 'Speakers', 'Desk monitors', 'Output A4', 'Output A5', 'Stream', 'Recording', 'Friends'];
const state = {
  language: 'en', connected: true, theme: 'totality', look: null, brb: false, brbSet: true, scenes: ['Gaming', 'Late night'], scene: 'Gaming', sounds: ['Horn'], soundsPlaying: [], macros: [], macrosRunning: [], outputs: [], outputNow: '', renames: [],
  strips: names.map((name, i) => ({ key: `Strip[${i}]`, name, color: colours[i], gain: -i * 2, mute: i === 3, solo: false, a: [true, i > 3, false, false, false], b: [i === 0, false, false], layers: [0, -3, -6, 0, 0, -9 + i, 0, 0] })),
  buses: outs.map((name, i) => ({ key: `Bus[${i}]`, name, color: colours[7 - i], gain: 0, mute: false, mode: 'normal' })),
  autoUpmix: { available: true, on: false }, sound: { eq: {}, presets: [] }, micFx: {}, discord: {}, loudness: {}, obs: {}, media: { song: null }, sleep: { on: false },
};
const asked = [];
const answer = async (url, req) => {
  if (url.pathname === '/phone') return { type: 'text/html', body: readFileSync('src-tauri/remote.html') };
  if (!url.pathname.startsWith('/api/')) return null;
  if (req.method === 'POST') { let b = ''; for await (const d of req) b += d; asked.push([url.pathname, JSON.parse(b)]); return { body: {} }; }
  if (url.pathname === '/api/levels') return { body: { levels: { inputs: names.map((_, i) => [-10 - i * 4, -12 - i * 4]), outputs: outs.map((_, i) => [-8 - i * 5, -9 - i * 5]) } } };
  return { body: url.pathname === '/api/state' ? state : url.pathname === '/api/manifest' ? { start_url: '/', scope: '/', icons: [] } : {} };
};
const p = await openPage('phone', 9362, { path: 'phone?k=test', settings: false, size: [390, 800], answer, ready: `document.querySelectorAll('#tab-mix .row').length === 16` });
try {
  const css = (v) => p.run(`getComputedStyle(document.documentElement).getPropertyValue('${v}').trim()`);
  // Real touches: Edge turns them into pointer events, as a phone does.
  const drag = async (n, dx, dy) => {
    const r = await p.run(`(() => { const r = document.querySelectorAll('.fader')[${n}].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`);
    const at = (type, x, y) => p.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await at('touchStart', r.x, r.y);
    for (let i = 1; i <= 6 && (dx || dy); i++) { await at('touchMove', r.x + dx * i / 6, r.y + dy * i / 6); await sleep(16); }
    await at('touchEnd'); await sleep(160);
    return r;
  };
  await p.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  // The colours are the theme's, and the phone can go back to its own.
  assert.equal(await css('--amber'), L.tokens(L.bundled('totality'))['--amber']);
  await p.shot('portrait');
  state.theme = 'my-abcd1234'; state.look = { ...L.bundled('bubblegum'), id: 'my-abcd1234' };
  await p.waitFor(`getComputedStyle(document.documentElement).getPropertyValue('--amber').trim() === '${L.tokens(state.look)['--amber']}'`, 'one of your own themes');
  await p.run(`document.getElementById('look').click()`);
  assert.equal(await p.run(`document.documentElement.style.getPropertyValue('--amber') + document.getElementById('look').textContent`), 'Phone colours');
  await p.run(`document.getElementById('look').click()`);
  // A tap moves nothing, a drag moves it by as much as the finger, and two taps put it on 0 dB.
  asked.length = 0;
  await drag(1, 0, 0); await sleep(400);
  assert.deepEqual(asked, [], 'a stray tap does nothing');
  const r = await drag(1, 30, 0);
  const want = -2 + 30 / (r.w - 30) * 72, got = asked.at(-1)[1];
  assert.equal(got.key, 'Strip[1]'); assert(Math.abs(got.db - want) <= 2, `dragged to ${got.db}, about ${want.toFixed(1)}`);
  await sleep(400); await drag(1, 0, 0); await drag(1, 0, 0);
  assert.deepEqual(asked.at(-1), ['/api/gain', { key: 'Strip[1]', db: 0 }], 'two taps');
  // The stream's own mix.
  await p.run(`[...document.querySelectorAll('.mixes button')].find((b) => b.textContent === 'Stream').click()`);
  assert.deepEqual(await p.run(`[document.querySelectorAll('#tab-mix .row').length, document.querySelectorAll('.fader')[0].getAttribute('aria-valuenow'), document.querySelectorAll('#tab-mix .row > button')[0].getAttribute('aria-pressed'), document.querySelectorAll('#tab-mix .row > button')[1].getAttribute('aria-pressed')]`), [9, '-9', 'true', 'false']);
  asked.length = 0;
  await drag(0, 50, 0);
  assert.equal(asked.at(-1)[0], '/api/layer'); assert.equal(asked.at(-1)[1].bus, 5); assert(asked.at(-1)[1].db > -9);
  await p.run(`document.querySelectorAll('#tab-mix .row > button')[1].click()`); await sleep(100);
  assert.deepEqual(asked.at(-1), ['/api/action', { action: 'route', target: 'Strip[1].B1' }]);
  await p.shot('portrait-mix');
  // On its side: a desk with upright faders, all of it on the screen from top to bottom.
  await p.resize(844, 390, true); await sleep(300);
  await p.shot('landscape-mix');
  await p.run(`document.querySelector('.mixes button').click()`); await sleep(1300);
  const desk = await p.run(`(() => { const f = document.querySelectorAll('.fader')[1].getBoundingClientRect(), b = [...document.querySelectorAll('#tab-mix .row')].map((x) => x.getBoundingClientRect()); return [f.height > f.width * 1.3, b.every((x) => x.bottom <= innerHeight + 1 && x.top === b[0].top), document.documentElement.scrollHeight <= innerHeight + 1, document.documentElement.scrollWidth <= innerWidth]; })()`);
  assert.deepEqual(desk, [true, true, true, true], 'upright faders that fit');
  asked.length = 0;
  await drag(2, 0, -40);
  assert.equal(asked.at(-1)[1].key, 'Strip[2]'); assert(asked.at(-1)[1].db > -4 + 5, `up is louder: ${asked.at(-1)[1].db}`);
  state.theme = 'neon'; state.look = null; await sleep(1000);
  await p.shot('landscape');
  // Banana: no separate mixes.
  state.buses.length = 5; state.strips.forEach((s) => { s.layers = null; }); await sleep(1000);
  assert.equal(await p.run(`document.querySelectorAll('.mixes').length`), 0);
  assert.deepEqual(p.errors, []);
  console.log('PASS: the phone page', p.output);
} finally { await p.close(); }
