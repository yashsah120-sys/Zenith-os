// Self-contained QR Code (Byte mode, ECC Level L, Versions 1..6) + SVG renderer
// Zero external dependencies; works offline in Browser & Android WebView.

const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(dataBytes, ecLen) {
  const gen = rsGeneratorPoly(ecLen);
  const res = new Uint8Array(dataBytes.length + ecLen);
  res.set(dataBytes, 0);
  for (let i = 0; i < dataBytes.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return res.slice(dataBytes.length);
}

// Version 1..6 ECC Level L tables: [dataCodewords, ecPerBlock, alignmentCenters]
const QR_VERSIONS = [
  null,
  { size: 21, dataBytes: 19, ecBytes: 7, align: [] },
  { size: 25, dataBytes: 34, ecBytes: 10, align: [18] },
  { size: 29, dataBytes: 55, ecBytes: 15, align: [22] },
  { size: 33, dataBytes: 80, ecBytes: 20, align: [26] },
  { size: 37, dataBytes: 108, ecBytes: 26, align: [30] },
  { size: 41, dataBytes: 136, ecBytes: 18, blocks: 2, align: [34] }, // V6-L has 2 blocks of (68 data, 18 ec)
];

function encodeDataCodewords(text) {
  const bytes = new TextEncoder().encode(String(text || ''));
  let verIdx = -1;
  for (let v = 1; v < QR_VERSIONS.length; v++) {
    // Byte mode header: 4 bits mode (0100) + 8 bits len = 12 bits + 8*N + 4 bits terminator <= dataBytes*8
    if (12 + bytes.length * 8 <= QR_VERSIONS[v].dataBytes * 8) {
      verIdx = v;
      break;
    }
  }
  if (verIdx === -1) {
    throw new Error(`QR payload too long (${bytes.length} bytes > max 134 bytes for V6-L)`);
  }
  const spec = QR_VERSIONS[verIdx];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);

  const totalDataBits = spec.dataBytes * 8;
  const term = Math.min(4, totalDataBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (bits.length < totalDataBits) {
    pushBits(padBytes[padIdx % 2], 8);
    padIdx += 1;
  }

  const data = new Uint8Array(spec.dataBytes);
  for (let i = 0; i < spec.dataBytes; i++) {
    let val = 0;
    for (let b = 0; b < 8; b++) val = (val << 1) | (bits[i * 8 + b] || 0);
    data[i] = val;
  }

  const numBlocks = spec.blocks || 1;
  if (numBlocks === 1) {
    const ec = rsComputeEc(data, spec.ecBytes);
    const out = new Uint8Array(data.length + ec.length);
    out.set(data, 0);
    out.set(ec, data.length);
    return { ver: verIdx, spec, codewords: out };
  }

  // Multi-block interleaving (for V6-L: 2 equal blocks of 68 data + 18 ec)
  const blockDataLen = Math.floor(spec.dataBytes / numBlocks);
  const dataBlocks = [];
  const ecBlocks = [];
  for (let b = 0; b < numBlocks; b++) {
    const slice = data.slice(b * blockDataLen, (b + 1) * blockDataLen);
    dataBlocks.push(slice);
    ecBlocks.push(rsComputeEc(slice, spec.ecBytes));
  }
  const out = [];
  for (let i = 0; i < blockDataLen; i++) {
    for (let b = 0; b < numBlocks; b++) out.push(dataBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecBytes; i++) {
    for (let b = 0; b < numBlocks; b++) out.push(ecBlocks[b][i]);
  }
  return { ver: verIdx, spec, codewords: new Uint8Array(out) };
}

function buildMatrixBase(ver, spec) {
  const n = spec.size;
  const grid = Array.from({ length: n }, () => new Int8Array(n).fill(0));
  const reserved = Array.from({ length: n }, () => new Uint8Array(n).fill(0));

  const setMod = (r, c, val) => {
    if (r < 0 || c < 0 || r >= n || c >= n) return;
    grid[r][c] = val ? 1 : 0;
    reserved[r][c] = 1;
  };

  const placeFinder = (top, left) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = top + dr;
        const c = left + dc;
        if (r < 0 || c < 0 || r >= n || c >= n) continue;
        const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
        const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
        setMod(r, c, inOuter && (onBorder || inCenter));
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, n - 7);
  placeFinder(n - 7, 0);

  // Alignment patterns (V2..V6 have single center at [align[0], align[0]] + 6 if overlapping, here just single center)
  for (const center of spec.align) {
    for (let dr = -2; dr <= 2; dr++) {
      for (let dc = -2; dc <= 2; dc++) {
        const isBlack = Math.abs(dr) === 2 || Math.abs(dc) === 2 || (dr === 0 && dc === 0);
        setMod(center + dr, center + dc, isBlack);
      }
    }
  }

  // Timing patterns
  for (let i = 8; i < n - 8; i++) {
    setMod(6, i, i % 2 === 0);
    setMod(i, 6, i % 2 === 0);
  }

  // Dark module
  setMod(n - 8, 8, true);

  // Reserve format info strips
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = 1;
    if (!reserved[i][8]) reserved[i][8] = 1;
  }
  for (let i = n - 8; i < n; i++) {
    reserved[8][i] = 1;
    reserved[i][8] = 1;
  }

  return { n, grid, reserved };
}

