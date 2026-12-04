import { STORES, dbGetAll, dbPut, dbDelete, prefsStorage, createRestorePoint } from '../core/storage.js';
import { APP_ICONS } from '../core/icons.js';
import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { dialogService } from '../core/dialogs.js';
import {
  PUBLISH_METHOD_META,
  cloudStore,
  createPackageFromManifest,
} from '../core/cloud-store.js';
import { openPublishWizardModal } from '../core/app-publisher.js';

export const STORE_CATALOG = [
  {
    id: 'sketchpad',
    name: 'Paint Studio',
    category: 'Creativity',
    featured: true,
    recommended: true,
    addedOrder: 5,
    version: '1.3.0',
    previousVersion: '1.2.0',
    changelog: 'Added shapes (line, rectangle, circle), eraser, 20-step undo, and PNG export.',
    developer: 'Zenith Studio',
    developerBio: 'Core creative utilities crafted for touch and mouse.',
    permissions: ['Files: Save to Pictures'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    desc: 'Vector-shape and freehand drawing studio. Export PNGs straight to Pictures.',
    icon: APP_ICONS.sketchpad,
  },
  {
    id: 'focus',
    name: 'Focus Timer',
    category: 'Productivity',
    featured: true,
    recommended: true,
    addedOrder: 4,
    version: '1.1.0',
    previousVersion: '1.0.0',
    changelog: 'Added 5-minute break presets and Notification Center integration.',
    developer: 'Zenith Productivity',
    developerBio: 'Calm time-management tools.',
    permissions: ['Notifications'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    desc: 'Pomodoro work & break timer with desktop notification alerts.',
    icon: APP_ICONS.focus,
  },
  {
    id: 'worldclock',
    name: 'World Clock',
    category: 'Utilities',
    featured: false,
    recommended: true,
    addedOrder: 3,
    version: '1.2.0',
    previousVersion: '1.0.1',
    changelog: 'Added countdown timer, lap stopwatch, and session alarms alongside World Clock.',
    developer: 'Zenith Utilities',
    developerBio: 'Essential everyday tools.',
    permissions: ['Notifications'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    desc: 'World clocks, countdown timer, lap stopwatch, and desktop alarms.',
    icon: APP_ICONS.worldclock,
  },
  {
    id: 'converter',
    name: 'Unit Converter',
    category: 'Utilities',
    featured: false,
    recommended: false,
    addedOrder: 2,
    version: '1.1.0',
    previousVersion: '1.0.0',
    changelog: 'Added digital storage unit precision.',
    developer: 'Zenith Utilities',
    developerBio: 'Essential everyday tools.',
    permissions: ['None'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    desc: 'Instant conversion for length, weight, and digital data units.',
    icon: APP_ICONS.converter,
  },
  {
    id: 'kanban',
    name: 'Kanban Flow',
    category: 'Productivity',
    featured: true,
    recommended: true,
    addedOrder: 8,
    version: '1.1.0',
    previousVersion: '1.0.0',
    changelog: 'Added persistent To Do / In Progress / Done board state.',
    developer: 'Zenith Productivity',
    developerBio: 'Calm time-management tools.',
    permissions: ['Local App Data'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    desc: 'Three-column visual task board with persistent project cards.',
    icon: APP_ICONS.kanban,
  },
  {
    id: 'flashcards',
    name: 'Flashcards Studio',
    category: 'Education',
    featured: false,
    recommended: true,
    addedOrder: 7,
    version: '1.0.2',
    previousVersion: '1.0.0',
    changelog: 'Added custom card creation and persistent deck storage.',
    developer: 'Zenith Learning',
    developerBio: 'Interactive study companions.',
    permissions: ['Local App Data'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    desc: 'Interactive flip-card study deck for quick revision and self-quizzing.',
    icon: APP_ICONS.flashcards,
  },
  {
    id: 'gamegrid',
    name: 'Memory Grid',
    category: 'Entertainment',
    featured: true,
    recommended: false,
    addedOrder: 6,
    version: '1.1.0',
    previousVersion: '1.0.0',
    changelog: 'Added best-score tracking and notification milestones.',
    developer: 'Zenith Arcade',
    developerBio: 'Lightweight browser games.',
    permissions: ['Local App Data', 'Notifications'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    desc: 'Classic 4×4 symbol memory puzzle with persistent personal best scores.',
    icon: APP_ICONS.gamegrid,
  },
];

export async function getInstalledAppIds() {
  const rows = await dbGetAll(STORES.APPS);
  return new Set(rows.map((r) => r.id));
}

function compareVersions(a = '1.0.0', b = '1.0.0') {
  const pa = String(a).split('.').map(Number);
  const pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function mountAppStore(container, winObj, launchContext, appCtx) {
  winObj.setTitle('App Store');
  let installedRows = new Map();
  let customPkgs = [];
  let section = launchContext?.section || 'featured'; // featured | community | recommended | recent | category
  let activeCategory = 'All';
  let filter = '';
  let detailAppId = launchContext?.appId || null;
  let importStatus = null;
  let installProgress = null; // { appId, stage, pct }

  async function load() {
    const rows = await dbGetAll(STORES.APPS);
    installedRows = new Map(rows.map((r) => [r.id, r]));
    customPkgs = await dbGetAll(STORES.CUSTOM_APPS);
    render();
  }

  function fullCatalog() {
    const mergedMap = new Map();
    for (const p of customPkgs) {
      if (p.publishedToStore || p.isCloudCommunity || installedRows.has(p.id)) {
        mergedMap.set(p.id, p);
      }
    }
    for (const cloudPkg of cloudStore.getCommunityCatalog()) {
      mergedMap.set(cloudPkg.id, cloudPkg);
    }

    const mappedCustom = [...mergedMap.values()].map((p) => {
      const methodBadge = PUBLISH_METHOD_META[p.publishMethod]?.badge || 'Community App';
      return {
        id: p.id,
        name: p.name,
        category: p.category || 'Utilities',
        featured: true,
        recommended: true,
        isCommunity: Boolean(p.isCloudCommunity || p.publishedToStore),
        addedOrder: 100 + (p.updatedAt || 0) / 1e12,
        version: p.version || '1.0.0',
        previousVersion: p.previousVersion || null,
        changelog: p.changelog || 'Published HTML application package.',
        developer: p.developer || p.authorName || 'Community Creator',
        authorUid: p.authorUid || '',
        authorName: p.authorName || p.developer || 'Community Creator',
        publishMethodBadge: methodBadge,
        developerBio: p.developerBio || 'Community Zenith OS creator.',
        permissions: p.permissions || ['storage.app'],
        compatibility: p.compatibility || { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
        desc: p.description || 'Community HTML app.',
        icon: APP_ICONS[p.iconKey] || APP_ICONS.creatorhub,
        isCustom: true,
        customPkg: p,
      };
    });
    mappedCustom.sort((a, b) => (b.customPkg?.updatedAt || 0) - (a.customPkg?.updatedAt || 0));
    return [...mappedCustom, ...STORE_CATALOG];
  }

  function openPublisher(initialTab = 'html_upload') {
    openPublishWizardModal({
      initialTab,
      onOpenInStudio: (pkg) => {
        bus.emit('app:launch', { appId: 'creatorhub', context: { forkPackage: pkg } });
      },
      onPublished: async (pkg) => {
        importStatus = { ok: true, message: `Published "${pkg.name}" globally — now visible to everyone!` };
        detailAppId = pkg.id;
        await load();
      },
    });
  }

  function render() {
    const catalog = fullCatalog();
    const categories = ['All', 'Productivity', 'Utilities', 'Creativity', 'Education', 'Entertainment'];
    const communityCount = catalog.filter((a) => a.isCustom).length;

    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar">
          <div class="sidebar-section-label">Discover</div>
          <button class="sidebar-item ${section === 'featured' && !detailAppId ? 'active' : ''}" data-sec="featured">Featured</button>
          <button class="sidebar-item ${section === 'community' && !detailAppId ? 'active' : ''}" data-sec="community">
            <span>Community HTML</span>
            ${communityCount ? `<span style="font-size:10.5px;opacity:.75;">${communityCount}</span>` : ''}
          </button>
          <button class="sidebar-item ${section === 'recommended' && !detailAppId ? 'active' : ''}" data-sec="recommended">Recommended</button>
          <button class="sidebar-item ${section === 'recent' && !detailAppId ? 'active' : ''}" data-sec="recent">Recently Added</button>
          <div class="sidebar-section-label">Categories</div>
          ${categories
            .map(
              (c) => `<button class="sidebar-item ${section === 'category' && activeCategory === c && !detailAppId ? 'active' : ''}" data-cat="${c}">${c}</button>`
            )
            .join('')}
          <div class="sidebar-section-label">Publish to Store</div>
          <button class="sidebar-item store-pub-way" data-way="html_upload">📄 Upload .html File</button>
          <button class="sidebar-item store-pub-way" data-way="paste_html">📋 Paste HTML Code</button>
          <button class="sidebar-item store-pub-way" data-way="zip_archive">🗜 Import .zip Bundle</button>
          <button class="sidebar-item store-pub-way" data-way="vfs_file">📁 From Zenith Drive</button>
          <button class="sidebar-item store-pub-way" data-way="url_wrapper">🌐 Publish Web URL</button>
          <button class="btn btn-secondary" id="store-import-pkg" style="width:100%;margin-top:6px;">Import .aetherapp.json</button>
          <button class="btn btn-secondary" id="store-open-creator" style="width:100%; margin-top:6px;">Open Creator Hub</button>
          <input type="file" accept=".json,.aetherapp.json" id="store-pkg-input" class="hidden" />
        </aside>
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:14px;">${detailAppId ? 'Application Details' : 'Zenith App Store'}</strong>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <button class="btn btn-primary" id="store-publish-any">+ Publish App</button>
              <input type="search" class="app-input" id="store-search" placeholder="Search apps, creators..." value="${escapeHtml(filter)}" style="width:190px;" />
            </div>
          </div>
          <div class="app-scroll" id="store-body"></div>
        </div>
      </div>
    `;

    const body = container.querySelector('#store-body');
    const pkgInput = container.querySelector('#store-pkg-input');

    container.querySelectorAll('[data-sec]').forEach((b) =>
      b.addEventListener('click', () => {
        detailAppId = null;
        section = b.dataset.sec;
        render();
      })
    );
    container.querySelectorAll('[data-cat]').forEach((b) =>
      b.addEventListener('click', () => {
        detailAppId = null;
        section = 'category';
        activeCategory = b.dataset.cat;
        render();
      })
    );
    container.querySelectorAll('.store-pub-way').forEach((b) =>
      b.addEventListener('click', () => openPublisher(b.dataset.way))
    );
    container.querySelector('#store-publish-any').addEventListener('click', () => openPublisher('html_upload'));
    container.querySelector('#store-open-creator').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'creatorhub' });
    });
    container.querySelector('#store-import-pkg').addEventListener('click', () => pkgInput.click());
    pkgInput.addEventListener('change', async () => {
      const file = pkgInput.files?.[0];
      if (!file) return;
      try {
        const pkg = createPackageFromManifest(await file.text());
        const res = await cloudStore.publishPackage(pkg, { installLocally: true });
        importStatus = {
          ok: true,
          message: `Published "${res.pkg.name}" v${res.pkg.version} to Global App Store!`,
        };
        detailAppId = res.pkg.id;
        await load();
        return;
      } catch (err) {
        importStatus = { ok: false, message: err?.message || 'Failed to parse JSON package file.' };
      }
      pkgInput.value = '';
      render();
    });

    const sInput = container.querySelector('#store-search');
    sInput.addEventListener('input', () => {
      detailAppId = null;
      filter = sInput.value;
      render();
      container.querySelector('#store-search')?.focus();
    });

    if (detailAppId) {
      const app = catalog.find((a) => a.id === detailAppId);
      if (app) return renderDetail(body, app);
      detailAppId = null;
    }

    renderCatalog(body, catalog);
  }

  function renderCatalog(body, catalog) {
    const q = filter.trim().toLowerCase();
    let list = catalog.filter(
      (a) =>
        !q ||
        a.name.toLowerCase().includes(q) ||
        a.category.toLowerCase().includes(q) ||
        a.desc.toLowerCase().includes(q) ||
        (a.authorName || '').toLowerCase().includes(q) ||
        (a.developer || '').toLowerCase().includes(q)
    );
    if (!q) {
      if (section === 'featured') list = list.filter((a) => a.featured);
      else if (section === 'community') list = list.filter((a) => a.isCustom);
      else if (section === 'recommended') list = list.filter((a) => a.recommended);
      else if (section === 'recent') list = [...list].sort((a, b) => (b.addedOrder || 0) - (a.addedOrder || 0));
      else if (section === 'category' && activeCategory !== 'All') {
        list = list.filter((a) => a.category === activeCategory);
      }
    }

    const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
    const showWebSignInBanner = !gAcc && sysState.canUseGoogleAuth();
    body.innerHTML = `
      ${
        showWebSignInBanner
          ? `<div class="settings-group" style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px;">
               <div style="font-size:12px;color:var(--text-secondary);">
                 <strong>Global Cloud App Store:</strong> Sign in with Google to publish HTML apps globally and see community apps from every user.
               </div>
               <button class="btn btn-primary" id="store-google-signin-btn">Sign in with Google</button>
             </div>`
          : ''
      }
      ${
        importStatus
          ? `<div class="settings-group" style="border-color:${importStatus.ok ? '#30d158' : '#ff453a'};">
               <div style="font-size:12.5px; font-weight:600; color:${importStatus.ok ? '#30d158' : '#ff453a'};">${escapeHtml(importStatus.message)}</div>
             </div>`
          : ''
      }
      <div class="store-grid">
        ${
          list.length === 0
            ? `<div style="grid-column:1/-1; color:var(--text-secondary); padding:16px;">
                 ${
                   section === 'community'
                     ? 'No community HTML apps published yet. Click <b>+ Publish App</b> above or open Creator Hub to publish the first HTML app!'
                     : 'No matching applications found.'
                 }
               </div>`
            : list
                .map((app) => {
                  const inst = installedRows.get(app.id);
                  const hasUpdate = inst && compareVersions(app.version, inst.version || '1.0.0') > 0;
                  return `
                  <div class="store-card">
                    <div class="store-card-head" style="cursor:pointer;" data-detail="${escapeHtml(app.id)}">
                      ${app.icon}
                      <div style="min-width:0;">
                        <div style="font-weight:700; font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(app.name)}</div>
                        <div style="font-size:11.5px; color:var(--text-secondary);">
                          ${escapeHtml(app.category)} · v${escapeHtml(app.version)}
                          ${app.isCustom ? ` · By ${escapeHtml(app.authorName)}` : ''}
                        </div>
                        ${
                          app.isCustom
                            ? `<span style="display:inline-block;margin-top:3px;font-size:10px;font-weight:600;padding:1px 7px;border-radius:999px;background:rgba(10,132,255,0.16);color:#60a5fa;">${escapeHtml(app.publishMethodBadge || 'Community')}</span>`
                            : ''
                        }
                        <span style="display:inline-block;margin-top:3px;font-size:10px;font-weight:600;padding:1px 7px;border-radius:999px;background:rgba(48,209,88,0.14);color:#30d158;">Offline Ready</span>
                      </div>
                    </div>
                    <div style="font-size:12.5px; color:var(--text-secondary); flex:1; line-height:1.45;">${escapeHtml(app.desc)}</div>
                    ${
                      installProgress?.appId === app.id
                        ? `<div style="font-size:11px;color:var(--accent);font-weight:600;margin-bottom:4px;">
                             ${escapeHtml(installProgress.stage)} (${installProgress.pct}%)
                             <div style="height:4px;border-radius:999px;background:var(--surface-input);margin-top:3px;overflow:hidden;">
                               <div style="height:100%;width:${installProgress.pct}%;background:var(--accent);transition:width 0.15s ease;"></div>
                             </div>
                           </div>`
                        : ''
                    }
                    <div style="display:flex; gap:6px;">
                      <button class="btn btn-secondary" data-detail="${escapeHtml(app.id)}">Details</button>
                      ${
                        inst
                          ? `${hasUpdate ? `<button class="btn btn-primary store-update" data-id="${escapeHtml(app.id)}">Update</button>` : `<button class="btn btn-primary store-open" data-id="${escapeHtml(app.id)}" style="flex:1;">Open</button>`}`
                          : `<button class="btn btn-primary store-inst" data-id="${escapeHtml(app.id)}" style="flex:1;" ${installProgress?.appId === app.id ? 'disabled' : ''}>${installProgress?.appId === app.id ? 'Installing…' : 'Install'}</button>`
                      }
                    </div>
                  </div>`;
                })
                .join('')
        }
      </div>
    `;

    body.querySelectorAll('[data-detail]').forEach((el) =>
      el.addEventListener('click', () => {
        detailAppId = el.dataset.detail;
        render();
      })
    );
    bindStoreButtons(body, catalog);
  }

  function renderDetail(body, app) {
    const inst = installedRows.get(app.id);
    const instVer = inst?.version || null;
    const hasUpdate = inst && compareVersions(app.version, instVer || '1.0.0') > 0;
    const canRollback = inst && app.previousVersion && instVer !== app.previousVersion;
    const currentUid = sysState.googleAccount?.uid || '';
    const isAuthor = app.isCustom && (!app.authorUid || !currentUid || app.authorUid === currentUid);

    body.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:14px;">
        <div><button class="btn btn-secondary" id="detail-back">← Back to Store</button></div>
        <div class="settings-group" style="margin:0;">
          <div style="display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
            <div style="width:64px; height:64px; flex-shrink:0;">${app.icon}</div>
            <div style="flex:1;">
              <h2 style="margin:0; font-size:20px;">${escapeHtml(app.name)}</h2>
              <div style="font-size:12.5px; color:var(--text-secondary);">
                ${escapeHtml(app.developer)} · ${escapeHtml(app.category)} · Catalog v${escapeHtml(app.version)}
                ${instVer ? ` · <strong>Installed v${escapeHtml(instVer)}</strong>` : ''}
                ${app.publishMethodBadge ? ` · <span>${escapeHtml(app.publishMethodBadge)}</span>` : ''}
              </div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${
                inst
                  ? `<button class="btn btn-primary store-open" data-id="${escapeHtml(app.id)}">Launch</button>
                     ${hasUpdate ? `<button class="btn btn-primary store-update" data-id="${escapeHtml(app.id)}">Update to v${escapeHtml(app.version)}</button>` : ''}
                     <button class="btn btn-secondary store-reinstall" data-id="${escapeHtml(app.id)}">Reinstall</button>
                     ${canRollback ? `<button class="btn btn-secondary store-rollback" data-id="${escapeHtml(app.id)}">Rollback to v${escapeHtml(app.previousVersion)}</button>` : ''}
                     <button class="btn btn-danger store-uninst" data-id="${escapeHtml(app.id)}">Uninstall...</button>`
                  : `<button class="btn btn-primary store-inst" data-id="${escapeHtml(app.id)}">Install App</button>`
              }
              ${
                app.isCustom
                  ? isAuthor
                    ? `<button class="btn btn-secondary" id="detail-edit-creator">Edit in Creator Hub</button>
                       <button class="btn btn-danger" id="detail-unpublish">Unpublish</button>`
                    : `<button class="btn btn-secondary" id="detail-fork-creator">Fork &amp; Customize</button>`
                  : ''
              }
            </div>
          </div>
          ${
            installProgress?.appId === app.id
              ? `<div style="margin-top:8px;font-size:11.5px;color:var(--accent);font-weight:600;">
                   ${escapeHtml(installProgress.stage)} (${installProgress.pct}%)
                   <div style="height:5px;border-radius:999px;background:var(--surface-input);margin-top:4px;overflow:hidden;">
                     <div style="height:100%;width:${installProgress.pct}%;background:var(--accent);transition:width 0.15s ease;"></div>
                   </div>
                 </div>`
              : ''
          }
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Overview &amp; Preview</div>
          <div style="font-size:13px; color:var(--text-secondary); line-height:1.55;">${escapeHtml(app.desc)}</div>
          <div style="font-size:12px; color:var(--text-muted);"><strong>What's New:</strong> ${escapeHtml(app.changelog || 'Stability improvements.')}</div>
        </div>

        <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px;">
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700; font-size:13px;">Developer Profile</div>
            <div style="font-size:12.5px;"><strong>${escapeHtml(app.authorName || app.developer)}</strong></div>
            <div style="font-size:12px; color:var(--text-secondary);">${escapeHtml(app.developerBio || 'Zenith OS developer')}</div>
          </div>
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700; font-size:13px;">Permissions &amp; Compatibility</div>
            <div style="font-size:12px; color:var(--text-secondary);"><strong>Offline Mode:</strong> ${app.customPkg?.publishMethod === 'url_wrapper' ? 'Requires Network (Remote URL Wrapper)' : 'Offline Ready (Bundled / Cached Local Package)'}</div>
            <div style="font-size:12px; color:var(--text-secondary);"><strong>Permissions:</strong> ${(app.permissions || ['None']).map(escapeHtml).join(', ')}</div>
            <div style="font-size:12px; color:var(--text-secondary);"><strong>Requires:</strong> Zenith OS ${escapeHtml(app.compatibility?.minAetherOS || '27.0')}+ (${(app.compatibility?.platforms || ['Desktop', 'Android']).join(', ')})</div>
          </div>
        </div>
      </div>
    `;

    body.querySelector('#detail-back').addEventListener('click', () => {
      detailAppId = null;
      render();
    });
    body.querySelector('#detail-edit-creator')?.addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'creatorhub', context: { packageId: app.id } });
    });
    body.querySelector('#detail-fork-creator')?.addEventListener('click', () => {
      if (app.customPkg) {
        bus.emit('app:launch', { appId: 'creatorhub', context: { forkPackage: app.customPkg } });
      }
    });
    body.querySelector('#detail-unpublish')?.addEventListener('click', async () => {
      const ok = await dialogService.confirm({
        title: `Unpublish "${app.name}"?`,
        message: 'This removes the app from the global App Store for all users.',
        confirmLabel: 'Unpublish',
        danger: true,
      });
      if (!ok) return;
      try {
        await cloudStore.unpublishPackage(app.id);
        importStatus = { ok: true, message: `Unpublished "${app.name}" from the global App Store.` };
        detailAppId = null;
        await load();
      } catch (err) {
        sysState.showToast('Unpublish Failed', err?.message || 'Could not remove app from Store.');
      }
    });
    bindStoreButtons(body, fullCatalog());
  }

  function bindStoreButtons(rootEl, catalog) {
    const setStage = (appId, stage, pct) => {
      installProgress = { appId, stage, pct };
      render();
    };

    rootEl.querySelectorAll('.store-inst').forEach((b) =>
      b.addEventListener('click', async () => {
        const appId = b.dataset.id;
        const app = catalog.find((x) => x.id === appId);
        try {
          setStage(appId, 'Preparing package manifest', 25);
          if (app?.customPkg) {
            await dbPut(STORES.CUSTOM_APPS, app.customPkg);
          }
          setStage(appId, 'Registering IndexedDB entry', 70);
          await dbPut(STORES.APPS, {
            id: appId,
            version: app?.version || '1.0.0',
            installedAt: Date.now(),
            isCustom: !!app?.isCustom,
          });
          setStage(appId, 'Complete', 100);
          sysState.pushNotification('App Store', `Installed ${app?.name || appId} v${app?.version || '1.0.0'}.`, { appId: 'appstore' });
          bus.emit('apps:installed-changed');
        } catch (err) {
          importStatus = { ok: false, message: `Install failed: ${err?.message || 'Unknown error'}` };
        } finally {
          installProgress = null;
          await load();
        }
      })
    );

    rootEl.querySelectorAll('.store-reinstall').forEach((b) =>
      b.addEventListener('click', async () => {
        const appId = b.dataset.id;
        const app = catalog.find((x) => x.id === appId);
        try {
          setStage(appId, 'Refreshing package files', 40);
          if (app?.customPkg) {
            await dbPut(STORES.CUSTOM_APPS, app.customPkg);
          }
          setStage(appId, 'Updating registry', 80);
          await dbPut(STORES.APPS, {
            id: appId,
            version: app?.version || '1.0.0',
            installedAt: Date.now(),
            isCustom: !!app?.isCustom,
          });
          sysState.pushNotification('App Store', `Reinstalled ${app?.name || appId} (saved app data preserved).`);
          bus.emit('apps:installed-changed');
        } catch (err) {
          importStatus = { ok: false, message: `Reinstall failed: ${err?.message || 'Unknown error'}` };
        } finally {
          installProgress = null;
          await load();
        }
      })
    );

    rootEl.querySelectorAll('.store-update').forEach((b) =>
      b.addEventListener('click', async () => {
        const appId = b.dataset.id;
        const app = catalog.find((x) => x.id === appId);
        try {
          setStage(appId, 'Creating pre-update restore snapshot', 25);
          try {
            await createRestorePoint({
              name: `Pre-Update: ${app?.name || appId} v${app?.version || '1.0.0'}`,
              includePrefs: false,
            });
          } catch {}
          setStage(appId, 'Writing updated package', 65);
          if (app?.customPkg) {
            await dbPut(STORES.CUSTOM_APPS, app.customPkg);
          }
          const existing = installedRows.get(appId);
          await dbPut(STORES.APPS, {
            ...(existing || {}),
            id: appId,
            prevInstalledVersion: existing?.version || null,
            version: app?.version || '1.0.0',
            updatedAt: Date.now(),
          });
          setStage(appId, 'Update complete', 100);
          sysState.pushNotification('App Store', `Updated ${app?.name} to v${app?.version} (app data preserved).`);
          bus.emit('apps:installed-changed');
        } catch (err) {
          importStatus = { ok: false, message: `Update failed: ${err?.message || 'Unknown error'}` };
        } finally {
          installProgress = null;
          await load();
        }
      })
    );

    rootEl.querySelectorAll('.store-rollback').forEach((b) =>
      b.addEventListener('click', async () => {
        const appId = b.dataset.id;
        const app = catalog.find((x) => x.id === appId);
        const existing = installedRows.get(appId);
        if (!app?.previousVersion) return;
        try {
          setStage(appId, `Rolling back to v${app.previousVersion}`, 55);
          await dbPut(STORES.APPS, {
            ...(existing || {}),
            id: appId,
            version: app.previousVersion,
            updatedAt: Date.now(),
          });
          sysState.pushNotification('App Store', `Rolled back ${app.name} to v${app.previousVersion} (app data preserved).`);
          bus.emit('apps:installed-changed');
        } catch (err) {
          importStatus = { ok: false, message: `Rollback failed: ${err?.message || 'Unknown error'}` };
        } finally {
          installProgress = null;
          await load();
        }
      })
    );

    rootEl.querySelectorAll('.store-uninst').forEach((b) =>
      b.addEventListener('click', () => {
        const id = b.dataset.id;
        window.__showAetherConfirm(
          'Uninstall Application?',
          'Choose Confirm to remove this app and clean its local app data, or cancel to keep it installed.',
          async () => {
            await dbDelete(STORES.APPS, id);
            prefsStorage.remove(`aether_app_data_${id}`);
            sysState.pushNotification('App Store', `Uninstalled ${id} and cleared local app data.`);
            bus.emit('apps:installed-changed');
            load();
          }
        );
      })
    );

    rootEl.querySelectorAll('.store-open').forEach((b) =>
      b.addEventListener('click', () => {
        bus.emit('app:launch', { appId: b.dataset.id });
      })
    );
    body.querySelector('#store-google-signin-btn')?.addEventListener('click', () => {
      sysState.switchGoogleAccount();
    });
  }

  const offStore = bus.on('store:catalog-changed', () => load());
  const offAuth = bus.on('google:auth-changed', () => load());
  appCtx?.addCleanup?.(offStore);
  appCtx?.addCleanup?.(offAuth);

  load();

  return {
    applyContext(ctx) {
      if (ctx?.appId) {
        detailAppId = ctx.appId;
        render();
      } else if (ctx?.section) {
        detailAppId = null;
        section = ctx.section;
        render();
      }
      if (ctx?.openPublisherMode) {
        openPublisher(ctx.openPublisherMode);
      }
    },
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
