// Zenith OS Settings Catalog — pure metadata & search index shared by Settings and Spotlight

export const SETTINGS_GROUPS = [
  { id: 'personalization', label: 'Appearance & Desktop' },
  { id: 'system', label: 'System & Behavior' },
  { id: 'connectivity', label: 'Connectivity & Continuity' },
  { id: 'security', label: 'Privacy & Accounts' },
  { id: 'productivity', label: 'Apps & Accessibility' },
  { id: 'maintenance', label: 'Storage & Recovery' },
];

const S = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

export const SETTINGS_CATEGORIES = [
  { id: 'appearance', group: 'personalization', title: 'Appearance', subtitle: 'Theme mode, accent color, glass translucency & density', icon: '🎨', iconBg: 'linear-gradient(145deg,#38bdf8,#6366f1)', iconSvg: S('<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor" stroke="none"/>') },
  { id: 'wallpaper', group: 'personalization', title: 'Wallpaper', subtitle: 'Desktop & lock backgrounds, scaling mode & slideshow', icon: '🖼️', iconBg: 'linear-gradient(145deg,#06b6d4,#0284c7)', iconSvg: S('<rect x="3" y="4" width="18" height="16" rx="3"/><path d="m4 16 5-5 4 4 3-3 4 4"/><circle cx="15.5" cy="8.5" r="1.3" fill="currentColor" stroke="none"/>') },
  { id: 'dock', group: 'personalization', title: 'Desktop & Dock', subtitle: 'Dock size, position, magnification, environments & desktop icons', icon: '🚀', iconBg: 'linear-gradient(145deg,#3b82f6,#1d4ed8)', iconSvg: S('<rect x="3" y="4" width="18" height="16" rx="3"/><rect x="6" y="15.5" width="12" height="2.2" rx="1" fill="currentColor" stroke="none"/>') },
  { id: 'displays', group: 'personalization', title: 'Displays & UI Scale', subtitle: 'Interface text scale, window layout & low-power motion', icon: '🖥️', iconBg: 'linear-gradient(145deg,#0ea5e9,#2563eb)', iconSvg: S('<rect x="2.5" y="4" width="19" height="13" rx="2"/><line x1="8" y1="20" x2="16" y2="20"/><line x1="12" y1="17" x2="12" y2="20"/>') },
  { id: 'notifications', group: 'system', title: 'Notifications', subtitle: 'Do Not Disturb, alert grouping & history controls', icon: '🔔', iconBg: 'linear-gradient(145deg,#ff453a,#d92d20)', iconSvg: S('<path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>') },
  { id: 'sound', group: 'system', title: 'Sound', subtitle: 'System sound effects & alert volume', icon: '🔊', iconBg: 'linear-gradient(145deg,#ff375f,#e11d48)', iconSvg: S('<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" stroke="none"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M18.5 6a8.5 8.5 0 0 1 0 12"/>') },
  { id: 'focus', group: 'system', title: 'Focus', subtitle: 'Distraction-free work mode & focus timer rules', icon: '🎯', iconBg: 'linear-gradient(145deg,#6366f1,#4f46e5)', iconSvg: S('<path d="M20 12.5A8 8 0 1 1 11.5 4a6.5 6.5 0 0 0 8.5 8.5z" fill="currentColor" stroke="none"/>') },
  { id: 'general', group: 'system', title: 'General & Sessions', subtitle: 'Session restoration, offline readiness & startup defaults', icon: '⚙️', iconBg: 'linear-gradient(145deg,#8e8e93,#636366)', iconSvg: S('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>') },
  { id: 'menubar', group: 'system', title: 'Menu Bar & Control Center', subtitle: '24-hour clock, seconds display & status indicators', icon: '🧭', iconBg: 'linear-gradient(145deg,#3b82f6,#0284c7)', iconSvg: S('<rect x="3" y="4" width="18" height="4.5" rx="1.5" fill="currentColor" stroke="none"/><rect x="3" y="11" width="8" height="8.5" rx="2"/><rect x="13" y="11" width="8" height="8.5" rx="2"/>') },
  { id: 'network', group: 'connectivity', title: 'Network & Offline', subtitle: 'Live connection status, offline shell & cloud sync link', icon: '🌐', iconBg: 'linear-gradient(145deg,#0a84ff,#0066cc)', iconSvg: S('<path d="M5 12.55a11 11 0 0 1 14.08 0"/><path d="M8.5 16a6 6 0 0 1 7 0"/><circle cx="12" cy="19" r="1.2" fill="currentColor" stroke="none"/><path d="M1.5 9a15 15 0 0 1 21 0"/>') },
  { id: 'bluetooth', group: 'connectivity', title: 'Bluetooth & Devices', subtitle: 'Browser hardware device support & Beam Share', icon: '📡', iconBg: 'linear-gradient(145deg,#007aff,#2563eb)', iconSvg: S('<polyline points="6.5 6.5 17.5 17.5 12 22 12 2 17.5 6.5 6.5 17.5"/>') },
  { id: 'spotlight', group: 'connectivity', title: 'Command Center', subtitle: 'Control which categories appear in Spotlight search', icon: '🔎', iconBg: 'linear-gradient(145deg,#64748b,#475569)', iconSvg: S('<circle cx="11" cy="11" r="6.5"/><line x1="16" y1="16" x2="20.5" y2="20.5"/>') },
  { id: 'clipboard', group: 'connectivity', title: 'Continuity & Sessions', subtitle: 'Startup sessions, saved workspace layouts, activity, clipboard & portable export', icon: '📋', iconBg: 'linear-gradient(145deg,#5e5ce6,#4338ca)', iconSvg: S('<rect x="8" y="4" width="8" height="3.5" rx="1"/><path d="M16 5.5h2a2 2 0 0 1 2 2V19a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7.5a2 2 0 0 1 2-2h2"/>') },
  { id: 'privacy', group: 'security', title: 'Privacy & Permissions', subtitle: 'App capability permissions, lock passcode, security events & browser APIs', icon: '🛡️', iconBg: 'linear-gradient(145deg,#0a84ff,#1d4ed8)', iconSvg: S('<path d="M12 2 4 5.5v6c0 5.2 3.4 9.7 8 10.5 4.6-.8 8-5.3 8-10.5v-6L12 2z"/>') },
  { id: 'users', group: 'security', title: 'Users & Accounts', subtitle: 'Google account sync & local Zenith user profiles', icon: '👤', iconBg: 'linear-gradient(145deg,#38bdf8,#0284c7)', iconSvg: S('<circle cx="12" cy="8" r="3.5"/><path d="M5 19.5c0-3.3 3.1-5.5 7-5.5s7 2.2 7 5.5"/>') },
  { id: 'apps', group: 'productivity', title: 'Apps & File Associations', subtitle: 'Capabilities, compatibility center & default file handlers', icon: '🧩', iconBg: 'linear-gradient(145deg,#ff9f0a,#ea580c)', iconSvg: S('<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="13" y="3.5" width="7.5" height="7.5" rx="2"/><rect x="3.5" y="13" width="7.5" height="7.5" rx="2"/><rect x="13" y="13" width="7.5" height="7.5" rx="2"/>') },
  { id: 'shortcuts', group: 'productivity', title: 'Keyboard Shortcuts', subtitle: 'Customize OS hotkeys with conflict detection', icon: '⌨️', iconBg: 'linear-gradient(145deg,#64748b,#334155)', iconSvg: S('<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><line x1="6" y1="10" x2="8" y2="10"/><line x1="11" y1="10" x2="13" y2="10"/><line x1="16" y1="10" x2="18" y2="10"/><line x1="7" y1="14" x2="17" y2="14"/>') },
  { id: 'accessibility', group: 'productivity', title: 'Accessibility Center', subtitle: 'High contrast, reduced motion, touch targets & focus rings', icon: '♿', iconBg: 'linear-gradient(145deg,#007aff,#0369a1)', iconSvg: S('<circle cx="12" cy="5.5" r="1.8" fill="currentColor" stroke="none"/><path d="M5 9.5h14"/><path d="M12 9.5v5.5l-3.5 5"/><path d="m12 15 3.5 5"/>') },
  { id: 'storage', group: 'maintenance', title: 'Storage Manager', subtitle: 'IndexedDB quota, filesystem usage & cache cleanup', icon: '💾', iconBg: 'linear-gradient(145deg,#8e8e93,#52525b)', iconSvg: S('<rect x="3" y="6" width="18" height="12" rx="2.5"/><circle cx="7.5" cy="14" r="1" fill="currentColor" stroke="none"/><line x1="11" y1="14" x2="17" y2="14"/>') },
  { id: 'backup', group: 'maintenance', title: 'Recovery & Backup', subtitle: 'Zenith Time Machine, Universal Packages & layout reset', icon: '🩹', iconBg: 'linear-gradient(145deg,#34c759,#16a34a)', iconSvg: S('<circle cx="12" cy="12" r="8"/><polyline points="12 8 12 12 15 14"/>') },
  { id: 'quality', group: 'maintenance', title: 'Quality Center', subtitle: 'Live storage, theme, registry, session & diagnostics health checks', icon: '🩺', iconBg: 'linear-gradient(145deg,#30d158,#059669)', iconSvg: S('<polyline points="3 12 7 12 10 5 14 19 17 12 21 12"/>') },
  { id: 'about', group: 'maintenance', title: 'System Information', subtitle: 'Zenith OS version, web publishing, runtime telemetry & diagnostics', icon: 'ℹ️', iconBg: 'linear-gradient(145deg,#64748b,#475569)', iconSvg: S('<circle cx="12" cy="12" r="8.5"/><line x1="12" y1="11" x2="12" y2="16"/><circle cx="12" cy="7.8" r="0.9" fill="currentColor" stroke="none"/>') },
];

