import {
  STORES,
  dbGetAll,
  dbPut,
  dbDelete,
  prefsStorage,
  getStoreStats,
} from './storage.js';
import { bus } from './events.js';
import { sysState } from './state.js';
import { cloudTransport } from './cloud-transport.js';
import { getEncryptedVaultExport, applySyncedVaultSnapshot } from '../apps/passwords.js';

const DEVICE_ID_KEY = 'zenith_device_id_v1';
const DEVICE_NAME_KEY = 'zenith_device_name_v1';
const SYNC_PREFS_KEY = 'zenith_sync_config_v1';
const SYNC_BASELINES_KEY = 'zenith_sync_baselines_v1';
const SYNC_VERSIONS_KEY = 'zenith_sync_versions_v1';
const SYNC_QUEUE_KEY = 'zenith_sync_pending_queue_v1';

export const DEFAULT_SELECTIVE_SYNC = {
  personalization: true,
  apps: true,
  notesCalendar: true,
  browserData: true,
  includeBrowserHistory: false,
  vfs: true,
  vault: true,
  settings: true,
};

function generateDeviceId() {
  return `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function detectPlatformLabel() {
  if (typeof window !== 'undefined' && typeof window.AetherNative?.syncPullAll === 'function') {
    return 'Android App';
  }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  if (/Android/i.test(ua)) return 'Android Browser';
  if (/iPhone|iPad/i.test(ua)) return 'iOS Browser';
  if (/Mac/i.test(ua)) return 'Mac Browser';
  if (/Windows/i.test(ua)) return 'Windows Web';
  if (/Linux/i.test(ua)) return 'Linux Web';
  return 'Web Desktop';
}

function stableStringify(obj) {
  if (obj === null || typeof obj !== 'object') return JSON.stringify(obj);
  if (Array.isArray(obj)) return `[${obj.map(stableStringify).join(',')}]`;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text || ''));
  const Subtle = globalThis.crypto?.subtle;
  if (Subtle) {
    const hashBuf = await Subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Deterministic fallback hash only if crypto.subtle unavailable
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) {
    h ^= data[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv_${(h >>> 0).toString(16)}`;
}

async function replaceStoreRecords(storeName, records, { filterFn = null } = {}) {
  const existing = await dbGetAll(storeName);
  const incomingIds = new Set();
  for (const rec of records || []) {
    if (!rec || typeof rec !== 'object' || !rec.id) continue;
    if (filterFn && !filterFn(rec)) continue;
    incomingIds.add(rec.id);
    await dbPut(storeName, rec);
  }
  for (const old of existing) {
    if (filterFn && !filterFn(old)) continue;
    if (!incomingIds.has(old.id)) {
      await dbDelete(storeName, old.id);
    }
  }
}

class SyncEngine {
  constructor() {
    this.deviceId = prefsStorage.get(DEVICE_ID_KEY, null) || generateDeviceId();
    prefsStorage.set(DEVICE_ID_KEY, this.deviceId);
    this.deviceName = prefsStorage.get(DEVICE_NAME_KEY, null) || detectPlatformLabel();
    prefsStorage.set(DEVICE_NAME_KEY, this.deviceName);
    this.platform = detectPlatformLabel();

    const savedCfg = prefsStorage.get(SYNC_PREFS_KEY, {});
    this.config = {
      paused: Boolean(savedCfg.paused),
      autoSync: savedCfg.autoSync !== false,
      syncEpoch: Number(savedCfg.syncEpoch || 1),
      lastSyncAt: Number(savedCfg.lastSyncAt || 0),
      selectiveSync: { ...DEFAULT_SELECTIVE_SYNC, ...(savedCfg.selectiveSync || {}) },
    };

    this.baselines = prefsStorage.get(SYNC_BASELINES_KEY, {}) || {};
    this.versions = prefsStorage.get(SYNC_VERSIONS_KEY, {}) || {};
    this.pendingQueue = Array.isArray(prefsStorage.get(SYNC_QUEUE_KEY, [])) ? prefsStorage.get(SYNC_QUEUE_KEY, []) : [];
    this.status = this.config.paused ? 'paused' : 'idle'; // idle | syncing | paused | offline | error | conflict | revoked
    this.lastError = '';
    this.lastSummary = '';
    this.devices = [];
    this.conflicts = [];
    this.history = [];
    this.activePairing = null;
    this._syncInFlight = null;
    this._debounceTimer = null;
    this._bgTimer = null;
    this._isApplyingRemote = false;
  }

  _savePendingQueue() {
    prefsStorage.set(SYNC_QUEUE_KEY, this.pendingQueue);
    bus.emit('sync:state-changed', this.getStateSummary());
  }

