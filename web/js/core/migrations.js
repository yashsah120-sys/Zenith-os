import {
  STORES,
  dbGet,
  dbGetAll,
  dbPut,
  prefsStorage,
  recordDiagnosticEvent,
  validateDatabaseIntegrity,
  cleanupAbandonedTempRecords,
} from './storage.js';

export const CURRENT_PLATFORM_SCHEMA_VERSION = 2;
const SCHEMA_VERSION_KEY = 'aether_platform_schema_v1';
const MIGRATION_LOG_KEY = 'aether_migration_log_v1';

/**
 * Safely migrates existing AetherOS 27 installations to the Phase 4 / Platform v2 schema
 * without erasing or overwriting user files, apps, or preferences.
 */
export async function runPlatformMigrations({ fsRootIds = null } = {}) {
  const prevVersion = Number(prefsStorage.get(SCHEMA_VERSION_KEY, 1) || 1);
  const log = prefsStorage.get(MIGRATION_LOG_KEY, []);

  // Always clean expired temp records safely
  await cleanupAbandonedTempRecords();

  if (prevVersion >= CURRENT_PLATFORM_SCHEMA_VERSION) {
    // Still verify missing logical folders non-destructively
    if (fsRootIds) {
      await ensureMissingLogicalFolders(fsRootIds);
    }
    return {
      ok: true,
      migrated: false,
      fromVersion: prevVersion,
      toVersion: prevVersion,
      history: log,
    };
  }

  // 1. Pre-migration validation & non-destructive checkpoint
  let fsBefore = [];
  try {
    const integrity = await validateDatabaseIntegrity();
    if (!integrity.ok) {
      await recordDiagnosticEvent('migration_warning', {
        step: 'pre_check',
        issues: integrity.issues,
      });
    }
    fsBefore = await dbGetAll(STORES.FS);
    // Store lightweight metadata recovery checkpoint in TEMP store (never overwrite user data)
    await dbPut(STORES.TEMP, {
      id: `platform_migration_ckpt_${prevVersion}`,
      kind: 'migration_checkpoint',
      fromVersion: prevVersion,
      nodeCount: fsBefore.length,
      prefsSnapshot: prefsStorage.get('aether_prefs_v1', null),
      createdAt: Date.now(),
      expiresAt: Date.now() + 14 * 86400000,
    });
  } catch (err) {
    await recordDiagnosticEvent('migration_failure', {
      fromVersion: prevVersion,
      toVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
      phase: 'checkpoint',
      error: err?.message || String(err),
    });
    return {
      ok: false,
      migrated: false,
      fromVersion: prevVersion,
      toVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
      error: err?.message || String(err),
    };
  }

  // 2. Execute forward migration steps cleanly
  try {
    if (prevVersion < 2) {
      // Enrich existing FS nodes with standard metadata fields cleanly
      for (const node of fsBefore) {
        if (!node || !node.id) continue;
        let changed = false;
        const next = { ...node };
        if (next.type === 'file' && !next.ext) {
          const dot = String(next.name || '').lastIndexOf('.');
          next.ext = dot > 0 ? String(next.name).slice(dot + 1).toLowerCase() : '';
          changed = true;
        }
        if (!next.storageLocation) {
          next.storageLocation = 'indexeddb://aetheros_db/fs_nodes';
          changed = true;
        }
        if (next.type === 'file' && !Array.isArray(next.versions)) {
          next.versions = [];
          changed = true;
        }
        if (changed) {
          await dbPut(STORES.FS, next);
        }
      }

      if (fsRootIds) {
        await ensureMissingLogicalFolders(fsRootIds);
      }

      // Normalize preferences non-destructively
      const rawPrefs = prefsStorage.get('aether_prefs_v1', null);
      if (rawPrefs && typeof rawPrefs === 'object') {
        const nextPrefs = {
          ...rawPrefs,
          installedUpdateVersion: rawPrefs.installedUpdateVersion || '27.5.0',
        };
        if (nextPrefs.installedUpdateVersion === '27.4.0') {
          nextPrefs.installedUpdateVersion = '27.5.0';
        }
        prefsStorage.set('aether_prefs_v1', nextPrefs);
      }
    }

    // 3. Post-migration integrity verification
    const postCheck = await validateDatabaseIntegrity();
    if (!postCheck.ok) {
      throw new Error(`Post-migration check flagged: ${postCheck.issues.join('; ')}`);
    }

    prefsStorage.set(SCHEMA_VERSION_KEY, CURRENT_PLATFORM_SCHEMA_VERSION);
    const entry = {
      fromVersion: prevVersion,
      toVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
      migratedAt: new Date().toISOString(),
      ok: true,
    };
    const nextLog = [entry, ...log].slice(0, 15);
    prefsStorage.set(MIGRATION_LOG_KEY, nextLog);

    return {
      ok: true,
      migrated: true,
      fromVersion: prevVersion,
      toVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
      history: nextLog,
    };
  } catch (err) {
    const msg = err?.message || String(err);
    await recordDiagnosticEvent('migration_failure', {
      fromVersion: prevVersion,
      toVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
      phase: 'execute',
      error: msg,
    });
    const entry = {
      fromVersion: prevVersion,
      toVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
      migratedAt: new Date().toISOString(),
      ok: false,
      error: msg,
    };
    prefsStorage.set(MIGRATION_LOG_KEY, [entry, ...log].slice(0, 15));
    // Never delete original data or bump version on failure
    return {
      ok: false,
      migrated: false,
      fromVersion: prevVersion,
      toVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
      error: msg,
      originalPreserved: true,
    };
  }
}

