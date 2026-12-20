// Renders the showcase video frame by frame in headless Edge/Chrome and encodes it with ffmpeg.
//   node site/video/render.mjs                      full render -> site/media/showcase.mp4, and showcase-web.mp4 for the site
//   node site/video/render.mjs --still 2,7.5,12     PNG stills of those seconds -> site/video/.cache/stills
//   --nimloft adds the separate Afterclip plugin ending and writes .cache/nimloft.mp4.
//   --assemble rebuilds both MP4s and the poster from the 14 cached silent sections.
//   Partial and scaled previews omit the score.
//   options: --scale 0.5 (half size preview)  --samples 8 (faster, noisier)  --from 5 --to 10 (seconds)
// Needs ffmpeg (on PATH or FFMPEG=path) and Edge or Chrome (or BROWSER=path).
import { soundtrack } from './score.mjs';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i < 0 ? fallback : process.argv[i + 1]; };
const nimloft = process.argv.includes('--nimloft');
const scale = Number(arg('scale', 1)), W = Math.round(1920 * scale / 2) * 2, H = Math.round(1080 * scale / 2) * 2;
const firstExisting = list => list.find(p => p && fs.existsSync(p));
const ffmpeg = process.env.FFMPEG || (spawnSync('ffmpeg', ['-version']).status === 0 ? 'ffmpeg' : firstExisting(['C:/Program Files/Streamlink/ffmpeg/ffmpeg.exe']));
const browserPath = process.env.BROWSER || firstExisting(['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe']);
if (!ffmpeg) throw new Error('ffmpeg not found: put it on PATH or set FFMPEG');
if (!browserPath) throw new Error('Edge or Chrome not found: set BROWSER');

// Bound GPU memory by releasing the browser between five-second sections.
// Encode the continuous soundtrack once so AAC padding never lands at a cut.
if (!arg('still') && !arg('from') && !arg('to') && scale === 1) {
  const cache = path.join(here, '.cache');
  fs.mkdirSync(cache, { recursive: true });
  const out = path.resolve(arg('out', nimloft ? path.join(cache, 'nimloft.mp4') : path.join(root, 'site/media/showcase.mp4')));
  if (!/\.mp4$/i.test(out)) throw new Error('Expected an MP4 output');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  function run(bin, args) {
    const result = spawnSync(bin, args, { stdio: 'inherit' });
    if (result.status !== 0) throw result.error || new Error(bin + ' failed');
  }
  const parts = [];
  for (let i = 0; i < 14; i++) {
    const part = (nimloft && i >= 12 ? 'dual' : 'long') + i + '.mp4';
    if (!process.argv.includes('--assemble')) {
      run(process.execPath, [fileURLToPath(import.meta.url), ...(nimloft ? ['--nimloft'] : []), '--from', String(i*5), '--to', String(i*5+5),
        '--samples', arg('samples','7'), '--crf', arg('crf','17'), '--out', path.join(cache, part)]);
    }
    parts.push("file '" + part + "'");
  }
  const list = path.join(cache, nimloft ? 'dual.txt' : 'long.txt'), music = path.join(cache, nimloft ? 'dual.pcm' : 'long.pcm');
  fs.writeFileSync(list, parts.join('\n'));
  fs.writeFileSync(music, soundtrack(ffmpeg).pcm);
  const encode = args => run(ffmpeg, ['-v', 'error', '-y', ...args]);
  encode(['-f','concat','-safe','1','-i',list,'-f','s16le','-ar','48000','-ac','2','-i',music,
    '-map','0:v','-map','1:a','-metadata','comment=Music and artwork: The Riot Act, Last Refuge by Nihilore. Excerpt, levels adjusted, art resized. https://archive.org/details/nihilore-last-refuge | https://creativecommons.org/licenses/by/4.0/', '-c:v','copy','-c:a','aac','-b:a','288k','-movflags','+faststart',out]);
  encode(['-i',out,'-c:v','libx264','-preset','slow','-crf',arg('web-crf','23'),'-pix_fmt','yuv420p',
    '-movflags','+faststart','-c:a','copy',out.replace(/\.mp4$/i,'-web.mp4')]);
  encode(['-ss','1.4','-i',out,'-frames:v','1','-quality','92',out.replace(/\.mp4$/i,'.webp')]);
  process.exit(0);
}

const { levels } = soundtrack(ffmpeg);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.woff': 'font/woff', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp' };
const server = http.createServer((req, res) => {
  if (req.url === '/levels.json') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify(levels));
  }
  const file = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname));
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const url = `http://127.0.0.1:${server.address().port}/site/video/index.html?samples=${arg('samples', 9)}${nimloft ? '&nimloft' : ''}`;

const browser = await puppeteer.launch({
  executablePath: browserPath, headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--force-color-profile=srgb', '--force-device-scale-factor=1', `--window-size=${W},${H}`],
  defaultViewport: { width: W, height: H, deviceScaleFactor: 1 },
});
try {
  const page = await browser.newPage();
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') console.log('[page]', m.text()); });
  page.on('pageerror', e => console.log('[page error]', e.message));
  await page.goto(url);
  await page.waitForFunction('window.ready === true', { timeout: 60000 });
  const { fps, frames } = await page.evaluate(() => ({ fps: window.video.fps, frames: window.video.frames }));
  const shot = async frame => { await page.evaluate(f => window.video.renderFrame(f), frame); return page.screenshot({ type: 'png', optimizeForSpeed: true }); };

  const stills = arg('still');
  if (stills) {
    const dir = path.join(here, '.cache/stills'); fs.mkdirSync(dir, { recursive: true });
    for (const s of stills.split(',')) { const file = path.join(dir, `t${Number(s).toFixed(2).padStart(5, '0')}.png`); fs.writeFileSync(file, await shot(Math.round(Number(s) * fps))); console.log(file); }
  } else {
    const from = Math.round(Number(arg('from', 0)) * fps), to = Math.min(frames, Math.round(Number(arg('to', frames / fps)) * fps));
    const out = arg('out', path.join(here, '.cache/preview.mp4'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const enc = spawn(ffmpeg, ['-v', 'error', '-y', '-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'png', '-i', '-',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', arg('crf', '19'), '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', '-an', out], { stdio: ['pipe', 'inherit', 'inherit'] });
    const closed = new Promise((done, fail) => enc.on('close', code => code ? fail(new Error('ffmpeg exited with ' + code)) : done()));
    const started = Date.now();
    for (let f = from; f < to; f++) {
      const png = await shot(f);
      if (!enc.stdin.write(png)) await new Promise(done => enc.stdin.once('drain', done));
      if ((f - from) % 30 === 29) console.log(`${f + 1 - from}/${to - from} frames, ${((Date.now() - started) / 1000).toFixed(0)}s`);
    }
    enc.stdin.end(); await closed;
    console.log(out);
  }
} finally {
  await browser.close(); server.close();
}
