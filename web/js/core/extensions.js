import { STORES, dbGetAll, dbPut, dbDelete } from './storage.js';
import { bus } from './events.js';

export const ALLOWED_EXT_PERMISSIONS = ['widgets', 'themes', 'viewers', 'commands'];

export const SEEDED_EXTENSIONS = [
  {
    id: 'ext_midnight_slate',
    name: 'Midnight Slate Theme Pack',
    version: '1.0.0',
    author: 'Zenith Labs',
    description: 'Deep slate glass surface variables and cool cyan highlights.',
    permissions: ['themes'],
    enabled: false,
    themeVars: {
      '--accent': '#06b6d4',
      '--accent-hover': '#22d3ee',
      '--surface-app': 'rgba(15, 23, 42, 0.94)',
    },
    lightThemeVars: {
      '--accent': '#0284c7',
      '--accent-hover': '#0369a1',
      '--surface-app': 'rgba(241, 245, 249, 0.96)',
    },
    settings: { intensity: 'high' },
    installedAt: Date.now(),
  },
  {
    id: 'ext_daily_quote_widget',
    name: 'Engineering Axiom Widget & Command',
    version: '1.1.0',
    author: 'Zenith Community',
    description: 'Adds a concise systems-engineering quote widget and Command Center shortcut.',
    permissions: ['widgets', 'commands'],
    enabled: true,
    widget: {
      title: 'Daily Axiom',
      lines: [
        'Make the simple easy and the complex composable.',
        'Measure state persistence cleanly across reloads.',
        'Explicit permissions build user trust.',
      ],
    },
    commands: [
      {
        title: 'Open Zenith Recovery & Backup',
        sub: 'Extension Command · Backup your workspace',
        appId: 'backup',
      },
    ],
    settings: { showIndex: 0 },
    installedAt: Date.now(),
  },
];

export function validateExtensionManifest(ext) {
  const errors = [];
  if (!ext || typeof ext !== 'object' || Array.isArray(ext)) {
    return { valid: false, errors: ['Extension manifest must be a JSON object.'] };
  }
  if (!ext.id || typeof ext.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{2,40}$/i.test(ext.id)) {
    errors.push('Invalid extension "id".');
  }
  if (!ext.name || typeof ext.name !== 'string') errors.push('Missing "name".');
  if (!ext.version || typeof ext.version !== 'string') errors.push('Missing "version".');
  if (!Array.isArray(ext.permissions)) {
    errors.push('"permissions" must be an array.');
  } else {
    for (const p of ext.permissions) {
      if (!ALLOWED_EXT_PERMISSIONS.includes(p)) {
        errors.push(`Unsupported permission "${p}". Allowed: ${ALLOWED_EXT_PERMISSIONS.join(', ')}.`);
      }
    }
  }
  // Block arbitrary script payloads for strict sandbox safety
  if (ext.script || ext.code || ext.eval) {
    errors.push('Arbitrary script execution fields are prohibited in JSON extensions.');
  }
  return { valid: errors.length === 0, errors };
}

export async function ensureSeededExtensions() {
  const existing = await dbGetAll(STORES.EXTENSIONS);
  if (existing.length > 0) return existing;
  for (const ext of SEEDED_EXTENSIONS) {
    await dbPut(STORES.EXTENSIONS, ext);
  }
  return SEEDED_EXTENSIONS;
}

export async function getAllExtensions() {
  return dbGetAll(STORES.EXTENSIONS);
}

export async function saveExtension(ext) {
  const normalized = {
    ...ext,
    declaredPermissions: Array.isArray(ext.declaredPermissions) && ext.declaredPermissions.length
      ? ext.declaredPermissions
      : [...(ext.permissions || [])],
  };
  await dbPut(STORES.EXTENSIONS, normalized);
  await applyActiveExtensions();
  bus.emit('extensions:changed');
}

export async function setExtensionPermission(id, perm, allowed) {
  if (!ALLOWED_EXT_PERMISSIONS.includes(perm)) return null;
  const all = await getAllExtensions();
  const ext = all.find((e) => e.id === id);
  if (!ext) return null;
  const declared = Array.isArray(ext.declaredPermissions) && ext.declaredPermissions.length
    ? ext.declaredPermissions
    : [...(ext.permissions || [])];
  const current = new Set(ext.permissions || []);
  if (allowed) {
    if (declared.includes(perm)) current.add(perm);
  } else {
    current.delete(perm);
  }
  const updated = { ...ext, declaredPermissions: declared, permissions: [...current] };
  await saveExtension(updated);
  return updated;
}

export async function removeExtension(id) {
  await dbDelete(STORES.EXTENSIONS, id);
  await applyActiveExtensions();
  bus.emit('extensions:changed');
}

export async function applyActiveExtensions() {
  const all = await getAllExtensions();
  const root = document.documentElement;
  const managedVars = ['--ext-accent-override', '--accent-hover', '--surface-app'];
  managedVars.forEach((v) => root.style.removeProperty(v));
  if (root.dataset.extManagedAccent === '1') {
    root.style.removeProperty('--accent');
    delete root.dataset.extManagedAccent;
  }

  const effectiveTheme = root.getAttribute('data-theme') || 'dark';
  const isLight = effectiveTheme === 'light';
  let activeThemeExt = null;
  for (const ext of all) {
    if (!ext.enabled) continue;
    if (ext.permissions?.includes('themes') && ext.themeVars && typeof ext.themeVars === 'object') {
      activeThemeExt = ext;
    }
  }
  const activeVars = isLight
    ? (activeThemeExt?.lightThemeVars || (activeThemeExt?.id === 'ext_midnight_slate' ? {
        '--accent': '#0284c7',
        '--accent-hover': '#0369a1',
        '--surface-app': 'rgba(241, 245, 249, 0.96)',
      } : null))
    : activeThemeExt?.themeVars;
  if (activeVars) {
    try {
      for (const [k, v] of Object.entries(activeVars)) {
        if (/^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && !/url\(|expression|javascript:/i.test(v)) {
          root.style.setProperty(k, v);
          if (k === '--accent') root.dataset.extManagedAccent = '1';
        }
      }
    } catch (err) {
      activeThemeExt.lastError = err.message;
      await dbPut(STORES.EXTENSIONS, activeThemeExt);
    }
  } else if (isLight && activeThemeExt?.themeVars) {
    // Allow accent customization in light mode without forcing dark --surface-app
    try {
      for (const [k, v] of Object.entries(activeThemeExt.themeVars)) {
        if (k === '--surface-app' || k === '--surface-sidebar' || k === '--surface-card') continue;
        if (/^--[a-z0-9-]+$/i.test(k) && typeof v === 'string' && !/url\(|expression|javascript:/i.test(v)) {
          root.style.setProperty(k, v);
          if (k === '--accent') root.dataset.extManagedAccent = '1';
        }
      }
    } catch {}
  }
  bus.emit('extensions:applied');
}

export async function getExtensionWidgets() {
  const all = await getAllExtensions();
  return all.filter((e) => e.enabled && e.permissions?.includes('widgets') && e.widget);
}

export async function getExtensionCommands() {
  const all = await getAllExtensions();
  const cmds = [];
  for (const ext of all) {
    if (ext.enabled && ext.permissions?.includes('commands') && Array.isArray(ext.commands)) {
      for (const c of ext.commands) {
        cmds.push({ ...c, extName: ext.name });
      }
    }
  }
  return cmds;
}
