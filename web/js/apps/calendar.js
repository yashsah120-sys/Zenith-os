import { STORES, dbGetAll, dbPut, dbDelete } from '../core/storage.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { pickFromApp, openHandoffSheet } from '../core/interconnect.js';

export async function ensureSeededCalendar() {
  const existing = await dbGetAll(STORES.CALENDAR);
  if (existing.length > 0) return;
  const today = toDateKey(new Date());
  await dbPut(STORES.CALENDAR, {
    id: 'cal_welcome',
    date: today,
    kind: 'event',
    time: '10:00',
    title: 'Explore Zenith OS Desktop',
    done: false,
  });
  await dbPut(STORES.CALENDAR, {
    id: 'rem_backup',
    date: today,
    kind: 'reminder',
    time: '16:00',
    title: 'Try snapping two windows side-by-side',
    done: false,
  });
}

export function mountCalendar(container, winObj, launchContext) {
  const now = new Date();
  let viewMode = 'month'; // 'month' | 'week' | 'day'
  let viewYear = now.getFullYear();
  let viewMonth = now.getMonth();
  let selectedDate = launchContext?.date || toDateKey(now);
  let editingId = null;
  let items = [];

  container.innerHTML = `
    <div class="app-shell responsive-collapse">
      <div class="app-main">
        <div class="app-toolbar" style="justify-content:space-between;">
          <div style="display:flex; align-items:center; gap:6px;">
            <button class="btn btn-secondary" id="cal-prev">←</button>
            <strong id="cal-period-label" style="min-width:140px; text-align:center;"></strong>
            <button class="btn btn-secondary" id="cal-next">→</button>
            <button class="btn btn-secondary" id="cal-today">Today</button>
          </div>
          <div style="display:flex; gap:4px;">
            <button class="btn btn-primary cal-view-btn" data-view="month">Month</button>
            <button class="btn btn-secondary cal-view-btn" data-view="week">Week</button>
            <button class="btn btn-secondary cal-view-btn" data-view="day">Day</button>
          </div>
        </div>
        <div class="app-scroll" id="cal-main-body"></div>
      </div>
      <aside class="app-sidebar" style="width:265px; border-right:none; border-left:1px solid var(--divider);">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:6px; margin-bottom:8px;">
          <div style="font-weight:700; font-size:14px;" id="cal-sel-heading"></div>
          <div style="display:flex; gap:4px;">
            <button class="btn btn-secondary" id="cal-invite" style="padding:2px 7px; min-height:24px; font-size:11px;" title="Invite Contact via Mail">Invite...</button>
            <button class="btn btn-secondary" id="cal-agenda-note" style="padding:2px 7px; min-height:24px; font-size:11px;" title="Send Day Agenda to Notes">→ Notes</button>
          </div>
        </div>
        <form id="cal-add-form" style="display:flex; flex-direction:column; gap:6px; margin-bottom:12px;">
          <input class="app-input" id="cal-title" placeholder="Event or reminder title..." required />
          <div style="display:flex; gap:6px;">
            <select class="app-input" id="cal-kind" style="flex:1;">
              <option value="event">Event</option>
              <option value="reminder">Reminder</option>
            </select>
            <input class="app-input" id="cal-time" type="time" value="09:00" style="width:105px;" />
          </div>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-primary" type="submit" id="cal-submit-btn" style="flex:1;">Add Item</button>
            <button class="btn btn-secondary hidden" type="button" id="cal-cancel-edit">Cancel</button>
          </div>
        </form>
        <div class="sidebar-section-label">Selected Day</div>
        <div id="cal-day-items" style="display:flex; flex-direction:column; gap:6px; margin-bottom:12px;"></div>
        <div class="sidebar-section-label">Upcoming Events</div>
        <div id="cal-upcoming" style="display:flex; flex-direction:column; gap:5px;"></div>
      </aside>
    </div>
  `;

  const mainBody = container.querySelector('#cal-main-body');
  const periodLabel = container.querySelector('#cal-period-label');
  const selHeading = container.querySelector('#cal-sel-heading');
  const dayItemsEl = container.querySelector('#cal-day-items');
  const upcomingEl = container.querySelector('#cal-upcoming');
  const titleIn = container.querySelector('#cal-title');
  const kindIn = container.querySelector('#cal-kind');
  const timeIn = container.querySelector('#cal-time');
  const submitBtn = container.querySelector('#cal-submit-btn');
  const cancelEditBtn = container.querySelector('#cal-cancel-edit');

  async function applyContext(ctx) {
    if (!ctx) return;
    if (ctx.date) {
      selectedDate = ctx.date;
      const d = new Date(`${selectedDate}T12:00:00`);
      viewYear = d.getFullYear();
      viewMonth = d.getMonth();
    }
    if (ctx.view) {
      viewMode = ctx.view;
    }
    if (ctx.createEvent) {
      const ev = ctx.createEvent;
      if (ev.date) {
        selectedDate = ev.date;
        const d = new Date(`${selectedDate}T12:00:00`);
        viewYear = d.getFullYear();
        viewMonth = d.getMonth();
      }
      titleIn.value = ev.title || '';
      kindIn.value = ev.kind || 'event';
      timeIn.value = ev.time || '09:00';
      if (ev.title && ev.autoSave) {
        await dbPut(STORES.CALENDAR, {
          id: `cal_${Date.now().toString(36)}`,
          date: selectedDate,
          kind: kindIn.value,
          time: timeIn.value,
          title: ev.title,
          done: false,
        });
        titleIn.value = '';
        await load();
        return;
      }
    }
    render();
  }

  async function load() {
    items = await dbGetAll(STORES.CALENDAR);
    if (launchContext) {
      await applyContext(launchContext);
    } else {
      render();
    }
  }

  function render() {
    container.querySelectorAll('.cal-view-btn').forEach((b) => {
      b.classList.toggle('btn-primary', b.dataset.view === viewMode);
      b.classList.toggle('btn-secondary', b.dataset.view !== viewMode);
    });

    const todayKey = toDateKey(new Date());
    const selObj = new Date(`${selectedDate}T12:00:00`);

    if (viewMode === 'month') {
      const first = new Date(viewYear, viewMonth, 1);
      const label = first.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
      periodLabel.textContent = label;
      winObj.setTitle(`Calendar — ${label}`);
      renderMonthView(first, todayKey);
    } else if (viewMode === 'week') {
      const start = new Date(selObj);
      start.setDate(selObj.getDate() - selObj.getDay());
      const end = new Date(start);
      end.setDate(start.getDate() + 6);
      const label = `${start.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} – ${end.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
      periodLabel.textContent = label;
      winObj.setTitle(`Calendar — Week of ${label}`);
      renderWeekView(start, todayKey);
    } else {
      const label = selObj.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
      periodLabel.textContent = label;
      winObj.setTitle(`Calendar — ${label}`);
      renderDayView();
    }

    renderSidebar(todayKey);
  }

  function renderMonthView(first, todayKey) {
    const startDay = first.getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevDays = new Date(viewYear, viewMonth, 0).getDate();
    const cells = [];
    for (let i = startDay - 1; i >= 0; i--) {
      cells.push({ date: new Date(viewYear, viewMonth - 1, prevDays - i), other: true });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      cells.push({ date: new Date(viewYear, viewMonth, day), other: false });
    }
    while (cells.length % 7 !== 0) {
      const nextDay = cells.length - (startDay + daysInMonth) + 1;
      cells.push({ date: new Date(viewYear, viewMonth + 1, nextDay), other: true });
    }

    mainBody.innerHTML = `
      <div class="cal-grid">
        ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="cal-weekday">${d}</div>`).join('')}
      </div>
      <div class="cal-grid">
        ${cells
          .map(({ date, other }) => {
            const key = toDateKey(date);
            const dayItems = items.filter((it) => it.date === key);
            return `
              <button class="cal-day ${other ? 'other-month' : ''} ${key === todayKey ? 'today' : ''} ${key === selectedDate ? 'selected' : ''}" data-date="${key}">
                <span style="font-weight:600;">${date.getDate()}</span>
                <div class="cal-dots">
                  ${dayItems.slice(0, 3).map((it) => `<span class="cal-dot" style="background:${it.kind === 'reminder' ? 'var(--warning)' : 'var(--accent)'}"></span>`).join('')}
                </div>
              </button>`;
          })
          .join('')}
      </div>
    `;
    bindDateButtons();
  }

  function renderWeekView(startOfWeek, todayKey) {
    const cols = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(startOfWeek);
      d.setDate(startOfWeek.getDate() + i);
      cols.push(d);
    }
    mainBody.innerHTML = `
      <div style="display:grid; grid-template-columns:repeat(7, minmax(90px, 1fr)); gap:8px; overflow-x:auto;">
        ${cols
          .map((d) => {
            const key = toDateKey(d);
            const dayItems = items.filter((it) => it.date === key).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
            return `
              <div class="cal-day ${key === todayKey ? 'today' : ''} ${key === selectedDate ? 'selected' : ''}" data-date="${key}" style="min-height:240px; align-items:stretch; justify-content:flex-start; gap:6px;">
                <div style="font-weight:700; font-size:12px; border-bottom:1px solid var(--divider); padding-bottom:4px;">
                  ${d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}
                </div>
                ${dayItems
                  .map(
                    (it) => `
                  <div style="font-size:11px; padding:4px 6px; border-radius:6px; background:${it.kind === 'reminder' ? 'rgba(255,214,10,0.18)' : 'var(--accent-soft)'}; ${it.done ? 'opacity:.5;text-decoration:line-through;' : ''}">
                    <strong>${escapeHtml(it.time || '')}</strong> ${escapeHtml(it.title)}
                  </div>`
                  )
                  .join('')}
              </div>`;
          })
          .join('')}
      </div>
    `;
    bindDateButtons();
  }

  function renderDayView() {
    const dayItems = items
      .filter((it) => it.date === selectedDate)
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const hours = Array.from({ length: 14 }, (_, i) => i + 7);
    mainBody.innerHTML = `
      <div style="display:flex; flex-direction:column; gap:4px;">
        ${hours
          .map((hr) => {
            const prefix = String(hr).padStart(2, '0');
            const matches = dayItems.filter((it) => (it.time || '').startsWith(prefix));
            return `
              <div style="display:grid; grid-template-columns:64px 1fr; gap:10px; padding:8px 10px; border-bottom:1px solid var(--divider); align-items:center;">
                <span style="font-size:12px; color:var(--text-muted); font-variant-numeric:tabular-nums;">${prefix}:00</span>
                <div style="display:flex; flex-wrap:wrap; gap:6px;">
                  ${
                    matches.length === 0
                      ? '<span style="font-size:11.5px; opacity:.35;">—</span>'
                      : matches
                          .map(
                            (it) =>
                              `<span style="padding:4px 10px; border-radius:8px; font-size:12.5px; font-weight:600; background:${it.kind === 'reminder' ? 'rgba(255,214,10,0.22)' : 'var(--accent-soft)'};">${escapeHtml(it.time)} · ${escapeHtml(it.title)}</span>`
                          )
                          .join('')
                  }
                </div>
              </div>`;
          })
          .join('')}
      </div>
    `;
  }

  function bindDateButtons() {
    mainBody.querySelectorAll('[data-date]').forEach((b) => {
      b.addEventListener('click', () => {
        selectedDate = b.dataset.date;
        const d = new Date(`${selectedDate}T12:00:00`);
        viewYear = d.getFullYear();
        viewMonth = d.getMonth();
        editingId = null;
        resetForm();
        render();
      });
    });
  }

  function renderSidebar(todayKey) {
    selHeading.textContent = new Date(`${selectedDate}T12:00:00`).toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    });

    const filtered = items
      .filter((it) => it.date === selectedDate)
      .sort((a, b) => (a.time || '').localeCompare(b.time || ''));

    dayItemsEl.innerHTML =
      filtered.length === 0
        ? '<div style="font-size:12.5px; color:var(--text-secondary);">No events or reminders for this day.</div>'
        : filtered
            .map(
              (it) => `
            <div style="background:var(--surface-card); border:1px solid var(--divider); border-radius:10px; padding:8px 10px; display:flex; align-items:flex-start; justify-content:space-between; gap:6px;">
              <label style="display:flex; align-items:flex-start; gap:7px; flex:1; cursor:pointer;">
                <input type="checkbox" class="cal-toggle" data-id="${it.id}" ${it.done ? 'checked' : ''} style="margin-top:3px;" />
                <div>
                  <div style="font-size:12.5px; font-weight:600; ${it.done ? 'text-decoration:line-through; opacity:0.55;' : ''}">${escapeHtml(it.title)}</div>
                  <div style="font-size:11px; color:var(--text-secondary);">${it.kind === 'reminder' ? 'Reminder' : 'Event'} · ${escapeHtml(it.time || '')}</div>
                </div>
              </label>
              <div style="display:flex; gap:3px;">
                <button class="btn btn-secondary cal-edit" data-id="${it.id}" style="padding:2px 6px; min-height:24px; font-size:11px;">Edit</button>
                <button class="btn btn-secondary cal-del" data-id="${it.id}" style="padding:2px 6px; min-height:24px;">×</button>
              </div>
            </div>`
            )
            .join('');

    const upcoming = items
      .filter((it) => it.date >= todayKey && !it.done)
      .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))
      .slice(0, 5);

    upcomingEl.innerHTML =
      upcoming.length === 0
        ? '<div style="font-size:12px; color:var(--text-muted);">No upcoming events.</div>'
        : upcoming
            .map(
              (u) => `
            <button class="notes-list-item" data-jump-date="${u.date}" style="padding:6px 8px;">
              <div style="font-size:12px; font-weight:600;">${escapeHtml(u.title)}</div>
              <div style="font-size:11px; color:var(--text-secondary);">${u.date} · ${escapeHtml(u.time || '')}</div>
            </button>`
            )
            .join('');

    upcomingEl.querySelectorAll('[data-jump-date]').forEach((b) =>
      b.addEventListener('click', () => {
        selectedDate = b.dataset.jumpDate;
        const d = new Date(`${selectedDate}T12:00:00`);
        viewYear = d.getFullYear();
        viewMonth = d.getMonth();
        render();
      })
    );

    dayItemsEl.querySelectorAll('.cal-toggle').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const it = items.find((x) => x.id === cb.dataset.id);
        if (!it) return;
        it.done = cb.checked;
        await dbPut(STORES.CALENDAR, it);
        render();
      });
    });

    dayItemsEl.querySelectorAll('.cal-edit').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = items.find((x) => x.id === btn.dataset.id);
        if (!it) return;
        editingId = it.id;
        titleIn.value = it.title;
        kindIn.value = it.kind;
        timeIn.value = it.time || '09:00';
        submitBtn.textContent = 'Save Changes';
        cancelEditBtn.classList.remove('hidden');
        titleIn.focus();
      });
    });

    dayItemsEl.querySelectorAll('.cal-del').forEach((btn) => {
      btn.addEventListener('click', async () => {
        await dbDelete(STORES.CALENDAR, btn.dataset.id);
        if (editingId === btn.dataset.id) resetForm();
        load();
      });
    });
  }

  function resetForm() {
    editingId = null;
    titleIn.value = '';
    submitBtn.textContent = 'Add Item';
    cancelEditBtn.classList.add('hidden');
  }

  cancelEditBtn.addEventListener('click', resetForm);

  container.querySelectorAll('.cal-view-btn').forEach((b) => {
    b.addEventListener('click', () => {
      viewMode = b.dataset.view;
      render();
    });
  });

  container.querySelector('#cal-prev').addEventListener('click', () => {
    if (viewMode === 'month') {
      viewMonth -= 1;
      if (viewMonth < 0) {
        viewMonth = 11;
        viewYear -= 1;
      }
    } else {
      const d = new Date(`${selectedDate}T12:00:00`);
      d.setDate(d.getDate() - (viewMode === 'week' ? 7 : 1));
      selectedDate = toDateKey(d);
      viewYear = d.getFullYear();
      viewMonth = d.getMonth();
    }
    render();
  });

  container.querySelector('#cal-next').addEventListener('click', () => {
    if (viewMode === 'month') {
      viewMonth += 1;
      if (viewMonth > 11) {
        viewMonth = 0;
        viewYear += 1;
      }
    } else {
      const d = new Date(`${selectedDate}T12:00:00`);
      d.setDate(d.getDate() + (viewMode === 'week' ? 7 : 1));
      selectedDate = toDateKey(d);
      viewYear = d.getFullYear();
      viewMonth = d.getMonth();
    }
    render();
  });

  container.querySelector('#cal-today').addEventListener('click', () => {
    const t = new Date();
    viewYear = t.getFullYear();
    viewMonth = t.getMonth();
    selectedDate = toDateKey(t);
    render();
  });

  container.querySelector('#cal-add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = titleIn.value.trim();
    if (!title) return;
    const existing = editingId ? items.find((x) => x.id === editingId) : null;
    const item = existing
      ? { ...existing, title, kind: kindIn.value, time: timeIn.value }
      : {
          id: `cal_${Date.now().toString(36)}`,
          date: selectedDate,
          kind: kindIn.value,
          time: timeIn.value,
          title,
          done: false,
        };
    await dbPut(STORES.CALENDAR, item);
    sysState.pushNotification('Calendar', `${existing ? 'Updated' : 'Added'} ${item.kind}: ${item.title}`, { appId: 'calendar' });
    resetForm();
    load();
  });

  container.querySelector('#cal-invite').addEventListener('click', async () => {
    const c = await pickFromApp('contact', { title: 'Invite Contact to Calendar Event' });
    if (!c) return;
    const dayItems = items.filter((it) => it.date === selectedDate);
    const subj = titleIn.value.trim() || dayItems[0]?.title || `Meeting on ${selectedDate}`;
    const body = `Hi ${c.title},\n\nYou're invited to "${subj}" on ${selectedDate} at ${timeIn.value || '09:00'}.`;
    bus.emit('app:launch', { appId: 'mail', context: { composeTo: c.email || c.title, composeSubject: `Invite: ${subj}`, composeBody: body } });
  });

  container.querySelector('#cal-agenda-note').addEventListener('click', () => {
    const dayItems = items.filter((it) => it.date === selectedDate).sort((a, b) => (a.time || '').localeCompare(b.time || ''));
    const body = dayItems.length
      ? dayItems.map((it) => `• ${it.time || '--:--'} [${it.kind}] ${it.title}${it.done ? ' ✓' : ''}`).join('\n')
      : 'No events scheduled yet.';
    bus.emit('app:launch', {
      appId: 'notes',
      context: { createNote: { folder: 'Agenda', title: `Agenda for ${selectedDate}`, body } },
    });
  });

  load();
  return {
    onContext: (ctx) => applyContext(ctx),
    onGetHandoff: () => {
      const dayItems = items.filter((it) => it.date === selectedDate);
      return {
        sourceApp: 'calendar',
        title: `Agenda — ${selectedDate}`,
        text: dayItems.map((it) => `${it.time || ''} ${it.title}`).join('\n') || `Schedule for ${selectedDate}`,
      };
    },
  };
}

export function toDateKey(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
