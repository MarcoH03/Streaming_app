import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, parseSeasonDir, parseEpisodeMarker, parseShowFile, parseMovieFile, matchSidecar, parseIdHint } from '../lib/parse.js';
import { normLang } from '../lib/lang.js';

const ep = rel => {
  const r = parseShowFile(rel);
  return r && { title: r.show.title, year: r.show.year, season: r.season, episodes: r.episodes, absolute: r.absolute };
};

test('cleanTitle', () => {
  assert.deepEqual(cleanTitle('Breaking.Bad.2008.720p.BluRay'), { title: 'Breaking Bad', year: 2008 });
  assert.deepEqual(cleanTitle('My Hero Academia (2016)'), { title: 'My Hero Academia', year: 2016 });
  assert.deepEqual(cleanTitle('Mr. Robot'), { title: 'Mr. Robot', year: null });
  assert.deepEqual(cleanTitle('1917 (2019)'), { title: '1917', year: 2019 });
  assert.deepEqual(cleanTitle('2001 A Space Odyssey (1968)'), { title: '2001 A Space Odyssey', year: 1968 });
  assert.deepEqual(cleanTitle('[SubsPlease] Spy x Family'), { title: 'Spy x Family', year: null });
  assert.deepEqual(cleanTitle('Dark {tmdb-70523}'), { title: 'Dark', year: null });
  assert.deepEqual(cleanTitle('The.Office.US.S01.1080p.WEB-DL'), { title: 'The Office US S01', year: null });
});

test('season folders', () => {
  assert.equal(parseSeasonDir('Season 1'), 1);
  assert.equal(parseSeasonDir('Season 01 (2016)'), 1);
  assert.equal(parseSeasonDir('S02'), 2);
  assert.equal(parseSeasonDir('Temporada 3'), 3);
  assert.equal(parseSeasonDir('Specials'), 0);
  assert.equal(parseSeasonDir('Season 0'), 0);
  assert.equal(parseSeasonDir('Spy x Family'), null);
  assert.equal(parseSeasonDir('Seinfeld'), null);
});

test('episode markers', () => {
  assert.deepEqual(parseEpisodeMarker('Show S01E02').episodes, [2]);
  assert.deepEqual(parseEpisodeMarker('Show.s1e2.720p').episodes, [2]);
  assert.deepEqual(parseEpisodeMarker('Show S01E01E02').episodes, [1, 2]);
  assert.deepEqual(parseEpisodeMarker('Show S01E01-E03').episodes, [1, 2, 3]);
  assert.deepEqual(parseEpisodeMarker('Show S01E01-02').episodes, [1, 2]);
  assert.deepEqual(parseEpisodeMarker('Show S01E01 - 1080p').episodes, [1]);
  assert.deepEqual(parseEpisodeMarker('Show S01E01-1080p').episodes, [1]);
  assert.equal(parseEpisodeMarker('Show 1x02').season, 1);
  assert.deepEqual(parseEpisodeMarker('Show 1x02').episodes, [2]);
  assert.equal(parseEpisodeMarker('Movie 1920x1080'), null);
  assert.deepEqual(parseEpisodeMarker('Serie Cap.102'), { season: 1, episodes: [2], absolute: null, index: 5 });
  assert.equal(parseEpisodeMarker('[SubsPlease] Spy x Family - 03 (1080p) [ABCD]').absolute, 3);
  assert.equal(parseEpisodeMarker('One Piece - 1015v2').absolute, 1015);
  assert.equal(parseEpisodeMarker('Show - 2016'), null);
});

