// Cerebrum: every file on your storage is a neuron on a real human cortex (FreeSurfer fsaverage).
// Touches fire them; remote agents fire from the thalamus. Every dot can be hovered and clicked.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const $ = s => document.querySelector(s);
const DEBUG = location.search.includes('debug');
if (DEBUG) {   // show errors on the page (test runs)
  const show = m => { const d = document.createElement('pre'); d.style.cssText = 'position:fixed;top:60px;left:30%;z-index:99;color:#f66;font:12px monospace;white-space:pre-wrap;max-width:40%'; d.textContent = m; document.body.appendChild(d); };
  addEventListener('error', e => show('ERR ' + e.message + ' @' + e.lineno)); addEventListener('unhandledrejection', e => show('REJ ' + (e.reason && e.reason.stack || e.reason)));
  const ow = console.warn, oe = console.error; console.warn = (...a) => { show('WARN ' + a.join(' ').slice(0, 300)); ow(...a); }; console.error = (...a) => { show('ERROR ' + a.join(' ').slice(0, 600)); oe(...a); };
}
const LOCAL = new Set();               // sources this server can open and preview (from /api/index)
const SPARE = 30000;                       // room for files created while we watch

// ── themes ───────────────────────────────────────────────────────────────────
// one look: everything is a dot on night, every file its own dot. A theme only changes the inks.
// The ranks: the biggest source is the tissue (ink), the next is the accent, the rest are mixes of the two.
const _c = h => new THREE.Color(h), _mix = (a, b, t) => '#' + _c(a).lerp(_c(b), t).getHexString();
function mkTheme(label, ink, night, acc) {
  return { label, paper: night, edge: _mix(night, '#000000', 0.6), stain: night, body: _mix(night, ink, 0.03), chalk: ink, shade: night,
    hot: '#ffffff', glow: acc, fire: acc, speck: ink, bloom: [0.18, 0.25, 0.95], dots: true,
    pal: [_mix(ink, night, 0.18), acc, _mix(ink, acc, 0.5), _mix(acc, '#ffffff', 0.45), ink, _mix(acc, night, 0.3), _mix(ink, acc, 0.25), _mix(acc, ink, 0.7)] };
}
const THEMES = {
  halftone: mkTheme('BONE', '#e8e2d4', '#0b0b0c', '#e0453a'),
  ember:    mkTheme('EMBER', '#f2d6b3', '#0c0806', '#ff7a32'),
  glacier:  mkTheme('GLACIER', '#dde8f2', '#06090d', '#4fc3ff'),
  ash:      mkTheme('ASH', '#d6d6d6', '#080808', '#f4f4f4'),
};
{ const qs = new URLSearchParams(location.search), hex = k => /^[0-9a-fA-F]{6}$/.test(qs.get(k) || '') ? '#' + qs.get(k) : null;
  if (hex('ink') || hex('night') || hex('accent')) { const H = THEMES.halftone; THEMES.halftone = mkTheme('DESKTOP', hex('ink') || H.chalk, hex('night') || H.paper, hex('accent') || H.glow); } }
const THEME_ORDER = Object.keys(THEMES);
let theme = localStorage.getItem('cerebrum.theme') || 'halftone';
if (!THEMES[theme]) theme = 'halftone';
const OPC = { read: '#9fe8ff', write: '#ffb08f', create: '#fff3b0', move: '#fff3b0', delete: '#ff5a5a', tool: '#ff9466', think: '#ff9466', net: '#7fe0d0', disk: '#c9b6ff', overflow: '#ff5a5a' };

