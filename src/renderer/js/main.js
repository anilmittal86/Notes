import { hydrateIcons } from './markdownRenderer.js';
import { renderLockScreen } from './views/lockScreen.js';
import { renderSidebar } from './views/sidebar.js';
import { renderEntryList, updateEntryListCards } from './views/entryList.js';
import {
  renderWelcomePane,
  renderStudioPane,
  destroyStudioEditor,
} from './views/studio.js';
import { openCommandPalette } from './views/commandPalette.js';
import { openSettingsModal, showConfirmDialog, showPromptDialog } from './views/modals.js';

const api = window.journalAPI;

const els = {
  lockScreen: document.getElementById('lockScreen'),
  workspaceShell: document.getElementById('workspaceShell'),
  sidebarPane: document.getElementById('sidebarPane'),
  listPane: document.getElementById('listPane'),
  detailPane: document.getElementById('detailPane'),
  statusBar: document.getElementById('statusBar'),
  paletteBackdrop: document.getElementById('paletteBackdrop'),
  modalBackdrop: document.getElementById('modalBackdrop'),
  dialogBackdrop: document.getElementById('dialogBackdrop'),
  toast: document.getElementById('toast'),
  hljsLightCss: document.getElementById('hljsLightCss'),
  hljsDarkCss: document.getElementById('hljsDarkCss'),
};

const state = {
  theme: 'light',
  sidebarCollapsed: false,
  focusMode: false,
  bootstrap: null,
  entries: [],
  allCachedEntries: [],
  selectedEntryId: null,
  currentDoc: null,
  revisionsOpen: false,
  revisions: [],
  saving: false,
  filter: {
    navKey: 'all',
    tag: null,
    search: '',
  },
};

let toastTimer = null;
let autosaveTimer = null;

function showToast(msg) {
  clearTimeout(toastTimer);
  els.toast.textContent = msg;
  els.toast.hidden = false;
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, 2600);
}

function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  if (state.theme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    els.hljsLightCss.disabled = true;
    els.hljsDarkCss.disabled = false;
  } else {
    document.documentElement.removeAttribute('data-theme');
    els.hljsLightCss.disabled = false;
    els.hljsDarkCss.disabled = true;
  }
  localStorage.setItem('journal_theme', state.theme);
}

function initTheme() {
  const saved = localStorage.getItem('journal_theme');
  const prefersDark =
    window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'dark' : 'light'));
}

function docFromEntry(entry) {
  if (!entry) return null;
  return {
    id: entry.id,
    title: entry.title || '',
    tagsText: (entry.tags || []).join(', '),
    content: entry.content || '',
    visibility: entry.visibility || 'private',
    pinned: Boolean(entry.pinned),
    revisionCount: entry.revisionCount || 0,
    updatedAt: entry.updatedAt || null,
    dirty: false,
  };
}

function buildQueryFromFilter() {
  const f = state.filter;
  const query = {
    search: f.search,
    sort: 'updated',
    tag: f.tag,
    status: 'active',
  };

  if (f.tag) return query;
  if (f.navKey === 'pinned') query.pinnedOnly = true;
  else if (f.navKey === 'private') query.visibility = 'private';
  else if (f.navKey === 'public') query.visibility = 'public';
  return query;
}

