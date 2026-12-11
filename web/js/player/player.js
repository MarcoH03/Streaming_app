// The player: full screen video with its own controls, audio & subtitle picker, resume, "Next Episode".
//
// How a stream works: the app asks the server to /api/play a file from a position with an audio track.
// The server answers with either the file itself ("direct") or an HLS stream that starts at `offset`
// seconds. So the real position in the episode is  offset + video.currentTime.  Seeking beyond what the
// server has prepared starts a new stream at that point; switching audio does the same.
import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { api } from '../api.js';
import { state, local } from '../store.js';
import { closePlayer, playFile } from '../nav.js';
import { Icon, Spinner, fmtTime, langName, sameLang, channelsLabel, epCode, toast } from '../ui.js';
import { parseVtt, cueAt } from './vtt.js';
import { measureNetwork, forgetNetwork } from './network.js';
import { TV, moveFocus, onBack, focusEl } from '../tv.js';

const HEIGHTS = [1080, 720, 480, 360];

// Videos this device refused as they are: next time they start straight in the compatible version
// (only while Quality is Auto; picking Original tries the file as it is again). Refusals remembered
// before Apple devices got MPEG-TS pieces are forgotten: those videos play as they are now.
try { localStorage.removeItem('hc:compatFiles'); localStorage.removeItem('hc:compatRemux'); } catch { /* private mode */ }
const refused = {
  has: id => local.get('refusedFiles', []).includes(id),
  add: id => local.set('refusedFiles', [...new Set([id, ...local.get('refusedFiles', [])])].slice(0, 300)),
};

const probe = document.createElement('video');
// The browser's own HLS player is used on Apple devices (where it's the best one) and where the app's
// player can't run. Chrome has its own now too, but it runs converted streams seconds off its clock
// (subtitles drift), so Chrome keeps the app's player.
const NATIVE_HLS = !!probe.canPlayType('application/vnd.apple.mpegurl')
  && (/Apple/.test(navigator.vendor) || !(window.ManagedMediaSource || window.MediaSource));

/** What this device can decode, so the server only converts what it must. */
function deviceCaps() {
  const MS = window.ManagedMediaSource || window.MediaSource;
  // canPlayType's "maybe" is a guess (Chrome says it for AC3 and then fails), so only trust a sure answer.
  const ok = t => (MS?.isTypeSupported ? MS.isTypeSupported(t) : probe.canPlayType(t) === 'probably');
  return { hevc: ok('video/mp4; codecs="hvc1.1.6.L123.B0"'), ac3: ok('audio/mp4; codecs="ac-3"'), eac3: ok('audio/mp4; codecs="ec-3"'), appleHls: NATIVE_HLS && /Apple/.test(navigator.vendor) };
}
const CAPS = deviceCaps();

/** Pick audio + subtitles from the show's remembered choice, then the global defaults. */
function chooseTracks(m, settings) {
  const prefs = m.prefs || {};
  const audioLang = prefs.audioLang ?? settings.audioLanguage;
  const main = m.audio.filter(a => !a.commentary);
  const audio = (audioLang && main.find(a => sameLang(a.lang, audioLang))) || m.audio.find(a => a.default) || main[0] || m.audio[0] || null;

  let subLang = null;
  if (prefs.subtitleLang !== undefined) subLang = prefs.subtitleLang || null;
  else if (settings.subtitleMode === 'always') subLang = settings.subtitleLanguage || null;
  else if (settings.subtitleMode === 'foreign' && settings.subtitleLanguage && audio?.lang && !sameLang(audio.lang, settings.subtitleLanguage)) subLang = settings.subtitleLanguage;

  let sub = null;
  if (subLang) {
    const c = m.subtitles.filter(s => sameLang(s.lang, subLang));
    sub = c.find(s => s.text && !s.forced) || c.find(s => !s.forced) || c[0] || null;
  } else if (audio?.lang) {
    // "Forced" subtitles translate only the parts spoken in another language.
    sub = m.subtitles.find(s => s.forced && s.text && sameLang(s.lang, audio.lang)) || null;
  }
  return { audioIndex: audio?.index ?? null, sub };
}

function audioLabel(a) {
  const bits = [langName(a.lang), channelsLabel(a.channels)];
  return { main: bits.join(' '), sub: [a.title, a.commentary && 'Commentary'].filter(Boolean).join(' · ') };
}
function subLabel(s) {
  const tags = [s.forced && 'Forced', s.sdh && 'SDH', !s.text && 'Picture'].filter(Boolean);
  return { main: langName(s.lang) + (tags.length ? ` (${tags.join(', ')})` : ''), sub: s.title && s.title !== 'External' ? s.title : s.id.startsWith('x') ? 'Subtitle file' : '' };
}

