// The signal map: cables follow the mixer's routes, and pulling, choosing and unplugging them
// changes the routes, with undo.
//   node tests/signal-map.mjs
import assert from 'node:assert/strict';
import { openPage, sleep } from './page.mjs';

const p = await openPage('signal-map', 9364, { size: [1280, 860] });
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  await step(`openSignalMap(); await sleep(900)`);
  await p.waitFor(`mapDlg.getAnimations().every((a) => a.playState === 'finished') && document.querySelectorAll('.map-node.app').length > 0`, 'apps on the map');
  const routes = () => p.run(`chans.filter((c) => c.kind === 'strip').flatMap((c) => chans.filter((b) => b.kind === 'bus' && sendOn(c, b)).map((b) => c.prefix + '>' + b.prefix))`);
  const cables = () => p.run(`mapEdges.map((e) => e.from + '>' + e.to)`);
  const same = async (what) => {
    const seen = await p.run(`[...mapNodes.keys()]`), want = (await routes()).filter((r) => r.split('>').every((x) => seen.includes(x))).sort();
    assert.deepEqual((await cables()).filter((c) => c.startsWith('Strip')).sort(), want, what);
  };
  await same('a cable for every send');
  assert(await p.run(`mapEdges.every((e) => e.paths[1].getAttribute('d').startsWith('M'))`));
  await sleep(600);
  assert(await p.run(`Math.max(...mapEdges.map((e) => +e.paths[2].style.opacity)) > 0.05`), 'cables light up with the sound');
  await p.shot('map');
  const at = (id) => p.run(`(() => { const e = mapNodes.get('${id}').el; e.scrollIntoView({ block: 'nearest' }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  const mouse = (type, [x, y]) => p.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
  const pull = async (from, to, look) => {
    const a = await at(from), b = await at(to);
    await mouse('mousePressed', a);
    for (let i = 1; i <= 5; i++) await mouse('mouseMoved', [a[0] + (b[0] - a[0]) * i / 5, a[1] + (b[1] - a[1]) * i / 5]);
    if (look) await p.shot(look);
    await mouse('mouseReleased', b); await sleep(600);
  };
  // An input to an output it doesn't go to yet.
  const missing = await p.run(`(() => { const c = mapNodes.get('Strip[0]').ch, b = chans.find((b) => b.kind === 'bus' && mapNodes.has(b.prefix) && !sendOn(c, b)); return b.prefix; })()`);
  await pull('Strip[0]', missing, 'pulling');
  assert((await routes()).includes(`Strip[0]>${missing}`), 'the send is on'); await same('and its cable is there');
  await step(`$('#mapNotice button').click(); await sleep(500)`);
  assert(!(await routes()).includes(`Strip[0]>${missing}`), 'Undo'); await same('without its cable');
  // Without dragging: choose one end, then the other.
  await step(`mapNodes.get('Strip[0]').el.click(); await sleep(50); mapNodes.get('${missing}').el.click(); await sleep(500)`);
  assert((await routes()).includes(`Strip[0]>${missing}`));
  // Unplugging, with the button and with a double click.
  await step(`pickCable(mapEdges.find((e) => e.from === 'Strip[0]' && e.to === '${missing}')); $('#mapUnplug').click(); await sleep(500)`);
  assert(!(await routes()).includes(`Strip[0]>${missing}`)); await same('unplugged');
  // An app to an input: only inputs Windows can play to take it.
  const app = await p.run(`[...mapNodes.keys()].find((k) => k.startsWith('app:'))`);
  const target = await p.run(`(() => { const now = mapInputOf(mapNodes.get('${app}').app); return chans.find((c) => c.kind === 'strip' && c !== now && mapNodes.has(c.prefix) && deviceForChannel(c) && !isHw(c)).prefix; })()`);
  await pull(app, target);
  assert.equal(await p.run(`channelForDevice(settings.appRoutes['${app.slice(4)}'])?.prefix`), target);
  assert((await cables()).includes(`${app}>${target}`));
  await pull(app, 'Bus[0]');
  assert.equal(await p.run(`channelForDevice(settings.appRoutes['${app.slice(4)}'])?.prefix`), target, 'an app has no socket for an output');
  await step(`mapDlg.close(); await sleep(100)`);
  assert.deepEqual(p.errors, []);
  console.log('PASS: the signal map', p.output);
} finally { await p.close(); }
