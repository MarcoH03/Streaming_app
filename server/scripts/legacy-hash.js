// A fingerprint of the web app's source, written into the older-browser build so tests can tell it's current.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'web');

export function sourceHash() {
  const files = [];
  (function walk(d) {
    for (const f of fs.readdirSync(d).sort()) {
      const p = path.join(d, f);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (/\.m?js$/.test(f)) files.push(p);
    }
  })(path.join(WEB, 'js'));
  const h = crypto.createHash('sha1');
  for (const f of files) h.update(path.relative(WEB, f).split(path.sep).join('/') + '\0' + fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n') + '\0');
  return h.digest('hex').slice(0, 12);
}
