(function (root) {
    'use strict';

    // Built-in default read-only TMDB Bearer token fallback.
    // Users can override it anytime with their own TMDB v4 Bearer Token or v3 API Key in Settings.
    const DEFAULT_TMDB_TOKEN = 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIwYTk1NzRmZDcxMjRkNmI5ZTUyNjA4ZWEzNWQ2NzdiNCIsIm5iZiI6MTczNzU5MDQ2NC4zMjUsInN1YiI6IjY3OTE4NmMwZThiNjdmZjgzM2ZhNjM4OCIsInNjb3BlcyI6WyJhcGlfcmVhZCJdLCJ2ZXJzaW9uIjoxfQ.kWqK74FSN41PZO7_ENZelydTtX0u2g6dCkAW0vFs4jU';

    const DEFAULT_SETTINGS = {
        extensionEnabled: true,
        defaultProviderId: 'vidlink',
        openMode: 'studio', // 'studio' | 'modal' | 'direct_tab'
        openInNewTab: true,
        adShieldEnabled: true,
        snifferEnabled: true,
        sandboxIframe: false,
        tmdbLanguage: 'en-US',
        customProviders: [],
        remoteProvidersUrl: '',
        remoteProviders: [],
        remoteDisabledIds: [],
        remoteProvidersUpdatedAt: 0
    };

    const STORAGE_KEYS = {
        SETTINGS: 'cf_settings',
        CUSTOM_TOKEN: 'cf_custom_tmdb_token',
        HISTORY: 'cf_watch_history',
        BOOKMARKS: 'cf_bookmarks',
        SCRAPED_TV: 'cf_scraped_tv_cache'
    };

    const MAX_HISTORY = 50;
    const MAX_BOOKMARKS = 150;
    const MAX_SCRAPED_CACHE = 40;

    function hasChromeStorage() {
        return typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
    }

    function storageGet(area, keys) {
        return new Promise((resolve) => {
            if (!hasChromeStorage()) {
                resolve({});
                return;
            }
            const target = area === 'sync' && chrome.storage.sync ? chrome.storage.sync : chrome.storage.local;
            target.get(keys, (res) => {
                if (chrome.runtime && chrome.runtime.lastError) {
                    resolve({});
                    return;
                }
                resolve(res || {});
            });
        });
    }

    function storageSet(area, obj) {
        return new Promise((resolve, reject) => {
            if (!hasChromeStorage()) {
                resolve();
                return;
            }
            const target = area === 'sync' && chrome.storage.sync ? chrome.storage.sync : chrome.storage.local;
            target.set(obj, () => {
                if (chrome.runtime && chrome.runtime.lastError) {
                    reject(new Error(chrome.runtime.lastError.message));
                    return;
                }
                resolve();
            });
        });
    }

    function classifyTmdbCredential(rawValue) {
        const cleaned = String(rawValue || '').trim().replace(/^Bearer\s+/i, '');
        if (!cleaned) {
            return { mode: 'bearer', token: DEFAULT_TMDB_TOKEN, isCustom: false };
        }
        // TMDB v3 API key is 32 hex chars; v4 Read Access Token is a JWT with 2 dots.
        if (/^[a-f0-9]{32}$/i.test(cleaned)) {
            return { mode: 'api_key', token: cleaned, isCustom: true };
        }
        return { mode: 'bearer', token: cleaned, isCustom: true };
    }

    async function getSettings() {
        const data = await storageGet('local', [STORAGE_KEYS.SETTINGS]);
        const stored = data[STORAGE_KEYS.SETTINGS] || {};
        return Object.assign({}, DEFAULT_SETTINGS, stored, {
            customProviders: Array.isArray(stored.customProviders) ? stored.customProviders : [],
            remoteProviders: Array.isArray(stored.remoteProviders) ? stored.remoteProviders : [],
            remoteDisabledIds: Array.isArray(stored.remoteDisabledIds) ? stored.remoteDisabledIds : []
        });
    }

    async function saveSettings(patch) {
        const current = await getSettings();
        const next = Object.assign({}, current, patch);
        await storageSet('local', { [STORAGE_KEYS.SETTINGS]: next });
        return next;
    }

    async function getTmdbCredential() {
        const data = await storageGet('local', [STORAGE_KEYS.CUSTOM_TOKEN]);
        const custom = data[STORAGE_KEYS.CUSTOM_TOKEN] || '';
        return classifyTmdbCredential(custom);
    }

    async function setCustomTmdbToken(rawToken) {
        const cleaned = String(rawToken || '').trim().replace(/^Bearer\s+/i, '');
        await storageSet('local', { [STORAGE_KEYS.CUSTOM_TOKEN]: cleaned });
        return classifyTmdbCredential(cleaned);
    }

    async function getHistory() {
        const data = await storageGet('local', [STORAGE_KEYS.HISTORY]);
        return Array.isArray(data[STORAGE_KEYS.HISTORY]) ? data[STORAGE_KEYS.HISTORY] : [];
    }

    async function upsertHistory(entry) {
        if (!entry || !entry.id || !entry.type) return [];
        const list = await getHistory();
        const key = `${entry.type}:${entry.id}`;
        const filtered = list.filter((item) => `${item.type}:${item.id}` !== key);
        const normalized = {
            type: entry.type === 'tv' ? 'tv' : 'movie',
            id: String(entry.id),
            title: String(entry.title || 'Untitled'),
            poster: entry.poster || '',
            backdrop: entry.backdrop || '',
            year: entry.year || '',
            rating: entry.rating || '',
            season: entry.type === 'tv' ? Number(entry.season || 1) : null,
            episode: entry.type === 'tv' ? Number(entry.episode || 1) : null,
            episodeName: entry.episodeName || '',
            providerId: entry.providerId || 'vidlink',
            updatedAt: Date.now()
        };
        filtered.unshift(normalized);
        const trimmed = filtered.slice(0, MAX_HISTORY);
        await storageSet('local', { [STORAGE_KEYS.HISTORY]: trimmed });
        return trimmed;
    }

    async function removeHistoryItem(type, id) {
        const list = await getHistory();
        const filtered = list.filter((item) => !(item.type === type && String(item.id) === String(id)));
        await storageSet('local', { [STORAGE_KEYS.HISTORY]: filtered });
        return filtered;
    }

    async function getBookmarks() {
        const data = await storageGet('local', [STORAGE_KEYS.BOOKMARKS]);
        return Array.isArray(data[STORAGE_KEYS.BOOKMARKS]) ? data[STORAGE_KEYS.BOOKMARKS] : [];
    }

    async function toggleBookmark(entry) {
        if (!entry || !entry.id || !entry.type) return { saved: false, list: [] };
        const list = await getBookmarks();
        const idx = list.findIndex((item) => item.type === entry.type && String(item.id) === String(entry.id));
        if (idx >= 0) {
            list.splice(idx, 1);
            await storageSet('local', { [STORAGE_KEYS.BOOKMARKS]: list });
            return { saved: false, list };
        }
        const normalized = {
            type: entry.type === 'tv' ? 'tv' : 'movie',
            id: String(entry.id),
            title: String(entry.title || 'Untitled'),
            poster: entry.poster || '',
            year: entry.year || '',
            rating: entry.rating || '',
            savedAt: Date.now()
        };
        list.unshift(normalized);
        const trimmed = list.slice(0, MAX_BOOKMARKS);
        await storageSet('local', { [STORAGE_KEYS.BOOKMARKS]: trimmed });
        return { saved: true, list: trimmed };
    }

    // Zero-Key DOM scraped cache so Studio Player can still display TV title/seasons even if TMDB API is down
    async function saveScrapedTvInfo(tvId, info) {
        if (!tvId || !info) return;
        const data = await storageGet('local', [STORAGE_KEYS.SCRAPED_TV]);
        const cache = data[STORAGE_KEYS.SCRAPED_TV] && typeof data[STORAGE_KEYS.SCRAPED_TV] === 'object'
            ? data[STORAGE_KEYS.SCRAPED_TV]
            : {};
        cache[String(tvId)] = Object.assign({ updatedAt: Date.now() }, info);
        const keys = Object.keys(cache);
        if (keys.length > MAX_SCRAPED_CACHE) {
            keys.sort((a, b) => (cache[a].updatedAt || 0) - (cache[b].updatedAt || 0));
            keys.slice(0, keys.length - MAX_SCRAPED_CACHE).forEach((k) => delete cache[k]);
        }
        await storageSet('local', { [STORAGE_KEYS.SCRAPED_TV]: cache });
    }

    async function getScrapedTvInfo(tvId) {
        const data = await storageGet('local', [STORAGE_KEYS.SCRAPED_TV]);
        const cache = data[STORAGE_KEYS.SCRAPED_TV] || {};
        return cache[String(tvId)] || null;
    }

    // Portable JSON Backup Export / Import (intentionally omits private TMDB API token for safe sharing)
    function validateBackupPayload(raw) {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!parsed || typeof parsed !== 'object') {
            throw new Error('Invalid backup JSON object.');
        }
        if (parsed.schema !== 'demo-tmdb-streaming-backup-v1') {
            throw new Error('Unsupported backup file format.');
        }
        return {
            settings: parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {},
            history: Array.isArray(parsed.history) ? parsed.history.slice(0, MAX_HISTORY) : [],
            bookmarks: Array.isArray(parsed.bookmarks) ? parsed.bookmarks.slice(0, MAX_BOOKMARKS) : []
        };
    }

    async function exportBackupPayload() {
        const [settings, history, bookmarks] = await Promise.all([
            getSettings(),
            getHistory(),
            getBookmarks()
        ]);
        return {
            schema: 'demo-tmdb-streaming-backup-v1',
            exportedAt: new Date().toISOString(),
            settings: {
                extensionEnabled: settings.extensionEnabled !== false,
                defaultProviderId: settings.defaultProviderId,
                openMode: settings.openMode,
                openInNewTab: settings.openInNewTab,
                adShieldEnabled: settings.adShieldEnabled,
                snifferEnabled: settings.snifferEnabled,
                sandboxIframe: settings.sandboxIframe,
                tmdbLanguage: settings.tmdbLanguage,
                customProviders: settings.customProviders,
                remoteProvidersUrl: settings.remoteProvidersUrl
            },
            history,
            bookmarks
        };
    }

    async function importBackupPayload(raw) {
        const valid = validateBackupPayload(raw);
        const currentSettings = await getSettings();
        const allowedKeys = [
            'extensionEnabled',
            'defaultProviderId',
            'openMode',
            'openInNewTab',
            'adShieldEnabled',
            'snifferEnabled',
            'sandboxIframe',
            'tmdbLanguage',
            'customProviders',
            'remoteProvidersUrl'
        ];
        const safeSettings = Object.assign({}, currentSettings);
        allowedKeys.forEach((k) => {
            if (valid.settings[k] !== undefined) {
                safeSettings[k] = valid.settings[k];
            }
        });

        await storageSet('local', {
            [STORAGE_KEYS.SETTINGS]: safeSettings,
            [STORAGE_KEYS.HISTORY]: valid.history,
            [STORAGE_KEYS.BOOKMARKS]: valid.bookmarks
        });

        return {
            settings: safeSettings,
            historyCount: valid.history.length,
            bookmarksCount: valid.bookmarks.length,
            customServersCount: Array.isArray(safeSettings.customProviders) ? safeSettings.customProviders.length : 0
        };
    }

    const api = {
        DEFAULT_TMDB_TOKEN,
        DEFAULT_SETTINGS,
        STORAGE_KEYS,
        classifyTmdbCredential,
        getSettings,
        saveSettings,
        getTmdbCredential,
        setCustomTmdbToken,
        getHistory,
        upsertHistory,
        removeHistoryItem,
        getBookmarks,
        toggleBookmark,
        saveScrapedTvInfo,
        getScrapedTvInfo,
        validateBackupPayload,
        exportBackupPayload,
        importBackupPayload
    };

    root.CineForgeStorage = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : self);
