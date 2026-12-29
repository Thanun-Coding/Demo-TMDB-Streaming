'use strict';

if (typeof importScripts === 'function') {
    importScripts('../shared/providers.js', '../shared/storage.js', '../shared/hls-engine.js');
}

const Providers = globalThis.CineForgeProviders;
const Storage = globalThis.CineForgeStorage;
const HLS = globalThis.CineForgeHLS;

const MAX_STREAMS_PER_TAB = 60;
const HEADER_RULE_BASE_ID = 91000;
const REMOTE_SYNC_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

// In-memory hot cache mirrored into chrome.storage.session for MV3 worker wake resilience
const tabStreams = new Map();
const tabUrls = new Map();
const pendingReqHeaders = new Map();
let extensionEnabledCache = true;
let snifferEnabledCache = true;

function isAllowedSnifferUrl(urlStr) {
    if (!urlStr || typeof urlStr !== 'string') return false;
    try {
        // Strictly sniff streams ONLY inside our own Studio Player page
        const playerPrefix = chrome.runtime.getURL('player/player.html');
        return urlStr.startsWith(playerPrefix);
    } catch (_) {
        return false;
    }
}

function hydrateOpenTabUrls() {
    if (!chrome.tabs || !chrome.tabs.query) return;
    try {
        chrome.action.setBadgeText({ text: '' });
    } catch (_) {
        // Ignore
    }
    chrome.tabs.query({}, (tabs) => {
        if (chrome.runtime.lastError || !Array.isArray(tabs)) return;
        tabs.forEach((t) => {
            if (t && t.id !== undefined) {
                if (t.url) tabUrls.set(t.id, t.url);
                try {
                    chrome.action.setBadgeText({ tabId: t.id, text: '' });
                } catch (_) {
                    // Ignore
                }
            }
        });
    });
}

function verifyTabAllowedForSniffer(tabId, onAllowed) {
    if (tabId < 0) return;
    if (tabUrls.has(tabId)) {
        if (isAllowedSnifferUrl(tabUrls.get(tabId))) {
            onAllowed();
        }
        return;
    }
    if (!chrome.tabs || !chrome.tabs.get) return;
    chrome.tabs.get(tabId, (tab) => {
        if (chrome.runtime.lastError || !tab || !tab.url) return;
        tabUrls.set(tabId, tab.url);
        if (isAllowedSnifferUrl(tab.url)) {
            onAllowed();
        }
    });
}

function sessionStorageGet(keys) {
    return new Promise((resolve) => {
        if (!chrome.storage || !chrome.storage.session) {
            resolve({});
            return;
        }
        chrome.storage.session.get(keys, (res) => resolve(res || {}));
    });
}

function sessionStorageSet(obj) {
    return new Promise((resolve) => {
        if (!chrome.storage || !chrome.storage.session) {
            resolve();
            return;
        }
        chrome.storage.session.set(obj, () => resolve());
    });
}

async function syncAdShieldRules(enabled) {
    try {
        await chrome.declarativeNetRequest.updateEnabledRulesets({
            enableRulesetIds: enabled ? ['ad_shield_rules'] : [],
            disableRulesetIds: enabled ? [] : ['ad_shield_rules']
        });
    } catch (err) {
        console.warn('[DemoTMDB] AdShield ruleset sync skipped:', err.message);
    }
}

async function syncRemoteProviders(overrideUrl) {
    const settings = await Storage.getSettings();
    const url = String(overrideUrl !== undefined ? overrideUrl : settings.remoteProvidersUrl || '').trim();
    if (!url) {
        await Storage.saveSettings({
            remoteProvidersUrl: '',
            remoteProviders: [],
            remoteDisabledIds: [],
            remoteProvidersUpdatedAt: 0
        });
        return { count: 0, disabledCount: 0, cleared: true };
    }
    if (!/^https:\/\//i.test(url)) {
        throw new Error('Remote Server List URL must start with https://');
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 9000);
    try {
        const resp = await fetch(url, { signal: ac.signal, cache: 'no-store' });
        if (!resp.ok) {
            throw new Error(`Remote server list returned HTTP ${resp.status}`);
        }
        const text = await resp.text();
        const parsed = Providers.parseRemoteProvidersJson(text);
        await Storage.saveSettings({
            remoteProvidersUrl: url,
            remoteProviders: parsed.providers,
            remoteDisabledIds: parsed.disableIds,
            remoteProvidersUpdatedAt: Date.now()
        });
        return {
            count: parsed.providers.length,
            disabledCount: parsed.disableIds.length,
            version: parsed.version,
            updatedAt: Date.now()
        };
    } finally {
        clearTimeout(timer);
    }
}

