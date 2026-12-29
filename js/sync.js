/* Sincronización en dos partes:
   - 'main': SOLO esenciales (Hero + 1ª fila Home + Próximamente + 1ª fila Pelis/Series/Canales).
             Consulta TMDB solo para esos (~30-50) y descarga sus pósters.
             Backdrop + logo solo del Hero.
   - 'rest': segundo plano: consulta TMDB para los no esenciales, descarga el resto de imágenes y temporadas.
   - 'all':  botón del logo. Compara por entryKey + hash de override (Opción B).
             Solo consulta TMDB los nuevos o con override cambiado.
*/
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

  /* EntryKeys esenciales para entrar rápido:
     Hero + 1ª fila Home + Próximamente + 1ª fila Pelis/Series/Canales */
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
    // 4) 1ª fila de Pelis/Series (library)
    (catalog.library || []).slice(0, C.ROW_LIMIT).forEach(add);
    // 5) Canales esenciales
    const excl = chItems.filter(c => c.exclusive);
    if (excl.length) excl.slice(0, C.ROW_LIMIT).forEach(addCh);
    else chItems.filter(c => !c.exclusive).slice(0, C.ROW_LIMIT).forEach(addCh);
    // 6) [NUEVO] TOP 10 del Home: los primeros ítems de cada categoría (pelis, series, canales)
    //    El TOP 10 consume de: estrenos (label), lo último (más recientes), canales exclusivos/imperdibles.
    //    Añadimos hasta ROW_LIMIT por tipo como "esenciales" para que se carguen en el main.
    const allEntries = [
      ...catalog.hero,
      ...catalog.rows.flatMap(r => r.items),
      ...(catalog.library || []),
      ...proximamente.items || []
    ];
    // Pelis/series: los primeros ROW_LIMIT de library ya están arriba; sumamos también los de filas
    // (para cubrir "lo último" y "estrenos" si vienen de filas manuales)
    catalog.rows.forEach(r => r.items.slice(0, C.ROW_LIMIT).forEach(add));

    return keys;
  }

  /* URLs esenciales: póster de todos + backdrop/logo SOLO del Hero */
  function essentialImageUrls(raws, catalog, overrides) {
    const urls = new Set();
    const byEntry = new Map();
    raws.forEach(raw => { const e = TMDB.effective(raw, overrides); byEntry.set(e.entryKey, e); });
    const add = (e, fields) => { if (e) fields.forEach(f => e[f] && urls.add(e[f])); };

    catalog.hero.forEach(en => {
      const e = byEntry.get(en.entryKey);
      add(e, ['poster', 'backdrop', 'logo']);
    });

    raws.forEach(raw => {
      const e = TMDB.effective(raw, overrides);
      if (e.poster) urls.add(e.poster);
    });

    return urls;
  }

  /* ¿Qué entryKeys necesitan consulta a TMDB? (nuevos + override cambiado) - Opción B */
  function needFetchKeys(list, overrides, existingMap) {
    const out = [];
    list.forEach(e => {
      const old = existingMap.get(e.entryKey);
      if (!old) { out.push(e); return; }
      const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
      const newOvHash = shortHash(overrides[ovKey] || {});
      const prevOvHash = old._ovHash || '';
      if (prevOvHash !== newOvHash) out.push(e);
    });
    return out;
  }

  async function run({ first, phase = 'all', onProgress = () => {} }) {
    const main = phase === 'main';
    const { catalog, overrides, chItems, proximamente, categoryMap, srcHash } = await readSources();

    onProgress('Preparando…', 5);
    const savedGenres = await DB.get('genres');
    const needGenres = !savedGenres || !Object.keys(savedGenres).length;
    const genres = needGenres ? await TMDB.fetchGenres() : savedGenres;
    await cacheFonts();

    const allEntriesMap = new Map();
    [...catalog.hero, ...catalog.rows.flatMap(r => r.items), ...(catalog.library || []), ...proximamente.items]
      .forEach(e => { if (!allEntriesMap.has(e.entryKey)) allEntriesMap.set(e.entryKey, e); });

    const essentialKeys = main ? essentialEntryKeys(catalog, chItems, proximamente) : new Set(allEntriesMap.keys());
    const list = [...allEntriesMap.values()].filter(e => essentialKeys.has(e.entryKey));

    const existing = await DB.all();
    const existingMap = new Map(existing.map(i => [i.entryKey, i]));

    const toFetch = needFetchKeys(list, overrides, existingMap);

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

    // _ovHash en existentes (no se consultaron)
    list.forEach(e => {
      const old = existingMap.get(e.entryKey);
      if (!old) return;
      const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
      const newOvHash = shortHash(overrides[ovKey] || {});
      if (old._ovHash !== newOvHash) { old._ovHash = newOvHash; toPut.push(old); }
    });

    // Canales esenciales (main) o todos (all)
    chItems.filter(c => essentialKeys.has(c.entryKey)).forEach(c => {
      const old = existingMap.get(c.entryKey);
      if (!old) { c.addedAt = Date.now(); c.initial = !!first; toPut.push(c); added++; }
      else if (old.hash !== c.hash) { c.addedAt = old.addedAt; c.initial = old.initial; toPut.push(c); updated++; }
    });

    if (toPut.length) await DB.putMany(toPut);

    if (!main) {
      const allKeys = new Set([...allEntriesMap.keys(), ...chItems.map(c => c.entryKey)]);
      const removed = existing.filter(i => !allKeys.has(i.entryKey)).map(i => i.id);
      if (removed.length) await DB.del(removed);
    }

    const all = await DB.all();
    if (!all.length) throw new Error('EMPTY');

    let urls;
    if (main) {
      const essentialRaws = all.filter(r => essentialKeys.has(r.entryKey));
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

  async function runRest({ onProgress = () => {}, onRender = () => {} } = {}) {
    onProgress('Preparando segundo plano…', 0);
    const { catalog, overrides, chItems, proximamente, categoryMap, srcHash } = await readSources();
    const savedGenres = await DB.get('genres');
    const genres = savedGenres && Object.keys(savedGenres).length ? savedGenres : await TMDB.fetchGenres();

    const allEntriesMap = new Map();
    [...catalog.hero, ...catalog.rows.flatMap(r => r.items), ...(catalog.library || []), ...proximamente.items]
      .forEach(e => { if (!allEntriesMap.has(e.entryKey)) allEntriesMap.set(e.entryKey, e); });
    const list = [...allEntriesMap.values()];

    const existing = await DB.all();
    const existingMap = new Map(existing.map(i => [i.entryKey, i]));

    // Opción B: consultar TMDB solo los que faltan o cuyo override cambió
    const toFetch = needFetchKeys(list, overrides, existingMap);

    let done = 0, added = 0, updated = 0, failed = 0;
    const toPut = [], toDel = [];
    const totalFetch = toFetch.length;

        if (totalFetch > 0) {
      onProgress(`Consultando catálogo… 0/${totalFetch}`, 2);
      // [NUEVO] Renderizar por categoría completa: agrupamos los toFetch por entryKey de categoría
      // y disparamos onRender cuando un grupo (hasta ROW_LIMIT) termina.
      const GROUP = C.ROW_LIMIT || 10;
      let processed = 0;
      let batch = [];
      const flush = async (force) => {
        if (!batch.length) return;
        if (!force && batch.length < GROUP) return;
        if (toPut.length) { await DB.putMany(toPut); toPut.length = 0; }
        batch = [];
        onRender();
      };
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
          batch.push(n.entryKey);
          processed++;
          if (batch.length >= GROUP) {
            await flush(true);
            batch = [];
          }
        } catch (err) {
          if (err.message === 'NO_KEY' || err.message === 'BAD_KEY') throw err;
          failed++;
        }
        done++;
        onProgress(`Consultando catálogo… ${done}/${totalFetch}`, 2 + 28 * done / Math.max(totalFetch, 1));
      });
      await flush(true);
    }
      });
      if (toPut.length) await DB.putMany(toPut);
      onRender();
    }

    // _ovHash en existentes
    const toPut2 = [];
    list.forEach(e => {
      const old = existingMap.get(e.entryKey);
      if (!old) return;
      const ovKey = e.imdb || (e.tmdb ? `${e.type}:${e.tmdb}` : e.entryKey);
      const newOvHash = shortHash(overrides[ovKey] || {});
      if (old._ovHash !== newOvHash) { old._ovHash = newOvHash; toPut2.push(old); }
    });

    // Canales (todos)
    chItems.forEach(c => {
      const old = existingMap.get(c.entryKey);
      if (!old) { c.addedAt = Date.now(); c.initial = false; toPut2.push(c); added++; }
      else if (old.hash !== c.hash) { c.addedAt = old.addedAt; c.initial = old.initial; toPut2.push(c); updated++; }
    });

    const allKeys = new Set([...allEntriesMap.keys(), ...chItems.map(c => c.entryKey)]);
    const removed = existing.filter(i => !allKeys.has(i.entryKey)).map(i => i.id);

    if (toPut2.length) await DB.putMany(toPut2);
    if (removed.length || toDel.length) await DB.del([...removed, ...toDel]);

    // Temporadas pendientes
    let items = await DB.all();
    const pending = items.filter(i => i.type === 'tv' && i.seasonsPending);
    const w1 = 30;
    let ok = true; done = 0;
    if (pending.length) {
      onProgress('Descargando temporadas…', 30);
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
        onProgress('Descargando temporadas…', 30 + w1 * done / Math.max(pending.length, 1));
        if (done % 10 === 0) onRender();
      });
    }

    // Imágenes restantes
    items = await DB.all();
    const urls = urlsOf(items, overrides, true);
    onProgress('Guardando imágenes…', 60);
    const newImgs = await cacheImages([...urls], (d, t) => {
      onProgress('Guardando imágenes…', 60 + 40 * d / Math.max(t, 1));
    }, true);
    onRender();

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