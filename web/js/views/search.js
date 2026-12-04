// Search your library by title or genre.
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { useStore } from '../store.js';
import { Poster, Spinner } from '../ui.js';

const fold = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function SearchView() {
  const { library } = useStore();
  const [q, setQ] = useState('');
  const input = useRef();
  useEffect(() => input.current?.focus(), []);
  if (!library) return html`<div class="center"><${Spinner} /></div>`;

  const needle = fold(q.trim());
  const results = needle
    ? library.items.filter(i => fold(i.title).includes(needle) || i.genres.some(g => fold(g).includes(needle)))
    : [];

  return html`
    <div class="page-pad">
      <input ref=${input} class="input" style="font-size:18px;padding:14px 16px;margin-bottom:24px" type="search"
        placeholder="Titles, genres" value=${q} onInput=${e => setQ(e.target.value)} />
      ${needle && results.length === 0 && html`<p class="muted">No titles match “${q}”.</p>`}
      <div class="grid">
        ${results.map(i => html`<div key=${i.id}><${Poster} item=${i} /><div class="grid-label">${i.title}</div></div>`)}
      </div>
    </div>`;
}
