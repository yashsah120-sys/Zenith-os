import { STORES, dbGetAll, dbPut, dbDelete } from '../core/storage.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { vfs } from '../core/fs.js';
import { dialogService } from '../core/dialogs.js';
import { copyTextEverywhere } from '../core/clipboard.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';
import { cloudTransport, formatZenithAddress, normalizeZenithHandle, WHATSAPP_WIRE_SUBJECT } from '../core/cloud-transport.js';

const SEED_MAIL = [
  {
    id: 'mail_1',
    folder: 'inbox',
    from: 'Zenith OS Team <welcome@zenithos.local>',
    to: 'user@zenithos',
    subject: 'Welcome to Zenith OS Mail',
    body: 'Hello!\n\nZenith Mail now supports real user-to-user messaging across Zenith OS! Sign in with your Google ID to automatically claim your unique Zenith User ID (username@zenithos) — or customize your handle anytime — and exchange mail with anyone else using Zenith OS.\n\nLocal drafts and offline folders are preserved in IndexedDB.',
    starred: true,
    read: false,
    createdAt: Date.now() - 3600000 * 3,
  },
  {
    id: 'mail_2',
    folder: 'inbox',
    from: 'Creator Hub <studio@zenithos.local>',
    to: 'user@zenithos',
    subject: 'Build & Share .aetherapp.json Packages',
    body: 'Hi Creator,\n\nYou can design custom HTML/JS apps in Creator Hub, test them in a sandboxed preview, export .aetherapp.json packages, and install them inside Zenith App Store.',
    starred: false,
    read: true,
    createdAt: Date.now() - 3600000 * 18,
  },
  {
    id: 'mail_3',
    folder: 'drafts',
    from: 'Zenith User <user@zenithos>',
    to: 'team@zenithos',
    subject: 'Weekend Sprint Notes',
    body: 'Drafting project milestones:\n- Review Files HTML workspace\n- Organize Photos albums\n- Automate morning routine in Automations',
    starred: false,
    read: true,
    createdAt: Date.now() - 3600000 * 24,
  },
];

export async function ensureSeededMail() {
  const existing = await dbGetAll(STORES.MAIL);
  if (existing.length > 0) return;
  for (const m of SEED_MAIL) await dbPut(STORES.MAIL, m);
}

export function mapCloudRecordToLocal(raw, kind) {
  if (raw?.subject === WHATSAPP_WIRE_SUBJECT) return null;
  const msgId = String(raw?.messageId || raw?.id || '').trim();
  if (!msgId) return null;
  const senderAddr = formatZenithAddress(raw.senderZenithId) || 'unknown@zenithos';
  const rcptAddr = formatZenithAddress(raw.recipientZenithId) || 'unknown@zenithos';
  const senderLabel = raw.senderName ? `${raw.senderName} <${senderAddr}>` : senderAddr;
  const rcptLabel = raw.recipientName ? `${raw.recipientName} <${rcptAddr}>` : rcptAddr;
  const validFolders = kind === 'inbox' ? new Set(['inbox', 'trash']) : new Set(['sent', 'trash']);
  const folder = validFolders.has(raw.folder) ? raw.folder : kind;
  return {
    id: kind === 'inbox' ? `cloud_in_${msgId}` : `cloud_sent_${msgId}`,
    cloudId: msgId,
    cloudType: kind,
    ownerUid: kind === 'inbox' ? raw.recipientUid || '' : raw.senderUid || '',
    folder,
    from: senderLabel,
    fromZenithId: senderAddr,
    to: rcptLabel,
    toZenithId: rcptAddr,
    subject: raw.subject || '(No Subject)',
    body: raw.body || '',
    attachmentName: raw.attachmentName || '',
    attachmentJson: raw.attachmentJson || '',
    starred: Boolean(raw.starred),
    read: kind === 'sent' ? true : Boolean(raw.read),
    createdAt: Number(raw.createdAt || raw.updatedAt || Date.now()),
  };
}

