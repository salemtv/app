/* ============================================================
   CONFIGURACIÓN — edita aquí
   ============================================================ */
window.APP_CONFIG = {
  APP_NAME: 'Cinema Hub',

  PLAYER_ENABLED: false,

  TMDB_AUTH: 'eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiJmZTQ2NGFmMjJmYTZhNTcxOWI5YWU2ZjUzZDc2ZTViZCIsIm5iZiI6MTc5NDI1MTM0Ny40Nywic3ViIjoiNmFmMjFhNTNlZTQyMTJkZDIyZjhmYzdjIiwic2NvcGVzIjpbImFwaV9yZWFkIl0sInZlcnNpb24iOjF9.ljq_c5qny8SMmGewfQC4km1G_dL9AgPKBF6ER6kQsBs',

  CERT_COUNTRIES: ['MX', 'ES', 'US'],

  ALLOW_NEUTRAL_IMAGES: true,

  NEW_DAYS: 60,
  JUST_ADDED_DAYS: 14,

  // [PUNTO 4] Ya no hay "+N Ver todo": este es el límite duro por fila generada.
  ROW_LIMIT: 10,

  CONCURRENCY: 10,

  // [PUNTO 9] frontimg para la visualización de poster doble ancho
  IMG: { poster: 'w342', backdrop: 'w1280', logo: 'w500', still: 'w300', frontimg: 'w780' },

  CACHE_EPISODE_STILLS: true,

  ICON_FONT_CSS: 'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:opsz,wght,FILL,GRAD@24,400,0..1,0&display=block',

  HLS_JS_URL: 'https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js',

  // ========== [PUNTO 6] Estrenos imperdibles ==========
  ESTRENOS_TITLE: 'Estrenos imperdibles',

  // ========== [PUNTO 9] Mejor puntuados ==========
  TOP_TITLE: 'Mejor puntuados',
  TOP_MIN_VOTE: 7.0,

  // ========== [PUNTO 5] Nombres de filas "todas" ==========
  ALL_MOVIES_TITLE: 'Lo último en películas',
  ALL_SERIES_TITLE: 'Lo último en series',

  // ========== [PUNTO 9 / Canales] ==========
  // Título de la categoría MANUAL (canales con "exclusive": true en channels.json)
  CHANNELS_EXCLUSIVE_TITLE: 'Canales exclusivos',
  // Título de la categoría AUTOMÁTICA (random de canales no exclusivos)
  CANALES_IMPERDIBLES_TITLE: 'Canales imperdibles',

  // ========== [PUNTO 8] Próximamente ==========
  PROX_TITLE: 'Próximamente',

  // ========== [NUEVO] TOP 10 del Home ==========
  TOP10_TITLE: 'TOP 10',
  // Proporciones sobre ROW_LIMIT (deben sumar 100). Ej. con 10 → 5 pelis, 3 series, 2 canales.
  TOP10_RATIO: { movie: 50, tv: 30, channel: 20 },
  // % máximo de canales exclusivos dentro del cupo de canales (ej. 10% → con 10, 1 exclusivo).
  TOP10_EXCLUSIVE_CAP: 10,

  // [Desactivado] Comprobación de novedades al reabrir (boot simple, sin checkUpdates)
  CHECK_UPDATES_ON_REOPEN: false
};
