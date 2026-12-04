import test from 'node:test';
import assert from 'node:assert/strict';

// --- Lightweight In-Memory Browser Environment Mocks for Node 22 ---
const storeBacking = new Map(); // storeName -> Map(id -> record)

function makeFakeIndexedDB() {
  let installedVersion = 0;
  return {
    open(_name, version = 4) {
      const req = { onupgradeneeded: null, onsuccess: null, onerror: null, result: null };
      const db = {
        objectStoreNames: {
          contains: (n) => storeBacking.has(n),
        },
        createObjectStore(n) {
          if (!storeBacking.has(n)) storeBacking.set(n, new Map());
          return { createIndex() {} };
        },
        transaction(storeName) {
          if (!storeBacking.has(storeName)) storeBacking.set(storeName, new Map());
          const map = storeBacking.get(storeName);
          const tx = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            objectStore() {
              return {
                getAll() {
                  const r = { onsuccess: null, onerror: null, result: Array.from(map.values()).map((v) => structuredClone(v)) };
                  queueMicrotask(() => r.onsuccess?.({ target: r }));
                  return r;
                },
                get(key) {
                  const r = { onsuccess: null, onerror: null, result: map.has(key) ? structuredClone(map.get(key)) : undefined };
                  queueMicrotask(() => r.onsuccess?.({ target: r }));
                  return r;
                },
                put(val) {
                  map.set(val.id, structuredClone(val));
                  const r = { onsuccess: null, onerror: null, result: val.id };
                  queueMicrotask(() => {
                    r.onsuccess?.({ target: r });
                    tx.oncomplete?.();
                  });
                  return r;
                },
                delete(key) {
                  map.delete(key);
                  const r = { onsuccess: null, onerror: null, result: undefined };
                  queueMicrotask(() => {
                    r.onsuccess?.({ target: r });
                    tx.oncomplete?.();
                  });
                  return r;
                },
                clear() {
                  map.clear();
                  const r = { onsuccess: null, onerror: null, result: undefined };
                  queueMicrotask(() => {
                    r.onsuccess?.({ target: r });
                    tx.oncomplete?.();
                  });
                  return r;
                },
              };
            },
          };
          return tx;
        },
        close() {},
      };
      req.result = db;
      queueMicrotask(() => {
        if (installedVersion < version && typeof req.onupgradeneeded === 'function') {
          installedVersion = version;
          req.onupgradeneeded({ target: req });
        }
        req.onsuccess?.({ target: req });
      });
      return req;
    },
    deleteDatabase() {
      storeBacking.clear();
      const r = { onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => r.onsuccess?.());
      return r;
    },
  };
}

const lsBacking = new Map();
globalThis.localStorage = {
  get length() {
    return lsBacking.size;
  },
  key(i) {
    return Array.from(lsBacking.keys())[i] ?? null;
  },
  getItem(k) {
    return lsBacking.has(k) ? lsBacking.get(k) : null;
  },
  setItem(k, v) {
    lsBacking.set(String(k), String(v));
  },
  removeItem(k) {
    lsBacking.delete(String(k));
  },
  clear() {
    lsBacking.clear();
  },
};

globalThis.indexedDB = makeFakeIndexedDB();
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, hardwareConcurrency: 4 },
  configurable: true,
});
globalThis.window = {
  matchMedia: () => ({ matches: true, addEventListener() {} }),
  addEventListener() {},
  removeEventListener() {},
};
const styleProps = new Map();
const docAttrs = new Map();
globalThis.document = {
  documentElement: {
    dataset: {},
    style: {
      setProperty(k, v) {
        styleProps.set(k, v);
      },
      getPropertyValue(k) {
        return styleProps.get(k) || '';
      },
      removeProperty(k) {
        styleProps.delete(k);
      },
    },
    classList: { toggle() {}, add() {}, remove() {} },
    setAttribute(k, v) {
      docAttrs.set(String(k), String(v));
    },
    getAttribute: (k) => docAttrs.get(String(k)) ?? null,
  },
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  removeEventListener() {},
};

// Dynamic imports after environment mocks are installed
const { services, SERVICE_STATUS } = await import('../js/core/services.js');
const { bus, OS_EVENTS } = await import('../js/core/events.js');
const { permissions, TRUST_TIERS } = await import('../js/core/permissions.js');
const {
  createAppStorage,
  STORES,
  dbPut,
  dbGet,
  dbGetAll,
  getDiagnosticEvents,
  createRestorePoint,
  listRestorePoints,
  previewRestorePoint,
  restoreFromRestorePoint,
  deleteRestorePoint,
  validateRestorePoint,
  probeStorageCapabilities,
  BACKUP_CATEGORIES,
  exportFullBackup,
  importBackupCategories,
} = await import('../js/core/storage.js');
const { logActivity, getTimelineEntries, deleteTimelineEntry } = await import('../js/core/timeline.js');
const { runtime, APP_LIFECYCLE, validateAppManifest, normalizeAppManifest } = await import('../js/core/runtime.js');
const { vfs, ROOT_IDS, ensureSeededFS } = await import('../js/core/fs.js');
const { runPlatformMigrations } = await import('../js/core/migrations.js');
const {
  sysState,
  resolveEffectiveTheme,
  normalizeFocusProfile,
  formatFocusRemaining,
  PREFS_SNAPSHOT_FORMAT,
  buildPortablePrefsSnapshot,
  validatePortablePrefsSnapshot,
  LANGUAGE_CATALOG,
  getRegionalDefaults,
  CONTROL_CENTER_MODULE_DEFS,
} = await import('../js/core/state.js');
const { searchSystemIndex, parseSearchIntent } = await import('../js/core/search-index.js');
const { SETTINGS_CATEGORIES, searchSettingsIndex } = await import('../js/core/settings-catalog.js');
const { classifyQuickLookKind } = await import('../js/core/quicklook.js');
const { captureClipboardText, readFromSystemClipboard } = await import('../js/core/clipboard.js');
const { DEFAULT_SHORTCUTS } = await import('../js/core/shortcuts-registry.js');
const {
  wm,
  WORKSPACE_PRESETS,
  sanitizeStageGroupName,
  sanitizeSessionContext,
  validateSessionRecord,
  inspectRawSessionJson,
  buildWorkspaceLayoutSnapshot,
  validateWorkspaceLayout,
} = await import('../js/wm/window-manager.js');
const { validateAetherPackage, buildVisualStudioPackageHtml } = await import('../js/apps/creator-hub.js');
const { validateSyntaxStatic, bundleProjectHtml, detectCodeLanguage } = await import('../js/apps/code-editor.js');
const {
  TRIGGER_TYPES,
  CONDITION_TYPES,
  SENSITIVE_ACTION_TYPES,
  getSensitiveWorkflowSteps,
  evaluateWorkflowCondition,
  doesTriggerMatch,
  executeWorkflow,
} = await import('../js/apps/shortcuts.js');
const {
  cloudStore,
  createPackageFromHtml,
  createPackageFromZipBytes,
  createPackageFromUrl,
  createPackageFromManifest,
} = await import('../js/core/cloud-store.js');
const { createZip, parseZip, extractZipEntry, crc32 } = await import('../js/core/zip.js');
const { normalizeBrowserInput, isKnownFrameBlockedUrl, extractSearchQueryFromUrl } = await import('../js/apps/browser.js');
const { CORE_APPS, OPTIONAL_APPS } = await import('../js/apps/registry.js');
const { APP_ICONS } = await import('../js/core/icons.js');
const { APP_CONNECTIONS } = await import('../js/core/interconnect.js');
const { applyActiveExtensions } = await import('../js/core/extensions.js');
const { ALL_PUBLISH_PATHWAYS } = await import('../js/core/app-publisher.js');
const { normalizeZenithHandle, sanitizeZenithCandidate, formatZenithAddress } = await import('../js/core/cloud-transport.js');
const { evaluateSheetFormula } = await import('../js/apps/office-apps.js');
const {
  createVaultWithPassphrase,
  unwrapVaultWithPassphrase,
  resetPassphraseWithRecoveryKey,
  encryptEntryWithDek,
  decryptEntryWithDek,
  getEncryptedVaultExport,
  applySyncedVaultSnapshot,
} = await import('../js/apps/passwords.js');
const { generateQrMatrix, renderQrSvg } = await import('../js/core/qr.js');
const { syncEngine } = await import('../js/core/sync-engine.js');
const {
  SHARE_CHUNK_SIZE,
  ShareEngine,
  formatShareStatus,
  mapCloudShareStatus,
  splitBytesIntoChunks,
  concatByteChunks,
  sha256BytesHex,
  deriveRelaySessionKey,
  encryptRelayChunkBytes,
  decryptRelayChunkBytes,
  parseSharePairingInput,
} = await import('../js/core/share-engine.js');
const {
  WELCOME_GREETINGS,
  getGreetingTypographyProfile,
  shouldUseReducedWelcomeMotion,
  renderGreetingMarkup,
  createWelcomeGreetingController,
} = await import('../js/shell/welcome-greetings.js');
const {
  SYSTEM_CONTROL_DEFS,
  formatTransportLabel,
  getSystemCapabilities,
  readSystemHardwareStatus,
  openNativeDeviceSettings,
  requestWebBluetoothDevice,
  applySystemControlAction,
} = await import('../js/core/system-controls.js');
const { liveActivities, LiveActivityManager } = await import('../js/core/live-activities.js');
const { summarizeTextExtractive, draftAutomationFromGoal, runAssistantQuery } = await import('../js/apps/assistant.js');
const {
  ENVIRONMENT_PRESETS,
  ENVIRONMENT_SNAPSHOT_FORMAT,
  applyDesktopEnvironment,
  saveCustomEnvironment,
  listCustomEnvironments,
  deleteCustomEnvironment,
  exportEnvironmentJson,
  importEnvironmentJson,
} = await import('../js/core/environments.js');
const {
  UNIVERSAL_PACKAGE_FORMAT,
  exportUniversalPackage,
  validateUniversalPackage,
  importUniversalPackage,
} = await import('../js/core/universal-package.js');
const {
  isValidAdSensePublisherId,
  isValidAdSenseSlotId,
  shouldLoadWebAds,
  getWebPublishingStatus,
} = await import('../js/core/web-ads.js');
const {
  SIRI_API_KEY_STORAGE,
  SIRI_MODELS,
  parseSavedApiKeyInput,
  getSiriApiKey,
  setSiriApiKey,
  resolveSiriTransport,
  sanitizeSiriHistory,
  pickBestWebGeminiModel,
  extractGeminiRestText,
  callGeminiWebRest,
  formatSiriMarkdown,
} = await import('../js/apps/siri.js');
const nodeFs = await import('node:fs');
const nodePath = await import('node:path');

// --- 1. Service Registry Tests ---
test('ServiceRegistry resolves dependency order, blocks failing essential dependents, skips optionals in Safe Mode, and restarts services', async () => {
  services.clearForTest();
  const initOrder = [];

  services.register({
    id: 'base',
    name: 'Base',
    essential: true,
    dependencies: [],
    init: () => {
      initOrder.push('base');
      return { ready: true };
    },
  });
  services.register({
    id: 'mid',
    name: 'Mid',
    essential: true,
    dependencies: ['base'],
    init: () => {
      initOrder.push('mid');
      return { ok: true };
    },
  });
  services.register({
    id: 'optional_ext',
    name: 'Optional Ext',
    essential: false,
    dependencies: ['mid'],
    init: () => {
      initOrder.push('optional_ext');
      throw new Error('non-fatal boom');
    },
  });

  const normalReport = await services.initAll({ safeMode: false });
  assert.deepEqual(initOrder, ['base', 'mid', 'optional_ext']);
  assert.equal(normalReport.ok, true); // non-essential failure does not fail essential boot
  assert.equal(services.has('base'), true);
  assert.equal(services.has('mid'), true);
  assert.equal(services.has('optional_ext'), false);

  // Safe mode skips non-essential services cleanly
  initOrder.length = 0;
  const safeReport = await services.initAll({ safeMode: true });
  assert.deepEqual(initOrder, ['base', 'mid']);
  assert.equal(safeReport.ok, true);
  const optStatus = services.list().find((s) => s.id === 'optional_ext').status;
  assert.equal(optStatus, SERVICE_STATUS.STOPPED);

  // Circular dependency detection
  services.clearForTest();
  services.register({ id: 'svc_a', dependencies: ['svc_b'] });
  services.register({ id: 'svc_b', dependencies: ['svc_a'] });
  assert.throws(() => services.resolveInitOrder(), /Circular service dependency/);

  // Blocking essential dependents when dependency fails
  services.clearForTest();
  services.register({
    id: 'core_fail',
    essential: true,
    dependencies: [],
    init: () => {
      throw new Error('disk init failed');
    },
  });
  services.register({
    id: 'core_child',
    essential: true,
    dependencies: ['core_fail'],
    init: () => ({}),
  });
  const failReport = await services.initAll({ safeMode: false });
  assert.equal(failReport.ok, false);
  const child = services.list().find((s) => s.id === 'core_child');
  assert.equal(child.status, SERVICE_STATUS.FAILED);
  assert.match(child.lastError, /Blocked by failed dependency/);

  // Restart service
  let shouldPass = false;
  services.clearForTest();
  services.register({
    id: 'flaky',
    essential: false,
    init: () => {
      if (!shouldPass) throw new Error('first fail');
      return { recovered: true };
    },
  });
  await services.initAll();
  assert.equal(services.has('flaky'), false);
  shouldPass = true;
  const res = await services.restart('flaky');
  assert.equal(res.status, SERVICE_STATUS.RUNNING);
  assert.equal(services.get('flaky').recovered, true);
});

// --- 2. EventBus Architecture Tests ---
test('EventBus enforces structured envelopes, loop guard, sensitive channels, and cleanupAll', () => {
  const seen = [];
  const off = bus.on(OS_EVENTS.SETTINGS_CHANGED, (payload, env) => {
    seen.push({ payload, env });
  });
  bus.emit(OS_EVENTS.SETTINGS_CHANGED, { key: 'theme', value: 'dark' }, { source: 'test' });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].payload.key, 'theme');
  assert.equal(seen[0].env.name, OS_EVENTS.SETTINGS_CHANGED);
  assert.equal(seen[0].env.source, 'test');
  off();

  // Loop protection stops runaway mutual event emission
  let count = 0;
  const offLoop = bus.on('loop:a', () => {
    count += 1;
    bus.emit('loop:a', { count });
  });
  bus.emit('loop:a', { count: 0 });
  offLoop();
  assert.ok(count <= 13 && count >= 1, `Expected bounded recursion depth, got ${count}`);

  // Scoped subscriber cannot subscribe to sensitive auth:* without capability
  const restricted = bus.forSource('thirdparty_widget', { canSubscribeSensitive: () => false });
  assert.throws(() => restricted.on('auth:token', () => {}), /Permission denied:.*sensitive event/);

  // Cleanup removes scoped listeners
  let pinged = 0;
  const scoped = bus.forSource('sample_app', { canSubscribeSensitive: false });
  scoped.on('sample:ping', () => {
    pinged += 1;
  });
  bus.emit('sample:ping', {});
  scoped.cleanupAll();
  bus.emit('sample:ping', {});
  assert.equal(pinged, 1);
});

