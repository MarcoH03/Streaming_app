// Normalise language tags from files ("eng", "spa", "Spanish", "es-419", "latino") to ISO 639-1 ("en", "es").

const CODES = {
  eng: 'en', spa: 'es', jpn: 'ja', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', por: 'pt',
  rus: 'ru', chi: 'zh', zho: 'zh', kor: 'ko', ara: 'ar', hin: 'hi', dut: 'nl', nld: 'nl', swe: 'sv',
  nor: 'no', nob: 'nb', dan: 'da', fin: 'fi', pol: 'pl', tur: 'tr', gre: 'el', ell: 'el', heb: 'he',
  cze: 'cs', ces: 'cs', hun: 'hu', rum: 'ro', ron: 'ro', tha: 'th', vie: 'vi', ind: 'id', may: 'ms',
  msa: 'ms', ukr: 'uk', cat: 'ca', baq: 'eu', eus: 'eu', glg: 'gl', fil: 'tl', tgl: 'tl', hrv: 'hr',
  srp: 'sr', slv: 'sl', slo: 'sk', slk: 'sk', bul: 'bg', ice: 'is', isl: 'is', per: 'fa', fas: 'fa',
};

const NAMES = {
  english: 'en', ingles: 'en', inglés: 'en', spanish: 'es', espanol: 'es', español: 'es', castellano: 'es',
  latino: 'es-419', latin: 'es-419', lat: 'es-419', japanese: 'ja', japones: 'ja', japonés: 'ja',
  french: 'fr', frances: 'fr', francés: 'fr', german: 'de', aleman: 'de', alemán: 'de', italian: 'it',
  portuguese: 'pt', brazilian: 'pt-BR', russian: 'ru', chinese: 'zh', korean: 'ko', arabic: 'ar',
  dutch: 'nl', swedish: 'sv', norwegian: 'no', danish: 'da', finnish: 'fi', polish: 'pl', turkish: 'tr',
  greek: 'el', hebrew: 'he', hindi: 'hi', catalan: 'ca', catala: 'ca', català: 'ca',
};

const TWO = new Set(Object.values(CODES));

/** Returns a BCP 47-ish code, or '' when unknown/undetermined. */
export function normLang(tag) {
  if (!tag) return '';
  const t = String(tag).trim().toLowerCase().replace('_', '-');
  if (!t || t === 'und' || t === 'unk' || t === 'mul' || t === 'zxx') return '';
  if (NAMES[t]) return NAMES[t];
  const [base, region] = t.split('-');
  const two = CODES[base] || (TWO.has(base) ? base : '');
  if (!two) return '';
  if (two === 'es' && (region === '419' || region === 'mx' || region === 'la')) return 'es-419';
  if (two === 'pt' && region === 'br') return 'pt-BR';
  return two;
}

/** Same primary language? ("es" matches "es-419") */
export const sameLang = (a, b) => !!a && !!b && a.split('-')[0] === b.split('-')[0];
