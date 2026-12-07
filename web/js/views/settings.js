// Settings: library folders, metadata (TMDB key, language), playback defaults, scanning and library health.
import { html, useState, useEffect } from '../vendor/preact-htm.js';
import { api } from '../api.js';
import { useStore, refreshStatus, refreshLibrary, local } from '../store.js';
import { Icon, Sheet, openSheet, toast, Spinner, langName } from '../ui.js';
import { openFixMatch } from './common.js';
import { TV, tvInfo, nativePlayerAvailable } from '../tv.js';

const LANGS = ['en', 'es', 'es-419', 'ja', 'fr', 'de', 'it', 'pt', 'pt-BR', 'ko', 'zh', 'ru', 'ca'];
const META_LANGS = ['en-US', 'es-ES', 'es-MX', 'ja-JP', 'fr-FR', 'de-DE', 'it-IT', 'pt-BR', 'pt-PT', 'ko-KR', 'ca-ES'];

export function SettingsView() {
  const { status } = useStore();
  const [problems, setProblems] = useState(null);
  const loadProblems = () => api.problems().then(setProblems).catch(() => {});
  useEffect(() => { refreshStatus(); loadProblems(); }, []);
  useEffect(() => { if (status && !status.scan.running) loadProblems(); }, [status?.scan?.running]);

  if (!status) return html`<div class="center"><${Spinner} /></div>`;
  const s = status.settings;

  const save = async patch => {
    try { await api.saveSettings(patch); await refreshStatus(); toast('Saved'); } catch (err) { toast(err.message); }
  };

  return html`
    <div class="page-pad">
      <h1 class="page-title">Settings</h1>
      <div class="settings">
        ${TV && html`<${ProjectorCard} />`}
        <${Libraries} status=${status} />
        <${ScanCard} status=${status} />
        <${MetadataCard} s=${s} save=${save} />
        <${PlaybackCard} s=${s} save=${save} />
        <${HealthCard} problems=${problems} reload=${loadProblems} />
        <section class="card">
          <h2>Open on Your Other Devices</h2>
          <p class="muted small">On your iPhone or iPad (same Wi-Fi), open one of these in Safari, then Share → <b>Add to Home Screen</b>. On a Mac, bookmark it in Safari (or File → <b>Add to Dock</b> on macOS Sonoma and later).</p>
          <div class="list">${status.addresses.map(a => html`<div class="list-row"><code>${a}</code></div>`)}</div>
          <p class="muted small">Home Cinema ${status.version}</p>
        </section>
      </div>
    </div>`;
}

function Libraries({ status }) {
  const remove = async lib => {
    if (!confirm(`Remove “${lib.name}” from Home Cinema? Your files aren’t touched.`)) return;
    await api.removeLibrary(lib.id);
    await refreshStatus(); refreshLibrary();
  };
  return html`
    <section class="card">
      <h2>Library Folders</h2>
      <p class="muted small">One folder for shows (a folder per show, with season folders inside) and one for movies. They can be on your external drive.</p>
      ${status.libraries.length > 0 && html`<div class="list">
        ${status.libraries.map(l => html`
          <div class="list-row">
            <span class=${'status-dot' + (l.online ? '' : ' off')} title=${l.online ? 'Connected' : 'Not found'}></span>
            <div class="grow"><b>${l.name}</b> <span class="muted small">· ${l.type === 'shows' ? 'TV Shows' : 'Movies'} · ${l.online ? `${l.files} videos` : 'drive not connected'}</span><div class="path">${l.path}</div></div>
            <button class="icon-btn" onClick=${() => remove(l)} aria-label="Remove"><${Icon} name="trash" size=${18} /></button>
          </div>`)}
      </div>`}
      <div><button class="btn btn-line" onClick=${() => openSheet(close => html`<${AddLibrary} close=${close} />`)}><${Icon} name="plus" size=${18} /> Add Folder</button></div>
    </section>`;
}

