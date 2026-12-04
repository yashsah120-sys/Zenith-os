/**
 * Multilingual handwritten greeting sequence & controller for Zenith OS first-launch screen.
 */

export const WELCOME_GREETINGS = Object.freeze([
  { id: 'en', lang: 'en', dir: 'ltr', script: 'latin', text: 'Hello', label: 'English', isCursive: true, isFinal: false },
  { id: 'hi', lang: 'hi', dir: 'ltr', script: 'devanagari', text: 'नमस्ते', label: 'Hindi', isCursive: false, isFinal: false },
  { id: 'es', lang: 'es', dir: 'ltr', script: 'latin', text: 'Hola', label: 'Spanish', isCursive: true, isFinal: false },
  { id: 'fr', lang: 'fr', dir: 'ltr', script: 'latin', text: 'Bonjour', label: 'French', isCursive: true, isFinal: false },
  { id: 'ja', lang: 'ja', dir: 'ltr', script: 'japanese', text: 'こんにちは', label: 'Japanese', isCursive: false, isFinal: false },
  { id: 'zh', lang: 'zh-Hans', dir: 'ltr', script: 'chinese', text: '你好', label: 'Chinese', isCursive: false, isFinal: false },
  { id: 'ar', lang: 'ar', dir: 'rtl', script: 'arabic', text: 'مرحبًا', label: 'Arabic', isCursive: false, isFinal: false },
  { id: 'de', lang: 'de', dir: 'ltr', script: 'latin', text: 'Hallo', label: 'German', isCursive: true, isFinal: false },
  { id: 'it', lang: 'it', dir: 'ltr', script: 'latin', text: 'Ciao', label: 'Italian', isCursive: true, isFinal: false },
  { id: 'ko', lang: 'ko', dir: 'ltr', script: 'korean', text: '안녕하세요', label: 'Korean', isCursive: false, isFinal: false },
  { id: 'final', lang: 'en', dir: 'ltr', script: 'latin', text: 'hello', label: 'English', isCursive: true, isFinal: true },
]);

export function getGreetingTypographyProfile(entry) {
  const script = entry?.script || 'latin';
  switch (script) {
    case 'devanagari':
      return { className: 'script-devanagari', fontFamily: '"Noto Sans Devanagari", "Kohinoor Devanagari", "Nirmala UI", sans-serif' };
    case 'japanese':
      return { className: 'script-japanese', fontFamily: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", "Noto Sans JP", serif' };
    case 'chinese':
      return { className: 'script-chinese', fontFamily: '"PingFang SC", "Songti SC", "Noto Serif SC", "Noto Sans SC", "Microsoft YaHei", sans-serif' };
    case 'arabic':
      return { className: 'script-arabic', fontFamily: '"Geeza Pro", "Noto Naskh Arabic", "Amiri", "Tahoma", sans-serif' };
    case 'korean':
      return { className: 'script-korean', fontFamily: '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif' };
    case 'latin':
    default:
      return { className: 'script-latin', fontFamily: '"ZenithScript", "Snell Roundhand", "Brush Script MT", "Segoe Script", cursive' };
  }
}

export function shouldUseReducedWelcomeMotion(prefs = {}, mediaMatches = null) {
  if (prefs?.reducedMotion || prefs?.lowPowerMode) return true;
  if (typeof mediaMatches === 'boolean') return mediaMatches;
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
      return false;
    }
  }
  return false;
}

function escapeText(str) {
  return String(str ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[m]));
}

