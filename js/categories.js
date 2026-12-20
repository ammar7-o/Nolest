/**
 * Nexus Categories Module
 * Centralized category CRUD, color/icon assignment, multi-category picker helpers,
 * and cross-collection category filtering view.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  const ICON_CHOICES = [
    'fa-folder',
    'fa-code',
    'fa-graduation-cap',
    'fa-microchip',
    'fa-film',
    'fa-music',
    'fa-chalkboard-user',
    'fa-user',
    'fa-briefcase',
    'fa-book-bookmark',
    'fa-lightbulb',
    'fa-flask',
    'fa-gamepad',
    'fa-palette',
    'fa-globe',
    'fa-star'
  ];

  const COLOR_CHOICES = [
    '#6366f1',
    '#3b82f6',
    '#06b6d4',
    '#10b981',
    '#f59e0b',
    '#ef4444',
    '#ec4899',
    '#8b5cf6',
    '#14b8a6',
    '#64748b'
  ];

  let selectedCategoryId = null;

  const categories = {
    async getAll() {
      const list = await Nexus.db.getAll('categories');
      return list.sort((a, b) => a.name.localeCompare(b.name));
    },

    async getMap() {
      const list = await categories.getAll();
      const map = new Map();
      list.forEach((c) => map.set(c.id, c));
      return map;
    },

    async ensureCategoryByName(name) {
      const clean = String(name || '').trim();
      if (!clean) return null;
      const list = await categories.getAll();
      const existing = list.find((c) => c.name.toLowerCase() === clean.toLowerCase());
      if (existing) return existing;
      const color = COLOR_CHOICES[list.length % COLOR_CHOICES.length];
      return await Nexus.db.save('categories', {
        name: clean,
        color,
        icon: 'fa-folder'
      });
    },

    renderBadges(catIds, catMap) {
      const { escapeHtml } = Nexus.utils;
      if (!Array.isArray(catIds) || !catIds.length) return '';
      return catIds
        .map((id) => {
          const cat = catMap.get(id);
          if (!cat) return '';
          return `<span class="cat-badge" style="background:${cat.color}1e; color:${cat.color}; border:1px solid ${cat.color}44;">
            <i class="fa-solid ${escapeHtml(cat.icon || 'fa-folder')}"></i>
            ${escapeHtml(cat.name)}
          </span>`;
        })
        .join('');
    },

    renderPickerHtml(selectedIds = []) {
      return async () => {
        const list = await categories.getAll();
        const selectedSet = new Set(selectedIds || []);
        const { escapeHtml } = Nexus.utils;
        return `
          <div class="cat-picker" data-cat-picker>
            ${list
              .map(
                (c) => `
              <button
                type="button"
                class="cat-pick-chip ${selectedSet.has(c.id) ? 'selected' : ''}"
                data-cat-id="${escapeHtml(c.id)}"
              >
                <span style="width:8px;height:8px;border-radius:50%;background:${c.color};"></span>
                ${escapeHtml(c.name)}
              </button>
            `
              )
              .join('')}
          </div>
        `;
      };
    },

    bindPicker(rootEl) {
      const picker = rootEl.querySelector('[data-cat-picker]');
      if (!picker) return;
      picker.querySelectorAll('.cat-pick-chip').forEach((btn) => {
        btn.addEventListener('click', () => {
          btn.classList.toggle('selected');
        });
      });
    },

    readPickerValues(rootEl) {
      const picker = rootEl.querySelector('[data-cat-picker]');
      if (!picker) return [];
      return Array.from(picker.querySelectorAll('.cat-pick-chip.selected')).map(
        (btn) => btn.dataset.catId
      );
    },

    openCategoryModal(existing = null, onSaved = null) {
      const { escapeHtml } = Nexus.utils;
      let chosenColor = (existing && existing.color) || COLOR_CHOICES[0];
      let chosenIcon = (existing && existing.icon) || ICON_CHOICES[0];

      Nexus.app.openModal({
        title: existing ? t('cat_modal_edit') : t('cat_modal_new'),
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="cat-name-input">${t('cat_name')}</label>
            <input type="text" id="cat-name-input" class="input" value="${escapeHtml(existing ? existing.name : '')}" placeholder="${t('cat_name_ph')}" />
          </div>
          <div class="form-group">
            <label class="form-label">${t('cat_color')}</label>
            <div class="flex-center flex-wrap" id="cat-color-swatches">
              ${COLOR_CHOICES.map(
                (c) => `
                <button type="button" class="icon-btn ${chosenColor === c ? 'active' : ''}" data-color="${c}" style="width:30px;height:30px;">
                  <span style="width:16px;height:16px;border-radius:50%;background:${c};display:block;"></span>
                </button>
              `
              ).join('')}
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">${t('cat_icon')}</label>
            <div class="flex-center flex-wrap" id="cat-icon-swatches">
              ${ICON_CHOICES.map(
                (ic) => `
                <button type="button" class="icon-btn ${chosenIcon === ic ? 'active' : ''}" data-icon="${ic}" style="width:34px;height:34px;">
                  <i class="fa-solid ${ic}"></i>
                </button>
              `
              ).join('')}
            </div>
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: existing ? t('cat_save_changes') : t('cat_create_btn'),
            className: 'btn btn-primary',
            onClick: async () => {
              const name = document.getElementById('cat-name-input').value.trim();
              if (!name) {
                Nexus.app.toast(t('cat_name_required'), 'warning');
                return;
              }
              const saved = await Nexus.db.save('categories', {
                ...(existing || {}),
                name,
                color: chosenColor,
                icon: chosenIcon
              });
              await Nexus.db.logActivity('categories', existing ? 'updated' : 'created', name, saved.id);
              Nexus.app.closeModal();
              await Nexus.app.refreshBadges();
              Nexus.app.toast(t('cat_saved_toast', { name }), 'success');
              if (onSaved) onSaved(saved);
              else if (Nexus.app.getCurrentView() === 'categories') {
                await categories.renderView(document.getElementById('view-container'));
              }
            }
          }
        ]
      });

      const body = document.getElementById('modal-body');
      body.querySelectorAll('[data-color]').forEach((btn) => {
        btn.addEventListener('click', () => {
          chosenColor = btn.dataset.color;
          body.querySelectorAll('[data-color]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });
      body.querySelectorAll('[data-icon]').forEach((btn) => {
        btn.addEventListener('click', () => {
          chosenIcon = btn.dataset.icon;
          body.querySelectorAll('[data-icon]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });
    },

    async renderView(container, initialCatId = null) {
      if (initialCatId !== null) selectedCategoryId = initialCatId;
      const [catList, notes, bookmarks, videos, playlists, channels] = await Promise.all([
        categories.getAll(),
        Nexus.db.getAll('notes'),
        Nexus.db.getAll('bookmarks'),
        Nexus.db.getAll('videos'),
        Nexus.db.getAll('playlists'),
        Nexus.db.getAll('channels')
      ]);

      const { escapeHtml } = Nexus.utils;

      const countForCat = (catId) => {
        const match = (item) => Array.isArray(item.categories) && item.categories.includes(catId);
        return {
          notes: notes.filter(match).length,
          bookmarks: bookmarks.filter(match).length,
          videos: videos.filter(match).length,
          playlists: playlists.filter(match).length,
          channels: channels.filter(match).length
        };
      };

      let detailHtml = '';
      if (selectedCategoryId) {
        const activeCat = catList.find((c) => c.id === selectedCategoryId);
        if (activeCat) {
          const match = (item) =>
            Array.isArray(item.categories) && item.categories.includes(activeCat.id);
          const fNotes = notes.filter(match);
          const fBookmarks = bookmarks.filter(match);
          const fVideos = videos.filter(match);
          const fPlaylists = playlists.filter(match);
          const fChannels = channels.filter(match);
          const total = fNotes.length + fBookmarks.length + fVideos.length + fPlaylists.length + fChannels.length;

          detailHtml = `
            <div class="card mt-3">
              <div class="section-header">
                <h3>
                  <span class="cat-badge" style="background:${activeCat.color}22; color:${activeCat.color};">
                    <i class="fa-solid ${escapeHtml(activeCat.icon || 'fa-folder')}"></i>
                    ${escapeHtml(activeCat.name)}
                  </span>
                  <span class="text-muted text-sm">${t('cat_linked_items', { count: total })}</span>
                </h3>
                <button class="btn btn-ghost btn-xs" id="clear-cat-selection">${t('cat_clear_filter')}</button>
              </div>
              ${
                total === 0
                  ? `<p class="text-muted text-sm">${t('cat_none_linked')}</p>`
                  : `
                <div class="list-stack">
                  ${fNotes
                    .map(
                      (n) => `
                    <div class="list-row" data-open-type="note" data-open-id="${escapeHtml(n.id)}">
                      <span class="flex-center"><i class="fa-solid fa-file-lines text-muted"></i> <strong>${escapeHtml(n.title || t('common_untitled_note'))}</strong></span>
                      <span class="badge">${t('note')}</span>
                    </div>
                  `
                    )
                    .join('')}
                  ${fBookmarks
                    .map(
                      (b) => `
                    <div class="list-row" data-open-type="bookmark" data-open-id="${escapeHtml(b.id)}">
                      <span class="flex-center"><i class="fa-solid fa-bookmark text-muted"></i> <strong>${escapeHtml(b.title || b.url)}</strong></span>
                      <span class="badge">${t('bookmark')}</span>
                    </div>
                  `
                    )
                    .join('')}
                  ${fVideos
                    .map(
                      (v) => `
                    <div class="list-row" data-open-type="video" data-open-id="${escapeHtml(v.id)}">
                      <span class="flex-center"><i class="fa-brands fa-youtube text-muted"></i> <strong>${escapeHtml(v.title || t('video'))}</strong></span>
                      <span class="badge">${t('video')}</span>
                    </div>
                  `
                    )
                    .join('')}
                  ${fPlaylists
                    .map(
                      (p) => `
                    <div class="list-row" data-open-type="playlist" data-open-id="${escapeHtml(p.id)}">
                      <span class="flex-center"><i class="fa-solid fa-list text-muted"></i> <strong>${escapeHtml(p.title)}</strong></span>
                      <span class="badge">${t('playlist')}</span>
                    </div>
                  `
                    )
                    .join('')}
                  ${fChannels
                    .map(
                      (ch) => `
                    <div class="list-row" data-open-type="channel" data-open-id="${escapeHtml(ch.id)}">
                      <span class="flex-center"><i class="fa-solid fa-tv text-muted"></i> <strong>${escapeHtml(ch.name)}</strong> ${ch.handle ? `<span class="text-xs text-muted">${escapeHtml(ch.handle)}</span>` : ''}</span>
                      <span class="badge">${t('channel')}</span>
                    </div>
                  `
                    )
                    .join('')}
                </div>
              `
              }
            </div>
          `;
        } else {
          selectedCategoryId = null;
        }
      }

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-layer-group text-muted" style="margin-inline-end:8px;"></i>${t('categories')}</h1>
            <p>${t('cat_subtitle')}</p>
          </div>
          <button class="btn btn-primary btn-sm" id="new-category-btn">
            <i class="fa-solid fa-plus"></i> ${t('cat_new')}
          </button>
        </div>

        <div class="cards-grid">
          ${catList
            .map((cat) => {
              const counts = countForCat(cat.id);
              const total = counts.notes + counts.bookmarks + counts.videos + counts.playlists + counts.channels;
              const isSel = selectedCategoryId === cat.id;
              return `
                <div class="card card-interactive" style="${isSel ? `border-color:${cat.color}; box-shadow:0 0 0 2px ${cat.color}25;` : ''}">
                  <div class="flex-between mb-2">
                    <div class="flex-center" style="cursor:pointer;" data-select-cat="${escapeHtml(cat.id)}">
                      <div style="width:36px;height:36px;border-radius:9px;background:${cat.color}20;color:${cat.color};display:grid;place-items:center;">
                        <i class="fa-solid ${escapeHtml(cat.icon || 'fa-folder')}"></i>
                      </div>
                      <div>
                        <div style="font-weight:600; font-size:14.5px;">${escapeHtml(cat.name)}</div>
                        <div class="text-xs text-muted">${t('cat_items_count', { count: total })}</div>
                      </div>
                    </div>
                    <div class="flex-center">
                      <button class="icon-btn btn-xs" data-edit-cat="${escapeHtml(cat.id)}" title="${t('cat_edit_title')}" style="width:28px;height:28px;">
                        <i class="fa-solid fa-pen"></i>
                      </button>
                      <button class="icon-btn btn-xs" data-delete-cat="${escapeHtml(cat.id)}" title="${t('cat_delete_title')}" style="width:28px;height:28px;">
                        <i class="fa-solid fa-trash"></i>
                      </button>
                    </div>
                  </div>
                  <div class="flex-center flex-wrap text-xs text-muted" style="cursor:pointer;" data-select-cat="${escapeHtml(cat.id)}">
                    <span class="badge">${t('cat_notes_badge', { count: counts.notes })}</span>
                    <span class="badge">${t('cat_bookmarks_badge', { count: counts.bookmarks })}</span>
                    <span class="badge">${t('cat_videos_badge', { count: counts.videos })}</span>
                    <span class="badge">${t('cat_playlists_badge', { count: counts.playlists })}</span>
                    <span class="badge">${t('cat_channels_badge', { count: counts.channels })}</span>
                  </div>
                </div>
              `;
            })
            .join('')}
        </div>

        ${detailHtml}
      `;

      document.getElementById('new-category-btn').addEventListener('click', () => {
        categories.openCategoryModal();
      });

      container.querySelectorAll('[data-select-cat]').forEach((el) => {
        el.addEventListener('click', () => {
          selectedCategoryId =
            selectedCategoryId === el.dataset.selectCat ? null : el.dataset.selectCat;
          categories.renderView(container);
        });
      });

      container.querySelectorAll('[data-edit-cat]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cat = catList.find((c) => c.id === btn.dataset.editCat);
          if (cat) categories.openCategoryModal(cat);
        });
      });

      container.querySelectorAll('[data-delete-cat]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cat = catList.find((c) => c.id === btn.dataset.deleteCat);
          if (!cat) return;
          Nexus.app.confirm(
            t('cat_delete_confirm', { name: cat.name }),
            async () => {
              await Nexus.db.remove('categories', cat.id);
              if (selectedCategoryId === cat.id) selectedCategoryId = null;
              await Nexus.app.refreshBadges();
              Nexus.app.toast(t('cat_deleted_toast', { name: cat.name }), 'info');
              await categories.renderView(container);
            }
          );
        });
      });

      const clearBtn = document.getElementById('clear-cat-selection');
      if (clearBtn) {
        clearBtn.addEventListener('click', () => {
          selectedCategoryId = null;
          categories.renderView(container);
        });
      }

      container.querySelectorAll('[data-open-type]').forEach((row) => {
        row.addEventListener('click', () => {
          Nexus.app.openItem(row.dataset.openType, row.dataset.openId);
        });
      });
    }
  };

  Nexus.categories = categories;
})(window);