// --- 3. Application Runtime & Crash Isolation Tests ---
test('Runtime validates manifests, prevents duplicates, tracks lifecycle transitions, isolates crashes, and enforces window ownership', async () => {
  const bad = validateAppManifest({ id: 'x', name: 'A' });
  assert.equal(bad.valid, false);
  assert.ok(bad.errors.length >= 2);

  const future = validateAppManifest({
    id: 'future_app',
    name: 'Future App',
    version: '1.0.0',
    minPlatformVersion: '99.0.0',
    entry: { mount: () => {} },
  });
  assert.equal(future.valid, false);
  assert.match(future.errors[0], /Requires platform 99\.0\.0/);

  const goodManifest = normalizeAppManifest({
    id: 'test_notepad',
    name: 'Test Notepad',
    version: '1.2.0',
    trustTier: TRUST_TIERS.BUILTIN,
    permissions: ['storage.app'],
    mount: () => {},
  });
  runtime.registerApp(goodManifest, { replace: true });
  assert.throws(() => runtime.registerApp(goodManifest, { replace: false }), /Conflicting duplicate/);

  // Lifecycle state transitions & resource cleanup
  const fakeWin = {
    id: 'win_1',
    appId: 'test_notepad',
    title: 'Test Notepad',
    bounds: { left: 10, top: 10, width: 400, height: 300 },
    space: 1,
    minimized: false,
    maximized: false,
    fullscreen: false,
    contentEl: { innerHTML: '', querySelector: () => null },
    setTitle(t) {
      this.title = t;
    },
  };
  const rec = runtime.createInstanceRecord(goodManifest, fakeWin);
  assert.equal(rec.state, APP_LIFECYCLE.LAUNCHING);
  runtime.markRunning(rec.instanceId);
  assert.equal(rec.state, APP_LIFECYCLE.RUNNING);

  let cleaned = false;
  rec.ctx.addCleanup(() => {
    cleaned = true;
  });
  const suspRes = await runtime.suspendInstance(rec.instanceId);
  assert.equal(suspRes.ok, true);
  assert.equal(rec.state, APP_LIFECYCLE.SUSPENDED);
  const resRes = await runtime.resumeInstance(rec.instanceId);
  assert.equal(resRes.ok, true);
  assert.equal(rec.state, APP_LIFECYCLE.RUNNING);

  // Non-core app cannot close an unrelated window ID
  assert.throws(() => rec.ctx.api.window.close('win_other_999'), /Ownership denied/);

  // Unpermitted fs.write fails permission enforcement (without prompt)
  await permissions.init();
  await permissions.revoke('test_notepad', 'fs.write');
  await assert.rejects(
    async () => rec.ctx.api.fs.createFile(ROOT_IDS.DOCUMENTS, 'secret.txt', 'data'),
    /Permission denied: "test_notepad" lacks "fs\.write"/
  );

  // Crash isolation preserves draft & cleans up without throwing out
  rec.ctx.setRecoveryDraft('unsaved draft text');
  const failRec = runtime.handleFailure(rec.instanceId, new Error('Simulated render crash'));
  assert.equal(rec.state, APP_LIFECYCLE.FAILED);
  assert.equal(cleaned, true);
  assert.match(failRec.message, /Simulated render crash/);
  assert.match(fakeWin.contentEl.innerHTML, /Preserved Unsaved Draft/);

  runtime.closeInstance(rec.instanceId);
  assert.equal(runtime.getRunningInstances('test_notepad').length, 0);
});

// --- 4. Storage Namespace Isolation & Safe Migration Tests ---
test('AppStorage isolates keys per app and preserves original record if schema migration fails', async () => {
  const appA = createAppStorage('alpha_app', 1);
  const appB = createAppStorage('beta_app', 1);
  await appA.set('prefs', { count: 10 });
  await appB.set('prefs', { count: 99 });

  assert.deepEqual(await appA.get('prefs'), { count: 10 });
  assert.deepEqual(await appB.get('prefs'), { count: 99 });
  assert.equal((await appA.exportNamespace()).appId, 'alpha_app');

  // Failing migration must preserve original data
  const appAv2 = createAppStorage('alpha_app', 2);
  const failMig = await appAv2.migrate('prefs', 2, async () => {
    throw new Error('corrupted transform');
  });
  assert.equal(failMig.migrated, false);
  assert.equal(failMig.preservedOriginal, true);
  assert.deepEqual(await appA.get('prefs'), { count: 10 });

  // Passing migration updates schemaVersion & value cleanly
  const okMig = await appAv2.migrate(
    'prefs',
    2,
    async (oldVal) => ({ ...oldVal, upgraded: true }),
    (v) => v && v.upgraded === true
  );
  assert.equal(okMig.migrated, true);
  assert.deepEqual(await appA.get('prefs'), { count: 10, upgraded: true });
});

// --- 5. Virtual Filesystem Operations & Version History Tests ---
test('VFS supports create, update with version snapshots, restore, rename, move, copy, Trash, and Open With options', async () => {
  await ensureSeededFS();
  const folder = await vfs.createFolder(ROOT_IDS.DOCUMENTS, 'Engineering');
  const file = await vfs.createFile(folder.id, 'spec.md', 'v1 content', 'text/markdown');
  assert.equal(file.ext, 'md');
  assert.equal(file.storageLocation, 'indexeddb://aetheros_db/fs_nodes');

  await vfs.updateFile(file.id, { content: 'v2 updated' });
  const afterUpdate = await vfs.getNode(file.id);
  assert.equal(afterUpdate.content, 'v2 updated');
  assert.equal(afterUpdate.versions.length, 1);
  assert.equal(afterUpdate.versions[0].content, 'v1 content');

  const restoredVer = await vfs.restoreFileVersion(file.id, 0);
  assert.equal(restoredVer.content, 'v1 content');

  const renamed = await vfs.rename(file.id, 'architecture.md');
  assert.equal(renamed.name, 'architecture.md');

  const copied = await vfs.copy(renamed.id, ROOT_IDS.PROJECTS);
  assert.ok(copied && copied.id !== renamed.id);
  assert.equal(copied.content, 'v1 content');

  const moved = await vfs.move(renamed.id, ROOT_IDS.DOCUMENTS);
  assert.equal(moved.parentId, ROOT_IDS.DOCUMENTS);
  assert.equal(moved.content, 'v1 content');

  // Trash & restore
  assert.equal(await vfs.deleteNode(moved.id, false), true);
  const inTrash = await vfs.getNode(moved.id);
  assert.equal(inTrash.parentId, ROOT_IDS.TRASH);
  const restored = await vfs.restoreFromTrash(moved.id);
  assert.equal(restored.parentId, ROOT_IDS.DOCUMENTS);

  // Open With routing includes compatible apps
  const openOpts = vfs.getOpenWithOptions(restored).map((o) => o.appId);
  assert.ok(openOpts.includes('preview'));
  assert.ok(openOpts.includes('writer'));
});

// --- 6. Platform Migrations Test ---
test('Platform migration upgrades v1 FS nodes without deleting existing files', async () => {
  await ensureSeededFS();
  localStorage.removeItem('aether_platform_schema_v1');
  await dbPut(STORES.FS, {
    id: 'legacy_note_1',
    parentId: ROOT_IDS.DOCUMENTS,
    name: 'legacy.txt',
    type: 'file',
    content: 'keep me safe',
    createdAt: 1000,
    updatedAt: 1000,
  });

  const migRes = await runPlatformMigrations({ fsRootIds: ROOT_IDS });
  assert.equal(migRes.ok, true);
  assert.equal(migRes.migrated, true);
  const preserved = await vfs.getNode('legacy_note_1');
  assert.equal(preserved.content, 'keep me safe');
  assert.equal(preserved.ext, 'txt');
  assert.ok(Array.isArray(preserved.versions));
});

// --- 7. Search Index Privacy & Trash Exclusion Tests ---
test('Search Index excludes Trashed items/descendants, indexes Bookmarks, and respects Timeline privacy setting', async () => {
  await ensureSeededFS();
  const trashedDir = await vfs.createFolder(ROOT_IDS.DOCUMENTS, 'OldTrashFolder');
  await vfs.createFile(trashedDir.id, 'secret-trash-keyword.txt', 'hidden inside trashed folder');
  await vfs.deleteNode(trashedDir.id, false); // Move folder to Trash

  await dbPut(STORES.BOOKMARKS, {
    id: 'bm_test_1',
    title: 'Cloudflare Docs Portal',
    url: 'https://developers.cloudflare.com',
    folder: 'Dev',
  });

  const qTrash = await searchSystemIndex('secret-trash-keyword');
  const fileGroup = qTrash.find((g) => g.category === 'Files & Contents');
  assert.equal(fileGroup, undefined);

  const qBm = await searchSystemIndex('cloudflare');
  const bmGroup = qBm.find((g) => g.category === 'Browser Bookmarks');
  assert.ok(bmGroup && bmGroup.items.some((i) => i.title.includes('Cloudflare')));

  // Privacy guard: activityTimelineEnabled = false suppresses Recent Files & Timeline results
  sysState.prefs.activityTimelineEnabled = false;
  const emptyRes = await searchSystemIndex('');
  assert.equal(emptyRes.some((g) => g.category === 'Recent Files'), false);
  sysState.prefs.activityTimelineEnabled = true;
});

// --- 8. Package Manifest Validator Tests ---
test('validateAetherPackage strictly validates Developer Platform packages without eval', () => {
  const validPkg = {
    id: 'zen_timer_pro',
    name: 'Zen Timer Pro',
    version: '1.0.0',
    category: 'Utilities',
    description: 'Clean productivity timer.',
    permissions: ['storage.app', 'notifications'],
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
    entry: { html: '<!DOCTYPE html><html><body><h1>Hi</h1></body></html>' },
  };
  assert.equal(validateAetherPackage(validPkg).valid, true);

  const badId = validateAetherPackage({ ...validPkg, id: 'bad id with spaces!' });
  assert.equal(badId.valid, false);

  const incompatible = validateAetherPackage({
    ...validPkg,
    compatibility: { minAetherOS: '99.0.0' },
  });
  assert.equal(incompatible.valid, false);
});

// --- 9. Pure-JS ZIP Archive Reader & Writer Tests ---
test('Pure-JS ZIP utility creates, parses, extracts, and verifies CRC-32 across nested UTF-8 files', async () => {
  const payloadText = 'Zenith OS ZIP Roundtrip — '.repeat(20);
  const jsonText = JSON.stringify({ hello: 'world', count: 42 });
  const zipBytes = await createZip([
    { name: 'docs/readme.txt', data: payloadText },
    { name: 'config/meta.json', data: jsonText },
  ]);

  assert.equal(zipBytes[0], 0x50); // 'P'
  assert.equal(zipBytes[1], 0x4b); // 'K'

  const entries = parseZip(zipBytes);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].name, 'docs/readme.txt');
  assert.equal(entries[1].name, 'config/meta.json');

  const out1 = new TextDecoder().decode(await extractZipEntry(entries[0]));
  const out2 = new TextDecoder().decode(await extractZipEntry(entries[1]));
  assert.equal(out1, payloadText);
  assert.equal(out2, jsonText);
  assert.equal(entries[0].crc32, crc32(new TextEncoder().encode(payloadText)));
});

// --- 10. Default Application Per Extension & ZIP Routing Tests ---
test('VFS resolves .zip archives and respects defaultAppsByExt preference overrides', async () => {
  await ensureSeededFS();
  const zipNode = await vfs.createFile(ROOT_IDS.DOCUMENTS, 'bundle.zip', 'data:application/zip;base64,UEsFBgAAAAAAAAAAAAAAAAAAAAAAAA==', 'application/zip');
  const zipOpts = vfs.getOpenWithOptions(zipNode);
  assert.equal(zipOpts[0].appId, 'archive');
  assert.equal(vfs.getDefaultAppForNode(zipNode).appId, 'archive');

  const mdNode = await vfs.createFile(ROOT_IDS.DOCUMENTS, 'guide.md', '# Guide', 'text/markdown');
  const prevDefaults = { ...(sysState.prefs.defaultAppsByExt || {}) };
  sysState.prefs.defaultAppsByExt = { ...prevDefaults, md: 'code' };
  const overridden = vfs.getOpenWithOptions(mdNode);
  assert.equal(overridden[0].appId, 'code');
  assert.equal(vfs.getDefaultAppForNode(mdNode).appId, 'code');
  sysState.prefs.defaultAppsByExt = prevDefaults;
});

// --- 11. Browser URL Normalization & Frame-Block Detection Tests ---
test('Browser normalizes domains, rejects unsafe schemes, extracts search queries, and detects X-Frame-Options hosts', () => {
  assert.equal(normalizeBrowserInput('example.org/docs'), 'https://example.org/docs');
  assert.equal(normalizeBrowserInput('localhost:8080/test'), 'http://localhost:8080/test');
  assert.ok(normalizeBrowserInput('javascript:alert(1)').error);
  const searchUrl = normalizeBrowserInput('zenith window snapping');
  assert.equal(extractSearchQueryFromUrl(searchUrl), 'zenith window snapping');
  assert.equal(isKnownFrameBlockedUrl('https://github.com/openai'), true);
  assert.equal(isKnownFrameBlockedUrl('https://en.wikipedia.org/wiki/Desktop'), false);
});

// --- 12. Registry & EventBus History Inspector Tests ---
test('Registry includes Help Center and Archive Utility and EventBus tracks recent telemetry history', () => {
  const ids = new Set(CORE_APPS.map((a) => a.id));
  assert.ok(ids.has('help'));
  assert.ok(ids.has('archive'));

  bus.emit('devtools:probe', { ok: true }, { source: 'unit-test' });
  const hist = bus.getEventHistory(10);
  assert.ok(hist.some((ev) => ev.name === 'devtools:probe' && ev.source === 'unit-test'));
});

