import { ensureSeededFS, vfs, ROOT_IDS } from './core/fs.js';
import { ensureSeededNotes } from './apps/notes.js';
import { ensureSeededCalendar } from './apps/calendar.js';
import { ensureSeededBookmarks } from './apps/browser.js';
import { ensureSeededMail } from './apps/mail.js';
import { ensureSeededWhatsApp } from './apps/whatsapp.js';
import { ensureSeededMusic } from './apps/music.js';
import { ensureSeededWorkflows, runAutomationByTrigger } from './apps/shortcuts.js';
import { closeQuickLook, isQuickLookOpen } from './core/quicklook.js';
import { ensureSeededCommData } from './apps/comm-apps.js';
import { ensureSeededExtensions, applyActiveExtensions } from './core/extensions.js';
import { initClipboardMonitor } from './core/clipboard.js';
import { getEffectiveShortcuts, eventToCombo } from './core/shortcuts-registry.js';
import { sysState, initDiagnosticsCapture } from './core/state.js';
import { bus, OS_EVENTS } from './core/events.js';
import { services } from './core/services.js';
import {
  validateDatabaseIntegrity,
  cleanupAbandonedTempRecords,
  checkStorageQuota,
  recordDiagnosticEvent,
} from './core/storage.js';
import { runPlatformMigrations, ensureMissingLogicalFolders } from './core/migrations.js';
import { permissions } from './core/permissions.js';
import { dialogService } from './core/dialogs.js';
import { configureSystemApiHooks } from './core/system-api.js';
import { runtime, PLATFORM_VERSION } from './core/runtime.js';
import { wm } from './wm/window-manager.js';
import { getAppById, registerAllApps } from './apps/registry.js';
import { initMenuBar } from './shell/menubar.js';
import { initDock } from './shell/dock.js';
import { initDesktopAndOverlays } from './shell/overlays.js';
import { initWidgets, openWidgetStudio } from './shell/widgets.js';
import { cloudStore } from './core/cloud-store.js';
import { webFirebase } from './core/web-firebase.js';
import { syncEngine } from './core/sync-engine.js';
import { shareEngine } from './core/share-engine.js';
import { liveActivities } from './core/live-activities.js';
import { getSystemCapabilities, SYSTEM_CONTROL_DEFS } from './core/system-controls.js';
import { initWebAds } from './core/web-ads.js';

// Safe area inset bridge for Android WebView edge-to-edge
window.__setAetherSafeInsets = (top, bottom, left, right) => {
  const root = document.documentElement;
  root.style.setProperty('--safe-top', `${Math.max(0, top)}px`);
  root.style.setProperty('--safe-bottom', `${Math.max(0, bottom)}px`);
  root.style.setProperty('--safe-left', `${Math.max(0, left)}px`);
  root.style.setProperty('--safe-right', `${Math.max(0, right)}px`);
};

window.__setZenithGoogleAuth = (payload) => {
  sysState.setGoogleAccount(payload);
};

