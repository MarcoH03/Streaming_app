// Guess the language of a subtitle file with no language in its name ("dexter.s01e01.srt") from its words.
import fs from 'node:fs';

const STOPWORDS = {
  en: 'the you and that what to is it this of i\'m don\'t have with are was for not me my your we he she know just can\'t there',
  es: 'que de no el la es y en lo un por qué me se una los con para está pero sí mi te las del yo eso esto estoy muy bien',
  fr: 'le les et est je vous pas un une il ne ce qui c\'est tu nous mais pour avec ça suis elle sur bien oui',
  de: 'der die das und ist nicht ich du sie es ein eine zu wir was mit den auch aber ja mir hast bin',
  it: 'il che non di è un per mi sono ho ma cosa questo ti ci lo una con del bene sei come',
  pt: 'que não de o é um você eu para com uma se os isso está mas por ele ela muito obrigado tem',
  nl: 'de het een en is dat niet ik je wat van we zijn maar met hij ze',
};
const LISTS = Object.entries(STOPWORDS).map(([lang, words]) => [lang, new Set(words.split(' '))]);

const SCRIPTS = [
  ['ja', /[぀-ヿ]/g], ['ko', /[가-힯]/g], ['zh', /[一-鿿]/g],
  ['ru', /[Ѐ-ӿ]/g], ['ar', /[؀-ۿ]/g], ['he', /[֐-׿]/g],
  ['el', /[Ͱ-Ͽ]/g], ['th', /[฀-๿]/g],
];

export function detectTextLang(text) {
  // Drop cue numbers, timings, ASS headers and tags so only dialogue is left.
  const dialogue = text
    .replace(/^\s*\d+\s*$/gm, '')
    .replace(/^.*-->.*$/gm, '')
    .replace(/^(?:Dialogue:\s*(?:[^,]*,){9})/gm, '')
    .replace(/^\[.*\]$|^[A-Za-z]+:.*$/gm, m => (m.startsWith('Dialogue') ? m : ''))
    .replace(/<[^>]*>|\{[^}]*\}/g, ' ');

  // Japanese text also uses kanji, so kana is checked first.
  for (const [lang, re] of SCRIPTS) if ((dialogue.match(re) || []).length > 30) return lang;

  const counts = Object.fromEntries(LISTS.map(([l]) => [l, 0]));
  for (const word of dialogue.toLowerCase().match(/[\p{L}']+/gu) || []) {
    for (const [lang, set] of LISTS) if (set.has(word)) counts[lang]++;
  }
  const [[first, a], [, b]] = Object.entries(counts).sort((x, y) => y[1] - x[1]);
  return a >= 15 && a >= b * 1.4 ? first : '';
}

export function detectSubFileLang(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(96 * 1024);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    fs.closeSync(fd);
    let text;
    try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf.subarray(0, n)); }
    catch { text = new TextDecoder('windows-1252').decode(buf.subarray(0, n)); }
    return detectTextLang(text);
  } catch {
    return '';
  }
}