function AddLibrary({ close }) {
  const [type, setType] = useState('shows');
  const [name, setName] = useState('');
  const [listing, setListing] = useState(null);
  const [busy, setBusy] = useState(false);
  const open = p => api.fs(p).then(setListing).catch(e => toast(e.message));
  useEffect(() => { open(); }, []);

  const add = async () => {
    setBusy(true);
    try {
      await api.addLibrary({ type, name: name || (type === 'shows' ? 'TV Shows' : 'Movies'), path: listing.path });
      await refreshStatus();
      toast('Added. Scanning your files…');
      close();
    } catch (err) { toast(err.message); setBusy(false); }
  };

  const here = listing?.path || '';
  const hereName = here.split('/').pop() || '/';
  return html`
    <${Sheet} title="Add Folder" onClose=${close}>
      <div class="picker-bar">
        <div class="seg">
          <button class=${type === 'shows' ? 'on' : ''} onClick=${() => setType('shows')}>TV Shows</button>
          <button class=${type === 'movies' ? 'on' : ''} onClick=${() => setType('movies')}>Movies</button>
        </div>
        <input class="input" value=${name} placeholder=${`Name (${type === 'shows' ? 'TV Shows' : 'Movies'})`} onInput=${e => setName(e.target.value)} aria-label="Name" />
        <div class="picker-path">Open the folder that contains your ${type === 'shows' ? 'show folders' : 'movies'}, then choose it:<br /><code>${here || '…'}</code></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn btn-accent btn-small" disabled=${busy || !listing} onClick=${add}><${Icon} name="check" size=${16} /> Choose “${hereName}”</button>
          ${listing?.parent && html`<button class="btn btn-line btn-small" onClick=${() => open(listing.parent)}><${Icon} name="up" size=${16} /> Up</button>`}
          ${listing?.shortcuts.map(p => html`<button class="btn btn-line btn-small" onClick=${() => open(p)}><${Icon} name=${p === '/Volumes' ? 'drive' : 'folder'} size=${16} /> ${p === '/Volumes' ? 'Drives' : 'Home'}</button>`)}
        </div>
      </div>
      ${listing ? html`
        <div>
          ${listing.entries.length === 0 && html`<p class="muted small">No folders inside.</p>`}
          ${listing.entries.map(e => html`<button class="folder-row" onClick=${() => open(e.path)}><${Icon} name="folder" size=${20} /> ${e.name}</button>`)}
        </div>` : html`<${Spinner} />`}
    <//>`;
}

function ScanCard({ status }) {
  const { scan, lastScan } = status;
  const start = async refresh => { await api.scan(refresh); setTimeout(refreshStatus, 300); };
  return html`
    <section class="card">
      <h2>Scanning</h2>
      ${scan.running ? html`
        <div class="muted">${scan.phase}${scan.total ? ` · ${scan.done} of ${scan.total}` : ''}</div>
        <div class="progress-bar"><i style=${`width:${scan.total ? (scan.done / scan.total) * 100 : 5}%`}></i></div>`
      : html`<div class="muted small">${lastScan ? `Last scan ${new Date(lastScan).toLocaleString()}.` : 'Not scanned yet.'} New files are picked up every ${status.settings.rescanMinutes || '–'} minutes.${scan.error ? ` Last error: ${scan.error}` : ''}</div>`}
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn btn-line" disabled=${scan.running} onClick=${() => start(false)}><${Icon} name="refresh" size=${18} /> Scan Now</button>
        <button class="btn btn-line" disabled=${scan.running} onClick=${() => start(true)}>Refresh All Info & Artwork</button>
      </div>
    </section>`;
}

function MetadataCard({ s, save }) {
  const [key, setKey] = useState('');
  return html`
    <section class="card">
      <h2>Posters & Descriptions</h2>
      <p class="muted small">
        Without a key, shows use <b>TVmaze</b> (English, same as TV Tracker) and movies get no artwork.
        A free <b>TMDB</b> key adds movies, better episode pictures, title logos and descriptions in your language.
        Get one at <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noopener" style="text-decoration:underline">themoviedb.org → Settings → API</a> (the “API Key” or the “API Read Access Token” both work).
      </p>
      <div class="field">TMDB key ${s.hasTmdbKey ? html`<span style="color:var(--ok)">· saved (${s.tmdbKeyHint})</span>` : ''}
        <div style="display:flex;gap:8px">
          <input class="input" type="password" autocomplete="off" placeholder=${s.hasTmdbKey ? 'Paste a new key to replace it' : 'Paste your key'} value=${key} onInput=${e => setKey(e.target.value)} />
          <button class="btn btn-line" disabled=${!key.trim()} onClick=${() => { save({ tmdbKey: key.trim() }); setKey(''); }}>Save</button>
        </div>
        ${s.hasTmdbKey && html`<button class="btn btn-line btn-small" style="justify-self:start" onClick=${() => save({ tmdbKey: '' })}>Remove key</button>`}
      </div>
      <label class="field">Language for titles and descriptions (TMDB)
        <select class="select" value=${s.language} onChange=${e => save({ language: e.target.value })}>
          ${META_LANGS.map(l => html`<option value=${l}>${langName(l)}</option>`)}
        </select>
      </label>
    </section>`;
}

