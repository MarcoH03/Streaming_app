// Turn folder and file names into "which show / season / episode" or "which movie".
// Pure functions with no I/O, so they're easy to test (see test/parse.test.js).
import { normLang } from './lang.js';

export const VIDEO_EXT = new Set(['mkv', 'mp4', 'm4v', 'mov', 'avi', 'ts', 'm2ts', 'mts', 'wmv', 'webm', 'mpg', 'mpeg', 'flv', 'ogm', 'divx', 'vob']);
export const TEXT_SUB_EXT = new Set(['srt', 'vtt', 'ass', 'ssa']);
export const DISC_EXT = new Set(['iso', 'img']);

/** Folders whose contents are bonus material, not episodes or movies. */
const EXTRAS_DIR = /^(extras?|featurettes?|behind[ ._-]the[ ._-]scenes|deleted[ ._-]scenes|interviews?|scenes|shorts|trailers?|samples?|bonus|other|making[ ._-]of|@eaDir|#recycle|\$RECYCLE\.BIN|System Volume Information|lost\+found)$/i;
/** Ripped disc folder structures that must be converted (e.g. with MakeMKV) before they can be played. */
export const DISC_DIR = /^(VIDEO_TS|BDMV|AUDIO_TS|CERTIFICATE)$/i;

export const isHidden = name => name.startsWith('.') || name.startsWith('._');
export const isExtrasDir = name => EXTRAS_DIR.test(name);
export const extOf = name => { const i = name.lastIndexOf('.'); return i < 0 ? '' : name.slice(i + 1).toLowerCase(); };
export const stripExt = name => { const i = name.lastIndexOf('.'); return i <= 0 ? name : name.slice(0, i); };

/** Words that start the "release info" part of a name: everything from there on is noise. */
const RELEASE_TAGS = /(?:^|[\s.\-_[(])(?:480p|576p|720p|1080[pi]|2160p|4k|uhd|hdr10?\+?|dv|bluray|blu-ray|bdrip|brrip|bdremux|remux|dvdrip|dvd|dvd5|dvd9|webrip|web-dl|webdl|web|hdtv|hdrip|x264|x265|h\.?264|h\.?265|hevc|avc|10bit|8bit|aac(?:2\.0)?|ac3|eac3|ddp?5\.1|dts(?:-hd)?|truehd|atmos|proper|repack|extended|unrated|remastered|multi|dual[\s._-]?audio|complete|latino|castellano|spanish|english|subbed|dubbed|vose?|nf|amzn|dsnp|hmax|atvp)(?=$|[\s.\-_\])])/i;

const ID_HINT = /[[{(]\s*(tmdb|tmdbid|tvdb|tvdbid|imdb|imdbid|tvmaze|tvmazeid)\s*[-=: ]\s*(tt\d+|\d+)\s*[\]})]/i;

/** Finds an id hint like "{tmdb-1429}", "[tvdbid-305074]" or "{imdb-tt0903747}" that forces a match. */
export function parseIdHint(s) {
  const m = s.match(ID_HINT);
  if (!m) return null;
  const kind = m[1].toLowerCase().replace(/id$/, '');
  return { provider: kind, id: m[2] };
}

/** "Breaking.Bad.(2008).720p" → { title: "Breaking Bad", year: 2008 } */
export function cleanTitle(raw) {
  let s = String(raw).replace(ID_HINT, ' ');
  // Scene-style names use dots/underscores as spaces. Keep dots in names that already have spaces ("Mr. Robot").
  if (!/\s/.test(s.replace(/[._]/g, '')) || !s.includes(' ')) s = s.replace(/[._]+/g, ' ');
  s = s.replace(/_/g, ' ');
  s = s.replace(/\[[^\]]*\]/g, ' ');      // [SubsPlease], [1080p], [ABCD1234]

  let year = null;
  // A year in brackets, or after the title (never the very first word: "1917", "2001 A Space Odyssey").
  const yearRe = /(?:\(|\s)((?:19|20)\d{2})(?:\)|\s|$)/g;
  let m;
  while ((m = yearRe.exec(s))) {
    if (m.index === 0 && !s.startsWith('(')) continue;
    year = Number(m[1]);
    s = s.slice(0, m.index);
    break;
  }
  const tag = s.match(RELEASE_TAGS);
  if (tag && tag.index > 0) s = s.slice(0, tag.index);
  s = s.replace(/\([^)]*\)/g, ' ')         // leftover (...) groups
    .replace(/\s+-\s*$|^\s*-\s+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/[\s\-–:,]+$/, '');
  return { title: s, year };
}

