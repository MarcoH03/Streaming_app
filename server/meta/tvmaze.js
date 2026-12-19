// TVmaze (https://www.tvmaze.com/api): free, no key, shows only, English. Same source as TV Tracker.
import { getJson, limiter } from './http.js';

const BASE = 'https://api.tvmaze.com';
const limit = limiter(3);
const get = path => limit(() => getJson(BASE + path, { name: 'TVmaze' }));

const strip = h => h ? h.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : '';
const img = i => i?.original || i?.medium || null;

function searchResult(s) {
  return {
    provider: 'tvmaze', id: String(s.id), title: s.name, year: Number(s.premiered?.slice(0, 4)) || null,
    poster: s.image?.medium || null, overview: strip(s.summary),
  };
}

export async function searchShows(query) {
  const data = await get(`/search/shows?q=${encodeURIComponent(query)}`);
  return (data || []).map(r => ({ ...searchResult(r.show), relevance: r.score || 0 }));
}

/** Map a TheTVDB / IMDb id (from a folder hint) to a TVmaze id. */
export async function lookupShow({ tvdb, imdb }) {
  const s = (tvdb && await get(`/lookup/shows?thetvdb=${tvdb}`)) || (imdb && await get(`/lookup/shows?imdb=${imdb}`));
  return s ? String(s.id) : null;
}

export async function getShow(id) {
  const raw = await get(`/shows/${id}?embed[]=episodes&embed[]=seasons&embed[]=images&embed[]=cast&embed[]=crew`);
  if (!raw) return null;
  const e = raw._embedded || {};
  const images = e.images || [];
  const pick = type => images.find(i => i.type === type && i.main) || images.find(i => i.type === type);
  const backdrop = pick('background');
  const banner = pick('banner');
  return {
    provider: 'tvmaze',
    id: String(raw.id),
    title: raw.name,
    overview: strip(raw.summary),
    year: Number(raw.premiered?.slice(0, 4)) || null,
    status: raw.status,
    genres: raw.genres || [],
    rating: raw.rating?.average ?? null,
    network: raw.network?.name || raw.webChannel?.name || '',
    poster: img(raw.image),
    backdrop: backdrop?.resolutions?.original?.url || banner?.resolutions?.original?.url || null,
    logo: null,
    externals: { imdb: raw.externals?.imdb || null, tvdb: raw.externals?.thetvdb || null, tvmaze: raw.id },
    credits: tvmazeCredits(e.cast, e.crew),
    seasons: (e.seasons || []).map(s => ({
      number: s.number, name: s.name || `Season ${s.number}`, overview: strip(s.summary), poster: img(s.image), airDate: s.premiereDate,
    })),
    episodes: (e.episodes || []).filter(x => x.number != null).map(x => ({
      season: x.season,
      number: x.number,
      title: x.name,
      overview: strip(x.summary),
      still: x.image?.original || x.image?.medium || null,
      airDate: x.airdate || null,
      runtime: x.runtime || null,
      rating: x.rating?.average ?? null,
    })),
  };
}

/** Creators and main cast from TVmaze's cast & crew lists. */
export function tvmazeCredits(cast = [], crew = []) {
  const seen = new Set();
  const once = name => !seen.has(name) && seen.add(name);
  return {
    directors: crew.filter(c => c.type === 'Creator').map(c => ({ name: c.person?.name, photo: img(c.person?.image) })).filter(c => c.name),
    writers: [],
    cast: cast.filter(c => c.person?.name && once(c.person.name)).slice(0, 15)
      .map(c => ({ name: c.person.name, photo: img(c.person.image) || img(c.character?.image), character: c.character?.name || '' })),
  };
}
