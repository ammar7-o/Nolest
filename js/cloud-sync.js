/**
 * Nexus Cloud Sync Module
 * Optional two-way sync of workspace content with Dropbox (OAuth 2 PKCE,
 * App Folder) or any WebDAV server using HTTP Basic authentication.
 *
 * Sync is record-based and merges changes by updatedAt, using the last synced
 * manifest to propagate deletions made on either side.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  const SYNC_COLLECTIONS = [
    'notes',
    'bookmarks',
    'bookmarkFolders',
    'videos',
    'playlists',
    'channels',
    'categories',
    'tags'
  ];

  const CONFIG_META_KEY = 'syncConfig';
  const BASE_META_KEY = 'syncBase';
  const STATUS_META_KEY = 'syncStatus';
  const PENDING_OAUTH_KEY = 'nexus_dropbox_oauth_pending';
  const SYNC_FILENAME = 'nolest-sync.json';
  const DROPBOX_PATH = '/nolest-sync.json';
  const AUTO_DEBOUNCE_MS = 1800;
  const AUTO_PERIODIC_MS = 5 * 60 * 1000;

  const DEFAULT_CONFIG = {
    provider: 'none', // 'none' | 'dropbox' | 'webdav'
    enabled: false,
    autoSync: true,
    dropboxAppKey: '',
    dropboxRefreshToken: '',
    dropboxAccount: '',
    webdavUrl: '',
    webdavUsername: '',
    webdavPassword: ''
  };

  let syncing = false;
  let pendingSync = false;
  let debounceTimer = null;
  let periodicTimer = null;
  let listenersBound = false;
  let tokenCache = { key: '', token: '', expiresAt: 0 };

  function redirectUri() {
    if (typeof location === 'undefined') return '';
    return `${location.origin}${location.pathname}`;
  }

  function isHttpOrigin() {
    return typeof location !== 'undefined' && /^https?:$/i.test(location.protocol);
  }

  function base64Url(bytes) {
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function randomString(length) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    const bytes = new Uint8Array(length);
    global.crypto.getRandomValues(bytes);
    let out = '';
    for (let i = 0; i < length; i++) out += chars[bytes[i] % chars.length];
    return out;
  }

  async function pkceChallenge(verifier) {
    if (!global.crypto || !global.crypto.subtle) {
      throw new Error(t('sync_err_crypto'));
    }
    const digest = await global.crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return base64Url(new Uint8Array(digest));
  }

  function basicAuthHeader(username, password) {
    if (!username && !password) return '';
    const bytes = new TextEncoder().encode(`${username || ''}:${password || ''}`);
    let binary = '';
    for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
    return `Basic ${btoa(binary)}`;
  }

  function normalizeWebdavUrl(raw) {
    let url = String(raw || '').trim();
    if (!url) return '';
    if (!/^https?:\/\//i.test(url)) {
      throw new Error(t('sync_err_webdav_url'));
    }
    if (url.endsWith('/')) url += SYNC_FILENAME;
    return url;
  }

  function validateConfig(cfg) {
    if (!cfg.provider || cfg.provider === 'none') {
      throw new Error(t('sync_err_provider'));
    }
    if (cfg.provider === 'dropbox') {
      if (!String(cfg.dropboxAppKey || '').trim()) throw new Error(t('sync_err_dropbox_app_key'));
      if (!String(cfg.dropboxRefreshToken || '').trim()) throw new Error(t('sync_err_dropbox_not_connected'));
    } else if (cfg.provider === 'webdav') {
      normalizeWebdavUrl(cfg.webdavUrl);
    } else {
      throw new Error(t('sync_err_provider'));
    }
  }

  function isConfigured(cfg) {
    try {
      validateConfig(cfg);
      return true;
    } catch {
      return false;
    }
  }

  function updatedMs(record) {
    const ms = Date.parse(record && (record.updatedAt || record.createdAt || ''));
    return Number.isNaN(ms) ? 0 : ms;
  }

  function copyRecord(record) {
    return JSON.parse(JSON.stringify(record));
  }

  function buildBase(collections) {
    const base = {};
    for (const col of SYNC_COLLECTIONS) {
      base[col] = {};
      for (const rec of collections[col] || []) {
        if (rec && rec.id) base[col][rec.id] = rec.updatedAt || rec.createdAt || '';
      }
    }
    return base;
  }

  function normalizeCollections(raw) {
    const out = {};
    for (const col of SYNC_COLLECTIONS) {
      out[col] = Array.isArray(raw && raw[col]) ? raw[col].filter((r) => r && r.id) : [];
    }
    return out;
  }

  async function requestJson(url, options) {
    let res;
    try {
      res = await fetch(url, options);
    } catch (err) {
      const detail = err && err.message ? ` (${err.message})` : '';
      throw new Error(t('sync_err_network') + detail);
    }
    return res;
  }

  // =========================================================================
  // Dropbox provider
  // =========================================================================
  async function getDropboxAccessToken(cfg, forceRefresh = false) {
    const appKey = String(cfg.dropboxAppKey || '').trim();
    const refreshToken = String(cfg.dropboxRefreshToken || '').trim();
    if (!appKey) throw new Error(t('sync_err_dropbox_app_key'));
    if (!refreshToken) throw new Error(t('sync_err_dropbox_not_connected'));

    const cacheKey = `${appKey}:${refreshToken}`;
    if (!forceRefresh && tokenCache.key === cacheKey && Date.now() < tokenCache.expiresAt - 60000) {
      return tokenCache.token;
    }

    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
      client_id: appKey
    });
    const res = await requestJson('https://api.dropboxapi.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error_description || data.error || t('sync_err_http_status', { status: res.status }));
    }
    tokenCache = {
      key: cacheKey,
      token: data.access_token,
      expiresAt: Date.now() + (Number(data.expires_in) || 14400) * 1000
    };
    return tokenCache.token;
  }

  async function dropboxDownload(cfg) {
    const token = await getDropboxAccessToken(cfg);
    const res = await requestJson('https://content.dropboxapi.com/2/files/download', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Dropbox-API-Arg': JSON.stringify({ path: DROPBOX_PATH })
      }
    });
    if (res.status === 409) {
      const err = await res.json().catch(() => ({}));
      if (err && err.error && err.error['.tag'] === 'path' && err.error.path && err.error.path['.tag'] === 'not_found') {
        return null;
      }
      throw new Error((err && err.error_summary) || t('sync_err_http_status', { status: res.status }));
    }
    if (!res.ok) {
      throw new Error(t('sync_err_http_status', { status: res.status }));
    }
    const text = await res.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(t('sync_err_remote_invalid'));
    }
  }

  async function dropboxUpload(cfg, payload) {
    const token = await getDropboxAccessToken(cfg);
    const res = await requestJson('https://content.dropboxapi.com/2/files/upload', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'Dropbox-API-Arg': JSON.stringify({
          path: DROPBOX_PATH,
          mode: 'overwrite',
          autorename: false,
          mute: true
        })
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const data = await res.clone().json().catch(() => ({}));
      throw new Error((data && data.error_summary) || t('sync_err_http_status', { status: res.status }));
    }
  }

  async function dropboxAccountName(accessToken) {
    try {
      const res = await requestJson('https://api.dropboxapi.com/2/users/get_current_account', {
        method: 'POST',
        headers: { Authorization: `Bearer ${accessToken}` }
      });
      if (!res.ok) return '';
      const data = await res.json();
      return (
        (data && ((data.name && data.name.display_name) || data.email)) ||
        ''
      );
    } catch {
      return '';
    }
  }

  async function exchangeDropboxCode(pending, code) {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: pending.verifier,
      client_id: pending.appKey,
      redirect_uri: pending.redirectUri
    });
    const res = await requestJson('https://api.dropboxapi.com/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.error || t('sync_err_http_status', { status: res.status }));
    }
    const account = await dropboxAccountName(data.access_token);
    return {
      refreshToken: data.refresh_token || '',
      account
    };
  }

  // =========================================================================
  // WebDAV provider
  // =========================================================================
  async function webdavDownload(cfg) {
    const url = normalizeWebdavUrl(cfg.webdavUrl);
    const headers = { Accept: 'application/json' };
    const auth = basicAuthHeader(cfg.webdavUsername, cfg.webdavPassword);
    if (auth) headers.Authorization = auth;

    const res = await requestJson(url, { method: 'GET', headers, cache: 'no-store' });
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) throw new Error(t('sync_err_webdav_auth'));
    if (!res.ok) throw new Error(t('sync_err_http_status', { status: res.status }));
    const text = await res.text();
    if (!text.trim()) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(t('sync_err_remote_invalid'));
    }
  }

  async function webdavUpload(cfg, payload) {
    const url = normalizeWebdavUrl(cfg.webdavUrl);
    const headers = { 'Content-Type': 'application/json' };
    const auth = basicAuthHeader(cfg.webdavUsername, cfg.webdavPassword);
    if (auth) headers.Authorization = auth;

    const res = await requestJson(url, {
      method: 'PUT',
      headers,
      body: JSON.stringify(payload)
    });
    if (res.status === 401 || res.status === 403) throw new Error(t('sync_err_webdav_auth'));
    if (!res.ok) throw new Error(t('sync_err_http_status', { status: res.status }));
  }

  async function fetchRemote(cfg) {
    if (cfg.provider === 'dropbox') return dropboxDownload(cfg);
    if (cfg.provider === 'webdav') return webdavDownload(cfg);
    throw new Error(t('sync_err_provider'));
  }

  async function uploadRemote(cfg, payload) {
    if (cfg.provider === 'dropbox') return dropboxUpload(cfg, payload);
    if (cfg.provider === 'webdav') return webdavUpload(cfg, payload);
    throw new Error(t('sync_err_provider'));
  }

  // =========================================================================
  // Record-level merge
  // =========================================================================
  async function buildLocalCollections() {
    const data = await Nexus.db.exportAllData();
    return {
      schemaVersion: data.schemaVersion,
      collections: normalizeCollections(data.collections)
    };
  }

  function validateRemotePayload(remote) {
    if (!remote || typeof remote !== 'object') throw new Error(t('sync_err_remote_invalid'));
    if (!remote.collections || typeof remote.collections !== 'object') {
      throw new Error(t('sync_err_remote_invalid'));
    }
    return normalizeCollections(remote.collections);
  }

  async function mergeCollections(localCols, remoteCols, base) {
    const merged = {};
    const stats = { pulled: 0, removedLocal: 0, conflicts: 0, pushed: 0 };
    const localById = {};
    const remoteById = {};

    for (const col of SYNC_COLLECTIONS) {
      localById[col] = new Map((localCols[col] || []).filter((r) => r && r.id).map((r) => [r.id, r]));
      remoteById[col] = new Map((remoteCols[col] || []).filter((r) => r && r.id).map((r) => [r.id, r]));
    }

    for (const col of SYNC_COLLECTIONS) {
      const out = [];
      const ids = new Set([...localById[col].keys(), ...remoteById[col].keys()]);
      const colBase = (base && base[col]) || {};

      for (const id of ids) {
        const localRec = localById[col].get(id) || null;
        const remoteRec = remoteById[col].get(id) || null;
        const baseTs = colBase[id];
        const hasBase = baseTs !== undefined && baseTs !== null;

        if (localRec && remoteRec) {
          const localChanged = hasBase ? (localRec.updatedAt || localRec.createdAt || '') !== baseTs : true;
          const remoteChanged = hasBase ? (remoteRec.updatedAt || remoteRec.createdAt || '') !== baseTs : true;
          const localMs = updatedMs(localRec);
          const remoteMs = updatedMs(remoteRec);

          if (localChanged && remoteChanged && localMs !== remoteMs) stats.conflicts++;

          let winner = localRec;
          if (remoteMs > localMs) {
            winner = remoteRec;
          } else if (localMs === remoteMs) {
            winner = localRec;
          }

          if (winner === remoteRec) {
            await Nexus.db.save(col, { ...copyRecord(remoteRec), _preserveTimestamps: true });
            stats.pulled++;
          }
          out.push(copyRecord(winner));
        } else if (localRec && !remoteRec) {
          const localChanged = hasBase ? (localRec.updatedAt || localRec.createdAt || '') !== baseTs : true;
          if (hasBase && !localChanged) {
            // Unchanged locally since last sync and missing remotely: deleted on another device.
            await Nexus.db.remove(col, id);
            stats.removedLocal++;
          } else {
            // New local record or edited after remote deletion: keep it.
            out.push(copyRecord(localRec));
            stats.pushed++;
          }
        } else if (!localRec && remoteRec) {
          const remoteChanged = hasBase ? (remoteRec.updatedAt || remoteRec.createdAt || '') !== baseTs : true;
          if (hasBase && !remoteChanged) {
            // Deleted locally and unchanged remotely: remove from remote snapshot.
            stats.pushed++;
          } else {
            // New remote record or edited after local deletion: restore it locally.
            await Nexus.db.save(col, { ...copyRecord(remoteRec), _preserveTimestamps: true });
            stats.pulled++;
            out.push(copyRecord(remoteRec));
          }
        }
      }
      merged[col] = out;
    }

    return { merged, stats };
  }

  // =========================================================================
  // Status helpers
  // =========================================================================
  async function readStatus() {
    return (await Nexus.db.getMeta(STATUS_META_KEY, {})) || {};
  }

  async function recordStatus(patch) {
    const prev = await readStatus();
    const next = { ...prev, ...patch };
    await Nexus.db.setMeta(STATUS_META_KEY, next);
    if (typeof document !== 'undefined') {
      document.dispatchEvent(new CustomEvent('nexus-sync-status', { detail: next }));
    }
    return next;
  }

  // =========================================================================
  // Public sync API
  // =========================================================================
  const sync = {
    SYNC_COLLECTIONS,
    DEFAULT_CONFIG,
    SYNC_FILENAME,
    DROPBOX_PATH,

    isSyncing() {
      return syncing;
    },

    getDropboxRedirectUri() {
      return redirectUri();
    },

    async getConfig() {
      const saved = await Nexus.db.getMeta(CONFIG_META_KEY, {});
      return { ...DEFAULT_CONFIG, ...(saved || {}) };
    },

    async getStatus() {
      return await readStatus();
    },

    async saveConfig(patch) {
      const current = await sync.getConfig();
      const next = { ...current, ...(patch || {}) };
      delete next.id;
      await Nexus.db.setMeta(CONFIG_META_KEY, next);
      if (listenersBound) {
        sync._schedulePeriodic();
        const wasReady = current.enabled && current.autoSync && isConfigured(current);
        const isReady = next.enabled && next.autoSync && isConfigured(next);
        if (isReady && !wasReady) sync._scheduleAutoSync(700);
      }
      return next;
    },

    async clearConfig() {
      await Nexus.db.setMeta(CONFIG_META_KEY, { ...DEFAULT_CONFIG });
      tokenCache = { key: '', token: '', expiresAt: 0 };
      return { ...DEFAULT_CONFIG };
    },

    isConfigured,

    async init() {
      const cfg = await sync.getConfig();
      sync._bindListeners();
      sync._schedulePeriodic();
      if (cfg.enabled && cfg.autoSync && isConfigured(cfg)) {
        setTimeout(() => {
          sync.syncNow({ manual: false }).catch(() => {});
        }, AUTO_DEBOUNCE_MS);
      }
      return cfg;
    },

    _bindListeners() {
      if (listenersBound || typeof document === 'undefined') return;
      listenersBound = true;

      document.addEventListener('nexus:data-changed', (e) => {
        const col = e && e.detail && e.detail.collection;
        if (col && !SYNC_COLLECTIONS.includes(col)) return;
        if (syncing) return;
        sync._scheduleAutoSync();
      });

      global.addEventListener('online', () => {
        sync._scheduleAutoSync(500);
      });

      global.addEventListener('message', (event) => {
        if (event.origin !== global.location.origin) return;
        const data = event.data;
        if (!data || data.type !== 'nexus-dropbox-oauth') return;
        if (data.ok) {
          Nexus.app.toast(t('sync_dropbox_connected_toast'), 'success');
          if (Nexus.app.getCurrentView() === 'settings') {
            const container = document.getElementById('view-container');
            if (container && Nexus.settings) Nexus.settings.renderView(container);
          }
        } else if (data.error) {
          Nexus.app.toast(t('sync_dropbox_auth_failed', { error: data.error }), 'error');
        }
      });
    },

    _scheduleAutoSync(delay = AUTO_DEBOUNCE_MS) {
      if (debounceTimer) clearTimeout(debounceTimer);
      debounceTimer = setTimeout(async () => {
        debounceTimer = null;
        if (syncing) return;
        const cfg = await sync.getConfig();
        if (!cfg.enabled || !cfg.autoSync || !isConfigured(cfg)) return;
        sync.syncNow({ manual: false }).catch(() => {});
      }, delay);
    },

    _schedulePeriodic() {
      if (periodicTimer) clearInterval(periodicTimer);
      periodicTimer = setInterval(async () => {
        if (syncing) return;
        const cfg = await sync.getConfig();
        if (!cfg.enabled || !cfg.autoSync || !isConfigured(cfg)) return;
        sync.syncNow({ manual: false }).catch(() => {});
      }, AUTO_PERIODIC_MS);
    },

    async syncNow(opts = {}) {
      const manual = opts.manual !== false;
      if (syncing) {
        pendingSync = true;
        return { busy: true };
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
        debounceTimer = null;
      }

      const cfg = await sync.getConfig();
      try {
        validateConfig(cfg);
      } catch (err) {
        if (manual) throw err;
        await recordStatus({
          lastAttemptAt: Nexus.utils.nowISO(),
          lastResult: 'error',
          lastError: err.message,
          lastProvider: cfg.provider
        });
        throw err;
      }

      syncing = true;
      await recordStatus({
        lastAttemptAt: Nexus.utils.nowISO(),
        lastProvider: cfg.provider,
        syncing: true
      });

      try {
        const remote = await fetchRemote(cfg);
        const remoteCols = remote ? validateRemotePayload(remote) : normalizeCollections({});
        const localData = await buildLocalCollections();
        const base = await Nexus.db.getMeta(BASE_META_KEY, null);
        const { merged, stats } = await mergeCollections(localData.collections, remoteCols, base);

        const payload = {
          app: 'nolest-sync',
          schemaVersion: localData.schemaVersion || 3,
          exportedAt: Nexus.utils.nowISO(),
          provider: cfg.provider,
          collections: merged
        };

        await uploadRemote(cfg, payload);
        await Nexus.db.setMeta(BASE_META_KEY, buildBase(merged));

        const now = Nexus.utils.nowISO();
        const summary = { ...stats };
        await recordStatus({
          syncing: false,
          lastSyncAt: now,
          lastAttemptAt: now,
          lastResult: 'success',
          lastError: null,
          lastProvider: cfg.provider,
          summary
        });

        if (typeof document !== 'undefined') {
          document.dispatchEvent(new CustomEvent('nexus-sync-complete', { detail: { ok: true, summary } }));
        }
        if (manual) Nexus.app.toast(t('sync_success_toast'), 'success');
        return { ok: true, summary };
      } catch (err) {
        const message = err && err.message ? err.message : String(err);
        await recordStatus({
          syncing: false,
          lastAttemptAt: Nexus.utils.nowISO(),
          lastResult: 'error',
          lastError: message,
          lastProvider: cfg.provider
        });
        if (typeof document !== 'undefined') {
          document.dispatchEvent(new CustomEvent('nexus-sync-complete', { detail: { ok: false, error: message } }));
        }
        if (manual) {
          Nexus.app.toast(t('sync_failed_toast', { error: message }), 'error', 5000);
        }
        throw err;
      } finally {
        syncing = false;
        if (pendingSync) {
          pendingSync = false;
          sync._scheduleAutoSync(800);
        }
      }
    },

    async testConnection() {
      const cfg = await sync.getConfig();
      validateConfig(cfg);

      if (cfg.provider === 'dropbox') {
        const token = await getDropboxAccessToken(cfg, true);
        const res = await requestJson('https://api.dropboxapi.com/2/users/get_current_account', {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` }
        });
        if (!res.ok) {
          const data = await res.json().catch(() => ({}));
          throw new Error((data && data.error_summary) || t('sync_err_http_status', { status: res.status }));
        }
        const data = await res.json();
        const name = (data && data.name && data.name.display_name) || (data && data.email) || 'Dropbox';
        return { detail: name };
      }

      if (cfg.provider === 'webdav') {
        const url = normalizeWebdavUrl(cfg.webdavUrl);
        const headers = {};
        const auth = basicAuthHeader(cfg.webdavUsername, cfg.webdavPassword);
        if (auth) headers.Authorization = auth;
        const res = await requestJson(url, { method: 'GET', headers, cache: 'no-store' });
        if (res.status === 401 || res.status === 403) throw new Error(t('sync_err_webdav_auth'));
        if (!res.ok && res.status !== 404) {
          throw new Error(t('sync_err_http_status', { status: res.status }));
        }
        return { detail: url };
      }

      throw new Error(t('sync_err_provider'));
    },

    // =========================================================================
    // Dropbox OAuth 2 PKCE flow
    // =========================================================================
    async startDropboxAuth() {
      if (!isHttpOrigin()) throw new Error(t('sync_err_dropbox_redirect'));
      const cfg = await sync.getConfig();
      const appKey = String(cfg.dropboxAppKey || '').trim();
      if (!appKey) throw new Error(t('sync_err_dropbox_app_key'));

      const verifier = randomString(64);
      const challenge = await pkceChallenge(verifier);
      const state = randomString(24);
      const redirect = redirectUri();
      const pending = { state, verifier, appKey, redirectUri: redirect, createdAt: Date.now() };

      try {
        sessionStorage.setItem(PENDING_OAUTH_KEY, JSON.stringify(pending));
      } catch {
        throw new Error(t('sync_err_crypto'));
      }

      const authUrl = new URL('https://www.dropbox.com/oauth2/authorize');
      authUrl.searchParams.set('client_id', appKey);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('token_access_type', 'offline');
      authUrl.searchParams.set('code_challenge', challenge);
      authUrl.searchParams.set('code_challenge_method', 'S256');
      authUrl.searchParams.set('redirect_uri', redirect);
      authUrl.searchParams.set('state', state);

      const popup = global.open(
        authUrl.toString(),
        'nolest-dropbox-oauth',
        'width=540,height=680,menubar=no,toolbar=no,location=yes,resizable=yes,scrollbars=yes'
      );
      if (!popup) {
        try {
          sessionStorage.removeItem(PENDING_OAUTH_KEY);
        } catch (_) {}
        throw new Error(t('sync_err_popup_blocked'));
      }
      try {
        popup.focus();
      } catch (_) {}
      return true;
    },

    _cleanOAuthUrl() {
      try {
        const url = new URL(global.location.href);
        ['code', 'state', 'error', 'error_description', 'error_reason'].forEach((k) => url.searchParams.delete(k));
        global.history.replaceState({}, document.title, url.pathname + url.search + url.hash);
      } catch (_) {}
    },

    async handleOAuthCallback() {
      if (typeof global.location === 'undefined') return null;
      const url = new URL(global.location.href);
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      const oauthError = url.searchParams.get('error');
      if (!code && !oauthError) return null;

      let pending = null;
      try {
        pending = JSON.parse(sessionStorage.getItem(PENDING_OAUTH_KEY) || 'null');
      } catch (_) {
        pending = null;
      }
      if (!pending || !state || pending.state !== state) return null;

      const isPopup = !!(global.opener && global.opener !== global);
      try {
        sessionStorage.removeItem(PENDING_OAUTH_KEY);
      } catch (_) {}
      sync._cleanOAuthUrl();

      if (oauthError) {
        const msg = url.searchParams.get('error_description') || oauthError;
        if (isPopup) {
          try {
            global.opener.postMessage(
              { type: 'nexus-dropbox-oauth', ok: false, error: msg },
              global.location.origin
            );
          } catch (_) {}
          setTimeout(() => global.close(), 80);
          return { isPopup: true, ok: false, error: msg };
        }
        throw new Error(msg);
      }

      try {
        const token = await exchangeDropboxCode(pending, code);
        const cfg = await sync.getConfig();
        if (!token.refreshToken && !cfg.dropboxRefreshToken) {
          throw new Error(t('sync_err_dropbox_token'));
        }
        await sync.saveConfig({
          provider: 'dropbox',
          dropboxAppKey: pending.appKey,
          dropboxRefreshToken: token.refreshToken || cfg.dropboxRefreshToken,
          dropboxAccount: token.account || cfg.dropboxAccount || ''
        });
        tokenCache = { key: '', token: '', expiresAt: 0 };

        if (isPopup) {
          try {
            global.opener.postMessage(
              { type: 'nexus-dropbox-oauth', ok: true, account: token.account || '' },
              global.location.origin
            );
          } catch (_) {}
          setTimeout(() => global.close(), 80);
          return { isPopup: true, ok: true, account: token.account || '' };
        }
        return { isPopup: false, ok: true, account: token.account || '' };
      } catch (err) {
        const msg = err && err.message ? err.message : String(err);
        if (isPopup) {
          try {
            global.opener.postMessage(
              { type: 'nexus-dropbox-oauth', ok: false, error: msg },
              global.location.origin
            );
          } catch (_) {}
          setTimeout(() => global.close(), 80);
          return { isPopup: true, ok: false, error: msg };
        }
        throw err;
      }
    },

    async disconnectDropbox() {
      await sync.saveConfig({ dropboxRefreshToken: '', dropboxAccount: '' });
      tokenCache = { key: '', token: '', expiresAt: 0 };
    }
  };

  Nexus.sync = sync;
})(window);
