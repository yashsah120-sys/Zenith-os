import { STORES, dbGetAll, dbPut, dbDelete, getAppData, setAppData } from '../core/storage.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';
import { dialogService } from '../core/dialogs.js';
import {
  fetchWeatherForLocation,
  searchCities,
  getSavedWeatherLocation,
  saveWeatherLocation,
  getCachedWeather,
  describeWmo,
} from '../core/weather-service.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export async function ensureSeededCommData() {
  const [contacts, reminders] = await Promise.all([dbGetAll(STORES.CONTACTS), dbGetAll(STORES.REMINDERS)]);
  if (contacts.length === 0) {
    await dbPut(STORES.CONTACTS, {
      id: 'cnt_zenith',
      name: 'Zenith Support',
      email: 'support@zenithos',
      phone: '+1-555-0100',
      company: 'Zenith OS',
      notes: 'Local workspace address book contact.',
      updatedAt: Date.now(),
    });
  }
  if (reminders.length === 0) {
    await dbPut(STORES.REMINDERS, {
      id: 'rem_seed_1',
      title: 'Customize widgets via Widget Studio',
      list: 'Personal',
      priority: 'medium',
      dueDate: new Date().toISOString().slice(0, 10),
      completed: false,
      createdAt: Date.now(),
    });
  }
}

