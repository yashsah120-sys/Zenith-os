/**
 * Zenith OS Application Runtime
 * Manages manifest validation, lifecycle transitions, instance tracking,
 * error isolation, suspension, and resource cleanup.
 */

import { bus, OS_EVENTS } from './events.js';
import { recordDiagnosticEvent } from './storage.js';
import { createAppContext } from './system-api.js';
import { permissions, TRUST_TIERS } from './permissions.js';
import { services } from './services.js';
import { vfs, ROOT_IDS } from './fs.js';

export const APP_LIFECYCLE = Object.freeze({
  REGISTERED: 'registered',
  AVAILABLE: 'available',
  LAUNCHING: 'launching',
  RUNNING: 'running',
  SUSPENDED: 'suspended',
  CLOSING: 'closing',
  CLOSED: 'closed',
  FAILED: 'failed',
});

export const PLATFORM_VERSION = '27.5';

function compareSemverPrefix(a = '27.0', b = PLATFORM_VERSION) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export function validateAppManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return { valid: false, errors: ['Manifest must be an object.'] };
  }
  if (!manifest.id || typeof manifest.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{1,48}$/i.test(manifest.id)) {
    errors.push(`Invalid application ID "${String(manifest.id || '')}".`);
  }
  if (!manifest.name || typeof manifest.name !== 'string' || manifest.name.trim().length < 2) {
    errors.push('Missing or invalid "name".');
  }
  if (manifest.version && !/^\d+\.\d+(\.\d+)?$/.test(String(manifest.version))) {
    errors.push(`Invalid semver "version": "${manifest.version}".`);
  }
  if (!manifest.entry || (typeof manifest.entry.mount !== 'function' && typeof manifest.entry.html !== 'string')) {
    errors.push('Manifest requires entry.mount function or entry.html payload.');
  }
  if (manifest.minPlatformVersion && compareSemverPrefix(manifest.minPlatformVersion, PLATFORM_VERSION) > 0) {
    errors.push(`Requires platform ${manifest.minPlatformVersion} (current ${PLATFORM_VERSION}).`);
  }
  if (manifest.permissions && !Array.isArray(manifest.permissions)) {
    errors.push('"permissions" must be an array.');
  }
  return { valid: errors.length === 0, errors };
}

/**
 * Migration adapter converting legacy registry entries ({ id, name, mount, defaultWidth... })
 * cleanly into full AetherOS 27 Application Manifests without forcing immediate app rewrites.
 */
export function normalizeAppManifest(def, overrides = {}) {
  if (!def || typeof def !== 'object') return null;
  const entryMount = typeof def.mount === 'function' ? def.mount : def.entry?.mount;
  const entryHtml = def.entry?.html;
  const manifest = {
    id: def.id,
    name: def.name,
    version: def.version || '1.0.0',
    description: def.description || def.desc || `${def.name} for Zenith OS`,
    icon: def.icon || '',
    category: def.category || 'Utilities',
    trustTier: def.trustTier || (def.isCustom ? TRUST_TIERS.INSTALLED : TRUST_TIERS.BUILTIN),
    requiredServices: Array.isArray(def.requiredServices) ? def.requiredServices : ['storage', 'events', 'wm'],
    optionalServices: Array.isArray(def.optionalServices) ? def.optionalServices : ['fs', 'notifications', 'clipboard'],
    supportedFileTypes: Array.isArray(def.supportedFileTypes) ? def.supportedFileTypes : [],
    supportedActions: Array.isArray(def.supportedActions) ? def.supportedActions : [],
    offlineCapable: def.offlineCapable !== undefined ? Boolean(def.offlineCapable) : !def.isCustom,
    permissions: Array.isArray(def.permissions)
      ? def.permissions
      : def.isCustom
      ? ['storage.app']
      : ['fs.read', 'fs.write', 'storage.app', 'notifications', 'clipboard', 'ipc.share'],
    windowConfig: {
      defaultWidth: def.windowConfig?.defaultWidth || def.defaultWidth || 760,
      defaultHeight: def.windowConfig?.defaultHeight || def.defaultHeight || 520,
      minWidth: def.windowConfig?.minWidth || def.minWidth || 280,
      minHeight: def.windowConfig?.minHeight || def.minHeight || 220,
      multiWindow: Boolean(def.windowConfig?.multiWindow ?? def.multiWindow),
      dockPinned: Boolean(def.windowConfig?.dockPinned ?? def.dockPinned),
    },
    minPlatformVersion: def.minPlatformVersion || '27.0',
    developer: def.developer || 'Zenith OS Team',
    isCustom: Boolean(def.isCustom),
    entry: entryMount ? { mount: entryMount } : { html: entryHtml || '' },
    ...overrides,
  };
  return manifest;
}

