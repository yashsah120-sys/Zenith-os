import { prefsStorage } from './storage.js';

const CACHE_KEY = 'zenith_weather_cache_v1';
const LOCATION_KEY = 'zenith_weather_location_v1';

const WMO_DESCRIPTIONS = {
  0: ['Clear Sky', '☀'],
  1: ['Mainly Clear', '🌤'],
  2: ['Partly Cloudy', '⛅'],
  3: ['Overcast', '☁'],
  45: ['Fog', '🌫'],
  48: ['Rime Fog', '🌫'],
  51: ['Light Drizzle', '🌦'],
  53: ['Drizzle', '🌦'],
  55: ['Dense Drizzle', '🌧'],
  61: ['Light Rain', '🌧'],
  63: ['Moderate Rain', '🌧'],
  65: ['Heavy Rain', '⛈'],
  71: ['Light Snow', '🌨'],
  73: ['Snow', '❄'],
  75: ['Heavy Snow', '❄'],
  80: ['Rain Showers', '🌦'],
  81: ['Showers', '🌧'],
  95: ['Thunderstorm', '⛈'],
};

export function describeWmo(code) {
  return WMO_DESCRIPTIONS[code] || ['Variable Conditions', '🌤'];
}

export function getSavedWeatherLocation() {
  return prefsStorage.get(LOCATION_KEY, {
    name: 'San Francisco',
    country: 'US',
    latitude: 37.7749,
    longitude: -122.4194,
  });
}

export function saveWeatherLocation(loc) {
  prefsStorage.set(LOCATION_KEY, loc);
  prefsStorage.set(CACHE_KEY, null);
}

export function getCachedWeather() {
  return prefsStorage.get(CACHE_KEY, null);
}

export async function searchCities(query) {
  const q = (query || '').trim();
  if (!q) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=6&language=en&format=json`;
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`City lookup failed (${resp.status})`);
  const data = await resp.json();
  return (data.results || []).map((r) => ({
    name: r.name,
    country: r.country_code || r.country || '',
    admin1: r.admin1 || '',
    latitude: r.latitude,
    longitude: r.longitude,
  }));
}

export async function fetchWeatherForLocation(loc = getSavedWeatherLocation(), force = false) {
  const cached = getCachedWeather();
  if (!force && cached && cached.locKey === `${loc.latitude},${loc.longitude}` && Date.now() - cached.fetchedAt < 10 * 60 * 1000) {
    return cached;
  }
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(loc.latitude)}&longitude=${encodeURIComponent(loc.longitude)}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=5`;

  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Open-Meteo HTTP ${resp.status}`);
  const data = await resp.json();
  const result = {
    locKey: `${loc.latitude},${loc.longitude}`,
    location: loc,
    fetchedAt: Date.now(),
    current: data.current,
    daily: data.daily,
  };
  prefsStorage.set(CACHE_KEY, result);
  return result;
}