function applyFormatInfo(grid, n, mask) {
  // ECC Level L = 01, 5-bit data = (01 << 3) | mask
  const data = (0b01 << 3) | (mask & 7);
  let d = data << 10;
  const gen = 0x537;
  for (let i = 14; i >= 10; i--) {
    if ((d >> i) & 1) d ^= gen << (i - 10);
  }
  const format = ((data << 10) | d) ^ 0x5412;

  for (let i = 0; i < 6; i++) grid[8][i] = (format >> (14 - i)) & 1;
  grid[8][7] = (format >> 8) & 1;
  grid[8][8] = (format >> 7) & 1;
  grid[7][8] = (format >> 6) & 1;
  for (let i = 0; i < 6; i++) grid[5 - i][8] = (format >> (5 - i)) & 1;

  for (let i = 0; i < 8; i++) grid[8][n - 1 - i] = (format >> i) & 1;
  for (let i = 0; i < 7; i++) grid[n - 7 + i][8] = (format >> (14 - i)) & 1;
}

function maskCondition(mask, r, c) {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
}

function penaltyScore(grid, n) {
  let score = 0;
  // Rule 1: adjacent modules
  for (let r = 0; r < n; r++) {
    let run = 1;
    for (let c = 1; c < n; c++) {
      if (grid[r][c] === grid[r][c - 1]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  for (let c = 0; c < n; c++) {
    let run = 1;
    for (let r = 1; r < n; r++) {
      if (grid[r][c] === grid[r - 1][c]) {
        run += 1;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
    }
  }
  // Rule 2: 2x2 blocks
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
  }
  return score;
}

export function generateQrMatrix(text) {
  const { ver, spec, codewords } = encodeDataCodewords(text);
  const base = buildMatrixBase(ver, spec);
  const { n, reserved } = base;

  const totalBits = codewords.length * 8;
  const placeBits = (mask) => {
    const grid = base.grid.map((row) => new Int8Array(row));
    let bitIdx = 0;
    let dir = -1;
    for (let right = n - 1; right > 0; right -= 2) {
      if (right === 6) right = 5;
      for (let i = 0; i < n; i++) {
        const r = dir === -1 ? n - 1 - i : i;
        for (let k = 0; k < 2; k++) {
          const c = right - k;
          if (reserved[r][c]) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            const byte = codewords[bitIdx >> 3];
            bit = (byte >> (7 - (bitIdx & 7))) & 1;
            bitIdx += 1;
          }
          if (maskCondition(mask, r, c)) bit ^= 1;
          grid[r][c] = bit;
        }
      }
      dir = -dir;
    }
    applyFormatInfo(grid, n, mask);
    return grid;
  };

  let bestMask = 0;
  let bestGrid = null;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const candidate = placeBits(m);
    const sc = penaltyScore(candidate, n);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = candidate;
      bestMask = m;
    }
  }
  return { version: ver, size: n, mask: bestMask, matrix: bestGrid };
}

export function renderQrSvg(text, { sizePx = 180, fg = '#0f172a', bg = '#ffffff', quietZone = 3 } = {}) {
  const { size, matrix } = generateQrMatrix(text);
  const dim = size + quietZone * 2;
  let path = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (matrix[r][c]) {
        path += `M${c + quietZone},${r + quietZone}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${sizePx}" height="${sizePx}" shape-rendering="crispEdges" role="img" aria-label="QR Pairing Code"><rect width="${dim}" height="${dim}" fill="${bg}" rx="4"/><path d="${path}" fill="${fg}"/></svg>`;
}
