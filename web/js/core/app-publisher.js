import {
  APP_CATEGORIES,
  PUBLISH_METHOD_META,
  cloudStore,
  createPackageFromHtml,
  createPackageFromZipBytes,
  createPackageFromUrl,
  createPackageFromManifest,
  validateAetherPackage,
} from './cloud-store.js';
import { vfs, ROOT_IDS } from './fs.js';
import { nodeToUint8 } from './zip.js';
import { sysState } from './state.js';
import { bus } from './events.js';
import { APP_ICONS } from './icons.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

export const ALL_PUBLISH_PATHWAYS = [
  {
    id: 'creator_studio',
    icon: '⌘',
    title: 'Creator Hub Studio',
    desc: 'Build multi-file HTML, CSS & JS apps from templates with live console.',
  },
  {
    id: 'html_upload',
    icon: '📄',
    title: 'Upload / Drop .html File',
    desc: 'Publish any single-file HTML app from your device.',
  },
  {
    id: 'paste_html',
    icon: '📋',
    title: 'Paste Raw HTML Code',
    desc: 'Paste an HTML page or snippet and publish to everyone.',
  },
  {
    id: 'zip_archive',
    icon: '🗜',
    title: 'Import .zip Web Bundle',
    desc: 'Auto-unpack index.html + inline local CSS/JS assets.',
  },
  {
    id: 'vfs_file',
    icon: '📁',
    title: 'Publish from Zenith Drive',
    desc: 'Choose an existing .html, .zip, or .aetherapp.json in Files.',
  },
  {
    id: 'url_wrapper',
    icon: '🌐',
    title: 'Publish Web App URL',
    desc: 'Wrap an HTTPS web app or tool into an installable OS window.',
  },
  {
    id: 'aetherapp_json',
    icon: '📦',
    title: 'Import .aetherapp.json Manifest',
    desc: 'Upload or paste an exported Zenith OS package bundle.',
  },
];

async function readZipFileBytes(file) {
  const buf = await file.arrayBuffer();
  return new Uint8Array(buf);
}

/**
 * Opens an interactive multi-pathway App Store Publisher dialog.
 * Can load an initial HTML file, VFS node, or switch straight to a specific publish pathway,
 * and either publish directly to the global Cloud Store or hand off to Creator Hub Studio.
 */