async function fetchEntries({ preserveSearchFocus = false } = {}) {
  const res = await api.listEntries(buildQueryFromFilter());
  state.entries = res.entries;
  state.bootstrap.counts = res.counts;
  state.bootstrap.tags = res.tags;

  if (!state.filter.search && !state.filter.tag && state.filter.navKey === 'all') {
    state.allCachedEntries = res.entries;
  }

  if (state.selectedEntryId) {
    const match = state.entries.find((e) => e.id === state.selectedEntryId);
    if (match) {
      if (!state.currentDoc || state.currentDoc.id !== match.id) {
        const full = await api.getEntry(match.id).catch(() => match);
        state.currentDoc = docFromEntry(full);
      }
    } else if (!state.currentDoc?.dirty) {
      if (state.entries.length > 0 && !preserveSearchFocus) {
        state.selectedEntryId = state.entries[0].id;
        const full = await api.getEntry(state.selectedEntryId).catch(() => state.entries[0]);
        state.currentDoc = docFromEntry(full);
      } else {
        state.selectedEntryId = null;
        state.currentDoc = null;
      }
    }
  } else if (!state.currentDoc && state.entries.length > 0 && !preserveSearchFocus) {
    state.selectedEntryId = state.entries[0].id;
    const full = await api.getEntry(state.selectedEntryId).catch(() => state.entries[0]);
    state.currentDoc = docFromEntry(full);
  }

  if (preserveSearchFocus) {
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
    updateEntryListCards(els.listPane, state, listHandlers);
    renderStatusBar();
  } else {
    renderWorkspace();
  }
}

function renderStatusBar() {
  if (!state.bootstrap?.authState?.unlocked) {
    els.statusBar.innerHTML = '';
    return;
  }
  const { vaultDir, appVersion, lanStatus, counts = {} } = state.bootstrap;
  const lanText = lanStatus?.running ? `LAN :${lanStatus.port}` : 'Air-Gapped (No Ports)';

  els.statusBar.innerHTML = `
    <div class="statusbar-group">
      <button id="sbOpenVault" class="statusbar-btn" type="button" title="Open Local Vault Folder">
        <i data-lucide="database" style="width:12px;height:12px"></i>
        <span>SQLite Vault · ${counts.allActive || 0} Entries</span>
      </button>
      <span style="opacity:0.65;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:340px;">${vaultDir}</span>
    </div>
    <div class="statusbar-group">
      <button id="sbLanBtn" class="statusbar-btn" type="button">
        <i data-lucide="radio" style="width:12px;height:12px"></i>
        <span>${lanText}</span>
      </button>
      <span>v${appVersion}</span>
    </div>
  `;
  hydrateIcons(els.statusBar);
  els.statusBar.querySelector('#sbOpenVault')?.addEventListener('click', () => api.openVaultFolder('vault'));
  els.statusBar.querySelector('#sbLanBtn')?.addEventListener('click', () => openSettings('lan'));
}

function renderDetail() {
  if (state.currentDoc) {
    renderStudioPane(els.detailPane, state, state.currentDoc, studioHandlers);
    return;
  }
  renderWelcomePane(els.detailPane, state, {
    onToggleSidebar: toggleSidebar,
    onOpenPalette: handleOpenPalette,
    onNewEntry: startNewEntry,
  });
}

function renderWorkspace() {
  if (!state.bootstrap?.authState?.unlocked) {
    destroyStudioEditor();
    els.lockScreen.hidden = false;
    els.workspaceShell.hidden = true;
    els.statusBar.hidden = true;
    renderLockScreen(els.lockScreen, state, lockHandlers);
    return;
  }

  els.lockScreen.hidden = true;
  els.workspaceShell.hidden = false;
  els.statusBar.hidden = false;

  els.workspaceShell.classList.toggle('sidebar-collapsed', state.sidebarCollapsed);
  els.workspaceShell.classList.toggle('focus-mode', state.focusMode);

  renderSidebar(els.sidebarPane, state, sidebarHandlers);
  renderEntryList(els.listPane, state, listHandlers);
  renderDetail();
  renderStatusBar();
}

function toggleSidebar() {
  if (state.focusMode) {
    state.focusMode = false;
    state.sidebarCollapsed = false;
  } else {
    state.sidebarCollapsed = !state.sidebarCollapsed;
  }
  renderWorkspace();
}

function toggleFocusMode() {
  state.focusMode = !state.focusMode;
  renderWorkspace();
}

async function flushCurrentDocIfDirty({ commitRevision = false } = {}) {
  clearTimeout(autosaveTimer);
  if (state.currentDoc && state.currentDoc.dirty) {
    await saveCurrentDoc({ commitRevision, silent: true });
  }
}