export function Player({ fileId, start = 0 }) {
  const video = useRef();
  const wrap = useRef();
  const hls = useRef(null);
  const session = useRef(null);       // { mode, url, offset, sessionId, audioIndex, burn }
  const cues = useRef([]);
  const lastSaved = useRef(0);

  const [info, setInfo] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(start);
  const [ready, setReady] = useState(null);
  const [audioIndex, setAudioIndex] = useState(null);
  const [subId, setSubId] = useState(null);
  const [cueHtml, setCueHtml] = useState('');
  const [controls, setControls] = useState(true);
  const [panel, setPanel] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [countdown, setCountdown] = useState(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [airplay, setAirplay] = useState(false);
  const [stream, setStream] = useState(null);  // what the server is sending: { mode, source, target }
  const [quality, setQualityState] = useState(() => local.get('quality', 'auto')); // 'auto' | 'original' | 720 …
  const autoCap = useRef(null);       // height Auto stepped down to after the video kept pausing
  const stalls = useRef({ list: [], since: null, timer: null, settled: false });

  const abs = () => (session.current ? session.current.offset : 0) + (video.current?.currentTime || 0);
  const duration = info?.duration || 0;

  // ---------- streaming ----------

  async function attach(url, seekRel) {
    const v = video.current;
    lastAttach.current = Date.now();
    attachPos.current = seekRel;
    hls.current?.destroy();
    hls.current = null;
    if (url.includes('.m3u8') && !NATIVE_HLS) {
      const { default: Hls } = await import('../vendor/hls.light.min.mjs');
      // On the projector (little memory) hold less video: 30 s ahead (at most 40 MB) and 10 s behind.
      const buffer = TV ? { maxBufferLength: 30, maxBufferSize: 40e6, backBufferLength: 10 } : { maxBufferLength: 60, backBufferLength: 60 };
      const h = new Hls({ startPosition: seekRel, ...buffer });
      h.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) recover(d.details); });
      h.loadSource(url);
      h.attachMedia(v);
      hls.current = h;
    } else {
      v.src = url;
      if (seekRel > 0.2) {
        const onMeta = () => { v.currentTime = seekRel; v.removeEventListener('loadedmetadata', onMeta); };
        v.addEventListener('loadedmetadata', onMeta);
      }
    }
    v.play().catch(err => {
      setPlaying(false);
      // The device wouldn't start playing by itself (iPhones can insist on a tap). Show the controls so one
      // tap continues, and note it in the Terminal. (AbortError just means the stream was swapped meanwhile.)
      if (err?.name === 'AbortError') return;
      setControls(true);
      const s = session.current;
      if (s) s.toldPaused = true; // one report is enough
      clearTimeout(watchdog.current); // the stream is fine: it's waiting for the viewer, not loading
      if (s) api.report({ fileId, sessionId: s.sessionId, mode: s.mode, compat: s.compat, audioIndex: s.audioIndex, waited: 0, ua: navigator.userAgent, touch: navigator.maxTouchPoints || 0, video: describeVideo(), next: `the device wouldn’t start playing by itself (${err?.name || 'refused'}): waiting for a tap on Play` });
    });
  }

  /** (Re)start the stream at an absolute position with the given audio track / burned-in subtitle. */
  async function load(at, aIdx, burn, { compat = session.current?.compat || (quality === 'auto' && refused.has(fileId)) } = {}) {
    setLoading(true);
    setError(null);
    clearTimeout(watchdog.current);
    swapping.current = true; // the stream being replaced may report errors meanwhile: not ours
    try {
      const prev = session.current?.sessionId;
      stalls.current.settled = false;
      started.current = false;
      // After the video kept stopping, a lighter size is used, except when the viewer chose Original and
      // gets the file's picture untouched (with subtitles drawn in it's converted anyway).
      const cap = autoCap.current;
      const capOk = cap && (quality === 'auto' || (typeof quality === 'number' && cap < quality) || (quality === 'original' && burn !== null));
      const wanted = capOk ? cap : quality;
      const network = wanted === 'auto' ? await measureNetwork() : null;
      const r = await api.play({ fileId, start: at, audioIndex: aIdx, burnSubtitle: burn, caps: CAPS, previous: prev, quality: wanted, network, compat, boost: local.get('soundBoost', false) });
      session.current = { ...r, audioIndex: aIdx, burn, compat: r.compat };
      const s = session.current;
      watchdog.current = setTimeout(() => earlyCheck(s, at), 7000);
      setStream(r);
      setReady(r.mode === 'direct' ? null : { from: r.offset, to: r.offset });
      setTime(at);
      await attach(r.url, r.mode === 'direct' ? at : Math.max(0, at - r.offset));
    } catch (err) {
      setError(err.message);
      setLoading(false);
    } finally {
      swapping.current = false;
    }
  }

  // ---------- a video that doesn't start ----------
  // Apple's player can quietly refuse a stream that other browsers accept. If nothing plays after a while,
  // tell the Mac what this device saw (it's printed in the Terminal) and retry with a rebuilt, standard stream.
  const watchdog = useRef(null);
  const started = useRef(false);     // true once the picture has really moved (a 'playing' event isn't proof)
  const attachPos = useRef(0);
  function onTime() {
    const v = video.current;
    if (!started.current && v && v.currentTime > attachPos.current + 0.3) { started.current = true; clearTimeout(watchdog.current); }
    if (!dragging) setTime(abs());
  }
  useEffect(() => () => clearTimeout(watchdog.current), []);
  function describeVideo() {
    const v = video.current;
    const b = v?.buffered;
    const ranges = b ? Array.from({ length: b.length }, (_, i) => `${b.start(i).toFixed(1)}–${b.end(i).toFixed(1)}`).join(', ') : '';
    return { readyState: v?.readyState, networkState: v?.networkState, currentTime: v?.currentTime?.toFixed(1),
      error: v?.error ? `${v.error.code}${v.error.message ? ` ${v.error.message}` : ''}` : null, buffered: ranges };
  }
  /** Send a report to the Mac's Terminal, waiting (briefly) so it's read before the stream is replaced. */
  const reportNow = body => Promise.race([api.report(body), new Promise(r => setTimeout(r, 1500))]);
  /** At 7 s: if the device has fetched plenty of the stream but has nothing to show, it's refusing it. */
  async function earlyCheck(s, at) {
    const v = video.current;
    if (started.current || session.current !== s || !v) return;
    const nothing = v.readyState < 2 && (!v.buffered || v.buffered.length === 0);
    const r = s.sessionId && nothing ? await api.ping(s.sessionId).catch(() => null) : null;
    if (session.current !== s || started.current) return;
    // Several whole pieces arrived and nothing shows: refused. (Pieces still arriving means a slow connection.)
    if ((r?.received ?? r?.served) >= 4) notStarted(s, at, 7);
    else watchdog.current = setTimeout(() => notStarted(s, at, s.compat ? 25 : 12), (s.compat ? 18 : 5) * 1000);
  }

  async function notStarted(s, at, waited) {
    const v = video.current;
    if (started.current || session.current !== s || !v) return;
    if (v.readyState >= 3 && v.paused && !v.error) {
      // Loaded fine but sitting paused. If nobody paused it, the device is waiting for a tap: say so once.
      if (wantPlay.current && !s.toldPaused) {
        s.toldPaused = true;
        setControls(true);
        setLoading(false);
        api.report({ fileId, sessionId: s.sessionId, mode: s.mode, compat: s.compat, audioIndex: s.audioIndex, waited, ua: navigator.userAgent, touch: navigator.maxTouchPoints || 0, video: describeVideo(), next: 'loaded, but the device left it paused: waiting for a tap on Play' });
      }
      return;
    }
    const report = { fileId, sessionId: s.sessionId, mode: s.mode, compat: s.compat, audioIndex: s.audioIndex, waited, ua: navigator.userAgent, touch: navigator.maxTouchPoints || 0, video: describeVideo() };
    // Some of it already loaded: this device plays the stream fine, it's just arriving too slowly.
    // That calls for a lighter stream (or more patience), not a "more compatible" one.
    const b = v.buffered;
    const slow = !v.error && b?.length > 0 && b.end(b.length - 1) > 0.5;
    if (slow) {
      const next = lighterStep(s);
      if (next) {
        await reportNow({ ...report, next: `loading too slowly for the connection: trying ${next}p` });
        if (session.current !== s || started.current) return;
        stepDown();
        return;
      }
      if (!s.waitedLonger) {
        s.waitedLonger = true;
        api.report({ ...report, next: 'loading slowly: waiting longer' });
        watchdog.current = setTimeout(() => notStarted(s, at, waited + 15), 15000);
        return;
      }
    }
    if (!s.compat) {
      if (s.mode === 'remux' && !slow) refused.add(fileId);
      await reportNow({ ...report, next: slow ? 'still too slow: trying the lighter compatible version' : 'retrying with a compatible version' });
      if (session.current !== s || started.current) return;
      toast(slow ? 'Loading slowly… trying a lighter version' : 'Still loading… trying a more compatible version', 3500);
      load(at, s.audioIndex ?? null, s.burn ?? null, { compat: true });
    } else {
      api.report({ ...report, next: 'gave up' });
      setLoading(false);
      setError('This video didn’t start on this device. The Terminal window on the Mac shows what happened.');
    }
  }

  // Swapping streams (quality, audio, seeking far) makes the <video> report an error for the stream being
  // thrown away. Only treat it as a failure if the video is still broken a moment later.
  const lastAttach = useRef(0);
  const swapping = useRef(false);
  function onVideoError() {
    const v = video.current;
    if (swapping.current) return;
    const failed = () => {
      if (!v.error || !session.current) return;
      const s = session.current;
      const report = next => api.report({ fileId, sessionId: s.sessionId, mode: s.mode, compat: s.compat, waited: 0, ua: navigator.userAgent, touch: navigator.maxTouchPoints || 0, video: describeVideo(), next });
      clearTimeout(watchdog.current);
      if (started.current && s.mode !== 'direct') recover(`video error ${v.error.code}`); // a hiccup mid-film: same stream again
      else if (!s.compat) {
        // Refused before playing anything: this device doesn't accept the stream as it is.
        if (s.mode === 'remux') refused.add(fileId);
        report('retrying with a compatible version');
        toast('Trying a more compatible version…', 3000);
        load(abs(), s.audioIndex ?? null, s.burn ?? null, { compat: true });
      } else {
        report('gave up');
        setLoading(false);
        setError('This video can’t be played on this device. The Terminal window on the Mac shows what happened.');
      }
    };
    // A new stream clears the old error, so one still there a moment later belongs to the current stream.
    const s = session.current;
    if (Date.now() - lastAttach.current < 2500) setTimeout(() => { if (v.error && session.current === s) failed(); }, 2500);
    else failed();
  }

  const recovering = useRef(false);
  async function recover(why) {
    if (recovering.current) return;
    recovering.current = true;
    console.warn('Stream error, restarting:', why);
    const s = session.current;
    await load(abs(), s?.audioIndex ?? null, s?.burn ?? null);
    recovering.current = false;
  }

  // Safety net: Apple's player can freeze mid-film without saying it's loading (and even report itself
  // paused). If the picture hasn't moved for a while although nobody paused it, start again from there.
  const wantPlay = useRef(true);
  const lastMove = useRef({ t: -1, at: 0 });
  function bufferedAhead(v) {
    for (let i = 0; i < v.buffered.length; i++) {
      if (v.buffered.start(i) <= v.currentTime + 0.2 && v.buffered.end(i) >= v.currentTime) return v.buffered.end(i) - v.currentTime;
    }
    return 0;
  }
  const pausedSince = useRef(0);
  function onPauseEvent() {
    setPlaying(false);
    saveProgress();
    const v = video.current;
    // A pause with nothing left to play, before the end, is the player running dry, not the viewer.
    const ranDry = v && session.current?.mode !== 'direct' && bufferedAhead(v) < 1.5 && duration && abs() < duration - 10;
    if (!ranDry) { wantPlay.current = false; pausedSince.current = Date.now(); }
  }
  function onPlayEvent() {
    setPlaying(true);
    wantPlay.current = true;
    // Back after a long pause: the Mac stopped preparing the stream meanwhile, and Apple's player may have
    // given up on it. Start a fresh one from the same spot rather than wait for it to stall.
    const since = pausedSince.current;
    pausedSince.current = 0;
    if (since && Date.now() - since > 10 * 60000 && session.current && session.current.mode !== 'direct') recover('resumed after a long pause');
  }
  async function restartStuck() {
    const s = session.current, v = video.current;
    if (!s || recovering.current || swapping.current) return;
    lastMove.current = { t: v?.currentTime ?? -1, at: Date.now() };
    // Stopped with almost nothing left to play: the Wi-Fi isn't keeping up with this stream, and the same
    // stream again would stop again. Continue a size lighter if there is one.
    const lighter = v && bufferedAhead(v) < 5 ? lighterStep(s) : null;
    await reportNow({ fileId, sessionId: s.sessionId, mode: s.mode, compat: s.compat, audioIndex: s.audioIndex, stoppedAt: abs(), ua: navigator.userAgent, touch: navigator.maxTouchPoints || 0, video: describeVideo(),
      next: lighter ? `the connection isn’t keeping up: continuing at ${lighter}p` : 'restarted the stream from there' });
    if (session.current !== s) return;
    if (lighter && stepDown()) return;
    recover('stopped by itself');
  }
  useEffect(() => {
    const t = setInterval(() => {
      const v = video.current, s = session.current, now = Date.now();
      const moved = v && Math.abs(v.currentTime - lastMove.current.t) > 0.05;
      if (!v || !s || s.mode === 'direct' || !started.current || !wantPlay.current || moved || swapping.current || recovering.current) {
        lastMove.current = { t: v?.currentTime ?? -1, at: now };
        return;
      }
      if (now - lastMove.current.at > 12000 && duration && abs() < duration - 5) restartStuck();
    }, 1000);
    return () => clearInterval(t);
  }, [duration]);

  // ---------- quality ----------

  function setQuality(q) {
    setPanel(false);
    autoCap.current = null;
    local.set('quality', q);
    setQualityState(q);
  }
  // Reload at the same spot when the viewer changes quality (after the first load).
  const firstQuality = useRef(true);
  useEffect(() => {
    if (firstQuality.current) { firstQuality.current = false; return; }
    if (session.current) load(abs(), session.current.audioIndex ?? null, session.current.burn ?? null);
  }, [quality]);

  /** Auto quality, like YouTube: if the video keeps stopping to load, continue one step lower. */
  /** The next lighter size for this stream, or null (none left, or the viewer wants the untouched original). */
  function lighterStep(s = session.current) {
    if (!s?.source?.height || s.mode === 'direct') return null;
    if (quality !== 'auto' && s.sending?.original) return null;
    const now = s.sending?.height || s.target?.height || s.source.height;
    return HEIGHTS.find(h => h < now * 0.95) || null;
  }
  function stepDown() {
    const s = session.current;
    const next = lighterStep(s);
    if (!next || swapping.current) return false; // a switch already under way: don't stack another
    clearTimeout(stalls.current.timer);
    autoCap.current = next;
    forgetNetwork();
    stalls.current.list = [];
    toast(`Switching to ${next}p so the video stops pausing`, 3500);
    load(abs(), s.audioIndex ?? null, s.burn ?? null);
    return true;
  }
  function onWaiting() {
    setLoading(true);
    const st = stalls.current, v = video.current;
    if (!st.settled || v?.seeking) return; // starting up or jumping around: not the network's fault
    st.since = Date.now();
    clearTimeout(st.timer);
    st.timer = setTimeout(stepDown, 6000); // stuck for 6 s
  }
  function onPlayingNow() {
    setLoading(false);
    const st = stalls.current;
    clearTimeout(st.timer);
    if (st.since) {
      const took = Date.now() - st.since;
      st.since = null;
      if (took > 1500) {
        st.list = [...st.list.filter(t => Date.now() - t < 90000), Date.now()];
        if (st.list.length >= 2) stepDown(); // stopped twice in a minute and a half
      }
    }
    setTimeout(() => { st.settled = true; }, 3000);
  }

  async function seek(to) {
    to = Math.max(0, Math.min(duration - 1, to));
    const s = session.current, v = video.current;
    if (!s || !v) return;
    setTime(to);
    if (s.mode === 'direct') { v.currentTime = to; return; }
    const rel = to - s.offset;
    const r = await api.ping(s.sessionId).catch(() => ({ alive: false }));
    if (r.alive) setReady({ from: s.offset + r.from, to: s.offset + r.to, done: r.done });
    if (r.alive && rel >= r.from && rel <= r.to - 1) v.currentTime = rel;
    else await load(to, s.audioIndex, s.burn);
  }

  function saveProgress() {
    if (!info || !session.current) return;
    const position = abs();
    if (position < 1) return;
    lastSaved.current = Date.now();
    // performance.memory exists in Chrome-based browsers (the projector's): its memory use, for the Terminal.
    api.progress({ fileId, position, duration: info.duration, sessionId: session.current.sessionId, memory: performance.memory?.usedJSHeapSize });
  }

  // ---------- start up & clean up ----------

  useEffect(() => {
    let alive = true;
    (async () => {
      if (local.get('quality', 'auto') === 'auto') measureNetwork(); // runs while the episode info loads
      const [m, status] = await Promise.all([api.media(fileId), state.status || api.status()]);
      if (!alive) return;
      setInfo(m);
      if (m.offline) throw new Error('The drive with this file isn’t connected.');
      const choice = chooseTracks(m, status.settings);
      setAudioIndex(choice.audioIndex);
      const burn = choice.sub && !choice.sub.text ? choice.sub.id : null;
      if (choice.sub) { setSubId(choice.sub.id); if (choice.sub.text) loadCues(choice.sub); }
      await load(start, choice.audioIndex, burn);
    })().catch(err => { setError(err.message); setLoading(false); });

    return () => {
      alive = false;
      saveProgress();
      hls.current?.destroy();
      if (session.current?.sessionId) api.stop(session.current.sessionId);
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    };
  }, []);

  // Keep the server session alive, learn how much is ready, save progress.
  useEffect(() => {
    const t = setInterval(async () => {
      const s = session.current;
      if (s?.sessionId) {
        // Tell the Mac whether the video is playing: it only stops preparing far ahead while you're paused.
        const r = await api.ping(s.sessionId, { playing: !!video.current && !video.current.paused }).catch(() => null);
        if (r?.alive && session.current === s) setReady({ from: s.offset + r.from, to: s.offset + r.to, done: r.done });
      }
      if (playing && Date.now() - lastSaved.current > 10000) saveProgress();
    }, 5000);
    return () => clearInterval(t);
  }, [playing, info]);

  // Subtitles are drawn every frame while playing.
  useEffect(() => {
    let raf;
    let last = '';
    const tick = () => {
      const h = cues.current.length ? cueAt(cues.current, abs()) : '';
      if (h !== last) { last = h; setCueHtml(h); }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---------- tracks ----------

  async function loadCues(sub) {
    cues.current = [];
    setCueHtml('');
    try {
      const res = await fetch(`/api/subs/${fileId}/${sub.id}.vtt`);
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'Couldn’t load subtitles');
      cues.current = parseVtt(await res.text());
    } catch (err) { toast(err.message); }
  }

  // "Louder dialogue": the Mac reworks the sound (dialogue up, loudness evened out). Remembered on this device.
  const [boost, setBoost] = useState(() => local.get('soundBoost', false));
  function toggleBoost() {
    const on = !boost;
    local.set('soundBoost', on);
    setBoost(on);
    toast(on ? 'Louder dialogue on' : 'Louder dialogue off', 2000);
    if (session.current) load(abs(), session.current.audioIndex ?? null, session.current.burn ?? null);
  }

  function chooseAudio(a) {
    setPanel(false);
    if (a.index === audioIndex) return;
    setAudioIndex(a.index);
    api.prefs(info.itemId, { audioLang: a.lang || '' });
    load(abs(), a.index, session.current?.burn ?? null);
  }

  function chooseSub(s) {
    setPanel(false);
    const id = s?.id || null;
    if (id === subId) return;
    setSubId(id);
    if (s?.lang || !s) api.prefs(info.itemId, { subtitleLang: s ? s.lang : '' });
    const burnNow = session.current?.burn ?? null;
    if (!s) {
      cues.current = []; setCueHtml('');
      if (burnNow) load(abs(), audioIndex, null);
    } else if (s.text) {
      if (s.id.startsWith('e')) toast('Loading subtitles…', 1500);
      loadCues(s);
      if (burnNow) load(abs(), audioIndex, null);
    } else {
      // Picture subtitles (Blu-ray/DVD) are drawn into the video by the server.
      cues.current = []; setCueHtml('');
      toast('Picture subtitles: the server redraws the video, this may take a moment.', 3500);
      load(abs(), audioIndex, s.id);
    }
  }

  // ---------- controls ----------

  const hideTimer = useRef();
  function poke() {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!video.current?.paused) setControls(false);
    }, 3200);
  }
  useEffect(() => { if (!playing || panel || dragging) { clearTimeout(hideTimer.current); setControls(true); } else poke(); }, [playing, panel, dragging]);

  const togglePlay = () => { const v = video.current; if (!v) return; if (v.paused) v.play().catch(() => {}); else { wantPlay.current = false; v.pause(); } };
  const toggleFullscreen = () => {
    const el = wrap.current;
    if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
    else (el.requestFullscreen || el.webkitRequestFullscreen)?.call(el);
  };
  const canFullscreen = document.fullscreenEnabled || document.webkitFullscreenEnabled;
  const canPip = document.pictureInPictureEnabled || probe.webkitSupportsPresentationMode;
  const pip = () => {
    const v = video.current;
    if (document.pictureInPictureElement) document.exitPictureInPicture();
    else if (v.requestPictureInPicture) v.requestPictureInPicture().catch(() => {});
    else v.webkitSetPresentationMode?.('picture-in-picture');
  };

  useEffect(() => {
    const onFs = () => setFullscreen(!!(document.fullscreenElement || document.webkitFullscreenElement));
    const onKey = e => {
      if (e.target.tagName === 'INPUT') return;
      poke();
      // With a remote (projector): once the controls show, the arrows move between them and OK presses
      // the focused one. Otherwise ←/→ skip 10 s, OK pauses, ↑/↓ bring up the controls.
      const onControl = TV && wrap.current?.contains(document.activeElement) && document.activeElement !== wrap.current;
      const dir = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }[e.key];
      if (TV && dir && onControl) { e.preventDefault(); moveFocus(dir, wrap.current); return; }
      if (TV && (dir === 'up' || dir === 'down')) { e.preventDefault(); focusEl(wrap.current.querySelector('.ctrl-big.main')); return; }
      if (TV && e.key === 'Enter' && !onControl) { e.preventDefault(); togglePlay(); return; }
      if (e.key === ' ' || e.key === 'k' || e.key === 'MediaPlayPause') { e.preventDefault(); togglePlay(); }
      else if (e.key === 'MediaPlay') video.current.play().catch(() => {});
      else if (e.key === 'MediaPause') { wantPlay.current = false; video.current.pause(); }
      else if (e.key === 'ArrowLeft' || e.key === 'MediaRewind') { e.preventDefault(); seek(abs() - 10); }
      else if (e.key === 'ArrowRight' || e.key === 'MediaFastForward') { e.preventDefault(); seek(abs() + 10); }
      else if (e.key === 'MediaTrackNext' && info?.next) playFile(info.next.fileId, 0);
      else if (e.key === 'f') toggleFullscreen();
      else if (e.key === 'm') { video.current.muted = !video.current.muted; setMuted(video.current.muted); }
      else if (e.key === 'Escape' && !document.fullscreenElement) { if (panel) setPanel(false); else closePlayer(); }
    };
    document.addEventListener('fullscreenchange', onFs);
    document.addEventListener('webkitfullscreenchange', onFs);
    addEventListener('keydown', onKey);
    const v = video.current;
    const onAirplay = e => setAirplay(e.availability === 'available');
    v.addEventListener('webkitplaybacktargetavailabilitychanged', onAirplay);
    return () => {
      document.removeEventListener('fullscreenchange', onFs);
      document.removeEventListener('webkitfullscreenchange', onFs);
      removeEventListener('keydown', onKey);
      v.removeEventListener('webkitplaybacktargetavailabilitychanged', onAirplay);
    };
  }, [panel, info]);

  // Projector remote: the page behind keeps no focus (OK would press it), and Back closes the
  // Audio & Subtitles panel, then the player.
  useEffect(() => { if (TV && !wrap.current.contains(document.activeElement)) document.activeElement?.blur?.(); }, []);
  const panelOpen = useRef(false);
  panelOpen.current = panel;
  useEffect(() => onBack(() => {
    if (panelOpen.current) { setPanel(false); return true; }
    closePlayer();
    return true;
  }, 1), []);
  const hadPanel = useRef(false);
  useEffect(() => {
    if (!TV) return;
    const w = wrap.current, a = document.activeElement;
    if (panel) setTimeout(() => focusEl(w.querySelector('.track-panel .track-opt.on') || w.querySelector('.track-panel button')), 30);
    // Panel closed with the focus in it: back to the button that opens it.
    else if (hadPanel.current && (!a || a === document.body || w.contains(a))) focusEl(w.querySelector('[title="Audio, Subtitles & Quality"]'));
    hadPanel.current = panel;
  }, [panel]);
  useEffect(() => {
    // Controls faded out: drop the focus, so the arrows skip through the video again.
    if (TV && !controls && wrap.current?.contains(document.activeElement)) document.activeElement.blur();
  }, [controls]);
  useEffect(() => {
    if (!TV) return;
    const w = wrap.current;
    const t = setTimeout(() => focusEl(w.querySelector('.next-up .btn-play') || w.querySelector('.player-error .btn-play')), 30);
    return () => clearTimeout(t);
  }, [countdown !== null, !!error]);

  // Lock screen / Control Center / keyboard media keys.
  useEffect(() => {
    if (!info || !('mediaSession' in navigator)) return;
    const art = info.episode?.still || info.backdrop || info.poster;
    navigator.mediaSession.metadata = new MediaMetadata({
      title: info.episode ? `${epCode(info.episode.season, info.episode.number)} · ${info.episode.title || ''}` : info.title,
      artist: info.episode ? info.title : '',
      artwork: art ? [{ src: art, sizes: '512x512' }] : [],
    });
    const ms = navigator.mediaSession;
    ms.setActionHandler('play', () => video.current.play());
    ms.setActionHandler('pause', () => { wantPlay.current = false; video.current.pause(); });
    ms.setActionHandler('seekbackward', () => seek(abs() - 10));
    ms.setActionHandler('seekforward', () => seek(abs() + 10));
    try { ms.setActionHandler('seekto', d => seek(d.seekTime)); } catch { /* not supported */ }
    if (info.next) ms.setActionHandler('nexttrack', () => playFile(info.next.fileId, 0));
    return () => { for (const a of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'nexttrack']) try { ms.setActionHandler(a, null); } catch { /* ignore */ } };
  }, [info]);

  // "Next episode in 8…"
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) { playFile(info.next.fileId, 0); return; }
    const t = setTimeout(() => setCountdown(c => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [countdown]);

  const onEnded = () => {
    // A stream that "ends" well before the end of the film has stalled: carry on from there.
    if (session.current && session.current.mode !== 'direct' && duration && abs() < duration - 10) { restartStuck(); return; }
    setPlaying(false);
    if (info) api.progress({ fileId, position: info.duration, duration: info.duration });
    if (info?.next) setCountdown(8);
  };

  // ---------- view ----------

  const subSize = { s: 'clamp(14px,2.4vw,30px)', m: 'clamp(18px,3.2vw,40px)', l: 'clamp(22px,4.4vw,54px)' }[local.get('subSize', 'm')];
  const nearEnd = info?.next && duration && time > duration - Math.min(120, duration * 0.08);
  const title = info?.episode
    ? html`<b>${info.title}</b> <span>${epCode(info.episode.season, info.episode.number)} “${info.episode.title || ''}”</span>`
    : html`<b>${info?.title || ''}</b>`;

  const onSurface = e => {
    if (e.target !== e.currentTarget && !e.target.classList.contains('controls')) return;
    if (panel) { setPanel(false); return; }
    if (e.pointerType === 'mouse') { togglePlay(); poke(); }
    else if (controls && playing) { clearTimeout(hideTimer.current); setControls(false); }
    else poke();
  };

  return html`
    <div ref=${wrap} class=${'player' + (controls ? ' show-controls' : ' hide-cursor')} onPointerMove=${e => e.pointerType === 'mouse' && poke()}
      onPointerUp=${e => { if (!controls) { if (e.pointerType === 'mouse') togglePlay(); poke(); } }}>
      <video ref=${video} playsinline webkit-playsinline x-webkit-airplay="allow" preload="auto"
        onPlay=${onPlayEvent} onPause=${onPauseEvent}
        onWaiting=${onWaiting} onPlaying=${onPlayingNow} onCanPlay=${() => setLoading(false)}
        onTimeUpdate=${onTime} onEnded=${onEnded}
        onError=${onVideoError}></video>

      <div class=${'subs' + (local.get('subBox', false) ? ' boxed' : '')} style=${`--sub-size:${subSize}`} aria-live="polite">
        ${cueHtml && html`<span dangerouslySetInnerHTML=${{ __html: cueHtml }}></span>`}
      </div>

      ${loading && !error && html`<div class="player-loading"><${Spinner} /></div>`}

      <div class="controls" onPointerUp=${onSurface}>
        <div class="ctrl-top">
          <button class="ctrl-btn" onClick=${closePlayer} aria-label="Back"><${Icon} name="back" size=${28} stroke=${2.4} /></button>
          <div class="ctrl-title">${title}</div>
        </div>
        <div class="ctrl-center" onPointerUp=${onSurface}>
          <button class="ctrl-big" onClick=${() => { seek(abs() - 10); poke(); }} aria-label="Back 10 seconds"><${Icon} name="rewind" size=${40} stroke=${1.8} /></button>
          <button class="ctrl-big main" onClick=${() => { togglePlay(); poke(); }} aria-label=${playing ? 'Pause' : 'Play'}><${Icon} name=${playing ? 'pause' : 'play'} size=${56} /></button>
          <button class="ctrl-big" onClick=${() => { seek(abs() + 10); poke(); }} aria-label="Forward 10 seconds"><${Icon} name="forward" size=${40} stroke=${1.8} /></button>
        </div>
        <div class="ctrl-bottom">
          <${Scrubber} duration=${duration} time=${time} ready=${ready} onSeek=${seek} onDragging=${setDragging} />
          <div class="ctrl-row">
            <span class="time">${fmtTime(time)} / ${fmtTime(duration)}</span>
            <span class="spacer"></span>
            ${info?.next && html`<button class="ctrl-btn" onClick=${() => playFile(info.next.fileId, 0)} title="Next episode"><${Icon} name="next" size=${22} /><span class="wide-only-player">Next Episode</span></button>`}
            ${info && html`<button class="ctrl-btn" onClick=${() => setPanel(p => !p)} title="Audio, Subtitles & Quality"><${Icon} name="subtitles" size=${26} stroke=${1.8} /></button>`}
            <button class="ctrl-btn" onClick=${() => { video.current.muted = !video.current.muted; setMuted(video.current.muted); }} aria-label="Mute"><${Icon} name=${muted ? 'mute' : 'volume'} size=${24} stroke=${1.8} /></button>
            ${airplay && !TV && html`<button class="ctrl-btn" onClick=${() => video.current.webkitShowPlaybackTargetPicker()} aria-label="AirPlay"><${Icon} name="airplay" size=${24} stroke=${1.8} /></button>`}
            ${canPip && !TV && html`<button class="ctrl-btn" onClick=${pip} aria-label="Picture in Picture"><${Icon} name="pip" size=${24} stroke=${1.8} /></button>`}
            ${canFullscreen && !TV && html`<button class="ctrl-btn" onClick=${toggleFullscreen} aria-label="Full screen"><${Icon} name=${fullscreen ? 'exitFullscreen' : 'fullscreen'} size=${24} /></button>`}
          </div>
        </div>
      </div>

      ${nearEnd && countdown === null && !controls && html`
        <div class="next-card"><button class="btn btn-play" onClick=${() => playFile(info.next.fileId, 0)}><${Icon} name="next" size=${20} /> Next Episode</button></div>`}

      ${panel && info && html`<${TrackPanel} info=${info} audioIndex=${audioIndex} subId=${subId} onAudio=${chooseAudio} onSub=${chooseSub}
        stream=${stream} quality=${quality} onQuality=${setQuality} boost=${boost} onBoost=${toggleBoost} />`}

      ${countdown !== null && info?.next && html`
        <div class="next-up">
          <div>
            <div class="muted">Next episode in ${countdown}</div>
            <div class="wide-thumb">${info.next.still ? html`<img src=${info.next.still} alt="" />` : null}</div>
            <h3 style="margin-bottom:16px">${epCode(info.next.season, info.next.number)} · ${info.next.title || ''}</h3>
            <div style="display:flex;gap:10px;justify-content:center">
              <button class="btn btn-play" onClick=${() => playFile(info.next.fileId, 0)}><${Icon} name="play" /> Play Now</button>
              <button class="btn btn-gray" onClick=${() => setCountdown(null)}>Cancel</button>
            </div>
          </div>
        </div>`}

      ${error && html`
        <div class="player-error"><div class="empty">
          <h2>Can’t play this</h2><p class="muted">${error}</p>
          <div style="display:flex;gap:10px;justify-content:center">
            <button class="btn btn-play" onClick=${() => load(time, audioIndex, session.current?.burn ?? null)}>Try Again</button>
            <button class="btn btn-gray" onClick=${closePlayer}>Close</button>
          </div>
        </div></div>`}
    </div>`;
}

