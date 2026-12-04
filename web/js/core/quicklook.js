// Zenith Quick Look — floating Spacebar preview modal across Finder, Spotlight, and files
import { vfs } from './fs.js';
import { sysState } from './state.js';
import { parseZip, nodeToUint8 } from './zip.js';
import { UI_ICONS } from './icons.js';
import { setWallpaperFromImage } from './interconnect.js';

let activeModal = null;

function readNodeAsUrl(node, fallbackMime = 'application/octet-stream', objectUrls = []) {
  const c = node?.content;
  if (!c) return '';
  if (typeof c === 'string') {
    if (c.startsWith('data:') || c.startsWith('blob:') || c.startsWith('http://') || c.startsWith('https://')) {
      return c;
    }
    const blob = new Blob([c], { type: node.mime || fallbackMime });
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    return url;
  }
  if (c instanceof Uint8Array || c instanceof ArrayBuffer) {
    const blob = new Blob([c], { type: node.mime || fallbackMime });
    const url = URL.createObjectURL(blob);
    objectUrls.push(url);
    return url;
  }
  return '';
}

function readNodeAsText(node) {
  const c = node?.content;
  if (c == null) return '';
  if (typeof c === 'string') {
    if (c.startsWith('data:')) {
      try {
        return new TextDecoder().decode(nodeToUint8(node));
      } catch {
        return c;
      }
    }
    return c;
  }
  if (c instanceof Uint8Array || c instanceof ArrayBuffer) {
    return new TextDecoder().decode(c);
  }
  return String(c);
}

function esc(str = '') {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function getExt(name = '') {
  const m = String(name).toLowerCase().match(/(\.[a-z0-9]+)$/);
  return m ? m[1] : '';
}

function formatBytes(bytes = 0) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

export function classifyQuickLookKind(node) {
  if (!node) return 'binary';
  if (node.type === 'folder') return 'folder';
  const ext = getExt(node.name || '');
  const mime = String(node.mime || '').toLowerCase();
  if (ext === '.zip' || mime.includes('zip')) return 'archive';
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.bmp', '.ico'].includes(ext)) return 'image';
  if (ext === '.html' || ext === '.htm' || mime === 'text/html') return 'html';
  if (ext === '.md' || ext === '.markdown' || mime === 'text/markdown') return 'markdown';
  if (ext === '.json' || mime === 'application/json') return 'json';
  if (ext === '.csv' || ext === '.tsv' || mime === 'text/csv') return 'csv';
  if (['.js', '.mjs', '.ts', '.css', '.xml', '.yaml', '.yml', '.py', '.sh', '.sql', '.java', '.kt'].includes(ext)) return 'code';
  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('audio/') || ['.mp3', '.wav', '.ogg', '.m4a', '.flac'].includes(ext)) return 'audio';
  if (mime.startsWith('video/') || ['.mp4', '.webm', '.mov', '.m4v'].includes(ext)) return 'video';
  if (mime.startsWith('text/') || ['.txt', '.log', '.ini', '.conf', '.env'].includes(ext)) return 'text';
  return 'binary';
}

function renderSimpleMarkdown(md = '') {
  const lines = String(md).split('\n');
  const html = [];
  let inCode = false;
  for (const raw of lines) {
    if (raw.trim().startsWith('```')) {
      inCode = !inCode;
      html.push(inCode ? '<pre class="ql-code-pre"><code>' : '</code></pre>');
      continue;
    }
    if (inCode) {
      html.push(esc(raw) + '\n');
      continue;
    }
    const line = esc(raw)
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
    if (line.startsWith('### ')) html.push(`<h3>${line.slice(4)}</h3>`);
    else if (line.startsWith('## ')) html.push(`<h2>${line.slice(3)}</h2>`);
    else if (line.startsWith('# ')) html.push(`<h1>${line.slice(2)}</h1>`);
    else if (line.startsWith('- ') || line.startsWith('* ')) html.push(`<li>${line.slice(2)}</li>`);
    else if (line.trim() === '') html.push('<br>');
    else html.push(`<p>${line}</p>`);
  }
  return html.join('\n');
}

