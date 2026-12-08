// Builds web/legacy/: the web app translated to older JavaScript (Chrome 63 and newer), for built-in
// browsers that can't run it as written (some projectors and TVs). index.html picks it automatically.
// Run after changing anything in web/js:   npm run build:legacy
// Uses esbuild: an installed copy if ESBUILD points to it, otherwise npx fetches esbuild 0.24 (nothing is added
// to the project).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sourceHash, WEB } from './legacy-hash.js';

const OUT = path.join(WEB, 'legacy');
fs.rmSync(OUT, { recursive: true, force: true });
const hash = sourceHash();
const [cmd, ...pre] = process.env.ESBUILD ? [process.env.ESBUILD] : ['npx', 'esbuild@0.24.0'];
const r = spawnSync(cmd, [...pre, path.join(WEB, 'js', 'app.js'),
  '--bundle', '--format=esm', '--splitting', '--target=chrome63', '--minify', '--legal-comments=none',
  `--outdir=${OUT}`, `--banner:js=/* Home Cinema for older browsers, built from web/js ${hash}. Don't edit: run npm run build:legacy. */`],
  { stdio: 'inherit', cwd: path.dirname(fileURLToPath(import.meta.url)) });
if (r.status !== 0) process.exit(r.status || 1);
console.log(`Built ${path.relative(process.cwd(), OUT)} (${hash})`);
