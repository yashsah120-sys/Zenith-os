import { STORES, dbGetAll, dbPut, dbDelete } from '../core/storage.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { vfs } from '../core/fs.js';
import { dialogService } from '../core/dialogs.js';
import { copyTextEverywhere } from '../core/clipboard.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';
import {
  cloudTransport,
  formatZenithAddress,
  normalizeZenithHandle,
  WHATSAPP_WIRE_SUBJECT,
} from '../core/cloud-transport.js';

const AVATAR_COLORS = [
  '#00a884',
  '#0284c7',
  '#7c3aed',
  '#db2777',
  '#ea580c',
  '#16a34a',
  '#0d9488',
  '#2563eb',
];

const QUICK_EMOJIS = ['😊', '👍', '❤️', '🔥', '😂', '🎉', '🙏', '✅', '🚀', '👀', '👏', '✨'];

const SEED_WHATSAPP = [
  {
    id: 'wa_seed_1',
    peerKey: 'welcome',
    peerHandle: 'welcome',
    peerName: 'Zenith OS Team',
    peerAddress: 'welcome@zenithos.local',
    direction: 'in',
    body: 'Welcome to WhatsApp on Zenith OS! 💬\n\nThis runs on the exact same Google-authenticated @zenithos network as Zenith Mail — with a real-time WhatsApp chat experience.',
    starred: true,
    read: false,
    folder: 'inbox',
    createdAt: Date.now() - 3600000 * 2,
  },
  {
    id: 'wa_seed_2',
    peerKey: 'welcome',
    peerHandle: 'welcome',
    peerName: 'Zenith OS Team',
    peerAddress: 'welcome@zenithos.local',
    direction: 'in',
    body: 'Tap "+ New Chat" to browse the Zenith OS User Directory or message any <handle>@zenithos directly. You can also attach Photos, Drive files, Notes, star messages, and reply-quote bubbles!',
    starred: false,
    read: false,
    folder: 'inbox',
    createdAt: Date.now() - 3600000 * 2 + 15000,
  },
];

export async function ensureSeededWhatsApp() {
  const existing = await dbGetAll(STORES.WHATSAPP);
  if (existing.length > 0) return;
  for (const m of SEED_WHATSAPP) await dbPut(STORES.WHATSAPP, m);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

function avatarColorFor(key = '') {
  let hash = 0;
  const s = String(key || 'z');
  for (let i = 0; i < s.length; i++) hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[hash % AVATAR_COLORS.length];
}

function initialsFor(name = '') {
  const parts = String(name || 'Z').trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || 'Z').slice(0, 2).toUpperCase();
}

function formatChatTime(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatChatDayLabel(ts) {
  const d = new Date(ts);
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startMsg = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startMsg) / 86400000);
  if (diffDays === 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: diffDays > 300 ? 'numeric' : undefined });
}

