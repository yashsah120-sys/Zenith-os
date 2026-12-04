import { STORES, dbGet, dbGetAll, dbPut, dbDelete, recordDiagnosticEvent } from './storage.js';
import { bus, OS_EVENTS } from './events.js';
import { sysState } from './state.js';

export const ROOT_IDS = {
  ROOT: 'root',
  HOME: 'dir_home',
  DESKTOP: 'dir_desktop',
  DOCUMENTS: 'dir_documents',
  DOWNLOADS: 'dir_downloads',
  PICTURES: 'dir_pictures',
  VIDEOS: 'dir_videos',
  MUSIC: 'dir_music',
  PROJECTS: 'dir_projects',
  APPLICATIONS: 'dir_applications',
  SHARED: 'dir_shared',
  TRASH: 'dir_trash',
};

const MAX_VERSIONS_PER_FILE = 5;

function makeId(prefix = 'node') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function extractExt(name = '') {
  const clean = String(name || '').trim();
  const dot = clean.lastIndexOf('.');
  return dot > 0 ? clean.slice(dot + 1).toLowerCase() : '';
}

function inferMimeFromName(name = '', fallback = 'text/plain') {
  const ext = extractExt(name);
  const map = {
    md: 'text/markdown',
    txt: 'text/plain',
    log: 'text/plain',
    html: 'text/html',
    htm: 'text/html',
    css: 'text/css',
    js: 'text/javascript',
    mjs: 'text/javascript',
    ts: 'text/typescript',
    json: 'application/json',
    aetherapp: 'application/json',
    csv: 'text/csv',
    xml: 'application/xml',
    svg: 'image/svg+xml',
    png: 'image/png',
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    webp: 'image/webp',
    gif: 'image/gif',
    pdf: 'application/pdf',
    mp3: 'audio/mpeg',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    m4a: 'audio/mp4',
    mp4: 'video/mp4',
    webm: 'video/webm',
    zip: 'application/zip',
  };
  return map[ext] || fallback;
}

function computeSize(content) {
  if (typeof content === 'string') return content.length;
  if (content instanceof ArrayBuffer) return content.byteLength;
  return 0;
}

async function ensureUniqueNameInFolder(parentId, desiredName, excludeId = null) {
  const siblings = await vfs.listChildren(parentId);
  const lowerSet = new Set(
    siblings.filter((s) => s.id !== excludeId).map((s) => String(s.name || '').toLowerCase())
  );
  if (!lowerSet.has(desiredName.toLowerCase())) return desiredName;
  const dot = desiredName.lastIndexOf('.');
  const base = dot > 0 ? desiredName.slice(0, dot) : desiredName;
  const ext = dot > 0 ? desiredName.slice(dot) : '';
  let n = 2;
  while (lowerSet.has(`${base} (${n})${ext}`.toLowerCase()) && n < 999) {
    n += 1;
  }
  return `${base} (${n})${ext}`;
}

