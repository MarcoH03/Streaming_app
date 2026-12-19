// Home Cinema server: run it on the computer your hard drive is plugged into, then open
// http://<that-computer>.local:8484 on your iPhone, iPad or Mac.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { settings, WEB_DIR, DATA_DIR } from './lib/config.js';
import {
  db, user, scan, scanState, matchItems, setMatch, libraryList, showDetail, movieDetail, mediaInfo,
  saveProgress, setWatched, savePrefs, problemsView, libraryStats, filePath, isOnline, personView,
} from './lib/library.js';
import { searchMeta } from './meta/index.js';
import { planPlayback, pickTarget, fileBitrate, videoBitrate, DEFAULT_CAPS, LADDER } from './stream/plan.js';

const SPEEDTEST_BYTES = 16 * 1024 * 1024;
const NOISE = crypto.randomBytes(256 * 1024);
import { startSession, stopSession, touchSession, serveSessionFile, stopAllSessions, sessionReport, streamFetched } from './stream/session.js';
import { subtitleVtt } from './stream/subtitles.js';
import { FFMPEG, FFPROBE, run } from './lib/run.js';

const VERSION = '0.1.0';
const PORT = Number(process.env.PORT) || settings.data.port || 8484;

// ---------- tiny router ----------

const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const notFound = (what = 'Not found') => { throw new HttpError(404, what); };

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) { size += c.length; if (size > 1e6) throw new HttpError(413, 'Too large'); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString()); } catch { throw new HttpError(400, 'Invalid JSON'); }
}

// ---------- API ----------

const publicSettings = () => {
  const { tmdbKey, ...rest } = settings.data;
  return { ...rest, hasTmdbKey: !!tmdbKey, tmdbKeyHint: tmdbKey ? `…${tmdbKey.slice(-4)}` : '' };
};

function lanAddresses() {
  const out = [];
  const host = os.hostname().replace(/\.local$/, '');
  out.push(`http://${host}.local:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${PORT}`);
  }
  return out;
}

route('GET', '/api/status', () => ({
  version: VERSION,
  scan: scanState,
  lastScan: db.data.lastScan,
  libraries: libraryStats(),
  settings: publicSettings(),
  addresses: lanAddresses(),
  platform: process.platform,
}));

route('GET', '/api/library', () => libraryList());
route('GET', '/api/shows/:id', async ({ id }) => (await showDetail(id)) || notFound());
route('GET', '/api/movies/:id', async ({ id }) => (await movieDetail(id)) || notFound());
route('GET', '/api/people/:name', ({ name }) => personView(name));
route('GET', '/api/media/:id', async ({ id }) => (await mediaInfo(id)) || notFound());
route('GET', '/api/problems', () => problemsView());