function renderCsvTable(csv = '') {
  const rows = String(csv).trim().split('\n').slice(0, 80);
  if (!rows.length) return '<div class="muted">Empty CSV file</div>';
  const parseRow = (r) => r.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
  const head = parseRow(rows[0]);
  const body = rows.slice(1).map(parseRow);
  return `
    <div class="ql-csv-wrap">
      <table class="ql-csv-table">
        <thead><tr>${head.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
        <tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
      </table>
    </div>
  `;
}

export function isQuickLookOpen() {
  return Boolean(activeModal);
}

export function closeQuickLook() {
  if (!activeModal) return false;
  activeModal.cleanup?.();
  activeModal = null;
  return true;
}

export async function openQuickLook({ node, siblings = null, initialIndex = 0, onOpenWith = null, onSetWallpaper = null } = {}) {
  if (!node || typeof document === 'undefined') return;
  closeQuickLook();

  const items = Array.isArray(siblings) && siblings.length ? siblings : [node];
  let index = Math.max(0, Math.min(items.length - 1, initialIndex >= 0 ? initialIndex : items.findIndex((n) => n.id === node.id)));
  if (index < 0) index = 0;

  const backdrop = document.createElement('div');
  backdrop.className = 'quicklook-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Quick Look File Preview');

  const objectUrls = [];
  let zoomed = false;
  let htmlSourceMode = false;

  const modal = document.createElement('div');
  modal.className = 'quicklook-modal liquid-glass';
  backdrop.appendChild(modal);
  document.body.appendChild(backdrop);

  const renderCurrent = async () => {
    while (objectUrls.length) {
      try { URL.revokeObjectURL(objectUrls.pop()); } catch {}
    }
    zoomed = false;
    htmlSourceMode = false;

    const latest = (await vfs.getNode(items[index].id).catch(() => null)) || items[index];
    const kind = classifyQuickLookKind(latest);
    const navDisabled = items.length <= 1;

    modal.innerHTML = `
      <div class="quicklook-header">
        <div class="quicklook-title-group">
          <button class="ql-icon-btn" id="ql-close" title="Close Quick Look (Esc / Space)" aria-label="Close Quick Look">✕</button>
          <span class="ql-badge">${esc(kind.toUpperCase())}</span>
          <strong class="quicklook-title">${esc(latest.name)}</strong>
          <span class="muted small">${latest.type === 'folder' ? 'Folder' : formatBytes(latest.size || 0)}</span>
        </div>
        <div class="quicklook-actions">
          ${items.length > 1 ? `
            <button class="btn-ghost" id="ql-prev" ${navDisabled ? 'disabled' : ''} title="Previous item (Left Arrow)">◀</button>
            <span class="muted small">${index + 1} / ${items.length}</span>
            <button class="btn-ghost" id="ql-next" ${navDisabled ? 'disabled' : ''} title="Next item (Right Arrow)">▶</button>
          ` : ''}
          ${kind === 'image' ? `<button class="btn-ghost" id="ql-zoom">Zoom</button>` : ''}
          ${kind === 'image' ? `<button class="btn-ghost" id="ql-wall">Set Wallpaper</button>` : ''}
          ${kind === 'html' ? `<button class="btn-ghost" id="ql-html-toggle">View Source</button>` : ''}
          <button class="btn-primary" id="ql-open-app">Open</button>
        </div>
      </div>
      <div class="quicklook-body" id="ql-body">
        <div class="muted">Loading preview…</div>
      </div>
      <div class="quicklook-footer">
        <span class="muted small">Updated: ${new Date(latest.updatedAt || latest.createdAt || Date.now()).toLocaleString()} · MIME: ${esc(latest.mime || (latest.type === 'folder' ? 'inode/directory' : 'application/octet-stream'))}</span>
        <span class="muted small">Space or Esc to close · ←/→ to cycle</span>
      </div>
    `;

    const bodyEl = modal.querySelector('#ql-body');
    modal.querySelector('#ql-close')?.addEventListener('click', closeQuickLook);
    modal.querySelector('#ql-prev')?.addEventListener('click', () => {
      index = (index - 1 + items.length) % items.length;
      renderCurrent();
    });
    modal.querySelector('#ql-next')?.addEventListener('click', () => {
      index = (index + 1) % items.length;
      renderCurrent();
    });
    modal.querySelector('#ql-open-app')?.addEventListener('click', () => {
      const target = latest;
      closeQuickLook();
      if (typeof onOpenWith === 'function') {
        onOpenWith(target);
      } else {
        const opts = vfs.getOpenWithOptions(target);
        const primary = opts[0] || { appId: 'preview', context: { nodeId: target.id } };
        window.dispatchEvent(new CustomEvent('zenith-quicklook-open', { detail: primary }));
      }
    });

    if (kind === 'folder') {
      const children = await vfs.listChildren(latest.id);
      const previewRows = children.slice(0, 14).map((ch) => `
        <div class="ql-folder-row">
          <span>${ch.type === 'folder' ? '📁' : '📄'} ${esc(ch.name)}</span>
          <span class="muted small">${ch.type === 'folder' ? 'Folder' : formatBytes(ch.size || 0)}</span>
        </div>
      `).join('');
      bodyEl.innerHTML = `
        <div class="ql-folder-card">
          <div class="ql-folder-hero">${UI_ICONS.folder}<div><h3>${esc(latest.name)}</h3><p class="muted">${children.length} item(s)</p></div></div>
          <div class="ql-folder-list">${previewRows || '<div class="muted">Empty folder</div>'}</div>
        </div>
      `;
      return;
    }

    if (kind === 'archive') {
      try {
        const rawEntries = parseZip(nodeToUint8(latest));
        const entries = rawEntries.map((e) => ({ dir: e.isDirectory, name: e.name, size: e.uncompressedSize }));
        bodyEl.innerHTML = `
          <div class="ql-folder-card">
            <div class="ql-folder-hero">${UI_ICONS.fileZip}<div><h3>${esc(latest.name)}</h3><p class="muted">${entries.length} archived entry(s)</p></div></div>
            <div class="ql-folder-list">${entries.slice(0, 30).map((e) => `<div class="ql-folder-row"><span>${e.dir ? '📁' : '📦'} ${esc(e.name)}</span><span class="muted small">${e.dir ? 'Folder' : formatBytes(e.size || 0)}</span></div>`).join('')}</div>
          </div>
        `;
      } catch {
        bodyEl.innerHTML = `<div class="ql-empty-card"><div class="ql-big-icon">${UI_ICONS.fileZip}</div><h3>${esc(latest.name)}</h3><p class="muted">${formatBytes(latest.size || 0)} · ZIP Archive</p></div>`;
      }
      return;
    }

    if (kind === 'image') {
      const url = readNodeAsUrl(latest, 'image/png', objectUrls);
      bodyEl.innerHTML = url
        ? `<div class="ql-media-stage"><img id="ql-img" src="${url}" alt="${esc(latest.name)}"></div>`
        : `<div class="muted">Unable to load image data.</div>`;
      modal.querySelector('#ql-zoom')?.addEventListener('click', () => {
        zoomed = !zoomed;
        const img = modal.querySelector('#ql-img');
        if (img) img.classList.toggle('zoomed', zoomed);
      });
      modal.querySelector('#ql-wall')?.addEventListener('click', async () => {
        if (typeof onSetWallpaper === 'function') {
          onSetWallpaper(url, latest);
        } else if (latest.content) {
          await setWallpaperFromImage({ src: latest.content, name: latest.name, nodeId: latest.id, sourceApp: 'quicklook' });
        }
      });
      return;
    }

    if (kind === 'audio') {
      const url = readNodeAsUrl(latest, 'audio/mpeg', objectUrls);
      bodyEl.innerHTML = url
        ? `<div class="ql-empty-card"><h3>🎵 ${esc(latest.name)}</h3><audio controls autoplay src="${url}" style="width:min(420px,100%)"></audio></div>`
        : `<div class="muted">Audio stream unavailable.</div>`;
      return;
    }

    if (kind === 'video') {
      const url = readNodeAsUrl(latest, 'video/mp4', objectUrls);
      bodyEl.innerHTML = url
        ? `<div class="ql-media-stage"><video controls src="${url}" style="max-width:100%;max-height:62vh;border-radius:12px;"></video></div>`
        : `<div class="muted">Video stream unavailable.</div>`;
      return;
    }

    if (kind === 'pdf') {
      const url = readNodeAsUrl(latest, 'application/pdf', objectUrls);
      bodyEl.innerHTML = url
        ? `<iframe class="ql-iframe" src="${url}" title="${esc(latest.name)}"></iframe>`
        : `<div class="muted">PDF preview unavailable.</div>`;
      return;
    }

    const txt = readNodeAsText(latest);
    if (kind === 'html') {
      const renderHtmlView = () => {
        if (htmlSourceMode) {
          bodyEl.innerHTML = `<pre class="ql-code-pre">${esc(txt)}</pre>`;
        } else {
          // Strict sandbox isolation: allow-scripts ONLY (never allow-same-origin)
          bodyEl.innerHTML = `<iframe class="ql-iframe" sandbox="allow-scripts" srcdoc="${esc(txt)}" title="${esc(latest.name)}"></iframe>`;
        }
      };
      renderHtmlView();
      modal.querySelector('#ql-html-toggle')?.addEventListener('click', (e) => {
        htmlSourceMode = !htmlSourceMode;
        e.currentTarget.textContent = htmlSourceMode ? 'Live Preview' : 'View Source';
        renderHtmlView();
      });
      return;
    }

    if (kind === 'markdown') {
      bodyEl.innerHTML = `<div class="ql-prose">${renderSimpleMarkdown(txt)}</div>`;
      return;
    }

    if (kind === 'csv') {
      bodyEl.innerHTML = renderCsvTable(txt);
      return;
    }

    if (kind === 'json') {
      let pretty = txt;
      try { pretty = JSON.stringify(JSON.parse(txt), null, 2); } catch {}
      bodyEl.innerHTML = `<pre class="ql-code-pre">${esc(pretty.slice(0, 120000))}</pre>`;
      return;
    }

    if (kind === 'code' || kind === 'text') {
      bodyEl.innerHTML = `<pre class="ql-code-pre">${esc(String(txt || '').slice(0, 120000))}</pre>`;
      return;
    }

    bodyEl.innerHTML = `
      <div class="ql-empty-card">
        <div class="ql-big-icon">${UI_ICONS.fileText}</div>
        <h3>${esc(latest.name)}</h3>
        <p class="muted">${formatBytes(latest.size || 0)} · Binary or unsupported preview format</p>
      </div>
    `;
  };

  const onKeyDown = (e) => {
    if (!activeModal) return;
    if (e.key === 'Escape' || (e.key === ' ' && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName))) {
      e.preventDefault();
      e.stopPropagation();
      closeQuickLook();
    } else if (e.key === 'ArrowRight' && items.length > 1) {
      e.preventDefault();
      index = (index + 1) % items.length;
      renderCurrent();
    } else if (e.key === 'ArrowLeft' && items.length > 1) {
      e.preventDefault();
      index = (index - 1 + items.length) % items.length;
      renderCurrent();
    }
  };

  const onBackdropClick = (e) => {
    if (e.target === backdrop) closeQuickLook();
  };

  document.addEventListener('keydown', onKeyDown, true);
  backdrop.addEventListener('click', onBackdropClick);

  activeModal = {
    cleanup() {
      document.removeEventListener('keydown', onKeyDown, true);
      backdrop.removeEventListener('click', onBackdropClick);
      while (objectUrls.length) {
        try { URL.revokeObjectURL(objectUrls.pop()); } catch {}
      }
      backdrop.remove();
    },
  };

  await renderCurrent();
}
