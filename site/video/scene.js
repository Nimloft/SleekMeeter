// Sleekmeeter showcase: a Stream Deck + in a dark studio, drawn with the plugins' own key renderers.
// Frames are rendered one at a time (window.video.renderFrame) so the result is the same on every run.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { TexturePass } from 'three/addons/postprocessing/TexturePass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

import { song as SONG, gameGain, musicGain, appVolume, balance, duckBy, duckOn, speaking, duckCut, privateMusic } from './timeline.mjs';
const params = new URLSearchParams(location.search);
const nimloft = params.has('nimloft');
export const FPS = 30;
export const DURATION = 70;
const SAMPLES = Number(params.get('samples')) || 24;
const SHUTTER = 0.5 / FPS;
const W = innerWidth, H = innerHeight;

// Where each part of the film starts.
const T = { keys: 2, dials: 5, playing: 8, route: 12, stream: 15, app: 19, balance: 22, guard: 30, duck: 38, scenes: 46, check: 54, last: 62, end: 65 };
const musicLevels = await fetch('/levels.json').then(r => r.json());

// ---------- small helpers ----------
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const lerp = (a, b, u) => a + (b - a) * u;
const smooth = (x, a = 0, b = 1) => { const u = clamp((x - a) / (b - a)); return u * u * (3 - 2 * u); };
const ease = u => u * u * (3 - 2 * u);
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const halton = (i, b) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

const svgUri = svg => 'data:image/svg+xml;charset=utf8,' + encodeURIComponent(svg);
// Smooth pseudo-random signal in 0..1 that stands in for an audio level.
const wobble = (t, seed) => clamp(.5 + .22 * Math.sin(t * 7.3 + seed) + .17 * Math.sin(t * 13.1 + seed * 2.7) + .13 * Math.sin(t * 23.7 + seed * 5.1) + .1 * Math.sin(t * 3.1 + seed * 1.3));

// ---------- the story: what the mixer and the clipper are doing at time t ----------
// Every key press in the film: which key slot (0-7, left to right, top row first) goes down, and when.
const PRESS = {
  mute: { key: 0, t: 2.51 }, unmute: { key: 0, t: 4.61 },
  routeB1: { key: 1, t: 12.91 },
  brb: { key: 0, t: 15.91 },
  resume: { key: 0, t: 17.91 },
  guard: { key: 1, t: 32.41 }, returnMusic: { key: 1, t: 36.41 },
  talk: { key: 1, t: 47.91 }, game: { key: 2, t: 51.41 },
  muteCheck: { key: 1, t: 54.41 }, check: { key: 2, t: 55.41 },
  fix: { key: 1, t: 57.91 }, recheck: { key: 2, t: 59.41 },
  last: { key: nimloft ? 1 : 7, t: 63.41 },
};
const PRESSES = Object.values(PRESS);
const did = (press, t) => t + 1e-8 >= press.t + .09;
const pressDepth = (key, t) => PRESSES.reduce((d, p) => p.key !== key ? d : Math.max(d, t < p.t ? 0 : t < p.t + .09 ? (t - p.t) / .09 : 1 - smooth(t, p.t + .16, p.t + .34)), 0);
const brbOn = t => did(PRESS.brb, t) && !did(PRESS.resume, t);
function mixer(t) {
  const micMuted = (did(PRESS.mute, t) && !did(PRESS.unmute, t)) || brbOn(t) || (did(PRESS.muteCheck,t) && !did(PRESS.fix,t));

  const chans = {
    'Strip[0]': { key: 'Strip[0]', name: 'Mic', gain: -2.5, mute: micMuted, partMute: [], level: micMuted ? -60 : duckOn(t) ? (speaking(t) ? -17 + 10*wobble(t,1) : -55) : -34 + 26 * wobble(t, 1) },
    'Strip[1]': { key: 'Strip[1]', name: 'Game', gain: gameGain(t), mute: false, level: gameGain(t) - 26 + 22 * wobble(t, 4) },
    'Strip[2]': { key: 'Strip[2]', name: 'Music', gain: musicGain(t), mute: false, level: musicLevels[Math.round(t * FPS)] },
    'Strip[3]': { key: 'Strip[3]', name: 'Studio mic', gain: 0, mute: false, level: -30 },
  };
  // Which input goes to which output. B2 stays on when the viewer sees B1 enabled.
  const routes = { 'Strip[0]:A1': false, 'Strip[0]:B1': did(PRESS.routeB1, t), 'Strip[0]:B2': true, 'Strip[3]:B2': false, 'Strip[1]:A1': true, 'Strip[1]:B1': false, 'Strip[1]:B2': true };
  const e = {
    status: 'ok',
    golive: t < 55.8 ? null : { at: Date.now(), items: [{state: t < 59.8 ? 'bad' : 'ok'}] },
    st: { brbSet: true, brb: brbOn(t), talkingMuted: micMuted && t >= 3.4 && t < 4.7, recording: false, duck: duckOn(t), duckBy: duckBy(t), balance: balance(t), balanceSet: true, musicGuardSet: true, musicGuard: privateMusic(t), scene: t < 48 ? null : t < 51.5 ? 'Talking' : 'Gaming', outputNow: !nimloft && did(PRESS.last, t) ? 'Speakers' : 'Headphones', micFx: { 'Strip[0]': { on: true } } },
    chan: k => chans[k] || null, gainOf: c => c.gain, muteOf: c => c.mute, routeOf: (c, bus) => !!routes[`${c.key}:${bus}`],
    levelOf: c => c.level, breath: () => .5 + .5 * Math.sin(t * 2.4),
  };
  const media = { available: true, title: SONG.title, artist: SONG.artist, position: SONG.start + t, duration: SONG.duration, playing: true, art: cover.small };
  return { e, media, discord: appVolume(t) };
}
// The deck has more than one page of keys. `lead` is how long after the page's part starts that its keys
// turn over, one by one; a negative lead means the page is already showing when the camera cuts to it.
const PAGES = [
  { id: 'route', t0: T.route, t1: T.stream, lead: -.1 },
  { id: 'stream', t0: T.stream, t1: T.app, lead: -1 },
  ...(nimloft ? [{ id: 'clip', t0: T.last, t1: T.end, lead: -.8 }] : []),
];
const flipTime = (page, slot) => page.t0 + page.lead + slot * .07;
const pageAt = (slot, t) => { const p = PAGES.find(p => t >= p.t0 && t < p.t1 && t >= flipTime(p, slot)); return p ? p.id : 'main'; };
const onClipPage = (slot, t) => pageAt(slot, t) === 'clip';
const flipDim = (slot, t) => PAGES.reduce((dim, p) => t >= p.t0 && t < p.t1 ? Math.min(dim, clamp(Math.abs(t - flipTime(p, slot)) / .13)) : dim, 1);
function clipKeys(t) {
  const s = t - (PRESS.last.t + .09);
  const save = s < 0 ? clipArt.keySvg({ big: '30', small: 'SEC' }) : s < .5 ? clipArt.keySvg({ big: '30', small: 'SAVING', tone: 'active' }) : s < 1.71 ? clipArt.confirmSvg('SAVED', Math.min(8, Math.floor((s - .5) / .07)) / 8) : clipArt.keySvg({ big: '30', small: 'SEC' });
  return [
    clipArt.keySvg({ big: '15', small: 'SEC' }), save, clipArt.keySvg({ big: '1', small: 'MIN' }), clipArt.keySvg({ big: 'FULL', small: 'BUFFER' }),
    clipArt.keySvg({ symbol: 'record', small: 'REC' }), clipArt.keySvg({ symbol: 'mic', small: 'MIC ON' }), clipArt.keySvg({ symbol: 'clean', small: 'CLEAN MIC' }), clipArt.keySvg({ symbol: 'folder', small: 'CLIPS' }),
  ].map(svgUri);
}
// ---------- renderer ----------
const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1);
renderer.setSize(W, H, false);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.autoClear = false;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x000000);
const camera = new THREE.PerspectiveCamera(30, W / H, 1, 400);

