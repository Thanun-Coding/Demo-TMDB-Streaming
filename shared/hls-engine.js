(function (root) {
    'use strict';

    function resolveUrl(baseUrl, relative) {
        if (!relative) return '';
        try {
            return new URL(relative, baseUrl).href;
        } catch (_) {
            return relative;
        }
    }

    function parseAttributes(attrString) {
        const attrs = {};
        const regex = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/gi;
        let match;
        while ((match = regex.exec(attrString)) !== null) {
            const key = match[1].toUpperCase();
            const val = match[3] !== undefined ? match[3] : match[4];
            attrs[key] = val;
        }
        return attrs;
    }

    function parseM3U8(text, baseUrl) {
        const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
        const variants = [];
        const segments = [];
        const audioTracks = [];
        let isMaster = false;
        let pendingStreamInf = null;
        let pendingDuration = 0;
        let pendingByteRange = null;
        let currentKey = null;
        let initMap = null;
        let mediaSequence = 0;

        for (let i = 0; i < lines.length; i++) {
            const line = lines[i].trim();
            if (!line) continue;

            if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) {
                const seq = parseInt(line.split(':')[1], 10);
                if (Number.isFinite(seq)) mediaSequence = seq;
                continue;
            }

            if (line.startsWith('#EXT-X-STREAM-INF:')) {
                isMaster = true;
                pendingStreamInf = parseAttributes(line.slice('#EXT-X-STREAM-INF:'.length));
                continue;
            }

            if (line.startsWith('#EXT-X-MEDIA:')) {
                const attrs = parseAttributes(line.slice('#EXT-X-MEDIA:'.length));
                if (attrs.TYPE === 'AUDIO' && attrs.URI) {
                    audioTracks.push({
                        name: attrs.NAME || attrs.LANGUAGE || 'Audio',
                        language: attrs.LANGUAGE || '',
                        groupId: attrs['GROUP-ID'] || '',
                        uri: resolveUrl(baseUrl, attrs.URI)
                    });
                }
                continue;
            }

            if (line.startsWith('#EXT-X-KEY:')) {
                const attrs = parseAttributes(line.slice('#EXT-X-KEY:'.length));
                if (attrs.METHOD === 'NONE') {
                    currentKey = null;
                } else {
                    currentKey = {
                        method: attrs.METHOD || 'NONE',
                        uri: attrs.URI ? resolveUrl(baseUrl, attrs.URI) : '',
                        iv: attrs.IV || null
                    };
                }
                continue;
            }

            if (line.startsWith('#EXT-X-MAP:')) {
                const attrs = parseAttributes(line.slice('#EXT-X-MAP:'.length));
                if (attrs.URI) {
                    initMap = {
                        uri: resolveUrl(baseUrl, attrs.URI),
                        byteRange: attrs.BYTERANGE || null
                    };
                }
                continue;
            }

            if (line.startsWith('#EXTINF:')) {
                const durPart = line.slice('#EXTINF:'.length).split(',')[0];
                const parsed = parseFloat(durPart);
                pendingDuration = Number.isFinite(parsed) ? parsed : 0;
                continue;
            }

            if (line.startsWith('#EXT-X-BYTERANGE:')) {
                pendingByteRange = line.slice('#EXT-X-BYTERANGE:'.length).trim();
                continue;
            }

            if (line.startsWith('#')) {
                continue;
            }

            const absoluteUrl = resolveUrl(baseUrl, line);
            if (pendingStreamInf) {
                const bandwidth = parseInt(pendingStreamInf.BANDWIDTH || '0', 10) || 0;
                const resolution = pendingStreamInf.RESOLUTION || '';
                const heightMatch = resolution.match(/x(\d+)/i);
                const height = heightMatch ? parseInt(heightMatch[1], 10) : 0;
                const label = height ? `${height}p` : (bandwidth ? `${Math.round(bandwidth / 1000)} kbps` : `Variant ${variants.length + 1}`);
                variants.push({
                    url: absoluteUrl,
                    bandwidth,
                    resolution,
                    height,
                    codecs: pendingStreamInf.CODECS || '',
                    label
                });
                pendingStreamInf = null;
            } else {
                const seqIndex = mediaSequence + segments.length;
                segments.push({
                    url: absoluteUrl,
                    duration: pendingDuration,
                    sequence: seqIndex,
                    byteRange: pendingByteRange,
                    key: currentKey ? Object.assign({}, currentKey) : null
                });
                pendingDuration = 0;
                pendingByteRange = null;
            }
        }

        variants.sort((a, b) => (b.height - a.height) || (b.bandwidth - a.bandwidth));

        const totalDuration = segments.reduce((acc, s) => acc + (s.duration || 0), 0);
        const isFmp4 = Boolean(initMap) || segments.some((s) => /\.(m4s|mp4|cmfv)(\?|$)/i.test(s.url));
        const hasDrm = segments.some((s) => s.key && s.key.method && s.key.method !== 'NONE' && s.key.method !== 'AES-128');

        return {
            isMaster: isMaster && variants.length > 0,
            variants,
            audioTracks,
            segments,
            initMap,
            totalDuration,
            isFmp4,
            hasDrm
        };
    }

    function hexIvToBytes(ivHex, sequence) {
        if (ivHex) {
            const clean = ivHex.replace(/^0x/i, '').padStart(32, '0');
            const out = new Uint8Array(16);
            for (let i = 0; i < 16; i++) {
                out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
            }
            return out;
        }
        // RFC 8216: when IV is omitted, use big-endian 128-bit media sequence number
        const out = new Uint8Array(16);
        let seq = BigInt(sequence || 0);
        for (let i = 15; i >= 8; i--) {
            out[i] = Number(seq & 0xffn);
            seq >>= 8n;
        }
        return out;
    }

    function sanitizeFilename(name) {
        return String(name || 'video')
            .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120) || 'video';
    }

    function buildDownloadCommands(stream, filenameBase) {
        const url = stream && stream.url ? stream.url : '';
        const referer = stream && stream.referer ? stream.referer : '';
        const origin = stream && stream.origin ? stream.origin : '';
        const ua = stream && stream.userAgent ? stream.userAgent : '';
        const safeName = sanitizeFilename(filenameBase || 'CineForge_Video');

        const q = (v) => `"${String(v).replace(/"/g, '\\"')}"`;

        // yt-dlp command
        const ytdlpParts = ['yt-dlp'];
        if (referer) ytdlpParts.push(`--referer ${q(referer)}`);
        if (origin) ytdlpParts.push(`--add-header ${q('Origin: ' + origin)}`);
        if (ua) ytdlpParts.push(`--user-agent ${q(ua)}`);
        ytdlpParts.push('--concurrent-fragments 8');
        ytdlpParts.push(`-o ${q(safeName + '.%(ext)s')}`);
        ytdlpParts.push(q(url));

        // FFmpeg command
        const ffHeaders = [];
        if (referer) ffHeaders.push(`Referer: ${referer}`);
        if (origin) ffHeaders.push(`Origin: ${origin}`);
        if (ua) ffHeaders.push(`User-Agent: ${ua}`);
        const ffParts = ['ffmpeg'];
        if (ffHeaders.length) {
            ffParts.push(`-headers ${q(ffHeaders.join('\\r\\n') + '\\r\\n')}`);
        }
        ffParts.push(`-i ${q(url)}`);
        ffParts.push('-c copy -bsf:a aac_adtstoasc');
        ffParts.push(q(safeName + '.mp4'));

        // N_m3u8DL-RE command (ultra fast Windows HLS downloader)
        const nreParts = ['N_m3u8DL-RE', q(url)];
        if (referer) nreParts.push(`-H ${q('Referer: ' + referer)}`);
        if (origin) nreParts.push(`-H ${q('Origin: ' + origin)}`);
        nreParts.push(`--save-name ${q(safeName)}`);
        nreParts.push('--auto-select --mux-after-done format=mp4');

        return {
            ytdlp: ytdlpParts.join(' '),
            ffmpeg: ffParts.join(' '),
            nm3u8dl: nreParts.join(' ')
        };
    }

    function classifyStreamUrl(url, contentType) {
        const lowerUrl = String(url || '').toLowerCase();
        const ct = String(contentType || '').toLowerCase();

        // Ignore obvious non-media / trackers / tiny segments
        if (/\.(png|jpg|jpeg|webp|gif|svg|css|woff2?|ico)(\?|$)/i.test(lowerUrl)) {
            return null;
        }
        if (/(\/seg[-_]?\d+|chunk[-_]?\d+|frag[-_]?\d+|\.ts(\?|$)|\.m4s(\?|$))/i.test(lowerUrl)) {
            return null;
        }

        if (
            /\.m3u8(\?|$)/i.test(lowerUrl) ||
            ct.includes('application/vnd.apple.mpegurl') ||
            ct.includes('application/x-mpegurl') ||
            ct.includes('audio/mpegurl')
        ) {
            const isMasterHint = /(master|index|playlist|manifest)/i.test(lowerUrl);
            return { kind: 'hls', label: isMasterHint ? 'HLS Master' : 'HLS M3U8', ext: 'ts', priority: isMasterHint ? 100 : 90 };
        }

        if (/\.mpd(\?|$)/i.test(lowerUrl) || ct.includes('application/dash+xml')) {
            return { kind: 'dash', label: 'DASH MPD', ext: 'mp4', priority: 85 };
        }

        if (
            /\.(mp4|mkv|webm|mov)(\?|$)/i.test(lowerUrl) ||
            ct.startsWith('video/')
        ) {
            const extMatch = lowerUrl.match(/\.(mp4|mkv|webm|mov)(\?|$)/i);
            const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
            return { kind: 'direct', label: ext.toUpperCase(), ext, priority: 95 };
        }

        if (
            /\.(vtt|srt|ass)(\?|$)/i.test(lowerUrl) ||
            ct.includes('text/vtt') ||
            ct.includes('application/x-subrip')
        ) {
            const extMatch = lowerUrl.match(/\.(vtt|srt|ass)(\?|$)/i);
            const ext = extMatch ? extMatch[1].toLowerCase() : 'vtt';
            return { kind: 'subtitle', label: `SUB · ${ext.toUpperCase()}`, ext, priority: 40 };
        }

        return null;
    }

    function formatBytes(bytes) {
        const n = Number(bytes);
        if (!Number.isFinite(n) || n <= 0) return '';
        const units = ['B', 'KB', 'MB', 'GB'];
        let i = 0;
        let val = n;
        while (val >= 1024 && i < units.length - 1) {
            val /= 1024;
            i++;
        }
        return `${val.toFixed(val >= 100 || i === 0 ? 0 : 1)} ${units[i]}`;
    }

    function formatDuration(seconds) {
        const s = Math.floor(Number(seconds) || 0);
        if (s <= 0) return '';
        const h = Math.floor(s / 3600);
        const m = Math.floor((s % 3600) / 60);
        const sec = s % 60;
        if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
        return `${m}m ${String(sec).padStart(2, '0')}s`;
    }

    async function decryptAes128(encryptedBuffer, keyBuffer, ivBytes) {
        const cryptoApi = root.crypto && root.crypto.subtle;
        if (!cryptoApi) {
            throw new Error('WebCrypto API unavailable for AES-128 decryption');
        }
        const cryptoKey = await cryptoApi.importKey(
            'raw',
            keyBuffer,
            { name: 'AES-CBC' },
            false,
            ['decrypt']
        );
        return cryptoApi.decrypt(
            { name: 'AES-CBC', iv: ivBytes },
            cryptoKey,
            encryptedBuffer
        );
    }

    function mergeUint8Arrays(chunks) {
        let total = 0;
        for (let i = 0; i < chunks.length; i++) {
            total += chunks[i].byteLength;
        }
        const merged = new Uint8Array(total);
        let offset = 0;
        for (let i = 0; i < chunks.length; i++) {
            merged.set(chunks[i], offset);
            offset += chunks[i].byteLength;
        }
        return merged;
    }

    const api = {
        resolveUrl,
        parseAttributes,
        parseM3U8,
        hexIvToBytes,
        sanitizeFilename,
        buildDownloadCommands,
        classifyStreamUrl,
        formatBytes,
        formatDuration,
        decryptAes128,
        mergeUint8Arrays
    };

    root.CineForgeHLS = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof globalThis !== 'undefined' ? globalThis : self);
