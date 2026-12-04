/**
 * AetherOS 27 Core Service Registry
 * Central lifecycle & dependency manager for operating system services.
 */

export const SERVICE_STATUS = Object.freeze({
  REGISTERED: 'registered',
  INITIALIZING: 'initializing',
  RUNNING: 'running',
  DEGRADED: 'degraded',
  STOPPED: 'stopped',
  FAILED: 'failed',
});

class ServiceRegistry {
  constructor() {
    this._descriptors = new Map();
    this._startupErrors = [];
    this.safeMode = false;
  }

  register(descriptor) {
    if (!descriptor || typeof descriptor.id !== 'string' || !/^[a-z0-9_-]{2,40}$/i.test(descriptor.id)) {
      throw new Error(`Invalid service id "${String(descriptor?.id)}"`);
    }
    if (this._descriptors.has(descriptor.id)) {
      throw new Error(`Duplicate service registration "${descriptor.id}"`);
    }
    const record = {
      id: descriptor.id,
      name: descriptor.name || descriptor.id,
      version: descriptor.version || '1.0.0',
      description: descriptor.description || '',
      owner: descriptor.owner || 'kernel',
      essential: descriptor.essential !== false,
      dependencies: Array.isArray(descriptor.dependencies) ? [...descriptor.dependencies] : [],
      init: typeof descriptor.init === 'function' ? descriptor.init : async () => descriptor.api || {},
      shutdown: typeof descriptor.shutdown === 'function' ? descriptor.shutdown : async () => {},
      api: descriptor.api || null,
      status: SERVICE_STATUS.REGISTERED,
      lastError: null,
      startedAt: null,
    };
    this._descriptors.set(record.id, record);
    return record;
  }

  resolveInitOrder() {
    const visited = new Set();
    const visiting = new Set();
    const order = [];

    const visit = (id) => {
      if (visited.has(id)) return;
      if (visiting.has(id)) {
        throw new Error(`Circular service dependency involving "${id}"`);
      }
      const rec = this._descriptors.get(id);
      if (!rec) {
        throw new Error(`Missing service dependency "${id}"`);
      }
      visiting.add(id);
      for (const dep of rec.dependencies) {
        visit(dep);
      }
      visiting.delete(id);
      visited.add(id);
      order.push(rec);
    };

    for (const id of this._descriptors.keys()) {
      visit(id);
    }
    return order;
  }

  async initAll({ safeMode = false } = {}) {
    this.safeMode = Boolean(safeMode);
    this._startupErrors = [];
    const order = this.resolveInitOrder();

    for (const rec of order) {
      if (this.safeMode && !rec.essential) {
        rec.status = SERVICE_STATUS.STOPPED;
        rec.lastError = 'Skipped in Safe Recovery Mode';
        continue;
      }
      await this._startRecord(rec);
    }

    return {
      ok: this._startupErrors.filter((e) => e.essential).length === 0,
      safeMode: this.safeMode,
      errors: [...this._startupErrors],
      services: this.list(),
    };
  }

  async _startRecord(rec) {
    // Verify dependencies succeeded cleanly if essential
    const failedDeps = rec.dependencies
      .map((d) => this._descriptors.get(d))
      .filter((d) => !d || d.status === SERVICE_STATUS.FAILED);

    if (failedDeps.length > 0 && rec.essential) {
      const msg = `Blocked by failed dependency: ${failedDeps.map((d) => d?.id || 'unknown').join(', ')}`;
      rec.status = SERVICE_STATUS.FAILED;
      rec.lastError = msg;
      this._startupErrors.push({ id: rec.id, name: rec.name, essential: rec.essential, error: msg, at: Date.now() });
      return;
    }

    rec.status = SERVICE_STATUS.INITIALIZING;
    rec.lastError = null;
    try {
      const result = await rec.init({
        safeMode: this.safeMode,
        getService: (id) => this.get(id),
      });
      if (result && typeof result === 'object') {
        rec.api = result;
      }
      rec.status = failedDeps.length > 0 ? SERVICE_STATUS.DEGRADED : SERVICE_STATUS.RUNNING;
      rec.startedAt = Date.now();
    } catch (err) {
      const msg = err?.message || String(err);
      rec.status = SERVICE_STATUS.FAILED;
      rec.lastError = msg;
      this._startupErrors.push({ id: rec.id, name: rec.name, essential: rec.essential, error: msg, at: Date.now() });
    }
  }

  async restart(id) {
    const rec = this._descriptors.get(id);
    if (!rec) throw new Error(`Unknown service "${id}"`);
    try {
      await rec.shutdown();
    } catch {}
    await this._startRecord(rec);
    return {
      id: rec.id,
      status: rec.status,
      lastError: rec.lastError,
    };
  }

  get(id) {
    const rec = this._descriptors.get(id);
    if (!rec || (rec.status !== SERVICE_STATUS.RUNNING && rec.status !== SERVICE_STATUS.DEGRADED)) {
      return null;
    }
    return rec.api;
  }

  has(id) {
    const rec = this._descriptors.get(id);
    return Boolean(rec && (rec.status === SERVICE_STATUS.RUNNING || rec.status === SERVICE_STATUS.DEGRADED));
  }

  getStartupErrors() {
    return [...this._startupErrors];
  }

  list() {
    return [...this._descriptors.values()].map((r) => ({
      id: r.id,
      name: r.name,
      version: r.version,
      description: r.description,
      owner: r.owner,
      essential: r.essential,
      dependencies: [...r.dependencies],
      status: r.status,
      lastError: r.lastError,
      startedAt: r.startedAt,
    }));
  }

  clearForTest() {
    this._descriptors.clear();
    this._startupErrors = [];
    this.safeMode = false;
  }
}

export const services = new ServiceRegistry();
