(function (root) {
    'use strict';

    const Providers = root.CineForgeProviders;
    const Storage = root.CineForgeStorage;

    function getTmdbIdFromUrl(type) {
        const regex = new RegExp(`/${type}/(\\d+)(?:-|/|$)`);
        const match = window.location.pathname.match(regex);
        return match ? match[1] : null;
    }

    function getImdbIdFromUrl() {
        const match = window.location.pathname.match(/\/title\/(tt\d+)/i);
        return match ? match[1] : null;
    }

    function isMobile() {
        const mobileUa = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini|Mobile|Tablet/i.test(navigator.userAgent);
        return mobileUa || window.innerWidth <= 768;
    }

    function sendBg(payload) {
        return new Promise((resolve, reject) => {
            if (!chrome || !chrome.runtime || !chrome.runtime.sendMessage) {
                reject(new Error('Extension runtime unavailable'));
                return;
            }
            chrome.runtime.sendMessage(payload, (res) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                if (!res || !res.ok) {
                    reject(new Error(res && res.error ? res.error : 'Background error'));
                    return;
                }
                resolve(res.data);
            });
        });
    }

    // Zero-Key HTML/DOM parser for TMDB TV seasons (works even if TMDB API key is revoked/rate-limited)
    function parseSeasonsFromTmdbHtml(htmlText, tvId) {
        const map = new Map();
        const parser = new DOMParser();
        const doc = parser.parseFromString(htmlText, 'text/html');

        // Look for season cards on /tv/{id}/seasons or current season panel on /tv/{id}
        const cards = doc.querySelectorAll('.season_wrapper, .season.card, section.panel.season, .card');
        cards.forEach((card) => {
            const link = card.querySelector(`a[href*="/tv/${tvId}"][href*="/season/"]`) || card.querySelector('a[href*="/season/"]');
            if (!link) return;
            const m = (link.getAttribute('href') || '').match(/\/season\/(\d+)/);
            if (!m) return;
            const seasonNum = parseInt(m[1], 10);
            if (!Number.isFinite(seasonNum)) return;

            const cardText = card.textContent || '';
            const epMatch = cardText.match(/(\d+)\s+Episodes?/i);
            const epCount = epMatch ? parseInt(epMatch[1], 10) : 0;

            const prev = map.get(seasonNum);
            if (!prev || epCount > prev.episode_count) {
                map.set(seasonNum, {
                    season_number: seasonNum,
                    episode_count: Math.max(1, epCount || 12),
                    name: seasonNum === 0 ? 'Specials' : `Season ${seasonNum}`
                });
            }
        });

        // Also scan standalone season links in case card structure changed
        if (!map.size) {
            const links = doc.querySelectorAll('a[href*="/season/"]');
            links.forEach((a) => {
                const m = (a.getAttribute('href') || '').match(/\/season\/(\d+)/);
                if (!m) return;
                const seasonNum = parseInt(m[1], 10);
                if (Number.isFinite(seasonNum) && !map.has(seasonNum)) {
                    map.set(seasonNum, {
                        season_number: seasonNum,
                        episode_count: 16,
                        name: seasonNum === 0 ? 'Specials' : `Season ${seasonNum}`
                    });
                }
            });
        }

        const seasons = Array.from(map.values());
        seasons.sort((a, b) => {
            if (a.season_number === 0) return 1;
            if (b.season_number === 0) return -1;
            return a.season_number - b.season_number;
        });
        return seasons;
    }

    function scrapeCurrentTmdbPageMeta() {
        const titleEl = document.querySelector('section.header h2 a') || document.querySelector('h2 a');
        const yearEl = document.querySelector('section.header span.release_date');
        const posterEl = document.querySelector('section.header img.poster') || document.querySelector('img.poster');
        const overviewEl = document.querySelector('.overview p');
        const title = titleEl ? titleEl.textContent.trim() : document.title.replace(/\s*—\s*The Movie Database.*/i, '').trim();
        const yearMatch = yearEl ? yearEl.textContent.match(/\d{4}/) : null;
        return {
            title,
            year: yearMatch ? yearMatch[0] : '',
            poster: posterEl ? (posterEl.getAttribute('src') || posterEl.getAttribute('data-src') || '') : '',
            overview: overviewEl ? overviewEl.textContent.trim() : ''
        };
    }

    async function scrapeTvSeasonsZeroKey(tvId) {
        const meta = scrapeCurrentTmdbPageMeta();
        let seasons = [];

        // Same-origin fetch to /tv/{id}/seasons gives complete season list + episode counts with ZERO API key
        try {
            const resp = await fetch(`${window.location.origin}/tv/${tvId}/seasons`, { credentials: 'omit' });
            if (resp.ok) {
                const html = await resp.text();
                seasons = parseSeasonsFromTmdbHtml(html, tvId);
            }
        } catch (_) {
            // Fall through to current DOM scrape
        }

        if (!seasons.length) {
            seasons = parseSeasonsFromTmdbHtml(document.documentElement.innerHTML, tvId);
        }

        if (seasons.length) {
            await Storage.saveScrapedTvInfo(tvId, {
                title: meta.title,
                year: meta.year,
                poster: meta.poster,
                overview: meta.overview,
                seasons
            });
        }

        return {
            title: meta.title,
            seasons,
            source: 'zero_key_dom'
        };
    }

    async function fetchTvSeasons(tvId) {
        try {
            const data = await sendBg({ action: 'TMDB_GET_DETAILS', type: 'tv', id: tvId });
            const seasons = Array.isArray(data.seasons)
                ? data.seasons.filter((s) => s.episode_count > 0)
                : [];
            seasons.sort((a, b) => {
                if (a.season_number === 0) return 1;
                if (b.season_number === 0) return -1;
                return a.season_number - b.season_number;
            });
            if (seasons.length) {
                // Save lightweight cache as backup for Studio Player too
                Storage.saveScrapedTvInfo(tvId, {
                    title: data.name || data.original_name || '',
                    year: (data.first_air_date || '').slice(0, 4),
                    poster: data.poster_path ? `https://image.tmdb.org/t/p/w342${data.poster_path}` : '',
                    overview: data.overview || '',
                    seasons: seasons.map((s) => ({
                        season_number: s.season_number,
                        episode_count: s.episode_count,
                        name: s.name || `Season ${s.season_number}`
                    }))
                }).catch(() => {});
                return {
                    title: data.name || data.original_name || '',
                    seasons,
                    source: 'tmdb_api'
                };
            }
        } catch (err) {
            console.warn('[DemoTMDB] TMDB API failed, activating Zero-Key DOM fallback:', err.message);
        }

        // Zero-Key Fallback
        return scrapeTvSeasonsZeroKey(tvId);
    }

    async function openStudioPlayer(opts) {
        const settings = await Storage.getSettings();
        return sendBg({
            action: 'OPEN_STUDIO_PLAYER',
            type: opts.type,
            id: opts.id,
            season: opts.season,
            episode: opts.episode,
            imdbId: opts.imdbId || '',
            title: opts.title || '',
            providerId: opts.providerId || settings.defaultProviderId,
            openInNewTab: settings.openInNewTab !== false
        });
    }

    async function openCinemaModal(opts) {
        const existing = document.getElementById('cf-cinema-modal');
        if (existing) existing.remove();

        const settings = await Storage.getSettings();
        let activeProviderId = opts.providerId || settings.defaultProviderId || 'vidlink';
        let rankedCandidates = [];
        let candidateIndex = 0;

        const backdrop = document.createElement('div');
        backdrop.id = 'cf-cinema-modal';
        backdrop.className = 'cf-modal-backdrop';

        const badgeText = opts.type === 'tv'
            ? `S${String(opts.season || 1).padStart(2, '0')} · E${String(opts.episode || 1).padStart(2, '0')}`
            : 'MOVIE';

        backdrop.innerHTML = `
            <div class="cf-modal-box" role="dialog" aria-modal="true">
                <div class="cf-modal-head">
                    <div class="cf-modal-title">
                        <span class="cf-modal-badge"></span>
                        <span class="cf-modal-name"></span>
                    </div>
                    <div class="cf-modal-actions">
                        <button class="cf-modal-btn cf-studio-jump" type="button">⬇ Open Studio &amp; Download</button>
                        <button class="cf-modal-btn cf-close-btn" type="button">✕ Close</button>
                    </div>
                </div>
                <div class="cf-modal-stage">
                    <div class="cf-modal-overlay" id="cf-modal-overlay">
                        <div class="cf-modal-spinner"></div>
                        <div class="cf-modal-msg">Auto-finding fastest working stream...</div>
                    </div>
                    <iframe allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowfullscreen referrerpolicy="origin"></iframe>
                </div>
                <div class="cf-modal-footer">
                    <div class="cf-modal-status" id="cf-modal-status">Scanning stream sources...</div>
                    <button class="cf-modal-btn cf-switch-backup" type="button" hidden>Switch Backup</button>
                </div>
            </div>
        `;

        backdrop.querySelector('.cf-modal-badge').textContent = badgeText;
        backdrop.querySelector('.cf-modal-name').textContent = opts.title || `TMDB #${opts.id}`;

        const iframe = backdrop.querySelector('iframe');
        const overlay = backdrop.querySelector('#cf-modal-overlay');
        const overlayMsg = backdrop.querySelector('.cf-modal-msg');
        const spinner = backdrop.querySelector('.cf-modal-spinner');
        const statusEl = backdrop.querySelector('#cf-modal-status');
        const switchBtn = backdrop.querySelector('.cf-switch-backup');

        function loadCandidate(idx) {
            const candidate = rankedCandidates[idx];
            if (!candidate) return;
            candidateIndex = idx;
            activeProviderId = candidate.id;
            const prov = Providers.findProvider(
                candidate.id,
                settings.customProviders,
                settings.remoteProviders,
                settings.remoteDisabledIds
            );
            const url = Providers.buildEmbedUrl(prov, {
                type: opts.type,
                id: opts.id,
                season: opts.season || 1,
                episode: opts.episode || 1,
                imdbId: opts.imdbId || ''
            });
            overlay.style.display = 'none';
            iframe.src = url;
            const tag = candidate.verified ? `${candidate.ms}ms · Verified` : `${candidate.ms}ms · Online`;
            statusEl.textContent = `Auto-Selected: ${prov.name} (${tag})`;
            switchBtn.hidden = rankedCandidates.length < 2;
        }

        function closeModal() {
            document.removeEventListener('keydown', onEsc);
            backdrop.remove();
        }

        function onEsc(e) {
            if (e.key === 'Escape') closeModal();
        }

        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeModal();
        });
        backdrop.querySelector('.cf-close-btn').addEventListener('click', closeModal);
        backdrop.querySelector('.cf-studio-jump').addEventListener('click', () => {
            openStudioPlayer(Object.assign({}, opts, { providerId: activeProviderId }));
            closeModal();
        });
        switchBtn.addEventListener('click', () => {
            if (rankedCandidates.length > 1) {
                loadCandidate((candidateIndex + 1) % rankedCandidates.length);
            }
        });
        document.addEventListener('keydown', onEsc);

        document.body.appendChild(backdrop);

        try {
            const res = await sendBg({
                action: 'AUTO_SELECT_PROVIDER',
                type: opts.type,
                id: opts.id,
                season: opts.season || 1,
                episode: opts.episode || 1,
                imdbId: opts.imdbId || '',
                preferredProviderId: activeProviderId
            });
            rankedCandidates = Array.isArray(res.candidates) ? res.candidates : [];
            if (!res.available || !rankedCandidates.length) {
                spinner.style.display = 'none';
                overlayMsg.textContent = 'Stream Not Available — No working source found for this title.';
                statusEl.textContent = '0 working sources available';
                switchBtn.hidden = true;
                return;
            }
            loadCandidate(0);
        } catch (_) {
            // Fallback cleanly if auto-probe messaging failed
            rankedCandidates = [{ id: activeProviderId, name: activeProviderId, ms: 0, verified: false }];
            loadCandidate(0);
        }
    }

    async function launchAccordingToMode(opts) {
        const settings = await Storage.getSettings();
        if (settings.openMode === 'modal') {
            return openCinemaModal(opts);
        }
        if (settings.openMode === 'direct_tab') {
            const prov = Providers.findProvider(
                settings.defaultProviderId,
                settings.customProviders,
                settings.remoteProviders,
                settings.remoteDisabledIds
            );
            const url = Providers.buildEmbedUrl(prov, opts);
            if (url) {
                if (settings.openInNewTab !== false) {
                    window.open(url, '_blank', 'noopener');
                } else {
                    window.location.href = url;
                }
            }
            return;
        }
        return openStudioPlayer(opts);
    }

    function insertIntoTmdbActionBar(dock) {
        if (isMobile()) {
            const anchor = document.querySelector('div.trailer.ml-2')
                || document.querySelector('span.certification')
                || document.querySelector('section.header .title')
                || document.querySelector('ul.auto.actions');
            if (!anchor || !anchor.parentElement) return false;
            dock.classList.add('cf-mobile-dock');
            anchor.parentElement.insertBefore(dock, anchor.nextSibling);
            return true;
        }

        const actionsList = document.querySelector('ul.auto.actions');
        if (actionsList) {
            const li = document.createElement('li');
            li.className = 'cf-injected-item';
            li.style.listStyle = 'none';
            li.appendChild(dock);
            actionsList.appendChild(li);
            return true;
        }

        const refBtn = document.querySelector('.play_trailer') || document.querySelector('.watchlist');
        if (refBtn && refBtn.parentElement) {
            refBtn.parentElement.appendChild(dock);
            return true;
        }
        return false;
    }

    function watchDomUntilInjected(tryInject) {
        if (tryInject()) return;
        let attempts = 0;
        const observer = new MutationObserver(() => {
            attempts++;
            if (tryInject() || attempts > 80) {
                observer.disconnect();
            }
        });
        observer.observe(document.documentElement, { childList: true, subtree: true });
        window.addEventListener('load', () => {
            if (tryInject()) observer.disconnect();
        });
    }

    function removeAllInjectedUi() {
        ['cf-movie-dock', 'cf-tv-dock', 'cf-imdb-dock', 'cf-cinema-modal'].forEach((id) => {
            const node = document.getElementById(id);
            if (node) node.remove();
        });
        document.querySelectorAll('.cf-injected-item').forEach((li) => li.remove());
    }

    function bindMasterToggleLifecycle(onEnable, onDisable) {
        let isEnabled = false;

        async function apply(enabled) {
            if (enabled === isEnabled) return;
            isEnabled = enabled;
            if (enabled) {
                if (typeof onEnable === 'function') onEnable();
            } else {
                removeAllInjectedUi();
                if (typeof onDisable === 'function') onDisable();
            }
        }

        Storage.getSettings().then((s) => {
            apply(s.extensionEnabled !== false);
        });

        if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area === 'local' && changes[Storage.STORAGE_KEYS.SETTINGS]) {
                    const next = changes[Storage.STORAGE_KEYS.SETTINGS].newValue || {};
                    apply(next.extensionEnabled !== false);
                }
            });
        }
    }

    root.CineForgeContent = {
        getTmdbIdFromUrl,
        getImdbIdFromUrl,
        isMobile,
        sendBg,
        parseSeasonsFromTmdbHtml,
        scrapeCurrentTmdbPageMeta,
        scrapeTvSeasonsZeroKey,
        fetchTvSeasons,
        openStudioPlayer,
        openCinemaModal,
        launchAccordingToMode,
        insertIntoTmdbActionBar,
        watchDomUntilInjected,
        removeAllInjectedUi,
        bindMasterToggleLifecycle
    };
})(typeof globalThis !== 'undefined' ? globalThis : window);
