(() => {
  const STORAGE_KEY = 'spark_quick_notes_v1';
  const THEME_KEY = 'spark_theme_v1';

  const DEFAULT_NOTES = [
    {
      id: 'seed-1',
      title: 'Weekend trip idea',
      body: 'Check trains to Chiang Mai or Kanchanaburi for a quiet 2-day escape. Bring film camera and small sketchbook. #idea #travel',
      tags: ['idea', 'travel'],
      pinned: true,
      updatedAt: Date.now() - 1000 * 60 * 18
    },
    {
      id: 'seed-2',
      title: 'App features to add next',
      body: 'Voice dictation shortcut, daily reminder nudge, and simple checklist toggle for #todo notes.',
      tags: ['todo', 'idea'],
      pinned: false,
      updatedAt: Date.now() - 1000 * 60 * 95
    },
    {
      id: 'seed-3',
      title: '',
      body: 'Pick up cold brew beans and oat milk on the way home #buy',
      tags: ['buy'],
      pinned: false,
      updatedAt: Date.now() - 1000 * 60 * 60 * 5
    }
  ];

  let notes = loadNotes();
  let activeFilter = 'all';
  let searchQuery = '';
  let selectedQuickTags = new Set();
  let editingId = null;
  let lastDeleted = null;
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
  function loadNotes() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (e) {}
    return DEFAULT_NOTES;
  }

  function persistNotes() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(notes));
    } catch (e) {}
  }

  // Helpers
  function extractTags(text, extra = []) {
    const set = new Set(extra.map((t) => t.toLowerCase()));
    const matches = (text || '').match(/#([a-zA-Z0-9_\u0E00-\u0E7F-]+)/g) || [];
    matches.forEach((m) => set.add(m.slice(1).toLowerCase()));
    return Array.from(set);
  }

  function relativeTime(ts) {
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
    notes.forEach((n) => (n.tags || []).forEach((t) => {
      counts[t] = (counts[t] || 0) + 1;
    }));
    return Object.entries(counts).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }

  // Rendering
  function renderFilters() {
    const bar = document.getElementById('filter-bar');
    const pinnedCount = notes.filter((n) => n.pinned).length;
    const tags = getAllTags();

    const chips = [
      { id: 'all', label: `All (${notes.length})` },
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
    return notes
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
    const list = document.getElementById('notes-list');
    const empty = document.getElementById('empty-state');
    document.getElementById('stats-text').textContent =
      `${notes.length} ${notes.length === 1 ? 'idea' : 'ideas'} saved`;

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
            <span class="note-time">${relativeTime(n.updatedAt)}</span>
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

  function render() {
    renderFilters();
    renderNotes();
  }

  // Actions
  function saveQuickNote() {
    const titleEl = document.getElementById('quick-title');
    const bodyEl = document.getElementById('quick-body');
    const title = titleEl.value.trim();
    const body = bodyEl.value.trim();
    if (!title && !body) {
      bodyEl.focus();
      return;
    }

    const tags = extractTags(`${title} ${body}`, Array.from(selectedQuickTags));
    notes.unshift({
      id: 'n_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      title,
      body,
      tags,
      pinned: false,
      updatedAt: Date.now()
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
  }

  function syncQuickTagChips() {
    document.querySelectorAll('.quick-tag-chip').forEach((btn) => {
      btn.classList.toggle('active', selectedQuickTags.has(btn.dataset.quickTag));
    });
  }

  function togglePin(id) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    note.pinned = !note.pinned;
    persistNotes();
    render();
    showToast(note.pinned ? 'Pinned to top' : 'Unpinned');
  }

  function openEditor(id) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    editingId = id;
    document.getElementById('edit-title').value = note.title || '';
    document.getElementById('edit-body').value = note.body || '';
    document.getElementById('edit-meta').textContent = relativeTime(note.updatedAt);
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
      const note = notes.find((n) => n.id === editingId);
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
        }
      }
    }
    editingId = null;
    document.getElementById('edit-modal').classList.add('hidden');
  }

  function deleteNote(id) {
    const idx = notes.findIndex((n) => n.id === id);
    if (idx === -1) return;
    const [removed] = notes.splice(idx, 1);
    lastDeleted = { note: removed, index: idx };
    persistNotes();
    render();
    showToast('Idea deleted', 'Undo', () => {
      if (!lastDeleted) return;
      notes.splice(Math.min(lastDeleted.index, notes.length), 0, lastDeleted.note);
      lastDeleted = null;
      persistNotes();
      render();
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
    const note = notes.find((n) => n.id === editingId);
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
  document.getElementById('btn-menu').onclick = () => menuModal.classList.remove('hidden');
  document.getElementById('menu-close').onclick = () => menuModal.classList.add('hidden');
  menuModal.onclick = (e) => { if (e.target === menuModal) menuModal.classList.add('hidden'); };

  document.getElementById('btn-install-guide').onclick = () => {
    menuModal.classList.add('hidden');
    guideModal.classList.remove('hidden');
  };
  document.getElementById('guide-close').onclick = () => guideModal.classList.add('hidden');
  guideModal.onclick = (e) => { if (e.target === guideModal) guideModal.classList.add('hidden'); };

  document.getElementById('btn-export-md').onclick = () => {
    const md = notes.map((n) => {
      const heading = n.title ? `## ${n.title}` : '## Idea';
      const tags = (n.tags || []).map((t) => `#${t}`).join(' ');
      return `${heading}\n${n.body}\n${tags ? '\n' + tags : ''}\n`;
    }).join('\n---\n\n');
    downloadFile('spark-ideas.md', md || '# Spark Ideas\n', 'text/markdown');
    menuModal.classList.add('hidden');
    showToast('Exported Markdown');
  };

  document.getElementById('btn-export-json').onclick = () => {
    downloadFile('spark-ideas-backup.json', JSON.stringify(notes, null, 2), 'application/json');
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
          notes = parsed.filter((n) => n && (n.title || n.body));
          persistNotes();
          render();
          showToast(`Restored ${notes.length} ideas`);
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
    if (notes.length === 0) return;
    const backup = [...notes];
    notes = [];
    persistNotes();
    render();
    menuModal.classList.add('hidden');
    showToast('Cleared all notes', 'Undo', () => {
      notes = backup;
      persistNotes();
      render();
    });
  };

  // Keyboard Escape handling
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (!document.getElementById('edit-modal').classList.contains('hidden')) closeEditor(true);
      if (!menuModal.classList.contains('hidden')) menuModal.classList.add('hidden');
      if (!guideModal.classList.contains('hidden')) guideModal.classList.add('hidden');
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
})();
