// Text subtitles (embedded SRT/ASS or .srt files next to the video) converted to WebVTT and cached.
import fs from 'node:fs';
import path from 'node:path';
import { CACHE_DIR } from '../lib/config.js';
import { run, FFMPEG } from '../lib/run.js';

const SUB_DIR = path.join(CACHE_DIR, 'subs');
const inflight = new Map();

/** Old Spanish/European .srt files are often Windows-1252, not UTF-8: tell ffmpeg so accents survive. */
function charsetArgs(file) {
  try {
    const buf = fs.readFileSync(file);
    new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return [];
  } catch {
    return ['-sub_charenc', 'CP1252'];
  }
}

/**
 * @param src { video, mtime, fileId, embeddedIndex } or { external, mtime, fileId, key }
 * @returns path of the cached .vtt file
 */
export function subtitleVtt(src) {
  const key = src.external ? src.key : `e${src.embeddedIndex}`;
  const out = path.join(SUB_DIR, `${src.fileId}-${key}-${Math.round(src.mtime)}.vtt`);
  if (fs.existsSync(out)) return Promise.resolve(out);
  if (inflight.has(out)) return inflight.get(out);
  const job = (async () => {
    fs.mkdirSync(SUB_DIR, { recursive: true });
    const tmp = `${out}.tmp.vtt`;
    const args = src.external
      ? ['-v', 'error', '-y', ...charsetArgs(src.external), '-i', src.external, '-map', '0:s:0', '-f', 'webvtt', tmp]
      : ['-v', 'error', '-y', '-i', src.video, '-map', `0:${src.embeddedIndex}`, '-f', 'webvtt', tmp];
    await run(FFMPEG, args, { timeout: 300_000 });
    fs.renameSync(tmp, out);
    return out;
  })().finally(() => inflight.delete(out));
  inflight.set(out, job);
  return job;
}
