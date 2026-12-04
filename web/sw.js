const SW_VERSION = 'zenith-os-shell-v37.1.0';
const CACHE_PREFIX = 'zenith-os-shell-';
const LEGACY_CACHE_PREFIX = 'lumina-os-shell-';

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './css/tokens.css',
  './css/desktop.css',
  './css/windows.css',
  './css/apps.css',
  './assets/wallpapers/misty-peaks.jpg',
  './assets/wallpapers/prism-glass.jpg',
  './assets/wallpapers/amber-horizon.jpg',
  './assets/wallpapers/welcome-horizon.jpg',
  './assets/fonts/sacramento.ttf',
  './js/main.js',
  './js/shell/welcome-greetings.js',
  './js/wm/window-manager.js',
  './js/core/app-publisher.js',
  './js/core/clipboard.js',
  './js/core/cloud-store.js',
  './js/core/cloud-transport.js',
  './js/core/dialogs.js',
  './js/core/environments.js',
  './js/core/events.js',
  './js/core/extensions.js',
  './js/core/fs.js',
  './js/core/icons.js',
  './js/core/interconnect.js',
  './js/core/live-activities.js',
  './js/core/migrations.js',
  './js/core/permissions.js',
  './js/core/qr.js',
  './js/core/quicklook.js',
  './js/core/runtime.js',
  './js/core/search-index.js',
  './js/core/services.js',
  './js/core/settings-catalog.js',
  './js/core/share-engine.js',
  './js/core/shortcuts-registry.js',
  './js/core/state.js',
  './js/core/storage.js',
  './js/core/sync-engine.js',
  './js/core/system-api.js',
  './js/core/system-controls.js',
  './js/core/timeline.js',
  './js/core/universal-package.js',
  './js/core/weather-service.js',
  './js/core/web-ads.js',
  './js/core/web-firebase.js',
  './js/core/zip.js',
  './js/shell/dock.js',
  './js/shell/menubar.js',
  './js/shell/overlays.js',
  './js/shell/widgets.js',
  './js/apps/activity-monitor.js',
  './js/apps/app-store.js',
  './js/apps/assistant.js',
  './js/apps/browser.js',
  './js/apps/calculator.js',
  './js/apps/calendar.js',
  './js/apps/code-editor.js',
  './js/apps/comm-apps.js',
  './js/apps/creative-apps.js',
  './js/apps/creator-hub.js',
  './js/apps/finder.js',
  './js/apps/help-archive.js',
  './js/apps/mail.js',
  './js/apps/media-apps.js',
  './js/apps/mini-apps.js',
  './js/apps/music-studio.js',
  './js/apps/music.js',
  './js/apps/notes.js',
  './js/apps/office-apps.js',
  './js/apps/passwords.js',
  './js/apps/photos.js',
  './js/apps/preview.js',
  './js/apps/registry.js',
  './js/apps/settings.js',
  './js/apps/share.js',
  './js/apps/shortcuts.js',
  './js/apps/siri.js',
  './js/apps/sync.js',
  './js/apps/system-utils.js',
  './js/apps/terminal.js',
  './js/apps/textedit.js',
  './js/apps/utility-apps.js',
  './js/apps/whatsapp.js',
];

const NEVER_CACHE_HOSTS = [
  'accounts.google.com',
  'oauth2.googleapis.com',
  'firestore.googleapis.com',
  'identitytoolkit.googleapis.com',
  'securetoken.googleapis.com',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SW_VERSION).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ASSETS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => null)
        )
      );
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => (k.startsWith(CACHE_PREFIX) || k.startsWith(LEGACY_CACHE_PREFIX)) && k !== SW_VERSION)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  const type = event.data?.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (type === 'CLEAR_ALL_CACHES') {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Never intercept cross-origin APIs, auth endpoints, or external sites
  if (url.origin !== self.location.origin) return;
  if (NEVER_CACHE_HOSTS.includes(url.hostname)) return;
  if (url.pathname.includes('auth') || url.search.includes('token=')) return;

  // Navigation requests: network first with offline shell fallback
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((resp) => {
          if (resp && resp.ok) {
            const copy = resp.clone();
            caches.open(SW_VERSION).then((c) => c.put(request, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return cached || (await caches.match('./index.html'));
        })
    );
    return;
  }

  // Same-origin static assets: stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((resp) => {
          if (resp && resp.ok && resp.type === 'basic') {
            const copy = resp.clone();
            caches.open(SW_VERSION).then((c) => c.put(request, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => null);

      return cached || networkFetch || new Response('Offline resource unavailable', { status: 503 });
    })
  );
});
