(function () {
    'use strict';

    const CF = globalThis.CineForgeContent;
    if (!CF) return;

    let started = false;

    async function resolveAndInjectImdb() {
        if (started || document.getElementById('cf-imdb-dock')) return true;
        const imdbId = CF.getImdbIdFromUrl();
        if (!imdbId) return true;

        const titleHeading = document.querySelector('h1[data-testid="hero__pageTitle"]') || document.querySelector('h1');
        if (!titleHeading || !titleHeading.parentElement) return false;

        started = true;

        let resolved = null;
        try {
            const data = await CF.sendBg({ action: 'TMDB_FIND_IMDB', imdbId });
            if (data.movie_results && data.movie_results.length) {
                resolved = {
                    type: 'movie',
                    id: String(data.movie_results[0].id),
                    title: data.movie_results[0].title || titleHeading.textContent.trim()
                };
            } else if (data.tv_results && data.tv_results.length) {
                resolved = {
                    type: 'tv',
                    id: String(data.tv_results[0].id),
                    season: 1,
                    episode: 1,
                    title: data.tv_results[0].name || titleHeading.textContent.trim()
                };
            }
        } catch (err) {
            console.warn('[CineForge] IMDb -> TMDB lookup failed:', err.message);
            return true;
        }

        if (!resolved) return true;

        const dock = document.createElement('div');
        dock.id = 'cf-imdb-dock';
        dock.className = 'cf-action-dock cf-imdb-dock';

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'cf-play-btn';
        playBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            <span>Watch &amp; Download</span>
        `;
        playBtn.addEventListener('click', () => {
            CF.launchAccordingToMode(Object.assign({}, resolved, { imdbId }));
        });

        const modalBtn = document.createElement('button');
        modalBtn.type = 'button';
        modalBtn.className = 'cf-sec-btn';
        modalBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/></svg>
            <span>Modal</span>
        `;
        modalBtn.addEventListener('click', () => {
            CF.openCinemaModal(Object.assign({}, resolved, { imdbId }));
        });

        dock.appendChild(playBtn);
        dock.appendChild(modalBtn);
        titleHeading.parentElement.appendChild(dock);
        return true;
    }

    CF.bindMasterToggleLifecycle(
        () => {
            CF.watchDomUntilInjected(() => {
                const h1 = document.querySelector('h1[data-testid="hero__pageTitle"]') || document.querySelector('h1');
                if (h1) {
                    resolveAndInjectImdb();
                    return true;
                }
                return false;
            });
        },
        () => {
            started = false;
        }
    );
})();