// --- 13. Cloud App Store & Multi-Pathway Publishing Tests ---
test('Multi-pathway package builders parse HTML metadata, unpack & inline ZIP bundles, and wrap Web URLs cleanly', async () => {
  const htmlDoc = `<!DOCTYPE html><html><head><title>Retro Arcade</title><meta name="description" content="Fun retro mini game"></head><body><canvas></canvas></body></html>`;
  const htmlPkg = createPackageFromHtml(htmlDoc, { publishMethod: 'html_upload' });
  assert.equal(htmlPkg.name, 'Retro Arcade');
  assert.equal(htmlPkg.description, 'Fun retro mini game');
  assert.equal(htmlPkg.category, 'Entertainment');
  assert.equal(validateAetherPackage(htmlPkg).valid, true);

  const zipBytes = await createZip([
    {
      name: 'my-bundle/index.html',
      data: '<!DOCTYPE html><html><head><title>Zip Calc</title><link rel="stylesheet" href="css/app.css"></head><body><h1>42</h1><script src="js/main.js"></script></body></html>',
    },
    { name: 'my-bundle/css/app.css', data: 'body{background:#000;}' },
    { name: 'my-bundle/js/main.js', data: 'console.log("zip boot");' },
  ]);
  const zipPkg = await createPackageFromZipBytes(zipBytes, { sourceFilename: 'zip-calc.zip' });
  assert.equal(zipPkg.name, 'Zip Calc');
  assert.equal(zipPkg.publishMethod, 'zip_archive');
  assert.ok(zipPkg.entry.html.includes('body{background:#000;}'));
  assert.ok(zipPkg.entry.html.includes('console.log("zip boot");'));
  assert.equal(validateAetherPackage(zipPkg).valid, true);

  const urlPkg = createPackageFromUrl('zenith.example.org/tools', { name: 'Zenith Tools' });
  assert.equal(urlPkg.publishMethod, 'url_wrapper');
  assert.equal(urlPkg.sourceUrl, 'https://zenith.example.org/tools');
  assert.ok(urlPkg.entry.html.includes('Open in New Tab'));
  assert.equal(validateAetherPackage(urlPkg).valid, true);

  assert.throws(() => createPackageFromUrl('javascript:alert(1)'), /Only http:\/\/ and https:\/\/ URLs/);

  const manifestPkg = createPackageFromManifest({
    id: 'manifest_demo_tool',
    name: 'Manifest Tool',
    version: '1.2.0',
    category: 'Utilities',
    description: 'Imported manifest bundle',
    compatibility: { minAetherOS: '27.0', platforms: ['Desktop'] },
    entry: { html: '<!DOCTYPE html><html><body><h1>OK</h1></body></html>' },
  });
  assert.equal(manifestPkg.id, 'manifest_demo_tool');
  assert.equal(manifestPkg.publishMethod, 'aetherapp_json');
});

test('CloudStore syncs published HTML apps globally via native bridge and disambiguates cross-user ID collisions', async () => {
  sysState.setGoogleAccount({ signedIn: true, uid: 'creator_alice', displayName: 'Alice' });
  cloudStore.initBridge();

  // Simulate receiving Bob's published app from Firestore
  await window.__setZenithCloudStoreApps([
    {
      id: 'shared_notes_widget',
      authorUid: 'creator_bob',
      authorName: 'Bob',
      name: 'Bob Shared Notes',
      version: '1.0.0',
      category: 'Productivity',
      iconKey: 'textedit',
      description: 'Published by Bob to Cloud Firestore.',
      developer: 'Bob Studio',
      publishMethod: 'html_upload',
      permissions: ['storage.app'],
      compatibility: { minAetherOS: '27.0', platforms: ['Desktop', 'Android'] },
      entry: { html: '<!DOCTYPE html><html><body><h1>Bob App</h1></body></html>' },
      updatedAt: Date.now() - 1000,
    },
  ]);

  const community = cloudStore.getCommunityCatalog();
  assert.ok(community.some((a) => a.id === 'shared_notes_widget' && a.authorName === 'Bob'));

  // Mock AetherNative Cloud Store publisher
  const publishedPayloads = [];
  globalThis.window.AetherNative = {
    publishStoreApp(packageJson, requestId) {
      const parsed = JSON.parse(packageJson);
      publishedPayloads.push(parsed);
      queueMicrotask(() => {
        window.__onZenithStorePublishResult({ requestId, ok: true, appId: parsed.id });
      });
    },
    getCloudStoreApps: () => JSON.stringify(cloudStore.getCommunityCatalog()),
  };

  // Alice tries to publish with Bob's existing appId -> auto-disambiguates cleanly
  const aliceAttempt = createPackageFromHtml('<h1>Alice HTML</h1>', {
    id: 'shared_notes_widget',
    name: 'Alice Notes',
    publishMethod: 'paste_html',
  });
  const res = await cloudStore.publishPackage(aliceAttempt, { installLocally: true });
  assert.equal(res.ok, true);
  assert.equal(res.syncedToCloud, true);
  assert.notEqual(res.pkg.id, 'shared_notes_widget');
  assert.equal(publishedPayloads.length, 1);
  assert.equal(publishedPayloads[0].authorUid, 'creator_alice');

  const storedPkgs = await dbGetAll(STORES.CUSTOM_APPS);
  assert.ok(storedPkgs.some((p) => p.id === res.pkg.id && p.isCloudCommunity === true));
  delete globalThis.window.AetherNative;
});

test('Standalone HTTPS web origin exposes Google Sign-In options without Android AetherNative bridge', async () => {
  delete globalThis.window.AetherNative;
  globalThis.window.location = { protocol: 'https:', hostname: 'aetheros-27.pages.dev' };
  assert.equal(sysState.canUseGoogleAuth(), true);
  delete globalThis.window.location;
  assert.equal(sysState.canUseGoogleAuth(), false);
});

// --- 14. Passwords Vault v2 (DEK + Recovery Key + Zero-Plaintext Sync) Tests ---
test('Passwords Vault v2 wraps DEK with Passphrase & Recovery Key, resets passphrase preserving entries, and exports ciphertext only', async () => {
  const { meta, dekBytes, recoveryKey } = await createVaultWithPassphrase('MasterPass#2026');
  assert.ok(recoveryKey.startsWith('ZVAULT-'));
  assert.equal(meta.keyVersion, 2);

  const unwrapped = await unwrapVaultWithPassphrase('MasterPass#2026', meta);
  assert.deepEqual(unwrapped, dekBytes);

  const secretPayload = {
    title: 'GitHub Enterprise',
    username: 'alice@zenith.dev',
    password: 'S3cur3!Vault#Password',
    url: 'https://github.com',
    notes: '2FA hardware token active',
  };
  const encRec = await encryptEntryWithDek(dekBytes, secretPayload);
  await dbPut(STORES.VAULT, { id: 'vault_item_1', ...encRec, updatedAt: Date.now() });

  // Reset master passphrase using recovery key without changing underlying DEK
  const resetRes = await resetPassphraseWithRecoveryKey(recoveryKey, 'RotatedPass!999', meta);
  const rotatedDek = await unwrapVaultWithPassphrase('RotatedPass!999', resetRes.meta);
  assert.deepEqual(rotatedDek, dekBytes);

  const decryptedAfterReset = await decryptEntryWithDek(rotatedDek, encRec);
  assert.equal(decryptedAfterReset.password, 'S3cur3!Vault#Password');
  assert.equal(decryptedAfterReset.notes, '2FA hardware token active');

  // Verify encrypted sync export contains zero plaintext credentials, DEKs, or passphrases
  const exported = await getEncryptedVaultExport();
  const exportJson = JSON.stringify(exported);
  assert.equal(exportJson.includes('S3cur3!Vault#Password'), false);
  assert.equal(exportJson.includes('RotatedPass!999'), false);
  assert.equal(exportJson.includes('alice@zenith.dev'), false);
  assert.equal(exported.entries.length, 1);

  // Applying synced snapshot on another device preserves ciphertext cleanly
  await dbPut(STORES.VAULT, { id: 'vault_item_1', ...encRec, deleted: false, clientUpdatedAt: Date.now() + 5000 });
  const freshExport = await getEncryptedVaultExport();
  await applySyncedVaultSnapshot({ vaultMeta: freshExport.meta, vaultEntries: freshExport.entries });
  const stored = await dbGet(STORES.VAULT, 'vault_item_1');
  assert.ok(stored && stored.cipher);
});

// --- 15. Zenith Sync Conflict Detection, Selective Sync & Restore Tests ---
test('SyncEngine detects three-way conflicts, preserves both copies on conflict resolution, and excludes TEMP/disabled scopes', async () => {
  await ensureSeededFS();
  await dbPut(STORES.TEMP, { id: 'tmp_sync_ignore', data: 'scratch' });
  syncEngine.config.selectiveSync.includeBrowserHistory = false;
  await dbPut(STORES.HISTORY, { id: 'hist_private_1', url: 'https://example.org', title: 'Private', visitedAt: Date.now() });

  const localSnaps = await syncEngine.buildLocalSnapshots();
  assert.equal(localSnaps['browserData:main'].payload.history, null);

  // Set shared baseline hash for 'notesCalendar:main'
  const baseObj = { notes: [{ id: 'n1', title: 'Base' }], calendar: [], reminders: [], contacts: [], stickyNotes: [] };
  const pushCalls = [];
  const res1 = await syncEngine.reconcileScope({
    scopeKey: 'notesCalendar:main',
    category: 'notesCalendar',
    localPayload: baseObj,
    remoteItem: null,
    pushFn: async (item) => pushCalls.push(item),
  });
  assert.equal(res1.action, 'pushed');

  // Simulate both local and remote mutating differently from baseline
  const localDiverged = { notes: [{ id: 'n1', title: 'Local Edit' }], calendar: [], reminders: [], contacts: [], stickyNotes: [] };
  const remoteDiverged = { notes: [{ id: 'n1', title: 'Cloud Edit' }], calendar: [], reminders: [], contacts: [], stickyNotes: [] };

  const res2 = await syncEngine.reconcileScope({
    scopeKey: 'notesCalendar:main',
    category: 'notesCalendar',
    localPayload: localDiverged,
    remoteItem: {
      scopeKey: 'notesCalendar:main',
      category: 'notesCalendar',
      revision: 2,
      hash: 'remote_divergent_hash',
      payloadJson: JSON.stringify(remoteDiverged),
      deviceId: 'dev_remote_phone',
      clientUpdatedAt: Date.now(),
    },
    pushFn: async () => {},
  });
  assert.equal(res2.action, 'conflict');
  assert.equal(res2.conflict.localSnapshot.notes[0].title, 'Local Edit');
  assert.equal(res2.conflict.remoteSnapshot.notes[0].title, 'Cloud Edit');

  // Resolve with 'both': keeps cloud notes active & saves local snapshot JSON into Documents
  await syncEngine.resolveConflict(res2.conflict.id, 'both');
  const notesNow = await dbGetAll(STORES.NOTES);
  assert.equal(notesNow[0].title, 'Cloud Edit');
  const docs = await vfs.listChildren(ROOT_IDS.DOCUMENTS);
  assert.ok(docs.some((d) => d.name.startsWith('Sync-Conflict-notesCalendar-')));
});

// --- 16. Pure-JS QR Generator Tests ---
test('Pure-JS QR generator produces valid finder-patterned square matrix and SVG', () => {
  const res = generateQrMatrix('https://zenith.os/?share=abc123&secret=XYZ987');
  assert.ok(res.size >= 21 && res.matrix.length === res.size);
  // Top-left 7x7 finder pattern outer corners are dark (1)
  assert.equal(res.matrix[0][0], 1);
  assert.equal(res.matrix[0][6], 1);
  assert.equal(res.matrix[6][0], 1);
  const svg = renderQrSvg('https://zenith.os/?share=abc123');
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'));
});

// --- 17. Zenith Share Chunking, SHA-256 & Encrypted Relay Tests ---
test('ShareEngine splits 32KB chunks, verifies SHA-256, parses pairing inputs, and roundtrips AES-GCM encrypted relay chunks', async () => {
  const sample = new Uint8Array(SHARE_CHUNK_SIZE * 2 + 123);
  for (let i = 0; i < sample.length; i++) sample[i] = i % 251;

  const chunks = splitBytesIntoChunks(sample, SHARE_CHUNK_SIZE);
  assert.equal(chunks.length, 3);
  assert.equal(chunks[0].length, SHARE_CHUNK_SIZE);
  assert.equal(chunks[2].length, 123);

  const reassembled = concatByteChunks(chunks);
  assert.equal(await sha256BytesHex(reassembled), await sha256BytesHex(sample));

  const key = await deriveRelaySessionKey('shr_sess_1', 'SecretCode42');
  const enc = await encryptRelayChunkBytes(key, chunks[2]);
  const dec = await decryptRelayChunkBytes(key, enc.iv, enc.cipher);
  assert.deepEqual(dec, chunks[2]);

  const parsedUrl = parseSharePairingInput('https://aetheros-27.pages.dev/?share=shr_999&code=PASS88');
  assert.deepEqual(parsedUrl, { sessionId: 'shr_999', secret: 'PASS88' });
  const parsedPair = parseSharePairingInput('shr_abc:TOKEN1');
  assert.deepEqual(parsedPair, { sessionId: 'shr_abc', secret: 'TOKEN1' });
});

// --- 18. Lock Screen Separate Wallpaper Tests ---
test('System preferences apply distinct lock screen wallpaper CSS variable independently of desktop wallpaper', () => {
  sysState.updatePref({ wallpaperId: 'alpine-aurora', lockWallpaperId: 'solar-dunes', lockCustomWallpaper: null });
  const desktopBg = document.documentElement.style.getPropertyValue('--wallpaper');
  const lockBg = document.documentElement.style.getPropertyValue('--lock-wallpaper');
  assert.ok(desktopBg.includes('misty-peaks'));
  assert.ok(lockBg.includes('amber-horizon'));
  assert.notEqual(desktopBg, lockBg);

  const registryIds = new Set(CORE_APPS.map((a) => a.id));
  assert.ok(registryIds.has('sync'));
  assert.ok(registryIds.has('share'));
});

// --- 19. Settings Catalog & Deep-Link Search Tests ---
test('Settings Catalog covers all 22 categories and searchSettingsIndex returns tab & settingId deep links', () => {
  assert.equal(SETTINGS_CATEGORIES.length, 22);
  const ids = new Set(SETTINGS_CATEGORIES.map((c) => c.id));
  for (const required of ['appearance', 'wallpaper', 'dock', 'displays', 'notifications', 'sound', 'focus', 'general', 'menubar', 'network', 'bluetooth', 'spotlight', 'clipboard', 'privacy', 'users', 'apps', 'shortcuts', 'accessibility', 'storage', 'backup', 'quality', 'about']) {
    assert.ok(ids.has(required), `Missing category ${required}`);
  }

  const contrastHits = searchSettingsIndex('high contrast');
  assert.ok(contrastHits.length >= 1);
  assert.equal(contrastHits[0].tab, 'accessibility');
  assert.equal(contrastHits[0].settingId, 'setting-high-contrast');

  const clockHits = searchSettingsIndex('24-hour');
  assert.ok(clockHits.some((h) => h.tab === 'menubar' && h.settingId === 'setting-clock-24h'));

  const tmHits = searchSettingsIndex('time machine');
  assert.ok(tmHits.some((h) => h.tab === 'backup' && h.settingId === 'setting-time-machine'));

  const qcHits = searchSettingsIndex('quality center');
  assert.ok(qcHits.some((h) => h.tab === 'quality' && h.settingId === 'setting-quality-center'));
});

