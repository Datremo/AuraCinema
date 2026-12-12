# MASTER BLUEPRINT — Zero-Database P2P Watch & Listen Theater Website

> **Working Project Name:** `AuraCinema` *(renameable from a single `AppConfig` constant)*  
> **Core Philosophy:** Zero database. Zero user accounts. Zero app installs. Zero time limits. Send one private link, open it in Chrome on any phone or laptop, and watch movies, YouTube, music, and each other live—100% peer-to-peer and end-to-end encrypted.

---

## 1. Executive Vision & Why a Pure Website Wins

Instead of juggling heavy native SDKs or forcing friends to install `.apk` and `.exe` files, this project is a **single, ultra-fast static web application** hosted 100% free on **Vercel**.

- **One-Link Join:** Host creates a private room $\rightarrow$ shares a single link or QR code $\rightarrow$ friend opens it in Chrome on Windows, macOS, or Android and drops straight into the theater.
- **VLC-Level Local `.mkv` Playback in the Browser:** Uses **`movi-player`** (WebCodecs GPU decoding + FFmpeg WASM demuxing) so modern `.mkv` movies with H.265/HEVC, AV1, multi-language audio tracks (AC3/AAC), and embedded `.srt`/`.ass` subtitles play natively without server transcoding.
- **Universal Watch & Listen Hub:** One unified theater stage handles **Local Movies**, **YouTube Videos & Playlists**, **Music Listening Parties**, **Direct `.mp4`/`.m3u8` Links**, and **PC Tab Casting**.
- **Unlimited Video Calls & Live Chat:** Built directly on WebRTC (`DTLS-SRTP`) with zero 40-minute cutoffs, zero server throttling, and zero persisted chat history.

---

## 2. Hosting & Zero-Database Architecture (100% Free)

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Frontend & UI** | **React + TypeScript + Vite + Tailwind CSS** | Dark-mode cinema UI, responsive across Windows desktop and Android mobile (`390×844`+). |
| **Hosting** | **Vercel (Free Hobby Plan)** | Serves the lightweight static frontend globally. Zero backend servers, zero database, zero media traffic through Vercel. |
| **P2P Rooms, Signaling & Data** | **Trystero `0.27.x` (Nostr WSS Relays + Trickle ICE)** | Serverless room discovery, encrypted control bus (`play/pause/seek`, chat, reactions, receipts), and WebRTC media track exchange. Includes relay-health probing and non-destructive handshakes (never killing an in-flight mobile-data handshake). |
| **Local `.mkv` / `.mp4` Engine** | **`movi-player` (`movi-player/react`)** | Hardware-accelerated WebCodecs + FFmpeg WASM player supporting `.mkv`, H.265/AV1, multi-audio tracks, `.srt`/`.ass` subtitles, and real-time Cinema Ambient Glow. |
| **YouTube Engine** | **YouTube IFrame Player API** | Zero-API-key synced playback for YouTube videos, music videos, and playlists. |
| **Direct Online Streams** | **HTML5 `<video>` + `hls.js`** | Synced playback for open direct `.mp4` and `.m3u8` (HLS) links (with clean fallback notice if a host blocks CORS). |
| **Video Calls, Voice & Streams** | **WebRTC (`RTCPeerConnection`)** | End-to-end encrypted camera, mic, Direct File Stream (`canvas.captureStream()` + WebAudio), and PC Tab Cast (`getDisplayMedia()`). |

---

## 3. Device-Safe Performance & Battery Guardrails

Designed from Day 1 to keep laptops cool, fans quiet, and phones from overheating or crashing:

1. **Hardware GPU Decoding First:** `movi-player` routes `.mkv`/`.mp4` video straight to the device's built-in hardware video decoder via **WebCodecs** instead of hammering the CPU.
2. **Zero-RAM-Spike Streaming:** Local movie files are read in tiny on-demand byte slices from disk—never loaded whole into browser RAM—and decoded video frames are immediately released (`close()`).
3. **Adaptive Feather-Light Facecams:** When a movie is fullscreen, peer webcams automatically scale down to a crisp, low-power **360p/480p** for corner PiP bubbles (and scale back up during paused intermission chats).
4. **Cinema Frame-Rate Cap (24–30 FPS):** In Direct Stream Mode, video capture caps at cinema-smooth `24–30 fps` with a host toggle (`720p Smooth` / `1080p Crisp`).
5. **Sync Mode = Zero-Heat Default:** When both friends have the file (or watch YouTube), zero video bytes are uploaded—only tiny sub-kilobyte sync pings are exchanged.
6. **One-Tap Cool / Battery Saver Mode:** Disables ambient glow and lowers camera bitrate whenever a phone is warm or below 20% battery.

---

## 4. Complete All-Inclusive Feature Matrix

