import { APP_ICONS } from '../core/icons.js';
import { STORES, dbGetAll } from '../core/storage.js';
import { mountFinder } from './finder.js';
import { mountBrowser } from './browser.js';
import { mountMail } from './mail.js';
import { mountWhatsApp } from './whatsapp.js';
import { mountMusic } from './music.js';
import { mountNotes } from './notes.js';
import { mountCalendar } from './calendar.js';
import { mountCalculator } from './calculator.js';
import { mountPhotos } from './photos.js';
import { mountPreview } from './preview.js';
import { mountTextEdit } from './textedit.js';
import { mountTerminal } from './terminal.js';
import { mountSettings } from './settings.js';
import { mountActivityMonitor } from './activity-monitor.js';
import { mountAppStore, getInstalledAppIds } from './app-store.js';
import { mountShortcuts } from './shortcuts.js';
import { mountAssistant } from './assistant.js';
import { mountSiri } from './siri.js';
import { mountCreatorHub } from './creator-hub.js';
import { mountCodeEditor } from './code-editor.js';
import {
  mountBackup,
  mountDevTools,
  mountSysInfo,
  mountExtensionsApp,
  mountClipboardApp,
  mountTimelineApp,
} from './system-utils.js';
import { mountHelpCenter, mountArchiveUtility } from './help-archive.js';
import {
  mountContacts,
  mountMessages,
  mountReminders,
  mountJournal,
  mountMaps,
  mountWeather,
} from './comm-apps.js';
import { mountWriter, mountSheets, mountSlides } from './office-apps.js';
import {
  mountDictionary,
  mountTranslate,
  mountWhiteboard,
  mountStickyNotes,
} from './utility-apps.js';
import { mountPasswords } from './passwords.js';
import { mountZenithSync } from './sync.js';
import { mountZenithShare } from './share.js';
import {
  mountPlayer,
  mountPodcasts,
  mountBooks,
  mountRecorder,
  mountCamera,
  mountMovieStudio,
} from './media-apps.js';
import { mountMusicStudio } from './music-studio.js';
import {
  mountFonts,
  mountChess,
  mountHomeApp,
} from './creative-apps.js';
import {
  mountSketchpad,
  mountFocusTimer,
  mountWorldClock,
  mountUnitConverter,
  mountKanban,
  mountFlashcards,
  mountGameGrid,
} from './mini-apps.js';
import { bus } from '../core/events.js';
import { ROOT_IDS } from '../core/fs.js';
import { runtime, normalizeAppManifest } from '../core/runtime.js';
import { TRUST_TIERS } from '../core/permissions.js';

const CORE_SYSTEM_IDS = new Set(['finder', 'settings', 'monitor', 'appstore', 'backup', 'devtools', 'sysinfo', 'extensions', 'clipboard', 'timeline', 'help', 'archive', 'sync', 'share', 'siri']);

const FILE_TYPE_SUPPORT = {
  finder: ['.html', '.htm', '.txt', '.md', '.json', '.pdf', '.png', '.jpg', '.svg', '.zip', '*'],
  preview: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.pdf', '.md', '.json', '.csv', '.txt', '.html'],
  writer: ['.txt', '.md', '.html'],
  sheets: ['.csv', '.json'],
  code: ['.js', '.ts', '.css', '.html', '.json', '.md', '.py', '.kt', '.java', '.xml'],
  textedit: ['.txt', '.md', '.log', '.csv'],
  photos: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'],
  player: ['.mp3', '.wav', '.ogg', '.mp4', '.webm'],
  browser: ['.html', '.htm'],
  archive: ['.zip'],
  share: ['*'],
};

