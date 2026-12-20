import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loudness, monoSamples, probe } from '../src/audio.js';
import { bandLevels } from '../src/analysis.js';
import { masterStyle } from '../src/master.js';
import { makeMix, tmpDir } from './helpers.js';

test('masters land on the loudness target with peaks under the ceiling', async () => {
  const dir = tmpDir();
  try {
    const mix = await makeMix(path.join(dir, 'mix.wav'), { seconds: 8, rate: 48000 });
    const before = await loudness(mix);
    assert.ok(before.lufs < -25, `the test mix is quiet: ${before.lufs}`);
    const levels = bandLevels(await monoSamples(mix));
    const r = {};
    for (const [style, target] of [['warm', -14], ['open', -14], ['punchy', -10]]) {
      r[style] = await masterStyle(mix, dir, style, { style, levels, lufsIn: before.lufs, target, ceiling: -1, sampleRate: 48000 });
      assert.ok(Math.abs(r[style].lufs - target) <= 0.5, `${style} loudness ${r[style].lufs}`);
      assert.ok(r[style].truePeak <= -0.95, `${style} true peak ${r[style].truePeak}`);
      assert.equal(r[style].peaks.length, 600);
      const info = await probe(path.join(dir, r[style].wav));
      assert.equal(info.sampleRate, 48000);
      assert.equal(info.codec, 'pcm_s24le');
      assert.equal((await probe(path.join(dir, r[style].mp3))).codec, 'mp3');
    }
    // Open ends up brighter than Warm.
    const tilt = async (f) => { const l = bandLevels(await monoSamples(path.join(dir, f))); return l[8] - l[2]; };
    assert.ok((await tilt(r.open.wav)) > (await tilt(r.warm.wav)) + 1.5, 'Open is brighter than Warm');
    assert.ok(!fs.readdirSync(dir).some((f) => /\.(pre|tmp)\.wav$/.test(f)), 'working files are removed');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
