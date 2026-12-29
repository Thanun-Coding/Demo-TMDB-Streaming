(function () {
    'use strict';

    const CF = globalThis.CineForgeContent;
    const Storage = globalThis.CineForgeStorage;
    if (!CF) return;

    let initialized = false;

    async function injectTvControls() {
        if (initialized || document.getElementById('cf-tv-dock')) return true;

        const tvId = CF.getTmdbIdFromUrl('tv');
        if (!tvId) return true;

        // Verify anchor exists first before marking initialized
        const hasAnchor = document.querySelector('ul.auto.actions')
            || document.querySelector('.play_trailer')
            || document.querySelector('.watchlist')
            || document.querySelector('div.trailer.ml-2')
            || document.querySelector('span.certification');
        if (!hasAnchor) return false;

        initialized = true;

        const titleEl = document.querySelector('section.header h2 a') || document.querySelector('h2 a');
        let showTitle = titleEl ? titleEl.textContent.trim() : document.title.replace(/\s*—\s*The Movie Database.*/i, '');

        // Check Continue Watching history to auto-select last watched S/E
        const history = await Storage.getHistory();
        const savedProgress = history.find((item) => item.type === 'tv' && String(item.id) === String(tvId));

        let selectedSeason = savedProgress && savedProgress.season != null ? Number(savedProgress.season) : 1;
        let selectedEpisode = savedProgress && savedProgress.episode != null ? Number(savedProgress.episode) : 1;
        let seasonsList = [{ season_number: 1, episode_count: 24 }];

        const dock = document.createElement('div');
        dock.id = 'cf-tv-dock';
        dock.className = 'cf-action-dock';

        const playBtn = document.createElement('button');
        playBtn.type = 'button';
        playBtn.className = 'cf-play-btn';

        function updatePlayText() {
            const label = `S${selectedSeason} · E${selectedEpisode}`;
            playBtn.innerHTML = `
                <svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>
                <span>Play ${label} &amp; Download</span>
            `;
        }
        updatePlayText();

        playBtn.addEventListener('click', () => {
            CF.launchAccordingToMode({
                type: 'tv',
                id: tvId,
                season: selectedSeason,
                episode: selectedEpisode,
                title: showTitle
            });
        });

        // Custom Animated Season/Episode Picker (replaces default browser <select>)
        const pickerWrap = document.createElement('div');
        pickerWrap.className = 'cf-ep-trigger';

        const pickerBtn = document.createElement('button');
        pickerBtn.type = 'button';
        pickerBtn.className = 'cf-sec-btn';
        pickerBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>
            <span class="cf-picker-label">S${selectedSeason} · E${selectedEpisode}</span>
        `;

        const popover = document.createElement('div');
        popover.className = 'cf-ep-popover';
        popover.innerHTML = `
            <div>
                <div class="cf-pop-label">Season</div>
                <div class="cf-chip-grid" data-role="seasons"></div>
            </div>
            <div>
                <div class="cf-pop-label">Episode</div>
                <div class="cf-chip-grid" data-role="episodes"></div>
            </div>
        `;

        const seasonsGrid = popover.querySelector('[data-role="seasons"]');
        const episodesGrid = popover.querySelector('[data-role="episodes"]');
        const pickerLabel = pickerBtn.querySelector('.cf-picker-label');

        function renderPopover() {
            seasonsGrid.innerHTML = '';
            seasonsList.forEach((s) => {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = `cf-chip${s.season_number === selectedSeason ? ' active' : ''}`;
                chip.textContent = s.season_number === 0 ? 'SP' : `S${s.season_number}`;
                chip.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectedSeason = s.season_number;
                    selectedEpisode = 1;
                    pickerLabel.textContent = `S${selectedSeason} · E${selectedEpisode}`;
                    updatePlayText();
                    renderPopover();
                });
                seasonsGrid.appendChild(chip);
            });

            const activeSeasonObj = seasonsList.find((s) => s.season_number === selectedSeason) || seasonsList[0];
            const epCount = Math.max(1, Math.min(200, (activeSeasonObj && activeSeasonObj.episode_count) || 1));
            episodesGrid.innerHTML = '';
            for (let i = 1; i <= epCount; i++) {
                const chip = document.createElement('button');
                chip.type = 'button';
                chip.className = `cf-chip${i === selectedEpisode ? ' active' : ''}`;
                chip.textContent = String(i);
                chip.addEventListener('click', (e) => {
                    e.stopPropagation();
                    selectedEpisode = i;
                    pickerLabel.textContent = `S${selectedSeason} · E${selectedEpisode}`;
                    updatePlayText();
                    popover.classList.remove('open');
                    renderPopover();
                });
                episodesGrid.appendChild(chip);
            }
        }

        pickerBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            popover.classList.toggle('open');
        });
        document.addEventListener('click', (e) => {
            if (!pickerWrap.contains(e.target)) {
                popover.classList.remove('open');
            }
        });

        pickerWrap.appendChild(pickerBtn);
        pickerWrap.appendChild(popover);

        const modalBtn = document.createElement('button');
        modalBtn.type = 'button';
        modalBtn.className = 'cf-sec-btn';
        modalBtn.innerHTML = `
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="18" x2="12" y2="21"/></svg>
            <span>Modal</span>
        `;
        modalBtn.addEventListener('click', () => {
            CF.openCinemaModal({
                type: 'tv',
                id: tvId,
                season: selectedSeason,
                episode: selectedEpisode,
                title: showTitle
            });
        });

        dock.appendChild(playBtn);
        dock.appendChild(pickerWrap);
        dock.appendChild(modalBtn);

        renderPopover();
        CF.insertIntoTmdbActionBar(dock);

        // Fetch real season/episode counts from TMDB API with automatic Zero-Key DOM fallback
        try {
            const info = await CF.fetchTvSeasons(tvId);
            if (info && info.title) showTitle = info.title;
            if (info && info.seasons && info.seasons.length) {
                seasonsList = info.seasons;
                if (!seasonsList.some((s) => s.season_number === selectedSeason)) {
                    selectedSeason = seasonsList[0].season_number;
                    selectedEpisode = 1;
                } else {
                    const maxEp = seasonsList.find((s) => s.season_number === selectedSeason).episode_count || 1;
                    if (selectedEpisode > maxEp) selectedEpisode = 1;
                }
                pickerLabel.textContent = `S${selectedSeason} · E${selectedEpisode}`;
                updatePlayText();
                renderPopover();
            }
        } catch (err) {
            console.warn('[DemoTMDB] Season fetch and Zero-Key fallback failed:', err.message);
        }

        return true;
    }

    CF.bindMasterToggleLifecycle(
        () => {
            CF.watchDomUntilInjected(() => {
                if (document.getElementById('cf-tv-dock')) return true;
                const hasAnchor = document.querySelector('ul.auto.actions')
                    || document.querySelector('.play_trailer')
                    || document.querySelector('.watchlist')
                    || document.querySelector('div.trailer.ml-2');
                if (hasAnchor) {
                    injectTvControls();
                    return true;
                }
                return false;
            });
        },
        () => {
            initialized = false;
        }
    );
})();
