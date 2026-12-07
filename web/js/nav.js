// Opening and closing the player from any screen. The browser's Back button (or swipe back) closes it.
// On the projector, videos go to the projector's own player instead (unless set otherwise in Settings).
import { TV, useNativePlayer, openNativePlayer, focusEl } from './tv.js';
import { refreshLibrary } from './store.js';

const listeners = new Set();
let current = null;
let focusBefore = null;   // on the projector: the poster/episode to return to when the player closes

export const onPlayer = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach(fn => fn(current));

export function playFile(fileId, start = 0) {
  if (TV && !current) focusBefore = document.activeElement;
  if (useNativePlayer() && !current && openNativePlayer({ fileId, start })) return;
  const replacing = !!current;
  current = { fileId, start, key: Date.now() };
  if (!replacing) history.pushState({ player: true, hcDepth: (history.state?.hcDepth ?? 0) + 1 }, '');
  emit();
}

export function closePlayer() {
  if (!current) return;
  if (history.state?.player) history.back();
  else { current = null; emit(); restoreFocus(); }
}

function restoreFocus() {
  const el = focusBefore;
  focusBefore = null;
  if (el?.isConnected) setTimeout(() => focusEl(el), 50);
}

addEventListener('popstate', () => {
  if (current && !history.state?.player) { current = null; emit(); restoreFocus(); }
});

// The projector's player closed: show the new progress (bars, Continue Watching, episode lists).
addEventListener('homecinematv:playerclosed', () => {
  refreshLibrary();
  emit(); // screens listening for "player closed" reload themselves
  restoreFocus();
});
