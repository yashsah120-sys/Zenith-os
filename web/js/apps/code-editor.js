import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { logActivity } from '../core/timeline.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';
import { openPublishWizardModal } from '../core/app-publisher.js';
import { dialogService } from '../core/dialogs.js';
import { createAppStorage } from '../core/storage.js';
import { createZip, uint8ToDataUrl } from '../core/zip.js';
import { validateExtensionManifest } from '../core/extensions.js';

function esc(s) {
  return String(s).replace(/[&<>]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[m]));
}

export function detectCodeLanguage(filename = '') {
  const lower = filename.toLowerCase();
  if (/\.html?$/.test(lower)) return 'html';
  if (/\.css$/.test(lower)) return 'css';
  if (/\.json$/.test(lower)) return 'json';
  if (/\.(js|mjs|ts|kt|java|c|cpp)$/.test(lower)) return 'js';
  if (/\.md$/.test(lower)) return 'md';
  return 'plain';
}

export function validateSyntaxStatic(code = '', lang = 'plain') {
  const src = String(code ?? '');
  const issues = [];
  if (lang === 'json') {
    try {
      JSON.parse(src);
    } catch (err) {
      const m = String(err?.message || '').match(/position\s+(\d+)/i);
      const pos = m ? Number(m[1]) : 0;
      const line = pos > 0 ? src.slice(0, pos).split('\n').length : 1;
      issues.push({ line, message: err?.message || 'Invalid JSON syntax.' });
    }
    return { ok: issues.length === 0, issues };
  }

  if (lang === 'js') {
    // Strip top-level ES module syntax so parse-only validation works without execution
    const hasModuleSyntax = /^\s*(import|export)\s/m.test(src);
    if (!hasModuleSyntax) {
      try {
        new Function(src); // Parse-only syntax check; never invoked
      } catch (err) {
        issues.push({ line: 1, message: err?.message || 'JavaScript syntax error.' });
      }
    } else {
      // Fallback delimiter/string check for ES modules
      const balanced = checkDelimiterBalance(src, true);
      if (balanced) issues.push(balanced);
    }
    return { ok: issues.length === 0, issues };
  }

  if (lang === 'css') {
    const balanced = checkDelimiterBalance(src, false);
    if (balanced) issues.push(balanced);
    return { ok: issues.length === 0, issues };
  }

  if (lang === 'html') {
    const voidTags = new Set(['!doctype', 'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
    const cleaned = src
      .replace(/<!--[\s\S]*?-->/g, (m) => '\n'.repeat((m.match(/\n/g) || []).length))
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => '\n'.repeat((m.match(/\n/g) || []).length));
    const stack = [];
    const tagRe = /<(\/?)([a-zA-Z!][a-zA-Z0-9-]*)(?:\s[^>]*)?(\/?)>/g;
    let match;
    while ((match = tagRe.exec(cleaned)) !== null) {
      const isClose = match[1] === '/';
      const tag = match[2].toLowerCase();
      const selfClose = match[3] === '/' || voidTags.has(tag) || tag.startsWith('!');
      const line = cleaned.slice(0, match.index).split('\n').length;
      if (isClose) {
        if (voidTags.has(tag)) continue;
        if (!stack.length || stack[stack.length - 1].tag !== tag) {
          issues.push({ line, message: `Unexpected closing </${tag}> tag.` });
          break;
        }
        stack.pop();
      } else if (!selfClose) {
        stack.push({ tag, line });
      }
    }
    if (issues.length === 0 && stack.length > 0) {
      const last = stack[stack.length - 1];
      issues.push({ line: last.line, message: `Unclosed <${last.tag}> tag.` });
    }
    return { ok: issues.length === 0, issues };
  }

  return { ok: true, issues: [] };
}

function checkDelimiterBalance(src, allowTemplates = false) {
  const stack = [];
  let inStr = null;
  let inLineComment = false;
  let inBlockComment = false;
  let line = 1;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    const next = src[i + 1];
    if (ch === '\n') {
      line++;
      inLineComment = false;
      continue;
    }
    if (inLineComment) continue;
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'" || (allowTemplates && ch === '`')) {
      inStr = ch;
      continue;
    }
    if (ch === '{' || ch === '(' || ch === '[') stack.push({ ch, line });
    else if (ch === '}' || ch === ')' || ch === ']') {
      const pair = ch === '}' ? '{' : ch === ')' ? '(' : '[';
      const top = stack.pop();
      if (!top || top.ch !== pair) return { line, message: `Unmatched '${ch}' delimiter.` };
    }
  }
  if (inBlockComment) return { line, message: 'Unterminated /* ... */ comment.' };
  if (inStr) return { line, message: `Unterminated ${inStr} string literal.` };
  if (stack.length) return { line: stack[stack.length - 1].line, message: `Unclosed '${stack[stack.length - 1].ch}'.` };
  return null;
}

export function bundleProjectHtml(entryHtml = '', siblingFilesMap = {}) {
  const lookup = new Map();
  for (const [k, v] of Object.entries(siblingFilesMap || {})) {
    const norm = String(k).replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
    lookup.set(norm, String(v ?? ''));
    const base = norm.split('/').pop();
    if (base && !lookup.has(base)) lookup.set(base, String(v ?? ''));
  }
  const resolveAsset = (ref) => {
    const clean = String(ref || '').trim().replace(/^\.\//, '').replace(/^\/+/, '').toLowerCase();
    return lookup.get(clean) ?? lookup.get(clean.split('/').pop() || '');
  };

  let out = String(entryHtml || '');
  out = out.replace(/<link\b([^>]*?)href=["']([^"']+)["']([^>]*)>/gi, (full, a, href, b) => {
    const combined = `${a} ${b}`;
    if (!/stylesheet/i.test(combined) && !/\.css$/i.test(href)) return full;
    const content = resolveAsset(href);
    return content != null ? `<style>\n${content}\n</style>` : full;
  });
  out = out.replace(/<script\b([^>]*?)src=["']([^"']+)["']([^>]*)><\/script>/gi, (full, a, src) => {
    const content = resolveAsset(src);
    return content != null ? `<script>\n${content}\n<\/script>` : full;
  });
  return out;
}

export function highlightCodeHtml(code, lang = 'js') {
  const safe = esc(code || '');
  if (lang === 'html') {
    return safe
      .replace(/(&lt;!--[\s\S]*?--&gt;)/g, '<span class="tok-com">$1</span>')
      .replace(/(&lt;\/?)([a-zA-Z0-9-]+)([\s\S]*?)(\/?&gt;)/g, (_, open, tag, attrs, close) => {
        const hiAttrs = attrs.replace(/([a-zA-Z-:]+)(=)(&quot;[^&]*&quot;|"[^"]*"|'[^']*')/g, '<span class="tok-attr">$1</span>$2<span class="tok-str">$3</span>');
        return `${open}<span class="tok-tag">${tag}</span>${hiAttrs}${close}`;
      });
  }
  if (lang === 'json') {
    return safe
      .replace(/("(?:\\.|[^"])*")(\s*:)/g, '<span class="tok-attr">$1</span>$2')
      .replace(/:\s*("(?:\\.|[^"])*")/g, ': <span class="tok-str">$1</span>')
      .replace(/\b(true|false|null)\b/g, '<span class="tok-kw">$1</span>')
      .replace(/\b(-?\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
  }
  if (lang === 'css') {
    return safe
      .replace(/(\/\*[\s\S]*?\*\/)/g, '<span class="tok-com">$1</span>')
      .replace(/([a-z-]+)(\s*:)/gi, '<span class="tok-attr">$1</span>$2')
      .replace(/(#[0-9a-fA-F]{3,8}|\b\d+(?:px|rem|em|%|vh|vw)?\b)/g, '<span class="tok-num">$1</span>');
  }
  if (lang === 'md') {
    return safe
      .replace(/^(#{1,6}\s.*)$/gm, '<span class="tok-tag">$1</span>')
      .replace(/(`[^`]+`)/g, '<span class="tok-str">$1</span>');
  }
  return safe
    .replace(/(\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g, '<span class="tok-com">$1</span>')
    .replace(/("(?:\\.|[^"])*"|'(?:\\.|[^'])*'|`(?:\\.|[^`])*`)/g, '<span class="tok-str">$1</span>')
    .replace(/\b(const|let|var|function|return|if|else|for|while|switch|case|break|import|export|from|async|await|try|catch|class|new|true|false|null|undefined)\b/g, '<span class="tok-kw">$1</span>')
    .replace(/\b(\d+(?:\.\d+)?)\b/g, '<span class="tok-num">$1</span>');
}

