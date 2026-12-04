import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { getAppData, setAppData } from '../core/storage.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

const WRITER_DRAFT_KEY = 'lumina_writer_draft_v1';

export function mountWriter(container, winObj, launchContext) {
  let nodeId = launchContext?.nodeId || null;
  let fileName = launchContext?.title ? `${launchContext.title.replace(/[^a-z0-9._-]/gi, '_')}.html` : 'Document.html';
  let dirty = false;
  let draftTimer = null;

  function readDraft() {
    try {
      const raw = localStorage.getItem(WRITER_DRAFT_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
  function saveDraft() {
    try {
      localStorage.setItem(WRITER_DRAFT_KEY, JSON.stringify({ fileName, nodeId, html: page.innerHTML, savedAt: Date.now() }));
    } catch {}
  }
  function clearDraft() {
    try {
      localStorage.removeItem(WRITER_DRAFT_KEY);
    } catch {}
  }

  container.innerHTML = `
    <div class="app-main" style="height:100%;">
      <div class="app-toolbar" style="justify-content:space-between;">
        <div style="display:flex; gap:4px; flex-wrap:wrap;">
          <button class="btn btn-secondary wr-fmt" data-cmd="undo" title="Undo">↩ Undo</button>
          <button class="btn btn-secondary wr-fmt" data-cmd="redo" title="Redo">↪ Redo</button>
          <button class="btn btn-secondary wr-fmt" data-cmd="bold"><b>B</b></button>
          <button class="btn btn-secondary wr-fmt" data-cmd="italic"><i>I</i></button>
          <button class="btn btn-secondary wr-fmt" data-cmd="underline"><u>U</u></button>
          <button class="btn btn-secondary wr-fmt" data-cmd="formatBlock" data-val="H2">H2</button>
          <button class="btn btn-secondary wr-fmt" data-cmd="insertUnorderedList">• List</button>
          <button class="btn btn-secondary wr-fmt" data-cmd="justifyLeft">Left</button>
          <button class="btn btn-secondary wr-fmt" data-cmd="justifyCenter">Center</button>
          <button class="btn btn-secondary" id="wr-insert-table">+ Table</button>
          <button class="btn btn-secondary" id="wr-find-replace">Find/Replace</button>
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-secondary" id="wr-open-file">Open File...</button>
          <button class="btn btn-secondary" id="wr-import-note">Import Note...</button>
          <button class="btn btn-secondary" id="wr-insert-photo">Insert Photo...</button>
          <button class="btn btn-secondary" id="wr-translate">Translate</button>
          <button class="btn btn-secondary" id="wr-to-slides">→ Slides</button>
          <button class="btn btn-secondary" id="wr-share">Send To...</button>
          <button class="btn btn-primary" id="wr-save">Save</button>
          <button class="btn btn-secondary" id="wr-export-md">Export .md</button>
          <button class="btn btn-secondary" id="wr-print">Print</button>
        </div>
      </div>
      <div id="wr-draft-banner" class="hidden" style="padding:6px 12px;background:var(--accent-soft);border-bottom:1px solid var(--divider);display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;">
        <span id="wr-draft-msg">Unsaved local draft found.</span>
        <div style="display:flex;gap:6px;">
          <button class="btn btn-primary" id="wr-draft-restore" style="min-height:24px;padding:2px 9px;font-size:11.5px;">Restore Draft</button>
          <button class="btn btn-secondary" id="wr-draft-discard" style="min-height:24px;padding:2px 9px;font-size:11.5px;">Discard</button>
        </div>
      </div>
      <div class="app-scroll" style="background:var(--surface-input);">
        <div id="wr-page" contenteditable="true" style="max-width:700px; min-height:420px; margin:8px auto; padding:28px 34px; border-radius:12px; background:var(--surface-app); border:1px solid var(--divider); outline:none; line-height:1.7; font-size:15px;">
          <h2>Untitled Document</h2>
          <p>Start writing in Writer...</p>
        </div>
      </div>
      <div class="finder-statusbar">
        <span id="wr-file-lbl">Document.html</span>
        <span id="wr-stats">0 words</span>
      </div>
    </div>
  `;

  const page = container.querySelector('#wr-page');
  const fileLbl = container.querySelector('#wr-file-lbl');
  const statsEl = container.querySelector('#wr-stats');
  const draftBanner = container.querySelector('#wr-draft-banner');
  const draftMsg = container.querySelector('#wr-draft-msg');

  function updateStats() {
    const txt = page.innerText || '';
    const words = txt.trim() ? txt.trim().split(/\s+/).length : 0;
    statsEl.textContent = `${words} words · ${Math.max(1, Math.ceil(words / 200))} min read`;
    fileLbl.textContent = `${fileName}${dirty ? ' (unsaved)' : ''}`;
    winObj.setTitle(`Writer — ${fileName}${dirty ? ' •' : ''}`);
  }

  async function openNode(id) {
    if (!id) return updateStats();
    const n = await vfs.getNode(id);
    if (!n) return;
    nodeId = n.id;
    fileName = n.name;
    if (/\.html?$/i.test(n.name)) {
      page.innerHTML = n.content || '<p></p>';
    } else {
      page.innerHTML = String(n.content || '')
        .split('\n')
        .map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`)
        .join('');
    }
    dirty = false;
    updateStats();
  }

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.nodeId) {
      await openNode(ctx.nodeId);
      return;
    }
    if (ctx.html || ctx.text) {
      nodeId = null;
      if (ctx.title) fileName = `${ctx.title.replace(/[^a-z0-9._-]/gi, '_')}.html`;
      if (ctx.html) {
        page.innerHTML = ctx.html;
      } else {
        const heading = ctx.title ? `<h2>${escapeHtml(ctx.title)}</h2>` : '';
        page.innerHTML = heading + String(ctx.text || '').split('\n').map((l) => `<p>${escapeHtml(l) || '<br>'}</p>`).join('');
      }
      dirty = true;
      updateStats();
    }
  }

  container.querySelectorAll('.wr-fmt').forEach((b) =>
    b.addEventListener('click', () => {
      page.focus();
      document.execCommand(b.dataset.cmd, false, b.dataset.val || null);
      dirty = true;
      updateStats();
    })
  );

  page.addEventListener('input', () => {
    dirty = true;
    updateStats();
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 450);
  });

  container.querySelector('#wr-insert-table').addEventListener('click', () => {
    page.focus();
    page.insertAdjacentHTML(
      'beforeend',
      `<table style="width:100%;border-collapse:collapse;margin:10px 0;">
        <tr><th style="border:1px solid #64748b;padding:6px;">Column A</th><th style="border:1px solid #64748b;padding:6px;">Column B</th><th style="border:1px solid #64748b;padding:6px;">Column C</th></tr>
        <tr><td style="border:1px solid #64748b;padding:6px;">Item 1</td><td style="border:1px solid #64748b;padding:6px;">Detail</td><td style="border:1px solid #64748b;padding:6px;">Notes</td></tr>
      </table>`
    );
    dirty = true;
    updateStats();
  });

  container.querySelector('#wr-find-replace').addEventListener('click', async () => {
    const vals = await dialogService.form({
      title: 'Find & Replace in Document',
      badge: 'Writer',
      fields: [
        { name: 'find', label: 'Find text', value: '', placeholder: 'Text to find' },
        { name: 'replace', label: 'Replace with', value: '', placeholder: 'Replacement text' },
      ],
      confirmLabel: 'Replace All',
    });
    if (!vals || !vals.find) return;
    const html = page.innerHTML;
    const safeFind = vals.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const nextHtml = html.replace(new RegExp(safeFind, 'g'), escapeHtml(vals.replace ?? ''));
    if (nextHtml !== html) {
      page.innerHTML = nextHtml;
      dirty = true;
      updateStats();
    }
  });

  container.querySelector('#wr-open-file').addEventListener('click', async () => {
    const picked = await pickFromApp('file', { filter: 'text', title: 'Open Document in Writer' });
    if (picked) await openNode(picked.nodeId);
  });

  container.querySelector('#wr-import-note').addEventListener('click', async () => {
    const picked = await pickFromApp('note', { title: 'Import Note into Writer' });
    if (picked) {
      await applyContext({ title: picked.title, text: picked.body, html: picked.html || undefined });
    }
  });

  container.querySelector('#wr-insert-photo').addEventListener('click', async () => {
    const picked = await pickFromApp('photo', { title: 'Insert Photo into Document' });
    if (picked?.src) {
      page.focus();
      page.insertAdjacentHTML('beforeend', `<p><img src="${picked.src}" alt="${escapeHtml(picked.title)}" style="max-width:100%;border-radius:10px;" /></p>`);
      dirty = true;
      updateStats();
    }
  });

  container.querySelector('#wr-translate').addEventListener('click', () => {
    bus.emit('app:launch', { appId: 'translate', context: { text: page.innerText || '' } });
  });

  container.querySelector('#wr-to-slides').addEventListener('click', () => {
    bus.emit('app:launch', {
      appId: 'slides',
      context: { createSlide: { title: fileName.replace(/\.[^.]+$/, ''), body: (page.innerText || '').slice(0, 600) } },
    });
  });

  container.querySelector('#wr-share').addEventListener('click', () => {
    openHandoffSheet({ sourceApp: 'writer', nodeId, title: fileName, text: page.innerText || '', html: page.innerHTML });
  });

  container.querySelector('#wr-save').addEventListener('click', async () => {
    const payload = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(fileName)}</title></head><body>${page.innerHTML}</body></html>`;
    if (nodeId) {
      await vfs.updateFile(nodeId, { content: payload });
    } else {
      const target = await dialogService.saveAs({
        title: 'Save Writer Document',
        defaultName: fileName,
        defaultFolderId: ROOT_IDS.DOCUMENTS,
      });
      if (!target || !target.name) return;
      fileName = target.name;
      const created = await vfs.createFile(target.parentId, fileName, payload, 'text/html');
      nodeId = created.id;
    }
    dirty = false;
    clearDraft();
    draftBanner?.classList.add('hidden');
    updateStats();
    sysState.pushNotification('Writer', `Saved "${fileName}".`);
  });

  container.querySelector('#wr-export-md').addEventListener('click', async () => {
    const mdName = `${fileName.replace(/\.[^.]+$/, '')}.md`;
    await vfs.createFile(ROOT_IDS.DOCUMENTS, mdName, page.innerText || '', 'text/markdown');
    sysState.pushNotification('Writer', `Saved "${mdName}" to Documents.`, { appId: 'finder', context: { folderId: ROOT_IDS.DOCUMENTS } });
  });

  container.querySelector('#wr-print').addEventListener('click', () => window.print());

  page.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      container.querySelector('#wr-save').click();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      container.querySelector('#wr-open-file').click();
    }
  });

  container.querySelector('#wr-draft-restore')?.addEventListener('click', () => {
    const d = readDraft();
    if (d?.html) {
      page.innerHTML = d.html;
      if (d.fileName) fileName = d.fileName;
      nodeId = d.nodeId || nodeId;
      dirty = true;
      updateStats();
    }
    draftBanner?.classList.add('hidden');
  });
  container.querySelector('#wr-draft-discard')?.addEventListener('click', () => {
    clearDraft();
    draftBanner?.classList.add('hidden');
  });

  const offMenu = bus.on('app:menu-action', ({ appId, windowId, action }) => {
    if (appId !== 'writer') return;
    if (windowId && winObj?.id && windowId !== winObj.id) return;
    if (action === 'new') {
      nodeId = null;
      fileName = 'Document.html';
      page.innerHTML = '<h2>Untitled Document</h2><p>Start writing in Writer...</p>';
      dirty = false;
      clearDraft();
      draftBanner?.classList.add('hidden');
      updateStats();
    } else if (action === 'save') {
      container.querySelector('#wr-save')?.click();
    } else if (action === 'preview') {
      container.querySelector('#wr-print')?.click();
    }
  });

  if (nodeId) openNode(nodeId);
  else if (launchContext?.html || launchContext?.text) applyContext(launchContext);
  else {
    updateStats();
    const existingDraft = readDraft();
    if (existingDraft?.html && existingDraft.savedAt) {
      draftMsg.textContent = `Unsaved draft from ${new Date(existingDraft.savedAt).toLocaleString()} (${existingDraft.fileName || 'Document.html'}).`;
      draftBanner?.classList.remove('hidden');
    }
  }

  return {
    cleanup: () => {
      clearTimeout(draftTimer);
      offMenu();
    },
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => ({ sourceApp: 'writer', nodeId, title: fileName, text: page.innerText || '', html: page.innerHTML }),
  };
}