export function mountMail(container, winObj, launchContext) {
  let activeFolder = 'inbox'; // unified | inbox | starred | sent | drafts | trash
  let selectedId = null;
  let searchQuery = '';
  let composing = null; // null | { id?, to, subject, body, replyToId? }
  let messages = [];
  let unsubInbox = null;
  let syncingCloud = false;
  let sendingNow = false;
  let syncErrorMsg = '';
  const notifiedCloudIds = new Set();
  let initialInboxSnapshotSeen = false;

  container.innerHTML = `
    <div class="app-shell responsive-collapse">
      <aside class="app-sidebar">
        <button class="btn btn-primary" id="mail-compose" style="margin-bottom:8px;">+ Compose</button>
        <div id="mail-identity-box" style="margin-bottom:8px;padding:9px 10px;border-radius:10px;border:1px solid var(--divider);background:var(--surface-input);font-size:11.5px;"></div>
        <button class="sidebar-item" data-mfolder="unified">Universal Inbox</button>
        <button class="sidebar-item active" data-mfolder="inbox">Inbox <span id="mail-unread-count" style="margin-left:auto; font-size:11px; opacity:.8;"></span></button>
        <button class="sidebar-item" data-mfolder="starred">Starred</button>
        <button class="sidebar-item" data-mfolder="sent">Sent</button>
        <button class="sidebar-item" data-mfolder="drafts">Drafts</button>
        <button class="sidebar-item" data-mfolder="trash">Trash</button>
      </aside>
      <div class="app-main">
        <div class="app-toolbar" style="justify-content:space-between;flex-wrap:wrap;gap:6px;">
          <div style="display:flex;align-items:center;gap:6px;">
            <input type="search" class="app-input" id="mail-search" placeholder="Search messages..." style="width:210px;" />
            <button class="btn btn-secondary" id="mail-sync-btn" title="Sync Zenith Mail">Sync</button>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;" id="mail-actions"></div>
        </div>
        <div id="mail-status-strip" style="display:none;padding:6px 12px;font-size:11.5px;border-bottom:1px solid var(--divider);background:rgba(255,69,58,0.12);color:#ff6961;"></div>
        <div style="flex:1; min-height:0; display:grid; grid-template-columns:250px 1fr;" id="mail-split">
          <div class="app-scroll" id="mail-list" style="border-right:1px solid var(--divider); padding:8px;"></div>
          <div class="app-scroll" id="mail-pane" style="padding:16px;"></div>
        </div>
      </div>
    </div>
  `;

  const identityBoxEl = container.querySelector('#mail-identity-box');
  const listEl = container.querySelector('#mail-list');
  const paneEl = container.querySelector('#mail-pane');
  const actionsEl = container.querySelector('#mail-actions');
  const unreadEl = container.querySelector('#mail-unread-count');
  const syncBtnEl = container.querySelector('#mail-sync-btn');
  const statusStripEl = container.querySelector('#mail-status-strip');

  function setStatusError(msg = '') {
    syncErrorMsg = msg || '';
    if (!statusStripEl) return;
    if (syncErrorMsg) {
      statusStripEl.style.display = 'block';
      statusStripEl.textContent = syncErrorMsg;
    } else {
      statusStripEl.style.display = 'none';
      statusStripEl.textContent = '';
    }
  }

  function renderIdentityCard() {
    if (!identityBoxEl) return;
    const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
    const zMail = sysState.zenithMailAccount;
    const canGoogle = sysState.canUseGoogleAuth();
    if (!gAcc) {
      identityBoxEl.innerHTML = `
        <div style="font-weight:700;margin-bottom:4px;">Zenith Mail Account</div>
        <div style="color:var(--text-secondary);line-height:1.4;margin-bottom:7px;">Sign in with your Google ID to get a unique <strong>@zenithos</strong> User ID and send/receive real mail with other Zenith OS users.</div>
        ${canGoogle ? '<button class="btn btn-primary" id="mail-signin-btn" style="width:100%;font-size:11.5px;padding:5px 8px;">Sign in with Google</button>' : ''}
      `;
      identityBoxEl.querySelector('#mail-signin-btn')?.addEventListener('click', () => {
        sysState.switchGoogleAccount();
      });
      return;
    }

    const addr = zMail?.address || 'Provisioning ID…';
    identityBoxEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:4px;">
        <span style="font-weight:700;color:var(--accent);">Your Zenith ID</span>
        <span style="font-size:10px;opacity:.75;">Online</span>
      </div>
      <div class="mono" style="font-size:12px;font-weight:700;margin:3px 0 7px;word-break:break-all;">${escapeHtml(addr)}</div>
      <div style="display:flex;gap:4px;flex-wrap:wrap;">
        <button class="btn btn-secondary" id="mail-copy-id" style="flex:1;min-height:24px;padding:2px 6px;font-size:10.5px;">Copy ID</button>
        <button class="btn btn-secondary" id="mail-claim-id" style="flex:1;min-height:24px;padding:2px 6px;font-size:10.5px;">${zMail?.zenithId ? 'Customize' : 'Create ID'}</button>
      </div>
    `;
    identityBoxEl.querySelector('#mail-copy-id')?.addEventListener('click', async () => {
      if (!zMail?.address) return;
      await copyTextEverywhere(zMail.address, 'Zenith Mail');
      sysState.showToast('Zenith ID Copied', `Copied ${zMail.address} to clipboard.`);
    });
    identityBoxEl.querySelector('#mail-claim-id')?.addEventListener('click', () => promptClaimUserId());
  }

  async function promptClaimUserId() {
    if (!sysState.googleAccount?.signedIn) {
      sysState.switchGoogleAccount();
      return;
    }
    const current = sysState.zenithMailAccount?.zenithId || '';
    const nextRaw = await dialogService.prompt({
      title: 'Create or Customize Zenith User ID',
      message: 'Pick a unique handle (3–32 lowercase letters, digits, "-" or "_"). Others can email you at <handle>@zenithos.',
      defaultValue: current,
      placeholder: 'e.g. alex_dev',
      confirmLabel: 'Claim ID',
    });
    if (!nextRaw || !nextRaw.trim()) return;
    try {
      const updated = await sysState.claimZenithUserId(nextRaw.trim());
      renderIdentityCard();
      sysState.showToast('Zenith User ID Claimed', `Your Zenith Mail address is now ${updated?.address || nextRaw}`);
      render();
    } catch (err) {
      sysState.showToast('Cannot Claim Zenith ID', err?.message || 'Try a different handle.');
    }
  }

  async function openDirectoryModal() {
    if (!sysState.googleAccount?.signedIn) {
      sysState.showToast('Sign In Required', 'Sign in with Google to browse Zenith OS users.');
      return;
    }
    const overlay = document.createElement('div');
    overlay.className = 'overlay-backdrop aether-confirm-backdrop';
    overlay.style.zIndex = '4200';
    overlay.innerHTML = `
      <div class="glass-panel confirm-modal liquid-glass" style="max-width:460px;width:92vw;max-height:76vh;display:flex;flex-direction:column;gap:10px;padding:18px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <h3 style="margin:0;font-size:15px;">Zenith OS User Directory</h3>
          <button class="btn btn-secondary" id="zdir-close" style="min-height:28px;padding:3px 10px;">Close</button>
        </div>
        <input class="app-input" id="zdir-search" placeholder="Filter by name or @zenithos ID..." />
        <div class="app-scroll" id="zdir-list" style="flex:1;min-height:140px;max-height:340px;display:flex;flex-direction:column;gap:6px;">
          <div style="padding:18px;text-align:center;color:var(--text-secondary);font-size:12px;">Loading Zenith OS users…</div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const listWrap = overlay.querySelector('#zdir-list');
    const searchIn = overlay.querySelector('#zdir-search');
    const close = () => overlay.remove();
    overlay.querySelector('#zdir-close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });

    let allUsers = [];
    try {
      allUsers = await cloudTransport.mailListDirectory();
    } catch (err) {
      listWrap.innerHTML = `<div style="padding:14px;color:#ff6961;font-size:12px;">${escapeHtml(err?.message || 'Unable to load directory.')}</div>`;
      return;
    }

    const renderDir = () => {
      const q = searchIn.value.trim().toLowerCase();
      const filtered = allUsers.filter(
        (u) => !q || `${u.displayName || ''} ${u.zenithId || ''} ${u.address || ''}`.toLowerCase().includes(q)
      );
      if (filtered.length === 0) {
        listWrap.innerHTML = '<div style="padding:16px;text-align:center;color:var(--text-secondary);font-size:12px;">No matching Zenith OS users found.</div>';
        return;
      }
      listWrap.innerHTML = filtered
        .map(
          (u, idx) => `
          <button class="settings-row zdir-pick" data-idx="${idx}" style="width:100%;text-align:left;padding:8px 10px;border-radius:9px;border:1px solid var(--divider);background:var(--surface-input);cursor:pointer;justify-content:space-between;gap:8px;">
            <div style="min-width:0;">
              <div style="font-weight:700;font-size:12.5px;">${escapeHtml(u.displayName || u.zenithId)}</div>
              <div class="mono" style="font-size:11.5px;color:var(--accent);">${escapeHtml(u.address || formatZenithAddress(u.zenithId))}</div>
            </div>
            <span class="btn btn-primary" style="min-height:24px;padding:2px 9px;font-size:11px;">Select</span>
          </button>`
        )
        .join('');
      listWrap.querySelectorAll('.zdir-pick').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = filtered[Number(btn.dataset.idx)];
          if (picked && paneEl.querySelector('#mc-to')) {
            paneEl.querySelector('#mc-to').value = picked.address || formatZenithAddress(picked.zenithId);
          }
          close();
        });
      });
    };
    searchIn.addEventListener('input', renderDir);
    renderDir();
  }

  async function ingestCloudItems(inboxItems = [], sentItems = null) {
    const existingAll = await dbGetAll(STORES.MAIL);
    const localNonCloud = existingAll.filter((m) => !m.cloudId);
    const prevById = new Map(existingAll.map((m) => [m.id, m]));
    const uid = sysState.googleAccount?.uid || '';

    const mappedInbox = (inboxItems || []).map((r) => mapCloudRecordToLocal(r, 'inbox')).filter(Boolean);
    let mappedSent;
    if (Array.isArray(sentItems)) {
      mappedSent = sentItems.map((r) => mapCloudRecordToLocal(r, 'sent')).filter(Boolean);
    } else {
      mappedSent = existingAll.filter((m) => m.cloudType === 'sent' && (!uid || m.ownerUid === uid));
    }

    const incomingIds = new Set([...mappedInbox.map((x) => x.id), ...mappedSent.map((x) => x.id)]);
    for (const old of existingAll) {
      if (!old.cloudId) continue;
      if (uid && old.ownerUid && old.ownerUid !== uid) {
        await dbDelete(STORES.MAIL, old.id);
        continue;
      }
      if (!incomingIds.has(old.id)) {
        if (old.cloudType === 'inbox' || Array.isArray(sentItems)) {
          await dbDelete(STORES.MAIL, old.id);
        }
      }
    }

    for (const item of [...mappedInbox, ...mappedSent]) {
      await dbPut(STORES.MAIL, item);
      if (
        initialInboxSnapshotSeen &&
        item.cloudType === 'inbox' &&
        !item.read &&
        item.folder === 'inbox' &&
        !prevById.has(item.id) &&
        !notifiedCloudIds.has(item.cloudId)
      ) {
        notifiedCloudIds.add(item.cloudId);
        sysState.pushNotification('New Zenith Mail', `${item.fromZenithId}: ${item.subject}`, {
          appId: 'mail',
          context: { mailId: item.id },
        });
      }
    }
    initialInboxSnapshotSeen = true;
    messages = [...localNonCloud, ...mappedInbox, ...mappedSent].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (container.isConnected) render();
  }

  async function syncCloudMail({ showFeedback = false } = {}) {
    if (!sysState.googleAccount?.signedIn) {
      setStatusError('');
      return;
    }
    if (syncingCloud) return;
    syncingCloud = true;
    if (syncBtnEl) {
      syncBtnEl.disabled = true;
      syncBtnEl.textContent = 'Syncing…';
    }
    try {
      await sysState.ensureZenithMailAccount();
      renderIdentityCard();
      const res = await cloudTransport.mailFetchMailboxes();
      setStatusError('');
      await ingestCloudItems(res?.inbox || [], res?.sent || []);
      if (showFeedback) {
        sysState.showToast('Mail Synced', 'Inbox and Sent folders updated from Zenith Mail.');
      }
    } catch (err) {
      setStatusError(err?.message || 'Unable to sync Zenith Mail right now.');
    } finally {
      syncingCloud = false;
      if (syncBtnEl) {
        syncBtnEl.disabled = false;
        syncBtnEl.textContent = 'Sync';
      }
    }
  }

  function refreshInboxSubscription() {
    try {
      unsubInbox?.();
    } catch {}
    unsubInbox = null;
    initialInboxSnapshotSeen = false;

    if (!sysState.googleAccount?.signedIn) return;
    unsubInbox = cloudTransport.subscribeMailInbox(
      (items) => {
        setStatusError('');
        ingestCloudItems(items, null).catch(() => {});
      },
      (err) => setStatusError(err || 'Mail sync paused.')
    );
  }

  async function persistMessagePatch(msg, patch) {
    Object.assign(msg, patch);
    await dbPut(STORES.MAIL, msg);
    if (msg.cloudId && sysState.googleAccount?.signedIn) {
      try {
        if (msg.cloudType === 'sent') {
          await cloudTransport.mailUpdateSentMessage(msg.cloudId, patch);
        } else {
          await cloudTransport.mailUpdateInboxMessage(msg.cloudId, patch);
        }
      } catch (err) {
        setStatusError(err?.message || 'Could not update message on server.');
      }
    }
  }

  async function deleteMessageForever(msg) {
    await dbDelete(STORES.MAIL, msg.id);
    messages = messages.filter((x) => x.id !== msg.id);
    if (msg.cloudId && sysState.googleAccount?.signedIn) {
      try {
        if (msg.cloudType === 'sent') {
          await cloudTransport.mailDeleteSentMessage(msg.cloudId);
        } else {
          await cloudTransport.mailDeleteInboxMessage(msg.cloudId);
        }
      } catch (err) {
        setStatusError(err?.message || 'Could not delete message from server.');
      }
    }
  }

  async function applyContext(ctx) {
    if (!ctx) return;
    if (
      ctx.composeTo !== undefined ||
      ctx.composeSubject !== undefined ||
      ctx.composeBody !== undefined ||
      ctx.subject !== undefined ||
      ctx.body !== undefined ||
      ctx.attachNodeId
    ) {
      let bodyText = ctx.composeBody ?? ctx.body ?? '';
      let subjectText = ctx.composeSubject ?? ctx.subject ?? '';
      if (ctx.attachNodeId) {
        const f = await vfs.getNode(ctx.attachNodeId);
        if (f) {
          subjectText = subjectText || `Shared: ${f.name}`;
          if (!bodyText && typeof f.content === 'string' && !f.content.startsWith('data:')) {
            bodyText = f.content;
          } else {
            bodyText = `${bodyText ? bodyText + '\n\n' : ''}[Attached Zenith Drive File: ${f.name} (${f.mime || 'file'})]`;
          }
        }
      }
      composing = {
        to: ctx.composeTo || '',
        subject: subjectText,
        body: bodyText,
      };
      render();
      return;
    }
    if (ctx.folder) {
      activeFolder = ctx.folder;
      selectedId = null;
      composing = null;
      render();
      return;
    }
    if (ctx.mailId) {
      const m = messages.find((x) => x.id === ctx.mailId);
      if (m) {
        activeFolder = m.folder;
        selectedId = m.id;
        composing = null;
        render();
      }
    }
  }

  async function renderUniversalInbox() {
    winObj.setTitle('Mail — Universal Inbox');
    container.querySelectorAll('[data-mfolder]').forEach((b) =>
      b.classList.toggle('active', b.dataset.mfolder === 'unified')
    );
    const [reminders, msgThreads, waMessages] = await Promise.all([
      dbGetAll(STORES.REMINDERS).catch(() => []),
      dbGetAll(STORES.MESSAGES).catch(() => []),
      dbGetAll(STORES.WHATSAPP).catch(() => []),
    ]);
    const shareSessions = typeof window !== 'undefined' && window.__zenithShareEngine?.getSessionsList
      ? window.__zenithShareEngine.getSessionsList()
      : [];
    const q = searchQuery.trim().toLowerCase();

    const feed = [];
    for (const m of messages.filter((x) => x.folder === 'inbox' || x.folder === 'drafts')) {
      feed.push({
        kind: m.cloudId ? 'Zenith Mail' : 'Local Mail',
        id: m.id,
        title: m.subject || '(No Subject)',
        sub: `${m.folder === 'drafts' ? 'Draft to ' : 'From '}${m.folder === 'drafts' ? m.to : m.from}`,
        at: m.createdAt || 0,
        badge: m.read ? 'Read' : 'Unread',
        appId: 'mail',
        context: { mailId: m.id },
      });
    }
    for (const n of (sysState.notifications || []).slice(0, 20)) {
      feed.push({
        kind: 'Notification',
        id: n.id,
        title: `${n.title || n.app || 'Notice'}: ${n.body || n.message || ''}`,
        sub: n.read ? 'Read alert' : 'Unread alert',
        at: n.createdAt || 0,
        badge: n.read ? 'Read' : 'New',
        appId: n.appId || null,
        context: n.context || null,
      });
    }
    for (const r of reminders.filter((x) => !x.completed)) {
      feed.push({
        kind: 'Reminder',
        id: r.id,
        title: r.title,
        sub: `Due ${r.dueDate || 'Soon'} · ${r.list || 'Reminders'}`,
        at: r.createdAt || 0,
        badge: r.priority || 'Pending',
        appId: 'reminders',
        context: null,
      });
    }
    for (const t of msgThreads) {
      feed.push({
        kind: 'Messages',
        id: t.id,
        title: `Thread: ${t.peer}`,
        sub: `${t.items?.length || 0} message(s)`,
        at: t.updatedAt || 0,
        badge: 'Thread',
        appId: 'messages',
        context: { recipient: t.peer },
      });
    }
    for (const w of waMessages.filter((x) => x.folder !== 'trash' && x.direction === 'in').slice(-10)) {
      feed.push({
        kind: 'WhatsApp',
        id: w.id,
        title: `${w.peerName || w.peerAddress}: ${(w.body || w.attachmentName || '').slice(0, 60)}`,
        sub: w.peerAddress || w.peerHandle || 'WhatsApp',
        at: w.createdAt || 0,
        badge: w.read ? 'Read' : 'Unread',
        appId: 'whatsapp',
        context: { peerHandle: w.peerHandle, waMessageId: w.id },
      });
    }
    for (const s of shareSessions.filter((x) => x.direction === 'receive')) {
      feed.push({
        kind: 'Beam Share',
        id: s.sessionId,
        title: `Transfer from ${s.senderName || 'Peer'} (${s.manifest?.length || 0} file(s))`,
        sub: `Status: ${s.status}`,
        at: s.createdAt || 0,
        badge: s.status,
        appId: 'share',
        context: null,
      });
    }

    const filtered = feed
      .filter((it) => !q || `${it.kind} ${it.title} ${it.sub}`.toLowerCase().includes(q))
      .sort((a, b) => b.at - a.at);

    actionsEl.innerHTML = `<button class="btn btn-secondary" id="uni-refresh">Refresh Feed</button>`;
    listEl.innerHTML = `
      <div style="padding:10px;display:flex;flex-direction:column;gap:8px;">
        <div style="font-weight:700;font-size:13px;">Sources Aggregated</div>
        <div style="font-size:12px;color:var(--text-secondary);">Mail (${messages.filter((x) => x.folder === 'inbox' || x.folder === 'drafts').length}) · Notifications (${sysState.notifications.length}) · Reminders (${reminders.filter((x) => !x.completed).length}) · Messages (${msgThreads.length}) · Beam Share (${shareSessions.filter((x) => x.direction === 'receive').length})</div>
        <div style="font-size:11px;color:var(--text-secondary);line-height:1.45;padding:8px;border-radius:8px;background:var(--surface-input);">
          Zenith Mail delivers real user-to-user messages between Google-authenticated @zenithos IDs alongside your local workspace alerts and reminders.
        </div>
      </div>
    `;
    paneEl.innerHTML = filtered.length === 0
      ? '<div style="padding:20px;color:var(--text-secondary);text-align:center;">No matching items across Universal Inbox sources.</div>'
      : `<div style="display:flex;flex-direction:column;gap:8px;">
          ${filtered
            .map(
              (it, idx) => `
            <div class="settings-row" style="padding:10px 12px;border:1px solid var(--divider);border-radius:10px;justify-content:space-between;gap:10px;">
              <div style="min-width:0;flex:1;">
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="badge-pill" style="font-size:10px;">${escapeHtml(it.kind)}</span>
                  <strong style="font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.title)}</strong>
                </div>
                <div style="font-size:11.5px;color:var(--text-secondary);margin-top:2px;">${escapeHtml(it.sub)} · ${it.at ? new Date(it.at).toLocaleString() : 'Active'}</div>
              </div>
              ${it.appId ? `<button class="btn btn-secondary uni-open-btn" data-idx="${idx}" style="min-height:28px;padding:3px 10px;font-size:11.5px;">Open</button>` : ''}
            </div>`
            )
            .join('')}
        </div>`;

    actionsEl.querySelector('#uni-refresh')?.addEventListener('click', () => renderUniversalInbox());
    paneEl.querySelectorAll('.uni-open-btn').forEach((btn) =>
      btn.addEventListener('click', () => {
        const it = filtered[Number(btn.dataset.idx)];
        if (!it) return;
        if (it.kind === 'Zenith Mail' || it.kind === 'Local Mail') {
          activeFolder = 'inbox';
          selectedId = it.id;
          render();
        } else if (it.appId) {
          bus.emit('app:launch', { appId: it.appId, context: it.context || undefined });
        }
      })
    );
  }

  async function load() {
    messages = (await dbGetAll(STORES.MAIL)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    renderIdentityCard();
    if (launchContext) {
      await applyContext(launchContext);
    } else {
      render();
    }
    if (sysState.googleAccount?.signedIn) {
      refreshInboxSubscription();
      syncCloudMail({ showFeedback: false });
    }
  }

  function filteredMessages() {
    const q = searchQuery.trim().toLowerCase();
    return messages.filter((m) => {
      const inFolder =
        activeFolder === 'starred' ? m.starred && m.folder !== 'trash' : m.folder === activeFolder;
      if (!inFolder) return false;
      if (!q) return true;
      return (
        (m.subject || '').toLowerCase().includes(q) ||
        (m.from || '').toLowerCase().includes(q) ||
        (m.to || '').toLowerCase().includes(q) ||
        (m.body || '').toLowerCase().includes(q)
      );
    });
  }

  function render() {
    renderIdentityCard();
    if (activeFolder === 'unified' && !composing) {
      renderUniversalInbox();
      return;
    }
    const unread = messages.filter((m) => m.folder === 'inbox' && !m.read).length;
    unreadEl.textContent = unread > 0 ? String(unread) : '';
    winObj.setTitle(`Mail — ${activeFolder[0].toUpperCase() + activeFolder.slice(1)}${unread ? ` (${unread})` : ''}`);

    container.querySelectorAll('[data-mfolder]').forEach((b) =>
      b.classList.toggle('active', b.dataset.mfolder === activeFolder)
    );

    const list = filteredMessages();
    if (!selectedId || !list.some((x) => x.id === selectedId)) {
      selectedId = list[0]?.id || null;
    }

    listEl.innerHTML =
      list.length === 0
        ? '<div style="padding:16px; color:var(--text-secondary); font-size:12.5px;">No messages in this mailbox.</div>'
        : list
            .map(
              (m) => `
            <button class="notes-list-item ${m.id === selectedId ? 'active' : ''}" data-mid="${escapeHtml(m.id)}" style="border-bottom:1px solid var(--divider); border-radius:8px; margin-bottom:3px;">
              <div style="display:flex; justify-content:space-between; align-items:center; width:100%; gap:4px;">
                <span style="font-weight:${m.read ? '500' : '800'}; font-size:12.5px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                  ${!m.read ? '● ' : ''}${escapeHtml(m.folder === 'sent' ? m.to : m.from)}
                </span>
                <span style="font-size:11px; color:${m.starred ? '#fbbf24' : 'var(--text-muted)'};">${m.starred ? '★' : ''}</span>
              </div>
              <div style="font-size:12.5px; font-weight:600; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(m.subject || '(No Subject)')}</div>
              <div style="font-size:11px; color:var(--text-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${m.cloudId ? 'Zenith Net · ' : ''}${escapeHtml((m.body || '').slice(0, 44))}</div>
            </button>`
            )
            .join('');

    listEl.querySelectorAll('[data-mid]').forEach((b) =>
      b.addEventListener('click', async () => {
        composing = null;
        selectedId = b.dataset.mid;
        const msg = messages.find((x) => x.id === selectedId);
        if (msg && !msg.read) {
          await persistMessagePatch(msg, { read: true });
        }
        render();
      })
    );

    if (composing) {
      renderComposer();
      return;
    }

    const active = list.find((x) => x.id === selectedId);
    if (!active) {
      actionsEl.innerHTML = '';
      paneEl.innerHTML = '<div style="color:var(--text-secondary); padding:24px; text-align:center;">Select a message or click Compose.</div>';
      return;
    }

    actionsEl.innerHTML = `
      <button class="btn btn-secondary" id="m-reply">Reply</button>
      <button class="btn btn-secondary" id="m-forward">Forward</button>
      <button class="btn btn-secondary" id="m-star">${active.starred ? 'Unstar' : 'Star ★'}</button>
      <button class="btn btn-secondary" id="m-unread">${active.read ? 'Mark Unread' : 'Mark Read'}</button>
      <button class="btn btn-secondary" id="m-save-contact">Save Sender</button>
      <button class="btn btn-secondary" id="m-send-to">Send To...</button>
      ${
        active.folder === 'trash'
          ? `<button class="btn btn-secondary" id="m-restore">Restore</button>
             <button class="btn btn-danger" id="m-delete">Delete Forever</button>`
          : `<button class="btn btn-danger" id="m-delete">Trash</button>`
      }
    `;

    paneEl.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:12px;">
        <div style="border-bottom:1px solid var(--divider); padding-bottom:12px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:6px;">
            <h2 style="margin:0; font-size:19px;">${escapeHtml(active.subject || '(No Subject)')}</h2>
            ${active.cloudId ? '<span class="badge-pill" style="font-size:10.5px;">Zenith Mail</span>' : '<span class="badge-pill" style="font-size:10.5px;opacity:.7;">Local</span>'}
          </div>
          <div style="font-size:12.5px; color:var(--text-secondary); line-height:1.5;">
            <div><strong>From:</strong> ${escapeHtml(active.from)}</div>
            <div><strong>To:</strong> ${escapeHtml(active.to)}</div>
            <div><strong>Date:</strong> ${new Date(active.createdAt).toLocaleString()}</div>
          </div>
        </div>
        <div style="white-space:pre-wrap; font-size:14px; line-height:1.65;">${escapeHtml(active.body || '')}</div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; padding-top:8px; border-top:1px solid var(--divider);">
          <button class="btn btn-secondary" id="m-to-notes">Save to Notes</button>
          <button class="btn btn-secondary" id="m-to-rem">Create Reminder</button>
          <button class="btn btn-secondary" id="m-to-cal">Schedule in Calendar</button>
          <button class="btn btn-secondary" id="m-to-trans">Translate</button>
          ${
            active.folder === 'drafts'
              ? `<button class="btn btn-primary" id="m-edit-draft">Continue Editing Draft</button>`
              : ''
          }
        </div>
      </div>
    `;

    actionsEl.querySelector('#m-reply').addEventListener('click', () => {
      const replyAddr = active.fromZenithId || active.from;
      composing = {
        to: replyAddr,
        subject: active.subject?.startsWith('Re:') ? active.subject : `Re: ${active.subject || ''}`,
        body: `\n\n--- On ${new Date(active.createdAt).toLocaleString()}, ${active.from} wrote ---\n${active.body || ''}`,
      };
      render();
    });

    actionsEl.querySelector('#m-forward').addEventListener('click', () => {
      composing = {
        to: '',
        subject: active.subject?.startsWith('Fwd:') ? active.subject : `Fwd: ${active.subject || ''}`,
        body: `\n\n--- Forwarded message ---\nFrom: ${active.from}\nSubject: ${active.subject}\n\n${active.body || ''}`,
      };
      render();
    });

    actionsEl.querySelector('#m-star').addEventListener('click', async () => {
      await persistMessagePatch(active, { starred: !active.starred });
      render();
    });

    actionsEl.querySelector('#m-unread').addEventListener('click', async () => {
      await persistMessagePatch(active, { read: !active.read });
      render();
    });

    actionsEl.querySelector('#m-save-contact').addEventListener('click', async () => {
      const match = String(active.from || '').match(/^([^<]+)<([^>]+)>/);
      const name = (match ? match[1] : active.from || 'Sender').trim();
      const email = (match ? match[2] : active.from || '').trim();
      const c = {
        id: `cnt_${Date.now().toString(36)}`,
        name,
        email,
        phone: '',
        company: 'Zenith Mail Contact',
        notes: `Added from mail: ${active.subject}`,
        updatedAt: Date.now(),
      };
      await dbPut(STORES.CONTACTS, c);
      bus.emit('contacts:changed');
      sysState.showToast('Contacts Saved', `Added ${name} (${email}) to Contacts.`);
      bus.emit('app:launch', { appId: 'contacts', context: { contactId: c.id } });
    });

    actionsEl.querySelector('#m-send-to').addEventListener('click', () => {
      openHandoffSheet({
        sourceApp: 'mail',
        title: active.subject || 'Email Message',
        text: `From: ${active.from}\nTo: ${active.to}\nSubject: ${active.subject}\n\n${active.body || ''}`,
      });
    });

    actionsEl.querySelector('#m-restore')?.addEventListener('click', async () => {
      await persistMessagePatch(active, { folder: active.cloudType === 'sent' ? 'sent' : 'inbox' });
      render();
    });

    actionsEl.querySelector('#m-delete').addEventListener('click', async () => {
      if (active.folder === 'trash') {
        await deleteMessageForever(active);
      } else {
        await persistMessagePatch(active, { folder: 'trash' });
      }
      selectedId = null;
      render();
    });

    paneEl.querySelector('#m-to-notes').addEventListener('click', () => {
      bus.emit('app:launch', {
        appId: 'notes',
        context: {
          createNote: {
            folder: 'Mail Archive',
            title: active.subject || 'Saved Email',
            body: `From: ${active.from}\n\n${active.body || ''}`,
          },
        },
      });
    });
    paneEl.querySelector('#m-to-rem').addEventListener('click', () => {
      bus.emit('app:launch', {
        appId: 'reminders',
        context: { createTitle: `Reply: ${active.subject || active.from}`, dueDate: new Date().toISOString().slice(0, 10) },
      });
    });
    paneEl.querySelector('#m-to-cal').addEventListener('click', () => {
      bus.emit('app:launch', {
        appId: 'calendar',
        context: { createEvent: { title: active.subject || 'Mail Follow-up', date: new Date().toISOString().slice(0, 10), time: '10:00' } },
      });
    });
    paneEl.querySelector('#m-to-trans').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'translate', context: { text: `${active.subject}\n\n${active.body || ''}` } });
    });

    paneEl.querySelector('#m-edit-draft')?.addEventListener('click', () => {
      composing = { id: active.id, to: active.to, subject: active.subject, body: active.body };
      render();
    });
  }

  function renderComposer() {
    const gSignedIn = Boolean(sysState.googleAccount?.signedIn);
    const senderAddr = sysState.zenithMailAccount?.address || '';
    actionsEl.innerHTML = `<button class="btn btn-secondary" id="m-cancel-compose">Cancel</button>`;
    paneEl.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:10px; height:100%;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap;">
          <div>
            <h3 style="margin:0;">New Message</h3>
            <div style="font-size:11px;color:var(--text-secondary);">
              ${gSignedIn ? `From: <span class="mono">${escapeHtml(senderAddr || 'Provisioning Zenith ID…')}</span>` : 'Sign in with Google in sidebar to send real mail across Zenith OS'}
            </div>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-primary" id="mc-pick-zenith" style="font-size:11.5px;">Zenith Users...</button>
            <button class="btn btn-secondary" id="mc-pick-contact">Pick Contact...</button>
            <button class="btn btn-secondary" id="mc-pick-note">Insert Note...</button>
            <button class="btn btn-secondary" id="mc-pick-file">Insert File...</button>
            <button class="btn btn-secondary" id="mc-pick-clip">Clipboard...</button>
          </div>
        </div>
        <input class="app-input" id="mc-to" placeholder="To Zenith User ID (e.g. alex_dev or alex_dev@zenithos)" value="${escapeHtml(composing.to || '')}" />
        <input class="app-input" id="mc-sub" placeholder="Subject" value="${escapeHtml(composing.subject || '')}" />
        <textarea class="app-input" id="mc-body" placeholder="Write your message..." style="flex:1; min-height:180px; resize:none; line-height:1.6;">${escapeHtml(composing.body || '')}</textarea>
        <div id="mc-error" style="display:none;font-size:12px;color:#ff6961;padding:6px 10px;border-radius:8px;background:rgba(255,69,58,0.12);"></div>
        <div style="display:flex; gap:8px; justify-content:flex-end;">
          <button class="btn btn-secondary" id="mc-save-draft">Save Draft</button>
          <button class="btn btn-primary" id="mc-send" ${sendingNow ? 'disabled' : ''}>${sendingNow ? 'Sending…' : 'Send Message'}</button>
        </div>
      </div>
    `;
    const errEl = paneEl.querySelector('#mc-error');
    const showComposeError = (msg) => {
      if (!errEl) return;
      errEl.style.display = 'block';
      errEl.textContent = msg;
    };

    actionsEl.querySelector('#m-cancel-compose').addEventListener('click', () => {
      composing = null;
      render();
    });
    paneEl.querySelector('#mc-pick-zenith').addEventListener('click', () => openDirectoryModal());
    paneEl.querySelector('#mc-pick-contact').addEventListener('click', async () => {
      const c = await pickFromApp('contact', { title: 'Pick Email Recipient from Contacts' });
      if (!c) return;
      const addr = c.email || c.title;
      paneEl.querySelector('#mc-to').value = addr;
    });
    paneEl.querySelector('#mc-pick-note').addEventListener('click', async () => {
      const n = await pickFromApp('note', { title: 'Insert Note into Email' });
      if (!n) return;
      if (!paneEl.querySelector('#mc-sub').value.trim()) paneEl.querySelector('#mc-sub').value = n.title;
      const ta = paneEl.querySelector('#mc-body');
      ta.value = `${ta.value ? ta.value + '\n\n' : ''}${n.body}`;
    });
    paneEl.querySelector('#mc-pick-file').addEventListener('click', async () => {
      const f = await pickFromApp('file', { title: 'Attach / Insert Files Document' });
      if (!f) return;
      const ta = paneEl.querySelector('#mc-body');
      const snippet = typeof f.content === 'string' && !f.content.startsWith('data:') ? `\n--- ${f.title} ---\n${f.content}` : `[Attached File: ${f.title}]`;
      ta.value = `${ta.value ? ta.value + '\n\n' : ''}${snippet}`;
    });
    paneEl.querySelector('#mc-pick-clip').addEventListener('click', async () => {
      const c = await pickFromApp('clipboard');
      if (!c) return;
      const ta = paneEl.querySelector('#mc-body');
      ta.value = `${ta.value ? ta.value + '\n' : ''}${c.text}`;
    });

    paneEl.querySelector('#mc-save-draft').addEventListener('click', async () => {
      const to = paneEl.querySelector('#mc-to').value.trim();
      const subject = paneEl.querySelector('#mc-sub').value.trim() || '(No Subject)';
      const body = paneEl.querySelector('#mc-body').value;
      const item = {
        id: composing.id || `mail_${Date.now().toString(36)}`,
        folder: 'drafts',
        from: `${sysState.prefs.userName} <${senderAddr || 'user@zenithos'}>`,
        to: to || 'draft@zenithos',
        subject,
        body,
        starred: false,
        read: true,
        createdAt: Date.now(),
      };
      await dbPut(STORES.MAIL, item);
      messages = [item, ...messages.filter((x) => x.id !== item.id)];
      composing = null;
      activeFolder = 'drafts';
      selectedId = item.id;
      sysState.pushNotification('Mail', `Saved draft "${subject}".`, { appId: 'mail', context: { mailId: item.id } });
      render();
    });

    paneEl.querySelector('#mc-send').addEventListener('click', async () => {
      if (sendingNow) return;
      if (!sysState.googleAccount?.signedIn) {
        showComposeError('Sign in with Google first (sidebar button) to send mail to other Zenith OS users.');
        return;
      }
      const rawTo = paneEl.querySelector('#mc-to').value.trim();
      const normalized = normalizeZenithHandle(rawTo);
      if (!normalized) {
        showComposeError('Enter a recipient Zenith User ID (e.g. username or username@zenithos).');
        return;
      }
      const subject = paneEl.querySelector('#mc-sub').value.trim() || '(No Subject)';
      const body = paneEl.querySelector('#mc-body').value;

      sendingNow = true;
      const sendBtn = paneEl.querySelector('#mc-send');
      if (sendBtn) {
        sendBtn.disabled = true;
        sendBtn.textContent = 'Sending…';
      }
      try {
        const sentCloud = await cloudTransport.mailSendMessage({
          to: normalized,
          subject,
          body,
        });
        if (composing.id && !String(composing.id).startsWith('cloud_')) {
          await dbDelete(STORES.MAIL, composing.id);
          messages = messages.filter((x) => x.id !== composing.id);
        }
        const localSent = mapCloudRecordToLocal(sentCloud, 'sent');
        if (localSent) {
          await dbPut(STORES.MAIL, localSent);
          messages = [localSent, ...messages.filter((x) => x.id !== localSent.id)];
          selectedId = localSent.id;
        }
        composing = null;
        activeFolder = 'sent';
        sysState.pushNotification('Zenith Mail', `Delivered "${subject}" to ${normalized}@zenithos.`, {
          appId: 'mail',
          context: { mailId: selectedId },
        });
        render();
      } catch (err) {
        showComposeError(err?.message || 'Failed to deliver Zenith Mail.');
      } finally {
        sendingNow = false;
        const sb = paneEl.querySelector('#mc-send');
        if (sb) {
          sb.disabled = false;
          sb.textContent = 'Send Message';
        }
      }
    });
  }

  container.querySelector('#mail-compose').addEventListener('click', () => {
    composing = { to: '', subject: '', body: '' };
    render();
  });

  syncBtnEl?.addEventListener('click', () => syncCloudMail({ showFeedback: true }));

  container.querySelectorAll('[data-mfolder]').forEach((b) =>
    b.addEventListener('click', () => {
      composing = null;
      activeFolder = b.dataset.mfolder;
      selectedId = null;
      render();
    })
  );

  container.querySelector('#mail-search').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    render();
  });

  const offAuth = bus.on('google:auth-changed', (acct) => {
    renderIdentityCard();
    if (acct?.signedIn) {
      refreshInboxSubscription();
      syncCloudMail({ showFeedback: false });
    } else {
      try { unsubInbox?.(); } catch {}
      unsubInbox = null;
      setStatusError('');
      load();
    }
  });
  const offId = bus.on('mail:identity-changed', () => {
    renderIdentityCard();
    if (composing) render();
  });

  load();
  return {
    onContext: (ctx) => applyContext(ctx),
    onClose: () => {
      try { unsubInbox?.(); } catch {}
      try { offAuth?.(); } catch {}
      try { offId?.(); } catch {}
    },
    onGetHandoff: () => {
      const active = messages.find((x) => x.id === selectedId);
      return {
        sourceApp: 'mail',
        title: active?.subject || 'Zenith Mail',
        text: active ? `From: ${active.from}\nTo: ${active.to}\n\n${active.body || ''}` : '',
      };
    },
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
