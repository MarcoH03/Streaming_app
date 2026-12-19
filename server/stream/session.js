// HLS sessions: one ffmpeg process per player that writes 4-second segments into a temp folder.
// Seeking past what's been produced starts a new session at that time (the app handles that).
// ffmpeg slows to the viewer's pace when far ahead, and old segments are deleted, so a 2-hour
// Blu-ray never fills your disk.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { CACHE_DIR } from '../lib/config.js';
import { run, FFMPEG, FFPROBE, videoEncoder, usingHardware, hardwareFailed } from '../lib/run.js';
import { videoBitrate, BOOST_FILTER } from './plan.js';

const HLS_DIR = path.join(CACHE_DIR, 'hls');
// Converted streams use short segments so a phone can start after a couple of seconds of video.
// Copied streams can only be cut at the file's own keyframes (often every ~10 s), so a longer target is fine.
const SEGMENT_COPY = 4;
const SEGMENT_CONVERT = 2;
// HLS says a playlist's target duration (the longest segment) must never change, and Apple's player
// stops when it does. ffmpeg raises it as longer segments appear (a film opening with quick cuts starts
// at 5 and later needs 10), so the playlist always announces a fixed, generous value instead.
const TARGET_COPY = 15;         // copied segments end on the file's keyframes: up to ~4 s + one keyframe gap
const TARGET_CONVERT = 3;
// How far ffmpeg may run ahead of the viewer. Past AHEAD_FREE it is slowed to about the viewer's pace
// rather than stopped: a growing playlist that stops changing looks dead to Apple's player (after ~1.5
// target durations), which then never looks at it again and freezes once it has played what it had.
const AHEAD_FREE = Number(process.env.HC_AHEAD_FREE) || 300;    // full speed up to 5 min ahead…
const AHEAD_MAX = Number(process.env.HC_AHEAD_MAX) || 1800;     // …then one piece at a time; while the video is
                                                                //    paused, no further than 30 min ahead
const KEEP_BEHIND = 600;        // delete segments more than 10 min behind
// A phone that shows something else for a while (an alarm, a call, the lock screen) stops checking in.
// Its stream is paused after a minute without contact and only ended after 15, so it can carry on.
const QUIET_MS = 60_000;
const IDLE_MS = 15 * 60_000;

const sessions = new Map();

fs.rmSync(HLS_DIR, { recursive: true, force: true });

/** Timestamp of the last keyframe at or before `t`, so a copied stream starts exactly where we say. */
async function keyframeBefore(file, streamIndex, t) {
  const from = Math.max(0, t - 30);
  try {
    const out = (await run(FFPROBE, [
      '-v', 'error', '-select_streams', String(streamIndex), '-read_intervals', `${from}%${t + 0.05}`,
      '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', file,
    ], { timeout: 20_000 })).toString();
    let best = null;
    for (const line of out.split('\n')) {
      const [pts, flags] = line.split(',');
      const x = Number(pts);
      if (flags?.includes('K') && Number.isFinite(x) && x <= t + 0.05 && (best === null || x > best)) best = x;
    }
    return best;
  } catch { return null; }
}