const TITLE_VERIFYING_IDS = new Set(['vidlink', 'autoembed', 'twoembed', 'multiembed']);

function evaluateProviderProbeResponse(providerId, status, okHttp, bodyText, frameBlocked) {
    if (!okHttp || frameBlocked) {
        return {
            ok: false,
            tier: 0,
            verified: false,
            reason: frameBlocked ? 'Frame blocked' : `HTTP ${status}`
        };
    }

    const head = String(bodyText || '').slice(0, 8000);
    const titleMatch = head.match(/<title[^>]*>([^<]*)<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].trim() : '';
    const notFoundText = /media not found|movie not found|episode not found|video unavailable|file was deleted|does not exist|error 404/i.test(head);

    if (notFoundText || /^404\b|not found/i.test(pageTitle)) {
        return { ok: false, tier: 0, verified: false, reason: 'Title not found' };
    }

    if (providerId === 'twoembed') {
        // Real titles render "<Movie/Show Name> (YYYY)" in <title>; missing ones fall back to generic "2Embed.cc - Player"
        if (/^2embed\.cc\s*-\s*player$/i.test(pageTitle) || !pageTitle) {
            return { ok: false, tier: 0, verified: false, reason: 'Title not found' };
        }
        return { ok: true, tier: 2, verified: true, reason: '' };
    }

    if (providerId === 'multiembed') {
        // Real titles return full streaming HTML (>50KB); missing IDs return short error wrapper (~19KB)
        if (String(bodyText || '').length < 40000) {
            return { ok: false, tier: 0, verified: false, reason: 'Title not found' };
        }
        return { ok: true, tier: 2, verified: true, reason: '' };
    }

    if (providerId === 'vidlink' || providerId === 'autoembed') {
        // Both return HTTP 404/500 when missing, HTTP 200 when present
        return { ok: true, tier: 2, verified: true, reason: '' };
    }

    // SPA embed shells & custom user servers: online and embeddable
    return { ok: true, tier: 1, verified: false, reason: '' };
}

async function probeSingleProvider(provider, sampleParams) {
    const url = Providers.buildEmbedUrl(provider, sampleParams || {
        type: 'movie',
        id: '27205',
        season: 1,
        episode: 1
    });
    if (!url) {
        return { id: provider.id, name: provider.name, ok: false, tier: 0, verified: false, status: 0, ms: 0, error: 'Invalid URL' };
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 6500);
    const t0 = Date.now();
    try {
        const resp = await fetch(url, {
            method: 'GET',
            redirect: 'follow',
            signal: ac.signal,
            credentials: 'omit'
        });
        const bodyText = await resp.text().catch(() => '');
        const ms = Date.now() - t0;
        const xfo = (resp.headers.get('x-frame-options') || '').toUpperCase();
        const csp = resp.headers.get('content-security-policy') || '';
        const frameBlocked = xfo.includes('DENY')
            || xfo.includes('SAMEORIGIN')
            || /frame-ancestors\s+'(none|self)'/i.test(csp);

        const verdict = evaluateProviderProbeResponse(provider.id, resp.status, resp.ok, bodyText, frameBlocked);
        return {
            id: provider.id,
            name: provider.name,
            ok: verdict.ok,
            tier: verdict.tier,
            verified: verdict.verified,
            status: resp.status,
            ms,
            error: verdict.reason
        };
    } catch (err) {
        return {
            id: provider.id,
            name: provider.name,
            ok: false,
            tier: 0,
            verified: false,
            status: 0,
            ms: Date.now() - t0,
            error: err.name === 'AbortError' ? 'Timeout' : (err.message || 'Unreachable')
        };
    } finally {
        clearTimeout(timer);
    }
}

