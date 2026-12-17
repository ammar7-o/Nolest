/**
 * Nexus Bookmarks Manager
 * CRUD, domain & favicon detection, custom thumbnails, grid/list layouts,
 * duplicate URL detection, recently visited tracking, and Netscape HTML
 * import/export compatible with Chrome, Firefox, Edge, Brave, and Opera.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  let filterMode = 'all'; // 'all' | 'favorites' | 'pinned' | 'recent_visited'
  let filterCategory = 'all';
  let sortBy = 'createdAt'; // 'createdAt' | 'title' | 'category' | 'lastVisitedAt'
  let searchQuery = '';
  let currentFolderId = null;
  let selectMode = false;
  const selectedIds = new Set();

  function buildFaviconUrl(rawUrl) {
    const domain = Nexus.utils.extractDomain(rawUrl);
    if (!domain) return '';
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=64`;
  }

  function renderFaviconImg(bookmark) {
    const { escapeHtml } = Nexus.utils;
    const domain = bookmark.domain || Nexus.utils.extractDomain(bookmark.url) || '?';
    const initial = domain.charAt(0).toUpperCase();
    const src = bookmark.favicon || buildFaviconUrl(bookmark.url);
    if (!src) {
      return `<div class="favicon-box">${escapeHtml(initial)}</div>`;
    }
    return `
      <div class="favicon-box" data-fallback="${escapeHtml(initial)}">
        <img src="${escapeHtml(src)}" alt="" loading="lazy" onerror="this.parentElement.textContent=this.parentElement.dataset.fallback;" />
      </div>
    `;
  }

  function folderMapOf(folderList) {
    return new Map((folderList || []).map((f) => [f.id, f]));
  }

  function folderPathIds(folderId, map) {
    const ids = [];
    const seen = new Set();
    let current = folderId ? map.get(folderId) : null;
    while (current && !seen.has(current.id)) {
      seen.add(current.id);
      ids.unshift(current.id);
      current = current.parentId ? map.get(current.parentId) : null;
    }
    return ids;
  }

  function folderPathNames(folderId, map) {
    return folderPathIds(folderId, map).map((id) => map.get(id).name);
  }

  function folderDescendantIds(folderId, folderList) {
    const ids = new Set([folderId]);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of folderList) {
        if (f.parentId && ids.has(f.parentId) && !ids.has(f.id)) {
          ids.add(f.id);
          changed = true;
        }
      }
    }
    return ids;
  }

  /**
   * Parse Netscape Bookmark HTML format (Chrome, Firefox, Edge, Brave, Opera)
   * Preserves nested folder paths for the folder tree view.
   */
  function parseNetscapeBookmarksHtml(htmlString) {
    const doc = new DOMParser().parseFromString(htmlString, 'text/html');
    const results = [];

    function walkDl(dlEl, folderStack) {
      if (!dlEl) return;
      const children = Array.from(dlEl.children);
      for (let i = 0; i < children.length; i++) {
        const node = children[i];
        if (node.tagName === 'DT') {
          const h3 = node.querySelector(':scope > H3');
          const anchor = node.querySelector(':scope > A');
          const nestedDl = node.querySelector(':scope > DL');

          if (h3) {
            const folderName = h3.textContent.trim();
            // Skip browser root labels like "Bookmarks bar", "Bookmarks menu", "Favorites"
            const skipRoots = ['bookmarks bar', 'bookmarks menu', 'other bookmarks', 'favorites bar', 'bookmarks'];
            const nextStack = skipRoots.includes(folderName.toLowerCase())
              ? folderStack
              : [...folderStack, folderName];

            if (nestedDl) {
              walkDl(nestedDl, nextStack);
            } else if (children[i + 1] && children[i + 1].tagName === 'DL') {
              walkDl(children[i + 1], nextStack);
              i++;
            }
          } else if (anchor) {
            const href = anchor.getAttribute('HREF') || anchor.getAttribute('href') || '';
            if (/^https?:\/\//i.test(href)) {
              const addDateSec = parseInt(anchor.getAttribute('ADD_DATE') || '0', 10);
              const createdAt =
                addDateSec > 0 ? new Date(addDateSec * 1000).toISOString() : Nexus.utils.nowISO();
              const icon = anchor.getAttribute('ICON') || '';
              results.push({
                title: anchor.textContent.trim() || Nexus.utils.extractDomain(href) || href,
                url: Nexus.utils.normalizeUrl(href),
                domain: Nexus.utils.extractDomain(href),
                favicon: icon.startsWith('data:image/') ? icon : buildFaviconUrl(href),
                folderNames: [...folderStack],
                createdAt
              });
            }
          }
        } else if (node.tagName === 'DL') {
          walkDl(node, folderStack);
        }
      }
    }

    const rootDls = doc.querySelectorAll('body > DL, DL');
    if (rootDls.length > 0) {
      walkDl(rootDls[0], []);
    }

    // Fallback: if weird HTML structure didn't match top DL, grab all anchors directly
    if (results.length === 0) {
      doc.querySelectorAll('a[href]').forEach((a) => {
        const href = a.getAttribute('href') || '';
        if (/^https?:\/\//i.test(href)) {
          results.push({
            title: a.textContent.trim() || href,
            url: Nexus.utils.normalizeUrl(href),
            domain: Nexus.utils.extractDomain(href),
            favicon: buildFaviconUrl(href),
            folderNames: [],
            createdAt: Nexus.utils.nowISO()
          });
        }
      });
    }

    return results;
  }

  function generateNetscapeBookmarksHtml(bookmarksList, catMap, folderList = []) {
    const esc = Nexus.utils.escapeHtml;
    const indent = (depth) => '    '.repeat(depth);

    const folderMap = folderMapOf(folderList);
    const knownFolder = (id) => id && folderMap.has(id);

    // Build the folder tree when folder records exist. Older databases fall
    // back to the category-based flat export below.
    if (folderMap.size > 0) {
      const childrenOf = new Map();
      const itemsOf = new Map();
      const rootKey = '__root__';
      const keyOf = (parentId) => (knownFolder(parentId) ? parentId : rootKey);

      for (const b of bookmarksList) {
        const key = keyOf(b.folderId);
        if (!itemsOf.has(key)) itemsOf.set(key, []);
        itemsOf.get(key).push(b);
      }
      for (const f of folderList) {
        const key = knownFolder(f.parentId) ? f.parentId : rootKey;
        if (!childrenOf.has(key)) childrenOf.set(key, []);
        childrenOf.get(key).push(f);
      }

      const sortByName = (a, b) => (a.name || '').localeCompare(b.name || '');
      const renderLink = (b) =>
        `        <DT><A HREF="${esc(b.url)}" ADD_DATE="${Math.floor(
          (Date.parse(b.createdAt) || Date.now()) / 1000
        )}">${esc(b.title || b.url)}</A>`;

      const renderFolder = (folder, depth) => {
        const subFolders = (childrenOf.get(folder.id) || []).slice().sort(sortByName);
        const direct = itemsOf.get(folder.id) || [];
        const inner = [
          ...subFolders.map((sub) => renderFolder(sub, depth + 1)),
          ...direct.map(renderLink)
        ].join('\n');
        return `${indent(depth)}<DT><H3>${esc(folder.name)}</H3>
${indent(depth)}<DL><p>
${inner}
${indent(depth)}</DL><p>`;
      };

      const rootFolders = (childrenOf.get(rootKey) || []).slice().sort(sortByName);
      const rootItems = itemsOf.get(rootKey) || [];
      const body = [
        ...rootFolders.map((f) => renderFolder(f, 1)),
        ...rootItems.map(renderLink)
      ].join('\n');

      return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file by nolest. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>nolest Bookmarks</TITLE>
<H1>nolest Bookmarks</H1>
<DL><p>
${body}
</DL><p>
`;
    }

    const grouped = new Map();
    const uncategorized = [];

    for (const b of bookmarksList) {
      const catId = Array.isArray(b.categories) && b.categories[0];
      const cat = catId ? catMap.get(catId) : null;
      if (cat) {
        if (!grouped.has(cat.name)) grouped.set(cat.name, []);
        grouped.get(cat.name).push(b);
      } else {
        uncategorized.push(b);
      }
    }

    const renderLink = (b) => {
      const ts = Math.floor((Date.parse(b.createdAt) || Date.now()) / 1000);
      return `        <DT><A HREF="${esc(b.url)}" ADD_DATE="${ts}">${esc(b.title || b.url)}</A>`;
    };

    const folderBlocks = Array.from(grouped.entries())
      .map(
        ([folderName, items]) => `    <DT><H3>${esc(folderName)}</H3>
    <DL><p>
${items.map(renderLink).join('\n')}
    </DL><p>`
      )
      .join('\n');

    return `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<!-- This is an automatically generated file by nolest. -->
<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">
<TITLE>nolest Bookmarks</TITLE>
<H1>nolest Bookmarks</H1>
<DL><p>
${folderBlocks}
${uncategorized.map(renderLink).join('\n')}
</DL><p>
`;
  }


  const bookmarks = {
    buildFaviconUrl,
    parseNetscapeBookmarksHtml,
    generateNetscapeBookmarksHtml,

    async getAll() {
      return await Nexus.db.getAll('bookmarks');
    },

    async findDuplicateByUrl(rawUrl, excludeId = null) {
      const key = Nexus.utils.canonicalUrlKey(rawUrl);
      if (!key) return null;
      const all = await bookmarks.getAll();
      return all.find(
        (b) => b.id !== excludeId && Nexus.utils.canonicalUrlKey(b.url) === key
      ) || null;
    },

    async getAllFolders() {
      return await Nexus.db.getAll('bookmarkFolders');
    },

    buildFolderOptions(folderList, excludeId = null) {
      const map = folderMapOf(folderList);
      const excluded = excludeId ? folderDescendantIds(excludeId, folderList) : new Set();
      return folderList
        .filter((f) => !excluded.has(f.id))
        .map((f) => ({
          id: f.id,
          name: f.name,
          depth: Math.max(0, folderPathIds(f.id, map).length - 1),
          path: folderPathNames(f.id, map).join(' / ')
        }))
        .sort((a, b) => a.path.localeCompare(b.path));
    },

    async ensureFolderPath(folderNames) {
      const list = await bookmarks.getAllFolders();
      let parentId = null;
      for (const rawName of folderNames || []) {
        const name = String(rawName || '').trim();
        if (!name) continue;
        let found = list.find(
          (f) =>
            (f.parentId || null) === parentId &&
            String(f.name || '').trim().toLowerCase() === name.toLowerCase()
        );
        if (!found) {
          found = await Nexus.db.save('bookmarkFolders', {
            name,
            parentId,
            trashed: false
          });
          list.push(found);
        }
        parentId = found.id;
      }
      return parentId;
    },

    async openFolderModal(existing = null, parentId = null) {
      const { escapeHtml } = Nexus.utils;
      const allFolders = await bookmarks.getAllFolders();
      const options = bookmarks.buildFolderOptions(allFolders, existing ? existing.id : null);
      const selectedParent = existing
        ? existing.parentId || ''
        : parentId || currentFolderId || '';

      Nexus.app.openModal({
        title: existing ? t('bm_folder_modal_edit') : t('bm_folder_modal_add'),
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="bm-folder-name-input">${t('bm_folder_name')}</label>
            <input type="text" id="bm-folder-name-input" class="input" value="${escapeHtml(
              existing ? existing.name : ''
            )}" placeholder="${t('bm_folder_name_ph')}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="bm-folder-parent-select">${t('bm_folder_parent')}</label>
            <select id="bm-folder-parent-select" class="select">
              <option value="">${t('bm_folder_no_parent')}</option>
              ${options
                .map(
                  (f) =>
                    `<option value="${escapeHtml(f.id)}" ${selectedParent === f.id ? 'selected' : ''}>${'— '.repeat(
                      f.depth
                    )}${escapeHtml(f.name)}</option>`
                )
                .join('')}
            </select>
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: existing ? t('bm_save_add') : t('bm_folder_modal_add'),
            className: 'btn btn-primary',
            onClick: async () => {
              const nameInput = document.getElementById('bm-folder-name-input');
              const name = nameInput.value.trim();
              if (!name) {
                Nexus.app.toast(t('bm_folder_name'), 'warning');
                nameInput.focus();
                return;
              }
              const nextParent = document.getElementById('bm-folder-parent-select').value || null;
              const siblings = await bookmarks.getAllFolders();
              const duplicate = siblings.find(
                (f) =>
                  f.id !== (existing ? existing.id : null) &&
                  (f.parentId || null) === nextParent &&
                  String(f.name || '').trim().toLowerCase() === name.toLowerCase()
              );
              if (duplicate) {
                Nexus.app.toast(t('bm_folder_dup'), 'warning');
                return;
              }
              await Nexus.db.save('bookmarkFolders', {
                ...(existing || {}),
                name,
                parentId: nextParent,
                trashed: false
              });
              Nexus.app.closeModal();
              Nexus.app.toast(existing ? t('bm_folder_updated') : t('bm_folder_created'), 'success');
              if (!existing) filterMode = 'folders';
              if (Nexus.app.getCurrentView() === 'bookmarks') {
                await bookmarks.renderView(document.getElementById('view-container'));
              }
            }
          }
        ]
      });

      const nameInput = document.getElementById('bm-folder-name-input');
      if (nameInput) {
        nameInput.focus();
        nameInput.select();
      }
    },

    async deleteFolder(id) {
      const allFolders = await bookmarks.getAllFolders();
      const folder = allFolders.find((f) => f.id === id);
      if (!folder) return;
      const parentId = folder.parentId || null;
      const allBookmarkRecords = await bookmarks.getAll();

      for (const child of allFolders.filter((f) => (f.parentId || null) === id)) {
        await Nexus.db.save('bookmarkFolders', { ...child, parentId });
      }
      for (const b of allBookmarkRecords.filter((b) => (b.folderId || null) === id)) {
        await Nexus.db.save('bookmarks', { ...b, folderId: parentId });
      }
      await Nexus.db.remove('bookmarkFolders', id);
      if (currentFolderId === id) currentFolderId = parentId;
      Nexus.app.toast(t('bm_folder_deleted'), 'success');
      if (Nexus.app.getCurrentView() === 'bookmarks') {
        await bookmarks.renderView(document.getElementById('view-container'));
      }
    },

    async openBookmarkLink(id) {
      const b = await Nexus.db.getById('bookmarks', id);
      if (!b) return;
      window.open(b.url, '_blank', 'noopener,noreferrer');
      await Nexus.db.save('bookmarks', {
        ...b,
        lastVisitedAt: Nexus.utils.nowISO(),
        visitCount: (b.visitCount || 0) + 1
      });
      await Nexus.db.logActivity('bookmarks', 'visited', b.title || b.url, b.id);
      if (Nexus.app.getCurrentView() === 'bookmarks') {
        await bookmarks.renderView(document.getElementById('view-container'));
      }
    },

    async openBookmarkModal(existing = null, prefill = {}) {
      const { escapeHtml } = Nexus.utils;
      const pickerHtml = await Nexus.categories.renderPickerHtml(
        (existing && existing.categories) || prefill.categories || []
      )();
      const allFolders = await bookmarks.getAllFolders();
      const folderOptions = bookmarks.buildFolderOptions(allFolders);
      const selectedFolder = existing
        ? existing.folderId || ''
        : prefill.folderId || currentFolderId || '';

      Nexus.app.openModal({
        title: existing ? t('bm_modal_edit') : t('bm_modal_add'),
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="bm-url-input">${t('bm_url_label')}</label>
            <input type="url" id="bm-url-input" class="input" value="${escapeHtml((existing && existing.url) || prefill.url || '')}" placeholder="${t('bm_url_ph')}" required />
            <div id="bm-dup-warning" class="text-xs" style="color:var(--warning); display:none; margin-top:4px;"></div>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="bm-title-input">${t('bm_title_label')}</label>
              <input type="text" id="bm-title-input" class="input" value="${escapeHtml((existing && existing.title) || prefill.title || '')}" placeholder="${t('bm_title_ph')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="bm-domain-preview">${t('bm_domain_detected')}</label>
              <input type="text" id="bm-domain-preview" class="input" value="${escapeHtml((existing && existing.domain) || Nexus.utils.extractDomain(prefill.url || ''))}" readonly />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="bm-desc-input">${t('bm_desc_label')}</label>
            <textarea id="bm-desc-input" class="textarea" style="min-height:68px;" placeholder="${t('bm_desc_ph')}">${escapeHtml((existing && existing.description) || '')}</textarea>
          </div>
          <div class="form-row">
            <div class="form-group">
              <label class="form-label" for="bm-thumb-input">${t('bm_thumb_label')}</label>
              <input type="url" id="bm-thumb-input" class="input" value="${escapeHtml((existing && existing.thumbnail) || '')}" placeholder="${t('bm_thumb_ph')}" />
            </div>
            <div class="form-group">
              <label class="form-label" for="bm-tags-input">${t('bm_tags_label')}</label>
              <input type="text" id="bm-tags-input" class="input" value="${escapeHtml(existing ? (existing.tags || []).join(', ') : '')}" placeholder="${t('bm_tags_ph')}" />
            </div>
          </div>
          <div class="form-group">
            <label class="form-label" for="bm-folder-select">${t('bm_folder_select')}</label>
            <select id="bm-folder-select" class="select">
              <option value="">${t('bm_folder_none')}</option>
              ${folderOptions
                .map(
                  (f) =>
                    `<option value="${escapeHtml(f.id)}" ${selectedFolder === f.id ? 'selected' : ''}>${'— '.repeat(
                      f.depth
                    )}${escapeHtml(f.name)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="form-group">
            <label class="form-label">${t('categories')}</label>
            ${pickerHtml}
          </div>
          <div class="flex-center" style="gap:16px;">
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="bm-fav-check" ${existing && existing.favorite ? 'checked' : ''} /> ${t('bm_fav_check')}</label>
            <label class="flex-center" style="cursor:pointer;"><input type="checkbox" id="bm-pin-check" ${existing && existing.pinned ? 'checked' : ''} /> ${t('bm_pin_check')}</label>
          </div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: existing ? t('bm_save_add') : t('bm_add'),
            className: 'btn btn-primary',
            onClick: async () => {
              const rawUrl = document.getElementById('bm-url-input').value.trim();
              if (!rawUrl) {
                Nexus.app.toast(t('bm_url_required'), 'warning');
                return;
              }
              const url = Nexus.utils.normalizeUrl(rawUrl);
              const domain = Nexus.utils.extractDomain(url);
              const title = document.getElementById('bm-title-input').value.trim() || domain || url;
              const dup = await bookmarks.findDuplicateByUrl(url, existing ? existing.id : null);

              const saveRecord = async (targetExisting) => {
                const payload = {
                  ...(targetExisting || {}),
                  url,
                  domain,
                  title,
                  description: document.getElementById('bm-desc-input').value.trim(),
                  thumbnail: document.getElementById('bm-thumb-input').value.trim(),
                  favicon: (targetExisting && targetExisting.favicon) || buildFaviconUrl(url),
                  categories: Nexus.categories.readPickerValues(document.getElementById('modal-body')),
                  folderId: document.getElementById('bm-folder-select').value || null,
                  tags: Nexus.utils.parseTagsInput(document.getElementById('bm-tags-input').value),
                  favorite: document.getElementById('bm-fav-check').checked,
                  pinned: document.getElementById('bm-pin-check').checked,
                  trashed: false
                };
                const saved = await Nexus.db.save('bookmarks', payload);
                await Nexus.db.logActivity('bookmarks', targetExisting ? 'updated' : 'created', saved.title, saved.id);
                Nexus.app.closeModal();
                await Nexus.app.refreshBadges();
                Nexus.app.toast(targetExisting ? t('bm_updated_toast') : t('bm_added_toast'), 'success');
                if (Nexus.app.getCurrentView() === 'bookmarks') {
                  await bookmarks.renderView(document.getElementById('view-container'));
                } else if (Nexus.app.getCurrentView() === 'dashboard') {
                  await Nexus.app.renderDashboard(document.getElementById('view-container'));
                }
              };

              if (dup && !existing) {
                Nexus.app.confirm(
                  t('bm_dup_confirm', { title: dup.title, domain: dup.domain }),
                  () => saveRecord(dup)
                );
                return;
              }
              await saveRecord(existing);
            }
          }
        ]
      });

      const body = document.getElementById('modal-body');
      Nexus.categories.bindPicker(body);

      const urlInput = document.getElementById('bm-url-input');
      const domainPreview = document.getElementById('bm-domain-preview');
      const dupWarn = document.getElementById('bm-dup-warning');

      urlInput.addEventListener('input', async () => {
        const val = urlInput.value.trim();
        domainPreview.value = Nexus.utils.extractDomain(val);
        if (val && !existing) {
          const dup = await bookmarks.findDuplicateByUrl(val);
          if (dup) {
            dupWarn.style.display = 'block';
            dupWarn.textContent = t('bm_dup_detected', { title: dup.title });
          } else {
            dupWarn.style.display = 'none';
          }
        }
      });
    },

    async renderView(container) {
      const [allBookmarks, allFolders, catList, catMap] = await Promise.all([
        bookmarks.getAll(),
        bookmarks.getAllFolders(),
        Nexus.categories.getAll(),
        Nexus.categories.getMap()
      ]);

      const folderMap = folderMapOf(allFolders);
      if (currentFolderId && !folderMap.has(currentFolderId)) currentFolderId = null;
      if (filterCategory !== 'all' && !catList.some((c) => c.id === filterCategory)) {
        filterCategory = 'all';
      }

      const layout = Nexus.settings.get('bookmarksLayout') || 'grid';
      const { escapeHtml, formatRelative } = Nexus.utils;
      const isFolderMode = filterMode === 'folders';
      const q = searchQuery.trim().toLowerCase();

      let filtered = allBookmarks.filter((b) => {
        if (isFolderMode && (b.folderId || null) !== (currentFolderId || null)) return false;
        if (filterMode === 'favorites' && !b.favorite) return false;
        if (filterMode === 'pinned' && !b.pinned) return false;
        if (filterMode === 'recent_visited' && !b.lastVisitedAt) return false;
        if (filterCategory !== 'all') {
          if (!Array.isArray(b.categories) || !b.categories.includes(filterCategory)) return false;
        }
        if (q) {
          const hay = `${b.title || ''} ${b.url || ''} ${b.domain || ''} ${b.description || ''} ${(b.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      filtered.sort((a, b) => {
        if (filterMode === 'recent_visited' || sortBy === 'lastVisitedAt') {
          return Date.parse(b.lastVisitedAt || 0) - Date.parse(a.lastVisitedAt || 0);
        }
        if (!!a.pinned !== !!b.pinned && sortBy !== 'title') return a.pinned ? -1 : 1;
        if (sortBy === 'title') return (a.title || '').localeCompare(b.title || '');
        if (sortBy === 'category') {
          const ca = (a.categories && catMap.get(a.categories[0])?.name) || 'zzz';
          const cb = (b.categories && catMap.get(b.categories[0])?.name) || 'zzz';
          return ca.localeCompare(cb);
        }
        return Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0);
      });

      const visibleFolders = isFolderMode
        ? allFolders
            .filter((f) => (f.parentId || null) === (currentFolderId || null))
            .filter((f) => !q || String(f.name || '').toLowerCase().includes(q))
            .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
        : [];

      const folderBadge = (b) => {
        if (!b.folderId || !folderMap.has(b.folderId)) return '';
        return `<span class="tag-chip"><i class="fa-solid fa-folder"></i> ${escapeHtml(folderMap.get(b.folderId).name)}</span>`;
      };

      const renderGrid = (items) => `
        <div class="cards-grid ${selectMode ? 'is-select-mode' : ''}">
          ${items
            .map(
              (b) => `
            <div class="card card-interactive bookmark-card ${selectMode && selectedIds.has(b.id) ? 'is-selected' : ''}" data-bm-card="${escapeHtml(b.id)}" style="position:relative;">
              ${
                selectMode
                  ? `<label class="select-check-badge"><input type="checkbox" data-bm-check="${escapeHtml(b.id)}" ${selectedIds.has(b.id) ? 'checked' : ''} /></label>`
                  : ''
              }
              ${
                b.thumbnail
                  ? `<img src="${escapeHtml(b.thumbnail)}" alt="" class="bookmark-thumb" loading="lazy" onerror="this.style.display='none'" />`
                  : ''
              }
              <div class="bookmark-header">
                ${renderFaviconImg(b)}
                <div style="flex:1; min-width:0;">
                  <div class="bookmark-title">${escapeHtml(b.title || b.domain)}</div>
                  <div class="bookmark-domain">${escapeHtml(b.domain || b.url)}</div>
                </div>
                <div class="flex-center" style="gap:4px;">
                  <button class="icon-btn btn-xs ${b.pinned ? 'active' : ''}" data-bm-pin="${escapeHtml(b.id)}" title="${t('bm_pin_title')}" style="width:26px;height:26px;"><i class="fa-solid fa-thumbtack"></i></button>
                  <button class="icon-btn btn-xs ${b.favorite ? 'active' : ''}" data-bm-fav="${escapeHtml(b.id)}" title="${t('bm_fav_title')}" style="width:26px;height:26px;"><i class="fa-${b.favorite ? 'solid' : 'regular'} fa-star"></i></button>
                </div>
              </div>
              ${b.description ? `<div class="bookmark-desc">${escapeHtml(b.description)}</div>` : ''}
              <div class="flex-center flex-wrap" style="gap:5px;">
                ${folderBadge(b)}
                ${Nexus.categories.renderBadges(b.categories, catMap)}
                ${(b.tags || []).slice(0, 3).map((tag) => `<span class="tag-chip">#${escapeHtml(tag)}</span>`).join('')}
              </div>
              ${
                b.lastVisitedAt
                  ? `<div class="text-xs text-muted"><i class="fa-solid fa-clock-rotate-left"></i> ${t('common_visited_at', { time: escapeHtml(formatRelative(b.lastVisitedAt)), count: b.visitCount || 1 })}</div>`
                  : ''
              }
              <div class="card-footer-actions">
                <button class="btn btn-primary btn-xs" data-bm-open="${escapeHtml(b.id)}"><i class="fa-solid fa-arrow-up-right-from-square"></i> ${t('bm_open')}</button>
                <div class="flex-center" style="gap:4px;">
                  <button class="icon-btn btn-xs" data-bm-copy="${escapeHtml(b.id)}" title="${t('bm_copy_url')}" style="width:28px;height:28px;"><i class="fa-regular fa-copy"></i></button>
                  <button class="icon-btn btn-xs" data-bm-edit="${escapeHtml(b.id)}" title="${t('bm_edit_title')}" style="width:28px;height:28px;"><i class="fa-solid fa-pen"></i></button>
                  <button class="icon-btn btn-xs" data-bm-del="${escapeHtml(b.id)}" title="${t('bm_move_trash')}" style="width:28px;height:28px; color:var(--danger);"><i class="fa-solid fa-trash-can"></i></button>
                </div>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `;

      const renderList = (items) => `
        <div class="bookmarks-list-table ${selectMode ? 'is-select-mode' : ''}">
          ${items
            .map(
              (b) => `
            <div class="card card-interactive bookmark-list-row ${selectMode && selectedIds.has(b.id) ? 'is-selected' : ''}" data-bm-card="${escapeHtml(b.id)}">
              ${
                selectMode
                  ? `<input type="checkbox" class="select-inline-check" data-bm-check="${escapeHtml(b.id)}" ${selectedIds.has(b.id) ? 'checked' : ''} />`
                  : ''
              }
              ${renderFaviconImg(b)}
              <div style="flex:1; min-width:0;">
                <div class="bookmark-title truncate">${escapeHtml(b.title || b.domain)}</div>
                <div class="bookmark-domain">${escapeHtml(b.url)}</div>
              </div>
              <div class="flex-center flex-wrap" style="gap:4px;">
                ${folderBadge(b)}
                ${Nexus.categories.renderBadges(b.categories, catMap)}
              </div>
              <div class="flex-center" style="gap:4px;">
                <button class="btn btn-primary btn-xs" data-bm-open="${escapeHtml(b.id)}"><i class="fa-solid fa-arrow-up-right-from-square"></i> ${t('bm_open')}</button>
                <button class="icon-btn btn-xs" data-bm-copy="${escapeHtml(b.id)}" title="${t('bm_copy_url')}" style="width:28px;height:28px;"><i class="fa-regular fa-copy"></i></button>
                <button class="icon-btn btn-xs ${b.favorite ? 'active' : ''}" data-bm-fav="${escapeHtml(b.id)}" title="${t('bm_fav_title')}" style="width:28px;height:28px;"><i class="fa-${b.favorite ? 'solid' : 'regular'} fa-star"></i></button>
                <button class="icon-btn btn-xs" data-bm-edit="${escapeHtml(b.id)}" title="${t('bm_edit_title')}" style="width:28px;height:28px;"><i class="fa-solid fa-pen"></i></button>
                <button class="icon-btn btn-xs" data-bm-del="${escapeHtml(b.id)}" title="${t('bm_move_trash')}" style="width:28px;height:28px; color:var(--danger);"><i class="fa-solid fa-trash-can"></i></button>
              </div>
            </div>
          `
            )
            .join('')}
        </div>
      `;

      const breadcrumbIds = isFolderMode ? folderPathIds(currentFolderId, folderMap) : [];
      const chevron = Nexus.i18n && Nexus.i18n.isRTL() ? 'fa-chevron-left' : 'fa-chevron-right';
      const breadcrumb = isFolderMode
        ? `
        <div class="folder-breadcrumb">
          <button class="folder-crumb" data-folder-crumb=""><i class="fa-solid fa-house"></i> ${t('bm_folder_root')}</button>
          ${breadcrumbIds
            .map(
              (id) => `
            <i class="fa-solid ${chevron} folder-crumb-sep"></i>
            <button class="folder-crumb ${id === currentFolderId ? 'current' : ''}" data-folder-crumb="${escapeHtml(id)}">${escapeHtml(folderMap.get(id).name)}</button>
          `
            )
            .join('')}
        </div>
      `
        : '';

      const folderCards = visibleFolders
        .map((f) => {
          const subtree = folderDescendantIds(f.id, allFolders);
          const fileCount = allBookmarks.filter((b) => subtree.has(b.folderId)).length;
          const folderCount = subtree.size - 1;
          return `
          <div class="folder-card" data-folder-open="${escapeHtml(f.id)}">
            <div class="folder-card-top">
              <span class="folder-card-icon"><i class="fa-solid fa-folder"></i></span>
              <span class="folder-card-actions">
                <button class="icon-btn btn-xs" data-folder-newsub="${escapeHtml(f.id)}" title="${t('bm_folder_subfolder')}" style="width:26px;height:26px;"><i class="fa-solid fa-folder-plus"></i></button>
                <button class="icon-btn btn-xs" data-folder-edit="${escapeHtml(f.id)}" title="${t('bm_folder_edit')}" style="width:26px;height:26px;"><i class="fa-solid fa-pen"></i></button>
                <button class="icon-btn btn-xs" data-folder-del="${escapeHtml(f.id)}" title="${t('bm_folder_delete')}" style="width:26px;height:26px; color:var(--danger);"><i class="fa-solid fa-trash-can"></i></button>
              </span>
            </div>
            <div class="folder-card-name">${escapeHtml(f.name)}</div>
            <div class="folder-card-meta">${t('bm_folder_items', { folders: folderCount, files: fileCount })}</div>
          </div>
        `;
        })
        .join('');

      const foldersSection = isFolderMode
        ? `
        ${breadcrumb}
        ${
          visibleFolders.length
            ? `<div class="folder-grid">${folderCards}</div>`
            : ''
        }
      `
        : '';

      const isCompletelyEmpty = filtered.length === 0 && (!isFolderMode || visibleFolders.length === 0);
      const emptyMarkup = `
        <div class="empty-state">
          <div class="empty-state-icon"><i class="fa-solid ${isFolderMode ? 'fa-folder-open' : 'fa-bookmark'}"></i></div>
          <h3>${isFolderMode ? t('bm_folder_empty_title') : t('bm_empty_title')}</h3>
          <p>${isFolderMode ? t('bm_folder_empty_desc') : t('bm_empty_desc')}</p>
          <div class="flex-center" style="justify-content:center; gap:10px;">
            <button class="btn btn-primary btn-sm" id="bm-empty-add"><i class="fa-solid fa-plus"></i> ${isFolderMode ? t('bm_add') : t('bm_empty_add')}</button>
            ${
              isFolderMode
                ? `<button class="btn btn-sm" id="bm-empty-new-folder"><i class="fa-solid fa-folder-plus"></i> ${t('bm_new_folder')}</button>`
                : `<button class="btn btn-sm" id="bm-empty-import"><i class="fa-solid fa-file-import"></i> ${t('bm_empty_import')}</button>`
            }
          </div>
        </div>
      `;

      const noBookmarksNotice = `
        <div class="text-sm text-muted" style="padding:10px 2px;">${t('bm_folder_no_bookmarks')}</div>
      `;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-bookmark text-muted" style="margin-inline-end:8px;"></i>${t('bm_title')}</h1>
            <p>${t('bm_subtitle', { count: allBookmarks.length })}</p>
          </div>
          <div class="toolbar-group">
            <button class="btn btn-sm" id="bm-new-folder-btn"><i class="fa-solid fa-folder-plus"></i> ${t('bm_new_folder')}</button>
            <button class="btn btn-sm" id="bm-import-html-btn"><i class="fa-solid fa-file-import"></i> ${t('bm_import_html')}</button>
            <button class="btn btn-sm" id="bm-export-html-btn"><i class="fa-solid fa-file-export"></i> ${t('bm_export_html')}</button>
            <button class="btn btn-primary btn-sm" id="bm-add-btn"><i class="fa-solid fa-plus"></i> ${isFolderMode && currentFolderId ? t('bm_add_here') : t('bm_add')}</button>
          </div>
        </div>

        <div class="view-toolbar">
          <div class="toolbar-group">
            <div class="pill-tabs">
              <button class="pill-tab ${filterMode === 'all' ? 'active' : ''}" data-bm-filter="all">${t('all')}</button>
              <button class="pill-tab ${filterMode === 'favorites' ? 'active' : ''}" data-bm-filter="favorites">${t('favorites')}</button>
              <button class="pill-tab ${filterMode === 'pinned' ? 'active' : ''}" data-bm-filter="pinned">${t('pinned')}</button>
              <button class="pill-tab ${filterMode === 'recent_visited' ? 'active' : ''}" data-bm-filter="recent_visited">${t('bm_recent_visited')}</button>
              <button class="pill-tab ${filterMode === 'folders' ? 'active' : ''}" data-bm-filter="folders"><i class="fa-solid fa-folder-tree"></i> ${t('bm_tab_folders')}</button>
            </div>
            <select id="bm-cat-filter" class="select" style="width:auto; padding:5px 10px;">
              <option value="all">${t('all_categories')}</option>
              ${catList.map((c) => `<option value="${escapeHtml(c.id)}" ${filterCategory === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
            </select>
          </div>

          <div class="toolbar-group">
            <div class="search-input-wrap" style="height:32px; width:210px;">
              <i class="fa-solid fa-magnifying-glass"></i>
              <input type="text" id="bm-search-input" placeholder="${t('bm_search')}" value="${escapeHtml(searchQuery)}" />
            </div>
            <select id="bm-sort-select" class="select" style="width:auto; padding:5px 10px;">
              <option value="createdAt" ${sortBy === 'createdAt' ? 'selected' : ''}>${t('bm_sort_date')}</option>
              <option value="title" ${sortBy === 'title' ? 'selected' : ''}>${t('bm_sort_name')}</option>
              <option value="category" ${sortBy === 'category' ? 'selected' : ''}>${t('bm_sort_category')}</option>
              <option value="lastVisitedAt" ${sortBy === 'lastVisitedAt' ? 'selected' : ''}>${t('bm_sort_visited')}</option>
            </select>
            <div class="pill-tabs">
              <button class="pill-tab ${layout === 'grid' ? 'active' : ''}" data-bm-layout="grid" title="${t('bm_grid_view')}"><i class="fa-solid fa-grip"></i></button>
              <button class="pill-tab ${layout === 'list' ? 'active' : ''}" data-bm-layout="list" title="${t('bm_list_view')}"><i class="fa-solid fa-list"></i></button>
            </div>
            <button type="button" id="bm-select-toggle" class="btn btn-xs ${selectMode ? 'btn-primary' : ''}">
              <i class="fa-regular fa-square-check"></i> ${t('bulk_select')}
            </button>
          </div>
        </div>

        ${
          selectMode
            ? Nexus.app.renderBulkBarHtml({
                selectedCount: filtered.filter((b) => selectedIds.has(b.id)).length,
                totalCount: filtered.length,
                prefix: 'bm'
              })
            : ''
        }

        ${foldersSection}

        ${
          isCompletelyEmpty
            ? emptyMarkup
            : filtered.length === 0
            ? isFolderMode
              ? noBookmarksNotice
              : emptyMarkup
            : layout === 'grid'
            ? renderGrid(filtered)
            : renderList(filtered)
        }
      `;

      // Bind handlers
      const addInCurrentContext = () =>
        bookmarks.openBookmarkModal(null, {
          folderId: filterMode === 'folders' ? currentFolderId : null
        });

      const openNewFolder = (parentId = currentFolderId) => bookmarks.openFolderModal(null, parentId);

      document.getElementById('bm-add-btn').addEventListener('click', addInCurrentContext);
      const emptyAdd = document.getElementById('bm-empty-add');
      if (emptyAdd) emptyAdd.addEventListener('click', addInCurrentContext);

      const bmSelectToggle = document.getElementById('bm-select-toggle');
      if (bmSelectToggle) {
        bmSelectToggle.addEventListener('click', () => {
          selectMode = !selectMode;
          if (!selectMode) selectedIds.clear();
          bookmarks.renderView(container);
        });
      }

      if (selectMode) {
        Nexus.app.bindBulkBar({
          prefix: 'bm',
          visibleIds: filtered.map((b) => b.id),
          selectedSet: selectedIds,
          onChange: (keepMode) => {
            if (keepMode === false) selectMode = false;
            bookmarks.renderView(container);
          },
          onDelete: async (ids) => {
            selectedIds.clear();
            selectMode = false;
            await Nexus.app.bulkTrash('bookmarks', ids, () => {
              if (Nexus.app.getCurrentView() === 'bookmarks') bookmarks.renderView(container);
            });
          }
        });

        container.querySelectorAll('[data-bm-check]').forEach((cb) => {
          cb.addEventListener('click', (e) => e.stopPropagation());
          cb.addEventListener('change', (e) => {
            e.stopPropagation();
            const id = cb.dataset.bmCheck;
            if (cb.checked) selectedIds.add(id);
            else selectedIds.delete(id);
            bookmarks.renderView(container);
          });
        });

        container.querySelectorAll('[data-bm-card]').forEach((card) => {
          card.addEventListener('click', (e) => {
            if (e.target.closest('input[type="checkbox"], .select-check-badge')) return;
            const id = card.dataset.bmCard;
            if (selectedIds.has(id)) selectedIds.delete(id);
            else selectedIds.add(id);
            bookmarks.renderView(container);
          });
        });
      }

      document.getElementById('bm-new-folder-btn').addEventListener('click', () => openNewFolder());
      const emptyNewFolder = document.getElementById('bm-empty-new-folder');
      if (emptyNewFolder) emptyNewFolder.addEventListener('click', () => openNewFolder());

      const triggerImport = () => Nexus.app.navigate('import-export', { tab: 'bookmarks-html' });
      document.getElementById('bm-import-html-btn').addEventListener('click', triggerImport);
      const emptyImport = document.getElementById('bm-empty-import');
      if (emptyImport) emptyImport.addEventListener('click', triggerImport);

      container.querySelectorAll('[data-folder-open]').forEach((card) => {
        card.addEventListener('click', async (e) => {
          if (e.target.closest('[data-folder-newsub], [data-folder-edit], [data-folder-del]')) return;
          currentFolderId = card.dataset.folderOpen;
          await bookmarks.renderView(container);
        });
      });

      container.querySelectorAll('[data-folder-crumb]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          currentFolderId = btn.dataset.folderCrumb || null;
          await bookmarks.renderView(container);
        });
      });

      container.querySelectorAll('[data-folder-newsub]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          openNewFolder(btn.dataset.folderNewsub);
        });
      });

      container.querySelectorAll('[data-folder-edit]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const folder = (await bookmarks.getAllFolders()).find((f) => f.id === btn.dataset.folderEdit);
          if (folder) bookmarks.openFolderModal(folder);
        });
      });

      container.querySelectorAll('[data-folder-del]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const folder = (await bookmarks.getAllFolders()).find((f) => f.id === btn.dataset.folderDel);
          if (!folder) return;
          Nexus.app.confirm(t('bm_folder_delete_confirm', { name: folder.name }), async () => {
            await bookmarks.deleteFolder(folder.id);
            await Nexus.app.refreshBadges();
          });
        });
      });

      document.getElementById('bm-export-html-btn').addEventListener('click', () => {
        const html = generateNetscapeBookmarksHtml(allBookmarks, catMap, allFolders);
        Nexus.utils.downloadFile(
          `nolest-bookmarks-${new Date().toISOString().slice(0, 10)}.html`,
          html,
          'text/html;charset=utf-8'
        );
        Nexus.app.toast(t('bm_exported_toast'), 'success');
      });

      container.querySelectorAll('[data-bm-filter]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          filterMode = btn.dataset.bmFilter;
          if (filterMode !== 'folders') currentFolderId = null;
          await bookmarks.renderView(container);
        });
      });

      document.getElementById('bm-cat-filter').addEventListener('change', async (e) => {
        filterCategory = e.target.value;
        await bookmarks.renderView(container);
      });

      document.getElementById('bm-sort-select').addEventListener('change', async (e) => {
        sortBy = e.target.value;
        await bookmarks.renderView(container);
      });

      document.getElementById('bm-search-input').addEventListener(
        'input',
        Nexus.utils.debounce(async (e) => {
          searchQuery = e.target.value;
          await bookmarks.renderView(container);
          const restored = document.getElementById('bm-search-input');
          if (restored) {
            restored.focus();
            restored.setSelectionRange(searchQuery.length, searchQuery.length);
          }
        }, 180)
      );

      container.querySelectorAll('[data-bm-layout]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await Nexus.settings.update({ bookmarksLayout: btn.dataset.bmLayout });
          await bookmarks.renderView(container);
        });
      });

      if (!selectMode) {
        container.querySelectorAll('[data-bm-open]').forEach((btn) => {
          btn.addEventListener('click', () => bookmarks.openBookmarkLink(btn.dataset.bmOpen));
        });

        container.querySelectorAll('[data-bm-copy]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allBookmarks.find((x) => x.id === btn.dataset.bmCopy);
            if (item && (await Nexus.utils.copyText(item.url))) {
              Nexus.app.toast(t('bm_copied_toast'), 'success');
            }
          });
        });

        container.querySelectorAll('[data-bm-fav]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allBookmarks.find((x) => x.id === btn.dataset.bmFav);
            if (!item) return;
            await Nexus.db.save('bookmarks', { ...item, favorite: !item.favorite });
            await Nexus.app.refreshBadges();
            await bookmarks.renderView(container);
          });
        });

        container.querySelectorAll('[data-bm-pin]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const item = allBookmarks.find((x) => x.id === btn.dataset.bmPin);
            if (!item) return;
            await Nexus.db.save('bookmarks', { ...item, pinned: !item.pinned });
            await bookmarks.renderView(container);
          });
        });

        container.querySelectorAll('[data-bm-edit]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const item = allBookmarks.find((x) => x.id === btn.dataset.bmEdit);
            if (item) bookmarks.openBookmarkModal(item);
          });
        });

        container.querySelectorAll('[data-bm-del]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const id = btn.dataset.bmDel;
            await Nexus.db.trash('bookmarks', id);
            await Nexus.app.refreshBadges();
            Nexus.app.toastWithUndo(t('bm_moved_trash_toast'), async () => {
              await Nexus.db.restore('bookmarks', id);
              await Nexus.app.refreshBadges();
              if (Nexus.app.getCurrentView() === 'bookmarks') await bookmarks.renderView(container);
            });
            await bookmarks.renderView(container);
          });
        });
      }
    }
  };

  Nexus.bookmarks = bookmarks;
})(window);
