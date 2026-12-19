// A person: their photo, and what of theirs is in your library — what they directed (or created) and
// what they act in.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { api } from '../api.js';
import { Poster, Spinner } from '../ui.js';

export function PersonView({ name }) {
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api.person(name).then(setP).catch(e => setError(e.message)); }, [name]);
  if (!p) return html`<div class="center">${error ? html`<p class="muted">${error}</p>` : html`<${Spinner} />`}</div>`;

  const directedLabel = p.directed.every(i => i.type === 'show') ? 'Created' : 'Directed';
  const grid = (list, sub) => html`
    <div class="grid">
      ${list.map(i => html`<div key=${i.id}><${Poster} item=${i} /><div class="grid-label">${i.title}${i.year ? ` (${i.year})` : ''}</div>
        ${sub?.(i) && html`<div class="grid-label muted">${sub(i)}</div>`}</div>`)}
    </div>`;
  return html`
    <div class="page-pad">
      <div class="person-head">
        <span class="person-photo big">${p.photo ? html`<img src=${p.photo} alt="" />` : html`<span>${name.split(' ').map(w => w[0]).slice(0, 2).join('')}</span>`}</span>
        <div>
          <h1 class="page-title" style="margin:0">${p.name}</h1>
          <p class="muted">${[p.directed.length && `${directedLabel} ${p.directed.length}`, p.acted.length && `in the cast of ${p.acted.length}`].filter(Boolean).join(' · ')} in your library</p>
        </div>
      </div>
      ${p.directed.length > 0 && html`<h2 class="section-title">${directedLabel}</h2>${grid(p.directed)}`}
      ${p.acted.length > 0 && html`<h2 class="section-title">Acting</h2>${grid(p.acted, i => i.character && `as ${i.character}`)}`}
      ${!p.directed.length && !p.acted.length && html`<p class="muted">Nothing with ${name} in your library.</p>`}
    </div>`;
}