const mbps = b => `${b >= 10e6 ? Math.round(b / 1e6) : (b / 1e6).toFixed(1)} Mbps`;

function QualityRow({ stream, quality, onQuality }) {
  const src = stream?.source;
  if (!src?.height) return null;
  const out = stream.sending;
  const now = out ? (out.original ? 'original' : `${out.height}p`) : stream.target ? `${stream.target.height}p` : `${src.height}p`;
  const WHY = {
    network: 'made lighter to fit your Wi-Fi',
    screen: 'sized for this screen',
    compatible: 'compatible version, because this device refused the file as it is',
    subtitles: 'converted to draw the picture subtitles in',
    format: 'converted, because this device can’t play the file’s format',
  };
  const status = !out ? '' : out.original
    ? `Now: the file’s own picture (${src.height}p), untouched${out.audio === 'aac' ? '; sound converted for this device' : out.audio === 'boosted' ? '; dialogue made louder' : ''}`
    : `Now: ${out.height}p, ${WHY[out.why] || 'converted'}${out.bitrate ? ` · ${mbps(out.bitrate)}` : ''}`;
  const options = [
    { q: 'auto', label: 'Auto', sub: quality === 'auto' ? `now ${now}` : 'fits your Wi-Fi' },
    { q: 'original', label: 'Original', sub: `${src.height}p · ${mbps(src.bitrate)}` },
    ...HEIGHTS.filter(h => h < src.height * 0.95).map(h => ({ q: h, label: `${h}p`, sub: '' })),
  ];
  return html`
    <div class="quality-row">
      <h4>Quality</h4>
      <div class="quality-opts">
        ${options.map(o => html`<button class=${'chip' + (o.q === quality ? ' on' : '')} onClick=${() => onQuality(o.q)}>${o.label}${o.sub && html`<small>${o.sub}</small>`}</button>`)}
      </div>
      ${status && html`<small class="muted">${status}</small>`}
      ${stream.network && html`<small class="muted">Connection ≈ ${mbps(stream.network)}</small>`}
    </div>`;
}