export function mountContacts(container, winObj, launchContext) {
  winObj.setTitle('Contacts — Zenith OS');
  let contacts = [];
  let selectedId = launchContext?.contactId || null;
  let q = '';

  async function load() {
    contacts = (await dbGetAll(STORES.CONTACTS)).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    if (!selectedId || !contacts.some((c) => c.id === selectedId)) selectedId = contacts[0]?.id || null;
    render();
  }

  function render() {
    const query = q.trim().toLowerCase();
    const list = contacts.filter(
      (c) => !query || (c.name || '').toLowerCase().includes(query) || (c.email || '').toLowerCase().includes(query)
    );
    const active = contacts.find((c) => c.id === selectedId) || null;

    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:230px;">
          <div style="display:flex; gap:6px; margin-bottom:8px;">
            <input type="search" class="app-input" id="cnt-q" placeholder="Search..." value="${escapeHtml(q)}" style="flex:1; min-width:0;" />
            <button class="btn btn-primary" id="cnt-new">+</button>
          </div>
          <div id="cnt-list" style="display:flex; flex-direction:column; gap:4px;">
            ${list
              .map(
                (c) => `
              <button class="notes-list-item ${c.id === selectedId ? 'active' : ''}" data-cid="${c.id}">
                <div style="font-weight:700; font-size:13px;">${escapeHtml(c.name || 'Unnamed')}</div>
                <div style="font-size:11px; color:var(--text-secondary);">${escapeHtml(c.email || c.phone || 'No details')}</div>
              </button>`
              )
              .join('')}
          </div>
        </aside>
        <div class="app-main">
          <div class="app-scroll" id="cnt-detail">
            ${
              !active
                ? '<div style="color:var(--text-secondary);">Select or create a contact.</div>'
                : `
              <form id="cnt-form" style="display:flex; flex-direction:column; gap:10px; max-width:480px;">
                <div style="display:flex; align-items:center; gap:12px;">
                  <div style="width:52px; height:52px; border-radius:999px; background:var(--accent); color:#fff; display:flex; align-items:center; justify-content:center; font-size:20px; font-weight:700;">
                    ${escapeHtml((active.name || 'L')[0].toUpperCase())}
                  </div>
                  <div style="flex:1;">
                    <input class="app-input" id="cnt-name" value="${escapeHtml(active.name || '')}" placeholder="Full Name" style="width:100%; font-weight:700;" />
                  </div>
                </div>
                <input class="app-input" id="cnt-email" value="${escapeHtml(active.email || '')}" placeholder="Email" />
                <input class="app-input" id="cnt-phone" value="${escapeHtml(active.phone || '')}" placeholder="Phone" />
                <input class="app-input" id="cnt-company" value="${escapeHtml(active.company || '')}" placeholder="Company / Role" />
                <textarea class="app-input" id="cnt-notes" rows="4" placeholder="Notes...">${escapeHtml(active.notes || '')}</textarea>
                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button class="btn btn-primary" type="submit">Save Contact</button>
                  <button class="btn btn-secondary" type="button" id="cnt-wa">WhatsApp</button>
                  <button class="btn btn-secondary" type="button" id="cnt-mail">Email in Mail</button>
                  <button class="btn btn-secondary" type="button" id="cnt-msg">Message</button>
                  <button class="btn btn-secondary" type="button" id="cnt-cal">Schedule Meeting</button>
                  <button class="btn btn-secondary" type="button" id="cnt-share">Send To...</button>
                  <button class="btn btn-danger" type="button" id="cnt-del">Delete</button>
                </div>
              </form>`
            }
          </div>
        </div>
      </div>
    `;

    const qIn = container.querySelector('#cnt-q');
    qIn.addEventListener('input', () => {
      q = qIn.value;
      render();
      container.querySelector('#cnt-q')?.focus();
    });
    container.querySelector('#cnt-new').addEventListener('click', async () => {
      const c = { id: `cnt_${Date.now().toString(36)}`, name: 'New Contact', email: '', phone: '', company: '', notes: '', updatedAt: Date.now() };
      await dbPut(STORES.CONTACTS, c);
      selectedId = c.id;
      load();
    });
    container.querySelectorAll('[data-cid]').forEach((b) =>
      b.addEventListener('click', () => {
        selectedId = b.dataset.cid;
        render();
      })
    );

    if (active) {
      container.querySelector('#cnt-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        active.name = container.querySelector('#cnt-name').value.trim() || 'Unnamed';
        active.email = container.querySelector('#cnt-email').value.trim();
        active.phone = container.querySelector('#cnt-phone').value.trim();
        active.company = container.querySelector('#cnt-company').value.trim();
        active.notes = container.querySelector('#cnt-notes').value;
        active.updatedAt = Date.now();
        await dbPut(STORES.CONTACTS, active);
        bus.emit('contacts:changed');
        sysState.pushNotification('Contacts', `Saved "${active.name}".`);
        load();
      });
      container.querySelector('#cnt-wa').addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'whatsapp', context: { composeTo: active.email || active.name, peerName: active.name } });
      });
      container.querySelector('#cnt-mail').addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'mail', context: { composeTo: active.email || active.name } });
      });
      container.querySelector('#cnt-msg').addEventListener('click', () => {
        bus.emit('app:launch', { appId: 'messages', context: { recipient: active.name, phone: active.phone } });
      });
      container.querySelector('#cnt-cal').addEventListener('click', () => {
        bus.emit('app:launch', {
          appId: 'calendar',
          context: { createEvent: { title: `Meeting with ${active.name}`, date: new Date().toISOString().slice(0, 10), time: '14:00' } },
        });
      });
      container.querySelector('#cnt-share').addEventListener('click', () => {
        openHandoffSheet({
          sourceApp: 'contacts',
          title: active.name || 'Contact Card',
          text: `${active.name}\nEmail: ${active.email}\nPhone: ${active.phone}\nCompany: ${active.company}\n${active.notes || ''}`,
        });
      });
      container.querySelector('#cnt-del').addEventListener('click', async () => {
        await dbDelete(STORES.CONTACTS, active.id);
        selectedId = null;
        load();
      });
    }
  }

  const offCnt = bus.on('contacts:changed', () => load());
  load();
  return {
    cleanup: () => offCnt(),
    onContext: (ctx) => {
      if (ctx?.contactId) {
        selectedId = ctx.contactId;
        load();
      }
    },
    onGetHandoff: () => {
      const c = contacts.find((x) => x.id === selectedId);
      return {
        sourceApp: 'contacts',
        title: c?.name || 'Contacts',
        text: c ? `${c.name} (${c.email || c.phone})` : '',
      };
    },
  };
}

export function mountMessages(container, winObj, launchContext) {
  winObj.setTitle('Messages — Zenith OS');
  let threads = [];
  let activeId = null;
  let draftInput = launchContext?.draftText || '';

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.draftText) {
      draftInput = ctx.draftText;
    }
    if (ctx.recipient) {
      let existing = threads.find((t) => t.peer.toLowerCase() === ctx.recipient.toLowerCase());
      if (!existing) {
        existing = {
          id: `msg_${Date.now().toString(36)}`,
          peer: ctx.recipient,
          phone: ctx.phone || '',
          items: [],
          updatedAt: Date.now(),
        };
        await dbPut(STORES.MESSAGES, existing);
        threads.unshift(existing);
      }
      activeId = existing.id;
    } else if (!activeId && threads[0]) {
      activeId = threads[0].id;
    }
    render();
  }

  async function load() {
    threads = (await dbGetAll(STORES.MESSAGES)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (launchContext?.recipient || launchContext?.draftText) {
      await applyContext(launchContext);
      return;
    }
    if (!activeId && threads[0]) {
      activeId = threads[0].id;
    }
    render();
  }

  function render() {
    const active = threads.find((t) => t.id === activeId) || null;
    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:220px;">
          <div style="display:flex; gap:6px; margin-bottom:8px;">
            <button class="btn btn-primary" id="msg-new-thread" style="flex:1;">+ New</button>
            <button class="btn btn-secondary" id="msg-pick-contact" title="Start chat from Contacts">Contacts...</button>
          </div>
          <div style="display:flex; flex-direction:column; gap:4px;">
            ${threads
              .map(
                (t) => `
              <button class="notes-list-item ${t.id === activeId ? 'active' : ''}" data-tid="${t.id}">
                <div style="font-weight:700; font-size:13px;">${escapeHtml(t.peer)}</div>
                <div style="font-size:11px; color:var(--text-secondary);">${t.items?.length || 0} note(s)</div>
              </button>`
              )
              .join('')}
          </div>
        </aside>
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
            <strong>${active ? escapeHtml(active.peer) : 'Local Message Drafts'}</strong>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${active ? `<button class="btn btn-secondary" id="msg-to-mail">Email in Mail</button>` : ''}
              ${active ? `<button class="btn btn-secondary" id="msg-to-notes">Save Thread to Notes</button>` : ''}
              ${active?.phone ? `<a class="btn btn-secondary" href="sms:${escapeHtml(active.phone)}">Open Device SMS</a>` : ''}
              ${active ? `<button class="btn btn-danger" id="msg-del-thread">Delete</button>` : ''}
            </div>
          </div>
          <div style="padding:6px 12px; font-size:11.5px; background:var(--surface-input); border-bottom:1px solid var(--divider); color:var(--text-secondary);">
            Browser Sandbox Notice: Conversations are stored locally in IndexedDB as drafts/workspace notes; use "Open Device SMS" if your device supports carrier handoff.
          </div>
          <div class="app-scroll" style="display:flex; flex-direction:column; gap:8px;">
            ${
              !active
                ? '<div style="color:var(--text-secondary);">Create a thread or pick a Contact to compose drafts.</div>'
                : (active.items || [])
                    .map(
                      (m) => `
                    <div style="align-self:flex-end; max-width:80%; background:var(--accent); color:#fff; padding:8px 12px; border-radius:12px; font-size:13px;">
                      <div>${escapeHtml(m.text)}</div>
                      <div style="font-size:10px; opacity:.78; text-align:right; margin-top:3px;">${new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
                    </div>`
                    )
                    .join('')
            }
          </div>
          ${
            active
              ? `<form id="msg-send-form" class="app-toolbar" style="border-top:1px solid var(--divider); border-bottom:none; gap:6px;">
                   <button class="btn btn-secondary" type="button" id="msg-insert-note" title="Insert Note">Note...</button>
                   <button class="btn btn-secondary" type="button" id="msg-insert-clip" title="Insert from Clipboard">Clip...</button>
                   <input class="app-input" id="msg-in" placeholder="Write local message draft..." value="${escapeHtml(draftInput)}" style="flex:1;" />
                   <button class="btn btn-primary" type="submit">Save</button>
                 </form>`
              : ''
          }
        </div>
      </div>
    `;

    container.querySelector('#msg-pick-contact').addEventListener('click', async () => {
      const c = await pickFromApp('contact', { title: 'Message Someone from Contacts' });
      if (c) applyContext({ recipient: c.title, phone: c.phone });
    });
    container.querySelector('#msg-new-thread').addEventListener('click', async () => {
      const vals = await dialogService.form({
        title: 'New Message Thread',
        badge: 'Zenith Messages',
        fields: [
          { name: 'peer', label: 'Recipient Name', value: 'Project Team' },
          { name: 'phone', label: 'Optional Phone Number (for sms: handoff)', value: '', placeholder: '+1 555-0100' },
        ],
        confirmLabel: 'Create Thread',
      });
      if (!vals || !vals.peer?.trim()) return;
      const t = {
        id: `msg_${Date.now().toString(36)}`,
        peer: vals.peer.trim(),
        phone: (vals.phone || '').trim(),
        items: [],
        updatedAt: Date.now(),
      };
      await dbPut(STORES.MESSAGES, t);
      activeId = t.id;
      load();
    });
    container.querySelectorAll('[data-tid]').forEach((b) =>
      b.addEventListener('click', () => {
        activeId = b.dataset.tid;
        render();
      })
    );
    container.querySelector('#msg-to-mail')?.addEventListener('click', () => {
      const body = (active.items || []).map((m) => m.text).join('\n');
      bus.emit('app:launch', { appId: 'mail', context: { composeSubject: `Thread with ${active.peer}`, composeBody: body || draftInput } });
    });
    container.querySelector('#msg-to-notes')?.addEventListener('click', () => {
      const body = (active.items || []).map((m) => `• ${m.text}`).join('\n');
      bus.emit('app:launch', { appId: 'notes', context: { createNote: { folder: 'Messages', title: `Chat: ${active.peer}`, body } } });
    });
    container.querySelector('#msg-insert-note')?.addEventListener('click', async () => {
      const n = await pickFromApp('note');
      if (n) {
        const inp = container.querySelector('#msg-in');
        inp.value = `${inp.value ? inp.value + ' ' : ''}${n.title}: ${n.body.slice(0, 140)}`;
        draftInput = inp.value;
      }
    });
    container.querySelector('#msg-insert-clip')?.addEventListener('click', async () => {
      const c = await pickFromApp('clipboard');
      if (c) {
        const inp = container.querySelector('#msg-in');
        inp.value = `${inp.value ? inp.value + ' ' : ''}${c.text}`;
        draftInput = inp.value;
      }
    });
    container.querySelector('#msg-del-thread')?.addEventListener('click', async () => {
      await dbDelete(STORES.MESSAGES, active.id);
      activeId = null;
      load();
    });
    container.querySelector('#msg-send-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const inp = container.querySelector('#msg-in');
      const txt = inp.value.trim();
      if (!txt) return;
      draftInput = '';
      active.items = active.items || [];
      active.items.push({ text: txt, at: Date.now() });
      active.updatedAt = Date.now();
      await dbPut(STORES.MESSAGES, active);
      load();
    });
  }

  load();
  return {
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => {
      const active = threads.find((t) => t.id === activeId);
      const body = active ? (active.items || []).map((m) => m.text).join('\n') : '';
      return { sourceApp: 'messages', title: active ? `Chat: ${active.peer}` : 'Messages', text: body || draftInput };
    },
  };
}

