// Trying a scene before keeping it, a fade for each scene, and the scene morph.
//   node tests/scene-tools.mjs
import assert from 'node:assert/strict';
import { openPage, sleep } from './page.mjs';

const p = await openPage('scene-tools', 9366);
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  const mix = () => p.run(`chans.map((c) => [c.gain, c.data.mute])`);
  // Two scenes: "Loud" as it is, "Quiet" with the first input down and the second muted.
  await step(`setGain(chans[0], -2); await sleep(150); await engine.saveScene('Loud');
    setGain(chans[0], -30); setToggles([[chans[1], 'Mute', true]]); await sleep(200); await engine.saveScene('Quiet');
    setGain(chans[0], -2); setToggles([[chans[1], 'Mute', false]]); await sleep(200); $('#scenesBtn').click(); await sleep(300)`);
  const mine = await mix();
  // Listen first: the scene plays, and the bar goes back and forth.
  await step(`await openScenePreview('Quiet')`);
  await step(`$('#sceneFade').value = '3000'; $('#sceneFade').dispatchEvent(new Event('change'))`);
  assert.deepEqual(await p.run(`settings.sceneFades`), { Quiet: 3000 });
  await step(`$('#sceneTry').click(); await sleep(500)`);
  await p.waitFor(`!sceneTrial?.busy`, 'the scene is in');
  assert.equal(await p.run(`dlg.open || $('#sceneTrial').hidden`), false, 'the bar is over the mixer');
  assert.deepEqual((await mix()).slice(0, 2), [[-30, false], [mine[1][0], true]]);
  await p.shot('trying');
  await step(`$('#trialMine').click(); await sleep(400)`);
  assert.deepEqual(await mix(), mine, 'your own mix');
  assert.equal(await p.run(`$('#trialMine').getAttribute('aria-pressed')`), 'true');
  await step(`$('#trialScene').click(); await sleep(400)`);
  assert.equal((await mix())[0][0], -30, 'the scene again');
  // Something changed while trying is stepped over with it.
  await step(`setGain(chans[2], -11); await sleep(900); $('#trialBack').click(); await sleep(600)`);
  assert.deepEqual(await mix(), mine, 'Go back');
  assert(await p.run(`$('#sceneTrial').hidden`));
  await step(`tryScene('Quiet'); await sleep(500); $('#trialKeep').click(); await sleep(300)`);
  assert.equal((await mix())[0][0], -30); assert(await p.run(`$('#sceneTrial').hidden`));
  await step(`await undoScene('Quiet'); await sleep(200)`);
  assert.deepEqual(await mix(), mine, 'kept, and still one Undo away');

  // The morph.
  await step(`$('#scenesBtn').click(); await sleep(300)`);
  assert(await p.run(`morphSlider.disabled`), 'nothing to move before two scenes are chosen');
  const choose = (id, v) => step(`$('${id}').value = '${v}'; $('${id}').dispatchEvent(new Event('change')); await sleep(150)`);
  await choose('#morphA', 'Loud'); await choose('#morphB', 'Quiet');
  const slide = (v) => step(`morphSlider.value = ${v}; morphSlider.dispatchEvent(new Event('input')); await sleep(250)`);
  await slide(50);
  const half = await mix();
  assert(half[0][0] < -2 && half[0][0] > -30, `halfway: ${half[0][0]}`);
  assert.equal(half[1][1], false, 'still fading out');
  assert.match(await p.run(`$('#morphStatus').textContent`), /50 % Loud · 50 % Quiet/);
  await step(`$('#morphPanel').scrollIntoView({ block: 'center' })`);
  await p.shot('morph');
  await slide(100);
  assert.deepEqual((await mix())[0], [-30, false]); assert.equal((await mix())[1][1], true);
  await step(`$('#morphPinToggle').click(); $('#morphGlide').click(); dlg.close(); await sleep(300)`);
  assert.deepEqual(await p.run(`engine.actions?.at(-1)`), ['morph', 'other']);
  assert.equal(await p.run(`$('#morphPin').hidden`), false);
  await p.shot('pinned');
  await step(`await stepMixer(false, true); await sleep(200)`);
  assert.deepEqual(await mix(), mine, 'Undo gives the mix from before the morph');
  // The other side swaps, a rename follows, a deletion switches it off.
  await choose('#morphA', 'Quiet');
  assert.deepEqual(await p.run(`[settings.morph.a, settings.morph.b]`), ['Quiet', 'Loud']);
  await step(`const to = await engine.renameScene('Quiet', 'Night'); renameEverywhere('scene', 'Quiet', to); await renderScenes()`);
  assert.deepEqual(await p.run(`[settings.morph.a, settings.sceneFades.Night, settings.sceneFades.Quiet]`), ['Night', 3000, undefined].map((x) => x ?? null));
  await step(`await engine.deleteScene('Night'); await renderScenes()`);
  assert.equal(await p.run(`$('#morphPin').hidden && morphSlider.disabled`), true);
  // A shortcut's row has where to and how long.
  assert.deepEqual(await step(`const h = { action: 'morph', target: '' }; const box = targetBox(h, () => {}); const i = box.querySelector('input'); i.value = 5; i.dispatchEvent(new Event('change')); return [h.target, box.querySelectorAll('option').length]`), ['other:5', 4]);
  assert.deepEqual(p.errors, []);
  console.log('PASS: trying scenes and the scene morph', p.output);
} finally { await p.close(); }