// Studio reflections: a few softboxes on black, so glossy keys and metal dials pick up clean highlights.
{
  const env = new THREE.Scene();
  env.background = new THREE.Color(0x000000);
  const box = (w, h, pos, look, power) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color().setScalar(power), side: THREE.DoubleSide })); m.position.copy(pos); m.lookAt(look); env.add(m); };
  // Nothing sits where the tilted screens would mirror it straight into the camera.
  box(70, 16, V(0, 40, -44), V(0, 6, 0), 6);     // back rim, high
  box(8, 60, V(-54, 16, 4), V(0, 6, 0), 3.4);    // left strip
  box(8, 40, V(54, 14, -8), V(0, 6, 0), 1.6);    // right strip, dimmer
  box(14, 14, V(-6, 54, -6), V(0, 0, 0), 1.1);   // small top light for the dial caps
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(env, .03).texture;
}

// Lights
const keyLight = new THREE.SpotLight(0xfff4e8, 0, 0, .36, 1, 0);
// From the upper left, so its mirror image in the glossy face lands off to the right, away from every camera.
const KEY_POS = V(-36, 35, 14);
keyLight.position.copy(KEY_POS);
keyLight.target.position.set(0, 5, 0);
keyLight.castShadow = true;
keyLight.shadow.mapSize.set(2048, 2048);
keyLight.shadow.bias = -.0004;
keyLight.shadow.normalBias = .03;
keyLight.shadow.camera.near = 20; keyLight.shadow.camera.far = 95;
scene.add(keyLight, keyLight.target);
// Two tight edge lights so the dials and the body's rim read against the dark.
const rimLight = new THREE.SpotLight(0xc4d4ff, 0, 0, .32, 1, 0); rimLight.position.set(-22, 24, -28); rimLight.target.position.set(0, 6, 0);
const sideLight = new THREE.SpotLight(0xffe2c4, 0, 0, .32, 1, 0); sideLight.position.set(-34, 10, 12); sideLight.target.position.set(0, 5, 1);
scene.add(rimLight, rimLight.target, sideLight, sideLight.target);
const RIM_COOL = new THREE.Color(0xc4d4ff), RIM_CLIP = new THREE.Color(0x9d8cff);