export function mountReminders(container, winObj, launchContext) {
  winObj.setTitle('Reminders — Zenith OS');
  let items = [];
  let activeList = 'All';

  async function createFromContext(ctx) {
    if (!ctx?.createTitle) return;
    await dbPut(STORES.REMINDERS, {
      id: `rem_${Date.now().toString(36)}`,
      title: String(ctx.createTitle).trim(),
      list: ctx.list || 'Personal',
      dueDate: ctx.dueDate || new Date().toISOString().slice(0, 10),
      priority: ctx.priority || 'medium',
      completed: false,
      createdAt: Date.now(),
    });
    bus.emit('reminders:changed');
    load();
  }

  async function load() {
    items = (await dbGetAll(STORES.REMINDERS)).sort((a, b) => Number(a.completed) - Number(b.completed) || (b.createdAt || 0) - (a.createdAt || 0));
    render();
  }

  function render() {
    const lists = ['All', 'Personal', 'Work', 'Shopping'];
    const visible = activeList === 'All' ? items : items.filter((i) => (i.list || 'Personal') === activeList);

    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:185px;">
          <div class="sidebar-section-label">Lists</div>
          ${lists
            .map(
              (l) => `<button class="sidebar-item ${l === activeList ? 'active' : ''}" data-rl="${l}">${l}</button>`
            )
            .join('')}
          <div class="sidebar-section-label" style="margin-top:8px;">Connected Apps</div>
          <button class="sidebar-item" id="rem-open-cal">📅 Open Calendar</button>
          <button class="sidebar-item" id="rem-open-focus">⏱ Focus Timer</button>
        </aside>
        <div class="app-main">
          <form id="rem-form" class="app-toolbar" style="flex-wrap:wrap;">
            <input class="app-input" id="rem-title" placeholder="New reminder..." style="flex:1; min-width:160px;" required />
            <input type="date" class="app-input" id="rem-due" value="${new Date().toISOString().slice(0, 10)}" />
            <select class="app-input" id="rem-pri">
              <option value="low">Low</option>
              <option value="medium" selected>Medium</option>
              <option value="high">High</option>
            </select>
            <button class="btn btn-primary" type="submit">Add</button>
          </form>
          <div class="app-scroll" style="display:flex; flex-direction:column; gap:6px;">
            ${
              visible.length === 0
                ? '<div style="color:var(--text-secondary);">No reminders in this list.</div>'
                : visible
                    .map(
                      (r) => `
                    <div class="settings-row" style="padding:8px 10px; border:1px solid var(--divider); border-radius:10px; gap:6px;">
                      <label style="display:flex; align-items:center; gap:8px; flex:1; cursor:pointer;">
                        <input type="checkbox" class="rem-chk" data-id="${r.id}" ${r.completed ? 'checked' : ''} />
                        <div>
                          <div style="font-weight:600; ${r.completed ? 'text-decoration:line-through; opacity:.55;' : ''}">${escapeHtml(r.title)}</div>
                          <div style="font-size:11px; color:var(--text-secondary);">${escapeHtml(r.list || 'Personal')} · Due: ${escapeHtml(r.dueDate || 'None')} · Priority: ${escapeHtml(r.priority || 'medium')}</div>
                        </div>
                      </label>
                      <button class="btn btn-secondary rem-cal" data-id="${r.id}" style="padding:2px 8px; min-height:24px; font-size:11px;" title="Schedule in Calendar">Calendar</button>
                      <button class="btn btn-secondary rem-note" data-id="${r.id}" style="padding:2px 8px; min-height:24px; font-size:11px;" title="Send to Notes">Note</button>
                      <button class="btn btn-danger rem-del" data-id="${r.id}" style="padding:2px 8px; min-height:24px;">×</button>
                    </div>`
                    )
                    .join('')
            }
          </div>
        </div>
      </div>
    `;

    container.querySelector('#rem-open-cal').addEventListener('click', () => bus.emit('app:launch', { appId: 'calendar' }));
    container.querySelector('#rem-open-focus').addEventListener('click', () => bus.emit('app:launch', { appId: 'focus' }));
    container.querySelectorAll('[data-rl]').forEach((b) =>
      b.addEventListener('click', () => {
        activeList = b.dataset.rl;
        render();
      })
    );
    container.querySelector('#rem-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const title = container.querySelector('#rem-title').value.trim();
      if (!title) return;
      await dbPut(STORES.REMINDERS, {
        id: `rem_${Date.now().toString(36)}`,
        title,
        list: activeList === 'All' ? 'Personal' : activeList,
        dueDate: container.querySelector('#rem-due').value || '',
        priority: container.querySelector('#rem-pri').value,
        completed: false,
        createdAt: Date.now(),
      });
      bus.emit('reminders:changed');
      load();
    });
    container.querySelectorAll('.rem-chk').forEach((cb) =>
      cb.addEventListener('change', async () => {
        const r = items.find((x) => x.id === cb.dataset.id);
        if (!r) return;
        r.completed = cb.checked;
        await dbPut(STORES.REMINDERS, r);
        bus.emit('reminders:changed');
        load();
      })
    );
    container.querySelectorAll('.rem-cal').forEach((b) =>
      b.addEventListener('click', () => {
        const r = items.find((x) => x.id === b.dataset.id);
        if (r) {
          bus.emit('app:launch', {
            appId: 'calendar',
            context: { createEvent: { title: r.title, date: r.dueDate || new Date().toISOString().slice(0, 10), kind: 'reminder', time: '09:00' } },
          });
        }
      })
    );
    container.querySelectorAll('.rem-note').forEach((b) =>
      b.addEventListener('click', () => {
        const r = items.find((x) => x.id === b.dataset.id);
        if (r) {
          bus.emit('app:launch', {
            appId: 'notes',
            context: { createNote: { title: r.title, body: `Reminder (${r.list || 'Personal'})\nDue: ${r.dueDate || 'None'}\nPriority: ${r.priority}` } },
          });
        }
      })
    );
    container.querySelectorAll('.rem-del').forEach((b) =>
      b.addEventListener('click', async () => {
        await dbDelete(STORES.REMINDERS, b.dataset.id);
        bus.emit('reminders:changed');
        load();
      })
    );
  }

  if (launchContext?.createTitle) createFromContext(launchContext);
  else load();

  return {
    onContext: (ctx) => createFromContext(ctx),
    onGetHandoff: () => ({
      sourceApp: 'reminders',
      title: `Reminders (${activeList})`,
      text: items.filter((r) => !r.completed).map((r) => `• ${r.title} (${r.dueDate || 'No date'})`).join('\n'),
    }),
  };
}

export function mountJournal(container, winObj, launchContext) {
  winObj.setTitle('Journal — Zenith OS');
  let entries = [];
  let activeId = null;
  const moods = ['Focused', 'Energized', 'Calm', 'Reflective', 'Stressed'];

  async function appendFromContext(ctx) {
    if (!ctx?.appendText) return;
    const today = new Date().toISOString().slice(0, 10);
    let target = entries.find((e) => e.date === today) || entries[0];
    if (!target) {
      target = { id: `jn_${Date.now().toString(36)}`, date: today, mood: ctx.mood || 'Focused', body: '', updatedAt: Date.now() };
      entries.unshift(target);
    }
    target.body = `${target.body ? target.body + '\n\n' : ''}${ctx.appendText}`;
    target.updatedAt = Date.now();
    await dbPut(STORES.JOURNAL, target);
    activeId = target.id;
    render();
  }

  async function load() {
    entries = (await dbGetAll(STORES.JOURNAL)).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.updatedAt || 0) - (a.updatedAt || 0));
    if (!activeId && entries[0]) activeId = entries[0].id;
    if (launchContext?.appendText) {
      await appendFromContext(launchContext);
      return;
    }
    render();
  }

  function render() {
    const active = entries.find((e) => e.id === activeId) || null;
    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:225px;">
          <button class="btn btn-primary" id="jn-new" style="margin-bottom:8px;">+ Today's Entry</button>
          <div style="display:flex; flex-direction:column; gap:4px;">
            ${entries
              .map(
                (e) => `
              <button class="notes-list-item ${e.id === activeId ? 'active' : ''}" data-jid="${e.id}">
                <div style="font-weight:700; font-size:13px;">${escapeHtml(e.date)} · ${escapeHtml(e.mood || 'Calm')}</div>
                <div style="font-size:11px; color:var(--text-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${escapeHtml((e.body || 'Empty entry').slice(0, 48))}</div>
              </button>`
              )
              .join('')}
          </div>
        </aside>
        <div class="app-main">
          ${
            !active
              ? '<div style="padding:24px; color:var(--text-secondary);">Create a journal entry to capture daily reflections.</div>'
              : `
            <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
              <div style="display:flex; gap:6px; align-items:center;">
                <input type="date" class="app-input" id="jn-date" value="${escapeHtml(active.date)}" />
                <select class="app-input" id="jn-mood">
                  ${moods.map((m) => `<option ${m === active.mood ? 'selected' : ''}>${m}</option>`).join('')}
                </select>
              </div>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button class="btn btn-secondary" id="jn-weather">Insert Weather</button>
                <button class="btn btn-secondary" id="jn-photo">Link Photo...</button>
                <button class="btn btn-secondary" id="jn-prompt">Prompt</button>
                <button class="btn btn-secondary" id="jn-share">Send To...</button>
                <button class="btn btn-secondary" id="jn-export">Export .md</button>
                <button class="btn btn-danger" id="jn-del">Delete</button>
              </div>
            </div>
            <textarea class="textedit-textarea" id="jn-body" placeholder="Write about today...">${escapeHtml(active.body || '')}</textarea>`
          }
        </div>
      </div>
    `;

    container.querySelector('#jn-new').addEventListener('click', async () => {
      const e = { id: `jn_${Date.now().toString(36)}`, date: new Date().toISOString().slice(0, 10), mood: 'Focused', body: '', updatedAt: Date.now() };
      await dbPut(STORES.JOURNAL, e);
      activeId = e.id;
      load();
    });
    container.querySelectorAll('[data-jid]').forEach((b) =>
      b.addEventListener('click', () => {
        activeId = b.dataset.jid;
        render();
      })
    );
    if (active) {
      const save = async () => {
        active.date = container.querySelector('#jn-date').value;
        active.mood = container.querySelector('#jn-mood').value;
        active.body = container.querySelector('#jn-body').value;
        active.updatedAt = Date.now();
        await dbPut(STORES.JOURNAL, active);
      };
      container.querySelector('#jn-date').addEventListener('change', save);
      container.querySelector('#jn-mood').addEventListener('change', save);
      container.querySelector('#jn-body').addEventListener('input', save);
      container.querySelector('#jn-weather').addEventListener('click', async () => {
        const loc = getSavedWeatherLocation();
        const cached = getCachedWeather() || (await fetchWeatherForLocation(loc, false).catch(() => null));
        const cur = cached?.current;
        const line = cur ? `[Weather in ${loc.name}: ${Math.round(cur.temperature_2m)}°C, ${describeWmo(cur.weather_code)[0]}]` : `[Location: ${loc.name}]`;
        const area = container.querySelector('#jn-body');
        area.value = `${area.value ? area.value + '\n' : ''}${line}\n`;
        save();
      });
      container.querySelector('#jn-photo').addEventListener('click', async () => {
        const p = await pickFromApp('photo', { title: 'Reference Photo in Journal' });
        if (p) {
          const area = container.querySelector('#jn-body');
          area.value = `${area.value ? area.value + '\n' : ''}[Photo Memory: ${p.title}]\n`;
          save();
        }
      });
      container.querySelector('#jn-prompt').addEventListener('click', () => {
        const prompts = [
          'What is one milestone you feel proud of today?',
          'What distraction can you remove tomorrow morning?',
          'Which idea deserves 30 minutes of deep focus?',
        ];
        const area = container.querySelector('#jn-body');
        area.value = `${area.value ? area.value + '\n\n' : ''}Prompt: ${prompts[Math.floor(Math.random() * prompts.length)]}\n`;
        save();
      });
      container.querySelector('#jn-share').addEventListener('click', () => {
        openHandoffSheet({ sourceApp: 'journal', title: `Journal (${active.date})`, text: active.body || '' });
      });
      container.querySelector('#jn-export').addEventListener('click', async () => {
        await vfs.createFile(ROOT_IDS.DOCUMENTS, `Journal-${active.date}.md`, `# Journal (${active.date} · ${active.mood})\n\n${active.body}`, 'text/markdown');
        sysState.pushNotification('Journal', `Saved Journal-${active.date}.md to Documents.`, { appId: 'finder', context: { folderId: ROOT_IDS.DOCUMENTS } });
      });
      container.querySelector('#jn-del').addEventListener('click', async () => {
        await dbDelete(STORES.JOURNAL, active.id);
        activeId = null;
        load();
      });
    }
  }
  load();
  return {
    onContext: (ctx) => appendFromContext(ctx),
    onGetHandoff: () => {
      const active = entries.find((e) => e.id === activeId);
      return { sourceApp: 'journal', title: active ? `Journal ${active.date}` : 'Journal', text: active?.body || '' };
    },
  };
}

