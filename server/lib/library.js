// The library: scanning folders, remembering files, matching them with metadata and building the
// views the app shows (home rows, a show with every episode, a movie).
import fs from 'node:fs/promises';
import { existsSync, statSync } from 'node:fs';
import { seasonLayout } from './layout.js';
import path from 'node:path';
import crypto from 'node:crypto';
import { settings, DATA_DIR } from './config.js';
import { JsonFile } from './jsonfile.js';
import {
  VIDEO_EXT, TEXT_SUB_EXT, DISC_EXT, DISC_DIR, isHidden, isExtrasDir, extOf, stripExt,
  parseShowFile, parseMovieFile, matchSidecar,
} from './parse.js';
import { probeFile } from './probe.js';
import { detectSubFileLang } from './sublang.js';
import { autoMatch, getMeta, peekMeta, providerFor } from '../meta/index.js';

export const db = new JsonFile(path.join(DATA_DIR, 'library.json'), { files: {}, items: {}, problems: [], lastScan: null });
export const user = new JsonFile(path.join(DATA_DIR, 'user.json'), { progress: {}, prefs: {} });

const hash = s => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
const posixDir = rel => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '');
const baseName = rel => rel.slice(rel.lastIndexOf('/') + 1);

export const scanState = { running: false, phase: '', done: 0, total: 0, error: null, startedAt: null, finishedAt: null };

export function libraryOf(libId) { return settings.data.libraries.find(l => l.id === libId); }
export function filePath(f) { const lib = libraryOf(f.libId); return lib ? path.join(lib.path, ...f.rel.split('/')) : null; }
export function isOnline(libId) { const lib = libraryOf(libId); try { return !!lib && statSync(lib.path).isDirectory(); } catch { return false; } }

// ---------- Scanning ----------

async function walk(root) {
  const videos = [], subs = [], discs = [];
  async function visit(dir, relDir) {
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (isHidden(e.name)) continue;
      const rel = relDir ? `${relDir}/${e.name}` : e.name;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (DISC_DIR.test(e.name)) { if (!discs.includes(relDir || e.name)) discs.push(relDir || e.name); continue; }
        if (isExtrasDir(e.name)) continue;
        await visit(full, rel);
      } else if (e.isFile()) {
        const ext = extOf(e.name);
        if (VIDEO_EXT.has(ext) && ext !== 'vob') {
          const st = await fs.stat(full).catch(() => null);
          if (!st || (/\bsample\b/i.test(e.name) && st.size < 300e6)) continue;
          // birthtime = when the file was copied onto the drive (mtime is usually kept from the original).
          videos.push({ rel, size: st.size, mtime: Math.round(st.mtimeMs), born: Math.round(st.birthtimeMs || st.mtimeMs) });
        } else if (TEXT_SUB_EXT.has(ext)) subs.push(rel);
        else if (DISC_EXT.has(ext)) discs.push(rel);
      }
    }
  }
  await visit(root, '');
  return { videos, subs, discs };
}

