/**
 * nolest Service Worker - Offline-first App Shell Caching
 */
const CACHE_NAME = 'nolest-cache-v5';

const APP_SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/themes.css',
  './css/style.css',
  './css/responsive.css',
  './js/database.js',
  './js/i18n.js',
  './js/cloud-sync.js',
  './js/file-store.js',
  './js/settings.js',
  './js/categories.js',
  './js/notes.js',
  './js/bookmarks.js',
  './js/youtube.js',
  './js/playlists.js',
  './js/channels.js',
  './js/search.js',
  './js/import-export.js',
  './js/app.js',
  './assets/icons/favicon.png',
  './assets/icons/nolest-logo.png',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/vendor/localforage.min.js',
  './assets/vendor/marked.min.js',
  './assets/vendor/purify.min.js',
  './assets/vendor/jszip.min.js',
  './assets/vendor/highlight.min.js',
  './assets/vendor/hljs-light.min.css',
  './assets/vendor/hljs-dark.min.css',
  './assets/vendor/fontawesome/css/all.min.css',
  './assets/vendor/fontawesome/webfonts/fa-solid-900.woff2',
  './assets/vendor/fontawesome/webfonts/fa-regular-400.woff2',
  './assets/vendor/fontawesome/webfonts/fa-brands-400.woff2'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(APP_SHELL).catch((err) => {
        console.warn('[nolest SW] Pre-cache partial failure:', err);
      });
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200 && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => cached || caches.match('./index.html'))
      )
  );
});