class ApplicationRuntime {
  constructor() {
    this.manifests = new Map();
    this.instances = new Map(); // instanceId -> { instanceId, appId, windowId, state, startedAt, error, ctx, ... }
    this.failures = [];
    this.wm = null;
  }

  attachWindowManager(wm) {
    this.wm = wm;
  }

  registerApp(rawManifest, { replace = false } = {}) {
    const manifest = rawManifest.entry ? rawManifest : normalizeAppManifest(rawManifest);
    const check = validateAppManifest(manifest);
    if (!check.valid) {
      throw new Error(`Manifest rejected for "${rawManifest?.id || 'unknown'}": ${check.errors.join(' ')}`);
    }
    if (this.manifests.has(manifest.id) && !replace) {
      throw new Error(`Conflicting duplicate app registration "${manifest.id}"`);
    }
    this.manifests.set(manifest.id, {
      manifest,
      state: APP_LIFECYCLE.AVAILABLE,
      registeredAt: Date.now(),
    });
    permissions.registerManifestPermissions(manifest);
    return manifest;
  }

  getManifest(appId) {
    return this.manifests.get(appId)?.manifest || null;
  }

  listRegisteredApps() {
    return [...this.manifests.values()].map((r) => ({
      id: r.manifest.id,
      name: r.manifest.name,
      version: r.manifest.version,
      category: r.manifest.category,
      trustTier: r.manifest.trustTier,
      multiWindow: r.manifest.windowConfig.multiWindow,
      state: r.state,
    }));
  }

  getRunningInstances(appId = null) {
    const all = [...this.instances.values()];
    return appId ? all.filter((i) => i.appId === appId) : all;
  }

  getRecentFailures() {
    return [...this.failures];
  }

