import test from 'node:test';
import assert from 'node:assert/strict';
import { movieCredits, showCredits } from '../meta/tmdb.js';
import { tvmazeCredits } from '../meta/tvmaze.js';

test('a movie’s director(s), writers and cast, in billing order', () => {
  const c = movieCredits({
    cast: [{ name: 'Tom Hardy', character: 'Eames', order: 3, profile_path: '/th.jpg' }, { name: 'Leonardo DiCaprio', character: 'Cobb', order: 0, profile_path: '/ld.jpg' }],
    crew: [{ name: 'Christopher Nolan', job: 'Director', profile_path: '/cn.jpg' }, { name: 'Christopher Nolan', job: 'Writer' }, { name: 'Hans Zimmer', job: 'Original Music Composer' }],
  });
  assert.deepEqual(c.directors.map(d => d.name), ['Christopher Nolan']);
  assert.equal(c.directors[0].photo, 'https://image.tmdb.org/t/p/w185/cn.jpg');
  assert.deepEqual(c.writers.map(w => w.name), ['Christopher Nolan']);
  assert.deepEqual(c.cast.map(a => `${a.name} as ${a.character}`), ['Leonardo DiCaprio as Cobb', 'Tom Hardy as Eames']);
});

test('a show’s creators and cast across all seasons', () => {
  const c = showCredits({ created_by: [{ name: 'Vince Gilligan', profile_path: null }], aggregate_credits: { cast: [
    { name: 'Aaron Paul', order: 1, total_episode_count: 62, roles: [{ character: 'Jesse Pinkman' }] },
    { name: 'Bryan Cranston', order: 0, total_episode_count: 62, roles: [{ character: 'Walter White' }] },
  ] } });
  assert.deepEqual(c.directors, [{ name: 'Vince Gilligan', photo: null }]);
  assert.deepEqual(c.cast.map(a => a.character), ['Walter White', 'Jesse Pinkman']);
});

test('TVmaze cast and creators', () => {
  const c = tvmazeCredits(
    [{ person: { name: 'Junya Enoki', image: { medium: 'm.jpg' } }, character: { name: 'Yuji Itadori' } }, { person: { name: 'Junya Enoki' }, character: { name: 'Again' } }],
    [{ type: 'Creator', person: { name: 'Gege Akutami' } }, { type: 'Producer', person: { name: 'Someone' } }]);
  assert.deepEqual(c.directors.map(d => d.name), ['Gege Akutami']);
  assert.deepEqual(c.cast, [{ name: 'Junya Enoki', photo: 'm.jpg', character: 'Yuji Itadori' }]);
});
