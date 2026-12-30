// Soundboard 2.0: record a sound, make a button of a replay, and give buttons a look.
//   node tests/soundboard.mjs
import assert from 'node:assert/strict';
import { openPage, sleep } from './page.mjs';

const p = await openPage('soundboard', 9368);
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  await step(`await engine.soundPickFolder().then(addSounds); $('#soundsBtn').click(); await sleep(200)`);
  const before = await p.run(`SB().sounds.length`);
  // Recording: the mic is picked, the time runs, and it ends up in the trimmer.
  await step(`$('#soundRecord').click(); await sleep(200)`);
  assert.equal(await p.run(`soundRecIn.value`), 'Microphone (Shure MV7)', "the first input's mic");
  await step(`soundRecGo.click(); await sleep(700)`);
  assert(await p.run(`soundRecOn && parseFloat($('#soundRecTime').textContent) > 0.3 && soundRecIn.disabled`));
  await p.shot('recording');
  await step(`soundRecGo.click(); await sleep(250)`);
  assert.deepEqual(await p.run(`[soundRecDlg.open, replayDlg.open, $('#replayTitle').textContent, $('#replaySaveHeld').hidden]`), [false, true, 'New sound', true]);
  await step(`$('#replayName').value = 'Oh no'; $('#replayToSound').click(); await sleep(250)`);
  assert.equal(await p.run(`SB().sounds.length`), before + 1);
  assert.match(await p.run(`SB().sounds.at(-1).path`), /Oh no\.wav$/);
  // The same name again gets a number; closing the recorder throws the recording away.
  await step(`$('#soundRecord').click(); await sleep(150); soundRecGo.click(); await sleep(400); soundRecGo.click(); await sleep(200); $('#replayName').value = 'Oh no'; $('#replayToSound').click(); await sleep(200)`);
  assert.equal(await p.run(`SB().sounds.at(-1).name`), 'Oh no 2');
  await step(`$('#soundRecord').click(); await sleep(150); soundRecGo.click(); await sleep(200); soundRecDlg.close(); await sleep(150)`);
  assert.equal(await p.run(`soundRecOn || replayDlg.open`), false);
  // From a replay: says how to turn it on, then trims and adds.
  await step(`RP().on = false; $('#soundFromReplay').click(); await sleep(100)`);
  assert.equal(await p.run(`replayDlg.open`), false);
  await step(`RP().on = true; await saveNow(); $('#soundFromReplay').click(); await sleep(250)`);
  assert.deepEqual(await p.run(`[replayDlg.open, $('#replayTitle').textContent, $('#replaySaveHeld').hidden]`), [true, 'Instant replay', false]);
  await step(`$('#replayToSound').click(); await sleep(250)`);
  assert.equal(await p.run(`SB().sounds.at(-1).name`), 'Replay');
  // Its look: a colour, an emoji, then a picture shrunk to a square.
  await step(`openSoundEditor(SB().sounds.at(-1)); await sleep(250); document.querySelector('#soundColors [data-value="rose"]').click(); document.querySelector('[data-face="🔥"]').click(); await sleep(100)`);
  const sound = () => p.run(`(() => { const { color, emoji, pic } = SB().sounds.at(-1); return { color, emoji, pic }; })()`);
  assert.deepEqual(await sound(), { color: 'rose', emoji: '🔥' });
  await p.shot('look');
  assert.deepEqual(await p.run(`['👩‍🚀 hello', 'GGWP', ' ❤️❤️'].map(firstFace)`), ['👩‍🚀', 'GGW', '❤️']);
  await step(`const c = new OffscreenCanvas(900, 500), g = c.getContext('2d'); g.fillStyle = 'teal'; g.fillRect(0, 0, 900, 500); g.fillStyle = 'gold'; g.beginPath(); g.arc(450, 250, 180, 0, 7); g.fill(); await useSoundPicture(await c.convertToBlob()); await sleep(100)`);
  const withPic = await sound();
  assert(withPic.pic && !withPic.emoji, 'a picture takes the place of an emoji');
  assert.match(await p.run(`soundPics.get('${withPic.pic}')`), /^data:image\/webp/);
  await step(`await useSoundPicture(new Blob(['no'], { type: 'image/png' }))`);
  assert.equal((await sound()).pic, withPic.pic, 'not a picture: nothing changes');
  await step(`soundEditDlg.close(); const e = ['🎉', '', '👏', '💀', '🥁']; SB().sounds.forEach((s, i) => { if (e[i]) s.emoji = e[i]; }); renderSounds(); await sleep(200)`);
  await p.shot('board');
  assert.equal(await p.run(`[...document.querySelectorAll('#soundGrid .sound-tile')].at(-1).dataset.color`), 'rose');
  await step(`openSoundEditor(SB().sounds.at(-1)); await sleep(100); $('#soundFaceNone').click(); document.querySelector('#soundColors .none').click()`);
  assert.deepEqual(await sound(), {});
  assert.deepEqual(p.errors, []);
  console.log('PASS: the soundboard', p.output);
} finally { await p.close(); }
