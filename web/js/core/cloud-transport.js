// Unified Cloud Transport for Zenith Sync, Encrypted Vault, and Zenith Share
// Routes seamlessly through Android WebView (window.AetherNative) OR Web Firebase SDK (webFirebase).

import {
  webFirebase,
  normalizeZenithHandle,
  sanitizeZenithCandidate,
  formatZenithAddress,
} from './web-firebase.js';

export { normalizeZenithHandle, sanitizeZenithCandidate, formatZenithAddress };

export const WHATSAPP_WIRE_SUBJECT = '__zenith_whatsapp_v1__';

const pendingNative = new Map();
const shareListeners = new Map();
const mailInboxListeners = new Set();

function ensureNativeGlobals() {
  if (typeof window === 'undefined') return;
  if (!window.__onZenithNativeResponse) {
    window.__onZenithNativeResponse = (payloadRaw) => {
      try {
        const res = typeof payloadRaw === 'string' ? JSON.parse(payloadRaw) : payloadRaw;
        const entry = pendingNative.get(res?.requestId);
        if (!entry) return;
        clearTimeout(entry.timer);
        pendingNative.delete(res.requestId);
        if (res.ok) entry.resolve(res.data);
        else entry.reject(new Error(res.error || 'Native operation failed'));
      } catch (err) {
        console.warn('Native response parse error:', err);
      }
    };
  }
  if (!window.__onZenithNativeEvent) {
    window.__onZenithNativeEvent = (payloadRaw) => {
      try {
        const ev = typeof payloadRaw === 'string' ? JSON.parse(payloadRaw) : payloadRaw;
        if (ev?.type === 'share_session' && ev.sessionId) {
          const handlers = shareListeners.get(ev.sessionId);
          if (handlers) {
            handlers.forEach(({ onUpdate, onError }) => {
              if (ev.error) onError?.(ev.error);
              else onUpdate?.(ev.data || null);
            });
          }
        } else if (ev?.type === 'mail_inbox') {
          mailInboxListeners.forEach(({ onUpdate, onError }) => {
            if (ev.error) onError?.(ev.error);
            else onUpdate?.(Array.isArray(ev.data) ? ev.data : []);
          });
        }
      } catch {}
    };
  }
}

