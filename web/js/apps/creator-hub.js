import { STORES, dbGetAll, dbPut, dbDelete } from '../core/storage.js';
import { APP_ICONS } from '../core/icons.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { dialogService } from '../core/dialogs.js';
import { registerAllApps } from './registry.js';
import {
  APP_CATEGORIES,
  validateAetherPackage,
  compileFilesToHtml,
  createPackageFromHtml,
  createPackageFromZipBytes,
  createPackageFromManifest,
  cloudStore,
} from '../core/cloud-store.js';
import { openPublishWizardModal } from '../core/app-publisher.js';

export { APP_CATEGORIES, validateAetherPackage };

export function buildVisualStudioPackageHtml(blocks = [], meta = {}) {
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
  const appName = esc(meta.name || 'Visual Studio Utility');
  const accent = /^#[0-9a-fA-F]{6}$/.test(meta.accentColor || '') ? meta.accentColor : '#0a84ff';
  const safeBlocks = Array.isArray(blocks) ? blocks : [];

  const bodyParts = safeBlocks.map((b, idx) => {
    const id = esc(b.id || `blk_${idx}`);
    const title = esc(b.title || b.label || b.type || 'Block');
    const label = esc(b.label || title);
    const val = esc(b.initialValue ?? '0');
    const sk = esc(b.storageKey || `vs_${id}`);
    if (b.type === 'header') {
      return `<header class="vs-header"><h1>${title}</h1><p>${esc(b.initialValue || 'Sandboxed offline Zenith web app')}</p></header>`;
    }
    if (b.type === 'stat') {
      return `<section class="vs-card vs-stat"><div class="vs-lbl">${label}</div><div class="vs-val" data-key="${sk}">${val}</div></section>`;
    }
    if (b.type === 'input') {
      return `<section class="vs-card"><label class="vs-lbl">${label}</label><input class="vs-input" data-bind-key="${sk}" value="${val}" placeholder="${label}" /></section>`;
    }
    if (b.type === 'button') {
      return `<section class="vs-card"><button type="button" class="vs-btn" data-inc-key="${sk}">${label}</button></section>`;
    }
    if (b.type === 'list') {
      return `<section class="vs-card"><div class="vs-lbl">${label}</div><ul class="vs-list" data-list-key="${sk}"><li>${val || 'Item 1'}</li></ul></section>`;
    }
    if (b.type === 'table') {
      return `<section class="vs-card"><div class="vs-lbl">${label}</div><table class="vs-table"><thead><tr><th>Metric</th><th>Value</th></tr></thead><tbody><tr><td>Status</td><td>${val || 'Ready'}</td></tr></tbody></table></section>`;
    }
    return '';
  });

  const bodyHtml = `<main class="vs-wrap" aria-label="${appName}">\n${bodyParts.join('\n')}\n</main>`;
  const css = `:root{--vs-accent:${accent};}*{box-sizing:border-box;}body{margin:0;padding:20px;font-family:system-ui,sans-serif;background:#0f172a;color:#f8fafc;}.vs-wrap{max-width:680px;margin:0 auto;display:flex;flex-direction:column;gap:12px;}.vs-header h1{margin:0 0 4px;font-size:22px;}.vs-header p{margin:0;font-size:12.5px;color:#94a3b8;}.vs-card{background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.12);border-radius:14px;padding:14px 16px;}.vs-lbl{font-size:12px;color:#cbd5e1;margin-bottom:6px;display:block;font-weight:600;}.vs-val{font-size:32px;font-weight:800;color:var(--vs-accent);}.vs-input{width:100%;padding:9px 12px;border-radius:10px;border:1px solid rgba(255,255,255,0.2);background:rgba(15,23,42,0.7);color:#fff;}.vs-btn{background:var(--vs-accent);color:#fff;border:none;padding:10px 16px;border-radius:10px;font-weight:700;cursor:pointer;}.vs-list{margin:0;padding-left:18px;font-size:13px;}.vs-table{width:100%;border-collapse:collapse;font-size:12.5px;}.vs-table th,.vs-table td{padding:6px 8px;border-bottom:1px solid rgba(255,255,255,0.1);text-align:left;}`;
  const js = `document.querySelectorAll('[data-bind-key]').forEach(function(el){var k=el.getAttribute('data-bind-key');var saved=localStorage.getItem(k);if(saved!==null)el.value=saved;el.addEventListener('input',function(){localStorage.setItem(k,el.value);});});document.querySelectorAll('[data-inc-key]').forEach(function(btn){btn.addEventListener('click',function(){var k=btn.getAttribute('data-inc-key');var target=document.querySelector('[data-key="'+k+'"]');var next=Number(localStorage.getItem(k)||target?.textContent||0)+1;localStorage.setItem(k,String(next));if(target)target.textContent=String(next);window.aetherAPI?.notify('${appName}','Updated '+k+': '+next);});});`;
  return {
    html: bodyHtml,
    css,
    js,
    compiled: compileFilesToHtml(bodyHtml, css, js),
  };
}

