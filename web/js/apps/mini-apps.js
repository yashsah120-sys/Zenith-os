import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { prefsStorage } from '../core/storage.js';
import { bus } from '../core/events.js';
import { pickFromApp, openHandoffSheet, setWallpaperFromImage } from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';

export function mountSketchpad(container, winObj, launchContext) {
  winObj.setTitle('Paint Studio');
  let tool = 'pen'; // pen | line | rect | circle | eraser
  let color = '#0a84ff';
  let brush = 4;
  let drawing = false;
  let startPos = null;
  let snapshot = null;
  let pendingImageSrc = launchContext?.imageSrc || null;
  let pendingNodeId = launchContext?.nodeId || null;
  let activeSourceNodeId = launchContext?.nodeId || null;
  const undoStack = [];

  container.innerHTML = `
    <div class="app-main" style="height:100%;">
      <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
        <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
          ${['pen', 'line', 'rect', 'circle', 'eraser']
            .map(
              (t) =>
                `<button class="btn ${t === tool ? 'btn-primary' : 'btn-secondary'} pt-tool" data-tool="${t}" style="text-transform:capitalize;">${t}</button>`
            )
            .join('')}
          <input type="color" id="sk-color" value="${color}" title="Stroke Color" />
          <input type="range" id="sk-size" min="2" max="28" value="${brush}" style="width:76px;" title="Brush Size" />
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-secondary" id="sk-load-photo">Load Photo...</button>
          <button class="btn btn-secondary" id="sk-undo">Undo</button>
          <button class="btn btn-secondary" id="sk-clear">Clear</button>
          <button class="btn btn-secondary" id="sk-wall">Set Wallpaper</button>
          <button class="btn btn-secondary" id="sk-share">Send To...</button>
          ${activeSourceNodeId ? '<button class="btn btn-secondary" id="sk-save-orig" title="Update original VFS file">Save Changes</button>' : ''}
          <button class="btn btn-primary" id="sk-save">Save Copy</button>
        </div>
      </div>
      <div style="flex:1; position:relative; background:#ffffff;">
        <canvas id="sk-canvas" style="width:100%; height:100%; display:block; touch-action:none;"></canvas>
      </div>
    </div>
  `;

  const canvas = container.querySelector('#sk-canvas');
  const ctx = canvas.getContext('2d');

  function pushUndo() {
    if (canvas.width <= 0 || canvas.height <= 0) return;
    undoStack.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    if (undoStack.length > 20) undoStack.shift();
  }

  function drawImageFit(src) {
    if (!src) return;
    const img = new Image();
    img.onload = () => {
      pushUndo();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const scale = Math.min(canvas.width / img.width, canvas.height / img.height);
      const w = img.width * scale;
      const h = img.height * scale;
      ctx.drawImage(img, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    };
    img.src = src;
  }

  async function applyContext(ctxObj) {
    if (!ctxObj) return;
    if (ctxObj.imageSrc) {
      pendingImageSrc = ctxObj.imageSrc;
      if (ctxObj.nodeId) activeSourceNodeId = ctxObj.nodeId;
      if (canvas.width > 0) drawImageFit(pendingImageSrc);
    } else if (ctxObj.nodeId) {
      pendingNodeId = ctxObj.nodeId;
      activeSourceNodeId = ctxObj.nodeId;
      const n = await vfs.getNode(ctxObj.nodeId);
      if (n?.content) {
        pendingImageSrc = n.content;
        if (canvas.width > 0) drawImageFit(pendingImageSrc);
      }
    }
  }

  function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const prev = canvas.width > 0 ? canvas.toDataURL() : null;
    canvas.width = Math.max(300, Math.floor(rect.width));
    canvas.height = Math.max(200, Math.floor(rect.height));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (pendingImageSrc) {
      const src = pendingImageSrc;
      pendingImageSrc = null;
      drawImageFit(src);
    } else if (prev) {
      const img = new Image();
      img.onload = () => ctx.drawImage(img, 0, 0);
      img.src = prev;
    }
  }
  setTimeout(async () => {
    if (!pendingImageSrc && pendingNodeId) {
      const n = await vfs.getNode(pendingNodeId);
      if (n?.content) pendingImageSrc = n.content;
    }
    resizeCanvas();
  }, 25);

  container.querySelectorAll('.pt-tool').forEach((b) =>
    b.addEventListener('click', () => {
      tool = b.dataset.tool;
      container.querySelectorAll('.pt-tool').forEach((x) => {
        x.classList.toggle('btn-primary', x.dataset.tool === tool);
        x.classList.toggle('btn-secondary', x.dataset.tool !== tool);
      });
    })
  );
  container.querySelector('#sk-color').addEventListener('input', (e) => (color = e.target.value));
  container.querySelector('#sk-size').addEventListener('input', (e) => (brush = Number(e.target.value)));
  container.querySelector('#sk-load-photo').addEventListener('click', async () => {
    const picked = await pickFromApp('photo', { title: 'Load Photo onto Canvas' });
    if (picked?.src) drawImageFit(picked.src);
  });
  container.querySelector('#sk-undo').addEventListener('click', () => {
    const prev = undoStack.pop();
    if (prev) ctx.putImageData(prev, 0, 0);
  });
  container.querySelector('#sk-clear').addEventListener('click', () => {
    pushUndo();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  });
  container.querySelector('#sk-wall').addEventListener('click', async () => {
    const png = canvas.toDataURL('image/png');
    const fname = `Paint_${Date.now().toString(36)}.png`;
    const created = await vfs.createFile(ROOT_IDS.PICTURES, fname, png, 'image/png');
    await setWallpaperFromImage({ src: png, name: fname, nodeId: created.id, sourceApp: 'sketchpad' });
  });
  container.querySelector('#sk-share').addEventListener('click', () => {
    openHandoffSheet({ sourceApp: 'sketchpad', nodeId: activeSourceNodeId, title: 'Paint Studio Artwork', imageSrc: canvas.toDataURL('image/png') });
  });
  container.querySelector('#sk-save-orig')?.addEventListener('click', async () => {
    if (!activeSourceNodeId) return;
    const png = canvas.toDataURL('image/png');
    await vfs.updateFile(activeSourceNodeId, { content: png, mime: 'image/png' });
    sysState.showToast('Paint Studio', 'Saved changes back to the original image file.');
    sysState.pushNotification('Paint Studio', 'Updated original image in Files.', { appId: 'photos', context: { nodeId: activeSourceNodeId } });
  });
  container.querySelector('#sk-save').addEventListener('click', async () => {
    const fname = `Paint_${Date.now().toString(36)}.png`;
    const created = await vfs.createFile(ROOT_IDS.PICTURES, fname, canvas.toDataURL('image/png'), 'image/png');
    sysState.pushNotification('Paint Studio', `Saved "${fname}" to Pictures.`, { appId: 'photos', context: { nodeId: created.id } });
  });

  function pos(e) {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  canvas.addEventListener('pointerdown', (e) => {
    pushUndo();
    drawing = true;
    canvas.setPointerCapture(e.pointerId);
    startPos = pos(e);
    if (tool === 'pen' || tool === 'eraser') {
      ctx.beginPath();
      ctx.moveTo(startPos.x, startPos.y);
    } else {
      snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
    }
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!drawing || !startPos) return;
    const p = pos(e);
    ctx.strokeStyle = tool === 'eraser' ? '#ffffff' : color;
    ctx.lineWidth = tool === 'eraser' ? brush * 2.2 : brush;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (tool === 'pen' || tool === 'eraser') {
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (snapshot) {
      ctx.putImageData(snapshot, 0, 0);
      ctx.beginPath();
      if (tool === 'line') {
        ctx.moveTo(startPos.x, startPos.y);
        ctx.lineTo(p.x, p.y);
      } else if (tool === 'rect') {
        ctx.rect(startPos.x, startPos.y, p.x - startPos.x, p.y - startPos.y);
      } else if (tool === 'circle') {
        const r = Math.hypot(p.x - startPos.x, p.y - startPos.y);
        ctx.arc(startPos.x, startPos.y, r, 0, Math.PI * 2);
      }
      ctx.stroke();
    }
  });
  const endDraw = () => {
    drawing = false;
    snapshot = null;
  };
  canvas.addEventListener('pointerup', endDraw);
  canvas.addEventListener('pointercancel', endDraw);

  return {
    onContext: (ctxObj) => applyContext(ctxObj),
    onGetHandoff: () => ({ sourceApp: 'sketchpad', title: 'Paint Studio Artwork', imageSrc: canvas.toDataURL('image/png') }),
  };
}

export function mountFocusTimer(container, winObj) {
  winObj.setTitle('Focus Timer');
  let seconds = 25 * 60;
  let running = false;
  let interval = null;

  function render() {
    const m = String(Math.floor(seconds / 60)).padStart(2, '0');
    const s = String(seconds % 60).padStart(2, '0');
    const fp = sysState.prefs.focusProfile || {};
    const focusOn = Boolean(fp.active);
    container.innerHTML = `
      <div style="flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:18px; padding:24px;">
        <div style="font-size:13px; color:var(--text-secondary); font-weight:600; text-transform:uppercase;">Pomodoro Focus</div>
        <div style="font-size:64px; font-weight:700; font-variant-numeric:tabular-nums;">${m}:${s}</div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
          <button class="btn btn-primary" id="ft-toggle">${running ? 'Pause' : 'Start'}</button>
          <button class="btn btn-secondary" id="ft-reset">Reset 25m</button>
          <button class="btn btn-secondary" id="ft-short">Break 5m</button>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center; margin-top:8px;">
          <button class="btn ${focusOn ? 'btn-danger' : 'btn-secondary'}" id="ft-os-focus">${focusOn ? `OS Focus On (${fp.name || 'Deep Work'}) · Stop` : `Enable OS Focus (${Math.max(1, Math.ceil(seconds / 60))}m)`}</button>
          <button class="btn btn-secondary" id="ft-music">Focus Music</button>
          <button class="btn btn-secondary" id="ft-reminders">Reminders</button>
          <button class="btn btn-secondary" id="ft-kanban">Kanban</button>
        </div>
      </div>
    `;
    container.querySelector('#ft-toggle').addEventListener('click', () => {
      running = !running;
      if (running) {
        interval = setInterval(() => {
          if (seconds > 0) {
            seconds -= 1;
            render();
          } else {
            running = false;
            clearInterval(interval);
            sysState.pushNotification('Focus Timer', 'Focus session complete!', { appId: 'focus' });
            render();
          }
        }, 1000);
      } else {
        clearInterval(interval);
      }
      render();
    });
    container.querySelector('#ft-reset').addEventListener('click', () => {
      running = false;
      clearInterval(interval);
      seconds = 25 * 60;
      render();
    });
    container.querySelector('#ft-short').addEventListener('click', () => {
      running = false;
      clearInterval(interval);
      seconds = 5 * 60;
      render();
    });
    container.querySelector('#ft-os-focus').addEventListener('click', () => {
      if (focusOn) {
        sysState.stopFocusMode();
      } else {
        sysState.startFocusMode({
          name: 'Work Focus',
          durationMinutes: Math.max(1, Math.ceil(seconds / 60)),
        });
      }
      render();
    });
    container.querySelector('#ft-music').addEventListener('click', () => bus.emit('app:launch', { appId: 'music' }));
    container.querySelector('#ft-reminders').addEventListener('click', () => bus.emit('app:launch', { appId: 'reminders' }));
    container.querySelector('#ft-kanban').addEventListener('click', () => bus.emit('app:launch', { appId: 'kanban' }));
  }

  const offPrefs = bus.on('prefs:changed', render);
  render();
  return {
    cleanup: () => {
      clearInterval(interval);
      offPrefs();
    },
    onGetHandoff: () => ({ sourceApp: 'focus', title: 'Focus Session', text: `${Math.floor(seconds / 60)}m focus sprint` }),
  };
}

export function mountWorldClock(container, winObj) {
  winObj.setTitle('World Clock');
  let activeTab = 'world'; // world | timer | stopwatch | alarms
  const zones = [
    { city: 'Cupertino / SF', query: 'San Francisco', tz: 'America/Los_Angeles' },
    { city: 'New York', query: 'New York', tz: 'America/New_York' },
    { city: 'London', query: 'London', tz: 'Europe/London' },
    { city: 'Tokyo', query: 'Tokyo', tz: 'Asia/Tokyo' },
    { city: 'Sydney', query: 'Sydney', tz: 'Australia/Sydney' },
  ];
  let timerSec = 300;
  let timerRunning = false;
  let swMs = 0;
  let swRunning = false;
  let swLast = 0;
  let laps = [];
  let alarms = prefsStorage.get('zenith_alarms_v1', [{ id: 'al_1', time: '09:00', label: 'Daily Standup', enabled: false }]);
  let lastAlarmMinute = '';

  const tick = setInterval(() => {
    const now = new Date();
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (hhmm !== lastAlarmMinute) {
      lastAlarmMinute = hhmm;
      for (const a of alarms) {
        if (a.enabled && a.time === hhmm) {
          sysState.pushNotification('World Clock Alarm', `${a.label || 'Alarm'} (${a.time})`, { appId: 'worldclock' });
        }
      }
    }
    if (timerRunning && timerSec > 0) {
      timerSec -= 1;
      if (timerSec === 0) {
        timerRunning = false;
        sysState.pushNotification('World Clock Timer', 'Countdown timer finished!', { appId: 'worldclock' });
      }
    }
    if (swRunning) {
      const t = performance.now();
      swMs += t - swLast;
      swLast = t;
    }
    updateClockValues();
  }, 100);

  function fmtDur(s) {
    const m = Math.floor(s / 60);
    const sec = s % 60;
    return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  }

  function fmtSw(ms) {
    const totalCs = Math.floor(ms / 10);
    const cs = totalCs % 100;
    const totalSec = Math.floor(totalCs / 100);
    const sec = totalSec % 60;
    const min = Math.floor(totalSec / 60);
    return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
  }

  function updateClockValues() {
    if (activeTab === 'world') {
      const now = new Date();
      container.querySelectorAll('[data-tz]').forEach((el) => {
        el.textContent = now.toLocaleTimeString([], { timeZone: el.dataset.tz, hour: '2-digit', minute: '2-digit', second: '2-digit' });
      });
    } else if (activeTab === 'timer') {
      const el = container.querySelector('#zc-timer-disp');
      if (el) el.textContent = fmtDur(timerSec);
    } else if (activeTab === 'stopwatch') {
      const el = container.querySelector('#zc-sw-disp');
      if (el) el.textContent = fmtSw(swMs);
    }
  }

  function render() {
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:center; gap:6px;">
          ${[
            ['world', 'World Clock'],
            ['timer', 'Timer'],
            ['stopwatch', 'Stopwatch'],
            ['alarms', 'Alarms'],
          ]
            .map(([id, label]) => `<button class="btn ${activeTab === id ? 'btn-primary' : 'btn-secondary'} zc-tab" data-tab="${id}">${label}</button>`)
            .join('')}
        </div>
        <div class="app-scroll" id="zc-body"></div>
      </div>
    `;
    container.querySelectorAll('.zc-tab').forEach((b) =>
      b.addEventListener('click', () => {
        activeTab = b.dataset.tab;
        render();
      })
    );

    const body = container.querySelector('#zc-body');
    const now = new Date();
    if (activeTab === 'world') {
      body.innerHTML = zones
        .map(
          (z) => `
          <div style="display:flex; justify-content:space-between; align-items:center; padding:12px 14px; border-bottom:1px solid var(--divider); gap:8px;">
            <div>
              <div style="font-weight:700; font-size:15px;">${z.city}</div>
              <div style="font-size:12px; color:var(--text-secondary);">${z.tz}</div>
              <div style="display:flex; gap:4px; margin-top:4px;">
                <button class="btn btn-secondary zc-weather" data-q="${escapeHtml(z.query)}" style="min-height:22px;padding:1px 7px;font-size:11px;">Weather</button>
                <button class="btn btn-secondary zc-map" data-q="${escapeHtml(z.query)}" style="min-height:22px;padding:1px 7px;font-size:11px;">Maps</button>
              </div>
            </div>
            <div data-tz="${z.tz}" style="font-size:22px; font-weight:600; font-variant-numeric:tabular-nums;">
              ${now.toLocaleTimeString([], { timeZone: z.tz, hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
          </div>`
        )
        .join('');
      body.querySelectorAll('.zc-weather').forEach((b) =>
        b.addEventListener('click', () => bus.emit('app:launch', { appId: 'weather', context: { city: b.dataset.q } }))
      );
      body.querySelectorAll('.zc-map').forEach((b) =>
        b.addEventListener('click', () => bus.emit('app:launch', { appId: 'maps', context: { query: b.dataset.q } }))
      );
    } else if (activeTab === 'timer') {
      body.innerHTML = `
        <div style="display:flex; flex-direction:column; align-items:center; gap:16px; padding:20px;">
          <div id="zc-timer-disp" style="font-size:52px; font-weight:700; font-variant-numeric:tabular-nums;">${fmtDur(timerSec)}</div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button class="btn btn-primary" id="zc-tm-toggle">${timerRunning ? 'Pause' : 'Start'}</button>
            <button class="btn btn-secondary" id="zc-tm-reset">Reset 5m</button>
            <button class="btn btn-secondary" id="zc-tm-min">+1 min</button>
          </div>
        </div>`;
      body.querySelector('#zc-tm-toggle').addEventListener('click', () => {
        timerRunning = !timerRunning;
        render();
      });
      body.querySelector('#zc-tm-reset').addEventListener('click', () => {
        timerRunning = false;
        timerSec = 300;
        render();
      });
      body.querySelector('#zc-tm-min').addEventListener('click', () => {
        timerSec += 60;
        render();
      });
    } else if (activeTab === 'stopwatch') {
      body.innerHTML = `
        <div style="display:flex; flex-direction:column; align-items:center; gap:14px; padding:16px;">
          <div id="zc-sw-disp" style="font-size:48px; font-weight:700; font-variant-numeric:tabular-nums;">${fmtSw(swMs)}</div>
          <div style="display:flex; gap:8px;">
            <button class="btn btn-primary" id="zc-sw-toggle">${swRunning ? 'Stop' : 'Start'}</button>
            <button class="btn btn-secondary" id="zc-sw-lap">Lap</button>
            <button class="btn btn-secondary" id="zc-sw-reset">Reset</button>
          </div>
          <div style="width:100%; max-width:300px; font-size:12.5px;">
            ${laps.map((l, i) => `<div style="display:flex; justify-content:space-between; padding:4px 0; border-bottom:1px solid var(--divider);"><span>Lap ${i + 1}</span><span>${fmtSw(l)}</span></div>`).join('')}
          </div>
        </div>`;
      body.querySelector('#zc-sw-toggle').addEventListener('click', () => {
        swRunning = !swRunning;
        if (swRunning) swLast = performance.now();
        render();
      });
      body.querySelector('#zc-sw-lap').addEventListener('click', () => {
        laps.unshift(swMs);
        render();
      });
      body.querySelector('#zc-sw-reset').addEventListener('click', () => {
        swRunning = false;
        swMs = 0;
        laps = [];
        render();
      });
    } else {
      body.innerHTML = `
        <div style="display:flex; flex-direction:column; gap:10px;">
          <div style="display:flex; gap:6px;">
            <input type="time" class="app-input" id="zc-al-time" value="08:30" />
            <input class="app-input" id="zc-al-label" placeholder="Alarm label..." style="flex:1;" />
            <button class="btn btn-primary" id="zc-al-add">+ Add</button>
          </div>
          <div style="font-size:11.5px; color:var(--text-secondary);">Session alarms alert via Notification Center while Zenith OS is open.</div>
          ${alarms
            .map(
              (a, i) => `
            <div class="settings-row" style="padding:8px 10px; border:1px solid var(--divider); border-radius:10px;">
              <div>
                <strong style="font-size:16px;">${escapeHtml(a.time)}</strong>
                <span style="font-size:12.5px; color:var(--text-secondary); margin-left:8px;">${escapeHtml(a.label || 'Alarm')}</span>
              </div>
              <div style="display:flex; gap:8px; align-items:center;">
                <input type="checkbox" class="zc-al-tog" data-i="${i}" ${a.enabled ? 'checked' : ''} />
                <button class="btn btn-danger zc-al-del" data-i="${i}" style="padding:2px 8px; min-height:24px;">×</button>
              </div>
            </div>`
            )
            .join('')}
        </div>`;
      body.querySelector('#zc-al-add').addEventListener('click', () => {
        alarms.push({
          id: `al_${Date.now()}`,
          time: body.querySelector('#zc-al-time').value || '08:30',
          label: body.querySelector('#zc-al-label').value.trim() || 'Alarm',
          enabled: true,
        });
        prefsStorage.set('zenith_alarms_v1', alarms);
        render();
      });
      body.querySelectorAll('.zc-al-tog').forEach((cb) =>
        cb.addEventListener('change', () => {
          alarms[Number(cb.dataset.i)].enabled = cb.checked;
          prefsStorage.set('zenith_alarms_v1', alarms);
        })
      );
      body.querySelectorAll('.zc-al-del').forEach((b) =>
        b.addEventListener('click', () => {
          alarms.splice(Number(b.dataset.i), 1);
          prefsStorage.set('zenith_alarms_v1', alarms);
          render();
        })
      );
    }
  }
  render();
  return {
    cleanup: () => clearInterval(tick),
    onGetHandoff: () => ({
      sourceApp: 'worldclock',
      title: 'World Clock Snapshot',
      text: zones.map((z) => `${z.city}: ${new Date().toLocaleTimeString([], { timeZone: z.tz, hour: '2-digit', minute: '2-digit' })}`).join('\n'),
    }),
  };
}

export function mountUnitConverter(container, winObj, launchContext) {
  winObj.setTitle('Unit Converter');
  const categories = {
    Length: { m: 1, km: 1000, cm: 0.01, mi: 1609.344, ft: 0.3048, in: 0.0254 },
    Weight: { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.0283495 },
    Data: { MB: 1, KB: 1 / 1024, GB: 1024, TB: 1048576 },
  };
  let cat = 'Length';
  let val = Number.isFinite(Number(launchContext?.value)) ? Number(launchContext.value) : 10;
  let fromU = 'km';
  let toU = 'mi';

  function currentResult() {
    const units = Object.keys(categories[cat]);
    if (!units.includes(fromU)) fromU = units[0];
    if (!units.includes(toU)) toU = units[1] || units[0];
    const res = (val * categories[cat][fromU]) / categories[cat][toU];
    return Number.isFinite(res) ? Number(res.toPrecision(8)) : 0;
  }

  function render() {
    const units = Object.keys(categories[cat]);
    const resNum = currentResult();

    container.innerHTML = `
      <div class="app-scroll" style="display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; gap:6px;">
          ${Object.keys(categories).map((c) => `<button class="btn ${c === cat ? 'btn-primary' : 'btn-secondary'}" data-cat="${c}">${c}</button>`).join('')}
        </div>
        <div class="settings-group">
          <div style="display:flex; gap:8px; align-items:center;">
            <input type="number" class="app-input" id="uc-val" value="${val}" style="flex:1;" />
            <select class="app-input" id="uc-from">${units.map((u) => `<option ${u === fromU ? 'selected' : ''}>${u}</option>`).join('')}</select>
          </div>
          <div style="text-align:center; opacity:0.6;">↓</div>
          <div style="display:flex; gap:8px; align-items:center;">
            <div class="app-input" style="flex:1; font-weight:700;">${resNum}</div>
            <select class="app-input" id="uc-to">${units.map((u) => `<option ${u === toU ? 'selected' : ''}>${u}</option>`).join('')}</select>
          </div>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-secondary" id="uc-calc">→ Calculator</button>
          <button class="btn btn-secondary" id="uc-sheets">→ Sheets</button>
          <button class="btn btn-secondary" id="uc-share">Send To...</button>
        </div>
      </div>
    `;
    container.querySelectorAll('[data-cat]').forEach((b) =>
      b.addEventListener('click', () => {
        cat = b.dataset.cat;
        render();
      })
    );
    container.querySelector('#uc-val').addEventListener('input', (e) => {
      val = parseFloat(e.target.value) || 0;
      render();
    });
    container.querySelector('#uc-from').addEventListener('change', (e) => {
      fromU = e.target.value;
      render();
    });
    container.querySelector('#uc-to').addEventListener('change', (e) => {
      toU = e.target.value;
      render();
    });
    container.querySelector('#uc-calc').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'calculator', context: { value: resNum, expr: `${val} ${fromU} → ${toU} =` } });
    });
    container.querySelector('#uc-sheets').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'sheets', context: { appendRow: [`${val} ${fromU}`, String(resNum), toU] } });
    });
    container.querySelector('#uc-share').addEventListener('click', () => {
      openHandoffSheet({
        sourceApp: 'converter',
        title: `${val} ${fromU} = ${resNum} ${toU}`,
        text: `${val} ${fromU} = ${resNum} ${toU}`,
        calcValue: resNum,
      });
    });
  }
  render();
  return {
    onContext: (ctx) => {
      if (ctx?.value !== undefined) {
        val = Number(ctx.value) || 0;
        render();
      }
    },
    onGetHandoff: () => {
      const resNum = currentResult();
      return { sourceApp: 'converter', title: `${val} ${fromU} = ${resNum} ${toU}`, text: `${val} ${fromU} = ${resNum} ${toU}`, calcValue: resNum };
    },
  };
}

export function mountKanban(container, winObj) {
  winObj.setTitle('Kanban Flow');
  const STORE_KEY = 'aether_app_data_kanban';
  let cols = prefsStorage.get(STORE_KEY, {
    todo: ['Design desktop widgets', 'Test HTML workspace'],
    doing: ['Upgrade App Store details'],
    done: ['Seed Mail & Music apps'],
  });

  function save() {
    prefsStorage.set(STORE_KEY, cols);
  }

  function boardSummary() {
    return [`To Do:\n${cols.todo.map((t) => `- ${t}`).join('\n')}`, `In Progress:\n${cols.doing.map((t) => `- ${t}`).join('\n')}`, `Done:\n${cols.done.map((t) => `- ${t}`).join('\n')}`].join('\n\n');
  }

  function render() {
    const defs = [
      { key: 'todo', label: 'To Do' },
      { key: 'doing', label: 'In Progress' },
      { key: 'done', label: 'Done' },
    ];
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
          <input class="app-input" id="kb-new-in" placeholder="New task card..." style="flex:1;" />
          <div style="display:flex; gap:6px;">
            <button class="btn btn-secondary" id="kb-export-notes">→ Notes</button>
            <button class="btn btn-primary" id="kb-add">+ Add Card</button>
          </div>
        </div>
        <div class="app-scroll" style="display:grid; grid-template-columns:repeat(3, 1fr); gap:10px; align-items:start;">
          ${defs
            .map(
              (col) => `
            <div class="settings-group" style="margin:0; padding:10px; gap:8px;">
              <div style="font-weight:700; font-size:12.5px; color:var(--accent);">${col.label} (${cols[col.key].length})</div>
              ${cols[col.key]
                .map(
                  (t, i) => `
                <div style="background:var(--surface-app); border:1px solid var(--divider); border-radius:8px; padding:8px; font-size:12.5px; display:flex; flex-direction:column; gap:6px;">
                  <span>${escapeHtml(t)}</span>
                  <div style="display:flex; gap:4px; justify-content:flex-end;">
                    <button class="btn btn-secondary kb-rem" data-txt="${escapeHtml(t)}" title="Send to Reminders" style="padding:2px 6px; min-height:22px; font-size:10px;">☑</button>
                    ${col.key !== 'todo' ? `<button class="btn btn-secondary kb-mv" data-from="${col.key}" data-to="${col.key === 'done' ? 'doing' : 'todo'}" data-idx="${i}" style="padding:2px 6px; min-height:22px; font-size:10px;">←</button>` : ''}
                    ${col.key !== 'done' ? `<button class="btn btn-secondary kb-mv" data-from="${col.key}" data-to="${col.key === 'todo' ? 'doing' : 'done'}" data-idx="${i}" style="padding:2px 6px; min-height:22px; font-size:10px;">→</button>` : ''}
                    <button class="btn btn-danger kb-del" data-from="${col.key}" data-idx="${i}" style="padding:2px 6px; min-height:22px; font-size:10px;">×</button>
                  </div>
                </div>`
                )
                .join('')}
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;
    container.querySelector('#kb-add').addEventListener('click', () => {
      const inp = container.querySelector('#kb-new-in');
      const v = inp.value.trim();
      if (!v) return;
      cols.todo.push(v);
      save();
      render();
    });
    container.querySelector('#kb-export-notes').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'notes', context: { createNote: { title: 'Kanban Board Summary', body: boardSummary(), folder: 'Projects' } } });
    });
    container.querySelectorAll('.kb-rem').forEach((b) =>
      b.addEventListener('click', () => bus.emit('app:launch', { appId: 'reminders', context: { createTitle: b.dataset.txt } }))
    );
    container.querySelectorAll('.kb-mv').forEach((b) =>
      b.addEventListener('click', () => {
        const [item] = cols[b.dataset.from].splice(Number(b.dataset.idx), 1);
        cols[b.dataset.to].push(item);
        save();
        render();
      })
    );
    container.querySelectorAll('.kb-del').forEach((b) =>
      b.addEventListener('click', () => {
        cols[b.dataset.from].splice(Number(b.dataset.idx), 1);
        save();
        render();
      })
    );
  }
  render();
  return {
    onGetHandoff: () => ({ sourceApp: 'kanban', title: 'Kanban Board', text: boardSummary() }),
  };
}