async function autoSelectBestProviders(sampleParams, preferredProviderId) {
    const settings = await Storage.getSettings();
    const providers = Providers.getProvidersFromSettings(settings);
    const results = await Promise.all(providers.map((p) => probeSingleProvider(p, sampleParams)));

    // Check whether ALL title-verifying sources explicitly reported the title missing
    const verifiers = results.filter((r) => TITLE_VERIFYING_IDS.has(r.id));
    const verifiedOnline = results.filter((r) => r.ok && r.tier === 2);
    const spaOnline = results.filter((r) => r.ok && r.tier === 1);
    const allVerifiersRejected = verifiers.length >= 2 && verifiers.every((r) => !r.ok);

    // Rank candidates: Tier 2 (verified title exists) first, then Tier 1 (online SPA), sorted by latency
    // User's preferred default server gets a gentle boost within the same tier if healthy
    const prefId = preferredProviderId || settings.defaultProviderId;
    const rankScore = (r) => {
        const tierScore = r.tier * 100000;
        const prefBonus = r.id === prefId ? 400 : 0;
        return tierScore + prefBonus - Math.min(r.ms || 5000, 9999);
    };

    const working = [...verifiedOnline, ...spaOnline].sort((a, b) => rankScore(b) - rankScore(a));

    // If every title-verifying provider says this title doesn't exist (and no custom provider verified it),
    // treat the title as unavailable by default so the user isn't shown broken SPA shells.
    const available = working.length > 0 && !(allVerifiersRejected && verifiedOnline.length === 0);

    return {
        available,
        recommended: available ? working[0] : null,
        candidates: working,
        results,
        allVerifiersRejected,
        checkedAt: Date.now()
    };
}

async function syncMasterEnabledState(settings) {
    extensionEnabledCache = settings.extensionEnabled !== false;
    snifferEnabledCache = extensionEnabledCache && settings.snifferEnabled !== false;
    await syncAdShieldRules(extensionEnabledCache && settings.adShieldEnabled !== false);
    try {
        chrome.action.setTitle({
            title: extensionEnabledCache
                ? 'Demo - TMDB Streaming'
                : 'Demo - TMDB Streaming (OFF)'
        });
    } catch (_) {
        // Ignore
    }
}

async function initServiceWorker() {
    hydrateOpenTabUrls();
    const settings = await Storage.getSettings();
    await syncMasterEnabledState(settings);

    // Auto-refresh remote provider list in background if stale (> 6h)
    if (settings.remoteProvidersUrl && (Date.now() - (settings.remoteProvidersUpdatedAt || 0) > REMOTE_SYNC_TTL_MS)) {
        syncRemoteProviders(settings.remoteProvidersUrl).catch((err) => {
            console.warn('[DemoTMDB] Background remote provider sync failed:', err.message);
        });
    }

    // Restore captured streams if service worker woke up from idle
    const persisted = await sessionStorageGet(['cf_tab_streams']);
    if (persisted.cf_tab_streams && typeof persisted.cf_tab_streams === 'object') {
        Object.entries(persisted.cf_tab_streams).forEach(([tabIdStr, list]) => {
            const id = Number(tabIdStr);
            if (Number.isFinite(id) && Array.isArray(list)) {
                tabStreams.set(id, list);
            }
        });
    }
}

chrome.runtime.onInstalled.addListener(() => {
    initServiceWorker();
});

chrome.runtime.onStartup.addListener(() => {
    initServiceWorker();
});

initServiceWorker();

chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes[Storage.STORAGE_KEYS.SETTINGS]) {
        const next = changes[Storage.STORAGE_KEYS.SETTINGS].newValue || {};
        syncMasterEnabledState(next);
    }
});

async function persistTabStreams() {
    const obj = {};
    tabStreams.forEach((list, tabId) => {
        if (list.length > 0) obj[String(tabId)] = list;
    });
    await sessionStorageSet({ cf_tab_streams: obj });
}