function TrackPanel({ info, audioIndex, subId, onAudio, onSub, stream, quality, onQuality, boost, onBoost }) {
  return html`
    <div class="track-panel" onPointerUp=${e => e.stopPropagation()}>
      <div class="track-col">
        <h4>Audio</h4>
        <div class="track-list">
          ${info.audio.length === 0 && html`<div class="track-opt">None</div>`}
          ${info.audio.map(a => { const l = audioLabel(a); return html`
            <button class=${'track-opt' + (a.index === audioIndex ? ' on' : '')} onClick=${() => onAudio(a)}>${l.main}${l.sub && html`<small>${l.sub}</small>`}</button>`; })}
          ${info.audio.length > 0 && html`
            <button class=${'track-opt boost' + (boost ? ' on' : '')} onClick=${onBoost} aria-pressed=${boost}>
              Louder dialogue<small>${boost ? 'On: dialogue up, loudness evened out' : 'For films that sound too quiet'}</small></button>`}
        </div>
      </div>
      <div class="track-col">
        <h4>Subtitles</h4>
        <div class="track-list">
          <button class=${'track-opt' + (!subId ? ' on' : '')} onClick=${() => onSub(null)}>Off</button>
          ${info.subtitles.map(s => { const l = subLabel(s); return html`
            <button class=${'track-opt' + (s.id === subId ? ' on' : '')} onClick=${() => onSub(s)}>${l.main}${l.sub && html`<small>${l.sub}</small>`}</button>`; })}
        </div>
      </div>
      <${QualityRow} stream=${stream} quality=${quality} onQuality=${onQuality} />
    </div>`;
}

