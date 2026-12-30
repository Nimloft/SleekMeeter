// Your own themes: readable whatever is picked, made and changed in the studio, shared as a file,
// and shown by the volume overlay and the in-game mixer.
//   node tests/theme-studio.mjs [--shots]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { openPage, sleep } from './page.mjs';

const L = createRequire(import.meta.url)('../src/theme-maker.js');
/* ---------- the colours ---------- */
{
  const start = readFileSync('src/app/20-start.js', 'utf8');
  const ids = [...start.slice(start.indexOf('const THEMES'), start.indexOf('\n];')).matchAll(/^\s*\["([a-z]+)"/gm)].map((m) => m[1]);
  assert.deepEqual(Object.keys(L.BUNDLED).sort(), ids.sort(), 'every bundled theme can be started from');
  const readable = (look, what) => {
    const t = L.tokens(look);
    for (const on of ['--mod-a', '--mod-b', '--bg', '--key', '--key-hi', '--flyout'])
      for (const [ink, least] of [['--ink', 4.3], ['--ink-2', 4.3], ['--muted', 4.3], ['--amber', 3], ['--cyan', 3], ['--red', 3], ['--solo', 3]])
        assert(L.contrast(t[ink], t[on]) >= least, `${what}: ${ink} on ${on} is ${L.contrast(t[ink], t[on]).toFixed(2)}`);
    for (const on of ['--amber', '--cyan', '--red', '--solo']) assert(L.contrast(t['--on-ink'], t[on]) >= 4, `${what}: text on ${on}`);
  };
  for (const id of ids) readable(L.bundled(id), id);
  const any = () => '#' + Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, '0');
  for (let i = 0; i < 3000; i++) { const l = { bg: any(), card: any(), accent: any(), accent2: any(), mute: any() }; readable(l, JSON.stringify(l)); readable(L.surprise(), 'surprise'); }
  // A file from somebody else can't bring anything but known words and colours.
  const bad = L.clean({ id: '../x', name: '<b>Hi</b>\n', bg: 'url(http://x)', card: '#fff', cap: 'x;}', corners: 1e9, font: { a: 1 }, glow: 'yes', extra: 'x' });
  assert.deepEqual([bad.id, bad.name, bad.bg, bad.card, bad.cap, bad.corners, bad.font, bad.glow, bad.extra], ['', 'bHi/b', L.DEFAULT.bg, L.DEFAULT.card, 'pill', 28, 'system', true, undefined]);
  assert.equal(L.list([{ id: 'my-abcd1234' }, { id: 'my-abcd1234' }, null, 'x', { id: 'bad' }]).length, 1);
}

