import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STYLES, BANDS } from '../src/analysis.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

test('the app builds its pages without inserting HTML from data', () => {
  const js = fs.readFileSync(path.join(root, 'site/app/app.js'), 'utf8');
  assert.ok(!/innerHTML|insertAdjacentHTML|document\.write/.test(js));
});

test('the demo has a mastered track and a file for each version (run "node scripts/make-demo.mjs" if this fails)', () => {
  const demo = JSON.parse(fs.readFileSync(path.join(root, 'site/demo/demo.json'), 'utf8'));
  const t = demo.tracks[0];
  assert.equal(t.status, 'ready');
  assert.deepEqual(Object.keys(t.masters), Object.keys(STYLES));
  assert.deepEqual(demo.bands, BANDS);
  for (const v of ['original', ...Object.keys(STYLES)]) assert.ok(fs.statSync(path.join(root, 'site/demo', `${v}.mp3`)).size > 10000, v);
  for (const m of Object.values(t.masters)) { assert.ok(Math.abs(m.lufs - -14) <= 0.5); assert.ok(m.truePeak <= -0.95); }
});
