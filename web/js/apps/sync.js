import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { syncEngine } from '../core/sync-engine.js';
import { wm } from '../wm/window-manager.js';
import { getAppById } from './registry.js';
import { vfs, ROOT_IDS } from '../core/fs.js';

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function formatBytes(n) {
  const b = Number(n || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(2)} MB`;
}

function statusMeta(status) {
  switch (status) {
    case 'syncing': return { label: 'Syncing…', color: '#0a84ff', bg: 'rgba(10,132,255,0.16)' };
    case 'paused': return { label: 'Paused', color: '#ffd60a', bg: 'rgba(255,214,10,0.16)' };
    case 'offline': return { label: 'Offline (Queued)', color: '#ff9f0a', bg: 'rgba(255,159,10,0.16)' };
    case 'conflict': return { label: 'Conflict Needs Review', color: '#ff453a', bg: 'rgba(255,69,58,0.18)' };
    case 'revoked': return { label: 'Device Revoked', color: '#ff453a', bg: 'rgba(255,69,58,0.22)' };
    case 'error': return { label: 'Sync Error', color: '#ff453a', bg: 'rgba(255,69,58,0.18)' };
    default: return { label: 'Up to Date', color: '#30d158', bg: 'rgba(48,209,88,0.16)' };
  }
}

export function mountZenithSync(container, winObj, context = {}) {
  winObj.setTitle('Cloud Sync — Cross-Device Workspace');
  let activeTab = context?.tab || 'overview';
  let storageBreakdown = null;
  let lastDocNode = null;

  async function refreshContinuityDoc() {
    const all = await vfs.listAll().catch(() => []);
    const docs = all
      .filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH && !n.hidden)
      .sort((a, b) => (b.lastOpenedAt || b.updatedAt || 0) - (a.lastOpenedAt || a.updatedAt || 0));
    lastDocNode = docs[0] || null;
  }

  async function refreshStorage() {
    storageBreakdown = await syncEngine.getStorageBreakdown();
    render();
  }

  function render() {
    const state = syncEngine.getStateSummary();
    const sm = statusMeta(state.status);
    const sel = state.config.selectiveSync || {};
    const unresolvedConflicts = (state.conflicts || []).filter((c) => !c.resolved);
    const versions = syncEngine.getVersionHistory().slice(0, 20);

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <strong style="font-size:14px;">Cloud Sync</strong>
            <span class="badge-pill" style="color:${sm.color}; background:${sm.bg}; border-color:${sm.color}40;" data-testid="sync_status_badge">${escapeHtml(sm.label)}</span>
            ${unresolvedConflicts.length ? `<span class="badge-pill" style="color:#ff453a; background:rgba(255,69,58,0.18);">${unresolvedConflicts.length} Conflict(s)</span>` : ''}
          </div>
          <div style="display:flex; gap:6px; align-items:center;">
            <button class="btn btn-secondary" id="sync-pause-btn" data-testid="sync_pause_btn">${state.config.paused ? 'Resume Sync' : 'Pause Sync'}</button>
            <button class="btn btn-primary" id="sync-now-btn" data-testid="sync_now_btn" ${state.status === 'syncing' ? 'disabled' : ''}>Sync Now</button>
          </div>
        </div>

        <div class="app-toolbar" style="gap:4px; border-top:none; padding-top:4px; overflow-x:auto;">
          ${[
            ['overview', 'Overview'],
            ['categories', 'What Syncs'],
            ['conflicts', `Conflicts (${unresolvedConflicts.length})`],
            ['devices', `Devices (${state.devices.length || 1})`],
            ['history', 'Versions & Log'],
            ['storage', 'Storage'],
          ]
            .map(
              ([id, label]) =>
                `<button class="btn ${activeTab === id ? 'btn-primary' : 'btn-secondary'} sync-tab-btn" data-tab="${id}">${escapeHtml(label)}</button>`
            )
            .join('')}
        </div>

        <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px;">
          ${renderBody(state, sel, unresolvedConflicts, versions)}
        </div>
      </div>
    `;

    container.querySelector('#sync-now-btn').addEventListener('click', () => {
      syncEngine.syncNow('manual');
    });
    container.querySelector('#sync-pause-btn').addEventListener('click', () => {
      syncEngine.setPaused(!syncEngine.config.paused);
    });
    container.querySelectorAll('.sync-tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeTab = btn.dataset.tab;
        if (activeTab === 'storage' && !storageBreakdown) {
          refreshStorage();
        } else {
          render();
        }
      });
    });

    wireTabHandlers(state);
  }

  function renderBody(state, sel, unresolvedConflicts, versions) {
    if (activeTab === 'overview') {
      const acct = state.account;
      return `
        <div class="settings-group" style="margin:0;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px;">
            <div>
              <div style="font-weight:700; font-size:14px;">${acct ? escapeHtml(acct.displayName) : 'Not Signed In'}</div>
              <div style="font-size:12px; color:var(--text-secondary);">
                ${acct ? `${escapeHtml(acct.email || 'Google Account')} · Cloud Workspace Connected` : 'Sign in with Google to synchronize settings, apps, files, and your encrypted vault across devices.'}
              </div>
            </div>
            ${
              acct
                ? `<button class="btn btn-secondary" id="sync-switch-acct">Switch Account</button>`
                : `<button class="btn btn-primary" id="sync-signin-btn">Sign in with Google</button>`
            }
          </div>
          ${state.lastError ? `<div style="margin-top:8px; padding:8px 10px; border-radius:8px; background:rgba(255,69,58,0.14); color:#ff6961; font-size:12px;">${escapeHtml(state.lastError)}</div>` : ''}
          ${state.lastSummary ? `<div style="margin-top:6px; font-size:12px; color:var(--text-secondary);">Last status: ${escapeHtml(state.lastSummary)}</div>` : ''}
          <div style="font-size:11.5px; color:var(--text-secondary);">
            Last synced: ${state.config.lastSyncAt ? new Date(state.config.lastSyncAt).toLocaleString() : 'Never'} · Sync Epoch v${state.config.syncEpoch}
          </div>
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13px;">This Device</div>
          <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
            <input class="app-input" id="sync-dev-name" value="${escapeHtml(state.deviceName)}" style="flex:1; min-width:180px;" />
            <button class="btn btn-secondary" id="sync-save-dev-name">Rename Device</button>
          </div>
          <div style="font-size:11.5px; color:var(--text-secondary);">
            Device ID: <span class="mono">${escapeHtml(state.deviceId)}</span> · Platform: ${escapeHtml(state.platform)}
          </div>
          <label style="display:flex; align-items:center; gap:8px; font-size:12.5px; margin-top:4px;">
            <input type="checkbox" id="sync-auto-chk" ${state.config.autoSync ? 'checked' : ''} />
            Automatic background sync when online
          </label>
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="font-weight:700; font-size:13px;">Continuity — Continue Recent Work</div>
              <div style="font-size:11.5px; color:var(--text-secondary);">
                ${
                  lastDocNode
                    ? `Latest Document: <strong>${escapeHtml(lastDocNode.name)}</strong>`
                    : 'No recent documents recorded yet.'
                }
                ${(() => {
                  const sess = wm.inspectSavedSession();
                  return sess.items.length ? ` · ${sess.items.length} saved session window(s)` : '';
                })()}
              </div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${
                wm.inspectSavedSession().items.length
                  ? '<button class="btn btn-secondary" id="sync-resume-sess">Resume Saved Session</button>'
                  : ''
              }
              ${
                lastDocNode
                  ? `<button class="btn btn-primary" id="sync-open-last-doc">Continue "${escapeHtml(lastDocNode.name.slice(0, 22))}"</button>`
                  : ''
              }
            </div>
          </div>
        </div>

        ${
          state.pendingQueue?.length
            ? `
          <div class="settings-group" style="margin:0; border:1px solid rgba(255,159,10,0.45); background:rgba(255,159,10,0.08);">
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
              <div>
                <div style="font-weight:700; color:#ff9f0a;">${state.pendingQueue.length} Offline Change(s) Queued for Sync</div>
                <div style="font-size:12px; color:var(--text-secondary);">Scopes: ${state.pendingQueue.map((q) => escapeHtml(q.category)).join(', ')}. Queued changes push automatically when online.</div>
              </div>
              <button class="btn btn-primary" id="sync-flush-queue" ${state.isOnline ? '' : 'disabled'}>${state.isOnline ? 'Flush Queue Now' : 'Waiting for Network'}</button>
            </div>
          </div>
        `
            : ''
        }

        ${
          unresolvedConflicts.length
            ? `
          <div class="settings-group" style="margin:0; border:1px solid #ff453a; background:rgba(255,69,58,0.08);">
            <div style="font-weight:700; color:#ff6961;">${unresolvedConflicts.length} Sync Conflict(s) Require Your Decision</div>
            <div style="font-size:12px; color:var(--text-secondary);">Both this device and another synced device edited the same scope. No data was overwritten.</div>
            <button class="btn btn-primary" id="sync-open-conflicts" style="align-self:flex-start;">Review & Resolve Conflicts</button>
          </div>
        `
            : ''
        }
      `;
    }

    if (activeTab === 'categories') {
      const items = [
        ['personalization', 'Personalization', 'Themes, accent color, home & lock screen wallpapers, dock pins & layout, desktop icons, accessibility & density'],
        ['apps', 'Applications & Workflows', 'Installed apps, Creator Hub packages, widgets, Shortcuts workflows, and app settings'],
        ['notesCalendar', 'Productivity Data', 'Notes, Calendar events, Reminders, Contacts, and Sticky Notes'],
        ['browserData', 'Browser Bookmarks', 'Saved bookmarks & folders across Compass Browser'],
        ['includeBrowserHistory', 'Browser History (Opt-In)', 'Browsing history stays local-only unless you explicitly enable syncing it here'],
        ['vfs', 'Files', 'User files and folders (retaining directory tree & metadata; temporary caches & blobs >300KB excluded cleanly)'],
        ['vault', 'Encrypted Password Vault', 'Ciphertext-only DEK metadata & encrypted credentials (master passphrase & recovery key never leave device)'],
        ['settings', 'System Preferences', 'Default file handlers, spaces/workspaces, notification rules, focus profiles, and keyboard shortcuts'],
      ];
      return `
        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Selective Sync Controls</div>
          <div style="font-size:12px; color:var(--text-secondary);">Choose exactly which Zenith OS categories synchronize with your Google account.</div>
          ${items
            .map(
              ([key, title, desc]) => `
            <div class="settings-row" style="padding:10px 0; border-bottom:1px solid var(--divider); align-items:flex-start; gap:12px;">
              <div style="flex:1;">
                <div style="font-weight:600; font-size:13px;">${escapeHtml(title)}</div>
                <div style="font-size:11.5px; color:var(--text-secondary);">${escapeHtml(desc)}</div>
              </div>
              <input type="checkbox" class="sync-sel-chk" data-key="${key}" ${sel[key] ? 'checked' : ''} style="width:18px; height:18px; margin-top:2px;" />
            </div>
          `
            )
            .join('')}
        </div>
      `;
    }

    if (activeTab === 'conflicts') {
      if (unresolvedConflicts.length === 0) {
        return `<div class="settings-group" style="margin:0; text-align:center; padding:24px;">
          <div style="font-weight:700;">No Pending Conflicts</div>
          <div style="font-size:12px; color:var(--text-secondary); margin-top:4px;">All synced scopes are cleanly reconciled.</div>
        </div>`;
      }
      return unresolvedConflicts
        .map((c) => {
          const localPreview = JSON.stringify(c.localSnapshot || {}, null, 2).slice(0, 600);
          const remotePreview = JSON.stringify(c.remoteSnapshot || {}, null, 2).slice(0, 600);
          return `
          <div class="settings-group" style="margin:0; border:1px solid #ff453a60;">
            <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap;">
              <strong>Conflict: ${escapeHtml(c.title)}</strong>
              <span style="font-size:11.5px; color:var(--text-secondary);">Detected ${new Date(c.detectedAt).toLocaleString()}</span>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-top:8px;">
              <div style="padding:8px; border-radius:8px; background:rgba(10,132,255,0.08); border:1px solid rgba(10,132,255,0.25);">
                <div style="font-weight:600; font-size:12px;">This Device (${escapeHtml(state.deviceName)})</div>
                <pre class="mono" style="font-size:10.5px; white-space:pre-wrap; max-height:140px; overflow:auto; margin:6px 0 0;">${escapeHtml(localPreview)}</pre>
              </div>
              <div style="padding:8px; border-radius:8px; background:rgba(48,209,88,0.08); border:1px solid rgba(48,209,88,0.25);">
                <div style="font-weight:600; font-size:12px;">Cloud (Device ${escapeHtml(c.remoteDeviceId)})</div>
                <pre class="mono" style="font-size:10.5px; white-space:pre-wrap; max-height:140px; overflow:auto; margin:6px 0 0;">${escapeHtml(remotePreview)}</pre>
              </div>
            </div>
            <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
              <button class="btn btn-primary sync-res-btn" data-id="${escapeHtml(c.id)}" data-choice="cloud">Use Cloud Snapshot</button>
              <button class="btn btn-secondary sync-res-btn" data-id="${escapeHtml(c.id)}" data-choice="local">Keep Local & Push</button>
              <button class="btn btn-secondary sync-res-btn" data-id="${escapeHtml(c.id)}" data-choice="both">Keep Both (Preserve Copy)</button>
            </div>
          </div>
        `;
        })
        .join('');
    }

    if (activeTab === 'devices') {
      const pairing = state.activePairing;
      const devList = state.devices.length
        ? state.devices
        : [{ deviceId: state.deviceId, name: state.deviceName, platform: state.platform, revoked: false, lastSeenAt: Date.now() }];
      return `
        <div class="settings-group" style="margin:0;">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
            <div>
              <div style="font-weight:700; font-size:13.5px;">Connected Devices</div>
              <div style="font-size:12px; color:var(--text-secondary);">Manage browser and app sessions connected to this Google account.</div>
            </div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-secondary" id="sync-pair-btn">Generate Pairing Code</button>
              <button class="btn btn-danger" id="sync-signout-all">Sign Out All Devices</button>
            </div>
          </div>

          ${
            pairing
              ? `
            <div style="margin-top:8px; padding:10px 12px; border-radius:10px; border:1px solid var(--accent); background:var(--accent-soft);">
              <div style="font-weight:700; font-size:13px;">Device Pairing Code: <span class="mono">${escapeHtml(pairing.code)}</span></div>
              <div style="font-size:11.5px; color:var(--text-secondary);">Expires at ${new Date(pairing.expiresAt).toLocaleTimeString()} · Sign into the same Google account on your second device or use Beam Share to verify.</div>
            </div>
          `
              : ''
          }

          <div style="display:flex; flex-direction:column; gap:8px; margin-top:10px;">
            ${devList
              .map((d) => {
                const isSelf = d.deviceId === state.deviceId;
                const badgeText = d.revoked
                  ? 'Revoked'
                  : isSelf
                  ? 'Current Session'
                  : d.lastSeenAt
                  ? `Previously Seen · ${new Date(d.lastSeenAt).toLocaleDateString()}`
                  : 'Previously Seen';
                const badgeColor = d.revoked ? '#ff453a' : isSelf ? '#30d158' : '#0a84ff';
                return `
                <div class="settings-row" style="padding:10px 12px; border:1px solid var(--divider); border-radius:10px; justify-content:space-between; gap:10px;">
                  <div>
                    <div style="font-weight:700;">${escapeHtml(d.name || d.deviceId)} ${isSelf ? '<span class="badge-pill" style="font-size:10px;">This Device</span>' : ''}</div>
                    <div style="font-size:11.5px; color:var(--text-secondary);">
                      ${escapeHtml(d.platform || 'Web')} · <span class="mono">${escapeHtml(d.deviceId)}</span> · Last active ${d.lastSeenAt ? new Date(d.lastSeenAt).toLocaleString() : 'recently'}
                    </div>
                  </div>
                  <div style="display:flex; align-items:center; gap:6px;">
                    <span class="badge-pill" style="color:${badgeColor};">${escapeHtml(badgeText)}</span>
                    <button class="btn ${d.revoked ? 'btn-primary' : 'btn-danger'} sync-revoke-btn" data-id="${escapeHtml(d.deviceId)}" data-revoke="${d.revoked ? 'false' : 'true'}">
                      ${d.revoked ? 'Re-enable' : 'Revoke'}
                    </button>
                  </div>
                </div>
              `;
              })
              .join('')}
          </div>

          <div style="font-size:11px; color:var(--text-secondary); margin-top:8px; line-height:1.45;">
            Security note: Revoking a device blocks all future Firestore sync writes & pulls for that device ID and bumps your global sign-out epoch when requested. Data already downloaded to that browser's offline IndexedDB remains locally cached there until cleared on that device.
          </div>
        </div>
      `;
    }

    if (activeTab === 'history') {
      return `
        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Prior Version Snapshots (Restore Anytime)</div>
          <div style="font-size:12px; color:var(--text-secondary);">Restore any previously synced scope snapshot to recover accidental edits.</div>
          ${
            versions.length === 0
              ? `<div style="font-size:12px; color:var(--text-secondary); padding:8px 0;">No synced snapshots recorded yet. Run Sync Now to create the first baseline.</div>`
              : versions
                  .map(
                    (v) => `
              <div class="settings-row" style="padding:8px 0; border-bottom:1px solid var(--divider); justify-content:space-between; gap:8px;">
                <div>
                  <div style="font-weight:600; font-size:12.5px;">${escapeHtml(v.scopeKey)}</div>
                  <div style="font-size:11px; color:var(--text-secondary);">${new Date(v.savedAt).toLocaleString()} · Device ${escapeHtml(v.deviceId)} · Hash <span class="mono">${escapeHtml(String(v.hash || '').slice(0, 10))}</span></div>
                </div>
                <button class="btn btn-secondary sync-restore-ver" data-scope="${escapeHtml(v.scopeKey)}" data-vid="${escapeHtml(v.versionId)}">Restore</button>
              </div>
            `
                  )
                  .join('')
          }
        </div>

        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Sync Activity Log</div>
          ${
            state.history.length === 0
              ? `<div style="font-size:12px; color:var(--text-secondary); padding:8px 0;">No sync events logged yet.</div>`
              : state.history
                  .slice(0, 20)
                  .map(
                    (h) => `
              <div style="padding:7px 0; border-bottom:1px solid var(--divider); font-size:12px;">
                <div style="display:flex; justify-content:space-between;">
                  <strong>${escapeHtml(h.deviceName || 'Device')} (${escapeHtml(h.status)})</strong>
                  <span style="font-size:11px; color:var(--text-secondary);">${new Date(h.createdAt).toLocaleString()}</span>
                </div>
                <div style="color:var(--text-secondary); font-size:11.5px;">${escapeHtml(h.summary)}</div>
              </div>
            `
                  )
                  .join('')
          }
        </div>
      `;
    }

    // Storage tab
    const sb = storageBreakdown;
    if (!sb) return `<div style="padding:20px; color:var(--text-secondary);">Calculating storage breakdown…</div>`;
    const syncPct = sb.totalBytes > 0 ? Math.round((sb.syncedBytes / sb.totalBytes) * 100) : 0;
    return `
      <div class="settings-group" style="margin:0;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <div style="font-weight:700; font-size:13.5px;">Synced vs Local-Only Storage Breakdown</div>
          <button class="btn btn-secondary" id="sync-refresh-storage">Refresh</button>
        </div>
        <div style="display:flex; gap:16px; margin-top:8px; flex-wrap:wrap;">
          <div><strong>Synced Scope:</strong> ${formatBytes(sb.syncedBytes)} (${syncPct}%)</div>
          <div><strong>Local-Only Scope:</strong> ${formatBytes(sb.localOnlyBytes)}</div>
          <div><strong>Total IndexedDB:</strong> ${formatBytes(sb.totalBytes)}</div>
        </div>
        <div style="height:10px; border-radius:99px; background:rgba(255,255,255,0.1); overflow:hidden; margin:10px 0;">
          <div style="height:100%; width:${syncPct}%; background:var(--accent);"></div>
        </div>
        <div style="display:flex; flex-direction:column; gap:6px;">
          ${sb.rows
            .filter((r) => r.count > 0)
            .map(
              (r) => `
            <div style="display:flex; justify-content:space-between; font-size:12px; padding:4px 0; border-bottom:1px solid var(--divider);">
              <span>${escapeHtml(r.key)} (${r.count} records)</span>
              <span>
                <span class="badge-pill" style="font-size:10px; margin-right:6px;">${escapeHtml(r.scope)}</span>
                <span class="mono">${formatBytes(r.bytes)}</span>
              </span>
            </div>
          `
            )
            .join('')}
        </div>
      </div>
    `;
  }

  function wireTabHandlers() {
    container.querySelector('#sync-signin-btn')?.addEventListener('click', () => sysState.switchGoogleAccount());
    container.querySelector('#sync-switch-acct')?.addEventListener('click', () => sysState.switchGoogleAccount());
    container.querySelector('#sync-save-dev-name')?.addEventListener('click', () => {
      const val = container.querySelector('#sync-dev-name')?.value;
      if (val) syncEngine.setDeviceName(val);
    });
    container.querySelector('#sync-auto-chk')?.addEventListener('change', (e) => {
      syncEngine.config.autoSync = Boolean(e.target.checked);
      syncEngine._saveConfig();
    });
    container.querySelector('#sync-open-conflicts')?.addEventListener('click', () => {
      activeTab = 'conflicts';
      render();
    });
    container.querySelectorAll('.sync-sel-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        syncEngine.updateSelectiveSync({ [chk.dataset.key]: chk.checked });
      });
    });
    container.querySelectorAll('.sync-res-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        syncEngine.resolveConflict(btn.dataset.id, btn.dataset.choice);
      });
    });
    container.querySelector('#sync-pair-btn')?.addEventListener('click', () => {
      syncEngine.generateDevicePairingCode();
    });
    container.querySelector('#sync-signout-all')?.addEventListener('click', async () => {
      if (window.confirm('Sign out across all synced devices and revoke active sync epochs?')) {
        await syncEngine.signOutAllDevices();
      }
    });
    container.querySelectorAll('.sync-revoke-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await syncEngine.toggleDeviceRevocation(btn.dataset.id, btn.dataset.revoke === 'true');
        } catch (err) {
          sysState.pushNotification('Cloud Sync', err?.message || 'Could not update device.', { appId: 'sync' });
        }
      });
    });
    container.querySelectorAll('.sync-restore-ver').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await syncEngine.restoreVersion(btn.dataset.scope, btn.dataset.vid);
        sysState.pushNotification('Cloud Sync', `Restored snapshot for ${btn.dataset.scope}.`, { appId: 'sync' });
      });
    });
    container.querySelector('#sync-refresh-storage')?.addEventListener('click', refreshStorage);
    container.querySelector('#sync-flush-queue')?.addEventListener('click', () => {
      syncEngine.syncNow('manual-queue-flush');
    });
    container.querySelector('#sync-resume-sess')?.addEventListener('click', async () => {
      const res = await wm.restoreSession(getAppById);
      sysState.showToast('Continuity', `Restored ${res.restoredCount} window(s).`);
    });
    container.querySelector('#sync-open-last-doc')?.addEventListener('click', () => {
      if (!lastDocNode) return;
      const opt = vfs.getOpenWithOptions(lastDocNode)[0] || { appId: 'preview', context: { nodeId: lastDocNode.id } };
      bus.emit('app:launch', { appId: opt.appId, context: opt.context });
    });
  }

  const offState = bus.on('sync:state-changed', render);
  const offAuth = bus.on('google:auth-changed', render);
  const origClose = winObj.onClose;
  winObj.onClose = () => {
    offState();
    offAuth();
    if (typeof origClose === 'function') origClose();
  };

  refreshContinuityDoc().then(() => render());
}
