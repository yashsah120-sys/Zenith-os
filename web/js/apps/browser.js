import { STORES, dbGetAll, dbPut, dbDelete, dbClear, prefsStorage } from '../core/storage.js';
import { sysState } from '../core/state.js';
import { vfs, ROOT_IDS } from '../core/fs.js';
import { bus } from '../core/events.js';
import { logActivity } from '../core/timeline.js';
import { dialogService } from '../core/dialogs.js';

const BROWSER_STATE_KEY = 'aether_browser_state_v2';

const SEARCH_ENGINES = [
  { id: 'zenith', name: 'Zenith Smart Search (In-App Results)', url: 'aether://search?q=' },
  { id: 'wiki', name: 'Wikipedia (Embeddable)', url: 'https://en.wikipedia.org/w/index.php?search=' },
  { id: 'google', name: 'Google Search', url: 'https://www.google.com/search?q=' },
  { id: 'ddg', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  { id: 'bing', name: 'Bing Search', url: 'https://www.bing.com/search?q=' },
];

// Hosts well-known to reject iframe embedding via X-Frame-Options or CSP frame-ancestors
const KNOWN_FRAME_BLOCKED_HOSTS = new Set([
  'google.com',
  'www.google.com',
  'accounts.google.com',
  'mail.google.com',
  'drive.google.com',
  'docs.google.com',
  'youtube.com',
  'www.youtube.com',
  'youtu.be',
  'github.com',
  'gist.github.com',
  'stackoverflow.com',
  'stackexchange.com',
  'reddit.com',
  'www.reddit.com',
  'old.reddit.com',
  'x.com',
  'twitter.com',
  'facebook.com',
  'www.facebook.com',
  'instagram.com',
  'www.instagram.com',
  'linkedin.com',
  'www.linkedin.com',
  'amazon.com',
  'www.amazon.com',
  'netflix.com',
  'www.netflix.com',
  'duckduckgo.com',
  'bing.com',
  'www.bing.com',
  'yahoo.com',
  'openai.com',
  'chatgpt.com',
  'microsoft.com',
  'www.microsoft.com',
  'apple.com',
  'www.apple.com',
  'discord.com',
  'spotify.com',
  'open.spotify.com',
  'notion.so',
  'www.notion.so',
  'figma.com',
  'www.figma.com',
  'medium.com',
  'dash.cloudflare.com',
]);

const DEFAULT_BOOKMARKS = [
  { id: 'bm_example', title: 'Example.org', url: 'https://example.org/', folder: 'General', shortcut: true, order: 0 },
  { id: 'bm_wiki', title: 'Wikipedia', url: 'https://en.wikipedia.org/', folder: 'General', shortcut: true, order: 1 },
  { id: 'bm_w3', title: 'W3C Web', url: 'https://www.w3.org/', folder: 'Developer', shortcut: true, order: 2 },
  { id: 'bm_mdn', title: 'MDN Docs', url: 'https://developer.mozilla.org/', folder: 'Developer', shortcut: true, order: 3 },
  { id: 'bm_cf', title: 'Cloudflare Docs', url: 'https://developers.cloudflare.com/', folder: 'Developer', shortcut: true, order: 4 },
];

const DEFAULT_BROWSER_PREFS = {
  theme: 'inherit',
  zoom: 100,
  blockPopups: false,
  saveHistory: true,
  showBookmarksBar: true,
  startupMode: 'restore', // 'restore' | 'home'
  homeUrl: 'aether://home',
  searchEngine: 'aether://search?q=',
  shortcuts: [
    { id: 'sc_example', title: 'Example.org', url: 'https://example.org/' },
    { id: 'sc_wiki', title: 'Wikipedia', url: 'https://en.wikipedia.org/' },
    { id: 'sc_mdn', title: 'MDN Web Docs', url: 'https://developer.mozilla.org/' },
    { id: 'sc_cf', title: 'Cloudflare Docs', url: 'https://developers.cloudflare.com/' },
  ],
};

export function extractSearchQueryFromUrl(url) {
  const s = String(url || '');
  if (!s.startsWith('aether://search')) return '';
  const qIdx = s.indexOf('?');
  if (qIdx === -1) return '';
  const params = new URLSearchParams(s.slice(qIdx + 1));
  return params.get('q') || '';
}

export function isKnownFrameBlockedUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const bare = host.replace(/^www\./, '');
    if (KNOWN_FRAME_BLOCKED_HOSTS.has(host) || KNOWN_FRAME_BLOCKED_HOSTS.has(bare)) return true;
    for (const blocked of KNOWN_FRAME_BLOCKED_HOSTS) {
      if (host.endsWith(`.${blocked}`)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function normalizeBrowserInput(raw, searchTemplate = 'aether://search?q=') {
  const val = String(raw ?? '').trim();
  if (!val) return 'aether://home';
  if (val === 'aether://home' || val === 'aether://settings' || val.startsWith('aether://search') || val.startsWith('zenith-vfs://')) {
    return val;
  }
  if (/^(javascript|vbscript|file):/i.test(val) || /^data:text\/html/i.test(val)) {
    return { error: `Blocked unsafe or restricted protocol in URL: "${val}"` };
  }
  if (/^https?:\/\//i.test(val)) {
    try {
      const parsed = new URL(val);
      if (!parsed.hostname || /\s/.test(val)) {
        return { error: `Invalid website URL: "${val}"` };
      }
      return parsed.href;
    } catch {
      return { error: `Malformed URL: "${val}"` };
    }
  }
  if (/^(localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d+)?(?:[/?#][^\s]*)?$/i.test(val)) {
    try {
      return new URL(`http://${val}`).href;
    } catch {
      return { error: `Malformed local address: "${val}"` };
    }
  }
  if (!/\s/.test(val) && /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#][^\s]*)?$/i.test(val)) {
    try {
      return new URL(`https://${val}`).href;
    } catch {
      return { error: `Malformed domain URL: "${val}"` };
    }
  }
  const tpl = searchTemplate && !searchTemplate.includes('google.com/search?igu=1') ? searchTemplate : 'aether://search?q=';
  return `${tpl}${encodeURIComponent(val)}`;
}

export async function ensureSeededBookmarks() {
  const existing = await dbGetAll(STORES.BOOKMARKS);
  if (existing.length > 0) return;
  for (const bm of DEFAULT_BOOKMARKS) await dbPut(STORES.BOOKMARKS, bm);
}

export function mountBrowser(container, winObj, launchContext) {
  const savedState = prefsStorage.get(BROWSER_STATE_KEY, null);
  let browserPrefs = { ...DEFAULT_BROWSER_PREFS, ...(savedState?.prefs || {}) };
  if (!browserPrefs.searchEngine || browserPrefs.searchEngine.includes('google.com/search?igu=1')) {
    browserPrefs.searchEngine = 'aether://search?q=';
  }
  if (!Array.isArray(browserPrefs.shortcuts)) browserPrefs.shortcuts = DEFAULT_BROWSER_PREFS.shortcuts;

  const nonPrivateSaved = Array.isArray(savedState?.tabs)
    ? savedState.tabs.filter((t) => !t.private)
    : [];

  let tabs =
    browserPrefs.startupMode === 'home' || nonPrivateSaved.length === 0
      ? [{ id: 'tab_1', title: 'Start Page', history: [browserPrefs.homeUrl || 'aether://home'], histIndex: 0, loading: false, pinned: false, private: false }]
      : nonPrivateSaved.map((t) => ({ pinned: false, private: false, ...t }));
  let activeTabId = savedState?.activeTabId && tabs.some((t) => t.id === savedState.activeTabId) ? savedState.activeTabId : tabs[0].id;
  let closedTabs = [];

  let bookmarks = [];
  let browsingHistory = [];
  let downloads = [];
  let showPanel = null;
  let showFindBar = false;
  let findQuery = '';
  let isWindowFullscreen = false;
  let frameLoadTimer = null;
  let dragTabId = null;
  const forceEmbedUrls = new Set();
  const searchCache = new Map();

  function persistState() {
    prefsStorage.set(BROWSER_STATE_KEY, {
      prefs: browserPrefs,
      tabs: tabs.filter((t) => !t.private).map((t) => ({ ...t, loading: false })),
      activeTabId,
    });
  }

  container.innerHTML = `
    <div id="nav-root" style="display:flex; flex-direction:column; height:100%; background:var(--surface-app);">
      <div class="browser-tabs" id="nav-tabs"></div>
      <div class="browser-toolbar">
        <button class="btn btn-secondary" id="nav-back" title="Back" aria-label="Back">←</button>
        <button class="btn btn-secondary" id="nav-fwd" title="Forward" aria-label="Forward">→</button>
        <button class="btn btn-secondary" id="nav-reload" title="Reload / Stop (Ctrl+R)" aria-label="Reload">↻</button>
        <button class="btn btn-secondary" id="nav-home" title="Home Page" aria-label="Home">⌂</button>
        <form id="nav-url-form" style="flex:1; min-width:140px; display:flex; align-items:center; gap:4px; position:relative;">
          <span id="nav-proto-pill" style="position:absolute; left:8px; font-size:10px; font-weight:700; padding:1px 6px; border-radius:999px; background:var(--surface-input); color:var(--text-secondary); pointer-events:none; border:1px solid var(--divider);">Internal</span>
          <input class="app-input" id="nav-url" placeholder="Search web or enter URL (Ctrl+L)..." style="width:100%; min-height:28px; padding:4px 52px 4px 64px; font-size:12.5px;" autocomplete="off" />
          <span id="nav-zoom-pill" style="position:absolute; right:8px; font-size:10.5px; color:var(--text-muted); pointer-events:none;"></span>
          <div id="nav-suggestions" class="browser-suggestions hidden"></div>
        </form>
        <button class="btn btn-secondary" id="nav-bookmark" title="Bookmark Page">☆</button>
        <button class="btn btn-secondary" id="nav-quick-tab" title="New Tab">+</button>
        <div class="toolbar-popover-wrap">
          <button class="btn btn-secondary" id="nav-more-btn" title="Browser Menu">⋮</button>
          <div class="toolbar-popover hidden" id="nav-more-pop"></div>
        </div>
      </div>
      <div id="nav-find-bar" class="app-toolbar hidden" style="padding:5px 12px; background:var(--surface-sidebar);">
        <span style="font-size:12px; font-weight:600;">Find in Page:</span>
        <input class="app-input" id="nav-find-input" placeholder="Search text on internal pages..." style="width:210px;" />
        <span id="nav-find-status" style="font-size:11.5px; color:var(--text-secondary); flex:1;"></span>
        <button class="btn btn-secondary" id="nav-find-close" style="padding:3px 9px; min-height:24px;">Close</button>
      </div>
      <div class="browser-bookmarks-bar ${browserPrefs.showBookmarksBar === false ? 'hidden' : ''}" id="nav-bm-bar"></div>
      <div class="browser-progress-bar" id="nav-progress"></div>
      <div class="browser-viewport" id="nav-viewport"></div>
    </div>
  `;

  const rootEl = container.querySelector('#nav-root');
  const tabsEl = container.querySelector('#nav-tabs');
  const urlForm = container.querySelector('#nav-url-form');
  const urlInput = container.querySelector('#nav-url');
  const protoPill = container.querySelector('#nav-proto-pill');
  const suggestEl = container.querySelector('#nav-suggestions');
  const zoomPill = container.querySelector('#nav-zoom-pill');
  const bmBar = container.querySelector('#nav-bm-bar');
  const progressBar = container.querySelector('#nav-progress');
  const viewport = container.querySelector('#nav-viewport');
  const backBtn = container.querySelector('#nav-back');
  const fwdBtn = container.querySelector('#nav-fwd');
  const reloadBtn = container.querySelector('#nav-reload');
  const findBar = container.querySelector('#nav-find-bar');
  const findInput = container.querySelector('#nav-find-input');
  const findStatus = container.querySelector('#nav-find-status');
  const morePop = container.querySelector('#nav-more-pop');
  let moreMenuOpen = false;
  let bannerDismissedForTab = null;

  async function initData() {
    bookmarks = await dbGetAll(STORES.BOOKMARKS);
    browsingHistory = (await dbGetAll(STORES.HISTORY)).sort((a, b) => b.visitedAt - a.visitedAt);
    downloads = (await dbGetAll(STORES.DOWNLOADS)).sort((a, b) => b.createdAt - a.createdAt);
    applyBrowserTheme();
    if (launchContext?.vfsNodeId) {
      openVfsHtml(launchContext.vfsNodeId, true);
    } else if (launchContext?.url) {
      navigate(launchContext.url, { newTab: !!launchContext.newTab });
    } else {
      renderAll();
    }
  }

  function applyBrowserTheme() {
    if (browserPrefs.theme === 'dark') {
      rootEl.style.background = '#0f172a';
      rootEl.style.color = '#f8fafc';
    } else if (browserPrefs.theme === 'light') {
      rootEl.style.background = '#f8fafc';
      rootEl.style.color = '#0f172a';
    } else {
      rootEl.style.background = 'var(--surface-app)';
      rootEl.style.color = '';
    }
  }

  function currentTab() {
    return tabs.find((t) => t.id === activeTabId) || tabs[0];
  }

  function currentUrl() {
    const t = currentTab();
    return t.history[t.histIndex] || 'aether://home';
  }

  function titleForUrl(url) {
    if (url === 'aether://home') return 'Start Page';
    if (url === 'aether://settings') return 'Browser Settings';
    if (url.startsWith('aether://search')) {
      const q = extractSearchQueryFromUrl(url);
      return q ? `Search: ${q}` : 'Zenith Search';
    }
    if (url.startsWith('zenith-vfs://')) return 'Local HTML File';
    if (url.startsWith('aether://error')) return 'Navigation Error';
    return safeHost(url);
  }

  function openVfsHtml(nodeId, newTab = true) {
    navigate(`zenith-vfs://${nodeId}`, { newTab, direct: true });
  }

  function setTabLoading(tab, isLoading) {
    tab.loading = Boolean(isLoading);
    progressBar.classList.toggle('active', tab.id === activeTabId && tab.loading);
    if (tab.id === activeTabId) {
      reloadBtn.textContent = tab.loading ? '✕' : '↻';
      reloadBtn.title = tab.loading ? 'Stop Loading' : 'Reload Page';
    }
    if (!tab.loading) {
      tabsEl.querySelector(`[data-tab="${tab.id}"] .nav-spinner`)?.remove();
    }
  }

  async function navigate(rawInput, opts = {}) {
    suggestEl.classList.add('hidden');
    let resolved = opts.direct ? String(rawInput || '').trim() : normalizeBrowserInput(rawInput, browserPrefs.searchEngine);
    if (resolved && typeof resolved === 'object' && resolved.error) {
      const errUrl = `aether://error?msg=${encodeURIComponent(resolved.error)}&raw=${encodeURIComponent(String(rawInput || ''))}`;
      return navigate(errUrl, { ...opts, direct: true });
    }
    const url = String(resolved || 'aether://home');

    const willLoad = url.startsWith('http') || url.startsWith('aether://search');
    if (opts.newTab) {
      const id = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      tabs.push({ id, title: titleForUrl(url), history: [url], histIndex: 0, loading: willLoad, pinned: false, private: !!opts.private });
      activeTabId = id;
    } else {
      const tab = currentTab();
      tab.history = tab.history.slice(0, tab.histIndex + 1);
      tab.history.push(url);
      tab.histIndex = tab.history.length - 1;
      tab.title = titleForUrl(url);
      tab.loading = willLoad;
    }
    showPanel = null;

    const tab = currentTab();
    if (browserPrefs.saveHistory && !tab.private && !sysState.prefs.guestMode && url.startsWith('http')) {
      const entry = {
        id: `hist_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
        url,
        title: titleForUrl(url),
        visitedAt: Date.now(),
      };
      await dbPut(STORES.HISTORY, entry);
      browsingHistory.unshift(entry);
      logActivity({ type: 'browser', appId: 'browser', title: `Visited ${titleForUrl(url)}` });
    }
    persistState();
    renderAll();
  }

  function createNewTab(url = 'aether://home', opts = {}) {
    const id = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    tabs.push({ id, title: opts.private ? 'Private Tab' : titleForUrl(url), history: [url], histIndex: 0, loading: false, pinned: false, private: !!opts.private });
    activeTabId = id;
    showPanel = null;
    persistState();
    renderAll();
  }

  function duplicateTab(tabId) {
    const orig = tabs.find((t) => t.id === tabId);
    if (!orig) return;
    const id = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    tabs.push({ ...orig, id, pinned: false, history: [...orig.history], loading: false });
    activeTabId = id;
    persistState();
    renderAll();
  }

  function closeTab(cid) {
    const closing = tabs.find((t) => t.id === cid);
    if (closing?.pinned) {
      sysState.showToast('Pinned Tab', 'Unpin this tab before closing it.');
      return;
    }
    if (closing && !closing.private) closedTabs.unshift(closing);
    if (closedTabs.length > 10) closedTabs.length = 10;

    if (tabs.length <= 1) {
      tabs[0] = { id: tabs[0].id, title: 'Start Page', history: ['aether://home'], histIndex: 0, loading: false, pinned: false, private: false };
      activeTabId = tabs[0].id;
    } else {
      const idx = tabs.findIndex((t) => t.id === cid);
      tabs = tabs.filter((t) => t.id !== cid);
      if (activeTabId === cid) activeTabId = tabs[Math.max(0, idx - 1)].id;
    }
    persistState();
    renderAll();
  }

  function reopenClosedTab() {
    const last = closedTabs.shift();
    if (!last) {
      sysState.showToast('Compass Browser', 'No recently closed tabs.');
      return;
    }
    const id = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    tabs.push({ ...last, id, loading: false });
    activeTabId = id;
    persistState();
    renderAll();
  }

  function cycleTab(delta = 1) {
    if (tabs.length <= 1) return;
    const idx = tabs.findIndex((t) => t.id === activeTabId);
    const next = tabs[(idx + delta + tabs.length) % tabs.length];
    activeTabId = next.id;
    showPanel = null;
    persistState();
    renderAll();
  }

  function reorderTabs() {
    tabs.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned));
  }

  function showSuggestions(q) {
    const term = q.trim().toLowerCase();
    if (!term) {
      suggestEl.classList.add('hidden');
      return;
    }
    const items = [];
    for (const bm of bookmarks) {
      if (bm.title.toLowerCase().includes(term) || bm.url.toLowerCase().includes(term)) {
        items.push({ label: `★ ${bm.title}`, sub: bm.url, url: bm.url });
      }
    }
    for (const h of browsingHistory) {
      if (items.length >= 7) break;
      if ((h.title || '').toLowerCase().includes(term) || h.url.toLowerCase().includes(term)) {
        if (!items.some((x) => x.url === h.url)) items.push({ label: h.title || h.url, sub: h.url, url: h.url });
      }
    }
    if (!items.length) {
      suggestEl.classList.add('hidden');
      return;
    }
    suggestEl.innerHTML = items
      .slice(0, 7)
      .map(
        (it, i) => `
        <button type="button" class="browser-suggestion-row" data-sug="${i}">
          <span style="font-weight:600;">${escapeHtml(it.label)}</span>
          <span style="opacity:.65;max-width:50%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(it.sub)}</span>
        </button>`
      )
      .join('');
    suggestEl.classList.remove('hidden');
    suggestEl.querySelectorAll('[data-sug]').forEach((b) =>
      b.addEventListener('click', () => {
        const chosen = items[Number(b.dataset.sug)];
        if (chosen) navigate(chosen.url, { direct: true });
      })
    );
  }

  function renderAll() {
    clearTimeout(frameLoadTimer);
    reorderTabs();
    const tab = currentTab();
    const url = currentUrl();
    winObj.setTitle(`Compass Browser${tab.private ? ' [Private]' : ''} — ${tab.title}`);

    if (url === 'aether://home') {
      urlInput.value = '';
    } else if (url.startsWith('aether://search')) {
      urlInput.value = extractSearchQueryFromUrl(url) || url;
    } else {
      urlInput.value = url;
    }

    if (protoPill) {
      if (url.startsWith('https://')) {
        protoPill.textContent = '🔒 HTTPS';
        protoPill.style.color = '#30d158';
      } else if (url.startsWith('http://')) {
        protoPill.textContent = '⚠ HTTP';
        protoPill.style.color = '#ff9f0a';
      } else if (url.startsWith('zenith-vfs://')) {
        protoPill.textContent = 'Local';
        protoPill.style.color = 'var(--accent)';
      } else {
        protoPill.textContent = 'Zenith';
        protoPill.style.color = 'var(--text-secondary)';
      }
    }

    zoomPill.textContent = browserPrefs.zoom !== 100 ? `${browserPrefs.zoom}%` : '';
    backBtn.disabled = tab.histIndex <= 0;
    fwdBtn.disabled = tab.histIndex >= tab.history.length - 1;
    reloadBtn.textContent = tab.loading ? '✕' : '↻';
    reloadBtn.title = tab.loading ? 'Stop Loading' : 'Reload Page';
    progressBar.classList.toggle('active', !!tab.loading);

    const bmBtn = container.querySelector('#nav-bookmark');
    bmBtn.textContent = bookmarks.some((b) => b.url === url) ? '★' : '☆';

    tabsEl.innerHTML =
      tabs
        .map(
          (t) => `
        <button type="button" class="browser-tab ${t.id === activeTabId ? 'active' : ''}" draggable="true" data-tab="${t.id}" title="Drag to reorder · Right-click for Pin / Duplicate / Move">
          ${t.pinned ? '📌' : ''}${t.private ? '🕵 ' : ''}
          ${t.loading ? '<span class="nav-spinner" title="Loading">◌</span>' : ''}
          <span class="browser-tab-title">${escapeHtml(t.title)}</span>
          ${t.pinned ? '' : `<span class="browser-tab-close" data-close-tab="${t.id}" role="button" aria-label="Close tab">×</span>`}
        </button>`
        )
        .join('') + `<button type="button" class="browser-tab" id="nav-new-tab" title="New Tab (Alt+T)">+</button>`;

    tabsEl.querySelectorAll('[data-tab]').forEach((b) => {
      b.addEventListener('click', (e) => {
        if (e.target.dataset.closeTab) {
          e.stopPropagation();
          closeTab(e.target.dataset.closeTab);
          return;
        }
        activeTabId = b.dataset.tab;
        showPanel = null;
        persistState();
        renderAll();
      });
      b.addEventListener('dragstart', () => {
        dragTabId = b.dataset.tab;
      });
      b.addEventListener('dragover', (e) => {
        if (dragTabId && dragTabId !== b.dataset.tab) {
          e.preventDefault();
          b.classList.add('drag-over');
        }
      });
      b.addEventListener('dragleave', () => b.classList.remove('drag-over'));
      b.addEventListener('drop', (e) => {
        e.preventDefault();
        b.classList.remove('drag-over');
        if (!dragTabId || dragTabId === b.dataset.tab) return;
        const from = tabs.findIndex((t) => t.id === dragTabId);
        const to = tabs.findIndex((t) => t.id === b.dataset.tab);
        if (from !== -1 && to !== -1) {
          const [moved] = tabs.splice(from, 1);
          tabs.splice(to, 0, moved);
          persistState();
          renderAll();
        }
        dragTabId = null;
      });
      b.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        const tid = b.dataset.tab;
        const t = tabs.find((x) => x.id === tid);
        if (!t) return;
        bus.emit('contextmenu:show', {
          x: e.clientX,
          y: e.clientY,
          items: [
            {
              label: t.pinned ? 'Unpin Tab' : 'Pin Tab',
              fn: () => {
                t.pinned = !t.pinned;
                persistState();
                renderAll();
              },
            },
            { label: 'Duplicate Tab', fn: () => duplicateTab(tid) },
            {
              label: 'Move Tab Right',
              fn: () => {
                const i = tabs.findIndex((x) => x.id === tid);
                if (i >= 0 && i < tabs.length - 1) [tabs[i], tabs[i + 1]] = [tabs[i + 1], tabs[i]];
                persistState();
                renderAll();
              },
            },
            { separator: true },
            { label: 'Close Tab', fn: () => closeTab(tid) },
          ],
        });
      });
    });

    tabsEl.querySelector('#nav-new-tab').addEventListener('click', () => createNewTab());

    bmBar.classList.toggle('hidden', browserPrefs.showBookmarksBar === false);
    bmBar.innerHTML = bookmarks
      .map((bm) => `<button type="button" class="bookmark-pill" data-bm-url="${escapeHtml(bm.url)}" title="${escapeHtml(bm.folder || 'General')}">${escapeHtml(bm.title)}</button>`)
      .join('');
    bmBar.querySelectorAll('[data-bm-url]').forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.bmUrl, { direct: true }))
    );

    if (showPanel === 'history') return renderHistoryPanel();
    if (showPanel === 'bookmarks') return renderBookmarksPanel();
    if (showPanel === 'downloads') return renderDownloadsPanel();

    if (url === 'aether://home') renderHome();
    else if (url === 'aether://settings') renderBrowserSettings();
    else if (url.startsWith('aether://search')) renderSearchPage(extractSearchQueryFromUrl(url), url);
    else if (url.startsWith('aether://error')) renderErrorPage(url);
    else if (url.startsWith('zenith-vfs://')) renderLocalHtmlFrame(url.replace('zenith-vfs://', ''));
    else renderWebFrame(url);
  }

  function renderErrorPage(errUrl) {
    const params = new URLSearchParams(errUrl.split('?')[1] || '');
    const msg = params.get('msg') || 'Unable to navigate to the requested address.';
    const raw = params.get('raw') || '';
    const tab = currentTab();
    setTabLoading(tab, false);
    viewport.innerHTML = `
      <div class="browser-compat-card">
        <div style="font-size:32px;">⚠</div>
        <h2 style="margin:0;">Cannot Open Address</h2>
        <p style="margin:0;font-size:13px;color:var(--text-secondary);line-height:1.55;">${escapeHtml(msg)}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
          ${backBtn.disabled ? '' : '<button class="btn btn-secondary" id="err-back">← Back</button>'}
          ${raw ? `<button class="btn btn-primary" id="err-search">Search "${escapeHtml(raw.slice(0, 40))}"</button>` : ''}
          <button class="btn btn-secondary" id="err-home">Start Page</button>
        </div>
      </div>`;
    viewport.querySelector('#err-back')?.addEventListener('click', () => backBtn.click());
    viewport.querySelector('#err-search')?.addEventListener('click', () => {
      navigate(`aether://search?q=${encodeURIComponent(raw)}`, { direct: true });
    });
    viewport.querySelector('#err-home')?.addEventListener('click', () => navigate('aether://home', { direct: true }));
  }

  async function runSmartWebSearch(query) {
    const q = query.trim();
    if (!q) return [];
    const cacheKey = q.toLowerCase();
    if (searchCache.has(cacheKey)) return searchCache.get(cacheKey);

    const results = [];
    const seenUrls = new Set();
    const pushResult = (item) => {
      if (!item?.url || seenUrls.has(item.url)) return;
      seenUrls.add(item.url);
      results.push(item);
    };

    const qLower = q.toLowerCase();
    for (const bm of bookmarks) {
      if (bm.title.toLowerCase().includes(qLower) || bm.url.toLowerCase().includes(qLower)) {
        pushResult({
          title: bm.title,
          url: bm.url,
          snippet: `Saved Bookmark (${bm.folder || 'General'})`,
          source: 'Bookmark',
        });
      }
    }
    for (const h of browsingHistory) {
      if ((h.title || '').toLowerCase().includes(qLower) || (h.url || '').toLowerCase().includes(qLower)) {
        pushResult({
          title: h.title || safeHost(h.url),
          url: h.url,
          snippet: `Recently visited in Compass Browser`,
          source: 'History',
        });
      }
    }

    if (typeof navigator !== 'undefined' && navigator.onLine !== false) {
      const fetchWithTimeout = async (endpoint) => {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 4800) : null;
        try {
          const resp = await fetch(endpoint, ctrl ? { signal: ctrl.signal } : undefined);
          if (!resp.ok) return null;
          return await resp.json();
        } catch {
          return null;
        } finally {
          if (timer) clearTimeout(timer);
        }
      };

      const [wikiData, ddgData, hnData, ghData] = await Promise.all([
        fetchWithTimeout(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=6&utf8=&format=json&origin=*`),
        fetchWithTimeout(`https://api.duckduckgo.com/?q=${encodeURIComponent(q)}&format=json&no_html=1&skip_disambig=1`),
        fetchWithTimeout(`https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=5`),
        fetchWithTimeout(`https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&per_page=4`),
      ]);

      if (ddgData?.AbstractURL) {
        pushResult({
          title: ddgData.Heading || q,
          url: ddgData.AbstractURL,
          snippet: ddgData.AbstractText || `Instant Answer reference for ${q}`,
          source: ddgData.AbstractSource || 'DuckDuckGo',
        });
      }
      if (Array.isArray(ddgData?.Results)) {
        for (const r of ddgData.Results.slice(0, 3)) {
          if (r.FirstURL) {
            pushResult({
              title: r.Text || safeHost(r.FirstURL),
              url: r.FirstURL,
              snippet: r.Text || '',
              source: 'Official Link',
            });
          }
        }
      }

      if (Array.isArray(wikiData?.query?.search)) {
        for (const w of wikiData.query.search) {
          const articleUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(w.title.replace(/ /g, '_'))}`;
          const cleanSnippet = String(w.snippet || '').replace(/<[^>]+>/g, '');
          pushResult({
            title: `${w.title} — Wikipedia`,
            url: articleUrl,
            snippet: cleanSnippet,
            source: 'Wikipedia (Embeddable)',
          });
        }
      }

      if (Array.isArray(hnData?.hits)) {
        for (const hit of hnData.hits) {
          if (hit.url && /^https?:\/\//i.test(hit.url)) {
            pushResult({
              title: hit.title || safeHost(hit.url),
              url: hit.url,
              snippet: `${safeHost(hit.url)} · ${hit.points || 0} points · Web article discussion`,
              source: 'Web Article',
            });
          }
        }
      }

      if (Array.isArray(ghData?.items)) {
        for (const repo of ghData.items) {
          if (repo.html_url) {
            pushResult({
              title: `${repo.full_name} — GitHub`,
              url: repo.html_url,
              snippet: `${repo.description || 'Repository'} (${repo.stargazers_count || 0} ★)`,
              source: 'GitHub',
            });
          }
        }
      }

      if (Array.isArray(ddgData?.RelatedTopics)) {
        for (const topic of ddgData.RelatedTopics) {
          if (topic?.FirstURL && topic?.Text) {
            pushResult({
              title: topic.Text.split(' - ')[0] || topic.Text.slice(0, 70),
              url: topic.FirstURL,
              snippet: topic.Text,
              source: 'Related',
            });
          }
        }
      }
    }

    if (results.length > 0) {
      searchCache.set(cacheKey, results);
    }
    return results;
  }

  async function renderSearchPage(query, pageUrl) {
    const tab = currentTab();
    const cleanQ = (query || '').trim();
    if (!cleanQ) return navigate('aether://home', { direct: true });

    setTabLoading(tab, true);
    viewport.innerHTML = `
      <div class="app-scroll">
        <div class="browser-search-wrap">
          <form id="z-search-form" style="display:flex; gap:8px; flex-wrap:wrap;">
            <input class="app-input" id="z-search-in" value="${escapeHtml(cleanQ)}" placeholder="Search the web or enter a URL..." style="flex:1; min-width:200px; padding:10px 14px;" />
            <button class="btn btn-primary" type="submit">Search</button>
          </form>
          <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center; font-size:12px; color:var(--text-secondary);">
            <span>Search externally:</span>
            <a class="btn btn-secondary" href="https://www.google.com/search?q=${encodeURIComponent(cleanQ)}" target="_blank" rel="noopener noreferrer" style="padding:3px 9px; min-height:24px; text-decoration:none;">Google ↗</a>
            <a class="btn btn-secondary" href="https://duckduckgo.com/?q=${encodeURIComponent(cleanQ)}" target="_blank" rel="noopener noreferrer" style="padding:3px 9px; min-height:24px; text-decoration:none;">DuckDuckGo ↗</a>
            <button type="button" class="btn btn-secondary" id="z-search-wiki-embed" style="padding:3px 9px; min-height:24px;">Wikipedia Live</button>
          </div>
          <div id="z-search-results" style="display:flex; flex-direction:column; gap:10px;">
            <div class="browser-result-card" style="text-align:center; color:var(--text-secondary);">
              Searching live sources for "${escapeHtml(cleanQ)}"...
            </div>
          </div>
        </div>
      </div>
    `;

    viewport.querySelector('#z-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      navigate(viewport.querySelector('#z-search-in').value);
    });
    viewport.querySelector('#z-search-wiki-embed').addEventListener('click', () => {
      navigate(`https://en.wikipedia.org/w/index.php?search=${encodeURIComponent(cleanQ)}`, { direct: true });
    });

    const results = await runSmartWebSearch(cleanQ);
    if (currentUrl() !== pageUrl) return;
    setTabLoading(tab, false);

    const listEl = viewport.querySelector('#z-search-results');
    if (!listEl) return;

    if (navigator.onLine === false && results.length === 0) {
      listEl.innerHTML = `
        <div class="browser-compat-card" style="margin:12px auto;">
          <h3 style="margin:0;">You Are Offline</h3>
          <p style="margin:0;font-size:13px;color:var(--text-secondary);">Live web search requires a network connection. Reconnect and click Search to retry.</p>
        </div>`;
      return;
    }

    if (results.length === 0) {
      listEl.innerHTML = `
        <div class="browser-compat-card" style="margin:12px auto;">
          <h3 style="margin:0;">No Direct API Matches</h3>
          <p style="margin:0;font-size:13px;color:var(--text-secondary);">No cached/API results were returned for "${escapeHtml(cleanQ)}". Open a full external search engine in a new browser tab:</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;">
            <a class="btn btn-primary" href="https://www.google.com/search?q=${encodeURIComponent(cleanQ)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Search on Google ↗</a>
            <a class="btn btn-secondary" href="https://duckduckgo.com/?q=${encodeURIComponent(cleanQ)}" target="_blank" rel="noopener noreferrer" style="text-decoration:none;">Search on DuckDuckGo ↗</a>
          </div>
        </div>`;
      return;
    }

    listEl.innerHTML =
      `<div style="font-size:12px; color:var(--text-secondary);">${results.length} clickable result(s) — click any title to open inside Compass Browser, or use + New Tab.</div>` +
      results
        .map(
          (r, i) => `
        <article class="browser-result-card">
          <div class="browser-result-meta">
            <span style="padding:1px 7px; border-radius:999px; background:var(--accent-soft); color:var(--accent); font-weight:700;">${escapeHtml(r.source)}</span>
            <span class="browser-result-url">${escapeHtml(r.url)}</span>
          </div>
          <button type="button" class="browser-result-title" data-res-open="${i}">${escapeHtml(r.title)}</button>
          ${r.snippet ? `<div style="font-size:12.5px; color:var(--text-secondary); line-height:1.45;">${escapeHtml(r.snippet)}</div>` : ''}
          <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:4px;">
            <button type="button" class="btn btn-primary" data-res-open="${i}" style="padding:3px 10px; min-height:28px; font-size:12px;">Open Page</button>
            <button type="button" class="btn btn-secondary" data-res-tab="${i}" style="padding:3px 10px; min-height:28px; font-size:12px;">+ New Tab</button>
            <a class="btn btn-secondary" href="${escapeHtml(r.url)}" target="_blank" rel="noopener noreferrer" style="padding:3px 10px; min-height:28px; font-size:12px; text-decoration:none;">System Browser ↗</a>
          </div>
        </article>`
        )
        .join('');

    listEl.querySelectorAll('[data-res-open]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const chosen = results[Number(btn.dataset.resOpen)];
        if (!chosen?.url) return;
        navigate(chosen.url, { direct: true, newTab: !!(e.ctrlKey || e.metaKey) });
      });
      btn.addEventListener('auxclick', (e) => {
        if (e.button === 1) {
          e.preventDefault();
          const chosen = results[Number(btn.dataset.resOpen)];
          if (chosen?.url) navigate(chosen.url, { direct: true, newTab: true });
        }
      });
    });

    listEl.querySelectorAll('[data-res-tab]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const chosen = results[Number(btn.dataset.resTab)];
        if (chosen?.url) navigate(chosen.url, { direct: true, newTab: true });
      });
    });
  }

  function renderHome() {
    const tab = currentTab();
    setTabLoading(tab, false);
    const freqMap = new Map();
    for (const h of browsingHistory) {
      const key = safeHost(h.url);
      const cur = freqMap.get(key) || { title: h.title || key, url: h.url, count: 0 };
      cur.count += 1;
      freqMap.set(key, cur);
    }
    const frequent = [...freqMap.values()].sort((a, b) => b.count - a.count).slice(0, 6);
    const recent = browsingHistory.slice(0, 6);

    viewport.innerHTML = `
      <div class="browser-home">
        ${
          tab.private
            ? `<div style="padding:8px 14px;border-radius:10px;background:var(--accent-soft);color:var(--accent);font-size:12px;max-width:540px;text-align:center;">
                 <strong>Private Browsing Tab:</strong> Compass Browser will not save this tab or its URLs to local History or Session Restore. Note: websites opened externally or in frames remain subject to standard browser/network policies.
               </div>`
            : ''
        }
        <div style="text-align:center;">
          <h2 style="margin:0 0 6px; font-size:26px;">Compass Browser</h2>
          <p style="margin:0; font-size:13px; color:var(--text-secondary);">Live web search, multi-tab browsing, pinned tabs, bookmarks, history, local HTML preview, and downloads</p>
        </div>
        <form id="home-search-form" style="width:min(540px, 100%); display:flex; gap:8px;">
          <input class="app-input" id="home-search-input" placeholder="Search web or enter URL (e.g. example.org)..." style="flex:1; padding:11px 14px;" />
          <button class="btn btn-primary" type="submit">Go</button>
        </form>

        <div style="width:min(660px, 100%); display:flex; flex-direction:column; gap:18px;">
          <div>
            <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
              <span style="font-size:12px; font-weight:700; color:var(--text-muted); text-transform:uppercase;">Shortcuts</span>
              <button type="button" class="btn btn-secondary" id="home-add-sc" style="padding:3px 9px; min-height:24px; font-size:11.5px;">+ Add Shortcut</button>
            </div>
            <div class="browser-favorites-grid">
              ${browserPrefs.shortcuts
                .map(
                  (sc, idx) => `
                <div class="browser-fav-card">
                  <button type="button" class="browser-fav-open" data-fav="${escapeHtml(sc.url)}" style="border:none;background:transparent;color:inherit;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:6px;width:100%;">
                    <div style="width:36px; height:36px; border-radius:10px; background:var(--accent-soft); color:var(--accent); display:flex; align-items:center; justify-content:center; font-weight:800;">
                      ${escapeHtml((sc.title || 'W')[0].toUpperCase())}
                    </div>
                    <span style="font-size:12px;font-weight:600;">${escapeHtml(sc.title)}</span>
                  </button>
                  <div style="display:flex; gap:4px; margin-top:4px;">
                    <button type="button" class="btn btn-danger sc-del" data-idx="${idx}" style="padding:1px 6px; min-height:20px; font-size:10px;">×</button>
                  </div>
                </div>`
                )
                .join('')}
            </div>
          </div>
          ${
            frequent.length
              ? `<div>
                  <div style="font-size:12px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:8px;">Frequently Visited</div>
                  <div style="display:flex; gap:8px; flex-wrap:wrap;">
                    ${frequent.map((f) => `<button type="button" class="btn btn-secondary" data-fav="${escapeHtml(f.url)}">${escapeHtml(f.title)} (${f.count})</button>`).join('')}
                  </div>
                </div>`
              : ''
          }
          ${
            recent.length && !tab.private
              ? `<div>
                  <div style="font-size:12px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:8px;">Recently Visited</div>
                  <div style="display:flex; flex-direction:column; gap:4px;">
                    ${recent
                      .map(
                        (r) => `
                      <button type="button" class="crumb-btn" data-fav="${escapeHtml(r.url)}" style="display:flex; justify-content:space-between; padding:6px 10px; background:var(--surface-card); border-radius:8px;">
                        <span>${escapeHtml(r.title)}</span>
                        <span style="font-size:11px; color:var(--text-muted);">${new Date(r.visitedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                      </button>`
                      )
                      .join('')}
                  </div>
                </div>`
              : ''
          }
        </div>
      </div>
    `;

    viewport.querySelector('#home-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      navigate(viewport.querySelector('#home-search-input').value);
    });
    viewport.querySelectorAll('[data-fav]').forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.fav, { direct: true }))
    );
    viewport.querySelector('#home-add-sc').addEventListener('click', async () => {
      const vals = await dialogService.form({
        title: 'Add Start Page Shortcut',
        badge: 'Compass Browser',
        fields: [
          { name: 'title', label: 'Shortcut Title', value: 'Wikipedia', placeholder: 'Site name' },
          { name: 'rawUrl', label: 'Website URL', type: 'url', value: 'https://en.wikipedia.org', placeholder: 'https://…' },
        ],
        confirmLabel: 'Add Shortcut',
      });
      if (!vals || !vals.title?.trim() || !vals.rawUrl?.trim()) return;
      const norm = normalizeBrowserInput(vals.rawUrl.trim());
      if (typeof norm !== 'string') return;
      browserPrefs.shortcuts.push({ id: `sc_${Date.now()}`, title: vals.title.trim(), url: norm });
      persistState();
      renderHome();
    });
    viewport.querySelectorAll('.sc-del').forEach((b) =>
      b.addEventListener('click', () => {
        browserPrefs.shortcuts.splice(Number(b.dataset.idx), 1);
        persistState();
        renderHome();
      })
    );
  }

  async function renderLocalHtmlFrame(nodeId) {
    setTabLoading(currentTab(), false);
    const node = await vfs.getNode(nodeId);
    if (!node) {
      viewport.innerHTML = `<div style="padding:36px;text-align:center;"><h3>Local HTML File Not Found</h3><button class="btn btn-primary" id="vfs-go-home">Return Home</button></div>`;
      viewport.querySelector('#vfs-go-home').addEventListener('click', () => navigate('aether://home', { direct: true }));
      return;
    }
    currentTab().title = node.name;
    winObj.setTitle(`Compass Browser — ${node.name}`);
    viewport.innerHTML = `
      <div style="display:flex;flex-direction:column;height:100%;">
        <div style="padding:6px 12px;background:var(--surface-sidebar);border-bottom:1px solid var(--divider);display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <span style="font-size:12px;">Viewing local file <strong>${escapeHtml(node.name)}</strong></span>
          <div style="display:flex;gap:6px;">
            <button class="btn btn-secondary" id="vfs-edit-code">Open in Developer Studio</button>
            <button class="btn btn-primary" id="vfs-edit-ws">Open in HTML Dual Workspace</button>
          </div>
        </div>
        <iframe sandbox="allow-scripts" srcdoc="${escapeHtml(node.content || '')}" class="browser-iframe"></iframe>
      </div>
    `;
    viewport.querySelector('#vfs-edit-code').addEventListener('click', () => bus.emit('app:launch', { appId: 'code', context: { nodeId: node.id } }));
    viewport.querySelector('#vfs-edit-ws').addEventListener('click', () => bus.emit('app:launch', { appId: 'finder', context: { htmlPreviewNodeId: node.id } }));
  }

  function renderBlockedNotice(url, reason = 'security') {
    const tab = currentTab();
    setTabLoading(tab, false);
    viewport.innerHTML = `
      <div class="app-scroll">
        <div class="browser-compat-card">
          <div style="width:48px;height:48px;border-radius:14px;background:var(--accent-soft);color:var(--accent);display:flex;align-items:center;justify-content:center;font-size:22px;font-weight:800;">
            🛡
          </div>
          <h2 style="margin:0;font-size:19px;">Website Cannot Be Displayed Inside Embedded Browser</h2>
          <p style="margin:0;font-size:13px;color:var(--text-secondary);line-height:1.55;">
            ${
              reason === 'error'
                ? `<strong>${escapeHtml(safeHost(url))}</strong> refused the embedded connection or failed to load inside this frame.`
                : `<strong>${escapeHtml(safeHost(url))}</strong> restricts iframe embedding via <code>X-Frame-Options</code> or <code>Content-Security-Policy (frame-ancestors)</code>. Zenith OS respects website security headers.`
            }
          </p>
          <div style="width:100%;padding:8px 10px;border-radius:10px;background:var(--surface-input);font-family:var(--font-mono);font-size:11.5px;word-break:break-all;">
            ${escapeHtml(url)}
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px;">
            <button type="button" class="btn btn-primary" id="compat-open-ext">
              Open in System Browser ↗
            </button>
            <button type="button" class="btn btn-secondary" id="compat-copy">Copy URL</button>
            <button type="button" class="btn btn-secondary" id="compat-try-anyway">Try Embedded Load</button>
            ${backBtn.disabled ? '' : '<button type="button" class="btn btn-secondary" id="compat-back">← Back</button>'}
          </div>
        </div>
      </div>
    `;

    viewport.querySelector('#compat-open-ext')?.addEventListener('click', () => openExternalUrlSafe(url));
    viewport.querySelector('#compat-copy').addEventListener('click', async () => {
      try {
        await navigator.clipboard?.writeText(url);
        sysState.showToast('Copied URL', url);
      } catch {}
    });
    viewport.querySelector('#compat-try-anyway').addEventListener('click', () => {
      forceEmbedUrls.add(url);
      tab.loading = true;
      renderWebFrame(url);
    });
    viewport.querySelector('#compat-back')?.addEventListener('click', () => backBtn.click());
  }

  function renderWebFrame(url) {
    const tab = currentTab();
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setTabLoading(tab, false);
      viewport.innerHTML = `
        <div class="browser-compat-card">
          <h2 style="margin:0;">You Are Offline</h2>
          <p style="margin:0;font-size:13px;color:var(--text-secondary);">Compass Browser could not reach <strong>${escapeHtml(safeHost(url))}</strong> because your device reports no network connection.</p>
          <div style="display:flex;gap:8px;justify-content:center;">
            <button class="btn btn-primary" id="err-retry">Try Again</button>
            <button class="btn btn-secondary" id="err-home">Start Page</button>
          </div>
        </div>`;
      viewport.querySelector('#err-retry').addEventListener('click', () => renderAll());
      viewport.querySelector('#err-home').addEventListener('click', () => navigate('aether://home', { direct: true }));
      return;
    }

    if (isKnownFrameBlockedUrl(url) && !forceEmbedUrls.has(url)) {
      renderBlockedNotice(url, 'security');
      return;
    }

    const sandboxTokens = ['allow-scripts', 'allow-same-origin', 'allow-forms'];
    if (!browserPrefs.blockPopups) {
      sandboxTokens.push('allow-popups', 'allow-popups-to-escape-sandbox');
    }
    const zoomScale = browserPrefs.zoom / 100;

    const showBanner = bannerDismissedForTab !== `${tab.id}:${url}`;
    viewport.innerHTML = `
      <div style="display:flex; flex-direction:column; height:100%;">
        ${
          showBanner
            ? `<div id="nav-compat-banner" class="browser-compat-banner">
                <span id="nav-compat-text" style="color:var(--text-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; flex:1;">
                  ${tab.loading ? `Loading ${escapeHtml(safeHost(url))}…` : `${escapeHtml(safeHost(url))}`}
                </span>
                <div style="display:flex; gap:5px; align-items:center; flex-shrink:0;">
                  <button type="button" class="btn btn-secondary" id="nav-show-compat">Blank / Blocked?</button>
                  <button type="button" class="btn btn-secondary" id="nav-save-dl">Save Link</button>
                  <button type="button" class="btn btn-primary" id="nav-open-ext-tab">Open Tab ↗</button>
                  <button type="button" class="btn btn-secondary" id="nav-compat-dismiss" title="Hide bar">×</button>
                </div>
              </div>`
            : ''
        }
        <div style="flex:1; min-height:0; overflow:auto; position:relative; background:#fff;">
          <iframe id="nav-iframe" class="browser-iframe" src="${escapeHtml(url)}" sandbox="${sandboxTokens.join(' ')}" referrerpolicy="no-referrer-when-downgrade" style="transform:scale(${zoomScale}); transform-origin:0 0; width:${(100 / zoomScale).toFixed(2)}%; height:${(100 / zoomScale).toFixed(2)}%;"></iframe>
        </div>
      </div>
    `;

    const iframe = viewport.querySelector('#nav-iframe');
    const compatText = viewport.querySelector('#nav-compat-text');

    frameLoadTimer = setTimeout(() => {
      if (tab.loading) {
        setTabLoading(tab, false);
        if (compatText) {
          compatText.innerHTML = `<strong style="color:var(--warning);">Site may block embeds</strong> — use <em>Open Tab ↗</em> if blank.`;
        }
      }
    }, 5500);

    iframe.addEventListener('load', () => {
      clearTimeout(frameLoadTimer);
      setTabLoading(tab, false);
      try {
        const docTitle = iframe.contentDocument?.title;
        if (docTitle) {
          tab.title = docTitle;
          winObj.setTitle(`Compass Browser${tab.private ? ' [Private]' : ''} — ${docTitle}`);
        }
      } catch {}
      if (compatText) {
        compatText.textContent = `Loaded ${safeHost(url)} · Use Open Tab ↗ if navigation restricts frames.`;
      }
    });

    iframe.addEventListener('error', () => {
      clearTimeout(frameLoadTimer);
      renderBlockedNotice(url, 'error');
    });

    viewport.querySelector('#nav-show-compat')?.addEventListener('click', () => renderBlockedNotice(url, 'security'));
    viewport.querySelector('#nav-save-dl')?.addEventListener('click', () => triggerDownload(url));
    viewport.querySelector('#nav-open-ext-tab')?.addEventListener('click', () => openExternalUrlSafe(url));
    viewport.querySelector('#nav-compat-dismiss')?.addEventListener('click', () => {
      bannerDismissedForTab = `${tab.id}:${url}`;
      viewport.querySelector('#nav-compat-banner')?.remove();
    });
  }

  async function triggerDownload(url) {
    const filename = `${safeHost(url).replace(/[^a-z0-9.-]/gi, '_')}_${Date.now().toString(36).slice(-4)}.url.txt`;
    const content = `[Compass Browser Link Download]\nURL=${url}\nSavedAt=${new Date().toISOString()}\n`;
    let status = 'Completed';
    let nodeId = null;
    try {
      const node = await vfs.createFile(ROOT_IDS.DOWNLOADS, filename, content, 'text/plain');
      nodeId = node.id;
      await vfs.downloadNode(node);
    } catch {
      status = 'Failed';
    }
    const item = { id: `dl_${Date.now().toString(36)}`, filename, url, status, nodeId, createdAt: Date.now() };
    await dbPut(STORES.DOWNLOADS, item);
    downloads.unshift(item);
    sysState.pushNotification('Compass Downloads', `${filename} (${status}) saved to Downloads.`, {
      appId: 'finder',
      context: { folderId: ROOT_IDS.DOWNLOADS },
    });
  }

  function renderBookmarksPanel() {
    const folders = [...new Set(['General', 'Search', 'Developer', ...bookmarks.map((b) => b.folder || 'General')])];
    viewport.innerHTML = `
      <div class="app-scroll">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h3 style="margin:0;">Bookmarks Manager</h3>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-primary" id="bm-add-new">+ Add Bookmark</button>
            <button class="btn btn-secondary" id="bm-close">Back to Page</button>
          </div>
        </div>
        ${folders
          .map((folder) => {
            const list = bookmarks.filter((b) => (b.folder || 'General') === folder);
            if (!list.length) return '';
            return `
              <div style="margin-bottom:14px;">
                <div style="font-size:11.5px; font-weight:700; color:var(--text-muted); text-transform:uppercase; margin-bottom:6px;">${escapeHtml(folder)}</div>
                ${list
                  .map(
                    (b) => `
                  <div style="display:flex; align-items:center; justify-content:space-between; padding:8px 10px; border-bottom:1px solid var(--divider); gap:8px;">
                    <button class="crumb-btn" data-open-bm="${escapeHtml(b.url)}" style="text-align:left; flex:1; overflow:hidden; text-overflow:ellipsis;">
                      <strong>${escapeHtml(b.title)}</strong> — <span style="opacity:.7;">${escapeHtml(b.url)}</span>
                    </button>
                    <button class="btn btn-danger bm-del" data-id="${b.id}" style="padding:3px 9px; min-height:24px;">Delete</button>
                  </div>`
                  )
                  .join('')}
              </div>`;
          })
          .join('')}
      </div>
    `;
    viewport.querySelector('#bm-close').addEventListener('click', () => {
      showPanel = null;
      renderAll();
    });
    viewport.querySelector('#bm-add-new').addEventListener('click', async () => {
      const vals = await dialogService.form({
        title: 'Add Bookmark',
        badge: 'Bookmarks Manager',
        fields: [
          { name: 'title', label: 'Bookmark Title', value: 'Example Site' },
          { name: 'rawUrl', label: 'URL', type: 'url', value: 'https://example.org' },
          { name: 'folder', label: 'Folder', value: 'General' },
        ],
        confirmLabel: 'Save Bookmark',
      });
      if (!vals || !vals.title?.trim() || !vals.rawUrl?.trim()) return;
      const norm = normalizeBrowserInput(vals.rawUrl.trim());
      if (typeof norm !== 'string') return;
      const bm = {
        id: `bm_${Date.now().toString(36)}`,
        title: vals.title.trim(),
        url: norm,
        folder: (vals.folder || 'General').trim(),
      };
      await dbPut(STORES.BOOKMARKS, bm);
      bookmarks.push(bm);
      renderBookmarksPanel();
    });
    viewport.querySelectorAll('[data-open-bm]').forEach((b) =>
      b.addEventListener('click', () => navigate(b.dataset.openBm, { direct: true }))
    );
    viewport.querySelectorAll('.bm-del').forEach((b) =>
      b.addEventListener('click', async () => {
        await dbDelete(STORES.BOOKMARKS, b.dataset.id);
        bookmarks = bookmarks.filter((x) => x.id !== b.dataset.id);
        renderBookmarksPanel();
      })
    );
  }

  function renderHistoryPanel() {
    let histSearch = '';
    function paint() {
      const q = histSearch.trim().toLowerCase();
      const filtered = browsingHistory.filter(
        (h) => !q || (h.title || '').toLowerCase().includes(q) || (h.url || '').toLowerCase().includes(q)
      );
      viewport.innerHTML = `
        <div class="app-scroll">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
            <h3 style="margin:0;">Browsing History</h3>
            <div style="display:flex; gap:6px; align-items:center;">
              <input class="app-input" id="hist-filter" placeholder="Search history..." value="${escapeHtml(histSearch)}" style="width:170px;" />
              <button class="btn btn-secondary" id="hist-close">Back to Page</button>
              <button class="btn btn-danger" id="hist-clear">Clear All</button>
            </div>
          </div>
          ${
            filtered.length === 0
              ? '<p style="color:var(--text-secondary);">No matching history entries.</p>'
              : filtered
                  .slice(0, 80)
                  .map(
                    (h) => `
                  <div style="display:flex; justify-content:space-between; align-items:center; padding:8px 10px; border-bottom:1px solid var(--divider); gap:8px;">
                    <button class="crumb-btn" data-hurl="${escapeHtml(h.url)}" style="text-align:left; flex:1; overflow:hidden; text-overflow:ellipsis;">
                      <strong>${escapeHtml(h.title)}</strong> — <span style="opacity:.7">${escapeHtml(h.url)}</span>
                    </button>
                    <span style="font-size:11px; color:var(--text-muted); white-space:nowrap;">${new Date(h.visitedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    <button class="btn btn-secondary hist-del-one" data-hid="${h.id}" style="padding:2px 8px; min-height:24px;">×</button>
                  </div>`
                  )
                  .join('')
          }
        </div>
      `;
      const fIn = viewport.querySelector('#hist-filter');
      fIn.addEventListener('input', () => {
        histSearch = fIn.value;
        paint();
        viewport.querySelector('#hist-filter')?.focus();
      });
      viewport.querySelector('#hist-close').addEventListener('click', () => {
        showPanel = null;
        renderAll();
      });
      viewport.querySelector('#hist-clear').addEventListener('click', async () => {
        await dbClear(STORES.HISTORY);
        browsingHistory = [];
        paint();
      });
      viewport.querySelectorAll('.hist-del-one').forEach((b) =>
        b.addEventListener('click', async () => {
          await dbDelete(STORES.HISTORY, b.dataset.hid);
          browsingHistory = browsingHistory.filter((x) => x.id !== b.dataset.hid);
          paint();
        })
      );
      viewport.querySelectorAll('[data-hurl]').forEach((b) =>
        b.addEventListener('click', () => navigate(b.dataset.hurl, { direct: true }))
      );
    }
    paint();
  }

  function renderDownloadsPanel() {
    viewport.innerHTML = `
      <div class="app-scroll">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px;">
          <h3 style="margin:0;">Downloads Manager</h3>
          <div style="display:flex; gap:6px;">
            <button class="btn btn-secondary" id="dl-open-finder">Open Downloads Folder</button>
            <button class="btn btn-secondary" id="dl-close">Back to Page</button>
            <button class="btn btn-danger" id="dl-clear">Clear List</button>
          </div>
        </div>
        ${
          downloads.length === 0
            ? '<p style="color:var(--text-secondary);">No browser downloads recorded yet. Click "Save Link / Download" while viewing a page.</p>'
            : downloads
                .map(
                  (d) => `
                <div style="display:flex; justify-content:space-between; align-items:center; padding:10px; border-bottom:1px solid var(--divider); gap:10px;">
                  <div style="min-width:0;flex:1;">
                    <div style="font-weight:600; font-size:13px;">${escapeHtml(d.filename)}</div>
                    <div style="font-size:11.5px; color:var(--text-secondary);overflow:hidden;text-overflow:ellipsis;">${escapeHtml(d.url)}</div>
                  </div>
                  <span style="font-size:11.5px; font-weight:700; color:${d.status === 'Completed' ? '#30d158' : '#ff453a'};">${escapeHtml(d.status)}</span>
                </div>`
                )
                .join('')
        }
      </div>
    `;
    viewport.querySelector('#dl-close').addEventListener('click', () => {
      showPanel = null;
      renderAll();
    });
    viewport.querySelector('#dl-open-finder').addEventListener('click', () => {
      bus.emit('app:launch', { appId: 'finder', context: { folderId: ROOT_IDS.DOWNLOADS } });
    });
    viewport.querySelector('#dl-clear').addEventListener('click', async () => {
      await dbClear(STORES.DOWNLOADS);
      downloads = [];
      renderDownloadsPanel();
    });
  }

  function renderBrowserSettings() {
    setTabLoading(currentTab(), false);
    viewport.innerHTML = `
      <div class="app-scroll">
        <h2 style="margin:0 0 12px; font-size:18px;">Compass Browser Settings</h2>
        <div class="settings-group">
          <div class="settings-row">
            <div>
              <div style="font-weight:600;">Default Search Engine</div>
              <div style="font-size:12px;color:var(--text-secondary);">Used for address bar & start page queries</div>
            </div>
            <select class="app-input" id="nav-set-engine">
              ${SEARCH_ENGINES.map((se) => `<option value="${se.url}" ${browserPrefs.searchEngine === se.url ? 'selected' : ''}>${se.name}</option>`).join('')}
            </select>
          </div>
          <div class="settings-row">
            <div style="font-weight:600;">Startup Behavior</div>
            <select class="app-input" id="nav-set-startup">
              <option value="restore" ${browserPrefs.startupMode === 'restore' ? 'selected' : ''}>Restore Previous Tabs</option>
              <option value="home" ${browserPrefs.startupMode === 'home' ? 'selected' : ''}>Open Home Page</option>
            </select>
          </div>
          <div class="settings-row">
            <div style="font-weight:600;">Browser Theme</div>
            <div style="display:flex; gap:6px;">
              ${['inherit', 'light', 'dark'].map((m) => `<button class="btn ${browserPrefs.theme === m ? 'btn-primary' : 'btn-secondary'} nav-theme-opt" data-theme="${m}">${m}</button>`).join('')}
            </div>
          </div>
          <div class="settings-row">
            <div style="font-weight:600;">Block Pop-ups in Embedded Frames</div>
            <button class="btn ${browserPrefs.blockPopups ? 'btn-primary' : 'btn-secondary'}" id="nav-set-popups">${browserPrefs.blockPopups ? 'Blocked' : 'Allowed'}</button>
          </div>
          <div class="settings-row">
            <div style="font-weight:600;">Record Browsing History</div>
            <button class="btn ${browserPrefs.saveHistory ? 'btn-primary' : 'btn-secondary'}" id="nav-set-hist">${browserPrefs.saveHistory ? 'On' : 'Paused'}</button>
          </div>
          <div class="settings-row">
            <div style="font-weight:600;">Clear Browser Data</div>
            <button class="btn btn-danger" id="nav-clear-all-data">Clear History & Downloads</button>
          </div>
        </div>
      </div>
    `;
    viewport.querySelector('#nav-set-engine').addEventListener('change', (e) => {
      browserPrefs.searchEngine = e.target.value;
      persistState();
    });
    viewport.querySelector('#nav-set-startup').addEventListener('change', (e) => {
      browserPrefs.startupMode = e.target.value;
      persistState();
    });
    viewport.querySelectorAll('.nav-theme-opt').forEach((b) =>
      b.addEventListener('click', () => {
        browserPrefs.theme = b.dataset.theme;
        applyBrowserTheme();
        persistState();
        renderBrowserSettings();
      })
    );
    viewport.querySelector('#nav-set-popups').addEventListener('click', () => {
      browserPrefs.blockPopups = !browserPrefs.blockPopups;
      persistState();
      renderBrowserSettings();
    });
    viewport.querySelector('#nav-set-hist').addEventListener('click', () => {
      browserPrefs.saveHistory = !browserPrefs.saveHistory;
      persistState();
      renderBrowserSettings();
    });
    viewport.querySelector('#nav-clear-all-data').addEventListener('click', async () => {
      await dbClear(STORES.HISTORY);
      await dbClear(STORES.DOWNLOADS);
      browsingHistory = [];
      downloads = [];
      sysState.pushNotification('Compass Browser', 'Cleared browser history and download logs.', { appId: 'browser' });
      renderBrowserSettings();
    });
  }

  function updateFindStatus() {
    const q = findQuery.trim().toLowerCase();
    if (!q) {
      findStatus.textContent = '';
      return;
    }
    const url = currentUrl();
    if (url.startsWith('http')) {
      findStatus.textContent = 'Cross-origin iframe text cannot be searched directly by browser security policy.';
      return;
    }
    const text = (viewport.innerText || '').toLowerCase();
    let count = 0;
    let pos = 0;
    while ((pos = text.indexOf(q, pos)) !== -1) {
      count += 1;
      pos += q.length;
    }
    findStatus.textContent = `${count} match(es) on current page`;
  }

  // Toolbar Bindings
  backBtn.addEventListener('click', () => {
    const t = currentTab();
    if (t.histIndex > 0) {
      t.histIndex -= 1;
      t.loading = false;
      t.title = titleForUrl(t.history[t.histIndex]);
      showPanel = null;
      persistState();
      renderAll();
    }
  });
  fwdBtn.addEventListener('click', () => {
    const t = currentTab();
    if (t.histIndex < t.history.length - 1) {
      t.histIndex += 1;
      t.loading = false;
      t.title = titleForUrl(t.history[t.histIndex]);
      showPanel = null;
      persistState();
      renderAll();
    }
  });
  reloadBtn.addEventListener('click', () => {
    const t = currentTab();
    if (t.loading) {
      setTabLoading(t, false);
      clearTimeout(frameLoadTimer);
      const iframe = viewport.querySelector('#nav-iframe');
      if (iframe) iframe.src = 'about:blank';
      renderAll();
    } else {
      t.loading = currentUrl().startsWith('http') || currentUrl().startsWith('aether://search');
      renderAll();
    }
  });

  container.querySelector('#nav-home').addEventListener('click', () => navigate(browserPrefs.homeUrl || 'aether://home', { direct: true }));
  urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    navigate(urlInput.value);
  });
  urlInput.addEventListener('input', () => showSuggestions(urlInput.value));
  urlInput.addEventListener('blur', () => setTimeout(() => suggestEl.classList.add('hidden'), 180));
  urlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') suggestEl.classList.add('hidden');
  });

  container.querySelector('#nav-bookmark').addEventListener('click', async () => {
    const url = currentUrl();
    if (!url.startsWith('http')) return;
    const exists = bookmarks.find((b) => b.url === url);
    if (exists) {
      await dbDelete(STORES.BOOKMARKS, exists.id);
      bookmarks = bookmarks.filter((b) => b.id !== exists.id);
      renderAll();
    } else {
      const title = await dialogService.prompt({
        title: 'Add Bookmark',
        message: url,
        defaultValue: safeHost(url),
        confirmLabel: 'Save Bookmark',
      });
      if (title === null) return;
      const bm = { id: `bm_${Date.now().toString(36)}`, title: title.trim() || safeHost(url), url, folder: 'General' };
      await dbPut(STORES.BOOKMARKS, bm);
      bookmarks.push(bm);
      renderAll();
    }
  });

  container.querySelector('#nav-quick-tab').addEventListener('click', () => createNewTab());

  function closeMoreMenu() {
    moreMenuOpen = false;
    morePop.classList.add('hidden');
  }

  function renderMoreMenu() {
    const extUrl = currentUrl();
    morePop.innerHTML = `
      <button type="button" class="toolbar-popover-item" id="nm-priv"><span>🕵 New Private Tab</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-reopen" ${closedTabs.length ? '' : 'disabled'}><span>↺ Reopen Closed Tab</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-bm-bar"><span>Bookmarks Bar</span><span>${browserPrefs.showBookmarksBar !== false ? '✓' : ''}</span></button>
      <div class="toolbar-popover-sep"></div>
      <button type="button" class="toolbar-popover-item" id="nm-bm"><span>★ Bookmarks Manager</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-hist"><span>🕒 History</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-dl"><span>⬇ Downloads</span></button>
      <div class="toolbar-popover-sep"></div>
      <button type="button" class="toolbar-popover-item" id="nm-copy"><span>📋 Copy Current URL</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-share"><span>⇄ Send To Connected App…</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-find"><span>🔍 Find in Page</span></button>
      <div style="display:flex;align-items:center;justify-content:space-between;padding:5px 8px;gap:6px;font-size:12px;">
        <span>Zoom (${browserPrefs.zoom}%)</span>
        <span style="display:flex;gap:4px;">
          <button type="button" class="btn btn-secondary" id="nm-zout" style="min-height:22px;padding:1px 7px;">-</button>
          <button type="button" class="btn btn-secondary" id="nm-zin" style="min-height:22px;padding:1px 7px;">+</button>
        </span>
      </div>
      <div class="toolbar-popover-sep"></div>
      <button type="button" class="toolbar-popover-item" id="nm-fs"><span>⛶ Toggle Fullscreen</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-set"><span>⚙ Browser Settings</span></button>
      <button type="button" class="toolbar-popover-item" id="nm-ext" ${extUrl.startsWith('http') || extUrl.startsWith('aether://search') ? '' : 'disabled'}><span>↗ Open Externally</span></button>
    `;
    morePop.querySelector('#nm-priv').addEventListener('click', () => {
      closeMoreMenu();
      createNewTab('aether://home', { private: true });
    });
    morePop.querySelector('#nm-reopen').addEventListener('click', () => {
      closeMoreMenu();
      reopenClosedTab();
    });
    morePop.querySelector('#nm-bm-bar').addEventListener('click', () => {
      browserPrefs.showBookmarksBar = browserPrefs.showBookmarksBar === false;
      persistState();
      closeMoreMenu();
      renderAll();
    });
    morePop.querySelector('#nm-bm').addEventListener('click', () => {
      closeMoreMenu();
      showPanel = showPanel === 'bookmarks' ? null : 'bookmarks';
      renderAll();
    });
    morePop.querySelector('#nm-hist').addEventListener('click', () => {
      closeMoreMenu();
      showPanel = showPanel === 'history' ? null : 'history';
      renderAll();
    });
    morePop.querySelector('#nm-dl').addEventListener('click', () => {
      closeMoreMenu();
      showPanel = showPanel === 'downloads' ? null : 'downloads';
      renderAll();
    });
    morePop.querySelector('#nm-copy').addEventListener('click', async () => {
      closeMoreMenu();
      try {
        await navigator.clipboard?.writeText(currentUrl());
        sysState.showToast('Compass Browser', `Copied ${currentUrl()}`);
      } catch {}
    });
    morePop.querySelector('#nm-share').addEventListener('click', () => {
      closeMoreMenu();
      bus.emit('system:quickshare', { sourceApp: 'browser', title: currentTab().title, url: currentUrl(), text: currentUrl() });
    });
    morePop.querySelector('#nm-find').addEventListener('click', () => {
      closeMoreMenu();
      showFindBar = !showFindBar;
      findBar.classList.toggle('hidden', !showFindBar);
      if (showFindBar) findInput.focus();
    });
    morePop.querySelector('#nm-zout').addEventListener('click', () => {
      browserPrefs.zoom = Math.max(75, browserPrefs.zoom - 10);
      persistState();
      renderMoreMenu();
      renderAll();
    });
    morePop.querySelector('#nm-zin').addEventListener('click', () => {
      browserPrefs.zoom = Math.min(150, browserPrefs.zoom + 10);
      persistState();
      renderMoreMenu();
      renderAll();
    });
    morePop.querySelector('#nm-fs').addEventListener('click', () => {
      closeMoreMenu();
      isWindowFullscreen = !isWindowFullscreen;
      import('../wm/window-manager.js').then(({ wm }) => wm.toggleFullscreen(winObj.id));
    });
    morePop.querySelector('#nm-set').addEventListener('click', () => {
      closeMoreMenu();
      navigate('aether://settings', { direct: true });
    });
    morePop.querySelector('#nm-ext').addEventListener('click', () => {
      closeMoreMenu();
      const url = currentUrl();
      if (url.startsWith('http')) openExternalUrlSafe(url);
      else if (url.startsWith('aether://search')) {
        const q = extractSearchQueryFromUrl(url);
        if (q) openExternalUrlSafe(`https://www.google.com/search?q=${encodeURIComponent(q)}`);
      }
    });
  }

  container.querySelector('#nav-more-btn').addEventListener('click', (e) => {
    e.stopPropagation();
    moreMenuOpen = !moreMenuOpen;
    if (moreMenuOpen) {
      renderMoreMenu();
      morePop.classList.remove('hidden');
    } else {
      closeMoreMenu();
    }
  });
  const onDocClick = (e) => {
    if (moreMenuOpen && !e.target.closest('.toolbar-popover-wrap')) closeMoreMenu();
  };
  document.addEventListener('click', onDocClick);

  container.querySelector('#nav-find-close').addEventListener('click', () => {
    showFindBar = false;
    findBar.classList.add('hidden');
  });
  findInput.addEventListener('input', () => {
    findQuery = findInput.value;
    updateFindStatus();
  });

  const onKeyDown = (e) => {
    if (!winObj.el.classList.contains('focused')) return;
    if (e.ctrlKey && e.key === 'Tab') {
      e.preventDefault();
      cycleTab(e.shiftKey ? -1 : 1);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w') {
      e.preventDefault();
      if (tabs.length > 1) closeTab(activeTabId);
      else import('../wm/window-manager.js').then(({ wm }) => wm.close(winObj.id));
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      urlInput.focus();
      urlInput.select();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      reloadBtn.click();
    } else if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 't') {
      e.preventDefault();
      reopenClosedTab();
    } else if (e.altKey && e.key.toLowerCase() === 't') {
      e.preventDefault();
      createNewTab();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      showFindBar = true;
      findBar.classList.remove('hidden');
      findInput.focus();
    }
  };
  document.addEventListener('keydown', onKeyDown);

  const offMenu = bus.on('app:menu-action', ({ appId, windowId, action }) => {
    if (appId !== 'browser') return;
    if (windowId && winObj?.id && windowId !== winObj.id) return;
    if (action === 'new-tab') createNewTab('aether://home', false);
    else if (action === 'new-private-tab') createNewTab('aether://home', true);
    else if (action === 'reload') reloadBtn?.click();
  });

  initData();

  return {
    cleanup: () => {
      clearTimeout(frameLoadTimer);
      offMenu();
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('click', onDocClick);
    },
    onContext: (ctx) => {
      if (ctx?.vfsNodeId) openVfsHtml(ctx.vfsNodeId, true);
      else if (ctx?.url) navigate(ctx.url, { newTab: true });
    },
    onGetSessionContext: () => {
      const t = currentTab();
      if (t?.private) return null;
      const u = currentUrl();
      return u && !u.startsWith('data:') ? { url: u } : null;
    },
    onGetHandoff: () => ({ sourceApp: 'browser', title: currentTab().title, url: currentUrl(), text: currentUrl() }),
  };
}

function openExternalUrlSafe(url) {
  if (!url) return false;
  if (typeof window !== 'undefined' && window.AetherNative && typeof window.AetherNative.openExternalUrl === 'function') {
    if (window.AetherNative.openExternalUrl(url)) return true;
  }
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  if (!win && typeof sysState?.showToast === 'function') {
    sysState.showToast('Popup Blocked', 'Allow popups or copy the URL to open externally.');
    return false;
  }
  return true;
}

function safeHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