export const STARTER_TEMPLATES = [
  {
    id: 'utility',
    name: 'Utility Tool',
    category: 'Utilities',
    iconKey: 'converter',
    desc: 'Interactive counter & quick unit helper.',
    html: `<div class="card">
  <h2>Tally Utility</h2>
  <div id="val" style="font-size:48px;font-weight:800;margin:10px 0;">0</div>
  <div style="display:flex;gap:8px;justify-content:center;">
    <button id="inc-btn">+1</button>
    <button id="rst-btn" style="background:#475569">Reset</button>
    <button id="notify-btn" style="background:#10b981">Notify OS</button>
  </div>
</div>`,
    css: `body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#0f172a;color:#f8fafc;display:flex;flex-direction:column;align-items:center;gap:14px;}
.card{background:rgba(255,255,255,0.08);padding:20px 28px;border-radius:16px;text-align:center;}
button{background:#0a84ff;color:#fff;border:none;padding:9px 16px;border-radius:10px;font-weight:600;cursor:pointer;}`,
    js: `let count = Number(localStorage.getItem('tally_v1') || 0);
const el = document.getElementById('val');
function set(n){ count = n; el.textContent = count; localStorage.setItem('tally_v1', count); console.log('Counter set to', count); }
document.getElementById('inc-btn').onclick = () => set(count + 1);
document.getElementById('rst-btn').onclick = () => set(0);
document.getElementById('notify-btn').onclick = () => window.aetherAPI?.notify('Tally Utility', 'Current count: ' + count);
el.textContent = count;`,
  },
  {
    id: 'productivity',
    name: 'Productivity Tracker',
    category: 'Productivity',
    iconKey: 'kanban',
    desc: 'Daily habit checklist with saved progress.',
    html: `<h3>Daily Sprint Checklist</h3>
<div class="row"><input id="in" placeholder="Add task..."/><button id="add-btn">Add</button></div>
<ul id="list" style="list-style:none;padding:0;margin:0;"></ul>`,
    css: `body{font-family:system-ui,sans-serif;margin:0;padding:20px;background:#111827;color:#f9fafb;}
.row{display:flex;gap:8px;margin-bottom:12px;}
input{flex:1;padding:8px 12px;border-radius:8px;border:1px solid #374151;background:#1f2937;color:#fff;}
button{background:#10b981;color:#fff;border:none;padding:8px 14px;border-radius:8px;font-weight:600;cursor:pointer;}
li{padding:8px 0;border-bottom:1px solid #1f2937;display:flex;justify-content:space-between;align-items:center;}`,
    js: `let items = JSON.parse(localStorage.getItem('sprint_tasks') || '["Review roadmap","Ship milestone"]');
function render(){
  localStorage.setItem('sprint_tasks', JSON.stringify(items));
  const ul = document.getElementById('list');
  ul.innerHTML = '';
  items.forEach((t, i) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    span.textContent = t;
    const btn = document.createElement('button');
    btn.style.background = '#ef4444';
    btn.textContent = 'Done';
    btn.onclick = () => { items.splice(i, 1); render(); };
    li.append(span, btn);
    ul.appendChild(li);
  });
}
document.getElementById('add-btn').onclick = () => {
  const inp = document.getElementById('in');
  const v = inp.value.trim();
  if (v) { items.push(v); inp.value = ''; render(); console.log('Added task:', v); }
};
render();`,
  },
  {
    id: 'writing',
    name: 'Notes & Writing Pad',
    category: 'Productivity',
    iconKey: 'textedit',
    desc: 'Distraction-free word counter & scratchpad.',
    html: `<textarea id="pad" placeholder="Start writing..."></textarea>
<div class="meta" id="meta">0 words · 0 characters</div>`,
    css: `body{font-family:Georgia,serif;margin:0;padding:24px;background:#faf8f5;color:#1c1917;display:flex;flex-direction:column;height:100vh;box-sizing:border-box;}
textarea{flex:1;border:none;outline:none;background:transparent;font-size:16px;line-height:1.7;resize:none;font-family:inherit;}
.meta{font-family:system-ui,sans-serif;font-size:12px;color:#78716c;border-top:1px solid #e7e5e4;padding-top:8px;}`,
    js: `const pad = document.getElementById('pad');
pad.value = localStorage.getItem('writing_pad') || '';
function upd(){
  localStorage.setItem('writing_pad', pad.value);
  const words = pad.value.trim() ? pad.value.trim().split(/\\s+/).length : 0;
  document.getElementById('meta').textContent = words + ' words · ' + pad.value.length + ' characters';
}
pad.addEventListener('input', upd);
upd();`,
  },
  {
    id: 'game',
    name: 'Reaction Reflex Game',
    category: 'Entertainment',
    iconKey: 'gamegrid',
    desc: 'Interactive reaction-speed test with best score.',
    html: `<div class="box" id="box">
  <h2 id="title">Reaction Timer</h2>
  <p id="sub">Click anywhere to begin</p>
  <div id="best" style="font-size:12px;opacity:0.75;margin-top:8px;"></div>
</div>`,
    css: `body{font-family:system-ui,sans-serif;margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#1e1b4b;color:#fff;user-select:none;cursor:pointer;text-align:center;}
.box{padding:28px 36px;border-radius:18px;background:rgba(255,255,255,0.12);}`,
    js: `let state='idle', start=0, timer=null;
const t=document.getElementById('title'), s=document.getElementById('sub'), b=document.getElementById('best');
function showBest(){ const v=localStorage.getItem('react_best'); b.textContent=v?('Best: '+v+' ms'):''; }
document.body.onclick = () => {
  if(state==='idle'){ state='wait'; document.body.style.background='#991b1b'; t.textContent='Wait for Green...'; s.textContent='Do not tap yet'; timer=setTimeout(()=>{ state='go'; start=performance.now(); document.body.style.background='#15803d'; t.textContent='TAP NOW!'; s.textContent=''; }, 1000+Math.random()*2200); }
  else if(state==='wait'){ clearTimeout(timer); state='idle'; document.body.style.background='#1e1b4b'; t.textContent='Too Soon!'; s.textContent='Click to retry'; }
  else if(state==='go'){ const ms=Math.round(performance.now()-start); state='idle'; document.body.style.background='#1e1b4b'; t.textContent=ms+' ms'; s.textContent='Click to play again'; const prev=Number(localStorage.getItem('react_best')||99999); if(ms<prev) localStorage.setItem('react_best', ms); showBest(); console.log('Reaction ms:', ms); }
};
showBest();`,
  },
  {
    id: 'education',
    name: 'Quiz & Study Builder',
    category: 'Education',
    iconKey: 'flashcards',
    desc: 'Interactive STEM multiple-choice flash quiz.',
    html: `<div class="card" id="app"></div>`,
    css: `body{font-family:system-ui,sans-serif;margin:0;padding:24px;background:#0c4a6e;color:#f0f9ff;}
.card{background:rgba(255,255,255,0.12);padding:20px;border-radius:16px;max-width:440px;margin:auto;}
button{display:block;width:100%;margin:8px 0;padding:10px;border-radius:10px;border:none;background:rgba(255,255,255,0.2);color:#fff;font-weight:600;cursor:pointer;text-align:left;}
button:hover{background:#0284c7;}`,
    js: `const qs=[
  {q:'Which HTML attribute isolates an embedded app frame?',a:['sandbox','defer','preload'],c:0},
  {q:'Which browser storage persists structured objects offline?',a:['sessionStorage','IndexedDB','URL hash'],c:1},
  {q:'What HTTP header prevents cross-origin iframe embedding?',a:['X-Frame-Options','Accept-Language','ETag'],c:0}
];
let idx=0, score=0;
function render(){
  const root=document.getElementById('app');
  if(idx>=qs.length){ root.innerHTML='<h3>Complete!</h3><p>Score: '+score+' / '+qs.length+'</p><button id="rst">Restart</button>'; document.getElementById('rst').onclick=()=>{idx=0;score=0;render();}; return; }
  const item=qs[idx];
  root.innerHTML='<div style="font-size:12px;opacity:0.8">Question '+(idx+1)+'/'+qs.length+'</div><h3></h3>';
  root.querySelector('h3').textContent = item.q;
  item.a.forEach((opt, i) => {
    const b = document.createElement('button');
    b.textContent = opt;
    b.onclick = () => { if (i === item.c) score++; idx++; render(); };
    root.appendChild(b);
  });
}
render();`,
  },
];

// Package compilation & validation helpers imported from ../core/cloud-store.js

