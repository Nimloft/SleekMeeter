// Your year in sound: its cards, its picture, a year with too little in it, and deleting it.
//   node tests/recap.mjs
import assert from 'node:assert/strict';
import { openPage } from './page.mjs';

const p = await openPage('recap', 9376);
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  await step(`await openRecap(); await sleep(400)`);
  assert.equal(await p.run(`recapCards.length`), 6);
  const said = [];
  for (let i = 0; i < 6; i++) {
    said.push(await p.run(`recapStage.querySelector('strong').textContent`));
    await p.run('document.getAnimations().forEach((a) => { try { a.finish(); } catch {} })');
    await p.shot(`card-${i + 1}`);
    if (i < 5) await step(`$('#recapNext').click(); await sleep(400)`);
  }
  assert.deepEqual(said, ['688 hours', 'Spotify', 'Evening regular', 'Airhorn', 'Daft Punk', 'That was your year']);
  assert.equal(await p.run(`$('#recapNext').textContent`), 'Start over');
  // The picture isn't empty, and nothing runs off a card.
  assert(await p.run(`(() => { const c = $('.recap-pic'), d = c.getContext('2d').getImageData(0, 0, 1080, 1350).data, seen = new Set(); for (let i = 0; i < d.length; i += 4004) seen.add(d[i] + ',' + d[i + 1] + ',' + d[i + 2]); return seen.size; })()`) > 4);
  for (let i = 0; i < 6; i++) assert.equal(await p.run(`(recapGo(${i}), recapStage.scrollWidth <= recapStage.clientWidth)`), true, `card ${i + 1} fits`);
  // Every time of day has a name.
  assert.deepEqual(await p.run(`[2, 8, 13, 19].map((h) => recapKind(Array.from({ length: 24 }, (_, i) => (i === h ? 9 : 0) + (i === (h + 1) % 24 ? 8 : 0) + (i === (h + 23) % 24 ? 8 : 0) + (i === (h + 2) % 24 ? 7 : 0) + (i === (h + 22) % 24 ? 7 : 0)))[0])`), ['Night owl', 'Early bird', 'Daylight listener', 'Evening regular']);
  await step(`recap.years['2027'] = { ...recap.years['2026'], secs: 60 }; showRecapYear('2027')`);
  assert.equal(await p.run(`recapStage.querySelector('strong').textContent`), "It's still early");
  await step(`const b = document.querySelector('#recapClearRow button'); b.click(); await sleep(50); b.click(); await sleep(200)`);
  assert.deepEqual(await p.run(`[$('#recapClearRow').hidden, $('#recapNav').hidden]`), [true, true]);
  await step(`$('#recapOn').click(); await saveNow()`);
  assert.equal(await p.run(`engine.settings.recap`), false);
  assert.deepEqual(p.errors, []);
  console.log('PASS: your year in sound', p.output);
} finally { await p.close(); }
