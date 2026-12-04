import { bus } from './events.js';
import { sysState } from './state.js';
import { dbGetAll, dbPut, prefsStorage, STORES } from './storage.js';
import { vfs, ROOT_IDS } from './fs.js';
import { copyTextEverywhere, getClipboardHistory } from './clipboard.js';
import { logActivity } from './timeline.js';

export const APP_CONNECTIONS = {
  settings: {
    name: 'System Settings',
    companions: [
      { appId: 'photos', label: 'Photos', desc: 'Pick custom desktop & workspace wallpapers', context: { tab: 'wallpaper' } },
      { appId: 'finder', label: 'Files', desc: 'Browse image files for backgrounds' },
      { appId: 'camera', label: 'Camera', desc: 'Capture a photo for wallpaper or profile' },
      { appId: 'contacts', label: 'Contacts', desc: 'Fill profile details from address card' },
      { appId: 'shortcuts', label: 'Automations', desc: 'Trigger wallpaper & focus workflows' },
      { appId: 'backup', label: 'Backup', desc: 'Export or restore system state' },
      { appId: 'sync', label: 'Cloud Sync', desc: 'Sync preferences, files, and vault across devices' },
    ],
  },
  photos: {
    name: 'Photos',
    companions: [
      { appId: 'settings', label: 'Wallpaper Settings', desc: 'Customize desktop & workspace wallpaper', context: { tab: 'wallpaper' } },
      { appId: 'sketchpad', label: 'Paint Studio', desc: 'Draw or paint over photos' },
      { appId: 'preview', label: 'Preview', desc: 'Quick-inspect or annotate image' },
      { appId: 'moviestudio', label: 'Movie Studio', desc: 'Combine photos into timeline slideshows' },
      { appId: 'share', label: 'Beam Share', desc: 'Send photos directly to another device' },
      { appId: 'whatsapp', label: 'WhatsApp', desc: 'Send photos in live WhatsApp chat' },
      { appId: 'mail', label: 'Mail', desc: 'Email photos as attachments' },
      { appId: 'notes', label: 'Notes', desc: 'Embed photos into notes' },
    ],
  },
  finder: {
    name: 'Files',
    companions: [
      { appId: 'preview', label: 'Preview', desc: 'Inspect images, HTML & documents' },
      { appId: 'share', label: 'Beam Share', desc: 'Send selected files/folders via WebRTC or Encrypted Relay' },
      { appId: 'photos', label: 'Photos', desc: 'Organize & color-grade image files' },
      { appId: 'code', label: 'Code', desc: 'Edit source files with live HTML preview' },
      { appId: 'writer', label: 'Writer', desc: 'Edit formatted documents' },
      { appId: 'settings', label: 'Set Wallpaper', desc: 'Use selected picture as background', context: { tab: 'wallpaper' } },
      { appId: 'archive', label: 'Archive Utility', desc: 'Inspect or pack .zip archives' },
      { appId: 'browser', label: 'Compass Browser', desc: 'Preview local web pages' },
    ],
  },
  preview: {
    name: 'Preview',
    companions: [
      { appId: 'settings', label: 'Wallpaper Settings', desc: 'Set inspected image as background', context: { tab: 'wallpaper' } },
      { appId: 'photos', label: 'Photos', desc: 'Adjust colors & albums in Photos' },
      { appId: 'sketchpad', label: 'Paint Studio', desc: 'Freehand draw on canvas' },
      { appId: 'code', label: 'Code', desc: 'Edit HTML/code documents' },
      { appId: 'browser', label: 'Compass Browser', desc: 'Run HTML document in browser' },
    ],
  },
  camera: {
    name: 'Camera',
    companions: [
      { appId: 'photos', label: 'Photos', desc: 'View & enhance captured photos' },
      { appId: 'settings', label: 'Wallpaper Settings', desc: 'Apply capture to desktop', context: { tab: 'wallpaper' } },
      { appId: 'sketchpad', label: 'Paint Studio', desc: 'Draw over your capture' },
      { appId: 'moviestudio', label: 'Movie Studio', desc: 'Add frames to a movie clip' },
      { appId: 'journal', label: 'Journal', desc: 'Attach a snapshot to today’s entry' },
    ],
  },
  sketchpad: {
    name: 'Paint Studio',
    companions: [
      { appId: 'photos', label: 'Photos', desc: 'Open gallery images to paint over' },
      { appId: 'settings', label: 'Wallpaper Settings', desc: 'Set artwork as desktop wallpaper', context: { tab: 'wallpaper' } },
      { appId: 'moviestudio', label: 'Movie Studio', desc: 'Use artwork in video storyboard' },
      { appId: 'notes', label: 'Notes', desc: 'Save artwork snapshot to notes' },
    ],
  },
  whiteboard: {
    name: 'Whiteboard',
    companions: [
      { appId: 'photos', label: 'Photos', desc: 'Export diagram to Photos library' },
      { appId: 'sketchpad', label: 'Paint Studio', desc: 'Refine export in pixel editor' },
      { appId: 'settings', label: 'Wallpaper', desc: 'Use board as workspace wallpaper', context: { tab: 'wallpaper' } },
      { appId: 'slides', label: 'Slides', desc: 'Turn ideas into a presentation' },
    ],
  },
  mail: {
    name: 'Mail',
    companions: [
      { appId: 'whatsapp', label: 'WhatsApp', desc: 'Continue conversation in real-time chat' },
      { appId: 'contacts', label: 'Contacts', desc: 'Pick recipients & save senders' },
      { appId: 'notes', label: 'Notes', desc: 'Insert notes or archive threads' },
      { appId: 'calendar', label: 'Calendar', desc: 'Turn emails into scheduled events' },
      { appId: 'reminders', label: 'Reminders', desc: 'Create follow-up tasks' },
      { appId: 'translate', label: 'Translate', desc: 'Translate message content' },
      { appId: 'finder', label: 'Files', desc: 'Attach files from Zenith Drive' },
    ],
  },
  whatsapp: {
    name: 'WhatsApp',
    companions: [
      { appId: 'mail', label: 'Mail', desc: 'Continue thread as full email' },
      { appId: 'contacts', label: 'Contacts', desc: 'Pick people or save chat contacts' },
      { appId: 'photos', label: 'Photos', desc: 'Attach photos from Photos library' },
      { appId: 'finder', label: 'Files', desc: 'Attach documents from Zenith Drive' },
      { appId: 'notes', label: 'Notes', desc: 'Insert or archive chat excerpts' },
      { appId: 'translate', label: 'Translate', desc: 'Translate chat messages' },
    ],
  },
  messages: {
    name: 'Messages',
    companions: [
      { appId: 'whatsapp', label: 'WhatsApp', desc: 'Chat online using @zenithos IDs' },
      { appId: 'contacts', label: 'Contacts', desc: 'Pick people to message' },
      { appId: 'mail', label: 'Mail', desc: 'Continue thread as full email' },
      { appId: 'notes', label: 'Notes', desc: 'Paste notes or save chat excerpts' },
      { appId: 'reminders', label: 'Reminders', desc: 'Create action items from chat' },
      { appId: 'photos', label: 'Photos', desc: 'Share images in chat' },
    ],
  },
  contacts: {
    name: 'Contacts',
    companions: [
      { appId: 'whatsapp', label: 'WhatsApp', desc: 'Start live WhatsApp chat' },
      { appId: 'mail', label: 'Mail', desc: 'Compose email to contact' },
      { appId: 'messages', label: 'Messages', desc: 'Start chat thread' },
      { appId: 'calendar', label: 'Calendar', desc: 'Schedule meeting with contact' },
      { appId: 'settings', label: 'Profile Settings', desc: 'Fill OS profile from card', context: { tab: 'security' } },
      { appId: 'notes', label: 'Notes', desc: 'Create contact note' },
    ],
  },
  calendar: {
    name: 'Calendar',
    companions: [
      { appId: 'reminders', label: 'Reminders', desc: 'Convert events to tasks & back' },
      { appId: 'contacts', label: 'Contacts', desc: 'Invite contacts via email' },
      { appId: 'notes', label: 'Notes', desc: 'Create meeting notes & day agendas' },
      { appId: 'mail', label: 'Mail', desc: 'Email event invitations' },
      { appId: 'worldclock', label: 'World Clock', desc: 'Check global meeting timezones' },
    ],
  },
  reminders: {
    name: 'Reminders',
    companions: [
      { appId: 'calendar', label: 'Calendar', desc: 'Block time on calendar' },
      { appId: 'notes', label: 'Notes', desc: 'Expand task into detailed note' },
      { appId: 'focus', label: 'Focus Timer', desc: 'Run Pomodoro sprint for tasks' },
      { appId: 'kanban', label: 'Kanban Board', desc: 'Track tasks across workflow columns' },
    ],
  },
  notes: {
    name: 'Notes',
    companions: [
      { appId: 'writer', label: 'Writer', desc: 'Promote note into rich document' },
      { appId: 'slides', label: 'Slides', desc: 'Turn note into presentation deck' },
      { appId: 'flashcards', label: 'Flashcards', desc: 'Import Q&A cards from note' },
      { appId: 'translate', label: 'Translate', desc: 'Translate note text' },
      { appId: 'mail', label: 'Mail', desc: 'Email note directly' },
      { appId: 'photos', label: 'Photos', desc: 'Attach photos into notes' },
    ],
  },
  journal: {
    name: 'Journal',
    companions: [
      { appId: 'photos', label: 'Photos', desc: 'Attach memories from Photos' },
      { appId: 'weather', label: 'Weather', desc: 'Log current forecast into entry' },
      { appId: 'notes', label: 'Notes', desc: 'Save entry copy to Notes' },
      { appId: 'calendar', label: 'Calendar', desc: 'Inspect day events' },
    ],
  },
  weather: {
    name: 'Weather',
    companions: [
      { appId: 'maps', label: 'Maps', desc: 'Open live city map' },
      { appId: 'worldclock', label: 'World Clock', desc: 'Compare city local time' },
      { appId: 'journal', label: 'Journal', desc: 'Record forecast in today’s journal' },
      { appId: 'notes', label: 'Notes', desc: 'Save travel forecast summary' },
    ],
  },
  maps: {
    name: 'Maps',
    companions: [
      { appId: 'weather', label: 'Weather', desc: 'Check weather at destination' },
      { appId: 'calendar', label: 'Calendar', desc: 'Schedule trip or arrival' },
      { appId: 'notes', label: 'Notes', desc: 'Save location & coordinates' },
      { appId: 'messages', label: 'Messages', desc: 'Share place link in chat' },
    ],
  },
  writer: {
    name: 'Writer',
    companions: [
      { appId: 'notes', label: 'Notes', desc: 'Pull drafts from Notes' },
      { appId: 'slides', label: 'Slides', desc: 'Convert sections into slides' },
      { appId: 'translate', label: 'Translate', desc: 'Translate document prose' },
      { appId: 'dictionary', label: 'Dictionary', desc: 'Look up definitions & synonyms' },
      { appId: 'mail', label: 'Mail', desc: 'Email document draft' },
    ],
  },
  sheets: {
    name: 'Sheets',
    companions: [
      { appId: 'calculator', label: 'Calculator', desc: 'Paste math results into cells' },
      { appId: 'converter', label: 'Unit Converter', desc: 'Paste converted measurements' },
      { appId: 'notes', label: 'Notes', desc: 'Export table summary' },
      { appId: 'finder', label: 'Files', desc: 'Import/export CSV spreadsheets' },
    ],
  },
  slides: {
    name: 'Slides',
    companions: [
      { appId: 'notes', label: 'Notes', desc: 'Import notes into slide deck' },
      { appId: 'writer', label: 'Writer', desc: 'Draft speaker script' },
      { appId: 'photos', label: 'Photos', desc: 'Browse visual media' },
    ],
  },
  textedit: {
    name: 'TextEdit',
    companions: [
      { appId: 'code', label: 'Code', desc: 'Open source/markup in code IDE' },
      { appId: 'writer', label: 'Writer', desc: 'Format text richly' },
      { appId: 'translate', label: 'Translate', desc: 'Translate document text' },
      { appId: 'notes', label: 'Notes', desc: 'Save snippet to Notes' },
    ],
  },
  code: {
    name: 'Code',
    companions: [
      { appId: 'browser', label: 'Compass Browser', desc: 'Run HTML files live in Browser' },
      { appId: 'preview', label: 'Preview', desc: 'Render quick HTML preview' },
      { appId: 'terminal', label: 'Terminal', desc: 'Inspect or execute VFS files' },
      { appId: 'textedit', label: 'TextEdit', desc: 'Open in plain editor' },
    ],
  },
  calculator: {
    name: 'Calculator',
    companions: [
      { appId: 'converter', label: 'Unit Converter', desc: 'Convert result across units' },
      { appId: 'sheets', label: 'Sheets', desc: 'Insert calculation into sheet' },
      { appId: 'notes', label: 'Notes', desc: 'Log computation history' },
      { appId: 'clipboard', label: 'Clipboard', desc: 'Copy value to Universal Clipboard' },
    ],
  },
  dictionary: {
    name: 'Dictionary',
    companions: [
      { appId: 'translate', label: 'Translate', desc: 'Translate looked-up word' },
      { appId: 'flashcards', label: 'Flashcards', desc: 'Create vocabulary study card' },
      { appId: 'notes', label: 'Notes', desc: 'Save definition to Notes' },
      { appId: 'books', label: 'Books', desc: 'Return to reading library' },
    ],
  },
  translate: {
    name: 'Translate',
    companions: [
      { appId: 'dictionary', label: 'Dictionary', desc: 'Inspect definitions & synonyms' },
      { appId: 'notes', label: 'Notes', desc: 'Save translated text' },
      { appId: 'flashcards', label: 'Flashcards', desc: 'Practice translated terms' },
      { appId: 'mail', label: 'Mail', desc: 'Send translated email' },
    ],
  },
  stickynotes: {
    name: 'Sticky Notes',
    companions: [
      { appId: 'notes', label: 'Notes', desc: 'Promote sticky note to full Note' },
      { appId: 'reminders', label: 'Reminders', desc: 'Convert sticky into reminder' },
      { appId: 'translate', label: 'Translate', desc: 'Translate sticky text' },
    ],
  },
  music: {
    name: 'Music',
    companions: [
      { appId: 'musicstudio', label: 'Music Studio', desc: 'Compose beats & bounce to library' },
      { appId: 'player', label: 'Media Player', desc: 'Play audio & video files' },
      { appId: 'focus', label: 'Focus Timer', desc: 'Pair focus session with music' },
      { appId: 'finder', label: 'Files', desc: 'Browse audio tracks on Zenith Drive' },
    ],
  },
  player: {
    name: 'Media Player',
    companions: [
      { appId: 'music', label: 'Music', desc: 'Open audio tracks in Music library' },
      { appId: 'moviestudio', label: 'Movie Studio', desc: 'Sequence media clips' },
      { appId: 'recorder', label: 'Voice Recorder', desc: 'Record fresh audio clips' },
      { appId: 'finder', label: 'Files', desc: 'Pick local audio/video files' },
    ],
  },
  podcasts: {
    name: 'Podcasts',
    companions: [
      { appId: 'notes', label: 'Notes', desc: 'Save episode notes & timestamps' },
      { appId: 'recorder', label: 'Voice Recorder', desc: 'Record spoken memos' },
      { appId: 'music', label: 'Music', desc: 'Switch to music tracks' },
    ],
  },
  books: {
    name: 'Books',
    companions: [
      { appId: 'dictionary', label: 'Dictionary', desc: 'Define selected book words' },
      { appId: 'translate', label: 'Translate', desc: 'Translate book passages' },
      { appId: 'notes', label: 'Notes', desc: 'Export reading highlights' },
      { appId: 'flashcards', label: 'Flashcards', desc: 'Study key concepts' },
    ],
  },
  recorder: {
    name: 'Voice Recorder',
    companions: [
      { appId: 'music', label: 'Music', desc: 'Play saved voice tracks in Music' },
      { appId: 'player', label: 'Media Player', desc: 'Inspect waveform playback' },
      { appId: 'notes', label: 'Notes', desc: 'Create accompanying note' },
    ],
  },
  moviestudio: {
    name: 'Movie Studio',
    companions: [
      { appId: 'photos', label: 'Photos', desc: 'Pull slides from Photos library' },
      { appId: 'camera', label: 'Camera', desc: 'Capture new snapshots' },
      { appId: 'musicstudio', label: 'Music Studio', desc: 'Score background tracks' },
      { appId: 'player', label: 'Media Player', desc: 'Inspect exported clips' },
    ],
  },
  musicstudio: {
    name: 'Music Studio',
    companions: [
      { appId: 'music', label: 'Music', desc: 'Play exported WAVs in Music' },
      { appId: 'player', label: 'Media Player', desc: 'Open exported audio clip' },
      { appId: 'moviestudio', label: 'Movie Studio', desc: 'Combine audio with visuals' },
    ],
  },
  focus: {
    name: 'Focus Timer',
    companions: [
      { appId: 'music', label: 'Music', desc: 'Play ambient music during sessions' },
      { appId: 'reminders', label: 'Reminders', desc: 'Work through queued tasks' },
      { appId: 'settings', label: 'Focus Settings', desc: 'Configure OS Focus profile', context: { tab: 'focus' } },
      { appId: 'kanban', label: 'Kanban Board', desc: 'Move finished cards to Done' },
    ],
  },
  worldclock: {
    name: 'World Clock',
    companions: [
      { appId: 'weather', label: 'Weather', desc: 'Inspect live city weather' },
      { appId: 'maps', label: 'Maps', desc: 'View city location on map' },
      { appId: 'calendar', label: 'Calendar', desc: 'Schedule across timezones' },
    ],
  },
  converter: {
    name: 'Unit Converter',
    companions: [
      { appId: 'calculator', label: 'Calculator', desc: 'Continue calculating with result' },
      { appId: 'sheets', label: 'Sheets', desc: 'Insert value into spreadsheet' },
      { appId: 'notes', label: 'Notes', desc: 'Log conversions' },
    ],
  },
  kanban: {
    name: 'Kanban Board',
    companions: [
      { appId: 'reminders', label: 'Reminders', desc: 'Push cards into OS Reminders' },
      { appId: 'notes', label: 'Notes', desc: 'Export board summary' },
      { appId: 'focus', label: 'Focus Timer', desc: 'Run deep work timer' },
    ],
  },
  flashcards: {
    name: 'Flashcards',
    companions: [
      { appId: 'notes', label: 'Notes', desc: 'Import Q&A decks from Notes' },
      { appId: 'dictionary', label: 'Dictionary', desc: 'Look up terms' },
      { appId: 'translate', label: 'Translate', desc: 'Build bilingual decks' },
    ],
  },
  browser: {
    name: 'Compass Browser',
    companions: [
      { appId: 'code', label: 'Code', desc: 'Edit local HTML source' },
      { appId: 'notes', label: 'Notes', desc: 'Clip links into Notes' },
      { appId: 'mail', label: 'Mail', desc: 'Email web link' },
      { appId: 'finder', label: 'Files', desc: 'Inspect saved downloads' },
    ],
  },
  terminal: {
    name: 'Terminal',
    companions: [
      { appId: 'finder', label: 'Files', desc: 'Browse Zenith Drive folders' },
      { appId: 'code', label: 'Code', desc: 'Edit files from shell' },
      { appId: 'settings', label: 'Settings', desc: 'Apply wallpapers & system prefs' },
      { appId: 'shortcuts', label: 'Automations', desc: 'Build multi-app workflows' },
    ],
  },
  shortcuts: {
    name: 'Automations',
    companions: [
      { appId: 'settings', label: 'Settings', desc: 'Configure wallpaper & focus prefs' },
      { appId: 'notes', label: 'Notes', desc: 'Auto-create structured notes' },
      { appId: 'terminal', label: 'Terminal', desc: 'Script cross-app commands' },
    ],
  },
  clipboard: {
    name: 'Universal Clipboard',
    companions: [
      { appId: 'notes', label: 'Notes', desc: 'Save copied snippets to Notes' },
      { appId: 'writer', label: 'Writer', desc: 'Draft documents from clipboard items' },
      { appId: 'translate', label: 'Translate', desc: 'Translate copied phrases' },
      { appId: 'mail', label: 'Mail', desc: 'Email copied text' },
    ],
  },
  timeline: {
    name: 'Activity Timeline',
    companions: [
      { appId: 'monitor', label: 'Activity Monitor', desc: 'Inspect active windows & resource usage' },
      { appId: 'finder', label: 'Files', desc: 'Inspect recently modified files' },
      { appId: 'backup', label: 'Recovery & Backup', desc: 'Back up current workspace state' },
    ],
  },
  backup: {
    name: 'Recovery & Backup',
    companions: [
      { appId: 'settings', label: 'System Settings', desc: 'Manage system preferences & profiles' },
      { appId: 'timeline', label: 'Activity Timeline', desc: 'Review recent OS & file activity' },
      { appId: 'finder', label: 'Files', desc: 'Browse Zenith Drive files' },
    ],
  },
  monitor: {
    name: 'Activity Monitor',
    companions: [
      { appId: 'devtools', label: 'Developer Mode', desc: 'Inspect console logs & IndexedDB' },
      { appId: 'timeline', label: 'Activity Timeline', desc: 'View chronological app history' },
      { appId: 'terminal', label: 'Terminal', desc: 'Run CLI diagnostics' },
    ],
  },
  appstore: {
    name: 'App Store',
    companions: [
      { appId: 'creatorhub', label: 'Creator Hub', desc: 'Build & install custom mini-apps' },
      { appId: 'extensions', label: 'Extensions', desc: 'Manage desktop widgets & extensions' },
      { appId: 'settings', label: 'System Settings', desc: 'Configure Dock & system features' },
    ],
  },
  creatorhub: {
    name: 'Creator Hub',
    companions: [
      { appId: 'appstore', label: 'App Store', desc: 'Browse & launch installed mini-apps' },
      { appId: 'code', label: 'Code', desc: 'Edit HTML/JS projects' },
      { appId: 'devtools', label: 'Developer Mode', desc: 'Inspect runtime logs & storage' },
    ],
  },
  devtools: {
    name: 'Developer Mode',
    companions: [
      { appId: 'code', label: 'Code', desc: 'Edit source code files' },
      { appId: 'terminal', label: 'Terminal', desc: 'Open interactive shell' },
      { appId: 'monitor', label: 'Activity Monitor', desc: 'Monitor live processes & memory' },
      { appId: 'backup', label: 'Recovery & Backup', desc: 'Export IndexedDB snapshots' },
    ],
  },
  sysinfo: {
    name: 'About Zenith OS',
    companions: [
      { appId: 'settings', label: 'System Settings', desc: 'Customize wallpapers & appearance', context: { tab: 'wallpaper' } },
      { appId: 'monitor', label: 'Activity Monitor', desc: 'Inspect system resources' },
      { appId: 'backup', label: 'Recovery & Backup', desc: 'Export system snapshot' },
    ],
  },
  extensions: {
    name: 'Extensions',
    companions: [
      { appId: 'creatorhub', label: 'Creator Hub', desc: 'Build custom Zenith packages' },
      { appId: 'settings', label: 'Widget Studio', desc: 'Configure desktop widgets & panels' },
      { appId: 'devtools', label: 'Developer Mode', desc: 'Inspect storage & runtime capabilities' },
    ],
  },
  home: {
    name: 'Home Connector',
    companions: [
      { appId: 'shortcuts', label: 'Automations', desc: 'Trigger room scenes & routines' },
      { appId: 'weather', label: 'Weather', desc: 'Check outdoor conditions' },
      { appId: 'settings', label: 'Focus & Appearance', desc: 'Sync ambience with Focus mode', context: { tab: 'focus' } },
    ],
  },
  passwords: {
    name: 'Passwords Vault',
    companions: [
      { appId: 'sync', label: 'Cloud Sync', desc: 'Sync encrypted vault ciphertexts across devices' },
      { appId: 'browser', label: 'Compass Browser', desc: 'Open saved site logins' },
      { appId: 'settings', label: 'Security Settings', desc: 'Manage lock PIN & guest mode', context: { tab: 'security' } },
      { appId: 'clipboard', label: 'Universal Clipboard', desc: 'Review masked sensitive clips' },
    ],
  },
  sync: {
    name: 'Cloud Sync',
    companions: [
      { appId: 'share', label: 'Beam Share', desc: 'Peer-to-peer WebRTC & relay file transfers' },
      { appId: 'passwords', label: 'Passwords Vault', desc: 'Manage E2E encrypted credentials' },
      { appId: 'settings', label: 'Account & Lock Settings', desc: 'Google account & separate lock wallpaper', context: { tab: 'security' } },
      { appId: 'backup', label: 'Recovery & Backup', desc: 'Export local IndexedDB archive' },
    ],
  },
  share: {
    name: 'Beam Share',
    companions: [
      { appId: 'finder', label: 'Files', desc: 'Pick files & folders to send or browse downloads' },
      { appId: 'sync', label: 'Cloud Sync', desc: 'Manage paired devices & cloud sync' },
      { appId: 'photos', label: 'Photos', desc: 'View received pictures' },
    ],
  },
  fonts: {
    name: 'Fonts',
    companions: [
      { appId: 'writer', label: 'Writer', desc: 'Preview typography in rich documents' },
      { appId: 'slides', label: 'Slides', desc: 'Style presentation headings' },
      { appId: 'code', label: 'Code', desc: 'Compare monospace coding fonts' },
    ],
  },
  chess: {
    name: 'Chess',
    companions: [
      { appId: 'notes', label: 'Notes', desc: 'Record PGN moves & match analysis' },
      { appId: 'focus', label: 'Focus Timer', desc: 'Time practice games' },
      { appId: 'gamegrid', label: 'Memory Grid', desc: 'Play brain training puzzle' },
    ],
  },
  gamegrid: {
    name: 'Memory Grid',
    companions: [
      { appId: 'chess', label: 'Chess', desc: 'Switch to strategy chess' },
      { appId: 'flashcards', label: 'Flashcards', desc: 'Train memory with study decks' },
      { appId: 'focus', label: 'Focus Timer', desc: 'Schedule short break sprint' },
    ],
  },
  archive: {
    name: 'Archive Utility',
    companions: [
      { appId: 'finder', label: 'Files', desc: 'Browse extracted folders & files' },
      { appId: 'preview', label: 'Preview', desc: 'Inspect extracted documents' },
      { appId: 'backup', label: 'Recovery & Backup', desc: 'Export system JSON snapshot' },
    ],
  },
  help: {
    name: 'Help Center',
    companions: [
      { appId: 'settings', label: 'Settings', desc: 'Adjust workspace & Dock preferences' },
      { appId: 'backup', label: 'Recovery & Backup', desc: 'Create or restore snapshots' },
      { appId: 'devtools', label: 'Developer Mode', desc: 'Inspect OS event logs & diagnostics' },
    ],
  },
};

