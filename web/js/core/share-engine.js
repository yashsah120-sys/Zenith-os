import { STORES, dbGetAll, dbPut, dbDelete } from './storage.js';
import { bus } from './events.js';
import { sysState } from './state.js';
import { vfs, ROOT_IDS } from './fs.js';
import { cloudTransport } from './cloud-transport.js';
import { syncEngine, sha256Hex } from './sync-engine.js';

export const SHARE_CHUNK_SIZE = 32768; // 32 KB default / BroadcastChannel chunks
export const WEBRTC_CHUNK_SIZE = 16384; // 16 KB safe SCTP message size for mobile WebView/browsers
export const RELAY_CHUNK_SIZE = 98304; // 96 KB (~131 KB base64 encrypted, under 300 KB rule cap)
const RELAY_UPLOAD_CONCURRENCY = 3;
const LOCAL_BC_NAME = 'zenith_share_local_v1';
const DEFAULT_INACTIVITY_TIMEOUT_MS = 60000;
const DEFAULT_ACK_TIMEOUT_MS = 90000;
const BC_LOOKUP_TIMEOUT_MS = 450;

const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export const SHARE_STATUS_LABELS = {
  ready: 'Ready',
  preparing: 'Preparing file',
  waiting: 'Waiting for receiver',
  offered: 'Waiting for receiver',
  connecting: 'Connecting',
  transferring: 'Transferring',
  paused: 'Paused',
  verifying: 'Verifying received file',
  completed: 'Completed',
  sent_to_share_target: 'Sent to share target',
  failed: 'Failed',
  cancelled: 'Cancelled',
  declined: 'Declined',
  expired: 'Expired',
};

export function formatShareStatus(status) {
  return SHARE_STATUS_LABELS[status] || String(status || 'Ready');
}

export function mapCloudShareStatus(status) {
  switch (status) {
    case 'ready':
    case 'preparing':
    case 'waiting':
      return 'waiting';
    case 'offered':
      return 'offered';
    case 'accepted':
      return 'accepted';
    case 'connecting':
    case 'transferring':
    case 'paused':
    case 'verifying':
      return 'transferring';
    case 'completed':
      return 'completed';
    case 'declined':
      return 'declined';
    case 'expired':
      return 'expired';
    case 'failed':
    case 'cancelled':
    default:
      return 'cancelled';
  }
}

