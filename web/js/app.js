// App shell: navigation bar, tab bar (phones), routing and the player overlay.
import { html, render, useState, useEffect } from './vendor/preact-htm.js';
import { Icon, Overlays } from './ui.js';
import { useStore, refreshLibrary, refreshStatus } from './store.js';
import { HomeView } from './views/home.js';
import { BrowseView } from './views/browse.js';
import { SearchView } from './views/search.js';
import { ShowView } from './views/show.js';
import { MovieView } from './views/movie.js';
import { SettingsView } from './views/settings.js';
import { PersonView } from './views/person.js';
import { Player } from './player/player.js';
import { onPlayer } from './nav.js';

function parseRoute() {
  // #/movies?genre=Drama&director=… : the part after "?" carries filters.
  const [route, query = ''] = (location.hash.replace(/^#/, '') || '/').split('?');
  const [, name = '', id = ''] = route.split('/');
  return { name: name || 'home', id: decodeURIComponent(id), params: Object.fromEntries(new URLSearchParams(query)) };
}

function App() {
  const [route, setRoute] = useState(parseRoute());
  const [player, setPlayer] = useState(null);
  const [solid, setSolid] = useState(false);
  const { status } = useStore();

  useEffect(() => {
    const onHash = () => { setRoute(parseRoute()); window.scrollTo(0, 0); };
    const onScroll = () => setSolid((window.scrollY || document.documentElement.scrollTop) > 40);
    const onFocus = () => { refreshStatus(); refreshLibrary(); };
    addEventListener('hashchange', onHash);
    addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && onFocus());
    const off = onPlayer(setPlayer);
    return () => { removeEventListener('hashchange', onHash); removeEventListener('scroll', onScroll); off(); };
  }, []);

  useEffect(() => {
    // Closing the player refreshes progress bars and "Continue Watching".
    if (!player) refreshLibrary();
  }, [player]);

  const scanning = status?.scan?.running;
  const tabs = [
    { name: 'home', label: 'Home', icon: 'home' },
    { name: 'shows', label: 'Shows', icon: 'tv' },
    { name: 'movies', label: 'Movies', icon: 'film' },
    { name: 'search', label: 'Search', icon: 'search' },
    { name: 'settings', label: 'Settings', icon: 'gear' },
  ];
  const active = n => (route.name === n || (n === 'shows' && route.name === 'show') || (n === 'movies' && route.name === 'movie'));

  let view;
  switch (route.name) {
    case 'shows': view = html`<${BrowseView} key=${location.hash} type="show" params=${route.params} />`; break;
    case 'movies': view = html`<${BrowseView} key=${location.hash} type="movie" params=${route.params} />`; break;
    case 'search': view = html`<${SearchView} params=${route.params} />`; break;
    case 'person': view = html`<${PersonView} key=${route.id} name=${route.id} />`; break;
    case 'show': view = html`<${ShowView} key=${route.id} id=${route.id} />`; break;
    case 'movie': view = html`<${MovieView} key=${route.id} id=${route.id} />`; break;
    case 'settings': view = html`<${SettingsView} />`; break;
    default: view = html`<${HomeView} />`;
  }

  return html`
    <header class=${'topnav' + (solid || !['home', 'show', 'movie'].includes(route.name) ? ' solid' : '')}>
      <a class="brand" href="#/">HOME CINEMA</a>
      <nav class="navlinks">
        ${tabs.slice(0, 3).map(t => html`<a href=${`#/${t.name === 'home' ? '' : t.name}`} class=${active(t.name) ? 'active' : ''}>${t.label}</a>`)}
      </nav>
      <div class="nav-icons">
        ${scanning && html`<a href="#/settings" title=${status.scan.phase}><span class="scan-dot"></span></a>`}
        <a class="icon-btn wide-only" href="#/search" aria-label="Search"><${Icon} name="search" /></a>
        <a class="icon-btn wide-only" href="#/settings" aria-label="Settings"><${Icon} name="gear" /></a>
      </div>
    </header>
    <main>${view}</main>
    <nav class="tabbar">
      ${tabs.map(t => html`<a href=${`#/${t.name === 'home' ? '' : t.name}`} class=${active(t.name) ? 'active' : ''}><${Icon} name=${t.icon} size=${22} />${t.label}</a>`)}
    </nav>
    ${player && html`<${Player} key=${player.key} fileId=${player.fileId} start=${player.start} />`}
    <${Overlays} />`;
}

refreshStatus();
refreshLibrary();
render(html`<${App} />`, document.getElementById('app'));
window.__hcStarted = true; // index.html stops waiting: the app is up