route('POST', '/api/play', async (_, body, url, req) => {
  const f = db.data.files[body.fileId] || notFound('File not found');
  if (!isOnline(f.libId)) throw new HttpError(409, 'The drive with this file isn’t connected.');
  if (!f.probe || f.probe.error) throw new HttpError(409, f.probe?.error || 'This file hasn’t been read yet. Try again after the scan.');
  if (body.previous) stopSession(body.previous);
  const caps = { ...DEFAULT_CAPS, ...(body.caps || {}) };
  let burnIndex = null;
  if (body.burnSubtitle) {
    const s = f.probe.subtitles.find(x => `e${x.index}` === body.burnSubtitle);
    if (s && !s.text) burnIndex = s.index;
  }
  // Too heavy for this device's connection (or the viewer picked a lower quality)? Send a lighter picture.
  const source = { height: f.probe.video?.height || 0, bitrate: fileBitrate(f.size, f.probe.duration) };
  const quality = ['auto', 'original'].includes(body.quality) ? body.quality : Number(body.quality) || 'auto';
  const network = Number(body.network) > 0 ? Number(body.network) : null;
  let target = pickTarget({ sourceBitrate: source.bitrate, sourceHeight: source.height, quality, network });
  // A device that can't show this many lines (the projector says so in caps.maxHeight) gets a smaller picture.
  const maxHeight = Number(caps.maxHeight) || 0;
  let screenCap = false;
  if (maxHeight && source.height > maxHeight * 1.1 && !(target && target.height <= maxHeight)) {
    target = LADDER.find(r => r.height <= maxHeight) || LADDER[LADDER.length - 1];
    screenCap = true;
  }
  let compat = !!body.compat;
  const boost = !!body.boost;
  let plan = planPlayback(f.probe, { audioIndex: body.audioIndex ?? null, burnIndex, caps, target, compat, boost });
  // This device has refused repackaged streams before: build the standard version straight away.
  if (body.preferCompat && plan.mode === 'remux') {
    compat = true;
    plan = planPlayback(f.probe, { audioIndex: body.audioIndex ?? null, burnIndex, caps, target, compat, boost });
  }
  if (!plan.copyVideo) plan.videoBitrate = videoBitrate(f.probe, plan, f.size);
  // What the device actually gets, for the player's Quality panel.
  const outHeight = plan.copyVideo ? source.height
    : Math.min(source.height || 1080, compat ? Math.min(target?.height || 720, 720) : target?.height || 1080);
  const why = plan.copyVideo ? null : compat ? 'compatible' : screenCap ? 'screen' : target ? 'network' : burnIndex !== null ? 'subtitles' : 'format';
  const sending = { original: plan.copyVideo, height: outHeight, why, audio: plan.copyAudio ? 'original' : plan.boost ? 'boosted' : 'aac', bitrate: plan.videoBitrate || null };
  const about = { source, target, network, compat, sending, audioIndex: plan.audio?.index ?? null };
  if (plan.mode === 'direct' && !body.forceHls) {
    return { mode: 'direct', url: `/api/files/${f.id}/raw`, offset: 0, sessionId: null, ...about };
  }
  const s = await startSession({ fileId: f.id, file: filePath(f), probe: f.probe, plan, start: Math.max(0, Number(body.start) || 0), client: clientOf(req) });
  return { mode: plan.mode, url: s.url, offset: s.offset, sessionId: s.id, ...about };
});

route('POST', '/api/sessions/:id/ping', ({ id }, body) => touchSession(id, body));
// The app reports a video that didn't start, so the Terminal shows what the device saw.
/** A one-line description of a file's picture and sound, read fresh with ffprobe, for the Terminal. */
async function describeTracks(file, audioIndex) {
  try {
    const j = JSON.parse((await run(FFPROBE, ['-v', 'error', '-show_entries',
      'format=format_name,start_time:stream=index,codec_type,codec_name,codec_tag_string,profile,level,pix_fmt,has_b_frames,r_frame_rate,field_order,color_transfer,channels,channel_layout,sample_rate,start_time,width,height',
      '-of', 'json', file], { timeout: 20_000 })).toString());
    const v = j.streams.find(x => x.codec_type === 'video');
    const a = j.streams.find(x => x.index === audioIndex) || j.streams.find(x => x.codec_type === 'audio');
    const vs = v ? `${v.codec_name} ${v.profile || ''} level ${v.level} ${v.pix_fmt} ${v.width}x${v.height} ${v.r_frame_rate} fps, b-frames ${v.has_b_frames}, tag ${v.codec_tag_string}, starts ${v.start_time}${v.field_order && v.field_order !== 'progressive' ? `, ${v.field_order}` : ''}${v.color_transfer ? `, ${v.color_transfer}` : ''}` : 'no picture';
    const as = a ? `${a.codec_name} ${a.profile || ''} ${a.channel_layout || `${a.channels}ch`} ${a.sample_rate} Hz, starts ${a.start_time}` : 'no sound';
    return `${j.format.format_name} · picture: ${vs} · sound: ${as}`;
  } catch (err) { return `couldn't read the file: ${err.message}`; }
}