// Floor and backdrop
const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshStandardMaterial({ color: 0x0c0d0f, roughness: .8, metalness: 0, envMapIntensity: .04 }));
floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
const backdropMat = new THREE.ShaderMaterial({
  uniforms: { gain: { value: 0 }, tint: { value: new THREE.Color(.21, .29, .46) } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: 'uniform float gain;uniform vec3 tint;varying vec2 vUv;void main(){vec2 p=(vUv-vec2(.5,.4))*vec2(1.7,2.3);float g=exp(-dot(p,p)*9.)*smoothstep(.2,.62,vUv.y);gl_FragColor=vec4(tint*g*gain,1.);}',
});
const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(260, 120), backdropMat);
backdrop.position.set(0, 40, -75); scene.add(backdrop);
const GLOW_NEUTRAL = new THREE.Color(.21, .29, .46), GLOW_CLIP = new THREE.Color(.3, .25, .62);

// ---------- the deck: a Stream Deck + shaped controller ----------
function roundedRect(w, h, r, cy = 0) {
  const s = new THREE.Shape(), x = -w / 2, y = cy - h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0);
  s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}
// A rounded slab whose front face sits at z = 0 and whose body extends back to -depth.
function slab(w, h, r, depth, bevel, hole) {
  const shape = roundedRect(w - bevel * 2, h - bevel * 2, Math.max(.01, r - bevel));
  if (hole) shape.holes.push(hole);
  const g = new THREE.ExtrudeGeometry(shape, { depth: depth - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 5, curveSegments: 24 });
  g.translate(0, 0, -depth + bevel);
  return g;
}
// The face is 14 cm wide with a 10.8 x 1.4 cm LCD, and leans back 32 degrees on a flat foot.
const FACE_W = 14, FACE_H = 14.55, PLATE = .55, BODY_D = 1.85;
const TILT = THREE.MathUtils.degToRad(32);
const deck = new THREE.Group();
deck.rotation.x = -TILT;
deck.position.set(0, FACE_H / 2 * Math.cos(TILT) + BODY_D * Math.sin(TILT), 0);
scene.add(deck);

const bodyMat = new THREE.MeshPhysicalMaterial({ color: 0x22242a, roughness: .5, clearcoat: .3, clearcoatRoughness: .4 });
const wellMat = new THREE.MeshPhysicalMaterial({ color: 0x141519, roughness: .38, clearcoat: .5, clearcoatRoughness: .3 });
const glossMat = new THREE.MeshPhysicalMaterial({ color: 0x030304, roughness: .16, clearcoat: 1, clearcoatRoughness: .08 });
const shadowed = m => { m.castShadow = true; m.receiveShadow = true; return m; };

// Front plate with the long dial well cut out of it, over a solid back.
const WELL = { y: -4.45, w: 11.95, h: 3.55 };
{
  const hole = roundedRect(WELL.w, WELL.h, 1.02, WELL.y);
  deck.add(shadowed(new THREE.Mesh(slab(FACE_W, FACE_H, 1.05, PLATE, .1, hole), bodyMat)));
  const back = shadowed(new THREE.Mesh(slab(FACE_W, FACE_H, 1.05, BODY_D - PLATE, .26), bodyMat)); back.position.z = -PLATE; deck.add(back);
  const well = new THREE.Mesh(slab(WELL.w + .1, WELL.h + .1, WELL.h / 2, .06, .01), wellMat); well.position.set(0, WELL.y, -PLATE + .05); well.receiveShadow = true; deck.add(well);
  // The stand: a spine down the back and a flat foot reaching behind.
  const spine = shadowed(new THREE.Mesh(slab(10.4, 5.2, .6, 1.0, .14), bodyMat)); spine.position.set(0, -4.2, -BODY_D + .1); deck.add(spine);
  const foot = shadowed(new THREE.Mesh(slab(12.5, 10.6, .65, .68, .16), bodyMat));
  foot.rotation.x = -Math.PI / 2; foot.position.set(0, .68, -1.65); scene.add(foot);
}

function screenTexture(w, h) {
  const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return { canvas, ctx: canvas.getContext('2d'), tex };
}
const screenMat = tex => new THREE.MeshPhysicalMaterial({ color: 0x000000, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0, roughness: .25, clearcoat: 1, clearcoatRoughness: .05, envMapIntensity: .14 });

// Keys: 4 x 2
const KEY_X = [-4.275, -1.425, 1.425, 4.275], KEY_Y = [4.88, 2.34], KEY_SIZE = 2.02, KEY_RISE = .3;
const keys = [];
const keyGeo = slab(KEY_SIZE, KEY_SIZE, .34, .5, .08), keyScreenGeo = new THREE.PlaneGeometry(1.78, 1.78);
for (let r = 0; r < 2; r++) for (let c = 0; c < 4; c++) {
  const g = new THREE.Group(); g.position.set(KEY_X[c], KEY_Y[r], KEY_RISE);
  g.add(shadowed(new THREE.Mesh(keyGeo, glossMat)));
  const s = screenTexture(576, 576), mat = screenMat(s.tex);
  const face = new THREE.Mesh(keyScreenGeo, mat); face.position.z = .004; g.add(face);
  deck.add(g); keys.push({ group: g, mat, ...s, uri: '' });
}
// Touch strip: a glass bar with four 200 x 100 panels side by side
const STRIP_Y = -.68, STRIP_W = 10.8, STRIP_H = 1.4;
{
  const glass = new THREE.Mesh(slab(12.05, 2.52, .065, .16, .04), glossMat); glass.position.set(0, STRIP_Y, .06); glass.receiveShadow = true; deck.add(glass);
}
const strip = screenTexture(3200, 400);
strip.mat = screenMat(strip.tex); strip.uris = ['', '', '', ''];
{ const m = new THREE.Mesh(new THREE.PlaneGeometry(STRIP_W, STRIP_H), strip.mat); m.position.set(0, STRIP_Y, .066); deck.add(m); }

