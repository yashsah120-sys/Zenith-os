import { vfs, ROOT_IDS } from '../core/fs.js';
import { UI_ICONS } from '../core/icons.js';
import { bus, OS_EVENTS } from '../core/events.js';
import { sysState } from '../core/state.js';
import { logActivity } from '../core/timeline.js';
import { createCodeEditorWidget } from './code-editor.js';
import { openHandoffSheet, setWallpaperFromImage } from '../core/interconnect.js';
import { openPublishWizardModal } from '../core/app-publisher.js';
import { dialogService } from '../core/dialogs.js';
import { createZip, nodeToUint8, uint8ToDataUrl } from '../core/zip.js';
import { openQuickLook, isQuickLookOpen } from '../core/quicklook.js';

const SMART_FOLDERS = {
  FAVORITES: '__smart_favorites',
  RECENT: '__smart_recent',
  FREQUENT: '__smart_frequent',
  IMAGES: '__smart_images',
  CODE: '__smart_code',
  DOCS: '__smart_docs',
};

function normalizeFolderId(fid) {
  if (!fid) return ROOT_IDS.DOCUMENTS;
  if (String(fid).startsWith('smart:')) {
    return `__smart_${String(fid).slice(6).toLowerCase()}`;
  }
  return fid;
}

const LOCATION_META = {
  [ROOT_IDS.HOME]: { label: 'Home', icon: '🏠', sub: 'Personal Home Directory' },
  [ROOT_IDS.DESKTOP]: { label: 'Desktop', icon: '🖥️', sub: 'Desktop Shortcuts & Files' },
  [ROOT_IDS.DOCUMENTS]: { label: 'Documents', icon: '📄', sub: 'Local Documents Folder' },
  [ROOT_IDS.DOWNLOADS]: { label: 'Downloads', icon: '⬇️', sub: 'Saved Browser & Device Downloads' },
  [ROOT_IDS.PICTURES]: { label: 'Pictures', icon: '🖼️', sub: 'Photos & Saved Wallpapers' },
  [ROOT_IDS.VIDEOS]: { label: 'Videos', icon: '🎬', sub: 'Video Clips & Recordings' },
  [ROOT_IDS.MUSIC]: { label: 'Music', icon: '🎵', sub: 'Audio Tracks & Studio Exports' },
  [ROOT_IDS.PROJECTS]: { label: 'Projects', icon: '🧰', sub: 'Code & Web App Workspaces' },
  [ROOT_IDS.APPLICATIONS]: { label: 'Applications', icon: '🧩', sub: 'Installed App Packages' },
  [ROOT_IDS.SHARED]: { label: 'Shared', icon: '🤝', sub: 'Shared Cross-App Files' },
  [ROOT_IDS.ROOT]: { label: 'Zenith Drive', icon: '💾', sub: 'Root IndexedDB Virtual Drive' },
  [ROOT_IDS.TRASH]: { label: 'Trash', icon: '🗑️', sub: 'Deleted Items (Recoverable)' },
  [SMART_FOLDERS.FAVORITES]: { label: 'Favorites', icon: '⭐', sub: 'Starred Files & Folders' },
  [SMART_FOLDERS.RECENT]: { label: 'Recent Files', icon: '🕒', sub: 'Recently Modified or Opened' },
  [SMART_FOLDERS.FREQUENT]: { label: 'Frequent', icon: '🔥', sub: 'Most Opened Files' },
  [SMART_FOLDERS.IMAGES]: { label: 'Images', icon: '🖼️', sub: 'All Images on Zenith Drive' },
  [SMART_FOLDERS.CODE]: { label: 'Code & HTML', icon: '⌘', sub: 'Source Files & Web Pages' },
  [SMART_FOLDERS.DOCS]: { label: 'Documents', icon: '📑', sub: 'Text, PDF & Markdown Files' },
};

const SIDEBAR_GROUPS = [
  {
    label: 'Locations',
    items: [
      ROOT_IDS.HOME,
      ROOT_IDS.DESKTOP,
      ROOT_IDS.DOCUMENTS,
      ROOT_IDS.DOWNLOADS,
      ROOT_IDS.PICTURES,
      ROOT_IDS.VIDEOS,
      ROOT_IDS.MUSIC,
      ROOT_IDS.PROJECTS,
      ROOT_IDS.APPLICATIONS,
      ROOT_IDS.SHARED,
      ROOT_IDS.ROOT,
      ROOT_IDS.TRASH,
    ],
  },
  {
    label: 'Smart Files',
    items: [
      SMART_FOLDERS.FAVORITES,
      SMART_FOLDERS.RECENT,
      SMART_FOLDERS.FREQUENT,
      SMART_FOLDERS.IMAGES,
      SMART_FOLDERS.CODE,
      SMART_FOLDERS.DOCS,
    ],
  },
];

