import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { start, makeMix, makeBright, tmpDir } from './helpers.js';
import { staticFile } from '../server.mjs';

const files = tmpDir();
const PW = { SHEEN_PASSWORD: 'a long enough password' };
process.on('exit', () => fs.rmSync(files, { recursive: true, force: true }));

test('upload a mix: it is measured and mastered in four styles, ready to compare and download', async () => {
  const mix = await makeMix(path.join(files, 'Late Bloom (mix 4).wav'), { seconds: 8 });
  const s = await start();
  let r = await s.upload('/api/tracks', mix);
  assert.equal(r.status, 201);
  const id = r.data.id;
  assert.equal(r.data.tracks[0].name, 'Late Bloom (mix 4)');
  assert.ok(['queued', 'analysing'].includes(r.data.tracks[0].status));
  await s.idle();
  r = await s.api('GET', '/api/state');
  const t = r.data.tracks[0];
  assert.equal(t.status, 'ready', t.error);
  assert.ok(t.analysis.lufs < -25 && t.analysis.levels.length === 10 && t.analysis.peaks.length === 600);
  assert.equal(t.info.sampleRate, 44100);
  assert.deepEqual(Object.keys(t.masters), ['balanced', 'warm', 'punchy', 'open']);
  for (const m of Object.values(t.masters)) {
    assert.ok(Math.abs(m.lufs + 14) <= 0.5, `loudness ${m.lufs}`);
    assert.ok(m.truePeak <= -0.95, `peak ${m.truePeak}`);
  }
  assert.ok(!JSON.stringify(r.data).includes(s.dataDir), 'no file paths in the app\'s data');
  // Listening, with ranges for the player.
  let a = await s.api('GET', `/api/tracks/${id}/listen/warm`, undefined, { Range: 'bytes=0-99' });
  assert.equal(a.status, 206);
  assert.equal(a.data.length, 100);
  assert.equal(a.headers.get('content-type'), 'audio/mpeg');
  assert.equal((await s.api('GET', `/api/tracks/${id}/listen/original`)).status, 200);
  // Downloads, named after the track and style.
  a = await s.api('GET', `/api/tracks/${id}/download/warm.wav`);
  assert.equal(a.status, 200);
  assert.equal(a.data.subarray(0, 4).toString(), 'RIFF');
  assert.match(a.headers.get('content-disposition'), /filename="Late Bloom \(mix 4\) \(master, warm\)\.wav"/);
  assert.equal((await s.api('GET', `/api/tracks/${id}/download/open.mp3`)).status, 200);
  assert.equal((await s.api('GET', `/api/tracks/${id}/download/shiny.wav`)).status, 404);
  // Master again, louder, in two styles.
  r = await s.api('POST', `/api/tracks/${id}/master`, { styles: ['punchy', 'balanced'], target: 'louder' });
  assert.ok(['queued', 'mastering'].includes(r.data.tracks[0].status));
  assert.match((await s.api('POST', `/api/tracks/${id}/master`, {})).data.error, /already working/);
  await s.idle();
  r = await s.api('GET', '/api/state');
  assert.deepEqual(Object.keys(r.data.tracks[0].masters), ['balanced', 'punchy']);
  assert.ok(Math.abs(r.data.tracks[0].masters.punchy.lufs + 10) <= 0.5, `louder: ${r.data.tracks[0].masters.punchy.lufs}`);
  assert.equal((await s.api('GET', `/api/tracks/${id}/download/warm.wav`)).status, 404, 'old styles are cleared');
  assert.ok(!fs.existsSync(path.join(s.dataDir, 'tracks', id, 'master-warm.wav')));
  // A bright reference track pulls the EQ towards more top end.
  const before = r.data.tracks[0].masters.balanced.gains;
  r = await s.upload(`/api/tracks/${id}/reference`, await makeBright(path.join(files, 'Bright reference.wav')));
  assert.equal(r.data.tracks[0].reference.name, 'Bright reference');
  await s.api('POST', `/api/tracks/${id}/master`, {});
  await s.idle();
  r = await s.api('GET', '/api/state');
  const after = r.data.tracks[0].masters.balanced.gains;
  assert.ok(after[9] > before[9] && after[1] < before[1], `reference EQ: ${before} -> ${after}`);
  assert.ok(r.data.tracks[0].reference.lufs < 0);
  // Rename and delete.
  r = await s.api('PUT', `/api/tracks/${id}`, { name: '  Late Bloom ' });
  assert.equal(r.data.tracks[0].name, 'Late Bloom');
  r = await s.api('DELETE', `/api/tracks/${id}`);
  assert.equal(r.data.tracks.length, 0);
  assert.ok(!fs.existsSync(path.join(s.dataDir, 'tracks', id)));
  await s.close();
});

