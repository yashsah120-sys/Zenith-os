import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { STORES, dbGetAll, dbPut } from '../core/storage.js';
import { searchSystemIndex } from '../core/search-index.js';
import { searchSettingsIndex } from '../core/settings-catalog.js';
import { getAvailableApps } from './registry.js';
import { dialogService } from '../core/dialogs.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'that', 'with', 'this', 'from', 'are', 'was', 'were', 'been',
  'have', 'has', 'had', 'not', 'but', 'you', 'your', 'can', 'will', 'all', 'into',
  'more', 'about', 'which', 'their', 'there', 'what', 'when', 'how', 'use', 'using',
]);

export function summarizeTextExtractive(text = '', maxSentences = 3) {
  const clean = String(text || '').replace(/\r\n/g, '\n').replace(/\s+/g, ' ').trim();
  if (!clean) {
    return { summary: '', sentencesUsed: 0, totalWords: 0 };
  }
  const totalWords = clean.split(/\s+/).filter(Boolean).length;
  const rawSentences = clean
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (rawSentences.length <= maxSentences) {
    return { summary: rawSentences.join(' '), sentencesUsed: rawSentences.length, totalWords };
  }

  const freq = new Map();
  for (const word of clean.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)) {
    if (word.length < 3 || STOP_WORDS.has(word)) continue;
    freq.set(word, (freq.get(word) || 0) + 1);
  }

  const scored = rawSentences.map((sentence, idx) => {
    const words = sentence.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
    let score = idx === 0 ? 1.5 : 0;
    for (const w of words) {
      if (freq.has(w)) score += freq.get(w);
    }
    const normScore = words.length ? score / Math.sqrt(words.length) : 0;
    return { sentence, idx, score: normScore };
  });

  const top = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, maxSentences))
    .sort((a, b) => a.idx - b.idx);

  return {
    summary: top.map((t) => t.sentence).join(' '),
    sentencesUsed: top.length,
    totalWords,
  };
}

export function draftAutomationFromGoal(rawGoal = '') {
  const goal = String(rawGoal || '').trim();
  const q = goal.toLowerCase();
  if (!goal) return null;

  const actions = [];
  if (/\bdark\b/.test(q)) {
    actions.push({ type: 'set_theme', param: 'dark' });
  } else if (/\blight\b/.test(q)) {
    actions.push({ type: 'set_theme', param: 'light' });
  }

  if (/\borganiz(e|ing)\b.*\bdownloads?\b|\bclean\b.*\bdownloads?\b/.test(q)) {
    actions.push({ type: 'organize_files', param: 'downloads' });
  } else if (/\borganiz(e|ing)\b.*\bdesktop\b/.test(q)) {
    actions.push({ type: 'organize_files', param: 'desktop' });
  }

  if (/\bproject\b.*\bfolder\b|\bscaffold\b/.test(q)) {
    const m = goal.match(/(?:named|called|for)\s+([a-zA-Z0-9_-]+)/i);
    actions.push({ type: 'create_project_folder', param: m?.[1] || 'NewWorkspaceProject' });
  }

  const appMatches = [
    ['notes', /\bnotes?\b/],
    ['code', /\b(code|developer studio|ide)\b/],
    ['terminal', /\bterminal\b/],
    ['browser', /\b(browser|compass|web)\b/],
    ['finder', /\b(files|finder)\b/],
    ['mail', /\bmail\b/],
    ['calendar', /\bcalendar\b/],
    ['settings', /\bsettings\b/],
    ['focus', /\bfocus\b/],
  ];
  for (const [appId, re] of appMatches) {
    if (re.test(q) && !actions.some((a) => a.type === 'open_app' && a.param === appId)) {
      actions.push({ type: 'open_app', param: appId });
    }
  }

  if (/\bworkspace\s*([1-9])\b/.test(q)) {
    const sp = q.match(/\bworkspace\s*([1-9])\b/)[1];
    actions.push({ type: 'switch_space', param: sp });
  }

  if (/\b(note|journal)\b/.test(q) && /\bcreate\b|\bnew\b|\blog\b/.test(q)) {
    actions.push({ type: 'create_note', param: goal.slice(0, 60) });
  }

  if (actions.length === 0) {
    actions.push({ type: 'open_app', param: 'notes' });
    actions.push({ type: 'notify', param: `Workflow triggered: ${goal.slice(0, 80)}` });
  }

  return {
    id: `wf_ast_${Date.now().toString(36)}`,
    name: goal.length > 42 ? `${goal.slice(0, 39)}...` : goal,
    description: `Drafted in Zenith Assistant from goal: "${goal}"`,
    trigger: 'manual',
    triggerParam: '',
    condition: 'always',
    conditionValue: '',
    enabled: true,
    actions,
    updatedAt: Date.now(),
  };
}