// ── renderer ─────────────────────────────────────────────────────────────────
const canvas = $('#gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, 0.0015, 200);
camera.position.set(-4.6, 0.35, 0.9);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, -0.2, 0);
controls.enableDamping = true; controls.dampingFactor = 0.06; controls.autoRotate = true; controls.autoRotateSpeed = 0.3;
controls.minDistance = 0.5; controls.maxDistance = 16;
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const cap = new ShaderPass({             // a crowd of lit dots adds up without end: cap the light before the bloom sees it
  uniforms: { tDiffuse: { value: null }, uMax: { value: 1.1 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uMax; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; c = any(isnan(c)) ? vec3(0.0) : c; float m = max(c.r, max(c.g, c.b));
      gl_FragColor = vec4(m > uMax ? c * (uMax / m) : c, 1.0); }`,
});
composer.addPass(cap);
const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 1.1, 0.6, 0.08);
composer.addPass(bloom);
composer.addPass(new OutputPass());
const lens = new ShaderPass({            // the camera: chromatic fringe, vignette, film grain
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uAspect: { value: innerWidth / innerHeight }, uCA: { value: 0.0 } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uAspect, uCA; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5; float r2 = dot(d * vec2(uAspect, 1.0), d * vec2(uAspect, 1.0));
      vec2 o = d * uCA * (0.4 + r2 * 2.0);
      vec3 c = vec3(texture2D(tDiffuse, vUv + o).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - o).b);
      float vig = 1.0 - smoothstep(0.2, 1.3, r2) * 0.6;
      float g = (h(vUv * 1733.0) - 0.5) * 0.02;
      gl_FragColor = vec4(c * vig + g, 1.0);
    }`,
});
composer.addPass(lens);
const halftone = new ShaderPass({        // the Halftone theme: the frame printed as dots, one a cell, sized by its light; colour kept only where it is strong
  uniforms: { tDiffuse: { value: null }, uOn: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uCell: { value: 4 },
              uInk: { value: new THREE.Color('#e8e2d4') }, uNight: { value: new THREE.Color('#0b0b0c') } },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uOn, uCell; uniform vec2 uRes; uniform vec3 uInk, uNight; varying vec2 vUv;
    void main(){
      vec2 p = vUv * uRes, q = floor(p / uCell), cc = (q + .5) * uCell;
      vec3 c = vec3(0.);
      for (int i = 0; i < 4; i++) { vec2 o = (vec2(mod(float(i), 2.), floor(float(i) / 2.)) - .5) * uCell * .5; c += texture2D(tDiffuse, (cc + o) / uRes).rgb; }
      c *= .25;
      float l = dot(c, vec3(.3, .55, .15)), m = max(c.r, max(c.g, c.b)), sat = m > .02 ? (m - min(c.r, min(c.g, c.b))) / m : 0.;
      float r = uCell * .5 * min(1.15, sqrt(max(l - .02, 0.)) * 1.25), d = length(p - cc);
      float cov = 1. - smoothstep(r - .6, r + .6, d);
      vec3 ink = mix(uInk * min(1., .55 + l), c / max(m, .001), smoothstep(.35, .7, sat));   // grey is ink; strong colour stays itself
      vec3 o = mix(uNight, ink, cov);
      gl_FragColor = vec4(mix(texture2D(tDiffuse, vUv).rgb, o, uOn), 1.);
    }`,
});
halftone.enabled = false;            // (kept for reference: a frame-wide dot screen smears the files together)
composer.addPass(halftone);
const dotRes = () => { const pr = renderer.getPixelRatio(); halftone.uniforms.uRes.value.set(innerWidth * pr, innerHeight * pr); halftone.uniforms.uCell.value = Math.round(3.5 * pr); };
dotRes();
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight);
  uniforms.uScale.value = innerHeight * 0.0052; lens.uniforms.uAspect.value = innerWidth / innerHeight; dotRes();
});

// ── helpers ──────────────────────────────────────────────────────────────────
function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function hash3(x, y, z) { let h = (x * 374761393 + y * 668265263 + z * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
function noise3(x, y, z) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf), w = zf * zf * (3 - 2 * zf);
  const L = (a, b, t) => a + (b - a) * t, h = hash3;
  return L(L(L(h(xi, yi, zi), h(xi + 1, yi, zi), u), L(h(xi, yi + 1, zi), h(xi + 1, yi + 1, zi), u), v),
           L(L(h(xi, yi, zi + 1), h(xi + 1, yi, zi + 1), u), L(h(xi, yi + 1, zi + 1), h(xi + 1, yi + 1, zi + 1), u), v), w) * 2 - 1;
}
function gauss(r) { return Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.2831853 * r()); }
function part1by2(n) { n &= 0x3ff; n = (n | (n << 16)) & 0x30000ff; n = (n | (n << 8)) & 0x300f00f; n = (n | (n << 4)) & 0x30c30c3; return (n | (n << 2)) & 0x9249249; }
function strHash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; }
const human = b => b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : b < 1073741824 ? (b / 1048576).toFixed(1) + ' MB' : (b / 1073741824).toFixed(2) + ' GB';
const hhmmss = t => new Date(t * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit', hour12: true }).replace(/ (AM|PM)/, '');
const escapeHtml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ── data ─────────────────────────────────────────────────────────────────────
let sources = [];            // {id,label,root,count,start,dirs:Map(dirPath->{first,count}),tops,region}
let N = 0, CAP = 0;          // files in use, buffer capacity
let fSrc, fSize, fMtime, fPath, fTop, keyMap = new Map();
const srcIndex = id => sources.findIndex(s => s.id === id);
let ORDER = [];                        // the config's source order (from /api/index)
const srcCol = (T, s) => s.color || T.pal[Math.max(0, [...sources].sort((a, b) => b.count - a.count).indexOf(s)) % T.pal.length];
const REGION_OF = () => 'CX';   // one cortex: no cerebellum or brainstem

function ingestIndex(json) {
  ORDER = json.order || []; LOCAL.clear(); for (const s of json.sources) if (s.local) LOCAL.add(s.id);
  const list = json.sources.filter(s => s.files.length);
  const rank = id => ORDER.indexOf(id) < 0 ? 3.5 : ORDER.indexOf(id);
  list.sort((a, b) => rank(a.id) - rank(b.id));
  const total = list.reduce((n, s) => n + s.files.length, 0);
  CAP = total + SPARE;
  fSrc = new Uint8Array(CAP); fSize = new Float64Array(CAP); fMtime = new Float64Array(CAP); fPath = new Array(CAP); fTop = new Uint32Array(CAP);
  keyMap = new Map(); sources = []; N = 0;
  for (const s of list) {
    const dp = new Array(s.dirs.length);
    for (let i = 0; i < s.dirs.length; i++) { const [p, name] = s.dirs[i]; dp[i] = p < 0 ? '' : (dp[p] ? dp[p] + '/' + name : name); }
    const files = s.files.map(f => [dp[f[0]] ? dp[f[0]] + '/' + f[1] : f[1], f[2], f[3]]);
    files.sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
    const si = sources.length, src = { id: s.id, label: s.label, root: s.root, start: N, count: files.length, dirs: new Map(), tops: new Map(), region: REGION_OF(s.id), color: s.color };
    sources.push(src);
    for (const [p, size, mt] of files) {
      fSrc[N] = si; fSize[N] = size; fMtime[N] = mt; fPath[N] = p; keyMap.set(s.id + '\0' + p, N);
      const slash = p.lastIndexOf('/'), dir = slash < 0 ? '' : p.slice(0, slash);
      const d = src.dirs.get(dir); if (d) d.count++; else src.dirs.set(dir, { first: N, count: 1 });
      const top = p.indexOf('/') < 0 ? '·' : p.slice(0, p.indexOf('/'));
      fTop[N] = strHash(top); src.tops.set(top, (src.tops.get(top) || 0) + 1);
      N++;
    }
  }
  if (json.metrics) applyMetrics(json.metrics);
}

// ── the real brain: fsaverage pial surface (brain.bin, see assets/gifti2bin.py) ──
const BRAIN = { hemis: [] };
const HEMI_GAP = 0.035;                   // opens the longitudinal fissure
async function loadBrain() {
  const buf = await (await fetch('assets/brain.bin')).arrayBuffer();
  if (new TextDecoder().decode(new Uint8Array(buf, 0, 4)) !== 'CRBR') throw new Error('brain.bin: bad magic');
  const dv = new DataView(buf); let o = 8;
  for (let h = 0; h < 2; h++) {
    const nv = dv.getUint32(o, true), nt = dv.getUint32(o + 4, true); o += 8;
    const pos = new Float32Array(buf.slice(o, o + nv * 12)); o += nv * 12;
    const tri = new Uint32Array(buf.slice(o, o + nt * 12)); o += nt * 12;
    const sulc = new Float32Array(buf.slice(o, o + nv * 4)); o += nv * 4;
    let cx = 0; for (let i = 0; i < nv; i++) cx += pos[i * 3]; cx /= nv;
    const shift = cx < 0 ? -HEMI_GAP : HEMI_GAP;
    for (let i = 0; i < nv; i++) pos[i * 3] += shift;
    // vertex normals (area weighted), oriented outward
    const nrm = new Float32Array(nv * 3), area = new Float64Array(nt);
    let out = 0; const c = [0, 0, 0]; for (let i = 0; i < nv; i++) { c[0] += pos[i * 3] / nv; c[1] += pos[i * 3 + 1] / nv; c[2] += pos[i * 3 + 2] / nv; }
    for (let t = 0; t < nt; t++) {
      const a = tri[t * 3] * 3, b = tri[t * 3 + 1] * 3, d = tri[t * 3 + 2] * 3;
      const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
      const vx = pos[d] - pos[a], vy = pos[d + 1] - pos[a + 1], vz = pos[d + 2] - pos[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      area[t] = Math.hypot(nx, ny, nz) / 2;
      for (const k of [a, b, d]) { nrm[k] += nx; nrm[k + 1] += ny; nrm[k + 2] += nz; }
      if (t % 37 === 0) out += nx * (pos[a] - c[0]) + ny * (pos[a + 1] - c[1]) + nz * (pos[a + 2] - c[2]);
    }
    const flip = out < 0 ? -1 : 1;
    for (let i = 0; i < nv; i++) { const l = (Math.hypot(nrm[i * 3], nrm[i * 3 + 1], nrm[i * 3 + 2]) || 1) * flip; nrm[i * 3] /= l; nrm[i * 3 + 1] /= l; nrm[i * 3 + 2] /= l; }
    if (flip < 0) for (let t = 0; t < nt; t++) { const x = tri[t * 3 + 1]; tri[t * 3 + 1] = tri[t * 3 + 2]; tri[t * 3 + 2] = x; }
    BRAIN.hemis.push({ nv, nt, pos, tri, sulc, nrm, area, side: Math.sign(shift) });
  }
  // one CDF over both hemispheres for area-uniform sampling
  const nt0 = BRAIN.hemis[0].nt, nt1 = BRAIN.hemis[1].nt, cdf = new Float64Array(nt0 + nt1);
  let acc = 0;
  for (let t = 0; t < nt0; t++) cdf[t] = acc += BRAIN.hemis[0].area[t];
  for (let t = 0; t < nt1; t++) cdf[nt0 + t] = acc += BRAIN.hemis[1].area[t];
  BRAIN.cdf = cdf; BRAIN.total = acc;
}
// ── sampling the cortex: area-uniform points on the real pial surface ───────
function sampleCortex(n, seed) {
  const r = rng(seed), pts = new Float32Array(n * 3), nrm = new Float32Array(n * 3), shade = new Float32Array(n), side = new Int8Array(n);
  const { cdf, total, hemis } = BRAIN, nt0 = hemis[0].nt;
  for (let k = 0; k < n; k++) {
    const u = r() * total; let lo = 0, hi = cdf.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cdf[m] < u) lo = m + 1; else hi = m; }
    const H = lo < nt0 ? hemis[0] : hemis[1], t = lo < nt0 ? lo : lo - nt0;
    let a = r(), b = r(); if (a + b > 1) { a = 1 - a; b = 1 - b; } const w = 1 - a - b;
    const i0 = H.tri[t * 3], i1 = H.tri[t * 3 + 1], i2 = H.tri[t * 3 + 2];
    let nx = 0, ny = 0, nz = 0;
    for (let j = 0; j < 3; j++) {
      pts[k * 3 + j] = H.pos[i0 * 3 + j] * w + H.pos[i1 * 3 + j] * a + H.pos[i2 * 3 + j] * b;
      const nn = H.nrm[i0 * 3 + j] * w + H.nrm[i1 * 3 + j] * a + H.nrm[i2 * 3 + j] * b;
      if (j === 0) nx = nn; else if (j === 1) ny = nn; else nz = nn;
    }
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    const lift = 0.002 + r() * 0.003;
    pts[k * 3] += nx * lift; pts[k * 3 + 1] += ny * lift; pts[k * 3 + 2] += nz * lift;
    nrm[k * 3] = nx; nrm[k * 3 + 1] = ny; nrm[k * 3 + 2] = nz;
    const s = H.sulc[i0] * w + H.sulc[i1] * a + H.sulc[i2] * b;   // fsaverage sulc: + is deep in a fold
    shade[k] = Math.min(1, Math.max(0.03, 0.55 - 0.5 * s)); side[k] = H.side;
  }
  return { pts, nrm, shade, side };
}

// ── layouts ──────────────────────────────────────────────────────────────────
let REG, fNode, NRM;             // per file: hemisphere (0 left, 1 right), unused node slot, surface normal
const REG_DIR = [[-1, 0.08, 0], [1, 0.08, 0], [0, -0.75, -0.66], [0, -1, 0.15]];
const q10 = c => Math.min(1023, Math.max(0, Math.floor((c + 1.8) / 3.6 * 1023)));
function layoutCortex() {
  const pos = new Float32Array(CAP * 3);
  REG = new Uint8Array(CAP); fNode = new Uint32Array(CAP); NRM = new Float32Array(CAP * 3);
  const sis = sources.map((s, si) => si).filter(si => sources[si].count);
  const n = sis.reduce((m, si) => m + sources[si].count, 0); if (!n) return pos;
  const smp = sampleCortex(n, 1234);
  // a space-filling curve (left before right, front before back, top before bottom) keeps folders together
  const key = new Float64Array(n);
  for (let k = 0; k < n; k++) key[k] = ((part1by2(1023 - q10(smp.pts[k * 3 + 1])) | (part1by2(1023 - q10(smp.pts[k * 3 + 2])) << 1) | (part1by2(q10(smp.pts[k * 3])) << 2)) >>> 0) * 1048576 + k;
  key.sort();
  let off = 0;
  for (const si of sis) {
    const s = sources[si];
    for (let i = 0; i < s.count; i++) {
      const p = key[off + i] % 1048576, d = s.start + i;
      for (let j = 0; j < 3; j++) { pos[d * 3 + j] = smp.pts[p * 3 + j]; NRM[d * 3 + j] = smp.nrm[p * 3 + j]; }
      REG[d] = smp.side[p] < 0 ? 0 : 1;
    }
    off += s.count;
  }
  return pos;
}
// M31 as it is: a big, centrally dense bulge; an exponential disc whose two arms wind so tightly they read as rings
// (the famous dust rings), a diffuse disc between them, and the outer disc warped up on one side and down on the other.
// Files keep their order: a folder sits in one band of one arm, its first files nearest the core.
const M31 = { ARMS: 2, WIND: 3.7, RS: 1.3, RMAX: 3.05, BULGE: 0.09 };
function layoutAndromeda(base) {
  const pos = new Float32Array(base.length), r = rng(7), { ARMS, WIND, RS, RMAX, BULGE } = M31, K = 1 - Math.exp(-RMAX / RS);
  for (let i = 0; i < N; i++) {
    const s = sources[fSrc[i]], t = (i - s.start) / Math.max(s.count, 1);
    let x, y, z;
    if (t < BULGE) {                                                      // the bulge: dense at the heart, a flattened ellipsoid
      const u = t / BULGE, rad = 0.06 + 0.95 * Math.pow(u * 0.97 + r() * 0.03, 1.3);
      let gx = gauss(r), gy = gauss(r), gz = gauss(r); const gl = Math.hypot(gx, gy, gz) || 1;
      x = gx / gl * rad; y = gy / gl * rad * 0.55; z = gz / gl * rad;
    } else {
      const u = (t - BULGE) / (1 - BULGE) * 0.97 + r() * 0.03;
      const rad = 0.3 + (-RS * Math.log(1 - u * K)) * (RMAX - 0.3) / RMAX;   // exponential disc: crowded inside, thin at the edge
      const inArm = r() < 0.74, arm = (fSrc[i] + (fTop[i] & 1)) % ARMS;
      const a = inArm ? arm * 6.2831853 / ARMS + rad * WIND + gauss(r) * (0.1 + 0.05 * rad) : r() * 6.2831853;
      const jit = inArm ? 0.02 + 0.012 * rad : 0.03;
      x = Math.cos(a) * rad + gauss(r) * jit; z = Math.sin(a) * rad + gauss(r) * jit;
      y = gauss(r) * 0.035 * (1.15 - rad * 0.22) + Math.sin(a - 0.6) * 0.09 * Math.max(rad - 2.1, 0);   // thin disc, warped rim
    }
    pos[i * 3] = x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z;
  }
  return pos;
}
function layoutGenome(base) {
  const pos = new Float32Array(base.length), r = rng(11), { TURNS, H, RAD, TR } = HELIX, W = TURNS * 6.2831853, nb = Math.hypot(RAD * W, H);
  for (let i = 0; i < N; i++) {
    const t = i / Math.max(N, 1), a = t * W + ((fTop[i] & 1) ? HELIX.PHI : 0), ca = Math.cos(a), sa = Math.sin(a);
    const phi = r() * 6.2831853, d = TR * (1.25 + Math.abs(gauss(r)) * 1.1), cp = Math.cos(phi) * d, sp = Math.sin(phi) * d;
    const bx = -RAD * W / nb, by = -H * sa / nb, bz = H * ca / nb;               // binormal of the helix; the normal points out from the axis
    pos[i * 3] = (t - 0.5) * H + bx * sp; pos[i * 3 + 1] = ca * RAD + ca * cp + by * sp; pos[i * 3 + 2] = sa * RAD + sa * cp + bz * sp;
  }
  const m = new THREE.Matrix4().makeRotationFromEuler(HELIX_TILT), v = new THREE.Vector3();
  for (let i = 0; i < N; i++) { v.fromArray(pos, i * 3).applyMatrix4(m); v.toArray(pos, i * 3); }
  return pos;
}
function layoutSingularity(base) {
  const pos = new Float32Array(base.length), r = rng(13), DISC = 0.76;
  const order = Array.from({ length: N }, (_, i) => i).sort((a, b) => fMtime[b] - fMtime[a]);   // newest closest to the horizon
  order.forEach((i, k) => {
    const t = k / Math.max(N, 1), a = r() * 6.2831853;
    if (t < DISC) {                                                        // the accretion disc, thicker as it flares outward
      const u = t / DISC, rad = 0.64 + 2.3 * Math.pow(u, 0.7) + r() * 0.05;
      pos[i * 3] = Math.cos(a) * rad; pos[i * 3 + 1] = gauss(r) * (0.008 + 0.03 * rad * rad / 3) + Math.sin(a * 2 + 0.7) * 0.02 * Math.max(rad - 1.4, 0); pos[i * 3 + 2] = Math.sin(a) * rad;
    } else {                                                               // the oldest files have sunk down the well
      const u = (t - DISC) / (1 - DISC), rad = 2.6 + 0.8 * Math.pow(u, 0.9) + r() * 0.05;    // the oldest make the puffed, warped outer rim
      pos[i * 3] = Math.cos(a) * rad; pos[i * 3 + 1] = gauss(r) * 0.09 * (rad - 2.3) + Math.sin(a * 2 + 0.7) * 0.06 * (rad - 2.4); pos[i * 3 + 2] = Math.sin(a) * rad;
    }
  });
  const v = new THREE.Vector3(); for (let i = 0; i < N; i++) { v.fromArray(pos, i * 3).applyQuaternion(SING_Q); v.toArray(pos, i * 3); }
  return pos;
}

// ── the drawing: the real cortex in chalk on dark paper; it burns away into the other views ──
const INSET = 0.006;
const drawU = { uReal: { value: 0 }, uDis: { value: 0 }, uBody: { value: new THREE.Color() }, uChalk: { value: new THREE.Color() }, uShade: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() } };
const NOISE3 = `float hh(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(hh(i), hh(i + vec3(1,0,0)), f.x), mix(hh(i + vec3(0,1,0)), hh(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hh(i + vec3(0,0,1)), hh(i + vec3(1,0,1)), f.x), mix(hh(i + vec3(0,1,1)), hh(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float dn(vec3 p){ return vn(p * 3.2) * 0.6 + vn(p * 9.0) * 0.4; }`;
const bodyVert = `attribute float aSulc; varying vec3 vN, vV, vW; varying float vS;
  void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); vW = position; vec4 mv = viewMatrix * wp;
    vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vS = aSulc; gl_Position = projectionMatrix * mv; }`;
const bodyMat = new THREE.ShaderMaterial({ uniforms: drawU, vertexShader: bodyVert, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 2,
  fragmentShader: `uniform vec3 uBody, uChalk, uShade, uGlow; uniform float uDis, uReal; varying vec3 vN, vV, vW; varying float vS; ${NOISE3}
    float hatch(vec2 p, float ang, float gap, float w){ vec2 d = vec2(cos(ang), sin(ang)); float v = abs(fract(dot(p, d) / gap) - 0.5) * gap; return 1.0 - smoothstep(w * 0.5, w * 0.5 + 0.9, v); }
    void main(){
      float dis = dn(vW); if (dis < uDis * 1.1 - 0.05) discard;
      vec3 n = normalize(vN); float facing = abs(dot(n, vV));
      float diff = max(dot(n, normalize(vec3(-0.5, 0.75, 0.45))), 0.0), crown = clamp(0.55 - 0.5 * vS, 0.0, 1.0);
      float fw = fwidth(vS);
      float wob = vn(vW * 60.0);                                                     // the pen does not keep a perfect pressure
      float contour = (1.0 - smoothstep(0.0, fw * 1.3, abs(vS - 0.08))) * (0.6 + 0.4 * wob);
      float crest = (1.0 - smoothstep(0.0, fw * 1.0, abs(vS + 0.5))) * 0.22;
      float fold = (1.0 - smoothstep(0.0, fw * 1.0, abs(vS - 0.6))) * 0.3;
      float sw = fwidth(facing); float sil = (1.0 - smoothstep(sw * 0.6, sw * 2.2, facing)) * 0.9 + (1.0 - smoothstep(0.0, 0.12, facing)) * 0.12;   // a pen-width outline at any distance
      vec2 p = gl_FragCoord.xy;
      float dark = 1.0 - clamp(diff * 0.85 + crown * 0.35 + facing * 0.15, 0.0, 1.0);
      float broken = step(0.3, vn(vW * 110.0 + 3.0));                                // short strokes, not ruled lines
      float h = hatch(p, 2.3, 4.5, 0.7) * smoothstep(0.55, 0.8, dark) * broken;
      h = max(h, hatch(p, 0.8, 5.0, 0.6) * smoothstep(0.82, 0.97, dark) * step(0.35, vn(vW * 130.0 + 9.0)));
      vec3 c = mix(uBody, uChalk, clamp(contour * 0.85 + crest + fold + sil * 0.8 + h * 0.32, 0.0, 0.92));
      if (uReal > 0.5) {                                                             // Halftone: the tissue lit as it is, the dots do the printing
        vec3 L = normalize(vec3(-0.5, 0.75, 0.45)), H = normalize(L + vV);
        float wrap = clamp((dot(n, L) + 0.25) / 1.25, 0.0, 1.0), fill = max(dot(n, normalize(vec3(0.6, -0.2, 0.7))), 0.0);
        float deep = smoothstep(-0.35, 0.9, vS);                                     // the sulci sit in shadow, the gyral crowns catch the light
        float tex = 0.9 + 0.2 * vn(vW * 90.0);
        float spec = pow(max(dot(n, H), 0.0), 28.0) * 0.18 * (1.0 - deep);
        float rim = pow(1.0 - facing, 3.0) * 0.22;
        float lum = (0.05 + 0.72 * wrap + 0.14 * fill) * mix(1.0, 0.28, deep) * tex + spec + rim;
        c = mix(uBody, uChalk, clamp(lum, 0.0, 1.0) * 0.012); }   // linear light: this is a faint form under the files, nearly night
      float edge = (1.0 - smoothstep(0.0, 0.07, dis - (uDis * 1.1 - 0.05))) * step(0.001, uDis);
      gl_FragColor = vec4(c + uGlow * edge * 2.5, 1.0); }` });
const bodyGroup = new THREE.Group(); scene.add(bodyGroup);
const bodyParts = [];
const pickBodyMat = new THREE.MeshBasicMaterial({ colorWrite: false });
let pickBody = null;
function buildBody() {
  bodyGroup.clear(); bodyParts.length = 0;
  if (pickBody) pickScene.remove(pickBody);
  pickBody = new THREE.Group(); pickScene.add(pickBody);
  for (const H of BRAIN.hemis) {
    const p = new Float32Array(H.nv * 3);
    for (let i = 0; i < H.nv * 3; i++) p[i] = H.pos[i] - H.nrm[i] * INSET;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.BufferAttribute(H.nrm, 3));
    g.setAttribute('aSulc', new THREE.BufferAttribute(H.sulc, 1)); g.setIndex(new THREE.BufferAttribute(H.tri, 1));
    const m = new THREE.Mesh(g, bodyMat); bodyGroup.add(m); bodyParts.push({ mesh: m, reg: H.side < 0 ? 0 : 1 });
    const pm = new THREE.Mesh(g, pickBodyMat); pm.userData.src = m; pickBody.add(pm);
  }
}
let nodeHeat = null, pickNodes = null;          // (no plexus nodes in the drawn brain)
const heatNode = () => {};

// ── point cloud: one speck per file ──────────────────────────────────────────
const SING_TILT = new THREE.Euler(0.22, 0, 0.55);                     // the black hole turns on a tilted axis
const SING_Q = new THREE.Quaternion().setFromEuler(SING_TILT), SING_QI = SING_Q.clone().invert(), SING_AXIS = new THREE.Vector3(0, 1, 0).applyQuaternion(SING_Q);
let spinRate = 0, followPrev = null;
const uniforms = {
  uTime: { value: 0 }, uMix: { value: 1 }, uScale: { value: innerHeight * 0.0052 }, uSpin: { value: 0 }, uSplit: { value: 0 },
  uGrow: { value: 2 }, uSelOn: { value: 0 }, uFlat: { value: 1 }, uHot: { value: new THREE.Color() }, uGlow: { value: new THREE.Color() },
  uFocus: { value: 5 }, uHover: { value: -1 }, uPickMin: { value: 4 }, uDim: { value: 0.3 }, uLod: { value: 1.7 }, uCore: { value: 0 }, uLensE2: { value: 0 }, uHole: { value: new THREE.Vector3() }, uDiscSpin: { value: 0 }, uTilt: { value: new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(SING_Q)) },
};
const VERT = /* glsl */`
  attribute vec3 aTarget; attribute vec3 aColor; attribute float aHeat; attribute float aSize; attribute float aRand;
  attribute float aBirth; attribute float aSel; attribute vec3 aSplit; attribute vec3 aNrm;
  uniform float uTime, uMix, uScale, uSpin, uSplit, uGrow, uSelOn, uFlat, uFocus, uHover, uPickMin, uDim, uLensE2, uLod, uCore; uniform vec3 uHot, uGlow, uHole; uniform mat3 uTilt;
  vec3 lensV(vec3 P, float E2, vec3 H, float mode){            // gravitational lensing, thin-lens, in view space
    float behind = H.z - P.z, k = E2 * smoothstep(0.0, 0.8, behind);
    if (k <= 0.0 || H.z > -0.05 || P.z > -0.01) return P;
    vec2 d = P.xy * (H.z / P.z) - H.xy; float th = max(length(d), 1e-4);
    float t2 = mode > 0.0 ? 0.5 * (th + sqrt(th * th + 4.0 * k)) : 0.5 * (th - sqrt(th * th + 4.0 * k));
    return vec3((H.xy + d * (t2 / th)) * (P.z / H.z), P.z); }
  varying vec3 vCol; varying float vA;
  float df(float z){ return mix(0.2, 1.0, smoothstep(uFocus + 1.3, uFocus - 0.9, z)); }
  void main() {
    float m = smoothstep(0.0, 1.0, clamp((uMix - aRand * 0.35) / 0.65, 0.0, 1.0));
    vec3 p = mix(position, aTarget, m);
    if (uSpin != 0.0) { vec3 q = transpose(uTilt) * p; float r = length(q.xz); float a = uSpin * 0.32 / pow(max(r, 0.35), 1.5); float c = cos(a), s = sin(a); q.xz = mat2(c, -s, s, c) * q.xz; p = uTilt * q; }
    p += aSplit * uSplit;
    p += 0.0003 * vec3(sin(uTime * 0.9 + aRand * 60.0), cos(uTime * 0.7 + aRand * 40.0), sin(uTime * 0.8 + aRand * 20.0));
    float born = step(aBirth, uGrow);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    if (uLensE2 > 0.0) mv.xyz = lensV(mv.xyz, uLensE2, uHole, 1.0);
    float hov = step(abs(float(gl_VertexID) - uHover), 0.5);
    float core = mix(1.0, clamp(dot(p, p) * 0.9, 0.03, 1.0), uCore);      // a galaxy's heart holds a tenth of the files: show it thinned, as light, not a white-out
    float keep = step(aRand, pow(uLod / max(-mv.z, 0.01), 2.0) * core);     // far away a spread of files, every one of them as you come close
    keep = max(keep, max(hov, aSel * uSelOn));
#ifdef PICK
    float id = float(gl_VertexID) + 1.0;
    vCol = vec3(mod(id, 256.0), mod(floor(id / 256.0), 256.0), floor(id / 65536.0)) / 255.0; vA = born;
    gl_PointSize = max(aSize * uScale / -mv.z, uPickMin) * born * keep;
#else
    float dt = max(uTime - aHeat, 0.0);
    float flash = exp(-dt * 2.4) * 1.0 + exp(-dt / 14.0) * 0.15;
    float justBorn = smoothstep(0.03, 0.0, uGrow - aBirth) * born;
    float sel = mix(1.0, mix(0.12, 2.6, aSel), uSelOn);
    float tw = 0.7 + 0.3 * sin(uTime * 1.3 + aRand * 50.0);
    float lit = 1.0;                                       // on the cortex every file is a dot of the tissue, lit by the surface it sits on (a file added while watching has no normal yet)
    if (uFlat > 0.001 && dot(aNrm, aNrm) > 1e-6) { vec3 n = normalize(mat3(modelMatrix) * aNrm), wp = (modelMatrix * vec4(p, 1.0)).xyz, V = normalize(cameraPosition - wp);
      float wrap = clamp((dot(n, normalize(vec3(-0.5, 0.75, 0.45))) + 0.3) / 1.3, 0.0, 1.0), rim = pow(1.0 - abs(dot(n, V)), 2.5);
      lit = mix(1.0, 0.1 + 1.05 * wrap * wrap + 0.3 * rim, uFlat); }
    float tone = lit * 0.95;
    vCol = (aColor * tw * tone * df(-mv.z) + uGlow * (flash * 0.6 + justBorn * 0.3) + hov * 1.2) * sel;
    vCol = any(isnan(vCol)) ? vec3(0.0) : clamp(vCol, 0.0, 2.5);   // never a value the bloom could spread into a white-out
    vA = born;
    keep = max(keep, step(0.05, flash));                 // a file that acts always shows
    float base = clamp(aSize * uScale * 1.25 / -mv.z, 1.4, 7.0);
    gl_PointSize = min(base * (1.0 + flash * 0.6 + aSel * uSelOn * 1.4 + justBorn * 0.8 + hov * 3.0), 46.0) * born * keep;
    vA *= smoothstep(0.006, 0.03, -mv.z);
#endif
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */`
  varying vec3 vCol; varying float vA;
  void main() { vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard;
#ifdef PICK
    if (vA < 0.5) discard; gl_FragColor = vec4(vCol, 1.0);
#else
    float a = (1.0 - smoothstep(0.35, 1.0, r)) * vA; gl_FragColor = vec4(vCol * a, a);   // a crisp dot, not a glow: every file stays itself
#endif
  }`;

let geom, points, cur, layouts = {}, view = 'cortex', morph = null;
const attrs = {};
const pointMat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
const pickMat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, defines: { PICK: 1 }, depthWrite: true, depthTest: true, blending: THREE.NoBlending });
const pickScene = new THREE.Scene();
let pickPoints = null;
function buildCloud() {
  const M = CAP;
  if (points) { scene.remove(points); pickScene.remove(pickPoints); geom.dispose(); }
  geom = new THREE.BufferGeometry();
  const mk = (name, size, arr) => { attrs[name] = new THREE.BufferAttribute(arr || new Float32Array(M * size), size); geom.setAttribute(name, attrs[name]); return attrs[name].array; };
  mk('position', 3, cur.slice(0, M * 3)); mk('aTarget', 3, cur.slice(0, M * 3));
  mk('aColor', 3); const heat = mk('aHeat', 1), size = mk('aSize', 1), rand = mk('aRand', 1), birth = mk('aBirth', 1), split = mk('aSplit', 3);
  mk('aSel', 1); mk('aNrm', 3, NRM.slice(0, M * 3));
  const r = rng(3);
  const byMtime = Array.from({ length: N }, (_, i) => i).sort((a, b) => fMtime[a] - fMtime[b]);
  byMtime.forEach((i, k) => birth[i] = k / Math.max(N, 1));
  const bigSrc = -1;
  for (let i = 0; i < M; i++) {
    heat[i] = -999; rand[i] = r();
    if (i < N) size[i] = Math.min(1.8, 0.55 + Math.log10(fSize[i] + 10) * 0.13) * (fSrc[i] === bigSrc ? 3.5 : REG[i] === 2 ? 1.5 : 1);
    else { size[i] = 0; birth[i] = 9; }
    const d = REG_DIR[REG[i]]; split[i * 3] = d[0] * 0.9; split[i * 3 + 1] = d[1] * 0.9; split[i * 3 + 2] = d[2] * 0.9;
  }
  paint();
  points = new THREE.Points(geom, pointMat); points.frustumCulled = false; points.renderOrder = 3; scene.add(points);
  pickPoints = new THREE.Points(geom, pickMat); pickPoints.frustumCulled = false; pickScene.add(pickPoints);
}
function centroid(start, count, arr) {
  let x = 0, y = 0, z = 0; const step = Math.max(1, Math.floor(count / 2000)); let n = 0;
  for (let i = start; i < start + count; i += step) { x += arr[i * 3]; y += arr[i * 3 + 1]; z += arr[i * 3 + 2]; n++; }
  return n ? [x / n, y / n, z / n] : [0, 0, 0];
}
function paint() {
  const T = THEMES[theme], col = attrs.aColor.array, c = new THREE.Color();
  const cache = sources.map(s => new THREE.Color(srcCol(T, s)));
  for (let i = 0; i < CAP; i++) {
    const cc = cache[fSrc[i]] || cache[0]; if (!cc) continue;
    const v = 0.8 + ((fTop[i] % 97) / 97) * 0.4;
    c.copy(cc).multiplyScalar(v); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  attrs.aColor.needsUpdate = true;
  uniforms.uHot.value.set(T.hot); uniforms.uGlow.value.set(T.glow);
  drawU.uBody.value.set(T.body); drawU.uChalk.value.set(T.chalk); drawU.uShade.value.set(T.shade); drawU.uGlow.value.set(T.glow);
  scene.background = new THREE.Color(T.paper);
  const bu = backdrop.material.uniforms; bu.uA.value.set(T.paper); bu.uB.value.set(T.edge); bu.uC.value.set(T.stain);
  dust.material.uniforms.uCol.value.set(T.speck); pulseMat.uniforms.uGlow.value.set(T.glow);
  [bloom.strength, bloom.radius, bloom.threshold] = T.bloom;
  document.body.dataset.theme = theme; $('#b-theme').textContent = T.label;
  inkShared.uFire.value.set(T.fire);
  halftone.uniforms.uOn.value = 0; drawU.uReal.value = 1; halftone.uniforms.uInk.value.set(T.chalk); halftone.uniforms.uNight.value.set(T.paper);
  if (T.dots) { const r = document.body.style; r.setProperty('--ht-ink', T.chalk); r.setProperty('--ht-night', T.paper); r.setProperty('--ht-acc', T.glow); }
  { const k = T.chalk, a = T.glow, n = T.paper;     // the actions in the theme's two inks: reads are ink, changes are the accent
    Object.assign(OPC, { read: k, write: a, create: _mix(a, '#ffffff', 0.45), move: _mix(k, n, 0.3), delete: a, tool: _mix(a, k, 0.35), think: _mix(a, k, 0.35), net: _mix(k, n, 0.45), disk: _mix(k, a, 0.3), overflow: a });
    const r = document.body.style; for (const o in OPC) r.setProperty('--op-' + o, OPC[o]); try { renderFeed(); } catch (e) {} }
  renderSources();
}

// ── the sheet: laid paper, foxing, a darker rim; a few ink motes drift ───────
const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  uniforms: { uReal: drawU.uReal, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uC: { value: new THREE.Color() }, uAspect: { value: innerWidth / innerHeight } },
  depthTest: false, depthWrite: false,
  vertexShader: `varying vec2 vN; void main(){ vN = position.xy; gl_Position = vec4(position.xy, 0.9999, 1.0); }`,
  fragmentShader: `uniform vec3 uA, uB, uC; uniform float uAspect, uReal; varying vec2 vN;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
    float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.07 + 3.1; a *= 0.5; } return s; }
    void main(){ vec2 p = vN * vec2(uAspect, 1.0);
      float smudge = smoothstep(0.55, 0.95, fbm(p * 1.6 + 7.0)) * 0.55 + smoothstep(0.72, 0.98, fbm(p * 5.0 + 1.0)) * 0.35;
      float speck = step(0.996, h(floor(gl_FragCoord.xy / 2.0))) * 0.4;
      vec2 g = abs(fract(gl_FragCoord.xy / 46.0) - 0.5) * 46.0;
      float grid = (1.0 - smoothstep(0.0, 0.9, min(g.x, g.y))) * 0.045;
      float rim = smoothstep(0.6, 1.4, length(vN * vec2(1.0, 1.15)));
      vec3 c = uA + uC * (smudge * 0.12 + speck * 0.25) + uC * grid;
      c = mix(c, uB, rim * 0.8);
      c += (h(gl_FragCoord.xy) - 0.5) * 0.01;
      if (uReal > 0.5) c = mix(uA, uB, rim * 0.6);                        // Halftone: plain night, no paper
      gl_FragColor = vec4(c, 1.0); }`,
}));
backdrop.frustumCulled = false; backdrop.renderOrder = -10; scene.add(backdrop);
addEventListener('resize', () => { backdrop.material.uniforms.uAspect.value = innerWidth / innerHeight; });
const DUSTN = 900;
const dust = (() => {
  const g = new THREE.BufferGeometry(), p = new Float32Array(DUSTN * 3), rnd = new Float32Array(DUSTN), r = rng(99);
  for (let i = 0; i < DUSTN; i++) {
    let x, y, z, l; do { x = gauss(r); y = gauss(r); z = gauss(r); l = Math.hypot(x, y, z); } while (l < 1e-6);
    const rad = 1.4 + Math.pow(r(), 1.6) * 3.2; p.set([x / l * rad * 1.3, y / l * rad * 0.8 - 0.2, z / l * rad], i * 3); rnd[i] = r();
  }
  g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { uTime: uniforms.uTime, uScale: uniforms.uScale, uCol: { value: new THREE.Color() } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float aRand; uniform float uTime, uScale; varying float vA;
      void main(){ vec3 p = position; float t = uTime * (0.03 + aRand * 0.04);
        p += vec3(sin(t + aRand * 40.0), sin(t * 0.7 + aRand * 20.0) * 0.5, cos(t * 0.9 + aRand * 30.0)) * 0.12;
        vec4 mv = modelViewMatrix * vec4(p, 1.0); vA = (0.15 + 0.5 * aRand) * 0.5;
        gl_PointSize = min((0.5 + aRand * 0.8) * uScale * 1.2 / -mv.z, 3.0); vA *= smoothstep(0.4, 1.2, -mv.z); gl_Position = projectionMatrix * mv; }`,   // a mote passing the lens must not become a cloud
    fragmentShader: `uniform vec3 uCol; varying float vA; void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard;
        float a = exp(-r * 4.0) * vA * 0.5; gl_FragColor = vec4(uCol * a, a); }`,
  });
  const pts = new THREE.Points(g, m); pts.frustumCulled = false; scene.add(pts); return pts;
})();

// ── the specimen: up close, a file is an atom: a light at the core, chalk orbits, electrons ──
const atom = new THREE.Group(); atom.visible = false; atom.renderOrder = 6; scene.add(atom);
const atomU = { uTime: uniforms.uTime, uCol: { value: new THREE.Color() }, uChalk: { value: new THREE.Color() }, uOn: { value: 0 } };
{
  const core = new THREE.BufferGeometry(); core.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0]), 3));
  atom.add(new THREE.Points(core, new THREE.ShaderMaterial({ uniforms: atomU, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `uniform float uTime, uOn; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = uOn * (0.0042 / -mv.z) * 1440.0 * (1.0 + 0.06 * sin(uTime * 2.2)); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform vec3 uCol; uniform float uOn; void main(){ vec2 d = gl_PointCoord - 0.5; float r = length(d) * 2.0; if (r > 1.0) discard;
      float core = exp(-r * r * 40.0) * 2.4, glow = exp(-r * r * 6.0) * 0.9, shell = (1.0 - smoothstep(0.0, 0.03, abs(r - 0.42))) * 0.6;
      gl_FragColor = vec4((vec3(1.0) * core + uCol * (glow + shell)) * uOn, 1.0); }` })));
  const ringMat = new THREE.ShaderMaterial({ uniforms: atomU, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `attribute float aT; varying float vT; void main(){ vT = aT; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uChalk; uniform float uOn, uTime; varying float vT; void main(){ if (fract(vT * 144.0 - uTime * 0.6) > 0.32) discard;   // orbits as dots
      float a = 0.75 * uOn; gl_FragColor = vec4(uChalk * a, a); }` });
  const S = 256;
  [[0.0021, 0.4, 0.1], [0.0029, -0.9, 0.7], [0.0037, 1.3, -0.5]].forEach(([R, rx, rz], k) => {
    const p = new Float32Array(S * 3), t = new Float32Array(S);
    for (let j = 0; j < S; j++) { const a = j / S * 6.2831853; p.set([Math.cos(a) * R, 0, Math.sin(a) * R], j * 3); t[j] = j / S; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aT', new THREE.BufferAttribute(t, 1));
    const loop = new THREE.LineLoop(g, ringMat); const holder = new THREE.Group(); holder.rotation.set(rx, 0, rz); holder.add(loop);
    const e = new THREE.BufferGeometry(); e.setAttribute('position', new THREE.BufferAttribute(new Float32Array([R, 0, 0]), 3));
    const el = new THREE.Points(e, new THREE.ShaderMaterial({ uniforms: atomU, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `uniform float uOn; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = uOn * 0.00055 / -mv.z * 1440.0; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform vec3 uCol; uniform float uOn; void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard; float a = exp(-r * 4.0) * uOn; gl_FragColor = vec4((uCol + 0.6) * a, a); }` }));
    const spin = new THREE.Group(); spin.add(el); holder.add(spin); holder.userData = { spin, speed: [1.1, -0.8, 0.6][k] };
    atom.add(holder);
  });
}
function atomFrame(t, dt) {
  atomU.uOn.value += ((plateOpen ? 1 : 0) - atomU.uOn.value) * 0.06; atom.visible = atomU.uOn.value > 0.01;
  if (!atom.visible) return;
  if (cardIdx >= 0) atom.position.set(...displayedPos(cardIdx));
  for (const h of atom.children) if (h.userData.spin) h.userData.spin.rotation.y += dt * h.userData.speed;
  atom.rotation.y += dt * 0.15;
}

// ── the other plates, drawn in the same white ink: a vortex galaxy, a screw helix, a whirlpool horizon ──
// each view owns a drawing that burns in when its neurons arrive and burns away when they leave
const inkShared = { uReal: drawU.uReal, uBody: drawU.uBody, uChalk: drawU.uChalk, uGlow: drawU.uGlow, uFire: { value: new THREE.Color() }, uSpin: uniforms.uDiscSpin, uTime: uniforms.uTime, uLensE2: uniforms.uLensE2, uHole: uniforms.uHole, uCamW: { value: camera.position } };
const INK_GLSL = `${NOISE3}
  float hatch(vec2 p, float ang, float gap, float w){ vec2 d = vec2(cos(ang), sin(ang)); float v = abs(fract(dot(p, d) / gap) - 0.5) * gap; return 1.0 - smoothstep(w * 0.5, w * 0.5 + 0.9, v); }
  float lineAt(float g, float fw, float w){ float d = abs(fract(g + 0.5) - 0.5); return 1.0 - smoothstep(fw * w * 0.5, fw * (w * 0.5 + 1.0), d); }
  float wr(float d){ return d - 6.2831853 * floor(d / 6.2831853 + 0.5); }
  float burn(float dis, float uDis){ return (1.0 - smoothstep(0.0, 0.07, dis - (uDis * 1.1 - 0.05))) * step(0.001, uDis); }`;
// solids: tubes, spheres, rungs. Shaded like the cortex: pen outline, hatching on the shadow side, bands and form lines
const solidVert = `varying vec3 vN, vV, vW; varying vec2 vUv;
  void main(){ vec4 lp = vec4(position, 1.0); vec3 nn = normal;
  #ifdef USE_INSTANCING
    lp = instanceMatrix * lp; nn = mat3(instanceMatrix) * nn;
  #endif
    vec4 mv = viewMatrix * modelMatrix * lp; vW = lp.xyz; vN = normalize(normalMatrix * nn); vV = normalize(-mv.xyz); vUv = uv; gl_Position = projectionMatrix * mv; }`;
function inkSolid(dis, o = {}) {
  const u = { ...inkShared, uDis: dis, uBand: { value: o.band || 0 }, uRings: { value: o.rings || 0 }, uFill: { value: o.fill ?? 1 },
    uHatch: { value: o.hatch ?? 1 }, uLit: { value: o.lit || 0 }, uInk: { value: o.ink ?? 1 }, uGrid: { value: new THREE.Vector2(...(o.grid || [0, 0])) } };
  const m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: solidVert, defines: { ...(o.inkOnly ? { INKONLY: 1 } : {}), ...(o.grid ? { GRID: 1 } : {}), ...(o.jet ? { JET: 1 } : {}) }, side: o.side || THREE.FrontSide,
    transparent: !!o.inkOnly, depthWrite: !o.inkOnly, blending: o.inkOnly ? THREE.AdditiveBlending : THREE.NormalBlending,
    fragmentShader: `uniform vec3 uBody, uChalk, uGlow, uFire; uniform float uDis, uBand, uRings, uFill, uHatch, uLit, uInk, uTime, uReal; uniform vec2 uGrid; varying vec3 vN, vV, vW; varying vec2 vUv; ${INK_GLSL}
      void main(){
        float dis = dn(vW); if (dis < uDis * 1.1 - 0.05) discard;
        vec3 n = normalize(vN); if (!gl_FrontFacing) n = -n; float facing = abs(dot(n, normalize(vV)));
        float diff = max(dot(n, normalize(vec3(-0.5, 0.75, 0.45))), 0.0);
        float sw = fwidth(facing); float sil = (1.0 - smoothstep(sw * 0.6, sw * 2.2, facing)) * 0.95 + (1.0 - smoothstep(0.0, 0.14, facing)) * 0.14;
        float dark = 1.0 - clamp(diff * 0.9 + facing * 0.2, 0.0, 1.0);
        vec2 p = gl_FragCoord.xy;
        float h = hatch(p, 2.3, 4.5, 0.7) * smoothstep(0.5, 0.78, dark) * step(0.3, vn(vW * 110.0 + 3.0));
        h = max(h, hatch(p, 0.8, 5.0, 0.6) * smoothstep(0.8, 0.96, dark) * step(0.35, vn(vW * 130.0 + 9.0)));
        float band = 0.0, form = 0.0;
        if (uBand > 0.0) { float g = vUv.x * uBand, fg = fwidth(g); band = lineAt(g, fg, 0.6) * (0.35 + 0.35 * step(0.4, vn(vW * 40.0))) * (1.0 - smoothstep(0.12, 0.35, fg)); }
        if (uRings > 0.0) { float g = vUv.y * uRings, fg = fwidth(g); form = (1.0 - smoothstep(0.15, 0.4, fg)) * lineAt(g, fg, 0.6) * smoothstep(0.3, 0.7, dark) * 0.45 * step(0.35, vn(vW * 70.0 + 5.0)); }
        float ink = clamp(sil * 0.9 + h * 0.32 * uHatch + band * 0.55 + form, 0.0, 0.92) * uInk;
      #ifdef GRID
        { vec2 g = vUv * uGrid; vec2 fg = fwidth(g);
          float gl = max(lineAt(g.x, fg.x, 0.45) * (1.0 - smoothstep(0.2, 0.5, fg.x)), lineAt(g.y, fg.y, 0.45) * (1.0 - smoothstep(0.2, 0.5, fg.y)));
          gl *= 0.55 + 0.45 * step(0.3, vn(vW * 24.0));
          ink = (gl * 0.42 + h * 0.2 * uHatch + sil * 0.35) * uInk * (1.0 - smoothstep(0.72, 1.0, vUv.y)) * smoothstep(0.0, 0.06, vUv.y); }
      #endif
      #ifdef JET
        { float g = vUv.x * 18.0, id = floor(mod(g, 18.0));
          float dash = smoothstep(0.45, 0.62, vn(vec3(id * 2.3, vUv.y * 16.0 - uTime * 2.2, 0.0)));
          float ln = lineAt(g, fwidth(g), 0.5) * dash;
          float base = 1.0 - smoothstep(0.0, 0.5, vUv.y), tip = 1.0 - smoothstep(0.55, 1.0, vUv.y);
          ink = (ln * 0.5 + sil * 0.25) * tip * uInk; ink += base * base * 0.15 * ln * uInk; }
      #endif
        float e = burn(dis, uDis);
        float lum = 0.0;
        if (uReal > 0.5) {                                                   // Halftone: a real lit body, no pen
          vec3 L = normalize(vec3(-0.5, 0.75, 0.45)), H = normalize(L + normalize(vV));
          float wrap = clamp((dot(n, L) + 0.2) / 1.2, 0.0, 1.0), spec = pow(max(dot(n, H), 0.0), 40.0) * 0.35;
          lum = (0.05 + 0.8 * wrap) * (0.92 + 0.16 * vn(vW * 160.0)) + spec + pow(1.0 - facing, 3.0) * 0.18;
          ink = pow(facing, 1.6) * 0.16 * uInk; }                             // a glowing bulge: brightest where it is thickest
      #ifdef INKONLY
        vec3 c = uChalk * ink * 0.85 + uGlow * e * 2.5 * clamp(ink * 3.0, 0.0, 1.0) + uFire * uLit;
        gl_FragColor = vec4(c, 1.0);
      #else
        vec3 c = mix(uBody * uFill, uChalk, uReal > 0.5 ? clamp(lum, 0.0, 1.0) * uFill : ink) + uGlow * e * 2.5 + uFire * uLit;
        gl_FragColor = vec4(c, 1.0);
      #endif
      }` });
  return m;
}
// flat discs: a SPIRAL (galaxy arms as flowing pen strokes, hatched dust lanes) or a WHIRL (concentric strokes turning at Kepler speed).
// Both carry measured construction circles, ticks and spokes, the way the notebooks measure a vortex.
const discVert = `uniform float uLensE2, uMode; uniform vec3 uHole; varying vec2 vP; varying vec3 vW, vWP, vVel; varying float vBehind; vec3 lensV(vec3 P, float E2, vec3 H, float mode){            // gravitational lensing, thin-lens, in view space
    float behind = H.z - P.z, k = E2 * smoothstep(0.0, 0.8, behind);
    if (k <= 0.0 || H.z > -0.05 || P.z > -0.01) return P;
    vec2 d = P.xy * (H.z / P.z) - H.xy; float th = max(length(d), 1e-4);
    float t2 = mode > 0.0 ? 0.5 * (th + sqrt(th * th + 4.0 * k)) : 0.5 * (th - sqrt(th * th + 4.0 * k));
    return vec3((H.xy + d * (t2 / th)) * (P.z / H.z), P.z); }
  void main(){ vP = vec2(position.x, -position.y); vW = position; vec4 wp = modelMatrix * vec4(position, 1.0); vWP = wp.xyz;
    float t0 = atan(vP.y, vP.x); vVel = normalize(mat3(modelMatrix) * vec3(sin(t0), cos(t0), 0.0));
    vec4 mv = viewMatrix * wp; vBehind = uHole.z - mv.z;
    if (uLensE2 > 0.0) mv.xyz = lensV(mv.xyz, uLensE2, uHole, uMode);
    gl_Position = projectionMatrix * mv; }`;
function inkDisc(dis, o = {}) {
  const u = { ...inkShared, uDis: dis, uInner: { value: o.inner || 0.1 }, uOuter: { value: o.outer || 3 }, uArms: { value: o.arms || 0 }, uWind: { value: o.wind || 0 },
    uStream: { value: o.stream || 35 }, uLane: { value: o.lane ?? 0.35 }, uCircles: { value: o.circles ?? 1 }, uHot: { value: o.hot || 0 }, uBands: { value: o.bands || 48 },
    uInk: { value: o.ink ?? 1 }, uMode: { value: o.secondary ? -1 : 1 } };
  return new THREE.ShaderMaterial({ uniforms: u, vertexShader: discVert, defines: { [o.mode || 'SPIRAL']: 1 },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    fragmentShader: `uniform vec3 uChalk, uGlow, uFire; uniform vec3 uCamW; uniform float uReal, uDis, uInner, uOuter, uArms, uWind, uStream, uLane, uCircles, uHot, uBands, uInk, uSpin, uMode; varying vec2 vP; varying vec3 vW, vWP, vVel; varying float vBehind; ${INK_GLSL}
      void main(){
        float dis = dn(vW); if (dis < uDis * 1.1 - 0.05) discard;
        if (uMode < 0.0 && vBehind < 0.4) discard;                          // the second image is only the far side, seen under the hole
        float r = length(vP), th = atan(vP.y, vP.x);
        float fr = fwidth(r);
        float fade = smoothstep(uInner, uInner + 0.06 + fr * 2.0, r) * (1.0 - smoothstep(uOuter * 0.72, uOuter, r));
        vec2 p = gl_FragCoord.xy;
        float ink = 0.0, hot = 0.0;
      #ifdef SPIRAL
        float f = th - uWind * r;
        float fwf = abs(wr(dFdx(f))) + abs(wr(dFdy(f)));
        float a = 0.5 + 0.5 * cos(uArms * f), arm = pow(a, 2.2);
        float g = f * uStream / 6.2831853, gid = floor(mod(g, uStream));
        float dash = smoothstep(0.42, 0.5, vn(vec3(gid * 1.7, r * 4.0, 0.5)));
        float flow = lineAt(g, fwf * uStream / 6.2831853, 0.35) * dash * smoothstep(0.2, 0.7, arm);
        float rim = (1.0 - smoothstep(fwidth(a) * 0.15, fwidth(a) * 1.1, abs(a - 0.3))) * (0.55 + 0.45 * step(0.3, vn(vec3(cos(f) * 4.0, sin(f) * 4.0, r * 5.0))));
        float lane = smoothstep(0.62, 0.92, 0.5 + 0.5 * cos(uArms * (f - uLane))) * smoothstep(0.25, 0.7, r) * (1.0 - smoothstep(2.0, 2.9, r));
        float lh = hatch(p, 0.9, 4.0, 0.3) * lane * step(0.4, vn(vW * 55.0 + 4.0));
        float knot = smoothstep(0.62, 0.8, vn(vW * 7.0 + 2.0)) * arm * smoothstep(1.3, 2.4, r);   // star clouds strung along the outer arms
        float dens = 0.985 - 0.03 * knot - 0.02 * exp(-r * 1.6);
        float stip = step(dens, hh(floor(vec3(vW.xy * 120.0, 1.0)))) * (arm * 0.7 + 0.3);   // stipple of stars, thickest in the knots and the core
        float core = exp(-r * r * 2.2);                                        // the bulge drawn as a field of fine dots that brightens inward
        float cst = step(0.9 - 0.35 * core, hh(floor(vec3(vW.xy * 160.0, 3.0)))) * core;
        ink = (flow * 0.26 + rim * 0.3 + lh * 0.22 + stip * 0.32 + knot * 0.05 + cst * 0.22) * fade * (1.0 - smoothstep(1.2, 3.0, r) * 0.5);
        hot = uHot * exp(-r * r * 9.0) * smoothstep(0.0, 0.08, r + 0.04);
        if (uReal > 0.5) {                                                   // Halftone: the galaxy as light, not strokes
          float disk = exp(-r / 0.95), mott = 0.75 + 0.5 * vn(vec3(cos(f) * 3.0, sin(f) * 3.0, r * 6.0)) * vn(vW * 18.0);
          float laneR = smoothstep(0.55, 0.95, 0.5 + 0.5 * cos(uArms * (f - uLane))) * smoothstep(0.3, 0.8, r) * (1.0 - smoothstep(2.2, 3.0, r));
          float st = step(0.992, hh(floor(vec3(vW.xy * 140.0, 7.0)))) * (0.3 + arm) * smoothstep(0.4, 1.0, r);
          float hii = step(0.9965, hh(floor(vec3(vW.xy * 90.0, 5.0)))) * smoothstep(0.55, 0.9, arm) * smoothstep(1.0, 1.6, r);   // pink nebulae strung on the arms
          ink = (disk * (0.32 + 0.9 * arm) * mott * (1.0 - laneR * 0.75) + exp(-r * r * 5.0) * 0.55 + st * 0.35 + knot * 0.12) * fade * 0.22;
          hot = uHot * exp(-r * r * 9.0) * 0.25 + hii * 0.9 * fade; }
      #endif
      #ifdef WHIRL
        float u = pow(clamp((r - uInner) / (uOuter - uInner), 0.0, 1.0), 0.62) * uBands;
        float b = floor(u), rb = uInner + pow((b + 0.5) / uBands, 1.0 / 0.62) * (uOuter - uInner);
        float ph = th + uSpin * 0.32 / pow(max(rb, 0.35), 1.5);                // each band turns at the speed of the files beside it
        float R = 1.2 + rb * 1.6;
        vec3 q = vec3(cos(ph) * R, sin(ph) * R, b * 1.37);
        float c = 0.5 + 0.72 * (vn(q * 0.9) - 0.5);                             // the strand wanders inside its band: no ruled circles
        float dd = abs(fract(u) - c), fu = fwidth(u);
        float ln = 1.0 - smoothstep(fu * 0.3, fu * 1.3 + 0.015, dd);
        float gas = exp(-dd * dd * 30.0) * 0.22;                                // soft gas around every strand
        float bright = 0.25 + 0.75 * smoothstep(0.25, 0.85, vn(q * 1.7 + 4.0)); // clumps and thin stretches along the flow
        float dop = dot(normalize(vVel), normalize(uCamW - vWP)), beam = pow((1.0 + 0.6 * dop) / 1.6, 3.0) * 1.5 + 0.12;   // the side coming toward you is brighter
        float near = 1.0 - smoothstep(uInner, uInner + (uOuter - uInner) * 0.55, r);
        ink = (ln * 0.55 + gas) * bright * (0.28 + 0.6 * near) * beam * fade;
        hot = uHot * near * near * fade * beam * (0.45 + 0.55 * bright);
        if (uMode < 0.0) { ink *= 0.55; hot *= 0.55; }
        float cd = length(uCamW - vWP), clear = smoothstep(0.04, 0.9, cd);      // up close the disc thins out around you, so the file and the far view stay clear
        if (uReal > 0.5) {                                                   // Halftone: hot gas, brightest at the inner edge, sheared into streaks
          float prof = pow(uInner / max(r, uInner), 2.3) * smoothstep(uInner, uInner + 0.05, r);
          vec3 qs = vec3(cos(ph) * 3.0, sin(ph) * 3.0, r * 14.0);
          float streak = 0.45 + 0.75 * vn(qs) * (0.6 + 0.4 * vn(qs * 2.3 + 9.0));
          ink = prof * streak * streak * beam * fade * 0.4;
          hot = uHot * prof * prof * beam * streak * fade * 1.4;
          if (uMode < 0.0) { ink *= 0.55; hot *= 0.55; } }
        ink *= mix(0.15, 1.0, clear); hot *= clear * clear;
      #endif
        if (uCircles > 0.5 && uReal < 0.5) {
          float c = 0.0;
          for (int k = 1; k <= 4; k++) { float Rk = uOuter * float(k) / 4.0;
            c += (1.0 - smoothstep(fr * 0.1, fr * 1.1, abs(r - Rk))) * step(0.5, fract(th * float(k * 18) / 6.2831853)) * 0.16; }
          float gt = th * 72.0 / 6.2831853, ft = (abs(wr(dFdx(th))) + abs(wr(dFdy(th)))) * 72.0 / 6.2831853;
          float tick = lineAt(gt, ft, 0.4) * step(uOuter * 0.97, r) * step(r, uOuter);
          tick = max(tick, lineAt(gt / 6.0, ft / 6.0, 0.4) * step(uOuter * 0.93, r) * step(r, uOuter));
          float gs = th * 8.0 / 6.2831853, fs = ft / 9.0;
          float spoke = lineAt(gs, fs, 0.35) * step(0.5, fract(r * 9.0)) * smoothstep(uInner, uInner + 0.3, r) * step(r, uOuter) * 0.16;
          ink += c + tick * 0.22 + spoke * 0.5;
        }
        ink *= uInk;
        float e = burn(dis, uDis) * clamp(ink * 3.0 + hot, 0.0, 1.0);
        gl_FragColor = vec4(uChalk * min(ink, 0.85) + uFire * hot + uGlow * e * 2.5, 1.0); }` });
}
function inkLineMat(dis, alpha) {
  return new THREE.ShaderMaterial({ uniforms: { ...inkShared, uDis: dis, uA: { value: alpha } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vW; void main(){ vW = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uChalk; uniform float uDis, uA, uReal; varying vec3 vW; ${NOISE3}
      void main(){ if (dn(vW) < uDis * 1.1 - 0.05 || uReal > 0.5) discard; gl_FragColor = vec4(uChalk * uA, 1.0); }` });
}
function circlePts(R, n, map) { const out = []; for (let j = 0; j < n; j++) { const a0 = j / n * 6.2831853, a1 = (j + 0.5) / n * 6.2831853; out.push(...map(Math.cos(a0) * R, Math.sin(a0) * R), ...map(Math.cos(a1) * R, Math.sin(a1) * R)); } return out; }
const plates = {};
function plate(v) { const g = new THREE.Group(); g.visible = false; scene.add(g); plates[v] = { group: g, dis: { value: 1 } }; return plates[v]; }
// ANDROMEDA (M31), seen as we see it, tipped 77° to us: two tight arms in flowing strokes, hatched dust rings, a dotted bulge
// drawn as nested isophotes, a warm heart, and its two companions: M32, small and round by the bulge, and M110, a long oval below.
{
  const P = plate('andromeda');
  const disc = new THREE.Mesh(new THREE.RingGeometry(0.02, 3.05, 256, 128), inkDisc(P.dis, { mode: 'SPIRAL', inner: 0.04, outer: 3.05, arms: M31.ARMS, wind: M31.WIND, stream: 34, lane: 0.42, hot: 0.22 }));
  disc.rotation.x = -Math.PI / 2; P.group.add(disc);
  for (const [k, sc] of [[0.4, 0.34], [0.5, 0.58], [0.62, 0.86]]) {    // the bulge as a notebook would draw it: three hatched shells
    const b = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), inkSolid(P.dis, { inkOnly: true, rings: 7, hatch: 0.8, ink: k * 0.6 }));
    b.scale.set(sc, sc * 0.55, sc); P.group.add(b);
  }
  const companion = (at, sc, shells) => shells.forEach((f, j) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 48), inkSolid(P.dis, { inkOnly: true, rings: 5, hatch: 0.9, ink: 0.26 - j * 0.06 }));
    m.position.set(...at); m.scale.set(sc[0] * f, sc[1] * f, sc[2] * f); P.group.add(m);
  });
  companion([-0.75, 0.38, -0.85], [0.17, 0.15, 0.16], [0.45, 0.75, 1]);  // M32
  companion([0.55, -1.05, 2.3], [0.42, 0.17, 0.22], [0.4, 0.7, 1]);       // M110
  const dots = []; const rr = rng(31);                                    // their stars, stippled
  for (const [c, sc, n] of [[[-0.75, 0.38, -0.85], [0.17, 0.15, 0.16], 700], [[0.55, -1.05, 2.3], [0.42, 0.17, 0.22], 1400]])
    for (let k = 0; k < n; k++) { const g = Math.pow(rr(), 1.8), a = rr() * 6.2831853, b = Math.acos(rr() * 2 - 1);
      dots.push(c[0] + Math.sin(b) * Math.cos(a) * sc[0] * g, c[1] + Math.cos(b) * sc[1] * g, c[2] + Math.sin(b) * Math.sin(a) * sc[2] * g); }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.Float32BufferAttribute(dots, 3));
  P.group.add(new THREE.Points(dg, new THREE.ShaderMaterial({ uniforms: { ...inkShared, uDis: P.dis }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: `varying vec3 vW; void main(){ vW = position; gl_PointSize = 1.6; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 uChalk; uniform float uDis; varying vec3 vW; ${NOISE3}
      void main(){ if (dn(vW) < uDis * 1.1 - 0.05) discard; gl_FragColor = vec4(uChalk * 0.16, 1.0); }` })));
}
// GENOME: the molecule as it really looks: two backbones built of clustered atoms, base pairs as stacks of beads between them,
// a major and a minor groove, the true pitch (a turn is ~1.7 diameters long), laid on a diagonal and receding.
const HELIX = { TURNS: 4, H: 8.4, RAD: 0.6, TR: 0.06, PHI: 2.4 };
const HELIX_TILT = new THREE.Euler(0.25, 0.55, 0.42);
{
  const P = plate('genome'), { TURNS, H, RAD, TR, PHI } = HELIX, W = TURNS * 6.2831853, r = rng(23);
  P.group.rotation.copy(HELIX_TILT);
  const at = (t, ph, o = new THREE.Vector3()) => { const a = t * W + ph; return o.set((t - 0.5) * H, Math.cos(a) * RAD, Math.sin(a) * RAD); };
  const beads = [];                                                       // [x, y, z, radius]
  const L = Math.hypot(H, RAD * W), step = 0.04, c = new THREE.Vector3(), A = new THREE.Vector3(), B = new THREE.Vector3();
  for (const ph of [0, PHI]) for (let k = 0, n = Math.floor(L / step); k <= n; k++) {          // backbones: sugar-phosphate atoms clustered along the strand
    at(k / n, ph, c);
    for (let j = 0; j < 3; j++) {
      let x, y, z; do { x = r() * 2 - 1; y = r() * 2 - 1; z = r() * 2 - 1; } while (x * x + y * y + z * z > 1);
      beads.push([c.x + x * TR * 0.85, c.y + y * TR * 0.85, c.z + z * TR * 0.85, 0.026 + r() * 0.02]);
    }
  }
  const NB = Math.round(TURNS * 10.5);
  for (let k = 0; k < NB; k++) {                                         // base pairs: two stacks of small beads meeting in the middle
    const t = (k + 0.5) / NB; at(t, 0, A); at(t, PHI, B);
    const d = B.clone().sub(A), len = d.length(); d.normalize();
    const from = TR * 1.1, to = len - TR * 1.1, gap = 0.035, n = Math.floor((to - from) / 0.036);
    for (let j = 0; j <= n; j++) { const s = from + (to - from) * j / n; if (Math.abs(s - len / 2) < gap / 2) continue;
      c.copy(A).addScaledVector(d, s); beads.push([c.x, c.y, c.z, 0.017 + r() * 0.004]); }
  }
  const mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), inkSolid(P.dis, { hatch: 1.1 }), beads.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3();
  beads.forEach(([x, y, z, rad], i) => { m4.compose(c.set(x, y, z), q, sc.setScalar(rad)); mesh.setMatrixAt(i, m4); });
  mesh.instanceMatrix.needsUpdate = true; P.group.add(mesh);
  const ax = []; for (let x = -H / 2 - 0.5; x < H / 2 + 0.5; x += 0.12) ax.push(x, 0, 0, x + 0.06, 0, 0);   // the dashed axis, nothing more
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(ax, 3));
  P.group.add(new THREE.LineSegments(lg, inkLineMat(P.dis, 0.18)));
}
// SINGVLARITAS: a drawn horizon (black body, pen outline) in a whirlpool disc whose strands turn with the files.
// Real lensing bends the far side of the disc, files included, up over the horizon, with a faint second image beneath it.
const lensGroup = new THREE.Group();
{
  const P = plate('singularity'); P.group.quaternion.copy(SING_Q);
  P.group.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 96, 64), inkSolid(P.dis, { fill: 0.0, hatch: 0.12, rings: 0 })));
  const geo = new THREE.RingGeometry(0.6, 3.4, 512, 220);
  for (const secondary of [false, true]) {
    const disc = new THREE.Mesh(geo, inkDisc(P.dis, { mode: 'WHIRL', inner: 0.6, outer: 3.4, bands: 70, hot: 0.65, circles: 0, secondary }));
    disc.rotation.x = -Math.PI / 2; disc.frustumCulled = false; P.group.add(disc);
  }
  const pring = new THREE.Mesh(new THREE.TorusGeometry(0.53, 0.004, 8, 256), inkSolid(P.dis, { fill: 1, lit: 0.9, hatch: 0 }));
  lensGroup.add(pring); P.group.add(lensGroup);
}
function platesFrame() {
  for (const v in plates) {
    const P = plates[v], want = view === v && (!morph || uniforms.uMix.value > 0.75) ? 0 : 1;
    P.dis.value += (want - P.dis.value) * (want ? 0.035 : 0.025);
    P.group.visible = P.dis.value < 0.98;
  }
  if (plates.singularity.group.visible) lensGroup.quaternion.copy(SING_QI).multiply(camera.quaternion);
  const lensTo = view === 'singularity' && (!morph || uniforms.uMix.value > 0.6) ? 0.3 : 0;      // lensing stays on through the dive and while a file is open
  uniforms.uLensE2.value += (lensTo - uniforms.uLensE2.value) * 0.04; if (uniforms.uLensE2.value < 0.002) uniforms.uLensE2.value = 0;
  uniforms.uHole.value.set(0, 0, 0).applyMatrix4(camera.matrixWorldInverse);
}

