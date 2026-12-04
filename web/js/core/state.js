import { prefsStorage, getLastLocalStorageError, STORES, dbGet, dbGetAll, dbPut, dbDelete, dbClear } from './storage.js';
import { bus, OS_EVENTS } from './events.js';
import { webFirebase } from './web-firebase.js';
import { cloudTransport, formatZenithAddress } from './cloud-transport.js';

const PREFS_KEY = 'aether_prefs_v1';
const PROFILES_KEY = 'zenith_profiles_v1';
const COMMAND_HISTORY_KEY = 'zenith_cmd_history_v1';
const SETUP_DRAFT_KEY = 'zenith_setup_draft_v1';

export const LANGUAGE_CATALOG = [
  { code: 'en-US', name: 'English (United States)', native: 'English (US)' },
  { code: 'en-IN', name: 'English (India)', native: 'English (India)' },
  { code: 'en-GB', name: 'English (United Kingdom)', native: 'English (UK)' },
  { code: 'hi-IN', name: 'Hindi (India)', native: 'हिन्दी (भारत)' },
  { code: 'es-ES', name: 'Spanish', native: 'Español' },
  { code: 'fr-FR', name: 'French', native: 'Français' },
  { code: 'de-DE', name: 'German', native: 'Deutsch' },
  { code: 'ja-JP', name: 'Japanese', native: '日本語' },
];

export const REGION_CATALOG = [
  { code: 'US', name: 'United States', locale: 'en-US', default24h: false, flag: '🇺🇸' },
  { code: 'IN', name: 'India', locale: 'en-IN', default24h: false, flag: '🇮🇳' },
  { code: 'GB', name: 'United Kingdom', locale: 'en-GB', default24h: true, flag: '🇬🇧' },
  { code: 'CA', name: 'Canada', locale: 'en-US', default24h: false, flag: '🇨🇦' },
  { code: 'AU', name: 'Australia', locale: 'en-GB', default24h: false, flag: '🇦🇺' },
  { code: 'DE', name: 'Germany', locale: 'de-DE', default24h: true, flag: '🇩🇪' },
  { code: 'FR', name: 'France', locale: 'fr-FR', default24h: true, flag: '🇫🇷' },
  { code: 'JP', name: 'Japan', locale: 'ja-JP', default24h: true, flag: '🇯🇵' },
];

export function getRegionalDefaults(regionCode = 'US') {
  const reg = REGION_CATALOG.find((r) => r.code === String(regionCode || 'US').toUpperCase()) || REGION_CATALOG[0];
  return {
    region: reg.code,
    suggestedLanguage: reg.locale,
    clock24h: Boolean(reg.default24h),
  };
}

export const CONTROL_CENTER_MODULE_DEFS = [
  { id: 'network', label: 'Network & Bluetooth' },
  { id: 'appearance', label: 'Appearance & Do Not Disturb' },
  { id: 'focus', label: 'Focus Mode & Quick Toggles' },
  { id: 'brightness', label: 'Display Brightness Slider' },
  { id: 'volume', label: 'System Sound Slider' },
  { id: 'accent_dock', label: 'Accent Color & Dock Layout' },
  { id: 'spaces_wall', label: 'Wallpapers & Workspaces' },
  { id: 'device_telemetry', label: 'Viewport, Battery & Alerts Status' },
];

export const DEFAULT_CONTROL_CENTER_MODULES = CONTROL_CENTER_MODULE_DEFS.map((m) => m.id);

export const SYSTEM_RELEASE_NOTES = [
  {
    version: '27.5.0',
    date: '2026-11-27',
    title: 'Zenith Experience & Setup Upgrade',
    highlights: [
      'Full-screen Setup Assistant with Language & Region (including India), Appearance preview, Account setup, Privacy permissions, Dock & Starter Widgets.',
      'Customizable Control Center modules, Camera enhancements, and honest browser API status indicators.',
      'Widget Gallery 2.0 adding Recent Files, App Shortcuts, and per-widget Glass/Solid/Tinted styles.',
      'Selective Category Backup Restore and integrated System Update Center.',
    ],
  },
  {
    version: '27.4.0',
    date: '2026-11-20',
    title: 'Core Reliability & Continuity 2.0',
    highlights: [
      'Zenith Time Machine local restore points with content preview.',
      'Automation Studio triggers, conditions, and cyclic workflow recursion guard.',
      'Portable Preferences export/import excluding secrets and Encrypted Passwords Vault v2.',
    ],
  },
];

export const WALLPAPERS = [
  { id: 'alpine-aurora', name: 'Misty Peaks', src: './assets/wallpapers/misty-peaks.jpg' },
  { id: 'liquid-glass', name: 'Prism Glass', src: './assets/wallpapers/prism-glass.jpg' },
  { id: 'solar-dunes', name: 'Amber Horizon', src: './assets/wallpapers/amber-horizon.jpg' },
  {
    id: 'nordic-mesh',
    name: 'Nordic Prism',
    gradient: 'radial-gradient(circle at 18% 22%, #38bdf8 0%, transparent 45%), radial-gradient(circle at 82% 28%, #818cf8 0%, transparent 48%), linear-gradient(135deg, #0f172a 0%, #1e1b4b 55%, #0c4a6e 100%)',
  },
  {
    id: 'zenith-horizon',
    name: 'Zenith Horizon',
    gradient: 'radial-gradient(circle at 22% 76%, #0ea5e9 0%, transparent 50%), radial-gradient(circle at 80% 18%, #10b981 0%, transparent 44%), linear-gradient(145deg, #061224 0%, #0f2942 52%, #07131e 100%)',
  },
  {
    id: 'obsidian-silk',
    name: 'Obsidian Silk',
    gradient: 'radial-gradient(circle at 70% 30%, #f43f5e 0%, transparent 40%), radial-gradient(circle at 25% 75%, #6366f1 0%, transparent 46%), linear-gradient(135deg, #09090b 0%, #18181b 50%, #1e1b4b 100%)',
  },
];

export const ACCENT_COLORS = [
  { id: 'blue', name: 'Cobalt', hex: '#0a84ff' },
  { id: 'indigo', name: 'Indigo', hex: '#5e5ce6' },
  { id: 'teal', name: 'Teal', hex: '#30b0c7' },
  { id: 'emerald', name: 'Emerald', hex: '#30d158' },
  { id: 'rose', name: 'Rose', hex: '#ff375f' },
  { id: 'amber', name: 'Amber', hex: '#ff9f0a' },
];

