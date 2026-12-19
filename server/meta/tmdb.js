// The Movie Database (https://developer.themoviedb.org): free key, shows AND movies, episode stills,
// title logos and descriptions in your language (falls back to English when a translation is missing).
import { getJson, limiter } from './http.js';

const BASE = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/';
const limit = limiter(6);

const image = (p, size) => (p ? IMG + size + p : null);
const generic = /^(episode|episodio|épisode|episódio|folge|episodio n\.?)\s*\d+$/i;

function client(key) {
  return (path, params = {}) => {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, v);
    const headers = {};
    // v4 "API Read Access Token" (a long JWT) goes in a header; a v3 key goes in the URL.
    if (key.startsWith('eyJ')) headers.Authorization = `Bearer ${key}`;
    else url.searchParams.set('api_key', key);
    return limit(() => getJson(url, { headers, name: 'TMDB' }));
  };
}

const yearOf = d => Number(d?.slice(0, 4)) || null;

export async function search(key, type, query, year, language) {
  const api = client(key);
  const path = type === 'movie' ? '/search/movie' : '/search/tv';
  const yearParam = type === 'movie' ? { year } : { first_air_date_year: year };
  let data = await api(path, { query, language, ...yearParam });
  if (year && !data?.results?.length) data = await api(path, { query, language });
  return (data?.results || []).map(r => ({
    provider: 'tmdb',
    id: String(r.id),
    title: r.title || r.name,
    originalTitle: r.original_title || r.original_name || null,
    year: yearOf(r.release_date || r.first_air_date),
    poster: image(r.poster_path, 'w185'),
    overview: r.overview || '',
  }));
}

/** Map an IMDb / TheTVDB id to a TMDB id. */
export async function findByExternal(key, type, { imdb, tvdb }) {
  const api = client(key);
  const id = imdb || tvdb;
  if (!id) return null;
  const data = await api(`/find/${id}`, { external_source: imdb ? 'imdb_id' : 'tvdb_id' });
  const r = (type === 'movie' ? data?.movie_results : data?.tv_results)?.[0];
  return r ? String(r.id) : null;
}

function pickLogo(images, language) {
  const logos = images?.logos || [];
  const lang = language.split('-')[0];
  const best = logos.find(l => l.iso_639_1 === lang) || logos.find(l => l.iso_639_1 === 'en') || logos[0];
  return image(best?.file_path, 'w500');
}

const imageLangs = language => [...new Set([language.split('-')[0], 'en', 'null'])].join(',');

export async function getShow(key, id, language = 'en-US') {
  const api = client(key);
  const raw = await api(`/tv/${id}`, { language, append_to_response: 'external_ids,images,aggregate_credits', include_image_language: imageLangs(language) });
  if (!raw) return null;
  const seasonNums = (raw.seasons || []).map(s => s.season_number);

  // Up to 20 seasons per request with append_to_response.
  const fetchSeasons = async lang => {
    const out = {};
    for (let i = 0; i < seasonNums.length; i += 20) {
      const chunk = seasonNums.slice(i, i + 20);
      const data = await api(`/tv/${id}`, { language: lang, append_to_response: chunk.map(n => `season/${n}`).join(',') });
      for (const n of chunk) out[n] = data?.[`season/${n}`];
    }
    return out;
  };
  const seasons = await fetchSeasons(language);
  let episodes = Object.values(seasons).flatMap(s => s?.episodes || []);

  // Missing translations come back empty ("" overview, "Episodio 3" name): fill them in from English.
  if (!language.startsWith('en') && episodes.some(e => !e.overview || generic.test(e.name))) {
    const en = await fetchSeasons('en-US');
    const byKey = new Map(Object.values(en).flatMap(s => s?.episodes || []).map(e => [`${e.season_number}:${e.episode_number}`, e]));
    episodes = episodes.map(e => {
      const f = byKey.get(`${e.season_number}:${e.episode_number}`);
      if (!f) return e;
      return { ...e, overview: e.overview || f.overview, name: generic.test(e.name) && f.name && !generic.test(f.name) ? f.name : e.name };
    });
  }
  let overview = raw.overview;
  if (!overview && !language.startsWith('en')) overview = (await api(`/tv/${id}`, { language: 'en-US' }))?.overview || '';

  return {
    provider: 'tmdb',
    id: String(raw.id),
    title: raw.name,
    originalTitle: raw.original_name,
    overview,
    year: yearOf(raw.first_air_date),
    status: raw.status,
    genres: (raw.genres || []).map(g => g.name),
    rating: raw.vote_average ? Math.round(raw.vote_average * 10) / 10 : null,
    network: raw.networks?.[0]?.name || '',
    poster: image(raw.poster_path, 'w500'),
    backdrop: image(raw.backdrop_path, 'w1280'),
    logo: pickLogo(raw.images, language),
    externals: { imdb: raw.external_ids?.imdb_id || null, tvdb: raw.external_ids?.tvdb_id || null, tmdb: raw.id },
    credits: showCredits(raw),
    seasons: (raw.seasons || []).map(s => ({
      number: s.season_number, name: s.name, overview: s.overview || '', poster: image(s.poster_path, 'w342'), airDate: s.air_date,
    })),
    episodes: episodes.map(e => ({
      season: e.season_number,
      number: e.episode_number,
      title: e.name,
      overview: e.overview || '',
      still: image(e.still_path, 'w500'),
      airDate: e.air_date || null,
      runtime: e.runtime || null,
      rating: e.vote_average ? Math.round(e.vote_average * 10) / 10 : null,
    })),
  };
}

