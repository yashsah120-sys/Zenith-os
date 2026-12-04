/**
 * Zenith OS Permission & Trust Manager
 * Enforces explicit runtime permissions and distinguishes Trust Tiers:
 * core | builtin | installed | extension | untrusted
 */

import { STORES, dbGet, dbGetAll, dbPut, dbDelete } from './storage.js';
import { bus } from './events.js';
import { dialogService } from './dialogs.js';

export const TRUST_TIERS = Object.freeze({
  CORE: 'core',
  BUILTIN: 'builtin',
  INSTALLED: 'installed',
  EXTENSION: 'extension',
  UNTRUSTED: 'untrusted',
});

export const PERMISSION_CATALOG = Object.freeze({
  'fs.read': {
    label: 'Read Selected Files',
    description: 'Read files and folders inside the Zenith OS virtual filesystem.',
    sensitive: false,
  },
  'fs.write': {
    label: 'Modify & Save Files',
    description: 'Create, edit, rename, move, or delete files inside Zenith Drive.',
    sensitive: true,
  },
  'storage.app': {
    label: 'Application Storage',
    description: 'Store preferences, documents, and state inside your own app namespace.',
    sensitive: false,
  },
  notifications: {
    label: 'Create Notifications',
    description: 'Post alerts and status banners into Notification Center.',
    sensitive: false,
  },
  clipboard: {
    label: 'Universal Clipboard Access',
    description: 'Copy or paste text and supported image data via Zenith Clipboard.',
    sensitive: true,
  },
  'device.media': {
    label: 'Browser Camera / Microphone',
    description: 'Request browser camera or microphone access through Web APIs (subject to browser approval).',
    sensitive: true,
  },
  network: {
    label: 'Network Capabilities',
    description: 'Open external links or fetch online resources when connected.',
    sensitive: false,
  },
  automation: {
    label: 'Automation Actions',
    description: 'Register or trigger workflow actions inside Automations.',
    sensitive: true,
  },
  'ipc.share': {
    label: 'Inter-App Handoff & Sharing',
    description: 'Send content to or launch companion Zenith OS applications.',
    sensitive: false,
  },
});

const DEFAULT_BUILTIN_GRANTS = [
  'fs.read',
  'fs.write',
  'storage.app',
  'notifications',
  'clipboard',
  'ipc.share',
  'network',
];

class PermissionManager {
  constructor() {
    this._cache = new Map(); // appId -> { appId, trustTier, granted: Set, denied: Set, updatedAt }
    this._manifests = new Map();
  }

  async init() {
    this._cache.clear();
    try {
      const rows = await dbGetAll(STORES.PERMISSIONS);
      for (const r of rows) {
        if (r && r.id) {
          this._cache.set(r.id, {
            id: r.id,
            trustTier: r.trustTier || TRUST_TIERS.BUILTIN,
            granted: new Set(Array.isArray(r.granted) ? r.granted : []),
            denied: new Set(Array.isArray(r.denied) ? r.denied : []),
            updatedAt: r.updatedAt || Date.now(),
          });
        }
      }
    } catch {}
    return this;
  }

  registerManifestPermissions(manifest) {
    if (!manifest?.id) return;
    this._manifests.set(manifest.id, manifest);
    if (!this._cache.has(manifest.id)) {
      const tier = manifest.trustTier || TRUST_TIERS.BUILTIN;
      const declared = Array.isArray(manifest.permissions) ? manifest.permissions : [];
      let initialGrants = [];
      if (tier === TRUST_TIERS.CORE) {
        initialGrants = Object.keys(PERMISSION_CATALOG);
      } else if (tier === TRUST_TIERS.BUILTIN) {
        initialGrants = declared.length > 0 ? declared : DEFAULT_BUILTIN_GRANTS;
      } else if (tier === TRUST_TIERS.INSTALLED) {
        initialGrants = declared.filter((p) => !PERMISSION_CATALOG[p]?.sensitive);
      } else {
        // extension / untrusted: zero automatic sensitive grants
        initialGrants = [];
      }
      this._cache.set(manifest.id, {
        id: manifest.id,
        trustTier: tier,
        granted: new Set(initialGrants.filter((p) => p in PERMISSION_CATALOG)),
        denied: new Set(),
        updatedAt: Date.now(),
      });
    }
  }

  getTrustTier(appId) {
    return this._manifests.get(appId)?.trustTier || this._cache.get(appId)?.trustTier || TRUST_TIERS.UNTRUSTED;
  }