function Scrubber({ duration, time, ready, onSeek, onDragging }) {
  const [drag, setDrag] = useState(null);
  const [hover, setHover] = useState(null);
  const pos = e => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * duration;
  };
  const pct = t => (duration ? `${(Math.max(0, Math.min(t, duration)) / duration) * 100}%` : '0%');
  const shown = drag ?? time;
  const tip = drag ?? hover;
  return html`
    <div class=${'scrub' + (drag !== null ? ' dragging' : '')} role="slider" aria-label="Position" aria-valuemin="0" aria-valuemax=${Math.round(duration)} aria-valuenow=${Math.round(time)}
      onPointerDown=${e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(pos(e)); onDragging(true); }}
      onPointerMove=${e => { if (drag !== null) setDrag(pos(e)); else if (e.pointerType === 'mouse') setHover(pos(e)); }}
      onPointerUp=${e => { if (drag !== null) { onSeek(pos(e)); setDrag(null); onDragging(false); } }}
      onPointerCancel=${() => { setDrag(null); onDragging(false); }}
      onPointerLeave=${() => setHover(null)}>
      <div class="scrub-track">
        ${ready && html`<div class="scrub-ready" style=${`left:${pct(ready.from)};width:calc(${pct(ready.to)} - ${pct(ready.from)})`}></div>`}
        <div class="scrub-fill" style=${`width:${pct(shown)}`}></div>
        <div class="scrub-thumb" style=${`left:${pct(shown)}`}></div>
      </div>
      ${tip !== null && html`<div class="scrub-tip" style=${`left:${pct(tip)}`}>${fmtTime(tip)}</div>`}
    </div>`;
}
