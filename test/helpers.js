import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { run } from '../src/audio.js';
import { createServer } from '../server.mjs';

export const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sheen-'));

/** A short, quiet, dull "mix": pink noise, a bass note and a tone, with the top end rolled off. */
export async function makeMix(file, { seconds = 10, rate = 44100, volume = -6, lowpass = 6000 } = {}) {
  await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `anoisesrc=color=pink:amplitude=0.15:duration=${seconds}:seed=7`, '-f', 'lavfi', '-i', `sine=frequency=55:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=frequency=330:duration=${seconds}`,
    '-filter_complex', `[0][1][2]amix=inputs=3:weights=1 0.6 0.3,lowpass=f=${lowpass},volume=${volume}dB,aformat=channel_layouts=stereo`, '-ar', String(rate), file]);
  return file;
}
/** A bright "reference": white noise with little low end. */
export async function makeBright(file, seconds = 8) {
  await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-f', 'lavfi', '-i', `anoisesrc=color=white:amplitude=0.2:duration=${seconds}:seed=3`, '-af', 'highpass=f=300,aformat=channel_layouts=stereo', '-ar', '44100', file]);
  return file;
}

export async function start({ env = {} } = {}) {
  const dataDir = tmpDir();
  const server = createServer({ env, dataDir, log: () => {} });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  let cookie = '';
  async function api(method, url, body, headers = {}) {
    const raw = Buffer.isBuffer(body);
    const res = await fetch(base + url, {
      method, redirect: 'manual',
      headers: { 'X-Sheen': '1', ...(body !== undefined ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  const upload = (url, file, name = path.basename(file)) => api('POST', url, fs.readFileSync(file), { 'X-Filename': encodeURIComponent(name) });
  const idle = async () => { while (server.worker.busy) await server.worker.busy; };
  const close = async () => { await idle(); await new Promise((r) => { server.close(r); server.closeAllConnections(); }); fs.rmSync(dataDir, { recursive: true, force: true }); };
  return { server, base, api, upload, idle, dataDir, close };
}
