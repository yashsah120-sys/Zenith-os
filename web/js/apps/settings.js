import {
  sysState,
  WALLPAPERS,
  ACCENT_COLORS,
  DEFAULT_PINNED_DOCK,
  diagLogs,
  formatFocusRemaining,
  validatePortablePrefsSnapshot,
  redactSecrets,
  LANGUAGE_CATALOG,
  REGION_CATALOG,
  getRegionalDefaults,
  CONTROL_CENTER_MODULE_DEFS,
  DEFAULT_CONTROL_CENTER_MODULES,
  SYSTEM_RELEASE_NOTES,
} from '../core/state.js';
import {
  factoryResetAll,
  getStoreStats,
  getAllAppKvEntries,
  deleteAppData,
  prefsStorage,
  STORES,
  dbClear,
  createAppStorage,
  probeStorageCapabilities,
  listRestorePoints,
  createRestorePoint,
  previewRestorePoint,
  restoreFromRestorePoint,
  deleteRestorePoint,
  getDiagnosticEvents,
} from '../core/storage.js';
import { vfs } from '../core/fs.js';
import { wm } from '../wm/window-manager.js';
import { bus } from '../core/events.js';
import { getEffectiveShortcuts, eventToCombo, findShortcutConflict } from '../core/shortcuts-registry.js';
import { getAvailableApps, getAppById } from './registry.js';
import { STORE_CATALOG } from './app-store.js';
import { getAllExtensions, setExtensionPermission, saveExtension } from '../core/extensions.js';
import { permissions } from '../core/permissions.js';
import { dialogService } from '../core/dialogs.js';
import { PLATFORM_VERSION } from '../core/runtime.js';
import { services } from '../core/services.js';
import { getTimelineEntries, deleteTimelineEntry, clearTimeline } from '../core/timeline.js';
import {
  SETTINGS_GROUPS,
  SETTINGS_CATEGORIES,
  getCategoryById,
  searchSettingsIndex,
} from '../core/settings-catalog.js';
import {
  pickFromApp,
  startPickerSession,
  setWallpaperFromImage,
  renderCompanionStrip,
  bindCompanionStrip,
} from '../core/interconnect.js';
import {
  getSystemCapabilities,
  readSystemHardwareStatus,
  applySystemControlAction,
  openNativeDeviceSettings,
  requestWebBluetoothDevice,
} from '../core/system-controls.js';
import { syncEngine } from '../core/sync-engine.js';
import {
  ENVIRONMENT_PRESETS,
  applyDesktopEnvironment,
  saveCustomEnvironment,
  listCustomEnvironments,
  deleteCustomEnvironment,
} from '../core/environments.js';
import {
  getWebPublishingStatus,
  initWebAds,
  isValidAdSensePublisherId,
} from '../core/web-ads.js';

function normalizeSettingsTab(rawTab) {
  const t = String(rawTab || '').trim().toLowerCase();
  if (!t) return 'appearance';
  if (t === 'security' || t === 'accounts' || t === 'profiles') return 'users';
  if (t === 'system' || t === 'updates' || t === 'recovery') return 'backup';
  if (t === 'files' || t === 'associations') return 'apps';
  if (t === 'continuity') return 'clipboard';
  if (SETTINGS_CATEGORIES.some((c) => c.id === t)) return t;
  return 'appearance';
}