function updateTabBadge(tabId) {
    // Keep the browser toolbar icon clean at all times; stream count is shown inside Studio Player.
    if (tabId < 0) return;
    try {
        chrome.action.setBadgeText({ tabId, text: '' });
    } catch (_) {
        // Tab may already be closed
    }
}

function notifyStreamsChanged(tabId, list) {
    try {
        chrome.runtime.sendMessage({
            action: 'STREAMS_UPDATED',
            tabId,
            streams: list
        }, () => {
            void chrome.runtime.lastError;
        });
    } catch (_) {
        // Ignore broadcast error
    }
}

function recordSniffedStream(tabId, item) {
    if (tabId < 0 || !item || !item.url) return;
    let list = tabStreams.get(tabId) || [];
    const existingIdx = list.findIndex((s) => s.url === item.url);
    if (existingIdx >= 0) {
        const merged = Object.assign({}, list[existingIdx], item, {
            referer: item.referer || list[existingIdx].referer,
            origin: item.origin || list[existingIdx].origin,
            userAgent: item.userAgent || list[existingIdx].userAgent,
            contentLength: item.contentLength || list[existingIdx].contentLength,
            contentType: item.contentType || list[existingIdx].contentType,
            capturedAt: Date.now()
        });
        list[existingIdx] = merged;
    } else {
        list.unshift(Object.assign({ capturedAt: Date.now() }, item));
    }

    list.sort((a, b) => (b.priority - a.priority) || (b.capturedAt - a.capturedAt));
    if (list.length > MAX_STREAMS_PER_TAB) {
        list = list.slice(0, MAX_STREAMS_PER_TAB);
    }

    tabStreams.set(tabId, list);
    updateTabBadge(tabId, list.filter((s) => s.kind !== 'subtitle').length || list.length);
    persistTabStreams();
    notifyStreamsChanged(tabId, list);
}

function extractHeaderValue(headers, name) {
    if (!Array.isArray(headers)) return '';
    const target = name.toLowerCase();
    for (let i = 0; i < headers.length; i++) {
        if (headers[i].name && headers[i].name.toLowerCase() === target) {
            return headers[i].value || '';
        }
    }
    return '';
}

function attachWebRequestListeners() {
    const filter = { urls: ['http://*/*', 'https://*/*'] };

    const onBeforeSend = (details) => {
        if (!extensionEnabledCache || !snifferEnabledCache || details.tabId < 0) return;
        if (tabUrls.has(details.tabId) && !isAllowedSnifferUrl(tabUrls.get(details.tabId))) return;
        const referer = extractHeaderValue(details.requestHeaders, 'referer');
        const origin = extractHeaderValue(details.requestHeaders, 'origin');
        const userAgent = extractHeaderValue(details.requestHeaders, 'user-agent');

        if (referer || origin || userAgent) {
            pendingReqHeaders.set(details.requestId, {
                referer,
                origin,
                userAgent,
                ts: Date.now()
            });
            if (pendingReqHeaders.size > 400) {
                const cutoff = Date.now() - 30000;
                pendingReqHeaders.forEach((v, k) => {
                    if (v.ts < cutoff) pendingReqHeaders.delete(k);
                });
            }
        }

        const classified = HLS.classifyStreamUrl(details.url, '');
        if (classified) {
            verifyTabAllowedForSniffer(details.tabId, () => {
                recordSniffedStream(details.tabId, {
                    id: `${details.tabId}_${details.requestId}`,
                    url: details.url,
                    kind: classified.kind,
                    label: classified.label,
                    ext: classified.ext,
                    priority: classified.priority,
                    referer: referer || details.initiator || '',
                    origin: origin || details.initiator || '',
                    userAgent,
                    initiator: details.initiator || '',
                    contentType: '',
                    contentLength: 0
                });
            });
        }
    };

    const onHeadersRec = (details) => {
        if (!extensionEnabledCache || !snifferEnabledCache || details.tabId < 0) return;
        if (tabUrls.has(details.tabId) && !isAllowedSnifferUrl(tabUrls.get(details.tabId))) {
            pendingReqHeaders.delete(details.requestId);
            return;
        }
        const reqMeta = pendingReqHeaders.get(details.requestId) || {};
        pendingReqHeaders.delete(details.requestId);

        if (details.statusCode && details.statusCode >= 400) return;

        const contentType = extractHeaderValue(details.responseHeaders, 'content-type');
        const contentLengthRaw = extractHeaderValue(details.responseHeaders, 'content-length');
        const contentLength = parseInt(contentLengthRaw, 10) || 0;

        const classified = HLS.classifyStreamUrl(details.url, contentType);
        if (!classified) return;

        if (classified.kind === 'direct' && contentLength > 0 && contentLength < 80 * 1024) {
            return;
        }

        verifyTabAllowedForSniffer(details.tabId, () => {
            recordSniffedStream(details.tabId, {
                id: `${details.tabId}_${details.requestId}`,
                url: details.url,
                kind: classified.kind,
                label: classified.label,
                ext: classified.ext,
                priority: classified.priority,
                referer: reqMeta.referer || details.initiator || '',
                origin: reqMeta.origin || details.initiator || '',
                userAgent: reqMeta.userAgent || '',
                initiator: details.initiator || '',
                contentType,
                contentLength
            });
        });
    };

    try {
        chrome.webRequest.onBeforeSendHeaders.addListener(
            onBeforeSend,
            filter,
            ['requestHeaders', 'extraHeaders']
        );
    } catch (_) {
        chrome.webRequest.onBeforeSendHeaders.addListener(onBeforeSend, filter, ['requestHeaders']);
    }

    try {
        chrome.webRequest.onHeadersReceived.addListener(
            onHeadersRec,
            filter,
            ['responseHeaders', 'extraHeaders']
        );
    } catch (_) {
        chrome.webRequest.onHeadersReceived.addListener(onHeadersRec, filter, ['responseHeaders']);
    }
}