test('files that can\'t be mastered are explained', async () => {
  const s = await start();
  let r = await s.api('POST', '/api/tracks', Buffer.from('MZ'), { 'X-Filename': 'tool.exe' });
  assert.match(r.data.error, /Sheen takes WAV/);
  r = await s.api('POST', '/api/tracks', Buffer.from('not really audio at all'), { 'X-Filename': 'broken.wav' });
  assert.equal(r.status, 201);
  await s.idle();
  r = await s.api('GET', '/api/state');
  assert.equal(r.data.tracks[0].status, 'failed');
  assert.match(r.data.tracks[0].error, /couldn't read this file/);
  assert.match((await s.api('POST', `/api/tracks/${r.data.tracks[0].id}/master`, {})).data.error, /couldn't read/);
  const short = await makeMix(path.join(files, 'blip.wav'), { seconds: 2 });
  await s.upload('/api/tracks', short);
  await s.idle();
  r = await s.api('GET', '/api/state');
  assert.match(r.data.tracks[0].error, /shorter than 5 seconds/);
  assert.equal((await s.api('POST', '/api/tracks', Buffer.alloc(0), { 'X-Filename': 'empty.wav' })).data.error, 'That file is empty.');
  assert.ok(!fs.readdirSync(path.join(s.dataDir, 'incoming')).length, 'no leftover uploads');
  assert.match((await s.api('POST', `/api/tracks/${r.data.tracks[0].id}/master`, { styles: [] })).data.error, /couldn't read|at least one/);
  assert.match((await s.api('PUT', '/api/settings', { target: -3 })).data.error, /-20 to -7/);
  r = await s.api('PUT', '/api/settings', { target: 'louder', ceiling: -0.5 });
  assert.deepEqual(r.data.settings, { target: 'louder', ceiling: -0.5 });
  await s.close();
});

test('a password protects the app; changes need the app\'s header', async () => {
  const s = await start({ env: PW });
  assert.equal((await s.api('GET', '/api/state')).status, 401);
  assert.equal((await s.api('POST', '/api/login', { password: 'nope' })).status, 401);
  assert.equal((await s.api('POST', '/api/login', { password: PW.SHEEN_PASSWORD }, { 'X-Sheen': '0' })).status, 403);
  assert.equal((await s.api('POST', '/api/login', { password: PW.SHEEN_PASSWORD })).status, 200);
  const r = await s.api('GET', '/api/state');
  assert.equal(r.status, 200);
  assert.equal(r.data.setup.passwordSet, true);
  assert.equal((await s.api('PUT', '/api/settings', { target: 'gentle' }, { 'X-Sheen': '0' })).status, 403);
  await s.close();
});

test('without a password, only this computer gets in', async () => {
  const s = await start();
  assert.equal((await s.api('GET', '/api/state', undefined, { 'X-Forwarded-For': '203.0.113.9' })).status, 401);
  assert.equal((await s.api('GET', '/api/state')).status, 200);
  await s.close();
});

test('only the app\'s own files are served', () => {
  assert.ok(staticFile('/app/'));
  assert.equal(staticFile('/../server.mjs'), null);
  assert.equal(staticFile('/data/sheen.json'), null);
  assert.equal(staticFile('/.git/config'), null);
});
