// Firebase Web SDK adapter for standalone browser / Cloudflare Pages deployments
// Stays dormant when running inside the Android WebView shell (window.AetherNative).

import { bus } from './events.js';

const FIREBASE_SDK_VERSION = '11.3.1';
const FIREBASE_WEB_CONFIG = Object.freeze({
  apiKey: 'AIzaSyAMopqZkDNwfEIYMw6r4t66Yy7O2v92KtI',
  authDomain: 'gen-lang-client-0379143122.firebaseapp.com',
  projectId: 'gen-lang-client-0379143122',
  storageBucket: 'gen-lang-client-0379143122.firebasestorage.app',
  messagingSenderId: '740791592887',
  appId: '1:740791592887:android:82f46a4adf097a420b6a32',
});
const FIRESTORE_DATABASE_ID = 'ai-studio-android-zenithos-65769f13-db36-4ffe-809a-fa52c910d790';

const ALLOWED_CATEGORIES = new Set(['Productivity', 'Utilities', 'Creativity', 'Education', 'Entertainment']);
const ALLOWED_METHODS = new Set([
  'creator_studio',
  'html_upload',
  'paste_html',
  'zip_archive',
  'vfs_file',
  'url_wrapper',
  'aetherapp_json',
]);

const HANDLE_REGEX = /^[a-z0-9][a-z0-9_-]{2,31}$/;

export function normalizeZenithHandle(raw = '') {
  let s = String(raw || '').trim().toLowerCase();
  if (s.startsWith('@')) s = s.slice(1);
  if (s.includes('<') && s.includes('>')) {
    const inner = s.slice(s.indexOf('<') + 1, s.indexOf('>')).trim();
    if (inner) s = inner;
  }
  if (s.includes('@')) s = s.split('@')[0];
  return s.trim();
}

export function sanitizeZenithCandidate(raw = '') {
  return normalizeZenithHandle(raw)
    .replace(/[.\s]+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 32);
}

export function formatZenithAddress(zenithId = '') {
  const clean = normalizeZenithHandle(zenithId);
  return clean ? `${clean}@zenithos` : '';
}

function normalizeHex(hex) {
  const s = String(hex || '').trim();
  return /^#[0-9a-fA-F]{6}$/.test(s) ? s.toLowerCase() : '#0a84ff';
}

function showUiToast(title, body) {
  bus.emit('ui:toast', { title, body });
}

class WebFirebaseAdapter {
  constructor() {
    this._initialized = false;
    this._initPromise = null;
    this._sdk = null;
    this._app = null;
    this._auth = null;
    this._db = null;
    this._user = null;
    this._unsubWorkspace = null;
    this._unsubStore = null;
    this._sysState = null;
    this._cloudStore = null;
    this._lastError = '';
  }

  hasNativeBridge() {
    return typeof window !== 'undefined' && typeof window.AetherNative?.getGoogleAuthState === 'function';
  }

  isAvailable() {
    if (this.hasNativeBridge()) return false;
    if (typeof window === 'undefined' || !window.location) return false;
    const proto = String(window.location.protocol || '');
    return proto === 'https:' || proto === 'http:';
  }

  isSignedIn() {
    return Boolean(this._user);
  }

  getLastError() {
    return this._lastError;
  }

  bindRuntime({ sysState, cloudStore }) {
    if (sysState) this._sysState = sysState;
    if (cloudStore) this._cloudStore = cloudStore;
  }

  async _loadSdk() {
    if (this._sdk) return this._sdk;
    const base = `https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}`;
    const [appMod, authMod, fsMod] = await Promise.all([
      import(`${base}/firebase-app.js`),
      import(`${base}/firebase-auth.js`),
      import(`${base}/firebase-firestore.js`),
    ]);
    this._sdk = { appMod, authMod, fsMod };
    return this._sdk;
  }

  async init() {
    if (!this.isAvailable()) return false;
    if (this._initialized) return true;
    if (this._initPromise) return this._initPromise;

    this._initPromise = (async () => {
      try {
        const { appMod, authMod, fsMod } = await this._loadSdk();
        const existingApps = appMod.getApps();
        this._app = existingApps.length > 0 ? existingApps[0] : appMod.initializeApp(FIREBASE_WEB_CONFIG);
        this._auth = authMod.getAuth(this._app);
        this._db = fsMod.getFirestore(this._app, FIRESTORE_DATABASE_ID);

        try {
          await authMod.getRedirectResult(this._auth);
        } catch (redirErr) {
          this._handleAuthError(redirErr, { silentCancel: true });
        }

        authMod.onAuthStateChanged(this._auth, (user) => {
          this._onUserChanged(user);
        });

        this._initialized = true;
        this._lastError = '';
        return true;
      } catch (err) {
        this._lastError = err?.message || 'Could not load Firebase Web SDK.';
        return false;
      } finally {
        this._initPromise = null;
      }
    })();

    return this._initPromise;
  }

  _clearSubscriptions() {
    try {
      this._unsubWorkspace?.();
    } catch {}
    try {
      this._unsubStore?.();
    } catch {}
    this._unsubWorkspace = null;
    this._unsubStore = null;
  }

  _onUserChanged(user) {
    this._clearSubscriptions();
    this._user = user || null;

    if (!user) {
      this._sysState?.setGoogleAccount(null);
      return;
    }

    this._sysState?.setGoogleAccount({
      signedIn: true,
      uid: user.uid,
      displayName: user.displayName || 'Zenith User',
      email: user.email || '',
      photoUrl: user.photoURL || '',
      cloudSynced: false,
    });

    this._subscribeWorkspace(user);
    this._subscribeStoreCatalog();
  }

