// Works through the tracks waiting to be mastered, one at a time: reads and measures the mix
// (and the reference track, if there is one), then makes each chosen style.
import fs from 'node:fs';
import path from 'node:path';
import { probe, loudness, monoSamples, render } from './audio.js';
import { bandLevels, peaks, STYLES } from './analysis.js';
import { masterStyle } from './master.js';
import { targetLufs, MAX_MINUTES } from './store.js';

export async function analyse(file) {
  const info = await probe(file);
  if (info.duration < 5) throw new Error('That\'s shorter than 5 seconds, too short to master.');
  if (info.duration > MAX_MINUTES * 60) throw new Error(`That's longer than ${MAX_MINUTES} minutes. Sheen masters one song at a time.`);
  const loud = await loudness(file);
  if (loud.lufs < -60) throw new Error('That file is silent, or nearly.');
  const levels = bandLevels(await monoSamples(file, 44100));
  const outline = peaks(await monoSamples(file, 8000));
  return { info, analysis: { ...loud, levels, peaks: outline } };
}

export class Worker {
  constructor(store, { log = console.log } = {}) {
    this.store = store;
    this.log = log;
    this.busy = null;
    this.idle = Promise.resolve();
  }
  /** Starts work if there's work and nothing is running. Returns a promise that settles when the queue is empty. */
  kick() {
    if (this.busy) return this.busy;
    const next = this.store.tracks.slice().reverse().find((t) => t.status === 'queued');
    if (!next) return Promise.resolve();
    this.busy = this.process(next).catch((e) => this.log(e)).finally(() => { this.busy = null; }).then(() => this.kick());
    return this.busy;
  }
  async process(t) {
    const s = this.store;
    const dir = s.folder(t);
    const src = path.join(dir, t.file);
    const step = (progress, status = 'mastering') => { t.status = status; t.progress = progress; s.save(); };
    try {
      if (!t.analysis) {
        step({ step: 'Listening to your mix' }, 'analysing');
        const { info, analysis } = await analyse(src);
        t.info = info;
        t.analysis = analysis;
        await render(src, path.join(dir, 'original.mp3'), null, { format: 'mp3' });
      }
      if (t.reference && !t.reference.levels) {
        step({ step: 'Listening to your reference track' }, 'analysing');
        const ref = await analyse(path.join(dir, t.reference.file));
        t.reference.levels = ref.analysis.levels;
        t.reference.lufs = ref.analysis.lufs;
      }
      const target = targetLufs(t.target);
      const sampleRate = Math.min(96000, Math.max(44100, t.info.sampleRate));
      const styles = t.styles.filter((x) => STYLES[x]);
      const made = {};
      for (let i = 0; i < styles.length; i++) {
        const style = styles[i];
        step({ step: `Mastering ${STYLES[style].label}`, done: i, total: styles.length });
        made[style] = await masterStyle(src, dir, `master-${style}`, { style, levels: t.analysis.levels, lufsIn: t.analysis.lufs, reference: t.reference?.levels ?? null, target, ceiling: t.ceiling, sampleRate });
      }
      for (const old of Object.keys(t.masters)) if (!made[old]) for (const ext of ['wav', 'mp3']) fs.rmSync(path.join(dir, `master-${old}.${ext}`), { force: true });
      t.masters = made;
      t.masteredAt = s.iso();
      t.progress = null;
      t.status = 'ready';
      s.save();
    } catch (e) {
      t.status = 'failed';
      t.progress = null;
      t.error = /ffmpeg|ffprobe|Invalid data|moov/.test(e.message) ? 'Sheen couldn\'t read this file. Export the mix as WAV and try again.' : e.message;
      if (e.code === 'ENOENT') t.error = 'Sheen needs ffmpeg on the computer it runs on. See the README.';
      s.save();
    }
  }
}
