import { bus } from '../core/events.js';
import { sysState } from '../core/state.js';
import { copyTextEverywhere } from '../core/clipboard.js';
import { openHandoffSheet } from '../core/interconnect.js';

export function mountCalculator(container, winObj, launchContext) {
  let mode = 'standard'; // 'standard' | 'scientific'
  let display = launchContext?.value !== undefined ? String(launchContext.value) : '0';
  let expr = launchContext?.expr || '';
  let resetNext = launchContext?.value !== undefined;
  let showHistory = false;
  let history = [];

  function recordHistory(expression, result) {
    if (!expression || result === 'Error') return;
    history.unshift({
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      expr: expression,
      result,
    });
    if (history.length > 30) history = history.slice(0, 30);
  }

  function renderHistoryBody() {
    if (!history.length) {
      return `<div class="calc-history-empty">No calculations yet. Press = or Enter to record.</div>`;
    }
    return history
      .map(
        (item, idx) => `
          <button class="calc-history-item" type="button" data-hist-idx="${idx}" title="Click to recall ${escapeHtml(item.result)}">
            <span class="calc-history-expr">${escapeHtml(item.expr)}</span>
            <span class="calc-history-res">${escapeHtml(item.result)}</span>
          </button>
        `
      )
      .join('');
  }

  function refreshHistoryDOM() {
    const toggleBtn = container.querySelector('#calc-history-btn');
    if (toggleBtn) {
      toggleBtn.textContent = history.length ? `History (${history.length})` : 'History';
      toggleBtn.classList.toggle('active', showHistory);
    }
    const listEl = container.querySelector('.calc-history-list');
    if (listEl) {
      listEl.innerHTML = renderHistoryBody();
      bindHistoryItems();
    }
  }

  function bindHistoryItems() {
    container.querySelectorAll('.calc-history-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.histIdx);
        const item = history[idx];
        if (!item) return;
        display = String(item.result);
        expr = item.expr;
        resetNext = true;
        updateDisplayOnly();
      });
    });
  }

  function render() {
    winObj.setTitle(`Calculator (${mode === 'scientific' ? 'Scientific' : 'Standard'})`);
    const stdKeys = [
      { label: 'AC', cls: 'fn', act: 'clear' },
      { label: '±', cls: 'fn', act: 'neg' },
      { label: '%', cls: 'fn', act: 'pct' },
      { label: '÷', cls: 'op', val: '/' },
      { label: '7', val: '7' },
      { label: '8', val: '8' },
      { label: '9', val: '9' },
      { label: '×', cls: 'op', val: '*' },
      { label: '4', val: '4' },
      { label: '5', val: '5' },
      { label: '6', val: '6' },
      { label: '−', cls: 'op', val: '-' },
      { label: '1', val: '1' },
      { label: '2', val: '2' },
      { label: '3', val: '3' },
      { label: '+', cls: 'op', val: '+' },
      { label: '0', cls: 'span-2', val: '0' },
      { label: '.', val: '.' },
      { label: '=', cls: 'op', act: 'eval' },
    ];

    const sciExtras = [
      { label: 'sin', cls: 'fn', sci: 'sin' },
      { label: 'cos', cls: 'fn', sci: 'cos' },
      { label: 'tan', cls: 'fn', sci: 'tan' },
      { label: '√', cls: 'fn', sci: 'sqrt' },
      { label: 'x²', cls: 'fn', sci: 'sq' },
      { label: 'ln', cls: 'fn', sci: 'ln' },
      { label: 'log', cls: 'fn', sci: 'log' },
      { label: 'π', cls: 'fn', sci: 'pi' },
      { label: 'e', cls: 'fn', sci: 'e' },
      { label: 'xʸ', cls: 'fn', val: '^' },
    ];

    container.innerHTML = `
      <div class="calc-root">
        <div class="calc-toolbar">
          <div style="display:flex; gap:5px; align-items:center;">
            <button class="btn btn-secondary" id="calc-mode-btn">${mode === 'standard' ? 'Scientific' : 'Standard'}</button>
            <button class="btn btn-secondary ${showHistory ? 'active' : ''}" id="calc-history-btn">${history.length ? `History (${history.length})` : 'History'}</button>
          </div>
          <div style="display:flex; gap:5px; flex-wrap:wrap;">
            <button class="btn btn-secondary" id="calc-conv-btn">→ Converter</button>
            <button class="btn btn-secondary" id="calc-share-btn">Send To...</button>
            <button class="btn btn-secondary" id="calc-copy-btn">Copy</button>
          </div>
        </div>
        ${
          showHistory
            ? `
          <div class="calc-history-panel">
            <div class="calc-history-head">
              <span>Calculation History</span>
              <button class="btn btn-secondary" id="calc-history-clear" style="font-size:11px; padding:2px 8px;">Clear</button>
            </div>
            <div class="calc-history-list">${renderHistoryBody()}</div>
          </div>
        `
            : ''
        }
        <div class="calc-display">
          <div class="calc-expr">${escapeHtml(expr)}</div>
          <div class="calc-value">${escapeHtml(display)}</div>
        </div>
        ${
          mode === 'scientific'
            ? `<div class="calc-grid scientific" style="flex:0 0 auto;">${sciExtras
                .map((k) => `<button class="calc-key ${k.cls || ''}" data-sci="${k.sci || ''}" data-val="${k.val || ''}">${k.label}</button>`)
                .join('')}</div>`
            : ''
        }
        <div class="calc-grid standard">
          ${stdKeys
            .map((k) => `<button class="calc-key ${k.cls || ''}" data-act="${k.act || ''}" data-val="${k.val || ''}">${k.label}</button>`)
            .join('')}
        </div>
      </div>
    `;

    container.querySelector('#calc-mode-btn').addEventListener('click', () => {
      mode = mode === 'standard' ? 'scientific' : 'standard';
      render();
    });

    container.querySelector('#calc-history-btn').addEventListener('click', () => {
      showHistory = !showHistory;
      render();
    });

    container.querySelector('#calc-history-clear')?.addEventListener('click', () => {
      history = [];
      refreshHistoryDOM();
    });

    bindHistoryItems();

    container.querySelector('#calc-copy-btn').addEventListener('click', async () => {
      await copyTextEverywhere(display, 'Calculator');
      sysState.showToast('Calculator', `Copied ${display} to Universal Clipboard.`);
    });

    container.querySelector('#calc-conv-btn').addEventListener('click', () => {
      const num = parseFloat(display);
      bus.emit('app:launch', { appId: 'converter', context: { value: Number.isFinite(num) ? num : 1 } });
    });

    container.querySelector('#calc-share-btn').addEventListener('click', () => {
      const num = parseFloat(display);
      openHandoffSheet({
        sourceApp: 'calculator',
        title: expr ? `Calc: ${expr} ${display}` : `Calculation: ${display}`,
        text: expr ? `${expr} ${display}` : display,
        calcValue: Number.isFinite(num) ? num : null,
      });
    });

    container.querySelectorAll('.calc-key').forEach((btn) => {
      btn.addEventListener('click', () => handleKey(btn.dataset));
    });
  }

  function handleKey({ act, val, sci }) {
    if (act === 'clear') {
      display = '0';
      expr = '';
      resetNext = false;
    } else if (act === 'backspace') {
      if (resetNext || display === 'Error') {
        display = '0';
        resetNext = false;
      } else if (display.length <= 1 || (display.length === 2 && display.startsWith('-'))) {
        display = '0';
      } else {
        display = display.slice(0, -1);
      }
    } else if (act === 'neg') {
      if (display !== '0' && display !== 'Error') display = display.startsWith('-') ? display.slice(1) : `-${display}`;
    } else if (act === 'pct') {
      const n = parseFloat(display);
      if (!Number.isNaN(n)) display = formatNum(n / 100);
    } else if (act === 'eval') {
      evaluate();
    } else if (sci) {
      applySci(sci);
    } else if (val) {
      if (['+', '-', '*', '/', '^'].includes(val)) {
        if (expr && !expr.trim().endsWith('=') && !resetNext && display !== 'Error') {
          evaluate();
        }
        if (display === 'Error') display = '0';
        expr = `${display} ${val} `;
        resetNext = true;
      } else {
        if (resetNext || display === '0' || display === 'Error') {
          display = val === '.' ? '0.' : val;
          resetNext = false;
        } else if (val === '.' && display.includes('.')) {
          return;
        } else {
          display += val;
        }
      }
    }
    updateDisplayOnly();
  }

  function applySci(fn) {
    if (fn === 'pi') {
      display = String(Math.PI);
      resetNext = true;
      return;
    }
    if (fn === 'e') {
      display = String(Math.E);
      resetNext = true;
      return;
    }
    const n = parseFloat(display);
    if (Number.isNaN(n)) return;
    let res = n;
    if (fn === 'sin') res = Math.sin(n);
    else if (fn === 'cos') res = Math.cos(n);
    else if (fn === 'tan') res = Math.tan(n);
    else if (fn === 'sqrt') res = n < 0 ? NaN : Math.sqrt(n);
    else if (fn === 'sq') res = n * n;
    else if (fn === 'ln') res = n <= 0 ? NaN : Math.log(n);
    else if (fn === 'log') res = n <= 0 ? NaN : Math.log10(n);
    expr = `${fn}(${display}) =`;
    display = Number.isNaN(res) || !Number.isFinite(res) ? 'Error' : formatNum(res);
    resetNext = true;
    recordHistory(expr, display);
    refreshHistoryDOM();
  }

  function evaluate() {
    if (!expr) return;
    const raw = `${expr}${display}`.replace(/\^/g, '**');
    if (!/^[0-9+\-*/().\s*]+$/.test(raw)) return;
    try {
      const val = Function(`"use strict"; return (${raw});`)();
      expr = `${expr}${display} =`;
      display = Number.isFinite(val) ? formatNum(val) : 'Error';
      resetNext = true;
      recordHistory(expr, display);
      refreshHistoryDOM();
    } catch {
      display = 'Error';
      resetNext = true;
    }
  }

  function updateDisplayOnly() {
    const exprEl = container.querySelector('.calc-expr');
    const valEl = container.querySelector('.calc-value');
    if (exprEl) exprEl.textContent = expr;
    if (valEl) valEl.textContent = display;
  }

  function formatNum(num) {
    return String(Number(num.toPrecision(12)));
  }

  const onKeyDown = (e) => {
    if (winObj.minimized || !winObj.el?.classList.contains('focused')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const active = document.activeElement;
    if (active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable)) return;

    const k = e.key;
    if (/^[0-9]$/.test(k)) {
      e.preventDefault();
      handleKey({ val: k });
    } else if (k === '.' || k === ',') {
      e.preventDefault();
      handleKey({ val: '.' });
    } else if (['+', '-', '*', '/', '^'].includes(k)) {
      e.preventDefault();
      handleKey({ val: k });
    } else if (k === '%') {
      e.preventDefault();
      handleKey({ act: 'pct' });
    } else if (k === 'Enter' || k === '=') {
      e.preventDefault();
      handleKey({ act: 'eval' });
    } else if (k === 'Backspace') {
      e.preventDefault();
      handleKey({ act: 'backspace' });
    } else if (k === 'Escape' || k === 'Delete' || k.toLowerCase() === 'c') {
      e.preventDefault();
      handleKey({ act: 'clear' });
    } else if (k.toLowerCase() === 'h') {
      e.preventDefault();
      showHistory = !showHistory;
      render();
    }
  };

  window.addEventListener('keydown', onKeyDown);
  render();
  return {
    cleanup: () => window.removeEventListener('keydown', onKeyDown),
    onContext: (ctx) => {
      if (ctx?.value !== undefined) {
        display = String(ctx.value);
        expr = ctx.expr || '';
        resetNext = true;
        updateDisplayOnly();
      }
    },
    onGetHandoff: () => {
      const num = parseFloat(display);
      return {
        sourceApp: 'calculator',
        title: expr ? `Calc: ${expr} ${display}` : `Calculation: ${display}`,
        text: expr ? `${expr} ${display}` : display,
        calcValue: Number.isFinite(num) ? num : null,
      };
    },
  };
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}