export function mountSettings(container, winObj, launchContext, appCtx) {
  let tab = normalizeSettingsTab(launchContext?.tab);
  let inspectedAppId = launchContext?.highlightAppId || 'finder';
  let searchQuery = '';
  let selectedHitIdx = 0;
  let pendingSettingId = launchContext?.settingId || null;
  let mobileDetail = Boolean(launchContext?.tab || launchContext?.settingId || launchContext?.wallpaperNodeId);

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.wallpaperNodeId) {
      const node = await vfs.getNode(ctx.wallpaperNodeId);
      if (node && node.content) {
        await setWallpaperFromImage({
          src: node.content,
          name: node.name,
          nodeId: node.id,
          sourceApp: 'finder',
          spaceId: ctx.spaceId || null,
        });
      }
      tab = 'wallpaper';
      mobileDetail = true;
      searchQuery = '';
      render();
      return;
    }
    if (ctx.highlightAppId) inspectedAppId = ctx.highlightAppId;
    if (ctx.settingId) pendingSettingId = ctx.settingId;
    if (ctx.tab) {
      tab = normalizeSettingsTab(ctx.tab);
      mobileDetail = true;
      searchQuery = '';
    }
    render();
  }

  function highlightPendingSetting(bodyEl) {
    if (!pendingSettingId) return;
    const targetId = pendingSettingId;
    pendingSettingId = null;
    requestAnimationFrame(() => {
      const target = bodyEl.querySelector(`[data-setting-id="${CSS.escape(targetId)}"]`);
      if (!target) return;
      target.scrollIntoView({ behavior: sysState.prefs.reducedMotion ? 'auto' : 'smooth', block: 'center' });
      target.classList.remove('setting-highlight-pulse');
      void target.offsetWidth;
      target.classList.add('setting-highlight-pulse');
    });
  }

  async function render() {
    const p = sysState.prefs;
    const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
    const activeCat = getCategoryById(tab);
    winObj.setTitle(`Zenith Settings — ${searchQuery ? 'Search' : activeCat.title}`);

    const avatarHtml = p.avatarImage
      ? `<img src="${escapeHtml(p.avatarImage)}" alt="" style="width:100%;height:100%;object-fit:cover;">`
      : gAcc?.photoUrl
      ? `<img src="${escapeHtml(gAcc.photoUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;">`
      : escapeHtml((gAcc?.displayName || p.userName || 'Z')[0].toUpperCase());

    const navHtml = SETTINGS_GROUPS.map((grp) => {
      const cats = SETTINGS_CATEGORIES.filter((c) => c.group === grp.id);
      if (!cats.length) return '';
      return `
        <div class="macos-nav-group">${escapeHtml(grp.label)}</div>
        ${cats
          .map(
            (c) => `
          <button type="button" class="macos-nav-item ${!searchQuery && tab === c.id ? 'active' : ''}" data-tab="${c.id}">
            <span class="macos-nav-icon" style="background:${c.iconBg || 'linear-gradient(145deg,#8e8e93,#6366f1)'};" aria-hidden="true">${c.iconSvg || c.icon}</span>
            <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(c.title)}</span>
          </button>`
          )
          .join('')}
      `;
    }).join('');

    const headerIconBadge = searchQuery
      ? `<span class="macos-nav-icon" style="width:28px;height:28px;border-radius:7px;background:linear-gradient(145deg,#64748b,#475569);" aria-hidden="true">${SETTINGS_CATEGORIES.find((c) => c.id === 'spotlight')?.iconSvg || '🔎'}</span>`
      : `<span class="macos-nav-icon" style="width:28px;height:28px;border-radius:7px;background:${activeCat.iconBg || 'linear-gradient(145deg,#8e8e93,#6366f1)'};" aria-hidden="true">${activeCat.iconSvg || activeCat.icon}</span>`;

    container.innerHTML = `
      <div class="macos-settings-shell ${mobileDetail ? 'mobile-detail' : ''}">
        <aside class="macos-settings-sidebar">
          <div class="macos-settings-search-wrap">
            <button type="button" class="macos-settings-profile-mini" id="settings-profile-jump">
              <div style="width:34px;height:34px;border-radius:50%;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;font-weight:800;overflow:hidden;flex-shrink:0;">
                ${avatarHtml}
              </div>
              <div style="min-width:0;flex:1;">
                <div style="font-size:12.5px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(gAcc?.displayName || p.userName || 'Zenith User')}</div>
                <div style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${gAcc ? escapeHtml(sysState.zenithMailAccount?.address || gAcc.email) : p.guestMode ? 'Guest Session' : 'Local Zenith Profile'}</div>
              </div>
            </button>
            <div style="position:relative;display:flex;align-items:center;">
              <input type="search" class="app-input" id="settings-search" placeholder="Search settings..." value="${escapeHtml(searchQuery)}" style="width:100%;padding-right:26px;" aria-label="Search settings" />
              ${
                searchQuery
                  ? `<button type="button" id="settings-search-clear" title="Clear search" aria-label="Clear search" style="position:absolute;right:6px;border:none;background:transparent;cursor:pointer;color:var(--text-muted);font-size:13px;">✕</button>`
                  : ''
              }
            </div>
          </div>
          <nav class="macos-settings-nav" aria-label="Settings Categories">
            ${navHtml}
          </nav>
        </aside>
        <section class="macos-settings-main">
          <div class="macos-settings-header">
            <button type="button" class="btn btn-secondary macos-settings-back" id="settings-mobile-back">← Categories</button>
            ${headerIconBadge}
            <div style="min-width:0;flex:1;">
              <div style="font-weight:700;font-size:15px;">${searchQuery ? `Search Results for “${escapeHtml(searchQuery)}”` : escapeHtml(activeCat.title)}</div>
              <div style="font-size:11.5px;color:var(--text-secondary);">${searchQuery ? 'Press ↑/↓ and Enter to jump to a setting' : escapeHtml(activeCat.subtitle)}</div>
            </div>
            <button type="button" class="btn btn-secondary" id="settings-open-help" title="Open Help for this section" aria-label="Open Help" style="min-height:28px;padding:3px 10px;font-size:12px;">? Help</button>
          </div>
          <div class="app-scroll" id="settings-body"></div>
        </section>
      </div>
    `;

    const searchInput = container.querySelector('#settings-search');
    const body = container.querySelector('#settings-body');

    container.querySelector('#settings-open-help')?.addEventListener('click', () => {
      const q = tab === 'appearance' || tab === 'focus' ? 'theme' : tab === 'clipboard' || tab === 'backup' ? 'time machine' : tab === 'quality' ? 'quality' : '';
      bus.emit('app:launch', { appId: 'help', context: { tab: 'guides', query: q } });
    });
    container.querySelector('#settings-profile-jump')?.addEventListener('click', () => {
      searchQuery = '';
      tab = 'users';
      mobileDetail = true;
      render();
    });
    container.querySelector('#settings-mobile-back')?.addEventListener('click', () => {
      mobileDetail = false;
      render();
    });
    container.querySelector('#settings-search-clear')?.addEventListener('click', () => {
      searchQuery = '';
      selectedHitIdx = 0;
      render();
    });
    container.querySelectorAll('.macos-nav-item').forEach((btn) =>
      btn.addEventListener('click', () => {
        searchQuery = '';
        tab = btn.dataset.tab;
        mobileDetail = true;
        render();
      })
    );

    searchInput.addEventListener('input', () => {
      searchQuery = searchInput.value;
      selectedHitIdx = 0;
      mobileDetail = true;
      renderSearchPane(body);
    });
    searchInput.addEventListener('keydown', (e) => {
      if (!searchQuery.trim()) return;
      const hits = searchSettingsIndex(searchQuery, 20);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        selectedHitIdx = Math.min(Math.max(0, hits.length - 1), selectedHitIdx + 1);
        renderSearchPane(body);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        selectedHitIdx = Math.max(0, selectedHitIdx - 1);
        renderSearchPane(body);
      } else if (e.key === 'Enter' && hits[selectedHitIdx]) {
        e.preventDefault();
        openSearchHit(hits[selectedHitIdx]);
      } else if (e.key === 'Escape') {
        searchQuery = '';
        render();
      }
    });

    if (searchQuery.trim()) {
      renderSearchPane(body);
      searchInput.focus();
      searchInput.setSelectionRange(searchInput.value.length, searchInput.value.length);
      return;
    }

    if (tab === 'appearance') renderAppearance(body);
    else if (tab === 'wallpaper') renderWallpaper(body);
    else if (tab === 'dock') renderDock(body);
    else if (tab === 'displays') renderDisplays(body);
    else if (tab === 'notifications') await renderNotifications(body);
    else if (tab === 'sound') renderSound(body);
    else if (tab === 'focus') renderFocus(body);
    else if (tab === 'general') renderGeneral(body);
    else if (tab === 'menubar') renderMenuBarSettings(body);
    else if (tab === 'network') await renderNetwork(body);
    else if (tab === 'bluetooth') renderBluetooth(body);
    else if (tab === 'spotlight') renderSpotlightSettings(body);
    else if (tab === 'clipboard') await renderClipboardSettings(body);
    else if (tab === 'privacy') await renderPrivacy(body);
    else if (tab === 'users') renderUsersAccounts(body);
    else if (tab === 'apps') await renderAppsAssociations(body);
    else if (tab === 'shortcuts') renderShortcutsStudio(body);
    else if (tab === 'accessibility') renderAccessibility(body);
    else if (tab === 'storage') await renderStorage(body);
    else if (tab === 'backup') await renderBackupRecovery(body);
    else if (tab === 'quality') await renderQualityCenter(body);
    else await renderAbout(body);

    highlightPendingSetting(body);
  }

  function openSearchHit(hit) {
    searchQuery = '';
    tab = normalizeSettingsTab(hit.tab);
    pendingSettingId = hit.settingId || null;
    mobileDetail = true;
    render();
  }

  function renderSearchPane(body) {
    const hits = searchSettingsIndex(searchQuery, 20);
    if (!hits.length) {
      body.innerHTML = `<div style="padding:28px;color:var(--text-secondary);">No settings matched “${escapeHtml(searchQuery)}”. Try “wallpaper”, “24-hour”, “touch”, “permissions”, or “backup”.</div>`;
      return;
    }
    body.innerHTML = `
      <div class="macos-settings-search-results">
        ${hits
          .map(
            (h, idx) => `
          <button type="button" class="macos-search-hit ${idx === selectedHitIdx ? 'active' : ''}" data-hit="${idx}">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <span class="macos-nav-icon" style="width:26px;height:26px;border-radius:7px;background:${h.categoryIconBg || 'linear-gradient(145deg,#8e8e93,#6366f1)'};" aria-hidden="true">${h.categoryIconSvg || h.categoryIcon}</span>
              <div style="min-width:0;">
                <div style="font-weight:700;font-size:13.5px;">${escapeHtml(h.title)}</div>
                <div style="font-size:11.5px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(h.categoryTitle)} · ${escapeHtml(h.summary)}</div>
              </div>
            </div>
            <span style="font-size:12px;color:var(--accent);font-weight:600;">Open →</span>
          </button>`
          )
          .join('')}
      </div>
    `;
    body.querySelectorAll('.macos-search-hit').forEach((btn) =>
      btn.addEventListener('click', () => openSearchHit(hits[Number(btn.dataset.hit)]))
    );
  }

  function renderAppearance(body) {
    const p = sysState.prefs;
    const isGlass = p.translucency !== false && !p.reducedTransparency;
    const customThemes = Array.isArray(p.customThemes) ? p.customThemes : [];
    const activeWall = WALLPAPERS.find((w) => w.id === p.wallpaperId) || WALLPAPERS[0];
    const previewWallStyle = p.customWallpaper
      ? `background-image:url("${escapeHtml(p.customWallpaper)}")`
      : activeWall.src
      ? `background-image:url('${activeWall.src}')`
      : `background:${activeWall.gradient}`;

    body.innerHTML = `
      <div class="settings-group theme-live-preview-card">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Live Appearance Preview</div>
            <div style="font-size:11.5px;color:var(--text-secondary);">Theme: ${escapeHtml(p.theme || 'dark')} · ${isGlass ? 'Liquid Glass' : 'Opaque'} · Density: ${escapeHtml(p.density || 'cozy')}</div>
          </div>
          <button class="btn btn-secondary" id="app-reset-default-theme" style="min-height:28px;padding:3px 10px;font-size:12px;">Reset Default Theme</button>
        </div>
        <div class="welcome-preview-stage ${document.documentElement.getAttribute('data-theme') === 'light' ? 'is-light' : 'is-dark'}" style="${previewWallStyle}; --preview-accent:${escapeHtml(p.accentColor || '#0a84ff')}; height:136px;">
          <div class="wp-menubar">
            <span>Zenith OS</span>
            <span>${escapeHtml(p.userName || 'Zenith User')}</span>
          </div>
          <div class="wp-window">
            <div class="wp-win-bar">
              <span class="wp-dot" style="background:#ff5f57"></span>
              <span class="wp-dot" style="background:#febc2e"></span>
              <span class="wp-dot" style="background:#28c840"></span>
              <span class="wp-win-title">Theme Preview</span>
            </div>
            <div class="wp-win-body">
              <div class="wp-pill" style="background:${escapeHtml(p.accentColor || '#0a84ff')};">Primary Action</div>
              <div class="wp-line"></div>
              <div class="wp-line short"></div>
            </div>
          </div>
          <div class="wp-dock">
            <span class="wp-dock-icon"></span>
            <span class="wp-dock-icon" style="background:${escapeHtml(p.accentColor || '#0a84ff')};"></span>
            <span class="wp-dock-icon"></span>
          </div>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-theme-mode">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Theme Mode</div>
            <div style="font-size:12px; color:var(--text-secondary);">Light, Dark, or Auto synced with your device’s color scheme</div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn ${p.theme === 'light' ? 'btn-primary' : 'btn-secondary'}" data-theme-set="light">Light</button>
            <button class="btn ${p.theme === 'dark' ? 'btn-primary' : 'btn-secondary'}" data-theme-set="dark">Dark</button>
            <button class="btn ${p.theme === 'auto' ? 'btn-primary' : 'btn-secondary'}" data-theme-set="auto">Auto</button>
          </div>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-accent-color">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Accent Color</div>
            <div style="font-size:12px; color:var(--text-secondary);">Highlight color for selections, toggles, and active sidebar items</div>
          </div>
          <div class="swatch-row">
            ${ACCENT_COLORS.map((c) => `<button class="accent-swatch ${p.accentColor === c.hex ? 'active' : ''}" style="background:${c.hex}" data-accent="${c.hex}" title="${c.name}" aria-label="${c.name} accent"></button>`).join('')}
          </div>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-translucency">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Window & Dock Translucency</div>
            <div style="font-size:12px; color:var(--text-secondary);">Choose Liquid Glass blur or solid opaque surfaces for speed</div>
          </div>
          <button class="btn ${isGlass ? 'btn-primary' : 'btn-secondary'}" id="set-glass">${isGlass ? 'Liquid Glass' : 'Opaque'}</button>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-density">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Control Density</div>
            <div style="font-size:12px; color:var(--text-secondary);">Toolbar spacing and list density across apps</div>
          </div>
          <select class="app-input" id="set-density">
            <option value="compact" ${p.density === 'compact' ? 'selected' : ''}>Compact</option>
            <option value="cozy" ${!p.density || p.density === 'cozy' ? 'selected' : ''}>Comfortable (Default)</option>
            <option value="spacious" ${p.density === 'spacious' ? 'selected' : ''}>Spacious</option>
          </select>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-theme-studio">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Theme Studio — Custom Saved Presets (${customThemes.length})</div>
            <div style="font-size:12px;color:var(--text-secondary);">Save combinations of theme mode, accent color, translucency, density, and wallpaper.</div>
          </div>
          <button class="btn btn-primary" id="app-save-theme">+ Save Current Theme…</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
          ${
            customThemes.length === 0
              ? '<div style="font-size:12px;color:var(--text-secondary);">No custom themes saved yet. Customize colors above and click Save Current Theme.</div>'
              : customThemes
                  .map(
                    (th) => `
                  <div class="settings-row" style="padding:8px 10px;border:1px solid var(--divider);border-radius:10px;gap:8px;flex-wrap:wrap;">
                    <div style="display:flex;align-items:center;gap:8px;min-width:160px;">
                      <span style="width:16px;height:16px;border-radius:50%;background:${escapeHtml(th.accentColor || '#0a84ff')};border:1px solid var(--divider);flex-shrink:0;"></span>
                      <div>
                        <div style="font-weight:600;font-size:13px;">${escapeHtml(th.name)}</div>
                        <div style="font-size:11px;color:var(--text-secondary);">${escapeHtml(th.theme)} · ${th.translucency !== false ? 'Glass' : 'Opaque'} · ${escapeHtml(th.density || 'cozy')}</div>
                      </div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button class="btn btn-primary thm-apply" data-id="${escapeHtml(th.id)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Apply</button>
                      <button class="btn btn-secondary thm-rename" data-id="${escapeHtml(th.id)}" data-name="${escapeHtml(th.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Rename</button>
                      <button class="btn btn-danger thm-del" data-id="${escapeHtml(th.id)}" data-name="${escapeHtml(th.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Delete</button>
                    </div>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;
    body.querySelectorAll('[data-theme-set]').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.updatePref({ theme: b.dataset.themeSet });
        render();
      })
    );
    body.querySelectorAll('[data-accent]').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.updatePref({ accentColor: b.dataset.accent });
        render();
      })
    );
    body.querySelector('#set-glass').addEventListener('click', () => {
      const nextGlass = !(sysState.prefs.translucency !== false && !sysState.prefs.reducedTransparency);
      sysState.updatePref({ translucency: nextGlass, reducedTransparency: !nextGlass });
      render();
    });
    body.querySelector('#set-density').addEventListener('change', (e) => {
      sysState.updatePref({ density: e.target.value });
      render();
    });
    body.querySelector('#app-reset-default-theme')?.addEventListener('click', () => {
      sysState.resetDefaultTheme();
      sysState.showToast('Theme Reset', 'Restored default Zenith appearance.');
      render();
    });
    body.querySelector('#app-save-theme')?.addEventListener('click', async () => {
      const name = await dialogService.prompt({
        title: 'Save Custom Theme',
        message: 'Name this appearance preset:',
        defaultValue: `Custom ${customThemes.length + 1}`,
        placeholder: 'Theme name',
      });
      if (!name || !name.trim()) return;
      sysState.saveCustomTheme(name.trim());
      sysState.showToast('Theme Saved', `Saved "${name.trim()}" to Theme Studio.`);
      render();
    });
    body.querySelectorAll('.thm-apply').forEach((b) =>
      b.addEventListener('click', () => {
        const applied = sysState.applyCustomTheme(b.dataset.id);
        if (applied) sysState.showToast('Theme Applied', `Applied "${applied.name}".`);
        render();
      })
    );
    body.querySelectorAll('.thm-rename').forEach((b) =>
      b.addEventListener('click', async () => {
        const nextName = await dialogService.prompt({
          title: 'Rename Custom Theme',
          defaultValue: b.dataset.name,
          placeholder: 'Theme name',
        });
        if (nextName && nextName.trim()) {
          sysState.renameCustomTheme(b.dataset.id, nextName.trim());
          render();
        }
      })
    );
    body.querySelectorAll('.thm-del').forEach((b) =>
      b.addEventListener('click', () => {
        window.__showAetherConfirm(`Delete theme "${b.dataset.name}"?`, 'Removes this custom preset from Theme Studio.', () => {
          sysState.deleteCustomTheme(b.dataset.id);
          render();
        });
      })
    );
  }

  function renderWallpaper(body) {
    const p = sysState.prefs;
    const activeSp = sysState.getActiveSpace();
    const activeWallObj = WALLPAPERS.find((w) => w.id === (activeSp.wallpaperId || p.wallpaperId)) || WALLPAPERS[0];
    const currentPreviewBg = activeSp.customWallpaper
      ? `background-image:url("${activeSp.customWallpaper}")`
      : activeSp.wallpaperId
      ? activeWallObj.src
        ? `background-image:url('${activeWallObj.src}')`
        : `background:${activeWallObj.gradient}`
      : p.customWallpaper
      ? `background-image:url("${p.customWallpaper}")`
      : activeWallObj.src
      ? `background-image:url('${activeWallObj.src}')`
      : `background:${activeWallObj.gradient}`;

    const customMeta = p.customWallpaperMeta;
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <div style="font-size:12.5px;color:var(--text-secondary);">Connected Photo, Explorer, Camera & Lock Backgrounds</div>
        ${renderCompanionStrip('settings')}
      </div>
      <div class="settings-group">
        <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
          <div style="width:126px;height:76px;border-radius:12px;border:1px solid var(--divider);background-size:cover;background-position:center;${currentPreviewBg};flex-shrink:0;"></div>
          <div style="flex:1;min-width:190px;">
            <div style="font-weight:700;font-size:13.5px;">
              ${
                activeSp.customWallpaper
                  ? `${escapeHtml(activeSp.name)} Custom Photo Wallpaper`
                  : activeSp.wallpaperId
                  ? `${escapeHtml(activeSp.name)} · ${escapeHtml(activeWallObj.name)}`
                  : p.customWallpaper
                  ? escapeHtml(customMeta?.name || 'Custom Photo Wallpaper')
                  : escapeHtml(activeWallObj.name)
              }
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
              <button class="btn btn-primary" id="wall-pick-photos">Choose from Photos...</button>
              <button class="btn btn-secondary" id="wall-live-photos">Pick Inside Photos ↗</button>
              <button class="btn btn-secondary" id="wall-pick-explorer">Browse Explorer...</button>
              <button class="btn btn-secondary" id="wall-launch-camera">Camera</button>
              <button class="btn btn-secondary" id="wall-launch-paint">Paint Studio</button>
              ${customMeta?.nodeId ? `<button class="btn btn-secondary" id="wall-open-in-photos">Edit in Photos</button>` : ''}
              ${p.customWallpaper ? `<button class="btn btn-secondary" id="wall-clear-custom">Use Preset</button>` : ''}
            </div>
          </div>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-wallpaper-presets">
        <div style="font-weight:700;font-size:13px;">Built-in Presets</div>
        <div class="wallpaper-grid">
          ${WALLPAPERS.map((w) => {
            const bg = w.src ? `background-image:url('${w.src}')` : `background:${w.gradient}`;
            const isAct = !p.customWallpaper && p.wallpaperId === w.id;
            return `
              <button class="wallpaper-card ${isAct ? 'active' : ''}" data-wall="${w.id}">
                <div class="wallpaper-card-preview" style="${bg}"></div>
                <div class="wallpaper-card-name">${w.name}</div>
              </button>`;
          }).join('')}
        </div>
        <div class="settings-row" style="margin-top:8px;">
          <span style="font-size:13px; color:var(--text-secondary);">Import device image file</span>
          <button class="btn btn-secondary" id="upload-wall-btn">Import from Device...</button>
          <input type="file" accept="image/*" id="upload-wall-input" class="hidden" />
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-wallpaper-fit">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Wallpaper Scaling Mode</div>
            <div style="font-size:12px;color:var(--text-secondary);">Choose how custom or preset images fill your display</div>
          </div>
          <select class="app-input" id="wall-fit-sel">
            <option value="cover" ${(p.wallpaperFit || 'cover') === 'cover' ? 'selected' : ''}>Fill Screen (Cover)</option>
            <option value="contain" ${p.wallpaperFit === 'contain' ? 'selected' : ''}>Fit Inside (Contain)</option>
            <option value="center" ${p.wallpaperFit === 'center' ? 'selected' : ''}>Centered Original</option>
          </select>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-wallpaper-slideshow">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Wallpaper Slideshow</div>
            <div style="font-size:12px;color:var(--text-secondary);">Automatically cycle built-in wallpapers${p.lowPowerMode ? ' (paused while Low-Power Mode is on)' : ''}</div>
          </div>
          <div style="display:flex;gap:8px;align-items:center;">
            <select class="app-input" id="wall-slide-sec">
              <option value="30" ${Number(p.wallpaperSlideshowSec) === 30 ? 'selected' : ''}>Every 30 sec</option>
              <option value="120" ${Number(p.wallpaperSlideshowSec) === 120 ? 'selected' : ''}>Every 2 min</option>
              <option value="300" ${!p.wallpaperSlideshowSec || Number(p.wallpaperSlideshowSec) === 300 ? 'selected' : ''}>Every 5 min</option>
            </select>
            <button class="btn ${p.wallpaperSlideshow ? 'btn-primary' : 'btn-secondary'}" id="wall-slide-toggle">${p.wallpaperSlideshow ? 'On' : 'Off'}</button>
          </div>
        </div>
        <div class="settings-row" data-setting-id="setting-ambient-wallpaper" style="margin-top:8px;padding-top:8px;border-top:1px solid var(--divider);">
          <div>
            <div style="font-weight:600;">Ambient Canvas Wallpaper Motion</div>
            <div style="font-size:12px;color:var(--text-secondary);">Subtle animated organic aurora glow above wallpaper${p.lowPowerMode || p.reducedMotion ? ' (paused in Low-Power / Reduced Motion)' : ''}</div>
          </div>
          <button class="btn ${p.ambientCanvasWallpaper ? 'btn-primary' : 'btn-secondary'}" id="wall-ambient-toggle">${p.ambientCanvasWallpaper ? 'On' : 'Off'}</button>
        </div>
      </div>

      <div class="settings-group">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="font-weight:700;font-size:13px;">Workspace Override (${escapeHtml(activeSp.name)})</div>
          <button class="btn btn-secondary" id="wall-space-photo" style="font-size:11.5px;min-height:26px;">Pick Photo for ${escapeHtml(activeSp.name)}...</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn ${!activeSp.wallpaperId && !activeSp.customWallpaper ? 'btn-primary' : 'btn-secondary'}" data-sw-wall="">Inherit Global</button>
          ${WALLPAPERS.map((w) => `<button class="btn ${activeSp.wallpaperId === w.id && !activeSp.customWallpaper ? 'btn-primary' : 'btn-secondary'}" data-sw-wall="${w.id}">${escapeHtml(w.name)}</button>`).join('')}
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-lock-wallpaper">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13px;">Lock Screen Wallpaper</div>
            <div style="font-size:11.5px;color:var(--text-secondary);">Set a dedicated background for the Zenith Lock Screen</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-secondary" id="lock-wall-pick-photos" style="font-size:11.5px;min-height:26px;">Pick Photo...</button>
            <button class="btn ${!p.lockWallpaperId && !p.lockCustomWallpaper ? 'btn-primary' : 'btn-secondary'}" id="lock-wall-match" style="font-size:11.5px;min-height:26px;">Match Desktop</button>
          </div>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
          ${WALLPAPERS.map((w) => `<button class="btn ${!p.lockCustomWallpaper && p.lockWallpaperId === w.id ? 'btn-primary' : 'btn-secondary'}" data-lock-wall="${w.id}">${escapeHtml(w.name)}</button>`).join('')}
        </div>
      </div>
    `;
    bindCompanionStrip(body, 'settings');

    function launchPhotosPicker() {
      startPickerSession({
        targetAppId: 'photos',
        sourceApp: 'settings',
        label: 'Select any photo to set as Desktop Wallpaper',
        filter: 'image',
        onPick: async (picked) => {
          if (picked?.src) {
            await setWallpaperFromImage({
              src: picked.src,
              name: picked.name || 'Photo Wallpaper',
              nodeId: picked.nodeId || null,
              sourceApp: 'photos',
            });
            wm.focus(winObj.id);
            tab = 'wallpaper';
            render();
          }
        },
      });
      bus.emit('app:launch', { appId: 'photos' });
    }

    body.querySelector('#wall-pick-photos').addEventListener('click', async () => {
      const picked = await pickFromApp('photo', { title: 'Choose Desktop Wallpaper from Photos', onOpenSource: launchPhotosPicker });
      if (picked?.src) {
        await setWallpaperFromImage({ src: picked.src, name: picked.title, nodeId: picked.nodeId, sourceApp: 'photos' });
        render();
      }
    });
    body.querySelector('#wall-live-photos').addEventListener('click', launchPhotosPicker);
    body.querySelector('#wall-pick-explorer').addEventListener('click', async () => {
      const picked = await pickFromApp('file', { filter: 'images', title: 'Choose Image from Files' });
      if (picked?.src) {
        await setWallpaperFromImage({ src: picked.src, name: picked.title, nodeId: picked.nodeId, sourceApp: 'finder' });
        render();
      }
    });
    body.querySelector('#wall-launch-camera').addEventListener('click', () => bus.emit('app:launch', { appId: 'camera' }));
    body.querySelector('#wall-launch-paint').addEventListener('click', () => bus.emit('app:launch', { appId: 'sketchpad' }));
    body.querySelector('#wall-open-in-photos')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'photos', context: { nodeId: customMeta.nodeId } }));
    body.querySelector('#wall-clear-custom')?.addEventListener('click', () => {
      sysState.updatePref({ customWallpaper: null, customWallpaperMeta: null });
      render();
    });
    body.querySelector('#wall-fit-sel').addEventListener('change', (e) => sysState.updatePref({ wallpaperFit: e.target.value }));
    body.querySelector('#wall-slide-sec').addEventListener('change', (e) => sysState.updatePref({ wallpaperSlideshowSec: Number(e.target.value) }));
    body.querySelector('#wall-slide-toggle').addEventListener('click', () => {
      sysState.updatePref({ wallpaperSlideshow: !sysState.prefs.wallpaperSlideshow });
      render();
    });
    body.querySelector('#wall-ambient-toggle')?.addEventListener('click', () => {
      sysState.updatePref({ ambientCanvasWallpaper: !sysState.prefs.ambientCanvasWallpaper });
      render();
    });
    body.querySelector('#wall-space-photo').addEventListener('click', async () => {
      const picked = await pickFromApp('photo', { title: `Pick Wallpaper for ${activeSp.name}` });
      if (picked?.src) {
        await setWallpaperFromImage({ src: picked.src, name: picked.title, nodeId: picked.nodeId, sourceApp: 'photos', spaceId: activeSp.id });
        render();
      }
    });
    body.querySelectorAll('[data-wall]').forEach((b) =>
      b.addEventListener('click', () => {
        const nextSpaces = sysState.prefs.spaces.map((s) => (s.id === activeSp.id ? { ...s, wallpaperId: null, customWallpaper: null } : s));
        sysState.updatePref({ spaces: nextSpaces, wallpaperId: b.dataset.wall, customWallpaper: null, customWallpaperMeta: null });
        render();
      })
    );
    body.querySelectorAll('[data-sw-wall]').forEach((b) =>
      b.addEventListener('click', () => {
        wm.setSpaceWallpaper(activeSp.id, b.dataset.swWall || null, null);
        render();
      })
    );
    body.querySelector('#lock-wall-match')?.addEventListener('click', () => {
      sysState.updatePref({ lockWallpaperId: null, lockCustomWallpaper: null });
      render();
    });
    body.querySelectorAll('[data-lock-wall]').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.updatePref({ lockWallpaperId: b.dataset.lockWall, lockCustomWallpaper: null });
        render();
      })
    );
    body.querySelector('#lock-wall-pick-photos')?.addEventListener('click', async () => {
      const picked = await pickFromApp('photo', { title: 'Choose Lock Screen Wallpaper' });
      if (picked?.src) {
        sysState.updatePref({ lockWallpaperId: null, lockCustomWallpaper: picked.src });
        sysState.showToast('Lock Wallpaper Updated', `"${picked.title}" applied to the Lock Screen.`);
        render();
      }
    });
    const upIn = body.querySelector('#upload-wall-input');
    body.querySelector('#upload-wall-btn').addEventListener('click', () => upIn.click());
    upIn.addEventListener('change', () => {
      const f = upIn.files?.[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = async () => {
        await setWallpaperFromImage({ src: reader.result, name: f.name, sourceApp: 'settings' });
        render();
      };
      reader.readAsDataURL(f);
    });
  }

  function renderDock(body) {
    const p = sysState.prefs;
    const dockPos = p.dockPosition || 'bottom';
    const dockMag = p.dockMagnification !== false;
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-dock-position">
        <div class="settings-row">
          <div style="font-weight:600;">Dock Position</div>
          <div style="display:flex; gap:6px;">
            ${['bottom', 'left', 'right'].map((pos) => `<button class="btn ${dockPos === pos ? 'btn-primary' : 'btn-secondary'}" data-dock-pos="${pos}">${pos[0].toUpperCase() + pos.slice(1)}</button>`).join('')}
          </div>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Auto-Hide Dock</div>
            <div style="font-size:12px; color:var(--text-secondary);">Slide Dock away cleanly when inactive</div>
          </div>
          <button class="btn ${p.dockAutoHide ? 'btn-primary' : 'btn-secondary'}" id="toggle-autohide">${p.dockAutoHide ? 'Enabled' : 'Disabled'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Stage Manager</div>
            <div style="font-size:12px; color:var(--text-secondary);">Keep active workspace window pills accessible on the left rail</div>
          </div>
          <button class="btn ${p.stageManagerEnabled ? 'btn-primary' : 'btn-secondary'}" id="toggle-stage-mgr">${p.stageManagerEnabled ? 'Enabled' : 'Disabled'}</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-dock-size">
        <div class="settings-row">
          <div style="font-weight:600;">Dock Icon Size (${p.dockSize}px)</div>
          <input type="range" min="38" max="62" value="${p.dockSize}" id="set-dock-size" class="cc-range" style="width:180px;" />
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Dock Hover Magnification</div>
            <div style="font-size:12px; color:var(--text-secondary);">Smoothly scale Dock icons on pointer hover</div>
          </div>
          <button class="btn ${dockMag ? 'btn-primary' : 'btn-secondary'}" id="toggle-dock-mag">${dockMag ? 'Enabled' : 'Disabled'}</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-desktop-icons">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Show Desktop Shortcut Icons</div>
            <div style="font-size:12px; color:var(--text-secondary);">Display desktop app & file icons on the wallpaper</div>
          </div>
          <button class="btn ${p.desktopIconsVisible !== false ? 'btn-primary' : 'btn-secondary'}" id="toggle-desktop-icons">${p.desktopIconsVisible !== false ? 'Visible' : 'Hidden'}</button>
        </div>
        <div class="settings-row">
          <div style="font-weight:600;">Workspaces (${p.spaces.length})</div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            ${p.spaces.map((s) => `<button class="btn ${p.activeSpace === s.id ? 'btn-primary' : 'btn-secondary'}" data-space="${s.id}">${escapeHtml(s.name)}</button>`).join('')}
            <button class="btn btn-secondary" id="set-add-space">+ Add Workspace</button>
          </div>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-desktop-environments">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Desktop Environments & Workspace Modes</div>
            <div style="font-size:12px;color:var(--text-secondary);">Switch Dock, Stage Manager, theme, and icons cleanly without closing open windows.</div>
          </div>
          <button class="btn btn-secondary" id="env-save-custom">+ Save Current Mode</button>
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px;margin-top:8px;">
          ${[...ENVIRONMENT_PRESETS, ...listCustomEnvironments()]
            .map(
              (env) => `
            <div style="padding:10px;border:1px solid var(--divider);border-radius:10px;background:var(--surface-input);display:flex;flex-direction:column;justify-content:space-between;gap:8px;">
              <div>
                <div style="font-weight:700;font-size:13px;">${escapeHtml(env.name)}${env.isCustom ? ' <span style="font-size:10px;color:var(--accent);">(Custom)</span>' : ''}</div>
                <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;">${escapeHtml(env.description || '')}</div>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end;">
                <button class="btn btn-primary env-apply-btn" data-env-id="${escapeHtml(env.id)}" style="min-height:26px;padding:3px 10px;font-size:11.5px;">Apply</button>
                ${env.isCustom ? `<button class="btn btn-danger env-del-btn" data-env-id="${escapeHtml(env.id)}" style="min-height:26px;padding:3px 9px;font-size:11.5px;">Delete</button>` : ''}
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-restore-layout">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Restore Default Desktop Layout</div>
            <div style="font-size:12px; color:var(--text-secondary);">Resets Dock pins, position, and Desktop icon coordinates without deleting files or data</div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="reset-dock-pins">Default Pins</button>
            <button class="btn btn-primary" id="restore-desktop-layout">Restore Layout</button>
          </div>
        </div>
      </div>
    `;
    body.querySelectorAll('[data-dock-pos]').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.updatePref({ dockPosition: b.dataset.dockPos });
        wm.clampAllToViewport();
        render();
      })
    );
    body.querySelector('#set-dock-size').addEventListener('input', (e) => sysState.updatePref({ dockSize: Number(e.target.value) }));
    body.querySelector('#toggle-dock-mag').addEventListener('click', () => {
      sysState.updatePref({ dockMagnification: !(sysState.prefs.dockMagnification !== false) });
      render();
    });
    body.querySelector('#toggle-autohide').addEventListener('click', () => {
      sysState.updatePref({ dockAutoHide: !sysState.prefs.dockAutoHide });
      render();
    });
    body.querySelector('#toggle-stage-mgr').addEventListener('click', () => {
      sysState.updatePref({ stageManagerEnabled: !sysState.prefs.stageManagerEnabled });
      wm.clampAllToViewport();
      render();
    });
    body.querySelector('#toggle-desktop-icons').addEventListener('click', () => {
      sysState.updatePref({ desktopIconsVisible: !(sysState.prefs.desktopIconsVisible !== false) });
      render();
    });
    body.querySelector('#reset-dock-pins').addEventListener('click', () => {
      sysState.updatePref({ pinnedDockIds: [...DEFAULT_PINNED_DOCK] });
      sysState.showToast('Dock Reset', 'Default Zenith OS pins restored.');
    });
    body.querySelector('#restore-desktop-layout').addEventListener('click', () => {
      sysState.restoreDefaultDesktopLayout();
      wm.clampAllToViewport();
      sysState.showToast('Layout Restored', 'Default Dock and Desktop icon positions restored.');
      render();
    });
    body.querySelectorAll('[data-space]').forEach((b) =>
      b.addEventListener('click', () => {
        wm.switchSpace(Number(b.dataset.space));
        render();
      })
    );
    body.querySelector('#set-add-space').addEventListener('click', () => {
      wm.createSpace();
      render();
    });
    body.querySelectorAll('.env-apply-btn').forEach((b) =>
      b.addEventListener('click', () => {
        const applied = applyDesktopEnvironment(b.dataset.envId);
        wm.clampAllToViewport();
        if (applied) sysState.showToast('Environment Applied', `Switched to "${applied.name}" without closing open windows.`);
        render();
      })
    );
    body.querySelector('#env-save-custom')?.addEventListener('click', async () => {
      const name = await dialogService.prompt({
        title: 'Save Desktop Environment',
        message: 'Save your current Theme, Accent, Dock, Stage Manager & Wallpaper preset:',
        placeholder: 'e.g., Night Coding',
      });
      if (!name?.trim()) return;
      saveCustomEnvironment(name.trim());
      sysState.showToast('Environment Saved', `Saved "${name.trim()}".`);
      render();
    });
    body.querySelectorAll('.env-del-btn').forEach((b) =>
      b.addEventListener('click', () => {
        deleteCustomEnvironment(b.dataset.envId);
        render();
      })
    );
  }

  function renderDisplays(body) {
    const p = sysState.prefs;
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-font-scale">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Interface Text Scale (${Math.round((p.textScale || 1) * 100)}%)</div>
            <div style="font-size:12px;color:var(--text-secondary);">Applies scalable typography across windows and dialogs</div>
          </div>
          <input type="range" min="0.85" max="1.3" step="0.05" value="${p.textScale || 1}" id="disp-scale" class="cc-range" style="width:180px;" />
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Display Brightness (${p.brightness ?? 100}%)</div>
            <div style="font-size:12px;color:var(--text-secondary);">Software dimmer overlay for late-night work</div>
          </div>
          <input type="range" min="35" max="100" value="${p.brightness ?? 100}" id="disp-bright" class="cc-range" style="width:180px;" />
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-reduced-motion">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Reduce Motion</div>
            <div style="font-size:12px;color:var(--text-secondary);">Minimize window transitions and Dock magnification animations</div>
          </div>
          <button class="btn ${p.reducedMotion ? 'btn-primary' : 'btn-secondary'}" id="disp-rm">${p.reducedMotion ? 'Enabled' : 'Off'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Low-Power Performance Profile</div>
            <div style="font-size:12px;color:var(--text-secondary);">Reduces background sync timers and animations</div>
          </div>
          <button class="btn ${p.lowPowerMode ? 'btn-primary' : 'btn-secondary'}" id="disp-lp">${p.lowPowerMode ? 'Enabled' : 'Off'}</button>
        </div>
      </div>
    `;
    body.querySelector('#disp-scale').addEventListener('input', (e) => sysState.updatePref({ textScale: Number(e.target.value) }));
    body.querySelector('#disp-bright').addEventListener('input', (e) => sysState.updatePref({ brightness: Number(e.target.value) }));
    body.querySelector('#disp-rm').addEventListener('click', () => {
      sysState.updatePref({ reducedMotion: !sysState.prefs.reducedMotion });
      render();
    });
    body.querySelector('#disp-lp').addEventListener('click', () => {
      sysState.updatePref({ lowPowerMode: !sysState.prefs.lowPowerMode });
      render();
    });
  }

  async function renderNotifications(body) {
    const p = sysState.prefs;
    const apps = (await getAvailableApps()).slice(0, 16);
    const rules = p.perAppNotifications || {};
    const browserPerm = typeof Notification !== 'undefined' ? Notification.permission : 'unsupported';
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-dnd">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Do Not Disturb</div>
            <div style="font-size:12px;color:var(--text-secondary);">Suppress popup banners while still saving alerts in Notification Center</div>
          </div>
          <button class="btn ${p.dnd ? 'btn-primary' : 'btn-secondary'}" id="notif-dnd">${p.dnd ? 'On' : 'Off'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Host Browser Notifications</div>
            <div style="font-size:12px;color:var(--text-secondary);">Status: ${escapeHtml(browserPerm)}</div>
          </div>
          <button class="btn ${p.browserNotifications ? 'btn-primary' : 'btn-secondary'}" id="notif-browser" ${browserPerm === 'unsupported' ? 'disabled' : ''}>${p.browserNotifications ? 'Allowed' : 'Enable'}</button>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-notif-history">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Notification Center Stack (${sysState.notifications.length} items)</div>
            <div style="font-size:12px;color:var(--text-secondary);">Grouped automatically by application inside Notification Center</div>
          </div>
          <button class="btn btn-secondary" id="notif-clear-all">Clear All Alerts</button>
        </div>
      </div>
      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Per-App Notification Rules</div>
        ${apps
          .map(
            (a) => `
          <div class="settings-row">
            <span style="font-size:13px;">${escapeHtml(a.name)}</span>
            <button class="btn ${rules[a.id] === false ? 'btn-secondary' : 'btn-primary'} app-notif-btn" data-aid="${a.id}" style="min-height:26px;padding:3px 10px;">
              ${rules[a.id] === false ? 'Muted' : 'Allowed'}
            </button>
          </div>`
          )
          .join('')}
      </div>
    `;
    body.querySelector('#notif-dnd').addEventListener('click', () => {
      sysState.updatePref({ dnd: !sysState.prefs.dnd });
      render();
    });
    body.querySelector('#notif-browser').addEventListener('click', async () => {
      if (typeof Notification !== 'undefined' && Notification.permission === 'default') {
        await Notification.requestPermission().catch(() => {});
      }
      sysState.updatePref({ browserNotifications: !sysState.prefs.browserNotifications });
      render();
    });
    body.querySelector('#notif-clear-all').addEventListener('click', async () => {
      await sysState.clearNotifications();
      sysState.showToast('Notifications', 'Cleared notification history.');
      render();
    });
    body.querySelectorAll('.app-notif-btn').forEach((b) =>
      b.addEventListener('click', () => {
        const nextRules = { ...(sysState.prefs.perAppNotifications || {}) };
        nextRules[b.dataset.aid] = nextRules[b.dataset.aid] === false ? true : false;
        sysState.updatePref({ perAppNotifications: nextRules });
        render();
      })
    );
  }

  function renderSound(body) {
    const p = sysState.prefs;
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-sound-enabled">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">System UI Sound Effects</div>
            <div style="font-size:12px;color:var(--text-secondary);">Play subtle Web Audio feedback chimes on alerts</div>
          </div>
          <button class="btn ${p.soundEffects !== false ? 'btn-primary' : 'btn-secondary'}" id="snd-toggle">${p.soundEffects !== false ? 'Enabled' : 'Muted'}</button>
        </div>
        <div class="settings-row">
          <div style="font-weight:600;">Output Volume (${p.volume ?? 75}%)</div>
          <input type="range" min="0" max="100" value="${p.volume ?? 75}" id="snd-vol" class="cc-range" style="width:180px;" />
        </div>
        <div class="settings-row">
          <div style="font-weight:600;">Test Alert Chime</div>
          <button class="btn btn-secondary" id="snd-test">Play Chime</button>
        </div>
      </div>
    `;
    body.querySelector('#snd-toggle').addEventListener('click', () => {
      sysState.updatePref({ soundEffects: !(sysState.prefs.soundEffects !== false) });
      render();
    });
    body.querySelector('#snd-vol').addEventListener('input', (e) => sysState.updatePref({ volume: Number(e.target.value) }));
    body.querySelector('#snd-test').addEventListener('click', () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        const vol = Math.max(0.01, ((sysState.prefs.volume ?? 75) / 100) * 0.14);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.14);
        gain.gain.setValueAtTime(vol, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.26);
      } catch {}
    });
  }

  function renderFocus(body) {
    const fp = sysState.prefs.focusProfile || {};
    let selectedDuration = 25;
    const rem = fp.active && fp.until ? formatFocusRemaining(fp.until) : '';
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-focus-dnd">
        <div class="settings-row">
          <div style="font-weight:600;">Active Focus Profile Name</div>
          <input class="app-input" id="fp-name" value="${escapeHtml(fp.name || 'Deep Work')}" />
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Hide Desktop Icons & Widgets during Focus</div>
            <div style="font-size:12px;color:var(--text-secondary);">Keeps desktop clear while Focus Mode runs</div>
          </div>
          <button class="btn ${fp.hideDesktopClutter ? 'btn-primary' : 'btn-secondary'}" id="fp-clutter">${fp.hideDesktopClutter ? 'Hide Clutter' : 'Keep Visible'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Reduce Motion during Focus</div>
            <div style="font-size:12px;color:var(--text-secondary);">Dials down transitions automatically while Focus is active</div>
          </div>
          <button class="btn ${fp.reduceMotion ? 'btn-primary' : 'btn-secondary'}" id="fp-motion">${fp.reduceMotion ? 'Reduced' : 'Normal'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Timed Focus Duration</div>
            <div style="font-size:12px;color:var(--text-secondary);">Auto-restores notifications when the timer completes</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${[0, 15, 25, 45, 60]
              .map(
                (m) =>
                  `<button class="btn ${m === 25 ? 'btn-primary' : 'btn-secondary'} fp-dur-btn" data-mins="${m}" style="min-height:28px;padding:3px 10px;font-size:12px;">${m === 0 ? 'No Timer' : `${m}m`}</button>`
              )
              .join('')}
          </div>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Focus Mode State ${fp.active ? `<span style="color:var(--accent);font-weight:700;">· Active${rem ? ` (${rem} left)` : ''}</span>` : ''}</div>
            <div style="font-size:12px;color:var(--text-secondary);">Silences notifications and displays a live Menu Bar focus pill</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-secondary" id="fp-open-timer">Open Focus Timer App</button>
            <button class="btn ${fp.active ? 'btn-danger' : 'btn-primary'}" id="fp-toggle">${fp.active ? 'Stop Focus Mode' : 'Start Focus Mode'}</button>
          </div>
        </div>
      </div>
    `;
    body.querySelector('#fp-name').addEventListener('change', (e) => {
      const cur = sysState.prefs.focusProfile || {};
      sysState.updatePref({ focusProfile: { ...cur, name: e.target.value.trim() || 'Deep Work' } });
    });
    body.querySelector('#fp-clutter').addEventListener('click', () => {
      const cur = sysState.prefs.focusProfile || {};
      sysState.updatePref({ focusProfile: { ...cur, hideDesktopClutter: !cur.hideDesktopClutter } });
      render();
    });
    body.querySelector('#fp-motion').addEventListener('click', () => {
      const cur = sysState.prefs.focusProfile || {};
      sysState.updatePref({ focusProfile: { ...cur, reduceMotion: !cur.reduceMotion } });
      render();
    });
    body.querySelectorAll('.fp-dur-btn').forEach((btn) =>
      btn.addEventListener('click', () => {
        selectedDuration = Number(btn.dataset.mins) || 0;
        body.querySelectorAll('.fp-dur-btn').forEach((x) => {
          x.className = `btn ${Number(x.dataset.mins) === selectedDuration ? 'btn-primary' : 'btn-secondary'} fp-dur-btn`;
        });
      })
    );
    body.querySelector('#fp-toggle').addEventListener('click', () => {
      if (sysState.prefs.focusProfile?.active) {
        sysState.stopFocusMode();
      } else {
        const nameVal = body.querySelector('#fp-name')?.value?.trim() || 'Deep Work';
        sysState.startFocusMode({ name: nameVal, durationMinutes: selectedDuration });
      }
      render();
    });
    body.querySelector('#fp-open-timer').addEventListener('click', () => bus.emit('app:launch', { appId: 'focus' }));
  }

  function renderGeneral(body) {
    const p = sysState.prefs;
    const startupMode = p.sessionStartupMode || 'ask';
    const curLang = p.language || 'en-US';
    const curReg = p.region || 'US';
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-language-region">
        <div style="font-weight:700;font-size:13px;">Language & Region</div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">System Language</div>
            <div style="font-size:12px;color:var(--text-secondary);">Locale tag used across dates, Setup Assistant, and formatting</div>
          </div>
          <select class="app-input" id="gen-lang" style="max-width:220px;">
            ${LANGUAGE_CATALOG.map((l) => `<option value="${escapeHtml(l.code)}" ${curLang === l.code ? 'selected' : ''}>${escapeHtml(l.name)}</option>`).join('')}
          </select>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Country / Region</div>
            <div style="font-size:12px;color:var(--text-secondary);">Regional date and clock format presets</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <select class="app-input" id="gen-region" style="max-width:190px;">
              ${REGION_CATALOG.map((r) => `<option value="${escapeHtml(r.code)}" ${curReg === r.code ? 'selected' : ''}>${r.flag} ${escapeHtml(r.name)}</option>`).join('')}
            </select>
            <button class="btn btn-secondary" id="gen-apply-region" style="font-size:12px;">Apply Region Defaults</button>
          </div>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-session-restore">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Restore Open Windows on Startup</div>
            <div style="font-size:12px;color:var(--text-secondary);">Validates saved window dimensions and workspaces before reopening on boot</div>
          </div>
          <button class="btn ${p.sessionRestoreEnabled !== false ? 'btn-primary' : 'btn-secondary'}" id="gen-sess">${p.sessionRestoreEnabled !== false ? 'Enabled' : 'Off'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Startup Continuity Prompt</div>
            <div style="font-size:12px;color:var(--text-secondary);">Ask before reopening windows or launch automatically</div>
          </div>
          <select class="app-input" id="gen-startup-mode" style="max-width:210px;">
            <option value="ask" ${startupMode === 'ask' ? 'selected' : ''}>Ask on Startup</option>
            <option value="auto" ${startupMode === 'auto' ? 'selected' : ''}>Resume Automatically</option>
            <option value="fresh" ${startupMode === 'fresh' ? 'selected' : ''}>Always Start Fresh</option>
          </select>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-low-power">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Low-Power Mode</div>
            <div style="font-size:12px;color:var(--text-secondary);">Disables Dock hover magnification, wallpaper slideshow, and background auto-sync intervals</div>
          </div>
          <button class="btn ${p.lowPowerMode ? 'btn-primary' : 'btn-secondary'}" id="gen-lp">${p.lowPowerMode ? 'On' : 'Off'}</button>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-setup-assistant">
        <div style="font-weight:700;font-size:13px;">Startup & Workspace Utilities</div>
        <div style="font-size:12px;color:var(--text-secondary);">Replaying Welcome Setup preserves all existing files, notes, apps, and custom preferences.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn btn-secondary" id="gen-welcome">Run Setup Assistant Again</button>
          <button class="btn btn-secondary" id="gen-continuity">Continuity & Layouts</button>
          <button class="btn btn-secondary" id="gen-automations">Open Automation Studio</button>
          <button class="btn btn-secondary" id="gen-power">Open Activity & Power Center</button>
        </div>
      </div>
    `;
    body.querySelector('#gen-lang').addEventListener('change', (e) => {
      sysState.updatePref({ language: e.target.value });
      sysState.showToast('Language Updated', `System language set to ${e.target.value}.`);
    });
    body.querySelector('#gen-region').addEventListener('change', (e) => {
      sysState.updatePref({ region: e.target.value });
    });
    body.querySelector('#gen-apply-region').addEventListener('click', () => {
      const regCode = body.querySelector('#gen-region').value;
      const defs = getRegionalDefaults(regCode);
      sysState.updatePref({
        region: defs.region,
        language: defs.suggestedLanguage,
        clock24h: defs.clock24h,
      });
      sysState.showToast('Region Defaults Applied', `Updated language (${defs.suggestedLanguage}) & clock format for ${defs.region}.`);
      render();
    });
    body.querySelector('#gen-sess').addEventListener('click', () => {
      const nextOn = !(sysState.prefs.sessionRestoreEnabled !== false);
      sysState.updatePref({
        sessionRestoreEnabled: nextOn,
        sessionStartupMode: nextOn ? (sysState.prefs.sessionStartupMode === 'fresh' ? 'ask' : sysState.prefs.sessionStartupMode || 'ask') : 'fresh',
      });
      render();
    });
    body.querySelector('#gen-startup-mode').addEventListener('change', (e) => {
      const val = e.target.value;
      sysState.updatePref({ sessionStartupMode: val, sessionRestoreEnabled: val !== 'fresh' });
      render();
    });
    body.querySelector('#gen-lp').addEventListener('click', () => {
      sysState.updatePref({ lowPowerMode: !sysState.prefs.lowPowerMode });
      render();
    });
    body.querySelector('#gen-welcome').addEventListener('click', () => {
      window.__showAetherConfirm(
        'Run Setup Assistant Again?',
        'Opens the Zenith OS Welcome & Setup wizard without deleting your files, apps, or preferences.',
        () => bus.emit('onboarding:open')
      );
    });
    body.querySelector('#gen-continuity').addEventListener('click', () => {
      tab = 'clipboard';
      render();
    });
    body.querySelector('#gen-automations').addEventListener('click', () => bus.emit('app:launch', { appId: 'shortcuts' }));
    body.querySelector('#gen-power').addEventListener('click', () => bus.emit('app:launch', { appId: 'monitor' }));
  }

  function renderMenuBarSettings(body) {
    const p = sysState.prefs;
    const activeModules = Array.isArray(p.controlCenterModules) && p.controlCenterModules.length
      ? p.controlCenterModules
      : DEFAULT_CONTROL_CENTER_MODULES;
    const sample = new Date().toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: p.showClockSeconds ? '2-digit' : undefined,
      hour12: !p.clock24h,
    });
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-clock-24h">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Use 24-Hour Clock</div>
            <div style="font-size:12px;color:var(--text-secondary);">Preview: <strong>${escapeHtml(sample)}</strong></div>
          </div>
          <button class="btn ${p.clock24h ? 'btn-primary' : 'btn-secondary'}" id="mb-24h">${p.clock24h ? '24-Hour' : '12-Hour AM/PM'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Show Seconds in Menu Bar Clock</div>
            <div style="font-size:12px;color:var(--text-secondary);">Live 1-second menu bar clock updates</div>
          </div>
          <button class="btn ${p.showClockSeconds ? 'btn-primary' : 'btn-secondary'}" id="mb-sec">${p.showClockSeconds ? 'Visible' : 'Hidden'}</button>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-control-center-modules">
        <div style="font-weight:700;font-size:13px;">Control Center Modules</div>
        <div style="font-size:12px;color:var(--text-secondary);">Select which quick panels and sliders appear when opening Control Center.</div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
          ${CONTROL_CENTER_MODULE_DEFS.map((mod) => {
            const checked = activeModules.includes(mod.id);
            return `
              <label class="settings-row" style="font-size:13px;cursor:pointer;">
                <span>${escapeHtml(mod.label)}</span>
                <input type="checkbox" class="mb-cc-mod" value="${escapeHtml(mod.id)}" ${checked ? 'checked' : ''} style="width:18px;height:18px;accent-color:var(--accent);" />
              </label>`;
          }).join('')}
        </div>
      </div>
    `;
    body.querySelector('#mb-24h').addEventListener('click', () => {
      sysState.updatePref({ clock24h: !sysState.prefs.clock24h });
      render();
    });
    body.querySelector('#mb-sec').addEventListener('click', () => {
      sysState.updatePref({ showClockSeconds: !sysState.prefs.showClockSeconds });
      render();
    });
    body.querySelectorAll('.mb-cc-mod').forEach((chk) => {
      chk.addEventListener('change', () => {
        const checkedIds = Array.from(body.querySelectorAll('.mb-cc-mod:checked')).map((el) => el.value);
        if (checkedIds.length === 0) {
          chk.checked = true;
          sysState.showToast('Control Center', 'Keep at least one module enabled in Control Center.');
          return;
        }
        sysState.updatePref({ controlCenterModules: checkedIds });
      });
    });
  }

  async function renderNetwork(body) {
    const p = sysState.prefs;
    const caps = getSystemCapabilities();
    const hw = await readSystemHardwareStatus();
    let swInfo = 'Disabled (bundled APK/local mode)';
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.hostname !== 'appassets.androidplatform.net') {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        swInfo = reg?.active ? 'Active — Offline Shell Precached' : 'Not registered yet';
      } catch {
        swInfo = 'Unavailable';
      }
    }
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-network-status">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Host Connection Status</div>
            <div style="font-size:12px;color:var(--text-secondary);">Transport: ${escapeHtml(hw.connectionLabel)} · Offline Shell: ${escapeHtml(swInfo)}</div>
          </div>
          <span style="font-weight:700;color:${hw.online ? '#30d158' : '#ff9f0a'};">${hw.online ? 'Online' : 'Offline'}</span>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Device Wi-Fi Settings</div>
            <div style="font-size:12px;color:var(--text-secondary);">${
              caps.hasNativeWifiSettings
                ? 'Opens Android system Wi-Fi settings to switch networks or toggle the hardware radio.'
                : 'Browsers cannot read SSIDs or switch the host Wi-Fi radio. Open your operating system network settings (macOS Settings → Wi-Fi, Windows Settings → Network & Internet, or Android Quick Settings) to change Wi-Fi.'
            }</div>
          </div>
          ${
            caps.hasNativeWifiSettings
              ? '<button class="btn btn-primary" id="net-open-native-wifi">Open Device Wi-Fi Settings</button>'
              : '<span style="font-size:11.5px;color:var(--text-muted);font-weight:600;">OS Managed</span>'
          }
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Zenith Workspace Network Mode</div>
            <div style="font-size:12px;color:var(--text-secondary);">Simulates offline-first workspace behavior inside Zenith OS without modifying your device Wi-Fi radio.</div>
          </div>
          <button class="btn ${p.wifi ? 'btn-primary' : 'btn-secondary'}" id="net-wifi">${p.wifi ? 'Online Mode' : 'Offline Mode'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Battery & Airplane Telemetry</div>
            <div style="font-size:12px;color:var(--text-secondary);">${
              hw.batteryAvailable
                ? `Battery: ${hw.batteryLevel}%${hw.batteryCharging ? ' (Charging)' : ''} · Airplane toggle is OS-only`
                : 'Battery & Airplane hardware switches are not exposed by this browser'
            }</div>
          </div>
          ${
            caps.hasNativeDeviceSettings
              ? '<button class="btn btn-secondary" id="net-open-device-settings">Device Settings…</button>'
              : ''
          }
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn btn-secondary" id="net-sync">Open Cloud Sync</button>
          <button class="btn btn-secondary" id="net-apps">Check App Offline Compatibility</button>
        </div>
      </div>
    `;
    body.querySelector('#net-open-native-wifi')?.addEventListener('click', () => {
      const res = openNativeDeviceSettings('wifi');
      if (!res.ok) sysState.showToast('Wi-Fi Settings', res.message);
    });
    body.querySelector('#net-open-device-settings')?.addEventListener('click', () => {
      const res = openNativeDeviceSettings('device');
      if (!res.ok) sysState.showToast('Device Settings', res.message);
    });
    body.querySelector('#net-wifi').addEventListener('click', () => {
      const res = applySystemControlAction('wifi', !sysState.prefs.wifi, { state: sysState });
      sysState.showToast('Workspace Network', res.message);
      render();
    });
    body.querySelector('#net-sync').addEventListener('click', () => bus.emit('app:launch', { appId: 'sync' }));
    body.querySelector('#net-apps').addEventListener('click', () => {
      tab = 'apps';
      render();
    });
  }

  let lastBtSelection = null;

  function renderBluetooth(body) {
    const p = sysState.prefs;
    const caps = getSystemCapabilities();
    const btSupported = caps.hasWebBluetooth;
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-bluetooth-status">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Bluetooth Hardware Access</div>
            <div style="font-size:12px;color:var(--text-secondary);">${
              caps.hasNativeBluetoothSettings
                ? 'Bluetooth pairing and radio power are managed by Android OS Settings.'
                : btSupported
                ? 'Web Bluetooth supports user-initiated pairing only and cannot toggle the device Bluetooth radio on or off.'
                : 'Bluetooth radio state and device discovery are not exposed in this browser or WebView.'
            }</div>
          </div>
          <span style="font-weight:700;color:${btSupported ? '#30d158' : 'var(--text-secondary)'};">${
            caps.hasNativeBluetoothSettings ? 'Android Settings' : btSupported ? 'Web BT Available' : 'Unavailable'
          }</span>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Device Bluetooth Settings</div>
            <div style="font-size:12px;color:var(--text-secondary);">${
              caps.hasNativeBluetoothSettings
                ? 'Open Android Bluetooth Settings to pair headphones, keyboards, or toggle Bluetooth.'
                : 'On desktop or mobile web, open your operating system Bluetooth settings to manage hardware pairing.'
            }</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              caps.hasNativeBluetoothSettings
                ? '<button class="btn btn-primary" id="bt-open-native">Open Device Bluetooth Settings</button>'
                : ''
            }
            ${
              btSupported
                ? '<button class="btn btn-secondary" id="bt-scan">Pair Web Bluetooth Device…</button>'
                : ''
            }
          </div>
        </div>
        ${
          lastBtSelection
            ? `<div class="settings-row">
                 <div>
                   <div style="font-weight:600;">Last Selected Web Bluetooth Device</div>
                   <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(lastBtSelection.name)} · ${lastBtSelection.connected ? 'GATT Connected' : 'Selected'}</div>
                 </div>
               </div>`
            : ''
        }
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Zenith Discovery Preference</div>
            <div style="font-size:12px;color:var(--text-secondary);">Local preference only — does not alter system Bluetooth radio</div>
          </div>
          <button class="btn ${p.bluetooth ? 'btn-primary' : 'btn-secondary'}" id="bt-toggle">${p.bluetooth ? 'Enabled' : 'Off'}</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn btn-primary" id="bt-share">Open Beam Share (WebRTC / Relay)</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-device-peripherals">
        <div style="font-weight:700;font-size:13.5px;">Host Hardware & Peripheral APIs</div>
        <div class="settings-row">
          <span>Web Serial API</span>
          <span class="badge-pill">${typeof navigator !== 'undefined' && 'serial' in navigator ? 'Available (User Prompt)' : 'Unavailable'}</span>
        </div>
        <div class="settings-row">
          <span>WebUSB API</span>
          <span class="badge-pill">${typeof navigator !== 'undefined' && 'usb' in navigator ? 'Available (User Prompt)' : 'Unavailable'}</span>
        </div>
        <div class="settings-row">
          <span>Camera / Microphone Input (MediaDevices)</span>
          <span class="badge-pill">${typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia ? 'Available (Permission Gated)' : 'Unavailable'}</span>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-synced-devices">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Synced Account Devices (${syncEngine.getStateSummary().devices.length || 1})</div>
            <div style="font-size:12px;color:var(--text-secondary);">Active & previously synced sessions connected to your Zenith Cloud Sync workspace.</div>
          </div>
          <button class="btn btn-secondary" id="dev-open-sync">Manage in Cloud Sync…</button>
        </div>
        ${(() => {
          const st = syncEngine.getStateSummary();
          const devs = st.devices?.length
            ? st.devices
            : [{ deviceId: st.deviceId, name: st.deviceName, platform: st.platform, lastSeenAt: Date.now(), revoked: false }];
          return devs
            .map((d) => {
              const isSelf = d.deviceId === st.deviceId;
              return `<div class="settings-row" style="padding:8px 0;border-bottom:1px solid var(--divider);gap:8px;">
                <div>
                  <div style="font-weight:600;font-size:13px;">${escapeHtml(d.name || d.deviceId)} ${isSelf ? '<span class="badge-pill" style="font-size:10px;">This Device</span>' : ''}</div>
                  <div style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(d.platform || 'Web')} · Last active ${d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'recently'}</div>
                </div>
                <span class="badge-pill" style="color:${d.revoked ? '#ff453a' : '#30d158'};">${d.revoked ? 'Revoked' : isSelf ? 'Current' : 'Synced'}</span>
              </div>`;
            })
            .join('');
        })()}
      </div>
    `;
    body.querySelector('#bt-open-native')?.addEventListener('click', () => {
      const res = openNativeDeviceSettings('bluetooth');
      if (!res.ok) sysState.showToast('Bluetooth Settings', res.message);
    });
    body.querySelector('#bt-scan')?.addEventListener('click', async () => {
      const res = await requestWebBluetoothDevice();
      if (res.ok && res.device) {
        lastBtSelection = res.device;
        sysState.showToast('Bluetooth', res.message);
        render();
      } else {
        sysState.showToast('Bluetooth', res.message);
      }
    });
    body.querySelector('#bt-toggle').addEventListener('click', () => {
      const next = !sysState.prefs.bluetooth;
      sysState.updatePref({ bluetooth: next });
      render();
    });
    body.querySelector('#bt-share').addEventListener('click', () => bus.emit('app:launch', { appId: 'share' }));
    body.querySelector('#dev-open-sync')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'sync', context: { tab: 'devices' } }));
  }

  function renderSpotlightSettings(body) {
    const cats = sysState.prefs.spotlightCategories || {};
    const defs = [
      { key: 'apps', label: 'Applications & System Utilities' },
      { key: 'files', label: 'Zenith Drive Files & Folders' },
      { key: 'bookmarks', label: 'Browser Bookmarks' },
      { key: 'notes', label: 'Notes' },
      { key: 'calendar', label: 'Calendar Events' },
      { key: 'settings', label: 'Settings Deep Links' },
      { key: 'web', label: 'Web Search Suggestions & Commands' },
    ];
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-spotlight-cats">
        <div style="font-weight:700;font-size:13px;">Spotlight Search Result Categories</div>
        ${defs
          .map(
            (d) => `
          <div class="settings-row">
            <span>${escapeHtml(d.label)}</span>
            <button class="btn ${cats[d.key] !== false ? 'btn-primary' : 'btn-secondary'} spot-cat-btn" data-skey="${d.key}">${cats[d.key] !== false ? 'Included' : 'Hidden'}</button>
          </div>`
          )
          .join('')}
        <div style="display:flex;gap:8px;margin-top:8px;">
          <button class="btn btn-secondary" id="spot-clr-cmd">Clear Command History</button>
          <button class="btn btn-primary" id="spot-open-now">Open Spotlight</button>
        </div>
      </div>
    `;
    body.querySelectorAll('.spot-cat-btn').forEach((b) =>
      b.addEventListener('click', () => {
        const k = b.dataset.skey;
        const next = { ...(sysState.prefs.spotlightCategories || {}) };
        next[k] = next[k] === false ? true : false;
        sysState.updatePref({ spotlightCategories: next });
        render();
      })
    );
    body.querySelector('#spot-clr-cmd').addEventListener('click', () => {
      sysState.clearCommandHistory();
      sysState.showToast('Command Center', 'Cleared Spotlight command history.');
    });
    body.querySelector('#spot-open-now').addEventListener('click', () => bus.emit('spotlight:toggle'));
  }

  let pendingPortableImport = null;

  async function renderClipboardSettings(body) {
    const p = sysState.prefs;
    const startupMode = p.sessionStartupMode || 'ask';
    const sessionCheck = wm.inspectSavedSession();
    const layouts = wm.getWorkspaceLayouts();
    const recentActivity = (await getTimelineEntries()).slice(0, 6);
    const importPreview = pendingPortableImport ? validatePortablePrefsSnapshot(pendingPortableImport) : null;

    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-continuity-startup">
        <div style="font-weight:700;font-size:13.5px;">Startup Continuity & Session Recovery</div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">On Startup Window Behavior</div>
            <div style="font-size:12px;color:var(--text-secondary);">Saved session: ${
              sessionCheck.status === 'corrupt'
                ? '<span style="color:#ff453a;font-weight:700;">Damaged JSON detected</span>'
                : sessionCheck.items.length
                ? `${sessionCheck.items.length} saved window(s)`
                : 'No open windows saved'
            }</div>
          </div>
          <select class="app-input" id="cont-startup-mode" style="max-width:210px;">
            <option value="ask" ${startupMode === 'ask' ? 'selected' : ''}>Ask to Continue</option>
            <option value="auto" ${startupMode === 'auto' ? 'selected' : ''}>Auto-Resume Windows</option>
            <option value="fresh" ${startupMode === 'fresh' ? 'selected' : ''}>Always Start Fresh</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
          <button class="btn btn-secondary" id="cont-resume-now" ${sessionCheck.items.length ? '' : 'disabled'}>Restore Saved Session Now</button>
          <button class="btn btn-secondary" id="cont-clear-session">Clear Saved Window Session…</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-workspace-layouts">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Saved Workspace Layouts (${layouts.length})</div>
            <div style="font-size:12px;color:var(--text-secondary);">Save named window & space arrangements separately from desktop widget layouts.</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-secondary" id="lay-import-pick">Import Layout…</button>
            <input type="file" accept=".json,application/json" id="lay-import-file" class="hidden" />
            <button class="btn btn-primary" id="lay-save-now">+ Save Current Layout…</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
          ${
            layouts.length === 0
              ? '<div style="font-size:12px;color:var(--text-secondary);">No saved workspace layouts yet. Open your desired apps and click Save Current Layout.</div>'
              : layouts
                  .map(
                    (l) => `
                  <div class="settings-row" style="padding:8px 10px;border:1px solid var(--divider);border-radius:10px;gap:8px;flex-wrap:wrap;">
                    <div style="min-width:170px;">
                      <div style="font-weight:700;font-size:13px;">${escapeHtml(l.name)}</div>
                      <div style="font-size:11px;color:var(--text-secondary);">${l.windows.length} window(s) · Updated ${new Date(l.updatedAt || l.createdAt).toLocaleString()}</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button class="btn btn-primary lay-restore" data-id="${escapeHtml(l.id)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Restore</button>
                      <button class="btn btn-secondary lay-export" data-id="${escapeHtml(l.id)}" data-name="${escapeHtml(l.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Export</button>
                      <button class="btn btn-secondary lay-rename" data-id="${escapeHtml(l.id)}" data-name="${escapeHtml(l.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Rename</button>
                      <button class="btn btn-secondary lay-dup" data-id="${escapeHtml(l.id)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Duplicate</button>
                      <button class="btn btn-danger lay-del" data-id="${escapeHtml(l.id)}" data-name="${escapeHtml(l.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Delete</button>
                    </div>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-portable-prefs">
        <div style="font-weight:700;font-size:13.5px;">Portable Preferences Export & Import</div>
        <div style="font-size:12px;color:var(--text-secondary);">
          Exports theme, custom themes, Dock layout, shortcuts, Focus rules, and saved layouts cleanly. Never includes passcodes, Google tokens, Passwords Vault, or private Drive files.
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
          <button class="btn btn-primary" id="port-export">Export Preferences (.json)</button>
          <button class="btn btn-secondary" id="port-import-pick">Import Preferences (.json)…</button>
          <input type="file" accept=".json,application/json" id="port-import-file" class="hidden" />
        </div>
        ${
          importPreview && importPreview.valid
            ? `<div style="margin-top:8px;padding:10px;border-radius:10px;border:1px solid var(--accent);background:var(--accent-soft);display:flex;flex-direction:column;gap:6px;">
                 <div style="font-weight:700;font-size:12.5px;">Preview Portable Preferences (${escapeHtml(importPreview.summary.exportedAt || 'Snapshot')})</div>
                 <div style="font-size:12px;">Will apply: <strong>${importPreview.summary.keyCount} preference groups</strong> (${importPreview.summary.customThemesCount} custom themes, ${importPreview.summary.workspaceLayoutsCount} workspace layouts).</div>
                 <div style="font-size:11.5px;color:var(--text-secondary);">Excluded for safety: lock passcode, Google account sessions, Passwords Vault, and local files.</div>
                 <div style="display:flex;gap:6px;justify-content:flex-end;">
                   <button class="btn btn-secondary" id="port-imp-cancel">Cancel</button>
                   <button class="btn btn-primary" id="port-imp-apply">Confirm & Apply Preferences</button>
                 </div>
               </div>`
            : ''
        }
      </div>

      <div class="settings-group" data-setting-id="setting-recent-activity">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Recent Activity History</div>
            <div style="font-size:12px;color:var(--text-secondary);">Quickly reopen recently visited apps and workspaces</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn ${p.activityTimelineEnabled !== false ? 'btn-primary' : 'btn-secondary'}" id="act-tl-toggle">${p.activityTimelineEnabled !== false ? 'Tracking On' : 'Paused'}</button>
            <button class="btn btn-secondary" id="act-open-tl">Open Timeline</button>
            <button class="btn btn-secondary" id="act-clear-all">Clear History…</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:5px;margin-top:6px;">
          ${
            recentActivity.length === 0
              ? '<div style="font-size:12px;color:var(--text-secondary);">No recent activity recorded.</div>'
              : recentActivity
                  .map(
                    (ev) => `
                  <div class="settings-row" style="font-size:12px;padding:6px 8px;border:1px solid var(--divider);border-radius:8px;">
                    <div style="min-width:0;flex:1;">
                      <strong>${escapeHtml(ev.title)}</strong>
                      <span style="color:var(--text-muted);"> · ${new Date(ev.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <div style="display:flex;gap:5px;flex-shrink:0;">
                      ${ev.appId ? `<button class="btn btn-secondary act-launch" data-app="${escapeHtml(ev.appId)}" data-node="${escapeHtml(ev.nodeId || '')}" style="min-height:22px;padding:1px 8px;font-size:11px;">Open</button>` : ''}
                      <button class="btn btn-secondary act-del" data-id="${escapeHtml(ev.id)}" title="Remove item" style="min-height:22px;padding:1px 7px;font-size:11px;">×</button>
                    </div>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-clipboard-continuity">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Universal Clipboard History</div>
            <div style="font-size:12px;color:var(--text-secondary);">Auto-skips sensitive passcode/password inputs</div>
          </div>
          <button class="btn ${p.clipboardTrackEnabled !== false ? 'btn-primary' : 'btn-secondary'}" id="clip-track">${p.clipboardTrackEnabled !== false ? 'Enabled' : 'Paused'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Auto-Expire Clips After</div>
            <div style="font-size:12px;color:var(--text-secondary);">Automatically prune older clipboard items</div>
          </div>
          <select class="app-input" id="clip-exp">
            <option value="0" ${!p.clipboardAutoExpireMin ? 'selected' : ''}>Keep Until Cleared</option>
            <option value="15" ${Number(p.clipboardAutoExpireMin) === 15 ? 'selected' : ''}>15 Minutes</option>
            <option value="60" ${Number(p.clipboardAutoExpireMin) === 60 ? 'selected' : ''}>1 Hour</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn btn-primary" id="clip-open-app">Open Universal Clipboard</button>
          <button class="btn btn-secondary" id="clip-open-sync">Open Cloud Sync & Continuity</button>
          <button class="btn btn-secondary" id="clip-clear">Clear Clipboard History</button>
        </div>
      </div>
    `;

    body.querySelector('#cont-startup-mode')?.addEventListener('change', (e) => {
      const val = e.target.value;
      sysState.updatePref({ sessionStartupMode: val, sessionRestoreEnabled: val !== 'fresh' });
      render();
    });
    body.querySelector('#cont-resume-now')?.addEventListener('click', async () => {
      const res = await wm.restoreSession(getAppById);
      sysState.showToast('Session Restored', `Restored ${res.restoredCount} window(s).`);
      render();
    });
    body.querySelector('#cont-clear-session')?.addEventListener('click', () => {
      window.__showAetherConfirm(
        'Clear Saved Window Session?',
        'Removes only the saved open-window list for this profile. Files, notes, and preferences stay intact.',
        () => {
          wm.clearSavedSession();
          sysState.showToast('Session Cleared', 'Cleared saved window session.');
          render();
        }
      );
    });

    body.querySelector('#lay-save-now')?.addEventListener('click', async () => {
      const name = await dialogService.prompt({
        title: 'Save Workspace Layout',
        message: 'Name this arrangement of open windows and workspaces:',
        defaultValue: `${sysState.getActiveSpaceName()} Setup`,
        placeholder: 'Layout name',
      });
      if (!name || !name.trim()) return;
      wm.saveCurrentWorkspaceLayout(name.trim());
      sysState.showToast('Layout Saved', `Saved "${name.trim()}".`);
      render();
    });
    body.querySelectorAll('.lay-restore').forEach((b) =>
      b.addEventListener('click', async () => {
        const res = await wm.restoreWorkspaceLayout(b.dataset.id, getAppById);
        if (res.ok) sysState.showToast('Workspace Layout Restored', `Opened ${res.opened} window(s).`);
        render();
      })
    );
    body.querySelectorAll('.lay-rename').forEach((b) =>
      b.addEventListener('click', async () => {
        const nextName = await dialogService.prompt({ title: 'Rename Workspace Layout', defaultValue: b.dataset.name });
        if (nextName && nextName.trim()) {
          wm.renameWorkspaceLayout(b.dataset.id, nextName.trim());
          render();
        }
      })
    );
    const layImpFile = body.querySelector('#lay-import-file');
    body.querySelector('#lay-import-pick')?.addEventListener('click', () => layImpFile?.click());
    layImpFile?.addEventListener('change', async () => {
      const f = layImpFile.files?.[0];
      if (!f) return;
      const res = wm.importWorkspaceLayoutJson(await f.text());
      layImpFile.value = '';
      if (res.ok) {
        sysState.showToast('Layout Imported', `Imported "${res.layout.name}".`);
        render();
      } else {
        sysState.showToast('Invalid Layout', res.error);
      }
    });
    body.querySelectorAll('.lay-export').forEach((b) =>
      b.addEventListener('click', () => {
        const json = wm.exportWorkspaceLayoutJson(b.dataset.id);
        if (!json) return;
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${(b.dataset.name || 'workspace-layout').toLowerCase().replace(/[^a-z0-9_-]+/g, '-')}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      })
    );
    body.querySelectorAll('.lay-dup').forEach((b) =>
      b.addEventListener('click', () => {
        wm.duplicateWorkspaceLayout(b.dataset.id);
        render();
      })
    );
    body.querySelectorAll('.lay-del').forEach((b) =>
      b.addEventListener('click', () => {
        window.__showAetherConfirm(`Delete workspace layout "${b.dataset.name}"?`, 'Removes this saved window layout preset.', () => {
          wm.deleteWorkspaceLayout(b.dataset.id);
          render();
        });
      })
    );

    body.querySelector('#port-export')?.addEventListener('click', () => {
      const data = sysState.exportPortablePreferences();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zenith-preferences-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      sysState.showToast('Preferences Exported', 'Downloaded portable preferences JSON (no secrets included).');
    });
    const portFile = body.querySelector('#port-import-file');
    body.querySelector('#port-import-pick')?.addEventListener('click', () => portFile?.click());
    portFile?.addEventListener('change', async () => {
      const f = portFile.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const check = validatePortablePrefsSnapshot(parsed);
        if (!check.valid) throw new Error(check.errors.join(' '));
        pendingPortableImport = parsed;
      } catch (err) {
        pendingPortableImport = null;
        sysState.showToast('Invalid Preferences File', err.message);
      }
      portFile.value = '';
      render();
    });
    body.querySelector('#port-imp-cancel')?.addEventListener('click', () => {
      pendingPortableImport = null;
      render();
    });
    body.querySelector('#port-imp-apply')?.addEventListener('click', () => {
      try {
        const res = sysState.importPortablePreferences(pendingPortableImport);
        pendingPortableImport = null;
        sysState.showToast('Preferences Imported', `Applied ${res.keyCount} preference setting(s).`);
      } catch (err) {
        sysState.showToast('Import Failed', err.message);
      }
      render();
    });

    body.querySelector('#act-tl-toggle')?.addEventListener('click', () => {
      sysState.updatePref({ activityTimelineEnabled: !(sysState.prefs.activityTimelineEnabled !== false) });
      render();
    });
    body.querySelector('#act-open-tl')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'timeline' }));
    body.querySelector('#act-clear-all')?.addEventListener('click', () => {
      window.__showAetherConfirm('Clear Recent Activity?', 'Deletes all recorded activity timeline entries.', async () => {
        await clearTimeline();
        render();
      });
    });
    body.querySelectorAll('.act-launch').forEach((b) =>
      b.addEventListener('click', () => {
        bus.emit('app:launch', { appId: b.dataset.app, context: b.dataset.node ? { nodeId: b.dataset.node } : undefined });
      })
    );
    body.querySelectorAll('.act-del').forEach((b) =>
      b.addEventListener('click', async () => {
        await deleteTimelineEntry(b.dataset.id);
        render();
      })
    );

    body.querySelector('#clip-track').addEventListener('click', () => {
      sysState.updatePref({ clipboardTrackEnabled: !(sysState.prefs.clipboardTrackEnabled !== false) });
      render();
    });
    body.querySelector('#clip-exp').addEventListener('change', (e) => sysState.updatePref({ clipboardAutoExpireMin: Number(e.target.value) }));
    body.querySelector('#clip-open-app').addEventListener('click', () => bus.emit('app:launch', { appId: 'clipboard' }));
    body.querySelector('#clip-open-sync').addEventListener('click', () => bus.emit('app:launch', { appId: 'sync' }));
    body.querySelector('#clip-clear').addEventListener('click', () => {
      window.__showAetherConfirm('Clear Clipboard History?', 'Removes saved clipboard clips.', async () => {
        await dbClear(STORES.CLIPBOARD);
        sysState.showToast('Clipboard Cleared', 'Universal Clipboard history removed.');
      });
    });
  }

  async function renderPrivacy(body) {
    const perms = ['notifications', 'camera', 'microphone', 'geolocation', 'clipboard-read'];
    const permStates = [];
    for (const name of perms) {
      let state = 'Unavailable';
      if (navigator.permissions?.query) {
        try {
          const r = await navigator.permissions.query({ name });
          state = r.state;
        } catch {
          state = 'Browser-managed';
        }
      }
      permStates.push({ name, state });
    }
    const [exts, apps, kvEntries, secEvents] = await Promise.all([
      getAllExtensions(),
      getAvailableApps(),
      getAllAppKvEntries(),
      getDiagnosticEvents().catch(() => []),
    ]);
    const kvIds = new Set(kvEntries.map((k) => k.id));
    const catalogMap = new Map(STORE_CATALOG.map((c) => [c.id, c]));
    const p = sysState.prefs;
    const gSignedIn = Boolean(sysState.googleAccount?.signedIn);

    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-lock-passcode">
        <div style="font-weight:700;font-size:13.5px;">Screen Lock & Privacy Logging</div>
        <div class="settings-row">
          <label style="font-weight:600;">Lock Screen Passcode (convenience lock)</label>
          <div style="display:flex;gap:6px;">
            <input class="app-input" id="priv-passcode" type="password" placeholder="Blank = 1-click unlock" value="${escapeHtml(p.passcode || '')}" style="width:170px;" />
            <button class="btn btn-primary" id="priv-save-pass">Save PIN</button>
          </div>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Record Activity Timeline</div>
            <div style="font-size:12px; color:var(--text-secondary);">Recent apps, files, and workspace events</div>
          </div>
          <button class="btn ${p.activityTimelineEnabled ? 'btn-primary' : 'btn-secondary'}" id="priv-tl">${p.activityTimelineEnabled ? 'Enabled' : 'Paused'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Location Services Preference</div>
            <div style="font-size:12px; color:var(--text-secondary);">Allow Weather, Clock, and web apps to request browser geolocation</div>
          </div>
          <button class="btn ${p.locationAccessEnabled ? 'btn-primary' : 'btn-secondary'}" id="priv-loc">${p.locationAccessEnabled ? 'Allowed' : 'Off'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Personalized Search Suggestions</div>
            <div style="font-size:12px; color:var(--text-secondary);">Rank Command Center results by recent local usage</div>
          </div>
          <button class="btn ${p.personalizedSuggestions ? 'btn-primary' : 'btn-secondary'}" id="priv-sugg">${p.personalizedSuggestions ? 'Enabled' : 'Off'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Diagnostic & Crash Telemetry</div>
            <div style="font-size:12px; color:var(--text-secondary);">Keep local runtime error diagnostics in Quality Center</div>
          </div>
          <button class="btn ${p.diagnosticsEnabled ? 'btn-primary' : 'btn-secondary'}" id="priv-diag">${p.diagnosticsEnabled ? 'Enabled' : 'Off'}</button>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:4px;">
          <button class="btn btn-secondary" id="priv-clr-hist">Clear Browser History</button>
          <button class="btn btn-secondary" id="priv-clr-tl">Clear Activity Timeline</button>
          <button class="btn btn-secondary" id="priv-lock-now">Lock Screen Now</button>
        </div>
      </div>

      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Extension Permissions & Trust Scopes (${exts.length})</div>
        ${
          exts.length === 0
            ? '<div style="font-size:12px;color:var(--text-secondary);">No extensions installed.</div>'
            : exts
                .map((ext) => {
                  const declared = ext.declaredPermissions?.length ? ext.declaredPermissions : ext.permissions || [];
                  const granted = new Set(ext.permissions || []);
                  return `
                    <div class="settings-row" style="flex-wrap:wrap; gap:8px; border-bottom:1px solid var(--divider); padding-bottom:8px;">
                      <div style="min-width:170px;">
                        <div style="font-weight:600; font-size:13px;">${escapeHtml(ext.name)}</div>
                        <div style="font-size:11px; color:var(--text-secondary);">v${escapeHtml(ext.version)} · ${ext.enabled ? 'Enabled' : 'Disabled'}</div>
                      </div>
                      <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
                        ${declared.map((perm) => `<button class="btn ${granted.has(perm) ? 'btn-primary' : 'btn-secondary'} priv-ext-perm" data-ext-id="${escapeHtml(ext.id)}" data-perm="${escapeHtml(perm)}" style="min-height:24px; padding:2px 8px; font-size:11px;">${granted.has(perm) ? '✓' : '✕'} ${escapeHtml(perm)}</button>`).join('')}
                        <button class="btn ${ext.enabled ? 'btn-secondary' : 'btn-primary'} priv-ext-toggle" data-ext-id="${escapeHtml(ext.id)}" style="min-height:24px; padding:2px 8px; font-size:11px;">${ext.enabled ? 'Disable' : 'Enable'}</button>
                      </div>
                    </div>`;
                })
                .join('')
        }
      </div>

      <div class="settings-group" data-setting-id="setting-app-permissions">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Zenith App Permissions & Trust Center</div>
            <div style="font-size:11.5px;color:var(--text-secondary);">Honest JS capability model controlling System APIs per app inside this browser OS.</div>
          </div>
          <select class="app-input" id="priv-app-sel" style="max-width:210px;">
            ${apps.map((a) => `<option value="${escapeHtml(a.id)}" ${a.id === inspectedAppId ? 'selected' : ''}>${escapeHtml(a.name)} (${escapeHtml(permissions.getTrustTier(a.id))})</option>`).join('')}
          </select>
        </div>
        ${(() => {
          const targetApp = apps.find((a) => a.id === inspectedAppId) || apps[0];
          if (!targetApp) return '';
          const tier = permissions.getTrustTier(targetApp.id);
          const summary = permissions.getAppPermissionsSummary(targetApp.id);
          return `
            <div style="padding:8px 10px;border-radius:10px;background:var(--surface-input);font-size:12px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
              <div>
                <strong>${escapeHtml(targetApp.name)}</strong> · Trust Tier: <span style="text-transform:uppercase;font-weight:700;color:var(--accent);">${escapeHtml(tier)}</span>
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                <button class="btn btn-secondary" id="priv-export-ns" data-aid="${escapeHtml(targetApp.id)}" style="min-height:24px;padding:2px 8px;font-size:11px;">Export App Namespace</button>
                ${tier !== 'core' ? `<button class="btn btn-secondary" id="priv-reset-app-perms" data-aid="${escapeHtml(targetApp.id)}" style="min-height:24px;padding:2px 8px;font-size:11px;">Reset Perms</button>` : ''}
              </div>
            </div>
            <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
              ${summary
                .map(
                  (pm) => `
                <div class="settings-row" style="font-size:12px;border-bottom:1px solid var(--divider);padding-bottom:6px;">
                  <div>
                    <strong>${escapeHtml(pm.label)}</strong>
                    <span style="font-size:10.5px;color:${pm.sensitive ? '#ffd60a' : 'var(--text-muted)'};">${pm.sensitive ? ' · Sensitive' : ''}</span>
                    <div style="font-size:11px;color:var(--text-secondary);">${escapeHtml(pm.description)}</div>
                  </div>
                  <button class="btn ${pm.granted ? 'btn-primary' : 'btn-secondary'} priv-toggle-perm"
                          data-aid="${escapeHtml(targetApp.id)}"
                          data-perm="${escapeHtml(pm.id)}"
                          ${pm.locked ? 'disabled title="Core OS component permissions stay enabled"' : ''}
                          style="min-height:26px;padding:2px 10px;font-size:11px;">
                    ${pm.locked ? 'Core Allowed' : pm.granted ? 'Allowed' : 'Denied'}
                  </button>
                </div>`
                )
                .join('')}
            </div>`;
        })()}
      </div>

      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Sandboxed App Data (${apps.length})</div>
        <div style="max-height:170px; overflow-y:auto; display:flex; flex-direction:column; gap:6px;">
          ${apps
            .map((a) => {
              const catMeta = catalogMap.get(a.id);
              const capList = catMeta?.permissions || a.permissions || ['storage.app'];
              const hasKv = kvIds.has(a.id) || kvIds.has(`zenith_${a.id}_v1`);
              return `
                <div class="settings-row" style="font-size:12px;">
                  <div><strong>${escapeHtml(a.name)}</strong><span style="color:var(--text-secondary);"> · ${capList.map(escapeHtml).join(', ')}</span></div>
                  ${
                    hasKv || prefsStorage.get(`aether_app_data_${a.id}`)
                      ? `<button class="btn btn-secondary priv-clr-app" data-aid="${escapeHtml(a.id)}" data-aname="${escapeHtml(a.name)}" style="min-height:24px; padding:2px 8px; font-size:11px;">Clear Data</button>`
                      : '<span style="color:var(--text-muted); font-size:11px;">Sandboxed</span>'
                  }
                </div>`;
            })
            .join('')}
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-browser-permissions">
        <div style="font-weight:700;font-size:13px;">Live Browser / WebView Hardware Permissions</div>
        ${permStates
          .map(
            (ps) => `
          <div class="settings-row">
            <span style="text-transform:capitalize;font-size:13px;">${ps.name}</span>
            <span style="font-size:12px;font-weight:700;color:${ps.state === 'granted' ? '#30d158' : 'var(--text-secondary)'};">${ps.state}</span>
          </div>`
          )
          .join('')}
      </div>

      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Local vs Cloud-Synced Data Boundary</div>
        <div class="settings-row"><span>Device-Local IndexedDB Vault (Files, Notes, Snapshots)</span><span style="color:#30d158;font-weight:700;font-size:12px;">On Device</span></div>
        <div class="settings-row"><span>Passwords Vault Master Secrets & API Keys</span><span style="color:#30d158;font-weight:700;font-size:12px;">Zero-Knowledge / Local Only</span></div>
        <div class="settings-row"><span>Firebase Firestore Cloud Sync & App Store</span><span style="color:var(--accent);font-weight:700;font-size:12px;">${gSignedIn ? 'Signed In & Scoped by UID' : 'Inactive (Offline)'}</span></div>
      </div>

      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Redacted Security & Diagnostic Events (${secEvents.length})</div>
        <div style="max-height:150px;overflow-y:auto;display:flex;flex-direction:column;gap:5px;font-size:11.5px;">
          ${secEvents.length === 0
            ? '<div style="color:var(--text-secondary);">No recent security or diagnostic events recorded.</div>'
            : secEvents
                .slice(0, 12)
                .map(
                  (ev) => `
                <div class="settings-row" style="border-bottom:1px solid var(--divider);padding-bottom:4px;">
                  <span><strong>${escapeHtml(ev.kind || 'event')}</strong> · ${escapeHtml(redactSecrets(String(ev.message || '')))}</span>
                  <span style="color:var(--text-muted);font-size:10.5px;">${ev.at ? new Date(ev.at).toLocaleTimeString() : ''}</span>
                </div>`
                )
                .join('')}
        </div>
      </div>
    `;

    body.querySelector('#priv-save-pass').addEventListener('click', () => {
      sysState.updatePref({ passcode: body.querySelector('#priv-passcode').value });
      sysState.showToast('Lock Passcode', 'Updated Lock Screen passcode preference.');
    });
    body.querySelector('#priv-lock-now').addEventListener('click', () => bus.emit('system:lock'));
    body.querySelector('#priv-tl').addEventListener('click', () => {
      sysState.updatePref({ activityTimelineEnabled: !sysState.prefs.activityTimelineEnabled });
      render();
    });
    body.querySelector('#priv-loc')?.addEventListener('click', () => {
      sysState.updatePref({ locationAccessEnabled: !sysState.prefs.locationAccessEnabled });
      render();
    });
    body.querySelector('#priv-sugg')?.addEventListener('click', () => {
      sysState.updatePref({ personalizedSuggestions: !sysState.prefs.personalizedSuggestions });
      render();
    });
    body.querySelector('#priv-diag')?.addEventListener('click', () => {
      sysState.updatePref({ diagnosticsEnabled: !sysState.prefs.diagnosticsEnabled });
      render();
    });
    body.querySelector('#priv-clr-hist').addEventListener('click', () => {
      window.__showAetherConfirm('Clear Browser History?', 'Removes visited URL history while keeping bookmarks and open files intact.', async () => {
        await dbClear(STORES.HISTORY);
        sysState.showToast('Privacy Cleanup', 'Browser history cleared.');
      });
    });
    body.querySelector('#priv-clr-tl').addEventListener('click', () => {
      window.__showAetherConfirm('Clear Activity Timeline?', 'Deletes recent app & file timeline entries.', async () => {
        await dbClear(STORES.TIMELINE);
        sysState.showToast('Privacy Cleanup', 'Activity timeline cleared.');
      });
    });
    body.querySelectorAll('.priv-ext-perm').forEach((b) =>
      b.addEventListener('click', async () => {
        const ext = exts.find((e) => e.id === b.dataset.extId);
        if (!ext) return;
        const currentlyGranted = (ext.permissions || []).includes(b.dataset.perm);
        await setExtensionPermission(ext.id, b.dataset.perm, !currentlyGranted);
        render();
      })
    );
    body.querySelectorAll('.priv-ext-toggle').forEach((b) =>
      b.addEventListener('click', async () => {
        const ext = exts.find((e) => e.id === b.dataset.extId);
        if (!ext) return;
        ext.enabled = !ext.enabled;
        await saveExtension(ext);
        render();
      })
    );
    body.querySelector('#priv-app-sel')?.addEventListener('change', (e) => {
      inspectedAppId = e.target.value;
      render();
    });
    body.querySelectorAll('.priv-toggle-perm').forEach((b) =>
      b.addEventListener('click', async () => {
        const aid = b.dataset.aid;
        const perm = b.dataset.perm;
        if (permissions.has(aid, perm)) await permissions.revoke(aid, perm);
        else await permissions.grant(aid, perm);
        render();
      })
    );
    body.querySelector('#priv-reset-app-perms')?.addEventListener('click', async (e) => {
      await permissions.reset(e.target.dataset.aid);
      sysState.showToast('Permissions Reset', `Restored default permissions for "${e.target.dataset.aid}".`);
      render();
    });
    body.querySelector('#priv-export-ns')?.addEventListener('click', async (e) => {
      const aid = e.target.dataset.aid;
      const store = createAppStorage(aid, 1);
      const nsExport = await store.exportNamespace();
      const blob = new Blob([JSON.stringify(nsExport, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${aid}-app-data.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      sysState.showToast('App Data Exported', `Exported "${aid}" app namespace only.`);
    });
    body.querySelectorAll('.priv-clr-app').forEach((b) =>
      b.addEventListener('click', () => {
        const aid = b.dataset.aid;
        window.__showAetherConfirm(
          `Clear data for ${b.dataset.aname}?`,
          'Removes per-app saved state without affecting unrelated files or other apps.',
          async () => {
            await deleteAppData(aid);
            await deleteAppData(`zenith_${aid}_v1`);
            prefsStorage.remove(`aether_app_data_${aid}`);
            sysState.showToast('App Data Cleared', `Cleared saved state for ${b.dataset.aname}.`);
            render();
          }
        );
      })
    );
  }

  function renderUsersAccounts(body) {
    const p = sysState.prefs;
    const profiles = sysState.getProfiles();
    const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
    const canGoogleAuth = sysState.canUseGoogleAuth();
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-google-account">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:12px;">
            <div style="width:48px;height:48px;border-radius:50%;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;font-weight:800;overflow:hidden;">
              ${
                p.avatarImage
                  ? `<img src="${escapeHtml(p.avatarImage)}" alt="" style="width:100%;height:100%;object-fit:cover;" />`
                  : gAcc?.photoUrl
                  ? `<img src="${escapeHtml(gAcc.photoUrl)}" alt="" style="width:100%;height:100%;object-fit:cover;" />`
                  : gAcc
                  ? escapeHtml((gAcc.displayName || 'G')[0].toUpperCase())
                  : escapeHtml((p.userName || 'Z')[0].toUpperCase())
              }
            </div>
            <div>
              <div style="font-weight:700;font-size:14px;">${gAcc ? escapeHtml(gAcc.displayName) : canGoogleAuth ? 'Google Sign-In Available' : 'Local Zenith Account (Offline)'}</div>
              <div style="font-size:12px;color:var(--text-secondary);">
                ${
                  gAcc
                    ? `${escapeHtml(gAcc.email)} · Firestore ${gAcc.cloudSynced ? 'Synced' : 'Connected'}`
                    : canGoogleAuth
                    ? 'Sign in with Google to get a Zenith Mail ID, sync workspace preferences, and publish global App Store apps'
                    : 'Running offline. Use local profiles, lock passcode, and JSON profile backup below.'
                }
              </div>
            </div>
          </div>
          ${
            canGoogleAuth
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                   <button class="btn btn-primary" id="gauth-switch">${gAcc ? 'Switch Google Account' : 'Sign in with Google'}</button>
                   ${gAcc ? '<button class="btn btn-secondary" id="gauth-sync-now">Open Cloud Sync</button>' : ''}
                   ${gAcc ? '<button class="btn btn-danger" id="gauth-signout">Sign Out of Google</button>' : ''}
                 </div>`
              : ''
          }
        </div>
        ${
          gAcc
            ? `<div style="margin-top:12px;padding:10px 12px;border-radius:10px;border:1px solid var(--divider);background:var(--surface-input);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
                 <div>
                   <div style="font-size:11.5px;color:var(--text-secondary);">Zenith Mail User ID</div>
                   <div class="mono" id="set-zenith-id-display" style="font-size:13px;font-weight:700;color:var(--accent);">${escapeHtml(sysState.zenithMailAccount?.address || 'Provisioning…')}</div>
                 </div>
                 <div style="display:flex;gap:6px;flex-wrap:wrap;">
                   <button class="btn btn-secondary" id="sec-claim-zenith-id">${sysState.zenithMailAccount?.zenithId ? 'Customize Zenith ID' : 'Create Zenith ID'}</button>
                   <button class="btn btn-primary" id="sec-open-mail">Open Mail</button>
                 </div>
               </div>`
            : ''
        }
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:10px;border-top:1px solid var(--divider);">
          <button class="btn btn-secondary" id="sec-open-sync">Cloud Sync & Devices</button>
          <button class="btn btn-secondary" id="sec-open-share">Beam Share (P2P Transfer)</button>
          <button class="btn btn-secondary" id="sec-open-vault">Encrypted Passwords Vault</button>
        </div>
        <div style="margin-top:8px;padding:8px 10px;border-radius:9px;background:var(--surface-input);font-size:11.5px;color:var(--text-secondary);">
          <strong>Account vs Local Lock Boundary:</strong> Your Google account secures Cloud Sync, Zenith Mail ID messaging, and Creator Hub publishing across devices. The Screen Lock passcode below protects casual access on this device only.
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-local-profiles">
        <div style="font-size:12px;color:var(--text-secondary);">Local workspace profiles preserve independent themes, avatars, dock pins, and window sessions while sharing this device’s IndexedDB vault.</div>
        <div class="settings-row">
          <label style="font-weight:600;">Display Name</label>
          <input class="app-input" id="set-username" value="${escapeHtml(p.userName)}" />
        </div>
        <div class="settings-row">
          <label style="font-weight:600;">Profile Avatar</label>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-secondary" id="prof-pick-avatar">Pick from Photos...</button>
            ${p.avatarImage ? '<button class="btn btn-secondary" id="prof-clr-avatar">Use Initials</button>' : ''}
          </div>
        </div>
        <div class="settings-row">
          <label style="font-weight:600;">Developer Bio</label>
          <input class="app-input" id="set-devbio" value="${escapeHtml(p.developerBio || '')}" style="width:240px;" />
        </div>
        <div class="settings-row">
          <label style="font-weight:600;">Lock Passcode (convenience lock)</label>
          <input class="app-input" id="set-passcode" type="password" placeholder="Leave blank for 1-click unlock" value="${escapeHtml(p.passcode || '')}" />
        </div>
        <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="new-prof-btn">+ New Profile</button>
            <button class="btn btn-secondary" id="prof-fill-contact">Autofill from Contact...</button>
            <button class="btn btn-secondary" id="prof-export-json">Export Profile</button>
            <button class="btn btn-secondary" id="prof-import-json">Import Profile</button>
            <input type="file" accept=".json,application/json" id="prof-import-file" class="hidden" />
          </div>
          <button class="btn btn-primary" id="save-user-btn">Save Active Profile</button>
        </div>
      </div>

      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Available Profiles (${profiles.length})</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          ${profiles
            .map(
              (pr) => `
            <div style="display:inline-flex;align-items:center;gap:4px;">
              <button class="btn ${pr.id === p.activeProfileId && !p.guestMode ? 'btn-primary' : 'btn-secondary'} sw-prof" data-pid="${pr.id}">${escapeHtml(pr.name)}</button>
              ${pr.id !== 'prof_default' ? `<button class="btn btn-danger del-prof" data-pid="${pr.id}" data-pname="${escapeHtml(pr.name)}" style="padding:2px 7px;min-height:26px;" title="Delete profile">×</button>` : ''}
            </div>`
            )
            .join('')}
          <button class="btn ${p.guestMode ? 'btn-primary' : 'btn-secondary'}" id="sw-guest">Guest Mode</button>
        </div>
      </div>
    `;
    body.querySelector('#gauth-switch')?.addEventListener('click', () => sysState.switchGoogleAccount());
    body.querySelector('#gauth-sync-now')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'sync' }));
    body.querySelector('#sec-open-mail')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'mail' }));
    body.querySelector('#sec-claim-zenith-id')?.addEventListener('click', async () => {
      const next = await dialogService.prompt({
        title: 'Create or Customize Zenith User ID',
        message: 'Choose a unique 3–32 character handle (lowercase letters, digits, "-" or "_") so anyone on Zenith OS can email you at <handle>@zenithos.',
        defaultValue: sysState.zenithMailAccount?.zenithId || '',
        placeholder: 'e.g. alex_dev',
        confirmLabel: 'Claim ID',
      });
      if (!next || !next.trim()) return;
      try {
        const res = await sysState.claimZenithUserId(next.trim());
        sysState.showToast('Zenith User ID Updated', `Your Zenith Mail address is ${res?.address || next}`);
        render();
      } catch (err) {
        sysState.showToast('Unable to Claim ID', err?.message || 'Try another handle.');
      }
    });
    body.querySelector('#sec-open-sync')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'sync' }));
    body.querySelector('#sec-open-share')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'share' }));
    body.querySelector('#sec-open-vault')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'passwords' }));
    body.querySelector('#gauth-signout')?.addEventListener('click', () => {
      window.__showAetherConfirm('Sign Out of Google?', 'You will return to the Google Sign-In screen. Local IndexedDB files remain preserved.', () => sysState.signOutGoogle());
    });
    body.querySelector('#prof-pick-avatar').addEventListener('click', async () => {
      const picked = await pickFromApp('photo', { title: 'Choose Profile Avatar' });
      if (picked?.src) {
        sysState.updatePref({ avatarImage: picked.src });
        render();
      }
    });
    body.querySelector('#prof-clr-avatar')?.addEventListener('click', () => {
      sysState.updatePref({ avatarImage: '' });
      render();
    });
    body.querySelector('#prof-fill-contact').addEventListener('click', async () => {
      const c = await pickFromApp('contact', { title: 'Autofill Profile from Contacts' });
      if (!c) return;
      body.querySelector('#set-username').value = c.title;
      body.querySelector('#set-devbio').value = [c.role, c.email].filter(Boolean).join(' · ') || body.querySelector('#set-devbio').value;
      sysState.showToast('Contact Linked', `Loaded ${c.title} into profile draft.`);
    });
    body.querySelector('#save-user-btn').addEventListener('click', () => {
      const userName = body.querySelector('#set-username').value.trim() || 'Zenith User';
      const developerBio = body.querySelector('#set-devbio').value.trim();
      const passcode = body.querySelector('#set-passcode').value;
      sysState.updatePref({ userName, developerBio, passcode });
      sysState.showToast('Profile Saved', 'Updated local profile settings.');
    });
    body.querySelector('#new-prof-btn').addEventListener('click', async () => {
      const name = await dialogService.prompt({ title: 'Create New Profile', defaultValue: 'Workspace Profile', placeholder: 'Profile name' });
      if (!name?.trim()) return;
      const created = sysState.createProfile({ name: name.trim() });
      sysState.switchProfile(created.id, false);
      render();
    });
    body.querySelector('#prof-export-json').addEventListener('click', () => {
      const data = sysState.exportProfile();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zenith-profile-${(data.profile.name || 'user').replace(/[^a-z0-9_-]/gi, '_')}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      sysState.showToast('Profile Exported', 'Downloaded portable profile preferences JSON.');
    });
    const impIn = body.querySelector('#prof-import-file');
    body.querySelector('#prof-import-json').addEventListener('click', () => impIn.click());
    impIn.addEventListener('change', async () => {
      const f = impIn.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const created = sysState.importProfileJson(parsed);
        sysState.switchProfile(created.id, false);
        sysState.showToast('Profile Imported', `Switched to imported profile "${created.name}".`);
        render();
      } catch (err) {
        sysState.showToast('Import Failed', err.message);
      }
      impIn.value = '';
    });
    body.querySelectorAll('.sw-prof').forEach((b) =>
      b.addEventListener('click', () => {
        sysState.switchProfile(b.dataset.pid, false);
        render();
      })
    );
    body.querySelectorAll('.del-prof').forEach((b) =>
      b.addEventListener('click', () => {
        window.__showAetherConfirm(`Delete profile "${b.dataset.pname}"?`, 'Removes this local profile and its saved preferences.', () => {
          sysState.deleteProfile(b.dataset.pid);
          render();
        });
      })
    );
    body.querySelector('#sw-guest').addEventListener('click', () => {
      sysState.switchProfile('guest', true);
      render();
    });
  }

  async function renderAppsAssociations(body) {
    const p = sysState.prefs;
    const apps = await getAvailableApps();
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-file-associations">
        <div style="font-weight:700;font-size:13.5px;">Default Applications by File Type</div>
        <div style="font-size:11.5px;color:var(--text-secondary);">Choose which app Files opens automatically when double-clicking files.</div>
        ${[
          { ext: 'html', label: 'HTML (.html)', choices: [['', 'System Default (HTML Studio)'], ['preview', 'Preview'], ['code', 'Developer Studio'], ['browser', 'Compass Browser']] },
          { ext: 'md', label: 'Markdown (.md)', choices: [['', 'System Default (Preview)'], ['writer', 'Writer'], ['code', 'Developer Studio'], ['textedit', 'TextEdit']] },
          { ext: 'txt', label: 'Plain Text (.txt)', choices: [['', 'System Default (TextEdit)'], ['writer', 'Writer'], ['code', 'Developer Studio'], ['notes', 'Import to Notes']] },
          { ext: 'json', label: 'JSON Data (.json)', choices: [['', 'System Default (Preview)'], ['code', 'Developer Studio'], ['textedit', 'TextEdit']] },
          { ext: 'csv', label: 'Spreadsheet (.csv)', choices: [['', 'System Default (Sheets)'], ['preview', 'Preview'], ['code', 'Developer Studio']] },
          { ext: 'png', label: 'Images (.png/.jpg)', choices: [['', 'System Default (Preview)'], ['photos', 'Photos'], ['sketchpad', 'Paint Studio']] },
          { ext: 'pdf', label: 'PDF Documents (.pdf)', choices: [['', 'System Default (Preview)'], ['books', 'Books']] },
          { ext: 'zip', label: 'Archives (.zip)', choices: [['', 'System Default (Archive Utility)'], ['preview', 'Preview']] },
        ]
          .map((row) => {
            const cur = p.defaultAppsByExt?.[row.ext] || '';
            return `
              <div class="settings-row" style="font-size:12px;">
                <span style="font-weight:600;">${row.label}</span>
                <select class="app-input def-app-sel" data-ext="${row.ext}" style="max-width:220px;">
                  ${row.choices.map(([val, lbl]) => `<option value="${val}" ${cur === val ? 'selected' : ''}>${lbl}</option>`).join('')}
                </select>
              </div>`;
          })
          .join('')}
      </div>

      <div class="settings-group" data-setting-id="setting-app-capabilities">
        <div style="font-weight:700;font-size:13.5px;">Installed Application Capabilities (${apps.length})</div>
        <div style="max-height:290px; overflow-y:auto; display:flex; flex-direction:column; gap:6px;">
          ${apps
            .map(
              (a) => `
            <div class="settings-row" style="font-size:12px; border-bottom:1px solid var(--divider); padding-bottom:6px;">
              <div>
                <strong>${escapeHtml(a.name)}</strong>
                <span style="font-size:11px; color:var(--text-muted);"> · v${escapeHtml(a.version || '27.5')} · ${escapeHtml(a.category || 'App')}</span>
                <div style="font-size:11px; color:var(--text-secondary);">
                  ${a.offlineCapable !== false ? 'Offline Ready' : 'Online Required'} · ${a.multiWindow ? 'Multi-Window' : 'Single-Window'}${a.supportedFileTypes?.length ? ` · Files: ${escapeHtml(a.supportedFileTypes.slice(0, 5).join(', '))}` : ''}
                </div>
              </div>
              <button class="btn btn-secondary launch-app-cap" data-aid="${escapeHtml(a.id)}" style="min-height:24px; padding:2px 9px; font-size:11px;">Open</button>
            </div>`
            )
            .join('')}
        </div>
      </div>

      <div class="settings-group">
        <div style="font-weight:700;font-size:13.5px;">Browser & Platform Compatibility Matrix</div>
        <div style="font-size:11.5px;color:var(--text-secondary);">Live capability check for core browser APIs used by Zenith OS apps.</div>
        ${[
          ['Origin Private File System (OPFS)', typeof navigator !== 'undefined' && Boolean(navigator.storage?.getDirectory)],
          ['File System Access Picker', typeof window !== 'undefined' && typeof window.showOpenFilePicker === 'function'],
          ['Web Bluetooth', typeof navigator !== 'undefined' && Boolean(navigator.bluetooth)],
          ['Web Notifications', typeof window !== 'undefined' && 'Notification' in window],
          ['Geolocation API', typeof navigator !== 'undefined' && 'geolocation' in navigator],
          ['Async Clipboard API', typeof navigator !== 'undefined' && Boolean(navigator.clipboard)],
          ['WebRTC DataChannels (Beam Share)', typeof window !== 'undefined' && ('RTCPeerConnection' in window || 'webkitRTCPeerConnection' in window)],
          ['MediaDevices (Camera / Mic)', typeof navigator !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)],
        ]
          .map(
            ([label, supported]) => `
          <div class="settings-row" style="font-size:12px;">
            <span>${label}</span>
            <span style="font-weight:700;color:${supported ? '#30d158' : 'var(--text-muted)'};">${supported ? 'Supported' : 'Unavailable'}</span>
          </div>`
          )
          .join('')}
      </div>
    `;
    body.querySelectorAll('.def-app-sel').forEach((sel) =>
      sel.addEventListener('change', () => {
        const nextMap = { ...(sysState.prefs.defaultAppsByExt || {}) };
        if (sel.value) nextMap[sel.dataset.ext] = sel.value;
        else delete nextMap[sel.dataset.ext];
        if (sel.dataset.ext === 'png') {
          if (sel.value) {
            nextMap.jpg = sel.value;
            nextMap.jpeg = sel.value;
            nextMap.webp = sel.value;
          } else {
            delete nextMap.jpg;
            delete nextMap.jpeg;
            delete nextMap.webp;
          }
        }
        sysState.updatePref({ defaultAppsByExt: nextMap });
        sysState.showToast('Default App Updated', `Updated handler for .${sel.dataset.ext} files.`);
      })
    );
    body.querySelectorAll('.launch-app-cap').forEach((b) =>
      b.addEventListener('click', () => bus.emit('app:launch', { appId: b.dataset.aid }))
    );
  }

  function renderShortcutsStudio(body) {
    const shortcuts = getEffectiveShortcuts();
    let capturingId = null;
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;gap:8px;flex-wrap:wrap;">
        <div style="font-size:12.5px;color:var(--text-secondary);">Click any key binding to record a new shortcut. Conflicts are flagged automatically.</div>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-secondary" id="sc-open-auto">Open Automation Studio</button>
          <button class="btn btn-secondary" id="sc-reset-all">Reset Defaults</button>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-shortcuts-list">
        ${shortcuts
          .map(
            (sc) => `
          <div class="settings-row" style="border-bottom:1px solid var(--divider);padding-bottom:8px;">
            <div>
              <div style="font-weight:600;font-size:13px;">${escapeHtml(sc.label)}</div>
              <div style="font-size:11px;color:var(--text-muted);">${escapeHtml(sc.category || 'Global')}</div>
            </div>
            <button class="btn btn-secondary sc-rebind" data-scid="${sc.id}">${escapeHtml(sc.combo)}</button>
          </div>`
          )
          .join('')}
      </div>
    `;
    body.querySelector('#sc-open-auto').addEventListener('click', () => bus.emit('app:launch', { appId: 'shortcuts' }));
    body.querySelector('#sc-reset-all').addEventListener('click', () => {
      sysState.updatePref({ customShortcuts: [] });
      render();
    });
    body.querySelectorAll('.sc-rebind').forEach((btn) =>
      btn.addEventListener('click', () => {
        capturingId = btn.dataset.scid;
        btn.textContent = 'Press key combo...';
        const handler = (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return;
          document.removeEventListener('keydown', handler, true);
          const combo = eventToCombo(e);
          const conflict = findShortcutConflict(combo, capturingId);
          if (conflict) {
            sysState.showToast('Shortcut Conflict', `${combo} is already used by "${conflict.label}".`);
            render();
            return;
          }
          const custom = [...(sysState.prefs.customShortcuts || []).filter((x) => x.id !== capturingId), { id: capturingId, combo }];
          sysState.updatePref({ customShortcuts: custom });
          render();
        };
        document.addEventListener('keydown', handler, true);
      })
    );
  }

  function renderAccessibility(body) {
    const p = sysState.prefs;
    const isOpaque = Boolean(p.reducedTransparency || p.translucency === false);
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-high-contrast">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">High Contrast Mode</div>
            <div style="font-size:12px;color:var(--text-secondary);">Strengthens window borders, separators, and text contrast</div>
          </div>
          <button class="btn ${p.highContrast ? 'btn-primary' : 'btn-secondary'}" id="acc-hc">${p.highContrast ? 'On' : 'Off'}</button>
        </div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Reduce Motion</div>
            <div style="font-size:12px;color:var(--text-secondary);">Minimizes desktop, window, and Dock motion effects</div>
          </div>
          <button class="btn ${p.reducedMotion ? 'btn-primary' : 'btn-secondary'}" id="acc-rm">${p.reducedMotion ? 'On' : 'Off'}</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-reduce-transparency">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Reduce Transparency (Opaque Surfaces)</div>
            <div style="font-size:12px;color:var(--text-secondary);">Replaces frosted backdrop blur with high-legibility solid panels</div>
          </div>
          <button class="btn ${isOpaque ? 'btn-primary' : 'btn-secondary'}" id="acc-opaque">${isOpaque ? 'Opaque On' : 'Off'}</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-large-touch-targets">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Larger Interactive Touch Targets</div>
            <div style="font-size:12px;color:var(--text-secondary);">Expands buttons and controls to at least 44px height for touch & accessibility</div>
          </div>
          <button class="btn ${p.largeTouchTargets ? 'btn-primary' : 'btn-secondary'}" id="acc-touch">${p.largeTouchTargets ? 'Enabled' : 'Off'}</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-focus-rings">
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Enhanced Keyboard Focus Indicators</div>
            <div style="font-size:12px;color:var(--text-secondary);">Shows crisp high-visibility outlines when navigating with Tab/keyboard</div>
          </div>
          <button class="btn ${p.enhancedFocusRings !== false ? 'btn-primary' : 'btn-secondary'}" id="acc-focus">${p.enhancedFocusRings !== false ? 'Enabled' : 'Off'}</button>
        </div>
        <div class="settings-row">
          <div style="font-weight:600;">Interface Text Scale (${Math.round((p.textScale || 1) * 100)}%)</div>
          <input type="range" min="0.85" max="1.3" step="0.05" value="${p.textScale || 1}" id="acc-scale" class="cc-range" style="width:180px;" />
        </div>
      </div>
    `;
    body.querySelector('#acc-hc').addEventListener('click', () => {
      sysState.updatePref({ highContrast: !sysState.prefs.highContrast });
      render();
    });
    body.querySelector('#acc-rm').addEventListener('click', () => {
      sysState.updatePref({ reducedMotion: !sysState.prefs.reducedMotion });
      render();
    });
    body.querySelector('#acc-opaque').addEventListener('click', () => {
      const nextOpaque = !(sysState.prefs.reducedTransparency || sysState.prefs.translucency === false);
      sysState.updatePref({ reducedTransparency: nextOpaque, translucency: !nextOpaque });
      render();
    });
    body.querySelector('#acc-touch').addEventListener('click', () => {
      sysState.updatePref({ largeTouchTargets: !sysState.prefs.largeTouchTargets });
      render();
    });
    body.querySelector('#acc-focus').addEventListener('click', () => {
      sysState.updatePref({ enhancedFocusRings: !(sysState.prefs.enhancedFocusRings !== false) });
      render();
    });
    body.querySelector('#acc-scale').addEventListener('input', (e) => sysState.updatePref({ textScale: Number(e.target.value) }));
  }

  async function renderStorage(body) {
    const stats = await getStoreStats();
    const totalBytes = stats.reduce((a, b) => a + (b.bytes || 0), 0);
    const totalRecords = stats.reduce((a, b) => a + (b.count || 0), 0);
    let quotaText = `IndexedDB + localStorage active (${totalRecords} records, ${(totalBytes / 1024).toFixed(1)} KB)`;
    if (navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        quotaText = `${((est.usage || 0) / 1048576).toFixed(2)} MB used of ~${((est.quota || 0) / 1048576).toFixed(0)} MB (${totalRecords} DB records)`;
      } catch {}
    }
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-storage-breakdown">
        <div style="font-weight:700;">Browser Quota: ${quotaText}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:8px;margin-top:6px;">
          ${stats
            .map(
              (s) => `
            <div style="padding:8px 10px;border-radius:8px;background:var(--surface-input);font-size:12px;">
              <strong>${escapeHtml(s.storeName)}</strong>
              <div style="color:var(--text-secondary);">${s.count} records · ${(s.bytes / 1024).toFixed(1)} KB</div>
            </div>`
            )
            .join('')}
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button class="btn btn-secondary" id="st-clear-hist">Clear Browser History</button>
          <button class="btn btn-secondary" id="st-clear-tl">Clear Activity Timeline</button>
          <button class="btn btn-secondary" id="st-open-power">Activity & Power Center</button>
          <button class="btn btn-primary" id="st-open-backup">Open Backup & Recovery</button>
        </div>
      </div>
    `;
    body.querySelector('#st-clear-hist').addEventListener('click', async () => {
      await dbClear(STORES.HISTORY);
      render();
    });
    body.querySelector('#st-clear-tl').addEventListener('click', async () => {
      await dbClear(STORES.TIMELINE);
      render();
    });
    body.querySelector('#st-open-power').addEventListener('click', () => bus.emit('app:launch', { appId: 'monitor' }));
    body.querySelector('#st-open-backup').addEventListener('click', () => bus.emit('app:launch', { appId: 'backup' }));
  }

  let tmPreviewData = null;

  async function renderBackupRecovery(body) {
    const restorePoints = await listRestorePoints();
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-time-machine">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">Zenith Time Machine Restore Points (${restorePoints.length})</div>
            <div style="font-size:12px;color:var(--text-secondary);">Instant local snapshots of Drive files, notes, apps, and settings.</div>
          </div>
          <button class="btn btn-primary" id="set-tm-create">+ Create Restore Point</button>
        </div>
        ${
          tmPreviewData
            ? `<div style="margin-top:8px;padding:10px;border-radius:10px;border:1px solid var(--accent);background:var(--accent-soft);display:flex;flex-direction:column;gap:6px;">
                 <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                   <strong>Preview: ${escapeHtml(tmPreviewData.name)}</strong>
                   <span style="font-size:11.5px;">${tmPreviewData.totalRecords} records · ${(tmPreviewData.approxBytes / 1024).toFixed(1)} KB</span>
                 </div>
                 <div style="display:flex;gap:6px;flex-wrap:wrap;">
                   ${tmPreviewData.stores.map((s) => `<span style="font-size:11px;padding:2px 7px;border-radius:999px;background:var(--surface-card);">${escapeHtml(s.storeName)}: ${s.count}</span>`).join('')}
                 </div>
                 <div style="display:flex;gap:6px;justify-content:flex-end;">
                   <button class="btn btn-secondary" id="set-tm-prev-close">Close</button>
                   <button class="btn btn-primary" id="set-tm-prev-restore">Restore…</button>
                 </div>
               </div>`
            : ''
        }
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
          ${
            restorePoints.length === 0
              ? '<div style="font-size:12px;color:var(--text-secondary);">No restore points saved yet. Click Create Restore Point to snapshot your current workspace.</div>'
              : restorePoints
                  .map(
                    (pt) => `
                  <div class="settings-row" style="padding:8px 10px;border:1px solid var(--divider);border-radius:10px;gap:8px;flex-wrap:wrap;">
                    <div style="min-width:170px;">
                      <div style="font-weight:700;font-size:13px;">${escapeHtml(pt.name)}</div>
                      <div style="font-size:11.5px;color:var(--text-secondary);">${new Date(pt.createdAt).toLocaleString()} · ${pt.summary?.totalRecords || 0} records</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap;">
                      <button class="btn btn-secondary set-tm-preview" data-id="${escapeHtml(pt.id)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Preview</button>
                      <button class="btn btn-primary set-tm-restore" data-id="${escapeHtml(pt.id)}" data-name="${escapeHtml(pt.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Restore</button>
                      <button class="btn btn-danger set-tm-del" data-id="${escapeHtml(pt.id)}" data-name="${escapeHtml(pt.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Delete</button>
                    </div>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-backup-export">
        <div style="font-weight:700;font-size:13.5px;">Full OS Snapshot Export & Restore</div>
        <div style="font-size:12px;color:var(--text-secondary);">Create verifiable JSON snapshots of your Zenith Drive files, notes, workflows, and settings.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button class="btn btn-primary" id="sys-open-backup">Open Full Backup & Time Machine App</button>
          <button class="btn btn-secondary" id="sys-clear-cache">Reset Offline Cache & Reload</button>
        </div>
      </div>
      <div class="settings-group" data-setting-id="setting-factory-reset" style="border-color:rgba(255,69,58,0.35);">
        <div style="font-weight:700; font-size:14px; color:var(--danger);">Safe Recovery & Factory Reset</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-secondary" id="sys-restore-layout">Restore Default Desktop Layout</button>
          <button class="btn btn-secondary" id="sys-safe-mode">Restart in Safe Recovery Mode</button>
          <button class="btn btn-danger" id="factory-reset-btn">Factory Reset Zenith OS...</button>
        </div>
      </div>
    `;

    const doRestorePoint = (id, name) => {
      window.__showAetherConfirm(
        `Restore "${name}"?`,
        'Replaces current files, notes, and workspace data with this Time Machine snapshot. Existing snapshots remain saved.',
        async () => {
          const res = await restoreFromRestorePoint(id, { includePrefs: true });
          sysState.showToast('Time Machine Restored', `Restored "${res.name}". Reloading...`);
          setTimeout(() => location.reload(), 800);
        }
      );
    };

    body.querySelector('#set-tm-create')?.addEventListener('click', async () => {
      const name = await dialogService.prompt({
        title: 'Create Time Machine Restore Point',
        message: 'Label this snapshot:',
        defaultValue: `Checkpoint ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
      });
      if (!name || !name.trim()) return;
      const pt = await createRestorePoint({ name: name.trim(), includePrefs: true });
      sysState.showToast('Snapshot Created', `Saved "${pt.name}" to Time Machine.`);
      render();
    });
    body.querySelector('#set-tm-prev-close')?.addEventListener('click', () => {
      tmPreviewData = null;
      render();
    });
    body.querySelector('#set-tm-prev-restore')?.addEventListener('click', () => {
      if (tmPreviewData) doRestorePoint(tmPreviewData.id, tmPreviewData.name);
    });
    body.querySelectorAll('.set-tm-preview').forEach((b) =>
      b.addEventListener('click', async () => {
        tmPreviewData = await previewRestorePoint(b.dataset.id);
        render();
      })
    );
    body.querySelectorAll('.set-tm-restore').forEach((b) =>
      b.addEventListener('click', () => doRestorePoint(b.dataset.id, b.dataset.name))
    );
    body.querySelectorAll('.set-tm-del').forEach((b) =>
      b.addEventListener('click', () => {
        window.__showAetherConfirm(`Delete snapshot "${b.dataset.name}"?`, 'Removes this Time Machine restore point.', async () => {
          await deleteRestorePoint(b.dataset.id);
          if (tmPreviewData?.id === b.dataset.id) tmPreviewData = null;
          render();
        });
      })
    );

    body.querySelector('#sys-open-backup').addEventListener('click', () => bus.emit('app:launch', { appId: 'backup' }));
    body.querySelector('#sys-restore-layout').addEventListener('click', () => {
      sysState.restoreDefaultDesktopLayout();
      wm.clampAllToViewport();
      sysState.showToast('Layout Restored', 'Default Dock and Desktop icon positions restored.');
    });
    body.querySelector('#sys-safe-mode').addEventListener('click', () => {
      const u = new URL(location.href);
      u.searchParams.set('safemode', '1');
      location.href = u.toString();
    });
    body.querySelector('#sys-clear-cache').addEventListener('click', async () => {
      try {
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((r) => r.unregister()));
        }
      } catch {}
      location.reload();
    });
    body.querySelector('#factory-reset-btn').addEventListener('click', () => {
      window.__showAetherConfirm(
        'Factory Reset Zenith OS?',
        'This permanently deletes all local files, notes, mail, passwords vault, calendar events, and preferences.',
        async () => {
          await factoryResetAll();
          window.location.reload();
        }
      );
    });
  }

  async function renderQualityCenter(body) {
    const [storageProbe, apps, tmPoints] = await Promise.all([
      probeStorageCapabilities(),
      getAvailableApps(),
      listRestorePoints(),
    ]);
    const sessCheck = wm.inspectSavedSession();
    const brokenApps = apps.filter((a) => !a.id || typeof a.mount !== 'function');
    const appliedTheme = document.documentElement.getAttribute('data-theme');
    const themeOk = ['light', 'dark'].includes(appliedTheme);

    let swState = 'Offline cache not applicable';
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.hostname !== 'appassets.androidplatform.net') {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        swState = reg?.active ? 'Active & Cached' : 'Waiting / Unregistered';
      } catch {
        swState = 'Unavailable';
      }
    } else if (location.hostname === 'appassets.androidplatform.net') {
      swState = 'Bundled Android WebView Origin';
    }

    const checks = [
      {
        id: 'storage',
        title: 'IndexedDB & localStorage Persistence',
        status: storageProbe.indexedDbOk && storageProbe.localStorageOk ? 'pass' : storageProbe.indexedDbOk ? 'warn' : 'fail',
        detail: `IndexedDB: ${storageProbe.indexedDbOk ? 'Read/Write OK' : storageProbe.indexedDbError || 'Unavailable'} · localStorage: ${storageProbe.localStorageOk ? 'OK' : storageProbe.localStorageError || 'Restricted'}`,
        actionLabel: 'Storage Manager',
        actionTab: 'storage',
      },
      {
        id: 'theme',
        title: 'Theme & Visual Tokens Synchronization',
        status: themeOk ? 'pass' : 'fail',
        detail: `Active DOM theme "${appliedTheme}", preference "${sysState.prefs.theme || 'dark'}", custom themes saved: ${(sysState.prefs.customThemes || []).length}`,
        actionLabel: 'Re-apply Visuals',
        actionFn: () => {
          sysState.applyVisuals();
          sysState.showToast('Visuals Synced', 'Re-applied Zenith theme & accessibility tokens.');
          render();
        },
      },
      {
        id: 'apps',
        title: 'Application Registry & Mount Integrity',
        status: brokenApps.length === 0 && apps.length > 0 ? 'pass' : 'fail',
        detail: `${apps.length} app(s) registered · ${brokenApps.length} broken entry points`,
        actionLabel: 'Inspect Capabilities',
        actionTab: 'apps',
      },
      {
        id: 'session',
        title: 'Window Session & Workspace Layouts',
        status: sessCheck.status === 'corrupt' || sessCheck.crashLoopDetected ? 'warn' : 'pass',
        detail:
          sessCheck.status === 'corrupt'
            ? `Damaged session JSON detected (${sessCheck.error})`
            : `${wm.getAllWindows().length} active window(s) · ${wm.getWorkspaceLayouts().length} saved layout(s)`,
        actionLabel: sessCheck.status === 'corrupt' ? 'Repair Session…' : 'Manage Continuity',
        actionFn: () => {
          if (sessCheck.status === 'corrupt') {
            window.__showAetherConfirm('Clear Damaged Session?', 'Clears only broken window session data.', () => {
              wm.clearSavedSession();
              render();
            });
          } else {
            tab = 'clipboard';
            render();
          }
        },
      },
      {
        id: 'timemachine',
        title: 'Zenith Time Machine Readiness',
        status: tmPoints.length > 0 ? 'pass' : 'warn',
        detail: tmPoints.length > 0 ? `${tmPoints.length} verified restore point(s) available` : 'No restore points created yet',
        actionLabel: tmPoints.length > 0 ? 'Manage Snapshots' : 'Create Snapshot',
        actionFn: async () => {
          if (tmPoints.length > 0) {
            tab = 'backup';
            render();
          } else {
            await createRestorePoint({ name: 'Health Check Snapshot', includePrefs: true });
            sysState.showToast('Snapshot Created', 'Created Time Machine restore point.');
            render();
          }
        },
      },
      {
        id: 'offline',
        title: 'Connectivity & Offline Shell',
        status: sysState.isOnline ? 'pass' : 'warn',
        detail: `Network: ${sysState.isOnline ? 'Online' : 'Offline Mode Active'} · Shell: ${swState}`,
        actionLabel: 'Network Settings',
        actionTab: 'network',
      },
    ];

    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-quality-center">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:14px;">Zenith OS Quality & Readiness Center</div>
            <div style="font-size:12px;color:var(--text-secondary);">Honest live verification of storage, visual tokens, app mounts, sessions, and snapshots.</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-secondary" id="qc-recheck">Run Checks</button>
            <button class="btn btn-primary" id="qc-export">Export Sanitized Report</button>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
          ${checks
            .map(
              (c, idx) => `
            <div class="settings-row" style="padding:10px;border:1px solid var(--divider);border-radius:10px;gap:10px;flex-wrap:wrap;">
              <div style="min-width:190px;flex:1;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <span class="qc-badge qc-${c.status}">${c.status === 'pass' ? 'PASS' : c.status === 'warn' ? 'NOTICE' : 'FAIL'}</span>
                  <strong style="font-size:13px;">${escapeHtml(c.title)}</strong>
                </div>
                <div style="font-size:11.5px;color:var(--text-secondary);margin-top:3px;">${escapeHtml(c.detail)}</div>
              </div>
              <button class="btn btn-secondary qc-action" data-idx="${idx}" style="min-height:26px;padding:3px 10px;font-size:11.5px;">${escapeHtml(c.actionLabel)}</button>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;

    body.querySelector('#qc-recheck')?.addEventListener('click', () => render());
    body.querySelector('#qc-export')?.addEventListener('click', () => {
      const report = {
        exportedAt: new Date().toISOString(),
        platformVersion: PLATFORM_VERSION,
        safeMode: services.safeMode,
        checks: checks.map((c) => ({ id: c.id, title: c.title, status: c.status, detail: redactSecrets(c.detail) })),
        recentLogs: diagLogs.slice(0, 20).map((l) => ({
          level: l.level,
          message: redactSecrets(l.message),
          time: l.time,
        })),
      };
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zenith-quality-report-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      sysState.showToast('Report Exported', 'Downloaded redacted Quality Center diagnostic report.');
    });
    body.querySelectorAll('.qc-action').forEach((b) =>
      b.addEventListener('click', () => {
        const chk = checks[Number(b.dataset.idx)];
        if (!chk) return;
        if (chk.actionFn) chk.actionFn();
        else if (chk.actionTab) {
          tab = chk.actionTab;
          render();
        }
      })
    );
  }

  async function renderAbout(body) {
    let swInfo = 'Disabled (bundled APK/local mode)';
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.hostname !== 'appassets.androidplatform.net') {
      try {
        const reg = await navigator.serviceWorker.getRegistration();
        swInfo = reg?.active ? 'Active — Offline Shell Precached' : 'Not registered yet';
      } catch {
        swInfo = 'Unavailable';
      }
    }
    const p = sysState.prefs;
    const runningSvcs = services.list().filter((s) => s.status === 'running').length;
    body.innerHTML = `
      <div class="settings-group" data-setting-id="setting-system-info">
        <div style="font-weight:800;font-size:17px;">Zenith OS · Platform v${escapeHtml(PLATFORM_VERSION)}</div>
        <div style="font-size:12px;color:var(--text-secondary);">Zenith Core Engine + Liquid Glass Desktop + Developer & Automation Suite</div>
        <div class="settings-row"><span>Running Core Services</span><strong>${runningSvcs} / ${services.list().length}</strong></div>
        <div class="settings-row"><span>Open Windows</span><strong>${wm.getAllWindows().length}</strong></div>
        <div class="settings-row"><span>Offline Shell Status</span><span>${escapeHtml(swInfo)}</span></div>
        <div class="settings-row"><span>Logical CPU Threads</span><span>${typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 'Unavailable'}</span></div>
        <div class="settings-row"><span>Device Memory Estimate</span><span>${typeof navigator !== 'undefined' && navigator.deviceMemory ? `~${navigator.deviceMemory} GB` : 'Hidden by Browser'}</span></div>
        <div class="settings-row"><span>Viewport</span><span>${window.innerWidth} × ${window.innerHeight}</span></div>
        <div class="settings-row"><span>Diagnostic Ring Logs</span><span>${diagLogs.length} buffered entries</span></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;">
          <button class="btn btn-primary" id="about-quality">Open Quality Center</button>
          <button class="btn btn-secondary" id="about-power">Activity & Power Center</button>
          <button class="btn btn-secondary" id="about-devtools">Developer Mode</button>
          <button class="btn btn-secondary" id="about-sysinfo">Hardware Summary Window</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-web-publishing-ads">
        <div style="font-weight:700;font-size:13.5px;">Web Publishing & Google AdSense</div>
        <div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(getWebPublishingStatus(p).reason)}</div>
        <div class="settings-row">
          <div>
            <div style="font-weight:600;">Enable Google AdSense (Web Only)</div>
            <div style="font-size:11.5px;color:var(--text-secondary);">Never loads inside Android WebView or offline bundles</div>
          </div>
          <button class="btn ${p.webAdsEnabled ? 'btn-primary' : 'btn-secondary'}" id="ads-toggle-btn">${p.webAdsEnabled ? 'Enabled' : 'Disabled'}</button>
        </div>
        <div class="settings-row" style="gap:8px;flex-wrap:wrap;">
          <input class="app-input" id="ads-pub-id" placeholder="Publisher ID (ca-pub-XXXXXXXXXXXXXXXX)" value="${escapeHtml(p.adSensePublisherId || '')}" style="flex:1;min-width:210px;" />
          <input class="app-input" id="ads-slot-id" placeholder="Ad Slot ID (optional digits)" value="${escapeHtml(p.adSenseSlotId || '')}" style="width:180px;" />
          <button class="btn btn-primary" id="ads-save-btn">Save AdSense</button>
        </div>
      </div>

      <div class="settings-group" data-setting-id="setting-system-updates">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div>
            <div style="font-weight:700;font-size:13.5px;">System Update Center</div>
            <div style="font-size:12px;color:var(--text-secondary);">Installed version: <strong>${escapeHtml(p.installedUpdateVersion || PLATFORM_VERSION)}</strong>${p.lastUpdateCheckAt ? ` · Last checked ${new Date(p.lastUpdateCheckAt).toLocaleString()}` : ''}</div>
          </div>
          <button class="btn btn-primary" id="about-check-update">Check Offline Shell Update</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;margin-top:8px;">
          ${SYSTEM_RELEASE_NOTES.map(
            (rel) => `
              <div style="padding:10px 12px;border:1px solid var(--divider);border-radius:10px;background:var(--surface-input);">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:13px;">v${escapeHtml(rel.version)} — ${escapeHtml(rel.title)}</strong>
                  <span style="font-size:11px;color:var(--text-muted);">${escapeHtml(rel.date)}</span>
                </div>
                <ul style="margin:6px 0 0 18px;padding:0;font-size:12px;color:var(--text-secondary);line-height:1.5;">
                  ${rel.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}
                </ul>
              </div>`
          ).join('')}
        </div>
      </div>
    `;
    body.querySelector('#about-quality')?.addEventListener('click', () => {
      tab = 'quality';
      render();
    });
    body.querySelector('#about-power').addEventListener('click', () => bus.emit('app:launch', { appId: 'monitor' }));
    body.querySelector('#about-devtools').addEventListener('click', () => bus.emit('app:launch', { appId: 'devtools', context: { tab: 'services' } }));
    body.querySelector('#about-sysinfo').addEventListener('click', () => bus.emit('app:launch', { appId: 'sysinfo' }));
    body.querySelector('#ads-toggle-btn')?.addEventListener('click', () => {
      const nextEnabled = !sysState.prefs.webAdsEnabled;
      sysState.updatePref({ webAdsEnabled: nextEnabled });
      initWebAds(sysState.prefs);
      render();
    });
    body.querySelector('#ads-save-btn')?.addEventListener('click', () => {
      const pubId = (body.querySelector('#ads-pub-id')?.value || '').trim();
      const slotId = (body.querySelector('#ads-slot-id')?.value || '').trim();
      if (pubId && !isValidAdSensePublisherId(pubId)) {
        sysState.showToast('Invalid Publisher ID', 'Use Google AdSense format ca-pub-XXXXXXXXXXXXXXXX.');
        return;
      }
      sysState.updatePref({ adSensePublisherId: pubId, adSenseSlotId: slotId });
      const res = initWebAds(sysState.prefs);
      sysState.showToast('Web Publishing Updated', res.loaded ? 'AdSense script initialized for Web.' : 'Saved AdSense configuration.');
      render();
    });
    body.querySelector('#about-check-update')?.addEventListener('click', async () => {
      const checkedAt = Date.now();
      let msg = 'Zenith OS offline shell is up to date.';
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && location.hostname !== 'appassets.androidplatform.net') {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) {
            await reg.update();
            msg = reg.waiting ? 'A new offline shell update is ready on next reload.' : 'Offline shell cache checked — running latest bundle.';
          } else {
            msg = 'Service Worker is not registered in this context.';
          }
        } catch {
          msg = 'Unable to check Service Worker update while offline.';
        }
      } else {
        msg = 'Bundled native shell runs directly from local application assets.';
      }
      sysState.updatePref({ lastUpdateCheckAt: checkedAt });
      sysState.showToast('Update Check', msg);
      render();
    });
  }

  const offWall = bus.on('wallpaper:changed', () => {
    if (tab === 'wallpaper') render();
  });
  const offAuth = bus.on('google:auth-changed', () => {
    if (tab === 'users') render();
  });
  const offMailId = bus.on('mail:identity-changed', () => {
    if (tab === 'users') render();
  });
  appCtx?.addCleanup?.(offWall);
  appCtx?.addCleanup?.(offAuth);
  appCtx?.addCleanup?.(offMailId);

  if (launchContext?.wallpaperNodeId) {
    applyContext(launchContext);
  } else {
    render();
  }

  return {
    cleanup: () => {
      offWall();
      offAuth();
    },
    onContext: (ctx) => applyContext(ctx),
    onGetSessionContext: () => ({ tab }),
    onGetHandoff: () => ({
      sourceApp: 'settings',
      title: `Zenith Settings (${tab})`,
      imageSrc: sysState.prefs.customWallpaper || undefined,
      text: `Theme: ${sysState.prefs.theme}, Accent: ${sysState.prefs.accentColor}, Active Workspace: ${sysState.getActiveSpaceName()}`,
    }),
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
