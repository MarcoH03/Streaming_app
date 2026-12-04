import test from 'node:test';
import assert from 'node:assert/strict';
import { detectTextLang } from '../lib/sublang.js';
import { matchSidecar } from '../lib/parse.js';

const srt = lines => lines.map((l, i) => `${i + 1}\n00:00:0${i % 10},000 --> 00:00:0${i % 10},900\n${l}\n`).join('\n');

test('guesses subtitle language from the words', () => {
  assert.equal(detectTextLang(srt([
    'I don\'t know what you want from me.', 'This is the night that I have to go.', 'You and me, we are not the same.',
    'What is it? It\'s just the way it was.', 'Tell me your name, I\'m not going with you.', 'He said that she was here.',
  ])), 'en');
  assert.equal(detectTextLang(srt([
    '¿Qué es lo que quieres de mí?', 'No sé por qué estoy aquí.', 'Eso es lo que te dije, pero no me escuchas.',
    'La casa de mi madre está en el pueblo.', 'Yo no lo hice, te lo juro.', 'Sí, está muy bien, pero no para mí.',
  ])), 'es');
  assert.equal(detectTextLang(srt(Array(12).fill('それは何ですか？わからない。'))), 'ja');
  assert.equal(detectTextLang(srt(['Okay.', 'Hmm.'])), '');
});

test('the only video in a folder takes any subtitle', () => {
  assert.equal(matchSidecar('Fatal Attraction 1987 720p BRRiP Srkfan.utf8.srt', 'fatal attraction'), null);
  assert.deepEqual(matchSidecar('Fatal Attraction 1987 720p BRRiP Srkfan.utf8.srt', 'fatal attraction', { onlyVideo: true }),
    { lang: '', forced: false, sdh: false, label: '' });
  assert.equal(matchSidecar('Fatal Attraction 1987.es.srt', 'fatal attraction', { onlyVideo: true }).lang, 'es');
  assert.equal(matchSidecar('Atonement.2007.720p.BluRay.x264-[YTS.AG].mp4.srt', 'Atonement.2007.720p.BluRay.x264-[YTS.AG].mp4').lang, '');
});

test('episode coverage tells same-named shows apart', async () => {
  const { coverage } = await import('../meta/index.js');
  const remake = { episodes: Array.from({ length: 8 }, (_, i) => ({ season: 1, number: i + 1 })) };
  const cartoon = { episodes: [1, 2, 3].flatMap(s => Array.from({ length: 21 }, (_, i) => ({ season: s, number: i + 1 }))) };
  const owned = [1, 2, 3].flatMap(s => [1, 5, 20].map(e => ({ season: s, episode: e, absolute: null })));
  assert.ok(coverage(remake, owned) < 0.3);
  assert.equal(coverage(cartoon, owned), 1);
  assert.equal(coverage(cartoon, [{ season: null, episode: null, absolute: 60 }]), 1);
  assert.equal(coverage(remake, []), 1);
});
