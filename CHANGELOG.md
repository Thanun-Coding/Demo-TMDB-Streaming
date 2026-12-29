# Changelog

All notable changes to **Demo - TMDB Streaming** are documented here.

## [1.1.0] - 2026-12-29

### Added
- **Zero-Friction Auto-Select Source & Not-Available Detection:** Automatically probes all configured sources in parallel on load/episode change, picks the fastest verified working stream automatically, shows a clean **Stream Not Available** screen when no source has the title, and keeps manual sources tucked neatly behind a collapsible `Manual ▾` drawer with 1-click **Switch Backup (`N`)**.
- **Master Power ON/OFF Toggle:** One-click glowing Power switch right in the Popup header to enable or pause the entire extension, automatically reloading the active tab cleanly and toggling TMDB/IMDb controls, Ad-Shield, and Studio Sniffer.
- **TMDB Quick Search Tab:** Clean 3-tab Popup (`Home`, `Search`, `Settings`) with instant Movie & TV search (`All` / `Movies` / `TV Shows`). Click a result to open its official TMDB page or click **Play** to launch Studio Player directly.
- **Cross-Browser Packaging:** Dual Manifest V3 release builds for Chromium (Chrome, Edge, Brave, Opera, Vivaldi, Arc) and Firefox 121+ (Firefox, Zen, Floorp, LibreWolf) with `SHA256SUMS.txt`.
- **Zero-Key Fallback:** Automatic same-origin TMDB `/seasons` & DOM fallback scraper when TMDB API keys are unavailable or rate-limited.
- **Live Server Health Ping & Auto-Failover:** Parallel latency probes (`ms` + online/slow/down indicators) and `Next Fast (N)` instant server failover.
- **Cinema Lights-Out Mode (`L`) & Keyboard Shortcuts (`?`):** Full keyboard navigation (`1–9`, `N`, `L`, `F`, `D`, `R`, `[` / `]`).
- **Remote Server List Auto-Sync & Portable JSON Backup:** Sync server lists from any `https://` raw JSON URL and safely export/import Watchlist, Continue Watching, Custom Servers, and settings.

### Changed
- **Scoped Stream Sniffer (Studio Player Only):** Restricted `webRequest` media capture strictly to `player/player.html` and removed toolbar badge noise so normal browsing on unrelated websites stays 100% quiet.

## [1.0.0] - 2026-12-29

### Added
- Initial release with 9 live-verified stream sources, dedicated Cinema Studio Player, live HLS/MP4 stream sniffer & parallel AES-128 HLS downloader, 1-click `yt-dlp` / `FFmpeg` / `N_m3u8DL-RE` command copy, TMDB & IMDb in-page injectors, Ad & Pop-Up Shield, custom neon cinema icons, and default/custom TMDB API switching.
