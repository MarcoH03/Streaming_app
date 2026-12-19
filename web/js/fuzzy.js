// Search that forgives typos: "intersteller", "cristopher nolan", "spiderman" and "pokemon" still find
// Interstellar, Christopher Nolan, Spider-Man and Pokémon. Words are compared letter by letter, allowing
// more slips in longer words (none in 1–3 letters, 1 up to 5, 2 up to 8, 3 beyond); a swapped pair of
// letters counts as one slip. The last word may be unfinished (you're still typing it).

/** Lowercase, no accents or punctuation: "Spider-Man: No Way Home" → "spider man no way home". */
export const fold = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

const allowed = n => (n <= 3 ? 0 : n <= 5 ? 1 : n <= 8 ? 2 : 3);

/** Edits to turn a into b (insert, delete, replace, swap two neighbours), or max + 1 if it's more than max. */
export function distance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev; prev = cur;
  }
  return prev[b.length];
}

/** How well one typed word fits one word of the text: 1 exact, less for a prefix or slips, 0 not at all. */
function wordFit(q, w, last) {
  if (q === w) return 1;
  if (last && q.length >= 2 && w.startsWith(q)) return 0.9;
  const max = allowed(Math.max(q.length, Math.min(w.length, q.length + 2)));
  if (!max) return 0;
  let d = distance(q, w, max);
  // Still typing: compare with the start of the word too ("intersel" → "interstellar").
  if (last && d > max && w.length > q.length) d = Math.min(d, distance(q, w.slice(0, q.length), max) + 0.5);
  return d <= max ? 0.85 - (0.3 * d) / (max + 1) : 0;
}

/**
 * How well what was typed matches a text, 0–1. Every typed word has to find a fit; joined-up words
 * ("spiderman" for "spider man") count as well.
 */
export function matchScore(query, text) {
  const q = fold(query), t = fold(text);
  if (!q || !t) return 0;
  if (t === q) return 1;
  if (t.startsWith(q)) return 0.97;
  if (t.includes(q)) return 0.95;
  const qJoined = q.replace(/ /g, ''), tJoined = t.replace(/ /g, '');
  if (qJoined.length >= 4 && tJoined.includes(qJoined)) return 0.93;
  const words = t.split(' ');
  // Neighbouring words joined, so "spiderman" can fit "spider man" with a slip too.
  const pool = words.concat(words.slice(1).map((w, i) => words[i] + w));
  const qWords = q.split(' ');
  let total = 0;
  for (let i = 0; i < qWords.length; i++) {
    const last = i === qWords.length - 1;
    let best = 0;
    for (const w of pool) { best = Math.max(best, wordFit(qWords[i], w, last)); if (best === 1) break; }
    if (!best) {
      // A short word that fits nowhere ("the", "of") doesn't sink a match of the rest.
      if (qWords[i].length <= 3 && qWords.length > 1) continue;
      return 0;
    }
    total += best;
  }
  const score = total / qWords.length;
  // The whole thing as one, for short titles typed with slips across words.
  const whole = Math.max(qJoined.length, tJoined.length) <= 24 ? distance(qJoined, tJoined, allowed(tJoined.length)) : 99;
  return Math.max(score * 0.95, whole <= allowed(tJoined.length) ? 0.8 - whole * 0.05 : 0);
}

// What people type for some genres (TMDB's and TVmaze's names on the left).
const GENRE_NICKNAMES = {
  'science fiction': ['sci fi', 'scifi', 'sf'], 'sci fi and fantasy': ['sci fi', 'scifi', 'fantasy'],
  'action and adventure': ['action', 'adventure'], 'animation': ['animated', 'cartoon', 'cartoons', 'anime'],
  'documentary': ['docs', 'doc', 'documentaries'], 'romance': ['romantic', 'rom com', 'romcom'],
  'comedy': ['funny', 'rom com', 'romcom'], 'horror': ['scary'], 'war and politics': ['war'],
};

/**
 * Search the library. items: library entries ({ title, originalTitle, year, genres, directors, cast }).
 * Returns { titles: [{ item, score, why }], people: [{ name, score, directed, acted }] }, best first.
 */
export function searchLibrary(items, query) {
  const q = fold(query);
  if (!q) return { titles: [], people: [] };
  const year = /^\d{4}$/.test(q) ? Number(q) : null;
  const titles = [];
  const people = new Map();
  for (const item of items) {
    let best = 0, why = '';
    const consider = (text, weight, label) => {
      const s = matchScore(q, text) * weight;
      if (s > best) { best = s; why = label; }
    };
    consider(item.title, 1, '');
    if (item.originalTitle && item.originalTitle !== item.title) consider(item.originalTitle, 0.97, '');
    for (const d of item.directors || []) consider(d, 0.9, item.type === 'show' ? `Created by ${d}` : `Directed by ${d}`);
    for (const a of item.cast || []) consider(a, 0.85, `With ${a}`);
    for (const g of item.genres || []) {
      consider(g, 0.75, g);
      for (const nick of GENRE_NICKNAMES[fold(g)] || []) if (matchScore(q, nick) >= 0.9) { best = Math.max(best, 0.74); why = why || g; }
    }
    if (year && item.year === year) { best = Math.max(best, 0.9); why = why || String(year); }
    if (best >= 0.55) titles.push({ item, score: best, why });
    // People whose name matches, with what they made in your library.
    const note = (name, role) => {
      const s = matchScore(q, name);
      if (s < 0.6) return;
      const p = people.get(name) || { name, score: s, directed: 0, acted: 0 };
      p[role]++;
      people.set(name, p);
    };
    for (const d of item.directors || []) note(d, 'directed');
    for (const a of item.cast || []) note(a, 'acted');
  }
  titles.sort((a, b) => b.score - a.score || (b.item.rating || 0) - (a.item.rating || 0));
  const ppl = [...people.values()].sort((a, b) => b.score - a.score || (b.directed + b.acted) - (a.directed + a.acted)).slice(0, 12);
  return { titles, people: ppl };
}
