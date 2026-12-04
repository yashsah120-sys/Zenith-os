const DB_NAME = 'aetheros_db';
const DB_VERSION = 6;

export const STORES = {
  FS: 'fs_nodes',
  NOTES: 'notes',
  CALENDAR: 'calendar_items',
  APPS: 'installed_apps',
  BOOKMARKS: 'bookmarks',
  HISTORY: 'browser_history',
  MAIL: 'mail_messages',
  WHATSAPP: 'whatsapp_messages',
  MUSIC: 'music_tracks',
  WIDGETS: 'desktop_widgets',
  WORKFLOWS: 'shortcuts_workflows',
  CUSTOM_APPS: 'custom_app_packages',
  DOWNLOADS: 'browser_downloads',
  NOTIFICATIONS: 'notifications_log',
  // Zenith OS additive stores (v3)
  CONTACTS: 'contacts',
  MESSAGES: 'messages',
  REMINDERS: 'reminders',
  JOURNAL: 'journal_entries',
  VAULT: 'encrypted_vault',
  CLIPBOARD: 'clipboard_history',
  TIMELINE: 'activity_timeline',
  EXTENSIONS: 'zenith_extensions',
  STICKYNOTES: 'sticky_notes',
  APP_DATA: 'app_kv_data',
  // AetherOS 27 Platform Engine stores (v4)
  PERMISSIONS: 'app_permissions',
  DIAGNOSTICS: 'diagnostics_events',
  TEMP: 'temp_records',
  // Zenith OS 30 Sync & Share stores (v5)
  SYNC_CONFLICTS: 'sync_conflicts',
  SYNC_HISTORY: 'sync_history',
  SHARE_HISTORY: 'share_history',
};

let dbPromise = null;
const memoryFallback = new Map();

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (ev) => {
      const db = ev.target.result;
      if (!db.objectStoreNames.contains(STORES.FS)) {
        const fs = db.createObjectStore(STORES.FS, { keyPath: 'id' });
        fs.createIndex('parentId', 'parentId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.CALENDAR)) {
        const cal = db.createObjectStore(STORES.CALENDAR, { keyPath: 'id' });
        cal.createIndex('date', 'date', { unique: false });
      }
      const simpleStores = [
        STORES.NOTES,
        STORES.APPS,
        STORES.BOOKMARKS,
        STORES.HISTORY,
        STORES.MAIL,
        STORES.WHATSAPP,
        STORES.MUSIC,
        STORES.WIDGETS,
        STORES.WORKFLOWS,
        STORES.CUSTOM_APPS,
        STORES.DOWNLOADS,
        STORES.NOTIFICATIONS,
        STORES.CONTACTS,
        STORES.MESSAGES,
        STORES.REMINDERS,
        STORES.JOURNAL,
        STORES.VAULT,
        STORES.CLIPBOARD,
        STORES.TIMELINE,
        STORES.EXTENSIONS,
        STORES.STICKYNOTES,
        STORES.APP_DATA,
        STORES.PERMISSIONS,
        STORES.DIAGNOSTICS,
        STORES.TEMP,
        STORES.SYNC_CONFLICTS,
        STORES.SYNC_HISTORY,
        STORES.SHARE_HISTORY,
      ];
      for (const name of simpleStores) {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

export async function dbGetAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function dbGet(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const req = tx.objectStore(storeName).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function dbPut(storeName, item) {
  if (!item || typeof item !== 'object' || !item.id) {
    throw new Error(`Cannot write record without valid "id" to "${storeName}".`);
  }
  // Structured-clone preflight check to prevent partial/corrupt writes
  const safeClone = typeof structuredClone === 'function' ? structuredClone(item) : JSON.parse(JSON.stringify(item));
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).put(safeClone);
    tx.oncomplete = () => resolve(safeClone);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error(`Transaction aborted on ${storeName}`));
  });
}

