/**
 * Nexus YouTube Playlists Module
 * Create, edit, delete playlists; add multiple videos; drag-and-drop + button reordering;
 * covers, descriptions, favorites, pinning, and integrated playlist playback.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  let selectedPlaylistId = null;
  let plSelectMode = false;
  const plSelectedIds = new Set();

  const playlists = {
    async getAll() {
      return await Nexus.db.getAll('playlists');
    },

    openPlaylistDetail(playlistId) {
      selectedPlaylistId = playlistId;
      Nexus.youtube.setActiveTab('playlists');
      Nexus.app.navigate('youtube');
    },

    async openPlaylistModal(existing = null) {
      const { escapeHtml } = Nexus.utils;
      const pickerHtml = await Nexus.categories.renderPickerHtml(
        (existing && existing.categories) || []
      )();

      Nexus.app.openModal({
        title: existing ? t('pl_modal_edit') : t('pl_modal_create'),
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="pl-title-input">${t('pl_name_label')}</label>
            <input type="text" id="pl-title-input" class="input" value="${escapeHtml(existing ? existing.title : '')}" placeholder="${t('pl_name_ph')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="pl-desc-input">${t('pl_desc_label')}</label>
            <textarea id="pl-desc-input" class="textarea" style="min-height:68px;" placeholder="${t('pl_desc_ph')}">${escapeHtml(existing ? existing.description || '' : '')}</textarea>
          </div>
          <div class="form-group">
            <label class="form-label" for="pl-cover-input">${t('pl_cover_label')}</label>
            <input type="url" id="pl-cover-input" class="input" value="${escapeHtml(existing ? existing.coverUrl || '' : '')}" placeholder="${t('pl_cover_ph')}" />
          </div>
          <div class="form-group">
            <label class="form-label">${t('categories')}</label>
            ${pickerHtml}
          </div>
          <div class="flex-center" style="gap:16px;">
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="pl-fav-check" ${existing && existing.favorite ? 'checked' : ''} /> ${t('pl_fav_check')}</label>
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="pl-pin-check" ${existing && existing.pinned ? 'checked' : ''} /> ${t('pl_pin_check')}</label>
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: existing ? t('pl_save_add') : t('pl_create'),
            className: 'btn btn-primary',
            onClick: async () => {
              const title = document.getElementById('pl-title-input').value.trim();
              if (!title) {
                Nexus.app.toast(t('pl_name_required'), 'warning');
                return;
              }
              const saved = await Nexus.db.save('playlists', {
                ...(existing || {}),
                title,
                description: document.getElementById('pl-desc-input').value.trim(),
                coverUrl: document.getElementById('pl-cover-input').value.trim(),
                categories: Nexus.categories.readPickerValues(document.getElementById('modal-body')),
                favorite: document.getElementById('pl-fav-check').checked,
                pinned: document.getElementById('pl-pin-check').checked,
                videoIds: (existing && existing.videoIds) || [],
                trashed: false
              });
              selectedPlaylistId = saved.id;
              await Nexus.db.logActivity('playlists', existing ? 'updated' : 'created', saved.title, saved.id);
              Nexus.app.closeModal();
              await Nexus.app.refreshBadges();
              Nexus.app.toast(existing ? t('pl_updated_toast') : t('pl_created_toast'), 'success');
              if (Nexus.app.getCurrentView() === 'youtube') {
                Nexus.youtube.setActiveTab('playlists');
                await Nexus.youtube.renderView(document.getElementById('view-container'));
              } else if (Nexus.app.getCurrentView() === 'dashboard') {
                await Nexus.app.renderDashboard(document.getElementById('view-container'));
              }
            }
          }
        ]
      });
      Nexus.categories.bindPicker(document.getElementById('modal-body'));
    },

    async openAddVideoToPlaylistModal(videoId) {
      const allPlaylists = await playlists.getAll();
      const { escapeHtml } = Nexus.utils;
      if (!allPlaylists.length) {
        Nexus.app.toast(t('pl_create_first_toast'), 'info');
        await playlists.openPlaylistModal();
        return;
      }

      Nexus.app.openModal({
        title: t('pl_add_video_title'),
        bodyHtml: `
          <div class="list-stack">
            ${allPlaylists
              .map((pl) => {
                const checked = Array.isArray(pl.videoIds) && pl.videoIds.includes(videoId);
                return `
                  <label class="list-row" style="cursor:pointer;">
                    <span class="flex-center">
                      <input type="checkbox" class="pl-target-check" value="${escapeHtml(pl.id)}" ${checked ? 'checked' : ''} />
                      <strong>${escapeHtml(pl.title)}</strong>
                    </span>
                    <span class="badge">${t('pl_video_count_badge', { count: (pl.videoIds || []).length })}</span>
                  </label>
                `;
              })
              .join('')}
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: t('pl_save_btn'),
            className: 'btn btn-primary',
            onClick: async () => {
              const checks = Array.from(document.querySelectorAll('.pl-target-check'));
              for (const cb of checks) {
                const pl = allPlaylists.find((p) => p.id === cb.value);
                if (!pl) continue;
                const set = new Set(pl.videoIds || []);
                if (cb.checked) set.add(videoId);
                else set.delete(videoId);
                await Nexus.db.save('playlists', { ...pl, videoIds: Array.from(set) });
              }
              Nexus.app.closeModal();
              Nexus.app.toast(t('pl_videos_updated_toast'), 'success');
              if (Nexus.app.getCurrentView() === 'youtube') {
                await Nexus.youtube.renderView(document.getElementById('view-container'));
              }
            }
          }
        ]
      });
    },

    async openMultiAddVideosModal(playlist) {
      const allVideos = await Nexus.youtube.getAll();
      const { escapeHtml } = Nexus.utils;
      const existingSet = new Set(playlist.videoIds || []);

      Nexus.app.openModal({
        title: t('pl_manage_title', { title: playlist.title }),
        size: 'lg',
        bodyHtml:
          allVideos.length === 0
            ? `<p class="text-muted">${t('pl_no_videos_lib')}</p>`
            : `
          <div class="list-stack" style="max-height:420px; overflow-y:auto;">
            ${allVideos
              .map(
                (v) => `
              <label class="list-row" style="cursor:pointer;">
                <span class="flex-center" style="min-width:0; flex:1;">
                  <input type="checkbox" class="multi-vid-check" value="${escapeHtml(v.id)}" ${existingSet.has(v.id) ? 'checked' : ''} />
                  <img src="${escapeHtml(v.thumbnail || Nexus.youtube.getThumbnailUrl(v.videoId))}" alt="" style="width:52px;height:32px;object-fit:cover;border-radius:4px;" onerror="this.src='${Nexus.youtube.OFFLINE_VIDEO_SVG}'" />
                  <span class="truncate"><strong>${escapeHtml(v.title)}</strong> <span class="text-xs text-muted">${escapeHtml(v.channelName || '')}</span></span>
                </span>
              </label>
            `
              )
              .join('')}
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: t('pl_save_videos'),
            className: 'btn btn-primary',
            onClick: async () => {
              const checkedIds = Array.from(document.querySelectorAll('.multi-vid-check:checked')).map(
                (el) => el.value
              );
              // Keep existing order for retained videos, append newly checked ones
              const kept = (playlist.videoIds || []).filter((id) => checkedIds.includes(id));
              const added = checkedIds.filter((id) => !kept.includes(id));
              await Nexus.db.save('playlists', { ...playlist, videoIds: [...kept, ...added] });
              Nexus.app.closeModal();
              Nexus.app.toast(t('pl_videos_updated_toast'), 'success');
              await Nexus.youtube.renderView(document.getElementById('view-container'));
            }
          }
        ]
      });
    },

    async renderPlaylistsTab(container, allPlaylists, allVideos, catList, catMap) {
      const { escapeHtml } = Nexus.utils;
      const videoMap = new Map(allVideos.map((v) => [v.id, v]));

      const sorted = [...allPlaylists].sort((a, b) => {
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0);
      });

      if (selectedPlaylistId) {
        const pl = sorted.find((p) => p.id === selectedPlaylistId);
        if (pl) {
          await playlists._renderPlaylistDetail(container, pl, videoMap, catMap);
          return;
        }
        selectedPlaylistId = null;
      }

      if (sorted.length === 0) {
        container.innerHTML = `
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fa-solid fa-list-ul"></i></div>
            <h3>${t('pl_empty_title')}</h3>
            <p>${t('pl_empty_desc')}</p>
            <button class="btn btn-primary btn-sm" id="pl-empty-create"><i class="fa-solid fa-folder-plus"></i> ${t('pl_create')}</button>
          </div>
        `;
        document.getElementById('pl-empty-create').addEventListener('click', () => playlists.openPlaylistModal());
        return;
      }

      container.innerHTML = `
        <div class="flex-between mb-2">
          <span class="text-xs text-muted">${t('yt_tab_playlists', { count: sorted.length })}</span>
          <button type="button" id="pl-select-toggle" class="btn btn-xs ${plSelectMode ? 'btn-primary' : ''}">
            <i class="fa-regular fa-square-check"></i> ${t('bulk_select')}
          </button>
        </div>
        ${
          plSelectMode
            ? Nexus.app.renderBulkBarHtml({
                selectedCount: sorted.filter((p) => plSelectedIds.has(p.id)).length,
                totalCount: sorted.length,
                prefix: 'pl'
              })
            : ''
        }
        <div class="cards-grid ${plSelectMode ? 'is-select-mode' : ''}">
          ${sorted
            .map((pl) => {
              const validVideos = (pl.videoIds || []).map((id) => videoMap.get(id)).filter(Boolean);
              const cover =
                pl.coverUrl ||
                (validVideos[0] && (validVideos[0].thumbnail || Nexus.youtube.getThumbnailUrl(validVideos[0].videoId))) ||
                Nexus.youtube.OFFLINE_VIDEO_SVG;

              return `
                <div class="card card-interactive bookmark-card ${plSelectMode && plSelectedIds.has(pl.id) ? 'is-selected' : ''}" data-pl-card="${escapeHtml(pl.id)}">
                  <div class="video-thumb-wrap" data-pl-open="${escapeHtml(pl.id)}">
                    ${
                      plSelectMode
                        ? `<label class="select-check-badge" data-pl-check-wrap="${escapeHtml(pl.id)}"><input type="checkbox" data-pl-check="${escapeHtml(pl.id)}" ${plSelectedIds.has(pl.id) ? 'checked' : ''} /></label>`
                        : ''
                    }
                    <img src="${escapeHtml(cover)}" alt="${escapeHtml(pl.title)}" onerror="this.src='${Nexus.youtube.OFFLINE_VIDEO_SVG}'" />
                    <span class="video-duration-pill"><i class="fa-solid fa-list"></i> ${t('pl_video_count_badge', { count: validVideos.length })}</span>
                  </div>

                  <div class="flex-between">
                    <strong style="font-size:15px; cursor:pointer;" data-pl-open="${escapeHtml(pl.id)}">${escapeHtml(pl.title)}</strong>
                    <div class="flex-center" style="gap:4px;">
                      <button class="icon-btn btn-xs ${pl.pinned ? 'active' : ''}" data-pl-pin="${escapeHtml(pl.id)}" title="${t('pl_pin_title')}" style="width:26px;height:26px;"><i class="fa-solid fa-thumbtack"></i></button>
                      <button class="icon-btn btn-xs ${pl.favorite ? 'active' : ''}" data-pl-fav="${escapeHtml(pl.id)}" title="${t('pl_fav_title')}" style="width:26px;height:26px;"><i class="fa-${pl.favorite ? 'solid' : 'regular'} fa-star"></i></button>
                    </div>
                  </div>

                  ${pl.description ? `<div class="bookmark-desc">${escapeHtml(pl.description)}</div>` : ''}

                  <div class="flex-center flex-wrap" style="gap:5px;">
                    ${Nexus.categories.renderBadges(pl.categories, catMap)}
                  </div>

                  <div class="card-footer-actions">
                    <div class="flex-center" style="gap:5px;">
                      <button class="btn btn-primary btn-xs" data-pl-play="${escapeHtml(pl.id)}" ${validVideos.length === 0 ? 'disabled' : ''}><i class="fa-solid fa-play"></i> ${t('pl_play_all')}</button>
                      <button class="btn btn-xs" data-pl-open="${escapeHtml(pl.id)}">${t('pl_manage')}</button>
                    </div>
                    <div class="flex-center" style="gap:4px;">
                      <button class="icon-btn btn-xs" data-pl-edit="${escapeHtml(pl.id)}" title="${t('pl_edit_title')}" style="width:28px;height:28px;"><i class="fa-solid fa-pen"></i></button>
                      <button class="icon-btn btn-xs" data-pl-del="${escapeHtml(pl.id)}" title="${t('pl_delete_title')}" style="width:28px;height:28px; color:var(--danger);"><i class="fa-solid fa-trash-can"></i></button>
                    </div>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>
      `;

      const plSelectToggle = document.getElementById('pl-select-toggle');
      if (plSelectToggle) {
        plSelectToggle.addEventListener('click', () => {
          plSelectMode = !plSelectMode;
          if (!plSelectMode) plSelectedIds.clear();
          Nexus.youtube.renderView(document.getElementById('view-container'));
        });
      }

      if (plSelectMode) {
        Nexus.app.bindBulkBar({
          prefix: 'pl',
          visibleIds: sorted.map((p) => p.id),
          selectedSet: plSelectedIds,
          onChange: (keepMode) => {
            if (keepMode === false) plSelectMode = false;
            Nexus.youtube.renderView(document.getElementById('view-container'));
          },
          onDelete: async (ids) => {
            plSelectedIds.clear();
            plSelectMode = false;
            await Nexus.app.bulkTrash('playlists', ids, () => {
              if (Nexus.app.getCurrentView() === 'youtube') {
                Nexus.youtube.renderView(document.getElementById('view-container'));
              }
            });
          }
        });

        container.querySelectorAll('[data-pl-check-wrap]').forEach((wrap) => {
          wrap.addEventListener('click', (e) => e.stopPropagation());
        });

        container.querySelectorAll('[data-pl-check]').forEach((cb) => {
          cb.addEventListener('change', (e) => {
            e.stopPropagation();
            const id = cb.dataset.plCheck;
            if (cb.checked) plSelectedIds.add(id);
            else plSelectedIds.delete(id);
            Nexus.youtube.renderView(document.getElementById('view-container'));
          });
        });

        container.querySelectorAll('[data-pl-card]').forEach((card) => {
          card.addEventListener('click', (e) => {
            if (e.target.closest('input[type="checkbox"], .select-check-badge')) return;
            const id = card.dataset.plCard;
            if (plSelectedIds.has(id)) plSelectedIds.delete(id);
            else plSelectedIds.add(id);
            Nexus.youtube.renderView(document.getElementById('view-container'));
          });
        });
      }

      if (!plSelectMode) {
        container.querySelectorAll('[data-pl-open]').forEach((el) => {
          el.addEventListener('click', () => {
            selectedPlaylistId = el.dataset.plOpen;
            Nexus.youtube.renderView(document.getElementById('view-container'));
          });
        });

        container.querySelectorAll('[data-pl-play]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const pl = sorted.find((p) => p.id === btn.dataset.plPlay);
            if (!pl || !pl.videoIds.length) return;
            Nexus.youtube.openPlayerModal(pl.videoIds[0], {
              playlistId: pl.id,
              playlistTitle: pl.title,
              videoIds: pl.videoIds
            });
          });
        });

        container.querySelectorAll('[data-pl-fav]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const pl = sorted.find((p) => p.id === btn.dataset.plFav);
            if (!pl) return;
            await Nexus.db.save('playlists', { ...pl, favorite: !pl.favorite });
            await Nexus.app.refreshBadges();
            Nexus.youtube.renderView(document.getElementById('view-container'));
          });
        });

        container.querySelectorAll('[data-pl-pin]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const pl = sorted.find((p) => p.id === btn.dataset.plPin);
            if (!pl) return;
            await Nexus.db.save('playlists', { ...pl, pinned: !pl.pinned });
            Nexus.youtube.renderView(document.getElementById('view-container'));
          });
        });

        container.querySelectorAll('[data-pl-edit]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const pl = sorted.find((p) => p.id === btn.dataset.plEdit);
            if (pl) playlists.openPlaylistModal(pl);
          });
        });

        container.querySelectorAll('[data-pl-del]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.dataset.plDel;
            await Nexus.db.trash('playlists', id);
            await Nexus.app.refreshBadges();
            Nexus.app.toastWithUndo(t('pl_moved_trash_toast'), async () => {
              await Nexus.db.restore('playlists', id);
              await Nexus.app.refreshBadges();
              if (Nexus.app.getCurrentView() === 'youtube') {
                Nexus.youtube.renderView(document.getElementById('view-container'));
              }
            });
            Nexus.youtube.renderView(document.getElementById('view-container'));
          });
        });
      }
    },

    async _renderPlaylistDetail(container, pl, videoMap, catMap) {
      const { escapeHtml } = Nexus.utils;
      const validIds = (pl.videoIds || []).filter((id) => videoMap.has(id));

      container.innerHTML = `
        <div class="card mb-3">
          <div class="flex-between flex-wrap" style="gap:12px;">
            <div class="flex-center" style="gap:12px;">
              <button class="btn btn-sm" id="pl-back-btn"><i class="fa-solid fa-arrow-${Nexus.i18n && Nexus.i18n.isRTL() ? 'right' : 'left'}"></i> ${t('pl_back')}</button>
              <div>
                <h2 style="margin:0; font-size:18px;">${escapeHtml(pl.title)}</h2>
                <div class="text-xs text-muted">${t('pl_reorder_hint', { count: validIds.length })}</div>
              </div>
            </div>
            <div class="flex-center flex-wrap" style="gap:8px;">
              <button class="btn btn-sm" id="pl-manage-vids-btn"><i class="fa-solid fa-list-check"></i> ${t('pl_manage_vids')}</button>
              <button class="btn btn-sm" id="pl-detail-edit-btn"><i class="fa-solid fa-pen"></i> ${t('edit')}</button>
              <button class="btn btn-primary btn-sm" id="pl-detail-play-btn" ${validIds.length === 0 ? 'disabled' : ''}><i class="fa-solid fa-play"></i> ${t('pl_play')}</button>
            </div>
          </div>
          ${pl.description ? `<p class="text-sm text-muted mt-2" style="margin-bottom:0;">${escapeHtml(pl.description)}</p>` : ''}
          <div class="flex-center flex-wrap mt-2" style="gap:6px;">
            ${Nexus.categories.renderBadges(pl.categories, catMap)}
          </div>
        </div>

        ${
          validIds.length === 0
            ? `
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fa-solid fa-film"></i></div>
            <h3>${t('pl_no_videos_title')}</h3>
            <p>${t('pl_no_videos_desc')}</p>
            <button class="btn btn-primary btn-sm" id="pl-empty-add-vids"><i class="fa-solid fa-plus"></i> ${t('pl_add_videos')}</button>
          </div>
        `
            : `
          <div class="list-stack" id="pl-reorder-list">
            ${validIds
              .map((vidId, idx) => {
                const v = videoMap.get(vidId);
                return `
                  <div class="playlist-video-row" draggable="true" data-pl-vid="${escapeHtml(vidId)}" data-pl-idx="${idx}">
                    <i class="fa-solid fa-grip-vertical text-muted" title="${t('pl_drag')}"></i>
                    <span class="badge">${idx + 1}</span>
                    <img src="${escapeHtml(v.thumbnail || Nexus.youtube.getThumbnailUrl(v.videoId))}" alt="" style="width:76px;height:44px;object-fit:cover;border-radius:6px;cursor:pointer;" data-pl-play-idx="${idx}" onerror="this.src='${Nexus.youtube.OFFLINE_VIDEO_SVG}'" />
                    <div style="flex:1; min-width:0; cursor:pointer;" data-pl-play-idx="${idx}">
                      <div class="truncate" style="font-weight:600; font-size:13.5px;">${escapeHtml(v.title)}</div>
                      <div class="text-xs text-muted">${escapeHtml(v.channelName || t('yt_default_channel'))} ${v.duration ? `• ${escapeHtml(v.duration)}` : ''}</div>
                    </div>
                    <div class="flex-center" style="gap:4px;">
                      <button class="icon-btn btn-xs" data-pl-up="${idx}" ${idx === 0 ? 'disabled' : ''} title="${t('pl_move_up')}" style="width:28px;height:28px;"><i class="fa-solid fa-arrow-up"></i></button>
                      <button class="icon-btn btn-xs" data-pl-down="${idx}" ${idx === validIds.length - 1 ? 'disabled' : ''} title="${t('pl_move_down')}" style="width:28px;height:28px;"><i class="fa-solid fa-arrow-down"></i></button>
                      <button class="icon-btn btn-xs" data-pl-remove="${idx}" title="${t('pl_remove')}" style="width:28px;height:28px; color:var(--danger);"><i class="fa-solid fa-xmark"></i></button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>
        `
        }
      `;

      document.getElementById('pl-back-btn').addEventListener('click', () => {
        selectedPlaylistId = null;
        Nexus.youtube.renderView(document.getElementById('view-container'));
      });

      document.getElementById('pl-manage-vids-btn').addEventListener('click', () => playlists.openMultiAddVideosModal(pl));
      const emptyAdd = document.getElementById('pl-empty-add-vids');
      if (emptyAdd) emptyAdd.addEventListener('click', () => playlists.openMultiAddVideosModal(pl));

      document.getElementById('pl-detail-edit-btn').addEventListener('click', () => playlists.openPlaylistModal(pl));
      document.getElementById('pl-detail-play-btn').addEventListener('click', () => {
        if (!validIds.length) return;
        Nexus.youtube.openPlayerModal(validIds[0], {
          playlistId: pl.id,
          playlistTitle: pl.title,
          videoIds: validIds
        });
      });

      container.querySelectorAll('[data-pl-play-idx]').forEach((el) => {
        el.addEventListener('click', () => {
          const idx = Number(el.dataset.plPlayIdx);
          Nexus.youtube.openPlayerModal(validIds[idx], {
            playlistId: pl.id,
            playlistTitle: pl.title,
            videoIds: validIds
          });
        });
      });

      const reorderAndSave = async (nextIds) => {
        await Nexus.db.save('playlists', { ...pl, videoIds: nextIds });
        await Nexus.youtube.renderView(document.getElementById('view-container'));
      };

      container.querySelectorAll('[data-pl-up]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.plUp);
          if (idx <= 0) return;
          const next = [...validIds];
          [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
          reorderAndSave(next);
        });
      });

      container.querySelectorAll('[data-pl-down]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.plDown);
          if (idx >= validIds.length - 1) return;
          const next = [...validIds];
          [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
          reorderAndSave(next);
        });
      });

      container.querySelectorAll('[data-pl-remove]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.plRemove);
          const next = validIds.filter((_, i) => i !== idx);
          reorderAndSave(next);
        });
      });

      // Drag and drop reordering
      let dragIndex = null;
      container.querySelectorAll('.playlist-video-row').forEach((row) => {
        row.addEventListener('dragstart', () => {
          dragIndex = Number(row.dataset.plIdx);
          row.classList.add('dragging');
        });
        row.addEventListener('dragend', () => {
          row.classList.remove('dragging');
          container.querySelectorAll('.playlist-video-row').forEach((r) => r.classList.remove('drag-over'));
        });
        row.addEventListener('dragover', (e) => {
          e.preventDefault();
          row.classList.add('drag-over');
        });
        row.addEventListener('dragleave', () => {
          row.classList.remove('drag-over');
        });
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('drag-over');
          const dropIndex = Number(row.dataset.plIdx);
          if (dragIndex === null || dragIndex === dropIndex) return;
          const next = [...validIds];
          const [moved] = next.splice(dragIndex, 1);
          next.splice(dropIndex, 0, moved);
          reorderAndSave(next);
        });
      });
    }
  };

  Nexus.playlists = playlists;
})(window);
