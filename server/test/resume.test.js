// Resuming mid-film with the picture copied: the stream can only begin at a keyframe, and the app must
// know exactly which one, or subtitles run ahead of the picture. Needs ffmpeg; skipped without it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-resume-'));
process.env.HC_DATA_DIR = tmp;
const { FFMPEG } = await import('../lib/run.js');
const hasFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;

test('a copied stream resumed mid-film starts at the keyframe it reports', { skip: !hasFfmpeg && 'ffmpeg not installed' }, async t => {
  const { probeFile } = await import('../lib/probe.js');
  const { planPlayback } = await import('../stream/plan.js');
  const { startSession, stopSession } = await import('../stream/session.js');
  // 60 s with B-frames and a keyframe every 10 s, like a typical rip.
  const file = path.join(tmp, 'clip.mkv');
  spawnSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24', '-f', 'lavfi', '-i', 'sine=f=440',
    '-t', '60', '-c:v', 'libx264', '-preset', 'ultrafast', '-bf', '2', '-g', '240', '-keyint_min', '240', '-sc_threshold', '0', '-c:a', 'aac', file]);
  const probe = await probeFile(file);
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  for (const ts of [true, false]) {
    const plan = planPlayback(probe, { caps: { hevc: true, ac3: true, eac3: true, appleHls: ts } });
    assert.equal(plan.copyVideo, true);
    for (const [ask, keyframe] of [[47, 40], [40, 40], [25.5, 20]]) {
      const s = await startSession({ fileId: 'x', file, probe, plan, start: ask });
      assert.ok(Math.abs(s.offset - keyframe) < 0.1, `${ts ? 'TS' : 'fMP4'}: asked ${ask}, starts ${s.offset}, keyframe ${keyframe}`);
      stopSession(s.id);
    }
  }
});