const clock = sec => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
route('POST', '/api/report', async (_, body) => {
  const f = db.data.files[body.fileId];
  const srv = body.sessionId ? sessionReport(body.sessionId) : null;
  const v = body.video || {};
  const device = /HomeCinemaTV/.test(body.ua) ? 'the projector' : /iPhone/.test(body.ua) ? 'iPhone' : /iPad/.test(body.ua) || (/Macintosh/.test(body.ua) && body.touch > 1) ? 'iPad' : /Chrome\//.test(body.ua) ? 'Chrome' : /Safari\//.test(body.ua) ? 'Safari' : 'browser';
  const what = body.stoppedAt != null ? `stopped by itself at ${clock(body.stoppedAt)} on ${device}` : `didn't start on ${device} after ${body.waited} s`;
  console.log(`  ⚠ ${f ? path.basename(f.rel) : body.fileId} ${what} (${body.mode}${body.compat ? ', compatible version' : ''})`);
  console.log(`    video: ready ${v.readyState}, network ${v.networkState}, error ${v.error || 'none'}, buffered ${v.buffered || 'nothing'}, at ${v.currentTime}`);
  if (srv) console.log(`    device downloaded: playlist ×${srv.playlist}, init ×${srv.init}, ${srv.segments} pieces (${srv.received} fully received)${srv.error ? `; ffmpeg: ${srv.error}` : ''}${srv.made != null ? `; stream made up to ${clock(srv.made)}` : ''}`);
  if (srv) console.log(`    sent: picture ${srv.copyVideo ? 'as is' : `converted (${srv.why}${srv.videoBitrate ? `, ${(srv.videoBitrate / 1e6).toFixed(1)} Mbps` : ''})`}, sound ${srv.copyAudio ? 'as is' : 'converted to AAC'}, ${srv.format} pieces`);
  if (f) console.log(`    file: ${await describeTracks(filePath(f), srv?.audioIndex ?? body.audioIndex)}`);
  if (body.next) console.log(`    → ${body.next}`);
  return { ok: true };
});
// The web page couldn't start the app (index.html reports it): usually a built-in browser that's too old.
route('POST', '/api/boot-problem', (_, body) => {
  const ua = String(body.ua || '');
  const device = /HomeCinemaTV/.test(ua) ? 'the projector' : /iPhone/.test(ua) ? 'an iPhone' : /iPad/.test(ua) ? 'an iPad' : /Android/.test(ua) ? 'an Android device' : 'a browser';
  const engine = ua.match(/Chrom(?:e|ium)\/([\d.]+)/)?.[1];
  console.log(`  ⚠ Home Cinema didn't open on ${device}${engine ? ` (built-in browser: Chrome ${engine})` : ''}, ${body.build === 'legacy' ? 'older-browser version' : 'normal version'}`);
  for (const e of (body.errors || []).slice(0, 5)) console.log(`    error: ${String(e).slice(0, 300)}`);
  if (!body.modules) console.log('    This browser is too old to run the app at all.');
  console.log(`    → Update “Android System WebView” on that device (Settings → Apps, or Google Play). Full browser name: ${ua.slice(0, 200)}`);
  return { ok: true };
});
route('DELETE', '/api/sessions/:id', ({ id }) => { stopSession(id); return { ok: true }; });

route('POST', '/api/progress', (_, body, url, req) => {
  if (body.sessionId) touchSession(body.sessionId);
  try { noteHolding(req, body); } catch { /* only a measurement */ }
  return { progress: saveProgress(body.fileId, body) };
});

// ---------- how much video each device holds ----------
// Players keep some video downloaded ahead of what's on screen, in memory. A device with little memory
// (a 2 GB projector) can struggle if that grows large, so the Terminal shows it: after 2 minutes of
// playback, then every 10 minutes, and straight away if it's more than 10 minutes of video.
const rawReads = new Map();   // `${client}|${fileId}` → recent connections reading the file itself: { start, at, lastData }
const holding = new Map();    // `${client}|${fileId}` → { since, lastLog, peak, warned }
const clientOf = req => String(req.socket.remoteAddress || '').replace(/^::ffff:/, '');
const deviceOf = ua => (/HomeCinemaTV|ExoPlayer|okhttp|Dalvik/i.test(ua) ? 'the projector' : /iPhone/.test(ua) ? 'an iPhone'
  : /iPad|Macintosh.*Mobile/.test(ua) ? 'an iPad' : /Android/.test(ua) ? 'an Android device' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'a device');
