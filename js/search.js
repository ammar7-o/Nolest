/**
 * Nexus Global Search Module
 * Instant unified search across notes, bookmarks, YouTube videos, playlists,
 * categories, and tags with result grouping, highlighting, and keyboard navigation.
 */
(function (global) {
  'use strict';

  const Nexus = (global.Nexus = global.Nexus || {});

  function t(key, vars) {
    return Nexus.i18n ? Nexus.i18n.t(key, vars) : key;
  }

  let flatResults = [];
  let selectedIndex = -1;

  function highlightMatch(text, query) {
    const { escapeHtml } = Nexus.utils;
    const safe = escapeHtml(text || '');
    if (!query) return safe;
    const escapedRegex = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escapedRegex})`, 'gi');
    return safe.replace(regex, '<mark>$1</mark>');
  }

  function makeSnippet(text, query) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    const idx = clean.toLowerCase().indexOf(query.toLowerCase());
    if (idx === -1) return clean.slice(0, 90);
    const start = Math.max(0, idx - 30);
    const end = Math.min(clean.length, idx + query.length + 60);
    return (start > 0 ? '...' : '') + clean.slice(start, end) + (end < clean.length ? '...' : '');
  }

  const search = {
    init() {
      const input = document.getElementById('global-search-input');
      const clearBtn = document.getElementById('global-search-clear');
      const dropdown = document.getElementById('global-search-dropdown');
      const container = document.getElementById('global-search-container');
      if (!input || !dropdown) return;

      const run = Nexus.utils.debounce(async () => {
        const q = input.value.trim();
        clearBtn.classList.toggle('visible', q.length > 0);
        if (!q) {
          search.close();
          return;
        }
        await search.executeAndRender(q);
      }, 110);

      input.addEventListener('input', run);
      input.addEventListener('focus', () => {
        if (input.value.trim()) search.executeAndRender(input.value.trim());
      });

      clearBtn.addEventListener('click', () => {
        input.value = '';
        clearBtn.classList.remove('visible');
        search.close();
        input.focus();
      });

      input.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (input.value) {
            input.value = '';
            clearBtn.classList.remove('visible');
          }
          search.close();
          input.blur();
          return;
        }
        if (!dropdown.classList.contains('open') || flatResults.length === 0) return;

        if (e.key === 'ArrowDown') {
          e.preventDefault();
          selectedIndex = (selectedIndex + 1) % flatResults.length;
          search._updateActiveSelection();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          selectedIndex = (selectedIndex - 1 + flatResults.length) % flatResults.length;
          search._updateActiveSelection();
        } else if (e.key === 'Enter' && selectedIndex >= 0) {
          e.preventDefault();
          const chosen = flatResults[selectedIndex];
          if (chosen) {
            search.close();
            Nexus.app.openItem(chosen.type, chosen.id);
          }
        }
      });

      document.addEventListener('click', (e) => {
        if (!container.contains(e.target)) {
          search.close();
        }
      });
    },

    focus() {
      const input = document.getElementById('global-search-input');
      if (input) {
        input.focus();
        input.select();
      }
    },

    close() {
      const dropdown = document.getElementById('global-search-dropdown');
      if (dropdown) {
        dropdown.classList.remove('open');
        dropdown.innerHTML = '';
      }
      flatResults = [];
      selectedIndex = -1;
    },

    async executeAndRender(rawQuery) {
      const q = rawQuery.toLowerCase();
      const [notes, bookmarks, videos, playlists, channels, categories] = await Promise.all([
        Nexus.db.getAll('notes'),
        Nexus.db.getAll('bookmarks'),
        Nexus.db.getAll('videos'),
        Nexus.db.getAll('playlists'),
        Nexus.db.getAll('channels'),
        Nexus.db.getAll('categories')
      ]);

      const groups = [];
      flatResults = [];

      const matchedNotes = notes
        .filter((n) =>
          `${n.title || ''} ${n.description || ''} ${n.content || ''} ${(n.tags || []).join(' ')}`
            .toLowerCase()
            .includes(q)
        )
        .slice(0, 6);
      if (matchedNotes.length) {
        groups.push({
          label: t('notes_title'),
          items: matchedNotes.map((n) => ({
            type: 'note',
            id: n.id,
            icon: 'fa-solid fa-file-lines',
            title: n.title || t('common_untitled_note'),
            meta: makeSnippet(n.description || n.content, rawQuery) || t('note')
          }))
        });
      }

      const matchedBookmarks = bookmarks
        .filter((b) =>
          `${b.title || ''} ${b.url || ''} ${b.domain || ''} ${b.description || ''} ${(b.tags || []).join(' ')}`
            .toLowerCase()
            .includes(q)
        )
        .slice(0, 6);
      if (matchedBookmarks.length) {
        groups.push({
          label: t('bm_title'),
          items: matchedBookmarks.map((b) => ({
            type: 'bookmark',
            id: b.id,
            icon: 'fa-solid fa-bookmark',
            title: b.title || b.domain,
            meta: b.url
          }))
        });
      }

      const matchedVideos = videos
        .filter((v) =>
          `${v.title || ''} ${v.channelName || ''} ${v.description || ''} ${v.notes || ''} ${(v.tags || []).join(' ')}`
            .toLowerCase()
            .includes(q)
        )
        .slice(0, 6);
      if (matchedVideos.length) {
        groups.push({
          label: t('yt_title'),
          items: matchedVideos.map((v) => ({
            type: 'video',
            id: v.id,
            icon: 'fa-brands fa-youtube',
            title: v.title,
            meta: v.channelName || t('video')
          }))
        });
      }

      const matchedPlaylists = playlists
        .filter((p) => `${p.title || ''} ${p.description || ''}`.toLowerCase().includes(q))
        .slice(0, 4);
      if (matchedPlaylists.length) {
        groups.push({
          label: t('pl_all'),
          items: matchedPlaylists.map((p) => ({
            type: 'playlist',
            id: p.id,
            icon: 'fa-solid fa-list-ul',
            title: p.title,
            meta: t('pl_video_count_badge', { count: (p.videoIds || []).length })
          }))
        });
      }

      const matchedChannels = channels
        .filter((ch) =>
          `${ch.name || ''} ${ch.handle || ''} ${ch.url || ''} ${ch.description || ''} ${ch.notes || ''} ${(ch.tags || []).join(' ')}`
            .toLowerCase()
            .includes(q)
        )
        .slice(0, 6);
      if (matchedChannels.length) {
        groups.push({
          label: t('nav_channels'),
          items: matchedChannels.map((ch) => ({
            type: 'channel',
            id: ch.id,
            icon: 'fa-solid fa-tv',
            title: ch.name,
            meta: ch.handle || ch.url
          }))
        });
      }

      const matchedCats = categories
        .filter((c) => c.name.toLowerCase().includes(q))
        .slice(0, 4);
      if (matchedCats.length) {
        groups.push({
          label: t('categories'),
          items: matchedCats.map((c) => ({
            type: 'category',
            id: c.id,
            icon: `fa-solid ${c.icon || 'fa-folder'}`,
            title: c.name,
            meta: t('search_filter_category')
          }))
        });
      }

      const dropdown = document.getElementById('global-search-dropdown');
      if (groups.length === 0) {
        dropdown.innerHTML = `
          <div style="padding:20px; text-align:center;" class="text-muted text-sm">
            ${t('search_no_matches', { query: Nexus.utils.escapeHtml(rawQuery) })}
          </div>
        `;
        dropdown.classList.add('open');
        selectedIndex = -1;
        return;
      }

      let idx = 0;
      const html = groups
        .map((g) => {
          const rows = g.items
            .map((item) => {
              const myIdx = idx++;
              flatResults.push(item);
              return `
                <div class="search-result-item ${myIdx === 0 ? 'selected' : ''}" data-sr-idx="${myIdx}" role="option">
                  <div class="search-result-icon"><i class="${Nexus.utils.escapeHtml(item.icon)}"></i></div>
                  <div class="search-result-body">
                    <div class="search-result-title">${highlightMatch(item.title, rawQuery)}</div>
                    <div class="search-result-meta">${highlightMatch(item.meta, rawQuery)}</div>
                  </div>
                </div>
              `;
            })
            .join('');
          return `
            <div class="search-group-header">
              <span>${Nexus.utils.escapeHtml(g.label)}</span>
              <span>${g.items.length}</span>
            </div>
            ${rows}
          `;
        })
        .join('');

      selectedIndex = 0;
      dropdown.innerHTML = html;
      dropdown.classList.add('open');

      dropdown.querySelectorAll('[data-sr-idx]').forEach((el) => {
        el.addEventListener('click', () => {
          const item = flatResults[Number(el.dataset.srIdx)];
          if (item) {
            search.close();
            Nexus.app.openItem(item.type, item.id);
          }
        });
      });
    },

    _updateActiveSelection() {
      const dropdown = document.getElementById('global-search-dropdown');
      if (!dropdown) return;
      dropdown.querySelectorAll('[data-sr-idx]').forEach((el) => {
        const active = Number(el.dataset.srIdx) === selectedIndex;
        el.classList.toggle('selected', active);
        if (active) el.scrollIntoView({ block: 'nearest' });
      });
    }
  };

  Nexus.search = search;
})(window);