### A. Universal Media Bar (One Bar for Everything)
- **Drop a Local Movie (`.mkv`, `.mp4`, `.webm`, `.mov`):** Opens the `movi-player` Cinema Stage with multi-audio switching (Hindi/English/Japanese), embedded & drag-and-drop `.srt`/`.vtt` subtitles, and Cinema Ambient Glow.
- **Paste a YouTube Link:** Loads the synced YouTube IFrame player instantly for everyone in the room (with a 1-tap mobile unmute prompt if autoplay policy requires it).
- **Music Listening Mode:** Drop local `.mp3`/`.flac`/`.m4a` tracks *or* paste a YouTube song/playlist and toggle **Music Vibe Mode** (sleek album-style view + shared queue with minimal battery/data usage).
- **Paste Direct Video Links (`.mp4` / `.m3u8`):** Plays directly via native `<video>` + `hls.js`.
- **Blocked Websites Fallback:** If someone pastes a site that blocks iframe embedding (`X-Frame-Options`), drops a clean clickable card in chat + offers a 1-click **Cast Tab** prompt on desktop.

### B. Precision Sync & Watch-Party Magic
- **Butter-Smooth Drift Correction:** Small network hiccups ($<1.5\text{ s}$) are corrected smoothly by temporarily nudging playback rate (`1.03x` / `0.97x`) instead of jarring hard jumps; larger drifts snap cleanly.
- **"Who Paused?" Pill & 3-2-1 Resume Countdown:** Shows *"Paused by [Name]"* when someone steps away, and flashes a gentle **3… 2… 1** countdown on resume so everyone looks back at the exact same frame.
- **Zero-Database "Resume Tomorrow" Bookmark:** Saves movie filename + exact timestamp strictly in local `localStorage` so you can pick up a 3-hour movie the next night with zero accounts.
- **Subtitle Sync Nudges:** Quick `-100ms / +100ms` offset buttons if external subtitles drift slightly.

### C. Unlimited Video Calls, Voice & Audio Comfort
- **Draggable Floating Facecams:** Rounded corner camera bubbles draggable to any corner (never blocking subtitles), with a 1-tap **Immersion Minimize** toggle and side-by-side intermission layout.
- **Voice Auto-Ducking:** Movie/music volume softly dips (~30%) the moment someone speaks on mic, then glides smoothly back up—no shouting over action scenes.
- **Independent Volume Mixers:** Separate sliders for Movie/Media volume vs. Friend Voice volume.

### D. Live Ephemeral Chat & Reactions
- **Collapsible Chat Drawer:** Sleek right sidebar on desktop; translucent slide-over drawer on mobile that never pauses playback.
- **Floating Live Reactions:** Tap quick emoji reactions (😂 😭 🤯 ❤️ 🔥) that drift softly up the edge of the screen.
- **100% Ephemeral Privacy:** All chat messages live strictly in memory and vanish when the room closes.

### E. Cross-Network Resilience & 3-Tier Exit Controls
- **Smart Relay Health & Fast Reconnect:** Uses Trystero `0.27` with `trickleIce: true`, lean STUN servers (`stun.l.google.com:19302` & `stun.cloudflare.com:3478`), relay socket liveness checks (`setRelayConnectivity`), and **no destructive watchdog rejoins** during active mobile-data handshakes.
- **Live Connection Diagnostics Popover:** Compact status indicator showing signaling readiness, active path (`Direct LAN` / `Direct P2P` / `Relayed`), and live latency.
- **Explicit Exit Controls:** **Leave** (keep local bookmark), **End for me** (wipe local session state), and **End Room for All** (host broadcasts clean teardown).

---

## 5. Clean Project Structure