export function mountFlashcards(container, winObj, launchContext) {
  winObj.setTitle('Flashcards Studio');
  const STORE_KEY = 'aether_app_data_flashcards';
  let cards = prefsStorage.get(STORE_KEY, [
    { q: 'What stores offline structured records in Zenith OS?', a: 'IndexedDB (aetheros_db)' },
    { q: 'Which shortcut opens Command Center?', a: 'Ctrl + Space' },
    { q: 'Which shortcut opens Mission Control or Window Switcher?', a: 'F3 or Alt + Tab' },
  ]);
  if (launchContext?.front && launchContext?.back) {
    cards.push({ q: launchContext.front, a: launchContext.back });
    prefsStorage.set(STORE_KEY, cards);
  }
  let idx = launchContext?.front ? Math.max(0, cards.length - 1) : 0;
  let flipped = false;

  function render() {
    const card = cards[idx] || { q: 'Add a flashcard below', a: 'No cards yet' };
    container.innerHTML = `
      <div class="app-scroll" style="display:flex; flex-direction:column; gap:14px; align-items:center;">
        <div style="font-size:12px; color:var(--text-secondary);">Card ${cards.length ? idx + 1 : 0} of ${cards.length}</div>
        <button id="fc-card" class="settings-group" style="width:100%; min-height:140px; align-items:center; justify-content:center; text-align:center; cursor:pointer;">
          <div style="font-size:11px; text-transform:uppercase; color:var(--accent); font-weight:700;">${flipped ? 'Answer' : 'Question'} (Click to flip)</div>
          <div style="font-size:17px; font-weight:600; margin-top:6px;">${escapeHtml(flipped ? card.a : card.q)}</div>
        </button>
        <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
          <button class="btn btn-secondary" id="fc-prev">← Prev</button>
          <button class="btn btn-primary" id="fc-next">Next →</button>
          <button class="btn btn-secondary" id="fc-add">+ Add Card</button>
          <button class="btn btn-secondary" id="fc-import-note">Import Note...</button>
          <button class="btn btn-secondary" id="fc-share">Send To...</button>
        </div>
      </div>
    `;
    container.querySelector('#fc-card').addEventListener('click', () => {
      flipped = !flipped;
      render();
    });
    container.querySelector('#fc-prev').addEventListener('click', () => {
      if (!cards.length) return;
      idx = (idx - 1 + cards.length) % cards.length;
      flipped = false;
      render();
    });
    container.querySelector('#fc-next').addEventListener('click', () => {
      if (!cards.length) return;
      idx = (idx + 1) % cards.length;
      flipped = false;
      render();
    });
    container.querySelector('#fc-add').addEventListener('click', async () => {
      const vals = await dialogService.form({
        title: 'New Flashcard',
        message: 'Enter a question prompt and answer:',
        fields: [
          { name: 'q', label: 'Question', placeholder: 'Front of card' },
          { name: 'a', label: 'Answer', placeholder: 'Back of card' },
        ],
        confirmLabel: 'Add Card',
      });
      if (!vals || !vals.q?.trim() || !vals.a?.trim()) return;
      cards.push({ q: vals.q.trim(), a: vals.a.trim() });
      prefsStorage.set(STORE_KEY, cards);
      idx = cards.length - 1;
      flipped = false;
      render();
    });
    container.querySelector('#fc-import-note').addEventListener('click', async () => {
      const picked = await pickFromApp('note', { title: 'Create Flashcard from Note' });
      if (!picked) return;
      cards.push({ q: picked.title || 'Note Study Card', a: (picked.body || '').slice(0, 260) || 'No body' });
      prefsStorage.set(STORE_KEY, cards);
      idx = cards.length - 1;
      flipped = false;
      render();
    });
    container.querySelector('#fc-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'flashcards', title: `Flashcard: ${card.q}`, text: `Q: ${card.q}\nA: ${card.a}` });
    });
  }
  render();
  return {
    onContext: (ctx) => {
      if (ctx?.front && ctx?.back) {
        cards.push({ q: ctx.front, a: ctx.back });
        prefsStorage.set(STORE_KEY, cards);
        idx = cards.length - 1;
        flipped = false;
        render();
      }
    },
    onGetHandoff: () => {
      const card = cards[idx] || { q: '', a: '' };
      return { sourceApp: 'flashcards', title: `Flashcard: ${card.q}`, text: `Q: ${card.q}\nA: ${card.a}` };
    },
  };
}

