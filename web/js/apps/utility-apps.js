import { STORES, dbGetAll, dbPut, dbDelete, getAppData, setAppData } from '../core/storage.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { bus } from '../core/events.js';
import { copyTextEverywhere } from '../core/clipboard.js';
import { openHandoffSheet, setWallpaperFromImage } from '../core/interconnect.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export function mountDictionary(container, winObj, launchContext) {
  winObj.setTitle('Dictionary — Zenith OS');
  let word = launchContext?.word || '';
  let entry = null;
  let error = null;
  let loading = false;
  let history = [];

  async function init() {
    history = await getAppData('zenith_dict_history_v1', []);
    if (word) await lookup(word);
    else render();
  }

  function formatEntrySummary() {
    if (!entry) return word;
    const defs = (entry.meanings || [])
      .map((m) => `${m.partOfSpeech}: ${(m.definitions || []).slice(0, 2).map((d) => d.definition).join('; ')}`)
      .join('\n');
    return `${entry.word}${entry.phonetic ? ` (${entry.phonetic})` : ''}\n${defs}`;
  }

  async function lookup(q) {
    word = String(q || '').trim();
    if (!word) return;
    loading = true;
    error = null;
    render();
    try {
      const resp = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word)}`);
      if (!resp.ok) throw new Error(resp.status === 404 ? `No entry found for "${word}".` : `HTTP ${resp.status}`);
      const data = await resp.json();
      entry = data[0] || null;
      history = [word, ...history.filter((x) => x.toLowerCase() !== word.toLowerCase())].slice(0, 12);
      await setAppData('zenith_dict_history_v1', history);
    } catch (err) {
      entry = null;
      error = err.message;
    }
    loading = false;
    render();
  }

  function render() {
    const audioUrl = entry?.phonetics?.find((p) => p.audio)?.audio || '';
    const firstDef = entry?.meanings?.[0]?.definitions?.[0]?.definition || '';
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <form id="dic-form" class="app-toolbar">
          <input class="app-input" id="dic-q" value="${escapeHtml(word)}" placeholder="Look up an English word..." style="flex:1;" />
          <button class="btn btn-primary" type="submit">Define</button>
        </form>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px;">
          ${
            history.length
              ? `<div style="display:flex; gap:5px; flex-wrap:wrap;">
                   ${history.map((h) => `<button class="btn btn-secondary dic-hist" data-w="${escapeHtml(h)}" style="padding:2px 9px; min-height:24px; font-size:11.5px;">${escapeHtml(h)}</button>`).join('')}
                 </div>`
              : ''
          }
          ${loading ? '<div>Searching Free Dictionary API...</div>' : ''}
          ${error ? `<div class="settings-group" style="margin:0; border-color:#ff453a;">${escapeHtml(error)}</div>` : ''}
          ${
            entry
              ? `
            <div class="settings-group" style="margin:0;">
              <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
                <div>
                  <h2 style="margin:0;">${escapeHtml(entry.word)}</h2>
                  <div style="font-size:13px; color:var(--text-secondary);">${escapeHtml(entry.phonetic || '')}</div>
                </div>
                <div style="display:flex; gap:5px; flex-wrap:wrap;">
                  ${audioUrl ? `<button class="btn btn-secondary" id="dic-play">🔊 Pronounce</button>` : ''}
                  <button class="btn btn-secondary" id="dic-tr">Translate</button>
                  <button class="btn btn-secondary" id="dic-fc">+ Flashcard</button>
                  <button class="btn btn-secondary" id="dic-share">Send To...</button>
                </div>
              </div>
              ${(entry.meanings || [])
                .map(
                  (m) => `
                <div style="margin-top:8px;">
                  <div style="font-weight:700; font-size:12px; color:var(--accent); text-transform:uppercase;">${escapeHtml(m.partOfSpeech)}</div>
                  <ul style="margin:4px 0 0 18px; padding:0; font-size:13px; line-height:1.55;">
                    ${(m.definitions || [])
                      .slice(0, 4)
                      .map((d) => `<li>${escapeHtml(d.definition)}${d.example ? `<div style="color:var(--text-secondary); font-style:italic;">"${escapeHtml(d.example)}"</div>` : ''}</li>`)
                      .join('')}
                  </ul>
                </div>`
                )
                .join('')}
            </div>`
              : !loading && !error
              ? '<div style="color:var(--text-secondary);">Type any English word to look up definitions, phonetics, and audio via dictionaryapi.dev.</div>'
              : ''
          }
        </div>
      </div>
    `;

    container.querySelector('#dic-form').addEventListener('submit', (e) => {
      e.preventDefault();
      lookup(container.querySelector('#dic-q').value);
    });
    container.querySelectorAll('.dic-hist').forEach((b) => b.addEventListener('click', () => lookup(b.dataset.w)));
    container.querySelector('#dic-play')?.addEventListener('click', () => new Audio(audioUrl).play().catch(() => {}));
    container.querySelector('#dic-tr')?.addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'translate', context: { text: entry?.word || word } });
    });
    container.querySelector('#dic-fc')?.addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'flashcards', context: { front: entry?.word || word, back: firstDef || formatEntrySummary() } });
    });
    container.querySelector('#dic-share')?.addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'dictionary', title: `Define: ${entry?.word || word}`, text: formatEntrySummary() });
    });
  }

  init();
  return {
    onContext: (ctx) => {
      if (ctx?.word) lookup(ctx.word);
    },
    onGetHandoff: () => ({
      sourceApp: 'dictionary',
      title: entry?.word ? `Define: ${entry.word}` : 'Dictionary',
      text: formatEntrySummary(),
    }),
  };
}