export function createCodeEditorWidget(hostEl, { initialValue = '', language = 'js', onChange = null, onSave = null } = {}) {
  hostEl.innerHTML = `
    <div class="code-editor-wrap">
      <div class="code-gutter" aria-hidden="true">1</div>
      <div class="code-stage">
        <pre class="code-pre" aria-hidden="true"></pre>
        <textarea class="code-textarea" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" aria-label="Code editor"></textarea>
      </div>
    </div>
  `;
  const gutter = hostEl.querySelector('.code-gutter');
  const pre = hostEl.querySelector('.code-pre');
  const ta = hostEl.querySelector('.code-textarea');

  let curLang = language;
  ta.value = initialValue;

  function sync() {
    const val = ta.value;
    const lines = val.split('\n').length;
    gutter.innerHTML = Array.from({ length: lines }, (_, i) => i + 1).join('<br>');
    pre.innerHTML = highlightCodeHtml(val, curLang) + (val.endsWith('\n') ? '\n ' : '');
    gutter.scrollTop = ta.scrollTop;
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  }

  ta.addEventListener('input', () => {
    sync();
    onChange?.(ta.value);
  });
  ta.addEventListener('scroll', () => {
    gutter.scrollTop = ta.scrollTop;
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  });
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const s = ta.selectionStart;
      const end = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(end);
      ta.selectionStart = ta.selectionEnd = s + 2;
      sync();
      onChange?.(ta.value);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      onSave?.(ta.value);
    }
  });

  sync();

  return {
    getValue: () => ta.value,
    setValue: (next) => {
      ta.value = next || '';
      sync();
    },
    setLanguage: (lang) => {
      curLang = lang || 'plain';
      sync();
    },
    focus: () => ta.focus(),
  };
}

