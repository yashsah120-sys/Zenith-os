// Pure-JS Zero-Dependency ZIP Reader & Writer (PKZIP Store & Deflate-Raw)
// Works in both modern browsers/WebViews and Node 22+ without external packages.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder('utf-8', { fatal: false });

async function tryDeflateRaw(bytes) {
  if (typeof CompressionStream === 'undefined' || bytes.length < 32) return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const buf = await new Response(cs.readable).arrayBuffer();
    const out = new Uint8Array(buf);
    if (out.length < bytes.length) return out;
    return null;
  } catch {
    return null;
  }
}

async function inflateRaw(bytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Deflate decompression is not supported in this runtime');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(ds.readable).arrayBuffer();
  return new Uint8Array(buf);
}

function dosDateTime(date = new Date()) {
  const year = Math.max(1980, date.getFullYear());
  const dosTime = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { dosTime, dosDate };
}

export async function createZip(entries = [], { compress = true } = {}) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  const { dosTime, dosDate } = dosDateTime(new Date());

  for (const rawEntry of entries) {
    const name = String(rawEntry.name || 'file').replace(/^\/+/, '');
    const nameBytes = textEncoder.encode(name);
    const plain =
      rawEntry.data instanceof Uint8Array
        ? rawEntry.data
        : typeof rawEntry.data === 'string'
        ? textEncoder.encode(rawEntry.data)
        : new Uint8Array(rawEntry.data || 0);

    const crc = crc32(plain);
    let method = 0;
    let payload = plain;
    if (compress && !rawEntry.isDirectory && plain.length >= 32) {
      const deflated = await tryDeflateRaw(plain);
      if (deflated) {
        method = 8;
        payload = deflated;
      }
    }

    // Local file header (30 bytes + name)
    const lfh = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(lfh);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, method, true);
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, plain.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    new Uint8Array(lfh, 30).set(nameBytes);

    const localChunk = new Uint8Array(lfh);
    localChunks.push(localChunk, payload);

    // Central directory header (46 bytes + name)
    const cdh = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(cdh);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, plain.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, rawEntry.isDirectory ? 0x10 : 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(cdh, 46).set(nameBytes);
    centralChunks.push(new Uint8Array(cdh));

    offset += localChunk.length + payload.length;
  }

  const centralSize = centralChunks.reduce((sum, c) => sum + c.length, 0);
  const eocd = new ArrayBuffer(22);
  const ev = new DataView(eocd);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, centralChunks.length, true);
  ev.setUint16(10, centralChunks.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + 22;
  const out = new Uint8Array(totalSize);
  let cursor = 0;
  for (const chunk of localChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  for (const chunk of centralChunks) {
    out.set(chunk, cursor);
    cursor += chunk.length;
  }
  out.set(new Uint8Array(eocd), cursor);
  return out;
}

export function parseZip(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input || 0);
  if (bytes.length < 22) throw new Error('Invalid ZIP archive (too small)');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (scan backwards from end up to 64KB + 22)
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('Invalid ZIP archive (missing EOCD signature)');

  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  const cdOffset = dv.getUint32(eocdOffset + 16, true);
  const entries = [];
  let ptr = cdOffset;

  for (let i = 0; i < totalEntries && ptr + 46 <= bytes.length; i++) {
    if (dv.getUint32(ptr, true) !== 0x02014b50) {
      throw new Error(`Corrupt central directory entry at ${ptr}`);
    }
    const method = dv.getUint16(ptr + 10, true);
    const crc = dv.getUint32(ptr + 16, true);
    const compressedSize = dv.getUint32(ptr + 20, true);
    const uncompressedSize = dv.getUint32(ptr + 24, true);
    const nameLen = dv.getUint16(ptr + 28, true);
    const extraLen = dv.getUint16(ptr + 30, true);
    const commentLen = dv.getUint16(ptr + 32, true);
    const localHeaderOffset = dv.getUint32(ptr + 42, true);

    const name = textDecoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (localHeaderOffset + 30 > bytes.length || dv.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      continue;
    }
    const lfNameLen = dv.getUint16(localHeaderOffset + 26, true);
    const lfExtraLen = dv.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lfNameLen + lfExtraLen;
    const compressedData = bytes.subarray(dataStart, dataStart + compressedSize);
    const isDirectory = name.endsWith('/');

    entries.push({
      name,
      method,
      crc32: crc,
      compressedSize,
      uncompressedSize,
      isDirectory,
      compressedData,
    });
  }
  return entries;
}

export async function extractZipEntry(entry) {
  if (!entry || entry.isDirectory) return new Uint8Array(0);
  if (entry.method === 0) return new Uint8Array(entry.compressedData);
  if (entry.method === 8) return inflateRaw(entry.compressedData);
  throw new Error(`Unsupported ZIP compression method (${entry.method}) for "${entry.name}"`);
}

export function uint8ToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToUint8(base64) {
  const binary = atob(String(base64 || '').trim());
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function uint8ToDataUrl(bytes, mime = 'application/zip') {
  return `data:${mime};base64,${uint8ToBase64(bytes)}`;
}

export function dataUrlToUint8(dataUrl) {
  const s = String(dataUrl || '');
  const idx = s.indexOf(',');
  if (idx === -1) return new Uint8Array(0);
  const meta = s.slice(0, idx);
  const body = s.slice(idx + 1);
  if (/;base64/i.test(meta)) return base64ToUint8(body);
  return textEncoder.encode(decodeURIComponent(body));
}

export function nodeToUint8(node) {
  const c = node?.content || '';
  if (typeof c === 'string' && c.startsWith('data:')) {
    return dataUrlToUint8(c);
  }
  if (c instanceof Uint8Array) return c;
  if (c instanceof ArrayBuffer) return new Uint8Array(c);
  return textEncoder.encode(String(c));
}

export function bytesToVfsContent(bytes, mime = 'text/plain', fileName = '') {
  const isText =
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'image/svg+xml' ||
    /\.(txt|md|json|csv|js|ts|mjs|css|html|htm|svg|xml|yaml|yml|py|kt|java|c|cpp|sh|ini|log|aetherapp)$/i.test(fileName);
  if (isText) {
    return textDecoder.decode(bytes);
  }
  return uint8ToDataUrl(bytes, mime || 'application/octet-stream');
}
