import { STORES, dbGetAll, dbPut, dbDelete } from '../core/storage.js';
import { sysState, resolveEffectiveTheme } from '../core/state.js';
import { bus } from '../core/events.js';
import { wm } from '../wm/window-manager.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { toDateKey } from './calendar.js';
import { logActivity } from '../core/timeline.js';
import { setWallpaperFromImage } from '../core/interconnect.js';
import { copyTextEverywhere } from '../core/clipboard.js';

export const TRIGGER_TYPES = [
  { id: 'manual', label: 'Manual Run', paramLabel: 'Optional note or shortcut tag', hint: 'Runs when clicked or triggered by another workflow.' },
  { id: 'app_launch', label: 'When App Launches', paramLabel: 'App ID filter (optional, e.g. code, notes)', hint: 'Fires automatically whenever the selected app starts.' },
  { id: 'file_created', label: 'When File Created', paramLabel: 'Filename/ext filter (optional, e.g. .html, report)', hint: 'Fires when a matching file is saved in Files.' },
  { id: 'foreground_interval', label: 'Foreground Interval (Active OS Only)', paramLabel: 'Cooldown minutes (min 1, foreground only)', hint: 'Runs periodically while Zenith OS is open in foreground (paused in Low-Power Mode).' },
];

export const CONDITION_TYPES = [
  { id: 'always', label: 'Always Run' },
  { id: 'theme_dark', label: 'Only when Dark Theme is active' },
  { id: 'theme_light', label: 'Only when Light Theme is active' },
  { id: 'is_online', label: 'Only when Online' },
  { id: 'is_offline', label: 'Only when Offline' },
  { id: 'low_power_off', label: 'Skip when Low-Power Mode is On' },
  { id: 'file_exists', label: 'Only if file exists (param in conditionValue)' },
];

export const ACTION_TYPES = [
  { type: 'open_app', label: 'Open Application', paramLabel: 'App ID (e.g. notes, finder, browser, code)', defaultParam: 'notes' },
  { type: 'focus_app', label: 'Focus Running App', paramLabel: 'App ID (e.g. code, finder, notes)', defaultParam: 'finder' },
  { type: 'open_folder', label: 'Open Files Folder', paramLabel: 'Folder (desktop|documents|pictures|downloads|projects)', defaultParam: 'documents' },
  { type: 'open_collection', label: 'Open Smart File Collection', paramLabel: 'Collection (recent|favorites|images|code|documents)', defaultParam: 'recent' },
  { type: 'open_file', label: 'Open Matching VFS File', paramLabel: 'Filename or substring (e.g. README.md)', defaultParam: 'README' },
  { type: 'open_settings', label: 'Open System Settings Panel', paramLabel: 'Category or tab:settingId (e.g. accessibility)', defaultParam: 'appearance' },
  { type: 'create_project_folder', label: 'Create Project Folder Scaffold', paramLabel: 'Project Folder Name in Documents', defaultParam: 'Zenith-Project' },
  { type: 'organize_files', label: 'Organize Folder by Type (Confirms)', paramLabel: 'Source folder (desktop|downloads|documents)', defaultParam: 'downloads' },
  { type: 'open_with', label: 'Open Recent File With App', paramLabel: 'appId (e.g. code, preview, writer)', defaultParam: 'preview' },
  { type: 'create_note', label: 'Create Quick Note', paramLabel: 'Note Title', defaultParam: 'Quick Automation Note' },
  { type: 'add_calendar_event', label: 'Add Today Calendar Event', paramLabel: 'Event Title', defaultParam: 'Focus Block' },
  { type: 'set_theme', label: 'Set Appearance Theme', paramLabel: 'Theme (dark|light|auto)', defaultParam: 'dark' },
  { type: 'set_wallpaper', label: 'Set Wallpaper from Photos', paramLabel: 'Image filename or "latest"', defaultParam: 'latest' },
  { type: 'clipboard_copy', label: 'Copy Text to Clipboard', paramLabel: 'Text to place on clipboard', defaultParam: 'Zenith OS' },
  { type: 'switch_space', label: 'Switch Workspace', paramLabel: 'Workspace Number (e.g. 1, 2)', defaultParam: '1' },
  { type: 'notify', label: 'Display Notification', paramLabel: 'Notification Message', defaultParam: 'Automation workflow completed!' },
  { type: 'run_workflow', label: 'Chain Workflow', paramLabel: 'Target workflow ID or exact name', defaultParam: 'wf_research' },
];