attachWebRequestListeners();

chrome.tabs.onCreated.addListener((tab) => {
    if (tab && tab.id !== undefined && (tab.url || tab.pendingUrl)) {
        tabUrls.set(tab.id, tab.url || tab.pendingUrl);
    }
});

chrome.tabs.onRemoved.addListener((tabId) => {
    tabUrls.delete(tabId);
    if (tabStreams.delete(tabId)) {
        persistTabStreams();
    }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url) {
        tabUrls.set(tabId, changeInfo.url);
        tabStreams.set(tabId, []);
        updateTabBadge(tabId, 0);
        persistTabStreams();
    }
});

// ==================== TMDB API PROXY ====================

async function tmdbFetch(path, queryParams, overrideCredential) {
    const cred = overrideCredential || await Storage.getTmdbCredential();
    const settings = await Storage.getSettings();
    const url = new URL(`https://api.themoviedb.org/3${path}`);

    if (queryParams && typeof queryParams === 'object') {
        Object.entries(queryParams).forEach(([k, v]) => {
            if (v !== undefined && v !== null && v !== '') {
                url.searchParams.set(k, String(v));
            }
        });
    }

    if (!url.searchParams.has('language') && settings.tmdbLanguage) {
        url.searchParams.set('language', settings.tmdbLanguage);
    }

    const headers = { accept: 'application/json' };
    if (cred.mode === 'api_key') {
        url.searchParams.set('api_key', cred.token);
    } else {
        headers.Authorization = `Bearer ${cred.token}`;
    }

    const response = await fetch(url.toString(), { method: 'GET', headers });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const msg = data.status_message || `TMDB API Error (${response.status})`;
        const err = new Error(msg);
        err.status = response.status;
        throw err;
    }
    return data;
}

// ==================== DNR HEADER RULES FOR STREAM DOWNLOADS ====================

