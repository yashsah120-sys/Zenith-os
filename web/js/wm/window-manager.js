import { bus, OS_EVENTS } from '../core/events.js';
import { prefsStorage } from '../core/storage.js';
import { sysState } from '../core/state.js';
import { logActivity } from '../core/timeline.js';
import { openHandoffSheet } from '../core/interconnect.js';
import { runtime, normalizeAppManifest } from '../core/runtime.js';

const BOUNDS_KEY = 'aether_window_bounds_v1';
const SESSION_KEY_PREFIX = 'zenith_session_windows_v1_';
const STAGE_GROUPS_KEY = 'zenith_stage_groups_v1';
export const SESSION_RESTORE_PENDING_KEY = 'zenith_session_restoring_v1';

export const WORKSPACE_PRESETS = [
  { id: 'study', name: 'Study', icon: '📚', description: 'Notes, Browser & Focus Workspace', focusLabel: 'Study Session', appIds: ['notes', 'browser'] },
  { id: 'work', name: 'Work', icon: '💼', description: 'Mail, Calendar & Documents', focusLabel: 'Deep Work', appIds: ['finder', 'calendar', 'mail'] },
  { id: 'coding', name: 'Coding', icon: '⌘', description: 'Code Studio, Terminal & Browser', focusLabel: 'Dev Sprint', appIds: ['code', 'terminal'] },
  { id: 'gaming', name: 'Gaming', icon: '🎮', description: 'Media, Retro & Do Not Disturb', focusLabel: 'Play Mode', appIds: ['player'] },
];

export function sanitizeStageGroupName(name) {
  const clean = String(name || '').trim().replace(/\s+/g, ' ').slice(0, 24);
  if (!clean || clean.toLowerCase() === 'all') return '';
  return clean;
}

export function sanitizeSessionContext(ctx) {
  if (!ctx || typeof ctx !== 'object' || Array.isArray(ctx)) return null;
  const ALLOWED_KEYS = ['tab', 'folderId', 'nodeId', 'url', 'noteId', 'query', 'name', 'htmlPreviewNodeId', 'vfsNodeId'];
  const clean = {};
  let hasAny = false;
  for (const key of ALLOWED_KEYS) {
    if (!(key in ctx)) continue;
    const val = ctx[key];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (!trimmed || trimmed.length > 512 || trimmed.startsWith('data:')) continue;
      clean[key] = trimmed;
      hasAny = true;
    } else if (typeof val === 'number' && Number.isFinite(val)) {
      clean[key] = val;
      hasAny = true;
    }
  }
  return hasAny ? clean : null;
}

export function validateSessionRecord(item, validSpaceIds = [1]) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  if (typeof item.appId !== 'string' || !item.appId.trim()) return null;
  const fallbackSpace = validSpaceIds[0] || 1;
  const space = validSpaceIds.includes(item.space) ? item.space : fallbackSpace;
  let bounds = null;
  if (item.bounds && typeof item.bounds === 'object') {
    const { left, top, width, height } = item.bounds;
    if (
      Number.isFinite(left) &&
      Number.isFinite(top) &&
      Number.isFinite(width) &&
      Number.isFinite(height) &&
      width >= 200 &&
      height >= 160 &&
      width <= 5000 &&
      height <= 5000
    ) {
      bounds = { left, top, width, height };
    }
  }
  const context = sanitizeSessionContext(item.context);
  return {
    appId: item.appId.trim(),
    space,
    minimized: Boolean(item.minimized),
    maximized: Boolean(item.maximized),
    bounds,
    ...(context ? { context } : {}),
  };
}

export function inspectRawSessionJson(rawJson, validSpaceIds = [1]) {
  if (rawJson === null || rawJson === undefined || String(rawJson).trim() === '') {
    return { status: 'empty', items: [], skippedCount: 0, error: null };
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { status: 'corrupt', items: [], skippedCount: 0, error: `Malformed session JSON: ${err?.message || 'parse error'}` };
  }
  if (!Array.isArray(parsed)) {
    return { status: 'corrupt', items: [], skippedCount: 0, error: 'Saved session must be an array of window records.' };
  }
  if (parsed.length === 0) {
    return { status: 'empty', items: [], skippedCount: 0, error: null };
  }
  const items = [];
  let skippedCount = 0;
  for (const rawItem of parsed.slice(0, 12)) {
    const clean = validateSessionRecord(rawItem, validSpaceIds);
    if (clean) items.push(clean);
    else skippedCount += 1;
  }
  if (items.length === 0) {
    return { status: 'corrupt', items: [], skippedCount, error: 'All saved window entries in the session were invalid.' };
  }
  return { status: 'valid', items, skippedCount, error: null };
}

