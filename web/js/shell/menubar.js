import { UI_ICONS } from '../core/icons.js';
import { bus } from '../core/events.js';
import { sysState, formatFocusRemaining } from '../core/state.js';
import { wm } from '../wm/window-manager.js';
import { factoryResetAll } from '../core/storage.js';
import { getAppMenuItems } from '../apps/registry.js';
import { copyTextEverywhere, getClipboardHistory } from '../core/clipboard.js';
import { liveActivities } from '../core/live-activities.js';

export function initMenuBar({ toggleOverlay, closeAllOverlays, openWidgetStudio, openWelcomeWizard, safeMode = false }) {
  const brandBtn = document.getElementById('btn-system-menu');
  const brandGlyph = document.getElementById('brand-glyph');
  const activeAppLabel = document.getElementById('active-app-name');
  const appMenuWrap = document.getElementById('app-menu-items');
  const runningAppsWrap = document.getElementById('menu-running-apps');
  const dropdown = document.getElementById('menu-dropdown');
  const menuRight = document.querySelector('.menu-bar-right');
  const liveBtn = document.getElementById('btn-live-activity');
  const liveLabel = document.getElementById('live-activity-label');
  const livePopover = document.getElementById('live-activity-popover');
  const focusPill = document.getElementById('btn-focus-pill');
  const focusPillLabel = document.getElementById('focus-pill-label');
  const netPill = document.getElementById('net-status-pill');
  const profilePill = document.getElementById('btn-profile-pill');
  const profileDot = document.getElementById('profile-dot');
  const profilePillLabel = document.getElementById('profile-pill-label');
  const spacesBtn = document.getElementById('btn-spaces-indicator');
  const spacesLabel = document.getElementById('spaces-label');
  const clipBtn = document.getElementById('btn-clipboard');
  const spotlightBtn = document.getElementById('btn-spotlight');
  const ccBtn = document.getElementById('btn-control-center');
  const ncBtn = document.getElementById('btn-notification-center');
  const clockText = document.getElementById('menu-clock-text');
  const notifBadge = document.getElementById('notif-badge');

  brandGlyph.innerHTML = UI_ICONS.brand;
  if (clipBtn) clipBtn.innerHTML = UI_ICONS.clipboard || '📋';
  spotlightBtn.innerHTML = UI_ICONS.search;
  ccBtn.innerHTML = UI_ICONS.controlCenter;

  if (safeMode && menuRight && !document.getElementById('btn-safemode-pill')) {
    const pill = document.createElement('button');
    pill.id = 'btn-safemode-pill';
    pill.className = 'menu-pill';
    pill.style.cssText = 'background:rgba(255,159,10,0.25);color:#ffd60a;font-weight:700;font-size:11px;';
    pill.textContent = 'Safe Mode · Exit';
    pill.title = 'Safe Recovery Mode active — Click to restart normally';
    pill.addEventListener('click', () => {
      const u = new URL(location.href);
      u.searchParams.delete('safemode');
      location.href = u.toString();
    });
    menuRight.prepend(pill);
  }

  let openMenuKey = null;
  let lastMenuAnchor = null;
  let lastEditableEl = null;

  brandBtn?.setAttribute('aria-haspopup', 'menu');
  brandBtn?.setAttribute('aria-expanded', 'false');
  profilePill?.setAttribute('aria-haspopup', 'menu');
  profilePill?.setAttribute('aria-expanded', 'false');
  dropdown?.setAttribute('role', 'menu');

  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (!t || t.closest('#menu-bar')) return;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) {
      lastEditableEl = t;
    }
  });

  let clockTimer = null;
  function scheduleClockTimer() {
    if (clockTimer) clearInterval(clockTimer);
    const ms = sysState.prefs.showClockSeconds && !sysState.prefs.lowPowerMode ? 1000 : 15000;
    clockTimer = setInterval(renderClock, ms);
  }
  function renderClock() {
    const now = new Date();
    const isNarrow = window.innerWidth <= 560;
    const loc = sysState.prefs.language || undefined;
    const datePart = now.toLocaleDateString(loc, { weekday: 'short', month: 'short', day: 'numeric' });
    const timePart = now.toLocaleTimeString(loc, {
      hour: '2-digit',
      minute: '2-digit',
      second: sysState.prefs.showClockSeconds && !sysState.prefs.lowPowerMode ? '2-digit' : undefined,
      hour12: !sysState.prefs.clock24h,
    });
    clockText.textContent = isNarrow ? timePart : `${datePart}  ${timePart}`;
  }
  renderClock();
  scheduleClockTimer();
  window.addEventListener('resize', renderClock);

  function updateNotifBadge() {
    const unread = sysState.notifications.filter((n) => !n.read).length;
    notifBadge.textContent = String(unread);
    notifBadge.classList.toggle('hidden', unread === 0);
  }
  updateNotifBadge();
  bus.on('notifications:changed', updateNotifBadge);

  function renderNetStatus() {
    if (!netPill) return;
    const online = sysState.isOnline && sysState.prefs.wifi;
    const lp = sysState.prefs.lowPowerMode ? ' · Eco' : '';
    netPill.textContent = `${online ? 'Online' : 'Offline'}${lp}`;
    netPill.classList.toggle('offline', !online);
    netPill.title = sysState.prefs.lowPowerMode
      ? 'Low-Power Mode Active — Click for Network & Offline settings'
      : 'Click for Network & Offline settings';
  }
  renderNetStatus();
  bus.on('network:changed', renderNetStatus);
  netPill?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideDropdown();
    bus.emit('app:launch', { appId: 'settings', context: { tab: 'network' } });
  });

  function updateActiveAppMenus() {
    const focused = wm.getFocusedWindow();
    const appName = focused ? focused.title.split(' — ')[0] : 'Files';
    activeAppLabel.textContent = appName;
    spacesLabel.textContent = sysState.getActiveSpaceName();
    renderNetStatus();
    renderClock();
    scheduleClockTimer();
    if (profilePillLabel) {
      const gAcc = sysState.googleAccount?.signedIn && !sysState.prefs.guestMode ? sysState.googleAccount : null;
      profilePillLabel.textContent = sysState.prefs.guestMode ? 'Guest' : gAcc?.displayName || sysState.prefs.userName || 'Zenith User';
      if (profileDot) profileDot.classList.toggle('google', Boolean(gAcc));
    }
    if (focusPill && focusPillLabel) {
      const fp = sysState.prefs.focusProfile;
      focusPill.classList.toggle('hidden', !fp?.active);
      if (fp?.active) {
        const rem = fp.until ? formatFocusRemaining(fp.until) : '';
        focusPillLabel.textContent = `Focus: ${fp.name || 'Deep Work'}${rem ? ` · ${rem}` : ''}`;
      }
    }

    const appSpecific = focused ? getAppMenuItems(focused.appId, focused.id) : [];

    appMenuWrap.innerHTML = `
      <button class="menu-pill" data-menu="file" aria-haspopup="menu" aria-expanded="${openMenuKey === 'file' ? 'true' : 'false'}">File</button>
      <button class="menu-pill" data-menu="edit" aria-haspopup="menu" aria-expanded="${openMenuKey === 'edit' ? 'true' : 'false'}">Edit</button>
      <button class="menu-pill" data-menu="view" aria-haspopup="menu" aria-expanded="${openMenuKey === 'view' ? 'true' : 'false'}">View</button>
      <button class="menu-pill" data-menu="window" aria-haspopup="menu" aria-expanded="${openMenuKey === 'window' ? 'true' : 'false'}">Window</button>
      ${appSpecific.length ? `<button class="menu-pill" data-menu="app" aria-haspopup="menu" aria-expanded="${openMenuKey === 'app' ? 'true' : 'false'}">Actions</button>` : ''}
      <button class="menu-pill" data-menu="help" aria-haspopup="menu" aria-expanded="${openMenuKey === 'help' ? 'true' : 'false'}">Help</button>
    `;

    appMenuWrap.querySelectorAll('[data-menu]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        showDropdown(btn.dataset.menu, btn);
      });
    });

    if (runningAppsWrap) {
      const openWindows = wm.getAllWindows();
      if (openWindows.length >= 2) {
        runningAppsWrap.classList.remove('hidden');
        runningAppsWrap.innerHTML = openWindows
          .map((w) => {
            const label = (w.title || w.manifest?.name || w.appId || 'App').split(' — ')[0];
            const isActive = focused?.id === w.id && !w.minimized;
            return `<button type="button" class="menu-pill menu-running-app-pill ${isActive ? 'active' : ''} ${w.minimized ? 'minimized' : ''}" data-win-switch="${escapeHtml(w.id)}" title="${escapeHtml(w.title || label)}">
              <span class="menu-running-app-dot" aria-hidden="true"></span>
              <span>${escapeHtml(label)}</span>
            </button>`;
          })
          .join('');
        runningAppsWrap.querySelectorAll('[data-win-switch]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            hideDropdown();
            const targetWin = wm.getAllWindows().find((w) => w.id === btn.dataset.winSwitch);
            if (!targetWin) return;
            if (targetWin.space !== sysState.prefs.activeSpace) {
              wm.switchSpace(targetWin.space);
            }
            if (targetWin.minimized) wm.restore(targetWin.id);
            else wm.focus(targetWin.id);
          });
        });
      } else {
        runningAppsWrap.classList.add('hidden');
        runningAppsWrap.innerHTML = '';
      }
    }
  }
  bus.on('google:auth-changed', updateActiveAppMenus);

  function showDropdown(key, anchorEl) {
    if (openMenuKey === key && !dropdown.classList.contains('hidden')) {
      hideDropdown();
      return;
    }
    closeAllOverlays();
    openMenuKey = key;

    const focused = wm.getFocusedWindow();
    let items = [];

    if (key === 'system') {
      items = [
        { label: 'About Zenith OS', fn: () => bus.emit('app:launch', { appId: 'sysinfo' }) },
        { label: 'First-Launch Setup...', fn: () => openWelcomeWizard?.({ replay: true }) },
        { divider: true },
        { label: 'System Settings...', fn: () => bus.emit('app:launch', { appId: 'settings' }) },
        { label: 'Command Center', shortcut: 'Ctrl+Space', fn: () => toggleOverlay('spotlight') },
        { label: 'Widget Studio...', fn: () => openWidgetStudio?.() },
        { label: 'Universal Clipboard...', fn: () => bus.emit('app:launch', { appId: 'clipboard' }) },
        { label: 'App Store...', fn: () => bus.emit('app:launch', { appId: 'appstore' }) },
        { label: 'Creator Hub...', fn: () => bus.emit('app:launch', { appId: 'creatorhub' }) },
        { label: 'Automations...', fn: () => bus.emit('app:launch', { appId: 'shortcuts' }) },
        { label: 'Activity Monitor...', fn: () => bus.emit('app:launch', { appId: 'monitor' }) },
        { label: 'Cloud Sync & Devices...', fn: () => bus.emit('app:launch', { appId: 'sync' }) },
        { label: 'Beam Share (P2P)...', fn: () => bus.emit('app:launch', { appId: 'share' }) },
        { label: 'Backup & Recovery...', fn: () => bus.emit('app:launch', { appId: 'backup' }) },
        { label: 'Developer Mode & Services...', fn: () => bus.emit('app:launch', { appId: 'devtools', context: { tab: 'services' } }) },
        {
          label: safeMode ? 'Exit Safe Recovery Mode' : 'Restart in Safe Recovery Mode...',
          fn: () => {
            const u = new URL(location.href);
            if (safeMode) u.searchParams.delete('safemode');
            else u.searchParams.set('safemode', '1');
            location.href = u.toString();
          },
        },
        { divider: true },
        { label: 'Mission Control', shortcut: 'F3', fn: () => toggleOverlay('mission-control') },
        { label: 'Switch Profile / Lock Screen', shortcut: 'Alt+L', fn: () => bus.emit('system:lock') },
        { divider: true },
        {
          label: 'Factory Reset...',
          fn: () =>
            window.__showAetherConfirm(
              'Factory Reset Zenith OS?',
              'All saved files, notes, mail, music, workflows, widgets, vault entries, and settings will be cleared.',
              async () => {
                await factoryResetAll();
                window.location.reload();
              }
            ),
        },
      ];
    } else if (key === 'file') {
      const canSaveInApp = focused && ['notes', 'writer', 'code', 'textedit'].includes(focused.appId);
      items = [
        ...(canSaveInApp
          ? [
              { label: `Save in ${focused.title.split(' — ')[0]}`, shortcut: 'Ctrl+S', fn: () => bus.emit('app:menu-action', { appId: focused.appId, windowId: focused.id, action: 'save' }) },
              { label: `New Item in ${focused.title.split(' — ')[0]}`, fn: () => bus.emit('app:menu-action', { appId: focused.appId, windowId: focused.id, action: 'new' }) },
              { divider: true },
            ]
          : []),
        { label: 'New Files Window', fn: () => bus.emit('app:launch', { appId: 'finder' }) },
        { label: 'New Compass Browser', fn: () => bus.emit('app:launch', { appId: 'browser' }) },
        { label: 'New Mail Message', fn: () => bus.emit('app:launch', { appId: 'mail', context: { composeTo: '' } }) },
        { label: 'New Note', fn: () => bus.emit('app:launch', { appId: 'notes' }) },
        { label: 'New Writer Document', fn: () => bus.emit('app:launch', { appId: 'writer' }) },
        { label: 'New Code File', fn: () => bus.emit('app:launch', { appId: 'code' }) },
        { divider: true },
        { label: 'Close Active Window', shortcut: 'Alt+W', disabled: !focused, fn: () => focused && wm.close(focused.id) },
      ];
    } else if (key === 'edit') {
      const canTarget = Boolean(lastEditableEl && document.contains(lastEditableEl));
      const readSelectionText = () => {
        if (canTarget && (lastEditableEl.tagName === 'INPUT' || lastEditableEl.tagName === 'TEXTAREA')) {
          const s = lastEditableEl.selectionStart ?? 0;
          const e = lastEditableEl.selectionEnd ?? 0;
          return lastEditableEl.value.slice(s, e);
        }
        return window.getSelection()?.toString() || '';
      };
      items = [
        {
          label: 'Cut',
          shortcut: 'Ctrl+X',
          disabled: !canTarget,
          fn: () => {
            if (!canTarget) return;
            lastEditableEl.focus();
            const sel = readSelectionText();
            if (sel) copyTextEverywhere(sel);
            try { document.execCommand('cut'); } catch {}
          },
        },
        {
          label: 'Copy',
          shortcut: 'Ctrl+C',
          fn: () => {
            if (canTarget) lastEditableEl.focus();
            const sel = readSelectionText();
            if (sel) copyTextEverywhere(sel);
            try { document.execCommand('copy'); } catch {}
          },
        },
        {
          label: 'Paste',
          shortcut: 'Ctrl+V',
          disabled: !canTarget,
          fn: async () => {
            if (!canTarget) return;
            lastEditableEl.focus();
            let text = '';
            try {
              if (navigator.clipboard?.readText) text = await navigator.clipboard.readText();
            } catch {}
            if (!text) {
              const hist = await getClipboardHistory().catch(() => []);
              text = hist[0]?.text || '';
            }
            if (text && (lastEditableEl.tagName === 'INPUT' || lastEditableEl.tagName === 'TEXTAREA')) {
              const s = lastEditableEl.selectionStart ?? lastEditableEl.value.length;
              const e = lastEditableEl.selectionEnd ?? lastEditableEl.value.length;
              lastEditableEl.value = lastEditableEl.value.slice(0, s) + text + lastEditableEl.value.slice(e);
              lastEditableEl.selectionStart = lastEditableEl.selectionEnd = s + text.length;
              lastEditableEl.dispatchEvent(new Event('input', { bubbles: true }));
            } else if (text) {
              try { document.execCommand('insertText', false, text); } catch {}
            }
          },
        },
        {
          label: 'Select All',
          shortcut: 'Ctrl+A',
          disabled: !canTarget,
          fn: () => {
            if (!canTarget) return;
            lastEditableEl.focus();
            if (typeof lastEditableEl.select === 'function') lastEditableEl.select();
            else { try { document.execCommand('selectAll'); } catch {} }
          },
        },
        { divider: true },
        { label: 'Universal Clipboard History...', fn: () => bus.emit('app:launch', { appId: 'clipboard' }) },
      ];
    } else if (key === 'view') {
      const dockPos = sysState.prefs.dockPosition || 'bottom';
      items = [
        {
          label: sysState.prefs.theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode',
          fn: () => sysState.updatePref({ theme: sysState.prefs.theme === 'dark' ? 'light' : 'dark' }),
        },
        {
          label: sysState.prefs.highContrast ? 'Disable High Contrast' : 'Enable High Contrast',
          fn: () => sysState.updatePref({ highContrast: !sysState.prefs.highContrast }),
        },
        { divider: true },
        {
          label: `${sysState.prefs.stageManagerEnabled ? '✓ ' : ''}Stage Manager Strip`,
          fn: () => sysState.updatePref({ stageManagerEnabled: !sysState.prefs.stageManagerEnabled }),
        },
        {
          label: sysState.prefs.dockAutoHide ? 'Disable Dock Auto-Hide' : 'Enable Dock Auto-Hide',
          fn: () => sysState.updatePref({ dockAutoHide: !sysState.prefs.dockAutoHide }),
        },
        {
          label: `${sysState.prefs.dockMagnification !== false ? '✓ ' : ''}Dock Hover Magnification`,
          fn: () => sysState.updatePref({ dockMagnification: sysState.prefs.dockMagnification === false }),
        },
        {
          label: `${dockPos === 'bottom' ? '✓ ' : ''}Dock on Bottom`,
          fn: () => sysState.updatePref({ dockPosition: 'bottom' }),
        },
        {
          label: `${dockPos === 'left' ? '✓ ' : ''}Dock on Left`,
          fn: () => sysState.updatePref({ dockPosition: 'left' }),
        },
        {
          label: `${dockPos === 'right' ? '✓ ' : ''}Dock on Right`,
          fn: () => sysState.updatePref({ dockPosition: 'right' }),
        },
        { divider: true },
        { label: 'Widget Studio...', fn: () => openWidgetStudio?.() },
        { label: 'Show Launchpad', fn: () => toggleOverlay('launchpad') },
        { label: 'Show Command Center', shortcut: 'Ctrl+Space', fn: () => toggleOverlay('spotlight') },
        { label: 'Show Mission Control', shortcut: 'F3', fn: () => toggleOverlay('mission-control') },
      ];
    } else if (key === 'help') {
      items = [
        { label: 'Zenith Help Center', fn: () => bus.emit('app:launch', { appId: 'help' }) },
        { label: 'Keyboard Shortcuts Reference', fn: () => bus.emit('app:launch', { appId: 'help', context: { tab: 'shortcuts' } }) },
        { label: 'Automations & Shortcut Studio...', fn: () => bus.emit('app:launch', { appId: 'shortcuts' }) },
        { divider: true },
        { label: 'System Diagnostics & Event Bus...', fn: () => bus.emit('app:launch', { appId: 'devtools', context: { tab: 'events' } }) },
        { label: 'Backup & Recovery...', fn: () => bus.emit('app:launch', { appId: 'backup' }) },
        { label: 'About Zenith OS', fn: () => bus.emit('app:launch', { appId: 'sysinfo' }) },
      ];
    } else if (key === 'window') {
      items = [
        { label: 'Minimize', shortcut: 'Alt+M', disabled: !focused, fn: () => focused && wm.minimize(focused.id) },
        { label: 'Maximize / Restore', disabled: !focused, fn: () => focused && wm.toggleMaximize(focused.id) },
        { label: 'Toggle Fullscreen', disabled: !focused, fn: () => focused && wm.toggleFullscreen(focused.id) },
        { divider: true },
        { label: 'Tile Window to Left', disabled: !focused, fn: () => focused && wm.snapWindow(focused.id, 'left') },
        { label: 'Tile Window to Right', disabled: !focused, fn: () => focused && wm.snapWindow(focused.id, 'right') },
        { divider: true },
        ...sysState.prefs.spaces.map((sp) => ({
          label: `Move to ${sp.name}`,
          disabled: !focused,
          fn: () => focused && wm.moveWindowToSpace(focused.id, sp.id),
        })),
      ];
    } else if (key === 'account') {
      const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
      const zMail = gAcc ? sysState.zenithMailAccount : null;
      const canGoogleAuth = sysState.canUseGoogleAuth();
      const profiles = sysState.getProfiles();
      items = [
        {
          label: gAcc
            ? `Google: ${gAcc.email || gAcc.displayName}`
            : `Local Profile: ${sysState.prefs.guestMode ? 'Guest' : sysState.prefs.userName}`,
          disabled: true,
        },
        ...(gAcc
          ? [
              {
                label: `Zenith ID: ${zMail?.address || 'Provisioning…'}`,
                fn: () => bus.emit('app:launch', { appId: 'mail' }),
              },
            ]
          : []),
        ...(canGoogleAuth
          ? [
              {
                label: gAcc ? 'Switch Google Account...' : 'Sign in with Google...',
                fn: () => {
                  if (!sysState.switchGoogleAccount()) {
                    bus.emit('app:launch', { appId: 'settings', context: { tab: 'security' } });
                  }
                },
              },
              ...(gAcc
                ? [
                    {
                      label: 'Open Zenith Mail...',
                      fn: () => bus.emit('app:launch', { appId: 'mail' }),
                    },
                    {
                      label: 'Cloud Sync & Devices...',
                      fn: () => bus.emit('app:launch', { appId: 'sync' }),
                    },
                    {
                      label: 'Sign Out of Google...',
                      fn: () =>
                        window.__showAetherConfirm(
                          'Sign Out of Google?',
                          'You will sign out of Google on this session. Local IndexedDB files stay on this device.',
                          () => sysState.signOutGoogle()
                        ),
                    },
                  ]
                : []),
            ]
          : []),
        { divider: true },
        {
          label: 'Accounts, Profiles & Passcode...',
          fn: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'security' } }),
        },
        {
          label: 'Lock Screen & Sign-In Options',
          shortcut: 'Alt+L',
          fn: () => bus.emit('system:lock'),
        },
        { divider: true },
        ...profiles.map((pr) => ({
          label: `${!sysState.prefs.guestMode && sysState.prefs.activeProfileId === pr.id ? '✓ ' : ''}Profile: ${pr.name}`,
          fn: () => sysState.switchProfile(pr.id, false),
        })),
        {
          label: `${sysState.prefs.guestMode ? '✓ ' : ''}Guest Session`,
          fn: () => sysState.switchProfile('guest', true),
        },
      ];
    } else if (key === 'app' && focused) {
      items = getAppMenuItems(focused.appId, focused.id);
    }

    dropdown.innerHTML = items
      .map((it, i) =>
        it.divider
          ? '<div class="menu-divider" role="separator"></div>'
          : `<button class="menu-item" role="menuitem" data-idx="${i}" ${it.disabled ? 'disabled' : ''}>
               <span>${escapeHtml(it.label)}</span>
               ${it.shortcut ? `<span class="menu-item-shortcut">${escapeHtml(it.shortcut)}</span>` : ''}
             </button>`
      )
      .join('');

    const rect = anchorEl.getBoundingClientRect();
    dropdown.style.top = `${rect.bottom + 4}px`;
    dropdown.style.left = `${Math.min(window.innerWidth - 230, Math.max(8, rect.left))}px`;
    dropdown.classList.remove('hidden');

    clearExpandedStates();
    lastMenuAnchor = anchorEl;
    anchorEl.setAttribute('aria-expanded', 'true');

    const menuButtons = Array.from(dropdown.querySelectorAll('.menu-item'));
    menuButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = items[Number(btn.dataset.idx)];
        hideDropdown();
        if (item?.fn) item.fn();
      });
    });

    const firstEnabled = menuButtons.find((b) => !b.disabled);
    if (firstEnabled) setTimeout(() => firstEnabled.focus(), 0);
  }

  function clearExpandedStates() {
    brandBtn?.setAttribute('aria-expanded', 'false');
    profilePill?.setAttribute('aria-expanded', 'false');
    appMenuWrap.querySelectorAll('[data-menu]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
  }

  function renderLiveActivitiesUI() {
    if (!liveBtn || !liveLabel || !livePopover) return;
    const list = liveActivities.list();
    liveBtn.classList.toggle('hidden', list.length === 0);
    if (list.length === 0) {
      livePopover.classList.add('hidden');
      liveBtn.setAttribute('aria-expanded', 'false');
      return;
    }
    const top = list[0];
    liveLabel.textContent = list.length === 1 ? top.title.slice(0, 26) : `${list.length} Live Activities`;
    if (livePopover.classList.contains('hidden')) return;
    livePopover.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <strong style="font-size:13px;">Live Activities (${list.length})</strong>
        <button type="button" class="btn btn-secondary" id="live-pop-close" style="min-height:22px;padding:1px 8px;font-size:11px;">Close</button>
      </div>
      ${list
        .map(
          (a) => `
        <div class="live-activity-card">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
            <strong style="font-size:12.5px;">${escapeHtml(a.title)}</strong>
            ${a.progress !== null && a.progress !== undefined ? `<span class="mono" style="font-size:11px;">${Math.round(a.progress)}%</span>` : ''}
          </div>
          ${a.subtitle ? `<div style="font-size:11px;color:var(--text-secondary);">${escapeHtml(a.subtitle)}</div>` : ''}
          ${
            a.progress !== null && a.progress !== undefined
              ? `<div class="live-activity-bar"><span style="width:${Math.max(4, Math.min(100, a.progress))}%;"></span></div>`
              : a.indeterminate
              ? `<div class="live-activity-bar"><span style="width:45%;"></span></div>`
              : ''
          }
          <div style="display:flex;gap:6px;justify-content:flex-end;margin-top:2px;">
            ${a.appId ? `<button type="button" class="btn btn-primary live-act-open" data-id="${escapeHtml(a.id)}" style="min-height:24px;padding:2px 9px;font-size:11px;">Open App</button>` : ''}
            ${a.onCancel ? `<button type="button" class="btn btn-secondary live-act-cancel" data-id="${escapeHtml(a.id)}" style="min-height:24px;padding:2px 9px;font-size:11px;">Stop</button>` : ''}
          </div>
        </div>`
        )
        .join('')}
    `;
    livePopover.querySelector('#live-pop-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      livePopover.classList.add('hidden');
      liveBtn.setAttribute('aria-expanded', 'false');
    });
    livePopover.querySelectorAll('.live-act-open').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = liveActivities.list().find((x) => x.id === btn.dataset.id);
        livePopover.classList.add('hidden');
        liveBtn.setAttribute('aria-expanded', 'false');
        if (act?.appId) bus.emit('app:launch', { appId: act.appId, context: act.context || undefined });
      })
    );
    livePopover.querySelectorAll('.live-act-cancel').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const act = liveActivities.list().find((x) => x.id === btn.dataset.id);
        try { act?.onCancel?.(); } catch {}
      })
    );
  }

  function hideDropdown({ restoreFocus = false } = {}) {
    openMenuKey = null;
    dropdown.classList.add('hidden');
    if (livePopover) livePopover.classList.add('hidden');
    clearExpandedStates();
    if (restoreFocus && lastMenuAnchor && document.contains(lastMenuAnchor)) {
      lastMenuAnchor.focus();
    }
    lastMenuAnchor = null;
  }

  dropdown.addEventListener('keydown', (e) => {
    if (dropdown.classList.contains('hidden')) return;
    const enabled = Array.from(dropdown.querySelectorAll('.menu-item:not(:disabled)'));
    if (!enabled.length) return;
    const idx = enabled.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      enabled[(idx + 1 + enabled.length) % enabled.length].focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      enabled[(idx - 1 + enabled.length) % enabled.length].focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      enabled[0].focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      enabled[enabled.length - 1].focus();
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      hideDropdown({ restoreFocus: true });
    }
  });

  brandBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    showDropdown('system', brandBtn);
  });

  focusPill?.addEventListener('click', () => {
    const fp = sysState.prefs.focusProfile || {};
    sysState.stopFocusMode();
    if (fp.previousSpace && fp.previousSpace !== sysState.prefs.activeSpace) {
      wm.switchSpace(fp.previousSpace);
    }
  });

  profilePill?.addEventListener('click', (e) => {
    e.stopPropagation();
    showDropdown('account', profilePill);
  });
  clipBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    hideDropdown();
    bus.emit('app:launch', { appId: 'clipboard' });
  });

  spacesBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hideDropdown();
    toggleOverlay('mission-control');
  });

  spotlightBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hideDropdown();
    toggleOverlay('spotlight');
  });

  ccBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hideDropdown();
    toggleOverlay('control-center');
  });

  ncBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    hideDropdown();
    toggleOverlay('notification-center');
  });

  document.addEventListener('click', () => hideDropdown());

  liveBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    const opening = livePopover?.classList.contains('hidden');
    hideDropdown();
    if (opening && livePopover) {
      livePopover.classList.remove('hidden');
      liveBtn.setAttribute('aria-expanded', 'true');
      renderLiveActivitiesUI();
    }
  });
  livePopover?.addEventListener('click', (e) => e.stopPropagation());

  bus.on('live-activities:changed', renderLiveActivitiesUI);
  bus.on('wm:focused', updateActiveAppMenus);
  bus.on('wm:changed', updateActiveAppMenus);
  bus.on('prefs:changed', updateActiveAppMenus);
  bus.on('focus:tick', () => {
    if (focusPill && focusPillLabel && sysState.prefs.focusProfile?.active) {
      const fp = sysState.prefs.focusProfile;
      const rem = fp.until ? formatFocusRemaining(fp.until) : '';
      focusPillLabel.textContent = `Focus: ${fp.name || 'Deep Work'}${rem ? ` · ${rem}` : ''}`;
    }
  });
  updateActiveAppMenus();
  renderLiveActivitiesUI();

  return { hideDropdown };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
