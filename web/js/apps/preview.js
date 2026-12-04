import { vfs, ROOT_IDS } from '../core/fs.js';
import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { highlightCodeHtml, detectCodeLanguage } from './code-editor.js';
import { setWallpaperFromImage, openHandoffSheet } from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';

function renderSafeMarkdownHtml(src) {
  const lines = String(src || '').replace(/\r\n/g, '\n').split('\n');
  let html = '';
  let inList = false;
  const fmtInline = (txt) =>
    escapeHtml(txt)
      .replace(/`([^`]+)`/g, '<code style="background:var(--surface-input);padding:1px 5px;border-radius:4px;">$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (inList) {
        html += '</ul>';
        inList = false;
      }
      html += '<div style="height:8px;"></div>';
      continue;
    }
    if (/^[-*]\s+/.test(trimmed)) {
      if (!inList) {
        html += '<ul style="margin:6px 0 6px 20px;padding:0;">';
        inList = true;
      }
      html += `<li>${fmtInline(trimmed.replace(/^[-*]\s+/, ''))}</li>`;
      continue;
    }
    if (inList) {
      html += '</ul>';
      inList = false;
    }
    if (trimmed.startsWith('### ')) html += `<h4 style="margin:10px 0 4px;">${fmtInline(trimmed.slice(4))}</h4>`;
    else if (trimmed.startsWith('## ')) html += `<h3 style="margin:12px 0 6px;">${fmtInline(trimmed.slice(3))}</h3>`;
    else if (trimmed.startsWith('# ')) html += `<h2 style="margin:14px 0 8px;">${fmtInline(trimmed.slice(2))}</h2>`;
    else if (trimmed.startsWith('> ')) html += `<blockquote style="margin:6px 0;padding:6px 12px;border-left:3px solid var(--accent);background:var(--surface-input);border-radius:4px;">${fmtInline(trimmed.slice(2))}</blockquote>`;
    else html += `<p style="margin:4px 0;">${fmtInline(trimmed)}</p>`;
  }
  if (inList) html += '</ul>';
  return html;
}

function renderCsvTableHtml(src) {
  const rows = String(src || '')
    .trim()
    .split(/\r?\n/)
    .slice(0, 60)
    .map((line) => line.split(',').map((c) => c.trim()));
  if (!rows.length) return '<div style="color:var(--text-secondary);">Empty CSV file.</div>';
  return `
    <div style="overflow:auto;height:100%;padding:12px;">
      <table class="monitor-table" style="border:1px solid var(--divider);border-radius:8px;">
        <thead>
          <tr>${rows[0].map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>
        </thead>
        <tbody>
          ${rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join('')}</tr>`).join('')}
        </tbody>
      </table>
    </div>`;
}