export const SETTINGS_ITEMS = [
  // Appearance
  { id: 'theme-mode', tab: 'appearance', settingId: 'setting-theme-mode', title: 'Theme Mode (Light / Dark / Auto)', keywords: 'theme dark light auto system appearance', summary: 'Switch between Dark, Light, or follow host OS scheme automatically' },
  { id: 'accent-color', tab: 'appearance', settingId: 'setting-accent-color', title: 'Accent Color', keywords: 'accent color highlight tint blue purple emerald', summary: 'Choose system highlight color for active controls and selections' },
  { id: 'glass-translucency', tab: 'appearance', settingId: 'setting-translucency', title: 'Translucent Glass & Blur', keywords: 'liquid glass blur translucency opaque performance', summary: 'Toggle backdrop blur or switch to crisp opaque surfaces' },
  { id: 'ui-density', tab: 'appearance', settingId: 'setting-density', title: 'Window & Control Density', keywords: 'compact comfortable density spacing layout', summary: 'Adjust padding and spacing density across Zenith OS apps' },
  { id: 'theme-studio', tab: 'appearance', settingId: 'setting-theme-studio', title: 'Custom Themes & Theme Studio', keywords: 'custom theme save preset rename delete reset default appearance', summary: 'Save, rename, apply, or delete custom appearance presets' },

  // Wallpaper
  { id: 'wallpaper-presets', tab: 'wallpaper', settingId: 'setting-wallpaper-presets', title: 'Desktop Wallpaper Presets', keywords: 'wallpaper background aurora dusk nebula', summary: 'Select built-in Zenith gradients or upload custom artwork' },
  { id: 'wallpaper-fit', tab: 'wallpaper', settingId: 'setting-wallpaper-fit', title: 'Wallpaper Scaling (Fill / Fit / Center)', keywords: 'wallpaper scaling fit cover contain center crop', summary: 'Choose how desktop wallpaper images scale to your display' },
  { id: 'wallpaper-slideshow', tab: 'wallpaper', settingId: 'setting-wallpaper-slideshow', title: 'Automatic Wallpaper Slideshow', keywords: 'wallpaper slideshow rotate timer interval', summary: 'Cycle through preset wallpapers automatically while active' },
  { id: 'ambient-wallpaper', tab: 'wallpaper', settingId: 'setting-ambient-wallpaper', title: 'Ambient Canvas Wallpaper Motion', keywords: 'ambient live canvas animated wallpaper glow', summary: 'Render subtle organic color waves above wallpaper (pauses in Low-Power Mode)' },
  { id: 'lock-wallpaper', tab: 'wallpaper', settingId: 'setting-lock-wallpaper', title: 'Lock Screen Wallpaper', keywords: 'lock screen background image custom', summary: 'Customize an independent background for the Zenith Lock Screen' },

  // Desktop & Dock
  { id: 'dock-size', tab: 'dock', settingId: 'setting-dock-size', title: 'Dock Size & Magnification', keywords: 'dock size icon magnification hover scale', summary: 'Resize Dock icons and control hover magnification' },
  { id: 'dock-position', tab: 'dock', settingId: 'setting-dock-position', title: 'Dock Position & Auto-Hide', keywords: 'dock position bottom left right autohide', summary: 'Place Dock on Bottom, Left, or Right and enable auto-hide' },
  { id: 'desktop-icons', tab: 'dock', settingId: 'setting-desktop-icons', title: 'Show Desktop Icons', keywords: 'desktop icons hide show shortcuts clutter', summary: 'Show or hide interactive icons on the desktop workspace' },
  { id: 'desktop-environments', tab: 'dock', settingId: 'setting-desktop-environments', title: 'Desktop Environments & Workspace Modes', keywords: 'environment focus developer creative minimal mode switcher', summary: 'Switch instant curated appearance, Dock, and wallpaper modes or save your own' },
  { id: 'restore-desktop-layout', tab: 'dock', settingId: 'setting-restore-layout', title: 'Restore Default Desktop Layout', keywords: 'restore default dock pins desktop layout reset', summary: 'Reset Dock pins and desktop layout without deleting user files' },

  // Displays
  { id: 'font-scale', tab: 'displays', settingId: 'setting-font-scale', title: 'Interface Text Scale', keywords: 'font scale text size zoom dpi display', summary: 'Scale text smoothly between 90% and 125% across apps' },
  { id: 'reduced-animations', tab: 'displays', settingId: 'setting-reduced-motion', title: 'Animations & Low-Power Motion', keywords: 'animation speed transitions low power motion', summary: 'Reduce desktop animations for battery savings or focus' },

  // Notifications
  { id: 'dnd-toggle', tab: 'notifications', settingId: 'setting-dnd', title: 'Do Not Disturb', keywords: 'notifications dnd mute banners alerts', summary: 'Silence incoming notification toast banners while keeping Notification Center' },
  { id: 'clear-notifications', tab: 'notifications', settingId: 'setting-notif-history', title: 'Notification History', keywords: 'notifications clear alerts history grouped', summary: 'Inspect or clear unread desktop notifications' },

  // Sound
  { id: 'sound-effects', tab: 'sound', settingId: 'setting-sound-enabled', title: 'System Sound Effects & Volume', keywords: 'sound audio chime mute volume feedback', summary: 'Toggle subtle UI feedback chimes and set master effect volume' },

  // Focus
  { id: 'focus-mode', tab: 'focus', settingId: 'setting-focus-dnd', title: 'Work & Focus Preferences', keywords: 'focus pomodoro work dnd distractions', summary: 'Coordinate Do Not Disturb with the Zenith Focus timer' },

  // General & Sessions
  { id: 'language-region', tab: 'general', settingId: 'setting-language-region', title: 'Language & Region (India / US / Global)', keywords: 'language region locale india english hindi date clock format', summary: 'Choose system display language and regional date and clock conventions' },
  { id: 'session-restore', tab: 'general', settingId: 'setting-session-restore', title: 'Restore Open Windows on Startup', keywords: 'session restore startup reopen windows crash recovery', summary: 'Reopen validated application windows automatically when Zenith starts' },
  { id: 'low-power-mode', tab: 'general', settingId: 'setting-low-power', title: 'Low-Power Mode', keywords: 'low power battery energy animations sync pause', summary: 'Reduce animations and pause non-essential background intervals' },
  { id: 'setup-assistant', tab: 'general', settingId: 'setting-setup-assistant', title: 'Run Setup Assistant Again', keywords: 'setup assistant welcome wizard onboarding replay first launch', summary: 'Revisit the Zenith OS welcome & personalization wizard without deleting data' },

  // Menu Bar & Control Center
  { id: 'clock-24h', tab: 'menubar', settingId: 'setting-clock-24h', title: '24-Hour Clock & Seconds', keywords: 'clock 24h am pm time seconds menubar', summary: 'Format the top Menu Bar clock in 24-hour format or show seconds' },
  { id: 'control-center-modules', tab: 'menubar', settingId: 'setting-control-center-modules', title: 'Customize Control Center Modules', keywords: 'control center modules tiles brightness volume focus customize', summary: 'Choose which quick tiles and sliders appear in Control Center' },

  // Network & Offline
  { id: 'network-status', tab: 'network', settingId: 'setting-network-status', title: 'Offline Mode & Network Connectivity', keywords: 'network wifi offline online service worker cloud', summary: 'View live connectivity state and local-vs-online capability status' },

  // Bluetooth
  { id: 'bluetooth-devices', tab: 'bluetooth', settingId: 'setting-bluetooth-status', title: 'Bluetooth & Nearby Share', keywords: 'bluetooth peripheral hardware share p2p', summary: 'Check Web Bluetooth hardware support or launch Beam Share' },

  // Spotlight
  { id: 'spotlight-categories', tab: 'spotlight', settingId: 'setting-spotlight-cats', title: 'Command Center Search Categories', keywords: 'spotlight search index apps files notes bookmarks settings', summary: 'Include or exclude categories from Spotlight global search' },

  // Continuity & Sessions + Clipboard
  { id: 'continuity-startup', tab: 'clipboard', settingId: 'setting-continuity-startup', title: 'Startup Session Continuity (Ask / Auto / Fresh)', keywords: 'startup session resume continue prompt ask auto fresh recovery', summary: 'Choose whether Zenith asks to resume open windows on startup' },
  { id: 'workspace-layouts', tab: 'clipboard', settingId: 'setting-workspace-layouts', title: 'Saved Workspace Window Layouts', keywords: 'saved layouts workspace window arrangement restore duplicate rename', summary: 'Save, rename, duplicate, and restore multi-window workspace layouts' },
  { id: 'portable-prefs', tab: 'clipboard', settingId: 'setting-portable-prefs', title: 'Portable Preferences Export & Import', keywords: 'portable export import preferences json settings migration preview', summary: 'Export or preview-import appearance and layout preferences without secrets' },
  { id: 'recent-activity', tab: 'clipboard', settingId: 'setting-recent-activity', title: 'Recent Activity Timeline', keywords: 'recent activity timeline history opened apps files clear', summary: 'Inspect or clear recent Zenith activity entries' },
  { id: 'continuity-clipboard', tab: 'clipboard', settingId: 'setting-clipboard-continuity', title: 'Clipboard History & Cloud Continuity', keywords: 'clipboard copy paste continuity sync handoff', summary: 'Manage OS clipboard history and open Cloud Sync' },

  // Privacy & App Permissions
  { id: 'lock-passcode', tab: 'privacy', settingId: 'setting-lock-passcode', title: 'Screen Lock Passcode & Privacy Controls', keywords: 'passcode lock screen pin security location diagnostics suggestions', summary: 'Set lock screen PIN and control Location, Suggestions, and Diagnostics preferences' },
  { id: 'app-permissions', tab: 'privacy', settingId: 'setting-app-permissions', title: 'Application Capability Permissions', keywords: 'permissions grant revoke reset clipboard filesystem notifications', summary: 'Grant, revoke, or reset storage, clipboard, and notification capabilities per app' },
  { id: 'browser-permissions', tab: 'privacy', settingId: 'setting-browser-permissions', title: 'Browser Hardware Permissions', keywords: 'camera microphone geolocation notifications browser permissions', summary: 'Inspect live browser permission statuses via Permissions API' },

  // Users & Accounts
  { id: 'google-account', tab: 'users', settingId: 'setting-google-account', title: 'Google Account & Cloud Sync', keywords: 'google sign in account cloud sync backup auth', summary: 'Connect Google Sign-In for Cloud Sync & Community App Store' },
  { id: 'local-profiles', tab: 'users', settingId: 'setting-local-profiles', title: 'Local User Profiles', keywords: 'user profile switch guest multiuser workspace', summary: 'Create, switch, or remove isolated local desktop profiles' },

  // Apps & File Associations
  { id: 'file-associations', tab: 'apps', settingId: 'setting-file-associations', title: 'Default File Type Associations', keywords: 'default app open with file extension txt md html js png zip', summary: 'Choose the default Zenith app used to open each file extension' },
  { id: 'app-capabilities', tab: 'apps', settingId: 'setting-app-capabilities', title: 'Installed Application Capabilities', keywords: 'apps manifest offline multiwindow permissions compatibility', summary: 'Inspect installed apps, offline readiness, and declared capabilities' },

  // Keyboard Shortcuts
  { id: 'keyboard-shortcuts', tab: 'shortcuts', settingId: 'setting-shortcuts-list', title: 'System Keyboard Shortcuts', keywords: 'shortcuts hotkeys keybindings spotlight mission control lock', summary: 'Customize desktop hotkeys with live duplicate-binding warnings' },

  // Accessibility Center
  { id: 'high-contrast', tab: 'accessibility', settingId: 'setting-high-contrast', title: 'High Contrast Mode', keywords: 'accessibility high contrast borders readability vision', summary: 'Strengthen borders, contrast ratios, and text legibility system-wide' },
  { id: 'reduce-transparency', tab: 'accessibility', settingId: 'setting-reduce-transparency', title: 'Reduce Transparency (Opaque Surfaces)', keywords: 'accessibility reduce transparency opaque solid glass blur', summary: 'Replace translucent panels with high-legibility solid surfaces' },
  { id: 'large-touch-targets', tab: 'accessibility', settingId: 'setting-large-touch-targets', title: 'Larger Interactive Touch Targets', keywords: 'accessibility touch target size 48dp buttons mobile tap', summary: 'Expand buttons, window controls, and list actions for easier tapping' },
  { id: 'focus-rings', tab: 'accessibility', settingId: 'setting-focus-rings', title: 'Enhanced Keyboard Focus Indicators', keywords: 'accessibility keyboard focus ring outline tab navigation', summary: 'Display clear high-visibility outlines when navigating via keyboard' },

  // Storage
  { id: 'storage-breakdown', tab: 'storage', settingId: 'setting-storage-breakdown', title: 'Storage Usage & Cache Management', keywords: 'storage indexeddb quota disk space cache trash cleanup', summary: 'Inspect IndexedDB quota, clean temporary caches, and check VFS files' },

  // Recovery & Backup
  { id: 'time-machine', tab: 'backup', settingId: 'setting-time-machine', title: 'Zenith Time Machine Restore Points', keywords: 'time machine restore point snapshot backup rollback', summary: 'Create, preview, restore, or delete local Time Machine snapshots' },
  { id: 'backup-export-import', tab: 'backup', settingId: 'setting-backup-export', title: 'Export & Import Full OS Backup', keywords: 'backup export import json snapshot restore migration selective', summary: 'Create verified JSON backups or selectively restore saved Zenith categories' },
  { id: 'factory-reset', tab: 'backup', settingId: 'setting-factory-reset', title: 'Restore Desktop Layout / Reset Profile', keywords: 'reset factory wipe restore desktop layout safe mode', summary: 'Reset layout preferences cleanly or wipe a local sandbox profile' },

  // Quality Center
  { id: 'quality-center', tab: 'quality', settingId: 'setting-quality-center', title: 'Quality Center & Health Diagnostics', keywords: 'quality center health diagnostics storage check export report self test', summary: 'Run real browser readiness checks and export redacted diagnostic reports' },

  // About / System Info & Updates
  { id: 'system-info', tab: 'about', settingId: 'setting-system-info', title: 'About Zenith OS & Diagnostics', keywords: 'about version hardware os browser diagnostics power center', summary: 'View OS version, device capabilities, and open Power & Performance Center' },
  { id: 'web-publishing-ads', tab: 'about', settingId: 'setting-web-publishing-ads', title: 'Web Publishing & Google AdSense', keywords: 'adsense publish web pages cloudflare monetization banner publisher id', summary: 'Configure optional Google AdSense publisher & slot IDs for web deployments' },
  { id: 'system-updates', tab: 'about', settingId: 'setting-system-updates', title: 'System Update Center & Release Notes', keywords: 'update release notes version history service worker check updates', summary: 'Check offline shell updates and inspect Zenith OS changelog history' },
];

