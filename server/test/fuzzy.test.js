import test from 'node:test';
import assert from 'node:assert/strict';
import { matchScore, searchLibrary, distance } from '../../web/js/fuzzy.js';

const lib = [
  { id: 1, type: 'movie', title: 'Interstellar', year: 2014, genres: ['Science Fiction'], directors: ['Christopher Nolan'], cast: ['Matthew McConaughey', 'Anne Hathaway'], rating: 8.4 },
  { id: 2, type: 'movie', title: 'Inception', year: 2010, genres: ['Action'], directors: ['Christopher Nolan'], cast: ['Leonardo DiCaprio', 'Tom Hardy'], rating: 8.4 },
  { id: 3, type: 'movie', title: 'Spider-Man: No Way Home', year: 2021, genres: ['Action'], directors: ['Jon Watts'], cast: ['Tom Holland', 'Zendaya'], rating: 7.9 },
  { id: 4, type: 'movie', title: 'Spirited Away', originalTitle: '千と千尋の神隠し', year: 2001, genres: ['Animation'], directors: ['Hayao Miyazaki'], cast: [], rating: 8.5 },
  { id: 5, type: 'show', title: 'Pokémon', year: 1997, genres: ['Animation'], directors: [], cast: [], rating: 7 },
  { id: 6, type: 'show', title: 'Breaking Bad', year: 2008, genres: ['Drama', 'Crime'], directors: ['Vince Gilligan'], cast: ['Bryan Cranston', 'Aaron Paul'], rating: 8.9 },
  { id: 7, type: 'movie', title: 'Dune', year: 2021, genres: ['Science Fiction'], directors: ['Denis Villeneuve'], cast: ['Timothée Chalamet'], rating: 7.8 },
];
const top = q => searchLibrary(lib, q).titles.map(t => t.item.title);

test('typos still find the title', () => {
  assert.equal(top('intersteller')[0], 'Interstellar');
  assert.equal(top('inseption')[0], 'Inception');
  assert.equal(top('breking bda')[0], 'Breaking Bad');
  assert.equal(top('spirted away')[0], 'Spirited Away');
  assert.equal(top('dnue')[0], 'Dune');             // swapped letters
});

test('punctuation, accents and joined words', () => {
  assert.equal(top('spiderman')[0], 'Spider-Man: No Way Home');
  assert.equal(top('pokemon')[0], 'Pokémon');
  assert.equal(top('timothee chalamet')[0], 'Dune');
});

test('unfinished words while typing', () => {
  assert.equal(top('interst')[0], 'Interstellar');
  assert.equal(top('breaking b')[0], 'Breaking Bad');
});

test('directors and actors, misspelt too, with the people listed', () => {
  const r = searchLibrary(lib, 'cristopher nolan');
  assert.deepEqual(r.titles.map(t => t.item.title).sort(), ['Inception', 'Interstellar']);
  assert.equal(r.people[0].name, 'Christopher Nolan');
  assert.equal(r.people[0].directed, 2);
  assert.equal(r.titles[0].why, 'Directed by Christopher Nolan');
  assert.equal(searchLibrary(lib, 'miyazaky').people[0].name, 'Hayao Miyazaki');
  assert.ok(top('dicaprio').includes('Inception'));
  assert.equal(top('vince giligan')[0], 'Breaking Bad');
});

test('no false friends', () => {
  assert.deepEqual(top('zzzz'), []);
  assert.ok(!top('dune').includes('Inception'));
  assert.ok(!top('tom').includes('Interstellar'));  // short words must be exact
  assert.equal(distance('kitten', 'sitting'), 3);
  assert.equal(matchScore('', 'x'), 0);
});

test('genre nicknames', () => {
  assert.deepEqual(top('sci fi').sort(), ['Dune', 'Interstellar']);
  assert.ok(top('animated').includes('Spirited Away'));
});