async function selectEntry(id) {
  if (state.selectedEntryId === id && state.currentDoc?.id === id) return;
  await flushCurrentDocIfDirty({ commitRevision: true });

  state.revisionsOpen = false;
  state.revisions = [];
  state.selectedEntryId = id;
  const full = await api.getEntry(id);
  state.currentDoc = docFromEntry(full);
  renderWorkspace();
}

async function startNewEntry() {
  await flushCurrentDocIfDirty({ commitRevision: true });
  state.revisionsOpen = false;
  state.revisions = [];
  state.selectedEntryId = null;
  state.currentDoc = {
    id: null,
    title: '',
    tagsText: state.filter.tag || '',
    content: '',
    visibility: 'private',
    pinned: false,
    revisionCount: 0,
    updatedAt: null,
    dirty: false,
  };
  renderWorkspace();
}

function scheduleAutosave() {
  clearTimeout(autosaveTimer);
  if (!state.currentDoc) return;
  autosaveTimer = setTimeout(() => {
    if (state.currentDoc && state.currentDoc.dirty && !state.saving) {
      saveCurrentDoc({ commitRevision: false, silent: true }).catch(() => {});
    }
  }, 900);
}

async function saveCurrentDoc({ commitRevision = true, silent = false } = {}) {
  const doc = state.currentDoc;
  if (!doc || state.saving) return false;

  if (!doc.title.trim() && !doc.content.trim()) {
    if (!silent) showToast('Write something before saving.');
    return false;
  }

  state.saving = true;
  const payload = {
    type: 'note',
    noteKind: null,
    visibility: doc.visibility,
    pinned: doc.pinned,
    title: doc.title.trim(),
    content: doc.content,
    tags: doc.tagsText,
  };

  try {
    let savedEntry;
    const wasNew = !doc.id;
    if (doc.id) {
      const res = await api.updateEntry(doc.id, payload, commitRevision);
      savedEntry = res.entry;
      state.bootstrap.counts = res.counts;
      state.bootstrap.tags = res.tags;
    } else {
      const res = await api.createEntry(payload);
      savedEntry = res.entry;
      doc.id = savedEntry.id;
      state.selectedEntryId = savedEntry.id;
      state.bootstrap.counts = res.counts;
      state.bootstrap.tags = res.tags;
    }

    doc.dirty = false;
    doc.updatedAt = savedEntry.updatedAt;
    doc.revisionCount = savedEntry.revisionCount || 0;
    state.saving = false;

    const listRes = await api.listEntries(buildQueryFromFilter());
    state.entries = listRes.entries;
    if (!state.filter.search && !state.filter.tag && state.filter.navKey === 'all') {
      state.allCachedEntries = listRes.entries;
    }

    // Update sidebar, list, and status without recreating TipTap editor & losing focus
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
    updateEntryListCards(els.listPane, state, listHandlers);
    renderStatusBar();

    const saveInd = els.detailPane.querySelector('#studioSaveIndicator');
    if (saveInd) saveInd.textContent = 'Saved';
    const histBtn = els.detailPane.querySelector('#studioHistoryBtn');
    if (histBtn) histBtn.lastChild.textContent = ` ${doc.revisionCount}`;

    if (wasNew) {
      // Refresh topbar delete/history buttons once draft acquires an ID, preserving selection/focus?
      // Only re-render topbar controls gently if explicit save; otherwise next navigation renders them cleanly.
      if (!silent) renderDetail();
    }

    if (!silent) {
      showToast(commitRevision ? 'Saved snapshot' : 'Saved');
    }
    return true;
  } catch (err) {
    state.saving = false;
    if (!silent) showToast(err.message);
    return false;
  }
}

