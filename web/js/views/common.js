// Pieces shared by several screens: "Play" for an item, the Fix Match sheet, the hero background.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { api } from '../api.js';
import { playFile } from '../nav.js';
import { Sheet, openSheet, toast, Spinner, Icon, Row, PersonCard, personHref } from '../ui.js';
import { refreshLibrary } from '../store.js';

/** Start (or resume) a show or movie from a list card or billboard. */
export async function playItem(item) {
  try {
    if (item.type === 'movie') {
      const p = item.progress;
      if (!item.fileId) return toast('No playable file');
      playFile(item.fileId, p && !p.watched ? p.position : 0);
    } else {
      const show = await api.show(item.id);
      if (!show.next) return toast(show.available ? 'You’ve watched everything you have 🎉' : 'No episodes on disk yet');
      playFile(show.next.fileId, show.next.position || 0);
    }
  } catch (err) { toast(err.message); }
}

export function HeroBackground({ src }) {
  return html`<div class="billboard-bg" style=${src ? `background-image:url('${src}')` : 'background:linear-gradient(135deg,#2a2a2e,#0d0d0f)'}></div>`;
}

export function TitleArt({ item, className = 'billboard-title' }) {
  const [broken, setBroken] = useState(false);
  if (item.logo && !broken) return html`<img class="billboard-logo" src=${item.logo} alt=${item.title} onError=${() => setBroken(true)} />`;
  return html`<h1 class=${className}>${item.title}</h1>`;
}

/** Pick the right show/movie when the automatic match got it wrong. */
export function openFixMatch(item, onDone) {
  openSheet(close => html`<${FixMatch} item=${item} close=${close} onDone=${onDone} />`);
}

function FixMatch({ item, close, onDone }) {
  const [q, setQ] = useState(item.title);
  const [year, setYear] = useState(item.year || '');
  const [results, setResults] = useState(null);
  const [busy, setBusy] = useState(false);
  const type = item.type === 'movie' ? 'movie' : 'show';

  const search = async e => {
    e?.preventDefault();
    setResults(null);
    try { setResults((await api.searchMeta(type, q, year)).results); } catch (err) { toast(err.message); setResults([]); }
  };
  useEffect(() => { search(); }, []);

  const choose = async r => {
    setBusy(true);
    try {
      await api.setMatch(item.id, r ? { provider: r.provider, id: r.id } : null);
      toast(r ? `Matched with ${r.title}` : 'Match removed');
      close();
      refreshLibrary();
      onDone?.();
    } catch (err) { toast(err.message); setBusy(false); }
  };

  return html`
    <${Sheet} title="Fix Match" onClose=${close}>
      <div class="muted small">Folder: <code>${item.folder || item.title}</code></div>
      <form class="two" style="grid-template-columns:1fr 90px" onSubmit=${search}>
        <input class="input" value=${q} onInput=${e => setQ(e.target.value)} placeholder="Title" />
        <input class="input" value=${year} onInput=${e => setYear(e.target.value)} placeholder="Year" inputmode="numeric" />
      </form>
      <button class="btn btn-line" onClick=${search}><${Icon} name="search" size=${16} /> Search</button>
      ${busy || results === null ? html`<div class="center" style="min-height:120px"><${Spinner} /></div>` : html`
        <div>
          ${results.length === 0 && html`<p class="muted">Nothing found. Try another spelling or the original title.</p>`}
          ${results.map(r => html`
            <button class="result" onClick=${() => choose(r)}>
              ${r.poster ? html`<img src=${r.poster} alt="" loading="lazy" />` : html`<div class="ph"></div>`}
              <div><b>${r.title}</b> <span class="muted">${r.year || ''}</span><p>${r.overview}</p></div>
            </button>`)}
        </div>`}
      <button class="btn btn-line" onClick=${() => choose(null)}>Don’t match this ${type}</button>
      <p class="muted small">Tip: put the id in the folder name to always get the right match, e.g. <code>Dark {tmdb-70523}</code> or <code>Breaking Bad [tvdbid-81189]</code>.</p>
    <//>`;
}

/**
 * Under a title's description: "Director: …" (a show's "Created by: …") and the first few of the cast,
 * each a link to that person. The full cast is further down the page.
 */
export function CreditLines({ item }) {
  const c = item.credits;
  if (!c) return null;
  const links = list => list.map((p, i) => html`${i ? ', ' : ''}<a href=${personHref(p.name)}>${p.name}</a>`);
  const lead = c.cast.slice(0, 4);
  return html`
    <div class="credit-lines">
      ${c.directors.length > 0 && html`<div><span>${item.type === 'show' ? 'Created by' : c.directors.length > 1 ? 'Directors' : 'Director'}:</span> ${links(c.directors)}</div>`}
      ${lead.length > 0 && html`<div><span>Cast:</span> ${links(lead)}${c.cast.length > lead.length ? html`, <a href="#cast" onClick=${e => { e.preventDefault(); document.getElementById('cast')?.scrollIntoView({ behavior: 'smooth' }); }}>more</a>` : ''}</div>`}
      ${c.writers?.length > 0 && html`<div><span>Writers:</span> ${links(c.writers)}</div>`}
    </div>`;
}

/** The full cast as a row of photos. */
export function CastRow({ credits }) {
  if (!credits?.cast?.length) return null;
  return html`<div id="cast" class="cast-row"><${Row} title="Cast">${credits.cast.map(p => html`<${PersonCard} key=${p.name} person=${p} />`)}<//></div>`;
}