export function buildWorkspaceLayoutSnapshot(name, windowsList = [], activeSpace = 1, validSpaceIds = [1], appearance = null) {
  const cleanName = String(name || '').trim().slice(0, 48) || `Workspace Layout ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  const cleanWindows = [];
  for (const w of windowsList) {
    const rec = validateSessionRecord(w, validSpaceIds);
    if (rec) cleanWindows.push(rec);
  }
  const now = Date.now();
  const cleanAppearance =
    appearance && typeof appearance === 'object'
      ? {
          ...(typeof appearance.theme === 'string' && ['light', 'dark', 'auto'].includes(appearance.theme) ? { theme: appearance.theme } : {}),
          ...(typeof appearance.dockPosition === 'string' && ['bottom', 'left', 'right'].includes(appearance.dockPosition)
            ? { dockPosition: appearance.dockPosition }
            : {}),
          ...(typeof appearance.stageManagerEnabled === 'boolean' ? { stageManagerEnabled: appearance.stageManagerEnabled } : {}),
        }
      : null;
  return {
    id: `wlay_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    name: cleanName,
    activeSpace: validSpaceIds.includes(activeSpace) ? activeSpace : validSpaceIds[0] || 1,
    windows: cleanWindows,
    ...(cleanAppearance && Object.keys(cleanAppearance).length ? { appearance: cleanAppearance } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export function validateWorkspaceLayout(layout, validSpaceIds = [1]) {
  if (!layout || typeof layout !== 'object' || Array.isArray(layout)) return null;
  if (typeof layout.id !== 'string' || !layout.id.trim()) return null;
  const cleanWindows = [];
  if (Array.isArray(layout.windows)) {
    for (const w of layout.windows.slice(0, 12)) {
      const clean = validateSessionRecord(w, validSpaceIds);
      if (clean) cleanWindows.push(clean);
    }
  }
  const rawApp = layout.appearance && typeof layout.appearance === 'object' ? layout.appearance : null;
  const cleanAppearance = rawApp
    ? {
        ...(typeof rawApp.theme === 'string' && ['light', 'dark', 'auto'].includes(rawApp.theme) ? { theme: rawApp.theme } : {}),
        ...(typeof rawApp.dockPosition === 'string' && ['bottom', 'left', 'right'].includes(rawApp.dockPosition)
          ? { dockPosition: rawApp.dockPosition }
          : {}),
        ...(typeof rawApp.stageManagerEnabled === 'boolean' ? { stageManagerEnabled: rawApp.stageManagerEnabled } : {}),
      }
    : null;
  return {
    id: layout.id.trim(),
    name: String(layout.name || 'Workspace Layout').trim().slice(0, 48) || 'Workspace Layout',
    activeSpace: validSpaceIds.includes(layout.activeSpace) ? layout.activeSpace : validSpaceIds[0] || 1,
    windows: cleanWindows,
    ...(cleanAppearance && Object.keys(cleanAppearance).length ? { appearance: cleanAppearance } : {}),
    createdAt: Number(layout.createdAt) || Date.now(),
    updatedAt: Number(layout.updatedAt) || Date.now(),
  };
}

class WindowManager {
  constructor() {
    this.windows = new Map();
    this.focusOrder = [];
    this.zCounter = 100;
    this.focusedId = null;
    this.savedBounds = prefsStorage.get(BOUNDS_KEY, {});
    this.layerEl = null;
    this.snapPreviewEl = null;
    this._restoring = false;
    this.stageGroups = prefsStorage.get(STAGE_GROUPS_KEY, ['Main', 'Research', 'Studio']);
    if (!Array.isArray(this.stageGroups) || !this.stageGroups.length) {
      this.stageGroups = ['Main', 'Research', 'Studio'];
    }
    this.activeStageGroup = 'All';
  }

  init() {
    this.layerEl = document.getElementById('windows-layer');
    this.snapPreviewEl = document.getElementById('snap-preview');
    runtime.attachWindowManager(this);
    window.addEventListener('resize', () => {
      this.clampAllToViewport();
      this.renderStageManagerRail();
    });
    bus.on('prefs:changed', () => {
      this.clampAllToViewport();
      this.renderStageManagerRail();
    });
    bus.on('wm:changed', () => this.renderStageManagerRail());
    document.addEventListener('fullscreenchange', () => {
      if (!document.fullscreenElement) {
        for (const w of this.windows.values()) {
          if (w.fullscreen) {
            w.fullscreen = false;
            w.el.classList.remove('fullscreen-mode');
            if (w.preMaximizeBounds) this.applyBounds(w, w.preMaximizeBounds);
          }
        }
      }
      this.clampAllToViewport();
      this.renderStageManagerRail();
    });
  }

  getSessionKey() {
    const pid = sysState.prefs.activeProfileId || 'prof_default';
    return `${SESSION_KEY_PREFIX}${pid}`;
  }

  inspectSavedSession() {
    if (sysState.prefs.guestMode) {
      return { status: 'empty', items: [], skippedCount: 0, error: null, crashLoopDetected: false };
    }
    const validSpaces = (sysState.prefs.spaces || []).map((s) => s.id);
    let rawJson = null;
    let crashLoopDetected = false;
    try {
      rawJson = typeof localStorage !== 'undefined' ? localStorage.getItem(this.getSessionKey()) : null;
      crashLoopDetected = typeof localStorage !== 'undefined' && localStorage.getItem(SESSION_RESTORE_PENDING_KEY) === '1';
    } catch {
      rawJson = null;
    }
    const inspected = inspectRawSessionJson(rawJson, validSpaces);
    return { ...inspected, crashLoopDetected };
  }

  clearSavedSession() {
    prefsStorage.remove(this.getSessionKey());
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(SESSION_RESTORE_PENDING_KEY);
      }
    } catch {}
    return true;
  }

  extractWindowContext(winObj) {
    if (!winObj) return null;
    if (typeof winObj.onGetSessionContext === 'function') {
      try {
        const dyn = sanitizeSessionContext(winObj.onGetSessionContext());
        if (dyn) return dyn;
      } catch {}
    }
    return sanitizeSessionContext(winObj.lastLaunchContext);
  }

  saveSession() {
    if (this._restoring || sysState.prefs.guestMode) return;
    const list = [...this.windows.values()].map((w) => {
      const ctx = this.extractWindowContext(w);
      return {
        appId: w.appId,
        space: w.space,
        minimized: w.minimized,
        maximized: w.maximized,
        bounds: w.bounds,
        ...(ctx ? { context: ctx } : {}),
      };
    });
    prefsStorage.set(this.getSessionKey(), list);
  }

  async restoreSession(getAppById) {
    if (sysState.prefs.guestMode || sysState.prefs.sessionRestoreEnabled === false) {
      return { ok: true, restoredCount: 0, skipped: 0 };
    }
    const inspected = this.inspectSavedSession();
    if (inspected.status !== 'valid' || inspected.items.length === 0) {
      return { ok: inspected.status !== 'corrupt', restoredCount: 0, skipped: inspected.skippedCount, error: inspected.error };
    }

    const validSpaces = (sysState.prefs.spaces || []).map((s) => s.id);
    const seenSingletons = new Set();
    let skipped = inspected.skippedCount;
    let restoredCount = 0;

    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(SESSION_RESTORE_PENDING_KEY, '1');
    } catch {}

    this._restoring = true;
    try {
      for (const rawItem of inspected.items.slice(0, 8)) {
        const item = validateSessionRecord(rawItem, validSpaces);
        if (!item) {
          skipped++;
          continue;
        }
        try {
          const appDef = await getAppById(item.appId);
          if (!appDef) {
            skipped++;
            continue;
          }
          const manifest = appDef.entry ? appDef : normalizeAppManifest(appDef);
          const allowMulti = Boolean(manifest?.windowConfig?.multiWindow);
          if (!allowMulti) {
            if (seenSingletons.has(item.appId)) continue;
            seenSingletons.add(item.appId);
          }
          const winObj = this.openAppWindow(appDef, item.context || null, { silentActivity: true });
          winObj.space = item.space;
          winObj.el.style.display = winObj.space === sysState.prefs.activeSpace ? 'flex' : 'none';
          if (item.bounds) this.applyBounds(winObj, item.bounds);
          if (item.maximized) this.snapWindow(winObj.id, 'max');
          if (item.minimized) this.minimize(winObj.id);
          restoredCount += 1;
        } catch {
          skipped++;
        }
      }
      this.clampAllToViewport();
      if (skipped > 0 && typeof sysState.showToast === 'function') {
        sysState.showToast('Session Recovery', `${skipped} invalid or unavailable saved window entry skipped cleanly.`);
      }
      return { ok: true, restoredCount, skipped };
    } finally {
      this._restoring = false;
      try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(SESSION_RESTORE_PENDING_KEY);
      } catch {}
      this.saveSession();
    }
  }

  getWorkspaceLayouts() {
    const validSpaces = (sysState.prefs.spaces || []).map((s) => s.id);
    const list = Array.isArray(sysState.prefs.savedWorkspaceLayouts) ? sysState.prefs.savedWorkspaceLayouts : [];
    return list.map((l) => validateWorkspaceLayout(l, validSpaces)).filter(Boolean);
  }

  saveCurrentWorkspaceLayout(name) {
    const validSpaces = (sysState.prefs.spaces || []).map((s) => s.id);
    const currentWins = [...this.windows.values()].map((w) => {
      const ctx = this.extractWindowContext(w);
      return {
        appId: w.appId,
        space: w.space,
        minimized: w.minimized,
        maximized: w.maximized,
        bounds: w.bounds,
        ...(ctx ? { context: ctx } : {}),
      };
    });
    const snap = buildWorkspaceLayoutSnapshot(name, currentWins, sysState.prefs.activeSpace, validSpaces, {
      theme: sysState.prefs.theme,
      dockPosition: sysState.prefs.dockPosition,
      stageManagerEnabled: Boolean(sysState.prefs.stageManagerEnabled),
    });
    const existing = this.getWorkspaceLayouts();
    const next = [snap, ...existing].slice(0, 16);
    sysState.updatePref({ savedWorkspaceLayouts: next });
    bus.emit('wm:changed');
    return snap;
  }

  exportWorkspaceLayoutJson(id) {
    const layout = this.getWorkspaceLayouts().find((l) => l.id === id);
    if (!layout) return null;
    return JSON.stringify({ format: 'zenith-workspace-layout-v1', layout }, null, 2);
  }

  importWorkspaceLayoutJson(rawJson) {
    let parsed;
    try {
      parsed = JSON.parse(String(rawJson || ''));
    } catch {
      return { ok: false, error: 'Invalid workspace layout JSON file.' };
    }
    const candidate = parsed?.layout && typeof parsed.layout === 'object' ? parsed.layout : parsed;
    if (!candidate || typeof candidate !== 'object' || !Array.isArray(candidate.windows)) {
      return { ok: false, error: 'Missing valid windows array in workspace layout.' };
    }
    const validSpaces = (sysState.prefs.spaces || []).map((s) => s.id);
    const withId = {
      ...candidate,
      id: `wlay_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    };
    const validated = validateWorkspaceLayout(withId, validSpaces);
    if (!validated) return { ok: false, error: 'Workspace layout could not be validated.' };
    const existing = this.getWorkspaceLayouts();
    sysState.updatePref({ savedWorkspaceLayouts: [validated, ...existing].slice(0, 16) });
    bus.emit('wm:changed');
    return { ok: true, layout: validated };
  }

  renameWorkspaceLayout(id, newName) {
    const clean = String(newName || '').trim().slice(0, 48);
    if (!clean) return false;
    const next = this.getWorkspaceLayouts().map((l) => (l.id === id ? { ...l, name: clean, updatedAt: Date.now() } : l));
    sysState.updatePref({ savedWorkspaceLayouts: next });
    bus.emit('wm:changed');
    return true;
  }

  duplicateWorkspaceLayout(id) {
    const existing = this.getWorkspaceLayouts();
    const target = existing.find((l) => l.id === id);
    if (!target) return null;
    const now = Date.now();
    const copy = {
      ...target,
      id: `wlay_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: `${target.name} Copy`.slice(0, 48),
      windows: target.windows.map((w) => ({ ...w, bounds: w.bounds ? { ...w.bounds } : null })),
      createdAt: now,
      updatedAt: now,
    };
    sysState.updatePref({ savedWorkspaceLayouts: [copy, ...existing].slice(0, 16) });
    bus.emit('wm:changed');
    return copy;
  }

  deleteWorkspaceLayout(id) {
    const existing = this.getWorkspaceLayouts();
    const next = existing.filter((l) => l.id !== id);
    if (next.length === existing.length) return false;
    sysState.updatePref({ savedWorkspaceLayouts: next });
    bus.emit('wm:changed');
    return true;
  }

  async restoreWorkspaceLayout(id, getAppById, { applyAppearance = true } = {}) {
    const layout = this.getWorkspaceLayouts().find((l) => l.id === id);
    if (!layout) return { ok: false, error: 'Workspace layout not found.', opened: 0, skippedApps: [] };

    if (applyAppearance && layout.appearance) {
      sysState.updatePref(layout.appearance);
    }

    const validSpaces = (sysState.prefs.spaces || []).map((s) => s.id);
    if (validSpaces.includes(layout.activeSpace)) {
      this.switchSpace(layout.activeSpace);
    }

    // Close clean non-dirty windows before applying layout cleanly
    for (const w of [...this.windows.values()]) {
      if (!w.ctx?.isDirty?.()) {
        this.close(w.id, { force: true });
      }
    }

    let opened = 0;
    const skippedApps = [];
    const seenSingletons = new Set();
    this._restoring = true;
    try {
      for (const item of layout.windows) {
        const appDef = await getAppById(item.appId);
        if (!appDef) {
          skippedApps.push(item.appId);
          continue;
        }
        const manifest = appDef.entry ? appDef : normalizeAppManifest(appDef);
        const allowMulti = Boolean(manifest?.windowConfig?.multiWindow);
        if (!allowMulti) {
          if (seenSingletons.has(item.appId)) continue;
          seenSingletons.add(item.appId);
        }
        const winObj = this.openAppWindow(appDef, item.context || null, { silentActivity: true });
        winObj.space = validSpaces.includes(item.space) ? item.space : sysState.prefs.activeSpace;
        winObj.el.style.display = winObj.space === sysState.prefs.activeSpace ? 'flex' : 'none';
        if (item.bounds) this.applyBounds(winObj, item.bounds);
        if (item.maximized) this.snapWindow(winObj.id, 'max');
        if (item.minimized) this.minimize(winObj.id);
        opened += 1;
      }
      this.clampAllToViewport();
    } finally {
      this._restoring = false;
      this.saveSession();
      bus.emit('wm:changed');
    }

    if (skippedApps.length && typeof sysState.showToast === 'function') {
      sysState.showToast('Layout Restored Partially', `Skipped unavailable app(s): ${skippedApps.join(', ')}`);
    }
    return { ok: true, opened, skippedApps };
  }

  getDesktopBounds() {
    const area = document.getElementById('desktop-area');
    const rect = area ? area.getBoundingClientRect() : { width: window.innerWidth, height: window.innerHeight - 30 };
    const width = Math.max(320, rect.width);
    const height = Math.max(260, rect.height);
    const autoHide = Boolean(sysState.prefs.dockAutoHide);
    const dockPos = width < 720 ? 'bottom' : sysState.prefs.dockPosition || 'bottom';
    const stageOn = Boolean(sysState.prefs.stageManagerEnabled) && width >= 760;
    const dockLeft = dockPos === 'left' && !autoHide ? 84 : 8;
    const rightInset = dockPos === 'right' && !autoHide ? 84 : 8;
    const bottomInset = dockPos === 'bottom' ? (autoHide ? 18 : 86) : 12;
    const leftInset = dockLeft + (stageOn ? 122 : 0);
    return {
      width,
      height,
      dockPos,
      stageOn,
      topInset: 8,
      leftInset,
      rightInset,
      bottomInset,
      dockReserve: bottomInset,
    };
  }

  getStageGroups() {
    return [...new Set((this.stageGroups || ['Main']).filter(Boolean))];
  }

  _persistStageGroups() {
    prefsStorage.set(STAGE_GROUPS_KEY, this.getStageGroups());
  }

  createStageGroup(name) {
    const clean = sanitizeStageGroupName(name);
    if (!clean) return null;
    const existing = this.getStageGroups();
    if (!existing.some((g) => g.toLowerCase() === clean.toLowerCase())) {
      this.stageGroups = [...existing, clean].slice(0, 10);
      this._persistStageGroups();
    }
    this.activeStageGroup = existing.find((g) => g.toLowerCase() === clean.toLowerCase()) || clean;
    bus.emit('wm:changed');
    return this.activeStageGroup;
  }

  renameStageGroup(oldName, newName) {
    const clean = sanitizeStageGroupName(newName);
    if (!clean || !oldName || oldName === 'All') return false;
    this.stageGroups = this.getStageGroups().map((g) => (g === oldName ? clean : g));
    this._persistStageGroups();
    for (const w of this.windows.values()) {
      if (w.stageGroup === oldName) w.stageGroup = clean;
    }
    if (this.activeStageGroup === oldName) this.activeStageGroup = clean;
    bus.emit('wm:changed');
    return true;
  }

  removeStageGroup(name) {
    if (!name || name === 'All' || name === 'Main') return false;
    const next = this.getStageGroups().filter((g) => g !== name);
    this.stageGroups = next.length ? next : ['Main'];
    this._persistStageGroups();
    const fallback = this.stageGroups[0];
    for (const w of this.windows.values()) {
      if (w.stageGroup === name) w.stageGroup = fallback;
    }
    if (this.activeStageGroup === name) this.activeStageGroup = 'All';
    bus.emit('wm:changed');
    return true;
  }

  assignWindowStageGroup(winId, groupName) {
    const w = this.windows.get(winId);
    const clean = sanitizeStageGroupName(groupName);
    if (!w || !clean) return false;
    if (!this.getStageGroups().includes(clean)) {
      this.stageGroups = [...this.getStageGroups(), clean].slice(0, 10);
      this._persistStageGroups();
    }
    w.stageGroup = clean;
    bus.emit('wm:changed');
    return true;
  }

  switchStageGroup(groupName) {
    const target = !groupName || groupName === 'All' ? 'All' : groupName;
    this.activeStageGroup = target;
    const activeSpace = sysState.prefs.activeSpace;
    const spaceWins = [...this.windows.values()].filter((w) => w.space === activeSpace);
    if (target === 'All') {
      for (const w of spaceWins) {
        if (w.minimized && w._stageMinimized) {
          w._stageMinimized = false;
          w.minimized = false;
          w.el.classList.remove('minimized');
        }
      }
      this.focusTopVisible();
    } else {
      let topMatch = null;
      for (const w of spaceWins) {
        const grp = w.stageGroup || 'Main';
        if (grp === target) {
          w._stageMinimized = false;
          if (w.minimized) {
            w.minimized = false;
            w.el.classList.remove('minimized');
          }
          topMatch = w;
        } else if (!w.minimized) {
          w._stageMinimized = true;
          w.minimized = true;
          w.el.classList.add('minimized');
        }
      }
      if (topMatch) this.focus(topMatch.id);
      else this.focusTopVisible();
    }
    this.saveSession();
    bus.emit('wm:changed');
    return target;
  }

  renderStageManagerRail() {
    const desktopArea = document.getElementById('desktop-area');
    if (!desktopArea) return;
    const desk = this.getDesktopBounds();
    let rail = document.getElementById('stage-manager-rail');

    const spaceWindows = [...this.windows.values()].filter((w) => w.space === sysState.prefs.activeSpace);
    if (!desk.stageOn || spaceWindows.length === 0) {
      if (rail) rail.remove();
      return;
    }

    if (!rail) {
      rail = document.createElement('aside');
      rail.id = 'stage-manager-rail';
      rail.className = 'stage-manager-rail';
      rail.setAttribute('aria-label', 'Stage Manager');
      desktopArea.appendChild(rail);
    }

    const leftOffset = desk.dockPos === 'left' && !sysState.prefs.dockAutoHide ? 82 : 8;
    rail.style.left = `${leftOffset}px`;
    rail.style.bottom = `${Math.max(12, desk.bottomInset + 6)}px`;

    const groups = this.getStageGroups();
    const groupsHeader = `
      <div class="stage-groups-bar">
        <div class="stage-groups-title">
          <span>Stage Groups</span>
          <button type="button" class="stage-group-add" id="sm-add-group" title="New Stage Group">+</button>
        </div>
        <div class="stage-group-chips">
          <button type="button" class="stage-group-chip ${this.activeStageGroup === 'All' ? 'active' : ''}" data-sm-grp="All">All</button>
          ${groups
            .map(
              (g) => `
            <button type="button" class="stage-group-chip ${this.activeStageGroup === g ? 'active' : ''}" data-sm-grp="${escapeHtml(g)}" title="Switch to group ${escapeHtml(g)}">${escapeHtml(g)}</button>`
            )
            .join('')}
        </div>
        ${
          this.activeStageGroup !== 'All'
            ? `<div style="display:flex;gap:4px;margin-top:3px;">
                 <button type="button" class="stage-group-mini" id="sm-ren-group" title="Rename active group">✎ Rename</button>
                 ${this.activeStageGroup !== 'Main' ? '<button type="button" class="stage-group-mini danger" id="sm-del-group" title="Remove active group">×</button>' : ''}
               </div>`
            : ''
        }
      </div>
    `;

    rail.innerHTML =
      groupsHeader +
      spaceWindows
        .map((w) => {
          const iconHtml = w.manifest?.icon || '';
          const isActive = w.id === this.focusedId && !w.minimized;
          const statusText = isActive ? 'Active' : w.minimized ? 'Minimized' : 'Open';
          const wGroup = w.stageGroup || 'Main';
          const inGroup = this.activeStageGroup === 'All' || wGroup === this.activeStageGroup;
          return `
            <div class="stage-manager-pill ${isActive ? 'active' : ''} ${inGroup ? '' : 'dimmed'}" data-sm-win="${w.id}" role="button" tabindex="0" title="${escapeHtml(w.title)}">
              <div class="stage-manager-pill-head">
                <span class="stage-manager-pill-icon">${iconHtml}</span>
                <button class="stage-manager-pill-close" data-sm-close="${w.id}" title="Close ${escapeHtml(w.title)}" aria-label="Close">×</button>
              </div>
              <div class="stage-manager-pill-title">${escapeHtml(w.title)}</div>
              <div class="stage-manager-pill-state">${statusText} · ${escapeHtml(wGroup)}</div>
              <select class="stage-group-select" data-sm-assign="${w.id}" aria-label="Assign Stage Group">
                ${groups.map((g) => `<option value="${escapeHtml(g)}" ${g === wGroup ? 'selected' : ''}>${escapeHtml(g)}</option>`).join('')}
              </select>
            </div>`;
        })
        .join('');

    rail.querySelector('#sm-add-group')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const gName = window.prompt ? window.prompt('New Stage Manager Group name:', `Group ${groups.length + 1}`) : '';
      if (gName && gName.trim()) {
        this.createStageGroup(gName.trim());
      }
    });
    rail.querySelector('#sm-ren-group')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const cur = this.activeStageGroup;
      const next = window.prompt ? window.prompt(`Rename Stage Group "${cur}":`, cur) : '';
      if (next && next.trim()) this.renameStageGroup(cur, next.trim());
    });
    rail.querySelector('#sm-del-group')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.removeStageGroup(this.activeStageGroup);
    });
    rail.querySelectorAll('[data-sm-grp]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.switchStageGroup(btn.dataset.smGrp);
      })
    );
    rail.querySelectorAll('[data-sm-assign]').forEach((sel) => {
      sel.addEventListener('click', (e) => e.stopPropagation());
      sel.addEventListener('change', (e) => {
        e.stopPropagation();
        this.assignWindowStageGroup(sel.dataset.smAssign, sel.value);
      });
    });

    rail.querySelectorAll('[data-sm-win]').forEach((pill) => {
      const wid = pill.dataset.smWin;
      pill.addEventListener('click', (e) => {
        if (e.target.closest('[data-sm-close]') || e.target.closest('[data-sm-assign]')) return;
        const winObj = this.windows.get(wid);
        if (!winObj) return;
        if (winObj.minimized) this.restore(wid);
        else this.focus(wid);
      });
      pill.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (e.target.closest('[data-sm-assign]')) return;
          e.preventDefault();
          const winObj = this.windows.get(wid);
          if (!winObj) return;
          if (winObj.minimized) this.restore(wid);
          else this.focus(wid);
        }
      });
    });

    rail.querySelectorAll('[data-sm-close]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.close(btn.dataset.smClose);
      });
    });
  }

  openAppWindow(appDef, launchContext = null, opts = {}) {
    const manifest = appDef.entry ? appDef : normalizeAppManifest(appDef);
    const allowMulti = Boolean(manifest?.windowConfig?.multiWindow || launchContext?.forceNewWindow);
    if (!allowMulti) {
      const existing = [...this.windows.values()].find((w) => w.appId === appDef.id);
      if (existing) {
        const inst = runtime.instances.get(existing.instanceId);
        if (inst?.state === 'suspended') {
          runtime.resumeInstance(existing.instanceId);
        }
        if (existing.space !== sysState.prefs.activeSpace) {
          this.switchSpace(existing.space);
        }
        if (existing.minimized) this.restore(existing.id);
        this.focus(existing.id);
        if (launchContext && existing.onLaunchContext) {
          try {
            existing.onLaunchContext(launchContext);
          } catch (err) {
            runtime.handleFailure(existing.instanceId, err);
          }
        }
        return existing;
      }
    }

    const desk = this.getDesktopBounds();
    const isMobile = desk.width < 680;
    const saved = this.savedBounds[appDef.id];
    const offset = (this.windows.size % 6) * 24;
    const usableW = Math.max(280, desk.width - desk.leftInset - desk.rightInset);
    const usableH = Math.max(220, desk.height - desk.topInset - desk.bottomInset);

    let width = saved?.width || appDef.defaultWidth || 760;
    let height = saved?.height || appDef.defaultHeight || 520;
    let left = saved?.left ?? Math.max(desk.leftInset, desk.leftInset + (usableW - width) / 2 + offset);
    let top = saved?.top ?? Math.max(desk.topInset, desk.topInset + (usableH - height) / 2 + offset);

    if (isMobile) {
      width = Math.max(290, desk.width - 12);
      height = Math.max(260, desk.height - desk.bottomInset - 10);
      left = 6;
      top = 6;
    } else {
      width = Math.min(width, usableW);
      height = Math.min(height, usableH);
      left = Math.max(desk.leftInset, Math.min(left, desk.width - desk.rightInset - width));
      top = Math.max(desk.topInset, Math.min(top, desk.height - desk.bottomInset - height));
    }

    const id = `win_${appDef.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const winEl = document.createElement('section');
    winEl.className = 'app-window opening';
    winEl.id = id;
    winEl.setAttribute('role', 'dialog');
    winEl.setAttribute('aria-label', appDef.name);
    winEl.style.left = `${left}px`;
    winEl.style.top = `${top}px`;
    winEl.style.width = `${width}px`;
    winEl.style.height = `${height}px`;

    winEl.innerHTML = `
      <header class="window-titlebar">
        <div class="window-controls">
          <button class="traffic-btn traffic-close" title="Close" aria-label="Close window"><span class="traffic-glyph">×</span></button>
          <button class="traffic-btn traffic-min" title="Minimize" aria-label="Minimize window"><span class="traffic-glyph">−</span></button>
          <button class="traffic-btn traffic-max" title="Maximize / Restore" aria-label="Maximize window"><span class="traffic-glyph">+</span></button>
        </div>
        <div class="window-title-wrap">
          <span class="window-title-icon" aria-hidden="true">${manifest?.icon || appDef.icon || ''}</span>
          <div class="window-title">${escapeHtml(appDef.name)}</div>
        </div>
        <div class="window-actions-right">
          <button class="window-snap-btn window-connect-btn" title="Connected Apps & Send To" aria-label="Connected Apps">⇄</button>
          <button class="window-snap-btn" data-snap="left" title="Snap Left Half" aria-label="Snap Left">◧</button>
          <button class="window-snap-btn" data-snap="right" title="Snap Right Half" aria-label="Snap Right">◨</button>
          <button class="window-snap-btn" data-snap="fullscreen" title="Toggle Fullscreen" aria-label="Fullscreen">⛶</button>
        </div>
      </header>
      <div class="window-content"></div>
      <div class="resize-handle resize-n" data-dir="n"></div>
      <div class="resize-handle resize-s" data-dir="s"></div>
      <div class="resize-handle resize-e" data-dir="e"></div>
      <div class="resize-handle resize-w" data-dir="w"></div>
      <div class="resize-handle resize-ne" data-dir="ne"></div>
      <div class="resize-handle resize-nw" data-dir="nw"></div>
      <div class="resize-handle resize-se" data-dir="se"></div>
      <div class="resize-handle resize-sw" data-dir="sw"></div>
    `;

    const winObj = {
      id,
      appId: appDef.id,
      instanceId: null,
      ctx: null,
      manifest,
      lastLaunchContext: launchContext || null,
      title: appDef.name,
      el: winEl,
      contentEl: winEl.querySelector('.window-content'),
      titleEl: winEl.querySelector('.window-title'),
      bounds: { left, top, width, height },
      preMaximizeBounds: null,
      maximized: false,
      fullscreen: false,
      minimized: false,
      space: sysState.prefs.activeSpace,
      stageGroup: this.activeStageGroup && this.activeStageGroup !== 'All' ? this.activeStageGroup : 'Main',
      minWidth: manifest?.windowConfig?.minWidth || appDef.minWidth || 280,
      minHeight: manifest?.windowConfig?.minHeight || appDef.minHeight || 220,
      cleanup: null,
      onLaunchContext: null,
      onGetHandoff: null,
      onGetSessionContext: null,
      setTitle: (newTitle) => {
        winObj.title = newTitle;
        winObj.titleEl.textContent = newTitle;
        winObj.el.setAttribute('aria-label', newTitle);
        bus.emit('wm:changed');
      },
    };

    const inst = runtime.createInstanceRecord(manifest, winObj);
    winObj.instanceId = inst.instanceId;
    winObj.ctx = inst.ctx;

    this.windows.set(id, winObj);
    this.layerEl.appendChild(winEl);

    setTimeout(() => winEl.classList.remove('opening'), 280);

    this.attachWindowInteractions(winObj);

    const mountFn = typeof appDef.mount === 'function' ? appDef.mount : manifest?.entry?.mount;
    if (typeof mountFn === 'function') {
      try {
        const mountResult = mountFn(winObj.contentEl, winObj, launchContext, inst.ctx);
        if (mountResult && typeof mountResult.then === 'function') {
          mountResult
            .then((resolved) => {
              if (typeof resolved === 'function') {
                winObj.cleanup = resolved;
              } else if (resolved && typeof resolved === 'object') {
                winObj.cleanup = resolved.cleanup || null;
                winObj.onLaunchContext = resolved.onContext || null;
                winObj.onGetHandoff = resolved.onGetHandoff || null;
                winObj.onGetSessionContext = resolved.onGetSessionContext || null;
              }
              if (inst.state === 'launching') runtime.markRunning(inst.instanceId);
            })
            .catch((err) => runtime.handleFailure(inst.instanceId, err));
        } else {
          if (typeof mountResult === 'function') {
            winObj.cleanup = mountResult;
          } else if (mountResult && typeof mountResult === 'object') {
            winObj.cleanup = mountResult.cleanup || null;
            winObj.onLaunchContext = mountResult.onContext || null;
            winObj.onGetHandoff = mountResult.onGetHandoff || null;
            winObj.onGetSessionContext = mountResult.onGetSessionContext || null;
          }
          runtime.markRunning(inst.instanceId);
        }
      } catch (err) {
        runtime.handleFailure(inst.instanceId, err);
      }
    } else {
      runtime.markRunning(inst.instanceId);
    }

    this.focus(id);
    this.saveAppBounds(winObj);
    this.saveSession();
    bus.emit('wm:changed');
    if (!opts.silentActivity) {
      logActivity({ type: 'app', appId: appDef.id, title: `Opened ${appDef.name}` });
    }
    return winObj;
  }

  attachWindowInteractions(winObj) {
    const { el } = winObj;
    const titlebar = el.querySelector('.window-titlebar');

    el.addEventListener('pointerdown', () => this.focus(winObj.id));

    el.querySelector('.traffic-close').addEventListener('click', (e) => {
      e.stopPropagation();
      this.close(winObj.id);
    });
    el.querySelector('.traffic-min').addEventListener('click', (e) => {
      e.stopPropagation();
      this.minimize(winObj.id);
    });
    el.querySelector('.traffic-max').addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleMaximize(winObj.id);
    });

    el.querySelector('.window-connect-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      let payload = null;
      if (typeof winObj.onGetHandoff === 'function') {
        try {
          payload = winObj.onGetHandoff();
        } catch (err) {
          runtime.handleFailure(winObj.instanceId, err);
        }
      }
      openHandoffSheet({ sourceApp: winObj.appId, title: winObj.title, ...(payload || {}) });
    });

    el.querySelectorAll('.window-snap-btn:not(.window-connect-btn)').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (btn.dataset.snap === 'fullscreen') {
          this.toggleFullscreen(winObj.id);
        } else {
          this.snapWindow(winObj.id, btn.dataset.snap);
        }
      });
    });

    titlebar.addEventListener('dblclick', (e) => {
      if (e.target.closest('button')) return;
      this.toggleMaximize(winObj.id);
    });

    titlebar.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      this.focus(winObj.id);

      const startX = e.clientX;
      const startY = e.clientY;
      let startLeft = winObj.bounds.left;
      let startTop = winObj.bounds.top;
      let snapZone = null;

      if ((winObj.maximized || winObj.fullscreen) && winObj.preMaximizeBounds) {
        const ratio = (startX - winObj.bounds.left) / winObj.bounds.width;
        const restoredW = winObj.preMaximizeBounds.width;
        startLeft = Math.max(8, startX - restoredW * ratio);
        startTop = 8;
        winObj.maximized = false;
        winObj.fullscreen = false;
        el.classList.remove('fullscreen-mode');
        this.applyBounds(winObj, {
          left: startLeft,
          top: startTop,
          width: restoredW,
          height: winObj.preMaximizeBounds.height,
        });
      }

      titlebar.setPointerCapture(e.pointerId);

      const onMove = (ev) => {
        const desk = this.getDesktopBounds();
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const nextLeft = Math.max(-winObj.bounds.width + 120, Math.min(desk.width - 120, startLeft + dx));
        const nextTop = Math.max(0, Math.min(desk.height - 60, startTop + dy));
        this.applyBounds(winObj, { ...winObj.bounds, left: nextLeft, top: nextTop });

        if (ev.clientX <= 16) snapZone = 'left';
        else if (ev.clientX >= window.innerWidth - 16) snapZone = 'right';
        else if (ev.clientY <= 38) snapZone = 'max';
        else snapZone = null;

        this.renderSnapPreview(snapZone);
      };

      const onUp = () => {
        titlebar.removeEventListener('pointermove', onMove);
        titlebar.removeEventListener('pointerup', onUp);
        titlebar.removeEventListener('pointercancel', onUp);
        this.renderSnapPreview(null);
        if (snapZone) {
          this.snapWindow(winObj.id, snapZone);
        } else {
          this.saveAppBounds(winObj);
          this.saveSession();
        }
      };

      titlebar.addEventListener('pointermove', onMove);
      titlebar.addEventListener('pointerup', onUp);
      titlebar.addEventListener('pointercancel', onUp);
    });

    el.querySelectorAll('.resize-handle').forEach((handle) => {
      handle.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.focus(winObj.id);
        winObj.maximized = false;
        winObj.fullscreen = false;
        el.classList.remove('fullscreen-mode');

        const dir = handle.dataset.dir;
        const startX = e.clientX;
        const startY = e.clientY;
        const startBounds = { ...winObj.bounds };
        handle.setPointerCapture(e.pointerId);

        const onMove = (ev) => {
          const desk = this.getDesktopBounds();
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          let { left, top, width, height } = startBounds;

          if (dir.includes('e')) {
            width = Math.max(winObj.minWidth, Math.min(desk.width - left, startBounds.width + dx));
          }
          if (dir.includes('s')) {
            height = Math.max(winObj.minHeight, Math.min(desk.height - top - 16, startBounds.height + dy));
          }
          if (dir.includes('w')) {
            const maxDelta = startBounds.width - winObj.minWidth;
            const clampedDx = Math.min(maxDelta, Math.max(-startBounds.left, dx));
            left = startBounds.left + clampedDx;
            width = startBounds.width - clampedDx;
          }
          if (dir.includes('n')) {
            const maxDelta = startBounds.height - winObj.minHeight;
            const clampedDy = Math.min(maxDelta, Math.max(-startBounds.top, dy));
            top = startBounds.top + clampedDy;
            height = startBounds.height - clampedDy;
          }

          this.applyBounds(winObj, { left, top, width, height });
        };

        const onUp = () => {
          handle.removeEventListener('pointermove', onMove);
          handle.removeEventListener('pointerup', onUp);
          handle.removeEventListener('pointercancel', onUp);
          this.saveAppBounds(winObj);
          this.saveSession();
        };

        handle.addEventListener('pointermove', onMove);
        handle.addEventListener('pointerup', onUp);
        handle.addEventListener('pointercancel', onUp);
      });
    });
  }

  renderSnapPreview(zone) {
    if (!this.snapPreviewEl) return;
    if (!zone) {
      this.snapPreviewEl.classList.add('hidden');
      return;
    }
    const desk = this.getDesktopBounds();
    const usableW = Math.max(280, desk.width - desk.leftInset - desk.rightInset);
    this.snapPreviewEl.classList.remove('hidden');
    if (zone === 'left') {
      this.snapPreviewEl.style.left = `${desk.leftInset}px`;
      this.snapPreviewEl.style.width = `${Math.floor(usableW / 2 - 4)}px`;
    } else if (zone === 'right') {
      this.snapPreviewEl.style.left = `${Math.floor(desk.leftInset + usableW / 2 + 4)}px`;
      this.snapPreviewEl.style.width = `${Math.floor(usableW / 2 - 4)}px`;
    } else if (zone === 'max') {
      this.snapPreviewEl.style.left = `${desk.leftInset}px`;
      this.snapPreviewEl.style.width = `${usableW}px`;
    }
  }

  snapWindow(id, mode) {
    const winObj = this.windows.get(id);
    if (!winObj) return;
    const desk = this.getDesktopBounds();
    const usableW = Math.max(280, desk.width - desk.leftInset - desk.rightInset);
    const usableH = Math.max(240, desk.height - desk.topInset - desk.bottomInset);
    if (!winObj.maximized && !winObj.fullscreen) winObj.preMaximizeBounds = { ...winObj.bounds };
    winObj.fullscreen = false;
    winObj.el.classList.remove('fullscreen-mode');

    winObj.el.classList.add('snapping');
    setTimeout(() => winObj.el.classList.remove('snapping'), 250);

    if (mode === 'left') {
      winObj.maximized = false;
      this.applyBounds(winObj, {
        left: desk.leftInset,
        top: desk.topInset,
        width: Math.floor(usableW / 2 - 4),
        height: usableH,
      });
    } else if (mode === 'right') {
      winObj.maximized = false;
      this.applyBounds(winObj, {
        left: Math.floor(desk.leftInset + usableW / 2 + 4),
        top: desk.topInset,
        width: Math.floor(usableW / 2 - 4),
        height: usableH,
      });
    } else if (mode === 'max') {
      winObj.maximized = true;
      this.applyBounds(winObj, {
        left: desk.leftInset,
        top: desk.topInset,
        width: usableW,
        height: usableH,
      });
    }
    this.saveAppBounds(winObj);
    this.saveSession();
  }

  async toggleFullscreen(id) {
    const winObj = this.windows.get(id);
    if (!winObj) return;
    if (!winObj.fullscreen) {
      if (!winObj.maximized) winObj.preMaximizeBounds = { ...winObj.bounds };
      winObj.fullscreen = true;
      winObj.maximized = true;
      winObj.el.classList.add('fullscreen-mode');
      try {
        if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
          await document.documentElement.requestFullscreen();
        }
      } catch {}
      const desk = this.getDesktopBounds();
      this.applyBounds(winObj, { left: 0, top: 0, width: desk.width, height: desk.height });
    } else {
      winObj.fullscreen = false;
      winObj.maximized = false;
      winObj.el.classList.remove('fullscreen-mode');
      try {
        if (document.fullscreenElement && document.exitFullscreen) {
          await document.exitFullscreen();
        }
      } catch {}
      if (winObj.preMaximizeBounds) this.applyBounds(winObj, winObj.preMaximizeBounds);
    }
    this.focus(id);
    this.saveSession();
  }

  applyBounds(winObj, bounds) {
    winObj.bounds = { ...bounds };
    winObj.el.style.left = `${bounds.left}px`;
    winObj.el.style.top = `${bounds.top}px`;
    winObj.el.style.width = `${bounds.width}px`;
    winObj.el.style.height = `${bounds.height}px`;
  }

  saveAppBounds(winObj) {
    if (winObj.maximized || winObj.fullscreen) return;
    this.savedBounds[winObj.appId] = { ...winObj.bounds };
    prefsStorage.set(BOUNDS_KEY, this.savedBounds);
  }

  focus(id) {
    const winObj = this.windows.get(id);
    if (!winObj) return;
    this.zCounter += 1;
    winObj.el.style.zIndex = String(this.zCounter);
    this.focusedId = id;
    this.focusOrder = [id, ...this.focusOrder.filter((x) => x !== id && this.windows.has(x))];
    for (const w of this.windows.values()) {
      w.el.classList.toggle('focused', w.id === id);
    }
    bus.emit('wm:focused', winObj);
    bus.emit(OS_EVENTS.WINDOW_FOCUSED, { windowId: winObj.id, appId: winObj.appId, title: winObj.title }, { source: 'wm' });
    bus.emit('wm:changed');
  }

  minimize(id) {
    const winObj = this.windows.get(id);
    if (!winObj) return;
    winObj.minimized = true;
    winObj.el.classList.add('minimized');
    if (this.focusedId === id) {
      this.focusTopVisible();
    }
    this.saveSession();
    bus.emit('wm:changed');
  }

  restore(id) {
    const winObj = this.windows.get(id);
    if (!winObj) return;
    winObj.minimized = false;
    winObj.el.classList.remove('minimized');
    this.focus(id);
    this.saveSession();
    bus.emit('wm:changed');
  }

  toggleMaximize(id) {
    const winObj = this.windows.get(id);
    if (!winObj) return;
    winObj.fullscreen = false;
    winObj.el.classList.remove('fullscreen-mode');
    winObj.el.classList.add('snapping');
    setTimeout(() => winObj.el.classList.remove('snapping'), 250);

    if (winObj.maximized && winObj.preMaximizeBounds) {
      winObj.maximized = false;
      this.applyBounds(winObj, winObj.preMaximizeBounds);
    } else {
      winObj.preMaximizeBounds = { ...winObj.bounds };
      const desk = this.getDesktopBounds();
      winObj.maximized = true;
      this.applyBounds(winObj, {
        left: desk.leftInset,
        top: desk.topInset,
        width: Math.max(280, desk.width - desk.leftInset - desk.rightInset),
        height: Math.max(240, desk.height - desk.topInset - desk.bottomInset),
      });
    }
    this.saveSession();
  }

  close(id, opts = {}) {
    const winObj = this.windows.get(id);
    if (!winObj) return;
    if (!opts.force && winObj.ctx?.isDirty?.()) {
      if (winObj._closingPromptOpen) return;
      winObj._closingPromptOpen = true;
      winObj.ctx
        .checkCanClose()
        .then((allowed) => {
          winObj._closingPromptOpen = false;
          if (allowed) this.close(id, { force: true });
        })
        .catch(() => {
          winObj._closingPromptOpen = false;
        });
      return;
    }
    if (typeof winObj.cleanup === 'function') {
      try { winObj.cleanup(); } catch {}
    }
    if (winObj.instanceId) {
      runtime.closeInstance(winObj.instanceId);
    }
    winObj.el.remove();
    this.windows.delete(id);
    this.focusOrder = this.focusOrder.filter((x) => x !== id);
    if (this.focusedId === id) {
      this.focusTopVisible();
    }
    this.saveSession();
    bus.emit('wm:changed');
  }

  focusTopVisible() {
    const candidates = [...this.windows.values()]
      .filter((w) => !w.minimized && w.space === sysState.prefs.activeSpace)
      .sort((a, b) => Number(b.el.style.zIndex || 0) - Number(a.el.style.zIndex || 0));
    if (candidates[0]) {
      this.focus(candidates[0].id);
    } else {
      this.focusedId = null;
      bus.emit('wm:focused', null);
    }
  }

  getSwitcherWindows() {
    const all = [...this.windows.values()];
    const ordered = [];
    for (const id of this.focusOrder) {
      const w = this.windows.get(id);
      if (w) ordered.push(w);
    }
    for (const w of all) {
      if (!ordered.includes(w)) ordered.push(w);
    }
    return ordered;
  }

  createSpace(name = null) {
    const spaces = [...sysState.prefs.spaces];
    const nextId = spaces.reduce((max, s) => Math.max(max, s.id), 0) + 1;
    const sp = { id: nextId, name: (name || `Workspace ${nextId}`).trim(), wallpaperId: null };
    spaces.push(sp);
    sysState.updatePref({ spaces });
    this.switchSpace(nextId);
    return sp;
  }

  renameSpace(spaceId, name) {
    const clean = (name || '').trim();
    if (!clean) return;
    const spaces = sysState.prefs.spaces.map((s) => (s.id === spaceId ? { ...s, name: clean } : s));
    sysState.updatePref({ spaces });
    bus.emit('wm:changed');
  }

  setSpaceWallpaper(spaceId, wallpaperId, customWallpaper = null) {
    const spaces = sysState.prefs.spaces.map((s) =>
      s.id === spaceId ? { ...s, wallpaperId: wallpaperId || null, customWallpaper: customWallpaper || null } : s
    );
    sysState.updatePref({ spaces });
  }

  removeSpace(spaceId) {
    if (sysState.prefs.spaces.length <= 1) return;
    const remaining = sysState.prefs.spaces.filter((s) => s.id !== spaceId);
    const fallbackId = remaining[0].id;
    for (const w of this.windows.values()) {
      if (w.space === spaceId) w.space = fallbackId;
    }
    const nextActive = sysState.prefs.activeSpace === spaceId ? fallbackId : sysState.prefs.activeSpace;
    sysState.updatePref({ spaces: remaining, activeSpace: nextActive });
    this.switchSpace(nextActive);
  }

  switchSpace(spaceNum) {
    if (!sysState.prefs.spaces.some((s) => s.id === spaceNum)) return;
    sysState.updatePref({ activeSpace: spaceNum });
    for (const w of this.windows.values()) {
      w.el.style.display = w.space === spaceNum ? 'flex' : 'none';
    }
    this.focusTopVisible();
    this.saveSession();
    bus.emit('wm:changed');
    bus.emit(OS_EVENTS.WORKSPACE_CHANGED, { spaceId: spaceNum, name: sysState.getActiveSpaceName() }, { source: 'wm' });
    logActivity({ type: 'workspace', title: `Switched to ${sysState.getActiveSpaceName()}` });
  }

  async applyWorkspacePreset(presetId, getAppById = null, { launchApps = false } = {}) {
    const preset = WORKSPACE_PRESETS.find((p) => p.id === presetId || p.name.toLowerCase() === String(presetId || '').toLowerCase());
    if (!preset) return { ok: false, error: 'Preset not found' };
    const spaces = sysState.prefs.spaces || [];
    let targetSpace = spaces.find((s) => s.name.toLowerCase() === preset.name.toLowerCase());
    if (!targetSpace) {
      targetSpace = this.createSpace(preset.name);
    } else {
      this.switchSpace(targetSpace.id);
    }
    if (preset.id === 'gaming') {
      sysState.updatePref({ dnd: true });
    }
    const launched = [];
    if (launchApps && typeof getAppById === 'function') {
      for (const appId of preset.appIds || []) {
        const def = await getAppById(appId);
        if (def) {
          this.openAppWindow(def, null, { silentActivity: true });
          launched.push(appId);
        }
      }
    }
    bus.emit('wm:changed');
    return { ok: true, preset, space: targetSpace, launched };
  }

  moveWindowToSpace(id, spaceNum) {
    const winObj = this.windows.get(id);
    if (!winObj || !sysState.prefs.spaces.some((s) => s.id === spaceNum)) return;
    winObj.space = spaceNum;
    winObj.el.style.display = spaceNum === sysState.prefs.activeSpace ? 'flex' : 'none';
    if (spaceNum !== sysState.prefs.activeSpace && this.focusedId === id) {
      this.focusTopVisible();
    }
    this.saveSession();
    bus.emit('wm:changed');
  }

  clampAllToViewport() {
    const desk = this.getDesktopBounds();
    const usableW = Math.max(280, desk.width - desk.leftInset - desk.rightInset);
    const usableH = Math.max(220, desk.height - desk.topInset - desk.bottomInset);
    for (const winObj of this.windows.values()) {
      if (winObj.fullscreen) {
        this.applyBounds(winObj, { left: 0, top: 0, width: desk.width, height: desk.height });
      } else if (winObj.maximized) {
        this.applyBounds(winObj, {
          left: desk.leftInset,
          top: desk.topInset,
          width: usableW,
          height: usableH,
        });
      } else {
        const w = Math.min(winObj.bounds.width, usableW);
        const h = Math.min(winObj.bounds.height, usableH);
        const l = Math.max(desk.leftInset, Math.min(winObj.bounds.left, desk.width - desk.rightInset - w));
        const t = Math.max(desk.topInset, Math.min(winObj.bounds.top, desk.height - desk.bottomInset - h));
        this.applyBounds(winObj, { left: l, top: t, width: w, height: h });
      }
    }
  }

  getRunningApps() {
    const counts = new Map();
    for (const w of this.windows.values()) {
      counts.set(w.appId, (counts.get(w.appId) || 0) + 1);
    }
    return counts;
  }

  getAllWindows() {
    return [...this.windows.values()];
  }

  getFocusedWindow() {
    return this.focusedId ? this.windows.get(this.focusedId) || null : null;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export const wm = new WindowManager();