const APP_PERMISSIONS_MAP = {
  finder: ['fs.read', 'fs.write', 'storage.app', 'notifications', 'clipboard', 'ipc.share'],
  settings: ['fs.read', 'fs.write', 'storage.app', 'notifications', 'clipboard', 'ipc.share'],
  backup: ['fs.read', 'fs.write', 'storage.app', 'notifications'],
  sync: ['fs.read', 'fs.write', 'storage.app', 'notifications', 'network.fetch', 'ipc.share'],
  share: ['fs.read', 'fs.write', 'storage.app', 'notifications', 'network.fetch', 'ipc.share'],
  siri: ['fs.read', 'storage.app', 'notifications', 'network.fetch', 'clipboard'],
  mail: ['fs.read', 'fs.write', 'storage.app', 'notifications', 'network.fetch', 'clipboard', 'ipc.share'],
  whatsapp: ['fs.read', 'fs.write', 'storage.app', 'notifications', 'network.fetch', 'clipboard', 'ipc.share'],
  devtools: ['storage.app', 'notifications'],
  monitor: ['storage.app', 'notifications'],
  camera: ['fs.write', 'storage.app', 'device.media', 'notifications', 'ipc.share'],
  recorder: ['fs.write', 'storage.app', 'device.media', 'notifications'],
  shortcuts: ['fs.read', 'fs.write', 'storage.app', 'notifications', 'automation', 'ipc.share'],
  calculator: ['storage.app', 'clipboard'],
  converter: ['storage.app', 'clipboard'],
  focus: ['storage.app', 'notifications'],
  worldclock: ['storage.app'],
};

function enrichManifest(raw, defaultTier) {
  return normalizeAppManifest(raw, {
    version: raw.version || '27.5.0',
    trustTier: raw.trustTier || (CORE_SYSTEM_IDS.has(raw.id) ? TRUST_TIERS.CORE : defaultTier),
    requiredServices: raw.requiredServices || (CORE_SYSTEM_IDS.has(raw.id) ? ['storage', 'events', 'wm'] : ['storage', 'events', 'wm']),
    optionalServices: raw.optionalServices || ['fs', 'notifications', 'clipboard', 'dialogs'],
    supportedFileTypes: raw.supportedFileTypes || FILE_TYPE_SUPPORT[raw.id] || [],
    supportedActions: raw.supportedActions || [],
    offlineCapable: raw.offlineCapable !== undefined ? Boolean(raw.offlineCapable) : raw.id !== 'browser',
    permissions: raw.permissions || APP_PERMISSIONS_MAP[raw.id] || ['fs.read', 'fs.write', 'storage.app', 'notifications', 'clipboard', 'ipc.share'],
    minPlatformVersion: raw.minPlatformVersion || '27.0',
    developer: raw.developer || 'Zenith OS Team',
  });
}

