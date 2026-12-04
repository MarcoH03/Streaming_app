// fetch() with a small concurrency limit and retries on rate limiting (TVmaze ≈ 20 calls / 10 s, TMDB ≈ 50 / s).
const sleep = ms => new Promise(r => setTimeout(r, ms));

export function limiter(max) {
  let active = 0;
  const queue = [];
  const pump = () => {
    while (active < max && queue.length) {
      const job = queue.shift();
      active++;
      job().finally(() => { active--; pump(); });
    }
  };
  return fn => new Promise((resolve, reject) => { queue.push(() => fn().then(resolve, reject)); pump(); });
}

export async function getJson(url, { headers = {}, retries = 3, name = 'API' } = {}) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await fetch(url, { headers: { Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      if (attempt < retries) { await sleep(1000 * (attempt + 1)); continue; }
      throw new Error(`${name} unreachable: ${err.message}`);
    }
    if (res.status === 429 && attempt < retries) { await sleep(2000 * (attempt + 1)); continue; }
    if (res.status === 404) return null;
    if (res.status === 401) throw new Error(`${name} rejected the API key`);
    if (!res.ok) throw new Error(`${name} error ${res.status}`);
    return res.json();
  }
}
