// Original SVG icons crafted for Zenith OS (no copyrighted brand assets)

const squircle = (bg1, bg2, inner) => `
<svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="g_${bg1.slice(1)}_${bg2.slice(1)}" x1="0" y1="0" x2="64" y2="64" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="56" height="56" rx="15" fill="url(#g_${bg1.slice(1)}_${bg2.slice(1)})"/>
  <rect x="4.5" y="4.5" width="55" height="55" rx="14.5" stroke="rgba(255,255,255,0.28)" stroke-width="1"/>
  ${inner}
</svg>`;

export const APP_ICONS = {
  finder: squircle('#38bdf8', '#0284c7', `
    <path d="M15 24C15 21.8 16.8 20 19 20H27L31 24H45C47.2 24 49 25.8 49 28V43C49 45.2 47.2 47 45 47H19C16.8 47 15 45.2 15 43V24Z" fill="#e0f2fe"/>
    <path d="M15 28H49V43C49 45.2 47.2 47 45 47H19C16.8 47 15 45.2 15 43V28Z" fill="#bae6fd"/>
    <circle cx="26" cy="37" r="2" fill="#0369a1"/><circle cx="38" cy="37" r="2" fill="#0369a1"/>
    <path d="M27 42C29.5 44 34.5 44 37 42" stroke="#0369a1" stroke-width="2.2" stroke-linecap="round"/>
  `),
  browser: squircle('#60a5fa', '#2563eb', `
    <circle cx="32" cy="32" r="18" fill="rgba(255,255,255,0.18)" stroke="#fff" stroke-width="2"/>
    <path d="M39 25L34.5 34.5L25 39L29.5 29.5L39 25Z" fill="#fff"/>
    <path d="M39 25L34.5 34.5L29.5 29.5L39 25Z" fill="#ef4444"/>
  `),
  mail: squircle('#3b82f6', '#1d4ed8', `
    <rect x="14" y="20" width="36" height="24" rx="4" fill="#eff6ff"/>
    <path d="M15 22L32 35L49 22" stroke="#2563eb" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  `),
  music: squircle('#fb7185', '#e11d48', `
    <path d="M25 41V22L44 18V37" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="21" cy="42" r="4.5" fill="#fff"/>
    <circle cx="40" cy="38" r="4.5" fill="#fff"/>
  `),
  notes: squircle('#fbbf24', '#f59e0b', `
    <rect x="17" y="15" width="30" height="34" rx="5" fill="#fffbeb"/>
    <path d="M17 20C17 17.2 19.2 15 22 15H42C44.8 15 47 17.2 47 20V23H17V20Z" fill="#fcd34d"/>
    <line x1="22" y1="29" x2="42" y2="29" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="22" y1="35" x2="42" y2="35" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="22" y1="41" x2="34" y2="41" stroke="#d97706" stroke-width="2.2" stroke-linecap="round"/>
  `),
  calendar: squircle('#f87171', '#dc2626', `
    <rect x="16" y="16" width="32" height="32" rx="6" fill="#fff"/>
    <path d="M16 22C16 18.7 18.7 16 22 16H42C45.3 16 48 18.7 48 22V26H16V22Z" fill="#ef4444"/>
    <text x="32" y="42" text-anchor="middle" fill="#1e293b" font-size="16" font-weight="800" font-family="sans-serif">22</text>
  `),
  calculator: squircle('#334155', '#0f172a', `
    <rect x="18" y="14" width="28" height="10" rx="3" fill="#94a3b8" fill-opacity="0.35"/>
    <circle cx="23" cy="31" r="3" fill="#e2e8f0"/><circle cx="32" cy="31" r="3" fill="#e2e8f0"/><circle cx="41" cy="31" r="3" fill="#f97316"/>
    <circle cx="23" cy="40" r="3" fill="#e2e8f0"/><circle cx="32" cy="40" r="3" fill="#e2e8f0"/><circle cx="41" cy="40" r="3" fill="#f97316"/>
    <circle cx="23" cy="48" r="3" fill="#e2e8f0"/><circle cx="32" cy="48" r="3" fill="#e2e8f0"/><circle cx="41" cy="48" r="3" fill="#f97316"/>
  `),
  photos: squircle('#ec4899', '#8b5cf6', `
    <circle cx="32" cy="24" r="7" fill="#fb7185" fill-opacity="0.9"/>
    <circle cx="40" cy="32" r="7" fill="#fbbf24" fill-opacity="0.9"/>
    <circle cx="32" cy="40" r="7" fill="#34d399" fill-opacity="0.9"/>
    <circle cx="24" cy="32" r="7" fill="#38bdf8" fill-opacity="0.9"/>
    <circle cx="32" cy="32" r="4" fill="#fff"/>
  `),
  preview: squircle('#2dd4bf', '#0d9488', `
    <rect x="16" y="16" width="24" height="30" rx="4" fill="#f0fdfa"/>
    <circle cx="38" cy="38" r="10" fill="#134e4a" stroke="#fff" stroke-width="2.5"/>
    <line x1="45" y1="45" x2="51" y2="51" stroke="#fff" stroke-width="3.5" stroke-linecap="round"/>
  `),
  textedit: squircle('#818cf8', '#4f46e5', `
    <rect x="17" y="14" width="30" height="36" rx="5" fill="#eef2ff"/>
    <line x1="22" y1="23" x2="42" y2="23" stroke="#4f46e5" stroke-width="2.4" stroke-linecap="round"/>
    <line x1="22" y1="30" x2="42" y2="30" stroke="#6366f1" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="22" y1="37" x2="36" y2="37" stroke="#6366f1" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M37 44L47 34L50 37L40 47H37V44Z" fill="#f59e0b"/>
  `),
  terminal: squircle('#1e293b', '#090d16', `
    <path d="M18 24L27 32L18 40" stroke="#38bdf8" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="31" y1="40" x2="45" y2="40" stroke="#f8fafc" stroke-width="3.4" stroke-linecap="round"/>
  `),
  settings: squircle('#64748b', '#334155', `
    <circle cx="32" cy="32" r="14" stroke="#e2e8f0" stroke-width="4" stroke-dasharray="5 3"/>
    <circle cx="32" cy="32" r="6" fill="#38bdf8"/>
  `),
  monitor: squircle('#22c55e', '#15803d', `
    <polyline points="14,35 23,35 28,21 35,44 40,30 50,30" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
  `),
  appstore: squircle('#0ea5e9', '#1d4ed8', `
    <path d="M32 16L45 45H39L32 29L25 45H19L32 16Z" fill="#fff"/>
    <line x1="22" y1="38" x2="42" y2="38" stroke="#bae6fd" stroke-width="3" stroke-linecap="round"/>
  `),
  shortcuts: squircle('#7c3aed', '#4c1d95', `
    <rect x="16" y="18" width="22" height="14" rx="5" fill="#c4b5fd" transform="rotate(-12 16 18)"/>
    <rect x="24" y="30" width="22" height="14" rx="5" fill="#38bdf8" transform="rotate(-12 24 30)"/>
  `),
  creatorhub: squircle('#06b6d4', '#0e7490', `
    <path d="M22 25L15 32L22 39" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M42 25L49 32L42 39" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="35" y1="21" x2="29" y2="43" stroke="#bae6fd" stroke-width="3" stroke-linecap="round"/>
  `),
  launchpad: squircle('#6366f1', '#06b6d4', `
    <rect x="17" y="17" width="8" height="8" rx="2.5" fill="#fff"/>
    <rect x="28" y="17" width="8" height="8" rx="2.5" fill="#bae6fd"/>
    <rect x="39" y="17" width="8" height="8" rx="2.5" fill="#fff"/>
    <rect x="17" y="28" width="8" height="8" rx="2.5" fill="#bae6fd"/>
    <rect x="28" y="28" width="8" height="8" rx="2.5" fill="#fff"/>
    <rect x="39" y="28" width="8" height="8" rx="2.5" fill="#bae6fd"/>
    <rect x="17" y="39" width="8" height="8" rx="2.5" fill="#fff"/>
    <rect x="28" y="39" width="8" height="8" rx="2.5" fill="#bae6fd"/>
    <rect x="39" y="39" width="8" height="8" rx="2.5" fill="#fff"/>
  `),
  sketchpad: squircle('#f43f5e', '#be123c', `
    <path d="M20 42C24 26 34 22 44 24C39 34 32 42 20 42Z" fill="#ffe4e6"/>
    <circle cx="24" cy="24" r="4" fill="#fde047"/>
  `),
  focus: squircle('#f97316', '#c2410c', `
    <circle cx="32" cy="34" r="14" stroke="#fff" stroke-width="3"/>
    <path d="M32 26V34L38 38" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <line x1="28" y1="15" x2="36" y2="15" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
  `),
  worldclock: squircle('#14b8a6', '#0f766e', `
    <circle cx="32" cy="32" r="15" stroke="#fff" stroke-width="2.5"/>
    <ellipse cx="32" cy="32" rx="7" ry="15" stroke="#ccfbf1" stroke-width="1.8"/>
    <line x1="17" y1="32" x2="47" y2="32" stroke="#ccfbf1" stroke-width="1.8"/>
  `),
  converter: squircle('#a855f7', '#6d28d9', `
    <path d="M19 26H43L37 20" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M45 38H21L27 44" stroke="#e9d5ff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
  `),
  kanban: squircle('#10b981', '#047857', `
    <rect x="16" y="18" width="9" height="28" rx="2.5" fill="#ecfdf5"/>
    <rect x="28" y="18" width="9" height="20" rx="2.5" fill="#a7f3d0"/>
    <rect x="40" y="18" width="9" height="24" rx="2.5" fill="#ecfdf5"/>
  `),
  flashcards: squircle('#eab308', '#a16207', `
    <rect x="16" y="22" width="28" height="20" rx="4" fill="#fef9c3"/>
    <rect x="20" y="18" width="28" height="20" rx="4" fill="#fff" stroke="#fde047"/>
    <line x1="25" y1="26" x2="41" y2="26" stroke="#ca8a04" stroke-width="2.5" stroke-linecap="round"/>
  `),
  gamegrid: squircle('#ec4899', '#9d174d', `
    <rect x="17" y="17" width="13" height="13" rx="3" fill="#fbcfe8"/>
    <rect x="34" y="17" width="13" height="13" rx="3" fill="#fff"/>
    <rect x="17" y="34" width="13" height="13" rx="3" fill="#fff"/>
    <rect x="34" y="34" width="13" height="13" rx="3" fill="#f472b6"/>
  `),
  trash: squircle('#475569', '#1e293b', `
    <path d="M21 23H43L40 48H24L21 23Z" fill="#cbd5e1"/>
    <rect x="19" y="19" width="26" height="4" rx="2" fill="#f8fafc"/>
    <rect x="27" y="15" width="10" height="4" rx="1.5" fill="#94a3b8"/>
  `),
  // Zenith OS Application Icons
  backup: squircle('#0ea5e9', '#0369a1', `
    <path d="M20 33A12 12 0 1 1 32 44" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
    <polyline points="16 29 20 34 25 30" stroke="#bae6fd" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="4" fill="#fff"/>
  `),
  messages: squircle('#22c55e', '#16a34a', `
    <path d="M16 23C16 18.6 20 15 25 15H39C44 15 48 18.6 48 23V35C48 39.4 44 43 39 43H28L19 49V41.5C17.1 39.7 16 37.4 16 35V23Z" fill="#f0fdf4"/>
    <circle cx="26" cy="29" r="2.3" fill="#16a34a"/><circle cx="32" cy="29" r="2.3" fill="#16a34a"/><circle cx="38" cy="29" r="2.3" fill="#16a34a"/>
  `),
  whatsapp: squircle('#25d366', '#128c7e', `
    <path d="M32 14C22.1 14 14 21.8 14 31.4C14 34.9 15 38.2 16.9 41L14.8 49.2L23.3 47.1C25.9 48.5 28.9 49.2 32 49.2C41.9 49.2 50 41.4 50 31.8C50 22.2 41.9 14 32 14Z" fill="none" stroke="#ffffff" stroke-width="3.4" stroke-linejoin="round"/>
    <path d="M25.6 24.4C25.1 23.4 24.6 23.4 24.1 23.4H22.8C22.2 23.4 21.4 23.6 20.7 24.4C20 25.2 18.4 26.7 18.4 29.8C18.4 32.9 20.8 35.9 21.1 36.3C21.4 36.7 25.5 43 31.9 45.4C37.2 47.4 38.3 47 39.5 46.9C40.7 46.8 43.3 45.4 43.8 43.9C44.3 42.4 44.3 41.2 44.1 40.9C43.9 40.6 43.5 40.4 42.9 40.1C42.3 39.8 39.3 38.3 38.7 38.1C38.1 37.9 37.7 37.8 37.3 38.4C36.9 39 35.7 40.4 35.3 40.8C34.9 41.2 34.5 41.3 33.9 41C33.3 40.7 31.3 40 29 38C27.2 36.4 26 34.4 25.6 33.8C25.2 33.2 25.6 32.8 25.9 32.5C26.2 32.2 26.5 31.7 26.8 31.3C27.1 30.9 27.2 30.6 27.4 30.2C27.6 29.8 27.5 29.4 27.3 29.1C27.1 28.8 25.9 25.8 25.6 24.4Z" fill="#ffffff"/>
  `),
  contacts: squircle('#78716c', '#44403c', `
    <rect x="17" y="14" width="30" height="36" rx="5" fill="#fafaf9"/>
    <circle cx="32" cy="27" r="5" fill="#57534e"/>
    <path d="M23 41C23 36.5 27 34 32 34C37 34 41 36.5 41 41" fill="#57534e"/>
    <rect x="44" y="18" width="4" height="6" rx="1" fill="#0ea5e9"/><rect x="44" y="27" width="4" height="6" rx="1" fill="#22c55e"/><rect x="44" y="36" width="4" height="6" rx="1" fill="#f59e0b"/>
  `),
  reminders: squircle('#38bdf8', '#2563eb', `
    <rect x="16" y="15" width="32" height="34" rx="6" fill="#fff"/>
    <circle cx="23" cy="25" r="2.5" fill="#2563eb"/><line x1="29" y1="25" x2="42" y2="25" stroke="#475569" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="23" cy="33" r="2.5" fill="#f59e0b"/><line x1="29" y1="33" x2="42" y2="33" stroke="#475569" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="23" cy="41" r="2.5" fill="#10b981"/><line x1="29" y1="41" x2="38" y2="41" stroke="#475569" stroke-width="2.5" stroke-linecap="round"/>
  `),
  journal: squircle('#8b5cf6', '#5b21b6', `
    <rect x="18" y="14" width="28" height="36" rx="4" fill="#f5f3ff"/>
    <rect x="18" y="14" width="6" height="36" rx="2" fill="#4c1d95"/>
    <path d="M30 25L35 30L30 35" stroke="#7c3aed" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  `),
  maps: squircle('#34d399', '#059669', `
    <polygon points="15,20 26,16 38,20 49,16 49,44 38,48 26,44 15,48" fill="#ecfdf5"/>
    <path d="M26 16V44M38 20V48" stroke="#6ee7b7" stroke-width="2"/>
    <circle cx="32" cy="28" r="5" fill="#ef4444"/><circle cx="32" cy="28" r="2" fill="#fff"/>
  `),
  weather: squircle('#0284c7', '#0369a1', `
    <circle cx="26" cy="26" r="7" fill="#fde047"/>
    <path d="M24 42H42C45.3 42 48 39.3 48 36C48 32.9 45.6 30.3 42.6 30C41.8 25.5 37.9 22 33 22C27.5 22 23 26.5 23 32C20.2 32.4 18 34.9 18 37.8C18 40.1 20.7 42 24 42Z" fill="#e0f2fe"/>
  `),
  writer: squircle('#2563eb', '#1e40af', `
    <rect x="16" y="14" width="32" height="36" rx="5" fill="#fff"/>
    <line x1="22" y1="22" x2="38" y2="22" stroke="#1e40af" stroke-width="3" stroke-linecap="round"/>
    <line x1="22" y1="29" x2="42" y2="29" stroke="#64748b" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="22" y1="35" x2="42" y2="35" stroke="#64748b" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="22" y1="41" x2="34" y2="41" stroke="#64748b" stroke-width="2.2" stroke-linecap="round"/>
  `),
  sheets: squircle('#16a34a', '#166534', `
    <rect x="15" y="16" width="34" height="32" rx="4" fill="#f0fdf4"/>
    <line x1="15" y1="25" x2="49" y2="25" stroke="#16a34a" stroke-width="2.2"/>
    <line x1="15" y1="34" x2="49" y2="34" stroke="#86efac" stroke-width="2"/>
    <line x1="27" y1="16" x2="27" y2="48" stroke="#86efac" stroke-width="2"/>
    <line x1="38" y1="16" x2="38" y2="48" stroke="#86efac" stroke-width="2"/>
  `),
  slides: squircle('#f97316', '#c2410c', `
    <rect x="14" y="18" width="36" height="26" rx="4" fill="#fff7ed"/>
    <rect x="20" y="24" width="14" height="10" rx="2" fill="#fb923c"/>
    <line x1="37" y1="26" x2="45" y2="26" stroke="#9a3412" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="37" y1="32" x2="45" y2="32" stroke="#9a3412" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="32" y1="44" x2="32" y2="49" stroke="#fff" stroke-width="2.5"/><line x1="24" y1="49" x2="40" y2="49" stroke="#fff" stroke-width="2.5" stroke-linecap="round"/>
  `),
  dictionary: squircle('#b45309', '#78350f', `
    <rect x="17" y="15" width="30" height="34" rx="4" fill="#fef3c7"/>
    <text x="32" y="37" text-anchor="middle" fill="#78350f" font-size="18" font-weight="800" font-family="serif">Aa</text>
  `),
  translate: squircle('#0ea5e9', '#4f46e5', `
    <rect x="15" y="16" width="20" height="18" rx="4" fill="#fff"/>
    <text x="25" y="29" text-anchor="middle" fill="#1d4ed8" font-size="12" font-weight="800">A</text>
    <rect x="29" y="30" width="20" height="18" rx="4" fill="#e0f2fe"/>
    <text x="39" y="43" text-anchor="middle" fill="#0369a1" font-size="11" font-weight="800">文</text>
  `),
  whiteboard: squircle('#06b6d4', '#2563eb', `
    <rect x="14" y="16" width="36" height="28" rx="4" fill="#fff"/>
    <rect x="19" y="21" width="11" height="9" rx="2" fill="#38bdf8"/>
    <circle cx="40" cy="33" r="5" fill="#fb7185"/>
    <path d="M22 36L35 24" stroke="#6366f1" stroke-width="2.4" stroke-linecap="round"/>
  `),
  stickynotes: squircle('#facc15', '#ca8a04', `
    <path d="M17 16H47V39L38 48H17V16Z" fill="#fef08a"/>
    <path d="M38 48V39H47L38 48Z" fill="#eab308"/>
    <line x1="23" y1="25" x2="41" y2="25" stroke="#854d0e" stroke-width="2.2" stroke-linecap="round"/>
    <line x1="23" y1="32" x2="36" y2="32" stroke="#854d0e" stroke-width="2.2" stroke-linecap="round"/>
  `),
  player: squircle('#6366f1', '#4338ca', `
    <circle cx="32" cy="32" r="16" fill="rgba(255,255,255,0.2)" stroke="#fff" stroke-width="2"/>
    <polygon points="28,24 42,32 28,40" fill="#fff"/>
  `),
  podcasts: squircle('#a855f7', '#7e22ce', `
    <circle cx="32" cy="27" r="5" fill="#fff"/>
    <path d="M27 36C27 33 29 31 32 31C35 31 37 33 37 36L35 47H29L27 36Z" fill="#fff"/>
    <circle cx="32" cy="27" r="10" stroke="#e9d5ff" stroke-width="2"/>
    <circle cx="32" cy="27" r="15" stroke="#d8b4fe" stroke-width="1.6" stroke-dasharray="4 3"/>
  `),
  books: squircle('#fb923c', '#ea580c', `
    <path d="M16 19C22 17 28 18 32 21C36 18 42 17 48 19V45C42 43 36 44 32 47C28 44 22 43 16 45V19Z" fill="#fff7ed"/>
    <line x1="32" y1="21" x2="32" y2="47" stroke="#ea580c" stroke-width="2"/>
  `),
  recorder: squircle('#ef4444', '#b91c1c', `
    <rect x="27" y="16" width="10" height="18" rx="5" fill="#fff"/>
    <path d="M22 30C22 35.5 26.5 40 32 40C37.5 40 42 35.5 42 30" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
    <line x1="32" y1="40" x2="32" y2="47" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
  `),
  camera: squircle('#475569', '#1e293b', `
    <rect x="15" y="21" width="34" height="24" rx="5" fill="#e2e8f0"/>
    <rect x="25" y="16" width="14" height="6" rx="2" fill="#cbd5e1"/>
    <circle cx="32" cy="33" r="7.5" fill="#0f172a" stroke="#38bdf8" stroke-width="2"/>
    <circle cx="43" cy="26" r="2" fill="#ef4444"/>
  `),
  moviestudio: squircle('#9333ea', '#581c87', `
    <rect x="15" y="19" width="34" height="26" rx="4" fill="#f3e8ff"/>
    <line x1="15" y1="26" x2="49" y2="26" stroke="#7e22ce" stroke-width="2.2"/>
    <polygon points="28,31 38,36 28,41" fill="#6b21a8"/>
  `),
  musicstudio: squircle('#e11d48', '#9f1239', `
    <rect x="16" y="18" width="7" height="28" rx="2" fill="#ffe4e6"/>
    <rect x="25" y="18" width="7" height="28" rx="2" fill="#fda4af"/>
    <rect x="34" y="18" width="7" height="28" rx="2" fill="#ffe4e6"/>
    <rect x="43" y="18" width="7" height="28" rx="2" fill="#fda4af"/>
  `),
  code: squircle('#0f172a', '#1e293b', `
    <path d="M23 23L15 32L23 41" stroke="#38bdf8" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M41 23L49 32L41 41" stroke="#a78bfa" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="35" y1="20" x2="29" y2="44" stroke="#34d399" stroke-width="3" stroke-linecap="round"/>
  `),
  fonts: squircle('#3b82f6', '#312e81', `
    <text x="32" y="41" text-anchor="middle" fill="#fff" font-size="25" font-weight="800" font-family="serif">Aa</text>
  `),
  sysinfo: squircle('#0284c7', '#1e3a8a', `
    <circle cx="32" cy="32" r="15" stroke="#fff" stroke-width="2.6"/>
    <line x1="32" y1="29" x2="32" y2="40" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="32" cy="23" r="2" fill="#38bdf8"/>
  `),
  chess: squircle('#334155', '#0f172a', `
    <rect x="16" y="16" width="16" height="16" fill="#e2e8f0"/><rect x="32" y="16" width="16" height="16" fill="#475569"/>
    <rect x="16" y="32" width="16" height="16" fill="#475569"/><rect x="32" y="32" width="16" height="16" fill="#e2e8f0"/>
    <circle cx="32" cy="32" r="7" fill="#f59e0b" stroke="#fff" stroke-width="2"/>
  `),
  home: squircle('#f59e0b', '#d97706', `
    <path d="M16 32L32 18L48 32V46H16V32Z" fill="#fffbeb"/>
    <rect x="28" y="34" width="8" height="12" rx="1.5" fill="#d97706"/>
  `),
  passwords: squircle('#0f766e', '#115e59', `
    <circle cx="25" cy="32" r="8" stroke="#fff" stroke-width="3"/>
    <line x1="33" y1="32" x2="48" y2="32" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <line x1="41" y1="32" x2="41" y2="39" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <line x1="46" y1="32" x2="46" y2="38" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
  `),
  devtools: squircle('#1e293b', '#0f172a', `
    <rect x="15" y="17" width="34" height="30" rx="4" stroke="#38bdf8" stroke-width="2.4" fill="#090d16"/>
    <path d="M21 27L26 32L21 37" stroke="#30d158" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    <line x1="30" y1="37" x2="42" y2="37" stroke="#f8fafc" stroke-width="2.6" stroke-linecap="round"/>
  `),
  clipboard: squircle('#6366f1', '#4338ca', `
    <rect x="19" y="18" width="26" height="31" rx="4" fill="#eef2ff"/>
    <rect x="25" y="14" width="14" height="7" rx="2.5" fill="#c7d2fe"/>
    <line x1="24" y1="29" x2="40" y2="29" stroke="#4f46e5" stroke-width="2.4" stroke-linecap="round"/>
    <line x1="24" y1="36" x2="36" y2="36" stroke="#4f46e5" stroke-width="2.4" stroke-linecap="round"/>
  `),
  timeline: squircle('#ec4899', '#be185d', `
    <line x1="23" y1="17" x2="23" y2="47" stroke="#fbcfe8" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="23" cy="22" r="3.5" fill="#fff"/><line x1="31" y1="22" x2="45" y2="22" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="23" cy="32" r="3.5" fill="#fff"/><line x1="31" y1="32" x2="42" y2="32" stroke="#fbcfe8" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="23" cy="42" r="3.5" fill="#fff"/><line x1="31" y1="42" x2="45" y2="42" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>
  `),
  extensions: squircle('#7c3aed', '#4c1d95', `
    <path d="M20 23H28A4 4 0 0 1 36 23H44V31A4 4 0 0 1 44 39V45H20V23Z" fill="#ede9fe"/>
    <circle cx="32" cy="34" r="4" fill="#7c3aed"/>
  `),
  help: squircle('#0ea5e9', '#1d4ed8', `
    <circle cx="32" cy="32" r="17" fill="rgba(255,255,255,0.18)" stroke="#fff" stroke-width="2.4"/>
    <path d="M26.5 26.5C26.5 23.2 29 21 32 21C35.2 21 37.5 23.1 37.5 26C37.5 28.8 35.1 30 33 31.4C32.2 32 32 32.8 32 34.5" stroke="#fff" stroke-width="3" stroke-linecap="round"/>
    <circle cx="32" cy="41.5" r="2.1" fill="#fff"/>
  `),
  archive: squircle('#d97706', '#92400e', `
    <rect x="16" y="15" width="32" height="34" rx="5" fill="#fef3c7"/>
    <rect x="28" y="15" width="8" height="20" fill="#b45309"/>
    <line x1="29" y1="19" x2="35" y2="19" stroke="#fef3c7" stroke-width="2"/>
    <line x1="29" y1="24" x2="35" y2="24" stroke="#fef3c7" stroke-width="2"/>
    <line x1="29" y1="29" x2="35" y2="29" stroke="#fef3c7" stroke-width="2"/>
    <rect x="26" y="34" width="12" height="9" rx="2.5" fill="#78350f"/>
  `),
  sync: squircle('#0ea5e9', '#4f46e5', `
    <path d="M21 28A12 12 0 0 1 42 24" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
    <polyline points="38 19 43 24 37 27" fill="none" stroke="#bae6fd" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M43 36A12 12 0 0 1 22 40" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
    <polyline points="26 45 21 40 27 37" fill="none" stroke="#bae6fd" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="32" cy="32" r="3.5" fill="#fff"/>
  `),
  share: squircle('#10b981', '#0284c7', `
    <circle cx="32" cy="32" r="15" stroke="rgba(255,255,255,0.4)" stroke-width="2"/>
    <circle cx="32" cy="32" r="9" stroke="rgba(255,255,255,0.7)" stroke-width="2"/>
    <path d="M32 34V19" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
    <polyline points="26 24 32 18 38 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="32" cy="37" r="3" fill="#fff"/>
  `),
  assistant: squircle('#6366f1', '#ec4899', `
    <path d="M32 15L36.5 27.5L49 32L36.5 36.5L32 49L27.5 36.5L15 32L27.5 27.5L32 15Z" fill="#fff"/>
    <circle cx="46" cy="18" r="2.6" fill="#fde047"/>
    <circle cx="18" cy="46" r="2.2" fill="#bae6fd"/>
  `),
  siri: squircle('#1e1b4b', '#090d16', `
    <defs>
      <radialGradient id="siri_orb_g1" cx="35%" cy="32%" r="68%">
        <stop offset="0%" stop-color="#67e8f9"/>
        <stop offset="48%" stop-color="#818cf8"/>
        <stop offset="85%" stop-color="#ec4899"/>
        <stop offset="100%" stop-color="#312e81"/>
      </radialGradient>
    </defs>
    <circle cx="32" cy="32" r="18" fill="url(#siri_orb_g1)" opacity="0.95"/>
    <ellipse cx="32" cy="32" rx="16" ry="7.5" transform="rotate(-24 32 32)" stroke="rgba(255,255,255,0.72)" stroke-width="1.6" fill="none"/>
    <ellipse cx="32" cy="32" rx="16" ry="7.5" transform="rotate(32 32 32)" stroke="rgba(165,243,252,0.72)" stroke-width="1.4" fill="none"/>
    <circle cx="27" cy="27" r="4" fill="rgba(255,255,255,0.45)"/>
  `),
};

