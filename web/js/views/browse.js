// "Shows" and "Movies": every title as a poster grid, with sorting and filters (genre, director or a
// show's creator). Filters live in the address (#/movies?genre=Drama&director=…), so Back keeps them and
// links from a title's page ("Drama", "Christopher Nolan") land here already filtered.
import { html, useState } from '../vendor/preact-htm.js';
import { useStore, local } from '../store.js';
import { Poster, Spinner } from '../ui.js';

const SORTS = {
  recent: { label: 'Recently Added', fn: (a, b) => b.addedAt - a.addedAt },
  az: { label: 'A–Z', fn: (a, b) => a.title.localeCompare(b.title) },
  year: { label: 'Newest', fn: (a, b) => (b.year || 0) - (a.year || 0) },
  rating: { label: 'Top Rated', fn: (a, b) => (b.rating || 0) - (a.rating || 0) },
};

/** Values used by these titles, most common first (then A–Z). */
function choices(items, pick) {
  const counts = new Map();
  for (const i of items) for (const v of pick(i)) counts.set(v, (counts.get(v) || 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export function BrowseView({ type, params = {} }) {
  const { library } = useStore();
  const [sort, setSort] = useState(local.get(`sort:${type}`, 'az'));
  const [filter, setFilter] = useState('all');
  const [genre, setGenre] = useState(params.genre || '');
  const [director, setDirector] = useState(params.director || '');
  if (!library) return html`<div class="center"><${Spinner} /></div>`;

  const all = library.items.filter(i => i.type === type);
  const genres = choices(all, i => i.genres || []);
  const directors = choices(all, i => i.directors || []);
  let items = all;
  if (filter === 'missing') items = items.filter(i => i.available < i.aired);
  if (filter === 'complete') items = items.filter(i => i.available >= i.aired);
  if (filter === 'unwatched') items = items.filter(i => !i.progress);
  if (genre) items = items.filter(i => i.genres?.includes(genre));
  if (director) items = items.filter(i => i.directors?.includes(director));
  items.sort(SORTS[sort].fn);

  // Keep the filters in the address without adding a history step for every change.
  const remember = (g, d) => {
    const q = new URLSearchParams();
    if (g) q.set('genre', g);
    if (d) q.set('director', d);
    const hash = `#/${type === 'show' ? 'shows' : 'movies'}${q.toString() ? `?${q}` : ''}`;
    history.replaceState(history.state, '', hash);
  };
  const pickGenre = g => { setGenre(g); remember(g, director); };
  const pickDirector = d => { setDirector(d); remember(genre, d); };
  const changeSort = v => { setSort(v); local.set(`sort:${type}`, v); };
  const chips = type === 'show'
    ? [['all', 'All'], ['complete', 'Complete'], ['missing', 'Missing Episodes']]
    : [['all', 'All'], ['unwatched', 'Not Started']];
  const who = type === 'show' ? 'Creator' : 'Director';
  // A filter picked from a link may name someone without titles of this kind: keep it listed so it shows.
  if (director && !directors.some(([d]) => d === director)) directors.unshift([director, 0]);
  if (genre && !genres.some(([g]) => g === genre)) genres.unshift([genre, 0]);

  return html`
    <div class="page-pad">
      <h1 class="page-title">${type === 'show' ? 'TV Shows' : 'Movies'}</h1>
      <div class="toolbar">
        <select class="select" value=${sort} onChange=${e => changeSort(e.target.value)} aria-label="Sort">
          ${Object.entries(SORTS).map(([k, s]) => html`<option value=${k}>${s.label}</option>`)}
        </select>
        ${genres.length > 0 && html`
          <select class=${'select' + (genre ? ' set' : '')} value=${genre} onChange=${e => pickGenre(e.target.value)} aria-label="Genre">
            <option value="">All Genres</option>
            ${genres.map(([g, n]) => html`<option value=${g}>${g}${n ? ` (${n})` : ''}</option>`)}
          </select>`}
        ${directors.length > 0 && html`
          <select class=${'select' + (director ? ' set' : '')} value=${director} onChange=${e => pickDirector(e.target.value)} aria-label=${who}>
            <option value="">${type === 'show' ? 'All Creators' : 'All Directors'}</option>
            ${directors.map(([d, n]) => html`<option value=${d}>${d}${n ? ` (${n})` : ''}</option>`)}
          </select>`}
        ${chips.map(([k, label]) => html`<button class=${'chip' + (filter === k ? ' on' : '')} onClick=${() => setFilter(k)}>${label}</button>`)}
        ${(genre || director) && html`<button class="chip" onClick=${() => { setGenre(''); setDirector(''); remember('', ''); }}>Clear filters</button>`}
      </div>
      ${items.length === 0 ? html`<p class="muted">${genre || director ? 'No titles match these filters.' : 'Nothing here yet.'}</p>` : html`
        <div class="grid">
          ${items.map(i => html`<div key=${i.id}>
            <${Poster} item=${i} label=${type === 'show' && i.aired && i.available < i.aired ? `${i.available}/${i.aired}` : ''} />
            <div class="grid-label">${i.title}${i.year ? ` (${i.year})` : ''}</div>
          </div>`)}
        </div>`}
    </div>`;
}