// ── views & morphing ─────────────────────────────────────────────────────────
function setView(v) {
  if (!layouts[v] || morph) return;
  const from = currentDisplayed();
  uniforms.uSpin.value = 0;
  rebase = null; attrs.position.clearUpdateRanges(); attrs.aTarget.clearUpdateRanges();
  attrs.position.array.set(from); attrs.aTarget.array.set(layouts[v].subarray(0, attrs.aTarget.array.length));
  attrs.position.needsUpdate = attrs.aTarget.needsUpdate = true;
  uniforms.uMix.value = 0; morph = { t0: performance.now(), v };
  view = v; document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  axons.visible = false; setHover(-1);
  if (!fly && !plateOpen && idleSince !== Infinity) idleSince = performance.now() - 25000;   // let the camera find the new plate's angle
}
const spinV = new THREE.Vector3();
function spinTilted(x, y, z, ang) {                                      // the shader's spin, about the tilted axis
  spinV.set(x, y, z).applyQuaternion(SING_QI);
  const r = Math.max(Math.hypot(spinV.x, spinV.z), 0.35), q = ang / Math.pow(r, 1.5), c = Math.cos(q), s = Math.sin(q);
  spinV.set(c * spinV.x + s * spinV.z, spinV.y, -s * spinV.x + c * spinV.z).applyQuaternion(SING_Q);
  return [spinV.x, spinV.y, spinV.z];
}
let rebase = null;
function rebaseFrame() {          // float32 loses the angle as the spin grows; every ~30 s fold it into a second copy of the positions, a slice per frame, then swap
  if (rebase && (morph || view !== 'singularity')) rebase = null;
  if (!rebase) { if (view === 'singularity' && !morph && uniforms.uSpin.value > 30) rebase = { s0: uniforms.uSpin.value, i: 0 }; else return; }
  const src = attrs.aTarget.array, dst = attrs.position.array, n = src.length / 3, end = Math.min(n, rebase.i + 40000), ang = rebase.s0 * 0.32;
  for (let i = rebase.i; i < end; i++) { const [x, y, z] = spinTilted(src[i * 3], src[i * 3 + 1], src[i * 3 + 2], ang); dst[i * 3] = x; dst[i * 3 + 1] = y; dst[i * 3 + 2] = z; }
  attrs.position.addUpdateRange(rebase.i * 3, (end - rebase.i) * 3); attrs.position.needsUpdate = true;
  rebase.i = end;
  if (end >= n) {
    const a = attrs.aTarget, b = attrs.position;
    attrs.aTarget = b; attrs.position = a; geom.setAttribute('aTarget', b); geom.setAttribute('position', a);
    uniforms.uSpin.value -= rebase.s0; rebase = null;
  }
}
function currentDisplayed() {
  const src = attrs.aTarget.array, out = new Float32Array(src.length);
  const ang = uniforms.uSpin.value * 0.32;
  for (let i = 0; i < src.length; i += 3) {
    const [x, y, z] = ang ? spinTilted(src[i], src[i + 1], src[i + 2], ang) : [src[i], src[i + 1], src[i + 2]];
    out[i] = x; out[i + 1] = y; out[i + 2] = z;
  }
  return out;
}