export const CORE_APPS = [
  // System & Core Desktop
  { id: 'finder', name: 'Files', category: 'System', icon: APP_ICONS.finder, defaultWidth: 880, defaultHeight: 560, multiWindow: true, dockPinned: true, description: 'Virtual filesystem manager with Quick Look, version history, and Open With routing.', mount: mountFinder },
  { id: 'browser', name: 'Compass Browser', category: 'Communication', icon: APP_ICONS.browser, defaultWidth: 940, defaultHeight: 620, multiWindow: true, dockPinned: true, offlineCapable: false, description: 'Tabbed web navigator with bookmarks, downloads, and private sessions (live web requires internet).', mount: mountBrowser },
  { id: 'settings', name: 'System Settings', category: 'System', icon: APP_ICONS.settings, defaultWidth: 840, defaultHeight: 560, multiWindow: false, dockPinned: true, description: 'Searchable System Settings, accessibility center, app permissions, and recovery.', mount: mountSettings },
  { id: 'terminal', name: 'Terminal', category: 'System', icon: APP_ICONS.terminal, defaultWidth: 700, defaultHeight: 440, multiWindow: true, dockPinned: true, description: 'Command shell integrated with the Zenith virtual filesystem.', mount: mountTerminal },
  { id: 'monitor', name: 'Activity & Power Center', category: 'System', icon: APP_ICONS.monitor, defaultWidth: 760, defaultHeight: 500, multiWindow: false, dockPinned: false, description: 'Inspect running instances, Low-Power Mode, runtime telemetry, and diagnostics.', mount: mountActivityMonitor },
  { id: 'appstore', name: 'App Store', category: 'System', icon: APP_ICONS.appstore, defaultWidth: 820, defaultHeight: 540, multiWindow: false, dockPinned: true, description: 'Discover built-in utilities and install validated Creator Hub packages.', mount: mountAppStore },
  { id: 'creatorhub', name: 'Creator Hub', category: 'Utilities', icon: APP_ICONS.creatorhub, defaultWidth: 880, defaultHeight: 560, multiWindow: false, dockPinned: false, description: 'Developer studio for authoring, validating, previewing, and packaging Zenith OS apps.', mount: mountCreatorHub },
  { id: 'shortcuts', name: 'Automation Studio', category: 'System', icon: APP_ICONS.shortcuts, defaultWidth: 820, defaultHeight: 540, multiWindow: false, dockPinned: false, description: 'Visual workflow builder with triggers, conditions, and OS automation blocks.', mount: mountShortcuts },
  { id: 'backup', name: 'Recovery & Backup', category: 'System', icon: APP_ICONS.backup, defaultWidth: 700, defaultHeight: 520, multiWindow: false, dockPinned: false, mount: mountBackup },
  { id: 'devtools', name: 'Developer Mode', category: 'System', icon: APP_ICONS.devtools, defaultWidth: 760, defaultHeight: 500, multiWindow: false, dockPinned: false, description: 'Inspect OS services, diagnostics events, IndexedDB stores, and sanitized health reports.', mount: mountDevTools },
  { id: 'sysinfo', name: 'About Zenith OS', category: 'System', icon: APP_ICONS.sysinfo, defaultWidth: 520, defaultHeight: 460, multiWindow: false, dockPinned: false, mount: mountSysInfo },
  { id: 'extensions', name: 'Extensions', category: 'System', icon: APP_ICONS.extensions, defaultWidth: 700, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountExtensionsApp },
  { id: 'clipboard', name: 'Universal Clipboard', category: 'Utilities', icon: APP_ICONS.clipboard, defaultWidth: 620, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountClipboardApp },
  { id: 'timeline', name: 'Activity Timeline', category: 'System', icon: APP_ICONS.timeline, defaultWidth: 660, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountTimelineApp },
  { id: 'help', name: 'Help Center', category: 'System', icon: APP_ICONS.help, defaultWidth: 740, defaultHeight: 520, multiWindow: false, dockPinned: false, description: 'Interactive Zenith OS guides, live shortcuts directory, and system recovery links.', mount: mountHelpCenter },
  { id: 'archive', name: 'Archive Utility', category: 'Utilities', icon: APP_ICONS.archive, defaultWidth: 760, defaultHeight: 500, multiWindow: true, dockPinned: false, description: 'Inspect, extract, and pack .zip archives on Zenith Drive.', mount: mountArchiveUtility },
  { id: 'sync', name: 'Cloud Sync', category: 'System', icon: APP_ICONS.sync, defaultWidth: 820, defaultHeight: 560, multiWindow: false, dockPinned: true, description: 'Multi-device cloud sync, conflict resolution, device revocation, and version restore.', mount: mountZenithSync },
  { id: 'share', name: 'Beam Share', category: 'Communication', icon: APP_ICONS.share, defaultWidth: 780, defaultHeight: 560, multiWindow: false, dockPinned: true, description: 'Wireless peer-to-peer WebRTC & encrypted relay file sharing.', mount: mountZenithShare },
  { id: 'siri', name: 'Siri', category: 'Utilities', icon: APP_ICONS.siri, defaultWidth: 880, defaultHeight: 600, multiWindow: false, dockPinned: true, offlineCapable: false, description: 'AI assistant powered by Gemini (Firebase AI Logic & App Check on Android, optional API key on Web).', mount: mountSiri },
  { id: 'assistant', name: 'Zenith Assistant', category: 'Utilities', icon: APP_ICONS.assistant, defaultWidth: 800, defaultHeight: 540, multiWindow: false, dockPinned: false, description: 'Local app/file/settings assistant, extractive summarizer, and automation drafter.', mount: mountAssistant },

  // Communication & Personal Info
  { id: 'mail', name: 'Mail', category: 'Communication', icon: APP_ICONS.mail, defaultWidth: 820, defaultHeight: 530, multiWindow: false, dockPinned: true, mount: mountMail },
  { id: 'whatsapp', name: 'WhatsApp', category: 'Communication', icon: APP_ICONS.whatsapp, defaultWidth: 880, defaultHeight: 560, multiWindow: false, dockPinned: true, description: 'Real-time cross-user WhatsApp chat powered by @zenithos IDs and cloud sync.', mount: mountWhatsApp },
  { id: 'messages', name: 'Messages', category: 'Communication', icon: APP_ICONS.messages, defaultWidth: 740, defaultHeight: 500, multiWindow: false, dockPinned: true, mount: mountMessages },
  { id: 'contacts', name: 'Contacts', category: 'Communication', icon: APP_ICONS.contacts, defaultWidth: 720, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountContacts },
  { id: 'calendar', name: 'Calendar', category: 'Productivity', icon: APP_ICONS.calendar, defaultWidth: 840, defaultHeight: 550, multiWindow: false, dockPinned: true, mount: mountCalendar },
  { id: 'reminders', name: 'Reminders', category: 'Productivity', icon: APP_ICONS.reminders, defaultWidth: 720, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountReminders },
  { id: 'notes', name: 'Notes', category: 'Productivity', icon: APP_ICONS.notes, defaultWidth: 780, defaultHeight: 520, multiWindow: false, dockPinned: true, mount: mountNotes },
  { id: 'journal', name: 'Journal', category: 'Productivity', icon: APP_ICONS.journal, defaultWidth: 740, defaultHeight: 500, multiWindow: false, dockPinned: false, mount: mountJournal },
  { id: 'maps', name: 'Maps', category: 'Utilities', icon: APP_ICONS.maps, defaultWidth: 840, defaultHeight: 540, multiWindow: false, dockPinned: false, mount: mountMaps },
  { id: 'weather', name: 'Weather', category: 'Utilities', icon: APP_ICONS.weather, defaultWidth: 620, defaultHeight: 500, multiWindow: false, dockPinned: false, mount: mountWeather },
  { id: 'home', name: 'Home Connector', category: 'Utilities', icon: APP_ICONS.home, defaultWidth: 660, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountHomeApp },

  // Productivity, Office & Security
  { id: 'writer', name: 'Writer', category: 'Productivity', icon: APP_ICONS.writer, defaultWidth: 820, defaultHeight: 560, multiWindow: true, dockPinned: false, mount: mountWriter },
  { id: 'sheets', name: 'Sheets', category: 'Productivity', icon: APP_ICONS.sheets, defaultWidth: 840, defaultHeight: 540, multiWindow: false, dockPinned: false, mount: mountSheets },
  { id: 'slides', name: 'Slides', category: 'Productivity', icon: APP_ICONS.slides, defaultWidth: 840, defaultHeight: 540, multiWindow: false, dockPinned: false, mount: mountSlides },
  { id: 'textedit', name: 'TextEdit', category: 'Productivity', icon: APP_ICONS.textedit, defaultWidth: 680, defaultHeight: 490, multiWindow: true, dockPinned: false, mount: mountTextEdit },
  { id: 'code', name: 'Developer Studio', category: 'Productivity', icon: APP_ICONS.code, defaultWidth: 900, defaultHeight: 580, multiWindow: true, dockPinned: false, description: 'Multi-tab code IDE with VFS project explorer, syntax validation & live preview.', mount: mountCodeEditor },
  { id: 'calculator', name: 'Calculator', category: 'Utilities', icon: APP_ICONS.calculator, defaultWidth: 340, defaultHeight: 480, minWidth: 280, minHeight: 400, multiWindow: false, dockPinned: true, mount: mountCalculator },
  { id: 'dictionary', name: 'Dictionary', category: 'Utilities', icon: APP_ICONS.dictionary, defaultWidth: 640, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountDictionary },
  { id: 'translate', name: 'Translate', category: 'Utilities', icon: APP_ICONS.translate, defaultWidth: 720, defaultHeight: 440, multiWindow: false, dockPinned: false, mount: mountTranslate },
  { id: 'whiteboard', name: 'Whiteboard', category: 'Media & Creative', icon: APP_ICONS.whiteboard, defaultWidth: 820, defaultHeight: 540, multiWindow: false, dockPinned: false, mount: mountWhiteboard },
  { id: 'stickynotes', name: 'Sticky Notes', category: 'Productivity', icon: APP_ICONS.stickynotes, defaultWidth: 700, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountStickyNotes },
  { id: 'passwords', name: 'Passwords Vault', category: 'System', icon: APP_ICONS.passwords, defaultWidth: 680, defaultHeight: 500, multiWindow: false, dockPinned: false, mount: mountPasswords },

  // Media & Creative
  { id: 'photos', name: 'Photos', category: 'Media & Creative', icon: APP_ICONS.photos, defaultWidth: 820, defaultHeight: 540, multiWindow: false, dockPinned: true, mount: mountPhotos },
  { id: 'preview', name: 'Preview', category: 'Media & Creative', icon: APP_ICONS.preview, defaultWidth: 700, defaultHeight: 520, multiWindow: true, dockPinned: false, mount: mountPreview },
  { id: 'music', name: 'Music', category: 'Media & Creative', icon: APP_ICONS.music, defaultWidth: 780, defaultHeight: 500, multiWindow: false, dockPinned: true, mount: mountMusic },
  { id: 'player', name: 'Media Player', category: 'Media & Creative', icon: APP_ICONS.player, defaultWidth: 780, defaultHeight: 500, multiWindow: false, dockPinned: false, mount: mountPlayer },
  { id: 'podcasts', name: 'Podcasts', category: 'Media & Creative', icon: APP_ICONS.podcasts, defaultWidth: 760, defaultHeight: 500, multiWindow: false, dockPinned: false, mount: mountPodcasts },
  { id: 'books', name: 'Books', category: 'Media & Creative', icon: APP_ICONS.books, defaultWidth: 760, defaultHeight: 520, multiWindow: false, dockPinned: false, mount: mountBooks },
  { id: 'recorder', name: 'Voice Recorder', category: 'Media & Creative', icon: APP_ICONS.recorder, defaultWidth: 460, defaultHeight: 380, multiWindow: false, dockPinned: false, mount: mountRecorder },
  { id: 'camera', name: 'Camera', category: 'Media & Creative', icon: APP_ICONS.camera, defaultWidth: 640, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountCamera },
  { id: 'moviestudio', name: 'Movie Studio', category: 'Media & Creative', icon: APP_ICONS.moviestudio, defaultWidth: 820, defaultHeight: 540, multiWindow: false, dockPinned: false, mount: mountMovieStudio },
  { id: 'musicstudio', name: 'Music Studio', category: 'Media & Creative', icon: APP_ICONS.musicstudio, defaultWidth: 760, defaultHeight: 440, multiWindow: false, dockPinned: false, mount: mountMusicStudio },
  { id: 'fonts', name: 'Fonts', category: 'Utilities', icon: APP_ICONS.fonts, defaultWidth: 680, defaultHeight: 480, multiWindow: false, dockPinned: false, mount: mountFonts },
  { id: 'chess', name: 'Chess', category: 'Media & Creative', icon: APP_ICONS.chess, defaultWidth: 520, defaultHeight: 560, multiWindow: false, dockPinned: false, mount: mountChess },
];

