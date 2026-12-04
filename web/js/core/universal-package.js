import {
  STORES,
  BACKUP_CATEGORIES,
  exportFullBackup,
  validateBackupArchive,
  importBackupCategories,
  prefsStorage,
} from './storage.js';
import { sysState } from './state.js';
import { listCustomEnvironments } from './environments.js';
import { vfs } from './fs.js';

export const UNIVERSAL_PACKAGE_FORMAT = 'lumina-universal-migration-v1';
const EXCLUDED_SENSITIVE_FIELDS = ['passcode', 'googleAccount', 'authTokens', 'passwordsVault', 'vaultKey', 'deviceAuthKeys'];

export async function exportUniversalPackage() {
  const backup = await exportFullBackup();
  const safePrefs = backup?.preferences && typeof backup.preferences === 'object' ? { ...backup.preferences } : {};
  for (const field of EXCLUDED_SENSITIVE_FIELDS) {
    delete safePrefs[field];
  }

  return {
    format: UNIVERSAL_PACKAGE_FORMAT,
    version: 1,
    exportedAt: new Date().toISOString(),
    deviceName: sysState.prefs.userName || 'Zenith Device',
    excludedSensitiveData: [...EXCLUDED_SENSITIVE_FIELDS],
    preferences: safePrefs,
    environments: listCustomEnvironments(),
    stores: backup.stores || {},
  };
}

export function validateUniversalPackage(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['Universal package must be a JSON object.'], summary: null };
  }
  if (payload.format !== UNIVERSAL_PACKAGE_FORMAT) {
    errors.push(`Unsupported universal package format "${payload.format || 'missing'}".`);
  }
  const archiveCheck = validateBackupArchive({ ...payload, format: 'zenith-os-backup-v1' });
  if (!archiveCheck.valid) {
    errors.push(...archiveCheck.errors);
  }
  return {
    valid: errors.length === 0,
    errors,
    summary: archiveCheck,
    deviceName: payload.deviceName || 'Unknown Device',
    exportedAt: payload.exportedAt || null,
  };
}

function buildUniqueImportName(existingNamesSet, rawName) {
  const name = String(rawName || 'Imported File');
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let candidate = `${stem} (Imported)${ext}`;
  let idx = 2;
  while (existingNamesSet.has(candidate.toLowerCase())) {
    candidate = `${stem} (Imported ${idx})${ext}`;
    idx += 1;
  }
  existingNamesSet.add(candidate.toLowerCase());
  return candidate;
}

export async function importUniversalPackage(
  payload,
  { conflictPolicy = 'rename', includePrefs = true, categories = null } = {}
) {
  const check = validateUniversalPackage(payload);
  if (!check.valid) {
    throw new Error(check.errors.join(' '));
  }

  const policy = ['rename', 'replace', 'skip'].includes(conflictPolicy) ? conflictPolicy : 'rename';
  const clone = typeof structuredClone === 'function' ? structuredClone(payload) : JSON.parse(JSON.stringify(payload));
  const fsStoreKey = clone.stores?.[STORES.NODES] ? STORES.NODES : STORES.FS;
  const incomingNodes = Array.isArray(clone.stores?.[fsStoreKey]) ? clone.stores[fsStoreKey] : [];

  const counts = { imported: 0, renamed: 0, replaced: 0, skipped: 0 };

  if (incomingNodes.length > 0) {
    const existingNodes = await vfs.listAll();
    const byParentAndName = new Map();
    const namesByParent = new Map();

    for (const ex of existingNodes) {
      const pid = ex.parentId || 'root';
      const key = `${pid}::${String(ex.name || '').toLowerCase()}`;
      byParentAndName.set(key, ex);
      if (!namesByParent.has(pid)) namesByParent.set(pid, new Set());
      namesByParent.get(pid).add(String(ex.name || '').toLowerCase());
    }

    const resolvedNodes = [];
    for (const node of incomingNodes) {
      if (!node || !node.id) continue;
      const pid = node.parentId || 'root';
      const key = `${pid}::${String(node.name || '').toLowerCase()}`;
      const conflict = byParentAndName.get(key);

      if (conflict && node.type === 'file') {
        if (policy === 'skip') {
          counts.skipped += 1;
          continue;
        }
        if (policy === 'replace') {
          resolvedNodes.push({ ...node, id: conflict.id, updatedAt: Date.now() });
          counts.replaced += 1;
          continue;
        }
        if (policy === 'rename') {
          if (!namesByParent.has(pid)) namesByParent.set(pid, new Set());
          const newName = buildUniqueImportName(namesByParent.get(pid), node.name);
          const newId = conflict.id === node.id ? `${node.id}_imp_${Date.now().toString(36).slice(-4)}` : node.id;
          resolvedNodes.push({ ...node, id: newId, name: newName });
          counts.renamed += 1;
          counts.imported += 1;
          continue;
        }
      }
      resolvedNodes.push(node);
      counts.imported += 1;
    }
    clone.stores[fsStoreKey] = resolvedNodes;
  }

  const targetCategories = Array.isArray(categories) && categories.length
    ? categories
    : BACKUP_CATEGORIES.map((c) => c.id);

  const mergeRes = await importBackupCategories(
    { ...clone, format: 'zenith-os-backup-v1' },
    {
      categories: targetCategories,
      includePrefs: Boolean(includePrefs),
      mergeMode: 'merge',
    }
  );

  if (Array.isArray(clone.environments) && clone.environments.length > 0) {
    try {
      const existingEnvs = listCustomEnvironments();
      const map = new Map(existingEnvs.map((e) => [e.id, e]));
      for (const env of clone.environments) {
        if (env?.id && env?.name) map.set(env.id, env);
      }
      prefsStorage.set('lumina_custom_environments_v1', JSON.stringify(Array.from(map.values()).slice(0, 12)));
    } catch {}
  }

  return {
    ok: true,
    conflictPolicy: policy,
    restoredRecords: mergeRes.restoredRecords,
    restoredStores: mergeRes.restoredStores,
    fileConflicts: counts,
  };
}
