import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { getAppData, setAppData } from '../core/storage.js';
import { bus } from '../core/events.js';
import { pickFromApp, openHandoffSheet, setWallpaperFromImage } from '../core/interconnect.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export function mountPlayer(container, winObj, launchContext) {
  winObj.setTitle('Media Player — Zenith OS');
  let mediaFiles = [];
  let active = null;

  async function load(targetNodeId = launchContext?.nodeId) {
    const all = await vfs.listAll();
    mediaFiles = all.filter(
      (n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH && ((n.mime || '').startsWith('audio/') || (n.mime || '').startsWith('video/'))
    );
    if (targetNodeId) {
      active = mediaFiles.find((m) => m.id === targetNodeId) || active;
    } else if (!active && mediaFiles[0]) {
      active = mediaFiles[0];
    }
    render();
  }

  function render() {
    const isVideo = active && (active.mime || '').startsWith('video/');
    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:210px;">
          <button class="btn btn-primary" id="mp-import" style="margin-bottom:6px;">+ Import Audio/Video</button>
          <button class="btn btn-secondary" id="mp-browse" style="margin-bottom:8px;">Browse Drive...</button>
          <input type="file" accept="audio/*,video/*" multiple id="mp-file" class="hidden" />
          <div class="sidebar-section-label">Library (${mediaFiles.length})</div>
          <div style="display:flex; flex-direction:column; gap:4px;">
            ${
              mediaFiles.length === 0
                ? '<div style="font-size:12px; color:var(--text-secondary);">No audio/video files in Files yet.</div>'
                : mediaFiles
                    .map(
                      (m) => `<button class="notes-list-item ${active?.id === m.id ? 'active' : ''}" data-mid="${m.id}">${escapeHtml(m.name)}</button>`
                    )
                    .join('')
            }
          </div>
        </aside>
        <div class="app-main" style="background:#090d16; color:#fff;">
          <div class="app-toolbar" style="justify-content:space-between; background:rgba(255,255,255,0.06);">
            <strong style="font-size:13px;">${escapeHtml(active?.name || 'Media Player')}</strong>
            <div style="display:flex; gap:6px;">
              ${active && !isVideo ? `<button class="btn btn-secondary" id="mp-music">Open in Music</button>` : ''}
              ${active ? `<button class="btn btn-secondary" id="mp-share">Send To...</button>` : ''}
            </div>
          </div>
          <div style="flex:1; display:flex; justify-content:center; align-items:center; padding:18px;">
            ${
              !active
                ? '<div style="opacity:.7;">Select or import an audio/video file to play.</div>'
                : isVideo
                ? `<video controls autoplay src="${escapeHtml(active.content)}" style="max-width:100%; max-height:100%; border-radius:10px;"></video>`
                : `<div style="text-align:center; width:100%; max-width:420px;">
                     <div style="font-size:18px; font-weight:700; margin-bottom:14px;">${escapeHtml(active.name)}</div>
                     <audio controls autoplay src="${escapeHtml(active.content)}" style="width:100%;"></audio>
                   </div>`
            }
          </div>
        </div>
      </div>
    `;

    const fIn = container.querySelector('#mp-file');
    container.querySelector('#mp-import').addEventListener('click', () => fIn.click());
    container.querySelector('#mp-browse').addEventListener('click', async () => {
      const picked = await pickFromApp('media', { title: 'Pick Audio / Video in Files' });
      if (picked?.nodeId) await load(picked.nodeId);
    });
    fIn.addEventListener('change', async () => {
      if (fIn.files?.length) {
        const added = await vfs.importBrowserFiles(fIn.files, ROOT_IDS.DOWNLOADS);
        load(added[0]?.id);
      }
    });
    container.querySelectorAll('[data-mid]').forEach((b) =>
      b.addEventListener('click', () => {
        active = mediaFiles.find((m) => m.id === b.dataset.mid) || null;
        render();
      })
    );
    container.querySelector('#mp-music')?.addEventListener('click', () => {
      if (active) bus.emit('app:launch', { appId: 'music', context: { nodeId: active.id, autoplay: true } });
    });
    container.querySelector('#mp-share')?.addEventListener('click', () => {
      if (active) openHandoffSheet({ sourceApp: 'player', nodeId: active.id, title: active.name, mediaSrc: active.content });
    });
  }

  load();
  return {
    onContext: (ctx) => ctx?.nodeId && load(ctx.nodeId),
    onGetHandoff: () => ({ sourceApp: 'player', nodeId: active?.id || null, title: active?.name || 'Media Player', mediaSrc: active?.content || null }),
  };
}

export function mountPodcasts(container, winObj) {
  winObj.setTitle('Podcasts — Zenith OS');
  let feeds = [];
  let episodes = [];
  let activeFeedTitle = '';
  let activeAudio = '';
  let error = null;

  async function init() {
    feeds = await getAppData('zenith_podcast_feeds_v1', [
      { title: 'NPR News Now (Sample RSS)', url: 'https://feeds.npr.org/500005/podcast.xml' },
    ]);
    render();
  }

  async function loadFeed(url) {
    error = null;
    episodes = [];
    render();
    try {
      const resp = await fetch(url);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const xml = new DOMParser().parseFromString(await resp.text(), 'application/xml');
      activeFeedTitle = xml.querySelector('channel > title')?.textContent || url;
      episodes = Array.from(xml.querySelectorAll('item'))
        .slice(0, 15)
        .map((it) => ({
          title: it.querySelector('title')?.textContent || 'Episode',
          pubDate: it.querySelector('pubDate')?.textContent || '',
          audio: it.querySelector('enclosure')?.getAttribute('url') || '',
        }));
    } catch (err) {
      error = `Unable to fetch feed in browser (${err.message}). Remote podcast hosts often enforce CORS restrictions unless CORS headers are enabled.`;
    }
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:230px;">
          <form id="pod-add-form" style="display:flex; gap:5px; margin-bottom:8px;">
            <input class="app-input" id="pod-url" placeholder="RSS feed URL..." style="flex:1; min-width:0;" required />
            <button class="btn btn-primary" type="submit">+</button>
          </form>
          <div class="sidebar-section-label">Subscribed Feeds</div>
          ${feeds
            .map(
              (f, i) => `
            <div style="display:flex; gap:4px; margin-bottom:4px;">
              <button class="notes-list-item pod-open" data-i="${i}" style="flex:1; font-size:12px;">${escapeHtml(f.title)}</button>
              <button class="btn btn-secondary pod-del" data-i="${i}" style="padding:2px 7px; min-height:24px;">×</button>
            </div>`
            )
            .join('')}
        </aside>
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between;">
            <strong>${escapeHtml(activeFeedTitle || 'Select a podcast feed or add an RSS URL')}</strong>
            <button class="btn btn-secondary" id="pod-note-feed">Save Feed Note</button>
          </div>
          ${activeAudio ? `<div style="padding:8px 12px; border-bottom:1px solid var(--divider);"><audio controls autoplay src="${escapeHtml(activeAudio)}" style="width:100%;"></audio></div>` : ''}
          <div class="app-scroll" style="display:flex; flex-direction:column; gap:8px;">
            ${error ? `<div class="settings-group" style="margin:0; border-color:#ffd60a; font-size:12.5px;">${escapeHtml(error)}</div>` : ''}
            ${episodes
              .map(
                (ep, i) => `
              <div class="settings-row" style="padding:8px 10px; border:1px solid var(--divider); border-radius:10px; gap:8px;">
                <div style="min-width:0; flex:1;">
                  <div style="font-weight:600; font-size:13px;">${escapeHtml(ep.title)}</div>
                  <div style="font-size:11px; color:var(--text-secondary);">${escapeHtml(ep.pubDate)}</div>
                </div>
                <div style="display:flex; gap:5px;">
                  <button class="btn btn-secondary pod-ep-note" data-i="${i}" style="font-size:11px;">→ Note</button>
                  ${ep.audio ? `<button class="btn btn-primary pod-play" data-src="${escapeHtml(ep.audio)}">Play</button>` : '<span style="font-size:11px;">No enclosure</span>'}
                </div>
              </div>`
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    container.querySelector('#pod-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const url = container.querySelector('#pod-url').value.trim();
      if (!url) return;
      feeds.unshift({ title: url.replace(/^https?:\/\//, '').slice(0, 32), url });
      await setAppData('zenith_podcast_feeds_v1', feeds);
      loadFeed(url);
    });
    container.querySelector('#pod-note-feed').addEventListener('click', () => {
      const body = episodes.length
        ? episodes.map((e) => `• ${e.title} (${e.pubDate})`).join('\n')
        : feeds.map((f) => `• ${f.title}: ${f.url}`).join('\n');
      bus.emit('app:launch', { appId: 'notes', context: { createNote: { title: `Podcast: ${activeFeedTitle || 'Show Notes'}`, body, folder: 'Podcasts' } } });
    });
    container.querySelectorAll('.pod-ep-note').forEach((b) =>
      b.addEventListener('click', () => {
        const ep = episodes[Number(b.dataset.i)];
        if (!ep) return;
        bus.emit('app:launch', {
          appId: 'notes',
          context: { createNote: { title: `Show Notes: ${ep.title}`, body: `Show: ${activeFeedTitle}\nPublished: ${ep.pubDate}\nAudio: ${ep.audio}`, folder: 'Podcasts' } },
        });
      })
    );
    container.querySelectorAll('.pod-open').forEach((b) => b.addEventListener('click', () => loadFeed(feeds[Number(b.dataset.i)].url)));
    container.querySelectorAll('.pod-del').forEach((b) =>
      b.addEventListener('click', async () => {
        feeds.splice(Number(b.dataset.i), 1);
        await setAppData('zenith_podcast_feeds_v1', feeds);
        render();
      })
    );
    container.querySelectorAll('.pod-play').forEach((b) =>
      b.addEventListener('click', () => {
        activeAudio = b.dataset.src;
        render();
      })
    );
  }

  init();
  return {
    onGetHandoff: () => ({
      sourceApp: 'podcasts',
      title: activeFeedTitle || 'Podcasts',
      url: activeAudio || undefined,
      text: episodes.length ? episodes.map((e) => e.title).join('\n') : feeds.map((f) => f.title).join('\n'),
    }),
  };
}

export function mountBooks(container, winObj, launchContext) {
  winObj.setTitle('Books Reader — Zenith OS');
  let docs = [];
  let active = null;
  let fontSize = 15;
  let bookmarks = {};

  function selectedOrExcerpt() {
    const sel = window.getSelection?.()?.toString().trim();
    if (sel) return sel;
    if (active && !/\.pdf$/i.test(active.name) && typeof active.content === 'string') {
      return active.content.slice(0, 420);
    }
    return active?.name || '';
  }

  async function load(targetNodeId = launchContext?.nodeId) {
    const all = await vfs.listAll();
    docs = all.filter(
      (n) =>
        n.type === 'file' &&
        n.parentId !== ROOT_IDS.TRASH &&
        /\.(txt|md|pdf)$/i.test(n.name)
    );
    bookmarks = await getAppData('zenith_books_bookmarks_v1', {});
    if (targetNodeId) active = docs.find((d) => d.id === targetNodeId) || active;
    if (!active && docs[0]) active = docs[0];
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:205px;">
          <div class="sidebar-section-label">Library (.txt / .md / .pdf)</div>
          ${docs
            .map(
              (d) => `<button class="notes-list-item ${active?.id === d.id ? 'active' : ''}" data-bid="${d.id}">${escapeHtml(d.name)}</button>`
            )
            .join('')}
        </aside>
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
            <strong>${escapeHtml(active?.name || 'No Document Selected')}</strong>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              <button class="btn btn-secondary" id="bk-dic">Dictionary</button>
              <button class="btn btn-secondary" id="bk-tr">Translate</button>
              <button class="btn btn-secondary" id="bk-fc">+ Flashcard</button>
              <button class="btn btn-secondary" id="bk-share">Send To...</button>
              <button class="btn btn-secondary" id="bk-sm">A-</button>
              <button class="btn btn-secondary" id="bk-lg">A+</button>
            </div>
          </div>
          <div class="app-scroll" id="bk-reader" style="font-size:${fontSize}px; line-height:1.75; white-space:pre-wrap;">
            ${
              !active
                ? 'Import or save .txt, .md, or .pdf files in Files to read them here.'
                : /\.pdf$/i.test(active.name)
                ? `<iframe src="${escapeHtml(active.content)}" style="width:100%; height:440px; border:none;"></iframe>`
                : escapeHtml(active.content || '')
            }
          </div>
        </div>
      </div>
    `;

    const reader = container.querySelector('#bk-reader');
    if (active && bookmarks[active.id]) {
      setTimeout(() => {
        reader.scrollTop = bookmarks[active.id];
      }, 20);
    }
    reader.addEventListener('scroll', () => {
      if (!active) return;
      bookmarks[active.id] = reader.scrollTop;
      setAppData('zenith_books_bookmarks_v1', bookmarks);
    });
    container.querySelector('#bk-sm').addEventListener('click', () => {
      fontSize = Math.max(12, fontSize - 2);
      render();
    });
    container.querySelector('#bk-lg').addEventListener('click', () => {
      fontSize = Math.min(24, fontSize + 2);
      render();
    });
    container.querySelector('#bk-dic').addEventListener('click', () => {
      const txt = selectedOrExcerpt();
      const word = txt.split(/\s+/)[0]?.replace(/[^a-zA-Z-]/g, '') || 'zenith';
      bus.emit('app:launch', { appId: 'dictionary', context: { word } });
    });
    container.querySelector('#bk-tr').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'translate', context: { text: selectedOrExcerpt() } });
    });
    container.querySelector('#bk-fc').addEventListener('click', () => {
      const txt = selectedOrExcerpt();
      bus.emit('app:launch', { appId: 'flashcards', context: { front: active?.name || 'Book Excerpt', back: txt.slice(0, 260) } });
    });
    container.querySelector('#bk-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'books', nodeId: active?.id || null, title: active?.name || 'Reading Excerpt', text: selectedOrExcerpt() });
    });
    container.querySelectorAll('[data-bid]').forEach((b) =>
      b.addEventListener('click', () => {
        active = docs.find((d) => d.id === b.dataset.bid) || null;
        render();
      })
    );
  }

  load();
  return {
    onContext: (ctx) => ctx?.nodeId && load(ctx.nodeId),
    onGetHandoff: () => ({ sourceApp: 'books', nodeId: active?.id || null, title: active?.name || 'Zenith Books', text: selectedOrExcerpt() }),
  };
}

