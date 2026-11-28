# Live Viewer

Minimalist public TikTok LIVE viewer built with React, Vite, Express, `mpegts.js`, `hls.js`, and `tiktok-live-connector`.

## Features

- Public TikTok LIVE lookup by `@username` or profile URL without signing into TikTok.
- Low-latency HTTP-FLV playback via `mpegts.js` with automatic FFmpeg HLS remux fallback (`hls.js` / native Safari HLS) for non-MSE browsers.
- Real-time TikTok Webcast event stream (via Server-Sent Events) for live comments with profile pictures, display names, `@username` handles, and `MOD` badges.
- Compact collapsible dropdown sections for detected moderators, available online viewers, live likes, gifts, and broadcast statistics.
- Responsive dark interface adapting to portrait (`9:16`) and landscape (`16:9`) streams on desktop, tablet, and mobile with fullscreen support.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
   *(Ensure `ffmpeg` is installed on the host if HLS fallback for non-MSE mobile Safari browsers is needed.)*

2. Configure environment variables (optional; no TikTok login or third-party API keys are required):
   - `PORT` (default: `3000`)
   - `NODE_ENV` (`development` or `production`)

3. Run in development:
   ```bash
   npm run dev
   ```

4. Build and run in production:
   ```bash
   npm run build
   npm start
   ```
