# Home Cinema 🍿

A personal Netflix for the shows and movies on my own hard drive (copied from discs I own).
Watch them from the iPhone, iPad or MacBook anywhere in the house, without copying anything to the device.

- **Poster-first look:** a billboard, rows (Continue Watching, Recently Added, Shows, Movies, genres), and show pages with
  episodes by season, each with a thumbnail and a short description.
- **Missing episodes are shown greyed out:** if you have MHA season 1 but not episode 3, all 13 episodes are listed,
  and episode 3 says *Not in library* and can't be played. Episodes not out yet say *Airs …*.
- **Pick the audio and subtitles while watching** (dual audio, embedded subtitles and `.srt` files next to the video).
  Each show remembers what you chose. Defaults (e.g. "Japanese audio with English subtitles") are set in Settings.
- **Streams in small pieces and adapts to your Wi-Fi**, like YouTube: the app checks the connection before playing
  and, if a file is too heavy for it, the Mac sends a lighter version (1080p/720p/480p) on the fly. If the video keeps
  pausing to load, it steps down a level. Pick **Original** or a fixed quality in the player's Audio & Subtitles panel.
- **Self-repairing playback:** if a video hasn't started after a few seconds (Apple's player is stricter than Chrome's),
  the app asks the Mac for a fully standard version and plays that. What the device saw is printed in the Terminal.
- **Resume anywhere:** progress is saved on the server, so you can stop on the iPhone and continue on the Mac.
- **Next Episode** countdown, keyboard shortcuts, AirPlay, Picture in Picture and lock-screen controls.
- **Library Health:** lists files it couldn't recognise, titles it couldn't match (with *Fix Match*), and disc images that
  need converting.

See **[docs/PLAN.md](docs/PLAN.md)** for how it works and what comes next.

## How it works (short version)

```
 External drive ── MacBook running the Home Cinema server (Node.js + ffmpeg) ── Wi-Fi ── iPhone / iPad / Mac (Safari web app)
```

The **server** runs on the computer the drive is plugged into. It scans your folders, gets posters and episode lists
from TMDB or TVmaze (like TV Tracker), and streams the videos. The **app** is a web app served by that same server;
you add it to your Home Screen / Dock, like TV Tracker.

## Setup on the Mac (once)

No Homebrew needed (Homebrew no longer supports macOS 11 Big Sur). Works on macOS 11 and later, Intel or Apple Silicon.

1. Download this repository (green **Code** button → *Download ZIP*, or `git clone`).
2. Double-click **`Set Up Home Cinema.command`**. The first time, macOS may block it: right-click it → *Open* → *Open*.
   - If Node.js is missing, it opens the Node.js 22 download page: install the file ending in **`.pkg`**
     (it works on both Intel and Apple Silicon), then run the setup again.
   - It downloads **ffmpeg + ffprobe 6.1.1** (about 50 MB) into `server/bin/` and checks their fingerprints.
     These are Intel builds that run on Big Sur; on Apple Silicon the setup installs Rosetta for them.
3. Double-click **`Start Home Cinema.command`** (or run `cd server && npm start`).
   - Allow Terminal to access the **removable volume** when macOS asks.
   - It keeps the Mac awake while running (the Mac still has to be on and the drive connected).
4. Open **http://localhost:8484** on the Mac → **Settings → Add Folder** → choose your Shows folder on the drive
   (under *Drives*), then again for Movies.
5. Optional but recommended: paste a free **TMDB key** in Settings (needed for movies, nicer artwork and Spanish
   descriptions). Get it at themoviedb.org → Settings → API.

Already have ffmpeg installed another way (Homebrew on a newer macOS, MacPorts…)? That works too: the server uses
`server/bin/` if it's there, otherwise the system's `ffmpeg`.

## On the iPhone / iPad

Same Wi-Fi → Safari → open the address shown in **Settings → Open on Your Other Devices**
(for example `http://Your-MacBook.local:8484`) → Share → **Add to Home Screen**.

On the Mac itself just bookmark `http://localhost:8484` in Safari (*Add to Dock* needs macOS 14 Sonoma).

## Finding things

- A title's page shows its **director** (a show's **creators**) and **cast**, with photos; tap a name to see
  everything of theirs in your library.