export function mountMaps(container, winObj, launchContext) {
  winObj.setTitle('Maps — Zenith OS');
  let pins = [];
  let active = launchContext?.lat !== undefined
    ? { name: launchContext.name || launchContext.query || 'Location', lat: Number(launchContext.lat), lon: Number(launchContext.lon) }
    : { name: 'San Francisco, CA', lat: 37.7749, lon: -122.4194 };
  let results = [];
  let errorMsg = null;

  async function searchPlace(q) {
    errorMsg = null;
    try {
      const resp = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=5&q=${encodeURIComponent(q)}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      results = (data || []).map((x) => ({ name: x.display_name, lat: parseFloat(x.lat), lon: parseFloat(x.lon) }));
      if (results.length) active = results[0];
      else errorMsg = 'No matching locations returned.';
    } catch (err) {
      errorMsg = `Map lookup unavailable offline or blocked (${err.message}).`;
    }
    render();
  }

  async function init() {
    pins = await getAppData('maps_pins', [{ name: 'San Francisco', lat: 37.7749, lon: -122.4194 }]);
    if (launchContext?.query && launchContext.lat === undefined) {
      await searchPlace(launchContext.query);
      return;
    }
    render();
  }

  function osmEmbedUrl(lat, lon) {
    const d = 0.04;
    const bbox = `${lon - d},${lat - d},${lon + d},${lat + d}`;
    return `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${lat},${lon}`;
  }

  function render() {
    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:235px;">
          <form id="map-search-form" style="display:flex; gap:5px; margin-bottom:8px;">
            <input class="app-input" id="map-q" placeholder="Search place (Nominatim)..." style="flex:1; min-width:0;" />
            <button class="btn btn-primary" type="submit">Go</button>
          </form>
          ${errorMsg ? `<div style="font-size:11.5px; color:#ff453a; margin-bottom:6px;">${escapeHtml(errorMsg)}</div>` : ''}
          ${
            results.length
              ? `<div class="sidebar-section-label">Search Results</div>
                 ${results
                   .map(
                     (r, i) => `<button class="notes-list-item map-res" data-i="${i}" style="font-size:12px;">${escapeHtml(r.name)}</button>`
                   )
                   .join('')}`
              : ''
          }
          <div class="sidebar-section-label">Saved Pins</div>
          <div style="display:flex; flex-direction:column; gap:4px;">
            ${pins
              .map(
                (p, i) => `
              <div style="display:flex; gap:4px;">
                <button class="notes-list-item map-pin" data-i="${i}" style="flex:1; font-size:12px;">📍 ${escapeHtml(p.name)}</button>
                <button class="btn btn-secondary map-del" data-i="${i}" style="padding:2px 7px; min-height:24px;">×</button>
              </div>`
              )
              .join('')}
          </div>
        </aside>
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
            <span style="font-size:12.5px; font-weight:600;">${escapeHtml(active.name)} (${active.lat.toFixed(4)}, ${active.lon.toFixed(4)})</span>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-secondary" id="map-save-pin">Save Pin</button>
              <button class="btn btn-secondary" id="map-open-wx">Weather</button>
              <button class="btn btn-secondary" id="map-share">Send To...</button>
              <a class="btn btn-primary" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${active.lat}&mlon=${active.lon}#map=14/${active.lat}/${active.lon}">Open OSM ↗</a>
            </div>
          </div>
          <iframe src="${osmEmbedUrl(active.lat, active.lon)}" style="flex:1; width:100%; border:none; background:#e2e8f0;" title="OpenStreetMap View"></iframe>
        </div>
      </div>
    `;

    container.querySelector('#map-search-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = container.querySelector('#map-q').value.trim();
      if (q) await searchPlace(q);
    });
    container.querySelector('#map-open-wx').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'weather', context: { city: active.name.split(',')[0], lat: active.lat, lon: active.lon } });
    });
    container.querySelector('#map-share').addEventListener('click', () => {
      openHandoffSheet({
        sourceApp: 'maps',
        title: active.name,
        url: `https://www.openstreetmap.org/?mlat=${active.lat}&mlon=${active.lon}#map=14/${active.lat}/${active.lon}`,
        text: `${active.name}\nCoordinates: ${active.lat.toFixed(4)}, ${active.lon.toFixed(4)}`,
      });
    });
    container.querySelectorAll('.map-res').forEach((b) =>
      b.addEventListener('click', () => {
        active = results[Number(b.dataset.i)];
        render();
      })
    );
    container.querySelectorAll('.map-pin').forEach((b) =>
      b.addEventListener('click', () => {
        active = pins[Number(b.dataset.i)];
        render();
      })
    );
    container.querySelectorAll('.map-del').forEach((b) =>
      b.addEventListener('click', async () => {
        pins.splice(Number(b.dataset.i), 1);
        await setAppData('maps_pins', pins);
        render();
      })
    );
    container.querySelector('#map-save-pin').addEventListener('click', async () => {
      pins.unshift({ ...active });
      await setAppData('maps_pins', pins.slice(0, 20));
      render();
    });
  }

  init();
  return {
    onContext: (ctx) => {
      if (ctx?.lat !== undefined && ctx?.lon !== undefined) {
        active = { name: ctx.name || ctx.query || 'Location', lat: Number(ctx.lat), lon: Number(ctx.lon) };
        render();
      } else if (ctx?.query) {
        searchPlace(ctx.query);
      }
    },
    onGetHandoff: () => ({
      sourceApp: 'maps',
      title: active.name,
      url: `https://www.openstreetmap.org/?mlat=${active.lat}&mlon=${active.lon}#map=14/${active.lat}/${active.lon}`,
      text: `${active.name} (${active.lat.toFixed(4)}, ${active.lon.toFixed(4)})`,
    }),
  };
}