// Dials: solid knurled knobs standing in the well
const DIAL_X = KEY_X, DIAL_Y = WELL.y, DIAL_R = .8, DIAL_H = 1.64;
const dials = [];
{
  // Machined metal like the real knobs: a diamond-knurled grip (rows of tiny raised dots), a polished
  // chamfer, and a flat top turned on a lathe, whose circular grain throws a bow-tie highlight.
  const AROUND = 46, wallH = DIAL_H - .09, UP = Math.round(AROUND * wallH / (2 * Math.PI * DIAL_R));
  const knurl = document.createElement('canvas'); knurl.width = 2048; knurl.height = 512;
  const k = knurl.getContext('2d'), px = k.createImageData(2048, 512);
  for (let y = 0; y < 512; y++) for (let x = 0; x < 2048; x++) {
    const a = Math.PI * (x / 2048 * AROUND + y / 512 * UP), b = Math.PI * (x / 2048 * AROUND - y / 512 * UP);
    const edge = smooth(Math.min(y, 511 - y), 0, 26); // smooth bands at the top and bottom of the grip
    const h = 255 * Math.pow(Math.abs(Math.sin(a) * Math.sin(b)), .7) * edge, i = (y * 2048 + x) * 4;
    px.data[i] = px.data[i + 1] = px.data[i + 2] = h; px.data[i + 3] = 255;
  }
  k.putImageData(px, 0, 0);
  const bump = new THREE.CanvasTexture(knurl); bump.wrapS = THREE.RepeatWrapping; bump.anisotropy = renderer.capabilities.getMaxAnisotropy();
  // Lathed surfaces are drawn on both sides, so no angle can look through a knob.
  const metal = { color: 0x61656c, metalness: 1, envMapIntensity: 2.6, side: THREE.DoubleSide };
  const wallMat = new THREE.MeshStandardMaterial({ ...metal, roughness: .5, metalness: .65, bumpMap: bump, bumpScale: 1.25 });
  const chamferMat = new THREE.MeshStandardMaterial({ ...metal, roughness: .16 });
  const topMat = new THREE.MeshPhysicalMaterial({ ...metal, roughness: .3, anisotropy: 1 });
  const profile = pts => pts.map(p => new THREE.Vector2(p[0], p[1]));
  const wall = new THREE.LatheGeometry(profile([[DIAL_R, 0], [DIAL_R, wallH]]), 160);
  const chamfer = new THREE.LatheGeometry(profile([[DIAL_R, wallH], [DIAL_R - .09, DIAL_H]]), 160);
  const top = new THREE.LatheGeometry(profile([[.001, DIAL_H], [DIAL_R - .09, DIAL_H]]), 160);
  const core = new THREE.CylinderGeometry(DIAL_R - .03, DIAL_R - .03, DIAL_H - .1, 48); core.translate(0, (DIAL_H - .1) / 2, 0);
  const coreMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0b, roughness: .6 });
  for (const x of DIAL_X) {
    const g = new THREE.Group(); g.position.set(x, DIAL_Y, -PLATE + .08); g.rotation.x = Math.PI / 2; // lathe axis (y) -> face normal (z)
    const spin = new THREE.Group(); g.add(spin);
    spin.add(shadowed(new THREE.Mesh(wall, wallMat)), shadowed(new THREE.Mesh(chamfer, chamferMat)), shadowed(new THREE.Mesh(top, topMat)), shadowed(new THREE.Mesh(core, coreMat)));
    deck.add(g); dials.push(spin);
  }
}
// Silkscreen above the key bank.
{
  const {ctx,tex}=screenTexture(768,96);
  ctx.fillStyle='#ccc'; ctx.font='bold 77px Arial'; ctx.textAlign='center';
  ctx.fillText('STREAM DECK',430,77);
  ctx.strokeStyle='#ccc'; ctx.lineWidth=7; ctx.beginPath(); ctx.arc(92,48,38,0,Math.PI*2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(81,28); ctx.lineTo(114,48); ctx.lineTo(81,68); ctx.closePath(); ctx.stroke();
  const label=new THREE.Mesh(new THREE.PlaneGeometry(3.75,.47),new THREE.MeshBasicMaterial({map:tex,transparent:true}));
  label.position.set(0,6.53,.008); deck.add(label);
}
deck.updateMatrixWorld(true);
const L = (x, y, z = 0) => deck.localToWorld(V(x, y, z)); // a point on the deck face, in world space
const DECK_MID = L(0, 0, 0);

// ---------- screens, drawn by the plugins' own renderers ----------
let studio, clipArt;
const cover = { small: '', large: '' };
const loadImage = async src => { const img = new Image(); img.src = src; await img.decode(); return img; };
// Runs a CommonJS file from one of the plugins in the page.
async function commonJs(url, requires = () => ({})) {
  const module = { exports: {} };
  new Function('require', 'module', 'exports', await fetch(url).then(r => r.text()))(requires, module, module.exports);
  return module.exports;
}
async function loadAssets() {
  const base = '/streamdeck/com.nimloft.sleekmeeter.sdPlugin/bin/';
  const symbols = await fetch(base + 'symbols.json').then(r => r.json());
  studio = await commonJs(base + 'studio.js', () => symbols);
  const ring = await commonJs('afterclip/ring.cjs');
  clipArt = await commonJs('afterclip/key-art.cjs', () => ring);
  // Match the plugin's PNG cover budget.
  const art = await loadImage(SONG.cover);
  const scaled = (size, type, quality) => { const c = document.createElement('canvas'); c.width = c.height = size; c.getContext('2d').drawImage(art, 0, 0, size, size); return c.toDataURL(type, quality); };
  for (const size of [128, 112, 96, 80, 64]) { cover.small = scaled(size, 'image/png'); if (cover.small.length <= 100000) break; }
}
const images = new Map();
function svgImage(uri) {
  if (!images.has(uri)) { if (images.size > 60) images.clear(); const img = new Image(); img.src = uri; images.set(uri, img.decode().then(() => img)); }
  return images.get(uri);
}
async function updateScreens(t) {
  const { e, media, discord } = mixer(t);
  const key = (action, settings) => studio.renderKey({ action, settings }, e);
  const uris = [
    key('mic', { channel: 'Strip[0]' }), key('route', { channel: 'Strip[0]', bus: 'B2' }), key('sound', { sound: 'Airhorn' }), key('scene', { scene: 'Gaming' }),
    key('mute', { channel: 'Strip[1]' }), key('record', {}), key('duck', {}), key('output', {}),
  ];
  const panels = [
    // Now Playing appears once, on the first dial; the second dial is the mic's level with its live meter.
    studio.renderNowPlaying({ settings: { channel: 'Strip[2]', mediaSource: 'auto' } }, e, media), studio.renderDial({ settings: { channel: 'Strip[0]' } }, e),
    studio.renderDial({ settings: { channel: 'Strip[1]' } }, e), studio.renderAppDial({ settings: { exe: 'discord.exe', appName: 'Discord' } }, { status: 'ok', app: { name: 'Discord', volume: discord, mute: false } }),
  ];
  if (t >= T.route && t < T.app) {
    const mic = 'Strip[0]', game = 'Strip[1]';
    const pages = {
      route: () => [
        key('route', { channel: mic, bus: 'A1' }), key('route', { channel: mic, bus: 'B1' }), key('route', { channel: mic, bus: 'B2' }),
        key('swap', { channel: mic, bus: 'B2', label: 'Headset', channel2: 'Strip[3]', bus2: 'B2', label2: 'Studio mic' }),
        key('route', { channel: game, bus: 'A1' }), key('route', { channel: game, bus: 'B1' }), key('partmute', { channel: mic }), key('level', { channel: game, mode: 'up', amount: 2 }),
      ],
      stream: () => [
        key('brb', {}), key('record', {}), key('duck', {}), key('micfx', { channel: mic }),
        key('sound', { sound: 'Airhorn' }), key('sound', { sound: 'Applause' }), key('soundstop', {}), key('scene', { scene: 'Streaming' }),
      ],
    };
    const drawn = {};
    uris.forEach((_, i) => { const id = pageAt(i, t); if (pages[id]) uris[i] = (drawn[id] ||= pages[id]())[i]; });
  }
  // One custom page of keys and encoders. Use the installed plugin's SVG renderers.
  if (t >= T.balance && t < T.last) {
    const mic = key('mic', {channel:'Strip[0]'});
    const guard = key('musicguard', {}), check = key('golive', {});
    const talk = key('scene',{scene:'Talking'}), game = key('scene',{scene:'Gaming'});
    uris.splice(0,8,key('brb',{}),guard,key('duck',{}),check,mic,talk,game,key('output',{}));
    if (t >= T.scenes) {
      uris.splice(1,2,talk,game);
      uris.splice(5,2,guard,key('duck',{}));
    }
    if (t >= T.check) {
      uris.splice(1,3,mic,check,key('record',{}));
      uris.splice(4,3,key('duck',{}),talk,game);
    }
    panels[1] = studio.renderBalanceDial({settings:{}},e);
    panels[3] = studio.renderDuckDial({settings:{}},e);
  }
  if (nimloft && t >= T.last && t < T.end) {
    const clip = clipKeys(t);
    clip.forEach((uri, i) => { if (onClipPage(i, t)) uris[i] = uri; });
  }
  await Promise.all([
    ...uris.map(async (uri, i) => { const k = keys[i]; if (k.uri === uri) return; const img = await svgImage(uri); k.ctx.clearRect(0, 0, 576, 576); k.ctx.drawImage(img, 0, 0, 576, 576); k.tex.needsUpdate = true; k.uri = uri; }),
    ...panels.map(async (uri, i) => { if (strip.uris[i] === uri) return; const img = await svgImage(uri); strip.ctx.drawImage(img, i * 800, 0, 800, 400); strip.tex.needsUpdate = true; strip.uris[i] = uri; }),
  ]);
}

// ---------- camera ----------
// Each shot gives position, target, lens and how much is in focus. L(x, y, z) is a point relative to the deck face.
const mixV = (a, b, u) => a.clone().lerp(b, u);
const SHOTS = [
  { t0: 0, cam: u => ({ pos: mixV(V(-17, 17, 39), V(-10, 18, 37), ease(u * .9)), tgt: V(0, 7.1, 0), fov: 27, ap: .09 }) },
  { t0: T.keys, cam: u => ({ pos: mixV(L(-7.2, .6, 9), L(-5, 1.2, 8), u), tgt: mixV(L(-5.4, 4.2), L(-4.65, 4.15), u), fov: 30, ap: .1 }) },
  { t0: T.dials, cam: u => ({ pos: mixV(L(5, -10, 12.5), L(2.6, -8, 12), u), tgt: mixV(L(.35, -2.95), L(.05, -2.9), u), focus: L(1.475, -3.6, .9), fov: 26, ap: .09 }) },
  { t0: T.playing, cam: u => ({ pos: mixV(L(-7.1, -5, 9.5), L(-6.1, -5.8, 14.4), smooth(u,0,.78)), tgt: mixV(L(-5.55, -1.15), L(-5.4, -2.67), smooth(u,0,.78)), fov: 26, ap: .11 }) },
  { t0: T.route, cam: u => ({ pos: mixV(L(-1.2, -6.5, 16), L(-2.2, -5.6, 15), u), tgt: mixV(L(-3.7, 3.2), L(-3.7, 3.4), u), fov: 30, ap: .09 }) },
  { t0: T.stream, cam: u => ({ pos: mixV(L(-6.5, -7.5, 17.5), L(-5, -6.5, 16.2), u), tgt: mixV(L(-3.85, 1.7), L(-3.8, 1.85), u), fov: 30, ap: .08 }) },
  { t0: T.app, cam: u => ({ pos: mixV(L(7,-6,12.5), L(5,-5,11.8),u), tgt: L(2.35,-2.58), fov: 29, ap:.06 }) },
  { t0: T.balance, cam: u => ({pos: mixV(L(-4,-6,12),L(-1,-5,10.8),ease(u)),tgt:L(-1,-2.42),fov:31,ap:.06}) },
  { t0: T.guard, cam: u => ({pos: mixV(L(-5,1,7.8),L(-2,3,7),ease(u)),tgt:L(-1.425,4.7),fov:31,ap:.06}) },
  { t0: T.duck, cam: u => ({pos: mixV(L(7,-7,12.4),L(4,-5,11.8),ease(u)),tgt:L(4.05,-2.5),fov:30,ap:.05}) },
  { t0: T.scenes, cam: u => ({pos: mixV(L(-3,1,10.5),L(3,2,10.2),ease(u)),tgt:L(0,4.4),fov:32,ap:.055}) },
  { t0: T.check, cam: u => ({pos: mixV(L(2,2,10),L(0,3,9.3),ease(u)),tgt:L(0,4.65),fov:32,ap:.05}) },
  nimloft ? { t0: T.last, cam: u => ({ pos: mixV(L(-1.4, -1.8, 15.5), L(-2.6, -.9, 14), ease(u)), tgt: mixV(L(-3.9, 3.3), L(-3.7, 3.4), ease(u)), fov: 30, ap: .09 }) } :
    { t0: T.last, cam: u => ({ pos: mixV(L(6,-2,10.2), L(5,-1,9.5),u), tgt: L(2.88,2.1), fov: 29, ap:.06 }) },
  { t0: T.end, cam: u => ({ pos: mixV(V(-8.5, 13, 47), V(-7, 12.5, 44), ease(u)), tgt: V(7.4, 7.2, 0), focus: DECK_MID, fov: 27, ap: .08 }) },
];
SHOTS.forEach((s, i) => { s.t1 = i + 1 < SHOTS.length ? SHOTS[i + 1].t0 : DURATION; });
const shotAt = t => SHOTS.find(s => t < s.t1) || SHOTS[SHOTS.length - 1];
const right = V(), up = V();
function placeCamera(t, jx, jy) {
  const s = shotAt(t), c = s.cam(clamp((t - s.t0) / (s.t1 - s.t0)));
  if (t >= T.balance && t < T.last) camera.setViewOffset(W,H,-.2*W,0,W,H); else if(camera.view?.enabled) camera.clearViewOffset();
  camera.fov = c.fov; camera.updateProjectionMatrix();
  camera.position.copy(c.pos); camera.up.set(0, 1, 0); camera.lookAt(c.tgt); camera.updateMatrix();
  // Thin-lens blur: move the camera across the aperture and pivot about the plane in focus.
  right.setFromMatrixColumn(camera.matrix, 0); up.setFromMatrixColumn(camera.matrix, 1);
  const off = right.multiplyScalar(jx * c.ap).add(up.multiplyScalar(jy * c.ap));
  const fwd = c.tgt.clone().sub(c.pos).normalize(), focus = c.focus || c.tgt;
  const plane = c.pos.clone().add(fwd.multiplyScalar(fwd.dot(focus.clone().sub(c.pos))));
  camera.position.add(off); camera.lookAt(plane);
}

// ---------- per-moment scene state ----------
const during = (t, a, b) => t >= a && t < b;
function applyState(t) {
  const intro = i => .45 + .55 * smooth(t, i * .04, i * .04 + .36);
  const clip = nimloft && during(t, T.last, T.end);
  keys.forEach((k, i) => {
    const d = pressDepth(i, t);
    k.group.position.z = KEY_RISE - .12 * d;
    // Afterclip's keys are filled with colour, so they need less light than Sleekmeeter's dark ones.
    k.mat.emissiveIntensity = (onClipPage(i, t) ? 1.12 : 1.72) * intro(i) * (1 + .4 * d) * (clip ? flipDim(i, t) : 1);
  });
  strip.mat.emissiveIntensity = 1.65 * intro(8.5);
  // A remote fade changes the LCD, never the physical encoder.
  dials[2].position.y = -.13 * (smooth(t,5.25,5.45)-smooth(t,7.4,7.6));
  dials[2].rotation.y = -2.62 * smooth(t,5.5,7.3);
  dials[0].rotation.y = .5 - 1.83 * smooth(t, 9, 11); dials[1].rotation.y = -.9; dials[3].rotation.y = 1.3 + 2.62 * smooth(t,19.5,21.35);
  const down = at => smooth(t,at-.1,at)-smooth(t,at+.08,at+.24);
  dials[1].rotation.y -= 2.62*smooth(t,24,26);
  dials[1].position.y = -.16*down(28);
  dials[3].rotation.y -= 1.57*smooth(t,39,40.5);
  dials[3].position.y = -.16*(down(41)+down(45.5));
  const light = .84 + .16 * smooth(t, 0, 1.5);
  const purple = clip ? smooth(t, T.last + .4, T.last + 1.2) : 0;
  keyLight.intensity = 4.1 * light; sideLight.intensity = 1.6 * light; scene.environmentIntensity = .77 * light;
  rimLight.intensity = (during(t, T.keys, T.dials) ? .6 : during(t, T.route, T.app) || during(t, T.last, T.end) ? .9 : during(t, T.app, T.balance) ? .35 : 2.2) * light;
  rimLight.color.copy(RIM_COOL).lerp(RIM_CLIP, purple);
  backdropMat.uniforms.gain.value = light * (1 + .5 * purple);
  backdropMat.uniforms.tint.value.copy(GLOW_NEUTRAL).lerp(GLOW_CLIP, purple);
}

// ---------- captions, end card and fades (DOM, drawn over the canvas) ----------
const CAPTIONS = [
  [0, 2, 'Sleekmeeter','Stream Deck + demo'],
  [2, 5, 'Mute your mic.','Optional alert if\nyou speak.'],
  [5, 8, 'Hold and turn','for 0.1 dB steps.'],
  [8, 12, 'Now Playing','Turn up Music.'],
  [12, 15, 'Send mic to B1.','Keep B2 on.'],
  [15, 17.5, 'Custom BRB','Mute mic. Lower\nGame and Music.'],
  [17.5, 19, 'Press again','to restore.'],
  [19, 22, 'Discord volume','64% to 44%'],
  nimloft ? [62, 65, '<span class="clip">Afterclip plugin</span>','Save the last 30 s.']
          : [62, 65, 'Output profiles','Switch to speakers.'],
].map(([t0,t1,title,line])=>({t0,t1,html:title+'\n<span class="dim">'+line+'</span>'}));
const el = id => document.getElementById(id);
const scrim = el('scrim'), cap = el('caption'), end = el('end'), also = el('also'), fade = el('fade');
let capShown = null;
// Explanatory graphics beside the hardware are illustrative, separate from the LCD.
const lesson = el('lesson');
const db = n => n.toFixed(1).replace('-', '−') + ' dB';
function showLesson(t) {
  lesson.hidden = !during(t,T.balance,T.last);
  if (lesson.hidden) return;
  const gain = (label,n) => [label,db(n),clamp((n+36)/36)];
  const row = ([label,value,fraction,colour='#85e7da']) =>
    '<div class="row"><b style="color:'+colour+'">'+value+'</b>'+label+
    '<i><em style="width:'+fraction*100+'%;color:'+colour+'"></em></i></div>';
  const i = Math.floor((t-T.balance)/8);
  const local = t - T.balance - i*8;
  const muted = during(t,54.5,58), failed = during(t,55.8,59.8);
  const amber = '#ff997c';
  const [name,title,copy,a,b] = [
    ['Game / Chat','Hear your team', t<27.4 ? 'Turn right to lower Game while Chat stays at its current level.' : 'Press the dial to bring both channels back to centre.',
      gain('Game',gameGain(t)), gain('Chat',-5)],
    ['Music off stream','Keep listening', t<32.5 ? 'Press the music key to take the track off your stream.' : t<35.6 ? 'You still hear it in your headphones. Your viewers don’t.' : 'Press again to send music back to the stream.',
      ['Headphones','Music on',1],['Stream',privateMusic(t)?'Music off':'Music on',privateMusic(t)?0:1,privateMusic(t)?amber:undefined]],
    ['Talk-over ducking','Let voices through',t<41 ? 'Turn to set the music drop. Press the dial to enable it.' : t<44 ? 'When the mic crosses the threshold, the music drops automatically.' : 'Stop speaking and the music fades back up.',
      ['Mic',speaking(t)?'Speaking':'Quiet',speaking(t)?.62+.34*wobble(t,1):.04],gain('Music',musicGain(t)-duckCut(t))],
    ['Saved scenes','Change the mix',t<50.6 ? 'Press Talking to load a saved mix with quieter game audio and music.' : 'Press Gaming to recall your original levels.',
      gain('Game',gameGain(t)),gain('Music',musicGain(t))],
    ['Go-live check','Catch a muted mic',t<56 ? 'Press Go-live check before starting your stream.' : t<59.3 ? 'Mic muted. Press the mic key to unmute.' : 'Run the check again to confirm the fix.',
      ['Microphone',muted?'Muted':'On',muted?0:1,muted?amber:undefined],['Last check',t<55.8?'Ready':failed?'1 problem':'All good',t<55.8?0:1,failed?amber:undefined]],
  ][i];
  lesson.innerHTML='<article style="opacity:'+smooth(local,0,.24)+';transform:translateY('+(1-smooth(local,0,.44))+'vw)"><small>'+name+'</small><h1>'+title+'</h1><p>'+copy+'</p>'+row(a)+row(b)+'</article>';
}
function updateDom(t) {
  showLesson(t);
  also.hidden = !nimloft;
  const c = CAPTIONS.find(c => t >= c.t0 && t < c.t1);
  if (c) {
    if (capShown !== c) { cap.innerHTML = c.html; capShown = c; }
    const a = smooth(t, c.t0, c.t0 + .22) * (1 - smooth(t, c.t1 - .18, c.t1));
    cap.style.opacity = a; cap.style.transform = `translateY(${(1 - smooth(t, c.t0, c.t0 + .7)) * 1.2}vh)`;
    scrim.style.opacity = a;
  } else { cap.style.opacity = 0; scrim.style.opacity = 0; }
  const out = 1 - smooth(t, DURATION - .5, DURATION - .05);
  const e = smooth(t, T.end + .1, T.end + .7), a = smooth(t, T.end + .85, T.end + 1.45);
  end.style.opacity = e * out; end.style.transform = `translateY(calc(-50% + ${(1 - e) * 1.5}vh))`;
  also.style.opacity = a; also.style.transform = `translateY(${(1 - a) * 1}vh)`;
  fade.style.opacity = smooth(t, DURATION - .45, DURATION);
}

// ---------- accumulation: many slightly different renders averaged into one frame ----------
const sceneRT = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
const accumRT = new THREE.WebGLRenderTarget(W, H, { type: THREE.FloatType, depthBuffer: false });
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const addMat = new THREE.ShaderMaterial({
  uniforms: { map: { value: sceneRT.texture }, weight: { value: 1 } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
  fragmentShader: 'uniform sampler2D map;uniform float weight;varying vec2 vUv;void main(){gl_FragColor=vec4(texture2D(map,vUv).rgb*weight,weight);}',
  blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, depthTest: false, depthWrite: false,
});
const quadScene = new THREE.Scene(); quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), addMat));