export function mountPreview(container, winObj, launchContext) {
  let currentNode = null;
  let htmlSourceMode = false;
  let mdSourceMode = false;
  let zoom = 1;
  let rotation = 0;
  let inkColor = '#ff375f';
  let strokes = [];
  let loadedImage = null;

  async function loadNode(nodeId) {
    if (nodeId) currentNode = await vfs.getNode(nodeId);
    else {
      const docs = await vfs.listChildren(ROOT_IDS.DOCUMENTS);
      currentNode = docs.find((d) => d.type === 'file') || null;
    }
    htmlSourceMode = false;
    mdSourceMode = false;
    zoom = 1;
    rotation = 0;
    strokes = [];
    loadedImage = null;
    render();
  }

  function redrawCanvas(canvas) {
    if (!canvas || !loadedImage) return;
    const swap = rotation % 180 !== 0;
    const w = swap ? loadedImage.height : loadedImage.width;
    const h = swap ? loadedImage.width : loadedImage.height;
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, w, h);
    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.rotate((rotation * Math.PI) / 180);
    ctx.drawImage(loadedImage, -loadedImage.width / 2, -loadedImage.height / 2);
    ctx.restore();

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of strokes) {
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(3, w * 0.006);
      ctx.beginPath();
      s.pts.forEach((p, idx) => {
        if (idx === 0) ctx.moveTo(p.x * w, p.y * h);
        else ctx.lineTo(p.x * w, p.y * h);
      });
      ctx.stroke();
    }
  }

  async function render() {
    const allFiles = (await vfs.listAll()).filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH);
    winObj.setTitle(currentNode ? `Zenith Preview — ${currentNode.name}` : 'Zenith Preview');

    const name = currentNode?.name || '';
    const isImg = currentNode && currentNode.mime?.startsWith('image/');
    const isHtml = currentNode && (currentNode.mime === 'text/html' || /\.html?$/i.test(name));
    const isPdf = currentNode && (currentNode.mime === 'application/pdf' || /\.pdf$/i.test(name));
    const isMd = currentNode && /\.md$/i.test(name);
    const isJson = currentNode && (currentNode.mime === 'application/json' || /\.json$/i.test(name));
    const isCsv = currentNode && (currentNode.mime === 'text/csv' || /\.csv$/i.test(name));
    const isBinaryUnknown = currentNode && !isImg && !isHtml && !isPdf && !isMd && !isJson && !isCsv && String(currentNode.content || '').startsWith('data:');

    let bodyHtml = '<div style="padding:28px; color:var(--text-secondary); text-align:center;">Select a file to preview.</div>';
    if (currentNode) {
      if (isImg) {
        bodyHtml = `
          <div class="photo-editor-stage" style="overflow:auto;">
            <canvas id="prev-img-canvas" style="transform:scale(${zoom}); transform-origin:center; transition:transform .15s ease; cursor:crosshair; max-width:95%; max-height:95%;"></canvas>
          </div>`;
      } else if (isPdf) {
        bodyHtml = `<div style="flex:1; display:flex; min-height:0;"><iframe src="${escapeHtml(currentNode.content)}" style="flex:1; width:100%; border:none; background:#fff;" title="PDF Viewer"></iframe></div>`;
      } else if (isHtml && !htmlSourceMode) {
        bodyHtml = `<iframe sandbox="allow-scripts" srcdoc="${escapeHtml(currentNode.content || '')}" style="flex:1; width:100%; border:none; background:#fff;" title="HTML Preview"></iframe>`;
      } else if (isHtml && htmlSourceMode) {
        bodyHtml = `<pre class="app-scroll" style="margin:0; font-family:var(--font-mono); font-size:13px; background:#0d1320; color:#e2e8f0; white-space:pre-wrap;">${highlightCodeHtml(currentNode.content || '', 'html')}</pre>`;
      } else if (isMd && !mdSourceMode) {
        bodyHtml = `<div class="app-scroll" style="padding:20px 26px; line-height:1.65; font-size:14px;">${renderSafeMarkdownHtml(currentNode.content)}</div>`;
      } else if (isJson) {
        let formatted = currentNode.content || '';
        try {
          formatted = JSON.stringify(JSON.parse(formatted), null, 2);
        } catch {}
        bodyHtml = `<pre class="app-scroll" style="margin:0; font-family:var(--font-mono); font-size:13px; background:#0d1320; color:#e2e8f0; white-space:pre-wrap;">${highlightCodeHtml(formatted, 'json')}</pre>`;
      } else if (isCsv) {
        bodyHtml = renderCsvTableHtml(currentNode.content);
      } else if (isBinaryUnknown) {
        bodyHtml = `
          <div class="app-scroll" style="display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;text-align:center;">
            <div style="font-size:16px;font-weight:700;">Preview Unavailable for "${escapeHtml(name)}"</div>
            <div style="font-size:12.5px;color:var(--text-secondary);">Type: ${escapeHtml(currentNode.mime || 'binary')} · Size: ${currentNode.size || 0} bytes</div>
            <button class="btn btn-primary" id="prev-fallback-ow">Open With Another App...</button>
          </div>`;
      } else {
        const lang = detectCodeLanguage(currentNode.name);
        if (lang !== 'plain') {
          bodyHtml = `<pre class="app-scroll" style="margin:0; font-family:var(--font-mono); font-size:13px; background:#0d1320; color:#e2e8f0; white-space:pre-wrap;">${highlightCodeHtml(currentNode.content || '', lang)}</pre>`;
        } else {
          bodyHtml = `<div class="app-scroll" style="white-space:pre-wrap; font-size:14px; line-height:1.6;">${escapeHtml(currentNode.content || '(Empty file)')}</div>`;
        }
      }
    }

    const versions = Array.isArray(currentNode?.versions) ? currentNode.versions : [];

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <select class="app-input" id="prev-file-select" style="max-width:210px;">
            ${allFiles.map((f) => `<option value="${f.id}" ${currentNode?.id === f.id ? 'selected' : ''}>${escapeHtml(f.name)}</option>`).join('')}
          </select>
          <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
            ${
              versions.length
                ? `<select class="app-input" id="prev-ver-select" title="Restore file snapshot" style="max-width:155px;font-size:11.5px;">
                     <option value="">History (${versions.length})...</option>
                     ${versions.map((v, i) => `<option value="${i}">Restore ${new Date(v.savedAt).toLocaleTimeString()}</option>`).join('')}
                   </select>`
                : ''
            }
            ${
              isImg
                ? `
              <button class="btn btn-secondary" id="prev-z-out">-</button>
              <span style="font-size:11.5px;">${Math.round(zoom * 100)}%</span>
              <button class="btn btn-secondary" id="prev-z-in">+</button>
              <button class="btn btn-secondary" id="prev-rot">↻ 90°</button>
              <input type="color" id="prev-ink" value="${inkColor}" title="Annotate Ink Color" style="width:28px;height:28px;border:none;background:none;cursor:pointer;" />
              <button class="btn btn-secondary" id="prev-undo-ink">Undo Ink</button>
              <button class="btn btn-primary" id="prev-set-wall">Set Wallpaper</button>
              <button class="btn btn-secondary" id="prev-open-photos">Photos</button>
              <button class="btn btn-secondary" id="prev-open-paint">Paint</button>
              <button class="btn btn-primary" id="prev-save-img">Save Copy</button>
            `
                : ''
            }
            ${
              isHtml
                ? `<button class="btn btn-secondary" id="prev-html-mode">${htmlSourceMode ? 'Rendered View' : 'View Source'}</button>
                   <button class="btn btn-secondary" id="prev-open-browser">Browser</button>
                   <button class="btn btn-secondary" id="prev-open-code">Code</button>`
                : ''
            }
            ${
              isMd
                ? `<button class="btn btn-secondary" id="prev-md-mode">${mdSourceMode ? 'Markdown Preview' : 'Raw Markdown'}</button>`
                : ''
            }
            <button class="btn btn-secondary" id="prev-send-to" ${currentNode ? '' : 'disabled'}>Open With / Share</button>
            <button class="btn btn-secondary" id="prev-download" ${currentNode ? '' : 'disabled'}>Download</button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;

    container.querySelector('#prev-file-select').addEventListener('change', (e) => loadNode(e.target.value));
    container.querySelector('#prev-ver-select')?.addEventListener('change', async (e) => {
      const idx = e.target.value;
      if (idx === '' || !currentNode) return;
      const ok = await dialogService.confirm({
        title: 'Restore Version Snapshot?',
        message: `Revert "${currentNode.name}" to snapshot saved at ${new Date(versions[Number(idx)].savedAt).toLocaleString()}?`,
        confirmLabel: 'Restore',
      });
      if (ok) {
        currentNode = await vfs.restoreFileVersion(currentNode.id, Number(idx));
        sysState.showToast('Snapshot Restored', `Restored earlier version of "${currentNode.name}".`);
        render();
      } else {
        e.target.value = '';
      }
    });
    container.querySelector('#prev-html-mode')?.addEventListener('click', () => {
      htmlSourceMode = !htmlSourceMode;
      render();
    });
    container.querySelector('#prev-md-mode')?.addEventListener('click', () => {
      mdSourceMode = !mdSourceMode;
      render();
    });
    container.querySelector('#prev-open-browser')?.addEventListener('click', () => {
      if (currentNode) bus.emit('app:launch', { appId: 'browser', context: { vfsNodeId: currentNode.id } });
    });
    container.querySelector('#prev-open-code')?.addEventListener('click', () => {
      if (currentNode) bus.emit('app:launch', { appId: 'code', context: { nodeId: currentNode.id } });
    });
    container.querySelector('#prev-fallback-ow')?.addEventListener('click', () => {
      if (currentNode) openHandoffSheet({ sourceApp: 'preview', nodeId: currentNode.id, title: currentNode.name });
    });
    container.querySelector('#prev-send-to').addEventListener('click', () => {
      if (!currentNode) return;
      const canvas = container.querySelector('#prev-img-canvas');
      openHandoffSheet({
        sourceApp: 'preview',
        nodeId: currentNode.id,
        title: currentNode.name,
        imageSrc: isImg && canvas?.width ? canvas.toDataURL('image/png') : undefined,
      });
    });
    container.querySelector('#prev-download').addEventListener('click', () => {
      if (currentNode) vfs.downloadNode(currentNode);
    });

    if (isImg) {
      const canvas = container.querySelector('#prev-img-canvas');
      if (!loadedImage) {
        const img = new Image();
        img.onload = () => {
          loadedImage = img;
          redrawCanvas(canvas);
        };
        img.src = currentNode.content;
      } else {
        redrawCanvas(canvas);
      }

      let activeStroke = null;
      canvas.addEventListener('pointerdown', (e) => {
        const rect = canvas.getBoundingClientRect();
        activeStroke = {
          color: inkColor,
          pts: [{ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height }],
        };
        strokes.push(activeStroke);
        canvas.setPointerCapture(e.pointerId);
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!activeStroke) return;
        const rect = canvas.getBoundingClientRect();
        activeStroke.pts.push({ x: (e.clientX - rect.left) / rect.width, y: (e.clientY - rect.top) / rect.height });
        redrawCanvas(canvas);
      });
      canvas.addEventListener('pointerup', () => (activeStroke = null));

      container.querySelector('#prev-z-out').addEventListener('click', () => {
        zoom = Math.max(0.5, Number((zoom - 0.25).toFixed(2)));
        render();
      });
      container.querySelector('#prev-z-in').addEventListener('click', () => {
        zoom = Math.min(2.5, Number((zoom + 0.25).toFixed(2)));
        render();
      });
      container.querySelector('#prev-rot').addEventListener('click', () => {
        rotation = (rotation + 90) % 360;
        redrawCanvas(canvas);
      });
      container.querySelector('#prev-ink').addEventListener('input', (e) => (inkColor = e.target.value));
      container.querySelector('#prev-undo-ink').addEventListener('click', () => {
        strokes.pop();
        redrawCanvas(canvas);
      });
      container.querySelector('#prev-set-wall').addEventListener('click', async () => {
        const src = canvas.width ? canvas.toDataURL('image/png') : currentNode.content;
        await setWallpaperFromImage({ src, name: currentNode.name, nodeId: currentNode.id, sourceApp: 'preview' });
      });
      container.querySelector('#prev-open-photos').addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'photos', context: { nodeId: currentNode.id } });
      });
      container.querySelector('#prev-open-paint').addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'sketchpad', context: { nodeId: currentNode.id } });
      });
      container.querySelector('#prev-save-img').addEventListener('click', async () => {
        const dataUrl = canvas.toDataURL('image/png');
        const created = await vfs.createFile(ROOT_IDS.PICTURES, `Annotated_${currentNode.name.replace(/\.[^.]+$/, '')}.png`, dataUrl, 'image/png');
        sysState.showToast('Saved Annotated Image', `Saved "${created.name}" to Pictures.`);
      });
    }
  }

  loadNode(launchContext?.nodeId);
  return {
    onContext: (ctx) => loadNode(ctx?.nodeId),
    onGetHandoff: () => ({
      sourceApp: 'preview',
      nodeId: currentNode?.id || null,
      title: currentNode?.name || 'Zenith Preview',
    }),
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