export function evaluateSheetFormula(raw, grid, visited = new Set()) {
  const s = String(raw ?? '').trim();
  if (!s.startsWith('=')) return raw;
  const expr = s.slice(1).trim();

  const colRowToIdx = (ref) => {
    const m = /^\$?([A-Z])\$?(\d+)$/i.exec(ref);
    if (!m) return null;
    const c = m[1].toUpperCase().charCodeAt(0) - 65;
    const r = parseInt(m[2], 10) - 1;
    if (r < 0 || r >= grid.length || c < 0 || c >= (grid[0]?.length || 0)) return null;
    return [r, c];
  };

  const getRawEval = (r, c) => {
    const key = `${r},${c}`;
    if (visited.has(key)) return '';
    const nextVisited = new Set(visited);
    nextVisited.add(key);
    return evaluateSheetFormula(grid[r]?.[c] ?? '', grid, nextVisited);
  };

  const getNum = (r, c) => {
    const val = getRawEval(r, c);
    const n = parseFloat(val);
    return Number.isFinite(n) ? n : 0;
  };

  const expandRangeCoords = (aRef, bRef) => {
    const a = colRowToIdx(aRef);
    const b = colRowToIdx(bRef);
    if (!a || !b) return [];
    const coords = [];
    for (let r = Math.min(a[0], b[0]); r <= Math.max(a[0], b[0]); r++) {
      for (let c = Math.min(a[1], b[1]); c <= Math.max(a[1], b[1]); c++) {
        coords.push([r, c]);
      }
    }
    return coords;
  };

  const expandRange = (aRef, bRef) => expandRangeCoords(aRef, bRef).map(([r, c]) => getNum(r, c));

  try {
    let resolved = expr.replace(/(SUM|AVG|AVERAGE|COUNT|MIN|MAX)\(\s*(\$?[A-Z]\$?\d+)\s*:\s*(\$?[A-Z]\$?\d+)\s*\)/gi, (_, fn, a, b) => {
      const u = fn.toUpperCase();
      if (u === 'COUNT') {
        const coords = expandRangeCoords(a, b);
        const count = coords.reduce((acc, [r, c]) => {
          const val = String(getRawEval(r, c) ?? '').trim();
          if (!val) return acc;
          return Number.isFinite(Number(val)) ? acc + 1 : acc;
        }, 0);
        return String(count);
      }
      const vals = expandRange(a, b);
      if (vals.length === 0) return '0';
      if (u === 'SUM') return String(vals.reduce((x, y) => x + y, 0));
      if (u === 'AVG' || u === 'AVERAGE') return String(vals.reduce((x, y) => x + y, 0) / vals.length);
      if (u === 'MIN') return String(Math.min(...vals));
      return String(Math.max(...vals));
    });
    resolved = resolved.replace(/(^|[^A-Z0-9_$])(\$?[A-Z]\$?\d+)\b/gi, (full, prefix, ref) => {
      const idx = colRowToIdx(ref);
      return prefix + (idx ? String(getNum(idx[0], idx[1])) : '0');
    });
    if (!/^[0-9+\-*/().\s]+$/.test(resolved)) return '#ERR';
    const out = Function(`"use strict"; return (${resolved});`)();
    return Number.isFinite(out) ? String(Number(out.toFixed(4))) : '#ERR';
  } catch {
    return '#ERR';
  }
}