export function mountCodeEditor(container, winObj, launchContext, appCtx) {
  const ideStorage = createAppStorage('code', 1);
  let projectFolderId = ROOT_IDS.PROJECTS;
  let treeNodes = [];
  let tabs = [];
  let activeTabId = null;
  let showFind = false;
  let showPreview = false;
  let autosaveEnabled = true;
  let autosaveTimer = null;
  let previewTimer = null;
  let widget = null;

  container.innerHTML = `
    <div class="devstudio-shell">
      <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap; gap:6px;">
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <select class="app-input" id="ds-folder-sel" style="max-width:155px;" title="Project Root Folder"></select>
          <select class="app-input" id="ds-lang-sel" title="Language Mode">
            <option value="auto">Auto Lang</option>
            <option value="html">HTML</option>
            <option value="css">CSS</option>
            <option value="js">JS / TS</option>
            <option value="json">JSON</option>
            <option value="md">Markdown</option>
            <option value="plain">Plain</option>
          </select>
          <button class="btn btn-secondary" id="ds-autosave">Autosave: On</button>
        </div>
        <div style="display:flex; gap:5px; flex-wrap:wrap;">
          <button class="btn btn-secondary" id="ds-new">+ File</button>
          <button class="btn btn-secondary" id="ds-scaffold">Scaffold Project</button>
          <button class="btn btn-secondary" id="ds-open">Open...</button>
          <button class="btn btn-secondary" id="ds-find">Find</button>
          <button class="btn btn-secondary" id="ds-format">Format JSON</button>
          <button class="btn btn-secondary" id="ds-ext-check">Check Extension</button>
          <button class="btn btn-secondary" id="ds-preview-toggle">Split Preview</button>
          <button class="btn btn-secondary" id="ds-export-zip">Export .zip</button>
          <button class="btn btn-secondary" id="ds-publish">Publish App</button>
          <button class="btn btn-secondary" id="ds-share">Send To...</button>
          <button class="btn btn-primary" id="ds-save">Save</button>
        </div>
      </div>
      <div class="devstudio-findbar hidden" id="ds-findbar">
        <input class="app-input" id="ds-find-q" placeholder="Find..." style="width:160px;" />
        <input class="app-input" id="ds-replace-q" placeholder="Replace with..." style="width:160px;" />
        <button class="btn btn-secondary" id="ds-replace-all">Replace All</button>
        <span id="ds-find-count" style="font-size:11.5px; color:var(--text-secondary);"></span>
        <button class="btn btn-secondary" id="ds-find-close" style="margin-left:auto;">Done</button>
      </div>
      <div class="devstudio-body">
        <aside class="devstudio-tree">
          <div style="padding:8px 10px; border-bottom:1px solid var(--divider); font-size:11px; font-weight:700; color:var(--text-muted); text-transform:uppercase; display:flex; justify-content:space-between; align-items:center;">
            <span>Workspace Explorer</span>
            <button class="btn btn-secondary" id="ds-refresh-tree" style="min-height:22px; padding:1px 6px; font-size:11px;">↻</button>
          </div>
          <div class="devstudio-tree-list" id="ds-tree-list"></div>
        </aside>
        <div style="flex:1; min-width:0; display:flex; flex-direction:column; min-height:0;">
          <div class="devstudio-tabs" id="ds-tabs"></div>
          <div class="devstudio-split">
            <div id="ds-editor-host" style="flex:1; min-width:0; min-height:0; display:flex;"></div>
            <div class="devstudio-preview hidden" id="ds-preview-pane">
              <div style="padding:6px 10px; border-bottom:1px solid var(--divider); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; background:var(--surface-sidebar);">
                <span style="font-size:11.5px; font-weight:700;">Sandboxed Live Preview</span>
                <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                  <button class="btn btn-primary ds-vp-btn" data-vp="full" style="min-height:22px; padding:1px 7px; font-size:10.5px;">Full</button>
                  <button class="btn btn-secondary ds-vp-btn" data-vp="tablet" style="min-height:22px; padding:1px 7px; font-size:10.5px;">768px</button>
                  <button class="btn btn-secondary ds-vp-btn" data-vp="mobile" style="min-height:22px; padding:1px 7px; font-size:10.5px;">375px</button>
                  <button class="btn btn-secondary" id="ds-run-browser" style="min-height:24px; padding:2px 8px; font-size:11px;">Open in Browser</button>
                  <button class="btn btn-secondary" id="ds-reload-preview" style="min-height:24px; padding:2px 8px; font-size:11px;">↻</button>
                </div>
              </div>
              <div style="flex:1; display:flex; justify-content:center; background:#0b1120; overflow:auto; min-height:0;">
                <iframe id="ds-preview-frame" sandbox="allow-scripts" style="height:100%; border:none; width:100%; background:#fff; transition:width 0.16s ease;" title="Developer Studio Preview"></iframe>
              </div>
            </div>
          </div>
          <div class="devstudio-diag-bar" id="ds-diag-bar">
            <span id="ds-diag-text">Ready · No syntax issues</span>
            <span id="ds-cursor-meta" style="color:var(--text-muted);"></span>
          </div>
        </div>
      </div>
    </div>
  `;

  const folderSel = container.querySelector('#ds-folder-sel');
  const langSel = container.querySelector('#ds-lang-sel');
  const autosaveBtn = container.querySelector('#ds-autosave');
  const findBar = container.querySelector('#ds-findbar');
  const findQ = container.querySelector('#ds-find-q');
  const replaceQ = container.querySelector('#ds-replace-q');
  const findCount = container.querySelector('#ds-find-count');
  const treeList = container.querySelector('#ds-tree-list');
  const tabsEl = container.querySelector('#ds-tabs');
  const editorHost = container.querySelector('#ds-editor-host');
  const previewPane = container.querySelector('#ds-preview-pane');
  const previewFrame = container.querySelector('#ds-preview-frame');
  const diagBar = container.querySelector('#ds-diag-bar');
  const diagText = container.querySelector('#ds-diag-text');
  const cursorMeta = container.querySelector('#ds-cursor-meta');

  function activeTab() {
    return tabs.find((t) => t.id === activeTabId) || tabs[0] || null;
  }

  function effectiveLang(tab) {
    if (!tab) return 'plain';
    return tab.langOverride && tab.langOverride !== 'auto' ? tab.langOverride : detectCodeLanguage(tab.name);
  }

  function updateDirtyFlag() {
    const anyDirty = tabs.some((t) => t.dirty);
    appCtx?.setDirty(anyDirty, anyDirty ? 'Developer Studio has unsaved file tabs.' : '');
  }

  async function persistSession() {
    await ideStorage.set('session_v1', {
      projectFolderId,
      autosaveEnabled,
      showPreview,
      activeTabId,
      tabs: tabs.map((t) => ({
        id: t.id,
        nodeId: t.nodeId || null,
        name: t.name,
        content: t.nodeId && !t.dirty ? undefined : t.content,
        dirty: Boolean(t.dirty),
        langOverride: t.langOverride || 'auto',
      })),
    });
  }

  async function refreshTree() {
    const all = await vfs.listAll();
    const folders = all.filter((n) => n.type === 'folder' && n.parentId !== ROOT_IDS.TRASH);
    if (!folders.some((f) => f.id === projectFolderId)) projectFolderId = ROOT_IDS.PROJECTS;
    folderSel.innerHTML = folders
      .map((f) => `<option value="${f.id}" ${f.id === projectFolderId ? 'selected' : ''}>📁 ${esc(f.name)}</option>`)
      .join('');

    treeNodes = all
      .filter((n) => n.parentId === projectFolderId && n.parentId !== ROOT_IDS.TRASH)
      .sort((a, b) => (a.type !== b.type ? (a.type === 'folder' ? -1 : 1) : a.name.localeCompare(b.name)));

    const cur = activeTab();
    treeList.innerHTML =
      treeNodes.length === 0
        ? `<div style="padding:10px; font-size:11.5px; color:var(--text-muted);">Folder is empty. Click + File or Scaffold Project.</div>`
        : treeNodes
            .map(
              (n) => `
            <button type="button" class="sidebar-item ${cur?.nodeId === n.id ? 'active' : ''}" data-nid="${n.id}">
              <span>${n.type === 'folder' ? '📁' : '📄'}</span>
              <span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(n.name)}</span>
            </button>`
            )
            .join('');

    treeList.querySelectorAll('[data-nid]').forEach((b) =>
      b.addEventListener('click', async () => {
        const node = await vfs.getNode(b.dataset.nid);
        if (!node) return;
        if (node.type === 'folder') {
          projectFolderId = node.id;
          await refreshTree();
        } else {
          await openNodeInTab(node.id);
        }
      })
    );
  }

  async function openNodeInTab(nodeId) {
    const existing = tabs.find((t) => t.nodeId === nodeId);
    if (existing) {
      activeTabId = existing.id;
      syncEditorToActiveTab();
      return;
    }
    const node = await vfs.getNode(nodeId);
    if (!node) return;
    await vfs.touchOpened(node.id);
    if (node.parentId) projectFolderId = node.parentId;
    const t = {
      id: `dtab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      nodeId: node.id,
      name: node.name,
      content: String(node.content || ''),
      dirty: false,
      langOverride: 'auto',
    };
    tabs.push(t);
    activeTabId = t.id;
    syncEditorToActiveTab();
    await refreshTree();
    persistSession();
  }

  function createScratchTab(name = 'untitled.js', content = '// Zenith Developer Studio\nconsole.log("Hello Zenith OS");\n') {
    const t = {
      id: `dtab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      nodeId: null,
      name,
      content,
      dirty: false,
      langOverride: 'auto',
    };
    tabs.push(t);
    activeTabId = t.id;
    syncEditorToActiveTab();
    persistSession();
  }

  function updateDiagnosticsAndPreview() {
    const tab = activeTab();
    if (!tab) return;
    const lang = effectiveLang(tab);
    const val = widget ? widget.getValue() : tab.content;
    const diag = validateSyntaxStatic(val, lang);
    diagBar.classList.toggle('has-error', !diag.ok);
    diagText.textContent = diag.ok
      ? `${lang.toUpperCase()} · No syntax issues`
      : `${lang.toUpperCase()} Line ${diag.issues[0].line}: ${diag.issues[0].message}`;
    const lines = val.split('\n').length;
    cursorMeta.textContent = `${lines} lines · ${val.length} chars`;
    winObj.setTitle(`Developer Studio — ${tab.name}${tab.dirty ? ' • Unsaved' : ''}`);

    if (showPreview) {
      previewPane.classList.remove('hidden');
      clearTimeout(previewTimer);
      previewTimer = setTimeout(renderLivePreview, 180);
    } else {
      previewPane.classList.add('hidden');
    }
  }

  async function renderLivePreview() {
    const tab = activeTab();
    if (!tab) return;
    const lang = effectiveLang(tab);
    const val = widget ? widget.getValue() : tab.content;
    const siblings = {};
    for (const node of treeNodes) {
      if (node.type === 'file') siblings[node.name] = node.content || '';
    }
    for (const openT of tabs) {
      if (openT.name) siblings[openT.name] = openT.content || '';
    }

    if (lang === 'html') {
      previewFrame.srcdoc = bundleProjectHtml(val, siblings);
    } else if (lang === 'md') {
      previewFrame.srcdoc = `<!DOCTYPE html><html><body style="font-family:system-ui;padding:18px;line-height:1.6;">${esc(val).replace(/\n/g, '<br>')}</body></html>`;
    } else if (lang === 'css') {
      const htmlTab = tabs.find((t) => effectiveLang(t) === 'html') || treeNodes.find((n) => /\.html?$/i.test(n.name));
      const baseHtml = htmlTab ? (htmlTab.content || '') : '<div class="preview-demo"><h1>CSS Preview</h1><p>Edit styles live.</p></div>';
      previewFrame.srcdoc = bundleProjectHtml(`<style>${val}</style>${baseHtml}`, siblings);
    } else {
      previewFrame.srcdoc = `<!DOCTYPE html><html><body style="font-family:monospace;padding:16px;white-space:pre-wrap;background:#0f172a;color:#e2e8f0;">${esc(val)}</body></html>`;
    }
  }

  function renderTabs() {
    tabsEl.innerHTML = tabs
      .map(
        (t) => `
      <div class="devstudio-tab ${t.id === activeTabId ? 'active' : ''}" data-tid="${t.id}">
        <span>${t.dirty ? '● ' : ''}${esc(t.name)}</span>
        <button type="button" data-close="${t.id}" aria-label="Close ${esc(t.name)}" style="border:none;background:transparent;color:inherit;cursor:pointer;padding:0 2px;font-size:12px;">✕</button>
      </div>`
      )
      .join('');
    tabsEl.querySelectorAll('.devstudio-tab').forEach((el) =>
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-close]')) return;
        activeTabId = el.dataset.tid;
        syncEditorToActiveTab();
      })
    );
    tabsEl.querySelectorAll('[data-close]').forEach((btn) =>
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const id = btn.dataset.close;
        tabs = tabs.filter((t) => t.id !== id);
        if (!tabs.length) createScratchTab();
        else if (activeTabId === id) {
          activeTabId = tabs[tabs.length - 1].id;
          syncEditorToActiveTab();
        } else {
          renderTabs();
        }
        updateDirtyFlag();
        persistSession();
      })
    );
  }

  function syncEditorToActiveTab() {
    const tab = activeTab();
    if (!tab) return;
    langSel.value = tab.langOverride || 'auto';
    if (!widget) {
      widget = createCodeEditorWidget(editorHost, {
        initialValue: tab.content || '',
        language: effectiveLang(tab),
        onChange: (val) => {
          const cur = activeTab();
          if (!cur) return;
          cur.content = val;
          cur.dirty = true;
          updateDirtyFlag();
          renderTabs();
          updateDiagnosticsAndPreview();
          clearTimeout(autosaveTimer);
          if (autosaveEnabled && cur.nodeId) {
            autosaveTimer = setTimeout(() => saveTab(cur, false, { quiet: true }), 900);
          } else {
            persistSession();
          }
        },
        onSave: () => saveTab(activeTab(), false),
      });
    } else {
      widget.setValue(tab.content || '');
      widget.setLanguage(effectiveLang(tab));
    }
    renderTabs();
    refreshTree();
    updateDiagnosticsAndPreview();
  }

  async function saveTab(tab, saveAs = false, { quiet = false } = {}) {
    if (!tab) return;
    const code = widget ? widget.getValue() : tab.content;
    tab.content = code;
    if (!tab.nodeId || saveAs) {
      if (quiet) return;
      const res = await dialogService.saveAs({
        title: saveAs ? 'Save Source File Copy' : 'Save Source File',
        defaultName: tab.name || 'script.js',
        defaultFolderId: projectFolderId || ROOT_IDS.PROJECTS,
      });
      if (!res?.name?.trim()) return;
      const name = res.name.trim();
      const mime = /\.html?$/i.test(name) ? 'text/html' : /\.json$/i.test(name) ? 'application/json' : /\.css$/i.test(name) ? 'text/css' : 'text/plain';
      const created = await vfs.createFile(res.folderId || ROOT_IDS.PROJECTS, name, code, mime);
      tab.nodeId = created.id;
      tab.name = created.name;
      projectFolderId = created.parentId;
    } else {
      await vfs.updateFile(tab.nodeId, { content: code });
    }
    tab.dirty = false;
    updateDirtyFlag();
    renderTabs();
    await refreshTree();
    updateDiagnosticsAndPreview();
    await persistSession();
    if (!quiet) {
      logActivity({ type: 'file', appId: 'code', title: `Saved ${tab.name}` });
      sysState.showToast('Developer Studio', `Saved "${tab.name}".`);
    }
  }

  async function scaffoldProject() {
    const choice = await dialogService.form({
      title: 'Scaffold New Developer Project',
      badge: 'Zenith Projects',
      fields: [
        { name: 'name', label: 'Project Folder Name', value: 'zenith-web-app' },
        { name: 'template', label: 'Template (web | canvas | json)', value: 'web' },
      ],
      confirmLabel: 'Create Project',
    });
    if (!choice?.name?.trim()) return;
    const tpl = String(choice.template || 'web').trim().toLowerCase();
    const folder = await vfs.createFolder(ROOT_IDS.PROJECTS, choice.name.trim());
    projectFolderId = folder.id;

    if (tpl === 'json') {
      const dataFile = await vfs.createFile(folder.id, 'dataset.json', '{\n  "project": "' + choice.name.trim() + '",\n  "items": [\n    { "id": 1, "label": "Alpha", "active": true }\n  ]\n}\n', 'application/json');
      await openNodeInTab(dataFile.id);
    } else if (tpl === 'canvas') {
      const html = await vfs.createFile(
        folder.id,
        'index.html',
        '<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>Canvas Demo</title><link rel="stylesheet" href="./style.css"></head>\n<body>\n  <canvas id="stage" width="420" height="280"></canvas>\n  <script src="./app.js"></script>\n</body>\n</html>\n',
        'text/html'
      );
      await vfs.createFile(folder.id, 'style.css', 'body { margin: 0; display: grid; place-items: center; min-height: 100vh; background: #0f172a; }\ncanvas { border-radius: 12px; border: 1px solid #334155; }\n', 'text/css');
      await vfs.createFile(folder.id, 'app.js', 'const ctx = document.getElementById("stage").getContext("2d");\nctx.fillStyle = "#38bdf8";\nctx.fillRect(40, 40, 120, 90);\n', 'text/plain');
      showPreview = true;
      await openNodeInTab(html.id);
    } else {
      const html = await vfs.createFile(
        folder.id,
        'index.html',
        '<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>' + choice.name.trim() + '</title><link rel="stylesheet" href="./style.css"></head>\n<body>\n  <main class="card">\n    <h1>' + choice.name.trim() + '</h1>\n    <p id="status">Ready inside Zenith Sandboxed Preview.</p>\n    <button id="ping">Test Script</button>\n  </main>\n  <script src="./app.js"></script>\n</body>\n</html>\n',
        'text/html'
      );
      await vfs.createFile(folder.id, 'style.css', 'body { font-family: system-ui, sans-serif; margin: 24px; background: #0b1220; color: #f8fafc; }\n.card { padding: 20px; border-radius: 14px; background: #1e293b; }\nbutton { padding: 8px 14px; border-radius: 8px; border: none; background: #0a84ff; color: #fff; cursor: pointer; }\n', 'text/css');
      await vfs.createFile(folder.id, 'app.js', 'document.getElementById("ping").addEventListener("click", () => {\n  document.getElementById("status").textContent = "Clicked at " + new Date().toLocaleTimeString();\n});\n', 'text/plain');
      showPreview = true;
      await openNodeInTab(html.id);
    }
    sysState.showToast('Project Scaffolded', `Created "${choice.name.trim()}" in Projects.`);
  }

  folderSel.addEventListener('change', async () => {
    projectFolderId = folderSel.value;
    await refreshTree();
  });
  langSel.addEventListener('change', () => {
    const t = activeTab();
    if (!t) return;
    t.langOverride = langSel.value;
    widget?.setLanguage(effectiveLang(t));
    updateDiagnosticsAndPreview();
    persistSession();
  });
  autosaveBtn.addEventListener('click', () => {
    autosaveEnabled = !autosaveEnabled;
    autosaveBtn.textContent = `Autosave: ${autosaveEnabled ? 'On' : 'Off'}`;
    persistSession();
  });
  container.querySelector('#ds-new').addEventListener('click', () => createScratchTab());
  container.querySelector('#ds-scaffold').addEventListener('click', scaffoldProject);
  container.querySelector('#ds-refresh-tree').addEventListener('click', refreshTree);
  container.querySelector('#ds-open').addEventListener('click', async () => {
    const picked = await pickFromApp('file', { filter: 'text', title: 'Open Source File in Developer Studio' });
    if (picked?.nodeId) await openNodeInTab(picked.nodeId);
  });
  container.querySelector('#ds-find').addEventListener('click', () => {
    showFind = !showFind;
    findBar.classList.toggle('hidden', !showFind);
    if (showFind) findQ.focus();
  });
  container.querySelector('#ds-find-close').addEventListener('click', () => {
    showFind = false;
    findBar.classList.add('hidden');
  });
  findQ.addEventListener('input', () => {
    const q = findQ.value;
    if (!q || !widget) {
      findCount.textContent = '';
      return;
    }
    const matches = widget.getValue().split(q).length - 1;
    findCount.textContent = `${matches} match${matches === 1 ? '' : 'es'}`;
  });
  container.querySelector('#ds-replace-all').addEventListener('click', () => {
    const q = findQ.value;
    if (!q || !widget) return;
    const next = widget.getValue().split(q).join(replaceQ.value || '');
    widget.setValue(next);
    const t = activeTab();
    if (t) {
      t.content = next;
      t.dirty = true;
      updateDirtyFlag();
      renderTabs();
      updateDiagnosticsAndPreview();
    }
  });
  container.querySelector('#ds-format').addEventListener('click', () => {
    try {
      const formatted = JSON.stringify(JSON.parse(widget.getValue()), null, 2);
      widget.setValue(formatted);
      const t = activeTab();
      if (t) {
        t.content = formatted;
        t.dirty = true;
        updateDirtyFlag();
        renderTabs();
        updateDiagnosticsAndPreview();
      }
    } catch {
      sysState.showToast('Format JSON', 'Buffer is not valid JSON.');
    }
  });
  container.querySelector('#ds-ext-check')?.addEventListener('click', () => {
    try {
      const parsed = JSON.parse(widget?.getValue() || '{}');
      const res = validateExtensionManifest(parsed);
      diagBar.classList.toggle('has-error', !res.valid);
      diagText.textContent = res.valid
        ? `Extension Manifest Valid (${parsed.id}@${parsed.version})`
        : `Manifest Issue: ${res.errors[0]}`;
      sysState.showToast(
        res.valid ? 'Extension Validated' : 'Extension Validation Failed',
        res.valid ? `${parsed.name || parsed.id} passed extension validation.` : res.errors.join(' ')
      );
    } catch {
      diagBar.classList.add('has-error');
      diagText.textContent = 'Extension Check: Active tab is not valid JSON.';
      sysState.showToast('Extension Check', 'Open a JSON extension manifest first.');
    }
  });
  container.querySelectorAll('.ds-vp-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      const vp = btn.dataset.vp || 'full';
      previewFrame.style.width = vp === 'tablet' ? '768px' : vp === 'mobile' ? '375px' : '100%';
      container.querySelectorAll('.ds-vp-btn').forEach((b) => {
        b.className = `btn ${b.dataset.vp === vp ? 'btn-primary' : 'btn-secondary'} ds-vp-btn`;
      });
    })
  );
  container.querySelector('#ds-preview-toggle').addEventListener('click', () => {
    showPreview = !showPreview;
    updateDiagnosticsAndPreview();
    persistSession();
  });
  container.querySelector('#ds-reload-preview').addEventListener('click', renderLivePreview);
  container.querySelector('#ds-run-browser').addEventListener('click', async () => {
    const t = activeTab();
    await saveTab(t, false);
    if (t?.nodeId) {
      bus.emit('app:launch', { appId: 'browser', context: { vfsNodeId: t.nodeId } });
    }
  });
  container.querySelector('#ds-export-zip').addEventListener('click', async () => {
    const files = treeNodes.filter((n) => n.type === 'file');
    const entries = files.length
      ? files.map((f) => ({ name: f.name, data: f.content || '' }))
      : tabs.map((t) => ({ name: t.name, data: t.content || '' }));
    const zipBytes = await createZip(entries, { compress: true });
    const folderNode = await vfs.getNode(projectFolderId);
    const zipName = `${(folderNode?.name || 'project').replace(/[^a-z0-9._-]+/gi, '_')}.zip`;
    const created = await vfs.createFile(ROOT_IDS.DOWNLOADS, zipName, uint8ToDataUrl(zipBytes, 'application/zip'), 'application/zip');
    sysState.pushNotification('Project Packaged', `Exported ${entries.length} file(s) to Downloads/${created.name}.`, {
      appId: 'archive',
      context: { nodeId: created.id },
    });
  });
  container.querySelector('#ds-publish').addEventListener('click', () => {
    const t = activeTab();
    const val = widget?.getValue() || '';
    openPublishWizardModal({
      initialTab: 'paste_html',
      initialHtml: val,
      initialName: t?.name ? t.name.replace(/\.\w+$/, '') : 'Developer Studio App',
      onOpenInStudio: (pkg) => bus.emit('app:launch', { appId: 'creatorhub', context: { forkPackage: pkg } }),
    });
  });
  container.querySelector('#ds-share').addEventListener('click', () => {
    const t = activeTab();
    const val = widget?.getValue() || '';
    const isHtml = effectiveLang(t) === 'html';
    openHandoffSheet({
      sourceApp: 'code',
      nodeId: t?.nodeId || null,
      title: t?.name || 'snippet.js',
      text: val,
      html: isHtml ? val : '',
    });
  });
  container.querySelector('#ds-save').addEventListener('click', () => saveTab(activeTab(), false));

  const offMenu = bus.on('app:menu-action', ({ appId, windowId, action }) => {
    if (appId !== 'code') return;
    if (windowId && winObj?.id && windowId !== winObj.id) return;
    if (action === 'new') createScratchTab();
    else if (action === 'save') saveTab(activeTab(), false);
    else if (action === 'find') {
      showFind = true;
      findBar.classList.remove('hidden');
      findQ.focus();
    } else if (action === 'preview') {
      showPreview = !showPreview;
      updateDiagnosticsAndPreview();
    }
  });
  appCtx?.addCleanup?.(offMenu);

  (async () => {
    const saved = await ideStorage.get('session_v1', null);
    if (saved && Array.isArray(saved.tabs) && saved.tabs.length > 0 && !launchContext?.nodeId && typeof launchContext?.text !== 'string') {
      projectFolderId = saved.projectFolderId || ROOT_IDS.PROJECTS;
      autosaveEnabled = saved.autosaveEnabled !== false;
      showPreview = Boolean(saved.showPreview);
      autosaveBtn.textContent = `Autosave: ${autosaveEnabled ? 'On' : 'Off'}`;
      for (const st of saved.tabs) {
        if (st.nodeId) {
          const n = await vfs.getNode(st.nodeId);
          if (n) {
            tabs.push({
              id: st.id,
              nodeId: n.id,
              name: n.name,
              content: st.dirty && typeof st.content === 'string' ? st.content : String(n.content || ''),
              dirty: Boolean(st.dirty),
              langOverride: st.langOverride || 'auto',
            });
          }
        } else {
          tabs.push({
            id: st.id,
            nodeId: null,
            name: st.name || 'untitled.js',
            content: String(st.content || ''),
            dirty: Boolean(st.dirty),
            langOverride: st.langOverride || 'auto',
          });
        }
      }
      activeTabId = tabs.some((t) => t.id === saved.activeTabId) ? saved.activeTabId : tabs[0]?.id || null;
    }

    if (launchContext?.nodeId) {
      await openNodeInTab(launchContext.nodeId);
    } else if (typeof launchContext?.text === 'string') {
      createScratchTab('snippet.js', launchContext.text);
    } else if (!tabs.length) {
      createScratchTab();
    } else {
      syncEditorToActiveTab();
    }
  })();

  const onKeyDown = (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey) {
      const k = e.key.toLowerCase();
      if (k === 's') {
        e.preventDefault();
        saveTab(activeTab(), false);
      } else if (k === 'o') {
        e.preventDefault();
        container.querySelector('#ds-open')?.click();
      }
    }
  };
  container.addEventListener('keydown', onKeyDown);

  return {
    cleanup: () => {
      clearTimeout(autosaveTimer);
      clearTimeout(previewTimer);
      container.removeEventListener('keydown', onKeyDown);
      offMenu();
    },
    onContext: (ctx) => {
      if (ctx?.nodeId) openNodeInTab(ctx.nodeId);
      else if (typeof ctx?.text === 'string') createScratchTab('snippet.js', ctx.text);
    },
    onGetHandoff: () => {
      const t = activeTab();
      return {
        sourceApp: 'code',
        nodeId: t?.nodeId || null,
        title: t?.name || 'snippet.js',
        text: widget?.getValue() || t?.content || '',
      };
    },
  };
}
