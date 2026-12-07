// The projector: Home Cinema opened inside the projector's launcher (an Android app showing this page).
// The launcher adds window.HomeCinemaTV and "HomeCinemaTV/…" to the user agent. Here the app becomes
// remote-friendly: the arrows move a clear focus from poster to poster, OK opens, Back closes whatever is
// on top (then goes back a page, then returns to the launcher), and videos can open in the projector's
// own player. On every other device none of this runs.
import { local } from './store.js';

const bridge = window.HomeCinemaTV;
export const TV = !!bridge || /HomeCinemaTV\//.test(navigator.userAgent);
export const tvInfo = (() => { try { return bridge?.info ? JSON.parse(bridge.info()) : null; } catch { return null; } })();

/** Videos open in the projector's player (hardware decoding, MKV as is) unless the viewer chose the web one. */
export const nativePlayerAvailable = () => !!(bridge?.play && tvInfo?.nativePlayer);
export const useNativePlayer = () => nativePlayerAvailable() && local.get('tvPlayer', 'native') === 'native';
export function openNativePlayer(request) {
  try { bridge.play(JSON.stringify(request)); return true; } catch { return false; }
}

// ---------- Back button ----------
// Whatever is on top registers a handler (sheet, player…). The highest priority, then the newest, goes first;
// it returns true if it handled Back.
const backHandlers = [];
let seq = 0;
export function onBack(fn, priority = 0) {
  const h = { fn, priority, seq: ++seq };
  backHandlers.push(h);
  return () => { const i = backHandlers.indexOf(h); if (i >= 0) backHandlers.splice(i, 1); };
}

// How many pages deep we are in this app's history, so Back never leaves the app by accident.
let depth = 0;
function trackHistory() {
  const d = history.state?.hcDepth;
  if (d != null) depth = d;
  else { depth += 1; history.replaceState({ ...(history.state || {}), hcDepth: depth }, ''); }
}

