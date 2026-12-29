(function (root) {
    'use strict';

    // All built-in providers live-probed for HTTP 200 (Movie + TV) and iframe embeddability.
    const BUILTIN_PROVIDERS = [
        {
            id: 'vidlink',
            name: 'VidLink Pro',
            badge: '4K',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://vidlink.pro/movie/{id}?primaryColor=00e5ff&secondaryColor=7c4dff&title=true&poster=true&nextbutton=true',
            tvUrl: 'https://vidlink.pro/tv/{id}/{season}/{episode}?primaryColor=00e5ff&secondaryColor=7c4dff&title=true&poster=true&nextbutton=true'
        },
        {
            id: 'vixsrc',
            name: 'VixSrc',
            badge: 'FAST',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://vixsrc.to/movie/{id}?autoPlay=true&lang=en',
            tvUrl: 'https://vixsrc.to/tv/{id}/{season}/{episode}?autoPlay=true&lang=en'
        },
        {
            id: 'vidsrc_sh',
            name: 'VidSrc SH',
            badge: 'HD',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://vidsrc.sh/embed/movie?tmdb={id}&autoplay=1',
            tvUrl: 'https://vidsrc.sh/embed/tv?tmdb={id}&season={season}&episode={episode}&autoplay=1&autonext=1'
        },
        {
            id: 'vidfast',
            name: 'VidFast',
            badge: 'FAST',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://player.vidfast.vc/movie/{id}?autoPlay=true',
            tvUrl: 'https://player.vidfast.vc/tv/{id}/{season}/{episode}?autoPlay=true'
        },
        {
            id: 'cinesrc',
            name: 'CineSrc',
            badge: 'HD',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://cinesrc.st/embed/movie/{id}?autoplay=true&prioritize=true&lastserver=nebula',
            tvUrl: 'https://cinesrc.st/embed/tv/{id}?s={season}&e={episode}&autoplay=true&autonext=true&prioritize=true&lastserver=nebula'
        },
        {
            id: 'vidy',
            name: 'Vidy',
            badge: 'MULTI',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://www.vidy.st/movie/{id}?autoplay=true',
            tvUrl: 'https://www.vidy.st/tv/{id}/{season}/{episode}?autoplay=true&episodeSelector=true&nextEpisode=true'
        },
        {
            id: 'autoembed',
            name: 'AutoEmbed',
            badge: 'MULTI',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://autoembed.me/movie/tmdb/{id}',
            tvUrl: 'https://autoembed.me/tv/tmdb/{id}-{season}-{episode}'
        },
        {
            id: 'twoembed',
            name: '2Embed',
            badge: 'ALT',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://www.2embed.cc/embed/{id}',
            tvUrl: 'https://www.2embed.cc/embedtv/{id}&s={season}&e={episode}'
        },
        {
            id: 'multiembed',
            name: 'SuperEmbed',
            badge: 'ALT',
            group: 'Verified Live',
            supportsSandbox: false,
            movieUrl: 'https://multiembed.mov/?video_id={id}&tmdb=1',
            tvUrl: 'https://multiembed.mov/?video_id={id}&tmdb=1&s={season}&e={episode}'
        }
    ];

    function sanitizeTemplate(url) {
        if (typeof url !== 'string') return '';
        const trimmed = url.trim();
        if (!/^https?:\/\//i.test(trimmed)) return '';
        return trimmed;
    }

    function normalizeProvider(raw, index, kind) {
        if (!raw || typeof raw !== 'object') return null;
        const movieUrl = sanitizeTemplate(raw.movieUrl);
        const tvUrl = sanitizeTemplate(raw.tvUrl || raw.movieUrl);
        if (!movieUrl) return null;
        const prefix = kind === 'remote' ? 'remote' : 'custom';
        const id = typeof raw.id === 'string' && raw.id.trim()
            ? raw.id.trim().slice(0, 48)
            : `${prefix}_${Date.now()}_${index || 0}`;
        return {
            id,
            name: String(raw.name || (kind === 'remote' ? 'Remote Server' : 'Custom Server')).trim().slice(0, 32),
            badge: String(raw.badge || (kind === 'remote' ? 'SYNC' : 'CUSTOM')).trim().slice(0, 8).toUpperCase(),
            group: kind === 'remote' ? 'Remote Synced' : 'Custom Servers',
            custom: kind !== 'remote',
            remote: kind === 'remote',
            supportsSandbox: Boolean(raw.supportsSandbox),
            movieUrl,
            tvUrl
        };
    }

    function normalizeCustomProvider(raw, index) {
        return normalizeProvider(raw, index, 'custom');
    }

    function parseRemoteProvidersJson(raw) {
        const payload = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const listRaw = Array.isArray(payload)
            ? payload
            : (payload && Array.isArray(payload.providers) ? payload.providers : null);
        if (!listRaw) {
            throw new Error('Remote JSON must be an array or an object with a "providers" array.');
        }

        const providers = [];
        listRaw.forEach((item, idx) => {
            const norm = normalizeProvider(item, idx, 'remote');
            if (norm) providers.push(norm);
        });

        const disableIds = payload && Array.isArray(payload.disableIds)
            ? payload.disableIds.map((x) => String(x).trim()).filter(Boolean)
            : [];

        return {
            providers,
            disableIds,
            version: payload && payload.version ? String(payload.version) : ''
        };
    }

    function getAllProviders(customProviders, remoteProviders, remoteDisabledIds) {
        const disabledSet = new Set(Array.isArray(remoteDisabledIds) ? remoteDisabledIds : []);
        const byId = new Map();

        BUILTIN_PROVIDERS.forEach((p) => {
            if (!disabledSet.has(p.id)) {
                byId.set(p.id, Object.assign({}, p));
            }
        });

        // Remote synced providers can add new servers OR hot-patch existing built-in IDs
        if (Array.isArray(remoteProviders)) {
            remoteProviders.forEach((raw, idx) => {
                const norm = normalizeProvider(raw, idx, 'remote');
                if (norm && !disabledSet.has(norm.id)) {
                    byId.set(norm.id, norm);
                }
            });
        }

        // User's local custom servers always take precedence
        if (Array.isArray(customProviders)) {
            customProviders.forEach((raw, idx) => {
                const norm = normalizeProvider(raw, idx, 'custom');
                if (norm) {
                    byId.set(norm.id, norm);
                }
            });
        }

        const result = Array.from(byId.values());
        return result.length ? result : BUILTIN_PROVIDERS.map((p) => Object.assign({}, p));
    }

    function getProvidersFromSettings(settings) {
        const s = settings || {};
        return getAllProviders(s.customProviders, s.remoteProviders, s.remoteDisabledIds);
    }

    function findProvider(providerId, customProviders, remoteProviders, remoteDisabledIds) {
        const all = getAllProviders(customProviders, remoteProviders, remoteDisabledIds);
        return all.find((p) => p.id === providerId) || all[0];
    }

    function buildEmbedUrl(provider, params) {
        if (!provider || !params || !params.id) return '';
        const type = params.type === 'tv' ? 'tv' : 'movie';
        const template = type === 'tv' ? (provider.tvUrl || provider.movieUrl) : provider.movieUrl;
        if (!template) return '';

        const safeId = encodeURIComponent(String(params.id));
        const safeSeason = encodeURIComponent(String(params.season != null ? params.season : 1));
        const safeEpisode = encodeURIComponent(String(params.episode != null ? params.episode : 1));
        const safeImdb = encodeURIComponent(String(params.imdbId || ''));

        return template
            .replace(/\{id\}/g, safeId)
            .replace(/\{tmdb\}/g, safeId)
            .replace(/\{season\}/g, safeSeason)
            .replace(/\{s\}/g, safeSeason)
            .replace(/\{episode\}/g, safeEpisode)
            .replace(/\{e\}/g, safeEpisode)
            .replace(/\{imdb\}/g, safeImdb);
    }

    const api = {
        BUILTIN_PROVIDERS,
        sanitizeTemplate,
        normalizeCustomProvider,
        parseRemoteProvidersJson,
        getAllProviders,
        getProvidersFromSettings,
        findProvider,
        buildEmbedUrl
    };

    root.CineForgeProviders = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : self);