function buildPreviewSrcdoc(pkg) {
  const baseHtml = pkg.entry?.html || compileFilesToHtml(pkg.files?.['index.html'] || '', pkg.files?.['styles.css'] || '', pkg.files?.['app.js'] || '');
  const bridge = `<script>
(function(){
  function send(kind, args){
    try {
      window.parent.postMessage({
        type: 'creatorhub:console',
        kind: kind,
        text: Array.prototype.slice.call(args).map(function(x){
          try { return typeof x === 'string' ? x : JSON.stringify(x); } catch(e){ return String(x); }
        }).join(' ')
      }, '*');
    } catch(e){}
  }
  var origLog = console.log, origWarn = console.warn, origErr = console.error;
  console.log = function(){ send('log', arguments); origLog.apply(console, arguments); };
  console.warn = function(){ send('warn', arguments); origWarn.apply(console, arguments); };
  console.error = function(){ send('error', arguments); origErr.apply(console, arguments); };
  window.addEventListener('error', function(ev){
    send('error', ['Runtime Error: ' + (ev.message || 'Unknown error')]);
  });
  window.aetherAPI = {
    notify: function(title, body){
      window.parent.postMessage({ type: 'aether:notify', title: String(title || 'App'), body: String(body || '') }, '*');
      send('info', ['[aetherAPI.notify] ' + title + ': ' + body]);
    },
    setDirty: function(dirty, reason){
      window.parent.postMessage({ type: 'aether:dirty', dirty: !!dirty, reason: String(reason || '') }, '*');
    }
  };
})();
<\/script>`;
  if (/<head[\s>]/i.test(baseHtml)) {
    return baseHtml.replace(/<head([\s>])/i, `<head$1${bridge}`);
  }
  return `${bridge}${baseHtml}`;
}

async function upsertProjectFile(folderId, filename, content, mime) {
  const children = await vfs.listChildren(folderId);
  const existing = children.find((c) => c.type === 'file' && c.name === filename);
  if (existing) {
    await vfs.updateFile(existing.id, { content, mime });
  } else {
    await vfs.createFile(folderId, filename, content, mime);
  }
}

async function syncProjectToVfs(pkg) {
  try {
    const projectFolders = await vfs.listChildren(ROOT_IDS.PROJECTS);
    let folder = projectFolders.find((n) => n.type === 'folder' && n.name === pkg.id);
    if (!folder) {
      folder = await vfs.createFolder(ROOT_IDS.PROJECTS, pkg.id);
    }
    const manifestOut = {
      id: pkg.id,
      name: pkg.name,
      version: pkg.version,
      category: pkg.category,
      description: pkg.description,
      developer: pkg.developer,
      permissions: pkg.permissions,
      requiredServices: pkg.requiredServices || ['storage', 'events', 'wm'],
      supportedFileTypes: pkg.supportedFileTypes || [],
      compatibility: pkg.compatibility,
      windowConfig: pkg.windowConfig || { defaultWidth: 640, defaultHeight: 480, multiWindow: false },
    };
    const indexHtml = pkg.files?.['index.html'] || pkg.entry?.html || '';
    const stylesCss = pkg.files?.['styles.css'] || '';
    const appJs = pkg.files?.['app.js'] || '';
    const readmeMd = `# ${pkg.name} (v${pkg.version})\n\n${pkg.description}\n\n- **ID:** \`${pkg.id}\`\n- **Category:** ${pkg.category}\n- **Permissions:** ${(pkg.permissions || []).join(', ') || 'None'}\n`;
    await upsertProjectFile(folder.id, 'manifest.json', JSON.stringify(manifestOut, null, 2), 'application/json');
    await upsertProjectFile(folder.id, 'index.html', indexHtml, 'text/html');
    await upsertProjectFile(folder.id, 'styles.css', stylesCss, 'text/css');
    await upsertProjectFile(folder.id, 'app.js', appJs, 'text/javascript');
    await upsertProjectFile(folder.id, 'README.md', readmeMd, 'text/markdown');
    return folder;
  } catch {
    return null;
  }
}

