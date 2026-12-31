/**
 * Nexus Single-File HTML Store
 * Embeds the full workspace snapshot inside nolest-standalone.html and, where
 * supported by the browser (File System Access API), auto-saves changes back
 * to the same HTML file the workspace was opened from.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  const MARKER_ID = 'nolest-embedded-data';
  const HANDLE_META_KEY = 'fileSystemHandle';
  const CONFIG_META_KEY = 'fileSaveConfig';
  const APPLIED_META_KEY = 'fileEmbeddedAppliedAt';
  const LAST_SAVE_META_KEY = 'fileLastSaveAt';
  const ERROR_META_KEY = 'fileLastError';

  const DATA_COLLECTIONS = [
    'notes',
    'bookmarks',
    'bookmarkFolders',
    'videos',
    'playlists',
    'channels',
    'categories',
    'tags',
    'settings',
    'activity'
  ];

  const DEFAULT_CONFIG = { autoSave: true };
  const PICKER_TYPES = [
    { description: 'HTML document', accept: { 'text/html': ['.html', '.htm'] } }
  ];

  let templateHtml = '';
  let handle = null;
  let writing = false;
  let hydrating = false;
  let initialized = false;
  let listenersBound = false;
  let saveTimer = null;
  let pendingSave = false;
  let gesturePromptTried = false;

  function isStandalone() {
    return !!document.querySelector('script[data-source="./js/app.js"]');
  }

  function isSupported() {
    return (
      typeof global.showOpenFilePicker === 'function' &&
      typeof global.showSaveFilePicker === 'function'
    );
  }

  function captureTemplate() {
    if (templateHtml) return;
    const doctype = document.doctype ? `<!DOCTYPE ${document.doctype.name}>\n` : '<!DOCTYPE html>\n';
    templateHtml = doctype + document.documentElement.outerHTML;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', captureTemplate);
  } else {
    captureTemplate();
  }

  function serializeForScript(obj) {
    return JSON.stringify(obj)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function replaceEmbeddedData(html, jsonText) {
    const re = new RegExp(
      `(<script\\b[^>]*\\bid=["']${MARKER_ID}["'][^>]*>)[\\s\\S]*?(<\\/script>)`,
      'i'
    );
    if (!re.test(html)) return null;
    return html.replace(re, (_match, open, close) => `${open}${jsonText}${close}`);
  }

  function emitStatus(extra = {}) {
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('nexus-file-status', { detail: extra }));
    }
  }

  async function buildSnapshot() {
    const data = await Nexus.db.exportAllData();
    return {
      app: 'nolest',
      schemaVersion: data.schemaVersion || 3,
      exportedAt: Nexus.utils.nowISO(),
      collections: data.collections
    };
  }

  async function getConfig() {
    const saved = await Nexus.db.getMeta(CONFIG_META_KEY, {});
    return { ...DEFAULT_CONFIG, ...(saved || {}) };
  }

  async function ensureWritePermission(targetHandle, request) {
    if (!targetHandle) throw new Error(t('file_err_no_handle'));
    let permission = 'prompt';
    try {
      permission = await targetHandle.queryPermission({ mode: 'readwrite' });
    } catch (_) {
      permission = 'prompt';
    }
    if (permission !== 'granted' && request) {
      try {
        permission = await targetHandle.requestPermission({ mode: 'readwrite' });
      } catch (_) {
        permission = 'denied';
      }
    }
    if (permission !== 'granted') throw new Error(t('file_err_permission'));
    return true;
  }

  async function writeSnapshotTo(targetHandle, opts = {}) {
    const { requestPermission = false, useTemplateIfEmpty = false } = opts;
    await ensureWritePermission(targetHandle, requestPermission);

    const snapshot = await buildSnapshot();
    const jsonText = serializeForScript(snapshot);

    let currentHtml = '';
    try {
      currentHtml = await (await targetHandle.getFile()).text();
    } catch (_) {
      currentHtml = '';
    }

    let updated = replaceEmbeddedData(currentHtml, jsonText);
    if (!updated && (!currentHtml.trim() || !currentHtml.trim().startsWith('<'))) {
      if (!useTemplateIfEmpty) throw new Error(t('file_err_invalid_file'));
      if (!templateHtml) captureTemplate();
      updated = replaceEmbeddedData(templateHtml, jsonText);
    }
    if (!updated) {
      if (useTemplateIfEmpty && !currentHtml.trim()) {
        updated = replaceEmbeddedData(templateHtml, jsonText);
      }
      if (!updated) throw new Error(t('file_err_invalid_file'));
    }

    const writable = await targetHandle.createWritable();
    try {
      await writable.write(updated);
      await writable.close();
    } catch (err) {
      try {
        await writable.abort();
      } catch (_) {}
      throw err;
    }

    const now = snapshot.exportedAt;
    await Nexus.db.setMeta(APPLIED_META_KEY, now);
    await Nexus.db.setMeta(LAST_SAVE_META_KEY, now);
    await Nexus.db.setMeta(ERROR_META_KEY, null);
    return snapshot;
  }

  function scheduleSave(delay = 800) {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      fileStore.saveToFile({ manual: false }).catch(() => {});
    }, delay);
  }

  const fileStore = {
    MARKER_ID,
    DEFAULT_CONFIG,

    isSupported,
    isStandalone,

    async getConfig() {
      return getConfig();
    },

    async saveConfig(patch) {
      const current = await getConfig();
      const next = { ...current, ...(patch || {}) };
      await Nexus.db.setMeta(CONFIG_META_KEY, next);
      return next;
    },

    async getStatus() {
      let permission = null;
      if (handle) {
        try {
          permission = await handle.queryPermission({ mode: 'readwrite' });
        } catch (_) {
          permission = 'prompt';
        }
      }
      return {
        supported: isSupported(),
        standalone: isStandalone(),
        linked: !!handle,
        fileName: handle ? handle.name : '',
        permission,
        autoSave: (await getConfig()).autoSave,
        lastSaveAt: await Nexus.db.getMeta(LAST_SAVE_META_KEY, null),
        lastError: await Nexus.db.getMeta(ERROR_META_KEY, null),
        writing
      };
    },

    /**
     * If the loaded standalone HTML contains an embedded snapshot, restore it
     * into IndexedDB before the rest of the app boots.
     */
    async applyEmbeddedData() {
      const el = document.getElementById(MARKER_ID);
      if (!el) return false;
      const text = (el.textContent || '').trim();
      if (!text || text === 'null') return false;

      let snapshot;
      try {
        snapshot = JSON.parse(text);
      } catch (err) {
        console.warn('[Nexus File] Embedded data is not valid JSON:', err);
        return false;
      }
      if (!snapshot || snapshot.app !== 'nolest' || !snapshot.collections) return false;

      const marker = snapshot.exportedAt || '';
      if (marker && (await Nexus.db.getMeta(APPLIED_META_KEY, null)) === marker) {
        return false;
      }

      hydrating = true;
      try {
        for (const col of DATA_COLLECTIONS) {
          await Nexus.db.getStore(col).clear();
        }
        for (const col of DATA_COLLECTIONS) {
          const records = Array.isArray(snapshot.collections[col]) ? snapshot.collections[col] : [];
          for (const rec of records) {
            if (!rec || !rec.id) continue;
            await Nexus.db.save(col, { ...rec, _preserveTimestamps: true });
          }
        }
        await Nexus.db.setMeta('schemaVersion', snapshot.schemaVersion || 3);
        await Nexus.db.setMeta('initialized', true);
        if (marker) await Nexus.db.setMeta(APPLIED_META_KEY, marker);
        // Local IndexedDB was replaced by the HTML snapshot: start cloud merge fresh.
        await Nexus.db.setMeta('syncBase', null);
        return true;
      } finally {
        hydrating = false;
      }
    },

    async init() {
      if (initialized) return;
      initialized = true;
      if (!isStandalone()) return;

      if (isSupported()) {
        try {
          const saved = await Nexus.db.getMeta(HANDLE_META_KEY, null);
          if (saved && typeof saved.queryPermission === 'function') handle = saved;
        } catch (err) {
          console.warn('[Nexus File] Could not load linked file handle:', err);
        }
      }

      if (!listenersBound) {
        listenersBound = true;

        document.addEventListener('nexus:data-changed', () => {
          if (!initialized || hydrating || writing || !isStandalone()) return;
          getConfig()
            .then((cfg) => {
              if (cfg.autoSave && handle) scheduleSave();
            })
            .catch(() => {});
        });

        document.addEventListener(
          'click',
          async () => {
            if (gesturePromptTried || !initialized || !handle || writing) return;
            gesturePromptTried = true;
            try {
              const cfg = await getConfig();
              if (!cfg.autoSave) return;
              const perm = await handle.queryPermission({ mode: 'readwrite' });
              if (perm === 'prompt') {
                const granted = await handle.requestPermission({ mode: 'readwrite' });
                if (granted === 'granted') {
                  emitStatus({ permission: 'granted' });
                  scheduleSave(250);
                }
              }
            } catch (_) {}
          },
          true
        );
      }
    },

    async linkExistingFile() {
      if (!isStandalone()) throw new Error(t('file_err_not_standalone'));
      if (!isSupported()) throw new Error(t('file_err_unsupported'));
      const picked = await global.showOpenFilePicker({
        multiple: false,
        types: PICKER_TYPES,
        excludeAcceptAllOption: false
      });
      const selected = Array.isArray(picked) ? picked[0] : picked;
      if (!selected) throw new Error(t('file_err_no_handle'));
      await ensureWritePermission(selected, true);
      const text = await (await selected.getFile()).text();
      if (!replaceEmbeddedData(text, 'null')) {
        throw new Error(t('file_err_invalid_file'));
      }
      handle = selected;
      await Nexus.db.setMeta(HANDLE_META_KEY, handle);
      await Nexus.db.setMeta(ERROR_META_KEY, null);
      try {
        await writeSnapshotTo(handle, { requestPermission: false });
      } catch (err) {
        await Nexus.db.setMeta(ERROR_META_KEY, err.message || String(err));
        emitStatus({ error: err.message });
        throw err;
      }
      emitStatus({ linked: true, fileName: handle.name });
      return { fileName: handle.name };
    },

    async createNewFile() {
      if (!isStandalone()) throw new Error(t('file_err_not_standalone'));
      if (!isSupported()) throw new Error(t('file_err_unsupported'));
      captureTemplate();
      const picked = await global.showSaveFilePicker({
        suggestedName: 'nolest-standalone.html',
        types: PICKER_TYPES,
        excludeAcceptAllOption: false
      });
      if (!picked) throw new Error(t('file_err_no_handle'));
      await ensureWritePermission(picked, true);
      await writeSnapshotTo(picked, {
        requestPermission: false,
        useTemplateIfEmpty: true
      });
      handle = picked;
      await Nexus.db.setMeta(HANDLE_META_KEY, handle);
      emitStatus({ linked: true, fileName: handle.name });
      return { fileName: handle.name };
    },

    async saveToFile(opts = {}) {
      const manual = opts.manual !== false;
      if (!isStandalone()) {
        const err = new Error(t('file_err_not_standalone'));
        if (manual) throw err;
        return false;
      }
      if (!handle) {
        const err = new Error(t('file_err_no_handle'));
        if (manual) throw err;
        return false;
      }
      if (writing) {
        pendingSave = true;
        return false;
      }

      writing = true;
      try {
        await writeSnapshotTo(handle, { requestPermission: manual });
        emitStatus({ saved: true, fileName: handle.name });
        if (manual) Nexus.app.toast(t('file_saved_toast', { name: handle.name }), 'success');
        return true;
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        await Nexus.db.setMeta(ERROR_META_KEY, message);
        emitStatus({ error: message });
        if (manual) Nexus.app.toast(t('file_failed_toast', { error: message }), 'error', 5000);
        throw err;
      } finally {
        writing = false;
        if (pendingSave) {
          pendingSave = false;
          scheduleSave(300);
        }
      }
    },

    async reconnectAndSave() {
      if (!handle) throw new Error(t('file_err_no_handle'));
      await ensureWritePermission(handle, true);
      emitStatus({ permission: 'granted' });
      return fileStore.saveToFile({ manual: true });
    },

    async unlinkFile() {
      handle = null;
      await Nexus.db.setMeta(HANDLE_META_KEY, null);
      await Nexus.db.setMeta(ERROR_META_KEY, null);
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      emitStatus({ linked: false });
    }
  };

  Nexus.fileStore = fileStore;
})(window);
