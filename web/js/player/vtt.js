// Minimal WebVTT reader. Subtitles are drawn by the app (not the browser) so they stay in sync when
// the server restarts the stream at a new position, and so their size and style are under our control.

const ts = s => s.trim().split(':').reduce((acc, x) => acc * 60 + parseFloat(x.replace(',', '.')), 0);

export function parseVtt(text) {
  const cues = [];
  for (const block of text.replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n');
    const i = lines.findIndex(l => l.includes('-->'));
    if (i < 0) continue;
    const [a, b] = lines[i].split('-->');
    const start = ts(a);
    const end = ts(b.trim().split(/\s+/)[0]);
    const body = lines.slice(i + 1).join('\n').trim();
    if (body && end > start) cues.push({ start, end, html: toSafeHtml(body) });
  }
  return cues.sort((x, y) => x.start - y.start);
}

/** Keep only <i>, <b> and <u>; drop every other tag and ASS override codes like {\an8}. */
function toSafeHtml(s) {
  const decoded = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
  return decoded
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/&lt;(\/?)([ibu])&gt;/gi, '<$1$2>')
    .replace(/&lt;\/?[a-z][^&]*?&gt;/gi, '');
}

/** HTML of the cues showing at time t (seconds). */
export function cueAt(cues, t) {
  const out = [];
  for (const c of cues) {
    if (c.start > t) break;
    if (c.end > t) out.push(c.html);
  }
  return out.join('\n');
}