function parseWaMeta(attachmentJson = '') {
  if (!attachmentJson || typeof attachmentJson !== 'string') return {};
  try {
    const parsed = JSON.parse(attachmentJson);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function mapCloudRecordToWhatsApp(raw, kind) {
  if (!raw || raw.subject !== WHATSAPP_WIRE_SUBJECT) return null;
  const msgId = String(raw.messageId || raw.id || '').trim();
  if (!msgId) return null;
  const senderHandle = normalizeZenithHandle(raw.senderZenithId || '');
  const rcptHandle = normalizeZenithHandle(raw.recipientZenithId || '');
  const senderAddr = formatZenithAddress(senderHandle) || 'unknown@zenithos';
  const rcptAddr = formatZenithAddress(rcptHandle) || 'unknown@zenithos';
  const validFolders = kind === 'inbox' ? new Set(['inbox', 'starred', 'trash']) : new Set(['sent', 'trash']);
  const folder = validFolders.has(raw.folder) ? raw.folder : kind;

  const isIncoming = kind === 'inbox';
  const peerHandle = isIncoming ? senderHandle : rcptHandle;
  const peerAddr = isIncoming ? senderAddr : rcptAddr;
  const peerName = isIncoming
    ? String(raw.senderName || senderHandle || 'Zenith User')
    : String(raw.recipientName || rcptHandle || 'Zenith User');

  const meta = parseWaMeta(raw.attachmentJson);
  return {
    id: isIncoming ? `wa_in_${msgId}` : `wa_sent_${msgId}`,
    cloudId: msgId,
    cloudType: kind,
    ownerUid: isIncoming ? raw.recipientUid || '' : raw.senderUid || '',
    direction: isIncoming ? 'in' : 'out',
    peerKey: peerHandle || peerAddr,
    peerHandle,
    peerAddress: peerAddr,
    peerName,
    senderHandle,
    senderName: String(raw.senderName || senderHandle || 'Zenith User'),
    recipientHandle: rcptHandle,
    recipientName: String(raw.recipientName || rcptHandle || 'Zenith User'),
    body: String(raw.body || ''),
    attachmentName: String(raw.attachmentName || meta.fileName || ''),
    attachmentJson: String(raw.attachmentJson || ''),
    meta,
    folder,
    starred: Boolean(raw.starred),
    read: isIncoming ? Boolean(raw.read) : true,
    createdAt: Number(raw.createdAt || raw.updatedAt || Date.now()),
  };
}

export function mountWhatsApp(container, winObj, launchContext) {
  let messages = [];
  let manualChats = []; // [{ peerKey, peerHandle, peerName, peerAddress }]
  let activePeerKey = null;
  let searchQuery = '';
  let chatFilter = 'all'; // all | unread | starred
  let draftText = '';
  let pendingAttachment = null; // { name, mime, previewDataUrl?, content?, noteTitle? }
  let replyingTo = null; // { id, senderName, body }
  let inChatSearchOpen = false;
  let inChatQuery = '';
  let attachMenuOpen = false;
  let emojiOpen = false;
  let mobileShowChat = false;
  let unsubInbox = null;
  let syncingCloud = false;
  let sendingNow = false;
  let syncErrorMsg = '';
  const notifiedCloudIds = new Set();
  const autoMarkingRead = new Set();
  let initialInboxSnapshotSeen = false;
  let initialContextApplied = false;

  container.innerHTML = `
    <div class="wa-shell">
      <aside class="wa-sidebar" id="wa-sidebar">
        <div class="wa-sidebar-header">
          <div class="wa-brand-row">
            <div class="wa-user-avatar" id="wa-self-avatar">Z</div>
            <div style="min-width:0;flex:1;">
              <div style="display:flex;align-items:center;gap:6px;">
                <strong style="font-size:14.5px;letter-spacing:-0.01em;">WhatsApp</strong>
                <span class="wa-status-pill" id="wa-net-pill">Local</span>
              </div>
              <div class="mono wa-self-handle" id="wa-self-id">Sign in with Google</div>
            </div>
          </div>
          <div style="display:flex;gap:5px;align-items:center;">
            <button type="button" class="wa-icon-btn" id="wa-new-chat-btn" title="New Chat / Zenith OS Directory">+</button>
            <button type="button" class="wa-icon-btn" id="wa-sync-btn" title="Sync Messages">↻</button>
            <button type="button" class="wa-icon-btn" id="wa-id-btn" title="Claim or Copy @zenithos ID">ID</button>
          </div>
        </div>
        <div id="wa-auth-banner"></div>
        <div class="wa-search-wrap">
          <input type="search" class="app-input wa-search-input" id="wa-search" placeholder="Search or start new chat..." />
          <div class="wa-filter-pills">
            <button type="button" class="wa-pill active" data-waf="all">All</button>
            <button type="button" class="wa-pill" data-waf="unread">Unread <span id="wa-unread-badge"></span></button>
            <button type="button" class="wa-pill" data-waf="starred">Starred</button>
          </div>
        </div>
        <div class="app-scroll wa-chat-list" id="wa-chat-list"></div>
      </aside>
      <section class="wa-stage" id="wa-stage">
        <div id="wa-status-strip" class="wa-error-strip" style="display:none;"></div>
        <header class="wa-chat-header" id="wa-chat-header"></header>
        <div id="wa-inchat-search-bar" class="wa-inchat-search hidden">
          <input type="search" class="app-input" id="wa-inchat-q" placeholder="Search inside this chat..." style="flex:1;" />
          <button type="button" class="btn btn-secondary" id="wa-inchat-close" style="min-height:28px;padding:3px 10px;font-size:11.5px;">Done</button>
        </div>
        <div class="app-scroll wa-feed" id="wa-feed"></div>
        <div id="wa-reply-banner" class="wa-reply-banner hidden"></div>
        <div id="wa-attach-banner" class="wa-attach-banner hidden"></div>
        <div id="wa-emoji-tray" class="wa-emoji-tray hidden"></div>
        <div id="wa-attach-menu" class="wa-attach-menu hidden">
          <button type="button" class="wa-attach-opt" id="wa-att-photo">📷 Photo from Photos</button>
          <button type="button" class="wa-attach-opt" id="wa-att-file">📁 Document from Drive</button>
          <button type="button" class="wa-attach-opt" id="wa-att-note">📝 Note from Notes</button>
          <button type="button" class="wa-attach-opt" id="wa-att-clip">📋 Paste Clipboard</button>
        </div>
        <footer class="wa-composer" id="wa-composer">
          <button type="button" class="wa-icon-btn" id="wa-attach-btn" title="Attach Photo, File, or Note">＋</button>
          <button type="button" class="wa-icon-btn" id="wa-emoji-btn" title="Emoji">😊</button>
          <textarea class="wa-input" id="wa-input" rows="1" placeholder="Type a message"></textarea>
          <button type="button" class="wa-send-btn" id="wa-send-btn" title="Send">➤</button>
        </footer>
      </section>
    </div>
  `;

  const shellEl = container.querySelector('.wa-shell');
  const selfAvatarEl = container.querySelector('#wa-self-avatar');
  const selfIdEl = container.querySelector('#wa-self-id');
  const netPillEl = container.querySelector('#wa-net-pill');
  const authBannerEl = container.querySelector('#wa-auth-banner');
  const chatListEl = container.querySelector('#wa-chat-list');
  const chatHeaderEl = container.querySelector('#wa-chat-header');
  const feedEl = container.querySelector('#wa-feed');
  const replyBannerEl = container.querySelector('#wa-reply-banner');
  const attachBannerEl = container.querySelector('#wa-attach-banner');
  const emojiTrayEl = container.querySelector('#wa-emoji-tray');
  const attachMenuEl = container.querySelector('#wa-attach-menu');
  const composerEl = container.querySelector('#wa-composer');
  const inputEl = container.querySelector('#wa-input');
  const sendBtnEl = container.querySelector('#wa-send-btn');
  const syncBtnEl = container.querySelector('#wa-sync-btn');
  const statusStripEl = container.querySelector('#wa-status-strip');
  const unreadBadgeEl = container.querySelector('#wa-unread-badge');
  const inChatBarEl = container.querySelector('#wa-inchat-search-bar');
  const inChatInputEl = container.querySelector('#wa-inchat-q');

  emojiTrayEl.innerHTML = QUICK_EMOJIS.map(
    (e) => `<button type="button" class="wa-emoji-pick" data-emoji="${e}">${e}</button>`
  ).join('');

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

  function renderIdentityHeader() {
    const gAcc = sysState.googleAccount?.signedIn ? sysState.googleAccount : null;
    const zMail = sysState.zenithMailAccount;
    const canGoogle = sysState.canUseGoogleAuth();
    const userName = gAcc?.displayName || sysState.prefs.userName || 'Zenith User';
    selfAvatarEl.textContent = initialsFor(userName);
    selfAvatarEl.style.background = gAcc ? '#00a884' : '#64748b';

    if (!gAcc) {
      netPillEl.textContent = 'Offline';
      netPillEl.classList.remove('online');
      selfIdEl.textContent = 'Sign in to chat online';
      authBannerEl.innerHTML = `
        <div class="wa-auth-card">
          <div style="font-size:12px;line-height:1.4;">
            <strong>Connect WhatsApp to Zenith OS</strong><br/>
            Sign in with your Google ID to claim your <span class="mono">@zenithos</span> ID and message other Zenith OS users live.
          </div>
          ${canGoogle ? '<button type="button" class="btn btn-primary" id="wa-signin-btn" style="background:#00a884;border:none;width:100%;margin-top:7px;font-size:12px;">Sign in with Google</button>' : ''}
        </div>
      `;
      authBannerEl.querySelector('#wa-signin-btn')?.addEventListener('click', () => {
        sysState.switchGoogleAccount();
      });
      return;
    }

    netPillEl.textContent = 'Online';
    netPillEl.classList.add('online');
    selfIdEl.textContent = zMail?.address || 'Provisioning @zenithos ID…';
    authBannerEl.innerHTML = '';
  }

  async function promptManageUserId() {
    if (!sysState.googleAccount?.signedIn) {
      sysState.switchGoogleAccount();
      return;
    }
    const currentAddr = sysState.zenithMailAccount?.address || '';
    const currentHandle = sysState.zenithMailAccount?.zenithId || '';
    const nextRaw = await dialogService.prompt({
      title: 'Your Zenith WhatsApp & Mail ID',
      message: `Current ID: ${currentAddr || '(unassigned)'}\nEnter a unique handle (3–32 lowercase letters, digits, "-" or "_") to claim or customize your @zenithos ID (leave unchanged to copy current ID).`,
      defaultValue: currentHandle,
      placeholder: 'e.g. alex_dev',
      confirmLabel: 'Save & Copy ID',
    });
    if (!nextRaw || !nextRaw.trim()) return;
    const clean = normalizeZenithHandle(nextRaw.trim());
    if (clean === currentHandle && currentAddr) {
      await copyTextEverywhere(currentAddr, 'WhatsApp');
      sysState.showToast('Zenith ID Copied', `Copied ${currentAddr} to clipboard.`);
      return;
    }
    try {
      const updated = await sysState.claimZenithUserId(clean);
      renderIdentityHeader();
      if (updated?.address) await copyTextEverywhere(updated.address, 'WhatsApp');
      sysState.showToast('Zenith ID Updated', `Your address is now ${updated?.address || formatZenithAddress(clean)}.`);
      render();
    } catch (err) {
      sysState.showToast('Cannot Claim ID', err?.message || 'Try a different handle.');
    }
  }

  function ensureConversationEntry({ peerHandle = '', peerName = '', peerAddress = '' }) {
    const cleanHandle = normalizeZenithHandle(peerHandle || peerAddress || peerName);
    const key = cleanHandle || String(peerName || 'unknown').trim().toLowerCase();
    if (!key) return null;
    const addr = cleanHandle ? formatZenithAddress(cleanHandle) : (peerAddress || `${key}@zenithos`);
    const name = peerName || cleanHandle || key;
    const existingManual = manualChats.find((c) => c.peerKey === key);
    if (existingManual) {
      if (peerName && existingManual.peerName === existingManual.peerKey) existingManual.peerName = peerName;
      return existingManual;
    }
    const entry = { peerKey: key, peerHandle: cleanHandle, peerName: name, peerAddress: addr };
    manualChats.unshift(entry);
    return entry;
  }

  function openConversation(peerKey, { focusInput = true } = {}) {
    activePeerKey = peerKey;
    mobileShowChat = true;
    replyingTo = null;
    attachMenuOpen = false;
    emojiOpen = false;
    markConversationRead(peerKey);
    render();
    if (focusInput) {
      setTimeout(() => inputEl?.focus(), 20);
    }
  }

  async function openNewChatModal() {
    if (!sysState.googleAccount?.signedIn) {
      sysState.showToast('Sign In Required', 'Sign in with Google to start live WhatsApp chats with other Zenith OS users.');
      return;
    }
    const myAddr = sysState.zenithMailAccount?.address || '';
    const overlay = document.createElement('div');
    overlay.className = 'overlay-backdrop aether-confirm-backdrop';
    overlay.style.zIndex = '4200';
    overlay.innerHTML = `
      <div class="glass-panel confirm-modal liquid-glass" style="max-width:460px;width:92vw;max-height:78vh;display:flex;flex-direction:column;gap:10px;padding:18px;">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
          <div>
            <h3 style="margin:0;font-size:15.5px;">New WhatsApp Chat</h3>
            <div style="font-size:11px;color:var(--text-secondary);">Your ID: <span class="mono">${escapeHtml(myAddr || 'Provisioning…')}</span></div>
          </div>
          <button type="button" class="btn btn-secondary" id="wadir-close" style="min-height:28px;padding:3px 10px;">Close</button>
        </div>
        <form id="wadir-direct-form" style="display:flex;gap:6px;">
          <input class="app-input" id="wadir-direct-input" placeholder="Enter Zenith ID (e.g. alex_dev@zenithos)..." style="flex:1;" />
          <button type="submit" class="btn btn-primary" style="background:#00a884;border:none;">Chat</button>
        </form>
        <input class="app-input" id="wadir-search" placeholder="Search Zenith OS User Directory..." />
        <div class="app-scroll" id="wadir-list" style="flex:1;min-height:140px;max-height:330px;display:flex;flex-direction:column;gap:6px;">
          <div style="padding:18px;text-align:center;color:var(--text-secondary);font-size:12px;">Loading Zenith OS users…</div>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    const listWrap = overlay.querySelector('#wadir-list');
    const searchIn = overlay.querySelector('#wadir-search');
    const directForm = overlay.querySelector('#wadir-direct-form');
    const directIn = overlay.querySelector('#wadir-direct-input');
    const close = () => overlay.remove();

    overlay.querySelector('#wadir-close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) close();
    });

    directForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      const raw = directIn.value.trim();
      const clean = normalizeZenithHandle(raw);
      if (!clean) return;
      try {
        const found = await cloudTransport.mailLookupUser(clean);
        if (!found) {
          sysState.showToast('User Not Found', `No registered Zenith OS account matches "${clean}@zenithos".`);
          return;
        }
        const entry = ensureConversationEntry({
          peerHandle: found.zenithId || clean,
          peerName: found.displayName || clean,
          peerAddress: found.address || formatZenithAddress(clean),
        });
        close();
        if (entry) openConversation(entry.peerKey);
      } catch (err) {
        sysState.showToast('Lookup Error', err?.message || 'Unable to verify Zenith ID.');
      }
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
          <button type="button" class="settings-row wadir-pick" data-idx="${idx}" style="width:100%;text-align:left;padding:8px 10px;border-radius:10px;border:1px solid var(--divider);background:var(--surface-input);cursor:pointer;justify-content:space-between;gap:10px;">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <div class="wa-chat-avatar" style="width:34px;height:34px;font-size:12px;background:${avatarColorFor(u.zenithId)};">${escapeHtml(initialsFor(u.displayName || u.zenithId))}</div>
              <div style="min-width:0;">
                <div style="font-weight:700;font-size:12.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(u.displayName || u.zenithId)}</div>
                <div class="mono" style="font-size:11px;color:#00a884;">${escapeHtml(u.address || formatZenithAddress(u.zenithId))}</div>
              </div>
            </div>
            <span class="btn btn-primary" style="background:#00a884;border:none;min-height:24px;padding:2px 10px;font-size:11px;">Chat</span>
          </button>`
        )
        .join('');
      listWrap.querySelectorAll('.wadir-pick').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = filtered[Number(btn.dataset.idx)];
          if (!picked) return;
          const entry = ensureConversationEntry({
            peerHandle: picked.zenithId,
            peerName: picked.displayName || picked.zenithId,
            peerAddress: picked.address || formatZenithAddress(picked.zenithId),
          });
          close();
          if (entry) openConversation(entry.peerKey);
        });
      });
    };
    searchIn.addEventListener('input', renderDir);
    renderDir();
  }

  async function ingestCloudItems(inboxItems = [], sentItems = null) {
    const existingAll = await dbGetAll(STORES.WHATSAPP);
    const localNonCloud = existingAll.filter((m) => !m.cloudId);
    const prevById = new Map(existingAll.map((m) => [m.id, m]));
    const uid = sysState.googleAccount?.uid || '';

    const mappedInbox = (inboxItems || []).map((r) => mapCloudRecordToWhatsApp(r, 'inbox')).filter(Boolean);
    let mappedSent;
    if (Array.isArray(sentItems)) {
      mappedSent = sentItems.map((r) => mapCloudRecordToWhatsApp(r, 'sent')).filter(Boolean);
    } else {
      mappedSent = existingAll.filter((m) => m.cloudType === 'sent' && (!uid || m.ownerUid === uid));
    }

    const incomingIds = new Set([...mappedInbox.map((x) => x.id), ...mappedSent.map((x) => x.id)]);
    for (const old of existingAll) {
      if (!old.cloudId) continue;
      if (uid && old.ownerUid && old.ownerUid !== uid) {
        await dbDelete(STORES.WHATSAPP, old.id);
        continue;
      }
      if (!incomingIds.has(old.id)) {
        if (old.cloudType === 'inbox' || Array.isArray(sentItems)) {
          await dbDelete(STORES.WHATSAPP, old.id);
        }
      }
    }

    for (const item of [...mappedInbox, ...mappedSent]) {
      await dbPut(STORES.WHATSAPP, item);
      if (
        initialInboxSnapshotSeen &&
        item.cloudType === 'inbox' &&
        !item.read &&
        item.folder !== 'trash' &&
        !prevById.has(item.id) &&
        !notifiedCloudIds.has(item.cloudId)
      ) {
        notifiedCloudIds.add(item.cloudId);
        sysState.pushNotification('WhatsApp', `${item.peerName}: ${item.body || item.attachmentName || 'Attachment'}`, {
          appId: 'whatsapp',
          context: { peerHandle: item.peerHandle, waMessageId: item.id },
        });
      }
    }
    initialInboxSnapshotSeen = true;
    messages = [...localNonCloud, ...mappedInbox, ...mappedSent].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    if (activePeerKey && container.isConnected) {
      markConversationRead(activePeerKey);
    }
    if (container.isConnected) render();
  }

  async function syncCloudWhatsApp({ showFeedback = false } = {}) {
    if (!sysState.googleAccount?.signedIn) {
      setStatusError('');
      return;
    }
    if (syncingCloud) return;
    syncingCloud = true;
    if (syncBtnEl) {
      syncBtnEl.disabled = true;
      syncBtnEl.classList.add('spinning');
    }
    try {
      await sysState.ensureZenithMailAccount();
      renderIdentityHeader();
      const res = await cloudTransport.mailFetchMailboxes();
      setStatusError('');
      await ingestCloudItems(res?.inbox || [], res?.sent || []);
      if (showFeedback) {
        sysState.showToast('WhatsApp Synced', 'All conversations updated from Zenith Cloud.');
      }
    } catch (err) {
      setStatusError(err?.message || 'Unable to sync WhatsApp right now.');
    } finally {
      syncingCloud = false;
      if (syncBtnEl) {
        syncBtnEl.disabled = false;
        syncBtnEl.classList.remove('spinning');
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
      (err) => setStatusError(err || 'WhatsApp live sync paused.')
    );
  }

  async function persistMessagePatch(msg, patch) {
    Object.assign(msg, patch);
    await dbPut(STORES.WHATSAPP, msg);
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

  async function markConversationRead(peerKey) {
    if (!peerKey) return;
    const unreadMsgs = messages.filter(
      (m) => m.peerKey === peerKey && m.folder !== 'trash' && m.direction === 'in' && !m.read
    );
    if (!unreadMsgs.length) return;
    for (const msg of unreadMsgs) {
      if (autoMarkingRead.has(msg.id)) continue;
      autoMarkingRead.add(msg.id);
      persistMessagePatch(msg, { read: true }).finally(() => {
        autoMarkingRead.delete(msg.id);
        if (container.isConnected) renderSidebarOnly();
      });
    }
  }

  async function deleteSingleMessage(msg) {
    await dbDelete(STORES.WHATSAPP, msg.id);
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
    render();
  }

  async function clearConversation(peerKey) {
    const list = messages.filter((m) => m.peerKey === peerKey && m.folder !== 'trash');
    for (const m of list) {
      await persistMessagePatch(m, { folder: 'trash' });
    }
    manualChats = manualChats.filter((c) => c.peerKey !== peerKey);
    if (activePeerKey === peerKey) activePeerKey = null;
    mobileShowChat = false;
    render();
  }

  function getConversations() {
    const map = new Map();
    for (const mc of manualChats) {
      map.set(mc.peerKey, {
        peerKey: mc.peerKey,
        peerHandle: mc.peerHandle,
        peerName: mc.peerName,
        peerAddress: mc.peerAddress,
        msgs: [],
        unreadCount: 0,
        starredCount: 0,
        lastMsg: null,
        lastAt: 0,
      });
    }
    for (const m of messages) {
      if (m.folder === 'trash') continue;
      const key = m.peerKey || normalizeZenithHandle(m.peerAddress || m.peerName) || 'unknown';
      if (!map.has(key)) {
        map.set(key, {
          peerKey: key,
          peerHandle: m.peerHandle || key,
          peerName: m.peerName || key,
          peerAddress: m.peerAddress || formatZenithAddress(m.peerHandle || key),
          msgs: [],
          unreadCount: 0,
          starredCount: 0,
          lastMsg: null,
          lastAt: 0,
        });
      }
      const conv = map.get(key);
      if (m.peerName && conv.peerName === conv.peerKey) conv.peerName = m.peerName;
      conv.msgs.push(m);
      if (m.direction === 'in' && !m.read) conv.unreadCount += 1;
      if (m.starred) conv.starredCount += 1;
      if ((m.createdAt || 0) >= conv.lastAt) {
        conv.lastAt = m.createdAt || 0;
        conv.lastMsg = m;
      }
    }
    const q = searchQuery.trim().toLowerCase();
    return Array.from(map.values())
      .filter((c) => {
        if (chatFilter === 'unread' && c.unreadCount === 0) return false;
        if (chatFilter === 'starred' && c.starredCount === 0) return false;
        if (!q) return true;
        return (
          c.peerName.toLowerCase().includes(q) ||
          c.peerAddress.toLowerCase().includes(q) ||
          c.msgs.some((m) => (m.body || '').toLowerCase().includes(q))
        );
      })
      .sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0));
  }

  function renderSidebarOnly() {
    renderIdentityHeader();
    const convs = getConversations();
    const totalUnread = messages.filter((m) => m.folder !== 'trash' && m.direction === 'in' && !m.read).length;
    unreadBadgeEl.textContent = totalUnread > 0 ? `(${totalUnread})` : '';
    winObj.setTitle(`WhatsApp${totalUnread > 0 ? ` (${totalUnread})` : ''}`);

    container.querySelectorAll('[data-waf]').forEach((b) =>
      b.classList.toggle('active', b.dataset.waf === chatFilter)
    );

    if (convs.length === 0) {
      chatListEl.innerHTML = `
        <div style="padding:20px 12px;text-align:center;color:var(--text-secondary);font-size:12px;line-height:1.5;">
          No chats found.<br/>Click <strong>+</strong> above to browse Zenith OS users and start a conversation.
        </div>
      `;
      return;
    }

    chatListEl.innerHTML = convs
      .map((c) => {
        const last = c.lastMsg;
        const previewText = last
          ? `${last.direction === 'out' ? `<span class="wa-tick ${last.read ? 'read' : ''}">✓✓</span> ` : ''}${escapeHtml((last.body || last.attachmentName || 'Attachment').replace(/\s+/g, ' ').slice(0, 44))}`
          : 'New conversation · Say hi!';
        const timeStr = last?.createdAt ? formatChatTime(last.createdAt) : '';
        return `
          <button type="button" class="wa-chat-row ${c.peerKey === activePeerKey ? 'active' : ''}" data-peer="${escapeHtml(c.peerKey)}">
            <div class="wa-chat-avatar" style="background:${avatarColorFor(c.peerKey)};">${escapeHtml(initialsFor(c.peerName))}</div>
            <div class="wa-chat-meta">
              <div class="wa-chat-top">
                <span class="wa-chat-name">${escapeHtml(c.peerName)}</span>
                <span class="wa-chat-time ${c.unreadCount > 0 ? 'unread' : ''}">${escapeHtml(timeStr)}</span>
              </div>
              <div class="wa-chat-bottom">
                <span class="wa-chat-preview">${previewText}</span>
                ${c.unreadCount > 0 ? `<span class="wa-unread-pill">${c.unreadCount}</span>` : ''}
              </div>
            </div>
          </button>
        `;
      })
      .join('');

    chatListEl.querySelectorAll('.wa-chat-row').forEach((row) => {
      row.addEventListener('click', () => openConversation(row.dataset.peer));
    });
  }

  function renderBannersAndOverlays() {
    if (replyingTo) {
      replyBannerEl.classList.remove('hidden');
      replyBannerEl.innerHTML = `
        <div class="wa-reply-quote-box" style="flex:1;min-width:0;">
          <div style="font-weight:700;font-size:11.5px;color:#00a884;">Replying to ${escapeHtml(replyingTo.senderName)}</div>
          <div style="font-size:12px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(replyingTo.body || 'Attachment')}</div>
        </div>
        <button type="button" class="wa-icon-btn" id="wa-cancel-reply" title="Cancel Reply">✕</button>
      `;
      replyBannerEl.querySelector('#wa-cancel-reply')?.addEventListener('click', () => {
        replyingTo = null;
        renderBannersAndOverlays();
      });
    } else {
      replyBannerEl.classList.add('hidden');
      replyBannerEl.innerHTML = '';
    }

    if (pendingAttachment) {
      attachBannerEl.classList.remove('hidden');
      attachBannerEl.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;">
          ${pendingAttachment.previewDataUrl ? `<img src="${escapeHtml(pendingAttachment.previewDataUrl)}" alt="Preview" style="width:36px;height:36px;object-fit:cover;border-radius:6px;" />` : '<span>📎</span>'}
          <div style="min-width:0;">
            <div style="font-weight:700;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(pendingAttachment.name)}</div>
            <div style="font-size:11px;color:var(--text-secondary);">${escapeHtml(pendingAttachment.mime || 'Zenith Drive Attachment')}</div>
          </div>
        </div>
        <button type="button" class="wa-icon-btn" id="wa-cancel-attach" title="Remove Attachment">✕</button>
      `;
      attachBannerEl.querySelector('#wa-cancel-attach')?.addEventListener('click', () => {
        pendingAttachment = null;
        renderBannersAndOverlays();
      });
    } else {
      attachBannerEl.classList.add('hidden');
      attachBannerEl.innerHTML = '';
    }

    attachMenuEl.classList.toggle('hidden', !attachMenuOpen);
    emojiTrayEl.classList.toggle('hidden', !emojiOpen);
  }

  function render() {
    shellEl.classList.toggle('wa-mobile-chat-open', Boolean(mobileShowChat && activePeerKey));
    renderSidebarOnly();

    const allConvs = getConversations();
    let activeConv = allConvs.find((c) => c.peerKey === activePeerKey);
    if (!activeConv && activePeerKey) {
      const fallback = manualChats.find((c) => c.peerKey === activePeerKey);
      if (fallback) activeConv = { ...fallback, msgs: [], unreadCount: 0, starredCount: 0 };
    }
    if (!activeConv && allConvs.length > 0 && !activePeerKey) {
      activeConv = allConvs[0];
      activePeerKey = activeConv.peerKey;
    }

    if (!activeConv) {
      chatHeaderEl.innerHTML = `<div style="font-weight:700;font-size:14px;">WhatsApp for Zenith OS</div>`;
      inChatBarEl.classList.add('hidden');
      composerEl.classList.add('hidden');
      feedEl.innerHTML = `
        <div class="wa-empty-stage">
          <div class="wa-empty-card">
            <div style="font-size:38px;margin-bottom:8px;">💬</div>
            <h2 style="margin:0 0 6px;font-size:18px;">WhatsApp for Zenith OS</h2>
            <p style="margin:0 0 14px;font-size:13px;color:var(--text-secondary);line-height:1.5;">
              Real-time messaging with Google-signed-in <span class="mono">@zenithos</span> users across Web and Android.
            </p>
            <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;">
              <button type="button" class="btn btn-primary" id="wa-empty-new" style="background:#00a884;border:none;">+ New Chat</button>
              ${!sysState.googleAccount?.signedIn && sysState.canUseGoogleAuth() ? '<button type="button" class="btn btn-secondary" id="wa-empty-signin">Sign in with Google</button>' : ''}
            </div>
          </div>
        </div>
      `;
      feedEl.querySelector('#wa-empty-new')?.addEventListener('click', openNewChatModal);
      feedEl.querySelector('#wa-empty-signin')?.addEventListener('click', () => sysState.switchGoogleAccount());
      renderBannersAndOverlays();
      return;
    }

    composerEl.classList.remove('hidden');
    inChatBarEl.classList.toggle('hidden', !inChatSearchOpen);

    chatHeaderEl.innerHTML = `
      <div style="display:flex;align-items:center;gap:9px;min-width:0;flex:1;">
        <button type="button" class="wa-icon-btn wa-back-btn" id="wa-back-btn" title="All Chats">←</button>
        <div class="wa-chat-avatar" style="width:36px;height:36px;font-size:13px;background:${avatarColorFor(activeConv.peerKey)};">${escapeHtml(initialsFor(activeConv.peerName))}</div>
        <div style="min-width:0;">
          <div style="font-weight:700;font-size:13.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(activeConv.peerName)}</div>
          <div class="mono" style="font-size:11px;color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(activeConv.peerAddress)}</div>
        </div>
      </div>
      <div style="display:flex;gap:4px;align-items:center;flex-wrap:wrap;">
        <button type="button" class="wa-icon-btn" id="wa-inchat-btn" title="Search in Chat">🔍</button>
        <button type="button" class="wa-icon-btn" id="wa-save-contact-btn" title="Save to Contacts">👤</button>
        <button type="button" class="wa-icon-btn" id="wa-open-mail-btn" title="Email in Mail">✉</button>
        <button type="button" class="wa-icon-btn" id="wa-handoff-btn" title="Send To...">↗</button>
        <button type="button" class="wa-icon-btn" id="wa-clear-chat-btn" title="Clear / Delete Chat" style="color:#ff453a;">🗑</button>
      </div>
    `;

    chatHeaderEl.querySelector('#wa-back-btn')?.addEventListener('click', () => {
      mobileShowChat = false;
      render();
    });
    chatHeaderEl.querySelector('#wa-inchat-btn')?.addEventListener('click', () => {
      inChatSearchOpen = !inChatSearchOpen;
      if (!inChatSearchOpen) inChatQuery = '';
      render();
      if (inChatSearchOpen) inChatInputEl?.focus();
    });
    chatHeaderEl.querySelector('#wa-save-contact-btn')?.addEventListener('click', async () => {
      const c = {
        id: `cnt_${Date.now().toString(36)}`,
        name: activeConv.peerName,
        email: activeConv.peerAddress,
        phone: '',
        company: 'Zenith WhatsApp',
        notes: `Zenith User ID: ${activeConv.peerAddress}`,
        updatedAt: Date.now(),
      };
      await dbPut(STORES.CONTACTS, c);
      bus.emit('contacts:changed');
      sysState.showToast('Contact Saved', `Added ${activeConv.peerName} (${activeConv.peerAddress}) to Contacts.`);
    });
    chatHeaderEl.querySelector('#wa-open-mail-btn')?.addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'mail', context: { composeTo: activeConv.peerAddress } });
    });
    chatHeaderEl.querySelector('#wa-handoff-btn')?.addEventListener('click', () => {
      const transcript = activeConv.msgs
        .map((m) => `[${formatChatTime(m.createdAt)}] ${m.direction === 'out' ? 'You' : activeConv.peerName}: ${m.body}`)
        .join('\n');
      openHandoffSheet({
        sourceApp: 'whatsapp',
        title: `WhatsApp Chat: ${activeConv.peerName}`,
        text: transcript,
      });
    });
    chatHeaderEl.querySelector('#wa-clear-chat-btn')?.addEventListener('click', async () => {
      const ok = await dialogService.confirm({
        title: 'Clear Conversation?',
        message: `Move messages in this chat with ${activeConv.peerName} to Trash?`,
        confirmLabel: 'Clear Chat',
        danger: true,
      });
      if (ok) await clearConversation(activeConv.peerKey);
    });

    const q = inChatQuery.trim().toLowerCase();
    const visibleMsgs = (activeConv.msgs || []).filter((m) => {
      if (chatFilter === 'starred' && !m.starred) return false;
      if (!q) return true;
      return (m.body || '').toLowerCase().includes(q) || (m.attachmentName || '').toLowerCase().includes(q);
    });

    if (visibleMsgs.length === 0) {
      feedEl.innerHTML = `
        <div class="wa-empty-stage">
          <div class="wa-date-chip">${activeConv.peerHandle === 'welcome' ? 'System Welcome' : 'End-to-End Zenith Net'}</div>
          <div style="font-size:12.5px;color:var(--text-secondary);background:var(--glass-bg-elevated);padding:10px 14px;border-radius:12px;max-width:340px;text-align:center;">
            ${q ? 'No matching messages in this chat.' : `Say hello to <strong>${escapeHtml(activeConv.peerName)}</strong> (${escapeHtml(activeConv.peerAddress)}) below!`}
          </div>
        </div>
      `;
    } else {
      let lastDay = '';
      const htmlParts = [];
      for (const m of visibleMsgs) {
        const day = formatChatDayLabel(m.createdAt || Date.now());
        if (day !== lastDay) {
          lastDay = day;
          htmlParts.push(`<div class="wa-date-row"><span class="wa-date-chip">${escapeHtml(day)}</span></div>`);
        }
        const meta = m.meta || parseWaMeta(m.attachmentJson);
        const isOut = m.direction === 'out';
        const replyBlock = meta.replyText
          ? `<div class="wa-bubble-quote">
               <div class="wa-bubble-quote-author">${escapeHtml(meta.replyAuthor || 'Message')}</div>
               <div class="wa-bubble-quote-text">${escapeHtml(String(meta.replyText).slice(0, 90))}</div>
             </div>`
          : '';
        const imageBlock = meta.mediaDataUrl
          ? `<div class="wa-bubble-media"><img src="${escapeHtml(meta.mediaDataUrl)}" alt="${escapeHtml(m.attachmentName || 'Photo')}" /></div>`
          : '';
        const fileBlock =
          m.attachmentName && !meta.mediaDataUrl
            ? `<div class="wa-bubble-file">📎 <span>${escapeHtml(m.attachmentName)}</span></div>`
            : '';

        htmlParts.push(`
          <div class="wa-bubble-row ${isOut ? 'out' : 'in'}" data-msgid="${escapeHtml(m.id)}">
            <div class="wa-bubble ${isOut ? 'out' : 'in'}">
              ${replyBlock}
              ${imageBlock}
              ${fileBlock}
              ${m.body ? `<div class="wa-bubble-text">${escapeHtml(m.body)}</div>` : ''}
              <div class="wa-bubble-meta">
                ${m.starred ? '<span class="wa-star-flag" title="Starred">★</span>' : ''}
                <span>${escapeHtml(formatChatTime(m.createdAt))}</span>
                ${isOut ? `<span class="wa-tick ${m.read ? 'read' : ''}" title="${m.cloudId ? 'Delivered' : 'Saved locally'}">✓✓</span>` : ''}
              </div>
              <div class="wa-bubble-actions">
                <button type="button" class="wa-act-btn" data-act="reply" title="Reply">↩</button>
                <button type="button" class="wa-act-btn" data-act="star" title="${m.starred ? 'Unstar' : 'Star'}">${m.starred ? '★' : '☆'}</button>
                <button type="button" class="wa-act-btn" data-act="copy" title="Copy">📋</button>
                <button type="button" class="wa-act-btn" data-act="note" title="Save to Notes">📝</button>
                <button type="button" class="wa-act-btn" data-act="del" title="Delete">🗑</button>
              </div>
            </div>
          </div>
        `);
      }
      feedEl.innerHTML = htmlParts.join('');
      feedEl.scrollTop = feedEl.scrollHeight;

      feedEl.querySelectorAll('.wa-act-btn').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const row = btn.closest('.wa-bubble-row');
          const msg = messages.find((x) => x.id === row?.dataset.msgid);
          if (!msg) return;
          const act = btn.dataset.act;
          if (act === 'reply') {
            replyingTo = {
              id: msg.id,
              senderName: msg.direction === 'out' ? 'You' : activeConv.peerName,
              body: msg.body || msg.attachmentName || 'Attachment',
            };
            renderBannersAndOverlays();
            inputEl?.focus();
          } else if (act === 'star') {
            await persistMessagePatch(msg, { starred: !msg.starred });
            render();
          } else if (act === 'copy') {
            await copyTextEverywhere(msg.body || msg.attachmentName || '', 'WhatsApp');
            sysState.showToast('Copied', 'Message copied to clipboard.');
          } else if (act === 'note') {
            bus.emit('app:launch', {
              appId: 'notes',
              context: {
                createNote: {
                  folder: 'WhatsApp Archive',
                  title: `Chat with ${activeConv.peerName}`,
                  body: `[${formatChatTime(msg.createdAt)}] ${msg.direction === 'out' ? 'You' : activeConv.peerName}: ${msg.body}`,
                },
              },
            });
          } else if (act === 'del') {
            await deleteSingleMessage(msg);
          }
        });
      });
    }

    renderBannersAndOverlays();
  }

  async function sendCurrentMessage() {
    if (sendingNow) return;
    const text = (inputEl?.value || '').trim();
    if (!text && !pendingAttachment) return;
    if (!activePeerKey) {
      await openNewChatModal();
      return;
    }
    if (!sysState.googleAccount?.signedIn) {
      setStatusError('Sign in with Google first (sidebar button) to send live WhatsApp messages across Zenith OS.');
      return;
    }

    const convs = getConversations();
    const activeConv =
      convs.find((c) => c.peerKey === activePeerKey) ||
      manualChats.find((c) => c.peerKey === activePeerKey);
    const targetHandle = normalizeZenithHandle(activeConv?.peerHandle || activeConv?.peerAddress || activePeerKey);
    if (!targetHandle || targetHandle === 'welcome') {
      setStatusError('Select or start a chat with a registered @zenithos user (click "+").');
      return;
    }

    sendingNow = true;
    sendBtnEl.disabled = true;
    const metaPayload = {};
    if (replyingTo) {
      metaPayload.replyToId = replyingTo.id;
      metaPayload.replyAuthor = replyingTo.senderName;
      metaPayload.replyText = String(replyingTo.body || '').slice(0, 180);
    }
    if (pendingAttachment?.previewDataUrl && pendingAttachment.previewDataUrl.length <= 210000) {
      metaPayload.mediaDataUrl = pendingAttachment.previewDataUrl;
    }
    if (pendingAttachment?.name) {
      metaPayload.fileName = pendingAttachment.name;
    }
    const attachmentName = pendingAttachment?.name ? String(pendingAttachment.name).slice(0, 160) : '';
    const attachmentJson = Object.keys(metaPayload).length > 0 ? JSON.stringify(metaPayload).slice(0, 245000) : '';
    const msgId = `wa_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

    const finalBody =
      text ||
      (pendingAttachment?.content
        ? pendingAttachment.content.slice(0, 12000)
        : `Shared attachment: ${attachmentName || 'File'}`);

    try {
      const sentCloud = await cloudTransport.mailSendMessage({
        messageId: msgId,
        to: targetHandle,
        subject: WHATSAPP_WIRE_SUBJECT,
        body: finalBody,
        attachmentName,
        attachmentJson,
      });
      const localSent = mapCloudRecordToWhatsApp(
        sentCloud || {
          messageId: msgId,
          senderZenithId: sysState.zenithMailAccount?.zenithId || 'me',
          senderName: sysState.prefs.userName || 'You',
          recipientZenithId: targetHandle,
          recipientName: activeConv?.peerName || targetHandle,
          subject: WHATSAPP_WIRE_SUBJECT,
          body: finalBody,
          attachmentName,
          attachmentJson,
          folder: 'sent',
          read: true,
          starred: false,
          createdAt: Date.now(),
        },
        'sent'
      );
      if (localSent) {
        await dbPut(STORES.WHATSAPP, localSent);
        messages = [...messages.filter((x) => x.id !== localSent.id), localSent].sort(
          (a, b) => (a.createdAt || 0) - (b.createdAt || 0)
        );
      }
      inputEl.value = '';
      draftText = '';
      pendingAttachment = null;
      replyingTo = null;
      attachMenuOpen = false;
      emojiOpen = false;
      setStatusError('');
      render();
      inputEl?.focus();
    } catch (err) {
      setStatusError(err?.message || 'Failed to deliver WhatsApp message.');
    } finally {
      sendingNow = false;
      sendBtnEl.disabled = false;
    }
  }

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.attachNodeId) {
      const f = await vfs.getNode(ctx.attachNodeId);
      if (f) {
        const isImg = String(f.mime || '').startsWith('image/');
        const dataUrl = isImg && typeof f.content === 'string' && f.content.startsWith('data:') && f.content.length <= 210000
          ? f.content
          : '';
        pendingAttachment = {
          name: f.name,
          mime: f.mime || 'file',
          previewDataUrl: dataUrl,
          content: !isImg && typeof f.content === 'string' && !f.content.startsWith('data:') ? f.content : '',
        };
      }
    }
    const targetPeer = ctx.peerHandle || ctx.composeTo || ctx.recipient;
    if (targetPeer) {
      const cleanHandle = normalizeZenithHandle(targetPeer);
      const entry = ensureConversationEntry({
        peerHandle: cleanHandle || targetPeer,
        peerName: ctx.peerName || cleanHandle || targetPeer,
        peerAddress: cleanHandle ? formatZenithAddress(cleanHandle) : targetPeer,
      });
      if (entry) {
        activePeerKey = entry.peerKey;
        mobileShowChat = true;
      }
    }
    if (ctx.waMessageId) {
      const msg = messages.find((x) => x.id === ctx.waMessageId);
      if (msg) {
        activePeerKey = msg.peerKey;
        mobileShowChat = true;
      }
    }
    const prefill = ctx.composeBody ?? ctx.body ?? ctx.draftText ?? ctx.text;
    if (typeof prefill === 'string' && prefill) {
      draftText = prefill;
      if (inputEl) inputEl.value = prefill;
    }
    render();
  }

  async function load() {
    messages = (await dbGetAll(STORES.WHATSAPP)).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    renderIdentityHeader();
    if (!initialContextApplied && launchContext) {
      initialContextApplied = true;
      await applyContext(launchContext);
    } else {
      render();
    }
    if (sysState.googleAccount?.signedIn) {
      refreshInboxSubscription();
      syncCloudWhatsApp({ showFeedback: false });
    }
  }

  container.querySelector('#wa-new-chat-btn')?.addEventListener('click', openNewChatModal);
  syncBtnEl?.addEventListener('click', () => syncCloudWhatsApp({ showFeedback: true }));
  container.querySelector('#wa-id-btn')?.addEventListener('click', promptManageUserId);

  container.querySelector('#wa-search')?.addEventListener('input', (e) => {
    searchQuery = e.target.value;
    renderSidebarOnly();
  });

  container.querySelectorAll('[data-waf]').forEach((b) =>
    b.addEventListener('click', () => {
      chatFilter = b.dataset.waf;
      render();
    })
  );

  inChatInputEl?.addEventListener('input', (e) => {
    inChatQuery = e.target.value;
    render();
  });
  container.querySelector('#wa-inchat-close')?.addEventListener('click', () => {
    inChatSearchOpen = false;
    inChatQuery = '';
    render();
  });

  container.querySelector('#wa-attach-btn')?.addEventListener('click', () => {
    attachMenuOpen = !attachMenuOpen;
    emojiOpen = false;
    renderBannersAndOverlays();
  });
  container.querySelector('#wa-emoji-btn')?.addEventListener('click', () => {
    emojiOpen = !emojiOpen;
    attachMenuOpen = false;
    renderBannersAndOverlays();
  });
  emojiTrayEl.querySelectorAll('.wa-emoji-pick').forEach((btn) =>
    btn.addEventListener('click', () => {
      inputEl.value = `${inputEl.value}${btn.dataset.emoji}`;
      draftText = inputEl.value;
      emojiOpen = false;
      renderBannersAndOverlays();
      inputEl.focus();
    })
  );

  container.querySelector('#wa-att-photo')?.addEventListener('click', async () => {
    attachMenuOpen = false;
    renderBannersAndOverlays();
    const picked = await pickFromApp('photo', { title: 'Send Photo in WhatsApp' });
    if (!picked) return;
    pendingAttachment = {
      name: picked.title || 'Photo.png',
      mime: 'image/*',
      previewDataUrl: typeof picked.src === 'string' && picked.src.length <= 210000 ? picked.src : '',
    };
    renderBannersAndOverlays();
  });
  container.querySelector('#wa-att-file')?.addEventListener('click', async () => {
    attachMenuOpen = false;
    renderBannersAndOverlays();
    const f = await pickFromApp('file', { title: 'Attach Drive File in WhatsApp' });
    if (!f) return;
    const isImg = String(f.mime || '').startsWith('image/');
    pendingAttachment = {
      name: f.title || 'File',
      mime: f.mime || 'file',
      previewDataUrl: isImg && typeof f.content === 'string' && f.content.length <= 210000 ? f.content : '',
      content: !isImg && typeof f.content === 'string' && !f.content.startsWith('data:') ? f.content : '',
    };
    renderBannersAndOverlays();
  });
  container.querySelector('#wa-att-note')?.addEventListener('click', async () => {
    attachMenuOpen = false;
    renderBannersAndOverlays();
    const n = await pickFromApp('note', { title: 'Insert Note into WhatsApp' });
    if (!n) return;
    const noteText = `*${n.title}*\n${n.body}`;
    inputEl.value = inputEl.value ? `${inputEl.value}\n\n${noteText}` : noteText;
    draftText = inputEl.value;
    inputEl.focus();
  });
  container.querySelector('#wa-att-clip')?.addEventListener('click', async () => {
    attachMenuOpen = false;
    renderBannersAndOverlays();
    const c = await pickFromApp('clipboard');
    if (!c) return;
    inputEl.value = inputEl.value ? `${inputEl.value}\n${c.text}` : c.text;
    draftText = inputEl.value;
    inputEl.focus();
  });

  inputEl?.addEventListener('input', () => {
    draftText = inputEl.value;
  });
  inputEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendCurrentMessage();
    }
  });
  sendBtnEl?.addEventListener('click', sendCurrentMessage);

  const offAuth = bus.on('google:auth-changed', (acct) => {
    renderIdentityHeader();
    if (acct?.signedIn) {
      refreshInboxSubscription();
      syncCloudWhatsApp({ showFeedback: false });
    } else {
      try { unsubInbox?.(); } catch {}
      unsubInbox = null;
      setStatusError('');
      load();
    }
  });
  const offId = bus.on('mail:identity-changed', () => {
    renderIdentityHeader();
  });

  load();
  const teardown = () => {
    try { unsubInbox?.(); } catch {}
    unsubInbox = null;
    try { offAuth?.(); } catch {}
    try { offId?.(); } catch {}
  };
  return {
    cleanup: teardown,
    onClose: teardown,
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => {
      const convs = getConversations();
      const active = convs.find((c) => c.peerKey === activePeerKey);
      const transcript = active
        ? active.msgs.map((m) => `${m.direction === 'out' ? 'You' : active.peerName}: ${m.body}`).join('\n')
        : '';
      return {
        sourceApp: 'whatsapp',
        title: active ? `WhatsApp: ${active.peerName}` : 'WhatsApp',
        text: transcript,
        composeTo: active?.peerAddress || '',
      };
    },
  };
}
