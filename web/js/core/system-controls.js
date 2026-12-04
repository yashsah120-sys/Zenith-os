// Unified System Controls Registry & Honest Capability Bridge

export const SYSTEM_CONTROL_DEFS = Object.freeze([
  {
    id: 'wifi',
    label: 'Network Mode',
    category: 'connectivity',
    prefKey: 'wifi',
    capabilityNote: 'Toggles Zenith OS workspace network mode or opens Android Wi-Fi Settings on APK.',
  },
  {
    id: 'bluetooth',
    label: 'Bluetooth',
    category: 'connectivity',
    prefKey: 'bluetooth',
    capabilityNote: 'Uses Web Bluetooth user-initiated pairing when supported, or opens Android Bluetooth Settings.',
  },
  {
    id: 'dnd',
    label: 'Do Not Disturb',
    category: 'notifications',
    prefKey: 'dnd',
    capabilityNote: 'Silences popup alerts while archiving messages in Notification Center.',
  },
  {
    id: 'theme',
    label: 'Appearance',
    category: 'display',
    prefKey: 'theme',
    capabilityNote: 'Cycles Dark, Light, and Auto (host system) themes.',
  },
  {
    id: 'brightness',
    label: 'Display Brightness',
    category: 'display',
    prefKey: 'brightness',
    min: 35,
    max: 100,
    capabilityNote: 'Controls Zenith OS workspace software dimmer overlay.',
  },
  {
    id: 'volume',
    label: 'System Sound',
    category: 'audio',
    prefKey: 'volume',
    min: 0,
    max: 100,
    capabilityNote: 'Controls Web Audio UI chimes and supported in-app media output levels.',
  },
  {
    id: 'lowPowerMode',
    label: 'Low-Power Mode',
    category: 'performance',
    prefKey: 'lowPowerMode',
    capabilityNote: 'Reduces motion effects, dock magnification, and background polling.',
  },
  {
    id: 'highContrast',
    label: 'High Contrast',
    category: 'accessibility',
    prefKey: 'highContrast',
    capabilityNote: 'Increases border and text contrast across Zenith OS surfaces.',
  },
  {
    id: 'reducedMotion',
    label: 'Reduce Motion',
    category: 'accessibility',
    prefKey: 'reducedMotion',
    capabilityNote: 'Minimizes window, dock, and overlay animations.',
  },
  {
    id: 'stageManagerEnabled',
    label: 'Stage Manager',
    category: 'multitasking',
    prefKey: 'stageManagerEnabled',
    capabilityNote: 'Displays the side window switcher strip on wide screens.',
  },
]);