const span = sec => (sec >= 90 ? `${Math.round(sec / 60)} min` : `${Math.round(sec)} s`);
const size = bytes => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`);

function noteHolding(req, body) {
  const f = db.data.files[body.fileId];
  const position = Number(body.position), duration = Number(body.duration) || f?.probe?.duration;
  if (!f || !(duration > 0) || !(position >= 0)) return;
  const client = clientOf(req), key = `${client}|${f.id}`;
  let aheadSec = null, aheadBytes = null;
  // Playing the file itself (the projector's own player): the connection streaming the film, ignoring the
  // small reads players make elsewhere in the file (an MKV's index sits at its end).
  const conns = (rawReads.get(key) || []).filter(c => c.at - c.start > 4e6 && Date.now() - c.lastData < 120000);
  const reading = conns.sort((a, b) => b.lastData - a.lastData)[0];
  if (reading) {
    aheadBytes = Math.max(0, reading.at - (position / duration) * f.size);
    aheadSec = (aheadBytes / f.size) * duration;
  } else {
    const s = streamFetched({ sessionId: body.sessionId, fileId: f.id, client });
    if (!s) return;
    aheadSec = Math.max(0, s.fetchedTo - position);
    aheadBytes = (aheadSec * (s.bitrate || (f.size * 8) / duration)) / 8;
  }
  const h = holding.get(key) || { since: Date.now(), lastLog: 0, peak: 0, warned: false };
  holding.set(key, h);
  h.peak = Math.max(h.peak, aheadSec);
  const tooMuch = aheadSec > 600 && !h.warned;
  const due = h.lastLog ? Date.now() - h.lastLog > 10 * 60000 : Date.now() - h.since > 2 * 60000;
  if (!due && !tooMuch) return;
  h.lastLog = Date.now();
  if (tooMuch) h.warned = true;
  const mem = Number(body.memory) > 0 ? `; the page itself uses ${size(Number(body.memory))}` : '';
  // On the projector: the web player runs inside Home Cinema's page (its browser says HomeCinemaTV); anything
  // else there is the projector's own player.
  const ua = String(req.headers['user-agent'] || '');
  // Surest signs first: only the web player reports its memory; only the projector's player reads the file itself.
  const onProjector = deviceOf(ua) === 'the projector';
  const player = !onProjector ? '' : Number(body.memory) > 0 ? ' (web player)' : reading ? ' (its own player)'
    : /HomeCinemaTV/.test(ua) ? ' (web player)' : ' (its own player)';
  console.log(`  ${tooMuch ? '⚠' : '▷'} ${path.basename(f.rel)} on ${deviceOf(ua)}${player} at ${clock(position)}: `
    + `holding ${span(aheadSec)} ahead (≈ ${size(aheadBytes)})${mem}${tooMuch ? ' — a lot for a device with little memory' : ''}`);
}
route('POST', '/api/watched', (_, body) => { setWatched(body.fileIds || [], !!body.watched); return { ok: true }; });
route('POST', '/api/prefs/:itemId', ({ itemId }, body) => {
  const p = {};
  if ('audioLang' in body) p.audioLang = String(body.audioLang || '');
  if ('subtitleLang' in body) p.subtitleLang = String(body.subtitleLang || '');
  savePrefs(itemId, p);
  return { ok: true };
});

route('GET', '/api/settings', () => publicSettings());
route('PUT', '/api/settings', async (_, body) => {
  const s = settings.data;
  const before = { key: s.tmdbKey, lang: s.language };
  for (const k of ['language', 'audioLanguage', 'subtitleLanguage', 'subtitleMode']) if (typeof body[k] === 'string') s[k] = body[k];
  if (typeof body.tmdbKey === 'string') s.tmdbKey = body.tmdbKey.trim();
  if (Number.isFinite(body.rescanMinutes)) s.rescanMinutes = Math.max(0, body.rescanMinutes);
  settings.saveNow();
  scheduleRescan();
  if ((before.key !== s.tmdbKey || before.lang !== s.language) && !scanState.running) {
    // New provider or language: re-match and fetch metadata in the background.
    scanState.running = true;
    matchItems().finally(() => { scanState.running = false; scanState.phase = ''; });
  }
  return publicSettings();
});

route('POST', '/api/libraries', (_, body) => {
  const p = String(body.path || '').trim();
  if (!p || !fs.existsSync(p) || !fs.statSync(p).isDirectory()) throw new HttpError(400, 'That folder doesn’t exist.');
  if (!['shows', 'movies'].includes(body.type)) throw new HttpError(400, 'Type must be shows or movies.');
  const lib = { id: crypto.randomBytes(4).toString('hex'), name: String(body.name || path.basename(p)).trim(), type: body.type, path: p };
  settings.data.libraries.push(lib);
  settings.saveNow();
  scan();
  return lib;
});
route('DELETE', '/api/libraries/:id', ({ id }) => {
  settings.data.libraries = settings.data.libraries.filter(l => l.id !== id);
  settings.saveNow();
  for (const f of Object.values(db.data.files)) if (f.libId === id) delete db.data.files[f.id];
  for (const i of Object.values(db.data.items)) if (i.libId === id) delete db.data.items[i.id];
  db.save();
  return { ok: true };
});

/** Folder browser for picking library folders (starts at /Volumes on a Mac, where external drives appear). */
route('GET', '/api/fs', (_, __, url) => {
  const start = process.platform === 'darwin' ? '/Volumes' : os.homedir();
  const dir = path.resolve(url.searchParams.get('path') || start);
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isDirectory() && !e.name.startsWith('.'))
      .map(e => ({ name: e.name, path: path.join(dir, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    throw new HttpError(400, `Can’t open ${dir}: ${err.code || err.message}`);
  }
  const parent = path.dirname(dir);
  return { path: dir, parent: parent !== dir ? parent : null, entries, shortcuts: [start, os.homedir()].filter((v, i, a) => a.indexOf(v) === i) };
});

route('POST', '/api/scan', (_, body) => { scan({ refreshMeta: !!body.refreshMeta }); return { started: true }; });

route('GET', '/api/search-meta', async (_, __, url) => {
  const type = url.searchParams.get('type') === 'movie' ? 'movie' : 'show';
  const q = url.searchParams.get('q') || '';
  const year = Number(url.searchParams.get('year')) || null;
  return { results: q ? await searchMeta(type, q, year) : [] };
});
route('POST', '/api/items/:id/match', async ({ id }, body) => {
  await setMatch(id, body.skip ? null : body);
  return { ok: true };
});

// ---------- files ----------

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.vtt': 'text/vtt; charset=utf-8',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska',
};

/** Send a file, honouring Range requests (Safari needs them to play and seek videos). */
function sendFile(req, res, file, { cache = 'no-cache', onRead = null } = {}) {
  let stat;
  try { stat = fs.statSync(file); } catch { return false; }
  if (!stat.isFile()) return false;
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range?.match(/bytes=(\d*)-(\d*)/);
  if (range) {
    let start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : stat.size - 1;
    start = Math.max(0, start); end = Math.min(end, stat.size - 1);
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); res.end(); return true; }
    res.writeHead(206, { 'Content-Type': type, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes', 'Cache-Control': cache });
    if (req.method === 'HEAD') res.end(); else readFrom(file, start, end, res, onRead);
    return true;
  }
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': stat.size, 'Accept-Ranges': 'bytes', 'Cache-Control': cache });
  if (req.method === 'HEAD') res.end(); else readFrom(file, 0, stat.size - 1, res, onRead);
  return true;
}

function readFrom(file, start, end, res, onRead) {
  const rs = fs.createReadStream(file, { start, end });
  if (onRead) { const conn = { start, at: start, lastData: 0 }; rs.on('data', c => { conn.at += c.length; conn.lastData = Date.now(); onRead(conn); }); }
  rs.pipe(res);
}

async function serveSubtitle(req, res, fileId, subId) {
  const f = db.data.files[fileId] || notFound();
  const video = filePath(f);
  let src;
  if (subId.startsWith('x')) {
    const s = f.subs[Number(subId.slice(1))] || notFound();
    const lib = settings.data.libraries.find(l => l.id === f.libId);
    src = { external: path.join(lib.path, ...s.rel.split('/')), key: subId, fileId, mtime: f.mtime };
  } else {
    const idx = Number(subId.slice(1));
    const s = f.probe?.subtitles?.find(x => x.index === idx);
    if (!s) notFound();
    if (!s.text) throw new HttpError(415, 'Picture-based subtitles can’t be converted to text.');
    src = { video, embeddedIndex: idx, fileId, mtime: f.mtime };
  }
  const out = await subtitleVtt(src);
  sendFile(req, res, out, { cache: 'private, max-age=86400' });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.join(WEB_DIR, path.normalize(rel).replace(/^(\.\.[/\\])+/, ''));
  if (!file.startsWith(WEB_DIR)) return false;
  return sendFile(req, res, file, { cache: rel.includes('/vendor/') ? 'public, max-age=604800' : 'no-cache' });
}

// ---------- server ----------

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    let m;
    if ((m = p.match(/^\/stream\/([a-f0-9]+)\/([\w.]+)$/))) {
      if (!serveSessionFile(m[1], m[2], res)) { res.writeHead(404); res.end(); }
      return;
    }
    if (p === '/api/shutdown' && req.method === 'POST') {
      // A newer copy of the server starting on this Mac asks this one to make way. Only from this Mac itself.
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
      if (!local) { sendJson(res, 403, { error: 'Only from the Mac running Home Cinema' }); return; }
      sendJson(res, 200, { ok: true });
      console.log('\n  Another Home Cinema window started on this Mac: this one is stopping.');
      setTimeout(shutdown, 100);
      return;
    }
    if (p === '/api/speedtest') {
      // The app times this download to see how much video the connection can carry.
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store', 'Content-Length': SPEEDTEST_BYTES });
      let sent = 0;
      const more = () => {
        while (sent < SPEEDTEST_BYTES) {
          sent += NOISE.length;
          if (!res.write(NOISE)) { res.once('drain', more); return; }
        }
        res.end();
      };
      res.on('close', () => { sent = SPEEDTEST_BYTES; });
      more();
      return;
    }
    if ((m = p.match(/^\/api\/files\/(\w+)\/raw$/))) {
      const f = db.data.files[m[1]];
      const key = `${clientOf(req)}|${m[1]}`;
      const onRead = conn => {
        const list = rawReads.get(key) || [];
        if (!list.includes(conn)) { list.push(conn); if (list.length > 6) list.shift(); rawReads.set(key, list); }
      };
      if (!f || !sendFile(req, res, filePath(f), { onRead })) { res.writeHead(404); res.end(); }
      return;
    }
    if ((m = p.match(/^\/api\/subs\/(\w+)\/([ex]\d+)\.vtt$/))) {
      await serveSubtitle(req, res, m[1], m[2]);
      return;
    }
    if (p.startsWith('/api/')) {
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const mm = p.match(r.re);
        if (!mm) continue;
        const params = Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(mm[i + 1])]));
        const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
        sendJson(res, 200, await r.handler(params, body, url, req));
        return;
      }
      throw new HttpError(404, 'Unknown API route');
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && serveStatic(req, res, p)) return;
    res.writeHead(404); res.end('Not found');
  } catch (err) {
    const status = err.status || 500;
    if (status === 500 && !err.logged) console.error(err);
    if (!res.headersSent) sendJson(res, status, { error: err.message });
    else res.end();
  }
});

let rescanTimer;
function scheduleRescan() {
  clearInterval(rescanTimer);
  const mins = settings.data.rescanMinutes;
  if (mins > 0) rescanTimer = setInterval(() => scan(), mins * 60e3);
}

// Announce the server on the Wi-Fi (Bonjour) as _homecinema._tcp, so the projector finds it by name even
// when the router gives the Mac a new address. macOS has dns-sd built in; Linux uses Avahi if installed.
let announcer = null;
function announce() {
  if (process.env.HC_NO_BONJOUR) return;
  const name = `Home Cinema (${os.hostname().replace(/\.local$/, '')})`;
  const txt = `version=${VERSION}`;
  const cmd = process.platform === 'darwin' ? ['dns-sd', ['-R', name, '_homecinema._tcp', 'local', String(PORT), txt]]
    : process.platform === 'linux' ? ['avahi-publish-service', [name, '_homecinema._tcp', String(PORT), txt]]
    : null;
  if (!cmd) return;
  const proc = spawn(cmd[0], cmd[1], { stdio: 'ignore' });
  proc.on('spawn', () => { announcer = proc; console.log(`  Announced on the network as “${name}” (the projector finds it by this name).\n`); });
  proc.on('error', () => { announcer = null; });  // not installed: the projector can still search the network
  proc.on('exit', () => { if (announcer === proc) announcer = null; });
}
process.on('exit', () => announcer?.kill());

function started() {
  console.log(`\n  Home Cinema ${VERSION} is running.`);
  console.log(`  Data folder: ${DATA_DIR}`);
  console.log(`  ffmpeg: ${FFMPEG}`);
  console.log('  Open it on your devices at:');
  for (const a of lanAddresses()) console.log(`    ${a}`);
  console.log('');
  announce();
  scheduleRescan();
  if (settings.data.libraries.length) scan();
}

// The port is taken. Usually it's Home Cinema itself, still running from an earlier window (closing a
// Terminal window doesn't always stop it): stop that one, cleanly, and take over. Anything else: explain.
const portFree = async () => !(await fetch(`http://127.0.0.1:${PORT}/api/status`, { signal: AbortSignal.timeout(1500) }).then(() => true).catch(() => false));
function pidOnPort() {
  try {
    const pid = Number(execFileSync('lsof', ['-ti', `tcp:${PORT}`, '-sTCP:LISTEN'], { encoding: 'utf8' }).trim().split('\n')[0]);
    return pid && pid !== process.pid ? pid : null;
  } catch { return null; }
}
let tookOver = false;
server.on('error', async err => {
  if (err.code !== 'EADDRINUSE' || tookOver) {
    console.error(`\n  Home Cinema couldn’t start: ${err.code === 'EADDRINUSE' ? `port ${PORT} is still in use.` : err.message}\n`);
    process.exit(1);
  }
  tookOver = true;
  const other = await fetch(`http://127.0.0.1:${PORT}/api/status`, { signal: AbortSignal.timeout(2000) }).then(r => r.json()).catch(() => null);
  if (!other?.version || !other.scan) {
    console.error(`\n  Port ${PORT} is used by another program on this Mac, so Home Cinema can’t start.`);
    console.error(`  Quit that program, or start Home Cinema on another port:  PORT=${PORT + 1} node index.js\n`);
    process.exit(1);
  }
  console.log(`\n  Home Cinema ${other.version} was already running (from an earlier window). Stopping it to start this one…`);
  // Newer copies stop when asked; older ones are stopped the way Ctrl+C would (they save first).
  let asked = await fetch(`http://127.0.0.1:${PORT}/api/shutdown`, { method: 'POST', signal: AbortSignal.timeout(2000) }).then(r => r.ok).catch(() => false);
  if (!asked) {
    const pid = pidOnPort();
    if (pid) { try { process.kill(pid, 'SIGTERM'); asked = true; } catch { /* not ours to stop */ } }
  }
  for (let i = 0; asked && i < 40 && !(await portFree()); i++) await new Promise(r => setTimeout(r, 250));
  if (!asked || !(await portFree())) {
    console.error(`  Couldn’t stop it. Close the other Home Cinema window (or run:  lsof -ti tcp:${PORT} | xargs kill ) and start again.\n`);
    process.exit(1);
  }
  server.listen(PORT, '0.0.0.0', started);
});
server.listen(PORT, '0.0.0.0', started);

function shutdown() {
  stopAllSessions();
  announcer?.kill();
  try { db.saveNow(); user.saveNow(); } catch { /* ignore */ }
  process.exit(0);
}
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, shutdown);
