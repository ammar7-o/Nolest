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
      const { escapeHtml, formatBytes, formatDateTime } = Nexus.utils;

      const quotaUsed = stats.quotaInfo && stats.quotaInfo.usage ? formatBytes(stats.quotaInfo.usage) : formatBytes(stats.estimatedBytes);
      const quotaTotal = stats.quotaInfo && stats.quotaInfo.quota ? formatBytes(stats.quotaInfo.quota) : tr('set_browser_limit');

      const t = Nexus.i18n ? Nexus.i18n.t : (k) => k;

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