function openSettings(tab = 'general') {
  openSettingsModal(els.modalBackdrop, state, tab, {
    onSaveProfile: async (profile) => {
      state.bootstrap.site = await api.updateSiteProfile(profile);
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
      showToast('Publication profile saved');
    },
    onOpenVaultFolder: (target) => api.openVaultFolder(target),
    onChangeVaultLocation: async () => {
      const res = await api.changeVaultLocation();
      if (res.canceled) return false;
      state.bootstrap = res.bootstrap;
      state.selectedEntryId = null;
      state.currentDoc = null;
      await fetchEntries();
      showToast('Switched local vault location');
      return true;
    },
    onCreateBackup: async () => {
      const res = await api.createBackup();
      state.bootstrap.backups = res.backups;
      showToast('SQLite backup created');
    },
    onUpdateSecurity: async (policy) => {
      state.bootstrap = await api.authUpdateSecurity(policy);
      showToast('Security policy updated');
    },
    onChangePassword: async (payload) => {
      await api.authChangePassword(payload);
      showToast('Author passphrase updated');
    },
    onLanStart: async (opts) => {
      state.bootstrap.lanStatus = await api.lanStart(opts);
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
      renderStatusBar();
      showToast(`LAN Reader running on port ${state.bootstrap.lanStatus.port}`);
    },
    onLanStop: async () => {
      state.bootstrap.lanStatus = await api.lanStop();
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
      renderStatusBar();
      showToast('LAN Reader stopped');
    },
    onOpenExternal: (url) => api.openExternal(url),
    onExportJson: async () => {
      const res = await api.exportJson({ includePrivate: true });
      if (!res.canceled) showToast(`Exported ${res.count} entries to JSON`);
    },
    onExportMarkdown: async () => {
      const res = await api.exportMarkdown({ includePrivate: true });
      if (!res.canceled) showToast(`Exported ${res.count} Markdown files`);
    },
    onExportStaticSite: async () => {
      const res = await api.exportStaticSite();
      if (!res.canceled) showToast(`Built offline static HTML site (${res.count} public entries)`);
    },
    onImportJson: async () => {
      const res = await api.importJsonBackup();
      if (!res.canceled) {
        await fetchEntries();
        showToast(`Imported ${res.added} entries (${res.skipped} skipped)`);
      }
    },
  });
}

function handleOpenPalette() {
  if (!state.bootstrap?.authState?.unlocked) return;
  openCommandPalette(els.paletteBackdrop, state, {
    onNewEntry: startNewEntry,
    onToggleTheme: () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
      renderSidebar(els.sidebarPane, state, sidebarHandlers);
    },
    onToggleSidebar: toggleSidebar,
    onCreateBackup: async () => {
      const res = await api.createBackup();
      state.bootstrap.backups = res.backups;
      showToast('SQLite backup created');
    },
    onOpenVaultFolder: (t) => api.openVaultFolder(t),
    onOpenSettings: openSettings,
    onExportStaticSite: async () => {
      const res = await api.exportStaticSite();
      if (!res.canceled) showToast(`Built offline static site (${res.count} public entries)`);
    },
    onLockVault: lockVaultNow,
    onSelectEntry: selectEntry,
  });
}

async function lockVaultNow() {
  await flushCurrentDocIfDirty({ commitRevision: true });
  destroyStudioEditor();
  state.currentDoc = null;
  state.selectedEntryId = null;
  state.entries = [];
  state.allCachedEntries = [];
  state.bootstrap = await api.authLock();
  renderWorkspace();
}

const lockHandlers = {
  onSetup: async (payload) => {
    state.bootstrap = await api.authSetup(payload);
    await fetchEntries();
    showToast('Vault initialized & unlocked');
  },
  onUnlock: async (payload) => {
    state.bootstrap = await api.authUnlock(payload);
    await fetchEntries();
  },
  onUnlockTrusted: async () => {
    state.bootstrap = await api.authUnlockTrusted();
    await fetchEntries();
  },
};

const sidebarHandlers = {
  onNewEntry: startNewEntry,
  onSelectNav: async (navKey) => {
    await flushCurrentDocIfDirty({ commitRevision: false });
    state.filter.navKey = navKey;
    state.filter.tag = null;
    await fetchEntries();
  },
  onSelectTag: async (tag) => {
    await flushCurrentDocIfDirty({ commitRevision: false });
    state.filter.tag = state.filter.tag === tag ? null : tag;
    await fetchEntries();
  },
  onOpenSettings: openSettings,
  onOpenPalette: handleOpenPalette,
  onToggleTheme: () => {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
  },
  onLockVault: lockVaultNow,
};