// ── axons: structure lines source → top folders → subfolders ─────────────────
const axonMat = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.035, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
let axons = new THREE.LineSegments(new THREE.BufferGeometry(), axonMat); scene.add(axons);
let hubs = [];   // {label, count, pos:[x,y,z], src, depth}
const ORIGIN = [0, -0.1, -0.1];
function buildAxons(layout) {
  hubs = []; const segs = [];
  sources.forEach((s, si) => {
    const nuc = centroid(s.start, s.count, layout);
    hubs.push({ label: s.label, count: s.count, pos: nuc, src: si, depth: 0 });
    const groups = new Map();
    for (const [dir, d] of s.dirs) {
      const parts = dir ? dir.split('/') : [];
      for (let depth = 1; depth <= 2 && depth <= parts.length; depth++) {
        const key = parts.slice(0, depth).join('/');
        const g = groups.get(key) || { n: 0, x: 0, y: 0, z: 0, mr: 0, depth, files: 0 };
        const step = Math.max(1, Math.floor(d.count / 40));
        for (let i = d.first; i < d.first + d.count; i += step) { const x = layout[i * 3], y = layout[i * 3 + 1], z = layout[i * 3 + 2]; g.x += x; g.y += y; g.z += z; g.mr += Math.hypot(x - ORIGIN[0], y - ORIGIN[1], z - ORIGIN[2]); g.n++; }
        g.files += d.count; groups.set(key, g);
      }
    }
    for (const [key, g] of groups) {
      if (g.files < (g.depth === 1 ? 8 : 60)) continue;
      const c = [g.x / g.n, g.y / g.n, g.z / g.n];
      let p = c;
      if (view === 'cortex') { const dv = [c[0] - ORIGIN[0], c[1] - ORIGIN[1], c[2] - ORIGIN[2]], dl = Math.hypot(...dv) || 1, lift = (g.mr / g.n) * (g.depth === 1 ? 1.03 : 0.99); p = [ORIGIN[0] + dv[0] / dl * lift, ORIGIN[1] + dv[1] / dl * lift, ORIGIN[2] + dv[2] / dl * lift]; }
      g.px = p;
      const parentKey = key.includes('/') ? key.slice(0, key.lastIndexOf('/')) : null;
      const pg = parentKey && groups.get(parentKey);
      segs.push(...(pg && pg.px ? pg.px : nuc), ...p);
      if (g.depth === 1) hubs.push({ label: key, count: g.files, pos: p, src: si, depth: 1 });
    }
  });
  axons.geometry.dispose();
  axons.geometry = new THREE.BufferGeometry(); axons.geometry.setAttribute('position', new THREE.Float32BufferAttribute(segs, 3));
  buildLabels();
}