async function pool(items, size, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

/** Rescan every library folder. Files on an unplugged drive are kept (marked offline), never forgotten. */
/** Keep up to three different titles seen in file names as fallbacks for matching. */
function addAltTitle(item, alt) {
  if (!alt) return;
  const key = t => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  item.altTitles ??= [];
  if (key(alt) !== key(item.title) && !item.altTitles.some(t => key(t) === key(alt)) && item.altTitles.length < 3) item.altTitles.push(alt);
}

let scanAgain = null;
export async function scan({ refreshMeta = false } = {}) {
  // Asked while scanning (e.g. a second library was just added): run once more when this one ends.
  if (scanState.running) { scanAgain = { refreshMeta: refreshMeta || !!scanAgain?.refreshMeta }; return; }
  Object.assign(scanState, { running: true, phase: 'Starting', done: 0, total: 0, error: null, startedAt: Date.now() });
  try {
    const oldFiles = db.data.files;
    const oldItems = db.data.items;
    const files = {}, items = {}, problems = [];
    const offline = new Set();

    for (const lib of settings.data.libraries) {
      if (!isOnline(lib.id)) {
        offline.add(lib.id);
        problems.push({ libId: lib.id, kind: 'offline', rel: lib.path, message: 'Folder not found. Is the drive plugged in?' });
        continue;
      }
      scanState.phase = `Looking through ${lib.name}`;
      const { videos, subs, discs } = await walk(lib.path);
      for (const d of discs) problems.push({ libId: lib.id, kind: 'disc', rel: d, message: 'Disc image or disc folder. Convert it to MKV (e.g. with MakeMKV) to play it.' });

      const subsByDir = new Map();
      for (const s of subs) { const d = posixDir(s); if (!subsByDir.has(d)) subsByDir.set(d, []); subsByDir.get(d).push(s); }
      const videosPerDir = new Map();
      for (const v of videos) { const d = posixDir(v.rel); videosPerDir.set(d, (videosPerDir.get(d) || 0) + 1); }

      for (const v of videos) {
        const dir = posixDir(v.rel);
        let item, info, alt;
        if (lib.type === 'shows') {
          const p = parseShowFile(v.rel);
          if (!p) { problems.push({ libId: lib.id, kind: 'unrecognized', rel: v.rel, message: 'No season/episode number found in the name.' }); continue; }
          item = { id: hash(`${lib.id}:show:${p.show.folder.toLowerCase()}`), type: 'show', libId: lib.id, folder: p.show.folder, title: p.show.title, year: p.show.year, hint: p.show.hint };
          alt = p.show.altTitle;
          info = { kind: 'episode', season: p.season, episodes: p.episodes, absolute: p.absolute };
        } else {
          const p = parseMovieFile(v.rel, videosPerDir.get(dir));
          if (!p) { problems.push({ libId: lib.id, kind: 'unrecognized', rel: v.rel, message: 'Could not read a title from the name.' }); continue; }
          item = { id: hash(`${lib.id}:movie:${p.folder.toLowerCase()}`), type: 'movie', libId: lib.id, folder: p.folder, title: p.title, year: p.year, hint: p.hint };
          alt = p.altTitle;
          info = { kind: 'movie' };
        }
        const prev = oldItems[item.id];
        items[item.id] ??= { ...item, match: prev?.match ?? null, matchSkipped: prev?.matchSkipped || false, matchError: null, addedAt: Infinity };
        addAltTitle(items[item.id], alt);

        const videoBase = stripExt(baseName(v.rel));
        const id = hash(`${lib.id}:${v.rel}`);
        const old = oldFiles[id];
        const onlyVideo = videosPerDir.get(dir) === 1;
        const sidecars = (subsByDir.get(dir) || [])
          .map(s => ({ rel: s, ...matchSidecar(baseName(s), videoBase, { onlyVideo }) }))
          .filter(s => s.lang !== undefined)
          .map(s => {
            const sub = { ...s, codec: extOf(s.rel) };
            if (!sub.lang) {
              // No language in the name: guess from the words once and remember it.
              const known = old?.subs?.find(o => o.rel === s.rel && 'guessed' in o);
              sub.lang = known ? known.lang : detectSubFileLang(path.join(lib.path, s.rel));
              sub.guessed = !!sub.lang;
            }
            return sub;
          });

        const unchanged = old && old.size === v.size && old.mtime === v.mtime;
        files[id] = {
          id, libId: lib.id, rel: v.rel, size: v.size, mtime: v.mtime,
          addedAt: old?.addedAt || v.born || v.mtime,
          itemId: item.id, ...info, subs: sidecars,
          probe: unchanged ? old.probe : null,
        };
        items[item.id].addedAt = Math.min(items[item.id].addedAt, files[id].addedAt);
        items[item.id].lastAddedAt = Math.max(items[item.id].lastAddedAt || 0, files[id].addedAt);
      }
    }

    // Keep what we knew about libraries whose drive is unplugged.
    for (const f of Object.values(oldFiles)) {
      if (!offline.has(f.libId)) continue;
      files[f.id] = f;
      if (oldItems[f.itemId]) items[f.itemId] = oldItems[f.itemId];
    }

    db.data.files = files;
    db.data.items = items;
    db.data.problems = problems;

    // Read codecs and tracks of new or changed files (two at a time: external hard drives dislike seeking).
    const toProbe = Object.values(files).filter(f => !f.probe && !offline.has(f.libId));
    Object.assign(scanState, { phase: 'Reading audio & subtitle tracks', done: 0, total: toProbe.length });
    await pool(toProbe, 2, async f => {
      try { f.probe = await probeFile(filePath(f)); } catch (err) { f.probe = { error: err.message }; }
      scanState.done++;
      db.save(2000);
    });

    await matchItems({ refresh: refreshMeta });
    db.data.lastScan = Date.now();
    db.saveNow();
  } catch (err) {
    console.error('Scan failed:', err);
    scanState.error = err.message;
  } finally {
    Object.assign(scanState, { running: false, phase: '', finishedAt: Date.now() });
    if (scanAgain) { const next = scanAgain; scanAgain = null; scan(next); }
  }
}

/** Match items that have no metadata yet and download (or refresh) their metadata. */
export async function matchItems({ refresh = false } = {}) {
  const list = Object.values(db.data.items);
  Object.assign(scanState, { phase: 'Getting posters & episode info', done: 0, total: list.length });
  const owned = new Map();
  for (const f of Object.values(db.data.files)) {
    if (f.kind !== 'episode') continue;
    if (!owned.has(f.itemId)) owned.set(f.itemId, []);
    if (f.episodes?.length) for (const episode of f.episodes) owned.get(f.itemId).push({ season: f.season, episode, absolute: null });
    else owned.get(f.itemId).push({ season: null, episode: null, absolute: f.absolute });
  }
  await pool(list, 3, async item => {
    try {
      const provider = providerFor(item.type);
      // Re-match automatic matches made with another provider (e.g. a TMDB key was added later).
      if (item.match && item.match.auto && item.match.provider !== provider) item.match = null;
      if (!item.match && provider && !item.matchSkipped) {
        item.match = await autoMatch(item, owned.get(item.id) || []);
        item.matchError = item.match ? null : 'No match found';
      }
      if (item.match) await getMeta(item.type, item.match, { force: refresh });
    } catch (err) {
      item.matchError = err.message;
    }
    scanState.done++;
  });
  db.save();
}

export async function setMatch(itemId, match) {
  const item = db.data.items[itemId];
  if (!item) throw new Error('Not found');
  item.match = match ? { provider: match.provider, id: String(match.id), auto: false } : null;
  item.matchSkipped = !match;
  item.matchError = null;
  if (item.match) await getMeta(item.type, item.match, { force: true });
  db.save();
  return item;
}

// ---------- Views ----------

const today = () => new Date().toISOString().slice(0, 10);

function filesByItem() {
  const map = new Map();
  for (const f of Object.values(db.data.files)) {
    if (!map.has(f.itemId)) map.set(f.itemId, []);
    map.get(f.itemId).push(f);
  }
  return map;
}

/** The episodes of a show with the file (if any) that holds each one. */
function assembleShow(item, files, meta) {
  const metaEps = (meta?.episodes || []).slice().sort((a, b) => a.season - b.season || a.number - b.number);
  // Absolute numbers ("Show - 27") count regular episodes in order, specials excluded.
  const regular = metaEps.filter(e => e.season > 0);
  // The provider may number the show as one long season while your folders split it (anime): then the
  // show is shown with the folders' / TVmaze's seasons, if your files fit that better.
  const layout = meta ? seasonLayout(metaEps, files, meta.altSeasons) : null;
  const byKey = new Map();
  const extras = [];
  const sorted = files.slice().sort((a, b) => b.size - a.size); // biggest version of an episode wins
  for (const f of sorted) {
    let keys = [];
    if (f.season !== null && f.episodes.length) {
      keys = layout && f.season > 0 ? f.episodes.map(n => layout.toMeta(f.season, n)).filter(Boolean) : f.episodes.map(n => `${f.season}:${n}`);
    }
    else if (f.absolute !== null) {
      const e = regular[f.absolute - 1];
      keys = e ? [`${e.season}:${e.number}`] : meta ? [] : [`1:${f.absolute}`];
    }
    const known = meta ? keys.filter(k => metaEps.some(e => `${e.season}:${e.number}` === k)) : keys;
    if (!known.length) { extras.push(f); continue; }
    for (const k of known) if (!byKey.has(k)) byKey.set(k, f);
  }

  const progress = user.data.progress;
  const epView = (e, f) => ({
    season: e.season, number: e.number, title: e.title, overview: e.overview || '', still: e.still || null,
    airDate: e.airDate || null, runtime: e.runtime || null, rating: e.rating ?? null,
    fileId: f?.id || null, offline: f ? !isOnline(f.libId) : false,
    progress: f ? progress[f.id] || null : null,
    upcoming: !f && !!e.airDate && e.airDate > today(),
    multi: f && f.episodes?.length > 1 ? f.episodes : undefined,
  });

  let episodes;
  if (meta) {
    episodes = metaEps.map(e => epView(layout ? { ...e, ...layout.toView(e) } : e, byKey.get(`${e.season}:${e.number}`)));
  } else {
    // No metadata: list what's on disk.
    episodes = [...byKey.entries()].map(([k, f]) => {
      const [s, n] = k.split(':').map(Number);
      return epView({ season: s, number: n, title: `Episode ${n}` }, f);
    }).sort((a, b) => a.season - b.season || a.number - b.number);
  }

  // Specials (season 0) only appear when you have at least one of them.
  const haveSpecials = episodes.some(e => e.season === 0 && e.fileId);
  episodes = episodes.filter(e => e.season > 0 || haveSpecials);

  const seasonNums = [...new Set(episodes.map(e => e.season))].sort((a, b) => (a || 1000) - (b || 1000));
  const seasons = seasonNums.map(n => {
    const m = (layout ? layout.seasons : meta?.seasons)?.find(s => s.number === n);
    const eps = episodes.filter(e => e.season === n);
    return {
      number: n,
      name: m?.name || (n === 0 ? 'Specials' : `Season ${n}`),
      overview: m?.overview || '',
      poster: m?.poster || null,
      available: eps.filter(e => e.fileId).length,
      aired: eps.filter(e => e.fileId || !e.upcoming).length,
      total: eps.length,
      episodes: eps,
    };
  });

  return {
    seasons,
    extras: extras.map(f => ({ fileId: f.id, label: f.season !== null ? `S${f.season}E${f.episodes.join('-E')}` : f.absolute !== null ? `#${f.absolute}` : '', name: baseName(f.rel), progress: progress[f.id] || null })),
  };
}

function itemSummary(item, files) {
  const meta = peekMeta(item.type, item.match);
  const base = {
    id: item.id, type: item.type,
    title: meta?.title || item.title, year: meta?.year || item.year,
    poster: meta?.poster || null, backdrop: meta?.backdrop || null, logo: meta?.logo || null,
    overview: meta?.overview || '', genres: meta?.genres || [], rating: meta?.rating ?? null,
    // Names for filtering and search (directors, or a show's creators; the main cast).
    originalTitle: meta?.originalTitle || '',
    directors: (meta?.credits?.directors || []).map(p => p.name),
    cast: (meta?.credits?.cast || []).slice(0, 10).map(p => p.name),
    addedAt: item.lastAddedAt || item.addedAt, matched: !!meta,
    offline: !isOnline(item.libId),
  };
  if (item.type === 'show') {
    const { seasons } = assembleShow(item, files, meta);
    base.available = seasons.reduce((n, s) => n + (s.number ? s.available : 0), 0);
    base.aired = seasons.reduce((n, s) => n + (s.number ? s.aired : 0), 0);
    base.seasonCount = seasons.filter(s => s.number > 0).length;
  } else {
    base.runtime = meta?.runtime || null;
    base.fileId = pickMovieFile(files)?.id || null;
    base.progress = base.fileId ? user.data.progress[base.fileId] || null : null;
  }
  return base;
}

/** The version to play by default: the sharpest, then the biggest. */
const pickMovieFile = files => files.slice().sort((a, b) =>
  (b.probe?.video?.height || 0) - (a.probe?.video?.height || 0) || b.size - a.size)[0];

export function libraryList() {
  const byItem = filesByItem();
  const items = Object.values(db.data.items).filter(i => byItem.has(i.id)).map(i => itemSummary(i, byItem.get(i.id)));
  return { items, continueWatching: continueWatching(byItem) };
}

/** In-progress episodes/movies, plus the next episode of shows where you finished one. */
function continueWatching(byItem) {
  const entries = Object.entries(user.data.progress)
    .map(([fileId, p]) => ({ fileId, ...p, file: db.data.files[fileId] }))
    .filter(e => e.file && db.data.items[e.file.itemId])
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const seen = new Set();
  const out = [];
  for (const e of entries) {
    const item = db.data.items[e.file.itemId];
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const meta = peekMeta(item.type, item.match);
    if (item.type === 'movie') {
      if (!e.watched) out.push({ itemId: item.id, type: 'movie', fileId: e.fileId, title: meta?.title || item.title, image: meta?.backdrop || meta?.poster || null, position: e.position, duration: e.duration });
      continue;
    }
    const { seasons } = assembleShow(item, byItem.get(item.id) || [], meta);
    const eps = seasons.flatMap(s => s.episodes).filter(x => x.season > 0);
    const idx = eps.findIndex(x => x.fileId === e.fileId);
    let target = idx >= 0 ? eps[idx] : null;
    if (e.watched) target = idx >= 0 ? eps.slice(idx + 1).find(x => x.fileId && !x.progress?.watched) : null;
    if (!target?.fileId) continue;
    out.push({
      itemId: item.id, type: 'episode', fileId: target.fileId, title: meta?.title || item.title,
      episode: { season: target.season, number: target.number, title: target.title },
      image: target.still || meta?.backdrop || null,
      position: e.watched ? 0 : target.progress?.position || 0, duration: target.progress?.duration || e.duration,
      upNext: !!e.watched,
    });
    if (out.length >= 20) break;
  }
  return out;
}

export async function showDetail(itemId) {
  const item = db.data.items[itemId];
  if (!item || item.type !== 'show') return null;
  const meta = item.match ? await getMeta('show', item.match).catch(() => peekMeta('show', item.match)) : null;
  const files = filesByItem().get(itemId) || [];
  const { seasons, extras } = assembleShow(item, files, meta);
  return {
    ...itemSummary(item, files),
    status: meta?.status || null, network: meta?.network || '', externals: meta?.externals || {},
    credits: meta?.credits || null,
    match: item.match, matchError: item.matchError, folder: item.folder,
    seasons, extras, next: nextToPlay(seasons),
    prefs: user.data.prefs[itemId] || null,
  };
}

/** The episode the Play button starts: the one in progress, else the one after the last watched. */
function nextToPlay(seasons) {
  const eps = seasons.flatMap(s => s.episodes).filter(e => e.fileId && e.season > 0);
  if (!eps.length) return null;
  let latest = null;
  for (const e of eps) if (e.progress && (!latest || e.progress.updatedAt > latest.progress.updatedAt)) latest = e;
  let target = eps[0];
  if (latest) {
    target = latest.progress.watched ? eps[eps.indexOf(latest) + 1] || null : latest;
    if (!target) return null;
  }
  return { fileId: target.fileId, season: target.season, number: target.number, title: target.title, position: target.progress?.watched ? 0 : target.progress?.position || 0 };
}

/** Someone's work in your library: what they directed (or created), what they act in, and a photo. */
export function personView(name) {
  const byItem = filesByItem();
  const directed = [], acted = [];
  let photo = null;
  for (const item of Object.values(db.data.items)) {
    const files = byItem.get(item.id);
    const credits = item.match && files?.length ? peekMeta(item.type, item.match)?.credits : null;
    if (!credits) continue;
    const d = credits.directors.find(p => p.name === name);
    const a = credits.cast.find(p => p.name === name);
    if (!d && !a) continue;
    photo = photo || d?.photo || a?.photo || null;
    const summary = itemSummary(item, files);
    if (d) directed.push(summary);
    if (a) acted.push({ ...summary, character: a.character || '' });
  }
  const byYear = (a, b) => (b.year || 0) - (a.year || 0);
  return { name, photo, directed: directed.sort(byYear), acted: acted.sort(byYear) };
}

export async function movieDetail(itemId) {
  const item = db.data.items[itemId];
  if (!item || item.type !== 'movie') return null;
  const meta = item.match ? await getMeta('movie', item.match).catch(() => peekMeta('movie', item.match)) : null;
  const files = filesByItem().get(itemId) || [];
  const file = pickMovieFile(files);
  return {
    ...itemSummary(item, files),
    tagline: meta?.tagline || '', certification: meta?.certification || '', collection: meta?.collection || null,
    credits: meta?.credits || null,
    externals: meta?.externals || {}, match: item.match, matchError: item.matchError, folder: item.folder,
    tracks: file ? trackSummary(file) : null,
    versions: files.length > 1 ? files.map(f => ({ fileId: f.id, name: baseName(f.rel), height: f.probe?.video?.height })) : [],
    prefs: user.data.prefs[itemId] || null,
  };
}

function trackSummary(f) {
  return {
    audio: (f.probe?.audio || []).map(a => ({ lang: a.lang, channels: a.channels, title: a.title })),
    subtitles: [...(f.probe?.subtitles || []).map(s => ({ lang: s.lang, forced: s.forced, text: s.text })), ...f.subs.map(s => ({ lang: s.lang, forced: s.forced, text: true }))],
  };
}

/** Everything the player needs about one file: tracks, titles and what comes next. */
export async function mediaInfo(fileId) {
  const f = db.data.files[fileId];
  if (!f) return null;
  const item = db.data.items[f.itemId];
  const meta = item?.match ? peekMeta(item.type, item.match) : null;
  let episode = null, next = null;
  if (item?.type === 'show') {
    const { seasons } = assembleShow(item, filesByItem().get(item.id) || [], meta);
    const eps = seasons.flatMap(s => s.episodes).filter(e => e.fileId);
    const i = eps.findIndex(e => e.fileId === fileId);
    if (i >= 0) {
      const e = eps[i];
      episode = { season: e.season, number: e.number, title: e.title, still: e.still };
      // Next file that isn't this one (a double episode file covers two numbers).
      const n = eps.slice(i + 1).find(x => x.fileId !== fileId);
      if (n) next = { fileId: n.fileId, season: n.season, number: n.number, title: n.title, still: n.still };
    }
  }
  const p = f.probe || {};
  return {
    fileId, itemId: f.itemId, type: item?.type, title: meta?.title || item?.title || baseName(f.rel),
    episode, next, backdrop: meta?.backdrop || null, poster: meta?.poster || null,
    name: baseName(f.rel), duration: p.duration || 0, offline: !isOnline(f.libId), error: p.error || null,
    // Container, size and the codec details below let a player that decodes files itself (the projector)
    // know up front whether it can play the file as it is (10-bit, DTS, too heavy for the Wi-Fi…).
    container: p.container || '', size: f.size || p.size || 0,
    bitrate: p.duration > 0 ? Math.round(((f.size || p.size || 0) * 8) / p.duration) : 0,
    video: p.video ? { codec: p.video.codec, width: p.video.width, height: p.video.height, hdr: p.video.hdr,
      profile: p.video.profile || '', pixFmt: p.video.pixFmt || '', interlaced: !!p.video.interlaced } : null,
    audio: (p.audio || []).map(a => ({ index: a.index, codec: a.codec, profile: a.profile || '', channels: a.channels, lang: a.lang, title: a.title, default: a.default, commentary: a.commentary })),
    subtitles: [
      ...(p.subtitles || []).map(s => ({ id: `e${s.index}`, lang: s.lang, title: s.title, forced: s.forced, sdh: s.sdh, default: s.default, text: s.text, codec: s.codec })),
      ...f.subs.map((s, i) => ({ id: `x${i}`, lang: s.lang, title: s.label || 'External', forced: s.forced, sdh: s.sdh, default: false, text: true, codec: s.codec })),
    ],
    progress: user.data.progress[fileId] || null,
    prefs: (item && user.data.prefs[item.id]) || null,
  };
}

export function saveProgress(fileId, { position, duration }) {
  const f = db.data.files[fileId];
  if (!f || !(duration > 0)) return null;
  // "Watched" once you're past 90% or within the last 3 minutes (end credits).
  const watched = position / duration > 0.9 || (duration > 600 && duration - position < 180);
  user.data.progress[fileId] = { position: Math.round(position), duration: Math.round(duration), updatedAt: Date.now(), watched };
  user.save();
  return user.data.progress[fileId];
}

export function setWatched(fileIds, watched) {
  for (const id of fileIds) {
    const f = db.data.files[id];
    if (!f) continue;
    if (watched) {
      const d = f.probe?.duration || 0;
      user.data.progress[id] = { position: Math.round(d), duration: Math.round(d), updatedAt: Date.now(), watched: true };
    } else delete user.data.progress[id];
  }
  user.save();
}

export function savePrefs(itemId, prefs) {
  if (!db.data.items[itemId]) return;
  user.data.prefs[itemId] = { ...user.data.prefs[itemId], ...prefs };
  user.save();
}

export function problemsView() {
  const items = Object.values(db.data.items);
  return {
    problems: db.data.problems,
    unmatched: items.filter(i => !i.match || !peekMeta(i.type, i.match)).map(i => ({ id: i.id, type: i.type, title: i.title, year: i.year, folder: i.folder, error: i.matchError, skipped: !!i.matchSkipped })),
    bitmapOnly: Object.values(db.data.files).filter(f => f.probe?.subtitles?.length && f.probe.subtitles.every(s => !s.text) && !f.subs.length).length,
    unreadable: Object.values(db.data.files).filter(f => f.probe?.error).map(f => ({ rel: f.rel, error: f.probe.error })),
  };
}

export function libraryStats() {
  const counts = {};
  for (const f of Object.values(db.data.files)) counts[f.libId] = (counts[f.libId] || 0) + 1;
  return settings.data.libraries.map(l => ({ ...l, files: counts[l.id] || 0, online: isOnline(l.id) }));
}

export { existsSync };