const listHandlers = {
  onToggleSidebar: toggleSidebar,
  onSearchChange: async (q) => {
    state.filter.search = q;
    await fetchEntries({ preserveSearchFocus: true });
  },
  onClearFilters: async () => {
    state.filter.search = '';
    state.filter.tag = null;
    state.filter.navKey = 'all';
    await fetchEntries();
  },
  onNewEntry: startNewEntry,
  onSelectEntry: selectEntry,
};

const studioHandlers = {
  onToggleFocus: toggleFocusMode,
  onTitleChange: (val) => {
    if (!state.currentDoc) return;
    state.currentDoc.title = val;
    state.currentDoc.dirty = true;
    scheduleAutosave();
  },
  onTagsChange: (val) => {
    if (!state.currentDoc) return;
    state.currentDoc.tagsText = val;
    state.currentDoc.dirty = true;
    scheduleAutosave();
  },
  onContentChange: (md) => {
    if (!state.currentDoc) return;
    state.currentDoc.content = md;
    state.currentDoc.dirty = true;
    scheduleAutosave();
  },
  onSaveNow: () => saveCurrentDoc({ commitRevision: true, silent: false }),
  onToggleVisibility: async () => {
    if (!state.currentDoc) return;
    const nextVis = state.currentDoc.visibility === 'public' ? 'private' : 'public';
    state.currentDoc.visibility = nextVis;
    state.currentDoc.dirty = true;
    await saveCurrentDoc({ commitRevision: false, silent: true });
    renderDetail();
    showToast(nextVis === 'public' ? 'Public' : 'Private');
  },
  onTogglePin: async () => {
    if (!state.currentDoc) return;
    state.currentDoc.pinned = !state.currentDoc.pinned;
    state.currentDoc.dirty = true;
    await saveCurrentDoc({ commitRevision: false, silent: true });
    renderDetail();
  },
  onToggleRevisions: async () => {
    if (!state.currentDoc?.id) return;
    state.revisionsOpen = !state.revisionsOpen;
    if (state.revisionsOpen) {
      state.revisions = await api.listRevisions(state.currentDoc.id);
    }
    renderDetail();
  },
  onCloseRevisions: () => {
    state.revisionsOpen = false;
    renderDetail();
  },
  onRestoreRevision: async (revisionId) => {
    if (!state.currentDoc?.id) return;
    const ok = await showConfirmDialog(els.dialogBackdrop, {
      title: 'Restore Previous Version?',
      message: 'The current version will be saved in history before restoring this snapshot.',
      confirmLabel: 'Restore',
    });
    if (!ok) return;
    const res = await api.restoreRevision(state.currentDoc.id, revisionId);
    state.currentDoc = docFromEntry(res.entry);
    state.revisions = await api.listRevisions(res.entry.id);
    await fetchEntries();
    showToast('Revision restored');
  },
  onDelete: async () => {
    if (!state.currentDoc?.id) return;
    const label = state.currentDoc.title ? `"${state.currentDoc.title}"` : 'this entry';
    const ok = await showConfirmDialog(els.dialogBackdrop, {
      title: 'Delete Entry?',
      message: `Delete ${label}? Automatic local SQLite backups remain in vault/backups/.`,
      confirmLabel: 'Delete',
      danger: true,
    });
    if (!ok) return;
    await api.deleteEntryPermanent(state.currentDoc.id);
    destroyStudioEditor();
    state.selectedEntryId = null;
    state.currentDoc = null;
    state.revisionsOpen = false;
    await fetchEntries();
    showToast('Entry deleted');
  },
  onPromptLink: (initialValue = '') =>
    showPromptDialog(els.dialogBackdrop, {
      title: 'Link URL',
      label: 'Enter URL (leave blank to remove link)',
      placeholder: 'https://...',
      initialValue,
      allowEmpty: true,
    }),
  onPickImage: async () => {
    try {
      const res = await api.pickAndSaveAttachment();
      if (res.canceled) return null;
      showToast('Image stored in local vault');
      return res.attachment;
    } catch (err) {
      showToast(err.message);
      return null;
    }
  },
  onPasteImageBytes: async (bytes, filename, mimeType) => {
    try {
      const att = await api.saveAttachmentBytes(bytes, filename, mimeType);
      showToast('Image stored in local vault');
      return att;
    } catch (err) {
      showToast(err.message);
      return null;
    }
  },
  onOpenExternal: (url) => api.openExternal(url),
};

