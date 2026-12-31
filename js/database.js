/**
 * Nexus Database & Utilities Module
 * Uses LocalForage (IndexedDB) with separate logical collections,
 * schema versioning, migration, activity logging, and graceful fallback.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  const SCHEMA_VERSION = 3;
  const COLLECTION_NAMES = [
    'notes',
    'bookmarks',
    'bookmarkFolders',
    'videos',
    'playlists',
    'channels',
    'categories',
    'tags',
    'settings',
    'activity',
    'meta'
  ];

  // =========================================================================
  // Shared Utilities
  // =========================================================================
  const utils = {
    uid(prefix = 'nx') {
      const rand = Math.random().toString(36).slice(2, 8);
      return `${prefix}_${Date.now().toString(36)}_${rand}`;
    },

    nowISO() {
      return new Date().toISOString();
    },

    escapeHtml(str) {
      if (str === null || str === undefined) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    },

    _locale() {
      return Nexus.i18n && Nexus.i18n.getLang() === 'ar' ? 'ar' : undefined;
    },

    _t(key, vars) {
      return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
    },

    formatDate(isoOrMs) {
      if (!isoOrMs) return '—';
      const d = new Date(isoOrMs);
      if (Number.isNaN(d.getTime())) return '—';
      return d.toLocaleDateString(utils._locale(), {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
      });
    },

    formatDateTime(isoOrMs) {
      if (!isoOrMs) return '—';
      const d = new Date(isoOrMs);
      if (Number.isNaN(d.getTime())) return '—';
      return d.toLocaleString(utils._locale(), {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    },

    formatRelative(isoOrMs) {
      if (!isoOrMs) return '';
      const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
      if (Number.isNaN(ms)) return '';
      const diff = Date.now() - ms;
      const sec = Math.floor(diff / 1000);
      if (sec < 45) return utils._t('rel_just_now');
      const min = Math.floor(sec / 60);
      if (min < 60) return utils._t('rel_minutes', { count: min });
      const hr = Math.floor(min / 60);
      if (hr < 24) return utils._t('rel_hours', { count: hr });
      const day = Math.floor(hr / 24);
      if (day < 30) return utils._t('rel_days', { count: day });
      return utils.formatDate(ms);
    },

    /**
     * Best-effort conversion of legacy Markdown notes into readable plain text.
     * Used once by the schema v2 migration when the notes editor became plain text.
     */
    markdownToPlainText(markdown) {
      let text = String(markdown || '');
      text = text.replace(/```[^\n]*\n([\s\S]*?)```/g, (_m, code) => code);
      text = text.replace(/^#{1,6}\s+/gm, '');
      text = text.replace(/^>\s?/gm, '');
      text = text.replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '$1');
      text = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)');
      text = text.replace(/~~(.+?)~~/g, '$1');
      text = text.replace(/\*\*(.+?)\*\*/g, '$1');
      text = text.replace(/\*(.+?)\*/g, '$1');
      text = text.replace(/__(.+?)__/g, '$1');
      text = text.replace(/`([^`]+)`/g, '$1');
      text = text.replace(/^\s*[-*+]\s+\[[xX]\]\s+/gm, '☑ ');
      text = text.replace(/^\s*[-*+]\s+\[\s\]\s+/gm, '☐ ');
      text = text.replace(/^\s*[-*+]\s+/gm, '• ');
      text = text.replace(/^\s*([-*_])\1{2,}\s*$/gm, '──────────');
      text = text.replace(/\n{3,}/g, '\n\n');
      return text.trim();
    },

    looksLikeMarkdown(text) {
      return /(^#{1,6}\s)|(^```)|(\*\*[^*\n]+\*\*)|(^[-*+]\s+\[[ xX]\])|(\[[^\]]+\]\([^)]+\))|(^>\s)/m.test(
        String(text || '')
      );
    },

    debounce(fn, wait = 250) {
      let timer = null;
      return function (...args) {
        clearTimeout(timer);
        timer = setTimeout(() => fn.apply(this, args), wait);
      };
    },

    normalizeUrl(raw) {
      let url = String(raw || '').trim();
      if (!url) return '';
      if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(url)) {
        url = 'https://' + url;
      }
      try {
        const parsed = new URL(url);
        return parsed.href;
      } catch {
        return url;
      }
    },

    canonicalUrlKey(raw) {
      try {
        const u = new URL(utils.normalizeUrl(raw));
        let path = u.pathname.replace(/\/+$/, '');
        return `${u.hostname.replace(/^www\./, '').toLowerCase()}${path}${u.search}`;
      } catch {
        return String(raw || '').trim().toLowerCase();
      }
    },

    extractDomain(raw) {
      try {
        const u = new URL(utils.normalizeUrl(raw));
        return u.hostname.replace(/^www\./, '');
      } catch {
        return '';
      }
    },

    parseTagsInput(str) {
      if (Array.isArray(str)) {
        return [...new Set(str.map((t) => String(t).trim().toLowerCase()).filter(Boolean))];
      }
      return [
        ...new Set(
          String(str || '')
            .split(',')
            .map((t) => t.trim().replace(/^#/, '').toLowerCase())
            .filter(Boolean)
        )
      ];
    },

    downloadFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
      const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => {
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }, 150);
    },

    async copyText(text) {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch {
        // Fallback below
      }
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      document.body.removeChild(ta);
      return ok;
    },

    formatBytes(bytes) {
      if (!bytes || bytes <= 0) return '0 B';
      const units = ['B', 'KB', 'MB', 'GB'];
      const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
      return `${(bytes / Math.pow(1024, idx)).toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
    }
  };

  Nexus.utils = utils;

  // =========================================================================
  // Memory Fallback Store (only used if LocalForage/IndexedDB fails)
  // =========================================================================
  function createFallbackStore(storeName) {
    const map = new Map();
    return {
      _isFallback: true,
      async getItem(key) {
        return map.has(key) ? JSON.parse(JSON.stringify(map.get(key))) : null;
      },
      async setItem(key, val) {
        map.set(key, JSON.parse(JSON.stringify(val)));
        return val;
      },
      async removeItem(key) {
        map.delete(key);
      },
      async clear() {
        map.clear();
      },
      async keys() {
        return Array.from(map.keys());
      },
      async iterate(cb) {
        for (const [k, v] of map.entries()) {
          cb(JSON.parse(JSON.stringify(v)), k);
        }
      }
    };
  }

  // =========================================================================
  // Database Manager
  // =========================================================================
  const stores = {};
  let storageDriverInfo = 'IndexedDB (LocalForage)';
  let usingFallback = false;

  const DEFAULT_CATEGORIES = [
    { id: 'cat_education', name: 'Education', nameKey: 'cat_default_education', color: '#3b82f6', icon: 'fa-graduation-cap' },
    { id: 'cat_programming', name: 'Programming', nameKey: 'cat_default_programming', color: '#6366f1', icon: 'fa-code' },
    { id: 'cat_technology', name: 'Technology', nameKey: 'cat_default_technology', color: '#06b6d4', icon: 'fa-microchip' },
    { id: 'cat_entertainment', name: 'Entertainment', nameKey: 'cat_default_entertainment', color: '#ec4899', icon: 'fa-film' },
    { id: 'cat_music', name: 'Music', nameKey: 'cat_default_music', color: '#8b5cf6', icon: 'fa-music' },
    { id: 'cat_tutorials', name: 'Tutorials', nameKey: 'cat_default_tutorials', color: '#10b981', icon: 'fa-chalkboard-user' },
    { id: 'cat_personal', name: 'Personal', nameKey: 'cat_default_personal', color: '#f59e0b', icon: 'fa-user' },
    { id: 'cat_work', name: 'Work', nameKey: 'cat_default_work', color: '#64748b', icon: 'fa-briefcase' },
    { id: 'cat_reference', name: 'Reference', nameKey: 'cat_default_reference', color: '#14b8a6', icon: 'fa-book-bookmark' }
  ];

  const WELCOME_NOTE_CONTENT = `Welcome to nolest

Your offline-first Personal Knowledge & Media Workspace. Everything you create is stored locally in your browser using IndexedDB via LocalForage — no cloud, no account, and full privacy.

What You Can Do Here

• Notes: Write simple text notes with automatic saving, tags, categories, pinning, and text export.
• Bookmarks: Save links with automatic domain detection, grid/list views, duplicate checks, and Chrome/Firefox/Edge/Brave/Opera HTML import & export.
• YouTube Library: Organize videos and custom drag-and-drop playlists without requiring an API key.

Quick Checklist

☑ Local IndexedDB workspace initialized
☐ Try Ctrl+K (or /) for instant Global Search
☐ Try Ctrl+Shift+A for Universal Quick Capture
☐ Export a JSON or ZIP backup anytime in Import & Export

Tip: You can edit or delete this welcome note anytime.
`;

  const WELCOME_NOTE_CONTENT_AR = `مرحباً بك في نوليست (nolest)

مساحة عملك الشخصية للمعرفة والوسائط التي تعمل دون اتصال. يُخزَّن كل ما تنشئه محلياً في متصفحك باستخدام IndexedDB عبر LocalForage — بلا سحابة، وبلا حساب، وبخصوصية كاملة.

ما يمكنك فعله هنا

• الملاحظات: اكتب ملاحظات نصية بسيطة مع حفظ تلقائي ووسوم وتصنيفات وتثبيت وتصدير نصي.
• الإشارات المرجعية: احفظ الروابط مع اكتشاف تلقائي للنطاق، وعرض شبكي/قائمة، وفحص التكرار، واستيراد وتصدير HTML لمتصفحات Chrome وFirefox وEdge وBrave وOpera.
• مكتبة يوتيوب: نظّم الفيديوهات وقوائم التشغيل المخصصة بالسحب والإفلات دون الحاجة إلى مفتاح API.

قائمة تحقق سريعة

☑ تم تهيئة مساحة عمل IndexedDB المحلية
☐ جرّب Ctrl+K (أو /) للبحث الشامل الفوري
☐ جرّب Ctrl+Shift+A للالتقاط السريع الشامل
☐ صدّر نسخة احتياطية JSON أو ZIP في أي وقت من الاستيراد والتصدير

نصيحة: يمكنك تعديل هذه الملاحظة الترحيبية أو حذفها في أي وقت.
`;

  const db = {
    async init() {
      for (const name of COLLECTION_NAMES) {
        if (global.localforage) {
          try {
            const inst = global.localforage.createInstance({
              name: 'NexusDB',
              storeName: name,
              description: `Nexus ${name} collection`
            });
            await inst.ready();
            stores[name] = inst;
            storageDriverInfo = `LocalForage (${inst.driver() || 'asyncStorage'})`;
          } catch (err) {
            console.warn(`[Nexus DB] Failed to open LocalForage store ${name}, using fallback:`, err);
            stores[name] = createFallbackStore(name);
            usingFallback = true;
            storageDriverInfo = 'In-Memory Fallback (IndexedDB unavailable)';
          }
        } else {
          stores[name] = createFallbackStore(name);
          usingFallback = true;
          storageDriverInfo = 'In-Memory Fallback (LocalForage missing)';
        }
      }

      await db._runMigrations();
      return !usingFallback;
    },

    getDriverInfo() {
      return { driver: storageDriverInfo, usingFallback };
    },

    getStore(name) {
      if (!stores[name]) {
        stores[name] = createFallbackStore(name);
      }
      return stores[name];
    },

    async _runMigrations() {
      const metaStore = db.getStore('meta');
      const currentVersion = (await metaStore.getItem('schemaVersion')) || 0;
      if (currentVersion < SCHEMA_VERSION) {
        // v2: the notes editor is now plain text. Convert legacy Markdown notes
        // once so existing users do not see raw Markdown syntax in their notes.
        if (currentVersion < 2) {
          const legacyNotes = await db.getAll('notes', { includeTrashed: true });
          for (const note of legacyNotes) {
            if (note.format === 'plain') continue;
            const content = note.content || '';
            const nextContent = utils.looksLikeMarkdown(content)
              ? utils.markdownToPlainText(content)
              : content;
            await db.save('notes', {
              ...note,
              content: nextContent,
              format: 'plain',
              _preserveTimestamps: true
            });
          }
        }
        // Future schema migrations can transform records safely here
        await metaStore.setItem('schemaVersion', SCHEMA_VERSION);
      }
    },

    async seedIfFirstRun() {
      const metaStore = db.getStore('meta');
      const initialized = await metaStore.getItem('initialized');
      if (initialized) return;

      const isArabic = Nexus.i18n && Nexus.i18n.getLang() === 'ar';
      const T = (key, fallback) => (Nexus.i18n ? Nexus.i18n.t(key) : fallback);
      const now = utils.nowISO();
      for (const cat of DEFAULT_CATEGORIES) {
        await db.save('categories', {
          id: cat.id,
          name: T(cat.nameKey, cat.name),
          color: cat.color,
          icon: cat.icon,
          createdAt: now,
          updatedAt: now
        });
      }

      await db.save('notes', {
        id: 'note_welcome',
        title: isArabic ? 'مرحباً بك في نوليست (nolest)' : 'Welcome to nolest',
        description: isArabic
          ? 'دليل بدء سريع لمساحة عملك المعرفية والوسائطية'
          : 'Quick-start guide for your offline knowledge & media workspace',
        content: isArabic ? WELCOME_NOTE_CONTENT_AR : WELCOME_NOTE_CONTENT,
        format: 'plain',
        categories: ['cat_personal', 'cat_reference'],
        tags: isArabic ? ['ترحيب', 'دليل'] : ['welcome', 'guide'],
        favorite: true,
        pinned: true,
        archived: false,
        trashed: false,
        trashedAt: null,
        createdAt: now,
        updatedAt: now
      });

      await db.addNotification(
        T('notif_workspace_ready_title', 'Workspace Ready'),
        T('notif_workspace_ready_msg', 'nolest initialized locally with IndexedDB persistence.'),
        'info'
      );
      await db.logActivity(
        'system',
        'initialized',
        isArabic ? 'مساحة عمل nolest المحلية' : 'nolest Local Workspace',
        'system'
      );
      await metaStore.setItem('initialized', true);
    },

    async getAll(collection, options = {}) {
      const { includeTrashed = false } = options;
      const store = db.getStore(collection);
      const items = [];
      try {
        await store.iterate((value) => {
          if (value && (includeTrashed || !value.trashed)) {
            items.push(value);
          }
        });
      } catch (err) {
        console.error(`[Nexus DB] getAll(${collection}) failed:`, err);
      }
      return items;
    },

    async getById(collection, id) {
      if (!id) return null;
      try {
        return await db.getStore(collection).getItem(id);
      } catch (err) {
        console.error(`[Nexus DB] getById(${collection}, ${id}) failed:`, err);
        return null;
      }
    },

    _emitDataChange(collection, action = 'saved') {
      if (typeof document === 'undefined' || !document.dispatchEvent) return;
      try {
        document.dispatchEvent(
          new CustomEvent('nexus:data-changed', { detail: { collection, action } })
        );
      } catch (_) {}
    },

    async save(collection, record) {
      const store = db.getStore(collection);
      const now = utils.nowISO();
      const id = record.id || utils.uid(collection.slice(0, 3));
      const existing = record.id ? await db.getById(collection, record.id) : null;

      const normalized = {
        ...existing,
        ...record,
        id,
        createdAt: (existing && existing.createdAt) || record.createdAt || now,
        updatedAt: record._preserveTimestamps && record.updatedAt ? record.updatedAt : now
      };
      delete normalized._preserveTimestamps;

      await store.setItem(id, normalized);

      if (Array.isArray(normalized.tags) && normalized.tags.length && collection !== 'tags') {
        await db.syncTags(normalized.tags);
      }

      db._emitDataChange(collection, 'saved');
      return normalized;
    },

    async syncTags(tagNames) {
      const tagStore = db.getStore('tags');
      const now = utils.nowISO();
      for (const raw of tagNames) {
        const name = String(raw).trim().toLowerCase();
        if (!name) continue;
        const id = `tag_${name}`;
        const existing = await tagStore.getItem(id);
        if (!existing) {
          await tagStore.setItem(id, {
            id,
            name,
            createdAt: now,
            updatedAt: now
          });
        }
      }
    },

    async trash(collection, id) {
      const item = await db.getById(collection, id);
      if (!item) return null;
      const updated = await db.save(collection, {
        ...item,
        trashed: true,
        trashedAt: utils.nowISO()
      });
      await db.logActivity(collection, 'trashed', item.title || item.name || 'Item', id);
      return updated;
    },

    async restore(collection, id) {
      const item = await db.getById(collection, id);
      if (!item) return null;
      const updated = await db.save(collection, {
        ...item,
        trashed: false,
        trashedAt: null
      });
      await db.logActivity(collection, 'restored', item.title || item.name || 'Item', id);
      return updated;
    },

    async remove(collection, id) {
      await db.getStore(collection).removeItem(id);
      db._emitDataChange(collection, 'removed');
    },

    async getMeta(key, fallback = null) {
      const val = await db.getStore('meta').getItem(key);
      return val === null || val === undefined ? fallback : val;
    },

    async setMeta(key, val) {
      await db.getStore('meta').setItem(key, val);
      return val;
    },

    async logActivity(entityType, action, title, entityId = '') {
      const store = db.getStore('activity');
      const id = utils.uid('act');
      const now = utils.nowISO();
      const entry = {
        id,
        entityType,
        action,
        title: title || 'Untitled',
        entityId,
        createdAt: now,
        updatedAt: now
      };
      await store.setItem(id, entry);

      // Keep activity log bounded to latest 120 entries
      const all = await db.getAll('activity', { includeTrashed: true });
      if (all.length > 120) {
        all.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
        for (const stale of all.slice(120)) {
          await store.removeItem(stale.id);
        }
      }
      db._emitDataChange('activity', 'saved');
      return entry;
    },

    async addNotification(title, message, level = 'info') {
      const list = await db.getMeta('notifications', []);
      const entry = {
        id: utils.uid('ntf'),
        title,
        message,
        level,
        read: false,
        createdAt: utils.nowISO()
      };
      const next = [entry, ...list].slice(0, 40);
      await db.setMeta('notifications', next);
      if (Nexus.app && Nexus.app.renderNotificationsBadge) {
        Nexus.app.renderNotificationsBadge();
      }
      return entry;
    },

    async getNotifications() {
      return await db.getMeta('notifications', []);
    },

    async markNotificationsRead() {
      const list = await db.getNotifications();
      const updated = list.map((n) => ({ ...n, read: true }));
      await db.setMeta('notifications', updated);
    },

    async clearNotifications() {
      await db.setMeta('notifications', []);
    },

    async exportAllData() {
      const [notes, bookmarks, bookmarkFolders, videos, playlists, channels, categories, tags, settings, activity] =
        await Promise.all([
          db.getAll('notes', { includeTrashed: true }),
          db.getAll('bookmarks', { includeTrashed: true }),
          db.getAll('bookmarkFolders', { includeTrashed: true }),
          db.getAll('videos', { includeTrashed: true }),
          db.getAll('playlists', { includeTrashed: true }),
          db.getAll('channels', { includeTrashed: true }),
          db.getAll('categories', { includeTrashed: true }),
          db.getAll('tags', { includeTrashed: true }),
          db.getAll('settings', { includeTrashed: true }),
          db.getAll('activity', { includeTrashed: true })
        ]);

      return {
        app: 'nolest',
        schemaVersion: SCHEMA_VERSION,
        exportedAt: utils.nowISO(),
        collections: {
          notes,
          bookmarks,
          bookmarkFolders,
          videos,
          playlists,
          channels,
          categories,
          tags,
          settings,
          activity
        }
      };
    },

    /**
     * Clear one or more data collections without touching settings.
     * Handles dependent data: clearing bookmarks also removes the folder tree,
     * clearing categories strips category references from all records.
     */
    async clearCollections(names = []) {
      const allowed = new Set();
      for (const name of names) {
        if (COLLECTION_NAMES.includes(name) && name !== 'meta' && name !== 'settings') {
          allowed.add(name);
        }
      }
      if (allowed.has('bookmarks')) allowed.add('bookmarkFolders');
      const cleared = [...allowed];

      for (const name of cleared) {
        await db.getStore(name).clear();
        db._emitDataChange(name, 'cleared');
      }

      if (allowed.has('categories')) {
        for (const col of ['notes', 'bookmarks', 'videos', 'playlists', 'channels']) {
          const items = await db.getAll(col, { includeTrashed: true });
          for (const item of items) {
            if (Array.isArray(item.categories) && item.categories.length) {
              await db.save(col, { ...item, categories: [], _preserveTimestamps: true });
            }
          }
        }
      }

      if (allowed.has('videos') && !allowed.has('playlists')) {
        const pls = await db.getAll('playlists', { includeTrashed: true });
        for (const pl of pls) {
          if (Array.isArray(pl.videoIds) && pl.videoIds.length) {
            await db.save('playlists', { ...pl, videoIds: [], _preserveTimestamps: true });
          }
        }
      }

      return cleared;
    },

    async clearAllData() {
      for (const name of COLLECTION_NAMES) {
        await db.getStore(name).clear();
      }
      await db.setMeta('schemaVersion', SCHEMA_VERSION);
      await db.seedIfFirstRun();
      COLLECTION_NAMES.forEach((name) => db._emitDataChange(name, 'cleared'));
    },

    async getStorageStats() {
      const collections = ['notes', 'bookmarks', 'bookmarkFolders', 'videos', 'playlists', 'channels', 'categories', 'tags', 'activity'];
      const counts = {};
      let estimatedBytes = 0;

      for (const col of collections) {
        const items = await db.getAll(col, { includeTrashed: true });
        counts[col] = items.length;
        estimatedBytes += new Blob([JSON.stringify(items)]).size;
      }

      let quotaInfo = null;
      if (navigator.storage && navigator.storage.estimate) {
        try {
          quotaInfo = await navigator.storage.estimate();
        } catch {
          quotaInfo = null;
        }
      }

      return {
        counts,
        estimatedBytes,
        quotaInfo,
        driver: storageDriverInfo,
        usingFallback
      };
    }
  };

  Nexus.db = db;
  Nexus.DEFAULT_CATEGORIES = DEFAULT_CATEGORIES;
})(window);