// ── labels with leader lines ─────────────────────────────────────────────────
let labelEls = [];
function buildLabels() {
  $('#labels').innerHTML = ''; labelEls = [];
  const pick = [];
  sources.forEach((s, si) => {
    pick.push(hubs.find(h => h.src === si && h.depth === 0));
    hubs.filter(h => h.src === si && h.depth === 1).sort((a, b) => b.count - a.count).slice(0, 3).forEach(h => pick.push(h));
  });
  for (const h of pick.filter(Boolean)) {
    const el = document.createElement('div'); el.className = 'lab' + (h.depth === 0 ? ' core' : '');
    el.innerHTML = `${escapeHtml(h.label.replace(/^\./, '·'))}<small>${h.count.toLocaleString()} ${h.depth === 0 ? 'FILES' : 'files'}</small>`;
    $('#labels').appendChild(el); labelEls.push({ el, h });
  }
}
const v3 = new THREE.Vector3();
// every piece of on-screen text the labels must stay off (refreshed a few times a second, not every frame)
let obsCache = [], obsAt = 0;
function obstacles() {
  const now = performance.now();
  if (now - obsAt < 300) return obsCache;
  obsAt = now; obsCache = [];
  for (const sel of ['#hud-left', '#hud-top', '#feed', '#hud-bottom', '#results', '#plate', '#browser', '#tip']) {
    for (const el of document.querySelectorAll(sel)) {
      if (el.hidden || el.offsetParent === null && getComputedStyle(el).position !== 'fixed') continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) obsCache.push({ l: r.left - 10, r: r.right + 10, t: r.top - 6, b: r.bottom + 6 });
    }
  }
  return obsCache;
}
const BOX = [[-1.2, -1.75, -1.5], [1.2, 1.1, 1.5]];
function drawLabels() {
  const svg = []; const W = innerWidth, H = innerHeight, show = !morph && view !== 'singularity' && uniforms.uSplit.value < 0.05 && !fly && !plateOpen && !plateBack;
  if (!show) { for (const { el } of labelEls) el.style.display = 'none'; $('#leaders').innerHTML = ''; return; }
  let minX = Infinity, maxX = -Infinity;
  for (let k = 0; k < 8; k++) { v3.set(BOX[k & 1][0], BOX[(k >> 1) & 1][1], BOX[(k >> 2) & 1][2]).project(camera); const x = (v3.x * 0.5 + 0.5) * W; minX = Math.min(minX, x); maxX = Math.max(maxX, x); }
  const midX = (minX + maxX) / 2, cols = { l: [], r: [] };
  for (const L of labelEls) {
    v3.set(...L.h.pos).project(camera);
    if (v3.z > 1) { L.el.style.display = 'none'; continue; }
    L.x = (v3.x * 0.5 + 0.5) * W; L.y = (-v3.y * 0.5 + 0.5) * H;
    (L.x < midX ? cols.l : cols.r).push(L);
  }
  const obs = obstacles();
  const placed = [];                          // label rects already set this frame (both sides)
  const hits = (r) => obs.concat(placed).find(o => r.l < o.r && r.r > o.l && r.t < o.b && r.b > o.t);
  for (const [side, list] of [['l', cols.l], ['r', cols.r]]) {
    list.sort((a, b) => a.y - b.y);
    let last = -Infinity;
    for (const L of list) {
      if (!L.w) { L.el.style.display = ''; L.w = L.el.offsetWidth + 16; L.hh = L.el.offsetHeight + 6; }
      let ly = Math.max(L.y, last + 40);
      let lx = side === 'l' ? Math.max(380, minX - 60) : Math.min(W - 360, maxX + 60);
      // nothing may sit on other text: slide sideways off whatever is in the way, or drop below it
      const rect = () => side === 'l' ? { l: lx - 8 - L.w, r: lx, t: ly - L.hh / 2, b: ly + L.hh / 2 }
                                       : { l: lx, r: lx + 8 + L.w, t: ly - L.hh / 2, b: ly + L.hh / 2 };
      for (let tries = 0, o; tries < 12 && (o = hits(rect())); tries++) {
        const nx = side === 'l' ? o.r + 8 + L.w + 8 : o.l - 8 - L.w - 8;
        const keeps = side === 'l' ? nx < L.x - 12 : nx > L.x + 12;       // still on its own side of the node
        if (keeps) lx = nx; else ly = o.b + L.hh / 2 + 4;
      }
      const r = rect();
      if (r.b > H - 4 || hits(r)) { L.el.style.display = 'none'; continue; }   // no clean place: better unseen than overlapping
      placed.push(r); last = ly;
      L.el.style.display = ''; L.el.style.left = (side === 'l' ? lx - 8 : lx + 8) + 'px'; L.el.style.top = ly + 'px'; L.el.classList.toggle('left', side === 'l');
      svg.push(`<line x1="${L.x}" y1="${L.y}" x2="${lx}" y2="${ly}"/><circle cx="${L.x}" cy="${L.y}" r="2.2"/>`);
    }
  }
  $('#leaders').innerHTML = svg.join('');
}

