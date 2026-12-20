// Runs Sheen.
//   /app/   the app: upload a mix, compare masters, download WAV and MP3
// Settings:
//   PORT, HOST           where to listen (default 127.0.0.1:8080; set HOST=0.0.0.0 on a server)
//   SHEEN_PASSWORD       your password (needed when not on your own computer)
//   SHEEN_DATA_DIR       where tracks and masters are kept (default ./data)
//   SHEEN_TRUST_PROXY    set to 1 behind a proxy such as Render's
//   SHEEN_SECRET         signs sign-in cookies (made and kept in the data folder if not set)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { Store, InputError, MAX_UPLOAD, AUDIO_TYPES } from './src/store.js';
import { Worker } from './src/worker.js';
import { STYLES, TARGETS, BANDS } from './src/analysis.js';
import { hasFfmpeg } from './src/audio.js';
import { sameText, loadSecret, sessions, readCookie, sessionCookie, limiter, COOKIE } from './src/auth.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const SITE = path.join(here, 'site');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.json': 'application/json; charset=utf-8', '.mp3': 'audio/mpeg', '.wav': 'audio/wav' };
const CSP = "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const LOOPBACK = (ip) => ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
const ID = '([a-f0-9]{12})';

export function staticFile(urlPath) {
  let rel;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  if (rel.endsWith('/')) rel += 'index.html';
  const parts = rel.split('/').filter(Boolean);
  if (!parts.length || !['app', 'demo', 'fonts', 'logo.svg', 'logo-on-light.svg', 'favicon.svg', 'index.html', 'docs.css', 'example.png'].includes(parts[0])) return null;
  if (parts.some((p) => p === '..' || p.startsWith('.'))) return null;
  const file = path.join(SITE, ...parts);
  return file.startsWith(SITE + path.sep) ? file : null;
}

