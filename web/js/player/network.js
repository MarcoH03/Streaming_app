// How fast is the connection between the Mac and this device? Download for under a second and time it.
// The server uses the answer to decide whether a file can be sent as it is or needs a lighter version.
let last = null;
let running = null;
const LOCAL = ['localhost', '127.0.0.1', '[::1]', '::1'];

/** Bits per second, or null if unknown (on the Mac itself it doesn't matter). */
export function measureNetwork({ fresh = false } = {}) {
  if (LOCAL.includes(location.hostname)) return Promise.resolve(null);
  if (!fresh && last && Date.now() - last.at < 10 * 60e3) return Promise.resolve(last.bps);
  running ??= measure().finally(() => { running = null; });
  return running;
}

async function measure() {
  const ctrl = new AbortController();
  const stop = setTimeout(() => ctrl.abort(), 4000);
  try {
    const res = await fetch(`/api/speedtest?t=${Date.now()}`, { cache: 'no-store', signal: ctrl.signal });
    const reader = res.body.getReader();
    let bytes = 0, t0 = null, t1 = null;
    for (;;) {
      const { done, value } = await reader.read();
      const now = performance.now();
      if (done) break;
      if (t0 === null) { t0 = now; continue; } // the first piece includes the server's start-up time
      bytes += value.length;
      t1 = now;
      // Fast links: 0.7 s is plenty. Slow links: wait for enough data, at most 2 s.
      if ((now - t0 > 700 && bytes > 512 * 1024) || now - t0 > 2000 || bytes > 12e6) break;
    }
    ctrl.abort();
    if (t0 === null || t1 === null || bytes < 32 * 1024) return last?.bps ?? null;
    const bps = (bytes * 8) / (Math.max(t1 - t0, 5) / 1000);
    last = { bps, at: Date.now() };
    return bps;
  } catch {
    return last?.bps ?? null;
  } finally {
    clearTimeout(stop);
  }
}

export const forgetNetwork = () => { last = null; };
