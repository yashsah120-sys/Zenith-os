import { bus } from './events.js';
import { sysState, formatFocusRemaining } from './state.js';

const ACTIVE_SHARE_STATES = new Set(['ready', 'preparing', 'waiting', 'offered', 'accepted', 'connecting', 'transferring', 'verifying']);

export class LiveActivityManager {
  constructor() {
    this.activities = new Map();
    this._bound = false;
  }

  upsert(entry) {
    if (!entry || !entry.id) return null;
    const prev = this.activities.get(entry.id) || {};
    const record = {
      id: String(entry.id),
      kind: entry.kind || prev.kind || 'system',
      title: String(entry.title || prev.title || 'Running Task'),
      subtitle: String(entry.subtitle ?? prev.subtitle ?? ''),
      progress: entry.progress !== undefined ? entry.progress : prev.progress ?? null,
      indeterminate: Boolean(entry.indeterminate ?? prev.indeterminate),
      status: entry.status || prev.status || 'active',
      appId: entry.appId ?? prev.appId ?? null,
      context: entry.context !== undefined ? entry.context : prev.context ?? null,
      onCancel: typeof entry.onCancel === 'function' ? entry.onCancel : prev.onCancel || null,
      updatedAt: Date.now(),
    };
    this.activities.set(record.id, record);
    bus.emit('live-activities:changed', this.list());
    return record;
  }

  remove(id) {
    if (!id) return false;
    const existed = this.activities.delete(String(id));
    if (existed) bus.emit('live-activities:changed', this.list());
    return existed;
  }

  list() {
    return Array.from(this.activities.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  clear() {
    this.activities.clear();
    bus.emit('live-activities:changed', []);
  }

  syncFocusActivity() {
    const fp = sysState.prefs?.focusProfile;
    if (fp?.active) {
      const rem = fp.until ? formatFocusRemaining(fp.until) : 'Active';
      this.upsert({
        id: 'focus_session',
        kind: 'focus',
        title: `Focus: ${fp.name || 'Deep Work'}`,
        subtitle: rem ? `${rem} remaining · Notifications silenced` : 'Notifications silenced',
        progress: null,
        indeterminate: false,
        appId: 'settings',
        context: { tab: 'focus' },
        onCancel: () => sysState.stopFocusMode(),
      });
    } else {
      this.remove('focus_session');
    }
  }

  syncShareActivities(shareEngine) {
    const activeIds = new Set();
    const sessions = shareEngine?.getSessionsList ? shareEngine.getSessionsList() : [];
    for (const s of sessions) {
      if (!ACTIVE_SHARE_STATES.has(s.status)) continue;
      const aid = `share_${s.sessionId}`;
      activeIds.add(aid);
      const itemLabel = s.manifest?.length === 1 ? s.manifest[0].name : `${s.manifest?.length || 0} files`;
      this.upsert({
        id: aid,
        kind: 'transfer',
        title: s.direction === 'send' ? `Beam Share Send: ${itemLabel}` : `Beam Share Receive: ${itemLabel}`,
        subtitle: `${s.status} · ${s.percent || 0}%${s.transportLabel ? ` · ${s.transportLabel}` : ''}`,
        progress: Number.isFinite(s.percent) ? s.percent : null,
        indeterminate: !Number.isFinite(s.percent) || s.status === 'waiting' || s.status === 'offered',
        appId: 'share',
        context: null,
        onCancel: typeof shareEngine.cancelSession === 'function' ? () => shareEngine.cancelSession(s.sessionId) : null,
      });
    }
    for (const [id, act] of this.activities.entries()) {
      if (act.kind === 'transfer' && !activeIds.has(id)) {
        this.activities.delete(id);
      }
    }
    bus.emit('live-activities:changed', this.list());
  }

  syncCloudSyncActivity(state) {
    if (!state) return;
    if (state.status === 'syncing') {
      this.upsert({
        id: 'cloud_sync',
        kind: 'sync',
        title: 'Cloud Sync Running',
        subtitle: state.deviceName ? `Synchronizing ${state.deviceName}…` : 'Reconciling cloud workspace…',
        indeterminate: true,
        progress: null,
        appId: 'sync',
        context: null,
      });
    } else if (state.pendingQueue?.length > 0) {
      this.upsert({
        id: 'cloud_sync',
        kind: 'sync',
        title: `Sync Queued Offline (${state.pendingQueue.length})`,
        subtitle: `Waiting for connection to push ${state.pendingQueue.map((q) => q.category).slice(0, 3).join(', ')}`,
        indeterminate: false,
        progress: null,
        appId: 'sync',
        context: null,
      });
    } else {
      this.remove('cloud_sync');
    }
  }

  bindSystemHooks({ syncEngine = null, shareEngine = null } = {}) {
    if (this._bound) return;
    this._bound = true;

    bus.on('prefs:changed', () => this.syncFocusActivity());
    bus.on('focus:tick', () => this.syncFocusActivity());
    bus.on('sync:state-changed', (state) => this.syncCloudSyncActivity(state));
    bus.on('share:changed', () => this.syncShareActivities(shareEngine));
    bus.on('fs:import-progress', (ev) => {
      if (!ev || ev.done) {
        this.remove('fs_import');
      } else {
        const pct = ev.total > 0 ? Math.round((ev.current / ev.total) * 100) : 0;
        this.upsert({
          id: 'fs_import',
          kind: 'files',
          title: `Importing ${ev.current}/${ev.total}`,
          subtitle: ev.name || 'Copying to Files',
          progress: pct,
          appId: 'finder',
        });
      }
    });

    this.syncFocusActivity();
    if (syncEngine) this.syncCloudSyncActivity(syncEngine.getStateSummary());
    if (shareEngine) this.syncShareActivities(shareEngine);
  }
}

export const liveActivities = new LiveActivityManager();