const composer = new EffectComposer(renderer);
composer.addPass(new TexturePass(accumRT.texture));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), .14, .45, .97));
composer.addPass(new OutputPass());
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, seed: { value: 0 } },
  vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D tDiffuse;uniform float seed;varying vec2 vUv;
    float h(vec2 p){return fract(sin(dot(p,vec2(12.9898,78.233))+seed)*43758.5453);}
    void main(){vec3 c=texture2D(tDiffuse,vUv).rgb;vec2 p=vUv-.5;c*=1.-smoothstep(.35,.95,length(p*vec2(1.,.8)))*.55;
    c+=(h(gl_FragCoord.xy)+h(gl_FragCoord.xy+17.)-1.)*.014;gl_FragColor=vec4(c,1.);}`,
});
composer.addPass(grade);

async function renderFrame(frame) {
  const t = frame / FPS;
  await updateScreens(t);
  updateDom(t);
  const rot = .26; // Stable lens samples keep edges steady across frames.
  renderer.setRenderTarget(accumRT); renderer.setClearColor(0x000000, 0); renderer.clear();
  addMat.uniforms.weight.value = 1 / SAMPLES;
  for (let i = 0; i < SAMPLES; i++) {
    const ts = Math.max(shotAt(t).t0, t + ((i + .5) / SAMPLES - .5) * SHUTTER);
    const r = Math.sqrt((i + .5) / SAMPLES), a = i * 2.39996323 + rot; // even disc over the aperture
    applyState(ts); placeCamera(ts, r * Math.cos(a), r * Math.sin(a));
    const lr = Math.sqrt(halton(i + 1, 2)) * 2.2, la = halton(i + 1, 3) * Math.PI * 2 + rot; // area light -> soft shadows
    keyLight.position.set(KEY_POS.x + lr * Math.cos(la), KEY_POS.y, KEY_POS.z + lr * Math.sin(la));
    renderer.setRenderTarget(sceneRT); renderer.clear(); renderer.render(scene, camera);
    renderer.setRenderTarget(accumRT); renderer.render(quadScene, quadCam);
  }
  renderer.setRenderTarget(null);
  grade.uniforms.seed.value = frame * .731;
  composer.render();
  renderer.getContext().finish();
}

await Promise.all([loadAssets(), document.fonts.load('600 20px Instrument'), document.fonts.load('500 20px Instrument'), document.fonts.load('700 20px Saira')]);
window.video = { fps: FPS, frames: Math.round(DURATION * FPS), renderFrame };
window.ready = true;