  createInstanceRecord(manifest, winObj) {
    const instanceId = `inst_${manifest.id}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    // Verify required services
    const missingServices = (manifest.requiredServices || []).filter((s) => services.has && !services.has(s) && services.list().length > 0);
    const rec = {
      instanceId,
      appId: manifest.id,
      windowId: winObj?.id || null,
      manifest,
      state: APP_LIFECYCLE.LAUNCHING,
      startedAt: Date.now(),
      suspendedAt: null,
      error: null,
      missingServices,
      ctx: null,
      winObj,
    };
    const ctx = createAppContext({
      manifest,
      instanceId,
      winObj,
      getLifecycleState: () => rec.state,
    });
    rec.ctx = ctx;
    this.instances.set(instanceId, rec);
    return rec;
  }

  markRunning(instanceId) {
    const rec = this.instances.get(instanceId);
    if (!rec) return;
    rec.state = APP_LIFECYCLE.RUNNING;
    bus.emit(OS_EVENTS.APP_LAUNCHED, { appId: rec.appId, instanceId, windowId: rec.windowId }, { source: 'runtime' });
  }

  async suspendInstance(instanceId) {
    const rec = this.instances.get(instanceId);
    if (!rec || rec.state !== APP_LIFECYCLE.RUNNING) return { ok: false, reason: 'not_running' };
    const res = await rec.ctx.suspend();
    if (!res.ok) return res;
    rec.state = APP_LIFECYCLE.SUSPENDED;
    rec.suspendedAt = Date.now();
    if (rec.winObj && !rec.winObj.minimized && this.wm) {
      this.wm.minimize(rec.winObj.id);
    }
    bus.emit(OS_EVENTS.APP_SUSPENDED, { appId: rec.appId, instanceId }, { source: 'runtime' });
    return { ok: true };
  }

  async resumeInstance(instanceId) {
    const rec = this.instances.get(instanceId);
    if (!rec || rec.state !== APP_LIFECYCLE.SUSPENDED) return { ok: false };
    await rec.ctx.resume();
    rec.state = APP_LIFECYCLE.RUNNING;
    rec.suspendedAt = null;
    if (rec.winObj && this.wm) {
      if (rec.winObj.minimized) this.wm.restore(rec.winObj.id);
      this.wm.focus(rec.winObj.id);
    }
    bus.emit(OS_EVENTS.APP_RESUMED, { appId: rec.appId, instanceId }, { source: 'runtime' });
    return { ok: true };
  }

  handleFailure(instanceId, err) {
    const rec = this.instances.get(instanceId);
    const message = err?.message || String(err || 'Unknown application error');
    const stack = err?.stack || '';
    const failureRecord = {
      id: `fail_${Date.now().toString(36)}`,
      instanceId,
      appId: rec?.appId || 'unknown',
      appName: rec?.manifest?.name || 'Application',
      message,
      stack: String(stack).slice(0, 600),
      at: Date.now(),
    };
    this.failures.unshift(failureRecord);
    if (this.failures.length > 40) this.failures.length = 40;
    recordDiagnosticEvent('app_failure', failureRecord);

    if (rec) {
      rec.state = APP_LIFECYCLE.FAILED;
      rec.error = failureRecord;
      const recoveryDraft = rec.ctx?.getRecoveryDraft?.() || null;
      try {
        rec.ctx?.dispose();
      } catch {}
      bus.emit(OS_EVENTS.APP_FAILED, { appId: rec.appId, instanceId, message }, { source: 'runtime' });

      // Render isolated crash recovery view inside only this app window
      if (rec.winObj?.contentEl) {
        this.renderCrashView(rec.winObj, rec.manifest, failureRecord, recoveryDraft);
      }
    }
    return failureRecord;
  }

  renderCrashView(winObj, manifest, failure, recoveryDraft) {
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    winObj.contentEl.innerHTML = `
      <div class="app-scroll" style="display:flex;flex-direction:column;gap:12px;justify-content:center;align-items:center;height:100%;text-align:center;padding:24px;">
        <div style="width:54px;height:54px;border-radius:14px;background:rgba(255,69,58,0.16);color:#ff453a;display:flex;align-items:center;justify-content:center;font-size:26px;font-weight:800;">!</div>
        <div>
          <h3 style="margin:0 0 4px;">${esc(manifest?.name || winObj.title)} encountered an error</h3>
          <div style="font-size:12.5px;color:var(--text-secondary);max-width:440px;">
            This window was isolated so other Zenith OS applications and your desktop remain unaffected.
          </div>
        </div>
        <div class="settings-group" style="width:100%;max-width:480px;text-align:left;border-color:rgba(255,69,58,0.4);">
          <div style="font-weight:700;font-size:12px;color:#ff453a;">${esc(failure.message)}</div>
          ${failure.stack ? `<pre style="margin:4px 0 0;font-size:11px;font-family:var(--font-mono);color:var(--text-secondary);overflow:auto;max-height:110px;white-space:pre-wrap;">${esc(failure.stack)}</pre>` : ''}
        </div>
        ${
          recoveryDraft
            ? `<div class="settings-group" style="width:100%;max-width:480px;text-align:left;">
                 <div style="font-weight:700;font-size:12px;">Preserved Unsaved Draft</div>
                 <pre style="margin:4px 0 0;font-size:11px;font-family:var(--font-mono);max-height:90px;overflow:auto;white-space:pre-wrap;">${esc(typeof recoveryDraft === 'string' ? recoveryDraft : JSON.stringify(recoveryDraft, null, 2))}</pre>
               </div>`
            : ''
        }
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
          <button class="btn btn-primary" id="crash-restart">Retry ${esc(manifest?.name || 'App')}</button>
          <button class="btn btn-secondary" id="crash-clean-restart">Clean Reload Window</button>
          ${recoveryDraft ? `<button class="btn btn-secondary" id="crash-save-draft">Save Draft to Documents</button>` : ''}
          <button class="btn btn-secondary" id="crash-diag">Open Power & Diagnostics</button>
          <button class="btn btn-secondary" id="crash-close">Close Window</button>
        </div>
      </div>
    `;
    winObj.contentEl.querySelector('#crash-restart')?.addEventListener('click', () => {
      this.restartWindow(winObj.id, { preserveContext: true });
    });
    winObj.contentEl.querySelector('#crash-clean-restart')?.addEventListener('click', () => {
      this.restartWindow(winObj.id, { preserveContext: false });
    });
    winObj.contentEl.querySelector('#crash-save-draft')?.addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      const text = typeof recoveryDraft === 'string' ? recoveryDraft : JSON.stringify(recoveryDraft, null, 2);
      const fname = `Crash-Draft-${manifest?.id || 'app'}-${Date.now().toString(36)}.txt`;
      await vfs.createFile(ROOT_IDS.DOCUMENTS, fname, text, 'text/plain');
      btn.textContent = `Saved ${fname}`;
    });
    winObj.contentEl.querySelector('#crash-diag')?.addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'monitor' });
    });
    winObj.contentEl.querySelector('#crash-close')?.addEventListener('click', () => {
      this.wm?.close(winObj.id, { force: true });
    });
  }

  restartWindow(winId, { preserveContext = true } = {}) {
    const winObj = this.wm?.windows?.get(winId);
    if (!winObj) return;
    const appId = winObj.appId;
    const savedContext = preserveContext ? winObj.lastLaunchContext || null : null;
    this.wm.close(winId, { force: true });
    bus.emit('app:launch', { appId, context: savedContext });
  }

  closeInstance(instanceId) {
    const rec = this.instances.get(instanceId);
    if (!rec) return;
    rec.state = APP_LIFECYCLE.CLOSING;
    try {
      rec.ctx?.dispose();
    } catch {}
    rec.state = APP_LIFECYCLE.CLOSED;
    this.instances.delete(instanceId);
    bus.emit(OS_EVENTS.APP_CLOSED, { appId: rec.appId, instanceId, windowId: rec.windowId }, { source: 'runtime' });
  }
}

export const runtime = new ApplicationRuntime();