// --- 20. Quick Look Type Classifier Tests ---
test('Quick Look classifies folders, archives, images, code, markup, data, media, and binaries accurately', () => {
  assert.equal(classifyQuickLookKind({ type: 'folder', name: 'Projects' }), 'folder');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'release.zip', mime: 'application/zip' }), 'archive');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'banner.png', mime: 'image/png' }), 'image');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'index.html', mime: 'text/html' }), 'html');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'README.md', mime: 'text/markdown' }), 'markdown');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'package.json', mime: 'application/json' }), 'json');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'metrics.csv', mime: 'text/csv' }), 'csv');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'app.js', mime: 'text/javascript' }), 'code');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'manual.pdf', mime: 'application/pdf' }), 'pdf');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'track.mp3', mime: 'audio/mpeg' }), 'audio');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'clip.mp4', mime: 'video/mp4' }), 'video');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'notes.txt', mime: 'text/plain' }), 'text');
  assert.equal(classifyQuickLookKind({ type: 'file', name: 'firmware.bin', mime: 'application/octet-stream' }), 'binary');
});

// --- 21. Auto Theme Resolution & Non-Destructive Layout Restore Tests ---
test('resolveEffectiveTheme resolves Auto/Light/Dark and restoreDefaultDesktopLayout preserves VFS files', async () => {
  await ensureSeededFS();
  const keepFile = await vfs.createFile(ROOT_IDS.DOCUMENTS, 'important-work.txt', 'do not delete', 'text/plain');

  assert.equal(resolveEffectiveTheme('auto', true), 'dark');
  assert.equal(resolveEffectiveTheme('auto', false), 'light');
  assert.equal(resolveEffectiveTheme('light', true), 'light');
  assert.equal(resolveEffectiveTheme('dark', false), 'dark');

  sysState.updatePref({ dockSize: 64, dockPosition: 'left', desktopIconsVisible: false, stageManagerEnabled: true });
  assert.equal(sysState.prefs.dockSize, 64);

  const restored = sysState.restoreDefaultDesktopLayout();
  assert.equal(restored, true);
  assert.equal(sysState.prefs.dockSize, 48);
  assert.equal(sysState.prefs.dockPosition, 'bottom');
  assert.equal(sysState.prefs.desktopIconsVisible, true);
  assert.equal(sysState.prefs.stageManagerEnabled, false);

  const stillThere = await vfs.getNode(keepFile.id);
  assert.equal(stillThere.content, 'do not delete');
});

// --- 22. Search Index Settings Deep-Link & Spotlight Category Filtering Tests ---
test('Search Index surfaces granular Settings deep links and honors spotlightCategories toggles', async () => {
  const prevCats = { ...sysState.prefs.spotlightCategories };
  sysState.prefs.spotlightCategories = { ...prevCats, settings: true };
  const resWithSettings = await searchSystemIndex('high contrast');
  const settingsGroup = resWithSettings.find((g) => g.category === 'System Settings');
  assert.ok(settingsGroup && settingsGroup.items.some((i) => i.title.includes('High Contrast')));

  sysState.prefs.spotlightCategories = { ...prevCats, settings: false };
  const resWithoutSettings = await searchSystemIndex('high contrast');
  assert.equal(resWithoutSettings.some((g) => g.category === 'System Settings'), false);

  sysState.prefs.spotlightCategories = prevCats;
});

// --- 23. Window Session Validation Tests ---
test('validateSessionRecord normalizes valid windows, clamps unknown spaces, and rejects corrupt records', () => {
  const ok = validateSessionRecord(
    {
      appId: 'notes',
      space: 2,
      minimized: false,
      maximized: true,
      bounds: { left: 40, top: 60, width: 720, height: 500 },
    },
    [1, 2, 3]
  );
  assert.deepEqual(ok, {
    appId: 'notes',
    space: 2,
    minimized: false,
    maximized: true,
    bounds: { left: 40, top: 60, width: 720, height: 500 },
  });

  // Unknown space falls back to validSpaceIds[0]; out-of-range bounds become null
  const clamped = validateSessionRecord(
    { appId: 'finder', space: 99, bounds: { left: 0, top: 0, width: 40, height: 40 } },
    [1, 2]
  );
  assert.equal(clamped.space, 1);
  assert.equal(clamped.bounds, null);

  assert.equal(validateSessionRecord(null), null);
  assert.equal(validateSessionRecord([]), null);
  assert.equal(validateSessionRecord({ appId: '' }), null);
});

// --- 24. Developer Studio Static Validator & HTML Bundler Tests ---
test('Developer Studio validates JSON, JS, CSS, and HTML statically without execution and inlines sibling assets', () => {
  assert.equal(detectCodeLanguage('styles.css'), 'css');
  assert.equal(detectCodeLanguage('index.html'), 'html');
  assert.equal(detectCodeLanguage('app.mjs'), 'js');

  assert.equal(validateSyntaxStatic('{"ok":true}', 'json').ok, true);
  assert.equal(validateSyntaxStatic('{"broken":', 'json').ok, false);

  assert.equal(validateSyntaxStatic('const sum = (a, b) => a + b;', 'js').ok, true);
  assert.equal(validateSyntaxStatic('function oops( {', 'js').ok, false);

  // ESM syntax uses static delimiter check cleanly without throwing
  assert.equal(validateSyntaxStatic('import { x } from "./a.js"; export const y = 1;', 'js').ok, true);
  assert.equal(validateSyntaxStatic('import { x } from "./a.js"; if (true { }', 'js').ok, false);

  assert.equal(validateSyntaxStatic('body { color: #fff; }', 'css').ok, true);
  assert.equal(validateSyntaxStatic('body { color: #fff;', 'css').ok, false);

  assert.equal(validateSyntaxStatic('<!DOCTYPE html><html><body><div>Hi</div></body></html>', 'html').ok, true);
  assert.equal(validateSyntaxStatic('<div><span>unclosed</div>', 'html').ok, false);

  const bundled = bundleProjectHtml(
    '<!DOCTYPE html><html><head><link rel="stylesheet" href="css/main.css"></head><body><h1>App</h1><script src="js/app.js"></script></body></html>',
    { 'css/main.css': 'h1{color:cyan;}', 'js/app.js': 'window.__ok=true;' }
  );
  assert.ok(bundled.includes('<style>\nh1{color:cyan;}\n</style>'));
  assert.ok(bundled.includes('<script>\nwindow.__ok=true;\n</script>'));
});

// --- 25. Automation Studio Triggers, Conditions & Cycle Guard Tests ---
test('Automation Studio evaluates triggers/conditions and blocks cyclic run_workflow chains', async () => {
  assert.ok(TRIGGER_TYPES.some((t) => t.id === 'app_launch'));
  assert.ok(CONDITION_TYPES.some((c) => c.id === 'low_power_off'));

  assert.equal(await evaluateWorkflowCondition('theme_dark', '', { prefs: { theme: 'auto' }, systemPrefersDark: true }), true);
  assert.equal(await evaluateWorkflowCondition('theme_light', '', { prefs: { theme: 'auto' }, systemPrefersDark: true }), false);
  assert.equal(await evaluateWorkflowCondition('is_online', '', { isOnline: false }), false);
  assert.equal(await evaluateWorkflowCondition('low_power_off', '', { prefs: { lowPowerMode: true } }), false);
  assert.equal(
    await evaluateWorkflowCondition('file_exists', 'readme', {
      listAllFiles: async () => [{ id: '1', name: 'README.md', parentId: ROOT_IDS.DOCUMENTS }],
    }),
    true
  );

  const launchWf = { id: 'w1', enabled: true, trigger: 'app_launch', triggerParam: 'code' };
  assert.equal(doesTriggerMatch(launchWf, 'app_launch', { appId: 'code' }), true);
  assert.equal(doesTriggerMatch(launchWf, 'app_launch', { appId: 'notes' }), false);

  const intervalWf = { id: 'w2', enabled: true, trigger: 'foreground_interval', triggerParam: '5', lastTriggeredAt: 0 };
  assert.equal(doesTriggerMatch(intervalWf, 'foreground_interval', {}, 10 * 60000), true);
  assert.equal(doesTriggerMatch({ ...intervalWf, lastTriggeredAt: 9 * 60000 }, 'foreground_interval', {}, 10 * 60000), false);

  // Cycle detection: workflow calling itself directly returns bounded failure instead of infinite loop
  const cyclicWf = {
    id: 'wf_cycle_self',
    name: 'Self Cycle',
    enabled: true,
    condition: 'always',
    actions: [{ type: 'run_workflow', param: 'wf_cycle_self' }],
  };
  await dbPut(STORES.WORKFLOWS, cyclicWf);
  const cycleRes = await executeWorkflow(cyclicWf);
  assert.equal(cycleRes.ok, false);
  assert.ok(cycleRes.logs.some((l) => /cyclic workflow recursion/i.test(l)));
});

// --- 26. Timed Focus Mode, Legacy String Normalization & DOM Attribute Tests ---
test('Focus Mode normalizes legacy strings, formats remaining duration, and syncs focus/motion attributes', () => {
  const legacyWork = normalizeFocusProfile('work');
  assert.equal(legacyWork.active, true);
  assert.equal(legacyWork.name, 'Work Focus');

  const legacyOff = normalizeFocusProfile('off');
  assert.equal(legacyOff.active, false);

  assert.equal(formatFocusRemaining(10000 + 65000, 10000), '01:05');
  assert.equal(formatFocusRemaining(10000 + 3661000, 10000), '1:01:01');
  assert.equal(formatFocusRemaining(9000, 10000), '');

  const started = sysState.startFocusMode({ name: 'Sprint', durationMinutes: 25, hideDesktopClutter: true, reduceMotion: true });
  assert.equal(started.active, true);
  assert.ok(started.until > Date.now());
  assert.equal(document.documentElement.getAttribute('data-focus'), 'active');
  assert.equal(document.documentElement.getAttribute('data-focus-clutter'), 'hide');
  assert.equal(document.documentElement.getAttribute('data-motion'), 'reduced');

  sysState.stopFocusMode({ silent: true });
  assert.equal(sysState.prefs.focusProfile.active, false);
  assert.equal(sysState.prefs.focusProfile.until, null);
  assert.equal(document.documentElement.getAttribute('data-focus'), 'off');
  assert.equal(document.documentElement.getAttribute('data-focus-clutter'), 'show');
});

// --- 27. Theme Studio Custom Presets & Reset Tests ---
test('Theme Studio saves, renames, applies, deletes custom themes and resets defaults cleanly', () => {
  sysState.updatePref({ theme: 'light', accentColor: '#ff375f', density: 'compact', customThemes: [] });
  const saved = sysState.saveCustomTheme('Rose Studio');
  assert.equal(saved.name, 'Rose Studio');
  assert.equal(saved.theme, 'light');
  assert.equal(saved.accentColor, '#ff375f');
  assert.equal(sysState.prefs.customThemes.length, 1);

  assert.equal(sysState.renameCustomTheme(saved.id, 'Rose Pro'), true);
  assert.equal(sysState.prefs.customThemes[0].name, 'Rose Pro');

  sysState.resetDefaultTheme();
  assert.equal(sysState.prefs.theme, 'dark');
  assert.equal(sysState.prefs.accentColor, '#0a84ff');
  assert.equal(sysState.prefs.density, 'cozy');

  const applied = sysState.applyCustomTheme(saved.id);
  assert.equal(applied.name, 'Rose Pro');
  assert.equal(sysState.prefs.theme, 'light');
  assert.equal(sysState.prefs.accentColor, '#ff375f');

  assert.equal(sysState.deleteCustomTheme(saved.id), true);
  assert.equal(sysState.prefs.customThemes.length, 0);
});

// --- 28. Portable Preferences Export / Import Validation & Secret Exclusion Tests ---
test('Portable Preferences export excludes sensitive credentials and rejects invalid import payloads', () => {
  sysState.updatePref({ passcode: '9999', accentColor: '#30d158', sessionStartupMode: 'auto' });
  sysState.googleAccount = { signedIn: true, uid: 'u1', email: 'secret@example.com' };

  const snap = sysState.exportPortablePreferences();
  assert.equal(snap.format, PREFS_SNAPSHOT_FORMAT);
  assert.equal(snap.preferences.passcode, undefined);
  assert.equal(snap.preferences.googleAccount, undefined);
  assert.equal(snap.preferences.accentColor, '#30d158');
  assert.ok(snap.excludedSensitiveData.includes('passcode'));

  const badCheck = validatePortablePrefsSnapshot({ format: 'wrong', preferences: {} });
  assert.equal(badCheck.valid, false);
  assert.throws(() => sysState.importPortablePreferences({ format: 'wrong', preferences: {} }));

  const validCheck = validatePortablePrefsSnapshot({
    format: PREFS_SNAPSHOT_FORMAT,
    preferences: { theme: 'light', accentColor: '#bf5af2', passcode: 'hacked', dockPosition: 'left' },
  });
  assert.equal(validCheck.valid, true);
  assert.equal(validCheck.sanitizedPatch.passcode, undefined);
  assert.equal(validCheck.sanitizedPatch.theme, 'light');

  const summary = sysState.importPortablePreferences(snap);
  assert.ok(summary.keyCount > 0);
  sysState.updatePref({ passcode: '', googleAccount: null });
  sysState.googleAccount = null;
});

// --- 29. Session Inspection & Saved Workspace Layouts Tests ---
test('Session inspector detects corrupt JSON cleanly and Workspace Layouts CRUD preserves widget savedLayouts', () => {
  assert.equal(inspectRawSessionJson(null, [1]).status, 'empty');
  assert.equal(inspectRawSessionJson('{not json', [1]).status, 'corrupt');
  assert.equal(inspectRawSessionJson(JSON.stringify([{ bad: true }]), [1]).status, 'corrupt');

  const partial = inspectRawSessionJson(JSON.stringify([{ appId: 'notes', space: 1 }, { bad: true }]), [1]);
  assert.equal(partial.status, 'valid');
  assert.equal(partial.items.length, 1);
  assert.equal(partial.skippedCount, 1);

  const skey = wm.getSessionKey();
  localStorage.setItem(skey, '{corrupt');
  assert.equal(wm.inspectSavedSession().status, 'corrupt');
  wm.clearSavedSession();
  assert.equal(wm.inspectSavedSession().status, 'empty');

  const sentinelWidgets = [{ id: 'w_keep', name: 'Widget Preset Keep' }];
  sysState.updatePref({ savedLayouts: sentinelWidgets, savedWorkspaceLayouts: [] });

  const snap = buildWorkspaceLayoutSnapshot(
    'Coding Desk',
    [{ appId: 'code', space: 1, bounds: { left: 20, top: 40, width: 700, height: 500 } }],
    1,
    [1, 2]
  );
  assert.ok(validateWorkspaceLayout(snap, [1, 2]));
  sysState.updatePref({ savedWorkspaceLayouts: [snap] });

  assert.equal(wm.renameWorkspaceLayout(snap.id, 'Dev Desk'), true);
  const dup = wm.duplicateWorkspaceLayout(snap.id);
  assert.ok(dup && dup.name.includes('Copy'));
  assert.equal(wm.getWorkspaceLayouts().length, 2);

  assert.equal(wm.deleteWorkspaceLayout(dup.id), true);
  assert.equal(wm.getWorkspaceLayouts().length, 1);
  assert.deepEqual(sysState.prefs.savedLayouts, sentinelWidgets);
});

