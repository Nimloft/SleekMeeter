// Every test that needs no Voicemeeter, several at once (npm test). The slow ones, which visit every
// theme or language, are split into groups that each drive their own headless Edge.
//   node tests/all.mjs [name ...]     only the tests whose name contains one of these
//   TEST_JOBS=4 sets how many run at once (default: a third of the processor's threads, 2 to 6).
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';

const only = process.argv.slice(2);
const start = readFileSync('src/app/20-start.js', 'utf8');
const themes = [...start.slice(start.indexOf('const THEMES'), start.indexOf('\n];')).matchAll(/^\s*\["([a-z]+)"/gm)].map((m) => m[1]);
if (themes.length < 5) throw new Error('THEMES not found in src/app/20-start.js');
const languages = [...readFileSync('src/index.html', 'utf8').matchAll(/src="lang\/([\w-]+)\.js"/g)].map((m) => m[1]);
const groups = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
let port = 9400;
const split = (file, list, size, env) => groups(list, size).map((g) => ({ name: `${file} ${g.join(' ')}`, args: [`tests/${file}`, ...g], env: { [env]: String(port++) } }));
const plain = (line) => ({ name: line, args: line.split(' ') });
// The longest first, so a slow one isn't left running alone at the end.
const jobs = [
  ...[...['plain', 'hidden'].flatMap((setup) => [1, 2, 3, 4].map((n) => [setup, `${n}/4`])), ['panel']]
    .map((a) => ({ name: `ui-state.mjs ${a.join(' ')}`, args: ['tests/ui-state.mjs', ...a], env: { STATE_PORT: String(port++) } })),
  // "own-neon" is a theme of your own (the theme studio) made from Neon's colours.
  ...split('ui-contrast.mjs', [...themes, 'own-neon', 'own-block', 'own-sakura'], 1, 'CONTRAST_PORT'),
  // One theme per edition; `node tests/every-button.mjs` without a name does all of them.
  ...[3, 2, 1].map((n) => ({ name: `every-button.mjs graphite --edition=${n}`, args: ['tests/every-button.mjs', 'graphite', `--edition=${n}`], env: { BUTTONS_PORT: String(port++) } })),
  ...split('ui-languages.mjs', languages, 1, 'LANGUAGES_PORT'),
  ...split('ui-themes.mjs', [...themes, 'own-totality', 'own-terminal', 'own-bubblegum'], 5, 'THEMES_PORT'),
  ...['tests/ui-smoke.mjs', 'tests/sound-tools.mjs', 'tests/lock.mjs', 'tests/new-tools.mjs', 'tests/app-tools.mjs', 'tests/mixer-tools.mjs', 'tests/automation.mjs', 'tests/theme-studio.mjs', 'tests/phone.mjs', 'tests/overlay.mjs', 'tests/signal-map.mjs', 'tests/scene-tools.mjs', 'tests/soundboard.mjs', 'tests/live-mix.mjs', 'tests/show.mjs', 'tests/recap.mjs', 'tests/ui-polish.mjs', 'tests/side-space.mjs', 'tests/streamdeck-ui.mjs', 'tests/settings-tools.mjs', 'scripts/i18n-check.mjs --strict', 'streamdeck/tests/plugin.test.cjs', 'streamdeck/tests/studio.test.cjs',
    'streamdeck/tests/media-worker.test.cjs', 'tests/migration-ui.test.cjs'].map(plain),
].filter((j) => !only.length || only.some((o) => j.name.includes(o)));

const began = Date.now(), failed = [], seconds = (from) => `${Math.round((Date.now() - from) / 1000)} s`;
const runOne = (job) => new Promise((done) => {
  const from = Date.now(), child = spawn(process.execPath, job.args, { env: { ...process.env, ...job.env }, windowsHide: true });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  child.on('close', (code) => {
    console.log(`${code ? 'FAIL' : 'ok  '} ${job.name} (${seconds(from)})`);
    if (code) failed.push({ job, out });
    done();
  });
});
const queue = [...jobs], slots = Math.max(1, +process.env.TEST_JOBS || Math.min(6, Math.max(2, Math.floor(availableParallelism() / 3))));
await Promise.all(Array.from({ length: slots }, async () => { while (queue.length) await runOne(queue.shift()); }));
for (const { job, out } of failed) console.log(`\n===== ${job.name}\n${out.trim()}`);
console.log(`\n${failed.length ? `FAILED: ${failed.length} of ${jobs.length}` : `PASS: ${jobs.length} test runs`} in ${seconds(began)}`);
process.exitCode = failed.length ? 1 : 0;
