import { STORES, dbGetAll, dbPut, dbDelete, dbClear } from './storage.js';
import { bus } from './events.js';
import { sysState } from './state.js';

const MAX_CLIPBOARD = 80;
let lastFocusedEditable = null;

export function initClipboardMonitor() {
  document.addEventListener('focusin', (e) => {
    const t = e.target;
    if (
      t &&
      (t.tagName === 'TEXTAREA' ||
        (t.tagName === 'INPUT' && /^(text|search|url|email|tel|number)$/i.test(t.type || 'text')) ||
        t.isContentEditable)
    ) {
      lastFocusedEditable = t;
    }
  });

  document.addEventListener('copy', () => {
    if (!sysState.prefs.clipboardTrackEnabled) return;
    const sel = window.getSelection()?.toString() || '';
    if (sel.trim()) {
      captureClipboardText(sel, 'Selection Copy').catch(() => {});
    }
  });
}

export function looksSensitiveText(text) {
  if (!text) return false;
  const t = text.trim();
  if (t.length >= 20 && (/^(sk-|AIza|ghp_|gho_|xox[baprs]-|Bearer\s+)/i.test(t))) return true;
  if (/password\s*[:=]/i.test(t) || /secret\s*[:=]/i.test(t)) return true;
  return false;
}

export async function captureClipboardText(text, source = 'Zenith OS', forceSensitive = null) {
  if (!sysState.prefs.clipboardTrackEnabled) return null;
  const clean = String(text ?? '');
  if (!clean) return null;

  const existing = (await dbGetAll(STORES.CLIPBOARD)).sort((a, b) => b.createdAt - a.createdAt);
  if (existing[0] && existing[0].text === clean && !existing[0].pinned) {
    return existing[0];
  }

  const sensitive = forceSensitive ?? looksSensitiveText(clean);
  const now = Date.now();
  const expireMin = Number(sysState.prefs.clipboardAutoExpireMin || 0);
  const item = {
    id: `cb_${now.toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
    text: clean.slice(0, 15000),
    source,
    sensitive,
    pinned: false,
    createdAt: now,
    expiresAt: expireMin > 0 ? now + expireMin * 60000 : null,
  };
  await dbPut(STORES.CLIPBOARD, item);

  if (existing.length >= MAX_CLIPBOARD) {
    const unpinned = existing.filter((x) => !x.pinned);
    for (const old of unpinned.slice(MAX_CLIPBOARD - 10)) {
      await dbDelete(STORES.CLIPBOARD, old.id);
    }
  }
  bus.emit('clipboard:changed');
  return item;
}

export async function getClipboardHistory() {
  const now = Date.now();
  const all = await dbGetAll(STORES.CLIPBOARD);
  const valid = [];
  for (const item of all) {
    if (item.expiresAt && item.expiresAt <= now && !item.pinned) {
      await dbDelete(STORES.CLIPBOARD, item.id);
    } else {
      valid.push(item);
    }
  }
  return valid.sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return b.createdAt - a.createdAt;
  });
}

export async function toggleClipboardPin(id) {
  const all = await dbGetAll(STORES.CLIPBOARD);
  const item = all.find((x) => x.id === id);
  if (!item) return;
  item.pinned = !item.pinned;
  await dbPut(STORES.CLIPBOARD, item);
  bus.emit('clipboard:changed');
}

export async function deleteClipboardItem(id) {
  await dbDelete(STORES.CLIPBOARD, id);
  bus.emit('clipboard:changed');
}

export async function clearClipboardHistory() {
  await dbClear(STORES.CLIPBOARD);
  bus.emit('clipboard:changed');
}

export async function copyTextEverywhere(text, source = 'Zenith OS', sensitive = null) {
  let nativeOk = false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      nativeOk = true;
    }
  } catch {}
  await captureClipboardText(text, source, sensitive);
  return nativeOk;
}

export function pasteIntoLastFocused(text) {
  const el = lastFocusedEditable;
  if (!el || !document.body.contains(el)) return false;
  el.focus();
  if (el.isContentEditable) {
    document.execCommand('insertText', false, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  el.selectionStart = el.selectionEnd = start + text.length;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

export async function readFromSystemClipboard({ forceCapture = true } = {}) {
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
    return {
      ok: false,
      error: 'System clipboard read API is unavailable in this browser context (HTTPS or user permission required).',
    };
  }
  try {
    const raw = await navigator.clipboard.readText();
    const text = String(raw || '').trim();
    if (!text) {
      return { ok: false, error: 'System clipboard has no plain text to import.' };
    }
    const item = forceCapture ? await captureClipboardText(text, 'System Clipboard (Manual Paste)') : null;
    return { ok: true, text, item };
  } catch (err) {
    return {
      ok: false,
      error: err?.name === 'NotAllowedError'
        ? 'Clipboard access permission was denied by the browser.'
        : err?.message || 'Unable to read from system clipboard.',
    };
  }
}
