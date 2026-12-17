/**
 * Nexus YouTube Library Module
 * API-key-free YouTube URL parsing, thumbnail generation with offline SVG fallback,
 * manual metadata & notes editing, Watch Later / Watched / Progress tracking,
 * duplicate detection, and responsive embedded player modal with Next/Prev & playlist queue.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  let activeTab = 'videos'; // 'videos' | 'playlists'
  let videoFilter = 'all'; // 'all' | 'watchLater' | 'unwatched' | 'watched' | 'favorites' | 'recent'
  let filterCategory = 'all';
  let sortBy = 'createdAt'; // 'createdAt' | 'title' | 'channelName'
  let searchQuery = '';
  let selectMode = false;
  const selectedIds = new Set();

  const OFFLINE_VIDEO_SVG =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">
        <rect width="640" height="360" fill="#13161e"/>
        <circle cx="320" cy="180" r="46" fill="#6366f1" fill-opacity="0.22" stroke="#6366f1" stroke-width="3"/>
        <polygon points="306,158 348,180 306,202" fill="#6366f1"/>
        <text x="320" y="260" fill="#9ca3af" font-family="sans-serif" font-size="18" text-anchor="middle">YouTube Video (Offline Thumbnail)</text>
      </svg>`
    );

  function extractVideoId(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;
    if (/^[a-zA-Z0-9_-]{11}$/.test(raw)) return raw;

    try {
      const normalized = /^[a-zA-Z]+:\/\//.test(raw) ? raw : `https://${raw}`;
      const u = new URL(normalized);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();

      if (host === 'youtu.be') {
        const id = u.pathname.split('/').filter(Boolean)[0];
        return id && /^[a-zA-Z0-9_-]{11}$/.test(id) ? id : null;
      }

      if (host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
        const vParam = u.searchParams.get('v');
        if (vParam && /^[a-zA-Z0-9_-]{11}$/.test(vParam)) return vParam;

        const parts = u.pathname.split('/').filter(Boolean);
        // /embed/<id>, /shorts/<id>, /live/<id>, /v/<id>
        if (parts.length >= 2 && ['embed', 'shorts', 'live', 'v'].includes(parts[0])) {
          if (/^[a-zA-Z0-9_-]{11}$/.test(parts[1])) return parts[1];
        }
      }
    } catch {
      // Regex fallback
      const match = raw.match(/(?:v=|\/embed\/|\/shorts\/|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
      if (match) return match[1];
    }
    return null;
  }

  function getThumbnailUrl(videoId) {
    if (!videoId) return OFFLINE_VIDEO_SVG;
    return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  }

  function buildWatchUrl(videoId) {
    return `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
  }

  /**
   * Optional no-key oEmbed lookup when online; silently returns null offline or if blocked.
   */
  async function tryFetchOEmbed(videoUrl) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`,
        { signal: controller.signal }
      );
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = await res.json();
      return {
        title: data.title || '',
        channelName: data.author_name || '',
        thumbnail: data.thumbnail_url || ''
      };
    } catch {
      return null;
    }
  }

  const youtube = {
    OFFLINE_VIDEO_SVG,
    extractVideoId,
    getThumbnailUrl,
    buildWatchUrl,
    tryFetchOEmbed,

    setActiveTab(tab) {
      activeTab = tab === 'playlists' ? 'playlists' : 'videos';
    },

    async getAll() {
      return await Nexus.db.getAll('videos');
    },

    async findDuplicateByVideoId(videoId, excludeId = null) {
      if (!videoId) return null;
      const all = await youtube.getAll();
      return all.find((v) => v.id !== excludeId && v.videoId === videoId) || null;
    },

    async openVideoModal(existing = null, prefill = {}) {
      const { escapeHtml } = Nexus.utils;
      const [pickerHtml, allPlaylists] = await Promise.all([
        Nexus.categories.renderPickerHtml(
          (existing && existing.categories) || prefill.categories || []
        )(),
        Nexus.playlists ? Nexus.playlists.getAll() : Promise.resolve([])
      ]);
      const selectedPlaylistSet = new Set(
        existing
          ? allPlaylists.filter((pl) => (pl.videoIds || []).includes(existing.id)).map((pl) => pl.id)
          : prefill.playlistIds || []
      );
      const initialUrl = (existing && existing.url) || prefill.url || '';
      const initialId = (existing && existing.videoId) || extractVideoId(initialUrl) || '';

      Nexus.app.openModal({
        title: existing ? t('yt_modal_edit') : t('yt_modal_add'),
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="yt-url-input">${t('yt_url_label')}</label>
            <div class="flex-center">
              <input type="text" id="yt-url-input" class="input" value="${escapeHtml(initialUrl)}" placeholder="${t('yt_url_ph')}" />
              <button type="button" id="yt-fetch-meta-btn" class="btn btn-sm" title="${t('yt_lookup_title')}">
                <i class="fa-solid fa-wand-magic-sparkles"></i> ${t('yt_lookup')}
              </button>
            </div>
            <div id="yt-id-status" class="text-xs text-muted mt-1">
              ${initialId ? `${t('yt_id_detected', { id: `<code>${escapeHtml(initialId)}</code>` })}` : t('yt_url_hint')}
            </div>
            <div id="yt-dup-warning" class="text-xs" style="color:var(--warning); display:none; margin-top:4px;"></div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="yt-title-input">${t('yt_title_label')}</label>
              <input type="text" id="yt-title-input" class="input" value="${escapeHtml((existing && existing.title) || prefill.title || '')}" placeholder="${t('yt_title_ph')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="yt-channel-input">${t('yt_channel_label')}</label>
              <input type="text" id="yt-channel-input" class="input" value="${escapeHtml((existing && existing.channelName) || '')}" placeholder="${t('yt_channel_ph')}" />
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="yt-duration-input">${t('yt_duration_label')}</label>
              <input type="text" id="yt-duration-input" class="input" value="${escapeHtml((existing && existing.duration) || '')}" placeholder="${t('yt_duration_ph')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="yt-tags-input">${t('yt_tags_label')}</label>
              <input type="text" id="yt-tags-input" class="input" value="${escapeHtml(existing ? (existing.tags || []).join(', ') : '')}" placeholder="${t('yt_tags_ph')}" />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="yt-desc-input">${t('yt_desc_label')}</label>
            <textarea id="yt-desc-input" class="textarea" style="min-height:60px;" placeholder="${t('yt_desc_ph')}">${escapeHtml((existing && existing.description) || '')}</textarea>
          </div>

          <div class="form-group">
            <label class="form-label" for="yt-notes-input">${t('yt_notes_label')}</label>
            <textarea id="yt-notes-input" class="textarea" style="min-height:70px;" placeholder="${t('yt_notes_ph')}">${escapeHtml((existing && existing.notes) || '')}</textarea>
          </div>

          <div class="form-group">
            <label class="form-label">${t('categories')}</label>
            ${pickerHtml}
          </div>

          <div class="form-group">
            <label class="form-label">${t('yt_playlists_label')}</label>
            <div class="cat-picker" data-pl-picker>
              ${allPlaylists
                .map(
                  (pl) => `
                <button
                  type="button"
                  class="cat-pick-chip ${selectedPlaylistSet.has(pl.id) ? 'selected' : ''}"
                  data-pl-id="${escapeHtml(pl.id)}"
                >
                  <i class="fa-solid fa-list-ul" style="font-size:11px; opacity:0.75;"></i>
                  ${escapeHtml(pl.title)}
                </button>
              `
                )
                .join('')}
            </div>
            <div class="flex-center mt-1" style="gap:6px;">
              <input type="text" id="yt-quick-pl-input" class="input" style="height:30px; font-size:12px;" placeholder="${t('yt_quick_pl_ph')}" />
              <button type="button" id="yt-quick-pl-add" class="btn btn-xs"><i class="fa-solid fa-plus"></i> ${t('yt_quick_pl_add')}</button>
            </div>
          </div>

          <div class="flex-center flex-wrap" style="gap:16px;">
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="yt-watchlater-check" ${existing && existing.watchLater ? 'checked' : ''} /> ${t('yt_watchlater_check')}</label>
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="yt-watched-check" ${existing && existing.watched ? 'checked' : ''} /> ${t('yt_watched_check')}</label>
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="yt-fav-check" ${existing && existing.favorite ? 'checked' : ''} /> ${t('yt_fav_check')}</label>
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="yt-pin-check" ${existing && existing.pinned ? 'checked' : ''} /> ${t('yt_pin_check')}</label>
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: existing ? t('yt_save_add') : t('yt_add_video'),
            className: 'btn btn-primary',
            onClick: async () => {
              const urlVal = document.getElementById('yt-url-input').value.trim();
              const videoId = extractVideoId(urlVal);
              if (!videoId) {
                Nexus.app.toast(t('yt_invalid_url_toast'), 'warning');
                return;
              }
              const canonicalUrl = buildWatchUrl(videoId);
              const title = document.getElementById('yt-title-input').value.trim() || `${t('qa_type_youtube')} (${videoId})`;
              const channelName = document.getElementById('yt-channel-input').value.trim();
              const duration = document.getElementById('yt-duration-input').value.trim();
              const description = document.getElementById('yt-desc-input').value.trim();
              const notesVal = document.getElementById('yt-notes-input').value.trim();
              const categoriesVal = Nexus.categories.readPickerValues(document.getElementById('modal-body'));
              const tagsVal = Nexus.utils.parseTagsInput(document.getElementById('yt-tags-input').value);
              const watchLaterVal = document.getElementById('yt-watchlater-check').checked;
              const watchedVal = document.getElementById('yt-watched-check').checked;
              const favoriteVal = document.getElementById('yt-fav-check').checked;
              const pinnedVal = document.getElementById('yt-pin-check').checked;
              const selectedPlIds = new Set(
                Array.from(document.querySelectorAll('[data-pl-picker] .cat-pick-chip.selected')).map(
                  (btn) => btn.dataset.plId
                )
              );
              const dup = await youtube.findDuplicateByVideoId(videoId, existing ? existing.id : null);

              const doSave = async (targetExisting) => {
                const saved = await Nexus.db.save('videos', {
                  ...(targetExisting || {}),
                  videoId,
                  url: canonicalUrl,
                  thumbnail: (targetExisting && targetExisting.thumbnail) || getThumbnailUrl(videoId),
                  title,
                  channelName,
                  duration,
                  description,
                  notes: notesVal,
                  categories: categoriesVal,
                  tags: tagsVal,
                  watchLater: watchLaterVal,
                  watched: watchedVal,
                  progressPercent: watchedVal ? 100 : (targetExisting && targetExisting.progressPercent) || 0,
                  favorite: favoriteVal,
                  pinned: pinnedVal,
                  trashed: false
                });

                if (Nexus.playlists) {
                  const latestPlaylists = await Nexus.playlists.getAll();
                  for (const pl of latestPlaylists) {
                    const currentIds = Array.isArray(pl.videoIds) ? pl.videoIds : [];
                    const hasVideo = currentIds.includes(saved.id);
                    const shouldHave = selectedPlIds.has(pl.id);
                    if (shouldHave && !hasVideo) {
                      await Nexus.db.save('playlists', { ...pl, videoIds: [...currentIds, saved.id] });
                    } else if (targetExisting && !shouldHave && hasVideo) {
                      await Nexus.db.save('playlists', { ...pl, videoIds: currentIds.filter((id) => id !== saved.id) });
                    }
                  }
                }

                await Nexus.db.logActivity('videos', targetExisting ? 'updated' : 'created', saved.title, saved.id);
                Nexus.app.closeModal();
                await Nexus.app.refreshBadges();
                Nexus.app.toast(targetExisting ? t('yt_updated_toast') : t('yt_added_toast'), 'success');
                if (Nexus.app.getCurrentView() === 'youtube') {
                  await youtube.renderView(document.getElementById('view-container'));
                } else if (Nexus.app.getCurrentView() === 'dashboard') {
                  await Nexus.app.renderDashboard(document.getElementById('view-container'));
                }
              };

              if (dup && !existing) {
                Nexus.app.confirm(
                  t('yt_dup_confirm', { title: dup.title }),
                  () => doSave(dup)
                );
                return;
              }
              await doSave(existing);
            }
          }
        ]
      });

      const body = document.getElementById('modal-body');
      Nexus.categories.bindPicker(body);

      const plPicker = body.querySelector('[data-pl-picker]');
      if (plPicker) {
        plPicker.querySelectorAll('.cat-pick-chip').forEach((btn) => {
          btn.addEventListener('click', () => btn.classList.toggle('selected'));
        });
      }

      const quickPlInput = document.getElementById('yt-quick-pl-input');
      const quickPlBtn = document.getElementById('yt-quick-pl-add');
      if (quickPlInput && quickPlBtn && plPicker) {
        const createQuickPlaylist = async () => {
          const name = quickPlInput.value.trim();
          if (!name) return;
          const created = await Nexus.db.save('playlists', {
            title: name,
            description: '',
            categories: [],
            videoIds: [],
            favorite: false,
            pinned: false,
            trashed: false
          });
          await Nexus.db.logActivity('playlists', 'created', created.title, created.id);
          const chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'cat-pick-chip selected';
          chip.dataset.plId = created.id;
          chip.innerHTML = `<i class="fa-solid fa-list-ul" style="font-size:11px; opacity:0.75;"></i> ${escapeHtml(created.title)}`;
          chip.addEventListener('click', () => chip.classList.toggle('selected'));
          plPicker.appendChild(chip);
          quickPlInput.value = '';
          quickPlInput.focus();
        };
        quickPlBtn.addEventListener('click', createQuickPlaylist);
        quickPlInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            createQuickPlaylist();
          }
        });
      }

      const urlInput = document.getElementById('yt-url-input');
      const statusEl = document.getElementById('yt-id-status');
      const dupWarn = document.getElementById('yt-dup-warning');

      urlInput.addEventListener('input', async () => {
        const vid = extractVideoId(urlInput.value);
        if (vid) {
          statusEl.innerHTML = t('yt_id_detected', { id: `<code>${escapeHtml(vid)}</code>` });
          if (!existing) {
            const dup = await youtube.findDuplicateByVideoId(vid);
            if (dup) {
              dupWarn.style.display = 'block';
              dupWarn.textContent = t('yt_dup_detected', { title: dup.title });
            } else {
              dupWarn.style.display = 'none';
            }
          }
        } else {
          statusEl.textContent = t('yt_url_invalid_hint');
          dupWarn.style.display = 'none';
        }
      });

      document.getElementById('yt-fetch-meta-btn').addEventListener('click', async () => {
        const vid = extractVideoId(urlInput.value);
        if (!vid) {
          Nexus.app.toast(t('yt_enter_url_first'), 'warning');
          return;
        }
        const meta = await tryFetchOEmbed(buildWatchUrl(vid));
        if (meta) {
          if (meta.title && !document.getElementById('yt-title-input').value.trim()) {
            document.getElementById('yt-title-input').value = meta.title;
          }
          if (meta.channelName && !document.getElementById('yt-channel-input').value.trim()) {
            document.getElementById('yt-channel-input').value = meta.channelName;
          }
          Nexus.app.toast(t('yt_fetch_ok'), 'success');
        } else {
          Nexus.app.toast(t('yt_fetch_unavailable'), 'info');
        }
      });
    },

    /**
     * Responsive Video Player Modal
     * Supports single video playback, Next/Prev navigation, Playlist queue, notes & progress tracking.
     */
    async openPlayerModal(videoIdOrRecordId, queueContext = null) {
      const allVideos = await youtube.getAll();
      let currentVideo = allVideos.find(
        (v) => v.id === videoIdOrRecordId || v.videoId === videoIdOrRecordId
      );
      if (!currentVideo) {
        Nexus.app.toast(t('yt_not_found'), 'error');
        return;
      }

      const queueIds =
        queueContext && Array.isArray(queueContext.videoIds) && queueContext.videoIds.length
          ? queueContext.videoIds
          : allVideos.map((v) => v.id);

      const queueVideos = queueIds
        .map((id) => allVideos.find((v) => v.id === id))
        .filter(Boolean);

      let currentIndex = queueVideos.findIndex((v) => v.id === currentVideo.id);
      if (currentIndex < 0) currentIndex = 0;

      const renderPlayerBody = () => {
        const { escapeHtml } = Nexus.utils;
        const t = Nexus.i18n ? Nexus.i18n.t : (k) => k;
        const v = queueVideos[currentIndex] || currentVideo;
        const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
        const isFileProtocol = typeof location !== 'undefined' && location.protocol === 'file:';
        const hasPrev = currentIndex > 0;
        const hasNext = currentIndex < queueVideos.length - 1;
        const playlistTitle = queueContext && queueContext.playlistTitle;

        const embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(v.videoId)}?rel=0&enablejsapi=1`;

        Nexus.app.openModal({
          title: playlistTitle ? `${playlistTitle} — ${v.title}` : v.title,
          size: queueVideos.length > 1 ? 'xl' : 'lg',
          bodyHtml: `
            <div class="video-player-layout ${queueVideos.length > 1 ? 'with-queue' : ''}">
              <div>
                ${
                  isFileProtocol
                    ? `
                  <div class="backup-banner" style="margin-bottom:10px; flex-direction:column; align-items:flex-start; gap:8px;">
                    <div class="flex-center">
                      <i class="fa-solid fa-circle-info" style="color:var(--warning);"></i>
                      <strong>${t('yt_file_notice_title')}</strong>
                    </div>
                    <div class="text-xs">${t('yt_file_notice_desc')}</div>
                    <div class="flex-center flex-wrap" style="gap:6px;">
                      <code style="padding:3px 7px; border-radius:4px; background:var(--bg-surface); border:1px solid var(--border);">python3 -m http.server 8080</code>
                      <button type="button" class="btn btn-xs" id="player-copy-srv-btn"><i class="fa-regular fa-copy"></i> ${t('yt_copy_server_cmd')}</button>
                    </div>
                  </div>
                `
                    : ''
                }
                <div class="video-iframe-wrap">
                  ${
                    isOnline
                      ? `<iframe src="${escapeHtml(embedUrl)}" title="${escapeHtml(v.title)}" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe>`
                      : `
                    <div style="display:flex; flex-direction:column; align-items:center; justify-content:center; height:100%; padding:24px; text-align:center; color:#fff;">
                      <i class="fa-solid fa-wifi" style="font-size:28px; opacity:0.6; margin-bottom:10px;"></i>
                      <strong>${t('yt_offline_title')}</strong>
                      <p class="text-sm" style="color:#9ca3af; max-width:340px;">${t('yt_offline_desc')}</p>
                    </div>
                  `
                  }
                </div>

                <div class="flex-between flex-wrap mt-2" style="gap:8px;">
                  <div class="flex-center" style="gap:6px;">
                    <button class="btn btn-sm" id="player-prev-btn" ${!hasPrev ? 'disabled' : ''}><i class="fa-solid fa-backward-step"></i> ${t('yt_prev')}</button>
                    <button class="btn btn-sm" id="player-next-btn" ${!hasNext ? 'disabled' : ''}>${t('yt_next')} <i class="fa-solid fa-forward-step"></i></button>
                  </div>
                  <div class="flex-center flex-wrap" style="gap:6px;">
                    <button class="btn btn-sm ${v.watched ? 'btn-primary' : ''}" id="player-watched-btn">
                      <i class="fa-solid fa-check"></i> ${v.watched ? t('yt_watched') : t('yt_mark_watched')}
                    </button>
                    <button class="btn btn-sm ${v.watchLater ? 'btn-primary' : ''}" id="player-wl-btn">
                      <i class="fa-regular fa-clock"></i> ${t('yt_watch_later')}
                    </button>
                    <button class="btn btn-sm" id="player-copy-btn"><i class="fa-regular fa-copy"></i> ${t('yt_copy_link')}</button>
                    <a class="btn btn-sm" href="${escapeHtml(v.url)}" target="_blank" rel="noopener noreferrer"><i class="fa-brands fa-youtube"></i> ${t('yt_open_youtube')}</a>
                  </div>
                </div>

                <div class="card mt-2">
                  <div class="flex-between mb-2">
                    <div>
                      <strong style="font-size:15px;">${escapeHtml(v.title)}</strong>
                      <div class="text-xs text-muted">${escapeHtml(v.channelName || t('yt_default_channel'))} ${v.duration ? `• ${escapeHtml(v.duration)}` : ''}</div>
                    </div>
                    <button class="btn btn-xs" id="player-edit-meta-btn"><i class="fa-solid fa-pen"></i> ${t('edit')}</button>
                  </div>

                  <div class="form-group" style="margin-bottom:10px;">
                    <label class="form-label flex-between">
                      <span>${t('yt_watch_progress')}</span>
                      <span id="player-progress-label">${v.progressPercent || 0}%</span>
                    </label>
                    <input type="range" id="player-progress-range" min="0" max="100" value="${v.progressPercent || 0}" style="width:100%; accent-color:var(--accent);" />
                  </div>

                  <div class="form-group" style="margin-bottom:0;">
                    <label class="form-label" for="player-notes-box">${t('yt_personal_notes')}</label>
                    <textarea id="player-notes-box" class="textarea" style="min-height:75px;" placeholder="...">${escapeHtml(v.notes || '')}</textarea>
                  </div>
                </div>
              </div>

              ${
                queueVideos.length > 1
                  ? `
                <div class="card" style="display:flex; flex-direction:column; max-height:540px; overflow:hidden;">
                  <div class="section-header">
                    <h3><i class="fa-solid fa-list-ol"></i> ${t('yt_queue')} (${currentIndex + 1}/${queueVideos.length})</h3>
                  </div>
                  <div style="overflow-y:auto; display:flex; flex-direction:column; gap:6px;">
                    ${queueVideos
                      .map(
                        (qv, idx) => `
                      <div class="list-row ${idx === currentIndex ? 'active' : ''}" data-queue-idx="${idx}" style="${idx === currentIndex ? 'border-color:var(--accent); background:var(--accent-soft);' : ''}">
                        <img src="${escapeHtml(qv.thumbnail || getThumbnailUrl(qv.videoId))}" alt="" style="width:56px;height:34px;object-fit:cover;border-radius:4px;flex-shrink:0;" onerror="this.src='${OFFLINE_VIDEO_SVG}'" />
                        <div style="flex:1;min-width:0;">
                          <div class="text-xs truncate" style="font-weight:600;">${idx + 1}. ${escapeHtml(qv.title)}</div>
                          <div class="text-xs text-muted truncate">${escapeHtml(qv.channelName || t('yt_default_channel'))}</div>
                        </div>
                      </div>
                    `
                      )
                      .join('')}
                  </div>
                </div>
              `
                  : ''
              }
            </div>
          `,
          footerButtons: [{ label: t('close'), className: 'btn', onClick: () => Nexus.app.closeModal() }]
        });

        const copySrvBtn = document.getElementById('player-copy-srv-btn');
        if (copySrvBtn) {
          copySrvBtn.addEventListener('click', async () => {
            if (await Nexus.utils.copyText('python3 -m http.server 8080')) {
              Nexus.app.toast('python3 -m http.server 8080', 'success');
            }
          });
        }

        const activeVid = queueVideos[currentIndex];
        const prevBtn = document.getElementById('player-prev-btn');
        const nextBtn = document.getElementById('player-next-btn');

        if (prevBtn) {
          prevBtn.addEventListener('click', () => {
            if (currentIndex > 0) {
              currentIndex--;
              renderPlayerBody();
            }
          });
        }
        if (nextBtn) {
          nextBtn.addEventListener('click', () => {
            if (currentIndex < queueVideos.length - 1) {
              currentIndex++;
              renderPlayerBody();
            }
          });
        }

        document.querySelectorAll('[data-queue-idx]').forEach((row) => {
          row.addEventListener('click', () => {
            currentIndex = Number(row.dataset.queueIdx);
            renderPlayerBody();
          });
        });

        document.getElementById('player-watched-btn').addEventListener('click', async () => {
          const nextWatched = !activeVid.watched;
          const updated = await Nexus.db.save('videos', {
            ...activeVid,
            watched: nextWatched,
            progressPercent: nextWatched ? 100 : activeVid.progressPercent || 0
          });
          queueVideos[currentIndex] = updated;
          renderPlayerBody();
          if (Nexus.app.getCurrentView() === 'youtube') {
            await youtube.renderView(document.getElementById('view-container'));
          }
        });

        document.getElementById('player-wl-btn').addEventListener('click', async () => {
          const updated = await Nexus.db.save('videos', {
            ...activeVid,
            watchLater: !activeVid.watchLater
          });
          queueVideos[currentIndex] = updated;
          renderPlayerBody();
        });

        document.getElementById('player-copy-btn').addEventListener('click', async () => {
          if (await Nexus.utils.copyText(activeVid.url)) {
            Nexus.app.toast(t('yt_video_link_copied'), 'success');
          }
        });

        document.getElementById('player-edit-meta-btn').addEventListener('click', () => {
          youtube.openVideoModal(activeVid);
        });

        const range = document.getElementById('player-progress-range');
        const label = document.getElementById('player-progress-label');
        range.addEventListener('input', () => {
          label.textContent = `${range.value}%`;
        });
        range.addEventListener('change', async () => {
          const pct = Number(range.value);
          const updated = await Nexus.db.save('videos', {
            ...activeVid,
            progressPercent: pct,
            watched: pct === 100 ? true : activeVid.watched
          });
          queueVideos[currentIndex] = updated;
        });

        const notesBox = document.getElementById('player-notes-box');
        notesBox.addEventListener(
          'input',
          Nexus.utils.debounce(async () => {
            const updated = await Nexus.db.save('videos', {
              ...activeVid,
              notes: notesBox.value
            });
            queueVideos[currentIndex] = updated;
          }, 300)
        );
      };

      renderPlayerBody();
    },

    async renderView(container) {
      const [allVideos, allPlaylists, catList, catMap] = await Promise.all([
        youtube.getAll(),
        Nexus.playlists.getAll(),
        Nexus.categories.getAll(),
        Nexus.categories.getMap()
      ]);

      if (filterCategory !== 'all' && !catList.some((c) => c.id === filterCategory)) {
        filterCategory = 'all';
      }

      const { escapeHtml } = Nexus.utils;
      const t = Nexus.i18n ? Nexus.i18n.t : (k) => k;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-brands fa-youtube text-muted" style="margin-inline-end:8px; color:#ef4444;"></i>${t('yt_title')}</h1>
            <p>${t('yt_subtitle', { videos: allVideos.length, playlists: allPlaylists.length })}</p>
          </div>
          <div class="toolbar-group">
            <div class="pill-tabs">
              <button class="pill-tab ${activeTab === 'videos' ? 'active' : ''}" data-yt-tab="videos"><i class="fa-solid fa-video"></i> ${t('yt_tab_videos', { count: allVideos.length })}</button>
              <button class="pill-tab ${activeTab === 'playlists' ? 'active' : ''}" data-yt-tab="playlists"><i class="fa-solid fa-list-ul"></i> ${t('yt_tab_playlists', { count: allPlaylists.length })}</button>
            </div>
            <button class="btn btn-sm" id="yt-new-playlist-btn"><i class="fa-solid fa-folder-plus"></i> ${t('yt_new_playlist')}</button>
            <button class="btn btn-primary btn-sm" id="yt-add-video-btn"><i class="fa-solid fa-plus"></i> ${t('yt_add_video')}</button>
          </div>
        </div>
        <div id="yt-tab-content"></div>
      `;

      container.querySelectorAll('[data-yt-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.ytTab;
          youtube.renderView(container);
        });
      });

      document.getElementById('yt-add-video-btn').addEventListener('click', () => youtube.openVideoModal());
      document.getElementById('yt-new-playlist-btn').addEventListener('click', () => Nexus.playlists.openPlaylistModal());

      const tabContainer = document.getElementById('yt-tab-content');
      if (activeTab === 'playlists') {
        await Nexus.playlists.renderPlaylistsTab(tabContainer, allPlaylists, allVideos, catList, catMap);
        return;
      }

      // Render Videos Tab
      let filtered = allVideos.filter((v) => {
        if (videoFilter === 'watchLater' && !v.watchLater) return false;
        if (videoFilter === 'watched' && !v.watched) return false;
        if (videoFilter === 'unwatched' && v.watched) return false;
        if (videoFilter === 'favorites' && !v.favorite) return false;
        if (filterCategory !== 'all') {
          if (!Array.isArray(v.categories) || !v.categories.includes(filterCategory)) return false;
        }
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          const hay = `${v.title || ''} ${v.channelName || ''} ${v.description || ''} ${v.notes || ''} ${(v.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      filtered.sort((a, b) => {
        if (!!a.pinned !== !!b.pinned && sortBy !== 'title') return a.pinned ? -1 : 1;
        if (sortBy === 'title') return (a.title || '').localeCompare(b.title || '');
        if (sortBy === 'channelName') return (a.channelName || '').localeCompare(b.channelName || '');
        return Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0);
      });

      tabContainer.innerHTML = `
        <div class="view-toolbar">
          <div class="toolbar-group">
            <div class="pill-tabs">
              <button class="pill-tab ${videoFilter === 'all' ? 'active' : ''}" data-vf="all">${t('all')}</button>
              <button class="pill-tab ${videoFilter === 'watchLater' ? 'active' : ''}" data-vf="watchLater">${t('yt_watch_later')}</button>
              <button class="pill-tab ${videoFilter === 'unwatched' ? 'active' : ''}" data-vf="unwatched">${t('yt_unwatched')}</button>
              <button class="pill-tab ${videoFilter === 'watched' ? 'active' : ''}" data-vf="watched">${t('yt_watched')}</button>
              <button class="pill-tab ${videoFilter === 'favorites' ? 'active' : ''}" data-vf="favorites">${t('favorites')}</button>
            </div>
            <select id="yt-cat-filter" class="select" style="width:auto; padding:5px 10px;">
              <option value="all">${t('all_categories')}</option>
              ${catList.map((c) => `<option value="${escapeHtml(c.id)}" ${filterCategory === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>

          <div class="toolbar-group">
            <div class="search-input-wrap" style="height:32px; width:210px;">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" id="yt-search-input" placeholder="${t('yt_search')}" value="${escapeHtml(searchQuery)}" />
            </div>
            <select id="yt-sort-select" class="select" style="width:auto; padding:5px 10px;">
              <option value="createdAt" ${sortBy === 'createdAt' ? 'selected' : ''}>${t('yt_sort_recent')}</option>
              <option value="title" ${sortBy === 'title' ? 'selected' : ''}>${t('yt_sort_title')}</option>
              <option value="channelName" ${sortBy === 'channelName' ? 'selected' : ''}>${t('yt_sort_channel')}</option>
            </select>
            <button type="button" id="yt-select-toggle" class="btn btn-xs ${selectMode ? 'btn-primary' : ''}">
              <i class="fa-regular fa-square-check"></i> ${t('bulk_select')}
            </button>
          </div>
        </div>

        ${
          selectMode
            ? Nexus.app.renderBulkBarHtml({
                selectedCount: filtered.filter((v) => selectedIds.has(v.id)).length,
                totalCount: filtered.length,
                prefix: 'yt'
              })
            : ''
        }

        ${
          filtered.length === 0
            ? `
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fa-brands fa-youtube"></i></div>
            <h3>${t('yt_empty_title')}</h3>
            <p>${t('yt_empty_desc')}</p>
            <button class="btn btn-primary btn-sm" id="yt-empty-add"><i class="fa-solid fa-plus"></i> ${t('yt_add_video')}</button>
          </div>
        `
            : `
          <div class="cards-grid ${selectMode ? 'is-select-mode' : ''}">
            ${filtered
              .map(
                (v) => `
              <div class="card card-interactive bookmark-card ${selectMode && selectedIds.has(v.id) ? 'is-selected' : ''}" data-yt-card="${escapeHtml(v.id)}">
                <div class="video-thumb-wrap" data-yt-play="${escapeHtml(v.id)}">
                  ${
                    selectMode
                      ? `<label class="select-check-badge" data-yt-check-wrap="${escapeHtml(v.id)}"><input type="checkbox" data-yt-check="${escapeHtml(v.id)}" ${selectedIds.has(v.id) ? 'checked' : ''} /></label>`
                      : ''
                  }
                  <img src="${escapeHtml(v.thumbnail || getThumbnailUrl(v.videoId))}" alt="${escapeHtml(v.title)}" loading="lazy" onerror="this.src='${OFFLINE_VIDEO_SVG}'" />
                  <div class="video-play-overlay">
                    <div class="video-play-circle"><i class="fa-solid fa-play"></i></div>
                  </div>
                  ${v.duration ? `<span class="video-duration-pill">${escapeHtml(v.duration)}</span>` : ''}
                  ${v.watched ? `<span class="video-status-pill"><i class="fa-solid fa-check"></i> ${t('yt_watched_pill')}</span>` : ''}
                  ${
                    v.progressPercent > 0 && !v.watched
                      ? `<div class="video-progress-bar"><div class="video-progress-fill" style="width:${v.progressPercent}%;"></div></div>`
                      : ''
                  }
                </div>

                <div class="flex-between" style="align-items:flex-start; gap:8px;">
                  <div style="flex:1; min-width:0;">
                    <div class="bookmark-title" style="cursor:pointer;" data-yt-play="${escapeHtml(v.id)}">${escapeHtml(v.title)}</div>
                    <div class="text-xs text-muted">${escapeHtml(v.channelName || t('yt_default_channel'))}</div>
                  </div>
                  <div class="flex-center" style="gap:4px;">
                    <button class="icon-btn btn-xs ${v.pinned ? 'active' : ''}" data-yt-pin="${escapeHtml(v.id)}" title="${t('yt_pin_title')}" style="width:26px;height:26px;"><i class="fa-solid fa-thumbtack"></i></button>
                    <button class="icon-btn btn-xs ${v.favorite ? 'active' : ''}" data-yt-fav="${escapeHtml(v.id)}" title="${t('yt_fav_title')}" style="width:26px;height:26px;"><i class="fa-${v.favorite ? 'solid' : 'regular'} fa-star"></i></button>
                  </div>
                </div>

                ${v.notes ? `<div class="bookmark-desc"><i class="fa-regular fa-note-sticky text-muted"></i> ${escapeHtml(v.notes)}</div>` : ''}

                <div class="flex-center flex-wrap" style="gap:5px;">
                  ${Nexus.categories.renderBadges(v.categories, catMap)}
                  ${(v.tags || []).slice(0, 3).map((t) => `<span class="tag-chip">#${escapeHtml(t)}</span>`).join('')}
                </div>

                <div class="card-footer-actions">
                  <div class="flex-center" style="gap:5px;">
                    <button class="btn btn-primary btn-xs" data-yt-play="${escapeHtml(v.id)}"><i class="fa-solid fa-play"></i> ${t('yt_watch')}</button>
                    <button class="btn btn-xs" data-yt-add-pl="${escapeHtml(v.id)}" title="${t('yt_add_to_playlist')}"><i class="fa-solid fa-list-ul"></i></button>
                  </div>
                  <div class="flex-center" style="gap:4px;">
                    <button class="icon-btn btn-xs ${v.watchLater ? 'active' : ''}" data-yt-wl="${escapeHtml(v.id)}" title="${t('yt_watch_later')}" style="width:28px;height:28px;"><i class="fa-regular fa-clock"></i></button>
                    <button class="icon-btn btn-xs ${v.watched ? 'active' : ''}" data-yt-watched="${escapeHtml(v.id)}" title="${t('yt_toggle_watched')}" style="width:28px;height:28px;"><i class="fa-solid fa-check"></i></button>
                    <button class="icon-btn btn-xs" data-yt-copy="${escapeHtml(v.id)}" title="${t('yt_copy_title')}" style="width:28px;height:28px;"><i class="fa-regular fa-copy"></i></button>
                    <button class="icon-btn btn-xs" data-yt-edit="${escapeHtml(v.id)}" title="${t('yt_edit_title')}" style="width:28px;height:28px;"><i class="fa-solid fa-pen"></i></button>
                    <button class="icon-btn btn-xs" data-yt-del="${escapeHtml(v.id)}" title="${t('yt_delete_title')}" style="width:28px;height:28px; color:var(--danger);"><i class="fa-solid fa-trash-can"></i></button>
                  </div>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      `;

      const emptyAdd = document.getElementById('yt-empty-add');
      if (emptyAdd) emptyAdd.addEventListener('click', () => youtube.openVideoModal());

      const selectToggleBtn = document.getElementById('yt-select-toggle');
      if (selectToggleBtn) {
        selectToggleBtn.addEventListener('click', () => {
          selectMode = !selectMode;
          if (!selectMode) selectedIds.clear();
          youtube.renderView(container);
        });
      }

      if (selectMode) {
        Nexus.app.bindBulkBar({
          prefix: 'yt',
          visibleIds: filtered.map((v) => v.id),
          selectedSet: selectedIds,
          onChange: (keepMode) => {
            if (keepMode === false) selectMode = false;
            youtube.renderView(container);
          },
          onDelete: async (ids) => {
            selectedIds.clear();
            selectMode = false;
            await Nexus.app.bulkTrash('videos', ids, () => {
              if (Nexus.app.getCurrentView() === 'youtube') youtube.renderView(container);
            });
          }
        });

        tabContainer.querySelectorAll('[data-yt-check-wrap]').forEach((wrap) => {
          wrap.addEventListener('click', (e) => e.stopPropagation());
        });

        tabContainer.querySelectorAll('[data-yt-check]').forEach((cb) => {
          cb.addEventListener('change', (e) => {
            e.stopPropagation();
            const id = cb.dataset.ytCheck;
            if (cb.checked) selectedIds.add(id);
            else selectedIds.delete(id);
            youtube.renderView(container);
          });
        });

        tabContainer.querySelectorAll('[data-yt-card]').forEach((card) => {
          card.addEventListener('click', (e) => {
            if (e.target.closest('input[type="checkbox"], .select-check-badge')) return;
            const id = card.dataset.ytCard;
            if (selectedIds.has(id)) selectedIds.delete(id);
            else selectedIds.add(id);
            youtube.renderView(container);
          });
        });
      }

      tabContainer.querySelectorAll('[data-vf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          videoFilter = btn.dataset.vf;
          youtube.renderView(container);
        });
      });

      document.getElementById('yt-cat-filter').addEventListener('change', (e) => {
        filterCategory = e.target.value;
        youtube.renderView(container);
      });

      document.getElementById('yt-sort-select').addEventListener('change', (e) => {
        sortBy = e.target.value;
        youtube.renderView(container);
      });

      document.getElementById('yt-search-input').addEventListener(
        'input',
        Nexus.utils.debounce(async (e) => {
          searchQuery = e.target.value;
          await youtube.renderView(container);
          const restored = document.getElementById('yt-search-input');
          if (restored) {
            restored.focus();
            restored.setSelectionRange(searchQuery.length, searchQuery.length);
          }
        }, 180)
      );

      if (!selectMode) {
        tabContainer.querySelectorAll('[data-yt-play]').forEach((el) => {
          el.addEventListener('click', () => {
            youtube.openPlayerModal(el.dataset.ytPlay, {
              videoIds: filtered.map((x) => x.id)
            });
          });
        });

        tabContainer.querySelectorAll('[data-yt-add-pl]').forEach((btn) => {
          btn.addEventListener('click', () => Nexus.playlists.openAddVideoToPlaylistModal(btn.dataset.ytAddPl));
        });

        tabContainer.querySelectorAll('[data-yt-fav]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allVideos.find((x) => x.id === btn.dataset.ytFav);
            if (!item) return;
            await Nexus.db.save('videos', { ...item, favorite: !item.favorite });
            await Nexus.app.refreshBadges();
            youtube.renderView(container);
          });
        });

        tabContainer.querySelectorAll('[data-yt-pin]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allVideos.find((x) => x.id === btn.dataset.ytPin);
            if (!item) return;
            await Nexus.db.save('videos', { ...item, pinned: !item.pinned });
            youtube.renderView(container);
          });
        });

        tabContainer.querySelectorAll('[data-yt-wl]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allVideos.find((x) => x.id === btn.dataset.ytWl);
            if (!item) return;
            await Nexus.db.save('videos', { ...item, watchLater: !item.watchLater });
            youtube.renderView(container);
          });
        });

        tabContainer.querySelectorAll('[data-yt-watched]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allVideos.find((x) => x.id === btn.dataset.ytWatched);
            if (!item) return;
            const next = !item.watched;
            await Nexus.db.save('videos', { ...item, watched: next, progressPercent: next ? 100 : 0 });
            youtube.renderView(container);
          });
        });

        tabContainer.querySelectorAll('[data-yt-copy]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allVideos.find((x) => x.id === btn.dataset.ytCopy);
            if (item && (await Nexus.utils.copyText(item.url))) {
              Nexus.app.toast(t('yt_copied_toast'), 'success');
            }
          });
        });

        tabContainer.querySelectorAll('[data-yt-edit]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const item = allVideos.find((x) => x.id === btn.dataset.ytEdit);
            if (item) youtube.openVideoModal(item);
          });
        });

        tabContainer.querySelectorAll('[data-yt-del]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.dataset.ytDel;
            await Nexus.db.trash('videos', id);
            await Nexus.app.refreshBadges();
            Nexus.app.toastWithUndo('Video moved to Trash', async () => {
              await Nexus.db.restore('videos', id);
              await Nexus.app.refreshBadges();
              if (Nexus.app.getCurrentView() === 'youtube') youtube.renderView(container);
            });
            youtube.renderView(container);
          });
        });
      }
    }
  };

  Nexus.youtube = youtube;
})(window);