  enqueueOfflineChange(category = 'workspace', reason = 'local-edit') {
    const cleanCat = String(category || 'workspace').trim() || 'workspace';
    const existing = this.pendingQueue.find((q) => q.category === cleanCat);
    if (existing) {
      existing.updatedAt = Date.now();
      existing.reason = reason;
    } else {
      this.pendingQueue.push({ category: cleanCat, reason, queuedAt: Date.now(), updatedAt: Date.now() });
    }
    this._savePendingQueue();
  }

  getPendingQueue() {
    return [...this.pendingQueue];
  }

  clearPendingQueue() {
    this.pendingQueue = [];
    this._savePendingQueue();
  }

  _saveConfig() {
    prefsStorage.set(SYNC_PREFS_KEY, this.config);
    bus.emit('sync:state-changed', this.getStateSummary());
  }

  _saveBaselines() {
    prefsStorage.set(SYNC_BASELINES_KEY, this.baselines);
  }

  _saveVersions() {
    prefsStorage.set(SYNC_VERSIONS_KEY, this.versions);
  }

  recordVersionSnapshot(scopeKey, category, snapshot, hash, sourceDeviceId) {
    const list = Array.isArray(this.versions[scopeKey]) ? [...this.versions[scopeKey]] : [];
    if (list[0]?.hash === hash) return;
    list.unshift({
      versionId: `ver_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      scopeKey,
      category,
      hash,
      deviceId: sourceDeviceId || this.deviceId,
      savedAt: Date.now(),
      snapshot,
    });
    if (list.length > 8) list.length = 8;
    this.versions[scopeKey] = list;
    this._saveVersions();
  }

  getVersionHistory(scopeKey = null) {
    if (scopeKey) return this.versions[scopeKey] || [];
    const all = [];
    for (const [k, list] of Object.entries(this.versions)) {
      for (const item of list || []) all.push({ ...item, scopeKey: k });
    }
    return all.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  }

  async restoreVersion(scopeKey, versionId) {
    const list = this.versions[scopeKey] || [];
    const target = list.find((v) => v.versionId === versionId);
    if (!target) throw new Error('Version snapshot not found.');
    await this.applyCategorySnapshot(target.category, target.snapshot);
    await this.appendLocalHistory({
      status: 'success',
      summary: `Restored "${scopeKey}" from version snapshot (${new Date(target.savedAt).toLocaleString()}).`,
      itemsPulled: 1,
      itemsPushed: 0,
      conflictsCount: 0,
    });
    bus.emit('sync:state-changed', this.getStateSummary());
    return true;
  }

  getStateSummary() {
    return {
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      platform: this.platform,
      status: this.status,
      lastError: this.lastError,
      lastSummary: this.lastSummary,
      config: this.config,
      devices: this.devices,
      conflicts: this.conflicts,
      history: this.history,
      activePairing: this.activePairing,
      pendingQueue: this.pendingQueue,
      signedIn: Boolean(sysState.googleAccount?.signedIn),
      account: sysState.googleAccount || null,
      isOnline: sysState.isOnline,
    };
  }

  setDeviceName(name) {
    const clean = String(name || '').trim().slice(0, 64);
    if (!clean) return;
    this.deviceName = clean;
    prefsStorage.set(DEVICE_NAME_KEY, clean);
    bus.emit('sync:state-changed', this.getStateSummary());
    if (cloudTransport.isAvailable() && !this.config.paused) {
      cloudTransport.registerDevice({
        deviceId: this.deviceId,
        name: this.deviceName,
        platform: this.platform,
        syncEpoch: this.config.syncEpoch,
      }).catch(() => {});
    }
  }

  setPaused(paused) {
    this.config.paused = Boolean(paused);
    this.status = this.config.paused ? 'paused' : sysState.isOnline ? 'idle' : 'offline';
    this._saveConfig();
    if (cloudTransport.isAvailable()) {
      cloudTransport.saveSyncState({
        syncEpoch: this.config.syncEpoch,
        paused: this.config.paused,
        selectiveSyncJson: JSON.stringify(this.config.selectiveSync),
        lastSyncDeviceId: this.deviceId,
      }).catch(() => {});
    }
  }

  updateSelectiveSync(patch = {}) {
    this.config.selectiveSync = { ...this.config.selectiveSync, ...patch };
    this._saveConfig();
    if (cloudTransport.isAvailable()) {
      cloudTransport.saveSyncState({
        syncEpoch: this.config.syncEpoch,
        paused: this.config.paused,
        selectiveSyncJson: JSON.stringify(this.config.selectiveSync),
        lastSyncDeviceId: this.deviceId,
      }).catch(() => {});
    }
    this.scheduleBackgroundSync('selective-change');
  }

  generateDevicePairingCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    const rnd = new Uint8Array(6);
    if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(rnd);
    for (let i = 0; i < 6; i++) code += chars[(rnd[i] || (i * 13)) % chars.length];
    this.activePairing = {
      code: `SYN-${code}`,
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      uid: sysState.googleAccount?.uid || '',
      expiresAt: Date.now() + 10 * 60 * 1000,
    };
    bus.emit('sync:state-changed', this.getStateSummary());
    return this.activePairing;
  }

  async init() {
    this.conflicts = await dbGetAll(STORES.SYNC_CONFLICTS).catch(() => []);
    this.history = (await dbGetAll(STORES.SYNC_HISTORY).catch(() => [])).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (this.conflicts.some((c) => !c.resolved)) {
      this.status = 'conflict';
    } else if (!sysState.isOnline) {
      this.status = 'offline';
    }

    const markDirtyAndSchedule = (category = 'workspace') => {
      if (this._isApplyingRemote) return;
      if (!sysState.isOnline || this.status === 'offline' || this.config.paused) {
        this.enqueueOfflineChange(category, !sysState.isOnline ? 'offline-edit' : 'paused-edit');
        return;
      }
      this.scheduleBackgroundSync('local-edit');
    };

    bus.on('prefs:changed', () => markDirtyAndSchedule('personalization'));
    bus.on('fs:changed', () => markDirtyAndSchedule('vfs'));
    bus.on('notes:changed', () => markDirtyAndSchedule('notesCalendar'));
    bus.on('calendar:changed', () => markDirtyAndSchedule('notesCalendar'));
    bus.on('bookmarks:changed', () => markDirtyAndSchedule('browserData'));
    bus.on('apps:changed', () => markDirtyAndSchedule('apps'));
    bus.on('vault:changed', () => markDirtyAndSchedule('vault'));
    bus.on('sync:trigger-now', () => this.syncNow('manual'));

    bus.on('network:changed', (online) => {
      if (!online) {
        this.status = 'offline';
        bus.emit('sync:state-changed', this.getStateSummary());
      } else {
        if (this.status === 'offline') this.status = this.config.paused ? 'paused' : 'idle';
        bus.emit('sync:state-changed', this.getStateSummary());
        if (this.pendingQueue.length > 0 && !this.config.paused && cloudTransport.isAvailable()) {
          this.syncNow('offline-queue-flush').catch(() => {});
        } else {
          this.scheduleBackgroundSync('reconnect');
        }
      }
    });

    bus.on('google:auth-changed', (acct) => {
      if (acct?.signedIn) {
        this.scheduleBackgroundSync('auth-ready', 800);
      } else {
        this.devices = [];
        this.status = this.config.paused ? 'paused' : 'idle';
        bus.emit('sync:state-changed', this.getStateSummary());
      }
    });

    if (this._bgTimer) clearInterval(this._bgTimer);
    this._bgTimer = setInterval(() => {
      if (this.config.autoSync && !this.config.paused && !sysState.prefs.lowPowerMode && sysState.isOnline && cloudTransport.isAvailable()) {
        this.syncNow('background').catch(() => {});
      }
    }, 90000);
  }

  scheduleBackgroundSync(reason = 'auto', delayMs = 4000) {
    if (!this.config.autoSync || this.config.paused || !sysState.isOnline || !cloudTransport.isAvailable()) return;
    if (this._debounceTimer) clearTimeout(this._debounceTimer);
    this._debounceTimer = setTimeout(() => {
      this.syncNow(reason).catch(() => {});
    }, delayMs);
  }

  async buildLocalSnapshots() {
    const sel = this.config.selectiveSync;
    const snapshots = {};

    if (sel.personalization) {
      const p = sysState.prefs;
      snapshots['personalization:main'] = {
        category: 'personalization',
        payload: {
          theme: p.theme,
          wallpaperId: p.wallpaperId,
          wallpaperFit: p.wallpaperFit || 'cover',
          customWallpaperMeta: p.customWallpaperMeta || null,
          lockWallpaperId: p.lockWallpaperId || null,
          lockCustomWallpaper: typeof p.lockCustomWallpaper === 'string' && p.lockCustomWallpaper.length < 180000 ? p.lockCustomWallpaper : null,
          customWallpaper: typeof p.customWallpaper === 'string' && p.customWallpaper.length < 180000 ? p.customWallpaper : null,
          accentColor: p.accentColor,
          dockSize: p.dockSize,
          dockAutoHide: p.dockAutoHide,
          dockPosition: p.dockPosition,
          dockMagnification: p.dockMagnification,
          stageManagerEnabled: p.stageManagerEnabled,
          pinnedDockIds: p.pinnedDockIds,
          desktopIcons: p.desktopIcons,
          desktopIconsVisible: p.desktopIconsVisible !== false,
          textScale: p.textScale,
          highContrast: p.highContrast,
          reducedMotion: p.reducedMotion,
          translucency: p.translucency !== false,
          reducedTransparency: Boolean(p.reducedTransparency),
          largeTouchTargets: Boolean(p.largeTouchTargets),
          enhancedFocusRings: p.enhancedFocusRings !== false,
          density: p.density,
          adaptiveProfile: p.adaptiveProfile,
        },
      };
    }

    if (sel.settings) {
      const p = sysState.prefs;
      snapshots['settings:main'] = {
        category: 'settings',
        payload: {
          defaultAppsByExt: p.defaultAppsByExt || {},
          perAppNotifications: p.perAppNotifications || {},
          customShortcuts: p.customShortcuts || [],
          focusProfile: p.focusProfile || {},
          spaces: p.spaces || [],
          clock24h: Boolean(p.clock24h),
          showClockSeconds: Boolean(p.showClockSeconds),
          sessionRestoreEnabled: p.sessionRestoreEnabled !== false,
          lowPowerMode: Boolean(p.lowPowerMode),
          soundEffects: p.soundEffects !== false,
          spotlightCategories: p.spotlightCategories || {},
          activityTimelineEnabled: p.activityTimelineEnabled,
          clipboardTrackEnabled: p.clipboardTrackEnabled,
          clipboardAutoExpireMin: p.clipboardAutoExpireMin,
          privacyRedactLogs: p.privacyRedactLogs,
          userName: p.userName,
          avatarColor: p.avatarColor,
          developerBio: p.developerBio,
        },
      };
    }

    if (sel.apps) {
      const [apps, customApps, widgets, workflows, appKv] = await Promise.all([
        dbGetAll(STORES.APPS),
        dbGetAll(STORES.CUSTOM_APPS),
        dbGetAll(STORES.WIDGETS),
        dbGetAll(STORES.WORKFLOWS),
        dbGetAll(STORES.APP_DATA),
      ]);
      const excludedKv = new Set(['zenith_vault_meta_v2', 'zenith_vault_verifier_v1', 'zenith_vault_settings_v1']);
      const safeAppKv = appKv.filter((r) => r && r.id && !excludedKv.has(r.id) && !String(r.id).startsWith('tmp_'));
      snapshots['apps:main'] = {
        category: 'apps',
        payload: { apps, customApps, widgets, workflows, appKv: safeAppKv },
      };
    }

    if (sel.notesCalendar) {
      const [notes, calendar, reminders, contacts, stickyNotes] = await Promise.all([
        dbGetAll(STORES.NOTES),
        dbGetAll(STORES.CALENDAR),
        dbGetAll(STORES.REMINDERS),
        dbGetAll(STORES.CONTACTS),
        dbGetAll(STORES.STICKYNOTES),
      ]);
      snapshots['notesCalendar:main'] = {
        category: 'notesCalendar',
        payload: { notes, calendar, reminders, contacts, stickyNotes },
      };
    }

    if (sel.browserData) {
      const bookmarks = await dbGetAll(STORES.BOOKMARKS);
      const history = sel.includeBrowserHistory ? (await dbGetAll(STORES.HISTORY)).slice(0, 120) : null;
      snapshots['browserData:main'] = {
        category: 'browserData',
        payload: { bookmarks, history },
      };
    }

    if (sel.vfs) {
      const nodes = await dbGetAll(STORES.FS);
      const syncable = [];
      let skippedLarge = 0;
      for (const node of nodes) {
        if (!node || !node.id) continue;
        // Skip temporary caches inside VFS if flagged
        if (node.transientCache) continue;
        const sizeApprox = typeof node.content === 'string' ? node.content.length : 0;
        if (sizeApprox > 300000) {
          skippedLarge += 1;
          syncable.push({
            ...node,
            content: '',
            syncOmittedLargeBlob: true,
            originalSize: sizeApprox,
          });
        } else {
          syncable.push(node);
        }
      }
      snapshots['vfs:main'] = {
        category: 'vfs',
        payload: { nodes: syncable, skippedLarge },
      };
    }

    return snapshots;
  }

  async applyCategorySnapshot(category, payload) {
    if (!payload || typeof payload !== 'object') return;
    this._isApplyingRemote = true;
    try {
      if (category === 'personalization') {
        const patch = { ...payload };
        if (!patch.customWallpaper && sysState.prefs.customWallpaper && !patch.customWallpaperMeta) {
          delete patch.customWallpaper;
        }
        sysState.updatePref(patch);
      } else if (category === 'settings') {
        sysState.updatePref(payload);
      } else if (category === 'apps') {
        if (Array.isArray(payload.apps)) await replaceStoreRecords(STORES.APPS, payload.apps);
        if (Array.isArray(payload.customApps)) await replaceStoreRecords(STORES.CUSTOM_APPS, payload.customApps);
        if (Array.isArray(payload.widgets)) await replaceStoreRecords(STORES.WIDGETS, payload.widgets);
        if (Array.isArray(payload.workflows)) await replaceStoreRecords(STORES.WORKFLOWS, payload.workflows);
        if (Array.isArray(payload.appKv)) {
          const excludedKv = new Set(['zenith_vault_meta_v2', 'zenith_vault_verifier_v1', 'zenith_vault_settings_v1']);
          await replaceStoreRecords(STORES.APP_DATA, payload.appKv, {
            filterFn: (r) => r?.id && !excludedKv.has(r.id) && !String(r.id).startsWith('tmp_'),
          });
        }
        bus.emit('apps:changed');
      } else if (category === 'notesCalendar') {
        if (Array.isArray(payload.notes)) await replaceStoreRecords(STORES.NOTES, payload.notes);
        if (Array.isArray(payload.calendar)) await replaceStoreRecords(STORES.CALENDAR, payload.calendar);
        if (Array.isArray(payload.reminders)) await replaceStoreRecords(STORES.REMINDERS, payload.reminders);
        if (Array.isArray(payload.contacts)) await replaceStoreRecords(STORES.CONTACTS, payload.contacts);
        if (Array.isArray(payload.stickyNotes)) await replaceStoreRecords(STORES.STICKYNOTES, payload.stickyNotes);
        bus.emit('notes:changed');
        bus.emit('calendar:changed');
      } else if (category === 'browserData') {
        if (Array.isArray(payload.bookmarks)) {
          await replaceStoreRecords(STORES.BOOKMARKS, payload.bookmarks);
          bus.emit('bookmarks:changed');
        }
        if (Array.isArray(payload.history) && this.config.selectiveSync.includeBrowserHistory) {
          await replaceStoreRecords(STORES.HISTORY, payload.history);
        }
      } else if (category === 'vfs' && Array.isArray(payload.nodes)) {
        const existing = await dbGetAll(STORES.FS);
        const existingMap = new Map(existing.map((n) => [n.id, n]));
        const incomingNodes = payload.nodes.map((node) => {
          if (node.syncOmittedLargeBlob && existingMap.get(node.id)?.content) {
            return { ...node, content: existingMap.get(node.id).content, syncOmittedLargeBlob: false };
          }
          return node;
        });
        await replaceStoreRecords(STORES.FS, incomingNodes);
        bus.emit('fs:changed');
      }
    } finally {
      setTimeout(() => {
        this._isApplyingRemote = false;
      }, 250);
    }
  }

  async reconcileScope({
    scopeKey,
    category,
    localPayload,
    remoteItem,
    pushFn,
    onConflict,
  }) {
    const localCanon = stableStringify(localPayload);
    const localHash = await sha256Hex(localCanon);
    const baseline = this.baselines[scopeKey] || null;
    const remoteHash = remoteItem?.hash || null;
    const remotePayload = remoteItem?.payloadJson ? JSON.parse(remoteItem.payloadJson) : null;

    if (!remoteItem) {
      // First push to cloud
      const rev = (baseline?.revision || 0) + 1;
      await pushFn({
        itemId: scopeKey.replace(/[^a-zA-Z0-9_-]/g, '_'),
        category,
        scopeKey,
        revision: rev,
        hash: localHash,
        payloadJson: JSON.stringify(localPayload),
        deviceId: this.deviceId,
        deleted: false,
        clientUpdatedAt: Date.now(),
      });
      this.baselines[scopeKey] = { hash: localHash, revision: rev, updatedAt: Date.now() };
      this.recordVersionSnapshot(scopeKey, category, localPayload, localHash, this.deviceId);
      return { action: 'pushed' };
    }

    if (remoteHash === localHash) {
      this.baselines[scopeKey] = { hash: localHash, revision: remoteItem.revision || 1, updatedAt: Date.now() };
      return { action: 'unchanged' };
    }

    const baseHash = baseline?.hash || null;
    if (!baseHash || localHash === baseHash) {
      // Only cloud changed (or fresh device joining existing cloud state) -> Pull safely
      if (remotePayload) {
        await this.applyCategorySnapshot(category, remotePayload);
        this.baselines[scopeKey] = { hash: remoteHash, revision: remoteItem.revision || 1, updatedAt: Date.now() };
        this.recordVersionSnapshot(scopeKey, category, remotePayload, remoteHash, remoteItem.deviceId);
        return { action: 'pulled' };
      }
      return { action: 'unchanged' };
    }

    if (remoteHash === baseHash) {
      // Only local changed -> Push safely
      const rev = Number(remoteItem.revision || 1) + 1;
      await pushFn({
        itemId: scopeKey.replace(/[^a-zA-Z0-9_-]/g, '_'),
        category,
        scopeKey,
        revision: rev,
        hash: localHash,
        payloadJson: JSON.stringify(localPayload),
        previousJson: JSON.stringify(remotePayload).slice(0, 190000),
        deviceId: this.deviceId,
        deleted: false,
        clientUpdatedAt: Date.now(),
      });
      this.baselines[scopeKey] = { hash: localHash, revision: rev, updatedAt: Date.now() };
      this.recordVersionSnapshot(scopeKey, category, localPayload, localHash, this.deviceId);
      return { action: 'pushed' };
    }

    // BOTH local & remote changed differently since last baseline -> Conflict! Never silently overwrite.
    const conflictRecord = {
      id: `conf_${scopeKey.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
      scopeKey,
      category,
      title: `${category} (${scopeKey})`,
      localHash,
      remoteHash,
      remoteRevision: Number(remoteItem.revision || 1),
      remoteDeviceId: remoteItem.deviceId || 'unknown',
      remoteUpdatedAt: Number(remoteItem.clientUpdatedAt || remoteItem.updatedAt || Date.now()),
      localSnapshot: localPayload,
      remoteSnapshot: remotePayload,
      detectedAt: Date.now(),
      resolved: false,
    };
    await dbPut(STORES.SYNC_CONFLICTS, conflictRecord);
    if (onConflict) onConflict(conflictRecord);
    return { action: 'conflict', conflict: conflictRecord };
  }

  async resolveConflict(conflictId, choice = 'cloud') {
    const all = await dbGetAll(STORES.SYNC_CONFLICTS);
    const conflict = all.find((c) => c.id === conflictId);
    if (!conflict) return false;

    if (choice === 'cloud' && conflict.remoteSnapshot) {
      await this.applyCategorySnapshot(conflict.category, conflict.remoteSnapshot);
      this.baselines[conflict.scopeKey] = {
        hash: conflict.remoteHash,
        revision: conflict.remoteRevision || 1,
        updatedAt: Date.now(),
      };
      this.recordVersionSnapshot(conflict.scopeKey, conflict.category, conflict.remoteSnapshot, conflict.remoteHash, conflict.remoteDeviceId);
    } else if (choice === 'local') {
      const nextRev = (conflict.remoteRevision || 1) + 1;
      if (cloudTransport.isAvailable()) {
        await cloudTransport.pushSyncItem({
          itemId: conflict.scopeKey.replace(/[^a-zA-Z0-9_-]/g, '_'),
          category: conflict.category,
          scopeKey: conflict.scopeKey,
          revision: nextRev,
          hash: conflict.localHash,
          payloadJson: JSON.stringify(conflict.localSnapshot),
          previousJson: JSON.stringify(conflict.remoteSnapshot).slice(0, 190000),
          deviceId: this.deviceId,
          deleted: false,
          clientUpdatedAt: Date.now(),
        });
      }
      this.baselines[conflict.scopeKey] = {
        hash: conflict.localHash,
        revision: nextRev,
        updatedAt: Date.now(),
      };
      this.recordVersionSnapshot(conflict.scopeKey, conflict.category, conflict.localSnapshot, conflict.localHash, this.deviceId);
    } else if (choice === 'both') {
      // Merge or preserve both! For VFS create conflict copies; for Notes/Bookmarks union by id; otherwise keep cloud + duplicate local into VFS backup file
      if (conflict.category === 'vfs') {
        const localNodes = Array.isArray(conflict.localSnapshot?.nodes) ? conflict.localSnapshot.nodes : [];
        const remoteNodes = Array.isArray(conflict.remoteSnapshot?.nodes) ? conflict.remoteSnapshot.nodes : [];
        const byId = new Map(remoteNodes.map((n) => [n.id, n]));
        for (const ln of localNodes) {
          const rn = byId.get(ln.id);
          if (!rn) {
            byId.set(ln.id, ln);
          } else if (ln.type === 'file' && rn.content !== ln.content) {
            const copyId = `${ln.id}_conf_${Date.now().toString(36)}`;
            const extDot = ln.name.lastIndexOf('.');
            const copyName = extDot > 0 ? `${ln.name.slice(0, extDot)} (Conflict Copy)${ln.name.slice(extDot)}` : `${ln.name} (Conflict Copy)`;
            byId.set(copyId, { ...ln, id: copyId, name: copyName, updatedAt: Date.now() });
          }
        }
        const merged = { nodes: Array.from(byId.values()) };
        await this.applyCategorySnapshot('vfs', merged);
      } else {
        await this.applyCategorySnapshot(conflict.category, conflict.remoteSnapshot);
        // Save local snapshot copy to Documents inside VFS so zero data is lost
        const docNode = {
          id: `f_sync_bak_${Date.now().toString(36)}`,
          parentId: 'dir_documents',
          name: `Sync-Conflict-${conflict.category}-${new Date().toISOString().slice(0, 10)}.json`,
          type: 'file',
          mime: 'application/json',
          content: JSON.stringify(conflict.localSnapshot, null, 2),
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        await dbPut(STORES.FS, docNode);
        bus.emit('fs:changed');
      }
      const nextHash = await sha256Hex(stableStringify(conflict.remoteSnapshot));
      this.baselines[conflict.scopeKey] = {
        hash: nextHash,
        revision: (conflict.remoteRevision || 1) + 1,
        updatedAt: Date.now(),
      };
    }

    this._saveBaselines();
    await dbDelete(STORES.SYNC_CONFLICTS, conflictId);
    this.conflicts = await dbGetAll(STORES.SYNC_CONFLICTS);
    this.status = this.conflicts.some((c) => !c.resolved) ? 'conflict' : 'idle';
    await this.appendLocalHistory({
      status: 'success',
      summary: `Resolved conflict for "${conflict.scopeKey}" (choice: ${choice}).`,
      itemsPushed: choice === 'local' ? 1 : 0,
      itemsPulled: choice === 'cloud' ? 1 : 0,
      conflictsCount: 0,
    });
    bus.emit('sync:state-changed', this.getStateSummary());
    return true;
  }

  async appendLocalHistory(entry) {
    const rec = {
      id: `hist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      deviceId: this.deviceId,
      deviceName: this.deviceName,
      status: entry.status || 'success',
      summary: entry.summary || '',
      itemsPushed: entry.itemsPushed || 0,
      itemsPulled: entry.itemsPulled || 0,
      conflictsCount: entry.conflictsCount || 0,
      createdAt: Date.now(),
    };
    await dbPut(STORES.SYNC_HISTORY, rec);
    const all = (await dbGetAll(STORES.SYNC_HISTORY)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (all.length > 50) {
      for (const old of all.slice(50)) await dbDelete(STORES.SYNC_HISTORY, old.id);
    }
    this.history = all.slice(0, 50);
    return rec;
  }

  async syncNow(reason = 'manual') {
    if (this._syncInFlight) return this._syncInFlight;
    this._syncInFlight = (async () => {
      if (this.config.paused) {
        this.status = 'paused';
        bus.emit('sync:state-changed', this.getStateSummary());
        return { ok: false, reason: 'paused' };
      }
      if (!sysState.isOnline) {
        this.status = 'offline';
        bus.emit('sync:state-changed', this.getStateSummary());
        return { ok: false, reason: 'offline' };
      }
      if (!cloudTransport.isAvailable()) {
        this.status = 'idle';
        this.lastSummary = 'Sign in with Google to sync across devices.';
        bus.emit('sync:state-changed', this.getStateSummary());
        return { ok: false, reason: 'not-signed-in' };
      }

      this.status = 'syncing';
      this.lastError = '';
      bus.emit('sync:state-changed', this.getStateSummary());

      try {
        const reg = await cloudTransport.registerDevice({
          deviceId: this.deviceId,
          name: this.deviceName,
          platform: this.platform,
          syncEpoch: this.config.syncEpoch,
          pairingVerified: true,
        });

        if (reg?.revoked) {
          this.status = 'revoked';
          this.config.paused = true;
          this.lastError = 'This device has been revoked by your account. Re-authorize it from another device to resume cloud sync.';
          this._saveConfig();
          return { ok: false, reason: 'revoked' };
        }

        const remote = await cloudTransport.pullAllSyncData();
        this.devices = Array.isArray(remote.devices) ? remote.devices : [];

        // Check global sign-out epoch
        const remoteEpoch = Number(remote.syncState?.syncEpoch || 1);
        if (remoteEpoch > this.config.syncEpoch) {
          this.config.syncEpoch = remoteEpoch;
          this._saveConfig();
          this.status = 'paused';
          this.lastError = 'Signed out from all devices requested remotely. Re-authenticate to continue syncing.';
          sysState.signOutGoogle();
          return { ok: false, reason: 'epoch-signed-out' };
        }

        // Save/ensure sync_state config
        await cloudTransport.saveSyncState({
          syncEpoch: this.config.syncEpoch,
          paused: this.config.paused,
          selectiveSyncJson: JSON.stringify(this.config.selectiveSync),
          lastSyncDeviceId: this.deviceId,
        });

        const localSnapshots = await this.buildLocalSnapshots();
        const remoteMap = new Map((remote.items || []).map((it) => [it.scopeKey || it.itemId, it]));

        let pushed = 0;
        let pulled = 0;
        let conflictsCount = 0;

        for (const [scopeKey, { category, payload }] of Object.entries(localSnapshots)) {
          const outcome = await this.reconcileScope({
            scopeKey,
            category,
            localPayload: payload,
            remoteItem: remoteMap.get(scopeKey) || null,
            pushFn: (item) => cloudTransport.pushSyncItem(item),
          });
          if (outcome.action === 'pushed') pushed += 1;
          else if (outcome.action === 'pulled') pulled += 1;
          else if (outcome.action === 'conflict') conflictsCount += 1;
        }

        // Encrypted Vault Sync (ciphertext-only!)
        if (this.config.selectiveSync.vault) {
          const localVault = await getEncryptedVaultExport();
          if (localVault.meta && (!remote.vaultMeta || Number(localVault.meta.updatedAt || 0) > Number(remote.vaultMeta.updatedAt || 0))) {
            await cloudTransport.saveVaultMeta({ ...localVault.meta, deviceId: this.deviceId });
            pushed += 1;
          }
          const remoteVaultMap = new Map((remote.vaultEntries || []).map((e) => [e.entryId || e.id, e]));
          for (const lv of localVault.entries) {
            const rv = remoteVaultMap.get(lv.entryId);
            if (!rv || Number(lv.clientUpdatedAt || 0) > Number(rv.clientUpdatedAt || 0)) {
              await cloudTransport.saveVaultEntry({ ...lv, deviceId: this.deviceId });
              pushed += 1;
            }
          }
          const appliedVault = await applySyncedVaultSnapshot({
            vaultMeta: remote.vaultMeta,
            vaultEntries: remote.vaultEntries,
          });
          if (appliedVault) pulled += 1;
        }

        this._saveBaselines();
        this.conflicts = await dbGetAll(STORES.SYNC_CONFLICTS);
        this.config.lastSyncAt = Date.now();
        this.pendingQueue = [];
        prefsStorage.set(SYNC_QUEUE_KEY, []);
        this._saveConfig();

        const totalConflicts = this.conflicts.filter((c) => !c.resolved).length;
        this.status = totalConflicts > 0 ? 'conflict' : 'idle';
        this.lastSummary = `Synced (${reason}): ${pushed} pushed, ${pulled} pulled${totalConflicts ? `, ${totalConflicts} conflict(s)` : ''}.`;

        const histEntry = await this.appendLocalHistory({
          status: totalConflicts > 0 ? 'conflict' : 'success',
          summary: this.lastSummary,
          itemsPushed: pushed,
          itemsPulled: pulled,
          conflictsCount: totalConflicts,
        });
        cloudTransport.logSyncHistory(histEntry).catch(() => {});

        bus.emit('sync:state-changed', this.getStateSummary());
        return { ok: true, pushed, pulled, conflictsCount: totalConflicts };
      } catch (err) {
        this.status = 'error';
        this.lastError = err?.message || 'Cloud sync failed.';
        await this.appendLocalHistory({
          status: 'error',
          summary: this.lastError,
          itemsPushed: 0,
          itemsPulled: 0,
          conflictsCount: 0,
        }).catch(() => {});
        bus.emit('sync:state-changed', this.getStateSummary());
        return { ok: false, error: this.lastError };
      } finally {
        this._syncInFlight = null;
      }
    })();
    return this._syncInFlight;
  }

  async toggleDeviceRevocation(targetDeviceId, revoke) {
    if (!cloudTransport.isAvailable()) throw new Error('Sign in with Google first.');
    await cloudTransport.setDeviceRevoked(targetDeviceId, revoke);
    this.devices = await cloudTransport.listDevices();
    if (targetDeviceId === this.deviceId && revoke) {
      this.status = 'revoked';
      this.config.paused = true;
      this._saveConfig();
    }
    bus.emit('sync:state-changed', this.getStateSummary());
  }

  async signOutAllDevices() {
    if (cloudTransport.isAvailable()) {
      const nextEpoch = this.config.syncEpoch + 1;
      this.config.syncEpoch = nextEpoch;
      this._saveConfig();
      await cloudTransport.saveSyncState({
        syncEpoch: nextEpoch,
        paused: true,
        selectiveSyncJson: JSON.stringify(this.config.selectiveSync),
        lastSyncDeviceId: this.deviceId,
      }).catch(() => {});
    }
    sysState.signOutGoogle();
  }

  async getStorageBreakdown() {
    const stats = await getStoreStats();
    const sel = this.config.selectiveSync;
    const syncedStores = new Set();
    if (sel.vfs) syncedStores.add(STORES.FS);
    if (sel.notesCalendar) {
      syncedStores.add(STORES.NOTES);
      syncedStores.add(STORES.CALENDAR);
      syncedStores.add(STORES.REMINDERS);
      syncedStores.add(STORES.CONTACTS);
      syncedStores.add(STORES.STICKYNOTES);
    }
    if (sel.apps) {
      syncedStores.add(STORES.APPS);
      syncedStores.add(STORES.CUSTOM_APPS);
      syncedStores.add(STORES.WIDGETS);
      syncedStores.add(STORES.WORKFLOWS);
      syncedStores.add(STORES.APP_DATA);
    }
    if (sel.browserData) {
      syncedStores.add(STORES.BOOKMARKS);
      if (sel.includeBrowserHistory) syncedStores.add(STORES.HISTORY);
    }
    if (sel.vault) syncedStores.add(STORES.VAULT);

    let syncedBytes = 0;
    let localOnlyBytes = 0;
    const rows = stats.map((st) => {
      const isSynced = syncedStores.has(st.storeName);
      if (isSynced) syncedBytes += st.bytes;
      else localOnlyBytes += st.bytes;
      return { ...st, scope: isSynced ? 'Synced' : 'Local-Only' };
    });
    return { syncedBytes, localOnlyBytes, totalBytes: syncedBytes + localOnlyBytes, rows };
  }
}

export const syncEngine = new SyncEngine();
