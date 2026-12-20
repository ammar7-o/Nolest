/**
 * Nexus Import & Export Center
 * Full JSON backups, ZIP archive exports, plain-text note import/export,
 * Chrome/Firefox/Edge/Brave/Opera Netscape HTML bookmark import/export with preview & duplicate detection,
 * and YouTube list import/export.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  let activeTab = 'overview'; // 'overview' | 'bookmarks-html' | 'youtube-list'

  const importExport = {
    setActiveTab(tab) {
      activeTab = tab || 'overview';
    },

    async exportFullBackupJson() {
      const data = await Nexus.db.exportAllData();
      const json = JSON.stringify(data, null, 2);
      const dateStr = new Date().toISOString().slice(0, 10);
      Nexus.utils.downloadFile(`nolest-backup-${dateStr}.json`, json, 'application/json');
      await Nexus.db.setMeta('lastBackupAt', Nexus.utils.nowISO());
      await Nexus.db.logActivity('backup', 'exported', `Full JSON backup`, 'backup');
      await Nexus.db.addNotification(t('notif_backup_created_title'), t('notif_backup_created_msg', { file: `nolest-backup-${dateStr}.json` }), 'success');
      Nexus.app.toast(t('ie_backup_downloaded'), 'success');
      if (Nexus.app.getCurrentView() === 'import-export') {
        await importExport.renderView(document.getElementById('view-container'));
      }
    },

    async exportAllZipArchive() {
      const data = await Nexus.db.exportAllData();
      const dateStr = new Date().toISOString().slice(0, 10);
      if (!global.JSZip) {
        Nexus.app.toast(t('ie_jszip_missing'), 'warning');
        await importExport.exportFullBackupJson();
        return;
      }

      const zip = new global.JSZip();
      zip.file('nolest-backup.json', JSON.stringify(data, null, 2));

      const notesFolder = zip.folder('notes');
      const usedNames = new Set();
      for (const n of data.collections.notes.filter((x) => !x.trashed)) {
        let base = (n.title || 'untitled').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'note';
        let fn = `${base}.txt`;
        let i = 2;
        while (usedNames.has(fn)) fn = `${base}-${i++}.txt`;
        usedNames.add(fn);
        notesFolder.file(fn, n.content || '');
      }

      const catMap = await Nexus.categories.getMap();
      const htmlBookmarks = Nexus.bookmarks.generateNetscapeBookmarksHtml(
        data.collections.bookmarks.filter((b) => !b.trashed),
        catMap,
        data.collections.bookmarkFolders || []
      );
      zip.file('bookmarks.html', htmlBookmarks);
      zip.file(
        'youtube.json',
        JSON.stringify(
          {
            exportedAt: data.exportedAt,
            videos: data.collections.videos,
            playlists: data.collections.playlists,
            channels: data.collections.channels || []
          },
          null,
          2
        )
      );
      zip.file(
        'README.txt',
        `${t('ie_readme_title')}: ${data.exportedAt}\nNotes: ${data.collections.notes.length}\nBookmarks: ${data.collections.bookmarks.length}\nVideos: ${data.collections.videos.length}\nPlaylists: ${data.collections.playlists.length}\nChannels: ${(data.collections.channels || []).length}\n`
      );

      const blob = await zip.generateAsync({ type: 'blob' });
      Nexus.utils.downloadFile(`nolest-archive-${dateStr}.zip`, blob, 'application/zip');
      await Nexus.db.setMeta('lastBackupAt', Nexus.utils.nowISO());
      await Nexus.db.logActivity('backup', 'exported', 'Complete ZIP archive', 'backup');
      Nexus.app.toast(t('ie_zip_downloaded'), 'success');
    },

    async exportYouTubeJson() {
      const [videos, playlists, channels] = await Promise.all([
        Nexus.db.getAll('videos', { includeTrashed: true }),
        Nexus.db.getAll('playlists', { includeTrashed: true }),
        Nexus.db.getAll('channels', { includeTrashed: true })
      ]);
      const payload = JSON.stringify(
        {
          app: 'nolestYouTube',
          exportedAt: Nexus.utils.nowISO(),
          videos,
          playlists,
          channels
        },
        null,
        2
      );
      Nexus.utils.downloadFile(
        `nolest-youtube-${new Date().toISOString().slice(0, 10)}.json`,
        payload,
        'application/json'
      );
      Nexus.app.toast(t('ie_yt_exported'), 'success');
    },

    /**
     * Validate and preview a full Nexus JSON backup before restoring
     */
    async handleFullJsonBackupFile(file) {
      let parsed;
      try {
        parsed = JSON.parse(await file.text());
      } catch {
        Nexus.app.toast(t('ie_invalid_json'), 'error');
        return;
      }

      const cols = parsed && parsed.collections;
      if (!cols || typeof cols !== 'object' || !Array.isArray(cols.notes || [])) {
        Nexus.app.toast(t('ie_unrecognized_backup'), 'error');
        return;
      }

      const nCount = (cols.notes || []).length;
      const bCount = (cols.bookmarks || []).length;
      const vCount = (cols.videos || []).length;
      const pCount = (cols.playlists || []).length;
      const chCount = (cols.channels || []).length;
      const cCount = (cols.categories || []).length;

      Nexus.app.openModal({
        title: t('ie_preview_title'),
        bodyHtml: `
          <p class="text-sm">${t('ie_validated', { version: parsed.schemaVersion || 1, date: Nexus.utils.escapeHtml(Nexus.utils.formatDateTime(parsed.exportedAt)) })}</p>
          <div class="list-stack mb-3">
            <div class="list-row" style="cursor:default;"><span>${t('nav_notes')}</span><strong>${nCount}</strong></div>
            <div class="list-row" style="cursor:default;"><span>${t('nav_bookmarks')}</span><strong>${bCount}</strong></div>
            <div class="list-row" style="cursor:default;"><span>${t('dash_kpi_videos')}</span><strong>${vCount}</strong></div>
            <div class="list-row" style="cursor:default;"><span>${t('dash_kpi_playlists')}</span><strong>${pCount}</strong></div>
            <div class="list-row" style="cursor:default;"><span>${t('nav_channels')}</span><strong>${chCount}</strong></div>
            <div class="list-row" style="cursor:default;"><span>${t('categories')}</span><strong>${cCount}</strong></div>
          </div>
          <div class="form-group">
            <label class="form-label">${t('ie_conflict')}</label>
            <select id="backup-restore-mode" class="select">
              <option value="merge">${t('ie_merge')}</option>
              <option value="skip">${t('ie_skip')}</option>
              <option value="replace">${t('ie_replace')}</option>
            </select>
          </div>
          <div id="backup-progress" class="text-sm text-muted" style="display:none;"></div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: t('ie_confirm_restore'),
            className: 'btn btn-primary',
            onClick: async () => {
              const mode = document.getElementById('backup-restore-mode').value;
              const prog = document.getElementById('backup-progress');
              prog.style.display = 'block';
              prog.textContent = t('ie_restoring');

              if (mode === 'replace') {
                await Nexus.db.clearAllData();
              }

              let imported = 0;
              let skipped = 0;
              const targetCols = [
                'categories',
                'bookmarkFolders',
                'notes',
                'bookmarks',
                'videos',
                'playlists',
                'channels',
                'tags',
                'settings'
              ];
              for (const col of targetCols) {
                const records = Array.isArray(cols[col]) ? cols[col] : [];
                for (const rec of records) {
                  if (!rec || !rec.id) continue;
                  const existing = await Nexus.db.getById(col, rec.id);
                  if (existing && mode === 'skip') {
                    skipped++;
                    continue;
                  }
                  await Nexus.db.save(col, { ...rec, _preserveTimestamps: true });
                  imported++;
                }
              }

              await Nexus.settings.load();
              await Nexus.db.logActivity('backup', 'restored', `${imported} records restored`, 'backup');
              Nexus.app.closeModal();
              await Nexus.app.refreshBadges();
              Nexus.app.toast(t('ie_restore_done', { imported, skipped }), 'success');
              if (Nexus.app.getCurrentView() === 'import-export') {
                await importExport.renderView(document.getElementById('view-container'));
              }
            }
          }
        ]
      });
    },

    /**
     * Parse Browser HTML Bookmarks (Chrome, Firefox, Edge, Brave, Opera) with preview & duplicate handling
     */
    async handleBrowserBookmarksHtmlFile(file) {
      const html = await file.text();
      const parsed = Nexus.bookmarks.parseNetscapeBookmarksHtml(html);
      if (!parsed.length) {
        Nexus.app.toast(t('ie_no_bm_html'), 'warning');
        return;
      }

      const existingBookmarks = await Nexus.bookmarks.getAll();
      const existingMap = new Map(
        existingBookmarks.map((b) => [Nexus.utils.canonicalUrlKey(b.url), b])
      );

      let dupCount = 0;
      const previewRows = parsed.map((item) => {
        const dup = existingMap.get(Nexus.utils.canonicalUrlKey(item.url));
        if (dup) dupCount++;
        return { ...item, isDuplicate: !!dup, existingRecord: dup || null };
      });

      const { escapeHtml } = Nexus.utils;
      Nexus.app.openModal({
        title: t('ie_preview_bm', { count: parsed.length }),
        size: 'lg',
        bodyHtml: `
          <div class="flex-between flex-wrap mb-2" style="gap:8px;">
            <span class="text-sm">
              ${t('ie_found_summary', { total: parsed.length, newCount: parsed.length - dupCount, dupCount })}
            </span>
            <select id="bm-import-dup-mode" class="select" style="width:auto;">
              <option value="skip">${t('ie_skip_dups')}</option>
              <option value="merge">${t('ie_merge_dups')}</option>
              <option value="keep">${t('ie_keep_all')}</option>
            </select>
          </div>

          <div style="max-height:360px; overflow-y:auto; border:1px solid var(--border); border-radius:var(--radius-sm);">
            <table style="width:100%; border-collapse:collapse; font-size:12.5px;">
              <thead>
                <tr style="background:var(--bg-app); text-align:left; border-bottom:1px solid var(--border);">
                  <th style="padding:8px 10px;">${t('ie_col_title')}</th>
                  <th style="padding:8px 10px;">${t('ie_col_domain')}</th>
                  <th style="padding:8px 10px;">${t('ie_col_folder')}</th>
                  <th style="padding:8px 10px;">${t('ie_col_status')}</th>
                </tr>
              </thead>
              <tbody>
                ${previewRows
                  .slice(0, 150)
                  .map(
                    (r) => `
                  <tr style="border-bottom:1px solid var(--border-subtle);">
                    <td style="padding:7px 10px; max-width:220px;" class="truncate">${escapeHtml(r.title)}</td>
                    <td style="padding:7px 10px;" class="text-muted">${escapeHtml(r.domain)}</td>
                    <td style="padding:7px 10px;">${r.folderNames.length ? escapeHtml(r.folderNames.join(' / ')) : '<span class="text-muted">—</span>'}</td>
                    <td style="padding:7px 10px;">
                      ${
                        r.isDuplicate
                          ? `<span class="badge" style="color:var(--warning);">${t('ie_duplicate')}</span>`
                          : `<span class="badge" style="color:var(--success);">${t('ie_new')}</span>`
                      }
                    </td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
            ${previewRows.length > 150 ? `<div class="text-xs text-muted" style="padding:8px 10px;">${t('ie_showing_first', { shown: 150, total: previewRows.length })}</div>` : ''}
          </div>
          <div id="bm-import-progress" class="text-sm mt-2" style="display:none;"></div>
        `,
        footerButtons: [
          { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
          {
            label: t('ie_confirm_import'),
            className: 'btn btn-primary',
            onClick: async () => {
              const dupMode = document.getElementById('bm-import-dup-mode').value;
              const prog = document.getElementById('bm-import-progress');
              prog.style.display = 'block';
              prog.textContent = t('ie_importing_bm');

              let added = 0;
              let merged = 0;
              let skipped = 0;

              for (const row of previewRows) {
                if (row.isDuplicate && dupMode === 'skip') {
                  skipped++;
                  continue;
                }

                // Rebuild the browser folder tree and keep categories in sync
                const folderId = await Nexus.bookmarks.ensureFolderPath(row.folderNames);
                const catIds = [];
                for (const fname of row.folderNames.slice(-2)) {
                  const cat = await Nexus.categories.ensureCategoryByName(fname);
                  if (cat) catIds.push(cat.id);
                }

                if (row.isDuplicate && dupMode === 'merge' && row.existingRecord) {
                  const mergedCats = [...new Set([...(row.existingRecord.categories || []), ...catIds])];
                  await Nexus.db.save('bookmarks', {
                    ...row.existingRecord,
                    title: row.title || row.existingRecord.title,
                    favicon: row.favicon || row.existingRecord.favicon,
                    folderId: row.existingRecord.folderId || folderId,
                    categories: mergedCats
                  });
                  merged++;
                } else {
                  await Nexus.db.save('bookmarks', {
                    title: row.title,
                    url: row.url,
                    domain: row.domain,
                    favicon: row.favicon,
                    description: row.folderNames.length ? `Folder: ${row.folderNames.join(' / ')}` : '',
                    folderId,
                    categories: catIds,
                    tags: ['imported'],
                    favorite: false,
                    pinned: false,
                    trashed: false,
                    createdAt: row.createdAt,
                    _preserveTimestamps: true
                  });
                  added++;
                }
              }

              await Nexus.db.logActivity(
                'bookmarks',
                'imported',
                `${added} added, ${merged} merged`,
                'bookmarks'
              );
              await Nexus.db.addNotification(
                t('notif_bm_imported_title'),
                t('notif_bm_imported_msg', { added, merged, skipped }),
                'success'
              );
              Nexus.app.closeModal();
              await Nexus.app.refreshBadges();
              Nexus.app.toast(t('ie_imported_summary', { added, merged, skipped }), 'success');
              if (Nexus.app.getCurrentView() === 'bookmarks') {
                await Nexus.bookmarks.renderView(document.getElementById('view-container'));
              } else if (Nexus.app.getCurrentView() === 'import-export') {
                await importExport.renderView(document.getElementById('view-container'));
              }
            }
          }
        ]
      });
    },

    async handleYouTubeImportTextOrJson(text) {
      const existingVideos = await Nexus.youtube.getAll();
      const existingIdSet = new Set(existingVideos.map((v) => v.videoId));
      let candidates = [];
      let playlistsToImport = [];
      let channelsToImport = [];

      // Try JSON first
      try {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          candidates = parsed;
        } else if (parsed && (Array.isArray(parsed.videos) || Array.isArray(parsed.channels))) {
          candidates = Array.isArray(parsed.videos) ? parsed.videos : [];
          if (Array.isArray(parsed.playlists)) playlistsToImport = parsed.playlists;
          if (Array.isArray(parsed.channels)) channelsToImport = parsed.channels;
        }
      } catch {
        // Parse line-by-line YouTube URLs
        const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        for (const line of lines) {
          const vid = Nexus.youtube.extractVideoId(line);
          if (vid) {
            candidates.push({
              videoId: vid,
              url: Nexus.youtube.buildWatchUrl(vid),
              title: `${t('qa_type_youtube')} (${vid})`
            });
          }
        }
      }

      if (!candidates.length && !playlistsToImport.length && !channelsToImport.length) {
        Nexus.app.toast(t('ie_no_yt'), 'warning');
        return;
      }

      let added = 0;
      let skipped = 0;
      for (const item of candidates) {
        const vid = item.videoId || Nexus.youtube.extractVideoId(item.url);
        if (!vid) continue;
        if (existingIdSet.has(vid)) {
          skipped++;
          continue;
        }
        existingIdSet.add(vid);
        await Nexus.db.save('videos', {
          ...item,
          videoId: vid,
          url: Nexus.youtube.buildWatchUrl(vid),
          thumbnail: item.thumbnail || Nexus.youtube.getThumbnailUrl(vid),
          title: item.title || `${t('qa_type_youtube')} (${vid})`,
          trashed: false
        });
        added++;
      }

      for (const pl of playlistsToImport) {
        if (pl && pl.title) {
          await Nexus.db.save('playlists', { ...pl, trashed: false });
        }
      }

      if (Nexus.channels) {
        for (const ch of channelsToImport) {
          if (!ch || !ch.url) continue;
          const parsedCh = Nexus.channels.parseChannelUrl(ch.url);
          const dup = await Nexus.channels.findDuplicate(parsedCh || { url: ch.url, channelKey: ch.channelKey });
          if (dup) {
            skipped++;
            continue;
          }
          await Nexus.db.save('channels', {
            ...ch,
            name: ch.name || ch.title || (parsedCh && parsedCh.suggestedName) || ch.url,
            title: ch.name || ch.title || (parsedCh && parsedCh.suggestedName) || ch.url,
            url: (parsedCh && parsedCh.url) || ch.url,
            handle: ch.handle || (parsedCh && parsedCh.handle) || '',
            channelKey: ch.channelKey || (parsedCh && parsedCh.channelKey) || '',
            trashed: false
          });
          added++;
        }
      }

      await Nexus.app.refreshBadges();
      await Nexus.db.logActivity('videos', 'imported', `${added} YouTube video(s)`, 'videos');
      Nexus.app.toast(t('ie_yt_import_summary', { added, skipped }), 'success');
    },

    async renderView(container, opts = {}) {
      if (opts && opts.tab) activeTab = opts.tab;
      const lastBackup = await Nexus.db.getMeta('lastBackupAt');
      const [notes, bookmarks, videos, playlists] = await Promise.all([
        Nexus.db.getAll('notes'),
        Nexus.db.getAll('bookmarks'),
        Nexus.db.getAll('videos'),
        Nexus.db.getAll('playlists')
      ]);

      const { escapeHtml, formatDateTime } = Nexus.utils;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-arrow-right-arrow-left text-muted" style="margin-inline-end:8px;"></i>${t('ie_title')}</h1>
            <p>${t('ie_subtitle')}</p>
          </div>
          <div class="toolbar-group">
            <span class="badge"><i class="fa-solid fa-shield-halved"></i> ${t('ie_last_backup', { time: lastBackup ? escapeHtml(formatDateTime(lastBackup)) : t('ie_never') })}</span>
            <button class="btn btn-primary btn-sm" id="ie-quick-backup"><i class="fa-solid fa-download"></i> ${t('ie_backup_now')}</button>
          </div>
        </div>

        <div class="dashboard-grid" style="grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));">
          <!-- Export Section -->
          <div class="card">
            <div class="section-header">
              <h3><i class="fa-solid fa-file-export"></i> ${t('ie_export_data')}</h3>
            </div>
            <div class="list-stack">
              <div class="list-row" id="ie-exp-json">
                <div>
                  <strong>${t('ie_json_title')}</strong>
                  <div class="text-xs text-muted">${t('ie_json_desc')}</div>
                </div>
                <button class="btn btn-primary btn-xs"><i class="fa-solid fa-download"></i> JSON</button>
              </div>
              <div class="list-row" id="ie-exp-zip">
                <div>
                  <strong>${t('ie_zip_title')}</strong>
                  <div class="text-xs text-muted">${t('ie_zip_desc')}</div>
                </div>
                <button class="btn btn-xs"><i class="fa-solid fa-file-zipper"></i> ZIP</button>
              </div>
              <div class="list-row" id="ie-exp-notes">
                <div>
                  <strong>${t('ie_notes_title')}</strong>
                  <div class="text-xs text-muted">${t('ie_notes_desc', { count: notes.length })}</div>
                </div>
                <button class="btn btn-xs"><i class="fa-solid fa-file-lines"></i> .TXT ZIP</button>
              </div>
              <div class="list-row" id="ie-exp-bm-html">
                <div>
                  <strong>${t('ie_bm_html_title')}</strong>
                  <div class="text-xs text-muted">${t('ie_bm_html_desc', { count: bookmarks.length })}</div>
                </div>
                <button class="btn btn-xs"><i class="fa-solid fa-code"></i> HTML</button>
              </div>
              <div class="list-row" id="ie-exp-bm-json">
                <div>
                  <strong>${t('ie_bm_json_title')}</strong>
                  <div class="text-xs text-muted">${t('ie_bm_json_desc')}</div>
                </div>
                <button class="btn btn-xs"><i class="fa-solid fa-brackets-curly"></i> JSON</button>
              </div>
              <div class="list-row" id="ie-exp-yt">
                <div>
                  <strong>${t('ie_yt_title')}</strong>
                  <div class="text-xs text-muted">${t('ie_yt_desc', { videos: videos.length, playlists: playlists.length })}</div>
                </div>
                <button class="btn btn-xs"><i class="fa-brands fa-youtube"></i> JSON</button>
              </div>
            </div>
          </div>

          <!-- Import Section -->
          <div class="card">
            <div class="section-header">
              <h3><i class="fa-solid fa-file-import"></i> ${t('ie_import_restore')}</h3>
            </div>

            <div class="dropzone mb-3" id="ie-universal-dropzone">
              <i class="fa-solid fa-cloud-arrow-up" style="font-size:28px; color:var(--accent); margin-bottom:8px;"></i>
              <div style="font-weight:600;">${t('ie_drop_title')}</div>
              <div class="text-xs text-muted mt-1">${t('ie_drop_sub')}</div>
              <input type="file" id="ie-universal-file" accept=".json,.html,.htm,.md,.markdown,.txt" multiple hidden />
            </div>

            <div class="list-stack">
              <div class="list-row" id="ie-imp-backup-btn">
                <div>
                  <strong>${t('ie_restore_json')}</strong>
                  <div class="text-xs text-muted">${t('ie_restore_json_desc')}</div>
                </div>
                <span class="badge">JSON</span>
              </div>
              <div class="list-row" id="ie-imp-bm-html-btn">
                <div>
                  <strong>${t('ie_imp_bm')}</strong>
                  <div class="text-xs text-muted">${t('ie_imp_bm_desc')}</div>
                </div>
                <span class="badge">HTML</span>
              </div>
              <div class="list-row" id="ie-imp-md-btn">
                <div>
                  <strong>${t('ie_imp_notes')}</strong>
                  <div class="text-xs text-muted">${t('ie_imp_notes_desc')}</div>
                </div>
                <span class="badge">.TXT</span>
              </div>
            </div>

            <input type="file" id="ie-file-backup" accept=".json" hidden />
            <input type="file" id="ie-file-bm-html" accept=".html,.htm" hidden />
            <input type="file" id="ie-file-md" accept=".md,.markdown,.txt" multiple hidden />
          </div>
        </div>

        <!-- YouTube URL List / JSON Paste Importer -->
        <div class="card mt-3">
          <div class="section-header">
            <h3><i class="fa-brands fa-youtube" style="color:#ef4444;"></i> ${t('ie_yt_batch_title')}</h3>
          </div>
          <p class="text-sm text-muted">${t('ie_yt_batch_desc')}</p>
          <textarea id="ie-yt-paste-input" class="textarea" placeholder="https://www.youtube.com/watch?v=dQw4w9WgXcQ&#10;https://youtu.be/jNQXAC9IVRw"></textarea>
          <div class="flex-between mt-2">
            <button class="btn btn-sm" id="ie-yt-file-btn"><i class="fa-solid fa-file-import"></i> ${t('ie_yt_load_file')}</button>
            <input type="file" id="ie-yt-file-input" accept=".json,.txt" hidden />
            <button class="btn btn-primary btn-sm" id="ie-yt-import-run"><i class="fa-solid fa-plus"></i> ${t('ie_yt_import_btn')}</button>
          </div>
        </div>
      `;

      // Bind Export buttons
      document.getElementById('ie-quick-backup').addEventListener('click', () => importExport.exportFullBackupJson());
      document.getElementById('ie-exp-json').addEventListener('click', () => importExport.exportFullBackupJson());
      document.getElementById('ie-exp-zip').addEventListener('click', () => importExport.exportAllZipArchive());
      document.getElementById('ie-exp-notes').addEventListener('click', () => Nexus.notes.exportNotesZip(notes));
      document.getElementById('ie-exp-bm-html').addEventListener('click', async () => {
        const [catMap, allFolders] = await Promise.all([
          Nexus.categories.getMap(),
          Nexus.bookmarks.getAllFolders()
        ]);
        const html = Nexus.bookmarks.generateNetscapeBookmarksHtml(bookmarks, catMap, allFolders);
        Nexus.utils.downloadFile(`nolest-bookmarks-${new Date().toISOString().slice(0, 10)}.html`, html, 'text/html');
        Nexus.app.toast(t('ie_bm_html_exported'), 'success');
      });
      document.getElementById('ie-exp-bm-json').addEventListener('click', () => {
        Nexus.utils.downloadFile(
          `nolest-bookmarks-${new Date().toISOString().slice(0, 10)}.json`,
          JSON.stringify({ app: 'nolestBookmarks', bookmarks }, null, 2),
          'application/json'
        );
        Nexus.app.toast(t('ie_bm_json_exported'), 'success');
      });
      document.getElementById('ie-exp-yt').addEventListener('click', () => importExport.exportYouTubeJson());

      // Route uploaded files by extension
      const routeFiles = async (fileList) => {
        const files = Array.from(fileList || []);
        if (!files.length) return;
        const mdBatch = [];
        for (const f of files) {
          const name = f.name.toLowerCase();
          if (name.endsWith('.json')) {
            const text = await f.text();
            try {
              const p = JSON.parse(text);
              if ((p.app === 'nolestBookmarks' || p.app === 'NexusBookmarks') && Array.isArray(p.bookmarks)) {
                let added = 0;
                for (const b of p.bookmarks) {
                  const dup = await Nexus.bookmarks.findDuplicateByUrl(b.url);
                  if (!dup) {
                    await Nexus.db.save('bookmarks', { ...b, trashed: false });
                    added++;
                  }
                }
                await Nexus.app.refreshBadges();
                Nexus.app.toast(t('ie_imported_json_bm', { count: added }), 'success');
              } else if (p.app === 'nolestYouTube' || p.app === 'NexusYouTube' || (Array.isArray(p.videos) && !p.collections)) {
                await importExport.handleYouTubeImportTextOrJson(text);
              } else {
                await importExport.handleFullJsonBackupFile(f);
              }
            } catch {
              Nexus.app.toast(t('ie_invalid_json_named', { name: f.name }), 'error');
            }
          } else if (name.endsWith('.html') || name.endsWith('.htm')) {
            await importExport.handleBrowserBookmarksHtmlFile(f);
          } else if (/\.(md|markdown|txt)$/i.test(name)) {
            mdBatch.push(f);
          }
        }
        if (mdBatch.length) {
          await Nexus.notes.importMarkdownFiles(mdBatch);
        }
      };

      const dropzone = document.getElementById('ie-universal-dropzone');
      const universalInput = document.getElementById('ie-universal-file');
      dropzone.addEventListener('click', () => universalInput.click());
      universalInput.addEventListener('change', (e) => {
        routeFiles(e.target.files);
        e.target.value = '';
      });
      dropzone.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('drag-active');
      });
      dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-active'));
      dropzone.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('drag-active');
        routeFiles(e.dataTransfer.files);
      });

      const fBackup = document.getElementById('ie-file-backup');
      const fBmHtml = document.getElementById('ie-file-bm-html');
      const fMd = document.getElementById('ie-file-md');

      document.getElementById('ie-imp-backup-btn').addEventListener('click', () => fBackup.click());
      document.getElementById('ie-imp-bm-html-btn').addEventListener('click', () => fBmHtml.click());
      document.getElementById('ie-imp-md-btn').addEventListener('click', () => fMd.click());

      fBackup.addEventListener('change', (e) => {
        if (e.target.files[0]) routeFiles([e.target.files[0]]);
        e.target.value = '';
      });
      fBmHtml.addEventListener('change', (e) => {
        if (e.target.files[0]) importExport.handleBrowserBookmarksHtmlFile(e.target.files[0]);
        e.target.value = '';
      });
      fMd.addEventListener('change', (e) => {
        if (e.target.files.length) Nexus.notes.importMarkdownFiles(Array.from(e.target.files));
        e.target.value = '';
      });

      const ytFileInput = document.getElementById('ie-yt-file-input');
      document.getElementById('ie-yt-file-btn').addEventListener('click', () => ytFileInput.click());
      ytFileInput.addEventListener('change', async (e) => {
        if (e.target.files[0]) {
          document.getElementById('ie-yt-paste-input').value = await e.target.files[0].text();
        }
        e.target.value = '';
      });

      document.getElementById('ie-yt-import-run').addEventListener('click', async () => {
        const text = document.getElementById('ie-yt-paste-input').value.trim();
        if (!text) {
          Nexus.app.toast(t('ie_paste_yt_first'), 'warning');
          return;
        }
        await importExport.handleYouTubeImportTextOrJson(text);
        await importExport.renderView(container);
      });
    }
  };

  Nexus.importExport = importExport;
})(window);
