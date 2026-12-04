import { getAvailableApps } from '../apps/registry.js';
import { vfs, ROOT_IDS } from './fs.js';
import { STORES, dbGetAll } from './storage.js';
import { UI_ICONS, APP_ICONS } from './icons.js';
import { bus } from './events.js';
import { sysState } from './state.js';
import { wm } from '../wm/window-manager.js';
import { getExtensionCommands } from './extensions.js';
import { copyTextEverywhere } from './clipboard.js';
import { searchSettingsIndex } from './settings-catalog.js';

import { WORKSPACE_PRESETS } from '../wm/window-manager.js';

const BUILTIN_COMMANDS = [
  { id: 'cmd_dark', title: 'Command: Switch to Dark Theme', sub: 'Appearance', action: () => sysState.updatePref({ theme: 'dark' }) },
  { id: 'cmd_light', title: 'Command: Switch to Light Theme', sub: 'Appearance', action: () => sysState.updatePref({ theme: 'light' }) },
  { id: 'cmd_auto_theme', title: 'Command: Set Theme to Auto (System)', sub: 'Appearance', action: () => sysState.updatePref({ theme: 'auto' }) },
  { id: 'cmd_low_power', title: 'Command: Toggle Low-Power Mode', sub: 'Power & Performance', action: () => sysState.updatePref({ lowPowerMode: !sysState.prefs.lowPowerMode }) },
  { id: 'cmd_power_center', title: 'Command: Open Power & Performance Center', sub: 'System Monitoring & Diagnostics', action: () => bus.emit('app:launch', { appId: 'monitor' }) },
  { id: 'cmd_accessibility', title: 'Command: Open Accessibility Center', sub: 'High Contrast, Motion & Touch Targets', action: () => bus.emit('app:launch', { appId: 'settings', context: { tab: 'accessibility' } }) },
  { id: 'cmd_dev_studio', title: 'Command: Open Developer Studio', sub: 'Code Editor & Live Sandboxed Preview', action: () => bus.emit('app:launch', { appId: 'code' }) },
  { id: 'cmd_quick_note', title: 'Command: New Quick Note (Alt+N)', sub: 'Notes & Ideas', action: () => bus.emit('overlay:open', { name: 'quicknote' }) },
  { id: 'cmd_lock', title: 'Command: Lock Screen', sub: 'Session Switching', action: () => bus.emit('system:lock') },
  { id: 'cmd_backup', title: 'Command: Open Recovery & Backup', sub: 'Export or restore Zenith OS data', action: () => bus.emit('app:launch', { appId: 'backup' }) },
  { id: 'cmd_widgets', title: 'Command: Open Widget Studio', sub: 'Add desktop widgets & manage layouts', action: () => bus.emit('overlay:open', { name: 'widget-studio' }) },
  { id: 'cmd_clip', title: 'Command: Open Universal Clipboard', sub: 'Inspect copied text history', action: () => bus.emit('app:launch', { appId: 'clipboard' }) },
  { id: 'cmd_mission', title: 'Command: Mission Control', sub: 'View all windows & workspaces', action: () => bus.emit('overlay:open', { name: 'mission-control' }) },
  { id: 'cmd_help', title: 'Command: Zenith Help Center', sub: 'User guides, shortcuts & system help', action: () => bus.emit('app:launch', { appId: 'help' }) },
  { id: 'cmd_universal_inbox', title: 'Command: Open Universal Inbox', sub: 'Mail, Notifications, Reminders & Transfers', action: () => bus.emit('app:launch', { appId: 'mail', context: { folder: 'unified' } }) },
  { id: 'cmd_whatsapp', title: 'Command: Open WhatsApp', sub: 'Real-time @zenithos Chat & Directory', action: () => bus.emit('app:launch', { appId: 'whatsapp' }) },
  { id: 'cmd_archive', title: 'Command: Archive Utility', sub: 'Inspect or create .zip archives', action: () => bus.emit('app:launch', { appId: 'archive' }) },
  { id: 'cmd_siri', title: 'Command: Ask Siri (Gemini AI)', sub: 'AI Assistant powered by Gemini', action: () => bus.emit('app:launch', { appId: 'siri' }) },
  { id: 'cmd_assistant', title: 'Command: Open Zenith Assistant', sub: 'Local Search, Extractive Summarizer & Automation Drafter', action: () => bus.emit('app:launch', { appId: 'assistant' }) },
];

