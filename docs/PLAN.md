# Home Cinema: design & roadmap

## 1. The options for streaming (and why this one)

| Approach | How it works | Good | Not so good |
|---|---|---|---|
| **A. Mac as server + web app** ✅ *(built)* | The drive stays on the MacBook; a small Node.js server scans it and streams with ffmpeg; every device opens a web app. | Free, no extra hardware; one codebase for iPhone/iPad/Mac; installs like TV Tracker; nothing to sign or re-install every 7 days. | The Mac has to be on, awake and at home with the drive. Safari can't play MKV, so the server repackages on the fly. |
| B. Always-on mini server | Same server code on a Mac mini, Raspberry Pi 5 or old laptop with the drive plugged in permanently. | Works even when the MacBook leaves the house. | Costs hardware. A Pi can repackage but not convert DVD/4K video quickly. |
| C. Native SwiftUI app (+ same server) | A real iOS/iPadOS/macOS app using AVPlayer, or an MKV-capable player (VLCKit/MPVKit) that reads files directly. | Best player (native menus, Top Shelf, offline downloads); an MKV-capable player needs no conversion at all. | Needs Xcode, and a paid Apple developer account ($99/yr) to avoid re-installing every 7 days. |
| D. Network share + smart player | Share the drive (macOS File Sharing / router USB) and use a player like Infuse. | Zero code. | Not *your* app, no greyed-out missing episodes. |
| E. Jellyfin / Plex | Ready-made media servers. | Mature. | Generic UI, much more than needed, harder to bend to exactly what you want. |

**Choice:** A now, designed so B and C can be added later without rewriting anything. The server is plain
Node + ffmpeg (runs on macOS, Linux and Raspberry Pi), and the API is clean JSON that a native app could use too.

## 2. Architecture

```
┌─────────────── MacBook (or any always-on computer) ───────────────┐
│  External drive  ─►  Scanner ─► parse.js (names → S/E)             │
│                       │          probe.js (ffprobe: tracks)        │
│                       ▼                                            │
│                 library.json ◄─► Matcher ─► TMDB / TVmaze (cached) │
│                       │                                            │
│  HTTP API  ◄──────────┘    Streamer: direct │ remux │ convert     │
│  (JSON + HLS + WebVTT)               ffmpeg ─► HLS segments        │
└───────────────────────────────▲────────────────────────────────────┘
                                │ Wi-Fi (http://mac.local:8484)
      iPhone · iPad · Mac ── Web app (Preact) installed to Home Screen / Dock
```

### Scanning: how it recognises shows (`server/lib/parse.js`)
1. **Show** = the folder directly inside the Shows folder (`My Hero Academia (2016)` → title + year).
   Loose files use the text before the episode code.
2. **Season** = the code in the file name (`S01E03`, `1x03`, `Cap.103`), else the closest folder
   named `Season 1`, `S01`, `Temporada 1`, `Specials`…
3. **Episode** = `E03`, `Episode 3`, `03 - Title`, or anime-style `Show - 27` (absolute numbers are mapped onto
   seasons using the episode list from TMDB/TVmaze).
4. **Movies** = the movie's own folder (`Spirited Away (2001)/…`), or the file name inside collection folders.
5. **Sidecar subtitles** = `.srt/.ass/.vtt` next to a video with the same name plus a language: `.es.srt`, `.Spanish.forced.srt`.
6. ffprobe reads each file once (cached by size + date) to learn its audio and subtitle tracks.
7. A drive that is unplugged is **never** treated as "files deleted": its titles stay, marked *Drive offline*.

### Metadata (`server/meta/`)
- No key: **TVmaze** for shows (same as TV Tracker).
- With a free **TMDB** key: shows *and* movies, episode stills, title logos, and descriptions in your language
  (missing translations fall back to English, episode by episode).
- Everything is cached in `server/data/meta/`, refreshed daily for running shows and weekly for others.
- Matching: exact title + year wins; `{tmdb-123}` / `[tvdbid-123]` in folder names force a match; *Fix Match* in the app.

### Missing episodes
The episode list comes from TMDB/TVmaze; each episode is paired with a file if there is one. Episodes without a
file are shown greyed out ("Not in library"), future ones say "Airs …". Specials only appear when you own at least one.
Files that don't match any listed episode appear under *Other Files*, so nothing is ever hidden.

### Playback (`server/stream/`)
Safari plays MP4/HLS with H.264/HEVC video and AAC/AC-3/E-AC-3 audio, but not MKV, DTS or TrueHD. For each play:

| Mode | When | Cost |
|---|---|---|
| **direct** | MP4 that's already compatible, first audio track | none: the file is sent as-is |
| **remux** | MKV with H.264/HEVC (most Blu-ray rips) | light: video copied, audio converted to AAC only if needed |
| **convert** | DVD MPEG-2, 10-bit H.264, or Blu-ray/DVD picture subtitles drawn into the video | heavy: uses the Mac's hardware encoder (VideoToolbox) |

The HLS stream starts at a keyframe close to where you want to be; seeking past what's prepared starts a new stream there.
ffmpeg pauses when it's 5 minutes ahead of you and old pieces are deleted, so the disk never fills up.

**Audio** switching restarts the stream with the other track (≈1 s). **Text subtitles** (SRT/ASS/WebVTT, embedded or
`.srt` files, including old Windows-1252 Spanish files) are converted to WebVTT and drawn by the app, so they stay in
sync and their size/style can be changed. **Picture subtitles** (Blu-ray PGS, DVD) can't become text; they're drawn
into the video by the server (convert mode).

## 3. Roadmap

**v0.1 (this version)**: scanning, matching, Netflix-style home/show/movie pages, missing episodes, player with
audio/subtitle choice, resume across devices, Next Episode, Settings, Library Health.

Next steps, roughly in order (each is a small, separate change):
1. **Your real folder tree**: tune the name parser to it and propose a naming cleanup (with a "rename preview").
2. **TV Tracker link**: show "you're on S2E5 in TV Tracker" and mark episodes watched in TV Tracker when you finish
   them here (it syncs through `tv-tracker.json` in your private GitHub repo, so both apps can read/write it).
3. **Who's watching** profiles (separate progress per person) and a simple PIN.
4. **Skip Intro / Skip Recap**: detect the repeated opening across a season's episodes by audio fingerprint.
5. **Start automatically** at login (a launchd agent) and an "is the server up?" screen in the app.
6. **Collections** for movies (all Harry Potter films together, from TMDB) and "More like this".
7. **Faster first play**: pre-extract subtitles and keyframe indexes during the scan.
8. **Native app** (option C) for the TV-like features a web app can't do: Apple TV, offline downloads, Top Shelf.
9. **Watch outside the house** with Tailscale (private VPN, no ports opened).

## 4. Things to know

- On macOS 11 Big Sur, Homebrew can't install ffmpeg anymore, so `Set Up Home Cinema.command` downloads a ready-made
  ffmpeg 6.1.1 (Intel build, needs macOS 10.13+, runs on Apple Silicon via Rosetta) into `server/bin/`.
- The Mac must be awake with the drive connected. The launcher uses `caffeinate` to stop the Mac sleeping while it runs.
- macOS asks once for permission to read removable volumes: allow it for Terminal/Node.
- Everything stays on your network. There are no accounts and nothing is uploaded; only titles are sent to TMDB/TVmaze to search.
- Picture-in-Picture and AirPlay use Safari's own player, so the app's subtitles aren't shown there yet.
