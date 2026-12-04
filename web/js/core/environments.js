import { sysState } from './state.js';
import { prefsStorage } from './storage.js';

const CUSTOM_ENVS_KEY = 'lumina_custom_environments_v1';
export const ENVIRONMENT_SNAPSHOT_FORMAT = 'lumina-desktop-environment-v1';

export const ENVIRONMENT_PRESETS = [
  {
    id: 'env_focus',
    name: 'Focus Studio',
    description: 'Clean distraction-reduced workspace with Stage Manager, Do Not Disturb, and auto-hidden Dock.',
    theme: 'dark',
    accentColor: '#5e5ce6',
    dockSize: 44,
    dockPosition: 'bottom',
    dockAutoHide: true,
    dockMagnification: true,
    stageManagerEnabled: true,
    desktopIconsVisible: false,
    ambientCanvasWallpaper: false,
    dnd: true,
    pinnedDockIds: ['finder', 'notes', 'calendar', 'focus', 'settings'],
  },
  {
    id: 'env_developer',
    name: 'Developer Pro',
    description: 'Left vertical Dock, Terminal, Developer Studio, Creator Hub, and Diagnostics tools front-and-center.',
    theme: 'dark',
    accentColor: '#0a84ff',
    dockSize: 46,
    dockPosition: 'left',
    dockAutoHide: false,
    dockMagnification: true,
    stageManagerEnabled: false,
    desktopIconsVisible: true,
    ambientCanvasWallpaper: false,
    dnd: false,
    pinnedDockIds: ['finder', 'terminal', 'code', 'creatorhub', 'browser', 'monitor', 'devtools', 'settings'],
  },
  {
    id: 'env_creative',
    name: 'Creative Lounge',
    description: 'Light Liquid Glass aesthetic with Ambient Aurora canvas motion and creative suite pins.',
    theme: 'light',
    accentColor: '#ff375f',
    dockSize: 52,
    dockPosition: 'bottom',
    dockAutoHide: false,
    dockMagnification: true,
    stageManagerEnabled: false,
    desktopIconsVisible: true,
    ambientCanvasWallpaper: true,
    dnd: false,
    pinnedDockIds: ['finder', 'photos', 'music', 'sketchpad', 'moviestudio', 'notes', 'browser', 'settings'],
  },
  {
    id: 'env_minimal',
    name: 'Minimal Classic',
    description: 'Clean macOS-style bottom Dock without desktop icon clutter.',
    theme: 'dark',
    accentColor: '#30b0c7',
    dockSize: 48,
    dockPosition: 'bottom',
    dockAutoHide: false,
    dockMagnification: true,
    stageManagerEnabled: false,
    desktopIconsVisible: false,
    ambientCanvasWallpaper: false,
    dnd: false,
    pinnedDockIds: ['finder', 'browser', 'notes', 'calendar', 'calculator', 'settings', 'appstore'],
  },
];

export function listCustomEnvironments() {
  try {
    const raw = prefsStorage.get(CUSTOM_ENVS_KEY);
    if (!raw) return [];
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveCustomList(list) {
  prefsStorage.set(CUSTOM_ENVS_KEY, JSON.stringify(list));
}

export function applyDesktopEnvironment(presetOrId) {
  const custom = listCustomEnvironments();
  const target =
    typeof presetOrId === 'string'
      ? [...ENVIRONMENT_PRESETS, ...custom].find((e) => e.id === presetOrId)
      : presetOrId;
  if (!target || typeof target !== 'object') return null;

  const patch = {};
  if (['light', 'dark', 'auto'].includes(target.theme)) patch.theme = target.theme;
  if (typeof target.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(target.accentColor)) {
    patch.accentColor = target.accentColor;
  }
  if (Number.isFinite(Number(target.dockSize))) {
    patch.dockSize = Math.max(36, Math.min(64, Number(target.dockSize)));
  }
  if (['bottom', 'left', 'right'].includes(target.dockPosition)) patch.dockPosition = target.dockPosition;
  if (typeof target.dockAutoHide === 'boolean') patch.dockAutoHide = target.dockAutoHide;
  if (typeof target.dockMagnification === 'boolean') patch.dockMagnification = target.dockMagnification;
  if (typeof target.stageManagerEnabled === 'boolean') patch.stageManagerEnabled = target.stageManagerEnabled;
  if (typeof target.desktopIconsVisible === 'boolean') patch.desktopIconsVisible = target.desktopIconsVisible;
  if (typeof target.ambientCanvasWallpaper === 'boolean') patch.ambientCanvasWallpaper = target.ambientCanvasWallpaper;
  if (typeof target.dnd === 'boolean') patch.dnd = target.dnd;
  if (Array.isArray(target.pinnedDockIds) && target.pinnedDockIds.length > 0) {
    patch.pinnedDockIds = target.pinnedDockIds.map((id) => String(id));
  }
  if (typeof target.wallpaperId === 'string' && target.wallpaperId) {
    patch.wallpaperId = target.wallpaperId;
  }

  // Never close open windows when switching desktop environments
  sysState.updatePref(patch);
  return target;
}

export function saveCustomEnvironment(name, description = '') {
  const cleanName = String(name || '').trim().slice(0, 60);
  if (!cleanName) throw new Error('Environment name is required.');
  const p = sysState.prefs;
  const env = {
    id: `env_custom_${Date.now().toString(36)}`,
    name: cleanName,
    description: String(description || 'User-saved desktop environment preset').trim().slice(0, 140),
    isCustom: true,
    createdAt: Date.now(),
    theme: p.theme || 'dark',
    accentColor: p.accentColor || '#0a84ff',
    dockSize: Number(p.dockSize || 48),
    dockPosition: p.dockPosition || 'bottom',
    dockAutoHide: Boolean(p.dockAutoHide),
    dockMagnification: p.dockMagnification !== false,
    stageManagerEnabled: Boolean(p.stageManagerEnabled),
    desktopIconsVisible: p.desktopIconsVisible !== false,
    ambientCanvasWallpaper: Boolean(p.ambientCanvasWallpaper),
    dnd: Boolean(p.dnd),
    wallpaperId: p.wallpaperId || 'alpine-aurora',
    pinnedDockIds: [...(p.pinnedDockIds || [])],
  };
  const next = [env, ...listCustomEnvironments()].slice(0, 12);
  saveCustomList(next);
  return env;
}

export function deleteCustomEnvironment(id) {
  const next = listCustomEnvironments().filter((e) => e.id !== id);
  saveCustomList(next);
  return next;
}

export function exportEnvironmentJson(env) {
  if (!env || typeof env !== 'object') return null;
  return JSON.stringify(
    {
      format: ENVIRONMENT_SNAPSHOT_FORMAT,
      exportedAt: new Date().toISOString(),
      environment: env,
    },
    null,
    2
  );
}

export function importEnvironmentJson(rawJson) {
  let parsed;
  try {
    parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
  } catch {
    return { ok: false, error: 'Invalid JSON syntax in environment file.' };
  }
  const env = parsed?.environment && parsed?.format === ENVIRONMENT_SNAPSHOT_FORMAT ? parsed.environment : parsed;
  if (!env || typeof env !== 'object' || !String(env.name || '').trim()) {
    return { ok: false, error: 'Missing required desktop environment metadata.' };
  }
  const saved = {
    ...env,
    id: `env_custom_${Date.now().toString(36)}`,
    name: String(env.name).trim().slice(0, 60),
    isCustom: true,
    importedAt: Date.now(),
  };
  const next = [saved, ...listCustomEnvironments()].slice(0, 12);
  saveCustomList(next);
  return { ok: true, environment: saved };
}
