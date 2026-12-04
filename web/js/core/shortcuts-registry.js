import { sysState } from './state.js';

export const DEFAULT_SHORTCUTS = [
  { id: 'sc_spotlight', action: 'overlay:spotlight', label: 'Open Command Center', combo: 'Ctrl+Space', category: 'System', locked: false },
  { id: 'sc_spotlight_k', action: 'overlay:spotlight', label: 'Command Center (Quick Key)', combo: 'Ctrl+K', category: 'System', locked: false },
  { id: 'sc_mission', action: 'overlay:mission-control', label: 'Open Mission Control', combo: 'F3', category: 'Workspaces', locked: false },
  { id: 'sc_launchpad', action: 'overlay:launchpad', label: 'Open Launchpad', combo: 'Alt+A', category: 'System', locked: false },
  { id: 'sc_clipboard', action: 'app:clipboard', label: 'Open Universal Clipboard', combo: 'Alt+V', category: 'Productivity', locked: false },
  { id: 'sc_quick_note', action: 'overlay:quicknote', label: 'Open Quick Note', combo: 'Alt+N', category: 'Productivity', locked: false },
  { id: 'sc_lock', action: 'system:lock', label: 'Lock Screen', combo: 'Alt+L', category: 'Security', locked: false },
  { id: 'sc_close_win', action: 'win:close', label: 'Close Active Window', combo: 'Alt+W', category: 'Windows', locked: false },
  { id: 'sc_min_win', action: 'win:minimize', label: 'Minimize Active Window', combo: 'Alt+M', category: 'Windows', locked: false },
  { id: 'sc_explorer', action: 'app:finder', label: 'Launch Files', combo: 'Alt+E', category: 'Apps', locked: false },
  { id: 'sc_browser', action: 'app:browser', label: 'Launch Compass Browser', combo: 'Alt+B', category: 'Apps', locked: false },
  { id: 'sc_terminal', action: 'app:terminal', label: 'Launch Terminal', combo: 'Alt+T', category: 'Apps', locked: false },
  { id: 'sc_switcher', action: 'system:switcher', label: 'Cycle Open Windows (HUD)', combo: 'Alt+Tab', category: 'Windows', locked: true },
];

export function getEffectiveShortcuts() {
  const overrides = sysState.prefs.customShortcuts || [];
  const merged = DEFAULT_SHORTCUTS.map((def) => {
    const ov = overrides.find((o) => o.id === def.id);
    return ov ? { ...def, combo: ov.combo, action: ov.action || def.action, label: ov.label || def.label } : { ...def };
  });
  for (const ov of overrides) {
    if (!DEFAULT_SHORTCUTS.some((d) => d.id === ov.id)) {
      merged.push(ov);
    }
  }
  return merged;
}

export function normalizeCombo(combo) {
  return String(combo || '')
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      if (/^(ctrl|control)$/i.test(p)) return 'Ctrl';
      if (/^alt$/i.test(p)) return 'Alt';
      if (/^shift$/i.test(p)) return 'Shift';
      if (/^(meta|cmd)$/i.test(p)) return 'Meta';
      if (p.length === 1) return p.toUpperCase();
      return p[0].toUpperCase() + p.slice(1);
    })
    .join('+');
}

export function eventToCombo(e) {
  const parts = [];
  if (e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  if (e.metaKey) parts.push('Meta');

  let key = e.code === 'Space' ? 'Space' : e.key;
  if (['Control', 'Alt', 'Shift', 'Meta'].includes(key)) return '';
  if (key.length === 1) key = key.toUpperCase();
  parts.push(key);
  return parts.join('+');
}

export function findShortcutConflict(combo, ignoreId = null) {
  const norm = normalizeCombo(combo);
  if (!norm) return null;
  return getEffectiveShortcuts().find((s) => s.id !== ignoreId && normalizeCombo(s.combo) === norm) || null;
}
