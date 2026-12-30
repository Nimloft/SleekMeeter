// The show runner: planning a show, going through it, its clock and the bar in the mixer.
//   node tests/show.mjs
import assert from 'node:assert/strict';
import { openPage } from './page.mjs';

const p = await openPage('show', 9374);
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  await step(`openShow(); await sleep(250)`);
  assert.deepEqual(await p.run(`[$('#showStage').hidden, $('#showEmpty').hidden]`), [true, false], 'an empty show offers an example');
  await step(`$('#showStarter').click(); await sleep(100)`);
  assert.deepEqual(await p.run(`showCues().map((c) => c.name)`), ['Intro', 'Game', 'Break', 'Back to it', 'Outro']);
  assert.equal(await p.run(`$('#showNext').textContent`), 'Start: Intro');
  await step(`$('#showNext').click(); await sleep(250)`);
  assert.deepEqual(await p.run(`[$('#showNow').textContent, $('#showNext').textContent, $('#showTime').textContent, $('#showNote').hidden]`), ['Intro', 'Next: Game', '5:00 left', false]);
  assert.equal(await p.run(`showClock(3700) + ' ' + showClock(65)`), '1:01:40 1:05');
  // Over its time.
  await p.run(`showNow.secs = 312, paintShowClock()`);
  assert.deepEqual(await p.run(`[$('#showTime').textContent, $('#showTime').classList.contains('over')]`), ['0:12 over', true]);
  await step(`$('#showNext').click(); await sleep(200)`);
  await p.shot('running');
  // Editing: a cue's steps, its time, its name (also in a shortcut), its place.
  await step(`settings.hotkeys = [{ keys: 'F9', action: 'cue', target: 'Break' }]; document.querySelectorAll('.cue .cue-head .btn')[2].click(); await sleep(50);
    const mins = document.querySelector('.cue-time input[type=number]'); mins.value = '7'; mins.dispatchEvent(new Event('change')); document.querySelector('.cue-time .check input').click();
    [...document.querySelectorAll('.cue-edit .btn')].find((b) => b.textContent === 'Add a step').click(); await sleep(50)`);
  await p.shot('editing');
  await step(`const n = document.querySelectorAll('.cue-name')[2]; n.value = 'Pause'; n.dispatchEvent(new Event('change')); document.querySelector('[aria-label="Move this cue up"]').click(); await saveNow()`);
  assert.deepEqual(await p.run(`(({ name, mins, auto, steps }) => ({ name, mins, auto, n: steps.length }))(engine.settings.show.cues[1])`), { name: 'Pause', mins: 7, auto: true, n: 2 });
  assert.equal(await p.run(`settings.hotkeys[0].target`), 'Pause');
  assert.equal(await p.run(`CUE_ACTIONS.some(([v]) => v === 'cue')`), false, "a cue can't move the show on");
  // The bar in the mixer, to the end.
  await step(`showDlg.close(); await sleep(250); showGo('#5'); await sleep(200)`);
  assert.deepEqual(await p.run(`[$('#showPin').hidden, $('#showPinName').textContent, $('#showPinNext').textContent]`), [false, 'Outro', 'End the show']);
  await p.shot('bar');
  await step(`$('#showPinNext').click(); await sleep(200)`);
  assert.equal(await p.run(`$('#showPin').hidden`), true);
  assert.deepEqual(p.errors, []);
  console.log('PASS: the show runner', p.output);
} finally { await p.close(); }