export async function runAssistantQuery(rawQuery = '', deps = {}) {
  const query = String(rawQuery || '').trim();
  if (!query) {
    return {
      reply: 'Ask me to open apps, find files or System Settings, summarize a document, or draft an Automation workflow.',
      actions: [],
      draftedWorkflow: null,
    };
  }

  const q = query.toLowerCase();
  const findApps = deps.getAvailableApps || getAvailableApps;
  const searchSys = deps.searchSystemIndex || searchSystemIndex;
  const searchSet = deps.searchSettingsIndex || searchSettingsIndex;
  const launchFn = deps.onLaunch || ((appId, context) => bus.emit('app:launch', { appId, context }));

  const actions = [];
  let draftedWorkflow = null;

  if (/\b(automate|workflow|shortcut|routine|organize)\b/.test(q)) {
    draftedWorkflow = draftAutomationFromGoal(query);
  }

  const [apps, sysGroups, settingHits] = await Promise.all([
    Promise.resolve(findApps()).catch(() => []),
    Promise.resolve(searchSys(query)).catch(() => []),
    Promise.resolve(searchSet(query, 4)).catch(() => []),
  ]);

  const matchedApps = (apps || [])
    .filter((a) => q.includes(a.name.toLowerCase()) || q.includes(a.id.toLowerCase()))
    .slice(0, 3);
  for (const app of matchedApps) {
    actions.push({
      kind: 'app',
      id: `app_${app.id}`,
      label: `Open ${app.name}`,
      appId: app.id,
      run: () => launchFn(app.id),
    });
  }

  for (const s of (settingHits || []).slice(0, 3)) {
    actions.push({
      kind: 'setting',
      id: `set_${s.tab}_${s.settingId || 'cat'}`,
      label: `Settings: ${s.title}`,
      appId: 'settings',
      context: { tab: s.tab, settingId: s.settingId || null },
      run: () => launchFn('settings', { tab: s.tab, settingId: s.settingId || null }),
    });
  }

  for (const grp of sysGroups || []) {
    for (const item of grp.items || []) {
      if (actions.length >= 8) break;
      if (item.node) {
        actions.push({
          kind: 'file',
          id: `file_${item.node.id}`,
          label: `Open File: ${item.title}`,
          nodeId: item.node.id,
          run: () => item.action?.(),
        });
      } else if (grp.group === 'Quick Actions') {
        actions.push({
          kind: 'command',
          id: `cmd_${actions.length}`,
          label: item.title,
          run: () => item.action?.(),
        });
      }
    }
  }

  let reply = '';
  if (draftedWorkflow) {
    reply = `Prepared a ${draftedWorkflow.actions.length}-step workflow draft "${draftedWorkflow.name}". Review its steps below and confirm before saving it to Automation Studio.`;
  } else if (actions.length > 0) {
    reply = `Found ${actions.length} local OS action(s) and result(s) matching "${query}". Select any action chip below to open or run it.`;
  } else {
    reply = `No direct local matches for "${query}". Zenith Assistant runs locally on your Drive files, Apps, Settings index, and extractive text summarizer (no external cloud LLM API key is attached). Try asking for a document to summarize, a System Setting, or an automation routine.`;
  }

  return { reply, actions: actions.slice(0, 8), draftedWorkflow };
}

