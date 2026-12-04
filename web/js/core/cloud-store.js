import { STORES, dbGetAll, dbPut, dbDelete, prefsStorage } from './storage.js';
import { bus } from './events.js';
import { sysState } from './state.js';
import { PLATFORM_VERSION } from './runtime.js';
import { parseZip, extractZipEntry, bytesToVfsContent } from './zip.js';
import { webFirebase } from './web-firebase.js';

export const APP_CATEGORIES = ['Productivity', 'Utilities', 'Creativity', 'Education', 'Entertainment'];

export const PUBLISH_METHOD_META = {
  creator_studio: { label: 'Creator Studio', badge: 'Studio Build' },
  html_upload: { label: 'HTML File Upload', badge: '.HTML Upload' },
  paste_html: { label: 'Pasted HTML Code', badge: 'HTML Snippet' },
  zip_archive: { label: 'ZIP Web Bundle', badge: '.ZIP Bundle' },
  vfs_file: { label: 'Zenith Drive File', badge: 'Drive File' },
  url_wrapper: { label: 'Web App URL', badge: 'Web Link' },
  aetherapp_json: { label: 'App Package JSON', badge: '.aetherapp.json' },
};

const SHARED_CATALOG_CACHE_KEY = 'zenith_shared_store_catalog_v1';
const BROADCAST_CHANNEL_NAME = 'zenith_cloud_store_v1';
const MAX_CLOUD_HTML_CHARS = 450000;

