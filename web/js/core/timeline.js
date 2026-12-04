import { STORES, dbGetAll, dbPut, dbDelete, dbClear } from './storage.js';
import { bus } from './events.js';
import { sysState } from './state.js';

const MAX_TIMELINE_ITEMS = 250;

export async function logActivity({ type = 'app', title, detail = '', appId = null, nodeId = null, space = null }) {
  if (!sysState.prefs.activityTimelineEnabled || sysState.prefs.guestMode) return;
  const now = Date.now();
  const entry = {
    id: `tl_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    type, // 'app' | 'file' | 'workspace' | 'system' | 'creator'
    title: String(title || 'Activity'),
    detail: String(detail || ''),
    appId,
    nodeId,
    space: space ?? sysState.prefs.activeSpace,
    profileId: sysState.prefs.activeProfileId || 'prof_default',
    createdAt: now,
  };
  await dbPut(STORES.TIMELINE, entry);

  // Trim old entries cleanly
  try {
    const all = (await dbGetAll(STORES.TIMELINE)).sort((a, b) => b.createdAt - a.createdAt);
    if (all.length > MAX_TIMELINE_ITEMS) {
      for (const stale of all.slice(MAX_TIMELINE_ITEMS)) {
        await dbDelete(STORES.TIMELINE, stale.id);
      }
    }
  } catch {}
  bus.emit('timeline:changed', entry);
}

export async function getTimelineEntries() {
  const all = await dbGetAll(STORES.TIMELINE);
  return all.sort((a, b) => b.createdAt - a.createdAt);
}

export async function deleteTimelineEntry(id) {
  if (!id) return false;
  await dbDelete(STORES.TIMELINE, id);
  bus.emit('timeline:changed');
  return true;
}

export async function clearTimeline() {
  await dbClear(STORES.TIMELINE);
  bus.emit('timeline:changed');
}