const SEED_WORKFLOWS = [
  {
    id: 'wf_morning',
    name: 'Morning Focus Setup',
    description: 'Sets theme, adds a focus block to today’s Calendar, opens Notes, and sends a readiness alert.',
    trigger: 'manual',
    triggerParam: '',
    condition: 'always',
    conditionValue: '',
    enabled: true,
    actions: [
      { type: 'set_theme', param: 'dark' },
      { type: 'add_calendar_event', param: 'Deep Work Sprint' },
      { type: 'open_app', param: 'notes' },
      { type: 'notify', param: 'Morning Focus Workspace Ready!' },
    ],
    lastRuns: [],
    updatedAt: Date.now(),
  },
  {
    id: 'wf_research',
    name: 'Web Research Launcher',
    description: 'Opens Compass Browser and Files Documents side by side.',
    trigger: 'manual',
    triggerParam: '',
    condition: 'always',
    conditionValue: '',
    enabled: true,
    actions: [
      { type: 'open_app', param: 'browser' },
      { type: 'open_folder', param: 'documents' },
    ],
    lastRuns: [],
    updatedAt: Date.now(),
  },
  {
    id: 'wf_project_init',
    name: 'Project Workspace Scaffold',
    description: 'Creates a project folder structure in Documents and opens Files.',
    trigger: 'manual',
    triggerParam: '',
    condition: 'always',
    conditionValue: '',
    enabled: true,
    actions: [
      { type: 'create_project_folder', param: 'New-Project' },
      { type: 'open_collection', param: 'recent' },
    ],
    lastRuns: [],
    updatedAt: Date.now(),
  },
];

export async function ensureSeededWorkflows() {
  const existing = await dbGetAll(STORES.WORKFLOWS);
  if (existing.length > 0) return;
  for (const wf of SEED_WORKFLOWS) await dbPut(STORES.WORKFLOWS, wf);
}

export async function evaluateWorkflowCondition(condition = 'always', conditionValue = '', env = {}) {
  const cond = String(condition || 'always');
  const prefs = env.prefs || sysState.prefs || {};
  const isOnline = env.isOnline !== undefined ? Boolean(env.isOnline) : Boolean(sysState.isOnline);
  const systemDark = env.systemPrefersDark !== undefined ? env.systemPrefersDark : true;
  const effTheme = resolveEffectiveTheme(prefs.theme || 'dark', systemDark);

  if (cond === 'always' || !cond) return true;
  if (cond === 'theme_dark') return effTheme === 'dark';
  if (cond === 'theme_light') return effTheme === 'light';
  if (cond === 'is_online') return isOnline;
  if (cond === 'is_offline') return !isOnline;
  if (cond === 'low_power_off') return !prefs.lowPowerMode;
  if (cond === 'file_exists') {
    const target = String(conditionValue || '').trim().toLowerCase();
    if (!target) return false;
    const files = typeof env.listAllFiles === 'function' ? await env.listAllFiles() : await vfs.listAll();
    return files.some((f) => f.parentId !== ROOT_IDS.TRASH && String(f.name || '').toLowerCase().includes(target));
  }
  return true;
}

export function doesTriggerMatch(wf, triggerType, eventData = {}, now = Date.now()) {
  if (!wf || wf.enabled === false) return false;
  if ((wf.trigger || 'manual') !== triggerType) return false;
  const filter = String(wf.triggerParam || '').trim().toLowerCase();

  if (triggerType === 'app_launch') {
    if (!filter) return true;
    return String(eventData.appId || '').toLowerCase() === filter;
  }
  if (triggerType === 'file_created') {
    if (!filter) return true;
    return String(eventData.name || '').toLowerCase().includes(filter);
  }
  if (triggerType === 'foreground_interval') {
    const mins = Math.max(1, Number(wf.triggerParam) || 5);
    const lastTs = Number(wf.lastTriggeredAt || 0);
    return now - lastTs >= mins * 60000;
  }
  return true;
}

function confirmAction(title, body) {
  if (typeof window !== 'undefined' && typeof window.__showAetherConfirm === 'function') {
    return new Promise((resolve) => {
      let decided = false;
      window.__showAetherConfirm(title, body, () => {
        decided = true;
        resolve(true);
      });
      const cancelBtn = document.getElementById('confirm-cancel');
      if (cancelBtn) {
        const onCancel = () => {
          if (!decided) {
            decided = true;
            resolve(false);
          }
          cancelBtn.removeEventListener('click', onCancel);
        };
        cancelBtn.addEventListener('click', onCancel, { once: true });
      }
    });
  }
  return Promise.resolve(true);
}

export const SENSITIVE_ACTION_TYPES = new Set([
  'organize_files',
  'set_wallpaper',
  'clipboard_copy',
  'create_project_folder',
]);

export function getSensitiveWorkflowSteps(wf) {
  if (!wf || !Array.isArray(wf.actions)) return [];
  return wf.actions.filter((a) => SENSITIVE_ACTION_TYPES.has(a?.type));
}

