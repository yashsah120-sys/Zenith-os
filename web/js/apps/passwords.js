import { STORES, dbGetAll, dbPut, getAppData, setAppData } from '../core/storage.js';
import { copyTextEverywhere } from '../core/clipboard.js';
import { bus } from '../core/events.js';

const VAULT_META_V2_KEY = 'zenith_vault_meta_v2';
const VAULT_META_V1_KEY = 'zenith_vault_verifier_v1';
const VAULT_SETTINGS_KEY = 'zenith_vault_settings_v1';

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function getSubtle() {
  const c = globalThis.crypto;
  if (!c?.subtle) throw new Error('Web Crypto API is unavailable in this context.');
  return c;
}

function bytesToBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function deriveVaultKey(passphrase, saltBytes) {
  const c = getSubtle();
  const enc = new TextEncoder();
  const keyMaterial = await c.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return c.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptVaultRecord(passphrase, obj) {
  const c = getSubtle();
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await deriveVaultKey(passphrase, salt);
  const plaintext = new TextEncoder().encode(JSON.stringify(obj));
  const cipher = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  return {
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    cipher: bytesToBase64(cipher),
  };
}

export async function decryptVaultRecord(passphrase, rec) {
  const c = getSubtle();
  const salt = base64ToBytes(rec.salt);
  const iv = base64ToBytes(rec.iv);
  const cipher = base64ToBytes(rec.cipher);
  const key = await deriveVaultKey(passphrase, salt);
  const plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

export function normalizeRecoveryKey(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateRecoveryKey() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const rnd = new Uint32Array(24);
  getSubtle().getRandomValues(rnd);
  const chars = Array.from(rnd, (n) => alphabet[n % alphabet.length]);
  const groups = [];
  for (let i = 0; i < chars.length; i += 4) groups.push(chars.slice(i, i + 4).join(''));
  return `ZVAULT-${groups.join('-')}`;
}

async function importDekKey(dekBytes) {
  const c = getSubtle();
  return c.subtle.importKey('raw', dekBytes, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function encryptEntryWithDek(dekBytes, obj) {
  const c = getSubtle();
  const salt = c.getRandomValues(new Uint8Array(16));
  const iv = c.getRandomValues(new Uint8Array(12));
  const key = await importDekKey(dekBytes);
  const plaintext = new TextEncoder().encode(JSON.stringify(obj));
  const cipher = new Uint8Array(await c.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  return {
    keyVersion: 2,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    cipher: bytesToBase64(cipher),
  };
}

export async function decryptEntryWithDek(dekBytes, rec) {
  const c = getSubtle();
  const iv = base64ToBytes(rec.iv);
  const cipher = base64ToBytes(rec.cipher);
  const key = await importDekKey(dekBytes);
  const plainBuf = await c.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

export async function createVaultWithPassphrase(masterPassphrase, existingRecoveryKey = null) {
  if (!masterPassphrase || masterPassphrase.length < 6) {
    throw new Error('Master passphrase must be at least 6 characters.');
  }
  const c = getSubtle();
  const dekBytes = c.getRandomValues(new Uint8Array(32));
  const recoveryKey = existingRecoveryKey || generateRecoveryKey();
  const normRec = normalizeRecoveryKey(recoveryKey);
  const dekB64 = bytesToBase64(dekBytes);

  const primaryVerifier = JSON.stringify(await encryptVaultRecord(masterPassphrase, { check: 'zenith-vault-v2' }));
  const recoveryVerifier = JSON.stringify(await encryptVaultRecord(normRec, { check: 'zenith-vault-recovery-v2' }));
  const wrappedDekPrimary = JSON.stringify(await encryptVaultRecord(masterPassphrase, { dekB64, keyVersion: 2 }));
  const wrappedDekRecovery = JSON.stringify(await encryptVaultRecord(normRec, { dekB64, keyVersion: 2 }));

  const meta = {
    metaId: 'default',
    keyVersion: 2,
    primaryVerifier,
    recoveryVerifier,
    wrappedDekPrimary,
    wrappedDekRecovery,
    updatedAt: Date.now(),
  };
  await setAppData(VAULT_META_V2_KEY, meta);
  return { meta, dekBytes, recoveryKey };
}

export async function unwrapVaultWithPassphrase(masterPassphrase, meta) {
  const v = await decryptVaultRecord(masterPassphrase, JSON.parse(meta.primaryVerifier));
  if (v.check !== 'zenith-vault-v2') throw new Error('Passphrase mismatch');
  const wrapped = await decryptVaultRecord(masterPassphrase, JSON.parse(meta.wrappedDekPrimary));
  return base64ToBytes(wrapped.dekB64);
}

export async function resetPassphraseWithRecoveryKey(recoveryKeyInput, newMasterPassphrase, meta) {
  if (!newMasterPassphrase || newMasterPassphrase.length < 6) {
    throw new Error('New master passphrase must be at least 6 characters.');
  }
  const normRec = normalizeRecoveryKey(recoveryKeyInput);
  if (normRec.length < 16) throw new Error('Invalid recovery key format.');
  const rv = await decryptVaultRecord(normRec, JSON.parse(meta.recoveryVerifier));
  if (rv.check !== 'zenith-vault-recovery-v2') throw new Error('Recovery key mismatch');
  const wrapped = await decryptVaultRecord(normRec, JSON.parse(meta.wrappedDekRecovery));
  const dekBytes = base64ToBytes(wrapped.dekB64);

  const primaryVerifier = JSON.stringify(await encryptVaultRecord(newMasterPassphrase, { check: 'zenith-vault-v2' }));
  const wrappedDekPrimary = JSON.stringify(await encryptVaultRecord(newMasterPassphrase, { dekB64: wrapped.dekB64, keyVersion: meta.keyVersion || 2 }));

  const nextMeta = {
    ...meta,
    primaryVerifier,
    wrappedDekPrimary,
    updatedAt: Date.now(),
  };
  await setAppData(VAULT_META_V2_KEY, nextMeta);
  return { meta: nextMeta, dekBytes };
}

/**
 * Returns ONLY ciphertext-wrapped metadata and ciphertext vault entries for Zenith Sync.
 * Never exports plaintext credentials, passphrases, raw DEKs, or recovery keys.
 */
export async function getEncryptedVaultExport() {
  const meta = await getAppData(VAULT_META_V2_KEY, null);
  const rows = await dbGetAll(STORES.VAULT);
  const v2Rows = rows
    .filter((r) => r && r.id && Number(r.keyVersion || 1) >= 2 && r.salt && r.iv && r.cipher)
    .map((r) => ({
      entryId: r.id,
      keyVersion: Number(r.keyVersion || 2),
      salt: String(r.salt),
      iv: String(r.iv),
      cipher: String(r.cipher),
      deleted: Boolean(r.deleted),
      clientUpdatedAt: Number(r.clientUpdatedAt || r.updatedAt || Date.now()),
    }));
  return { meta, entries: v2Rows };
}

/**
 * Applies remote encrypted vault metadata & ciphertext rows pulled from Zenith Sync.
 */
export async function applySyncedVaultSnapshot({ vaultMeta = null, vaultEntries = [] } = {}) {
  let changed = false;
  if (vaultMeta && vaultMeta.wrappedDekPrimary && vaultMeta.wrappedDekRecovery) {
    const localMeta = await getAppData(VAULT_META_V2_KEY, null);
    const remoteTs = Number(vaultMeta.updatedAt || 0);
    const localTs = Number(localMeta?.updatedAt || 0);
    if (!localMeta || remoteTs >= localTs) {
      await setAppData(VAULT_META_V2_KEY, {
        metaId: 'default',
        keyVersion: Number(vaultMeta.keyVersion || 2),
        primaryVerifier: vaultMeta.primaryVerifier,
        recoveryVerifier: vaultMeta.recoveryVerifier,
        wrappedDekPrimary: vaultMeta.wrappedDekPrimary,
        wrappedDekRecovery: vaultMeta.wrappedDekRecovery,
        updatedAt: remoteTs || Date.now(),
      });
      changed = true;
    }
  }
  const existingRows = await dbGetAll(STORES.VAULT);
  const byId = new Map(existingRows.map((r) => [r.id, r]));
  for (const remote of vaultEntries || []) {
    const id = remote.entryId || remote.id;
    if (!id || !remote.salt || !remote.iv || !remote.cipher) continue;
    const local = byId.get(id);
    const remoteAt = Number(remote.clientUpdatedAt || remote.updatedAt || 0);
    const localAt = Number(local?.clientUpdatedAt || local?.updatedAt || 0);
    if (!local || remoteAt > localAt) {
      await dbPut(STORES.VAULT, {
        id,
        keyVersion: Number(remote.keyVersion || 2),
        salt: remote.salt,
        iv: remote.iv,
        cipher: remote.cipher,
        deleted: Boolean(remote.deleted),
        clientUpdatedAt: remoteAt || Date.now(),
        updatedAt: remoteAt || Date.now(),
      });
      changed = true;
    }
  }
  if (changed) bus.emit('vault:synced');
  return changed;
}

export function generateSecurePassword(length = 18) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*()-_=+';
  const rnd = new Uint32Array(length);
  globalThis.crypto.getRandomValues(rnd);
  let out = '';
  for (let i = 0; i < length; i++) out += chars[rnd[i] % chars.length];
  return out;
}

export function estimatePasswordStrength(pw = '') {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (pw.length >= 14) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^a-zA-Z0-9]/.test(pw)) score += 1;
  if (score <= 2) return ['Weak', '#ff453a'];
  if (score <= 3) return ['Fair', '#ffd60a'];
  return ['Strong', '#30d158'];
}

export function mountPasswords(container, winObj) {
  winObj.setTitle('Passwords Vault — Zenith OS');
  let vaultMetaV2 = null;
  let legacyMetaV1 = null;
  let sessionDek = null; // Uint8Array in-memory only while unlocked
  let freshRecoveryKeyToAck = null;
  let entries = [];
  let errorMsg = null;
  let statusMsg = null;
  let mode = 'unlock'; // 'unlock' | 'recover'
  let searchQuery = '';
  let editingId = null;
  let autoLockMinutes = 5;
  let idleTimer = null;
  const revealed = new Set();

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function zeroSession() {
    if (sessionDek) sessionDek.fill(0);
    sessionDek = null;
    entries = [];
    revealed.clear();
    editingId = null;
    clearIdleTimer();
  }

  function resetIdleTimer() {
    clearIdleTimer();
    if (!sessionDek || autoLockMinutes <= 0) return;
    idleTimer = setTimeout(() => {
      zeroSession();
      statusMsg = `Vault auto-locked after ${autoLockMinutes} min of inactivity.`;
      render();
    }, autoLockMinutes * 60000);
  }

  async function loadDecryptedRows(dekBytes) {
    const encryptedRows = await dbGetAll(STORES.VAULT);
    const decrypted = [];
    for (const row of encryptedRows) {
      if (row.deleted) continue;
      if (Number(row.keyVersion || 1) >= 2) {
        try {
          const data = await decryptEntryWithDek(dekBytes, row);
          if (!data.deleted) {
            decrypted.push({
              id: row.id,
              site: data.site || '',
              username: data.username || '',
              password: data.password || '',
              url: data.url || '',
              notes: data.notes || '',
              updatedAt: row.clientUpdatedAt || row.updatedAt || Date.now(),
            });
          }
        } catch {}
      }
    }
    decrypted.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    entries = decrypted;
  }

  async function init() {
    const settings = await getAppData(VAULT_SETTINGS_KEY, {});
    autoLockMinutes = Number(settings?.autoLockMinutes ?? 5);
    vaultMetaV2 = await getAppData(VAULT_META_V2_KEY, null);
    legacyMetaV1 = vaultMetaV2 ? null : await getAppData(VAULT_META_V1_KEY, null);
    render();
  }

  async function unlockWith(passphrase) {
    errorMsg = null;
    statusMsg = null;
    try {
      if (!vaultMetaV2 && legacyMetaV1) {
        // Migrate v1 vault automatically to v2 DEK + Recovery Key
        const check = await decryptVaultRecord(passphrase, legacyMetaV1);
        if (check.check !== 'zenith-vault-ok') throw new Error('Passphrase mismatch');
        const oldRows = await dbGetAll(STORES.VAULT);
        const created = await createVaultWithPassphrase(passphrase);
        vaultMetaV2 = created.meta;
        sessionDek = created.dekBytes;
        freshRecoveryKeyToAck = created.recoveryKey;
        for (const row of oldRows) {
          if (Number(row.keyVersion || 1) === 1 && row.salt && row.iv && row.cipher) {
            const plain = await decryptVaultRecord(passphrase, row);
            const encV2 = await encryptEntryWithDek(sessionDek, plain);
            await dbPut(STORES.VAULT, {
              id: row.id,
              ...encV2,
              deleted: false,
              clientUpdatedAt: row.updatedAt || Date.now(),
              updatedAt: row.updatedAt || Date.now(),
            });
          }
        }
        statusMsg = 'Upgraded vault to Recovery-Key DEK encryption.';
      } else if (!vaultMetaV2) {
        const created = await createVaultWithPassphrase(passphrase);
        vaultMetaV2 = created.meta;
        sessionDek = created.dekBytes;
        freshRecoveryKeyToAck = created.recoveryKey;
      } else {
        sessionDek = await unwrapVaultWithPassphrase(passphrase, vaultMetaV2);
      }

      await loadDecryptedRows(sessionDek);
      resetIdleTimer();
      render();
      bus.emit('vault:changed');
    } catch {
      zeroSession();
      errorMsg = 'Incorrect vault master passphrase.';
      render();
    }
  }

  async function recoverWithKey(recKey, newPass) {
    errorMsg = null;
    statusMsg = null;
    try {
      if (!vaultMetaV2) throw new Error('No v2 vault metadata found.');
      const res = await resetPassphraseWithRecoveryKey(recKey, newPass, vaultMetaV2);
      vaultMetaV2 = res.meta;
      sessionDek = res.dekBytes;
      mode = 'unlock';
      await loadDecryptedRows(sessionDek);
      resetIdleTimer();
      statusMsg = 'Master passphrase updated using recovery key. Vault unlocked.';
      render();
      bus.emit('vault:changed');
    } catch (err) {
      errorMsg = err?.message || 'Invalid recovery key.';
      render();
    }
  }

  async function saveEntry({ id = null, site, username, password, url = '', notes = '' }) {
    if (!sessionDek) return;
    resetIdleTimer();
    const now = Date.now();
    const recordId = id || `vault_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const payload = { site, username, password, url, notes, updatedAt: now };
    const enc = await encryptEntryWithDek(sessionDek, payload);
    await dbPut(STORES.VAULT, {
      id: recordId,
      ...enc,
      deleted: false,
      clientUpdatedAt: now,
      updatedAt: now,
    });
    await loadDecryptedRows(sessionDek);
    editingId = null;
    statusMsg = id ? `Updated "${site}".` : `Encrypted & saved "${site}".`;
    render();
    bus.emit('vault:changed');
  }

  async function deleteEntry(id) {
    if (!sessionDek) return;
    resetIdleTimer();
    const now = Date.now();
    const tombstone = await encryptEntryWithDek(sessionDek, { deleted: true, updatedAt: now });
    await dbPut(STORES.VAULT, {
      id,
      ...tombstone,
      deleted: true,
      clientUpdatedAt: now,
      updatedAt: now,
    });
    entries = entries.filter((x) => x.id !== id);
    if (editingId === id) editingId = null;
    render();
    bus.emit('vault:changed');
  }

  function exportDecryptedJson() {
    if (!sessionDek) return;
    const ok = window.confirm(
      'Export decrypted vault credentials as JSON?\n\nWarning: The downloaded JSON file contains plaintext passwords. Store or transfer it safely and delete copies you no longer need.'
    );
    if (!ok) return;
    const payload = {
      format: 'zenith-vault-export-v1',
      exportedAt: new Date().toISOString(),
      entries: entries.map(({ site, username, password, url, notes }) => ({ site, username, password, url, notes })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zenith-vault-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    statusMsg = 'Exported decrypted JSON backup.';
    render();
  }

  function render() {
    const hasExistingVault = Boolean(vaultMetaV2 || legacyMetaV1);
    if (!sessionDek) {
      container.innerHTML = `
        <div style="flex:1; display:flex; align-items:center; justify-content:center; padding:20px; overflow:auto;">
          <div style="width:100%; max-width:420px; display:flex; flex-direction:column; gap:12px;">
            ${
              mode === 'recover' && vaultMetaV2
                ? `
              <form id="pv-recover-form" class="settings-group">
                <div style="font-size:16px; font-weight:700;">Recover Vault with Recovery Key</div>
                <div style="font-size:12px; color:var(--text-secondary);">
                  Enter your saved <span class="mono">ZVAULT-...</span> recovery key and choose a new master passphrase. All existing encrypted entries remain intact.
                </div>
                <input class="app-input mono" id="pv-rec-key" placeholder="ZVAULT-XXXX-XXXX-..." required />
                <input type="password" class="app-input" id="pv-rec-pass" placeholder="New master passphrase (min 6 chars)" required minlength="6" />
                ${errorMsg ? `<div style="font-size:12px; color:#ff453a;">${escapeHtml(errorMsg)}</div>` : ''}
                <div style="display:flex; gap:8px;">
                  <button class="btn btn-primary" type="submit" style="flex:1;">Reset Passphrase & Unlock</button>
                  <button class="btn btn-secondary" type="button" id="pv-back-unlock">Back</button>
                </div>
              </form>
            `
                : `
              <form id="pv-unlock-form" class="settings-group">
                <div style="font-size:16px; font-weight:700;">${hasExistingVault ? 'Unlock Encrypted Vault' : 'Create Vault Master Passphrase'}</div>
                <div style="font-size:12px; color:var(--text-secondary);">
                  Protected locally via Web Crypto PBKDF2-SHA256 (100,000 rounds) + AES-GCM-256 wrapped Data Encryption Key.
                  ${hasExistingVault ? '' : ' A one-time Recovery Key will be generated after setup.'}
                </div>
                <input type="password" class="app-input" id="pv-master" placeholder="${hasExistingVault ? 'Enter master passphrase' : 'Choose strong master passphrase (min 6 chars)'}" required minlength="6" data-testid="vault_master_input" />
                ${errorMsg ? `<div style="font-size:12px; color:#ff453a;">${escapeHtml(errorMsg)}</div>` : ''}
                ${statusMsg ? `<div style="font-size:12px; color:#30d158;">${escapeHtml(statusMsg)}</div>` : ''}
                <button class="btn btn-primary" type="submit" data-testid="vault_unlock_btn">${hasExistingVault ? 'Unlock Vault' : 'Initialize Vault'}</button>
                ${vaultMetaV2 ? `<button class="btn btn-secondary" type="button" id="pv-go-recover">Forgot passphrase? Use Recovery Key</button>` : ''}
              </form>
            `
            }
            <div style="font-size:11px; color:var(--text-secondary); padding:0 6px; line-height:1.45;">
              Security note: Browser Web Crypto vault keys reside in memory while unlocked and wrap the DEK inside IndexedDB/Firestore ciphertext — this is not a hardware-backed OS keystore.
            </div>
          </div>
        </div>
      `;

      container.querySelector('#pv-unlock-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        unlockWith(container.querySelector('#pv-master').value);
      });
      container.querySelector('#pv-go-recover')?.addEventListener('click', () => {
        mode = 'recover';
        errorMsg = null;
        render();
      });
      container.querySelector('#pv-back-unlock')?.addEventListener('click', () => {
        mode = 'unlock';
        errorMsg = null;
        render();
      });
      container.querySelector('#pv-recover-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        recoverWithKey(
          container.querySelector('#pv-rec-key').value,
          container.querySelector('#pv-rec-pass').value
        );
      });
      return;
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? entries.filter(
          (e) =>
            e.site.toLowerCase().includes(q) ||
            e.username.toLowerCase().includes(q) ||
            (e.url || '').toLowerCase().includes(q) ||
            (e.notes || '').toLowerCase().includes(q)
        )
      : entries;

    const editingItem = editingId ? entries.find((x) => x.id === editingId) : null;

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap; gap:8px;">
          <div style="display:flex; align-items:center; gap:8px;">
            <strong style="font-size:13.5px;">Encrypted Vault (${entries.length})</strong>
            <span class="badge-pill" style="font-size:10.5px;">AES-GCM-256 + DEK</span>
          </div>
          <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
            <label style="font-size:11.5px; color:var(--text-secondary); display:flex; align-items:center; gap:4px;">
              Auto-lock:
              <select class="app-input" id="pv-autolock" style="padding:3px 6px; width:auto; font-size:11.5px;">
                <option value="1" ${autoLockMinutes === 1 ? 'selected' : ''}>1m</option>
                <option value="5" ${autoLockMinutes === 5 ? 'selected' : ''}>5m</option>
                <option value="15" ${autoLockMinutes === 15 ? 'selected' : ''}>15m</option>
                <option value="0" ${autoLockMinutes === 0 ? 'selected' : ''}>Never</option>
              </select>
            </label>
            <button class="btn btn-secondary" id="pv-import-btn" title="Import JSON">Import</button>
            <button class="btn btn-secondary" id="pv-export-btn" title="Export Backup">Export</button>
            <button class="btn btn-secondary" id="pv-sync-btn" title="Sync Encrypted Vault">Sync</button>
            <button class="btn btn-primary" id="pv-lock">Lock</button>
            <input type="file" id="pv-import-file" accept=".json" hidden />
          </div>
        </div>

        <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px;">
          ${
            freshRecoveryKeyToAck
              ? `
            <div class="settings-group" style="margin:0; border:1px solid #ffd60a; background:rgba(255,214,10,0.08);">
              <div style="font-weight:700; color:#ffd60a; font-size:13px;">Save Your One-Time Recovery Key</div>
              <div style="font-size:12px; color:var(--text-secondary);">
                If you forget your master passphrase, this Recovery Key is the ONLY way to unwrap and recover your synced credentials. It is never stored in plaintext.
              </div>
              <div class="mono" style="padding:8px 10px; border-radius:8px; background:rgba(0,0,0,0.35); font-size:12.5px; user-select:all;">${escapeHtml(freshRecoveryKeyToAck)}</div>
              <div style="display:flex; gap:8px;">
                <button class="btn btn-primary" id="pv-copy-rec">Copy Recovery Key</button>
                <button class="btn btn-secondary" id="pv-ack-rec">I've Saved It</button>
              </div>
            </div>
          `
              : ''
          }

          ${statusMsg ? `<div style="font-size:12px; color:#30d158; padding:4px 8px;">${escapeHtml(statusMsg)}</div>` : ''}

          <form id="pv-add-form" class="settings-group" style="margin:0;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <div style="font-weight:700; font-size:13px;">${editingItem ? `Edit: ${escapeHtml(editingItem.site)}` : 'Add Credential'}</div>
              ${editingItem ? `<button type="button" class="btn btn-secondary" id="pv-cancel-edit">Cancel Edit</button>` : ''}
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <input class="app-input" id="pv-site" placeholder="Service / Domain (e.g. github.com)" value="${escapeHtml(editingItem?.site || '')}" required />
              <input class="app-input" id="pv-user" placeholder="Username / Email" value="${escapeHtml(editingItem?.username || '')}" required />
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
              <input class="app-input" id="pv-url" placeholder="Login URL (optional, https://...)" value="${escapeHtml(editingItem?.url || '')}" />
              <input class="app-input" id="pv-notes" placeholder="Secure notes (optional)" value="${escapeHtml(editingItem?.notes || '')}" />
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              <input class="app-input mono" id="pv-sec" placeholder="Password" value="${escapeHtml(editingItem?.password || '')}" required style="flex:1;" />
              <button type="button" class="btn btn-secondary" id="pv-gen">Generate</button>
              <button type="submit" class="btn btn-primary">${editingItem ? 'Save Changes' : 'Encrypt & Save'}</button>
            </div>
            <div id="pv-strength" style="font-size:11.5px; color:var(--text-secondary);"></div>
          </form>

          <div style="display:flex; gap:8px; align-items:center;">
            <input class="app-input" id="pv-search" placeholder="Search services, usernames, URLs, notes..." value="${escapeHtml(searchQuery)}" style="flex:1;" />
          </div>

          ${
            filtered.length === 0
              ? `<div style="padding:20px; text-align:center; color:var(--text-secondary); font-size:12.5px;">No matching credentials in vault.</div>`
              : filtered
                  .map((e) => {
                    const shown = revealed.has(e.id);
                    const [sLbl, sCol] = estimatePasswordStrength(e.password);
                    return `
                  <div class="settings-row" style="padding:10px 12px; border:1px solid var(--divider); border-radius:10px; gap:10px; align-items:flex-start;">
                    <div style="flex:1; min-width:0;">
                      <div style="font-weight:700;">${escapeHtml(e.site)} <span style="font-size:11px; color:${sCol};">(${sLbl})</span></div>
                      <div style="font-size:12px; color:var(--text-secondary);">${escapeHtml(e.username)}${e.url ? ` · <span class="mono">${escapeHtml(e.url)}</span>` : ''}</div>
                      <div class="mono" style="font-size:12px; margin-top:3px;">${shown ? escapeHtml(e.password) : '••••••••••••'}</div>
                      ${shown && e.notes ? `<div style="font-size:11.5px; color:var(--text-secondary); margin-top:4px;">Note: ${escapeHtml(e.notes)}</div>` : ''}
                    </div>
                    <div style="display:flex; gap:5px; flex-wrap:wrap;">
                      <button class="btn btn-secondary pv-rev" data-id="${escapeHtml(e.id)}">${shown ? 'Hide' : 'Show'}</button>
                      <button class="btn btn-secondary pv-edit" data-id="${escapeHtml(e.id)}">Edit</button>
                      <button class="btn btn-primary pv-copy" data-id="${escapeHtml(e.id)}">Copy</button>
                      <button class="btn btn-danger pv-del" data-id="${escapeHtml(e.id)}">×</button>
                    </div>
                  </div>`;
                  })
                  .join('')
          }

          <div style="font-size:11px; color:var(--text-secondary); padding:4px 2px;">
            Sync security: Only PBKDF2/AES-GCM wrapped DEKs and encrypted blobs leave this device. Master passphrases and Recovery Keys are never transmitted or logged.
          </div>
        </div>
      </div>
    `;

    const secIn = container.querySelector('#pv-sec');
    const strEl = container.querySelector('#pv-strength');
    const updStr = () => {
      const [lbl, col] = estimatePasswordStrength(secIn.value);
      strEl.innerHTML = secIn.value ? `Strength: <strong style="color:${col};">${lbl}</strong>` : '';
    };
    updStr();
    secIn.addEventListener('input', () => {
      resetIdleTimer();
      updStr();
    });

    container.querySelector('#pv-gen').addEventListener('click', () => {
      resetIdleTimer();
      secIn.value = generateSecurePassword(18);
      updStr();
    });
    container.querySelector('#pv-lock').addEventListener('click', () => {
      zeroSession();
      render();
    });
    container.querySelector('#pv-autolock').addEventListener('change', async (e) => {
      autoLockMinutes = Number(e.target.value || 5);
      await setAppData(VAULT_SETTINGS_KEY, { autoLockMinutes });
      resetIdleTimer();
    });
    container.querySelector('#pv-copy-rec')?.addEventListener('click', () => {
      copyTextEverywhere(freshRecoveryKeyToAck, 'Vault Recovery Key', true);
    });
    container.querySelector('#pv-ack-rec')?.addEventListener('click', () => {
      freshRecoveryKeyToAck = null;
      render();
    });
    container.querySelector('#pv-cancel-edit')?.addEventListener('click', () => {
      editingId = null;
      render();
    });
    container.querySelector('#pv-search').addEventListener('input', (e) => {
      resetIdleTimer();
      searchQuery = e.target.value;
      const pos = e.target.selectionStart || searchQuery.length;
      render();
      const nextInput = container.querySelector('#pv-search');
      if (nextInput) {
        nextInput.focus();
        try {
          nextInput.setSelectionRange(pos, pos);
        } catch {}
      }
    });
    container.querySelector('#pv-export-btn').addEventListener('click', exportDecryptedJson);
    container.querySelector('#pv-import-btn').addEventListener('click', () => {
      container.querySelector('#pv-import-file').click();
    });
    container.querySelector('#pv-import-file').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f || !sessionDek) return;
      try {
        const parsed = JSON.parse(await f.text());
        const list = Array.isArray(parsed?.entries) ? parsed.entries : Array.isArray(parsed) ? parsed : [];
        let imported = 0;
        for (const item of list) {
          if (item && item.site && item.password) {
            const now = Date.now() + imported;
            const id = `vault_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
            const enc = await encryptEntryWithDek(sessionDek, {
              site: String(item.site).slice(0, 140),
              username: String(item.username || '').slice(0, 140),
              password: String(item.password),
              url: String(item.url || '').slice(0, 500),
              notes: String(item.notes || '').slice(0, 1000),
              updatedAt: now,
            });
            await dbPut(STORES.VAULT, { id, ...enc, deleted: false, clientUpdatedAt: now, updatedAt: now });
            imported += 1;
          }
        }
        await loadDecryptedRows(sessionDek);
        statusMsg = `Imported ${imported} encrypted credential(s).`;
        render();
        bus.emit('vault:changed');
      } catch (err) {
        statusMsg = `Import failed: ${err?.message || 'Invalid JSON'}`;
        render();
      }
    });
    container.querySelector('#pv-sync-btn').addEventListener('click', () => {
      bus.emit('sync:trigger-now', { reason: 'vault' });
      statusMsg = 'Triggered encrypted vault sync via Cloud Sync.';
      render();
    });

    container.querySelector('#pv-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      await saveEntry({
        id: editingId,
        site: container.querySelector('#pv-site').value.trim(),
        username: container.querySelector('#pv-user').value.trim(),
        password: secIn.value,
        url: container.querySelector('#pv-url').value.trim(),
        notes: container.querySelector('#pv-notes').value.trim(),
      });
    });

    container.querySelectorAll('.pv-rev').forEach((b) =>
      b.addEventListener('click', () => {
        resetIdleTimer();
        if (revealed.has(b.dataset.id)) revealed.delete(b.dataset.id);
        else revealed.add(b.dataset.id);
        render();
      })
    );
    container.querySelectorAll('.pv-edit').forEach((b) =>
      b.addEventListener('click', () => {
        resetIdleTimer();
        editingId = b.dataset.id;
        render();
      })
    );
    container.querySelectorAll('.pv-copy').forEach((b) =>
      b.addEventListener('click', async () => {
        resetIdleTimer();
        const it = entries.find((x) => x.id === b.dataset.id);
        if (it) await copyTextEverywhere(it.password, `Vault: ${it.site}`, true);
      })
    );
    container.querySelectorAll('.pv-del').forEach((b) =>
      b.addEventListener('click', async () => {
        await deleteEntry(b.dataset.id);
      })
    );
  }

  const onSyncPull = async () => {
    if (sessionDek) {
      await loadDecryptedRows(sessionDek);
      render();
    }
  };
  const offVaultSync = bus.on('vault:synced', onSyncPull);
  const origClose = winObj.onClose;
  winObj.onClose = () => {
    offVaultSync();
    zeroSession();
    if (typeof origClose === 'function') origClose();
  };

  init();
}
