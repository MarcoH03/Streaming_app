// Shared building blocks: icons, posters, sheets, toasts and formatting helpers.
import { html, useState, useEffect, useRef } from './vendor/preact-htm.js';
import { TV, onBack, focusFirstIn, focusEl } from './tv.js';

// ---------- Icons (SF Symbols-like strokes) ----------
const PATHS = {
  play: '<path d="M7 4.5v15l12.5-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.2v.1"/>',
  back: '<path d="M15 4l-8 8 8 8"/>',
  close: '<path d="M5 5l14 14M19 5L5 19"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5L21 21"/>',
  gear: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.5v2.6M12 18.9v2.6M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M2.5 12h2.6M18.9 12h2.6M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8"/>',
  home: '<path d="M3.5 11L12 4l8.5 7M6 9.5V20h4.5v-6h3v6H18V9.5"/>',
  tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8"/>',
  film: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M8 3.5v17M16 3.5v17M3.5 8H8M3.5 12H8M3.5 16H8M16 8h4.5M16 12h4.5M16 16h4.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  more: '<circle cx="5" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="19" cy="12" r="1.3" fill="currentColor"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h4.2l2 2.2h8.8A1.5 1.5 0 0 1 21 8.7v9.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  drive: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 12h.1M17 12h-4"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  next: '<path d="M5 5v14l10-7zM18 5v14"/>',
  rewind: '<path d="M11.5 5.5A7.5 7.5 0 1 1 4.6 10"/><path d="M4 4.5v5.5h5.5"/><text x="12" y="16" font-size="8.5" text-anchor="middle" fill="currentColor" stroke="none" font-weight="700" font-family="-apple-system,system-ui">10</text>',
  forward: '<path d="M12.5 5.5A7.5 7.5 0 1 0 19.4 10"/><path d="M20 4.5v5.5h-5.5"/><text x="12" y="16" font-size="8.5" text-anchor="middle" fill="currentColor" stroke="none" font-weight="700" font-family="-apple-system,system-ui">10</text>',
  subtitles: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M6.5 11h4M12.5 11h5M6.5 15h7M15.5 15h2"/>',
  fullscreen: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  exitFullscreen: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
  airplay: '<path d="M6 17H4.5A1.5 1.5 0 0 1 3 15.5v-10A1.5 1.5 0 0 1 4.5 4h15A1.5 1.5 0 0 1 21 5.5v10a1.5 1.5 0 0 1-1.5 1.5H18"/><path d="M12 14l5 6H7z" fill="currentColor"/>',
  pip: '<rect x="2.5" y="4.5" width="19" height="15" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1" fill="currentColor"/>',
  volume: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>',
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v5h-5"/>',
  warning: '<path d="M12 3.5L2.5 20h19z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
};

export function Icon({ name, size = 22, stroke = 2 }) {
  return html`<svg width=${size} height=${size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width=${stroke}
    stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML=${{ __html: PATHS[name] || '' }}></svg>`;
}

// ---------- Posters ----------
export function Poster({ item, label }) {
  const [broken, setBroken] = useState(false);
  const progress = item.progress && !item.progress.watched ? item.progress.position / item.progress.duration : 0;
  return html`
    <a class="poster-card" href=${`#/${item.type}/${item.id}`} title=${item.title}>
      ${item.poster && !broken
        ? html`<img src=${item.poster} alt=${item.title} loading="lazy" onError=${() => setBroken(true)} />`
        : html`<div class="poster-fallback">${item.title}</div>`}
      ${item.offline ? html`<span class="poster-flag offline">Drive offline</span>` : label ? html`<span class="poster-flag">${label}</span>` : null}
      ${progress > 0 && html`<div class="card-progress"><i style=${`width:${progress * 100}%`}></i></div>`}
    </a>`;
}

// ---------- People ----------
export const personHref = name => `#/person/${encodeURIComponent(name)}`;

/** A round photo with a name under it (and their role in this title). */
export function PersonCard({ person }) {
  const [broken, setBroken] = useState(false);
  const initials = person.name.split(' ').map(w => w[0]).slice(0, 2).join('');
  return html`
    <a class="person-card" href=${personHref(person.name)} title=${person.name}>
      <span class="person-photo">${person.photo && !broken
        ? html`<img src=${person.photo} alt="" loading="lazy" onError=${() => setBroken(true)} />`
        : html`<span>${initials}</span>`}</span>
      <b>${person.name}</b>
      ${person.character && html`<small>${person.character}</small>`}
    </a>`;
}

/** A horizontal row of cards. On a Mac, arrows (shown on hover) scroll it; each hides when there's nothing more that way. */
export function Row({ title, children }) {
  const ref = useRef();
  const [edges, setEdges] = useState({ left: false, right: false });
  const update = () => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > 4, right = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
    setEdges(e => (e.left === left && e.right === right ? e : { left, right }));
  };
  useEffect(() => {
    update();
    addEventListener('resize', update);
    const t = setTimeout(update, 500); // posters finish laying out
    return () => { removeEventListener('resize', update); clearTimeout(t); };
  });
  const scroll = dir => {
    const el = ref.current;
    if (!el) return;
    const by = dir * el.clientWidth * 0.85;
    if (el.scrollBy) el.scrollBy({ left: by, behavior: 'smooth' }); else el.scrollLeft += by;
  };
  return html`
    <section>
      <h2 class="row-title">${title}</h2>
      <div class="row-wrap">
        <button class="row-arrow left" hidden=${!edges.left} onClick=${() => scroll(-1)} aria-label="Scroll left"><${Icon} name="back" size=${30} /></button>
        <div class="scroller" ref=${ref} onScroll=${update}>${children}</div>
        <button class="row-arrow right" hidden=${!edges.right} onClick=${() => scroll(1)} aria-label="Scroll right"><span style="transform:scaleX(-1);display:grid"><${Icon} name="back" size=${30} /></span></button>
      </div>
    </section>`;
}

