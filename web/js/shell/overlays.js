import {
  sysState,
  WALLPAPERS,
  ACCENT_COLORS,
  LANGUAGE_CATALOG,
  REGION_CATALOG,
  getRegionalDefaults,
  CONTROL_CENTER_MODULE_DEFS,
  DEFAULT_CONTROL_CENTER_MODULES,
  formatFocusRemaining,
} from '../core/state.js';
import { bus } from '../core/events.js';
import { getAvailableApps, getAppById } from '../apps/registry.js';
import { wm, WORKSPACE_PRESETS } from '../wm/window-manager.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { STORES, dbGetAll, dbPut } from '../core/storage.js';
import { UI_ICONS, APP_ICONS } from '../core/icons.js';
import { toDateKey } from '../apps/calendar.js';
import { searchSystemIndex } from '../core/search-index.js';
import { WIDGET_TYPES, addWidget, openWidgetStudio, ensureStarterWidgets } from './widgets.js';
import { openHandoffSheet, closeInterconnectModals, hasInterconnectModal, pickFromApp } from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';
import { openQuickLook } from '../core/quicklook.js';
import { createWelcomeGreetingController, shouldUseReducedWelcomeMotion } from './welcome-greetings.js';
import {
  getSystemCapabilities,
  readSystemHardwareStatus,
  applySystemControlAction,
  openNativeDeviceSettings,
} from '../core/system-controls.js';

