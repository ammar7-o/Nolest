<p align="center">
  <img src="./assets/icons/nolest-logo.png" alt="nolest logo" width="96" height="96" />
</p>

# nolest — Personal Knowledge & Media Manager

**nolest** is an offline-first, local-only personal productivity workspace built with **HTML5, CSS3, and Vanilla JavaScript**. It brings together notes, browser bookmarks with nested folders, and a YouTube video & playlist library in one private IndexedDB-backed application — with full **English (LTR)** and **Arabic (RTL)** support.

---

## Features

- **Notes Manager**
  - Clean plain-text editor with live auto-saving, word/character/reading-time counters, fullscreen mode, duplication, archiving, pinning, favorites, categories, and tags.
  - Import `.txt` / `.md` files and export individual `.txt` files or `.zip` bundles.
- **Bookmarks & Nested Folders**
  - Save links with automatic domain detection, favicon handling, custom descriptions/thumbnails, duplicate detection, grid/list views, and visit tracking.
  - Full nested folder browser (`Folders` tab) to create subfolders inside folders, rename, delete, and organize links.
  - Import & export browser-compatible Netscape HTML files (**Chrome, Firefox, Edge, Brave, Opera**) while preserving nested folder trees.
- **YouTube Library & Playlists**
  - Save YouTube videos from any URL format without requiring an API key, with offline thumbnail fallbacks, personal video notes, Watch Later, Watched status, and watch progress tracking.
  - Create custom playlists with drag-and-drop and button reordering, and queue playback inside the embedded player modal.
- **Organization, Search & Dashboard**
  - Centralized Categories (custom colors & icons), Favorites, Recently Added feed, Trash with undo/restore, Dashboard KPIs & local analytics, and instant Global Search (`Ctrl+K` / `/`).
  - Universal Quick Capture (`Ctrl+Shift+A`) that auto-detects YouTube URLs, web links, or notes.
- **Bilingual (English & Arabic RTL)**
  - Instant switching between **English (LTR)** and **Arabic (RTL)** via the topbar toggle or Settings.
- **Data Control, Backups & Section Deletion**
  - Full JSON backups, complete `.zip` archives, and backup reminders.
  - **Settings → Local Storage & Data** lets you delete data for **one specific section** (e.g. only Bookmarks & its folders) or **multi-select** multiple sections with confirmation, without wiping your preferences.
- **Cloud Sync (Dropbox & WebDAV)**
  - Two-way record-level sync for notes, bookmarks, bookmark folders, videos, playlists, channels, categories, and tags.
  - **Settings → Cloud Sync** supports Dropbox (OAuth 2 PKCE with App Folder access) and any WebDAV server (HTTP Basic auth, e.g. Nextcloud).
  - Automatic sync on changes, on reconnect, and every 5 minutes; credentials stay local in the browser.
- **Single-File HTML Auto-Save**
  - Open `nolest-standalone.html`, then use **Settings → Single-File HTML Auto-Save** to link or save a standalone HTML file.
  - The whole workspace snapshot is embedded inside the HTML file and changes are auto-saved back to the same file using the browser File System Access API (Chrome, Edge, Opera). Reopening that HTML file restores the workspace even with empty browser storage.

---

## Running Locally

### Option 1: Local HTTP Server (Recommended)
Serving over `http://localhost` enables PWA offline caching via `service-worker.js` and allows YouTube's embedded `<iframe>` player to work (YouTube blocks embeds opened from `file://` because `file://` provides no valid HTTP `Referer`/origin).

```bash
cd nolest
python3 -m http.server 8000
```

Then open [http://localhost:8000](http://localhost:8000) in your browser, or run `./open.sh`.

> **Dropbox sync setup:** create an app in the Dropbox App Console with **App Folder** access and add the redirect URI shown in **Settings → Cloud Sync** (for example `http://localhost:8000/index.html`). Dropbox sign-in requires `http(s)`, not `file://`. For WebDAV, the server must allow CORS from the page's origin. Opening `nolest-standalone.html` directly supports single-file auto-save in Chromium-based browsers.

### Option 2: Self-Contained Single File
Open `nolest-standalone.html` directly in any modern browser. Everything (styles, icons, vendor libraries, and app modules) is bundled into a single HTML file.

To regenerate `nolest-standalone.html` after editing source files, use either the Python script or the dependency-free Node.js script:

```bash
python3 build_standalone.py
# or
node build-standalone.js
```

Both scripts inline every CSS file, stylesheet font/image, icon, and JavaScript module into one offline-ready HTML file.

---

## Project Structure

```text
nolest/
├── index.html
├── nolest-standalone.html
├── build_standalone.py
├── build-standalone.js
├── open.sh
├── manifest.json
├── service-worker.js
├── README.md
├── LICENSE
├── css/
│   ├── themes.css
│   ├── style.css
│   └── responsive.css
├── js/
│   ├── database.js
│   ├── i18n.js
│   ├── cloud-sync.js
│   ├── file-store.js
│   ├── settings.js
│   ├── categories.js
│   ├── notes.js
│   ├── bookmarks.js
│   ├── youtube.js
│   ├── playlists.js
│   ├── search.js
│   ├── import-export.js
│   └── app.js
└── assets/
    ├── icons/
    └── vendor/
```

---

## Tech Stack

- **HTML5, CSS3, Vanilla JavaScript** (no frontend frameworks, no backend)
- **[LocalForage](https://localforage.github.io/localForage/)** (IndexedDB persistence)
- **[Font Awesome 6 Free](https://fontawesome.com/)** (bundled locally)
- **[JSZip](https://stuk.github.io/jszip/)** (bundled locally for `.zip` exports)
- **[Marked](https://marked.js.org/)**, **[DOMPurify](https://github.com/cure53/DOMPurify)**, and **[Highlight.js](https://highlightjs.org/)** (bundled locally)

---

## License

Licensed under the [MIT License](./LICENSE).
