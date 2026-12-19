// A show: artwork, description, Play/Resume, and every episode of the chosen season.
// Episodes you don't have are still listed, greyed out and not playable.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { api } from '../api.js';
import { playFile, onPlayer } from '../nav.js';
import { Icon, Spinner, toast, menu, epCode, fmtDate, fmtTime } from '../ui.js';
import { refreshLibrary } from '../store.js';
import { HeroBackground, TitleArt, openFixMatch, CreditLines, CastRow } from './common.js';

export function ShowView({ id }) {
  const [show, setShow] = useState(null);
  const [error, setError] = useState(null);
  const [season, setSeason] = useState(null);

  const load = () => api.show(id).then(s => {
    setShow(s);
    setSeason(cur => cur ?? s.next?.season ?? s.seasons.find(x => x.available && x.number > 0)?.number ?? s.seasons[0]?.number ?? null);
  }).catch(e => setError(e.message));

  useEffect(() => { load(); return onPlayer(p => { if (!p) load(); }); }, [id]);

  if (!show) return html`<div class="center">${error ? html`<div class="empty"><h2>Couldn’t load this show</h2><p class="muted">${error}</p></div>` : html`<${Spinner} />`}</div>`;

  const current = show.seasons.find(s => s.number === season) || show.seasons[0];
  const next = show.next;
  const allFileIds = [].concat(...show.seasons.map(s => s.episodes)).map(e => e.fileId).filter(Boolean);

  const markAll = async watched => { await api.watched(allFileIds, watched); toast(watched ? 'Marked all as watched' : 'Cleared watch history'); load(); refreshLibrary(); };
  const more = () => menu(show.title, [
    { label: 'Fix Match…', onClick: () => openFixMatch(show, load) },
    { label: 'Refresh Info & Artwork', onClick: async () => { if (show.match) { await api.setMatch(show.id, show.match); toast('Updated'); load(); } } },
    { label: 'Mark All as Watched', onClick: () => markAll(true) },
    { label: 'Mark All as Unwatched', onClick: () => markAll(false) },
  ]);

  const years = show.year ? `${show.year}${show.status === 'Ended' ? '' : '–'}` : '';
  return html`
    <section class="detail-hero">
      <${HeroBackground} src=${show.backdrop} />
      <div class="detail-content">
        <${TitleArt} item=${show} />
        <div class="meta-line">
          ${show.rating && html`<span class="good">★ ${show.rating}</span>`}
          ${years && html`<span>${years}</span>`}
          ${show.seasonCount > 0 && html`<span>${show.seasonCount} ${show.seasonCount === 1 ? 'Season' : 'Seasons'}</span>`}
          ${show.network && html`<span>${show.network}</span>`}
          ${show.aired > 0 && html`<span class="badge">${show.available} of ${show.aired} episodes</span>`}
        </div>
        ${show.overview && html`<p class="detail-overview" onClick=${e => e.currentTarget.classList.toggle('open')}>${show.overview}</p>`}
        ${show.genres.length > 0 && html`<div class="genres">${show.genres.map((g, i) => html`${i ? ' · ' : ''}<a href=${`#/shows?genre=${encodeURIComponent(g)}`}>${g}</a>`)}</div>`}
        <${CreditLines} item=${show} />
        <div class="detail-actions">
          ${next
            ? html`<button class="btn btn-play" onClick=${() => playFile(next.fileId, next.position)}>
                <${Icon} name="play" size=${24} /> ${next.position > 0 ? 'Resume' : 'Play'} ${epCode(next.season, next.number)}</button>`
            : show.available > 0 && html`<span class="tag watched">All caught up</span>`}
          <button class="round-btn" onClick=${more} aria-label="More"><${Icon} name="more" /></button>
        </div>
        ${show.offline && html`<div class="notice"><b>Drive offline.</b> Plug in the drive with this show to watch it.</div>`}
        ${!show.matched && html`<div class="notice"><b>No episode info.</b> ${show.matchError || 'This show wasn’t matched.'} <button class="btn btn-line btn-small" style="margin-left:8px" onClick=${() => openFixMatch(show, load)}>Fix Match</button></div>`}
      </div>
    </section>

    <div class="section">
      <div class="section-head">
        <h2>Episodes</h2>
        ${show.seasons.length > 1 ? html`
          <select class="select" value=${current?.number} onChange=${e => setSeason(Number(e.target.value))} aria-label="Season">
            ${show.seasons.map(s => html`<option value=${s.number}>${s.name} (${s.available}/${s.total})</option>`)}
          </select>` : current && html`<span class="muted">${current.name}</span>`}
        ${current && html`<span class="avail">${current.available} of ${current.total} in your library</span>`}
      </div>
      ${current?.overview && html`<p class="muted" style="margin-bottom:16px;max-width:760px">${current.overview}</p>`}
      <div class="episodes">
        ${current?.episodes.map(e => html`<${EpisodeRow} key=${`${e.season}:${e.number}`} e=${e} isNext=${next && next.fileId === e.fileId} onChanged=${load} />`)}
      </div>

      ${show.extras.length > 0 && html`
        <div class="section-head"><h2>Other Files</h2><span class="avail">On disk but not in the episode list</span></div>
        <div class="extras">
          ${show.extras.map(x => html`
            <button class="extra" onClick=${() => playFile(x.fileId, x.progress && !x.progress.watched ? x.progress.position : 0)}>
              <${Icon} name="play" size=${18} /><b>${x.label}</b><span class="muted small">${x.name}</span>
            </button>`)}
        </div>`}
    </div>
    <${CastRow} credits=${show.credits} />`;
}

function EpisodeRow({ e, isNext, onChanged }) {
  const [broken, setBroken] = useState(false);
  const available = !!e.fileId;
  const watched = e.progress?.watched;
  const pct = e.progress && !watched ? e.progress.position / e.progress.duration : 0;
  const play = () => available && playFile(e.fileId, pct > 0 ? e.progress.position : 0);
  const toggle = async ev => {
    ev.stopPropagation();
    await api.watched([e.fileId], !watched);
    onChanged();
    refreshLibrary();
  };
  const cls = ['ep', available ? 'playable' : 'missing', e.upcoming && 'upcoming', isNext && 'playing'].filter(Boolean).join(' ');
  const meta = e.upcoming ? `Airs ${fmtDate(e.airDate)}` : e.runtime ? `${e.runtime}m` : '';

  return html`
    <div class=${cls} role=${available ? 'button' : undefined} tabindex=${available ? 0 : -1}
      onClick=${play} onKeyDown=${ev => ev.key === 'Enter' && ev.target === ev.currentTarget && play()} aria-disabled=${!available}
      data-airs=${e.upcoming ? `Airs ${fmtDate(e.airDate)}` : ''}>
      <div class="ep-num">${e.number}</div>
      <div class="ep-thumb">
        ${e.still && !broken ? html`<img src=${e.still} alt="" loading="lazy" onError=${() => setBroken(true)} />` : html`<div class="ep-no-thumb">${e.number}</div>`}
        ${available && html`<div class="play-overlay"><span class="play-circle"><${Icon} name="play" size=${20} /></span></div>`}
        ${pct > 0 && html`<div class="card-progress"><i style=${`width:${pct * 100}%`}></i></div>`}
      </div>
      <div class="ep-body">
        <div class="ep-head">
          <div class="ep-title">${e.season === 0 ? '' : `${e.number}. `}${e.title || `Episode ${e.number}`}</div>
          <div class="ep-tags">
            ${meta && html`<span class="ep-runtime">${meta}</span>`}
            ${pct > 0 && html`<span class="ep-runtime">${fmtTime(e.progress.duration - e.progress.position)} left</span>`}
            ${e.offline && html`<span class="tag">Drive offline</span>`}
            ${available && html`<button class=${'watch-toggle' + (watched ? ' on' : '')} onClick=${toggle} title=${watched ? 'Watched: tap to unmark' : 'Mark as watched'} aria-label=${watched ? 'Unmark watched' : 'Mark watched'}><${Icon} name="check" size=${16} stroke=${2.6} /></button>`}
          </div>
        </div>
        ${e.overview && html`<p class="ep-overview">${e.overview}</p>`}
      </div>
    </div>`;
}
