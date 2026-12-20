import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fft, bandLevels, peaks, difference, eqPlan, firEntries, BANDS, TARGET, STYLES } from '../src/analysis.js';
import { parseLoudness } from '../src/audio.js';
import { preChain, limitChain } from '../src/master.js';
import { targetLufs } from '../src/store.js';

test('the FFT finds a sine wave in the right bin', () => {
  const n = 1024, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.sin((2 * Math.PI * 64 * i) / n);
  fft(re, im);
  const mag = Array.from(re, (r, i) => Math.hypot(r, im[i]));
  assert.equal(mag.slice(0, n / 2).indexOf(Math.max(...mag.slice(0, n / 2))), 64);
});

test('band levels put a 1 kHz tone in the 1 kHz band', () => {
  const rate = 44100, s = new Float32Array(rate * 2);
  for (let i = 0; i < s.length; i++) s[i] = 0.5 * Math.sin((2 * Math.PI * 1000 * i) / rate);
  const lv = bandLevels(s, rate);
  assert.equal(lv.length, BANDS.length);
  assert.equal(lv.indexOf(Math.max(...lv)), BANDS.indexOf(1000));
  assert.throws(() => bandLevels(new Float32Array(rate)), /silent/);
  assert.throws(() => bandLevels(new Float32Array(100)), /too short/);
});

test('peaks outline the loudest sample in each slice', () => {
  const s = new Float32Array(1000);
  s[10] = -0.8; s[990] = 0.5;
  const p = peaks(s, 10);
  assert.deepEqual([p[0], p[9], p[5]], [0.8, 0.5, 0]);
});

test('EQ moves part of the way towards the target, within limits, plus the style\'s tilt', () => {
  assert.deepEqual(difference(TARGET), TARGET.map(() => 0));
  const flat = eqPlan(TARGET, 'balanced');
  assert.ok(flat.every((g) => g === 0), 'a mix that already matches needs no EQ');
  const dull = TARGET.map((x, i) => (i >= 7 ? x - 12 : x)); // the top three octaves 12 dB down
  const g = eqPlan(dull, 'balanced');
  assert.ok(g[8] > 2 && g[9] > 2, `lifts the top: ${g}`);
  assert.ok(g.every((x) => Math.abs(x) <= 6), 'never more than 6 dB');
  const warm = eqPlan(TARGET, 'warm'), open = eqPlan(TARGET, 'open');
  assert.deepEqual(warm, STYLES.warm.tilt);
  assert.ok(open[9] > warm[9] && warm[1] > open[1], 'warm has more low end, open more air');
  assert.throws(() => eqPlan(TARGET, 'shiny'), /no style/);
  assert.equal(firEntries([1, 0, -1.25, 0, 0, 0, 0, 0, 0, 0]).split(';')[2], 'entry(125,-1.3)');
});

test('the filter chains', () => {
  const pre = preChain({ lufsIn: -20, gains: TARGET.map(() => 0), style: 'punchy' });
  assert.match(pre, /^volume=2\.00dB,firequalizer=gain_entry='entry\(31\.5,0\.0\);/);
  assert.match(pre, /acompressor=threshold=0\.11220:ratio=3:attack=15/);
  const lim = limitChain({ gain: 3.5, ceiling: -1, sampleRate: 48000 });
  assert.equal(lim, 'volume=3.50dB,aresample=192000,alimiter=limit=0.86099:attack=5:release=60:level=false:latency=true,aresample=48000');
});

test('loudness readings come from the EBU R128 summary', () => {
  const text = `[Parsed_ebur128_0 @ 0x1] t: 9.9 M: -20.1 S: -20.0 I: -20.2 LUFS\n[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         -19.8 LUFS\n    Threshold: -30.0 LUFS\n\n  Loudness range:\n    LRA:         6.4 LU\n\n  True peak:\n    Peak:       -3.1 dBFS`;
  assert.deepEqual(parseLoudness(text), { lufs: -19.8, lra: 6.4, truePeak: -3.1 });
  assert.equal(parseLoudness('Summary: I: -inf LUFS').lufs, -70);
});

test('loudness targets', () => {
  assert.equal(targetLufs('streaming'), -14);
  assert.equal(targetLufs('louder'), -10);
  assert.equal(targetLufs(-12.34), -12.3);
  assert.throws(() => targetLufs(-3), /-20 to -7/);
});