// --- 30. Zenith Time Machine Snapshot, Preview & Non-Destructive Restore Tests ---
test('Zenith Time Machine creates snapshots, previews records, excludes TEMP/DIAGNOSTICS, and preserves snapshot history on restore', async () => {
  await ensureSeededFS();
  const baseFile = await vfs.createFile(ROOT_IDS.DOCUMENTS, 'tm-baseline.txt', 'v1 baseline', 'text/plain');
  await dbPut(STORES.TEMP, { id: 'tm_temp_exclude', val: 'ephemeral' });

  const point = await createRestorePoint({ name: 'Before Big Change', note: 'Safe checkpoint', includePrefs: true });
  assert.equal(validateRestorePoint(point).valid, true);
  assert.equal(point.stores[STORES.TEMP], undefined);

  const preview = await previewRestorePoint(point.id);
  assert.equal(preview.name, 'Before Big Change');
  assert.ok(preview.totalRecords > 0);

  // Mutate file after snapshot
  await vfs.updateFile(baseFile.id, { content: 'v2 broken edit' });
  const mutated = await vfs.getNode(baseFile.id);
  assert.equal(mutated.content, 'v2 broken edit');

  // Restore snapshot & verify both file state AND snapshot list remain intact
  const restored = await restoreFromRestorePoint(point.id, { includePrefs: false });
  assert.equal(restored.id, point.id);
  const afterRestore = await vfs.getNode(baseFile.id);
  assert.equal(afterRestore.content, 'v1 baseline');

  const pointsAfter = await listRestorePoints();
  assert.ok(pointsAfter.some((p) => p.id === point.id));

  assert.equal(await deleteRestorePoint(point.id), true);
});

// --- 31. Single-Entry Timeline Deletion & Storage Capability Probe Tests ---
test('deleteTimelineEntry removes only targeted entry and probeStorageCapabilities reports IndexedDB/localStorage', async () => {
  sysState.updatePref({ activityTimelineEnabled: true, guestMode: false });
  await logActivity({ type: 'app', title: 'Keep Activity', appId: 'notes' });
  await logActivity({ type: 'app', title: 'Delete Activity', appId: 'calc' });

  const before = await getTimelineEntries();
  const target = before.find((e) => e.title === 'Delete Activity');
  assert.ok(target);

  assert.equal(await deleteTimelineEntry(target.id), true);
  const after = await getTimelineEntries();
  assert.equal(after.some((e) => e.id === target.id), false);
  assert.equal(after.some((e) => e.title === 'Keep Activity'), true);

  const caps = await probeStorageCapabilities();
  assert.equal(caps.localStorageOk, true);
  assert.equal(caps.indexedDbOk, true);
});

// --- 32. ShareEngine Cross-Tab BroadcastChannel Transfer, Secret Validation & Retry Tests ---
test('ShareEngine executes BroadcastChannel lookup/transfer, rejects wrong secret or expired sessions, and retries cleanly', async () => {
  await ensureSeededFS();
  assert.equal(formatShareStatus('offered'), 'Waiting for receiver');
  assert.equal(formatShareStatus('sent_to_share_target'), 'Sent to share target');
  assert.equal(mapCloudShareStatus('verifying'), 'transferring');
  assert.equal(mapCloudShareStatus('failed'), 'cancelled');

  // Shared in-memory BroadcastChannel hub between two simulated browser tabs
  const subscribers = new Map();
  const makeHubChannel = (name) => {
    if (!subscribers.has(name)) subscribers.set(name, new Set());
    const channel = {
      onmessage: null,
      postMessage(data) {
        for (const peer of subscribers.get(name)) {
          if (peer !== channel && typeof peer.onmessage === 'function') {
            queueMicrotask(() => peer.onmessage({ data: structuredClone(data) }));
          }
        }
      },
      close() {
        subscribers.get(name)?.delete(channel);
      },
    };
    subscribers.get(name).add(channel);
    return channel;
  };

  const senderEngine = new ShareEngine({ broadcastChannelFactory: makeHubChannel });
  const receiverEngine = new ShareEngine({ broadcastChannelFactory: makeHubChannel });
  await senderEngine.init();
  await receiverEngine.init();

  const payload = new TextEncoder().encode('Hello across BroadcastChannel from Zenith OS!');
  const sha = await sha256BytesHex(payload);
  const prepared = [
    {
      fileId: 'f_bc_1',
      name: 'beam-test.txt',
      relPath: 'beam-test.txt',
      mime: 'text/plain',
      size: payload.length,
      sha256: sha,
      bytes: payload,
    },
  ];

  const sendSess = await senderEngine.createSendSession(prepared, { ttlMs: 60000 });
  assert.ok(sendSess.sessionId.startsWith('shr_'));
  assert.ok(sendSess.secret.includes('-'));

  // Wrong pairing secret must be rejected
  await assert.rejects(
    () => receiverEngine.lookupIncomingSession(`${sendSess.sessionId}:WRONG-KEY1`),
    /Pairing security key does not match/
  );

  // Valid pairing succeeds via BroadcastChannel lookup
  const recvOffer = await receiverEngine.lookupIncomingSession(sendSess.pairingPayload);
  assert.equal(recvOffer.source, 'local-bc');
  assert.equal(recvOffer.manifest[0].name, 'beam-test.txt');

  const destFolder = await vfs.createFolder(ROOT_IDS.DOWNLOADS, 'BeamInbox');
  await receiverEngine.acceptIncomingSession(recvOffer.sessionId, destFolder.id);

  // Wait for async BroadcastChannel chunk + ACK exchange
  for (let i = 0; i < 40; i++) {
    if (sendSess.status === 'completed' && recvOffer.status === 'completed') break;
    await new Promise((r) => setTimeout(r, 25));
  }
  assert.equal(recvOffer.status, 'completed');
  assert.equal(sendSess.status, 'completed');
  const receivedChildren = await vfs.listChildren(destFolder.id);
  assert.ok(receivedChildren.some((n) => n.name === 'beam-test.txt' && n.content.includes('Zenith OS')));

  // Expired share session rejection
  const expSess = await senderEngine.createSendSession(prepared, { ttlMs: 1000 });
  expSess.expiresAt = Date.now() - 5000;
  await assert.rejects(
    () => receiverEngine.lookupIncomingSession(expSess.pairingPayload),
    /expired/i
  );

  // retrySession creates a fresh send session from existing prepared files
  const retried = await senderEngine.retrySession(sendSess.sessionId);
  assert.notEqual(retried.sessionId, sendSess.sessionId);
  assert.equal(retried.manifest[0].name, 'beam-test.txt');
  senderEngine.cleanupIncompleteSessions();
  receiverEngine.cleanupIncompleteSessions();
});

// --- 33. Selective Backup Categories Export & Restore Tests ---
test('importBackupCategories selectively restores chosen categories without wiping excluded stores', async () => {
  await ensureSeededFS();
  const keptBookmark = { id: 'bm_keep_only', title: 'Keep Me', url: 'https://zenith.local', folder: 'Ref' };
  const fileNode = await vfs.createFile(ROOT_IDS.DOCUMENTS, 'cat-backup.txt', 'original file body', 'text/plain');
  await dbPut(STORES.BOOKMARKS, keptBookmark);

  const archive = await exportFullBackup();
  assert.ok(BACKUP_CATEGORIES.some((c) => c.id === 'files'));
  assert.ok(BACKUP_CATEGORIES.some((c) => c.id === 'browser'));

  // Mutate file and remove bookmark, then restore ONLY 'browser' category first
  await vfs.updateFile(fileNode.id, { content: 'newer file edit' });
  await dbPut(STORES.BOOKMARKS, { id: 'bm_extra', title: 'Extra', url: 'https://extra.local', folder: 'Misc' });

  const browserRes = await importBackupCategories(archive, {
    categories: ['browser'],
    includePrefs: false,
    mergeMode: 'replace',
  });
  assert.equal(browserRes.restoredPrefs, false);
  const fileAfterBrowserOnly = await vfs.getNode(fileNode.id);
  assert.equal(fileAfterBrowserOnly.content, 'newer file edit');
  const bms = await dbGetAll(STORES.BOOKMARKS);
  assert.equal(bms.some((b) => b.id === 'bm_keep_only'), true);
  assert.equal(bms.some((b) => b.id === 'bm_extra'), false);
});

// --- 34. Portable Preferences Extended Metrics Tests ---
test('validatePortablePrefsSnapshot reports keyCount, workspaceLayoutsCount, and preserves safe layout settings', () => {
  const snap = buildPortablePrefsSnapshot({
    ...sysState.prefs,
    theme: 'light',
    accentColor: '#30d158',
    passcode: '1234',
    savedWorkspaceLayouts: [
      { id: 'wl_1', name: 'Focus', spaceId: 1, windows: [{ appId: 'notes', space: 1 }] },
    ],
  });
  const res = validatePortablePrefsSnapshot(snap);
  assert.equal(res.valid, true);
  assert.ok(res.summary.keyCount > 0);
  assert.equal(res.summary.workspaceLayoutsCount, 1);
  assert.equal(res.sanitizedPatch.passcode, undefined);
  assert.equal(res.sanitizedPatch.theme, 'light');
});

// --- 35. Sheets Formula Engine (AVERAGE, COUNT & Absolute References) Tests ---
test('evaluateSheetFormula computes SUM, AVERAGE, COUNT ignoring blank/text header cells, and $A$1 absolute refs', () => {
  const grid = [
    ['Quarter', 'Revenue', 'Units', ''],
    ['Q1', '100', '4', ''],
    ['Q2', '200', '8', ''],
    ['Q3', '', '12', ''],
    ['', '', '', ''],
  ];

  assert.equal(evaluateSheetFormula('=SUM(B2:B4)', grid), '300');
  assert.equal(evaluateSheetFormula('=AVERAGE(B2:B3)', grid), '150');
  assert.equal(evaluateSheetFormula('=COUNT(B1:B5)', grid), '2'); // ignores header 'Revenue' and blanks
  assert.equal(evaluateSheetFormula('=COUNT(C1:C5)', grid), '3'); // counts 4, 8, 12
  assert.equal(evaluateSheetFormula('=$B$2 + C3', grid), '108');
  assert.equal(evaluateSheetFormula('=MIN(C2:C4)', grid), '4');
  assert.equal(evaluateSheetFormula('=MAX(C2:C4)', grid), '12');
});

// --- 36. Regional Localization & Control Center Module Registry Tests ---
test('Regional defaults and Control Center module registry resolve valid locales and module definitions', () => {
  assert.ok(LANGUAGE_CATALOG.some((l) => l.code === 'en-US'));
  assert.equal(getRegionalDefaults('GB').clock24h, true);
  assert.equal(getRegionalDefaults('GB').suggestedLanguage, 'en-GB');
  assert.equal(getRegionalDefaults('US').clock24h, false);
  assert.equal(getRegionalDefaults('US').suggestedLanguage, 'en-US');
  assert.ok(CONTROL_CENTER_MODULE_DEFS.length >= 4);
  assert.ok(CONTROL_CENTER_MODULE_DEFS.every((m) => m.id && m.label));
});

