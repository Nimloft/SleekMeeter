// The space at the mixer's sides: the same left and right, and little of it goes unused, however
// many outputs show. The outputs' header doesn't widen their panel.
//   node tests/side-space.mjs
import assert from 'node:assert/strict';
import { openPage } from './page.mjs';

const hide = (...keys) => Object.fromEntries(keys.map((k) => [k, { hidden: true }]));
const two = ['strip-2', 'bus-2', 'bus-3', 'bus-4', 'bus-5', 'bus-6', 'bus-7'];
const p = await openPage('side-space', 9379, { size: [1409, 660], settings: { theme: 'totality', appearance: hide(...two) } });
try {
  const sides = () => p.run(`(async () => { await new Promise((ok) => setTimeout(ok, 500));
    const box = (e) => e.getBoundingClientRect(), shown = [...document.querySelectorAll('.desk .strip')].filter((e) => e.offsetWidth).map(box);
    const link = document.querySelector('.outputs .linkish');
    return { left: Math.round(Math.min(...shown.map((r) => r.left))), right: Math.round(innerWidth - Math.max(...shown.map((r) => r.right))), widths: [...new Set(shown.map((r) => Math.round(r.width)))], scroll: desk.scrollWidth > desk.clientWidth, cut: link.scrollWidth > link.clientWidth + 1, inner: innerWidth }; })()`);
  const width = (w) => p.send('Emulation.setDeviceMetricsOverride', { width: w, height: 660, deviceScaleFactor: 1, mobile: false });
  for (const w of [1240, 1300, 1409, 1430]) {
    await width(w);
    const s = await sides();
    assert(Math.abs(s.left - s.right) <= 1, `even at ${w}: ${JSON.stringify(s)}`);
    assert(s.left <= 32, `no spare room at ${w}: ${JSON.stringify(s)}`);
    assert.equal(s.widths.length, 1); assert.equal(s.scroll, false); assert.equal(s.cut, false, `the count shows at ${w}`);
  }
  await p.shot('two outputs');
  // A panel narrower than its channels' room: back to the plain width, and it scrolls.
  await width(1000);
  assert.deepEqual((await sides()).widths, [124]);
  await width(1240);
  await p.run(`(settings.appearance['bus-1'] = { hidden: true }, applyVisibility(), 1)`);
  const one = await sides();
  assert(Math.abs(one.left - one.right) <= 1, JSON.stringify(one));
  await p.shot('one output');
  assert.deepEqual(p.errors, []);
  console.log('PASS: the sides of the mixer', p.output);
} finally { await p.close(); }