function registerCoreServices() {
  services.register({
    id: 'events',
    name: 'Event Bus',
    version: '2.0.0',
    description: 'Central typed pub/sub event bus with loop guards.',
    essential: true,
    dependencies: [],
    init: () => bus,
  });

  services.register({
    id: 'storage',
    name: 'IndexedDB Storage Layer',
    version: '4.0.0',
    description: 'Manages IndexedDB stores, quotas, and app storage namespaces.',
    essential: true,
    dependencies: ['events'],
    init: async () => {
      const integrity = await validateDatabaseIntegrity();
      if (!integrity.ok) {
        await recordDiagnosticEvent('storage_integrity_warning', integrity);
      }
      await cleanupAbandonedTempRecords();
      const quota = await checkStorageQuota();
      if (quota.nearLimit) {
        await recordDiagnosticEvent('storage_quota_warning', quota);
      }
      return { integrity, quota };
    },
  });

  services.register({
    id: 'migrations',
    name: 'Schema & FS Migrations',
    version: '2.0.0',
    description: 'Non-destructive schema evolution and checkpointed migrations.',
    essential: true,
    dependencies: ['storage'],
    init: async () => runPlatformMigrations({ fsRootIds: ROOT_IDS }),
  });

  services.register({
    id: 'settings',
    name: 'System Preferences',
    version: '2.0.0',
    description: 'Manages appearance, workspaces, focus, and adaptive UI.',
    essential: true,
    dependencies: ['storage', 'events'],
    init: () => {
      sysState.applyVisuals();
      return sysState;
    },
  });

  services.register({
    id: 'system-controls',
    name: 'Unified System Controls',
    version: '1.0.0',
    description: 'Capability-checked hardware & workspace toggles for Wi-Fi, Bluetooth, display, audio, and battery.',
    essential: false,
    dependencies: ['settings'],
    init: () => ({
      controls: SYSTEM_CONTROL_DEFS.length,
      capabilities: getSystemCapabilities(),
    }),
  });

  services.register({
    id: 'permissions',
    name: 'Permissions & Trust Manager',
    version: '1.0.0',
    description: 'Enforces per-app runtime capabilities and trust tiers.',
    essential: true,
    dependencies: ['storage', 'events'],
    init: async () => permissions.init(),
  });

  services.register({
    id: 'dialogs',
    name: 'System Dialog Service',
    version: '1.0.0',
    description: 'Unified modal confirmations, prompts, and file pickers.',
    essential: true,
    dependencies: ['events'],
    init: () => dialogService,
  });

  services.register({
    id: 'vfs',
    name: 'Virtual Filesystem',
    version: '2.5.0',
    description: 'Logical directory tree, file metadata, and version snapshots.',
    essential: true,
    dependencies: ['storage', 'migrations', 'events'],
    init: async () => {
      await ensureSeededFS();
      await ensureMissingLogicalFolders(ROOT_IDS);
      return vfs;
    },
  });

  services.register({
    id: 'notifications',
    name: 'Notification Service',
    version: '1.5.0',
    description: 'Notification Center persistence and Focus/DND routing.',
    essential: false,
    dependencies: ['storage', 'events'],
    init: async () => {
      await sysState.initNotifications();
      return { count: sysState.notifications.length };
    },
  });

  services.register({
    id: 'clipboard',
    name: 'Clipboard Service',
    version: '1.5.0',
    description: 'Cross-app clipboard capture with sensitive field protection.',
    essential: false,
    dependencies: ['storage', 'events'],
    init: () => {
      initClipboardMonitor();
      return { active: true };
    },
  });

  services.register({
    id: 'wm',
    name: 'Window Manager',
    version: '2.5.0',
    description: 'Window lifecycle, snapping, workspaces, and session persistence.',
    essential: true,
    dependencies: ['settings', 'events'],
    init: () => {
      wm.init();
      return wm;
    },
  });

  services.register({
    id: 'runtime',
    name: 'Application Runtime',
    version: '1.0.0',
    description: 'Validates manifests, isolates crashes, and tracks app instances.',
    essential: true,
    dependencies: ['storage', 'permissions', 'wm', 'vfs'],
    init: async ({ safeMode }) => {
      runtime.attachWindowManager(wm);
      configureSystemApiHooks({
        wm,
        resolveApp: getAppById,
        launchApp: async (appId, context) => {
          const def = await getAppById(appId);
          if (!def) return null;
          return wm.openAppWindow(def, context);
        },
      });
      const reg = await registerAllApps({ safeMode });
      return { registered: reg.length };
    },
  });

  services.register({
    id: 'extensions',
    name: 'Declarative Extensions Engine',
    version: '1.2.0',
    description: 'Applies declarative theme, widget, and command extensions.',
    essential: false,
    dependencies: ['storage', 'events', 'settings'],
    init: async () => {
      await ensureSeededExtensions();
      await applyActiveExtensions();
      return { active: true };
    },
  });

  services.register({
    id: 'sync',
    name: 'Zenith Universal Sync',
    version: '1.0.0',
    description: 'Reconciles user settings, VFS, Notes, Bookmarks, and encrypted vault across devices.',
    essential: false,
    dependencies: ['storage', 'settings', 'vfs', 'events'],
    init: async ({ safeMode }) => {
      if (safeMode) return { skipped: true };
      await syncEngine.init();
      return { status: syncEngine.status, deviceId: syncEngine.deviceId };
    },
  });

  services.register({
    id: 'share',
    name: 'Beam Share Transport',
    version: '1.0.0',
    description: 'WebRTC DataChannel, BroadcastChannel, and encrypted relay device-to-device sharing.',
    essential: false,
    dependencies: ['storage', 'vfs', 'events'],
    init: async ({ safeMode }) => {
      if (safeMode) return { skipped: true };
      await shareEngine.init();
      window.__zenithShareEngine = shareEngine;
      liveActivities.bindSystemHooks({ syncEngine, shareEngine });
      return { deviceId: shareEngine.localDeviceId };
    },
  });
}

