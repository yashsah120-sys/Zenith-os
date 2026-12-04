/**
 * Zenith OS System API & AppContext Factory
 * Provides a consistent, permission-enforced, sandbox-aware OS API to applications.
 */

import { bus, OS_EVENTS } from './events.js';
import { vfs, ROOT_IDS } from './fs.js';
import { createAppStorage, recordDiagnosticEvent } from './storage.js';
import { dialogService } from './dialogs.js';
import { permissions, TRUST_TIERS } from './permissions.js';
import { sysState } from './state.js';
import { copyTextEverywhere, getClipboardHistory } from './clipboard.js';
import { openHandoffSheet } from './interconnect.js';

let hostHooks = {
  wm: null,
  resolveApp: null,
  launchApp: null,
  minimizingAll: null,
};

export function configureSystemApiHooks(hooks = {}) {
  hostHooks = { ...hostHooks, ...hooks };
}

function makeFileRef(node) {
  if (!node) return null;
  return {
    id: node.id,
    name: node.name,
    parentId: node.parentId,
    type: node.type,
    mime: node.mime || '',
    ext: node.ext || '',
    size: node.size || 0,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    storageLocation: node.storageLocation || 'indexeddb://aetheros_db/fs_nodes',
  };
}

export function createAppContext({ manifest, instanceId, winObj, getLifecycleState }) {
  const appId = manifest.id;
  const trustTier = manifest.trustTier || TRUST_TIERS.BUILTIN;
  const appStorage = createAppStorage(appId, manifest.dataSchemaVersion || 1);
  const settingsStorage = createAppStorage(`__settings_${appId}`, 1);

  const timers = new Set();
  const intervals = new Set();
  const objectUrls = new Set();
  const domCleanups = new Set();
  const tempNodeIds = new Set();
  let lastImageClipboard = null;

  let dirty = false;
  let dirtyReason = '';
  let recoveryDraft = null;
  let beforeCloseHandler = null;
  let suspendHandler = null;
  let resumeHandler = null;
  let registeredSettingsSchema = [];

  const scopedEvents = bus.forSource(appId, {
    canSubscribeSensitive: (evt) => {
      if (trustTier === TRUST_TIERS.CORE) return true;
      if (evt.startsWith('clipboard:')) return permissions.has(appId, 'clipboard');
      return false;
    },
  });

  const canControlWindow = (targetWinId) => {
    if (!targetWinId || targetWinId === winObj?.id) return true;
    return trustTier === TRUST_TIERS.CORE;
  };

  // --- 3.1 Window API ---
  const windowApi = {
    getInfo: () =>
      winObj
        ? {
            id: winObj.id,
            appId: winObj.appId,
            title: winObj.title,
            bounds: { ...winObj.bounds },
            minimized: winObj.minimized,
            maximized: winObj.maximized,
            fullscreen: winObj.fullscreen,
            space: winObj.space,
          }
        : null,
    open: (targetAppId = appId, context = null) => {
      if (targetAppId !== appId && trustTier !== TRUST_TIERS.CORE && !permissions.has(appId, 'ipc.share')) {
        throw new Error(`Permission denied: "${appId}" needs "ipc.share" to open other windows.`);
      }
      return hostHooks.launchApp?.(targetAppId, context);
    },
    close: (targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot close unrelated window "${targetWinId}".`);
      }
      return hostHooks.wm?.close(targetWinId);
    },
    minimize: (targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot minimize unrelated window.`);
      }
      return hostHooks.wm?.minimize(targetWinId);
    },
    maximize: (targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot maximize unrelated window.`);
      }
      const w = hostHooks.wm?.windows?.get(targetWinId);
      if (w && !w.maximized) return hostHooks.wm.toggleMaximize(targetWinId);
    },
    restore: (targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot restore unrelated window.`);
      }
      const w = hostHooks.wm?.windows?.get(targetWinId);
      if (w?.minimized) return hostHooks.wm.restore(targetWinId);
      if (w?.maximized) return hostHooks.wm.toggleMaximize(targetWinId);
    },
    resize: (width, height, targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot resize unrelated window.`);
      }
      const w = hostHooks.wm?.windows?.get(targetWinId);
      if (!w) return;
      hostHooks.wm.applyBounds(w, {
        ...w.bounds,
        width: Math.max(w.minWidth || 280, Number(width) || w.bounds.width),
        height: Math.max(w.minHeight || 220, Number(height) || w.bounds.height),
      });
      hostHooks.wm.clampAllToViewport();
    },
    move: (left, top, targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot move unrelated window.`);
      }
      const w = hostHooks.wm?.windows?.get(targetWinId);
      if (!w) return;
      hostHooks.wm.applyBounds(w, {
        ...w.bounds,
        left: Number(left) ?? w.bounds.left,
        top: Number(top) ?? w.bounds.top,
      });
      bus.emit(OS_EVENTS.WINDOW_MOVED, { windowId: w.id, appId: w.appId, bounds: { ...w.bounds } }, { source: appId });
      hostHooks.wm.clampAllToViewport();
    },
    focus: (targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot focus unrelated window.`);
      }
      return hostHooks.wm?.focus(targetWinId);
    },
    requestFullscreen: (targetWinId = winObj?.id) => {
      if (!canControlWindow(targetWinId)) {
        throw new Error(`Ownership denied: "${appId}" cannot toggle fullscreen on unrelated window.`);
      }
      return hostHooks.wm?.toggleFullscreen(targetWinId);
    },
    setTitle: (title) => {
      if (winObj && typeof winObj.setTitle === 'function') {
        winObj.setTitle(String(title ?? manifest.name));
      }
    },
    openDialog: (opts) => dialogService.alert(opts),
    openModal: (opts) => dialogService.confirm(opts),
  };

  // --- 3.2 Filesystem API ---
  const fsApi = {
    ROOT_IDS,
    async selectFile(opts = {}) {
      await permissions.assertOrRequest(appId, 'fs.read', 'Select a file from Zenith Drive');
      const node = await dialogService.selectFile(opts);
      return node ? { ok: true, data: node, ref: makeFileRef(node) } : { ok: false, cancelled: true, data: null };
    },
    async openFile(nodeId) {
      await permissions.assertOrRequest(appId, 'fs.read', 'Open a file from Zenith Drive');
      try {
        const node = await vfs.getNode(nodeId);
        if (!node) return { ok: false, error: 'File not found' };
        await vfs.touchOpened(node.id);
        return { ok: true, data: node, ref: makeFileRef(node) };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },
    async readFile(nodeId) {
      return this.openFile(nodeId);
    },
    async createFolder(parentId, name) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Create a folder on Zenith Drive');
      try {
        const folder = await vfs.createFolder(parentId, name);
        return { ok: true, data: folder, ref: makeFileRef(folder) };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },
    async createFile(parentId, name, content = '', mime = '') {
      await permissions.assertOrRequest(appId, 'fs.write', 'Create a file on Zenith Drive');
      try {
        const node = await vfs.createFile(parentId, name, content, mime);
        return { ok: true, data: node, ref: makeFileRef(node) };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },
    async writeFile(nodeId, content, patch = {}) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Save changes to a file on Zenith Drive');
      try {
        const updated = await vfs.updateFile(nodeId, { ...patch, content });
        return { ok: true, data: updated, ref: makeFileRef(updated) };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    },
    async saveFile(nodeOrId, content, defaultName = 'untitled.txt', defaultFolderId = ROOT_IDS.DOCUMENTS) {
      if (nodeOrId) {
        const id = typeof nodeOrId === 'string' ? nodeOrId : nodeOrId.id;
        return this.writeFile(id, content);
      }
      return this.saveAs(content, { defaultName, defaultFolderId });
    },
    async saveAs(content, { defaultName = 'untitled.txt', defaultFolderId = ROOT_IDS.DOCUMENTS, mime = '' } = {}) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Save file to Zenith Drive');
      const choice = await dialogService.saveAs({ defaultName, defaultFolderId });
      if (!choice) return { ok: false, cancelled: true };
      return this.createFile(choice.parentId, choice.name, content, mime);
    },
    async rename(nodeId, newName) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Rename a file on Zenith Drive');
      const updated = await vfs.rename(nodeId, newName);
      return updated ? { ok: true, data: updated, ref: makeFileRef(updated) } : { ok: false, error: 'Rename failed' };
    },
    async move(nodeId, targetParentId) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Move a file on Zenith Drive');
      const moved = await vfs.move(nodeId, targetParentId);
      return moved ? { ok: true, data: moved, ref: makeFileRef(moved) } : { ok: false, error: 'Move failed' };
    },
    async copy(nodeId, targetParentId) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Copy a file on Zenith Drive');
      const copied = await vfs.copy(nodeId, targetParentId);
      return copied ? { ok: true, data: copied, ref: makeFileRef(copied) } : { ok: false, error: 'Copy failed' };
    },
    async deleteFile(nodeId, permanent = false) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Delete a file on Zenith Drive');
      const ok = await vfs.deleteNode(nodeId, permanent);
      return { ok: Boolean(ok), error: ok ? null : 'Delete failed or protected folder' };
    },
    async restoreFile(nodeId) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Restore a file from Trash');
      const restored = await vfs.restoreFromTrash(nodeId);
      return restored ? { ok: true, data: restored, ref: makeFileRef(restored) } : { ok: false, error: 'Restore failed' };
    },
    async importFiles(fileList, parentId = ROOT_IDS.DOWNLOADS) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Import external files into Zenith Drive');
      const list = await vfs.importBrowserFiles(fileList, parentId);
      return { ok: true, data: list, refs: list.map(makeFileRef) };
    },
    async exportFile(nodeId) {
      return this.downloadFile(nodeId);
    },
    async downloadFile(nodeId) {
      await permissions.assertOrRequest(appId, 'fs.read', 'Download a file from Zenith Drive');
      const node = await vfs.getNode(nodeId);
      if (!node) return { ok: false, error: 'File not found' };
      await vfs.downloadNode(node);
      return { ok: true, ref: makeFileRef(node) };
    },
    async getMetadata(nodeId) {
      await permissions.assertOrRequest(appId, 'fs.read', 'Read file metadata');
      return vfs.getMetadata(nodeId);
    },
    async restoreVersion(nodeId, versionIndex) {
      await permissions.assertOrRequest(appId, 'fs.write', 'Restore an earlier file version');
      const updated = await vfs.restoreFileVersion(nodeId, versionIndex);
      return updated ? { ok: true, data: updated, ref: makeFileRef(updated) } : { ok: false, error: 'Version not found' };
    },
  };

  // --- 3.3 Notification API ---
  const notificationsApi = {
    async create(title, body, opts = {}) {
      await permissions.assertOrRequest(appId, 'notifications', 'Send a notification to Notification Center');
      return sysState.pushNotification(title, body, { ...opts, appId });
    },
    async update(id, patch = {}) {
      await permissions.assertOrRequest(appId, 'notifications', 'Update notification');
      return sysState.updateNotification?.(id, patch);
    },
    async dismiss(id) {
      await permissions.assertOrRequest(appId, 'notifications', 'Dismiss notification');
      return sysState.dismissNotification(id);
    },
    navigate(targetAppId = appId, context = null) {
      return navigationApi.openApp(targetAppId, context);
    },
  };

  // --- 3.4 Settings API ---
  const settingsApi = {
    register(schemaArray = []) {
      registeredSettingsSchema = Array.isArray(schemaArray) ? schemaArray : [];
      return registeredSettingsSchema;
    },
    getRegisteredSchema: () => [...registeredSettingsSchema],
    async get(key, fallback = null) {
      await permissions.assertOrRequest(appId, 'storage.app', 'Read application settings');
      return settingsStorage.get(key, fallback);
    },
    async set(key, value) {
      await permissions.assertOrRequest(appId, 'storage.app', 'Save application settings');
      const saved = await settingsStorage.set(key, value);
      bus.emit(OS_EVENTS.SETTINGS_CHANGED, { appId, key, value }, { source: appId });
      return saved;
    },
    async getAll() {
      await permissions.assertOrRequest(appId, 'storage.app', 'Read application settings');
      const keys = await settingsStorage.keys();
      const out = {};
      for (const k of keys) out[k] = await settingsStorage.get(k);
      return out;
    },
    openAppSettings: () => {
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'privacy', highlightAppId: appId } });
    },
    openSystemSettings: (tab = 'appearance') => {
      bus.emit('app:launch', { appId: 'settings', context: { tab } });
    },
    onChange(fn) {
      return scopedEvents.on(OS_EVENTS.SETTINGS_CHANGED, (payload) => {
        if (!payload?.appId || payload.appId === appId) fn(payload);
      });
    },
  };

  // --- 3.5 Clipboard API ---
  const clipboardApi = {
    async copyText(text, sourceLabel = manifest.name) {
      await permissions.assertOrRequest(appId, 'clipboard', 'Copy text to Zenith Clipboard');
      return copyTextEverywhere(String(text ?? ''), sourceLabel);
    },
    async pasteText() {
      await permissions.assertOrRequest(appId, 'clipboard', 'Read text from Zenith Clipboard');
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
          const txt = await navigator.clipboard.readText();
          if (txt) return { ok: true, text: txt, via: 'browser' };
        }
      } catch {}
      const hist = await getClipboardHistory();
      const top = hist.find((h) => !h.sensitive);
      return top ? { ok: true, text: top.text, via: 'zenith-history' } : { ok: false, text: '', error: 'Clipboard unavailable or empty' };
    },
    async copyImage(dataUrl, label = manifest.name) {
      await permissions.assertOrRequest(appId, 'clipboard', 'Copy image data to Clipboard');
      lastImageClipboard = { dataUrl, label, copiedAt: Date.now() };
      sysState.sharedImageClipboard = lastImageClipboard;
      let nativeOk = false;
      try {
        if (typeof navigator !== 'undefined' && navigator.clipboard?.write && typeof ClipboardItem !== 'undefined' && String(dataUrl).startsWith('data:image/')) {
          const res = await fetch(dataUrl);
          const blob = await res.blob();
          await navigator.clipboard.write([new ClipboardItem({ [blob.type]: blob })]);
          nativeOk = true;
        }
      } catch {}
      return { ok: true, nativeClipboardWritten: nativeOk };
    },
    async pasteImage() {
      await permissions.assertOrRequest(appId, 'clipboard', 'Paste image data from Clipboard');
      return sysState.sharedImageClipboard || lastImageClipboard || null;
    },
    async share(payload = {}) {
      await permissions.assertOrRequest(appId, 'ipc.share', 'Share content with another Zenith OS application');
      return openHandoffSheet({ sourceApp: appId, ...payload });
    },
    async getHistory() {
      await permissions.assertOrRequest(appId, 'clipboard', 'Inspect Zenith Clipboard history');
      const items = await getClipboardHistory();
      return items.filter((it) => !it.sensitive);
    },
  };

  // --- 3.7 Navigation API ---
  const navigationApi = {
    async openApp(targetAppId, context = null) {
      if (targetAppId !== appId) {
        await permissions.assertOrRequest(appId, 'ipc.share', `Launch application "${targetAppId}"`);
      }
      const def = hostHooks.resolveApp ? await hostHooks.resolveApp(targetAppId) : null;
      if (!def) {
        await recordDiagnosticEvent('navigation_failure', { sourceApp: appId, targetAppId, reason: 'not_found' });
        return { ok: false, error: `Unregistered application "${targetAppId}"` };
      }
      bus.emit('app:launch', { appId: targetAppId, context }, { source: appId });
      return { ok: true };
    },
    openRoute(targetAppId, route, extraContext = {}) {
      return this.openApp(targetAppId, { ...extraContext, route, tab: route });
    },
    async openFile(nodeId, preferredAppId = null) {
      await permissions.assertOrRequest(appId, 'fs.read', 'Open file in compatible app');
      const node = await vfs.getNode(nodeId);
      if (!node) return { ok: false, error: 'File not found' };
      const opts = vfs.getOpenWithOptions(node);
      const chosen = preferredAppId
        ? opts.find((o) => o.appId === preferredAppId) || { appId: preferredAppId, context: { nodeId } }
        : opts[0] || { appId: 'preview', context: { nodeId } };
      return this.openApp(chosen.appId, chosen.context);
    },
    openSettings(tab = 'appearance') {
      return this.openApp('settings', { tab });
    },
    showDesktop() {
      if (hostHooks.wm) {
        for (const w of hostHooks.wm.getAllWindows()) {
          if (!w.minimized) hostHooks.wm.minimize(w.id);
        }
      }
      return { ok: true };
    },
    openNewWindow(targetAppId = appId, context = null) {
      return this.openApp(targetAppId, { ...context, forceNewWindow: true });
    },
  };

  return {
    appId,
    instanceId,
    manifest,
    trustTier,
    get state() {
      return typeof getLifecycleState === 'function' ? getLifecycleState() : 'running';
    },
    permissions: {
      has: (p) => permissions.has(appId, p),
      request: (p, reason) => permissions.requestPermission(appId, p, { reason, promptUser: true }),
      list: () => permissions.getAppPermissionsSummary(appId),
    },
    storage: {
      get: async (k, fb) => {
        await permissions.assertOrRequest(appId, 'storage.app', 'Read application data');
        return appStorage.get(k, fb);
      },
      set: async (k, v) => {
        await permissions.assertOrRequest(appId, 'storage.app', 'Write application data');
        return appStorage.set(k, v);
      },
      remove: async (k) => {
        await permissions.assertOrRequest(appId, 'storage.app', 'Delete application data');
        return appStorage.remove(k);
      },
      keys: () => appStorage.keys(),
      migrate: (k, ver, fn, val) => appStorage.migrate(k, ver, fn, val),
      exportData: () => appStorage.exportNamespace(),
    },
    api: {
      window: windowApi,
      fs: fsApi,
      notifications: notificationsApi,
      settings: settingsApi,
      clipboard: clipboardApi,
      dialogs: dialogService,
      navigation: navigationApi,
      events: scopedEvents,
    },
    setTimeout: (fn, ms) => {
      const id = setTimeout(() => {
        timers.delete(id);
        try {
          fn();
        } catch (err) {
          recordDiagnosticEvent('app_timer_error', { appId, error: err?.message || String(err) });
          console.error(`[${appId}:timer]`, err);
        }
      }, ms);
      timers.add(id);
      return id;
    },
    clearTimeout: (id) => {
      timers.delete(id);
      clearTimeout(id);
    },
    setInterval: (fn, ms) => {
      const id = setInterval(() => {
        try {
          fn();
        } catch (err) {
          recordDiagnosticEvent('app_interval_error', { appId, error: err?.message || String(err) });
          console.error(`[${appId}:interval]`, err);
        }
      }, ms);
      intervals.add(id);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
      clearInterval(id);
    },
    trackObjectUrl: (url) => {
      if (url) objectUrls.add(url);
      return url;
    },
    trackTempNode: (nodeId) => {
      if (nodeId) tempNodeIds.add(nodeId);
    },
    addCleanup: (fn) => {
      if (typeof fn === 'function') domCleanups.add(fn);
    },
    setDirty: (isDirty, reason = '') => {
      dirty = Boolean(isDirty);
      dirtyReason = reason || '';
    },
    isDirty: () => dirty,
    getDirtyReason: () => dirtyReason,
    setRecoveryDraft: (snapshot) => {
      recoveryDraft = snapshot;
    },
    getRecoveryDraft: () => recoveryDraft,
    onBeforeClose: (fn) => {
      beforeCloseHandler = fn;
    },
    onSuspend: (fn) => {
      suspendHandler = fn;
    },
    onResume: (fn) => {
      resumeHandler = fn;
    },
    async checkCanClose() {
      if (typeof beforeCloseHandler === 'function') {
        const allowed = await beforeCloseHandler();
        if (allowed === false) return false;
      }
      if (dirty) {
        const res = await dialogService.unsavedChanges({
          title: `Close ${manifest.name}?`,
          itemName: winObj?.title || manifest.name,
          reason: dirtyReason || `"${winObj?.title || manifest.name}" has unsaved changes.`,
        });
        return res === 'discard';
      }
      return true;
    },
    async suspend() {
      if (dirty) return { ok: false, reason: 'unsaved_changes' };
      if (typeof suspendHandler === 'function') {
        await suspendHandler();
      }
      return { ok: true };
    },
    async resume() {
      if (typeof resumeHandler === 'function') {
        await resumeHandler();
      }
      return { ok: true };
    },
    getResourceStats: () => ({
      timers: timers.size,
      intervals: intervals.size,
      objectUrls: objectUrls.size,
      cleanups: domCleanups.size,
      tempFiles: tempNodeIds.size,
      dirty,
    }),
    dispose() {
      for (const id of timers) clearTimeout(id);
      for (const id of intervals) clearInterval(id);
      timers.clear();
      intervals.clear();
      for (const u of objectUrls) {
        try { URL.revokeObjectURL(u); } catch {}
      }
      objectUrls.clear();
      for (const fn of domCleanups) {
        try { fn(); } catch {}
      }
      domCleanups.clear();
      for (const tid of tempNodeIds) {
        vfs.deleteNode(tid, true).catch(() => {});
      }
      tempNodeIds.clear();
      scopedEvents.cleanupAll();
    },
  };
}