async function applyFetchHeaderRule(ruleSlot, urlPattern, referer, origin) {
    const ruleId = HEADER_RULE_BASE_ID + (Number(ruleSlot) || 1);
    const requestHeaders = [];
    if (referer) {
        requestHeaders.push({ header: 'Referer', operation: 'set', value: referer });
    }
    if (origin) {
        requestHeaders.push({ header: 'Origin', operation: 'set', value: origin });
    }

    if (!requestHeaders.length) {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [ruleId] });
        return ruleId;
    }

    let domainFilter = '*';
    try {
        const parsed = new URL(urlPattern);
        domainFilter = `||${parsed.hostname}`;
    } catch (_) {
        domainFilter = '*';
    }

    const rule = {
        id: ruleId,
        priority: 100,
        action: {
            type: 'modifyHeaders',
            requestHeaders
        },
        condition: {
            urlFilter: domainFilter,
            resourceTypes: ['xmlhttprequest', 'media', 'other', 'main_frame']
        }
    };

    try {
        await chrome.declarativeNetRequest.updateSessionRules({
            removeRuleIds: [ruleId],
            addRules: [rule]
        });
        return ruleId;
    } catch (err) {
        console.warn('[DemoTMDB] Dynamic header rule skipped:', err.message);
        return null;
    }
}

async function clearFetchHeaderRules(ruleIds) {
    const ids = Array.isArray(ruleIds) && ruleIds.length
        ? ruleIds
        : Array.from({ length: 10 }, (_, idx) => HEADER_RULE_BASE_ID + idx + 1);
    try {
        await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: ids });
    } catch (_) {
        // Ignore cleanup failure
    }
}

async function triggerDirectDownload(payload) {
    const url = payload && payload.url;
    if (!url || !/^https?:\/\//i.test(url)) {
        throw new Error('Invalid stream URL');
    }
    const safeBase = HLS.sanitizeFilename(payload.filename || 'TMDB_Stream');
    const ext = String(payload.ext || 'mp4').replace(/[^a-z0-9]/gi, '') || 'mp4';
    const filename = safeBase.toLowerCase().endsWith(`.${ext.toLowerCase()}`)
        ? safeBase
        : `${safeBase}.${ext}`;

    let appliedRuleId = null;
    if (payload.referer || payload.origin) {
        appliedRuleId = await applyFetchHeaderRule(9, url, payload.referer, payload.origin);
    }

    return new Promise((resolve, reject) => {
        chrome.downloads.download(
            {
                url,
                filename,
                saveAs: Boolean(payload.saveAs)
            },
            (downloadId) => {
                if (appliedRuleId) {
                    setTimeout(() => clearFetchHeaderRules([appliedRuleId]), 15000);
                }
                if (chrome.runtime.lastError || !downloadId) {
                    reject(new Error(chrome.runtime.lastError ? chrome.runtime.lastError.message : 'Download failed to start'));
                    return;
                }
                resolve({ downloadId, filename });
            }
        );
    });
}

