// Tracks, their masters and settings, kept in the data folder:
// sheen.json for the list, and tracks/<id>/ for each track's audio files.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { STYLES, TARGETS } from './analysis.js';

export class InputError extends Error {}
export const AUDIO_TYPES = ['.wav', '.aif', '.aiff', '.flac', '.mp3', '.m4a', '.aac', '.ogg', '.opus'];
export const MAX_UPLOAD = 500 * 1048576;
export const MAX_MINUTES = 20;
const newId = () => crypto.randomBytes(6).toString('hex');
const line = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

export const DEFAULTS = { target: 'streaming', ceiling: -1 };

export function writeJson(file, data, mode) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data), mode ? { mode } : undefined);
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}

/** The loudness a target name or number stands for, in LUFS. */
export function targetLufs(t) {
  if (TARGETS[t]) return TARGETS[t].lufs;
  const n = Number(t);
  if (!Number.isFinite(n) || n < -20 || n > -7) throw new InputError('Choose a loudness from -20 to -7 LUFS.');
  return Math.round(n * 10) / 10;
}

export class Store {
  constructor(dir, { now = () => Date.now() } = {}) {
    this.dir = dir;
    this.now = now;
    this.tracksDir = path.join(dir, 'tracks');
    fs.mkdirSync(this.tracksDir, { recursive: true });
    this.file = path.join(dir, 'sheen.json');
    const d = readJson(this.file, {});
    this.tracks = d.tracks ?? [];
    this.settings = { ...DEFAULTS, ...d.settings };
    // Work that was going when Sheen stopped starts again.
    for (const t of this.tracks) if (['analysing', 'mastering'].includes(t.status)) t.status = 'queued';
  }
  save() { writeJson(this.file, { tracks: this.tracks, settings: this.settings }); }
  iso() { return new Date(this.now()).toISOString(); }
  folder(t) { return path.join(this.tracksDir, t.id); }

  track(id) {
    const t = this.tracks.find((x) => x.id === id);
    if (!t) throw new InputError('That track isn\'t here any more.');
    return t;
  }
  /** A safe display name from an uploaded file's name. */
  static cleanName(fileName) {
    const base = path.basename(String(fileName ?? '')).replace(/\.[A-Za-z0-9]{1,5}$/, '');
    return line(base, 120) || 'Untitled';
  }
  static extOf(fileName) {
    const ext = path.extname(String(fileName ?? '')).toLowerCase();
    if (!AUDIO_TYPES.includes(ext)) throw new InputError('Sheen takes WAV, AIFF, FLAC, MP3, M4A, AAC, OGG and Opus files. Upload the mix as WAV if you can.');
    return ext;
  }
  /** Adds a track whose file is already at tmpFile. */
  addTrack(fileName, tmpFile, size) {
    const ext = Store.extOf(fileName);
    if (this.tracks.length >= 1000) throw new InputError('Sheen holds up to 1,000 tracks. Delete some first.');
    const t = { id: newId(), name: Store.cleanName(fileName), file: `original${ext}`, size, createdAt: this.iso(), status: 'queued', progress: null, error: null, info: null, analysis: null, reference: null, target: this.settings.target, ceiling: this.settings.ceiling, styles: Object.keys(STYLES), masters: {}, masteredAt: null };
    fs.mkdirSync(this.folder(t), { recursive: true });
    fs.renameSync(tmpFile, path.join(this.folder(t), t.file));
    this.tracks.unshift(t);
    this.save();
    return t;
  }
  rename(id, name) {
    const t = this.track(id);
    const n = line(name, 120);
    if (!n) throw new InputError('Give the track a name.');
    t.name = n;
    this.save();
    return t;
  }
  deleteTrack(id) {
    const t = this.track(id);
    if (['analysing', 'mastering'].includes(t.status)) throw new InputError('Sheen is working on this track. Delete it when it\'s done.');
    fs.rmSync(this.folder(t), { recursive: true, force: true });
    this.tracks = this.tracks.filter((x) => x !== t);
    this.save();
  }
  /** Asks for new masters with these choices. They're made in the background. */
  requestMasters(id, { styles, target, ceiling } = {}) {
    const t = this.track(id);
    if (['analysing', 'mastering', 'queued'].includes(t.status)) throw new InputError('Sheen is already working on this track.');
    if (t.status === 'failed' && !t.analysis) throw new InputError('Sheen couldn\'t read this file, so it can\'t master it. Try uploading it as WAV.');
    if (styles !== undefined) {
      if (!Array.isArray(styles) || !styles.length || styles.some((s) => !STYLES[s])) throw new InputError('Choose at least one style.');
      t.styles = Object.keys(STYLES).filter((s) => styles.includes(s));
    }
    if (target !== undefined) { targetLufs(target); t.target = TARGETS[target] ? target : targetLufs(target); }
    if (ceiling !== undefined) {
      const c = Number(ceiling);
      if (!Number.isFinite(c) || c < -3 || c > -0.1) throw new InputError('The peak ceiling is from -3 to -0.1 dBTP.');
      t.ceiling = Math.round(c * 10) / 10;
    }
    t.status = 'queued';
    t.error = null;
    this.save();
    return t;
  }
  setReference(id, fileName, tmpFile) {
    const t = this.track(id);
    if (['analysing', 'mastering'].includes(t.status)) throw new InputError('Sheen is working on this track. Add the reference when it\'s done.');
    const ext = Store.extOf(fileName);
    const dir = this.folder(t);
    if (t.reference) fs.rmSync(path.join(dir, t.reference.file), { force: true });
    fs.renameSync(tmpFile, path.join(dir, `reference${ext}`));
    t.reference = { name: Store.cleanName(fileName), file: `reference${ext}`, levels: null, lufs: null };
    this.save();
    return t;
  }
  clearReference(id) {
    const t = this.track(id);
    if (t.reference) fs.rmSync(path.join(this.folder(t), t.reference.file), { force: true });
    t.reference = null;
    this.save();
    return t;
  }
  setSettings(input = {}) {
    if (input.target !== undefined) { targetLufs(input.target); this.settings.target = TARGETS[input.target] ? input.target : targetLufs(input.target); }
    if (input.ceiling !== undefined) {
      const c = Number(input.ceiling);
      if (!Number.isFinite(c) || c < -3 || c > -0.1) throw new InputError('The peak ceiling is from -3 to -0.1 dBTP.');
      this.settings.ceiling = Math.round(c * 10) / 10;
    }
    this.save();
  }
  /** What the app sees of a track: no file paths. */
  view(t) {
    const masters = {};
    for (const [s, m] of Object.entries(t.masters)) masters[s] = { lufs: m.lufs, truePeak: m.truePeak, lra: m.lra, peaks: m.peaks, gains: m.gains, bytes: m.bytes, target: m.target, ceiling: m.ceiling };
    return { id: t.id, name: t.name, size: t.size, createdAt: t.createdAt, status: t.status, progress: t.progress, error: t.error, info: t.info, analysis: t.analysis && { lufs: t.analysis.lufs, truePeak: t.analysis.truePeak, lra: t.analysis.lra, levels: t.analysis.levels, peaks: t.analysis.peaks }, reference: t.reference && { name: t.reference.name, lufs: t.reference.lufs }, target: t.target, ceiling: t.ceiling, styles: t.styles, masters, masteredAt: t.masteredAt };
  }
}