export function mountWeather(container, winObj, launchContext) {
  winObj.setTitle('Weather — Zenith OS');
  let loc = launchContext?.lat !== undefined
    ? { name: launchContext.city || 'Custom Location', country: '', lat: Number(launchContext.lat), lon: Number(launchContext.lon) }
    : getSavedWeatherLocation();
  let data = getCachedWeather();
  let cities = [];
  let loading = true;
  let error = null;

  async function refresh(force = false) {
    loading = true;
    error = null;
    render();
    try {
      data = await fetchWeatherForLocation(loc, force);
    } catch (err) {
      error = err.message;
    }
    loading = false;
    render();
  }

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.lat !== undefined && ctx.lon !== undefined) {
      loc = { name: ctx.city || 'Location', country: '', lat: Number(ctx.lat), lon: Number(ctx.lon) };
      saveWeatherLocation(loc);
      await refresh(true);
    } else if (ctx.city) {
      try {
        const hits = await searchCities(ctx.city);
        if (hits[0]) {
          loc = hits[0];
          saveWeatherLocation(loc);
          await refresh(true);
        }
      } catch {}
    }
  }

  function render() {
    const cur = data?.current;
    const daily = data?.daily;
    const [condText, condIcon] = cur ? describeWmo(cur.weather_code) : ['—', '🌤'];

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
          <form id="wx-city-form" style="display:flex; gap:6px; flex:1; min-width:200px;">
            <input class="app-input" id="wx-city-q" placeholder="Search city (Open-Meteo)..." style="flex:1;" />
            <button class="btn btn-secondary" type="submit">Search</button>
          </form>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="wx-open-maps">Open in Maps</button>
            <button class="btn btn-secondary" id="wx-to-journal">Log to Journal</button>
            <button class="btn btn-secondary" id="wx-share">Send To...</button>
            <button class="btn btn-primary" id="wx-refresh">Refresh</button>
          </div>
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:14px;">
          ${
            cities.length
              ? `<div class="settings-group" style="margin:0;">
                   <div style="font-size:12px; font-weight:700;">Select City</div>
                   <div style="display:flex; gap:6px; flex-wrap:wrap;">
                     ${cities
                       .map(
                         (c, i) => `<button class="btn btn-secondary wx-pick-city" data-i="${i}">${escapeHtml(c.name)}${c.admin1 ? `, ${escapeHtml(c.admin1)}` : ''} (${escapeHtml(c.country)})</button>`
                       )
                       .join('')}
                   </div>
                 </div>`
              : ''
          }
          ${error ? `<div class="settings-group" style="margin:0; border-color:#ffd60a; font-size:12.5px;">Live forecast error: ${escapeHtml(error)}${cur ? ' (showing cached forecast)' : ''}</div>` : ''}
          ${
            cur
              ? `
            <div class="settings-group" style="margin:0; display:flex; flex-direction:row; justify-content:space-between; align-items:center; flex-wrap:wrap;">
              <div>
                <div style="font-size:18px; font-weight:700;">${escapeHtml(loc.name)}, ${escapeHtml(loc.country || '')}</div>
                <div style="font-size:13px; color:var(--text-secondary);">${condIcon} ${condText} · ${loading ? 'Updating...' : `Updated ${new Date(data.fetchedAt).toLocaleTimeString()}`}</div>
              </div>
              <div style="text-align:right;">
                <div style="font-size:40px; font-weight:700;">${Math.round(cur.temperature_2m)}°C</div>
                <div style="font-size:12px; color:var(--text-secondary);">Feels ${Math.round(cur.apparent_temperature)}°C · Wind ${cur.wind_speed_10m} km/h · RH ${cur.relative_humidity_2m}%</div>
              </div>
            </div>
            <div class="settings-group" style="margin:0;">
              <div style="font-weight:700; font-size:13px;">5-Day Forecast</div>
              ${(daily?.time || [])
                .map((day, idx) => {
                  const [lbl, ico] = describeWmo(daily.weather_code[idx]);
                  return `
                  <div class="settings-row">
                    <span>${escapeHtml(day)}</span>
                    <span>${ico} ${escapeHtml(lbl)}</span>
                    <strong>${Math.round(daily.temperature_2m_min[idx])}° / ${Math.round(daily.temperature_2m_max[idx])}°C</strong>
                  </div>`;
                })
                .join('')}
            </div>`
              : `<div style="color:var(--text-secondary);">${loading ? 'Loading live Open-Meteo weather...' : 'Unable to load weather offline.'}</div>`
          }
        </div>
      </div>
    `;

    container.querySelector('#wx-refresh').addEventListener('click', () => refresh(true));
    container.querySelector('#wx-open-maps').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'maps', context: { name: loc.name, lat: loc.lat, lon: loc.lon, query: loc.name } });
    });
    container.querySelector('#wx-to-journal').addEventListener('click', () => {
      const summary = cur
        ? `Weather in ${loc.name}: ${Math.round(cur.temperature_2m)}°C (${condText}, Wind ${cur.wind_speed_10m} km/h)`
        : `Weather check for ${loc.name}`;
      bus.emit('app:launch', { appId: 'journal', context: { appendText: summary } });
    });
    container.querySelector('#wx-share').addEventListener('click', () => {
      const summary = cur
        ? `${loc.name}: ${Math.round(cur.temperature_2m)}°C, ${condText} (Feels ${Math.round(cur.apparent_temperature)}°C, Wind ${cur.wind_speed_10m} km/h)`
        : loc.name;
      openHandoffSheet({ sourceApp: 'weather', title: `Weather — ${loc.name}`, text: summary });
    });
    container.querySelector('#wx-city-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const q = container.querySelector('#wx-city-q').value.trim();
      if (!q) return;
      try {
        cities = await searchCities(q);
      } catch (err) {
        error = err.message;
      }
      render();
    });
    container.querySelectorAll('.wx-pick-city').forEach((b) =>
      b.addEventListener('click', () => {
        loc = cities[Number(b.dataset.i)];
        saveWeatherLocation(loc);
        cities = [];
        refresh(true);
      })
    );
  }

  if (launchContext?.city && launchContext?.lat === undefined) {
    applyContext(launchContext);
  } else {
    refresh(false);
  }

  return {
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => {
      const cur = data?.current;
      return {
        sourceApp: 'weather',
        title: `Weather — ${loc.name}`,
        text: cur ? `${loc.name}: ${Math.round(cur.temperature_2m)}°C, ${describeWmo(cur.weather_code)[0]}` : loc.name,
      };
    },
  };
}