function renderStartupRecoveryScreen(errors) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const root = document.getElementById('aether-root') || document.body;
  const panel = document.createElement('div');
  panel.style.cssText = 'position:fixed;inset:0;z-index:5000;background:rgba(10,14,24,0.92);backdrop-filter:blur(24px);display:flex;align-items:center;justify-content:center;padding:24px;color:#fff;';
  panel.innerHTML = `
    <div style="max-width:520px;width:100%;background:rgba(30,41,59,0.92);border:1px solid rgba(255,69,58,0.45);border-radius:20px;padding:24px;display:flex;flex-direction:column;gap:14px;">
      <h2 style="margin:0;font-size:20px;">Zenith OS Startup Recovery</h2>
      <p style="margin:0;font-size:13px;color:#cbd5e1;line-height:1.5;">
        An essential system service could not start normally. You can restart into Safe Recovery Mode (which skips optional services and third-party packages) or retry.
      </p>
      <div style="background:rgba(15,23,42,0.8);border-radius:12px;padding:12px;font-family:monospace;font-size:12px;max-height:180px;overflow:auto;">
        ${errors.map((e) => `<div><strong>${esc(e.name || e.id)}:</strong> ${esc(e.error)}</div>`).join('')}
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:flex-end;">
        <button class="btn btn-secondary" id="rec-retry">Retry Boot</button>
        <button class="btn btn-primary" id="rec-safemode">Restart in Safe Recovery Mode</button>
      </div>
    </div>
  `;
  root.appendChild(panel);
  panel.querySelector('#rec-retry').addEventListener('click', () => location.reload());
  panel.querySelector('#rec-safemode').addEventListener('click', () => {
    const u = new URL(location.href);
    u.searchParams.set('safemode', '1');
    location.href = u.toString();
  });
}

