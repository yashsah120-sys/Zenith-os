import { vfs, ROOT_IDS } from '../core/fs.js';
import { bus, OS_EVENTS } from '../core/events.js';
import { sysState } from '../core/state.js';
import { dialogService } from '../core/dialogs.js';
import { openPublishWizardModal } from '../core/app-publisher.js';
import { getEffectiveShortcuts } from '../core/shortcuts-registry.js';
import {
  createZip,
  parseZip,
  extractZipEntry,
  nodeToUint8,
  uint8ToDataUrl,
  bytesToVfsContent,
} from '../core/zip.js';

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtBytes(n = 0) {
  if (!n || n < 1024) return `${n || 0} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function inferExtMime(name = '') {
  const ext = (name.split('.').pop() || '').toLowerCase();
  const map = {
    html: 'text/html',
    htm: 'text/html',
    md: 'text/markdown',
    txt: 'text/plain',
    json: 'application/json',
    csv: 'text/csv',
    js: 'text/javascript',
    css: 'text/css',
    xml: 'application/xml',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    pdf: 'application/pdf',
    zip: 'application/zip',
  };
  return map[ext] || 'application/octet-stream';
}

const HELP_GUIDES = [
  {
    id: 'desktop',
    title: 'Desktop Shell, Dock, Stage Manager & Mission Control',
    summary: 'Customize Dock placement, multi-workspace desktops, Menu Bar actions, and Saved Workspace Layouts.',
    body: [
      'Use the Menu Bar at the top for File, Edit, View, Window, App-specific actions, and Help.',
      'Drag pinned Dock icons to reorder them, or move the Dock to Bottom, Left, or Right via Settings → Desktop & Dock.',
      'Open Mission Control (F3) to switch workspaces, move windows between spaces, or save & restore named Workspace Layouts.',
      'Enable Stage Manager from Control Center or View → Stage Manager to keep active window pills accessible along the left edge.',
    ],
    actions: [
      { label: 'Desktop & Dock Settings', appId: 'settings', context: { tab: 'dock' } },
      { label: 'Mission Control', event: 'overlay:open', payload: { name: 'mission-control' } },
    ],
  },
  {
    id: 'files',
    title: 'Files, HTML Studio & Archives',
    summary: 'Organize virtual IndexedDB files across Grid, Miller Column, and List views, plus HTML Preview/Source and .zip packing.',
    body: [
      'Switch between Grid, Miller Columns, and List views from the single-row Files toolbar pill.',
      'For .html files, open the Preview / Split / Source HTML Studio or press Space for Quick Look.',
      'Right-click any file or folder for Open, Open With, Rename, Duplicate, Copy, Cut, Compress to .zip, or Move to Trash.',
      'Configure default apps per extension (.txt, .md, .html, .json, .pdf, .zip) in System Settings → Apps & File Associations.',
    ],
    actions: [
      { label: 'Open Files', appId: 'finder' },
      { label: 'Open Archive Utility', appId: 'archive' },
    ],
  },
  {
    id: 'personalization',
    title: 'Theme Studio, Wallpapers & Timed Focus Mode',
    summary: 'Save custom color themes, run Focus timers with motion/clutter controls, and preview live changes.',
    body: [
      'In Settings → Appearance, preview your theme live, save custom named presets in Theme Studio, or reset to defaults cleanly.',
      'Timed Focus Mode in Settings → Focus or Control Center silences notifications, hides desktop clutter if enabled, and displays a live Menu Bar countdown.',
      'Replay the Welcome Setup anytime from Settings → General → Run Welcome Setup Again without erasing your files or custom settings.',
    ],
    actions: [
      { label: 'Open Theme Studio', appId: 'settings', context: { tab: 'appearance' } },
      { label: 'Focus Settings', appId: 'settings', context: { tab: 'focus' } },
    ],
  },
  {
    id: 'continuity',
    title: 'Continuity, Sessions & Zenith Time Machine',
    summary: 'Resume open windows cleanly, save workspace layouts, export portable preferences, and snapshot workspaces.',
    body: [
      'Choose Startup Continuity behavior (Ask on Startup, Auto-Resume, or Start Fresh) in Settings → Continuity & Sessions.',
      'Zenith Time Machine lets you capture named local restore points, preview store contents before restoring, and roll back safely.',
      'Portable Preferences Export creates a clean JSON snapshot of appearance and layout preferences without passcodes, tokens, or vault secrets.',
    ],
    actions: [
      { label: 'Continuity & Sessions', appId: 'settings', context: { tab: 'clipboard' } },
      { label: 'Recovery & Backup', appId: 'backup' },
      { label: 'Activity Timeline', appId: 'timeline' },
    ],
  },
  {
    id: 'browser',
    title: 'Compass Browser & App Store',
    summary: 'Tabbed navigation, private windows, blocked-frame compatibility, and Creator Hub publishing.',
    body: [
      'Many external sites send X-Frame-Options or CSP frame-ancestors headers that browsers block inside embedded iframes.',
      'Compass Browser never hides blocked pages — use the Open in New Tab banner button to view external domains cleanly.',
      'Publish custom HTML apps directly from Files, Archive Utility, or Creator Hub into App Store.',
    ],
    actions: [
      { label: 'Open Compass Browser', appId: 'browser' },
      { label: 'Open App Store', appId: 'appstore' },
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Quality Center, Safe Mode & Recovery',
    summary: 'Run automated self-checks, inspect damaged window sessions, and export redacted diagnostic reports.',
    body: [
      'Open Settings → Quality Center to test IndexedDB/localStorage availability, theme persistence, Time Machine health, and Service Worker status.',
      'If a broken window session ever prevents smooth startup, Zenith Recovery lets you clear only the saved window list while keeping files and notes intact.',
      'You can restart into Safe Recovery Mode from the System Menu or Settings → Recovery & Backup anytime.',
    ],
    actions: [
      { label: 'Open Quality Center', appId: 'settings', context: { tab: 'quality' } },
      { label: 'Developer Mode', appId: 'devtools' },
    ],
  },
];

export function mountHelpCenter(container, winObj, launchContext = {}) {
  let activeTab = launchContext?.tab || 'guides';
  let query = launchContext?.query || '';
  winObj.setTitle('Zenith Help Center');

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;">
      <div class="app-toolbar" style="justify-content:space-between;flex-wrap:wrap;">
        <div style="display:flex;gap:6px;">
          <button class="btn btn-sm btn-primary" data-htab="guides">Guides</button>
          <button class="btn btn-sm btn-secondary" data-htab="shortcuts">Keyboard Shortcuts</button>
          <button class="btn btn-sm btn-secondary" data-htab="diagnostics">System & Recovery</button>
        </div>
        <input id="help-search" class="app-input" placeholder="Search guides or shortcuts..." value="${esc(query)}" style="width:220px;" />
      </div>
      <div id="help-body" class="app-scroll" style="padding:16px;flex:1;"></div>
    </div>
  `;

  const bodyEl = container.querySelector('#help-body');
  const searchEl = container.querySelector('#help-search');

  function render() {
    container.querySelectorAll('[data-htab]').forEach((b) => {
      b.className = `btn btn-sm ${b.dataset.htab === activeTab ? 'btn-primary' : 'btn-secondary'}`;
    });
    const q = query.trim().toLowerCase();

    if (activeTab === 'guides') {
      const list = HELP_GUIDES.filter(
        (g) => !q || g.title.toLowerCase().includes(q) || g.summary.toLowerCase().includes(q) || g.body.some((p) => p.toLowerCase().includes(q))
      );
      bodyEl.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div style="padding:14px 16px;border-radius:14px;background:var(--surface-card);border:1px solid var(--divider);">
            <div style="font-size:16px;font-weight:700;">Zenith OS User Guide</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">Interactive documentation for window management, Zenith Drive files, Archive Utility, and browser workflows.</div>
          </div>
          ${
            list.length === 0
              ? '<div style="text-align:center;padding:24px;color:var(--text-secondary);font-size:12.5px;">No guide topics match your search.</div>'
              : list
                  .map(
                    (g) => `
              <div style="padding:14px 16px;border-radius:12px;background:var(--surface-card);border:1px solid var(--divider);">
                <div style="font-size:14px;font-weight:700;">${esc(g.title)}</div>
                <div style="font-size:12px;color:var(--text-secondary);margin-top:2px;">${esc(g.summary)}</div>
                <ul style="margin:8px 0 10px 18px;padding:0;font-size:12px;line-height:1.5;color:var(--text-primary);">
                  ${g.body.map((line) => `<li>${esc(line)}</li>`).join('')}
                </ul>
                <div style="display:flex;gap:6px;flex-wrap:wrap;">
                  ${g.actions
                    .map((a, idx) => `<button class="btn btn-sm btn-secondary help-act-btn" data-gid="${esc(g.id)}" data-idx="${idx}">${esc(a.label)}</button>`)
                    .join('')}
                </div>
              </div>`
                  )
                  .join('')
          }
        </div>
      `;
      bodyEl.querySelectorAll('.help-act-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const g = HELP_GUIDES.find((x) => x.id === btn.dataset.gid);
          const act = g?.actions?.[Number(btn.dataset.idx)];
          if (!act) return;
          if (act.appId) bus.emit('app:launch', { appId: act.appId, context: act.context || null });
          else if (act.event) bus.emit(act.event, act.payload || {});
        });
      });
    } else if (activeTab === 'shortcuts') {
      const shortcuts = getEffectiveShortcuts().filter(
        (s) => !q || s.title.toLowerCase().includes(q) || s.combo.toLowerCase().includes(q) || (s.category || '').toLowerCase().includes(q)
      );
      bodyEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <div style="font-size:12px;color:var(--text-secondary);">Active system keyboard shortcuts (editable in System Settings → Shortcuts).</div>
          <button class="btn btn-sm btn-secondary" id="help-edit-shortcuts">Customize…</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;">
          ${shortcuts
            .map(
              (s) => `<div style="display:flex;justify-content:space-between;align-items:center;padding:8px 12px;border-radius:10px;background:var(--surface-card);border:1px solid var(--divider);font-size:12px;">
                <div>
                  <div style="font-weight:600;">${esc(s.title)}</div>
                  <div style="font-size:10.5px;color:var(--text-secondary);">${esc(s.category || 'System')}</div>
                </div>
                <kbd style="padding:3px 8px;border-radius:6px;background:var(--surface-input);border:1px solid var(--divider);font-family:var(--font-mono);font-size:11px;">${esc(s.combo)}</kbd>
              </div>`
            )
            .join('')}
        </div>
      `;
      bodyEl.querySelector('#help-edit-shortcuts')?.addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'settings', context: { tab: 'shortcuts' } });
      });
    } else {
      bodyEl.innerHTML = `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;">
          <div style="padding:14px;border-radius:12px;background:var(--surface-card);border:1px solid var(--divider);">
            <div style="font-weight:700;font-size:13px;">About Zenith OS</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">Version ${esc(sysState.prefs.installedUpdateVersion || '28.0.0')} · IndexedDB v4 Runtime</div>
            <button class="btn btn-sm btn-primary" style="margin-top:10px;" data-hlaunch="sysinfo">Open About Zenith OS</button>
          </div>
          <div style="padding:14px;border-radius:12px;background:var(--surface-card);border:1px solid var(--divider);">
            <div style="font-weight:700;font-size:13px;">Backup & Snapshots</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">Export all Drive files, notes, events, and preferences as JSON.</div>
            <button class="btn btn-sm btn-secondary" style="margin-top:10px;" data-hlaunch="backup">Open Recovery & Backup</button>
          </div>
          <div style="padding:14px;border-radius:12px;background:var(--surface-card);border:1px solid var(--divider);">
            <div style="font-weight:700;font-size:13px;">Activity Monitor & DevTools</div>
            <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;">Inspect live OS Event Bus traffic, open windows, and IndexedDB stores.</div>
            <div style="display:flex;gap:6px;margin-top:10px;">
              <button class="btn btn-sm btn-secondary" data-hlaunch="monitor">Monitor</button>
              <button class="btn btn-sm btn-secondary" data-hlaunch="devtools">DevTools</button>
            </div>
          </div>
        </div>
      `;
      bodyEl.querySelectorAll('[data-hlaunch]').forEach((b) => {
        b.addEventListener('click', () => bus.emit('app:launch', { appId: b.dataset.hlaunch }));
      });
    }
  }

  container.querySelectorAll('[data-htab]').forEach((b) => {
    b.addEventListener('click', () => {
      activeTab = b.dataset.htab;
      render();
    });
  });
  searchEl.addEventListener('input', () => {
    query = searchEl.value;
    render();
  });

  render();

  return {
    applyContext(ctx) {
      if (ctx?.tab) activeTab = ctx.tab;
      if (typeof ctx?.query === 'string') {
        query = ctx.query;
        searchEl.value = query;
      }
      render();
    },
  };
}