// --- 37. Multilingual Welcome Screen & Greeting Animation Tests ---
test('Welcome greeting sequence covers all requested Unicode languages, RTL Arabic, cursive SVG stroke, and reduced-motion static mode', async () => {
  const expectedPairs = [
    ['Hello', 'en', 'ltr'],
    ['नमस्ते', 'hi', 'ltr'],
    ['Hola', 'es', 'ltr'],
    ['Bonjour', 'fr', 'ltr'],
    ['こんにちは', 'ja', 'ltr'],
    ['你好', 'zh-Hans', 'ltr'],
    ['مرحبًا', 'ar', 'rtl'],
    ['Hallo', 'de', 'ltr'],
    ['Ciao', 'it', 'ltr'],
    ['안녕하세요', 'ko', 'ltr'],
    ['hello', 'en', 'ltr'],
  ];
  assert.equal(WELCOME_GREETINGS.length, expectedPairs.length);
  expectedPairs.forEach(([text, lang, dir], idx) => {
    assert.equal(WELCOME_GREETINGS[idx].text, text);
    assert.equal(WELCOME_GREETINGS[idx].lang, lang);
    assert.equal(WELCOME_GREETINGS[idx].dir, dir);
    const markup = renderGreetingMarkup(WELCOME_GREETINGS[idx], { staticMode: false });
    assert.ok(markup.includes(text), `Missing text for ${text}`);
    assert.ok(markup.includes(`lang="${lang}"`), `Missing lang attr for ${lang}`);
    assert.ok(markup.includes(`dir="${dir}"`), `Missing dir attr for ${dir}`);
    if (WELCOME_GREETINGS[idx].isCursive) {
      assert.ok(markup.includes('hello-svg-stroke') && markup.includes('hello-svg-fill'));
    } else {
      assert.ok(markup.includes(dir === 'rtl' ? 'write-rtl' : 'write-ltr'));
    }
    const typo = getGreetingTypographyProfile(WELCOME_GREETINGS[idx]);
    assert.ok(typo.fontFamily.length > 0);
  });

  // Reduced motion renders static final "hello" immediately with zero wait
  assert.equal(shouldUseReducedWelcomeMotion({ reducedMotion: true }, false), true);
  assert.equal(shouldUseReducedWelcomeMotion({ lowPowerMode: true }, false), true);
  assert.equal(shouldUseReducedWelcomeMotion({ reducedMotion: false, lowPowerMode: false }, true), true);
  assert.equal(shouldUseReducedWelcomeMotion({ reducedMotion: false, lowPowerMode: false }, false), false);

  const staticStage = { innerHTML: '' };
  let completedStatic = null;
  const staticCtrl = createWelcomeGreetingController({
    stageEl: staticStage,
    reducedMotion: true,
    onComplete: (entry) => {
      completedStatic = entry;
    },
  });
  staticCtrl.start();
  assert.equal(completedStatic?.text, 'hello');
  assert.ok(staticStage.innerHTML.includes('is-static'));
  staticCtrl.destroy();

  // Animated mode walks every language in order and stops cleanly on destroy()
  const animStage = {
    innerHTML: '',
    querySelector() {
      return { classList: { remove() {}, add() {} } };
    },
  };
  const seen = [];
  let finishedEntry = null;
  const animCtrl = createWelcomeGreetingController({
    stageEl: animStage,
    reducedMotion: false,
    timings: { writeMs: 4, holdInitialMs: 2, holdMs: 2, fadeMs: 2 },
    onStep: (entry) => seen.push(entry.text),
    onComplete: (entry) => {
      finishedEntry = entry;
    },
  });
  animCtrl.start();
  for (let i = 0; i < 40 && !finishedEntry; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.deepEqual(
    seen,
    expectedPairs.map(([t]) => t)
  );
  assert.equal(finishedEntry?.text, 'hello');
  animCtrl.destroy();

  // Mid-sequence cancellation (e.g. clicking Get Started early) prevents subsequent steps
  const cancelStage = {
    innerHTML: '',
    querySelector() {
      return { classList: { remove() {}, add() {} } };
    },
  };
  const cancelSeen = [];
  const cancelCtrl = createWelcomeGreetingController({
    stageEl: cancelStage,
    reducedMotion: false,
    timings: { writeMs: 25, holdInitialMs: 20, holdMs: 20, fadeMs: 15 },
    onStep: (entry) => cancelSeen.push(entry.text),
  });
  cancelCtrl.start();
  assert.deepEqual(cancelSeen, ['Hello']);
  cancelCtrl.destroy();
  await new Promise((r) => setTimeout(r, 90));
  assert.deepEqual(cancelSeen, ['Hello']);
  assert.equal(cancelCtrl.isDisposed(), true);
});

// --- 38. First-Launch Draft & Onboarding Completion Persistence Tests ---
test('Setup Assistant draft persists across first launch and onboardingDone skips welcome on returning boot', () => {
  sysState.clearSetupDraft();
  assert.equal(sysState.getSetupDraft(), null);

  sysState.saveSetupDraft({ step: 1, language: 'hi-IN', region: 'IN' });
  const draft = sysState.getSetupDraft();
  assert.equal(draft.step, 1);
  assert.equal(draft.language, 'hi-IN');

  sysState.updatePref({ onboardingDone: true });
  sysState.clearSetupDraft();
  assert.equal(sysState.prefs.onboardingDone, true);
  assert.equal(sysState.getSetupDraft(), null);
});

// --- 39. Unified System Controls & Honest Hardware Capability Tests ---
test('system-controls reports honest capabilities, handles workspace vs native toggles, and clamps sliders', async () => {
  assert.ok(SYSTEM_CONTROL_DEFS.length >= 8);
  assert.equal(formatTransportLabel('wifi'), 'Wi-Fi');
  assert.equal(formatTransportLabel('', '4g'), '4G');

  // Browser sandbox without Web Bluetooth or AetherNative
  const webCaps = getSystemCapabilities({
    nav: { onLine: true, connection: { effectiveType: 'wifi' } },
    win: { matchMedia: () => ({ matches: false }) },
    nativeBridge: null,
  });
  assert.equal(webCaps.hostOnline, true);
  assert.equal(webCaps.hasWebBluetooth, false);
  assert.equal(webCaps.bluetoothControlMode, 'unavailable');
  assert.equal(webCaps.wifiControlMode, 'workspace-offline-toggle');

  const noNativeOpen = openNativeDeviceSettings('wifi', { nativeBridge: null });
  assert.equal(noNativeOpen.ok, false);
  assert.equal(noNativeOpen.status, 'unsupported');

  const mockPrefs = { wifi: true, bluetooth: false, theme: 'dark', brightness: 100, volume: 65, dnd: false };
  const mockState = {
    get prefs() {
      return mockPrefs;
    },
    updatePref(patch) {
      Object.assign(mockPrefs, patch);
    },
  };

  // Bluetooth toggle refuses gracefully when neither Web Bluetooth nor native bridge exists
  const btUnsupported = applySystemControlAction('bluetooth', true, {
    state: mockState,
    nav: { onLine: true },
    nativeBridge: null,
  });
  assert.equal(btUnsupported.ok, false);
  assert.equal(btUnsupported.status, 'unsupported');
  assert.equal(mockPrefs.bluetooth, false);

  // Web Bluetooth available
  const btWebReady = applySystemControlAction('bluetooth', true, {
    state: mockState,
    nav: { onLine: true, bluetooth: { requestDevice: async () => ({ id: 'bt1', name: 'Keyboard' }) } },
    nativeBridge: null,
  });
  assert.equal(btWebReady.ok, true);
  assert.equal(btWebReady.status, 'web-bt-ready');
  assert.equal(mockPrefs.bluetooth, true);

  const picked = await requestWebBluetoothDevice({
    nav: { bluetooth: { requestDevice: async () => ({ id: 'bt1', name: 'Keyboard', gatt: { connected: false } }) } },
  });
  assert.equal(picked.ok, true);
  assert.equal(picked.device.name, 'Keyboard');

  // Wi-Fi workspace toggle marks simulatedOnly when native bridge absent
  const wifiToggle = applySystemControlAction('wifi', false, {
    state: mockState,
    nav: { onLine: true },
    nativeBridge: null,
  });
  assert.equal(wifiToggle.ok, true);
  assert.equal(wifiToggle.simulatedOnly, true);
  assert.equal(mockPrefs.wifi, false);

  // Brightness & volume clamping
  const brightRes = applySystemControlAction('brightness', 10, { state: mockState, nav: { onLine: true } });
  assert.equal(brightRes.ok, true);
  assert.equal(mockPrefs.brightness, 35);

  const volRes = applySystemControlAction('volume', 150, { state: mockState, nav: { onLine: true } });
  assert.equal(volRes.ok, true);
  assert.equal(mockPrefs.volume, 100);

  // Android native bridge integration
  let openedKind = null;
  const mockNative = {
    openWifiSettings: () => {
      openedKind = 'wifi';
    },
    openBluetoothSettings: () => {
      openedKind = 'bluetooth';
    },
    openDeviceSettings: () => {
      openedKind = 'device';
    },
    getSystemHardwareStatus: () =>
      JSON.stringify({
        platform: 'android-webview',
        online: true,
        transport: 'wifi',
        batteryLevel: 82,
        batteryCharging: true,
      }),
  };

  const openRes = applySystemControlAction('open-wifi-settings', null, {
    state: mockState,
    nav: { onLine: true },
    nativeBridge: mockNative,
  });
  assert.equal(openRes.ok, true);
  assert.equal(openRes.status, 'opened-native');
  assert.equal(openedKind, 'wifi');

  const hwNative = await readSystemHardwareStatus({ nav: { onLine: true }, nativeBridge: mockNative });
  assert.equal(hwNative.batteryAvailable, true);
  assert.equal(hwNative.batteryLevel, 82);
  assert.equal(hwNative.batteryCharging, true);
  assert.equal(hwNative.source, 'android-native');

  const hwWebBat = await readSystemHardwareStatus({
    nav: { onLine: true, getBattery: async () => ({ level: 0.64, charging: false }) },
    nativeBridge: null,
  });
  assert.equal(hwWebBat.batteryAvailable, true);
  assert.equal(hwWebBat.batteryLevel, 64);
  assert.equal(hwWebBat.batteryCharging, false);
  assert.equal(hwWebBat.source, 'web-battery-api');
});

// --- 42. Beam Share Cross-Device Cloud Relay & Serialized DataChannel Queue Tests ---
test('ShareEngine delivers multi-chunk files over cloud relay even when snapshot listener is silent and serializes DataChannel chunks before transfer_done', async () => {
  await ensureSeededFS();
  const sessions = new Map();
  const relayChunks = new Map();
  let currentUid = 'alice_cloud_uid';

  const prevNative = globalThis.window?.AetherNative;
  const respond = (requestId, data) => {
    queueMicrotask(() => {
      globalThis.window.__onZenithNativeResponse?.(JSON.stringify({ requestId, ok: true, data }));
    });
  };

  if (!globalThis.window) globalThis.window = {};
  globalThis.window.AetherNative = {
    syncPullAll: () => {},
    shareCreateSession(sessionJson, requestId) {
      const s = JSON.parse(sessionJson);
      const doc = {
        ...s,
        senderUid: currentUid,
        participantUids: [currentUid],
        expiresAt: Date.now() + (s.ttlMs || 600000),
      };
      sessions.set(s.sessionId, doc);
      relayChunks.set(s.sessionId, new Map());
      respond(requestId, doc);
    },
    shareGetSession(sessionId, requestId) {
      const doc = sessions.get(sessionId);
      respond(requestId, doc ? structuredClone(doc) : null);
    },
    shareUpdateSession(sessionId, patchJson, requestId) {
      const patch = JSON.parse(patchJson);
      const prev = sessions.get(sessionId) || {};
      const next = { ...prev, ...patch };
      if ('receiverUid' in patch) {
        next.receiverUid = patch.receiverUid || currentUid;
        next.participantUids = Array.from(new Set([...(patch.participantUids || []), next.receiverUid].filter(Boolean))).slice(0, 2);
      }
      sessions.set(sessionId, next);
      respond(requestId, structuredClone(next));
    },
    shareSubscribeSession() {
      // Intentionally silent to verify sender & receiver polling fallback delivers the file
    },
    shareUnsubscribeSession() {},
    shareWriteRelayChunk(sessionId, chunkJson, requestId) {
      const chunk = JSON.parse(chunkJson);
      const map = relayChunks.get(sessionId) || new Map();
      map.set(chunk.chunkId, { ...chunk, id: chunk.chunkId, senderUid: currentUid });
      relayChunks.set(sessionId, map);
      respond(requestId, { chunkId: chunk.chunkId, ok: true });
    },
    shareListRelayChunks(sessionId, requestId) {
      const map = relayChunks.get(sessionId) || new Map();
      const visible = Array.from(map.values()).filter((c) => Array.isArray(c.participantUids) && c.participantUids.includes(currentUid));
      respond(requestId, visible);
    },
    shareDeleteRelayChunk(sessionId, chunkId, requestId) {
      relayChunks.get(sessionId)?.delete(chunkId);
      respond(requestId, true);
    },
  };

  let sender = null;
  let receiver = null;
  const prevAccount = sysState.googleAccount ? { ...sysState.googleAccount } : null;
  try {
    sender = new ShareEngine({ broadcastChannelFactory: () => null });
    receiver = new ShareEngine({ broadcastChannelFactory: () => null });
    await sender.init();
    await receiver.init();

    // 220 KB binary payload -> spans multiple 96 KB relay chunks
    const rawBytes = new Uint8Array(220 * 1024);
    for (let i = 0; i < rawBytes.length; i++) rawBytes[i] = (i * 31 + 7) & 0xff;
    const sha = await sha256BytesHex(rawBytes);

    currentUid = 'alice_cloud_uid';
    sysState.setGoogleAccount({ signedIn: true, uid: 'alice_cloud_uid', displayName: 'Alice' });
    const sendSess = await sender.createSendSession(
      [{ fileId: 'f_big_1', name: 'bundle.bin', relPath: 'bundle.bin', mime: 'application/octet-stream', size: rawBytes.length, sha256: sha, bytes: rawBytes }],
      { preferRelay: true, ttlMs: 60000 }
    );
    assert.equal(sendSess.source, 'cloud');

    // Switch active device identity to Bob
    currentUid = 'bob_cloud_uid';
    sysState.setGoogleAccount({ signedIn: true, uid: 'bob_cloud_uid', displayName: 'Bob' });
    const offer = await receiver.lookupIncomingSession(sendSess.pairingPayload);
    assert.equal(offer.source, 'cloud');

    const dest = await vfs.createFolder(ROOT_IDS.DOWNLOADS, 'CloudRelayInbox');
    await receiver.acceptIncomingSession(offer.sessionId, dest.id);

    // Wait for sender polling -> chunk upload -> receiver poll -> decrypt & verify -> sender completion ack
    for (let i = 0; i < 60; i++) {
      // Simulate Alice polling her session while Bob polls his
      currentUid = i % 2 === 0 ? 'alice_cloud_uid' : 'bob_cloud_uid';
      if (sendSess.status === 'completed' && offer.status === 'completed') break;
      await new Promise((r) => setTimeout(r, 120));
    }

    assert.equal(offer.status, 'completed');
    assert.equal(sendSess.status, 'completed');
    assert.equal(offer.bytesTransferred, rawBytes.length);

    const savedChildren = await vfs.listChildren(dest.id);
    const saved = savedChildren.find((n) => n.name === 'bundle.bin');
    assert.ok(saved);
    assert.equal(saved.verifiedSha256, sha);

    // Also verify WebRTC DataChannel serialized queue prevents transfer_done from racing async chunk hashing
    const dcSession = {
      sessionId: 'shr_dc_queue_test',
      direction: 'receive',
      source: 'cloud',
      status: 'transferring',
      transportMode: 'webrtc',
      senderName: 'Alice',
      targetFolderId: dest.id,
      manifest: [{ fileId: 'f_dc', name: 'hello-dc.txt', relPath: 'hello-dc.txt', mime: 'text/plain', size: 17, sha256: await sha256BytesHex(new TextEncoder().encode('hello via webrtc!')) }],
      totalBytes: 17,
      bytesTransferred: 0,
      percent: 0,
      _receivedChunks: new Map(),
      _dc: { readyState: 'open', send() {} },
    };
    const b64 = Buffer.from('hello via webrtc!').toString('base64');
    const cSha = await sha256BytesHex(new TextEncoder().encode('hello via webrtc!'));
    const enqueue = (raw) => {
      dcSession._dcQueue = (dcSession._dcQueue || Promise.resolve())
        .catch(() => {})
        .then(() => receiver._handleIncomingDcMessage(dcSession, raw));
      return dcSession._dcQueue;
    };
    enqueue(JSON.stringify({ type: 'chunk', fileId: 'f_dc', chunkIndex: 0, sha256: cSha, dataB64: b64 }));
    await enqueue(JSON.stringify({ type: 'transfer_done' }));
    assert.equal(dcSession.status, 'completed');
  } finally {
    sender?.cleanupIncompleteSessions();
    receiver?.cleanupIncompleteSessions();
    sysState.setGoogleAccount(prevAccount);
    if (prevNative === undefined) delete globalThis.window.AetherNative;
    else globalThis.window.AetherNative = prevNative;
  }
});

// --- 43. Phase 1: Session Context Sanitization & VFS Import Progress / Reversibility Tests ---
test('sanitizeSessionContext whitelists safe launch keys, strips data URIs, and preserves window context in validateSessionRecord', () => {
  const sanitized = sanitizeSessionContext({
    tab: 'displays',
    folderId: 'dir_projects',
    url: 'https://developer.mozilla.org',
    badSecret: 'token-123',
    dataPayload: 'data:text/plain;base64,SGVsbG8=',
    vfsNodeId: 'data:image/png;base64,AAAA',
    oversized: 'x'.repeat(600),
  });
  assert.deepEqual(sanitized, {
    tab: 'displays',
    folderId: 'dir_projects',
    url: 'https://developer.mozilla.org',
  });

  const rec = validateSessionRecord(
    {
      appId: 'browser',
      space: 1,
      bounds: { left: 20, top: 30, width: 900, height: 600 },
      context: { url: 'https://example.org', privateToken: 'dropme' },
    },
    [1, 2]
  );
  assert.deepEqual(rec.context, { url: 'https://example.org' });
});

test('vfs.importBrowserFiles reports per-file progress and tracks failed files without aborting valid imports', async () => {
  await ensureSeededFS();
  const destFolder = await vfs.createFolder(ROOT_IDS.DOWNLOADS, 'ProgressTest');
  const events = [];
  const fakeFiles = [
    { name: 'notes.md', type: 'text/markdown', text: async () => '# Hello Progress' },
    { name: 'broken.bin', type: 'application/octet-stream' },
    { name: 'config.json', type: 'application/json', text: async () => '{"ok":true}' },
  ];
  const imported = await vfs.importBrowserFiles(fakeFiles, destFolder.id, {
    onProgress: (ev) => events.push(ev),
  });

  assert.equal(imported.length, 2);
  assert.equal(imported.failed.length, 1);
  assert.equal(imported.failed[0].name, 'broken.bin');
  assert.ok(events.length >= 4);
  assert.equal(events[events.length - 1].done, true);
  assert.equal(events[events.length - 1].importedCount, 2);
  assert.equal(events[events.length - 1].failedCount, 1);
});

// --- 44. Phase 2: Workspace Presets, Stage Manager Groups, Spotlight Intents, Clipboard & Shortcuts ---
test('WORKSPACE_PRESETS, Stage Manager named groups, and switchStageGroup organize windows without closing them', async () => {
  assert.ok(WORKSPACE_PRESETS.some((p) => p.id === 'study'));
  assert.ok(WORKSPACE_PRESETS.some((p) => p.id === 'coding'));
  assert.equal(sanitizeStageGroupName('  All '), '');
  assert.equal(sanitizeStageGroupName('  Deep   Focus  '), 'Deep Focus');

  const prevSpaces = [...sysState.prefs.spaces];
  const prevActiveSpace = sysState.prefs.activeSpace;
  const prevDnd = sysState.prefs.dnd;
  const prevFocused = wm.focusedId;
  const prevGroups = [...wm.stageGroups];
  const prevActiveGroup = wm.activeStageGroup;

  const makeMockEl = () => ({
    classList: {
      set: new Set(),
      add(c) { this.set.add(c); },
      remove(c) { this.set.delete(c); },
      toggle(c, force) {
        const next = force !== undefined ? Boolean(force) : !this.set.has(c);
        if (next) this.set.add(c);
        else this.set.delete(c);
        return next;
      },
      contains(c) { return this.set.has(c); },
    },
    style: {},
    setAttribute() {},
    remove() {},
  });

  const w1 = {
    id: 'w_sm_1',
    appId: 'notes',
    title: 'Notes',
    space: 1,
    stageGroup: 'Main',
    minimized: false,
    bounds: { left: 10, top: 10, width: 400, height: 300 },
    el: makeMockEl(),
  };
  const w2 = {
    id: 'w_sm_2',
    appId: 'code',
    title: 'Code Studio',
    space: 1,
    stageGroup: 'Main',
    minimized: false,
    bounds: { left: 30, top: 30, width: 500, height: 360 },
    el: makeMockEl(),
  };

  try {
    wm.windows.set(w1.id, w1);
    wm.windows.set(w2.id, w2);

    assert.equal(wm.createStageGroup('Dev Lab'), 'Dev Lab');
    assert.ok(wm.getStageGroups().includes('Dev Lab'));
    assert.equal(wm.assignWindowStageGroup(w2.id, 'Dev Lab'), true);
    assert.equal(w2.stageGroup, 'Dev Lab');

    wm.switchStageGroup('Dev Lab');
    assert.equal(wm.activeStageGroup, 'Dev Lab');
    assert.equal(w1.minimized, true);
    assert.equal(w1._stageMinimized, true);
    assert.equal(w2.minimized, false);

    // Switching back to All restores stage-minimized windows without closing any
    wm.switchStageGroup('All');
    assert.equal(w1.minimized, false);
    assert.equal(wm.windows.has(w1.id), true);
    assert.equal(wm.windows.has(w2.id), true);

    assert.equal(wm.renameStageGroup('Dev Lab', 'Engineering'), true);
    assert.equal(w2.stageGroup, 'Engineering');

    const res = await wm.applyWorkspacePreset('study');
    assert.equal(res.ok, true);
    assert.equal(res.space.name, 'Study');
    assert.equal(sysState.prefs.activeSpace, res.space.id);
  } finally {
    wm.windows.delete(w1.id);
    wm.windows.delete(w2.id);
    wm.stageGroups = prevGroups;
    wm.activeStageGroup = prevActiveGroup;
    wm.focusedId = prevFocused;
    sysState.updatePref({ spaces: prevSpaces, activeSpace: prevActiveSpace, dnd: prevDnd });
  }
});

test('parseSearchIntent and searchSystemIndex prioritize Quick Actions for natural-language queries', async () => {
  await ensureSeededFS();
  const lastDocIntents = parseSearchIntent('open my last document');
  assert.ok(lastDocIntents.some((i) => i.kind === 'last-document'));

  const dlIntents = parseSearchIntent('show recent downloads');
  assert.ok(dlIntents.some((i) => i.kind === 'open-downloads'));

  const wsIntents = parseSearchIntent('switch to study workspace');
  assert.ok(wsIntents.some((i) => i.kind === 'workspace-preset' && i.presetId === 'study'));

  const results = await searchSystemIndex('show recent downloads');
  assert.equal(results[0]?.category, 'Quick Actions');
  assert.ok(results[0].items.some((it) => /Downloads/i.test(it.title)));
});

test('Universal Clipboard respects pause state and readFromSystemClipboard fails cleanly when unavailable', async () => {
  const prevTrack = sysState.prefs.clipboardTrackEnabled;
  const origClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, 'clipboard');
  try {
    sysState.updatePref({ clipboardTrackEnabled: false });
    const skipped = await captureClipboardText('should not record while paused', 'Test');
    assert.equal(skipped, null);

    Object.defineProperty(globalThis.navigator, 'clipboard', { value: undefined, configurable: true });
    const unavailable = await readFromSystemClipboard({ forceCapture: false });
    assert.equal(unavailable.ok, false);
    assert.match(unavailable.error, /unavailable/i);

    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { readText: async () => 'Copied from external clipboard' },
      configurable: true,
    });
    sysState.updatePref({ clipboardTrackEnabled: true });
    const readOk = await readFromSystemClipboard({ forceCapture: true });
    assert.equal(readOk.ok, true);
    assert.equal(readOk.item?.text, 'Copied from external clipboard');
  } finally {
    sysState.updatePref({ clipboardTrackEnabled: prevTrack });
    if (origClipboard) Object.defineProperty(globalThis.navigator, 'clipboard', origClipboard);
    else delete globalThis.navigator.clipboard;
  }
});

