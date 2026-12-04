import {
  STORES,
  BACKUP_CATEGORIES,
  exportFullBackup,
  importBackupCategories,
  validateBackupArchive,
  getStoreStats,
  getDiagnosticEvents,
  checkStorageQuota,
  dbGetAll,
  dbDelete,
  deleteAppData,
  prefsStorage,
  listRestorePoints,
  createRestorePoint,
  previewRestorePoint,
  restoreFromRestorePoint,
  deleteRestorePoint,
} from '../core/storage.js';
import { permissions } from '../core/permissions.js';
import { getAvailableApps } from './registry.js';
import { vfs } from '../core/fs.js';
import { exportUniversalPackage, validateUniversalPackage, importUniversalPackage } from '../core/universal-package.js';
import { sysState, diagLogs, redactSecrets } from '../core/state.js';
import { bus } from '../core/events.js';
import { wm } from '../wm/window-manager.js';
import { services } from '../core/services.js';
import { runtime, PLATFORM_VERSION } from '../core/runtime.js';
import { dialogService } from '../core/dialogs.js';
import {
  getAllExtensions,
  saveExtension,
  setExtensionPermission,
  removeExtension,
  validateExtensionManifest,
} from '../core/extensions.js';
import {
  getClipboardHistory,
  toggleClipboardPin,
  deleteClipboardItem,
  clearClipboardHistory,
  copyTextEverywhere,
  pasteIntoLastFocused,
} from '../core/clipboard.js';
import { getTimelineEntries, deleteTimelineEntry, clearTimeline } from '../core/timeline.js';
import { openHandoffSheet } from '../core/interconnect.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export function mountBackup(container, winObj) {
  winObj.setTitle('Recovery, Time Machine & Backup — Zenith OS');
  let stats = [];
  let quotaInfo = null;
  let status = null;
  let pendingFileData = null;
  let selectedCategories = new Set(BACKUP_CATEGORIES.map((c) => c.id));
  let restorePoints = [];
  let previewData = null;
  let installedApps = [];
  let versionedFiles = [];
  let pendingUniversal = null;
  let universalPolicy = 'rename';
  let universalStatus = null;

  async function refresh() {
    const [s, rp, apps, allNodes] = await Promise.all([
      getStoreStats(),
      listRestorePoints(),
      getAvailableApps(),
      vfs.listAll().catch(() => []),
    ]);
    stats = s;
    restorePoints = rp;
    installedApps = apps || [];
    versionedFiles = (allNodes || []).filter((n) => Array.isArray(n.versions) && n.versions.length > 0).slice(0, 12);
    if (navigator.storage?.estimate) {
      try {
        quotaInfo = await navigator.storage.estimate();
      } catch {}
    }
    render();
  }

  function render() {
    const totalRec = stats.reduce((a, b) => a + (b.count || 0), 0);
    const totalKb = Math.round(stats.reduce((a, b) => a + (b.bytes || 0), 0) / 1024);
    const quotaMb = quotaInfo?.quota ? Math.round(quotaInfo.quota / (1024 * 1024)) : null;
    const usageMb = quotaInfo?.usage ? (quotaInfo.usage / (1024 * 1024)).toFixed(2) : null;
    const pendingCheck = pendingFileData ? validateBackupArchive(pendingFileData) : null;
    const universalCheck = pendingUniversal ? validateUniversalPackage(pendingUniversal) : null;

    container.innerHTML = `
      <div class="app-scroll" style="display:flex; flex-direction:column; gap:14px;">
        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:15px;">Zenith Archive Backup & Recovery</div>
          <div style="font-size:12.5px; color:var(--text-secondary);">
            Export all IndexedDB stores (${totalRec} records, ~${totalKb} KB) and preferences as a portable JSON archive.
            ${usageMb ? `Browser storage usage: ${usageMb} MB${quotaMb ? ` / ${quotaMb} MB quota` : ''}.` : ''}
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn btn-primary" id="bk-export">Download Full Backup (.json)</button>
            <button class="btn btn-secondary" id="bk-pick">Select Backup File to Restore...</button>
            <button class="btn btn-secondary" id="bk-safe-mode">Restart in Safe Recovery Mode</button>
            <input type="file" accept=".json,application/json" id="bk-file" class="hidden" />
          </div>
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:15px;">Universal Cross-Device Transfer Package</div>
          <div style="font-size:12.5px; color:var(--text-secondary);">
            Bundle safe user files, notes, workflows, and appearance preferences into a portable <code>.zenith-pkg.json</code> archive (sensitive credentials stripped) with file conflict control.
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn btn-primary" id="uni-export-btn">Export Universal Package</button>
            <button class="btn btn-secondary" id="uni-pick-btn">Import Universal Package...</button>
            <input type="file" accept=".json,application/json" id="uni-file-in" class="hidden" />
          </div>
          ${
            pendingUniversal && universalCheck
              ? `<div style="margin-top:6px;padding:10px;border-radius:10px;border:1px solid var(--accent);background:var(--accent-soft);display:flex;flex-direction:column;gap:8px;">
                   <div style="font-size:12.5px;font-weight:700;">Package Ready (${universalCheck.stats?.fileCount || 0} files, ${universalCheck.stats?.noteCount || 0} notes, ${universalCheck.stats?.workflowCount || 0} shortcuts)</div>
                   <div class="settings-row" style="font-size:12px;">
                     <span>File name conflict policy:</span>
                     <select class="app-input" id="uni-policy-sel">
                       <option value="rename" ${universalPolicy === 'rename' ? 'selected' : ''}>Keep Both (Rename copy)</option>
                       <option value="replace" ${universalPolicy === 'replace' ? 'selected' : ''}>Replace Existing Files</option>
                       <option value="skip" ${universalPolicy === 'skip' ? 'selected' : ''}>Skip Conflicting Files</option>
                     </select>
                   </div>
                   <div style="display:flex;gap:8px;">
                     <button class="btn btn-primary" id="uni-apply-btn">Import Package</button>
                     <button class="btn btn-secondary" id="uni-cancel-btn">Cancel</button>
                   </div>
                 </div>`
              : ''
          }
          ${
            universalStatus
              ? `<div style="font-size:12px;font-weight:600;color:${universalStatus.ok ? '#30d158' : '#ff453a'};">${escapeHtml(universalStatus.msg)}</div>`
              : ''
          }
        </div>

        ${
          pendingFileData && pendingCheck
            ? `<div class="settings-group" style="margin:0; border-color:var(--accent);">
                 <div style="font-weight:700; font-size:13.5px;">Validated Archive Ready to Restore</div>
                 <div style="font-size:12px; color:var(--text-secondary);">
                   Exported: ${escapeHtml(pendingCheck.exportedAt || 'Unknown')} ·
                   ${pendingCheck.totalRecords} valid records across ${pendingCheck.storeSummary.length} stores
                   ${pendingCheck.skippedRecords ? `(${pendingCheck.skippedRecords} invalid skipped)` : ''}
                 </div>
                 ${
                   Array.isArray(pendingFileData.excludedSensitiveFields) && pendingFileData.excludedSensitiveFields.length
                     ? `<div style="font-size:11.5px; color:var(--text-secondary);">Protected fields omitted from export: ${escapeHtml(pendingFileData.excludedSensitiveFields.join(', '))}</div>`
                     : ''
                 }
                 <div style="display:flex;flex-direction:column;gap:5px;padding:6px 8px;border:1px solid var(--divider);border-radius:8px;">
                   <div style="font-size:11.5px;font-weight:700;">Select Data Categories to Restore</div>
                   ${BACKUP_CATEGORIES.map(
                     (cat) => `
                     <label style="display:flex;gap:8px;align-items:flex-start;font-size:12px;">
                       <input type="checkbox" class="bk-cat-chk" data-cat="${escapeHtml(cat.id)}" ${selectedCategories.has(cat.id) ? 'checked' : ''} style="margin-top:2px;" />
                       <span><strong>${escapeHtml(cat.label)}</strong> — <span style="color:var(--text-secondary);">${escapeHtml(cat.description)}</span></span>
                     </label>`
                   ).join('')}
                 </div>
                 <label style="display:flex; gap:8px; align-items:center; font-size:12.5px;">
                   <input type="checkbox" id="bk-inc-prefs" checked /> Include appearance & desktop preferences
                 </label>
                 <div style="display:flex; gap:8px;">
                   <button class="btn btn-primary" id="bk-restore-replace">Replace Current Workspace</button>
                   <button class="btn btn-secondary" id="bk-restore-merge">Merge Records</button>
                   <button class="btn btn-secondary" id="bk-restore-cancel">Cancel</button>
                 </div>
               </div>`
            : ''
        }

        ${
          status
            ? `<div class="settings-group" style="margin:0; border-color:${status.ok ? '#30d158' : '#ff453a'};">
                 <div style="font-weight:600; font-size:12.5px; color:${status.ok ? '#30d158' : '#ff453a'};">${escapeHtml(status.msg)}</div>
               </div>`
            : ''
        }

        <div class="settings-group" style="margin:0;">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700; font-size:15px;">Zenith Time Machine (Local Restore Points)</div>
              <div style="font-size:12px; color:var(--text-secondary);">Capture named local workspace snapshots and preview contents before rolling back (up to 8 snapshots).</div>
            </div>
            <button class="btn btn-primary" id="tm-create">+ Create Restore Point</button>
          </div>
          ${
            previewData
              ? `<div style="margin-top:8px;padding:10px;border-radius:10px;border:1px solid var(--accent);background:var(--accent-soft);display:flex;flex-direction:column;gap:6px;">
                   <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                     <strong>Preview: ${escapeHtml(previewData.name)}</strong>
                     <span style="font-size:11.5px;">${previewData.totalRecords} records · ${(previewData.approxBytes / 1024).toFixed(1)} KB</span>
                   </div>
                   ${previewData.note ? `<div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(previewData.note)}</div>` : ''}
                   <div style="display:flex;gap:6px;flex-wrap:wrap;">
                     ${previewData.stores.map((s) => `<span style="font-size:11px;padding:2px 7px;border-radius:999px;background:var(--surface-card);">${escapeHtml(s.storeName)}: ${s.count}</span>`).join('')}
                   </div>
                   <div style="display:flex;gap:6px;justify-content:flex-end;margin-top:4px;">
                     <button class="btn btn-secondary" id="tm-prev-close">Close Preview</button>
                     <button class="btn btn-primary" id="tm-prev-restore" data-id="${escapeHtml(previewData.id)}">Restore This Point…</button>
                   </div>
                 </div>`
              : ''
          }
          <div style="display:flex;flex-direction:column;gap:6px;margin-top:6px;">
            ${
              restorePoints.length === 0
                ? '<div style="font-size:12px;color:var(--text-secondary);">No restore points saved yet.</div>'
                : restorePoints
                    .map(
                      (pt) => `
                    <div class="settings-row" style="padding:8px 10px;border:1px solid var(--divider);border-radius:10px;gap:8px;flex-wrap:wrap;">
                      <div style="min-width:180px;">
                        <div style="font-weight:700;font-size:13px;">${escapeHtml(pt.name)}${String(pt.name || '').startsWith('Pre-Update:') ? '<span style="font-size:10px;padding:1px 6px;border-radius:999px;background:var(--accent-soft);color:var(--accent);font-weight:700;margin-left:6px;">Auto Snapshot</span>' : ''}</div>
                        <div style="font-size:11.5px;color:var(--text-secondary);">${new Date(pt.createdAt).toLocaleString()} · ${pt.summary?.totalRecords || 0} records</div>
                      </div>
                      <div style="display:flex;gap:6px;flex-wrap:wrap;">
                        <button class="btn btn-secondary tm-preview" data-id="${escapeHtml(pt.id)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Preview</button>
                        <button class="btn btn-primary tm-restore" data-id="${escapeHtml(pt.id)}" data-name="${escapeHtml(pt.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Restore</button>
                        <button class="btn btn-danger tm-delete" data-id="${escapeHtml(pt.id)}" data-name="${escapeHtml(pt.name)}" style="min-height:26px;padding:2px 9px;font-size:11.5px;">Delete</button>
                      </div>
                    </div>`
                    )
                    .join('')
            }
          </div>
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Document Version History (${versionedFiles.length})</div>
          <div style="font-size:12px; color:var(--text-secondary);">Files in Zenith Drive that have saved revision history ready to inspect or restore.</div>
          ${
            versionedFiles.length === 0
              ? '<div style="font-size:12px;color:var(--text-muted);">No multi-revision documents yet. Editing files in Writer, TextEdit, or Code Studio automatically saves version snapshots.</div>'
              : `<div style="display:flex;flex-direction:column;gap:6px;">${versionedFiles
                  .map(
                    (f) => `
                  <div class="settings-row" style="font-size:12px;border-bottom:1px solid var(--divider);padding-bottom:6px;">
                    <div><strong>${escapeHtml(f.name)}</strong> <span style="color:var(--text-secondary);">· ${f.versions.length} revision(s)</span></div>
                    <button class="btn btn-secondary bk-open-ver" data-nid="${escapeHtml(f.id)}" style="min-height:24px;padding:2px 8px;font-size:11px;">Open in Preview</button>
                  </div>`
                  )
                  .join('')}</div>`
          }
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Per-App State & Permission Reset (${installedApps.length})</div>
          <div style="font-size:12px; color:var(--text-secondary);">Reset an individual app’s saved KV state and capability permissions without touching Drive files or other apps.</div>
          <div style="max-height:190px;overflow-y:auto;display:flex;flex-direction:column;gap:5px;">
            ${installedApps
              .map(
                (a) => `
              <div class="settings-row" style="font-size:12px;border-bottom:1px solid var(--divider);padding-bottom:5px;">
                <span><strong>${escapeHtml(a.name)}</strong> <span style="color:var(--text-muted);">(${escapeHtml(a.id)})</span></span>
                <button class="btn btn-secondary bk-reset-app" data-aid="${escapeHtml(a.id)}" data-aname="${escapeHtml(a.name)}" style="min-height:24px;padding:2px 9px;font-size:11px;">Reset App</button>
              </div>`
              )
              .join('')}
          </div>
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Database Store Breakdown</div>
          <div style="display:grid;grid-template-columns:repeat(auto-fill, minmax(175px, 1fr)); gap:8px;">
            ${stats
              .map(
                (s) => `
              <div style="padding:8px 10px; border:1px solid var(--divider); border-radius:8px; font-size:12px;">
                <div style="font-weight:700;">${escapeHtml(s.storeName)}</div>
                <div style="color:var(--text-secondary);">${s.count} item(s) · ${((s.bytes || 0) / 1024).toFixed(1)} KB</div>
              </div>`
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    container.querySelector('#bk-export').addEventListener('click', async () => {
      const payload = await exportFullBackup();
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zenith-os-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status = { ok: true, msg: 'Full workspace backup downloaded.' };
      render();
    });

    const fIn = container.querySelector('#bk-file');
    container.querySelector('#bk-pick').addEventListener('click', () => fIn.click());
    fIn.addEventListener('change', async () => {
      const file = fIn.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const check = validateBackupArchive(parsed);
        if (!check.valid) throw new Error(check.errors.join(' '));
        pendingFileData = parsed;
        selectedCategories = new Set(BACKUP_CATEGORIES.map((c) => c.id));
        status = null;
      } catch (err) {
        pendingFileData = null;
        status = { ok: false, msg: `Invalid backup file: ${err.message}` };
      }
      fIn.value = '';
      render();
    });

    container.querySelectorAll('.bk-cat-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        if (chk.checked) selectedCategories.add(chk.dataset.cat);
        else selectedCategories.delete(chk.dataset.cat);
      });
    });

    const runRestore = async (mergeMode) => {
      try {
        const inc = container.querySelector('#bk-inc-prefs')?.checked ?? true;
        const cats = Array.from(selectedCategories);
        if (cats.length === 0 && !inc) {
          status = { ok: false, msg: 'Select at least one category or preferences to restore.' };
          render();
          return;
        }
        if (mergeMode === 'replace') {
          const ok = await dialogService.confirm({
            title: 'Replace Selected Workspace Data?',
            message: 'Replacing overwrites the selected IndexedDB categories with records from this JSON backup.',
            confirmLabel: 'Replace Selected',
            danger: true,
          });
          if (!ok) return;
        }
        const res = await importBackupCategories(pendingFileData, {
          categories: cats,
          includePrefs: inc,
          mergeMode,
        });
        pendingFileData = null;
        status = { ok: true, msg: `Restored ${res.restoredRecords} records across ${res.restoredStores} stores. Reloading Zenith OS...` };
        render();
        setTimeout(() => location.reload(), 900);
      } catch (err) {
        status = { ok: false, msg: `Restore failed: ${err.message}` };
        render();
      }
    };

    container.querySelector('#bk-restore-replace')?.addEventListener('click', () => runRestore('replace'));
    container.querySelector('#bk-restore-merge')?.addEventListener('click', () => runRestore('merge'));
    container.querySelector('#bk-restore-cancel')?.addEventListener('click', () => {
      pendingFileData = null;
      render();
    });

    container.querySelector('#tm-create')?.addEventListener('click', async () => {
      const name = await dialogService.prompt({
        title: 'Create Time Machine Restore Point',
        message: 'Label this local workspace snapshot:',
        defaultValue: `Checkpoint ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
        placeholder: 'Snapshot name',
      });
      if (!name || !name.trim()) return;
      const pt = await createRestorePoint({ name: name.trim(), includePrefs: true });
      status = { ok: true, msg: `Saved Time Machine restore point "${pt.name}".` };
      await refresh();
    });

    const doRestorePoint = async (id, label) => {
      const ok = await dialogService.confirm({
        title: `Restore "${label}"?`,
        message: 'Replaces current files, notes, and workspace data with this Time Machine snapshot. Existing Time Machine snapshots stay preserved.',
        confirmLabel: 'Restore Snapshot',
        danger: true,
      });
      if (!ok) return;
      try {
        const res = await restoreFromRestorePoint(id, { includePrefs: true });
        status = { ok: true, msg: `Restored "${res.name}" (${res.restoredRecords} records). Reloading Zenith OS...` };
        render();
        setTimeout(() => location.reload(), 900);
      } catch (err) {
        status = { ok: false, msg: `Restore failed: ${err.message}` };
        render();
      }
    };

    container.querySelector('#tm-prev-close')?.addEventListener('click', () => {
      previewData = null;
      render();
    });
    container.querySelector('#tm-prev-restore')?.addEventListener('click', (e) => {
      doRestorePoint(e.target.dataset.id, previewData?.name || 'Restore Point');
    });
    container.querySelectorAll('.tm-preview').forEach((b) =>
      b.addEventListener('click', async () => {
        previewData = await previewRestorePoint(b.dataset.id);
        render();
      })
    );
    container.querySelectorAll('.tm-restore').forEach((b) =>
      b.addEventListener('click', () => doRestorePoint(b.dataset.id, b.dataset.name))
    );
    container.querySelectorAll('.tm-delete').forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await dialogService.confirm({
          title: `Delete Snapshot "${b.dataset.name}"?`,
          message: 'Removes this restore point from Time Machine history.',
          confirmLabel: 'Delete Snapshot',
          danger: true,
        });
        if (!ok) return;
        await deleteRestorePoint(b.dataset.id);
        if (previewData?.id === b.dataset.id) previewData = null;
        status = { ok: true, msg: `Deleted snapshot "${b.dataset.name}".` };
        await refresh();
      })
    );

    container.querySelector('#bk-safe-mode')?.addEventListener('click', () => {
      const u = new URL(location.href);
      u.searchParams.set('safemode', '1');
      location.href = u.toString();
    });

    container.querySelector('#uni-export-btn')?.addEventListener('click', async () => {
      const pkg = await exportUniversalPackage();
      const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zenith-workspace-${new Date().toISOString().slice(0, 10)}.zenith-pkg.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      universalStatus = {
        ok: true,
        msg: `Exported Universal Package (${pkg.stats?.fileCount || 0} files, ${pkg.stats?.noteCount || 0} notes). Sensitive keys excluded.`,
      };
      render();
    });

    const uniIn = container.querySelector('#uni-file-in');
    container.querySelector('#uni-pick-btn')?.addEventListener('click', () => uniIn?.click());
    uniIn?.addEventListener('change', async () => {
      const file = uniIn.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const check = validateUniversalPackage(parsed);
        if (!check.valid) throw new Error(check.errors.join(' '));
        pendingUniversal = parsed;
        universalStatus = null;
      } catch (err) {
        pendingUniversal = null;
        universalStatus = { ok: false, msg: `Invalid Universal Package: ${err.message}` };
      }
      uniIn.value = '';
      render();
    });

    container.querySelector('#uni-policy-sel')?.addEventListener('change', (e) => {
      universalPolicy = e.target.value || 'rename';
    });
    container.querySelector('#uni-cancel-btn')?.addEventListener('click', () => {
      pendingUniversal = null;
      render();
    });
    container.querySelector('#uni-apply-btn')?.addEventListener('click', async () => {
      try {
        const res = await importUniversalPackage(pendingUniversal, { conflictPolicy: universalPolicy });
        pendingUniversal = null;
        universalStatus = {
          ok: true,
          msg: `Imported ${res.importedFiles} file(s), ${res.importedNotes} note(s), ${res.importedWorkflows} workflow(s)${res.skippedFiles ? ` (${res.skippedFiles} skipped)` : ''}.`,
        };
        await refresh();
      } catch (err) {
        universalStatus = { ok: false, msg: `Package import failed: ${err.message}` };
        render();
      }
    });

    container.querySelectorAll('.bk-open-ver').forEach((b) =>
      b.addEventListener('click', () => bus.emit('app:launch', { appId: 'preview', context: { nodeId: b.dataset.nid } }))
    );

    container.querySelectorAll('.bk-reset-app').forEach((b) =>
      b.addEventListener('click', async () => {
        const aid = b.dataset.aid;
        const aname = b.dataset.aname || aid;
        const ok = await dialogService.confirm({
          title: `Reset ${aname}?`,
          message: 'Clears this app’s saved KV state and resets its custom capability permissions. Your Drive files stay intact.',
          confirmLabel: 'Reset App',
          danger: true,
        });
        if (!ok) return;
        await deleteAppData(aid);
        await deleteAppData(`zenith_${aid}_v1`);
        prefsStorage.remove(`aether_app_data_${aid}`);
        await permissions.reset(aid);
        sysState.showToast('App Reset', `Reset saved state & permissions for ${aname}.`);
        await refresh();
      })
    );
  }

  refresh();
}

