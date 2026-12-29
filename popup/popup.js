(function () {
    'use strict';

    const Providers = globalThis.CineForgeProviders;
    const Storage = globalThis.CineForgeStorage;
    const HLS = globalThis.CineForgeHLS;

    const state = {
        settings: null,
        activeTab: 'home',
        librarySub: 'history',
        activeBrowserTabId: null,
        activeTabTitle: 'Stream_Video',
        streams: []
    };

    const el = {
        apiModeMini: document.getElementById('api-mode-mini'),
        liveSrvCount: document.getElementById('live-srv-count'),
        tabNav: document.getElementById('tab-nav'),
        streamBadge: document.getElementById('popup-stream-badge'),
        librarySubtabs: document.getElementById('library-subtabs'),
        libraryList: document.getElementById('library-list'),
        streamsList: document.getElementById('popup-streams-list'),
        btnRefreshStreams: document.getElementById('btn-popup-refresh-streams'),
        btnClearStreams: document.getElementById('btn-popup-clear-streams'),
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

    async function copyText(text, label) {
        try {
            await navigator.clipboard.writeText(text);
            showToast(`${label} copied!`);
        } catch (_) {
            showToast('Clipboard copy failed', true);
        }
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
        if (tabName === 'streams') refreshActiveTabStreams();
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
                    ? 'No watch history yet. Open TMDB or IMDb above and click Play Pro & Download on any movie or TV series!'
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

    // ==================== LIVE TAB STREAMS ====================

    function renderPopupStreams() {
        const count = state.streams.filter((s) => s.kind !== 'subtitle').length || state.streams.length;
        el.streamBadge.hidden = count === 0;
        el.streamBadge.textContent = count > 99 ? '99+' : String(count);

        el.streamsList.innerHTML = '';
        if (!state.streams.length) {
            el.streamsList.innerHTML = '<div class="empty-box">No streams captured on this tab yet.<br>Play any video on the active tab to automatically capture M3U8, MP4, or subtitle links.</div>';
            return;
        }

        state.streams.forEach((stream) => {
            const card = document.createElement('div');
            card.className = 'p-stream-card';
            const host = (() => {
                try { return new URL(stream.url).hostname; } catch (_) { return 'stream'; }
            })();
            const cmds = HLS.buildDownloadCommands(stream, state.activeTabTitle);

            card.innerHTML = `
                <div class="p-stream-top">
                    <span class="p-kind"></span>
                    <span class="p-host"></span>
                </div>
                <div class="p-url"></div>
                <div class="p-stream-btns">
                    <button class="p-act-btn dl" data-a="dl">${stream.kind === 'hls' ? 'Copy yt-dlp' : '⬇ Download'}</button>
                    <button class="p-act-btn" data-a="ff">FFmpeg</button>
                    <button class="p-act-btn" data-a="url">Copy URL</button>
                </div>
            `;
            card.querySelector('.p-kind').textContent = stream.label || stream.kind.toUpperCase();
            card.querySelector('.p-host').textContent = stream.contentLength ? HLS.formatBytes(stream.contentLength) : host;
            card.querySelector('.p-url').textContent = stream.url;

            card.querySelector('[data-a="dl"]').addEventListener('click', async () => {
                if (stream.kind === 'hls' || stream.kind === 'dash') {
                    copyText(cmds.ytdlp, 'yt-dlp command');
                } else {
                    try {
                        await sendBg({
                            action: 'DOWNLOAD_DIRECT',
                            url: stream.url,
                            filename: state.activeTabTitle,
                            ext: stream.ext || 'mp4',
                            referer: stream.referer || '',
                            origin: stream.origin || '',
                            saveAs: true
                        });
                        showToast('Download started!');
                    } catch (err) {
                        showToast(`Direct DL failed: ${err.message}`, true);
                    }
                }
            });
            card.querySelector('[data-a="ff"]').addEventListener('click', () => copyText(cmds.ffmpeg, 'FFmpeg command'));
            card.querySelector('[data-a="url"]').addEventListener('click', () => copyText(stream.url, 'Stream URL'));

            el.streamsList.appendChild(card);
        });
    }

    async function refreshActiveTabStreams() {
        try {
            const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
            const activeTab = tabs[0];
            if (!activeTab) return;
            state.activeBrowserTabId = activeTab.id;
            state.activeTabTitle = HLS.sanitizeFilename((activeTab.title || 'TMDB_Stream').replace(/\s*—\s*Demo - TMDB Streaming.*/i, ''));
            const res = await sendBg({ action: 'GET_TAB_STREAMS', tabId: activeTab.id });
            state.streams = Array.isArray(res.streams) ? res.streams : [];
            renderPopupStreams();
        } catch (_) {
            // Ignore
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

    function renderServerDropdown() {
        const providers = Providers.getProvidersFromSettings(state.settings);
        el.liveSrvCount.textContent = `${providers.length} Sources`;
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

        el.btnRefreshStreams.addEventListener('click', () => {
            refreshActiveTabStreams();
            showToast('Streams refreshed');
        });

        el.btnClearStreams.addEventListener('click', async () => {
            if (state.activeBrowserTabId !== null) {
                await sendBg({ action: 'CLEAR_TAB_STREAMS', tabId: state.activeBrowserTabId }).catch(() => {});
            }
            state.streams = [];
            renderPopupStreams();
        });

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
        bindSwitch(el.swSniffer, 'snifferEnabled', 'Stream Sniffer');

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

        // Remote Server List Auto-Sync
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

        // Export / Import Backup JSON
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

        chrome.runtime.onMessage.addListener((msg) => {
            if (msg && msg.action === 'STREAMS_UPDATED' && msg.tabId === state.activeBrowserTabId) {
                state.streams = Array.isArray(msg.streams) ? msg.streams : [];
                renderPopupStreams();
            }
        });
    }

    async function init() {
        state.settings = await Storage.getSettings();
        syncControlsFromSettings();
        await refreshApiUi();
        bindEvents();
        renderLibrary();
        refreshActiveTabStreams();
    }

    init();
})();