// ── firing: comets along arcs ────────────────────────────────────────────────
const POOL = 320, SEG = 64;
const pulseGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(POOL * SEG * 3), pT = new Float32Array(POOL * SEG), pStart = new Float32Array(POOL * SEG).fill(-99), pCol = new Float32Array(POOL * SEG * 3);
pulseGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3)); pulseGeo.setAttribute('aT', new THREE.BufferAttribute(pT, 1));
pulseGeo.setAttribute('aStart', new THREE.BufferAttribute(pStart, 1)); pulseGeo.setAttribute('aColor', new THREE.BufferAttribute(pCol, 3));
const pulseMat = new THREE.ShaderMaterial({     // a red-chalk stroke with an ink head
  uniforms: { uTime: uniforms.uTime, uScale: uniforms.uScale, uGlow: { value: new THREE.Color() } }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  vertexShader: `attribute float aT; attribute float aStart; attribute vec3 aColor; uniform float uTime, uScale; varying float vG; varying float vH; varying vec3 vC;
    void main(){ float pr = (uTime - aStart) / 0.9; float b = pr - aT;
      float head = exp(-b * b * 900.0); float trail = step(0.0, b) * exp(-b * 5.0);
      float life = step(0.0, pr) * (1.0 - smoothstep(1.0, 1.55, pr));
      vG = (head * 0.7 + trail * 0.22) * life * smoothstep(0.0, 0.2, aT); vH = head; vC = aColor;
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_PointSize = vG < 0.01 ? 0.0 : clamp(uScale * (0.8 + 1.6 * head + 0.5 * trail) / -mv.z * 1.3, 1.5, 6.0); gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform vec3 uGlow; varying float vG; varying float vH; varying vec3 vC; void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard;
      float a = (1.0 - smoothstep(0.4, 1.0, r)) * vG; gl_FragColor = vec4(uGlow * a, a); }`,   // dots in the accent, no white flare
});
const pulses = new THREE.Points(pulseGeo, pulseMat); pulses.frustumCulled = false; pulses.renderOrder = 4; scene.add(pulses);
let slot = 0, pulsesThisSec = 0, secMark = 0, pulseDirty = false;
const tmpC = new THREE.Color();
function shot(from, to, color) {
  const now = uniforms.uTime.value;
  if (now - secMark > 1) { secMark = now; pulsesThisSec = 0; }
  if (++pulsesThisSec > 14) return;                 // a few at a time: a storm of them reads as a flashing light
  const s = slot++ % POOL, base = s * SEG; tmpC.set(color);
  const mid = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2], l = Math.hypot(...mid) || 1, lift = 0.25 + Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2]) * 0.25;
  const ctrl = [mid[0] + mid[0] / l * lift, mid[1] + mid[1] / l * lift + 0.15, mid[2] + mid[2] / l * lift];
  for (let j = 0; j < SEG; j++) {
    const t = j / (SEG - 1), u = 1 - t, v = base + j;
    for (let k = 0; k < 3; k++) pPos[v * 3 + k] = u * u * from[k] + 2 * u * t * ctrl[k] + t * t * to[k];
    pT[v] = t; pStart[v] = now; pCol[v * 3] = tmpC.r; pCol[v * 3 + 1] = tmpC.g; pCol[v * 3 + 2] = tmpC.b;
  }
  pulseDirty = true;
}
let heatDirty = [Infinity, -1];
function heatUp(i, t) { attrs.aHeat.array[i] = t; heatDirty[0] = Math.min(heatDirty[0], i); heatDirty[1] = Math.max(heatDirty[1], i); }
function displayedPos(i) {
  const a = attrs.aTarget.array, ang = uniforms.uSpin.value * 0.32;
  const [x, y, z] = ang ? spinTilted(a[i * 3], a[i * 3 + 1], a[i * 3 + 2], ang) : [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]];
  const sp = attrs.aSplit.array, k = uniforms.uSplit.value;
  return [x + sp[i * 3] * k, y + sp[i * 3 + 1] * k, z + sp[i * 3 + 2] * k];
}
const coreOf = si => hubs.find(h => h.src === si && h.depth === 0)?.pos || [0, 0, 0];
const THALAMUS = [0, -0.12, -0.15];
const lastDirShot = new Map();
function fire(e) {
  const si = srcIndex(e.s); if (si < 0) return;
  let i = e.p ? keyMap.get(e.s + '\0' + e.p) : undefined;
  if (i === undefined && e.p && !e.d && ['create', 'write', 'move'].includes(e.o)) i = addFile(si, e.p);
  if (i === undefined && e.a === 'agent') { const s = sources[si]; i = s.start + Math.floor(Math.random() * s.count); }
  if (i === undefined) return;
  const t = uniforms.uTime.value; heatUp(i, t);
  if (view === 'cortex' && nodeHeat) heatNode(fNode[i], t);
  const p = fPath[i], slash = p ? p.lastIndexOf('/') : -1, dir = slash < 0 ? '' : p.slice(0, slash), d = sources[si].dirs.get(dir);
  if (d) for (let k = 0; k < Math.min(d.count, 8); k++) { const j = d.first + Math.floor(Math.random() * d.count); if (j !== i) heatUp(j, t - 0.9); }
  const origin = e.a === 'agent' ? THALAMUS : coreOf(si);
  const dk = e.s + '\0' + dir; if (e.a !== 'agent' && t - (lastDirShot.get(dk) || -9) < 0.6) return; lastDirShot.set(dk, t);
  shot(origin, displayedPos(i), OPC[e.o] || '#ffffff');
  
}
function addFile(si, path) {
  if (N >= CAP) return undefined;
  const s = sources[si], slash = path.lastIndexOf('/'), dir = slash < 0 ? '' : path.slice(0, slash);
  let near = s.dirs.get(dir), probe = dir;
  while (!near && probe) { probe = probe.includes('/') ? probe.slice(0, probe.lastIndexOf('/')) : ''; near = s.dirs.get(probe); }
  const anchor = near ? near.first : s.start;
  const i = N++, a = attrs.aTarget.array, b = attrs.position.array;
  for (let k = 0; k < 3; k++) { const v = a[anchor * 3 + k] + (Math.random() - 0.5) * 0.02; a[i * 3 + k] = v; b[i * 3 + k] = v; }
  for (const name in layouts) { const L = layouts[name]; for (let k = 0; k < 3; k++) L[i * 3 + k] = L[anchor * 3 + k] + (Math.random() - 0.5) * 0.02; }
  fSrc[i] = si; fPath[i] = path; fSize[i] = 0; fMtime[i] = Date.now() / 1000; fTop[i] = fTop[anchor];
  keyMap.set(s.id + '\0' + path, i);
  attrs.aSize.array[i] = 1.0; attrs.aBirth.array[i] = 0; attrs.aSplit.array.copyWithin(i * 3, anchor * 3, anchor * 3 + 3);
  attrs.aColor.array.copyWithin(i * 3, anchor * 3, anchor * 3 + 3); fNode[i] = fNode[anchor]; REG[i] = REG[anchor];
  for (const n of ['aTarget', 'position', 'aSize', 'aBirth', 'aSplit', 'aColor']) attrs[n].needsUpdate = true;
  s.extra = (s.extra || 0) + 1;
  return i;
}