async function buildArgs({ file, probe, plan, start, dir, segment }) {
  const v = probe.video;
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
  if (start > 0) args.push('-ss', start.toFixed(3));
  args.push('-i', file);
  // Starting mid-file with the picture copied, ffmpeg can only begin at a keyframe, often seconds
  // before the time asked for: keep the file's own timestamps so we can read where it really begins
  // (otherwise subtitles run ahead). Converted streams start on the exact frame and don't need this.
  if (start > 0 && plan.copyVideo) args.push('-copyts', ...(plan.ts ? ['-muxdelay', '0', '-muxpreload', '0'] : []));

  if (v) {
    if (plan.copyVideo) {
      args.push('-map', `0:${v.index}`, '-c:v', 'copy');
      if (v.codec === 'hevc') args.push('-tag:v', 'hvc1');
    } else {
      const filters = [];
      if (v.interlaced) filters.push('yadif');
      // The compatible version is kept at 720p so the Mac's processor keeps up without the hardware encoder.
      const maxH = plan.compat ? Math.min(plan.target?.height || 720, 720) : plan.target?.height || 1080;
      filters.push(`scale=-2:'min(ih,${maxH})'`, 'format=yuv420p');
      if (plan.burnIndex !== null) {
        // Picture subtitles (Blu-ray PGS / DVD) drawn onto the video, scaled to the video's size.
        args.push('-filter_complex', `[0:${plan.burnIndex}]scale=${v.width}:${v.height}[s];[0:${v.index}][s]overlay=eof_action=pass,${filters.join(',')}[v]`, '-map', '[v]');
      } else {
        args.push('-map', `0:${v.index}`, '-vf', filters.join(','));
      }
      const br = plan.videoBitrate || videoBitrate(probe, plan);
      const enc = plan.compat || plan.software ? 'libx264' : await videoEncoder();
      plan.encoder = enc;
      if (plan.compat) {
        // Plain x264 output: the most widely decodable H.264 there is.
        args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-maxrate', String(br), '-bufsize', String(br * 2), '-profile:v', 'high', '-level:v', '4.0', '-pix_fmt', 'yuv420p');
      } else if (usingHardware(enc)) args.push('-c:v', enc, '-b:v', String(br), '-maxrate', String(br * 1.5), '-profile:v', 'high');
      else args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-maxrate', String(br), '-bufsize', String(br * 2), '-profile:v', 'high');
      args.push('-force_key_frames', `expr:gte(t,n_forced*${segment})`);
    }
  }
  if (plan.audio) {
    args.push('-map', `0:${plan.audio.index}`);
    if (plan.copyAudio) args.push('-c:a', 'copy');
    else if (plan.boost) args.push('-af', BOOST_FILTER, '-c:a', 'aac', '-b:a', '192k', '-ac', '2');
    else if (plan.stereo) args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2');
    else args.push('-c:a', 'aac', '-b:a', plan.audio.channels > 2 ? '384k' : '192k', '-ac', String(Math.min(plan.audio.channels || 2, 6)));
  }
  args.push(
    '-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1', '-max_muxing_queue_size', '4096',
    '-f', 'hls', '-hls_time', String(segment), '-hls_list_size', '0', '-hls_playlist_type', 'event',
    // Apple's own player gets MPEG-TS pieces, the original HLS format every iPhone and iPad plays.
    // fMP4 is kept for HEVC (Apple requires it) and for the app's own player in other browsers.
    ...(plan.ts ? ['-hls_segment_type', 'mpegts'] : ['-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', 'init.mp4']),
    '-hls_flags', 'independent_segments+temp_file',
    '-hls_segment_filename', path.join(dir, plan.ts ? 'seg%05d.ts' : 'seg%05d.m4s'),
    path.join(dir, 'index.m3u8'),
  );
  return args;
}

/** Earliest timestamp in the first piece of a session (seconds in the file's own timeline). */
async function firstPieceStart(dir, ts) {
  let probeFile = path.join(dir, 'seg00000.ts');
  try {
    if (!ts) {
      // An fMP4 piece can't be read without its init part in front of it.
      probeFile = path.join(dir, 'first-probe.mp4');
      fs.writeFileSync(probeFile, Buffer.concat([fs.readFileSync(path.join(dir, 'init.mp4')), fs.readFileSync(path.join(dir, 'seg00000.m4s'))]));
    }
    const out = (await run(FFPROBE, ['-v', 'error', '-show_entries', 'stream=start_time', '-of', 'csv=p=0', probeFile], { timeout: 15_000 })).toString();
    const starts = out.split('\n').map(Number).filter(x => Number.isFinite(x) && x > 0);
    return starts.length ? Math.min(...starts) : null;
  } catch {
    return null;
  } finally {
    if (!ts) fs.rm(probeFile, { force: true }, () => {});
  }
}