  has(appId, perm) {
    if (!perm || !(perm in PERMISSION_CATALOG)) return false;
    const tier = this.getTrustTier(appId);
    if (tier === TRUST_TIERS.CORE) return true;
    const rec = this._cache.get(appId);
    if (!rec) return false;
    if (rec.denied.has(perm)) return false;
    return rec.granted.has(perm);
  }

  async _persist(appId) {
    const rec = this._cache.get(appId);
    if (!rec) return;
    await dbPut(STORES.PERMISSIONS, {
      id: appId,
      trustTier: rec.trustTier,
      granted: [...rec.granted],
      denied: [...rec.denied],
      updatedAt: Date.now(),
    }).catch(() => {});
  }

  async grant(appId, perm) {
    if (!(perm in PERMISSION_CATALOG)) throw new Error(`Unknown permission "${perm}"`);
    let rec = this._cache.get(appId);
    if (!rec) {
      rec = { id: appId, trustTier: this.getTrustTier(appId), granted: new Set(), denied: new Set(), updatedAt: Date.now() };
      this._cache.set(appId, rec);
    }
    rec.denied.delete(perm);
    rec.granted.add(perm);
    rec.updatedAt = Date.now();
    await this._persist(appId);
    bus.emit('permissions:changed', { appId, perm, granted: true }, { source: 'permissions' });
    return true;
  }

  async revoke(appId, perm) {
    if (this.getTrustTier(appId) === TRUST_TIERS.CORE) return false;
    let rec = this._cache.get(appId);
    if (!rec) {
      rec = { id: appId, trustTier: this.getTrustTier(appId), granted: new Set(), denied: new Set(), updatedAt: Date.now() };
      this._cache.set(appId, rec);
    }
    rec.granted.delete(perm);
    rec.denied.add(perm);
    rec.updatedAt = Date.now();
    await this._persist(appId);
    bus.emit('permissions:changed', { appId, perm, granted: false }, { source: 'permissions' });
    return true;
  }

  async reset(appId) {
    this._cache.delete(appId);
    await dbDelete(STORES.PERMISSIONS, appId).catch(() => {});
    const manifest = this._manifests.get(appId);
    if (manifest) this.registerManifestPermissions(manifest);
    bus.emit('permissions:changed', { appId, reset: true }, { source: 'permissions' });
  }

  getAppPermissionsSummary(appId) {
    const tier = this.getTrustTier(appId);
    const manifest = this._manifests.get(appId);
    const declared = manifest?.permissions || Object.keys(PERMISSION_CATALOG);
    const rec = this._cache.get(appId);
    return Object.entries(PERMISSION_CATALOG).map(([id, meta]) => ({
      id,
      label: meta.label,
      description: meta.description,
      sensitive: meta.sensitive,
      declared: declared.includes(id),
      granted: this.has(appId, id),
      denied: Boolean(rec?.denied.has(id)),
      locked: tier === TRUST_TIERS.CORE,
    }));
  }

  async requestPermission(appId, perm, { reason = '', promptUser = true } = {}) {
    if (this.has(appId, perm)) return true;
    const tier = this.getTrustTier(appId);
    if (tier === TRUST_TIERS.UNTRUSTED && PERMISSION_CATALOG[perm]?.sensitive) {
      return false;
    }
    const rec = this._cache.get(appId);
    if (rec?.denied.has(perm)) return false;

    if (!promptUser || typeof document === 'undefined') return false;
    const manifest = this._manifests.get(appId);
    const meta = PERMISSION_CATALOG[perm] || { label: perm, description: '' };
    const allowed = await dialogService.permissionRequest({
      appName: manifest?.name || appId,
      permissionId: perm,
      permissionLabel: meta.label,
      reason: reason || meta.description,
      trustTier: tier,
    });
    if (allowed) {
      await this.grant(appId, perm);
      return true;
    } else {
      await this.revoke(appId, perm);
      return false;
    }
  }

  async assertOrRequest(appId, perm, reason = '') {
    if (this.has(appId, perm)) return true;
    const ok = await this.requestPermission(appId, perm, { reason, promptUser: true });
    if (!ok) {
      throw new Error(`Permission denied: "${appId}" lacks "${perm}". Review in Settings → Privacy & Permissions.`);
    }
    return true;
  }
}

export const permissions = new PermissionManager();
