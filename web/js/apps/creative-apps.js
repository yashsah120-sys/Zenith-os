import { vfs, ROOT_IDS } from '../core/fs.js';
import { sysState } from '../core/state.js';
import { getAppData, setAppData } from '../core/storage.js';
import { bus } from '../core/events.js';
import { openHandoffSheet, setWallpaperFromImage } from '../core/interconnect.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

export function mountFonts(container, winObj) {
  winObj.setTitle('Font Manager — Zenith OS');
  const systemFonts = [
    { name: 'System UI', family: 'system-ui, -apple-system, sans-serif' },
    { name: 'Inter / Geometric Sans', family: '"Inter", "Segoe UI", sans-serif' },
    { name: 'Serif Classic', family: 'Georgia, "Times New Roman", serif' },
    { name: 'Developer Mono', family: 'ui-monospace, "SF Mono", Menlo, monospace' },
  ];
  let sample = 'Sphinx of black quartz, judge my vow — 0123456789';
  let customFonts = [];

  async function init() {
    customFonts = await getAppData('zenith_custom_fonts_v1', []);
    for (const cf of customFonts) {
      try {
        const f = new FontFace(cf.name, `url(${cf.dataUrl})`);
        await f.load();
        document.fonts.add(f);
      } catch {}
    }
    render();
  }

  function render() {
    const allFonts = [...customFonts.map((f) => ({ name: `${f.name} (Imported)`, family: `"${f.name}", sans-serif` })), ...systemFonts];
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <input class="app-input" id="fn-sample" value="${escapeHtml(sample)}" style="flex:1;" placeholder="Preview sample text..." />
          <button class="btn btn-primary" id="fn-import">+ Install .ttf / .woff2</button>
          <input type="file" accept=".ttf,.otf,.woff,.woff2" id="fn-file" class="hidden" />
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:10px;">
          ${allFonts
            .map(
              (f) => `
            <div class="settings-group" style="margin:0;">
              <div style="font-size:11.5px; color:var(--accent); font-weight:700;">${escapeHtml(f.name)}</div>
              <div style="font-family:${escapeHtml(f.family)}; font-size:20px; line-height:1.4;">${escapeHtml(sample)}</div>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;
    container.querySelector('#fn-sample').addEventListener('input', (e) => {
      sample = e.target.value;
      render();
      container.querySelector('#fn-sample')?.focus();
    });
    const fIn = container.querySelector('#fn-file');
    container.querySelector('#fn-import').addEventListener('click', () => fIn.click());
    fIn.addEventListener('change', async () => {
      const file = fIn.files?.[0];
      if (!file) return;
      const dataUrl = await new Promise((res) => {
        const r = new FileReader();
        r.onload = () => res(r.result);
        r.readAsDataURL(file);
      });
      const fontName = file.name.replace(/\.[^.]+$/, '');
      const face = new FontFace(fontName, `url(${dataUrl})`);
      await face.load();
      document.fonts.add(face);
      customFonts.push({ name: fontName, dataUrl });
      await setAppData('zenith_custom_fonts_v1', customFonts);
      sysState.pushNotification('Font Manager', `Installed font "${fontName}".`);
      render();
    });
  }

  init();
}

// Complete legal Chess engine
export function createInitialChessBoard() {
  const b = Array.from({ length: 8 }, () => Array(8).fill(null));
  const back = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];
  for (let c = 0; c < 8; c++) {
    b[0][c] = `b${back[c]}`;
    b[1][c] = 'bP';
    b[6][c] = 'wP';
    b[7][c] = `w${back[c]}`;
  }
  return {
    board: b,
    turn: 'w',
    castling: { wK: true, wQ: true, bK: true, bQ: true },
    ep: null,
  };
}

function isSquareAttacked(board, targetR, targetC, byColor) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const p = board[r][c];
      if (!p || p[0] !== byColor) continue;
      const t = p[1];
      const dr = targetR - r;
      const dc = targetC - c;
      if (t === 'P') {
        const dir = byColor === 'w' ? -1 : 1;
        if (dr === dir && Math.abs(dc) === 1) return true;
      } else if (t === 'N') {
        if ((Math.abs(dr) === 2 && Math.abs(dc) === 1) || (Math.abs(dr) === 1 && Math.abs(dc) === 2)) return true;
      } else if (t === 'K') {
        if (Math.max(Math.abs(dr), Math.abs(dc)) === 1) return true;
      } else {
        const dirs = [];
        if (t === 'R' || t === 'Q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
        if (t === 'B' || t === 'Q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
        for (const [vr, vc] of dirs) {
          let rr = r + vr;
          let cc = c + vc;
          while (rr >= 0 && rr < 8 && cc >= 0 && cc < 8) {
            if (rr === targetR && cc === targetC) return true;
            if (board[rr][cc]) break;
            rr += vr;
            cc += vc;
          }
        }
      }
    }
  }
  return false;
}

export function isInCheck(board, color) {
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if (board[r][c] === `${color}K`) {
        return isSquareAttacked(board, r, c, color === 'w' ? 'b' : 'w');
      }
    }
  }
  return false;
}

export function getLegalMovesForSquare(state, r, c) {
  const { board, turn, castling, ep } = state;
  const piece = board[r][c];
  if (!piece || piece[0] !== turn) return [];
  const color = turn;
  const enemy = color === 'w' ? 'b' : 'w';
  const t = piece[1];
  const pseudo = [];
  const inBounds = (rr, cc) => rr >= 0 && rr < 8 && cc >= 0 && cc < 8;

  if (t === 'P') {
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? 6 : 1;
    if (inBounds(r + dir, c) && !board[r + dir][c]) {
      pseudo.push([r + dir, c]);
      if (r === startRow && !board[r + 2 * dir][c]) pseudo.push([r + 2 * dir, c]);
    }
    for (const dc of [-1, 1]) {
      if (!inBounds(r + dir, c + dc)) continue;
      const target = board[r + dir][c + dc];
      if (target && target[0] === enemy) pseudo.push([r + dir, c + dc]);
      if (ep && ep[0] === r + dir && ep[1] === c + dc) pseudo.push([r + dir, c + dc]);
    }
  } else if (t === 'N') {
    for (const [dr, dc] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]]) {
      const rr = r + dr;
      const cc = c + dc;
      if (inBounds(rr, cc) && board[rr][cc]?.[0] !== color) pseudo.push([rr, cc]);
    }
  } else if (t === 'K') {
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (!dr && !dc) continue;
        const rr = r + dr;
        const cc = c + dc;
        if (inBounds(rr, cc) && board[rr][cc]?.[0] !== color) pseudo.push([rr, cc]);
      }
    }
    const home = color === 'w' ? 7 : 0;
    if (r === home && c === 4 && !isInCheck(board, color)) {
      if (castling[`${color}K`] && !board[home][5] && !board[home][6] && !isSquareAttacked(board, home, 5, enemy) && !isSquareAttacked(board, home, 6, enemy)) {
        pseudo.push([home, 6]);
      }
      if (castling[`${color}Q`] && !board[home][3] && !board[home][2] && !board[home][1] && !isSquareAttacked(board, home, 3, enemy) && !isSquareAttacked(board, home, 2, enemy)) {
        pseudo.push([home, 2]);
      }
    }
  } else {
    const dirs = [];
    if (t === 'R' || t === 'Q') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1]);
    if (t === 'B' || t === 'Q') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1]);
    for (const [vr, vc] of dirs) {
      let rr = r + vr;
      let cc = c + vc;
      while (inBounds(rr, cc)) {
        if (!board[rr][cc]) pseudo.push([rr, cc]);
        else {
          if (board[rr][cc][0] === enemy) pseudo.push([rr, cc]);
          break;
        }
        rr += vr;
        cc += vc;
      }
    }
  }

  return pseudo.filter(([nr, nc]) => {
    const next = applyChessMove(state, r, c, nr, nc, true);
    return !isInCheck(next.board, color);
  });
}

export function applyChessMove(state, r1, c1, r2, c2, skipTurnFlip = false) {
  const board = state.board.map((row) => [...row]);
  const castling = { ...state.castling };
  const piece = board[r1][c1];
  const color = piece[0];
  let nextEp = null;

  if (piece[1] === 'P' && state.ep && r2 === state.ep[0] && c2 === state.ep[1]) {
    board[r1][c2] = null;
  }
  if (piece[1] === 'P' && Math.abs(r2 - r1) === 2) {
    nextEp = [(r1 + r2) / 2, c1];
  }
  if (piece[1] === 'K' && Math.abs(c2 - c1) === 2) {
    if (c2 === 6) {
      board[r1][5] = board[r1][7];
      board[r1][7] = null;
    } else if (c2 === 2) {
      board[r1][3] = board[r1][0];
      board[r1][0] = null;
    }
  }
  board[r2][c2] = piece[1] === 'P' && (r2 === 0 || r2 === 7) ? `${color}Q` : piece;
  board[r1][c1] = null;

  if (piece === 'wK') castling.wK = castling.wQ = false;
  if (piece === 'bK') castling.bK = castling.bQ = false;
  if (r1 === 7 && c1 === 0) castling.wQ = false;
  if (r1 === 7 && c1 === 7) castling.wK = false;
  if (r1 === 0 && c1 === 0) castling.bQ = false;
  if (r1 === 0 && c1 === 7) castling.bK = false;

  return {
    board,
    turn: skipTurnFlip ? state.turn : state.turn === 'w' ? 'b' : 'w',
    castling,
    ep: nextEp,
  };
}

export function mountChess(container, winObj) {
  winObj.setTitle('Chess — Zenith OS');
  const GLYPHS = {
    wK: '♔', wQ: '♕', wR: '♖', wB: '♗', wN: '♘', wP: '♙',
    bK: '♚', bQ: '♛', bR: '♜', bB: '♝', bN: '♞', bP: '♟',
  };
  const VALS = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 100 };
  let state = createInitialChessBoard();
  let selected = null;
  let legal = [];
  let vsBot = true;

  function allLegalMoves(st) {
    const moves = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        for (const [nr, nc] of getLegalMovesForSquare(st, r, c)) {
          moves.push([r, c, nr, nc]);
        }
      }
    }
    return moves;
  }

  function botMove() {
    const moves = allLegalMoves(state);
    if (!moves.length) return;
    moves.sort((a, b) => {
      const capA = state.board[a[2]][a[3]] ? VALS[state.board[a[2]][a[3]][1]] : 0;
      const capB = state.board[b[2]][b[3]] ? VALS[state.board[b[2]][b[3]][1]] : 0;
      return capB - capA + (Math.random() - 0.5) * 0.4;
    });
    const [r1, c1, r2, c2] = moves[0];
    state = applyChessMove(state, r1, c1, r2, c2);
    render();
  }

  function render() {
    const anyLegal = allLegalMoves(state).length > 0;
    const inCheck = isInCheck(state.board, state.turn);
    let statusText = `${state.turn === 'w' ? 'White' : 'Black'} to move${inCheck ? ' (CHECK!)' : ''}`;
    if (!anyLegal) {
      statusText = inCheck ? `Checkmate! ${state.turn === 'w' ? 'Black' : 'White'} wins!` : 'Stalemate (Draw)';
    }

    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <strong style="font-size:13px;">${statusText}</strong>
          <div style="display:flex; gap:6px;">
            <button class="btn ${vsBot ? 'btn-primary' : 'btn-secondary'}" id="ch-mode">${vsBot ? 'Vs Bot' : '2 Players'}</button>
            <button class="btn btn-secondary" id="ch-reset">New Game</button>
          </div>
        </div>
        <div class="app-scroll" style="display:flex; justify-content:center; align-items:center;">
          <div class="chess-board">
            ${state.board
              .map((row, r) =>
                row
                  .map((p, c) => {
                    const dark = (r + c) % 2 === 1;
                    const isSel = selected && selected[0] === r && selected[1] === c;
                    const isLegal = legal.some((m) => m[0] === r && m[1] === c);
                    return `<button class="chess-sq ${dark ? 'dark' : 'light'} ${isSel ? 'sel' : ''} ${isLegal ? 'legal' : ''}" data-r="${r}" data-c="${c}">${p ? GLYPHS[p] : ''}</button>`;
                  })
                  .join('')
              )
              .join('')}
          </div>
        </div>
      </div>
    `;

    container.querySelector('#ch-mode').addEventListener('click', () => {
      vsBot = !vsBot;
      render();
    });
    container.querySelector('#ch-reset').addEventListener('click', () => {
      state = createInitialChessBoard();
      selected = null;
      legal = [];
      render();
    });
    container.querySelectorAll('.chess-sq').forEach((sq) =>
      sq.addEventListener('click', () => {
        if (!anyLegal || (vsBot && state.turn === 'b')) return;
        const r = Number(sq.dataset.r);
        const c = Number(sq.dataset.c);
        const isTarget = legal.some((m) => m[0] === r && m[1] === c);
        if (selected && isTarget) {
          state = applyChessMove(state, selected[0], selected[1], r, c);
          selected = null;
          legal = [];
          render();
          if (vsBot && state.turn === 'b') setTimeout(botMove, 260);
          return;
        }
        const piece = state.board[r][c];
        if (piece && piece[0] === state.turn) {
          selected = [r, c];
          legal = getLegalMovesForSquare(state, r, c);
        } else {
          selected = null;
          legal = [];
        }
        render();
      })
    );
  }

  render();
}

export function mountHomeApp(container, winObj) {
  winObj.setTitle('Home Connector — Zenith OS');
  let endpoints = [];
  let tokenSession = '';
  let lastLog = '';

  async function init() {
    endpoints = await getAppData('zenith_home_webhooks_v1', []);
    render();
  }

  function render() {
    container.innerHTML = `
      <div class="app-main" style="height:100%;">
        <div class="app-toolbar" style="justify-content:space-between;">
          <strong style="font-size:13.5px;">Webhook & Home Assistant REST Connector</strong>
        </div>
        <div class="app-scroll" style="display:flex; flex-direction:column; gap:12px;">
          <div class="settings-group" style="margin:0; font-size:12px; color:var(--text-secondary);">
            Configure real HTTP webhook or Home Assistant REST service endpoints reachable on your LAN/HTTPS origin (target server must allow browser CORS). Zero simulated devices are fabricated.
          </div>
          <form id="hm-add-form" class="settings-group" style="margin:0;">
            <input class="app-input" id="hm-name" placeholder="Action Name (e.g. Desk Lamp Toggle)" required />
            <input class="app-input" id="hm-url" placeholder="HTTPS Webhook or HA URL (e.g. https://ha.local/api/services/light/toggle)" required />
            <input class="app-input" id="hm-body" placeholder='Optional JSON body (e.g. {"entity_id":"light.desk"})' />
            <input type="password" class="app-input" id="hm-tok" value="${escapeHtml(tokenSession)}" placeholder="Optional Session Bearer Token (kept in memory only)" />
            <button class="btn btn-primary" type="submit">+ Save Endpoint</button>
          </form>
          ${lastLog ? `<div class="settings-group" style="margin:0; font-size:12px;">${escapeHtml(lastLog)}</div>` : ''}
          ${endpoints
            .map(
              (ep, i) => `
            <div class="settings-row" style="padding:10px; border:1px solid var(--divider); border-radius:10px;">
              <div style="min-width:0; flex:1;">
                <div style="font-weight:700;">${escapeHtml(ep.name)}</div>
                <div style="font-size:11.5px; color:var(--text-secondary); word-break:break-all;">${escapeHtml(ep.url)}</div>
              </div>
              <div style="display:flex; gap:6px;">
                <button class="btn btn-primary hm-run" data-i="${i}">Trigger POST</button>
                <button class="btn btn-danger hm-del" data-i="${i}">×</button>
              </div>
            </div>`
            )
            .join('')}
        </div>
      </div>
    `;

    container.querySelector('#hm-tok').addEventListener('input', (e) => (tokenSession = e.target.value));
    container.querySelector('#hm-add-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      endpoints.push({
        id: `hm_${Date.now().toString(36)}`,
        name: container.querySelector('#hm-name').value.trim(),
        url: container.querySelector('#hm-url').value.trim(),
        body: container.querySelector('#hm-body').value.trim(),
      });
      await setAppData('zenith_home_webhooks_v1', endpoints);
      render();
    });
    container.querySelectorAll('.hm-del').forEach((b) =>
      b.addEventListener('click', async () => {
        endpoints.splice(Number(b.dataset.i), 1);
        await setAppData('zenith_home_webhooks_v1', endpoints);
        render();
      })
    );
    container.querySelectorAll('.hm-run').forEach((b) =>
      b.addEventListener('click', async () => {
        const ep = endpoints[Number(b.dataset.i)];
        try {
          const headers = { 'Content-Type': 'application/json' };
          if (tokenSession.trim()) headers.Authorization = `Bearer ${tokenSession.trim()}`;
          const resp = await fetch(ep.url, { method: 'POST', headers, body: ep.body || '{}' });
          lastLog = `${ep.name}: HTTP ${resp.status} ${resp.statusText}`;
        } catch (err) {
          lastLog = `${ep.name}: Request failed (${err.message} — verify CORS/HTTPS/network).`;
        }
        render();
      })
    );
  }

  init();
}