function goBack() {
  const handlers = backHandlers.slice().sort((a, b) => b.priority - a.priority || b.seq - a.seq);
  for (const h of handlers) if (h.fn()) return;
  if (depth > 0) { history.back(); return; }
  const home = !location.hash || location.hash === '#/' || location.hash === '#';
  if (!home) {
    // Opened straight on a page (no history): go to Home rather than out of the app.
    history.replaceState({ hcDepth: 0 }, '', '#/');
    dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  bridge?.exit?.();
}

// ---------- Moving the focus with the arrows ----------
const FOCUSABLE = 'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"]), input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea';
const DIRS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
const smooth = () => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** The layer the remote is working in: the newest sheet, else the player, else the page. */
function layer() {
  const sheets = document.querySelectorAll('.backdrop');
  return sheets[sheets.length - 1] || document.querySelector('.player') || document.body;
}

function usable(el) {
  if (el.getAttribute('tabindex') === '-1') return false;
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  if (el.closest('[inert], [hidden], [aria-hidden="true"]')) return false;
  const cs = getComputedStyle(el);
  return cs.visibility !== 'hidden' && cs.pointerEvents !== 'none';
}
const candidates = scope => [...scope.querySelectorAll(FOCUSABLE)].filter(usable);

// Remember the last poster focused in each row, so coming back to a row lands where you were.
const rowMemory = new WeakMap();

/** The nearest element in that direction, preferring ones lined up with the current one. */
function nearest(dir, from, list) {
  const f = from.getBoundingClientRect();
  const fx = f.left + f.width / 2, fy = f.top + f.height / 2;
  const horizontal = dir === 'left' || dir === 'right';
  let best = null, bestScore = Infinity;
  for (const el of list) {
    if (el === from || from.contains(el) && !horizontal) continue;
    const r = el.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const ahead = dir === 'right' ? x - fx : dir === 'left' ? fx - x : dir === 'down' ? y - fy : fy - y;
    if (ahead <= 4) continue;
    // Gap between the facing edges (0 if they touch or overlap)…
    const gap = Math.max(0, dir === 'right' ? r.left - f.right : dir === 'left' ? f.left - r.right : dir === 'down' ? r.top - f.bottom : f.top - r.bottom);
    // …and how far off to the side it is (0 if the two overlap on that axis).
    const side = horizontal
      ? Math.max(0, r.top - f.bottom, f.top - r.bottom)
      : Math.max(0, r.left - f.right, f.left - r.right);
    const offCentre = Math.abs(horizontal ? y - fy : x - fx);
    const score = gap + side * 4 + offCentre * 0.05;
    if (score < bestScore) { bestScore = score; best = el; }
  }
  return best;
}

/** The main thing to focus on a screen: Play / Resume, else the first episode, else the first control. */
function primary(scope) {
  const list = candidates(scope);
  const main = scope === document.body ? list.filter(el => el.closest('main')) : list;
  return main.find(el => el.matches('.btn-play')) || main.find(el => el.matches('.ep.playable'))
    || main.find(el => !el.matches('.sheet-head *')) || main[0] || list[0] || null;
}

/** Bring a focused element into view: inside its row, and the page so the whole row shows under the top bar. */
function reveal(el) {
  const row = el.closest('.scroller');
  if (row) {
    const rr = row.getBoundingClientRect(), r = el.getBoundingClientRect();
    const pad = parseFloat(getComputedStyle(row).paddingLeft) || 0;
    const by = r.left < rr.left + pad ? r.left - rr.left - pad : r.right > rr.right - pad ? r.right - rr.right + pad : 0;
    if (by) row.scrollBy({ left: by, behavior: smooth() });
  }
  if (el.closest('.topnav, .player')) return;
  if (el.closest('.backdrop')) { el.scrollIntoView({ block: 'nearest', behavior: smooth() }); return; }
  const nav = document.querySelector('.topnav')?.getBoundingClientRect().height || 0;
  const box = (el.closest('.rows > section') || el).getBoundingClientRect();
  const r = el.getBoundingClientRect();
  const top = nav + 8, bottom = innerHeight - 8;
  if (r.top >= top && r.bottom <= bottom && box.top >= top - 40) return;
  // Near the top of the page (billboard, first buttons): show the page from the top.
  if (scrollY + r.bottom < innerHeight - 24) { scrollTo({ top: 0, behavior: smooth() }); return; }
  const target = box.height <= bottom - top ? box : r;
  const y = scrollY + target.top - top - Math.max(0, (bottom - top - target.height) / 2);
  scrollTo({ top: Math.max(0, y), behavior: smooth() });
}

export function focusEl(el) {
  if (!el) return false;
  el.focus({ preventScroll: true });
  reveal(el);
  return document.activeElement === el;
}

/** Move the focus one step: dir is 'up' | 'down' | 'left' | 'right'. scope limits it (e.g. to the player). */
export function moveFocus(dir, scope = layer()) {
  const cur = document.activeElement;
  const list = candidates(scope);
  if (!cur || cur === document.body || !scope.contains(cur)) return focusEl(primary(scope));
  // The top bar floats over the page: from the page, ←/→ stay on the page, and ↑ only reaches the bar
  // when there's nothing else above.
  const inBar = el => !!el.closest('.topnav');
  const page = inBar(cur) ? list : list.filter(el => !inBar(el));
  let next = nearest(dir, cur, page) || (dir === 'up' ? nearest(dir, cur, list) : null);
  // Moving into another row: go back to where you were in it.
  const toRow = next?.closest('.scroller');
  if (toRow && toRow !== cur.closest('.scroller')) {
    const mem = rowMemory.get(toRow);
    if (mem?.isConnected && usable(mem)) next = mem;
  }
  return next ? focusEl(next) : false;
}

/** Focus the first thing in a newly opened layer (a sheet). Text boxes aren't chosen, so no keyboard pops up. */
export function focusFirstIn(scope) {
  const list = candidates(scope);
  const body = list.filter(el => el.closest('.sheet-body, .sheet-foot') && !el.matches('input, textarea'));
  focusEl(body[0] || list[0]);
}

// ---------- Focus when changing pages ----------
// Each page remembers what was focused when you left it, so Back returns to the same poster.
const saved = new Map();
const inMain = () => [...(document.querySelector('main')?.querySelectorAll(FOCUSABLE) || [])];
function describe(el) {
  if (!el || el === document.body || !el.closest('main')) return null;
  const all = inMain();
  return { idx: all.indexOf(el), href: el.getAttribute('href'), label: el.getAttribute('aria-label') || el.textContent.trim().slice(0, 80) };
}
function find(d) {
  if (!d) return null;
  const all = inMain();
  const same = el => el && (d.href ? el.getAttribute('href') === d.href : (el.getAttribute('aria-label') || el.textContent.trim().slice(0, 80)) === d.label);
  if (same(all[d.idx]) && usable(all[d.idx])) return all[d.idx];
  return all.find(el => same(el) && usable(el)) || null;
}

let pageTimer = null;
function focusPage() {
  const stale = document.activeElement;
  const want = saved.get(location.hash);
  const t0 = Date.now();
  clearInterval(pageTimer);
  pageTimer = setInterval(() => {
    const a = document.activeElement;
    // The viewer (or the page itself, like Search's text box) already put the focus somewhere.
    const settled = a && a !== document.body && a !== stale && a.isConnected;
    if (settled || document.querySelector('.player, .backdrop') || Date.now() - t0 > 4000) { clearInterval(pageTimer); return; }
    const el = find(want) || (Date.now() - t0 > 250 || !want ? primary(document.body) : null);
    if (el && usable(el)) { focusEl(el); clearInterval(pageTimer); }
  }, 100);
}

let lastHash = location.hash;
function onPageChange() {
  if (location.hash === lastHash) return;
  saved.set(lastHash, describe(document.activeElement));
  lastHash = location.hash;
  focusPage();
}

// ---------- Start ----------
if (TV) {
  document.documentElement.classList.add('tv');
  if (history.state?.hcDepth == null) history.replaceState({ ...(history.state || {}), hcDepth: 0 }, '');
  else depth = history.state.hcDepth;
  addEventListener('popstate', trackHistory);
  addEventListener('focusin', e => {
    const row = e.target.closest?.('.scroller');
    if (row) rowMemory.set(row, e.target);
  });
  addEventListener('hashchange', () => { trackHistory(); onPageChange(); });

  addEventListener('keydown', e => {
    const dir = DIRS[e.key];
    if (!dir || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (document.querySelector('.player') && !document.querySelector('.backdrop')) return; // the player has its own keys
    // In a text box, left/right move the cursor; up/down leave it.
    if (e.target.matches?.('input:not([type=range]):not([type=checkbox]), textarea') && (dir === 'left' || dir === 'right')) return;
    e.preventDefault(); // also stops a focused <select> from changing value: OK opens it
    moveFocus(dir);
  });

  addEventListener('homecinematv:back', e => { e.preventDefault(); goBack(); });
  // In a desktop browser pretending to be the projector, Backspace stands in for the remote's Back.
  addEventListener('keydown', e => {
    if (e.key === 'Backspace' && !e.target.matches?.('input, textarea')) { e.preventDefault(); goBack(); }
  });

  try { bridge?.setNavigation?.('dpad'); } catch { /* older launcher: keeps its pointer */ }
  focusPage();
}
