// "Shows" and "Movies": every title as a poster grid, with sorting.
import { html, useState } from '../vendor/preact-htm.js';
import { useStore, local } from '../store.js';
import { Poster, Spinner } from '../ui.js';

const SORTS = {
  recent: { label: 'Recently Added', fn: (a, b) => b.addedAt - a.addedAt },
  az: { label: 'A–Z', fn: (a, b) => a.title.localeCompare(b.title) },
  year: { label: 'Newest', fn: (a, b) => (b.year || 0) - (a.year || 0) },
  rating: { label: 'Top Rated', fn: (a, b) => (b.rating || 0) - (a.rating || 0) },
};

export function BrowseView({ type }) {
  const { library } = useStore();
  const [sort, setSort] = useState(local.get(`sort:${type}`, 'az'));
  const [filter, setFilter] = useState('all');
  if (!library) return html`<div class="center"><${Spinner} /></div>`;

  let items = library.items.filter(i => i.type === type);
  if (filter === 'missing') items = items.filter(i => i.available < i.aired);
  if (filter === 'complete') items = items.filter(i => i.available >= i.aired);
  if (filter === 'unwatched') items = items.filter(i => !i.progress);
  items.sort(SORTS[sort].fn);

  const changeSort = v => { setSort(v); local.set(`sort:${type}`, v); };
  const chips = type === 'show'
    ? [['all', 'All'], ['complete', 'Complete'], ['missing', 'Missing Episodes']]
    : [['all', 'All'], ['unwatched', 'Not Started']];

  return html`
    <div class="page-pad">
      <h1 class="page-title">${type === 'show' ? 'TV Shows' : 'Movies'}</h1>
      <div class="toolbar">
        <select class="select" value=${sort} onChange=${e => changeSort(e.target.value)} aria-label="Sort">
          ${Object.entries(SORTS).map(([k, s]) => html`<option value=${k}>${s.label}</option>`)}
        </select>
        ${chips.map(([k, label]) => html`<button class=${'chip' + (filter === k ? ' on' : '')} onClick=${() => setFilter(k)}>${label}</button>`)}
      </div>
      ${items.length === 0 ? html`<p class="muted">Nothing here yet.</p>` : html`
        <div class="grid">
          ${items.map(i => html`<div key=${i.id}>
            <${Poster} item=${i} label=${type === 'show' && i.aired && i.available < i.aired ? `${i.available}/${i.aired}` : ''} />
            <div class="grid-label">${i.title}${i.year ? ` (${i.year})` : ''}</div>
          </div>`)}
        </div>`}
    </div>`;
}
