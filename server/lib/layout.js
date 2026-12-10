// Season layouts. Some providers number a long anime as one season with continuous episode numbers
// (TMDB: Jujutsu Kaisen 1–59), while your folders, the broadcast and TVmaze split it into seasons
// (Season 2 = Hidden Inventory + Shibuya). When your files fit a split layout better, the show is shown that
// way: the provider's episodes in order, cut into the layout's seasons. Titles, descriptions and pictures
// stay the provider's.

const DAY = 86400e3;
const keyOf = (s, n) => `${s}:${n}`;

/**
 * @param metaEps  the provider's episodes, sorted by season then number
 * @param files    files on disk: [{ season, episodes: [numbers] }] (season null for absolute-numbered files)
 * @param alt      another source's seasons, e.g. TVmaze: [{ number, count, firstAirDate, name, poster, overview }]
 * @returns null (the provider's own seasons fit best) or
 *          { source, seasons: [{ number, name, poster, overview }], toMeta(season, episode) → 'S:N' | null,
 *            toView(metaEpisode) → { season, number } }
 */
export function seasonLayout(metaEps, files, alt = null) {
  const regular = metaEps.filter(e => e.season > 0);
  const mine = files.filter(f => f.season > 0 && f.episodes?.length);
  if (!regular.length || !mine.length) return null;
  const metaKeys = new Set(metaEps.map(e => keyOf(e.season, e.number)));
  const fitOf = toKey => {
    let fits = 0, all = 0;
    for (const f of mine) for (const n of f.episodes) { all++; if (toKey(f.season, n)) fits++; }
    return all ? fits / all : 1;
  };
  const direct = fitOf((s, n) => metaKeys.has(keyOf(s, n)));
  if (direct >= 0.95) return null;

  const candidates = [];
  if (alt?.length) candidates.push(build('tvmaze', alt, regular, true));
  // From the folders: each season ends at the highest episode number you have of it.
  const folderSeasons = [...new Set(mine.map(f => f.season))].sort((a, b) => a - b);
  const maxEp = s => Math.max(...mine.filter(f => f.season === s).flatMap(f => f.episodes));
  candidates.push(build('folders', folderSeasons.map(s => ({ number: s, count: maxEp(s) })), regular, false));

  let best = null;
  for (const c of candidates) {
    if (!c) continue;
    c.fit = fitOf(c.toMeta);
    if (c.fit > direct + 0.1 && (!best || c.fit > best.fit)) best = c;
  }
  return best;
}

/** Cut the provider's episodes (in order) into the given seasons. */
function build(source, seasons, regular, byDate) {
  const list = seasons.filter(s => s.number > 0 && s.count > 0).sort((a, b) => a.number - b.number);
  if (!list.length) return null;
  // Where each season starts in the provider's list: the episode that aired the same day as the season's
  // first one (dates don't depend on language), else right after the previous season.
  const starts = [];
  let next = 0;
  for (const s of list) {
    let at = next;
    if (byDate && s.firstAirDate) {
      const t = Date.parse(s.firstAirDate);
      const i = regular.findIndex((e, k) => k >= next - 2 && e.airDate && Math.abs(Date.parse(e.airDate) - t) <= DAY);
      if (i >= 0) at = i;
    }
    starts.push(at);
    next = at + s.count;
  }
  const index = new Map(regular.map((e, i) => [e, i]));
  const seasonAt = i => { let k = -1; for (let j = 0; j < list.length; j++) if (i >= starts[j]) k = j; return k; };
  // Before the first season starts (rare): leave those episodes where the provider put them.
  return {
    source,
    seasons: list.map(s => ({ number: s.number, name: s.name || `Season ${s.number}`, poster: s.poster || null, overview: s.overview || '' })),
    toMeta(season, episode) {
      const j = list.findIndex(s => s.number === season);
      if (j < 0) return null;
      const limit = j + 1 < list.length ? starts[j + 1] : Infinity; // the last season runs on to the end
      const i = starts[j] + episode - 1;
      if (i >= limit || i >= regular.length) return null;
      return keyOf(regular[i].season, regular[i].number);
    },
    toView(e) {
      if (!(e.season > 0)) return { season: e.season, number: e.number };
      const i = index.get(e) ?? -1;
      const j = i < 0 ? -1 : seasonAt(i);
      if (j < 0) return { season: e.season, number: e.number };
      return { season: list[j].number, number: i - starts[j] + 1 };
    },
  };
}
