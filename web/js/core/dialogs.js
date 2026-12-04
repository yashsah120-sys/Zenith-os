/**
 * AetherOS 27 Unified System Dialog API
 * Single source of truth for confirmations, errors, warnings, prompts,
 * unsaved-changes guards, permission requests, Open File, and Save As dialogs.
 */

import { vfs, ROOT_IDS } from './fs.js';

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

let activeModalResolve = null;

function closeActiveDialog(result = null) {
  const existing = document.getElementById('aether-system-dialog-overlay');
  if (existing) existing.remove();
  if (activeModalResolve) {
    const res = activeModalResolve;
    activeModalResolve = null;
    res(result);
  }
}

export function hasOpenSystemDialog() {
  return Boolean(document.getElementById('aether-system-dialog-overlay'));
}

function presentModal({ title, message = '', badge = '', tone = 'default', bodyHtml = '', buttons = [], onMount = null, dismissValue = null }) {
  closeActiveDialog(null);

  return new Promise((resolve) => {
    activeModalResolve = resolve;
    const overlay = document.createElement('div');
    overlay.id = 'aether-system-dialog-overlay';
    overlay.className = 'overlay-backdrop';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.style.zIndex = '99995';

    const accentBorder =
      tone === 'error'
        ? 'border:1px solid rgba(255,69,58,0.5);'
        : tone === 'warn'
        ? 'border:1px solid rgba(255,214,10,0.45);'
        : tone === 'permission'
        ? 'border:1px solid var(--accent);'
        : '';

    overlay.innerHTML = `
      <div class="glass-panel confirm-modal" style="width:min(460px, 94vw); ${accentBorder}">
        ${badge ? `<div style="font-size:10.5px; font-weight:700; text-transform:uppercase; letter-spacing:.5px; color:${tone === 'error' ? '#ff453a' : tone === 'warn' ? '#ffd60a' : 'var(--accent)'}; margin-bottom:4px;">${esc(badge)}</div>` : ''}
        <h3 class="confirm-title" style="margin:0 0 6px;">${esc(title)}</h3>
        ${message ? `<p class="confirm-message" style="margin:0 0 10px; white-space:pre-line;">${esc(message)}</p>` : ''}
        ${bodyHtml ? `<div id="sdlg-body" style="margin:6px 0 12px;">${bodyHtml}</div>` : ''}
        <div class="confirm-actions" style="flex-wrap:wrap;">
          ${buttons
            .map(
              (b, idx) =>
                `<button class="btn ${b.variant || 'btn-secondary'}" data-dlg-idx="${idx}">${esc(b.label)}</button>`
            )
            .join('')}
        </div>
      </div>
    `;

    const finish = (val) => {
      document.removeEventListener('keydown', onKey);
      if (activeModalResolve === resolve) activeModalResolve = null;
      overlay.remove();
      resolve(val);
    };

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(dismissValue);
      }
    };
    document.addEventListener('keydown', onKey);

    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(dismissValue);
    });

    const ctx = {
      overlay,
      bodyEl: overlay.querySelector('#sdlg-body'),
      finish,
    };

    overlay.querySelectorAll('[data-dlg-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const b = buttons[Number(btn.dataset.dlgIdx)];
        if (!b) return;
        const val = typeof b.getValue === 'function' ? b.getValue(ctx) : b.value;
        if (val === '__KEEP_OPEN__') return;
        finish(val);
      });
    });

    document.body.appendChild(overlay);
    if (typeof onMount === 'function') {
      onMount(ctx);
    }
  });
}

