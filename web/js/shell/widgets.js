import { STORES, dbGetAll, dbPut, dbDelete, dbClear } from '../core/storage.js';
import { bus } from '../core/events.js';
import { sysState, formatFocusRemaining } from '../core/state.js';
import { wm } from '../wm/window-manager.js';
import { toDateKey } from '../apps/calendar.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { getExtensionWidgets } from '../core/extensions.js';
import { fetchWeatherForLocation, getCachedWeather, getSavedWeatherLocation, describeWmo } from '../core/weather-service.js';

import { dialogService } from '../core/dialogs.js';

export const WIDGET_TYPES = [
  { type: 'clock', label: 'Clock & Date', width: 225, height: 130 },
  { type: 'weather', label: 'Live Weather', width: 235, height: 145 },
  { type: 'recent_files', label: 'Recent Files', width: 250, height: 185 },
  { type: 'app_shortcuts', label: 'App Shortcuts', width: 250, height: 170 },
  { type: 'upcoming', label: 'Upcoming Events', width: 245, height: 170 },
  { type: 'reminders', label: 'Reminders', width: 240, height: 170 },
  { type: 'calendar', label: 'Month Calendar', width: 235, height: 215 },
  { type: 'notes', label: 'Quick Notes', width: 240, height: 170 },
  { type: 'photos', label: 'Featured Photo', width: 230, height: 170 },
  { type: 'sysinfo', label: 'System Monitor', width: 235, height: 150 },
  { type: 'transfers', label: 'File Transfers', width: 245, height: 165 },
  { type: 'storage_usage', label: 'Storage Usage', width: 245, height: 165 },
  { type: 'focus_status', label: 'Focus Session', width: 240, height: 150 },
];

export const WIDGET_STYLE_MODES = ['glass', 'solid', 'tinted'];

let widgets = [];
let layerEl = null;