```text
auracinema/
├── MASTER_BLUEPRINT.md                 # Architectural bible referenced by Claude Opus
├── vercel.json                         # SPA rewrites (+ optional COOP/COEP if WASM threads used)
├── package.json
├── vite.config.ts
└── src/
    ├── main.tsx
    ├── App.tsx
    ├── config/
    │   └── appConfig.ts                # App name, STUN list, relay config, feature flags
    ├── lib/
    │   ├── p2p/
    │   │   ├── room.ts                 # Trystero 0.27 room wrapper, trickle ICE, relay health
    │   │   ├── protocol.ts             # Typed envelopes (sync, media, chat, reactions, call)
    │   │   └── webrtcStats.ts          # Live path, candidate & latency diagnostics
    │   ├── media/
    │   │   ├── syncEngine.ts           # Play/pause/seek state machine + smooth drift nudge
    │   │   ├── streamCapture.ts        # Phase 2: canvas.captureStream() + WebAudio capture
    │   │   ├── tabCast.ts              # Phase 2: PC getDisplayMedia() tab caster
    │   │   └── audioDucker.ts          # Phase 2: WebAudio voice-activity movie ducking
    │   └── storage/
    │       └── bookmarks.ts            # Local-only "Resume Tomorrow" timestamp bookmarks
    └── components/
        ├── lobby/
        │   └── Lobby.tsx               # Create / Join / QR code + pre-join cam/mic check
        ├── theater/
        │   ├── TheaterRoom.tsx         # Main responsive room layout (Desktop + Mobile)
        │   ├── UniversalMediaBar.tsx   # File drop, YouTube URL, Music Mode, Direct Link, Cast
        │   ├── MkvPlayerStage.tsx      # movi-player wrapper (MKV, multi-audio, subs, glow)
        │   ├── YouTubeStage.tsx        # Synced YouTube IFrame Player API wrapper
        │   ├── MusicStage.tsx          # Sleek Music Vibe Mode + shared queue
        │   ├── DirectLinkStage.tsx     # HTML5 + hls.js synced player
        │   └── SyncOverlays.tsx        # "Who paused?", 3-2-1 countdown, floating reactions
        ├── call/
        │   ├── FacecamBubbles.tsx      # Draggable corner PiP cams + adaptive 360p/480p mode
        │   └── CallControlsDock.tsx    # Mic, Cam, Mixers, Battery Saver, Chat, Exit
        ├── chat/
        │   └── ChatDrawer.tsx          # Ephemeral live chat + quick emoji reaction bar
        └── diagnostics/
            └── ConnectionPopover.tsx   # Live relay, path & latency readout
```

---

## 6. Streamlined 2-Phase Build Roadmap

Build strictly in **2 focused phases**, verifying cleanly (`npx tsc --noEmit`, ESLint, `npm run build`) and deploying to Vercel after each phase.

### Phase 1 — Full Working Watch & Listen Theater *(Deployable Immediately)*
**Goal:** A complete, live movie-night & music website you can share via one Vercel link tonight.
1. **Scaffold & P2P Core:** React + Vite + Tailwind + `vercel.json`, Trystero `0.27` with relay health checks, non-destructive mobile-data handshakes, QR/link invite lobby, and Live Connection Diagnostics.
2. **Universal Synced Theater:**
   - **`movi-player`** integration for local `.mkv`/`.mp4` files (multi-audio tracks, embedded + drag-and-drop `.srt`/`.vtt` subtitles, Cinema Ambient Glow).
   - **YouTube IFrame Player API** synced stage (videos & playlists).
   - **Music Listening Mode** (local `.mp3`/`.flac`/`.m4a` + YouTube Music Vibe Mode).
   - **Direct Link Stage** (`.mp4` + `hls.js` `.m3u8` with graceful CORS fallback).
   - **Sync Engine:** Play/pause/seek lock, smooth drift-rate nudging, *"Who paused?"* pill, and **3-2-1 resume countdown**.
3. **Unlimited Video Call & Live Chat:**
   - WebRTC camera + mic with **draggable corner PiP facecams** (auto-scaled to lightweight 360p/480p during fullscreen playback) + independent Movie/Voice volume sliders.
   - Collapsible **Live Ephemeral Chat** + **Floating Emoji Reactions** + **3-Tier Exit Controls**.

### Phase 2 — Direct File Streaming, PC Tab Cast & Cozy Polish
**Goal:** Watch movies even when only *one* person has the file, cast any website from PC, and add ultimate comfort features.
1. **Direct File Stream Mode (Host $\rightarrow$ Friend):** Capture decoded `movi-player` canvas (`captureStream(24|30)`) + WebAudio (`MediaStreamDestination`) and stream live over WebRTC with a host **`720p Smooth` / `1080p Crisp`** quality toggle.
2. **PC Tab Cast (`getDisplayMedia`):** Cast any Chrome tab (with tab audio) straight onto the theater screen for sites that block iframe embedding (dynamically hidden on Android browsers without `getDisplayMedia`).
3. **Voice Auto-Ducking:** WebAudio voice-activity detector that smoothly dips movie/music volume by ~30% while anyone speaks.
4. **Cozy Polish:** One-tap **Cool / Battery Saver Mode**, subtitle sync nudges (`-100ms / +100ms`), and zero-database **"Resume Tomorrow"** local bookmarks.

---

## 7. Security & Privacy Guarantees

- **Zero Database / Zero Accounts:** No server stores user identities, rooms, chat messages, or watch history.
- **End-to-End Encrypted Streams:** All WebRTC video calls, voice, direct movie streams, and P2P sync/chat channels are encrypted end-to-end (`DTLS-SRTP`).
- **Strict Ephemeral Cleanup:** Leaving or ending a room immediately stops all media tracks, closes peer connections, releases WebCodecs frames, and clears in-memory chat.