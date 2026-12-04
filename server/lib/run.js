// Run ffmpeg/ffprobe and collect their output.
import { spawn } from 'node:child_process';

export const FFMPEG = process.env.FFMPEG || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE || 'ffprobe';

export function run(cmd, args, { timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`${cmd} timed out`)); }, timeout);
    child.stdout.on('data', d => out.push(d));
    child.stderr.on('data', d => { err += d; if (err.length > 20_000) err = err.slice(-10_000); });
    child.on('error', e => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error(`${cmd} is not installed (brew install ffmpeg)`) : e); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} exited with ${code}: ${err.trim().split('\n').slice(-3).join(' ')}`));
    });
  });
}

let encodersPromise;
/** The H.264 encoder to use when a video has to be converted: the Mac's hardware encoder when present. */
export function videoEncoder() {
  encodersPromise ??= run(FFMPEG, ['-hide_banner', '-encoders'], { timeout: 15_000 })
    .then(b => {
      const list = b.toString();
      if (process.platform === 'darwin' && list.includes('h264_videotoolbox')) return 'h264_videotoolbox';
      return 'libx264';
    })
    .catch(() => 'libx264');
  return encodersPromise;
}