/* ---------- the studio ---------- */
const p = await openPage('theme-studio', 9361);
try {
  const step = (js) => p.run(`(async () => { const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms)); ${js} })()`);
  const css = (v) => `getComputedStyle(document.body).getPropertyValue('${v}').trim()`;
  await step(`openSettings('appearance'); $('#themeMake').click(); await sleep(150)`);
  assert.deepEqual(await p.run(`[studioDlg.open, settingsDlg.open, document.body.dataset.theme, $('#studioDelete').hidden]`), [true, false, 'custom', true]);
  await step(`const set = (k, v) => { const i = $('#studio-' + k); i.value = v; i.dispatchEvent(new Event('input')); };
    set('bg', '#101820'); set('card', '#1c2a38'); set('accent', '#ffcc33');
    for (const [k, v] of [['cap', 'heart'], ['meter', 'blocks'], ['surface', 'gloss'], ['back', 'confetti']]) studioDlg.querySelector(\`[data-pick="\${k}"][data-value="\${v}"]\`).click();
    $('#studioCorners').value = 22; $('#studioCorners').dispatchEvent(new Event('input')); $('#studioName').value = 'Sunny'; await sleep(200)`);
  assert.deepEqual(await p.run(`[${css('--amber')}, document.body.dataset.myCap, document.body.dataset.myMeter, ${css('--my-r')}, getComputedStyle(document.querySelector('.strip')).borderRadius, settings.theme]`), ['#ffcc33', 'heart', 'blocks', '22px', '22px', 'graphite'], 'the mixer shows it before it is saved');
  await p.shot('studio');
  // Cancelling leaves everything as it was.
  await step(`studioDlg.close(); await sleep(200)`);
  assert.deepEqual(await p.run(`[document.body.dataset.theme, ${css('--my-cap')}, (settings.customThemes || []).length, settingsDlg.open, document.body.style.getPropertyValue('--amber')]`), ['graphite', '', 0, true, '']);
  // Saving keeps it, picks it and adds its card.
  await step(`$('#themeMake').click(); studioSet('accent', '#ffcc33'); studioSet('cap', 'star'); $('#studioName').value = 'Sunny'; $('#studioShare').click(); $('#studioSave').click(); await sleep(400)`);
  const saved = await p.run(`({ theme: settings.theme, all: settings.customThemes, body: document.body.dataset.theme, card: document.querySelector('.theme-card[data-theme="custom"] .tc-name')?.textContent, checked: document.querySelector('.theme-card[aria-checked="true"]').dataset.id, edit: $('#themeEdit').hidden, rules: allThemes().length })`);
  assert.equal(saved.all.length, 1); assert.equal(saved.all[0].name, 'Sunny'); assert.equal(saved.theme, saved.all[0].id);
  assert.deepEqual([saved.body, saved.card, saved.checked, saved.edit, saved.rules], ['custom', 'Sunny', saved.theme, false, 22]);
  // A shared file comes in as another theme, never over one you have.
  await step(`$('#themeOpenFile').click(); await sleep(300)`);
  assert.deepEqual(await p.run(`[settings.customThemes.map((l) => l.name), new Set(settings.customThemes.map((l) => l.id)).size, settings.theme === settings.customThemes[1].id]`), [['Sunny', 'Sunny'], 2, true]);
  // Changing one keeps its place and id; deleting it asks twice and can be undone.
  await step(`openStudio(settings.customThemes[0].id); $('#studioName').value = 'Rainy'; $('#studioSave').click(); await sleep(300)`);
  assert.deepEqual(await p.run(`settings.customThemes.map((l) => l.name)`), ['Rainy', 'Sunny']);
  await step(`openStudio(settings.customThemes[1].id); $('#studioDelete').click(); await sleep(50); $('#studioDelete').click(); await sleep(300)`);
  assert.deepEqual(await p.run(`[settings.customThemes.length, studioDlg.open]`), [1, false]);
  await step(`$('#toast button').click(); await sleep(200)`);
  assert.deepEqual(await p.run(`[settings.customThemes.length, settings.theme === settings.customThemes[1].id]`), [2, true]);
  // Back to a bundled theme: nothing of it is left on the page.
  await step(`settings.theme = 'clay'; applyTheme(); await sleep(50)`);
  assert.deepEqual(await p.run(`[document.body.dataset.theme, document.body.dataset.myCap || '', document.body.style.getPropertyValue('--amber'), document.body.style.getPropertyValue('--mini-name') !== '']`), ['clay', '', '', true]);
  if (process.argv.includes('--shots')) {
    await step(`settingsDlg.close()`);
    const looks = [{ ...L.bundled('totality'), cap: 'chrome', surface: 'glass', back: 'rays' }, { ...L.bundled('bubblegum'), cap: 'heart' }, { ...L.bundled('neon'), cap: 'star', surface: 'outline', meter: 'dots' }, { ...L.bundled('block'), surface: 'pop' }, { ...L.bundled('aero') }, { ...L.bundled('terminal') }];
    for (const [i, l] of looks.entries()) { await step(`settings.customThemes = [${JSON.stringify({ ...l, id: 'my-shot0' + i })}]; settings.theme = 'my-shot0${i}'; applyTheme(); await sleep(350)`); console.log(await p.shot('look' + i)); }
  }
  // The two overlays over a game.
  const look = { ...L.bundled('bubblegum'), id: 'my-abcd1234' };
  for (const [page, ready] of [['osd.html', '!!document.body'], ['gamemix.html', '!!document.body']]) {
    await p.go(page, ready);
    assert.deepEqual(await p.run(`(SleekLooks.show(document.body, 'my-abcd1234', ${JSON.stringify(look)}), [document.body.dataset.theme, ${css('--amber')} !== ''])`), ['custom', true], page);
    assert.equal(await p.run(`(SleekLooks.show(document.body, 'my-gone1234', null), document.body.dataset.theme)`), 'graphite', `${page}: a deleted theme`);
  }
  assert.deepEqual(p.errors, []);
  console.log('PASS: your own themes');
} finally { await p.close(); }
