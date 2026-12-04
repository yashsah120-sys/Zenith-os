import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';

const DRAFT_KEY = 'lumina_textedit_draft_v1';

export function mountTextEdit(container, winObj, launchContext) {
  let nodeId = launchContext?.nodeId || null;
  let fileName = launchContext?.title || 'Untitled.txt';
  let content = launchContext?.text || '';
  let mono = false;
  let dirty = Boolean(launchContext?.text);
  let draftTimer = null;

  let pendingDraft = null;
  if (!nodeId && typeof launchContext?.text !== 'string') {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.content === 'string' && parsed.content.length > 0) {
          pendingDraft = parsed;
        }
      }
    } catch {}
  }

  container.innerHTML = `
    <div class="app-main" style="height:100%;">
      <div class="app-toolbar" style="justify-content:space-between;flex-wrap:wrap;">
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <button class="btn btn-secondary" id="te-new">New</button>
          <button class="btn btn-secondary" id="te-open">Open File...</button>
          <button class="btn btn-primary" id="te-save">Save</button>
          <button class="btn btn-secondary" id="te-save-as">Save As</button>
          <button class="btn btn-secondary" id="te-download">Download</button>
          <button class="btn btn-secondary" id="te-share">Send To...</button>
        </div>
        <button class="btn btn-secondary" id="te-mono">Monospace</button>
      </div>
      <div id="te-draft-banner" class="${pendingDraft ? '' : 'hidden'}" style="padding:8px 12px;background:rgba(10,132,255,0.12);border-bottom:1px solid rgba(10,132,255,0.3);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;">
        <span>Unsaved draft recovered from last session (${pendingDraft?.name ? String(pendingDraft.name).replace(/[<>&]/g, '') : 'Untitled.txt'}).</span>
        <div style="display:flex;gap:6px;">
          <button type="button" class="btn btn-primary" id="te-draft-restore" style="min-height:24px;padding:2px 10px;font-size:11.5px;">Restore Draft</button>
          <button type="button" class="btn btn-secondary" id="te-draft-discard" style="min-height:24px;padding:2px 10px;font-size:11.5px;">Discard</button>
        </div>
      </div>
      <textarea id="te-area" class="textedit-textarea" placeholder="Start writing..."></textarea>
      <div class="finder-statusbar">
        <span id="te-file-label">Untitled.txt</span>
        <span id="te-stats">0 words · 0 chars</span>
      </div>
    </div>
  `;

  const area = container.querySelector('#te-area');
  const labelEl = container.querySelector('#te-file-label');
  const statsEl = container.querySelector('#te-stats');
  const monoBtn = container.querySelector('#te-mono');
  const draftBanner = container.querySelector('#te-draft-banner');
  if (content) area.value = content;

  function clearDraft() {
    clearTimeout(draftTimer);
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {}
    pendingDraft = null;
    draftBanner?.classList.add('hidden');
  }

  function scheduleDraftSave() {
    if (nodeId) return;
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => {
      try {
        if (area.value.length > 0) {
          localStorage.setItem(DRAFT_KEY, JSON.stringify({ name: fileName, content: area.value, savedAt: Date.now() }));
        } else {
          localStorage.removeItem(DRAFT_KEY);
        }
      } catch {}
    }, 450);
  }

  async function openById(id) {
    if (!id) {
      updateMeta();
      return;
    }
    const node = await vfs.getNode(id);
    if (!node) return;
    clearDraft();
    nodeId = node.id;
    fileName = node.name;
    content = typeof node.content === 'string' ? node.content : '';
    area.value = content;
    dirty = false;
    updateMeta();
  }

  function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.nodeId) {
      openById(ctx.nodeId);
    } else if (typeof ctx.text === 'string') {
      clearDraft();
      nodeId = null;
      fileName = ctx.title || 'Shared.txt';
      area.value = ctx.text;
      dirty = true;
      updateMeta();
    }
  }

  function updateMeta() {
    winObj.setTitle(`TextEdit — ${fileName}${dirty ? ' •' : ''}`);
    labelEl.textContent = `${fileName}${dirty ? ' (unsaved)' : ''}`;
    const text = area.value;
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    statsEl.textContent = `${words} words · ${text.length} chars`;
  }

  async function saveCurrent() {
    if (nodeId) {
      await vfs.updateFile(nodeId, { content: area.value });
    } else {
      const res = await dialogService.saveAs({
        title: 'Save Document',
        defaultName: fileName,
        defaultFolderId: ROOT_IDS.DOCUMENTS,
      });
      if (!res?.name?.trim()) return;
      fileName = res.name.trim();
      const created = await vfs.createFile(res.folderId || ROOT_IDS.DOCUMENTS, fileName, area.value, 'text/plain');
      nodeId = created.id;
    }
    clearDraft();
    dirty = false;
    updateMeta();
    sysState.pushNotification('TextEdit', `Saved "${fileName}".`);
  }

  async function openFilePicker() {
    const picked = await pickFromApp('file', { filter: 'text', title: 'Open Text File in TextEdit' });
    if (picked) await openById(picked.nodeId);
  }

  area.addEventListener('input', () => {
    dirty = true;
    updateMeta();
    scheduleDraftSave();
  });

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        saveCurrent();
      } else if (k === 'o') {
        e.preventDefault();
        openFilePicker();
      }
    }
  };
  container.addEventListener('keydown', onKeyDown);

  container.querySelector('#te-draft-restore')?.addEventListener('click', () => {
    if (!pendingDraft) return;
    fileName = pendingDraft.name || 'Untitled.txt';
    area.value = pendingDraft.content || '';
    dirty = true;
    draftBanner?.classList.add('hidden');
    updateMeta();
  });
  container.querySelector('#te-draft-discard')?.addEventListener('click', clearDraft);

  monoBtn.addEventListener('click', () => {
    mono = !mono;
    area.classList.toggle('mono', mono);
    monoBtn.classList.toggle('btn-primary', mono);
    monoBtn.classList.toggle('btn-secondary', !mono);
  });

  container.querySelector('#te-new').addEventListener('click', () => {
    clearDraft();
    nodeId = null;
    fileName = 'Untitled.txt';
    area.value = '';
    dirty = false;
    updateMeta();
  });

  container.querySelector('#te-open').addEventListener('click', openFilePicker);

  container.querySelector('#te-share').addEventListener('click', () => {
    openHandoffSheet({ sourceApp: 'textedit', nodeId, title: fileName, text: area.value });
  });

  container.querySelector('#te-save').addEventListener('click', saveCurrent);

  container.querySelector('#te-save-as').addEventListener('click', async () => {
    const res = await dialogService.saveAs({
      title: 'Save Copy As',
      defaultName: fileName,
      defaultFolderId: ROOT_IDS.DOCUMENTS,
    });
    if (!res?.name?.trim()) return;
    fileName = res.name.trim();
    const created = await vfs.createFile(res.folderId || ROOT_IDS.DOCUMENTS, fileName, area.value, 'text/plain');
    nodeId = created.id;
    clearDraft();
    dirty = false;
    updateMeta();
    sysState.pushNotification('TextEdit', `Saved "${fileName}" to Documents.`);
  });

  container.querySelector('#te-download').addEventListener('click', () => {
    vfs.downloadNode({ type: 'file', name: fileName, mime: 'text/plain', content: area.value });
  });

  if (nodeId) openById(nodeId);
  else updateMeta();

  return {
    cleanup: () => {
      clearTimeout(draftTimer);
      container.removeEventListener('keydown', onKeyDown);
    },
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => ({ sourceApp: 'textedit', nodeId, title: fileName, text: area.value }),
  };
}
