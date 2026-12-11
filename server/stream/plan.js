// Decide how a file reaches the device:
//   direct  — the file is already playable (MP4 + H.264/HEVC + AAC/AC3): sent as-is, nothing runs.
//   remux   — repackaged on the fly into HLS (e.g. MKV): the picture is copied untouched, so it's light work.
//   convert — the picture itself must be re-encoded (DVD MPEG-2, 10-bit H.264, burned-in picture subtitles).

/** Lighter versions the server can make on the fly when the original is too heavy for the network. */
export const LADDER = [
  { height: 1080, bitrate: 8_000_000 },
  { height: 720, bitrate: 4_000_000 },
  { height: 480, bitrate: 1_800_000 },
  { height: 360, bitrate: 900_000 },
];

/** Average bits per second of a file (picture + sound). */
export const fileBitrate = (size, duration) => (duration > 0 ? Math.round((size * 8) / duration) : 0);

/**
 * Bits per second for a converted picture (to draw in subtitles, to fit the Wi-Fi, a format the device
 * can't play…): by picture size, within the chosen step, and never more than the file itself carries.
 * Re-encoding can't add detail, so going above the original only makes the stream harder for the Wi-Fi.
 */
export function videoBitrate(probe, plan, size = probe.size) {
  const srcH = probe.video?.height || 1080;
  const outH = Math.min(srcH, 1080, plan.target?.height || Infinity, plan.compat ? 720 : Infinity);
  let br = plan.target?.bitrate || (outH <= 576 ? 2_500_000 : outH <= 720 ? 5_000_000 : 10_000_000);
  if (plan.compat) br = Math.min(br, 4_000_000);
  // A smaller picture needs proportionally less: each step down really is lighter than the one before.
  const source = fileBitrate(size, probe.duration);
  if (source > 0) br = Math.min(br, Math.max(800_000, Math.round(source * 1.1 * (outH / srcH) ** 2)));
  return br;
}

/**
 * Should this stream be made lighter, and to what?
 * @param quality    'auto' | 'original' | a height (1080, 720, 480, 360) chosen by the viewer
 * @param network    measured speed to the device in bits/s (null when unknown, e.g. on the Mac itself)
 * @returns a LADDER step, or null to send the original picture
 */
export function pickTarget({ sourceBitrate, sourceHeight, quality = 'auto', network = null }) {
  if (quality === 'original' || !sourceHeight) return null;
  const steps = LADDER.filter(r => r.height < sourceHeight * 1.1 || r === LADDER[LADDER.length - 1]);
  if (typeof quality === 'number') {
    const step = steps.find(r => r.height <= quality) || steps[steps.length - 1];
    // Already about that light: no need to redo the picture.
    if (sourceHeight <= step.height * 1.1 && sourceBitrate <= step.bitrate * 1.3) return null;
    return step;
  }
  if (!network) return null;
  const budget = network * 0.6; // Wi-Fi speed goes up and down: leave room
  if (sourceBitrate <= budget) return null;
  return steps.find(r => r.bitrate <= budget) || steps[steps.length - 1];
}

/**
 * What the device says it can decode, sent by the app. Apple devices support all of these.
 * The projector launcher sends more (h264High10, hevcMain10, mpeg2, vp9, av1, dts, maxHeight…);
 * anything not mentioned counts as "no", so Safari and Chrome behave exactly as before.
 */
export const DEFAULT_CAPS = { hevc: true, ac3: true, eac3: true };

const tenBit = v => /(10|12)(le|be)/.test(v.pixFmt || '') || /high 10|main 10/i.test(v.profile || '');

export function videoPlayable(v, caps) {
  if (!v) return true;
  if (v.codec === 'h264') {
    if (/high 4:2:2|high 4:4:4/i.test(v.profile) || /422|444/.test(v.pixFmt)) return false;
    return tenBit(v) ? !!caps.h264High10 : true;
  }
  if (v.codec === 'hevc') return !!caps.hevc && (!tenBit(v) || caps.hevcMain10 !== false);
  if (v.codec === 'mpeg2video') return !!caps.mpeg2;
  if (v.codec === 'vp9') return !!caps.vp9;
  if (v.codec === 'av1') return !!caps.av1;
  return false;
}

export function audioCopyable(a, caps) {
  if (!a) return true;
  if (a.codec === 'aac') return true;
  if (a.codec === 'ac3') return !!caps.ac3;
  if (a.codec === 'eac3') return !!caps.eac3;
  if (a.codec === 'dts') return !!caps.dts;
  return false; // TrueHD (ffmpeg can't put it in stream pieces reliably), FLAC, Opus, MP3, PCM… → AAC
}

/**
 * @param probe   normalized ffprobe result
 * @param opts    { audioIndex, burnIndex (bitmap subtitle stream to draw into the picture), caps }
 */
/**
 * "Louder dialogue": a film's 5.1 sound brought down to two speakers with the centre channel (where the
 * dialogue is) at full level, then evened out to the loudness streaming services use (EBU R128, -16 LUFS):
 * quiet films come up, explosions are kept in check. Measured on a quiet 5.1 mix: 22 dB louder overall,
 * dialogue 5 dB clearer against the music.
 */
export const BOOST_FILTER = 'aresample=ochl=stereo:clev=1.414:slev=0.7:lfe_mix_level=0.5,loudnorm=I=-16:LRA=11:TP=-1.5,aresample=48000';

export function planPlayback(probe, { audioIndex = null, burnIndex = null, caps = DEFAULT_CAPS, target = null, compat = false, boost = false } = {}) {
  const v = probe.video;
  const audio = probe.audio.find(a => a.index === audioIndex) || probe.audio.find(a => a.default) || probe.audio[0] || null;
  if (!v) target = null;
  // compat: the device didn't start the stream: rebuild picture and sound in the most standard form.
  const copyVideo = videoPlayable(v, caps) && burnIndex === null && !target && !compat;
  // On a slow connection, surround sound is shrunk to stereo AAC as well.
  const copyAudio = audioCopyable(audio, caps) && !(target && target.bitrate < 2_000_000 && audio?.codec !== 'aac') && !(compat && !(audio?.codec === 'aac' && audio.channels <= 2))
    && !(boost && audio); // louder dialogue means reworking the sound
  const mp4 = /mp4|mov/.test(probe.container);
  const firstAudio = probe.audio[0] || null;
  const direct = mp4 && copyVideo && copyAudio && (!audio || audio === firstAudio);
  return {
    mode: direct ? 'direct' : copyVideo ? 'remux' : 'convert',
    audio,
    copyVideo,
    copyAudio,
    burnIndex,
    target,
    stereo: compat || (!!target && target.bitrate < 2_000_000),
    boost: !!(boost && audio),
    compat,
    // Apple's built-in player (Safari, iPhone, iPad) gets MPEG-TS pieces for H.264; HEVC must stay in fMP4.
    // DVD MPEG-2 copied as is also goes in MPEG-TS, its native home.
    ts: (!!caps.appleHls && !(copyVideo && v?.codec !== 'h264')) || (copyVideo && v?.codec === 'mpeg2video'),
  };
}