export const OPTIONAL_APPS = [
  { id: 'sketchpad', name: 'Paint Studio', category: 'Media & Creative', icon: APP_ICONS.sketchpad, defaultWidth: 720, defaultHeight: 520, multiWindow: false, mount: mountSketchpad },
  { id: 'focus', name: 'Focus Timer', category: 'Productivity', icon: APP_ICONS.focus, defaultWidth: 380, defaultHeight: 340, multiWindow: false, mount: mountFocusTimer },
  { id: 'worldclock', name: 'World Clock', category: 'Utilities', icon: APP_ICONS.worldclock, defaultWidth: 480, defaultHeight: 440, multiWindow: false, mount: mountWorldClock },
  { id: 'converter', name: 'Unit Converter', category: 'Utilities', icon: APP_ICONS.converter, defaultWidth: 420, defaultHeight: 380, multiWindow: false, mount: mountUnitConverter },
  { id: 'kanban', name: 'Kanban Flow', category: 'Productivity', icon: APP_ICONS.kanban, defaultWidth: 740, defaultHeight: 460, multiWindow: false, mount: mountKanban },
  { id: 'flashcards', name: 'Flashcards', category: 'Productivity', icon: APP_ICONS.flashcards, defaultWidth: 480, defaultHeight: 390, multiWindow: false, mount: mountFlashcards },
  { id: 'gamegrid', name: 'Memory Grid', category: 'Media & Creative', icon: APP_ICONS.gamegrid, defaultWidth: 420, defaultHeight: 460, multiWindow: false, mount: mountGameGrid },
];

