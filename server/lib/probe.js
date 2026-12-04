// Read a video's duration, codecs and audio/subtitle tracks with ffprobe.
import { run, FFPROBE } from './run.js';
import { normLang } from './lang.js';

/** Subtitle codecs that are text (convertible to WebVTT). Others are pictures (Blu-ray PGS, DVD VobSub). */
export const TEXT_SUB_CODECS = new Set(['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

export async function probeFile(file) {
  const buf = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeout: 90_000 });
  return normalizeProbe(JSON.parse(buf.toString()));
}

export function normalizeProbe(j) {
  const streams = j.streams || [];
  const v = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const title = s => s.tags?.title || s.tags?.TITLE || '';
  const lang = s => normLang(s.tags?.language || s.tags?.LANGUAGE);
  const duration = Number(j.format?.duration) || Number(v?.duration) || 0;
  return {
    duration,
    startTime: Number(j.format?.start_time) || 0,
    container: j.format?.format_name || '',
    size: Number(j.format?.size) || 0,
    video: v ? {
      index: v.index,
      codec: v.codec_name,
      profile: v.profile || '',
      pixFmt: v.pix_fmt || '',
      width: v.width,
      height: v.height,
      interlaced: ['tt', 'bb', 'tb', 'bt'].includes(v.field_order),
      hdr: ['smpte2084', 'arib-std-b67'].includes(v.color_transfer),
    } : null,
    audio: streams.filter(s => s.codec_type === 'audio').map(s => ({
      index: s.index,
      codec: s.codec_name,
      profile: s.profile || '',
      channels: s.channels || 2,
      lang: lang(s),
      title: title(s),
      default: !!s.disposition?.default,
      commentary: !!s.disposition?.comment || /comment/i.test(title(s)),
    })),
    subtitles: streams.filter(s => s.codec_type === 'subtitle').map(s => ({
      index: s.index,
      codec: s.codec_name,
      lang: lang(s),
      title: title(s),
      default: !!s.disposition?.default,
      forced: !!s.disposition?.forced || /forced|forzad/i.test(title(s)),
      sdh: !!s.disposition?.hearing_impaired || /\bsdh\b|\bcc\b/i.test(title(s)),
      text: TEXT_SUB_CODECS.has(s.codec_name),
    })),
  };
}
