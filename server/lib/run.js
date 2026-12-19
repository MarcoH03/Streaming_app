// Run ffmpeg/ffprobe and collect their output.
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// ffmpeg/ffprobe: an FFMPEG/FFPROBE environment variable, else server/bin/ (where the macOS setup script
// puts them), else whatever is installed on the system (Homebrew, apt…).
const BIN_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin');
const local = name => (existsSync(path.join(BIN_DIR, name)) ? path.join(BIN_DIR, name) : null);

export const FFMPEG = process.env.FFMPEG || local('ffmpeg') || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE || local('ffprobe') || 'ffprobe';

export function run(cmd, args, { timeout = 120_000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out = [];
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error(`${cmd} timed out`)); }, timeout);
    child.stdout.on('data', d => out.push(d));
    child.stderr.on('data', d => { err += d; if (err.length > 20_000) err = err.slice(-10_000); });
    child.on('error', e => { clearTimeout(timer); reject(e.code === 'ENOENT' ? new Error(`${path.basename(cmd)} is missing: run “Set Up Home Cinema.command”`) : e); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(`${cmd} exited with ${code}: ${err.trim().split('\n').slice(-3).join(' ')}`));
    });
  });
}

let encodersPromise;
/** The H.264 encoder to use when a video has to be converted: the Mac's hardware encoder when present. */
// Hardware encoders can fail on some videos (VideoToolbox: "Generic error in an external library"). Each
// failure makes the stream retry in software; after two, software is used for the rest of the run.
let hardwareFailures = 0;
export const hardwareFailed = () => { hardwareFailures++; };
export const usingHardware = enc => enc !== 'libx264';

export function videoEncoder() {
  if (hardwareFailures >= 2) return Promise.resolve('libx264');
  if (process.env.HC_VIDEO_ENCODER) return Promise.resolve(process.env.HC_VIDEO_ENCODER); // e.g. libx264 to never use the hardware
  encodersPromise ??= run(FFMPEG, ['-hide_banner', '-encoders'], { timeout: 15_000 })
    .then(b => {
      const list = b.toString();
      if (process.platform === 'darwin' && list.includes('h264_videotoolbox')) return 'h264_videotoolbox';
      return 'libx264';
    })
    .catch(() => 'libx264');
  return encodersPromise;
}