function PlaybackCard({ s, save }) {
  const [subSize, setSubSize] = useState(local.get('subSize', 'm'));
  const [subBox, setSubBox] = useState(local.get('subBox', false));
  return html`
    <section class="card">
      <h2>Audio & Subtitles</h2>
      <p class="muted small">Defaults for every title. When you change the audio or subtitles while watching, that show remembers your choice.</p>
      <div class="two">
        <label class="field">Preferred audio
          <select class="select" value=${s.audioLanguage} onChange=${e => save({ audioLanguage: e.target.value })}>
            <option value="">The file’s default track</option>
            ${LANGS.map(l => html`<option value=${l}>${langName(l)}</option>`)}
          </select>
        </label>
        <label class="field">Subtitle language
          <select class="select" value=${s.subtitleLanguage} onChange=${e => save({ subtitleLanguage: e.target.value })}>
            <option value="">None</option>
            ${LANGS.map(l => html`<option value=${l}>${langName(l)}</option>`)}
          </select>
        </label>
      </div>
      <label class="field">Show subtitles
        <select class="select" value=${s.subtitleMode} onChange=${e => save({ subtitleMode: e.target.value })}>
          <option value="off">Never (turn them on in the player)</option>
          <option value="foreign">When the audio is in another language</option>
          <option value="always">Always</option>
        </select>
      </label>
      <div class="field">Subtitle size on this device
        <div class="seg">${[['s', 'Small'], ['m', 'Medium'], ['l', 'Large']].map(([k, label]) => html`<button class=${subSize === k ? 'on' : ''} onClick=${() => { setSubSize(k); local.set('subSize', k); }}>${label}</button>`)}</div>
      </div>
      <label style="display:flex;gap:10px;align-items:center;font-size:15px"><input type="checkbox" checked=${subBox} onChange=${e => { setSubBox(e.target.checked); local.set('subBox', e.target.checked); }} /> Dark box behind subtitles</label>
    </section>`;
}

function HealthCard({ problems, reload }) {
  if (!problems) return null;
  const { unmatched, problems: list, bitmapOnly, unreadable } = problems;
  const nothing = !unmatched.length && !list.length && !unreadable.length;
  return html`
    <section class="card">
      <h2>Library Health</h2>
      ${nothing && html`<p class="muted">Everything looks good ✓</p>`}
      ${unmatched.length > 0 && html`
        <div><b>Not matched (${unmatched.length})</b><p class="muted small">No poster or episode list. Pick the right title:</p></div>
        <div class="list">${unmatched.map(u => html`
          <div class="list-row"><div class="grow"><b>${u.title}</b> ${u.year ? html`<span class="muted">(${u.year})</span>` : ''} <span class="muted small">· ${u.type}${u.skipped ? ' · not matched on purpose' : ''}</span><div class="path">${u.folder}${u.error ? ` — ${u.error}` : ''}</div></div>
          <button class="btn btn-line btn-small" onClick=${() => openFixMatch(u, reload)}>Fix Match</button></div>`)}</div>`}
      ${list.length > 0 && html`
        <div><b>Files that need attention (${list.length})</b></div>
        <div class="list">${list.map(p => html`
          <div class="list-row"><${Icon} name="warning" size=${18} /><div class="grow"><div class="path" style="color:#ddd">${p.rel}</div><div class="muted small">${p.message}</div></div></div>`)}</div>
        <p class="muted small">Episodes are recognised by names like <code>Show Name S01E03.mkv</code> or <code>1x03</code>, inside <code>Show Name/Season 1/</code>.</p>`}
      ${unreadable.length > 0 && html`<div class="list">${unreadable.map(u => html`<div class="list-row"><div class="grow"><div class="path" style="color:#ddd">${u.rel}</div><div class="muted small">Couldn’t read: ${u.error}</div></div></div>`)}</div>`}
      ${bitmapOnly > 0 && html`<p class="muted small">${bitmapOnly} video${bitmapOnly === 1 ? ' has' : 's have'} only picture-based subtitles (Blu-ray/DVD). They work, but the server has to redraw the video to show them.</p>`}
    </section>`;
}

/** Only on the projector: which player opens videos. Saved on the projector only. */
function ProjectorCard() {
  const [player, setPlayer] = useState(local.get('tvPlayer', 'native'));
  const choose = v => { local.set('tvPlayer', v); setPlayer(v); toast(v === 'native' ? 'Videos open in the projector’s player' : 'Videos open in the web player'); };
  const d = tvInfo?.device;
  return html`
    <section class="card">
      <h2>This Projector</h2>
      ${nativePlayerAvailable() ? html`
        <div class="field">Player
          <div class="seg">
            <button class=${player === 'native' ? 'on' : ''} onClick=${() => choose('native')}>Projector’s own</button>
            <button class=${player === 'web' ? 'on' : ''} onClick=${() => choose('web')}>Web player</button>
          </div>
        </div>
        <p class="muted small">The projector’s own player plays most files as they are (MKV, surround sound, Blu-ray subtitles), so the Mac has less to do. Choose the web player if a video doesn’t play right.</p>`
        : html`<p class="muted small">Videos play in the web player.</p>`}
      ${d && html`<p class="muted small">${[d.manufacturer, d.model].filter(Boolean).join(' ')}${d.android ? ` · Android ${d.android}` : ''}${tvInfo.version ? ` · launcher ${tvInfo.version}` : ''}</p>`}
    </section>`;
}
