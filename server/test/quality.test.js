import test from 'node:test';
import assert from 'node:assert/strict';
import { pickTarget, planPlayback, fileBitrate } from '../stream/plan.js';

test('auto keeps the original when the connection can carry it', () => {
  assert.equal(pickTarget({ sourceBitrate: 6e6, sourceHeight: 1080, network: 60e6 }), null);
  assert.equal(pickTarget({ sourceBitrate: 6e6, sourceHeight: 1080, network: null }), null); // on the Mac itself
});

test('auto picks a lighter version on a slow connection', () => {
  assert.deepEqual(pickTarget({ sourceBitrate: 25e6, sourceHeight: 1080, network: 20e6 }), { height: 1080, bitrate: 8e6 });
  assert.deepEqual(pickTarget({ sourceBitrate: 8e6, sourceHeight: 1080, network: 8e6 }), { height: 720, bitrate: 4e6 });
  assert.deepEqual(pickTarget({ sourceBitrate: 6e6, sourceHeight: 720, network: 4e6 }), { height: 480, bitrate: 1.8e6 });
  assert.equal(pickTarget({ sourceBitrate: 6e6, sourceHeight: 1080, network: 1e6 }).height, 360); // lowest step
  assert.equal(pickTarget({ sourceBitrate: 3e6, sourceHeight: 720, network: 3e6 }).height, 480); // never upscales
});

test('manual quality', () => {
  assert.equal(pickTarget({ sourceBitrate: 25e6, sourceHeight: 1080, quality: 'original', network: 1e6 }), null);
  assert.deepEqual(pickTarget({ sourceBitrate: 9e6, sourceHeight: 1080, quality: 720 }), { height: 720, bitrate: 4e6 });
  assert.equal(pickTarget({ sourceBitrate: 2e6, sourceHeight: 480, quality: 720 }), null); // already lighter
});

test('a lighter target turns copy into convert', () => {
  const probe = { container: 'matroska,webm', video: { index: 0, codec: 'h264', profile: 'High', pixFmt: 'yuv420p', height: 1080 },
    audio: [{ index: 1, codec: 'ac3', channels: 6 }], subtitles: [] };
  assert.equal(planPlayback(probe).mode, 'remux');
  const p = planPlayback(probe, { target: { height: 480, bitrate: 1.8e6 } });
  assert.equal(p.mode, 'convert');
  assert.equal(p.copyAudio, false); // 5.1 → stereo AAC on a slow link
  assert.equal(fileBitrate(150e6, 200), 6e6);

  const c = planPlayback(probe, { compat: true });
  assert.equal(c.mode, 'convert');
  assert.equal(c.copyAudio, false);
  assert.equal(c.stereo, true);
});

test('Apple players get MPEG-TS for H.264, fMP4 for HEVC', () => {
  const base = { container: 'matroska,webm', audio: [{ index: 1, codec: 'aac', channels: 2 }], subtitles: [] };
  const h264 = { ...base, video: { index: 0, codec: 'h264', profile: 'High', pixFmt: 'yuv420p', height: 720 } };
  const hevc = { ...base, video: { index: 0, codec: 'hevc', profile: 'Main', pixFmt: 'yuv420p', height: 720 } };
  const apple = { hevc: true, ac3: true, eac3: true, appleHls: true };
  assert.equal(planPlayback(h264, { caps: apple }).ts, true);
  assert.equal(planPlayback(hevc, { caps: apple }).ts, false);
  assert.equal(planPlayback(hevc, { caps: apple, compat: true }).ts, true); // converted to H.264
  assert.equal(planPlayback(h264, { caps: { hevc: false, ac3: false, eac3: false, appleHls: false } }).ts, false);
});

test('Safari and Chrome are unaffected by the projector-only capabilities', () => {
  const p = { container: 'matroska,webm', video: { codec: 'h264', profile: 'High 10', pixFmt: 'yuv420p10le', height: 1080 }, audio: [{ index: 1, codec: 'dts', channels: 6 }] };
  const plan = planPlayback(p, { caps: { hevc: true, ac3: true, eac3: true, appleHls: true } });
  assert.equal(plan.copyVideo, false);
  assert.equal(plan.copyAudio, false);
});

test('the projector gets 10-bit H.264, DTS and DVD MPEG-2 as they are when it can decode them', () => {
  const caps = { hevc: true, hevcMain10: true, h264High10: true, mpeg2: true, dts: true, ac3: true, eac3: true, appleHls: false };
  const tenBit = planPlayback({ container: 'matroska,webm', video: { codec: 'h264', profile: 'High 10', pixFmt: 'yuv420p10le' }, audio: [{ index: 1, codec: 'dts', channels: 6 }] }, { caps });
  assert.equal(tenBit.mode, 'remux');
  assert.equal(tenBit.copyAudio, true);
  const dvd = planPlayback({ container: 'mpeg', video: { codec: 'mpeg2video', profile: 'Main', pixFmt: 'yuv420p' }, audio: [{ index: 1, codec: 'ac3', channels: 6 }] }, { caps });
  assert.equal(dvd.copyVideo, true);
  assert.equal(dvd.ts, true); // MPEG-2 travels in MPEG-TS pieces
  const thd = planPlayback({ container: 'matroska,webm', video: { codec: 'h264', profile: 'High', pixFmt: 'yuv420p' }, audio: [{ index: 1, codec: 'truehd', channels: 8 }] }, { caps: { ...caps, truehd: true } });
  assert.equal(thd.copyAudio, false); // TrueHD always becomes AAC
});

test('HEVC 10-bit is converted only when a device says it can’t do Main 10', () => {
  const p = { container: 'matroska,webm', video: { codec: 'hevc', profile: 'Main 10', pixFmt: 'yuv420p10le' }, audio: [] };
  assert.equal(planPlayback(p, { caps: { hevc: true } }).copyVideo, true);
  assert.equal(planPlayback(p, { caps: { hevc: true, hevcMain10: false } }).copyVideo, false);
});

test('a converted picture is never heavier than the file it comes from', async () => {
  const { videoBitrate } = await import('../stream/plan.js');
  // A 1080p film of about 5 Mbps (2 h, 4.5 GB), converted to draw in picture subtitles.
  const probe = { duration: 7200, size: 4.5e9, video: { codec: 'h264', height: 802 } };
  const burn = videoBitrate(probe, { burnIndex: 3 });
  assert.ok(burn <= 5.5e6 && burn >= 4.5e6, `got ${burn}`);
  // Each lighter size is lighter than the last.
  const at720 = videoBitrate(probe, { target: { height: 720, bitrate: 4e6 } });
  const at480 = videoBitrate(probe, { target: { height: 480, bitrate: 1.8e6 } });
  assert.ok(burn > at720 && at720 > at480, `${burn} ${at720} ${at480}`);
  // A heavy Blu-ray remux keeps the normal 1080p rate.
  assert.equal(videoBitrate({ duration: 7200, size: 30e9, video: { height: 1080 } }, {}), 10e6);
});

test('louder dialogue reworks the sound, and only the sound', () => {
  const p = { container: 'mov,mp4', video: { codec: 'h264', profile: 'High', pixFmt: 'yuv420p' }, audio: [{ index: 1, codec: 'aac', channels: 6 }] };
  assert.equal(planPlayback(p, {}).mode, 'direct');
  const b = planPlayback(p, { boost: true });
  assert.equal(b.mode, 'remux');      // the file can't be sent as is any more…
  assert.equal(b.copyVideo, true);    // …but the picture stays untouched
  assert.equal(b.copyAudio, false);
  assert.equal(b.boost, true);
});
