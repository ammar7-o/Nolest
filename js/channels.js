/**
 * Nexus YouTube Channels Module
 * Save, categorize, search, and organize favorite YouTube channels offline-first
 * with URL/@handle parsing, duplicate detection, category grouping, and quick capture.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  let viewMode = 'categories'; // 'categories' | 'grid'
  let channelFilter = 'all'; // 'all' | 'pinned' | 'favorites'
  let filterCategory = 'all'; // 'all' | 'uncategorized' | categoryId
  let sortBy = 'createdAt'; // 'createdAt' | 'name' | 'category'
  let searchQuery = '';
  let selectMode = false;
  const selectedIds = new Set();

  const AVATAR_COLORS = [
    '#6366f1',
    '#3b82f6',
    '#06b6d4',
    '#10b981',
    '#f59e0b',
    '#ef4444',
    '#ec4899',
    '#8b5cf6',
    '#14b8a6'
  ];

  const CHANNEL_SUBPATHS = new Set([
    'featured',
    'videos',
    'shorts',
    'streams',
    'live',
    'playlists',
    'community',
    'posts',
    'channels',
    'about',
    'search',
    'store',
    'podcasts',
    'releases'
  ]);

  function colorForName(name) {
    const str = String(name || 'CH');
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = (hash * 31 + str.charCodeAt(i)) | 0;
    }
    return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  }

  function initialsForName(name) {
    const parts = String(name || '')
      .replace(/^@+/, '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (!parts.length) return 'YT';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  function autoAvatarUrl(ch) {
    // Best-effort public avatar (no API key). Falls back to initials via onerror.
    const handle = String((ch && (ch.handle || '')) || '').trim();
    if (handle.startsWith('@')) {
      return `https://unavatar.io/youtube/${encodeURIComponent(handle.toLowerCase())}`;
    }
    return '';
  }

  /**
   * Parse a YouTube channel URL or @handle into a canonical channel object.
   * Returns null if input is clearly not a YouTube channel URL or @handle.
   */
  function parseChannelUrl(input) {
    const raw = String(input || '').trim();
    if (!raw) return null;

    // Bare @handle input (e.g. "@Fireship")
    if (/^@[a-zA-Z0-9._-]{2,100}$/.test(raw)) {
      const cleanHandle = raw;
      return {
        url: `https://www.youtube.com/${cleanHandle}`,
        handle: cleanHandle,
        channelKey: `handle:${cleanHandle.toLowerCase()}`,
        suggestedName: cleanHandle.slice(1).replace(/[._-]+/g, ' ')
      };
    }

    try {
      const normalized = /^[a-zA-Z]+:\/\//.test(raw) ? raw : `https://${raw}`;
      const u = new URL(normalized);
      const host = u.hostname.replace(/^www\./, '').toLowerCase();
      if (!host.endsWith('youtube.com') && host !== 'youtube.com') {
        return null;
      }

      const parts = u.pathname.split('/').filter(Boolean);
      if (!parts.length) return null;

      // Reject single-video / playlist / watch endpoints
      const first = parts[0];
      const firstLower = first.toLowerCase();
      if (['watch', 'shorts', 'embed', 'live', 'playlist', 'results', 'feed'].includes(firstLower)) {
        return null;
      }

      // /@handle(/videos|...)
      if (first.startsWith('@') && first.length > 1) {
        const handle = first;
        return {
          url: `https://www.youtube.com/${handle}`,
          handle,
          channelKey: `handle:${handle.toLowerCase()}`,
          suggestedName: handle.slice(1).replace(/[._-]+/g, ' ')
        };
      }

      // /channel/UC...
      if (firstLower === 'channel' && parts[1]) {
        const chId = parts[1];
        return {
          url: `https://www.youtube.com/channel/${encodeURIComponent(chId)}`,
          handle: chId,
          channelKey: `id:${chId.toLowerCase()}`,
          suggestedName: ''
        };
      }

      // /c/CustomName or /user/Username
      if ((firstLower === 'c' || firstLower === 'user') && parts[1]) {
        const slug = parts[1];
        return {
          url: `https://www.youtube.com/${firstLower}/${encodeURIComponent(slug)}`,
          handle: `${firstLower}/${slug}`,
          channelKey: `${firstLower}:${slug.toLowerCase()}`,
          suggestedName: decodeURIComponent(slug).replace(/[._-]+/g, ' ')
        };
      }

      // Legacy custom URL directly under root: youtube.com/Fireship(/videos)
      if (!CHANNEL_SUBPATHS.has(firstLower)) {
        return {
          url: `https://www.youtube.com/${encodeURIComponent(first)}`,
          handle: first,
          channelKey: `custom:${firstLower}`,
          suggestedName: decodeURIComponent(first).replace(/[._-]+/g, ' ')
        };
      }
    } catch {
      return null;
    }
    return null;
  }

  function formatCategorySortKey(ch, catMap) {
    if (!Array.isArray(ch.categories) || !ch.categories.length) return 'zzz';
    const cat = catMap.get(ch.categories[0]);
    return cat ? cat.name.toLowerCase() : 'zzz';
  }

  const channels = {
    parseChannelUrl,
    AVATAR_COLORS,

    async getAll() {
      return await Nexus.db.getAll('channels');
    },

    async findDuplicate(parsed, excludeId = null) {
      if (!parsed) return null;
      const all = await channels.getAll();
      return (
        all.find(
          (ch) =>
            ch.id !== excludeId &&
            ((parsed.channelKey && ch.channelKey === parsed.channelKey) ||
              Nexus.utils.canonicalUrlKey(ch.url) === Nexus.utils.canonicalUrlKey(parsed.url))
        ) || null
      );
    },

    async openChannelModal(existing = null, prefill = {}) {
      const { escapeHtml } = Nexus.utils;
      const initialCats = (existing && existing.categories) || prefill.categories || [];
      const pickerHtml = await Nexus.categories.renderPickerHtml(initialCats)();
      const initialUrl = (existing && existing.url) || prefill.url || '';
      const initialParsed = parseChannelUrl(initialUrl);

      Nexus.app.openModal({
        title: existing ? t('ch_modal_edit') : t('ch_modal_add'),
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="ch-url-input">${t('ch_url_label')}</label>
            <input type="text" id="ch-url-input" class="input" value="${escapeHtml(initialUrl)}" placeholder="${t('ch_url_ph')}" />
            <div id="ch-url-status" class="text-xs text-muted mt-1">
              ${
                initialParsed
                  ? t('ch_handle_detected', { handle: `<code>${escapeHtml(initialParsed.handle)}</code>` })
                  : t('ch_url_hint')
              }
            </div>
            <div id="ch-dup-warning" class="text-xs" style="color:var(--warning); display:none; margin-top:4px;"></div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="ch-name-input">${t('ch_name_label')}</label>
              <input type="text" id="ch-name-input" class="input" value="${escapeHtml((existing && existing.name) || prefill.name || '')}" placeholder="${t('ch_name_ph')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="ch-handle-input">${t('ch_handle_label')}</label>
              <input type="text" id="ch-handle-input" class="input" value="${escapeHtml((existing && existing.handle) || (initialParsed && initialParsed.handle) || '')}" placeholder="${t('ch_handle_ph')}" />
            </div>
          </div>

          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="ch-avatar-input">${t('ch_avatar_label')}</label>
              <input type="url" id="ch-avatar-input" class="input" value="${escapeHtml((existing && existing.avatarUrl) || '')}" placeholder="${t('ch_avatar_ph')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="ch-tags-input">${t('ch_tags_label')}</label>
              <input type="text" id="ch-tags-input" class="input" value="${escapeHtml(existing ? (existing.tags || []).join(', ') : '')}" placeholder="${t('ch_tags_ph')}" />
            </div>
          </div>

          <div class="form-group">
            <label class="form-label" for="ch-desc-input">${t('ch_desc_label')}</label>
            <textarea id="ch-desc-input" class="textarea" style="min-height:60px;" placeholder="${t('ch_desc_ph')}">${escapeHtml((existing && existing.description) || '')}</textarea>
          </div>

          <div class="form-group">
            <label class="form-label" for="ch-notes-input">${t('ch_notes_label')}</label>
            <textarea id="ch-notes-input" class="textarea" style="min-height:65px;" placeholder="${t('ch_notes_ph')}">${escapeHtml((existing && existing.notes) || '')}</textarea>
          </div>

          <div class="form-group">
            <label class="form-label">${t('categories')}</label>
            ${pickerHtml}
            <div class="flex-center mt-1" style="gap:6px;">
              <input type="text" id="ch-quick-cat-input" class="input" style="height:30px; font-size:12px;" placeholder="${t('ch_quick_cat_ph')}" />
              <button type="button" id="ch-quick-cat-add" class="btn btn-xs"><i class="fa-solid fa-plus"></i> ${t('ch_quick_cat_add')}</button>
            </div>
          </div>

          <div class="flex-center" style="gap:16px;">
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="ch-fav-check" ${existing && existing.favorite ? 'checked' : ''} /> ${t('ch_fav_check')}</label>
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="ch-pin-check" ${existing && existing.pinned ? 'checked' : ''} /> ${t('ch_pin_check')}</label>
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: existing ? t('ch_save_btn') : t('ch_add_btn'),
            className: 'btn btn-primary',
            onClick: async () => {
              const rawUrl = document.getElementById('ch-url-input').value.trim();
              const parsed = parseChannelUrl(rawUrl);
              if (!parsed) {
                Nexus.app.toast(t('ch_invalid_url_toast'), 'warning');
                return;
              }
              const nameInput = document.getElementById('ch-name-input').value.trim();
              const handleInput = document.getElementById('ch-handle-input').value.trim();
              const finalName = nameInput || parsed.suggestedName || parsed.handle;
              if (!finalName) {
                Nexus.app.toast(t('ch_name_required'), 'warning');
                return;
              }

              const dup = await channels.findDuplicate(parsed, existing ? existing.id : null);

              const doSave = async (targetExisting) => {
                const body = document.getElementById('modal-body');
                const saved = await Nexus.db.save('channels', {
                  ...(targetExisting || {}),
                  name: finalName,
                  title: finalName,
                  handle: handleInput || parsed.handle,
                  url: parsed.url,
                  channelKey: parsed.channelKey,
                  avatarUrl: document.getElementById('ch-avatar-input').value.trim(),
                  description: document.getElementById('ch-desc-input').value.trim(),
                  notes: document.getElementById('ch-notes-input').value.trim(),
                  categories: Nexus.categories.readPickerValues(body),
                  tags: Nexus.utils.parseTagsInput(document.getElementById('ch-tags-input').value),
                  favorite: document.getElementById('ch-fav-check').checked,
                  pinned: document.getElementById('ch-pin-check').checked,
                  trashed: false
                });

                await Nexus.db.logActivity('channels', targetExisting ? 'updated' : 'created', saved.name, saved.id);
                Nexus.app.closeModal();
                await Nexus.app.refreshBadges();
                Nexus.app.toast(targetExisting ? t('ch_updated_toast') : t('ch_added_toast'), 'success');
                const view = Nexus.app.getCurrentView();
                if (view === 'channels') {
                  await channels.renderView(document.getElementById('view-container'));
                } else if (view === 'categories') {
                  await Nexus.categories.renderView(document.getElementById('view-container'));
                } else if (view === 'dashboard') {
                  await Nexus.app.renderDashboard(document.getElementById('view-container'));
                }
              };

              if (dup && !existing) {
                Nexus.app.confirm(
                  t('ch_dup_confirm', { name: dup.name }),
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

      // Quick-create category inline
      const quickCatInput = document.getElementById('ch-quick-cat-input');
      const quickCatBtn = document.getElementById('ch-quick-cat-add');
      const catPicker = body.querySelector('[data-cat-picker]');
      if (quickCatInput && quickCatBtn && catPicker) {
        const createQuickCat = async () => {
          const name = quickCatInput.value.trim();
          if (!name) return;
          const cat = await Nexus.categories.ensureCategoryByName(name);
          if (!cat) return;
          let existingChip = Array.from(catPicker.querySelectorAll('[data-cat-id]')).find(
            (el) => el.dataset.catId === cat.id
          );
          if (!existingChip) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'cat-pick-chip selected';
            chip.dataset.catId = cat.id;
            chip.innerHTML = `<span style="width:8px;height:8px;border-radius:50%;background:${cat.color};"></span> ${escapeHtml(cat.name)}`;
            chip.addEventListener('click', () => chip.classList.toggle('selected'));
            catPicker.appendChild(chip);
          } else {
            existingChip.classList.add('selected');
          }
          quickCatInput.value = '';
          quickCatInput.focus();
          await Nexus.app.refreshBadges();
        };
        quickCatBtn.addEventListener('click', createQuickCat);
        quickCatInput.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            createQuickCat();
          }
        });
      }

      // Live channel URL / @handle detection
      const urlInput = document.getElementById('ch-url-input');
      const statusEl = document.getElementById('ch-url-status');
      const dupWarn = document.getElementById('ch-dup-warning');
      const nameInput = document.getElementById('ch-name-input');
      const handleInput = document.getElementById('ch-handle-input');

      urlInput.addEventListener('input', async () => {
        const parsed = parseChannelUrl(urlInput.value);
        if (parsed) {
          statusEl.innerHTML = t('ch_handle_detected', { handle: `<code>${escapeHtml(parsed.handle)}</code>` });
          if (!existing) {
            if (!handleInput.value.trim()) handleInput.value = parsed.handle;
            if (!nameInput.value.trim() && parsed.suggestedName) nameInput.value = parsed.suggestedName;
            const dup = await channels.findDuplicate(parsed);
            if (dup) {
              dupWarn.style.display = 'block';
              dupWarn.textContent = t('ch_dup_detected', { name: dup.name });
            } else {
              dupWarn.style.display = 'none';
            }
          }
        } else {
          statusEl.textContent = urlInput.value.trim() ? t('ch_url_invalid_hint') : t('ch_url_hint');
          dupWarn.style.display = 'none';
        }
      });
    },

    async openChannelDetailModal(id) {
      const ch = await Nexus.db.getById('channels', id);
      if (!ch || ch.trashed) {
        Nexus.app.toast(t('ch_not_found'), 'error');
        return;
      }
      const catMap = await Nexus.categories.getMap();
      const { escapeHtml, formatDateTime } = Nexus.utils;
      const avatarColor =
        (Array.isArray(ch.categories) && ch.categories[0] && catMap.get(ch.categories[0])?.color) ||
        colorForName(ch.name);

      Nexus.app.openModal({
        title: ch.name,
        bodyHtml: `
          <div class="flex-center mb-3" style="gap:14px;">
            ${channels._renderAvatarHtml(ch, avatarColor, 56)}
            <div style="min-width:0; flex:1;">
              <div style="font-size:17px; font-weight:700;">${escapeHtml(ch.name)}</div>
              ${ch.handle ? `<div class="text-sm text-muted">${escapeHtml(ch.handle)}</div>` : ''}
              <div class="text-xs text-faint truncate" style="margin-top:2px;">${escapeHtml(ch.url)}</div>
            </div>
          </div>

          ${
            (ch.categories && ch.categories.length) || (ch.tags && ch.tags.length)
              ? `<div class="flex-center flex-wrap mb-3" style="gap:6px;">
                  ${Nexus.categories.renderBadges(ch.categories, catMap)}
                  ${(ch.tags || []).map((tg) => `<span class="tag-chip">#${escapeHtml(tg)}</span>`).join('')}
                </div>`
              : ''
          }

          ${ch.description ? `<div class="card mb-2"><div class="form-label">${t('description')}</div><div class="text-sm" style="white-space:pre-wrap;">${escapeHtml(ch.description)}</div></div>` : ''}
          ${ch.notes ? `<div class="card mb-2"><div class="form-label">${t('ch_notes_label')}</div><div class="text-sm" style="white-space:pre-wrap;">${escapeHtml(ch.notes)}</div></div>` : ''}

          <div class="text-xs text-muted">${t('common_added_at', { time: escapeHtml(formatDateTime(ch.createdAt)) })}</div>
        `,
        footerButtons: [
          {
            label: t('edit'),
            className: 'btn',
            onClick: () => channels.openChannelModal(ch)
          },
          {
            label: t('ch_copy_link'),
            className: 'btn',
            onClick: async () => {
              if (await Nexus.utils.copyText(ch.url)) {
                Nexus.app.toast(t('ch_copied_toast'), 'success');
              }
            }
          },
          {
            label: t('ch_open_youtube'),
            className: 'btn btn-primary',
            onClick: () => {
              window.open(ch.url, '_blank', 'noopener,noreferrer');
            }
          }
        ]
      });
    },

    _renderAvatarHtml(ch, fallbackColor, size = 44) {
      const { escapeHtml } = Nexus.utils;
      const initials = initialsForName(ch.name);
      const avatarSrc = (ch.avatarUrl && String(ch.avatarUrl).trim()) || autoAvatarUrl(ch);
      if (avatarSrc) {
        return `
          <div class="channel-avatar" style="width:${size}px;height:${size}px;background:${fallbackColor}22;color:${fallbackColor};">
            <img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(ch.name)}" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'; this.nextElementSibling.style.display='grid';" />
            <span class="channel-avatar-fallback" style="display:none;">${escapeHtml(initials)}</span>
            <span class="channel-yt-dot" aria-hidden="true"><i class="fa-brands fa-youtube"></i></span>
          </div>
        `;
      }
      return `
        <div class="channel-avatar" style="width:${size}px;height:${size}px;background:${fallbackColor}22;color:${fallbackColor};">
          <span class="channel-avatar-fallback">${escapeHtml(initials)}</span>
          <span class="channel-yt-dot" aria-hidden="true"><i class="fa-brands fa-youtube"></i></span>
        </div>
      `;
    },

    _renderChannelCardHtml(ch, catMap, videoCountByChannel) {
      const { escapeHtml } = Nexus.utils;
      const firstCat = Array.isArray(ch.categories) && ch.categories[0] ? catMap.get(ch.categories[0]) : null;
      const avatarColor = (firstCat && firstCat.color) || colorForName(ch.name);
      const savedVidsCount = videoCountByChannel.get((ch.name || '').trim().toLowerCase()) || 0;

      return `
        <div class="card card-interactive bookmark-card channel-card ${selectMode && selectedIds.has(ch.id) ? 'is-selected' : ''}" data-ch-card="${escapeHtml(ch.id)}">
          ${
            selectMode
              ? `<label class="select-check-badge" data-ch-check-wrap="${escapeHtml(ch.id)}"><input type="checkbox" data-ch-check="${escapeHtml(ch.id)}" ${selectedIds.has(ch.id) ? 'checked' : ''} /></label>`
              : ''
          }
          <div class="flex-between" style="align-items:flex-start; gap:10px;">
            <div class="flex-center" style="min-width:0; flex:1; gap:12px; cursor:pointer;" data-ch-detail="${escapeHtml(ch.id)}">
              ${channels._renderAvatarHtml(ch, avatarColor, 46)}
              <div style="min-width:0; flex:1;">
                <div class="bookmark-title truncate" title="${escapeHtml(ch.name)}">${escapeHtml(ch.name)}</div>
                <div class="text-xs text-muted truncate">${escapeHtml(ch.handle || Nexus.utils.extractDomain(ch.url) || 'youtube.com')}</div>
              </div>
            </div>
            <div class="flex-center" style="gap:4px; flex-shrink:0;">
              <button class="icon-btn btn-xs ${ch.pinned ? 'active' : ''}" data-ch-pin="${escapeHtml(ch.id)}" title="${t('ch_pin_title')}" style="width:26px;height:26px;"><i class="fa-solid fa-thumbtack"></i></button>
              <button class="icon-btn btn-xs ${ch.favorite ? 'active' : ''}" data-ch-fav="${escapeHtml(ch.id)}" title="${t('ch_fav_title')}" style="width:26px;height:26px;"><i class="fa-${ch.favorite ? 'solid' : 'regular'} fa-star"></i></button>
            </div>
          </div>

          ${ch.description ? `<div class="bookmark-desc">${escapeHtml(ch.description)}</div>` : ''}
          ${ch.notes && !ch.description ? `<div class="bookmark-desc"><i class="fa-regular fa-note-sticky text-muted"></i> ${escapeHtml(ch.notes)}</div>` : ''}

          <div class="flex-center flex-wrap" style="gap:5px;">
            ${Nexus.categories.renderBadges(ch.categories, catMap)}
            ${savedVidsCount > 0 ? `<span class="badge" title="${t('ch_saved_videos_tip')}"><i class="fa-solid fa-video"></i> ${savedVidsCount}</span>` : ''}
            ${(ch.tags || []).slice(0, 3).map((tg) => `<span class="tag-chip">#${escapeHtml(tg)}</span>`).join('')}
          </div>

          <div class="card-footer-actions">
            <a class="btn btn-primary btn-xs" href="${escapeHtml(ch.url)}" target="_blank" rel="noopener noreferrer" data-ch-open-ext="${escapeHtml(ch.id)}">
              <i class="fa-brands fa-youtube"></i> ${t('ch_open_channel')}
            </a>
            <div class="flex-center" style="gap:4px;">
              <button class="icon-btn btn-xs" data-ch-copy="${escapeHtml(ch.id)}" title="${t('ch_copy_link')}" style="width:28px;height:28px;"><i class="fa-regular fa-copy"></i></button>
              <button class="icon-btn btn-xs" data-ch-edit="${escapeHtml(ch.id)}" title="${t('edit')}" style="width:28px;height:28px;"><i class="fa-solid fa-pen"></i></button>
              <button class="icon-btn btn-xs" data-ch-del="${escapeHtml(ch.id)}" title="${t('delete')}" style="width:28px;height:28px; color:var(--danger);"><i class="fa-solid fa-trash-can"></i></button>
            </div>
          </div>
        </div>
      `;
    },

    async renderView(container, opts = {}) {
      if (opts && opts.categoryId) {
        filterCategory = opts.categoryId;
      }

      const [allChannels, catList, catMap, allVideos] = await Promise.all([
        channels.getAll(),
        Nexus.categories.getAll(),
        Nexus.categories.getMap(),
        Nexus.db.getAll('videos')
      ]);

      if (filterCategory !== 'all' && filterCategory !== 'uncategorized' && !catMap.has(filterCategory)) {
        filterCategory = 'all';
      }

      const videoCountByChannel = new Map();
      for (const v of allVideos) {
        const key = String(v.channelName || '').trim().toLowerCase();
        if (key) videoCountByChannel.set(key, (videoCountByChannel.get(key) || 0) + 1);
      }

      // Compute per-category counts from active channels (respecting quick filter + search)
      const matchesBase = (ch) => {
        if (channelFilter === 'pinned' && !ch.pinned) return false;
        if (channelFilter === 'favorites' && !ch.favorite) return false;
        if (searchQuery.trim()) {
          const q = searchQuery.trim().toLowerCase();
          const hay = `${ch.name || ''} ${ch.handle || ''} ${ch.url || ''} ${ch.description || ''} ${ch.notes || ''} ${(ch.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      };

      const baseMatching = allChannels.filter(matchesBase);
      const uncategorizedChannels = baseMatching.filter(
        (ch) => !Array.isArray(ch.categories) || ch.categories.every((cid) => !catMap.has(cid))
      );

      const categoryStats = catList
        .map((cat) => ({
          cat,
          count: baseMatching.filter((ch) => Array.isArray(ch.categories) && ch.categories.includes(cat.id)).length
        }))
        .filter((entry) => entry.count > 0 || filterCategory === entry.cat.id);

      const filtered = baseMatching.filter((ch) => {
        if (filterCategory === 'uncategorized') {
          return !Array.isArray(ch.categories) || ch.categories.every((cid) => !catMap.has(cid));
        }
        if (filterCategory !== 'all') {
          return Array.isArray(ch.categories) && ch.categories.includes(filterCategory);
        }
        return true;
      });

      const sortList = (list) =>
        [...list].sort((a, b) => {
          if (!!a.pinned !== !!b.pinned && sortBy !== 'name') return a.pinned ? -1 : 1;
          if (sortBy === 'name') return (a.name || '').localeCompare(b.name || '');
          if (sortBy === 'category') return formatCategorySortKey(a, catMap).localeCompare(formatCategorySortKey(b, catMap));
          return Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0);
        });

      const sortedFiltered = sortList(filtered);
      const { escapeHtml } = Nexus.utils;

      // Build grouped-by-category HTML or flat grid HTML
      let contentHtml = '';
      if (sortedFiltered.length === 0) {
        contentHtml = `
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fa-solid fa-tv"></i></div>
            <h3>${t('ch_empty_title')}</h3>
            <p>${t('ch_empty_desc')}</p>
            <button class="btn btn-primary btn-sm" id="ch-empty-add"><i class="fa-solid fa-plus"></i> ${t('ch_add_btn')}</button>
          </div>
        `;
      } else if (viewMode === 'categories' && filterCategory === 'all') {
        const sections = [];

        for (const cat of catList) {
          const catItems = sortList(
            sortedFiltered.filter((ch) => Array.isArray(ch.categories) && ch.categories.includes(cat.id))
          );
          if (!catItems.length) continue;
          sections.push(`
            <section class="channel-cat-section">
              <div class="channel-cat-header">
                <div class="flex-center" style="gap:10px;">
                  <div class="channel-cat-icon" style="background:${cat.color}20; color:${cat.color};">
                    <i class="fa-solid ${escapeHtml(cat.icon || 'fa-folder')}"></i>
                  </div>
                  <div>
                    <h3 style="margin:0; font-size:15px;">${escapeHtml(cat.name)}</h3>
                  </div>
                  <span class="badge">${catItems.length}</span>
                </div>
                <button type="button" class="btn btn-xs" data-ch-add-cat="${escapeHtml(cat.id)}">
                  <i class="fa-solid fa-plus"></i> ${t('ch_add_here')}
                </button>
              </div>
              <div class="cards-grid ${selectMode ? 'is-select-mode' : ''}">
                ${catItems.map((ch) => channels._renderChannelCardHtml(ch, catMap, videoCountByChannel)).join('')}
              </div>
            </section>
          `);
        }

        const uncatItems = sortList(
          sortedFiltered.filter(
            (ch) => !Array.isArray(ch.categories) || ch.categories.every((cid) => !catMap.has(cid))
          )
        );
        if (uncatItems.length) {
          sections.push(`
            <section class="channel-cat-section">
              <div class="channel-cat-header">
                <div class="flex-center" style="gap:10px;">
                  <div class="channel-cat-icon" style="background:var(--bg-app); color:var(--text-muted);">
                    <i class="fa-solid fa-inbox"></i>
                  </div>
                  <div>
                    <h3 style="margin:0; font-size:15px;">${t('ch_uncategorized')}</h3>
                  </div>
                  <span class="badge">${uncatItems.length}</span>
                </div>
                <button type="button" class="btn btn-xs" data-ch-add-cat="">
                  <i class="fa-solid fa-plus"></i> ${t('ch_add_here')}
                </button>
              </div>
              <div class="cards-grid ${selectMode ? 'is-select-mode' : ''}">
                ${uncatItems.map((ch) => channels._renderChannelCardHtml(ch, catMap, videoCountByChannel)).join('')}
              </div>
            </section>
          `);
        }

        contentHtml = `<div class="channel-cat-sections">${sections.join('')}</div>`;
      } else {
        contentHtml = `
          <div class="cards-grid ${selectMode ? 'is-select-mode' : ''}">
            ${sortedFiltered.map((ch) => channels._renderChannelCardHtml(ch, catMap, videoCountByChannel)).join('')}
          </div>
        `;
      }

      const activeCategoryCount = catList.filter((cat) =>
        allChannels.some((ch) => Array.isArray(ch.categories) && ch.categories.includes(cat.id))
      ).length;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-tv text-muted" style="margin-inline-end:8px; color:#ef4444;"></i>${t('ch_title')}</h1>
            <p>${t('ch_subtitle', { channels: allChannels.length, categories: activeCategoryCount })}</p>
          </div>
          <div class="toolbar-group">
            <div class="pill-tabs" title="${t('ch_layout_title')}">
              <button type="button" class="pill-tab ${viewMode === 'categories' ? 'active' : ''}" data-ch-view="categories">
                <i class="fa-solid fa-layer-group"></i> ${t('ch_view_by_cat')}
              </button>
              <button type="button" class="pill-tab ${viewMode === 'grid' ? 'active' : ''}" data-ch-view="grid">
                <i class="fa-solid fa-grip"></i> ${t('ch_view_grid')}
              </button>
            </div>
            <button type="button" class="btn btn-sm" id="ch-new-cat-btn"><i class="fa-solid fa-folder-plus"></i> ${t('cat_new')}</button>
            <button type="button" class="btn btn-primary btn-sm" id="ch-add-btn"><i class="fa-solid fa-plus"></i> ${t('ch_add_btn')}</button>
          </div>
        </div>

        <div class="view-toolbar">
          <div class="toolbar-group">
            <div class="pill-tabs">
              <button type="button" class="pill-tab ${channelFilter === 'all' ? 'active' : ''}" data-chf="all">${t('all')}</button>
              <button type="button" class="pill-tab ${channelFilter === 'pinned' ? 'active' : ''}" data-chf="pinned">${t('pinned')}</button>
              <button type="button" class="pill-tab ${channelFilter === 'favorites' ? 'active' : ''}" data-chf="favorites">${t('favorites')}</button>
            </div>
            <select id="ch-cat-filter" class="select" style="width:auto; padding:5px 10px;">
              <option value="all">${t('all_categories')}</option>
              ${catList.map((c) => `<option value="${escapeHtml(c.id)}" ${filterCategory === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
              <option value="uncategorized" ${filterCategory === 'uncategorized' ? 'selected' : ''}>${t('ch_uncategorized')}</option>
            </select>
          </div>

          <div class="toolbar-group">
            <div class="search-input-wrap" style="height:32px; width:220px;">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" id="ch-search-input" placeholder="${t('ch_search')}" value="${escapeHtml(searchQuery)}" />
            </div>
            <select id="ch-sort-select" class="select" style="width:auto; padding:5px 10px;">
              <option value="createdAt" ${sortBy === 'createdAt' ? 'selected' : ''}>${t('ch_sort_recent')}</option>
              <option value="name" ${sortBy === 'name' ? 'selected' : ''}>${t('ch_sort_name')}</option>
              <option value="category" ${sortBy === 'category' ? 'selected' : ''}>${t('ch_sort_category')}</option>
            </select>
            <button type="button" id="ch-select-toggle" class="btn btn-xs ${selectMode ? 'btn-primary' : ''}">
              <i class="fa-regular fa-square-check"></i> ${t('bulk_select')}
            </button>
          </div>
        </div>

        ${
          allChannels.length > 0
            ? `
          <div class="channel-cat-chips mb-3">
            <button type="button" class="cat-pick-chip ${filterCategory === 'all' ? 'selected' : ''}" data-ch-chip="all">
              <i class="fa-solid fa-border-all" style="font-size:11px;"></i>
              ${t('all_categories')}
              <span class="ch-chip-count">${baseMatching.length}</span>
            </button>
            ${categoryStats
              .map(
                ({ cat, count }) => `
              <button type="button" class="cat-pick-chip ${filterCategory === cat.id ? 'selected' : ''}" data-ch-chip="${escapeHtml(cat.id)}">
                <span style="width:8px;height:8px;border-radius:50%;background:${cat.color};"></span>
                ${escapeHtml(cat.name)}
                <span class="ch-chip-count">${count}</span>
              </button>
            `
              )
              .join('')}
            ${
              uncategorizedChannels.length > 0 || filterCategory === 'uncategorized'
                ? `
              <button type="button" class="cat-pick-chip ${filterCategory === 'uncategorized' ? 'selected' : ''}" data-ch-chip="uncategorized">
                <i class="fa-solid fa-inbox" style="font-size:11px; opacity:0.75;"></i>
                ${t('ch_uncategorized')}
                <span class="ch-chip-count">${uncategorizedChannels.length}</span>
              </button>
            `
                : ''
            }
          </div>
        `
            : ''
        }

        ${
          selectMode
            ? Nexus.app.renderBulkBarHtml({
                selectedCount: sortedFiltered.filter((ch) => selectedIds.has(ch.id)).length,
                totalCount: sortedFiltered.length,
                prefix: 'ch'
              })
            : ''
        }

        ${contentHtml}
      `;

      // Bind header & toolbar
      document.getElementById('ch-add-btn').addEventListener('click', () => {
        const prefillCats =
          filterCategory !== 'all' && filterCategory !== 'uncategorized' ? [filterCategory] : [];
        channels.openChannelModal(null, { categories: prefillCats });
      });

      document.getElementById('ch-new-cat-btn').addEventListener('click', () => {
        Nexus.categories.openCategoryModal(null, async (savedCat) => {
          if (savedCat && savedCat.id) filterCategory = savedCat.id;
          await channels.renderView(container);
        });
      });

      const emptyAdd = document.getElementById('ch-empty-add');
      if (emptyAdd) {
        emptyAdd.addEventListener('click', () => {
          const prefillCats =
            filterCategory !== 'all' && filterCategory !== 'uncategorized' ? [filterCategory] : [];
          channels.openChannelModal(null, { categories: prefillCats });
        });
      }

      container.querySelectorAll('[data-ch-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
          viewMode = btn.dataset.chView;
          channels.renderView(container);
        });
      });

      container.querySelectorAll('[data-chf]').forEach((btn) => {
        btn.addEventListener('click', () => {
          channelFilter = btn.dataset.chf;
          channels.renderView(container);
        });
      });

      container.querySelectorAll('[data-ch-chip]').forEach((chip) => {
        chip.addEventListener('click', () => {
          filterCategory = chip.dataset.chChip;
          channels.renderView(container);
        });
      });

      container.querySelectorAll('[data-ch-add-cat]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cid = btn.dataset.chAddCat;
          channels.openChannelModal(null, { categories: cid ? [cid] : [] });
        });
      });

      document.getElementById('ch-cat-filter').addEventListener('change', (e) => {
        filterCategory = e.target.value;
        channels.renderView(container);
      });

      document.getElementById('ch-sort-select').addEventListener('change', (e) => {
        sortBy = e.target.value;
        channels.renderView(container);
      });

      document.getElementById('ch-search-input').addEventListener(
        'input',
        Nexus.utils.debounce(async (e) => {
          searchQuery = e.target.value;
          await channels.renderView(container);
          const restored = document.getElementById('ch-search-input');
          if (restored) {
            restored.focus();
            restored.setSelectionRange(searchQuery.length, searchQuery.length);
          }
        }, 180)
      );

      // Multi-select & bulk trash
      const selectToggleBtn = document.getElementById('ch-select-toggle');
      if (selectToggleBtn) {
        selectToggleBtn.addEventListener('click', () => {
          selectMode = !selectMode;
          if (!selectMode) selectedIds.clear();
          channels.renderView(container);
        });
      }

      if (selectMode) {
        Nexus.app.bindBulkBar({
          prefix: 'ch',
          visibleIds: sortedFiltered.map((c) => c.id),
          selectedSet: selectedIds,
          onChange: (keepMode) => {
            if (keepMode === false) selectMode = false;
            channels.renderView(container);
          },
          onDelete: async (ids) => {
            selectedIds.clear();
            selectMode = false;
            await Nexus.app.bulkTrash('channels', ids, () => {
              if (Nexus.app.getCurrentView() === 'channels') channels.renderView(container);
            });
          }
        });

        container.querySelectorAll('[data-ch-check-wrap]').forEach((wrap) => {
          wrap.addEventListener('click', (e) => e.stopPropagation());
        });

        container.querySelectorAll('[data-ch-check]').forEach((cb) => {
          cb.addEventListener('change', (e) => {
            e.stopPropagation();
            const id = cb.dataset.chCheck;
            if (cb.checked) selectedIds.add(id);
            else selectedIds.delete(id);
            channels.renderView(container);
          });
        });

        container.querySelectorAll('[data-ch-card]').forEach((card) => {
          card.addEventListener('click', (e) => {
            if (e.target.closest('input[type="checkbox"], .select-check-badge')) return;
            const id = card.dataset.chCard;
            if (selectedIds.has(id)) selectedIds.delete(id);
            else selectedIds.add(id);
            channels.renderView(container);
          });
        });
        return;
      }

      // Card actions
      container.querySelectorAll('[data-ch-detail]').forEach((el) => {
        el.addEventListener('click', () => channels.openChannelDetailModal(el.dataset.chDetail));
      });

      container.querySelectorAll('[data-ch-pin]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const item = allChannels.find((c) => c.id === btn.dataset.chPin);
          if (!item) return;
          await Nexus.db.save('channels', { ...item, pinned: !item.pinned });
          channels.renderView(container);
        });
      });

      container.querySelectorAll('[data-ch-fav]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const item = allChannels.find((c) => c.id === btn.dataset.chFav);
          if (!item) return;
          await Nexus.db.save('channels', { ...item, favorite: !item.favorite });
          await Nexus.app.refreshBadges();
          channels.renderView(container);
        });
      });

      container.querySelectorAll('[data-ch-copy]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const item = allChannels.find((c) => c.id === btn.dataset.chCopy);
          if (item && (await Nexus.utils.copyText(item.url))) {
            Nexus.app.toast(t('ch_copied_toast'), 'success');
          }
        });
      });

      container.querySelectorAll('[data-ch-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = allChannels.find((c) => c.id === btn.dataset.chEdit);
          if (item) channels.openChannelModal(item);
        });
      });

      container.querySelectorAll('[data-ch-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const id = btn.dataset.chDel;
          await Nexus.db.trash('channels', id);
          await Nexus.app.refreshBadges();
          Nexus.app.toastWithUndo(t('ch_moved_trash_toast'), async () => {
            await Nexus.db.restore('channels', id);
            await Nexus.app.refreshBadges();
            if (Nexus.app.getCurrentView() === 'channels') channels.renderView(container);
          });
          channels.renderView(container);
        });
      });
    }
  };

  Nexus.channels = channels;
})(window);