export function mountRecorder(container, winObj) {
  winObj.setTitle('Voice Recorder — Zenith OS');
  let recorder = null;
  let stream = null;
  let chunks = [];
  let recording = false;
  let elapsed = 0;
  let timer = null;
  let lastUrl = null;
  let lastNodeId = null;
  let lastName = null;
  let error = null;

  async function ensureSavedNode() {
    if (lastNodeId) return lastNodeId;
    if (!lastUrl) return null;
    lastName = `Recording_${Date.now().toString(36)}.webm`;
    const created = await vfs.createFile(ROOT_IDS.DOWNLOADS, lastName, lastUrl, 'audio/webm');
    lastNodeId = created.id;
    return lastNodeId;
  }

  function render() {
    const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const ss = String(elapsed % 60).padStart(2, '0');
    container.innerHTML = `
      <div style="flex:1; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:16px; padding:24px; text-align:center;">
        <div style="font-size:44px; font-weight:700; font-variant-numeric:tabular-nums;">${mm}:${ss}</div>
        <div style="display:flex; gap:10px;">
          <button class="btn ${recording ? 'btn-danger' : 'btn-primary'}" id="rec-toggle">${recording ? '■ Stop Recording' : '● Start Mic Recording'}</button>
        </div>
        ${error ? `<div style="color:#ff453a; font-size:12.5px;">${escapeHtml(error)}</div>` : ''}
        ${
          lastUrl
            ? `<audio controls src="${escapeHtml(lastUrl)}" style="width:100%; max-width:340px;"></audio>
               <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center;">
                 <button class="btn btn-primary" id="rec-save">Save to Files</button>
                 <button class="btn btn-secondary" id="rec-music">Open in Music</button>
                 <button class="btn btn-secondary" id="rec-player">Open in Player</button>
                 <button class="btn btn-secondary" id="rec-note">+ Voice Note</button>
               </div>`
            : '<div style="font-size:12px; color:var(--text-secondary);">Uses browser MediaRecorder & microphone permission.</div>'
        }
      </div>
    `;

    container.querySelector('#rec-toggle').addEventListener('click', async () => {
      if (recording) {
        recorder?.stop();
        clearInterval(timer);
        recording = false;
        return;
      }
      error = null;
      lastNodeId = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        chunks = [];
        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
        recorder.onstop = () => {
          stream?.getTracks().forEach((t) => t.stop());
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const fr = new FileReader();
          fr.onload = () => {
            lastUrl = fr.result;
            render();
          };
          fr.readAsDataURL(blob);
        };
        recorder.start();
        elapsed = 0;
        recording = true;
        timer = setInterval(() => {
          elapsed += 1;
          render();
        }, 1000);
        render();
      } catch (err) {
        error = `Microphone access denied or unavailable: ${err.message}`;
        render();
      }
    });

    container.querySelector('#rec-save')?.addEventListener('click', async () => {
      const id = await ensureSavedNode();
      if (id) sysState.pushNotification('Voice Recorder', `Saved "${lastName}" to Downloads.`, { appId: 'player', context: { nodeId: id } });
    });
    container.querySelector('#rec-music')?.addEventListener('click', async () => {
      const id = await ensureSavedNode();
      if (id) bus.emit('app:launch', { appId: 'music', context: { nodeId: id, autoplay: true } });
    });
    container.querySelector('#rec-player')?.addEventListener('click', async () => {
      const id = await ensureSavedNode();
      if (id) bus.emit('app:launch', { appId: 'player', context: { nodeId: id } });
    });
    container.querySelector('#rec-note')?.addEventListener('click', () => {
      bus.emit('app:launch', {
        appId: 'notes',
        context: { createNote: { title: `Voice Memo (${mm}:${ss})`, body: `Recorded ${mm}:${ss} on ${new Date().toLocaleString()}${lastName ? ` (${lastName})` : ''}.`, folder: 'Voice Memos' } },
      });
    });
  }

  render();
  return {
    cleanup: () => {
      clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    },
    onGetHandoff: () => ({ sourceApp: 'recorder', nodeId: lastNodeId, mediaSrc: lastUrl, title: lastName || 'Voice Recording' }),
  };
}

