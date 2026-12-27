/* Puente entre la página y la app Android: base de datos en Firebase, guardar archivos y librerías locales. */
window.LIBS = { xlsx: 'vendor/xlsx.full.min.js', zip: 'vendor/jszip.min.js', pdf: 'vendor/jspdf.umd.min.js', pdfjs: 'vendor/pdf.min.js', pdfjsWorker: 'vendor/pdf.worker.min.js' };
// Dentro del programa de la PC: la sesión llega en la dirección (#ses=…) y se guarda antes de usarla
try { const h = location.hash.match(/^#ses=(.+)$/); if (h) { const o = JSON.parse(decodeURIComponent(escape(atob(decodeURIComponent(h[1]))))); for (const k of ['equipo', 'cliente', 'tienda', 'who', 'sinAcceso']) if (k in o) localStorage.setItem(k, JSON.stringify(o[k])); history.replaceState(null, '', location.pathname + location.search); } } catch (e) { }
(function () {
  const A = window.Android;
  const toB64 = data => new Promise((res, rej) => {
    const blob = data instanceof Blob ? data : new Blob([data], { type: 'text/plain;charset=utf-8' });
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result).split(',')[1] || '');
    fr.onerror = () => rej(fr.error);
    fr.readAsDataURL(blob);
  });
  const mimeOf = n =>
    /\.xlsx$/i.test(n) ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' :
    /\.xls$/i.test(n) ? 'application/vnd.ms-excel' :
    /\.csv$/i.test(n) ? 'text/csv' :
    /\.pdf$/i.test(n) ? 'application/pdf' :
    /\.zip$/i.test(n) ? 'application/zip' : 'application/octet-stream';

  const downloads = {
    async save({ filename, data }) {
      if (!A) { // En la PC: descarga normal (Windows pregunta dónde guardarlo)
        const blob = data instanceof Blob ? data : new Blob([data], { type: mimeOf(filename) });
        const u = URL.createObjectURL(blob), el = document.createElement('a'); el.href = u; el.download = filename; document.body.appendChild(el); el.click(); el.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); return true; }
      const r = A.saveFile(filename, await toB64(data), mimeOf(filename));
      if (String(r).startsWith('ERROR')) throw new Error(String(r).slice(6));
      return true;
    }
  };

  // Las escrituras quedan guardadas en el teléfono al instante y se suben solas cuando hay internet.
  // No esperamos la confirmación del servidor para que la app no se quede trabada sin señal.
  // Cuenta las escrituras que el servidor todavía no confirma (sin internet se quedan en el teléfono)
  let pend = 0; const pendUI = () => { try { window.onPendingWrites && window.onPendingWrites(pend); } catch (e) { } };
  const track = p => { pend++; pendUI(); p.then(() => { pend--; pendUI(); }, () => { pend--; pendUI(); }); return p; };
  window.pendingWrites = () => pend;
  const quick = p => Promise.race([track(p), new Promise(r => setTimeout(r, 1500))]);
  // Firestore no acepta listas dentro de listas (las filas de la base y las reglas lo son):
  // esas se guardan como texto JSON y se reconstruyen al leer.
  const enc = v => {
    if (Array.isArray(v)) return v.some(x => Array.isArray(x)) ? { __json: JSON.stringify(v) } : v.map(enc);
    if (v && typeof v === 'object' && !(v instanceof Date)) { const o = {}; for (const k in v) if (v[k] !== undefined) o[k] = enc(v[k]); return o; }
    return v;
  };
  const dec = v => {
    if (Array.isArray(v)) return v.map(dec);
    if (v && typeof v === 'object') {
      const ks = Object.keys(v);
      if (ks.length === 1 && ks[0] === '__json' && typeof v.__json === 'string') return JSON.parse(v.__json);
      const o = {}; for (const k of ks) o[k] = dec(v[k]); return o;
    }
    return v;
  };
  const snapDoc = s => ({ id: s.id, exists: s.exists, data: () => dec(s.data()) });
  const snapCol = q => ({ docs: q.docs.map(snapDoc), size: q.size, empty: q.empty });
  // Código de equipo: los inventarios del equipo viven en equipos/{código}/inventarios/…
  // Solo quien conoce el código llega a esos datos (las reglas de Firestore no dejan listar los equipos).
  const team = (() => { try { return String(JSON.parse(localStorage.getItem('equipo') || '""') || '').trim(); } catch (e) { return ''; } })();
  window.TEAM = team;
  // Códigos cortos (como el de autenticación del inventario, ej. T00012345) se guardan bajo INVENTARIO-<código>,
  // así cumplen la regla de Firestore (mínimo 12) sin cambiarla. Los códigos largos se usan tal cual.
  const teamKey = team.length >= 12 ? team : `INVENTARIO-${team}`;
  const pre = (path, raw) => (!raw && team && /^inventarios(\/|$)/.test(path)) ? `equipos/${teamKey}/${path}` : path;
  const wrap = (fs, raw) => ({
    doc: path => {
      const d = fs.doc(pre(path, raw));
      return { get: () => d.get().then(snapDoc), getServer: () => d.get({ source: 'server' }).then(snapDoc), set: v => quick(d.set(enc(v))), delete: () => quick(d.delete()), onSnapshot: (ok, err) => d.onSnapshot(x => ok(snapDoc(x)), err) };
    },
    collection: path => {
      const c = fs.collection(pre(path, raw));
      return { get: () => c.get().then(snapCol), getServer: () => c.get({ source: 'server' }).then(snapCol), onSnapshot: (ok, err) => c.onSnapshot(q => ok(snapCol(q)), err) };
    }
  });

  let dbP = null;
  function db() {
    return dbP ||= (async () => {
      let cfg = window.FIREBASE_CONFIG;
      try {
        const o = JSON.parse(localStorage.getItem('fbcfg') || 'null');
        if (o && o.apiKey) cfg = o;
        if (JSON.parse(localStorage.getItem('fbOff') || 'false')) cfg = null;
      } catch (e) { /* configuración local dañada: se usa la del archivo */ }
      if (!window.firebase || !cfg || !cfg.apiKey || /PEGA/i.test(cfg.apiKey) || !cfg.projectId) throw new Error('Firebase sin configurar');
      firebase.initializeApp(cfg);
      const fs = firebase.firestore();
      try { fs.settings({ ignoreUndefinedProperties: true, merge: true }); } catch (e) { }
      try { await fs.enablePersistence({ synchronizeTabs: false }); } catch (e) { /* ya activa o no soportada */ }
      const auth = firebase.auth();
      const user = await new Promise(res => { const un = auth.onAuthStateChanged(u => { un(); res(u); }); });
      if (!user) await Promise.race([auth.signInAnonymously(), new Promise((_, r) => setTimeout(() => r(new Error('sin internet')), 15000))]);
      return { fs, db: wrap(fs, false), legacy: wrap(fs, true) };
    })();
  }

  window.claude = {
    use(name) {
      if (name === 'db') return db().then(x => x.db);
      if (name === 'dbLegacy') return db().then(x => x.legacy);
      if (name === 'downloads') return Promise.resolve(downloads);
      return Promise.reject(new Error('no disponible'));
    }
  };
})();
