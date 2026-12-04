export const OS_EVENTS = Object.freeze({
  APP_LAUNCHED: 'app:launched',
  APP_CLOSED: 'app:closed',
  APP_SUSPENDED: 'app:suspended',
  APP_RESUMED: 'app:resumed',
  APP_FAILED: 'app:failed',
  FILE_CREATED: 'file:created',
  FILE_MODIFIED: 'file:modified',
  FILE_DELETED: 'file:deleted',
  FILE_IMPORTED: 'file:imported',
  FILE_EXPORTED: 'file:exported',
  SETTINGS_CHANGED: 'settings:changed',
  THEME_CHANGED: 'theme:changed',
  PROFILE_CHANGED: 'profile:changed',
  NOTIFICATION_CREATED: 'notification:created',
  DOWNLOAD_COMPLETED: 'download:completed',
  WINDOW_FOCUSED: 'window:focused',
  WINDOW_MOVED: 'window:moved',
  WORKSPACE_CHANGED: 'workspace:changed',
  STORAGE_CHANGED: 'storage:changed',
});

const SENSITIVE_EVENT_PREFIXES = ['auth:', 'vault:', 'security:', 'clipboard:'];
const EVENT_NAME_RE = /^[a-z0-9][a-z0-9._:-]{1,64}$/i;
const MAX_EMIT_DEPTH = 12;

class EventBus {
  constructor() {
    this.listeners = new Map();
    this.recentEvents = [];
    this.emitDepth = 0;
    this.loopWarnings = 0;
  }

  on(event, fn, opts = {}) {
    if (!EVENT_NAME_RE.test(String(event || '')) || typeof fn !== 'function') {
      throw new TypeError(`Invalid event subscription "${String(event)}"`);
    }
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    const entry = {
      fn,
      source: opts.source || 'system',
      once: Boolean(opts.once),
      id: `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    };
    const set = this.listeners.get(event);
    // Prevent duplicate identical function registration on same event
    for (const existing of set) {
      if (existing.fn === fn && existing.source === entry.source) {
        return () => this.off(event, fn);
      }
    }
    set.add(entry);
    return () => this.off(event, fn);
  }

  once(event, fn, opts = {}) {
    return this.on(event, fn, { ...opts, once: true });
  }

  off(event, fn) {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const entry of set) {
      if (entry.fn === fn) {
        set.delete(entry);
      }
    }
    if (set.size === 0) this.listeners.delete(event);
  }

  emit(event, payload = undefined, opts = {}) {
    const name = String(event || '');
    if (!EVENT_NAME_RE.test(name)) {
      console.warn(`[EventBus] Rejected malformed event name: "${name}"`);
      return { delivered: 0, blocked: true, reason: 'invalid_name' };
    }

    if (this.emitDepth >= MAX_EMIT_DEPTH) {
      this.loopWarnings += 1;
      console.warn(`[EventBus] Prevented potential infinite loop emitting "${name}" at depth ${this.emitDepth}`);
      return { delivered: 0, blocked: true, reason: 'loop_guard' };
    }

    const envelope = {
      name,
      timestamp: Date.now(),
      source: opts.source || 'system',
      payload,
      depth: this.emitDepth,
    };

    this.recentEvents.unshift({
      name,
      timestamp: envelope.timestamp,
      source: envelope.source,
      hasPayload: payload !== undefined,
    });
    if (this.recentEvents.length > 100) this.recentEvents.length = 100;

    const set = this.listeners.get(name);
    if (!set || set.size === 0) return { delivered: 0, blocked: false, envelope };

    this.emitDepth += 1;
    let delivered = 0;
    try {
      for (const entry of [...set]) {
        if (entry.once) set.delete(entry);
        try {
          entry.fn(payload, envelope);
          delivered += 1;
        } catch (err) {
          console.error(`[EventBus:${name}]`, err);
        }
      }
    } finally {
      this.emitDepth -= 1;
    }
    return { delivered, blocked: false, envelope };
  }

  getEventHistory() {
    return [...this.recentEvents];
  }

  getStats() {
    let listenerCount = 0;
    for (const s of this.listeners.values()) listenerCount += s.size;
    return {
      channels: this.listeners.size,
      listenerCount,
      recentCount: this.recentEvents.length,
      loopWarnings: this.loopWarnings,
    };
  }

  /**
   * Scoped EventBus interface handed to applications.
   * Enforces authorization on sensitive channels & supports one-call cleanup.
   */
  forSource(appId, { canSubscribeSensitive = () => false, onTrackUnsubscribe = null } = {}) {
    const unsubs = new Set();
    const isSensitive = (name) => SENSITIVE_EVENT_PREFIXES.some((p) => String(name).startsWith(p));
    const allowSensitive = (name) =>
      typeof canSubscribeSensitive === 'function' ? Boolean(canSubscribeSensitive(name)) : Boolean(canSubscribeSensitive);

    return {
      on: (event, fn) => {
        if (isSensitive(event) && !allowSensitive(event)) {
          throw new Error(`Permission denied: "${appId}" is not authorized to subscribe to sensitive event "${event}".`);
        }
        const unsub = this.on(event, fn, { source: appId });
        unsubs.add(unsub);
        if (typeof onTrackUnsubscribe === 'function') onTrackUnsubscribe(unsub);
        return () => {
          unsubs.delete(unsub);
          unsub();
        };
      },
      emit: (event, payload) => {
        if (isSensitive(event) && !allowSensitive(event)) {
          throw new Error(`Permission denied: "${appId}" cannot emit sensitive event "${event}".`);
        }
        return this.emit(event, payload, { source: appId });
      },
      cleanupAll: () => {
        for (const fn of unsubs) {
          try { fn(); } catch {}
        }
        unsubs.clear();
      },
    };
  }
}

export const bus = new EventBus();