export const DEFAULT_PINNED_DOCK = [
  'finder', 'siri', 'browser', 'mail', 'whatsapp', 'messages', 'notes', 'calendar', 'calculator', 'photos', 'music', 'terminal', 'settings', 'appstore',
];

const DEFAULT_PREFS = {
  theme: 'dark',
  wallpaperId: 'alpine-aurora',
  wallpaperFit: 'cover',
  wallpaperSlideshow: false,
  wallpaperSlideshowSec: 300,
  customWallpaper: null,
  customWallpaperMeta: null,
  lockWallpaperId: null,
  lockCustomWallpaper: null,
  ambientCanvasWallpaper: false,
  webAdsEnabled: false,
  adSensePublisherId: '',
  adSenseSlotId: '',
  accentColor: '#0a84ff',
  dockSize: 48,
  dockAutoHide: false,
  dockPosition: 'bottom',
  dockMagnification: true,
  stageManagerEnabled: false,
  pinnedDockIds: DEFAULT_PINNED_DOCK,
  defaultAppsByExt: {},
  brightness: 100,
  volume: 75,
  soundEffects: true,
  wifi: true,
  bluetooth: true,
  dnd: false,
  browserNotifications: false,
  userName: 'Zenith User',
  avatarColor: '#0a84ff',
  passcode: '',
  developerBio: 'Independent Zenith OS creator building local web utilities.',
  onboardingDone: false,
  guestMode: false,
  activeProfileId: 'prof_default',
  activeSpace: 1,
  spaces: [
    { id: 1, name: 'Workspace 1', wallpaperId: null, customWallpaper: null },
    { id: 2, name: 'Workspace 2', wallpaperId: null, customWallpaper: null },
    { id: 3, name: 'Workspace 3', wallpaperId: null, customWallpaper: null },
  ],
  desktopIcons: [
    { id: 'di_finder', appId: 'finder', label: 'Files', x: 20, y: 20 },
    { id: 'di_browser', appId: 'browser', label: 'Compass Browser', x: 20, y: 118 },
    { id: 'di_notes', appId: 'notes', label: 'Notes', x: 20, y: 216 },
    { id: 'di_mail', appId: 'mail', label: 'Mail', x: 20, y: 314 },
    { id: 'di_terminal', appId: 'terminal', label: 'Terminal', x: 20, y: 412 },
  ],
  desktopIconsVisible: true,
  // Adaptive UI, Shell & Accessibility
  textScale: 1,
  highContrast: false,
  reducedMotion: false,
  translucency: true,
  reducedTransparency: false,
  largeTouchTargets: false,
  enhancedFocusRings: true,
  density: 'cozy',
  adaptiveProfile: 'Standard',
  clock24h: false,
  showClockSeconds: false,
  language: 'en-US',
  region: 'US',
  controlCenterModules: [...DEFAULT_CONTROL_CENTER_MODULES],
  // Reliability, Power & Spotlight
  sessionRestoreEnabled: true,
  sessionStartupMode: 'ask', // 'ask' | 'auto' | 'fresh'
  lowPowerMode: false,
  spotlightCategories: {
    apps: true,
    files: true,
    bookmarks: true,
    notes: true,
    calendar: true,
    settings: true,
    web: true,
  },
  // Privacy, Notifications & Automation
  activityTimelineEnabled: true,
  locationAccessEnabled: false,
  personalizedSuggestions: false,
  diagnosticsEnabled: false,
  clipboardTrackEnabled: true,
  clipboardAutoExpireMin: 0,
  privacyRedactLogs: true,
  perAppNotifications: {},
  customShortcuts: [],
  focusProfile: {
    active: false,
    name: 'Deep Work',
    until: null,
    apps: ['notes', 'code'],
    targetSpace: 2,
    hideDesktopClutter: true,
    reduceMotion: false,
    previousSpace: 1,
  },
  savedLayouts: [], // Desktop widgets layouts (reserved for widgets.js)
  savedWorkspaceLayouts: [], // Named window workspace arrangements
  customThemes: [], // User-saved Theme Studio presets
  installedUpdateVersion: '27.5.0',
};

export const PREFS_SNAPSHOT_FORMAT = 'zenith-prefs-v1';

export function resolveEffectiveTheme(theme = 'dark', systemPrefersDark = true) {
  if (theme === 'auto') return systemPrefersDark ? 'dark' : 'light';
  return theme === 'light' ? 'light' : 'dark';
}

export function normalizeFocusProfile(raw, defaults = DEFAULT_PREFS.focusProfile) {
  const base = { ...defaults };
  if (!raw) return base;
  if (typeof raw === 'string') {
    const active = raw !== 'off' && raw !== 'false' && raw.trim() !== '';
    return {
      ...base,
      active,
      name: raw === 'work' ? 'Work Focus' : active ? raw : base.name,
    };
  }
  if (typeof raw === 'object' && !Array.isArray(raw)) {
    const until = Number.isFinite(raw.until) && raw.until > 0 ? raw.until : null;
    return {
      ...base,
      ...raw,
      active: Boolean(raw.active),
      name: String(raw.name || base.name).trim() || base.name,
      until,
      apps: Array.isArray(raw.apps) ? raw.apps : base.apps,
      hideDesktopClutter: raw.hideDesktopClutter !== false,
      reduceMotion: Boolean(raw.reduceMotion),
    };
  }
  return base;
}