async function boot() {
  initDiagnosticsCapture();
  const safeMode = new URLSearchParams(location.search).get('safemode') === '1';

  if (typeof window.AetherNative?.getGoogleAuthState === 'function') {
    try {
      sysState.setGoogleAccount(window.AetherNative.getGoogleAuthState());
    } catch {}
  }

  cloudStore.initBridge();
  webFirebase.bindRuntime({ sysState, cloudStore });
  if (webFirebase.isAvailable()) {
    webFirebase.init().catch(() => {});
  }
  registerCoreServices();
  const bootReport = await services.initAll({ safeMode });
  if (!bootReport.ok) {
    const essentialFailures = bootReport.errors.filter((e) => e.essential);
    await recordDiagnosticEvent('boot_essential_failure', { errors: essentialFailures }).catch(() => {});
    renderStartupRecoveryScreen(essentialFailures);
    return;
  }

  // Expose read-only frozen OS platform status facade
  window.AetherOS = Object.freeze({
    version: PLATFORM_VERSION,
    safeMode,
    services: Object.freeze({
      list: () => services.list(),
      has: (id) => services.has(id),
    }),
    runtime: Object.freeze({
      listApps: () => runtime.listRegisteredApps(),
      getRunningInstances: () => runtime.getRunningInstances().map((i) => ({
        instanceId: i.instanceId,
        appId: i.appId,
        windowId: i.windowId,
        state: i.state,
      })),
    }),
  });

  // Non-essential built-in app data seeding runs safely without blocking shell startup
  await Promise.allSettled([
    ensureSeededNotes(),
    ensureSeededCalendar(),
    ensureSeededBookmarks(),
    ensureSeededMail(),
    ensureSeededWhatsApp(),
    ensureSeededMusic(),
    ensureSeededWorkflows(),
    ensureSeededCommData(),
  ]);

  bus.on('extensions:changed', async () => {
    sysState.applyVisuals();
    if (!safeMode) await applyActiveExtensions();
  });

  bus.on('prefs:changed', () => {
    if (!safeMode) applyActiveExtensions().catch(() => {});
  });

  bus.on('apps:installed-changed', async () => {
    await registerAllApps({ safeMode });
  });

  // Online / Offline connectivity listeners & Service Worker registration
  sysState.setOnlineStatus(typeof navigator !== 'undefined' ? navigator.onLine !== false : true);
  window.addEventListener('online', () => {
    sysState.setOnlineStatus(true);
    sysState.showToast('Back Online', 'Network connection restored.');
  });
  window.addEventListener('offline', () => {
    sysState.setOnlineStatus(false);
    sysState.showToast('Offline Mode Active', 'Local apps, files, notes, and IndexedDB storage remain available.');
  });
  if (
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator &&
    (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1') &&
    location.hostname !== 'appassets.androidplatform.net'
  ) {
    navigator.serviceWorker
      .register('./sw.js', { scope: './' })
      .then((reg) => {
        reg.addEventListener('updatefound', () => {
          const nw = reg.installing;
          if (!nw) return;
          nw.addEventListener('statechange', () => {
            if (nw.state === 'installed' && navigator.serviceWorker.controller) {
              sysState.showToast(
                'Zenith OS Update Ready',
                'Click here to reload and apply the updated offline shell.',
                null,
                null,
                () => {
                  nw.postMessage({ type: 'SKIP_WAITING' });
                  location.reload();
                }
              );
            }
          });
        });
      })
      .catch(() => {});
  }

  const overlays = initDesktopAndOverlays({ safeMode });
  const menuBar = initMenuBar({
    toggleOverlay: overlays.toggleOverlay,
    closeAllOverlays: overlays.closeAllOverlays,
    openWidgetStudio,
    openWelcomeWizard: overlays.openWelcomeWizard,
    safeMode,
  });
  initDock({ toggleOverlay: overlays.toggleOverlay });
  await initWidgets();

  bus.on('app:launch', async ({ appId, context } = {}) => {
    const appDef = await getAppById(appId);
    if (!appDef) {
      await recordDiagnosticEvent('launch_missing_app', { appId });
      sysState.showToast('Application Not Found', `Unable to locate "${appId}".`);
      return;
    }
    wm.openAppWindow(appDef, context);
  });

  if (safeMode) {
    sysState.showToast(
      'Safe Recovery Mode Active',
      'Optional services, extensions, and custom packages are paused. Use Settings or Developer Mode to inspect.'
    );
  } else if (bootReport.errors.length > 0) {
    sysState.showToast(
      'Degraded Startup Notice',
      `${bootReport.errors.length} optional service(s) reported an issue. Check Developer Mode for details.`,
      'devtools',
      { tab: 'services' }
    );
  }

  // Post-unlock Continuity & Safe Session Recovery runs automatically inside overlays.attemptUnlock()
  // (skipped in Safe Mode so broken sessions never loop)

  window.addEventListener('zenith-quicklook-open', (e) => {
    if (e?.detail?.appId) bus.emit('app:launch', e.detail);
  });

  if (!safeMode) {
    bus.on(OS_EVENTS.APP_LAUNCHED, (p) => {
      if (p?.appId && p.appId !== 'shortcuts') {
        runAutomationByTrigger('app_launch', { appId: p.appId }).catch(() => {});
      }
    });
    bus.on(OS_EVENTS.FILE_CREATED, (p) => {
      runAutomationByTrigger('file_created', { nodeId: p?.id, name: p?.name }).catch(() => {});
    });
    setInterval(() => {
      if (!sysState.prefs.lowPowerMode && !sysState.locked) {
        runAutomationByTrigger('foreground_interval', { tickAt: Date.now() }).catch(() => {});
      }
    }, 60000);
  }

  // Optional Web AdSense initialization (never loads inside Android WebView)
  initWebAds(sysState.prefs);

  // Lightweight Ambient Canvas Wallpaper Engine
  let ambientRaf = null;
  const ambientCanvas = document.getElementById('ambient-wallpaper-canvas');
  function stopAmbientCanvas() {
    if (ambientRaf) {
      cancelAnimationFrame(ambientRaf);
      ambientRaf = null;
    }
    if (ambientCanvas) {
      const ctx = ambientCanvas.getContext('2d');
      ctx?.clearRect(0, 0, ambientCanvas.width, ambientCanvas.height);
    }
  }
  function syncAmbientCanvas() {
    const p = sysState.prefs;
    const active = Boolean(p.ambientCanvasWallpaper && !p.lowPowerMode && !p.reducedMotion && !document.hidden);
    if (!ambientCanvas || !active) {
      stopAmbientCanvas();
      return;
    }
    if (ambientRaf) return;
    let t = 0;
    const draw = () => {
      const w = (ambientCanvas.width = Math.max(320, Math.floor(window.innerWidth / 2)));
      const h = (ambientCanvas.height = Math.max(200, Math.floor(window.innerHeight / 2)));
      const ctx = ambientCanvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, w, h);
      t += 0.008;
      const orbs = [
        { x: w * (0.28 + 0.14 * Math.sin(t)), y: h * (0.35 + 0.12 * Math.cos(t * 0.8)), r: w * 0.38, col: 'rgba(56, 189, 248, 0.24)' },
        { x: w * (0.72 + 0.12 * Math.cos(t * 0.7)), y: h * (0.58 + 0.14 * Math.sin(t * 0.9)), r: w * 0.42, col: 'rgba(139, 92, 246, 0.22)' },
        { x: w * (0.52 + 0.1 * Math.sin(t * 1.1)), y: h * (0.25 + 0.1 * Math.cos(t * 0.6)), r: w * 0.3, col: 'rgba(16, 185, 129, 0.16)' },
      ];
      for (const orb of orbs) {
        const g = ctx.createRadialGradient(orb.x, orb.y, 0, orb.x, orb.y, orb.r);
        g.addColorStop(0, orb.col);
        g.addColorStop(1, 'transparent');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      }
      ambientRaf = requestAnimationFrame(draw);
    };
    ambientRaf = requestAnimationFrame(draw);
  }
  syncAmbientCanvas();
  bus.on('prefs:changed', () => {
    syncAmbientCanvas();
    initWebAds(sysState.prefs);
  });
  document.addEventListener('visibilitychange', syncAmbientCanvas);

  // Global keyboard shortcuts driven by Shortcut Studio
  document.addEventListener('keydown', (e) => {
    if (sysState.locked) {
      if (e.key === 'Enter') overlays.attemptUnlock();
      return;
    }

    if (dialogService.hasOpenSystemDialog()) {
      return;
    }

    if (e.key === 'Escape') {
      if (closeQuickLook()) return;
      overlays.closeAllOverlays();
      menuBar.hideDropdown();
      return;
    }

    const target = e.target;
    const isTyping =
      Boolean(target) &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable);

    if (isTyping) {
      const lowerKey = e.key.toLowerCase();
      const allowInInput =
        (e.altKey && e.key === 'Tab') ||
        ((e.ctrlKey || e.metaKey) && (lowerKey === 'k' || e.code === 'Space'));
      if (!allowInInput) return;
    }

    // Alt+Tab Window Switcher HUD
    if (e.altKey && e.key === 'Tab') {
      e.preventDefault();
      overlays.cycleWindowSwitcher(e.shiftKey ? -1 : 1);
      return;
    }

    const combo = eventToCombo(e);
    const shortcuts = getEffectiveShortcuts();
    const matched = shortcuts.find((s) => s.combo === combo);
    if (matched) {
      const focused = wm.getFocusedWindow();
      switch (matched.action) {
        case 'overlay:spotlight':
        case 'command_center':
          e.preventDefault();
          overlays.toggleOverlay('spotlight');
          return;
        case 'overlay:mission-control':
        case 'mission_control':
          e.preventDefault();
          overlays.toggleOverlay('mission-control');
          return;
        case 'overlay:launchpad':
        case 'launchpad':
          e.preventDefault();
          overlays.toggleOverlay('launchpad');
          return;
        case 'overlay:quicknote':
          e.preventDefault();
          overlays.openQuickNote?.();
          return;
        case 'system:lock':
        case 'lock':
          e.preventDefault();
          bus.emit('system:lock');
          return;
        case 'win:close':
        case 'close_window':
          if (focused) {
            e.preventDefault();
            wm.close(focused.id);
          }
          return;
        case 'win:minimize':
        case 'minimize_window':
          if (focused) {
            e.preventDefault();
            wm.minimize(focused.id);
          }
          return;
        case 'win:maximize':
        case 'maximize_window':
          if (focused) {
            e.preventDefault();
            wm.toggleMaximize(focused.id);
          }
          return;
        case 'win:fullscreen':
        case 'fullscreen_window':
          if (focused) {
            e.preventDefault();
            wm.toggleFullscreen(focused.id);
          }
          return;
        case 'space_next':
        case 'space_prev': {
          const spaces = sysState.prefs.spaces;
          const idx = spaces.findIndex((s) => s.id === sysState.prefs.activeSpace);
          if (idx !== -1 && spaces.length > 1) {
            e.preventDefault();
            const delta = matched.action === 'space_next' ? 1 : -1;
            wm.switchSpace(spaces[(idx + delta + spaces.length) % spaces.length].id);
          }
          return;
        }
        case 'app:finder':
        case 'launch_finder':
          e.preventDefault();
          bus.emit('app:launch', { appId: 'finder' });
          return;
        case 'app:browser':
          e.preventDefault();
          bus.emit('app:launch', { appId: 'browser' });
          return;
        case 'app:terminal':
        case 'launch_terminal':
          e.preventDefault();
          bus.emit('app:launch', { appId: 'terminal' });
          return;
        case 'app:clipboard':
        case 'launch_clipboard':
          e.preventDefault();
          bus.emit('app:launch', { appId: 'clipboard' });
          return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      overlays.toggleOverlay('spotlight');
      return;
    }

    if (e.key === 'F3') {
      e.preventDefault();
      overlays.toggleOverlay('mission-control');
    }
  });

  document.addEventListener('keyup', (e) => {
    if (e.key === 'Alt') {
      overlays.commitWindowSwitcher();
    }
  });

  // Android hardware/gesture back button bridge
  window.__aetherHandleAndroidBack = () => {
    if (isQuickLookOpen()) {
      closeQuickLook();
      return true;
    }
    if (overlays.hasOpenOverlay()) {
      overlays.closeAllOverlays();
      return true;
    }
    const focused = wm.getFocusedWindow();
    if (focused) {
      wm.close(focused.id);
      return true;
    }
    return false;
  };
}

boot().catch((err) => {
  console.error('Zenith OS boot failure:', err);
  recordDiagnosticEvent('boot_unhandled_error', { message: err?.message || String(err) }).catch(() => {});
  renderStartupRecoveryScreen([{ id: 'boot', name: 'Boot Sequence', error: err?.message || String(err) }]);
});