function compareSemver(a = '27.0', b = PLATFORM_VERSION) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export function compileFilesToHtml(htmlBody = '', css = '', js = '') {
  const trimmed = String(htmlBody || '').trim();
  if (/^<!doctype\s+html>/i.test(trimmed) || /<html[\s>]/i.test(trimmed)) {
    return trimmed;
  }
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>${css || ''}</style>
</head>
<body>
${trimmed}
<script>
${String(js || '').replace(/<\/script/gi, '<\\/script')}
<\/script>
</body>
</html>`;
}

export function validateAetherPackage(pkg) {
  const errors = [];
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    return { valid: false, errors: ['Package root must be a JSON object.'] };
  }
  if (!pkg.id || typeof pkg.id !== 'string' || !/^[a-z0-9][a-z0-9_-]{2,40}$/i.test(pkg.id)) {
    errors.push('Invalid "id" (3–41 alphanumeric, hyphen, or underscore characters required).');
  }
  if (!pkg.name || typeof pkg.name !== 'string' || pkg.name.trim().length < 2) {
    errors.push('Missing or invalid "name".');
  }
  if (!pkg.version || typeof pkg.version !== 'string' || !/^\d+\.\d+(\.\d+)?$/.test(pkg.version.trim())) {
    errors.push('Invalid "version" (expected semver like 1.0.0).');
  }
  if (!pkg.category || typeof pkg.category !== 'string') {
    errors.push('Missing "category".');
  }
  if (!pkg.description || typeof pkg.description !== 'string') {
    errors.push('Missing "description".');
  }
  const entryHtml = pkg.entry?.html || pkg.entryHtml || '';
  const hasEntryHtml = typeof entryHtml === 'string' && entryHtml.trim().length >= 10;
  const hasIndexFile = Boolean(
    pkg.files && typeof pkg.files === 'object' && typeof pkg.files['index.html'] === 'string' && pkg.files['index.html'].trim().length >= 5
  );
  if (!hasEntryHtml && !hasIndexFile) {
    errors.push('Missing "entry.html" HTML payload (or files["index.html"]).');
  }
  if (typeof entryHtml === 'string' && entryHtml.length > MAX_CLOUD_HTML_CHARS) {
    errors.push(`Compiled HTML bundle is ${(entryHtml.length / 1000).toFixed(0)} KB (cloud limit is 450 KB).`);
  }
  if (pkg.permissions && !Array.isArray(pkg.permissions)) {
    errors.push('"permissions" must be an array of strings if provided.');
  }
  if (pkg.requiredServices && !Array.isArray(pkg.requiredServices)) {
    errors.push('"requiredServices" must be an array of service IDs.');
  }
  if (pkg.supportedFileTypes && !Array.isArray(pkg.supportedFileTypes)) {
    errors.push('"supportedFileTypes" must be an array of file extensions.');
  }
  if (!pkg.compatibility || typeof pkg.compatibility !== 'object') {
    errors.push('Missing "compatibility" metadata object.');
  } else if (pkg.compatibility.minAetherOS && compareSemver(pkg.compatibility.minAetherOS, PLATFORM_VERSION) > 0) {
    errors.push(`Package requires Zenith OS ${pkg.compatibility.minAetherOS}+ (current ${PLATFORM_VERSION}).`);
  }
  return { valid: errors.length === 0, errors };
}

function decodeBasicHtmlEntities(str = '') {
  return String(str)
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .trim();
}

export function slugifyAppId(raw = '', prefix = 'html') {
  let clean = String(raw || '')
    .toLowerCase()
    .replace(/\.(html?|zip|aetherapp\.json|json)$/i, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32);
  if (!clean || clean.length < 3 || !/^[a-z0-9]/.test(clean)) {
    clean = `${prefix}_${clean || 'app'}`.replace(/[^a-z0-9_-]/g, '_');
  }
  while (clean.length < 3) clean += 'x';
  return clean.slice(0, 41);
}

export function inferCategoryFromContent(text = '', name = '') {
  const hay = `${name} ${text.slice(0, 3000)}`.toLowerCase();
  if (/\b(game|puzzle|score|arcade|canvas|tetris|chess|memory|play|sprite)\b/.test(hay)) return 'Entertainment';
  if (/\b(paint|draw|svg|music|audio|synth|palette|color|photo|design|brush)\b/.test(hay)) return 'Creativity';
  if (/\b(quiz|flashcard|study|lesson|learn|math|chemistry|history|tutor)\b/.test(hay)) return 'Education';
  if (/\b(todo|task|kanban|sprint|notes|calendar|markdown|editor|spreadsheet|agenda)\b/.test(hay)) return 'Productivity';
  return 'Utilities';
}

export function parseHtmlMetadata(htmlText = '', fallbackName = 'HTML Web App') {
  const raw = String(htmlText || '');
  const titleMatch = raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeBasicHtmlEntities(titleMatch[1]).slice(0, 80) : '';
  const metaDescMatch =
    raw.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["'][^>]*>/i) ||
    raw.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']description["'][^>]*>/i);
  const description = metaDescMatch ? decodeBasicHtmlEntities(metaDescMatch[1]).slice(0, 480) : '';
  const cleanFallback = String(fallbackName || 'HTML Web App')
    .replace(/\.(html?|zip)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  const resolvedName = (title && title.length >= 2 ? title : cleanFallback || 'HTML Web App').slice(0, 80);
  const category = inferCategoryFromContent(raw, resolvedName);
  const iconMap = {
    Entertainment: 'gamegrid',
    Creativity: 'sketchpad',
    Education: 'flashcards',
    Productivity: 'kanban',
    Utilities: 'converter',
  };
  return {
    name: resolvedName,
    description: description || `Interactive HTML app "${resolvedName}" published to Zenith App Store.`,
    category,
    iconKey: iconMap[category] || 'converter',
  };
}

function getCurrentAuthorInfo() {
  const acct = sysState.googleAccount;
  const uid = acct?.uid || '';
  const name = acct?.displayName || sysState.prefs?.userName || 'Zenith Creator';
  return {
    authorUid: uid,
    authorName: name,
    developerBio: sysState.prefs?.developerBio || 'Independent Zenith OS creator.',
  };
}

export function createPackageFromHtml(
  htmlInput,
  {
    id,
    name,
    version = '1.0.0',
    category,
    iconKey,
    description,
    developer,
    changelog = 'Published from HTML source.',
    publishMethod = 'html_upload',
    sourceFilename = 'index.html',
    permissions = ['storage.app', 'notifications'],
  } = {}
) {
  const raw = String(htmlInput || '').trim();
  const fullHtml =
    /^<!doctype\s+html>/i.test(raw) || /<html[\s>]/i.test(raw)
      ? raw
      : compileFilesToHtml(raw, 'body{font-family:system-ui,sans-serif;margin:0;padding:20px;}', '');

  const meta = parseHtmlMetadata(fullHtml, name || sourceFilename);
  const finalName = (name && name.trim().length >= 2 ? name.trim() : meta.name).slice(0, 80);
  const finalCat = APP_CATEGORIES.includes(category) ? category : meta.category;
  const baseId = id ? slugifyAppId(id, 'html') : `${slugifyAppId(finalName, 'html')}_${Date.now().toString(36).slice(-4)}`.slice(0, 41);
  const author = getCurrentAuthorInfo();

  return {
    id: baseId,
    name: finalName,
    version: /^\d+\.\d+(\.\d+)?$/.test(String(version || '').trim()) ? String(version).trim() : '1.0.0',
    category: finalCat,
    iconKey: iconKey || meta.iconKey || 'converter',
    description: (description && description.trim()) || meta.description,
    developer: (developer && developer.trim()) || author.authorName,
    developerBio: author.developerBio,
    authorUid: author.authorUid,
    authorName: author.authorName,
    publishMethod,
    changelog,
    permissions: Array.isArray(permissions) ? permissions.slice(0, 10) : ['storage.app'],
    requiredServices: ['storage', 'events', 'wm'],
    supportedFileTypes: [],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    windowConfig: { defaultWidth: 680, defaultHeight: 500, multiWindow: false },
    files: {
      'index.html': fullHtml.length <= 200000 ? fullHtml : '',
      'styles.css': '',
      'app.js': '',
    },
    entry: { html: fullHtml },
    publishedToStore: false,
    updatedAt: Date.now(),
  };
}

function normalizeZipRelPath(rawPath = '', stripPrefix = '') {
  let clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (stripPrefix && clean.startsWith(stripPrefix)) {
    clean = clean.slice(stripPrefix.length);
  }
  return clean.replace(/^\.\//, '');
}

function resolveRelativePath(baseDir, refPath) {
  const cleanRef = String(refPath || '').split(/[?#]/)[0].trim();
  if (!cleanRef || /^(https?:|data:|blob:|mailto:|javascript:|\/\/)/i.test(cleanRef)) return null;
  const baseParts = baseDir ? baseDir.split('/').filter(Boolean) : [];
  const refParts = cleanRef.replace(/^\/+/, '').split('/');
  const stack = cleanRef.startsWith('/') ? [] : [...baseParts];
  for (const part of refParts) {
    if (!part || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

export async function createPackageFromZipBytes(zipBytes, options = {}) {
  const entries = parseZip(zipBytes);
  const fileEntries = entries.filter((e) => {
    if (e.isDirectory) return false;
    const p = String(e.name || '');
    if (p.startsWith('__MACOSX/') || p.split('/').some((seg) => seg.startsWith('._'))) return false;
    return true;
  });
  if (fileEntries.length === 0) {
    throw new Error('The selected .zip archive contains no readable files.');
  }

  // Detect common top-level wrapper folder (e.g. my-app/index.html -> strip "my-app/")
  const firstSegments = new Set(
    fileEntries.map((e) => {
      const idx = e.name.indexOf('/');
      return idx > 0 ? e.name.slice(0, idx + 1) : '';
    })
  );
  const commonPrefix = firstSegments.size === 1 ? [...firstSegments][0] : '';

  const textMap = new Map();
  const dataUrlMap = new Map();
  let manifestJson = null;

  for (const entry of fileEntries) {
    const rel = normalizeZipRelPath(entry.name, commonPrefix);
    const bytes = await extractZipEntry(entry);
    const lower = rel.toLowerCase();
    if (/\.(html?|css|js|mjs|json|txt|md|svg)$/i.test(lower)) {
      const text = bytesToVfsContent(bytes, 'text/plain', rel);
      textMap.set(rel, typeof text === 'string' ? text : '');
      if ((lower === 'manifest.json' || lower.endsWith('.aetherapp.json')) && !manifestJson) {
        try {
          manifestJson = JSON.parse(textMap.get(rel));
        } catch {}
      }
    } else {
      const ext = lower.split('.').pop() || '';
      const mimeMap = {
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        gif: 'image/gif',
      };
      if (mimeMap[ext] && bytes.length <= 150000) {
        let bin = '';
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bytes).toString('base64');
        dataUrlMap.set(rel, `data:${mimeMap[ext]};base64,${b64}`);
      }
    }
  }

  const htmlCandidates = [...textMap.keys()]
    .filter((k) => /\.html?$/i.test(k))
    .sort((a, b) => {
      if (a.toLowerCase() === 'index.html') return -1;
      if (b.toLowerCase() === 'index.html') return 1;
      return a.split('/').length - b.split('/').length;
    });

  if (htmlCandidates.length === 0) {
    throw new Error('ZIP archive must contain an index.html or .html entry file.');
  }

  const entryPath = htmlCandidates[0];
  const baseDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/')) : '';
  let compiledHtml = textMap.get(entryPath) || '';
  let combinedCss = '';
  let combinedJs = '';

  // Inline local <link rel="stylesheet" href="...">
  compiledHtml = compiledHtml.replace(/<link\b[^>]*rel=["']?stylesheet["']?[^>]*>/gi, (tag) => {
    const hrefMatch = tag.match(/href=["']([^"']+)["']/i);
    if (!hrefMatch) return tag;
    const resolved = resolveRelativePath(baseDir, hrefMatch[1]);
    if (resolved && textMap.has(resolved)) {
      const css = textMap.get(resolved);
      combinedCss += (combinedCss ? '\n' : '') + css;
      return `<style>/* ${resolved} */\n${css}</style>`;
    }
    return tag;
  });

  // Inline local <script src="..."></script>
  compiledHtml = compiledHtml.replace(/<script\b([^>]*)src=["']([^"']+)["']([^>]*)>\s*<\/script>/gi, (full, _a, src) => {
    const resolved = resolveRelativePath(baseDir, src);
    if (resolved && textMap.has(resolved)) {
      const js = textMap.get(resolved).replace(/<\/script/gi, '<\\/script');
      combinedJs += (combinedJs ? '\n' : '') + js;
      return `<script>/* ${resolved} */\n${js}<\/script>`;
    }
    return full;
  });

  // Inline small local images in src="..."
  for (const [imgPath, dataUrl] of dataUrlMap.entries()) {
    const escaped = imgPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    compiledHtml = compiledHtml.replace(new RegExp(`(src=["'])(\\.\\/)?${escaped}(["'])`, 'g'), `$1${dataUrl}$3`);
  }

  const explicitName = manifestJson?.name || options.name || undefined;
  const pkg = createPackageFromHtml(compiledHtml, {
    id: manifestJson?.id || options.id,
    name: explicitName,
    version: manifestJson?.version || options.version || '1.0.0',
    category: manifestJson?.category || options.category,
    iconKey: manifestJson?.iconKey || options.iconKey,
    description: manifestJson?.description || options.description,
    developer: manifestJson?.developer || options.developer,
    changelog: manifestJson?.changelog || `Packaged from .zip bundle (${entryPath}).`,
    publishMethod: 'zip_archive',
    sourceFilename: options.sourceFilename || entryPath,
    permissions: manifestJson?.permissions || ['storage.app', 'notifications'],
  });

  if (textMap.has(entryPath) && textMap.get(entryPath).length <= 200000) {
    pkg.files['index.html'] = textMap.get(entryPath);
  }
  if (combinedCss && combinedCss.length <= 100000) pkg.files['styles.css'] = combinedCss;
  if (combinedJs && combinedJs.length <= 150000) pkg.files['app.js'] = combinedJs;
  return pkg;
}

export function createPackageFromUrl(
  urlInput,
  {
    id,
    name,
    version = '1.0.0',
    category = 'Utilities',
    iconKey = 'worldclock',
    description,
    developer,
  } = {}
) {
  let cleanUrl = String(urlInput || '').trim();
  if (
    /^(?:javascript|data|vbscript|file|blob|about|mailto):/i.test(cleanUrl) ||
    (/^[a-z][a-z0-9+.-]*:\/\//i.test(cleanUrl) && !/^https?:\/\//i.test(cleanUrl))
  ) {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  if (!/^https?:\/\//i.test(cleanUrl)) {
    cleanUrl = `https://${cleanUrl}`;
  }
  let parsed;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    throw new Error('Please enter a valid http:// or https:// URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are supported.');
  }
  const host = parsed.hostname.replace(/^www\./i, '');
  const safeName = (name && name.trim().length >= 2 ? name.trim() : host).slice(0, 80);
  const esc = (s) => String(s).replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));

  // Generates a transparent web-app container that never lies if X-Frame-Options blocks embedding
  const html = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(safeName)}</title>
