// Makes the demo for GitHub Pages: a short made-up song, written note by note here, then
// mastered by Sheen's own chain in all four styles. Writes site/demo/.
//   node scripts/make-demo.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { run, render, loudness } from '../src/audio.js';
import { Store } from '../src/store.js';
import { Worker } from '../src/worker.js';
import { STYLES, TARGETS, BANDS } from '../src/analysis.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const RATE = 44100, BPM = 96, BARS = 10;
const beat = 60 / BPM, len = Math.ceil(BARS * 4 * beat * RATE) + RATE;
const L = new Float32Array(len), R = new Float32Array(len);
let seed = 42;
const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 * 2 - 1; };
const hz = (n) => 440 * 2 ** ((n - 69) / 12);
function add(start, dur, fn, pan = 0, gain = 1) {
  const s0 = Math.floor(start * RATE), n = Math.floor(dur * RATE);
  const gl = gain * Math.cos((pan + 1) * Math.PI / 4), gr = gain * Math.sin((pan + 1) * Math.PI / 4);
  for (let i = 0; i < n && s0 + i < len; i++) { const v = fn(i / RATE, i); L[s0 + i] += v * gl; R[s0 + i] += v * gr; }
}
const chords = [[57, 60, 64], [53, 57, 60], [48, 52, 55], [55, 59, 62]]; // A minor, F, C, G
for (let bar = 0; bar < BARS; bar++) {
  const t0 = bar * 4 * beat, ch = chords[bar % 4];
  for (let b = 0; b < 4; b++) {
    const t = t0 + b * beat;
    if (b === 0 || b === 2 || (b === 3 && bar % 2)) add(t + (b === 3 ? beat / 2 : 0), 0.4, (x) => Math.sin(2 * Math.PI * (45 * x + 75 * (1 - Math.exp(-x * 30)) / 30)) * Math.exp(-x * 9), 0, 0.9);
    if (b === 1 || b === 3) add(t, 0.25, (x) => (rand() * 0.7 + Math.sin(2 * Math.PI * 190 * x) * 0.5) * Math.exp(-x * 18), 0.05, 0.45);
    for (let h = 0; h < 2; h++) { let prev = 0; add(t + h * beat / 2, 0.06, () => { const n = rand(); const v = n - prev; prev = n; return v; }, 0.3, h ? 0.06 : 0.1); }
  }
  // bass: eighths on the root
  for (let e = 0; e < 8; e++) {
    const f = hz(ch[0] - 24);
    add(t0 + e * beat / 2, beat / 2 * 0.9, (x) => { let v = 0; for (let k = 1; k <= 6; k++) v += Math.sin(2 * Math.PI * f * k * x) / k; return v * Math.exp(-x * 4) * Math.min(1, x * 200); }, 0, 0.32);
  }
  // pad: the chord, slow swell, a little detuned left and right
  for (const [n, pan] of ch.map((n, i) => [n, [-0.6, 0, 0.6][i]])) {
    const f = hz(n);
    add(t0, 4 * beat, (x) => (Math.sin(2 * Math.PI * f * x) + 0.4 * Math.sin(2 * Math.PI * f * 2.003 * x) + 0.25 * Math.sin(2 * Math.PI * f * 0.5 * x)) * Math.min(1, x * 1.5) * Math.min(1, (4 * beat - x) * 4), pan, 0.13);
  }
  // a short tune over the second half
  if (bar >= 4) {
    const tune = [[0, 76], [1, 74], [1.5, 72], [2, 74], [3, 69]];
    for (const [at, n] of tune) { const f = hz(n + (bar % 4 === 1 ? -4 : 0)); add(t0 + at * beat, beat * 0.9, (x) => { const ph = (f * x) % 1; return (4 * Math.abs(ph - 0.5) - 1) * Math.exp(-x * 2.5) * Math.min(1, x * 80); }, -0.2, 0.16); }
  }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheen-demo-'));
const raw = path.join(tmp, 'song.f32');
const inter = new Float32Array(len * 2);
for (let i = 0; i < len; i++) { inter[2 * i] = L[i]; inter[2 * i + 1] = R[i]; }
fs.writeFileSync(raw, Buffer.from(inter.buffer));
const mix = path.join(tmp, 'Late Bloom (mix 4).wav');
// A dull, quiet mix, like many mixes before mastering: the top end is rolled off and there's room to spare.
await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', raw, '-af', 'lowpass=f=7000,equalizer=f=300:t=q:w=1:g=3', '-c:a', 'pcm_s24le', path.join(tmp, 'pre.wav')]);
const lvl = await loudness(path.join(tmp, 'pre.wav'));
await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-i', path.join(tmp, 'pre.wav'), '-af', `volume=${(-19.8 - lvl.lufs).toFixed(2)}dB`, '-c:a', 'pcm_s24le', mix]);

const store = new Store(path.join(tmp, 'data'));
const t = store.addTrack('Late Bloom (mix 4).wav', mix, fs.statSync(mix).size);
await new Worker(store, { log: console.error }).kick();
if (t.status !== 'ready') throw new Error(t.error);
const out = path.join(root, 'site', 'demo');
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const dir = store.folder(t);
// Smaller MP3s for the web page than the 320 kbps downloads.
for (const v of ['original', ...Object.keys(t.masters)]) await render(path.join(dir, v === 'original' ? 'original.mp3' : `master-${v}.wav`), path.join(out, `${v}.mp3`), null, { format: 'mp3' });
for (const v of ['original', ...Object.keys(t.masters)]) await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-i', path.join(out, `${v}.mp3`), '-c:a', 'libmp3lame', '-b:a', '160k', path.join(out, `${v}-small.mp3`)]).then(() => fs.renameSync(path.join(out, `${v}-small.mp3`), path.join(out, `${v}.mp3`)));
const view = store.view(t);
for (const [k, m] of Object.entries(view.masters)) m.bytes = { mp3: fs.statSync(path.join(out, `${k}.mp3`)).size };
const state = {
  tracks: [view], settings: store.settings,
  styles: Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, { label: v.label, about: v.about }])),
  targets: TARGETS, bands: BANDS, setup: { passwordSet: false, ffmpeg: true, maxUpload: 0, types: [] },
};
fs.writeFileSync(path.join(out, 'demo.json'), JSON.stringify(state));
fs.rmSync(tmp, { recursive: true, force: true });
console.log('site/demo/:', fs.readdirSync(out).join(', '));
for (const [k, m] of Object.entries(view.masters)) console.log(k, m.lufs, m.truePeak, m.gains.join(' '));
console.log('original', view.analysis.lufs, view.analysis.truePeak);
