// Chooses a metadata provider, matches library items to it and caches the results on disk.
//   TMDB key set  → TMDB for shows and movies (best: stills, logos, your language)
//   no key        → TVmaze for shows, movies get no metadata
import fs from 'node:fs';
import path from 'node:path';
import { settings, DATA_DIR } from '../lib/config.js';
import * as tmdb from './tmdb.js';
import * as tvmaze from './tvmaze.js';

const META_DIR = path.join(DATA_DIR, 'meta');
const memory = new Map();

export const providerFor = type => (settings.data.tmdbKey ? 'tmdb' : type === 'show' ? 'tvmaze' : null);

export async function searchMeta(type, query, year) {
  const provider = providerFor(type);
  if (provider === 'tmdb') return tmdb.search(settings.data.tmdbKey, type, query, year, settings.data.language);
  if (provider === 'tvmaze') return tvmaze.searchShows(query);
  return [];
}

const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '');

/** Best search result for a title: an exact title and year beat the provider's own ranking. */
export function pickBest(results, title, year) {
  let best = null, bestScore = -Infinity;
  results.slice(0, 10).forEach((r, i) => {
    let score = -i * 0.5;
    if (norm(r.title) === norm(title)) score += 3;
    if (year && r.year === year) score += 3;
    else if (year && r.year && Math.abs(r.year - year) === 1) score += 1;
    if (score > bestScore) { best = r; bestScore = score; }
  });
  return best;
}

/** Turn a folder hint like {tvdb-81189} into a match for the active provider. */
async function resolveHint(type, hint) {
  const provider = providerFor(type);
  if (!provider || !hint) return null;
  const { tmdbKey } = settings.data;
  if (hint.provider === provider) return { provider, id: hint.id };
  if (provider === 'tmdb' && (hint.provider === 'imdb' || hint.provider === 'tvdb')) {
    const id = await tmdb.findByExternal(tmdbKey, type, { [hint.provider]: hint.id });
    return id ? { provider, id } : null;
  }
  if (provider === 'tvmaze' && (hint.provider === 'imdb' || hint.provider === 'tvdb')) {
    const id = await tvmaze.lookupShow({ [hint.provider]: hint.id });
    return id ? { provider, id } : null;
  }
  return null;
}

/** Find the metadata entry for a library item ({ type, title, year, hint }). */
export async function autoMatch(item) {
  const viaHint = await resolveHint(item.type, item.hint).catch(() => null);
  if (viaHint) return { ...viaHint, auto: true };
  if (!providerFor(item.type)) return null;
  const results = await searchMeta(item.type, item.title, item.year);
  const best = pickBest(results, item.title, item.year);
  return best ? { provider: best.provider, id: best.id, auto: true } : null;
}

function cacheFile(type, match) {
  const lang = match.provider === 'tmdb' ? `-${settings.data.language}` : '';
  return path.join(META_DIR, `${match.provider}-${type}-${match.id}${lang}.json`);
}

/** Metadata for a match, from memory, disk or the network. Shows still airing refresh daily, others weekly. */
export async function getMeta(type, match, { force = false } = {}) {
  if (!match) return null;
  const file = cacheFile(type, match);
  let hit = memory.get(file);
  if (!hit) {
    try { hit = JSON.parse(fs.readFileSync(file, 'utf8')); memory.set(file, hit); } catch { /* not cached yet */ }
  }
  const maxAge = (hit?.status === 'Returning Series' || hit?.status === 'Running' ? 1 : 7) * 86400e3;
  if (hit && !force && Date.now() - hit.fetchedAt < maxAge) return hit;

  try {
    const { tmdbKey, language } = settings.data;
    let data;
    if (match.provider === 'tmdb') {
      if (!tmdbKey) return hit || null;
      data = type === 'movie' ? await tmdb.getMovie(tmdbKey, match.id, language) : await tmdb.getShow(tmdbKey, match.id, language);
    } else if (match.provider === 'tvmaze') {
      data = await tvmaze.getShow(match.id);
    }
    if (!data) return hit || null;
    data.fetchedAt = Date.now();
    fs.mkdirSync(META_DIR, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(data));
    memory.set(file, data);
    return data;
  } catch (err) {
    if (hit) return hit; // offline or rate limited: stale data is better than none
    throw err;
  }
}

/** Cached metadata only, never touching the network (for fast list responses). */
export function peekMeta(type, match) {
  if (!match) return null;
  const file = cacheFile(type, match);
  if (memory.has(file)) return memory.get(file);
  try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); memory.set(file, d); return d; } catch { return null; }
}