export function initDesktopAndOverlays({ safeMode = false } = {}) {
  const desktopIconsEl = document.getElementById('desktop-icons');
  const contextMenuEl = document.getElementById('context-menu');
  const ccEl = document.getElementById('control-center');
  const ncEl = document.getElementById('notification-center');
  const spotlightOverlay = document.getElementById('spotlight-overlay');
  const spotlightIcon = document.getElementById('spotlight-icon');
  const spotlightInput = document.getElementById('spotlight-input');
  const spotlightResults = document.getElementById('spotlight-results');
  const launchpadOverlay = document.getElementById('launchpad-overlay');
  const launchpadSearch = document.getElementById('launchpad-search');
  const launchpadCats = document.getElementById('launchpad-cats');
  const launchpadGrid = document.getElementById('launchpad-grid');
  const mcOverlay = document.getElementById('mission-control-overlay');
  const mcSpacesBar = document.getElementById('mc-spaces-bar');
  const mcGrid = document.getElementById('mc-windows-grid');
  const switcherHud = document.getElementById('switcher-hud');
  const quickShareOverlay = document.getElementById('quickshare-overlay');
  const quickShareBody = document.getElementById('quickshare-body');
  const quickNoteOverlay = document.getElementById('quicknote-overlay');
  const quickNoteBody = document.getElementById('quicknote-body');
  const welcomeOverlay = document.getElementById('welcome-overlay');
  const welcomeBody = document.getElementById('welcome-body');
  const lockScreen = document.getElementById('lock-screen');

  spotlightIcon.innerHTML = UI_ICONS.search;

  let selectedIconId = null;
  let spotlightFlatItems = [];
  let spotlightIndex = 0;
  let spotlightNavigatedByArrows = false;
  let activeLaunchpadCategory = 'All';

  // --- Desktop Draggable Icons ---
  async function renderDesktopIcons() {
    const apps = await getAvailableApps();
    const icons = sysState.prefs.desktopIcons;

    desktopIconsEl.innerHTML = icons
      .map((di) => {
        const app = apps.find((a) => a.id === di.appId);
        if (!app) return '';
        return `
          <div class="desktop-icon ${selectedIconId === di.id ? 'selected' : ''}" data-di="${di.id}" style="left:${di.x}px; top:${di.y}px;">
            <div class="desktop-icon-art">${app.icon}</div>
            <div class="desktop-icon-label">${escapeHtml(di.label)}</div>
          </div>`;
      })
      .join('');

    desktopIconsEl.querySelectorAll('.desktop-icon').forEach((el) => {
      const id = el.dataset.di;
      const item = icons.find((x) => x.id === id);

      el.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        selectedIconId = id;
        desktopIconsEl.querySelectorAll('.desktop-icon').forEach((n) => n.classList.toggle('selected', n === el));

        const startX = e.clientX;
        const startY = e.clientY;
        const origX = item.x;
        const origY = item.y;
        let moved = false;

        el.setPointerCapture(e.pointerId);

        const onMove = (ev) => {
          const dx = ev.clientX - startX;
          const dy = ev.clientY - startY;
          if (Math.hypot(dx, dy) > 6) {
            moved = true;
            el.classList.add('dragging');
            const desk = wm.getDesktopBounds();
            item.x = Math.max(6, Math.min(desk.width - 90, origX + dx));
            item.y = Math.max(6, Math.min(desk.height - 170, origY + dy));
            el.style.left = `${item.x}px`;
            el.style.top = `${item.y}px`;
          }
        };

        const onUp = () => {
          el.removeEventListener('pointermove', onMove);
          el.removeEventListener('pointerup', onUp);
          el.removeEventListener('pointercancel', onUp);
          el.classList.remove('dragging');
          if (moved) {
            sysState.save();
          } else if (e.pointerType === 'touch') {
            bus.emit('app:launch', { appId: item.appId });
          }
        };

        el.addEventListener('pointermove', onMove);
        el.addEventListener('pointerup', onUp);
        el.addEventListener('pointercancel', onUp);
      });

      el.addEventListener('dblclick', () => {
        bus.emit('app:launch', { appId: item.appId });
      });

      el.addEventListener('dragover', (e) => {
        if (e.dataTransfer?.types?.includes('text/zenith-node')) {
          e.preventDefault();
          el.classList.add('drag-over');
        }
      });
      el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
      el.addEventListener('drop', async (e) => {
        el.classList.remove('drag-over');
        const raw = e.dataTransfer?.getData('text/zenith-node');
        if (!raw) return;
        e.preventDefault();
        let nodeId = raw;
        try {
          const parsed = JSON.parse(raw);
          if (parsed?.id) nodeId = parsed.id;
        } catch {}
        if (!nodeId) return;
        const node = await vfs.getNode(nodeId);
        const context =
          item.appId === 'browser'
            ? { htmlPreviewNodeId: nodeId }
            : node?.type === 'folder'
            ? { folderId: nodeId }
            : { nodeId };
        bus.emit('app:launch', { appId: item.appId, context });
      });
    });
  }

  desktopIconsEl.addEventListener('click', (e) => {
    if (e.target === desktopIconsEl) {
      selectedIconId = null;
      desktopIconsEl.querySelectorAll('.desktop-icon').forEach((n) => n.classList.remove('selected'));
    }
  });

  // Desktop Context Menu
  desktopIconsEl.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    closeAllOverlays();
    const actions = [
      { label: 'New Files Window', fn: () => bus.emit('app:launch', { appId: 'finder' }) },
      {
        label: 'New Folder in Documents',
        fn: async () => {
          const name = await dialogService.prompt({
            title: 'New Folder in Documents',
            message: 'Enter a name for the new folder:',
            defaultValue: 'New Folder',
            placeholder: 'Folder name',
          });
          if (name && name.trim()) {
            await vfs.createFolder(ROOT_IDS.DOCUMENTS, name.trim());
            sysState.pushNotification('Files', `Created "${name.trim()}" in Documents.`, { appId: 'finder' });
          }
        },
      },
      { divider: true },
      { label: 'Open Widget Studio & Layouts...', fn: () => openWidgetStudio() },
      ...WIDGET_TYPES.slice(0, 4).map((wt) => ({
        label: `+ Quick Widget: ${wt.label}`,
        fn: () => addWidget(wt.type),
      })),
      { divider: true },
      { label: 'Change Wallpaper...', fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'wallpaper' } }) },
      { label: 'Automations Studio', fn: () => bus.emit('app:launch', { appId: 'shortcuts' }) },
      { label: 'Open Terminal', fn: () => bus.emit('app:launch', { appId: 'terminal' }) },
      { label: 'System Settings', fn: () => bus.emit('app:launch', { appId: 'settings' }) },
    ];

    contextMenuEl.innerHTML = actions
      .map((a, i) =>
        a.divider
          ? '<div class="menu-divider"></div>'
          : `<button class="menu-item" data-cidx="${i}"><span>${escapeHtml(a.label)}</span></button>`
      )
      .join('');
    contextMenuEl.style.left = `${Math.min(window.innerWidth - 230, e.clientX)}px`;
    contextMenuEl.style.top = `${Math.min(window.innerHeight - 360, Math.max(36, e.clientY))}px`;
    contextMenuEl.classList.remove('hidden');
    contextMenuEl.querySelectorAll('.menu-item').forEach((b) => {
      b.addEventListener('click', () => {
        contextMenuEl.classList.add('hidden');
        actions[Number(b.dataset.cidx)]?.fn();
      });
    });
  });

  // --- Control Center ---
  let ccCustomizeOpen = false;

  function renderControlCenter() {
    const p = sysState.prefs;
    const fp = p.focusProfile || {};
    const enabledModules = new Set(
      Array.isArray(p.controlCenterModules) && p.controlCenterModules.length
        ? p.controlCenterModules
        : DEFAULT_CONTROL_CENTER_MODULES
    );
    const caps = getSystemCapabilities();
    const notifPerm = caps.notificationPermission;
    const hasBluetoothApi = caps.hasWebBluetooth;
    const hasDisplayCapture = caps.hasDisplayCapture;
    const prevScroll = ccEl.scrollTop || 0;

    ccEl.innerHTML = `
      <div class="cc-sticky-header">
        <span style="font-size:12px;font-weight:700;letter-spacing:0.02em;color:var(--text-secondary);">Control Center</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-secondary" id="cc-customize-toggle" style="min-height:24px;padding:2px 8px;font-size:11px;">${ccCustomizeOpen ? 'Done' : 'Customize'}</button>
          <button class="btn btn-secondary" id="cc-open-settings" style="min-height:24px;padding:2px 8px;font-size:11px;">Settings</button>
        </div>
      </div>
      <div class="cc-scroll-slider-bar hidden" id="cc-scroll-slider-wrap">
        <span>Scroll</span>
        <input type="range" id="cc-scroll-slider" min="0" max="100" value="0" aria-label="Scroll Control Center contents" />
        <span id="cc-scroll-pct">0%</span>
      </div>
      ${
        ccCustomizeOpen
          ? `<div class="cc-card span-2" style="margin-bottom:10px;gap:6px;">
               <div style="font-size:11.5px;font-weight:700;">Visible Control Center Modules</div>
               <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;">
                 ${CONTROL_CENTER_MODULE_DEFS.map(
                   (m) => `
                   <label style="display:flex;align-items:center;gap:6px;font-size:11px;cursor:pointer;">
                     <input type="checkbox" class="cc-mod-chk" data-mod="${m.id}" ${enabledModules.has(m.id) ? 'checked' : ''} />
                     <span>${escapeHtml(m.label)}</span>
                   </label>`
                 ).join('')}
               </div>
             </div>`
          : ''
      }
      <div class="cc-grid">
        ${
          enabledModules.has('network')
            ? `<div class="cc-card">
                 <button class="cc-toggle-btn ${p.wifi && caps.hostOnline ? 'active' : ''}" id="cc-wifi" title="Open Network & Wi-Fi settings">
                   <span class="cc-circle-icon">W</span>
                   <div>
                     <div class="cc-toggle-title">Wi-Fi / Net</div>
                     <div class="cc-toggle-sub">${caps.hostOnline && p.wifi ? escapeHtml(caps.connectionLabel) : 'Workspace Offline'}</div>
                   </div>
                 </button>
                 <button class="cc-toggle-btn ${p.bluetooth && (hasBluetoothApi || caps.hasNativeBluetoothSettings) ? 'active' : ''}" id="cc-bt" title="Open Bluetooth & Device settings">
                   <span class="cc-circle-icon">B</span>
                   <div>
                     <div class="cc-toggle-title">Bluetooth</div>
                     <div class="cc-toggle-sub">${caps.hasNativeBluetoothSettings ? 'Android Settings' : hasBluetoothApi ? (p.bluetooth ? 'Web BT Ready' : 'Off') : 'Unavailable'}</div>
                   </div>
                 </button>
                 ${
                   caps.hasNativeWifiSettings || caps.hasNativeBluetoothSettings
                     ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:2px;">
                          ${caps.hasNativeWifiSettings ? '<button class="btn btn-secondary" id="cc-native-wifi" style="min-height:22px;padding:1px 7px;font-size:10px;">Device Wi-Fi</button>' : ''}
                          ${caps.hasNativeBluetoothSettings ? '<button class="btn btn-secondary" id="cc-native-bt" style="min-height:22px;padding:1px 7px;font-size:10px;">Device BT</button>' : ''}
                        </div>`
                     : ''
                 }
               </div>`
            : ''
        }
        ${
          enabledModules.has('appearance')
            ? `<div class="cc-card">
                 <button class="cc-toggle-btn ${p.theme === 'dark' || p.theme === 'auto' ? 'active' : ''}" id="cc-theme">
                   <span class="cc-circle-icon">${p.theme === 'light' ? '☀' : p.theme === 'auto' ? '◐' : '☾'}</span>
                   <div>
                     <div class="cc-toggle-title">Appearance</div>
                     <div class="cc-toggle-sub">${p.theme === 'auto' ? 'Auto (System)' : p.theme === 'light' ? 'Light' : 'Dark'}</div>
                   </div>
                 </button>
                 <button class="cc-toggle-btn ${p.dnd ? 'active' : ''}" id="cc-dnd">
                   <span class="cc-circle-icon">◎</span>
                   <div>
                     <div class="cc-toggle-title">Do Not Disturb</div>
                     <div class="cc-toggle-sub">${p.dnd ? 'OS Alerts Silenced' : 'Alerts On'}</div>
                   </div>
                 </button>
               </div>`
            : ''
        }
        ${
          enabledModules.has('focus')
            ? `<div class="cc-card span-2">
                 <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                   <div>
                     <div class="cc-toggle-title">Focus Mode (${escapeHtml(fp.name || 'Deep Work')})</div>
                     <div class="cc-toggle-sub" id="cc-focus-sub">${
                       fp.active
                         ? `Active${fp.until ? ` · ${formatFocusRemaining(fp.until)} left` : ''} — Distractions paused`
                         : 'Launch timed focus workspace & silence alerts'
                     }</div>
                   </div>
                   <button class="btn ${fp.active ? 'btn-danger' : 'btn-primary'}" id="cc-focus-toggle">${fp.active ? 'Stop' : 'Start'}</button>
                 </div>
                 ${
                   !fp.active
                     ? `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:4px;align-items:center;">
                          <span style="font-size:10.5px;color:var(--text-muted);">Quick Start:</span>
                          ${[15, 25, 45].map((m) => `<button class="btn btn-secondary cc-focus-dur" data-mins="${m}" style="font-size:10.5px;min-height:22px;padding:1px 8px;">${m}m</button>`).join('')}
                        </div>`
                     : ''
                 }
                 <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
                   <button class="btn ${p.lowPowerMode ? 'btn-primary' : 'btn-secondary'}" id="cc-low-power" style="font-size:11px;min-height:26px;">Low-Power: ${p.lowPowerMode ? 'On' : 'Off'}</button>
                   <button class="btn ${p.highContrast ? 'btn-primary' : 'btn-secondary'}" id="cc-contrast" style="font-size:11px;min-height:26px;">Contrast: ${p.highContrast ? 'High' : 'Standard'}</button>
                   <button class="btn ${p.reducedMotion ? 'btn-primary' : 'btn-secondary'}" id="cc-motion" style="font-size:11px;min-height:26px;">Motion: ${p.reducedMotion ? 'Reduced' : 'Full'}</button>
                   <button class="btn ${p.stageManagerEnabled ? 'btn-primary' : 'btn-secondary'}" id="cc-stage-btn" style="font-size:11px;min-height:26px;">Stage Manager: ${p.stageManagerEnabled ? 'On' : 'Off'}</button>
                   <button class="btn btn-secondary" id="cc-widgets-btn" style="font-size:11px;min-height:26px;">Widget Studio</button>
                 </div>
               </div>`
            : ''
        }
        ${
          enabledModules.has('brightness')
            ? `<div class="cc-card span-2 cc-slider-row">
                 <div class="cc-slider-head"><span>Workspace Brightness</span><span id="cc-bright-val">${p.brightness}%</span></div>
                 <input type="range" class="cc-range" min="35" max="100" value="${p.brightness}" id="cc-bright" />
               </div>`
            : ''
        }
        ${
          enabledModules.has('volume')
            ? `<div class="cc-card span-2 cc-slider-row">
                 <div class="cc-slider-head"><span>App Sound Output</span><span id="cc-vol-val">${p.volume}%</span></div>
                 <input type="range" class="cc-range" min="0" max="100" value="${p.volume}" id="cc-vol" />
               </div>`
            : ''
        }
        ${
          enabledModules.has('accent_dock')
            ? `<div class="cc-card span-2">
                 <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; flex-wrap:wrap;">
                   <span style="font-size:12px; font-weight:600;">Accent & Dock</span>
                   <div style="display:flex; gap:5px;">
                     <button class="btn btn-secondary" id="cc-dock-pos" style="padding:2px 8px; min-height:22px; font-size:11px;">Pos: ${(p.dockPosition || 'bottom').replace(/^\w/, (c) => c.toUpperCase())}</button>
                     <button class="btn ${p.dockAutoHide ? 'btn-primary' : 'btn-secondary'}" id="cc-dock-hide" style="padding:2px 8px; min-height:22px; font-size:11px;">Dock: ${p.dockAutoHide ? 'Auto-Hide' : 'Pinned'}</button>
                   </div>
                 </div>
                 <div class="swatch-row">
                   ${ACCENT_COLORS.map((c) => `<button class="accent-swatch ${p.accentColor === c.hex ? 'active' : ''}" style="background:${c.hex}" data-cc-accent="${c.hex}" title="${c.name}"></button>`).join('')}
                 </div>
               </div>`
            : ''
        }
        ${
          enabledModules.has('spaces_wall')
            ? `<div class="cc-card span-2">
                 <div style="font-size:12px; font-weight:600;">Quick Wallpaper & Workspaces</div>
                 <div class="cc-wallpaper-strip">
                   ${WALLPAPERS.slice(0, 3)
                     .map(
                       (w) => `
                     <button class="cc-wall-thumb ${!p.customWallpaper && p.wallpaperId === w.id ? 'active' : ''}" style="background-image:url('${w.src}')" data-cc-wall="${w.id}" title="${w.name}"></button>`
                     )
                     .join('')}
                 </div>
                 <div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:4px;">
                   ${p.spaces
                     .map(
                       (s) => `<button class="btn ${s.id === p.activeSpace ? 'btn-primary' : 'btn-secondary'}" data-cc-space="${s.id}" style="padding:2px 8px; min-height:24px; font-size:11px;">${escapeHtml(s.name)}</button>`
                     )
                     .join('')}
                 </div>
               </div>`
            : ''
        }
        ${
          enabledModules.has('device_telemetry')
            ? `<div class="cc-card span-2" style="font-size:11px; color:var(--text-secondary);">
                 <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                   <span>Viewport: ${window.innerWidth}×${window.innerHeight}</span>
                   <span id="cc-battery-stat">Battery: Unavailable in browser</span>
                   <span>Alerts: ${escapeHtml(notifPerm)}</span>
                 </div>
               </div>`
            : ''
        }
      </div>
    `;

    const sliderWrap = ccEl.querySelector('#cc-scroll-slider-wrap');
    const scrollSlider = ccEl.querySelector('#cc-scroll-slider');
    const scrollPct = ccEl.querySelector('#cc-scroll-pct');
    const syncScrollSlider = () => {
      const maxScroll = Math.max(0, ccEl.scrollHeight - ccEl.clientHeight);
      if (!sliderWrap || !scrollSlider || !scrollPct) return;
      if (maxScroll <= 8) {
        sliderWrap.classList.add('hidden');
        return;
      }
      sliderWrap.classList.remove('hidden');
      const pct = Math.min(100, Math.max(0, Math.round((ccEl.scrollTop / maxScroll) * 100)));
      scrollSlider.value = String(pct);
      scrollPct.textContent = `${pct}%`;
    };
    ccEl.scrollTop = prevScroll;
    requestAnimationFrame(syncScrollSlider);
    ccEl.onscroll = syncScrollSlider;
    scrollSlider?.addEventListener('input', (e) => {
      const maxScroll = Math.max(0, ccEl.scrollHeight - ccEl.clientHeight);
      const pct = Number(e.target.value) || 0;
      ccEl.scrollTop = (maxScroll * pct) / 100;
      if (scrollPct) scrollPct.textContent = `${pct}%`;
    });

    if (enabledModules.has('device_telemetry')) {
      readSystemHardwareStatus().then((hw) => {
        const el = ccEl.querySelector('#cc-battery-stat');
        if (el) {
          el.textContent = hw.batteryAvailable
            ? `Battery: ${hw.batteryLevel}%${hw.batteryCharging ? ' ⚡' : ''}`
            : 'Battery: Unavailable in browser';
        }
      }).catch(() => {});
    }

    ccEl.querySelector('#cc-customize-toggle')?.addEventListener('click', () => {
      ccCustomizeOpen = !ccCustomizeOpen;
      renderControlCenter();
    });
    ccEl.querySelector('#cc-open-settings')?.addEventListener('click', () => {
      closeAllOverlays();
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'menubar' } });
    });
    ccEl.querySelectorAll('.cc-mod-chk').forEach((chk) =>
      chk.addEventListener('change', () => {
        const next = [];
        ccEl.querySelectorAll('.cc-mod-chk').forEach((box) => {
          if (box.checked) next.push(box.dataset.mod);
        });
        if (next.length === 0) {
          chk.checked = true;
          sysState.showToast('Control Center', 'Keep at least one Control Center module active.');
          return;
        }
        sysState.updatePref({ controlCenterModules: next });
        renderControlCenter();
      })
    );

    ccEl.querySelector('#cc-wifi')?.addEventListener('click', () => {
      closeAllOverlays();
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'network' } });
    });
    ccEl.querySelector('#cc-bt')?.addEventListener('click', () => {
      closeAllOverlays();
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'bluetooth' } });
    });
    ccEl.querySelector('#cc-native-wifi')?.addEventListener('click', () => {
      const res = openNativeDeviceSettings('wifi');
      if (!res.ok) sysState.showToast('Wi-Fi Settings', res.message);
    });
    ccEl.querySelector('#cc-native-bt')?.addEventListener('click', () => {
      const res = openNativeDeviceSettings('bluetooth');
      if (!res.ok) sysState.showToast('Bluetooth Settings', res.message);
    });
    ccEl.querySelector('#cc-theme')?.addEventListener('click', () => {
      applySystemControlAction('theme', null, { state: sysState });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-dnd')?.addEventListener('click', () => {
      applySystemControlAction('dnd', null, { state: sysState });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-focus-toggle')?.addEventListener('click', () => {
      const cur = sysState.prefs.focusProfile || {};
      if (cur.active) {
        const prev = cur.previousSpace;
        sysState.stopFocusMode();
        if (prev && prev !== sysState.prefs.activeSpace && sysState.prefs.spaces.some((s) => s.id === prev)) {
          wm.switchSpace(prev);
        }
      } else {
        sysState.startFocusMode({ durationMinutes: 25 });
        if (cur.targetSpace && sysState.prefs.spaces.some((s) => s.id === cur.targetSpace)) {
          wm.switchSpace(cur.targetSpace);
          (cur.apps || []).forEach((aid) => bus.emit('app:launch', { appId: aid }));
        }
      }
      renderControlCenter();
    });
    ccEl.querySelectorAll('.cc-focus-dur').forEach((btn) =>
      btn.addEventListener('click', () => {
        const cur = sysState.prefs.focusProfile || {};
        sysState.startFocusMode({ durationMinutes: Number(btn.dataset.mins) || 25 });
        if (cur.targetSpace && sysState.prefs.spaces.some((s) => s.id === cur.targetSpace)) {
          wm.switchSpace(cur.targetSpace);
          (cur.apps || []).forEach((aid) => bus.emit('app:launch', { appId: aid }));
        }
        renderControlCenter();
      })
    );
    ccEl.querySelector('#cc-low-power')?.addEventListener('click', () => {
      applySystemControlAction('lowPowerMode', null, { state: sysState });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-contrast')?.addEventListener('click', () => {
      applySystemControlAction('highContrast', null, { state: sysState });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-motion')?.addEventListener('click', () => {
      applySystemControlAction('reducedMotion', null, { state: sysState });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-stage-btn')?.addEventListener('click', () => {
      applySystemControlAction('stageManagerEnabled', null, { state: sysState });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-widgets-btn')?.addEventListener('click', () => {
      closeAllOverlays();
      openWidgetStudio();
    });
    ccEl.querySelector('#cc-dock-pos')?.addEventListener('click', () => {
      const order = ['bottom', 'left', 'right'];
      const cur = sysState.prefs.dockPosition || 'bottom';
      const next = order[(order.indexOf(cur) + 1) % order.length];
      sysState.updatePref({ dockPosition: next });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-dock-hide')?.addEventListener('click', () => {
      sysState.updatePref({ dockAutoHide: !sysState.prefs.dockAutoHide });
      renderControlCenter();
    });
    ccEl.querySelector('#cc-bright')?.addEventListener('input', (e) => {
      applySystemControlAction('brightness', Number(e.target.value), { state: sysState });
      const valEl = ccEl.querySelector('#cc-bright-val');
      if (valEl) valEl.textContent = `${e.target.value}%`;
    });
    ccEl.querySelector('#cc-vol')?.addEventListener('input', (e) => {
      applySystemControlAction('volume', Number(e.target.value), { state: sysState });
      const valEl = ccEl.querySelector('#cc-vol-val');
      if (valEl) valEl.textContent = `${e.target.value}%`;
    });
    ccEl.querySelectorAll('[data-cc-accent]').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.updatePref({ accentColor: b.dataset.ccAccent });
        renderControlCenter();
      })
    );
    ccEl.querySelectorAll('[data-cc-wall]').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.updatePref({ wallpaperId: b.dataset.ccWall, customWallpaper: null });
        renderControlCenter();
      })
    );
    ccEl.querySelectorAll('[data-cc-space]').forEach((b) =>
      b.addEventListener('click', () => {
        wm.switchSpace(Number(b.dataset.ccSpace));
        renderControlCenter();
      })
    );
  }

  // --- Notification Center ---
  async function renderNotificationCenter() {
    await sysState.markAllRead();
    const todayKey = toDateKey(new Date());
    const calItems = (await dbGetAll(STORES.CALENDAR))
      .filter((c) => c.date >= todayKey)
      .sort((a, b) => a.date.localeCompare(b.date));
    const rems = (await dbGetAll(STORES.REMINDERS)).filter((r) => !r.completed).slice(0, 3);
    const now = new Date();
    const notifs = sysState.notifications;
    const perm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';

    ncEl.innerHTML = `
      <div class="nc-widget-card">
        <div style="font-size:11.5px; font-weight:700; color:var(--accent); text-transform:uppercase;">
          ${now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
        </div>
        <div style="margin-top:8px; display:flex; flex-direction:column; gap:5px;">
          ${
            calItems.length === 0 && rems.length === 0
              ? '<div style="font-size:12.5px; color:var(--text-secondary);">No upcoming events or reminders.</div>'
              : calItems
                  .slice(0, 3)
                  .map(
                    (c) => `
                  <div style="font-size:12.5px; display:flex; justify-content:space-between; gap:6px;">
                    <span>• ${escapeHtml(c.title)}</span>
                    <span style="color:var(--text-muted);">${c.date === todayKey ? 'Today' : c.date.slice(5)} ${escapeHtml(c.time || '')}</span>
                  </div>`
                  )
                  .join('') +
                rems
                  .map(
                    (r) => `
                  <div style="font-size:12px; display:flex; justify-content:space-between; gap:6px; color:var(--text-secondary);">
                    <span>○ ${escapeHtml(r.title)}</span>
                    <span style="color:var(--text-muted);">${escapeHtml(r.dueDate || 'Reminder')}</span>
                  </div>`
                  )
                  .join('')
          }
        </div>
        <div style="display:flex; gap:6px; margin-top:10px;">
          <button class="btn btn-secondary" id="nc-open-cal" style="flex:1;">Calendar</button>
          <button class="btn btn-secondary" id="nc-open-rem" style="flex:1;">Reminders</button>
          ${
            perm === 'default'
              ? `<button class="btn btn-primary" id="nc-req-perm" title="Enable optional browser alerts">Alerts</button>`
              : ''
          }
        </div>
      </div>
      <div class="nc-header">
        <span>Notifications (${notifs.length})</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-secondary" id="nc-notif-settings" style="padding:3px 9px; min-height:24px; font-size:11px;">Settings</button>
          <button class="btn btn-secondary" id="nc-clear" style="padding:3px 9px; min-height:24px; font-size:11px;" ${notifs.length ? '' : 'disabled'}>Clear All</button>
        </div>
      </div>
      <div class="nc-list">
        ${
          notifs.length === 0
            ? '<div style="font-size:12.5px; color:var(--text-secondary); padding:8px 2px;">You are all caught up.</div>'
            : (() => {
                const grouped = new Map();
                for (const n of notifs) {
                  const key = n.appId || 'system';
                  if (!grouped.has(key)) grouped.set(key, []);
                  grouped.get(key).push(n);
                }
                return [...grouped.entries()]
                  .map(([grpKey, grpItems]) => {
                    const grpLabel = grpKey === 'system' ? 'System' : grpKey.charAt(0).toUpperCase() + grpKey.slice(1);
                    const grpIcon = APP_ICONS[grpKey] || APP_ICONS.settings || '';
                    return `
                      <div class="nc-app-group">
                        <div class="nc-group-header">
                          <div class="nc-group-title">
                            <span class="nc-group-icon">${grpIcon}</span>
                            <span>${escapeHtml(grpLabel)} (${grpItems.length})</span>
                          </div>
                          <button class="btn btn-secondary nc-clear-group" data-ngrp="${escapeHtml(grpKey)}" style="padding:1px 7px;min-height:20px;font-size:10.5px;">Clear</button>
                        </div>
                        ${grpItems
                          .map(
                            (n) => `
                          <div class="nc-item ${n.appId ? 'clickable' : ''}" data-n-app="${escapeHtml(n.appId || '')}" data-nid="${n.id}" style="${n.appId ? 'cursor:pointer;' : ''}">
                            <div style="flex:1; min-width:0;">
                              <div class="nc-item-title">${escapeHtml(n.title)}</div>
                              <div class="nc-item-body">${escapeHtml(n.body)}</div>
                              <div style="display:flex;align-items:center;gap:8px;margin-top:3px;">
                                <span class="nc-item-time">${escapeHtml(n.time)}</span>
                                ${n.actionLabel && n.appId ? `<span style="font-size:10.5px;font-weight:700;color:var(--accent);">${escapeHtml(n.actionLabel)} →</span>` : ''}
                              </div>
                            </div>
                            <button class="btn btn-secondary nc-dismiss" data-nid="${n.id}" style="padding:2px 7px; min-height:22px; align-self:flex-start;" title="Dismiss">×</button>
                          </div>`
                          )
                          .join('')}
                      </div>`;
                  })
                  .join('');
              })()
        }
      </div>
    `;

    ncEl.querySelector('#nc-open-cal').addEventListener('click', () => {
      closeAllOverlays();
      bus.emit('app:launch', { appId: 'calendar' });
    });
    ncEl.querySelector('#nc-open-rem').addEventListener('click', () => {
      closeAllOverlays();
      bus.emit('app:launch', { appId: 'reminders' });
    });
    ncEl.querySelector('#nc-notif-settings')?.addEventListener('click', () => {
      closeAllOverlays();
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'notifications' } });
    });
    ncEl.querySelector('#nc-req-perm')?.addEventListener('click', async () => {
      try {
        const res = await Notification.requestPermission();
        sysState.updatePref({ browserNotifications: res === 'granted' });
        renderNotificationCenter();
      } catch {}
    });
    ncEl.querySelector('#nc-clear').addEventListener('click', async () => {
      await sysState.clearNotifications();
      renderNotificationCenter();
    });
    ncEl.querySelectorAll('.nc-clear-group').forEach((b) =>
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        const grp = b.dataset.ngrp;
        const targets = notifs.filter((n) => (n.appId || 'system') === grp);
        for (const t of targets) await sysState.dismissNotification(t.id);
        renderNotificationCenter();
      })
    );
    ncEl.querySelectorAll('.nc-dismiss').forEach((b) =>
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        await sysState.dismissNotification(b.dataset.nid);
        renderNotificationCenter();
      })
    );
    ncEl.querySelectorAll('.nc-item[data-n-app]').forEach((card) =>
      card.addEventListener('click', () => {
        const n = notifs.find((x) => x.id === card.dataset.nid);
        if (n?.appId) {
          closeAllOverlays();
          bus.emit('app:launch', { appId: n.appId, context: n.context || null });
        }
      })
    );
  }

  // --- Command Center (Spotlight Upgrade) ---
  async function renderSpotlightResults(query) {
    const groups = await searchSystemIndex(query);
    spotlightFlatItems = [];
    let html = '';

    if (!query.trim()) {
      html += `<div style="padding:6px 12px 4px; font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase;">Command Center — Search apps, files, contacts, settings, commands, math, or unit conversions</div>`;
    }

    for (const grp of groups) {
      html += `
        <div style="padding:8px 12px 3px; font-size:11px; font-weight:700; color:var(--accent); text-transform:uppercase; display:flex; justify-content:space-between; align-items:center;">
          <span>${escapeHtml(grp.category)}</span>
          ${grp.clearableHistory ? `<button type="button" id="spotlight-clear-hist" style="border:none;background:transparent;color:var(--text-muted);font-size:10.5px;cursor:pointer;text-transform:none;">Clear</button>` : ''}
        </div>`;
      for (const item of grp.items) {
        const idx = spotlightFlatItems.length;
        spotlightFlatItems.push(item);
        const isNodeFile = item.node && item.node.type === 'file';
        html += `
          <div class="spotlight-row ${idx === spotlightIndex ? 'selected' : ''}" data-sidx="${idx}" role="button" tabindex="0">
            <span class="spotlight-row-icon">${item.icon}</span>
            <div class="spotlight-row-meta">
              <div class="spotlight-row-title">${escapeHtml(item.title)}</div>
              <div class="spotlight-row-sub">${escapeHtml(item.sub)}</div>
            </div>
            ${
              item.node
                ? `<div style="display:flex;gap:4px;flex-shrink:0;">
                     <button type="button" class="btn btn-secondary spotlight-act-ql" data-sidx="${idx}" style="padding:2px 8px;min-height:24px;font-size:10.5px;">Quick Look</button>
                     ${isNodeFile ? `<button type="button" class="btn btn-secondary spotlight-act-ow" data-sidx="${idx}" style="padding:2px 8px;min-height:24px;font-size:10.5px;">Open With</button>` : ''}
                     <button type="button" class="btn btn-secondary spotlight-act-rev" data-sidx="${idx}" style="padding:2px 8px;min-height:24px;font-size:10.5px;">Reveal</button>
                   </div>`
                : ''
            }
          </div>`;
      }
    }

    if (spotlightFlatItems.length === 0) {
      html = '<div style="padding:18px; text-align:center; color:var(--text-secondary);">No matching apps, commands, files, or results.</div>';
    } else if (spotlightIndex >= spotlightFlatItems.length) {
      spotlightIndex = 0;
    }

    spotlightResults.innerHTML = html;
    spotlightResults.querySelector('#spotlight-clear-hist')?.addEventListener('click', (e) => {
      e.stopPropagation();
      sysState.clearCommandHistory();
      renderSpotlightResults(spotlightInput.value);
    });
    spotlightResults.querySelectorAll('.spotlight-act-ql').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const chosen = spotlightFlatItems[Number(b.dataset.sidx)];
        if (chosen?.node) {
          closeAllOverlays();
          openQuickLook({ node: chosen.node });
        }
      })
    );
    spotlightResults.querySelectorAll('.spotlight-act-ow').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const chosen = spotlightFlatItems[Number(b.dataset.sidx)];
        if (chosen?.node) {
          closeAllOverlays();
          openHandoffSheet({ sourceApp: 'spotlight', nodeId: chosen.node.id, title: chosen.node.name });
        }
      })
    );
    spotlightResults.querySelectorAll('.spotlight-act-rev').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const chosen = spotlightFlatItems[Number(b.dataset.sidx)];
        if (chosen?.node) {
          closeAllOverlays();
          const folderId = chosen.node.type === 'folder' ? chosen.node.id : chosen.node.parentId || ROOT_IDS.DOCUMENTS;
          bus.emit('app:launch', { appId: 'finder', context: { folderId } });
        }
      })
    );
    spotlightResults.querySelectorAll('.spotlight-row').forEach((btn) => {
      btn.addEventListener('click', () => {
        const chosen = spotlightFlatItems[Number(btn.dataset.sidx)];
        if (!chosen) return;
        if (chosen.fillQuery) {
          spotlightInput.value = chosen.fillQuery;
          spotlightIndex = 0;
          renderSpotlightResults(chosen.fillQuery);
          spotlightInput.focus();
          return;
        }
        if (spotlightInput.value.trim()) sysState.pushCommandHistory(spotlightInput.value);
        closeAllOverlays();
        chosen.action();
      });
    });
  }

  function updateSpotlightHighlight() {
    spotlightResults.querySelectorAll('.spotlight-row').forEach((row) => {
      const active = Number(row.dataset.sidx) === spotlightIndex;
      row.classList.toggle('selected', active);
      if (active) row.scrollIntoView({ block: 'nearest' });
    });
  }

  spotlightInput.addEventListener('input', () => {
    spotlightIndex = 0;
    spotlightNavigatedByArrows = false;
    renderSpotlightResults(spotlightInput.value);
  });
  spotlightInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (spotlightFlatItems.length) {
        spotlightNavigatedByArrows = true;
        spotlightIndex = (spotlightIndex + 1) % spotlightFlatItems.length;
        updateSpotlightHighlight();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (spotlightFlatItems.length) {
        spotlightNavigatedByArrows = true;
        spotlightIndex = (spotlightIndex - 1 + spotlightFlatItems.length) % spotlightFlatItems.length;
        updateSpotlightHighlight();
      }
    } else if (e.code === 'Space' && (e.altKey || (spotlightNavigatedByArrows && spotlightFlatItems[spotlightIndex]?.node))) {
      const chosen = spotlightFlatItems[spotlightIndex];
      if (chosen?.node) {
        e.preventDefault();
        closeAllOverlays();
        openQuickLook({ node: chosen.node });
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = spotlightFlatItems[spotlightIndex];
      if (!chosen) return;
      if (chosen.fillQuery) {
        spotlightInput.value = chosen.fillQuery;
        spotlightIndex = 0;
        spotlightNavigatedByArrows = false;
        renderSpotlightResults(chosen.fillQuery);
        return;
      }
      if (spotlightInput.value.trim()) sysState.pushCommandHistory(spotlightInput.value);
      closeAllOverlays();
      chosen.action();
    }
  });
  spotlightOverlay.addEventListener('click', (e) => {
    if (e.target === spotlightOverlay) closeAllOverlays();
  });

  // --- Launchpad (Categories, Search, Pin to Dock, Add to Desktop) ---
  async function renderLaunchpad(query = '') {
    const apps = await getAvailableApps();
    const cats = ['All', 'System', 'Communication', 'Productivity', 'Media & Creative', 'Utilities'];
    if (launchpadCats) {
      launchpadCats.innerHTML = cats
        .map((c) => `<button class="launchpad-cat-pill ${c === activeLaunchpadCategory ? 'active' : ''}" data-lp-cat="${c}">${c}</button>`)
        .join('');
      launchpadCats.querySelectorAll('[data-lp-cat]').forEach((b) =>
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          activeLaunchpadCategory = b.dataset.lpCat;
          renderLaunchpad(launchpadSearch.value);
        })
      );
    }

    const q = query.trim().toLowerCase();
    const pinnedSet = new Set(sysState.prefs.pinnedDockIds || []);
    const filtered = apps.filter((a) => {
      const catMatch = activeLaunchpadCategory === 'All' || (a.category || 'Utilities') === activeLaunchpadCategory;
      const textMatch = !q || a.name.toLowerCase().includes(q) || a.id.toLowerCase().includes(q);
      return catMatch && textMatch;
    });

    launchpadGrid.innerHTML = filtered
      .map(
        (a) => `
      <div class="launchpad-app-wrap">
        <button class="launchpad-app" data-lp-app="${a.id}">
          ${a.icon}
          <span class="launchpad-app-name">${escapeHtml(a.name)}</span>
        </button>
        <div class="launchpad-app-actions">
          <button class="launchpad-mini-btn" data-lp-dock="${a.id}">${pinnedSet.has(a.id) ? 'Unpin' : 'Pin Dock'}</button>
          <button class="launchpad-mini-btn" data-lp-desk="${a.id}">+ Desktop</button>
        </div>
      </div>`
      )
      .join('');

    launchpadGrid.querySelectorAll('[data-lp-app]').forEach((b) =>
      b.addEventListener('click', () => {
        closeAllOverlays();
        bus.emit('app:launch', { appId: b.dataset.lpApp });
      })
    );
    launchpadGrid.querySelectorAll('[data-lp-dock]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = b.dataset.lpDock;
        const cur = [...(sysState.prefs.pinnedDockIds || [])];
        const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
        sysState.updatePref({ pinnedDockIds: next });
        renderLaunchpad(launchpadSearch.value);
      })
    );
    launchpadGrid.querySelectorAll('[data-lp-desk]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = b.dataset.lpDesk;
        const app = apps.find((a) => a.id === id);
        if (!app) return;
        const existing = sysState.prefs.desktopIcons || [];
        if (existing.some((d) => d.appId === id)) {
          sysState.showToast('Already on Desktop', `${app.name} already has a desktop shortcut.`);
          return;
        }
        const yPos = 24 + (existing.length % 5) * 96;
        const xPos = 24 + Math.floor(existing.length / 5) * 96;
        sysState.updatePref({
          desktopIcons: [...existing, { id: `di_${id}_${Date.now().toString(36)}`, appId: id, label: app.name, x: xPos, y: yPos }],
        });
        renderDesktopIcons();
        sysState.showToast('Desktop Shortcut Added', `Added ${app.name} to Desktop.`);
      })
    );
  }
  launchpadSearch.addEventListener('input', () => renderLaunchpad(launchpadSearch.value));
  launchpadOverlay.addEventListener('click', (e) => {
    if (e.target === launchpadOverlay || e.target.classList.contains('launchpad-inner')) {
      closeAllOverlays();
    }
  });

  // --- Mission Control ---
  async function renderMissionControl() {
    const apps = await getAvailableApps();
    const spaces = sysState.prefs.spaces;
    const activeSpace = sysState.prefs.activeSpace;

    mcSpacesBar.innerHTML =
      spaces
        .map(
          (s) => `
        <div class="mc-space-chip ${s.id === activeSpace ? 'active' : ''}" style="display:inline-flex; align-items:center; gap:8px;">
          <button data-mc-space="${s.id}" style="background:none;border:none;color:inherit;font:inherit;cursor:pointer;padding:0;">${escapeHtml(s.name)}</button>
          <button data-mc-rename="${s.id}" title="Rename Workspace" style="background:rgba(255,255,255,0.18);border:none;color:#fff;border-radius:6px;padding:1px 6px;font-size:11px;cursor:pointer;">✎</button>
          ${spaces.length > 1 ? `<button data-mc-delspace="${s.id}" title="Remove Workspace" style="background:rgba(255,69,58,0.65);border:none;color:#fff;border-radius:6px;padding:1px 6px;font-size:11px;cursor:pointer;">×</button>` : ''}
        </div>`
        )
        .join('') + `<button class="mc-space-chip" id="mc-add-space">+ Add Workspace</button>`;

    mcSpacesBar.querySelectorAll('[data-mc-space]').forEach((b) =>
      b.addEventListener('click', () => {
        wm.switchSpace(Number(b.dataset.mcSpace));
        renderMissionControl();
      })
    );
    mcSpacesBar.querySelectorAll('[data-mc-rename]').forEach((b) =>
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        const sid = Number(b.dataset.mcRename);
        const cur = spaces.find((s) => s.id === sid);
        const next = await dialogService.prompt({
          title: 'Rename Workspace',
          defaultValue: cur?.name || '',
          placeholder: 'Workspace name',
        });
        if (next && next.trim()) {
          wm.renameSpace(sid, next.trim());
          renderMissionControl();
        }
      })
    );
    mcSpacesBar.querySelectorAll('[data-mc-delspace]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        wm.removeSpace(Number(b.dataset.mcDelspace));
        renderMissionControl();
      })
    );
    mcSpacesBar.querySelector('#mc-add-space').addEventListener('click', () => {
      wm.createSpace();
      renderMissionControl();
    });

    const wins = wm.getAllWindows();
    const layouts = wm.getWorkspaceLayouts();
    const layoutsBanner = `
      <div class="mc-layouts-bar">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:11.5px;font-weight:700;color:rgba(255,255,255,0.9);">Desktop Presets & Layouts</span>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${WORKSPACE_PRESETS.map(
              (pr) => `<button type="button" class="btn btn-secondary mc-preset-btn" data-mc-preset="${pr.id}" title="${escapeHtml(pr.description)}" style="min-height:24px;padding:2px 9px;font-size:11px;">${pr.icon} ${escapeHtml(pr.name)}</button>`
            ).join('')}
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
          ${layouts
            .slice(0, 4)
            .map(
              (l) => `
            <div class="mc-layout-pill">
              <button type="button" class="mc-layout-restore" data-lay-id="${l.id}" title="Restore ${escapeHtml(l.name)} (${l.windows.length} window(s))">${escapeHtml(l.name)} (${l.windows.length})</button>
              <button type="button" class="mc-layout-dup" data-lay-dup="${l.id}" title="Duplicate layout">⧉</button>
            </div>`
            )
            .join('')}
          <button type="button" class="btn btn-primary" id="mc-save-layout" style="min-height:26px;padding:3px 10px;font-size:11.5px;">+ Save Layout</button>
          <button type="button" class="btn btn-secondary" id="mc-open-continuity" style="min-height:26px;padding:3px 10px;font-size:11.5px;">Manage All</button>
        </div>
      </div>
    `;

    mcGrid.innerHTML =
      layoutsBanner +
      (wins.length === 0
        ? '<div style="grid-column:1/-1; text-align:center; padding:48px; color:rgba(255,255,255,0.75);">No open windows. Launch an app from the Dock or Launchpad.</div>'
        : wins
            .map((w) => {
              const app = apps.find((a) => a.id === w.appId);
              return `
              <div class="mc-window-card" data-mc-win="${w.id}">
                <div class="mc-window-head">
                  <div class="mc-window-title">${app?.icon || ''}<span>${escapeHtml(w.title)}</span></div>
                  <button class="btn btn-danger mc-close-win" data-mc-close="${w.id}" style="padding:2px 8px; min-height:24px;">×</button>
                </div>
                <div class="mc-window-meta">
                  ${w.minimized ? 'Minimized' : w.fullscreen ? 'Fullscreen' : w.maximized ? 'Maximized' : `${Math.round(w.bounds.width)}×${Math.round(w.bounds.height)}`}
                </div>
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                  <span style="font-size:11px; color:var(--text-secondary);">Workspace:</span>
                  <select class="app-input mc-move-space" data-win="${w.id}" style="padding:3px 8px; font-size:11.5px;">
                    ${spaces.map((s) => `<option value="${s.id}" ${s.id === w.space ? 'selected' : ''}>${escapeHtml(s.name)}</option>`).join('')}
                  </select>
                </div>
              </div>`;
            })
            .join(''));

    mcGrid.querySelectorAll('.mc-preset-btn').forEach((btn) =>
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        closeAllOverlays();
        const res = await wm.applyWorkspacePreset(btn.dataset.mcPreset, getAppById, { launchApps: false });
        if (res.ok) sysState.showToast('Workspace Preset', `Switched to ${res.preset.name} Workspace.`);
      })
    );
    mcGrid.querySelector('#mc-save-layout')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (wm.getAllWindows().length === 0) {
        sysState.showToast('Save Workspace Layout', 'Open at least one window first to save a layout.');
        return;
      }
      const name = await dialogService.prompt({
        title: 'Save Workspace Layout',
        message: 'Name this arrangement of open windows and workspaces:',
        defaultValue: `${sysState.getActiveSpaceName()} Setup`,
        placeholder: 'Layout name',
      });
      if (name && name.trim()) {
        wm.saveCurrentWorkspaceLayout(name.trim());
        sysState.showToast('Layout Saved', `Saved "${name.trim()}".`);
        renderMissionControl();
      }
    });
    mcGrid.querySelector('#mc-open-continuity')?.addEventListener('click', (e) => {
      e.stopPropagation();
      closeAllOverlays();
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'clipboard' } });
    });
    mcGrid.querySelectorAll('.mc-layout-restore').forEach((btn) =>
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        closeAllOverlays();
        const res = await wm.restoreWorkspaceLayout(btn.dataset.layId, getAppById);
        if (res.ok) sysState.showToast('Workspace Layout Restored', `Opened ${res.opened} window(s).`);
      })
    );
    mcGrid.querySelectorAll('.mc-layout-dup').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        wm.duplicateWorkspaceLayout(btn.dataset.layDup);
        renderMissionControl();
      })
    );

    mcGrid.querySelectorAll('.mc-move-space').forEach((sel) => {
      sel.addEventListener('click', (e) => e.stopPropagation());
      sel.addEventListener('change', () => {
        wm.moveWindowToSpace(sel.dataset.win, Number(sel.value));
        renderMissionControl();
      });
    });

    mcGrid.querySelectorAll('.mc-window-card').forEach((card) => {
      card.addEventListener('click', (e) => {
        if (e.target.closest('.mc-close-win') || e.target.closest('.mc-move-space')) return;
        const winObj = wm.windows.get(card.dataset.mcWin);
        closeAllOverlays();
        if (winObj) {
          if (winObj.space !== sysState.prefs.activeSpace) wm.switchSpace(winObj.space);
          if (winObj.minimized) wm.restore(winObj.id);
          wm.focus(winObj.id);
        }
      });
    });

    mcGrid.querySelectorAll('.mc-close-win').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        wm.close(btn.dataset.mcClose);
        renderMissionControl();
      })
    );
  }

  // --- Alt+Tab Window Switcher HUD ---
  let switcherList = [];
  let switcherIdx = 0;

  async function cycleWindowSwitcher(step = 1) {
    switcherList = wm.getSwitcherWindows();
    if (!switcherList.length) {
      sysState.showToast('Window Switcher', 'No open windows to switch between.');
      return;
    }
    const apps = await getAvailableApps();
    if (switcherHud.classList.contains('hidden')) {
      switcherIdx = switcherList.length > 1 ? 1 : 0;
    } else {
      switcherIdx = (switcherIdx + step + switcherList.length) % switcherList.length;
    }
    switcherHud.innerHTML = switcherList
      .map((w, i) => {
        const app = apps.find((a) => a.id === w.appId);
        return `
        <button class="switcher-card ${i === switcherIdx ? 'active' : ''}" data-sw-idx="${i}">
          ${app?.icon || ''}
          <span class="switcher-card-title">${escapeHtml(w.title)}</span>
        </button>`;
      })
      .join('');
    switcherHud.classList.remove('hidden');
    switcherHud.querySelectorAll('.switcher-card').forEach((b) =>
      b.addEventListener('click', () => {
        switcherIdx = Number(b.dataset.swIdx);
        commitWindowSwitcher();
      })
    );
  }

  function commitWindowSwitcher() {
    if (switcherHud.classList.contains('hidden')) return;
    switcherHud.classList.add('hidden');
    const chosen = switcherList[switcherIdx];
    if (chosen) {
      if (chosen.space !== sysState.prefs.activeSpace) wm.switchSpace(chosen.space);
      if (chosen.minimized) wm.restore(chosen.id);
      wm.focus(chosen.id);
    }
  }

  // --- Quick Share Handoff Modal (unified via interconnect.js) ---
  bus.on('system:quickshare', (payload = {}) => {
    openHandoffSheet(payload);
  });

  // --- First-Launch Welcome & Setup Wizard + Startup Continuity ---
  let startupContinuityHandled = false;

  async function handleStartupContinuity() {
    if (startupContinuityHandled || safeMode || sysState.locked || sysState.prefs.guestMode) return;
    startupContinuityHandled = true;

    const inspected = wm.inspectSavedSession();
    if (inspected.status === 'corrupt' || inspected.crashLoopDetected) {
      showSessionRecoveryPrompt(inspected);
      return;
    }

    if (inspected.status === 'valid' && inspected.items.length > 0) {
      const mode = sysState.prefs.sessionStartupMode || 'ask';
      if (sysState.prefs.sessionRestoreEnabled === false || mode === 'fresh') return;
      if (mode === 'auto') {
        await wm.restoreSession(getAppById);
        return;
      }
      await showContinuityPrompt(inspected);
    }
  }

  function showSessionRecoveryPrompt(inspected) {
    welcomeOverlay.classList.remove('setup-fullscreen');
    const reason = inspected.crashLoopDetected
      ? 'The previous window restore was interrupted before completing.'
      : inspected.error || 'Saved window layout JSON appears damaged or unreadable.';
    welcomeBody.innerHTML = `
      <div class="welcome-card-shell">
        <div class="welcome-step-badge" style="color:var(--warning);">Session Recovery</div>
        <h2 class="welcome-hero-title" style="font-size:24px;">Recover Your Desktop Session</h2>
        <p class="welcome-sub">${escapeHtml(reason)} Your Zenith Drive files, notes, apps, and preferences remain safe.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:8px;">
          ${
            inspected.items?.length
              ? '<button class="btn btn-secondary" id="rec-retry-sess">Retry Restore</button>'
              : ''
          }
          <button class="btn btn-secondary" id="rec-clear-sess">Clear Only Damaged Session Data</button>
          <button class="btn btn-primary" id="rec-start-fresh">Start Fresh</button>
        </div>
      </div>
    `;
    welcomeOverlay.classList.remove('hidden');

    welcomeBody.querySelector('#rec-start-fresh')?.addEventListener('click', () => {
      try {
        localStorage.removeItem('zenith_session_restoring_v1');
      } catch {}
      welcomeOverlay.classList.add('hidden');
    });
    welcomeBody.querySelector('#rec-retry-sess')?.addEventListener('click', async () => {
      try {
        localStorage.removeItem('zenith_session_restoring_v1');
      } catch {}
      welcomeOverlay.classList.add('hidden');
      await wm.restoreSession(getAppById);
    });
    welcomeBody.querySelector('#rec-clear-sess')?.addEventListener('click', async () => {
      const ok = await dialogService.confirm({
        title: 'Clear Saved Session Data?',
        message: 'Clears only the saved open-window list. Files, notes, mail, and settings are never touched.',
        confirmLabel: 'Clear Session Data',
        danger: true,
      });
      if (!ok) return;
      wm.clearSavedSession();
      welcomeOverlay.classList.add('hidden');
      sysState.showToast('Session Cleared', 'Damaged window session cleared safely.');
    });
  }

  async function showContinuityPrompt(inspected) {
    welcomeOverlay.classList.remove('setup-fullscreen');
    const apps = await getAvailableApps();
    const appMap = new Map(apps.map((a) => [a.id, a.name]));
    const appNames = [...new Set(inspected.items.map((it) => appMap.get(it.appId) || it.appId))];
    const layouts = wm.getWorkspaceLayouts();

    welcomeBody.innerHTML = `
      <div class="welcome-card-shell">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div class="welcome-step-badge">Continuity & Sessions</div>
          <button class="btn btn-secondary" id="cont-settings" style="min-height:26px;padding:3px 10px;font-size:11.5px;">Startup Preferences…</button>
        </div>
        <h2 class="welcome-hero-title" style="font-size:24px;">Continue Where You Left Off?</h2>
        <p class="welcome-sub">Your previous session had ${inspected.items.length} open window${inspected.items.length === 1 ? '' : 's'} ready to resume.</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${appNames.map((n) => `<span class="continuity-app-chip">${escapeHtml(n)}</span>`).join('')}
        </div>
        ${
          layouts.length
            ? `<div style="margin-top:4px;font-size:12px;color:var(--text-secondary);">
                 Saved Layouts:
                 <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                   ${layouts
                     .slice(0, 3)
                     .map((l) => `<button class="btn btn-secondary cont-layout-btn" data-lay-id="${l.id}" style="min-height:26px;padding:3px 9px;font-size:11.5px;">${escapeHtml(l.name)}</button>`)
                     .join('')}
                 </div>
               </div>`
            : ''
        }
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;margin-top:10px;">
          <button class="btn btn-secondary" id="cont-fresh">Start Fresh</button>
          <button class="btn btn-primary" id="cont-resume">Continue Previous Session</button>
        </div>
      </div>
    `;
    welcomeOverlay.classList.remove('hidden');

    welcomeBody.querySelector('#cont-fresh')?.addEventListener('click', () => {
      welcomeOverlay.classList.add('hidden');
    });
    welcomeBody.querySelector('#cont-resume')?.addEventListener('click', async () => {
      welcomeOverlay.classList.add('hidden');
      await wm.restoreSession(getAppById);
    });
    welcomeBody.querySelector('#cont-settings')?.addEventListener('click', () => {
      welcomeOverlay.classList.add('hidden');
      bus.emit('app:launch', { appId: 'settings', context: { tab: 'clipboard' } });
    });
    welcomeBody.querySelectorAll('.cont-layout-btn').forEach((b) =>
      b.addEventListener('click', async () => {
        welcomeOverlay.classList.add('hidden');
        await wm.restoreWorkspaceLayout(b.dataset.layId, getAppById);
      })
    );
  }

  function openWelcomeWizard({ replay = false, onFinished = null } = {}) {
    const savedDraft = !replay ? sysState.getSetupDraft() : null;
    const totalSteps = 6; // 0: Hello intro, 1: Language & Region, 2: Appearance, 3: Account, 4: Privacy, 5: Personalization, 6: Ready
    let step = Number.isInteger(savedDraft?.step) && savedDraft.step >= 0 && savedDraft.step <= totalSteps ? savedDraft.step : 0;

    let draftLang = savedDraft?.language || sysState.prefs.language || 'en-US';
    let draftRegion = savedDraft?.region || sysState.prefs.region || 'US';
    let draftClock24h = savedDraft?.clock24h !== undefined ? Boolean(savedDraft.clock24h) : Boolean(sysState.prefs.clock24h);
    let localeSearch = '';

    let draftTheme = savedDraft?.theme || sysState.prefs.theme || 'dark';
    let draftAccent = savedDraft?.accentColor || sysState.prefs.accentColor || '#0a84ff';

    let draftName = savedDraft?.userName || sysState.prefs.userName || 'Zenith User';
    let draftAvatarColor = savedDraft?.avatarColor || sysState.prefs.avatarColor || '#0a84ff';
    let draftAvatarImage = savedDraft?.avatarImage !== undefined ? savedDraft.avatarImage : sysState.prefs.avatarImage || '';
    let editedName = Boolean(savedDraft?.editedName);

    // First-time privacy defaults MUST start disabled (false) unless explicitly restored from setupDraft or replay prefs
    let draftLocation = savedDraft ? Boolean(savedDraft.locationAccessEnabled) : replay ? Boolean(sysState.prefs.locationAccessEnabled) : false;
    let draftNotifications = savedDraft ? Boolean(savedDraft.browserNotifications) : replay ? Boolean(sysState.prefs.browserNotifications) : false;
    let draftSuggestions = savedDraft ? Boolean(savedDraft.personalizedSuggestions) : replay ? Boolean(sysState.prefs.personalizedSuggestions) : false;
    let draftDiagnostics = savedDraft ? Boolean(savedDraft.diagnosticsEnabled) : replay ? Boolean(sysState.prefs.diagnosticsEnabled) : false;

    let draftWall = savedDraft?.wallpaperId || sysState.prefs.wallpaperId || 'alpine-aurora';
    let editedWall = Boolean(savedDraft?.editedWall);
    let draftDockPos = savedDraft?.dockPosition || sysState.prefs.dockPosition || 'bottom';
    let draftDockSize = Number(savedDraft?.dockSize || sysState.prefs.dockSize || 48);
    let draftDockAutoHide = savedDraft?.dockAutoHide !== undefined ? Boolean(savedDraft.dockAutoHide) : Boolean(sysState.prefs.dockAutoHide);
    let draftWidgets = Array.isArray(savedDraft?.starterWidgets) ? [...savedDraft.starterWidgets] : ['clock', 'weather'];

    const persistDraft = () => {
      if (replay) return;
      sysState.saveSetupDraft({
        step,
        language: draftLang,
        region: draftRegion,
        clock24h: draftClock24h,
        theme: draftTheme,
        accentColor: draftAccent,
        userName: draftName,
        avatarColor: draftAvatarColor,
        avatarImage: draftAvatarImage,
        editedName,
        locationAccessEnabled: draftLocation,
        browserNotifications: draftNotifications,
        personalizedSuggestions: draftSuggestions,
        diagnosticsEnabled: draftDiagnostics,
        wallpaperId: draftWall,
        editedWall,
        dockPosition: draftDockPos,
        dockSize: draftDockSize,
        dockAutoHide: draftDockAutoHide,
        starterWidgets: draftWidgets,
      });
    };

    let activeGreetingController = null;
    const stopGreetingAnimation = () => {
      if (activeGreetingController) {
        activeGreetingController.destroy();
        activeGreetingController = null;
      }
    };

    const cleanupKeyListener = () => {
      stopGreetingAnimation();
      document.removeEventListener('keydown', onWizardKeyDown);
    };

    const finishWizard = async (applyDrafts) => {
      cleanupKeyListener();
      const patch = {};
      if (!sysState.prefs.onboardingDone) patch.onboardingDone = true;
      if (applyDrafts) {
        patch.language = draftLang;
        patch.region = draftRegion;
        patch.clock24h = draftClock24h;
        patch.theme = draftTheme;
        patch.accentColor = draftAccent;
        if (editedName && draftName.trim()) patch.userName = draftName.trim();
        patch.avatarColor = draftAvatarColor;
        patch.avatarImage = draftAvatarImage;
        patch.locationAccessEnabled = draftLocation;
        patch.browserNotifications = draftNotifications;
        patch.personalizedSuggestions = draftSuggestions;
        patch.diagnosticsEnabled = draftDiagnostics;
        patch.dockPosition = draftDockPos;
        patch.dockSize = draftDockSize;
        patch.dockAutoHide = draftDockAutoHide;
        if (editedWall) {
          patch.wallpaperId = draftWall;
          patch.customWallpaper = null;
        }
      } else if (!replay) {
        // Explicit safe defaults if user skipped first-time setup
        patch.locationAccessEnabled = false;
        patch.browserNotifications = false;
        patch.personalizedSuggestions = false;
        patch.diagnosticsEnabled = false;
      }
      sysState.clearSetupDraft();
      if (Object.keys(patch).length > 0) sysState.updatePref(patch);
      if (applyDrafts && draftWidgets.length > 0) {
        await ensureStarterWidgets(draftWidgets);
      }
      welcomeOverlay.classList.add('hidden');
      welcomeOverlay.classList.remove('setup-fullscreen', 'welcome-hello-mode');
      if (typeof onFinished === 'function') onFinished();
      if (!replay) {
        sysState.pushNotification('Welcome to Zenith OS', 'Your workspace is ready. Press Ctrl+Space anytime for Command Center.', { appId: 'settings' });
        handleStartupContinuity();
      }
    };

    const onWizardKeyDown = (e) => {
      if (welcomeOverlay.classList.contains('hidden')) return;
      if (e.key === 'Escape') {
        if (replay) finishWizard(false);
        return;
      }
      if (e.key === 'Enter' && !['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        welcomeBody.querySelector('#wel-next')?.click();
      }
    };
    document.addEventListener('keydown', onWizardKeyDown);

    function renderMiniPreview() {
      const wObj = WALLPAPERS.find((w) => w.id === draftWall) || WALLPAPERS[0];
      const bgStyle = wObj.src ? `background-image:url('${wObj.src}')` : `background:${wObj.gradient}`;
      const isLight =
        draftTheme === 'light' ||
        (draftTheme === 'auto' && typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(prefers-color-scheme: dark)').matches);
      return `
        <div class="welcome-preview-stage ${isLight ? 'is-light' : 'is-dark'}" style="${bgStyle}; --preview-accent:${draftAccent};">
          <div class="wp-menubar">
            <span>Zenith OS</span>
            <span>${escapeHtml(draftName || 'Zenith User')}</span>
          </div>
          <div class="wp-window">
            <div class="wp-win-bar">
              <span class="wp-dot" style="background:#ff5f57"></span>
              <span class="wp-dot" style="background:#febc2e"></span>
              <span class="wp-dot" style="background:#28c840"></span>
              <span class="wp-win-title">Preview</span>
            </div>
            <div class="wp-win-body">
              <div class="wp-pill" style="background:${draftAccent};">Active Control</div>
              <div class="wp-line"></div>
              <div class="wp-line short"></div>
            </div>
          </div>
          <div class="wp-dock">
            <span class="wp-dock-icon"></span>
            <span class="wp-dock-icon"></span>
            <span class="wp-dock-icon" style="background:${draftAccent};"></span>
            <span class="wp-dock-icon"></span>
          </div>
        </div>`;
    }

    function renderStep() {
      stopGreetingAnimation();
      persistDraft();

      if (step === 0) {
        welcomeOverlay.classList.add('setup-fullscreen', 'welcome-hello-mode');
        welcomeBody.innerHTML = `
          <div class="welcome-hello-screen">
            <div class="welcome-hello-bg" aria-hidden="true"></div>
            <div class="welcome-hello-vignette" aria-hidden="true"></div>
            <div class="welcome-hello-center">
              <div class="welcome-greeting-stage" id="welcome-greeting-stage" aria-live="polite"></div>
              <div class="welcome-hello-actions">
                <button type="button" class="welcome-get-started" id="wel-next" aria-label="Get Started with Zenith OS setup">Get Started</button>
              </div>
            </div>
          </div>
        `;

        const stageEl = welcomeBody.querySelector('#welcome-greeting-stage');
        activeGreetingController = createWelcomeGreetingController({
          stageEl,
          reducedMotion: shouldUseReducedWelcomeMotion(sysState.prefs),
        });
        activeGreetingController.start();

        welcomeBody.querySelector('#wel-next')?.addEventListener('click', () => {
          stopGreetingAnimation();
          step = 1;
          renderStep();
        });
        return;
      }

      welcomeOverlay.classList.remove('welcome-hello-mode');
      welcomeOverlay.classList.add('setup-fullscreen');

      const storageWarn = sysState.lastStorageError
        ? `<div class="welcome-storage-warn">Note: Browser storage is restricted (${escapeHtml(sysState.lastStorageError)}). Changes remain active in session memory and IndexedDB.</div>`
        : '';

      const stepIndicators = [1, 2, 3, 4, 5, 6]
        .map((n) => `<span class="welcome-dot ${n === step ? 'active' : n < step ? 'done' : ''}"></span>`)
        .join('');

      let contentHtml = '';
      if (step === 1) {
        const q = localeSearch.trim().toLowerCase();
        const langs = LANGUAGE_CATALOG.filter((l) => !q || `${l.name} ${l.native} ${l.code}`.toLowerCase().includes(q));
        const regs = REGION_CATALOG.filter((r) => !q || `${r.name} ${r.code} ${r.locale}`.toLowerCase().includes(q));
        const sampleTime = new Date().toLocaleTimeString(draftLang, { hour: '2-digit', minute: '2-digit', hour12: !draftClock24h });
        const sampleDate = new Date().toLocaleDateString(draftLang, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
        contentHtml = `
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:15px;">Select Your Language & Country or Region</div>
            <input type="search" class="app-input" id="wel-locale-search" value="${escapeHtml(localeSearch)}" placeholder="Search language or country (e.g. India, English, Hindi)..." />
            <div class="setup-grid-2">
              <div>
                <div style="font-size:11.5px;font-weight:700;color:var(--text-secondary);margin-bottom:5px;">Language</div>
                <div class="setup-list-scroll">
                  ${langs
                    .map(
                      (l) => `
                    <button type="button" class="setup-choice-item ${draftLang === l.code ? 'active' : ''}" data-wlang="${l.code}">
                      <span>${escapeHtml(l.native)}</span>
                      <span style="font-size:11px;color:var(--text-muted);">${escapeHtml(l.code)}</span>
                    </button>`
                    )
                    .join('')}
                </div>
              </div>
              <div>
                <div style="font-size:11.5px;font-weight:700;color:var(--text-secondary);margin-bottom:5px;">Country / Region</div>
                <div class="setup-list-scroll">
                  ${regs
                    .map(
                      (r) => `
                    <button type="button" class="setup-choice-item ${draftRegion === r.code ? 'active' : ''}" data-wreg="${r.code}">
                      <span>${r.flag} ${escapeHtml(r.name)}</span>
                      <span style="font-size:11px;color:var(--text-muted);">${r.default24h ? '24h' : '12h'}</span>
                    </button>`
                    )
                    .join('')}
                </div>
              </div>
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 10px;border-radius:10px;background:var(--surface-input);font-size:12px;">
              <span>Format preview: <strong>${escapeHtml(sampleDate)} · ${escapeHtml(sampleTime)}</strong></span>
              <button type="button" class="btn ${draftClock24h ? 'btn-primary' : 'btn-secondary'}" id="wel-clock-fmt" style="min-height:26px;padding:2px 10px;font-size:11.5px;">
                ${draftClock24h ? '24-Hour Clock' : '12-Hour AM/PM'}
              </button>
            </div>
          </div>
        `;
      } else if (step === 2) {
        contentHtml = `
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:15px;">Choose Your Appearance</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              ${['light', 'dark', 'auto']
                .map(
                  (tm) =>
                    `<button type="button" class="btn ${draftTheme === tm ? 'btn-primary' : 'btn-secondary'}" data-wt="${tm}" style="flex:1;text-transform:capitalize;">${tm === 'auto' ? 'Auto (System)' : `${tm} Mode`}</button>`
                )
                .join('')}
            </div>
            <div class="swatch-row" style="margin-top:6px;">
              ${ACCENT_COLORS.map((c) => `<button type="button" class="accent-swatch ${draftAccent === c.hex ? 'active' : ''}" style="background:${c.hex}" data-wa="${c.hex}" title="${c.name}"></button>`).join('')}
            </div>
            ${renderMiniPreview()}
          </div>
        `;
      } else if (step === 3) {
        const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
        const canGoogleAuth = sysState.canUseGoogleAuth();
        contentHtml = `
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:15px;">Set Up Your Workspace Profile</div>
            <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
              <div style="width:56px;height:56px;border-radius:50%;background:${draftAvatarColor};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:800;font-size:22px;overflow:hidden;flex-shrink:0;">
                ${
                  draftAvatarImage
                    ? `<img src="${escapeHtml(draftAvatarImage)}" alt="" style="width:100%;height:100%;object-fit:cover;" />`
                    : escapeHtml((draftName.trim() || 'L')[0].toUpperCase())
                }
              </div>
              <div style="flex:1;min-width:190px;display:flex;flex-direction:column;gap:6px;">
                <label style="font-size:11.5px;color:var(--text-secondary);font-weight:600;">Display Name</label>
                <input id="wel-name" class="app-input" value="${escapeHtml(draftName)}" placeholder="Your Name" />
              </div>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-top:4px;">
              <div class="swatch-row">
                ${ACCENT_COLORS.map((c) => `<button type="button" class="accent-swatch ${draftAvatarColor === c.hex ? 'active' : ''}" style="background:${c.hex}" data-wav="${c.hex}" title="Avatar ${c.name}"></button>`).join('')}
              </div>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-secondary" id="wel-pick-avatar" style="min-height:28px;padding:3px 10px;font-size:11.5px;">Choose Photo…</button>
                ${draftAvatarImage ? '<button type="button" class="btn btn-secondary" id="wel-clr-avatar" style="min-height:28px;padding:3px 10px;font-size:11.5px;">Use Initials</button>' : ''}
              </div>
            </div>
            <div style="padding:10px 12px;border-radius:12px;border:1px solid var(--divider);background:var(--surface-input);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
              <div style="font-size:12px;">
                <div style="font-weight:700;">${gAcc ? `Connected: ${escapeHtml(gAcc.email || gAcc.displayName)}` : 'Account Sign-In Optional'}</div>
                <div style="color:var(--text-secondary);font-size:11.5px;">
                  ${
                    gAcc
                      ? 'Cloud sync & App Store publishing active.'
                      : canGoogleAuth
                      ? 'Sign in with Google for multi-device sync, or continue with a private local profile.'
                      : 'Running with local storage — continue cleanly with a local profile.'
                  }
                </div>
              </div>
              ${
                canGoogleAuth
                  ? `<button type="button" class="btn ${gAcc ? 'btn-secondary' : 'btn-primary'}" id="wel-google-signin" style="min-height:30px;font-size:12px;">${gAcc ? 'Switch Google Account' : 'Sign in with Google'}</button>`
                  : `<span style="font-size:11px;font-weight:700;color:var(--accent);">Local Profile Ready</span>`
              }
            </div>
          </div>
        `;
      } else if (step === 4) {
        const hasGeo = typeof navigator !== 'undefined' && 'geolocation' in navigator;
        const notifStatus = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
        contentHtml = `
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:15px;">Privacy & Permissions</div>
            <div style="font-size:12px;color:var(--text-secondary);">Choose what Zenith OS can enable. Every permission starts off by default and can be changed anytime in Settings.</div>
            <div class="setup-perm-card">
              <div>
                <div style="font-weight:700;font-size:13px;">Location Services</div>
                <div style="font-size:11.5px;color:var(--text-secondary);">${hasGeo ? 'Allows Maps & Weather to request your browser geolocation when used.' : 'Geolocation API unavailable in this browser.'}</div>
              </div>
              <button type="button" class="btn ${draftLocation ? 'btn-primary' : 'btn-secondary'}" id="wel-perm-loc" ${hasGeo ? '' : 'disabled'}>${hasGeo ? (draftLocation ? 'Enabled' : 'Off') : 'Unavailable'}</button>
            </div>
            <div class="setup-perm-card">
              <div>
                <div style="font-weight:700;font-size:13px;">Notifications</div>
                <div style="font-size:11.5px;color:var(--text-secondary);">Desktop & browser alerts (${escapeHtml(notifStatus)}).</div>
              </div>
              <button type="button" class="btn ${draftNotifications ? 'btn-primary' : 'btn-secondary'}" id="wel-perm-notif" ${notifStatus === 'unsupported' ? 'disabled' : ''}>${notifStatus === 'unsupported' ? 'Unavailable' : draftNotifications ? 'Allowed' : 'Off'}</button>
            </div>
            <div class="setup-perm-card">
              <div>
                <div style="font-weight:700;font-size:13px;">Personalized Suggestions</div>
                <div style="font-size:11.5px;color:var(--text-secondary);">Surface smart Spotlight recommendations from your recent workspace activity.</div>
              </div>
              <button type="button" class="btn ${draftSuggestions ? 'btn-primary' : 'btn-secondary'}" id="wel-perm-sug">${draftSuggestions ? 'Enabled' : 'Off'}</button>
            </div>
            <div class="setup-perm-card">
              <div>
                <div style="font-weight:700;font-size:13px;">Diagnostic Data & Crash Logs</div>
                <div style="font-size:11.5px;color:var(--text-secondary);">Keep local redacted error logs for Quality Center troubleshooting (stays on device).</div>
              </div>
              <button type="button" class="btn ${draftDiagnostics ? 'btn-primary' : 'btn-secondary'}" id="wel-perm-diag">${draftDiagnostics ? 'Enabled' : 'Off'}</button>
            </div>
          </div>
        `;
      } else if (step === 5) {
        const starterOptions = [
          { id: 'clock', label: 'Clock & Date' },
          { id: 'weather', label: 'Live Weather' },
          { id: 'recent_files', label: 'Recent Files' },
          { id: 'app_shortcuts', label: 'App Shortcuts' },
        ];
        contentHtml = `
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:15px;">Personalize Wallpaper, Dock & Desktop Widgets</div>
            <div class="wallpaper-grid">
              ${WALLPAPERS.map(
                (w) => `
                <button type="button" class="wallpaper-card ${draftWall === w.id ? 'active' : ''}" data-ww="${w.id}">
                  <div class="wallpaper-card-preview" style="${w.src ? `background-image:url('${w.src}')` : `background:${w.gradient}`};"></div>
                  <div class="wallpaper-card-name">${escapeHtml(w.name)}</div>
                </button>`
              ).join('')}
            </div>
            <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-top:4px;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span style="font-size:12px;font-weight:700;">Dock:</span>
                ${['bottom', 'left', 'right'].map((pos) => `<button type="button" class="btn ${draftDockPos === pos ? 'btn-primary' : 'btn-secondary'}" data-wdpos="${pos}" style="min-height:26px;padding:2px 9px;font-size:11.5px;text-transform:capitalize;">${pos}</button>`).join('')}
                <button type="button" class="btn ${draftDockAutoHide ? 'btn-primary' : 'btn-secondary'}" id="wel-dock-hide" style="min-height:26px;padding:2px 9px;font-size:11.5px;">${draftDockAutoHide ? 'Auto-Hide On' : 'Pinned'}</button>
              </div>
              <div style="display:flex;align-items:center;gap:8px;">
                <span style="font-size:11.5px;color:var(--text-secondary);">Size ${draftDockSize}px</span>
                <input type="range" min="38" max="62" value="${draftDockSize}" id="wel-dock-size" class="cc-range" style="width:110px;" />
              </div>
            </div>
            <div style="margin-top:4px;">
              <div style="font-size:12px;font-weight:700;margin-bottom:6px;">Starter Desktop Widgets</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${starterOptions
                  .map((w) => {
                    const on = draftWidgets.includes(w.id);
                    return `<button type="button" class="btn ${on ? 'btn-primary' : 'btn-secondary'} wel-wgt-toggle" data-wgt="${w.id}" style="min-height:28px;padding:3px 10px;font-size:11.5px;">${on ? '✓ ' : '+ '}${escapeHtml(w.label)}</button>`;
                  })
                  .join('')}
              </div>
            </div>
          </div>
        `;
      } else {
        const wName = (WALLPAPERS.find((w) => w.id === draftWall) || WALLPAPERS[0]).name;
        const regName = (REGION_CATALOG.find((r) => r.code === draftRegion) || REGION_CATALOG[0]).name;
        contentHtml = `
          <div class="welcome-hero" style="padding:18px 8px;">
            <div class="setup-intro-logo" style="width:68px;height:68px;font-size:30px;">✓</div>
            <h2 class="welcome-hero-title" style="font-size:28px;">You’re all set.</h2>
            <div class="welcome-hero-sub">Welcome to Zenith OS. Your workspace is ready.</div>
            <p class="welcome-sub">
              Profile <strong>${escapeHtml(draftName.trim() || 'Zenith User')}</strong> · ${escapeHtml(regName)} (${escapeHtml(draftLang)}) · ${escapeHtml(draftTheme)} theme · ${escapeHtml(wName)}
            </p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:6px;">
              <span class="continuity-app-chip">Dock: ${escapeHtml(draftDockPos)} (${draftDockSize}px)</span>
              <span class="continuity-app-chip">${draftWidgets.length} Starter Widget(s)</span>
            </div>
          </div>
        `;
      }

      welcomeBody.innerHTML = `
        <div class="welcome-card-shell">
          ${
            step === 0
              ? `<div style="display:flex;justify-content:flex-end;">
                   <button type="button" class="btn btn-secondary" id="wel-skip" style="min-height:28px;padding:3px 11px;font-size:11.5px;">Skip Setup</button>
                 </div>`
              : `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
                   <div class="welcome-dots">${stepIndicators}</div>
                   <div style="display:flex;gap:6px;align-items:center;">
                     <span class="welcome-step-badge">Step ${step} of ${totalSteps}</span>
                     ${step < totalSteps ? '<button type="button" class="btn btn-secondary" id="wel-skip" style="min-height:26px;padding:3px 10px;font-size:11.5px;">Skip</button>' : ''}
                   </div>
                 </div>`
          }
          ${storageWarn}
          ${contentHtml}
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;">
            <button type="button" class="btn btn-secondary" id="wel-prev" ${step === 0 ? 'style="visibility:hidden;"' : ''}>Back</button>
            <button type="button" class="btn btn-primary" id="wel-next">${
              step === 0 ? 'Get Started' : step < totalSteps ? 'Continue' : 'Start Using Zenith OS'
            }</button>
          </div>
        </div>
      `;

      welcomeBody.querySelector('#wel-skip')?.addEventListener('click', () => {
        if (step >= 1 && step < totalSteps) {
          step += 1;
          renderStep();
          return;
        }
        finishWizard(false);
      });

      if (step === 1) {
        const srch = welcomeBody.querySelector('#wel-locale-search');
        srch?.addEventListener('input', (e) => {
          const pos = e.target.selectionStart;
          localeSearch = e.target.value;
          renderStep();
          const nextIn = welcomeBody.querySelector('#wel-locale-search');
          if (nextIn) {
            nextIn.focus();
            if (typeof pos === 'number') nextIn.setSelectionRange(pos, pos);
          }
        });
        welcomeBody.querySelectorAll('[data-wlang]').forEach((b) =>
          b.addEventListener('click', () => {
            draftLang = b.dataset.wlang;
            sysState.updatePref({ language: draftLang });
            renderStep();
          })
        );
        welcomeBody.querySelectorAll('[data-wreg]').forEach((b) =>
          b.addEventListener('click', () => {
            const defs = getRegionalDefaults(b.dataset.wreg);
            draftRegion = defs.region;
            draftLang = defs.suggestedLanguage;
            draftClock24h = defs.clock24h;
            sysState.updatePref({ region: draftRegion, language: draftLang, clock24h: draftClock24h });
            renderStep();
          })
        );
        welcomeBody.querySelector('#wel-clock-fmt')?.addEventListener('click', () => {
          draftClock24h = !draftClock24h;
          sysState.updatePref({ clock24h: draftClock24h });
          renderStep();
        });
      }

      if (step === 2) {
        welcomeBody.querySelectorAll('[data-wt]').forEach((b) =>
          b.addEventListener('click', () => {
            draftTheme = b.dataset.wt;
            sysState.updatePref({ theme: draftTheme });
            renderStep();
          })
        );
        welcomeBody.querySelectorAll('[data-wa]').forEach((b) =>
          b.addEventListener('click', () => {
            draftAccent = b.dataset.wa;
            sysState.updatePref({ accentColor: draftAccent });
            renderStep();
          })
        );
      }

      if (step === 3) {
        welcomeBody.querySelector('#wel-name')?.addEventListener('input', (e) => {
          draftName = e.target.value;
          editedName = true;
          persistDraft();
        });
        welcomeBody.querySelectorAll('[data-wav]').forEach((b) =>
          b.addEventListener('click', () => {
            draftAvatarColor = b.dataset.wav;
            renderStep();
          })
        );
        welcomeBody.querySelector('#wel-pick-avatar')?.addEventListener('click', async () => {
          const picked = await pickFromApp('photo', { title: 'Choose Profile Avatar' });
          if (picked?.src) {
            draftAvatarImage = picked.src;
            renderStep();
          }
        });
        welcomeBody.querySelector('#wel-clr-avatar')?.addEventListener('click', () => {
          draftAvatarImage = '';
          renderStep();
        });
        welcomeBody.querySelector('#wel-google-signin')?.addEventListener('click', () => {
          sysState.switchGoogleAccount();
        });
      }

      if (step === 4) {
        welcomeBody.querySelector('#wel-perm-loc')?.addEventListener('click', () => {
          draftLocation = !draftLocation;
          renderStep();
        });
        welcomeBody.querySelector('#wel-perm-notif')?.addEventListener('click', async () => {
          if (!draftNotifications && typeof Notification !== 'undefined' && Notification.permission === 'default') {
            try {
              const res = await Notification.requestPermission();
              draftNotifications = res === 'granted';
            } catch {
              draftNotifications = false;
            }
          } else {
            draftNotifications = !draftNotifications;
          }
          renderStep();
        });
        welcomeBody.querySelector('#wel-perm-sug')?.addEventListener('click', () => {
          draftSuggestions = !draftSuggestions;
          renderStep();
        });
        welcomeBody.querySelector('#wel-perm-diag')?.addEventListener('click', () => {
          draftDiagnostics = !draftDiagnostics;
          renderStep();
        });
      }

      if (step === 5) {
        welcomeBody.querySelectorAll('[data-ww]').forEach((b) =>
          b.addEventListener('click', () => {
            draftWall = b.dataset.ww;
            editedWall = true;
            sysState.updatePref({ wallpaperId: draftWall, customWallpaper: null });
            renderStep();
          })
        );
        welcomeBody.querySelectorAll('[data-wdpos]').forEach((b) =>
          b.addEventListener('click', () => {
            draftDockPos = b.dataset.wdpos;
            sysState.updatePref({ dockPosition: draftDockPos });
            renderStep();
          })
        );
        welcomeBody.querySelector('#wel-dock-hide')?.addEventListener('click', () => {
          draftDockAutoHide = !draftDockAutoHide;
          sysState.updatePref({ dockAutoHide: draftDockAutoHide });
          renderStep();
        });
        welcomeBody.querySelector('#wel-dock-size')?.addEventListener('input', (e) => {
          draftDockSize = Number(e.target.value);
          sysState.updatePref({ dockSize: draftDockSize });
          persistDraft();
        });
        welcomeBody.querySelectorAll('.wel-wgt-toggle').forEach((b) =>
          b.addEventListener('click', () => {
            const id = b.dataset.wgt;
            if (draftWidgets.includes(id)) draftWidgets = draftWidgets.filter((x) => x !== id);
            else draftWidgets.push(id);
            renderStep();
          })
        );
      }

      welcomeBody.querySelector('#wel-prev')?.addEventListener('click', () => {
        if (step > 0) {
          step -= 1;
          renderStep();
        }
      });
      welcomeBody.querySelector('#wel-next')?.addEventListener('click', () => {
        if (step < totalSteps) {
          step += 1;
          renderStep();
        } else {
          finishWizard(true);
        }
      });
    }

    welcomeOverlay.classList.add('setup-fullscreen');
    renderStep();
    welcomeOverlay.classList.remove('hidden');
  }

  bus.on('onboarding:open', () => openWelcomeWizard({ replay: true }));

  // --- Lock Screen & Profile Switcher ---
  const lockDateEl = document.getElementById('lock-date');
  const lockTimeEl = document.getElementById('lock-time');
  const lockAvatar = document.getElementById('lock-avatar');
  const lockUserEl = document.getElementById('lock-username');
  const passRow = document.getElementById('lock-passcode-row');
  const passInput = document.getElementById('lock-passcode-input');
  const lockErr = document.getElementById('lock-error');
  const unlockBtn = document.getElementById('btn-unlock');
  const profilesRow = document.getElementById('lock-profiles-row');

  function updateLockClock() {
    const now = new Date();
    lockDateEl.textContent = now.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    lockTimeEl.textContent = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  setInterval(updateLockClock, 10000);

  function renderLockProfileChips() {
    if (!profilesRow) return;
    const profiles = sysState.getProfiles();
    profilesRow.innerHTML =
      profiles
        .map(
          (pr) =>
            `<button class="lock-profile-chip ${!sysState.prefs.guestMode && sysState.prefs.activeProfileId === pr.id ? 'active' : ''}" data-lock-prof="${pr.id}">${escapeHtml(pr.name)}</button>`
        )
        .join('') +
      `<button class="lock-profile-chip ${sysState.prefs.guestMode ? 'active' : ''}" id="lock-guest-btn">Guest Mode</button>` +
      `<button class="lock-profile-chip" id="lock-newprof-btn">+ Profile</button>`;

    profilesRow.querySelectorAll('[data-lock-prof]').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.switchProfile(b.dataset.lockProf, false);
        showLockScreen();
      })
    );
    profilesRow.querySelector('#lock-guest-btn').addEventListener('click', () => {
      sysState.switchProfile('guest', true);
      attemptUnlock();
    });
    profilesRow.querySelector('#lock-newprof-btn').addEventListener('click', async () => {
      const name = await dialogService.prompt({
        title: 'Create New Profile',
        message: 'Choose a display name for this local Zenith workspace profile:',
        placeholder: 'Profile Name',
      });
      if (name && name.trim()) {
        const created = sysState.createProfile({ name: name.trim() });
        sysState.switchProfile(created.id, false);
        showLockScreen();
      }
    });
  }

  function renderLockSignInOptions() {
    const signInRow = document.getElementById('lock-signin-options');
    if (!signInRow) return;
    const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
    const canGoogleAuth = sysState.canUseGoogleAuth();

    if (canGoogleAuth) {
      signInRow.innerHTML = `
        <button class="lock-profile-chip" id="lock-gauth-switch">${gAcc ? 'Switch Google Account' : 'Sign in with Google'}</button>
        ${gAcc ? '<button class="lock-profile-chip" id="lock-gauth-out">Sign Out Google</button>' : ''}
        <button class="lock-profile-chip" id="lock-manage-accounts">Passcode & Profiles...</button>
      `;
      signInRow.querySelector('#lock-gauth-switch')?.addEventListener('click', () => {
        sysState.switchGoogleAccount();
      });
      signInRow.querySelector('#lock-gauth-out')?.addEventListener('click', () => {
        window.__showAetherConfirm(
          'Sign Out of Google?',
          'You will return to the Google Sign-In screen. Local IndexedDB files stay preserved.',
          () => sysState.signOutGoogle()
        );
      });
    } else {
      signInRow.innerHTML = `
        <button class="lock-profile-chip" id="lock-manage-accounts">Sign-In & Passcode Settings...</button>
      `;
    }

    signInRow.querySelector('#lock-manage-accounts')?.addEventListener('click', () => {
      if (sysState.prefs.passcode && passInput.value !== sysState.prefs.passcode) {
        lockErr.textContent = 'Enter passcode first to open Settings.';
        lockErr.classList.remove('hidden');
        passInput.focus();
        return;
      }
      attemptUnlock();
      if (!sysState.locked) {
        bus.emit('app:launch', { appId: 'settings', context: { tab: 'security' } });
      }
    });
  }

  function showLockScreen() {
    sysState.locked = true;
    updateLockClock();
    const gAcc = sysState.googleAccount?.signedIn && !sysState.prefs.guestMode ? sysState.googleAccount : null;
    lockUserEl.textContent = sysState.prefs.guestMode ? 'Guest Session' : gAcc?.displayName || sysState.prefs.userName;
    const badgeEl = document.getElementById('lock-local-badge');
    if (badgeEl) {
      badgeEl.textContent = gAcc
        ? `Google Account · ${gAcc.email || 'Signed In'}`
        : 'Local Profile Session (Simulated OS Lock)';
    }
    const avatarSrc = (!sysState.prefs.guestMode && (sysState.prefs.avatarImage || gAcc?.photoUrl)) || '';
    if (avatarSrc) {
      lockAvatar.innerHTML = `<img src="${escapeHtml(avatarSrc)}" alt="${escapeHtml(lockUserEl.textContent)}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />`;
    } else {
      lockAvatar.textContent = (lockUserEl.textContent[0] || 'L').toUpperCase();
    }
    lockAvatar.style.background = sysState.prefs.avatarColor || 'linear-gradient(135deg, #38bdf8, #6366f1)';
    const hasPass = Boolean(sysState.prefs.passcode);
    passRow.classList.toggle('hidden', !hasPass);
    unlockBtn.classList.toggle('passcode-mode', hasPass);
    passInput.value = '';
    lockErr.textContent = 'Incorrect passcode';
    lockErr.classList.add('hidden');
    renderLockProfileChips();
    renderLockSignInOptions();
    lockScreen.classList.remove('unlocked');
    if (hasPass) setTimeout(() => passInput.focus(), 60);
  }

  function attemptUnlock() {
    const expected = sysState.prefs.passcode || '';
    if (expected && passInput.value !== expected) {
      lockErr.textContent = 'Incorrect passcode';
      lockErr.classList.remove('hidden');
      passInput.select();
      return;
    }
    sysState.locked = false;
    lockScreen.classList.add('unlocked');
    if (!sysState.prefs.onboardingDone && !sysState.prefs.guestMode) {
      openWelcomeWizard({ replay: false });
    } else {
      handleStartupContinuity();
    }
  }

  unlockBtn.addEventListener('click', attemptUnlock);
  passInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptUnlock();
  });
  bus.on('system:lock', showLockScreen);
  bus.on('google:auth-changed', () => {
    if (sysState.locked) showLockScreen();
  });

  // --- Confirm Dialog (unified via System Dialog Service) ---
  window.__showAetherConfirm = async (title, msg, onConfirm) => {
    const ok = await dialogService.confirm({
      title: title || 'Confirm Action',
      message: msg || '',
      confirmLabel: 'Confirm',
      cancelLabel: 'Cancel',
      danger: true,
    });
    if (ok && typeof onConfirm === 'function') {
      onConfirm();
    }
    return ok;
  };

  // --- Quick Note Drawer / Modal (Alt+N) ---
  function openQuickNote() {
    if (!quickNoteOverlay || !quickNoteBody) return;
    closeAllOverlays();
    quickNoteBody.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <div>
          <h3 style="margin:0;font-size:15px;">Quick Note</h3>
          <div style="font-size:11.5px;color:var(--text-secondary);">Saves directly into Notes (IndexedDB) · Shortcut: Alt+N</div>
        </div>
        <button type="button" class="btn btn-secondary" id="qn-close" style="min-height:26px;padding:3px 10px;">✕</button>
      </div>
      <div style="display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;gap:8px;">
          <input id="qn-title" class="app-input" placeholder="Note title..." style="flex:1;" />
          <select id="qn-folder" class="app-input" style="width:120px;">
            <option value="Quick Notes">Quick Notes</option>
            <option value="Personal">Personal</option>
            <option value="Work">Work</option>
            <option value="Ideas">Ideas</option>
          </select>
        </div>
        <textarea id="qn-body" class="app-input" rows="6" placeholder="Jot down a thought, checklist, or snippet..." style="resize:vertical;font-family:inherit;line-height:1.45;"></textarea>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:4px;">
          <button type="button" class="btn btn-secondary" id="qn-open-notes">Open Notes App</button>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-secondary" id="qn-cancel">Cancel</button>
            <button type="button" class="btn btn-primary" id="qn-save">Save Note</button>
          </div>
        </div>
      </div>
    `;
    quickNoteOverlay.classList.remove('hidden');
    const titleIn = quickNoteBody.querySelector('#qn-title');
    const bodyIn = quickNoteBody.querySelector('#qn-body');
    const folderSel = quickNoteBody.querySelector('#qn-folder');
    setTimeout(() => bodyIn?.focus(), 40);

    const closeQn = () => quickNoteOverlay.classList.add('hidden');
    quickNoteBody.querySelector('#qn-close')?.addEventListener('click', closeQn);
    quickNoteBody.querySelector('#qn-cancel')?.addEventListener('click', closeQn);
    quickNoteBody.querySelector('#qn-open-notes')?.addEventListener('click', () => {
      closeQn();
      bus.emit('app:launch', { appId: 'notes' });
    });
    quickNoteBody.querySelector('#qn-save')?.addEventListener('click', async () => {
      const rawBody = bodyIn.value.trim();
      const rawTitle = titleIn.value.trim();
      if (!rawBody && !rawTitle) {
        sysState.showToast('Quick Note', 'Enter a title or note text before saving.');
        return;
      }
      const finalTitle = rawTitle || rawBody.split('\n')[0].slice(0, 48) || 'Quick Note';
      const escapedLines = rawBody.split('\n').map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`).join('');
      const note = {
        id: `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        title: finalTitle,
        folder: folderSel.value || 'Quick Notes',
        body: rawBody,
        html: escapedLines || '<p></p>',
        pinned: false,
        updatedAt: Date.now(),
      };
      await dbPut(STORES.NOTES, note);
      bus.emit('notes:changed');
      closeQn();
      sysState.showToast('Quick Note Saved', `Saved "${finalTitle}" to Notes (${note.folder}).`);
    });
    quickNoteOverlay.onclick = (e) => {
      if (e.target === quickNoteOverlay) closeQn();
    };
  }

  // --- Overlay Orchestration ---
  function closeAllOverlays() {
    contextMenuEl.classList.add('hidden');
    ccEl.classList.add('hidden');
    ncEl.classList.add('hidden');
    spotlightOverlay.classList.add('hidden');
    launchpadOverlay.classList.add('hidden');
    mcOverlay.classList.add('hidden');
    quickNoteOverlay?.classList.add('hidden');
    switcherHud?.classList.add('hidden');
    closeInterconnectModals();
  }

  function hasOpenOverlay() {
    return (
      dialogService.hasOpenSystemDialog() ||
      hasInterconnectModal() ||
      !ccEl.classList.contains('hidden') ||
      !ncEl.classList.contains('hidden') ||
      !spotlightOverlay.classList.contains('hidden') ||
      !launchpadOverlay.classList.contains('hidden') ||
      !mcOverlay.classList.contains('hidden') ||
      !contextMenuEl.classList.contains('hidden') ||
      (quickNoteOverlay && !quickNoteOverlay.classList.contains('hidden')) ||
      (welcomeOverlay && !welcomeOverlay.classList.contains('hidden')) ||
      (quickShareOverlay && !quickShareOverlay.classList.contains('hidden')) ||
      (document.getElementById('widget-studio-overlay') && !document.getElementById('widget-studio-overlay').classList.contains('hidden'))
    );
  }

  async function toggleOverlay(name) {
    const targetMap = {
      'control-center': ccEl,
      'notification-center': ncEl,
      spotlight: spotlightOverlay,
      launchpad: launchpadOverlay,
      'mission-control': mcOverlay,
    };
    const target = targetMap[name];
    if (!target) return;
    const wasHidden = target.classList.contains('hidden');
    closeAllOverlays();
    if (!wasHidden) return;

    if (name === 'control-center') renderControlCenter();
    else if (name === 'notification-center') await renderNotificationCenter();
    else if (name === 'spotlight') {
      spotlightInput.value = '';
      spotlightIndex = 0;
      spotlightNavigatedByArrows = false;
      await renderSpotlightResults('');
      setTimeout(() => spotlightInput.focus(), 40);
    } else if (name === 'launchpad') {
      launchpadSearch.value = '';
      await renderLaunchpad('');
      setTimeout(() => launchpadSearch.focus(), 40);
    } else if (name === 'mission-control') {
      await renderMissionControl();
    }
    target.classList.remove('hidden');
  }

  document.addEventListener('click', (e) => {
    if (!e.target.closest('#control-center') && !e.target.closest('#btn-control-center')) {
      ccEl.classList.add('hidden');
    }
    if (!e.target.closest('#notification-center') && !e.target.closest('#btn-notification-center')) {
      ncEl.classList.add('hidden');
    }
    if (!e.target.closest('#context-menu')) {
      contextMenuEl.classList.add('hidden');
    }
  });

  bus.on('overlay:open', ({ name } = {}) => {
    if (name === 'widget-studio') openWidgetStudio();
    else if (name === 'quicknote') openQuickNote();
    else if (name) toggleOverlay(name);
  });

  bus.on('apps:installed-changed', renderDesktopIcons);
  bus.on('prefs:changed', renderDesktopIcons);
  bus.on('desktop:refresh-icons', renderDesktopIcons);
  bus.on('google:auth-changed', () => {
    if (sysState.locked) showLockScreen();
  });
  renderDesktopIcons();
  if (!sysState.prefs.onboardingDone && !sysState.prefs.guestMode) {
    sysState.locked = false;
    lockScreen.classList.add('unlocked');
    openWelcomeWizard({ replay: false });
  } else if (sysState.prefs.passcode) {
    showLockScreen();
  } else {
    sysState.locked = false;
    lockScreen.classList.add('unlocked');
    handleStartupContinuity();
  }

  return {
    toggleOverlay,
    closeAllOverlays,
    hasOpenOverlay,
    attemptUnlock,
    cycleWindowSwitcher,
    commitWindowSwitcher,
    openWelcomeWizard,
    openWidgetStudio,
    openQuickNote,
    handleStartupContinuity,
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
