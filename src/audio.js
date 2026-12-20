// Audio through ffmpeg: what a file is, its loudness and peaks, its samples for analysis,
// and writing WAV and MP3 files.
import { spawn } from 'node:child_process';

export function run(bin, args, { timeoutMs = 3 * 3600e3, maxOut = 1.5e9 } = {}) {
  return new Promise((resolve, reject) => {
    let p;
    try { p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { return reject(e); }
    const out = [];
    let size = 0;
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.stdout.on('data', (d) => { size += d.length; if (size > maxOut) p.kill('SIGKILL'); else out.push(d); });
    p.stderr.on('data', (d) => { err = (err + d).slice(-20000); });
    p.on('error', (e) => { clearTimeout(timer); reject(e); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve({ out: Buffer.concat(out), err });
      else reject(new Error(`${bin} stopped: ${err.trim().split('\n').slice(-2).join(' ') || `code ${code}`}`));
    });
  });
}

let ffmpegOk;
export async function hasFfmpeg() {
  if (ffmpegOk === undefined) ffmpegOk = await run('ffmpeg', ['-hide_banner', '-version']).then(() => true, () => false);
  return ffmpegOk;
}

/** Length, sample rate and channels. Throws if ffmpeg can't find sound in it. */
export async function probe(file) {
  const { out } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const j = JSON.parse(out.toString('utf8'));
  const a = (j.streams ?? []).find((s) => s.codec_type === 'audio');
  if (!a) throw new Error('There\'s no sound in that file.');
  const duration = Number(j.format?.duration ?? a.duration ?? 0);
  return { duration: Math.round(duration * 1000) / 1000, sampleRate: Number(a.sample_rate) || 44100, channels: Number(a.channels) || 2, codec: a.codec_name ?? '' };
}

/** Integrated loudness (LUFS), loudness range (LU) and true peak (dBTP), as EBU R128 measures them. */
export function parseLoudness(text) {
  const tail = text.slice(text.lastIndexOf('Summary:'));
  const num = (re) => { const m = tail.match(re); return m ? Number(m[1]) : null; };
  const lufs = num(/I:\s+(-?[\d.]+|-inf) LUFS/);
  return { lufs: Number.isFinite(lufs) ? lufs : -70, lra: num(/LRA:\s+(-?[\d.]+) LU/) ?? 0, truePeak: num(/Peak:\s+(-?[\d.]+|-inf) dBFS/) ?? -70 };
}
export async function loudness(file) {
  const { err } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-map', '0:a:0', '-af', 'ebur128=peak=true:framelog=quiet', '-f', 'null', '-']);
  const r = parseLoudness(err);
  return { lufs: round1(r.lufs), lra: round1(r.lra), truePeak: round1(Number.isFinite(r.truePeak) ? r.truePeak : -70) };
}

/** The sound as mono 32-bit floats, for analysis. */
export async function monoSamples(file, rate = 44100) {
  const { out } = await run('ffmpeg', ['-hide_banner', '-v', 'error', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-']);
  return new Float32Array(out.buffer, out.byteOffset, Math.floor(out.length / 4));
}

/** Runs a filter chain on a file and writes the result. */
export async function render(input, output, filters, { sampleRate, format = 'wav32' } = {}) {
  const codec = { wav32: ['-c:a', 'pcm_f32le'], wav24: ['-c:a', 'pcm_s24le'], mp3: ['-c:a', 'libmp3lame', '-b:a', '320k'] }[format];
  const rate = sampleRate ? ['-ar', String(sampleRate)] : [];
  await run('ffmpeg', ['-hide_banner', '-v', 'error', '-y', '-i', input, '-map', '0:a:0', '-map_metadata', '-1', ...(filters ? ['-af', filters] : []), ...rate, ...codec, output]);
}

export const round1 = (n) => Math.round(n * 10) / 10;
