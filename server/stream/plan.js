// Decide how a file reaches the device:
//   direct  — the file is already playable (MP4 + H.264/HEVC + AAC/AC3): sent as-is, nothing runs.
//   remux   — repackaged on the fly into HLS (e.g. MKV): the picture is copied untouched, so it's light work.
//   convert — the picture itself must be re-encoded (DVD MPEG-2, 10-bit H.264, burned-in picture subtitles).

/** What the device says it can decode, sent by the app. Apple devices support all of these. */
export const DEFAULT_CAPS = { hevc: true, ac3: true, eac3: true };

export function videoPlayable(v, caps) {
  if (!v) return true;
  if (v.codec === 'h264') return !/high 10|high 4:2:2|high 4:4:4/i.test(v.profile) && !/(10|12)(le|be)|422|444/.test(v.pixFmt);
  if (v.codec === 'hevc') return !!caps.hevc;
  return false;
}

export function audioCopyable(a, caps) {
  if (!a) return true;
  if (a.codec === 'aac') return true;
  if (a.codec === 'ac3') return !!caps.ac3;
  if (a.codec === 'eac3') return !!caps.eac3;
  return false; // DTS, TrueHD, FLAC, Opus, MP3, PCM… → AAC
}

/**
 * @param probe   normalized ffprobe result
 * @param opts    { audioIndex, burnIndex (bitmap subtitle stream to draw into the picture), caps }
 */
export function planPlayback(probe, { audioIndex = null, burnIndex = null, caps = DEFAULT_CAPS } = {}) {
  const v = probe.video;
  const audio = probe.audio.find(a => a.index === audioIndex) || probe.audio.find(a => a.default) || probe.audio[0] || null;
  const copyVideo = videoPlayable(v, caps) && burnIndex === null;
  const copyAudio = audioCopyable(audio, caps);
  const mp4 = /mp4|mov/.test(probe.container);
  const firstAudio = probe.audio[0] || null;
  const direct = mp4 && copyVideo && copyAudio && (!audio || audio === firstAudio);
  return {
    mode: direct ? 'direct' : copyVideo ? 'remux' : 'convert',
    audio,
    copyVideo,
    copyAudio,
    burnIndex,
  };
}