export function mountFinder(container, winObj, launchContext, appCtx) {
  const initialFolder = normalizeFolderId(launchContext?.folderId || ROOT_IDS.DOCUMENTS);
  let tabs = [{ id: 'ftab_1', folderId: initialFolder, backStack: [], fwdStack: [] }];
  let activeTabId = tabs[0].id;
  let selectedId = null;
  const selectedIds = new Set();
  function clearSelection() {
    selectedId = null;
    selectedIds.clear();
  }
  function setSingleSelection(id) {
    selectedId = id || null;
    selectedIds.clear();
    if (id) selectedIds.add(id);
  }
  let clipboard = null;
  let viewMode = 'grid'; // 'grid' | 'column' | 'list'
  let sortBy = 'name'; // 'name' | 'date' | 'size' | 'type'
  let filterType = 'all'; // 'all' | 'folders' | 'images' | 'code' | 'docs'
  let activeTagFilter = '';
  let searchQuery = '';
  let previewOpen = true;
  let mobileDetail = true;
  let openPopover = null; // 'new' | 'more' | 'sel' | null
  let htmlWorkspaceNodeId = launchContext?.htmlPreviewNodeId || null;
  let htmlMode = 'split';
  let htmlDirty = false;
  let htmlEditorWidget = null;
  const undoStack = [];
  const hasOsFilePicker = typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function';

  function pushUndoEntry(entry) {
    undoStack.push(entry);
    if (undoStack.length > 25) undoStack.shift();
    updateUndoButton();
  }

  function updateUndoButton() {
    const btn = container.querySelector('#finder-undo-btn');
    if (!btn) return;
    const top = undoStack[undoStack.length - 1];
    btn.disabled = !top;
    btn.title = top ? `Undo ${top.label} (Ctrl+Z)` : 'Nothing to Undo';
  }

  async function performUndo() {
    const entry = undoStack.pop();
    updateUndoButton();
    if (!entry) return;
    let undoneCount = 0;
    if (entry.type === 'rename') {
      const res = await vfs.rename(entry.id, entry.oldName);
      if (res) undoneCount = 1;
    } else if (entry.type === 'move') {
      for (const item of entry.items || []) {
        if (item.id && item.oldParentId) {
          const moved = await vfs.move(item.id, item.oldParentId);
          if (moved) undoneCount += 1;
        }
      }
    } else if (entry.type === 'trash') {
      for (const item of entry.items || []) {
        const res = await vfs.restoreFromTrash(item.id);
        if (res) undoneCount += 1;
      }
    } else if (entry.type === 'restore') {
      for (const item of entry.items || []) {
        const res = await vfs.deleteNode(item.id, false);
        if (res) undoneCount += 1;
      }
    }
    sysState.showToast('Undo Applied', undoneCount > 0 ? `Reverted ${entry.label}.` : `Could not revert ${entry.label}.`);
    render();
  }

  function updateProgress(label, current, total, visible = true) {
    const strip = container.querySelector('#finder-progress-strip');
    if (!strip) return;
    if (!visible) {
      strip.style.display = 'none';
      return;
    }
    const pct = total > 0 ? Math.min(100, Math.round((current / total) * 100)) : 0;
    strip.style.display = 'flex';
    const lbl = strip.querySelector('#finder-progress-label');
    const bar = strip.querySelector('#finder-progress-fill');
    const pctEl = strip.querySelector('#finder-progress-pct');
    if (lbl) lbl.textContent = label || 'Processing…';
    if (bar) bar.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
  }

  function setHtmlDirty(val) {
    htmlDirty = Boolean(val);
    appCtx?.setDirty(htmlDirty, htmlDirty ? 'HTML Studio has unsaved file changes.' : '');
  }

  const sidebarNavHtml = SIDEBAR_GROUPS.map(
    (grp) => `
      <div class="macos-nav-group">${escapeHtml(grp.label)}</div>
      ${grp.items
        .map((fid) => {
          const meta = LOCATION_META[fid] || { label: 'Folder', icon: '📁' };
          return `
            <button type="button" class="macos-nav-item" data-dir="${fid}">
              <span class="macos-nav-icon" aria-hidden="true">${meta.icon}</span>
              <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(meta.label)}</span>
              <span class="macos-nav-count" data-dir-count="${fid}"></span>
            </button>`;
        })
        .join('')}
    `
  ).join('');

  container.innerHTML = `
    <div class="macos-settings-shell mobile-detail" id="finder-shell">
      <aside class="macos-settings-sidebar">
        <div class="macos-settings-search-wrap">
          <button type="button" class="macos-settings-profile-mini" id="finder-drive-card">
            <div class="finder-drive-avatar" aria-hidden="true">💾</div>
            <div style="min-width:0;flex:1;">
              <div style="font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Zenith Drive</div>
              <div id="finder-drive-sub" style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">IndexedDB Virtual Drive</div>
            </div>
          </button>
          <div style="position:relative;display:flex;align-items:center;">
            <input type="search" class="app-input" id="finder-search" placeholder="Search files & tags..." style="width:100%;padding-right:26px;" aria-label="Search files and folders" />
            <button type="button" id="finder-search-clear" class="hidden" title="Clear search" aria-label="Clear search" style="position:absolute;right:6px;border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;">✕</button>
          </div>
        </div>
        <nav class="macos-settings-nav" aria-label="File Locations and Smart Collections">
          ${sidebarNavHtml}
        </nav>
      </aside>
      <section class="macos-settings-main">
        <div class="macos-settings-header finder-settings-header">
          <div class="finder-header-left">
            <button type="button" class="btn btn-secondary macos-settings-back" id="finder-mobile-back">← Locations</button>
            <span id="finder-header-icon" style="font-size:18px;flex-shrink:0;" aria-hidden="true">📄</span>
            <div style="min-width:0;flex:1;">
              <div id="finder-header-title" style="font-weight:700;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Documents</div>
              <div id="finder-header-sub" style="font-size:11.5px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">Local Documents Folder</div>
            </div>
          </div>
          <div class="finder-header-actions">
            <div class="finder-seg-toggle" role="group" aria-label="View Mode">
              <button type="button" class="finder-seg-btn active" data-vmode="grid" title="Grid View">Grid</button>
              <button type="button" class="finder-seg-btn" data-vmode="column" title="Column View">Cols</button>
              <button type="button" class="finder-seg-btn" data-vmode="list" title="List View">List</button>
            </div>
            <div class="toolbar-popover-wrap">
              <button class="btn btn-primary" id="finder-new-btn">+ New ▾</button>
              <div class="toolbar-popover hidden" id="finder-new-pop">
                <button type="button" class="toolbar-popover-item" id="finder-new-folder"><span>📁 New Folder</span></button>
                <button type="button" class="toolbar-popover-item" id="finder-new-file"><span>📄 New Text File</span></button>
                <button type="button" class="toolbar-popover-item" id="finder-new-html"><span>🌐 New HTML Page</span></button>
              </div>
            </div>
            <div class="toolbar-popover-wrap">
              <button class="btn btn-secondary" id="finder-more-btn" title="More Explorer Options">⋮</button>
              <div class="toolbar-popover hidden" id="finder-more-pop"></div>
            </div>
          </div>
        </div>
        <div class="finder-tabs finder-tabs-bar" id="finder-tabs"></div>
        <div class="finder-toolbar">
          <button class="btn btn-secondary" id="finder-nav-back" title="Back" disabled>←</button>
          <button class="btn btn-secondary" id="finder-nav-fwd" title="Forward" disabled>→</button>
          <button class="btn btn-secondary" id="finder-nav-up" title="Enclosing Folder" disabled>↑</button>
          <div class="finder-breadcrumbs" id="finder-crumbs"></div>
        </div>
        <div class="finder-selection-strip" id="finder-selection-bar">
          <span id="finder-sel-label" style="color:var(--text-secondary); flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">Select an item or drop files here (Ctrl/Cmd+Click to multi-select)</span>
          <button class="btn btn-secondary" id="finder-undo-btn" title="Nothing to Undo" disabled>↩ Undo</button>
          <button class="btn btn-secondary finder-act" data-act="open" disabled>Open</button>
          <button class="btn btn-secondary finder-act" data-act="quicklook" disabled title="Quick Look (Space)">Quick Look</button>
          <button class="btn btn-secondary finder-act" data-act="open-with" disabled>Open With</button>
          <button class="btn btn-primary finder-act" data-act="zenith-share" disabled>Share with Beam Share</button>
          <button class="btn btn-primary finder-act" data-act="wallpaper" style="display:none;">Set Wallpaper</button>
          <button class="btn btn-secondary finder-act" data-act="html-edit" style="display:none;">HTML Dual</button>
          <button class="btn btn-primary finder-act" data-act="publish-app" style="display:none;">Publish App</button>
          <button class="btn btn-secondary finder-act" data-act="unzip" style="display:none;">Inspect .zip</button>
          <button class="btn btn-secondary finder-act" data-act="rename" disabled>Rename</button>
          <button class="btn btn-danger finder-act" data-act="delete" disabled>Delete</button>
          <div class="toolbar-popover-wrap">
            <button class="btn btn-secondary" id="finder-sel-more-btn" title="More Item Actions">⋯</button>
            <div class="toolbar-popover hidden" id="finder-sel-pop"></div>
          </div>
        </div>
        <div id="finder-progress-strip" style="display:none;align-items:center;gap:10px;padding:6px 14px;background:var(--surface-elevated);border-bottom:1px solid var(--divider);font-size:11.5px;">
          <span id="finder-progress-label" style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--text-secondary);">Processing…</span>
          <div style="width:140px;height:6px;border-radius:999px;background:var(--surface-input);overflow:hidden;">
            <div id="finder-progress-fill" style="height:100%;width:0%;background:var(--accent);transition:width .16s ease;"></div>
          </div>
          <span id="finder-progress-pct" style="font-variant-numeric:tabular-nums;color:var(--text-muted);min-width:34px;text-align:right;">0%</span>
        </div>
        <div id="finder-body-split" class="finder-body-split">
          <div class="app-scroll" id="finder-items-wrap" style="flex:1;padding:12px;"></div>
          <aside id="finder-preview-pane" class="finder-preview-pane"></aside>
        </div>
        <div id="finder-html-ws" style="flex:1; min-height:0; display:none; flex-direction:column; overflow:hidden;"></div>
        <div class="finder-statusbar">
          <span id="finder-count">0 items</span>
          <span id="finder-clipboard-status">IndexedDB Virtual Drive · OS Picker: Standard Input</span>
        </div>
      </section>
    </div>
    <input type="file" id="finder-file-input" multiple class="hidden" />
  `;

  const shellEl = container.querySelector('#finder-shell');
  const driveSubEl = container.querySelector('#finder-drive-sub');
  const headerIconEl = container.querySelector('#finder-header-icon');
  const headerTitleEl = container.querySelector('#finder-header-title');
  const headerSubEl = container.querySelector('#finder-header-sub');
  const searchClearBtn = container.querySelector('#finder-search-clear');
  const tabsEl = container.querySelector('#finder-tabs');
  const crumbsEl = container.querySelector('#finder-crumbs');
  const navBackBtn = container.querySelector('#finder-nav-back');
  const navFwdBtn = container.querySelector('#finder-nav-fwd');
  const navUpBtn = container.querySelector('#finder-nav-up');
  const splitEl = container.querySelector('#finder-body-split');
  const htmlWsEl = container.querySelector('#finder-html-ws');
  const itemsWrap = container.querySelector('#finder-items-wrap');
  const previewPane = container.querySelector('#finder-preview-pane');
  const searchInput = container.querySelector('#finder-search');
  const countEl = container.querySelector('#finder-count');
  const selLabel = container.querySelector('#finder-sel-label');
  const clipStatus = container.querySelector('#finder-clipboard-status');
  const fileInput = container.querySelector('#finder-file-input');
  const htmlEditBtn = container.querySelector('[data-act="html-edit"]');
  const publishAppBtn = container.querySelector('[data-act="publish-app"]');
  const wallBtn = container.querySelector('[data-act="wallpaper"]');
  const unzipBtn = container.querySelector('[data-act="unzip"]');
  const newPop = container.querySelector('#finder-new-pop');
  const morePop = container.querySelector('#finder-more-pop');
  const selPop = container.querySelector('#finder-sel-pop');

  function closePopovers() {
    openPopover = null;
    newPop.classList.add('hidden');
    morePop.classList.add('hidden');
    selPop.classList.add('hidden');
  }

  function getActiveTab() {
    return tabs.find((t) => t.id === activeTabId) || tabs[0];
  }

  function currentFolderId() {
    return getActiveTab().folderId;
  }

  function setFolder(rawFid, { recordHistory = true } = {}) {
    const fid = normalizeFolderId(rawFid);
    const tab = getActiveTab();
    if (recordHistory && tab.folderId && tab.folderId !== fid) {
      tab.backStack.push(tab.folderId);
      if (tab.backStack.length > 30) tab.backStack.shift();
      tab.fwdStack = [];
    }
    tab.folderId = fid;
    mobileDetail = true;
    clearSelection();
    activeTagFilter = '';
    closePopovers();
    render();
  }

  async function renderTabs() {
    const all = await vfs.listAll();
    const map = new Map(all.map((n) => [n.id, n]));
    const labelFor = (fid) => {
      if (fid === SMART_FOLDERS.FAVORITES) return '★ Favorites';
      if (fid === SMART_FOLDERS.RECENT) return 'Recent Files';
      if (fid === SMART_FOLDERS.FREQUENT) return 'Frequent';
      if (fid === SMART_FOLDERS.IMAGES) return 'Images';
      if (fid === SMART_FOLDERS.CODE) return 'Code & HTML';
      if (fid === SMART_FOLDERS.DOCS) return 'Documents';
      return map.get(fid)?.name || 'Zenith Drive';
    };

    tabsEl.innerHTML =
      tabs
        .map(
          (t) => `
        <button class="finder-tab ${t.id === activeTabId ? 'active' : ''}" data-ftab="${t.id}">
          <span>${escapeHtml(labelFor(t.folderId))}</span>
          ${tabs.length > 1 ? `<span data-ftab-close="${t.id}" style="opacity:.65;">×</span>` : ''}
        </button>`
        )
        .join('') + `<button class="finder-tab" id="finder-new-tab" title="New Files Tab">+</button>`;

    tabsEl.querySelectorAll('[data-ftab]').forEach((b) =>
      b.addEventListener('click', (e) => {
        if (e.target.dataset.ftabClose) {
          const cid = e.target.dataset.ftabClose;
          tabs = tabs.filter((t) => t.id !== cid);
          if (activeTabId === cid) activeTabId = tabs[0].id;
          selectedId = null;
          render();
          return;
        }
        activeTabId = b.dataset.ftab;
        selectedId = null;
        render();
      })
    );
    tabsEl.querySelector('#finder-new-tab').addEventListener('click', () => {
      const nid = `ftab_${Date.now().toString(36)}`;
      tabs.push({
        id: nid,
        folderId: currentFolderId().startsWith('__smart') ? ROOT_IDS.DOCUMENTS : currentFolderId(),
        backStack: [],
        fwdStack: [],
      });
      activeTabId = nid;
      render();
    });
  }

  async function getItemsForView(fid) {
    const all = await vfs.listAll();
    const nonTrashFiles = all.filter((n) => n.parentId !== ROOT_IDS.TRASH && n.type === 'file');
    let list = [];
    if (fid === SMART_FOLDERS.FAVORITES) list = all.filter((n) => n.favorite && n.parentId !== ROOT_IDS.TRASH);
    else if (fid === SMART_FOLDERS.RECENT) list = [...nonTrashFiles].sort((a, b) => (b.lastOpenedAt || b.updatedAt) - (a.lastOpenedAt || a.updatedAt)).slice(0, 30);
    else if (fid === SMART_FOLDERS.FREQUENT) list = nonTrashFiles.filter((n) => (n.openCount || 0) > 0).sort((a, b) => (b.openCount || 0) - (a.openCount || 0));
    else if (fid === SMART_FOLDERS.IMAGES) list = nonTrashFiles.filter((n) => n.mime?.startsWith('image/') || /\.(png|jpe?g|gif|webp|svg)$/i.test(n.name));
    else if (fid === SMART_FOLDERS.CODE) list = nonTrashFiles.filter((n) => /\.(html?|css|js|ts|json|py|kt|java|c|cpp|md)$/i.test(n.name));
    else if (fid === SMART_FOLDERS.DOCS) list = nonTrashFiles.filter((n) => /\.(txt|md|pdf|csv|doc)$/i.test(n.name) || n.mime === 'text/plain');
    else list = await vfs.listChildren(fid);

    if (filterType === 'folders') list = list.filter((n) => n.type === 'folder');
    else if (filterType === 'images') list = list.filter((n) => n.mime?.startsWith('image/'));
    else if (filterType === 'code') list = list.filter((n) => /\.(html?|css|js|ts|json|md)$/i.test(n.name));
    else if (filterType === 'docs') list = list.filter((n) => /\.(txt|md|pdf|csv)$/i.test(n.name));

    if (activeTagFilter) {
      list = list.filter((n) => Array.isArray(n.tags) && n.tags.includes(activeTagFilter));
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      list = list.filter((c) => c.name.toLowerCase().includes(q) || (c.tags || []).some((t) => t.toLowerCase().includes(q)));
    }

    list.sort((a, b) => {
      if (a.type !== b.type && sortBy !== 'type') return a.type === 'folder' ? -1 : 1;
      if (sortBy === 'date') return (b.updatedAt || 0) - (a.updatedAt || 0);
      if (sortBy === 'size') return (b.size || 0) - (a.size || 0);
      if (sortBy === 'type') return (a.mime || a.type).localeCompare(b.mime || b.type) || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
    return list;
  }

  function renderMorePopover() {
    morePop.innerHTML = `
      <div class="toolbar-popover-label">Import & Archives</div>
      <button type="button" class="toolbar-popover-item" id="mp-import"><span>📥 Import Files from Device…</span></button>
      <button type="button" class="toolbar-popover-item" id="mp-ospicker"><span>📂 OS Native File Picker…</span></button>
      <button type="button" class="toolbar-popover-item" id="mp-zip-folder"><span>🗜 Compress Current Folder to .zip</span></button>
      <div class="toolbar-popover-sep"></div>
      <div class="toolbar-popover-label">Layout & Preview</div>
      <button type="button" class="toolbar-popover-item" id="mp-toggle-preview"><span>Inspector Pane</span><span>${previewOpen ? '✓' : ''}</span></button>
      <div class="toolbar-popover-sep"></div>
      <div class="toolbar-popover-label">Sort By</div>
      ${['name', 'date', 'size', 'type']
        .map((s) => `<button type="button" class="toolbar-popover-item mp-sort" data-sort="${s}"><span>Sort: ${s[0].toUpperCase() + s.slice(1)}</span><span>${sortBy === s ? '✓' : ''}</span></button>`)
        .join('')}
      <div class="toolbar-popover-sep"></div>
      <div class="toolbar-popover-label">Filter</div>
      ${[
        ['all', 'All Items'],
        ['folders', 'Folders Only'],
        ['images', 'Images'],
        ['code', 'Code & HTML'],
        ['docs', 'Text & Docs'],
      ]
        .map(([k, lbl]) => `<button type="button" class="toolbar-popover-item mp-filter" data-filter="${k}"><span>${lbl}</span><span>${filterType === k ? '✓' : ''}</span></button>`)
        .join('')}
    `;
    morePop.querySelector('#mp-import').addEventListener('click', () => {
      closePopovers();
      fileInput.click();
    });
    morePop.querySelector('#mp-ospicker').addEventListener('click', async () => {
      closePopovers();
      try {
        const target = currentFolderId().startsWith('__smart') ? ROOT_IDS.DOWNLOADS : currentFolderId();
        const res = await vfs.importViaFileSystemPicker(target);
        if (!res.supported) {
          sysState.showToast('OS Picker Unavailable', 'Browser File System Access API is not supported here; use standard Import.');
          fileInput.click();
        } else {
          sysState.showToast('Imported via OS Picker', `Imported ${res.imported.length} file(s).`);
          render();
        }
      } catch {}
    });
    morePop.querySelector('#mp-zip-folder').addEventListener('click', async () => {
      closePopovers();
      await compressFolderToZip(currentFolderId());
    });
    morePop.querySelector('#mp-toggle-preview').addEventListener('click', () => {
      previewOpen = !previewOpen;
      closePopovers();
      render();
    });
    morePop.querySelectorAll('.mp-sort').forEach((b) =>
      b.addEventListener('click', () => {
        sortBy = b.dataset.sort;
        closePopovers();
        render();
      })
    );
    morePop.querySelectorAll('.mp-filter').forEach((b) =>
      b.addEventListener('click', () => {
        filterType = b.dataset.filter;
        closePopovers();
        render();
      })
    );
  }

  function renderSelPopover(selNode) {
    const canPaste = Boolean(clipboard && currentFolderId() !== ROOT_IDS.TRASH && !currentFolderId().startsWith('__smart'));
    selPop.innerHTML = `
      <button type="button" class="toolbar-popover-item sp-act" data-act="fav" ${selNode ? '' : 'disabled'}><span>${selNode?.favorite ? '☆ Unfavorite' : '★ Favorite'}</span></button>
      <button type="button" class="toolbar-popover-item sp-act" data-act="tag" ${selNode ? '' : 'disabled'}><span>🏷 Edit Tags…</span></button>
      <button type="button" class="toolbar-popover-item sp-act" data-act="dup" ${selNode ? '' : 'disabled'}><span>📄 Duplicate</span></button>
      <div class="toolbar-popover-sep"></div>
      <button type="button" class="toolbar-popover-item sp-act" data-act="copy" ${selNode ? '' : 'disabled'}><span>Copy</span></button>
      <button type="button" class="toolbar-popover-item sp-act" data-act="cut" ${selNode ? '' : 'disabled'}><span>Cut / Move</span></button>
      <button type="button" class="toolbar-popover-item" id="sp-paste" ${canPaste ? '' : 'disabled'}><span>Paste Here</span></button>
      <div class="toolbar-popover-sep"></div>
      <button type="button" class="toolbar-popover-item sp-act" data-act="compress" ${selNode ? '' : 'disabled'}><span>🗜 Compress to .zip</span></button>
      <button type="button" class="toolbar-popover-item sp-act" data-act="download" ${selNode?.type === 'file' ? '' : 'disabled'}><span>⬇ Download</span></button>
      <button type="button" class="toolbar-popover-item sp-act" data-act="info" ${selNode ? '' : 'disabled'}><span>ℹ Properties</span></button>
      <button type="button" class="toolbar-popover-item sp-act" data-act="zenith-share" ${selNode || selectedIds.size > 0 ? '' : 'disabled'}><span>📡 Share with Beam Share…</span></button>
      <button type="button" class="toolbar-popover-item sp-act" data-act="share" ${selNode ? '' : 'disabled'}><span>⇄ Share / Handoff…</span></button>
    `;
    selPop.querySelector('#sp-paste')?.addEventListener('click', async () => {
      closePopovers();
      await performPaste();
    });
    selPop.querySelectorAll('.sp-act').forEach((btn) =>
      btn.addEventListener('click', async () => {
        closePopovers();
        if (selNode) await handleItemAction(btn.dataset.act, selNode);
      })
    );
  }

  async function compressFolderToZip(fid) {
    const cleanFid = fid.startsWith('__smart') ? ROOT_IDS.DOCUMENTS : fid;
    const folder = await vfs.getNode(cleanFid);
    const entries = [];
    updateProgress(`Scanning "${folder?.name || 'Folder'}" for ZIP…`, 1, 4, true);
    async function walk(dirId, prefix = '') {
      const ch = await vfs.listChildren(dirId);
      for (const item of ch) {
        if (item.type === 'folder') await walk(item.id, `${prefix}${item.name}/`);
        else entries.push({ name: `${prefix}${item.name}`, data: nodeToUint8(item) });
      }
    }
    await walk(cleanFid);
    if (!entries.length) {
      updateProgress('', 0, 1, false);
      sysState.showToast('Files', 'Folder has no files to compress.');
      return;
    }
    updateProgress(`Compressing ${entries.length} file(s) to .zip…`, 2, 4, true);
    const zipBytes = await createZip(entries, { compress: true });
    updateProgress('Saving archive to Downloads…', 3, 4, true);
    const baseName = (folder?.name || 'Archive').replace(/[^a-z0-9._-]+/gi, '_');
    const created = await vfs.createFile(
      ROOT_IDS.DOWNLOADS,
      `${baseName}.zip`,
      uint8ToDataUrl(zipBytes, 'application/zip'),
      'application/zip'
    );
    updateProgress(`Created ${created.name}`, 4, 4, true);
    setTimeout(() => updateProgress('', 0, 1, false), 1400);
    sysState.pushNotification('Archive Created', `Saved "${created.name}" (${entries.length} files) to Downloads.`, {
      appId: 'archive',
      context: { nodeId: created.id },
    });
    render();
  }

  async function compressNodeToZip(node) {
    if (!node) return;
    if (node.type === 'folder') {
      await compressFolderToZip(node.id);
      return;
    }
    const zipBytes = await createZip([{ name: node.name, data: nodeToUint8(node) }], { compress: true });
    const outName = `${node.name.replace(/\.[^.]+$/, '') || node.name}.zip`;
    const created = await vfs.createFile(
      node.parentId || ROOT_IDS.DOWNLOADS,
      outName,
      uint8ToDataUrl(zipBytes, 'application/zip'),
      'application/zip'
    );
    selectedId = created.id;
    sysState.showToast('Compressed to ZIP', `Created "${created.name}".`);
    render();
  }

  async function performPaste() {
    if (!clipboard) return;
    const target = currentFolderId();
    if (target === ROOT_IDS.TRASH || target.startsWith('__smart')) return;
    const ids = Array.isArray(clipboard.nodeIds) && clipboard.nodeIds.length
      ? clipboard.nodeIds
      : clipboard.nodeId
      ? [clipboard.nodeId]
      : [];
    const moveRollback = [];
    for (const id of ids) {
      if (clipboard.mode === 'copy') await vfs.copy(id, target);
      else {
        const before = await vfs.getNode(id);
        const moved = await vfs.move(id, target);
        if (moved && before) moveRollback.push({ id: moved.id, oldParentId: before.parentId });
      }
    }
    if (moveRollback.length) {
      pushUndoEntry({ type: 'move', label: `Move (${moveRollback.length})`, items: moveRollback });
    }
    if (clipboard.mode === 'cut') clipboard = null;
    render();
  }

  async function renderMillerColumns(fid, children) {
    if (fid.startsWith('__smart')) {
      // Smart views have single column + quick inspect pane
      const selNode = children.find((c) => c.id === selectedId) || null;
      itemsWrap.innerHTML = `<div class="finder-columns">
        <div class="finder-col-pane">
          ${children
            .map(
              (item) => `<button type="button" class="finder-col-item ${item.id === selectedId ? 'active' : ''}" data-id="${item.id}" draggable="true">
                <span style="width:18px;height:18px;display:flex;flex-shrink:0;">${getItemVisual(item)}</span>
                <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(item.name)}</span>
              </button>`
            )
            .join('')}
        </div>
        ${
          selNode
            ? `<div class="finder-col-meta">
                <div style="width:52px;height:52px;">${getItemVisual(selNode)}</div>
                <div style="font-weight:700;font-size:14px;word-break:break-word;">${escapeHtml(selNode.name)}</div>
                <div style="font-size:12px;color:var(--text-secondary);">${selNode.type === 'folder' ? 'Folder' : formatBytes(selNode.size || 0)} · ${escapeHtml(selNode.mime || selNode.type)}</div>
                <button type="button" class="btn btn-sm btn-primary" id="col-open-btn" style="align-self:flex-start;">Open Item</button>
              </div>`
            : '<div class="finder-col-meta" style="color:var(--text-muted);font-size:12px;">Select an item to preview details</div>'
        }
      </div>`;
      itemsWrap.querySelector('#col-open-btn')?.addEventListener('click', () => selNode && openNode(selNode.id));
      return;
    }

    const chain = await vfs.getPath(fid);
    const panes = [];
    for (let i = 0; i < chain.length; i++) {
      const folderNode = chain[i];
      const nextNode = chain[i + 1] || null;
      const list = i === chain.length - 1 ? children : await vfs.listChildren(folderNode.id);
      panes.push({ folderNode, activeChildId: nextNode ? nextNode.id : selectedId, list });
    }

    const selNode = children.find((c) => c.id === selectedId) || null;
    if (selNode && selNode.type === 'folder') {
      const subChildren = await vfs.listChildren(selNode.id);
      panes.push({ folderNode: selNode, activeChildId: null, list: subChildren });
    }

    itemsWrap.innerHTML = `<div class="finder-columns">
      ${panes
        .map(
          (pane) => `<div class="finder-col-pane">
            ${
              pane.list.length === 0
                ? '<div style="padding:12px;font-size:11.5px;color:var(--text-muted);">Empty folder</div>'
                : pane.list
                    .map(
                      (item) => `<button type="button" class="finder-col-item ${item.id === pane.activeChildId ? 'active' : ''}" data-id="${item.id}" data-pane-fid="${pane.folderNode.id}" draggable="true">
                        <span style="width:18px;height:18px;display:flex;flex-shrink:0;">${getItemVisual(item)}</span>
                        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${item.favorite ? '★ ' : ''}${escapeHtml(item.name)}</span>
                        ${item.type === 'folder' ? '<span style="opacity:.5;">›</span>' : ''}
                      </button>`
                    )
                    .join('')
            }
          </div>`
        )
        .join('')}
      ${
        selNode && selNode.type === 'file'
          ? `<div class="finder-col-meta">
              <div style="width:52px;height:52px;">${getItemVisual(selNode)}</div>
              <div style="font-weight:700;font-size:14px;word-break:break-word;">${escapeHtml(selNode.name)}</div>
              <div style="font-size:12px;color:var(--text-secondary);">${formatBytes(selNode.size || 0)} · ${escapeHtml(selNode.mime || 'File')}</div>
              <div style="font-size:11.5px;color:var(--text-muted);">Modified ${new Date(selNode.updatedAt).toLocaleString()}</div>
              <button type="button" class="btn btn-sm btn-primary" id="col-open-btn" style="align-self:flex-start;">Open File</button>
            </div>`
          : ''
      }
    </div>`;

    itemsWrap.querySelector('#col-open-btn')?.addEventListener('click', () => selNode && openNode(selNode.id));
    // Scroll columns container smoothly to the rightmost column
    const colsEl = itemsWrap.querySelector('.finder-columns');
    if (colsEl) colsEl.scrollLeft = colsEl.scrollWidth;
  }

  async function render() {
    shellEl?.classList.toggle('mobile-detail', mobileDetail);
    searchClearBtn?.classList.toggle('hidden', !searchQuery);

    const allNodes = await vfs.listAll();
    const totalFiles = allNodes.filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH).length;
    if (driveSubEl) {
      driveSubEl.textContent = `${totalFiles} file${totalFiles === 1 ? '' : 's'} · IndexedDB (${hasOsFilePicker ? 'OS Picker Ready' : 'Standard Import'})`;
    }
    updateUndoButton();

    await renderTabs();
    const activeTab = getActiveTab();
    navBackBtn.disabled = !activeTab.backStack?.length;
    navFwdBtn.disabled = !activeTab.fwdStack?.length;

    container.querySelectorAll('.finder-seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.vmode === viewMode);
    });

    if (htmlWorkspaceNodeId) {
      splitEl.style.display = 'none';
      htmlWsEl.style.display = 'flex';
      await renderHtmlWorkspace();
      return;
    }
    splitEl.style.display = 'flex';
    htmlWsEl.style.display = 'none';
    htmlWsEl.innerHTML = '';

    previewPane.style.display = previewOpen ? 'flex' : 'none';

    const fid = currentFolderId();
    container.querySelectorAll('.macos-nav-item[data-dir]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.dir === fid);
      if (!btn.dataset.dir.startsWith('__smart')) {
        btn.ondragover = (e) => {
          e.preventDefault();
          btn.classList.add('drag-over');
        };
        btn.ondragleave = () => btn.classList.remove('drag-over');
        btn.ondrop = async (e) => {
          e.preventDefault();
          btn.classList.remove('drag-over');
          const nodeId = e.dataTransfer?.getData('text/zenith-node');
          if (nodeId) {
            const before = await vfs.getNode(nodeId);
            const moved = await vfs.move(nodeId, btn.dataset.dir);
            if (moved && before) {
              pushUndoEntry({ type: 'move', label: `Move "${before.name}"`, items: [{ id: moved.id, oldParentId: before.parentId }] });
            }
            render();
          }
        };
      }
    });

    const locMeta = LOCATION_META[fid];
    let parentChain = [];
    if (fid.startsWith('__smart')) {
      navUpBtn.disabled = true;
      winObj.setTitle(`Files — ${locMeta?.label || 'Smart View'}`);
      if (headerIconEl) headerIconEl.textContent = locMeta?.icon || '⭐';
      if (headerTitleEl) headerTitleEl.textContent = locMeta?.label || 'Smart Collection';
      if (headerSubEl) headerSubEl.textContent = `${locMeta?.sub || 'Smart Collection'}${activeTagFilter ? ` · #${activeTagFilter}` : ''}`;
      crumbsEl.innerHTML = `<span class="crumb-btn">${escapeHtml(locMeta?.label || 'Smart Collection')}${activeTagFilter ? ` · #${escapeHtml(activeTagFilter)}` : ''}</span>`;
    } else {
      parentChain = await vfs.getPath(fid);
      navUpBtn.disabled = parentChain.length <= 1;
      const curName = fid === ROOT_IDS.ROOT ? 'Zenith Drive' : parentChain[parentChain.length - 1]?.name || locMeta?.label || 'Zenith Drive';
      winObj.setTitle(`Files — ${curName}`);
      if (headerIconEl) headerIconEl.textContent = locMeta?.icon || '📁';
      if (headerTitleEl) headerTitleEl.textContent = searchQuery.trim() ? `Results in ${curName}` : curName;
      if (headerSubEl) headerSubEl.textContent = searchQuery.trim() ? `Filtering for “${searchQuery.trim()}”` : locMeta?.sub || 'Folder on Zenith Drive';
      crumbsEl.innerHTML = parentChain
        .map((n, idx) => `${idx > 0 ? '<span style="opacity:.45">/</span>' : ''}<button class="crumb-btn" data-id="${n.id}">${escapeHtml(n.id === ROOT_IDS.ROOT ? 'Zenith Drive' : n.name)}</button>`)
        .join('');
      crumbsEl.querySelectorAll('.crumb-btn').forEach((b) =>
        b.addEventListener('click', () => setFolder(b.dataset.id))
      );
    }

    const children = await getItemsForView(fid);
    countEl.textContent = `${children.length} item${children.length === 1 ? '' : 's'}`;
    if (!searchQuery.trim() && headerSubEl && !fid.startsWith('__smart')) {
      headerSubEl.textContent = `${locMeta?.sub || 'Folder on Zenith Drive'} · ${children.length} item${children.length === 1 ? '' : 's'}`;
    }
    const clipCount = clipboard ? (clipboard.nodeIds?.length || 1) : 0;
    clipStatus.textContent = clipboard
      ? `Clipboard: ${clipboard.mode === 'copy' ? 'Copy' : 'Move'} ${clipCount} item(s) ready`
      : `Source: IndexedDB Virtual Drive · OS Picker: ${hasOsFilePicker ? 'File System Access API' : 'File Input / Drag & Drop'}`;

    if (children.length === 0 && viewMode !== 'column') {
      itemsWrap.innerHTML = `
        <div style="padding:36px; text-align:center; color:var(--text-secondary);">
          <div style="font-size:15px; font-weight:600;">No items in this view</div>
          <div style="font-size:12.5px; margin-top:4px;">Use + New ▾ or drag files from your device to import.</div>
        </div>
      `;
      updateSelectionBar(null);
      renderPreviewPane(null);
      return;
    }

    const trashControls =
      fid === ROOT_IDS.TRASH
        ? `<div style="margin-bottom:10px; display:flex; gap:8px; justify-content:flex-end;">
             <button class="btn btn-secondary" id="finder-restore-btn" ${selectedId ? '' : 'disabled'}>Restore Selected</button>
             <button class="btn btn-danger" id="finder-empty-trash">Empty Trash</button>
           </div>`
        : '';

    if (viewMode === 'column') {
      await renderMillerColumns(fid, children);
    } else if (viewMode === 'grid') {
      itemsWrap.innerHTML =
        trashControls +
        `<div class="finder-grid">${children
          .map((item) => {
            const isSel = item.id === selectedId || selectedIds.has(item.id);
            return `
              <button class="finder-item ${isSel ? 'selected' : ''}" data-id="${item.id}" draggable="true">
                <div class="finder-item-icon">${getItemVisual(item)}</div>
                <div class="finder-item-name">${item.favorite ? '★ ' : ''}${escapeHtml(item.name)}</div>
                ${(item.tags || []).length ? `<span class="finder-tag-pill">#${escapeHtml(item.tags[0])}</span>` : ''}
              </button>`;
          })
          .join('')}</div>`;
    } else {
      itemsWrap.innerHTML =
        trashControls +
        `<div class="finder-list">${children
          .map((item) => {
            const isSel = item.id === selectedId || selectedIds.has(item.id);
            return `
              <div class="finder-list-row ${isSel ? 'selected' : ''}" data-id="${item.id}" draggable="true">
                <span style="width:22px;height:22px;display:flex;">${getItemVisual(item)}</span>
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${item.favorite ? '★ ' : ''}${escapeHtml(item.name)}</span>
                <span style="color:var(--text-secondary);">${item.type === 'folder' ? 'Folder' : formatBytes(item.size || 0)}</span>
                <span style="color:var(--text-muted);">${new Date(item.updatedAt).toLocaleDateString()}</span>
              </div>`;
          })
          .join('')}</div>`;
    }

    itemsWrap.querySelectorAll('[data-id]').forEach((el) => {
      const id = el.dataset.id;
      const item = children.find((c) => c.id === id);
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (viewMode === 'column' && el.dataset.paneFid && el.dataset.paneFid !== fid) {
          // Clicking an item in an ancestor Miller column jumps to that folder + selects item
          const paneNodeId = id;
          vfs.getNode(paneNodeId).then((clickedNode) => {
            if (clickedNode?.type === 'folder') {
              setFolder(clickedNode.id);
            } else {
              getActiveTab().folderId = el.dataset.paneFid;
              setSingleSelection(id);
              render();
            }
          });
          return;
        }
        if (e.ctrlKey || e.metaKey || e.shiftKey) {
          if (selectedIds.has(id)) {
            selectedIds.delete(id);
            if (selectedId === id) selectedId = Array.from(selectedIds)[0] || null;
          } else {
            selectedIds.add(id);
            selectedId = id;
          }
        } else {
          setSingleSelection(id);
        }
        render();
      });
      el.addEventListener('dblclick', (e) => {
        e.stopPropagation();
        openNode(id);
      });
      el.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/zenith-node', id);
      });
      el.addEventListener('contextmenu', async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!selectedIds.has(id)) setSingleSelection(id);
        const targetNode = item || (await vfs.getNode(id));
        if (!targetNode) return;
        showFinderContextMenu(e.clientX, e.clientY, targetNode);
      });
      if (item?.type === 'folder') {
        el.addEventListener('dragover', (e) => {
          e.preventDefault();
          el.classList.add('drag-over');
        });
        el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
        el.addEventListener('drop', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          el.classList.remove('drag-over');
          const draggedId = e.dataTransfer?.getData('text/zenith-node');
          if (draggedId && draggedId !== id) {
            const before = await vfs.getNode(draggedId);
            const moved = await vfs.move(draggedId, id);
            if (moved && before) {
              pushUndoEntry({ type: 'move', label: `Move "${before.name}"`, items: [{ id: moved.id, oldParentId: before.parentId }] });
            }
            render();
          } else if (e.dataTransfer?.files?.length) {
            await importFilesWithProgress(e.dataTransfer.files, id);
            render();
          }
        });
      }
    });

    itemsWrap.querySelector('#finder-restore-btn')?.addEventListener('click', async () => {
      if (selectedId) {
        const before = await vfs.getNode(selectedId);
        const restored = await vfs.restoreFromTrash(selectedId);
        if (restored && before) {
          pushUndoEntry({ type: 'restore', label: `Restore "${before.name}"`, items: [{ id: restored.id }] });
        }
        selectedId = null;
        render();
      }
    });
    itemsWrap.querySelector('#finder-empty-trash')?.addEventListener('click', async () => {
      const ok = await dialogService.confirm({
        title: 'Empty Trash?',
        message: 'Permanently delete all items currently in Trash? This action cannot be undone.',
        confirmLabel: 'Empty Trash',
        danger: true,
      });
      if (!ok) return;
      await vfs.emptyTrash();
      selectedId = null;
      sysState.pushNotification('Files', 'Trash emptied.', { appId: 'finder' });
      render();
    });

    const selNode = children.find((c) => c.id === selectedId) || null;
    updateSelectionBar(selNode);
    renderPreviewPane(selNode);
  }

  function showFinderContextMenu(x, y, node) {
    const isTrash = currentFolderId() === ROOT_IDS.TRASH;
    const multiCount = selectedIds.size;
    const menuItems = node
      ? [
          { label: node.type === 'folder' ? 'Open Folder' : 'Open', fn: () => openNode(node.id) },
          { label: '👁 Quick Look (Space)', fn: () => handleItemAction('quicklook', node) },
          ...(node.type === 'file' ? [{ label: 'Open With…', fn: () => openHandoffSheet({ sourceApp: 'finder', nodeId: node.id, title: node.name }) }] : []),
          { label: multiCount > 1 ? `📡 Share ${multiCount} Selected with Beam Share…` : '📡 Share with Beam Share…', fn: () => handleItemAction('zenith-share', node) },
          ...(isPublishableNode(node) ? [{ label: '🚀 Publish to App Store…', fn: () => handleItemAction('publish-app', node) }] : []),
          ...(isZipNode(node) ? [{ label: 'Inspect Archive (.zip)', fn: () => bus.emit('app:launch', { appId: 'archive', context: { nodeId: node.id } }) }] : []),
          { separator: true },
          { label: node.favorite ? 'Remove Favorite' : '★ Add to Favorites', fn: () => handleItemAction('fav', node) },
          { label: 'Rename…', fn: () => handleItemAction('rename', node) },
          { label: multiCount > 1 ? `Duplicate (${multiCount})` : 'Duplicate', fn: () => handleItemAction('dup', node) },
          { label: multiCount > 1 ? `Copy (${multiCount})` : 'Copy', fn: () => handleItemAction('copy', node) },
          { label: multiCount > 1 ? `Cut / Move (${multiCount})` : 'Cut / Move', fn: () => handleItemAction('cut', node) },
          ...(clipboard ? [{ label: 'Paste Here', fn: () => performPaste() }] : []),
          { separator: true },
          { label: 'Compress to .zip', fn: () => compressNodeToZip(node) },
          ...(node.type === 'file' ? [{ label: multiCount > 1 ? `Download Selected (${multiCount})` : 'Download Copy', fn: () => handleItemAction('download', node) }] : []),
          { label: isTrash ? 'Delete Permanently' : 'Move to Trash', fn: () => handleItemAction('delete', node) },
        ]
      : [
          { label: 'New Folder…', fn: () => container.querySelector('#finder-new-folder').click() },
          { label: 'New Text File…', fn: () => container.querySelector('#finder-new-file').click() },
          { label: 'Import Files…', fn: () => fileInput.click() },
          ...(clipboard ? [{ separator: true }, { label: 'Paste Item Here', fn: () => performPaste() }] : []),
        ];
    bus.emit('contextmenu:show', { x, y, items: menuItems });
  }

  itemsWrap.addEventListener('contextmenu', (e) => {
    if (e.target.closest('[data-id]')) return;
    e.preventDefault();
    showFinderContextMenu(e.clientX, e.clientY, null);
  });

  async function importFilesWithProgress(fileList, targetParent) {
    const count = fileList?.length || 0;
    if (!count) return [];
    const added = await vfs.importBrowserFiles(fileList, targetParent, {
      onProgress: ({ current, total, name, done }) => {
        if (done) {
          updateProgress(`Imported ${current} file(s)`, total, total, true);
          setTimeout(() => updateProgress('', 0, 1, false), 1400);
        } else {
          updateProgress(`Importing ${current + 1}/${total}: ${name}`, current, total, true);
        }
      },
    });
    if (added.failed?.length) {
      sysState.showToast('Import Partially Failed', `${added.length} imported, ${added.failed.length} failed (${added.failed.map((f) => f.name).join(', ')}).`);
    } else {
      sysState.showToast('Imported Files', `Imported ${added.length} file(s) to IndexedDB Drive.`);
    }
    return added;
  }

  // Drop OS files directly into current folder
  itemsWrap.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  itemsWrap.addEventListener('drop', async (e) => {
    if (e.dataTransfer?.files?.length) {
      e.preventDefault();
      const target = currentFolderId().startsWith('__smart') ? ROOT_IDS.DOWNLOADS : currentFolderId();
      await importFilesWithProgress(e.dataTransfer.files, target);
      render();
    }
  });

  function renderPreviewPane(node) {
    if (!previewOpen) return;
    previewPane.classList.toggle('empty-hidden', !node);
    if (!node) {
      previewPane.innerHTML = `
        <div class="finder-inspector-scroll">
          <div class="finder-inspector-card" style="text-align:center;color:var(--text-muted);font-size:12.5px;margin:auto 0;padding:18px 14px;">
            Select a file or folder to inspect properties, tags, Open With options, and live previews.
          </div>
        </div>`;
      return;
    }

    let previewBody = '';
    if (node.type === 'folder') {
      previewBody = `<div style="padding:14px; text-align:center;"><div style="width:64px;height:64px;margin:auto;">${UI_ICONS.folder}</div></div>`;
    } else if (isZipNode(node)) {
      previewBody = `
        <div style="padding:10px; text-align:center; display:flex; flex-direction:column; align-items:center; gap:8px;">
          <div style="width:52px;height:52px;">${UI_ICONS.fileZip}</div>
          <button class="btn btn-sm btn-primary" id="pane-open-zip">Inspect & Extract in Archive Utility</button>
        </div>`;
    } else if (node.mime?.startsWith('image/')) {
      previewBody = `<div style="padding:6px; text-align:center;"><img src="${escapeHtml(node.content)}" alt="" style="max-width:100%; max-height:160px; border-radius:8px; object-fit:contain;" /></div>`;
    } else if (isPdfNode(node)) {
      previewBody = `<div style="height:190px;"><iframe src="${escapeHtml(node.content)}" style="width:100%; height:100%; border:none; border-radius:8px; background:#fff;" title="PDF Preview"></iframe></div>`;
    } else if (isHtmlNode(node)) {
      previewBody = `
        <div style="display:flex; flex-direction:column; gap:6px;">
          <iframe sandbox="allow-scripts" srcdoc="${escapeHtml(node.content || '')}" style="width:100%; height:155px; border:1px solid var(--divider); border-radius:8px; background:#fff;"></iframe>
          <button class="btn btn-primary" id="pane-open-html-ws">Open HTML Studio (Preview / Source)</button>
        </div>`;
    } else {
      const snippet = (node.content || '').slice(0, 1100);
      previewBody = `<pre style="margin:0; padding:10px; font-size:11.5px; font-family:var(--font-mono); white-space:pre-wrap; overflow-y:auto; max-height:175px; background:var(--surface-input); border-radius:8px;">${escapeHtml(snippet || '(Empty file)')}</pre>`;
    }

    const openWith = vfs.getOpenWithOptions(node);
    const versions = Array.isArray(node.versions) ? node.versions : [];

    previewPane.innerHTML = `
      <div class="finder-inspector-scroll">
        <div class="finder-inspector-card">
          <div style="font-weight:700; font-size:13.5px; word-break:break-word;">${escapeHtml(node.name)}</div>
          <div style="font-size:11.5px; color:var(--text-secondary);">
            ${node.type === 'folder' ? 'Folder' : `${node.mime || 'File'} · ${formatBytes(node.size || 0)}`}
          </div>
          ${(node.tags || []).length ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:4px;">${node.tags.map((t) => `<span class="finder-tag-pill">#${escapeHtml(t)}</span>`).join('')}</div>` : ''}
          <div style="margin-top:4px;">${previewBody}</div>
        </div>
        ${
          openWith.length
            ? `<div class="finder-inspector-card">
                 <div style="font-size:10.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;">Open With</div>
                 <div style="display:flex;flex-direction:column;gap:4px;">
                   ${openWith.map((opt, idx) => `<button class="btn btn-secondary pane-ow" data-idx="${idx}" style="justify-content:flex-start;font-size:11.5px;min-height:26px;">${escapeHtml(opt.label)}${idx === 0 ? ' (Default)' : ''}</button>`).join('')}
                 </div>
               </div>`
            : ''
        }
        ${
          versions.length
            ? `<div class="finder-inspector-card">
                 <div style="font-size:10.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;">Version History (${versions.length})</div>
                 <div style="display:flex;flex-direction:column;gap:4px;">
                   ${versions
                     .map(
                       (v, vi) => `
                     <div style="display:flex;justify-content:space-between;align-items:center;font-size:11px;padding:4px 6px;border-radius:6px;background:var(--surface-input);">
                       <span>${new Date(v.savedAt).toLocaleString()} · ${formatBytes(v.size || 0)}</span>
                       <button class="btn btn-secondary pane-restore-ver" data-vidx="${vi}" style="padding:1px 6px;min-height:22px;font-size:10.5px;">Restore</button>
                     </div>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }
        <div class="finder-inspector-card" style="font-size:11px; color:var(--text-secondary); line-height:1.5;">
          <div style="font-size:10.5px;font-weight:700;color:var(--text-muted);text-transform:uppercase;">Information</div>
          <div>Created: ${new Date(node.createdAt).toLocaleString()}</div>
          <div>Modified: ${new Date(node.updatedAt).toLocaleString()}</div>
          <div>Opens: ${node.openCount || 0}</div>
        </div>
      </div>
    `;

    previewPane.querySelector('#pane-open-zip')?.addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'archive', context: { nodeId: node.id } });
    });
    previewPane.querySelector('#pane-open-html-ws')?.addEventListener('click', () => {
      htmlWorkspaceNodeId = node.id;
      setHtmlDirty(false);
      render();
    });
    previewPane.querySelectorAll('.pane-restore-ver').forEach((b) =>
      b.addEventListener('click', async () => {
        const idx = Number(b.dataset.vidx);
        const ok = await dialogService.confirm({
          title: 'Restore Previous Version?',
          message: `Restore "${node.name}" to snapshot saved at ${new Date(versions[idx].savedAt).toLocaleString()}?`,
          confirmLabel: 'Restore Snapshot',
        });
        if (ok) {
          await vfs.restoreFileVersion(node.id, idx);
          sysState.showToast('Version Restored', `Restored earlier version of "${node.name}".`);
          render();
        }
      })
    );
    previewPane.querySelectorAll('.pane-ow').forEach((b) =>
      b.addEventListener('click', () => {
        const opt = openWith[Number(b.dataset.idx)];
        if (opt?.appId === 'finder' && opt.context?.htmlPreviewNodeId) {
          htmlWorkspaceNodeId = opt.context.htmlPreviewNodeId;
          setHtmlDirty(false);
          render();
        } else if (opt) {
          bus.emit('app:launch', { appId: opt.appId, context: opt.context });
        }
      })
    );
  }

  async function renderHtmlWorkspace() {
    let node = await vfs.getNode(htmlWorkspaceNodeId);
    if (!node) {
      htmlWorkspaceNodeId = null;
      render();
      return;
    }
    winObj.setTitle(`HTML Studio — ${node.name}${htmlDirty ? ' • Unsaved' : ''}`);
    htmlWsEl.innerHTML = `
      <div style="flex:1; display:flex; flex-direction:column; min-width:0; min-height:0;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <div style="display:flex; align-items:center; gap:8px;">
            <button class="btn btn-secondary" id="html-ws-back">← Back</button>
            <strong style="font-size:13px;">${escapeHtml(node.name)}</strong>
            <span id="html-ws-dirty" style="font-size:11.5px;color:var(--warning);font-weight:700;">${htmlDirty ? '● Unsaved' : ''}</span>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn ${htmlMode === 'preview' ? 'btn-primary' : 'btn-secondary'}" data-hmode="preview">Preview</button>
            <button class="btn ${htmlMode === 'split' ? 'btn-primary' : 'btn-secondary'}" data-hmode="split">Split</button>
            <button class="btn ${htmlMode === 'source' ? 'btn-primary' : 'btn-secondary'}" data-hmode="source">Source</button>
            <button class="btn btn-secondary" id="html-ws-refresh">Reload Preview</button>
            <button class="btn btn-secondary" id="html-ws-saveas">Save As</button>
            <button class="btn btn-secondary" id="html-ws-save">Save HTML</button>
            <button class="btn btn-primary" id="html-ws-publish">Publish to App Store</button>
          </div>
        </div>
        <div style="flex:1; min-height:0; display:grid; grid-template-columns:${htmlMode === 'split' ? '1fr 1fr' : '1fr'}; gap:0;">
          <div id="html-ws-editor-host" style="display:${htmlMode === 'preview' ? 'none' : 'flex'}; min-height:0; border-right:1px solid var(--divider);"></div>
          <iframe id="html-ws-frame" sandbox="allow-scripts" style="display:${htmlMode === 'source' ? 'none' : 'block'}; width:100%; height:100%; border:none; background:#fff;"></iframe>
        </div>
      </div>
    `;

    const editorHost = htmlWsEl.querySelector('#html-ws-editor-host');
    const frameEl = htmlWsEl.querySelector('#html-ws-frame');
    const dirtySpan = htmlWsEl.querySelector('#html-ws-dirty');
    frameEl.srcdoc = node.content || '';

    let timer = null;
    const saveHtml = async (asNew = false) => {
      const code = htmlEditorWidget.getValue();
      if (asNew) {
        const name = await dialogService.prompt({
          title: 'Save HTML As',
          defaultValue: `copy_${node.name}`,
          placeholder: 'filename.html',
        });
        if (!name || !name.trim()) return;
        const clean = name.trim().endsWith('.html') ? name.trim() : `${name.trim()}.html`;
        node = await vfs.createFile(node.parentId || ROOT_IDS.DOCUMENTS, clean, code, 'text/html');
        htmlWorkspaceNodeId = node.id;
      } else {
        node = await vfs.updateFile(node.id, { content: code, mime: 'text/html' });
      }
      setHtmlDirty(false);
      dirtySpan.textContent = '';
      winObj.setTitle(`HTML Studio — ${node.name}`);
      sysState.pushNotification('Files', `Saved HTML "${node.name}".`, { appId: 'finder' });
    };

    htmlEditorWidget = createCodeEditorWidget(editorHost, {
      initialValue: node.content || '',
      language: 'html',
      onChange: (val) => {
        setHtmlDirty(true);
        dirtySpan.textContent = '● Unsaved';
        winObj.setTitle(`HTML Studio — ${node.name} • Unsaved`);
        clearTimeout(timer);
        timer = setTimeout(() => {
          frameEl.srcdoc = val;
        }, 250);
      },
      onSave: () => saveHtml(false),
    });

    htmlWsEl.querySelectorAll('[data-hmode]').forEach((b) =>
      b.addEventListener('click', async () => {
        const latestCode = htmlEditorWidget.getValue();
        node.content = latestCode;
        htmlMode = b.dataset.hmode;
        await renderHtmlWorkspace();
      })
    );
    htmlWsEl.querySelector('#html-ws-refresh').addEventListener('click', () => {
      frameEl.srcdoc = htmlEditorWidget.getValue();
    });
    htmlWsEl.querySelector('#html-ws-save').addEventListener('click', () => saveHtml(false));
    htmlWsEl.querySelector('#html-ws-saveas').addEventListener('click', () => saveHtml(true));
    htmlWsEl.querySelector('#html-ws-publish').addEventListener('click', async () => {
      await saveHtml(false);
      openPublishWizardModal({
        initialTab: 'vfs_file',
        initialNodeId: node.id,
        initialHtml: htmlEditorWidget.getValue(),
        initialName: node.name,
        onOpenInStudio: (pkg) => bus.emit('app:launch', { appId: 'creatorhub', context: { forkPackage: pkg } }),
      });
    });
    htmlWsEl.querySelector('#html-ws-back').addEventListener('click', async () => {
      const leave = () => {
        htmlWorkspaceNodeId = null;
        setHtmlDirty(false);
        render();
      };
      if (htmlDirty) {
        const ok = await dialogService.confirm({
          title: 'Discard Unsaved HTML Changes?',
          message: `"${node.name}" has unsaved edits. Leave without saving?`,
          confirmLabel: 'Discard Changes',
          danger: true,
        });
        if (ok) leave();
      } else {
        leave();
      }
    });
  }

  function updateSelectionBar(node) {
    const acts = container.querySelectorAll('.finder-act');
    if (!node && selectedIds.size === 0) {
      selLabel.textContent = 'Select an item or drop files (Ctrl/Cmd+Click to multi-select)';
      acts.forEach((b) => (b.disabled = true));
      htmlEditBtn.style.display = 'none';
      publishAppBtn.style.display = 'none';
      wallBtn.style.display = 'none';
      unzipBtn.style.display = 'none';
      return;
    }
    if (selectedIds.size > 1) {
      selLabel.textContent = `${selectedIds.size} items selected`;
      htmlEditBtn.style.display = 'none';
      publishAppBtn.style.display = 'none';
      wallBtn.style.display = 'none';
      unzipBtn.style.display = 'none';
      acts.forEach((b) => {
        b.disabled = b.dataset.act !== 'zenith-share' && b.dataset.act !== 'delete';
      });
      return;
    }
    const target = node;
    selLabel.textContent = `${target.name} (${target.type === 'folder' ? 'Folder' : formatBytes(target.size || 0)})`;
    htmlEditBtn.style.display = isHtmlNode(target) ? 'inline-flex' : 'none';
    publishAppBtn.style.display = isPublishableNode(target) ? 'inline-flex' : 'none';
    wallBtn.style.display = target.mime?.startsWith('image/') ? 'inline-flex' : 'none';
    unzipBtn.style.display = isZipNode(target) ? 'inline-flex' : 'none';
    acts.forEach((b) => {
      if (b.dataset.act === 'open-with') b.disabled = target.type !== 'file';
      else b.disabled = false;
    });
  }

  async function openNode(id) {
    const node = await vfs.getNode(id);
    if (!node) return;
    if (node.type === 'folder') {
      setFolder(node.id);
      return;
    }
    await vfs.touchOpened(node.id);
    logActivity({ type: 'file', appId: 'finder', title: `Opened ${node.name}` });
    const defaultOpt = vfs.getDefaultAppForNode(node);
    if (defaultOpt?.appId === 'finder' && defaultOpt.context?.htmlPreviewNodeId) {
      htmlWorkspaceNodeId = node.id;
      htmlDirty = false;
      render();
      return;
    }
    if (defaultOpt) {
      bus.emit('app:launch', { appId: defaultOpt.appId, context: defaultOpt.context });
      return;
    }
    bus.emit('app:launch', { appId: 'preview', context: { nodeId: node.id } });
  }

  async function handleItemAction(act, node) {
    if (!node) return;
    const targets = selectedIds.size > 1 ? Array.from(selectedIds) : [node.id];
    if (act === 'open') await openNode(node.id);
    else if (act === 'quicklook') {
      const siblings = await getItemsForView(currentFolderId());
      const idx = Math.max(0, siblings.findIndex((s) => s.id === node.id));
      await openQuickLook({ node, siblings, initialIndex: idx });
    } else if (act === 'open-with') {
      openHandoffSheet({ sourceApp: 'finder', nodeId: node.id, title: node.name });
    } else if (act === 'wallpaper') {
      if (node.mime?.startsWith('image/') && node.content) {
        await setWallpaperFromImage({ src: node.content, name: node.name, nodeId: node.id, sourceApp: 'finder' });
      }
    } else if (act === 'html-edit') {
      htmlWorkspaceNodeId = node.id;
      setHtmlDirty(false);
      render();
    } else if (act === 'publish-app') {
      openPublishWizardModal({
        initialTab: 'vfs_file',
        initialNodeId: node.id,
        onOpenInStudio: (pkg) => bus.emit('app:launch', { appId: 'creatorhub', context: { forkPackage: pkg } }),
      });
    } else if (act === 'unzip') {
      bus.emit('app:launch', { appId: 'archive', context: { nodeId: node.id } });
    } else if (act === 'fav') {
      for (const tid of targets) await vfs.toggleFavorite(tid);
      render();
    } else if (act === 'tag') {
      const tagsStr = await dialogService.prompt({
        title: 'Edit File Tags',
        message: 'Comma-separated tags:',
        defaultValue: (node.tags || []).join(', '),
      });
      if (tagsStr !== null) {
        for (const tid of targets) await vfs.setTags(tid, tagsStr.split(','));
        render();
      }
    } else if (act === 'dup') {
      let lastCloned = null;
      for (const tid of targets) {
        const cloned = await vfs.duplicate(tid);
        if (cloned) lastCloned = cloned;
      }
      if (lastCloned) setSingleSelection(lastCloned.id);
      render();
    } else if (act === 'rename') {
      const oldName = node.name;
      const next = await dialogService.prompt({
        title: 'Rename Item',
        defaultValue: node.name,
      });
      if (next && next.trim() && next.trim() !== oldName) {
        const renamed = await vfs.rename(node.id, next.trim());
        if (renamed) {
          pushUndoEntry({ type: 'rename', label: `Rename "${oldName}"`, id: node.id, oldName });
        }
        render();
      }
    } else if (act === 'copy') {
      clipboard = { mode: 'copy', nodeIds: targets };
      render();
    } else if (act === 'cut') {
      clipboard = { mode: 'cut', nodeIds: targets };
      render();
    } else if (act === 'compress') {
      await compressNodeToZip(node);
    } else if (act === 'info') {
      const meta = await vfs.getMetadata(node.id);
      sysState.showToast(
        `Properties: ${node.name}`,
        `${node.type.toUpperCase()} · ${formatBytes(node.size || 0)} · Versions: ${meta?.versionCount || 0} · Modified ${new Date(node.updatedAt).toLocaleString()}`
      );
    } else if (act === 'zenith-share') {
      bus.emit('app:launch', { appId: 'share', context: { nodeIds: targets } });
    } else if (act === 'share') {
      openHandoffSheet({ sourceApp: 'finder', nodeId: node.id, nodeIds: targets, title: node.name });
    } else if (act === 'download') {
      for (const tid of targets) {
        const n = tid === node.id ? node : await vfs.getNode(tid);
        if (n?.type === 'file') await vfs.downloadNode(n);
      }
    } else if (act === 'delete') {
      const isTrash = currentFolderId() === ROOT_IDS.TRASH;
      if (isTrash) {
        const ok = await dialogService.confirm({
          title: targets.length > 1 ? `Permanently Delete ${targets.length} Items?` : `Permanently Delete "${node.name}"?`,
          message: 'This cannot be undone.',
          confirmLabel: 'Delete Permanently',
          danger: true,
        });
        if (!ok) return;
      }
      const trashRollback = [];
      for (const tid of targets) {
        const ok = await vfs.deleteNode(tid, isTrash);
        if (ok && !isTrash) trashRollback.push({ id: tid });
      }
      if (trashRollback.length) {
        pushUndoEntry({ type: 'trash', label: `Move to Trash (${trashRollback.length})`, items: trashRollback });
      }
      clearSelection();
      render();
    }
  }

  navBackBtn.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab.backStack.length) return;
    tab.fwdStack.push(tab.folderId);
    tab.folderId = tab.backStack.pop();
    selectedId = null;
    render();
  });
  navFwdBtn.addEventListener('click', () => {
    const tab = getActiveTab();
    if (!tab.fwdStack.length) return;
    tab.backStack.push(tab.folderId);
    tab.folderId = tab.fwdStack.pop();
    selectedId = null;
    render();
  });
  navUpBtn.addEventListener('click', async () => {
    const fid = currentFolderId();
    if (fid.startsWith('__smart')) return;
    const node = await vfs.getNode(fid);
    if (node?.parentId) setFolder(node.parentId);
  });

  container.querySelectorAll('.finder-seg-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      viewMode = btn.dataset.vmode;
      render();
    });
  });

  container.querySelector('#finder-new-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = openPopover !== 'new';
    closePopovers();
    if (opening) {
      openPopover = 'new';
      newPop.classList.remove('hidden');
    }
  });
  container.querySelector('#finder-more-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = openPopover !== 'more';
    closePopovers();
    if (opening) {
      openPopover = 'more';
      renderMorePopover();
      morePop.classList.remove('hidden');
    }
  });
  container.querySelector('#finder-sel-more-btn').addEventListener('click', async (e) => {
    e.stopPropagation();
    const opening = openPopover !== 'sel';
    closePopovers();
    if (opening) {
      openPopover = 'sel';
      const targetId = selectedId || (selectedIds.size ? Array.from(selectedIds)[0] : null);
      const selNode = targetId ? await vfs.getNode(targetId) : null;
      renderSelPopover(selNode);
      selPop.classList.remove('hidden');
    }
  });

  const onOutsideClick = (e) => {
    if (openPopover && !e.target.closest('.toolbar-popover-wrap')) {
      closePopovers();
    }
  };
  document.addEventListener('click', onOutsideClick);

  container.querySelector('#finder-drive-card')?.addEventListener('click', () => {
    htmlWorkspaceNodeId = null;
    setFolder(ROOT_IDS.ROOT);
  });
  container.querySelector('#finder-mobile-back')?.addEventListener('click', () => {
    mobileDetail = false;
    render();
  });
  container.querySelectorAll('.macos-nav-item[data-dir]').forEach((btn) =>
    btn.addEventListener('click', () => {
      htmlWorkspaceNodeId = null;
      setFolder(btn.dataset.dir);
    })
  );
  searchClearBtn?.addEventListener('click', () => {
    searchQuery = '';
    searchInput.value = '';
    render();
    searchInput.focus();
  });
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value;
    mobileDetail = true;
    render();
  });

  container.querySelector('#finder-new-folder').addEventListener('click', async () => {
    closePopovers();
    const target = currentFolderId().startsWith('__smart') ? ROOT_IDS.DOCUMENTS : currentFolderId();
    const name = await dialogService.prompt({
      title: 'New Folder',
      defaultValue: 'Untitled Folder',
      placeholder: 'Folder name',
    });
    if (!name || !name.trim()) return;
    await vfs.createFolder(target, name.trim());
    render();
  });
  container.querySelector('#finder-new-file').addEventListener('click', async () => {
    closePopovers();
    const target = currentFolderId().startsWith('__smart') ? ROOT_IDS.DOCUMENTS : currentFolderId();
    const name = await dialogService.prompt({
      title: 'New Text File',
      defaultValue: 'Document.txt',
      placeholder: 'Document.txt',
    });
    if (!name || !name.trim()) return;
    const node = await vfs.createFile(target, name.trim(), '', 'text/plain');
    selectedId = node.id;
    render();
  });
  container.querySelector('#finder-new-html').addEventListener('click', async () => {
    closePopovers();
    const target = currentFolderId().startsWith('__smart') ? ROOT_IDS.DOCUMENTS : currentFolderId();
    const name = await dialogService.prompt({
      title: 'New HTML Page',
      defaultValue: 'page.html',
      placeholder: 'page.html',
    });
    if (!name || !name.trim()) return;
    const clean = name.trim().endsWith('.html') ? name.trim() : `${name.trim()}.html`;
    const template = `<!DOCTYPE html>\n<html>\n<head><style>body{font-family:sans-serif;padding:24px;}</style></head>\n<body>\n  <h1>Hello Zenith OS</h1>\n  <p>Edit source code and preview safely in real time.</p>\n</body>\n</html>`;
    const node = await vfs.createFile(target, clean, template, 'text/html');
    selectedId = node.id;
    htmlWorkspaceNodeId = node.id;
    setHtmlDirty(false);
    render();
  });

  fileInput.addEventListener('change', async () => {
    if (fileInput.files?.length) {
      const target = currentFolderId().startsWith('__smart') ? ROOT_IDS.DOWNLOADS : currentFolderId();
      const added = await importFilesWithProgress(fileInput.files, target);
      if (added.length) sysState.pushNotification('Files', `Imported ${added.length} file(s).`, { appId: 'finder' });
      fileInput.value = '';
      render();
    }
  });

  container.querySelector('#finder-undo-btn')?.addEventListener('click', () => {
    performUndo();
  });

  container.querySelectorAll('.finder-act').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!selectedId) return;
      const node = await vfs.getNode(selectedId);
      if (node) await handleItemAction(btn.dataset.act, node);
    });
  });

  const onFinderKeyDown = async (e) => {
    if (!winObj?.el?.classList?.contains('focused')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && !htmlWorkspaceNodeId) {
      if (undoStack.length) {
        e.preventDefault();
        await performUndo();
      }
      return;
    }
    if (e.key === ' ' && !isQuickLookOpen() && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName)) {
      if (!selectedId || htmlWorkspaceNodeId) return;
      e.preventDefault();
      const node = await vfs.getNode(selectedId);
      if (node) await handleItemAction('quicklook', node);
    }
  };
  document.addEventListener('keydown', onFinderKeyDown);

  const offMenu = bus.on('app:menu-action', async ({ appId, windowId, action }) => {
    if (appId !== 'finder') return;
    if (windowId && winObj?.id && windowId !== winObj.id) return;
    if (action === 'new-folder') container.querySelector('#finder-new-folder')?.click();
    else if (action === 'refresh') render();
    else if (action === 'quicklook' && selectedId) {
      const node = await vfs.getNode(selectedId);
      if (node) await handleItemAction('quicklook', node);
    }
  });
  appCtx?.addCleanup?.(offMenu);

  const offFs = bus.on('fs:changed', () => {
    if (!htmlWorkspaceNodeId) render();
  });
  render();

  return {
    cleanup: () => {
      offFs();
      offMenu();
      document.removeEventListener('keydown', onFinderKeyDown);
      document.removeEventListener('click', onOutsideClick);
    },
    onContext: (ctx) => {
      if (ctx?.htmlPreviewNodeId) {
        htmlWorkspaceNodeId = ctx.htmlPreviewNodeId;
        htmlDirty = false;
        render();
      } else if (ctx?.folderId) {
        htmlWorkspaceNodeId = null;
        setFolder(ctx.folderId);
      }
    },
    onGetHandoff: () => ({
      sourceApp: 'finder',
      nodeId: htmlWorkspaceNodeId || selectedId || null,
      title: 'Files',
    }),
    onGetSessionContext: () =>
      htmlWorkspaceNodeId
        ? { htmlPreviewNodeId: htmlWorkspaceNodeId }
        : { folderId: currentFolderId() },
  };
}

function isPdfNode(node) {
  return node?.mime === 'application/pdf' || /\.pdf$/i.test(node?.name || '');
}

function isHtmlNode(node) {
  return node?.mime === 'text/html' || /\.html?$/i.test(node?.name || '');
}

function isZipNode(node) {
  return node?.mime === 'application/zip' || /\.zip$/i.test(node?.name || '');
}

function isPublishableNode(node) {
  return node?.type === 'file' && (isHtmlNode(node) || isZipNode(node) || /\.aetherapp\.json$/i.test(node?.name || ''));
}

function getItemVisual(item) {
  if (item.type === 'folder') return UI_ICONS.folder;
  if (item.mime?.startsWith('image/') && item.content) {
    return `<img class="finder-item-thumb" src="${item.content}" alt="" />`;
  }
  if (isZipNode(item)) return UI_ICONS.fileZip;
  if (isPdfNode(item)) return UI_ICONS.filePdf;
  if (/\.(json|js|ts|css|html|htm|svg|py|kt|java)$/i.test(item.name)) return UI_ICONS.fileCode;
  return UI_ICONS.fileText;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
