// The older-browser build (web/legacy) must match the app's current source, or projectors with an older
// built-in browser would run an outdated app. Fix: cd server && npm run build:legacy
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { sourceHash, WEB } from '../scripts/legacy-hash.js';

const built = fs.existsSync(path.join(WEB, 'legacy', 'app.js'));
test('the older-browser build is up to date with web/js', { skip: !built && 'not built yet (npm run build:legacy)' }, () => {
  const built = fs.readFileSync(path.join(WEB, 'legacy', 'app.js'), 'utf8').match(/built from web\/js (\w+)/)?.[1];
  assert.equal(built, sourceHash(), 'web/legacy is out of date: run  npm run build:legacy  in the server folder');
});