export function parseSearchIntent(rawQuery = '') {
  const q = String(rawQuery || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!q) return [];
  const intents = [];

  if (/\b(last|latest|recent)\b.*\b(doc|document|file|note)\b|\bopen\b.*\blast\b/.test(q)) {
    intents.push({
      id: 'intent_last_document',
      title: 'Open Most Recent Document',
      sub: 'Opens your latest edited or opened file in Zenith Drive',
      icon: UI_ICONS.fileText,
      kind: 'last-document',
    });
  }

  if (/\b(recent|show|open)\b.*\bdownloads?\b/.test(q)) {
    intents.push({
      id: 'intent_recent_downloads',
      title: 'Show Recent Downloads',
      sub: 'Opens Files directly in your Downloads folder',
      icon: UI_ICONS.folder,
      kind: 'open-downloads',
    });
  }

  if (/\b(quick note|new note|jot down)\b/.test(q)) {
    intents.push({
      id: 'intent_quick_note',
      title: 'Create a Quick Note (Alt+N)',
      sub: 'Capture a note immediately into Notes',
      icon: APP_ICONS.notes,
      kind: 'quick-note',
    });
  }

  if (/\b(turn on|switch to|enable|set)\b.*\bdark\b|\bdark mode\b/.test(q)) {
    intents.push({
      id: 'intent_dark_mode',
      title: 'Switch to Dark Mode',
      sub: 'Apply dark desktop & app appearance now',
      icon: APP_ICONS.settings,
      kind: 'theme-dark',
    });
  } else if (/\b(turn on|switch to|enable|set)\b.*\blight\b|\blight mode\b/.test(q)) {
    intents.push({
      id: 'intent_light_mode',
      title: 'Switch to Light Mode',
      sub: 'Apply light desktop & app appearance now',
      icon: APP_ICONS.settings,
      kind: 'theme-light',
    });
  }

  if (/\b(enable|start|turn on)\b.*\bfocus\b/.test(q)) {
    intents.push({
      id: 'intent_focus_on',
      title: 'Start 25-Minute Focus Session',
      sub: 'Silences distractions and launches Focus workspace',
      icon: APP_ICONS.settings,
      kind: 'focus-start',
    });
  } else if (/\b(disable|stop|turn off|end)\b.*\bfocus\b/.test(q)) {
    intents.push({
      id: 'intent_focus_off',
      title: 'Stop Active Focus Session',
      sub: 'Restores normal notification delivery',
      icon: APP_ICONS.settings,
      kind: 'focus-stop',
    });
  }

  for (const preset of WORKSPACE_PRESETS) {
    if (
      q.includes(`${preset.id} workspace`) ||
      q.includes(`${preset.id} preset`) ||
      new RegExp(`\\b(switch|go|open|activate)\\b.*\\b${preset.id}\\b`).test(q)
    ) {
      intents.push({
        id: `intent_ws_${preset.id}`,
        title: `Switch to ${preset.name} Workspace`,
        sub: preset.description,
        icon: APP_ICONS.launchpad,
        kind: 'workspace-preset',
        presetId: preset.id,
      });
    }
  }

  return intents;
}