test('DEFAULT_SHORTCUTS includes Quick Note Alt+N binding', () => {
  const qn = DEFAULT_SHORTCUTS.find((s) => s.id === 'sc_quick_note');
  assert.ok(qn);
  assert.equal(qn.combo, 'Alt+N');
  assert.equal(qn.action, 'overlay:quicknote');
});

// --- 45. Phase 3: Live Activities, Offline Pending Sync Queue & Workspace Layout Export/Import ---
test('LiveActivityManager tracks tasks, syncs Focus and Cloud Sync states, and removes completed entries cleanly', () => {
  const mgr = new LiveActivityManager();
  mgr.upsert({ id: 'task_1', kind: 'files', title: 'Importing 1/3', subtitle: 'doc.pdf', progress: 33 });
  assert.equal(mgr.list().length, 1);
  assert.equal(mgr.list()[0].progress, 33);

  mgr.syncCloudSyncActivity({
    status: 'idle',
    pendingQueue: [{ category: 'vfs', reason: 'offline-edit' }, { category: 'notesCalendar', reason: 'offline-edit' }],
  });
  assert.ok(mgr.list().some((a) => a.id === 'cloud_sync' && /Queued Offline \(2\)/.test(a.title)));

  mgr.syncCloudSyncActivity({ status: 'idle', pendingQueue: [] });
  assert.equal(mgr.list().some((a) => a.id === 'cloud_sync'), false);

  mgr.remove('task_1');
  assert.equal(mgr.list().length, 0);
  assert.ok(liveActivities instanceof LiveActivityManager);
});

test('SyncEngine queues local edits offline/paused and supports clearing queue cleanly', () => {
  syncEngine.clearPendingQueue();
  assert.equal(syncEngine.getPendingQueue().length, 0);

  syncEngine.enqueueOfflineChange('vfs', 'offline-edit');
  syncEngine.enqueueOfflineChange('vfs', 'offline-edit-2');
  syncEngine.enqueueOfflineChange('notesCalendar', 'paused-edit');

  const q = syncEngine.getPendingQueue();
  assert.equal(q.length, 2);
  assert.equal(q.find((x) => x.category === 'vfs')?.reason, 'offline-edit-2');
  assert.equal(syncEngine.getStateSummary().pendingQueue.length, 2);

  syncEngine.clearPendingQueue();
  assert.equal(syncEngine.getPendingQueue().length, 0);
});

test('Workspace Layout exportWorkspaceLayoutJson and importWorkspaceLayoutJson preserve appearance and reject invalid JSON', () => {
  const prevLayouts = [...(sysState.prefs.savedWorkspaceLayouts || [])];
  const prevTheme = sysState.prefs.theme;
  const prevDockPos = sysState.prefs.dockPosition;
  try {
    sysState.updatePref({ theme: 'dark', dockPosition: 'left' });
    const saved = wm.saveCurrentWorkspaceLayout('Studio Setup');
    assert.equal(saved.appearance?.theme, 'dark');
    assert.equal(saved.appearance?.dockPosition, 'left');

    const json = wm.exportWorkspaceLayoutJson(saved.id);
    assert.ok(json && json.includes('zenith-workspace-layout-v1'));

    const badImport = wm.importWorkspaceLayoutJson('{not valid json');
    assert.equal(badImport.ok, false);

    const noWinsImport = wm.importWorkspaceLayoutJson(JSON.stringify({ name: 'Broken' }));
    assert.equal(noWinsImport.ok, false);

    const goodImport = wm.importWorkspaceLayoutJson(json);
    assert.equal(goodImport.ok, true);
    assert.equal(goodImport.layout.name, 'Studio Setup');
    assert.equal(goodImport.layout.appearance?.theme, 'dark');
  } finally {
    sysState.updatePref({ savedWorkspaceLayouts: prevLayouts, theme: prevTheme, dockPosition: prevDockPos });
  }
});

// --- 46. Creator Hub Visual Studio HTML Package Tests ---
test('buildVisualStudioPackageHtml emits self-contained HTML and passes validateAetherPackage', () => {
  const pkgOut = buildVisualStudioPackageHtml(
    [
      { id: 'hdr', type: 'header', title: 'Focus Counter', initialValue: 'Track daily blocks' },
      { id: 'cnt', type: 'stat', label: 'Completed', storageKey: 'daily_blocks', initialValue: '0' },
      { id: 'btn', type: 'button', label: 'Add Block', storageKey: 'daily_blocks' },
    ],
    { name: 'Focus Counter', accentColor: '#5e5ce6' }
  );

  assert.ok(pkgOut.html.includes('Focus Counter'));
  assert.ok(pkgOut.css.includes('#5e5ce6'));
  assert.ok(pkgOut.compiled.includes('<!DOCTYPE html>') || pkgOut.compiled.includes('<html'));
  assert.ok(pkgOut.compiled.includes('data-inc-key="daily_blocks"'));

  const validation = validateAetherPackage({
    format: 'aetherapp-v1',
    id: 'focus-counter-test',
    name: 'Focus Counter',
    version: '1.0.0',
    description: 'Track daily focus blocks cleanly offline.',
    category: 'Productivity',
    author: 'Tester',
    entry: { html: pkgOut.compiled },
    compatibility: { minAetherOS: '27.0.0' },
  });
  assert.equal(validation.valid, true, validation.errors?.join('; '));
});

// --- 47. Shortcuts Sensitive Confirmation Gate & Cycle Guard Tests ---
test('Shortcuts executeWorkflow gates sensitive steps behind confirmation while still blocking cycles', async () => {
  const wf = {
    id: 'wf_sensitive_gate_test',
    name: 'Workspace Prep',
    condition: 'always',
    actions: [
      { type: 'clipboard_copy', param: 'Ready for launch' },
      { type: 'notify', param: 'Done' },
    ],
  };

  assert.ok(SENSITIVE_ACTION_TYPES.has('clipboard_copy'));
  assert.equal(getSensitiveWorkflowSteps(wf).length, 1);

  const denied = await executeWorkflow(wf, { confirmFn: async () => false });
  assert.equal(denied.ok, false);
  assert.equal(denied.cancelled, true);

  let confirmCalled = false;
  const approved = await executeWorkflow(wf, {
    confirmFn: async () => {
      confirmCalled = true;
      return true;
    },
  });
  assert.equal(confirmCalled, true);
  assert.equal(approved.ok, true);

  const cyclic = await executeWorkflow(wf, {
    visitedIds: new Set(['wf_sensitive_gate_test']),
    confirmed: true,
  });
  assert.equal(cyclic.ok, false);
  assert.match(cyclic.logs[0], /cyclic/i);
});

// --- 48. Local OS Assistant Tests ---
test('Assistant extractive summarization, workflow drafting, and Spotlight/Settings query resolution work deterministically', async () => {
  const summary = summarizeTextExtractive(
    'Zenith OS runs locally offline using IndexedDB. Windows support snapping, Stage Manager, and Spaces. Siri integrates Gemini cleanly for cloud answers.',
    2
  );
  assert.equal(summary.sentencesUsed, 2);
  assert.ok(summary.summary.length > 10);

  const drafted = draftAutomationFromGoal('Switch to dark theme, open notes, and organize downloads');
  assert.ok(drafted);
  assert.ok(drafted.actions.some((a) => a.type === 'set_theme' && a.param === 'dark'));
  assert.ok(drafted.actions.some((a) => a.type === 'open_app' && a.param === 'notes'));
  assert.ok(drafted.actions.some((a) => a.type === 'organize_files' && a.param === 'downloads'));

  const res = await runAssistantQuery('Open System Settings for wallpaper', {
    getAvailableApps: () => [{ id: 'settings', name: 'System Settings', description: 'Configure OS preferences' }],
    searchSystemIndex: async () => [],
    searchSettingsIndex: () => [{ id: 'wallpaper', title: 'Wallpaper', sectionTitle: 'Personalization' }],
  });
  assert.ok(res.reply.length > 0);
  assert.ok(Array.isArray(res.actions));
  assert.ok(res.actions.some((a) => a.kind === 'app' || a.kind === 'setting'));
});