export function mountCamera(container, winObj, launchContext = {}) {
  winObj.setTitle('Camera — Zenith OS');
  let stream = null;
  let streamActive = false;
  let starting = false;
  let disposed = false;
  let facingMode = 'user'; // 'user' | 'environment'
  let timerSec = 0; // 0 | 3
  let countdownVal = 0;
  let countdownTimer = null;
  let errorMsg = '';
  let viewMode = 'live'; // 'live' | 'photo'
  let lastShot = null;
  let gallery = [];

  container.innerHTML = `
    <div class="app-main" style="height:100%; background:#070a10; color:#f8fafc; display:flex; flex-direction:column; overflow:hidden;">
      <div class="app-toolbar" style="justify-content:space-between; background:rgba(15,23,42,0.72); backdrop-filter:blur(12px); border-bottom:1px solid rgba(255,255,255,0.08); flex-wrap:wrap; gap:6px;">
        <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" id="cam-flip" style="min-height:30px; padding:4px 10px; font-size:12px;" title="Switch Front / Back Camera">↺ Flip</button>
          <button type="button" class="btn btn-secondary" id="cam-timer-btn" style="min-height:30px; padding:4px 10px; font-size:12px;" title="Self-timer">⏱ Timer: Off</button>
          <button type="button" class="btn btn-secondary" id="cam-native-btn" style="min-height:30px; padding:4px 10px; font-size:12px;" title="Open Device Camera or Import Photo">📷 Device Camera</button>
          <button type="button" class="btn btn-secondary hidden" id="cam-back-live" style="min-height:30px; padding:4px 10px; font-size:12px;">● Live View</button>
          <input type="file" accept="image/*" capture="environment" id="cam-native-input" class="hidden" />
        </div>
        <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;" id="cam-shot-actions" class="hidden">
          <button type="button" class="btn btn-secondary" id="cam-wall" style="min-height:30px; padding:4px 10px; font-size:12px;">Set Wallpaper</button>
          <button type="button" class="btn btn-secondary" id="cam-photos" style="min-height:30px; padding:4px 10px; font-size:12px;">Photos</button>
          <button type="button" class="btn btn-secondary" id="cam-paint" style="min-height:30px; padding:4px 10px; font-size:12px;">Paint Over</button>
          <button type="button" class="btn btn-secondary" id="cam-share" style="min-height:30px; padding:4px 10px; font-size:12px;">Send To...</button>
        </div>
      </div>

      <div id="cam-stage" style="flex:1; min-height:0; position:relative; display:flex; align-items:center; justify-content:center; padding:12px; background:radial-gradient(circle at 50% 35%, rgba(30,41,59,0.55), #06080d 78%); overflow:hidden;">
        <video id="cam-vid" autoplay playsinline muted class="hidden" style="width:100%; height:100%; object-fit:cover; border-radius:14px; background:#000; box-shadow:0 12px 36px rgba(0,0,0,0.45);"></video>
        <img id="cam-photo-preview" alt="Captured photo preview" class="hidden" style="max-width:100%; max-height:100%; width:100%; height:100%; object-fit:contain; border-radius:14px; background:#05070c; box-shadow:0 12px 36px rgba(0,0,0,0.45);" />
        <div id="cam-flash" style="position:absolute; inset:12px; border-radius:14px; background:#fff; opacity:0; pointer-events:none; transition:opacity 0.22s ease;"></div>
        <div id="cam-countdown" class="hidden" style="position:absolute; font-size:68px; font-weight:800; color:#fff; text-shadow:0 6px 24px rgba(0,0,0,0.7); pointer-events:none;"></div>

        <div id="cam-status-card" class="hidden" style="position:relative; z-index:2; max-width:410px; padding:20px 22px; border-radius:18px; background:rgba(15,23,42,0.84); backdrop-filter:blur(18px); border:1px solid rgba(255,255,255,0.14); text-align:center; display:flex; flex-direction:column; gap:10px; align-items:center;">
          <div style="width:46px; height:46px; border-radius:14px; background:rgba(56,189,248,0.16); color:#38bdf8; display:flex; align-items:center; justify-content:center; font-size:22px;">📷</div>
          <div id="cam-status-title" style="font-size:15px; font-weight:700; color:#f8fafc;">Connecting Camera…</div>
          <div id="cam-status-sub" style="font-size:12px; line-height:1.45; color:#cbd5e1;"></div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; justify-content:center; margin-top:2px;">
            <button type="button" class="btn btn-primary" id="cam-retry">Retry Live Camera</button>
            <button type="button" class="btn btn-secondary" id="cam-card-native">Open Device Camera / Import</button>
          </div>
        </div>

        <div id="cam-shutter-bar" style="position:absolute; bottom:20px; left:50%; transform:translateX(-50%); z-index:3; display:flex; align-items:center; gap:14px; padding:8px 14px; border-radius:999px; background:rgba(9,13,22,0.68); backdrop-filter:blur(14px); border:1px solid rgba(255,255,255,0.14);">
          <button type="button" id="cam-snap" aria-label="Take Picture" title="Capture Photo" disabled style="width:52px; height:52px; border-radius:50%; border:3px solid #fff; background:#fff; box-shadow:inset 0 0 0 3px #090d16; cursor:pointer; transition:transform 0.12s ease; opacity:0.45;"></button>
        </div>
      </div>

      <div id="cam-strip" style="display:flex; align-items:center; gap:8px; padding:8px 12px; background:rgba(9,13,22,0.92); border-top:1px solid rgba(255,255,255,0.08); overflow-x:auto; min-height:66px;">
        <span style="font-size:11px; color:#94a3b8; white-space:nowrap;">Pictures:</span>
        <div id="cam-thumbs" style="display:flex; gap:8px; align-items:center;"></div>
      </div>
    </div>
  `;

  const vid = container.querySelector('#cam-vid');
  const photoPreview = container.querySelector('#cam-photo-preview');
  const flashEl = container.querySelector('#cam-flash');
  const countdownEl = container.querySelector('#cam-countdown');
  const statusCard = container.querySelector('#cam-status-card');
  const statusTitle = container.querySelector('#cam-status-title');
  const statusSub = container.querySelector('#cam-status-sub');
  const snapBtn = container.querySelector('#cam-snap');
  const shutterBar = container.querySelector('#cam-shutter-bar');
  const shotBar = container.querySelector('#cam-shot-actions');
  const backLiveBtn = container.querySelector('#cam-back-live');
  const flipBtn = container.querySelector('#cam-flip');
  const timerBtn = container.querySelector('#cam-timer-btn');
  const nativeInput = container.querySelector('#cam-native-input');
  const thumbsEl = container.querySelector('#cam-thumbs');

  function stopTracks() {
    if (stream) {
      stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {}
      });
      stream = null;
    }
    streamActive = false;
  }

  function updateViewUi() {
    const mirror = facingMode === 'user' ? 'scaleX(-1)' : 'none';
    vid.style.transform = mirror;
    flipBtn.textContent = facingMode === 'user' ? '↺ Front' : '↺ Back';
    timerBtn.textContent = timerSec > 0 ? `⏱ ${timerSec}s` : '⏱ Timer: Off';

    if (lastShot) {
      shotBar.classList.remove('hidden');
    } else {
      shotBar.classList.add('hidden');
    }

    if (viewMode === 'photo' && lastShot?.src) {
      vid.classList.add('hidden');
      statusCard.classList.add('hidden');
      shutterBar.classList.add('hidden');
      photoPreview.src = lastShot.src;
      photoPreview.alt = lastShot.name || 'Captured photo';
      photoPreview.classList.remove('hidden');
      backLiveBtn.classList.remove('hidden');
    } else {
      photoPreview.classList.add('hidden');
      backLiveBtn.classList.add('hidden');
      if (streamActive) {
        vid.classList.remove('hidden');
        statusCard.classList.add('hidden');
        shutterBar.classList.remove('hidden');
        snapBtn.disabled = false;
        snapBtn.style.opacity = '1';
      } else {
        vid.classList.add('hidden');
        shutterBar.classList.add('hidden');
        snapBtn.disabled = true;
        snapBtn.style.opacity = '0.45';
        statusCard.classList.remove('hidden');
        if (starting) {
          statusTitle.textContent = 'Starting Camera…';
          statusSub.textContent = 'Allow camera permission if prompted to stream live HD video.';
        } else {
          statusTitle.textContent = 'Live Camera Unavailable';
          statusSub.textContent =
            errorMsg ||
            'No live webcam feed is active on this device. Retry camera access or take/import a real picture with your device camera below.';
        }
      }
    }

    thumbsEl.innerHTML =
      gallery.length === 0
        ? '<span style="font-size:11.5px; color:#64748b;">No saved photos yet. Capture or import a picture.</span>'
        : gallery
            .slice(0, 14)
            .map(
              (item) => `
          <button type="button" class="cam-thumb-btn" data-pid="${escapeHtml(item.id)}" title="${escapeHtml(item.name)}" style="padding:0; width:56px; height:42px; border-radius:8px; overflow:hidden; border:2px solid ${lastShot?.nodeId === item.id && viewMode === 'photo' ? 'var(--accent)' : 'rgba(255,255,255,0.16)'}; background:#0f172a; cursor:pointer; flex-shrink:0;">
            <img src="${escapeHtml(item.content)}" alt="${escapeHtml(item.name)}" style="width:100%; height:100%; object-fit:cover; display:block;" />
          </button>`
            )
            .join('');

    thumbsEl.querySelectorAll('.cam-thumb-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = gallery.find((g) => g.id === btn.dataset.pid);
        if (!picked) return;
        lastShot = { nodeId: picked.id, name: picked.name, src: picked.content };
        viewMode = 'photo';
        updateViewUi();
      });
    });
  }

  async function refreshGallery(selectNodeId = null) {
    try {
      const nodes = await vfs.listChildren(ROOT_IDS.PICTURES);
      gallery = nodes
        .filter((n) => n.type === 'file' && (n.mime || '').startsWith('image/'))
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
      if (selectNodeId) {
        const found = gallery.find((g) => g.id === selectNodeId);
        if (found) lastShot = { nodeId: found.id, name: found.name, src: found.content };
      } else if (!lastShot && gallery[0]) {
        lastShot = { nodeId: gallery[0].id, name: gallery[0].name, src: gallery[0].content };
      }
    } catch {}
    if (!disposed) updateViewUi();
  }

  async function startCamera() {
    if (disposed) return;
    stopTracks();
    starting = true;
    errorMsg = '';
    viewMode = 'live';
    updateViewUi();

    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error('Browser navigator.mediaDevices.getUserMedia is not supported.');
      }
      const attempts = [
        { video: { facingMode: { ideal: facingMode }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
        { video: { facingMode }, audio: false },
        { video: true, audio: false },
      ];
      let acquired = null;
      let lastErr = null;
      for (const constraints of attempts) {
        try {
          acquired = await navigator.mediaDevices.getUserMedia(constraints);
          if (acquired) break;
        } catch (err) {
          lastErr = err;
        }
      }
      if (!acquired) throw lastErr || new Error('Camera access declined.');
      if (disposed) {
        acquired.getTracks().forEach((t) => t.stop());
        return;
      }
      stream = acquired;
      vid.srcObject = stream;
      try {
        await vid.play();
      } catch {}
      streamActive = true;
    } catch (err) {
      errorMsg = `Camera permission denied or no camera hardware detected (${err?.message || 'Unavailable'}).`;
      streamActive = false;
    } finally {
      starting = false;
      if (!disposed) updateViewUi();
    }
  }

  async function captureFrameNow() {
    if (!vid.videoWidth || !vid.videoHeight) return;
    flashEl.style.opacity = '0.85';
    setTimeout(() => {
      if (!disposed) flashEl.style.opacity = '0';
    }, 150);

    const canvas = document.createElement('canvas');
    canvas.width = vid.videoWidth;
    canvas.height = vid.videoHeight;
    const ctx = canvas.getContext('2d');
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);

    const fname = `Photo_${Date.now().toString(36)}.jpg`;
    const dataUrl = canvas.toDataURL('image/jpeg', 0.94);
    const created = await vfs.createFile(ROOT_IDS.PICTURES, fname, dataUrl, 'image/jpeg');
    lastShot = { nodeId: created.id, name: fname, src: dataUrl };
    viewMode = 'photo';
    bus.emit('fs:changed');
    sysState.pushNotification('Camera', `Saved "${fname}" to Pictures.`, { appId: 'photos', context: { nodeId: created.id } });
    await refreshGallery(created.id);
  }

  function triggerCapture() {
    if (!streamActive || countdownVal > 0) return;
    if (timerSec <= 0) {
      captureFrameNow();
      return;
    }
    countdownVal = timerSec;
    countdownEl.textContent = String(countdownVal);
    countdownEl.classList.remove('hidden');
    countdownTimer = setInterval(() => {
      countdownVal -= 1;
      if (countdownVal <= 0) {
        clearInterval(countdownTimer);
        countdownTimer = null;
        countdownEl.classList.add('hidden');
        captureFrameNow();
      } else {
        countdownEl.textContent = String(countdownVal);
      }
    }, 1000);
  }

  container.querySelector('#cam-flip').addEventListener('click', () => {
    facingMode = facingMode === 'user' ? 'environment' : 'user';
    startCamera();
  });
  timerBtn.addEventListener('click', () => {
    timerSec = timerSec === 0 ? 3 : 0;
    updateViewUi();
  });
  container.querySelector('#cam-retry').addEventListener('click', startCamera);
  container.querySelector('#cam-back-live').addEventListener('click', () => {
    viewMode = 'live';
    if (!streamActive) startCamera();
    else updateViewUi();
  });
  container.querySelector('#cam-native-btn').addEventListener('click', () => nativeInput.click());
  container.querySelector('#cam-card-native').addEventListener('click', () => nativeInput.click());
  nativeInput.addEventListener('change', async () => {
    if (!nativeInput.files?.length) return;
    const imported = await vfs.importBrowserFiles(nativeInput.files, ROOT_IDS.PICTURES);
    nativeInput.value = '';
    if (imported[0]) {
      lastShot = { nodeId: imported[0].id, name: imported[0].name, src: imported[0].content };
      viewMode = 'photo';
      sysState.pushNotification('Camera', `Imported "${imported[0].name}" to Pictures.`, { appId: 'photos', context: { nodeId: imported[0].id } });
      await refreshGallery(imported[0].id);
    }
  });
  snapBtn.addEventListener('click', triggerCapture);

  container.querySelector('#cam-wall').addEventListener('click', () => {
    if (lastShot) setWallpaperFromImage({ src: lastShot.src, name: lastShot.name, nodeId: lastShot.nodeId, sourceApp: 'camera' });
  });
  container.querySelector('#cam-photos').addEventListener('click', () => {
    bus.emit('app:launch', { appId: 'photos', context: lastShot ? { nodeId: lastShot.nodeId } : undefined });
  });
  container.querySelector('#cam-paint').addEventListener('click', () => {
    bus.emit('app:launch', { appId: 'sketchpad', context: lastShot ? { nodeId: lastShot.nodeId, imageSrc: lastShot.src } : undefined });
  });
  container.querySelector('#cam-share').addEventListener('click', () => {
    if (lastShot) openHandoffSheet({ sourceApp: 'camera', nodeId: lastShot.nodeId, title: lastShot.name, imageSrc: lastShot.src });
  });

  refreshGallery(launchContext?.nodeId);
  startCamera();

  return {
    cleanup: () => {
      disposed = true;
      clearInterval(countdownTimer);
      stopTracks();
    },
    onContext: (ctx) => ctx?.nodeId && refreshGallery(ctx.nodeId),
    onGetHandoff: () => ({ sourceApp: 'camera', nodeId: lastShot?.nodeId || null, title: lastShot?.name || 'Camera Capture', imageSrc: lastShot?.src || null }),
  };
}