// ── live events ──────────────────────────────────────────────────────────────
const feed = []; const minute = [];
function onEvents(batch) {
  for (const e of batch) {
    if (e.k === 'metric') { applyMetrics(e.data); continue; }
    if (e.k === 'index') { if (!sources.find(s => s.id === e.s)) scheduleReload(); continue; }
    fire(e); minute.push(performance.now());
    if (e.a === 'agent') $('#agent-now').hidden = false, $('#agent-last').textContent = e.l || e.p;
    if (e.o === 'read' && Math.random() < 0.7) continue;           // reads are many: show a sample in the list
    feed.unshift(e); if (feed.length > 16) feed.length = 16;
  }
  renderFeed();
}
let reloadTimer = 0;
function scheduleReload() { clearTimeout(reloadTimer); reloadTimer = setTimeout(() => location.reload(), 4000); }
function renderFeed() {
  $('#feed-list').innerHTML = feed.map(e => {
    const op = e.o === 'think' ? 'thinks' : e.o;
    return `<li><span class="t">${hhmmss(e.t)}</span><span class="o" style="color:${OPC[e.o] || '#fff'}">${op.toUpperCase()}</span></li>`;   // the action only, no paths
  }).join('');
}
setInterval(() => {
  const now = performance.now(); while (minute.length && now - minute[0] > 60000) minute.shift();
  $('#rate').textContent = minute.length.toLocaleString() + ' / min';
  fetch('/api/stats').then(r => r.json()).then(s => {
    for (const li of document.querySelectorAll('#sources li')) { const n = s.per_min[li.dataset.id] || 0; li.querySelector('em').textContent = n ? n + '/min' : ''; }
  }).catch(() => {});
}, 3000);
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = m => { try { onEvents(JSON.parse(m.data)); } catch (err) { console.warn(err); } };
  es.onerror = () => { es.close(); setTimeout(connect, 3000); };
}

// ── metrics (optional, from the ingest socket: {"type":"metric","data":{"name": number|string}}) ──
function applyMetrics(m) {
  for (const [k, v] of Object.entries(m)) METRICS_SEEN[k] = v;
  const keys = Object.keys(METRICS_SEEN); $('#metrics').hidden = !keys.length;
  const flat = (k, v) => v && typeof v === 'object' ? Object.entries(v).flatMap(([a, b]) => flat(k + ' ' + a, b)) : [[k, v]];
  const rows = keys.flatMap(k => flat(k, METRICS_SEEN[k]));
  $('#metric-list').innerHTML = rows.slice(0, 8).map(([k, v]) => {
    return `<div class="n"><span>${escapeHtml(k.toUpperCase())}</span><span>${escapeHtml(typeof v === 'number' ? (Math.abs(v) <= 1 && v % 1 ? (v * 100).toFixed(1) + '%' : v.toLocaleString()) : String(v).slice(0, 40))}</span></div>`; }).join('');
}
const METRICS_SEEN = {};

// ── HUD ──────────────────────────────────────────────────────────────────────
function renderSources() {
  const T = THEMES[theme];
  $('#sources').innerHTML = sources.map(s => `<li data-id="${s.id}"><i style="color:${srcCol(T, s)};background:currentColor"></i><span>${escapeHtml(s.label)}</span><b>${(s.count + (s.extra || 0)).toLocaleString()}</b><em></em></li>`).join('');
  $('#totals').textContent = `${N.toLocaleString()} FILES · ${sources.length} SOURCES · EVERY DOT IS A FILE`;
}
document.querySelectorAll('#views button').forEach(b => b.onclick = () => setView(b.dataset.view));
$('#b-theme').onclick = () => { theme = THEME_ORDER[(THEME_ORDER.indexOf(theme) + 1) % THEME_ORDER.length]; localStorage.setItem('cerebrum.theme', theme); paint(); };
let splitTo = 0; $('#b-split').onclick = () => { splitTo = splitTo ? 0 : 1; $('#b-split').classList.toggle('on', !!splitTo); };
let growing = null; $('#b-grow').onclick = () => { growing = performance.now(); uniforms.uGrow.value = 0; $('#b-grow').classList.add('on'); };
addEventListener('keydown', e => {
  if (e.target === $('#q')) { if (e.key === 'Escape') { $('#q').value = ''; search(''); $('#q').blur(); } return; }
  const k = { '1': 'cortex', '2': 'andromeda', '3': 'genome', '4': 'singularity' }[e.key]; if (k) setView(k);
  if (e.key === '/') { e.preventDefault(); $('#q').focus(); }
  if (e.key === 'Escape') { if (!$('#plate').hidden) closePlate(); else if (!$('#browser').hidden) { $('#browser').hidden = true; search(''); setSel([]); } }
});

// ── search ("ask the brain") ─────────────────────────────────────────────────
let qTimer = 0, matches = [];
$('#q').addEventListener('input', () => { clearTimeout(qTimer); qTimer = setTimeout(() => search($('#q').value.trim()), 220); });
$('#q').addEventListener('keydown', e => { if (e.key === 'Enter' && matches.length) select(matches[0], true); });
function setSel(list) {
  const sel = attrs.aSel.array; sel.fill(0); for (const i of list) sel[i] = 1;
  attrs.aSel.needsUpdate = true; uniforms.uSelOn.value = list.length ? 1 : 0;
}
function search(q) {
  matches = [];
  if (q.length >= 2) { const ql = q.toLowerCase(); for (let i = 0; i < N && matches.length < 20000; i++) if (fPath[i].toLowerCase().includes(ql)) matches.push(i); }
  setSel(matches);
  $('#results').innerHTML = matches.slice(0, 14).map(i => { const p = fPath[i], n = p.slice(p.lastIndexOf('/') + 1); return `<li data-i="${i}"><b>${escapeHtml(n)}</b> · ${escapeHtml(sources[fSrc[i]].label)} · ${escapeHtml(p)}</li>`; }).join('')
    + (matches.length > 14 ? `<li>${matches.length.toLocaleString()} matches lit in the brain</li>` : '');
  document.querySelectorAll('#results li[data-i]').forEach(li => li.onclick = () => select(+li.dataset.i, true));
}

// ── GPU picking: every dot answers to the mouse ──────────────────────────────
const PW = 25, pickRT = new THREE.WebGLRenderTarget(PW, PW), pickBuf = new Uint8Array(PW * PW * 4), clearTmp = new THREE.Color();
function gpuPick(mx, my) {
  if (!points || morph) return -1;
  pickBody.visible = view === 'cortex' && drawU.uDis.value < 0.3;
  for (const c of pickBody.children) c.position.copy(c.userData.src.position);
  const oldAlpha = renderer.getClearAlpha(); renderer.getClearColor(clearTmp);
  camera.setViewOffset(innerWidth, innerHeight, mx + innerWidth * viewShift - (PW >> 1), my - (PW >> 1), PW, PW);
  renderer.setRenderTarget(pickRT); renderer.setClearColor(0x000000, 0); renderer.clear();
  renderer.render(pickScene, camera);
  renderer.readRenderTargetPixels(pickRT, 0, 0, PW, PW, pickBuf);
  renderer.setRenderTarget(null); renderer.setClearColor(clearTmp, oldAlpha); applyShift();
  let best = -1, bd = Infinity;
  for (let y = 0; y < PW; y++) for (let x = 0; x < PW; x++) {
    const o = (y * PW + x) * 4, id = pickBuf[o] + pickBuf[o + 1] * 256 + pickBuf[o + 2] * 65536;
    if (!id) continue;
    const d = (x - (PW >> 1)) ** 2 + (y - (PW >> 1)) ** 2;
    if (d < bd) { bd = d; best = id - 1; }
  }
  return best < N ? best : -1;
}
let viewShift = 0;                      // while a plate is open the subject sits left of centre
function applyShift() { if (Math.abs(viewShift) > 0.001) camera.setViewOffset(innerWidth, innerHeight, innerWidth * viewShift, 0, innerWidth, innerHeight); else camera.clearViewOffset(); }
let hoverIdx = -1, hoverAt = 0, mouse = null;
function nodeInfo(k) {
  const d = PLEX.dom[k]; if (!d) return null;
  const s = sources[d.si]; return { s, si: d.si, dir: d.dir, n: PLEX.count[k], top: d.n };
}
function setHover(i) {
  hoverIdx = i; const tip = $('#tip');
  uniforms.uHover.value = i >= 0 ? i : -1;
  if (i === -1) { tip.hidden = true; canvas.style.cursor = ''; return; }
  if (i < -1) {
    const info = nodeInfo(-(i + 2)); if (!info) { tip.hidden = true; return; }
    tip.innerHTML = `<b>${escapeHtml(info.dir || info.s.label)}</b><span>NODE · ${info.n.toLocaleString()} FILES · ${escapeHtml(info.s.label)}</span><em>click to open this folder</em>`;
  } else {
    const s = sources[fSrc[i]], p = fPath[i], name = p.slice(p.lastIndexOf('/') + 1), dir = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
    tip.innerHTML = `<b>${escapeHtml(name)}</b><span>${escapeHtml(s.label)} · ${human(fSize[i])}</span><em>${escapeHtml(dir || '/')}</em>`;
  }
  tip.hidden = false; canvas.style.cursor = 'pointer';
}
canvas.addEventListener('pointermove', e => { mouse = [e.clientX, e.clientY, e.buttons]; const t = $('#tip'); t.style.left = e.clientX + 18 + 'px'; t.style.top = e.clientY + 14 + 'px'; });
canvas.addEventListener('pointerleave', () => { mouse = null; setHover(-1); });

// ── card and browser ─────────────────────────────────────────────────────────
// ── inspection: click or search -> fly to the neuron, then a folio plate with the file itself ──
let cardIdx = -1, plateOpen = false, plateBack = null;
canvas.addEventListener('pointerdown', e => { canvas._down = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', e => {
  const d = canvas._down; if (!d || Math.hypot(e.clientX - d[0], e.clientY - d[1]) > 4 || morph) return;
  const i = gpuPick(e.clientX, e.clientY);
  if (i >= 0) select(i);
  else if (i < -1) {
    const k = -(i + 2), info = nodeInfo(k), n = PLEX.nodes[k]; heatNode(k, uniforms.uTime.value);
    if (!plateBack) plateBack = { p: camera.position.clone(), t: controls.target.clone() };
    flyTo(n.p, 1.0); if (info) browse(info.si, info.dir);
  }
});
const REGNAME = ['LEFT HEMISPHERE', 'RIGHT HEMISPHERE', 'CEREBELLUM', 'BRAINSTEM'];
function select(i) {
  cardIdx = i; plateOpen = true;
  if (!plateBack) plateBack = { p: camera.position.clone(), t: controls.target.clone() };
  setSel([i]); heatUp(i, uniforms.uTime.value);
  if (view === 'cortex' && nodeHeat) heatNode(fNode[i], uniforms.uTime.value);
  shot(coreOf(fSrc[i]), displayedPos(i), THEMES[theme].fire);
  $('#plate').hidden = true; $('#plate').classList.remove('in');
  atomU.uCol.value.set(srcCol(THEMES[theme], sources[fSrc[i]])); atomU.uChalk.value.set(THEMES[theme].chalk);
  controls.minDistance = 0.012;
  flyTo(displayedPos(i), 0.045, () => { openPlate(i); controls.autoRotate = true; controls.autoRotateSpeed = 0.55; }, null, i);
}
function openPlate(i) {
  if (cardIdx !== i || $('#plate').dataset.i == i) return; $('#plate').dataset.i = i;
  const s = sources[fSrc[i]], p = fPath[i], name = p.slice(p.lastIndexOf('/') + 1), local = LOCAL.has(s.id);
  const full = (s.root ? s.root.replace(/\/$/, '') + '/' : '') + p;
  $('#pl-src').textContent = s.label; $('#pl-name').textContent = name; $('#pl-fol').textContent = `FOL. ${i.toLocaleString()} ${i % 2 ? 'v' : 'r'}`;
  $('#pl-open').hidden = !local; $('#pl-view').innerHTML = '<div class="pl-wait">drawing the specimen…</div>';
  const when = fMtime[i] > 86400 ? new Date(fMtime[i] * 1000).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'unknown (sealed system image)';
  const term = kind => `<b>&gt; cerebrvm inspect --src ${escapeHtml(s.id)}</b>\npath    ${escapeHtml(full)}\nsize    ${human(fSize[i])}  (${Math.round(fSize[i]).toLocaleString()} B)\nchanged ${escapeHtml(when)}\nkind    ${escapeHtml(kind)}\nneuron  #${i.toLocaleString()} · node ${view === 'cortex' ? fNode[i] : '–'} · ${REGNAME[REG[i]] || ''}\n<span class="cur">█</span>`;
  $('#pl-term').innerHTML = term('…');
  $('#plate').hidden = false; requestAnimationFrame(() => $('#plate').classList.add('in'));
  if (!local) {
    $('#pl-view').innerHTML = `<div class="pl-note"><em>Questo foglio vive altrove.</em><br>This file lives on ${escapeHtml(s.label)}. Cerebrum keeps its name, size and date here; the file itself stays where it is.</div>`;
    $('#pl-term').innerHTML = term('remote'); return;
  }
  const q = `src=${encodeURIComponent(s.id)}&path=${encodeURIComponent(p)}`;
  fetch('/api/preview?' + q).then(r => r.json()).then(pv => {
    if (cardIdx !== i) return;
    const raw = '/api/raw?' + q, v = $('#pl-view');
    $('#pl-term').innerHTML = term((pv.mime || pv.kind) + (pv.cut ? ' · first 256 KB' : ''));
    if (pv.kind === 'image') { v.innerHTML = `<img src="${raw}" alt="">`; v.querySelector('img').onclick = e => e.target.classList.toggle('full'); }
    else if (pv.kind === 'video') v.innerHTML = `<video src="${raw}" controls autoplay muted></video>`;
    else if (pv.kind === 'audio') v.innerHTML = `<div class="pl-note"><em>${escapeHtml(name)}</em></div><audio src="${raw}" controls></audio>`;
    else if (pv.kind === 'pdf') v.innerHTML = `<iframe src="${raw}"></iframe>`;
    else if (pv.kind === 'text') {
      const lines = pv.text.split('\n').slice(0, 5000);
      v.innerHTML = `<pre class="pl-text">${lines.map(l => `<span>${escapeHtml(l) || ' '}</span>`).join('\n')}</pre>`;
    } else if (pv.kind === 'binary') {
      const hx = pv.hex, rows = [];
      for (let o = 0; o < hx.length / 2; o += 16) {
        const bytes = []; let asc = '';
        for (let k = o; k < Math.min(o + 16, hx.length / 2); k++) { const b = parseInt(hx.substr(k * 2, 2), 16); bytes.push(hx.substr(k * 2, 2)); asc += b >= 32 && b < 127 ? String.fromCharCode(b) : '·'; }
        rows.push(`<i>${o.toString(16).padStart(6, '0')}</i>  ${bytes.join(' ').padEnd(47)}  ${escapeHtml(asc)}`);
      }
      v.innerHTML = `<pre class="pl-hex">${rows.join('\n')}</pre>`;
    } else if (pv.kind === 'sealed') v.innerHTML = `<div class="pl-note seal"><b>SIGILLATO</b><br>Keys, tokens and passwords are never shown here.</div>`;
    else if (pv.kind === 'dir') { v.innerHTML = ''; browse(fSrc[i], p); }
    else v.innerHTML = `<div class="pl-note">${escapeHtml(pv.why || 'This file cannot be read.')}</div>`;
  }).catch(() => { $('#pl-view').innerHTML = '<div class="pl-note">The preview could not be drawn.</div>'; });
}
function closePlate() {
  plateOpen = false; cardIdx = -1; $('#plate').dataset.i = ''; $('#plate').classList.remove('in'); controls.autoRotateSpeed = 0.3; controls.autoRotate = false; setTimeout(() => { if (!plateOpen) { $('#plate').hidden = true; $('#pl-view').innerHTML = ''; } }, 400);
  setSel([]);
  if (plateBack) { const b = plateBack; plateBack = null; flyTo(b.t.toArray(), 0, () => { controls.minDistance = 0.5; idleSince = performance.now(); }, b.p); }
}
$('#pl-x').onclick = closePlate;
$('#pl-copy').onclick = () => { const s = sources[fSrc[cardIdx]]; navigator.clipboard?.writeText((s.root ? s.root.replace(/\/$/, '') + '/' : '') + fPath[cardIdx]); };
$('#pl-open').onclick = () => { const s = sources[fSrc[cardIdx]]; fetch('/api/open', { method: 'POST', body: JSON.stringify({ src: s.id, path: fPath[cardIdx] }) }); };
$('#pl-folder').onclick = () => { const p = fPath[cardIdx]; browse(fSrc[cardIdx], p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : ''); };
$('#br-x').onclick = () => { $('#browser').hidden = true; setSel([]); };
async function browse(si, dir) {
  const s = sources[si]; $('#browser').hidden = false;
  const parts = dir ? dir.split('/') : [];
  $('#crumbs').innerHTML = [`<a data-d="">${escapeHtml(s.label)}</a>`].concat(parts.map((p, k) => `<a data-d="${escapeHtml(parts.slice(0, k + 1).join('/'))}">${escapeHtml(p)}</a>`)).join(' / ');
  document.querySelectorAll('#crumbs a').forEach(a => a.onclick = () => browse(si, a.dataset.d));
  let entries;
  if (LOCAL.has(s.id)) {
    const r = await fetch(`/api/ls?src=${s.id}&path=${encodeURIComponent(dir)}`); entries = r.ok ? (await r.json()).entries : [];
  } else {
    const seen = new Map(), pre = dir ? dir + '/' : '';
    for (let i = s.start; i < s.start + s.count; i++) {
      const p = fPath[i]; if (!p.startsWith(pre)) continue;
      const rest = p.slice(pre.length), k = rest.indexOf('/');
      if (k < 0) seen.set(rest, [rest, false, fSize[i], fMtime[i]]); else if (!seen.has(rest.slice(0, k))) seen.set(rest.slice(0, k), [rest.slice(0, k), true, 0, 0]);
    }
    entries = [...seen.values()].sort((a, b) => (b[1] - a[1]) || a[0].localeCompare(b[0]));
  }
  $('#entries').innerHTML = entries.map(([n, isDir, size]) => `<li class="${isDir ? 'dir' : ''}" data-n="${escapeHtml(n)}" data-dir="${isDir ? 1 : 0}"><span>${isDir ? '▸' : '·'}</span><span class="nm">${escapeHtml(n)}</span><span class="s">${isDir ? '' : human(size)}</span></li>`).join('');
  document.querySelectorAll('#entries li').forEach(li => {
    const child = dir ? dir + '/' + li.dataset.n : li.dataset.n;
    li.onclick = () => { if (li.dataset.dir === '1') browse(si, child); else { const i = keyMap.get(s.id + '\0' + child); if (i !== undefined) select(i, true); } };
    li.ondblclick = () => { if (li.dataset.dir !== '1' && LOCAL.has(s.id)) fetch('/api/open', { method: 'POST', body: JSON.stringify({ src: s.id, path: child }) }); };
  });
  const pre = dir ? dir + '/' : '', lit = [];
  for (let i = s.start; i < s.start + s.count; i++) if (fPath[i].startsWith(pre)) lit.push(i);
  setSel(lit);
}
let fly = null;
function stopControls() {   // drop any leftover drag momentum so it cannot nudge the camera after a flight
  const ed = controls.enableDamping; controls.enableDamping = false; controls.update(); controls.enableDamping = ed;
}
function flyTo(p, dist = 1.2, done = null, toP = null, track = -1) {
  stopControls();
  const target = new THREE.Vector3(...p), dir = camera.position.clone().sub(controls.target).normalize();
  fly = { t0: performance.now(), fromT: controls.target.clone(), toT: target, fromP: camera.position.clone(), toP: toP ? toP.clone() : target.clone().add(dir.clone().multiplyScalar(dist)), done, track, dir, dist, prev: null };
  controls.autoRotate = false; idleSince = Infinity;
}

