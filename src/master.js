// The mastering chain, for one style: EQ towards a balanced tone, gentle compression,
// then gain to the loudness you chose and a limiter that keeps peaks under the ceiling.
// Every master is measured after it's written, and those measurements are what Sheen shows.
import fs from 'node:fs';
import path from 'node:path';
import { render, loudness, monoSamples, round1 } from './audio.js';
import { STYLES, eqPlan, firEntries, peaks } from './analysis.js';

const lin = (db) => 10 ** (db / 20);

/** The ffmpeg filters before the limiter: level to -18 LUFS, EQ, compression. */
export function preChain({ lufsIn, gains, style }) {
  const c = STYLES[style].comp;
  const lift = Math.max(-30, Math.min(30, -18 - lufsIn));
  return [
    `volume=${lift.toFixed(2)}dB`,
    `firequalizer=gain_entry='${firEntries(gains)}':gain='cubic_interpolate(f)':zero_phase=on`,
    `acompressor=threshold=${lin(c.threshold).toFixed(5)}:ratio=${c.ratio}:attack=${c.attack}:release=${c.release}:knee=2.8:makeup=1`,
  ].join(',');
}

/** The ffmpeg filters for the final stage: gain, then a limiter run at four times the sample rate so it catches peaks between samples. */
export function limitChain({ gain, ceiling, sampleRate }) {
  return [
    `volume=${gain.toFixed(2)}dB`,
    `aresample=${sampleRate * 4}`,
    `alimiter=limit=${lin(ceiling - 0.3).toFixed(5)}:attack=5:release=60:level=false:latency=true`,
    `aresample=${sampleRate}`,
  ].join(',');
}

/**
 * Masters `input` in one style. Writes <name>.wav (24-bit) and <name>.mp3 (320 kbps) to outDir.
 * levels is the mix's tone from bandLevels; lufsIn its measured loudness.
 */
export async function masterStyle(input, outDir, name, { style, levels, lufsIn, reference = null, target = -14, ceiling = -1, sampleRate = 44100, onStep = () => {} }) {
  const gains = eqPlan(levels, style, { reference });
  const pre = path.join(outDir, `${name}.pre.wav`);
  const tmp = path.join(outDir, `${name}.tmp.wav`);
  const wav = path.join(outDir, `${name}.wav`);
  const mp3 = path.join(outDir, `${name}.mp3`);
  try {
    onStep('eq');
    await render(input, pre, preChain({ lufsIn, gains, style }), { sampleRate, format: 'wav32' });
    const before = await loudness(pre);
    let adj = 0;
    let m;
    onStep('loudness');
    for (let pass = 0; pass < 3; pass++) {
      await render(pre, tmp, limitChain({ gain: target - before.lufs + adj, ceiling, sampleRate }), { format: 'wav32' });
      m = await loudness(tmp);
      const short = target - m.lufs;
      if (m.truePeak > ceiling + 0.05) adj -= m.truePeak - ceiling + 0.1;
      else if (short > 0.3 && adj < 6) adj += Math.min(short, 6 - adj);
      else break;
    }
    onStep('files');
    await render(tmp, wav, null, { format: 'wav24' });
    await render(tmp, mp3, null, { format: 'mp3' });
    const final = await loudness(wav);
    const outline = peaks(await monoSamples(wav, 8000));
    return { style, gains, lufs: final.lufs, truePeak: final.truePeak, lra: final.lra, peaks: outline, wav: path.basename(wav), mp3: path.basename(mp3), bytes: { wav: fs.statSync(wav).size, mp3: fs.statSync(mp3).size }, target, ceiling, limiterGain: round1(adj) };
  } finally {
    for (const f of [pre, tmp]) fs.rmSync(f, { force: true });
  }
}
