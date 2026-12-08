// App-wide state: the library list and server status, shared by every screen.
import { useState, useEffect } from './vendor/preact-htm.js';
import { api } from './api.js';

const listeners = new Set();
export const state = { library: null, status: null, error: null };
const emit = () => listeners.forEach(fn => fn({ ...state }));

export function useStore() {
  const [s, set] = useState({ ...state });
  useEffect(() => { listeners.add(set); return () => listeners.delete(set); }, []);
  return s;
}

export async function refreshLibrary() {
  try {
    state.library = await api.library();
    state.error = null;
  } catch (err) {
    state.error = err.message;
  }
  emit();
  return state.library;
}

let polling = null;
export async function refreshStatus() {
  try {
    const was = state.status?.scan?.running;
    state.status = await api.status();
    const running = state.status.scan.running;
    // While a scan runs, keep checking; when it finishes, reload the library.
    if (running && !polling) polling = setInterval(refreshStatus, 1500);
    if (!running && polling) { clearInterval(polling); polling = null; }
    if (was && !running) refreshLibrary();
  } catch (err) {
    state.error = err.message;
  }
  emit();
  return state.status;
}

/** Per-device preferences (subtitle look), kept in this browser only. */
export const local = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(`hc:${key}`)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(`hc:${key}`, JSON.stringify(value)); } catch { /* storage turned off (some built-in browsers) */ } },
};