export async function executeWorkflow(wf, options = {}) {
  const logs = [];
  const visitedIds = options.visitedIds instanceof Set ? options.visitedIds : new Set();
  if (!wf) {
    return { ok: false, logs: ['Workflow not found.'] };
  }
  if (wf.id && visitedIds.has(wf.id)) {
    return { ok: false, logs: [`Blocked cyclic workflow recursion on "${wf.name || wf.id}".`] };
  }
  if (wf.id) visitedIds.add(wf.id);

  if (!Array.isArray(wf.actions) || wf.actions.length === 0) {
    return { ok: false, logs: ['Workflow contains no actions to execute.'] };
  }

  if (!options.ignoreCondition) {
    const condOk = await evaluateWorkflowCondition(wf.condition, wf.conditionValue);
    if (!condOk) {
      return {
        ok: true,
        skipped: true,
        logs: [`Skipped workflow "${wf.name}" — condition "${wf.condition}" evaluated to false.`],
      };
    }
  }

  const sensitiveSteps = getSensitiveWorkflowSteps(wf);
  if (sensitiveSteps.length > 0 && options.confirmed !== true) {
    const askFn = typeof options.confirmFn === 'function' ? options.confirmFn : confirmAction;
    const stepLabels = [...new Set(sensitiveSteps.map((s) => s.type))].join(', ');
    const approved = await askFn(
      `Confirm Automation "${wf.name || 'Workflow'}"`,
      `This workflow modifies files, clipboard, or system state (${stepLabels}). Allow execution?`
    );
    if (!approved) {
      logs.push(`Execution cancelled: user declined sensitive actions (${stepLabels}).`);
      return recordOutcome(wf, { ok: false, cancelled: true, logs });
    }
  }

  const folderMap = {
    desktop: ROOT_IDS.DESKTOP,
    documents: ROOT_IDS.DOCUMENTS,
    pictures: ROOT_IDS.PICTURES,
    downloads: ROOT_IDS.DOWNLOADS,
    projects: ROOT_IDS.PROJECTS,
  };

  for (let i = 0; i < wf.actions.length; i++) {
    const act = wf.actions[i];
    const param = String(act.param || '').trim();
    if (!param) {
      logs.push(`Step ${i + 1} (${act.type}): Missing required parameter.`);
      return recordOutcome(wf, { ok: false, logs });
    }

    if (act.condition && act.condition !== 'always') {
      const stepCond = await evaluateWorkflowCondition(act.condition, act.conditionValue || '');
      if (!stepCond) {
        logs.push(`Step ${i + 1} (${act.type}): Skipped due to condition "${act.condition}".`);
        continue;
      }
    }

    try {
      if (act.type === 'open_app') {
        bus.emit('app:launch', { appId: param.toLowerCase() });
        logs.push(`Step ${i + 1}: Launched app "${param}".`);
      } else if (act.type === 'focus_app') {
        const targetWin = wm.getAllWindows().find((w) => w.appId === param.toLowerCase());
        if (targetWin) {
          wm.focus(targetWin.id);
          logs.push(`Step ${i + 1}: Focused running "${param}" window.`);
        } else {
          bus.emit('app:launch', { appId: param.toLowerCase() });
          logs.push(`Step ${i + 1}: App "${param}" was not running — launched it.`);
        }
      } else if (act.type === 'open_folder') {
        const fid = folderMap[param.toLowerCase()];
        if (!fid) throw new Error(`Unknown folder "${param}" (use desktop, documents, pictures, downloads, or projects).`);
        bus.emit('app:launch', { appId: 'finder', context: { folderId: fid } });
        logs.push(`Step ${i + 1}: Opened Files folder "${param}".`);
      } else if (act.type === 'open_collection') {
        const smartKey = param.toLowerCase().replace(/^smart:/, '');
        const smart = `__smart_${smartKey}`;
        bus.emit('app:launch', { appId: 'finder', context: { folderId: smart } });
        logs.push(`Step ${i + 1}: Opened smart collection "${param}".`);
      } else if (act.type === 'open_file') {
        const allFiles = (await vfs.listAll())
          .filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const match = allFiles.find((n) => String(n.name || '').toLowerCase().includes(param.toLowerCase()));
        if (!match) throw new Error(`No file matching "${param}" found in Files.`);
        const defaultApp = vfs.getDefaultAppForNode?.(match);
        bus.emit('app:launch', {
          appId: defaultApp?.appId || 'preview',
          context: defaultApp?.context || { nodeId: match.id },
        });
        logs.push(`Step ${i + 1}: Opened "${match.name}".`);
      } else if (act.type === 'open_settings') {
        const [tab, settingId] = param.split(':');
        bus.emit('app:launch', {
          appId: 'settings',
          context: { tab: tab.trim().toLowerCase(), settingId: settingId?.trim() || null },
        });
        logs.push(`Step ${i + 1}: Opened System Settings (${tab}).`);
      } else if (act.type === 'create_project_folder') {
        const proj = await vfs.createFolder(ROOT_IDS.DOCUMENTS, param);
        await vfs.createFolder(proj.id, 'src');
        await vfs.createFolder(proj.id, 'assets');
        await vfs.createFile(proj.id, 'README.md', `# ${param}\n\nCreated by Zenith Automation Studio.\n`, 'text/markdown');
        bus.emit('app:launch', { appId: 'finder', context: { folderId: proj.id } });
        logs.push(`Step ${i + 1}: Created project scaffold "Documents/${param}" (src, assets, README.md).`);
      } else if (act.type === 'organize_files') {
        const fid = folderMap[param.toLowerCase()];
        if (!fid) throw new Error(`Unknown source folder "${param}".`);
        const children = (await vfs.listChildren(fid)).filter((c) => c.type === 'file');
        if (children.length === 0) {
          logs.push(`Step ${i + 1}: Folder "${param}" has no loose files to organize.`);
        } else {
          const ok = await confirmAction(
            'Confirm File Organization',
            `Move ${children.length} file(s) inside "${param}" into Images / Documents / Media subfolders?`
          );
          if (!ok) {
            logs.push(`Step ${i + 1}: File organization cancelled by user.`);
            return recordOutcome(wf, { ok: false, logs });
          }
          const ensureSub = async (name) => {
            const subs = await vfs.listChildren(fid);
            const found = subs.find((s) => s.type === 'folder' && s.name === name);
            return found || vfs.createFolder(fid, name);
          };
          let moved = 0;
          for (const f of children) {
            let bucket = 'Documents';
            if ((f.mime || '').startsWith('image/')) bucket = 'Images';
            else if ((f.mime || '').startsWith('audio/') || (f.mime || '').startsWith('video/')) bucket = 'Media';
            const dest = await ensureSub(bucket);
            await vfs.move(f.id, dest.id);
            moved += 1;
          }
          logs.push(`Step ${i + 1}: Organized ${moved} file(s) inside "${param}" by category.`);
        }
      } else if (act.type === 'open_with') {
        const allFiles = (await vfs.listAll())
          .filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH)
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const latest = allFiles[0];
        if (!latest) throw new Error('No files available in Files to open.');
        bus.emit('app:launch', { appId: param.toLowerCase(), context: { nodeId: latest.id } });
        logs.push(`Step ${i + 1}: Opened "${latest.name}" with "${param}".`);
      } else if (act.type === 'create_note') {
        const note = {
          id: `note_${Date.now().toString(36)}_${i}`,
          title: param,
          folder: 'Personal',
          body: `Created by Zenith Automations workflow "${wf.name}" on ${new Date().toLocaleString()}.`,
          html: `<p>Created by Zenith Automations workflow <strong>${escapeHtml(wf.name)}</strong> on ${new Date().toLocaleString()}.</p>`,
          updatedAt: Date.now(),
        };
        await dbPut(STORES.NOTES, note);
        bus.emit('notes:changed');
        logs.push(`Step ${i + 1}: Created note "${param}".`);
      } else if (act.type === 'add_calendar_event') {
        const ev = {
          id: `cal_${Date.now().toString(36)}_${i}`,
          title: param,
          date: toDateKey(new Date()),
          time: '09:00',
          kind: 'event',
          createdAt: Date.now(),
        };
        await dbPut(STORES.CALENDAR, ev);
        bus.emit('calendar:changed');
        logs.push(`Step ${i + 1}: Added Calendar event "${param}" for today.`);
      } else if (act.type === 'set_theme') {
        const th = param.toLowerCase();
        if (!['dark', 'light', 'auto'].includes(th)) throw new Error('Theme must be "dark", "light", or "auto".');
        sysState.updatePref({ theme: th });
        logs.push(`Step ${i + 1}: Switched theme to ${th}.`);
      } else if (act.type === 'set_wallpaper') {
        const imgs = (await vfs.listAll())
          .filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH && (n.mime || '').startsWith('image/'))
          .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        const target = param.toLowerCase() === 'latest' ? imgs[0] : imgs.find((x) => x.name.toLowerCase().includes(param.toLowerCase()));
        if (!target) throw new Error(`No image found matching "${param}".`);
        await setWallpaperFromImage({ src: target.content, name: target.name, nodeId: target.id, sourceApp: 'shortcuts' });
        logs.push(`Step ${i + 1}: Applied "${target.name}" as desktop wallpaper.`);
      } else if (act.type === 'clipboard_copy') {
        await copyTextEverywhere(param, 'Automations');
        logs.push(`Step ${i + 1}: Copied "${param}" to Universal Clipboard.`);
      } else if (act.type === 'switch_space') {
        const spId = Number(param);
        if (!sysState.prefs.spaces.some((s) => s.id === spId)) {
          throw new Error(`Workspace ${param} does not exist.`);
        }
        wm.switchSpace(spId);
        logs.push(`Step ${i + 1}: Switched to Workspace ${spId}.`);
      } else if (act.type === 'notify') {
        sysState.pushNotification(`Automation: ${wf.name}`, param, { appId: 'shortcuts', context: { workflowId: wf.id } });
        logs.push(`Step ${i + 1}: Displayed notification.`);
      } else if (act.type === 'run_workflow') {
        const allWfs = typeof options.workflowLookup === 'function'
          ? await options.workflowLookup()
          : await dbGetAll(STORES.WORKFLOWS);
        const childWf = allWfs.find((w) => w.id === param || w.name.toLowerCase() === param.toLowerCase());
        if (!childWf) throw new Error(`Target workflow "${param}" not found.`);
        const subRes = await executeWorkflow(childWf, { ...options, visitedIds });
        logs.push(`Step ${i + 1} (Chained "${childWf.name}"): ${subRes.ok ? 'Succeeded' : 'Failed'}`);
        logs.push(...subRes.logs.map((l) => `  ↳ ${l}`));
        if (!subRes.ok) return recordOutcome(wf, { ok: false, logs });
      } else {
        throw new Error(`Unsupported action type "${act.type}".`);
      }
    } catch (err) {
      logs.push(`Step ${i + 1} Error: ${err.message}`);
      return recordOutcome(wf, { ok: false, logs });
    }
  }
  logActivity({ type: 'system', title: `Ran automation "${wf.name}"`, detail: `${wf.actions.length} step(s)`, appId: 'shortcuts' });
  return recordOutcome(wf, { ok: true, logs });
}

