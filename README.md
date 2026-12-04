# AetherOS 27 — Standalone macOS-Inspired Desktop Environment

AetherOS 27 is a complete, standalone, macOS-inspired web desktop environment built from scratch using **HTML5**, **CSS3**, **Vanilla JavaScript (ES Modules)**, **IndexedDB**, and **localStorage**, plus an Android host shell (`WebViewAssetLoader`) that packages the exact same web workspace into an APK.

---

## Project Structure

```text
web/                              # Standalone static web app (Cloudflare Pages/Workers ready)
├── index.html                    # Entry point (Menu Bar, Desktop, Widgets, Overlays, Lock Screen, Dock)
├── manifest.webmanifest          # PWA manifest
├── sw.js                         # Service Worker offline precache shell
├── _headers                      # Cloudflare Pages caching, COOP, and Permissions-Policy headers
├── ads.txt                       # Authorized digital sellers declaration (configure ca-pub ID before live ads)
├── assets/wallpapers/            # Alpine Aurora, Liquid Glass, Solar Dunes, Welcome Horizon wallpapers
├── css/
│   ├── tokens.css                # Light/Dark glass tokens, typography, safe-area vars
│   ├── desktop.css               # Wallpaper, Ambient Canvas, Menu Bar, Dock, Control Center, Lock Screen, Launchpad
│   ├── windows.css               # Window chrome, macOS traffic lights, snap zones, 8-way resize handles
│   └── apps.css                  # App-specific layouts (including Siri AI & macOS Calculator) and responsive rules
└── js/
    ├── main.js                   # Bootstraps seed data, shell, shortcuts, widgets, ambient canvas, Web Ads, Android bridges
    ├── core/
    │   ├── environments.js       # Desktop Environments & Workspace Mode presets + custom environment persistence
    │   ├── events.js             # Pub/sub EventBus
    │   ├── live-activities.js    # Dynamic Island-style Live Activities bar & Focus/Cloud Sync task tracking
    │   ├── storage.js            # IndexedDB & localStorage wrappers, restore points, diagnostics, factory reset
    │   ├── fs.js                 # Persistent Virtual File System + real import & export
    │   ├── icons.js              # Original SVG squircle app, Settings, and file icons
    │   ├── search-index.js       # Unified Spotlight search index across apps, commands, VFS, notes, settings
    │   ├── state.js              # Theme, wallpapers, accents, Dock, Spaces, persistent notifications
    │   ├── universal-package.js  # Universal cross-device migration package export/import with conflict handling
    │   └── web-ads.js            # Web-only Google AdSense publisher validation & isolated script loader
    ├── wm/
    │   └── window-manager.js     # Dragging, 8-way resizing, snap-to-edge, dynamic Spaces, Stage Manager, focus
    ├── apps/
    │   ├── registry.js           # Core + App Store + custom .aetherapp.json app registry & app menus
    │   ├── siri.js               # Siri AI Assistant powered by Gemini (Firebase AI Logic on Android / BYOK on Web)
    │   ├── assistant.js          # Local deterministic OS Assistant (extractive summary, Spotlight routing, automation drafting)
    │   ├── finder.js             # File manager + inline preview (image/text/PDF/HTML) + live HTML workspace
    │   ├── browser.js            # Navigator 2.0 (tabs, start page, bookmarks, history, downloads, settings)
    │   ├── mail.js               # Local Mail client (Inbox, Starred, Sent, Drafts, Trash, reply/forward)
    │   ├── music.js              # Web Audio synth soundscapes, local audio import, playlists, visualizer
    │   ├── notes.js              # Folders, rich-text toolbar, autosave, search, export
    │   ├── calendar.js           # Month, Week, Day views + Events, Reminders, Upcoming list
    │   ├── calculator.js         # Standard & Scientific Calculator (macOS dark-graphite styling)
    │   ├── photos.js             # Gallery, Albums, Favorites, Fullscreen viewer, Canvas Editor
    │   ├── preview.js            # Viewer for images, PDF, HTML, JSON, markdown/text
    │   ├── textedit.js           # Document editor wired to Finder VFS
    │   ├── terminal.js           # Shell wired to Finder VFS
    │   ├── shortcuts.js          # Visual workflow automation builder & runner with sensitive-step confirmation gate
    │   ├── creator-hub.js        # Visual Studio builder, package studio, validator, .aetherapp.json export/import
    │   ├── settings.js           # macOS Sequoia-style System Settings (22 categories, Environments, Web Ads, Diagnostics)
    │   ├── activity-monitor.js   # Live telemetry sparkline & Force Quit
    │   ├── app-store.js          # Categories, detail pages, install/update/rollback/uninstall, .aetherapp.json
    │   └── mini-apps.js          # Sketchpad, Focus Timer, World Clock, Unit Converter, Kanban, Flashcards, Memory Grid
    └── shell/
        ├── menubar.js            # Translucent Menu Bar + app-specific dropdowns & unread badge
        ├── dock.js               # Floating Dock with indicators, tooltips, Launchpad & Trash
        ├── widgets.js            # Draggable, resizable, persistent Desktop Widgets
        └── overlays.js           # macOS Lock Screen, Control Center, Notification Center, Spotlight, Launchpad, Mission Control
app/                              # Android WebView host (Firebase AI Logic + App Check + Credential Manager)
wrangler.toml                     # Cloudflare Workers Static Assets config
```

---

## Running Locally (Web)

ES Modules require an HTTP server rather than `file://`:

```bash
# Option 1: Node.js
npx serve web

# Option 2: Python 3
python3 -m http.server 8080 --directory web
```

Then open `http://localhost:8080` in any modern desktop or mobile browser.

---

## Deploying & Advertising on the Web (Cloudflare Pages + AdSense)

```bash
# Cloudflare Pages
npx wrangler pages deploy web --project-name aetheros-27

# Cloudflare Workers (Static Assets)
npx wrangler deploy
```

- **Google AdSense (Web Only):** Open **System Settings → About → Web Publishing & Google AdSense** inside Zenith OS on your live `https://` site, enter your Publisher ID (`ca-pub-XXXXXXXXXXXXXXXX`), and update `/web/ads.txt` with the same Publisher ID before deploying. AdSense is automatically blocked inside the bundled Android WebView (`appassets.androidplatform.net`).
- **Siri AI Assistant (Gemini):** Inside the Android app, Siri automatically uses **Firebase AI Logic (`Firebase.ai`) + Firebase App Check** with zero client API key required. On standalone web browsers, users can enter their own Gemini API key directly in Siri's header settings panel (stored locally in `localStorage` only and never hardcoded).

---

## Notes on Browser & Platform Capabilities

- **Cross-Origin Web Framing in Navigator**: External websites that send `X-Frame-Options` or `Content-Security-Policy: frame-ancestors` headers cannot be embedded inside a browser `<iframe>`. Navigator detects slow/blocked frames and provides a one-click **Open in External Browser ↗** action while preserving tabs and history.
- **Browser Notifications**: In-app toast and Notification Center logs always work offline; native OS browser alerts require user permission when clicking **Alerts** in Notification Center.
