<div align="center">

<img src="docs/assets/banner-hero.png" alt="Demo - TMDB Streaming Banner" width="100%" />

# Demo - TMDB Streaming

**Pro Cinema Studio, Live M3U8/MP4 Stream Sniffer & Downloader, and Multi-Source Switcher directly on TMDB & IMDb.**

![Version](https://img.shields.io/badge/version-2.3.0-00e5ff?style=for-the-badge)
![Manifest](https://img.shields.io/badge/Manifest-V3-7c4dff?style=for-the-badge)
![Browsers](https://img.shields.io/badge/Browsers-Chrome%20%7C%20Edge%20%7C%20Brave%20%7C%20Opera%20%7C%20Firefox-00e676?style=for-the-badge)
![License](https://img.shields.io/badge/License-MIT-ff4081?style=for-the-badge)

</div>

---

## Screenshots

### Dedicated Cinema Studio Player & Live HLS/MP4 Downloader
<p align="center">
  <img src="docs/assets/screenshot-studio-player.png" alt="Demo - TMDB Streaming Studio Player" width="100%" />
</p>

### Dark Cinema Glassmorphism Popup
<table>
  <tr>
    <td align="center" width="33%">
      <strong>Home &amp; Continue Watching</strong><br /><br />
      <img src="docs/assets/screenshot-popup-home.png" alt="Popup Home Tab" width="260" />
    </td>
    <td align="center" width="33%">
      <strong>TMDB Quick Search</strong><br /><br />
      <img src="docs/assets/screenshot-popup-search.png" alt="Popup Search Tab" width="260" />
    </td>
    <td align="center" width="33%">
      <strong>API Switcher, Remote Sync &amp; Backup</strong><br /><br />
      <img src="docs/assets/screenshot-popup-settings.png" alt="Popup Settings Tab" width="260" />
    </td>
  </tr>
</table>

---

## Key Features

- **Seamless TMDB & IMDb Integration:** Injects custom animated **Play Pro & Download** buttons, an **In-Page Theater Modal**, and a custom **Season/Episode Popover Picker** directly onto `themoviedb.org` and `imdb.com` movie & TV pages.
- **9 Verified Live Stream Sources + Custom Servers:** Switch servers in 1 click without losing episode state (`VidLink Pro`, `VixSrc`, `VidSrc SH`, `VidFast`, `CineSrc`, `Vidy`, `AutoEmbed`, `2Embed`, `SuperEmbed`) or register your own URL templates (`{id}`, `{season}`, `{episode}`, `{imdb}`).
- **Live Server Health Ping & Auto-Failover:** Click **Ping Servers** to test latency across all sources in parallel (green/amber/red indicators + exact `ms`), or press `N` (**Next Fast**) to jump to the next healthy server automatically.
- **Real-Time Stream Sniffer & Built-In HLS/MP4 Downloader (TMDB / Studio Only):**
  - Scoped strictly to **Studio Player, TMDB, and IMDb** tabs (never listens or spams badges on unrelated websites).
  - Captures `.m3u8`, `.mp4`, `.mkv`, `.webm`, `.mpd`, and `.vtt`/`.srt` subtitle URLs with `Referer` & `Origin` headers automatically.
  - Built-in **HLS Quality Inspector & 6-Thread Merger** supporting master variant selection (`1080p`/`720p`/`480p`), WebCrypto `AES-128` decryption, and Referer-spoofed browser downloads.
  - One-click pro CLI commands for `yt-dlp`, `FFmpeg`, and `N_m3u8DL-RE`.
- **Popup Quick TMDB Search:** Instantly search any Movie or TV Show name from the Popup (`All` / `Movies` / `TV Shows`) — click a title to open its official TMDB page, or click **Play** to jump straight into Studio Player.
- **Zero-Key Fallback + Custom TMDB API Switcher:** Works immediately out of the box, supports pasting your own free TMDB v4 Bearer Token or v3 API Key anytime under **Settings**, and falls back to same-origin TMDB DOM scraping if API access is unavailable.
- **Remote Server List Sync & Safe JSON Backup:** Connect any `https://` raw JSON URL (see [`servers.sample.json`](servers.sample.json)) to hot-patch server domains or disable dead sources remotely, and export/import Watchlist, Continue Watching, and Custom Servers cleanly as `.json`.
- **Cinema Lights-Out Mode, Master Power Toggle & Ad-Shield:** Instant **ON/OFF** master switch in the Popup header (live-toggles TMDB/IMDb controls & shields without refreshing), Manifest V3 `declarativeNetRequest` pop-under blocker, optional iframe Sandbox toggle, and full keyboard control.

---

## Installation

### Chrome / Edge / Brave / Opera / Vivaldi / Arc (Chromium)

1. Download **`Demo-TMDB-Streaming-v2.3.0-chromium.zip`** from the Releases page (or clone this repo).
2. Extract the ZIP to a permanent folder on your computer.
3. Open your browser's Extensions page:
   - **Chrome:** `chrome://extensions/`
   - **Edge:** `edge://extensions/`
   - **Brave:** `brave://extensions/`
   - **Opera:** `opera://extensions/`
4. Enable **Developer mode** (top-right toggle).
5. Click **Load unpacked** and select the extracted folder containing `manifest.json`.

### Firefox / Zen / Floorp / LibreWolf (Firefox 121+)

1. Download **`Demo-TMDB-Streaming-v2.3.0-firefox.zip`** from the Releases page (built via `scripts/build-release.ps1`).
2. For temporary testing: open `about:debugging#/runtime/this-firefox` → click **Load Temporary Add-on...** → select the `.zip` file (or extracted `manifest.json`).
3. For permanent installation on Firefox Developer Edition / Nightly / LibreWolf / Zen: set `xpinstall.signatures.required` to `false` in `about:config`, then install from `about:addons` → gear icon → **Install Add-on From File...**.

---

## Studio Player Keyboard Shortcuts

| Key | Action |
| :---: | :--- |
| `1` – `9` | Switch directly to Stream Server 1–9 |
| `N` | Switch to Next Working Server |
| `L` | Toggle Cinema Lights-Out Dimmer |
| `F` | Toggle Fullscreen Video Player |
| `D` | Toggle Downloader & Stream Sniffer Sidebar |
| `R` | Reload Active Stream |
| `[` / `]` | Previous / Next Episode (TV Series) |
| `?` | Open / Close Keyboard Shortcuts Overlay |

---

## Custom TMDB API & Remote Server Sync

### Using Your Own TMDB API Key
1. Click the **Demo - TMDB Streaming** toolbar icon → **Settings**.
2. Paste either your **TMDB v4 Read Access Token (JWT)** or **TMDB v3 API Key (32-char hex)** into **TMDB API Key / Token**.
3. Click **Save API** and **Test API** to verify. Click **Use Default** anytime to switch back.

### Hosting a Remote Server List (Auto-Update for Friends)
Host a JSON file (e.g., GitHub Gist raw URL) following [`servers.sample.json`](servers.sample.json):

```json
{
  "version": "2026.12.29",
  "disableIds": ["broken_server_id"],
  "providers": [
    {
      "id": "custom_fast",
      "name": "Fast Mirror",
      "badge": "HD",
      "movieUrl": "https://example.com/embed/movie/{id}",
      "tvUrl": "https://example.com/embed/tv/{id}/{season}/{episode}"
    }
  ]
}
```

Paste that raw `https://` URL under **Settings → Remote Server List Sync** and click **Sync Now**. The extension automatically refreshes the server list every 6 hours.

---

## Build Clean Cross-Browser Releases

From the project root in Windows PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-release.ps1
```

This generates clean runtime-only packages inside `dist/`:
- `dist/Demo-TMDB-Streaming-v2.3.0-chromium.zip`
- `dist/Demo-TMDB-Streaming-v2.3.0-firefox.zip`
- `dist/SHA256SUMS.txt`

---

## Project Structure

```text
├── manifest.json            # Manifest V3 extension config (Chromium default)
├── background/              # Service worker: TMDB proxy, live sniffer, health probe, DNR
├── content/                 # TMDB & IMDb page injectors, Zero-Key fallback, Cinema Modal
├── player/                  # Dedicated Cinema Studio Player & HLS/MP4 Downloader UI
├── popup/                   # 3-tab Dark Cinema Popup (Home, Search, Settings)
├── rules/                   # Manifest V3 declarativeNetRequest Ad & Pop-Up Shield rules
├── shared/                  # Provider registry, storage/backup layer, HLS engine
├── icons/                   # Custom neon cinema icon set (16 / 48 / 128 px)
├── docs/assets/             # Real UI screenshots and hero banner
├── scripts/                 # Cross-browser release ZIP packager
└── servers.sample.json      # Template for Remote Server List Auto-Sync
```

---

## License

Released under the [MIT License](LICENSE).