function createCustomRunner(pkg) {
  return (container, winObj, _launchContext, appCtx) => {
    winObj.setTitle(`${pkg.name} (v${pkg.version || '1.0.0'})`);
    const htmlSource = pkg.entry?.html || pkg.files?.['index.html'] || '<p>Empty package</p>';
    const iframe = document.createElement('iframe');
    iframe.sandbox = 'allow-scripts';
    iframe.style.width = '100%';
    iframe.style.height = '100%';
    iframe.style.border = 'none';
    iframe.style.background = '#fff';
    iframe.srcdoc = htmlSource;
    container.innerHTML = '';
    container.appendChild(iframe);

    const onMessage = async (ev) => {
      if (ev.source !== iframe.contentWindow) return;
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'aether:notify' && appCtx) {
        try {
          await appCtx.api.notifications.create(String(msg.title || pkg.name).slice(0, 80), String(msg.body || '').slice(0, 240));
        } catch {}
      } else if (msg.type === 'aether:dirty' && appCtx) {
        appCtx.setDirty(Boolean(msg.dirty), String(msg.reason || ''));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  };
}

let isSafeRecoveryMode = false;

export async function getAvailableApps({ safeMode = isSafeRecoveryMode } = {}) {
  const installedIds = await getInstalledAppIds();
  const customPkgs = safeMode ? [] : await dbGetAll(STORES.CUSTOM_APPS);
  const customApps = customPkgs
    .filter((p) => installedIds.has(p.id))
    .map((p) => {
      const wCfg = p.windowConfig || {};
      return {
        id: p.id,
        name: p.name,
        version: p.version || '1.0.0',
        description: p.description || `${p.name} custom package`,
        category: p.category || 'Utilities',
        icon: APP_ICONS[p.iconKey] || APP_ICONS.creatorhub,
        defaultWidth: wCfg.defaultWidth || 640,
        defaultHeight: wCfg.defaultHeight || 480,
        multiWindow: Boolean(wCfg.multiWindow),
        dockPinned: false,
        isCustom: true,
        trustTier: TRUST_TIERS.INSTALLED,
        permissions: Array.isArray(p.permissions) ? p.permissions : ['storage.app'],
        requiredServices: p.requiredServices || ['storage', 'events', 'wm'],
        optionalServices: p.optionalServices || [],
        supportedFileTypes: p.supportedFileTypes || [],
        minPlatformVersion: p.minPlatformVersion || '27.0',
        developer: p.developer || 'Community Creator',
        mount: createCustomRunner(p),
      };
    });

  const optionalFiltered = safeMode ? [] : OPTIONAL_APPS.filter((a) => installedIds.has(a.id));
  return [...CORE_APPS, ...optionalFiltered, ...customApps];
}

export async function registerAllApps({ safeMode = false } = {}) {
  isSafeRecoveryMode = Boolean(safeMode);
  const available = await getAvailableApps({ safeMode });
  const results = [];
  for (const raw of available) {
    const tier = raw.isCustom ? TRUST_TIERS.INSTALLED : CORE_SYSTEM_IDS.has(raw.id) ? TRUST_TIERS.CORE : TRUST_TIERS.BUILTIN;
    const manifest = enrichManifest(raw, tier);
    // Keep original top-level fields on returned catalog objects too
    Object.assign(raw, {
      version: manifest.version,
      trustTier: manifest.trustTier,
      requiredServices: manifest.requiredServices,
      optionalServices: manifest.optionalServices,
      supportedFileTypes: manifest.supportedFileTypes,
      supportedActions: manifest.supportedActions,
      offlineCapable: manifest.offlineCapable,
      permissions: manifest.permissions,
    });
    try {
      runtime.registerApp(manifest, { replace: true });
      results.push({ id: manifest.id, ok: true });
    } catch (err) {
      results.push({ id: raw.id, ok: false, error: err?.message || String(err) });
    }
  }
  return results;
}

export async function getAppById(id) {
  const all = await getAvailableApps({ safeMode: isSafeRecoveryMode });
  return all.find((a) => a.id === id) || null;
}

export function getAppMenuItems(appId, focusedWindowId = null) {
  const emitAction = (action) => bus.emit('app:menu-action', { appId, windowId: focusedWindowId, action });
  const common = {
    finder: [
      { label: 'New Folder', fn: () => emitAction('new-folder') },
      { label: 'Quick Look Selected', shortcut: 'Space', fn: () => emitAction('quicklook') },
      { label: 'Refresh Folder', fn: () => emitAction('refresh') },
      { divider: true },
      { label: 'Go to Documents', fn: () => bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.DOCUMENTS } }) },
      { label: 'Go to Projects', fn: () => bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.PROJECTS } }) },
      { label: 'Go to Pictures', fn: () => bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.PICTURES } }) },
      { label: 'Go to Downloads', fn: () => bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.DOWNLOADS } }) },
      { label: 'Go to Home', fn: () => bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.HOME } }) },
    ],
    browser: [
      { label: 'New Tab', shortcut: 'Ctrl+T', fn: () => emitAction('new-tab') },
      { label: 'New Private Tab', fn: () => emitAction('new-private-tab') },
      { label: 'Reload Current Tab', fn: () => emitAction('reload') },
      { divider: true },
      { label: 'Open Start Page', fn: () => bus.emit('app:launch', { appId: 'browser', context: { url: 'aether://home' } }) },
      { label: 'Browser Settings', fn: () => bus.emit('app:launch', { appId: 'browser', context: { url: 'aether://settings' } }) },
    ],
    mail: [{ label: 'Compose Message', fn: () => bus.emit('app:launch', { appId: 'mail', context: { composeTo: '' } }) }],
    whatsapp: [
      { label: 'Universal Inbox', fn: () => bus.emit('app:launch', { appId: 'mail', context: { folder: 'unified' } }) },
      { label: 'Claim or Copy @zenithos ID', fn: () => bus.emit('app:launch', { appId: 'whatsapp' }) },
    ],
    notes: [
      { label: 'New Note', fn: () => emitAction('new') },
      { label: 'Save Note', fn: () => emitAction('save') },
      { label: 'Export Markdown', fn: () => emitAction('export') },
    ],
    writer: [
      { label: 'New Document', fn: () => emitAction('new') },
      { label: 'Save to Documents', fn: () => emitAction('save') },
      { label: 'Toggle Preview', fn: () => emitAction('preview') },
    ],
    creatorhub: [{ label: 'Open App Store', fn: () => bus.emit('app:launch', { appId: 'appstore' }) }],
    appstore: [{ label: 'Open Creator Hub', fn: () => bus.emit('app:launch', { appId: 'creatorhub' }) }],
    settings: [
      { label: 'Appearance & Theme', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'appearance' } }) },
      { label: 'Wallpaper Studio', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'wallpaper' } }) },
      { label: 'Accessibility Center', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'accessibility' } }) },
      { label: 'Privacy & Permissions', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'privacy' } }) },
      { label: 'Pick Wallpaper from Photos...', fn: () => bus.emit('app:launch', { appId: 'photos', context: { tab: 'wallpaper' } }) },
      { label: 'Recovery & Backup', fn: () => bus.emit('app:launch', { appId: 'backup' }) },
    ],
    photos: [
      { label: 'Wallpaper Settings...', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'wallpaper' } }) },
      { label: 'Open Paint Studio', fn: () => bus.emit('app:launch', { appId: 'sketchpad' }) },
    ],
    code: [
      { label: 'New File', fn: () => emitAction('new') },
      { label: 'Save Active Tab', fn: () => emitAction('save') },
      { label: 'Find & Replace', fn: () => emitAction('find') },
      { label: 'Toggle Live Preview', fn: () => emitAction('preview') },
      { divider: true },
      { label: 'Open Terminal', fn: () => bus.emit('app:launch', { appId: 'terminal' }) },
    ],
    shortcuts: [
      { label: 'New Automation', fn: () => emitAction('new') },
      { label: 'Import Workflow JSON', fn: () => emitAction('import') },
      { label: 'Activity & Power Center', fn: () => bus.emit('app:launch', { appId: 'monitor' }) },
    ],
    monitor: [
      { label: 'Toggle Low-Power Mode', fn: () => emitAction('toggle-low-power') },
      { label: 'Export Diagnostics Report', fn: () => emitAction('export-diag') },
      { label: 'Open Storage Settings', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'storage' } }) },
    ],
    archive: [{ label: 'Browse Files', fn: () => bus.emit('app:launch', { appId: 'finder' }) }],
    sync: [
      { label: 'Account & Sign-In Settings', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'users' } }) },
      { label: 'Passwords Vault', fn: () => bus.emit('app:launch', { appId: 'passwords' }) },
    ],
    share: [
      { label: 'Browse Files', fn: () => bus.emit('app:launch', { appId: 'finder' }) },
      { label: 'Cloud Sync', fn: () => bus.emit('app:launch', { appId: 'sync' }) },
    ],
    help: [{ label: 'Open Recovery & Backup', fn: () => bus.emit('app:launch', { appId: 'backup' }) }],
  };
  return common[appId] || [];
}
