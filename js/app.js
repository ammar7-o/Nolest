/**
 * Nexus Main Application Controller
 * Bootstraps LocalForage DB, settings, routing, Dashboard, Favorites,
 * Recently Added, Trash, Universal Quick Capture, Notifications, Modals, and Shortcuts.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  let currentView = 'dashboard';
  let modalOnClose = null;
  let favFilterType = 'all';
  let recentFilterType = 'all';
  let keyChordPrefix = null;
  let keyChordTimer = null;

  const VIEW_META = {
    dashboard: { titleKey: 'nav_dashboard', icon: 'fa-solid fa-house' },
    notes: { titleKey: 'notes_title', icon: 'fa-solid fa-file-lines' },
    bookmarks: { titleKey: 'bm_title', icon: 'fa-solid fa-bookmark' },
    youtube: { titleKey: 'yt_title', icon: 'fa-brands fa-youtube' },
    channels: { titleKey: 'nav_channels', icon: 'fa-solid fa-tv' },
    categories: { titleKey: 'nav_categories', icon: 'fa-solid fa-layer-group' },
    favorites: { titleKey: 'nav_favorites', icon: 'fa-solid fa-star' },
    recent: { titleKey: 'nav_recent', icon: 'fa-solid fa-clock-rotate-left' },
    trash: { titleKey: 'nav_trash', icon: 'fa-solid fa-trash-can' },
    'import-export': { titleKey: 'nav_import_export', icon: 'fa-solid fa-arrow-right-arrow-left' },
    settings: { titleKey: 'nav_settings', icon: 'fa-solid fa-sliders' }
  };

  function tr(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  const app = {
    getCurrentView() {
      return currentView;
    },

    async init() {
      await Nexus.db.init();

      // Restore a workspace embedded inside nolest-standalone.html (if any).
      if (Nexus.fileStore) {
        try {
          await Nexus.fileStore.applyEmbeddedData();
        } catch (err) {
          console.warn('[Nexus] Could not restore embedded workspace snapshot:', err);
        }
      }

      await Nexus.settings.load();

      // Complete a Dropbox OAuth redirect before booting the UI. In a popup,
      // finish the token exchange, notify the opener, and close the window.
      let oauthResult = null;
      if (Nexus.sync && Nexus.sync.handleOAuthCallback) {
        try {
          oauthResult = await Nexus.sync.handleOAuthCallback();
          if (oauthResult && oauthResult.isPopup) return;
        } catch (err) {
          console.warn('[Nexus] Dropbox OAuth callback failed:', err);
        }
      }

      // Seed defaults after settings so a first run honours the stored language.
      await Nexus.db.seedIfFirstRun();
      Nexus.search.init();
      app._bindShellEvents();
      app._registerServiceWorker();
      app._updateNetworkStatus();

      if (Nexus.sync && Nexus.sync.init) {
        try {
          await Nexus.sync.init();
        } catch (err) {
          console.warn('[Nexus] Cloud sync initialization failed:', err);
        }
      }
      if (Nexus.fileStore && Nexus.fileStore.init) {
        try {
          await Nexus.fileStore.init();
        } catch (err) {
          console.warn('[Nexus] Single-file HTML store initialization failed:', err);
        }
      }

      await app.refreshBadges();
      await app.renderNotificationsBadge();

      if (oauthResult && oauthResult.ok) {
        app.toast(tr('sync_dropbox_connected_toast'), 'success');
      }

      const startView = Nexus.settings.get('defaultView') || 'dashboard';
      await app.navigate(startView);
    },

    _registerServiceWorker() {
      if ('serviceWorker' in navigator && /^https?:$/i.test(location.protocol)) {
        navigator.serviceWorker
          .register('./service-worker.js', { updateViaCache: 'none' })
          .then((reg) => reg.update().catch(() => {}))
          .catch((err) => {
            console.warn('[Nexus] Service Worker registration skipped:', err);
          });
      }
    },

    _updateNetworkStatus() {
      const dot = document.getElementById('network-status-dot');
      const txt = document.getElementById('network-status-text');
      const sync = () => {
        const online = navigator.onLine !== false;
        if (dot) dot.classList.toggle('offline', !online);
        if (txt) txt.textContent = online ? tr('status_local_ready') : tr('status_offline_active');
      };
      sync();
      window.addEventListener('online', sync);
      window.addEventListener('offline', sync);
    },

    _bindShellEvents() {
      // Sidebar navigation
      document.querySelectorAll('.nav-item[data-view]').forEach((btn) => {
        btn.addEventListener('click', () => {
          app.navigate(btn.dataset.view);
          document.getElementById('app-shell').classList.remove('mobile-sidebar-open');
        });
      });

      document.getElementById('brand-home-btn').addEventListener('click', () => {
        app.navigate('dashboard');
      });

      // Sidebar collapse/expand
      document.getElementById('sidebar-collapse-btn').addEventListener('click', async () => {
        await Nexus.settings.update({ sidebarCollapsed: true });
      });
      document.getElementById('sidebar-expand-btn').addEventListener('click', async () => {
        await Nexus.settings.update({ sidebarCollapsed: false });
      });

      // Mobile drawer
      const shell = document.getElementById('app-shell');
      document.getElementById('mobile-menu-btn').addEventListener('click', () => {
        shell.classList.toggle('mobile-sidebar-open');
      });
      document.getElementById('sidebar-backdrop').addEventListener('click', () => {
        shell.classList.remove('mobile-sidebar-open');
      });

      // Topbar actions
      document.getElementById('theme-toggle-btn').addEventListener('click', () => Nexus.settings.toggleTheme());
      const langBtn = document.getElementById('lang-toggle-btn');
      if (langBtn) langBtn.addEventListener('click', () => Nexus.settings.toggleLanguage());
      document.getElementById('quick-add-btn').addEventListener('click', () => app.openUniversalQuickAdd());
      document.getElementById('shortcuts-help-btn').addEventListener('click', () => app.openShortcutsModal());

      // Notifications popover
      const notifBtn = document.getElementById('notifications-btn');
      const notifPopover = document.getElementById('notifications-popover');
      notifBtn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const isOpen = notifPopover.classList.toggle('open');
        if (isOpen) await app._renderNotificationsList();
      });
      document.addEventListener('click', (e) => {
        if (!notifPopover.contains(e.target) && !notifBtn.contains(e.target)) {
          notifPopover.classList.remove('open');
        }
      });
      document.getElementById('notif-mark-read-btn').addEventListener('click', async () => {
        await Nexus.db.markNotificationsRead();
        await app.renderNotificationsBadge();
        await app._renderNotificationsList();
      });
      document.getElementById('notif-clear-btn').addEventListener('click', async () => {
        await Nexus.db.clearNotifications();
        await app.renderNotificationsBadge();
        await app._renderNotificationsList();
      });

      // Modal close handlers
      document.getElementById('modal-close-btn').addEventListener('click', () => app.closeModal());
      document.getElementById('modal-backdrop').addEventListener('click', (e) => {
        if (e.target.id === 'modal-backdrop') app.closeModal();
      });

      // Global keyboard shortcuts
      document.addEventListener('keydown', (e) => {
        const tag = (e.target && e.target.tagName) || '';
        const isEditing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;

        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault();
          Nexus.search.focus();
          return;
        }
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'a') {
          e.preventDefault();
          app.openUniversalQuickAdd();
          return;
        }
        if (e.key === 'Escape') {
          const modalOpen = document.getElementById('modal-backdrop').classList.contains('open');
          if (modalOpen) {
            app.closeModal();
            return;
          }
          notifPopover.classList.remove('open');
          Nexus.search.close();
          return;
        }

        if (isEditing) return;

        if (e.key === '/') {
          e.preventDefault();
          Nexus.search.focus();
          return;
        }
        if (e.key === '?') {
          e.preventDefault();
          app.openShortcutsModal();
          return;
        }
        if (e.key === '[') {
          e.preventDefault();
          Nexus.settings.update({ sidebarCollapsed: !Nexus.settings.get('sidebarCollapsed') });
          return;
        }

        // G + <letter> navigation chord
        const k = e.key.toLowerCase();
        if (keyChordPrefix === 'g') {
          clearTimeout(keyChordTimer);
          keyChordPrefix = null;
          const map = {
            d: 'dashboard',
            n: 'notes',
            b: 'bookmarks',
            y: 'youtube',
            h: 'channels',
            c: 'categories',
            f: 'favorites',
            r: 'recent',
            t: 'trash',
            i: 'import-export',
            s: 'settings'
          };
          if (map[k]) {
            e.preventDefault();
            app.navigate(map[k]);
          }
          return;
        }
        if (k === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          keyChordPrefix = 'g';
          clearTimeout(keyChordTimer);
          keyChordTimer = setTimeout(() => {
            keyChordPrefix = null;
          }, 900);
        }
      });
    },

    async navigate(viewName, opts = {}) {
      if (!VIEW_META[viewName]) viewName = 'dashboard';
      currentView = viewName;

      // Update sidebar active state
      document.querySelectorAll('.nav-item[data-view]').forEach((el) => {
        el.classList.toggle('active', el.dataset.view === viewName);
      });

      // Update topbar title
      const meta = VIEW_META[viewName];
      const topTitle = document.getElementById('topbar-view-title');
      if (topTitle) {
        topTitle.innerHTML = `<i class="${meta.icon} text-muted"></i> <span>${Nexus.utils.escapeHtml(tr(meta.titleKey))}</span>`;
      }

      const container = document.getElementById('view-container');
      container.innerHTML = `<div class="card text-muted text-sm">${tr('loading')}</div>`;

      switch (viewName) {
        case 'dashboard':
          await app.renderDashboard(container);
          break;
        case 'notes':
          await Nexus.notes.renderView(container, opts.itemId || null);
          break;
        case 'bookmarks':
          await Nexus.bookmarks.renderView(container);
          break;
        case 'youtube':
          await Nexus.youtube.renderView(container);
          break;
        case 'channels':
          await Nexus.channels.renderView(container, opts);
          break;
        case 'categories':
          await Nexus.categories.renderView(container, opts.categoryId || null);
          break;
        case 'favorites':
          await app.renderFavoritesView(container);
          break;
        case 'recent':
          await app.renderRecentView(container);
          break;
        case 'trash':
          await app.renderTrashView(container);
          break;
        case 'import-export':
          await Nexus.importExport.renderView(container, opts);
          break;
        case 'settings':
          await Nexus.settings.renderView(container);
          break;
      }
    },

    async openItem(type, id) {
      if (type === 'note') {
        Nexus.notes.openNoteById(id);
      } else if (type === 'bookmark') {
        await Nexus.bookmarks.openBookmarkLink(id);
      } else if (type === 'video') {
        await Nexus.youtube.openPlayerModal(id);
      } else if (type === 'playlist') {
        Nexus.playlists.openPlaylistDetail(id);
      } else if (type === 'channel') {
        await Nexus.channels.openChannelDetailModal(id);
      } else if (type === 'category') {
        await app.navigate('categories', { categoryId: id });
      }
    },

    async refreshBadges() {
      const [notes, bookmarks, videos, playlists, channels, categories, allTrash] = await Promise.all([
        Nexus.db.getAll('notes'),
        Nexus.db.getAll('bookmarks'),
        Nexus.db.getAll('videos'),
        Nexus.db.getAll('playlists'),
        Nexus.db.getAll('channels'),
        Nexus.db.getAll('categories'),
        app._getTrashedItems()
      ]);

      const favCount =
        notes.filter((x) => x.favorite).length +
        bookmarks.filter((x) => x.favorite).length +
        videos.filter((x) => x.favorite).length +
        playlists.filter((x) => x.favorite).length +
        channels.filter((x) => x.favorite).length;

      const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = String(val);
      };

      setTxt('nav-count-notes', notes.length);
      setTxt('nav-count-bookmarks', bookmarks.length);
      setTxt('nav-count-videos', videos.length);
      setTxt('nav-count-channels', channels.length);
      setTxt('nav-count-categories', categories.length);
      setTxt('nav-count-favorites', favCount);
      setTxt('nav-count-trash', allTrash.length);
    },

    async _getTrashedItems() {
      const cols = [
        { name: 'notes', typeLabelKey: 'note', icon: 'fa-solid fa-file-lines' },
        { name: 'bookmarks', typeLabelKey: 'bookmark', icon: 'fa-solid fa-bookmark' },
        { name: 'videos', typeLabelKey: 'video', icon: 'fa-brands fa-youtube' },
        { name: 'playlists', typeLabelKey: 'playlist', icon: 'fa-solid fa-list-ul' },
        { name: 'channels', typeLabelKey: 'channel', icon: 'fa-solid fa-tv' }
      ];
      const out = [];
      for (const c of cols) {
        const all = await Nexus.db.getAll(c.name, { includeTrashed: true });
        for (const item of all) {
          if (item.trashed) {
            out.push({ ...item, _collection: c.name, _typeLabel: tr(c.typeLabelKey), _icon: c.icon });
          }
        }
      }
      out.sort((a, b) => Date.parse(b.trashedAt || b.updatedAt || 0) - Date.parse(a.trashedAt || a.updatedAt || 0));
      return out;
    },

    // =======================================================================
    // Dashboard View
    // =======================================================================
    async renderDashboard(container) {
      const [notes, bookmarks, videos, playlists, channels, categories, activity, lastBackup] =
        await Promise.all([
          Nexus.db.getAll('notes'),
          Nexus.db.getAll('bookmarks'),
          Nexus.db.getAll('videos'),
          Nexus.db.getAll('playlists'),
          Nexus.db.getAll('channels'),
          Nexus.db.getAll('categories'),
          Nexus.db.getAll('activity', { includeTrashed: true }),
          Nexus.db.getMeta('lastBackupAt')
        ]);

      const { escapeHtml, formatRelative } = Nexus.utils;

      const favoritesCount =
        notes.filter((n) => n.favorite).length +
        bookmarks.filter((b) => b.favorite).length +
        videos.filter((v) => v.favorite).length +
        playlists.filter((p) => p.favorite).length +
        channels.filter((c) => c.favorite).length;

      const pinnedItems = [
        ...notes.filter((n) => n.pinned).map((n) => ({ type: 'note', icon: 'fa-solid fa-file-lines', item: n })),
        ...bookmarks.filter((b) => b.pinned).map((b) => ({ type: 'bookmark', icon: 'fa-solid fa-bookmark', item: b })),
        ...videos.filter((v) => v.pinned).map((v) => ({ type: 'video', icon: 'fa-brands fa-youtube', item: v })),
        ...playlists.filter((p) => p.pinned).map((p) => ({ type: 'playlist', icon: 'fa-solid fa-list-ul', item: p })),
        ...channels.filter((c) => c.pinned).map((c) => ({ type: 'channel', icon: 'fa-solid fa-tv', item: c }))
      ].slice(0, 8);

      const recentNotes = [...notes]
        .sort((a, b) => Date.parse(b.updatedAt || 0) - Date.parse(a.updatedAt || 0))
        .slice(0, 5);

      const recentlyAdded = [
        ...notes.map((x) => ({ type: 'note', label: 'Note', icon: 'fa-solid fa-file-lines', item: x })),
        ...bookmarks.map((x) => ({ type: 'bookmark', label: 'Bookmark', icon: 'fa-solid fa-bookmark', item: x })),
        ...videos.map((x) => ({ type: 'video', label: 'Video', icon: 'fa-brands fa-youtube', item: x })),
        ...playlists.map((x) => ({ type: 'playlist', label: 'Playlist', icon: 'fa-solid fa-list-ul', item: x })),
        ...channels.map((x) => ({ type: 'channel', label: 'Channel', icon: 'fa-solid fa-tv', item: x }))
      ]
        .sort((a, b) => Date.parse(b.item.createdAt || 0) - Date.parse(a.item.createdAt || 0))
        .slice(0, 6);

      const recentActivity = [...activity]
        .sort((a, b) => Date.parse(b.createdAt || 0) - Date.parse(a.createdAt || 0))
        .slice(0, 8);

      // Local Analytics calculations
      const totalItems = Math.max(1, notes.length + bookmarks.length + videos.length + playlists.length + channels.length);
      const totalWords = notes.reduce((acc, n) => acc + Nexus.notes.computeStats(n.content).words, 0);
      const watchedCount = videos.filter((v) => v.watched).length;

      // Backup reminder check
      const reminderDays = Number(Nexus.settings.get('backupReminderDays') || 0);
      const daysSinceBackup = lastBackup
        ? (Date.now() - Date.parse(lastBackup)) / (1000 * 60 * 60 * 24)
        : 999;
      const showBackupBanner =
        reminderDays > 0 && (notes.length + bookmarks.length + videos.length > 1) && daysSinceBackup >= reminderDays;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1>${tr('nav_dashboard')}</h1>
            <p>${tr('dash_subtitle')}</p>
          </div>
          <div class="toolbar-group">
            <button class="btn btn-sm" id="dash-universal-add"><i class="fa-solid fa-wand-magic-sparkles"></i> ${tr('dash_smart_capture')}</button>
            <button class="btn btn-primary btn-sm" id="dash-backup-btn"><i class="fa-solid fa-shield-halved"></i> ${tr('dash_backup_btn')}</button>
          </div>
        </div>

        ${
          showBackupBanner
            ? `
          <div class="backup-banner">
            <div class="flex-center">
              <i class="fa-solid fa-triangle-exclamation" style="color:var(--warning);"></i>
              <span>${lastBackup ? tr('dash_backup_old', { days: Math.floor(daysSinceBackup) }) : tr('dash_backup_never')}</span>
            </div>
            <button class="btn btn-primary btn-xs" id="dash-banner-backup-btn">${tr('dash_export_backup')}</button>
          </div>
        `
            : ''
        }

        <!-- KPI Cards -->
        <div class="kpi-grid">
          <div class="card card-interactive kpi-card" data-nav="notes">
            <div class="kpi-icon" style="background:rgba(99,102,241,0.14); color:#6366f1;"><i class="fa-solid fa-file-lines"></i></div>
            <div><div class="kpi-value">${notes.length}</div><div class="kpi-label">${tr('dash_kpi_notes')}</div></div>
          </div>
          <div class="card card-interactive kpi-card" data-nav="bookmarks">
            <div class="kpi-icon" style="background:rgba(59,130,246,0.14); color:#3b82f6;"><i class="fa-solid fa-bookmark"></i></div>
            <div><div class="kpi-value">${bookmarks.length}</div><div class="kpi-label">${tr('dash_kpi_bookmarks')}</div></div>
          </div>
          <div class="card card-interactive kpi-card" data-nav="youtube">
            <div class="kpi-icon" style="background:rgba(239,68,68,0.14); color:#ef4444;"><i class="fa-brands fa-youtube"></i></div>
            <div><div class="kpi-value">${videos.length}</div><div class="kpi-label">${tr('dash_kpi_videos')}</div></div>
          </div>
          <div class="card card-interactive kpi-card" data-nav="youtube" data-yt-pl="1">
            <div class="kpi-icon" style="background:rgba(16,185,129,0.14); color:#10b981;"><i class="fa-solid fa-list-ul"></i></div>
            <div><div class="kpi-value">${playlists.length}</div><div class="kpi-label">${tr('dash_kpi_playlists')}</div></div>
          </div>
          <div class="card card-interactive kpi-card" data-nav="channels">
            <div class="kpi-icon" style="background:rgba(236,72,153,0.14); color:#ec4899;"><i class="fa-solid fa-tv"></i></div>
            <div><div class="kpi-value">${channels.length}</div><div class="kpi-label">${tr('dash_kpi_channels')}</div></div>
          </div>
          <div class="card card-interactive kpi-card" data-nav="favorites">
            <div class="kpi-icon" style="background:rgba(245,158,11,0.14); color:#f59e0b;"><i class="fa-solid fa-star"></i></div>
            <div><div class="kpi-value">${favoritesCount}</div><div class="kpi-label">${tr('dash_kpi_favorites')}</div></div>
          </div>
        </div>

        <!-- Quick Actions -->
        <div class="quick-actions-grid">
          <button class="quick-action-btn" id="qa-new-note">
            <i class="fa-solid fa-pen-to-square"></i>
            <div><div style="font-weight:600; font-size:13.5px;">${tr('qa_new_note')}</div><div class="text-xs text-muted">${tr('qa_new_note_sub')}</div></div>
          </button>
          <button class="quick-action-btn" id="qa-new-bookmark">
            <i class="fa-solid fa-link"></i>
            <div><div style="font-weight:600; font-size:13.5px;">${tr('qa_new_bookmark')}</div><div class="text-xs text-muted">${tr('qa_new_bookmark_sub')}</div></div>
          </button>
          <button class="quick-action-btn" id="qa-new-video">
            <i class="fa-brands fa-youtube"></i>
            <div><div style="font-weight:600; font-size:13.5px;">${tr('qa_new_video')}</div><div class="text-xs text-muted">${tr('qa_new_video_sub')}</div></div>
          </button>
          <button class="quick-action-btn" id="qa-new-channel">
            <i class="fa-solid fa-tv"></i>
            <div><div style="font-weight:600; font-size:13.5px;">${tr('qa_new_channel')}</div><div class="text-xs text-muted">${tr('qa_new_channel_sub')}</div></div>
          </button>
          <button class="quick-action-btn" id="qa-new-playlist">
            <i class="fa-solid fa-folder-plus"></i>
            <div><div style="font-weight:600; font-size:13.5px;">${tr('qa_new_playlist')}</div><div class="text-xs text-muted">${tr('qa_new_playlist_sub')}</div></div>
          </button>
        </div>

        <div class="dashboard-grid">
          <!-- Left Column -->
          <div style="display:flex; flex-direction:column; gap:16px;">
            <!-- Pinned Items -->
            <div class="card">
              <div class="section-header">
                <h3><i class="fa-solid fa-thumbtack" style="color:var(--accent);"></i> ${tr('dash_pinned_title')}</h3>
                <span class="badge">${pinnedItems.length}</span>
              </div>
              ${
                pinnedItems.length === 0
                  ? `<p class="text-sm text-muted" style="margin:0;">${tr('dash_pinned_empty')}</p>`
                  : `<div class="list-stack">
                      ${pinnedItems
                        .map(
                          (p) => `
                        <div class="list-row" data-open-type="${p.type}" data-open-id="${escapeHtml(p.item.id)}">
                          <span class="flex-center truncate"><i class="${p.icon} text-muted"></i> <strong class="truncate">${escapeHtml(p.item.name || p.item.title || p.item.url)}</strong></span>
                          <span class="badge">${tr(p.type)}</span>
                        </div>
                      `
                        )
                        .join('')}
                    </div>`
              }
            </div>

            <!-- Recently Modified Notes -->
            <div class="card">
              <div class="section-header">
                <h3><i class="fa-solid fa-file-pen"></i> ${tr('dash_recent_notes')}</h3>
                <button class="btn btn-ghost btn-xs" data-nav="notes">${tr('dash_view_all')}</button>
              </div>
              ${
                recentNotes.length === 0
                  ? `<p class="text-sm text-muted" style="margin:0;">${tr('dash_recent_notes_empty')}</p>`
                  : `<div class="list-stack">
                      ${recentNotes
                        .map(
                          (n) => `
                        <div class="list-row" data-open-type="note" data-open-id="${escapeHtml(n.id)}">
                          <div style="min-width:0;">
                            <div class="truncate" style="font-weight:600; font-size:13.5px;">${escapeHtml(n.title || tr('common_untitled_note'))}</div>
                            <div class="text-xs text-muted">${Nexus.notes.computeStats(n.content).words} • ${escapeHtml(formatRelative(n.updatedAt))}</div>
                          </div>
                          <i class="fa-solid fa-chevron-${Nexus.i18n && Nexus.i18n.isRTL() ? 'left' : 'right'} text-muted text-xs"></i>
                        </div>
                      `
                        )
                        .join('')}
                    </div>`
              }
            </div>

            <!-- Recently Added Content -->
            <div class="card">
              <div class="section-header">
                <h3><i class="fa-solid fa-clock-rotate-left"></i> ${tr('dash_recent_added')}</h3>
                <button class="btn btn-ghost btn-xs" data-nav="recent">${tr('dash_see_all')}</button>
              </div>
              ${
                recentlyAdded.length === 0
                  ? `<p class="text-sm text-muted" style="margin:0;">${tr('dash_recent_added_empty')}</p>`
                  : `<div class="list-stack">
                      ${recentlyAdded
                        .map(
                          (r) => `
                        <div class="list-row" data-open-type="${r.type}" data-open-id="${escapeHtml(r.item.id)}">
                          <span class="flex-center truncate"><i class="${r.icon} text-muted"></i> <span class="truncate">${escapeHtml(r.item.name || r.item.title || r.item.url)}</span></span>
                          <span class="text-xs text-muted">${escapeHtml(formatRelative(r.item.createdAt))}</span>
                        </div>
                      `
                        )
                        .join('')}
                    </div>`
              }
            </div>
          </div>

          <!-- Right Column -->
          <div style="display:flex; flex-direction:column; gap:16px;">
            <!-- Local Analytics -->
            <div class="card">
              <div class="section-header">
                <h3><i class="fa-solid fa-chart-simple"></i> ${tr('dash_analytics')}</h3>
                <span class="badge">${tr('dash_private_badge')}</span>
              </div>
              <div class="analytics-bars">
                <div class="bar-row">
                  <div class="bar-meta"><span>${tr('dash_kpi_notes')}</span><strong>${notes.length} (${Math.round((notes.length / totalItems) * 100)}%)</strong></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${(notes.length / totalItems) * 100}%; background:#6366f1;"></div></div>
                </div>
                <div class="bar-row">
                  <div class="bar-meta"><span>${tr('dash_kpi_bookmarks')}</span><strong>${bookmarks.length} (${Math.round((bookmarks.length / totalItems) * 100)}%)</strong></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${(bookmarks.length / totalItems) * 100}%; background:#3b82f6;"></div></div>
                </div>
                <div class="bar-row">
                  <div class="bar-meta"><span>${tr('dash_kpi_videos')}</span><strong>${videos.length} (${Math.round((videos.length / totalItems) * 100)}%)</strong></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${(videos.length / totalItems) * 100}%; background:#ef4444;"></div></div>
                </div>
                <div class="bar-row">
                  <div class="bar-meta"><span>${tr('dash_kpi_playlists')}</span><strong>${playlists.length} (${Math.round((playlists.length / totalItems) * 100)}%)</strong></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${(playlists.length / totalItems) * 100}%; background:#10b981;"></div></div>
                </div>
                <div class="bar-row">
                  <div class="bar-meta"><span>${tr('dash_kpi_channels')}</span><strong>${channels.length} (${Math.round((channels.length / totalItems) * 100)}%)</strong></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${(channels.length / totalItems) * 100}%; background:#ec4899;"></div></div>
                </div>
              </div>
              <div class="list-stack mt-3">
                <div class="list-row" style="cursor:default;">
                  <span class="text-sm">${tr('dash_total_words')}</span>
                  <strong>${totalWords.toLocaleString()}</strong>
                </div>
                <div class="list-row" style="cursor:default;">
                  <span class="text-sm">${tr('dash_videos_watched')}</span>
                  <strong>${watchedCount} / ${videos.length}</strong>
                </div>
                <div class="list-row" style="cursor:default;">
                  <span class="text-sm">${tr('dash_categories_count')}</span>
                  <strong>${categories.length}</strong>
                </div>
              </div>
            </div>

            <!-- Recent Activity -->
            <div class="card">
              <div class="section-header">
                <h3><i class="fa-solid fa-bolt"></i> ${tr('dash_recent_activity')}</h3>
              </div>
              ${
                recentActivity.length === 0
                  ? `<p class="text-sm text-muted" style="margin:0;">${tr('dash_activity_empty')}</p>`
                  : `<div class="list-stack">
                      ${recentActivity
                        .map(
                          (a) => `
                        <div class="list-row" style="cursor:default;">
                          <div style="min-width:0;">
                            <div class="text-xs" style="font-weight:600; text-transform:capitalize;">${escapeHtml(
                              tr('activity_' + a.action) === 'activity_' + a.action ? a.action : tr('activity_' + a.action)
                            )} ${escapeHtml(
                              tr('entity_' + a.entityType) === 'entity_' + a.entityType ? a.entityType : tr('entity_' + a.entityType)
                            )}</div>
                            <div class="text-xs text-muted truncate">${escapeHtml(a.title)}</div>
                          </div>
                          <span class="text-xs text-faint">${escapeHtml(formatRelative(a.createdAt))}</span>
                        </div>
                      `
                        )
                        .join('')}
                    </div>`
              }
            </div>
          </div>
        </div>
      `;

      // Bind dashboard actions
      document.getElementById('dash-universal-add').addEventListener('click', () => app.openUniversalQuickAdd());
      document.getElementById('dash-backup-btn').addEventListener('click', () => Nexus.importExport.exportFullBackupJson());
      const bannerBtn = document.getElementById('dash-banner-backup-btn');
      if (bannerBtn) bannerBtn.addEventListener('click', () => Nexus.importExport.exportFullBackupJson());

      document.getElementById('qa-new-note').addEventListener('click', async () => {
        await Nexus.notes.createNote();
        await app.navigate('notes');
      });
      document.getElementById('qa-new-bookmark').addEventListener('click', () => Nexus.bookmarks.openBookmarkModal());
      document.getElementById('qa-new-video').addEventListener('click', () => Nexus.youtube.openVideoModal());
      document.getElementById('qa-new-channel').addEventListener('click', () => Nexus.channels.openChannelModal());
      document.getElementById('qa-new-playlist').addEventListener('click', () => Nexus.playlists.openPlaylistModal());

      container.querySelectorAll('[data-nav]').forEach((el) => {
        el.addEventListener('click', () => {
          if (el.dataset.ytPl) Nexus.youtube.setActiveTab('playlists');
          else if (el.dataset.nav === 'youtube') Nexus.youtube.setActiveTab('videos');
          app.navigate(el.dataset.nav);
        });
      });

      container.querySelectorAll('[data-open-type]').forEach((el) => {
        el.addEventListener('click', () => app.openItem(el.dataset.openType, el.dataset.openId));
      });
    },

    // =======================================================================
    // Favorites View
    // =======================================================================
    async renderFavoritesView(container) {
      const [notes, bookmarks, videos, playlists, channels] = await Promise.all([
        Nexus.db.getAll('notes'),
        Nexus.db.getAll('bookmarks'),
        Nexus.db.getAll('videos'),
        Nexus.db.getAll('playlists'),
        Nexus.db.getAll('channels')
      ]);

      const items = [
        ...notes.filter((x) => x.favorite).map((x) => ({ type: 'note', label: 'Note', icon: 'fa-solid fa-file-lines', item: x })),
        ...bookmarks.filter((x) => x.favorite).map((x) => ({ type: 'bookmark', label: 'Bookmark', icon: 'fa-solid fa-bookmark', item: x })),
        ...videos.filter((x) => x.favorite).map((x) => ({ type: 'video', label: 'Video', icon: 'fa-brands fa-youtube', item: x })),
        ...playlists.filter((x) => x.favorite).map((x) => ({ type: 'playlist', label: 'Playlist', icon: 'fa-solid fa-list-ul', item: x })),
        ...channels.filter((x) => x.favorite).map((x) => ({ type: 'channel', label: 'Channel', icon: 'fa-solid fa-tv', item: x }))
      ].sort((a, b) => Date.parse(b.item.updatedAt || 0) - Date.parse(a.item.updatedAt || 0));

      const filtered = favFilterType === 'all' ? items : items.filter((i) => i.type === favFilterType);
      const { escapeHtml, formatRelative } = Nexus.utils;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-star" style="color:var(--warning); margin-inline-end:8px;"></i>${tr('nav_favorites')}</h1>
            <p>${tr('fav_subtitle', { count: items.length })}</p>
          </div>
          <div class="pill-tabs">
            <button class="pill-tab ${favFilterType === 'all' ? 'active' : ''}" data-ft="all">${tr('all')} (${items.length})</button>
            <button class="pill-tab ${favFilterType === 'note' ? 'active' : ''}" data-ft="note">${tr('nav_notes')}</button>
            <button class="pill-tab ${favFilterType === 'bookmark' ? 'active' : ''}" data-ft="bookmark">${tr('nav_bookmarks')}</button>
            <button class="pill-tab ${favFilterType === 'video' ? 'active' : ''}" data-ft="video">${tr('dash_kpi_videos')}</button>
            <button class="pill-tab ${favFilterType === 'playlist' ? 'active' : ''}" data-ft="playlist">${tr('dash_kpi_playlists')}</button>
            <button class="pill-tab ${favFilterType === 'channel' ? 'active' : ''}" data-ft="channel">${tr('dash_kpi_channels')}</button>
          </div>
        </div>

        ${
          filtered.length === 0
            ? `
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fa-regular fa-star"></i></div>
            <h3>${tr('fav_empty_title')}</h3>
            <p>${tr('fav_empty_desc')}</p>
          </div>
        `
            : `
          <div class="list-stack">
            ${filtered
              .map(
                (entry) => `
              <div class="card card-interactive flex-between" style="cursor:pointer;" data-open-type="${entry.type}" data-open-id="${escapeHtml(entry.item.id)}">
                <div class="flex-center truncate" style="gap:12px;">
                  <div class="search-result-icon"><i class="${entry.icon}"></i></div>
                  <div style="min-width:0;">
                    <div class="truncate" style="font-weight:600;">${escapeHtml(entry.item.name || entry.item.title || entry.item.url)}</div>
                    <div class="text-xs text-muted">${tr(entry.type)} • ${tr('common_updated_at', { time: escapeHtml(formatRelative(entry.item.updatedAt)) })}</div>
                  </div>
                </div>
                <button class="icon-btn btn-xs active" data-unfav-col="${entry.type}" data-unfav-id="${escapeHtml(entry.item.id)}" title="${tr('common_remove_favorite')}" style="width:28px;height:28px;">
                  <i class="fa-solid fa-star"></i>
                </button>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      `;

      container.querySelectorAll('[data-ft]').forEach((btn) => {
        btn.addEventListener('click', () => {
          favFilterType = btn.dataset.ft;
          app.renderFavoritesView(container);
        });
      });

      container.querySelectorAll('[data-open-type]').forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('[data-unfav-id]')) return;
          app.openItem(row.dataset.openType, row.dataset.openId);
        });
      });

      container.querySelectorAll('[data-unfav-id]').forEach((btn) => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const colMap = { note: 'notes', bookmark: 'bookmarks', video: 'videos', playlist: 'playlists', channel: 'channels' };
          const col = colMap[btn.dataset.unfavCol];
          const rec = await Nexus.db.getById(col, btn.dataset.unfavId);
          if (rec) {
            await Nexus.db.save(col, { ...rec, favorite: false });
            await app.refreshBadges();
            await app.renderFavoritesView(container);
          }
        });
      });
    },

    // =======================================================================
    // Recently Added View
    // =======================================================================
    async renderRecentView(container) {
      const [notes, bookmarks, videos, playlists, channels] = await Promise.all([
        Nexus.db.getAll('notes'),
        Nexus.db.getAll('bookmarks'),
        Nexus.db.getAll('videos'),
        Nexus.db.getAll('playlists'),
        Nexus.db.getAll('channels')
      ]);

      const all = [
        ...notes.map((x) => ({ type: 'note', label: 'Note', icon: 'fa-solid fa-file-lines', item: x })),
        ...bookmarks.map((x) => ({ type: 'bookmark', label: 'Bookmark', icon: 'fa-solid fa-bookmark', item: x })),
        ...videos.map((x) => ({ type: 'video', label: 'Video', icon: 'fa-brands fa-youtube', item: x })),
        ...playlists.map((x) => ({ type: 'playlist', label: 'Playlist', icon: 'fa-solid fa-list-ul', item: x })),
        ...channels.map((x) => ({ type: 'channel', label: 'Channel', icon: 'fa-solid fa-tv', item: x }))
      ].sort((a, b) => Date.parse(b.item.createdAt || 0) - Date.parse(a.item.createdAt || 0));

      const filtered = recentFilterType === 'all' ? all : all.filter((i) => i.type === recentFilterType);
      const { escapeHtml, formatDateTime, formatRelative } = Nexus.utils;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-clock-rotate-left text-muted" style="margin-inline-end:8px;"></i>${tr('nav_recent')}</h1>
            <p>${tr('recent_subtitle')}</p>
          </div>
          <div class="pill-tabs">
            <button class="pill-tab ${recentFilterType === 'all' ? 'active' : ''}" data-rt="all">${tr('all')}</button>
            <button class="pill-tab ${recentFilterType === 'note' ? 'active' : ''}" data-rt="note">${tr('nav_notes')}</button>
            <button class="pill-tab ${recentFilterType === 'bookmark' ? 'active' : ''}" data-rt="bookmark">${tr('nav_bookmarks')}</button>
            <button class="pill-tab ${recentFilterType === 'video' ? 'active' : ''}" data-rt="video">${tr('dash_kpi_videos')}</button>
            <button class="pill-tab ${recentFilterType === 'playlist' ? 'active' : ''}" data-rt="playlist">${tr('dash_kpi_playlists')}</button>
            <button class="pill-tab ${recentFilterType === 'channel' ? 'active' : ''}" data-rt="channel">${tr('dash_kpi_channels')}</button>
          </div>
        </div>

        ${
          filtered.length === 0
            ? `<div class="empty-state"><div class="empty-state-icon"><i class="fa-regular fa-clock"></i></div><h3>${tr('recent_empty_title')}</h3><p>${tr('recent_empty_desc')}</p></div>`
            : `
          <div class="list-stack">
            ${filtered
              .slice(0, 60)
              .map(
                (entry) => `
              <div class="card card-interactive flex-between" style="cursor:pointer;" data-open-type="${entry.type}" data-open-id="${escapeHtml(entry.item.id)}">
                <div class="flex-center truncate" style="gap:12px;">
                  <div class="search-result-icon"><i class="${entry.icon}"></i></div>
                  <div style="min-width:0;">
                    <div class="truncate" style="font-weight:600;">${escapeHtml(entry.item.name || entry.item.title || entry.item.url)}</div>
                    <div class="text-xs text-muted">${tr(entry.type)} • ${tr('common_added_at', { time: escapeHtml(formatDateTime(entry.item.createdAt)) })}</div>
                  </div>
                </div>
                <span class="badge">${escapeHtml(formatRelative(entry.item.createdAt))}</span>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      `;

      container.querySelectorAll('[data-rt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          recentFilterType = btn.dataset.rt;
          app.renderRecentView(container);
        });
      });

      container.querySelectorAll('[data-open-type]').forEach((row) => {
        row.addEventListener('click', () => app.openItem(row.dataset.openType, row.dataset.openId));
      });
    },

    // =======================================================================
    // Trash (Recently Deleted) View
    // =======================================================================
    async renderTrashView(container) {
      const trashed = await app._getTrashedItems();
      const { escapeHtml, formatRelative } = Nexus.utils;

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-trash-can text-muted" style="margin-inline-end:8px;"></i>${tr('nav_trash')}</h1>
            <p>${tr('trash_subtitle', { count: trashed.length })}</p>
          </div>
          ${
            trashed.length > 0
              ? `
            <div class="toolbar-group">
              <button class="btn btn-sm" id="trash-restore-all"><i class="fa-solid fa-rotate-left"></i> ${tr('trash_restore_all')}</button>
              <button class="btn btn-danger btn-sm" id="trash-empty-btn"><i class="fa-solid fa-fire"></i> ${tr('trash_empty_btn')}</button>
            </div>
          `
              : ''
          }
        </div>

        ${
          trashed.length === 0
            ? `
          <div class="empty-state">
            <div class="empty-state-icon"><i class="fa-solid fa-trash-can"></i></div>
            <h3>${tr('trash_empty_title')}</h3>
            <p>${tr('trash_empty_desc')}</p>
          </div>
        `
            : `
          <div class="list-stack">
            ${trashed
              .map(
                (t) => `
              <div class="card flex-between flex-wrap" style="gap:10px;">
                <div class="flex-center truncate" style="gap:12px;">
                  <div class="search-result-icon"><i class="${t._icon}"></i></div>
                  <div style="min-width:0;">
                    <div class="truncate" style="font-weight:600;">${escapeHtml(t.name || t.title || t.url || tr('common_untitled'))}</div>
                    <div class="text-xs text-muted">${t._typeLabel} • ${escapeHtml(formatRelative(t.trashedAt || t.updatedAt))}</div>
                  </div>
                </div>
                <div class="flex-center" style="gap:6px;">
                  <button class="btn btn-sm" data-trash-restore="${t._collection}" data-trash-id="${escapeHtml(t.id)}"><i class="fa-solid fa-rotate-left"></i> ${tr('restore')}</button>
                  <button class="btn btn-danger btn-sm" data-trash-purge="${t._collection}" data-trash-id="${escapeHtml(t.id)}"><i class="fa-solid fa-xmark"></i> ${tr('trash_delete_forever')}</button>
                </div>
              </div>
            `
              )
              .join('')}
          </div>
        `
        }
      `;

      const restoreAll = document.getElementById('trash-restore-all');
      if (restoreAll) {
        restoreAll.addEventListener('click', async () => {
          for (const t of trashed) {
            await Nexus.db.restore(t._collection, t.id);
          }
          await app.refreshBadges();
          app.toast(tr('app_restore_success', { count: trashed.length }), 'success');
          await app.renderTrashView(container);
        });
      }

      const emptyBtn = document.getElementById('trash-empty-btn');
      if (emptyBtn) {
        emptyBtn.addEventListener('click', () => {
          app.confirm(tr('app_delete_all_confirm', { count: trashed.length }), async () => {
            for (const t of trashed) {
              await Nexus.db.remove(t._collection, t.id);
            }
            await app.refreshBadges();
            app.toast(tr('app_trash_emptied'), 'info');
            await app.renderTrashView(container);
          });
        });
      }

      container.querySelectorAll('[data-trash-restore]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await Nexus.db.restore(btn.dataset.trashRestore, btn.dataset.trashId);
          await app.refreshBadges();
          app.toast(tr('app_item_restored'), 'success');
          await app.renderTrashView(container);
        });
      });

      container.querySelectorAll('[data-trash-purge]').forEach((btn) => {
        btn.addEventListener('click', () => {
          app.confirm(tr('app_delete_one_confirm'), async () => {
            await Nexus.db.remove(btn.dataset.trashPurge, btn.dataset.trashId);
            await app.refreshBadges();
            app.toast(tr('app_item_deleted'), 'info');
            await app.renderTrashView(container);
          });
        });
      });
    },

    // =======================================================================
    // Universal Quick Add / Smart Capture Dialog
    // =======================================================================
    openUniversalQuickAdd() {
      let detectedType = 'note'; // 'note' | 'bookmark' | 'youtube' | 'channel'
      const detectContentType = (text) => {
        const trimmed = text.trim();
        if (!trimmed) return 'note';
        if (Nexus.youtube.extractVideoId(trimmed)) return 'youtube';
        if (Nexus.channels && Nexus.channels.parseChannelUrl(trimmed)) return 'channel';
        if (/^(https?:\/\/|www\.)[^\s]+$/i.test(trimmed) || /^[a-z0-9-]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(trimmed)) {
          return 'bookmark';
        }
        return 'note';
      };

      app.openModal({
        title: tr('qa_modal_title'),
        bodyHtml: `
          <div class="form-group">
            <label class="form-label" for="qa-smart-input">${tr('qa_prompt_label')}</label>
            <textarea id="qa-smart-input" class="textarea" style="min-height:110px;" placeholder="${tr('qa_prompt_ph')}"></textarea>
          </div>
          <div class="flex-between flex-wrap mb-2" style="gap:8px;">
            <span class="text-xs text-muted" id="qa-detect-label">${tr('qa_auto_detected')} <strong>${tr('qa_type_note')}</strong></span>
            <div class="pill-tabs">
              <button type="button" class="pill-tab active" data-qa-mode="note">${tr('note')}</button>
              <button type="button" class="pill-tab" data-qa-mode="bookmark">${tr('bookmark')}</button>
              <button type="button" class="pill-tab" data-qa-mode="youtube">${tr('qa_type_youtube')}</button>
              <button type="button" class="pill-tab" data-qa-mode="channel">${tr('qa_type_channel')}</button>
            </div>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label" for="qa-title-input">${tr('qa_title_opt')}</label>
            <input type="text" id="qa-title-input" class="input" placeholder="${tr('title')}..." />
          </div>
        `,
        footerButtons: [
          { label: tr('qa_more_opts'), className: 'btn', onClick: () => {
            const val = document.getElementById('qa-smart-input').value.trim();
            const title = document.getElementById('qa-title-input').value.trim();
            app.closeModal();
            if (detectedType === 'youtube') Nexus.youtube.openVideoModal(null, { url: val, title });
            else if (detectedType === 'channel') Nexus.channels.openChannelModal(null, { url: val, name: title });
            else if (detectedType === 'bookmark') Nexus.bookmarks.openBookmarkModal(null, { url: val, title });
            else Nexus.notes.createNote({ title: title || 'Quick Note', content: val }).then(() => app.navigate('notes'));
          }},
          {
            label: tr('qa_quick_save'),
            className: 'btn btn-primary',
            onClick: async () => {
              const raw = document.getElementById('qa-smart-input').value.trim();
              const title = document.getElementById('qa-title-input').value.trim();
              if (!raw) {
                app.toast(tr('qa_enter_content'), 'warning');
                return;
              }

              if (detectedType === 'channel') {
                const parsed = Nexus.channels.parseChannelUrl(raw);
                if (!parsed) {
                  app.toast(tr('qa_invalid_ch'), 'warning');
                  return;
                }
                const dup = await Nexus.channels.findDuplicate(parsed);
                if (dup) {
                  app.toast(tr('qa_dup_channel', { name: dup.name }), 'warning');
                  return;
                }
                const chName = title || parsed.suggestedName || parsed.handle;
                const saved = await Nexus.db.save('channels', {
                  name: chName,
                  title: chName,
                  handle: parsed.handle,
                  url: parsed.url,
                  channelKey: parsed.channelKey,
                  categories: [],
                  tags: [],
                  trashed: false
                });
                await Nexus.db.logActivity('channels', 'created', saved.name, saved.id);
                await app.refreshBadges();
                app.closeModal();
                app.toast(tr('qa_channel_saved'), 'success');
                if (currentView === 'channels' || currentView === 'dashboard') app.navigate(currentView);
              } else if (detectedType === 'youtube') {
                const vid = Nexus.youtube.extractVideoId(raw);
                if (!vid) {
                  app.toast(tr('qa_invalid_yt'), 'warning');
                  return;
                }
                const dup = await Nexus.youtube.findDuplicateByVideoId(vid);
                if (dup) {
                  app.toast(tr('qa_dup_video', { title: dup.title }), 'warning');
                  return;
                }
                await Nexus.db.save('videos', {
                  videoId: vid,
                  url: Nexus.youtube.buildWatchUrl(vid),
                  thumbnail: Nexus.youtube.getThumbnailUrl(vid),
                  title: title || `${tr('qa_type_youtube')} (${vid})`,
                  trashed: false
                });
                await app.refreshBadges();
                app.closeModal();
                app.toast(tr('qa_video_saved'), 'success');
                if (currentView === 'youtube' || currentView === 'dashboard') app.navigate(currentView);
              } else if (detectedType === 'bookmark') {
                const url = Nexus.utils.normalizeUrl(raw);
                const domain = Nexus.utils.extractDomain(url);
                const dup = await Nexus.bookmarks.findDuplicateByUrl(url);
                if (dup) {
                  app.toast(tr('qa_dup_bookmark', { title: dup.title }), 'warning');
                  return;
                }
                await Nexus.db.save('bookmarks', {
                  url,
                  domain,
                  title: title || domain || url,
                  favicon: Nexus.bookmarks.buildFaviconUrl(url),
                  trashed: false
                });
                await app.refreshBadges();
                app.closeModal();
                app.toast(tr('qa_bookmark_saved'), 'success');
                if (currentView === 'bookmarks' || currentView === 'dashboard') app.navigate(currentView);
              } else {
                const firstLine = raw.split('\n')[0].replace(/^#+\s*/, '').slice(0, 60);
                const created = await Nexus.notes.createNote({
                  title: title || firstLine || tr('qa_type_note'),
                  content: raw
                });
                app.closeModal();
                app.toast(tr('qa_note_saved'), 'success');
                if (currentView === 'notes') Nexus.notes.openNoteById(created.id);
                else if (currentView === 'dashboard') app.navigate('dashboard');
              }
            }
          }
        ]
      });

      const input = document.getElementById('qa-smart-input');
      const label = document.getElementById('qa-detect-label');
      const setMode = (mode, isAuto = false) => {
        detectedType = mode;
        const names = {
          note: tr('qa_type_note'),
          bookmark: tr('qa_type_bookmark'),
          youtube: tr('qa_type_youtube'),
          channel: tr('qa_type_channel')
        };
        label.innerHTML = `${isAuto ? tr('qa_auto_detected') : tr('qa_selected')} <strong>${names[mode]}</strong>`;
        document.querySelectorAll('[data-qa-mode]').forEach((b) =>
          b.classList.toggle('active', b.dataset.qaMode === mode)
        );
      };

      input.addEventListener('input', () => {
        setMode(detectContentType(input.value), true);
      });
      document.querySelectorAll('[data-qa-mode]').forEach((btn) => {
        btn.addEventListener('click', () => setMode(btn.dataset.qaMode, false));
      });
      setTimeout(() => input.focus(), 40);
    },

    // =======================================================================
    // Notifications, Shortcuts, Modals, and Toasts
    // =======================================================================
    async renderNotificationsBadge() {
      const list = await Nexus.db.getNotifications();
      const unread = list.filter((n) => !n.read).length;
      const badge = document.getElementById('notifications-badge');
      if (badge) {
        badge.textContent = String(unread);
        badge.classList.toggle('visible', unread > 0);
      }
    },

    async _renderNotificationsList() {
      const list = await Nexus.db.getNotifications();
      const el = document.getElementById('notifications-list');
      const { escapeHtml, formatRelative } = Nexus.utils;
      if (!list.length) {
        el.innerHTML = `<div class="text-sm text-muted" style="padding:16px; text-align:center;">${tr('no_notifications')}</div>`;
        return;
      }
      el.innerHTML = list
        .map(
          (n) => `
        <div class="list-row" style="cursor:default; align-items:flex-start; ${!n.read ? 'border-color:var(--accent-border); background:var(--accent-soft);' : ''}">
          <div style="min-width:0; flex:1;">
            <div class="text-xs" style="font-weight:700;">${escapeHtml(n.title)}</div>
            <div class="text-xs text-muted">${escapeHtml(n.message)}</div>
          </div>
          <span class="text-xs text-faint">${escapeHtml(formatRelative(n.createdAt))}</span>
        </div>
      `
        )
        .join('');
    },

    openShortcutsModal() {
      app.openModal({
        title: tr('shortcuts_title'),
        bodyHtml: `
          <div class="list-stack">
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_search')}</span><kbd class="kbd-hint">Ctrl+K or /</kbd></div>
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_capture')}</span><kbd class="kbd-hint">Ctrl+Shift+A</kbd></div>
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_sidebar')}</span><kbd class="kbd-hint">[</kbd></div>
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_goto1')}</span><kbd class="kbd-hint">G then D / N / B / Y / H</kbd></div>
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_goto2')}</span><kbd class="kbd-hint">G then C / F / R / T</kbd></div>
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_goto3')}</span><kbd class="kbd-hint">G then I / S</kbd></div>
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_editor')}</span><kbd class="kbd-hint">Ctrl+S</kbd></div>
            <div class="list-row" style="cursor:default;"><span>${tr('app_shortcut_close')}</span><kbd class="kbd-hint">Esc</kbd></div>
          </div>
        `,
        footerButtons: [{ label: tr('got_it'), className: 'btn btn-primary', onClick: () => app.closeModal() }]
      });
    },

    _stopModalMedia() {
      const bodyEl = document.getElementById('modal-body');
      if (!bodyEl) return;
      bodyEl.querySelectorAll('iframe').forEach((iframe) => {
        try {
          if (iframe.contentWindow) {
            iframe.contentWindow.postMessage(
              JSON.stringify({ event: 'command', func: 'stopVideo', args: [] }),
              '*'
            );
          }
        } catch (_) {}
        iframe.src = 'about:blank';
        iframe.remove();
      });
      bodyEl.querySelectorAll('video, audio').forEach((media) => {
        media.pause();
        media.removeAttribute('src');
        media.load();
      });
    },

    openModal({ title, bodyHtml, footerButtons = [], size = '' }) {
      app._stopModalMedia();
      const backdrop = document.getElementById('modal-backdrop');
      const dialog = document.getElementById('modal-dialog');
      const titleEl = document.getElementById('modal-title');
      const bodyEl = document.getElementById('modal-body');
      const footerEl = document.getElementById('modal-footer');

      dialog.className = `modal-dialog ${size === 'lg' ? 'modal-lg' : size === 'xl' ? 'modal-xl' : ''}`;
      titleEl.textContent = title || 'nolest';
      bodyEl.innerHTML = bodyHtml || '';
      footerEl.innerHTML = '';

      footerButtons.forEach((btnCfg) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = btnCfg.className || 'btn';
        btn.textContent = btnCfg.label;
        btn.addEventListener('click', () => {
          if (btnCfg.onClick) btnCfg.onClick();
        });
        footerEl.appendChild(btn);
      });

      backdrop.classList.add('open');
    },

    closeModal() {
      const backdrop = document.getElementById('modal-backdrop');
      backdrop.classList.remove('open');
      app._stopModalMedia();
      const bodyEl = document.getElementById('modal-body');
      const footerEl = document.getElementById('modal-footer');
      if (bodyEl) bodyEl.innerHTML = '';
      if (footerEl) footerEl.innerHTML = '';
      if (modalOnClose) {
        const cb = modalOnClose;
        modalOnClose = null;
        cb();
      }
    },

    confirm(message, onConfirm) {
      app.openModal({
        title: tr('common_confirm_title'),
        bodyHtml: `<p style="margin:0;">${Nexus.utils.escapeHtml(message)}</p>`,
        footerButtons: [
          { label: tr('cancel'), className: 'btn', onClick: () => app.closeModal() },
          {
            label: tr('confirm'),
            className: 'btn btn-primary',
            onClick: async () => {
              app.closeModal();
              if (onConfirm) await onConfirm();
            }
          }
        ]
      });
    },

    toast(message, level = 'info', duration = 3000) {
      const container = document.getElementById('toast-container');
      if (!container) return;
      const icons = {
        success: 'fa-solid fa-circle-check',
        error: 'fa-solid fa-circle-exclamation',
        warning: 'fa-solid fa-triangle-exclamation',
        info: 'fa-solid fa-circle-info'
      };
      const el = document.createElement('div');
      el.className = `toast ${level}`;
      el.innerHTML = `<i class="${icons[level] || icons.info}"></i><span style="flex:1;">${Nexus.utils.escapeHtml(message)}</span>`;
      container.appendChild(el);
      setTimeout(() => {
        el.style.opacity = '0';
        setTimeout(() => el.remove(), 200);
      }, duration);
    },

    toastWithUndo(message, onUndo, duration = 5000) {
      const container = document.getElementById('toast-container');
      if (!container) return;
      const el = document.createElement('div');
      el.className = 'toast info';
      el.innerHTML = `<i class="fa-solid fa-trash-can"></i><span style="flex:1;">${Nexus.utils.escapeHtml(message)}</span>`;
      const undoBtn = document.createElement('button');
      undoBtn.className = 'btn btn-xs btn-primary';
      undoBtn.textContent = tr('common_undo');
      undoBtn.addEventListener('click', async () => {
        el.remove();
        await onUndo();
        app.toast(tr('app_action_undone'), 'success');
      });
      el.appendChild(undoBtn);
      container.appendChild(el);
      setTimeout(() => {
        if (el.parentNode) {
          el.style.opacity = '0';
          setTimeout(() => el.remove(), 200);
        }
      }, duration);
    },

    async bulkTrash(collection, ids, onAfter) {
      const targetIds = Array.from(new Set(ids || [])).filter(Boolean);
      if (targetIds.length === 0) return;
      await Promise.all(targetIds.map((id) => Nexus.db.trash(collection, id)));
      await app.refreshBadges();
      app.toastWithUndo(tr('bulk_trashed_toast', { count: targetIds.length }), async () => {
        await Promise.all(targetIds.map((id) => Nexus.db.restore(collection, id)));
        await app.refreshBadges();
        if (onAfter) await onAfter();
      });
      if (onAfter) await onAfter();
    },

    renderBulkBarHtml({ selectedCount, totalCount, prefix }) {
      const allSelected = totalCount > 0 && selectedCount === totalCount;
      return `
        <div class="bulk-bar" id="${prefix}-bulk-bar">
          <div class="flex-center">
            <strong>${tr('bulk_selected_count', { count: selectedCount })}</strong>
            <button type="button" class="btn btn-xs" id="${prefix}-bulk-select-all">
              ${allSelected ? tr('bulk_deselect_all') : tr('bulk_select_all')}
            </button>
            <button type="button" class="btn btn-xs" id="${prefix}-bulk-cancel">${tr('cancel')}</button>
          </div>
          <button type="button" class="btn btn-danger btn-xs" id="${prefix}-bulk-delete" ${selectedCount === 0 ? 'disabled' : ''}>
            <i class="fa-solid fa-trash-can"></i> ${tr('bulk_delete_selected', { count: selectedCount })}
          </button>
        </div>
      `;
    },

    bindBulkBar({ prefix, visibleIds, selectedSet, onChange, onDelete }) {
      const selAllBtn = document.getElementById(`${prefix}-bulk-select-all`);
      const cancelBtn = document.getElementById(`${prefix}-bulk-cancel`);
      const delBtn = document.getElementById(`${prefix}-bulk-delete`);
      if (selAllBtn) {
        selAllBtn.addEventListener('click', () => {
          const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedSet.has(id));
          if (allSelected) {
            visibleIds.forEach((id) => selectedSet.delete(id));
          } else {
            visibleIds.forEach((id) => selectedSet.add(id));
          }
          onChange(true);
        });
      }
      if (cancelBtn) {
        cancelBtn.addEventListener('click', () => {
          selectedSet.clear();
          onChange(false);
        });
      }
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          if (selectedSet.size === 0) return;
          app.confirm(tr('bulk_delete_confirm', { count: selectedSet.size }), async () => {
            await onDelete(Array.from(selectedSet));
          });
        });
      }
    }
  };

  Nexus.app = app;

  document.addEventListener('DOMContentLoaded', () => {
    app.init().catch((err) => {
      console.error('[Nexus] Initialization error:', err);
    });
  });
})(window);