export async function searchSystemIndex(rawQuery) {
  const q = rawQuery.trim().toLowerCase();
  const cats = sysState.prefs.spotlightCategories || {};
  const groups = [];

  // 0. Natural-language / Quick Action Intents
  if (q) {
    const rawIntents = parseSearchIntent(rawQuery);
    if (rawIntents.length) {
      const allNodes = await vfs.listAll();
      const nonTrashFiles = allNodes
        .filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH && !n.hidden)
        .sort((a, b) => (b.lastOpenedAt || b.updatedAt || 0) - (a.lastOpenedAt || a.updatedAt || 0));
      const resolvedItems = [];
      for (const intent of rawIntents) {
        if (intent.kind === 'last-document') {
          const latest = nonTrashFiles[0];
          if (latest) {
            resolvedItems.push({
              title: `${intent.title}: ${latest.name}`,
              sub: `Last active · ${latest.mime || 'file'}`,
              icon: intent.icon,
              node: latest,
              action: () => {
                const opts = vfs.getOpenWithOptions(latest);
                const first = opts[0] || { appId: 'preview', context: { nodeId: latest.id } };
                bus.emit('app:launch', { appId: first.appId, context: first.context });
              },
            });
          }
        } else if (intent.kind === 'open-downloads') {
          resolvedItems.push({
            title: intent.title,
            sub: intent.sub,
            icon: intent.icon,
            action: () => bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.DOWNLOADS } }),
          });
        } else if (intent.kind === 'quick-note') {
          resolvedItems.push({
            title: intent.title,
            sub: intent.sub,
            icon: intent.icon,
            action: () => bus.emit('overlay:open', { name: 'quicknote' }),
          });
        } else if (intent.kind === 'theme-dark') {
          resolvedItems.push({
            title: intent.title,
            sub: intent.sub,
            icon: intent.icon,
            action: () => sysState.updatePref({ theme: 'dark' }),
          });
        } else if (intent.kind === 'theme-light') {
          resolvedItems.push({
            title: intent.title,
            sub: intent.sub,
            icon: intent.icon,
            action: () => sysState.updatePref({ theme: 'light' }),
          });
        } else if (intent.kind === 'focus-start') {
          resolvedItems.push({
            title: intent.title,
            sub: intent.sub,
            icon: intent.icon,
            action: () => sysState.startFocusMode({ durationMinutes: 25 }),
          });
        } else if (intent.kind === 'focus-stop') {
          resolvedItems.push({
            title: intent.title,
            sub: intent.sub,
            icon: intent.icon,
            action: () => sysState.stopFocusMode(),
          });
        } else if (intent.kind === 'workspace-preset') {
          resolvedItems.push({
            title: intent.title,
            sub: intent.sub,
            icon: intent.icon,
            action: () => wm.applyWorkspacePreset(intent.presetId),
          });
        }
      }
      if (resolvedItems.length) {
        groups.push({ category: 'Quick Actions', items: resolvedItems });
      }
    }
  }

  // 0b. Command History & Recent Files when empty
  if (!q) {
    const history = sysState.getCommandHistory();
    if (history.length) {
      groups.push({
        category: 'Recent Searches',
        clearableHistory: true,
        items: history.slice(0, 4).map((h) => ({
          title: h,
          sub: 'Recent Command Center query · Click to fill',
          icon: UI_ICONS.search,
          fillQuery: h,
          action: () => {},
        })),
      });
    }
    if (cats.files !== false && sysState.prefs.activityTimelineEnabled !== false && !sysState.prefs.guestMode) {
      const allNodes = await vfs.listAll();
      const recentFiles = allNodes
        .filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH && !n.hidden)
        .sort((a, b) => (b.lastOpenedAt || b.updatedAt || 0) - (a.lastOpenedAt || a.updatedAt || 0))
        .slice(0, 4);
      if (recentFiles.length) {
        groups.push({
          category: 'Recent Files',
          items: recentFiles.map((f) => ({
            title: f.name,
            sub: `Files · ${f.mime || 'file'}`,
            icon: /\.pdf$/i.test(f.name) ? UI_ICONS.filePdf : /\.zip$/i.test(f.name) ? UI_ICONS.fileZip : UI_ICONS.fileText,
            node: f,
            action: () => {
              const opts = vfs.getOpenWithOptions(f);
              const first = opts[0] || { appId: 'preview', context: { nodeId: f.id } };
              bus.emit('app:launch', { appId: first.appId, context: first.context });
            },
          })),
        });
      }
    }
  }

  // 1. Live Calculator
  if (q && /^[0-9+\-*/().\s^%]+$/.test(q) && /[+\-*/^%]/.test(q)) {
    try {
      const val = Function(`"use strict"; return (${q.replace(/\^/g, '**')});`)();
      if (Number.isFinite(val)) {
        groups.push({
          category: 'Calculator',
          items: [
            {
              title: `= ${val}`,
              sub: 'Click or press Enter to copy to Universal Clipboard',
              icon: APP_ICONS.calculator,
              action: () => copyTextEverywhere(String(val), 'Command Center Math'),
            },
          ],
        });
      }
    } catch {}
  }

  // 2. Quick Unit Conversion (e.g. "10 km to mi" or "100 f to c")
  const unitMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*(km|mi|kg|lb|c|f|gb|mb)\s+(?:to|in)\s+(km|mi|kg|lb|c|f|gb|mb)$/);
  if (unitMatch) {
    const converted = quickConvert(parseFloat(unitMatch[1]), unitMatch[2], unitMatch[3]);
    if (converted !== null) {
      groups.push({
        category: 'Unit Conversion',
        items: [
          {
            title: `${unitMatch[1]} ${unitMatch[2].toUpperCase()} = ${converted} ${unitMatch[3].toUpperCase()}`,
            sub: 'Copy result or open Converter',
            icon: APP_ICONS.converter,
            action: () => copyTextEverywhere(String(converted), 'Command Center Unit'),
          },
        ],
      });
    }
  }

  // 3. Workspaces & Quick System Commands
  const wsItems = sysState.prefs.spaces
    .filter((s) => !q || s.name.toLowerCase().includes(q) || `workspace ${s.id}`.includes(q) || `space ${s.id}`.includes(q))
    .map((s) => ({
      title: `Switch to ${s.name}`,
      sub: s.id === sysState.prefs.activeSpace ? 'Current Workspace' : 'Virtual Workspace',
      icon: APP_ICONS.launchpad,
      action: () => wm.switchSpace(s.id),
    }));

  const extCommands = (await getExtensionCommands()).map((c) => ({
    title: c.title,
    sub: `${c.extName} · ${c.sub || 'Extension'}`,
    icon: APP_ICONS.extensions,
    action: () => c.appId && bus.emit('app:launch', { appId: c.appId }),
  }));

  const matchedCmds = [...BUILTIN_COMMANDS, ...extCommands].filter(
    (c) => !q || c.title.toLowerCase().includes(q) || c.sub.toLowerCase().includes(q)
  );
  if ((q && matchedCmds.length) || (!q && BUILTIN_COMMANDS.length)) {
    groups.push({
      category: 'Commands',
      items: [...matchedCmds.slice(0, q ? 5 : 3), ...(q ? wsItems.slice(0, 3) : [])].map((c) => ({
        title: c.title,
        sub: c.sub,
        icon: c.icon || APP_ICONS.shortcuts,
        action: c.action,
      })),
    });
  }

  // 4. Applications
  if (cats.apps !== false) {
    const apps = await getAvailableApps();
    const matchedApps = apps.filter(
      (a) =>
        !q ||
        a.name.toLowerCase().includes(q) ||
        a.id.toLowerCase().includes(q) ||
        (a.category || '').toLowerCase().includes(q) ||
        (a.description || '').toLowerCase().includes(q)
    );
    if (matchedApps.length) {
      groups.push({
        category: 'Applications',
        items: matchedApps.slice(0, q ? 8 : 6).map((app) => ({
          title: app.name,
          sub: `${app.category || 'Application'}`,
          icon: app.icon,
          action: () => bus.emit('app:launch', { appId: app.id }),
        })),
      });
    }
  }

  if (!q) return groups;

  // 5. Files, Folders & File Text Contents (strictly excluding Trash & hidden system entries)
  if (cats.files !== false) {
    const files = await vfs.listAll();
    const nodeMap = new Map(files.map((n) => [n.id, n]));
    const isInTrash = (n) => {
      let cur = n;
      let depth = 0;
      while (cur && depth < 20) {
        if (cur.id === ROOT_IDS.TRASH || cur.parentId === ROOT_IDS.TRASH) return true;
        cur = nodeMap.get(cur.parentId);
        depth++;
      }
      return false;
    };

    const matchedFiles = [];
    for (const f of files) {
      if (f.id === ROOT_IDS.ROOT || f.id === ROOT_IDS.TRASH || f.hidden || isInTrash(f)) continue;
      const nameMatch = f.name.toLowerCase().includes(q);
      let contentMatch = false;
      let snippet = '';
      if (!nameMatch && f.type === 'file' && typeof f.content === 'string' && !f.content.startsWith('data:') && f.content.length < 150000) {
        const idx = f.content.toLowerCase().indexOf(q);
        if (idx !== -1) {
          contentMatch = true;
          snippet = f.content.slice(Math.max(0, idx - 18), idx + 42).replace(/\s+/g, ' ');
        }
      }
      if (nameMatch || contentMatch) {
        matchedFiles.push({ f, contentMatch, snippet });
      }
    }
    if (matchedFiles.length) {
      groups.push({
        category: 'Files & Contents',
        items: matchedFiles.slice(0, 7).map(({ f, contentMatch, snippet }) => ({
          title: f.name,
          sub: contentMatch
            ? `Content match: "...${snippet}..."`
            : f.type === 'folder'
            ? 'Files Folder'
            : `Files · ${f.mime || 'file'}`,
          icon: f.type === 'folder' ? UI_ICONS.folder : /\.pdf$/i.test(f.name) ? UI_ICONS.filePdf : /\.zip$/i.test(f.name) ? UI_ICONS.fileZip : UI_ICONS.fileText,
          node: f,
          action: () => {
            if (f.type === 'folder') {
              bus.emit('app:launch', { appId: 'finder', context: { folderId: f.id } });
            } else {
              const opts = vfs.getOpenWithOptions(f);
              const first = opts[0] || { appId: 'preview', context: { nodeId: f.id } };
              bus.emit('app:launch', { appId: first.appId, context: first.context });
            }
          },
        })),
      });
    }
  }

  // 5b. Browser Bookmarks (always excluding private/ephemeral history)
  if (cats.bookmarks !== false) {
    const bookmarks = await dbGetAll(STORES.BOOKMARKS);
    const matchedBm = bookmarks.filter(
      (b) => (b.title || '').toLowerCase().includes(q) || (b.url || '').toLowerCase().includes(q)
    );
    if (matchedBm.length) {
      groups.push({
        category: 'Browser Bookmarks',
        items: matchedBm.slice(0, 5).map((b) => ({
          title: b.title || b.url,
          sub: `${b.folder ? `${b.folder} · ` : ''}${b.url}`,
          icon: APP_ICONS.browser,
          action: () => bus.emit('app:launch', { appId: 'browser', context: { url: b.url } }),
        })),
      });
    }
  }

  // 6. Notes
  if (cats.notes !== false) {
    const notes = await dbGetAll(STORES.NOTES);
    const matchedNotes = notes.filter(
      (n) => (n.title || '').toLowerCase().includes(q) || (n.body || '').toLowerCase().includes(q)
    );
    if (matchedNotes.length) {
      groups.push({
        category: 'Notes',
        items: matchedNotes.slice(0, 5).map((n) => ({
          title: n.title || 'Untitled Note',
          sub: `Folder: ${n.folder || 'Personal'}`,
          icon: APP_ICONS.notes,
          action: () => bus.emit('app:launch', { appId: 'notes', context: { noteId: n.id } }),
        })),
      });
    }
  }

  // 7. Reminders & Calendar Events
  if (cats.calendar !== false) {
    const [calItems, reminders] = await Promise.all([dbGetAll(STORES.CALENDAR), dbGetAll(STORES.REMINDERS)]);
    const matchedCal = calItems.filter((c) => (c.title || '').toLowerCase().includes(q));
    const matchedRem = reminders.filter((r) => (r.title || '').toLowerCase().includes(q));
    if (matchedCal.length || matchedRem.length) {
      groups.push({
        category: 'Calendar & Reminders',
        items: [
          ...matchedCal.slice(0, 4).map((c) => ({
            title: c.title,
            sub: `${c.kind === 'reminder' ? 'Reminder' : 'Event'} · ${c.date} ${c.time || ''}`,
            icon: APP_ICONS.calendar,
            action: () => bus.emit('app:launch', { appId: 'calendar', context: { date: c.date } }),
          })),
          ...matchedRem.slice(0, 4).map((r) => ({
            title: r.title,
            sub: `Reminder · ${r.dueDate || 'No due date'}${r.completed ? ' (Done)' : ''}`,
            icon: APP_ICONS.reminders,
            action: () => bus.emit('app:launch', { appId: 'reminders' }),
          })),
        ],
      });
    }
  }

  // 8. Contacts
  const contacts = await dbGetAll(STORES.CONTACTS);
  const matchedContacts = contacts.filter(
    (c) => (c.name || '').toLowerCase().includes(q) || (c.email || '').toLowerCase().includes(q)
  );
  if (matchedContacts.length) {
    groups.push({
      category: 'Contacts',
      items: matchedContacts.slice(0, 4).map((c) => ({
        title: c.name,
        sub: c.email || c.phone || 'Contact',
        icon: APP_ICONS.contacts,
        action: () => bus.emit('app:launch', { appId: 'contacts', context: { contactId: c.id } }),
      })),
    });
  }

  // 8b. WhatsApp Chats
  const waMsgs = await dbGetAll(STORES.WHATSAPP);
  const matchedWa = waMsgs
    .filter(
      (m) =>
        m.folder !== 'trash' &&
        ((m.peerName || '').toLowerCase().includes(q) ||
          (m.peerAddress || '').toLowerCase().includes(q) ||
          (m.body || '').toLowerCase().includes(q))
    )
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  if (matchedWa.length) {
    groups.push({
      category: 'WhatsApp Messages',
      items: matchedWa.slice(0, 5).map((m) => ({
        title: m.peerName || m.peerAddress || 'WhatsApp Chat',
        sub: `${m.direction === 'out' ? 'You: ' : ''}${(m.body || m.attachmentName || 'Attachment').slice(0, 64)}`,
        icon: APP_ICONS.whatsapp,
        action: () => bus.emit('app:launch', { appId: 'whatsapp', context: { peerHandle: m.peerHandle, waMessageId: m.id } }),
      })),
    });
  }

  // 9. Granular Settings Deep-Links
  if (cats.settings !== false) {
    const matchedSettings = searchSettingsIndex(q, 10);
    if (matchedSettings.length) {
      groups.push({
        category: 'System Settings',
        items: matchedSettings.map((s) => ({
          title: s.title,
          sub: `${s.categoryTitle} · ${s.summary}`,
          icon: APP_ICONS.settings,
          action: () => bus.emit('app:launch', { appId: 'settings', context: { tab: s.tab, settingId: s.settingId } }),
        })),
      });
    }
  }

  // 10. Automations & Timeline
  const [workflows, timeline] = await Promise.all([dbGetAll(STORES.WORKFLOWS), dbGetAll(STORES.TIMELINE)]);
  const matchedWf = workflows.filter((w) => (w.name || '').toLowerCase().includes(q));
  if (matchedWf.length) {
    groups.push({
      category: 'Automations',
      items: matchedWf.slice(0, 4).map((w) => ({
        title: w.name,
        sub: `${w.actions?.length || 0} action(s) · Open in Automations`,
        icon: APP_ICONS.shortcuts,
        action: () => bus.emit('app:launch', { appId: 'shortcuts', context: { workflowId: w.id } }),
      })),
    });
  }
  const matchedTl =
    sysState.prefs.activityTimelineEnabled !== false && !sysState.prefs.guestMode
      ? timeline.filter((t) => (t.title || '').toLowerCase().includes(q)).slice(0, 3)
      : [];
  if (matchedTl.length) {
    groups.push({
      category: 'Activity Timeline',
      items: matchedTl.map((t) => ({
        title: t.title,
        sub: `${t.detail || t.type} · ${new Date(t.createdAt).toLocaleTimeString()}`,
        icon: APP_ICONS.timeline,
        action: () => bus.emit('app:launch', { appId: 'timeline' }),
      })),
    });
  }

  // 11. Web Search via Zenith Browser
  if (cats.web !== false) {
    groups.push({
      category: 'Web Search',
      items: [
        {
          title: `Search Web for "${rawQuery.trim()}"`,
          sub: 'Open in Compass Browser',
          icon: APP_ICONS.browser,
          action: () =>
            bus.emit('app:launch', {
              appId: 'browser',
              context: { url: rawQuery.trim() },
            }),
        },
      ],
    });
  }

  return groups;
}

function quickConvert(val, from, to) {
  if (from === to) return val;
  if (from === 'c' && to === 'f') return Number(((val * 9) / 5 + 32).toFixed(2));
  if (from === 'f' && to === 'c') return Number((((val - 32) * 5) / 9).toFixed(2));
  const len = { km: 1000, mi: 1609.344 };
  if (len[from] && len[to]) return Number(((val * len[from]) / len[to]).toFixed(4));
  const wt = { kg: 1, lb: 0.45359237 };
  if (wt[from] && wt[to]) return Number(((val * wt[from]) / wt[to]).toFixed(4));
  const data = { mb: 1, gb: 1024 };
  if (data[from] && data[to]) return Number(((val * data[from]) / data[to]).toFixed(4));
  return null;
}
