(function () {
    'use strict';

    const Providers = globalThis.CineForgeProviders;
    const Storage = globalThis.CineForgeStorage;

    const TMDB_IMG = 'https://image.tmdb.org/t/p/';

    const state = {
        settings: null,
        activeTab: 'home',
        librarySub: 'history',
        searchKind: 'all',
        searchQuery: '',
        searchResults: [],
        searchTimer: null
    };

    const el = {
        apiModeMini: document.getElementById('api-mode-mini'),
        btnMasterPower: document.getElementById('btn-master-power'),
        powerToggleLabel: document.getElementById('power-toggle-label'),
        pausedBanner: document.getElementById('paused-banner'),
        btnQuickResume: document.getElementById('btn-quick-resume'),
        tabNav: document.getElementById('tab-nav'),
        librarySubtabs: document.getElementById('library-subtabs'),
        libraryList: document.getElementById('library-list'),
        searchInput: document.getElementById('search-input'),
        btnClearSearch: document.getElementById('btn-clear-search'),
        searchTypeFilter: document.getElementById('search-type-filter'),
        btnSearchWeb: document.getElementById('btn-search-web'),
        searchResultsList: document.getElementById('search-results-list'),
        apiStatusPill: document.getElementById('api-status-pill'),
        tokenInput: document.getElementById('tmdb-token-input'),
        btnToggleTokenVis: document.getElementById('btn-toggle-token-vis'),
        btnSaveToken: document.getElementById('btn-save-token'),
        btnTestToken: document.getElementById('btn-test-token'),
        btnResetToken: document.getElementById('btn-reset-token'),
        openModeControl: document.getElementById('open-mode-control'),
        serverDropdown: document.getElementById('server-dropdown'),
        serverDropdownTrigger: document.getElementById('server-dropdown-trigger'),
        serverDropdownLabel: document.getElementById('server-dropdown-label'),
        serverDropdownMenu: document.getElementById('server-dropdown-menu'),
        swNewTab: document.getElementById('sw-newtab'),
        swAdShield: document.getElementById('sw-adshield'),
        swSniffer: document.getElementById('sw-sniffer'),
        customSrvName: document.getElementById('custom-srv-name'),
        customSrvMovie: document.getElementById('custom-srv-movie'),
        customSrvTv: document.getElementById('custom-srv-tv'),
        btnAddCustomSrv: document.getElementById('btn-add-custom-srv'),
        customSrvList: document.getElementById('custom-srv-list'),
        remoteSyncPill: document.getElementById('remote-sync-pill'),
        remoteUrlInput: document.getElementById('remote-url-input'),
        btnSyncRemote: document.getElementById('btn-sync-remote'),
        btnClearRemote: document.getElementById('btn-clear-remote'),
        btnExportBackup: document.getElementById('btn-export-backup'),
        btnImportBackup: document.getElementById('btn-import-backup'),
        importFileInput: document.getElementById('import-file-input'),
        btnOpenTmdb: document.getElementById('btn-open-tmdb'),
        btnOpenImdb: document.getElementById('btn-open-imdb'),
        toast: document.getElementById('popup-toast')
    };

    let toastTimer = null;
    function showToast(msg, isError) {
        el.toast.textContent = msg;
        el.toast.classList.toggle('error', Boolean(isError));
        el.toast.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2500);
    }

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

    function switchTab(tabName) {
        state.activeTab = tabName;
        el.tabNav.querySelectorAll('.tab-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.tab === tabName);
        });
        document.querySelectorAll('.tab-panel').forEach((panel) => {
            panel.classList.toggle('active', panel.id === `panel-${tabName}`);
        });
        if (tabName === 'home') renderLibrary();
        if (tabName === 'search') {
            setTimeout(() => el.searchInput && el.searchInput.focus(), 40);
        }
    }

    // ==================== LIBRARY (CONTINUE WATCHING & WATCHLIST) ====================

    async function renderLibrary() {
        el.libraryList.innerHTML = '';
        const list = state.librarySub === 'history'
            ? await Storage.getHistory()
            : await Storage.getBookmarks();

        if (!list.length) {
            el.libraryList.innerHTML = `<div class="empty-box">${
                state.librarySub === 'history'
                    ? 'No watch history yet. Open TMDB or IMDb above — or use the Search tab — to watch any movie or TV series!'
                    : 'Your Watchlist is empty. Click Save inside the Studio Player.'
            }</div>`;
            return;
        }

        list.forEach((item) => {
            const row = document.createElement('div');
            row.className = 'lib-item';
            const subText = item.type === 'tv' && item.season != null
                ? `Resume S${String(item.season).padStart(2, '0')} · E${String(item.episode || 1).padStart(2, '0')}`
                : `${item.type.toUpperCase()}${item.year ? ` · ${item.year}` : ''}`;

            row.innerHTML = `
                <img class="lib-thumb" alt="">
                <div class="lib-meta">
                    <div class="lib-title"></div>
                    <div class="lib-sub"></div>
                </div>
                <button class="lib-del" type="button" title="Remove">✕</button>
            `;
            const img = row.querySelector('.lib-thumb');
            if (item.poster) img.src = item.poster;
            row.querySelector('.lib-title').textContent = item.title;
            row.querySelector('.lib-sub').textContent = subText;

            row.addEventListener('click', (e) => {
                if (e.target.closest('.lib-del')) return;
                sendBg({
                    action: 'OPEN_STUDIO_PLAYER',
                    type: item.type,
                    id: item.id,
                    season: item.season || 1,
                    episode: item.episode || 1,
                    title: item.title,
                    providerId: item.providerId || state.settings.defaultProviderId,
                    openInNewTab: true
                });
            });

            row.querySelector('.lib-del').addEventListener('click', async (e) => {
                e.stopPropagation();
                if (state.librarySub === 'history') {
                    await Storage.removeHistoryItem(item.type, item.id);
                } else {
                    await Storage.toggleBookmark(item);
                }
                renderLibrary();
            });

            el.libraryList.appendChild(row);
        });
    }

    // ==================== TMDB QUICK SEARCH ====================

    function renderSearchPlaceholder() {
        el.searchResultsList.innerHTML = `
            <div class="empty-box search-placeholder">
                <div class="search-empty-title">Quick TMDB Search</div>
                <div>Type any movie or series name above. Click a result to open its official TMDB page, or click <strong>Play</strong> to jump straight into Studio Player.</div>
            </div>
        `;
    }

    function renderSearchResults() {
        if (!state.searchQuery) {
            renderSearchPlaceholder();
            return;
        }

        const filtered = state.searchResults.filter((item) => {
            const type = item.media_type === 'tv' || (!item.title && item.name) ? 'tv' : 'movie';
            if (state.searchKind === 'movie') return type === 'movie';
            if (state.searchKind === 'tv') return type === 'tv';
            return true;
        });

        el.searchResultsList.innerHTML = '';
        if (!filtered.length) {
            el.searchResultsList.innerHTML = `
                <div class="empty-box">
                    No matching ${state.searchKind === 'all' ? 'movies or TV shows' : state.searchKind} found for "${state.searchQuery}".
                </div>
            `;
            return;
        }

        filtered.slice(0, 15).forEach((item) => {
            const type = item.media_type === 'tv' || (!item.title && item.name) ? 'tv' : 'movie';
            const title = item.title || item.name || 'Untitled';
            const year = (item.release_date || item.first_air_date || '').slice(0, 4);
            const rating = item.vote_average ? item.vote_average.toFixed(1) : '';
            const poster = item.poster_path
                ? (item.poster_path.startsWith('http') || item.poster_path.startsWith('data:')
                    ? item.poster_path
                    : `${TMDB_IMG}w185${item.poster_path}`)
                : '';

            const card = document.createElement('div');
            card.className = 'sr-card';
            card.title = `Open ${title} on TMDB.org`;
            card.innerHTML = `
                <img class="sr-poster" alt="" loading="lazy">
                <div class="sr-info">
                    <div class="sr-title"></div>
                    <div class="sr-meta">
                        <span class="sr-kind ${type}"></span>
                        <span class="sr-year"></span>
                        ${rating ? `<span class="sr-rating">★ ${rating}</span>` : ''}
                    </div>
                </div>
                <button class="sr-play-btn" type="button" title="Open in Studio Player">▶ Play</button>
            `;

            const img = card.querySelector('.sr-poster');
            if (poster) img.src = poster;
            card.querySelector('.sr-title').textContent = title;
            card.querySelector('.sr-kind').textContent = type === 'tv' ? 'TV' : 'MOVIE';
            card.querySelector('.sr-year').textContent = year || 'TMDB';

            // Click card -> open official TMDB page so user can browse & click Watch/Download there
            card.addEventListener('click', (e) => {
                if (e.target.closest('.sr-play-btn')) return;
                chrome.tabs.create({ url: `https://www.themoviedb.org/${type}/${item.id}` });
            });

            // Quick Play button -> jump directly into Studio Player & Downloader
            card.querySelector('.sr-play-btn').addEventListener('click', (e) => {
                e.stopPropagation();
                sendBg({
                    action: 'OPEN_STUDIO_PLAYER',
                    type,
                    id: String(item.id),
                    season: 1,
                    episode: 1,
                    title,
                    providerId: state.settings.defaultProviderId,
                    openInNewTab: true
                });
            });

            el.searchResultsList.appendChild(card);
        });
    }

    async function runTmdbSearch(query) {
        const clean = String(query || '').trim();
        state.searchQuery = clean;
        el.btnSearchWeb.hidden = !clean;

        if (!clean) {
            state.searchResults = [];
            renderSearchPlaceholder();
            return;
        }

        el.searchResultsList.innerHTML = '<div class="empty-box">Searching TMDB...</div>';
        try {
            const data = await sendBg({ action: 'TMDB_SEARCH', query: clean });
            state.searchResults = (data.results || []).filter(
                (r) => r.media_type === 'movie' || r.media_type === 'tv'
            );
            renderSearchResults();
        } catch (err) {
            el.searchResultsList.innerHTML = `
                <div class="empty-box">
                    <div style="color:#ff9eb8;margin-bottom:10px;">TMDB API unavailable (${err.message}).</div>
                    <button class="action-pill primary" id="btn-fallback-tmdb-search" type="button" style="padding:0 14px;">Search "${clean}" on TMDB.org ↗</button>
                </div>
            `;
            const fbBtn = document.getElementById('btn-fallback-tmdb-search');
            if (fbBtn) {
                fbBtn.addEventListener('click', () => {
                    chrome.tabs.create({ url: `https://www.themoviedb.org/search?query=${encodeURIComponent(clean)}` });
                });
            }
        }
    }

    // ==================== SETTINGS & API SWITCHER ====================

    async function refreshApiUi() {
        const cred = await Storage.getTmdbCredential();
        if (cred.isCustom) {
            const modeLabel = cred.mode === 'api_key' ? 'Custom v3 Key' : 'Custom v4 Token';
            el.apiStatusPill.textContent = modeLabel;
            el.apiStatusPill.className = 'status-pill custom';
            el.apiModeMini.textContent = `TMDB · ${modeLabel}`;
            el.tokenInput.value = cred.token;
        } else {
            el.apiStatusPill.textContent = 'Default API';
            el.apiStatusPill.className = 'status-pill default';
            el.apiModeMini.textContent = 'TMDB · Default API';
            el.tokenInput.value = '';
        }
    }

    function renderMasterPowerState() {
        const enabled = state.settings.extensionEnabled !== false;
        el.btnMasterPower.classList.toggle('on', enabled);
        el.btnMasterPower.classList.toggle('off', !enabled);
        el.btnMasterPower.setAttribute('aria-checked', String(enabled));
        el.powerToggleLabel.textContent = enabled ? 'ON' : 'OFF';
        el.pausedBanner.hidden = enabled;
        document.body.classList.toggle('ext-disabled', !enabled);
    }

    function renderServerDropdown() {
        const providers = Providers.getProvidersFromSettings(state.settings);
        const current = Providers.findProvider(
            state.settings.defaultProviderId,
            state.settings.customProviders,
            state.settings.remoteProviders,
            state.settings.remoteDisabledIds
        );
        el.serverDropdownLabel.textContent = current.name;

        el.serverDropdownMenu.innerHTML = '';
        providers.forEach((p) => {
            const item = document.createElement('button');
            item.type = 'button';
            item.className = `dd-item${p.id === current.id ? ' active' : ''}`;
            item.innerHTML = `<span class="dd-name"></span><span class="dd-tag"></span>`;
            item.querySelector('.dd-name').textContent = p.name;
            item.querySelector('.dd-tag').textContent = p.badge || 'HD';
            item.addEventListener('click', async () => {
                state.settings = await Storage.saveSettings({ defaultProviderId: p.id });
                el.serverDropdown.classList.remove('open');
                renderServerDropdown();
                showToast(`Default server: ${p.name}`);
            });
            el.serverDropdownMenu.appendChild(item);
        });
    }

    function renderCustomServersList() {
        const list = state.settings.customProviders || [];
        el.customSrvList.innerHTML = '';
        list.forEach((srv) => {
            const row = document.createElement('div');
            row.className = 'custom-srv-item';
            row.innerHTML = `<span style="font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span><button class="lib-del" type="button">✕</button>`;
            row.querySelector('span').textContent = srv.name;
            row.querySelector('button').addEventListener('click', async () => {
                const next = list.filter((x) => x.id !== srv.id);
                state.settings = await Storage.saveSettings({ customProviders: next });
                renderCustomServersList();
                renderServerDropdown();
                showToast('Custom server removed');
            });
            el.customSrvList.appendChild(row);
        });
    }

    function renderRemoteSyncStatus() {
        el.remoteUrlInput.value = state.settings.remoteProvidersUrl || '';
        const count = Array.isArray(state.settings.remoteProviders) ? state.settings.remoteProviders.length : 0;
        const disabledCount = Array.isArray(state.settings.remoteDisabledIds) ? state.settings.remoteDisabledIds.length : 0;
        if (state.settings.remoteProvidersUrl) {
            el.remoteSyncPill.textContent = count || disabledCount
                ? `Synced (${count})`
                : 'Connected';
            el.remoteSyncPill.className = 'status-pill custom';
        } else {
            el.remoteSyncPill.textContent = 'Off';
            el.remoteSyncPill.className = 'status-pill default';
        }
    }

    function syncControlsFromSettings() {
        renderMasterPowerState();
        el.openModeControl.querySelectorAll('.seg-btn').forEach((btn) => {
            btn.classList.toggle('active', btn.dataset.mode === state.settings.openMode);
        });
        el.swNewTab.setAttribute('aria-checked', String(state.settings.openInNewTab !== false));
        el.swAdShield.setAttribute('aria-checked', String(state.settings.adShieldEnabled !== false));
        el.swSniffer.setAttribute('aria-checked', String(state.settings.snifferEnabled !== false));
        renderServerDropdown();
        renderCustomServersList();
        renderRemoteSyncStatus();
    }

    function bindEvents() {
        const setMasterPower = async (nextEnabled) => {
            state.settings = await Storage.saveSettings({ extensionEnabled: Boolean(nextEnabled) });
            renderMasterPowerState();
            showToast(nextEnabled ? 'Extension ON — Reloading...' : 'Extension OFF — Reloading...');
            // Give the service worker a brief moment to sync DNR/sniffer state before reloading the active tab
            setTimeout(async () => {
                try {
                    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
                    const activeTab = tabs && tabs[0];
                    if (
                        activeTab
                        && activeTab.id !== undefined
                        && activeTab.url
                        && /^(https?:|chrome-extension:|moz-extension:)/i.test(activeTab.url)
                    ) {
                        chrome.tabs.reload(activeTab.id);
                    }
                } catch (_) {
                    // Ignore non-reloadable internal tabs
                }
            }, 120);
        };

        el.btnMasterPower.addEventListener('click', () => {
            const currentlyOn = state.settings.extensionEnabled !== false;
            setMasterPower(!currentlyOn);
        });

        el.btnQuickResume.addEventListener('click', () => {
            setMasterPower(true);
        });

        el.tabNav.addEventListener('click', (e) => {
            const btn = e.target.closest('.tab-btn');
            if (btn) switchTab(btn.dataset.tab);
        });

        el.btnOpenTmdb.addEventListener('click', () => chrome.tabs.create({ url: 'https://www.themoviedb.org/' }));
        el.btnOpenImdb.addEventListener('click', () => chrome.tabs.create({ url: 'https://www.imdb.com/' }));

        el.librarySubtabs.addEventListener('click', (e) => {
            const btn = e.target.closest('.sub-tab');
            if (!btn) return;
            state.librarySub = btn.dataset.sub;
            el.librarySubtabs.querySelectorAll('.sub-tab').forEach((b) => b.classList.toggle('active', b === btn));
            renderLibrary();
        });

        // Search tab events
        el.searchInput.addEventListener('input', () => {
            const val = el.searchInput.value.trim();
            el.btnClearSearch.hidden = !val;
            clearTimeout(state.searchTimer);
            state.searchTimer = setTimeout(() => runTmdbSearch(val), 320);
        });

        el.searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                clearTimeout(state.searchTimer);
                runTmdbSearch(el.searchInput.value.trim());
            }
        });

        el.btnClearSearch.addEventListener('click', () => {
            el.searchInput.value = '';
            el.btnClearSearch.hidden = true;
            state.searchQuery = '';
            state.searchResults = [];
            el.btnSearchWeb.hidden = true;
            renderSearchPlaceholder();
            el.searchInput.focus();
        });

        el.searchTypeFilter.addEventListener('click', (e) => {
            const btn = e.target.closest('.seg-btn');
            if (!btn) return;
            state.searchKind = btn.dataset.kind || 'all';
            el.searchTypeFilter.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
            renderSearchResults();
        });

        el.btnSearchWeb.addEventListener('click', () => {
            if (state.searchQuery) {
                chrome.tabs.create({ url: `https://www.themoviedb.org/search?query=${encodeURIComponent(state.searchQuery)}` });
            }
        });

        // Settings events
        el.btnToggleTokenVis.addEventListener('click', () => {
            el.tokenInput.type = el.tokenInput.type === 'password' ? 'text' : 'password';
        });

        el.btnSaveToken.addEventListener('click', async () => {
            const raw = el.tokenInput.value.trim();
            if (!raw) {
                showToast('Paste your API Key/Token first, or click Use Default.', true);
                return;
            }
            await Storage.setCustomTmdbToken(raw);
            await refreshApiUi();
            showToast('Custom TMDB API saved! Testing...');
            try {
                const res = await sendBg({ action: 'TMDB_TEST_TOKEN' });
                showToast(res.message);
            } catch (err) {
                showToast(`Saved, but TMDB rejected token: ${err.message}`, true);
            }
        });

        el.btnTestToken.addEventListener('click', async () => {
            const draft = el.tokenInput.value.trim();
            try {
                const res = await sendBg({
                    action: 'TMDB_TEST_TOKEN',
                    token: draft || undefined
                });
                showToast(res.message);
            } catch (err) {
                showToast(`API Test Failed: ${err.message}`, true);
            }
        });

        el.btnResetToken.addEventListener('click', async () => {
            await Storage.setCustomTmdbToken('');
            await refreshApiUi();
            showToast('Switched back to built-in Default TMDB API');
        });

        el.openModeControl.addEventListener('click', async (e) => {
            const btn = e.target.closest('.seg-btn');
            if (!btn) return;
            state.settings = await Storage.saveSettings({ openMode: btn.dataset.mode });
            syncControlsFromSettings();
            showToast(`Launch mode: ${btn.textContent}`);
        });

        el.serverDropdownTrigger.addEventListener('click', (e) => {
            e.stopPropagation();
            el.serverDropdown.classList.toggle('open');
        });

        document.addEventListener('click', (e) => {
            if (!el.serverDropdown.contains(e.target)) {
                el.serverDropdown.classList.remove('open');
            }
        });

        const bindSwitch = (btnEl, key, label) => {
            btnEl.addEventListener('click', async () => {
                const nextVal = btnEl.getAttribute('aria-checked') !== 'true';
                state.settings = await Storage.saveSettings({ [key]: nextVal });
                btnEl.setAttribute('aria-checked', String(nextVal));
                showToast(`${label}: ${nextVal ? 'ON' : 'OFF'}`);
            });
        };

        bindSwitch(el.swNewTab, 'openInNewTab', 'New Tab');
        bindSwitch(el.swAdShield, 'adShieldEnabled', 'Ad-Shield');
        bindSwitch(el.swSniffer, 'snifferEnabled', 'Studio Stream Sniffer');

        el.btnAddCustomSrv.addEventListener('click', async () => {
            const name = el.customSrvName.value.trim();
            const movieUrl = Providers.sanitizeTemplate(el.customSrvMovie.value);
            const tvUrl = Providers.sanitizeTemplate(el.customSrvTv.value || movieUrl);
            if (!name || !movieUrl) {
                showToast('Enter server name and valid https:// Movie URL template', true);
                return;
            }
            const nextList = (state.settings.customProviders || []).concat([{
                id: `custom_${Date.now()}`,
                name,
                movieUrl,
                tvUrl
            }]);
            state.settings = await Storage.saveSettings({ customProviders: nextList });
            el.customSrvName.value = '';
            el.customSrvMovie.value = '';
            el.customSrvTv.value = '';
            syncControlsFromSettings();
            showToast(`Added custom server: ${name}`);
        });

        el.btnSyncRemote.addEventListener('click', async () => {
            const url = el.remoteUrlInput.value.trim();
            if (!/^https:\/\//i.test(url)) {
                showToast('Enter a valid https:// raw JSON URL', true);
                return;
            }
            el.btnSyncRemote.disabled = true;
            el.btnSyncRemote.textContent = 'Syncing...';
            try {
                const res = await sendBg({ action: 'SYNC_REMOTE_PROVIDERS', url });
                state.settings = await Storage.getSettings();
                syncControlsFromSettings();
                showToast(`Synced ${res.count} remote servers (${res.disabledCount} disabled)!`);
            } catch (err) {
                showToast(`Sync failed: ${err.message}`, true);
            } finally {
                el.btnSyncRemote.disabled = false;
                el.btnSyncRemote.textContent = 'Sync Now';
            }
        });

        el.btnClearRemote.addEventListener('click', async () => {
            await sendBg({ action: 'SYNC_REMOTE_PROVIDERS', url: '' });
            state.settings = await Storage.getSettings();
            syncControlsFromSettings();
            showToast('Remote Server List disconnected');
        });

        el.btnExportBackup.addEventListener('click', async () => {
            try {
                const payload = await Storage.exportBackupPayload();
                const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
                const blobUrl = URL.createObjectURL(blob);
                const dateStamp = new Date().toISOString().slice(0, 10);
                chrome.downloads.download(
                    {
                        url: blobUrl,
                        filename: `demo-tmdb-streaming-backup-${dateStamp}.json`,
                        saveAs: true
                    },
                    () => {
                        setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
                    }
                );
                showToast('Backup JSON exported!');
            } catch (err) {
                showToast(`Export failed: ${err.message}`, true);
            }
        });

        el.btnImportBackup.addEventListener('click', () => {
            el.importFileInput.value = '';
            el.importFileInput.click();
        });

        el.importFileInput.addEventListener('change', async () => {
            const file = el.importFileInput.files && el.importFileInput.files[0];
            if (!file) return;
            try {
                const text = await file.text();
                const summary = await Storage.importBackupPayload(text);
                state.settings = summary.settings;
                syncControlsFromSettings();
                renderLibrary();
                showToast(`Imported ${summary.historyCount} history, ${summary.bookmarksCount} saved, ${summary.customServersCount} custom servers!`);
            } catch (err) {
                showToast(`Import failed: ${err.message}`, true);
            }
        });
    }

    async function init() {
        state.settings = await Storage.getSettings();
        syncControlsFromSettings();
        await refreshApiUi();
        bindEvents();
        renderLibrary();
    }

    init();
})();