export async function addWidget(type, customExtWidget = null) {
  const def = customExtWidget
    ? { type: `ext:${customExtWidget.id}`, label: customExtWidget.title || 'Extension Widget', width: 240, height: 160 }
    : WIDGET_TYPES.find((w) => w.type === type) || WIDGET_TYPES[0];
  const desk = wm.getDesktopBounds();
  const isNarrow = desk.width < 640;
  const count = widgets.length;
  const w = Math.min(def.width, desk.width - 24);
  const h = def.height;
  const x = isNarrow ? 12 : Math.max(120, desk.width - w - 24 - (count % 2) * 20);
  const y = Math.max(16, Math.min(desk.height - h - 110, 20 + (count % 3) * (h + 14)));

  const item = {
    id: `wgt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    type: def.type,
    extPayload: customExtWidget || null,
    x,
    y,
    width: w,
    height: h,
  };
  await dbPut(STORES.WIDGETS, item);
  widgets.push(item);
  renderWidgets();
}

export async function removeWidget(id) {
  await dbDelete(STORES.WIDGETS, id);
  widgets = widgets.filter((w) => w.id !== id);
  renderWidgets();
}

export async function saveDesktopLayout(name) {
  const clean = (name || '').trim();
  if (!clean) return null;
  const layout = {
    id: `lay_${Date.now().toString(36)}`,
    name: clean,
    wallpaperId: sysState.prefs.wallpaperId,
    widgets: widgets.map((w) => ({ ...w })),
    desktopIcons: (sysState.prefs.desktopIcons || []).map((d) => ({ ...d })),
    savedAt: Date.now(),
  };
  const next = [...(sysState.prefs.savedLayouts || []), layout];
  sysState.updatePref({ savedLayouts: next });
  return layout;
}

export async function applyDesktopLayout(layoutId) {
  const layout = (sysState.prefs.savedLayouts || []).find((l) => l.id === layoutId);
  if (!layout) return;
  if (layout.wallpaperId) sysState.updatePref({ wallpaperId: layout.wallpaperId, customWallpaper: null });
  if (Array.isArray(layout.desktopIcons)) {
    sysState.updatePref({ desktopIcons: layout.desktopIcons });
    bus.emit('apps:installed-changed');
  }
  await dbClear(STORES.WIDGETS);
  widgets = (layout.widgets || []).map((w) => ({ ...w }));
  for (const w of widgets) await dbPut(STORES.WIDGETS, w);
  await renderWidgets();
  sysState.showToast('Layout Applied', `Restored "${layout.name}".`);
}

export function deleteDesktopLayout(layoutId) {
  const next = (sysState.prefs.savedLayouts || []).filter((l) => l.id !== layoutId);
  sysState.updatePref({ savedLayouts: next });
}

async function renderWidgetContent(w, bodyEl) {
  const now = new Date();
  if (w.type.startsWith('ext:')) {
    const extWidgets = await getExtensionWidgets();
    const match = extWidgets.find((ew) => `ext:${ew.id}` === w.type) || w.extPayload;
    bodyEl.innerHTML = match
      ? `<div style="font-size:13px;font-weight:700;">${escapeHtml(match.headline || match.title || 'Extension')}</div>
         <div style="font-size:12px;color:var(--text-secondary);margin-top:4px;line-height:1.45;">${escapeHtml(match.body || 'Active Zenith Extension widget.')}</div>`
      : '<div style="font-size:12px;color:var(--text-muted);">Extension disabled or removed.</div>';
    bodyEl.dataset.launch = match?.launchApp || 'extensions';
    return;
  }

  if (w.type === 'clock') {
    const loc = sysState.prefs.language || undefined;
    const use24 = w.config?.hour12 === undefined ? !sysState.prefs.clock24h : Boolean(w.config.hour12);
    bodyEl.innerHTML = `
      <div style="font-size:32px; font-weight:700; letter-spacing:-0.03em; font-variant-numeric:tabular-nums;">
        ${now.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit', hour12: use24 })}
      </div>
      <div style="font-size:12px; color:var(--text-secondary); margin-top:4px;">
        ${now.toLocaleDateString(loc, { weekday: 'long', month: 'short', day: 'numeric' })}
      </div>
    `;
    bodyEl.dataset.launch = 'worldclock';
  } else if (w.type === 'recent_files') {
    const allNodes = await vfs.listAll();
    const recent = allNodes
      .filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH)
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      .slice(0, 4);
    bodyEl.innerHTML =
      recent.length === 0
        ? '<div style="font-size:12px;color:var(--text-secondary);">No files in Zenith Drive yet.</div>'
        : `<div style="display:flex;flex-direction:column;gap:4px;">
            ${recent
              .map(
                (f) => `
              <button type="button" class="widget-item-btn" data-open-node="${escapeHtml(f.id)}" style="display:flex;justify-content:space-between;align-items:center;gap:6px;width:100%;text-align:left;padding:4px 6px;border-radius:7px;border:1px solid var(--divider);background:var(--surface-input);color:var(--text-primary);cursor:pointer;font-size:11.5px;">
                <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">📄 ${escapeHtml(f.name)}</span>
                <span style="font-size:10px;color:var(--text-muted);flex-shrink:0;">Open</span>
              </button>`
              )
              .join('')}
          </div>`;
    bodyEl.dataset.launch = 'finder';
    bodyEl.querySelectorAll('[data-open-node]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        bus.emit('app:launch', { appId: 'preview', context: { nodeId: btn.dataset.openNode } });
      })
    );
  } else if (w.type === 'app_shortcuts') {
    const ids = Array.isArray(w.config?.appIds) && w.config.appIds.length
      ? w.config.appIds
      : ['finder', 'browser', 'notes', 'terminal', 'settings', 'appstore'];
    const labels = {
      finder: 'Drive',
      browser: 'Browser',
      notes: 'Notes',
      terminal: 'Terminal',
      settings: 'Settings',
      appstore: 'Store',
      mail: 'Mail',
      code: 'Studio',
      calculator: 'Calc',
      calendar: 'Calendar',
    };
    bodyEl.innerHTML = `
      <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;">
        ${ids
          .slice(0, 6)
          .map(
            (aid) => `
          <button type="button" class="widget-shortcut-chip" data-launch-app="${escapeHtml(aid)}" style="padding:6px 8px;border-radius:8px;border:1px solid var(--divider);background:var(--surface-input);color:var(--text-primary);cursor:pointer;font-size:11.5px;font-weight:600;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
            ↗ ${escapeHtml(labels[aid] || aid)}
          </button>`
          )
          .join('')}
      </div>
    `;
    bodyEl.dataset.launch = '';
    bodyEl.querySelectorAll('[data-launch-app]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        bus.emit('app:launch', { appId: btn.dataset.launchApp });
      })
    );
  } else if (w.type === 'weather') {
    const loc = getSavedWeatherLocation();
    const cached = getCachedWeather();
    const renderW = (data, errMsg = '') => {
      if (data?.current) {
        const [desc, icon] = describeWmo(data.current.weather_code);
        bodyEl.innerHTML = `
          <div style="display:flex;align-items:center;justify-content:space-between;">
            <div>
              <div style="font-size:26px;font-weight:700;">${Math.round(data.current.temperature_2m)}°C</div>
              <div style="font-size:11.5px;color:var(--text-secondary);">${escapeHtml(loc.name)} · ${escapeHtml(desc)}</div>
            </div>
            <div style="font-size:28px;">${icon}</div>
          </div>
          <div style="font-size:11px;color:var(--text-muted);margin-top:6px;">
            Wind ${Math.round(data.current.wind_speed_10m)} km/h · Humidity ${data.current.relative_humidity_2m}%
          </div>`;
      } else {
        bodyEl.innerHTML = `<div style="font-size:12px;color:var(--text-secondary);">${escapeHtml(errMsg || `Fetching weather for ${loc.name}...`)}</div>`;
      }
    };
    renderW(cached);
    bodyEl.dataset.launch = 'weather';
    if (!cached || Date.now() - cached.fetchedAt > 10 * 60 * 1000) {
      fetchWeatherForLocation(loc)
        .then((fresh) => renderW(fresh))
        .catch(() => renderW(cached, 'Offline or Open-Meteo unreachable. Click to configure.'));
    }
  } else if (w.type === 'upcoming') {
    const today = toDateKey(now);
    const all = (await dbGetAll(STORES.CALENDAR)).filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
    bodyEl.innerHTML =
      all.length === 0
        ? '<div style="font-size:12px; color:var(--text-secondary);">No upcoming events</div>'
        : all
            .slice(0, 4)
            .map(
              (c) => `
            <div style="font-size:12px; display:flex; justify-content:space-between; gap:6px; padding:3px 0; border-bottom:1px solid var(--divider);">
              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(c.title)}</span>
              <span style="color:var(--accent); font-size:11px; white-space:nowrap;">${c.date.slice(5)}</span>
            </div>`
            )
            .join('');
    bodyEl.dataset.launch = 'calendar';
  } else if (w.type === 'reminders') {
    const rems = (await dbGetAll(STORES.REMINDERS)).filter((r) => !r.completed).slice(0, 4);
    bodyEl.innerHTML =
      rems.length === 0
        ? '<div style="font-size:12px; color:var(--text-secondary);">All reminders completed</div>'
        : rems
            .map(
              (r) => `
            <div style="font-size:12px; display:flex; justify-content:space-between; gap:6px; padding:3px 0; border-bottom:1px solid var(--divider);">
              <span style="overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">○ ${escapeHtml(r.title)}</span>
              <span style="color:var(--text-muted); font-size:10.5px;">${escapeHtml(r.dueDate || '')}</span>
            </div>`
            )
            .join('');
    bodyEl.dataset.launch = 'reminders';
  } else if (w.type === 'calendar') {
    const monthLabel = now.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
    const firstDay = new Date(now.getFullYear(), now.getMonth(), 1).getDay();
    const totalDays = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const cells = [];
    for (let i = 0; i < firstDay; i++) cells.push('<span></span>');
    for (let d = 1; d <= totalDays; d++) {
      const isToday = d === now.getDate();
      cells.push(
        `<span style="text-align:center; font-size:10.5px; padding:2px; border-radius:4px; ${isToday ? 'background:var(--accent);color:#fff;font-weight:700;' : ''}">${d}</span>`
      );
    }
    bodyEl.innerHTML = `
      <div style="font-size:11.5px; font-weight:700; color:var(--accent); margin-bottom:6px;">${monthLabel}</div>
      <div style="display:grid; grid-template-columns:repeat(7,1fr); gap:2px;">${cells.join('')}</div>
    `;
    bodyEl.dataset.launch = 'calendar';
  } else if (w.type === 'notes') {
    const notes = (await dbGetAll(STORES.NOTES)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    const latest = notes[0];
    bodyEl.innerHTML = latest
      ? `<div style="font-weight:700; font-size:13px; margin-bottom:4px;">${escapeHtml(latest.title || 'Untitled Note')}</div>
         <div style="font-size:11.5px; color:var(--text-secondary); line-height:1.45; overflow:hidden;">${escapeHtml((latest.body || '').replace(/<[^>]+>/g, '').slice(0, 140))}</div>`
      : '<div style="font-size:12px; color:var(--text-secondary);">Tap to write a note</div>';
    bodyEl.dataset.launch = 'notes';
  } else if (w.type === 'photos') {
    const pics = (await vfs.listChildren(ROOT_IDS.PICTURES)).filter((p) => p.mime?.startsWith('image/'));
    const pick = pics[0];
    bodyEl.innerHTML = pick
      ? `<img src="${escapeHtml(pick.content)}" alt="${escapeHtml(pick.name)}" style="width:100%; height:100%; object-fit:cover; border-radius:8px;" />`
      : '<div style="font-size:12px; color:var(--text-secondary);">Import photos to preview here</div>';
    bodyEl.dataset.launch = 'photos';
  } else if (w.type === 'sysinfo') {
    const wins = wm.getAllWindows().length;
    bodyEl.innerHTML = `
      <div style="font-size:12px; line-height:1.6;">
        <div><strong>Workspace:</strong> ${escapeHtml(sysState.getActiveSpaceName())}</div>
        <div><strong>Open Windows:</strong> ${wins}</div>
        <div><strong>Network:</strong> ${navigator.onLine ? 'Online' : 'Offline'}</div>
        <div><strong>Display:</strong> ${window.innerWidth}×${window.innerHeight}</div>
      </div>
    `;
    bodyEl.dataset.launch = 'monitor';
  } else if (w.type === 'transfers') {
    const sessions = typeof window !== 'undefined' && window.__zenithShareEngine?.getSessions
      ? window.__zenithShareEngine.getSessions()
      : [];
    const active = sessions.filter((s) => ['waiting', 'transferring', 'offering'].includes(s.status));
    const recentDone = sessions.filter((s) => s.status === 'completed').slice(0, 2);
    const downloads = (await vfs.listChildren(ROOT_IDS.DOWNLOADS)).filter((n) => n.type === 'file').slice(0, 2);
    if (active.length) {
      bodyEl.innerHTML = active
        .slice(0, 2)
        .map(
          (s) => `
          <div style="font-size:11.5px;margin-bottom:6px;">
            <div style="display:flex;justify-content:space-between;font-weight:600;">
              <span>${s.direction === 'send' ? '↑ Sending' : '↓ Receiving'}</span>
              <span>${Math.round(s.percent || 0)}%</span>
            </div>
            <div style="height:5px;border-radius:99px;background:var(--surface-input);margin-top:3px;overflow:hidden;">
              <div style="height:100%;width:${Math.round(s.percent || 0)}%;background:var(--accent);"></div>
            </div>
          </div>`
        )
        .join('');
    } else if (recentDone.length || downloads.length) {
      bodyEl.innerHTML = `
        <div style="font-size:11px;color:var(--text-muted);margin-bottom:4px;">Idle · Recent Activity</div>
        ${recentDone.map((s) => `<div style="font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">✓ Beam Share (${s.manifest?.length || 1} file)</div>`).join('')}
        ${downloads.map((d) => `<div style="font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">⬇ ${escapeHtml(d.name)}</div>`).join('')}
      `;
    } else {
      bodyEl.innerHTML = '<div style="font-size:12px;color:var(--text-secondary);">No active transfers or downloads yet.</div>';
    }
    bodyEl.dataset.launch = 'share';
  } else if (w.type === 'storage_usage') {
    const allNodes = (await vfs.listAll()).filter((n) => n.type === 'file');
    let docsBytes = 0;
    let imgBytes = 0;
    let otherBytes = 0;
    for (const n of allNodes) {
      const sz = Number(n.size || 0);
      if (n.mime?.startsWith('image/')) imgBytes += sz;
      else if (/\.(txt|md|pdf|csv|json|html?|js|ts)$/i.test(n.name || '')) docsBytes += sz;
      else otherBytes += sz;
    }
    const totalKb = ((docsBytes + imgBytes + otherBytes) / 1024).toFixed(1);
    let quotaText = 'IndexedDB Local Drive';
    try {
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        if (est?.quota) {
          quotaText = `${((est.usage || 0) / 1048576).toFixed(1)} MB / ${Math.round(est.quota / 1048576)} MB quota`;
        }
      }
    } catch {}
    bodyEl.innerHTML = `
      <div style="font-size:12px;line-height:1.55;">
        <div style="font-weight:700;">${allNodes.length} Files · ${totalKb} KB</div>
        <div style="font-size:11px;color:var(--text-secondary);">Docs ${(docsBytes / 1024).toFixed(1)} KB · Images ${(imgBytes / 1024).toFixed(1)} KB</div>
        <div style="font-size:10.5px;color:var(--text-muted);margin-top:4px;">${escapeHtml(quotaText)}</div>
      </div>
    `;
    bodyEl.dataset.launch = 'finder';
  } else if (w.type === 'focus_status') {
    const fp = sysState.prefs.focusProfile || {};
    bodyEl.innerHTML = `
      <div style="display:flex;flex-direction:column;gap:6px;">
        <div style="font-size:12.5px;font-weight:700;">${escapeHtml(fp.name || 'Deep Work')}</div>
        <div style="font-size:11.5px;color:var(--text-secondary);">
          ${fp.active ? `Active${fp.until ? ` · ${formatFocusRemaining(fp.until)} left` : ''}` : 'Focus Mode Paused'}
        </div>
        <button type="button" class="btn ${fp.active ? 'btn-danger' : 'btn-primary'}" id="wgt-focus-btn" style="padding:3px 10px;min-height:26px;font-size:11.5px;align-self:flex-start;">
          ${fp.active ? 'Stop Focus' : 'Start 25m Focus'}
        </button>
      </div>
    `;
    bodyEl.dataset.launch = '';
    bodyEl.querySelector('#wgt-focus-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (fp.active) sysState.stopFocusMode();
      else sysState.startFocusMode({ durationMinutes: 25 });
      renderWidgets();
    });
  }
}

export async function renderWidgets() {
  if (!layerEl) return;
  const desk = wm.getDesktopBounds();
  layerEl.innerHTML = '';

  for (const w of widgets) {
    const def = WIDGET_TYPES.find((t) => t.type === w.type) || { label: w.extPayload?.title || 'Widget', width: 240, height: 155 };
    const width = Math.min(w.width || def.width, desk.width - 20);
    const height = Math.max(110, w.height || def.height);
    const x = Math.max(8, Math.min(w.x ?? 200, desk.width - width - 8));
    const y = Math.max(8, Math.min(w.y ?? 20, desk.height - height - 92));

    const el = document.createElement('div');
    const styleMode = WIDGET_STYLE_MODES.includes(w.styleMode) ? w.styleMode : 'glass';
    el.className = `desktop-widget glass-panel widget-style-${styleMode}`;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = `${width}px`;
    el.style.height = `${height}px`;

    el.innerHTML = `
      <div class="widget-head">
        <span class="widget-title">${escapeHtml(w.customTitle || def.label)}</span>
        <div style="display:flex;align-items:center;gap:4px;">
          <button class="widget-config-btn" title="Configure Widget" aria-label="Configure Widget">⚙</button>
          <button class="widget-close" title="Remove Widget" aria-label="Remove Widget">×</button>
        </div>
      </div>
      <div class="widget-body" style="cursor:pointer;"></div>
      <div class="widget-resize" title="Resize Widget"></div>
    `;

    const bodyEl = el.querySelector('.widget-body');
    await renderWidgetContent(w, bodyEl);

    bodyEl.addEventListener('click', () => {
      const appId = bodyEl.dataset.launch;
      if (appId) bus.emit('app:launch', { appId });
    });

    el.querySelector('.widget-config-btn').addEventListener('click', async (e) => {
      e.stopPropagation();
      const fields = [
        { name: 'customTitle', label: 'Widget Title', value: w.customTitle || def.label, placeholder: def.label },
        { name: 'styleMode', label: 'Surface Style (glass / solid / tinted)', value: styleMode, placeholder: 'glass' },
      ];
      if (w.type === 'app_shortcuts') {
        fields.push({
          name: 'appIds',
          label: 'App IDs (comma-separated, up to 6)',
          value: (w.config?.appIds || ['finder', 'browser', 'notes', 'terminal', 'settings', 'appstore']).join(', '),
        });
      }
      const res = await dialogService.form({
        title: `Configure ${def.label}`,
        badge: 'Desktop Widgets',
        fields,
        confirmLabel: 'Save Widget',
      });
      if (!res) return;
      const nextStyle = String(res.styleMode || 'glass').trim().toLowerCase();
      w.styleMode = WIDGET_STYLE_MODES.includes(nextStyle) ? nextStyle : 'glass';
      w.customTitle = String(res.customTitle || '').trim() || def.label;
      if (w.type === 'app_shortcuts') {
        const list = String(res.appIds || '')
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
          .slice(0, 6);
        w.config = { ...(w.config || {}), appIds: list.length ? list : ['finder', 'browser', 'notes', 'terminal'] };
      }
      await dbPut(STORES.WIDGETS, w);
      renderWidgets();
    });

    el.querySelector('.widget-close').addEventListener('click', (e) => {
      e.stopPropagation();
      removeWidget(w.id);
    });

    const head = el.querySelector('.widget-head');
    head.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button')) return;
      e.preventDefault();
      const sx = e.clientX;
      const sy = e.clientY;
      const ox = x;
      const oy = y;
      head.setPointerCapture(e.pointerId);
      const onMove = (ev) => {
        const d = wm.getDesktopBounds();
        w.x = Math.max(8, Math.min(d.width - width - 8, ox + ev.clientX - sx));
        w.y = Math.max(8, Math.min(d.height - height - 92, oy + ev.clientY - sy));
        el.style.left = `${w.x}px`;
        el.style.top = `${w.y}px`;
      };
      const onUp = () => {
        head.removeEventListener('pointermove', onMove);
        head.removeEventListener('pointerup', onUp);
        dbPut(STORES.WIDGETS, w);
      };
      head.addEventListener('pointermove', onMove);
      head.addEventListener('pointerup', onUp);
    });

    const resizer = el.querySelector('.widget-resize');
    resizer.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const sx = e.clientX;
      const sy = e.clientY;
      const ow = width;
      const oh = height;
      resizer.setPointerCapture(e.pointerId);
      const onMove = (ev) => {
        w.width = Math.max(180, Math.min(420, ow + ev.clientX - sx));
        w.height = Math.max(110, Math.min(340, oh + ev.clientY - sy));
        el.style.width = `${w.width}px`;
        el.style.height = `${w.height}px`;
      };
      const onUp = () => {
        resizer.removeEventListener('pointermove', onMove);
        resizer.removeEventListener('pointerup', onUp);
        dbPut(STORES.WIDGETS, w);
      };
      resizer.addEventListener('pointermove', onMove);
      resizer.addEventListener('pointerup', onUp);
    });

    layerEl.appendChild(el);
  }
}

export async function openWidgetStudio() {
  const overlay = document.getElementById('widget-studio-overlay');
  const body = document.getElementById('widget-studio-body');
  if (!overlay || !body) return;

  async function renderStudio() {
    const extWidgets = await getExtensionWidgets();
    const layouts = sysState.prefs.savedLayouts || [];
    body.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px;">
        <div>
          <h3 style="margin:0;">Zenith Widget Studio & Desktop Layouts</h3>
          <div style="font-size:12px;color:var(--text-secondary);">Add live desktop widgets or save & restore workspace layout presets.</div>
        </div>
        <button class="btn btn-secondary" id="ws-close">Close</button>
      </div>
      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Built-in Widgets</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;">
          ${WIDGET_TYPES.map(
            (wt) => `<button class="btn btn-secondary" data-ws-add="${wt.type}">+ ${escapeHtml(wt.label)}</button>`
          ).join('')}
        </div>
        ${
          extWidgets.length
            ? `<div style="font-weight:700;font-size:13px;margin-top:6px;">Extension Widgets</div>
               <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;">
                 ${extWidgets.map((ew, i) => `<button class="btn btn-secondary" data-ws-ext="${i}">+ ${escapeHtml(ew.title)}</button>`).join('')}
               </div>`
            : ''
        }
      </div>
      <div class="settings-group">
        <div style="font-weight:700;font-size:13px;">Saved Desktop Layout Presets</div>
        <div style="display:flex;gap:8px;">
          <input id="ws-layout-name" class="app-input" style="flex:1;" placeholder="Preset name (e.g. Coding Setup, Focus Desk)" />
          <button class="btn btn-primary" id="ws-save-layout">Save Current Layout</button>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;margin-top:4px;">
          ${
            layouts.length === 0
              ? '<div style="font-size:12px;color:var(--text-muted);">No saved desktop layout presets yet.</div>'
              : layouts
                  .map(
                    (l) => `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 10px;border-radius:10px;background:var(--surface-input);">
                  <div>
                    <div style="font-weight:600;font-size:12.5px;">${escapeHtml(l.name)}</div>
                    <div style="font-size:11px;color:var(--text-muted);">${(l.widgets || []).length} widgets · ${new Date(l.savedAt).toLocaleDateString()}</div>
                  </div>
                  <div style="display:flex;gap:6px;">
                    <button class="btn btn-primary" data-ws-apply="${l.id}">Apply</button>
                    <button class="btn btn-danger" data-ws-del="${l.id}">Delete</button>
                  </div>
                </div>`
                  )
                  .join('')
          }
        </div>
      </div>
    `;
    body.querySelector('#ws-close').addEventListener('click', () => overlay.classList.add('hidden'));
    body.querySelectorAll('[data-ws-add]').forEach((b) =>
      b.addEventListener('click', async () => {
        await addWidget(b.dataset.wsAdd);
        sysState.showToast('Widget Added', `Added widget to your desktop.`);
      })
    );
    body.querySelectorAll('[data-ws-ext]').forEach((b) =>
      b.addEventListener('click', async () => {
        const ew = extWidgets[Number(b.dataset.wsExt)];
        if (ew) await addWidget(null, ew);
      })
    );
    body.querySelector('#ws-save-layout').addEventListener('click', async () => {
      const name = body.querySelector('#ws-layout-name').value.trim() || `Layout ${layouts.length + 1}`;
      await saveDesktopLayout(name);
      renderStudio();
    });
    body.querySelectorAll('[data-ws-apply]').forEach((b) =>
      b.addEventListener('click', () => applyDesktopLayout(b.dataset.wsApply))
    );
    body.querySelectorAll('[data-ws-del]').forEach((b) =>
      b.addEventListener('click', () => {
        deleteDesktopLayout(b.dataset.wsDel);
        renderStudio();
      })
    );
  }

  await renderStudio();
  overlay.classList.remove('hidden');
  overlay.onclick = (e) => {
    if (e.target === overlay) overlay.classList.add('hidden');
  };
}

