// Music and cover from Last Refuge by Nihilore, CC BY 4.0. See assets/CREDITS.md.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { audioGain, song } from './timeline.mjs';

export function soundtrack(ffmpeg) {
  const rate = 48000, frames = 70 * rate;
  const source = fileURLToPath(new URL('./assets/the-riot-act.mp3', import.meta.url));
  const result = spawnSync(ffmpeg, ['-v','error','-i',source,'-ss',String(song.start),
    '-t','70','-vn','-ar',String(rate),'-ac','2','-f','f32le','pipe:1'], { maxBuffer: frames*8+65536 });
  if (result.status !== 0 || result.stdout.length !== frames*8)
    throw result.error || new Error('Could not decode the full excerpt. ' + result.stderr);
  const pcm = Buffer.alloc(frames*4), levels = [];
  let peak = 0, meter = -60;
  for (let i=0; i<frames; i++) {
    const t=i/rate;
    // Keep the original tempo and stereo image. Allow 7 dB of headroom for the dial.
    const fade=Math.min(1,t/.09,(70-t)/1.15);
    const gain=fade * 10**((audioGain(t)-7)/20);
    for(let c=0;c<2;c++) {
      const sample=result.stdout.readFloatLE(i*8+c*4)*gain;
      peak=Math.max(peak,Math.abs(sample));
      pcm.writeInt16LE(Math.round(20500*sample),i*4+c*2);
    }
    // Stereo peak over the same samples as each video frame, with a 24 dB/s release.
    if ((i+1)%(rate/30)===0) {
      meter=Math.max(-60,meter-.8,20*Math.log10(peak)-7);
      levels.push(+meter.toFixed(2));
      peak=0;
    }
  }
  return { pcm, levels };
}