export function mountTranslate(container, winObj, launchContext) {
  winObj.setTitle('Translate — Zenith OS');
  const langs = [
    ['en', 'English'],
    ['es', 'Spanish'],
    ['fr', 'French'],
    ['de', 'German'],
    ['it', 'Italian'],
    ['pt', 'Portuguese'],
    ['ja', 'Japanese'],
    ['ko', 'Korean'],
    ['zh', 'Chinese'],
  ];
  let from = 'en';
  let to = 'es';
  let source = launchContext?.text || '';
  let translated = '';
  let status = '';

  async function doTranslate() {
    if (!source.trim()) return;
    status = 'Translating via MyMemory API...';
    render();
    try {
      const resp = await fetch(`https://api.mymemory.translated.net/get?q=${encodeURIComponent(source)}&langpair=${from}|${to}`);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = await resp.json();
      translated = data?.responseData?.translatedText || '';
      status = data?.responseStatus && data.responseStatus !== 200 ? data.responseDetails || 'Partial response' : 'Translated';
    } catch (err) {
      status = `Translation unavailable offline or blocked (${err.message}).`;
    }
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
          <div style="display:flex; gap:6px; align-items:center;">
            <select class="app-input" id="tr-from">${langs.map(([c, n]) => `<option value="${c}" ${c === from ? 'selected' : ''}>${n}</option>`).join('')}</select>
            <button class="btn btn-secondary" id="tr-swap">⇄</button>
            <select class="app-input" id="tr-to">${langs.map(([c, n]) => `<option value="${c}" ${c === to ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="tr-dic">Dictionary</button>
            <button class="btn btn-secondary" id="tr-fc">+ Flashcard</button>
            <button class="btn btn-secondary" id="tr-share">Send To...</button>
            <button class="btn btn-primary" id="tr-go">Translate</button>
          </div>
        </div>
        <div class="app-scroll" style="display:grid; grid-template-columns:1fr 1fr; gap:12px;">
          <textarea class="app-input" id="tr-src" rows="9" placeholder="Enter text to translate...">${escapeHtml(source)}</textarea>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <textarea class="app-input" id="tr-out" rows="8" readonly placeholder="Translation output...">${escapeHtml(translated)}</textarea>
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span style="font-size:11.5px; color:var(--text-secondary);">${escapeHtml(status)}</span>
              <button class="btn btn-secondary" id="tr-copy" ${!translated ? 'disabled' : ''}>Copy</button>
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#tr-from').addEventListener('change', (e) => (from = e.target.value));
    container.querySelector('#tr-to').addEventListener('change', (e) => (to = e.target.value));
    container.querySelector('#tr-src').addEventListener('input', (e) => (source = e.target.value));
    container.querySelector('#tr-swap').addEventListener('click', () => {
      [from, to] = [to, from];
      [source, translated] = [translated, source];
      render();
    });
    container.querySelector('#tr-go').addEventListener('click', doTranslate);
    container.querySelector('#tr-copy').addEventListener('click', () => copyTextEverywhere(translated, 'Translate'));
    container.querySelector('#tr-dic').addEventListener('click', () => {
      const w = (source || '').trim().split(/\s+/)[0]?.replace(/[^a-zA-Z-]/g, '') || '';
      bus.emit('app:launch', { appId: 'dictionary', context: { word: w } });
    });
    container.querySelector('#tr-fc').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'flashcards', context: { front: source || 'Term', back: translated || source } });
    });
    container.querySelector('#tr-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'translate', title: `Translation (${from}→${to})`, text: translated || source });
    });
  }

  render();
  if (launchContext?.text && launchContext?.auto) doTranslate();

  return {
    onContext: (ctx) => {
      if (typeof ctx?.text === 'string') {
        source = ctx.text;
        translated = '';
        render();
        if (ctx.auto) doTranslate();
      }
    },
    onGetHandoff: () => ({ sourceApp: 'translate', title: `Translation (${from}→${to})`, text: translated || source }),
  };
}

export function mountWhiteboard(container, winObj) {
  winObj.setTitle('Whiteboard — Zenith OS');
  let cards = [];
  let strokes = [];
  let color = '#0a84ff';
  let drawing = false;
  let currentPath = [];

  async function init() {
    const saved = await getAppData('zenith_whiteboard_v1', {
      cards: [{ id: 'wb_1', text: 'Brainstorm Ideas', x: 32, y: 28, color: '#fef08a' }],
      strokes: [],
    });
    cards = saved.cards || [];
    strokes = saved.strokes || [];
    render();
  }

  async function save() {
    await setAppData('zenith_whiteboard_v1', { cards, strokes });
  }

  function exportCompositePng() {
    const canvas = container.querySelector('#wb-canvas');
    if (!canvas) return null;
    const out = document.createElement('canvas');
    out.width = canvas.width;
    out.height = canvas.height;
    const octx = out.getContext('2d');
    octx.drawImage(canvas, 0, 0);
    for (const c of cards) {
      octx.fillStyle = c.color || '#fef08a';
      octx.fillRect(c.x, c.y, 160, 86);
      octx.strokeStyle = 'rgba(0,0,0,0.18)';
      octx.strokeRect(c.x, c.y, 160, 86);
      octx.fillStyle = '#111111';
      octx.font = '12px sans-serif';
      const lines = String(c.text || '').split('\n').slice(0, 4);
      lines.forEach((ln, idx) => octx.fillText(ln.slice(0, 22), c.x + 8, c.y + 22 + idx * 16));
    }
    return out.toDataURL('image/png');
  }

  function render() {
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
          <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
            <input type="color" id="wb-color" value="${color}" />
            <button class="btn btn-secondary" id="wb-add-card">+ Sticky Card</button>
            <button class="btn btn-secondary" id="wb-clear">Clear Ink</button>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="wb-wall">Set Wallpaper</button>
            <button class="btn btn-secondary" id="wb-share">Send To...</button>
            <button class="btn btn-primary" id="wb-export">Export PNG</button>
          </div>
        </div>
        <div id="wb-stage" style="flex:1; position:relative; overflow:hidden; background:#ffffff;">
          <canvas id="wb-canvas" style="position:absolute; inset:0; width:100%; height:100%; touch-action:none;"></canvas>
          ${cards
            .map(
              (c, i) => `
            <div class="wb-card" data-i="${i}" style="position:absolute; left:${c.x}px; top:${c.y}px; width:160px; padding:8px; border-radius:10px; background:${c.color}; color:#111; box-shadow:0 6px 16px rgba(0,0,0,0.16); cursor:grab;">
              <div style="display:flex; justify-content:space-between; font-size:11px; opacity:.6; margin-bottom:4px;">
                <span>Drag</span>
                <button class="wb-card-del" data-i="${i}" style="border:none; background:none; cursor:pointer; font-weight:700;">×</button>
              </div>
              <textarea class="wb-card-txt" data-i="${i}" rows="3" style="width:100%; border:none; background:transparent; resize:none; outline:none; font-size:12.5px; color:#111;">${escapeHtml(c.text)}</textarea>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;

    const canvas = container.querySelector('#wb-canvas');
    const stage = container.querySelector('#wb-stage');
    const ctx = canvas.getContext('2d');

    function redraw() {
      const r = stage.getBoundingClientRect();
      canvas.width = Math.max(300, Math.floor(r.width));
      canvas.height = Math.max(200, Math.floor(r.height));
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      for (const st of strokes) {
        if (!st.pts.length) continue;
        ctx.beginPath();
        ctx.strokeStyle = st.color;
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.moveTo(st.pts[0][0], st.pts[0][1]);
        for (let i = 1; i < st.pts.length; i++) ctx.lineTo(st.pts[i][0], st.pts[i][1]);
        ctx.stroke();
      }
    }
    setTimeout(redraw, 20);

    container.querySelector('#wb-color').addEventListener('input', (e) => (color = e.target.value));
    container.querySelector('#wb-add-card').addEventListener('click', async () => {
      const palette = ['#fef08a', '#bae6fd', '#fbcfe8', '#bbf7d0'];
      cards.push({ id: `wb_${Date.now()}`, text: 'New Note', x: 40 + cards.length * 16, y: 40 + cards.length * 16, color: palette[cards.length % palette.length] });
      await save();
      render();
    });
    container.querySelector('#wb-clear').addEventListener('click', async () => {
      strokes = [];
      await save();
      redraw();
    });
    container.querySelector('#wb-wall').addEventListener('click', async () => {
      const png = exportCompositePng();
      if (!png) return;
      const fname = `Whiteboard_${Date.now().toString(36)}.png`;
      const created = await vfs.createFile(ROOT_IDS.PICTURES, fname, png, 'image/png');
      await setWallpaperFromImage({ src: png, name: fname, nodeId: created.id, sourceApp: 'whiteboard' });
    });
    container.querySelector('#wb-share').addEventListener('click', () => {
      openHandoffSheet({
        sourceApp: 'whiteboard',
        title: 'Whiteboard Snapshot',
        imageSrc: exportCompositePng(),
        text: cards.map((c) => c.text).filter(Boolean).join('\n'),
      });
    });
    container.querySelector('#wb-export').addEventListener('click', async () => {
      const png = exportCompositePng();
      if (!png) return;
      const fname = `Whiteboard_${Date.now().toString(36)}.png`;
      const created = await vfs.createFile(ROOT_IDS.PICTURES, fname, png, 'image/png');
      sysState.pushNotification('Whiteboard', `Saved "${fname}" to Pictures.`, { appId: 'photos', context: { nodeId: created.id } });
    });

    canvas.addEventListener('pointerdown', (e) => {
      drawing = true;
      canvas.setPointerCapture(e.pointerId);
      const r = canvas.getBoundingClientRect();
      currentPath = [[e.clientX - r.left, e.clientY - r.top]];
      strokes.push({ color, pts: currentPath });
    });
    canvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const r = canvas.getBoundingClientRect();
      currentPath.push([e.clientX - r.left, e.clientY - r.top]);
      redraw();
    });
    canvas.addEventListener('pointerup', async () => {
      if (!drawing) return;
      drawing = false;
      await save();
    });

    container.querySelectorAll('.wb-card-txt').forEach((ta) =>
      ta.addEventListener('input', async () => {
        cards[Number(ta.dataset.i)].text = ta.value;
        await save();
      })
    );
    container.querySelectorAll('.wb-card-del').forEach((b) =>
      b.addEventListener('click', async () => {
        cards.splice(Number(b.dataset.i), 1);
        await save();
        render();
      })
    );
    container.querySelectorAll('.wb-card').forEach((el) => {
      el.addEventListener('pointerdown', (e) => {
        if (e.target.tagName === 'TEXTAREA' || e.target.tagName === 'BUTTON') return;
        const idx = Number(el.dataset.i);
        const startX = e.clientX;
        const startY = e.clientY;
        const origX = cards[idx].x;
        const origY = cards[idx].y;
        const move = (ev) => {
          cards[idx].x = Math.max(0, origX + ev.clientX - startX);
          cards[idx].y = Math.max(0, origY + ev.clientY - startY);
          el.style.left = `${cards[idx].x}px`;
          el.style.top = `${cards[idx].y}px`;
        };
        const up = () => {
          document.removeEventListener('pointermove', move);
          document.removeEventListener('pointerup', up);
          save();
        };
        document.addEventListener('pointermove', move);
        document.addEventListener('pointerup', up);
      });
    });
  }

  init();
  return {
    onGetHandoff: () => ({
      sourceApp: 'whiteboard',
      title: 'Whiteboard Snapshot',
      imageSrc: exportCompositePng(),
      text: cards.map((c) => c.text).filter(Boolean).join('\n'),
    }),
  };
}