export const UI_ICONS = {
  brand: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2.5 20 12 12 21.5 4 12 12 2.5"/><path d="M7.5 12h9"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>`,
  search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>`,
  controlCenter: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3" y="5" width="18" height="6" rx="3"/><circle cx="8" cy="8" r="1.5" fill="currentColor"/><rect x="3" y="13" width="18" height="6" rx="3"/><circle cx="16" cy="16" r="1.5" fill="currentColor"/></svg>`,
  folder: `<svg viewBox="0 0 48 48" fill="none"><path d="M5 13C5 10.8 6.8 9 9 9H19L23 13H39C41.2 13 43 14.8 43 17V36C43 38.2 41.2 40 39 40H9C6.8 40 5 38.2 5 36V13Z" fill="#38bdf8"/><path d="M5 18H43V36C43 38.2 41.2 40 39 40H9C6.8 40 5 38.2 5 36V18Z" fill="#60a5fa"/></svg>`,
  fileText: `<svg viewBox="0 0 48 48" fill="none"><rect x="9" y="5" width="30" height="38" rx="4" fill="#f8fafc" stroke="#cbd5e1"/><line x1="15" y1="16" x2="33" y2="16" stroke="#64748b" stroke-width="2.5" stroke-linecap="round"/><line x1="15" y1="23" x2="33" y2="23" stroke="#94a3b8" stroke-width="2.5" stroke-linecap="round"/><line x1="15" y1="30" x2="26" y2="30" stroke="#94a3b8" stroke-width="2.5" stroke-linecap="round"/></svg>`,
  fileImage: `<svg viewBox="0 0 48 48" fill="none"><rect x="6" y="9" width="36" height="30" rx="5" fill="#e0f2fe" stroke="#38bdf8"/><circle cx="16" cy="18" r="3.5" fill="#f59e0b"/><path d="M8 35L18 24L26 32L32 26L40 35H8Z" fill="#0284c7"/></svg>`,
  fileCode: `<svg viewBox="0 0 48 48" fill="none"><rect x="9" y="5" width="30" height="38" rx="4" fill="#1e293b" stroke="#475569"/><path d="M19 20L14 25L19 30" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M29 20L34 25L29 30" stroke="#a78bfa" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  filePdf: `<svg viewBox="0 0 48 48" fill="none"><rect x="9" y="5" width="30" height="38" rx="4" fill="#fff1f2" stroke="#fb7185"/><rect x="13" y="18" width="22" height="12" rx="3" fill="#e11d48"/><text x="24" y="27" text-anchor="middle" fill="#fff" font-size="8.5" font-weight="800" font-family="sans-serif">PDF</text></svg>`,
  fileZip: `<svg viewBox="0 0 48 48" fill="none"><rect x="9" y="5" width="30" height="38" rx="4" fill="#fef3c7" stroke="#f59e0b"/><rect x="20" y="6" width="8" height="20" fill="#d97706"/><rect x="15" y="27" width="18" height="11" rx="3" fill="#b45309"/><text x="24" y="35.5" text-anchor="middle" fill="#fff" font-size="8" font-weight="800" font-family="sans-serif">ZIP</text></svg>`,
};