  async _subscribeWorkspace(user) {
    if (!this._db || !this._sdk) return;
    const { doc, onSnapshot, setDoc, serverTimestamp } = this._sdk.fsMod;
    const userRef = doc(this._db, 'users', user.uid);
    let seededOnce = false;

    this._unsubWorkspace = onSnapshot(
      userRef,
      async (snap) => {
        if (!snap.exists()) {
          if (!seededOnce) {
            seededOnce = true;
            try {
              const prefs = this._sysState?.prefs || {};
              await setDoc(userRef, {
                userId: user.uid,
                displayName: (user.displayName || 'Zenith User').slice(0, 120),
                email: (user.email || '').slice(0, 254),
                photoUrl: (user.photoURL || '').slice(0, 1024),
                theme: prefs.theme === 'light' ? 'light' : 'dark',
                accentColor: normalizeHex(prefs.accentColor),
                wallpaperId: String(prefs.wallpaperId || 'alpine-aurora').slice(0, 80),
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            } catch {}
          }
          return;
        }
        const d = snap.data() || {};
        this._sysState?.setGoogleAccount({
          signedIn: true,
          uid: user.uid,
          displayName: d.displayName || user.displayName || 'Zenith User',
          email: d.email || user.email || '',
          photoUrl: d.photoUrl || user.photoURL || '',
          cloudSynced: true,
          theme: d.theme,
          accentColor: d.accentColor,
          wallpaperId: d.wallpaperId,
        });
      },
      () => {}
    );
  }

  _subscribeStoreCatalog() {
    if (!this._db || !this._sdk) return;
    const { collection, query, where, onSnapshot } = this._sdk.fsMod;
    const q = query(collection(this._db, 'store_apps'), where('visibility', '==', 'public'));

    this._unsubStore = onSnapshot(
      q,
      (snap) => {
        const list = [];
        snap.forEach((docSnap) => {
          const d = docSnap.data() || {};
          list.push({
            id: docSnap.id,
            appId: d.appId || docSnap.id,
            authorUid: d.authorUid || '',
            authorName: d.authorName || d.developer || 'Zenith Creator',
            visibility: d.visibility || 'public',
            name: d.name || docSnap.id,
            version: d.version || '1.0.0',
            category: d.category || 'Utilities',
            iconKey: d.iconKey || 'converter',
            description: d.description || '',
            developer: d.developer || d.authorName || 'Zenith Creator',
            developerBio: d.developerBio || '',
            changelog: d.changelog || '',
            publishMethod: d.publishMethod || 'creator_studio',
            sourceUrl: d.sourceUrl || '',
            entry: { html: d.entryHtml || '' },
            files: {
              'index.html': d.filesHtml || '',
              'styles.css': d.filesCss || '',
              'app.js': d.filesJs || '',
            },
            permissions: Array.isArray(d.permissions) ? d.permissions : ['storage.app'],
            requiredServices: Array.isArray(d.requiredServices) ? d.requiredServices : ['storage', 'events', 'wm'],
            supportedFileTypes: Array.isArray(d.supportedFileTypes) ? d.supportedFileTypes : [],
            compatibility: {
              minAetherOS: d.minAetherOS || '27.0',
              platforms: ['Desktop', 'Android'],
            },
            windowConfig: {
              defaultWidth: Number(d.defaultWidth) || 640,
              defaultHeight: Number(d.defaultHeight) || 480,
              multiWindow: Boolean(d.multiWindow),
            },
            updatedAt: typeof d.updatedAt?.toMillis === 'function' ? d.updatedAt.toMillis() : Date.now(),
          });
        });
        list.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        this._cloudStore?.ingestNativeCatalog(list);
      },
      (err) => {
        this._lastError = err?.message || 'Failed to sync Cloud App Store.';
      }
    );
  }

  _handleAuthError(err, { silentCancel = false } = {}) {
    const code = String(err?.code || '');
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      if (!silentCancel) showUiToast('Google Sign-In', 'Sign-in popup was closed before completing.');
      return;
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      const msg = `Add "${host}" under Firebase Console → Authentication → Settings → Authorized domains (project ${FIREBASE_WEB_CONFIG.projectId}) to enable web Google Sign-In.`;
      this._lastError = msg;
      if (typeof window !== 'undefined' && typeof window.__showAetherAlert === 'function') {
        window.__showAetherAlert('Authorize Domain in Firebase', msg);
      } else {
        showUiToast('Domain Authorization Required', msg);
      }
      return;
    }
    const msg = err?.message || 'Google Sign-In failed.';
    this._lastError = msg;
    showUiToast('Google Sign-In Error', msg);
  }

  async signInWithGoogle() {
    if (!this.isAvailable()) return false;
    const ready = await this.init();
    if (!ready || !this._auth || !this._sdk) {
      showUiToast('Google Sign-In Unavailable', this._lastError || 'Could not reach Firebase Auth.');
      return false;
    }
    const { GoogleAuthProvider, signInWithPopup, signInWithRedirect } = this._sdk.authMod;
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    try {
      await signInWithPopup(this._auth, provider);
      return true;
    } catch (err) {
      const code = String(err?.code || '');
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        try {
          await signInWithRedirect(this._auth, provider);
          return true;
        } catch (redirErr) {
          this._handleAuthError(redirErr);
          return false;
        }
      }
      this._handleAuthError(err);
      return false;
    }
  }

  async signOut() {
    if (!this._auth || !this._sdk) return false;
    try {
      await this._sdk.authMod.signOut(this._auth);
      showUiToast('Signed Out', 'Signed out of your Google account.');
      return true;
    } catch (err) {
      showUiToast('Sign Out Failed', err?.message || 'Could not sign out.');
      return false;
    }
  }