export function mountDevTools(container, winObj, launchContext) {
  winObj.setTitle('Developer Mode & Diagnostics — Zenith OS');
  let activeTab = launchContext?.tab || 'logs'; // logs | health | storage | capabilities | json
  let selectedStore = STORES.NODES || STORES.FS;
  let storePreview = [];
  let jsonOut = '';
  let healthReport = null;
  let recentDiagEvents = [];

  async function runHealthChecks() {
    let idbOk = false;
    try {
      await getStoreStats();
      idbOk = true;
    } catch {}
    let lsOk = false;
    try {
      localStorage.setItem('__zenith_diag_probe__', '1');
      localStorage.removeItem('__zenith_diag_probe__');
      lsOk = true;
    } catch {}
    let swStatus = 'Not Supported';
    if ('serviceWorker' in navigator) {
      if (location.hostname === 'appassets.androidplatform.net') {
        swStatus = 'Bypassed (Bundled Android Asset Origin)';
      } else {
        try {
          const reg = await navigator.serviceWorker.getRegistration();
          swStatus = reg?.active ? `Active (${reg.active.state})` : 'Unregistered';
        } catch {
          swStatus = 'Error querying registration';
        }
      }
    }
    let cacheKeys = [];
    try {
      if ('caches' in window) cacheKeys = await caches.keys();
    } catch {}
    const { CORE_APPS, OPTIONAL_APPS } = await import('./registry.js');
    const allRegistered = [...CORE_APPS, ...OPTIONAL_APPS];
    const brokenApps = allRegistered.filter((a) => !a.id || typeof a.mount !== 'function');
    const quota = await checkStorageQuota();
    recentDiagEvents = await getDiagnosticEvents();
    const svcList = services.list();
    const runtimeFailures = runtime.getRecentFailures();

    healthReport = {
      generatedAt: new Date().toISOString(),
      osVersion: sysState.prefs.installedUpdateVersion || PLATFORM_VERSION,
      safeMode: services.safeMode,
      online: sysState.isOnline,
      indexedDbOk: idbOk,
      localStorageOk: lsOk,
      storageQuota: quota,
      serviceWorker: swStatus,
      cacheNames: cacheKeys,
      registeredAppsCount: allRegistered.length,
      brokenAppsCount: brokenApps.length,
      openWindowsCount: wm.getAllWindows().length,
      runningInstancesCount: runtime.getRunningInstances().length,
      services: svcList,
      runtimeFailures: runtimeFailures.map((f) => ({ ...f, message: redactSecrets(f.message), stack: redactSecrets(f.stack) })),
      diagnosticEvents: recentDiagEvents.slice(0, 25).map((ev) => ({
        ...ev,
        detail: JSON.parse(redactSecrets(JSON.stringify(ev.detail || {}))),
      })),
      diagnosticsErrors: diagLogs.filter((l) => l.level === 'error').length,
      logs: diagLogs.slice(0, 40).map((l) => ({ ...l, message: redactSecrets(l.message) })),
    };
    render();
  }

  async function loadStorePreview() {
    storePreview = await dbGetAll(selectedStore);
    render();
  }

  function render() {
    const svcList = services.list();
    const runningInstances = runtime.getRunningInstances();
    const runtimeFailures = runtime.getRecentFailures();

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            ${[
              ['logs', `Console (${diagLogs.length})`],
              ['events', `OS Event Bus (${bus.getEventHistory().length})`],
              ['services', `Services (${svcList.filter((s) => s.status === 'running').length}/${svcList.length})`],
              ['runtime', `Runtime (${runningInstances.length})`],
              ['health', 'System Health'],
              ['storage', 'IndexedDB Inspector'],
              ['capabilities', 'API Support'],
              ['json', 'JSON Formatter'],
            ]
              .map(([id, lbl]) => `<button class="btn ${activeTab === id ? 'btn-primary' : 'btn-secondary'} dt-tab" data-tab="${id}">${lbl}</button>`)
              .join('')}
          </div>
          <div style="display:flex; gap:6px;">
            ${activeTab === 'health' ? `<button class="btn btn-primary" id="dt-export-diag">Export Sanitized Report</button>` : ''}
            ${activeTab === 'logs' ? `<button class="btn btn-secondary" id="dt-clear-logs">Clear</button>` : ''}
          </div>
        </div>
        <div class="app-scroll" id="dt-body"></div>
      </div>
    `;

    container.querySelectorAll('.dt-tab').forEach((b) =>
      b.addEventListener('click', () => {
        activeTab = b.dataset.tab;
        if (activeTab === 'storage') loadStorePreview();
        else if (activeTab === 'health') runHealthChecks();
        else render();
      })
    );
    container.querySelector('#dt-clear-logs')?.addEventListener('click', () => {
      diagLogs.length = 0;
      render();
    });
    container.querySelector('#dt-export-diag')?.addEventListener('click', async () => {
      if (!healthReport) await runHealthChecks();
      const sanitized = JSON.stringify(healthReport, null, 2);
      const blob = new Blob([redactSecrets(sanitized)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `zenith-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      sysState.showToast('Diagnostics Exported', 'Sanitized diagnostic report saved (passcodes/emails/tokens redacted).');
    });

    const body = container.querySelector('#dt-body');
    if (activeTab === 'services') {
      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div class="settings-group" style="margin:0; display:flex; flex-direction:row; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <strong>Boot Mode:</strong> ${services.safeMode ? '<span style="color:#ffd60a;">Safe Recovery Mode</span>' : '<span style="color:#30d158;">Normal Boot</span>'}
              <div style="font-size:11.5px; color:var(--text-secondary);">Essential services start in dependency order before desktop shell mount.</div>
            </div>
            <button class="btn btn-secondary" id="dt-toggle-safemode">${services.safeMode ? 'Exit Safe Mode' : 'Restart in Safe Recovery Mode'}</button>
          </div>
          ${svcList
            .map((s) => {
              const col = s.status === 'running' ? '#30d158' : s.status === 'degraded' ? '#ffd60a' : s.status === 'failed' ? '#ff453a' : 'var(--text-secondary)';
              return `
              <div class="settings-row" style="padding:8px 10px; border:1px solid var(--divider); border-radius:10px; gap:10px;">
                <div style="flex:1;">
                  <div style="font-weight:700; font-size:13px;">${escapeHtml(s.name)} <span style="font-size:11px; opacity:.7;">(${escapeHtml(s.id)} v${escapeHtml(s.version)})</span></div>
                  <div style="font-size:11.5px; color:var(--text-secondary);">
                    ${s.essential ? 'Essential' : 'Optional'} · Deps: ${s.dependencies.length ? escapeHtml(s.dependencies.join(', ')) : 'None'}
                    ${s.lastError ? ` · <span style="color:#ff453a;">${escapeHtml(s.lastError)}</span>` : ''}
                  </div>
                </div>
                <span style="font-size:11.5px; font-weight:700; color:${col}; text-transform:capitalize;">${escapeHtml(s.status)}</span>
                <button class="btn btn-secondary dt-svc-restart" data-svc="${escapeHtml(s.id)}">Restart</button>
              </div>`;
            })
            .join('')}
        </div>
      `;
      body.querySelector('#dt-toggle-safemode')?.addEventListener('click', () => {
        const u = new URL(location.href);
        if (services.safeMode) u.searchParams.delete('safemode');
        else u.searchParams.set('safemode', '1');
        location.href = u.toString();
      });
      body.querySelectorAll('.dt-svc-restart').forEach((btn) =>
        btn.addEventListener('click', async () => {
          try {
            await services.restart(btn.dataset.svc);
          } catch (err) {
            await dialogService.error({ title: 'Service Restart Error', message: err?.message || String(err) });
          }
          render();
        })
      );
      return;
    }

    if (activeTab === 'runtime') {
      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:13.5px;">Active Application Instances (${runningInstances.length})</div>
            ${
              runningInstances.length === 0
                ? '<div style="font-size:12px;color:var(--text-secondary);">No running instances recorded.</div>'
                : runningInstances
                    .map((inst) => {
                      const stats = inst.ctx?.getResourceStats?.() || {};
                      return `
                    <div class="settings-row" style="font-size:12px; padding:6px 0; border-bottom:1px solid var(--divider);">
                      <div>
                        <strong>${escapeHtml(inst.manifest?.name || inst.appId)}</strong>
                        <span style="opacity:.7;">(${escapeHtml(inst.state)} · ${stats.timers || 0}t/${stats.intervals || 0}i${stats.dirty ? ' · dirty' : ''})</span>
                      </div>
                      <div style="display:flex;gap:5px;">
                        <button class="btn btn-secondary dt-inst-restart" data-win="${escapeHtml(inst.windowId || '')}" style="padding:2px 8px;min-height:22px;">Restart</button>
                        <button class="btn btn-danger dt-inst-close" data-win="${escapeHtml(inst.windowId || '')}" style="padding:2px 8px;min-height:22px;">Force Close</button>
                      </div>
                    </div>`;
                    })
                    .join('')
            }
          </div>
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:13.5px;">Isolated Crash Recovery Log (${runtimeFailures.length})</div>
            ${
              runtimeFailures.length === 0
                ? '<div style="font-size:12px;color:var(--text-secondary);">Zero isolated app crashes in this session.</div>'
                : runtimeFailures
                    .map(
                      (f) => `
                  <div style="padding:6px 0;border-bottom:1px solid var(--divider);font-size:12px;">
                    <strong style="color:#ff453a;">${escapeHtml(f.appName)} (${escapeHtml(f.appId)})</strong>
                    <span style="color:var(--text-muted);">${new Date(f.at).toLocaleTimeString()}</span>
                    <div style="font-family:var(--font-mono);font-size:11px;">${escapeHtml(redactSecrets(f.message))}</div>
                  </div>`
                    )
                    .join('')
            }
          </div>
        </div>
      `;
      body.querySelectorAll('.dt-inst-restart').forEach((b) =>
        b.addEventListener('click', () => {
          if (b.dataset.win) runtime.restartWindow(b.dataset.win);
          setTimeout(render, 60);
        })
      );
      body.querySelectorAll('.dt-inst-close').forEach((b) =>
        b.addEventListener('click', () => {
          if (b.dataset.win) wm.close(b.dataset.win, { force: true });
          render();
        })
      );
      return;
    }

    if (activeTab === 'health') {
      if (!healthReport) {
        runHealthChecks();
        return;
      }
      body.innerHTML = `
        <div style="display:flex;flex-direction:column;gap:12px;">
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:14px;">System Integrity & Health Overview</div>
            <div class="settings-row"><span>Platform Engine Version</span><strong>v${escapeHtml(PLATFORM_VERSION)}${services.safeMode ? ' (Safe Mode)' : ''}</strong></div>
            <div class="settings-row"><span>IndexedDB Read/Write</span><strong style="color:${healthReport.indexedDbOk ? '#30d158' : '#ff453a'};">${healthReport.indexedDbOk ? 'Healthy' : 'Error'}</strong></div>
            <div class="settings-row"><span>localStorage Preferences</span><strong style="color:${healthReport.localStorageOk ? '#30d158' : '#ff453a'};">${healthReport.localStorageOk ? 'Healthy' : 'Error'}</strong></div>
            <div class="settings-row"><span>App Registry Modules (${healthReport.registeredAppsCount} apps)</span><strong style="color:${healthReport.brokenAppsCount === 0 ? '#30d158' : '#ff453a'};">${healthReport.brokenAppsCount === 0 ? 'All Valid' : `${healthReport.brokenAppsCount} Broken`}</strong></div>
            <div class="settings-row"><span>Storage Quota Usage</span><span>${healthReport.storageQuota?.supported ? `${(healthReport.storageQuota.usage / (1024 * 1024)).toFixed(2)} MB (${healthReport.storageQuota.percentUsed ?? 0}%)` : 'Unavailable'}</span></div>
            <div class="settings-row"><span>Network Connectivity</span><strong>${healthReport.online ? 'Online' : 'Offline Mode'}</strong></div>
            <div class="settings-row"><span>Service Worker</span><span>${escapeHtml(healthReport.serviceWorker)}</span></div>
            <div class="settings-row"><span>Offline Cache Buckets</span><span>${healthReport.cacheNames.length ? escapeHtml(healthReport.cacheNames.join(', ')) : 'None'}</span></div>
            <div class="settings-row"><span>Open Windows / Session Errors</span><span>${healthReport.openWindowsCount} open · ${healthReport.diagnosticsErrors} error(s)</span></div>
          </div>
          <div class="settings-group" style="margin:0;">
            <div style="font-weight:700;font-size:13.5px;">Persisted Diagnostic Events (${recentDiagEvents.length})</div>
            ${
              recentDiagEvents.length === 0
                ? '<div style="font-size:12px;color:var(--text-secondary);">No diagnostic events logged.</div>'
                : recentDiagEvents
                    .slice(0, 15)
                    .map(
                      (ev) => `
                  <div style="padding:6px 0;border-bottom:1px solid var(--divider);font-size:11.5px;font-family:var(--font-mono);">
                    <strong>${escapeHtml(ev.kind)}</strong> · <span style="color:var(--text-muted);">${new Date(ev.createdAt).toLocaleString()}</span>
                    <div style="color:var(--text-secondary);word-break:break-word;">${escapeHtml(redactSecrets(JSON.stringify(ev.detail || {}))).slice(0, 260)}</div>
                  </div>`
                    )
                    .join('')
            }
          </div>
        </div>
      `;
      return;
    }
    if (activeTab === 'logs') {
      body.innerHTML =
        diagLogs.length === 0
          ? '<div style="color:var(--text-secondary);">No console warnings or uncaught errors recorded in this session (secret patterns are automatically redacted).</div>'
          : diagLogs
              .map(
                (l) => `
              <div style="padding:8px 10px; border-bottom:1px solid var(--divider); font-family:var(--font-mono); font-size:12px;">
                <span style="color:${l.level === 'error' ? '#ff453a' : '#ffd60a'}; font-weight:700;">[${l.level.toUpperCase()}]</span>
                <span style="color:var(--text-muted);">${escapeHtml(l.time)}</span>
                <div style="margin-top:2px; word-break:break-word;">${escapeHtml(l.message)}</div>
              </div>`
              )
              .join('');
    } else if (activeTab === 'events') {
      const evs = bus.getEventHistory(80);
      body.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
          <span style="font-size:12px;color:var(--text-secondary);">Recent OS Event Bus ring buffer (${evs.length} event(s))</span>
          <button class="btn btn-sm btn-secondary" id="dt-ev-refresh">Refresh</button>
        </div>
        ${
          evs.length === 0
            ? '<div style="padding:20px;text-align:center;color:var(--text-secondary);font-size:12px;">No OS events recorded yet.</div>'
            : evs
                .map(
                  (ev) => `
                <div style="padding:7px 10px;border-bottom:1px solid var(--divider);font-family:var(--font-mono);font-size:11.5px;">
                  <div style="display:flex;justify-content:space-between;gap:8px;">
                    <strong style="color:var(--accent);">${escapeHtml(ev.event)}</strong>
                    <span style="color:var(--text-muted);">${escapeHtml(ev.source || 'os')} · ${new Date(ev.at).toLocaleTimeString()}</span>
                  </div>
                  ${ev.payload !== undefined ? `<div style="margin-top:2px;color:var(--text-secondary);word-break:break-word;">${escapeHtml(redactSecrets(JSON.stringify(ev.payload)).slice(0, 260))}</div>` : ''}
                </div>`
                )
                .join('')
        }`;
      body.querySelector('#dt-ev-refresh')?.addEventListener('click', () => render());
    } else if (activeTab === 'storage') {
      body.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; gap:8px; align-items:center;">
            <label style="font-size:12.5px; font-weight:600;">Store:</label>
            <select class="app-input" id="dt-store-sel">
              ${Object.values(STORES).map((s) => `<option value="${s}" ${s === selectedStore ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
            <span style="font-size:12px; color:var(--text-secondary);">${storePreview.length} record(s)</span>
          </div>
          <pre style="margin:0; padding:12px; border-radius:10px; background:var(--surface-input); font-size:11.5px; font-family:var(--font-mono); overflow:auto; max-height:360px;">${escapeHtml(
            JSON.stringify(
              storePreview.slice(0, 25).map((r) => {
                const clone = { ...r };
                if (typeof clone.content === 'string' && clone.content.length > 180) clone.content = `${clone.content.slice(0, 180)}... (${clone.content.length} chars)`;
                if (typeof clone.dataUrl === 'string' && clone.dataUrl.length > 120) clone.dataUrl = `[dataUrl ${clone.dataUrl.length} chars]`;
                return clone;
              }),
              null,
              2
            )
          )}</pre>
        </div>
      `;
      body.querySelector('#dt-store-sel').addEventListener('change', (e) => {
        selectedStore = e.target.value;
        loadStorePreview();
      });
    } else if (activeTab === 'capabilities') {
      const checks = [
        ['IndexedDB', typeof indexedDB !== 'undefined'],
        ['Web Crypto API', !!window.crypto?.subtle],
        ['Web Audio API', !!(window.AudioContext || window.webkitAudioContext)],
        ['MediaDevices (Camera/Mic)', !!navigator.mediaDevices?.getUserMedia],
        ['Display Capture (getDisplayMedia)', !!navigator.mediaDevices?.getDisplayMedia],
        ['Clipboard API', !!navigator.clipboard?.writeText],
        ['File System Access Picker', typeof window.showOpenFilePicker === 'function'],
        ['Fullscreen API', !!document.documentElement.requestFullscreen],
        ['Service Worker', 'serviceWorker' in navigator],
        ['Online Status', navigator.onLine],
      ];
      body.innerHTML = `
        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Live Runtime & API Support</div>
          ${checks
            .map(
              ([lbl, ok]) => `
            <div class="settings-row" style="font-size:12.5px;">
              <span>${lbl}</span>
              <strong style="color:${ok ? '#30d158' : '#ffd60a'};">${ok ? 'Supported' : 'Unavailable / Restricted'}</strong>
            </div>`
            )
            .join('')}
        </div>`;
    } else {
      body.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:10px;">
          <textarea id="dt-json-in" class="app-input mono" rows="7" placeholder='Paste JSON payload to validate & pretty-print...'></textarea>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary" id="dt-json-fmt">Format & Validate JSON</button>
            <button class="btn btn-secondary" id="dt-json-min">Minify</button>
          </div>
          <pre id="dt-json-out" style="margin:0; padding:10px; border-radius:10px; background:var(--surface-input); font-size:12px; font-family:var(--font-mono); white-space:pre-wrap;">${escapeHtml(jsonOut)}</pre>
        </div>`;
      body.querySelector('#dt-json-fmt').addEventListener('click', () => {
        try {
          jsonOut = JSON.stringify(JSON.parse(body.querySelector('#dt-json-in').value), null, 2);
        } catch (err) {
          jsonOut = `Syntax Error: ${err.message}`;
        }
        body.querySelector('#dt-json-out').textContent = jsonOut;
      });
      body.querySelector('#dt-json-min').addEventListener('click', () => {
        try {
          jsonOut = JSON.stringify(JSON.parse(body.querySelector('#dt-json-in').value));
        } catch (err) {
          jsonOut = `Syntax Error: ${err.message}`;
        }
        body.querySelector('#dt-json-out').textContent = jsonOut;
      });
    }
  }

  const offLog = bus.on('devtools:log', () => {
    if (activeTab === 'logs') render();
  });
  render();
  return () => offLog();
}

