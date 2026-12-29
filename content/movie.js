(function () {
    'use strict';

    const CF = globalThis.CineForgeContent;
    if (!CF) return;

    function injectMovieControls() {
        if (document.getElementById('cf-movie-dock')) return true;

        const movieId = CF.getTmdbIdFromUrl('movie');
        if (!movieId) return true;

        const titleEl = document.querySelector('section.header h2 a') || document.querySelector('h2 a');
        const pageTitle = titleEl ? titleEl.textContent.trim() : document.title.replace(/\s*—\s*The Movie Database.*/i, '');

        const dock = document.createElement('div');
        dock.id = 'cf-movie-dock';
        dock.className = 'cf-action-dock';

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'cf-play-btn';
        playBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
            <span>Play Pro &amp; Download</span>
        `;
        playBtn.addEventListener('click', () => {
            CF.launchAccordingToMode({
                type: 'movie',
                id: movieId,
                title: pageTitle
            });
        });

        const modalBtn = document.createElement('button');
        modalBtn.type = 'button';
        modalBtn.className = 'cf-sec-btn';
        modalBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/></svg>
            <span>Modal</span>
        `;
        modalBtn.addEventListener('click', () => {
            CF.openCinemaModal({
                type: 'movie',
                id: movieId,
                title: pageTitle
            });
        });

        dock.appendChild(playBtn);
        dock.appendChild(modalBtn);

        return CF.insertIntoTmdbActionBar(dock);
    }

    CF.bindMasterToggleLifecycle(() => {
        CF.watchDomUntilInjected(injectMovieControls);
    });
})();
