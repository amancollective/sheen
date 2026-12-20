// What a mix sounds like in numbers: its tone in ten octave bands and a waveform outline.
// Also the plan for each style: which bands to lift or cut, and how hard to compress.

export const BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

/* A typical balance for finished music, in dB per octave band relative to each other. Music
   has the most energy in the low end and less in each octave above about 1 kHz. Sheen's EQ
   moves a mix part of the way towards this, never all the way. */
export const TARGET = [-5, 0, 0, -1.5, -3, -4.5, -6.5, -9, -12, -17];

export const STYLES = {
  balanced: { label: 'Balanced', about: 'A safe middle ground', tilt: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], comp: { ratio: 2, attack: 30, release: 250, threshold: -20 } },
  warm: { label: 'Warm', about: 'Rounded lows, softer highs', tilt: [1, 1.5, 1, 0.5, 0, 0, -0.5, -1, -1.5, -2], comp: { ratio: 2, attack: 40, release: 300, threshold: -21 } },
  punchy: { label: 'Punchy', about: 'Tighter, louder drums', tilt: [0.5, 2, 0.5, -1, -1, 0, 1, 0.5, 0, 0], comp: { ratio: 3, attack: 15, release: 120, threshold: -19 } },
  open: { label: 'Open', about: 'Air and space up top', tilt: [-0.5, 0, 0, -1, -0.5, 0, 0.5, 1, 2, 3], comp: { ratio: 1.8, attack: 35, release: 250, threshold: -21 } },
};

export const TARGETS = {
  streaming: { label: 'Streaming', lufs: -14, about: 'What most streaming services play at' },
  louder: { label: 'Louder', lufs: -10, about: 'For dance, rock and loud genres' },
  gentle: { label: 'Gentle', lufs: -16, about: 'More room for quiet passages' },
};

/** An in-place radix-2 FFT. re and im have a power-of-two length. */
export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

/** The average level in each octave band (dB, relative), from mono samples. Quiet frames are skipped. */
export function bandLevels(samples, rate = 44100, { size = 4096, maxFrames = 400 } = {}) {
  const frames = Math.floor(samples.length / size);
  if (frames < 1) throw new Error('That\'s too short to master.');
  const step = Math.max(1, Math.floor(frames / maxFrames));
  const win = new Float32Array(size).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
  const sums = new Float64Array(BANDS.length);
  const edges = BANDS.map((f) => [f / Math.SQRT2, Math.min(f * Math.SQRT2, rate / 2)]);
  const re = new Float64Array(size), im = new Float64Array(size);
  let used = 0;
  for (let f = 0; f < frames; f += step) {
    const off = f * size;
    let ms = 0;
    for (let i = 0; i < size; i++) { const v = samples[off + i]; ms += v * v; }
    if (ms / size < 1e-6) continue; // quieter than -60 dBFS
    for (let i = 0; i < size; i++) { re[i] = samples[off + i] * win[i]; im[i] = 0; }
    fft(re, im);
    for (let b = 0; b < BANDS.length; b++) {
      const lo = Math.max(1, Math.round((edges[b][0] * size) / rate)), hi = Math.round((edges[b][1] * size) / rate);
      let e = 0;
      for (let k = lo; k < hi && k < size / 2; k++) e += re[k] * re[k] + im[k] * im[k];
      sums[b] += e;
    }
    used++;
  }
  if (!used) throw new Error('That file is silent.');
  return Array.from(sums, (e) => Math.round(10 * Math.log10(e / used + 1e-20) * 10) / 10);
}

/** A list of the loudest sample in each of `n` slices, from 0 to 1, for drawing the waveform. */
export function peaks(samples, n = 600) {
  const out = new Array(n).fill(0);
  const per = samples.length / n;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const end = Math.min(samples.length, Math.floor((i + 1) * per));
    for (let j = Math.floor(i * per); j < end; j++) { const v = Math.abs(samples[j]); if (v > m) m = v; }
    out[i] = Math.round(Math.min(1, m) * 1000) / 1000;
  }
  return out;
}

const mean = (a, from = 1, to = 8) => a.slice(from, to + 1).reduce((s, x) => s + x, 0) / (to - from + 1);

/** How the mix's balance differs from a target balance: dB per band, positive where the mix has more. */
export function difference(levels, target = TARGET) {
  const ml = mean(levels), mt = mean(target);
  return levels.map((l, i) => Math.round(((l - ml) - (target[i] - mt)) * 10) / 10);
}

/**
 * The EQ for one style: move part of the way towards the target (or towards a reference
 * track's balance), never by more than the limit, smoothed so neighbouring bands agree,
 * then add the style's own tilt.
 */
export function eqPlan(levels, style, { reference = null, strength } = {}) {
  const st = STYLES[style];
  if (!st) throw new Error(`There's no style called ${style}.`);
  const k = strength ?? (reference ? 0.7 : 0.5);
  const limit = reference ? 6 : 4;
  const diff = difference(levels, reference ?? TARGET);
  let g = diff.map((d) => Math.max(-limit, Math.min(limit, -d * k)));
  g = g.map((x, i) => (i === 0 || i === g.length - 1 ? x : 0.25 * g[i - 1] + 0.5 * x + 0.25 * g[i + 1]));
  g[0] = Math.min(g[0], 2); // the sub band: never add much, it eats headroom
  return g.map((x, i) => Math.round(Math.max(-6, Math.min(6, x + st.tilt[i])) * 10) / 10);
}

/** ffmpeg's firequalizer entries for an EQ plan. */
export function firEntries(gains) {
  return gains.map((g, i) => `entry(${BANDS[i]},${g.toFixed(1)})`).join(';');
}