function callNativeWithTimeout(methodName, timeoutMs, ...args) {
  ensureNativeGlobals();
  return new Promise((resolve, reject) => {
    const fn = typeof window !== 'undefined' ? window.AetherNative?.[methodName] : null;
    if (typeof fn !== 'function') {
      reject(new Error(`Native bridge "${methodName}" is unavailable.`));
      return;
    }
    const reqId = `nat_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
    const timer = setTimeout(() => {
      pendingNative.delete(reqId);
      reject(new Error(`Timed out waiting for ${methodName}`));
    }, timeoutMs);
    pendingNative.set(reqId, { resolve, reject, timer });
    try {
      fn.call(window.AetherNative, ...args, reqId);
    } catch (err) {
      clearTimeout(timer);
      pendingNative.delete(reqId);
      reject(err);
    }
  });
}

function callNative(methodName, ...args) {
  return callNativeWithTimeout(methodName, 25000, ...args);
}

export const cloudTransport = {
  isNative() {
    return typeof window !== 'undefined' && typeof window.AetherNative?.syncPullAll === 'function';
  },

  hasNativeGemini() {
    return typeof window !== 'undefined' && typeof window.AetherNative?.askGemini === 'function';
  },

  isAvailable() {
    return this.isNative() || (webFirebase.isAvailable() && webFirebase.isSignedIn());
  },

  async askGemini(payloadObj) {
    return callNativeWithTimeout('askGemini', 60000, JSON.stringify(payloadObj || {}));
  },

  async registerDevice(deviceObj) {
    if (this.isNative()) return callNative('syncRegisterDevice', JSON.stringify(deviceObj));
    return webFirebase.registerDevice(deviceObj);
  },

  async listDevices() {
    if (this.isNative()) return callNative('syncListDevices');
    return webFirebase.listDevices();
  },

  async setDeviceRevoked(deviceId, revoked) {
    if (this.isNative()) return callNative('syncSetDeviceRevoked', String(deviceId), Boolean(revoked));
    return webFirebase.setDeviceRevoked(deviceId, revoked);
  },

  async saveSyncState(stateObj) {
    if (this.isNative()) return callNative('syncSaveState', JSON.stringify(stateObj));
    return webFirebase.saveSyncState(stateObj);
  },

  async pullAllSyncData() {
    if (this.isNative()) return callNative('syncPullAll');
    return webFirebase.pullAllSyncData();
  },

  async pushSyncItem(itemObj) {
    if (this.isNative()) return callNative('syncPushItem', JSON.stringify(itemObj));
    return webFirebase.pushSyncItem(itemObj);
  },

  async logSyncHistory(entryObj) {
    if (this.isNative()) return callNative('syncLogHistory', JSON.stringify(entryObj));
    return webFirebase.logSyncHistory(entryObj);
  },

  async saveVaultMeta(metaObj) {
    if (this.isNative()) return callNative('vaultSaveMeta', JSON.stringify(metaObj));
    return webFirebase.saveVaultMeta(metaObj);
  },

  async saveVaultEntry(entryObj) {
    if (this.isNative()) return callNative('vaultSaveEntry', JSON.stringify(entryObj));
    return webFirebase.saveVaultEntry(entryObj);
  },

  async createShareSession(sessionObj) {
    if (this.isNative()) return callNative('shareCreateSession', JSON.stringify(sessionObj));
    return webFirebase.createShareSession(sessionObj);
  },

  async getShareSession(sessionId) {
    if (this.isNative()) return callNative('shareGetSession', String(sessionId));
    return webFirebase.getShareSession(sessionId);
  },

  async updateShareSession(sessionId, patchObj) {
    if (this.isNative()) return callNative('shareUpdateSession', String(sessionId), JSON.stringify(patchObj));
    return webFirebase.updateShareSession(sessionId, patchObj);
  },

  subscribeShareSession(sessionId, onUpdate, onError) {
    if (this.isNative()) {
      ensureNativeGlobals();
      const set = shareListeners.get(sessionId) || new Set();
      const listener = { onUpdate, onError };
      set.add(listener);
      shareListeners.set(sessionId, set);
      if (set.size === 1) {
        try {
          window.AetherNative.shareSubscribeSession(String(sessionId));
        } catch {}
      }
      return () => {
        const current = shareListeners.get(sessionId);
        if (!current) return;
        current.delete(listener);
        if (current.size === 0) {
          shareListeners.delete(sessionId);
          try {
            window.AetherNative.shareUnsubscribeSession(String(sessionId));
          } catch {}
        }
      };
    }
    return webFirebase.subscribeShareSession(sessionId, onUpdate, onError);
  },

  async writeRelayChunk(sessionId, chunkObj) {
    if (this.isNative()) return callNative('shareWriteRelayChunk', String(sessionId), JSON.stringify(chunkObj));
    return webFirebase.writeRelayChunk(sessionId, chunkObj);
  },

  async listRelayChunks(sessionId) {
    if (this.isNative()) return callNative('shareListRelayChunks', String(sessionId));
    return webFirebase.listRelayChunks(sessionId);
  },

  async deleteRelayChunk(sessionId, chunkId) {
    if (this.isNative()) return callNative('shareDeleteRelayChunk', String(sessionId), String(chunkId));
    return webFirebase.deleteRelayChunk(sessionId, chunkId);
  },

  async mailEnsureAccount(preferredHandle = '') {
    if (this.isNative()) return callNative('mailEnsureAccount', String(preferredHandle || ''));
    return webFirebase.mailEnsureAccount(preferredHandle);
  },

  async mailClaimUserId(newHandle) {
    if (this.isNative()) return callNative('mailClaimUserId', String(newHandle || ''));
    return webFirebase.mailClaimUserId(newHandle);
  },

  async mailLookupUser(query) {
    if (this.isNative()) return callNative('mailLookupUser', String(query || ''));
    return webFirebase.mailLookupUser(query);
  },

  async mailListDirectory() {
    if (this.isNative()) return callNative('mailListDirectory');
    return webFirebase.mailListDirectory();
  },

  async mailSendMessage(payloadObj) {
    if (this.isNative()) return callNative('mailSendMessage', JSON.stringify(payloadObj || {}));
    return webFirebase.mailSendMessage(payloadObj);
  },

  async mailFetchMailboxes() {
    if (this.isNative()) return callNative('mailFetchMailboxes');
    return webFirebase.mailFetchMailboxes();
  },

  async mailUpdateInboxMessage(messageId, patchObj) {
    if (this.isNative()) return callNative('mailUpdateInboxMessage', String(messageId), JSON.stringify(patchObj || {}));
    return webFirebase.mailUpdateInboxMessage(messageId, patchObj);
  },

  async mailDeleteInboxMessage(messageId) {
    if (this.isNative()) return callNative('mailDeleteInboxMessage', String(messageId));
    return webFirebase.mailDeleteInboxMessage(messageId);
  },

  async mailUpdateSentMessage(messageId, patchObj) {
    if (this.isNative()) return callNative('mailUpdateSentMessage', String(messageId), JSON.stringify(patchObj || {}));
    return webFirebase.mailUpdateSentMessage(messageId, patchObj);
  },

  async mailDeleteSentMessage(messageId) {
    if (this.isNative()) return callNative('mailDeleteSentMessage', String(messageId));
    return webFirebase.mailDeleteSentMessage(messageId);
  },

  subscribeMailInbox(onUpdate, onError) {
    if (this.isNative()) {
      ensureNativeGlobals();
      const listener = { onUpdate, onError };
      mailInboxListeners.add(listener);
      if (mailInboxListeners.size === 1) {
        try {
          window.AetherNative.mailSubscribeInbox();
        } catch {}
      }
      return () => {
        mailInboxListeners.delete(listener);
        if (mailInboxListeners.size === 0) {
          try {
            window.AetherNative.mailUnsubscribeInbox();
          } catch {}
        }
      };
    }
    return webFirebase.subscribeMailInbox(onUpdate, onError);
  },
};