export async function dbDelete(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function dbClear(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    tx.objectStore(storeName).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function getAppData(appId, fallback = null) {
  try {
    const rec = await dbGet(STORES.APP_DATA, appId);
    return rec ? rec.value : fallback;
  } catch {
    return fallback;
  }
}

export async function setAppData(appId, value) {
  return dbPut(STORES.APP_DATA, { id: appId, value, updatedAt: Date.now() });
}

export async function getAllAppKvEntries() {
  try {
    return await dbGetAll(STORES.APP_DATA);
  } catch {
    return [];
  }
}

export async function deleteAppData(appId) {
  try {
    await dbDelete(STORES.APP_DATA, appId);
  } catch {}
}

/**
 * Isolated per-application namespaced storage with schema versioning & safe migration.
 * Keys inside app_kv_data are strictly prefixed with `appns:<appId>:`.
 */
export function createAppStorage(appId, currentSchemaVersion = 1) {
  const cleanId = String(appId || '').trim();
  if (!/^[a-z0-9_-]{2,48}$/i.test(cleanId)) {
    throw new Error(`Invalid appId for storage namespace: "${appId}"`);
  }
  const nsPrefix = `appns:${cleanId}:`;
  const scopeKey = (key) => {
    const k = String(key || '').trim();
    if (!k || k.includes('..') || k.length > 80) throw new Error('Invalid storage key');
    return `${nsPrefix}${k}`;
  };

  return {
    appId: cleanId,
    async get(key, fallback = null) {
      const rec = await dbGet(STORES.APP_DATA, scopeKey(key));
      return rec ? rec.value : fallback;
    },
    async set(key, value) {
      return dbPut(STORES.APP_DATA, {
        id: scopeKey(key),
        appId: cleanId,
        schemaVersion: currentSchemaVersion,
        value,
        updatedAt: Date.now(),
      });
    },
    async remove(key) {
      return dbDelete(STORES.APP_DATA, scopeKey(key));
    },
    async keys() {
      const all = await getAllAppKvEntries();
      return all.filter((r) => typeof r.id === 'string' && r.id.startsWith(nsPrefix)).map((r) => r.id.slice(nsPrefix.length));
    },
    async clearAll() {
      const keys = await this.keys();
      for (const k of keys) {
        await dbDelete(STORES.APP_DATA, `${nsPrefix}${k}`);
      }
      await dbDelete(STORES.APP_DATA, cleanId);
      await dbDelete(STORES.APP_DATA, `zenith_${cleanId}_v1`);
    },
    async exportNamespace() {
      const all = await getAllAppKvEntries();
      const records = {};
      for (const rec of all) {
        if (typeof rec.id === 'string' && rec.id.startsWith(nsPrefix)) {
          records[rec.id.slice(nsPrefix.length)] = rec.value;
        }
      }
      const legacy = await getAppData(cleanId, null);
      if (legacy !== null) records.__legacy = legacy;
      return {
        format: 'aether-app-data-v1',
        note: 'Application-scoped export only (not a full Zenith OS backup).',
        appId: cleanId,
        schemaVersion: currentSchemaVersion,
        exportedAt: new Date().toISOString(),
        records,
      };
    },
    async migrate(key, targetVersion, migrateFn, validatorFn = null) {
      const fullKey = scopeKey(key);
      const rec = await dbGet(STORES.APP_DATA, fullKey);
      if (!rec) return { migrated: false, reason: 'empty' };
      const existingVer = Number(rec.schemaVersion || 1);
      if (existingVer >= targetVersion) return { migrated: false, reason: 'up_to_date', version: existingVer };
      try {
        const snapshot = typeof structuredClone === 'function' ? structuredClone(rec) : JSON.parse(JSON.stringify(rec));
        await dbPut(STORES.TEMP, {
          id: `mig_bak_${cleanId}_${Date.now()}`,
          kind: 'migration_snapshot',
          expiresAt: Date.now() + 7 * 86400000,
          snapshot,
        });
        const nextVal = await migrateFn(snapshot.value, existingVer);
        if (typeof validatorFn === 'function' && !validatorFn(nextVal)) {
          throw new Error('Migrated value failed post-migration validation');
        }
        await dbPut(STORES.APP_DATA, {
          ...snapshot,
          value: nextVal,
          schemaVersion: targetVersion,
          migratedAt: Date.now(),
          updatedAt: Date.now(),
        });
        return { migrated: true, from: existingVer, to: targetVersion };
      } catch (err) {
        // Original record remains intact
        await recordDiagnosticEvent('migration_failure', {
          appId: cleanId,
          key,
          targetVersion,
          error: err?.message || String(err),
        });
        return { migrated: false, error: err?.message || String(err), preservedOriginal: true };
      }
    },
  };
}

export async function recordDiagnosticEvent(kind, detail = {}) {
  try {
    const id = `diag_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    await dbPut(STORES.DIAGNOSTICS, {
      id,
      kind,
      detail,
      createdAt: Date.now(),
    });
    const all = await dbGetAll(STORES.DIAGNOSTICS);
    if (all.length > 150) {
      const oldest = all.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).slice(0, all.length - 120);
      for (const old of oldest) {
        await dbDelete(STORES.DIAGNOSTICS, old.id);
      }
    }
  } catch {}
}

export async function getDiagnosticEvents(kind = null) {
  try {
    const all = (await dbGetAll(STORES.DIAGNOSTICS)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return kind ? all.filter((e) => e.kind === kind) : all;
  } catch {
    return [];
  }
}

export async function checkStorageQuota() {
  if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
    try {
      const est = await navigator.storage.estimate();
      const usage = est.usage || 0;
      const quota = est.quota || 0;
      const ratio = quota > 0 ? usage / quota : 0;
      return {
        supported: true,
        usage,
        quota,
        percentUsed: Math.round(ratio * 1000) / 10,
        nearLimit: ratio >= 0.85,
      };
    } catch {}
  }
  return { supported: false, usage: 0, quota: 0, percentUsed: null, nearLimit: false };
}

export async function cleanupAbandonedTempRecords() {
  try {
    const now = Date.now();
    const temps = await dbGetAll(STORES.TEMP);
    let removed = 0;
    for (const rec of temps) {
      if ((rec.expiresAt && rec.expiresAt <= now) || (!rec.expiresAt && now - (rec.createdAt || 0) > 86400000)) {
        await dbDelete(STORES.TEMP, rec.id);
        removed += 1;
      }
    }
    return { removed };
  } catch {
    return { removed: 0 };
  }
}

export async function validateDatabaseIntegrity() {
  const issues = [];
  let checkedStores = 0;
  let totalRecords = 0;
  for (const storeName of Object.values(STORES)) {
    try {
      const items = await dbGetAll(storeName);
      checkedStores += 1;
      totalRecords += items.length;
      const malformed = items.filter((it) => !it || typeof it !== 'object' || !it.id);
      if (malformed.length) {
        issues.push(`${storeName}: ${malformed.length} malformed record(s) without valid id`);
      }
    } catch (err) {
      issues.push(`${storeName}: read error (${err?.message || err})`);
    }
  }
  return { ok: issues.length === 0, checkedStores, totalRecords, issues };
}

export async function getStoreStats() {
  const stats = [];
  for (const [label, storeName] of Object.entries(STORES)) {
    try {
      const items = await dbGetAll(storeName);
      const bytes = typeof Blob !== 'undefined' ? new Blob([JSON.stringify(items)]).size : JSON.stringify(items).length;
      stats.push({ key: label, storeName, count: items.length, bytes });
    } catch {
      stats.push({ key: label, storeName, count: 0, bytes: 0 });
    }
  }
  return stats;
}

export function validateBackupArchive(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['Backup must be a JSON object.'], storeSummary: [], totalRecords: 0, skippedRecords: 0 };
  }
  if (payload.format !== 'zenith-os-backup-v1') {
    errors.push(`Unsupported format "${String(payload.format || 'missing')}". Expected "zenith-os-backup-v1".`);
  }
  if (!payload.stores || typeof payload.stores !== 'object' || Array.isArray(payload.stores)) {
    errors.push('Missing valid "stores" map in backup archive.');
  }
  const validStoreNames = new Set(Object.values(STORES));
  const storeSummary = [];
  let totalRecords = 0;
  let skippedRecords = 0;

  if (payload.stores && typeof payload.stores === 'object') {
    for (const [storeName, records] of Object.entries(payload.stores)) {
      if (!validStoreNames.has(storeName)) continue;
      if (!Array.isArray(records)) {
        errors.push(`Store "${storeName}" must be an array of records.`);
        continue;
      }
      const validCount = records.filter((r) => r && typeof r === 'object' && r.id).length;
      const invalidCount = records.length - validCount;
      totalRecords += validCount;
      skippedRecords += invalidCount;
      if (validCount > 0 || invalidCount > 0) {
        storeSummary.push({ storeName, validCount, invalidCount });
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    exportedAt: payload.exportedAt || null,
    storeSummary,
    totalRecords,
    skippedRecords,
  };
}

export const BACKUP_CATEGORIES = [
  {
    id: 'files',
    label: 'Zenith Drive Files & Folders',
    description: 'Documents, Downloads, Projects, Photos, and Music tracks.',
    stores: [STORES.FS, STORES.DOWNLOADS, STORES.MUSIC],
  },
  {
    id: 'productivity',
    label: 'Notes, Calendar, Mail & Reminders',
    description: 'Notes, sticky notes, calendar items, mail, messages, contacts, journal, reminders.',
    stores: [STORES.NOTES, STORES.CALENDAR, STORES.MAIL, STORES.WHATSAPP, STORES.MESSAGES, STORES.CONTACTS, STORES.REMINDERS, STORES.JOURNAL, STORES.STICKYNOTES],
  },
  {
    id: 'browser',
    label: 'Browser Bookmarks & History',
    description: 'Saved bookmarks and browsing history.',
    stores: [STORES.BOOKMARKS, STORES.HISTORY],
  },
  {
    id: 'apps',
    label: 'Installed Apps, Widgets & Extensions',
    description: 'Installed App Store apps, Creator Hub packages, desktop widgets, extensions, and app permissions.',
    stores: [STORES.APPS, STORES.CUSTOM_APPS, STORES.WIDGETS, STORES.EXTENSIONS, STORES.PERMISSIONS, STORES.APP_DATA],
  },
  {
    id: 'workflows',
    label: 'Automations & Continuity Data',
    description: 'Automation Studio workflows, clipboard history, and activity timeline.',
    stores: [STORES.WORKFLOWS, STORES.CLIPBOARD, STORES.TIMELINE],
  },
];

function isSensitiveOrEphemeralStorageKey(key = '') {
  const k = String(key);
  return (
    k === 'zenith_session_restoring_v1' ||
    k.startsWith('firebase:') ||
    k.includes('authUser') ||
    k.includes('oauth')
  );
}

export async function exportFullBackup() {
  const storesData = {};
  for (const storeName of Object.values(STORES)) {
    if (storeName === STORES.TEMP) continue;
    storesData[storeName] = await dbGetAll(storeName);
  }
  const localPrefs = {};
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || isSensitiveOrEphemeralStorageKey(k)) continue;
      const val = localStorage.getItem(k);
      if (k === 'aether_prefs_v1' && val) {
        try {
          const parsed = JSON.parse(val);
          if (parsed && typeof parsed === 'object') {
            delete parsed.passcode;
            localPrefs[k] = JSON.stringify(parsed);
            continue;
          }
        } catch {}
      }
      localPrefs[k] = val;
    }
  }
  return {
    format: 'zenith-os-backup-v1',
    exportedAt: new Date().toISOString(),
    dbName: DB_NAME,
    dbVersion: DB_VERSION,
    excludedSensitiveFields: ['passcode', 'oauthTokens', 'firebaseAuthSession'],
    stores: storesData,
    localStorage: localPrefs,
  };
}

export async function importBackupCategories(
  payload,
  { categories = null, includePrefs = true, mergeMode = 'replace' } = {}
) {
  const check = validateBackupArchive(payload);
  if (!check.valid) {
    throw new Error(check.errors.join(' ') || 'Invalid Zenith OS backup archive.');
  }
  const validStoreNames = new Set(Object.values(STORES));
  let allowedStores = validStoreNames;
  if (Array.isArray(categories)) {
    const mapped = new Set();
    for (const catId of categories) {
      const cat = BACKUP_CATEGORIES.find((c) => c.id === catId);
      if (cat) cat.stores.forEach((s) => mapped.add(s));
    }
    allowedStores = mapped;
  }

  let restoredRecords = 0;
  let restoredStores = 0;

  for (const [storeName, records] of Object.entries(payload.stores)) {
    if (!validStoreNames.has(storeName) || !allowedStores.has(storeName) || !Array.isArray(records)) continue;
    if (mergeMode === 'replace') {
      await dbClear(storeName);
    }
    restoredStores += 1;
    for (const rec of records) {
      if (rec && typeof rec === 'object' && rec.id) {
        await dbPut(storeName, rec);
        restoredRecords += 1;
      }
    }
  }

  let restoredPrefs = false;
  if (includePrefs && payload.localStorage && typeof payload.localStorage === 'object' && typeof localStorage !== 'undefined') {
    if (mergeMode === 'replace') {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const existingKey = localStorage.key(i);
        if (existingKey && !isSensitiveOrEphemeralStorageKey(existingKey)) {
          localStorage.removeItem(existingKey);
        }
      }
    }
    for (const [k, v] of Object.entries(payload.localStorage)) {
      if (typeof v === 'string' && !isSensitiveOrEphemeralStorageKey(k)) {
        try {
          localStorage.setItem(k, v);
          restoredPrefs = true;
        } catch {}
      }
    }
  }
  return { restoredRecords, restoredStores, restoredPrefs };
}

export async function importFullBackup(payload, { includePrefs = true, mergeMode = 'replace' } = {}) {
  return importBackupCategories(payload, { categories: null, includePrefs, mergeMode });
}

const TIME_MACHINE_KEY = 'zenith_time_machine_v1';
const TIME_MACHINE_FORMAT = 'zenith-time-machine-v1';
const MAX_TIME_MACHINE_POINTS = 8;
const TIME_MACHINE_EXCLUDED_STORES = new Set([STORES.TEMP, STORES.DIAGNOSTICS]);

export function validateRestorePoint(point) {
  if (!point || typeof point !== 'object' || Array.isArray(point)) return { valid: false, error: 'Restore point must be an object.' };
  if (typeof point.id !== 'string' || !point.id.trim()) return { valid: false, error: 'Missing restore point ID.' };
  if (point.format !== TIME_MACHINE_FORMAT) return { valid: false, error: 'Unsupported restore point format.' };
  if (!point.stores || typeof point.stores !== 'object' || Array.isArray(point.stores)) {
    return { valid: false, error: 'Missing restore point store snapshot.' };
  }
  return { valid: true };
}

export async function listRestorePoints() {
  const saved = await getAppData(TIME_MACHINE_KEY, []);
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((pt) => validateRestorePoint(pt).valid)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function createRestorePoint({ name = '', note = '', includePrefs = true } = {}) {
  const storesData = {};
  const storeCounts = {};
  let totalRecords = 0;

  for (const storeName of Object.values(STORES)) {
    if (TIME_MACHINE_EXCLUDED_STORES.has(storeName)) continue;
    let items = await dbGetAll(storeName);
    if (storeName === STORES.APP_DATA) {
      items = items.filter((it) => it.id !== TIME_MACHINE_KEY);
    }
    storesData[storeName] = items;
    if (items.length > 0) storeCounts[storeName] = items.length;
    totalRecords += items.length;
  }

  const localPrefs = {};
  if (includePrefs && typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      // Skip ephemeral crash-guard keys
      if (k === 'zenith_session_restoring_v1') continue;
      localPrefs[k] = localStorage.getItem(k);
    }
  }

  const now = Date.now();
  const cleanName = String(name || '').trim() || `Snapshot ${new Date(now).toLocaleString()}`;
  const rawJson = JSON.stringify(storesData);
  const point = {
    id: `tm_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    format: TIME_MACHINE_FORMAT,
    name: cleanName.slice(0, 64),
    note: String(note || '').trim().slice(0, 160),
    createdAt: now,
    includePrefs: Boolean(includePrefs),
    summary: {
      totalRecords,
      storeCounts,
      approxBytes: rawJson.length,
    },
    stores: storesData,
    localStorage: includePrefs ? localPrefs : null,
  };

  const existing = await listRestorePoints();
  const next = [point, ...existing].slice(0, MAX_TIME_MACHINE_POINTS);
  await setAppData(TIME_MACHINE_KEY, next);
  return point;
}

export async function previewRestorePoint(id) {
  const list = await listRestorePoints();
  const pt = list.find((p) => p.id === id) || null;
  if (!pt) return null;
  const check = validateRestorePoint(pt);
  if (!check.valid) return null;
  const stores = Object.entries(pt.summary?.storeCounts || {}).map(([storeName, count]) => ({ storeName, count }));
  return {
    id: pt.id,
    name: pt.name,
    note: pt.note || '',
    createdAt: pt.createdAt,
    includePrefs: Boolean(pt.includePrefs && pt.localStorage),
    totalRecords: pt.summary?.totalRecords || stores.reduce((a, b) => a + b.count, 0),
    approxBytes: pt.summary?.approxBytes || 0,
    stores,
  };
}

export async function restoreFromRestorePoint(id, { includePrefs = true } = {}) {
  const list = await listRestorePoints();
  const pt = list.find((p) => p.id === id);
  if (!pt) throw new Error('Restore point not found.');
  const check = validateRestorePoint(pt);
  if (!check.valid) throw new Error(check.error || 'Corrupt restore point.');

  const preservedSnapshots = list;
  const validStoreNames = new Set(Object.values(STORES));
  let restoredRecords = 0;

  for (const [storeName, records] of Object.entries(pt.stores)) {
    if (!validStoreNames.has(storeName) || TIME_MACHINE_EXCLUDED_STORES.has(storeName) || !Array.isArray(records)) continue;
    await dbClear(storeName);
    for (const rec of records) {
      if (rec && typeof rec === 'object' && rec.id) {
        if (storeName === STORES.APP_DATA && rec.id === TIME_MACHINE_KEY) continue;
        await dbPut(storeName, rec);
        restoredRecords += 1;
      }
    }
  }

  // Always preserve Time Machine history across restores
  await setAppData(TIME_MACHINE_KEY, preservedSnapshots);

  if (includePrefs && pt.localStorage && typeof pt.localStorage === 'object' && typeof localStorage !== 'undefined') {
    localStorage.clear();
    for (const [k, v] of Object.entries(pt.localStorage)) {
      if (typeof v === 'string') {
        try {
          localStorage.setItem(k, v);
        } catch {}
      }
    }
  }
  return { id: pt.id, name: pt.name, restoredRecords };
}

export async function deleteRestorePoint(id) {
  const existing = await listRestorePoints();
  const next = existing.filter((p) => p.id !== id);
  await setAppData(TIME_MACHINE_KEY, next);
  return next.length !== existing.length;
}

export async function probeStorageCapabilities() {
  let localStorageOk = false;
  let localStorageError = null;
  try {
    if (typeof localStorage !== 'undefined') {
      const probeKey = '__zenith_ls_probe__';
      localStorage.setItem(probeKey, 'ok');
      localStorageOk = localStorage.getItem(probeKey) === 'ok';
      localStorage.removeItem(probeKey);
    } else {
      localStorageError = 'localStorage API unavailable';
    }
  } catch (err) {
    localStorageError = err?.message || String(err);
  }

  let indexedDbOk = false;
  let indexedDbError = null;
  try {
    await openDB();
    indexedDbOk = true;
  } catch (err) {
    indexedDbError = err?.message || String(err);
  }

  return { localStorageOk, localStorageError, indexedDbOk, indexedDbError };
}

let lastLocalStorageError = null;

export function getLastLocalStorageError() {
  return lastLocalStorageError;
}

export const prefsStorage = {
  get(key, fallback = null) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch {
      return memoryFallback.has(key) ? memoryFallback.get(key) : fallback;
    }
  },
  set(key, value) {
    try {
      const serialized = JSON.stringify(value);
      // Guard localStorage against huge file payloads (> 512 KB)
      if (serialized.length > 524288) {
        throw new Error(`Refused oversized localStorage write for "${key}" (${serialized.length} chars). Use IndexedDB.`);
      }
      localStorage.setItem(key, serialized);
      lastLocalStorageError = null;
      return { ok: true };
    } catch (err) {
      memoryFallback.set(key, value);
      lastLocalStorageError = err?.message || String(err);
      console.warn('localStorage write failed:', err);
      return { ok: false, error: lastLocalStorageError };
    }
  },
  remove(key) {
    memoryFallback.delete(key);
    try {
      localStorage.removeItem(key);
    } catch {}
  },
};

export async function factoryResetAll() {
  if (dbPromise) {
    const db = await dbPromise;
    db.close();
    dbPromise = null;
  }
  await new Promise((resolve) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => resolve();
    req.onblocked = () => resolve();
  });
  localStorage.clear();
}