export function mountStickyNotes(container, winObj, launchContext) {
  winObj.setTitle('Sticky Notes — Zenith OS');
  const COLORS = ['#fef08a', '#bae6fd', '#bbf7d0', '#fbcfe8', '#fed7aa'];
  let stickies = [];

  async function addStickyFromContext(ctx) {
    if (!ctx?.text) return false;
    await dbPut(STORES.STICKYNOTES, {
      id: `st_${Date.now().toString(36)}`,
      text: ctx.text,
      color: COLORS[stickies.length % COLORS.length],
      updatedAt: Date.now(),
    });
    return true;
  }

  async function load() {
    stickies = (await dbGetAll(STORES.STICKYNOTES)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    if (stickies.length === 0) {
      const seed = { id: 'st_welcome', text: 'Pin quick thoughts and color-coded reminders here.', color: COLORS[0], updatedAt: Date.now() };
      await dbPut(STORES.STICKYNOTES, seed);
      stickies = [seed];
    }
    if (launchContext?.text && !launchContext.__consumed) {
      launchContext.__consumed = true;
      await addStickyFromContext(launchContext);
      stickies = (await dbGetAll(STORES.STICKYNOTES)).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    }
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <strong style="font-size:13.5px;">Color Sticky Board</strong>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-secondary" id="st-share">Send To...</button>
            <button class="btn btn-primary" id="st-new">+ New Sticky</button>
          </div>
        </div>
        <div class="app-scroll">
          <div class="sticky-grid">
            ${stickies
              .map(
                (st) => `
              <div class="sticky-card" style="background:${escapeHtml(st.color || COLORS[0])};">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <div style="display:flex; gap:4px;">
                    ${COLORS.map((c) => `<button class="st-col" data-id="${st.id}" data-col="${c}" style="width:14px; height:14px; border-radius:999px; border:1px solid rgba(0,0,0,0.25); background:${c}; cursor:pointer;"></button>`).join('')}
                  </div>
                  <button class="st-del" data-id="${st.id}" style="border:none; background:none; color:#111; font-weight:700; cursor:pointer;">×</button>
                </div>
                <textarea class="st-txt" data-id="${st.id}" rows="5" style="width:100%; border:none; background:transparent; resize:none; outline:none; font-size:13px; color:#111; line-height:1.5;">${escapeHtml(st.text)}</textarea>
                <div style="display:flex; gap:4px; justify-content:flex-end; margin-top:4px;">
                  <button class="st-act" data-act="note" data-id="${st.id}" style="border:1px solid rgba(0,0,0,0.2); background:rgba(255,255,255,0.45); border-radius:5px; font-size:10.5px; padding:2px 6px; cursor:pointer; color:#111;">→ Note</button>
                  <button class="st-act" data-act="remind" data-id="${st.id}" style="border:1px solid rgba(0,0,0,0.2); background:rgba(255,255,255,0.45); border-radius:5px; font-size:10.5px; padding:2px 6px; cursor:pointer; color:#111;">→ Remind</button>
                  <button class="st-act" data-act="translate" data-id="${st.id}" style="border:1px solid rgba(0,0,0,0.2); background:rgba(255,255,255,0.45); border-radius:5px; font-size:10.5px; padding:2px 6px; cursor:pointer; color:#111;">Translate</button>
                </div>
              </div>`
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    container.querySelector('#st-new').addEventListener('click', async () => {
      await dbPut(STORES.STICKYNOTES, {
        id: `st_${Date.now().toString(36)}`,
        text: '',
        color: COLORS[stickies.length % COLORS.length],
        updatedAt: Date.now(),
      });
      load();
    });
    container.querySelector('#st-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'stickynotes', title: 'Sticky Notes Board', text: stickies.map((s) => s.text).filter(Boolean).join('\n\n') });
    });
    container.querySelectorAll('.st-col').forEach((b) =>
      b.addEventListener('click', async () => {
        const st = stickies.find((x) => x.id === b.dataset.id);
        if (!st) return;
        st.color = b.dataset.col;
        st.updatedAt = Date.now();
        await dbPut(STORES.STICKYNOTES, st);
        render();
      })
    );
    container.querySelectorAll('.st-txt').forEach((ta) =>
      ta.addEventListener('input', async () => {
        const st = stickies.find((x) => x.id === ta.dataset.id);
        if (!st) return;
        st.text = ta.value;
        st.updatedAt = Date.now();
        await dbPut(STORES.STICKYNOTES, st);
      })
    );
    container.querySelectorAll('.st-del').forEach((b) =>
      b.addEventListener('click', async () => {
        await dbDelete(STORES.STICKYNOTES, b.dataset.id);
        load();
      })
    );
    container.querySelectorAll('.st-act').forEach((b) =>
      b.addEventListener('click', () => {
        const st = stickies.find((x) => x.id === b.dataset.id);
        const text = (st?.text || '').trim();
        if (!text) return;
        if (b.dataset.act === 'note') {
          bus.emit('app:launch', { appId: 'notes', context: { createNote: { title: text.split('\n')[0].slice(0, 48) || 'Sticky Note', body: text, folder: 'Shared' } } });
        } else if (b.dataset.act === 'remind') {
          bus.emit('app:launch', { appId: 'reminders', context: { createTitle: text.split('\n')[0].slice(0, 80) } });
        } else if (b.dataset.act === 'translate') {
          bus.emit('app:launch', { appId: 'translate', context: { text } });
        }
      })
    );
  }

  load();
  return {
    onContext: async (ctx) => {
      if (await addStickyFromContext(ctx)) load();
    },
    onGetHandoff: () => ({ sourceApp: 'stickynotes', title: 'Sticky Notes Board', text: stickies.map((s) => s.text).filter(Boolean).join('\n\n') }),
  };
}