  async syncCloudPrefs(prefs = {}) {
    if (!this._user || !this._db || !this._sdk) return false;
    try {
      const { doc, updateDoc, serverTimestamp } = this._sdk.fsMod;
      const userRef = doc(this._db, 'users', this._user.uid);
      await updateDoc(userRef, {
        theme: prefs.theme === 'light' ? 'light' : 'dark',
        accentColor: normalizeHex(prefs.accentColor),
        wallpaperId: String(prefs.wallpaperId || 'alpine-aurora').slice(0, 80),
        updatedAt: serverTimestamp(),
      });
      return true;
    } catch {
      return false;
    }
  }

  async publishStoreApp(pkg) {
    if (!this._user) {
      throw new Error('Sign in with Google first to publish to the shared Cloud App Store.');
    }
    const ready = await this.init();
    if (!ready || !this._db || !this._sdk) {
      throw new Error('Cloud App Store connection is unavailable.');
    }

    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = this._sdk.fsMod;
    let appId = String(pkg.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_');
    if (appId.length < 3) appId = `app_${Date.now().toString(36)}`;
    if (appId.length > 41) appId = appId.slice(0, 41);

    const docRef = doc(this._db, 'store_apps', appId);
    const existing = await getDoc(docRef);
    if (existing.exists() && existing.data()?.authorUid !== this._user.uid) {
      const suffix = this._user.uid.slice(0, 5).replace(/[^a-zA-Z0-9_-]/g, '') || Date.now().toString(36).slice(-4);
      appId = `${appId.slice(0, Math.max(3, 40 - suffix.length))}_${suffix}`;
    }

    const finalRef = doc(this._db, 'store_apps', appId);
    const finalSnap = appId === docRef.id ? existing : await getDoc(finalRef);

    const safeCategory = ALLOWED_CATEGORIES.has(pkg.category) ? pkg.category : 'Utilities';
    const safeMethod = ALLOWED_METHODS.has(pkg.publishMethod) ? pkg.publishMethod : 'creator_studio';
    const safeVersion = /^\d+\.\d+(\.\d+)?$/.test(String(pkg.version || '').trim()) ? String(pkg.version).trim().slice(0, 24) : '1.0.0';
    const rawHtml = pkg.entry?.html || pkg.entryHtml || pkg.files?.['index.html'] || '';
    const entryHtml = String(rawHtml).slice(0, 450000);
    if (entryHtml.length < 10) {
      throw new Error('HTML application content is too short to publish.');
    }

    const sourceUrlRaw = String(pkg.sourceUrl || '').trim();
    const safeSourceUrl = /^https?:\/\//i.test(sourceUrlRaw) ? sourceUrlRaw.slice(0, 1024) : '';
    const wc = pkg.windowConfig || {};
    const defW = Math.min(2000, Math.max(240, parseInt(wc.defaultWidth, 10) || 640));
    const defH = Math.min(1600, Math.max(200, parseInt(wc.defaultHeight, 10) || 480));

    const resolvedAuthor = String(this._user.displayName || pkg.authorName || '').trim().slice(0, 120) || 'Zenith Creator';
    const resolvedDev = String(pkg.developer || this._user.displayName || '').trim().slice(0, 120) || resolvedAuthor;
    const mutableFields = {
      authorName: resolvedAuthor,
      visibility: 'public',
      name: String(pkg.name || 'Untitled App').trim().slice(0, 80) || 'Untitled App',
      version: safeVersion,
      category: safeCategory,
      iconKey: String(pkg.iconKey || 'converter').trim().slice(0, 40) || 'converter',
      description: String(pkg.description || 'Community HTML app').trim().slice(0, 500) || 'Community HTML app',
      developer: resolvedDev,
      developerBio: String(pkg.developerBio || '').trim().slice(0, 300),
      changelog: String(pkg.changelog || '').trim().slice(0, 400),
      publishMethod: safeMethod,
      sourceUrl: safeSourceUrl,
      entryHtml,
      filesHtml: String(pkg.files?.['index.html'] || '').slice(0, 200000),
      filesCss: String(pkg.files?.['styles.css'] || '').slice(0, 100000),
      filesJs: String(pkg.files?.['app.js'] || '').slice(0, 150000),
      permissions: (Array.isArray(pkg.permissions) ? pkg.permissions : ['storage.app']).slice(0, 10).map((s) => String(s).slice(0, 60)),
      requiredServices: (Array.isArray(pkg.requiredServices) ? pkg.requiredServices : ['storage', 'events', 'wm']).slice(0, 10).map((s) => String(s).slice(0, 40)),
      supportedFileTypes: (Array.isArray(pkg.supportedFileTypes) ? pkg.supportedFileTypes : []).slice(0, 20).map((s) => String(s).slice(0, 20)),
      minAetherOS: String(pkg.compatibility?.minAetherOS || '27.0').trim().slice(0, 20) || '27.0',
      defaultWidth: defW,
      defaultHeight: defH,
      multiWindow: Boolean(wc.multiWindow),
      updatedAt: serverTimestamp(),
    };

    if (finalSnap.exists()) {
      if (finalSnap.data()?.authorUid !== this._user.uid) {
        throw new Error('Only the original creator can overwrite this App Store listing.');
      }
      await updateDoc(finalRef, mutableFields);
    } else {
      await setDoc(finalRef, {
        appId,
        authorUid: this._user.uid,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }

    return { ok: true, appId };
  }

  async unpublishStoreApp(appId) {
    if (!this._user || !this._db || !this._sdk) {
      throw new Error('Sign in with Google to unpublish from the Cloud App Store.');
    }
    const { doc, deleteDoc } = this._sdk.fsMod;
    await deleteDoc(doc(this._db, 'store_apps', appId));
    return { ok: true, appId };
  }

  _requireReady() {
    if (!this._user || !this._db || !this._sdk) {
      throw new Error('Sign in with Google first to use cloud sync or share.');
    }
    return { uid: this._user.uid, db: this._db, fsMod: this._sdk.fsMod };
  }

  _cleanDoc(snap) {
    if (!snap || !snap.exists()) return null;
    const raw = snap.data() || {};
    const out = { id: snap.id };
    for (const [k, v] of Object.entries(raw)) {
      if (v && typeof v.toMillis === 'function') out[k] = v.toMillis();
      else out[k] = v;
    }
    return out;
  }

  async registerDevice(deviceObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fsMod;
    const deviceId = String(deviceObj.deviceId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const ref = doc(db, 'users', uid, 'devices', deviceId);
    const snap = await getDoc(ref);
    const name = String(deviceObj.name || 'Browser Device').trim().slice(0, 80) || 'Browser Device';
    const platform = String(deviceObj.platform || 'Web').trim().slice(0, 40) || 'Web';
    const syncEpoch = Math.max(0, Number(deviceObj.syncEpoch || 1) | 0);
    const pairingVerified = deviceObj.pairingVerified !== false;
    if (!snap.exists()) {
      await setDoc(ref, {
        deviceId,
        userId: uid,
        name,
        platform,
        revoked: false,
        pairingVerified,
        syncEpoch,
        lastSeenAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name,
        platform,
        revoked: Boolean(snap.data()?.revoked),
        pairingVerified,
        syncEpoch,
        lastSeenAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return this._cleanDoc(await getDoc(ref));
  }

  async listDevices() {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { collection, getDocs } = fsMod;
    const snap = await getDocs(collection(db, 'users', uid, 'devices'));
    return snap.docs.map((d) => this._cleanDoc(d)).filter(Boolean);
  }

  async setDeviceRevoked(deviceIdRaw, revoked) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, updateDoc, serverTimestamp } = fsMod;
    const deviceId = String(deviceIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await updateDoc(doc(db, 'users', uid, 'devices', deviceId), {
      revoked: Boolean(revoked),
      lastSeenAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return { deviceId, revoked: Boolean(revoked) };
  }

  async saveSyncState(stateObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fsMod;
    const ref = doc(db, 'users', uid, 'sync_state', 'default');
    const snap = await getDoc(ref);
    const syncEpoch = Math.max(0, Number(stateObj.syncEpoch || 1) | 0);
    const paused = Boolean(stateObj.paused);
    const selectiveSyncJson = String(stateObj.selectiveSyncJson || '{}').slice(0, 4096);
    const lastSyncDeviceId = String(stateObj.lastSyncDeviceId || '').slice(0, 128);
    if (!snap.exists()) {
      const data = {
        docId: 'default',
        userId: uid,
        syncEpoch,
        paused,
        selectiveSyncJson,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (lastSyncDeviceId) data.lastSyncDeviceId = lastSyncDeviceId;
      await setDoc(ref, data);
    } else {
      const prevEpoch = Number(snap.data()?.syncEpoch || 0);
      const patch = {
        syncEpoch: Math.max(prevEpoch, syncEpoch),
        paused,
        selectiveSyncJson,
        updatedAt: serverTimestamp(),
      };
      if (lastSyncDeviceId) patch.lastSyncDeviceId = lastSyncDeviceId;
      await updateDoc(ref, patch);
    }
    return this._cleanDoc(await getDoc(ref));
  }

  async pullAllSyncData() {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, collection, getDoc, getDocs } = fsMod;
    const [stateSnap, devSnap, itemsSnap, histSnap, metaSnap, vaultSnap] = await Promise.all([
      getDoc(doc(db, 'users', uid, 'sync_state', 'default')),
      getDocs(collection(db, 'users', uid, 'devices')),
      getDocs(collection(db, 'users', uid, 'sync_items')),
      getDocs(collection(db, 'users', uid, 'sync_history')),
      getDoc(doc(db, 'users', uid, 'vault_meta', 'default')),
      getDocs(collection(db, 'users', uid, 'vault')),
    ]);
    return {
      syncState: this._cleanDoc(stateSnap),
      devices: devSnap.docs.map((d) => this._cleanDoc(d)).filter(Boolean),
      items: itemsSnap.docs.map((d) => this._cleanDoc(d)).filter(Boolean),
      history: histSnap.docs.map((d) => this._cleanDoc(d)).filter(Boolean),
      vaultMeta: this._cleanDoc(metaSnap),
      vaultEntries: vaultSnap.docs.map((d) => this._cleanDoc(d)).filter(Boolean),
    };
  }

  async pushSyncItem(itemObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fsMod;
    const itemId = String(itemObj.itemId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const ref = doc(db, 'users', uid, 'sync_items', itemId);
    const existing = await getDoc(ref);
    const payload = {
      revision: Math.max(1, Number(itemObj.revision || 1) | 0),
      hash: String(itemObj.hash || 'none').slice(0, 128),
      payloadJson: String(itemObj.payloadJson || '{}').slice(0, 420000),
      deviceId: String(itemObj.deviceId || 'dev').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120),
      deleted: Boolean(itemObj.deleted),
      clientUpdatedAt: Math.max(0, Number(itemObj.clientUpdatedAt || Date.now())),
      updatedAt: serverTimestamp(),
    };
    if (itemObj.previousJson) payload.previousJson = String(itemObj.previousJson).slice(0, 200000);
    if (!existing.exists()) {
      await setDoc(ref, {
        itemId,
        category: String(itemObj.category || 'settings'),
        scopeKey: String(itemObj.scopeKey || itemId).slice(0, 160),
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
    return { itemId, ok: true };
  }

  async logSyncHistory(entryObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, setDoc, serverTimestamp } = fsMod;
    const entryId = String(entryObj.entryId || `hist_${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await setDoc(doc(db, 'users', uid, 'sync_history', entryId), {
      entryId,
      deviceId: String(entryObj.deviceId || 'dev').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120),
      deviceName: String(entryObj.deviceName || 'Browser').slice(0, 80) || 'Browser',
      status: String(entryObj.status || 'success'),
      summary: String(entryObj.summary || '').slice(0, 500),
      itemsPushed: Math.max(0, Number(entryObj.itemsPushed || 0) | 0),
      itemsPulled: Math.max(0, Number(entryObj.itemsPulled || 0) | 0),
      conflictsCount: Math.max(0, Number(entryObj.conflictsCount || 0) | 0),
      createdAt: serverTimestamp(),
    });
    return { entryId, ok: true };
  }

  async saveVaultMeta(metaObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fsMod;
    const ref = doc(db, 'users', uid, 'vault_meta', 'default');
    const existing = await getDoc(ref);
    const mutable = {
      keyVersion: Math.max(1, Number(metaObj.keyVersion || 2) | 0),
      primaryVerifier: String(metaObj.primaryVerifier || '').slice(0, 2048),
      recoveryVerifier: String(metaObj.recoveryVerifier || '').slice(0, 2048),
      wrappedDekPrimary: String(metaObj.wrappedDekPrimary || '').slice(0, 4096),
      wrappedDekRecovery: String(metaObj.wrappedDekRecovery || '').slice(0, 4096),
      deviceId: String(metaObj.deviceId || 'dev').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120),
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(ref, { metaId: 'default', ...mutable, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, mutable);
    }
    return { metaId: 'default', ok: true };
  }

  async saveVaultEntry(entryObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fsMod;
    const entryId = String(entryObj.entryId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const ref = doc(db, 'users', uid, 'vault', entryId);
    const existing = await getDoc(ref);
    const mutable = {
      keyVersion: Math.max(1, Number(entryObj.keyVersion || 2) | 0),
      salt: String(entryObj.salt || '').slice(0, 512),
      iv: String(entryObj.iv || '').slice(0, 512),
      cipher: String(entryObj.cipher || '').slice(0, 65536),
      deviceId: String(entryObj.deviceId || 'dev').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120),
      deleted: Boolean(entryObj.deleted),
      clientUpdatedAt: Math.max(0, Number(entryObj.clientUpdatedAt || Date.now())),
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(ref, { entryId, ...mutable, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, mutable);
    }
    return { entryId, ok: true };
  }

  async createShareSession(sessionObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, Timestamp, serverTimestamp } = fsMod;
    const sessionId = String(sessionObj.sessionId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const ttlMs = Math.min(3600000, Math.max(30000, Number(sessionObj.ttlMs || 600000)));
    const ref = doc(db, 'share_sessions', sessionId);
    const payload = {
      sessionId,
      senderUid: uid,
      senderName: String(sessionObj.senderName || '').trim().slice(0, 120) || 'Zenith Device',
      senderDeviceId: String(sessionObj.senderDeviceId || 'dev').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'dev',
      participantUids: [uid],
      transportMode: String(sessionObj.transportMode || 'pending'),
      status: String(sessionObj.status || 'waiting'),
      manifestJson: String(sessionObj.manifestJson || '[]').slice(0, 120000),
      expiresAt: Timestamp.fromMillis(Date.now() + ttlMs),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (sessionObj.pairingCodeHash) payload.pairingCodeHash = String(sessionObj.pairingCodeHash).slice(0, 128);
    if (sessionObj.offerSdp) payload.offerSdp = String(sessionObj.offerSdp).slice(0, 65536);
    if (sessionObj.senderIceJson) payload.senderIceJson = String(sessionObj.senderIceJson).slice(0, 65536);
    await setDoc(ref, payload);
    return this._cleanDoc(await getDoc(ref));
  }

  async getShareSession(sessionIdRaw) {
    await this.init();
    const { db, fsMod } = this._requireReady();
    const { doc, getDoc } = fsMod;
    const sessionId = String(sessionIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const snap = await getDoc(doc(db, 'share_sessions', sessionId));
    return this._cleanDoc(snap);
  }

  async updateShareSession(sessionIdRaw, patchObj = {}) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, updateDoc, serverTimestamp } = fsMod;
    const sessionId = String(sessionIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const ref = doc(db, 'share_sessions', sessionId);
    const patch = { updatedAt: serverTimestamp() };
    const allowed = [
      'receiverUid', 'receiverName', 'receiverDeviceId', 'participantUids',
      'transportMode', 'status', 'manifestJson', 'offerSdp', 'answerSdp',
      'senderIceJson', 'receiverIceJson',
    ];
    for (const k of allowed) {
      if (!(k in patchObj) || patchObj[k] === undefined) continue;
      if (k === 'receiverUid') {
        patch.receiverUid = String(patchObj.receiverUid || '').trim() || uid;
      } else if (k === 'receiverName') {
        patch.receiverName = String(patchObj.receiverName || '').trim().slice(0, 120) || 'Receiver Device';
      } else if (k === 'receiverDeviceId') {
        patch.receiverDeviceId = String(patchObj.receiverDeviceId || 'dev').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'dev';
      } else if (k === 'participantUids') {
        const list = Array.isArray(patchObj.participantUids)
          ? Array.from(new Set(patchObj.participantUids.map((v) => String(v || '').trim()).filter(Boolean)))
          : [];
        if ('receiverUid' in patchObj && !list.includes(uid)) {
          list.push(uid);
        }
        patch.participantUids = list.slice(0, 2);
      } else if (patchObj[k] === null) {
        patch[k] = '';
      } else {
        patch[k] = patchObj[k];
      }
    }
    await updateDoc(ref, patch);
    return this._cleanDoc(await getDoc(ref));
  }

  subscribeShareSession(sessionIdRaw, onUpdate, onError) {
    if (!this._db || !this._sdk || !this._user) return () => {};
    const { doc, onSnapshot } = this._sdk.fsMod;
    const sessionId = String(sessionIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    return onSnapshot(
      doc(this._db, 'share_sessions', sessionId),
      (snap) => onUpdate(this._cleanDoc(snap)),
      (err) => onError?.(err?.message || 'Share listener error')
    );
  }

  async writeRelayChunk(sessionIdRaw, chunkObj) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, setDoc, serverTimestamp } = fsMod;
    const sessionId = String(sessionIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const chunkId = String(chunkObj.chunkId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || `c_${Date.now().toString(36)}`;
    const cleaned = Array.isArray(chunkObj.participantUids)
      ? Array.from(new Set(chunkObj.participantUids.map((v) => String(v || '').trim()).filter(Boolean)))
      : [];
    if (!cleaned.includes(uid)) cleaned.unshift(uid);
    const participants = cleaned.slice(0, 2);
    await setDoc(doc(db, 'share_sessions', sessionId, 'relay_chunks', chunkId), {
      chunkId,
      fileId: String(chunkObj.fileId || 'f1').slice(0, 128) || 'f1',
      chunkIndex: Math.max(0, Number(chunkObj.chunkIndex || 0) | 0),
      senderUid: uid,
      participantUids: participants,
      iv: String(chunkObj.iv || '').slice(0, 512),
      cipher: String(chunkObj.cipher || '').slice(0, 300000),
      sha256: String(chunkObj.sha256 || '').slice(0, 128),
      createdAt: serverTimestamp(),
    });
    return { chunkId, ok: true };
  }

  async listRelayChunks(sessionIdRaw) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { collection, query, where, getDocs } = fsMod;
    const sessionId = String(sessionIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const q = query(
      collection(db, 'share_sessions', sessionId, 'relay_chunks'),
      where('participantUids', 'array-contains', uid)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => this._cleanDoc(d)).filter(Boolean);
  }

  async deleteRelayChunk(sessionIdRaw, chunkIdRaw) {
    await this.init();
    const { db, fsMod } = this._requireReady();
    const { doc, deleteDoc } = fsMod;
    const sessionId = String(sessionIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
    const chunkId = String(chunkIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    await deleteDoc(doc(db, 'share_sessions', sessionId, 'relay_chunks', chunkId));
    return { ok: true };
  }

  _cleanMailDoc(snap) {
    const out = this._cleanDoc(snap);
    if (!out) return null;
    if (out.zenithId && !out.address) {
      out.address = formatZenithAddress(out.zenithId);
    }
    return out;
  }

  _displayNameForCurrentUser() {
    const u = this._user;
    if (!u) return 'Zenith User';
    const dName = String(u.displayName || '').trim().slice(0, 120);
    if (dName) return dName;
    const emailPrefix = String(u.email || '').split('@')[0]?.trim().slice(0, 120);
    return emailPrefix || 'Zenith User';
  }

  _candidateHandlesForCurrentUser(preferredRaw = '') {
    const u = this._user;
    const uidSuffix = String(u?.uid || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6) || 'user';
    const set = new Set();

    const pref = sanitizeZenithCandidate(preferredRaw);
    if (HANDLE_REGEX.test(pref)) set.add(pref);

    const emailBase = sanitizeZenithCandidate(String(u?.email || '').split('@')[0]);
    if (HANDLE_REGEX.test(emailBase)) {
      set.add(emailBase);
      const withUid = `${emailBase.slice(0, 24)}_${uidSuffix}`;
      if (HANDLE_REGEX.test(withUid)) set.add(withUid);
    }

    const nameBase = sanitizeZenithCandidate(u?.displayName || '');
    if (HANDLE_REGEX.test(nameBase)) {
      set.add(nameBase);
      const withUid = `${nameBase.slice(0, 24)}_${uidSuffix}`;
      if (HANDLE_REGEX.test(withUid)) set.add(withUid);
    }

    const fallback = `zenith_${uidSuffix}`;
    if (HANDLE_REGEX.test(fallback)) set.add(fallback);
    set.add(`u_${uidSuffix}_${Date.now().toString(36).slice(-4)}`);
    return Array.from(set);
  }

  async mailEnsureAccount(preferredHandleRaw = '') {
    await this.init();
    if (!this._user || !this._db || !this._sdk) {
      throw new Error('Sign in with Google first to use Zenith Mail.');
    }
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, updateDoc, serverTimestamp } = fsMod;
    const accRef = doc(db, 'zenith_accounts', uid);
    const accSnap = await getDoc(accRef);
    const displayName = this._displayNameForCurrentUser();
    const photoUrl = String(this._user.photoURL || '').slice(0, 1024);

    if (accSnap.exists()) {
      const currentHandle = String(accSnap.data()?.zenithId || '');
      if (HANDLE_REGEX.test(currentHandle)) {
        const idRef = doc(db, 'zenith_ids', currentHandle);
        const idSnap = await getDoc(idRef);
        if (!idSnap.exists()) {
          const handleData = {
            zenithId: currentHandle,
            ownerUid: uid,
            displayName,
            visibility: 'public',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (photoUrl) handleData.photoUrl = photoUrl;
          await setDoc(idRef, handleData);
        }
        return this._cleanMailDoc(accSnap);
      }
    }

    let chosenHandle = null;
    for (const candidate of this._candidateHandlesForCurrentUser(preferredHandleRaw)) {
      const snap = await getDoc(doc(db, 'zenith_ids', candidate));
      if (!snap.exists() || snap.data()?.ownerUid === uid) {
        chosenHandle = candidate;
        break;
      }
    }
    if (!chosenHandle) {
      chosenHandle = `zen_${uid.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5)}_${Date.now().toString(36).slice(-5)}`.slice(0, 32);
    }

    const idRef = doc(db, 'zenith_ids', chosenHandle);
    const existingIdSnap = await getDoc(idRef);
    if (!existingIdSnap.exists()) {
      const handleData = {
        zenithId: chosenHandle,
        ownerUid: uid,
        displayName,
        visibility: 'public',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) handleData.photoUrl = photoUrl;
      await setDoc(idRef, handleData);
    } else {
      const patch = {
        displayName,
        visibility: 'public',
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) patch.photoUrl = photoUrl;
      await updateDoc(idRef, patch);
    }

    if (!accSnap.exists()) {
      const accData = {
        uid,
        zenithId: chosenHandle,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) accData.photoUrl = photoUrl;
      await setDoc(accRef, accData);
    } else {
      const patch = {
        zenithId: chosenHandle,
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) patch.photoUrl = photoUrl;
      await updateDoc(accRef, patch);
    }

    return this._cleanMailDoc(await getDoc(accRef));
  }

  async mailClaimUserId(newHandleRaw) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, updateDoc, deleteDoc, serverTimestamp } = fsMod;
    const handle = normalizeZenithHandle(newHandleRaw);
    if (!HANDLE_REGEX.test(handle)) {
      throw new Error('Zenith User ID must be 3-32 characters using lowercase letters, digits, "-" or "_".');
    }

    const displayName = this._displayNameForCurrentUser();
    const photoUrl = String(this._user.photoURL || '').slice(0, 1024);

    const idRef = doc(db, 'zenith_ids', handle);
    const existingId = await getDoc(idRef);
    if (existingId.exists() && existingId.data()?.ownerUid !== uid) {
      throw new Error(`Zenith User ID "${handle}@zenithos" is already claimed by someone else.`);
    }

    const accRef = doc(db, 'zenith_accounts', uid);
    const existingAcc = await getDoc(accRef);
    const oldHandle = existingAcc.exists() && existingAcc.data()?.zenithId !== handle
      ? String(existingAcc.data()?.zenithId || '')
      : '';

    if (!existingId.exists()) {
      const handleData = {
        zenithId: handle,
        ownerUid: uid,
        displayName,
        visibility: 'public',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) handleData.photoUrl = photoUrl;
      await setDoc(idRef, handleData);
    } else {
      const patch = {
        displayName,
        visibility: 'public',
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) patch.photoUrl = photoUrl;
      await updateDoc(idRef, patch);
    }

    if (!existingAcc.exists()) {
      const accData = {
        uid,
        zenithId: handle,
        displayName,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) accData.photoUrl = photoUrl;
      await setDoc(accRef, accData);
    } else {
      const patch = {
        zenithId: handle,
        displayName,
        updatedAt: serverTimestamp(),
      };
      if (photoUrl) patch.photoUrl = photoUrl;
      await updateDoc(accRef, patch);
    }

    if (oldHandle) {
      try {
        const oldRef = doc(db, 'zenith_ids', oldHandle);
        const oldSnap = await getDoc(oldRef);
        if (oldSnap.exists() && oldSnap.data()?.ownerUid === uid) {
          await deleteDoc(oldRef);
        }
      } catch {}
    }

    return this._cleanMailDoc(await getDoc(accRef));
  }

  async mailLookupUser(queryRaw) {
    await this.init();
    const { db, fsMod } = this._requireReady();
    const { doc, getDoc } = fsMod;
    const handle = normalizeZenithHandle(queryRaw);
    if (!HANDLE_REGEX.test(handle)) return null;
    const snap = await getDoc(doc(db, 'zenith_ids', handle));
    return snap.exists() ? this._cleanMailDoc(snap) : null;
  }

  async mailListDirectory() {
    await this.init();
    const { db, fsMod } = this._requireReady();
    const { collection, query, where, getDocs } = fsMod;
    const snap = await getDocs(query(collection(db, 'zenith_ids'), where('visibility', '==', 'public')));
    return snap.docs
      .map((d) => this._cleanMailDoc(d))
      .filter(Boolean)
      .sort((a, b) => String(a.zenithId || '').localeCompare(String(b.zenithId || '')));
  }

  async mailSendMessage(payloadObj = {}) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, setDoc, serverTimestamp } = fsMod;
    const senderAcc = await this.mailEnsureAccount();
    const senderHandle = senderAcc?.zenithId || '';
    const senderName = senderAcc?.displayName || this._displayNameForCurrentUser();

    const rcptHandle = normalizeZenithHandle(payloadObj.to || payloadObj.recipientZenithId || '');
    if (!HANDLE_REGEX.test(rcptHandle)) {
      throw new Error('Enter a valid recipient Zenith User ID (e.g. username or username@zenithos).');
    }

    const rcptSnap = await getDoc(doc(db, 'zenith_ids', rcptHandle));
    if (!rcptSnap.exists()) {
      throw new Error(`No Zenith OS user found for "${rcptHandle}@zenithos".`);
    }
    const rcptData = rcptSnap.data() || {};
    const recipientUid = String(rcptData.ownerUid || '').trim();
    if (!recipientUid) {
      throw new Error('Recipient account has no active owner.');
    }
    const recipientName = String(rcptData.displayName || rcptHandle).slice(0, 120);

    const subject = String(payloadObj.subject || '(No Subject)').trim().slice(0, 300) || '(No Subject)';
    const body = String(payloadObj.body || '').slice(0, 120000);
    const attachmentName = String(payloadObj.attachmentName || '').slice(0, 160);
    const attachmentJson = String(payloadObj.attachmentJson || '').slice(0, 250000);
    const rawId = String(payloadObj.messageId || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    const msgId = rawId || `mail_${Date.now().toString(36)}_${uid.slice(0, 4)}`;

    const inboxData = {
      messageId: msgId,
      senderUid: uid,
      senderZenithId: senderHandle,
      senderName,
      recipientUid,
      recipientZenithId: rcptHandle,
      recipientName,
      subject,
      body,
      folder: 'inbox',
      read: false,
      starred: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (attachmentName) inboxData.attachmentName = attachmentName;
    if (attachmentJson) inboxData.attachmentJson = attachmentJson;
    await setDoc(doc(db, 'mail_inbox', msgId), inboxData);

    const sentRef = doc(db, 'users', uid, 'sent_mail', msgId);
    const sentData = {
      messageId: msgId,
      senderUid: uid,
      senderZenithId: senderHandle,
      senderName,
      recipientUid,
      recipientZenithId: rcptHandle,
      recipientName,
      subject,
      body,
      folder: 'sent',
      read: true,
      starred: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (attachmentName) sentData.attachmentName = attachmentName;
    if (attachmentJson) sentData.attachmentJson = attachmentJson;
    await setDoc(sentRef, sentData);

    return this._cleanDoc(await getDoc(sentRef));
  }

  async mailFetchMailboxes() {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { collection, query, where, getDocs } = fsMod;
    const [inboxSnap, sentSnap] = await Promise.all([
      getDocs(query(collection(db, 'mail_inbox'), where('recipientUid', '==', uid))),
      getDocs(collection(db, 'users', uid, 'sent_mail')),
    ]);
    return {
      inbox: inboxSnap.docs.map((d) => this._cleanDoc(d)).filter(Boolean),
      sent: sentSnap.docs.map((d) => this._cleanDoc(d)).filter(Boolean),
    };
  }

  async mailUpdateInboxMessage(messageIdRaw, patchObj = {}) {
    await this.init();
    const { db, fsMod } = this._requireReady();
    const { doc, getDoc, updateDoc, serverTimestamp } = fsMod;
    const msgId = String(messageIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!msgId) throw new Error('Invalid messageId');
    const ref = doc(db, 'mail_inbox', msgId);
    const patch = { updatedAt: serverTimestamp() };
    if ('folder' in patchObj) patch.folder = String(patchObj.folder || 'inbox');
    if ('read' in patchObj) patch.read = Boolean(patchObj.read);
    if ('starred' in patchObj) patch.starred = Boolean(patchObj.starred);
    await updateDoc(ref, patch);
    return this._cleanDoc(await getDoc(ref));
  }

  async mailDeleteInboxMessage(messageIdRaw) {
    await this.init();
    const { db, fsMod } = this._requireReady();
    const { doc, deleteDoc } = fsMod;
    const msgId = String(messageIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!msgId) throw new Error('Invalid messageId');
    await deleteDoc(doc(db, 'mail_inbox', msgId));
    return { ok: true };
  }

  async mailUpdateSentMessage(messageIdRaw, patchObj = {}) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, getDoc, updateDoc, serverTimestamp } = fsMod;
    const msgId = String(messageIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!msgId) throw new Error('Invalid messageId');
    const ref = doc(db, 'users', uid, 'sent_mail', msgId);
    const patch = { updatedAt: serverTimestamp() };
    if ('folder' in patchObj) patch.folder = String(patchObj.folder || 'sent');
    if ('read' in patchObj) patch.read = Boolean(patchObj.read);
    if ('starred' in patchObj) patch.starred = Boolean(patchObj.starred);
    await updateDoc(ref, patch);
    return this._cleanDoc(await getDoc(ref));
  }

  async mailDeleteSentMessage(messageIdRaw) {
    await this.init();
    const { uid, db, fsMod } = this._requireReady();
    const { doc, deleteDoc } = fsMod;
    const msgId = String(messageIdRaw || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    if (!msgId) throw new Error('Invalid messageId');
    await deleteDoc(doc(db, 'users', uid, 'sent_mail', msgId));
    return { ok: true };
  }

  subscribeMailInbox(onUpdate, onError) {
    if (!this._db || !this._sdk || !this._user) return () => {};
    const { collection, query, where, onSnapshot } = this._sdk.fsMod;
    const q = query(collection(this._db, 'mail_inbox'), where('recipientUid', '==', this._user.uid));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => this._cleanDoc(d)).filter(Boolean);
        onUpdate?.(list);
      },
      (err) => onError?.(err?.message || 'Mail inbox listener error')
    );
  }
}

export const webFirebase = new WebFirebaseAdapter();