// ---------- Sheets & toasts ----------
let overlays = [];
let toasts = [];
const bus = new Set();
const emit = () => bus.forEach(fn => fn({ overlays, toasts }));
let seq = 0;

/** Opens a modal sheet. render(close) returns its content. Returns close(). */
export function openSheet(render) {
  const id = ++seq;
  // On the projector the remote's focus moves into the sheet, and back to the button that opened it.
  const opener = TV ? document.activeElement : null;
  const close = () => {
    if (!overlays.some(o => o.id === id)) return;
    overlays = overlays.filter(o => o.id !== id);
    emit();
    if (opener?.isConnected) setTimeout(() => focusEl(opener), 30);
  };
  overlays = [...overlays, { id, render: () => render(close), close }];
  emit();
  if (TV) setTimeout(() => { const all = document.querySelectorAll('.backdrop'); if (all.length) focusFirstIn(all[all.length - 1]); }, 60);
  return close;
}

/** Close the sheet on top, if any. */
export function closeTopOverlay() {
  if (!overlays.length) return false;
  overlays[overlays.length - 1].close();
  return true;
}
onBack(closeTopOverlay, 2);

export function toast(text, ms = 2800) {
  const id = ++seq;
  toasts = [...toasts, { id, text }];
  emit();
  setTimeout(() => { toasts = toasts.filter(t => t.id !== id); emit(); }, ms);
}

export function Overlays() {
  const [s, set] = useState({ overlays, toasts });
  useEffect(() => { bus.add(set); return () => bus.delete(set); }, []);
  useEffect(() => { document.documentElement.classList.toggle('modal-open', s.overlays.length > 0); }, [s.overlays.length]);
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape' && overlays.length) overlays[overlays.length - 1].close(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);
  return html`
    ${s.overlays.map(o => html`<div key=${o.id} class="backdrop" onClick=${e => e.target === e.currentTarget && o.close()}>${o.render()}</div>`)}
    <div class="toasts">${s.toasts.map(t => html`<div key=${t.id} class="toast">${t.text}</div>`)}</div>`;
}

export function Sheet({ title, onClose, children, footer }) {
  return html`
    <div class="sheet" role="dialog" aria-label=${title}>
      <div class="sheet-head"><h3>${title}</h3><button class="icon-btn" onClick=${onClose} aria-label="Close"><${Icon} name="close" size=${18} /></button></div>
      <div class="sheet-body">${children}</div>
      ${footer && html`<div class="sheet-foot">${footer}</div>`}
    </div>`;
}

/** Simple menu sheet: [{ label, onClick, danger }] */
export function menu(title, actions) {
  openSheet(close => html`
    <${Sheet} title=${title} onClose=${close}>
      <div class="list">
        ${actions.map(a => html`<button class="list-row" style=${a.danger ? 'color:#ff453a' : ''} onClick=${() => { close(); a.onClick(); }}>${a.label}</button>`)}
      </div>
    <//>`);
}

export const Spinner = () => html`<div class="spinner" role="status" aria-label="Loading"></div>`;

// ---------- Formatting ----------
export function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

export function fmtRuntime(min) {
  if (!min) return '';
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

export const fmtDate = d => d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';

let names;
export function langName(code) {
  if (!code) return 'Unknown';
  try {
    names = names || new Intl.DisplayNames([navigator.language, 'en'], { type: 'language' });
    const n = names.of(code);
    return n ? n[0].toUpperCase() + n.slice(1) : code;
  } catch { return code; }
}

export const sameLang = (a, b) => !!a && !!b && a.split('-')[0] === b.split('-')[0];

export function channelsLabel(n) {
  return n >= 8 ? '7.1' : n >= 6 ? '5.1' : n === 1 ? 'Mono' : 'Stereo';
}

export const epCode = (s, n) => (s === 0 ? `Special ${n}` : `S${s}:E${n}`);