export function mountSysInfo(container, winObj) {
  winObj.setTitle('About Zenith OS');
  const cores = navigator.hardwareConcurrency || 'Unknown';
  const mem = navigator.deviceMemory ? `${navigator.deviceMemory} GB (Browser-reported)` : 'Browser-masked';
  const openWins = wm.getAllWindows().length;
  const svcList = services.list();
  const runningServices = svcList.filter((s) => s.status === 'running').length;

  container.innerHTML = `
    <div class="app-scroll" style="display:flex; flex-direction:column; gap:14px; align-items:center; text-align:center; padding-top:20px;">
      <div style="width:74px; height:74px; border-radius:20px; background:linear-gradient(135deg,#0ea5e9,#6366f1); display:flex; align-items:center; justify-content:center; color:#fff; font-size:34px; font-weight:800;">Z</div>
      <div>
        <h2 style="margin:0;">Zenith OS</h2>
        <div style="font-size:13px; color:var(--text-secondary);">Platform Engine v${escapeHtml(PLATFORM_VERSION)} (${escapeHtml(sysState.prefs.installedUpdateVersion || '27.5.0')}) · Browser Desktop${services.safeMode ? ' · Safe Mode' : ''}</div>
      </div>
      <div class="settings-group" style="width:100%; max-width:440px; text-align:left;">
        <div class="settings-row"><span>Active Profile</span><strong>${escapeHtml(sysState.prefs.userName)}</strong></div>
        <div class="settings-row"><span>Platform</span><span>${escapeHtml(navigator.platform || 'Web')}</span></div>
        <div class="settings-row"><span>CPU Threads (Reported)</span><span>${escapeHtml(String(cores))}</span></div>
        <div class="settings-row"><span>Device Memory</span><span>${escapeHtml(mem)}</span></div>
        <div class="settings-row"><span>Core Services</span><span>${runningServices} / ${svcList.length} running</span></div>
        <div class="settings-row"><span>Active Windows / Workspaces</span><span>${openWins} open · ${sysState.prefs.spaces.length} spaces</span></div>
        <div class="settings-row"><span>Storage Quota Estimate</span><span id="si-quota">Checking...</span></div>
      </div>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button class="btn btn-secondary" id="si-settings">System Settings</button>
        <button class="btn btn-secondary" id="si-devtools">Developer Mode</button>
        <button class="btn btn-secondary" id="si-backup">Recovery & Backup</button>
        <button class="btn btn-secondary" id="si-monitor">Activity Monitor</button>
      </div>
    </div>
  `;
  checkStorageQuota().then((q) => {
    const qEl = container.querySelector('#si-quota');
    if (qEl) {
      qEl.textContent = q.supported
        ? `${(q.usage / (1024 * 1024)).toFixed(2)} MB / ${(q.quota / (1024 * 1024)).toFixed(0)} MB (${q.percentUsed ?? 0}%)`
        : 'Unavailable';
    }
  });
  container.querySelector('#si-settings').addEventListener('click', () => bus.emit('app:launch', { appId: 'settings' }));
  container.querySelector('#si-devtools').addEventListener('click', () => bus.emit('app:launch', { appId: 'devtools', context: { tab: 'services' } }));
  container.querySelector('#si-backup').addEventListener('click', () => bus.emit('app:launch', { appId: 'backup' }));
  container.querySelector('#si-monitor').addEventListener('click', () => bus.emit('app:launch', { appId: 'monitor' }));
}

