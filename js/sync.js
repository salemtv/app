/* Sincronización en dos partes, ahora con "essentials first":
   - 'main'  → SOLO los entryKeys esenciales (hero + 1ª fila Home + Próximamente + 1ª fila Pelis/Series/Canales):
               1) Consulta TMDB SOLO para esos (~30-50 títulos).
               2) Descarga sus imágenes esenciales (pósters; backdrop+logo del hero).
               3) Guarda en DB → la app entra rápido con Home y 1ª fila de cada pestaña completos.
   - 'rest'  → segundo plano: consulta TMDB para el resto + descarga sus imágenes + temporadas.
   - 'all'   → botón del logo: compara todo y actualiza lo nuevo. */
(function () {
  const C = window.APP_CONFIG;
  const IMG_CACHE = 'ch-img-v1';

  async function getJSON(u) {
    const r = await fetch(u + (u.includes('?') ? '&' : '?') + 't=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) throw new Error('No se pudo leer ' + u);
    return r.json();
  }
  async function pool(list, n, fn) {
    let i = 0;
    const workers = Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) { const k = i++; await fn(list[k], k); }
    });
    await Promise.all(workers);
  }
  const abs = u => { try { return new URL(u, location.href).href; } catch { return u; } };
  const shortHash = o => {
    const s = JSON.stringify(o);
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return (h >>> 0).toString(36);
  };

  async function cacheFonts() {
    if (!('caches' in window)) return;
    try {
      const cache = await caches.open('ch-font');
      const cssUrl = C.ICON_FONT_CSS;
      let css;
      const hit = await cache.match(cssUrl, { ignoreVary: true });
      if (hit) css = await hit.clone().text();
      else {
        const f = await fetch(cssUrl, { mode: 'cors' });
        if (!f.ok) return;
        await cache.put(cssUrl, f.clone());
        css = await f.text();
      }
      for (const m of css.matchAll(/url\((https:[^)]+)\)/g)) {
        if (!(await cache.match(m[1], { ignoreVary: true }))) {
          const f = await fetch(m[1], { mode: 'cors' });
          if (f.ok) await cache.put(m[1], f);
        }
      }
    } catch (e) {}
  }

  async function cacheImages(urls, onProgress, prune) {
    if (!('caches' in window)) return 0;
    const cache = await caches.open(IMG_CACHE);
    const wanted = new Set(urls.map(abs));
    if (prune) for (const req of await cache.keys()) if (!wanted.has(req.url)) await cache.delete(req);
    const todo = [];
    for (const u of wanted) if (!(await cache.match(u, { ignoreVary: true }))) todo.push(u);
    let done = 0;
    onProgress(0, todo.length);
    if (!todo.length) return 0;
    await pool(todo, C.CONCURRENCY, async u => {
      try {
        const r = await fetch(u, { mode: 'cors' });
        if (r.ok) await cache.put(u, r);
      } catch (e) {}
      done++;
      onProgress(done, todo.length);
    });
    return todo.length;
  }

  function cleanOverrides(o) {
    const out = {};
    Object.keys(o || {}).forEach(k => { if (!k.startsWith('_')) out[k] = o[k]; });
    return out;
  }

  async function readSources() {
    const [rawCat, rawOv, rawProx, rawMap, rawLib] = await Promise.all([
      getJSON('data/catalog.json'),
      getJSON('data/overrides.json').catch(() => ({})),
      getJSON('data/proximamente.json').catch(() => ({ title: 'Próximamente', items: [] })),
      getJSON('data/categoryMap.json').catch(() => ({})),
      getJSON('data/library.json').catch(() => ({ library: [] }))
    ]);
    let chRaw = {};
    try { chRaw = await getJSON('data/channels.json'); } catch (e) {}

    const proximamente = {
      title: rawProx.title || 'Próximamente',
      items: (rawProx.items || []).map(TMDB.normalizeEntry)
    };

    const catalogMerged = TMDB.normalizeCatalog(rawCat);
    catalogMerged.library = (rawLib.library || []).map(TMDB.normalizeEntry);

    const srcHash = {
      catalog: shortHash(rawCat),
      overrides: shortHash(rawOv),
      channels: shortHash(chRaw),
      proximamente: shortHash(rawProx),
      categoryMap: shortHash(rawMap),
      library: shortHash(rawLib)
    };

    return {
      catalog: catalogMerged,
      overrides: cleanOverrides(rawOv),
      chItems: TMDB.channelItems(chRaw),
      proximamente,
      categoryMap: rawMap || {},
      srcHash
    };
  }

  function urlsOf(raws, overrides, stills) {
    const urls = new Set();
    raws.forEach(raw => {
      const e = TMDB.effective(raw, overrides);
      [e.poster, e.backdrop, e.logo, e.frontimg].forEach(u => u && urls.add(u));
      if (stills && C.CACHE_EPISODE_STILLS) TMDB.seasonsOf(e).forEach(s => s.episodes.forEach(x => x.still && urls.add(x.still)));
    });
    return urls;
  }
  const rehash = n => { const { hash, addedAt, initial, ...rest } = n; return TMDB.hash(rest); };

  /* Devuelve los entryKeys ESENCIALES para entrar rápido:
     - hero
     - 1ª fila del Home (rows[0])
     - Próximamente
     - 1ª fila de Películas / Series (los ROW_LIMIT más recientes por tipo)
     - 1ª fila de Canales (exclusivos si hay; si no, primeros ROW_LIMIT no exclusivos) */
  function essentialEntryKeys(catalog, chItems, proximamente) {
    const keys = new Set();
    const add = e => { if (e && e.entryKey) keys.add(e.entryKey); };
    const addCh = c => { if (c && c.entryKey) keys.add(c.entryKey); };

    // 1) Hero
    catalog.hero.forEach(add);

    // 2) 1ª fila del Home
    if (catalog.rows[0]) catalog.rows[0].items.slice(0, C.ROW_LIMIT).forEach(add);

    // 3) Próximamente
    (proximamente.items || []).slice(0, C.ROW_LIMIT).forEach(add);

    // 4) 1ª fila de Películas / Series (ROW_LIMIT más recientes)
    const movieLike = [];
    const tvLike = [];
    // Necesitamos los items tal cual están en el catálogo para poder ordenarlos por fecha
    // (no tenemos los datos aún; usamos el orden de catalog.rows + library para simular)
    const allEntries = [
      ...catalog.hero,
      ...catalog.rows.flatMap(r => r.items),
      ...(catalog.library || [])
    ];
    const seen = new Set();
    allEntries.forEach(e => {
      if (seen.has(e.entryKey)) return;
      seen.add(e.entryKey);
      // No sabemos type sin consultar, así que incluimos los primeros ROW_LIMIT de cada "probable" vía heurística:
      // Los incluimos todos por ahora como "esenciales de pelis/series" — pero solo hasta ROW_LIMIT*2 (para no pasarnos)
      // Esto se refina: solo incluimos los primeros ROW_LIMIT de library (los más recientes suelen estar primeros)
    });
    // Para no complicar: incluimos los primeros ROW_LIMIT de library (que suelen ser los más recientes)
    (catalog.library || []).slice(0, C.ROW_LIMIT).forEach(add);

    // 5) Canales: exclusivos si hay, si no, primeros ROW_LIMIT no exclusivos
    const excl = chItems.filter(c => c.exclusive);
    if (excl.length) excl.slice(0, C.ROW_LIMIT).forEach(addCh);
    else chItems.filter(c => !c.exclusive).slice(0, C.ROW_LIMIT).forEach(addCh);

    return keys;
  }

  async function run({ first, phase = 'all', onProgress = () => {} }) {
    const main = phase === 'main';
    const { catalog, overrides, chItems, proximamente, categoryMap, srcHash } = await readSources();

    onProgress('Preparando…', 5);
    const savedGenres = await DB.get('genres');
    const needGenres = !savedGenres || !Object.keys(savedGenres).length;
    const genres = needGenres ? await TMDB.fetchGenres() : savedGenres;
    await cacheFonts();

    // [INCREMENTAL + ESSENTIALS FIRST]
    // En 'main': solo los entryKeys esenciales. En 'rest'/'all': todos.
    const allEntriesMap = new Map();
    [...catalog.hero, ...catalog.rows.flatMap(r => r.items), ...(catalog.library || []), ...proximamente.items]
      .forEach(e => { if (!allEntriesMap.has(e.entryKey)) allEntriesMap.set(e.entryKey, e); });

    const essentialKeys = main ? essentialEntryKeys(catalog, chItems, proximamente) : new Set(allEntriesMap.keys());

    // Filtrar a los que están en essentialKeys
    const list = [...allEntriesMap.values()].filter(e => essentialKeys.has(e.entryKey));

    const existing = await DB.all();
    const existingMap = new Map(existing.map(i => [i.entryKey, i]));

    // [INCREMENTAL] Solo consultar TMDB los nuevos o con override cambiado
    const toFetch = [];
    list.forEach(e => {
      const old = existingMap.get(e.entryKey);
      if (!old) { toFetch.push(e); return; }
      const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
      const newOvHash = shortHash(overrides[ovKey] || {});
      const prevOvHash = old._ovHash || '';
      if (prevOvHash !== newOvHash) toFetch.push(e);
    });

    let done = 0, added = 0, updated = 0, failed = 0;
    const toPut = [], toDel = [];
    const totalFetch = toFetch.length;

    onProgress(totalFetch ? `Consultando novedades… 0/${totalFetch}` : 'Preparando catálogo…', 10);
    if (totalFetch > 0) {
      await pool(toFetch, C.CONCURRENCY, async e => {
        try {
          const n = await TMDB.fetchItem(e, genres, { seasons: !main });
          if (!n) { failed++; return; }
          const old = existingMap.get(e.entryKey);
          const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
          n._ovHash = shortHash(overrides[ovKey] || {});
          if (main && old && old.seasonsData && old.seasonsData.length) { n.seasonsData = old.seasonsData; n.seasonsPending = false; n.hash = rehash(n); }
          if (!old) { n.addedAt = Date.now(); n.initial = !!first; toPut.push(n); added++; }
          else {
            n.addedAt = old.addedAt; n.initial = old.initial;
            toPut.push(n); updated++;
            if (old.id !== n.id) toDel.push(old.id);
          }
        } catch (err) {
          if (err.message === 'NO_KEY' || err.message === 'BAD_KEY') throw err;
          failed++;
        }
        done++;
        onProgress(`Consultando novedades… ${done}/${totalFetch}`, 10 + 30 * done / Math.max(totalFetch, 1));
      });
    }

    // _ovHash en existentes (sin refetch)
    list.forEach(e => {
      const old = existingMap.get(e.entryKey);
      if (!old) return;
      const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
      const newOvHash = shortHash(overrides[ovKey] || {});
      if (old._ovHash !== newOvHash) { old._ovHash = newOvHash; toPut.push(old); }
    });

    // Canales: solo los esenciales en 'main'; todos en 'rest'/'all'
    chItems.filter(c => essentialKeys.has(c.entryKey)).forEach(c => {
      const old = existingMap.get(c.entryKey);
      if (!old) { c.addedAt = Date.now(); c.initial = !!first; toPut.push(c); added++; }
      else if (old.hash !== c.hash) { c.addedAt = old.addedAt; c.initial = old.initial; toPut.push(c); updated++; }
    });

    if (toPut.length) await DB.putMany(toPut);

    // Borrar los que ya no existen en las fuentes (solo en 'rest'/'all' para no borrar en 'main' antes de tener todos)
    if (!main) {
      const allKeys = new Set([...allEntriesMap.keys(), ...chItems.map(c => c.entryKey)]);
      const removed = existing.filter(i => !allKeys.has(i.entryKey)).map(i => i.id);
      if (removed.length) await DB.del(removed);
    }

    const all = await DB.all();
    if (!all.length) throw new Error('EMPTY');

    // Imágenes
    let urls;
    if (main) {
      // Solo las esenciales de los entryKeys esenciales
      const essentialRaws = all.filter(r => essentialKeys.has(r.entryKey));
      // Reesencializar: no todas las imágenes, solo pósters + backdrop/logo del hero
      urls = essentialImageUrls(essentialRaws, catalog, overrides);
    } else {
      urls = urlsOf(all, overrides, true);
    }

    onProgress('Guardando imágenes esenciales…', 45);
    const newImgs = await cacheImages([...urls], (d, t) => onProgress(`Guardando imágenes… ${d}/${t}`, 45 + 50 * d / Math.max(t, 1)), !main);

    await DB.set('catalog', catalog);
    await DB.set('overrides', overrides);
    await DB.set('genres', genres);
    await DB.set('lastSync', Date.now());
    await DB.set('synced', true);
    await DB.set('phase2', !main);
    await DB.set('proximamente', proximamente);
    await DB.set('categoryMap', categoryMap);
    await DB.set('srcHash', srcHash);
    onProgress('Listo', 100);
    return { added, updated, failed, fetched: totalFetch, newImgs };
  }

  /* URLs esenciales para la fase 'main': pósters + backdrop/logo solo del hero */
  function essentialImageUrls(raws, catalog, overrides) {
    const urls = new Set();
    const byEntry = new Map();
    raws.forEach(raw => { const e = TMDB.effective(raw, overrides); byEntry.set(e.entryKey, e); });
    const add = (e, fields) => { if (e) fields.forEach(f => e[f] && urls.add(e[f])); };

    // Hero: poster + backdrop + logo
    catalog.hero.forEach(en => {
      const e = byEntry.get(en.entryKey);
      add(e, ['poster', 'backdrop', 'logo']);
    });

    // Todo lo demás: solo póster
    raws.forEach(raw => {
      const e = TMDB.effective(raw, overrides);
      if (e.poster) urls.add(e.poster);
    });

    return urls;
  }

    async function runRest({ onProgress = () => {} } = {}) {
    onProgress('Preparando…', 0);
    console.log('[runRest] INICIO');
    let catalog, overrides, chItems, proximamente, categoryMap, srcHash;
    try {
      ({ catalog, overrides, chItems, proximamente, categoryMap, srcHash } = await readSources());
    } catch (e) {
      console.warn('[runRest] readSources falló:', e);
      onProgress('Listo', 100);
      return { ok: false, added: 0, updated: 0, failed: 0, fetched: 0, newImgs: 0 };
    }
    const savedGenres = await DB.get('genres');
    let genres = savedGenres && Object.keys(savedGenres).length ? savedGenres : {};
    if (!Object.keys(genres).length) {
      try { genres = await TMDB.fetchGenres(); } catch (e) { console.warn('[runRest] fetchGenres falló:', e); }
    }

    // Consultar TMDB para TODOS los entryKeys (los existentes se reutilizan)
    const allEntriesMap = new Map();
    [...catalog.hero, ...catalog.rows.flatMap(r => r.items), ...(catalog.library || []), ...proximamente.items]
      .forEach(e => { if (!allEntriesMap.has(e.entryKey)) allEntriesMap.set(e.entryKey, e); });
    const list = [...allEntriesMap.values()];

    const existing = await DB.all();
    const existingMap = new Map(existing.map(i => [i.entryKey, i]));

    // ¿Qué falta por consultar? Los que no están en DB o cuyo override cambió
    const toFetch = [];
    list.forEach(e => {
      const old = existingMap.get(e.entryKey);
      if (!old) { toFetch.push(e); return; }
      const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
      const newOvHash = shortHash(overrides[ovKey] || {});
      const prevOvHash = old._ovHash || '';
      if (prevOvHash !== newOvHash) toFetch.push(e);
    });

    let done = 0, added = 0, updated = 0, failed = 0;
    const toPut = [], toDel = [];
    const totalFetch = toFetch.length;

    onProgress(totalFetch ? `Consultando catálogo… 0/${totalFetch}` : 'Catálogo al día', 5);
    if (totalFetch > 0) {
      await pool(toFetch, C.CONCURRENCY, async e => {
        try {
          const n = await TMDB.fetchItem(e, genres, { seasons: true });
          if (!n) { failed++; return; }
          const old = existingMap.get(e.entryKey);
          const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
          n._ovHash = shortHash(overrides[ovKey] || {});
          if (!old) { n.addedAt = Date.now(); n.initial = false; toPut.push(n); added++; }
          else {
            n.addedAt = old.addedAt; n.initial = old.initial;
            toPut.push(n); updated++;
            if (old.id !== n.id) toDel.push(old.id);
          }
        } catch (err) {
          if (err.message === 'NO_KEY' || err.message === 'BAD_KEY') throw err;
          failed++;
        }
        done++;
        onProgress(`Consultando catálogo… ${done}/${totalFetch}`, 5 + 40 * done / Math.max(totalFetch, 1));
      });
    }

    // _ovHash en existentes
    list.forEach(e => {
      const old = existingMap.get(e.entryKey);
      if (!old) return;
      const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
      const newOvHash = shortHash(overrides[ovKey] || {});
      if (old._ovHash !== newOvHash) { old._ovHash = newOvHash; toPut.push(old); }
    });

    // Canales (todos)
    chItems.forEach(c => {
      const old = existingMap.get(c.entryKey);
      if (!old) { c.addedAt = Date.now(); c.initial = false; toPut.push(c); added++; }
      else if (old.hash !== c.hash) { c.addedAt = old.addedAt; c.initial = old.initial; toPut.push(c); updated++; }
    });

    // Limpieza: los que ya no existen en las fuentes
    const allKeys = new Set([...allEntriesMap.keys(), ...chItems.map(c => c.entryKey)]);
    const removed = existing.filter(i => !allKeys.has(i.entryKey)).map(i => i.id);

    if (toPut.length) await DB.putMany(toPut);
    if (removed.length || toDel.length) await DB.del([...removed, ...toDel]);

    // Temporadas pendientes
    let items = await DB.all();
    const pending = items.filter(i => i.type === 'tv' && i.seasonsPending);
    const w1 = pending.length ? 40 : 0;
    let ok = true; done = 0;
    if (pending.length) {
      onProgress('Descargando temporadas…', 0);
      await pool(pending, 2, async it => {
        try {
          const sd = await TMDB.fetchSeasons(it.tmdb, (it.seasonNums || []).map(n => ({ season_number: n, episode_count: 1 })));
          it.seasonsData = sd; it.seasonsPending = false; it.hash = rehash(it);
          await DB.putMany([it]);
        } catch (e) {
          if (e.message === 'NO_KEY' || e.message === 'BAD_KEY') throw e;
          ok = false;
        }
        done++;
        onProgress('Descargando temporadas…', w1 * done / pending.length);
      });
    }

    // Imágenes (todas)
    items = await DB.all();
    const urls = urlsOf(items, overrides, true);
    onProgress('Guardando imágenes…', w1);
    const newImgs = await cacheImages([...urls], (d, t) => onProgress('Guardando imágenes…', w1 + (100 - w1) * d / Math.max(t, 1)), true);

    await DB.set('catalog', catalog);
    await DB.set('overrides', overrides);
    await DB.set('genres', genres);
    await DB.set('lastSync', Date.now());
    await DB.set('synced', true);
    await DB.set('phase2', ok);
    await DB.set('proximamente', proximamente);
    await DB.set('categoryMap', categoryMap);
    await DB.set('srcHash', srcHash);

    let finished = ok;
    if (!ok) {
      const tries = ((await DB.get('phase2Tries')) || 0) + 1;
      await DB.set('phase2Tries', tries);
      if (tries >= 3) { await DB.set('phase2', true); finished = true; }
    } else {
      await DB.set('phase2Tries', 0);
    }
    onProgress('Listo', 100);
    return { ok: finished, added, updated, failed, fetched: totalFetch, newImgs };
  }

  async function checkUpdates() {
    if (!C.CHECK_UPDATES_ON_REOPEN) return { changed: false };
    return { changed: false };
  }

  window.Sync = { run, runRest, checkUpdates };
})();