export function mountMovieStudio(container, winObj, launchContext) {
  winObj.setTitle('Movie Studio — Zenith OS');
  let pictures = [];
  let clips = [];
  let status = '';

  async function addPictureById(id) {
    if (!id) return;
    const node = await vfs.getNode(id);
    if (node && (node.mime || '').startsWith('image/')) {
      clips.push({ id: node.id, name: node.name, src: node.content, sec: 2, caption: node.name.replace(/\.[^.]+$/, '') });
      render();
    }
  }

  async function load() {
    const all = await vfs.listAll();
    pictures = all.filter((n) => n.type === 'file' && n.parentId !== ROOT_IDS.TRASH && (n.mime || '').startsWith('image/'));
    if (clips.length === 0 && pictures.length) {
      clips = pictures.slice(0, 4).map((p) => ({ id: p.id, name: p.name, src: p.content, sec: 2, caption: p.name.replace(/\.[^.]+$/, '') }));
    }
    if (launchContext?.addNodeId) await addPictureById(launchContext.addNodeId);
    else render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-shell responsive-collapse">
        <aside class="app-sidebar" style="width:210px;">
          <button class="btn btn-secondary" id="ms-pick-photo" style="margin-bottom:8px;">+ Pick from Photos...</button>
          <div class="sidebar-section-label">Pictures Library</div>
          ${pictures
            .map(
              (p) => `<button class="notes-list-item ms-add" data-pid="${p.id}" style="font-size:12px;">+ Add ${escapeHtml(p.name)}</button>`
            )
            .join('')}
        </aside>
        <div class="app-main">
          <div class="app-toolbar" style="justify-content:space-between; flex-wrap:wrap;">
            <strong>Storyboard Timeline (${clips.length} clip(s))</strong>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              <button class="btn btn-secondary" id="ms-score">Music Studio</button>
              <button class="btn btn-secondary" id="ms-share">Send To...</button>
              <button class="btn btn-primary" id="ms-export" ${clips.length === 0 ? 'disabled' : ''}>Export WebM Video</button>
            </div>
          </div>
          <div class="app-scroll" style="display:flex; flex-direction:column; gap:10px;">
            <canvas id="ms-canvas" width="480" height="270" style="width:100%; max-width:480px; border-radius:10px; background:#000;"></canvas>
            ${status ? `<div style="font-size:12px; color:var(--accent);">${escapeHtml(status)}</div>` : ''}
            <div style="display:flex; gap:8px; flex-wrap:wrap;">
              ${clips
                .map(
                  (c, i) => `
                <div class="settings-group" style="margin:0; width:175px; padding:8px; gap:6px;">
                  <img src="${escapeHtml(c.src)}" style="width:100%; height:72px; object-fit:cover; border-radius:6px;" />
                  <input class="app-input ms-cap" data-i="${i}" value="${escapeHtml(c.caption)}" placeholder="Caption..." />
                  <div style="display:flex; justify-content:space-between; align-items:center;">
                    <span style="font-size:11px;">${c.sec}s</span>
                    <button class="btn btn-danger ms-rm" data-i="${i}" style="padding:2px 7px; min-height:22px;">×</button>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>
    `;

    container.querySelector('#ms-pick-photo').addEventListener('click', async () => {
      const picked = await pickFromApp('photo', { title: 'Add Photo Clip to Movie Studio' });
      if (picked?.nodeId) await addPictureById(picked.nodeId);
    });
    container.querySelector('#ms-score').addEventListener('click', () => bus.emit('app:launch', { appId: 'musicstudio' }));
    container.querySelector('#ms-share').addEventListener('click', () => {
      openHandoffSheet({ sourceApp: 'moviestudio', title: `Movie Storyboard (${clips.length} clips)`, text: clips.map((c, i) => `${i + 1}. ${c.caption} (${c.sec}s)`).join('\n') });
    });
    container.querySelectorAll('.ms-add').forEach((b) =>
      b.addEventListener('click', () => {
        const p = pictures.find((x) => x.id === b.dataset.pid);
        if (p) {
          clips.push({ id: p.id, name: p.name, src: p.content, sec: 2, caption: p.name.replace(/\.[^.]+$/, '') });
          render();
        }
      })
    );
    container.querySelectorAll('.ms-cap').forEach((inp) =>
      inp.addEventListener('input', () => {
        clips[Number(inp.dataset.i)].caption = inp.value;
      })
    );
    container.querySelectorAll('.ms-rm').forEach((b) =>
      b.addEventListener('click', () => {
        clips.splice(Number(b.dataset.i), 1);
        render();
      })
    );

    container.querySelector('#ms-export').addEventListener('click', async () => {
      const canvas = container.querySelector('#ms-canvas');
      if (!canvas.captureStream || typeof MediaRecorder === 'undefined') {
        status = 'Canvas captureStream/MediaRecorder unsupported in this browser.';
        render();
        return;
      }
      status = 'Rendering WebM slideshow...';
      render();
      const c2 = container.querySelector('#ms-canvas');
      const stream = c2.captureStream(24);
      const chunks = [];
      const rec = new MediaRecorder(stream);
      rec.ondataavailable = (ev) => ev.data.size && chunks.push(ev.data);
      const done = new Promise((res) => (rec.onstop = res));
      rec.start();
      const cctx = c2.getContext('2d');
      for (const cl of clips) {
        const img = await new Promise((res) => {
          const im = new Image();
          im.onload = () => res(im);
          im.src = cl.src;
        });
        cctx.fillStyle = '#090d16';
        cctx.fillRect(0, 0, c2.width, c2.height);
        cctx.drawImage(img, 0, 0, c2.width, c2.height);
        if (cl.caption) {
          cctx.fillStyle = 'rgba(0,0,0,0.55)';
          cctx.fillRect(0, c2.height - 38, c2.width, 38);
          cctx.fillStyle = '#fff';
          cctx.font = 'bold 16px sans-serif';
          cctx.fillText(cl.caption, 14, c2.height - 14);
        }
        await new Promise((r) => setTimeout(r, cl.sec * 700));
      }
      rec.stop();
      await done;
      const blob = new Blob(chunks, { type: 'video/webm' });
      const dataUrl = await new Promise((res) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.readAsDataURL(blob);
      });
      const fname = `Movie_${Date.now().toString(36)}.webm`;
      const created = await vfs.createFile(ROOT_IDS.DOWNLOADS, fname, dataUrl, 'video/webm');
      status = `Saved "${fname}" to Downloads!`;
      sysState.pushNotification('Movie Studio', `Exported "${fname}" to Downloads.`, { appId: 'player', context: { nodeId: created.id } });
      bus.emit('fs:changed');
      render();
    });
  }

  load();
  return {
    onContext: (ctx) => ctx?.addNodeId && addPictureById(ctx.addNodeId),
    onGetHandoff: () => ({ sourceApp: 'moviestudio', title: `Movie Storyboard (${clips.length} clips)`, text: clips.map((c, i) => `${i + 1}. ${c.caption}`).join('\n') }),
  };
}