function parseNativeHardware(nativeBridge) {
  if (!nativeBridge || typeof nativeBridge.getSystemHardwareStatus !== 'function') return null;
  try {
    const raw = nativeBridge.getSystemHardwareStatus();
    if (!raw) return null;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function formatTransportLabel(transport, effectiveType) {
  const t = String(transport || '').toLowerCase();
  if (t === 'wifi') return 'Wi-Fi';
  if (t === 'cellular') return 'Cellular';
  if (t === 'ethernet') return 'Ethernet';
  if (t === 'bluetooth') return 'Bluetooth PAN';
  if (t === 'none') return 'No Active Link';
  if (effectiveType) return String(effectiveType).toUpperCase();
  return 'Standard Web';
}

export function getSystemCapabilities({
  nav = typeof navigator !== 'undefined' ? navigator : null,
  win = typeof window !== 'undefined' ? window : null,
  nativeBridge = typeof window !== 'undefined' ? window.AetherNative : null,
} = {}) {
  const nativeHw = parseNativeHardware(nativeBridge);
  const hasNativeWifiSettings = typeof nativeBridge?.openWifiSettings === 'function';
  const hasNativeBluetoothSettings = typeof nativeBridge?.openBluetoothSettings === 'function';
  const hasNativeDeviceSettings = typeof nativeBridge?.openDeviceSettings === 'function';
  const hasWebBluetooth = Boolean(nav && 'bluetooth' in nav && nav.bluetooth);
  const hasDisplayCapture = Boolean(nav?.mediaDevices && typeof nav.mediaDevices.getDisplayMedia === 'function');
  const hasBatteryApi = Boolean(nav && typeof nav.getBattery === 'function');
  const notificationPermission =
    typeof Notification !== 'undefined' && Notification?.permission ? Notification.permission : 'unsupported';

  const hostOnline = nativeHw && typeof nativeHw.online === 'boolean' ? nativeHw.online : nav?.onLine !== false;
  const connectionLabel = formatTransportLabel(nativeHw?.transport, nav?.connection?.effectiveType);

  let bluetoothControlMode = 'unavailable';
  if (hasNativeBluetoothSettings) bluetoothControlMode = 'native-settings';
  else if (hasWebBluetooth) bluetoothControlMode = 'web-bluetooth';

  const wifiControlMode = hasNativeWifiSettings ? 'native-settings' : 'workspace-offline-toggle';

  return {
    platform: nativeHw?.platform || (win?.matchMedia?.('(pointer: coarse)')?.matches ? 'mobile-web' : 'desktop-web'),
    hostOnline,
    connectionLabel,
    hasNativeBridge: Boolean(hasNativeWifiSettings || hasNativeBluetoothSettings || nativeHw),
    hasNativeWifiSettings,
    hasNativeBluetoothSettings,
    hasNativeDeviceSettings,
    wifiControlMode,
    hasWebBluetooth,
    bluetoothControlMode,
    hasDisplayCapture,
    hasBatteryApi,
    notificationPermission,
    nativeHardware: nativeHw,
  };
}

export async function readSystemHardwareStatus({
  nav = typeof navigator !== 'undefined' ? navigator : null,
  win = typeof window !== 'undefined' ? window : null,
  nativeBridge = typeof window !== 'undefined' ? window.AetherNative : null,
} = {}) {
  const caps = getSystemCapabilities({ nav, win, nativeBridge });
  const nh = caps.nativeHardware;
  if (nh && typeof nh.batteryLevel === 'number' && Number.isFinite(nh.batteryLevel)) {
    return {
      online: caps.hostOnline,
      connectionLabel: caps.connectionLabel,
      batteryAvailable: true,
      batteryLevel: Math.max(0, Math.min(100, Math.round(nh.batteryLevel))),
      batteryCharging: Boolean(nh.batteryCharging),
      source: 'android-native',
    };
  }
  if (nav && typeof nav.getBattery === 'function') {
    try {
      const bat = await nav.getBattery();
      if (bat && typeof bat.level === 'number' && Number.isFinite(bat.level)) {
        return {
          online: caps.hostOnline,
          connectionLabel: caps.connectionLabel,
          batteryAvailable: true,
          batteryLevel: Math.max(0, Math.min(100, Math.round(bat.level * 100))),
          batteryCharging: Boolean(bat.charging),
          source: 'web-battery-api',
        };
      }
    } catch {
      // Fall through to unavailable
    }
  }
  return {
    online: caps.hostOnline,
    connectionLabel: caps.connectionLabel,
    batteryAvailable: false,
    batteryLevel: null,
    batteryCharging: false,
    source: 'unavailable',
  };
}

export function openNativeDeviceSettings(kind, { nativeBridge = typeof window !== 'undefined' ? window.AetherNative : null } = {}) {
  if (!nativeBridge) {
    return {
      ok: false,
      status: 'unsupported',
      message: 'Host OS hardware settings cannot be opened directly from a sandboxed web browser.',
    };
  }
  try {
    if (kind === 'wifi' && typeof nativeBridge.openWifiSettings === 'function') {
      nativeBridge.openWifiSettings();
      return { ok: true, status: 'opened-native', message: 'Opened Android Wi-Fi Settings.' };
    }
    if (kind === 'bluetooth' && typeof nativeBridge.openBluetoothSettings === 'function') {
      nativeBridge.openBluetoothSettings();
      return { ok: true, status: 'opened-native', message: 'Opened Android Bluetooth Settings.' };
    }
    if (typeof nativeBridge.openDeviceSettings === 'function') {
      nativeBridge.openDeviceSettings();
      return { ok: true, status: 'opened-native', message: 'Opened Android Device Settings.' };
    }
  } catch (err) {
    return { ok: false, status: 'error', message: err?.message || 'Unable to launch Android Settings.' };
  }
  return {
    ok: false,
    status: 'unsupported',
    message: 'Android Settings launcher is unavailable in this environment.',
  };
}

export async function requestWebBluetoothDevice({ nav = typeof navigator !== 'undefined' ? navigator : null } = {}) {
  if (!nav?.bluetooth || typeof nav.bluetooth.requestDevice !== 'function') {
    return {
      ok: false,
      status: 'unsupported',
      message: 'Web Bluetooth device discovery is not exposed in this browser or WebView.',
    };
  }
  try {
    const device = await nav.bluetooth.requestDevice({ acceptAllDevices: true });
    return {
      ok: true,
      status: 'selected',
      device: {
        id: device?.id || 'device',
        name: device?.name || 'Unnamed Bluetooth Device',
        connected: Boolean(device?.gatt?.connected),
      },
      message: `Selected "${device?.name || 'Bluetooth Device'}".`,
    };
  } catch (err) {
    const cancelled = err?.name === 'NotFoundError' || err?.name === 'AbortError';
    return {
      ok: false,
      status: cancelled ? 'cancelled' : 'error',
      message: cancelled ? 'Bluetooth device picker dismissed.' : err?.message || 'Bluetooth scan failed.',
    };
  }
}

export function applySystemControlAction(
  actionId,
  value,
  {
    state,
    nav = typeof navigator !== 'undefined' ? navigator : null,
    win = typeof window !== 'undefined' ? window : null,
    nativeBridge = typeof window !== 'undefined' ? window.AetherNative : null,
  } = {}
) {
  if (!state || typeof state.updatePref !== 'function' || !state.prefs) {
    return { ok: false, status: 'error', message: 'System state manager is unavailable.' };
  }
  const caps = getSystemCapabilities({ nav, win, nativeBridge });
  const p = state.prefs;

  if (actionId === 'wifi') {
    const next = typeof value === 'boolean' ? value : !p.wifi;
    state.updatePref({ wifi: next });
    return {
      ok: true,
      status: next ? 'workspace-online' : 'workspace-offline',
      simulatedOnly: !caps.hasNativeWifiSettings,
      updatedPrefs: { wifi: next },
      message: next
        ? `Zenith workspace network mode enabled (${caps.connectionLabel}).`
        : 'Zenith workspace switched to Offline Mode (host OS Wi-Fi radio unchanged).',
    };
  }

  if (actionId === 'open-wifi-settings' || actionId === 'open-bluetooth-settings' || actionId === 'open-device-settings') {
    const kind = actionId === 'open-wifi-settings' ? 'wifi' : actionId === 'open-bluetooth-settings' ? 'bluetooth' : 'device';
    return openNativeDeviceSettings(kind, { nativeBridge });
  }

  if (actionId === 'bluetooth') {
    if (!caps.hasWebBluetooth && !caps.hasNativeBluetoothSettings) {
      return {
        ok: false,
        status: 'unsupported',
        simulatedOnly: false,
        message: 'Bluetooth hardware control is not exposed to web apps in this browser.',
      };
    }
    const next = typeof value === 'boolean' ? value : !p.bluetooth;
    state.updatePref({ bluetooth: next });
    return {
      ok: true,
      status: caps.hasNativeBluetoothSettings ? 'native-available' : next ? 'web-bt-ready' : 'web-bt-off',
      simulatedOnly: false,
      updatedPrefs: { bluetooth: next },
      message: next
        ? caps.hasWebBluetooth
          ? 'Web Bluetooth user-initiated discovery enabled.'
          : 'Bluetooth preference enabled; use Device Bluetooth Settings for OS pairing.'
        : 'Zenith Bluetooth discovery indicator turned off.',
    };
  }

  if (actionId === 'theme') {
    const order = ['dark', 'light', 'auto'];
    const next =
      typeof value === 'string' && order.includes(value)
        ? value
        : order[(order.indexOf(order.includes(p.theme) ? p.theme : 'dark') + 1) % order.length];
    state.updatePref({ theme: next });
    return {
      ok: true,
      status: 'updated',
      updatedPrefs: { theme: next },
      message: `Appearance set to ${next}.`,
    };
  }

  if (actionId === 'brightness') {
    const num = Math.max(35, Math.min(100, Math.round(Number(value))));
    if (!Number.isFinite(num)) return { ok: false, status: 'invalid', message: 'Invalid brightness value.' };
    state.updatePref({ brightness: num });
    return {
      ok: true,
      status: 'updated',
      updatedPrefs: { brightness: num },
      message: `Workspace brightness set to ${num}%.`,
    };
  }

  if (actionId === 'volume') {
    const num = Math.max(0, Math.min(100, Math.round(Number(value))));
    if (!Number.isFinite(num)) return { ok: false, status: 'invalid', message: 'Invalid volume value.' };
    state.updatePref({ volume: num });
    return {
      ok: true,
      status: 'updated',
      updatedPrefs: { volume: num },
      message: `System UI volume set to ${num}%.`,
    };
  }

  if (['dnd', 'lowPowerMode', 'highContrast', 'reducedMotion', 'stageManagerEnabled'].includes(actionId)) {
    const next = typeof value === 'boolean' ? value : !p[actionId];
    state.updatePref({ [actionId]: next });
    return {
      ok: true,
      status: 'updated',
      updatedPrefs: { [actionId]: next },
      message: `${actionId} ${next ? 'enabled' : 'disabled'}.`,
    };
  }

  return { ok: false, status: 'unknown-action', message: `Unknown system control action: ${actionId}` };
}
