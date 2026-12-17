/**
 * Nexus Notes Manager (simple plain-text editor)
 * A distraction-free notes workspace with automatic local saving,
 * categories, tags, pinning, favorites, trash, text export and ZIP export.
 *
 * Notes are stored as plain text. Legacy Markdown notes are converted once by
 * the database schema migration so no Markdown syntax is shown in the editor.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  let activeNoteId = null;
  let isFocusMode = false;
  let filterMode = 'active'; // 'active' | 'favorites' | 'pinned' | 'archived' | 'all'
  let filterCategory = 'all';
  let sortBy = 'updatedAt'; // 'updatedAt' | 'createdAt' | 'title'
  let listSearch = '';
  let selectMode = false;
  const selectedIds = new Set();

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  function computeStats(text) {
    const clean = (text || '').trim();
    const words = clean ? clean.split(/\s+/).length : 0;
    const chars = (text || '').length;
    const minutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
    return { words, chars, minutes };
  }

  function slugify(value) {
    return String(value || 'note')
      .toLowerCase()
      .replace(/[^a-z0-9\u0600-\u06ff]+/g, '-')
      .replace(/^-|-$/g, '');
  }

  const notes = {
    computeStats,

    async getAll() {
      return await Nexus.db.getAll('notes');
    },

    async createNote(overrides = {}) {
      const created = await Nexus.db.save('notes', {
        title: overrides.title || t('common_untitled_note'),
        description: overrides.description || '',
        content: overrides.content || '',
        format: 'plain',
        categories: Array.isArray(overrides.categories) ? overrides.categories : [],
        tags: Array.isArray(overrides.tags) ? overrides.tags : [],
        favorite: !!overrides.favorite,
        pinned: !!overrides.pinned,
        archived: !!overrides.archived,
        trashed: false,
        trashedAt: null
      });
      activeNoteId = created.id;
      await Nexus.db.logActivity('notes', 'created', created.title, created.id);
      await Nexus.app.refreshBadges();
      return created;
    },

    async duplicateNote(id) {
      const orig = await Nexus.db.getById('notes', id);
      if (!orig) return null;
      const copy = await Nexus.db.save('notes', {
        title: t('notes_copy_suffix', { title: orig.title || t('common_untitled_note') }),
        description: orig.description || '',
        content: orig.content || '',
        format: 'plain',
        categories: [...(orig.categories || [])],
        tags: [...(orig.tags || [])],
        favorite: false,
        pinned: false,
        archived: false,
        trashed: false
      });
      activeNoteId = copy.id;
      await Nexus.db.logActivity('notes', 'duplicated', copy.title, copy.id);
      await Nexus.app.refreshBadges();
      Nexus.app.toast(t('notes_duplicated_toast'), 'success');
      return copy;
    },

    exportSingleNote(note) {
      const slug = slugify(note.title || 'note');
      const content = note.content || '';
      Nexus.utils.downloadFile(`${slug || 'note'}.txt`, content, 'text/plain;charset=utf-8');
      Nexus.app.toast(t('notes_exported_single', { title: note.title || t('note') }), 'success');
    },

    // Backwards-compatible alias for callers from older builds.
    exportSingleMarkdown(note) {
      notes.exportSingleNote(note);
    },

    async exportNotesZip(noteList) {
      if (!noteList.length) {
        Nexus.app.toast(t('notes_no_export'), 'warning');
        return;
      }
      if (!global.JSZip) {
        // Graceful fallback without JSZip: one combined text file.
        const bundle = noteList
          .map((n) => `${n.title}\n${'='.repeat(40)}\n${n.content || ''}`)
          .join('\n\n\n');
        Nexus.utils.downloadFile(
          `nolest-notes-${new Date().toISOString().slice(0, 10)}.txt`,
          bundle,
          'text/plain;charset=utf-8'
        );
        Nexus.app.toast(t('notes_zip_fallback'), 'info');
        return;
      }

      const zip = new global.JSZip();
      const usedNames = new Set();
      for (const n of noteList) {
        let base = slugify(n.title || 'note') || 'note';
        let filename = `${base}.txt`;
        let counter = 2;
        while (usedNames.has(filename)) {
          filename = `${base}-${counter++}.txt`;
        }
        usedNames.add(filename);
        zip.file(filename, n.content || '');
      }
      const blob = await zip.generateAsync({ type: 'blob' });
      Nexus.utils.downloadFile(
        `nolest-notes-${new Date().toISOString().slice(0, 10)}.zip`,
        blob,
        'application/zip'
      );
      await Nexus.db.logActivity('notes', 'exported', `${noteList.length} notes (ZIP)`, 'notes');
      Nexus.app.toast(t('notes_exported_zip', { count: noteList.length }), 'success');
    },

    async importMarkdownFiles(files) {
      let count = 0;
      for (const file of files) {
        let text = await file.text();
        let title = file.name.replace(/\.(md|markdown|txt)$/i, '');
        // Keep the first heading as a nicer title when importing Markdown files.
        const headingMatch = text.match(/^#\s+(.+)$/m);
        if (headingMatch && headingMatch[1]) {
          title = headingMatch[1].trim();
        }
        if (/\.(md|markdown)$/i.test(file.name) || Nexus.utils.looksLikeMarkdown(text)) {
          text = Nexus.utils.markdownToPlainText(text);
        }
        const created = await Nexus.db.save('notes', {
          title,
          description: t('notes_imported_desc', { file: file.name }),
          content: text,
          format: 'plain',
          categories: [],
          tags: ['imported'],
          favorite: false,
          pinned: false,
          archived: false,
          trashed: false
        });
        activeNoteId = created.id;
        count++;
      }
      if (count > 0) {
        await Nexus.db.logActivity('notes', 'imported', `${count} note(s)`, 'notes');
        await Nexus.app.refreshBadges();
        Nexus.app.toast(t('notes_imported_toast', { count }), 'success');
      }
      return count;
    },

    openNoteById(id) {
      activeNoteId = id;
      Nexus.app.navigate('notes');
    },

    async renderView(container, openId = null) {
      if (openId) activeNoteId = openId;

      const [allNotes, catList, catMap] = await Promise.all([
        notes.getAll(),
        Nexus.categories.getAll(),
        Nexus.categories.getMap()
      ]);
      if (filterCategory !== 'all' && !catList.some((c) => c.id === filterCategory)) {
        filterCategory = 'all';
      }

      const { escapeHtml, formatRelative } = Nexus.utils;

      let filtered = allNotes.filter((n) => {
        if (filterMode === 'active' && n.archived) return false;
        if (filterMode === 'archived' && !n.archived) return false;
        if (filterMode === 'favorites' && (!n.favorite || n.archived)) return false;
        if (filterMode === 'pinned' && (!n.pinned || n.archived)) return false;

        if (filterCategory !== 'all') {
          if (!Array.isArray(n.categories) || !n.categories.includes(filterCategory)) return false;
        }

        if (listSearch.trim()) {
          const q = listSearch.trim().toLowerCase();
          const hay = `${n.title || ''} ${n.description || ''} ${n.content || ''} ${(n.tags || []).join(' ')}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      // Pinned notes first unless sorting alphabetically.
      filtered.sort((a, b) => {
        if (sortBy !== 'title') {
          if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        }
        if (sortBy === 'title') {
          return (a.title || '').localeCompare(b.title || '');
        }
        if (sortBy === 'createdAt') {
          return Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0);
        }
        return Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0);
      });

      let activeNote = allNotes.find((n) => n.id === activeNoteId) || filtered[0] || null;
      if (activeNote) activeNoteId = activeNote.id;

      const recentlyEdited = [...allNotes]
        .filter((n) => !n.archived)
        .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0))
        .slice(0, 4);

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-file-lines text-muted" style="margin-inline-end:8px;"></i>${t('notes_title')}</h1>
            <p>${t('notes_subtitle', { count: allNotes.length })}</p>
          </div>
          <div class="toolbar-group">
            <button type="button" id="notes-select-toggle" class="btn btn-sm ${selectMode ? 'btn-primary' : ''}"><i class="fa-regular fa-square-check"></i> ${t('bulk_select')}</button>
            <button class="btn btn-sm" id="notes-import-btn"><i class="fa-solid fa-file-import"></i> ${t('notes_import_md')}</button>
            <input type="file" id="notes-import-input" accept=".txt,.md,.markdown" multiple hidden />
            <button class="btn btn-sm" id="notes-export-zip-btn"><i class="fa-solid fa-file-zipper"></i> ${t('notes_export_zip')}</button>
            <button class="btn btn-primary btn-sm" id="notes-new-btn"><i class="fa-solid fa-plus"></i> ${t('notes_new')}</button>
          </div>
        </div>

        ${
          selectMode
            ? Nexus.app.renderBulkBarHtml({
                selectedCount: filtered.filter((n) => selectedIds.has(n.id)).length,
                totalCount: filtered.length,
                prefix: 'notes'
              })
            : ''
        }

        ${
          recentlyEdited.length > 0
            ? `
          <div class="flex-center flex-wrap mb-2" style="gap:6px;">
            <span class="text-xs text-muted" style="font-weight:600;"><i class="fa-regular fa-clock"></i> ${t('notes_recent')}</span>
            ${recentlyEdited
              .map(
                (r) => `
              <button class="btn btn-xs ${activeNote && activeNote.id === r.id ? 'btn-primary' : ''}" data-quick-note="${escapeHtml(r.id)}">
                ${escapeHtml((r.title || t('common_untitled_note')).slice(0, 26))}
              </button>
            `
              )
              .join('')}
          </div>
        `
            : ''
        }

        <div class="notes-workspace">
          <!-- Notes List Pane -->
          <div class="notes-list-pane" id="notes-drop-target">
            <div class="notes-list-header">
              <div class="search-input-wrap" style="height:32px;">
                <i class="fa-solid fa-magnifying-glass"></i>
                <input type="text" id="notes-search-input" placeholder="${t('notes_search')}" value="${escapeHtml(listSearch)}" />
              </div>
              <div class="flex-between" style="gap:6px;">
                <select id="notes-filter-select" class="select" style="padding:4px 8px; font-size:12px;">
                  <option value="active" ${filterMode === 'active' ? 'selected' : ''}>${t('active')}</option>
                  <option value="pinned" ${filterMode === 'pinned' ? 'selected' : ''}>${t('pinned')}</option>
                  <option value="favorites" ${filterMode === 'favorites' ? 'selected' : ''}>${t('favorites')}</option>
                  <option value="archived" ${filterMode === 'archived' ? 'selected' : ''}>${t('archived')}</option>
                  <option value="all" ${filterMode === 'all' ? 'selected' : ''}>${t('notes_all')}</option>
                </select>
                <select id="notes-sort-select" class="select" style="padding:4px 8px; font-size:12px;">
                  <option value="updatedAt" ${sortBy === 'updatedAt' ? 'selected' : ''}>${t('notes_sort_modified')}</option>
                  <option value="createdAt" ${sortBy === 'createdAt' ? 'selected' : ''}>${t('notes_sort_created')}</option>
                  <option value="title" ${sortBy === 'title' ? 'selected' : ''}>${t('notes_sort_title')}</option>
                </select>
              </div>
              <select id="notes-cat-select" class="select" style="padding:4px 8px; font-size:12px;">
                <option value="all" ${filterCategory === 'all' ? 'selected' : ''}>${t('all_categories')}</option>
                ${catList
                  .map(
                    (c) =>
                      `<option value="${escapeHtml(c.id)}" ${filterCategory === c.id ? 'selected' : ''}>${escapeHtml(c.name)}</option>`
                  )
                  .join('')}
              </select>
            </div>

            <div class="notes-list-scroll ${selectMode ? 'is-select-mode' : ''}">
              ${
                filtered.length === 0
                  ? `<div style="padding:24px 12px; text-align:center;" class="text-muted text-sm">${t('notes_empty_match')}<br/><button class="btn btn-xs btn-primary mt-2" id="notes-empty-create">${t('notes_create')}</button></div>`
                  : filtered
                      .map((n) => {
                        const isSel = activeNote && activeNote.id === n.id;
                        const excerpt = (n.description || n.content || '')
                          .replace(/\s+/g, ' ')
                          .trim()
                          .slice(0, 95);
                        return `
                          <div class="note-list-card ${isSel ? 'active' : ''} ${selectMode && selectedIds.has(n.id) ? 'is-selected' : ''}" data-note-id="${escapeHtml(n.id)}">
                            <div class="note-list-title">
                              <span class="flex-center truncate" style="gap:6px; min-width:0;">
                                ${
                                  selectMode
                                    ? `<input type="checkbox" class="select-inline-check" data-note-check="${escapeHtml(n.id)}" ${selectedIds.has(n.id) ? 'checked' : ''} />`
                                    : ''
                                }
                                <span class="truncate">${escapeHtml(n.title || t('common_untitled_note'))}</span>
                              </span>
                              <span class="flex-center" style="gap:4px; flex-shrink:0;">
                                ${n.pinned ? `<i class="fa-solid fa-thumbtack text-xs" style="color:var(--accent);" title="${t('common_pinned')}"></i>` : ''}
                                ${n.favorite ? `<i class="fa-solid fa-star text-xs" style="color:var(--warning);" title="${t('common_favorite')}"></i>` : ''}
                                ${n.archived ? `<i class="fa-solid fa-box-archive text-xs text-muted" title="${t('archived')}"></i>` : ''}
                              </span>
                            </div>
                            <div class="note-list-excerpt">${escapeHtml(excerpt || t('common_empty_note'))}</div>
                            <div class="note-list-meta">
                              <span>${escapeHtml(formatRelative(n.updatedAt))}</span>
                              ${(n.tags || []).slice(0, 2).map((tag) => `<span class="tag-chip">#${escapeHtml(tag)}</span>`).join('')}
                            </div>
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>
          </div>

          <!-- Simple Editor Pane -->
          <div class="notes-editor-pane ${isFocusMode ? 'fullscreen' : ''}" id="notes-editor-pane">
            ${
              !activeNote
                ? `
              <div class="empty-state" style="margin:auto; border:none;">
                <div class="empty-state-icon"><i class="fa-solid fa-pen-nib"></i></div>
                <h3>${t('notes_center_title')}</h3>
                <p>${t('notes_center_desc')}</p>
                <button class="btn btn-primary btn-sm" id="notes-center-create"><i class="fa-solid fa-plus"></i> ${t('notes_center_btn')}</button>
              </div>
            `
                : notes._renderEditorHtml(activeNote, catMap)
            }
          </div>
        </div>
      `;

      // Bind outer list & toolbar controls
      const notesSelectToggle = document.getElementById('notes-select-toggle');
      if (notesSelectToggle) {
        notesSelectToggle.addEventListener('click', () => {
          selectMode = !selectMode;
          if (!selectMode) selectedIds.clear();
          notes.renderView(container);
        });
      }

      if (selectMode) {
        Nexus.app.bindBulkBar({
          prefix: 'notes',
          visibleIds: filtered.map((n) => n.id),
          selectedSet: selectedIds,
          onChange: (keepMode) => {
            if (keepMode === false) selectMode = false;
            notes.renderView(container);
          },
          onDelete: async (ids) => {
            if (ids.includes(activeNoteId)) activeNoteId = null;
            selectedIds.clear();
            selectMode = false;
            await Nexus.app.bulkTrash('notes', ids, () => {
              if (Nexus.app.getCurrentView() === 'notes') notes.renderView(container);
            });
          }
        });

        container.querySelectorAll('[data-note-check]').forEach((cb) => {
          cb.addEventListener('click', (e) => e.stopPropagation());
          cb.addEventListener('change', (e) => {
            e.stopPropagation();
            const id = cb.dataset.noteCheck;
            if (cb.checked) selectedIds.add(id);
            else selectedIds.delete(id);
            notes.renderView(container);
          });
        });
      }

      document.getElementById('notes-new-btn').addEventListener('click', async () => {
        await notes.createNote();
        await notes.renderView(container);
      });

      const emptyCreate = document.getElementById('notes-empty-create');
      if (emptyCreate) {
        emptyCreate.addEventListener('click', async () => {
          await notes.createNote();
          await notes.renderView(container);
        });
      }
      const centerCreate = document.getElementById('notes-center-create');
      if (centerCreate) {
        centerCreate.addEventListener('click', async () => {
          await notes.createNote();
          await notes.renderView(container);
        });
      }

      document.getElementById('notes-export-zip-btn').addEventListener('click', () => {
        notes.exportNotesZip(filtered.length ? filtered : allNotes);
      });

      const importInput = document.getElementById('notes-import-input');
      document.getElementById('notes-import-btn').addEventListener('click', () => importInput.click());
      importInput.addEventListener('change', async (e) => {
        if (e.target.files.length) {
          await notes.importMarkdownFiles(Array.from(e.target.files));
          await notes.renderView(container);
        }
        e.target.value = '';
      });

      // Drag and drop text files onto the notes list.
      const dropTarget = document.getElementById('notes-drop-target');
      dropTarget.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropTarget.style.borderColor = 'var(--accent)';
      });
      dropTarget.addEventListener('dragleave', () => {
        dropTarget.style.borderColor = '';
      });
      dropTarget.addEventListener('drop', async (e) => {
        e.preventDefault();
        dropTarget.style.borderColor = '';
        const textFiles = Array.from(e.dataTransfer.files || []).filter((f) =>
          /\.(txt|md|markdown)$/i.test(f.name)
        );
        if (textFiles.length) {
          await notes.importMarkdownFiles(textFiles);
          await notes.renderView(container);
        }
      });

      const searchInput = document.getElementById('notes-search-input');
      searchInput.addEventListener(
        'input',
        Nexus.utils.debounce(async (e) => {
          listSearch = e.target.value;
          await notes.renderView(container);
          const restored = document.getElementById('notes-search-input');
          if (restored) {
            restored.focus();
            restored.setSelectionRange(listSearch.length, listSearch.length);
          }
        }, 180)
      );

      document.getElementById('notes-filter-select').addEventListener('change', async (e) => {
        filterMode = e.target.value;
        await notes.renderView(container);
      });
      document.getElementById('notes-sort-select').addEventListener('change', async (e) => {
        sortBy = e.target.value;
        await notes.renderView(container);
      });
      document.getElementById('notes-cat-select').addEventListener('change', async (e) => {
        filterCategory = e.target.value;
        await notes.renderView(container);
      });

      container.querySelectorAll('[data-note-id]').forEach((card) => {
        card.addEventListener('click', async (e) => {
          if (selectMode) {
            if (e.target.closest('input[type="checkbox"]')) return;
            const id = card.dataset.noteId;
            if (selectedIds.has(id)) selectedIds.delete(id);
            else selectedIds.add(id);
            await notes.renderView(container);
            return;
          }
          activeNoteId = card.dataset.noteId;
          await notes.renderView(container);
        });
      });

      container.querySelectorAll('[data-quick-note]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          activeNoteId = btn.dataset.quickNote;
          await notes.renderView(container);
        });
      });

      if (activeNote) {
        notes._bindEditor(container, activeNote);
      }
    },

    _renderEditorHtml(note, catMap) {
      const { escapeHtml } = Nexus.utils;
      const stats = computeStats(note.content);

      return `
        <div class="editor-topbar">
          <span id="note-save-status" class="badge"><i class="fa-solid fa-check text-muted"></i> ${t('saved')}</span>

          <div class="flex-center flex-wrap" style="gap:6px;">
            <button class="icon-btn ${note.favorite ? 'active' : ''}" id="note-fav-btn" title="${t('notes_fav_title')}" style="width:30px;height:30px;">
              <i class="fa-${note.favorite ? 'solid' : 'regular'} fa-star"></i>
            </button>
            <button class="icon-btn ${note.pinned ? 'active' : ''}" id="note-pin-btn" title="${t(note.pinned ? 'notes_unpin_title' : 'notes_pin_title')}" style="width:30px;height:30px;">
              <i class="fa-solid fa-thumbtack"></i>
            </button>
            <button class="icon-btn ${note.archived ? 'active' : ''}" id="note-archive-btn" title="${t(note.archived ? 'notes_unarchive_title' : 'notes_archive_title')}" style="width:30px;height:30px;">
              <i class="fa-solid fa-box-archive"></i>
            </button>
            <button class="icon-btn" id="note-duplicate-btn" title="${t('notes_duplicate_title')}" style="width:30px;height:30px;">
              <i class="fa-regular fa-copy"></i>
            </button>
            <button class="icon-btn" id="note-export-md-btn" title="${t('notes_export_title')}" style="width:30px;height:30px;">
              <i class="fa-solid fa-download"></i>
            </button>
            <button class="icon-btn ${isFocusMode ? 'active' : ''}" id="note-fullscreen-btn" title="${t(isFocusMode ? 'notes_exit_focus_title' : 'notes_focus_title')}" style="width:30px;height:30px;">
              <i class="fa-solid fa-${isFocusMode ? 'compress' : 'expand'}"></i>
            </button>
            <button class="icon-btn" id="note-delete-btn" title="${t('notes_delete_title')}" style="width:30px;height:30px; color:var(--danger);">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>
        </div>

        <div class="editor-meta-bar">
          <input type="text" id="note-title-input" class="editor-title-input" value="${escapeHtml(note.title || '')}" placeholder="${t('notes_title_ph')}" />
          <input type="text" id="note-desc-input" class="editor-desc-input" value="${escapeHtml(note.description || '')}" placeholder="${t('notes_desc_ph')}" />
          <div class="flex-between flex-wrap" style="gap:8px;">
            <div class="flex-center flex-wrap" style="gap:6px;">
              <button class="btn btn-xs" id="note-cats-btn"><i class="fa-solid fa-layer-group"></i> ${t('notes_cats_btn')}</button>
              <div id="note-cats-badges" class="flex-center flex-wrap" style="gap:5px;">
                ${Nexus.categories.renderBadges(note.categories, catMap)}
              </div>
            </div>
            <div class="flex-center" style="gap:6px; min-width:200px;">
              <i class="fa-solid fa-hashtag text-muted text-xs"></i>
              <input type="text" id="note-tags-input" class="input" style="padding:4px 8px; font-size:12px;" value="${escapeHtml((note.tags || []).join(', '))}" placeholder="${t('notes_tags_ph')}" />
            </div>
          </div>
        </div>

        <div class="simple-editor-area">
          <textarea id="note-content-textarea" class="simple-editor-textarea" placeholder="${t('notes_content_ph')}">${escapeHtml(note.content || '')}</textarea>
        </div>

        <div class="editor-statusbar">
          <span id="note-word-stats">${t('notes_stats', stats)}</span>
          <span>${t('notes_created_updated', {
            created: Nexus.utils.formatDate(note.createdAt),
            updated: Nexus.utils.formatRelative(note.updatedAt)
          })}</span>
        </div>
      `;
    },

    _bindEditor(container, note) {
      const textarea = document.getElementById('note-content-textarea');
      const titleInput = document.getElementById('note-title-input');
      const descInput = document.getElementById('note-desc-input');
      const tagsInput = document.getElementById('note-tags-input');
      const saveStatus = document.getElementById('note-save-status');
      const wordStatsEl = document.getElementById('note-word-stats');

      let latestNote = { ...note };

      const snapshot = () => ({
        ...latestNote,
        title: titleInput.value.trim() || t('common_untitled_note'),
        description: descInput.value.trim(),
        content: textarea.value,
        tags: Nexus.utils.parseTagsInput(tagsInput.value)
      });

      const persistChanges = Nexus.utils.debounce(async () => {
        latestNote = await Nexus.db.save('notes', snapshot());
        if (saveStatus) {
          saveStatus.innerHTML = `<i class="fa-solid fa-check" style="color:var(--success);"></i> ${t('saved')}`;
        }
        // Update the sidebar card title & excerpt live without losing focus.
        const listCard = container.querySelector(`.note-list-card[data-note-id="${latestNote.id}"]`);
        if (listCard) {
          const titleEl = listCard.querySelector('.note-list-title .truncate');
          const excerptEl = listCard.querySelector('.note-list-excerpt');
          if (titleEl) titleEl.textContent = latestNote.title;
          if (excerptEl) {
            excerptEl.textContent = (latestNote.description || latestNote.content || '')
              .replace(/\s+/g, ' ')
              .slice(0, 95);
          }
        }
      }, 280);

      const triggerAutoSave = () => {
        if (saveStatus) {
          saveStatus.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('saving')}`;
        }
        const stats = computeStats(textarea.value);
        if (wordStatsEl) {
          wordStatsEl.textContent = t('notes_stats', stats);
        }
        persistChanges();
      };

      const saveNow = async (extra = {}) => {
        latestNote = await Nexus.db.save('notes', { ...snapshot(), ...extra });
        return latestNote;
      };

      textarea.addEventListener('input', triggerAutoSave);
      titleInput.addEventListener('input', triggerAutoSave);
      descInput.addEventListener('input', triggerAutoSave);
      tagsInput.addEventListener('input', triggerAutoSave);

      // Simple editor keyboard shortcuts: Tab indentation and Ctrl/Cmd+S.
      textarea.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          e.preventDefault();
          const start = textarea.selectionStart;
          const end = textarea.selectionEnd;
          textarea.value = textarea.value.slice(0, start) + '  ' + textarea.value.slice(end);
          textarea.setSelectionRange(start + 2, start + 2);
          triggerAutoSave();
        } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
          e.preventDefault();
          persistChanges();
          Nexus.app.toast(t('notes_saved_toast'), 'success');
        } else if (e.key === 'Escape' && isFocusMode) {
          isFocusMode = false;
          notes.renderView(container);
        }
      });

      // Action buttons
      document.getElementById('note-fav-btn').addEventListener('click', async () => {
        const current = await saveNow();
        await Nexus.db.save('notes', { ...current, favorite: !current.favorite });
        await Nexus.app.refreshBadges();
        await notes.renderView(container);
      });

      document.getElementById('note-pin-btn').addEventListener('click', async () => {
        const current = await saveNow();
        await Nexus.db.save('notes', { ...current, pinned: !current.pinned });
        await notes.renderView(container);
      });

      document.getElementById('note-archive-btn').addEventListener('click', async () => {
        const current = await saveNow();
        const archived = !current.archived;
        await Nexus.db.save('notes', { ...current, archived });
        Nexus.app.toast(t(archived ? 'notes_archived_toast' : 'notes_unarchived_toast'), 'info');
        await notes.renderView(container);
      });

      document.getElementById('note-duplicate-btn').addEventListener('click', async () => {
        const current = await saveNow();
        await notes.duplicateNote(current.id);
        await notes.renderView(container);
      });

      document.getElementById('note-export-md-btn').addEventListener('click', async () => {
        const current = await saveNow();
        notes.exportSingleNote(current);
      });

      document.getElementById('note-fullscreen-btn').addEventListener('click', async () => {
        await saveNow();
        isFocusMode = !isFocusMode;
        await notes.renderView(container);
      });

      document.getElementById('note-delete-btn').addEventListener('click', async () => {
        const current = await saveNow();
        await Nexus.db.trash('notes', current.id);
        activeNoteId = null;
        isFocusMode = false;
        await Nexus.app.refreshBadges();
        Nexus.app.toastWithUndo(t('notes_trashed_toast'), async () => {
          await Nexus.db.restore('notes', current.id);
          activeNoteId = current.id;
          await Nexus.app.refreshBadges();
          if (Nexus.app.getCurrentView() === 'notes') await notes.renderView(container);
        });
        await notes.renderView(container);
      });

      document.getElementById('note-cats-btn').addEventListener('click', async () => {
        const current = await saveNow();
        const pickerHtml = await Nexus.categories.renderPickerHtml(current.categories || [])();
        Nexus.app.openModal({
          title: t('notes_assign_cats'),
          bodyHtml: pickerHtml,
          footerButtons: [
            { label: t('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
            {
              label: t('notes_save_cats'),
              className: 'btn btn-primary',
              onClick: async () => {
                const chosen = Nexus.categories.readPickerValues(document.getElementById('modal-body'));
                await Nexus.db.save('notes', { ...current, categories: chosen });
                Nexus.app.closeModal();
                await notes.renderView(container);
              }
            }
          ]
        });
        Nexus.categories.bindPicker(document.getElementById('modal-body'));
      });
    }
  };

  Nexus.notes = notes;
})(window);