// ── director: when nobody touches it, the camera drifts and breathes ─────────
let idleSince = performance.now();
const sph = new THREE.Spherical(), off = new THREE.Vector3();
function direct(t) {
  if (performance.now() - idleSince < 25000 || fly) return;
  controls.autoRotate = true;
  off.copy(camera.position).sub(controls.target); sph.setFromVector3(off);
  const VC = { andromeda: [6.0, 1.12], singularity: [5.0, 1.38], genome: [6.6, 1.42] }[view] || [4.5, 1.42];      // a disc is drawn to be seen from above
  const wantR = VC[0] + Math.sin(t * 0.045) * 0.6, wantPhi = VC[1] + Math.sin(t * 0.031) * 0.15;
  sph.radius += (wantR - sph.radius) * 0.004; sph.phi += (wantPhi - sph.phi) * 0.004;
  off.setFromSpherical(sph); camera.position.copy(controls.target).add(off);
  controls.target.lerp(v3.set(0, -0.2, 0), 0.004);
}
canvas.addEventListener('pointerdown', () => { controls.autoRotate = false; idleSince = Infinity; });
canvas.addEventListener('pointerup', () => { idleSince = performance.now(); });
canvas.addEventListener('wheel', () => { idleSince = performance.now(); controls.autoRotate = false; }, { passive: true });

// ── frame loop ───────────────────────────────────────────────────────────────
const timer = new THREE.Timer(); timer.connect(document);
const visible = true;
const invPV = new THREE.Matrix4();
function frame(ts) {
  requestAnimationFrame(frame);
  timer.update(ts);
  const t = timer.getElapsed(), dt = Math.min(0.1, t - uniforms.uTime.value); uniforms.uTime.value = t; lens.uniforms.uTime.value = t;
  // the spin pauses only for the dive itself, then picks up again; while a file is open the camera rides along with it
  spinRate += ((view === 'singularity' && !morph ? 1 : 0) - spinRate) * 0.02;
  const dSpin = view === 'singularity' && !morph ? dt * spinRate : 0; uniforms.uSpin.value += dSpin; uniforms.uDiscSpin.value += dSpin;
  rebaseFrame();
  if (view === 'singularity' && plateOpen && !fly && cardIdx >= 0) {
    const P = new THREE.Vector3(...displayedPos(cardIdx));
    if (followPrev) {
      const loc = followPrev.clone().applyQuaternion(SING_QI), da = dSpin * 0.32 / Math.pow(Math.max(Math.hypot(loc.x, loc.z), 0.35), 1.5);
      const off = camera.position.clone().sub(controls.target).applyAxisAngle(SING_AXIS, da);
      controls.target.add(P.clone().sub(followPrev)).lerp(P, 0.08); camera.position.copy(controls.target).add(off);   // ride along, re-centred on the file
    }
    followPrev = P;
  } else followPrev = null;
  const target = morph ? morph.v : view;
  uniforms.uFlat.value += ((target === 'cortex' && !morph ? 1 : 0) - uniforms.uFlat.value) * 0.05;
  uniforms.uCore.value += ((view === 'andromeda' ? 1 : 0) - uniforms.uCore.value) * 0.05;
  if (morph) {
    const k = Math.min(1, (performance.now() - morph.t0) / 2600); uniforms.uMix.value = k;
    if (k >= 1) {
      attrs.position.array.set(attrs.aTarget.array); attrs.position.needsUpdate = true;
      uniforms.uMix.value = 1; morph = null; buildAxons(layouts[view]);
    }
  }
  const sing = view === 'singularity' ? 1 : 0;
  platesFrame();
  uniforms.uSplit.value += (splitTo - uniforms.uSplit.value) * 0.05;
  // the drawing belongs to the cortex view; it burns away as the neurons leave and is drawn back as they return
  const toDraw = view === 'cortex' && (!morph || uniforms.uMix.value > 0.75) ? 0 : 1;
  drawU.uDis.value += (toDraw - drawU.uDis.value) * (toDraw ? 0.035 : 0.025);
  bodyGroup.visible = drawU.uDis.value < 0.98;
  for (const { mesh, reg } of bodyParts) { const d = REG_DIR[reg], k = uniforms.uSplit.value * 0.9; mesh.position.set(d[0] * k, d[1] * k, d[2] * k); }
  axons.visible = false;
  atomFrame(t, dt);
  viewShift += ((plateOpen ? 0.17 : 0) - viewShift) * (fly ? 0.04 : 0.08);
  document.body.classList.toggle('inspecting', plateOpen);
  if (growing !== null) { const g = (performance.now() - growing) / 20000; uniforms.uGrow.value = g; if (g > 1.05) { growing = null; uniforms.uGrow.value = 2; $('#b-grow').classList.remove('on'); } }
  if (fly) {
    const ease = x => x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
    if (fly.track >= 0 && view === 'singularity') {     // the file keeps orbiting during the dive: aim at where it is now, turning with it
      const P = new THREE.Vector3(...displayedPos(fly.track));
      if (fly.prev) { const loc = fly.prev.clone().applyQuaternion(SING_QI); fly.dir.applyAxisAngle(SING_AXIS, dSpin * 0.32 / Math.pow(Math.max(Math.hypot(loc.x, loc.z), 0.35), 1.5)); }
      fly.toT.copy(P); fly.toP.copy(P).addScaledVector(fly.dir, fly.dist); fly.prev = P;
    }
    const k = Math.min(1, (performance.now() - fly.t0) / 3000), e = ease(k);
    controls.target.lerpVectors(fly.fromT, fly.toT, ease(Math.min(1, k * 1.5)));   // aim first, then descend: no swing at the end
    {   // distance moves on a log scale, so a dive from the whole brain down to one atom feels even
      const o0 = fly.fromP.clone().sub(fly.fromT), o1 = fly.toP.clone().sub(fly.toT), d0 = o0.length(), d1 = Math.max(o1.length(), 1e-4);
      const dir = o0.normalize().lerp(o1.normalize(), e).normalize(), d = Math.exp(Math.log(d0) + (Math.log(d1) - Math.log(d0)) * e);
      camera.position.copy(controls.target).addScaledVector(dir, d); camera.lookAt(controls.target);
    } if (k >= 1) { const d = fly.done; fly = null; idleSince = plateOpen ? Infinity : performance.now() + 30000; stopControls(); if (d) d(); }
  }
  if (heatDirty[1] >= 0) { const a = attrs.aHeat; a.clearUpdateRanges(); a.addUpdateRange(heatDirty[0], heatDirty[1] - heatDirty[0] + 1); a.needsUpdate = true; heatDirty = [Infinity, -1]; }
  if (pulseDirty) { for (const n of ['position', 'aT', 'aStart', 'aColor']) pulseGeo.attributes[n].needsUpdate = true; pulseDirty = false; }
  if (!visible || document.hidden) return;
  direct(t);
  if (!fly) controls.update(dt);            // the flight owns the camera; the controls would fight it
  uniforms.uFocus.value += (camera.position.distanceTo(controls.target) - uniforms.uFocus.value) * 0.1;
  applyShift();
  if (mouse && !mouse[2] && performance.now() - hoverAt > 50) {
    hoverAt = performance.now(); const i = gpuPick(mouse[0], mouse[1]); if (i !== hoverIdx) setHover(i);
  }
  const ri = hoverIdx;
  if (ri !== -1) { if (ri >= 0) v3.set(...displayedPos(ri)); v3.project(camera); const r = $('#reticle'); r.hidden = false; r.style.left = (v3.x * 0.5 + 0.5) * innerWidth + 'px'; r.style.top = (-v3.y * 0.5 + 0.5) * innerHeight + 'px'; }
  else $('#reticle').hidden = true;
  if (HIDE.size) { bloom.enabled = !HIDE.has('bloom'); cap.enabled = !HIDE.has('cap'); lens.enabled = !HIDE.has('lens'); dust.visible = !HIDE.has('dust'); pulses.visible = !HIDE.has('pulses');
    atom.visible = atom.visible && !HIDE.has('atom'); axons.visible = !HIDE.has('axons'); if (points) points.visible = !HIDE.has('points'); bodyGroup.visible = !HIDE.has('body'); backdrop.visible = !HIDE.has('backdrop'); }
  drawLabels(); composer.render();
}
const HIDE = new Set((new URLSearchParams(location.search).get('hide') || '').split(',').filter(Boolean));   // debug: ?hide=bloom,dust,…

// ── boot ─────────────────────────────────────────────────────────────────────
async function boot() {
  $('#boot-msg').textContent = 'reading your storage…';
  const [json] = await Promise.all([fetch('/api/index').then(r => r.json()), loadBrain()]);
  $('#boot-msg').textContent = 'growing ' + json.sources.reduce((n, s) => n + s.files.length, 0).toLocaleString() + ' neurons…';
  await new Promise(res => setTimeout(res, 30));
  ingestIndex(json);
  buildBody();
  cur = layoutCortex();
  layouts = { cortex: cur };
  layouts.andromeda = layoutAndromeda(cur); layouts.genome = layoutGenome(cur); layouts.singularity = layoutSingularity(cur);
  buildCloud();
  view = 'cortex'; document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.view === 'cortex'));
  buildAxons(cur); paint();
  $('#boot').classList.add('gone');
  connect(); requestAnimationFrame(frame);
  const qs = new URLSearchParams(location.search);
  if (qs.get('t')) document.title += ' · ' + qs.get('t');
  if (qs.get('theme') && THEMES[qs.get('theme')]) { theme = qs.get('theme'); paint(); }
  if (qs.get('view')) { const tryView = () => { if (layouts[qs.get('view')] && !morph) setView(qs.get('view')); else setTimeout(tryView, 500); }; setTimeout(tryView, 400); }
  if (qs.get('split')) setTimeout(() => $('#b-split').click(), 400);
  if (qs.get('hover')) { const [x, y] = qs.get('hover').split(',').map(Number); setTimeout(() => { mouse = [x, y, 0]; const t = $('#tip'); t.style.left = x + 18 + 'px'; t.style.top = y + 14 + 'px'; }, 1500); }
  if (qs.get('inspect')) { const [sid, ...rest] = qs.get('inspect').split(':'); setTimeout(() => { const i = keyMap.get(sid + '\0' + rest.join(':')); if (i !== undefined) select(i); }, 2500); }
  if (qs.get('cam')) { const c = qs.get('cam').split(',').map(Number); camera.position.set(c[0], c[1], c[2]); controls.autoRotate = false; idleSince = Infinity; }
}
if (new URLSearchParams(location.search).get('t') === 'TEST') window.__cb = { camera, controls, uniforms, dp: i => displayedPos(i), ev: b => onEvents(b), srcs: () => sources.map(x => x.id), paths: n => fPath.slice(0, n), card: () => cardIdx, fly: () => !!fly, open: () => plateOpen };
boot().catch(err => { $('#boot-msg').textContent = 'could not read the index: ' + err; console.error(err); });