async function recordOutcome(wf, outcome) {
  if (wf?.id) {
    const runEntry = {
      at: Date.now(),
      ok: Boolean(outcome.ok),
      skipped: Boolean(outcome.skipped),
      summary: outcome.logs[outcome.logs.length - 1] || '',
    };
    const nextRuns = [runEntry, ...(Array.isArray(wf.lastRuns) ? wf.lastRuns : [])].slice(0, 8);
    wf.lastRuns = nextRuns;
    await dbPut(STORES.WORKFLOWS, wf).catch(() => {});
  }
  return outcome;
}

const activeTriggerGuard = new Set();

export async function runAutomationByTrigger(triggerType, eventData = {}) {
  const all = await dbGetAll(STORES.WORKFLOWS);
  const now = Date.now();
  const results = [];
  for (const wf of all) {
    if (!doesTriggerMatch(wf, triggerType, eventData, now)) continue;
    // Prevent re-entrant trigger storms (e.g. automation launching an app triggers itself)
    if (activeTriggerGuard.has(wf.id)) continue;
    activeTriggerGuard.add(wf.id);
    try {
      wf.lastTriggeredAt = now;
      await dbPut(STORES.WORKFLOWS, wf).catch(() => {});
      const res = await executeWorkflow(wf);
      results.push({ id: wf.id, name: wf.name, ...res });
    } finally {
      activeTriggerGuard.delete(wf.id);
    }
  }
  return results;
}

