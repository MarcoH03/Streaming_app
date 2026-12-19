// A movie: artwork, details, available audio & subtitle languages, Play/Resume.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { api } from '../api.js';
import { playFile, onPlayer } from '../nav.js';
import { Icon, Spinner, toast, menu, fmtRuntime, fmtTime, langName, channelsLabel } from '../ui.js';
import { refreshLibrary } from '../store.js';
import { HeroBackground, TitleArt, openFixMatch, CreditLines, CastRow } from './common.js';

export function MovieView({ id }) {
  const [movie, setMovie] = useState(null);
  const [error, setError] = useState(null);
  const load = () => api.movie(id).then(setMovie).catch(e => setError(e.message));
  useEffect(() => { load(); return onPlayer(p => { if (!p) load(); }); }, [id]);

  if (!movie) return html`<div class="center">${error ? html`<div class="empty"><h2>Couldn’t load this movie</h2><p class="muted">${error}</p></div>` : html`<${Spinner} />`}</div>`;

  const p = movie.progress;
  const resume = p && !p.watched && p.position > 30;
  const setWatched = async w => { await api.watched([movie.fileId], w); load(); refreshLibrary(); };
  const more = () => menu(movie.title, [
    { label: 'Fix Match…', onClick: () => openFixMatch(movie, load) },
    { label: p?.watched ? 'Mark as Unwatched' : 'Mark as Watched', onClick: () => setWatched(!p?.watched) },
    ...(movie.match ? [{ label: 'Refresh Info & Artwork', onClick: async () => { await api.setMatch(movie.id, movie.match); toast('Updated'); load(); } }] : []),
  ]);

  const audio = movie.tracks?.audio || [];
  const subs = movie.tracks?.subtitles || [];
  const uniq = list => [...new Set(list)];

  return html`
    <section class="detail-hero">
      <${HeroBackground} src=${movie.backdrop} />
      <div class="detail-content">
        <${TitleArt} item=${movie} />
        <div class="meta-line">
          ${movie.rating && html`<span class="good">★ ${movie.rating}</span>`}
          ${movie.year && html`<span>${movie.year}</span>`}
          ${movie.certification && html`<span class="badge">${movie.certification}</span>`}
          ${movie.runtime && html`<span>${fmtRuntime(movie.runtime)}</span>`}
          ${p?.watched && html`<span class="tag watched">Watched</span>`}
        </div>
        ${movie.tagline && html`<p style="font-style:italic;color:#ddd">${movie.tagline}</p>`}
        ${movie.overview && html`<p class="detail-overview" onClick=${e => e.currentTarget.classList.toggle('open')}>${movie.overview}</p>`}
        ${movie.genres.length > 0 && html`<div class="genres">${movie.genres.map((g, i) => html`${i ? ' · ' : ''}<a href=${`#/movies?genre=${encodeURIComponent(g)}`}>${g}</a>`)}</div>`}
        <${CreditLines} item=${movie} />
        <div class="detail-actions">
          <button class="btn btn-play" onClick=${() => playFile(movie.fileId, resume ? p.position : 0)} disabled=${!movie.fileId}>
            <${Icon} name="play" size=${24} /> ${resume ? `Resume · ${fmtTime(p.duration - p.position)} left` : 'Play'}
          </button>
          ${resume && html`<button class="btn btn-gray" onClick=${() => playFile(movie.fileId, 0)}>Start Over</button>`}
          <button class="round-btn" onClick=${more} aria-label="More"><${Icon} name="more" /></button>
        </div>
        ${resume && html`<div class="progress-bar" style="max-width:320px"><i style=${`width:${(p.position / p.duration) * 100}%`}></i></div>`}
        <div class="tracks">
          ${audio.length > 0 && html`<div><b>Audio:</b> ${audio.map(a => `${langName(a.lang)} ${channelsLabel(a.channels)}`).join(', ')}</div>`}
          ${subs.length > 0 && html`<div><b>Subtitles:</b> ${uniq(subs.map(s => langName(s.lang) + (s.forced ? ' (Forced)' : ''))).join(', ')}</div>`}
        </div>
        ${movie.offline && html`<div class="notice"><b>Drive offline.</b> Plug in the drive with this movie to watch it.</div>`}
        ${!movie.matched && html`<div class="notice"><b>No poster or description.</b> ${movie.matchError || 'Movies need a free TMDB key (Settings → Metadata).'}
          <button class="btn btn-line btn-small" style="margin-left:8px" onClick=${() => openFixMatch(movie, load)}>Fix Match</button></div>`}
        ${movie.versions.length > 1 && html`<div class="tracks"><b>Versions:</b>${movie.versions.map(v => html`<button class="extra" onClick=${() => playFile(v.fileId, 0)}><${Icon} name="play" size=${16} />${v.height ? `${v.height}p · ` : ''}${v.name}</button>`)}</div>`}
      </div>
    </section>
    <${CastRow} credits=${movie.credits} />`;
}
