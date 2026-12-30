// The OBS overlay: designing it (parts, dragging, themes, layouts) and the page OBS loads, which
// shows that design, or the simple overlay when there is none.
//   node tests/overlay.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { openPage, sleep } from './page.mjs';

const L = createRequire(import.meta.url)('../src/theme-maker.js');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
let data = null, arts = 0;
const answer = (url) => {
  if (url.pathname === '/overlay') return { type: 'text/html', body: readFileSync('src-tauri/overlay.html') };
  if (url.pathname === '/api/art') { arts++; return { type: 'image/png', body: png }; }
  if (url.pathname === '/api/overlay') return { body: data };
  return null;
};
const p = await openPage('overlay', 9363, { answer, size: [1280, 800] });
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  await step(`SONG().on = true; openOverlayDesigner(); await sleep(200)`);
  assert.deepEqual(await p.run(`Object.entries(settings.obsOverlay.parts).filter(([, x]) => x.on).map(([k]) => k)`), ['badge', 'meter', 'song', 'sound'], 'starts as what the overlay shows already');
  await step(`for (const k of ['talk', 'levels', 'clock']) overlayDlg.querySelector('[data-row="' + k + '"] input').click(); await sleep(150)`);
  assert.equal(await p.run(`document.querySelectorAll('#overlayStage .ov-part:not([hidden]) > :not([hidden])').length`), 7, 'every part can be seen');
  await p.waitFor(`overlayDlg.getAnimations().every((a) => a.playState === 'finished')`, 'the window has opened');
  // Dragging follows the pointer; near the middle it snaps.
  const box = (k) => p.run(`(() => { const r = overlayStage.parts['${k}'].getBoundingClientRect(), s = document.querySelector('#overlayStage').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, l: r.left, t: r.top, sx: s.left, sy: s.top, sw: s.width, sh: s.height }; })()`);
  const mouse = (type, x, y) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  let b = await box('badge');
  await mouse('mousePressed', b.x, b.y); await mouse('mouseMoved', b.x + 40, b.y + 30); await mouse('mouseMoved', b.x + 150, b.y + 90); await mouse('mouseReleased', b.x + 150, b.y + 90); await sleep(120);
  let c = await box('badge');
  assert(Math.abs(c.x - b.x - 150) < 3 && Math.abs(c.y - b.y - 90) < 3, `follows the pointer: ${c.x - b.x}, ${c.y - b.y}`);
  await mouse('mousePressed', c.x, c.y); await mouse('mouseMoved', c.x + 9, c.y); await mouse('mouseMoved', b.sx + b.sw / 2 + 3, c.y); await sleep(50);
  assert.equal(await p.run(`document.querySelector('#overlayStage').classList.contains('guide-x')`), true);
  await mouse('mouseReleased', b.sx + b.sw / 2 + 3, c.y); await sleep(50);
  assert.equal(await p.run(`settings.obsOverlay.parts.badge.x`), 50);
  await step(`overlayStage.parts.badge.focus(); overlayStage.parts.badge.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }))`);
  assert.equal(await p.run(`settings.obsOverlay.parts.badge.x`), 55, 'the arrow keys move it too');
  await step(`$('#overlayTheme').value = 'bubblegum'; $('#overlayTheme').dispatchEvent(new Event('change')); $('#overlayLayouts').children[0].click(); await sleep(400)`);
  assert.equal(await p.run(`document.querySelector('#overlayStage').style.getPropertyValue('--ov-accent')`), L.tokens(L.bundled('bubblegum'))['--amber']);
  await p.shot('designer');
  const design = await p.run(`settings.obsOverlay`);
  // The page OBS loads, with the same design.
  const base = { brb: false, strips: [{ mute: false }, { mute: true }], mic: 1, levels: { inputs: [[-20, -20], [-9, -12]], outputs: [] }, sound: { name: 'Air horn', ageMs: 100 }, theme: 'totality', look: null, looks: {},
    song: { title: 'Night Drive', artist: 'The Band', art: 'ab1' }, talk: [{ name: 'Alex', on: true }, { name: 'Sam', on: false }], channels: [{ i: 0, name: 'Mic', color: 'rose', mute: false }, { i: 1, name: 'Game', color: 'cyan', mute: true }] };
  data = { ...base, design };
  await p.resize(1920, 1080);
  await p.go('overlay?k=test', `!document.getElementById('stage').hidden && !!document.querySelector('.ov-song img[src^="blob:"]')`);
  assert.deepEqual(await p.run(`[...document.querySelectorAll('.ov-badge, .ov-sound, .ov-song b, .ov-who span')].map((e) => e.textContent)`), ['Muted', 'Alex', 'Night Drive', 'Air horn']);
  assert.equal(await p.run(`getComputedStyle(document.body).backgroundColor`), 'rgba(0, 0, 0, 0)');
  assert.deepEqual(await p.run(`[...document.querySelectorAll('.ov-part:not([hidden])')].every((e) => { const r = e.getBoundingClientRect(); return r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; })`), true, 'every part stays inside');
  await sleep(400);
  assert.equal(arts, 1, 'the picture is only fetched when the song changes');
  // A change in the designer shows without loading the page again.
  data = { ...base, design: { ...design, everyone: true, theme: '', parts: { ...design.parts, song: { on: false } } } };
  await p.waitFor(`document.querySelectorAll('.ov-who').length === 2 && document.querySelector('[data-part="song"]').hidden`);
  assert.equal(await p.run(`document.getElementById('stage').style.getPropertyValue('--ov-accent')`), '');
  // Without a design, or with options in the address: the simple overlay, as before.
  data = { ...base, design: null };
  await p.waitFor(`document.getElementById('stage').hidden && document.getElementById('sound').textContent === 'Air horn' && document.getElementById('song').classList.contains('show')`);
  data = { ...base, design };
  await p.go('overlay?k=test&show=badge&mic=1', `document.getElementById('badge').textContent === 'Muted'`);
  assert.equal(await p.run(`document.getElementById('stage').hidden`), true);
  assert.deepEqual(p.errors, []);
  console.log('PASS: the OBS overlay', p.output);
} finally { await p.close(); }