// --- 49. Desktop Environments & Workspace Modes Tests ---
test('Desktop Environments apply presets non-destructively, persist custom presets, and validate exported JSON', () => {
  const prevTheme = sysState.prefs.theme;
  const prevDockPos = sysState.prefs.dockPosition;
  const prevPinned = [...(sysState.prefs.pinnedDockIds || [])];
  try {
    assert.ok(ENVIRONMENT_PRESETS.length >= 4);
    const devPreset = ENVIRONMENT_PRESETS.find((e) => e.id === 'env_developer');
    assert.ok(devPreset);

    const applied = applyDesktopEnvironment('env_developer');
    assert.equal(applied.id, 'env_developer');
    assert.equal(sysState.prefs.dockPosition, 'left');

    const custom = saveCustomEnvironment('QA Studio', 'Test environment preset');
    assert.ok(listCustomEnvironments().some((e) => e.id === custom.id));

    const exported = exportEnvironmentJson(custom);
    assert.ok(exported.includes(ENVIRONMENT_SNAPSHOT_FORMAT));

    const bad = importEnvironmentJson('{"bad":true}');
    assert.equal(bad.ok, false);

    const good = importEnvironmentJson(exported);
    assert.equal(good.ok, true);
    assert.equal(good.environment.name, 'QA Studio');

    deleteCustomEnvironment(custom.id);
    if (good.environment?.id) deleteCustomEnvironment(good.environment.id);
  } finally {
    sysState.updatePref({ theme: prevTheme, dockPosition: prevDockPos, pinnedDockIds: prevPinned });
  }
});

// --- 50. Universal Migration Package Tests ---
test('Universal Package strips sensitive credentials on export and handles rename/skip/replace conflict policies', async () => {
  await ensureSeededFS();
  const prevPass = sysState.prefs.passcode;
  const prevGoogle = sysState.prefs.googleAccount;
  try {
    sysState.updatePref({ passcode: '1234', googleAccount: { uid: 'secret-uid', email: 'u@example.com' } });
    const pkg = await exportUniversalPackage();
    assert.equal(pkg.format, UNIVERSAL_PACKAGE_FORMAT);
    assert.equal('passcode' in pkg.preferences, false);
    assert.equal('googleAccount' in pkg.preferences, false);

    const check = validateUniversalPackage(pkg);
    assert.equal(check.valid, true);

    const skipRes = await importUniversalPackage(pkg, { conflictPolicy: 'skip', includePrefs: false });
    assert.equal(skipRes.ok, true);
    assert.equal(skipRes.conflictPolicy, 'skip');

    const renameRes = await importUniversalPackage(pkg, { conflictPolicy: 'rename', includePrefs: false });
    assert.equal(renameRes.ok, true);
    assert.equal(renameRes.conflictPolicy, 'rename');

    const replaceRes = await importUniversalPackage(pkg, { conflictPolicy: 'replace', includePrefs: false });
    assert.equal(replaceRes.ok, true);
    assert.equal(replaceRes.conflictPolicy, 'replace');
  } finally {
    sysState.updatePref({ passcode: prevPass, googleAccount: prevGoogle });
  }
});

// --- 51. Web AdSense & Siri AI Logic Tests ---
test('Web AdSense enforces valid Publisher IDs and disables ads inside Android WebView', () => {
  assert.equal(isValidAdSensePublisherId('ca-pub-1234567890123456'), true);
  assert.equal(isValidAdSensePublisherId('ca-pub-invalid'), false);
  assert.equal(isValidAdSenseSlotId('9876543210'), true);
  assert.equal(isValidAdSenseSlotId('abc'), false);

  const webPrefs = { webAdsEnabled: true, adSensePublisherId: 'ca-pub-1234567890123456' };
  assert.equal(
    shouldLoadWebAds(webPrefs, { hostname: 'appassets.androidplatform.net', protocol: 'https:' }),
    false
  );
  assert.equal(
    shouldLoadWebAds(webPrefs, { hostname: 'aetheros-27.pages.dev', protocol: 'https:' }),
    true
  );

  const status = getWebPublishingStatus(webPrefs, {
    hostname: 'appassets.androidplatform.net',
    protocol: 'https:',
    origin: 'https://appassets.androidplatform.net',
  });
  assert.equal(status.isAndroidWebView, true);
  assert.equal(status.adsActive, false);
});

test('Siri AI formats Markdown safely (XSS escaped), selects models, and resolves Firebase vs Web API key transport', () => {
  assert.ok(SIRI_MODELS.some((m) => m.id === 'gemini-3.8-flash'));

  const html = formatSiriMarkdown('Hello **World** <script>alert(1)</script>\n```js\nconst x = 1;\n```');
  assert.equal(html.includes('<script>'), false);
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('<strong>World</strong>'));
  assert.ok(html.includes('siri-code-block'));

  const prevKey = getSiriApiKey();
  try {
    setSiriApiKey('AIzaSyExampleLocalUserKey');
    assert.equal(getSiriApiKey(), 'AIzaSyExampleLocalUserKey');
    assert.equal(localStorage.getItem(SIRI_API_KEY_STORAGE), 'AIzaSyExampleLocalUserKey');

    const nativeMode = resolveSiriTransport({ hasNativeGemini: true, webApiKey: '' });
    assert.equal(nativeMode.mode, 'firebase_ai_logic');
    assert.equal(nativeMode.ready, true);

    const webKeyMode = resolveSiriTransport({ hasNativeGemini: false, webApiKey: getSiriApiKey() });
    assert.equal(webKeyMode.mode, 'web_api_key');
    assert.equal(webKeyMode.ready, true);

    setSiriApiKey('');
    const unconfMode = resolveSiriTransport({ hasNativeGemini: false, webApiKey: '' });
    assert.equal(unconfMode.mode, 'unconfigured');
    assert.equal(unconfMode.needsWebKey, true);
  } finally {
    setSiriApiKey(prevKey);
  }
});

// --- 52. Service Worker Precache Completeness & Cloudflare _headers Check ---
test('Service Worker precache covers all JS modules and _headers uses valid Permissions-Policy', () => {
  const webRoot = nodePath.resolve(import.meta.dirname, '..');
  const swSrc = nodeFs.readFileSync(nodePath.join(webRoot, 'sw.js'), 'utf8');
  for (const sub of ['core', 'apps', 'shell', 'wm']) {
    const dir = nodePath.join(webRoot, 'js', sub);
    for (const file of nodeFs.readdirSync(dir)) {
      if (!file.endsWith('.js')) continue;
      assert.ok(swSrc.includes(`./js/${sub}/${file}`), `sw.js PRECACHE_ASSETS missing ./js/${sub}/${file}`);
    }
  }

  const headersSrc = nodeFs.readFileSync(nodePath.join(webRoot, '_headers'), 'utf8');
  assert.ok(headersSrc.includes('Permissions-Policy:'));
  assert.equal(headersSrc.includes('=(*)'), false);
  assert.ok(CORE_APPS.some((a) => a.id === 'siri'));
  assert.equal(SETTINGS_CATEGORIES.length, 22);
});

// --- 53. Siri Web REST Model Discovery, Key Cleanup, and History Alternation ---
test('Siri sanitizes pasted keys, enforces user/model history alternation, extracts non-thought text, and falls back across Web Gemini models', async () => {
  assert.equal(parseSavedApiKeyInput('  GEMINI_API_KEY="AIzaSyAbc123"  '), 'AIzaSyAbc123');
  assert.equal(parseSavedApiKeyInput("'AIzaSyPlain'"), 'AIzaSyPlain');

  // History containing leading model, consecutive users (from prior failed attempt), and trailing user
  const sanitized = sanitizeSiriHistory([
    { role: 'model', text: 'stale greeting' },
    { role: 'user', text: 'first failed q' },
    { role: 'user', text: 'second q' },
    { role: 'model', text: 'answer 2' },
    { role: 'user', text: 'dangling q' },
  ]);
  assert.deepEqual(sanitized, [
    { role: 'user', text: 'first failed q\n\nsecond q' },
    { role: 'model', text: 'answer 2' },
  ]);

  assert.equal(
    extractGeminiRestText({
      candidates: [
        {
          content: {
            parts: [
              { thought: true, text: 'internal reasoning' },
              { text: 'Here is your concise answer.' },
            ],
          },
        },
      ],
    }),
    'Here is your concise answer.'
  );

  assert.equal(
    pickBestWebGeminiModel(['gemini-2.0-flash', 'gemini-2.5-flash'], 'gemini-3.8-flash'),
    'gemini-2.5-flash'
  );

  // Simulate 404 on default model -> /v1beta/models discovery -> retry on gemini-2.5-flash
  const calls = [];
  const fakeFetch = async (url, opts) => {
    calls.push({ url, method: opts?.method || 'GET' });
    if (url.includes('gemini-3.8-flash:generateContent')) {
      return {
        ok: false,
        status: 404,
        json: async () => ({ error: { message: 'models/gemini-3.8-flash is not found for API version v1beta' } }),
      };
    }
    if (url.includes('/v1beta/models?')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          models: [
            { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
          ],
        }),
      };
    }
    if (url.includes('gemini-2.5-flash:generateContent')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ content: { parts: [{ text: 'Hello from Siri on Web!' }] } }],
        }),
      };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  const reply = await callGeminiWebRest({
    prompt: 'Hello Siri',
    history: [],
    model: 'gemini-3.8-flash',
    apiKey: 'AIzaSyFakeTestKey',
    fetchFn: fakeFetch,
  });
  assert.equal(reply.text, 'Hello from Siri on Web!');
  assert.equal(reply.model, 'gemini-2.5-flash');
  assert.equal(calls.length, 3);
});

// --- 54. Screenshot App Deletion, Light Mode Surfaces, Camera Auto-Start, Quick Publish & Zenith Mail ---
test('Screenshot app is completely removed across registry, Control Center modules, icons, and Handoff connections', () => {
  assert.equal(CORE_APPS.some((a) => a.id === 'screenshot'), false);
  assert.equal(OPTIONAL_APPS.some((a) => a.id === 'screenshot'), false);
  assert.equal(CONTROL_CENTER_MODULE_DEFS.some((m) => m.id === 'screenshot'), false);
  assert.equal(Object.hasOwn(APP_ICONS, 'screenshot'), false);
  assert.equal(Object.hasOwn(APP_CONNECTIONS, 'screenshot'), false);
  for (const conn of Object.values(APP_CONNECTIONS)) {
    assert.equal(
      (conn.companions || []).some((c) => c.appId === 'screenshot'),
      false,
      `Found leftover screenshot companion under ${conn.name}`
    );
  }
});

test('Light Mode theme tokens and extension theme guard never inject dark #0f172a window backgrounds', async () => {
  const prevThemeAttr = docAttrs.get('data-theme');
  const prevSurface = styleProps.get('--surface-app');
  try {
    await dbPut(STORES.EXTENSIONS, {
      id: 'ext_midnight_slate',
      name: 'Midnight Slate',
      enabled: true,
      permissions: ['themes'],
      themeVars: {
        '--accent': '#38bdf8',
        '--accent-hover': '#0ea5e9',
        '--surface-app': 'rgba(15, 23, 42, 0.94)',
      },
    });
    docAttrs.set('data-theme', 'light');
    await applyActiveExtensions();
    const lightSurface = styleProps.get('--surface-app');
    assert.ok(lightSurface && !lightSurface.includes('15, 23, 42'), `Expected light surface, got ${lightSurface}`);

    const webRoot = nodePath.resolve(import.meta.dirname, '..');
    const tokensCss = nodeFs.readFileSync(nodePath.join(webRoot, 'css', 'tokens.css'), 'utf8');
    const windowsCss = nodeFs.readFileSync(nodePath.join(webRoot, 'css', 'windows.css'), 'utf8');
    assert.ok(tokensCss.includes('html[data-theme="light"]'));
    assert.ok(windowsCss.includes('html[data-theme="light"] .app-window'));
  } finally {
    if (prevThemeAttr == null) docAttrs.delete('data-theme');
    else docAttrs.set('data-theme', prevThemeAttr);
    if (prevSurface) styleProps.set('--surface-app', prevSurface);
    else styleProps.delete('--surface-app');
    await applyActiveExtensions();
  }
});

test('Camera app auto-starts live HD getUserMedia stream and exposes Flip, Timer, and Device Camera controls', () => {
  const webRoot = nodePath.resolve(import.meta.dirname, '..');
  const mediaSrc = nodeFs.readFileSync(nodePath.join(webRoot, 'js', 'apps', 'media-apps.js'), 'utf8');
  assert.ok(mediaSrc.includes('navigator.mediaDevices?.getUserMedia'));
  assert.ok(mediaSrc.includes('ideal: 1920'));
  assert.ok(mediaSrc.includes('id="cam-flip"'));
  assert.ok(mediaSrc.includes('id="cam-timer-btn"'));
  assert.ok(mediaSrc.includes('id="cam-native-input"'));
  assert.ok(mediaSrc.includes('startCamera();'));
});

test('Quick Publish pathways and Zenith Mail @zenithos handle normalization work reliably', () => {
  const pathwayIds = ALL_PUBLISH_PATHWAYS.map((p) => p.id);
  for (const reqId of ['html_upload', 'paste_html', 'zip_archive', 'vfs_file', 'url_wrapper', 'aetherapp_json']) {
    assert.ok(pathwayIds.includes(reqId), `Missing Quick Publish pathway ${reqId}`);
  }
  assert.equal(normalizeZenithHandle('  Yash.Dev@zenithos  '), 'yash.dev');
  assert.equal(normalizeZenithHandle('Yash <yash_dev@zenithos>'), 'yash_dev');
  assert.equal(sanitizeZenithCandidate('Alice!@#'), 'alice');
  assert.equal(formatZenithAddress('Yash.Dev'), 'yash.dev@zenithos');
});

test('Zenith OS rebrand leaves zero user-facing Lumina OS or Lumina Drive strings', () => {
  const webRoot = nodePath.resolve(import.meta.dirname, '..');
  const filesToCheck = [nodePath.join(webRoot, 'index.html')];
  for (const sub of ['core', 'apps', 'shell', 'wm']) {
    const dir = nodePath.join(webRoot, 'js', sub);
    for (const file of nodeFs.readdirSync(dir)) {
      if (file.endsWith('.js')) filesToCheck.push(nodePath.join(dir, file));
    }
  }
  for (const filePath of filesToCheck) {
    let content = nodeFs.readFileSync(filePath, 'utf8');
    if (filePath.endsWith(`${nodePath.sep}state.js`)) {
      content = content.replace("this.prefs.developerBio === 'Independent Lumina OS creator building local web utilities.'", '');
    }
    assert.equal(
      /Lumina\s+(?:OS|Drive|Mail|Sync|Share|Cloud)/i.test(content),
      false,
      `Found leftover Lumina branding in ${nodePath.relative(webRoot, filePath)}`
    );
  }
});

