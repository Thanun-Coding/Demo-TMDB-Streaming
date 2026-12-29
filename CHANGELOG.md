# Changelog

All notable changes to **Demo - TMDB Streaming** are documented here.

## [2.3.0] - 2026-12-29

### Added
- **Master Power ON/OFF Toggle:** One-click Power button right in the Popup header immediately enables or pauses the entire extension (live-hiding injected buttons on open TMDB/IMDb tabs without refreshing, plus pausing Ad-Shield and Stream Sniffer).

### Changed
- **Scoped Stream Sniffer (Studio Player Only):** Restricted `webRequest` media capture strictly to `player/player.html` and removed toolbar badge noise so normal browsing on unrelated websites stays 100% quiet.
- **Popup Search Tab:** Replaced the Popup's `Streams` tab with a clean **TMDB Quick Search** tab (`All` / `Movies` / `TV Shows`). Click any result to open its official TMDB page, or click **Play** to launch Studio Player directly. (The full live Stream Sniffer & HLS/MP4 Downloader remains built into Studio Player.)

## [2.2.0] - 2026-12-29

### Added
- **Cross-Browser Packaging:** Dual Manifest V3 build output for Chromium (Chrome, Edge, Brave, Opera, Vivaldi, Arc) and Firefox 121+ (Firefox, Zen, Floorp, LibreWolf) with `SHA256SUMS.txt`.
- **Zero-Key Fallback:** Automatic same-origin TMDB `/seasons` & DOM fallback scraper when TMDB API keys are unavailable or rate-limited.
- **Live Server Health Ping & Auto-Failover:** Parallel latency probes (`ms` + online/slow/down indicators) and `Next Fast (N)` instant server failover.
- **Cinema Lights-Out Mode (`L`) & Keyboard Shortcuts (`?`):** Full keyboard navigation (`1–9`, `N`, `L`, `F`, `D`, `R`, `[` / `]`).
- **Remote Server List Auto-Sync:** Pull live server updates or disable broken hosts remotely from any `https://` raw JSON URL (6-hour auto-sync + manual refresh).
- **Portable JSON Backup:** Export and import Watchlist, Continue Watching, Custom Servers, and settings safely without exposing private API tokens.

## [2.1.0] - 2026-12-29

### Added
- Custom supersampled neon glass cinema icon set (`16px`, `48px`, `128px`).
- Live-verified 9 direct stream providers (`VidLink Pro`, `VixSrc`, `VidSrc SH`, `VidFast`, `CineSrc`, `Vidy`, `AutoEmbed`, `2Embed`, `SuperEmbed`), pruning unreachable or broken hosts.
- Streamlined 3-tab Popup focused on launching official TMDB/IMDb, Continue Watching/Watchlist, Live Stream Sniffer, and API/Server Settings.

## [2.0.0] - 2026-12-29

### Added
- Dedicated Cinema Studio Player with live `webRequest` M3U8/MP4/Subtitle stream sniffer.
- Built-in parallel HLS `.m3u8` downloader with quality picker, WebCrypto AES-128 decryption, binary TS/fMP4 merging, and Referer-aware direct downloads.
- One-click CLI command generator (`yt-dlp`, `FFmpeg`, `N_m3u8DL-RE`).
- TMDB & IMDb in-page injection with custom animated Season/Episode picker and In-Page Theater Modal.
- Built-in Ad & Pop-Up Shield via Manifest V3 `declarativeNetRequest`.
- Built-in default TMDB API token with instant switching to custom TMDB v4 Bearer Token or v3 API Key.