export async function mountArchiveUtility(container, winObj, launchContext = {}) {
  let currentNode = null;
  let entries = [];
  let selectedEntryIdx = -1;
  let statusText = 'Open a .zip archive from Zenith Drive or pack files into a new archive.';

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;height:100%;">
      <div class="app-toolbar" style="justify-content:space-between;">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="arc-open" class="btn btn-sm btn-secondary">Open .zip</button>
          <button id="arc-import" class="btn btn-sm btn-secondary">Import Device .zip</button>
          <button id="arc-create" class="btn btn-sm btn-primary">+ Create .zip</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button id="arc-publish-app" class="btn btn-sm btn-primary" disabled>Publish as App</button>
          <button id="arc-extract" class="btn btn-sm btn-secondary" disabled>Extract All…</button>
          <button id="arc-download" class="btn btn-sm btn-secondary" disabled>Download</button>
        </div>
        <input id="arc-file-input" type="file" accept=".zip,application/zip" hidden />
      </div>
      <div id="arc-status" style="padding:6px 12px;font-size:11.5px;color:var(--text-secondary);border-bottom:1px solid var(--divider);background:rgba(255,255,255,0.03);"></div>
      <div style="flex:1;min-height:0;display:grid;grid-template-columns:1.35fr 1fr;">
        <div id="arc-list" class="app-scroll" style="padding:8px;border-right:1px solid var(--divider);"></div>
        <div id="arc-preview" class="app-scroll" style="padding:12px;"></div>
      </div>
    </div>
  `;

  const statusEl = container.querySelector('#arc-status');
  const listEl = container.querySelector('#arc-list');
  const previewEl = container.querySelector('#arc-preview');
  const extractBtn = container.querySelector('#arc-extract');
  const publishAppBtn = container.querySelector('#arc-publish-app');
  const downloadBtn = container.querySelector('#arc-download');
  const fileInput = container.querySelector('#arc-file-input');

  function updateToolbar() {
    const hasZip = Boolean(currentNode && entries.length > 0);
    const hasHtml = entries.some((e) => !e.isDirectory && /\.html?$/i.test(e.name || ''));
    extractBtn.disabled = !hasZip;
    publishAppBtn.disabled = !(hasZip && hasHtml);
    downloadBtn.disabled = !currentNode;
    statusEl.textContent = statusText;
  }

  async function renderPreview() {
    if (selectedEntryIdx < 0 || !entries[selectedEntryIdx]) {
      previewEl.innerHTML = `
        <div style="color:var(--text-secondary);font-size:12px;padding:12px;">
          ${currentNode ? 'Select an archive member on the left to inspect or extract it individually.' : 'No archive open. Use <b>Open .zip</b>, drop a file here, or pack files with <b>+ Create .zip</b>.'}
        </div>`;
      return;
    }
    const entry = entries[selectedEntryIdx];
    if (entry.isDirectory) {
      previewEl.innerHTML = `<div style="font-weight:700;font-size:13px;">${esc(entry.name)}</div><div style="font-size:12px;color:var(--text-secondary);margin-top:6px;">Directory entry inside archive.</div>`;
      return;
    }
    try {
      const bytes = await extractZipEntry(entry);
      const mime = inferExtMime(entry.name);
      previewEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;">
          <div style="font-weight:700;font-size:12.5px;word-break:break-all;">${esc(entry.name)}</div>
          <button id="arc-extract-one" class="btn btn-sm btn-primary">Extract File</button>
        </div>
        <div style="font-size:11px;color:var(--text-secondary);margin-bottom:10px;">
          ${fmtBytes(entry.uncompressedSize)} (compressed ${fmtBytes(entry.compressedSize)}) · ${entry.method === 8 ? 'Deflate' : 'Store'} · CRC 0x${entry.crc32.toString(16).padStart(8, '0')}
        </div>
        <div id="arc-entry-body"></div>
      `;
      const eb = previewEl.querySelector('#arc-entry-body');
      if (mime.startsWith('image/') && mime !== 'image/svg+xml') {
        eb.innerHTML = `<img src="${uint8ToDataUrl(bytes, mime)}" alt="${esc(entry.name)}" style="max-width:100%;max-height:260px;border-radius:8px;" />`;
      } else {
        const content = bytesToVfsContent(bytes, mime, entry.name);
        if (typeof content === 'string' && !content.startsWith('data:')) {
          eb.innerHTML = `<pre style="margin:0;padding:10px;border-radius:8px;background:var(--surface-input);font-family:var(--font-mono);font-size:11px;white-space:pre-wrap;word-break:break-word;max-height:280px;overflow:auto;">${esc(content.slice(0, 12000))}</pre>`;
        } else {
          eb.innerHTML = `<div style="font-size:12px;color:var(--text-secondary);">Binary file (${fmtBytes(bytes.length)}). Click "Extract File" to save to Zenith Drive.</div>`;
        }
      }
      previewEl.querySelector('#arc-extract-one')?.addEventListener('click', async () => {
        const cleanName = entry.name.split('/').filter(Boolean).pop() || 'extracted_file';
        const mimeType = inferExtMime(cleanName);
        const content = bytesToVfsContent(bytes, mimeType, cleanName);
        const created = await vfs.createFile(currentNode?.parentId || ROOT_IDS.DOWNLOADS, cleanName, content, mimeType);
        statusText = `Extracted "${created.name}" (${fmtBytes(bytes.length)}) to Zenith Drive.`;
        updateToolbar();
        sysState.showToast('Archive Utility', statusText, 'finder', { folderId: created.parentId });
      });
    } catch (err) {
      previewEl.innerHTML = `<div style="color:var(--danger);font-size:12px;">Could not inspect entry: ${esc(err?.message || String(err))}</div>`;
    }
  }

  function renderEntries() {
    updateToolbar();
    if (!currentNode) {
      listEl.innerHTML = `
        <div style="text-align:center;padding:34px 16px;color:var(--text-secondary);font-size:12.5px;">
          Open a <code>.zip</code> file from Zenith Drive or create a compressed archive from your folders & documents.
        </div>`;
      renderPreview();
      return;
    }
    if (entries.length === 0) {
      listEl.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px;">Archive "${esc(currentNode.name)}" is empty.</div>`;
      renderPreview();
      return;
    }
    listEl.innerHTML = entries
      .map(
        (e, i) => `
      <div class="finder-row arc-row ${i === selectedEntryIdx ? 'selected' : ''}" data-idx="${i}">
        <span>${e.isDirectory ? '📁' : '📄'}</span>
        <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(e.name)}</span>
        <span style="font-size:11px;color:var(--text-secondary);">${e.isDirectory ? 'Folder' : fmtBytes(e.uncompressedSize)}</span>
      </div>`
      )
      .join('');
    listEl.querySelectorAll('.arc-row').forEach((row) => {
      row.addEventListener('click', () => {
        selectedEntryIdx = Number(row.dataset.idx);
        renderEntries();
      });
    });
    renderPreview();
  }

  async function loadArchiveNode(node) {
    if (!node) return;
    currentNode = node;
    selectedEntryIdx = -1;
    winObj.setTitle(`Archive Utility — ${node.name}`);
    try {
      const raw = nodeToUint8(node);
      entries = parseZip(raw);
      const totalUncompressed = entries.reduce((sum, e) => sum + (e.uncompressedSize || 0), 0);
      statusText = `${node.name} · ${entries.length} item(s) · ${fmtBytes(totalUncompressed)} uncompressed`;
    } catch (err) {
      entries = [];
      statusText = `Failed to read ${node.name}: ${err?.message || String(err)}`;
    }
    renderEntries();
  }

  container.querySelector('#arc-open').addEventListener('click', async () => {
    const picked = await dialogService.selectFile({ title: 'Open Archive (.zip)', extensions: ['zip'] });
    if (picked) await loadArchiveNode(picked);
  });

  container.querySelector('#arc-import').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', async () => {
    if (!fileInput.files?.length) return;
    const imported = await vfs.importBrowserFiles(fileInput.files, ROOT_IDS.DOWNLOADS);
    if (imported[0]) await loadArchiveNode(imported[0]);
    fileInput.value = '';
  });

  container.querySelector('#arc-create').addEventListener('click', async () => {
    const all = await vfs.listAll();
    const folders = all.filter((n) => n.type === 'folder' && n.id !== ROOT_IDS.TRASH && n.id !== ROOT_IDS.ROOT);
    const vals = await dialogService.form({
      title: 'Create ZIP Archive',
      badge: 'Archive Utility',
      fields: [
        { name: 'sourceFolderId', label: 'Source Folder to Pack', type: 'select', value: ROOT_IDS.DOCUMENTS, options: folders.map((f) => ({ value: f.id, label: f.name })) },
        { name: 'archiveName', label: 'Output Archive Name', value: 'zenith-archive.zip' },
      ],
      confirmLabel: 'Compress Archive',
    });
    if (!vals) return;
    const outName = (vals.archiveName || 'zenith-archive.zip').trim().endsWith('.zip')
      ? (vals.archiveName || 'zenith-archive.zip').trim()
      : `${(vals.archiveName || 'zenith-archive').trim()}.zip`;

    const zipEntries = [];
    async function walkFolder(folderId, prefix = '') {
      const children = await vfs.listChildren(folderId);
      for (const ch of children) {
        if (ch.type === 'folder') {
          await walkFolder(ch.id, `${prefix}${ch.name}/`);
        } else {
          zipEntries.push({ name: `${prefix}${ch.name}`, data: nodeToUint8(ch) });
        }
      }
    }
    await walkFolder(vals.sourceFolderId);
    if (zipEntries.length === 0) {
      await dialogService.alert({ title: 'Folder Empty', message: 'The selected folder has no files to compress.' });
      return;
    }
    const zipBytes = await createZip(zipEntries, { compress: true });
    const saved = await vfs.createFile(ROOT_IDS.DOWNLOADS, outName, uint8ToDataUrl(zipBytes, 'application/zip'), 'application/zip');
    statusText = `Created "${saved.name}" (${fmtBytes(zipBytes.length)}) from ${zipEntries.length} file(s).`;
    await loadArchiveNode(saved);
    bus.emit(OS_EVENTS.FILE_EXPORTED, { id: saved.id, name: saved.name, kind: 'zip' }, { source: 'archive' });
  });

  container.querySelector('#arc-extract').addEventListener('click', async () => {
    if (!currentNode || entries.length === 0) return;
    const all = await vfs.listAll();
    const folders = all.filter((n) => n.type === 'folder' && n.id !== ROOT_IDS.TRASH && n.id !== ROOT_IDS.ROOT);
    const defaultFolderName = currentNode.name.replace(/\.zip$/i, '') || 'Extracted Archive';
    const vals = await dialogService.form({
      title: `Extract "${currentNode.name}"`,
      badge: 'Unzip to Zenith Drive',
      fields: [
        { name: 'targetParentId', label: 'Destination Parent Folder', type: 'select', value: currentNode.parentId || ROOT_IDS.DOWNLOADS, options: folders.map((f) => ({ value: f.id, label: f.name })) },
        { name: 'subfolderName', label: 'Create Subfolder', value: defaultFolderName },
      ],
      confirmLabel: 'Extract All',
    });
    if (!vals) return;
    const rootDest = await vfs.createFolder(vals.targetParentId, (vals.subfolderName || defaultFolderName).trim());
    const dirCache = new Map([['', rootDest.id]]);

    async function ensureDir(parts) {
      let acc = '';
      let parent = rootDest.id;
      for (const p of parts) {
        if (!p) continue;
        acc = acc ? `${acc}/${p}` : p;
        if (!dirCache.has(acc)) {
          const created = await vfs.createFolder(parent, p);
          dirCache.set(acc, created.id);
        }
        parent = dirCache.get(acc);
      }
      return parent;
    }

    let count = 0;
    for (const entry of entries) {
      const cleanParts = entry.name.split('/').filter((p) => p && p !== '.' && p !== '..');
      if (cleanParts.length === 0) continue;
      if (entry.isDirectory) {
        await ensureDir(cleanParts);
        continue;
      }
      const fileName = cleanParts.pop();
      const targetFolderId = await ensureDir(cleanParts);
      const bytes = await extractZipEntry(entry);
      const mime = inferExtMime(fileName);
      await vfs.createFile(targetFolderId, fileName, bytesToVfsContent(bytes, mime, fileName), mime);
      count += 1;
    }
    statusText = `Extracted ${count} file(s) into "${rootDest.name}".`;
    updateToolbar();
    sysState.showToast('Archive Extracted', statusText, 'finder', { folderId: rootDest.id });
  });

  container.querySelector('#arc-download').addEventListener('click', () => {
    if (currentNode) vfs.downloadNode(currentNode);
  });

  container.querySelector('#arc-publish-app').addEventListener('click', () => {
    if (!currentNode) return;
    openPublishWizardModal({
      initialTab: 'zip_archive',
      initialNodeId: currentNode.id,
      onOpenInStudio: (pkg) => bus.emit('app:launch', { appId: 'creatorhub', context: { forkPackage: pkg } }),
    });
  });

  if (launchContext?.nodeId) {
    const node = await vfs.getNode(launchContext.nodeId);
    if (node) await loadArchiveNode(node);
    else renderEntries();
  } else {
    renderEntries();
  }

  return {
    async applyContext(ctx) {
      if (ctx?.nodeId) {
        const node = await vfs.getNode(ctx.nodeId);
        if (node) await loadArchiveNode(node);
      }
    },
  };
}