export const dialogService = {
  confirm({ title = 'Confirm Action', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = false } = {}) {
    return presentModal({
      title,
      message,
      badge: 'Confirmation',
      tone: danger ? 'warn' : 'default',
      dismissValue: false,
      buttons: [
        { label: cancelLabel, value: false, variant: 'btn-secondary' },
        { label: confirmLabel, value: true, variant: danger ? 'btn-danger' : 'btn-primary' },
      ],
    });
  },

  alert({ title = 'Notice', message = '', okLabel = 'OK', badge = 'System Notice' } = {}) {
    return presentModal({
      title,
      message,
      badge,
      dismissValue: true,
      buttons: [{ label: okLabel, value: true, variant: 'btn-primary' }],
    });
  },

  warn({ title = 'Warning', message = '', okLabel = 'Acknowledge' } = {}) {
    return presentModal({
      title,
      message,
      badge: 'System Warning',
      tone: 'warn',
      dismissValue: true,
      buttons: [{ label: okLabel, value: true, variant: 'btn-primary' }],
    });
  },

  error({ title = 'Application Error', message = '', detail = '', okLabel = 'Close' } = {}) {
    return presentModal({
      title,
      message,
      badge: 'Error',
      tone: 'error',
      bodyHtml: detail
        ? `<pre style="margin:0;padding:8px;border-radius:8px;background:var(--surface-input);font-size:11px;font-family:var(--font-mono);max-height:140px;overflow:auto;white-space:pre-wrap;">${esc(detail)}</pre>`
        : '',
      dismissValue: true,
      buttons: [{ label: okLabel, value: true, variant: 'btn-primary' }],
    });
  },

  prompt({ title = 'Input Required', message = '', defaultValue = '', placeholder = '', confirmLabel = 'OK', cancelLabel = 'Cancel' } = {}) {
    return presentModal({
      title,
      message,
      badge: 'Prompt',
      dismissValue: null,
      bodyHtml: `<input id="sdlg-prompt-input" class="app-input" style="width:100%;" value="${esc(defaultValue)}" placeholder="${esc(placeholder)}" />`,
      onMount: ({ overlay, finish }) => {
        const input = overlay.querySelector('#sdlg-prompt-input');
        setTimeout(() => {
          input?.focus();
          input?.select();
        }, 20);
        input?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            finish(input.value);
          }
        });
      },
      buttons: [
        { label: cancelLabel, value: null, variant: 'btn-secondary' },
        {
          label: confirmLabel,
          variant: 'btn-primary',
          getValue: ({ overlay }) => overlay.querySelector('#sdlg-prompt-input')?.value ?? '',
        },
      ],
    });
  },

  form({ title = 'Enter Details', message = '', badge = 'Input', fields = [], confirmLabel = 'Save', cancelLabel = 'Cancel' } = {}) {
    return presentModal({
      title,
      message,
      badge,
      dismissValue: null,
      bodyHtml: `<div style="display:flex;flex-direction:column;gap:8px;">
        ${fields
          .map((f, idx) => {
            const id = `sdlg-f-${idx}`;
            if (f.type === 'select') {
              return `<div>
                <label for="${id}" style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:3px;">${esc(f.label || f.name)}</label>
                <select id="${id}" data-fname="${esc(f.name)}" class="app-input" style="width:100%;">
                  ${(f.options || [])
                    .map((opt) => {
                      const val = typeof opt === 'string' ? opt : opt.value;
                      const lbl = typeof opt === 'string' ? opt : opt.label;
                      return `<option value="${esc(val)}" ${String(f.value ?? '') === String(val) ? 'selected' : ''}>${esc(lbl)}</option>`;
                    })
                    .join('')}
                </select>
              </div>`;
            }
            if (f.type === 'checkbox') {
              return `<label style="display:flex;align-items:center;gap:8px;font-size:12px;cursor:pointer;">
                <input id="${id}" data-fname="${esc(f.name)}" type="checkbox" ${f.value ? 'checked' : ''} />
                <span>${esc(f.label || f.name)}</span>
              </label>`;
            }
            return `<div>
              <label for="${id}" style="display:block;font-size:11px;color:var(--text-secondary);margin-bottom:3px;">${esc(f.label || f.name)}</label>
              <input id="${id}" data-fname="${esc(f.name)}" type="${esc(f.type || 'text')}" class="app-input" style="width:100%;" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}" />
            </div>`;
          })
          .join('')}
      </div>`,
      onMount: ({ overlay, finish }) => {
        const readValues = () => {
          const out = {};
          overlay.querySelectorAll('[data-fname]').forEach((el) => {
            out[el.dataset.fname] = el.type === 'checkbox' ? el.checked : el.value;
          });
          return out;
        };
        const first = overlay.querySelector('#sdlg-f-0');
        setTimeout(() => {
          first?.focus();
          if (first && typeof first.select === 'function') first.select();
        }, 20);
        overlay.querySelectorAll('input').forEach((inp) => {
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              finish(readValues());
            }
          });
        });
      },
      buttons: [
        { label: cancelLabel, value: null, variant: 'btn-secondary' },
        {
          label: confirmLabel,
          variant: 'btn-primary',
          getValue: ({ overlay }) => {
            const out = {};
            overlay.querySelectorAll('[data-fname]').forEach((el) => {
              out[el.dataset.fname] = el.type === 'checkbox' ? el.checked : el.value;
            });
            return out;
          },
        },
      ],
    });
  },

  unsavedChanges({ title = 'Unsaved Changes', itemName = 'Document', reason = '' } = {}) {
    return presentModal({
      title,
      message: reason || `"${itemName}" has unsaved changes that will be lost if you close without saving.`,
      badge: 'Unsaved Work',
      tone: 'warn',
      dismissValue: 'cancel',
      buttons: [
        { label: 'Cancel', value: 'cancel', variant: 'btn-secondary' },
        { label: 'Discard Changes', value: 'discard', variant: 'btn-danger' },
      ],
    });
  },

  permissionRequest({ appName = 'Application', permissionLabel = '', permissionId = '', reason = '', trustTier = 'builtin' } = {}) {
    return presentModal({
      title: `${appName} requests "${permissionLabel || permissionId}"`,
      message: reason || `This app is requesting access to "${permissionId}". You can review or revoke this anytime in System Settings → Privacy & Permissions.`,
      badge: `Permission Request · Trust Tier: ${trustTier}`,
      tone: 'permission',
      dismissValue: false,
      bodyHtml: `<div style="font-size:11.5px;color:var(--text-secondary);padding:8px 10px;border-radius:8px;background:var(--surface-input);">
        Note: Zenith OS permissions enforce API access within the browser desktop runtime (browser-level sandboxing, not native kernel isolation).
      </div>`,
      buttons: [
        { label: 'Deny', value: false, variant: 'btn-secondary' },
        { label: 'Allow Permission', value: true, variant: 'btn-primary' },
      ],
    });
  },

  async selectFile({ title = 'Open File from Zenith Drive', folderId = null, extensions = [] } = {}) {
    const all = await vfs.listAll();
    const extSet = new Set(extensions.map((e) => e.toLowerCase().replace(/^\./, '')));
    const folders = all.filter((n) => n.type === 'folder' && n.id !== ROOT_IDS.TRASH);
    const folderMap = new Map(folders.map((f) => [f.id, f]));
    let selectedFolder = folderId || 'ALL';
    let selectedNodeId = null;
    let search = '';

    return presentModal({
      title,
      badge: 'System File Picker',
      dismissValue: null,
      bodyHtml: `<div id="sdlg-fs-host"></div>`,
      onMount: ({ bodyEl, finish }) => {
        function renderList() {
          const files = all.filter((n) => {
            if (n.type !== 'file' || n.parentId === ROOT_IDS.TRASH) return false;
            if (selectedFolder !== 'ALL' && n.parentId !== selectedFolder) return false;
            if (extSet.size > 0) {
              const ext = (n.name.split('.').pop() || '').toLowerCase();
              if (!extSet.has(ext)) return false;
            }
            if (search && !n.name.toLowerCase().includes(search.toLowerCase())) return false;
            return true;
          });
          bodyEl.innerHTML = `
            <div style="display:flex;gap:6px;margin-bottom:8px;">
              <select id="sdlg-fs-dir" class="app-input" style="max-width:145px;">
                <option value="ALL" ${selectedFolder === 'ALL' ? 'selected' : ''}>All Folders</option>
                ${folders.map((f) => `<option value="${esc(f.id)}" ${selectedFolder === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}
              </select>
              <input id="sdlg-fs-q" class="app-input" placeholder="Search files..." value="${esc(search)}" style="flex:1;" />
            </div>
            <div style="max-height:220px;overflow:auto;border:1px solid var(--divider);border-radius:10px;padding:4px;display:flex;flex-direction:column;gap:4px;">
              ${
                files.length === 0
                  ? '<div style="padding:18px;text-align:center;color:var(--text-secondary);font-size:12px;">No matching files found.</div>'
                  : files
                      .map((f) => {
                        const parentName = folderMap.get(f.parentId)?.name || 'Drive';
                        const active = selectedNodeId === f.id;
                        return `<button class="btn ${active ? 'btn-primary' : 'btn-secondary'} sdlg-file-row" data-nid="${esc(f.id)}" style="justify-content:space-between;text-align:left;">
                          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(f.name)}</span>
                          <span style="font-size:10.5px;opacity:.75;">${esc(parentName)}</span>
                        </button>`;
                      })
                      .join('')
              }
            </div>
          `;
          bodyEl.querySelector('#sdlg-fs-dir').addEventListener('change', (e) => {
            selectedFolder = e.target.value;
            renderList();
          });
          const qIn = bodyEl.querySelector('#sdlg-fs-q');
          qIn.addEventListener('input', (e) => {
            search = e.target.value;
            renderList();
            bodyEl.querySelector('#sdlg-fs-q')?.focus();
          });
          bodyEl.querySelectorAll('.sdlg-file-row').forEach((btn) => {
            btn.addEventListener('click', () => {
              selectedNodeId = btn.dataset.nid;
              renderList();
            });
            btn.addEventListener('dblclick', () => {
              const found = all.find((x) => x.id === btn.dataset.nid) || null;
              finish(found);
            });
          });
        }
        renderList();
      },
      buttons: [
        { label: 'Cancel', value: null, variant: 'btn-secondary' },
        {
          label: 'Open Selected',
          variant: 'btn-primary',
          getValue: () => all.find((x) => x.id === selectedNodeId) || null,
        },
      ],
    });
  },

  async saveAs({ title = 'Save As', defaultName = 'untitled.txt', defaultFolderId = ROOT_IDS.DOCUMENTS } = {}) {
    const all = await vfs.listAll();
    const folders = all.filter((n) => n.type === 'folder' && n.id !== ROOT_IDS.TRASH && n.id !== ROOT_IDS.ROOT);
    return presentModal({
      title,
      badge: 'Save As — Zenith Drive',
      dismissValue: null,
      bodyHtml: `
        <div style="display:flex;flex-direction:column;gap:8px;">
          <div>
            <label style="font-size:11px;color:var(--text-secondary);">File Name</label>
            <input id="sdlg-save-name" class="app-input" style="width:100%;" value="${esc(defaultName)}" />
          </div>
          <div>
            <label style="font-size:11px;color:var(--text-secondary);">Destination Folder</label>
            <select id="sdlg-save-dir" class="app-input" style="width:100%;">
              ${folders.map((f) => `<option value="${esc(f.id)}" ${f.id === defaultFolderId ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}
            </select>
          </div>
        </div>
      `,
      onMount: ({ overlay, finish }) => {
        const nameIn = overlay.querySelector('#sdlg-save-name');
        setTimeout(() => {
          nameIn?.focus();
          nameIn?.select();
        }, 20);
        nameIn?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const n = nameIn.value.trim();
            const f = overlay.querySelector('#sdlg-save-dir')?.value || ROOT_IDS.DOCUMENTS;
            if (n) finish({ name: n, parentId: f });
          }
        });
      },
      buttons: [
        { label: 'Cancel', value: null, variant: 'btn-secondary' },
        {
          label: 'Save',
          variant: 'btn-primary',
          getValue: ({ overlay }) => {
            const name = overlay.querySelector('#sdlg-save-name')?.value?.trim();
            const parentId = overlay.querySelector('#sdlg-save-dir')?.value || ROOT_IDS.DOCUMENTS;
            return name ? { name, parentId } : null;
          },
        },
      ],
    });
  },
};
