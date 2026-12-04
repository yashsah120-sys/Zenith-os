import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { renderQrSvg } from '../core/qr.js';
import { shareEngine, formatShareStatus } from '../core/share-engine.js';

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function formatBytes(n) {
  const b = Number(n || 0);
  if (b < 1024) return `${b} B`;
  if (b < 1048576) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1048576).toFixed(2)} MB`;
}

export function mountZenithShare(container, winObj, context = {}) {
  winObj.setTitle('Beam Share — Peer-to-Peer File Transfer');

  let activeTab = context?.initialCode ? 'receive' : 'send';
  let stagedFiles = [];
  let vfsItems = [];
  let preferRelay = false;
  let receiveInput = context?.initialCode || '';
  let localBroadcastOffers = [];
  let errorBanner = '';
  let statusBanner = '';
  const localAcceptingIds = new Set();

  async function loadVfsLists() {
    const all = await vfs.listAll();
    vfsItems = all.filter((n) => n.parentId !== ROOT_IDS.TRASH && !Object.values(ROOT_IDS).includes(n.id));
    if (Array.isArray(context?.nodeIds) && context.nodeIds.length > 0 && stagedFiles.length === 0) {
      stagedFiles = await shareEngine.prepareItemsFromVfs(context.nodeIds);
      context.nodeIds = []; // consume once
    }
    render();
  }

  function folderOptionsHtml(allNodes, selectedId) {
    const folders = allNodes.filter((n) => n.type === 'folder' && n.parentId !== ROOT_IDS.TRASH && n.id !== ROOT_IDS.TRASH);
    return folders
      .map(
        (f) =>
          `<option value="${escapeHtml(f.id)}" ${f.id === selectedId ? 'selected' : ''}>${escapeHtml(f.name)}</option>`
      )
      .join('');
  }

  function renderSessionCard(s) {
    const isSender = s.direction === 'send';
    const pct = s.percent || 0;
    const speedStr = s.speedBps > 0 ? `${formatBytes(s.speedBps)}/s · ETA ${s.etaSeconds || 0}s` : '';
    const transportBadge = s.transportLabel || 'Negotiating Transport';
    const transportColor =
      s.transportMode === 'webrtc' ? '#30d158' : s.transportMode === 'relay' ? '#ff9f0a' : '#0a84ff';

    let qrHtml = '';
    if (isSender && s.pairingPayload && (s.status === 'waiting' || s.status === 'offered')) {
      try {
        qrHtml = renderQrSvg(s.pairingPayload, { sizePx: 148 });
      } catch {
        qrHtml = '';
      }
    }

    return `
      <div class="settings-group" style="margin:0; border:1px solid var(--divider);" data-testid="share_session_card">
        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <div>
            <strong>${isSender ? 'Outgoing Share' : `Incoming from ${escapeHtml(s.senderName)}`}</strong>
            <div style="font-size:11.5px; color:var(--text-secondary);">
              ${s.manifest.length} item(s) · ${formatBytes(s.totalBytes)} · Status: <strong>${escapeHtml(formatShareStatus(s.status))}</strong>
            </div>
          </div>
          <span class="badge-pill" style="color:${transportColor}; border-color:${transportColor}40;">${escapeHtml(transportBadge)}</span>
        </div>

        ${
          qrHtml
            ? `
          <div style="display:flex; gap:14px; align-items:center; flex-wrap:wrap; margin-top:10px; padding:10px; border-radius:10px; background:rgba(255,255,255,0.04);">
            <div style="background:#fff; padding:6px; border-radius:8px; line-height:0;">${qrHtml}</div>
            <div style="flex:1; min-width:190px; display:flex; flex-direction:column; gap:6px;">
              <div style="font-size:12px; font-weight:700;">Scan QR or Share Code on Receiver</div>
              <div class="mono" style="font-size:12px; padding:6px 8px; border-radius:6px; background:rgba(0,0,0,0.3); word-break:break-all; user-select:all;">${escapeHtml(s.pairingPayload)}</div>
              <div style="display:flex; gap:6px;">
                <button class="btn btn-secondary sh-copy-link" data-sid="${escapeHtml(s.sessionId)}">Copy Pairing Link</button>
              </div>
              <div style="font-size:11px; color:${s.source === 'local-only' ? '#ff9f0a' : 'var(--text-secondary)'};">
                ${
                  s.source === 'local-only'
                    ? 'Same-browser only: Sign in with Google to share this link across different devices.'
                    : 'Cloud session ready for cross-device transfer or another browser tab. Expires in 10 min.'
                }
              </div>
            </div>
          </div>
        `
            : ''
        }

        <div style="margin-top:8px; display:flex; flex-direction:column; gap:4px;">
          ${s.manifest
            .slice(0, 6)
            .map(
              (m) =>
                `<div style="display:flex; justify-content:space-between; font-size:12px;">
                  <span>${escapeHtml(m.relPath || m.name)}</span>
                  <span class="mono" style="color:var(--text-secondary);">${formatBytes(m.size)}</span>
                </div>`
            )
            .join('')}
          ${s.manifest.length > 6 ? `<div style="font-size:11px; color:var(--text-secondary);">+ ${s.manifest.length - 6} more file(s)</div>` : ''}
        </div>

        ${
          !isSender && s.status === 'offered'
            ? `
          <div style="margin-top:10px; padding:10px; border-radius:10px; background:rgba(10,132,255,0.08); border:1px solid rgba(10,132,255,0.28); display:flex; flex-direction:column; gap:8px;">
            <div style="font-size:12px; font-weight:600;">Confirm Receipt & Save Destination</div>
            <div style="font-size:11.5px; color:var(--text-secondary);">
              Untrusted transfer safety: Files will only be downloaded after you accept and are NEVER auto-executed. SHA-256 checksums are verified per chunk.
            </div>
            <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap;">
              <label style="font-size:12px;">Save to Files folder:</label>
              <select class="app-input sh-target-sel" data-sid="${escapeHtml(s.sessionId)}" style="width:auto;">
                ${folderOptionsHtml([
                  { id: ROOT_IDS.DOWNLOADS, name: 'Downloads', type: 'folder' },
                  { id: ROOT_IDS.DOCUMENTS, name: 'Documents', type: 'folder' },
                  { id: ROOT_IDS.PICTURES, name: 'Pictures', type: 'folder' },
                  { id: ROOT_IDS.DESKTOP, name: 'Desktop', type: 'folder' },
                  { id: ROOT_IDS.MUSIC, name: 'Music', type: 'folder' },
                  ...vfsItems.filter((n) => n.type === 'folder'),
                ], s.targetFolderId)}
              </select>
            </div>
            ${(() => {
              const isAccepting = Boolean(s._accepting || localAcceptingIds.has(s.sessionId));
              return `
                <div style="display:flex; gap:8px;">
                  <button class="btn btn-primary sh-accept-btn" data-sid="${escapeHtml(s.sessionId)}" data-testid="share_accept_btn" ${isAccepting ? 'disabled' : ''}>${isAccepting ? 'Accepting…' : 'Accept & Save'}</button>
                  <button class="btn btn-danger sh-decline-btn" data-sid="${escapeHtml(s.sessionId)}" ${isAccepting ? 'disabled' : ''}>Decline</button>
                </div>
              `;
            })()}
          </div>
        `
            : ''
        }

        <div style="margin-top:10px;">
          <div style="display:flex; justify-content:space-between; font-size:11.5px; margin-bottom:4px;">
            <span>${pct}% (${formatBytes(s.bytesTransferred || 0)} / ${formatBytes(s.totalBytes)})</span>
            <span>${escapeHtml(speedStr)}</span>
          </div>
          <div style="height:8px; border-radius:99px; background:rgba(255,255,255,0.1); overflow:hidden;">
            <div style="height:100%; width:${pct}%; background:${s.status === 'completed' ? '#30d158' : transportColor}; transition:width 0.15s ease;"></div>
          </div>
        </div>

        ${s.error ? `<div style="margin-top:6px; font-size:12px; color:#ff453a;">${escapeHtml(s.error)}</div>` : ''}

        <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
          ${
            s.status === 'transferring' || s.status === 'paused'
              ? `<button class="btn btn-secondary sh-pause-btn" data-sid="${escapeHtml(s.sessionId)}">${s.paused ? 'Resume' : 'Pause'}</button>`
              : ''
          }
          ${
            isSender && ['failed', 'expired', 'cancelled'].includes(s.status)
              ? `<button class="btn btn-primary sh-retry-btn" data-sid="${escapeHtml(s.sessionId)}" data-testid="share_retry_btn">Retry Transfer</button>`
              : ''
          }
          ${
            !['completed', 'cancelled', 'declined', 'failed', 'expired', 'sent_to_share_target'].includes(s.status)
              ? `<button class="btn btn-danger sh-cancel-btn" data-sid="${escapeHtml(s.sessionId)}">Cancel</button>`
              : ''
          }
          ${
            s.status === 'completed' && !isSender
              ? `<button class="btn btn-primary sh-open-finder" data-folder="${escapeHtml(s.targetFolderId)}">Open in Files</button>
                 <button class="btn btn-secondary sh-save-device" data-sid="${escapeHtml(s.sessionId)}">Save to Device</button>`
              : ''
          }
        </div>
      </div>
    `;
  }

  function render() {
    const sessions = shareEngine.getSessionsList();
    const history = shareEngine.getHistory();
    const canWebShare = typeof navigator?.share === 'function';

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <strong style="font-size:14px;">Beam Share</strong>
            <span class="badge-pill" style="font-size:10.5px;">WebRTC P2P + Encrypted Relay</span>
          </div>
          <div style="display:flex; gap:4px;">
            ${[
              ['send', 'Send Files'],
              ['receive', 'Receive'],
              ['history', `History (${history.length})`],
            ]
              .map(
                ([id, label]) =>
                  `<button class="btn ${activeTab === id ? 'btn-primary' : 'btn-secondary'} sh-tab-btn" data-tab="${id}">${escapeHtml(label)}</button>`
              )
              .join('')}
          </div>
        </div>

        <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px;">
          ${errorBanner ? `<div style="padding:8px 10px; border-radius:8px; background:rgba(255,69,58,0.16); color:#ff6961; font-size:12px;">${escapeHtml(errorBanner)}</div>` : ''}
          ${statusBanner ? `<div style="padding:8px 10px; border-radius:8px; background:rgba(48,209,88,0.14); color:#30d158; font-size:12px;">${escapeHtml(statusBanner)}</div>` : ''}

          ${
            activeTab === 'send'
              ? `
            <div class="settings-group" style="margin:0;">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <div>
                  <div style="font-weight:700; font-size:13.5px;">1. Select Files or Folders to Share</div>
                  <div style="font-size:12px; color:var(--text-secondary);">Chunked 32KB transfers with per-chunk SHA-256 verification.</div>
                </div>
                <div style="display:flex; gap:6px; flex-wrap:wrap;">
                  <button class="btn btn-secondary" id="sh-pick-os" data-testid="share_pick_os_btn">Pick Device Files</button>
                  <input type="file" id="sh-os-input" multiple hidden />
                </div>
              </div>

              <div style="display:flex; gap:8px; margin-top:8px; flex-wrap:wrap; align-items:center;">
                <select class="app-input" id="sh-vfs-picker" style="flex:1; min-width:200px;">
                  <option value="">+ Add file or folder from Files…</option>
                  ${vfsItems
                    .map(
                      (n) =>
                        `<option value="${escapeHtml(n.id)}">${n.type === 'folder' ? '📁 ' : '📄 '}${escapeHtml(n.name)}</option>`
                    )
                    .join('')}
                </select>
                <button class="btn btn-secondary" id="sh-add-vfs">Add to Bundle</button>
              </div>

              <label style="display:flex; align-items:center; gap:8px; font-size:12px; margin-top:8px;">
                <input type="checkbox" id="sh-prefer-relay" ${preferRelay ? 'checked' : ''} />
                Use Encrypted Relay Fallback directly (skip WebRTC ICE negotiation)
              </label>

              ${
                stagedFiles.length
                  ? `
                <div style="margin-top:10px; border:1px solid var(--divider); border-radius:10px; padding:8px 10px;">
                  <div style="display:flex; justify-content:space-between; font-size:12px; font-weight:700; margin-bottom:6px;">
                    <span>Staged (${stagedFiles.length} item(s), ${formatBytes(stagedFiles.reduce((a, b) => a + b.size, 0))})</span>
                    <button class="btn btn-secondary" id="sh-clear-staged" style="padding:2px 8px; font-size:11px;">Clear</button>
                  </div>
                  ${stagedFiles
                    .map(
                      (f, idx) => `
                    <div style="display:flex; justify-content:space-between; font-size:12px; padding:3px 0;">
                      <span>${escapeHtml(f.relPath || f.name)}</span>
                      <span>
                        <span class="mono" style="color:var(--text-secondary); margin-right:8px;">${formatBytes(f.size)}</span>
                        <button class="btn btn-danger sh-rm-staged" data-idx="${idx}" style="padding:1px 6px; font-size:11px;">×</button>
                      </span>
                    </div>
                  `
                    )
                    .join('')}
                </div>
                <div style="margin-top:10px; display:flex; gap:8px; flex-wrap:wrap;">
                  <button class="btn btn-primary" id="sh-start-send" data-testid="share_create_btn">Generate Pairing Code & QR</button>
                  <button class="btn btn-secondary" id="sh-web-share" ${canWebShare ? '' : 'disabled title="Web Share API is unavailable in this browser"'}>${canWebShare ? 'Share via Device Sheet' : 'Device Sheet (Unavailable in browser)'}</button>
                </div>
              `
                  : `<div style="font-size:12px; color:var(--text-secondary); margin-top:8px;">No files staged yet. Pick from your device or Files above.</div>`
              }
            </div>
          `
              : ''
          }

          ${
            activeTab === 'receive'
              ? `
            <div class="settings-group" style="margin:0;">
              <div style="font-weight:700; font-size:13.5px;">Receive Files with Pairing Link or QR Payload</div>
              <div style="font-size:12px; color:var(--text-secondary);">Paste the sender's <span class="mono">zenith-share://...</span> link or session code.</div>
              <form id="sh-join-form" style="display:flex; gap:8px; margin-top:8px; flex-wrap:wrap;">
                <input class="app-input mono" id="sh-join-input" placeholder="zenith-share://v1?s=shr_...&k=..." value="${escapeHtml(receiveInput)}" style="flex:1; min-width:220px;" required data-testid="share_join_input" />
                <button class="btn btn-primary" type="submit" data-testid="share_join_btn">Inspect Offer</button>
              </form>
              ${
                localBroadcastOffers.length
                  ? `
                <div style="margin-top:10px;">
                  <div style="font-size:12px; font-weight:700; margin-bottom:4px;">Nearby Same-Browser Offers</div>
                  ${localBroadcastOffers
                    .map(
                      (o) => `
                    <div style="display:flex; justify-content:space-between; align-items:center; padding:6px 8px; border:1px solid var(--divider); border-radius:8px; font-size:12px;">
                      <span>From <strong>${escapeHtml(o.senderName)}</strong> (${o.manifest?.length || 0} file(s))</span>
                      <button class="btn btn-secondary sh-quick-join" data-sid="${escapeHtml(o.sessionId)}">Inspect</button>
                    </div>
                  `
                    )
                    .join('')}
                </div>
              `
                  : ''
              }
            </div>
          `
              : ''
          }

          ${
            activeTab === 'history'
              ? `
            <div class="settings-group" style="margin:0;">
              <div style="font-weight:700; font-size:13.5px;">Transfer History</div>
              ${
                history.length === 0
                  ? `<div style="font-size:12px; color:var(--text-secondary); padding:10px 0;">No completed transfers recorded yet.</div>`
                  : history
                      .map(
                        (h) => `
                  <div style="padding:8px 0; border-bottom:1px solid var(--divider); font-size:12px;">
                    <div style="display:flex; justify-content:space-between; gap:8px;">
                      <strong>${h.direction === 'sent' ? '↑ Sent' : '↓ Received'} · ${escapeHtml(h.peerName)}</strong>
                      <span class="badge-pill" style="font-size:10px;">${escapeHtml(h.transportLabel)}</span>
                    </div>
                    <div style="color:var(--text-secondary); font-size:11.5px; margin-top:2px;">
                      ${h.fileCount} file(s) (${formatBytes(h.totalBytes)}): ${escapeHtml((h.fileNames || []).join(', '))}
                      ${h.verified ? ' · SHA-256 Verified' : ''}
                    </div>
                    <div style="font-size:11px; color:var(--text-secondary);">${new Date(h.createdAt).toLocaleString()}</div>
                  </div>
                `
                      )
                      .join('')
              }
            </div>
          `
              : ''
          }

          ${sessions.length ? `<div style="font-weight:700; font-size:13px; margin-top:4px;">Active Transfers</div>${sessions.map(renderSessionCard).join('')}` : ''}
        </div>
      </div>
    `;

    container.querySelectorAll('.sh-tab-btn').forEach((b) =>
      b.addEventListener('click', () => {
        activeTab = b.dataset.tab;
        errorBanner = '';
        render();
      })
    );
    container.querySelector('#sh-pick-os')?.addEventListener('click', () => container.querySelector('#sh-os-input')?.click());
    container.querySelector('#sh-os-input')?.addEventListener('change', async (e) => {
      errorBanner = '';
      try {
        const files = await shareEngine.prepareItemsFromBrowserFiles(e.target.files);
        stagedFiles = [...stagedFiles, ...files];
      } catch (err) {
        errorBanner = err?.message || 'Could not read selected file(s).';
      } finally {
        if (e.target) e.target.value = '';
        render();
      }
    });
    container.querySelector('#sh-add-vfs')?.addEventListener('click', async () => {
      const selId = container.querySelector('#sh-vfs-picker')?.value;
      if (!selId) return;
      errorBanner = '';
      try {
        const items = await shareEngine.prepareItemsFromVfs([selId]);
        stagedFiles = [...stagedFiles, ...items];
      } catch (err) {
        errorBanner = err?.message || 'Could not add file from Zenith Drive.';
      }
      render();
    });
    container.querySelector('#sh-prefer-relay')?.addEventListener('change', (e) => {
      preferRelay = Boolean(e.target.checked);
    });
    container.querySelector('#sh-clear-staged')?.addEventListener('click', () => {
      stagedFiles = [];
      render();
    });
    container.querySelectorAll('.sh-rm-staged').forEach((b) =>
      b.addEventListener('click', () => {
        stagedFiles.splice(Number(b.dataset.idx), 1);
        render();
      })
    );
    container.querySelector('#sh-start-send')?.addEventListener('click', async () => {
      errorBanner = '';
      try {
        await shareEngine.createSendSession(stagedFiles, { preferRelay });
        stagedFiles = [];
        statusBanner = 'Share session created! Share the QR code or pairing link with your recipient.';
        render();
      } catch (err) {
        errorBanner = err?.message || 'Failed to create share session.';
        render();
      }
    });
    container.querySelector('#sh-web-share')?.addEventListener('click', async () => {
      errorBanner = '';
      try {
        await shareEngine.shareWithBrowserTarget(stagedFiles);
        stagedFiles = [];
        statusBanner = 'Handed staged files to the device share sheet.';
        render();
      } catch (err) {
        errorBanner = err?.message || 'Could not open device share sheet.';
        render();
      }
    });

    container.querySelector('#sh-join-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      errorBanner = '';
      receiveInput = container.querySelector('#sh-join-input').value;
      try {
        await shareEngine.lookupIncomingSession(receiveInput);
        render();
      } catch (err) {
        errorBanner = err?.message || 'Could not inspect share offer.';
        render();
      }
    });
    container.querySelectorAll('.sh-quick-join').forEach((b) =>
      b.addEventListener('click', async () => {
        errorBanner = '';
        try {
          await shareEngine.lookupIncomingSession(b.dataset.sid);
          render();
        } catch (err) {
          errorBanner = err?.message || 'Could not open local offer.';
          render();
        }
      })
    );
    container.querySelectorAll('.sh-target-sel').forEach((sel) =>
      sel.addEventListener('change', (e) => {
        const s = shareEngine._findReceiveSession(sel.dataset.sid);
        if (s) s.targetFolderId = e.target.value || ROOT_IDS.DOWNLOADS;
      })
    );
    container.querySelectorAll('.sh-copy-link').forEach((b) =>
      b.addEventListener('click', async () => {
        const s = shareEngine.activeSessions.get(b.dataset.sid);
        if (s?.pairingPayload) {
          let copied = false;
          try {
            if (navigator.clipboard?.writeText) {
              await navigator.clipboard.writeText(s.pairingPayload);
              copied = true;
            }
          } catch {}
          if (!copied) {
            try {
              const ta = document.createElement('textarea');
              ta.value = s.pairingPayload;
              ta.style.cssText = 'position:fixed;opacity:0;';
              document.body.appendChild(ta);
              ta.select();
              copied = document.execCommand('copy');
              ta.remove();
            } catch {}
          }
          sysState.showToast('Pairing Link Copied', 'Send this link/code to the receiving Zenith OS device.');
        }
      })
    );
    container.querySelectorAll('.sh-accept-btn').forEach((b) =>
      b.addEventListener('click', async () => {
        const sid = b.dataset.sid;
        if (localAcceptingIds.has(sid)) return;
        const folderId = container.querySelector(`.sh-target-sel[data-sid="${sid}"]`)?.value || ROOT_IDS.DOWNLOADS;
        localAcceptingIds.add(sid);
        render();
        try {
          await shareEngine.acceptIncomingSession(sid, folderId);
        } catch (err) {
          errorBanner = err?.message || 'Transfer accept failed.';
        } finally {
          localAcceptingIds.delete(sid);
          render();
        }
      })
    );
    container.querySelectorAll('.sh-decline-btn').forEach((b) =>
      b.addEventListener('click', () => shareEngine.cancelSession(b.dataset.sid, true))
    );
    container.querySelectorAll('.sh-pause-btn').forEach((b) =>
      b.addEventListener('click', () => shareEngine.togglePause(b.dataset.sid))
    );
    container.querySelectorAll('.sh-retry-btn').forEach((b) =>
      b.addEventListener('click', async () => {
        errorBanner = '';
        try {
          await shareEngine.retrySession(b.dataset.sid);
          statusBanner = 'Created a new share offer with the same staged files.';
          render();
        } catch (err) {
          errorBanner = err?.message || 'Could not retry share session.';
          render();
        }
      })
    );
    container.querySelectorAll('.sh-cancel-btn').forEach((b) =>
      b.addEventListener('click', () => shareEngine.cancelSession(b.dataset.sid, false))
    );
    container.querySelectorAll('.sh-open-finder').forEach((b) =>
      b.addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'finder', context: { folderId: b.dataset.folder || ROOT_IDS.DOWNLOADS } });
      })
    );
    container.querySelectorAll('.sh-save-device').forEach((b) =>
      b.addEventListener('click', async () => {
        const s = shareEngine._findReceiveSession(b.dataset.sid) || shareEngine.activeSessions.get(b.dataset.sid);
        const nodes = s?.savedNodes || [];
        for (const node of nodes) {
          const fresh = (await vfs.getNode(node.id)) || node;
          const content = fresh.content;
          if (typeof window !== 'undefined' && typeof window.AetherNative?.saveFile === 'function') {
            let b64 = '';
            if (typeof content === 'string' && content.startsWith('data:') && content.includes(';base64,')) {
              b64 = content.split(';base64,')[1];
            } else {
              const bytes = content instanceof Uint8Array ? content : new TextEncoder().encode(String(content ?? ''));
              let bin = '';
              for (let i = 0; i < bytes.length; i += 0x8000) {
                bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
              }
              b64 = btoa(bin);
            }
            window.AetherNative.saveFile(fresh.name || 'shared-file', b64);
          } else {
            const href = typeof content === 'string' && content.startsWith('data:')
              ? content
              : URL.createObjectURL(new Blob([content ?? ''], { type: fresh.mime || 'application/octet-stream' }));
            const a = document.createElement('a');
            a.href = href;
            a.download = fresh.name || 'shared-file';
            document.body.appendChild(a);
            a.click();
            a.remove();
            if (!String(href).startsWith('data:')) setTimeout(() => URL.revokeObjectURL(href), 2000);
          }
        }
      })
    );
  }

  const offChange = bus.on('share:changed', render);
  const offLocal = bus.on('share:local-announce', (msg) => {
    if (!localBroadcastOffers.some((o) => o.sessionId === msg.sessionId)) {
      localBroadcastOffers.unshift(msg);
      render();
    }
  });
  const origClose = winObj.onClose;
  winObj.onClose = () => {
    offChange();
    offLocal();
    if (typeof origClose === 'function') origClose();
  };

  loadVfsLists();
}