const SEASON_DIR = /^(?:season|series|temporada|saison|staffel|stagione|seizoen|sezon|s)[\s._-]*(\d{1,3})(?!\d)/i;
const SPECIALS_DIR = /^(?:specials?|especiale?s|season[\s._-]*0+|temporada[\s._-]*0+|ovas?|oads?)$/i;

/** "Season 01" → 1, "Temporada 2" → 2, "Specials" → 0, otherwise null. */
export function parseSeasonDir(name) {
  const n = name.trim();
  if (SPECIALS_DIR.test(n)) return 0;
  const m = n.match(SEASON_DIR);
  return m ? Number(m[1]) : null;
}

const range = (a, b) => {
  if (b < a || b - a > 9) return [a];
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
};

/**
 * Finds season/episode numbers in a file name (without extension).
 * Returns { season|null, episodes: [n…], absolute|null, index } or null.
 * `index` is where the marker starts, so the text before it can serve as a show name.
 */
export function parseEpisodeMarker(name) {
  let m;
  // S01E02, s1e2, S01.E02, S01 E02, S01E01E02, S01E01-E02, S01E01-02
  m = name.match(/(?:^|[^a-z0-9])s(\d{1,3})[\s._-]?e(\d{1,4})((?:[-_]?e\d{1,4}|-\d{1,4}(?![\dpi]))*)(?![\d])/i);
  if (m) {
    const first = Number(m[2]);
    let eps = [first];
    if (m[3]) {
      const extra = m[3].match(/\d+/g).map(Number);
      const last = extra.at(-1);
      eps = /-/.test(m[3]) && extra.length === 1 ? range(first, last) : [first, ...extra.filter(n => n > first)];
    }
    return { season: Number(m[1]), episodes: eps, absolute: null, index: m.index };
  }
  // 1x02, 01x02, 1x02-03
  m = name.match(/(?:^|[^a-z0-9])(\d{1,2})x(\d{2,3})(?:-(\d{2,3}))?(?![\d])/i);
  if (m) {
    const first = Number(m[2]);
    return { season: Number(m[1]), episodes: m[3] ? range(first, Number(m[3])) : [first], absolute: null, index: m.index };
  }
  // "Season 1 Episode 3", "Temporada 1 Capitulo 3"
  m = name.match(/(?:season|temporada|saison|staffel)[\s._-]*(\d{1,2})[\s._-]*(?:-\s*)?(?:episode|episodio|ep|cap[ií]tulo|cap|[ée]pisode|folge)[\s._-]*(\d{1,4})(?!\d)/i);
  if (m) return { season: Number(m[1]), episodes: [Number(m[2])], absolute: null, index: m.index };
  // Spanish releases: "Cap.102" = season 1 episode 2, "Cap.1012" = season 10 episode 12
  m = name.match(/(?:^|[^a-z])cap\.?\s?(\d{1,2})(\d{2})(?!\d)/i);
  if (m) return { season: Number(m[1]), episodes: [Number(m[2])], absolute: null, index: m.index };
  // Episode only (season comes from the folder): "E03", "Ep 3", "Episode 03", "Capitulo 3"
  m = name.match(/(?:^|[^a-z0-9])(?:e|ep|episode|episodio|cap[ií]tulo|cap|chapter|[ée]pisode|folge)[\s._-]?(\d{1,4})(?!\d)/i);
  if (m) return { season: null, episodes: [Number(m[1])], absolute: null, index: m.index };
  // Anime style: "[Group] Show - 03 [1080p]", "Show - 1015v2"
  m = name.match(/\s-\s(\d{1,4})(?:v\d)?(?=$|[\s[(._])/);
  if (m && !/^(19|20)\d{2}$/.test(m[1])) return { season: null, episodes: [], absolute: Number(m[1]), index: m.index };
  // Leading number: "03 - Title", "03"
  m = name.match(/^(\d{1,3})(?=$|[\s._-])/);
  if (m) return { season: null, episodes: [], absolute: Number(m[1]), index: 0, leading: true };
  // Trailing number after release tags are removed: "Show Name 03"
  const cleaned = name.replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').trim();
  m = cleaned.match(/[\s._-](\d{1,3})$/);
  if (m) return { season: null, episodes: [], absolute: Number(m[1]), index: name.indexOf(m[1], Math.max(0, m.index - 2)) - 1 };
  return null;
}

/**
 * Parse a file inside a "shows" library.
 * @param {string} rel path relative to the library root, with '/' separators
 * Returns { show: { folder, title, year, hint }, season, episodes, absolute } or null when it isn't an episode.
 */
export function parseShowFile(rel) {
  const parts = rel.split('/');
  const file = parts.pop();
  const base = stripExt(file);

  // Show folder = first folder under the root, unless that folder is itself a season folder.
  let showFolder = parts.length && parseSeasonDir(parts[0]) === null ? parts[0] : null;
  // Season from the closest folder that looks like one ("Show/Season 2/Disc 1/…" works too).
  let folderSeason = null;
  for (let i = parts.length - 1; i >= (showFolder ? 1 : 0); i--) {
    const s = parseSeasonDir(parts[i]);
    if (s !== null) { folderSeason = s; break; }
  }

  const marker = parseEpisodeMarker(base);
  if (!marker) return null;

  let { season, episodes, absolute } = marker;
  if (season === null) {
    if (folderSeason !== null) {
      // A number with a season folder is that season's episode number.
      if (!episodes.length && absolute !== null) { episodes = [absolute]; absolute = null; }
      season = folderSeason;
    } else if (episodes.length && absolute === null) {
      // "E05" with no season anywhere: treat as an absolute number.
      absolute = episodes[0];
      episodes = [];
    }
  }
  // A bare trailing/leading number with no show folder isn't enough to go on.
  if (!showFolder && season === null && (marker.leading || marker.index <= 0)) return null;

  let showName = showFolder;
  if (!showName) {
    showName = base.slice(0, Math.max(0, marker.index)).replace(/[\s._-]+$/, '');
    if (!showName) return null;
  }
  const { title, year } = cleanTitle(showName);
  if (!title) return null;
  return {
    show: { folder: showFolder || title, title, year, hint: parseIdHint(showFolder || base) },
    season,
    episodes,
    absolute: season === null ? absolute : null,
  };
}

/**
 * Parse a file inside a "movies" library.
 * @param {string} rel path relative to the root
 * @param {number} siblingsInFolder number of video files in the same folder (collections hold several movies)
 */
export function parseMovieFile(rel, siblingsInFolder = 1) {
  const parts = rel.split('/');
  const file = parts.pop();
  const base = stripExt(file);
  const fromFile = cleanTitle(base);
  // Use the movie's own folder if it holds just this movie ("Spirited Away (2001)/movie.mkv").
  const folder = parts.at(-1);
  if (folder && siblingsInFolder === 1) {
    const fromFolder = cleanTitle(folder);
    const pickFolder = fromFolder.title && (fromFolder.year || !fromFile.year);
    if (pickFolder) {
      return {
        folder: parts.join('/'),
        title: fromFolder.title,
        year: fromFolder.year || fromFile.year,
        hint: parseIdHint(folder) || parseIdHint(base),
      };
    }
  }
  if (!fromFile.title) return null;
  return { folder: [...parts, base].join('/'), title: fromFile.title, year: fromFile.year, hint: parseIdHint(base) };
}

/**
 * Sidecar subtitle next to a video: "Show S01E03.es.forced.srt" → { lang: 'es', forced: true, sdh: false }.
 * `videoBase` is the video name without extension; returns null when the subtitle isn't for that video.
 */
export function matchSidecar(subFile, videoBase) {
  const subBase = stripExt(subFile);
  let rest;
  if (subBase === videoBase) rest = '';
  else if (subBase.startsWith(videoBase + '.')) rest = subBase.slice(videoBase.length + 1);
  else {
    // Same folder, different naming, same episode code ("MHA S01E03.srt" for "My Hero Academia - S01E03.mkv").
    const a = parseEpisodeMarker(subBase.replace(/\.[a-z]{2,3}(?:-[a-z0-9]+)?(?:\.(?:forced|sdh|cc|hi))*$/i, ''));
    const b = parseEpisodeMarker(videoBase);
    if (!a || !b || a.season === null || a.season !== b.season || a.episodes[0] !== b.episodes[0]) return null;
    rest = (subBase.match(/\.([a-z]{2,3}(?:-[a-z0-9]+)?(?:\.(?:forced|sdh|cc|hi))*)$/i) || [])[1] || '';
  }
  const tokens = rest.split(/[.\s_-]+/).filter(Boolean);
  let lang = '', forced = false, sdh = false;
  const labels = [];
  for (const t of tokens) {
    const low = t.toLowerCase();
    if (low === 'forced' || low === 'forzados' || low === 'forzado') forced = true;
    else if (low === 'sdh' || low === 'cc' || low === 'hi') sdh = true;
    else if (!lang && normLang(low)) lang = normLang(low);
    else labels.push(t);
  }
  return { lang, forced, sdh, label: labels.join(' ') };
}