export async function ensureMissingLogicalFolders(ROOT_IDS) {
  const rootExists = await dbGet(STORES.FS, ROOT_IDS.ROOT);
  if (!rootExists) return; // Fresh install handled by ensureSeededFS()

  const now = Date.now();
  const logical = [
    { id: ROOT_IDS.HOME, parentId: ROOT_IDS.ROOT, name: 'Home' },
    { id: ROOT_IDS.DESKTOP, parentId: ROOT_IDS.ROOT, name: 'Desktop' },
    { id: ROOT_IDS.DOCUMENTS, parentId: ROOT_IDS.ROOT, name: 'Documents' },
    { id: ROOT_IDS.DOWNLOADS, parentId: ROOT_IDS.ROOT, name: 'Downloads' },
    { id: ROOT_IDS.PICTURES, parentId: ROOT_IDS.ROOT, name: 'Pictures' },
    { id: ROOT_IDS.VIDEOS, parentId: ROOT_IDS.ROOT, name: 'Videos' },
    { id: ROOT_IDS.MUSIC, parentId: ROOT_IDS.ROOT, name: 'Music' },
    { id: ROOT_IDS.PROJECTS, parentId: ROOT_IDS.ROOT, name: 'Projects' },
    { id: ROOT_IDS.APPLICATIONS, parentId: ROOT_IDS.ROOT, name: 'Applications' },
    { id: ROOT_IDS.SHARED, parentId: ROOT_IDS.ROOT, name: 'Shared' },
    { id: ROOT_IDS.TRASH, parentId: ROOT_IDS.ROOT, name: 'Trash' },
  ];

  for (const dir of logical) {
    if (!dir.id) continue;
    const existing = await dbGet(STORES.FS, dir.id);
    if (!existing) {
      await dbPut(STORES.FS, {
        id: dir.id,
        parentId: dir.parentId,
        name: dir.name,
        type: 'folder',
        storageLocation: 'indexeddb://aetheros_db/fs_nodes',
        createdAt: now,
        updatedAt: now,
      });
    }
  }
}

export function getMigrationStatus() {
  return {
    currentVersion: Number(prefsStorage.get(SCHEMA_VERSION_KEY, 1) || 1),
    targetVersion: CURRENT_PLATFORM_SCHEMA_VERSION,
    history: prefsStorage.get(MIGRATION_LOG_KEY, []),
  };
}
