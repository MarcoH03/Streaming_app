// Opening and closing the player from any screen. The browser's Back button (or swipe back) closes it.
const listeners = new Set();
let current = null;

export const onPlayer = fn => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach(fn => fn(current));

export function playFile(fileId, start = 0) {
  const replacing = !!current;
  current = { fileId, start, key: Date.now() };
  if (!replacing) history.pushState({ player: true }, '');
  emit();
}

export function closePlayer() {
  if (!current) return;
  if (history.state?.player) history.back();
  else { current = null; emit(); }
}

addEventListener('popstate', () => {
  if (current && !history.state?.player) { current = null; emit(); }
});