// Global Keyboard Shortcuts
window.addEventListener('keydown', (e) => {
  if (!state.bootstrap?.authState?.unlocked) return;

  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();

  if (mod && key === 'k') {
    e.preventDefault();
    handleOpenPalette();
  } else if (mod && key === 'n') {
    e.preventDefault();
    startNewEntry();
  } else if (mod && key === 's' && state.currentDoc) {
    e.preventDefault();
    saveCurrentDoc({ commitRevision: true, silent: false });
  } else if (mod && key === 'f') {
    e.preventDefault();
    if (state.focusMode) {
      state.focusMode = false;
      renderWorkspace();
    }
    els.listPane.querySelector('#vaultSearchInput')?.focus();
  } else if (mod && key === '\\') {
    e.preventDefault();
    toggleSidebar();
  } else if (mod && e.shiftKey && key === 'd') {
    e.preventDefault();
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
  } else if (mod && key === ',') {
    e.preventDefault();
    openSettings('general');
  } else if (mod && key === 'l') {
    e.preventDefault();
    lockVaultNow();
  } else if (e.key === 'Escape') {
    if (!els.dialogBackdrop.hidden) return;
    if (!els.paletteBackdrop.hidden) {
      els.paletteBackdrop.hidden = true;
      els.paletteBackdrop.innerHTML = '';
    } else if (!els.modalBackdrop.hidden) {
      els.modalBackdrop.hidden = true;
      els.modalBackdrop.innerHTML = '';
    } else if (state.focusMode) {
      state.focusMode = false;
      renderWorkspace();
    }
  }
});

let lastPing = 0;
function pingActivity() {
  const now = Date.now();
  if (now - lastPing > 30000 && state.bootstrap?.authState?.unlocked) {
    lastPing = now;
    api.touchActivity().catch(() => {});
  }
}
window.addEventListener('pointerdown', pingActivity);
window.addEventListener('keydown', pingActivity);

api.onVaultLocked(async () => {
  destroyStudioEditor();
  state.currentDoc = null;
  state.selectedEntryId = null;
  state.entries = [];
  state.bootstrap = await api.bootstrap();
  renderWorkspace();
  showToast('Vault auto-locked due to inactivity');
});

api.onMenuCommand(async (cmd) => {
  if (!state.bootstrap?.authState?.unlocked) return;
  if (cmd === 'new-entry') startNewEntry();
  else if (cmd === 'command-palette') handleOpenPalette();
  else if (cmd === 'lock-vault') lockVaultNow();
  else if (cmd === 'toggle-sidebar') toggleSidebar();
  else if (cmd === 'toggle-theme') {
    applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    renderSidebar(els.sidebarPane, state, sidebarHandlers);
  } else if (cmd === 'open-settings') openSettings('general');
  else if (cmd === 'create-backup') {
    const res = await api.createBackup();
    state.bootstrap.backups = res.backups;
    showToast('SQLite backup created');
  }
});

async function boot() {
  initTheme();
  state.bootstrap = await api.bootstrap();
  if (state.bootstrap.authState.unlocked) {
    await fetchEntries();
  } else {
    renderWorkspace();
  }
}

boot().catch((err) => {
  document.body.innerHTML = `<div style="padding:40px;font-family:sans-serif">Failed to boot local journal: ${err.message}</div>`;
});