test('show files', () => {
  assert.deepEqual(ep('My Hero Academia/Season 1/My Hero Academia S01E03.mkv'),
    { title: 'My Hero Academia', year: null, season: 1, episodes: [3], absolute: null });
  assert.deepEqual(ep('Breaking Bad (2008)/Season 01/Breaking.Bad.1x01.720p.mkv'),
    { title: 'Breaking Bad', year: 2008, season: 1, episodes: [1], absolute: null });
  // Number only, season from the folder
  assert.deepEqual(ep('Seinfeld/Season 2/03 - The Jacket.mkv'),
    { title: 'Seinfeld', year: null, season: 2, episodes: [3], absolute: null });
  assert.deepEqual(ep('Seinfeld/Temporada 2/Episodio 4.mkv'),
    { title: 'Seinfeld', year: null, season: 2, episodes: [4], absolute: null });
  // Anime without season folders → absolute numbering
  assert.deepEqual(ep('Spy x Family/[SubsPlease] Spy x Family - 07 (1080p).mkv'),
    { title: 'Spy x Family', year: null, season: null, episodes: [], absolute: 7 });
  // Discs inside a season folder
  assert.deepEqual(ep('Lost/Season 2/Disc 1/Lost S02E05.mkv'),
    { title: 'Lost', year: null, season: 2, episodes: [5], absolute: null });
  // Specials
  assert.deepEqual(ep('Doctor Who (2005)/Specials/Doctor Who S00E01.mkv'),
    { title: 'Doctor Who', year: 2005, season: 0, episodes: [1], absolute: null });
  // Loose file in the root: show name comes from the file
  assert.deepEqual(ep('The.Bear.S02E04.1080p.WEB.mkv'),
    { title: 'The Bear', year: null, season: 2, episodes: [4], absolute: null });
  // Not an episode
  assert.equal(ep('random-file.mkv'), null);
});

test('movie files', () => {
  assert.deepEqual(parseMovieFile('Spirited Away (2001)/Spirited Away (2001).mkv'),
    { folder: 'Spirited Away (2001)', title: 'Spirited Away', year: 2001, hint: null });
  assert.deepEqual(parseMovieFile('Spirited Away (2001)/title_t00.mkv'),
    { folder: 'Spirited Away (2001)', title: 'Spirited Away', year: 2001, hint: null });
  const inc = parseMovieFile('Inception.2010.1080p.BluRay.x264.mp4');
  assert.equal(inc.title, 'Inception');
  assert.equal(inc.year, 2010);
  const col = parseMovieFile('Harry Potter Collection/Harry Potter and the Chamber of Secrets (2002).mkv', 8);
  assert.equal(col.title, 'Harry Potter and the Chamber of Secrets');
  assert.equal(col.year, 2002);
  assert.deepEqual(parseIdHint('Dune (2021) {tmdb-438631}'), { provider: 'tmdb', id: '438631' });
  assert.deepEqual(parseIdHint('Breaking Bad [tvdbid-81189]'), { provider: 'tvdb', id: '81189' });
});

test('sidecar subtitles', () => {
  assert.deepEqual(matchSidecar('Show S01E03.es.srt', 'Show S01E03'), { lang: 'es', forced: false, sdh: false, label: '' });
  assert.deepEqual(matchSidecar('Show S01E03.Spanish.forced.srt', 'Show S01E03'), { lang: 'es', forced: true, sdh: false, label: '' });
  assert.deepEqual(matchSidecar('Show S01E03.en.sdh.srt', 'Show S01E03'), { lang: 'en', forced: false, sdh: true, label: '' });
  assert.deepEqual(matchSidecar('Show S01E03.srt', 'Show S01E03'), { lang: '', forced: false, sdh: false, label: '' });
  assert.equal(matchSidecar('Show S01E04.srt', 'Show S01E03'), null);
  assert.deepEqual(matchSidecar('MHA S01E03.es.srt', 'My Hero Academia - S01E03 - 1080p'), { lang: 'es', forced: false, sdh: false, label: '' });
});

test('languages', () => {
  assert.equal(normLang('eng'), 'en');
  assert.equal(normLang('spa'), 'es');
  assert.equal(normLang('es-419'), 'es-419');
  assert.equal(normLang('Latino'), 'es-419');
  assert.equal(normLang('und'), '');
  assert.equal(normLang('hd'), '');
});