export function mountShortcuts(container, winObj, launchContext, appCtx) {
  let workflows = [];
  let activeId = launchContext?.workflowId || null;
  let lastRunLogs = null;
  let dragIdx = null;

  container.innerHTML = `
    <div class="app-shell responsive-collapse">
      <aside class="app-sidebar">
        <button class="btn btn-primary" id="sc-new-wf" style="margin-bottom:6px; width:100%;">+ New Automation</button>
        <div style="display:flex; gap:6px; margin-bottom:8px;">
          <button class="btn btn-secondary" id="sc-import-wf" style="flex:1; font-size:11.5px;">Import JSON</button>
          <input type="file" accept=".json,application/json" id="sc-import-file" class="hidden" />
        </div>
        <div class="sidebar-section-label">My Workflows</div>
        <div id="sc-list"></div>
      </aside>
      <div class="app-main" id="sc-editor"></div>
    </div>
  `;

  const listEl = container.querySelector('#sc-list');
  const editorEl = container.querySelector('#sc-editor');
  const impFile = container.querySelector('#sc-import-file');

  async function load() {
    workflows = (await dbGetAll(STORES.WORKFLOWS)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!activeId || !workflows.some((w) => w.id === activeId)) {
      activeId = workflows[0]?.id || null;
    }
    render();
  }

  function render() {
    winObj.setTitle('Automation Studio — Zenith OS');
    listEl.innerHTML = workflows
      .map((w) => {
        const trig = TRIGGER_TYPES.find((t) => t.id === (w.trigger || 'manual')) || TRIGGER_TYPES[0];
        return `
        <button class="notes-list-item ${w.id === activeId ? 'active' : ''}" data-wf="${w.id}">
          <div style="display:flex; justify-content:space-between; align-items:center; gap:4px;">
            <span style="font-weight:700; font-size:13px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml(w.name)}</span>
            <span style="font-size:10px; padding:1px 6px; border-radius:999px; background:${w.enabled === false ? 'rgba(255,69,58,0.16)' : 'rgba(48,209,88,0.16)'}; color:${w.enabled === false ? '#ff453a' : '#30d158'};">${w.enabled === false ? 'Paused' : 'Active'}</span>
          </div>
          <div style="font-size:11px; color:var(--text-secondary);">${escapeHtml(trig.label)} · ${w.actions?.length || 0} block(s)</div>
        </button>`;
      })
      .join('');

    listEl.querySelectorAll('[data-wf]').forEach((b) =>
      b.addEventListener('click', () => {
        activeId = b.dataset.wf;
        lastRunLogs = null;
        render();
      })
    );

    const wf = workflows.find((w) => w.id === activeId);
    if (!wf) {
      editorEl.innerHTML = '<div style="padding:28px; color:var(--text-secondary);">Create an automation workflow to connect Zenith apps, files, and settings.</div>';
      return;
    }

    const trigMeta = TRIGGER_TYPES.find((t) => t.id === (wf.trigger || 'manual')) || TRIGGER_TYPES[0];
    const condMeta = wf.condition || 'always';
    const sensitiveCount = getSensitiveWorkflowSteps(wf).length;

    editorEl.innerHTML = `
      <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap; gap:6px;">
        <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <input class="app-input" id="wf-name" value="${escapeHtml(wf.name)}" style="font-weight:700; width:210px;" />
          <button class="btn ${wf.enabled === false ? 'btn-secondary' : 'btn-primary'}" id="wf-toggle-en" style="min-height:28px; font-size:11.5px;">${wf.enabled === false ? 'Paused' : 'Enabled'}</button>
          ${sensitiveCount > 0 ? `<span style="font-size:10.5px;font-weight:700;padding:2px 8px;border-radius:999px;background:rgba(255,159,10,0.18);color:#ff9f0a;" title="Prompts for confirmation before modifying files or system state">⚠ ${sensitiveCount} Sensitive Step${sensitiveCount === 1 ? '' : 's'}</span>` : ''}
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap;">
          <button class="btn btn-primary" id="wf-run">▶ Run Now</button>
          <button class="btn btn-secondary" id="wf-export">Export JSON</button>
          <button class="btn btn-secondary" id="wf-dup">Duplicate</button>
          <button class="btn btn-danger" id="wf-del">Delete</button>
        </div>
      </div>
      <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px;">
        <input class="app-input" id="wf-desc" placeholder="Workflow description..." value="${escapeHtml(wf.description || '')}" />

        <div class="settings-group" style="margin:0; padding:12px; gap:8px;">
          <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:10px;">
            <div>
              <label style="font-size:11.5px; font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px;">Trigger Event</label>
              <select class="app-input" id="wf-trigger" style="width:100%;">
                ${TRIGGER_TYPES.map((t) => `<option value="${t.id}" ${(wf.trigger || 'manual') === t.id ? 'selected' : ''}>${escapeHtml(t.label)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label style="font-size:11.5px; font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px;">${escapeHtml(trigMeta.paramLabel)}</label>
              <input class="app-input" id="wf-trigger-param" style="width:100%;" value="${escapeHtml(wf.triggerParam || '')}" placeholder="Filter parameter..." />
            </div>
            <div>
              <label style="font-size:11.5px; font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px;">Run Condition</label>
              <select class="app-input" id="wf-condition" style="width:100%;">
                ${CONDITION_TYPES.map((c) => `<option value="${c.id}" ${condMeta === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
              </select>
            </div>
            ${
              condMeta === 'file_exists'
                ? `<div>
                     <label style="font-size:11.5px; font-weight:700; color:var(--text-secondary); display:block; margin-bottom:4px;">Required Filename Match</label>
                     <input class="app-input" id="wf-cond-val" style="width:100%;" value="${escapeHtml(wf.conditionValue || '')}" placeholder="e.g. package.json" />
                   </div>`
                : ''
            }
          </div>
          <div style="font-size:11px; color:var(--text-muted);">${escapeHtml(trigMeta.hint)}</div>
        </div>

        <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
          <strong style="font-size:13px;">Action Blocks (drag handles or ↑/↓ to reorder)</strong>
          <div style="display:flex; gap:6px;">
            <select class="app-input" id="wf-add-type">
              ${ACTION_TYPES.map((t) => `<option value="${t.type}">${escapeHtml(t.label)}</option>`).join('')}
            </select>
            <button class="btn btn-secondary" id="wf-add-btn">+ Add Action</button>
          </div>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px;" id="wf-blocks">
          ${
            (wf.actions || []).length === 0
              ? '<div style="padding:14px; border:1px dashed var(--divider); border-radius:10px; color:var(--text-secondary);">No actions added yet.</div>'
              : wf.actions
                  .map((act, idx) => {
                    const meta = ACTION_TYPES.find((t) => t.type === act.type) || ACTION_TYPES[0];
                    return `
                  <div class="wf-block settings-group" data-bidx="${idx}" draggable="true" style="margin:0; padding:10px 12px; gap:8px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:8px;">
                      <span style="font-weight:700; font-size:12.5px; color:var(--accent); cursor:grab;" title="Drag to reorder">⋮⋮ ${idx + 1}. ${escapeHtml(meta.label)}</span>
                      <div style="display:flex; gap:4px; align-items:center;">
                        <select class="app-input wf-step-cond" data-idx="${idx}" style="min-height:24px; padding:2px 6px; font-size:11px; max-width:150px;" title="Optional per-step condition">
                          ${CONDITION_TYPES.filter((c) => c.id !== 'file_exists').map((c) => `<option value="${c.id}" ${(act.condition || 'always') === c.id ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
                        </select>
                        <button class="btn btn-secondary wf-up" data-idx="${idx}" style="padding:2px 8px; min-height:24px;" ${idx === 0 ? 'disabled' : ''}>↑</button>
                        <button class="btn btn-secondary wf-dn" data-idx="${idx}" style="padding:2px 8px; min-height:24px;" ${idx === wf.actions.length - 1 ? 'disabled' : ''}>↓</button>
                        <button class="btn btn-danger wf-rm" data-idx="${idx}" style="padding:2px 8px; min-height:24px;">×</button>
                      </div>
                    </div>
                    <input class="app-input wf-param" data-idx="${idx}" placeholder="${escapeHtml(meta.paramLabel)}" value="${escapeHtml(act.param || '')}" />
                  </div>`;
                  })
                  .join('')
          }
        </div>
        ${
          lastRunLogs
            ? `<div class="settings-group" style="margin:0; border-color:${lastRunLogs.ok ? '#30d158' : '#ff453a'};">
                 <div style="font-weight:700; font-size:12.5px; color:${lastRunLogs.ok ? '#30d158' : '#ff453a'};">
                   Execution ${lastRunLogs.skipped ? 'Skipped (Condition)' : lastRunLogs.ok ? 'Succeeded' : 'Failed'}
                 </div>
                 <pre style="margin:0; font-size:11.5px; font-family:var(--font-mono); white-space:pre-wrap;">${escapeHtml(lastRunLogs.logs.join('\n'))}</pre>
               </div>`
            : ''
        }
        ${
          Array.isArray(wf.lastRuns) && wf.lastRuns.length
            ? `<div class="settings-group" style="margin:0;">
                 <div style="font-weight:700; font-size:12.5px;">Recent Run History</div>
                 ${wf.lastRuns.slice(0, 5).map((r) => `
                   <div style="display:flex; justify-content:space-between; gap:8px; font-size:11.5px; color:var(--text-secondary);">
                     <span>${r.skipped ? '⏭ Skipped' : r.ok ? '✓ Ok' : '✕ Err'} · ${escapeHtml(r.summary || '')}</span>
                     <span>${new Date(r.at).toLocaleTimeString()}</span>
                   </div>`).join('')}
               </div>`
            : ''
        }
      </div>
    `;

    const saveWf = async () => {
      wf.updatedAt = Date.now();
      await dbPut(STORES.WORKFLOWS, wf);
    };

    editorEl.querySelector('#wf-name').addEventListener('input', async (e) => {
      wf.name = e.target.value;
      await saveWf();
      const firstSpan = listEl.querySelector(`[data-wf="${wf.id}"] span`);
      if (firstSpan) firstSpan.textContent = wf.name || 'Untitled';
    });
    editorEl.querySelector('#wf-toggle-en').addEventListener('click', async () => {
      wf.enabled = wf.enabled === false;
      await saveWf();
      render();
    });
    editorEl.querySelector('#wf-desc').addEventListener('input', async (e) => {
      wf.description = e.target.value;
      await saveWf();
    });
    editorEl.querySelector('#wf-trigger').addEventListener('change', async (e) => {
      wf.trigger = e.target.value;
      await saveWf();
      render();
    });
    editorEl.querySelector('#wf-trigger-param').addEventListener('input', async (e) => {
      wf.triggerParam = e.target.value;
      await saveWf();
    });
    editorEl.querySelector('#wf-condition').addEventListener('change', async (e) => {
      wf.condition = e.target.value;
      await saveWf();
      render();
    });
    editorEl.querySelector('#wf-cond-val')?.addEventListener('input', async (e) => {
      wf.conditionValue = e.target.value;
      await saveWf();
    });

    editorEl.querySelector('#wf-add-btn').addEventListener('click', async () => {
      const type = editorEl.querySelector('#wf-add-type').value;
      const meta = ACTION_TYPES.find((t) => t.type === type);
      wf.actions = wf.actions || [];
      wf.actions.push({ type, param: meta?.defaultParam || '', condition: 'always' });
      await saveWf();
      render();
    });

    editorEl.querySelectorAll('.wf-block').forEach((blk) => {
      const idx = Number(blk.dataset.bidx);
      blk.addEventListener('dragstart', () => {
        dragIdx = idx;
        blk.classList.add('dragging');
      });
      blk.addEventListener('dragend', () => {
        dragIdx = null;
        blk.classList.remove('dragging');
        editorEl.querySelectorAll('.wf-block').forEach((x) => x.classList.remove('drag-over'));
      });
      blk.addEventListener('dragover', (e) => {
        e.preventDefault();
        blk.classList.add('drag-over');
      });
      blk.addEventListener('dragleave', () => blk.classList.remove('drag-over'));
      blk.addEventListener('drop', async (e) => {
        e.preventDefault();
        blk.classList.remove('drag-over');
        if (dragIdx === null || dragIdx === idx) return;
        const [moved] = wf.actions.splice(dragIdx, 1);
        wf.actions.splice(idx, 0, moved);
        dragIdx = null;
        await saveWf();
        render();
      });
    });

    editorEl.querySelectorAll('.wf-step-cond').forEach((sel) =>
      sel.addEventListener('change', async () => {
        wf.actions[Number(sel.dataset.idx)].condition = sel.value;
        await saveWf();
      })
    );
    editorEl.querySelectorAll('.wf-param').forEach((inp) =>
      inp.addEventListener('input', async () => {
        wf.actions[Number(inp.dataset.idx)].param = inp.value;
        await saveWf();
      })
    );
    editorEl.querySelectorAll('.wf-up').forEach((b) =>
      b.addEventListener('click', async () => {
        const i = Number(b.dataset.idx);
        if (i > 0) {
          [wf.actions[i - 1], wf.actions[i]] = [wf.actions[i], wf.actions[i - 1]];
          await saveWf();
          render();
        }
      })
    );
    editorEl.querySelectorAll('.wf-dn').forEach((b) =>
      b.addEventListener('click', async () => {
        const i = Number(b.dataset.idx);
        if (i < wf.actions.length - 1) {
          [wf.actions[i + 1], wf.actions[i]] = [wf.actions[i], wf.actions[i + 1]];
          await saveWf();
          render();
        }
      })
    );
    editorEl.querySelectorAll('.wf-rm').forEach((b) =>
      b.addEventListener('click', async () => {
        wf.actions.splice(Number(b.dataset.idx), 1);
        await saveWf();
        render();
      })
    );
    editorEl.querySelector('#wf-run').addEventListener('click', async () => {
      lastRunLogs = await executeWorkflow(wf);
      render();
    });
    editorEl.querySelector('#wf-export').addEventListener('click', () => {
      const payload = JSON.stringify({ ...wf, exportedAt: new Date().toISOString() }, null, 2);
      const blob = new Blob([payload], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(wf.name || 'workflow').replace(/[^a-z0-9_-]+/gi, '_')}.zenith-workflow.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      sysState.showToast('Automation Exported', `Exported "${wf.name}" as JSON.`);
    });
    editorEl.querySelector('#wf-dup').addEventListener('click', async () => {
      const copy = {
        id: `wf_${Date.now().toString(36)}`,
        name: `${wf.name} Copy`,
        description: wf.description,
        trigger: wf.trigger || 'manual',
        triggerParam: wf.triggerParam || '',
        condition: wf.condition || 'always',
        conditionValue: wf.conditionValue || '',
        enabled: wf.enabled !== false,
        actions: wf.actions.map((a) => ({ ...a })),
        lastRuns: [],
        updatedAt: Date.now(),
      };
      await dbPut(STORES.WORKFLOWS, copy);
      workflows.unshift(copy);
      activeId = copy.id;
      render();
    });
    editorEl.querySelector('#wf-del').addEventListener('click', async () => {
      await dbDelete(STORES.WORKFLOWS, wf.id);
      workflows = workflows.filter((w) => w.id !== wf.id);
      activeId = workflows[0]?.id || null;
      lastRunLogs = null;
      render();
    });
  }

  async function createNewWorkflow() {
    const wf = {
      id: `wf_${Date.now().toString(36)}`,
      name: 'New Automation',
      description: '',
      trigger: 'manual',
      triggerParam: '',
      condition: 'always',
      conditionValue: '',
      enabled: true,
      actions: [{ type: 'notify', param: 'Hello from Automation Studio!', condition: 'always' }],
      lastRuns: [],
      updatedAt: Date.now(),
    };
    await dbPut(STORES.WORKFLOWS, wf);
    workflows.unshift(wf);
    activeId = wf.id;
    lastRunLogs = null;
    render();
  }

  container.querySelector('#sc-new-wf').addEventListener('click', createNewWorkflow);
  container.querySelector('#sc-import-wf').addEventListener('click', () => impFile.click());
  impFile.addEventListener('change', async () => {
    const f = impFile.files?.[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      if (!parsed || !Array.isArray(parsed.actions)) throw new Error('Invalid workflow JSON: missing actions array.');
      const imported = {
        id: `wf_${Date.now().toString(36)}`,
        name: String(parsed.name || 'Imported Automation'),
        description: String(parsed.description || ''),
        trigger: TRIGGER_TYPES.some((t) => t.id === parsed.trigger) ? parsed.trigger : 'manual',
        triggerParam: String(parsed.triggerParam || ''),
        condition: CONDITION_TYPES.some((c) => c.id === parsed.condition) ? parsed.condition : 'always',
        conditionValue: String(parsed.conditionValue || ''),
        enabled: parsed.enabled !== false,
        actions: parsed.actions.map((a) => ({ type: String(a.type || 'notify'), param: String(a.param || ''), condition: String(a.condition || 'always') })),
        lastRuns: [],
        updatedAt: Date.now(),
      };
      await dbPut(STORES.WORKFLOWS, imported);
      workflows.unshift(imported);
      activeId = imported.id;
      lastRunLogs = null;
      sysState.showToast('Automation Imported', `Loaded "${imported.name}".`);
      render();
    } catch (err) {
      sysState.showToast('Import Failed', err?.message || 'Could not parse workflow JSON.');
    }
    impFile.value = '';
  });

  const offMenu = bus.on('app:menu-action', ({ appId, windowId, action }) => {
    if (appId !== 'shortcuts') return;
    if (windowId && winObj?.id && windowId !== winObj.id) return;
    if (action === 'new') createNewWorkflow();
    else if (action === 'import') impFile.click();
  });
  appCtx?.addCleanup?.(offMenu);

  load();
  return {
    cleanup: () => offMenu(),
    onContext: (ctx) => {
      if (ctx?.workflowId) {
        activeId = ctx.workflowId;
        render();
      }
    },
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