export function mountCreatorHub(container, winObj, launchContext, appCtx) {
  let packages = [];
  let activeId = null;
  let editorTab = 'compiled'; // compiled | html | css | js | manifest
  let studioMode = 'code'; // 'code' | 'visual'
  let previewViewport = 'desktop'; // 'desktop' | 'tablet' | 'mobile'
  let showDiff = false;
  let visualBlocks = [
    { id: 'vb_hdr', type: 'header', title: 'My Visual App', label: 'Header', initialValue: 'Built with Creator Visual App Studio', storageKey: 'hdr_1', accentColor: '#0a84ff' },
    { id: 'vb_stat', type: 'stat', title: 'Counter', label: 'Current Score', initialValue: '0', storageKey: 'score_1', accentColor: '#0a84ff' },
    { id: 'vb_btn', type: 'button', title: 'Increment', label: '+1 Score', initialValue: '', storageKey: 'score_1', accentColor: '#0a84ff' },
  ];
  let selectedBlockId = 'vb_stat';
  let consoleLogs = [];
  let validationResult = null;
  let draft = makeBlankDraft(STARTER_TEMPLATES[0]);

  let publishBanner = null; // { ok: boolean, message: string }
  let initialContextPending = true;

  function makeBlankDraft(tpl) {
    const compiled = compileFilesToHtml(tpl.html, tpl.css, tpl.js);
    return {
      id: `custom_${tpl.id}_${Date.now().toString(36).slice(-4)}`,
      name: tpl.name,
      version: '1.0.0',
      category: tpl.category,
      iconKey: tpl.iconKey,
      description: tpl.desc,
      developer: sysState.googleAccount?.displayName || sysState.prefs.userName || 'Zenith Creator',
      developerBio: sysState.prefs.developerBio || 'Independent Zenith OS developer',
      publishMethod: 'creator_studio',
      permissions: ['storage.app', 'notifications'],
      requiredServices: ['storage', 'events', 'wm'],
      supportedFileTypes: [],
      compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
      windowConfig: { defaultWidth: 640, defaultHeight: 480, multiWindow: false },
      changelog: 'Initial release.',
      files: {
        'index.html': tpl.html,
        'styles.css': tpl.css,
        'app.js': tpl.js,
      },
      entry: { html: compiled },
    };
  }

  function ensureDraftFiles() {
    if (!draft.files || typeof draft.files !== 'object') {
      draft.files = {
        'index.html': draft.entry?.html || '',
        'styles.css': '',
        'app.js': '',
      };
    }
    if (!draft.windowConfig) {
      draft.windowConfig = { defaultWidth: 640, defaultHeight: 480, multiWindow: false };
    }
    if (!draft.publishMethod) {
      draft.publishMethod = 'creator_studio';
    }
  }

  container.innerHTML = `
    <div class="app-shell responsive-collapse">
      <aside class="app-sidebar">
        <div class="sidebar-section-label">Templates</div>
        ${STARTER_TEMPLATES.map((t) => `<button class="sidebar-item ch-tpl" data-tpl="${t.id}">+ ${t.name}</button>`).join('')}
        <div class="sidebar-section-label">Quick Publish Ways</div>
        <button class="sidebar-item ch-way" data-way="html_upload">📄 Upload .html File…</button>
        <button class="sidebar-item ch-way" data-way="paste_html">📋 Paste HTML Code…</button>
        <button class="sidebar-item ch-way" data-way="zip_archive">🗜 Import .zip Bundle…</button>
        <button class="sidebar-item ch-way" data-way="vfs_file">📁 Pick from Zenith Drive…</button>
        <button class="sidebar-item ch-way" data-way="url_wrapper">🌐 Publish Web App URL…</button>
        <div class="sidebar-section-label">My &amp; Store Projects</div>
        <div id="ch-pkg-list"></div>
        <div style="margin-top:auto; padding-top:8px; display:flex; flex-direction:column; gap:6px;">
          <button class="btn btn-secondary" id="ch-import-btn" style="width:100%;">Import .html / .zip / .json</button>
          <button class="btn btn-secondary" id="ch-open-projects-vfs" style="width:100%;">Open /Projects Folder</button>
          <input type="file" accept=".html,.htm,.zip,.json,.aetherapp.json" id="ch-import-in" class="hidden" />
        </div>
      </aside>
      <div class="app-main">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap; gap:6px;">
          <strong style="font-size:13.5px;" id="ch-heading">Creator Hub — Developer Platform</strong>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="ch-validate">Validate</button>
            <button class="btn btn-secondary" id="ch-save-proj">Save Project</button>
            <button class="btn btn-secondary" id="ch-test-run">Test in Window</button>
            <button class="btn btn-secondary" id="ch-export">Export .aetherapp.json</button>
            <button class="btn btn-primary" id="ch-publish">Publish to Store</button>
          </div>
        </div>
        <div style="flex:1; min-height:0; display:grid; grid-template-columns:1.1fr 0.9fr;" id="ch-split">
          <div class="app-scroll" id="ch-form-pane" style="border-right:1px solid var(--divider); display:flex; flex-direction:column; gap:10px;"></div>
          <div style="display:flex; flex-direction:column; min-height:0;">
            <div style="padding:6px 12px; font-size:11.5px; font-weight:700; color:var(--text-secondary); border-bottom:1px solid var(--divider); display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
              <span>Sandboxed Preview (allow-scripts)</span>
              <div style="display:flex; gap:4px; align-items:center; flex-wrap:wrap;">
                <button class="btn btn-primary ch-vp-btn" data-vp="desktop" style="padding:2px 7px; min-height:22px; font-size:10.5px;">Desktop</button>
                <button class="btn btn-secondary ch-vp-btn" data-vp="tablet" style="padding:2px 7px; min-height:22px; font-size:10.5px;">768px</button>
                <button class="btn btn-secondary ch-vp-btn" data-vp="mobile" style="padding:2px 7px; min-height:22px; font-size:10.5px;">375px</button>
                <button class="btn btn-secondary" id="ch-clear-console" style="padding:2px 8px; min-height:22px;">Clear Log</button>
                <button class="btn btn-secondary" id="ch-refresh-preview" style="padding:2px 8px; min-height:22px;">Reload</button>
              </div>
            </div>
            <div style="flex:1; min-height:180px; display:flex; justify-content:center; background:#0b1120; overflow:auto;">
              <iframe id="ch-preview-frame" sandbox="allow-scripts" style="height:100%; width:100%; border:none; background:#fff; transition:width 0.16s ease;"></iframe>
            </div>
            <div style="height:120px; border-top:1px solid var(--divider); display:flex; flex-direction:column; background:var(--surface-input);">
              <div style="padding:4px 10px; font-size:11px; font-weight:700; color:var(--text-secondary); border-bottom:1px solid var(--divider);">Preview Console & API Bridge</div>
              <div id="ch-console-out" style="flex:1; overflow:auto; padding:6px 10px; font-family:var(--font-mono); font-size:11px; line-height:1.45;"></div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  const pkgListEl = container.querySelector('#ch-pkg-list');
  const formPane = container.querySelector('#ch-form-pane');
  const previewFrame = container.querySelector('#ch-preview-frame');
  const consoleOut = container.querySelector('#ch-console-out');
  const importIn = container.querySelector('#ch-import-in');

  let previewTimer = null;

  function pushConsole(kind, text) {
    consoleLogs.unshift({ kind, text, at: new Date().toLocaleTimeString() });
    if (consoleLogs.length > 60) consoleLogs.length = 60;
    renderConsole();
  }

  function renderConsole() {
    consoleOut.innerHTML =
      consoleLogs.length === 0
        ? '<div style="color:var(--text-muted);">Console ready. Logs and aetherAPI calls from the preview appear here.</div>'
        : consoleLogs
            .map((l) => {
              const col = l.kind === 'error' ? '#ff453a' : l.kind === 'warn' ? '#ffd60a' : l.kind === 'info' ? '#0a84ff' : 'var(--text-primary)';
              return `<div style="color:${col}; word-break:break-word;"><span style="opacity:.6;">[${escapeHtml(l.at)}]</span> ${escapeHtml(l.text)}</div>`;
            })
            .join('');
  }

  const onMessage = (ev) => {
    if (ev.source !== previewFrame.contentWindow) return;
    const msg = ev.data;
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'creatorhub:console') {
      pushConsole(msg.kind || 'log', msg.text || '');
    } else if (msg.type === 'aether:notify') {
      sysState.pushNotification(String(msg.title || draft.name), String(msg.body || ''), { appId: 'creatorhub' });
    }
  };
  window.addEventListener('message', onMessage);
  appCtx?.addCleanup(() => {
    clearTimeout(previewTimer);
    window.removeEventListener('message', onMessage);
  });

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.packageId) {
      const localList = await dbGetAll(STORES.CUSTOM_APPS);
      const found = localList.find((p) => p.id === ctx.packageId) || cloudStore.getCommunityCatalog().find((p) => p.id === ctx.packageId);
      if (found) {
        activeId = found.id;
        draft = structuredClone(found);
      }
    } else if (ctx.forkPackage) {
      const src = structuredClone(ctx.forkPackage);
      src.id = `${src.id}_remix_${Date.now().toString(36).slice(-3)}`.slice(0, 41);
      src.name = `${src.name} Remix`.slice(0, 80);
      src.authorUid = '';
      src.authorName = sysState.googleAccount?.displayName || sysState.prefs.userName || 'Zenith Creator';
      src.developer = src.authorName;
      src.developerBio = `Remixed from ${ctx.forkPackage.developer || 'Community'}`;
      src.publishedToStore = false;
      activeId = null;
      draft = src;
    } else if (ctx.htmlNodeId || ctx.zipNodeId) {
      const node = await vfs.getNode(ctx.htmlNodeId || ctx.zipNodeId);
      if (node) {
        if (/\.zip$/i.test(node.name || '') || node.mime === 'application/zip') {
          const { nodeToUint8 } = await import('../core/zip.js');
          draft = await createPackageFromZipBytes(nodeToUint8(node), { sourceFilename: node.name });
          draft.publishMethod = 'vfs_file';
        } else {
          draft = createPackageFromHtml(node.content || '', {
            sourceFilename: node.name,
            publishMethod: 'vfs_file',
          });
        }
        activeId = null;
        publishBanner = { ok: true, message: `Loaded "${node.name}". Click Publish to Store to share globally.` };
      }
    } else if (typeof ctx.htmlText === 'string' && ctx.htmlText.trim()) {
      draft = createPackageFromHtml(ctx.htmlText, {
        name: ctx.name || undefined,
        sourceFilename: ctx.filename || 'index.html',
        publishMethod: ctx.publishMethod || 'paste_html',
      });
      activeId = null;
      publishBanner = { ok: true, message: 'HTML loaded into Creator Hub. Click Publish to Store to make it public!' };
    }
    if (ctx.openPublisherMode) {
      openPublishWizardModal({
        initialTab: ctx.openPublisherMode,
        onOpenInStudio: (pkg) => {
          draft = structuredClone(pkg);
          activeId = null;
          ensureDraftFiles();
          render();
        },
        onPublished: () => load(),
      });
    }
  }

  async function load() {
    packages = (await dbGetAll(STORES.CUSTOM_APPS)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (initialContextPending && launchContext) {
      initialContextPending = false;
      await applyContext(launchContext);
    }
    ensureDraftFiles();
    render();
  }

  function reloadPreviewFrame() {
    previewFrame.srcdoc = buildPreviewSrcdoc(draft);
  }

  function render() {
    ensureDraftFiles();
    winObj.setTitle(`Creator Hub — ${draft.name || 'Developer Platform'}`);
    pkgListEl.innerHTML =
      packages.length === 0
        ? '<div style="padding:6px 10px; font-size:11.5px; color:var(--text-muted);">No saved projects</div>'
        : packages
            .map(
              (p) => `
            <button class="sidebar-item ${p.id === activeId ? 'active' : ''}" data-pkg="${escapeHtml(p.id)}">
              <span style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(p.name)}</span>
              <span style="font-size:10px; opacity:.65;">v${escapeHtml(p.version)}</span>
            </button>`
            )
            .join('');

    pkgListEl.querySelectorAll('[data-pkg]').forEach((b) =>
      b.addEventListener('click', () => {
        const found = packages.find((p) => p.id === b.dataset.pkg);
        if (found) {
          activeId = found.id;
          draft = structuredClone(found);
          ensureDraftFiles();
          validationResult = null;
          appCtx?.setDirty(false);
          render();
        }
      })
    );

    const iconChoices = ['creatorhub', 'converter', 'kanban', 'flashcards', 'gamegrid', 'sketchpad', 'textedit', 'focus', 'worldclock'];
    const permChoices = ['storage.app', 'notifications', 'fs.read', 'fs.write', 'clipboard', 'ipc.share'];

    const manifestJsonPreview = JSON.stringify(
      {
        id: draft.id,
        name: draft.name,
        version: draft.version,
        category: draft.category,
        description: draft.description,
        developer: draft.developer,
        permissions: draft.permissions || [],
        requiredServices: draft.requiredServices || ['storage', 'events', 'wm'],
        supportedFileTypes: draft.supportedFileTypes || [],
        compatibility: draft.compatibility,
        windowConfig: draft.windowConfig,
      },
      null,
      2
    );

    const codeEditorValue =
      editorTab === 'html'
        ? draft.files['index.html'] || ''
        : editorTab === 'css'
        ? draft.files['styles.css'] || ''
        : editorTab === 'js'
        ? draft.files['app.js'] || ''
        : editorTab === 'manifest'
        ? manifestJsonPreview
        : draft.entry?.html || '';

    formPane.innerHTML = `
      ${
        publishBanner
          ? `<div class="settings-group" style="margin:0; padding:10px; border-color:${publishBanner.ok ? '#30d158' : '#ff453a'};">
               <div style="font-size:12px; font-weight:600; color:${publishBanner.ok ? '#30d158' : '#ff453a'};">${escapeHtml(publishBanner.message)}</div>
             </div>`
          : ''
      }
      <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:space-between; align-items:center;">
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-secondary" id="ch-dup-pkg" style="padding:4px 10px; min-height:26px; font-size:11.5px;">Duplicate</button>
          <button class="btn btn-secondary" id="ch-rename-pkg" style="padding:4px 10px; min-height:26px; font-size:11.5px;">Rename</button>
          ${activeId ? `<button class="btn btn-danger" id="ch-delete-pkg" style="padding:4px 10px; min-height:26px; font-size:11.5px;">Delete</button>` : ''}
        </div>
        <span style="font-size:11px; color:var(--text-muted);">
          ${draft.publishedToStore ? '● Live on Store · ' : ''}/Projects/${escapeHtml(draft.id)}
        </span>
      </div>

      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <div>
          <label style="font-size:11px; color:var(--text-secondary);">App ID</label>
          <input class="app-input" id="ch-id" value="${escapeHtml(draft.id)}" style="width:100%;" />
        </div>
        <div>
          <label style="font-size:11px; color:var(--text-secondary);">Version</label>
          <input class="app-input" id="ch-ver" value="${escapeHtml(draft.version)}" style="width:100%;" />
        </div>
      </div>
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
        <div>
          <label style="font-size:11px; color:var(--text-secondary);">App Name</label>
          <input class="app-input" id="ch-name" value="${escapeHtml(draft.name)}" style="width:100%;" />
        </div>
        <div>
          <label style="font-size:11px; color:var(--text-secondary);">Category</label>
          <select class="app-input" id="ch-cat" style="width:100%;">
            ${APP_CATEGORIES.map((c) => `<option ${c === draft.category ? 'selected' : ''}>${c}</option>`).join('')}
          </select>
        </div>
      </div>
      <div>
        <label style="font-size:11px; color:var(--text-secondary);">Description</label>
        <input class="app-input" id="ch-desc" value="${escapeHtml(draft.description)}" style="width:100%;" />
      </div>
      <div>
        <label style="font-size:11px; color:var(--text-secondary);">Declared Permissions</label>
        <div style="display:flex; gap:4px; flex-wrap:wrap; margin-top:4px;">
          ${permChoices
            .map((p) => {
              const on = (draft.permissions || []).includes(p);
              return `<button class="btn ${on ? 'btn-primary' : 'btn-secondary'} ch-perm-tog" data-perm="${p}" style="min-height:22px; padding:2px 8px; font-size:11px;">${on ? '✓' : '+'} ${p}</button>`;
            })
            .join('')}
        </div>
      </div>
      <div>
        <label style="font-size:11px; color:var(--text-secondary);">Icon Picker</label>
        <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
          ${iconChoices
            .map(
              (k) => `<button class="btn ${draft.iconKey === k ? 'btn-primary' : 'btn-secondary'} ch-icon-pick" data-ikey="${k}" style="padding:4px;">
                        <span style="width:24px; height:24px; display:inline-flex;">${APP_ICONS[k]}</span>
                      </button>`
            )
            .join('')}
        </div>
      </div>
      <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; justify-content:space-between; padding:6px 8px; border-radius:10px; background:var(--surface-input);">
        <div style="display:flex; gap:4px; align-items:center;">
          <button class="btn ${studioMode === 'code' ? 'btn-primary' : 'btn-secondary'}" id="ch-mode-code" style="padding:3px 10px; min-height:25px; font-size:11px;">Code Mode</button>
          <button class="btn ${studioMode === 'visual' ? 'btn-primary' : 'btn-secondary'}" id="ch-mode-visual" style="padding:3px 10px; min-height:25px; font-size:11px;">Visual App Studio</button>
        </div>
        ${activeId ? `<button class="btn ${showDiff ? 'btn-primary' : 'btn-secondary'}" id="ch-toggle-diff" style="padding:3px 10px; min-height:25px; font-size:11px;">${showDiff ? 'Hide Version Diff' : 'Compare vs Saved'}</button>` : ''}
      </div>
      ${
        showDiff && activeId
          ? (() => {
              const saved = packages.find((p) => p.id === activeId);
              const savedHtml = saved?.entry?.html || '';
              const draftHtml = draft.entry?.html || '';
              const changed = savedHtml !== draftHtml || saved?.version !== draft.version || saved?.name !== draft.name;
              return `<div class="settings-group" style="margin:0;padding:10px;border-color:var(--accent);">
                <div style="font-weight:700;font-size:12px;">Version Diff vs Saved (${escapeHtml(saved?.version || '1.0.0')} → ${escapeHtml(draft.version)})</div>
                <div style="font-size:11.5px;color:var(--text-secondary);">
                  ${changed ? `Changed · Saved HTML: ${savedHtml.length} chars vs Draft HTML: ${draftHtml.length} chars` : 'No unsaved differences compared to the stored package record.'}
                </div>
              </div>`;
            })()
          : ''
      }
      ${
        studioMode === 'visual'
          ? (() => {
              const sel = visualBlocks.find((b) => b.id === selectedBlockId) || visualBlocks[0] || null;
              return `<div class="settings-group" style="margin:0;padding:10px;gap:8px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;flex-wrap:wrap;">
                  <strong style="font-size:12px;">Sandboxed Visual Web App Builder</strong>
                  <span style="font-size:10.5px;color:var(--text-muted);">Compiles standard sandboxed HTML/CSS/JS</span>
                </div>
                <div style="display:flex;gap:4px;flex-wrap:wrap;">
                  ${['header', 'stat', 'input', 'button', 'list', 'table']
                    .map((bt) => `<button type="button" class="btn btn-secondary ch-vs-add" data-btype="${bt}" style="padding:2px 8px;min-height:24px;font-size:11px;">+ ${bt}</button>`)
                    .join('')}
                </div>
                <div style="display:flex;flex-direction:column;gap:4px;max-height:130px;overflow-y:auto;">
                  ${visualBlocks
                    .map(
                      (b, idx) => `<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 8px;border-radius:8px;border:1px solid ${b.id === selectedBlockId ? 'var(--accent)' : 'var(--divider)'};background:var(--surface-input);">
                        <button type="button" class="ch-vs-sel" data-bid="${escapeHtml(b.id)}" style="border:none;background:transparent;color:var(--text-primary);font-size:11.5px;font-weight:600;cursor:pointer;text-align:left;flex:1;">${idx + 1}. [${escapeHtml(b.type)}] ${escapeHtml(b.label || b.title)}</button>
                        <button type="button" class="btn btn-secondary ch-vs-up" data-idx="${idx}" style="padding:1px 6px;min-height:20px;font-size:10.5px;" ${idx === 0 ? 'disabled' : ''}>↑</button>
                        <button type="button" class="btn btn-secondary ch-vs-dn" data-idx="${idx}" style="padding:1px 6px;min-height:20px;font-size:10.5px;" ${idx === visualBlocks.length - 1 ? 'disabled' : ''}>↓</button>
                        <button type="button" class="btn btn-danger ch-vs-del" data-idx="${idx}" style="padding:1px 6px;min-height:20px;font-size:10.5px;">×</button>
                      </div>`
                    )
                    .join('')}
                </div>
                ${
                  sel
                    ? `<div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;padding-top:4px;border-top:1px solid var(--divider);">
                         <input class="app-input" id="ch-vs-title" value="${escapeHtml(sel.title || '')}" placeholder="Title" />
                         <input class="app-input" id="ch-vs-label" value="${escapeHtml(sel.label || '')}" placeholder="Label" />
                         <input class="app-input" id="ch-vs-val" value="${escapeHtml(sel.initialValue || '')}" placeholder="Initial Value" />
                         <input class="app-input" id="ch-vs-key" value="${escapeHtml(sel.storageKey || '')}" placeholder="Storage Key" />
                       </div>`
                    : ''
                }
              </div>`;
            })()
          : ''
      }
      <div style="flex:1; display:flex; flex-direction:column; min-height:200px;">
        <div style="display:flex; gap:4px; margin-bottom:6px; flex-wrap:wrap;">
          ${[
            ['compiled', 'Compiled entry.html'],
            ['html', 'index.html'],
            ['css', 'styles.css'],
            ['js', 'app.js'],
            ['manifest', 'manifest.json (Read Only)'],
          ]
            .map(([tid, tlbl]) => `<button class="btn ${editorTab === tid ? 'btn-primary' : 'btn-secondary'} ch-ed-tab" data-etab="${tid}" style="padding:3px 9px; min-height:24px; font-size:11px;">${tlbl}</button>`)
            .join('')}
        </div>
        <textarea class="app-input textedit-textarea mono" id="ch-code-ed" ${editorTab === 'manifest' ? 'readonly' : ''} style="flex:1; min-height:175px; border:1px solid var(--divider);">${escapeHtml(codeEditorValue)}</textarea>
      </div>
      ${
        validationResult
          ? `<div class="settings-group" style="margin:0; padding:10px; border-color:${validationResult.valid ? '#30d158' : '#ff453a'};">
               <strong style="font-size:12px; color:${validationResult.valid ? '#30d158' : '#ff453a'};">
                 ${validationResult.valid ? 'Manifest Validated (.aetherapp.json ready)' : 'Validation Failed'}
               </strong>
               ${validationResult.errors.length ? `<div style="font-size:11.5px;">${validationResult.errors.map(escapeHtml).join('<br>')}</div>` : ''}
             </div>`
          : ''
      }
    `;

    reloadPreviewFrame();
    renderConsole();

    formPane.querySelector('#ch-id').addEventListener('input', (e) => {
      draft.id = e.target.value.trim();
      appCtx?.setDirty(true, 'Unsaved changes in Creator Hub project.');
    });
    formPane.querySelector('#ch-ver').addEventListener('input', (e) => {
      draft.version = e.target.value.trim();
      appCtx?.setDirty(true);
    });
    formPane.querySelector('#ch-name').addEventListener('input', (e) => {
      draft.name = e.target.value;
      appCtx?.setDirty(true);
    });
    formPane.querySelector('#ch-cat').addEventListener('change', (e) => {
      draft.category = e.target.value;
      appCtx?.setDirty(true);
    });
    formPane.querySelector('#ch-desc').addEventListener('input', (e) => {
      draft.description = e.target.value;
      appCtx?.setDirty(true);
    });

    formPane.querySelectorAll('.ch-perm-tog').forEach((b) =>
      b.addEventListener('click', () => {
        const list = new Set(draft.permissions || []);
        if (list.has(b.dataset.perm)) list.delete(b.dataset.perm);
        else list.add(b.dataset.perm);
        draft.permissions = [...list];
        appCtx?.setDirty(true);
        render();
      })
    );

    formPane.querySelectorAll('.ch-icon-pick').forEach((b) =>
      b.addEventListener('click', () => {
        draft.iconKey = b.dataset.ikey;
        appCtx?.setDirty(true);
        render();
      })
    );

    const syncVisualBlocksToDraft = () => {
      const built = buildVisualStudioPackageHtml(visualBlocks, { name: draft.name, accentColor: visualBlocks[0]?.accentColor || '#0a84ff' });
      draft.files['index.html'] = built.html;
      draft.files['styles.css'] = built.css;
      draft.files['app.js'] = built.js;
      draft.entry = { html: built.compiled };
      appCtx?.setDirty(true);
      const edEl = formPane.querySelector('#ch-code-ed');
      if (edEl && editorTab !== 'manifest') {
        edEl.value = editorTab === 'html' ? built.html : editorTab === 'css' ? built.css : editorTab === 'js' ? built.js : built.compiled;
      }
      reloadPreviewFrame();
    };

    formPane.querySelector('#ch-mode-code')?.addEventListener('click', () => {
      studioMode = 'code';
      render();
    });
    formPane.querySelector('#ch-mode-visual')?.addEventListener('click', () => {
      studioMode = 'visual';
      syncVisualBlocksToDraft();
      render();
    });
    formPane.querySelector('#ch-toggle-diff')?.addEventListener('click', () => {
      showDiff = !showDiff;
      render();
    });
    formPane.querySelectorAll('.ch-vs-add').forEach((b) =>
      b.addEventListener('click', () => {
        const nb = {
          id: `vb_${Date.now().toString(36).slice(-4)}`,
          type: b.dataset.btype,
          title: `New ${b.dataset.btype}`,
          label: `${b.dataset.btype} Label`,
          initialValue: b.dataset.btype === 'stat' ? '0' : 'Ready',
          storageKey: `key_${visualBlocks.length + 1}`,
          accentColor: '#0a84ff',
        };
        visualBlocks.push(nb);
        selectedBlockId = nb.id;
        syncVisualBlocksToDraft();
        render();
      })
    );
    formPane.querySelectorAll('.ch-vs-sel').forEach((b) =>
      b.addEventListener('click', () => {
        selectedBlockId = b.dataset.bid;
        render();
      })
    );
    formPane.querySelectorAll('.ch-vs-up').forEach((b) =>
      b.addEventListener('click', () => {
        const i = Number(b.dataset.idx);
        if (i > 0) {
          [visualBlocks[i - 1], visualBlocks[i]] = [visualBlocks[i], visualBlocks[i - 1]];
          syncVisualBlocksToDraft();
          render();
        }
      })
    );
    formPane.querySelectorAll('.ch-vs-dn').forEach((b) =>
      b.addEventListener('click', () => {
        const i = Number(b.dataset.idx);
        if (i < visualBlocks.length - 1) {
          [visualBlocks[i + 1], visualBlocks[i]] = [visualBlocks[i], visualBlocks[i + 1]];
          syncVisualBlocksToDraft();
          render();
        }
      })
    );
    formPane.querySelectorAll('.ch-vs-del').forEach((b) =>
      b.addEventListener('click', () => {
        const i = Number(b.dataset.idx);
        visualBlocks.splice(i, 1);
        selectedBlockId = visualBlocks[0]?.id || null;
        syncVisualBlocksToDraft();
        render();
      })
    );
    ['#ch-vs-title', '#ch-vs-label', '#ch-vs-val', '#ch-vs-key'].forEach((selId, fIdx) => {
      formPane.querySelector(selId)?.addEventListener('input', (e) => {
        const blk = visualBlocks.find((b) => b.id === selectedBlockId);
        if (!blk) return;
        const field = ['title', 'label', 'initialValue', 'storageKey'][fIdx];
        blk[field] = e.target.value;
        syncVisualBlocksToDraft();
      });
    });

    formPane.querySelectorAll('.ch-ed-tab').forEach((b) =>
      b.addEventListener('click', () => {
        editorTab = b.dataset.etab;
        render();
      })
    );

    formPane.querySelector('#ch-code-ed').addEventListener('input', (e) => {
      const val = e.target.value;
      if (editorTab === 'compiled') {
        draft.entry = { html: val };
      } else if (editorTab === 'html') {
        draft.files['index.html'] = val;
        draft.entry = { html: compileFilesToHtml(draft.files['index.html'], draft.files['styles.css'], draft.files['app.js']) };
      } else if (editorTab === 'css') {
        draft.files['styles.css'] = val;
        draft.entry = { html: compileFilesToHtml(draft.files['index.html'], draft.files['styles.css'], draft.files['app.js']) };
      } else if (editorTab === 'js') {
        draft.files['app.js'] = val;
        draft.entry = { html: compileFilesToHtml(draft.files['index.html'], draft.files['styles.css'], draft.files['app.js']) };
      }
      appCtx?.setDirty(true, 'Unsaved source edits in Creator Hub.');
      appCtx?.setRecoveryDraft({ id: draft.id, name: draft.name, entryHtml: draft.entry?.html?.slice(0, 600) });
      clearTimeout(previewTimer);
      previewTimer = setTimeout(reloadPreviewFrame, 280);
    });

    formPane.querySelector('#ch-dup-pkg').addEventListener('click', () => {
      activeId = null;
      draft = structuredClone(draft);
      draft.id = `${draft.id}_copy_${Date.now().toString(36).slice(-3)}`.slice(0, 40);
      draft.name = `${draft.name} Copy`;
      validationResult = null;
      appCtx?.setDirty(true);
      render();
    });

    formPane.querySelector('#ch-rename-pkg').addEventListener('click', async () => {
      const nextName = await dialogService.prompt({ title: 'Rename Project', message: 'Enter new application name:', defaultValue: draft.name });
      if (nextName && nextName.trim().length >= 2) {
        draft.name = nextName.trim();
        appCtx?.setDirty(true);
        render();
      }
    });

    formPane.querySelector('#ch-delete-pkg')?.addEventListener('click', async () => {
      const ok = await dialogService.confirm({
        title: 'Delete Saved Project?',
        message: `Remove "${draft.name}" (${activeId}) from Creator Hub saved packages?`,
        confirmLabel: 'Delete',
        danger: true,
      });
      if (!ok) return;
      await dbDelete(STORES.CUSTOM_APPS, activeId);
      packages = packages.filter((p) => p.id !== activeId);
      activeId = null;
      draft = makeBlankDraft(STARTER_TEMPLATES[0]);
      appCtx?.setDirty(false);
      bus.emit('apps:installed-changed');
      render();
    });
  }

  async function saveDraftToWorkspace({ publishStore = false, syncToCloud = false } = {}) {
    validationResult = validateAetherPackage(draft);
    if (!validationResult.valid) {
      publishBanner = { ok: false, message: `Validation error: ${validationResult.errors.join(' ')}` };
      render();
      return null;
    }
    let pkgRecord = {
      ...structuredClone(draft),
      updatedAt: Date.now(),
      publishedToStore: publishStore || Boolean(draft.publishedToStore),
    };

    if (syncToCloud) {
      const pubRes = await cloudStore.publishPackage(pkgRecord, { installLocally: true });
      pkgRecord = pubRes.pkg;
      draft = structuredClone(pkgRecord);
        publishBanner = {
        ok: true,
        message: pubRes.syncedToCloud
          ? `Published "${pkgRecord.name}" v${pkgRecord.version} to Global Cloud App Store — visible to all Zenith OS users!`
          : `Published "${pkgRecord.name}" v${pkgRecord.version} to Shared App Store Catalog!`,
      };
    } else {
      await dbPut(STORES.CUSTOM_APPS, pkgRecord);
      if (publishStore) {
        await dbPut(STORES.APPS, {
          id: pkgRecord.id,
          version: pkgRecord.version,
          installedAt: Date.now(),
          isCustom: true,
        });
      }
    }

    await syncProjectToVfs(pkgRecord);
    activeId = pkgRecord.id;
    packages = [pkgRecord, ...packages.filter((p) => p.id !== pkgRecord.id)];
    appCtx?.setDirty(false);
    await registerAllApps();
    bus.emit('apps:installed-changed');
    return pkgRecord;
  }

  async function importDroppedOrSelectedFile(file) {
    if (!file) return;
    const nameLower = (file.name || '').toLowerCase();
    try {
      if (nameLower.endsWith('.html') || nameLower.endsWith('.htm')) {
        const html = await file.text();
        draft = createPackageFromHtml(html, {
          sourceFilename: file.name,
          publishMethod: 'html_upload',
        });
        activeId = null;
        validationResult = validateAetherPackage(draft);
        publishBanner = {
          ok: true,
          message: `Imported HTML file "${file.name}". Preview it or click "Publish to Store" to share globally!`,
        };
      } else if (nameLower.endsWith('.zip')) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        draft = await createPackageFromZipBytes(bytes, { sourceFilename: file.name });
        activeId = null;
        validationResult = validateAetherPackage(draft);
        publishBanner = {
          ok: true,
          message: `Unpacked ZIP web bundle "${file.name}". Ready to preview and publish globally!`,
        };
      } else {
        draft = createPackageFromManifest(await file.text());
        activeId = null;
        validationResult = validateAetherPackage(draft);
        publishBanner = { ok: true, message: `Loaded manifest "${draft.name}" for editing & publishing.` };
      }
      ensureDraftFiles();
    } catch (err) {
      validationResult = { valid: false, errors: [err?.message || 'Could not import selected file.'] };
      publishBanner = { ok: false, message: validationResult.errors[0] };
    }
    render();
  }

  container.querySelectorAll('.ch-tpl').forEach((b) =>
    b.addEventListener('click', () => {
      const tpl = STARTER_TEMPLATES.find((t) => t.id === b.dataset.tpl);
      if (tpl) {
        activeId = null;
        validationResult = null;
        publishBanner = null;
        draft = makeBlankDraft(tpl);
        appCtx?.setDirty(false);
        render();
      }
    })
  );

  container.querySelectorAll('.ch-way').forEach((b) =>
    b.addEventListener('click', () => {
      openPublishWizardModal({
        initialTab: b.dataset.way,
        onOpenInStudio: (pkg) => {
          draft = structuredClone(pkg);
          activeId = null;
          ensureDraftFiles();
          publishBanner = { ok: true, message: `Loaded "${draft.name}" into Creator Studio. Edit or click Publish to Store.` };
          render();
        },
        onPublished: () => load(),
      });
    })
  );

  formPane.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('Files')) e.preventDefault();
  });
  formPane.addEventListener('drop', async (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file && /\.(html?|zip|json|aetherapp\.json)$/i.test(file.name)) {
      e.preventDefault();
      await importDroppedOrSelectedFile(file);
    }
  });

  container.querySelector('#ch-open-projects-vfs').addEventListener('click', () => {
    bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.PROJECTS } });
  });

  container.querySelector('#ch-refresh-preview').addEventListener('click', reloadPreviewFrame);
  container.querySelectorAll('.ch-vp-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      previewViewport = btn.dataset.vp || 'desktop';
      previewFrame.style.width =
        previewViewport === 'tablet' ? '768px' : previewViewport === 'mobile' ? '375px' : '100%';
      container.querySelectorAll('.ch-vp-btn').forEach((b) => {
        b.className = `btn ${b.dataset.vp === previewViewport ? 'btn-primary' : 'btn-secondary'} ch-vp-btn`;
      });
    })
  );
  container.querySelector('#ch-clear-console').addEventListener('click', () => {
    consoleLogs = [];
    renderConsole();
  });

  container.querySelector('#ch-validate').addEventListener('click', () => {
    validationResult = validateAetherPackage(draft);
    render();
  });

  container.querySelector('#ch-save-proj').addEventListener('click', async () => {
    const saved = await saveDraftToWorkspace({ publishStore: false, syncToCloud: false });
    if (saved) {
      sysState.pushNotification('Creator Hub', `Saved "${saved.name}" and synced files to /Projects/${saved.id}.`, {
        appId: 'finder',
        context: { folderId: ROOT_IDS.PROJECTS },
      });
      render();
    }
  });

  container.querySelector('#ch-test-run').addEventListener('click', async () => {
    const saved = await saveDraftToWorkspace({ publishStore: true, syncToCloud: false });
    if (saved) {
      render();
      bus.emit('app:launch', { appId: saved.id });
    }
  });

  container.querySelector('#ch-export').addEventListener('click', async () => {
    validationResult = validateAetherPackage(draft);
    if (!validationResult.valid) {
      render();
      return;
    }
    const payload = JSON.stringify(draft, null, 2);
    const filename = `${draft.id}.aetherapp.json`;
    await vfs.createFile(ROOT_IDS.DOCUMENTS, filename, payload, 'application/json');
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    sysState.pushNotification('Creator Hub', `Exported ${filename} to Documents & device.`, { appId: 'finder', context: { folderId: ROOT_IDS.DOCUMENTS } });
    render();
  });

  container.querySelector('#ch-publish').addEventListener('click', async () => {
    const btn = container.querySelector('#ch-publish');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Publishing...';
    }
    try {
      const pkgRecord = await saveDraftToWorkspace({ publishStore: true, syncToCloud: true });
      if (pkgRecord) {
        sysState.pushNotification(
          'Creator Hub',
          `Published "${pkgRecord.name}" v${pkgRecord.version} globally to Zenith App Store!`,
          { appId: 'appstore', context: { appId: pkgRecord.id } }
        );
        render();
      }
    } catch (err) {
      publishBanner = { ok: false, message: err?.message || 'Failed to publish to global App Store.' };
      sysState.showToast('Publish Failed', publishBanner.message);
      render();
    } finally {
      const btnNow = container.querySelector('#ch-publish');
      if (btnNow) {
        btnNow.disabled = false;
        btnNow.textContent = 'Publish to Store';
      }
    }
  });

  container.querySelector('#ch-import-btn').addEventListener('click', () => importIn.click());
  importIn.addEventListener('change', async () => {
    const file = importIn.files?.[0];
    if (file) await importDroppedOrSelectedFile(file);
    importIn.value = '';
  });

  const offStore = bus.on('store:catalog-changed', async () => {
    packages = (await dbGetAll(STORES.CUSTOM_APPS)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  });
  appCtx?.addCleanup?.(offStore);

  load();

  return {
    async applyContext(ctx) {
      await applyContext(ctx);
      ensureDraftFiles();
      render();
    },
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