export function mountSheets(container, winObj, launchContext) {
  winObj.setTitle('Sheets');
  let grid = [
    ['Item', 'Q1', 'Q2', 'Total'],
    ['Design', '120', '145', '=SUM(B2:C2)'],
    ['Engineering', '210', '260', '=SUM(B3:C3)'],
    ['QA', '80', '95', '=SUM(B4:C4)'],
    ['Grand Total', '=SUM(B2:B4)', '=SUM(C2:C4)', '=SUM(D2:D4)'],
  ];
  let sel = [0, 0];
  let copiedCell = null;
  let rowFilter = '';
  const undoStack = [];
  const redoStack = [];
  function snapshotGrid() {
    undoStack.push(JSON.stringify(grid));
    if (undoStack.length > 30) undoStack.shift();
    redoStack.length = 0;
  }

  function toCsvText() {
    return grid.map((r) => r.map((c) => evaluateSheetFormula(c, grid)).join(',')).join('\n');
  }

  function applyCsvText(csv) {
    const parsed = String(csv || '')
      .trim()
      .split(/\r?\n/)
      .map((row) => row.split(',').map((c) => c.trim()));
    if (parsed.length && parsed[0].length) {
      grid = parsed;
      return true;
    }
    return false;
  }

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.nodeId) {
      const n = await vfs.getNode(ctx.nodeId);
      if (n && typeof n.content === 'string') applyCsvText(n.content);
    } else if (ctx.csvText) {
      applyCsvText(ctx.csvText);
    } else if (Array.isArray(ctx.appendRow)) {
      const colCount = Math.max(grid[0]?.length || 4, ctx.appendRow.length);
      const row = Array.from({ length: colCount }, (_, i) => String(ctx.appendRow[i] ?? ''));
      grid.push(row);
      await save();
    }
    render();
  }

  async function load() {
    grid = await getAppData('zenith_sheets_grid_v1', grid);
    if (launchContext?.nodeId || launchContext?.csvText || Array.isArray(launchContext?.appendRow)) {
      await applyContext(launchContext);
      return;
    }
    render();
  }

  async function save() {
    await setAppData('zenith_sheets_grid_v1', grid);
  }

  function renderChartSvg() {
    const labels = [];
    const vals = [];
    for (let r = 1; r < grid.length; r++) {
      const n = parseFloat(evaluateSheetFormula(grid[r][grid[r].length - 1], grid));
      if (Number.isFinite(n)) {
        labels.push(grid[r][0] || `Row ${r + 1}`);
        vals.push(n);
      }
    }
    if (!vals.length) return '';
    const maxV = Math.max(1, ...vals);
    const barW = Math.max(24, Math.floor(320 / vals.length) - 10);
    return `
      <svg viewBox="0 0 360 110" style="width:100%; max-width:380px; height:110px; background:var(--surface-input); border-radius:10px;">
        ${vals
          .map((v, i) => {
            const h = Math.max(6, Math.round((v / maxV) * 74));
            const x = 16 + i * (barW + 10);
            const y = 86 - h;
            return `<rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="4" fill="var(--accent)"/>
                    <text x="${x + barW / 2}" y="102" font-size="9" text-anchor="middle" fill="currentColor">${escapeHtml(String(labels[i]).slice(0, 8))}</text>`;
          })
          .join('')}
      </svg>`;
  }

  function render() {
    const colCount = grid[0]?.length || 4;
    const activeVal = grid[sel[0]]?.[sel[1]] ?? '';

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
          <div style="display:flex; gap:6px; align-items:center; flex:1;">
            <strong style="font-size:12px;">${String.fromCharCode(65 + sel[1])}${sel[0] + 1}:</strong>
            <input class="app-input mono" id="sh-fx" value="${escapeHtml(activeVal)}" placeholder="Value or =SUM(B2:C2)" style="flex:1;" />
          </div>
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            <input class="app-input" id="sh-filter" value="${escapeHtml(rowFilter)}" placeholder="Filter rows..." style="width:110px;" />
            <button class="btn btn-secondary" id="sh-undo" ${undoStack.length ? '' : 'disabled'}>Undo</button>
            <button class="btn btn-secondary" id="sh-redo" ${redoStack.length ? '' : 'disabled'}>Redo</button>
            <button class="btn btn-secondary" id="sh-copy-cell">Copy</button>
            <button class="btn btn-secondary" id="sh-paste-cell" ${copiedCell !== null ? '' : 'disabled'}>Paste</button>
            <button class="btn btn-secondary" id="sh-import-csv">Import CSV...</button>
            <button class="btn btn-secondary" id="sh-paste-clip">Paste Clip...</button>
            <button class="btn btn-secondary" id="sh-add-row">+ Row</button>
            <button class="btn btn-secondary" id="sh-del-row" ${grid.length > 2 ? '' : 'disabled'}>- Row</button>
            <button class="btn btn-secondary" id="sh-add-col">+ Col</button>
            <button class="btn btn-secondary" id="sh-del-col" ${colCount > 2 ? '' : 'disabled'}>- Col</button>
            <button class="btn btn-secondary" id="sh-sort">Sort Col</button>
            <button class="btn btn-secondary" id="sh-share">Send To...</button>
            <button class="btn btn-primary" id="sh-export-csv">Export CSV</button>
          </div>
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px;">
          <div style="overflow:auto;">
            <table class="sheets-table">
              <thead>
                <tr>
                  <th>#</th>
                  ${Array.from({ length: colCount }, (_, c) => `<th>${String.fromCharCode(65 + c)}</th>`).join('')}
                </tr>
              </thead>
              <tbody>
                ${grid
                  .map((row, r) => {
                    if (
                      r > 0 &&
                      rowFilter.trim() &&
                      !row.some((c) => String(evaluateSheetFormula(c, grid)).toLowerCase().includes(rowFilter.trim().toLowerCase()))
                    ) {
                      return '';
                    }
                    return `
                  <tr>
                    <th>${r + 1}</th>
                    ${row
                      .map((cell, c) => {
                        const disp = evaluateSheetFormula(cell, grid);
                        const isSel = r === sel[0] && c === sel[1];
                        return `<td class="${isSel ? 'selected' : ''}" data-r="${r}" data-c="${c}">
                                  <input class="sh-cell" data-r="${r}" data-c="${c}" value="${escapeHtml(isSel ? cell : disp)}" />
                                </td>`;
                      })
                      .join('')}
                  </tr>`;
                  })
                  .join('')}
              </tbody>
            </table>
          </div>
          <div>${renderChartSvg()}</div>
        </div>
      </div>
    `;

    const fxEl = container.querySelector('#sh-fx');
    fxEl.addEventListener('change', async () => {
      snapshotGrid();
      grid[sel[0]][sel[1]] = fxEl.value;
      await save();
      render();
    });

    const fltEl = container.querySelector('#sh-filter');
    fltEl.addEventListener('input', () => {
      rowFilter = fltEl.value;
      render();
      container.querySelector('#sh-filter')?.focus();
    });

    container.querySelector('#sh-undo').addEventListener('click', async () => {
      if (!undoStack.length) return;
      redoStack.push(JSON.stringify(grid));
      grid = JSON.parse(undoStack.pop());
      await save();
      render();
    });

    container.querySelector('#sh-redo').addEventListener('click', async () => {
      if (!redoStack.length) return;
      undoStack.push(JSON.stringify(grid));
      grid = JSON.parse(redoStack.pop());
      await save();
      render();
    });

    container.querySelectorAll('.sh-cell').forEach((inp) => {
      inp.addEventListener('focus', () => {
        const r = Number(inp.dataset.r);
        const c = Number(inp.dataset.c);
        if (sel[0] !== r || sel[1] !== c) {
          sel = [r, c];
          fxEl.value = grid[r][c] ?? '';
          inp.value = grid[r][c] ?? '';
        }
      });
      inp.addEventListener('change', async () => {
        snapshotGrid();
        const r = Number(inp.dataset.r);
        const c = Number(inp.dataset.c);
        grid[r][c] = inp.value;
        await save();
        render();
      });
    });

    container.querySelector('#sh-copy-cell').addEventListener('click', () => {
      copiedCell = String(grid[sel[0]]?.[sel[1]] ?? '');
      sysState.showToast('Cell Copied', `Copied ${String.fromCharCode(65 + sel[1])}${sel[0] + 1}.`);
      render();
    });
    container.querySelector('#sh-paste-cell').addEventListener('click', async () => {
      if (copiedCell === null) return;
      snapshotGrid();
      grid[sel[0]][sel[1]] = copiedCell;
      await save();
      render();
    });
    container.querySelector('#sh-import-csv').addEventListener('click', async () => {
      const picked = await pickFromApp('file', { filter: 'text', title: 'Import CSV / Table from Files' });
      if (picked?.content) {
        snapshotGrid();
        if (applyCsvText(picked.content)) {
          await save();
          render();
        }
      }
    });
    container.querySelector('#sh-paste-clip').addEventListener('click', async () => {
      const picked = await pickFromApp('clipboard', { title: 'Paste Value into Active Cell' });
      if (picked?.text) {
        snapshotGrid();
        grid[sel[0]][sel[1]] = picked.text.trim();
        await save();
        render();
      }
    });
    container.querySelector('#sh-add-row').addEventListener('click', async () => {
      snapshotGrid();
      grid.push(Array(colCount).fill(''));
      await save();
      render();
    });
    container.querySelector('#sh-del-row').addEventListener('click', async () => {
      if (grid.length <= 2) return;
      snapshotGrid();
      const targetRow = Math.max(1, Math.min(sel[0], grid.length - 1));
      grid.splice(targetRow, 1);
      sel[0] = Math.min(sel[0], grid.length - 1);
      await save();
      render();
    });
    container.querySelector('#sh-add-col').addEventListener('click', async () => {
      if (colCount >= 12) return;
      snapshotGrid();
      grid.forEach((row, i) => row.push(i === 0 ? `Col ${colCount + 1}` : '0'));
      await save();
      render();
    });
    container.querySelector('#sh-del-col').addEventListener('click', async () => {
      if (colCount <= 2) return;
      snapshotGrid();
      const targetCol = Math.max(0, Math.min(sel[1], colCount - 1));
      grid.forEach((row) => row.splice(targetCol, 1));
      sel[1] = Math.min(sel[1], colCount - 2);
      await save();
      render();
    });
    container.querySelector('#sh-sort').addEventListener('click', async () => {
      snapshotGrid();
      const [hdr, ...rows] = grid;
      rows.sort((a, b) => String(a[sel[1]] || '').localeCompare(String(b[sel[1]] || ''), undefined, { numeric: true }));
      grid = [hdr, ...rows];
      await save();
      render();
    });
    container.querySelector('#sh-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'sheets', title: 'Zenith Spreadsheet', text: toCsvText() });
    });
    container.querySelector('#sh-export-csv').addEventListener('click', async () => {
      const csv = toCsvText();
      await vfs.createFile(ROOT_IDS.DOCUMENTS, `Sheet-${Date.now().toString(36)}.csv`, csv, 'text/csv');
      sysState.pushNotification('Sheets', 'Exported evaluated CSV to Documents.', { appId: 'finder', context: { folderId: ROOT_IDS.DOCUMENTS } });
    });
  }

  load();
  return {
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => ({ sourceApp: 'sheets', title: 'Zenith Spreadsheet', text: toCsvText() }),
  };
}

export function mountSlides(container, winObj, launchContext) {
  winObj.setTitle('Slides');
  let slides = [
    { id: 's1', layout: 'title', title: 'Zenith OS Overview', body: 'Modular Web Desktop & Creative Suite', notes: 'Welcome attendees.' },
    { id: 's2', layout: 'bullets', title: 'Core Architecture', body: '• IndexedDB Persistent VFS\n• Multi-Workspace Window Manager\n• Adaptive Themes & Accessibility', notes: 'Cover persistence highlights.' },
  ];
  let idx = 0;
  let presenting = false;

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.createSlide) {
      slides.push({
        id: `s_${Date.now().toString(36)}`,
        layout: ctx.createSlide.layout || 'bullets',
        title: ctx.createSlide.title || 'New Slide',
        body: ctx.createSlide.body || '',
        notes: ctx.createSlide.notes || '',
      });
      idx = slides.length - 1;
      await save();
    } else if (Array.isArray(ctx.slides) && ctx.slides.length) {
      slides = ctx.slides;
      idx = 0;
      await save();
    }
    render();
  }

  async function load() {
    slides = await getAppData('zenith_slides_v1', slides);
    if (launchContext?.createSlide || launchContext?.slides) {
      await applyContext(launchContext);
      return;
    }
    render();
  }
  async function save() {
    await setAppData('zenith_slides_v1', slides);
  }

  function deckAsText() {
    return slides.map((sl, i) => `# Slide ${i + 1}: ${sl.title}\n${sl.body}`).join('\n\n');
  }

  function render() {
    const s = slides[idx] || slides[0];
    if (presenting) {
      container.innerHTML = `
        <div style="flex:1; height:100%; display:flex; flex-direction:column; justify-content:center; align-items:center; background:#090d16; color:#f8fafc; padding:36px; text-align:center; gap:18px;">
          <div style="font-size:34px; font-weight:800;">${escapeHtml(s.title)}</div>
          <div style="font-size:18px; line-height:1.7; white-space:pre-wrap; max-width:680px; color:#cbd5e1;">${escapeHtml(s.body)}</div>
          <div style="margin-top:auto; display:flex; gap:10px; align-items:center;">
            <button class="btn btn-secondary" id="sl-prev" ${idx === 0 ? 'disabled' : ''}>← Prev</button>
            <span style="font-size:12px;">${idx + 1} / ${slides.length}</span>
            <button class="btn btn-secondary" id="sl-next" ${idx >= slides.length - 1 ? 'disabled' : ''}>Next →</button>
            <button class="btn btn-primary" id="sl-exit">Exit Present</button>
          </div>
        </div>`;
      container.querySelector('#sl-prev').addEventListener('click', () => {
        if (idx > 0) {
          idx -= 1;
          render();
        }
      });
      container.querySelector('#sl-next').addEventListener('click', () => {
        if (idx < slides.length - 1) {
          idx += 1;
          render();
        }
      });
      container.querySelector('#sl-exit').addEventListener('click', () => {
        presenting = false;
        render();
      });
      return;
    }

    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:190px;">
          <button class="btn btn-primary" id="sl-add" style="margin-bottom:6px;">+ New Slide</button>
          <button class="btn btn-secondary" id="sl-from-note" style="margin-bottom:8px;">+ From Note...</button>
          <div style="display:flex; flex-direction:column; gap:4px;">
            ${slides
              .map(
                (sl, i) => `<button class="notes-list-item ${i === idx ? 'active' : ''}" data-i="${i}"><strong>${i + 1}.</strong> ${escapeHtml(sl.title || 'Untitled')}</button>`
              )
              .join('')}
          </div>
        </aside>
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
            <select class="app-input" id="sl-layout">
              ${['title', 'bullets', 'quote'].map((l) => `<option value="${l}" ${l === s.layout ? 'selected' : ''}>Layout: ${l}</option>`).join('')}
            </select>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-secondary" id="sl-move-up" ${idx === 0 ? 'disabled' : ''}>↑ Up</button>
              <button class="btn btn-secondary" id="sl-move-dn" ${idx >= slides.length - 1 ? 'disabled' : ''}>↓ Down</button>
              <button class="btn btn-secondary" id="sl-to-writer">→ Writer</button>
              <button class="btn btn-secondary" id="sl-export-html">Export .html</button>
              <button class="btn btn-secondary" id="sl-share">Send To...</button>
              <button class="btn btn-primary" id="sl-present">▶ Present</button>
              <button class="btn btn-danger" id="sl-del" ${slides.length <= 1 ? 'disabled' : ''}>Delete Slide</button>
            </div>
          </div>
          <div class="app-scroll" style="display:flex; flex-direction:column; gap:10px;">
            <input class="app-input" id="sl-title" value="${escapeHtml(s.title)}" style="font-size:18px; font-weight:700;" placeholder="Slide Title" />
            <textarea class="app-input" id="sl-body" rows="7" placeholder="Slide Content..." style="line-height:1.6;">${escapeHtml(s.body)}</textarea>
            <input class="app-input" id="sl-notes" value="${escapeHtml(s.notes || '')}" placeholder="Speaker Notes..." />
          </div>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-i]').forEach((b) =>
      b.addEventListener('click', () => {
        idx = Number(b.dataset.i);
        render();
      })
    );
    container.querySelector('#sl-move-up').addEventListener('click', async () => {
      if (idx <= 0) return;
      [slides[idx - 1], slides[idx]] = [slides[idx], slides[idx - 1]];
      idx -= 1;
      await save();
      render();
    });
    container.querySelector('#sl-move-dn').addEventListener('click', async () => {
      if (idx >= slides.length - 1) return;
      [slides[idx + 1], slides[idx]] = [slides[idx], slides[idx + 1]];
      idx += 1;
      await save();
      render();
    });
    container.querySelector('#sl-export-html').addEventListener('click', async () => {
      const doc = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Zenith Deck</title><style>body{font-family:sans-serif;background:#0f172a;color:#f8fafc;padding:32px;}section{background:#1e293b;border-radius:14px;padding:24px;margin-bottom:20px;}</style></head><body>${slides
        .map((sl, i) => `<section><h2>${i + 1}. ${escapeHtml(sl.title)}</h2><pre style="white-space:pre-wrap;font:inherit;">${escapeHtml(sl.body)}</pre></section>`)
        .join('')}</body></html>`;
      await vfs.createFile(ROOT_IDS.DOCUMENTS, `Deck-${Date.now().toString(36)}.html`, doc, 'text/html');
      sysState.pushNotification('Slides', 'Exported HTML deck to Documents.', { appId: 'finder', context: { folderId: ROOT_IDS.DOCUMENTS } });
    });
    container.querySelector('#sl-add').addEventListener('click', async () => {
      slides.push({ id: `s_${Date.now().toString(36)}`, layout: 'bullets', title: 'New Slide', body: '• Key point', notes: '' });
      idx = slides.length - 1;
      await save();
      render();
    });
    container.querySelector('#sl-from-note').addEventListener('click', async () => {
      const picked = await pickFromApp('note', { title: 'Create Slide from Note' });
      if (!picked) return;
      slides.push({ id: `s_${Date.now().toString(36)}`, layout: 'bullets', title: picked.title || 'Note Slide', body: picked.body || '', notes: '' });
      idx = slides.length - 1;
      await save();
      render();
    });
    container.querySelector('#sl-to-writer').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'writer', context: { title: 'Presentation_Draft', text: deckAsText() } });
    });
    container.querySelector('#sl-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'slides', title: s.title || 'Zenith Slides Deck', text: deckAsText() });
    });
    container.querySelector('#sl-present').addEventListener('click', () => {
      presenting = true;
      render();
    });
    container.querySelector('#sl-del').addEventListener('click', async () => {
      if (slides.length <= 1) return;
      slides.splice(idx, 1);
      idx = Math.max(0, idx - 1);
      await save();
      render();
    });
    const upd = async () => {
      s.layout = container.querySelector('#sl-layout').value;
      s.title = container.querySelector('#sl-title').value;
      s.body = container.querySelector('#sl-body').value;
      s.notes = container.querySelector('#sl-notes').value;
      await save();
    };
    container.querySelector('#sl-layout').addEventListener('change', upd);
    container.querySelector('#sl-title').addEventListener('input', upd);
    container.querySelector('#sl-body').addEventListener('input', upd);
    container.querySelector('#sl-notes').addEventListener('input', upd);
  }

  load();
  return {
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => ({ sourceApp: 'slides', title: slides[idx]?.title || 'Slides', text: deckAsText() }),
  };
}