export async function getMovie(key, id, language = 'en-US') {
  const api = client(key);
  const raw = await api(`/movie/${id}`, { language, append_to_response: 'external_ids,images,release_dates,credits', include_image_language: imageLangs(language) });
  if (!raw) return null;
  let overview = raw.overview;
  if (!overview && !language.startsWith('en')) overview = (await api(`/movie/${id}`, { language: 'en-US' }))?.overview || '';
  const us = raw.release_dates?.results?.find(r => r.iso_3166_1 === 'US');
  return {
    provider: 'tmdb',
    id: String(raw.id),
    title: raw.title,
    originalTitle: raw.original_title,
    tagline: raw.tagline || '',
    overview,
    year: yearOf(raw.release_date),
    genres: (raw.genres || []).map(g => g.name),
    rating: raw.vote_average ? Math.round(raw.vote_average * 10) / 10 : null,
    runtime: raw.runtime || null,
    certification: us?.release_dates?.find(d => d.certification)?.certification || '',
    collection: raw.belongs_to_collection ? { id: raw.belongs_to_collection.id, name: raw.belongs_to_collection.name } : null,
    poster: image(raw.poster_path, 'w500'),
    backdrop: image(raw.backdrop_path, 'w1280'),
    logo: pickLogo(raw.images, language),
    externals: { imdb: raw.imdb_id || raw.external_ids?.imdb_id || null, tmdb: raw.id },
    credits: movieCredits(raw.credits),
  };
}

const person = (p, extra = {}) => ({ name: p.name, photo: image(p.profile_path, 'w185'), ...extra });
const uniqueBy = (list, key = x => x.name) => list.filter((x, i, a) => a.findIndex(y => key(y) === key(x)) === i);

/** Director(s), writers and the main cast of a movie, from TMDB's credits. */
export function movieCredits(c) {
  const crew = c?.crew || [];
  return {
    directors: uniqueBy(crew.filter(x => x.job === 'Director')).map(x => person(x)),
    writers: uniqueBy(crew.filter(x => ['Screenplay', 'Writer', 'Story', 'Novel'].includes(x.job))).slice(0, 4).map(x => ({ name: x.name })),
    cast: (c?.cast || []).slice().sort((a, b) => (a.order ?? 99) - (b.order ?? 99)).slice(0, 15)
      .map(x => person(x, { character: x.character || '' })),
  };
}

/** A show's creators and main cast (aggregate credits cover every season, not just the latest). */
export function showCredits(raw) {
  const agg = raw.aggregate_credits?.cast;
  const cast = agg?.length
    ? agg.slice().sort((a, b) => (a.order ?? 999) - (b.order ?? 999) || (b.total_episode_count || 0) - (a.total_episode_count || 0))
      .map(x => person(x, { character: x.roles?.[0]?.character || '' }))
    : (raw.credits?.cast || []).map(x => person(x, { character: x.character || '' }));
  return {
    directors: uniqueBy(raw.created_by || []).map(x => person(x)), // shown as "Created by"
    writers: [],
    cast: cast.slice(0, 15),
  };
}
