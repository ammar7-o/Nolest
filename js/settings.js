/**
 * Nexus Settings Module
 * Manages user preferences, theme, accent colors, typography, density,
 * startup view, backup reminders, and storage administration.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function tr(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  const DEFAULT_SETTINGS = {
    id: 'user_preferences',
    theme: 'dark', // 'light' | 'dark' | 'system'
    accent: 'indigo',
    customAccentHex: '#6366f1',
    font: 'sans', // 'sans' | 'mono' | 'serif'
    fontSize: 15,
    density: 'comfortable', // 'comfortable' | 'compact'
    sidebarCollapsed: false,
    showSidebarCounts: true,
    defaultView: 'dashboard',
    backupReminderDays: 7,
    bookmarksLayout: 'grid',
    language: 'en'
  };

  const ACCENT_OPTIONS = [
    { id: 'indigo', labelKey: 'acc_indigo', color: '#6366f1' },
    { id: 'blue', labelKey: 'acc_blue', color: '#3b82f6' },
    { id: 'emerald', labelKey: 'acc_emerald', color: '#10b981' },
    { id: 'violet', labelKey: 'acc_violet', color: '#8b5cf6' },
    { id: 'rose', labelKey: 'acc_rose', color: '#f43f5e' },
    { id: 'amber', labelKey: 'acc_amber', color: '#f59e0b' },
    { id: 'teal', labelKey: 'acc_teal', color: '#14b8a6' },
    { id: 'custom', labelKey: 'set_custom_accent', color: '#6366f1' }
  ];

  let currentSettings = { ...DEFAULT_SETTINGS };
  let mediaQueryListenerBound = false;

  const settings = {
    DEFAULT_SETTINGS,

    async load() {
      const saved = await Nexus.db.getById('settings', 'user_preferences');
      currentSettings = { ...DEFAULT_SETTINGS, ...(saved || {}) };
      if (!saved) {
        // First run: start in Arabic when the browser prefers it.
        const prefersArabic =
          typeof navigator !== 'undefined' && /^ar\b/i.test(navigator.language || '');
        if (prefersArabic) currentSettings.language = 'ar';
        await Nexus.db.save('settings', currentSettings);
      }
      settings.apply();

      if (!mediaQueryListenerBound && window.matchMedia) {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
          if (currentSettings.theme === 'system') {
            settings.apply();
          }
        });
        mediaQueryListenerBound = true;
      }

      return currentSettings;
    },

    getAll() {
      return { ...currentSettings };
    },

    get(key) {
      return currentSettings[key];
    },

    async update(patch) {
      currentSettings = { ...currentSettings, ...patch, id: 'user_preferences' };
      await Nexus.db.save('settings', currentSettings);
      settings.apply();
      return currentSettings;
    },

    resolveEffectiveTheme() {
      if (currentSettings.theme === 'system') {
        const prefersDark =
          window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        return prefersDark ? 'dark' : 'light';
      }
      return currentSettings.theme === 'light' ? 'light' : 'dark';
    },

    apply() {
      const root = document.documentElement;
      const effectiveTheme = settings.resolveEffectiveTheme();
      root.setAttribute('data-theme', effectiveTheme);
      root.setAttribute('data-density', currentSettings.density || 'comfortable');
      root.setAttribute('data-font', currentSettings.font || 'sans');
      root.style.setProperty('--font-size-base', `${currentSettings.fontSize || 15}px`);

      if (currentSettings.accent === 'custom' && currentSettings.customAccentHex) {
        root.removeAttribute('data-accent');
        const hex = currentSettings.customAccentHex;
        root.style.setProperty('--accent', hex);
        root.style.setProperty('--accent-hover', hex);
        root.style.setProperty('--accent-soft', settings._hexToRgba(hex, 0.14));
        root.style.setProperty('--accent-border', settings._hexToRgba(hex, 0.38));
      } else {
        root.style.removeProperty('--accent');
        root.style.removeProperty('--accent-hover');
        root.style.removeProperty('--accent-soft');
        root.style.removeProperty('--accent-border');
        root.setAttribute('data-accent', currentSettings.accent || 'indigo');
      }

      // Highlight.js theme switching
      const lightLink = document.getElementById('hljs-theme-light');
      const darkLink = document.getElementById('hljs-theme-dark');
      if (lightLink && darkLink) {
        lightLink.disabled = effectiveTheme === 'dark';
        darkLink.disabled = effectiveTheme !== 'dark';
      }

      // Topbar theme icon
      const themeIcon = document.getElementById('theme-toggle-icon');
      if (themeIcon) {
        themeIcon.className = effectiveTheme === 'dark' ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
      }

      // Sidebar state
      const appShell = document.getElementById('app-shell');
      const expandBtn = document.getElementById('sidebar-expand-btn');
      if (appShell) {
        appShell.classList.toggle('sidebar-collapsed', !!currentSettings.sidebarCollapsed);
      }
      if (expandBtn) {
        expandBtn.style.display = currentSettings.sidebarCollapsed ? 'inline-flex' : 'none';
      }

      // Language & direction
      if (Nexus.i18n) {
        Nexus.i18n.setLanguage(currentSettings.language || 'en');
      }

      // Sidebar counts visibility
      document.querySelectorAll('.nav-badge').forEach((el) => {
        el.style.display = currentSettings.showSidebarCounts ? '' : 'none';
      });
    },

    async toggleLanguage() {
      const next = currentSettings.language === 'ar' ? 'en' : 'ar';
      await settings.update({ language: next });
      if (Nexus.app && Nexus.app.navigate) {
        await Nexus.app.navigate(Nexus.app.getCurrentView());
      }
    },

    _hexToRgba(hex, alpha) {
      const clean = hex.replace('#', '');
      if (clean.length !== 6) return `rgba(99, 102, 241, ${alpha})`;
      const r = parseInt(clean.slice(0, 2), 16);
      const g = parseInt(clean.slice(2, 4), 16);
      const b = parseInt(clean.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    },

    async toggleTheme() {
      const current = settings.resolveEffectiveTheme();
      const next = current === 'dark' ? 'light' : 'dark';
      await settings.update({ theme: next });
      Nexus.app.toast(tr('set_switch_theme', { theme: next === 'dark' ? tr('set_dark') : tr('set_light') }), 'info');
      if (Nexus.app.getCurrentView() === 'settings') {
        await settings.renderView(document.getElementById('view-container'));
      }
    },

    async renderView(container) {
      const s = settings.getAll();
      const stats = await Nexus.db.getStorageStats();
      const lastBackup = await Nexus.db.getMeta('lastBackupAt');
      const syncConfig = Nexus.sync
        ? await Nexus.sync.getConfig()
        : { provider: 'none', enabled: false, autoSync: false, dropboxAppKey: '', dropboxRefreshToken: '', dropboxAccount: '', webdavUrl: '', webdavUsername: '', webdavPassword: '' };
      const syncStatus = Nexus.sync ? await Nexus.sync.getStatus() : {};
      const syncBusy = Nexus.sync ? Nexus.sync.isSyncing() : false;
      const fileStatus = Nexus.fileStore
        ? await Nexus.fileStore.getStatus()
        : { supported: false, standalone: false, linked: false, fileName: '', permission: null, autoSave: false, lastSaveAt: null, lastError: null };
      const { escapeHtml, formatBytes, formatDateTime } = Nexus.utils;

      const quotaUsed = stats.quotaInfo && stats.quotaInfo.usage ? formatBytes(stats.quotaInfo.usage) : formatBytes(stats.estimatedBytes);
      const quotaTotal = stats.quotaInfo && stats.quotaInfo.quota ? formatBytes(stats.quotaInfo.quota) : tr('set_browser_limit');

      const t = Nexus.i18n ? Nexus.i18n.t : (k) => k;
      const syncProvider = syncConfig.provider || 'none';
      const syncConnected = !!(syncConfig.dropboxRefreshToken && String(syncConfig.dropboxRefreshToken).trim());
      const syncStatusLabel = syncBusy
        ? t('set_sync_busy')
        : syncStatus.lastResult === 'success'
          ? t('set_sync_status_success')
          : syncStatus.lastResult === 'error'
            ? t('set_sync_status_error')
            : t('set_sync_status_idle');
      const syncLastText = syncStatus.lastSyncAt ? formatDateTime(syncStatus.lastSyncAt) : t('set_sync_never');
      const dropboxRedirect = Nexus.sync ? Nexus.sync.getDropboxRedirectUri() : '';
      const fileLastText = fileStatus.lastSaveAt ? formatDateTime(fileStatus.lastSaveAt) : t('set_sync_never');
      const filePermissionText = fileStatus.permission === 'granted' ? t('set_file_permission_granted') : t('set_file_permission_needed');

      const purgeSections = [
        { id: 'notes', label: t('nav_notes'), icon: 'fa-solid fa-file-lines', count: stats.counts.notes || 0 },
        { id: 'bookmarks', label: t('nav_bookmarks'), icon: 'fa-solid fa-bookmark', count: stats.counts.bookmarks || 0 },
        {
          id: 'videos',
          label: t('nav_youtube'),
          icon: 'fa-brands fa-youtube',
          count: stats.counts.videos || 0
        },
        {
          id: 'playlists',
          label: t('dash_kpi_playlists'),
          icon: 'fa-solid fa-list-ul',
          count: stats.counts.playlists || 0
        },
        {
          id: 'channels',
          label: t('nav_channels'),
          icon: 'fa-solid fa-tv',
          count: stats.counts.channels || 0
        },
        { id: 'categories', label: t('categories'), icon: 'fa-solid fa-tags', count: stats.counts.categories || 0 }
      ];

      container.innerHTML = `
        <div class="view-header">
          <div class="view-header-title">
            <h1><i class="fa-solid fa-sliders text-muted" style="margin-inline-end:8px;"></i>${t('set_title')}</h1>
            <p>${t('set_subtitle')}</p>
          </div>
          <div class="toolbar-group">
            <button class="btn btn-sm" id="settings-export-btn"><i class="fa-solid fa-download"></i> ${t('set_export')}</button>
            <button class="btn btn-sm" id="settings-import-btn"><i class="fa-solid fa-upload"></i> ${t('set_restore')}</button>
            <input type="file" id="settings-import-file" accept=".json" hidden />
          </div>
        </div>

        <div class="dashboard-grid" style="grid-template-columns: repeat(auto-fit, minmax(360px, 1fr));">
          <!-- Appearance -->
          <div class="card">
            <div class="section-header">
              <h3><i class="fa-solid fa-palette"></i> ${t('set_appearance')}</h3>
            </div>

            <div class="form-group">
              <label class="form-label">${t('set_language')}</label>
              <div class="pill-tabs" id="settings-lang-tabs">
                <button class="pill-tab ${(s.language || 'en') === 'en' ? 'active' : ''}" data-lang-val="en">English (LTR)</button>
                <button class="pill-tab ${s.language === 'ar' ? 'active' : ''}" data-lang-val="ar">العربية (RTL)</button>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">${t('set_theme_mode')}</label>
              <div class="pill-tabs" id="settings-theme-tabs">
                <button class="pill-tab ${s.theme === 'light' ? 'active' : ''}" data-theme-val="light"><i class="fa-solid fa-sun"></i> ${t('set_light')}</button>
                <button class="pill-tab ${s.theme === 'dark' ? 'active' : ''}" data-theme-val="dark"><i class="fa-solid fa-moon"></i> ${t('set_dark')}</button>
                <button class="pill-tab ${s.theme === 'system' ? 'active' : ''}" data-theme-val="system"><i class="fa-solid fa-desktop"></i> ${t('set_system')}</button>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">${t('set_accent')}</label>
              <div class="flex-center flex-wrap" id="settings-accent-swatches">
                ${ACCENT_OPTIONS.filter((a) => a.id !== 'custom')
                  .map(
                    (a) => `
                  <button
                    class="btn btn-xs ${s.accent === a.id ? 'btn-primary' : ''}"
                    data-accent-val="${a.id}"
                    style="${s.accent === a.id ? '' : `border-color:${a.color}55;`}"
                  >
                    <span style="width:10px;height:10px;border-radius:50%;background:${a.color};display:inline-block;"></span>
                    ${t(a.labelKey)}
                  </button>
                `
                  )
                  .join('')}
                <label class="btn btn-xs ${s.accent === 'custom' ? 'btn-primary' : ''}" title="${t('set_pick_custom')}">
                  <input type="color" id="settings-custom-color" value="${escapeHtml(s.customAccentHex || '#6366f1')}" style="width:18px;height:18px;border:none;padding:0;background:transparent;cursor:pointer;" />
                  ${t('set_custom_accent')}
                </label>
              </div>
            </div>

            <div class="form-row">
              <div class="form-group">
                <label class="form-label" for="settings-font-select">${t('set_typography')}</label>
                <select id="settings-font-select" class="select">
                  <option value="sans" ${s.font === 'sans' ? 'selected' : ''}>${t('set_font_sans')}</option>
                  <option value="mono" ${s.font === 'mono' ? 'selected' : ''}>${t('set_font_mono')}</option>
                  <option value="serif" ${s.font === 'serif' ? 'selected' : ''}>${t('set_font_serif')}</option>
                </select>
              </div>

              <div class="form-group">
                <label class="form-label" for="settings-fontsize-select">${t('set_font_size')}</label>
                <select id="settings-fontsize-select" class="select">
                  <option value="14" ${Number(s.fontSize) === 14 ? 'selected' : ''}>14px</option>
                  <option value="15" ${Number(s.fontSize) === 15 ? 'selected' : ''}>15px</option>
                  <option value="16" ${Number(s.fontSize) === 16 ? 'selected' : ''}>16px</option>
                  <option value="17" ${Number(s.fontSize) === 17 ? 'selected' : ''}>17px</option>
                </select>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">${t('set_density')}</label>
              <div class="pill-tabs" id="settings-density-tabs">
                <button class="pill-tab ${s.density === 'comfortable' ? 'active' : ''}" data-density-val="comfortable">${t('set_comfortable')}</button>
                <button class="pill-tab ${s.density === 'compact' ? 'active' : ''}" data-density-val="compact">${t('set_compact')}</button>
              </div>
            </div>
          </div>

          <!-- Workspace Preferences -->
          <div class="card">
            <div class="section-header">
              <h3><i class="fa-solid fa-compass"></i> ${t('set_workspace_nav')}</h3>
            </div>

            <div class="form-group">
              <label class="form-label" for="settings-default-view">${t('set_default_page')}</label>
              <select id="settings-default-view" class="select">
                <option value="dashboard" ${s.defaultView === 'dashboard' ? 'selected' : ''}>${t('nav_dashboard')}</option>
                <option value="notes" ${s.defaultView === 'notes' ? 'selected' : ''}>${t('nav_notes')}</option>
                <option value="bookmarks" ${s.defaultView === 'bookmarks' ? 'selected' : ''}>${t('nav_bookmarks')}</option>
                <option value="youtube" ${s.defaultView === 'youtube' ? 'selected' : ''}>${t('nav_youtube')}</option>
                <option value="channels" ${s.defaultView === 'channels' ? 'selected' : ''}>${t('nav_channels')}</option>
                <option value="favorites" ${s.defaultView === 'favorites' ? 'selected' : ''}>${t('nav_favorites')}</option>
              </select>
            </div>

            <div class="form-group">
              <label class="form-label" for="settings-backup-days">${t('set_backup_interval')}</label>
              <select id="settings-backup-days" class="select">
                <option value="0" ${Number(s.backupReminderDays) === 0 ? 'selected' : ''}>${t('common_off')}</option>
                <option value="3" ${Number(s.backupReminderDays) === 3 ? 'selected' : ''}>3</option>
                <option value="7" ${Number(s.backupReminderDays) === 7 ? 'selected' : ''}>7</option>
                <option value="30" ${Number(s.backupReminderDays) === 30 ? 'selected' : ''}>30</option>
              </select>
            </div>

            <div class="form-group">
              <label class="flex-between" style="cursor:pointer; padding:8px 0;">
                <span>${t('set_collapse_sidebar')}</span>
                <input type="checkbox" id="settings-sidebar-collapsed" ${s.sidebarCollapsed ? 'checked' : ''} />
              </label>
              <label class="flex-between" style="cursor:pointer; padding:8px 0;">
                <span>${t('set_show_counts')}</span>
                <input type="checkbox" id="settings-sidebar-counts" ${s.showSidebarCounts ? 'checked' : ''} />
              </label>
            </div>
          </div>

          <!-- Cloud Sync -->
          <div class="card" id="settings-sync-card">
            <div class="section-header">
              <h3><i class="fa-solid fa-cloud-arrow-up"></i> ${t('set_sync_title')}</h3>
            </div>
            <p class="text-xs text-muted" style="margin-top:0;">${t('set_sync_subtitle')}</p>

            <div class="form-group">
              <label class="form-label">${t('set_sync_provider')}</label>
              <div class="pill-tabs" id="settings-sync-provider-tabs">
                <button type="button" class="pill-tab ${syncProvider === 'none' ? 'active' : ''}" data-sync-provider="none"><i class="fa-solid fa-ban"></i> ${t('set_sync_off')}</button>
                <button type="button" class="pill-tab ${syncProvider === 'dropbox' ? 'active' : ''}" data-sync-provider="dropbox"><i class="fa-brands fa-dropbox"></i> ${t('set_sync_dropbox')}</button>
                <button type="button" class="pill-tab ${syncProvider === 'webdav' ? 'active' : ''}" data-sync-provider="webdav"><i class="fa-solid fa-server"></i> ${t('set_sync_webdav')}</button>
              </div>
            </div>

            ${
              syncProvider === 'dropbox'
                ? `
              <div class="form-group">
                <label class="form-label" for="settings-sync-dropbox-key">${t('set_sync_dropbox_app_key')}</label>
                <input type="text" id="settings-sync-dropbox-key" class="input" value="${escapeHtml(syncConfig.dropboxAppKey || '')}" placeholder="${escapeHtml(t('set_sync_dropbox_app_key_ph'))}" autocomplete="off" spellcheck="false" />
              </div>
              <div class="form-group">
                <label class="form-label" for="settings-sync-dropbox-redirect">${t('set_sync_dropbox_redirect')}</label>
                <div class="flex-center" style="gap:6px;">
                  <input type="text" id="settings-sync-dropbox-redirect" class="input" value="${escapeHtml(dropboxRedirect)}" readonly />
                  <button type="button" class="btn btn-sm" id="settings-sync-copy-redirect"><i class="fa-solid fa-copy"></i> ${t('set_sync_copy')}</button>
                </div>
              </div>
              <div class="list-row" style="cursor:default; margin-bottom:10px;">
                <span class="text-sm">${syncConnected ? escapeHtml(t('set_sync_dropbox_connected', { name: syncConfig.dropboxAccount || 'Dropbox' })) : t('set_sync_dropbox_not_connected')}</span>
                <span class="badge" style="color:${syncConnected ? 'var(--success)' : 'var(--text-muted)'};">${syncConnected ? '●' : '○'}</span>
              </div>
              <div class="flex-center flex-wrap mb-2">
                <button type="button" class="btn btn-primary btn-sm" id="settings-sync-dropbox-connect"><i class="fa-brands fa-dropbox"></i> ${syncConnected ? t('set_sync_dropbox_reconnect') : t('set_sync_dropbox_connect')}</button>
                ${syncConnected ? `<button type="button" class="btn btn-sm" id="settings-sync-dropbox-disconnect">${t('set_sync_dropbox_disconnect')}</button>` : ''}
              </div>
              <p class="text-xs text-muted">${t('set_sync_dropbox_help')}</p>
            `
                : syncProvider === 'webdav'
                  ? `
              <div class="form-group">
                <label class="form-label" for="settings-sync-webdav-url">${t('set_sync_webdav_url')}</label>
                <input type="url" id="settings-sync-webdav-url" class="input" value="${escapeHtml(syncConfig.webdavUrl || '')}" placeholder="${escapeHtml(t('set_sync_webdav_url_ph'))}" autocomplete="off" spellcheck="false" />
              </div>
              <div class="form-row">
                <div class="form-group">
                  <label class="form-label" for="settings-sync-webdav-user">${t('set_sync_webdav_username')}</label>
                  <input type="text" id="settings-sync-webdav-user" class="input" value="${escapeHtml(syncConfig.webdavUsername || '')}" autocomplete="username" spellcheck="false" />
                </div>
                <div class="form-group">
                  <label class="form-label" for="settings-sync-webdav-pass">${t('set_sync_webdav_password')}</label>
                  <input type="password" id="settings-sync-webdav-pass" class="input" value="${escapeHtml(syncConfig.webdavPassword || '')}" autocomplete="current-password" />
                </div>
              </div>
              <p class="text-xs text-muted">${t('set_sync_webdav_help')}</p>
            `
                  : ''
            }

            <div class="form-group">
              <label class="flex-between" style="cursor:pointer; padding:8px 0;">
                <span>${t('set_sync_enable')}</span>
                <input type="checkbox" id="settings-sync-enabled" ${syncConfig.enabled ? 'checked' : ''} ${syncProvider === 'none' ? 'disabled' : ''} />
              </label>
              <label class="flex-between" style="cursor:pointer; padding:8px 0;">
                <span>${t('set_sync_auto')}</span>
                <input type="checkbox" id="settings-sync-auto" ${syncConfig.autoSync ? 'checked' : ''} ${syncProvider === 'none' ? 'disabled' : ''} />
              </label>
            </div>

            <div class="list-stack mb-2">
              <div class="list-row" style="cursor:default;">
                <span>${t('set_sync_status')}</span>
                <strong>${escapeHtml(syncStatusLabel)}</strong>
              </div>
              <div class="list-row" style="cursor:default;">
                <span>${t('set_sync_last_sync')}</span>
                <strong>${escapeHtml(syncLastText)}</strong>
              </div>
              ${syncStatus.lastResult === 'error' && syncStatus.lastError ? `<div class="text-xs" style="color:var(--danger); word-break:break-word;">${escapeHtml(syncStatus.lastError)}</div>` : ''}
            </div>

            ${
              syncProvider !== 'none'
                ? `<div class="flex-center flex-wrap">
              <button type="button" class="btn btn-primary btn-sm" id="settings-sync-save"><i class="fa-solid fa-floppy-disk"></i> ${t('set_sync_save')}</button>
              <button type="button" class="btn btn-sm" id="settings-sync-now" ${syncBusy ? 'disabled' : ''}><i class="fa-solid fa-rotate"></i> ${t('set_sync_now')}</button>
              <button type="button" class="btn btn-sm" id="settings-sync-test" ${syncBusy ? 'disabled' : ''}><i class="fa-solid fa-plug-circle-check"></i> ${t('set_sync_test')}</button>
            </div>`
                : ''
            }
            <p class="text-xs text-muted mt-2" style="margin-bottom:0;">${t('set_sync_credentials_note')}</p>
          </div>

          <!-- Single-File HTML Auto-Save -->
          <div class="card" id="settings-file-card">
            <div class="section-header">
              <h3><i class="fa-solid fa-file-code"></i> ${t('set_file_title')}</h3>
            </div>
            <p class="text-xs text-muted" style="margin-top:0;">${t('set_file_desc')}</p>
            ${!fileStatus.standalone ? `<p class="text-sm" style="color:var(--warning);">${t('set_file_not_standalone')}</p>` : ''}
            ${!fileStatus.supported ? `<p class="text-sm" style="color:var(--warning);">${t('set_file_unsupported')}</p>` : ''}

            <div class="list-stack mb-2">
              <div class="list-row" style="cursor:default;">
                <span>${t('set_file_linked')}</span>
                <strong>${fileStatus.linked ? escapeHtml(fileStatus.fileName) : t('set_file_not_linked')}</strong>
              </div>
              ${
                fileStatus.linked
                  ? `<div class="list-row" style="cursor:default;">
                <span>${t('set_file_permission')}</span>
                <strong style="color:${fileStatus.permission === 'granted' ? 'var(--success)' : 'var(--warning)'};">${escapeHtml(filePermissionText)}</strong>
              </div>`
                  : ''
              }
              <div class="list-row" style="cursor:default;">
                <span>${t('set_file_last_save')}</span>
                <strong>${escapeHtml(fileLastText)}</strong>
              </div>
              ${fileStatus.lastError ? `<div class="text-xs" style="color:var(--danger); word-break:break-word;">${escapeHtml(fileStatus.lastError)}</div>` : ''}
            </div>

            <div class="form-group">
              <label class="flex-between" style="cursor:pointer; padding:8px 0;">
                <span>${t('set_file_auto_save')}</span>
                <input type="checkbox" id="settings-file-auto-save" ${fileStatus.autoSave ? 'checked' : ''} ${!fileStatus.standalone || !fileStatus.supported ? 'disabled' : ''} />
              </label>
            </div>

            <div class="flex-center flex-wrap">
              ${
                fileStatus.standalone && fileStatus.supported
                  ? `
                <button type="button" class="btn btn-primary btn-sm" id="settings-file-link"><i class="fa-solid fa-link"></i> ${t('set_file_link_existing')}</button>
                <button type="button" class="btn btn-sm" id="settings-file-save-as"><i class="fa-solid fa-file-export"></i> ${t('set_file_save_as')}</button>
                ${
                  fileStatus.linked
                    ? `<button type="button" class="btn btn-sm" id="settings-file-save-now"><i class="fa-solid fa-floppy-disk"></i> ${fileStatus.permission === 'granted' ? t('set_file_save_now') : t('set_file_reconnect')}</button>
                <button type="button" class="btn btn-danger btn-sm" id="settings-file-unlink"><i class="fa-solid fa-link-slash"></i> ${t('set_file_unlink')}</button>`
                    : ''
                }
              `
                  : ''
              }
            </div>
            <p class="text-xs text-muted mt-2" style="margin-bottom:0;">${t('set_file_note')}</p>
          </div>

          <!-- Local Storage & Data Management -->
          <div class="card">
            <div class="section-header">
              <h3><i class="fa-solid fa-database"></i> ${t('set_storage_title')}</h3>
              <span class="badge">${escapeHtml(stats.driver)}</span>
            </div>

            <div class="list-stack mb-2">
              <div class="list-row" style="cursor:default;">
                <span>${t('nav_notes')} / ${t('nav_bookmarks')} / ${t('yt_title')} / ${t('dash_kpi_playlists')} / ${t('nav_channels')}</span>
                <strong>${stats.counts.notes} / ${stats.counts.bookmarks} / ${stats.counts.videos} / ${stats.counts.playlists} / ${stats.counts.channels || 0}</strong>
              </div>
              <div class="list-row" style="cursor:default;">
                <span>${t('categories')} / ${t('tags')}</span>
                <strong>${stats.counts.categories} / ${stats.counts.tags}</strong>
              </div>
              <div class="list-row" style="cursor:default;">
                <span>${t('set_estimated_size')}</span>
                <strong>${escapeHtml(formatBytes(stats.estimatedBytes))}</strong>
              </div>
              <div class="list-row" style="cursor:default;">
                <span>${t('set_quota_usage')}</span>
                <strong>${escapeHtml(quotaUsed)} / ${escapeHtml(quotaTotal)}</strong>
              </div>
              <div class="list-row" style="cursor:default;">
                <span>${t('set_last_backup')}</span>
                <strong>${lastBackup ? escapeHtml(formatDateTime(lastBackup)) : '—'}</strong>
              </div>
            </div>

            <div class="flex-center flex-wrap mt-2">
              <button class="btn btn-primary btn-sm" id="settings-quick-backup-btn">
                <i class="fa-solid fa-shield-halved"></i> ${t('set_backup_now')}
              </button>
              <button class="btn btn-danger btn-sm" id="settings-clear-all-btn">
                <i class="fa-solid fa-triangle-exclamation"></i> ${t('set_clear_all')}
              </button>
            </div>

            <div class="data-purge-section">
              <div class="data-purge-header">
                <h4><i class="fa-solid fa-list-check"></i> ${t('set_clear_section_title')}</h4>
                <p class="text-xs text-muted">${t('set_clear_section_desc')}</p>
              </div>
              <div class="data-purge-list">
                ${purgeSections
                  .map(
                    (section) => `
                  <div class="data-purge-row">
                    <label class="data-purge-check">
                      <input type="checkbox" data-purge-col="${section.id}" />
                      <span class="data-purge-name">
                        <i class="${section.icon}"></i>
                        <span>${section.label}${
                          section.id === 'bookmarks' && (stats.counts.bookmarkFolders || 0) > 0
                            ? `<small>${t('set_folders_suffix', { count: stats.counts.bookmarkFolders })}</small>`
                            : ''
                        }${
                          section.id === 'categories'
                            ? `<small>${t('set_section_categories_note')}</small>`
                            : ''
                        }</span>
                      </span>
                    </label>
                    <span class="badge">${section.count}</span>
                    <button type="button" class="icon-btn btn-xs" data-purge-one="${section.id}" title="${t('set_delete_section')}" style="width:28px;height:28px;color:var(--danger);">
                      <i class="fa-solid fa-trash-can"></i>
                    </button>
                  </div>
                `
                  )
                  .join('')}
              </div>
              <div class="data-purge-footer">
                <label class="flex-center" style="gap:8px; cursor:pointer;">
                  <input type="checkbox" id="purge-select-all" />
                  <span>${t('set_select_all')}</span>
                </label>
                <button class="btn btn-danger btn-sm" id="settings-clear-selected" disabled>
                  <i class="fa-solid fa-trash-can"></i> ${t('set_clear_selected')}
                  (<span id="purge-selected-count">0</span>)
                </button>
              </div>
            </div>
          </div>
        </div>
      `;

      // Bind handlers
      container.querySelectorAll('[data-lang-val]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await settings.update({ language: btn.dataset.langVal });
          await settings.renderView(container);
        });
      });
      container.querySelectorAll('[data-theme-val]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await settings.update({ theme: btn.dataset.themeVal });
          await settings.renderView(container);
        });
      });

      container.querySelectorAll('[data-accent-val]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await settings.update({ accent: btn.dataset.accentVal });
          await settings.renderView(container);
        });
      });

      const customColorInput = document.getElementById('settings-custom-color');
      customColorInput.addEventListener('input', async (e) => {
        await settings.update({ accent: 'custom', customAccentHex: e.target.value });
      });

      document.getElementById('settings-font-select').addEventListener('change', async (e) => {
        await settings.update({ font: e.target.value });
      });

      document.getElementById('settings-fontsize-select').addEventListener('change', async (e) => {
        await settings.update({ fontSize: Number(e.target.value) });
      });

      container.querySelectorAll('[data-density-val]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await settings.update({ density: btn.dataset.densityVal });
          await settings.renderView(container);
        });
      });

      document.getElementById('settings-default-view').addEventListener('change', async (e) => {
        await settings.update({ defaultView: e.target.value });
        Nexus.app.toast(tr('set_default_saved'), 'success');
      });

      document.getElementById('settings-backup-days').addEventListener('change', async (e) => {
        await settings.update({ backupReminderDays: Number(e.target.value) });
        Nexus.app.toast(tr('set_backup_saved'), 'success');
      });

      document.getElementById('settings-sidebar-collapsed').addEventListener('change', async (e) => {
        await settings.update({ sidebarCollapsed: e.target.checked });
      });

      document.getElementById('settings-sidebar-counts').addEventListener('change', async (e) => {
        await settings.update({ showSidebarCounts: e.target.checked });
      });

      // Cloud Sync handlers
      const readSyncForm = (cfg) => {
        const patch = {};
        if (cfg.provider === 'dropbox') {
          const keyEl = document.getElementById('settings-sync-dropbox-key');
          if (keyEl) patch.dropboxAppKey = keyEl.value.trim();
        } else if (cfg.provider === 'webdav') {
          const urlEl = document.getElementById('settings-sync-webdav-url');
          const userEl = document.getElementById('settings-sync-webdav-user');
          const passEl = document.getElementById('settings-sync-webdav-pass');
          if (urlEl) patch.webdavUrl = urlEl.value.trim();
          if (userEl) patch.webdavUsername = userEl.value.trim();
          if (passEl) patch.webdavPassword = passEl.value;
        }
        const enabledEl = document.getElementById('settings-sync-enabled');
        const autoEl = document.getElementById('settings-sync-auto');
        if (enabledEl && !enabledEl.disabled) patch.enabled = enabledEl.checked;
        if (autoEl && !autoEl.disabled) patch.autoSync = autoEl.checked;
        return patch;
      };

      container.querySelectorAll('[data-sync-provider]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const cfg = await Nexus.sync.getConfig();
          const patch = readSyncForm(cfg);
          const nextProvider = btn.dataset.syncProvider;
          patch.provider = nextProvider;
          if (nextProvider === 'none') patch.enabled = false;
          await Nexus.sync.saveConfig(patch);
          await settings.renderView(container);
        });
      });

      const syncEnabledEl = document.getElementById('settings-sync-enabled');
      if (syncEnabledEl) {
        syncEnabledEl.addEventListener('change', async () => {
          const cfg = await Nexus.sync.getConfig();
          const patch = readSyncForm(cfg);
          patch.enabled = syncEnabledEl.checked;
          await Nexus.sync.saveConfig(patch);
        });
      }
      const syncAutoEl = document.getElementById('settings-sync-auto');
      if (syncAutoEl) {
        syncAutoEl.addEventListener('change', async () => {
          const cfg = await Nexus.sync.getConfig();
          const patch = readSyncForm(cfg);
          patch.autoSync = syncAutoEl.checked;
          await Nexus.sync.saveConfig(patch);
        });
      }

      const syncSaveBtn = document.getElementById('settings-sync-save');
      if (syncSaveBtn) {
        syncSaveBtn.addEventListener('click', async () => {
          const cfg = await Nexus.sync.getConfig();
          const patch = readSyncForm(cfg);
          patch.provider = cfg.provider;
          await Nexus.sync.saveConfig(patch);
          Nexus.app.toast(tr('set_sync_saved_toast'), 'success');
          await settings.renderView(container);
        });
      }

      const syncNowBtn = document.getElementById('settings-sync-now');
      if (syncNowBtn) {
        syncNowBtn.addEventListener('click', async () => {
          const cfg = await Nexus.sync.getConfig();
          await Nexus.sync.saveConfig({ ...readSyncForm(cfg), provider: cfg.provider });
          try {
            const result = await Nexus.sync.syncNow({ manual: true });
            if (result && result.busy) Nexus.app.toast(tr('set_sync_busy'), 'info');
          } catch (_) {
            // syncNow already shows a localized error toast.
          }
          if (Nexus.app.getCurrentView() === 'settings') {
            await settings.renderView(container);
          }
        });
      }

      const syncTestBtn = document.getElementById('settings-sync-test');
      if (syncTestBtn) {
        syncTestBtn.addEventListener('click', async () => {
          const cfg = await Nexus.sync.getConfig();
          await Nexus.sync.saveConfig({ ...readSyncForm(cfg), provider: cfg.provider });
          try {
            const result = await Nexus.sync.testConnection();
            Nexus.app.toast(tr('set_sync_test_ok', { detail: result.detail }), 'success');
          } catch (err) {
            Nexus.app.toast(tr('set_sync_test_failed', { error: err.message || String(err) }), 'error', 5000);
          }
        });
      }

      const copyRedirectBtn = document.getElementById('settings-sync-copy-redirect');
      if (copyRedirectBtn) {
        copyRedirectBtn.addEventListener('click', async () => {
          const ok = await Nexus.utils.copyText(dropboxRedirect);
          if (ok) Nexus.app.toast(tr('set_sync_copied'), 'success');
        });
      }

      const dropboxConnectBtn = document.getElementById('settings-sync-dropbox-connect');
      if (dropboxConnectBtn) {
        dropboxConnectBtn.addEventListener('click', async () => {
          const cfg = await Nexus.sync.getConfig();
          const patch = readSyncForm(cfg);
          patch.provider = 'dropbox';
          await Nexus.sync.saveConfig(patch);
          try {
            await Nexus.sync.startDropboxAuth();
          } catch (err) {
            Nexus.app.toast(tr('set_sync_dropbox_auth_failed', { error: err.message || String(err) }), 'error', 5000);
          }
        });
      }

      const dropboxDisconnectBtn = document.getElementById('settings-sync-dropbox-disconnect');
      if (dropboxDisconnectBtn) {
        dropboxDisconnectBtn.addEventListener('click', async () => {
          await Nexus.sync.disconnectDropbox();
          Nexus.app.toast(tr('set_sync_dropbox_disconnected_toast'), 'info');
          await settings.renderView(container);
        });
      }

      // Single-File HTML Auto-Save handlers
      const fileAutoSaveEl = document.getElementById('settings-file-auto-save');
      if (fileAutoSaveEl) {
        fileAutoSaveEl.addEventListener('change', async () => {
          if (!Nexus.fileStore) return;
          await Nexus.fileStore.saveConfig({ autoSave: fileAutoSaveEl.checked });
          if (fileAutoSaveEl.checked && Nexus.fileStore.saveToFile) {
            try {
              if ((await Nexus.fileStore.getStatus()).permission === 'granted') {
                await Nexus.fileStore.saveToFile({ manual: false });
              }
            } catch (_) {}
          }
        });
      }

      const fileLinkBtn = document.getElementById('settings-file-link');
      if (fileLinkBtn) {
        fileLinkBtn.addEventListener('click', async () => {
          try {
            const res = await Nexus.fileStore.linkExistingFile();
            Nexus.app.toast(tr('set_file_linked_toast', { name: res.fileName }), 'success');
            await settings.renderView(container);
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            Nexus.app.toast(tr('set_file_failed_toast', { error: err.message || String(err) }), 'error', 5000);
            await settings.renderView(container);
          }
        });
      }

      const fileSaveAsBtn = document.getElementById('settings-file-save-as');
      if (fileSaveAsBtn) {
        fileSaveAsBtn.addEventListener('click', async () => {
          try {
            const res = await Nexus.fileStore.createNewFile();
            Nexus.app.toast(tr('set_file_linked_toast', { name: res.fileName }), 'success');
            await settings.renderView(container);
          } catch (err) {
            if (err && err.name === 'AbortError') return;
            Nexus.app.toast(tr('set_file_failed_toast', { error: err.message || String(err) }), 'error', 5000);
            await settings.renderView(container);
          }
        });
      }

      const fileSaveNowBtn = document.getElementById('settings-file-save-now');
      if (fileSaveNowBtn) {
        fileSaveNowBtn.addEventListener('click', async () => {
          try {
            await Nexus.fileStore.reconnectAndSave();
          } catch (_) {
            // saveToFile already reports manual failures via toast.
          }
          if (Nexus.app.getCurrentView() === 'settings') {
            await settings.renderView(container);
          }
        });
      }

      const fileUnlinkBtn = document.getElementById('settings-file-unlink');
      if (fileUnlinkBtn) {
        fileUnlinkBtn.addEventListener('click', async () => {
          await Nexus.fileStore.unlinkFile();
          Nexus.app.toast(tr('set_file_unlinked_toast'), 'info');
          await settings.renderView(container);
        });
      }

      document.getElementById('settings-quick-backup-btn').addEventListener('click', () => {
        Nexus.importExport.exportFullBackupJson();
      });

      document.getElementById('settings-export-btn').addEventListener('click', () => {
        const data = JSON.stringify({ app: 'nolestSettings', settings: settings.getAll() }, null, 2);
        Nexus.utils.downloadFile(
          `nolest-settings-${new Date().toISOString().slice(0, 10)}.json`,
          data,
          'application/json'
        );
        Nexus.app.toast(tr('set_exported_toast'), 'success');
      });

      const importFileEl = document.getElementById('settings-import-file');
      document.getElementById('settings-import-btn').addEventListener('click', () => importFileEl.click());
      importFileEl.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          const payload = parsed.settings || parsed;
          if (typeof payload !== 'object' || !payload.theme) {
            throw new Error(tr('set_invalid_json'));
          }
          await settings.update(payload);
          Nexus.app.toast(tr('set_restored_toast'), 'success');
          await settings.renderView(container);
        } catch (err) {
          Nexus.app.toast(tr('set_restore_failed', { error: err.message }), 'error');
        }
        e.target.value = '';
      });

      // Section-by-section data deletion (single or multi-select)
      const purgeCheckboxes = () => Array.from(container.querySelectorAll('[data-purge-col]'));
      const selectedPurgeCols = () =>
        purgeCheckboxes()
          .filter((el) => el.checked)
          .map((el) => el.dataset.purgeCol);
      const purgeLabel = (id) => (purgeSections.find((x) => x.id === id) || {}).label || id;
      const purgeSelectedBtn = document.getElementById('settings-clear-selected');
      const purgeCountEl = document.getElementById('purge-selected-count');
      const selectAllEl = document.getElementById('purge-select-all');

      const updatePurgeState = () => {
        const boxes = purgeCheckboxes();
        const count = boxes.filter((el) => el.checked).length;
        purgeCountEl.textContent = String(count);
        purgeSelectedBtn.disabled = count === 0;
        selectAllEl.checked = count > 0 && count === boxes.length;
        selectAllEl.indeterminate = count > 0 && count < boxes.length;
      };

      const generateConfirmCode = (len = 6) => {
        const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
        let out = '';
        for (let i = 0; i < len; i++) {
          out += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return out;
      };

      const openPurgeConfirm = (cols) => {
        const unique = [...new Set(cols)];
        if (!unique.length) {
          Nexus.app.toast(tr('set_nothing_selected'), 'warning');
          return;
        }
        const names = unique.map(purgeLabel).join(', ');
        const message =
          unique.length === 1
            ? tr('set_section_confirm_body', { name: names })
            : tr('set_section_confirm_multi', { count: unique.length });
        const confirmCode = generateConfirmCode(6);

        const executePurge = async () => {
          const inputEl = document.getElementById('confirm-purge-code-input');
          const errEl = document.getElementById('confirm-purge-code-error');
          const typed = (inputEl ? inputEl.value : '').trim().toUpperCase();
          if (typed !== confirmCode) {
            if (errEl) {
              errEl.textContent = tr('set_section_code_invalid');
              errEl.style.display = 'block';
            }
            if (inputEl) inputEl.focus();
            Nexus.app.toast(tr('set_section_code_invalid'), 'warning');
            return;
          }
          await Nexus.db.clearCollections(unique);
          Nexus.app.closeModal();
          await Nexus.app.refreshBadges();
          Nexus.app.toast(tr('set_section_deleted'), 'success');
          if (Nexus.app.getCurrentView() === 'settings') {
            await settings.renderView(container);
          }
        };

        Nexus.app.openModal({
          title: tr('set_section_confirm_title'),
          bodyHtml: `
            <p>${Nexus.utils.escapeHtml(message)}</p>
            <p class="text-sm text-muted">${Nexus.utils.escapeHtml(names)}</p>
            <div class="form-group mt-2" style="margin-bottom:0;">
              <label class="form-label" for="confirm-purge-code-input">
                ${Nexus.utils.escapeHtml(tr('set_section_code_prompt', { code: confirmCode }))}
              </label>
              <div class="purge-code-row">
                <code id="purge-confirm-code-badge" class="purge-code-badge">${confirmCode}</code>
                <input
                  type="text"
                  id="confirm-purge-code-input"
                  class="input purge-code-input"
                  placeholder="${Nexus.utils.escapeHtml(tr('set_section_code_placeholder'))}"
                  autocomplete="off"
                />
              </div>
              <div id="confirm-purge-code-error" class="text-xs" style="color:var(--danger); display:none; margin-top:6px;"></div>
            </div>
          `,
          footerButtons: [
            { label: tr('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
            {
              label: tr('set_clear_selected'),
              className: 'btn btn-danger',
              onClick: executePurge
            }
          ]
        });

        const codeInput = document.getElementById('confirm-purge-code-input');
        const errEl = document.getElementById('confirm-purge-code-error');
        if (codeInput) {
          codeInput.addEventListener('input', () => {
            if (errEl) errEl.style.display = 'none';
          });
          codeInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              executePurge();
            }
          });
          setTimeout(() => codeInput.focus(), 40);
        }
      };

      purgeCheckboxes().forEach((el) => el.addEventListener('change', updatePurgeState));
      selectAllEl.addEventListener('change', () => {
        purgeCheckboxes().forEach((el) => {
          el.checked = selectAllEl.checked;
        });
        updatePurgeState();
      });
      purgeSelectedBtn.addEventListener('click', () => openPurgeConfirm(selectedPurgeCols()));
      container.querySelectorAll('[data-purge-one]').forEach((btn) => {
        btn.addEventListener('click', () => openPurgeConfirm([btn.dataset.purgeOne]));
      });
      updatePurgeState();

      document.getElementById('settings-clear-all-btn').addEventListener('click', () => {
        Nexus.app.openModal({
          title: tr('set_clear_modal_title'),
          bodyHtml: `
            <p>${tr('set_clear_warning')}</p>
            <div class="form-group mt-2">
              <label class="form-label">${tr('set_clear_type')}</label>
              <input type="text" id="confirm-wipe-input" class="input" placeholder="${tr('set_clear_placeholder')}" />
            </div>
          `,
          footerButtons: [
            { label: tr('cancel'), className: 'btn', onClick: () => Nexus.app.closeModal() },
            {
              label: tr('set_wipe'),
              className: 'btn btn-danger',
              onClick: async () => {
                const val = document.getElementById('confirm-wipe-input').value.trim();
                if (val !== 'DELETE') {
                  Nexus.app.toast(tr('set_type_delete'), 'warning');
                  return;
                }
                await Nexus.db.clearAllData();
                await settings.load();
                Nexus.app.closeModal();
                await Nexus.app.refreshBadges();
                Nexus.app.toast(tr('set_cleared_toast'), 'info');
                Nexus.app.navigate('dashboard');
              }
            }
          ]
        });
      });
    }
  };

  Nexus.settings = settings;
})(window);
