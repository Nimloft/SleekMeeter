// Example configuration. Game uses fine turns, Music uses 1 dB clicks,
// Discord uses 2% clicks. BRB lowers both selected strips by 16 dB.
const ramp = x => x<=0 ? 0 : x>=1 ? 1 : x*x*(3-2*x);
export const turns = [
  { start:5.5, end:7.3, count:10 },
  { start:9, end:11, count:7 },
  { start:19.5, end:21.35, count:10 },
  { start:24, end:26, count:10 },
  { start:39, end:40.5, count:6 },
].map(({start,end,count}) => Array.from({length:count}, (_,i) =>
  start + (end-start)*Math.acos(1-2*(i+.5)/count)/Math.PI));
const clicks = (index,t) => turns[index].filter(at=>t>=at).length;
export const brbFade = t => ramp((t-16)/.3)*(1-ramp((t-18)/.3));
// Game / Chat attenuates only the opposite side by 0.30 dB per point.
export const balance = t => t < 28 ? clicks(3,t)*5 : 0;
export const duckBy = t => 6 + clicks(4,t);
export const duckOn = t => t >= 41 && t < 45.5;
export const speaking = t => t >= 42 && t < 43.5;
export const duckCut = t => 12*ramp((t-42)/.15)*(1-ramp((t-44.2)/.8));
export const privateMusic = t => t >= 32.5 && t < 36.5;
export const sceneFade = t => ramp((t-48)/1.2)-ramp((t-51.5)/1.2);
export const gameGain = t => -8.5 + clicks(0,t)/10 - .3*balance(t) - 6*sceneFade(t) - 16*brbFade(t);
export const musicGain = t => -14 + clicks(1,t) - 8*sceneFade(t) - 16*brbFade(t);
export const appVolume = t => 64 - clicks(2,t)*2;
export const audioGain = t => turns[1].reduce((db,at)=>db+ramp((t-at)/.025),0) - 8*sceneFade(t) - duckCut(t) - 16*brbFade(t);

// Nihilore, The Riot Act. The downbeat at 2:02.250 coincides with Back Live.
export const song = {
  title: 'The Riot Act', artist: 'Nihilore', duration: 346.25,
  start: 104.25, cover: 'assets/last-refuge.jpg'
};
