// Siri — Zenith OS AI Assistant powered by Gemini
// On Android: uses Firebase AI Logic (Firebase.ai) + App Check via native bridge (zero client API key required).
// On Web: uses a user-entered Gemini API key stored locally in the browser, with automatic model discovery & fallback.

import { createAppStorage } from '../core/storage.js';
import { cloudTransport } from '../core/cloud-transport.js';
import { dialogService } from '../core/dialogs.js';
import { copyTextEverywhere } from '../core/clipboard.js';
import { sysState } from '../core/state.js';

export const SIRI_API_KEY_STORAGE = 'lumina_siri_gemini_key';

export const SIRI_MODELS = [
  { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', badge: 'Default' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', badge: 'Fast' },
  { id: 'gemini-4-argon', label: 'Gemini 4 Argon', badge: 'Reasoning' },
];

export const WEB_FALLBACK_MODELS = [
  'gemini-2.5-flash',
  'gemini-2.5-flash-lite',
  'gemini-3-flash-preview',
  'gemini-2.0-flash',
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  'gemini-2.5-pro',
  'gemini-4-argon',
];

const STARTER_PROMPTS = [
  {
    title: 'Summarize a concept',
    sub: 'Clear, structured notes with examples',
    prompt: 'Explain how WebRTC peer-to-peer data channels work in 4 concise bullet points.',
  },
  {
    title: 'Draft a quick reply',
    sub: 'Polished professional message',
    prompt: 'Write a short, polite project status update email confirming we are on track for Friday release.',
  },
  {
    title: 'Debug & write code',
    sub: 'Clean JavaScript & CSS solutions',
    prompt: 'Write a clean vanilla JS debounce helper with TypeScript JSDoc annotations.',
  },
  {
    title: 'Brainstorm workflow ideas',
    sub: 'Productivity & daily focus routines',
    prompt: 'Give me a practical 90-minute deep work schedule with break intervals.',
  },
];

const SIRI_SYSTEM_INSTRUCTION =
  'You are Siri inside Zenith OS, a concise, accurate, helpful desktop AI assistant. Format responses cleanly in Markdown.';

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

export function parseSavedApiKeyInput(rawKey = '') {
  let clean = String(rawKey || '').trim();
  const envAssign = clean.match(/^(?:export\s+)?(?:GEMINI_API_KEY|GOOGLE_API_KEY)\s*=\s*(.+)$/i);
  if (envAssign) {
    clean = envAssign[1].trim();
  }
  if (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith("'") && clean.endsWith("'"))
  ) {
    clean = clean.slice(1, -1).trim();
  }
  return clean;
}

export function getSiriApiKey() {
  try {
    if (typeof localStorage === 'undefined') return '';
    return parseSavedApiKeyInput(localStorage.getItem(SIRI_API_KEY_STORAGE) || '');
  } catch {
    return '';
  }
}

export function setSiriApiKey(rawKey = '') {
  const clean = parseSavedApiKeyInput(rawKey);
  try {
    if (typeof localStorage === 'undefined') return clean;
    if (!clean) {
      localStorage.removeItem(SIRI_API_KEY_STORAGE);
    } else {
      localStorage.setItem(SIRI_API_KEY_STORAGE, clean);
    }
  } catch {}
  return clean;
}

export function resolveSiriTransport({
  hasNativeGemini = cloudTransport.hasNativeGemini(),
  webApiKey = getSiriApiKey(),
} = {}) {
  if (hasNativeGemini) {
    return {
      mode: 'firebase_ai_logic',
      ready: true,
      label: 'Firebase AI Logic · App Check Active',
      needsWebKey: false,
    };
  }
  const key = parseSavedApiKeyInput(webApiKey);
  if (key) {
    return {
      mode: 'web_api_key',
      ready: true,
      label: 'Gemini Web API Key Connected',
      needsWebKey: false,
    };
  }
  return {
    mode: 'unconfigured',
    ready: false,
    label: 'Gemini API Key Required on Web',
    needsWebKey: true,
  };
}

export function sanitizeSiriHistory(rawMessages = [], maxItems = 12) {
  const valid = (Array.isArray(rawMessages) ? rawMessages : [])
    .filter((m) => m && !m.error && String(m.text || '').trim())
    .slice(-Math.max(1, maxItems));

  const normalized = [];
  for (const m of valid) {
    const role = m.role === 'user' ? 'user' : 'model';
    const text = String(m.fullPrompt || m.text || '').trim();
    if (!text) continue;

    // Gemini multi-turn history must start with a 'user' message
    if (normalized.length === 0 && role !== 'user') continue;

    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      // Collapse consecutive same-role turns so user/model always strictly alternate
      prev.text = `${prev.text}\n\n${text}`;
    } else {
      normalized.push({ role, text });
    }
  }

  // History passed before a new 'user' turn must end with a 'model' turn
  while (normalized.length > 0 && normalized[normalized.length - 1].role !== 'model') {
    normalized.pop();
  }

  return normalized;
}

