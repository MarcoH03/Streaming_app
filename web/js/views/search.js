// Search your library by title, director (or a show's creator), actor or genre. Typos are forgiven
// ("intersteller", "cristopher nolan"): see fuzzy.js. People who match come first, then titles, best first.
import { html, useState, useEffect, useRef, useMemo } from '../vendor/preact-htm.js';
import { useStore } from '../store.js';
import { Poster, Spinner, PersonCard } from '../ui.js';
import { searchLibrary } from '../fuzzy.js';

export function SearchView({ params = {} }) {
  const { library } = useStore();
  const [q, setQ] = useState(params.q || '');
  const input = useRef();
  useEffect(() => input.current?.focus(), []);
  const results = useMemo(() => (library ? searchLibrary(library.items, q) : null), [library, q]);
  if (!library) return html`<div class="center"><${Spinner} /></div>`;

  // Remember what was typed in the address, so Back from a title returns to these results.
  const type = v => {
    setQ(v);
    history.replaceState(history.state, '', v.trim() ? `#/search?q=${encodeURIComponent(v)}` : '#/search');
  };
  const { titles, people } = results;
  const roles = p => [p.directed && `${p.directed} as director`, p.acted && `${p.acted} in the cast`].filter(Boolean).join(' · ');

  return html`
    <div class="page-pad">
      <input ref=${input} class="input search-input" type="search" placeholder="Titles, people, genres"
        value=${q} onInput=${e => type(e.target.value)} />
      ${q.trim() && !titles.length && !people.length && html`<p class="muted">Nothing in your library matches “${q}”.</p>`}
      ${people.length > 0 && html`
        <h2 class="section-title">People</h2>
        <div class="people-results">
          ${people.map(p => html`<${PersonCard} key=${p.name} person=${{ name: p.name, character: roles(p) }} />`)}
        </div>`}
      ${titles.length > 0 && html`
        ${people.length > 0 && html`<h2 class="section-title">Titles</h2>`}
        <div class="grid">
          ${titles.map(({ item, why }) => html`<div key=${item.id}><${Poster} item=${item} />
            <div class="grid-label">${item.title}${item.year ? ` (${item.year})` : ''}</div>
            ${why && html`<div class="grid-label muted">${why}</div>`}</div>`)}
        </div>`}
    </div>`;
}
