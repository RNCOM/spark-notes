(() => {
  const STORAGE_KEY = 'spark_quick_notes_v1';
  const SYNC_KEY = 'spark_sync_config_v1';
  const THEME_KEY = 'spark_theme_v1';

  const DEFAULT_NOTES = [
    {
      id: 'seed-1',
      title: 'Weekend trip idea',
      body: 'Check trains to Chiang Mai or Kanchanaburi for a quiet 2-day escape. Bring film camera and small sketchbook. #idea #travel',
      tags: ['idea', 'travel'],
      pinned: true,
      updatedAt: 1735000000000,
      deleted: false
    },
    {
      id: 'seed-2',
      title: 'App features to add next',
      body: 'Voice dictation shortcut, daily reminder nudge, and simple checklist toggle for #todo notes.',
      tags: ['todo', 'idea'],
      pinned: false,
      updatedAt: 1734995000000,
      deleted: false
    },
    {
      id: 'seed-3',
      title: '',
      body: 'Pick up cold brew beans and oat milk on the way home #buy',
      tags: ['buy'],
      pinned: false,
      updatedAt: 1734990000000,
      deleted: false
    }
  ];

  let notes = loadNotes();
  let syncConfig = loadSyncConfig();
  let syncState = syncConfig.url ? (navigator.onLine ? 'idle' : 'pending') : 'disconnected';
  let lastSyncError = '';
  let syncInFlight = false;
  let syncTimer = null;
  let lastSyncAttemptAt = 0;

  let activeFilter = 'all';
  let searchQuery = '';
  let selectedQuickTags = new Set();
  let editingId = null;
  let lastDeleted = null;
  let lastClearedIds = null;
  let toastTimer = null;
  let deferredInstallPrompt = null;

  // Theme management
  function applyTheme(theme) {
    const root = document.documentElement;
    if (theme === 'dark' || theme === 'light') {
      root.setAttribute('data-theme', theme);
    } else {
      root.removeAttribute('data-theme');
    }
    const isDark = theme === 'dark' ||
      (!theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.getElementById('theme-icon-moon').classList.toggle('hidden', isDark);
    document.getElementById('theme-icon-sun').classList.toggle('hidden', !isDark);
  }

  const savedTheme = localStorage.getItem(THEME_KEY);
  applyTheme(savedTheme);
  document.getElementById('btn-theme-toggle').onclick = () => {
    const currentDark = document.documentElement.getAttribute('data-theme') === 'dark' ||
      (!document.documentElement.getAttribute('data-theme') &&
        window.matchMedia('(prefers-color-scheme: dark)').matches);
    const next = currentDark ? 'light' : 'dark';
    localStorage.setItem(THEME_KEY, next);
    applyTheme(next);
  };

  // Persistence
  function normalizeNote(raw) {
    if (!raw || !raw.id) return null;
    const updatedAt = Number(raw.updatedAt) || Date.now();
    const rawCreated = Number(raw.createdAt);
    const createdAt = rawCreated > 0 ? Math.min(rawCreated, updatedAt) : updatedAt;
    return {
      id: String(raw.id),
      title: String(raw.title || ''),
      body: String(raw.body || ''),
      tags: Array.isArray(raw.tags)
        ? raw.tags.map((t) => String(t).replace(/^#/, '').trim().toLowerCase()).filter(Boolean)
        : [],
      pinned: !!raw.pinned,
      createdAt,
      updatedAt,
      deleted: !!raw.deleted
    };
  }

  function loadNotes() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          return parsed.map(normalizeNote).filter(Boolean);
        }
      }
    } catch (e) {}
    return DEFAULT_NOTES.map((n) => ({ ...n }));
  }

  function persistNotes() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
    } catch (e) {}
  }

  function loadSyncConfig() {
    try {
      const raw = localStorage.getItem(SYNC_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          url: String(parsed.url || '').trim(),
          token: String(parsed.token || ''),
          autoSync: parsed.autoSync !== false,
          lastSyncedAt: Number(parsed.lastSyncedAt) || 0,
          dirty: !!parsed.dirty
        };
      }
    } catch (e) {}
    return { url: '', token: '', autoSync: true, lastSyncedAt: 0, dirty: false };
  }

  function persistSyncConfig() {
    try {
      localStorage.setItem(SYNC_KEY, JSON.stringify(syncConfig));
    } catch (e) {}
  }

  function activeNotes() {
    return notes.filter((n) => !n.deleted);
  }

  // Helpers
  function extractTags(text, extra = []) {
    const set = new Set(extra.map((t) => t.toLowerCase()));
    const matches = (text || '').match(/#([a-zA-Z0-9_\u0E00-\u0E7F-]+)/g) || [];
    matches.forEach((m) => set.add(m.slice(1).toLowerCase()));
    return Array.from(set);
  }

  function relativeTime(ts) {
    if (!ts) return 'Never';
    const diff = Math.max(0, Date.now() - ts);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return 'Just now';
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    const days = Math.floor(hrs / 24);
    if (days < 7) return `${days}d ago`;
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function formatCreatedDate(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const sameYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleDateString(undefined, sameYear
      ? { month: 'short', day: 'numeric' }
      : { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const sameYear = d.getFullYear() === now.getFullYear();
    return d.toLocaleString(undefined, sameYear
      ? { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }
      : { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  function highlightTags(text) {
    return escapeHtml(text).replace(
      /#([a-zA-Z0-9_\u0E00-\u0E7F-]+)/g,
      '<span class="tag-inline">#$1</span>'
    );
  }

  function showToast(msg, actionLabel, onAction) {
    const toast = document.getElementById('toast');
    const msgEl = document.getElementById('toast-msg');
    const btn = document.getElementById('toast-action');
    msgEl.textContent = msg;
    if (actionLabel && onAction) {
      btn.textContent = actionLabel;
      btn.classList.remove('hidden');
      btn.onclick = () => {
        onAction();
        toast.classList.add('hidden');
      };
    } else {
      btn.classList.add('hidden');
      btn.onclick = null;
    }
    toast.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.add('hidden'), actionLabel ? 4500 : 2200);
  }

  function getAllTags() {
    const counts = {};
    activeNotes().forEach((n) => (n.tags || []).forEach((t) => {
      counts[t] = (counts[t] || 0) + 1;
    }));
    return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  // Rendering
  function renderFilters() {
    const visible = activeNotes();
    const bar = document.getElementById('filter-bar');
    const pinnedCount = visible.filter((n) => n.pinned).length;
    const tags = getAllTags();

    const chips = [
      { id: 'all', label: `All (${visible.length})` },
      ...(pinnedCount > 0 ? [{ id: 'pinned', label: `Pinned (${pinnedCount})` }] : []),
      ...tags.map(([tag]) => ({ id: `tag:${tag}`, label: `#${tag}` }))
    ];

    if (activeFilter !== 'all' && !chips.some((c) => c.id === activeFilter)) {
      activeFilter = 'all';
    }

    bar.innerHTML = chips.map((chip) => `
      <button type="button" data-filter="${escapeHtml(chip.id)}"
        class="filter-chip${chip.id === activeFilter ? ' active' : ''}">
        ${escapeHtml(chip.label)}
      </button>
    `).join('');

    bar.querySelectorAll('button').forEach((btn) => {
      btn.onclick = () => {
        activeFilter = btn.dataset.filter;
        render();
      };
    });
  }

  function getFilteredNotes() {
    const q = searchQuery.trim().toLowerCase();
    return activeNotes()
      .filter((n) => {
        if (activeFilter === 'pinned' && !n.pinned) return false;
        if (activeFilter.startsWith('tag:')) {
          const tag = activeFilter.slice(4);
          if (!(n.tags || []).includes(tag)) return false;
        }
        if (q) {
          const hay = `${n.title} ${n.body} ${(n.tags || []).map((t) => '#' + t).join(' ')}`.toLowerCase();
          return hay.includes(q);
        }
        return true;
      })
      .sort((a, b) => (b.pinned - a.pinned) || (b.updatedAt - a.updatedAt));
  }

  function renderNotes() {
    const visible = activeNotes();
    const list = document.getElementById('notes-list');
    const empty = document.getElementById('empty-state');
    document.getElementById('stats-text').textContent =
      `${visible.length} ${visible.length === 1 ? 'idea' : 'ideas'} saved`;

    const filtered = getFilteredNotes();
    if (filtered.length === 0) {
      list.innerHTML = '';
      empty.classList.remove('hidden');
      document.getElementById('empty-title').textContent = searchQuery
        ? 'No matching ideas'
        : activeFilter === 'all' ? 'No ideas here yet' : 'Nothing in this filter';
      document.getElementById('empty-sub').textContent = searchQuery
        ? 'Try a different keyword or tag.'
        : 'Type anything above and tap Save to capture it.';
      return;
    }

    empty.classList.add('hidden');
    list.innerHTML = filtered.map((n) => {
      const tagsHtml = (n.tags || [])
        .map((t) => `<span class="note-tag">#${escapeHtml(t)}</span>`)
        .join('');
      const created = n.createdAt || n.updatedAt;
      const wasEdited = (n.updatedAt - created) > 60000;
      const timeLabel = wasEdited
        ? `Created ${formatCreatedDate(created)} · Edited ${relativeTime(n.updatedAt)}`
        : `Created ${formatCreatedDate(created)}`;
      return `
        <article class="note-card" data-id="${escapeHtml(n.id)}" tabindex="0" role="button">
          <div class="note-top">
            <div class="note-content">
              ${n.title ? `<h3 class="note-title">${escapeHtml(n.title)}</h3>` : ''}
              ${n.body ? `<p class="note-body">${highlightTags(n.body)}</p>` : ''}
            </div>
            <button type="button" class="pin-btn${n.pinned ? ' pinned' : ''}" data-pin-id="${escapeHtml(n.id)}" aria-label="${n.pinned ? 'Unpin idea' : 'Pin idea'}">
              <svg viewBox="0 0 24 24" fill="${n.pinned ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>
              </svg>
            </button>
          </div>
          <div class="note-meta">
            <div class="note-tags">${tagsHtml}</div>
            <span class="note-time" title="Created ${escapeHtml(formatDateTime(created))}">${escapeHtml(timeLabel)}</span>
          </div>
        </article>
      `;
    }).join('');

    list.querySelectorAll('.note-card').forEach((card) => {
      card.onclick = (e) => {
        if (e.target.closest('.pin-btn')) return;
        openEditor(card.dataset.id);
      };
      card.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openEditor(card.dataset.id);
        }
      };
    });

    list.querySelectorAll('.pin-btn').forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        togglePin(btn.dataset.pinId);
      };
    });
  }

  function renderSyncStatus() {
    const dot = document.getElementById('sync-dot');
    const icon = document.getElementById('sync-icon');
    const menuLabel = document.getElementById('menu-sync-status');
    const boxDot = document.getElementById('sync-status-dot');
    const boxTitle = document.getElementById('sync-status-title');
    const boxDetail = document.getElementById('sync-status-detail');
    const disconnectBtn = document.getElementById('btn-sync-disconnect');

    const connected = !!syncConfig.url;
    disconnectBtn.classList.toggle('hidden', !connected);

    dot.className = 'sync-dot';
    boxDot.className = 'sync-status-indicator';
    icon.classList.remove('spinning');

    if (!connected) {
      menuLabel.textContent = 'Not connected';
      boxTitle.textContent = 'Not connected';
      boxDetail.textContent = 'Paste your Apps Script Web App URL and passcode to enable two-way sync.';
      return;
    }

    if (syncState === 'syncing') {
      dot.classList.add('syncing');
      boxDot.classList.add('syncing');
      icon.classList.add('spinning');
      menuLabel.textContent = 'Syncing…';
      boxTitle.textContent = 'Syncing with Google Sheets…';
      boxDetail.textContent = 'Merging changes between your phone and spreadsheet.';
    } else if (syncState === 'error') {
      dot.classList.add('error');
      boxDot.classList.add('error');
      menuLabel.textContent = 'Sync error';
      boxTitle.textContent = 'Sync failed';
      boxDetail.textContent = lastSyncError || 'Check your URL, passcode, and internet connection.';
    } else if (!navigator.onLine || syncConfig.dirty) {
      dot.classList.add('pending');
      boxDot.classList.add('pending');
      menuLabel.textContent = !navigator.onLine ? 'Offline' : 'Pending sync';
      boxTitle.textContent = !navigator.onLine ? 'Offline — changes queued' : 'Waiting to sync';
      boxDetail.textContent = syncConfig.lastSyncedAt
        ? `Last synced ${relativeTime(syncConfig.lastSyncedAt)}. Will sync automatically when online.`
        : 'Changes are saved on your phone and queued to sync.';
    } else {
      dot.classList.add('synced');
      boxDot.classList.add('synced');
      menuLabel.textContent = 'Synced';
      boxTitle.textContent = 'Connected & synced';
      boxDetail.textContent = syncConfig.lastSyncedAt
        ? `Last synced ${relativeTime(syncConfig.lastSyncedAt)}.`
        : 'Ready for two-way sync.';
    }
  }

  function render() {
    renderFilters();
    renderNotes();
    renderSyncStatus();
  }

  // Two-way Google Sheets Sync (LWW with tombstone deletions)
  function markDirtyAndScheduleSync() {
    if (!syncConfig.url) return;
    syncConfig.dirty = true;
    persistSyncConfig();
    if (syncConfig.autoSync) {
      syncState = navigator.onLine ? 'pending' : 'pending';
      renderSyncStatus();
      clearTimeout(syncTimer);
      syncTimer = setTimeout(() => {
        if (navigator.onLine) runSync({ silent: true });
      }, 1100);
    } else {
      renderSyncStatus();
    }
  }

  function mergeNotesFromServer(serverNotes) {
    const map = new Map();
    notes.forEach((n) => map.set(n.id, n));
    let changed = false;

    serverNotes.forEach((raw) => {
      const incoming = normalizeNote(raw);
      if (!incoming) return;
      const local = map.get(incoming.id);
      if (!local) {
        map.set(incoming.id, incoming);
        changed = true;
      } else {
        const earliestCreated = Math.min(local.createdAt || incoming.createdAt, incoming.createdAt);
        if (incoming.updatedAt > local.updatedAt) {
          incoming.createdAt = earliestCreated;
          map.set(incoming.id, incoming);
          changed = true;
        } else if (incoming.updatedAt === local.updatedAt && incoming.deleted && !local.deleted) {
          incoming.createdAt = earliestCreated;
          map.set(incoming.id, incoming);
          changed = true;
        } else if (earliestCreated < local.createdAt) {
          local.createdAt = earliestCreated;
          changed = true;
        }
      }
    });

    if (changed) {
      notes = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
      persistNotes();
      renderFilters();
      renderNotes();
    }
  }

  async function runSync({ silent = false, testOnly = false } = {}) {
    if (!syncConfig.url) {
      if (!silent) openSyncModal();
      return false;
    }
    if (!navigator.onLine) {
      syncState = 'pending';
      renderSyncStatus();
      if (!silent) showToast('Offline — will sync when connected');
      return false;
    }
    if (syncInFlight) return false;

    syncInFlight = true;
    lastSyncAttemptAt = Date.now();
    syncState = 'syncing';
    lastSyncError = '';
    renderSyncStatus();

    try {
      const payload = testOnly
        ? { action: 'ping', token: syncConfig.token }
        : { action: 'sync', token: syncConfig.token, notes };

      const res = await fetch(syncConfig.url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(payload),
        redirect: 'follow'
      });

      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        throw new Error('Unexpected response from Apps Script. Make sure "Who has access" is set to Anyone.');
      }

      if (!data.ok) {
        throw new Error(data.error || 'Sync rejected by Google Apps Script');
      }

      if (!testOnly && Array.isArray(data.notes)) {
        mergeNotesFromServer(data.notes);
        syncConfig.dirty = false;
        syncConfig.lastSyncedAt = Date.now();
        persistSyncConfig();
      }

      syncState = 'synced';
      renderSyncStatus();
      if (!silent) showToast('Synced with Google Sheets');
      return true;
    } catch (err) {
      syncState = 'error';
      lastSyncError = err && err.message ? err.message : 'Network error';
      renderSyncStatus();
      if (!silent) showToast('Sync failed — check settings');
      return false;
    } finally {
      syncInFlight = false;
    }
  }

  // Note Actions
  function saveQuickNote() {
    const titleEl = document.getElementById('quick-title');
    const bodyEl = document.getElementById('quick-body');
    const title = titleEl.value.trim();
    const body = bodyEl.value.trim();
    if (!title && !body) {
      bodyEl.focus();
      return;
    }

    const now = Date.now();
    const tags = extractTags(`${title} ${body}`, Array.from(selectedQuickTags));
    notes.unshift({
      id: 'n_' + now + '_' + Math.random().toString(36).slice(2, 6),
      title,
      body,
      tags,
      pinned: false,
      createdAt: now,
      updatedAt: now,
      deleted: false
    });
    persistNotes();
    titleEl.value = '';
    bodyEl.value = '';
    bodyEl.style.height = 'auto';
    selectedQuickTags.clear();
    syncQuickTagChips();
    activeFilter = 'all';
    render();
    showToast('Idea saved');
    markDirtyAndScheduleSync();
  }

  function syncQuickTagChips() {
    document.querySelectorAll('.quick-tag-chip').forEach((btn) => {
      btn.classList.toggle('active', selectedQuickTags.has(btn.dataset.quickTag));
    });
  }

  function togglePin(id) {
    const note = notes.find((n) => n.id === id && !n.deleted);
    if (!note) return;
    note.pinned = !note.pinned;
    note.updatedAt = Date.now();
    persistNotes();
    render();
    showToast(note.pinned ? 'Pinned to top' : 'Unpinned');
    markDirtyAndScheduleSync();
  }

  function openEditor(id) {
    const note = notes.find((n) => n.id === id && !n.deleted);
    if (!note) return;
    editingId = id;
    document.getElementById('edit-title').value = note.title || '';
    document.getElementById('edit-body').value = note.body || '';
    const created = note.createdAt || note.updatedAt;
    const wasEdited = (note.updatedAt - created) > 60000;
    document.getElementById('edit-meta').textContent = wasEdited
      ? `Created ${formatDateTime(created)} · Edited ${relativeTime(note.updatedAt)}`
      : `Created ${formatDateTime(created)}`;
    syncEditPin(note.pinned);
    document.getElementById('edit-modal').classList.remove('hidden');
    document.getElementById('edit-body').focus();
  }

  function syncEditPin(pinned) {
    const btn = document.getElementById('edit-pin');
    btn.classList.toggle('pinned', !!pinned);
    btn.style.color = pinned ? 'var(--accent)' : '';
    btn.querySelector('svg').setAttribute('fill', pinned ? 'currentColor' : 'none');
  }

  function closeEditor(save = true) {
    if (save && editingId) {
      const note = notes.find((n) => n.id === editingId && !n.deleted);
      if (note) {
        const newTitle = document.getElementById('edit-title').value.trim();
        const newBody = document.getElementById('edit-body').value.trim();
        if (!newTitle && !newBody) {
          deleteNote(editingId);
        } else if (newTitle !== note.title || newBody !== note.body) {
          note.title = newTitle;
          note.body = newBody;
          note.tags = extractTags(`${newTitle} ${newBody}`);
          note.updatedAt = Date.now();
          persistNotes();
          render();
          showToast('Updated');
          markDirtyAndScheduleSync();
        }
      }
    }
    editingId = null;
    document.getElementById('edit-modal').classList.add('hidden');
  }

  function deleteNote(id) {
    const note = notes.find((n) => n.id === id && !n.deleted);
    if (!note) return;
    note.deleted = true;
    note.updatedAt = Date.now();
    lastDeleted = note.id;
    persistNotes();
    render();
    markDirtyAndScheduleSync();
    showToast('Idea deleted', 'Undo', () => {
      const target = notes.find((n) => n.id === lastDeleted);
      if (!target) return;
      target.deleted = false;
      target.updatedAt = Date.now();
      lastDeleted = null;
      persistNotes();
      render();
      markDirtyAndScheduleSync();
    });
  }

  function downloadFile(filename, content, type) {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Sync Modal Controls
  const syncModal = document.getElementById('sync-modal');
  function openSyncModal() {
    document.getElementById('sync-url').value = syncConfig.url;
    document.getElementById('sync-token').value = syncConfig.token;
    document.getElementById('sync-auto').checked = syncConfig.autoSync;
    renderSyncStatus();
    syncModal.classList.remove('hidden');
  }

  document.getElementById('btn-sync-header').onclick = () => {
    if (!syncConfig.url) openSyncModal();
    else runSync({ silent: false });
  };
  document.getElementById('btn-open-sync').onclick = () => {
    menuModal.classList.add('hidden');
    openSyncModal();
  };
  document.getElementById('sync-close').onclick = () => syncModal.classList.add('hidden');
  syncModal.onclick = (e) => { if (e.target === syncModal) syncModal.classList.add('hidden'); };

  document.getElementById('btn-toggle-token').onclick = () => {
    const input = document.getElementById('sync-token');
    const btn = document.getElementById('btn-toggle-token');
    const hidden = input.type === 'password';
    input.type = hidden ? 'text' : 'password';
    btn.textContent = hidden ? 'Hide' : 'Show';
  };

  document.getElementById('btn-sync-save').onclick = async () => {
    const url = document.getElementById('sync-url').value.trim();
    const token = document.getElementById('sync-token').value.trim();
    const autoSync = document.getElementById('sync-auto').checked;

    if (!url || !/^https:\/\/script\.google\.com\/macros\//.test(url)) {
      lastSyncError = 'Please enter a valid Google Apps Script Web App URL (https://script.google.com/macros/.../exec).';
      syncState = 'error';
      renderSyncStatus();
      return;
    }
    if (!token) {
      lastSyncError = 'Please enter the same passcode (SECRET_TOKEN) you set in Apps Script.';
      syncState = 'error';
      renderSyncStatus();
      return;
    }

    syncConfig.url = url;
    syncConfig.token = token;
    syncConfig.autoSync = autoSync;
    syncConfig.dirty = true;
    persistSyncConfig();

    const saveBtn = document.getElementById('btn-sync-save');
    saveBtn.disabled = true;
    saveBtn.textContent = 'Syncing…';
    const ok = await runSync({ silent: false });
    saveBtn.disabled = false;
    saveBtn.textContent = 'Save & Sync Now';
    if (ok) {
      setTimeout(() => syncModal.classList.add('hidden'), 600);
    }
  };

  document.getElementById('btn-sync-disconnect').onclick = () => {
    syncConfig = { url: '', token: '', autoSync: true, lastSyncedAt: 0, dirty: false };
    syncState = 'disconnected';
    lastSyncError = '';
    persistSyncConfig();
    document.getElementById('sync-url').value = '';
    document.getElementById('sync-token').value = '';
    renderSyncStatus();
    showToast('Disconnected (local notes kept)');
  };

  document.getElementById('btn-copy-script').onclick = async () => {
    try {
      const res = await fetch('./google-apps-script/Code.gs');
      const code = await res.text();
      await navigator.clipboard.writeText(code);
      showToast('Apps Script copied');
    } catch (e) {
      showToast('Tap "View on GitHub" to copy script');
    }
  };

  // Auto-grow composer textarea
  const quickBody = document.getElementById('quick-body');
  quickBody.addEventListener('input', () => {
    quickBody.style.height = 'auto';
    quickBody.style.height = Math.min(quickBody.scrollHeight, 180) + 'px';
  });
  quickBody.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') saveQuickNote();
  });

  document.getElementById('btn-save').onclick = saveQuickNote;
  document.querySelectorAll('.quick-tag-chip').forEach((btn) => {
    btn.onclick = () => {
      const t = btn.dataset.quickTag;
      if (selectedQuickTags.has(t)) selectedQuickTags.delete(t);
      else selectedQuickTags.add(t);
      syncQuickTagChips();
    };
  });

  // Search toggle
  const searchWrap = document.getElementById('search-wrap');
  const searchInput = document.getElementById('search-input');
  const searchClear = document.getElementById('btn-search-clear');
  document.getElementById('btn-search-toggle').onclick = () => {
    searchWrap.classList.toggle('hidden');
    if (!searchWrap.classList.contains('hidden')) searchInput.focus();
    else {
      searchInput.value = '';
      searchQuery = '';
      searchClear.classList.add('hidden');
      renderNotes();
    }
  };
  searchInput.oninput = () => {
    searchQuery = searchInput.value;
    searchClear.classList.toggle('hidden', !searchQuery);
    renderNotes();
  };
  searchClear.onclick = () => {
    searchInput.value = '';
    searchQuery = '';
    searchClear.classList.add('hidden');
    searchInput.focus();
    renderNotes();
  };

  // Voice dictation (Web Speech API)
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const voiceBtn = document.getElementById('btn-voice');
  let recognition = null;
  let listening = false;
  if (!SpeechRec) {
    voiceBtn.onclick = () => showToast('Voice input requires Chrome or Safari');
  } else {
    voiceBtn.onclick = () => {
      if (listening && recognition) {
        recognition.stop();
        return;
      }
      recognition = new SpeechRec();
      recognition.lang = navigator.language || 'en-US';
      recognition.interimResults = false;
      recognition.onstart = () => {
        listening = true;
        voiceBtn.classList.add('listening');
        showToast('Listening...');
      };
      recognition.onresult = (e) => {
        const text = Array.from(e.results).map((r) => r[0].transcript).join(' ').trim();
        quickBody.value = (quickBody.value ? quickBody.value + ' ' : '') + text;
        quickBody.dispatchEvent(new Event('input'));
        quickBody.focus();
      };
      recognition.onerror = () => showToast('Could not capture voice');
      recognition.onend = () => {
        listening = false;
        voiceBtn.classList.remove('listening');
      };
      try { recognition.start(); } catch (e) {}
    };
  }

  // Editor events
  document.getElementById('edit-close').onclick = () => closeEditor(true);
  document.getElementById('edit-save').onclick = () => closeEditor(true);
  document.getElementById('edit-modal').onclick = (e) => {
    if (e.target.id === 'edit-modal') closeEditor(true);
  };
  document.getElementById('edit-pin').onclick = () => {
    if (!editingId) return;
    togglePin(editingId);
    const note = notes.find((n) => n.id === editingId && !n.deleted);
    if (note) syncEditPin(note.pinned);
  };
  document.getElementById('edit-copy').onclick = async () => {
    const text = [
      document.getElementById('edit-title').value,
      document.getElementById('edit-body').value
    ].filter(Boolean).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      showToast('Copied to clipboard');
    } catch (e) {
      showToast('Select text to copy');
    }
  };
  document.getElementById('edit-delete').onclick = () => {
    const id = editingId;
    closeEditor(false);
    if (id) deleteNote(id);
  };

  // Menu & backup actions
  const menuModal = document.getElementById('menu-modal');
  const guideModal = document.getElementById('guide-modal');
  document.getElementById('btn-menu').onclick = () => {
    renderSyncStatus();
    menuModal.classList.remove('hidden');
  };
  document.getElementById('menu-close').onclick = () => menuModal.classList.add('hidden');
  menuModal.onclick = (e) => { if (e.target === menuModal) menuModal.classList.add('hidden'); };

  document.getElementById('btn-install-guide').onclick = () => {
    menuModal.classList.add('hidden');
    guideModal.classList.remove('hidden');
  };
  document.getElementById('guide-close').onclick = () => guideModal.classList.add('hidden');
  guideModal.onclick = (e) => { if (e.target === guideModal) guideModal.classList.add('hidden'); };

  document.getElementById('btn-export-md').onclick = () => {
    const md = activeNotes().map((n) => {
      const heading = n.title ? `## ${n.title}` : '## Idea';
      const created = n.createdAt || n.updatedAt;
      const meta = (n.updatedAt - created) > 60000
        ? `*Created: ${formatDateTime(created)} · Updated: ${formatDateTime(n.updatedAt)}*`
        : `*Created: ${formatDateTime(created)}*`;
      const tags = (n.tags || []).map((t) => `#${t}`).join(' ');
      return `${heading}\n${meta}\n\n${n.body}\n${tags ? '\n' + tags : ''}\n`;
    }).join('\n---\n\n');
    downloadFile('spark-ideas.md', md || '# Spark Ideas\n', 'text/markdown');
    menuModal.classList.add('hidden');
    showToast('Exported Markdown');
  };

  document.getElementById('btn-export-json').onclick = () => {
    downloadFile('spark-ideas-backup.json', JSON.stringify(activeNotes(), null, 2), 'application/json');
    menuModal.classList.add('hidden');
    showToast('Backup downloaded');
  };

  document.getElementById('input-import').onchange = (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed)) {
          const now = Date.now();
          const map = new Map(notes.map((n) => [n.id, n]));
          let importedCount = 0;
          parsed.forEach((item) => {
            if (!item || (!item.title && !item.body)) return;
            const id = item.id || ('n_' + now + '_' + Math.random().toString(36).slice(2, 7));
            const existing = map.get(String(id));
            const importedCreated = Number(item.createdAt) || Number(item.updatedAt) || now;
            const createdAt = existing
              ? Math.min(existing.createdAt || importedCreated, importedCreated)
              : importedCreated;
            map.set(String(id), {
              id: String(id),
              title: String(item.title || ''),
              body: String(item.body || ''),
              tags: extractTags(`${item.title || ''} ${item.body || ''}`, item.tags || []),
              pinned: !!item.pinned,
              createdAt,
              updatedAt: now,
              deleted: false
            });
            importedCount++;
          });
          notes = Array.from(map.values());
          persistNotes();
          render();
          markDirtyAndScheduleSync();
          showToast(`Imported ${importedCount} ideas`);
        }
      } catch (err) {
        showToast('Invalid backup file');
      }
      e.target.value = '';
      menuModal.classList.add('hidden');
    };
    reader.readAsText(file);
  };

  document.getElementById('btn-clear-all').onclick = () => {
    const visible = activeNotes();
    if (visible.length === 0) return;
    const now = Date.now();
    lastClearedIds = visible.map((n) => n.id);
    visible.forEach((n) => {
      n.deleted = true;
      n.updatedAt = now;
    });
    persistNotes();
    render();
    menuModal.classList.add('hidden');
    markDirtyAndScheduleSync();
    showToast('Cleared all notes', 'Undo', () => {
      if (!lastClearedIds) return;
      const undoTime = Date.now();
      const set = new Set(lastClearedIds);
      notes.forEach((n) => {
        if (set.has(n.id)) {
          n.deleted = false;
          n.updatedAt = undoTime;
        }
      });
      lastClearedIds = null;
      persistNotes();
      render();
      markDirtyAndScheduleSync();
    });
  };

  // Keyboard Escape handling
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!document.getElementById('edit-modal').classList.contains('hidden')) closeEditor(true);
      if (!syncModal.classList.contains('hidden')) syncModal.classList.add('hidden');
      if (!menuModal.classList.contains('hidden')) menuModal.classList.add('hidden');
      if (!guideModal.classList.contains('hidden')) guideModal.classList.add('hidden');
    }
  });

  // Auto-sync on reconnect & foreground resume
  window.addEventListener('online', () => {
    if (syncConfig.url && syncConfig.autoSync) {
      runSync({ silent: true });
    } else {
      renderSyncStatus();
    }
  });
  window.addEventListener('offline', () => renderSyncStatus());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && syncConfig.url && syncConfig.autoSync) {
      if (Date.now() - lastSyncAttemptAt > 15000) {
        runSync({ silent: true });
      }
    }
  });

  // PWA install prompt
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    document.getElementById('install-banner').classList.remove('hidden');
  });
  document.getElementById('btn-install-later').onclick = () => {
    document.getElementById('install-banner').classList.add('hidden');
  };
  document.getElementById('btn-install-now').onclick = async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    document.getElementById('install-banner').classList.add('hidden');
  };

  // Register Service Worker for offline use
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    });
  }

  render();
  if (syncConfig.url && syncConfig.autoSync && navigator.onLine) {
    runSync({ silent: true });
  }
})();