export function formatFocusRemaining(untilTs, nowTs = Date.now()) {
  if (!Number.isFinite(untilTs) || untilTs <= nowTs) return '';
  const totalSec = Math.max(0, Math.ceil((untilTs - nowTs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

const PORTABLE_PREF_KEYS = [
  'theme',
  'wallpaperId',
  'wallpaperFit',
  'wallpaperSlideshow',
  'wallpaperSlideshowSec',
  'ambientCanvasWallpaper',
  'accentColor',
  'dockSize',
  'dockAutoHide',
  'dockPosition',
  'dockMagnification',
  'stageManagerEnabled',
  'pinnedDockIds',
  'desktopIconsVisible',
  'textScale',
  'highContrast',
  'reducedMotion',
  'translucency',
  'reducedTransparency',
  'largeTouchTargets',
  'enhancedFocusRings',
  'density',
  'clock24h',
  'showClockSeconds',
  'language',
  'region',
  'controlCenterModules',
  'sessionStartupMode',
  'sessionRestoreEnabled',
  'lowPowerMode',
  'spotlightCategories',
  'activityTimelineEnabled',
  'locationAccessEnabled',
  'personalizedSuggestions',
  'diagnosticsEnabled',
  'clipboardTrackEnabled',
  'clipboardAutoExpireMin',
  'customThemes',
  'savedWorkspaceLayouts',
  'customShortcuts',
  'defaultAppsByExt',
];

export function buildPortablePrefsSnapshot(prefs = DEFAULT_PREFS) {
  const safePrefs = {};
  for (const k of PORTABLE_PREF_KEYS) {
    if (prefs[k] !== undefined) {
      safePrefs[k] = typeof structuredClone === 'function' ? structuredClone(prefs[k]) : JSON.parse(JSON.stringify(prefs[k]));
    }
  }
  return {
    format: PREFS_SNAPSHOT_FORMAT,
    exportedAt: new Date().toISOString(),
    excludedSensitiveData: ['passcode', 'googleAccount', 'authTokens', 'passwordsVault', 'privateFiles'],
    preferences: safePrefs,
  };
}

export function validatePortablePrefsSnapshot(payload) {
  const errors = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { valid: false, errors: ['Preferences snapshot must be a JSON object.'], summary: null, sanitizedPatch: null };
  }
  if (payload.format !== PREFS_SNAPSHOT_FORMAT) {
    errors.push(`Unsupported format "${String(payload.format || 'missing')}". Expected "${PREFS_SNAPSHOT_FORMAT}".`);
  }
  if (!payload.preferences || typeof payload.preferences !== 'object' || Array.isArray(payload.preferences)) {
    errors.push('Missing "preferences" object.');
  }
  if (errors.length > 0) {
    return { valid: false, errors, summary: null, sanitizedPatch: null };
  }

  const allowed = new Set(PORTABLE_PREF_KEYS);
  const sanitizedPatch = {};
  const includedKeys = [];
  for (const [k, v] of Object.entries(payload.preferences)) {
    if (!allowed.has(k)) continue;
    if (k === 'theme' && !['light', 'dark', 'auto'].includes(v)) continue;
    if (k === 'sessionStartupMode' && !['ask', 'auto', 'fresh'].includes(v)) continue;
    if (k === 'dockPosition' && !['bottom', 'left', 'right'].includes(v)) continue;
    sanitizedPatch[k] = v;
    includedKeys.push(k);
  }
  if (includedKeys.length === 0) {
    return { valid: false, errors: ['No valid Zenith preference keys found in snapshot.'], summary: null, sanitizedPatch: null };
  }

  return {
    valid: true,
    errors: [],
    sanitizedPatch,
    summary: {
      exportedAt: payload.exportedAt || null,
      keyCount: includedKeys.length,
      keys: includedKeys,
      theme: sanitizedPatch.theme || null,
      accentColor: sanitizedPatch.accentColor || null,
      customThemesCount: Array.isArray(sanitizedPatch.customThemes) ? sanitizedPatch.customThemes.length : 0,
      workspaceLayoutsCount: Array.isArray(sanitizedPatch.savedWorkspaceLayouts) ? sanitizedPatch.savedWorkspaceLayouts.length : 0,
      neverIncluded: ['Passcodes', 'Google sign-in tokens', 'Passwords Vault', 'Private files'],
    },
  };
}

// Live runtime diagnostic log ring buffer for Zenith DevTools
export const diagLogs = [];
let diagHooked = false;

export function pushDiagLog(level, message, extra = '') {
  const safeMsg = redactSecrets(`${message}${extra ? ' ' + extra : ''}`);
  diagLogs.unshift({
    id: `log_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    level,
    message: safeMsg.slice(0, 600),
    time: new Date().toLocaleTimeString(),
  });
  if (diagLogs.length > 150) diagLogs.length = 150;
  bus.emit('devtools:log');
}

export function redactSecrets(text) {
  return String(text || '')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{16,}|ghp_[0-9A-Za-z]{20,}|Bearer\s+[0-9A-Za-z._-]+)\b/g, '[REDACTED]')
    .replace(/(password|passcode|secret|token|apiKey)\s*[:=]\s*[^\s,;]+/gi, '$1=[REDACTED]')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]');
}

export function initDiagnosticsCapture() {
  if (diagHooked) return;
  diagHooked = true;
  const origErr = console.error.bind(console);
  const origWarn = console.warn.bind(console);
  console.error = (...args) => {
    pushDiagLog('error', args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
    origErr(...args);
  };
  console.warn = (...args) => {
    pushDiagLog('warn', args.map(String).join(' '));
    origWarn(...args);
  };
  window.addEventListener('error', (ev) => {
    pushDiagLog('error', ev.message || 'Runtime Error', `${ev.filename || ''}:${ev.lineno || 0}`);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    pushDiagLog('error', 'Unhandled Promise Rejection:', ev.reason?.message || String(ev.reason || ''));
  });
}

class SystemState {
  constructor() {
    const rawSaved = localStorage.getItem(PREFS_KEY);
    const saved = prefsStorage.get(PREFS_KEY, {});
    this.prefs = { ...DEFAULT_PREFS, ...saved };
    // Existing pre-Zenith users already set up; don't force wizard if prefs already existed without onboardingDone
    if (rawSaved && saved.onboardingDone === undefined) {
      this.prefs.onboardingDone = true;
    }
    if (!Array.isArray(this.prefs.desktopIcons)) {
      this.prefs.desktopIcons = DEFAULT_PREFS.desktopIcons;
    }
    if (!Array.isArray(this.prefs.spaces) || this.prefs.spaces.length === 0) {
      this.prefs.spaces = DEFAULT_PREFS.spaces;
    }
    if (!this.prefs.spaces.some((s) => s.id === this.prefs.activeSpace)) {
      this.prefs.activeSpace = this.prefs.spaces[0].id;
    }
    if (!Array.isArray(this.prefs.pinnedDockIds)) {
      this.prefs.pinnedDockIds = [...DEFAULT_PINNED_DOCK];
      this.prefs.whatsappDockSeeded = true;
    } else if (saved.whatsappDockSeeded !== true) {
      if (!this.prefs.pinnedDockIds.includes('whatsapp')) {
        const mailIdx = this.prefs.pinnedDockIds.indexOf('mail');
        if (mailIdx >= 0) this.prefs.pinnedDockIds.splice(mailIdx + 1, 0, 'whatsapp');
        else this.prefs.pinnedDockIds.push('whatsapp');
      }
      this.prefs.whatsappDockSeeded = true;
      prefsStorage.set(PREFS_KEY, this.prefs);
    }
    this.prefs.focusProfile = normalizeFocusProfile(this.prefs.focusProfile, DEFAULT_PREFS.focusProfile);
    if (this.prefs.focusProfile.active && this.prefs.focusProfile.until && Date.now() >= this.prefs.focusProfile.until) {
      this.prefs.focusProfile = { ...this.prefs.focusProfile, active: false, until: null };
    }
    if (saved.sessionStartupMode === undefined && saved.sessionRestoreEnabled === false) {
      this.prefs.sessionStartupMode = 'fresh';
    }
    if (!Array.isArray(this.prefs.savedWorkspaceLayouts)) {
      this.prefs.savedWorkspaceLayouts = [];
    }
    if (!Array.isArray(this.prefs.customThemes)) {
      this.prefs.customThemes = [];
    }
    if (!Array.isArray(this.prefs.controlCenterModules) || this.prefs.controlCenterModules.length === 0) {
      this.prefs.controlCenterModules = [...DEFAULT_CONTROL_CENTER_MODULES];
    }
    this.prefs.spotlightCategories = {
      ...DEFAULT_PREFS.spotlightCategories,
      ...(this.prefs.spotlightCategories || {}),
    };

    if (this.prefs.userName === 'Lumina User') {
      this.prefs.userName = 'Zenith User';
    }
    if (this.prefs.developerBio === 'Independent Lumina OS creator building local web utilities.') {
      this.prefs.developerBio = DEFAULT_PREFS.developerBio;
    }

    // Profiles list
    const savedProfiles = prefsStorage.get(PROFILES_KEY, null);
    this.profiles = Array.isArray(savedProfiles) && savedProfiles.length
      ? savedProfiles.map((pr) => ({
          ...pr,
          name: pr.name === 'Lumina User' ? 'Zenith User' : pr.name,
        }))
      : [
          {
            id: 'prof_default',
            name: this.prefs.userName || 'Zenith User',
            avatarColor: this.prefs.avatarColor || '#0a84ff',
            passcode: this.prefs.passcode || '',
            bio: this.prefs.developerBio || DEFAULT_PREFS.developerBio,
          },
        ];

    this.locked = true;
    this.notifications = [];
    this.googleAccount = null;
    this.zenithMailAccount = null;
    this._mailEnsurePromise = null;
    this.isOnline = typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true;
    this._slideshowTimer = null;
    this._focusTimer = null;
    this.lastStorageError = null;

    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      try {
        const mq = window.matchMedia('(prefers-color-scheme: dark)');
        const onSchemeChange = () => {
          if (this.prefs.theme === 'auto') {
            this.applyVisuals();
            bus.emit(OS_EVENTS.THEME_CHANGED, { theme: 'auto', resolved: resolveEffectiveTheme('auto', mq.matches) }, { source: 'state' });
          }
        };
        mq.addEventListener?.('change', onSchemeChange);
      } catch {}
    }
  }

  setOnlineStatus(online) {
    const next = Boolean(online);
    if (this.isOnline !== next) {
      this.isOnline = next;
      bus.emit('network:changed', next);
    }
  }

  setGoogleAccount(payload) {
    let data = payload;
    if (typeof payload === 'string') {
      try {
        data = JSON.parse(payload);
      } catch {
        data = null;
      }
    }
    if (!data || !data.signedIn) {
      this.googleAccount = null;
      this.zenithMailAccount = null;
      this._mailEnsurePromise = null;
      bus.emit('google:auth-changed', null);
      bus.emit('mail:identity-changed', null);
      return;
    }
    const prevUid = this.googleAccount?.uid;
    this.googleAccount = {
      signedIn: true,
      uid: data.uid || '',
      displayName: data.displayName || 'Zenith User',
      email: data.email || '',
      photoUrl: data.photoUrl || '',
      cloudSynced: Boolean(data.cloudSynced),
    };
    const nextPatch = {};
    if (!this.prefs.guestMode && data.displayName && (this.prefs.userName === 'Lumina User' || this.prefs.userName === 'Zenith User' || prevUid !== data.uid)) {
      nextPatch.userName = data.displayName;
    }
    if (prevUid !== data.uid && data.cloudSynced) {
      if (data.theme === 'light' || data.theme === 'dark') nextPatch.theme = data.theme;
      if (data.accentColor) nextPatch.accentColor = data.accentColor;
      if (data.wallpaperId) nextPatch.wallpaperId = data.wallpaperId;
    }
    if (Object.keys(nextPatch).length > 0) {
      this.prefs = { ...this.prefs, ...nextPatch };
      this.save();
      this.applyVisuals();
      bus.emit('prefs:changed', this.prefs);
    }
    bus.emit('google:auth-changed', this.googleAccount);
    if (prevUid !== this.googleAccount.uid || !this.zenithMailAccount) {
      this.ensureZenithMailAccount().catch(() => {});
    }
  }

  async ensureZenithMailAccount(preferredHandle = '') {
    if (!this.googleAccount?.signedIn) return null;
    if (this.zenithMailAccount && !preferredHandle && this.zenithMailAccount.uid === this.googleAccount.uid) {
      return this.zenithMailAccount;
    }
    if (this._mailEnsurePromise && !preferredHandle) return this._mailEnsurePromise;
    const p = (async () => {
      try {
        const res = await cloudTransport.mailEnsureAccount(preferredHandle);
        if (res && res.zenithId) {
          this.zenithMailAccount = {
            ...res,
            address: res.address || formatZenithAddress(res.zenithId),
          };
          bus.emit('mail:identity-changed', this.zenithMailAccount);
          return this.zenithMailAccount;
        }
        return null;
      } finally {
        this._mailEnsurePromise = null;
      }
    })();
    if (!preferredHandle) this._mailEnsurePromise = p;
    return p;
  }

  async claimZenithUserId(newHandle) {
    if (!this.googleAccount?.signedIn) {
      throw new Error('Sign in with Google first to create or customize your Zenith User ID.');
    }
    const res = await cloudTransport.mailClaimUserId(newHandle);
    if (res && res.zenithId) {
      this.zenithMailAccount = {
        ...res,
        address: res.address || formatZenithAddress(res.zenithId),
      };
      bus.emit('mail:identity-changed', this.zenithMailAccount);
    }
    return this.zenithMailAccount;
  }

  canUseGoogleAuth() {
    const hasNative =
      typeof window !== 'undefined' &&
      (typeof window.AetherNative?.switchGoogleAccount === 'function' ||
        typeof window.AetherNative?.signOutGoogle === 'function');
    return hasNative || webFirebase.isAvailable();
  }

  signOutGoogle() {
    if (typeof window !== 'undefined' && typeof window.AetherNative?.signOutGoogle === 'function') {
      window.AetherNative.signOutGoogle();
      return true;
    }
    if (webFirebase.isAvailable()) {
      webFirebase.signOut();
      return true;
    }
    return false;
  }

  switchGoogleAccount() {
    if (typeof window !== 'undefined' && typeof window.AetherNative?.switchGoogleAccount === 'function') {
      window.AetherNative.switchGoogleAccount();
      return true;
    }
    if (webFirebase.isAvailable()) {
      webFirebase.signInWithGoogle();
      return true;
    }
    return false;
  }

  syncCloudPrefsNow() {
    const payload = {
      theme: this.prefs.theme,
      accentColor: this.prefs.accentColor,
      wallpaperId: this.prefs.wallpaperId,
    };
    if (typeof window !== 'undefined' && typeof window.AetherNative?.syncCloudPrefs === 'function') {
      window.AetherNative.syncCloudPrefs(JSON.stringify(payload));
      return true;
    }
    if (webFirebase.isAvailable() && webFirebase.isSignedIn()) {
      webFirebase.syncCloudPrefs(payload);
      return true;
    }
    return false;
  }

  saveProfiles() {
    prefsStorage.set(PROFILES_KEY, this.profiles);
  }

  getProfiles() {
    return this.profiles;
  }

  createProfile({ name, avatarColor = '#0a84ff', avatarImage = '', passcode = '', bio = '' }) {
    const prof = {
      id: `prof_${Date.now().toString(36)}`,
      name: (name || 'User').trim(),
      avatarColor,
      avatarImage: avatarImage || '',
      passcode: passcode || '',
      bio: bio || 'Zenith OS Local Profile',
    };
    this.profiles.push(prof);
    this.saveProfiles();
    bus.emit('profiles:changed', this.profiles);
    bus.emit(OS_EVENTS.PROFILE_CHANGED, { profileId: prof.id, action: 'create' }, { source: 'state' });
    return prof;
  }

  deleteProfile(profileId) {
    if (this.profiles.length <= 1 || profileId === 'prof_default') return false;
    const exists = this.profiles.some((p) => p.id === profileId);
    if (!exists) return false;
    this.profiles = this.profiles.filter((p) => p.id !== profileId);
    this.saveProfiles();
    prefsStorage.remove(`zenith_profile_prefs_${profileId}`);
    if (this.prefs.activeProfileId === profileId) {
      this.switchProfile(this.profiles[0].id, false);
    } else {
      bus.emit('profiles:changed', this.profiles);
      bus.emit(OS_EVENTS.PROFILE_CHANGED, { profileId, action: 'delete' }, { source: 'state' });
    }
    return true;
  }

  exportProfile(profileId = this.prefs.activeProfileId) {
    const target = this.profiles.find((p) => p.id === profileId) || this.profiles[0];
    const prefs = prefsStorage.get(`zenith_profile_prefs_${target.id}`, this.prefs);
    return {
      format: 'zenith-profile-v1',
      exportedAt: new Date().toISOString(),
      profile: {
        name: target.name,
        avatarColor: target.avatarColor || '#0a84ff',
        avatarImage: target.avatarImage || '',
        bio: target.bio || '',
      },
      prefs: {
        theme: prefs.theme,
        accentColor: prefs.accentColor,
        wallpaperId: prefs.wallpaperId,
        dockSize: prefs.dockSize,
        dockAutoHide: prefs.dockAutoHide,
        textScale: prefs.textScale,
        density: prefs.density,
      },
    };
  }

  importProfileJson(data) {
    if (!data || data.format !== 'zenith-profile-v1' || !data.profile?.name) {
      throw new Error('Unrecognized profile JSON format.');
    }
    const created = this.createProfile({
      name: String(data.profile.name).slice(0, 48),
      avatarColor: data.profile.avatarColor || '#0a84ff',
      avatarImage: typeof data.profile.avatarImage === 'string' ? data.profile.avatarImage : '',
      bio: String(data.profile.bio || '').slice(0, 160),
    });
    if (data.prefs && typeof data.prefs === 'object') {
      prefsStorage.set(`zenith_profile_prefs_${created.id}`, { ...DEFAULT_PREFS, ...data.prefs, activeProfileId: created.id, userName: created.name });
    }
    return created;
  }

  switchProfile(profileId, isGuest = false) {
    // Save current non-guest profile prefs snapshot
    if (!this.prefs.guestMode && this.prefs.activeProfileId) {
      prefsStorage.set(`zenith_profile_prefs_${this.prefs.activeProfileId}`, this.prefs);
    }

    if (isGuest) {
      this.prefs = {
        ...DEFAULT_PREFS,
        onboardingDone: true,
        guestMode: true,
        activeProfileId: 'guest',
        userName: 'Guest Session',
        avatarColor: '#64748b',
        passcode: '',
        developerBio: 'Temporary Guest workspace profile (activity history disabled).',
      };
    } else {
      const target = this.profiles.find((p) => p.id === profileId) || this.profiles[0];
      const stored = prefsStorage.get(`zenith_profile_prefs_${target.id}`, {});
      this.prefs = {
        ...DEFAULT_PREFS,
        ...stored,
        onboardingDone: true,
        guestMode: false,
        activeProfileId: target.id,
        userName: target.name,
        avatarColor: target.avatarColor || '#0a84ff',
        avatarImage: target.avatarImage || '',
        passcode: target.passcode || '',
        developerBio: target.bio || DEFAULT_PREFS.developerBio,
      };
    }
    this.save();
    this.applyVisuals();
    bus.emit('prefs:changed', this.prefs);
    bus.emit('profiles:changed', this.profiles);
    bus.emit(OS_EVENTS.PROFILE_CHANGED, { profileId: this.prefs.activeProfileId, guestMode: this.prefs.guestMode, action: 'switch' }, { source: 'state' });
  }

  getCommandHistory() {
    return prefsStorage.get(COMMAND_HISTORY_KEY, []);
  }

  getSetupDraft() {
    const raw = prefsStorage.get(SETUP_DRAFT_KEY, null);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  }

  saveSetupDraft(draft) {
    if (!draft || typeof draft !== 'object') return;
    prefsStorage.set(SETUP_DRAFT_KEY, { ...draft, updatedAt: Date.now() });
  }

  clearSetupDraft() {
    prefsStorage.remove(SETUP_DRAFT_KEY);
  }

  pushCommandHistory(query) {
    const q = (query || '').trim();
    if (!q) return;
    const hist = [q, ...this.getCommandHistory().filter((x) => x !== q)].slice(0, 12);
    prefsStorage.set(COMMAND_HISTORY_KEY, hist);
  }

  clearCommandHistory() {
    prefsStorage.remove(COMMAND_HISTORY_KEY);
  }

  async initNotifications() {
    const saved = await dbGetAll(STORES.NOTIFICATIONS);
    if (saved.length > 0) {
      this.notifications = saved.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    } else {
      const seed = {
        id: 'notif_welcome',
        title: 'Zenith OS Ready',
        body: 'Press Ctrl+Space for Command Center or explore App Store & Settings.',
        appId: 'settings',
        read: false,
        createdAt: Date.now(),
        time: 'Just now',
      };
      this.notifications = [seed];
      await dbPut(STORES.NOTIFICATIONS, seed);
    }
    bus.emit('notifications:changed', this.notifications);
  }

  save() {
    const res = prefsStorage.set(PREFS_KEY, this.prefs);
    this.lastStorageError = res?.ok === false ? res.error || 'Storage write unavailable' : getLastLocalStorageError();
    if (!this.prefs.guestMode && this.prefs.activeProfileId) {
      prefsStorage.set(`zenith_profile_prefs_${this.prefs.activeProfileId}`, this.prefs);
    }
    return res;
  }

  updatePref(patch) {
    const merged = { ...this.prefs, ...patch };
    if ('focusProfile' in patch) {
      merged.focusProfile = normalizeFocusProfile(patch.focusProfile, this.prefs.focusProfile);
    }
    if ('sessionStartupMode' in patch) {
      merged.sessionRestoreEnabled = patch.sessionStartupMode !== 'fresh';
    }
    this.prefs = merged;
    if (!this.prefs.guestMode) {
      const idx = this.profiles.findIndex((p) => p.id === this.prefs.activeProfileId);
      if (idx !== -1) {
        this.profiles[idx] = {
          ...this.profiles[idx],
          name: this.prefs.userName,
          avatarColor: this.prefs.avatarColor,
          avatarImage: this.prefs.avatarImage || this.profiles[idx].avatarImage || '',
          passcode: this.prefs.passcode,
          bio: this.prefs.developerBio,
        };
        this.saveProfiles();
      }
    }
    this.save();
    this.applyVisuals();
    if (
      this.googleAccount?.signedIn &&
      ('theme' in patch || 'accentColor' in patch || 'wallpaperId' in patch)
    ) {
      try {
        this.syncCloudPrefsNow();
      } catch {}
    }
    bus.emit('prefs:changed', this.prefs);
    bus.emit(OS_EVENTS.SETTINGS_CHANGED, { patch }, { source: 'state' });
    if ('theme' in patch || 'accentColor' in patch || 'highContrast' in patch) {
      bus.emit(OS_EVENTS.THEME_CHANGED, { theme: this.prefs.theme, accentColor: this.prefs.accentColor }, { source: 'state' });
    }
  }

  getActiveSpace() {
    return this.prefs.spaces.find((s) => s.id === this.prefs.activeSpace) || this.prefs.spaces[0];
  }

  getActiveSpaceName() {
    const sp = this.getActiveSpace();
    return sp ? sp.name : `Workspace ${this.prefs.activeSpace}`;
  }

  restoreDefaultDesktopLayout() {
    this.updatePref({
      pinnedDockIds: [...DEFAULT_PINNED_DOCK],
      dockSize: 48,
      dockPosition: 'bottom',
      dockAutoHide: false,
      dockMagnification: true,
      stageManagerEnabled: false,
      desktopIconsVisible: true,
      desktopIcons: DEFAULT_PREFS.desktopIcons.map((d) => ({ ...d })),
    });
    bus.emit('desktop:refresh-icons');
    bus.emit('wm:changed');
    return true;
  }

  startFocusMode({ name, durationMinutes = 0, targetSpace, hideDesktopClutter, reduceMotion, apps } = {}) {
    const cur = normalizeFocusProfile(this.prefs.focusProfile, DEFAULT_PREFS.focusProfile);
    const mins = Math.max(0, Number(durationMinutes) || 0);
    const until = mins > 0 ? Date.now() + mins * 60000 : null;
    const next = {
      ...cur,
      active: true,
      name: String(name || cur.name || 'Deep Work').trim() || 'Deep Work',
      until,
      previousSpace: cur.active ? cur.previousSpace : this.prefs.activeSpace,
      targetSpace: targetSpace !== undefined ? targetSpace : cur.targetSpace,
      hideDesktopClutter: hideDesktopClutter !== undefined ? Boolean(hideDesktopClutter) : cur.hideDesktopClutter,
      reduceMotion: reduceMotion !== undefined ? Boolean(reduceMotion) : Boolean(cur.reduceMotion),
      apps: Array.isArray(apps) ? apps : cur.apps,
    };
    this.updatePref({ focusProfile: next });
    bus.emit('focus:tick', next);
    return next;
  }

  stopFocusMode({ silent = false } = {}) {
    const cur = normalizeFocusProfile(this.prefs.focusProfile, DEFAULT_PREFS.focusProfile);
    if (!cur.active && !cur.until) return cur;
    const next = { ...cur, active: false, until: null };
    this.updatePref({ focusProfile: next });
    bus.emit('focus:tick', next);
    if (!silent && typeof this.showToast === 'function') {
      this.showToast('Focus Mode Ended', 'Notifications and desktop clutter settings restored.');
    }
    return next;
  }

  saveCustomTheme(name) {
    const clean = String(name || '').trim().slice(0, 40) || `Custom Theme ${(this.prefs.customThemes?.length || 0) + 1}`;
    const entry = {
      id: `thm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      name: clean,
      theme: this.prefs.theme || 'dark',
      accentColor: this.prefs.accentColor || '#0a84ff',
      translucency: this.prefs.translucency !== false && !this.prefs.reducedTransparency,
      density: this.prefs.density || 'cozy',
      wallpaperId: this.prefs.wallpaperId || 'alpine-aurora',
      highContrast: Boolean(this.prefs.highContrast),
      updatedAt: Date.now(),
    };
    const next = [entry, ...(this.prefs.customThemes || []).filter((t) => t.name.toLowerCase() !== clean.toLowerCase())].slice(0, 16);
    this.updatePref({ customThemes: next });
    return entry;
  }

  renameCustomTheme(id, newName) {
    const clean = String(newName || '').trim().slice(0, 40);
    if (!clean) return false;
    const next = (this.prefs.customThemes || []).map((t) => (t.id === id ? { ...t, name: clean, updatedAt: Date.now() } : t));
    this.updatePref({ customThemes: next });
    return true;
  }

  applyCustomTheme(id) {
    const found = (this.prefs.customThemes || []).find((t) => t.id === id);
    if (!found) return null;
    this.updatePref({
      theme: ['light', 'dark', 'auto'].includes(found.theme) ? found.theme : 'dark',
      accentColor: found.accentColor || '#0a84ff',
      translucency: found.translucency !== false,
      reducedTransparency: found.translucency === false,
      density: found.density || 'cozy',
      highContrast: Boolean(found.highContrast),
      ...(found.wallpaperId ? { wallpaperId: found.wallpaperId, customWallpaper: null } : {}),
    });
    return found;
  }

  deleteCustomTheme(id) {
    const existing = this.prefs.customThemes || [];
    const next = existing.filter((t) => t.id !== id);
    if (next.length === existing.length) return false;
    this.updatePref({ customThemes: next });
    return true;
  }

  resetDefaultTheme() {
    if (typeof document !== 'undefined') {
      const root = document.documentElement;
      ['--ext-accent-override', '--accent-hover', '--surface-app'].forEach((v) => root.style.removeProperty(v));
    }
    this.updatePref({
      theme: DEFAULT_PREFS.theme,
      accentColor: DEFAULT_PREFS.accentColor,
      translucency: DEFAULT_PREFS.translucency,
      reducedTransparency: DEFAULT_PREFS.reducedTransparency,
      density: DEFAULT_PREFS.density,
      highContrast: false,
      textScale: 1,
    });
    return true;
  }

  exportPortablePreferences() {
    return buildPortablePrefsSnapshot(this.prefs);
  }

  importPortablePreferences(payload) {
    const check = validatePortablePrefsSnapshot(payload);
    if (!check.valid) throw new Error(check.errors.join(' '));
    this.updatePref(check.sanitizedPatch);
    return check.summary;
  }

  _syncFocusTimer() {
    if (this._focusTimer) {
      clearInterval(this._focusTimer);
      this._focusTimer = null;
    }
    const fp = normalizeFocusProfile(this.prefs.focusProfile, DEFAULT_PREFS.focusProfile);
    if (!fp.active || !fp.until || typeof setInterval === 'undefined') return;
    this._focusTimer = setInterval(() => {
      const cur = normalizeFocusProfile(this.prefs.focusProfile, DEFAULT_PREFS.focusProfile);
      if (!cur.active || !cur.until) {
        clearInterval(this._focusTimer);
        this._focusTimer = null;
        return;
      }
      if (Date.now() >= cur.until) {
        this.stopFocusMode();
        this.pushNotification('Focus Session Complete', `${cur.name} timer has ended.`, { appId: 'focus' });
        return;
      }
      bus.emit('focus:tick', cur);
    }, 1000);
  }

  _syncSlideshowTimer() {
    if (this._slideshowTimer) {
      clearInterval(this._slideshowTimer);
      this._slideshowTimer = null;
    }
    if (!this.prefs.wallpaperSlideshow || this.prefs.lowPowerMode || typeof setInterval === 'undefined') return;
    const intervalMs = Math.max(15000, Math.min(3600000, (Number(this.prefs.wallpaperSlideshowSec) || 300) * 1000));
    this._slideshowTimer = setInterval(() => {
      if (this.prefs.lowPowerMode || !this.prefs.wallpaperSlideshow) return;
      const idx = WALLPAPERS.findIndex((w) => w.id === this.prefs.wallpaperId);
      const next = WALLPAPERS[(idx + 1) % WALLPAPERS.length];
      if (next) this.updatePref({ wallpaperId: next.id, customWallpaper: null });
    }, intervalMs);
  }

  applyVisuals() {
    const root = document.documentElement;
    root.lang = this.prefs.language || 'en-US';
    root.setAttribute('data-region', this.prefs.region || 'US');
    const fp = normalizeFocusProfile(this.prefs.focusProfile, DEFAULT_PREFS.focusProfile);
    this.prefs.focusProfile = fp;
    const prefersDark =
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-color-scheme: dark)').matches
        : true;
    const effectiveTheme = resolveEffectiveTheme(this.prefs.theme || 'dark', prefersDark);
    root.setAttribute('data-theme', effectiveTheme);
    root.setAttribute('data-theme-pref', this.prefs.theme || 'dark');
    if (typeof window !== 'undefined' && typeof window.AetherNative?.setSystemThemeMode === 'function') {
      try {
        window.AetherNative.setSystemThemeMode(effectiveTheme);
      } catch {}
    }
    root.setAttribute('data-contrast', this.prefs.highContrast ? 'high' : 'normal');
    root.setAttribute(
      'data-motion',
      this.prefs.reducedMotion || this.prefs.lowPowerMode || (fp.active && fp.reduceMotion) ? 'reduced' : 'normal'
    );
    root.setAttribute('data-low-power', this.prefs.lowPowerMode ? 'on' : 'off');
    root.setAttribute('data-ambient', this.prefs.ambientCanvasWallpaper && !this.prefs.lowPowerMode && !this.prefs.reducedMotion ? 'on' : 'off');
    root.setAttribute('data-focus', fp.active ? 'active' : 'off');
    root.setAttribute('data-focus-clutter', fp.active && fp.hideDesktopClutter ? 'hide' : 'show');
    root.setAttribute('data-glass', this.prefs.reducedTransparency || this.prefs.translucency === false ? 'opaque' : 'translucent');
    root.setAttribute('data-touch-targets', this.prefs.largeTouchTargets ? 'large' : 'normal');
    root.setAttribute('data-focus-rings', this.prefs.enhancedFocusRings !== false ? 'enhanced' : 'standard');
    root.setAttribute('data-density', this.prefs.density || 'cozy');
    root.style.setProperty('--font-scale', String(this.prefs.textScale || 1));
    root.style.setProperty('--accent', this.prefs.accentColor || '#0a84ff');
    root.style.setProperty('--accent-soft', hexToRgba(this.prefs.accentColor || '#0a84ff', 0.2));
    root.style.setProperty('--dock-icon-size', `${this.prefs.dockSize || 48}px`);

    const activeSpaceObj = this.getActiveSpace();
    const spaceWallId = activeSpaceObj?.wallpaperId || this.prefs.wallpaperId;
    const wallEl = document.getElementById('wallpaper-layer');
    const wall = WALLPAPERS.find((w) => w.id === spaceWallId) || WALLPAPERS[0];
    let bgStyle = '';
    if (activeSpaceObj?.customWallpaper) {
      bgStyle = `url("${activeSpaceObj.customWallpaper}")`;
    } else if (activeSpaceObj?.wallpaperId) {
      bgStyle = wall.src ? `url("${wall.src}")` : wall.gradient;
    } else if (this.prefs.customWallpaper) {
      bgStyle = `url("${this.prefs.customWallpaper}")`;
    } else if (wall.src) {
      bgStyle = `url("${wall.src}")`;
    } else {
      bgStyle = wall.gradient;
    }

    const fit = ['cover', 'contain', 'center'].includes(this.prefs.wallpaperFit) ? this.prefs.wallpaperFit : 'cover';
    if (wallEl) {
      wallEl.style.backgroundImage = bgStyle;
      wallEl.style.backgroundSize = fit === 'center' ? 'auto' : fit;
      wallEl.style.backgroundRepeat = 'no-repeat';
      wallEl.style.backgroundPosition = 'center center';
    }
    root.style.setProperty('--wallpaper', bgStyle);
    let lockBgStyle = bgStyle;
    if (this.prefs.lockCustomWallpaper) {
      lockBgStyle = `url("${this.prefs.lockCustomWallpaper}")`;
    } else if (this.prefs.lockWallpaperId) {
      const lockWall = WALLPAPERS.find((w) => w.id === this.prefs.lockWallpaperId);
      if (lockWall) {
        lockBgStyle = lockWall.src ? `url("${lockWall.src}")` : lockWall.gradient;
      }
    }
    root.style.setProperty('--lock-wallpaper', lockBgStyle);

    const dimmer = document.getElementById('brightness-dimmer');
    if (dimmer) {
      const dimAlpha = Math.max(0, Math.min(0.65, (100 - (this.prefs.brightness ?? 100)) / 110));
      dimmer.style.opacity = String(dimAlpha);
    }

    const dockPos = ['bottom', 'left', 'right'].includes(this.prefs.dockPosition) ? this.prefs.dockPosition : 'bottom';
    const dockMag = this.prefs.dockMagnification !== false && !this.prefs.lowPowerMode;
    const stageMgr = Boolean(this.prefs.stageManagerEnabled);
    root.setAttribute('data-dock-pos', dockPos);
    root.setAttribute('data-dock-mag', dockMag ? 'on' : 'off');
    root.setAttribute('data-stage-manager', stageMgr ? 'on' : 'off');

    const dockContainer = document.getElementById('dock-container');
    if (dockContainer) {
      dockContainer.classList.toggle('auto-hidden', !!this.prefs.dockAutoHide);
      dockContainer.classList.toggle('dock-pos-left', dockPos === 'left');
      dockContainer.classList.toggle('dock-pos-right', dockPos === 'right');
      dockContainer.classList.toggle('dock-pos-bottom', dockPos === 'bottom');
      dockContainer.classList.toggle('no-magnify', !dockMag);
    }

    const focusHide = !!(this.prefs.focusProfile?.active && this.prefs.focusProfile?.hideDesktopClutter);
    const iconsEl = document.getElementById('desktop-icons');
    const widgetsEl = document.getElementById('desktop-widgets');
    if (iconsEl) {
      iconsEl.classList.toggle('focus-hidden', focusHide);
      iconsEl.classList.toggle('icons-user-hidden', this.prefs.desktopIconsVisible === false);
    }
    if (widgetsEl) widgetsEl.classList.toggle('focus-hidden', focusHide);
    this._syncSlideshowTimer();
    this._syncFocusTimer();
  }

  async pushNotification(title, body, opts = {}) {
    const appRules = this.prefs.perAppNotifications || {};
    if (opts.appId && appRules[opts.appId] === false) {
      return;
    }

    const now = Date.now();
    const item = {
      id: `n_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      title,
      body,
      appId: opts.appId || null,
      context: opts.context || null,
      actionLabel: opts.actionLabel || null,
      read: false,
      createdAt: now,
      time: new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: !this.prefs.clock24h }),
    };
    this.notifications.unshift(item);
    if (this.notifications.length > 40) {
      const removed = this.notifications.pop();
      if (removed) dbDelete(STORES.NOTIFICATIONS, removed.id).catch(() => {});
    }
    dbPut(STORES.NOTIFICATIONS, item).catch(() => {});
    bus.emit('notifications:changed', this.notifications);
    bus.emit(OS_EVENTS.NOTIFICATION_CREATED, { id: item.id, title: item.title, appId: item.appId }, { source: opts.appId || 'state' });

    const silenced = this.prefs.dnd || this.prefs.focusProfile?.active;
    if (!silenced) {
      this.showToast(title, body, item.appId, item.context);
      if (
        this.prefs.browserNotifications &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted' &&
        document.hidden
      ) {
        try {
          new Notification(title, { body });
        } catch {}
      }
    }
    return item;
  }

  async updateNotification(id, patch = {}) {
    const idx = this.notifications.findIndex((n) => n.id === id);
    if (idx === -1) {
      const existing = await dbGet(STORES.NOTIFICATIONS, id);
      if (!existing) return null;
      const updated = { ...existing, ...patch, id };
      await dbPut(STORES.NOTIFICATIONS, updated);
      return updated;
    }
    const updated = { ...this.notifications[idx], ...patch, id };
    this.notifications[idx] = updated;
    await dbPut(STORES.NOTIFICATIONS, updated).catch(() => {});
    bus.emit('notifications:changed', this.notifications);
    return updated;
  }

  async markAllRead() {
    for (const n of this.notifications) {
      if (!n.read) {
        n.read = true;
        await dbPut(STORES.NOTIFICATIONS, n);
      }
    }
    bus.emit('notifications:changed', this.notifications);
  }

  async dismissNotification(id) {
    this.notifications = this.notifications.filter((n) => n.id !== id);
    await dbDelete(STORES.NOTIFICATIONS, id);
    bus.emit('notifications:changed', this.notifications);
  }

  async clearNotifications() {
    this.notifications = [];
    await dbClear(STORES.NOTIFICATIONS);
    bus.emit('notifications:changed', this.notifications);
  }

  showToast(title, body, appId = null, context = null, onClick = null) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = 'toast-banner';
    if (appId || onClick) toast.style.cursor = 'pointer';
    toast.innerHTML = `<div class="toast-title"></div><div class="toast-body"></div>`;
    toast.querySelector('.toast-title').textContent = title;
    toast.querySelector('.toast-body').textContent = body;
    if (appId || onClick) {
      toast.addEventListener('click', () => {
        if (typeof onClick === 'function') onClick();
        else if (appId) bus.emit('app:launch', { appId, context });
        toast.remove();
      });
    }
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.25s ease';
      setTimeout(() => toast.remove(), 260);
    }, 3600);
  }
}

function hexToRgba(hex, alpha) {
  const clean = String(hex || '#0a84ff').replace('#', '');
  const n = parseInt(clean, 16);
  if (Number.isNaN(n)) return `rgba(10,132,255,${alpha})`;
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const sysState = new SystemState();

