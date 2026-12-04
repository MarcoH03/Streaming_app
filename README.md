# Home Cinema 🍿

A personal Netflix for the shows and movies on my own hard drive (copied from discs I own).
Watch them from the iPhone, iPad or MacBook anywhere in the house, without copying anything to the device.

- **Poster-first look:** a billboard, rows (Continue Watching, Recently Added, Shows, Movies, genres), and show pages with
  episodes by season, each with a thumbnail and a short description.
- **Missing episodes are shown greyed out:** if you have MHA season 1 but not episode 3, all 13 episodes are listed,
  and episode 3 says *Not in library* and can't be played. Episodes not out yet say *Airs …*.
- **Pick the audio and subtitles while watching** (dual audio, embedded subtitles and `.srt` files next to the video).
  Each show remembers what you chose. Defaults (e.g. "Japanese audio with English subtitles") are set in Settings.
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

1. Install the tools with [Homebrew](https://brew.sh): `brew install node ffmpeg`
2. Download this repository (green **Code** button → *Download ZIP*, or `git clone`).
3. Double-click **`Start Home Cinema.command`**. The first time, macOS may ask: right-click it → *Open*.
   You can also run `cd server && npm start`.
   - macOS will ask whether Terminal/Node may access the **removable volume**: allow it.
   - It keeps the Mac awake while running (the Mac still has to be on and the drive connected).
4. Open **http://localhost:8484** on the Mac → **Settings → Add Folder** → choose your Shows folder on the drive
   (under *Drives*), then again for Movies.
5. Optional but recommended: paste a free **TMDB key** in Settings (needed for movies, nicer artwork and Spanish
   descriptions). Get it at themoviedb.org → Settings → API.

## On the iPhone / iPad

Same Wi-Fi → Safari → open the address shown in **Settings → Open on Your Other Devices**
(for example `http://Your-MacBook.local:8484`) → Share → **Add to Home Screen**.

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
`The.Bear.S02E04.1080p.mkv`. If a title is matched wrongly, use **Fix Match**, or put the id in the folder name:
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
```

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
