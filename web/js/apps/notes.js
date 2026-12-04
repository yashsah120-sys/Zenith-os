import { STORES, dbGetAll, dbPut, dbDelete, prefsStorage } from '../core/storage.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';

const NOTE_FOLDERS_KEY = 'aether_note_folders_v1';

export async function ensureSeededNotes() {
  const notes = await dbGetAll(STORES.NOTES);
  if (notes.length > 0) return;
  const now = Date.now();
  await dbPut(STORES.NOTES, {
    id: 'note_welcome',
    title: 'Zenith OS Workspace Notes',
    folder: 'Personal',
    body: 'Capture ideas, meeting notes, and checklists here.\n\nEverything saves automatically to IndexedDB and stays intact when you refresh or reopen the browser.',
    html: '<p>Capture ideas, meeting notes, and checklists here.</p><p>Everything saves automatically to <b>IndexedDB</b> and stays intact when you refresh or reopen the browser.</p>',
    pinned: true,
    updatedAt: now,
  });
}

export function mountNotes(container, winObj, launchContext) {
  let notes = [];
  let folders = prefsStorage.get(NOTE_FOLDERS_KEY, ['Personal', 'Work', 'Ideas']);
  let activeFolder = 'All';
  let activeId = launchContext?.noteId || null;
  let searchQuery = '';

  container.innerHTML = `
    <div class="app-shell responsive-collapse">
      <aside class="app-sidebar" style="width:230px;">
        <div class="sidebar-section-label" style="display:flex; justify-content:space-between; align-items:center;">
          <span>Folders</span>
          <button class="btn btn-secondary" id="notes-add-folder" style="padding:1px 7px; min-height:20px; font-size:11px;">+</button>
        </div>
        <div id="notes-folders" style="display:flex; flex-direction:column; gap:2px; margin-bottom:8px;"></div>
        <div style="display:flex; gap:6px; margin-bottom:8px;">
          <input type="search" class="app-input" id="notes-search" placeholder="Search notes..." style="flex:1; min-width:0;" />
          <button class="btn btn-primary" id="notes-new" title="New Note">+</button>
        </div>
        <div id="notes-list" style="display:flex; flex-direction:column; gap:4px;"></div>
      </aside>
      <div class="app-main">
        <div class="app-toolbar" style="justify-content:space-between;">
          <div style="display:flex; gap:4px; flex-wrap:wrap;">
            <button class="btn btn-secondary fmt-btn" data-cmd="bold" title="Bold"><b>B</b></button>
            <button class="btn btn-secondary fmt-btn" data-cmd="italic" title="Italic"><i>I</i></button>
            <button class="btn btn-secondary fmt-btn" data-cmd="underline" title="Underline"><u>U</u></button>
            <button class="btn btn-secondary fmt-btn" data-cmd="formatBlock" data-val="H3" title="Heading">H</button>
            <button class="btn btn-secondary fmt-btn" data-cmd="insertUnorderedList" title="Bullet List">• List</button>
            <button class="btn btn-secondary" id="notes-check-btn" title="Insert Checklist Item">☑ Task</button>
            <button class="btn btn-secondary" id="notes-photo-btn" title="Insert Photo from Photos Library">🖼 Photo</button>
            <button class="btn btn-secondary" id="notes-clip-btn" title="Insert from Universal Clipboard">📋 Clip</button>
          </div>
          <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            <span id="notes-status" style="font-size:11.5px; color:var(--text-secondary);">Saved</span>
            <select class="app-input" id="note-folder-select" style="padding:4px 7px; font-size:12px;"></select>
            <button class="btn btn-secondary" id="notes-pin">Pin</button>
            <button class="btn btn-secondary" id="notes-share">Send To...</button>
            <button class="btn btn-secondary" id="notes-export">Save to Files</button>
            <button class="btn btn-secondary" id="notes-download">Download</button>
            <button class="btn btn-danger" id="notes-delete">Delete</button>
          </div>
        </div>
        <input id="note-title-input" class="notes-editor-title" placeholder="Note Title" />
        <div id="note-body-rich" class="notes-editor-body" contenteditable="true" style="overflow-y:auto;" data-placeholder="Start typing your note..."></div>
      </div>
    </div>
  `;

  const foldersEl = container.querySelector('#notes-folders');
  const folderSelect = container.querySelector('#note-folder-select');
  const listEl = container.querySelector('#notes-list');
  const searchEl = container.querySelector('#notes-search');
  const titleEl = container.querySelector('#note-title-input');
  const richEl = container.querySelector('#note-body-rich');
  const statusEl = container.querySelector('#notes-status');
  const pinBtn = container.querySelector('#notes-pin');

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.createNote) {
      const cn = ctx.createNote;
      const folder = cn.folder || 'Shared';
      if (!folders.includes(folder)) {
        folders.push(folder);
        prefsStorage.set(NOTE_FOLDERS_KEY, folders);
      }
      const created = {
        id: `note_${Date.now().toString(36)}`,
        title: cn.title || 'New Note',
        folder,
        body: cn.body || '',
        html: cn.html || plainToHtml(cn.body || ''),
        pinned: false,
        updatedAt: Date.now(),
      };
      await dbPut(STORES.NOTES, created);
      activeId = created.id;
      await load();
      return;
    }
    if (ctx.importNodeId) {
      const f = await vfs.getNode(ctx.importNodeId);
      if (f) {
        const isImg = f.mime?.startsWith('image/');
        const body = isImg ? `Image: ${f.name}` : String(f.content || '');
        const html = isImg ? `<p><img src="${f.content}" alt="${escapeHtml(f.name)}" style="max-width:100%;border-radius:10px;"/></p>` : plainToHtml(body);
        await applyContext({ createNote: { title: f.name, body, html, folder: 'Imported' } });
        return;
      }
    }
    if (ctx.noteId) {
      activeId = ctx.noteId;
      await load();
    }
  }

  async function load() {
    notes = await dbGetAll(STORES.NOTES);
    notes.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || b.updatedAt - a.updatedAt);
    if (!activeId && notes[0]) activeId = notes[0].id;
    renderFolders();
    renderList();
    renderEditor();
  }

  function renderFolders() {
    const allChoices = ['All', ...folders];
    foldersEl.innerHTML = allChoices
      .map(
        (f) =>
          `<button class="sidebar-item ${activeFolder === f ? 'active' : ''}" data-nf="${escapeHtml(f)}">${escapeHtml(f === 'All' ? 'All Notes' : f)}</button>`
      )
      .join('');
    foldersEl.querySelectorAll('[data-nf]').forEach((b) =>
      b.addEventListener('click', () => {
        activeFolder = b.dataset.nf;
        renderFolders();
        renderList();
      })
    );
    folderSelect.innerHTML = folders.map((f) => `<option value="${escapeHtml(f)}">${escapeHtml(f)}</option>`).join('');
  }

  function renderList() {
    const q = searchQuery.toLowerCase();
    const filtered = notes.filter((n) => {
      const fMatch = activeFolder === 'All' || (n.folder || 'Personal') === activeFolder;
      const qMatch = (n.title || '').toLowerCase().includes(q) || (n.body || '').toLowerCase().includes(q);
      return fMatch && qMatch;
    });
    listEl.innerHTML = filtered
      .map(
        (n) => `
      <button class="notes-list-item ${n.id === activeId ? 'active' : ''}" data-id="${n.id}">
        <div style="font-size:13px; font-weight:600; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
          ${n.pinned ? '📌 ' : ''}${escapeHtml(n.title || 'Untitled Note')}
        </div>
        <div style="font-size:11px; color:var(--text-secondary); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
          ${escapeHtml((n.body || 'No additional text').split('\n')[0])}
        </div>
      </button>`
      )
      .join('');

    listEl.querySelectorAll('.notes-list-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeId = btn.dataset.id;
        renderList();
        renderEditor();
      });
    });
  }

  function renderEditor() {
    const note = notes.find((n) => n.id === activeId);
    if (!note) {
      titleEl.value = '';
      richEl.innerHTML = '';
      titleEl.disabled = true;
      richEl.contentEditable = 'false';
      winObj.setTitle('Notes');
      return;
    }
    titleEl.disabled = false;
    richEl.contentEditable = 'true';
    titleEl.value = note.title || '';
    richEl.innerHTML = note.html || plainToHtml(note.body || '');
    folderSelect.value = note.folder || folders[0] || 'Personal';
    pinBtn.textContent = note.pinned ? 'Unpin' : 'Pin';
    winObj.setTitle(`Notes — ${note.title || 'Untitled'}`);
  }

  let saveTimer = null;
  function scheduleSave() {
    const note = notes.find((n) => n.id === activeId);
    if (!note) return;
    note.title = titleEl.value;
    note.html = richEl.innerHTML;
    note.body = richEl.innerText || '';
    note.folder = folderSelect.value || 'Personal';
    note.updatedAt = Date.now();
    statusEl.textContent = 'Saving...';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      await dbPut(STORES.NOTES, note);
      statusEl.textContent = `Saved ${new Date(note.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
      renderList();
    }, 220);
  }

  titleEl.addEventListener('input', scheduleSave);
  richEl.addEventListener('input', scheduleSave);
  folderSelect.addEventListener('change', scheduleSave);

  container.querySelectorAll('.fmt-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      richEl.focus();
      document.execCommand(btn.dataset.cmd, false, btn.dataset.val || null);
      scheduleSave();
    });
  });

  container.querySelector('#notes-check-btn').addEventListener('click', () => {
    richEl.focus();
    document.execCommand('insertHTML', false, '<div>☐ Task item</div>');
    scheduleSave();
  });

  container.querySelector('#notes-photo-btn').addEventListener('click', async () => {
    const p = await pickFromApp('photo', { title: 'Embed Photo in Note' });
    if (!p?.src) return;
    richEl.focus();
    document.execCommand('insertHTML', false, `<p><img src="${p.src}" alt="${escapeHtml(p.title)}" style="max-width:100%;border-radius:10px;"/></p>`);
    scheduleSave();
  });

  container.querySelector('#notes-clip-btn').addEventListener('click', async () => {
    const c = await pickFromApp('clipboard');
    if (!c?.text) return;
    richEl.focus();
    document.execCommand('insertText', false, c.text);
    scheduleSave();
  });

  container.querySelector('#notes-share').addEventListener('click', () => {
    const note = notes.find((n) => n.id === activeId);
    if (!note) return;
    openHandoffSheet({
      sourceApp: 'notes',
      title: note.title || 'Note',
      text: note.body || richEl.innerText || '',
      html: note.html || richEl.innerHTML,
    });
  });

  container.querySelector('#notes-add-folder').addEventListener('click', async () => {
    const name = await dialogService.prompt({
      title: 'New Notes Folder',
      message: 'Enter a folder name to organize notes:',
      defaultValue: 'Projects',
      placeholder: 'Folder name',
    });
    if (name && name.trim() && !folders.includes(name.trim())) {
      folders.push(name.trim());
      prefsStorage.set(NOTE_FOLDERS_KEY, folders);
      activeFolder = name.trim();
      renderFolders();
      renderList();
    }
  });

  searchEl.addEventListener('input', () => {
    searchQuery = searchEl.value;
    renderList();
  });

  container.querySelector('#notes-new').addEventListener('click', async () => {
    const folder = activeFolder === 'All' ? folders[0] || 'Personal' : activeFolder;
    const note = {
      id: `note_${Date.now().toString(36)}`,
      title: 'Untitled Note',
      folder,
      body: '',
      html: '',
      pinned: false,
      updatedAt: Date.now(),
    };
    await dbPut(STORES.NOTES, note);
    activeId = note.id;
    await load();
    titleEl.focus();
    titleEl.select();
  });

  pinBtn.addEventListener('click', async () => {
    const note = notes.find((n) => n.id === activeId);
    if (!note) return;
    note.pinned = !note.pinned;
    await dbPut(STORES.NOTES, note);
    await load();
  });

  container.querySelector('#notes-export').addEventListener('click', async () => {
    const note = notes.find((n) => n.id === activeId);
    if (!note) return;
    const filename = `${(note.title || 'Note').replace(/[^\w\- ]+/g, '')}.md`;
    await vfs.createFile(ROOT_IDS.DOCUMENTS, filename, `# ${note.title}\n\n${note.body}`, 'text/markdown');
    sysState.pushNotification('Notes', `Saved "${filename}" to Documents.`, { appId: 'finder', context: { folderId: ROOT_IDS.DOCUMENTS } });
  });

  container.querySelector('#notes-download').addEventListener('click', () => {
    const note = notes.find((n) => n.id === activeId);
    if (!note) return;
    const filename = `${(note.title || 'Note').replace(/[^\w\- ]+/g, '')}.html`;
    const docHtml = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(note.title)}</title></head><body><h1>${escapeHtml(note.title)}</h1>${note.html || plainToHtml(note.body)}</body></html>`;
    vfs.downloadNode({ type: 'file', name: filename, mime: 'text/html', content: docHtml });
  });

  container.querySelector('#notes-delete').addEventListener('click', async () => {
    if (!activeId) return;
    await dbDelete(STORES.NOTES, activeId);
    activeId = null;
    await load();
  });

  const offNotes = bus.on('notes:changed', () => load());
  const offMenu = bus.on('app:menu-action', ({ appId, windowId, action }) => {
    if (appId !== 'notes') return;
    if (windowId && winObj?.id && windowId !== winObj.id) return;
    if (action === 'new') container.querySelector('#notes-new')?.click();
    else if (action === 'save') scheduleSave();
    else if (action === 'export') container.querySelector('#notes-export')?.click();
  });
  if (launchContext?.createNote || launchContext?.importNodeId) {
    applyContext(launchContext);
  } else {
    load();
  }
  return {
    cleanup: () => {
      offNotes();
      offMenu();
    },
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => {
      const note = notes.find((n) => n.id === activeId);
      return {
        sourceApp: 'notes',
        title: note?.title || 'Notes',
        text: note?.body || '',
        html: note?.html || '',
      };
    },
  };
}

function plainToHtml(text) {
  return text
    .split('\n')
    .map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`)
    .join('');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
