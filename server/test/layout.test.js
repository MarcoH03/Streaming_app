import test from 'node:test';
import assert from 'node:assert/strict';
import { seasonLayout } from '../lib/layout.js';

// Jujutsu Kaisen as TMDB lists it: one season, episodes 1–59 (2020–21, 2023, 2026), dates one day later
// than TVmaze's (Japan time).
const day = (start, i) => new Date(Date.parse(start) + (i * 7 + 1) * 86400e3).toISOString().slice(0, 10);
const tmdbJJK = (recapAfter = null) => {
  const eps = [];
  const add = (start, n) => { for (let i = 0; i < n; i++) eps.push({ season: 1, number: eps.length + 1, airDate: day(start, i) }); };
  add('2020-10-02', 24);
  if (recapAfter) eps.push({ season: 1, number: eps.length + 1, airDate: '2021-06-01' }); // a recap TMDB lists, TVmaze doesn't
  add('2023-07-06', 23); add('2026-01-08', 12);
  return eps;
};
const tvmaze = [
  { number: 1, count: 24, firstAirDate: '2020-10-02', name: 'Season 1' },
  { number: 2, count: 23, firstAirDate: '2023-07-06', name: 'Season 2' },
  { number: 3, count: 12, firstAirDate: '2026-01-08', name: 'Season 3' },
];
const folder = (s, from, to) => Array.from({ length: to - from + 1 }, (_, i) => ({ season: s, episodes: [from + i] }));
const mine = [...folder(1, 1, 24), ...folder(2, 1, 23), ...folder(3, 1, 5)];

test('a long single season is shown with the seasons on disk (TVmaze split)', () => {
  const eps = tmdbJJK();
  const l = seasonLayout(eps, mine, tvmaze);
  assert.equal(l.source, 'tvmaze');
  assert.equal(l.toMeta(2, 1), '1:25');   // Hidden Inventory
  assert.equal(l.toMeta(2, 23), '1:47');  // Shibuya, the end
  assert.equal(l.toMeta(3, 1), '1:48');   // Culling Game
  assert.deepEqual(l.toView(eps[24]), { season: 2, number: 1 });
  assert.deepEqual(l.toView(eps[58]), { season: 3, number: 12 });
  assert.deepEqual(l.seasons.map(s => s.number), [1, 2, 3]);
});

test('air dates line seasons up even when the provider has an extra episode', () => {
  const eps = tmdbJJK(true); // 60 episodes: a recap after episode 24
  const l = seasonLayout(eps, mine, tvmaze);
  assert.equal(l.toMeta(2, 1), '1:26');   // skips the recap
  assert.equal(l.toMeta(3, 1), '1:49');
});

test('without TVmaze, the folders give the split', () => {
  const l = seasonLayout(tmdbJJK(), mine, null);
  assert.equal(l.source, 'folders');
  assert.equal(l.toMeta(2, 1), '1:25');
  assert.equal(l.toMeta(3, 5), '1:52');
});

test('TVmaze’s split wins when your first season is missing its last episodes', () => {
  const some = [...folder(1, 1, 20), ...folder(2, 1, 23)];
  assert.equal(seasonLayout(tmdbJJK(), some, tvmaze).toMeta(2, 1), '1:25');
});

test('shows whose seasons already match are left alone', () => {
  const eps = [];
  for (const s of [1, 2]) for (let n = 1; n <= 10; n++) eps.push({ season: s, number: n });
  assert.equal(seasonLayout(eps, [...folder(1, 1, 10), ...folder(2, 1, 10)], null), null);
});