export async function ensureStarterWidgets(selectedTypes = []) {
  if (!Array.isArray(selectedTypes) || selectedTypes.length === 0) return 0;
  let added = 0;
  const existingTypes = new Set(widgets.map((w) => w.type));
  for (const t of selectedTypes) {
    if (!WIDGET_TYPES.some((def) => def.type === t)) continue;
    if (!existingTypes.has(t)) {
      await addWidget(t);
      existingTypes.add(t);
      added += 1;
    }
  }
  return added;
}

export async function initWidgets() {
  layerEl = document.getElementById('desktop-widgets');
  if (!layerEl) return;
  widgets = await dbGetAll(STORES.WIDGETS);
  if (widgets.length === 0) {
    const desk = wm.getDesktopBounds();
    const rx = desk.width < 640 ? 12 : Math.max(160, desk.width - 260);
    const seed = [
      { id: 'wgt_seed_clock', type: 'clock', x: rx, y: 20, width: 230, height: 125 },
      { id: 'wgt_seed_upcoming', type: 'upcoming', x: rx, y: 160, width: 235, height: 165 },
    ];
    for (const s of seed) await dbPut(STORES.WIDGETS, s);
    widgets = seed;
  }
  await renderWidgets();

  setInterval(renderWidgets, 30000);
  bus.on('notes:changed', renderWidgets);
  bus.on('calendar:changed', renderWidgets);
  bus.on('reminders:changed', renderWidgets);
  bus.on('fs:changed', renderWidgets);
  bus.on('wm:changed', renderWidgets);
  bus.on('prefs:changed', renderWidgets);
  bus.on('extensions:changed', renderWidgets);
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
