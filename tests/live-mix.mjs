// Balance my mix, live: the switch, its limit, what each input is, and what it shows.
//   node tests/live-mix.mjs
import assert from 'node:assert/strict';
import { openPage } from './page.mjs';

const p = await openPage('live-mix', 9370);
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  assert.equal(await p.run(`$('#liveMixPill').hidden`), true);
  await step(`openMixCoach(); await sleep(200)`);
  assert.equal(await p.run(`$('#liveMixOpts').hidden`), true);
  await step(`$('#liveMixOn').click(); await sleep(900)`);
  const saved = await p.run(`engine.settings.liveMix`);
  assert.equal(saved.on, true);
  assert.equal(saved.limit, 6);
  assert.equal(saved.roles['Strip[0]'], 'voice', 'the mic is a voice');
  assert(Object.values(saved.roles).includes('game'));
  const texts = await p.run(`[...document.querySelectorAll('#mixCoachList .mc-heard')].map((e) => e.textContent)`);
  assert(texts.includes('In balance') && texts.includes('−1.5 dB') && texts.includes('Waiting…'), texts.join('|'));
  await p.shot('live');
  await step(`const s = $('#liveMixLimit'); s.value = '3'; s.dispatchEvent(new Event('change', { bubbles: true }));
    const pick = document.querySelector('#mixCoachList select'); pick.value = 'skip'; pick.dispatchEvent(new Event('change', { bubbles: true })); await sleep(700)`);
  assert.equal(await p.run(`engine.settings.liveMix.limit`), 3);
  assert.equal(await p.run(`engine.settings.liveMix.roles['Strip[0]']`), 'skip');
  assert.equal(await p.run(`$('#liveMixPill').hidden`), false);
  await step(`mixCoachDlg.close(); await sleep(300); $('#liveMixPill').click(); await sleep(200); $('#liveMixOn').click(); await sleep(400)`);
  assert.deepEqual(await p.run(`[engine.settings.liveMix.on, $('#liveMixPill').hidden, [...document.querySelectorAll('.mc-heard')].some((e) => e.textContent)]`), [false, true, false]);
  assert.deepEqual(p.errors, []);
  console.log('PASS: live balance', p.output);
} finally { await p.close(); }