export function pickBestWebGeminiModel(availableIds = [], preferredId = '') {
  const ids = (Array.isArray(availableIds) ? availableIds : [])
    .map((id) => String(id || '').replace(/^models\//, '').trim())
    .filter(Boolean);

  if (ids.length === 0) return preferredId || 'gemini-2.5-flash';
  const cleanPref = String(preferredId || '').replace(/^models\//, '').trim();
  if (cleanPref && ids.includes(cleanPref)) return cleanPref;

  const preferenceOrder = [
    'gemini-3.8-flash',
    'gemini-3-flash-preview',
    'gemini-2.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
    'gemini-2.5-pro',
    'gemini-4-argon',
  ];
  for (const candidate of preferenceOrder) {
    if (ids.includes(candidate)) return candidate;
  }

  const flashNonTts = ids.find(
    (id) => /gemini/i.test(id) && /flash/i.test(id) && !/tts|image|embedding|live/i.test(id)
  );
  if (flashNonTts) return flashNonTts;

  const anyGemini = ids.find(
    (id) => /gemini/i.test(id) && !/tts|image|embedding|aqa|robotics/i.test(id)
  );
  return anyGemini || ids[0];
}

export function extractGeminiRestText(data) {
  const blockReason = data?.promptFeedback?.blockReason;
  if (blockReason && (!Array.isArray(data?.candidates) || data.candidates.length === 0)) {
    throw new Error(`Prompt was blocked by Gemini safety policy (${blockReason}).`);
  }

  const candidate = data?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const answerParts = parts.filter((p) => !p?.thought && typeof p?.text === 'string');
  const fallbackParts = parts.filter((p) => typeof p?.text === 'string');
  const chosenParts = answerParts.length > 0 ? answerParts : fallbackParts;
  const text = chosenParts
    .map((p) => p.text || '')
    .join('')
    .trim();

  if (!text) {
    const finish = candidate?.finishReason;
    if (finish && finish !== 'STOP') {
      throw new Error(`Gemini stopped without text (${finish}).`);
    }
    throw new Error('Gemini returned an empty response.');
  }
  return text;
}

export function formatSiriMarkdown(rawText = '') {
  const src = String(rawText ?? '').replace(/\r\n/g, '\n');
  const codeBlocks = [];
  const withTokens = src.replace(/```([a-zA-Z0-9_-]*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push({
      lang: escapeHtml(lang || 'code'),
      code: escapeHtml(code.replace(/\n$/, '')),
    });
    return `\u0000CODEBLOCK_${idx}\u0000`;
  });

  const escaped = escapeHtml(withTokens);
  const lines = escaped.split('\n');
  const out = [];
  let inList = false;

  const formatInline = (line) =>
    line
      .replace(/`([^`\n]+)`/g, '<code class="siri-inline-code">$1</code>')
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*\n]+)\*/g, '<em>$1</em>');

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const blockMatch = line.match(/^\u0000CODEBLOCK_(\d+)\u0000$/);
    if (blockMatch) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const blk = codeBlocks[Number(blockMatch[1])];
      if (blk) {
        out.push(
          `<div class="siri-code-block"><div class="siri-code-head"><span>${blk.lang}</span><button type="button" class="siri-copy-code-btn">Copy</button></div><pre><code>${blk.code}</code></pre></div>`
        );
      }
      continue;
    }

    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      const lvl = Math.min(4, heading[1].length + 1);
      out.push(`<h${lvl} class="siri-md-h">${formatInline(heading[2])}</h${lvl}>`);
      continue;
    }

    const bullet = line.match(/^\s*[-*•]\s+(.+)$/);
    if (bullet) {
      if (!inList) {
        out.push('<ul class="siri-md-list">');
        inList = true;
      }
      out.push(`<li>${formatInline(bullet[1])}</li>`);
      continue;
    }

    if (!line.trim()) {
      if (inList) {
        out.push('</ul>');
        inList = false;
      }
      continue;
    }

    if (inList) {
      out.push('</ul>');
      inList = false;
    }
    out.push(`<p class="siri-md-p">${formatInline(line)}</p>`);
  }

  if (inList) out.push('</ul>');

  let html = out.join('');
  html = html.replace(/\u0000CODEBLOCK_(\d+)\u0000/g, (_, idxStr) => {
    const blk = codeBlocks[Number(idxStr)];
    if (!blk) return '';
    return `<div class="siri-code-block"><div class="siri-code-head"><span>${blk.lang}</span><button type="button" class="siri-copy-code-btn">Copy</button></div><pre><code>${blk.code}</code></pre></div>`;
  });
  return html;
}