export function mountAssistant(container, winObj, launchContext, appCtx) {
  winObj.setTitle('Zenith Assistant — Local OS Helper');
  const history = [
    {
      role: 'assistant',
      text: 'Hello! I index your Zenith Apps, System Settings, Drive files, and Notes locally — plus extractive text summarization and draft Automation Studio workflows.',
      actions: [],
      draftedWorkflow: null,
    },
  ];
  let summarySourceText = launchContext?.text || '';
  let summaryOutput = null;
  let vfsTextFiles = [];
  let notesList = [];
  let selectedSourceVal = '';

  async function refreshSources() {
    const [allNodes, allNotes] = await Promise.all([
      vfs.listAll().catch(() => []),
      dbGetAll(STORES.NOTES).catch(() => []),
    ]);
    vfsTextFiles = allNodes.filter(
      (n) =>
        n.type === 'file' &&
        n.parentId !== ROOT_IDS.TRASH &&
        !n.hidden &&
        (/\.(txt|md|json|html|csv|log)$/i.test(n.name || '') || String(n.mime || '').startsWith('text/'))
    );
    notesList = allNotes || [];
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-shell" style="flex-direction:column;">
        <div class="app-toolbar" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
          <div>
            <strong style="font-size:13.5px;">Zenith Assistant</strong>
            <span style="font-size:11px;color:var(--text-secondary);margin-left:6px;">Local Index & Extractive Summarizer (Offline Ready)</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-secondary ast-quick" data-q="Open Notes" style="min-height:24px;padding:2px 9px;font-size:11px;">Open Notes</button>
            <button class="btn btn-secondary ast-quick" data-q="Find settings for wallpaper" style="min-height:24px;padding:2px 9px;font-size:11px;">Wallpaper Settings</button>
            <button class="btn btn-secondary ast-quick" data-q="Automate organizing downloads folder" style="min-height:24px;padding:2px 9px;font-size:11px;">Draft Cleanup Flow</button>
          </div>
        </div>

        <div style="flex:1;min-height:0;display:grid;grid-template-columns:1.15fr 0.85fr;gap:0;" class="responsive-collapse">
          <div style="display:flex;flex-direction:column;min-height:0;border-right:1px solid var(--divider);">
            <div class="app-scroll" id="ast-chat" style="display:flex;flex-direction:column;gap:10px;">
              ${history
                .map(
                  (msg, mIdx) => `
                <div class="settings-group" style="margin:0;padding:10px 12px;background:${msg.role === 'user' ? 'var(--accent-soft)' : 'var(--surface-card)'};border-color:${msg.role === 'user' ? 'var(--accent)' : 'var(--divider)'};">
                  <div style="font-size:10.5px;font-weight:700;text-transform:uppercase;color:var(--text-muted);margin-bottom:4px;">${msg.role === 'user' ? 'You' : 'Zenith Assistant'}</div>
                  <div style="font-size:12.5px;line-height:1.5;">${escapeHtml(msg.text)}</div>
                  ${
                    msg.actions?.length
                      ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px;">
                           ${msg.actions.map((a, aIdx) => `<button type="button" class="btn btn-secondary ast-act" data-midx="${mIdx}" data-aidx="${aIdx}" style="min-height:26px;padding:3px 10px;font-size:11.5px;">${escapeHtml(a.label)}</button>`).join('')}
                         </div>`
                      : ''
                  }
                  ${
                    msg.draftedWorkflow
                      ? `<div style="margin-top:8px;padding:8px 10px;border-radius:10px;background:var(--surface-input);border:1px solid var(--divider);">
                           <div style="font-weight:700;font-size:12px;">Draft Automation: ${escapeHtml(msg.draftedWorkflow.name)}</div>
                           <ul style="margin:5px 0 8px 18px;padding:0;font-size:11.5px;color:var(--text-secondary);">
                             ${msg.draftedWorkflow.actions.map((s) => `<li><code>${escapeHtml(s.type)}</code> → ${escapeHtml(s.param)}</li>`).join('')}
                           </ul>
                           <button type="button" class="btn btn-primary ast-save-wf" data-midx="${mIdx}" style="min-height:26px;padding:3px 10px;font-size:11.5px;">Review & Save Workflow…</button>
                         </div>`
                      : ''
                  }
                </div>`
                )
                .join('')}
            </div>
            <form id="ast-form" style="padding:10px 12px;border-top:1px solid var(--divider);display:flex;gap:8px;">
              <input class="app-input" id="ast-input" placeholder="Ask to open apps, find settings, or draft an automation..." style="flex:1;" autocomplete="off" />
              <button type="submit" class="btn btn-primary">Ask</button>
            </form>
          </div>

          <div class="app-scroll" style="display:flex;flex-direction:column;gap:10px;">
            <div class="settings-group" style="margin:0;">
              <div style="font-weight:700;font-size:13px;">Extractive Document &amp; Note Summarizer</div>
              <div style="font-size:11.5px;color:var(--text-secondary);">Select any local text file or note (or paste text) to extract key sentences deterministically.</div>
              <select class="app-input" id="ast-source-sel">
                <option value="">— Paste custom text below —</option>
                ${vfsTextFiles.map((f) => `<option value="vfs:${escapeHtml(f.id)}" ${selectedSourceVal === `vfs:${f.id}` ? 'selected' : ''}>📄 File: ${escapeHtml(f.name)}</option>`).join('')}
                ${notesList.map((n) => `<option value="note:${escapeHtml(n.id)}" ${selectedSourceVal === `note:${n.id}` ? 'selected' : ''}>📝 Note: ${escapeHtml(n.title || 'Untitled')}</option>`).join('')}
              </select>
              <textarea class="app-input" id="ast-sum-text" rows="5" placeholder="Paste text to summarize..." style="resize:vertical;">${escapeHtml(summarySourceText)}</textarea>
              <button type="button" class="btn btn-primary" id="ast-sum-btn">Summarize Key Sentences</button>
              ${
                summaryOutput
                  ? `<div style="padding:8px 10px;border-radius:10px;background:var(--surface-input);border:1px solid var(--divider);font-size:12px;line-height:1.5;">
                       <div style="font-size:10.5px;color:var(--text-muted);margin-bottom:4px;">Extracted ${summaryOutput.sentencesUsed} sentence(s) from ${summaryOutput.totalWords} words</div>
                       <div>${escapeHtml(summaryOutput.summary || 'Not enough text to summarize.')}</div>
                     </div>`
                  : ''
              }
            </div>
          </div>
        </div>
      </div>
    `;

    const submitQuery = async (qText) => {
      const cleaned = String(qText || '').trim();
      if (!cleaned) return;
      history.push({ role: 'user', text: cleaned, actions: [], draftedWorkflow: null });
      const res = await runAssistantQuery(cleaned);
      history.push({ role: 'assistant', text: res.reply, actions: res.actions, draftedWorkflow: res.draftedWorkflow });
      render();
      const chatEl = container.querySelector('#ast-chat');
      if (chatEl) chatEl.scrollTop = chatEl.scrollHeight;
    };

    container.querySelector('#ast-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = container.querySelector('#ast-input')?.value || '';
      submitQuery(val);
    });
    container.querySelectorAll('.ast-quick').forEach((b) =>
      b.addEventListener('click', () => submitQuery(b.dataset.q))
    );
    container.querySelectorAll('.ast-act').forEach((b) =>
      b.addEventListener('click', () => {
        const msg = history[Number(b.dataset.midx)];
        const act = msg?.actions?.[Number(b.dataset.aidx)];
        act?.run?.();
      })
    );
    container.querySelectorAll('.ast-save-wf').forEach((b) =>
      b.addEventListener('click', async () => {
        const wf = history[Number(b.dataset.midx)]?.draftedWorkflow;
        if (!wf) return;
        const ok = await dialogService.confirm({
          title: 'Save Drafted Automation Workflow?',
          message: `Save "${wf.name}" (${wf.actions.length} step(s)) to Automation Studio? You can run or edit it there anytime.`,
          confirmLabel: 'Save Workflow',
        });
        if (!ok) return;
        await dbPut(STORES.WORKFLOWS, { ...wf, updatedAt: Date.now() });
        sysState.pushNotification('Zenith Assistant', `Saved "${wf.name}" to Automation Studio.`, {
          appId: 'shortcuts',
          context: { workflowId: wf.id },
        });
        bus.emit('app:launch', { appId: 'shortcuts', context: { workflowId: wf.id } });
      })
    );
    container.querySelector('#ast-source-sel')?.addEventListener('change', (e) => {
      selectedSourceVal = e.target.value;
      if (selectedSourceVal.startsWith('vfs:')) {
        const fid = selectedSourceVal.slice(4);
        const f = vfsTextFiles.find((x) => x.id === fid);
        summarySourceText = String(f?.content || '');
      } else if (selectedSourceVal.startsWith('note:')) {
        const nid = selectedSourceVal.slice(5);
        const n = notesList.find((x) => x.id === nid);
        summarySourceText = String(n?.body || '');
      }
      render();
    });
    container.querySelector('#ast-sum-text')?.addEventListener('input', (e) => {
      summarySourceText = e.target.value;
    });
    container.querySelector('#ast-sum-btn')?.addEventListener('click', () => {
      summarySourceText = container.querySelector('#ast-sum-text')?.value || '';
      summaryOutput = summarizeTextExtractive(summarySourceText, 3);
      render();
    });
  }

  refreshSources();

  return {
    onContext: (ctx) => {
      if (typeof ctx?.text === 'string') {
        summarySourceText = ctx.text;
        summaryOutput = summarizeTextExtractive(summarySourceText, 3);
        render();
      }
    },
  };
}