export function mountExtensionsApp(container, winObj) {
  winObj.setTitle('Extensions & Plugins — Zenith OS');
  let exts = [];
  let msg = null;

  async function load() {
    exts = await getAllExtensions();
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <strong style="font-size:13.5px;">Safe Declarative JSON Extensions</strong>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-secondary" id="ext-import-btn">Import .json</button>
            <button class="btn btn-primary" id="ext-sample-btn">+ Create Custom Theme/Widget</button>
            <input type="file" accept=".json,application/json" id="ext-file" class="hidden" />
          </div>
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:10px;">
          <div style="font-size:12px; color:var(--text-secondary);">
            Zenith extensions use sandboxed JSON manifests (allowed scopes: <code>widgets</code>, <code>themes</code>, <code>viewers</code>, <code>commands</code>). Arbitrary script execution is blocked.
          </div>
          ${msg ? `<div class="settings-group" style="margin:0; border-color:${msg.ok ? '#30d158' : '#ff453a'}; font-size:12.5px;">${escapeHtml(msg.text)}</div>` : ''}
          ${exts
            .map((ext) => {
              const declared = ext.declaredPermissions?.length ? ext.declaredPermissions : ext.permissions || [];
              const granted = new Set(ext.permissions || []);
              return `
            <div class="settings-group" style="margin:0;">
              <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; flex-wrap:wrap;">
                <div style="flex:1; min-width:200px;">
                  <strong>${escapeHtml(ext.name)}</strong>
                  <span style="font-size:11px; color:var(--text-secondary);">v${escapeHtml(ext.version)} by ${escapeHtml(ext.author || 'User')}</span>
                  <div style="font-size:12px; color:var(--text-secondary); margin-top:2px;">${escapeHtml(ext.description || '')}</div>
                  ${ext.lastError ? `<div style="font-size:11px; color:#ff453a; margin-top:3px;">Error: ${escapeHtml(ext.lastError)}</div>` : ''}
                  <div style="display:flex; gap:5px; flex-wrap:wrap; margin-top:6px;">
                    ${declared
                      .map(
                        (perm) => `
                      <button class="btn ${granted.has(perm) ? 'btn-primary' : 'btn-secondary'} ext-perm-btn"
                              data-id="${escapeHtml(ext.id)}" data-perm="${escapeHtml(perm)}"
                              style="min-height:22px; padding:2px 8px; font-size:11px;">
                        ${granted.has(perm) ? '✓' : '✕'} ${escapeHtml(perm)}
                      </button>`
                      )
                      .join('')}
                  </div>
                </div>
                <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
                  <button class="btn btn-secondary ext-cfg" data-id="${escapeHtml(ext.id)}">Settings</button>
                  <button class="btn ${ext.enabled ? 'btn-primary' : 'btn-secondary'} ext-toggle" data-id="${escapeHtml(ext.id)}">${ext.enabled ? 'Enabled' : 'Disabled'}</button>
                  <button class="btn btn-danger ext-del" data-id="${escapeHtml(ext.id)}">Remove</button>
                </div>
              </div>
            </div>`;
            })
            .join('')}
        </div>
      </div>
    `;

    container.querySelectorAll('.ext-perm-btn').forEach((b) =>
      b.addEventListener('click', async () => {
        const ext = exts.find((e) => e.id === b.dataset.id);
        if (!ext) return;
        const allowed = !(ext.permissions || []).includes(b.dataset.perm);
        await setExtensionPermission(ext.id, b.dataset.perm, allowed);
        msg = { ok: true, text: `${allowed ? 'Granted' : 'Revoked'} "${b.dataset.perm}" for ${ext.name}.` };
        load();
      })
    );
    container.querySelectorAll('.ext-cfg').forEach((b) =>
      b.addEventListener('click', async () => {
        const ext = exts.find((e) => e.id === b.dataset.id);
        if (!ext) return;
        const raw = await dialogService.prompt({
          title: `Extension Settings — ${ext.name}`,
          message: 'Edit declarative JSON settings object:',
          defaultValue: JSON.stringify(ext.settings || {}),
        });
        if (raw === null) return;
        try {
          ext.settings = JSON.parse(raw);
          await saveExtension(ext);
          msg = { ok: true, text: `Updated settings for ${ext.name}.` };
          load();
        } catch (err) {
          msg = { ok: false, text: `Invalid settings JSON: ${err.message}` };
          render();
        }
      })
    );
    container.querySelectorAll('.ext-toggle').forEach((b) =>
      b.addEventListener('click', async () => {
        const ext = exts.find((e) => e.id === b.dataset.id);
        if (!ext) return;
        ext.enabled = !ext.enabled;
        await saveExtension(ext);
        load();
      })
    );
    container.querySelectorAll('.ext-del').forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await dialogService.confirm({
          title: 'Remove Extension?',
          message: 'Remove this declarative extension from Zenith OS?',
          confirmLabel: 'Remove',
          danger: true,
        });
        if (!ok) return;
        await removeExtension(b.dataset.id);
        load();
      })
    );

    const fileIn = container.querySelector('#ext-file');
    container.querySelector('#ext-import-btn').addEventListener('click', () => fileIn.click());
    fileIn.addEventListener('change', async () => {
      const f = fileIn.files?.[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        const check = validateExtensionManifest(parsed);
        if (!check.valid) throw new Error(check.errors.join(' '));
        await saveExtension({ ...parsed, installedAt: Date.now() });
        msg = { ok: true, text: `Installed extension "${parsed.name}".` };
        load();
      } catch (err) {
        msg = { ok: false, text: err.message };
        render();
      }
      fileIn.value = '';
    });

    container.querySelector('#ext-sample-btn').addEventListener('click', async () => {
      const name = await dialogService.prompt({
        title: 'Create Widget Extension',
        message: 'Extension name:',
        defaultValue: 'Emerald Pulse Widget',
      });
      if (!name) return;
      const noteLine = await dialogService.prompt({
        title: 'Widget Content',
        message: 'Widget quote / message:',
        defaultValue: 'Shipped with Zenith Extensions.',
      });
      const ext = {
        id: `ext_${Date.now().toString(36)}`,
        name: name.trim(),
        version: '1.0.0',
        author: sysState.prefs.userName,
        description: 'User-created JSON desktop widget extension.',
        permissions: ['widgets'],
        enabled: true,
        widget: { title: name.trim(), lines: [noteLine || 'Custom Zenith Widget'] },
        installedAt: Date.now(),
      };
      await saveExtension(ext);
      msg = { ok: true, text: `Created and enabled "${ext.name}". Add it from Widget Studio!` };
      load();
    });
  }

  load();
}

export function mountClipboardApp(container, winObj) {
  winObj.setTitle('Universal Clipboard — Zenith OS');
  let items = [];
  let q = '';
  const revealed = new Set();

  async function load() {
    items = await getClipboardHistory();
    render();
  }

  function render() {
    const query = q.trim().toLowerCase();
    const list = items.filter((it) => !query || it.text.toLowerCase().includes(query) || (it.source || '').toLowerCase().includes(query));
    const trackingOn = sysState.prefs.clipboardTrackEnabled !== false;
    const expireMin = Number(sysState.prefs.clipboardAutoExpireMin || 0);
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <input type="search" class="app-input" id="cb-search" placeholder="Search clipboard history..." value="${escapeHtml(q)}" style="flex:1;min-width:160px;" />
          <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
            <button class="btn ${trackingOn ? 'btn-secondary' : 'btn-primary'}" id="cb-toggle-track">${trackingOn ? '⏸ Pause Capture' : '▶ Resume Capture'}</button>
            <button class="btn btn-secondary" id="cb-sys-paste" title="Explicitly read text from your device clipboard">📥 Paste System Clipboard</button>
            <select class="app-input" id="cb-expire-sel" style="padding:4px 8px;font-size:12px;" title="Auto-Expire Non-Pinned Clips">
              <option value="0" ${expireMin === 0 ? 'selected' : ''}>No Auto-Expire</option>
              <option value="15" ${expireMin === 15 ? 'selected' : ''}>Expire 15m</option>
              <option value="60" ${expireMin === 60 ? 'selected' : ''}>Expire 1h</option>
            </select>
            <button class="btn btn-danger" id="cb-clear">Clear All</button>
          </div>
        </div>
        <div style="padding:6px 12px;font-size:11.5px;color:var(--text-secondary);background:var(--surface-input);border-bottom:1px solid var(--divider);">
          ${trackingOn ? '● Capturing copies inside Zenith OS (password fields excluded, tokens masked).' : '○ Clipboard history capture is paused.'} External OS clipboard is only read when you click “Paste System Clipboard”.
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:8px;">
          ${
            list.length === 0
              ? '<div style="color:var(--text-secondary);">Clipboard history is empty. Copy text anywhere in Zenith OS or click Paste System Clipboard.</div>'
              : list
                  .map((it) => {
                    const masked = it.sensitive && !revealed.has(it.id);
                    const preview = masked ? '•••••••••••• (Sensitive item hidden)' : it.text;
                    return `
                  <div class="settings-group" style="margin:0; gap:6px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; font-size:11px; color:var(--text-secondary);">
                      <span>${it.pinned ? '📌 Pinned · ' : ''}${escapeHtml(it.source || 'Zenith OS')} · ${new Date(it.createdAt).toLocaleTimeString()}</span>
                      <div style="display:flex; gap:4px;">
                        ${it.sensitive ? `<button class="btn btn-secondary cb-rev" data-id="${it.id}" style="padding:2px 7px; min-height:22px;">${revealed.has(it.id) ? 'Hide' : 'Reveal'}</button>` : ''}
                        <button class="btn btn-secondary cb-pin" data-id="${it.id}" style="padding:2px 7px; min-height:22px;">${it.pinned ? 'Unpin' : 'Pin'}</button>
                        <button class="btn btn-primary cb-copy" data-id="${it.id}" style="padding:2px 7px; min-height:22px;">Copy</button>
                        <button class="btn btn-secondary cb-paste" data-id="${it.id}" style="padding:2px 7px; min-height:22px;">Paste</button>
                        ${!masked ? `<button class="btn btn-secondary cb-send" data-id="${it.id}" style="padding:2px 7px; min-height:22px;">⇄ Send</button>` : ''}
                        <button class="btn btn-danger cb-del" data-id="${it.id}" style="padding:2px 7px; min-height:22px;">×</button>
                      </div>
                    </div>
                    <pre style="margin:0; font-size:12.5px; white-space:pre-wrap; word-break:break-word; font-family:var(--font-mono);">${escapeHtml(preview.slice(0, 320))}</pre>
                  </div>`;
                  })
                  .join('')
          }
        </div>
      </div>
    `;

    const sEl = container.querySelector('#cb-search');
    sEl.addEventListener('input', () => {
      q = sEl.value;
      render();
      container.querySelector('#cb-search')?.focus();
    });
    container.querySelector('#cb-toggle-track').addEventListener('click', () => {
      const next = !(sysState.prefs.clipboardTrackEnabled !== false);
      sysState.updatePref({ clipboardTrackEnabled: next });
      sysState.showToast('Universal Clipboard', next ? 'Clipboard capture resumed.' : 'Clipboard capture paused for privacy.');
      render();
    });
    container.querySelector('#cb-expire-sel').addEventListener('change', (e) => {
      sysState.updatePref({ clipboardAutoExpireMin: Number(e.target.value) || 0 });
    });
    container.querySelector('#cb-sys-paste').addEventListener('click', async () => {
      const { readFromSystemClipboard } = await import('../core/clipboard.js');
      const wasPaused = sysState.prefs.clipboardTrackEnabled === false;
      const res = await readFromSystemClipboard({ forceCapture: !wasPaused });
      if (!res.ok) {
        sysState.showToast('System Clipboard', res.error);
        return;
      }
      if (wasPaused) {
        sysState.showToast('Capture Paused', 'Read clipboard permitted, but history capture is paused.');
        return;
      }
      sysState.showToast('Clipboard Imported', 'Imported text from system clipboard.');
      load();
    });
    container.querySelector('#cb-clear').addEventListener('click', async () => {
      await clearClipboardHistory();
      load();
    });
    container.querySelectorAll('.cb-rev').forEach((b) =>
      b.addEventListener('click', () => {
        if (revealed.has(b.dataset.id)) revealed.delete(b.dataset.id);
        else revealed.add(b.dataset.id);
        render();
      })
    );
    container.querySelectorAll('.cb-pin').forEach((b) =>
      b.addEventListener('click', async () => {
        await toggleClipboardPin(b.dataset.id);
        load();
      })
    );
    container.querySelectorAll('.cb-copy').forEach((b) =>
      b.addEventListener('click', async () => {
        const it = items.find((x) => x.id === b.dataset.id);
        if (it) await copyTextEverywhere(it.text, 'Clipboard History');
      })
    );
    container.querySelectorAll('.cb-paste').forEach((b) =>
      b.addEventListener('click', () => {
        const it = items.find((x) => x.id === b.dataset.id);
        if (it) pasteIntoLastFocused(it.text);
      })
    );
    container.querySelectorAll('.cb-send').forEach((b) =>
      b.addEventListener('click', () => {
        const it = items.find((x) => x.id === b.dataset.id);
        if (it) {
          openHandoffSheet({
            sourceApp: 'clipboard',
            title: `Clip from ${it.source || 'Clipboard'}`,
            text: it.text,
          });
        }
      })
    );
    container.querySelectorAll('.cb-del').forEach((b) =>
      b.addEventListener('click', async () => {
        await deleteClipboardItem(b.dataset.id);
        load();
      })
    );
  }

  const off = bus.on('clipboard:changed', load);
  const offPrefs = bus.on('prefs:changed', render);
  load();
  return {
    cleanup: () => {
      off();
      offPrefs();
    },
    onGetHandoff: () => {
      const top = items.find((x) => !x.sensitive || revealed.has(x.id));
      return top ? { sourceApp: 'clipboard', title: `Clip (${top.source || 'History'})`, text: top.text } : null;
    },
  };
}