export function mountGameGrid(container, winObj) {
  winObj.setTitle('Memory Grid');
  const STORE_KEY = 'aether_app_data_gamegrid';
  let bestMoves = prefsStorage.get(STORE_KEY, null);
  const symbols = ['★', '◆', '▲', '●', '✦', '✚', '☀', '☾'];
  let deck = [];
  let revealed = [];
  let matched = new Set();
  let moves = 0;

  function resetGame() {
    deck = [...symbols, ...symbols].sort(() => Math.random() - 0.5);
    revealed = [];
    matched = new Set();
    moves = 0;
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px; align-items:center;">
        <div style="display:flex; justify-content:space-between; width:100%; max-width:340px; align-items:center;">
          <span style="font-size:13px; font-weight:600;">Moves: ${moves}${bestMoves ? ` · Best: ${bestMoves}` : ''}</span>
          <button class="btn btn-secondary" id="gg-reset">New Game</button>
        </div>
        <div style="display:grid; grid-template-columns:repeat(4, 1fr); gap:8px; width:100%; max-width:340px;">
          ${deck
            .map((sym, i) => {
              const isOpen = revealed.includes(i) || matched.has(i);
              return `<button class="btn ${isOpen ? 'btn-primary' : 'btn-secondary'} gg-tile" data-i="${i}" style="height:66px; font-size:24px;">${isOpen ? sym : '?'}</button>`;
            })
            .join('')}
        </div>
      </div>
    `;
    container.querySelector('#gg-reset').addEventListener('click', resetGame);
    container.querySelectorAll('.gg-tile').forEach((b) =>
      b.addEventListener('click', () => {
        const i = Number(b.dataset.i);
        if (revealed.includes(i) || matched.has(i) || revealed.length >= 2) return;
        revealed.push(i);
        render();
        if (revealed.length === 2) {
          moves += 1;
          const [a, c] = revealed;
          if (deck[a] === deck[c]) {
            matched.add(a);
            matched.add(c);
            revealed = [];
            if (matched.size === deck.length && (!bestMoves || moves < bestMoves)) {
              bestMoves = moves;
              prefsStorage.set(STORE_KEY, bestMoves);
              sysState.pushNotification('Memory Grid', `Solved in ${moves} moves!`, { appId: 'gamegrid' });
            }
            render();
          } else {
            setTimeout(() => {
              revealed = [];
              render();
            }, 650);
          }
        }
      })
    );
  }
  resetGame();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