// ==================== MESSAGE ROUTER ====================

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return false;

    const handle = async () => {
        switch (msg.action) {
            case 'TMDB_GET_DETAILS': {
                const type = msg.type === 'tv' ? 'tv' : 'movie';
                const id = encodeURIComponent(String(msg.id));
                return tmdbFetch(`/${type}/${id}`, { append_to_response: 'external_ids,videos,recommendations' });
            }
            case 'TMDB_GET_SEASON': {
                const id = encodeURIComponent(String(msg.id));
                const season = encodeURIComponent(String(msg.season));
                return tmdbFetch(`/tv/${id}/season/${season}`);
            }
            case 'TMDB_SEARCH': {
                const query = String(msg.query || '').trim();
                if (!query) return { results: [] };
                return tmdbFetch('/search/multi', { query, include_adult: false, page: msg.page || 1 });
            }
            case 'TMDB_FIND_IMDB': {
                const imdbId = encodeURIComponent(String(msg.imdbId || ''));
                return tmdbFetch(`/find/${imdbId}`, { external_source: 'imdb_id' });
            }
            case 'TMDB_TEST_TOKEN': {
                const testCred = msg.token !== undefined
                    ? Storage.classifyTmdbCredential(msg.token)
                    : await Storage.getTmdbCredential();
                const res = await tmdbFetch('/configuration', {}, testCred);
                return {
                    ok: Boolean(res && res.images),
                    mode: testCred.mode,
                    isCustom: testCred.isCustom,
                    message: testCred.isCustom
                        ? `Custom TMDB ${testCred.mode === 'api_key' ? 'v3 API Key' : 'v4 Bearer Token'} verified!`
                        : 'Built-in Default TMDB Token is active and healthy.'
                };
            }
            case 'PROBE_PROVIDERS_HEALTH': {
                const settings = await Storage.getSettings();
                const providers = Providers.getProvidersFromSettings(settings);
                const sample = {
                    type: msg.type === 'tv' ? 'tv' : 'movie',
                    id: String(msg.id || '27205'),
                    season: msg.season || 1,
                    episode: msg.episode || 1,
                    imdbId: msg.imdbId || ''
                };
                const results = await Promise.all(providers.map((p) => probeSingleProvider(p, sample)));
                return { results, checkedAt: Date.now() };
            }
            case 'AUTO_SELECT_PROVIDER': {
                const sample = {
                    type: msg.type === 'tv' ? 'tv' : 'movie',
                    id: String(msg.id || ''),
                    season: msg.season || 1,
                    episode: msg.episode || 1,
                    imdbId: msg.imdbId || ''
                };
                if (!sample.id) {
                    throw new Error('Missing TMDB ID');
                }
                return autoSelectBestProviders(sample, msg.preferredProviderId);
            }
            case 'SYNC_REMOTE_PROVIDERS': {
                return syncRemoteProviders(msg.url);
            }
            case 'GET_TAB_STREAMS': {
                let targetTabId = msg.tabId;
                if (targetTabId === undefined || targetTabId === null) {
                    if (sender && sender.tab && sender.tab.id !== undefined) {
                        targetTabId = sender.tab.id;
                    } else {
                        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
                        targetTabId = tabs[0] ? tabs[0].id : -1;
                    }
                }
                return {
                    tabId: targetTabId,
                    streams: tabStreams.get(targetTabId) || []
                };
            }
            case 'CLEAR_TAB_STREAMS': {
                const targetTabId = msg.tabId !== undefined
                    ? msg.tabId
                    : (sender && sender.tab ? sender.tab.id : -1);
                if (targetTabId >= 0) {
                    tabStreams.set(targetTabId, []);
                    updateTabBadge(tabIdToSafe(targetTabId), 0);
                    persistTabStreams();
                    notifyStreamsChanged(targetTabId, []);
                }
                return { cleared: true };
            }
            case 'APPLY_FETCH_HEADERS': {
                const ruleId = await applyFetchHeaderRule(msg.slot || 1, msg.url, msg.referer, msg.origin);
                return { ruleId };
            }
            case 'CLEAR_FETCH_HEADERS': {
                await clearFetchHeaderRules(msg.ruleIds);
                return { ok: true };
            }
            case 'DOWNLOAD_DIRECT': {
                return triggerDirectDownload(msg);
            }
            case 'OPEN_STUDIO_PLAYER': {
                const params = new URLSearchParams();
                params.set('type', msg.type === 'tv' ? 'tv' : 'movie');
                params.set('id', String(msg.id));
                if (msg.type === 'tv') {
                    params.set('s', String(msg.season || 1));
                    params.set('e', String(msg.episode || 1));
                }
                if (msg.providerId) params.set('provider', String(msg.providerId));
                if (msg.imdbId) params.set('imdb', String(msg.imdbId));
                if (msg.title) params.set('title', String(msg.title).slice(0, 120));
                const playerUrl = chrome.runtime.getURL(`player/player.html?${params.toString()}`);

                if (msg.openInNewTab === false && sender && sender.tab && sender.tab.id !== undefined) {
                    await chrome.tabs.update(sender.tab.id, { url: playerUrl });
                    return { url: playerUrl };
                }
                const tab = await chrome.tabs.create({ url: playerUrl });
                return { tabId: tab.id, url: playerUrl };
            }
            case 'PING':
                return { alive: true, version: chrome.runtime.getManifest().version };
            default:
                throw new Error(`Unknown action: ${msg.action}`);
        }
    };

    handle()
        .then((data) => sendResponse({ ok: true, data }))
        .catch((err) => sendResponse({ ok: false, error: err && err.message ? err.message : String(err) }));

    return true;
});

function tabIdToSafe(id) {
    return Number.isFinite(Number(id)) ? Number(id) : -1;
}