- **Shows** and **Movies** filter by **genre** and **director / creator** (and remember it in the address,
  so Back keeps the filter).
- **Search** looks through titles, people and genres and forgives typos: “intersteler”, “cristofer nolan”,
  “brian cranston” and “sci fi” all find what you meant.
- **Home** adds rows such as Top Rated, Movies You Haven't Seen, Directed by…, From the 1990s and more genres.

## On the projector

Open Home Cinema from the projector's launcher. The app notices it's on the projector and becomes
remote-friendly:

- **Arrows** move a large white focus from poster to poster; each row remembers where you were.
  **OK** opens or plays; **Back** closes what's on top (a menu, the player), then goes back a page,
  and on Home returns to the launcher.
- Videos open in the **projector's own player**, which plays most files as they are (MKV, surround
  sound, Blu-ray subtitles), so the Mac does less work. Settings → *This Projector* switches to the web
  player if a video doesn't play right.
- The server **announces itself on the Wi-Fi** as “Home Cinema (your Mac's name)”, so the projector finds
  it even if the Mac gets a new address (Bonjour; set `HC_NO_BONJOUR=1` to turn it off).

## How to name folders

```
Shows/
  My Hero Academia (2016)/
    Season 1/
      My Hero Academia - S01E01.mkv
      My Hero Academia - S01E01.es.srt       ← Spanish subtitles for that episode
      My Hero Academia - S01E02.mkv
    Specials/
      My Hero Academia - S00E01.mkv
Movies/
  Spirited Away (2001)/
    Spirited Away (2001).mkv
```

Also understood: `1x02`, `S01E01E02` (double episodes), `Episode 3` or `03 - Title` inside a `Season 1`/`Temporada 1`
folder, Spanish `Cap.102`, anime style `[Group] Show - 27 [1080p].mkv` (absolute numbering), loose files like
`The.Bear.S02E04.1080p.mkv`. Season folders can also be `Show S2`, `Show (season 2) [12 cap]`, `2da Temporada`,
`Libro 2 (Tierra)`, or the show folder itself can carry the season (`Star Wars Rebels S1`, `You T1`).
When a folder name finds nothing (a typo, a nickname), the title written in the file names is tried too, and a
show is only accepted if your season/episode numbers exist in it (so the 2005 cartoon isn't confused with a remake).
Movies: one folder per movie; several files with the same title in a folder are versions (the sharpest plays
first). A subtitle file in a folder with a single video belongs to it whatever its name, and subtitles with no
language in the name get their language guessed from the text. If a title is matched wrongly, use **Fix Match**, or put the id in the folder name:
`Dark {tmdb-70523}`, `Breaking Bad [tvdbid-81189]`.

Ignored automatically: `Extras/`, `Featurettes/`, `Behind the Scenes/`, samples and macOS `._` files.
Disc images (`.iso`) and `VIDEO_TS`/`BDMV` folders are listed in Library Health: convert them with MakeMKV.

## Development

No build step and no npm dependencies: Node 20+ and ffmpeg. The web app is plain ES modules with Preact + htm
(vendored, same as TV Tracker) and hls.js for browsers without built-in HLS.

```sh
cd server
npm test                         # filename parser tests
HC_DATA_DIR=/tmp/hc npm start    # run with a separate data folder
npm run build:legacy             # after changing web/js: the copy for older built-in browsers
```

The app runs as written in Chrome 80+ and Safari 13.1+. Older built-in browsers (some projectors and TVs)
load `web/legacy/`, the same app translated to older JavaScript by esbuild (Chrome 63+), plus
`web/css/legacy.css`. If the app doesn't start on a device, the page and the Terminal say why.

```
server/index.js            HTTP server, API routes, static files
server/lib/parse.js        folder & file name → show/season/episode or movie   (tested)
server/lib/library.js      scanning, matching, Continue Watching, show/movie views, progress
server/lib/probe.js        ffprobe: duration, codecs, audio & subtitle tracks
server/meta/               TMDB and TVmaze clients + on-disk cache
server/stream/             direct play / HLS remux / convert, subtitles → WebVTT
web/js/views/              Home, Shows/Movies, Search, Show, Movie, Settings
web/js/player/             the player and the subtitle renderer
```

Data (settings, library, watch progress, metadata cache) lives in `server/data/` as JSON.
