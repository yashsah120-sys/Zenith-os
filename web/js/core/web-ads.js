// Web Publishing & Optional Google AdSense Integration for Zenith OS
// Strictly isolated from Android WebView (appassets.androidplatform.net) and non-HTTP(S) hosts.

const ADSENSE_SCRIPT_ID = 'zenith-adsense-script';
let adScriptRequested = false;

export function isValidAdSensePublisherId(id) {
  return /^ca-pub-\d{16}$/.test(String(id || '').trim());
}

export function isValidAdSenseSlotId(slot) {
  return /^\d{6,16}$/.test(String(slot || '').trim());
}

export function isAndroidWebViewHost(hostname) {
  const host = hostname !== undefined
    ? String(hostname)
    : typeof location !== 'undefined' && location?.hostname
    ? location.hostname
    : '';
  return host === 'appassets.androidplatform.net';
}

export function shouldLoadWebAds(prefs = {}, env = {}) {
  const hostname =
    env.hostname !== undefined
      ? String(env.hostname)
      : typeof location !== 'undefined' && location?.hostname
      ? location.hostname
      : '';
  const protocol =
    env.protocol !== undefined
      ? String(env.protocol)
      : typeof location !== 'undefined' && location?.protocol
      ? location.protocol
      : '';

  if (isAndroidWebViewHost(hostname)) return false;
  if (protocol && protocol !== 'https:' && protocol !== 'http:') return false;
  if (!prefs?.webAdsEnabled) return false;
  return isValidAdSensePublisherId(prefs?.adSensePublisherId);
}

export function getWebPublishingStatus(prefs = {}, env = {}) {
  const hostname =
    env.hostname !== undefined
      ? String(env.hostname)
      : typeof location !== 'undefined' && location?.hostname
      ? location.hostname
      : 'local-test';
  const protocol =
    env.protocol !== undefined
      ? String(env.protocol)
      : typeof location !== 'undefined' && location?.protocol
      ? location.protocol
      : '';
  const origin =
    env.origin !== undefined
      ? String(env.origin)
      : typeof location !== 'undefined' && location?.origin
      ? location.origin
      : 'unknown';

  const isWebView = isAndroidWebViewHost(hostname);
  const isHttp = protocol === 'https:' || protocol === 'http:';
  const pubId = String(prefs?.adSensePublisherId || '').trim();
  const publisherIdValid = isValidAdSensePublisherId(pubId);
  const adsActive = shouldLoadWebAds(prefs, { hostname, protocol });

  let reason = 'Web ads are disabled.';
  if (isWebView) reason = 'Running inside bundled Android WebView — web ads are strictly disabled.';
  else if (!isHttp) reason = 'Web ads require a live HTTP(S) web deployment.';
  else if (!prefs?.webAdsEnabled) reason = 'Enable Web Advertising in System Settings after configuring your AdSense Publisher ID.';
  else if (!publisherIdValid) reason = 'Enter a valid Google AdSense Publisher ID (ca-pub-XXXXXXXXXXXXXXXX) to activate live ads.';
  else reason = `AdSense script enabled for ${origin}.`;

  return {
    hostOrigin: origin,
    hostname,
    isAndroidWebView: isWebView,
    isHttpOrigin: isHttp,
    adsEnabled: Boolean(prefs?.webAdsEnabled),
    publisherId: pubId,
    publisherIdValid,
    adsActive,
    reason,
  };
}

export function initWebAds(prefs = {}, env = {}) {
  if (!shouldLoadWebAds(prefs, env)) return { loaded: false, reason: 'conditions-not-met' };
  if (typeof document === 'undefined' || !document.head) return { loaded: false, reason: 'no-dom' };

  const pubId = String(prefs.adSensePublisherId).trim();
  const existing = document.getElementById(ADSENSE_SCRIPT_ID);
  if (existing || adScriptRequested) return { loaded: true, alreadyLoaded: true, publisherId: pubId };

  adScriptRequested = true;
  const script = document.createElement('script');
  script.id = ADSENSE_SCRIPT_ID;
  script.async = true;
  script.crossOrigin = 'anonymous';
  script.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(pubId)}`;
  document.head.appendChild(script);
  return { loaded: true, publisherId: pubId };
}

export function renderAdBannerSlot(containerEl, prefs = {}, env = {}) {
  if (!containerEl) return false;
  if (!shouldLoadWebAds(prefs, env) || !isValidAdSenseSlotId(prefs?.adSenseSlotId)) {
    containerEl.innerHTML = '';
    return false;
  }
  const pubId = String(prefs.adSensePublisherId).trim();
  const slotId = String(prefs.adSenseSlotId).trim();
  containerEl.innerHTML = `
    <ins class="adsbygoogle"
         style="display:block;min-height:60px;"
         data-ad-client="${pubId}"
         data-ad-slot="${slotId}"
         data-ad-format="auto"
         data-full-width-responsive="true"></ins>
  `;
  try {
    if (typeof window !== 'undefined') {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    }
  } catch {}
  return true;
}
