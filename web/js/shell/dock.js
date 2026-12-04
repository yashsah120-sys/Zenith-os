import { APP_ICONS } from '../core/icons.js';
import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { getAvailableApps } from '../apps/registry.js';
import { wm } from '../wm/window-manager.js';
import { vfs, ROOT_IDS } from '../core/fs.js';

export function initDock({ toggleOverlay }) {
  const dockEl = document.getElementById('dock');
  const ctxEl = document.getElementById('context-menu');
  let tooltipEl = null;

  function showTooltip(text, target) {
    if (!tooltipEl) {
      tooltipEl = document.createElement('div');
      tooltipEl.className = 'dock-tooltip';
      document.body.appendChild(tooltipEl);
    }
    const rect = target.getBoundingClientRect();
    const dockPos = window.innerWidth < 720 ? 'bottom' : sysState.prefs.dockPosition || 'bottom';
    tooltipEl.textContent = text;
    if (dockPos === 'left') {
      tooltipEl.style.left = `${rect.right + 10}px`;
      tooltipEl.style.top = `${rect.top + rect.height / 2}px`;
      tooltipEl.style.transform = 'translate(0, -50%)';
    } else if (dockPos === 'right') {
      tooltipEl.style.left = `${rect.left - 10}px`;
      tooltipEl.style.top = `${rect.top + rect.height / 2}px`;
      tooltipEl.style.transform = 'translate(-100%, -50%)';
    } else {
      tooltipEl.style.left = `${rect.left + rect.width / 2}px`;
      tooltipEl.style.top = `${rect.top - 10}px`;
      tooltipEl.style.transform = 'translate(-50%, -100%)';
    }
    tooltipEl.classList.remove('hidden');
  }

  function hideTooltip() {
    if (tooltipEl) tooltipEl.classList.add('hidden');
  }

  function resolveLaunchContextForDrop(appId, node) {
    if (!node) return {};
    if (appId === 'browser') return { htmlPreviewNodeId: node.id };
    if (appId === 'settings' && String(node.mime || '').startsWith('image/')) {
      return { tab: 'wallpaper', wallpaperNodeId: node.id };
    }
    if (appId === 'mail' || appId === 'whatsapp') return { attachNodeId: node.id };
    if (node.type === 'folder') return { folderId: node.id };
    return { nodeId: node.id };
  }

  function showDockContext(e, app, pinnedSet, runningWins) {
    e.preventDefault();
    e.stopPropagation();
    hideTooltip();
    const isPinned = pinnedSet.has(app.id);
    const items = [
      { label: `Open ${app.name}`, fn: () => bus.emit('app:launch', { appId: app.id }) },
      {
        label: isPinned ? 'Remove from Dock' : 'Keep in Dock',
        fn: () => {
          const cur = [...(sysState.prefs.pinnedDockIds || [])];
          const next = isPinned ? cur.filter((id) => id !== app.id) : [...cur, app.id];
          sysState.updatePref({ pinnedDockIds: next });
        },
      },
    ];
    if (runningWins.length) {
      items.push({ divider: true });
      runningWins.slice(0, 4).forEach((w, idx) => {
        items.push({
          label: `${w.minimized ? 'Restore' : 'Focus'}: ${w.title || app.name}${runningWins.length > 1 ? ` (${idx + 1})` : ''}`,
          fn: () => (w.minimized ? wm.restore(w.id) : wm.focus(w.id)),
        });
      });
      items.push({
        label: runningWins.every((w) => w.minimized) ? 'Restore All Windows' : 'Minimize All Windows',
        fn: () => {
          runningWins.forEach((w) => (w.minimized ? wm.restore(w.id) : wm.minimize(w.id)));
        },
      });
      items.push({
        label: 'Quit Application',
        fn: () => runningWins.forEach((w) => wm.close(w.id)),
      });
    }
    ctxEl.innerHTML = items
      .map((a, i) => (a.divider ? '<div class="menu-divider"></div>' : `<button class="menu-item" data-didx="${i}"><span>${escapeHtml(a.label)}</span></button>`))
      .join('');
    ctxEl.style.left = `${Math.min(window.innerWidth - 220, e.clientX)}px`;
    ctxEl.style.top = `${Math.max(40, e.clientY - 120)}px`;
    ctxEl.classList.remove('hidden');
    ctxEl.querySelectorAll('.menu-item').forEach((b) =>
      b.addEventListener('click', () => {
        ctxEl.classList.add('hidden');
        items[Number(b.dataset.didx)]?.fn();
      })
    );
  }

  async function render() {
    const apps = await getAvailableApps();
    const appMap = new Map(apps.map((a) => [a.id, a]));
    const runningMap = wm.getRunningApps();
    const pinnedIds = sysState.prefs.pinnedDockIds || apps.filter((a) => a.dockPinned).map((a) => a.id);
    const pinnedSet = new Set(pinnedIds);

    const dockApps = [];
    for (const id of pinnedIds) {
      if (appMap.has(id)) dockApps.push(appMap.get(id));
    }
    for (const app of apps) {
      if (!pinnedSet.has(app.id) && runningMap.has(app.id)) dockApps.push(app);
    }

    const trashItems = await vfs.listChildren(ROOT_IDS.TRASH);
    const trashCount = trashItems.length;

    dockEl.innerHTML = `
      <button class="dock-item" data-special="launchpad" aria-label="Launchpad" data-label="Launchpad">
        ${APP_ICONS.launchpad}
      </button>
      <button class="dock-item" data-special="mission-control" aria-label="Mission Control" data-label="Mission Control (F3)">
        <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="4" y="4" width="56" height="56" rx="15" fill="#1e293b"/>
          <rect x="4.5" y="4.5" width="55" height="55" rx="14.5" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>
          <rect x="13" y="15" width="18" height="14" rx="4" fill="#38bdf8"/>
          <rect x="35" y="17" width="16" height="12" rx="4" fill="#818cf8"/>
          <rect x="17" y="34" width="28" height="15" rx="4" fill="#e2e8f0"/>
        </svg>
      </button>
      <div class="dock-divider"></div>
      ${dockApps
        .map((app) => {
          const isRunning = runningMap.has(app.id);
          const wins = isRunning ? wm.getAllWindows().filter((w) => w.appId === app.id) : [];
          const allMinimized = isRunning && wins.length > 0 && wins.every((w) => w.minimized);
          const isPinned = pinnedSet.has(app.id);
          const tip = isRunning ? `${app.name}${allMinimized ? ' · Minimized' : ' · Running'}` : app.name;
          return `
            <button class="dock-item" ${isPinned ? 'draggable="true"' : ''} data-app-id="${app.id}" aria-label="${escapeHtml(tip)}" data-label="${escapeHtml(tip)}">
              ${app.icon}
              ${isRunning ? `<span class="dock-indicator${allMinimized ? ' minimized' : ''}"></span>` : ''}
            </button>`;
        })
        .join('')}
      <div class="dock-divider"></div>
      <button class="dock-item" data-special="trash" aria-label="Trash" data-label="Trash (${trashCount})">
        ${APP_ICONS.trash}
        ${trashCount > 0 ? `<span class="dock-badge">${trashCount}</span>` : ''}
      </button>
    `;

    dockEl.querySelectorAll('.dock-item').forEach((btn) => {
      btn.addEventListener('pointerenter', () => {
        if (window.matchMedia('(hover: hover)').matches) {
          showTooltip(btn.dataset.label, btn);
        }
      });
      btn.addEventListener('pointerleave', hideTooltip);

      const appId = btn.dataset.appId;
      if (appId && pinnedSet.has(appId)) {
        btn.addEventListener('dragstart', (e) => {
          hideTooltip();
          e.dataTransfer?.setData('application/x-zenith-dock-pin', appId);
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        });
      }

      if (appId || btn.dataset.special === 'trash') {
        btn.addEventListener('dragover', (e) => {
          const types = [...(e.dataTransfer?.types || [])];
          if (
            types.includes('text/zenith-node') ||
            (appId && pinnedSet.has(appId) && types.includes('application/x-zenith-dock-pin'))
          ) {
            e.preventDefault();
            btn.classList.add('drag-over');
          }
        });
        btn.addEventListener('dragleave', () => btn.classList.remove('drag-over'));
        btn.addEventListener('drop', async (e) => {
          btn.classList.remove('drag-over');
          const draggedPin = e.dataTransfer?.getData('application/x-zenith-dock-pin');
          if (draggedPin && appId && draggedPin !== appId && pinnedSet.has(appId)) {
            e.preventDefault();
            const cur = [...(sysState.prefs.pinnedDockIds || pinnedIds)];
            const fromIdx = cur.indexOf(draggedPin);
            const toIdx = cur.indexOf(appId);
            if (fromIdx !== -1 && toIdx !== -1) {
              cur.splice(fromIdx, 1);
              cur.splice(toIdx, 0, draggedPin);
              sysState.updatePref({ pinnedDockIds: cur });
            }
            return;
          }

          const rawNode = e.dataTransfer?.getData('text/zenith-node');
          if (!rawNode) return;
          e.preventDefault();
          let nodeId = rawNode;
          try {
            const parsed = JSON.parse(rawNode);
            if (parsed?.id) nodeId = parsed.id;
          } catch {}
          if (!nodeId) return;

          if (btn.dataset.special === 'trash') {
            await vfs.deleteNode(nodeId, false);
            sysState.showToast('Trash', 'Moved item to Trash.');
            return;
          }

          if (appId) {
            const node = await vfs.getNode(nodeId);
            bus.emit('app:launch', { appId, context: resolveLaunchContextForDrop(appId, node) });
          }
        });
      }

      btn.addEventListener('contextmenu', (e) => {
        const aid = btn.dataset.appId;
        if (!aid) return;
        const app = appMap.get(aid);
        if (!app) return;
        const wins = wm.getAllWindows().filter((w) => w.appId === aid);
        showDockContext(e, app, pinnedSet, wins);
      });

      btn.addEventListener('click', () => {
        hideTooltip();
        btn.classList.add('bouncing');
        setTimeout(() => btn.classList.remove('bouncing'), 550);

        if (btn.dataset.special === 'launchpad') {
          toggleOverlay('launchpad');
          return;
        }
        if (btn.dataset.special === 'mission-control') {
          toggleOverlay('mission-control');
          return;
        }
        if (btn.dataset.special === 'trash') {
          bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.TRASH } });
          return;
        }
        const aid = btn.dataset.appId;
        const wins = wm.getAllWindows().filter((w) => w.appId === aid);
        const minimized = wins.find((w) => w.minimized);
        if (minimized) {
          wm.restore(minimized.id);
        } else {
          bus.emit('app:launch', { appId: aid });
        }
      });
    });
  }

  bus.on('wm:changed', render);
  bus.on('apps:installed-changed', render);
  bus.on('prefs:changed', render);
  bus.on('fs:changed', render);
  render();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