// Active live cross-app picker sessions (e.g. Settings launching Photos to pick wallpaper)
const activePickerSessions = new Map();

export function startPickerSession({ targetAppId, sourceApp = 'settings', label = 'Select an item', filter = 'image', onPick }) {
  const id = `pick_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
  // Replace existing session for same targetAppId so banner stays clean
  for (const [k, v] of activePickerSessions.entries()) {
    if (v.targetAppId === targetAppId) activePickerSessions.delete(k);
  }
  const session = { id, targetAppId, sourceApp, label, filter, onPick, createdAt: Date.now() };
  activePickerSessions.set(id, session);
  bus.emit('picker:changed', session);
  return session;
}

export function getActivePickerSession(targetAppId) {
  for (const session of activePickerSessions.values()) {
    if (session.targetAppId === targetAppId) return session;
  }
  return null;
}

export async function completePickerSession(sessionId, payload) {
  const session = activePickerSessions.get(sessionId);
  if (!session) return false;
  activePickerSessions.delete(sessionId);
  bus.emit('picker:changed', null);
  if (typeof session.onPick === 'function') {
    await session.onPick(payload);
  }
  return true;
}

export function cancelPickerSession(sessionId) {
  if (!sessionId) return;
  activePickerSessions.delete(sessionId);
  bus.emit('picker:changed', null);
}

export async function setWallpaperFromImage({ src, name = 'Custom Photo', nodeId = null, sourceApp = 'photos', spaceId = null } = {}) {
  if (!src) return false;
  if (spaceId) {
    const spaces = sysState.prefs.spaces.map((s) =>
      s.id === spaceId ? { ...s, wallpaperId: null, customWallpaper: src } : s
    );
    sysState.updatePref({ spaces });
    const sp = spaces.find((s) => s.id === spaceId);
    logActivity({ type: 'wallpaper', appId: sourceApp, title: `Workspace wallpaper updated (${sp?.name || spaceId})` });
    bus.emit('wallpaper:changed', { spaceId, name, sourceApp, nodeId });
    sysState.showToast('Workspace Wallpaper Updated', `"${name}" applied to ${sp?.name || `Workspace ${spaceId}`}.`, () => {
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'wallpaper' } });
    });
    return true;
  }

  // Clear active workspace override so global wallpaper is immediately visible across desktop
  const activeSpaceId = sysState.prefs.activeSpace;
  const spaces = sysState.prefs.spaces.map((s) =>
    s.id === activeSpaceId ? { ...s, wallpaperId: null, customWallpaper: null } : s
  );
  sysState.updatePref({
    spaces,
    customWallpaper: src,
    customWallpaperMeta: { name, nodeId, sourceApp, updatedAt: Date.now() },
  });
  logActivity({ type: 'wallpaper', appId: sourceApp, title: `Desktop wallpaper set from ${sourceApp}: ${name}` });
  bus.emit('wallpaper:changed', { spaceId: null, name, sourceApp, nodeId });
  sysState.showToast('Desktop Wallpaper Updated', `"${name}" applied from ${APP_CONNECTIONS[sourceApp]?.name || sourceApp}.`, () => {
    bus.emit('app:launch', { appId: 'settings', context: { tab: 'wallpaper' } });
  });
  return true;
}

export function closeInterconnectModals() {
  document.getElementById('zenith-interconnect-picker')?.remove();
  document.getElementById('zenith-handoff-overlay')?.remove();
}

export function hasInterconnectModal() {
  return Boolean(
    document.getElementById('zenith-interconnect-picker') ||
    document.getElementById('zenith-handoff-overlay')
  );
}

/**
 * Interactive Resource Picker Modal linking apps directly (Photos, Explorer, Contacts, Notes, Clipboard, Media).
 * Returns Promise<pickedObject | null>.
 */
export async function pickFromApp(kind, opts = {}) {
  closeInterconnectModals();
  const title =
    opts.title ||
    {
      photo: 'Pick Photo from Photos Library',
      file: 'Pick File from Files',
      contact: 'Pick Contact from Contacts',
      note: 'Pick Note from Notes',
      clipboard: 'Pick from Universal Clipboard',
      media: 'Pick Audio / Video from Zenith Drive',
    }[kind] ||
    'Select Resource';

  let items = [];
  if (kind === 'photo') {
    const all = await vfs.listAll();
    const meta = prefsStorage.get('aether_photo_meta_v1', { favorites: [], albums: [], itemAlbums: {} });
    items = all
      .filter((n) => n.type === 'file' && n.mime?.startsWith('image/') && n.parentId !== ROOT_IDS.TRASH)
      .map((n) => ({
        id: n.id,
        nodeId: n.id,
        title: n.name,
        subtitle: `${meta.itemAlbums?.[n.id] || 'All Photos'}${meta.favorites?.includes(n.id) ? ' · ♥ Favorite' : ''}`,
        src: n.content,
        mime: n.mime,
        raw: n,
      }));
  } else if (kind === 'file' || kind === 'media') {
    const all = await vfs.listAll();
    const filter = opts.filter || (kind === 'media' ? 'media' : 'all');
    items = all
      .filter((n) => {
        if (n.type !== 'file' || n.parentId === ROOT_IDS.TRASH) return false;
        if (filter === 'images') return n.mime?.startsWith('image/');
        if (filter === 'media') return n.mime?.startsWith('audio/') || n.mime?.startsWith('video/');
        if (filter === 'text') {
          return (
            n.mime?.startsWith('text/') ||
            n.mime === 'application/json' ||
            /\.(txt|md|html|css|js|json|csv|xml|svg)$/i.test(n.name)
          );
        }
        return true;
      })
      .map((n) => ({
        id: n.id,
        nodeId: n.id,
        title: n.name,
        subtitle: `${n.mime || 'file'} · ${formatBytes(n.size || 0)}`,
        src: n.mime?.startsWith('image/') ? n.content : null,
        mime: n.mime,
        content: n.content,
        raw: n,
      }));
  } else if (kind === 'contact') {
    const contacts = await dbGetAll(STORES.CONTACTS);
    items = contacts.map((c) => ({
      id: c.id,
      title: c.name || 'Unnamed Contact',
      subtitle: [c.email, c.phone, c.role].filter(Boolean).join(' · ') || 'Zenith Contact',
      email: c.email || '',
      phone: c.phone || '',
      role: c.role || '',
      raw: c,
    }));
  } else if (kind === 'note') {
    const notes = await dbGetAll(STORES.NOTES);
    items = notes
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .map((n) => ({
        id: n.id,
        title: n.title || 'Untitled Note',
        subtitle: `${n.folder || 'Notes'} · ${(n.body || '').replace(/\s+/g, ' ').slice(0, 70)}`,
        body: n.body || '',
        html: n.html || '',
        raw: n,
      }));
  } else if (kind === 'clipboard') {
    const clips = await getClipboardHistory();
    items = clips.map((c) => ({
      id: c.id,
      title: (c.text || '').replace(/\s+/g, ' ').slice(0, 64) || 'Empty entry',
      subtitle: `${c.source || 'Clipboard'} · ${new Date(c.createdAt || Date.now()).toLocaleTimeString()}`,
      text: c.text || '',
      raw: c,
    }));
  }

  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.id = 'zenith-interconnect-picker';
    overlay.className = 'modal-overlay';
    let query = '';

    const sourceAppMap = {
      photo: { appId: 'photos', label: 'Pick Inside Photos App ↗' },
      file: { appId: 'finder', label: 'Open Files ↗' },
      media: { appId: 'finder', label: 'Open Files ↗' },
      contact: { appId: 'contacts', label: 'Open Contacts ↗' },
      note: { appId: 'notes', label: 'Open Notes ↗' },
      clipboard: { appId: 'clipboard', label: 'Open Clipboard Manager ↗' },
    };

    function finish(val) {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(val);
    }

    function onKey(e) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        finish(null);
      }
    }
    document.addEventListener('keydown', onKey);

    function renderModal() {
      const q = query.trim().toLowerCase();
      const filtered = items.filter(
        (it) => !q || it.title.toLowerCase().includes(q) || (it.subtitle || '').toLowerCase().includes(q)
      );
      const jump = sourceAppMap[kind];

      overlay.innerHTML = `
        <div class="confirm-modal liquid-glass interconnect-modal" role="dialog" aria-label="${escapeHtml(title)}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;flex-wrap:wrap;">
            <div>
              <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;">Inter-App Picker</div>
              <h3 style="margin:2px 0 0;font-size:16px;">${escapeHtml(title)}</h3>
            </div>
            <div style="display:flex;gap:6px;align-items:center;">
              ${jump ? `<button class="btn btn-secondary" id="ip-open-source" style="font-size:11.5px;">${escapeHtml(jump.label)}</button>` : ''}
              <button class="btn btn-secondary" id="ip-close">Cancel</button>
            </div>
          </div>
          <input class="app-input" id="ip-search" placeholder="Search ${filtered.length} item(s)..." value="${escapeHtml(query)}" style="width:100%;margin-bottom:10px;" />
          <div class="interconnect-picker-list ${kind === 'photo' ? 'photo-mode' : ''}">
            ${
              filtered.length === 0
                ? `<div style="padding:28px;text-align:center;color:var(--text-secondary);font-size:13px;">No matching items found in ${escapeHtml(kind)}.</div>`
                : filtered
                    .map((it) =>
                      kind === 'photo' && it.src
                        ? `
                      <button class="picker-photo-card" data-pick-id="${escapeHtml(it.id)}">
                        <img src="${escapeHtml(it.src)}" alt="${escapeHtml(it.title)}" />
                        <div class="picker-photo-caption">
                          <div style="font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.title)}</div>
                          <div style="font-size:10.5px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.subtitle)}</div>
                        </div>
                      </button>`
                        : `
                      <button class="picker-row-card" data-pick-id="${escapeHtml(it.id)}">
                        ${it.src ? `<img src="${escapeHtml(it.src)}" alt="" style="width:40px;height:40px;border-radius:8px;object-fit:cover;flex-shrink:0;" />` : ''}
                        <div style="min-width:0;flex:1;text-align:left;">
                          <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.title)}</div>
                          <div style="font-size:11.5px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.subtitle)}</div>
                        </div>
                        <span style="font-size:11px;font-weight:700;color:var(--accent);">Select</span>
                      </button>`
                    )
                    .join('')
            }
          </div>
        </div>
      `;

      overlay.querySelector('#ip-close').addEventListener('click', () => finish(null));
      overlay.querySelector('#ip-open-source')?.addEventListener('click', () => {
        if (typeof opts.onOpenSource === 'function') {
          finish(null);
          opts.onOpenSource();
        } else {
          finish(null);
          bus.emit('app:launch', { appId: jump.appId });
        }
      });
      const searchEl = overlay.querySelector('#ip-search');
      searchEl.addEventListener('input', (e) => {
        query = e.target.value;
        renderModal();
        const nextIn = overlay.querySelector('#ip-search');
        nextIn?.focus();
        nextIn?.setSelectionRange(query.length, query.length);
      });
      overlay.querySelectorAll('[data-pick-id]').forEach((btn) =>
        btn.addEventListener('click', () => {
          const picked = items.find((x) => x.id === btn.dataset.pickId) || null;
          finish(picked);
        })
      );
      setTimeout(() => overlay.querySelector('#ip-search')?.focus(), 20);
    }

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(null);
    });
    renderModal();
    document.body.appendChild(overlay);
  });
}

/**
 * Universal Inter-App Handoff & Companion Sheet.
 * Replaces fragmented Quick Share prompts with full bi-directional routing across Zenith OS.
 */
export async function openHandoffSheet(payload = {}) {
  closeInterconnectModals();
  let node = payload.nodeId ? await vfs.getNode(payload.nodeId) : null;
  const sourceApp = payload.sourceApp || 'system';
  const title = node?.name || payload.title || APP_CONNECTIONS[sourceApp]?.name || 'Zenith Content';
  const mime = node?.mime || payload.mime || '';

  let imageSrc = payload.imageSrc || (node?.mime?.startsWith('image/') ? node.content : null);
  let mediaSrc = payload.mediaSrc || ((node?.mime?.startsWith('audio/') || node?.mime?.startsWith('video/')) ? node.content : null);
  let text = payload.text ?? '';
  if (!text && node && typeof node.content === 'string' && !node.content.startsWith('data:')) {
    text = node.content;
  }
  const url = payload.url || (typeof text === 'string' && /^https?:\/\//i.test(text.trim()) ? text.trim() : '');
  const html = payload.html || (mime === 'text/html' && node?.content ? node.content : '');
  const calcValue = payload.calcValue ?? null;

  const isImage = Boolean(imageSrc || mime.startsWith('image/'));
  const isMedia = Boolean(mediaSrc || mime.startsWith('audio/') || mime.startsWith('video/'));
  const hasTextPayload = Boolean((text && text.trim()) || calcValue !== null);
  const effectiveText = calcValue !== null ? String(calcValue) : text || (url || (node ? `File: ${title}` : ''));

  const overlay = document.createElement('div');
  overlay.id = 'zenith-handoff-overlay';
  overlay.className = 'modal-overlay';

  const targets = [];
  if (isImage) {
    targets.push(
      {
        id: 'wall-global',
        icon: '🖼',
        label: 'Set Desktop Wallpaper',
        sub: 'Apply to desktop & lock screen',
        fn: async () => {
          await setWallpaperFromImage({ src: imageSrc, name: title, nodeId: node?.id || null, sourceApp });
        },
      },
      {
        id: 'wall-space',
        icon: '◫',
        label: `Wallpaper for ${sysState.getActiveSpaceName()}`,
        sub: 'Apply to active workspace only',
        fn: async () => {
          await setWallpaperFromImage({
            src: imageSrc,
            name: title,
            nodeId: node?.id || null,
            sourceApp,
            spaceId: sysState.prefs.activeSpace,
          });
        },
      },
      {
        id: 'photos',
        icon: '❀',
        label: 'Open in Photos',
        sub: 'Adjust filters, rotate & albums',
        fn: async () => {
          let targetNodeId = node?.id || null;
          if (!targetNodeId && imageSrc) {
            const safe = title.replace(/[^a-z0-9._-]/gi, '_') || 'shared_photo';
            const created = await vfs.createFile(ROOT_IDS.PICTURES, `${safe}.png`, imageSrc, 'image/png');
            targetNodeId = created.id;
          }
          bus.emit('app:launch', { appId: 'photos', context: { nodeId: targetNodeId, importDataUrl: imageSrc, name: title } });
        },
      },
      {
        id: 'sketchpad',
        icon: '✎',
        label: 'Open in Paint Studio',
        sub: 'Draw & annotate on pixels',
        fn: async () => {
          let targetNodeId = node?.id || null;
          if (!targetNodeId && imageSrc) {
            const safe = title.replace(/[^a-z0-9._-]/gi, '_') || 'paint_import';
            const created = await vfs.createFile(ROOT_IDS.PICTURES, `${safe}.png`, imageSrc, 'image/png');
            targetNodeId = created.id;
          }
          bus.emit('app:launch', { appId: 'sketchpad', context: { nodeId: targetNodeId, imageSrc } });
        },
      },
      {
        id: 'preview',
        icon: '⌖',
        label: 'Inspect in Preview',
        sub: 'Full resolution viewer',
        fn: async () => {
          let targetNodeId = node?.id || null;
          if (!targetNodeId && imageSrc) {
            const created = await vfs.createFile(ROOT_IDS.PICTURES, `${title.replace(/[^a-z0-9._-]/gi, '_') || 'preview'}.png`, imageSrc, 'image/png');
            targetNodeId = created.id;
          }
          bus.emit('app:launch', { appId: 'preview', context: { nodeId: targetNodeId } });
        },
      },
      {
        id: 'moviestudio',
        icon: '▶',
        label: 'Add to Movie Studio',
        sub: 'Append frame to timeline',
        fn: async () => {
          let targetNodeId = node?.id || null;
          if (!targetNodeId && imageSrc) {
            const created = await vfs.createFile(ROOT_IDS.PICTURES, `${title.replace(/[^a-z0-9._-]/gi, '_') || 'clip'}.png`, imageSrc, 'image/png');
            targetNodeId = created.id;
          }
          bus.emit('app:launch', { appId: 'moviestudio', context: { addNodeId: targetNodeId } });
        },
      }
    );
  }

  if (isMedia && node) {
    targets.push(
      {
        id: 'player',
        icon: '♫',
        label: 'Open in Media Player',
        sub: 'Audio/Video transport playback',
        fn: () => bus.emit('app:launch', { appId: 'player', context: { nodeId: node.id } }),
      },
      {
        id: 'music',
        icon: '𝄞',
        label: 'Open in Music',
        sub: 'Play track in Music library',
        fn: () => bus.emit('app:launch', { appId: 'music', context: { nodeId: node.id, autoplay: true } }),
      }
    );
  }

  if (html || /\.(html?|htm)$/i.test(node?.name || '')) {
    targets.push(
      {
        id: 'publish-creator-html',
        icon: '🚀',
        label: 'Publish to App Store',
        sub: 'Share HTML app with everyone via Creator Hub',
        fn: () =>
          bus.emit('app:launch', {
            appId: 'creatorhub',
            context: node ? { htmlNodeId: node.id } : { htmlText: html || effectiveText, name: title },
          }),
      },
      {
        id: 'browser-html',
        icon: '◎',
        label: 'Run in Compass Browser',
        sub: 'Render local HTML inside tab',
        fn: () => bus.emit('app:launch', { appId: 'browser', context: node ? { vfsNodeId: node.id } : undefined }),
      },
      {
        id: 'code',
        icon: '</>',
        label: 'Edit in Code',
        sub: 'Dual code + live preview IDE',
        fn: () => bus.emit('app:launch', { appId: 'code', context: node ? { nodeId: node.id } : { text: html || effectiveText } }),
      }
    );
  }

  if (/\.(zip|aetherapp\.json)$/i.test(node?.name || '') || node?.mime === 'application/zip') {
    targets.push({
      id: 'publish-zip-app',
      icon: '🚀',
      label: 'Publish Bundle to App Store',
      sub: 'Unpack & publish via Creator Hub',
      fn: () => bus.emit('app:launch', { appId: 'creatorhub', context: { zipNodeId: node.id } }),
    });
  }

  if (url) {
    targets.push(
      {
        id: 'browser-url',
        icon: '⊕',
        label: 'Open URL in Browser',
        sub: url.slice(0, 48),
        fn: () => bus.emit('app:launch', { appId: 'browser', context: { url } }),
      },
      {
        id: 'publish-url-app',
        icon: '🚀',
        label: 'Publish URL as App',
        sub: 'Add web app shortcut to App Store',
        fn: async () => {
          const { openPublishWizardModal } = await import('./app-publisher.js');
          openPublishWizardModal({ initialTab: 'url_wrapper', initialUrl: url, initialName: title });
        },
      }
    );
  }

  if (calcValue !== null) {
    targets.push(
      {
        id: 'converter',
        icon: '⇄',
        label: 'Send to Unit Converter',
        sub: `Convert ${calcValue}`,
        fn: () => bus.emit('app:launch', { appId: 'converter', context: { value: Number(calcValue) || 1 } }),
      },
      {
        id: 'sheets-val',
        icon: '▦',
        label: 'Insert into Sheets',
        sub: `Append row with ${calcValue}`,
        fn: () => bus.emit('app:launch', { appId: 'sheets', context: { appendRow: [title, String(calcValue)] } }),
      }
    );
  }

  if (hasTextPayload || isImage) {
    targets.push(
      {
        id: 'notes',
        icon: '✎',
        label: 'Save to Notes',
        sub: 'Create persistent note',
        fn: async () => {
          const noteId = `note_${Date.now().toString(36)}`;
          const imgTag = isImage && imageSrc ? `<p><img src="${imageSrc}" alt="${escapeHtml(title)}" style="max-width:100%;border-radius:10px;" /></p>` : '';
          await dbPut(STORES.NOTES, {
            id: noteId,
            folder: 'Shared',
            title,
            body: effectiveText,
            html: html || `${imgTag}<p>${escapeHtml(effectiveText).replace(/\n/g, '<br/>')}</p>`,
            updatedAt: Date.now(),
          });
          bus.emit('notes:changed');
          bus.emit('app:launch', { appId: 'notes', context: { noteId } });
        },
      },
      {
        id: 'mail',
        icon: '✉',
        label: 'Send via Mail',
        sub: 'Prefill new email composer',
        fn: () =>
          bus.emit('app:launch', {
            appId: 'mail',
            context: {
              composeSubject: title,
              composeBody: effectiveText,
              attachNodeId: node?.id || null,
            },
          }),
      },
      {
        id: 'whatsapp',
        icon: '🟢',
        label: 'Send via WhatsApp',
        sub: 'Share text or attachment in WhatsApp chat',
        fn: () =>
          bus.emit('app:launch', {
            appId: 'whatsapp',
            context: {
              composeBody: effectiveText,
              attachNodeId: node?.id || null,
            },
          }),
      },
      {
        id: 'messages',
        icon: '💬',
        label: 'Send via Messages',
        sub: 'Prefill chat composer',
        fn: () => bus.emit('app:launch', { appId: 'messages', context: { draftText: effectiveText } }),
      }
    );
  }

  if (hasTextPayload) {
    targets.push(
      {
        id: 'writer',
        icon: '▤',
        label: 'Open in Writer',
        sub: 'Create formatted document',
        fn: () =>
          bus.emit('app:launch', {
            appId: 'writer',
            context: node ? { nodeId: node.id } : { title, text: effectiveText, html: html || undefined },
          }),
      },
      {
        id: 'slides',
        icon: '▣',
        label: 'Create Slide in Slides',
        sub: 'Convert into presentation slide',
        fn: () => bus.emit('app:launch', { appId: 'slides', context: { createSlide: { title, body: effectiveText } } }),
      },
      {
        id: 'reminders',
        icon: '☑',
        label: 'Create Reminder',
        sub: 'Add action item to Reminders',
        fn: () =>
          bus.emit('app:launch', {
            appId: 'reminders',
            context: { createTitle: title, dueDate: new Date().toISOString().slice(0, 10) },
          }),
      },
      {
        id: 'calendar',
        icon: '📅',
        label: 'Schedule in Calendar',
        sub: 'Prefill new calendar event',
        fn: () =>
          bus.emit('app:launch', {
            appId: 'calendar',
            context: { createEvent: { title, date: new Date().toISOString().slice(0, 10), time: '10:00' } },
          }),
      },
      {
        id: 'translate',
        icon: '🌐',
        label: 'Translate Text',
        sub: 'Open in Translate',
        fn: () => bus.emit('app:launch', { appId: 'translate', context: { text: effectiveText } }),
      },
      {
        id: 'dictionary',
        icon: '📖',
        label: 'Look Up in Dictionary',
        sub: 'Define first word / term',
        fn: () => {
          const word = effectiveText.trim().split(/\s+/)[0]?.replace(/[^a-zA-Z-]/g, '') || 'zenith';
          bus.emit('app:launch', { appId: 'dictionary', context: { word } });
        },
      },
      {
        id: 'flashcards',
        icon: '🗂',
        label: 'Add to Flashcards',
        sub: 'Create study card',
        fn: () => bus.emit('app:launch', { appId: 'flashcards', context: { front: title, back: effectiveText.slice(0, 260) } }),
      },
      {
        id: 'journal',
        icon: '📓',
        label: 'Append to Journal',
        sub: 'Add excerpt to today’s entry',
        fn: () => bus.emit('app:launch', { appId: 'journal', context: { appendText: `${title}: ${effectiveText}` } }),
      },
      {
        id: 'stickynotes',
        icon: '🗒',
        label: 'Pin as Sticky Note',
        sub: 'Quick board note',
        fn: () => bus.emit('app:launch', { appId: 'stickynotes', context: { text: `${title}\n${effectiveText}` } }),
      },
      {
        id: 'clipboard',
        icon: '📋',
        label: 'Universal Clipboard',
        sub: 'Copy & save to clip history',
        fn: async () => {
          await copyTextEverywhere(effectiveText, APP_CONNECTIONS[sourceApp]?.name || 'Handoff');
          sysState.showToast('Copied', 'Placed on Universal Clipboard.');
        },
      }
    );
  }

  if (node || (Array.isArray(payload.nodeIds) && payload.nodeIds.length > 0)) {
    const shareNodeIds = Array.isArray(payload.nodeIds) && payload.nodeIds.length > 0 ? payload.nodeIds : [node.id];
    targets.push({
      id: 'zenith-share',
      icon: '📡',
      label: 'Share with Beam Share',
      sub: 'WebRTC P2P / Encrypted Relay transfer with QR',
      fn: () => bus.emit('app:launch', { appId: 'share', context: { nodeIds: shareNodeIds } }),
    });
  }

  if (node || effectiveText) {
    targets.push({
      id: 'export',
      icon: '⬇',
      label: node ? 'Download File' : 'Export as .txt',
      sub: 'Save to local device',
      fn: async () => {
        if (node) {
          await vfs.downloadNode(node);
        } else {
          const blob = new Blob([effectiveText], { type: 'text/plain' });
          const a = document.createElement('a');
          a.href = URL.createObjectURL(blob);
          a.download = `${title.replace(/[^a-z0-9._-]/gi, '_') || 'shared'}.txt`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        }
      },
    });
  }

  if (typeof navigator.share === 'function' && effectiveText) {
    targets.push({
      id: 'webshare',
      icon: '↗',
      label: 'Device Share Sheet',
      sub: 'Android / System share dialog',
      fn: async () => {
        try {
          await navigator.share({ title, text: effectiveText, url: url || undefined });
        } catch {}
      },
    });
  }

  const companions = APP_CONNECTIONS[sourceApp]?.companions || APP_CONNECTIONS.settings.companions;

  function closeSheet() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeSheet();
    }
  }
  document.addEventListener('keydown', onKey);

  overlay.innerHTML = `
    <div class="confirm-modal liquid-glass interconnect-modal" role="dialog" aria-label="Connected Apps & Handoff">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;">
        <div>
          <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;">
            Connected Apps · ${escapeHtml(APP_CONNECTIONS[sourceApp]?.name || 'Zenith OS')}
          </div>
          <h3 style="margin:2px 0 0;font-size:16px;">${escapeHtml(title)}</h3>
        </div>
        <button class="btn btn-secondary" id="ho-close">Close</button>
      </div>
      ${
        isImage && imageSrc
          ? `<div style="display:flex;align-items:center;gap:12px;padding:8px;border-radius:12px;background:var(--surface-input);margin-bottom:12px;">
               <img src="${escapeHtml(imageSrc)}" alt="${escapeHtml(title)}" style="width:60px;height:60px;border-radius:10px;object-fit:cover;" />
               <div style="font-size:12px;color:var(--text-secondary);">Ready to apply as wallpaper or open in Photos, Paint, Preview, Notes, or Movie Studio.</div>
             </div>`
          : effectiveText
          ? `<div class="settings-group" style="font-size:12px;max-height:84px;overflow-y:auto;margin-bottom:12px;">
               ${escapeHtml(effectiveText.slice(0, 260))}
             </div>`
          : ''
      }
      ${
        targets.length
          ? `<div style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin-bottom:6px;">Send Content To</div>
             <div class="interconnect-grid" style="margin-bottom:14px;">
               ${targets
                 .map(
                   (t) => `
                 <button class="interconnect-target-btn" data-ho-target="${t.id}">
                   <span class="interconnect-target-icon">${t.icon}</span>
                   <span style="min-width:0;">
                     <div style="font-weight:600;font-size:12.5px;">${escapeHtml(t.label)}</div>
                     <div style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(t.sub)}</div>
                   </span>
                 </button>`
                 )
                 .join('')}
             </div>`
          : ''
      }
      <div style="font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;margin-bottom:6px;">Companion Apps for ${escapeHtml(APP_CONNECTIONS[sourceApp]?.name || 'this App')}</div>
      <div class="interconnect-grid">
        ${companions
          .map(
            (c) => `
          <button class="interconnect-target-btn companion" data-ho-companion="${c.appId}">
            <span class="interconnect-target-icon">⇄</span>
            <span style="min-width:0;">
              <div style="font-weight:600;font-size:12.5px;">${escapeHtml(c.label)}</div>
              <div style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.desc)}</div>
            </span>
          </button>`
          )
          .join('')}
      </div>
    </div>
  `;

  overlay.querySelector('#ho-close').addEventListener('click', closeSheet);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) closeSheet();
  });
  overlay.querySelectorAll('[data-ho-target]').forEach((btn) =>
    btn.addEventListener('click', async () => {
      const t = targets.find((x) => x.id === btn.dataset.hoTarget);
      closeSheet();
      if (t) await t.fn();
    })
  );
  overlay.querySelectorAll('[data-ho-companion]').forEach((btn) =>
    btn.addEventListener('click', () => {
      const c = companions.find((x) => x.appId === btn.dataset.hoCompanion);
      closeSheet();
      if (c) bus.emit('app:launch', { appId: c.appId, context: c.context });
    })
  );

  document.body.appendChild(overlay);
}

/**
 * Helper to render a compact Companion Apps strip inside any app toolbar or sidebar.
 */
export function renderCompanionStrip(appId) {
  const entry = APP_CONNECTIONS[appId];
  if (!entry) return '';
  return `
    <div class="connect-chip-bar">
      <span class="connect-chip-label">Connected:</span>
      ${entry.companions
        .slice(0, 4)
        .map(
          (c) =>
            `<button class="connect-chip" data-connect-app="${c.appId}" title="${escapeHtml(c.desc)}">⇄ ${escapeHtml(c.label)}</button>`
        )
        .join('')}
    </div>
  `;
}

export function bindCompanionStrip(container, appId) {
  const entry = APP_CONNECTIONS[appId];
  if (!entry) return;
  container.querySelectorAll('[data-connect-app]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const c = entry.companions.find((x) => x.appId === btn.dataset.connectApp);
      if (c) bus.emit('app:launch', { appId: c.appId, context: c.context });
    });
  });
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(2)} MB`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