export async function openPublishWizardModal({
  initialTab = 'html_upload',
  initialHtml = '',
  initialName = '',
  initialNodeId = null,
  initialUrl = '',
  onOpenInStudio = null,
  onPublished = null,
} = {}) {
  let activeTab = initialTab === 'creator_studio' ? 'html_upload' : initialTab;
  let draftPkg = null;
  let statusMsg = null; // { ok: boolean, text: string }
  let busy = false;
  let vfsCandidates = [];

  if (initialNodeId) {
    try {
      const node = await vfs.getNode(initialNodeId);
      if (node) {
        if (/\.zip$/i.test(node.name || '') || node.mime === 'application/zip') {
          activeTab = 'zip_archive';
          draftPkg = await createPackageFromZipBytes(nodeToUint8(node), { sourceFilename: node.name });
          draftPkg.publishMethod = 'zip_archive';
        } else if (/\.aetherapp\.json$|\.json$/i.test(node.name || '')) {
          activeTab = 'aetherapp_json';
          draftPkg = createPackageFromManifest(node.content || '');
        } else {
          activeTab = 'vfs_file';
          draftPkg = createPackageFromHtml(node.content || '', {
            name: initialName || undefined,
            sourceFilename: node.name,
            publishMethod: 'vfs_file',
          });
        }
      }
    } catch (err) {
      statusMsg = { ok: false, text: err?.message || 'Could not load selected Zenith Drive file.' };
    }
  } else if (initialHtml) {
    draftPkg = createPackageFromHtml(initialHtml, {
      name: initialName || undefined,
      publishMethod: initialTab === 'paste_html' ? 'paste_html' : 'html_upload',
    });
  } else if (initialUrl) {
    activeTab = 'url_wrapper';
    try {
      draftPkg = createPackageFromUrl(initialUrl, { name: initialName || undefined });
    } catch {}
  }

  try {
    const all = await vfs.listAll();
    vfsCandidates = all.filter(
      (n) =>
        n.type === 'file' &&
        n.parentId !== ROOT_IDS.TRASH &&
        /\.(html?|zip|aetherapp\.json|json)$/i.test(n.name || '')
    );
  } catch {
    vfsCandidates = [];
  }

  const overlay = document.createElement('div');
  overlay.className = 'overlay-backdrop aether-confirm-backdrop';
  overlay.style.alignItems = 'center';
  overlay.style.paddingTop = 'calc(16px + var(--safe-top))';
  overlay.style.zIndex = '4100';

  function closeModal() {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.stopPropagation();
      closeModal();
    }
  }
  document.addEventListener('keydown', onKey);

  const iconChoices = ['converter', 'creatorhub', 'kanban', 'flashcards', 'gamegrid', 'sketchpad', 'textedit', 'focus', 'worldclock'];

  function renderDraftEditor() {
    if (!draftPkg) {
      return `
        <div class="settings-group" style="margin:0;padding:12px;color:var(--text-secondary);font-size:12px;">
          Provide HTML, a .zip bundle, a Zenith Drive file, a Web URL, or an .aetherapp.json manifest on the left to preview &amp; publish globally to all Zenith OS users.
        </div>`;
    }
    const methodInfo = PUBLISH_METHOD_META[draftPkg.publishMethod] || { label: 'HTML App' };
    return `
      <div style="display:flex;flex-direction:column;gap:8px;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
          <strong style="font-size:12.5px;">Package Ready (${esc(methodInfo.label)})</strong>
          <span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(10,132,255,0.16);color:#60a5fa;">
            ${cloudStore.isCloudSyncAvailable() ? 'Cloud Firestore Global Publish' : 'Local Store + Sign-In for Cloud'}
          </span>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <div>
            <label style="font-size:11px;color:var(--text-secondary);">App Name</label>
            <input class="app-input" id="pub-name" value="${esc(draftPkg.name)}" style="width:100%;" />
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);">App ID</label>
            <input class="app-input" id="pub-id" value="${esc(draftPkg.id)}" style="width:100%;" />
          </div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
          <div>
            <label style="font-size:11px;color:var(--text-secondary);">Category</label>
            <select class="app-input" id="pub-cat" style="width:100%;">
              ${APP_CATEGORIES.map((c) => `<option ${c === draftPkg.category ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);">Version</label>
            <input class="app-input" id="pub-ver" value="${esc(draftPkg.version || '1.0.0')}" style="width:100%;" />
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);">Developer</label>
            <input class="app-input" id="pub-dev" value="${esc(draftPkg.developer || '')}" style="width:100%;" />
          </div>
        </div>
        <div>
          <label style="font-size:11px;color:var(--text-secondary);">Description</label>
          <input class="app-input" id="pub-desc" value="${esc(draftPkg.description || '')}" style="width:100%;" />
        </div>
        <div>
          <label style="font-size:11px;color:var(--text-secondary);">Icon</label>
          <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:3px;">
            ${iconChoices
              .map(
                (k) => `<button type="button" class="btn ${draftPkg.iconKey === k ? 'btn-primary' : 'btn-secondary'} pub-icon-btn" data-ikey="${k}" style="padding:4px;">
                          <span style="width:20px;height:20px;display:inline-flex;">${APP_ICONS[k] || ''}</span>
                        </button>`
              )
              .join('')}
          </div>
        </div>
        <div>
          <div style="font-size:11px;color:var(--text-secondary);margin-bottom:4px;">Live Sandboxed Preview (${Math.round((draftPkg.entry?.html?.length || 0) / 1024)} KB)</div>
          <iframe sandbox="allow-scripts" id="pub-preview-frame" style="width:100%;height:145px;border:1px solid var(--divider);border-radius:10px;background:#fff;"></iframe>
        </div>
      </div>`;
  }

  function renderSourcePanel() {
    if (activeTab === 'html_upload') {
      return `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div id="pub-html-drop" style="border:2px dashed var(--divider);border-radius:14px;padding:24px 16px;text-align:center;background:var(--surface-input);cursor:pointer;">
            <div style="font-size:24px;margin-bottom:6px;">📄</div>
            <div style="font-weight:700;font-size:13px;">Choose or Drop an .html / .htm File</div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:4px;">Title, description &amp; category are detected automatically.</div>
            <button type="button" class="btn btn-primary" id="pub-html-pick" style="margin-top:12px;">Select HTML File</button>
            <input type="file" id="pub-html-file" accept=".html,.htm,text/html" hidden />
          </div>
        </div>`;
    }
    if (activeTab === 'paste_html') {
      return `
        <div style="display:flex;flex-direction:column;gap:8px;">
          <label style="font-size:11.5px;color:var(--text-secondary);">Paste complete HTML document or snippet:</label>
          <textarea class="app-input mono" id="pub-paste-area" placeholder="<!DOCTYPE html><html>...</html>" style="width:100%;min-height:190px;font-size:11.5px;">${esc(
            draftPkg?.publishMethod === 'paste_html' ? draftPkg.entry?.html || '' : initialHtml || ''
          )}</textarea>
          <button type="button" class="btn btn-secondary" id="pub-paste-load">Load &amp; Preview HTML</button>
        </div>`;
    }
    if (activeTab === 'zip_archive') {
      return `
        <div style="display:flex;flex-direction:column;gap:10px;">
          <div id="pub-zip-drop" style="border:2px dashed var(--divider);border-radius:14px;padding:24px 16px;text-align:center;background:var(--surface-input);cursor:pointer;">
            <div style="font-size:24px;margin-bottom:6px;">🗜</div>
            <div style="font-weight:700;font-size:13px;">Upload .zip Web App Bundle</div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:4px;">Unpacks index.html, manifest.json &amp; inlines local .css / .js assets cleanly.</div>
            <button type="button" class="btn btn-primary" id="pub-zip-pick" style="margin-top:12px;">Select .zip Archive</button>
            <input type="file" id="pub-zip-file" accept=".zip,application/zip" hidden />
          </div>
        </div>`;
    }
    if (activeTab === 'vfs_file') {
      return `
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div style="font-size:12px;color:var(--text-secondary);">Select any .html, .zip, or .aetherapp.json stored inside Files:</div>
          <div style="max-height:220px;overflow:auto;display:flex;flex-direction:column;gap:5px;">
            ${
              vfsCandidates.length === 0
                ? '<div style="font-size:12px;color:var(--text-muted);padding:12px;text-align:center;">No .html, .zip, or .aetherapp.json files found in Zenith Drive yet.</div>'
                : vfsCandidates
                    .map(
                      (n) => `
                  <button type="button" class="toolbar-popover-item pub-vfs-pick" data-nid="${esc(n.id)}" style="border:1px solid var(--divider);border-radius:10px;padding:8px 10px;">
                    <span style="flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(n.name)}</span>
                    <span style="font-size:11px;color:var(--text-muted);">${Math.max(1, Math.round((n.size || 0) / 1024))} KB</span>
                  </button>`
                    )
                    .join('')
            }
          </div>
        </div>`;
    }
    if (activeTab === 'url_wrapper') {
      return `
        <div style="display:flex;flex-direction:column;gap:8px;">
          <label style="font-size:11.5px;color:var(--text-secondary);">Target Website / Web App URL (https://...)</label>
          <input class="app-input" id="pub-url-in" value="${esc(draftPkg?.sourceUrl || initialUrl || '')}" placeholder="https://example.com" style="width:100%;" />
          <label style="font-size:11.5px;color:var(--text-secondary);">Optional App Title</label>
          <input class="app-input" id="pub-url-title" value="${esc(draftPkg?.publishMethod === 'url_wrapper' ? draftPkg.name : '')}" placeholder="My Web Tool" style="width:100%;" />
          <button type="button" class="btn btn-secondary" id="pub-url-build">Build Web App Package</button>
          <div style="font-size:11px;color:var(--text-muted);line-height:1.45;">
            Generates a safe Zenith OS app window with a direct Open in New Tab button for sites that restrict iframe embedding.
          </div>
        </div>`;
    }
    return `
      <div style="display:flex;flex-direction:column;gap:8px;">
        <button type="button" class="btn btn-secondary" id="pub-json-pick">Upload .aetherapp.json File</button>
        <input type="file" id="pub-json-file" accept=".json,.aetherapp.json,application/json" hidden />
        <label style="font-size:11.5px;color:var(--text-secondary);">Or paste .aetherapp.json manifest:</label>
        <textarea class="app-input mono" id="pub-json-area" placeholder='{"id":"my_app",...}' style="width:100%;min-height:145px;font-size:11px;"></textarea>
        <button type="button" class="btn btn-secondary" id="pub-json-parse">Validate &amp; Load JSON</button>
      </div>`;
  }

  function render() {
    const tabItems = [
      ['html_upload', 'Upload .html'],
      ['paste_html', 'Paste HTML'],
      ['zip_archive', 'ZIP Bundle'],
      ['vfs_file', 'Zenith Drive'],
      ['url_wrapper', 'Web URL'],
      ['aetherapp_json', '.aetherapp.json'],
    ];
    const showAuthCta = sysState.canUseGoogleAuth() && !sysState.googleAccount?.signedIn;

    overlay.innerHTML = `
      <div class="glass-panel confirm-modal liquid-glass" role="dialog" aria-label="Publish App to Zenith App Store" style="width:min(820px,95vw);max-height:90vh;display:flex;flex-direction:column;gap:12px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;">
          <div>
            <div style="font-size:11px;font-weight:700;color:var(--accent);text-transform:uppercase;">Global Zenith App Store Publisher</div>
            <h3 style="margin:2px 0 0;font-size:16px;">Publish App to Everyone</h3>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${showAuthCta ? '<button type="button" class="btn btn-primary" id="pub-google-signin">Sign in with Google to Publish Globally</button>' : ''}
            ${onOpenInStudio ? `<button type="button" class="btn btn-secondary" id="pub-open-studio" ${draftPkg ? '' : 'disabled'}>Edit in Creator Studio</button>` : ''}
            <button type="button" class="btn btn-secondary" id="pub-close">Close</button>
          </div>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${tabItems
            .map(
              ([id, label]) =>
                `<button type="button" class="btn ${activeTab === id ? 'btn-primary' : 'btn-secondary'} pub-tab-btn" data-ptab="${id}" style="min-height:28px;padding:4px 10px;font-size:12px;">${label}</button>`
            )
            .join('')}
        </div>

        ${
          statusMsg
            ? `<div class="settings-group" style="margin:0;padding:8px 12px;border-color:${statusMsg.ok ? '#30d158' : '#ff453a'};">
                 <span style="font-size:12px;font-weight:600;color:${statusMsg.ok ? '#30d158' : '#ff453a'};">${esc(statusMsg.text)}</span>
               </div>`
            : ''
        }

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(270px,1fr));gap:14px;overflow:auto;min-height:0;flex:1;">
          <div>${renderSourcePanel()}</div>
          <div>${renderDraftEditor()}</div>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;border-top:1px solid var(--divider);padding-top:10px;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:var(--text-secondary);">
            ${cloudStore.isCloudSyncAvailable() ? 'Published apps appear immediately in everyone’s App Store and stay sandboxed.' : 'Installs locally in App Store now; sign in with Google to publish globally to all Zenith OS users.'}
          </span>
          <button type="button" class="btn btn-primary" id="pub-submit" ${draftPkg && !busy ? '' : 'disabled'}>
            ${busy ? 'Publishing...' : 'Publish to App Store'}
          </button>
        </div>
      </div>
    `;

    const frame = overlay.querySelector('#pub-preview-frame');
    if (frame && draftPkg?.entry?.html) {
      frame.srcdoc = draftPkg.entry.html;
    }

    overlay.querySelector('#pub-google-signin')?.addEventListener('click', () => sysState.switchGoogleAccount());
    overlay.querySelector('#pub-close')?.addEventListener('click', closeModal);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) closeModal();
    });
    overlay.querySelectorAll('.pub-tab-btn').forEach((b) =>
      b.addEventListener('click', () => {
        activeTab = b.dataset.ptab;
        statusMsg = null;
        render();
      })
    );

    // Tab 1: Upload / Drop HTML file
    const htmlIn = overlay.querySelector('#pub-html-file');
    const handleHtmlFile = async (file) => {
      if (!file) return;
      try {
        const text = await file.text();
        draftPkg = createPackageFromHtml(text, {
          sourceFilename: file.name,
          publishMethod: 'html_upload',
        });
        statusMsg = { ok: true, text: `Loaded "${file.name}". Review details and click Publish to App Store.` };
      } catch (err) {
        statusMsg = { ok: false, text: err?.message || 'Could not read HTML file.' };
      }
      render();
    };
    overlay.querySelector('#pub-html-pick')?.addEventListener('click', (e) => {
      e.stopPropagation();
      htmlIn?.click();
    });
    const htmlDrop = overlay.querySelector('#pub-html-drop');
    htmlDrop?.addEventListener('click', () => htmlIn?.click());
    htmlIn?.addEventListener('change', () => handleHtmlFile(htmlIn.files?.[0]));
    if (htmlDrop) {
      htmlDrop.addEventListener('dragover', (e) => e.preventDefault());
      htmlDrop.addEventListener('drop', (e) => {
        e.preventDefault();
        handleHtmlFile(e.dataTransfer?.files?.[0]);
      });
    }

    // Tab 2: Paste HTML
    overlay.querySelector('#pub-paste-load')?.addEventListener('click', () => {
      const code = overlay.querySelector('#pub-paste-area')?.value || '';
      if (code.trim().length < 5) {
        statusMsg = { ok: false, text: 'Please paste valid HTML markup before loading.' };
        render();
        return;
      }
      draftPkg = createPackageFromHtml(code, {
        publishMethod: 'paste_html',
        sourceFilename: 'pasted-app.html',
      });
      statusMsg = { ok: true, text: 'HTML code compiled & ready to publish globally.' };
      render();
    });

    // Tab 3: ZIP Web Bundle
    const zipIn = overlay.querySelector('#pub-zip-file');
    const handleZipFile = async (file) => {
      if (!file) return;
      try {
        const bytes = await readZipFileBytes(file);
        draftPkg = await createPackageFromZipBytes(bytes, { sourceFilename: file.name });
        statusMsg = { ok: true, text: `Unpacked "${file.name}" and inlined assets. Ready to publish!` };
      } catch (err) {
        statusMsg = { ok: false, text: err?.message || 'Could not unpack .zip archive.' };
      }
      render();
    };
    overlay.querySelector('#pub-zip-pick')?.addEventListener('click', (e) => {
      e.stopPropagation();
      zipIn?.click();
    });
    const zipDrop = overlay.querySelector('#pub-zip-drop');
    zipDrop?.addEventListener('click', () => zipIn?.click());
    zipIn?.addEventListener('change', () => handleZipFile(zipIn.files?.[0]));
    if (zipDrop) {
      zipDrop.addEventListener('dragover', (e) => e.preventDefault());
      zipDrop.addEventListener('drop', (e) => {
        e.preventDefault();
        handleZipFile(e.dataTransfer?.files?.[0]);
      });
    }

    // Tab 4: Pick from Zenith Drive (VFS)
    overlay.querySelectorAll('.pub-vfs-pick').forEach((btn) =>
      btn.addEventListener('click', async () => {
        try {
          const node = await vfs.getNode(btn.dataset.nid);
          if (!node) return;
          if (/\.zip$/i.test(node.name || '') || node.mime === 'application/zip') {
            draftPkg = await createPackageFromZipBytes(nodeToUint8(node), { sourceFilename: node.name });
            draftPkg.publishMethod = 'vfs_file';
          } else if (/\.aetherapp\.json$|\.json$/i.test(node.name || '')) {
            draftPkg = createPackageFromManifest(node.content || '');
            draftPkg.publishMethod = 'vfs_file';
          } else {
            draftPkg = createPackageFromHtml(node.content || '', {
              sourceFilename: node.name,
              publishMethod: 'vfs_file',
            });
          }
          statusMsg = { ok: true, text: `Loaded "${node.name}" from Zenith Drive.` };
        } catch (err) {
          statusMsg = { ok: false, text: err?.message || 'Failed to parse file.' };
        }
        render();
      })
    );

    // Tab 5: Web URL Wrapper
    const buildUrlPackage = () => {
      try {
        const u = overlay.querySelector('#pub-url-in')?.value || '';
        const t = overlay.querySelector('#pub-url-title')?.value || '';
        draftPkg = createPackageFromUrl(u, { name: t || undefined });
        statusMsg = { ok: true, text: `Built Web App container for ${draftPkg.sourceUrl}.` };
      } catch (err) {
        statusMsg = { ok: false, text: err?.message || 'Invalid URL.' };
      }
      render();
    };
    overlay.querySelector('#pub-url-build')?.addEventListener('click', buildUrlPackage);
    overlay.querySelector('#pub-url-in')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        buildUrlPackage();
      }
    });

    // Tab 6: .aetherapp.json Manifest
    const jsonIn = overlay.querySelector('#pub-json-file');
    overlay.querySelector('#pub-json-pick')?.addEventListener('click', () => jsonIn?.click());
    jsonIn?.addEventListener('change', async () => {
      const f = jsonIn.files?.[0];
      if (!f) return;
      try {
        draftPkg = createPackageFromManifest(await f.text());
        statusMsg = { ok: true, text: `Loaded manifest "${draftPkg.name}" (${draftPkg.id}).` };
      } catch (err) {
        statusMsg = { ok: false, text: err?.message || 'Invalid .aetherapp.json manifest.' };
      }
      render();
    });
    overlay.querySelector('#pub-json-parse')?.addEventListener('click', () => {
      try {
        const txt = overlay.querySelector('#pub-json-area')?.value || '';
        draftPkg = createPackageFromManifest(txt);
        statusMsg = { ok: true, text: `Validated manifest "${draftPkg.name}".` };
      } catch (err) {
        statusMsg = { ok: false, text: err?.message || 'Invalid JSON manifest.' };
      }
      render();
    });

    // Editable package metadata fields
    if (draftPkg) {
      overlay.querySelector('#pub-name')?.addEventListener('input', (e) => (draftPkg.name = e.target.value));
      overlay.querySelector('#pub-id')?.addEventListener('input', (e) => (draftPkg.id = e.target.value.trim()));
      overlay.querySelector('#pub-cat')?.addEventListener('change', (e) => (draftPkg.category = e.target.value));
      overlay.querySelector('#pub-ver')?.addEventListener('input', (e) => (draftPkg.version = e.target.value.trim()));
      overlay.querySelector('#pub-dev')?.addEventListener('input', (e) => (draftPkg.developer = e.target.value));
      overlay.querySelector('#pub-desc')?.addEventListener('input', (e) => (draftPkg.description = e.target.value));
      overlay.querySelectorAll('.pub-icon-btn').forEach((b) =>
        b.addEventListener('click', () => {
          draftPkg.iconKey = b.dataset.ikey;
          render();
        })
      );
    }

    overlay.querySelector('#pub-open-studio')?.addEventListener('click', () => {
      if (!draftPkg) return;
      const cloned = structuredClone(draftPkg);
      closeModal();
      onOpenInStudio?.(cloned);
    });

    overlay.querySelector('#pub-submit')?.addEventListener('click', async () => {
      if (!draftPkg || busy) return;
      const check = validateAetherPackage(draftPkg);
      if (!check.valid) {
        statusMsg = { ok: false, text: check.errors.join(' ') };
        render();
        return;
      }
      busy = true;
      statusMsg = { ok: true, text: 'Publishing to global Zenith App Store...' };
      render();
      try {
        const result = await cloudStore.publishPackage(draftPkg, { installLocally: true });
        sysState.pushNotification(
          'Zenith App Store',
          result.syncedToCloud
            ? `"${result.pkg.name}" v${result.pkg.version} is now live in everyone's App Store!`
            : `"${result.pkg.name}" v${result.pkg.version} is installed locally in your App Store.`,
          { appId: 'appstore', context: { appId: result.pkg.id } }
        );
        closeModal();
        onPublished?.(result.pkg);
        bus.emit('app:launch', { appId: 'appstore', context: { appId: result.pkg.id } });
      } catch (err) {
        busy = false;
        statusMsg = { ok: false, text: err?.message || 'Failed to publish package.' };
        render();
      }
    });
  }

  render();
  document.body.appendChild(overlay);
}