export function renderGreetingMarkup(entry, { staticMode = false } = {}) {
  const profile = getGreetingTypographyProfile(entry);
  const safeText = escapeText(entry.text);
  const safeLang = escapeText(entry.lang);
  const safeDir = entry.dir === 'rtl' ? 'rtl' : 'ltr';
  const modeClass = staticMode ? 'is-static' : 'is-writing';

  if (entry.isCursive) {
    const svgFontSize = entry.isFinal ? 156 : 142;
    return `
      <div class="welcome-greeting-item ${profile.className} ${modeClass} ${entry.isFinal ? 'is-final' : ''}" data-greeting-id="${escapeText(entry.id)}" lang="${safeLang}" dir="${safeDir}">
        <svg class="hello-svg-word" viewBox="0 0 740 220" preserveAspectRatio="xMidYMid meet" role="img" aria-label="${safeText}">
          <text class="hello-svg-stroke" x="370" y="118" text-anchor="middle" dominant-baseline="central" font-size="${svgFontSize}">${safeText}</text>
          <text class="hello-svg-fill" x="370" y="118" text-anchor="middle" dominant-baseline="central" font-size="${svgFontSize}">${safeText}</text>
        </svg>
      </div>
    `;
  }

  return `
    <div class="welcome-greeting-item ${profile.className} ${modeClass} ${safeDir === 'rtl' ? 'write-rtl' : 'write-ltr'}" data-greeting-id="${escapeText(entry.id)}" lang="${safeLang}" dir="${safeDir}">
      <span class="welcome-greeting-unicode" style="font-family:${escapeText(profile.fontFamily)};">${safeText}</span>
    </div>
  `;
}

export function createWelcomeGreetingController({
  stageEl,
  reducedMotion = false,
  greetings = WELCOME_GREETINGS,
  timings = null,
  onStep = null,
  onComplete = null,
} = {}) {
  let disposed = false;
  let activeTimer = null;
  let exitTimer = null;
  let currentIndex = 0;

  const cfg = {
    writeMs: timings?.writeMs ?? 1120,
    holdInitialMs: timings?.holdInitialMs ?? 900,
    holdMs: timings?.holdMs ?? 780,
    fadeMs: timings?.fadeMs ?? 420,
  };

  const clearTimers = () => {
    if (activeTimer) {
      clearTimeout(activeTimer);
      activeTimer = null;
    }
    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
  };

  const showEntry = (index, staticMode = false) => {
    if (disposed || !stageEl) return;
    const entry = greetings[index] || greetings[greetings.length - 1];
    currentIndex = index;
    stageEl.innerHTML = renderGreetingMarkup(entry, { staticMode });
    if (typeof onStep === 'function') onStep(entry, index);
  };

  const start = () => {
    if (disposed || !stageEl || !greetings.length) return;
    clearTimers();

    if (reducedMotion) {
      const finalIdx = Math.max(0, greetings.findIndex((g) => g.isFinal));
      const idx = greetings[finalIdx]?.isFinal ? finalIdx : greetings.length - 1;
      showEntry(idx, true);
      if (typeof onComplete === 'function') onComplete(greetings[idx]);
      return;
    }

    const advance = (idx) => {
      if (disposed) return;
      const entry = greetings[idx];
      if (!entry) return;
      showEntry(idx, false);

      const isLast = idx >= greetings.length - 1;
      if (isLast) {
        activeTimer = setTimeout(() => {
          if (disposed) return;
          if (typeof onComplete === 'function') onComplete(entry);
        }, cfg.writeMs);
        return;
      }

      const holdDuration = idx === 0 ? cfg.holdInitialMs : cfg.holdMs;
      activeTimer = setTimeout(() => {
        if (disposed) return;
        const itemEl = stageEl.querySelector('.welcome-greeting-item');
        if (itemEl) {
          itemEl.classList.remove('is-writing');
          itemEl.classList.add('is-exiting');
        }
        exitTimer = setTimeout(() => {
          if (disposed) return;
          advance(idx + 1);
        }, cfg.fadeMs);
      }, cfg.writeMs + holdDuration);
    };

    advance(0);
  };

  const destroy = () => {
    disposed = true;
    clearTimers();
  };

  return {
    start,
    destroy,
    isDisposed: () => disposed,
    getCurrentIndex: () => currentIndex,
  };
}