/** Sends a file, with support for Range requests so the player can jump around. */
function sendFile(req, res, file, headers = {}) {
  const size = fs.statSync(file).size;
  const base = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff', ...headers };
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : size - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : size - 1;
    start = Math.max(0, start); end = Math.min(size - 1, end);
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...base, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

export function createServer({ env = process.env, dataDir, log = console.log, now = () => Date.now() } = {}) {
  const dir = dataDir ?? env.SHEEN_DATA_DIR ?? path.join(here, 'data');
  const store = new Store(dir, { now });
  const worker = new Worker(store, { log });
  const password = env.SHEEN_PASSWORD || '';
  const trustProxy = env.SHEEN_TRUST_PROXY === '1';
  const auth = sessions(loadSecret(env, dir), { now });
  const version = crypto.createHash('sha256').update(password).digest('hex').slice(0, 12);
  const loginLimit = limiter({ max: 10, windowMs: 15 * 60e3, now });
  const incoming = path.join(dir, 'incoming');
  fs.rmSync(incoming, { recursive: true, force: true }); // uploads that never finished
  fs.mkdirSync(incoming, { recursive: true });

  const send = (res, status, data, extra = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra });
    res.end(JSON.stringify(data));
  };
  const redirect = (res, to) => { res.writeHead(302, { Location: to, 'Cache-Control': 'no-store' }); res.end(); };
  const remoteOf = (req) => (trustProxy ? String(req.headers['x-forwarded-for'] || '').split(',').pop().trim() || req.socket.remoteAddress : req.socket.remoteAddress);
  const signedIn = (req) => {
    const s = auth.read(readCookie(req.headers.cookie, COOKIE));
    if (s?.who === 'owner' && password && s.version === version) return true;
    return !password && LOOPBACK(remoteOf(req)) && !(req.headers['x-forwarded-for'] && !trustProxy);
  };
  async function readJson(req) {
    const chunks = [];
    let total = 0;
    for await (const c of req) { total += c.length; if (total > 100000) throw new InputError('That\'s too big.'); chunks.push(c); }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { throw new InputError("The request isn't valid JSON."); }
  }
  /** Streams an upload to a file in the incoming folder. Returns its path and size. */
  async function receive(req) {
    const declared = Number(req.headers['content-length'] ?? 0);
    if (declared > MAX_UPLOAD) throw new InputError('Files can be up to 500 MB.');
    const tmp = path.join(incoming, crypto.randomBytes(8).toString('hex'));
    let size = 0;
    const cap = new Transform({ transform(chunk, _e, cb) { size += chunk.length; cb(size > MAX_UPLOAD ? new InputError('Files can be up to 500 MB.') : null, chunk); } });
    try { await pipeline(req, cap, fs.createWriteStream(tmp, { mode: 0o600 })); } catch (e) { fs.rmSync(tmp, { force: true }); throw e instanceof InputError ? e : new InputError('The upload stopped before it finished. Try again.'); }
    if (!size) { fs.rmSync(tmp, { force: true }); throw new InputError('That file is empty.'); }
    return { tmp, size };
  }
  const fileName = (req) => { try { return decodeURIComponent(String(req.headers['x-filename'] ?? '')); } catch { throw new InputError('That file name can\'t be read.'); } };

  const state = async () => ({
    tracks: store.tracks.map((t) => store.view(t)),
    settings: store.settings,
    styles: Object.fromEntries(Object.entries(STYLES).map(([k, v]) => [k, { label: v.label, about: v.about }])),
    targets: TARGETS,
    bands: BANDS,
    setup: { passwordSet: Boolean(password), ffmpeg: await hasFfmpeg(), maxUpload: MAX_UPLOAD, types: AUDIO_TYPES },
  });

  async function routes(req, res, url) {
    const method = req.method;
    const route = url.pathname.replace(/\/+$/, '');
    let m;
    if (route === '/api/login' && method === 'POST') {
      if (req.headers['x-sheen'] !== '1') return send(res, 403, { error: 'Sign in from the app.' });
      if (!loginLimit.take(remoteOf(req))) return send(res, 429, { error: 'Too many tries. Wait 15 minutes and try again.' });
      const b = await readJson(req);
      if (!password || !sameText(String(b.password ?? ''), password)) return send(res, 401, { error: password ? 'That password isn\'t right.' : 'Set SHEEN_PASSWORD to sign in from another computer.' });
      return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(auth.make('owner', version), { secure: trustProxy || req.socket.encrypted, days: 30 }) });
    }
    if (route === '/api/logout' && method === 'POST') return send(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', {}) });
    if (!signedIn(req)) return send(res, 401, { error: 'Please sign in.', passwordSet: Boolean(password) });
    if (method !== 'GET' && method !== 'HEAD' && req.headers['x-sheen'] !== '1') return send(res, 403, { error: 'Changes must come from the app.' });
    const ok = async (status = 200, extra = {}) => send(res, status, { ...(await state()), ...extra });

    if (route === '/api/state' && method === 'GET') return ok();
    if (route === '/api/settings' && method === 'PUT') { store.setSettings(await readJson(req)); return ok(); }
    if (route === '/api/tracks' && method === 'POST') {
      const name = fileName(req);
      Store.extOf(name);
      const { tmp, size } = await receive(req);
      let t;
      try { t = store.addTrack(name, tmp, size); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
      worker.kick();
      return ok(201, { id: t.id });
    }
    if ((m = route.match(new RegExp(`^/api/tracks/${ID}$`)))) {
      if (method === 'PUT') { store.rename(m[1], (await readJson(req)).name); return ok(); }
      if (method === 'DELETE') { store.deleteTrack(m[1]); return ok(); }
    }
    if ((m = route.match(new RegExp(`^/api/tracks/${ID}/master$`))) && method === 'POST') { store.requestMasters(m[1], await readJson(req)); worker.kick(); return ok(); }
    if ((m = route.match(new RegExp(`^/api/tracks/${ID}/reference$`)))) {
      if (method === 'POST') {
        const name = fileName(req);
        Store.extOf(name);
        store.track(m[1]);
        const { tmp } = await receive(req);
        try { store.setReference(m[1], name, tmp); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
        return ok();
      }
      if (method === 'DELETE') { store.clearReference(m[1]); return ok(); }
    }
    // Listening: the original as MP3, or a master as MP3.
    if ((m = route.match(new RegExp(`^/api/tracks/${ID}/listen/(original|${Object.keys(STYLES).join('|')})$`))) && (method === 'GET' || method === 'HEAD')) {
      const t = store.track(m[1]);
      const f = path.join(store.folder(t), m[2] === 'original' ? 'original.mp3' : `master-${m[2]}.mp3`);
      if ((m[2] !== 'original' && !t.masters[m[2]]) || !fs.existsSync(f)) return send(res, 404, { error: 'That isn\'t ready yet.' });
      return sendFile(req, res, f, { 'Content-Type': 'audio/mpeg' });
    }
    // Downloads: a master as WAV or MP3, named after the track and style.
    if ((m = route.match(new RegExp(`^/api/tracks/${ID}/download/(${Object.keys(STYLES).join('|')})\\.(wav|mp3)$`))) && method === 'GET') {
      const t = store.track(m[1]);
      if (!t.masters[m[2]]) return send(res, 404, { error: 'That master isn\'t ready yet.' });
      const name = `${t.name} (master, ${STYLES[m[2]].label.toLowerCase()}).${m[3]}`;
      return sendFile(req, res, path.join(store.folder(t), `master-${m[2]}.${m[3]}`), { 'Content-Type': TYPES[`.${m[3]}`], 'Content-Disposition': `attachment; filename="${name.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(name)}` });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname === '/health') return send(res, 200, { ok: true });
      if (url.pathname.startsWith('/api/')) return await routes(req, res, url);
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }); return res.end(); }
      if (url.pathname === '/' || url.pathname === '/app') return redirect(res, '/app/');
      const file = staticFile(url.pathname);
      if (!file || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found.'); }
      const headers = { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Referrer-Policy': 'no-referrer' };
      if (file.endsWith('.html')) headers['Content-Security-Policy'] = CSP;
      sendFile(req, res, file, headers);
    } catch (e) {
      const status = e instanceof InputError ? 400 : 500;
      if (status === 500) log(e);
      if (res.headersSent) return res.end();
      send(res, status, { error: status === 500 ? 'Something went wrong.' : e.message });
    }
  });
  // Uploads can be big and slow: give them time.
  server.requestTimeout = 60 * 60e3;
  Object.assign(server, { store, worker, password });
  worker.kick();
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8080;
  let server;
  try { server = createServer(); } catch (e) { console.error(e.message); process.exit(1); }
  server.listen(port, process.env.HOST || '127.0.0.1', async () => {
    console.log(`Sheen is running at http://localhost:${port}/app/`);
    if (!server.password) console.log('  No SHEEN_PASSWORD set, so it only works from this computer.');
    if (!(await hasFfmpeg())) console.log('  ffmpeg isn\'t installed. Sheen needs it to read and master audio: see the README.');
  });
  process.on('SIGTERM', () => process.exit(0));
  process.on('SIGINT', () => process.exit(0));
}