export function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256BytesHex(uint8) {
  const Subtle = globalThis.crypto?.subtle;
  if (!Subtle) return sha256Hex(bytesToBase64(uint8));
  const buf = await Subtle.digest('SHA-256', uint8);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function deriveRelaySessionKey(sessionId, secret) {
  const Subtle = globalThis.crypto?.subtle;
  if (!Subtle) throw new Error('Web Crypto API unavailable for relay encryption.');
  const material = new TextEncoder().encode(`zenith-share-relay:${sessionId}:${secret}`);
  const hash = await Subtle.digest('SHA-256', material);
  return Subtle.importKey('raw', hash, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptRelayChunkBytes(key, chunkBytes) {
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await globalThis.crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, chunkBytes);
  return {
    iv: bytesToBase64(iv),
    cipher: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

export async function decryptRelayChunkBytes(key, ivB64, cipherB64) {
  const iv = base64ToBytes(ivB64);
  const cipher = base64ToBytes(cipherB64);
  const plainBuf = await globalThis.crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return new Uint8Array(plainBuf);
}

export function splitBytesIntoChunks(bytes, chunkSize = SHARE_CHUNK_SIZE) {
  const out = [];
  if (!bytes || bytes.length === 0) {
    out.push(new Uint8Array(0));
    return out;
  }
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    out.push(bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)));
  }
  return out;
}

export function concatByteChunks(chunks) {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export function parseSharePairingInput(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (text.startsWith('zenith-share://') || /^https?:\/\//i.test(text)) {
    try {
      const normalized = text.startsWith('zenith-share://')
        ? text.replace('zenith-share://', 'https://zenith.local/')
        : text;
      const u = new URL(normalized);
      const sessionId = (u.searchParams.get('s') || u.searchParams.get('share') || '').trim();
      const secret = (u.searchParams.get('k') || u.searchParams.get('code') || u.searchParams.get('secret') || '').trim();
      if (sessionId) return { sessionId, secret };
    } catch {}
  }
  if (text.includes(':')) {
    const [sessionId, secret = ''] = text.split(':');
    return { sessionId: sessionId.trim(), secret: secret.trim() };
  }
  return { sessionId: text, secret: '' };
}

function generateSessionCredentials() {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  const rnd = new Uint8Array(18);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(rnd);
  let sid = 'shr_';
  for (let i = 0; i < 10; i++) sid += chars[(rnd[i] || i) % chars.length];
  let sec = '';
  for (let i = 10; i < 18; i++) sec += chars[(rnd[i] || i) % chars.length].toUpperCase();
  return { sessionId: sid, secret: `${sec.slice(0, 4)}-${sec.slice(4, 8)}` };
}

function nodeContentToBytes(node) {
  const c = node?.content;
  if (c instanceof Uint8Array) return c;
  if (typeof c === 'string') {
    if (c.startsWith('data:') && c.includes(';base64,')) {
      try {
        return base64ToBytes(c.split(';base64,')[1]);
      } catch {}
    }
    return new TextEncoder().encode(c);
  }
  return new Uint8Array(0);
}

export function bytesToNodeStorageValue(bytes, mime = 'application/octet-stream', name = '') {
  const isText =
    /^text\/|json|javascript|xml|svg|markdown|csv|yaml/i.test(mime) ||
    /\.(txt|md|html|htm|css|js|mjs|json|csv|xml|svg|log|yaml|yml)$/i.test(name);
  if (isText) {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {}
  }
  return `data:${mime || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`;
}

export function formatTransportLabel(mode) {
  if (mode === 'webrtc') return 'Direct WebRTC P2P';
  if (mode === 'relay') return 'Encrypted Relay Fallback';
  if (mode === 'local-tab') return 'Same-Browser Channel';
  if (mode === 'web-share') return 'Browser Share Sheet';
  return 'Negotiating Transport';
}

function normalizeTimestampMs(raw) {
  if (!raw) return 0;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw?.toMillis === 'function') return raw.toMillis();
  if (typeof raw?.seconds === 'number') return raw.seconds * 1000;
  const parsed = Date.parse(String(raw));
  return Number.isFinite(parsed) ? parsed : 0;
}

const TERMINAL_STATUSES = new Set(['completed', 'sent_to_share_target', 'failed', 'cancelled', 'declined', 'expired']);

export class ShareEngine {
  constructor({ broadcastChannelFactory = null } = {}) {
    this.activeSessions = new Map();
    this.history = [];
    this.defaultTargetFolderId = ROOT_IDS.DOWNLOADS;
    this._bc = null;
    this._bcFactory = broadcastChannelFactory;
    this._bcSessions = new Map();
    this._pendingLookups = new Map();
    this._bcQueueBySession = new Map();
    this._instanceId = `inst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    this._inactivityTimeoutMs = DEFAULT_INACTIVITY_TIMEOUT_MS;
    this._ackTimeoutMs = DEFAULT_ACK_TIMEOUT_MS;
    this._unloadBound = false;
  }

  async init() {
    this.history = (await dbGetAll(STORES.SHARE_HISTORY).catch(() => [])).sort(
      (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
    );
    const factory = this._bcFactory || (typeof BroadcastChannel !== 'undefined' ? (name) => new BroadcastChannel(name) : null);
    if (factory && !this._bc) {
      try {
        this._bc = factory(LOCAL_BC_NAME);
        this._bc.onmessage = (ev) => this._handleBroadcastMessage(ev?.data ?? ev);
      } catch {}
    }
    if (!this._unloadBound && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      this._unloadBound = true;
      window.addEventListener('beforeunload', () => {
        this.cleanupIncompleteSessions();
      });
    }
  }

  cleanupIncompleteSessions() {
    for (const s of this.activeSessions.values()) {
      if (!TERMINAL_STATUSES.has(s.status)) {
        s.cancelled = true;
        s.status = 'cancelled';
        s.error = 'Window closed before transfer finished.';
        this._postBc({ type: 'cancel', sessionId: s.sessionId, reason: 'Sender closed window.' });
        this._cleanupSessionHandles(s);
      }
    }
  }

  _postBc(payload) {
    if (!this._bc) return;
    try {
      this._bc.postMessage({ ...payload, _origin: this._instanceId });
    } catch {}
  }

  getSessionsList() {
    return Array.from(this.activeSessions.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  getSessions() {
    return this.getSessionsList();
  }

  getHistory() {
    return this.history;
  }

  setDefaultTargetFolder(folderId) {
    if (folderId) this.defaultTargetFolderId = folderId;
  }

  async _recordHistory(entry) {
    const rec = {
      id: `shh_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
      direction: entry.direction || 'sent',
      peerName: entry.peerName || 'Unknown Device',
      transportMode: entry.transportMode || 'pending',
      transportLabel: formatTransportLabel(entry.transportMode),
      fileCount: entry.fileCount || 0,
      totalBytes: entry.totalBytes || 0,
      fileNames: (entry.fileNames || []).slice(0, 8),
      status: entry.status || 'completed',
      verified: Boolean(entry.verified),
      targetFolderName: entry.targetFolderName || '',
      createdAt: Date.now(),
    };
    await dbPut(STORES.SHARE_HISTORY, rec);
    const all = (await dbGetAll(STORES.SHARE_HISTORY)).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (all.length > 50) {
      for (const old of all.slice(50)) await dbDelete(STORES.SHARE_HISTORY, old.id);
    }
    this.history = all.slice(0, 50);
    bus.emit('share:changed');
    return rec;
  }

  async prepareItemsFromVfs(nodeIds = []) {
    const allNodes = await vfs.listAll();
    const byId = new Map(allNodes.map((n) => [n.id, n]));
    const collected = [];

    const walk = async (node, prefixPath = '') => {
      if (!node || node.parentId === ROOT_IDS.TRASH || node.id === ROOT_IDS.TRASH) return;
      const relPath = prefixPath ? `${prefixPath}/${node.name}` : node.name;
      if (node.type === 'folder') {
        const children = allNodes.filter((c) => c.parentId === node.id && c.parentId !== ROOT_IDS.TRASH);
        for (const ch of children) await walk(ch, relPath);
      } else {
        const bytes = nodeContentToBytes(node);
        const sha256 = await sha256BytesHex(bytes);
        collected.push({
          fileId: `f_${node.id}`,
          name: node.name,
          relPath,
          mime: node.mime || 'application/octet-stream',
          size: bytes.length,
          sha256,
          bytes,
        });
      }
    };

    for (const id of nodeIds) {
      const node = byId.get(id);
      if (node) await walk(node, '');
    }
    return collected;
  }

  async prepareItemsFromBrowserFiles(fileList) {
    const collected = [];
    for (const f of Array.from(fileList || [])) {
      const buf = new Uint8Array(await f.arrayBuffer());
      const sha256 = await sha256BytesHex(buf);
      const rel = f.webkitRelativePath || f.name;
      collected.push({
        fileId: `bf_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        name: f.name,
        relPath: rel,
        mime: f.type || 'application/octet-stream',
        size: buf.length,
        sha256,
        bytes: buf,
      });
    }
    return collected;
  }

  _updateTransferProgress(session, deltaBytes) {
    const now = Date.now();
    session.bytesTransferred = Math.min(session.totalBytes, (session.bytesTransferred || 0) + deltaBytes);
    const elapsedSec = Math.max(0.15, (now - (session.startedAt || now)) / 1000);
    session.speedBps = Math.round(session.bytesTransferred / elapsedSec);
    const remaining = Math.max(0, session.totalBytes - session.bytesTransferred);
    session.etaSeconds = session.speedBps > 0 ? Math.ceil(remaining / session.speedBps) : 0;
    session.percent = session.totalBytes > 0 ? Math.min(100, Math.round((session.bytesTransferred / session.totalBytes) * 100)) : 100;
    bus.emit('share:changed');
  }

  _scheduleExpiryTimer(session) {
    if (session._expiryTimer) clearTimeout(session._expiryTimer);
    const delay = Math.max(1000, (session.expiresAt || Date.now() + 600000) - Date.now());
    session._expiryTimer = setTimeout(() => {
      if (!TERMINAL_STATUSES.has(session.status) && !session._sendingStarted) {
        this._markFailedOrTerminal(session, 'expired', 'Share session expired before transfer started.');
      }
    }, delay);
  }

  _touchWatchdog(session, label = 'Transfer timed out while waiting for peer response.') {
    if (session._watchdogTimer) clearTimeout(session._watchdogTimer);
    if (TERMINAL_STATUSES.has(session.status)) return;
    session._watchdogTimer = setTimeout(() => {
      if (!TERMINAL_STATUSES.has(session.status) && !session.paused) {
        this._markFailedOrTerminal(session, 'failed', label);
      }
    }, this._inactivityTimeoutMs);
  }

  _markFailedOrTerminal(session, status, errorMsg = '') {
    if (!session || TERMINAL_STATUSES.has(session.status)) return;
    session.status = status;
    if (status === 'cancelled' || status === 'declined' || status === 'expired') {
      session.cancelled = true;
    }
    if (errorMsg) session.error = errorMsg;
    if (session._ackRejecter) {
      try {
        session._ackRejecter(new Error(errorMsg || `Transfer ${status}.`));
      } catch {}
      session._ackRejecter = null;
      session._ackResolver = null;
    }
    this._cleanupSessionHandles(session);
    if (cloudTransport.isAvailable() && session.source !== 'local-tab' && session.source !== 'local-bc') {
      cloudTransport.updateShareSession(session.sessionId, { status: mapCloudShareStatus(status) }).catch(() => {});
    }
    bus.emit('share:changed');
  }

  async shareWithBrowserTarget(preparedFiles) {
    if (!preparedFiles || preparedFiles.length === 0) {
      throw new Error('Select at least one file to share.');
    }
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
      throw new Error('System Share Sheet (Web Share API) is unavailable in this browser.');
    }
    const { sessionId } = generateSessionCredentials();
    const manifest = preparedFiles.map((f) => ({
      fileId: f.fileId,
      name: f.name,
      relPath: f.relPath || f.name,
      mime: f.mime,
      size: f.size,
      sha256: f.sha256,
    }));
    const totalBytes = manifest.reduce((a, b) => a + b.size, 0);
    const session = {
      sessionId,
      direction: 'send',
      source: 'web-share',
      status: 'preparing',
      transportMode: 'web-share',
      transportLabel: formatTransportLabel('web-share'),
      senderName: syncEngine.deviceName || 'Zenith Device',
      receiverName: 'System Share Target',
      manifest,
      files: preparedFiles,
      totalBytes,
      bytesTransferred: 0,
      percent: 0,
      speedBps: 0,
      etaSeconds: 0,
      paused: false,
      cancelled: false,
      createdAt: Date.now(),
    };
    this.activeSessions.set(sessionId, session);
    bus.emit('share:changed');

    try {
      const shareFiles =
        typeof File !== 'undefined'
          ? preparedFiles.map((f) => new File([f.bytes], f.name || 'shared-file', { type: f.mime || 'application/octet-stream' }))
          : [];
      const filePayload = { title: manifest.map((m) => m.name).join(', ').slice(0, 80), files: shareFiles };
      if (shareFiles.length && typeof navigator.canShare === 'function' && navigator.canShare(filePayload)) {
        await navigator.share(filePayload);
      } else {
        const firstText = preparedFiles[0];
        const previewText =
          /^text\/|json|markdown|csv|html/i.test(firstText.mime || '')
            ? new TextDecoder('utf-8', { fatal: false }).decode(firstText.bytes).slice(0, 4000)
            : manifest.map((m) => `${m.name} (${m.size} bytes, SHA-256: ${m.sha256.slice(0, 16)}...)`).join('\n');
        await navigator.share({
          title: firstText.name || 'Beam Share',
          text: previewText,
        });
      }
      session.bytesTransferred = totalBytes;
      session.percent = 100;
      session.status = 'sent_to_share_target';
      session.error = '';
      await this._recordHistory({
        direction: 'sent',
        peerName: 'Browser Share Target',
        transportMode: 'web-share',
        fileCount: manifest.length,
        totalBytes,
        fileNames: manifest.map((m) => m.name),
        status: 'sent_to_share_target',
        verified: false,
      });
      bus.emit('share:changed');
      return session;
    } catch (err) {
      if (err?.name === 'AbortError') {
        session.status = 'cancelled';
        session.cancelled = true;
        session.error = 'Share cancelled in browser share sheet.';
      } else {
        session.status = 'failed';
        session.error = err?.message || 'Browser share sheet failed.';
      }
      bus.emit('share:changed');
      throw err;
    }
  }

  async createSendSession(preparedFiles, { preferRelay = false, ttlMs = 600000 } = {}) {
    if (!preparedFiles || preparedFiles.length === 0) {
      throw new Error('Select at least one file or folder to share.');
    }
    const { sessionId, secret } = generateSessionCredentials();
    const manifest = preparedFiles.map((f) => ({
      fileId: f.fileId,
      name: f.name,
      relPath: f.relPath || f.name,
      mime: f.mime,
      size: f.size,
      sha256: f.sha256,
    }));
    const totalBytes = manifest.reduce((acc, f) => acc + f.size, 0);
    const pairingPayload = `zenith-share://v1?s=${sessionId}&k=${secret}`;
    const pairingCodeHash = await sha256Hex(`${sessionId}:${secret}`);
    const expiresAt = Date.now() + Math.max(1000, Number(ttlMs) || 600000);

    const session = {
      sessionId,
      secret,
      pairingCodeHash,
      pairingPayload,
      direction: 'send',
      source: 'local-only',
      status: 'preparing',
      transportMode: 'pending',
      transportLabel: formatTransportLabel('pending'),
      senderName: syncEngine.deviceName || 'Zenith Device',
      senderDeviceId: syncEngine.deviceId,
      participantUids: [sysState.googleAccount?.uid].filter(Boolean),
      receiverName: '',
      manifest,
      files: preparedFiles,
      totalBytes,
      bytesTransferred: 0,
      percent: 0,
      speedBps: 0,
      etaSeconds: 0,
      paused: false,
      cancelled: false,
      preferRelay: Boolean(preferRelay),
      expiresAt,
      createdAt: Date.now(),
      _unsub: null,
      _pc: null,
      _dc: null,
      _expiryTimer: null,
      _watchdogTimer: null,
      _ackResolver: null,
      _ackRejecter: null,
    };

    this.activeSessions.set(sessionId, session);
    this._bcSessions.set(sessionId, session);
    bus.emit('share:changed');

    if (cloudTransport.isAvailable()) {
      let offerSdp = '';
      let iceList = [];
      if (!preferRelay && typeof RTCPeerConnection !== 'undefined') {
        try {
          const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
          session._pc = pc;
          const dc = pc.createDataChannel('zenith-share', { ordered: true });
          session._dc = dc;
          dc.onmessage = (msgEv) => this._handleSenderDcMessage(session, msgEv.data);
          pc.onicecandidate = (ev) => {
            if (ev.candidate) iceList.push(ev.candidate.toJSON());
          };
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          await new Promise((res) => {
            const t = setTimeout(res, 900);
            pc.onicegatheringstatechange = () => {
              if (pc.iceGatheringState === 'complete') {
                clearTimeout(t);
                res();
              }
            };
          });
          offerSdp = JSON.stringify(pc.localDescription);
        } catch {
          session.preferRelay = true;
        }
      }

      session.source = 'cloud';
      session.status = offerSdp ? 'offered' : 'waiting';
      await cloudTransport.createShareSession({
        sessionId,
        pairingCodeHash,
        senderName: session.senderName,
        senderDeviceId: session.senderDeviceId,
        transportMode: 'pending',
        status: mapCloudShareStatus(session.status),
        manifestJson: JSON.stringify(manifest),
        offerSdp,
        senderIceJson: iceList.length ? JSON.stringify(iceList) : '',
        ttlMs: Math.max(30000, Number(ttlMs) || 600000),
      });

      session._unsub = cloudTransport.subscribeShareSession(
        sessionId,
        (remote) => this._onSenderSessionUpdate(session, remote),
        (err) => {
          session.error = err;
          bus.emit('share:changed');
        }
      );

      // Sender-side fallback poll in case onSnapshot stalls when switching apps or on mobile networks
      session._senderPollInterval = setInterval(async () => {
        if (session.cancelled || TERMINAL_STATUSES.has(session.status)) {
          if (session._senderPollInterval) {
            clearInterval(session._senderPollInterval);
            session._senderPollInterval = null;
          }
          return;
        }
        try {
          const remote = await cloudTransport.getShareSession(sessionId);
          if (remote) await this._onSenderSessionUpdate(session, remote);
        } catch {}
      }, 1400);
    } else {
      session.source = 'local-only';
      session.status = 'waiting';
    }

    // Announce on same-browser BroadcastChannel for instant cross-tab discovery
    this._postBc({
      type: 'announce',
      sessionId,
      pairingCodeHash,
      senderName: session.senderName,
      senderDeviceId: session.senderDeviceId,
      manifest,
      totalBytes,
      expiresAt,
      status: session.status,
    });

    this._scheduleExpiryTimer(session);
    bus.emit('share:changed');
    return session;
  }

  _handleSenderDcMessage(session, raw) {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'transfer_ack') {
        if (msg.ok) {
          session._ackResolver?.(msg);
        } else {
          session._ackRejecter?.(new Error(msg.error || 'Receiver failed checksum verification.'));
        }
        session._ackResolver = null;
        session._ackRejecter = null;
      }
    } catch {}
  }

  async _onSenderSessionUpdate(session, remote) {
    if (!remote || session.cancelled) return;
    if (remote.receiverName) session.receiverName = remote.receiverName;
    if (remote.status === 'declined') {
      this._markFailedOrTerminal(session, 'declined', 'Receiver declined the share request.');
      return;
    }
    if (remote.status === 'cancelled') {
      this._markFailedOrTerminal(session, 'cancelled', 'Share was cancelled by peer.');
      return;
    }
    if (remote.status === 'expired') {
      this._markFailedOrTerminal(session, 'expired', 'Share session expired.');
      return;
    }
    if (remote.status === 'completed') {
      session._remoteCompleted = true;
      if (session._ackResolver) {
        session._ackResolver({ ok: true, via: 'firestore' });
        session._ackResolver = null;
        session._ackRejecter = null;
      }
      return;
    }
    if (remote.status === 'accepted' && !session._sendingStarted) {
      session._sendingStarted = true;
      session.participantUids = remote.participantUids || [sysState.googleAccount?.uid].filter(Boolean);
      session.startedAt = Date.now();
      session.status = 'connecting';
      this._touchWatchdog(session, 'Connection timed out while establishing peer link.');
      bus.emit('share:changed');

      try {
        let sentViaP2P = false;
        if (!session.preferRelay && session._pc && remote.answerSdp) {
          try {
            session.transportMode = 'webrtc';
            session.transportLabel = formatTransportLabel('webrtc');
            await session._pc.setRemoteDescription(JSON.parse(remote.answerSdp));
            if (remote.receiverIceJson) {
              for (const c of JSON.parse(remote.receiverIceJson)) {
                await session._pc.addIceCandidate(c).catch(() => {});
              }
            }
            await this._waitForDataChannelOpen(session._dc, 5500, session._pc);
            session.status = 'transferring';
            bus.emit('share:changed');
            await cloudTransport.updateShareSession(session.sessionId, { transportMode: 'webrtc', status: 'transferring' }).catch(() => {});
            await this._sendFilesOverDataChannel(session, session._dc);
            sentViaP2P = true;
          } catch {
            sentViaP2P = false;
            try {
              session._dc?.close();
            } catch {}
            try {
              session._pc?.close();
            } catch {}
            session._dc = null;
            session._pc = null;
          }
        }

        if (!sentViaP2P && !session.cancelled) {
          await this._sendFilesOverRelay(session);
        }
      } catch (err) {
        if (!session.cancelled && session.status !== 'declined') {
          this._markFailedOrTerminal(session, 'failed', err?.message || 'Transfer failed.');
        }
      }
    }
  }

  _waitForDataChannelOpen(dc, timeoutMs = 5500, pc = null) {
    return new Promise((resolve, reject) => {
      if (!dc) return reject(new Error('No DataChannel'));
      if (dc.readyState === 'open') return resolve();
      let settled = false;
      const done = (err = null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (pc) {
          pc.onconnectionstatechange = null;
          pc.oniceconnectionstatechange = null;
        }
        if (err) reject(err);
        else resolve();
      };
      const timer = setTimeout(() => done(new Error('WebRTC connection timeout; switching to encrypted relay')), timeoutMs);
      dc.onopen = () => done(null);
      dc.onerror = () => done(new Error('WebRTC DataChannel failed'));
      dc.onclose = () => done(new Error('WebRTC DataChannel closed unexpectedly'));
      if (pc) {
        const checkPcState = () => {
          const cs = pc.connectionState;
          const ics = pc.iceConnectionState;
          if (cs === 'failed' || cs === 'closed' || ics === 'failed' || ics === 'closed') {
            done(new Error('WebRTC peer connection failed; switching to encrypted relay'));
          }
        };
        pc.onconnectionstatechange = checkPcState;
        pc.oniceconnectionstatechange = checkPcState;
      }
    });
  }

  async _waitWhilePaused(session) {
    while (session.paused && !session.cancelled && session.status !== 'failed') {
      await new Promise((r) => setTimeout(r, 150));
    }
    if (session.cancelled || session.status === 'failed') {
      throw new Error(session.error || 'Transfer stopped.');
    }
  }

  _waitForReceiverAck(session) {
    if (session.status === 'completed' || session._remoteCompleted) {
      return Promise.resolve({ ok: true, via: 'firestore' });
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        session._ackResolver = null;
        session._ackRejecter = null;
        reject(new Error('Timed out waiting for receiver file verification.'));
      }, this._ackTimeoutMs);
      session._ackResolver = (res) => {
        clearTimeout(timer);
        resolve(res);
      };
      session._ackRejecter = (err) => {
        clearTimeout(timer);
        reject(err);
      };
    });
  }

  async _completeSenderAfterVerification(session, peerFallbackName) {
    session.status = 'verifying';
    this._touchWatchdog(session, 'Receiver verification acknowledgement timed out.');
    bus.emit('share:changed');

    await this._waitForReceiverAck(session);
    if (session.cancelled) return;

    session.status = 'completed';
    session.error = '';
    this._cleanupSessionHandles(session);
    await this._recordHistory({
      direction: 'sent',
      peerName: session.receiverName || peerFallbackName,
      transportMode: session.transportMode,
      fileCount: session.manifest.length,
      totalBytes: session.totalBytes,
      fileNames: session.manifest.map((m) => m.name),
      status: 'completed',
      verified: true,
    });
    bus.emit('share:changed');
  }

  async _sendFilesOverDataChannel(session, dc) {
    session.status = 'transferring';
    bus.emit('share:changed');
    for (const file of session.files) {
      const chunks = splitBytesIntoChunks(file.bytes, WEBRTC_CHUNK_SIZE);
      for (let i = 0; i < chunks.length; i++) {
        await this._waitWhilePaused(session);
        const chunk = chunks[i];
        const hash = await sha256BytesHex(chunk);
        while (dc.bufferedAmount > 262144) {
          if (dc.readyState !== 'open') throw new Error('WebRTC DataChannel closed during transfer.');
          await new Promise((r) => setTimeout(r, 35));
        }
        if (dc.readyState !== 'open') throw new Error('WebRTC DataChannel closed during transfer.');
        dc.send(JSON.stringify({
          type: 'chunk',
          fileId: file.fileId,
          chunkIndex: i,
          totalChunks: chunks.length,
          sha256: hash,
          dataB64: bytesToBase64(chunk),
        }));
        this._touchWatchdog(session, 'Transfer stalled while sending P2P chunks.');
        this._updateTransferProgress(session, chunk.length);
      }
      if (dc.readyState !== 'open') throw new Error('WebRTC DataChannel closed before file completion.');
      dc.send(JSON.stringify({ type: 'file_done', fileId: file.fileId, sha256: file.sha256 }));
    }
    if (dc.readyState !== 'open') throw new Error('WebRTC DataChannel closed before transfer completion.');
    dc.send(JSON.stringify({ type: 'transfer_done' }));
    await this._completeSenderAfterVerification(session, 'WebRTC Peer');
  }

  async _sendFilesOverRelay(session) {
    session.transportMode = 'relay';
    session.transportLabel = formatTransportLabel('relay');
    session.status = 'transferring';
    session.bytesTransferred = 0;
    session.percent = 0;
    this._touchWatchdog(session, 'Encrypted relay upload stalled.');
    bus.emit('share:changed');

    const latest = await cloudTransport.getShareSession(session.sessionId).catch(() => null);
    let participants = Array.isArray(latest?.participantUids) && latest.participantUids.length
      ? latest.participantUids.filter(Boolean)
      : (Array.isArray(session.participantUids) ? session.participantUids.filter(Boolean) : []);
    if (!participants.length) {
      participants = [sysState.googleAccount?.uid].filter(Boolean);
    }
    session.participantUids = participants;

    try {
      await cloudTransport.updateShareSession(session.sessionId, {
        transportMode: 'relay',
        status: 'transferring',
      });
    } catch {
      await cloudTransport.updateShareSession(session.sessionId, {
        transportMode: 'relay',
        status: 'transferring',
      });
    }

    const key = await deriveRelaySessionKey(session.sessionId, session.secret);
    const uploadTasks = [];
    for (const file of session.files) {
      const chunks = splitBytesIntoChunks(file.bytes, RELAY_CHUNK_SIZE);
      for (let i = 0; i < chunks.length; i++) {
        uploadTasks.push({ file, chunk: chunks[i], chunkIndex: i });
      }
    }

    for (let idx = 0; idx < uploadTasks.length; idx += RELAY_UPLOAD_CONCURRENCY) {
      await this._waitWhilePaused(session);
      const batch = uploadTasks.slice(idx, idx + RELAY_UPLOAD_CONCURRENCY);
      await Promise.all(batch.map(async ({ file, chunk, chunkIndex }) => {
        const sha = await sha256BytesHex(chunk);
        const enc = await encryptRelayChunkBytes(key, chunk);
        const chunkId = `${file.fileId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${chunkIndex}`;
        await cloudTransport.writeRelayChunk(session.sessionId, {
          chunkId,
          fileId: file.fileId,
          chunkIndex,
          participantUids: participants,
          iv: enc.iv,
          cipher: enc.cipher,
          sha256: sha,
        });
        this._touchWatchdog(session, 'Encrypted relay upload stalled.');
        this._updateTransferProgress(session, chunk.length);
      }));
    }

    await this._completeSenderAfterVerification(session, 'Paired Device');
  }

  async _sendFilesOverBroadcastChannel(session) {
    session.transportMode = 'local-tab';
    session.transportLabel = formatTransportLabel('local-tab');
    session.status = 'transferring';
    session.startedAt = Date.now();
    this._touchWatchdog(session, 'Cross-tab transfer stalled.');
    bus.emit('share:changed');

    try {
      for (const file of session.files) {
        const chunks = splitBytesIntoChunks(file.bytes, SHARE_CHUNK_SIZE);
        for (let i = 0; i < chunks.length; i++) {
          await this._waitWhilePaused(session);
          const chunk = chunks[i];
          const hash = await sha256BytesHex(chunk);
          this._postBc({
            type: 'bc_chunk',
            sessionId: session.sessionId,
            fileId: file.fileId,
            chunkIndex: i,
            totalChunks: chunks.length,
            sha256: hash,
            dataB64: bytesToBase64(chunk),
          });
          this._touchWatchdog(session, 'Cross-tab transfer stalled.');
          this._updateTransferProgress(session, chunk.length);
        }
        this._postBc({
          type: 'bc_file_done',
          sessionId: session.sessionId,
          fileId: file.fileId,
          sha256: file.sha256,
        });
      }
      this._postBc({ type: 'bc_transfer_done', sessionId: session.sessionId });
      await this._completeSenderAfterVerification(session, 'Other Browser Tab');
    } catch (err) {
      if (!session.cancelled && session.status !== 'declined') {
        this._markFailedOrTerminal(session, 'failed', err?.message || 'Cross-tab transfer failed.');
      }
    }
  }

  _queryBroadcastTabSession(sessionId, timeoutMs = BC_LOOKUP_TIMEOUT_MS) {
    if (!this._bc) return Promise.resolve(null);
    const reqId = `bcl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this._pendingLookups.delete(reqId);
        resolve(null);
      }, timeoutMs);
      this._pendingLookups.set(reqId, (res) => {
        clearTimeout(timer);
        this._pendingLookups.delete(reqId);
        resolve(res);
      });
      this._postBc({ type: 'lookup_req', reqId, sessionId });
    });
  }

  async lookupIncomingSession(rawInput) {
    const parsed = parseSharePairingInput(rawInput);
    if (!parsed || !parsed.sessionId) throw new Error('Enter a valid pairing code or Beam Share link.');

    // 1. Check same-tab session first
    const localMatch = this._bcSessions.get(parsed.sessionId);
    let remote = null;
    let source = 'local-tab';

    if (localMatch && localMatch.direction === 'send') {
      remote = {
        sessionId: localMatch.sessionId,
        pairingCodeHash: localMatch.pairingCodeHash,
        senderName: localMatch.senderName,
        senderDeviceId: localMatch.senderDeviceId,
        manifestJson: JSON.stringify(localMatch.manifest),
        expiresAt: localMatch.expiresAt,
        status: localMatch.status,
      };
    } else {
      // 2. Query open sibling browser tabs via BroadcastChannel
      const bcRemote = await this._queryBroadcastTabSession(parsed.sessionId);
      if (bcRemote) {
        remote = bcRemote;
        source = 'local-bc';
      } else {
        // 3. Query Firebase / native cloud transport
        if (!cloudTransport.isAvailable()) {
          throw new Error('Share session not found locally. Sign in with Google to receive files from another device.');
        }
        remote = await cloudTransport.getShareSession(parsed.sessionId);
        if (!remote) throw new Error('Share session not found or has expired.');
        source = 'cloud';
      }
    }

    const expiresAtMs = normalizeTimestampMs(remote.expiresAt);
    if (expiresAtMs && Date.now() > expiresAtMs) {
      if (localMatch) this._markFailedOrTerminal(localMatch, 'expired', 'Share session expired.');
      throw new Error('This share session has expired. Ask the sender to generate a new share link.');
    }

    if (remote.status === 'expired') throw new Error('This share session has expired.');
    if (remote.status === 'cancelled') throw new Error('This share session was cancelled by the sender.');
    if (remote.status === 'declined') throw new Error('This share session was declined.');
    if (remote.status === 'completed') throw new Error('This share session has already completed.');

    if (remote.pairingCodeHash) {
      if (!parsed.secret) {
        throw new Error('Missing pairing security key. Paste the full zenith-share link or sessionId:KEY.');
      }
      const checkHash = await sha256Hex(`${parsed.sessionId}:${parsed.secret}`);
      if (checkHash !== remote.pairingCodeHash) {
        throw new Error('Pairing security key does not match this session.');
      }
    }

    const manifest = JSON.parse(remote.manifestJson || '[]');
    const totalBytes = manifest.reduce((acc, f) => acc + (Number(f.size) || 0), 0);
    const transportMode = source === 'local-tab' || source === 'local-bc' ? 'local-tab' : 'pending';
    const recvSession = {
      sessionId: parsed.sessionId,
      secret: parsed.secret,
      source,
      direction: 'receive',
      status: 'offered',
      transportMode,
      transportLabel: formatTransportLabel(transportMode),
      senderName: remote.senderName || 'Sender Device',
      senderUid: remote.senderUid || '',
      senderDeviceId: remote.senderDeviceId || '',
      manifest,
      totalBytes,
      bytesTransferred: 0,
      percent: 0,
      speedBps: 0,
      etaSeconds: 0,
      paused: false,
      cancelled: false,
      expiresAt: expiresAtMs || Date.now() + 600000,
      targetFolderId: this.defaultTargetFolderId || ROOT_IDS.DOWNLOADS,
      offerSdp: remote.offerSdp || '',
      senderIceJson: remote.senderIceJson || '',
      createdAt: Date.now(),
      _receivedChunks: new Map(),
      _unsub: null,
      _pc: null,
      _dc: null,
      _watchdogTimer: null,
      _accepting: false,
    };

    // Only keep distinct key if same-tab session didn't already use sessionId (or store separately for same-engine dual mode)
    const mapKey = localMatch && source === 'local-tab' ? `recv_${parsed.sessionId}` : parsed.sessionId;
    recvSession._mapKey = mapKey;
    this.activeSessions.set(mapKey, recvSession);
    bus.emit('share:changed');
    return recvSession;
  }

  _findReceiveSession(sessionId) {
    const direct = this.activeSessions.get(sessionId);
    if (direct && direct.direction === 'receive') return direct;
    const alt = this.activeSessions.get(`recv_${sessionId}`);
    if (alt && alt.direction === 'receive') return alt;
    return null;
  }

  _findSessionAny(sessionId) {
    return this.activeSessions.get(sessionId) || this.activeSessions.get(`recv_${sessionId}`) || null;
  }

  async acceptIncomingSession(sessionId, targetFolderId = ROOT_IDS.DOWNLOADS) {
    const session = this._findReceiveSession(sessionId);
    if (!session || session.direction !== 'receive') throw new Error('Incoming share session not found.');
    if (session._accepting || session.status === 'connecting' || session.status === 'transferring' || session.status === 'verifying' || session.status === 'completed') {
      return false;
    }
    if (session.expiresAt && Date.now() > session.expiresAt) {
      this._markFailedOrTerminal(session, 'expired', 'Share session expired.');
      throw new Error('Share session has expired.');
    }

    session._accepting = true;
    session.targetFolderId = targetFolderId || ROOT_IDS.DOWNLOADS;
    session.startedAt = Date.now();
    session.status = 'connecting';
    session.error = '';
    this._touchWatchdog(session, 'Connection timed out while waiting for sender.');
    bus.emit('share:changed');

    try {
      if (session.source === 'local-tab') {
        const senderSession = this._bcSessions.get(sessionId);
        if (!senderSession || senderSession.direction !== 'send' || senderSession.cancelled) {
          throw new Error('Sender session is no longer active.');
        }
        senderSession.receiverName = syncEngine.deviceName || 'Local Receiver';
        senderSession.status = 'transferring';
        senderSession.transportMode = 'local-tab';
        senderSession.transportLabel = formatTransportLabel('local-tab');
        senderSession.startedAt = Date.now();
        session.status = 'transferring';
        await this._transferSameBrowser(senderSession, session);
        return true;
      }

      if (session.source === 'local-bc') {
        this._postBc({
          type: 'accept',
          sessionId: session.sessionId,
          receiverName: syncEngine.deviceName || 'Other Browser Tab',
          receiverDeviceId: syncEngine.deviceId,
        });
        return true;
      }

      const uid = sysState.googleAccount?.uid;
      const participantUids = Array.from(new Set([session.senderUid, uid].filter(Boolean)));
      let answerSdp = '';
      let iceJson = '';
      let p2pTransferActive = false;

      if (session.offerSdp && typeof RTCPeerConnection !== 'undefined') {
        try {
          const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
          session._pc = pc;
          const iceList = [];
          pc.onicecandidate = (ev) => {
            if (ev.candidate) iceList.push(ev.candidate.toJSON());
          };
          pc.ondatachannel = (ev) => {
            const dc = ev.channel;
            session._dc = dc;
            const enqueueDcMessage = (raw) => {
              session._dcQueue = (session._dcQueue || Promise.resolve())
                .catch(() => {})
                .then(() => this._handleIncomingDcMessage(session, raw));
            };
            dc.onopen = () => {
              if (session._relayPullStarted || session._saved) return;
              p2pTransferActive = true;
              session.transportMode = 'webrtc';
              session.transportLabel = formatTransportLabel('webrtc');
              session.status = 'transferring';
              this._touchWatchdog(session, 'WebRTC transfer stalled.');
              bus.emit('share:changed');
            };
            dc.onmessage = (msgEv) => {
              p2pTransferActive = true;
              enqueueDcMessage(msgEv.data);
            };
            dc.onerror = () => {
              if (!session._saved && session.bytesTransferred === 0) {
                p2pTransferActive = false;
              }
            };
            dc.onclose = () => {
              if (!session._saved && !session.cancelled) {
                if (session.bytesTransferred === 0) {
                  // Allow relay fallback if DataChannel closed before delivering bytes
                  p2pTransferActive = false;
                } else if (session.status === 'transferring') {
                  this._markFailedOrTerminal(session, 'failed', 'Peer connection closed before transfer finished.');
                }
              }
            };
          };
          await pc.setRemoteDescription(JSON.parse(session.offerSdp));
          if (session.senderIceJson) {
            for (const c of JSON.parse(session.senderIceJson)) {
              await pc.addIceCandidate(c).catch(() => {});
            }
          }
          const ans = await pc.createAnswer();
          await pc.setLocalDescription(ans);
          await new Promise((res) => {
            const t = setTimeout(res, 900);
            pc.onicegatheringstatechange = () => {
              if (pc.iceGatheringState === 'complete') {
                clearTimeout(t);
                res();
              }
            };
          });
          answerSdp = JSON.stringify(pc.localDescription);
          iceJson = iceList.length ? JSON.stringify(iceList) : '';
        } catch {
          answerSdp = '';
        }
      }

      await cloudTransport.updateShareSession(sessionId, {
        receiverUid: uid || '',
        receiverName: syncEngine.deviceName || 'Receiver Device',
        receiverDeviceId: syncEngine.deviceId,
        participantUids,
        transportMode: answerSdp ? 'pending' : 'relay',
        status: 'accepted',
        answerSdp,
        receiverIceJson: iceJson,
      });

      const maybeStartOrContinueRelay = async (remote) => {
        if (!remote || session.cancelled || session._saved) return;
        if (remote.status === 'cancelled') {
          this._markFailedOrTerminal(session, 'cancelled', 'Sender cancelled transfer.');
          return;
        }
        if (remote.status === 'expired') {
          this._markFailedOrTerminal(session, 'expired', 'Share session expired.');
          return;
        }
        if (remote.status === 'transferring') {
          this._touchWatchdog(session, 'Transfer timed out while waiting for chunks.');
        }
        const canUseRelay = !p2pTransferActive || (session.bytesTransferred === 0 && remote.transportMode === 'relay');
        if (remote.transportMode === 'relay' && canUseRelay && !session._relayPullStarted) {
          p2pTransferActive = false;
          session._relayPullStarted = true;
          session.transportMode = 'relay';
          session.transportLabel = formatTransportLabel('relay');
          session.status = 'transferring';
          bus.emit('share:changed');
          await this._pullRelayChunks(session);
        } else if (session.transportMode === 'relay' && !session._saved) {
          await this._pullRelayChunks(session);
        }
      };

      const pollInterval = setInterval(async () => {
        if (session.cancelled || session.status === 'completed' || session.status === 'failed') {
          clearInterval(pollInterval);
          return;
        }
        try {
          const remote = await cloudTransport.getShareSession(sessionId);
          await maybeStartOrContinueRelay(remote);
        } catch {}
      }, 1400);
      session._pollInterval = pollInterval;

      session._unsub = cloudTransport.subscribeShareSession(sessionId, async (remote) => {
        await maybeStartOrContinueRelay(remote);
      });
      return true;
    } catch (err) {
      session._accepting = false;
      this._markFailedOrTerminal(session, 'failed', err?.message || 'Failed to accept transfer.');
      throw err;
    }
  }

  async _transferSameBrowser(senderSession, recvSession) {
    try {
      for (const file of senderSession.files) {
        const chunks = splitBytesIntoChunks(file.bytes, SHARE_CHUNK_SIZE);
        const list = [];
        for (let i = 0; i < chunks.length; i++) {
          await this._waitWhilePaused(senderSession);
          await this._waitWhilePaused(recvSession);
          const c = chunks[i];
          const sha = await sha256BytesHex(c);
          list.push(c);
          void sha;
          this._updateTransferProgress(senderSession, c.length);
          this._updateTransferProgress(recvSession, c.length);
          this._touchWatchdog(senderSession);
          this._touchWatchdog(recvSession);
        }
        recvSession._receivedChunks.set(file.fileId, list);
      }

      senderSession.status = 'verifying';
      recvSession.status = 'verifying';
      bus.emit('share:changed');

      await this._finalizeReceivedFiles(recvSession);

      senderSession.status = 'completed';
      this._cleanupSessionHandles(senderSession);
      await this._recordHistory({
        direction: 'sent',
        peerName: senderSession.receiverName || 'Local Receiver',
        transportMode: 'local-tab',
        fileCount: senderSession.manifest.length,
        totalBytes: senderSession.totalBytes,
        fileNames: senderSession.manifest.map((m) => m.name),
        status: 'completed',
        verified: true,
      });
      bus.emit('share:changed');
    } catch (err) {
      if (!senderSession.cancelled && senderSession.status !== 'completed') {
        this._markFailedOrTerminal(senderSession, 'failed', err?.message || 'Local transfer failed.');
      }
      if (!recvSession.cancelled && recvSession.status !== 'completed') {
        this._markFailedOrTerminal(recvSession, 'failed', err?.message || 'Local transfer failed.');
      }
      throw err;
    }
  }

  async _handleIncomingChunkPayload(session, msg) {
    if (session.cancelled || TERMINAL_STATUSES.has(session.status)) return;
    if (session.status === 'connecting' || session.status === 'offered') {
      session.status = 'transferring';
    }
    const bytes = base64ToBytes(msg.dataB64);
    const check = await sha256BytesHex(bytes);
    if (check !== msg.sha256) {
      throw new Error(`Checksum mismatch on chunk ${msg.chunkIndex}`);
    }
    const arr = session._receivedChunks.get(msg.fileId) || [];
    if (!arr[msg.chunkIndex]) {
      arr[msg.chunkIndex] = bytes;
      session._receivedChunks.set(msg.fileId, arr);
      this._updateTransferProgress(session, bytes.length);
    }
    this._touchWatchdog(session, 'Transfer stalled while receiving chunks.');
  }

  async _handleIncomingDcMessage(session, raw) {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'chunk') {
        await this._handleIncomingChunkPayload(session, msg);
      } else if (msg.type === 'transfer_done') {
        if (session._pollInterval) clearInterval(session._pollInterval);
        await this._finalizeReceivedFiles(session);
        if (session._dc?.readyState === 'open') {
          try {
            session._dc.send(JSON.stringify({ type: 'transfer_ack', sessionId: session.sessionId, ok: true }));
          } catch {}
        }
      }
    } catch (err) {
      if (session._dc?.readyState === 'open') {
        try {
          session._dc.send(JSON.stringify({ type: 'transfer_ack', sessionId: session.sessionId, ok: false, error: err?.message }));
        } catch {}
      }
      this._markFailedOrTerminal(session, 'failed', err?.message || 'Transfer verification failed.');
    }
  }

  async _pullRelayChunks(session) {
    if (session._pulling || session.cancelled || session._saved) return;
    session._pulling = true;
    try {
      const key = await deriveRelaySessionKey(session.sessionId, session.secret);
      const chunkDocs = (await cloudTransport.listRelayChunks(session.sessionId))
        .slice()
        .sort((a, b) => (Number(a.chunkIndex) || 0) - (Number(b.chunkIndex) || 0));
      for (const doc of chunkDocs) {
        const marker = `${doc.fileId}:${doc.chunkIndex}`;
        if (session._seenMarkers?.has(marker)) continue;
        session._seenMarkers = session._seenMarkers || new Set();
        const plain = await decryptRelayChunkBytes(key, doc.iv, doc.cipher);
        const sha = await sha256BytesHex(plain);
        if (sha !== doc.sha256) throw new Error(`Integrity mismatch in relay chunk ${doc.chunkIndex}`);
        const arr = session._receivedChunks.get(doc.fileId) || [];
        arr[doc.chunkIndex] = plain;
        session._receivedChunks.set(doc.fileId, arr);
        session._seenMarkers.add(marker);
        this._updateTransferProgress(session, plain.length);
        this._touchWatchdog(session, 'Encrypted relay receive stalled.');
        cloudTransport.deleteRelayChunk(session.sessionId, doc.chunkId || doc.id).catch(() => {});
      }

      const allReady = session.manifest.every((m) => {
        const arr = session._receivedChunks.get(m.fileId) || [];
        if (m.size === 0) return arr.length >= 1;
        const gotBytes = arr.reduce((a, b) => a + (b ? b.length : 0), 0);
        return gotBytes >= m.size;
      });
      if (allReady && !session._saved) {
        if (session._pollInterval) clearInterval(session._pollInterval);
        await this._finalizeReceivedFiles(session);
      }
    } catch (err) {
      this._markFailedOrTerminal(session, 'failed', err?.message || 'Relay decryption failed.');
    } finally {
      session._pulling = false;
    }
  }

  async _finalizeReceivedFiles(session) {
    if (session._saved) return;
    session._saved = true;
    session.status = 'verifying';
    bus.emit('share:changed');

    try {
      const allFolders = await vfs.listAll();
      const folderCache = new Map();
      const ensureSubfolder = async (baseId, folderName) => {
        const cacheKey = `${baseId}/${folderName}`;
        if (folderCache.has(cacheKey)) return folderCache.get(cacheKey);
        const existing = allFolders.find(
          (n) => n.parentId === baseId && n.type === 'folder' && n.name === folderName && n.parentId !== ROOT_IDS.TRASH
        );
        if (existing) {
          folderCache.set(cacheKey, existing.id);
          return existing.id;
        }
        const created = await vfs.createFolder(baseId, folderName);
        allFolders.push(created);
        folderCache.set(cacheKey, created.id);
        return created.id;
      };

      const savedNodes = [];
      for (const meta of session.manifest) {
        const chunks = session._receivedChunks.get(meta.fileId) || [];
        const fullBytes = concatByteChunks(chunks.filter(Boolean));
        if (Number(meta.size) >= 0 && fullBytes.length !== Number(meta.size)) {
          throw new Error(`Incomplete file "${meta.name}" (expected ${meta.size} bytes, got ${fullBytes.length}).`);
        }
        const actualSha = await sha256BytesHex(fullBytes);
        if (meta.sha256 && actualSha !== meta.sha256) {
          throw new Error(`SHA-256 verification failed for "${meta.name}".`);
        }

        let targetParentId = session.targetFolderId || ROOT_IDS.DOWNLOADS;
        const parts = String(meta.relPath || meta.name).split('/').filter(Boolean);
        const fileName = parts.pop() || meta.name;
        for (const dirName of parts) {
          targetParentId = await ensureSubfolder(targetParentId, dirName);
        }

        const content = bytesToNodeStorageValue(fullBytes, meta.mime, fileName);
        const created = await vfs.createFile(targetParentId, fileName, content, meta.mime);
        const updated = await vfs.updateFile(
          created.id,
          {
            untrustedSource: 'zenith_share',
            sharedFromDevice: session.senderName,
            verifiedSha256: actualSha,
          },
          { saveVersion: false }
        );
        savedNodes.push(updated || created);
      }

      session.status = 'completed';
      session.error = '';
      session.savedNodes = savedNodes;
      this._cleanupSessionHandles(session);

      if (session.source === 'cloud' && cloudTransport.isAvailable()) {
        await cloudTransport.updateShareSession(session.sessionId, {
          status: 'completed',
          transportMode: session.transportMode === 'webrtc' ? 'webrtc' : 'relay',
        }).catch(() => {});
      }

      const targetFolder = await vfs.getNode(session.targetFolderId);
      await this._recordHistory({
        direction: 'received',
        peerName: session.senderName,
        transportMode: session.transportMode,
        fileCount: savedNodes.length,
        totalBytes: session.totalBytes,
        fileNames: savedNodes.map((n) => n.name),
        status: 'completed',
        verified: true,
        targetFolderName: targetFolder?.name || 'Downloads',
      });

      sysState.pushNotification(
        'Beam Share Completed',
        `Received ${savedNodes.length} verified file(s) from ${session.senderName} into ${targetFolder?.name || 'Downloads'}.`,
        { appId: 'share' }
      );
      bus.emit('share:changed');
    } catch (err) {
      session._saved = false;
      this._markFailedOrTerminal(session, 'failed', err?.message || 'File verification failed.');
      throw err;
    }
  }

  togglePause(sessionId) {
    const s = this._findSessionAny(sessionId);
    if (!s || TERMINAL_STATUSES.has(s.status)) return;
    s.paused = !s.paused;
    s.status = s.paused ? 'paused' : 'transferring';
    if (!s.paused) this._touchWatchdog(s);
    bus.emit('share:changed');
  }

  async cancelSession(sessionId, decline = false) {
    const s = this._findSessionAny(sessionId);
    if (!s || TERMINAL_STATUSES.has(s.status)) return;
    const nextStatus = decline ? 'declined' : 'cancelled';
    s.cancelled = true;
    s.status = nextStatus;
    this._cleanupSessionHandles(s);

    if (s.source === 'local-bc' || s._bcSessions?.has(sessionId) || this._bcSessions.has(sessionId)) {
      this._postBc({
        type: decline ? 'decline' : 'cancel',
        sessionId: s.sessionId,
        reason: decline ? 'Receiver declined the offer.' : 'Transfer cancelled by peer.',
      });
    }

    if (s.source !== 'local-tab' && s.source !== 'local-bc' && cloudTransport.isAvailable()) {
      const uid = sysState.googleAccount?.uid;
      const patch = { status: mapCloudShareStatus(nextStatus) };
      if (decline && s.direction === 'receive' && s.senderUid) {
        patch.receiverUid = uid || '';
        patch.receiverName = syncEngine.deviceName || 'Receiver Device';
        patch.receiverDeviceId = syncEngine.deviceId;
        patch.participantUids = Array.from(new Set([s.senderUid, uid].filter(Boolean)));
      }
      await cloudTransport.updateShareSession(s.sessionId, patch).catch(() => {});
    }
    bus.emit('share:changed');
  }

  async retrySession(sessionId) {
    const s = this._findSessionAny(sessionId);
    if (!s) throw new Error('Share session not found.');
    if (s.direction === 'send' && Array.isArray(s.files) && s.files.length > 0) {
      this.activeSessions.delete(s.sessionId);
      this._bcSessions.delete(s.sessionId);
      return this.createSendSession(s.files, { preferRelay: s.preferRelay });
    }
    if (s.direction === 'receive') {
      s.cancelled = false;
      s._saved = false;
      s._accepting = false;
      s._relayPullStarted = false;
      s._seenMarkers = new Set();
      s._receivedChunks = new Map();
      s.bytesTransferred = 0;
      s.percent = 0;
      s.error = '';
      s.status = 'offered';
      return this.acceptIncomingSession(s.sessionId, s.targetFolderId);
    }
    throw new Error('Cannot retry this session because file data is unavailable.');
  }

  _cleanupSessionHandles(session) {
    if (!session) return;
    if (session._pollInterval) {
      clearInterval(session._pollInterval);
      session._pollInterval = null;
    }
    if (session._senderPollInterval) {
      clearInterval(session._senderPollInterval);
      session._senderPollInterval = null;
    }
    if (session._expiryTimer) {
      clearTimeout(session._expiryTimer);
      session._expiryTimer = null;
    }
    if (session._watchdogTimer) {
      clearTimeout(session._watchdogTimer);
      session._watchdogTimer = null;
    }
    try {
      session._unsub?.();
      session._unsub = null;
    } catch {}
    try {
      session._dc?.close();
      session._dc = null;
    } catch {}
    try {
      session._pc?.close();
      session._pc = null;
    } catch {}
  }

  async _handleBroadcastMessage(msg) {
    if (!msg || !msg.type || msg._origin === this._instanceId) return;

    if (msg.type === 'announce' && msg.sessionId && !this.activeSessions.has(msg.sessionId)) {
      bus.emit('share:local-announce', msg);
      return;
    }

    if (msg.type === 'lookup_req' && msg.sessionId && msg.reqId) {
      const localSend = this._bcSessions.get(msg.sessionId);
      if (localSend && localSend.direction === 'send') {
        this._postBc({
          type: 'lookup_res',
          reqId: msg.reqId,
          sessionId: localSend.sessionId,
          pairingCodeHash: localSend.pairingCodeHash,
          senderName: localSend.senderName,
          senderDeviceId: localSend.senderDeviceId,
          manifestJson: JSON.stringify(localSend.manifest),
          totalBytes: localSend.totalBytes,
          expiresAt: localSend.expiresAt,
          status: localSend.status,
        });
      }
      return;
    }

    if (msg.type === 'lookup_res' && msg.reqId) {
      const resolver = this._pendingLookups.get(msg.reqId);
      if (resolver) resolver(msg);
      return;
    }

    if (!msg.sessionId) return;

    const prevQueue = this._bcQueueBySession.get(msg.sessionId) || Promise.resolve();
    const nextQueue = prevQueue
      .catch(() => {})
      .then(async () => {
        if (msg.type === 'accept') {
          const sender = this._bcSessions.get(msg.sessionId);
          if (sender && sender.direction === 'send' && !sender._sendingStarted && !sender.cancelled) {
            sender._sendingStarted = true;
            sender.receiverName = msg.receiverName || 'Other Browser Tab';
            sender.status = 'connecting';
            this._sendFilesOverBroadcastChannel(sender);
          }
          return;
        }

        if (msg.type === 'decline' || msg.type === 'cancel') {
          const target = this._findSessionAny(msg.sessionId);
          if (target) {
            this._markFailedOrTerminal(target, msg.type === 'decline' ? 'declined' : 'cancelled', msg.reason || 'Transfer stopped by peer.');
          }
          return;
        }

        if (msg.type === 'bc_chunk') {
          const recv = this._findReceiveSession(msg.sessionId);
          if (!recv || recv.direction !== 'receive') return;
          try {
            await this._handleIncomingChunkPayload(recv, msg);
          } catch (err) {
            this._postBc({ type: 'transfer_ack', sessionId: recv.sessionId, ok: false, error: err?.message });
            this._markFailedOrTerminal(recv, 'failed', err?.message || 'Chunk verification failed.');
          }
          return;
        }

        if (msg.type === 'bc_transfer_done') {
          const recv = this._findReceiveSession(msg.sessionId);
          if (!recv || recv.direction !== 'receive' || recv.cancelled) return;
          try {
            await this._finalizeReceivedFiles(recv);
            this._postBc({ type: 'transfer_ack', sessionId: recv.sessionId, ok: true });
          } catch (err) {
            this._postBc({ type: 'transfer_ack', sessionId: recv.sessionId, ok: false, error: err?.message || 'Save verification failed.' });
          }
          return;
        }

        if (msg.type === 'transfer_ack') {
          const sender = this._bcSessions.get(msg.sessionId);
          if (!sender) return;
          if (msg.ok) sender._ackResolver?.(msg);
          else sender._ackRejecter?.(new Error(msg.error || 'Receiver failed file verification.'));
          sender._ackResolver = null;
          sender._ackRejecter = null;
        }
      });
    this._bcQueueBySession.set(msg.sessionId, nextQueue);
    await nextQueue;
  }
}

export const shareEngine = new ShareEngine();
