(function () {
    'use strict';

    const Providers = globalThis.CineForgeProviders;
    const Storage = globalThis.CineForgeStorage;
    const HLS = globalThis.CineForgeHLS;

    const TMDB_IMG = 'https://image.tmdb.org/t/p/';

    const state = {
        type: 'movie',
        id: '',
        season: 1,
        episode: 1,
        imdbId: '',
        urlTitle: '',
        providerId: 'vidlink',
        settings: null,
        providers: [],
        rankedCandidates: [], // Verified & online candidates sorted best-first
        triedIds: new Set(),
        healthMap: new Map(), // id -> { ok, tier, verified, ms, status, error, checking }
        manualOpen: false,
        details: null,
        zeroKeyMode: false,
        seasonsMap: new Map(),
        currentEpisodes: [],
        streams: [],
        streamFilter: 'all',
        tabId: null,
        sandboxOn: false,
        lightsOut: false,
        bookmarked: false,
        activeAbort: null
    };

    const el = {
        shell: document.getElementById('studio-shell'),
        backdrop: document.getElementById('ambient-backdrop'),
        lightsOutVeil: document.getElementById('lights-out-veil'),
        title: document.getElementById('media-title'),
        badge: document.getElementById('media-badge'),
        subtitle: document.getElementById('media-subtitle'),
        frameWrap: document.getElementById('player-frame-wrap'),
        iframe: document.getElementById('stream-iframe'),
        loader: document.getElementById('player-loader'),
        loaderText: document.getElementById('loader-text'),
        unavailableBox: document.getElementById('stream-unavailable'),
        unavailTitle: document.getElementById('unavail-title'),
        unavailDesc: document.getElementById('unavail-desc'),
        btnRetryAuto: document.getElementById('btn-retry-auto'),
        btnForceManual: document.getElementById('btn-force-manual'),
        autoStatusDot: document.getElementById('auto-status-dot'),
        autoSourceBadge: document.getElementById('auto-source-badge'),
        autoOnlineCount: document.getElementById('auto-online-count'),
        serverPills: document.getElementById('server-pills'),
        activeServerHint: document.getElementById('active-server-hint'),
        btnHealthPing: document.getElementById('btn-health-ping'),
        btnNextServer: document.getElementById('btn-next-server'),
        btnToggleManual: document.getElementById('btn-toggle-manual'),
        manualToggleLabel: document.getElementById('manual-toggle-label'),
        episodesPanel: document.getElementById('episodes-panel'),
        seasonPills: document.getElementById('season-pills'),
        episodesGrid: document.getElementById('episodes-grid'),
        infoPoster: document.getElementById('info-poster'),
        genreChips: document.getElementById('genre-chips'),
        overview: document.getElementById('media-overview'),
        recsWrap: document.getElementById('recs-wrap'),
        recsStrip: document.getElementById('recs-strip'),
        streamsList: document.getElementById('streams-list'),
        streamCounter: document.getElementById('stream-counter'),
        filterTabs: document.getElementById('stream-filter-tabs'),
        manualInput: document.getElementById('manual-stream-input'),
        btnManualInspect: document.getElementById('btn-manual-inspect'),
        downloadJob: document.getElementById('download-job'),
        jobTitle: document.getElementById('job-title'),
        jobBarFill: document.getElementById('job-bar-fill'),
        jobProgressText: document.getElementById('job-progress-text'),
        jobStatsText: document.getElementById('job-stats-text'),
        btnCancelJob: document.getElementById('btn-cancel-job'),
        btnPrevEp: document.getElementById('btn-prev-ep'),
        btnNextEp: document.getElementById('btn-next-ep'),
        btnBookmark: document.getElementById('btn-bookmark'),
        bookmarkLabel: document.getElementById('bookmark-label'),
        btnLightsOut: document.getElementById('btn-lights-out'),
        btnShortcuts: document.getElementById('btn-shortcuts'),
        shortcutsModal: document.getElementById('shortcuts-modal'),
        btnCloseShortcuts: document.getElementById('btn-close-shortcuts'),
        btnSandbox: document.getElementById('btn-sandbox'),
        sandboxLabel: document.getElementById('sandbox-label'),
        btnReload: document.getElementById('btn-reload'),
        btnExternal: document.getElementById('btn-external'),
        btnToggleSniffer: document.getElementById('btn-toggle-sniffer'),
        btnRefreshStreams: document.getElementById('btn-refresh-streams'),
        btnClearStreams: document.getElementById('btn-clear-streams'),
        toastStack: document.getElementById('toast-stack')
    };

    function sendBg(payload) {
        return new Promise((resolve, reject) => {
            chrome.runtime.sendMessage(payload, (res) => {
                if (chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                if (!res || !res.ok) {
                    reject(new Error(res && res.error ? res.error : 'Background request failed'));
                    return;
                }
                resolve(res.data);
            });
        });
    }

    function showToast(message, isError) {
        const node = document.createElement('div');
        node.className = `toast-item${isError ? ' error' : ''}`;
        node.textContent = message;
        el.toastStack.appendChild(node);
        setTimeout(() => {
            node.style.opacity = '0';
            node.style.transform = 'translateY(8px)';
            node.style.transition = 'all 0.25s ease';
            setTimeout(() => node.remove(), 260);
        }, 2800);
    }

    async function copyText(text, label) {
        try {
            await navigator.clipboard.writeText(text);
            showToast(`${label} copied!`);
        } catch (_) {
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            showToast(`${label} copied!`);
        }
    }

    function getActiveProvider() {
        return Providers.findProvider(
            state.providerId,
            state.settings.customProviders,
            state.settings.remoteProviders,
            state.settings.remoteDisabledIds
        );
    }

    function buildFilenameBase() {
        const title = state.details
            ? (state.details.title || state.details.name || state.urlTitle || `TMDB_${state.id}`)
            : (state.urlTitle || `TMDB_${state.id}`);
        const year = state.details
            ? ((state.details.release_date || state.details.first_air_date || '').slice(0, 4))
            : '';
        if (state.type === 'tv') {
            const s = String(state.season).padStart(2, '0');
            const e = String(state.episode).padStart(2, '0');
            return HLS.sanitizeFilename(`${title} S${s}E${e}`);
        }
        return HLS.sanitizeFilename(year ? `${title} (${year})` : title);
    }

    function updateUrlBar() {
        const params = new URLSearchParams();
        params.set('type', state.type);
        params.set('id', state.id);
        if (state.type === 'tv') {
            params.set('s', String(state.season));
            params.set('e', String(state.episode));
        }
        params.set('provider', state.providerId);
        if (state.imdbId) params.set('imdb', state.imdbId);
        if (state.urlTitle) params.set('title', state.urlTitle);
        const nextUrl = `${window.location.pathname}?${params.toString()}`;
        window.history.replaceState({}, '', nextUrl);
    }

    function applySandboxAttribute() {
        if (state.sandboxOn) {
            el.iframe.setAttribute(
                'sandbox',
                'allow-scripts allow-same-origin allow-forms allow-presentation allow-encrypted-media'
            );
            el.btnSandbox.classList.add('active');
            el.sandboxLabel.textContent = 'Sandbox: On';
        } else {
            el.iframe.removeAttribute('sandbox');
            el.btnSandbox.classList.remove('active');
            el.sandboxLabel.textContent = 'Sandbox: Off';
        }
    }

    function toggleLightsOut(forceVal) {
        state.lightsOut = forceVal !== undefined ? Boolean(forceVal) : !state.lightsOut;
        document.body.classList.toggle('lights-out', state.lightsOut);
        el.btnLightsOut.classList.toggle('active', state.lightsOut);
    }

    function getCurrentEmbedUrl() {
        const provider = getActiveProvider();
        return Providers.buildEmbedUrl(provider, {
            type: state.type,
            id: state.id,
            season: state.season,
            episode: state.episode,
            imdbId: state.imdbId
        });
    }

    function showUnavailableState(reasonText) {
        el.loader.classList.add('hidden');
        el.iframe.src = 'about:blank';
        el.unavailableBox.hidden = false;
        el.unavailTitle.textContent = state.type === 'tv'
            ? `Episode S${String(state.season).padStart(2, '0')}E${String(state.episode).padStart(2, '0')} Not Available`
            : 'Stream Not Available';
        el.unavailDesc.textContent = reasonText || `Checked ${state.providers.length} sources — none currently have a working stream for this title.`;
        el.autoStatusDot.className = 'dot-indicator dot-rose';
        el.activeServerHint.textContent = 'No working stream found';
        el.autoSourceBadge.hidden = true;
        el.autoOnlineCount.textContent = `0/${state.providers.length} verified`;
    }

    function updateAutoStatusBar(provider, health) {
        el.unavailableBox.hidden = true;
        if (health && health.ok) {
            el.autoStatusDot.className = health.ms > 1300 ? 'dot-indicator dot-cyan' : 'dot-indicator dot-emerald';
            el.activeServerHint.textContent = `Auto-Selected: ${provider.name}`;
            el.autoSourceBadge.hidden = false;
            el.autoSourceBadge.textContent = health.verified ? `${health.ms}ms · Verified` : `${health.ms}ms · Online`;
        } else {
            el.autoStatusDot.className = 'dot-indicator dot-cyan';
            el.activeServerHint.textContent = `Source: ${provider.name}`;
            el.autoSourceBadge.hidden = true;
        }
        const workingCount = state.rankedCandidates.length;
        el.autoOnlineCount.textContent = workingCount > 0 ? `${workingCount}/${state.providers.length} available` : '';
    }

    async function loadStreamInIframe(clearOldStreams) {
        const provider = getActiveProvider();
        const embedUrl = getCurrentEmbedUrl();
        if (!embedUrl) {
            showUnavailableState('Invalid stream URL configuration.');
            return;
        }

        if (clearOldStreams && state.tabId !== null) {
            sendBg({ action: 'CLEAR_TAB_STREAMS', tabId: state.tabId }).catch(() => {});
        }

        el.unavailableBox.hidden = true;
        el.loader.classList.remove('hidden');
        el.loaderText.textContent = `Loading ${provider.name}...`;
        updateAutoStatusBar(provider, state.healthMap.get(provider.id));
        state.triedIds.add(provider.id);

        el.iframe.src = 'about:blank';
        requestAnimationFrame(() => {
            applySandboxAttribute();
            el.iframe.src = embedUrl;
        });

        updateUrlBar();
        renderServerPills();
        saveCurrentHistory();
    }

    async function autoFindAndLoadBestSource(clearOldStreams, preferredId) {
        el.unavailableBox.hidden = true;
        el.loader.classList.remove('hidden');
        el.loaderText.textContent = `Scanning ${state.providers.length} sources for best stream...`;
        el.autoStatusDot.className = 'dot-indicator dot-cyan pulse';
        el.activeServerHint.textContent = 'Auto-finding working stream...';
        el.autoSourceBadge.hidden = true;
        el.btnHealthPing.disabled = true;

        state.triedIds = new Set();
        state.providers.forEach((p) => state.healthMap.set(p.id, { checking: true }));
        renderServerPills();

        try {
            const res = await sendBg({
                action: 'AUTO_SELECT_PROVIDER',
                type: state.type,
                id: state.id,
                season: state.season,
                episode: state.episode,
                imdbId: state.imdbId,
                preferredProviderId: preferredId || ''
            });

            (res.results || []).forEach((r) => state.healthMap.set(r.id, r));
            state.rankedCandidates = Array.isArray(res.candidates) ? res.candidates : [];
            renderServerPills();

            if (!res.available || !res.recommended) {
                const msg = res.allVerifiersRejected
                    ? `Checked ${state.providers.length} sources — this title does not appear to have a working stream available yet.`
                    : `All ${state.providers.length} stream sources are currently unreachable.`;
                showUnavailableState(msg);
                return;
            }

            state.providerId = res.recommended.id;
            await loadStreamInIframe(clearOldStreams);
        } catch (err) {
            // Fallback gracefully to default provider if background probe fails
            state.rankedCandidates = state.providers.map((p) => ({ id: p.id, name: p.name, ok: true }));
            await loadStreamInIframe(clearOldStreams);
        } finally {
            el.btnHealthPing.disabled = false;
        }
    }

    async function saveCurrentHistory() {
        if (!state.id) return;
        const d = state.details || {};
        const epObj = state.currentEpisodes.find((ep) => ep.episode_number === state.episode);
        const posterUrl = d.poster_path
            ? (d.poster_path.startsWith('http') ? d.poster_path : `${TMDB_IMG}w342${d.poster_path}`)
            : '';
        await Storage.upsertHistory({
            type: state.type,
            id: state.id,
            title: d.title || d.name || state.urlTitle || `TMDB #${state.id}`,
            poster: posterUrl,
            backdrop: d.backdrop_path ? `${TMDB_IMG}w780${d.backdrop_path}` : '',
            year: (d.release_date || d.first_air_date || '').slice(0, 4),
            rating: d.vote_average ? d.vote_average.toFixed(1) : '',
            season: state.season,
            episode: state.episode,
            episodeName: epObj ? epObj.name : '',
            providerId: state.providerId
        });
    }

    // ==================== SERVER SWITCHER & HEALTH PING ====================

    function renderServerPills() {
        el.serverPills.innerHTML = '';
        state.providers.forEach((p, idx) => {
            const health = state.healthMap.get(p.id);
            let dotClass = '';
            let tagText = p.badge || 'HD';
            let isDead = false;

            if (health) {
                if (health.checking) {
                    dotClass = 'checking';
                    tagText = '...';
                } else if (health.ok) {
                    dotClass = health.ms > 1300 ? 'slow' : 'ok';
                    tagText = `${health.ms}ms`;
                } else {
                    dotClass = 'dead';
                    tagText = 'DOWN';
                    isDead = true;
                }
            }

            const btn = document.createElement('button');
            btn.className = `server-pill${p.id === state.providerId ? ' active' : ''}${isDead ? ' is-dead' : ''}`;
            btn.title = `${p.name}${idx < 9 ? ` (Key ${idx + 1})` : ''}${health && health.error ? ` — ${health.error}` : ''}`;
            btn.innerHTML = `
                <span class="srv-left">
                    <span class="health-dot ${dotClass}"></span>
                    <span class="server-name"></span>
                </span>
                <span class="server-tag"></span>
            `;
            btn.querySelector('.server-name').textContent = p.name;
            btn.querySelector('.server-tag').textContent = tagText;
            btn.addEventListener('click', () => {
                if (state.providerId === p.id) return;
                state.providerId = p.id;
                loadStreamInIframe(true);
            });
            el.serverPills.appendChild(btn);
        });
    }

    async function runHealthPing() {
        await autoFindAndLoadBestSource(true, '');
    }

    function switchToNextWorkingServer() {
        const pool = state.rankedCandidates.length
            ? state.rankedCandidates
            : state.providers.filter((p) => {
                const h = state.healthMap.get(p.id);
                return !h || h.ok;
            });

        if (!pool.length) {
            showUnavailableState('No working backup sources available for this title.');
            showToast('No working backup sources found', true);
            return;
        }

        // First try an untried ranked backup, then cycle cleanly through verified pool
        let next = pool.find((c) => c.id !== state.providerId && !state.triedIds.has(c.id));
        if (!next) {
            const currIdx = pool.findIndex((c) => c.id === state.providerId);
            if (pool.length === 1) {
                showToast(`Only ${pool[0].name} is currently online for this title.`);
                return;
            }
            next = pool[(currIdx + 1) % pool.length];
        }

        state.providerId = next.id;
        loadStreamInIframe(true);
        showToast(`Switched to backup: ${next.name}`);
    }

    // ==================== METADATA & ZERO-KEY FALLBACK ====================

    function updateHeaderMeta() {
        const d = state.details || {};
        const name = d.title || d.name || state.urlTitle || `TMDB #${state.id}`;
        const year = (d.release_date || d.first_air_date || '').slice(0, 4);
        const rating = d.vote_average ? `★ ${d.vote_average.toFixed(1)}` : '';

        el.title.textContent = name;
        document.title = `${name} — Demo - TMDB Streaming`;

        if (state.type === 'tv') {
            el.badge.textContent = `S${String(state.season).padStart(2, '0')} · E${String(state.episode).padStart(2, '0')}`;
            const epObj = state.currentEpisodes.find((e) => e.episode_number === state.episode);
            const epTitle = epObj && epObj.name ? ` · ${epObj.name}` : '';
            const modeNote = state.zeroKeyMode ? 'Zero-Key Mode' : 'TV Series';
            el.subtitle.textContent = [year, rating, `${modeNote}${epTitle}`].filter(Boolean).join('  •  ');
        } else {
            el.badge.textContent = 'MOVIE';
            const runtime = d.runtime ? `${d.runtime} min` : '';
            const modeNote = state.zeroKeyMode ? 'Zero-Key Mode' : '';
            el.subtitle.textContent = [year, rating, runtime, modeNote].filter(Boolean).join('  •  ') || 'Cinema Stream Ready';
        }

        if (d.backdrop_path) {
            el.backdrop.style.backgroundImage = `url("${TMDB_IMG}w1280${d.backdrop_path}")`;
        }
        if (d.poster_path) {
            el.infoPoster.src = d.poster_path.startsWith('http') ? d.poster_path : `${TMDB_IMG}w342${d.poster_path}`;
            el.infoPoster.hidden = false;
        }
        el.overview.textContent = d.overview || (state.zeroKeyMode ? 'Running in Zero-Key Fallback mode — playback and downloading work normally.' : 'No synopsis available.');

        el.genreChips.innerHTML = '';
        (d.genres || []).forEach((g) => {
            const chip = document.createElement('span');
            chip.className = 'genre-chip';
            chip.textContent = g.name;
            el.genreChips.appendChild(chip);
        });

        const recs = d.recommendations && Array.isArray(d.recommendations.results)
            ? d.recommendations.results.slice(0, 10)
            : [];
        if (recs.length) {
            el.recsWrap.hidden = false;
            el.recsStrip.innerHTML = '';
            recs.forEach((item) => {
                const rType = item.media_type === 'tv' || (state.type === 'tv' && !item.title) ? 'tv' : 'movie';
                const card = document.createElement('button');
                card.className = 'rec-card';
                const poster = item.poster_path ? `${TMDB_IMG}w185${item.poster_path}` : '';
                card.innerHTML = `<img alt="" loading="lazy"><div class="rec-card-title"></div>`;
                const img = card.querySelector('img');
                if (poster) img.src = poster;
                card.querySelector('.rec-card-title').textContent = item.title || item.name || 'Untitled';
                card.addEventListener('click', () => {
                    window.location.href = chrome.runtime.getURL(
                        `player/player.html?type=${rType}&id=${item.id}&s=1&e=1&provider=${encodeURIComponent(state.providerId)}`
                    );
                });
                el.recsStrip.appendChild(card);
            });
        }
    }

    function updatePrevNextButtons() {
        if (state.type !== 'tv' || !state.currentEpisodes.length) {
            el.btnPrevEp.hidden = true;
            el.btnNextEp.hidden = true;
            return;
        }
        el.btnPrevEp.hidden = false;
        el.btnNextEp.hidden = false;
        const idx = state.currentEpisodes.findIndex((e) => e.episode_number === state.episode);
        el.btnPrevEp.disabled = idx <= 0;
        el.btnNextEp.disabled = idx < 0 || idx >= state.currentEpisodes.length - 1;
        el.btnPrevEp.style.opacity = el.btnPrevEp.disabled ? '0.45' : '1';
        el.btnNextEp.style.opacity = el.btnNextEp.disabled ? '0.45' : '1';
    }

    function buildSyntheticEpisodes(count) {
        const safeCount = Math.max(1, Math.min(100, Number(count) || 24));
        return Array.from({ length: safeCount }, (_, i) => ({
            episode_number: i + 1,
            name: `Episode ${i + 1}`,
            still_path: '',
            air_date: '',
            runtime: 0
        }));
    }

    async function loadSeasonEpisodes(seasonNum) {
        state.season = Number(seasonNum);
        el.seasonPills.querySelectorAll('.season-pill').forEach((btn) => {
            btn.classList.toggle('active', Number(btn.dataset.season) === state.season);
        });

        let seasonData = state.seasonsMap.get(state.season);
        if (!seasonData) {
            if (state.zeroKeyMode) {
                const sObj = (state.details && state.details.seasons || []).find((s) => s.season_number === state.season);
                seasonData = { episodes: buildSyntheticEpisodes(sObj ? sObj.episode_count : 24) };
                state.seasonsMap.set(state.season, seasonData);
            } else {
                el.episodesGrid.innerHTML = '<div style="color:#98a8cc;font-size:12px;padding:12px;">Loading episodes...</div>';
                try {
                    seasonData = await sendBg({
                        action: 'TMDB_GET_SEASON',
                        id: state.id,
                        season: state.season
                    });
                    state.seasonsMap.set(state.season, seasonData);
                } catch (_) {
                    // Fallback gracefully to synthetic episode numbers if TMDB season call fails
                    const sObj = (state.details && state.details.seasons || []).find((s) => s.season_number === state.season);
                    seasonData = { episodes: buildSyntheticEpisodes(sObj ? sObj.episode_count : 24) };
                    state.seasonsMap.set(state.season, seasonData);
                }
            }
        }

        state.currentEpisodes = Array.isArray(seasonData.episodes) ? seasonData.episodes : [];
        if (state.currentEpisodes.length && !state.currentEpisodes.some((e) => e.episode_number === state.episode)) {
            state.episode = state.currentEpisodes[0].episode_number;
        }

        el.episodesGrid.innerHTML = '';
        state.currentEpisodes.forEach((ep) => {
            const card = document.createElement('button');
            card.className = `ep-card${ep.episode_number === state.episode ? ' active' : ''}`;
            const thumb = ep.still_path ? `${TMDB_IMG}w300${ep.still_path}` : '';
            card.innerHTML = `
                <div class="ep-thumb-wrap">
                    ${thumb ? `<img src="${thumb}" alt="" loading="lazy">` : ''}
                    <span class="ep-num-badge">EP ${ep.episode_number}</span>
                    ${ep.runtime ? `<span class="ep-runtime-badge">${ep.runtime}m</span>` : ''}
                </div>
                <div class="ep-info">
                    <div class="ep-title"></div>
                    <div class="ep-date"></div>
                </div>
            `;
            card.querySelector('.ep-title').textContent = ep.name || `Episode ${ep.episode_number}`;
            card.querySelector('.ep-date').textContent = ep.air_date || '';
            card.addEventListener('click', () => {
                state.episode = ep.episode_number;
                el.episodesGrid.querySelectorAll('.ep-card').forEach((c) => c.classList.remove('active'));
                card.classList.add('active');
                updateHeaderMeta();
                updatePrevNextButtons();
                autoFindAndLoadBestSource(true, state.providerId);
            });
            el.episodesGrid.appendChild(card);
        });

        updateHeaderMeta();
        updatePrevNextButtons();
    }

    function renderSeasonsBar() {
        const seasons = (state.details && Array.isArray(state.details.seasons))
            ? state.details.seasons.filter((s) => s.episode_count > 0)
            : [];
        if (!seasons.length) return;

        seasons.sort((a, b) => {
            if (a.season_number === 0) return 1;
            if (b.season_number === 0) return -1;
            return a.season_number - b.season_number;
        });

        if (!seasons.some((s) => s.season_number === state.season)) {
            state.season = seasons[0].season_number;
        }

        el.episodesPanel.hidden = false;
        el.seasonPills.innerHTML = '';
        seasons.forEach((s) => {
            const pill = document.createElement('button');
            pill.className = `season-pill${s.season_number === state.season ? ' active' : ''}`;
            pill.dataset.season = String(s.season_number);
            pill.textContent = s.season_number === 0 ? 'Specials' : `S${s.season_number}`;
            pill.addEventListener('click', () => {
                state.episode = 1;
                loadSeasonEpisodes(s.season_number).then(() => autoFindAndLoadBestSource(true, state.providerId));
            });
            el.seasonPills.appendChild(pill);
        });
    }

    function goPrevEpisode() {
        const idx = state.currentEpisodes.findIndex((e) => e.episode_number === state.episode);
        if (idx > 0) {
            state.episode = state.currentEpisodes[idx - 1].episode_number;
            loadSeasonEpisodes(state.season);
            autoFindAndLoadBestSource(true, state.providerId);
        }
    }

    function goNextEpisode() {
        const idx = state.currentEpisodes.findIndex((e) => e.episode_number === state.episode);
        if (idx >= 0 && idx < state.currentEpisodes.length - 1) {
            state.episode = state.currentEpisodes[idx + 1].episode_number;
            loadSeasonEpisodes(state.season);
            autoFindAndLoadBestSource(true, state.providerId);
        }
    }

    // ==================== STREAM SNIFFER & HLS/MP4 DOWNLOADER ====================

    function updateStreamCounter() {
        const videoCount = state.streams.filter((s) => s.kind !== 'subtitle').length;
        const total = videoCount || state.streams.length;
        el.streamCounter.textContent = String(total);
        el.streamCounter.classList.toggle('has-items', total > 0);
    }

    function getFilteredStreams() {
        if (state.streamFilter === 'video') {
            return state.streams.filter((s) => s.kind !== 'subtitle');
        }
        if (state.streamFilter === 'subtitle') {
            return state.streams.filter((s) => s.kind === 'subtitle');
        }
        return state.streams;
    }

    function renderStreams() {
        updateStreamCounter();
        const items = getFilteredStreams();
        el.streamsList.innerHTML = '';

        if (!items.length) {
            el.streamsList.innerHTML = `
                <div class="empty-sniffer">
                    <div class="radar-ring"></div>
                    <div class="empty-title">Listening for video streams...</div>
                    <div class="empty-sub">Press Play inside the player above. Detected M3U8, MP4 &amp; subtitle URLs appear here automatically.</div>
                </div>
            `;
            return;
        }

        const baseName = buildFilenameBase();

        items.forEach((stream) => {
            const card = document.createElement('div');
            card.className = 'stream-card';

            const host = (() => {
                try { return new URL(stream.url).hostname; } catch (_) { return 'stream'; }
            })();
            const sizeStr = stream.contentLength ? HLS.formatBytes(stream.contentLength) : host;
            const cmds = HLS.buildDownloadCommands(stream, baseName);

            card.innerHTML = `
                <div class="stream-card-top">
                    <span class="kind-badge kind-${stream.kind}"></span>
                    <span class="stream-size"></span>
                </div>
                <div class="stream-url"></div>
                <div class="stream-actions">
                    <button class="s-btn s-btn-dl" data-act="download"></button>
                    <button class="s-btn" data-act="ytdlp">Copy yt-dlp</button>
                    <button class="s-btn" data-act="ffmpeg">Copy FFmpeg</button>
                    <button class="s-btn" data-act="nm3u8dl">Copy N_m3u8DL</button>
                    <button class="s-btn" data-act="url">Copy URL</button>
                </div>
            `;

            card.querySelector('.kind-badge').textContent = stream.label || stream.kind.toUpperCase();
            card.querySelector('.stream-size').textContent = sizeStr;
            card.querySelector('.stream-url').textContent = stream.url;

            const dlBtn = card.querySelector('[data-act="download"]');
            if (stream.kind === 'hls') {
                dlBtn.textContent = '⬇ Inspect & Download HLS Video';
                dlBtn.addEventListener('click', () => inspectAndOfferHls(stream, card, dlBtn));
            } else if (stream.kind === 'dash') {
                dlBtn.textContent = '⚡ Copy yt-dlp Command (DASH)';
                dlBtn.addEventListener('click', () => copyText(cmds.ytdlp, 'yt-dlp DASH command'));
            } else {
                dlBtn.textContent = stream.kind === 'subtitle'
                    ? `⬇ Download Subtitle (.${stream.ext || 'vtt'})`
                    : `⬇ Direct Download (.${stream.ext || 'mp4'})`;
                dlBtn.addEventListener('click', () => startDirectDownload(stream));
            }

            card.querySelector('[data-act="ytdlp"]').addEventListener('click', () => copyText(cmds.ytdlp, 'yt-dlp command'));
            card.querySelector('[data-act="ffmpeg"]').addEventListener('click', () => copyText(cmds.ffmpeg, 'FFmpeg command'));
            card.querySelector('[data-act="nm3u8dl"]').addEventListener('click', () => copyText(cmds.nm3u8dl, 'N_m3u8DL-RE command'));
            card.querySelector('[data-act="url"]').addEventListener('click', () => copyText(stream.url, 'Stream URL'));

            el.streamsList.appendChild(card);
        });
    }

    async function startDirectDownload(stream) {
        try {
            showToast('Starting browser download...');
            const res = await sendBg({
                action: 'DOWNLOAD_DIRECT',
                url: stream.url,
                filename: buildFilenameBase(),
                ext: stream.ext || 'mp4',
                referer: stream.referer || '',
                origin: stream.origin || '',
                saveAs: true
            });
            showToast(`Downloading: ${res.filename}`);
        } catch (err) {
            showToast(`Direct download blocked (${err.message}). Try Copy yt-dlp / FFmpeg!`, true);
        }
    }

    async function fetchWithSpoofedHeaders(url, stream, slot, signal) {
        if (stream.referer || stream.origin) {
            await sendBg({
                action: 'APPLY_FETCH_HEADERS',
                slot,
                url,
                referer: stream.referer || '',
                origin: stream.origin || ''
            });
        }
        const resp = await fetch(url, { signal, credentials: 'omit' });
        if (!resp.ok) {
            throw new Error(`HTTP ${resp.status}`);
        }
        return resp;
    }

    async function inspectAndOfferHls(stream, cardEl, triggerBtn) {
        const existingBox = cardEl.querySelector('.variant-box');
        if (existingBox) {
            existingBox.remove();
            return;
        }

        const originalLabel = triggerBtn.textContent;
        triggerBtn.textContent = 'Parsing M3U8 playlist...';
        triggerBtn.disabled = true;

        try {
            const resp = await fetchWithSpoofedHeaders(stream.url, stream, 1);
            const text = await resp.text();
            if (!text.includes('#EXTM3U')) {
                throw new Error('Response is not a valid M3U8 playlist');
            }
            const parsed = HLS.parseM3U8(text, stream.url);

            const box = document.createElement('div');
            box.className = 'variant-box';

            if (parsed.isMaster) {
                parsed.variants.forEach((variant) => {
                    const row = document.createElement('div');
                    row.className = 'variant-row';
                    const kbps = variant.bandwidth ? `${Math.round(variant.bandwidth / 1000)} kbps` : '';
                    row.innerHTML = `
                        <div>
                            <div class="variant-label"></div>
                            <div class="variant-sub"></div>
                        </div>
                        <button class="cf-btn cf-btn-mini">Download</button>
                    `;
                    row.querySelector('.variant-label').textContent = variant.label;
                    row.querySelector('.variant-sub').textContent = [variant.resolution, kbps].filter(Boolean).join(' · ');
                    row.querySelector('button').addEventListener('click', () => {
                        downloadMediaPlaylist(
                            Object.assign({}, stream, { url: variant.url }),
                            variant.label
                        );
                    });
                    box.appendChild(row);
                });
            } else if (parsed.segments.length > 0) {
                const dur = HLS.formatDuration(parsed.totalDuration);
                const row = document.createElement('div');
                row.className = 'variant-row';
                row.innerHTML = `
                    <div>
                        <div class="variant-label">${parsed.segments.length} segments ${dur ? `· ${dur}` : ''}</div>
                        <div class="variant-sub">${parsed.hasDrm ? 'DRM Encrypted — use CLI' : (parsed.isFmp4 ? 'fMP4 Stream' : 'MPEG-TS Stream')}</div>
                    </div>
                    <button class="cf-btn cf-btn-mini">${parsed.hasDrm ? 'Copy CLI' : 'Download'}</button>
                `;
                row.querySelector('button').addEventListener('click', () => {
                    if (parsed.hasDrm) {
                        const cmds = HLS.buildDownloadCommands(stream, buildFilenameBase());
                        copyText(cmds.nm3u8dl, 'N_m3u8DL-RE command');
                    } else {
                        downloadParsedHls(stream, parsed, 'HLS');
                    }
                });
                box.appendChild(row);
            } else {
                throw new Error('No downloadable segments found in playlist');
            }

            cardEl.appendChild(box);
        } catch (err) {
            showToast(`Playlist inspect failed (${err.message}). Use Copy yt-dlp / FFmpeg.`, true);
        } finally {
            triggerBtn.textContent = originalLabel;
            triggerBtn.disabled = false;
            sendBg({ action: 'CLEAR_FETCH_HEADERS' }).catch(() => {});
        }
    }

    async function downloadMediaPlaylist(stream, qualityLabel) {
        if (state.activeAbort) {
            showToast('Another download is already running — cancel it first.', true);
            return;
        }
        try {
            const resp = await fetchWithSpoofedHeaders(stream.url, stream, 2);
            const text = await resp.text();
            const parsed = HLS.parseM3U8(text, stream.url);
            if (!parsed.segments.length) {
                throw new Error('Empty media playlist');
            }
            if (parsed.hasDrm) {
                showToast('This stream uses DRM (SAMPLE-AES); use yt-dlp or N_m3u8DL-RE.', true);
                return;
            }
            await downloadParsedHls(stream, parsed, qualityLabel);
        } catch (err) {
            showToast(`HLS fetch failed: ${err.message}`, true);
            sendBg({ action: 'CLEAR_FETCH_HEADERS' }).catch(() => {});
        }
    }

    async function downloadParsedHls(stream, parsed, qualityLabel) {
        if (state.activeAbort) {
            showToast('Another download is already running.', true);
            return;
        }

        const abortController = new AbortController();
        state.activeAbort = abortController;
        const signal = abortController.signal;

        const baseName = buildFilenameBase();
        const ext = parsed.isFmp4 ? 'mp4' : 'ts';
        const outFilename = `${baseName}${qualityLabel ? ` [${qualityLabel}]` : ''}.${ext}`;

        el.downloadJob.hidden = false;
        el.jobTitle.textContent = `Downloading ${outFilename}`;
        el.jobBarFill.style.width = '2%';
        el.jobProgressText.textContent = `0 / ${parsed.segments.length} segments`;
        el.jobStatsText.textContent = '0 MB';

        try {
            const segments = parsed.segments;
            const results = new Array(segments.length);
            const keyCache = new Map();
            let completed = 0;
            let totalBytes = 0;

            const firstSegUrl = segments[0].url;
            if (stream.referer || stream.origin) {
                await sendBg({
                    action: 'APPLY_FETCH_HEADERS',
                    slot: 3,
                    url: firstSegUrl,
                    referer: stream.referer || '',
                    origin: stream.origin || ''
                });
            }

            let initChunk = null;
            if (parsed.initMap && parsed.initMap.uri) {
                const initResp = await fetchWithSpoofedHeaders(parsed.initMap.uri, stream, 4, signal);
                initChunk = new Uint8Array(await initResp.arrayBuffer());
                totalBytes += initChunk.byteLength;
            }

            async function getAesKey(keyUri) {
                if (keyCache.has(keyUri)) return keyCache.get(keyUri);
                const keyResp = await fetchWithSpoofedHeaders(keyUri, stream, 5, signal);
                const buf = await keyResp.arrayBuffer();
                keyCache.set(keyUri, buf);
                return buf;
            }

            const CONCURRENCY = 6;
            let nextIndex = 0;

            async function worker() {
                while (nextIndex < segments.length) {
                    if (signal.aborted) throw new Error('Cancelled');
                    const idx = nextIndex++;
                    const seg = segments[idx];

                    let attempt = 0;
                    let dataBuf = null;
                    while (attempt < 3) {
                        attempt++;
                        try {
                            const r = await fetch(seg.url, { signal, credentials: 'omit' });
                            if (!r.ok) throw new Error(`HTTP ${r.status}`);
                            dataBuf = await r.arrayBuffer();
                            break;
                        } catch (e) {
                            if (signal.aborted || attempt >= 3) throw e;
                            await new Promise((res) => setTimeout(res, 400 * attempt));
                        }
                    }

                    if (seg.key && seg.key.method === 'AES-128' && seg.key.uri) {
                        const keyBuf = await getAesKey(seg.key.uri);
                        const iv = HLS.hexIvToBytes(seg.key.iv, seg.sequence);
                        dataBuf = await HLS.decryptAes128(dataBuf, keyBuf, iv);
                    }

                    const u8 = new Uint8Array(dataBuf);
                    results[idx] = u8;
                    totalBytes += u8.byteLength;
                    completed++;

                    const pct = Math.round((completed / segments.length) * 100);
                    el.jobBarFill.style.width = `${pct}%`;
                    el.jobProgressText.textContent = `${completed} / ${segments.length} segments (${pct}%)`;
                    el.jobStatsText.textContent = HLS.formatBytes(totalBytes);
                }
            }

            await Promise.all(Array.from({ length: Math.min(CONCURRENCY, segments.length) }, () => worker()));

            el.jobTitle.textContent = 'Merging video file...';
            const orderedChunks = initChunk ? [initChunk, ...results] : results;
            const merged = HLS.mergeUint8Arrays(orderedChunks);
            const mime = parsed.isFmp4 ? 'video/mp4' : 'video/mp2t';
            const blob = new Blob([merged], { type: mime });
            const blobUrl = URL.createObjectURL(blob);

            await new Promise((resolve, reject) => {
                chrome.downloads.download(
                    { url: blobUrl, filename: outFilename, saveAs: true },
                    (downloadId) => {
                        setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
                        if (chrome.runtime.lastError || !downloadId) {
                            reject(new Error(chrome.runtime.lastError ? chrome.runtime.lastError.message : 'Save failed'));
                            return;
                        }
                        resolve(downloadId);
                    }
                );
            });

            showToast(`Saved ${outFilename} (${HLS.formatBytes(totalBytes)})!`);
        } catch (err) {
            if (err.message === 'Cancelled' || err.name === 'AbortError') {
                showToast('HLS download cancelled.');
            } else {
                showToast(`HLS download error: ${err.message}. Try Copy FFmpeg / yt-dlp.`, true);
            }
        } finally {
            state.activeAbort = null;
            el.downloadJob.hidden = true;
            sendBg({ action: 'CLEAR_FETCH_HEADERS' }).catch(() => {});
        }
    }

    async function refreshStreamsFromBg() {
        try {
            const res = await sendBg({ action: 'GET_TAB_STREAMS', tabId: state.tabId });
            state.tabId = res.tabId;
            state.streams = Array.isArray(res.streams) ? res.streams : [];
            renderStreams();
        } catch (_) {
            // Ignore transient error
        }
    }

    function bindEvents() {
        el.iframe.addEventListener('load', () => {
            if (el.iframe.src && el.iframe.src !== 'about:blank') {
                el.loader.classList.add('hidden');
            }
        });

        el.btnReload.addEventListener('click', () => loadStreamInIframe(false));
        el.btnHealthPing.addEventListener('click', runHealthPing);
        el.btnNextServer.addEventListener('click', switchToNextWorkingServer);
        el.btnRetryAuto.addEventListener('click', () => autoFindAndLoadBestSource(true, ''));
        el.btnForceManual.addEventListener('click', () => {
            state.manualOpen = true;
            el.serverPills.hidden = false;
            el.manualToggleLabel.textContent = 'Manual ▴';
            el.unavailableBox.hidden = true;
            loadStreamInIframe(false);
        });
        el.btnToggleManual.addEventListener('click', () => {
            state.manualOpen = !state.manualOpen;
            el.serverPills.hidden = !state.manualOpen;
            el.manualToggleLabel.textContent = state.manualOpen ? 'Manual ▴' : 'Manual ▾';
        });

        el.btnLightsOut.addEventListener('click', () => toggleLightsOut());
        el.lightsOutVeil.addEventListener('click', () => toggleLightsOut(false));

        el.btnShortcuts.addEventListener('click', () => {
            el.shortcutsModal.hidden = !el.shortcutsModal.hidden;
        });
        el.btnCloseShortcuts.addEventListener('click', () => {
            el.shortcutsModal.hidden = true;
        });
        el.shortcutsModal.addEventListener('click', (e) => {
            if (e.target === el.shortcutsModal) el.shortcutsModal.hidden = true;
        });

        el.btnExternal.addEventListener('click', () => {
            const url = getCurrentEmbedUrl();
            if (url) window.open(url, '_blank', 'noopener');
        });

        el.btnSandbox.addEventListener('click', () => {
            state.sandboxOn = !state.sandboxOn;
            Storage.saveSettings({ sandboxIframe: state.sandboxOn });
            loadStreamInIframe(false);
            showToast(state.sandboxOn ? 'Sandbox ON (pop-ups blocked; turn off if player refuses to load)' : 'Sandbox OFF');
        });

        el.btnToggleSniffer.addEventListener('click', () => {
            el.shell.classList.toggle('sniffer-collapsed');
        });

        el.btnBookmark.addEventListener('click', async () => {
            const d = state.details || {};
            const posterUrl = d.poster_path
                ? (d.poster_path.startsWith('http') ? d.poster_path : `${TMDB_IMG}w342${d.poster_path}`)
                : '';
            const res = await Storage.toggleBookmark({
                type: state.type,
                id: state.id,
                title: d.title || d.name || state.urlTitle || `TMDB #${state.id}`,
                poster: posterUrl,
                year: (d.release_date || d.first_air_date || '').slice(0, 4),
                rating: d.vote_average ? d.vote_average.toFixed(1) : ''
            });
            state.bookmarked = res.saved;
            el.btnBookmark.classList.toggle('active', state.bookmarked);
            el.bookmarkLabel.textContent = state.bookmarked ? 'Saved' : 'Save';
            showToast(state.bookmarked ? 'Added to Watchlist!' : 'Removed from Watchlist');
        });

        el.btnPrevEp.addEventListener('click', goPrevEpisode);
        el.btnNextEp.addEventListener('click', goNextEpisode);

        el.filterTabs.addEventListener('click', (e) => {
            const btn = e.target.closest('.filter-tab');
            if (!btn) return;
            state.streamFilter = btn.dataset.filter || 'all';
            el.filterTabs.querySelectorAll('.filter-tab').forEach((t) => t.classList.remove('active'));
            btn.classList.add('active');
            renderStreams();
        });

        el.btnRefreshStreams.addEventListener('click', () => {
            refreshStreamsFromBg();
            showToast('Stream list refreshed');
        });

        el.btnClearStreams.addEventListener('click', async () => {
            if (state.tabId !== null) {
                await sendBg({ action: 'CLEAR_TAB_STREAMS', tabId: state.tabId }).catch(() => {});
            }
            state.streams = [];
            renderStreams();
        });

        el.btnCancelJob.addEventListener('click', () => {
            if (state.activeAbort) {
                state.activeAbort.abort();
            }
        });

        el.btnManualInspect.addEventListener('click', () => {
            const rawUrl = el.manualInput.value.trim();
            if (!/^https?:\/\//i.test(rawUrl)) {
                showToast('Please paste a valid http(s) .m3u8 or .mp4 URL', true);
                return;
            }
            const classified = HLS.classifyStreamUrl(rawUrl, '') || {
                kind: /\.m3u8/i.test(rawUrl) ? 'hls' : 'direct',
                label: /\.m3u8/i.test(rawUrl) ? 'HLS M3U8' : 'MANUAL',
                ext: /\.m3u8/i.test(rawUrl) ? 'ts' : 'mp4',
                priority: 100
            };
            state.streams.unshift({
                id: `manual_${Date.now()}`,
                url: rawUrl,
                kind: classified.kind,
                label: classified.label,
                ext: classified.ext,
                priority: 110,
                referer: '',
                origin: '',
                userAgent: navigator.userAgent,
                contentLength: 0,
                capturedAt: Date.now()
            });
            el.manualInput.value = '';
            renderStreams();
            showToast('Added manual stream URL!');
        });

        // Keyboard Shortcuts
        document.addEventListener('keydown', (e) => {
            const tag = e.target && e.target.tagName ? e.target.tagName.toLowerCase() : '';
            if (tag === 'input' || tag === 'textarea' || e.ctrlKey || e.metaKey || e.altKey) return;

            if (e.key === 'Escape') {
                if (!el.shortcutsModal.hidden) el.shortcutsModal.hidden = true;
                else if (state.lightsOut) toggleLightsOut(false);
                return;
            }

            if (e.key === '?') {
                el.shortcutsModal.hidden = !el.shortcutsModal.hidden;
                return;
            }

            if (/^[1-9]$/.test(e.key)) {
                const idx = parseInt(e.key, 10) - 1;
                if (state.providers[idx] && state.providers[idx].id !== state.providerId) {
                    state.providerId = state.providers[idx].id;
                    loadStreamInIframe(true);
                    showToast(`Server ${e.key}: ${state.providers[idx].name}`);
                }
                return;
            }

            const k = e.key.toLowerCase();
            if (k === 'n') {
                switchToNextWorkingServer();
            } else if (k === 'l') {
                toggleLightsOut();
            } else if (k === 'd') {
                el.shell.classList.toggle('sniffer-collapsed');
            } else if (k === 'r') {
                loadStreamInIframe(false);
                showToast('Reloading stream...');
            } else if (k === 'f') {
                if (document.fullscreenElement) {
                    document.exitFullscreen().catch(() => {});
                } else if (el.frameWrap.requestFullscreen) {
                    el.frameWrap.requestFullscreen().catch(() => {});
                }
            } else if (e.key === '[' && state.type === 'tv') {
                goPrevEpisode();
            } else if (e.key === ']' && state.type === 'tv') {
                goNextEpisode();
            }
        });

        chrome.runtime.onMessage.addListener((msg) => {
            if (msg && msg.action === 'STREAMS_UPDATED') {
                if (state.tabId === null || msg.tabId === state.tabId) {
                    state.streams = Array.isArray(msg.streams) ? msg.streams : [];
                    renderStreams();
                }
            }
        });
    }

    async function init() {
        const params = new URLSearchParams(window.location.search);
        state.type = params.get('type') === 'tv' ? 'tv' : 'movie';
        state.id = params.get('id') || '';
        state.season = Math.max(0, parseInt(params.get('s') || '1', 10) || 1);
        state.episode = Math.max(1, parseInt(params.get('e') || '1', 10) || 1);
        state.imdbId = params.get('imdb') || '';
        state.urlTitle = params.get('title') || '';

        state.settings = await Storage.getSettings();
        state.providers = Providers.getProvidersFromSettings(state.settings);
        state.providerId = params.get('provider') || state.settings.defaultProviderId || state.providers[0].id;
        state.sandboxOn = Boolean(state.settings.sandboxIframe);

        if (chrome.tabs && chrome.tabs.getCurrent) {
            chrome.tabs.getCurrent((tab) => {
                if (tab && tab.id !== undefined) {
                    state.tabId = tab.id;
                    refreshStreamsFromBg();
                }
            });
        }

        bindEvents();
        renderServerPills();

        if (!state.id) {
            el.title.textContent = 'No Media Selected';
            el.subtitle.textContent = 'Open any movie or TV show on TMDB or IMDb and click Watch & Download.';
            el.loader.classList.add('hidden');
            return;
        }

        const bookmarks = await Storage.getBookmarks();
        state.bookmarked = bookmarks.some((b) => b.type === state.type && String(b.id) === String(state.id));
        el.btnBookmark.classList.toggle('active', state.bookmarked);
        el.bookmarkLabel.textContent = state.bookmarked ? 'Saved' : 'Save';

        // Automatically scan all configured sources and load the fastest verified stream (or show Not Available)
        autoFindAndLoadBestSource(false, params.get('provider') || state.settings.defaultProviderId);

        // Fetch TMDB metadata & episodes with automatic Zero-Key Fallback
        try {
            const details = await sendBg({
                action: 'TMDB_GET_DETAILS',
                type: state.type,
                id: state.id
            });
            state.details = details;
            if (!state.imdbId && details.external_ids && details.external_ids.imdb_id) {
                state.imdbId = details.external_ids.imdb_id;
            }
            updateHeaderMeta();
            saveCurrentHistory();

            if (state.type === 'tv') {
                renderSeasonsBar();
                await loadSeasonEpisodes(state.season);
            }
        } catch (_) {
            // Zero-Key Fallback: recover cached DOM metadata or synthesize safe season/episode controls
            state.zeroKeyMode = true;
            const cached = state.type === 'tv' ? await Storage.getScrapedTvInfo(state.id) : null;
            const fallbackSeasons = cached && Array.isArray(cached.seasons) && cached.seasons.length
                ? cached.seasons
                : Array.from({ length: Math.max(8, state.season) }, (_, i) => ({
                    season_number: i + 1,
                    episode_count: 24,
                    name: `Season ${i + 1}`
                }));

            state.details = {
                title: (cached && cached.title) || state.urlTitle || `TMDB #${state.id}`,
                name: (cached && cached.title) || state.urlTitle || `TMDB #${state.id}`,
                release_date: (cached && cached.year) || '',
                first_air_date: (cached && cached.year) || '',
                poster_path: (cached && cached.poster) || '',
                overview: (cached && cached.overview) || '',
                seasons: fallbackSeasons
            };
            updateHeaderMeta();
            saveCurrentHistory();

            if (state.type === 'tv') {
                renderSeasonsBar();
                await loadSeasonEpisodes(state.season);
            }
        }
    }

    init();
})();
