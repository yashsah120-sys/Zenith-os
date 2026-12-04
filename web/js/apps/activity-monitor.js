import { wm } from '../wm/window-manager.js';
import { runtime, PLATFORM_VERSION } from '../core/runtime.js';
import { services } from '../core/services.js';
import { checkStorageQuota } from '../core/storage.js';
import { dialogService } from '../core/dialogs.js';
import { sysState, diagLogs, redactSecrets } from '../core/state.js';
import { bus } from '../core/events.js';

export function mountActivityMonitor(container, winObj, _launchContext, appCtx) {
  let activeTab = 'apps'; // apps | services | resources
  const activitySamples = Array(28).fill(0);
  let lastQuota = null;
  let batteryState = null;

  if (typeof navigator !== 'undefined' && typeof navigator.getBattery === 'function') {
    navigator.getBattery().then((bat) => {
      batteryState = {
        levelPct: Math.round((bat.level ?? 1) * 100),
        charging: Boolean(bat.charging),
      };
    }).catch(() => {});
  }

  container.innerHTML = `
    <div class="app-main" style="height:100%;">
      <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-primary mon-tab" data-tab="apps">Applications</button>
          <button class="btn btn-secondary mon-tab" data-tab="services">System Services</button>
          <button class="btn btn-secondary mon-tab" data-tab="resources">Power & Telemetry</button>
        </div>
        <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
          <span id="mon-summary" style="font-size:12px; color:var(--text-secondary);"></span>
          <button class="btn btn-secondary" id="mon-low-power" style="padding:3px 9px; min-height:26px; font-size:11.5px;">Low-Power</button>
          <button class="btn btn-secondary" id="mon-export-diag" style="padding:3px 9px; min-height:26px; font-size:11.5px;">Export Diagnostics</button>
          <button class="btn btn-secondary" id="mon-refresh" style="padding:3px 9px; min-height:26px; font-size:11.5px;">Refresh</button>
        </div>
      </div>
      <div style="padding:10px 14px; border-bottom:1px solid var(--divider); display:flex; align-items:center; gap:14px; flex-wrap:wrap;">
        <canvas id="mon-sparkline" width="220" height="44" style="border-radius:8px; background:var(--surface-input);"></canvas>
        <div id="mon-metrics" style="font-size:12.5px; line-height:1.5; flex:1; min-width:220px;"></div>
      </div>
      <div class="app-scroll" id="mon-scroll" style="padding:0;"></div>
    </div>
  `;

  const scrollEl = container.querySelector('#mon-scroll');
  const summary = container.querySelector('#mon-summary');
  const metricsEl = container.querySelector('#mon-metrics');
  const lpBtn = container.querySelector('#mon-low-power');
  const canvas = container.querySelector('#mon-sparkline');
  const ctx = canvas.getContext('2d');

  container.querySelectorAll('.mon-tab').forEach((b) => {
    b.addEventListener('click', () => {
      activeTab = b.dataset.tab;
      container.querySelectorAll('.mon-tab').forEach((x) => {
        x.classList.toggle('btn-primary', x.dataset.tab === activeTab);
        x.classList.toggle('btn-secondary', x.dataset.tab !== activeTab);
      });
      update();
    });
  });

  function toggleLowPower() {
    sysState.updatePref({ lowPowerMode: !sysState.prefs.lowPowerMode });
    update();
  }

  function exportDiagnostics() {
    const report = {
      exportedAt: new Date().toISOString(),
      platformVersion: PLATFORM_VERSION,
      online: sysState.isOnline,
      lowPowerMode: Boolean(sysState.prefs.lowPowerMode),
      reducedMotion: Boolean(sysState.prefs.reducedMotion),
      reducedTransparency: Boolean(sysState.prefs.reducedTransparency || sysState.prefs.translucency === false),
      battery: batteryState || 'Not exposed by browser',
      windows: wm.getAllWindows().map((w) => ({ id: w.id, appId: w.appId, space: w.space, minimized: w.minimized })),
      services: services.list().map((s) => ({ id: s.id, status: s.status, lastError: s.lastError || null })),
      recentFailures: runtime.getRecentFailures(),
      logs: diagLogs.slice(0, 60).map((l) => ({ level: l.level, time: l.time, message: redactSecrets(l.message) })),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zenith-diagnostics-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    sysState.showToast('Diagnostics Exported', 'Saved sanitized Zenith OS health report JSON.');
  }

  lpBtn.addEventListener('click', toggleLowPower);
  container.querySelector('#mon-export-diag').addEventListener('click', exportDiagnostics);
  container.querySelector('#mon-refresh').addEventListener('click', () => refreshQuota().then(update));

  async function refreshQuota() {
    lastQuota = await checkStorageQuota();
  }

  function getHeapInfo() {
    const pm = typeof performance !== 'undefined' ? performance.memory : null;
    if (pm && typeof pm.usedJSHeapSize === 'number') {
      const usedMb = (pm.usedJSHeapSize / (1024 * 1024)).toFixed(1);
      const limitMb = pm.jsHeapSizeLimit ? (pm.jsHeapSizeLimit / (1024 * 1024)).toFixed(0) : null;
      const pct = pm.jsHeapSizeLimit ? Math.min(100, Math.round((pm.usedJSHeapSize / pm.jsHeapSizeLimit) * 1000) / 10) : null;
      return { supported: true, label: `${usedMb} MB${limitMb ? ` / ${limitMb} MB` : ''} (JS Heap Estimate)`, pct };
    }
    return { supported: false, label: 'Hidden by Browser Privacy', pct: null };
  }

  function update() {
    winObj.setTitle('Activity & Power Center');
    lpBtn.classList.toggle('btn-primary', Boolean(sysState.prefs.lowPowerMode));
    lpBtn.classList.toggle('btn-secondary', !sysState.prefs.lowPowerMode);
    lpBtn.textContent = sysState.prefs.lowPowerMode ? 'Low-Power: On' : 'Low-Power: Off';

    const wins = wm.getAllWindows();
    const instances = runtime.getRunningInstances();
    const svcList = services.list();
    const runningServices = svcList.filter((s) => s.status === 'running').length;
    const failedServices = svcList.filter((s) => s.status === 'failed').length;
    const heap = getHeapInfo();

    const totalTimers = instances.reduce((sum, inst) => {
      const stats = inst.ctx?.getResourceStats?.();
      return sum + (stats ? stats.timers + stats.intervals : 0);
    }, 0);

    const sampleValue = heap.pct != null ? heap.pct : Math.min(100, instances.length * 10 + totalTimers * 4 + runningServices * 2);
    activitySamples.push(sampleValue);
    if (activitySamples.length > 28) activitySamples.shift();
    drawSparkline();

    const storageText = lastQuota?.supported
      ? `${(lastQuota.usage / (1024 * 1024)).toFixed(2)} MB${lastQuota.quota ? ` / ${(lastQuota.quota / (1024 * 1024)).toFixed(0)} MB` : ''}`
      : 'IndexedDB Quota N/A';

    const batText = batteryState ? `${batteryState.levelPct}%${batteryState.charging ? ' (Charging)' : ''}` : 'Not exposed';
    summary.textContent = `${instances.length} instances · ${runningServices}/${svcList.length} services`;
    metricsEl.innerHTML = `
      <div>
        <strong>Running Instances:</strong> ${instances.length} &nbsp;|&nbsp;
        <strong>Services:</strong> ${runningServices}/${svcList.length} running${failedServices ? ` (<span style="color:#ff453a;">${failedServices} failed</span>)` : ''} &nbsp;|&nbsp;
        <strong>Battery:</strong> ${escapeHtml(batText)}
      </div>
      <div style="color:var(--text-secondary);">
        <strong>JS Heap:</strong> ${escapeHtml(heap.label)} &nbsp;|&nbsp;
        <strong>Storage:</strong> ${escapeHtml(storageText)}
      </div>
    `;

    if (activeTab === 'apps') renderAppsTab(wins, instances);
    else if (activeTab === 'services') renderServicesTab(svcList);
    else renderResourcesTab(wins, instances, svcList, heap);
  }

  function renderAppsTab(wins, instances) {
    const instByWin = new Map(instances.map((i) => [i.windowId, i]));
    if (wins.length === 0 && instances.length === 0) {
      scrollEl.innerHTML = `<div style="padding:18px; color:var(--text-secondary); font-size:13px;">No running application instances. Launch an app from the Dock or App Launcher.</div>`;
      return;
    }

    const rows = wins.map((w) => {
      const inst = instByWin.get(w.id) || instances.find((i) => i.appId === w.appId) || null;
      const stats = inst?.ctx?.getResourceStats?.() || { timers: 0, intervals: 0, objectUrls: 0, cleanups: 0, tempFiles: 0, dirty: false };
      const state = inst?.state || 'running';
      const stateColor = state === 'running' ? '#30d158' : state === 'suspended' ? '#ffd60a' : state === 'failed' ? '#ff453a' : 'var(--text-secondary)';
      return {
        winId: w.id,
        instanceId: inst?.instanceId || null,
        appId: w.appId,
        title: w.title,
        state,
        stateColor,
        resources: `${stats.timers + stats.intervals} timers · ${stats.objectUrls} urls${stats.dirty ? ' · Unsaved' : ''}`,
        space: `Space ${w.space}`,
      };
    });

    scrollEl.innerHTML = `
      <table class="monitor-table">
        <thead>
          <tr>
            <th>Application</th>
            <th>Lifecycle</th>
            <th>Tracked Resources</th>
            <th>Workspace</th>
            <th>Controls</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (r) => `
            <tr>
              <td>
                <div style="font-weight:600;">${escapeHtml(r.title)}</div>
                <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(r.appId)}${r.instanceId ? ` · ${escapeHtml(r.instanceId.slice(-8))}` : ''}</div>
              </td>
              <td><span style="font-weight:700; color:${r.stateColor}; text-transform:capitalize;">${escapeHtml(r.state)}</span></td>
              <td style="font-size:12px; color:var(--text-secondary);">${escapeHtml(r.resources)}</td>
              <td style="font-size:12px;">${escapeHtml(r.space)}</td>
              <td>
                <div style="display:flex; gap:4px; flex-wrap:wrap;">
                  ${
                    r.instanceId && r.state === 'running'
                      ? `<button class="btn btn-secondary mon-suspend" data-inst="${escapeHtml(r.instanceId)}" style="padding:3px 8px; min-height:24px; font-size:11px;">Suspend</button>`
                      : r.instanceId && r.state === 'suspended'
                      ? `<button class="btn btn-primary mon-resume" data-inst="${escapeHtml(r.instanceId)}" style="padding:3px 8px; min-height:24px; font-size:11px;">Resume</button>`
                      : ''
                  }
                  <button class="btn btn-secondary mon-restart" data-win="${escapeHtml(r.winId)}" style="padding:3px 8px; min-height:24px; font-size:11px;">Restart</button>
                  <button class="btn btn-danger mon-quit" data-win="${escapeHtml(r.winId)}" style="padding:3px 8px; min-height:24px; font-size:11px;">Force Close</button>
                </div>
              </td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>
    `;

    scrollEl.querySelectorAll('.mon-suspend').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const res = await runtime.suspendInstance(btn.dataset.inst);
        if (!res.ok && res.reason === 'unsaved_changes') {
          await dialogService.warn({ title: 'Cannot Suspend', message: 'Save or discard unsaved changes in this window before suspending.' });
        }
        update();
      });
    });
    scrollEl.querySelectorAll('.mon-resume').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await runtime.resumeInstance(btn.dataset.inst);
        update();
      });
    });
    scrollEl.querySelectorAll('.mon-restart').forEach((btn) => {
      btn.addEventListener('click', () => {
        runtime.restartWindow(btn.dataset.win);
        setTimeout(update, 60);
      });
    });
    scrollEl.querySelectorAll('.mon-quit').forEach((btn) => {
      btn.addEventListener('click', () => {
        wm.close(btn.dataset.win, { force: true });
        update();
      });
    });
  }

  function renderServicesTab(svcList) {
    scrollEl.innerHTML = `
      <table class="monitor-table">
        <thead>
          <tr>
            <th>Service</th>
            <th>Version</th>
            <th>Status</th>
            <th>Dependencies</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          ${svcList
            .map((s) => {
              const col = s.status === 'running' ? '#30d158' : s.status === 'degraded' ? '#ffd60a' : s.status === 'failed' ? '#ff453a' : 'var(--text-secondary)';
              return `
              <tr>
                <td>
                  <div style="font-weight:600;">${escapeHtml(s.name)} ${s.essential ? '<span style="font-size:10px; opacity:.7;">(Essential)</span>' : '<span style="font-size:10px; opacity:.7;">(Optional)</span>'}</div>
                  <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(s.id)}${s.lastError ? ` · <span style="color:#ff453a;">${escapeHtml(s.lastError)}</span>` : ''}</div>
                </td>
                <td style="font-size:12px;">v${escapeHtml(s.version)}</td>
                <td><span style="font-weight:700; color:${col}; text-transform:capitalize;">${escapeHtml(s.status)}</span></td>
                <td style="font-size:11.5px; color:var(--text-secondary);">${s.dependencies.length ? escapeHtml(s.dependencies.join(', ')) : 'None'}</td>
                <td>
                  <button class="btn btn-secondary mon-svc-restart" data-svc="${escapeHtml(s.id)}" style="padding:3px 9px; min-height:24px; font-size:11px;">Restart</button>
                </td>
              </tr>`;
            })
            .join('')}
        </tbody>
      </table>
    `;

    scrollEl.querySelectorAll('.mon-svc-restart').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await services.restart(btn.dataset.svc);
        } catch (err) {
          await dialogService.error({ title: 'Service Restart Failed', message: err?.message || String(err) });
        }
        update();
      });
    });
  }

  function renderResourcesTab(wins, instances, svcList, heap) {
    const p = sysState.prefs;
    const registered = runtime.listRegisteredApps();
    const failures = runtime.getRecentFailures();
    const aggregate = instances.reduce(
      (acc, i) => {
        const s = i.ctx?.getResourceStats?.();
        if (s) {
          acc.timers += s.timers;
          acc.intervals += s.intervals;
          acc.objectUrls += s.objectUrls;
          acc.cleanups += s.cleanups;
          if (s.dirty) acc.dirty += 1;
        }
        return acc;
      },
      { timers: 0, intervals: 0, objectUrls: 0, cleanups: 0, dirty: 0 }
    );

    scrollEl.innerHTML = `
      <div style="padding:14px; display:flex; flex-direction:column; gap:12px;">
        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Power & Visual Performance Controls</div>
          <div class="settings-row">
            <span>Low-Power Mode (pauses wallpaper rotation & background sync)</span>
            <button class="btn ${p.lowPowerMode ? 'btn-primary' : 'btn-secondary'}" id="mon-res-lp">${p.lowPowerMode ? 'On' : 'Off'}</button>
          </div>
          <div class="settings-row">
            <span>Reduce Motion</span>
            <button class="btn ${p.reducedMotion ? 'btn-primary' : 'btn-secondary'}" id="mon-res-rm">${p.reducedMotion ? 'On' : 'Off'}</button>
          </div>
          <div class="settings-row">
            <span>Reduce Transparency (Opaque Surfaces)</span>
            <button class="btn ${p.reducedTransparency ? 'btn-primary' : 'btn-secondary'}" id="mon-res-rt">${p.reducedTransparency ? 'On' : 'Off'}</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px;">
            <button class="btn btn-secondary" id="mon-res-storage">Open Storage Settings</button>
            <button class="btn btn-primary" id="mon-res-export">Export Sanitized Diagnostics JSON</button>
          </div>
        </div>
        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Real Browser & Platform Telemetry</div>
          <div class="settings-row"><span>Registered Application Manifests</span><strong>${registered.length}</strong></div>
          <div class="settings-row"><span>Active Windows / Tracked Instances</span><strong>${wins.length} / ${instances.length}</strong></div>
          <div class="settings-row"><span>Services Running / Total</span><strong>${svcList.filter((s) => s.status === 'running').length} / ${svcList.length}</strong></div>
          <div class="settings-row"><span>Network Status</span><strong>${sysState.isOnline ? 'Online' : 'Offline Mode'}</strong></div>
          <div class="settings-row"><span>Battery Status</span><span>${batteryState ? `${batteryState.levelPct}%${batteryState.charging ? ' (Charging)' : ''}` : 'Not exposed by browser'}</span></div>
          <div class="settings-row"><span>JS Heap Estimate</span><span>${escapeHtml(heap.label)}</span></div>
          <div class="settings-row"><span>IndexedDB Usage Estimate</span><span>${
            lastQuota?.supported
              ? `${(lastQuota.usage / (1024 * 1024)).toFixed(2)} MB (${lastQuota.percentUsed ?? 0}% of browser quota)`
              : 'Unavailable in this browser'
          }</span></div>
          <div class="settings-row"><span>Safe Recovery Mode</span><strong>${services.safeMode ? 'Active' : 'Disabled'}</strong></div>
        </div>
        <div class="settings-group" style="margin:0;">
          <div style="font-weight:700; font-size:13.5px;">Instance Resource Cleanup Accounting</div>
          <div class="settings-row"><span>Managed Timeouts / Intervals</span><span>${aggregate.timers} timeouts · ${aggregate.intervals} intervals</span></div>
          <div class="settings-row"><span>Tracked Object URLs</span><span>${aggregate.objectUrls}</span></div>
          <div class="settings-row"><span>Registered Cleanup Hooks</span><span>${aggregate.cleanups}</span></div>
          <div class="settings-row"><span>Dirty (Unsaved) Windows</span><span>${aggregate.dirty}</span></div>
          <div class="settings-row"><span>Recorded App Crashes This Session</span><strong style="color:${failures.length ? '#ff453a' : '#30d158'};">${failures.length}</strong></div>
        </div>
      </div>
    `;
    scrollEl.querySelector('#mon-res-lp')?.addEventListener('click', toggleLowPower);
    scrollEl.querySelector('#mon-res-rm')?.addEventListener('click', () => {
      sysState.updatePref({ reducedMotion: !sysState.prefs.reducedMotion });
      update();
    });
    scrollEl.querySelector('#mon-res-rt')?.addEventListener('click', () => {
      const next = !sysState.prefs.reducedTransparency;
      sysState.updatePref({ reducedTransparency: next, translucency: !next });
      update();
    });
    scrollEl.querySelector('#mon-res-storage')?.addEventListener('click', () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'storage' } }));
    scrollEl.querySelector('#mon-res-export')?.addEventListener('click', exportDiagnostics);
  }

  function drawSparkline() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#30d158';
    ctx.lineWidth = 2;
    ctx.beginPath();
    activitySamples.forEach((val, idx) => {
      const x = (idx / (activitySamples.length - 1)) * canvas.width;
      const y = canvas.height - (Math.min(100, Math.max(0, val)) / 100) * (canvas.height - 8) - 4;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
  }

  const offMenu = bus.on('app:menu-action', ({ appId, windowId, action }) => {
    if (appId !== 'monitor') return;
    if (windowId && winObj?.id && windowId !== winObj.id) return;
    if (action === 'toggle-low-power') toggleLowPower();
    else if (action === 'export-diag') exportDiagnostics();
  });
  appCtx?.addCleanup?.(offMenu);

  refreshQuota().then(update);
  const timer = setInterval(update, 1800);
  return () => {
    clearInterval(timer);
    offMenu();
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