<style>
  *{box-sizing:border-box}
  body{margin:0;height:100vh;display:flex;flex-direction:column;font-family:system-ui,sans-serif;background:#0b1220;color:#f8fafc;}
  .bar{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:8px 12px;background:#111b2e;border-bottom:1px solid rgba(255,255,255,0.12);font-size:12px;}
  .url{flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#93c5fd;font-family:monospace;font-size:11.5px;}
  .btn{background:#0a84ff;color:#fff;border:none;border-radius:8px;padding:6px 12px;font-weight:600;cursor:pointer;text-decoration:none;font-size:12px;white-space:nowrap;}
  .stage{position:relative;flex:1;min-height:0;background:#fff;}
  iframe{width:100%;height:100%;border:none;background:#fff;}
  .note{padding:6px 12px;font-size:11px;color:#cbd5e1;background:#0f172a;border-top:1px solid rgba(255,255,255,0.08);}
</style>
</head>
<body>
  <div class="bar">
    <strong>${esc(safeName)}</strong>
    <span class="url">${esc(parsed.toString())}</span>
    <a class="btn" href="${esc(parsed.toString())}" target="_blank" rel="noopener noreferrer">Open in New Tab ↗</a>
  </div>
  <div class="stage">
    <iframe src="${esc(parsed.toString())}" referrerpolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"></iframe>
  </div>
  <div class="note">Some external websites disallow embedded frames via X-Frame-Options/CSP. Use <b>Open in New Tab ↗</b> if the page appears blank or refused to connect.</div>
</body>
</html>`;

  const pkg = createPackageFromHtml(html, {
    id: id || slugifyAppId(host, 'web'),
    name: safeName,
    version,
    category,
    iconKey,
    description: (description && description.trim()) || `Web App shortcut to ${parsed.toString()}`,
    developer,
    changelog: `Published Web URL wrapper for ${host}.`,
    publishMethod: 'url_wrapper',
    permissions: ['network.web'],
  });
  pkg.sourceUrl = parsed.toString();
  return pkg;
}

export function createPackageFromManifest(rawJsonOrObj) {
  const parsed = typeof rawJsonOrObj === 'string' ? JSON.parse(rawJsonOrObj) : structuredClone(rawJsonOrObj);
  const check = validateAetherPackage(parsed);
  if (!check.valid) {
    throw new Error(check.errors.join(' '));
  }
  const author = getCurrentAuthorInfo();
  const entryHtml =
    parsed.entry?.html ||
    compileFilesToHtml(parsed.files?.['index.html'] || '', parsed.files?.['styles.css'] || '', parsed.files?.['app.js'] || '');
  return {
    ...parsed,
    authorUid: parsed.authorUid || author.authorUid,
    authorName: parsed.authorName || parsed.developer || author.authorName,
    developer: parsed.developer || author.authorName,
    publishMethod: parsed.publishMethod || 'aetherapp_json',
    entry: { html: entryHtml },
    updatedAt: Date.now(),
  };
}

class CloudStoreService {
  constructor() {
    this._cloudApps = this._loadCachedCatalog();
    this._pendingRequests = new Map();
    this._bc = null;
    this._bridgeInitialized = false;
  }

  _loadCachedCatalog() {
    const arr = prefsStorage.get(SHARED_CATALOG_CACHE_KEY, []);
    return Array.isArray(arr) ? arr : [];
  }

  _saveCachedCatalog(list) {
    prefsStorage.set(SHARED_CATALOG_CACHE_KEY, list);
  }

  initBridge() {
    if (this._bridgeInitialized) return;
    this._bridgeInitialized = true;

    if (typeof window !== 'undefined') {
      window.__setZenithCloudStoreApps = (payload) => {
        this.ingestNativeCatalog(payload);
      };
      window.__onZenithStorePublishResult = (payload) => {
        this.resolveNativePublishResult(payload);
      };
    }

    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this._bc = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
        this._bc.addEventListener('message', (ev) => {
          if (ev.data?.type === 'catalog:sync' && Array.isArray(ev.data.apps)) {
            this.ingestNativeCatalog(ev.data.apps, { fromBroadcast: true });
          }
        });
        if (typeof this._bc.unref === 'function') {
          this._bc.unref();
        }
      } catch {}
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('storage', (ev) => {
        if (ev.key === SHARED_CATALOG_CACHE_KEY) {
          this.ingestNativeCatalog(this._loadCachedCatalog(), { fromBroadcast: true });
        }
      });
    }

    if (typeof window !== 'undefined' && typeof window.AetherNative?.getCloudStoreApps === 'function') {
      try {
        const initialRaw = window.AetherNative.getCloudStoreApps();
        if (initialRaw) {
          this.ingestNativeCatalog(initialRaw);
        }
      } catch {}
    }
  }

  isNativeCloudAvailable() {
    return typeof window !== 'undefined' && typeof window.AetherNative?.publishStoreApp === 'function';
  }

  isCloudSyncAvailable() {
    return this.isNativeCloudAvailable() || (webFirebase.isAvailable() && webFirebase.isSignedIn());
  }

  getCommunityCatalog() {
    return this._cloudApps.map((a) => ({ ...a }));
  }

  async ingestNativeCatalog(rawPayload, { fromBroadcast = false } = {}) {
    let list = rawPayload;
    if (typeof rawPayload === 'string') {
      try {
        list = JSON.parse(rawPayload);
      } catch {
        return;
      }
    }
    if (!Array.isArray(list)) return;

    const clean = list
      .filter((item) => item && typeof item === 'object' && (item.id || item.appId))
      .map((item) => ({
        ...item,
        id: item.id || item.appId,
        publishedToStore: true,
        isCloudCommunity: true,
      }));

    this._cloudApps = clean;
    if (!fromBroadcast) {
      this._saveCachedCatalog(clean);
    }

    await this._syncCloudCatalogToCustomAppsStore(clean);
    bus.emit('store:catalog-changed', { count: clean.length });
    bus.emit('apps:installed-changed');
  }

  async _syncCloudCatalogToCustomAppsStore(cloudList) {
    try {
      const existingCustom = await dbGetAll(STORES.CUSTOM_APPS);
      const cloudMap = new Map(cloudList.map((a) => [a.id, a]));
      for (const cloudPkg of cloudList) {
        const localPrev = existingCustom.find((c) => c.id === cloudPkg.id);
        if (!localPrev || (localPrev.updatedAt || 0) < (cloudPkg.updatedAt || 0) || localPrev.isCloudCommunity) {
          await dbPut(STORES.CUSTOM_APPS, cloudPkg);
        }
      }
      // Remove community apps that were unpublished remotely unless local draft overrides it
      for (const localRow of existingCustom) {
        if (localRow.isCloudCommunity && !cloudMap.has(localRow.id)) {
          await dbDelete(STORES.CUSTOM_APPS, localRow.id);
        }
      }
    } catch {}
  }

  resolveNativePublishResult(rawPayload) {
    let payload = rawPayload;
    if (typeof rawPayload === 'string') {
      try {
        payload = JSON.parse(rawPayload);
      } catch {
        return;
      }
    }
    const reqId = payload?.requestId;
    if (!reqId || !this._pendingRequests.has(reqId)) return;
    const { resolve, timer } = this._pendingRequests.get(reqId);
    clearTimeout(timer);
    this._pendingRequests.delete(reqId);
    resolve(payload);
  }

  resolveUniqueIdForUser(pkg) {
    const currentUid = sysState.googleAccount?.uid || '';
    const conflict = this._cloudApps.find((c) => c.id === pkg.id && c.authorUid && currentUid && c.authorUid !== currentUid);
    if (!conflict) return pkg.id;
    const suffix = currentUid.slice(0, 5).replace(/[^a-z0-9_-]/gi, '') || Date.now().toString(36).slice(-4);
    const stem = pkg.id.slice(0, Math.max(3, 40 - suffix.length));
    return `${stem}_${suffix}`;
  }

  async publishPackage(pkg, { installLocally = true } = {}) {
    const check = validateAetherPackage(pkg);
    if (!check.valid) {
      throw new Error(check.errors.join(' '));
    }

    const author = getCurrentAuthorInfo();
    const resolvedId = this.resolveUniqueIdForUser(pkg);
    const normalizedPkg = {
      ...structuredClone(pkg),
      id: resolvedId,
      authorUid: pkg.authorUid || author.authorUid,
      authorName: pkg.authorName || pkg.developer || author.authorName,
      developer: (pkg.developer && pkg.developer.trim()) || author.authorName,
      developerBio: pkg.developerBio || author.developerBio,
      publishMethod: PUBLISH_METHOD_META[pkg.publishMethod] ? pkg.publishMethod : 'creator_studio',
      publishedToStore: true,
      isCloudCommunity: true,
      updatedAt: Date.now(),
    };

    let syncedToCloud = false;
    if (this.isNativeCloudAvailable()) {
      const reqId = `pub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const nativeResult = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this._pendingRequests.delete(reqId);
          reject(new Error('Cloud App Store publish timed out. Please check your connection.'));
        }, 15000);
        this._pendingRequests.set(reqId, { resolve, reject, timer });
        try {
          window.AetherNative.publishStoreApp(JSON.stringify(normalizedPkg), reqId);
        } catch (err) {
          clearTimeout(timer);
          this._pendingRequests.delete(reqId);
          reject(err);
        }
      });

      if (!nativeResult?.ok) {
        throw new Error(nativeResult?.error || 'Failed to publish application to Cloud Firestore.');
      }
      if (nativeResult.appId) {
        normalizedPkg.id = nativeResult.appId;
      }
      syncedToCloud = true;
    } else if (webFirebase.isAvailable() && webFirebase.isSignedIn()) {
      const webRes = await webFirebase.publishStoreApp(normalizedPkg);
      if (webRes?.appId) {
        normalizedPkg.id = webRes.appId;
      }
      syncedToCloud = true;
    }

    // Update local IndexedDB cache + shared catalog immediately
    await dbPut(STORES.CUSTOM_APPS, normalizedPkg);
    const updatedCatalog = [normalizedPkg, ...this._cloudApps.filter((a) => a.id !== normalizedPkg.id)];
    this._cloudApps = updatedCatalog;
    this._saveCachedCatalog(updatedCatalog);

    if (installLocally) {
      await dbPut(STORES.APPS, {
        id: normalizedPkg.id,
        version: normalizedPkg.version || '1.0.0',
        installedAt: Date.now(),
        isCustom: true,
      });
    }

    try {
      this._bc?.postMessage({ type: 'catalog:sync', apps: updatedCatalog });
    } catch {}

    bus.emit('store:catalog-changed', { appId: normalizedPkg.id, action: 'publish' });
    bus.emit('apps:installed-changed');
    return {
      ok: true,
      pkg: normalizedPkg,
      syncedToCloud,
    };
  }

  async unpublishPackage(appId) {
    if (!appId) return { ok: false };
    if (typeof window !== 'undefined' && typeof window.AetherNative?.unpublishStoreApp === 'function') {
      const reqId = `unpub_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const nativeResult = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          this._pendingRequests.delete(reqId);
          reject(new Error('Cloud unpublish request timed out.'));
        }, 15000);
        this._pendingRequests.set(reqId, { resolve, reject, timer });
        try {
          window.AetherNative.unpublishStoreApp(appId, reqId);
        } catch (err) {
          clearTimeout(timer);
          this._pendingRequests.delete(reqId);
          reject(err);
        }
      });
      if (!nativeResult?.ok) {
        throw new Error(nativeResult?.error || 'Could not unpublish app.');
      }
    } else if (webFirebase.isAvailable() && webFirebase.isSignedIn()) {
      await webFirebase.unpublishStoreApp(appId);
    }

    const existing = (await dbGetAll(STORES.CUSTOM_APPS)).find((c) => c.id === appId);
    if (existing) {
      await dbPut(STORES.CUSTOM_APPS, { ...existing, publishedToStore: false, isCloudCommunity: false });
    }
    this._cloudApps = this._cloudApps.filter((a) => a.id !== appId);
    this._saveCachedCatalog(this._cloudApps);
    try {
      this._bc?.postMessage({ type: 'catalog:sync', apps: this._cloudApps });
    } catch {}

    bus.emit('store:catalog-changed', { appId, action: 'unpublish' });
    bus.emit('apps:installed-changed');
    return { ok: true, appId };
  }
}

export const cloudStore = new CloudStoreService();
