# SyncWave

Cross-platform synchronized music room (iOS Safari, Android Chrome, Windows, macOS) powered by a single server-side Playwright Chromium audio source broadcast over **LiveKit WebRTC** (stereo Opus) and synchronized via **Socket.io**.

## Architecture
- **`/server`**: Node.js + Express + Socket.io + Playwright + `livekit-server-sdk` + `@livekit/rtc-node` + FFmpeg PCM audio capture.
- **`/client`**: Next.js (App Router) + Tailwind CSS + `livekit-client` + `socket.io-client` + PWA `manifest.json`.

### Key Guarantees
- **Zero iOS Safari tap blocks / screen-lock iframe pauses**: No client-side YouTube/Spotify iframes. Clients play one persistent `<audio id="sync-player" playsInline>` element unlocked synchronously on the "Join Room" tap (silent WAV URI + `AudioContext.resume()`), then transitioned to the LiveKit `MediaStream`.
- **Lock-screen controls**: `navigator.mediaSession` updates track metadata and binds `play`, `pause`, and `nexttrack` actions to Socket.io room commands.
- **YouTube Data API v3 Quota Protection**:
  - `GET /api/catalog` uses `videos.list` (`chart=mostPopular&videoCategoryId=10`, 1 unit) with a 6-hour in-memory cache.
  - `GET /api/search` triggers strictly on form submit and caches normalized queries for 24 hours.
  - Falls back to curated demo tracks automatically when `YOUTUBE_API_KEY` is empty.

---

## Local Development (Windows)

1. **Install dependencies:**
   ```bash
   npm --prefix server install
   npm --prefix client install
   npx --prefix server playwright install chromium
   ```

2. **Start LiveKit Server (dev mode):**
   ```bash
   livekit-server --dev
   ```
   *(Default dev key/secret `devkey`/`secret` on `ws://localhost:7880` match `server/.env`.)*

3. **Audio Capture on Windows (optional for live audio; falls back to silent PCM keepalive if absent):**
   - Install **FFmpeg** (`winget install Gyan.FFmpeg`) and a loopback/virtual audio device (e.g. **VB-Audio Virtual Cable** or enable **Stereo Mix**).
   - Set `WINDOWS_AUDIO_DEVICE` in `server/.env` if auto-detection doesn't pick your preferred device.

4. **Run Backend & Frontend:**
   ```bash
   # Terminal 1 (Server on :4000, prints active 6-digit Room PIN)
   npm run dev:server

   # Terminal 2 (Client on :3000)
   npm run dev:client
   ```

---

## Production Deployment (Ubuntu Linux / Oracle Cloud ARM64)

1. Install system Chromium, PulseAudio, and FFmpeg:
   ```bash
   sudo apt-get update && sudo apt-get install -y chromium-browser pulseaudio pulseaudio-utils ffmpeg
   ```
2. Run the PulseAudio virtual sink setup script:
   ```bash
   chmod +x server/scripts/linux-pulseaudio.sh
   ./server/scripts/linux-pulseaudio.sh
   ```
3. Configure `server/.env`:
   ```env
   PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium-browser
   AUDIO_CAPTURE_MODE=pulse
   PULSE_SOURCE=syncwave_sink.monitor
   ```
4. Start with `PULSE_SINK=syncwave_sink`:
   ```bash
   PULSE_SINK=syncwave_sink npm --prefix server start
   ```