export async function listWebGeminiModels(apiKey, fetchFn = fetch) {
  const cleanKey = parseSavedApiKeyInput(apiKey);
  if (!cleanKey) throw new Error('Gemini API key is required.');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetchFn('https://generativelanguage.googleapis.com/v1beta/models?pageSize=100', {
      method: 'GET',
      headers: {
        'x-goog-api-key': cleanKey,
      },
      signal: controller.signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data?.error?.message || `Gemini API returned HTTP ${resp.status}`);
    }
    const rawModels = Array.isArray(data?.models) ? data.models : [];
    return rawModels
      .filter((m) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
      .map((m) => ({
        id: String(m.name || '').replace(/^models\//, ''),
        label: String(m.displayName || String(m.name || '').replace(/^models\//, '')),
        badge: /lite/i.test(m.name) ? 'Fast' : /pro|argon/i.test(m.name) ? 'Reasoning' : 'Gemini',
      }))
      .filter((m) => m.id && /gemini/i.test(m.id) && !/tts|image|embedding|live/i.test(m.id));
  } finally {
    clearTimeout(timer);
  }
}

async function sendSingleGeminiWebRequest({
  prompt,
  history = [],
  model,
  apiKey,
  includeSystemInstruction = true,
  fetchFn = fetch,
}) {
  const cleanModel = String(model || 'gemini-2.5-flash').replace(/^models\//, '').trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`;

  const contents = [
    ...history.map((h) => ({
      role: h.role === 'user' ? 'user' : 'model',
      parts: [{ text: String(h.text || '') }],
    })),
    {
      role: 'user',
      parts: [
        {
          text:
            includeSystemInstruction || history.length > 0
              ? String(prompt || '')
              : `${SIRI_SYSTEM_INSTRUCTION}\n\n${String(prompt || '')}`,
        },
      ],
    },
  ];

  const payload = { contents };
  if (includeSystemInstruction) {
    payload.systemInstruction = {
      parts: [{ text: SIRI_SYSTEM_INSTRUCTION }],
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60000);
  try {
    const resp = await fetchFn(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      const apiMsg = data?.error?.message || `Gemini API returned HTTP ${resp.status}`;
      const err = new Error(apiMsg);
      err.status = resp.status;
      throw err;
    }
    const text = extractGeminiRestText(data);
    return { text, model: cleanModel, provider: 'gemini_rest_api' };
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error('Gemini request timed out after 60 seconds.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function callGeminiWebRest({
  prompt,
  history = [],
  model = 'gemini-3.8-flash',
  apiKey,
  discoveredModelIds = [],
  fetchFn = fetch,
}) {
  const cleanKey = parseSavedApiKeyInput(apiKey);
  if (!cleanKey) {
    throw new Error('Gemini API key is missing.');
  }

  const normalizedHistory = sanitizeSiriHistory(history, 12);
  const candidateQueue = [];
  const addCandidate = (id) => {
    const clean = String(id || '').replace(/^models\//, '').trim();
    if (clean && !candidateQueue.includes(clean)) candidateQueue.push(clean);
  };

  // If live models were discovered for this key and selected model isn't among them, prioritize discovered matches first
  if (Array.isArray(discoveredModelIds) && discoveredModelIds.length > 0) {
    if (discoveredModelIds.includes(model)) {
      addCandidate(model);
    }
    addCandidate(pickBestWebGeminiModel(discoveredModelIds, model));
    for (const id of discoveredModelIds) addCandidate(id);
  } else {
    addCandidate(model);
  }

  let attemptedModelListLookup = Array.isArray(discoveredModelIds) && discoveredModelIds.length > 0;
  let lastError = null;

  for (let i = 0; i < candidateQueue.length; i++) {
    const targetModel = candidateQueue[i];
    try {
      return await sendSingleGeminiWebRequest({
        prompt,
        history: normalizedHistory,
        model: targetModel,
        apiKey: cleanKey,
        includeSystemInstruction: true,
        fetchFn,
      });
    } catch (err) {
      lastError = err;
      const msg = String(err?.message || '');

      // Retry same model without systemInstruction if model tier disables developer instruction
      if (err?.status === 400 && /developer instruction|system.?instruction/i.test(msg)) {
        return await sendSingleGeminiWebRequest({
          prompt,
          history: normalizedHistory,
          model: targetModel,
          apiKey: cleanKey,
          includeSystemInstruction: false,
          fetchFn,
        });
      }

      const isModelNotFound =
        err?.status === 404 ||
        /not found for API version|not supported for generateContent|models\/.+ is not found/i.test(msg);

      if (!isModelNotFound) {
        throw err;
      }

      if (!attemptedModelListLookup) {
        attemptedModelListLookup = true;
        try {
          const liveModels = await listWebGeminiModels(cleanKey, fetchFn);
          const best = pickBestWebGeminiModel(
            liveModels.map((m) => m.id),
            targetModel
          );
          addCandidate(best);
          for (const m of liveModels) addCandidate(m.id);
        } catch {
          // If listing models is restricted by the API key, fall back across standard public model names
          for (const fb of WEB_FALLBACK_MODELS) addCandidate(fb);
        }
      } else {
        for (const fb of WEB_FALLBACK_MODELS) addCandidate(fb);
      }
    }
  }

  throw lastError || new Error('Unable to get a response from Gemini.');
}

export function mountSiri(container, winObj) {
  const siriStorage = createAppStorage('siri', 1);
  let threads = [];
  let activeThreadId = null;
  let selectedModel = SIRI_MODELS[0].id;
  let webModels = [];
  let keyVerifyStatus = null; // { ok: boolean, text: string } | null
  let verifyingKey = false;
  let sending = false;
  let showKeyPanel = false;
  let speakReplies = false;
  let attachment = null; // { name, content }
  let draftText = '';
  let recognition = null;
  let listening = false;
  let destroyed = false;

  const makeThread = (title = 'New Chat') => ({
    id: `siri_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    model: selectedModel,
    updatedAt: Date.now(),
    messages: [],
  });

  const getActiveThread = () => threads.find((t) => t.id === activeThreadId) || null;

  const getModelOptions = (transportMode) => {
    if (transportMode === 'firebase_ai_logic') {
      return SIRI_MODELS;
    }
    if (webModels.length > 0) {
      const merged = [...webModels];
      if (!merged.some((m) => m.id === selectedModel)) {
        const known = SIRI_MODELS.find((m) => m.id === selectedModel);
        if (known) merged.unshift(known);
      }
      return merged;
    }
    return [
      { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', badge: 'Recommended' },
      { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', badge: 'Fast' },
      { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview', badge: 'Preview' },
      ...SIRI_MODELS,
    ];
  };

  const persistThreads = async () => {
    try {
      await siriStorage.set('threads', threads.slice(0, 30));
      await siriStorage.set('activeThreadId', activeThreadId);
      await siriStorage.set('selectedModel', selectedModel);
      await siriStorage.set('speakReplies', speakReplies);
    } catch {}
  };

  const verifyWebApiKey = async (apiKey, { quiet = false } = {}) => {
    const cleanKey = parseSavedApiKeyInput(apiKey);
    if (!cleanKey || cloudTransport.hasNativeGemini()) return false;
    verifyingKey = true;
    if (!quiet) render();
    try {
      const models = await listWebGeminiModels(cleanKey);
      if (destroyed) return false;
      webModels = models;
      const modelIds = models.map((m) => m.id);
      if (modelIds.length > 0) {
        selectedModel = pickBestWebGeminiModel(modelIds, selectedModel);
        await persistThreads();
      }
      keyVerifyStatus = {
        ok: true,
        text:
          models.length > 0
            ? `API key verified · ${models.length} Gemini model${models.length === 1 ? '' : 's'} ready (${selectedModel}).`
            : 'API key saved. Ready to chat.',
      };
      verifyingKey = false;
      render();
      return true;
    } catch (err) {
      if (destroyed) return false;
      verifyingKey = false;
      keyVerifyStatus = {
        ok: false,
        text: err?.message || 'Could not validate API key with Gemini.',
      };
      render();
      return false;
    }
  };

  const speakText = (text) => {
    try {
      if (typeof window === 'undefined' || !window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const plain = String(text || '').replace(/```[\s\S]*?```/g, 'Code block omitted.').replace(/[*_`#>-]/g, ' ');
      const utter = new SpeechSynthesisUtterance(plain.slice(0, 1200));
      utter.rate = 1.02;
      window.speechSynthesis.speak(utter);
    } catch {}
  };

  const syncDraftFromDom = () => {
    const existingInput = container.querySelector('#siri-input');
    if (existingInput) draftText = existingInput.value;
  };

  const render = () => {
    if (destroyed) return;
    syncDraftFromDom();
    const pendingUnsavedKey = container.querySelector('#siri-api-key-input')?.value || '';
    const transport = resolveSiriTransport();
    const modelOptions = getModelOptions(transport.mode);
    if (!modelOptions.some((m) => m.id === selectedModel) && modelOptions[0]) {
      selectedModel = modelOptions[0].id;
    }
    const active = getActiveThread();
    const messages = active?.messages || [];
    const savedKey = getSiriApiKey();
    const maskedPlaceholder = savedKey
      ? `Key saved (${savedKey.slice(0, 6)}••••${savedKey.slice(-4)}) — paste new key to replace`
      : 'Paste your Gemini API key (AIza...)';

    container.innerHTML = `
      <div class="siri-shell">
        <aside class="siri-sidebar">
          <div class="siri-sidebar-top">
            <button type="button" class="siri-new-chat-btn" id="siri-new-chat" data-testid="siri_new_chat">
              <span>+</span>
              <span>New Chat</span>
            </button>
          </div>
          <div class="siri-thread-list" id="siri-thread-list">
            ${threads.length
              ? threads
                  .map(
                    (t) => `
                  <div class="siri-thread-item ${t.id === activeThreadId ? 'active' : ''}" data-thread-id="${escapeHtml(t.id)}">
                    <div class="siri-thread-meta">
                      <div class="siri-thread-title">${escapeHtml(t.title || 'New Chat')}</div>
                      <div class="siri-thread-sub">${t.messages.length} msg${t.messages.length === 1 ? '' : 's'}</div>
                    </div>
                    <button type="button" class="siri-thread-del" data-del-thread="${escapeHtml(t.id)}" title="Delete chat">✕</button>
                  </div>`
                  )
                  .join('')
              : `<div class="siri-thread-empty">Start a conversation with Siri.</div>`}
          </div>
          <div class="siri-sidebar-foot">
            <div class="siri-status-pill ${transport.ready ? 'ready' : 'warn'}">
              <span class="siri-status-dot"></span>
              <span>${escapeHtml(transport.label)}</span>
            </div>
          </div>
        </aside>

        <section class="siri-main">
          <header class="siri-header">
            <div class="siri-header-left">
              <div class="siri-orb siri-orb-mini ${sending ? 'thinking' : ''}"></div>
              <div>
                <div class="siri-brand-title">Siri</div>
                <div class="siri-brand-sub">${transport.mode === 'firebase_ai_logic' ? 'Gemini · Firebase AI Logic' : 'Gemini AI Assistant'}</div>
              </div>
              <select class="siri-model-select" id="siri-model-select" aria-label="Select Gemini Model">
                ${modelOptions
                  .map(
                    (m) =>
                      `<option value="${escapeHtml(m.id)}" ${m.id === selectedModel ? 'selected' : ''}>${escapeHtml(m.label)}${m.badge ? ` (${escapeHtml(m.badge)})` : ''}</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="siri-header-actions">
              <button type="button" class="siri-icon-btn ${speakReplies ? 'active' : ''}" id="siri-voice-out-btn" title="Read responses aloud">🔊</button>
              <button type="button" class="siri-key-btn ${showKeyPanel || transport.needsWebKey ? 'highlight' : ''}" id="siri-key-toggle" data-testid="siri_key_toggle">
                🔑 <span>${transport.mode === 'firebase_ai_logic' ? 'AI Setup' : savedKey ? 'API Key' : 'Set API Key'}</span>
              </button>
            </div>
          </header>

          ${showKeyPanel || (transport.needsWebKey && messages.length === 0)
            ? `<div class="siri-key-panel" id="siri-key-panel">
                ${transport.mode === 'firebase_ai_logic'
                  ? `<div class="siri-key-native-note">
                      <strong>Firebase AI Logic Active:</strong> Running securely through native App Check on Android — no Gemini API key needed.
                    </div>`
                  : `<div class="siri-key-form-wrap">
                      <div class="siri-key-head">
                        <strong>Gemini API Key (Web Browser Mode)</strong>
                        <span class="siri-key-hint">Stored only in this browser's localStorage — never uploaded to Zenith servers.</span>
                      </div>
                      <div class="siri-key-row">
                        <input type="password" id="siri-api-key-input" class="siri-api-key-input" placeholder="${escapeHtml(maskedPlaceholder)}" value="${escapeHtml(pendingUnsavedKey)}" autocomplete="off" />
                        <button type="button" class="siri-save-key-btn" id="siri-save-key" ${verifyingKey ? 'disabled' : ''}>${verifyingKey ? 'Checking…' : 'Save & Connect'}</button>
                        ${savedKey ? `<button type="button" class="siri-clear-key-btn" id="siri-clear-key" ${verifyingKey ? 'disabled' : ''}>Remove</button>` : ''}
                      </div>
                      ${keyVerifyStatus
                        ? `<div class="siri-key-status ${keyVerifyStatus.ok ? 'ok' : 'err'}">${escapeHtml(keyVerifyStatus.text)}</div>`
                        : ''}
                    </div>`}
              </div>`
            : ''}

          <div class="siri-feed" id="siri-feed">
            ${messages.length === 0
              ? `<div class="siri-welcome">
                  <div class="siri-orb siri-orb-hero ${sending ? 'thinking' : ''}"></div>
                  <h2>Hi, how can I help you today?</h2>
                  <p>Ask Siri anything — brainstorm, summarize attached files, write code, or draft messages with Gemini.</p>
                  <div class="siri-starter-grid">
                    ${STARTER_PROMPTS.map(
                      (sp, i) => `
                      <button type="button" class="siri-starter-card" data-starter-idx="${i}">
                        <div class="siri-starter-title">${escapeHtml(sp.title)}</div>
                        <div class="siri-starter-sub">${escapeHtml(sp.sub)}</div>
                      </button>`
                    ).join('')}
                  </div>
                </div>`
              : messages
                  .map((m, idx) =>
                    m.role === 'user'
                      ? `<div class="siri-msg-row user">
                          <div class="siri-msg-user">
                            ${m.attachmentName ? `<div class="siri-msg-attach">📎 ${escapeHtml(m.attachmentName)}</div>` : ''}
                            <div>${escapeHtml(m.text)}</div>
                          </div>
                        </div>`
                      : `<div class="siri-msg-row ai ${m.error ? 'error' : ''}">
                          <div class="siri-msg-avatar"><div class="siri-orb siri-orb-xs"></div></div>
                          <div class="siri-msg-ai">
                            <div class="siri-msg-body">${formatSiriMarkdown(m.text)}</div>
                            <div class="siri-msg-foot">
                              <span class="siri-msg-model">${escapeHtml(m.model || selectedModel)}</span>
                              <div class="siri-msg-tools">
                                <button type="button" class="siri-msg-tool" data-copy-msg="${idx}" title="Copy answer">Copy</button>
                                <button type="button" class="siri-msg-tool" data-speak-msg="${idx}" title="Speak aloud">Speak</button>
                                ${idx === messages.length - 1 && !sending ? `<button type="button" class="siri-msg-tool" data-regen-msg="${idx}">Regenerate</button>` : ''}
                              </div>
                            </div>
                          </div>
                        </div>`
                  )
                  .join('')}
            ${sending
              ? `<div class="siri-msg-row ai">
                  <div class="siri-msg-avatar"><div class="siri-orb siri-orb-xs thinking"></div></div>
                  <div class="siri-msg-ai siri-thinking-card">
                    <div class="siri-waveform"><span></span><span></span><span></span><span></span><span></span></div>
                    <span>Siri is thinking…</span>
                  </div>
                </div>`
              : ''}
          </div>

          <footer class="siri-composer-wrap">
            ${attachment
              ? `<div class="siri-attachment-chip">
                  <span>📎 ${escapeHtml(attachment.name)}</span>
                  <button type="button" id="siri-clear-attach" title="Remove attachment">✕</button>
                </div>`
              : ''}
            <div class="siri-composer">
              <button type="button" class="siri-tool-btn" id="siri-attach-btn" title="Attach Drive file" ${sending ? 'disabled' : ''}>📎</button>
              <button type="button" class="siri-tool-btn ${listening ? 'listening' : ''}" id="siri-mic-btn" title="Voice input" ${sending ? 'disabled' : ''}>🎙️</button>
              <textarea id="siri-input" class="siri-input" rows="1" placeholder="Ask Siri anything…" ${sending ? 'disabled' : ''}></textarea>
              <button type="button" class="siri-send-btn" id="siri-send-btn" title="Send" ${sending ? 'disabled' : ''}>↑</button>
            </div>
          </footer>
        </section>
      </div>
    `;

    const inputEl = container.querySelector('#siri-input');
    if (inputEl && draftText) {
      inputEl.value = draftText;
      inputEl.style.height = 'auto';
      inputEl.style.height = `${Math.min(140, inputEl.scrollHeight)}px`;
    }

    bindEvents();
    const feed = container.querySelector('#siri-feed');
    if (feed) feed.scrollTop = feed.scrollHeight;
  };

  const saveKeyFromInput = async () => {
    const keyInput = container.querySelector('#siri-api-key-input');
    const raw = keyInput?.value || '';
    const clean = parseSavedApiKeyInput(raw);
    if (!clean) {
      keyVerifyStatus = { ok: false, text: 'Paste a valid Gemini API key first.' };
      sysState.showToast('Siri', 'Paste a valid Gemini API key first.', 'siri');
      render();
      return false;
    }
    setSiriApiKey(clean);
    if (keyInput) keyInput.value = '';
    const valid = await verifyWebApiKey(clean);
    if (valid) {
      showKeyPanel = false;
      sysState.showToast('Siri', `Gemini API key connected (${selectedModel}).`, 'siri');
      render();
    } else {
      sysState.showToast('Siri', keyVerifyStatus?.text || 'Gemini API key saved, check status.', 'siri');
    }
    return true;
  };

  const sendPrompt = async (rawText, { isRegenerate = false } = {}) => {
    if (sending) return;
    const text = String(rawText || '').trim();
    if (!text) return;

    // Auto-save an unsaved key if the user pasted it in the input field and hit Send directly
    let transport = resolveSiriTransport();
    if (!transport.ready) {
      const typedKey = parseSavedApiKeyInput(container.querySelector('#siri-api-key-input')?.value || '');
      if (typedKey) {
        setSiriApiKey(typedKey);
        const keyField = container.querySelector('#siri-api-key-input');
        if (keyField) keyField.value = '';
        transport = resolveSiriTransport();
      }
    }

    if (!transport.ready) {
      showKeyPanel = true;
      keyVerifyStatus = {
        ok: false,
        text: 'Enter and save your Gemini API key above before asking Siri on the web.',
      };
      render();
      sysState.showToast('Siri', 'Enter your Gemini API key to start chatting on Web.', 'siri');
      container.querySelector('#siri-api-key-input')?.focus();
      return;
    }

    let thread = getActiveThread();
    if (!thread) {
      thread = makeThread(text.slice(0, 38));
      threads.unshift(thread);
      activeThreadId = thread.id;
    }

    if (isRegenerate) {
      if (thread.messages.length && thread.messages[thread.messages.length - 1].role === 'model') {
        thread.messages.pop();
      }
    } else {
      const composedPrompt = attachment
        ? `Attached file "${attachment.name}":\n\n${attachment.content.slice(0, 14000)}\n\nUser request: ${text}`
        : text;
      thread.messages.push({
        role: 'user',
        text,
        fullPrompt: composedPrompt,
        attachmentName: attachment ? attachment.name : null,
        at: Date.now(),
      });
      if (thread.messages.length === 1) {
        thread.title = text.slice(0, 42) + (text.length > 42 ? '…' : '');
      }
      draftText = '';
    }

    const activeUserMsg = [...thread.messages].reverse().find((m) => m.role === 'user');
    const promptToSend = activeUserMsg?.fullPrompt || activeUserMsg?.text || text;
    const historyForApi = sanitizeSiriHistory(thread.messages.slice(0, -1), 12);

    attachment = null;
    sending = true;
    thread.updatedAt = Date.now();
    render();
    await persistThreads();

    try {
      let result;
      if (transport.mode === 'firebase_ai_logic') {
        const rawRes = await cloudTransport.askGemini({
          prompt: promptToSend,
          history: historyForApi,
          model: selectedModel,
        });
        result = typeof rawRes === 'string' ? JSON.parse(rawRes) : rawRes;
      } else {
        result = await callGeminiWebRest({
          prompt: promptToSend,
          history: historyForApi,
          model: selectedModel,
          apiKey: getSiriApiKey(),
          discoveredModelIds: webModels.map((m) => m.id),
        });
        if (result?.model && result.model !== selectedModel) {
          selectedModel = result.model;
        }
      }

      if (destroyed) return;
      const replyText = String(result?.text || '').trim();
      if (!replyText) {
        throw new Error('Gemini returned an empty answer.');
      }
      thread.messages.push({
        role: 'model',
        text: replyText,
        model: result?.model || selectedModel,
        provider: result?.provider || transport.mode,
        at: Date.now(),
      });
      thread.updatedAt = Date.now();
      sending = false;
      render();
      await persistThreads();
      if (speakReplies) speakText(replyText);
    } catch (err) {
      if (destroyed) return;
      const errMsg = err?.message || 'Unable to reach Gemini.';
      if (/API key|permission|forbidden|403|401/i.test(errMsg) && transport.mode === 'web_api_key') {
        showKeyPanel = true;
        keyVerifyStatus = { ok: false, text: errMsg };
      }
      thread.messages.push({
        role: 'model',
        text: `**Request failed:** ${errMsg}`,
        model: selectedModel,
        error: true,
        at: Date.now(),
      });
      sending = false;
      render();
      await persistThreads();
    }
  };

  const toggleDictation = () => {
    if (listening && recognition) {
      try {
        recognition.stop();
      } catch {}
      listening = false;
      render();
      return;
    }
    const SR = typeof window !== 'undefined' ? window.SpeechRecognition || window.webkitSpeechRecognition : null;
    if (!SR) {
      sysState.showToast('Voice Input', 'Speech recognition is unavailable in this browser/WebView.', 'siri');
      return;
    }
    try {
      recognition = new SR();
      recognition.lang = 'en-US';
      recognition.interimResults = false;
      listening = true;
      render();
      recognition.onresult = (ev) => {
        const transcript = ev?.results?.[0]?.[0]?.transcript || '';
        listening = false;
        if (transcript) {
          draftText = `${draftText ? `${draftText} ` : ''}${transcript}`.trim();
        }
        render();
        container.querySelector('#siri-input')?.focus();
      };
      recognition.onerror = () => {
        listening = false;
        render();
      };
      recognition.onend = () => {
        listening = false;
        render();
      };
      recognition.start();
    } catch {
      listening = false;
      render();
    }
  };

  const bindEvents = () => {
    container.querySelector('#siri-new-chat')?.addEventListener('click', async () => {
      if (sending) return;
      const t = makeThread();
      threads.unshift(t);
      activeThreadId = t.id;
      attachment = null;
      draftText = '';
      await persistThreads();
      render();
      container.querySelector('#siri-input')?.focus();
    });

    container.querySelectorAll('[data-thread-id]').forEach((el) => {
      el.addEventListener('click', async (ev) => {
        if (ev.target.closest('[data-del-thread]') || sending) return;
        activeThreadId = el.dataset.threadId;
        draftText = '';
        await persistThreads();
        render();
      });
    });

    container.querySelectorAll('[data-del-thread]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        if (sending) return;
        const id = btn.dataset.delThread;
        threads = threads.filter((t) => t.id !== id);
        if (activeThreadId === id) {
          activeThreadId = threads[0]?.id || null;
        }
        await persistThreads();
        render();
      });
    });

    container.querySelector('#siri-model-select')?.addEventListener('change', async (ev) => {
      selectedModel = ev.target.value;
      await persistThreads();
    });

    container.querySelector('#siri-voice-out-btn')?.addEventListener('click', async () => {
      speakReplies = !speakReplies;
      if (!speakReplies && typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
      await persistThreads();
      render();
    });

    container.querySelector('#siri-key-toggle')?.addEventListener('click', () => {
      showKeyPanel = !showKeyPanel;
      render();
    });

    container.querySelector('#siri-save-key')?.addEventListener('click', saveKeyFromInput);
    container.querySelector('#siri-api-key-input')?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        saveKeyFromInput();
      }
    });

    container.querySelector('#siri-clear-key')?.addEventListener('click', () => {
      setSiriApiKey('');
      webModels = [];
      keyVerifyStatus = null;
      sysState.showToast('Siri', 'Gemini API key removed from this browser.', 'siri');
      render();
    });

    container.querySelectorAll('[data-starter-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const item = STARTER_PROMPTS[Number(btn.dataset.starterIdx)];
        if (item) sendPrompt(item.prompt);
      });
    });

    container.querySelectorAll('[data-copy-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const active = getActiveThread();
        const msg = active?.messages?.[Number(btn.dataset.copyMsg)];
        if (msg?.text) {
          copyTextEverywhere(msg.text, 'Siri');
          btn.textContent = 'Copied';
          setTimeout(() => {
            if (!destroyed) btn.textContent = 'Copy';
          }, 1200);
        }
      });
    });

    container.querySelectorAll('[data-speak-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const active = getActiveThread();
        const msg = active?.messages?.[Number(btn.dataset.speakMsg)];
        if (msg?.text) speakText(msg.text);
      });
    });

    container.querySelectorAll('[data-regen-msg]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const active = getActiveThread();
        const lastUser = [...(active?.messages || [])].reverse().find((m) => m.role === 'user');
        if (lastUser) sendPrompt(lastUser.text, { isRegenerate: true });
      });
    });

    container.querySelectorAll('.siri-copy-code-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.closest('.siri-code-block')?.querySelector('code')?.textContent || '';
        copyTextEverywhere(code, 'Siri Code');
        btn.textContent = 'Copied';
        setTimeout(() => {
          if (!destroyed) btn.textContent = 'Copy';
        }, 1200);
      });
    });

    container.querySelector('#siri-attach-btn')?.addEventListener('click', async () => {
      const node = await dialogService.selectFile({ title: 'Attach File to Siri Prompt' });
      if (!node) return;
      const content = typeof node.content === 'string' && !node.content.startsWith('data:')
        ? node.content
        : `[Binary file: ${node.name}, ${node.mime || 'file'}]`;
      attachment = { name: node.name, content };
      render();
    });

    container.querySelector('#siri-clear-attach')?.addEventListener('click', () => {
      attachment = null;
      render();
    });

    container.querySelector('#siri-mic-btn')?.addEventListener('click', toggleDictation);

    const inputEl = container.querySelector('#siri-input');
    inputEl?.addEventListener('input', () => {
      draftText = inputEl.value;
      inputEl.style.height = 'auto';
      inputEl.style.height = `${Math.min(140, inputEl.scrollHeight)}px`;
    });
    inputEl?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        sendPrompt(inputEl.value);
      }
    });

    container.querySelector('#siri-send-btn')?.addEventListener('click', () => {
      sendPrompt(inputEl?.value || '');
    });
  };

  if (winObj && typeof winObj.setTitle === 'function') {
    winObj.setTitle('Siri');
  }

  // Render initial shell synchronously so window is interactive immediately
  if (!cloudTransport.hasNativeGemini() && !getSiriApiKey()) {
    selectedModel = 'gemini-2.5-flash';
  }
  const placeholderThread = makeThread();
  threads = [placeholderThread];
  activeThreadId = placeholderThread.id;
  render();

  (async () => {
    try {
      const [savedThreads, savedActiveId, savedModel, savedSpeak] = await Promise.all([
        siriStorage.get('threads'),
        siriStorage.get('activeThreadId'),
        siriStorage.get('selectedModel'),
        siriStorage.get('speakReplies'),
      ]);
      if (destroyed) return;
      if (Array.isArray(savedThreads) && savedThreads.length > 0) {
        threads = savedThreads;
        if (savedActiveId && threads.some((t) => t.id === savedActiveId)) {
          activeThreadId = savedActiveId;
        } else {
          activeThreadId = threads[0].id;
        }
      }
      if (savedModel && typeof savedModel === 'string') {
        selectedModel = savedModel;
      }
      speakReplies = Boolean(savedSpeak);
      render();

      const existingWebKey = getSiriApiKey();
      if (!cloudTransport.hasNativeGemini() && existingWebKey) {
        verifyWebApiKey(existingWebKey, { quiet: true });
      }
    } catch {
      if (!destroyed) render();
    }
  })();

  return () => {
    destroyed = true;
    try {
      if (recognition) recognition.stop();
    } catch {}
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  };
}