export function getCategoryById(id) {
  return SETTINGS_CATEGORIES.find((c) => c.id === id) || SETTINGS_CATEGORIES[0];
}

export function searchSettingsIndex(query = '', limit = 16) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  const terms = q.split(/\s+/).filter(Boolean);
  const scored = [];

  for (const item of SETTINGS_ITEMS) {
    const cat = getCategoryById(item.tab);
    const titleLow = item.title.toLowerCase();
    const catLow = cat.title.toLowerCase();
    const hay = `${titleLow} ${item.keywords.toLowerCase()} ${item.summary.toLowerCase()} ${catLow}`;
    if (!terms.every((t) => hay.includes(t))) continue;

    let score = 0;
    if (titleLow === q) score += 120;
    else if (titleLow.startsWith(q)) score += 90;
    else if (titleLow.includes(q)) score += 65;
    if (catLow.includes(q)) score += 40;
    if (item.keywords.toLowerCase().includes(q)) score += 30;
    score += 10;

    scored.push({
      ...item,
      categoryTitle: cat.title,
      categoryIcon: cat.icon,
      categoryIconBg: cat.iconBg,
      categoryIconSvg: cat.iconSvg,
      score,
    });
  }

  // Also include direct category matches not duplicated by items
  for (const cat of SETTINGS_CATEGORIES) {
    const hay = `${cat.title} ${cat.subtitle}`.toLowerCase();
    if (!terms.every((t) => hay.includes(t))) continue;
    scored.push({
      id: `cat-${cat.id}`,
      tab: cat.id,
      settingId: null,
      title: cat.title,
      keywords: cat.subtitle,
      summary: cat.subtitle,
      categoryTitle: 'Settings Category',
      categoryIcon: cat.icon,
      categoryIconBg: cat.iconBg,
      categoryIconSvg: cat.iconSvg,
      score: cat.title.toLowerCase().startsWith(q) ? 95 : 50,
    });
  }

  scored.sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
  const seen = new Set();
  const out = [];
  for (const s of scored) {
    const dedupe = `${s.tab}:${s.settingId || 'cat'}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}