export async function ensureSeededFS() {
  const existing = await dbGet(STORES.FS, ROOT_IDS.ROOT);
  if (existing) {
    // Ensure any newly introduced Phase 4 folders exist without disturbing existing data
    const now = Date.now();
    const requiredDirs = [
      { id: ROOT_IDS.HOME, name: 'Home' },
      { id: ROOT_IDS.DESKTOP, name: 'Desktop' },
      { id: ROOT_IDS.DOCUMENTS, name: 'Documents' },
      { id: ROOT_IDS.DOWNLOADS, name: 'Downloads' },
      { id: ROOT_IDS.PICTURES, name: 'Pictures' },
      { id: ROOT_IDS.VIDEOS, name: 'Videos' },
      { id: ROOT_IDS.MUSIC, name: 'Music' },
      { id: ROOT_IDS.PROJECTS, name: 'Projects' },
      { id: ROOT_IDS.APPLICATIONS, name: 'Applications' },
      { id: ROOT_IDS.SHARED, name: 'Shared' },
      { id: ROOT_IDS.TRASH, name: 'Trash' },
    ];
    for (const d of requiredDirs) {
      if (!(await dbGet(STORES.FS, d.id))) {
        await dbPut(STORES.FS, {
          id: d.id,
          parentId: ROOT_IDS.ROOT,
          name: d.name,
          type: 'folder',
          storageLocation: 'indexeddb://aetheros_db/fs_nodes',
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    return;
  }

  const now = Date.now();
  const baseNodes = [
    { id: ROOT_IDS.ROOT, parentId: null, name: 'Zenith Drive', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.HOME, parentId: ROOT_IDS.ROOT, name: 'Home', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.DESKTOP, parentId: ROOT_IDS.ROOT, name: 'Desktop', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.DOCUMENTS, parentId: ROOT_IDS.ROOT, name: 'Documents', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.DOWNLOADS, parentId: ROOT_IDS.ROOT, name: 'Downloads', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.PICTURES, parentId: ROOT_IDS.ROOT, name: 'Pictures', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.VIDEOS, parentId: ROOT_IDS.ROOT, name: 'Videos', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.MUSIC, parentId: ROOT_IDS.ROOT, name: 'Music', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.PROJECTS, parentId: ROOT_IDS.ROOT, name: 'Projects', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.APPLICATIONS, parentId: ROOT_IDS.ROOT, name: 'Applications', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.SHARED, parentId: ROOT_IDS.ROOT, name: 'Shared', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },
    { id: ROOT_IDS.TRASH, parentId: ROOT_IDS.ROOT, name: 'Trash', type: 'folder', storageLocation: 'indexeddb://aetheros_db/fs_nodes', createdAt: now, updatedAt: now },

    {
      id: 'file_welcome',
      parentId: ROOT_IDS.DOCUMENTS,
      name: 'Welcome to Zenith OS.md',
      type: 'file',
      ext: 'md',
      mime: 'text/markdown',
      storageLocation: 'indexeddb://aetheros_db/fs_nodes',
      versions: [],
      content: `# Welcome to Zenith OS

Zenith OS is a standalone web desktop environment powered by HTML5, CSS3, Vanilla JavaScript, IndexedDB, and localStorage.

## Quick Tips
- Drag any window by its title bar or resize from any edge/corner.
- Drag a window to the left or right edge of the screen to snap side-by-side.
- Press Ctrl+Space (or click the Search icon) for Command Center.
- Press F3 (or click Space 1 in the menu bar) for Mission Control.
- All files, folders, notes, calendar events, and preferences persist locally across reloads!
`,
      size: 486,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'file_shortcuts',
      parentId: ROOT_IDS.DOCUMENTS,
      name: 'Keyboard Shortcuts.txt',
      type: 'file',
      ext: 'txt',
      mime: 'text/plain',
      storageLocation: 'indexeddb://aetheros_db/fs_nodes',
      versions: [],
      content: `Zenith OS Shortcuts\n===================\nCtrl+Space : Command Center\nF3 / Alt+Tab : Mission Control Overview\nAlt+L : Lock Screen\nAlt+W : Close Active Window\nAlt+M : Minimize Active Window\n`,
      size: 188,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'file_config_json',
      parentId: ROOT_IDS.DOCUMENTS,
      name: 'workspace-manifest.json',
      type: 'file',
      ext: 'json',
      mime: 'application/json',
      storageLocation: 'indexeddb://aetheros_db/fs_nodes',
      versions: [],
      content: JSON.stringify({ environment: 'Zenith OS', platformEngine: '27.5', storage: 'IndexedDB + localStorage', responsive: true, cloudflareReady: true }, null, 2),
      size: 160,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'file_pic_aurora',
      parentId: ROOT_IDS.PICTURES,
      name: 'Misty Peaks.jpg',
      type: 'file',
      ext: 'jpg',
      mime: 'image/jpeg',
      thumbnail: './assets/wallpapers/misty-peaks.jpg',
      storageLocation: 'indexeddb://aetheros_db/fs_nodes',
      versions: [],
      content: './assets/wallpapers/misty-peaks.jpg',
      size: 420000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'file_pic_glass',
      parentId: ROOT_IDS.PICTURES,
      name: 'Prism Glass.jpg',
      type: 'file',
      ext: 'jpg',
      mime: 'image/jpeg',
      thumbnail: './assets/wallpapers/prism-glass.jpg',
      storageLocation: 'indexeddb://aetheros_db/fs_nodes',
      versions: [],
      content: './assets/wallpapers/prism-glass.jpg',
      size: 385000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'file_pic_dunes',
      parentId: ROOT_IDS.PICTURES,
      name: 'Amber Horizon.jpg',
      type: 'file',
      ext: 'jpg',
      mime: 'image/jpeg',
      thumbnail: './assets/wallpapers/amber-horizon.jpg',
      storageLocation: 'indexeddb://aetheros_db/fs_nodes',
      versions: [],
      content: './assets/wallpapers/amber-horizon.jpg',
      size: 360000,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'file_demo_html',
      parentId: ROOT_IDS.DOCUMENTS,
      name: 'zenith-showcase.html',
      type: 'file',
      ext: 'html',
      mime: 'text/html',
      storageLocation: 'indexeddb://aetheros_db/fs_nodes',
      versions: [],
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; padding: 28px; background: linear-gradient(135deg, #0f172a, #1e3a8a); color: #f8fafc; }
    .card { max-width: 520px; margin: auto; padding: 24px; border-radius: 16px; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); }
    h1 { margin-top: 0; font-size: 22px; }
    .pill { display: inline-block; padding: 4px 10px; border-radius: 999px; background: #38bdf8; color: #082f49; font-weight: 700; font-size: 12px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="pill">HTML Live Workspace</span>
    <h1>Zenith OS HTML Sandbox</h1>
    <p>Edit this file inside Files' HTML Workspace or Preview to see live updates in real time.</p>
  </div>
</body>
</html>`,
      size: 620,
      createdAt: now,
      updatedAt: now,
    },
  ];

  for (const node of baseNodes) {
    await dbPut(STORES.FS, node);
  }
}

export const vfs = {
  async listAll() {
    return dbGetAll(STORES.FS);
  },

  async getNode(id) {
    if (!id) return null;
    return dbGet(STORES.FS, id);
  },

  async getMetadata(id) {
    const node = await this.getNode(id);
    if (!node) return null;
    const { content, ...meta } = node;
    return {
      ...meta,
      ext: node.ext || extractExt(node.name),
      storageLocation: node.storageLocation || 'indexeddb://aetheros_db/fs_nodes',
      versionCount: Array.isArray(node.versions) ? node.versions.length : 0,
      hasContent: Boolean(content),
    };
  },

  async listChildren(parentId) {
    const all = await this.listAll();
    return all
      .filter((n) => n.parentId === parentId)
      .sort((a, b) => {
        if (a.type !== b.type) return a.type === 'folder' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  },

  async getPath(id) {
    const all = await this.listAll();
    const map = new Map(all.map((n) => [n.id, n]));
    const chain = [];
    let cur = map.get(id);
    const seen = new Set();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      cur = cur.parentId ? map.get(cur.parentId) : null;
    }
    return chain;
  },

  async resolvePathString(pathStr, cwdId = ROOT_IDS.DOCUMENTS) {
    const all = await this.listAll();
    if (!pathStr || pathStr === '.') return all.find((n) => n.id === cwdId) || null;
    if (pathStr === '/') return all.find((n) => n.id === ROOT_IDS.ROOT) || null;

    let currentId = pathStr.startsWith('/') ? ROOT_IDS.ROOT : cwdId;
    const parts = pathStr.split('/').filter(Boolean);

    for (const part of parts) {
      if (part === '.') continue;
      if (part === '..') {
        const cur = all.find((n) => n.id === currentId);
        if (cur && cur.parentId) currentId = cur.parentId;
        continue;
      }
      const match = all.find(
        (n) => n.parentId === currentId && n.name.toLowerCase() === part.toLowerCase()
      );
      if (!match) return null;
      currentId = match.id;
    }
    return all.find((n) => n.id === currentId) || null;
  },

  async createFolder(parentId, name) {
    try {
      const targetParent = parentId || ROOT_IDS.DOCUMENTS;
      const cleanName = await ensureUniqueNameInFolder(targetParent, (name || '').trim() || 'Untitled Folder');
      const now = Date.now();
      const node = {
        id: makeId('dir'),
        parentId: targetParent,
        name: cleanName,
        type: 'folder',
        storageLocation: 'indexeddb://aetheros_db/fs_nodes',
        createdAt: now,
        updatedAt: now,
      };
      await dbPut(STORES.FS, node);
      bus.emit('fs:changed', { parentId: targetParent, id: node.id });
      bus.emit(OS_EVENTS.FILE_CREATED, { id: node.id, name: node.name, type: 'folder', parentId: targetParent }, { source: 'vfs' });
      return node;
    } catch (err) {
      await recordDiagnosticEvent('file_operation_failure', { op: 'createFolder', parentId, name, error: err?.message || String(err) });
      throw err;
    }
  },

  async createFile(parentId, name, content = '', mime = '') {
    try {
      const targetParent = parentId || ROOT_IDS.DOCUMENTS;
      const desired = (name || '').trim() || 'Untitled.txt';
      const cleanName = await ensureUniqueNameInFolder(targetParent, desired);
      const now = Date.now();
      const resolvedMime = mime || inferMimeFromName(cleanName, 'text/plain');
      const node = {
        id: makeId('file'),
        parentId: targetParent,
        name: cleanName,
        type: 'file',
        ext: extractExt(cleanName),
        mime: resolvedMime,
        thumbnail: resolvedMime.startsWith('image/') && typeof content === 'string' && content.length < 350000 ? content : null,
        storageLocation: 'indexeddb://aetheros_db/fs_nodes',
        versions: [],
        content,
        size: computeSize(content),
        createdAt: now,
        updatedAt: now,
      };
      await dbPut(STORES.FS, node);
      bus.emit('fs:changed', { parentId: targetParent, id: node.id });
      bus.emit(OS_EVENTS.FILE_CREATED, { id: node.id, name: node.name, type: 'file', parentId: targetParent }, { source: 'vfs' });
      return node;
    } catch (err) {
      await recordDiagnosticEvent('file_operation_failure', { op: 'createFile', parentId, name, error: err?.message || String(err) });
      throw err;
    }
  },

  async updateFile(id, patch, { saveVersion = true } = {}) {
    try {
      const node = await this.getNode(id);
      if (!node) throw new Error(`File "${id}" not found`);

      const nextVersions = Array.isArray(node.versions) ? [...node.versions] : [];
      if (
        saveVersion &&
        node.type === 'file' &&
        patch.content !== undefined &&
        patch.content !== node.content &&
        typeof node.content === 'string' &&
        node.content.length <= 200000
      ) {
        nextVersions.unshift({
          savedAt: node.updatedAt || Date.now(),
          size: node.size || node.content.length,
          content: node.content,
        });
        if (nextVersions.length > MAX_VERSIONS_PER_FILE) nextVersions.length = MAX_VERSIONS_PER_FILE;
      }

      const nextName = patch.name !== undefined ? String(patch.name).trim() || node.name : node.name;
      const nextMime = patch.mime || (patch.name ? inferMimeFromName(nextName, node.mime) : node.mime);
      const nextContent = patch.content !== undefined ? patch.content : node.content;
      const updated = {
        ...node,
        ...patch,
        name: nextName,
        ext: node.type === 'file' ? extractExt(nextName) : undefined,
        mime: nextMime,
        versions: node.type === 'file' ? nextVersions : undefined,
        storageLocation: node.storageLocation || 'indexeddb://aetheros_db/fs_nodes',
        size: patch.content !== undefined ? computeSize(nextContent) : node.size,
        updatedAt: Date.now(),
      };
      await dbPut(STORES.FS, updated);
      bus.emit('fs:changed', { parentId: updated.parentId, id });
      bus.emit(OS_EVENTS.FILE_MODIFIED, { id: updated.id, name: updated.name, parentId: updated.parentId }, { source: 'vfs' });
      return updated;
    } catch (err) {
      await recordDiagnosticEvent('file_operation_failure', { op: 'updateFile', id, error: err?.message || String(err) });
      throw err;
    }
  },

  async restoreFileVersion(id, versionIndex) {
    const node = await this.getNode(id);
    if (!node || !Array.isArray(node.versions) || !node.versions[versionIndex]) return null;
    const snap = node.versions[versionIndex];
    return this.updateFile(id, { content: snap.content }, { saveVersion: true });
  },

  async rename(id, newName) {
    const clean = (newName || '').trim();
    if (!clean) return null;
    const node = await this.getNode(id);
    if (!node) return null;
    const unique = await ensureUniqueNameInFolder(node.parentId, clean, id);
    return this.updateFile(id, { name: unique }, { saveVersion: false });
  },

  async move(id, targetParentId) {
    try {
      const node = await this.getNode(id);
      if (!node || id === targetParentId || Object.values(ROOT_IDS).includes(id)) return null;
      const targetDir = await this.getNode(targetParentId);
      if (!targetDir || targetDir.type !== 'folder') return null;

      if (node.type === 'folder') {
        const targetChain = await this.getPath(targetParentId);
        if (targetChain.some((ancestor) => ancestor.id === id)) return null;
      }
      const oldParent = node.parentId;
      const nextName = await ensureUniqueNameInFolder(targetParentId, node.name, id);
      const moved = { ...node, parentId: targetParentId, name: nextName, updatedAt: Date.now() };
      await dbPut(STORES.FS, moved);
      bus.emit('fs:changed', { parentId: oldParent });
      bus.emit('fs:changed', { parentId: targetParentId });
      bus.emit(OS_EVENTS.FILE_MODIFIED, { id: moved.id, name: moved.name, parentId: targetParentId, action: 'move' }, { source: 'vfs' });
      return moved;
    } catch (err) {
      await recordDiagnosticEvent('file_operation_failure', { op: 'move', id, targetParentId, error: err?.message || String(err) });
      return null;
    }
  },

  async copy(id, targetParentId) {
    try {
      const node = await this.getNode(id);
      if (!node) return null;
      const now = Date.now();
      const copyName = node.parentId === targetParentId
        ? await ensureUniqueNameInFolder(targetParentId, makeCopyName(node.name))
        : await ensureUniqueNameInFolder(targetParentId, node.name);
      const cloned = {
        ...node,
        id: makeId(node.type === 'folder' ? 'dir' : 'file'),
        parentId: targetParentId,
        name: copyName,
        createdAt: now,
        updatedAt: now,
      };
      await dbPut(STORES.FS, cloned);
      if (node.type === 'folder') {
        const children = await this.listChildren(node.id);
        for (const child of children) {
          await this.copy(child.id, cloned.id);
        }
      }
      bus.emit('fs:changed', { parentId: targetParentId });
      bus.emit(OS_EVENTS.FILE_CREATED, { id: cloned.id, name: cloned.name, parentId: targetParentId, action: 'copy' }, { source: 'vfs' });
      return cloned;
    } catch (err) {
      await recordDiagnosticEvent('file_operation_failure', { op: 'copy', id, targetParentId, error: err?.message || String(err) });
      return null;
    }
  },

  async duplicate(id) {
    const node = await this.getNode(id);
    if (!node || Object.values(ROOT_IDS).includes(id)) return null;
    return this.copy(id, node.parentId);
  },

  async toggleFavorite(id) {
    const node = await this.getNode(id);
    if (!node) return null;
    return this.updateFile(id, { favorite: !node.favorite }, { saveVersion: false });
  },

  async setTags(id, tags) {
    const clean = [...new Set((tags || []).map((t) => String(t).trim()).filter(Boolean))];
    return this.updateFile(id, { tags: clean }, { saveVersion: false });
  },

  async setCollection(id, collection) {
    return this.updateFile(id, { collection: (collection || '').trim() }, { saveVersion: false });
  },

  async touchOpened(id) {
    const node = await this.getNode(id);
    if (!node) return null;
    const updated = {
      ...node,
      openCount: (node.openCount || 0) + 1,
      lastOpenedAt: Date.now(),
    };
    await dbPut(STORES.FS, updated);
    return updated;
  },

  async deleteNode(id, permanent = false) {
    if (Object.values(ROOT_IDS).includes(id)) return false;
    const node = await this.getNode(id);
    if (!node) return false;
    try {
      if (!permanent && node.parentId !== ROOT_IDS.TRASH) {
        await dbPut(STORES.FS, { ...node, previousParentId: node.parentId, parentId: ROOT_IDS.TRASH, updatedAt: Date.now() });
        bus.emit('fs:changed', { parentId: node.parentId });
        bus.emit('fs:changed', { parentId: ROOT_IDS.TRASH });
        bus.emit(OS_EVENTS.FILE_DELETED, { id: node.id, name: node.name, permanent: false }, { source: 'vfs' });
        return true;
      }
      if (node.type === 'folder') {
        const children = await this.listChildren(id);
        for (const child of children) {
          await this.deleteNode(child.id, true);
        }
      }
      await dbDelete(STORES.FS, id);
      bus.emit('fs:changed', { parentId: node.parentId });
      bus.emit(OS_EVENTS.FILE_DELETED, { id: node.id, name: node.name, permanent: true }, { source: 'vfs' });
      return true;
    } catch (err) {
      await recordDiagnosticEvent('file_operation_failure', { op: 'deleteNode', id, permanent, error: err?.message || String(err) });
      return false;
    }
  },

  async restoreFromTrash(id) {
    const node = await this.getNode(id);
    if (!node) return null;
    let target = node.previousParentId || ROOT_IDS.DOCUMENTS;
    const targetFolder = await this.getNode(target);
    if (!targetFolder || targetFolder.type !== 'folder') target = ROOT_IDS.DOCUMENTS;
    const nextName = await ensureUniqueNameInFolder(target, node.name, id);
    const restored = { ...node, parentId: target, name: nextName, updatedAt: Date.now() };
    await dbPut(STORES.FS, restored);
    bus.emit('fs:changed', { parentId: ROOT_IDS.TRASH });
    bus.emit('fs:changed', { parentId: target });
    bus.emit(OS_EVENTS.FILE_MODIFIED, { id: restored.id, name: restored.name, parentId: target, action: 'restore' }, { source: 'vfs' });
    return restored;
  },

  async emptyTrash() {
    const items = await this.listChildren(ROOT_IDS.TRASH);
    for (const item of items) {
      await this.deleteNode(item.id, true);
    }
  },

  async importBrowserFiles(fileList, parentId = ROOT_IDS.DOWNLOADS, { onProgress } = {}) {
    const files = Array.from(fileList || []);
    const total = files.length;
    const imported = [];
    const failed = [];
    for (let idx = 0; idx < total; idx++) {
      const file = files[idx];
      const fileName = file?.name || `file_${idx + 1}`;
      try {
        const progEv = { current: idx, total, name: fileName, importedCount: imported.length, failedCount: failed.length, done: false };
        bus.emit('fs:import-progress', progEv);
        if (typeof onProgress === 'function') {
          onProgress(progEv);
        }
        const isText = (file.type || '').startsWith('text/') || /\.(txt|md|json|csv|js|ts|css|html|htm|svg|xml|yaml|yml|py|kt|java|c|cpp|sh|ini|log|aetherapp|zenithpkg)$/i.test(fileName);
        let content = '';
        if (typeof FileReader !== 'undefined' && file instanceof Blob) {
          content = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result);
            reader.onerror = () => reject(reader.error || new Error('File read error'));
            if (isText) reader.readAsText(file);
            else reader.readAsDataURL(file);
          });
        } else if (isText && typeof file?.text === 'function') {
          content = await file.text();
        } else if (typeof file?.arrayBuffer === 'function') {
          const buf = await file.arrayBuffer();
          const b64 = bytesToBase64(new Uint8Array(buf));
          content = `data:${file.type || inferMimeFromName(fileName, 'application/octet-stream')};base64,${b64}`;
        } else if (typeof file?.content === 'string') {
          content = file.content;
        } else {
          throw new Error('Unsupported file object');
        }
        const node = await this.createFile(parentId, fileName, content, file.type || inferMimeFromName(fileName, isText ? 'text/plain' : 'application/octet-stream'));
        imported.push(node);
        bus.emit(OS_EVENTS.FILE_IMPORTED, { id: node.id, name: node.name, parentId }, { source: 'vfs' });
      } catch (err) {
        failed.push({ name: fileName, error: err?.message || String(err) });
        await recordDiagnosticEvent('file_operation_failure', { op: 'importBrowserFiles', name: fileName, error: err?.message || String(err) });
      }
    }
    const doneEv = { current: total, total, name: '', importedCount: imported.length, failedCount: failed.length, done: true, failed };
    bus.emit('fs:import-progress', doneEv);
    if (typeof onProgress === 'function') {
      onProgress(doneEv);
    }
    imported.failed = failed;
    return imported;
  },

  async importViaFileSystemPicker(parentId = ROOT_IDS.DOCUMENTS) {
    if (typeof window.showOpenFilePicker !== 'function') {
      return { supported: false, imported: [] };
    }
    const handles = await window.showOpenFilePicker({ multiple: true });
    const files = [];
    for (const h of handles) {
      files.push(await h.getFile());
    }
    const imported = await this.importBrowserFiles(files, parentId);
    return { supported: true, imported };
  },

  async importDirectoryViaPicker(parentId = ROOT_IDS.DOCUMENTS) {
    if (typeof window.showDirectoryPicker !== 'function') {
      return { supported: false, importedCount: 0 };
    }
    const dirHandle = await window.showDirectoryPicker();
    let count = 0;
    async function walk(handle, targetParent) {
      const folder = await vfs.createFolder(targetParent, handle.name);
      for await (const entry of handle.values()) {
        if (entry.kind === 'file') {
          const f = await entry.getFile();
          if (f.size <= 4 * 1024 * 1024) {
            await vfs.importBrowserFiles([f], folder.id);
            count += 1;
          }
        } else if (entry.kind === 'directory' && count < 80) {
          await walk(entry, folder.id);
        }
      }
    }
    await walk(dirHandle, parentId);
    return { supported: true, importedCount: count };
  },

  getOpenWithOptions(node, preferredAppId = null) {
    if (!node || node.type === 'folder') return [];
    const name = (node.name || '').toLowerCase();
    const mime = (node.mime || '').toLowerCase();
    const ext = extractExt(name);
    let options = null;

    if (mime === 'application/zip' || /\.zip$/.test(name)) {
      options = [
        { appId: 'archive', label: 'Archive Utility (Inspect & Extract)', context: { nodeId: node.id } },
        { appId: 'preview', label: 'Preview (Summary)', context: { nodeId: node.id } },
      ];
    } else if (mime === 'text/html' || /\.html?$/.test(name)) {
      options = [
        { appId: 'finder', label: 'HTML Preview & Workspace', context: { htmlPreviewNodeId: node.id } },
        { appId: 'preview', label: 'Preview (Rendered HTML)', context: { nodeId: node.id } },
        { appId: 'code', label: 'Code (HTML Source)', context: { nodeId: node.id } },
        { appId: 'browser', label: 'Compass Browser (New Tab)', context: { vfsNodeId: node.id } },
        { appId: 'textedit', label: 'TextEdit', context: { nodeId: node.id } },
      ];
    } else if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|svg)$/.test(name)) {
      options = [
        { appId: 'preview', label: 'Preview', context: { nodeId: node.id } },
        { appId: 'photos', label: 'Photos', context: { nodeId: node.id } },
        { appId: 'sketchpad', label: 'Paint Studio (Edit Canvas)', context: { nodeId: node.id } },
        { appId: 'moviestudio', label: 'Movie Studio (Add Clip)', context: { addNodeId: node.id } },
        { appId: 'settings', label: 'Set as Desktop Wallpaper', context: { wallpaperNodeId: node.id, tab: 'wallpaper' } },
      ];
    } else if (mime === 'application/pdf' || /\.pdf$/.test(name)) {
      options = [
        { appId: 'preview', label: 'Preview (PDF)', context: { nodeId: node.id } },
        { appId: 'books', label: 'Books', context: { nodeId: node.id } },
      ];
    } else if (mime.startsWith('audio/') || mime.startsWith('video/') || /\.(mp3|wav|ogg|m4a|mp4|webm)$/.test(name)) {
      options = [
        { appId: 'player', label: 'Media Player', context: { nodeId: node.id } },
        ...(mime.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|webm)$/.test(name)
          ? [{ appId: 'music', label: 'Music Library', context: { nodeId: node.id } }]
          : []),
      ];
    } else if (/\.csv$/.test(name) || mime === 'text/csv') {
      options = [
        { appId: 'sheets', label: 'Sheets', context: { nodeId: node.id } },
        { appId: 'preview', label: 'Preview', context: { nodeId: node.id } },
        { appId: 'code', label: 'Code', context: { nodeId: node.id } },
        { appId: 'textedit', label: 'TextEdit', context: { nodeId: node.id } },
      ];
    } else if (/\.json$/i.test(name) || mime === 'application/json') {
      options = [
        { appId: 'preview', label: 'Preview (JSON Viewer)', context: { nodeId: node.id } },
        { appId: 'code', label: 'Code (JSON Editor)', context: { nodeId: node.id } },
        { appId: 'textedit', label: 'TextEdit', context: { nodeId: node.id } },
      ];
    } else if (/\.md$/i.test(name) || mime === 'text/markdown') {
      options = [
        { appId: 'preview', label: 'Preview (Markdown)', context: { nodeId: node.id } },
        { appId: 'writer', label: 'Writer', context: { nodeId: node.id } },
        { appId: 'code', label: 'Code', context: { nodeId: node.id } },
        { appId: 'textedit', label: 'TextEdit', context: { nodeId: node.id } },
      ];
    } else if (/\.(js|ts|css|xml|yaml|yml|py|kt|java|c|cpp|sh)$/.test(name)) {
      options = [
        { appId: 'code', label: 'Code', context: { nodeId: node.id } },
        { appId: 'preview', label: 'Preview', context: { nodeId: node.id } },
        { appId: 'textedit', label: 'TextEdit', context: { nodeId: node.id } },
      ];
    } else if (mime.startsWith('text/') || /\.(txt|log|ini|conf)$/.test(name)) {
      options = [
        { appId: 'textedit', label: 'TextEdit', context: { nodeId: node.id } },
        { appId: 'writer', label: 'Writer', context: { nodeId: node.id } },
        { appId: 'notes', label: 'Import into Notes', context: { importNodeId: node.id } },
        { appId: 'translate', label: 'Translate Content', context: { nodeId: node.id } },
        { appId: 'code', label: 'Code', context: { nodeId: node.id } },
      ];
    } else {
      options = [
        { appId: 'preview', label: 'Preview (Fallback Inspector)', context: { nodeId: node.id } },
        { appId: 'textedit', label: 'TextEdit (Open as Plain Text)', context: { nodeId: node.id } },
      ];
    }

    const pref = preferredAppId || (ext ? sysState?.prefs?.defaultAppsByExt?.[ext] : null);
    if (pref) {
      const idx = options.findIndex((o) => o.appId === pref);
      if (idx > 0) {
        const [picked] = options.splice(idx, 1);
        options.unshift(picked);
      }
    }
    return options;
  },

  getDefaultAppForNode(node, preferredAppId = null) {
    return this.getOpenWithOptions(node, preferredAppId)[0] || null;
  },

  async downloadNode(node) {
    if (!node || node.type !== 'file') return;
    const content = node.content || '';

    if (window.AetherNative && typeof window.AetherNative.saveFile === 'function') {
      try {
        let base64 = '';
        if (content.startsWith('data:')) {
          base64 = content.split(',')[1] || '';
        } else if (content.startsWith('./') || content.startsWith('http')) {
          const resp = await fetch(content);
          const blob = await resp.blob();
          base64 = await blobToBase64(blob);
        } else {
          const bytes = new TextEncoder().encode(content);
          base64 = bytesToBase64(bytes);
        }
        window.AetherNative.saveFile(node.name, base64);
        bus.emit(OS_EVENTS.FILE_EXPORTED, { id: node.id, name: node.name, via: 'native' }, { source: 'vfs' });
        return;
      } catch (e) {
        console.warn('Native save fallback failed, using browser download', e);
      }
    }

    const a = document.createElement('a');
    if (content.startsWith('data:') || content.startsWith('./') || content.startsWith('http')) {
      a.href = content;
    } else {
      const blob = new Blob([content], { type: node.mime || 'text/plain' });
      a.href = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    }
    a.download = node.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    bus.emit(OS_EVENTS.FILE_EXPORTED, { id: node.id, name: node.name, via: 'browser' }, { source: 'vfs' });
  },
};

function makeCopyName(name) {
  const dot = name.lastIndexOf('.');
  if (dot > 0) {
    return `${name.slice(0, dot)} Copy${name.slice(dot)}`;
  }
  return `${name} Copy`;
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function blobToBase64(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve((reader.result || '').split(',')[1] || '');
    reader.readAsDataURL(blob);
  });
}