const segCount = playlist => (playlist.match(/#EXTINF/g) || []).length;

/**
 * Players treat a growing playlist like live TV and want at least three target durations of video
 * listed before they start (Apple's rule; Chrome's built-in player fails with fewer). Wait for that.
 */
async function waitForSegments(s, timeout = 60_000) {
  const t0 = Date.now();
  const need = 3 * s.target + 1;
  while (Date.now() - t0 < timeout) {
    if (s.error) throw new Error(s.error);
    try {
      const pl = fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8');
      const listed = [...pl.matchAll(/#EXTINF:([\d.]+)/g)].reduce((a, m) => a + Number(m[1]), 0);
      if (listed >= need || pl.includes('#EXT-X-ENDLIST')) return;
    } catch { /* not written yet */ }
    if (s.done && !s.error) return;
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('The stream took too long to start');
}

/**
 * Start a stream. If ffmpeg fails before producing anything, try again more simply: the software video
 * encoder instead of the Mac's hardware one, then without "Louder dialogue". Each retry is noted in the
 * Terminal; if all fail, one short explanation (not a crash dump).
 */
export async function startSession(opts) {
  const name = path.basename(opts.file);
  let plan = opts.plan;
  for (;;) {
    try {
      return await launch({ ...opts, plan });
    } catch (err) {
      const why = String(err.message || err).replace(/^ffmpeg failed: /, '').replace(/\s*\[out#[\s\S]*$/, '') || 'unknown error';
      if (!plan.copyVideo && usingHardware(plan.encoder || 'libx264') && !plan.software) {
        hardwareFailed();
        console.log(`  ⚠ ${name}: the Mac's video encoder (${plan.encoder}) failed (${why.slice(0, 160)}). Converting in software instead.`);
        plan = { ...plan, software: true };
      } else if (plan.boost) {
        console.log(`  ⚠ ${name}: couldn't make the dialogue louder (${why.slice(0, 160)}). Playing the sound as usual.`);
        plan = { ...plan, boost: false };
      } else {
        const doing = [plan.copyVideo ? 'picture copied' : `picture converted (${plan.encoder || 'libx264'})`, plan.copyAudio ? 'sound copied' : 'sound converted'];
        console.log(`  ⚠ ${name} couldn't be streamed (${doing.join(', ')}): ${why}`);
        const e = new Error(`This video couldn’t be prepared for streaming: ${why}`);
        e.logged = true;
        throw e;
      }
    }
  }
}

async function launch({ fileId, file, probe, plan, start = 0, client = null }) {
  let offset = start;
  let seekTo = start;
  if (start > 0 && plan.copyVideo && probe.video) {
    const k = await keyframeBefore(file, probe.video.index, start);
    // ffmpeg quietly seeks ~0.13 s earlier than asked when the video has B-frames, which from a keyframe
    // lands on the one before it (often 10 s back). Asking a little after the keyframe lands on it.
    if (k !== null) { offset = k; seekTo = k + 0.2; }
  }
  // Streams of this file nobody has fetched from for a while (the page was reloaded, the phone lost Wi-Fi):
  // stop them, so they don't slow down the new one. A device actually watching checks in every 5 s.
  for (const o of [...sessions.values()]) if (o.fileId === fileId && Date.now() - o.lastAccess > 20_000) stopSession(o.id);
  const id = crypto.randomBytes(8).toString('hex');
  const dir = path.join(HLS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  const segment = plan.copyVideo ? SEGMENT_COPY : SEGMENT_CONVERT;
  const args = await buildArgs({ file, probe, plan, start: seekTo, dir, segment });
  const proc = spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const s = { id, fileId, dir, proc, offset, lastAccess: Date.now(), lastSeg: 0, segment, startedAt: Date.now(), name: path.basename(file), client, mode: plan.target ? 'convert' : plan.mode,
    target: plan.copyVideo ? TARGET_COPY : TARGET_CONVERT, served: { playlist: 0, init: 0, segments: 0, received: 0 }, paused: false, done: false, error: null, stderr: '' };
  proc.stderr.on('data', d => { s.stderr = (s.stderr + d).slice(-4000); });
  proc.on('error', err => { s.error = err.code === 'ENOENT' ? 'ffmpeg is not installed' : err.message; s.done = true; });
  proc.on('close', code => {
    s.done = true;
    if (code && !s.killed) s.error = `ffmpeg failed: ${s.stderr.trim().split('\n').slice(-2).join(' ') || `exit ${code}`}`;
  });
  sessions.set(id, s);
  try {
    await waitForSegments(s);
  } catch (err) {
    stopSession(id);
    throw err;
  }
  if (offset > 0 && plan.copyVideo) {
    // The player's clock starts at 0 where the first piece starts: that moment in the file is the offset.
    const real = await firstPieceStart(dir, plan.ts);
    if (real !== null) offset = Math.max(0, real - (probe.startTime || 0));
    s.offset = offset;
  }
  const what = plan.target ? `convert to ${plan.target.height}p ${(plan.target.bitrate / 1e6).toFixed(1)} Mbps` : plan.mode;
  s.plan = plan;
  console.log(`  ▶ ${path.basename(file)} — ${what}, ready in ${((Date.now() - s.startedAt) / 1000).toFixed(1)} s`);
  return { id, offset, mode: plan.mode, url: `/stream/${id}/index.m3u8` };
}

export function stopSession(id) {
  const s = sessions.get(id);
  if (!s) return;
  sessions.delete(id);
  s.killed = true;
  if (!s.done) { try { s.proc.kill('SIGCONT'); s.proc.kill('SIGKILL'); } catch { /* already gone */ } }
  fs.rm(s.dir, { recursive: true, force: true }, () => {});
}

/** Keeps a session alive and says which part (seconds from the session start) can be played right now. */
export function touchSession(id, info = {}) {
  const s = sessions.get(id);
  if (!s) return { alive: false };
  s.lastAccess = Date.now();
  if (typeof info.playing === 'boolean') s.viewerPlaying = info.playing;
  let durations = [];
  try {
    durations = [...fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8').matchAll(/#EXTINF:([\d.]+)/g)].map(m => Number(m[1]));
  } catch { /* not written yet */ }
  const firstKept = Math.max(0, s.lastSeg - Math.round(KEEP_BEHIND / s.segment));
  const sum = arr => arr.reduce((a, b) => a + b, 0);
  return { alive: true, from: sum(durations.slice(0, firstKept)), to: sum(durations), done: s.done && !s.error, served: s.served.segments, received: s.served.received };
}

/** Serve index.m3u8 / init.mp4 / segNNNNN.m4s of a session. Returns false if not found. */
export function serveSessionFile(id, name, res) {
  const s = sessions.get(id);
  if (!s || !/^(index\.m3u8|init\.mp4|seg\d{5}\.(?:m4s|ts))$/.test(name)) return false;
  s.lastAccess = Date.now();
  const file = path.join(s.dir, name);
  if (name === 'index.m3u8') {
    let pl;
    try { pl = fs.readFileSync(file, 'utf8'); } catch { return false; }
    s.served.playlist++;
    const longest = Math.max(0, ...[...pl.matchAll(/#EXTINF:([\d.]+)/g)].map(x => Math.round(Number(x[1]))));
    s.target = Math.max(s.target, longest);
    pl = pl.replace(/#EXT-X-TARGETDURATION:\d+/, `#EXT-X-TARGETDURATION:${s.target}`);
    // Start at the beginning of the playlist, not at the "live" edge, while it's still growing.
    pl = pl.replace('#EXTM3U', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0,PRECISE=YES');
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
    res.end(pl);
    return true;
  }
  const m = name.match(/^seg(\d{5})/);
  if (name === 'init.mp4') s.served.init++;
  if (m) {
    s.served.segments++;
    s.lastSeg = Math.max(s.lastSeg, Number(m[1]));
    // Free space behind the viewer.
    const keep = Math.round(KEEP_BEHIND / s.segment);
    const ext = s.plan?.ts ? 'ts' : 'm4s';
    for (let n = s.lastSeg - keep - 20; n < s.lastSeg - keep; n++) {
      if (n >= 0) fs.rm(path.join(s.dir, `seg${String(n).padStart(5, '0')}.${ext}`), { force: true }, () => {});
    }
  }
  let stat;
  try { stat = fs.statSync(file); } catch { return false; }
  res.writeHead(200, {
    'Content-Type': name.endsWith('.ts') ? 'video/mp2t' : name.endsWith('.mp4') || name.endsWith('.m4s') ? 'video/mp4' : 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-store',
  });
  // Pieces fully delivered (not just asked for): on a slow connection the two differ a lot.
  if (m) res.on('finish', () => { s.served.received++; });
  fs.createReadStream(file).pipe(res);
  return true;
}

// Housekeeping: pace ffmpeg and end abandoned sessions.
const durationsOf = playlist => [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].map(m => Number(m[1]));
const pause = s => { if (!s.paused) { s.proc.kill('SIGSTOP'); s.paused = true; } };
const resume = s => { if (s.paused) { s.proc.kill('SIGCONT'); s.paused = false; } };
setInterval(() => {
  const now = Date.now();
  for (const s of sessions.values()) {
    if (now - s.lastAccess > IDLE_MS) { stopSession(s.id); continue; }
    if (s.done) continue;
    if (now - s.lastAccess > QUIET_MS) { pause(s); continue; }
    let d;
    try { d = durationsOf(fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8')); } catch { continue; }
    if (d.length !== s.pieces) { s.pieces = d.length; s.grewAt = now; }
    const produced = d.reduce((a, b) => a + b, 0);
    const watched = d.slice(0, s.lastSeg + 1).reduce((a, b) => a + b, 0);  // up to the last piece the player fetched
    const ahead = produced - watched;
    if (ahead < AHEAD_FREE) resume(s);
    // Paused for a long time: stop at the limit. (The player restarts the stream when you press play again.)
    else if (s.viewerPlaying === false && ahead > AHEAD_MAX) pause(s);
    // Far ahead: one more piece at a time, slightly slower than watching, so the playlist keeps changing
    // (Apple's player gives up on one that stands still for more than 1.5 target durations) while the
    // viewer catches up. Checked often, so a fast conversion can't slip through several pieces at once.
    else if (s.paused && now - s.grewAt >= s.segment * 1100) { s.pausedAt = s.pieces; resume(s); }
    else if (!s.paused && s.pieces > (s.pausedAt ?? -1)) { s.pausedAt = s.pieces; pause(s); }
  }
}, 200).unref();

export function stopAllSessions() {
  for (const id of [...sessions.keys()]) stopSession(id);
}

/** How far into the film (seconds) a device has fetched its stream, and the stream's bitrate. */
export function streamFetched({ sessionId, fileId, client }) {
  const s = sessions.get(sessionId) || [...sessions.values()].filter(x => x.fileId === fileId && x.client === client).sort((a, b) => b.lastAccess - a.lastAccess)[0];
  if (!s) return null;
  let d;
  try { d = durationsOf(fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8')); } catch { return null; }
  const fetched = d.slice(0, s.lastSeg + 1).reduce((a, b) => a + b, 0);
  return { fetchedTo: s.offset + fetched, bitrate: s.plan?.copyVideo ? null : (s.plan?.videoBitrate || 0) + 192000 };
}

/** What the device has downloaded so far, for the "not playing" report in the Terminal. */
export function sessionReport(id) {
  const s = sessions.get(id);
  if (!s) return null;
  let made = null;
  try { made = s.offset + durationsOf(fs.readFileSync(path.join(s.dir, 'index.m3u8'), 'utf8')).reduce((a, b) => a + b, 0); } catch { /* not yet */ }
  const why = !s.plan || s.plan.copyVideo ? null : s.plan.compat ? 'compatible version' : s.plan.burnIndex !== null ? 'subtitles drawn in'
    : s.plan.target ? `lighter, ${s.plan.target.height}p` : 'format the device can’t play';
  return { made, why, videoBitrate: s.plan?.copyVideo ? null : s.plan?.videoBitrate, name: s.name, mode: s.mode, format: s.plan?.ts ? 'MPEG-TS' : 'fMP4', copyVideo: s.plan?.copyVideo, copyAudio: s.plan?.copyAudio, audioIndex: s.plan?.audio?.index, ...s.served, ageSec: Math.round((Date.now() - s.startedAt) / 1000), error: s.error };
}

export const activeSessions = () => [...sessions.values()].map(s => ({ id: s.id, fileId: s.fileId, paused: s.paused, done: s.done }));
