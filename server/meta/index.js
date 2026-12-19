// Chooses a metadata provider, matches library items to it and caches the results on disk.
//   TMDB key set  → TMDB for shows and movies (best: stills, logos, your language)
//   no key        → TVmaze for shows, movies get no metadata
import fs from 'node:fs';
import path from 'node:path';
import { settings, DATA_DIR } from '../lib/config.js';
import * as tmdb from './tmdb.js';
import * as tvmaze from './tvmaze.js';
import { seasonLayout } from '../lib/layout.js';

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

/** Score search results against the names we have: exact title (or original title), year and the provider's relevance. */
function rankAll(results, names, year) {
  const wanted = new Set(names.filter(Boolean).map(norm));
  return results.slice(0, 10).map((r, i) => {
    const exact = wanted.has(norm(r.title)) || (!!r.originalTitle && wanted.has(norm(r.originalTitle)));
    let score = -i * 0.5 + (exact ? 3 : 0) + (r.relevance || 0) * 2;
    if (year && r.year === year) score += 3;
    else if (year && r.year && Math.abs(r.year - year) === 1) score += 1;
    return { result: r, score, exact };
  });
}

export function pickBest(results, title, year) {
  return rankAll(results, [title], year).sort((a, b) => b.score - a.score)[0]?.result || null;
}

/**
 * Share of the episodes we own that exist in a show's episode list (1 when there is nothing to compare).
 * @param owned [{ season, episode, absolute }]
 */
export function coverage(meta, owned) {
  const mine = owned.filter(o => o.season !== 0);
  if (!mine.length || !meta?.episodes?.length) return 1;
  const keys = new Set(meta.episodes.map(e => `${e.season}:${e.number}`));
  const regular = meta.episodes.filter(e => e.season > 0).length;
  // Folders split into seasons where the provider has one long season (anime) still fit.
  const sorted = meta.episodes.slice().sort((a, b) => a.season - b.season || a.number - b.number);
  const layout = seasonLayout(sorted, mine.filter(o => o.season != null).map(o => ({ season: o.season, episodes: [o.episode] })), meta.altSeasons);
  const has = (s, n) => (layout && s > 0 ? !!layout.toMeta(s, n) : keys.has(`${s}:${n}`));
  const fits = mine.filter(o => (o.season != null ? has(o.season, o.episode) : o.absolute <= regular)).length;
  return fits / mine.length;
}

/**
 * TVmaze's seasons for a show matched on TMDB (TMDB numbers some anime as one long season; TVmaze splits
 * them as broadcast). Found through the show's TheTVDB / IMDb id. Null if TVmaze doesn't know it.
 */
async function tvmazeSeasons(externals) {
  if (!externals?.tvdb && !externals?.imdb) return null;
  const id = await tvmaze.lookupShow({ tvdb: externals.tvdb, imdb: externals.imdb });
  if (!id) return null;
  const t = await tvmaze.getShow(id);
  if (!t) return null;
  return t.seasons.filter(s => s.number > 0).map(s => {
    const eps = t.episodes.filter(e => e.season === s.number);
    return { number: s.number, count: eps.length, firstAirDate: eps[0]?.airDate || s.airDate || null, name: s.name, poster: s.poster, overview: s.overview };
  }).filter(s => s.count > 0);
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

/**
 * Find the metadata entry for a library item ({ type, title, altTitles, year, hint }).
 * owned: the episodes on disk, used to tell apart shows with the same name (the 2005 cartoon from the 2024 remake).
 * Returns null, or throws with a reason worth showing when the candidates don't fit.
 */
export async function autoMatch(item, owned = []) {
  const viaHint = await resolveHint(item.type, item.hint).catch(() => null);
  if (viaHint) return { ...viaHint, auto: true };
  if (!providerFor(item.type)) return null;

  // Folder name first, then titles written in the file names ("shingueki" → "Shingeki no Kyojin").
  const names = [item.title, ...(item.altTitles || [])].filter(Boolean);
  const pool = new Map();
  for (const name of names) {
    for (const r of rankAll(await searchMeta(item.type, name, item.year), names, item.year)) {
      if (!pool.has(r.result.id) || pool.get(r.result.id).score < r.score) pool.set(r.result.id, r);
    }
    if ([...pool.values()].some(r => r.exact)) break;
  }
  const ranked = [...pool.values()].sort((a, b) => b.score - a.score);
  if (!ranked.length) return null;
  const asMatch = r => ({ provider: r.result.provider, id: r.result.id });
  if (item.type !== 'show' || !owned.length) return { ...asMatch(ranked[0]), auto: true };

  // Check the episode list: the right show has the seasons and episodes we have.
  const fitOf = async r => coverage(await getMeta('show', asMatch(r)).catch(() => null), owned);
  let closest = null;
  for (const r of ranked.slice(0, 4)) {
    const fit = await fitOf(r);
    if (fit >= 0.7) return { ...asMatch(r), auto: true };
    if (!closest || fit > closest.fit) closest = { r, fit };
  }
  // A foreign or misspelled name can land on a remake: shows sharing the candidate's own title are worth a look.
  const sibling = ranked[0].result.title;
  if (!names.some(n => norm(n) === norm(sibling))) {
    const tried = new Set(ranked.slice(0, 4).map(r => r.result.id));
    for (const r of rankAll(await searchMeta(item.type, sibling, item.year), [sibling], item.year).slice(0, 4)) {
      if (tried.has(r.result.id)) continue;
      if (await fitOf(r) >= 0.7) return { ...asMatch(r), auto: true };
    }
  }
  if (closest.fit >= 0.5) return { ...asMatch(closest.r), auto: true };
  throw new Error(`Closest was “${ranked[0].result.title}”${ranked[0].result.year ? ` (${ranked[0].result.year})` : ''}, but your episodes don't fit it`);
}

function cacheFile(type, match) {
  const lang = match.provider === 'tmdb' ? `-${settings.data.language}` : '';
  return path.join(META_DIR, `${match.provider}-${type}-${match.id}${lang}.json`);
}

// Bumped when the metadata gains something new (2: cast & crew), so older saved copies are fetched again.
const META_VERSION = 2;

/** Metadata for a match, from memory, disk or the network. Shows still airing refresh daily, others weekly. */
export async function getMeta(type, match, { force = false } = {}) {
  if (!match) return null;
  const file = cacheFile(type, match);
  let hit = memory.get(file);
  if (!hit) {
    try { hit = JSON.parse(fs.readFileSync(file, 'utf8')); memory.set(file, hit); } catch { /* not cached yet */ }
  }
  const maxAge = (hit?.status === 'Returning Series' || hit?.status === 'Running' ? 1 : 7) * 86400e3;
  if (hit && !force && Date.now() - hit.fetchedAt < maxAge && hit.v === META_VERSION) return hit;

  try {
    const { tmdbKey, language } = settings.data;
    let data;
    if (match.provider === 'tmdb') {
      if (!tmdbKey) return hit || null;
      data = type === 'movie' ? await tmdb.getMovie(tmdbKey, match.id, language) : await tmdb.getShow(tmdbKey, match.id, language);
      if (data && type === 'show') data.altSeasons = await tvmazeSeasons(data.externals).catch(() => null);
    } else if (match.provider === 'tvmaze') {
      data = await tvmaze.getShow(match.id);
    }
    if (!data) return hit || null;
    data.fetchedAt = Date.now();
    data.v = META_VERSION;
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
