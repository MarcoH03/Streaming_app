// Home: a big billboard, then rows: Continue Watching, Recently Added, Shows, Movies and genres.
import { html, useMemo } from '../vendor/preact-htm.js';
import { useStore } from '../store.js';
import { Poster, Row, Icon, Spinner, epCode, fmtTime } from '../ui.js';
import { playFile } from '../nav.js';
import { playItem, HeroBackground, TitleArt } from './common.js';
import { TV } from '../tv.js';

export function HomeView() {
  const { library, status, error } = useStore();
  const items = library?.items || [];

  // Billboard: something you're watching, else a random title with artwork (stable while the page is open).
  const hero = useMemo(() => {
    const cw = library?.continueWatching?.[0];
    const byId = cw && items.find(i => i.id === cw.itemId && i.backdrop);
    if (byId) return byId;
    const pool = items.filter(i => i.backdrop);
    return pool[Math.floor(Math.random() * pool.length)] || null;
  }, [library && items.length]);

  if (!library) return html`<div class="center">${error ? html`<div class="empty"><h2>Can’t reach the server</h2><p class="muted">${error}</p></div>` : html`<${Spinner} />`}</div>`;

  if (!status?.libraries?.length) {
    return html`<div class="center page-pad"><div class="empty">
      <div style="font-size:54px">🍿</div>
      <h2>Welcome to Home Cinema</h2>
      <p class="muted">Point it at the folders on your hard drive that hold your shows and movies. It will find the episodes, get posters and descriptions, and you can start watching on any device at home.</p>
      <a class="btn btn-accent" href="#/settings">Add a Folder</a>
    </div></div>`;
  }
  if (!items.length) {
    return html`<div class="center page-pad"><div class="empty">
      ${status.scan.running ? html`<${Spinner} /><h2>Looking through your folders…</h2><p class="muted">${status.scan.phase} ${status.scan.total ? `(${status.scan.done}/${status.scan.total})` : ''}</p>`
        : html`<h2>Nothing found yet</h2><p class="muted">No videos were found in your folders. Check the folder paths and the Library Health list in Settings.</p><a class="btn btn-line" href="#/settings">Open Settings</a>`}
    </div></div>`;
  }

  const shows = items.filter(i => i.type === 'show');
  const movies = items.filter(i => i.type === 'movie');
  const recent = items.slice().sort((a, b) => b.addedAt - a.addedAt).slice(0, 20);
  const az = list => list.slice().sort((a, b) => a.title.localeCompare(b.title));

  const genreCounts = {};
  for (const i of items) for (const g of i.genres) genreCounts[g] = (genreCounts[g] || 0) + 1;
  const genres = Object.entries(genreCounts).filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).slice(0, 10).map(([g]) => g);
  const extras = moreRows(items, movies);
  // Genre rows with the other kinds of rows mixed in between, so Home isn't a wall of genres.
  const lower = [];
  for (let i = 0; i < Math.max(genres.length, extras.length); i++) {
    if (genres[i]) lower.push({ title: genres[i], list: items.filter(x => x.genres.includes(genres[i])) });
    if (extras[i]) lower.push(extras[i]);
  }

  return html`
    ${hero ? html`<${Billboard} item=${hero} />` : null}
    <div class=${'rows' + (hero ? '' : ' no-hero')}>
      ${library.continueWatching.length > 0 && html`
        <${Row} title="Continue Watching">
          ${library.continueWatching.map(c => html`<${ContinueCard} key=${c.fileId} c=${c} />`)}
        <//>`}
      ${recent.length > 0 && html`<${Row} title="Recently Added">${recent.map(i => html`<${Poster} key=${i.id} item=${i} />`)}<//>`}
      ${extras.top && html`<${Row} title="Top Rated">${extras.top.map(i => html`<${Poster} key=${i.id} item=${i} />`)}<//>`}
      ${shows.length > 0 && html`<${Row} title="TV Shows">${az(shows).map(i => html`<${Poster} key=${i.id} item=${i} />`)}<//>`}
      ${movies.length > 0 && html`<${Row} title="Movies">${az(movies).map(i => html`<${Poster} key=${i.id} item=${i} />`)}<//>`}
      ${lower.map(r => html`<${Row} key=${r.title} title=${r.title}>${r.list.map(i => html`<${Poster} key=${i.id} item=${i} />`)}<//>`)}
    </div>`;
}

/**
 * More ways to browse, each only when the library has enough to fill it: top rated, films not seen yet,
 * a director's (or creator's) work, a decade, short films. Returns a list of rows, plus .top for Top Rated.
 */
function moreRows(items, movies) {
  const rows = [];
  const enough = (list, n = 4) => list.length >= n;
  const top = items.filter(i => i.rating >= 7).sort((a, b) => b.rating - a.rating).slice(0, 20);

  const unseen = movies.filter(m => !m.progress).sort((a, b) => (b.rating || 0) - (a.rating || 0));
  if (enough(unseen) && unseen.length < movies.length) rows.push({ title: 'Movies You Haven’t Seen', list: unseen });

  // People with two or more titles in the library, most prolific first.
  const byPerson = new Map();
  for (const i of items) for (const d of i.directors || []) byPerson.set(d, [...(byPerson.get(d) || []), i]);
  const people = [...byPerson.entries()].filter(([, l]) => l.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 4);

  const decades = new Map();
  for (const i of items) if (i.year) { const d = Math.floor(i.year / 10) * 10; decades.set(d, [...(decades.get(d) || []), i]); }
  const eras = [...decades.entries()].filter(([, l]) => enough(l, 3)).sort((a, b) => b[1].length - a[1].length).slice(0, 3);

  const short = movies.filter(m => m.runtime && m.runtime <= 100);

  // Interleave the kinds, so consecutive rows feel different.
  const queue = [
    ...people.map(([name, list]) => ({ title: `${list.every(i => i.type === 'show') ? 'Created' : 'Directed'} by ${name}`, list: list.sort((a, b) => (b.year || 0) - (a.year || 0)) })),
  ];
  eras.forEach(([d, list], k) => queue.splice(k * 2 + 1, 0, { title: `From the ${d}s`, list: list.sort((a, b) => (a.year || 0) - (b.year || 0)) }));
  if (enough(short)) queue.splice(2, 0, { title: 'Under 100 Minutes', list: short });
  rows.push(...queue);
  rows.top = enough(top) ? top : null;
  return rows;
}

function Billboard({ item }) {
  return html`
    <section class="billboard">
      <${HeroBackground} src=${item.backdrop} />
      <div class="billboard-content">
        <${TitleArt} item=${item} />
        <p class="billboard-overview">${item.overview}</p>
        <div class="billboard-actions">
          <button class="btn btn-play" onClick=${() => playItem(item)}><${Icon} name="play" size=${24} /> Play</button>
          <a class="btn btn-gray" href=${`#/${item.type}/${item.id}`}><${Icon} name="info" size=${22} /> More Info</a>
        </div>
      </div>
    </section>`;
}

function ContinueCard({ c }) {
  const pct = c.duration ? Math.min(1, c.position / c.duration) : 0;
  const sub = c.type === 'episode'
    ? `${c.upNext ? 'Up next · ' : ''}${epCode(c.episode.season, c.episode.number)} ${c.episode.title || ''}`
    : c.duration ? `${fmtTime(c.duration - c.position)} left` : '';
  return html`
    <div class="wide-card">
      <button class="wide-thumb" style="width:100%" onClick=${() => playFile(c.fileId, c.position)} aria-label=${`Play ${c.title}`}>
        ${c.image ? html`<img src=${c.image} alt="" loading="lazy" />` : null}
        <div class="play-overlay"><span class="play-circle"><${Icon} name="play" size=${20} /></span></div>
        ${pct > 0 && html`<div class="card-progress"><i style=${`width:${pct * 100}%`}></i></div>`}
      </button>
      <a class="wide-meta" tabindex=${TV ? -1 : undefined} href=${`#/${c.type === 'movie' ? 'movie' : 'show'}/${c.itemId}`}><b>${c.title}</b><span>${sub}</span></a>
    </div>`;
}