export function mountTimelineApp(container, winObj) {
  winObj.setTitle('Activity Timeline — Zenith OS');
  let entries = [];
  let filter = 'all';

  async function load() {
    entries = await getTimelineEntries();
    render();
  }

  function render() {
    const list = filter === 'all' ? entries : entries.filter((e) => e.type === filter);
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            ${['all', 'app', 'file', 'workspace', 'system']
              .map((t) => `<button class="btn ${filter === t ? 'btn-primary' : 'btn-secondary'} tl-flt" data-t="${t}" style="text-transform:capitalize;">${t}</button>`)
              .join('')}
          </div>
          <button class="btn btn-danger" id="tl-clear">Clear History</button>
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:6px;">
          ${
            list.length === 0
              ? '<div style="color:var(--text-secondary);">No recorded activity yet.</div>'
              : list
                  .map(
                    (e) => `
                  <div class="settings-row" style="padding:8px 10px; border:1px solid var(--divider); border-radius:10px; gap:8px;">
                    <div style="min-width:0; flex:1;">
                      <div style="font-weight:700; font-size:13px;">${escapeHtml(e.title)}</div>
                      <div style="font-size:11.5px; color:var(--text-secondary);">${escapeHtml(e.detail || e.type)} · ${new Date(e.createdAt).toLocaleString()}</div>
                    </div>
                    <div style="display:flex; gap:6px; flex-shrink:0;">
                      ${e.appId ? `<button class="btn btn-secondary tl-open" data-app="${escapeHtml(e.appId)}" data-node="${escapeHtml(e.nodeId || '')}">Open</button>` : ''}
                      <button class="btn btn-secondary tl-del" data-id="${escapeHtml(e.id)}" title="Remove activity item" aria-label="Remove activity item" style="padding:2px 8px;">×</button>
                    </div>
                  </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;

    container.querySelectorAll('.tl-flt').forEach((b) =>
      b.addEventListener('click', () => {
        filter = b.dataset.t;
        render();
      })
    );
    container.querySelector('#tl-clear').addEventListener('click', async () => {
      const ok = await dialogService.confirm({
        title: 'Clear Activity Timeline?',
        message: 'Removes all recorded recent app and file activity entries.',
        confirmLabel: 'Clear History',
        danger: true,
      });
      if (!ok) return;
      await clearTimeline();
      load();
    });
    container.querySelectorAll('.tl-del').forEach((b) =>
      b.addEventListener('click', async () => {
        await deleteTimelineEntry(b.dataset.id);
        load();
      })
    );
    container.querySelectorAll('.tl-open').forEach((b) =>
      b.addEventListener('click', () => {
        bus.emit('app:launch', { appId: b.dataset.app, context: b.dataset.node ? { nodeId: b.dataset.node } : undefined });
      })
    );
  }

  const off = bus.on('timeline:changed', load);
  load();
  return () => off();
}
