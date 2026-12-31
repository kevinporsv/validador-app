'use strict';
// Validador Etiquetas — diseño e impresión de etiquetas en ZPL.
// Cada etiqueta se dibuja a la resolución de la impresora y se manda como imagen en blanco y negro (^GFA):
// lo que se ve en la vista previa es exactamente lo que sale.

const $ = id => document.getElementById(id);
const X = window.escritorio || null; // puente con Windows (en el navegador de pruebas no existe)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const K = s => String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^0+/, '');
const uid = () => Math.random().toString(36).slice(2, 10);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

const S = {
  cfg: null, designs: [], items: [], src: 'excel', base: new Map(), sel: -1, edit: null,
  xls: null, app: { db: null, invs: [], reg: [], inv: '' }, stop: false, imgs: new Map(), bcCache: new Map()
};

// ---------------- avisos ----------------
let msgT;
// Avisos: aparecen abajo a la derecha y se quitan solos (los de error duran más); también con la ✕ o al cambiar de sección.
// Mientras algo está en proceso (“Cargando…”, “Imprimiendo…”) el aviso se queda hasta que termine.
function msg(t, kind = '') { const m = $('msg'); clearTimeout(msgT); if (!t) { m.classList.remove('on'); return; }
  m.innerHTML = `<span>${esc(t)}</span><button type="button" aria-label="Cerrar aviso">✕</button>`; m.className = 'msg on ' + kind;
  m.querySelector('button').onclick = () => m.classList.remove('on');
  const enCurso = !kind && /…$/.test(t); if (!enCurso) msgT = setTimeout(() => m.classList.remove('on'), kind === 'bad' ? 12000 : kind === 'ok' ? 5000 : 7000); }
function ask(t, def, yes, no) {
  return new Promise(r => { const d = $('askDlg'); $('askTxt').textContent = t; $('askYes').textContent = yes || 'Aceptar'; $('askNo').textContent = no || 'Cancelar'; const inp = $('askIn'); inp.classList.toggle('hide', def === undefined); inp.value = def ?? '';
    d.onclose = () => r(d.returnValue === 'si' ? (def === undefined ? true : inp.value) : null); d.showModal(); if (def !== undefined) inp.focus(); });
}

// ---------------- ajustes ----------------
// Medidas con las que arranca una PC nueva (se cambian en Impresora › Etiqueta o eligiendo un tamaño guardado)
const DEF_ETQ = { w: 50.01, h: 25.02, across: 2, gap: 2.56, ml: 2.01, head: 104, dpi: 203, dx: 0, dy: 0, md: 0, pr: 4, fill: true };
const DEF_CFG = { con: 'usb', name: '', ip: '192.168.1.104', port: 9100, ...DEF_ETQ, dis: '', porFila: '1', team: '', fbCfg: '', fbMark: true, fbBase: true, qZero: true };

// Nombres viejos que mencionaban LabelMatrix se muestran con el nombre nuevo (no cambia cómo imprime)
const nameFix = n => String(n ?? '').replace(/^Como LabelMatrix$/, 'Código arriba + barra').replace(/\s*\((?:como )?LabelMatrix\)/gi, '');
const DEF_DESIGNS = () => [
  { id: 'lm', name: 'Código arriba + barra', els: [
    { t: 'text', txt: '{c}', x: 1, y: 2.5, w: 48, pt: 12, al: 'c', lines: 1, fit: 1 },
    { t: 'bar', bcid: 'code128', txt: '{c}', x: 1, y: 8, w: 48, h: 10.9, al: 'c' }] },
  { id: 'qr', name: 'QR + código y descripción', els: [
    { t: 'bar', bcid: 'qrcode', txt: '{c}', x: 1, y: 1.5, w: 20, h: 20, al: 'l' },
    { t: 'text', txt: '{c}', x: 22.5, y: 2, w: 26.5, pt: 11, b: 1, al: 'l', lines: 2, fit: 1 },
    { t: 'text', txt: '{d}', x: 22.5, y: 10, w: 26.5, pt: 8, al: 'l', lines: 3 },
    { t: 'text', txt: '{loc}', x: 22.5, y: 19, w: 26.5, pt: 7, al: 'l', lines: 1 }] },
  { id: 'desc', name: 'Barra + descripción', els: [
    { t: 'text', txt: '{c}', x: 1, y: 1, w: 48, pt: 11, b: 1, al: 'c', lines: 1, fit: 1 },
    { t: 'bar', bcid: 'code128', txt: '{c}', x: 1, y: 5.5, w: 48, h: 9, al: 'c' },
    { t: 'text', txt: '{d}', x: 1, y: 15.5, w: 48, pt: 8, al: 'c', lines: 2 }] }
];

async function loadAll() {
  const c = X ? await X.leer('ajustes') : JSON.parse(localStorage.getItem('ajustes') || 'null');
  S.cfg = { ...DEF_CFG, ...(c || {}) };
  const d = X ? await X.leer('disenos') : JSON.parse(localStorage.getItem('disenos') || 'null');
  S.designs = Array.isArray(d) && d.length ? d : DEF_DESIGNS(); S.designs.forEach(x => { x.name = nameFix(x.name); });
  if (Array.isArray(S.cfg.stocks)) S.cfg.stocks.forEach(x => { x.name = nameFix(x.name); }); if (Array.isArray(S.cfg.printers)) S.cfg.printers.forEach(x => { x.nombre = nameFix(x.nombre); });
  if (!S.designs.some(x => x.id === S.cfg.dis)) S.cfg.dis = S.designs[0].id;
  S.edit = S.cfg.dis;
}
let saveT;
function save(noUndo) { if (!noUndo && S.edit && typeof trackUndo === 'function' && S.designs.length) trackUndo(); clearTimeout(saveT); saveT = setTimeout(() => {
  if (X) { X.guardar('ajustes', S.cfg); X.guardar('disenos', S.designs); }
  else { localStorage.setItem('ajustes', JSON.stringify(S.cfg)); localStorage.setItem('disenos', JSON.stringify(S.designs)); }
  try { evQueue(); } catch (e) { }
}, 300); }

// ---------------- datos de cada etiqueta ----------------
const hoy = () => new Date().toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' });
const MESES = ['ENE', 'FEB', 'MAR', 'ABR', 'MAY', 'JUN', 'JUL', 'AGO', 'SEP', 'OCT', 'NOV', 'DIC'];
const MESES_L = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
// Formato de fecha: dd mm aaaa aa MMM MMMM HH mi  (ej. dd/mm/aa, dd-MMM-aaaa)
function fmtDate(d, f = 'dd/mm/aaaa') {
  const p = n => String(n).padStart(2, '0');
  return f.replace(/aaaa|yyyy|MMMM|MMM|aa|yy|dd|mm|HH|mi/g, t => ({ aaaa: d.getFullYear(), yyyy: d.getFullYear(), aa: String(d.getFullYear()).slice(-2), yy: String(d.getFullYear()).slice(-2), MMMM: MESES_L[d.getMonth()], MMM: MESES[d.getMonth()], dd: p(d.getDate()), mm: p(d.getMonth() + 1), HH: p(d.getHours()), mi: p(d.getMinutes()) }[t]));
}
// Campos: {c} {d} {q} {loc} {sku} {by} {n} {total} {serie} {fecha} {fecha+30:dd-MMM-aa} {hora} {col:Columna} {pedir:Lote}
// Filtros al final: {d|upper} {c|left:6} {c|right:4} {c|sin0} {n|pad:4} {d|lower} {c|trim}
function fieldVal(key, it) {
  let m;
  if ((m = key.match(/^col:(.+)$/))) return it.raw && it.raw[m[1]] != null ? String(it.raw[m[1]]) : '';
  if ((m = key.match(/^pedir:(.+)$/))) return (it.ask && it.ask[m[1].trim()]) ?? '';
  if ((m = key.match(/^fecha\s*([+-]\s*\d+)?(?::(.+))?$/))) { const d = new Date(); if (m[1]) d.setDate(d.getDate() + parseInt(m[1].replace(/\s/g, ''), 10)); return fmtDate(d, m[2] || 'dd/mm/aaaa'); }
  if ((m = key.match(/^hora(?::(.+))?$/))) return fmtDate(new Date(), m[1] || 'HH:mi');
  if (key === 'tienda') return String(S.cfg.tienda || ''); if (key === 'cliente') return String(S.cfg.cliente || '');
  switch (key) {
    case 'c': return it.c ?? ''; case 'd': return it.d ?? ''; case 'q': return it.q ?? ''; case 'loc': return it.loc ?? '';
    case 'sku': return it.sku ?? ''; case 'n': return it.idx ?? ''; case 'total': return it.tot ?? ''; case 'by': return it.by ?? '';
    case 'serie': return it.serie ?? '';
  }
  return null;
}
function applyFilters(v, fl) {
  for (const f of fl) { const [nm, arg] = f.split(':').map(s => s.trim()); const n = parseInt(arg, 10);
    if (nm === 'upper') v = v.toUpperCase(); else if (nm === 'lower') v = v.toLowerCase(); else if (nm === 'trim') v = v.trim();
    else if (nm === 'left' && n >= 0) v = v.slice(0, n); else if (nm === 'right' && n >= 0) v = v.slice(-n);
    else if (nm === 'sin0') v = v.replace(/^0+(?=.)/, ''); else if (nm === 'pad' && n > 0) v = v.padStart(n, '0'); }
  return v;
}
function fill(tpl, it) {
  return String(tpl ?? '').replace(/\{([^{}]+)\}/g, (m, inner) => { const [key, ...fl] = inner.split('|'); const v = fieldVal(key.trim(), it); return v == null ? m : applyFilters(String(v), fl); });
}
// Mostrar solo si…: e.cond = { f:'{loc}', op:'dato'|'vacio'|'='|'!='|'>'|'<'|'contiene', v }
function visible(e, it) {
  const c = e.cond; if (!c || !c.op) return true; const a = fill(c.f || '{c}', it).trim(), b = String(c.v ?? '').trim(), na = parseFloat(a), nb = parseFloat(b);
  switch (c.op) { case 'dato': return !!a; case 'vacio': return !a; case '=': return a.toUpperCase() === b.toUpperCase(); case '!=': return a.toUpperCase() !== b.toUpperCase();
    case '>': return !isNaN(na) && !isNaN(nb) && na > nb; case '<': return !isNaN(na) && !isNaN(nb) && na < nb; case 'contiene': return a.toUpperCase().includes(b.toUpperCase()); }
  return true;
}
// Campos {pedir:X} del diseño: se preguntan una vez antes de imprimir
function askFields(d) { const s = new Set(); const scan = t => { for (const m of String(t || '').matchAll(/\{pedir:([^}|]+)/g)) s.add(m[1].trim()); };
  for (const e of d.els) { scan(e.txt); if (e.cond) { scan(e.cond.f); scan(e.cond.v); } } return [...s]; }

// ---------------- códigos de barras (bwip-js: todos los tipos) ----------------
const BC_TYPES = [
  ['code128', 'Code 128'], ['code39', 'Code 39'], ['code39ext', 'Code 39 extendido'], ['code93', 'Code 93'], ['qrcode', 'QR'], ['microqrcode', 'Micro QR'],
  ['datamatrix', 'DataMatrix'], ['datamatrixrectangular', 'DataMatrix rectangular'], ['pdf417', 'PDF417'], ['micropdf417', 'MicroPDF417'], ['azteccode', 'Aztec'],
  ['ean13', 'EAN-13'], ['ean8', 'EAN-8'], ['upca', 'UPC-A'], ['upce', 'UPC-E'], ['itf14', 'ITF-14'], ['interleaved2of5', 'Interleaved 2 of 5'],
  ['codabar', 'Codabar'], ['gs1-128', 'GS1-128'], ['gs1datamatrix', 'GS1 DataMatrix'], ['gs1qrcode', 'GS1 QR'], ['msi', 'MSI'], ['code11', 'Code 11'],
  ['pharmacode', 'Pharmacode'], ['maxicode', 'MaxiCode'], ['dotcode', 'DotCode'], ['hanxin', 'Han Xin'], ['postnet', 'POSTNET'], ['rationalizedCodabar', 'Codabar racional']
];
const BC_2D = new Set(['qrcode', 'microqrcode', 'datamatrix', 'datamatrixrectangular', 'pdf417', 'micropdf417', 'azteccode', 'gs1datamatrix', 'gs1qrcode', 'maxicode', 'dotcode', 'hanxin']);
const bcName = id => (BC_TYPES.find(x => x[0] === id) || [id, id])[1];
function barCanvas(bcid, text, e) {
  const key = [bcid, text, e.ecl || '', e.cols || '', e.ck ? 1 : 0, e.quiet || 0].join('\u0001');
  if (S.bcCache.has(key)) return S.bcCache.get(key);
  const cv = document.createElement('canvas');
  const o = { bcid, text, scale: 1, includetext: false, paddingwidth: 0, paddingheight: 0, backgroundcolor: 'FFFFFF' };
  if (!BC_2D.has(bcid)) o.height = 4;
  if ((bcid === 'qrcode' || bcid === 'gs1qrcode') && e.ecl) o.eclevel = e.ecl;
  if (bcid === 'pdf417' && e.cols) o.columns = +e.cols;
  if (e.ck && /code39|code93|interleaved2of5|codabar|code11/.test(bcid)) o.includecheck = true;
  if (e.quiet) { o.paddingwidth = Math.round(+e.quiet); }
  let r;
  try { bwipjs.toCanvas(cv, o); r = { cv }; } catch (err) { r = { err: String(err.message || err).replace(/^bwipp\.\w+#?\d*:\s*/, '') }; }
  if (S.bcCache.size > 3000) S.bcCache.clear();
  S.bcCache.set(key, r); return r;
}

// ---------------- imágenes en blanco y negro ----------------
function imgBW(e, w, h) {
  const im = S.imgs.get(e.src); if (!im || !im.complete || !im.naturalWidth) return null;
  const key = [e.src.length, e.src.slice(-40), w, h, e.dith ? 1 : 0, e.th || 140, e.inv ? 1 : 0].join('|');
  if (im._bw && im._bw.key === key) return im._bw.cv;
  const k = Math.min(w / im.naturalWidth, h / im.naturalHeight), iw = Math.max(1, Math.round(im.naturalWidth * k)), ih = Math.max(1, Math.round(im.naturalHeight * k));
  const cv = document.createElement('canvas'); cv.width = iw; cv.height = ih; const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, iw, ih); g.drawImage(im, 0, 0, iw, ih);
  const id = g.getImageData(0, 0, iw, ih), d = id.data, L = new Float32Array(iw * ih), th = +e.th || 140;
  for (let i = 0; i < iw * ih; i++) { const a = d[i * 4 + 3] / 255; let v = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) * a + 255 * (1 - a); L[i] = e.inv ? 255 - v : v; }
  for (let y = 0; y < ih; y++) for (let x = 0; x < iw; x++) { const i = y * iw + x, old = L[i], nv = old < th ? 0 : 255;
    if (e.dith) { const er = old - nv; if (x + 1 < iw) L[i + 1] += er * 7 / 16; if (y + 1 < ih) { if (x > 0) L[i + iw - 1] += er * 3 / 16; L[i + iw] += er * 5 / 16; if (x + 1 < iw) L[i + iw + 1] += er / 16; } }
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = nv; d[i * 4 + 3] = 255; }
  g.putImageData(id, 0, 0); im._bw = { key, cv }; return cv;
}
function loadImg(src) { return new Promise(r => { if (!src) return r(); const have = S.imgs.get(src); if (have && have.complete) return r(); const im = new Image(); im.onload = im.onerror = () => r(); im.src = src; S.imgs.set(src, im); }); }
const preloadImgs = d => Promise.all((d?.els || []).filter(e => e.t === 'img').map(e => loadImg(e.src)));

// ---------------- dibujar una etiqueta ----------------
// Dibuja un elemento con su esquina en (x, y) y devuelve lo que ocupa [ancho, alto] en puntos
function textOf(e, it) { let v = fill(e.txt, it); if (e.tc === 'up') v = v.toUpperCase(); if (e.tc === 'low') v = v.toLowerCase(); if (v !== '' && (e.pre || e.suf)) v = (e.pre || '') + v + (e.suf || ''); return v; }
function drawEl(g, e, x, y, it, c, opt, warns) {
  const dpm = c.dpi / 25.4, w = Math.max(2, Math.round((e.w || 10) * dpm)), h = Math.max(1, Math.round((e.h || 3) * dpm));
  if (e.t === 'text') {
    const v = textOf(e, it);
    let px = Math.max(5, Math.round((e.pt || 10) / 72 * c.dpi)); const maxL = Math.max(1, e.lines || 1);
    const sx = clamp((+e.sx || 100) / 100, 0.4, 2.5), pad = Math.round((+e.pad || 0) * dpm), fw = Math.max(1, Math.round((+e.frame || 0) * dpm));
    try { g.letterSpacing = e.ls ? `${Math.round(+e.ls / 72 * c.dpi)}px` : '0px'; } catch (x) { }
    const W0 = w; { const w = Math.max(2, (W0 - 2 * pad) / sx);
    const fnt = p => `${e.it ? 'italic ' : ''}${e.b ? 700 : 400} ${p}px ${e.font || 'Arial'}, Inter, sans-serif`;
    const wrap = p => { g.font = fnt(p); const out = []; for (const par of String(v).split(/\n/)) { let cur = ''; for (const word of par.split(/\s+/)) { if (!word) continue; const t = cur ? cur + ' ' + word : word; if (g.measureText(t).width <= w || !cur) cur = t; else { out.push(cur); cur = word; } } out.push(cur); } return out; };
    let L = wrap(px);
    if (e.fit) while (px > 6 && (L.length > maxL || L.some(l => g.measureText(l).width > w))) { px--; L = wrap(px); }
    L = L.slice(0, maxL); g.font = fnt(px); g.textBaseline = 'top'; g.textAlign = e.al === 'r' ? 'right' : e.al === 'c' ? 'center' : 'left';
    const lh = Math.round(px * (e.lh || 1.1)), tH = Math.max(px, L.length * lh), boxH = +e.bh > 0 ? Math.round(+e.bh * dpm) : tH + 2 * pad;
    let ty = y + pad + (+e.bh > 0 ? (e.va === 'm' ? Math.round((boxH - 2 * pad - tH) / 2) : e.va === 'b' ? boxH - 2 * pad - tH : 0) : 0);
    // Centrado en alto según la tinta real (las mayúsculas no tienen patitas abajo): queda al medio de verdad
    if (+e.bh > 0 && e.va === 'm' && L.length) { try { const m0 = g.measureText(L[0]), m1 = g.measureText(L[L.length - 1]);
      const top = -m0.actualBoundingBoxAscent, bot = (L.length - 1) * lh + m1.actualBoundingBoxDescent;
      if (isFinite(top) && isFinite(bot) && bot > top) ty = Math.round(y + pad + (boxH - 2 * pad - (bot - top)) / 2 - top); } catch (x) { } }
    if (e.inv) { g.fillRect(x - 2, y - 2, W0 + 4, boxH + 4); g.fillStyle = '#fff'; }
    if (fw && +e.frame > 0) { g.save(); g.lineWidth = fw; g.strokeStyle = e.inv ? '#fff' : '#000'; g.strokeRect(x + fw / 2, y + fw / 2, W0 - fw, boxH - fw); g.restore(); }
    g.save(); g.translate(x + pad, 0); g.scale(sx, 1); const tx = e.al === 'r' ? w : e.al === 'c' ? w / 2 : 0;
    L.forEach((l, i) => { const yy = ty + i * lh; g.fillText(l, tx, yy, w); if (e.ul) { const mw = Math.min(w, g.measureText(l).width), lx = e.al === 'r' ? tx - mw : e.al === 'c' ? tx - mw / 2 : tx; g.fillRect(lx, yy + Math.round(px * 0.95), mw, Math.max(1, Math.round(px / 14))); } });
    g.restore(); try { g.letterSpacing = '0px'; } catch (x) { } g.fillStyle = '#000'; return [W0, boxH]; }
  }
  if (e.t === 'bar') {
    const v = fill(e.txt, it); if (!v) return [w, h];
    const r = barCanvas(e.bcid || 'code128', v, e);
    if (r.err) { warns.push(`${bcName(e.bcid)}: ${r.err}`); g.save(); g.setLineDash([6, 4]); g.lineWidth = 2; g.strokeRect(x + 1, y + 1, w - 2, h - 2); g.font = `${Math.max(12, Math.round(h / 6))}px Arial`; g.textBaseline = 'top'; g.textAlign = 'left'; g.fillText('No válido para ' + bcName(e.bcid), x + 6, y + 6, w - 12); g.restore(); return [w, h]; }
    const bc = r.cv, is2 = BC_2D.has(e.bcid);
    const hrH = e.hr && e.hr !== 'none' && !is2 ? Math.round((e.hrPt || 8) / 72 * c.dpi * 1.15) : 0;
    let f, dw, dh;
    if (is2) { f = +e.mod > 0 ? +e.mod : Math.max(1, Math.floor(Math.min(w / bc.width, h / bc.height))); dw = bc.width * f; dh = bc.height * f; }
    else { f = +e.mod > 0 ? +e.mod : Math.max(1, Math.floor(w / bc.width)); dw = bc.width * f; dh = Math.max(4, h - hrH); }
    if (dw > w + 1) warns.push(`${bcName(e.bcid)} no cabe en ${(+e.w).toFixed(1)} mm: hazlo más ancho`);
    const bx = e.al === 'r' ? x + w - dw : e.al === 'l' ? x : x + Math.round((w - dw) / 2), by = is2 && e.al === 'c' && dh < h ? y + Math.round((h - dh) / 2) : e.hr === 'above' ? y + hrH : y;   // QR centrado también en alto
    g.drawImage(bc, 0, 0, bc.width, bc.height, bx, by, dw, dh);
    if (hrH) { g.font = `${Math.round((e.hrPt || 8) / 72 * c.dpi)}px Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(v, bx + dw / 2, e.hr === 'above' ? y : y + dh + 1, w); }
    return [w, h];
  }
  if (e.t === 'img') {
    const bw = imgBW(e, w, h);
    if (bw) g.drawImage(bw, x + Math.round((w - bw.width) / 2), y + Math.round((h - bw.height) / 2));
    else if (opt.editor) { g.save(); g.setLineDash([5, 4]); g.strokeRect(x, y, w, h); g.restore(); }
    return [w, h];
  }
  if (e.t === 'line') {
    const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm));
    if (e.vert) { g.fillRect(x, y, lw, h); return [lw, h]; } g.fillRect(x, y, w, lw); return [w, lw];
  }
  if (e.t === 'box') {
    const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm));
    if (e.fillBox) g.fillRect(x, y, w, h); else { g.lineWidth = lw; if (e.rad) { const rr = Math.round(e.rad * dpm); g.beginPath(); g.roundRect(x + lw / 2, y + lw / 2, w - lw, h - lw, rr); g.stroke(); } else g.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw); }
    return [w, h];
  }
  if (e.t === 'ell') { const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm)); g.beginPath(); g.ellipse(x + w / 2, y + h / 2, Math.max(1, w / 2 - (e.fillBox ? 0 : lw / 2)), Math.max(1, h / 2 - (e.fillBox ? 0 : lw / 2)), 0, 0, Math.PI * 2); if (e.fillBox) g.fill(); else { g.lineWidth = lw; g.stroke(); } return [w, h]; }
  return [w, h];
}
let tmpCv;
function render(d, it, c, opt = {}) {
  const dpm = c.dpi / 25.4, W = Math.round(c.w * dpm), H = Math.round(c.h * dpm);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'; g.strokeStyle = '#000'; g.imageSmoothingEnabled = false;
  const warns = [];
  for (const e of d.els) {
    const x = Math.round(e.x * dpm), y = Math.round(e.y * dpm), rot = ((+e.rot || 0) % 360 + 360) % 360;
    if (!visible(e, it)) { e._bb = e._bb || [x, y, Math.round((e.w || 10) * dpm), Math.round((e.h || 3) * dpm)]; e._hid = 1; continue; } e._hid = 0;
    if (!rot) { const [fw, fh] = drawEl(g, e, x, y, it, c, opt, warns); e._bb = e.t === 'line' && !e.vert ? [x, y - 4, fw, fh + 8] : e.t === 'line' ? [x - 4, y, fw + 8, fh] : [x, y, fw, fh]; continue; }
    // Girado: se dibuja aparte y se pega girado con la esquina en (x, y)
    const S2 = Math.max(W, H) * 2; tmpCv = tmpCv || document.createElement('canvas'); if (tmpCv.width < S2) { tmpCv.width = S2; tmpCv.height = S2; }
    const t = tmpCv.getContext('2d', { willReadFrequently: true }); t.setTransform(1, 0, 0, 1, 0, 0); t.clearRect(0, 0, tmpCv.width, tmpCv.height); t.fillStyle = '#000'; t.strokeStyle = '#000'; t.imageSmoothingEnabled = false;
    const [fw, fh] = drawEl(t, e, 0, 0, it, c, opt, warns);
    g.save();
    if (rot === 90) { g.translate(x + fh, y); g.rotate(Math.PI / 2); } else if (rot === 180) { g.translate(x + fw, y + fh); g.rotate(Math.PI); } else { g.translate(x, y + fw); g.rotate(-Math.PI / 2); }
    g.drawImage(tmpCv, 0, 0, fw, fh, 0, 0, fw, fh); g.restore();
    e._bb = rot === 180 ? [x, y, fw, fh] : [x, y, fh, fw];
  }
  // Blanco y negro puro, igual que la impresora
  const id = g.getImageData(0, 0, W, H), px = id.data;
  for (let i = 0; i < px.length; i += 4) { const k = px[i] + px[i + 1] + px[i + 2] < 500 ? 0 : 255; px[i] = px[i + 1] = px[i + 2] = k; px[i + 3] = 255; }
  g.putImageData(id, 0, 0);
  cv._warns = warns; return cv;
}
// ZPL ^GF comprimido (ASCII): tramos repetidos con letras (G-Y = 1-19, g-z = 20-400), ',' = resto en blanco, ':' = igual a la fila anterior. Mismo dibujo, mucho menos que enviar
function gfZip(hex, bpr) { const n=bpr*2, letra=k=>{ let s=''; while(k>=20){ const m=Math.min(20,Math.floor(k/20)); s+=String.fromCharCode(102+m); k-=m*20; } if(k>0) s+=String.fromCharCode(70+k); return s; };
  let out='', prev=null;
  for(let o=0;o<hex.length;o+=n){ const row=hex.slice(o,o+n); if(row===prev){ out+=':'; continue; } prev=row;
    const t=row.replace(/0+$/,''); if(!t){ out+=','; continue; }
    for(let i=0;i<t.length;){ let j=i+1; while(j<t.length&&t[j]===t[i]) j++; const k=j-i; out+=(k>1?letra(k):'')+t[i]; i=j; }
    if(t.length<n) out+=','; }
  return out; }
function toGF(cv) {
  const W = cv.width, H = cv.height, d = cv.getContext('2d').getImageData(0, 0, W, H).data, bpr = Math.ceil(W / 8);
  const parts = new Array(H);
  for (let y = 0; y < H; y++) { let s = ''; for (let b = 0; b < bpr; b++) { let v = 0; for (let i = 0; i < 8; i++) { const x = b * 8 + i; if (x < W && d[(y * W + x) * 4] === 0) v |= 128 >> i; } s += (v < 16 ? '0' : '') + v.toString(16).toUpperCase(); } parts[y] = s; }
  return `^GFA,${bpr * H},${bpr * H},${bpr},${gfZip(parts.join(''), bpr)}`;
}

// ---------------- diseños fijos de “etiqueta suelta” ----------------
function quickDesign(kind, c, img) {
  const W = c.w, H = c.h, m = 1;
  if (kind === '__txt') return { els: [{ t: 'text', txt: '{c}', x: m, y: m, w: W - 2 * m, bh: H - 2 * m, va: 'm', pt: 40, b: 1, al: 'c', lines: 3, fit: 1 }] };   // centrado a lo ancho y a lo alto
  if (kind.startsWith('__bc:')) { const id = kind.slice(5), dos = /qr|datamatrix|aztec|maxicode/i.test(id);   // otro tipo de código pedido desde el teléfono
    return { els: dos ? [{ t: 'bar', bcid: id, txt: '{c}', x: m, y: m, w: W - 2 * m, h: H - 2 * m, al: 'c' }]
      : [{ t: 'text', txt: '{c}', x: m, y: 1.5, w: W - 2 * m, pt: 12, al: 'c', lines: 1, fit: 1 }, { t: 'bar', bcid: id, txt: '{c}', x: m, y: 7, w: W - 2 * m, h: H - 9, al: 'c' }] }; }
  if (kind === '__qr') return { els: [{ t: 'bar', bcid: 'qrcode', txt: '{c}', x: m, y: m, w: W - 2 * m, h: H - 2 * m, al: 'c' }] };
  if (kind === '__qrt') return { els: [{ t: 'bar', bcid: 'qrcode', txt: '{c}', x: m, y: m, w: H - 2 * m, h: H - 2 * m, al: 'l' }, { t: 'text', txt: '{c}', x: H, y: m, w: W - H - m, pt: 14, b: 1, al: 'l', lines: 4, fit: 1 }] };
  if (kind === '__bar') return { els: [{ t: 'text', txt: '{c}', x: m, y: 1.5, w: W - 2 * m, pt: 12, al: 'c', lines: 1, fit: 1 }, { t: 'bar', bcid: 'code128', txt: '{c}', x: m, y: 7, w: W - 2 * m, h: H - 9, al: 'c' }] };
  if (kind === '__test') return window.__test;
  if (kind === '__img') return { els: [{ t: 'img', src: img || '', x: m, y: m, w: W - 2 * m, h: H - 2 * m, dith: 1, th: 140 }] };
  return null;
}
function designFor(it) {
  if (it._els) { if (!S.elsMap) S.elsMap = new WeakMap(); let d = S.elsMap.get(it._els); if (!d) { d = { id: '_x', name: 'Diseño del teléfono / reimpresión', els: it._els }; S.elsMap.set(it._els, d); } return d; }
  if (it.qd) return quickDesign(it.qd, S.cfg, it.img);
  return S.designs.find(d => d.id === S.cfg.dis) || S.designs[0];
}

// ---------------- armar el ZPL ----------------
// El orden elegido en "Ordenar" (la lista de la pantalla y la impresión usan el mismo)
function ordenar(base) { let so = S.cfg.sort || '';
  if (so === 't') so = S.xls && S.xls.ti >= 0 ? 'col:' + S.xls.head[S.xls.ti] : '';
  if (so.startsWith('col:')) { const h = so.slice(4), esHora = S.xls && S.xls.ti >= 0 && S.xls.head[S.xls.ti] === h;
    if (!base.some(it => it.raw && h in it.raw)) return base;   // esa columna no está en lo que se está imprimiendo
    const pos = new Map(base.map((it, i) => [it, i]));
    // Fecha y hora → por fecha; números → de menor a mayor; texto → alfabético. Vacíos al final; empates, como vienen
    const val = it => { if (esHora) return it.ts; const t = String(it.raw?.[h] ?? '').trim(); if (!t) return null; const n = /^-?\d+(\.\d+)?$/.test(t) ? parseFloat(t) : null; return n != null ? n : (parseTs(t) ?? t); };
    const vals = new Map(base.map(it => [it, val(it)]));
    return [...base].sort((a, b) => { const x = vals.get(a), y = vals.get(b);
      if (x == null || y == null) return (x == null) - (y == null) || pos.get(a) - pos.get(b);
      const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'es', { numeric: true });
      return c || pos.get(a) - pos.get(b); }); }
  if (so === 't') { const pos = new Map(base.map((it, i) => [it, i])); const tv = it => it.ts == null ? Infinity : it.ts;
    base = [...base].sort((a, b) => tv(a) - tv(b) || pos.get(a) - pos.get(b)); }   // en el orden en que se ingresaron; sin hora, al final y como vienen
  else if (so) { const key = so === 'loc' ? it => String(it.loc ?? '') : so === 'd' ? it => String(it.d ?? '') : it => String(it.c ?? '');
    // Por área: dentro de cada área, en el orden de ingreso si el archivo trae la hora
    const byT = so === 'loc' && base.some(it => it.ts != null);
    base = [...base].sort((a, b) => key(a).localeCompare(key(b), 'es', { numeric: true }) || (byT ? (a.ts ?? Infinity) - (b.ts ?? Infinity) : 0) || String(a.c).localeCompare(String(b.c), 'es', { numeric: true })); }
  return base; }
function labelsList(opt = {}) {
  // orden, repetidos y rango (pestaña Imprimir)
  let base = S.items.filter(it => it.sel && !it.hidden);
  base = ordenar(base);
  if (S.cfg.dedupe) { const seen = new Set(); base = base.filter(it => { const k = K(it.c); if (seen.has(k)) return false; seen.add(k); return true; }); }
  const out = []; for (const it of base) { const n = Math.max(0, Math.round(+it.n || 0)); for (let i = 0; i < n; i++) out.push(it); }
  let list = out;
  const a = parseInt(S.cfg.rFrom, 10), b = parseInt(S.cfg.rTo, 10);
  if (!opt.all && (a > 0 || b > 0)) list = out.slice(Math.max(0, (a || 1) - 1), b > 0 ? b : out.length);
  const se = S.cfg.serie || {}, step = +se.step || 1, start = +se.next || 1, dig = +se.dig || 0;
  return list.map((it, i) => ({ ...it, idx: i + 1, tot: list.length, ask: S.askVals, serie: (se.pre || '') + String(start + i * step).padStart(dig, '0') }));
}
const usesSerie = list => [...new Set(list.map(designFor))].some(d => d && d.els.some(e => /\{serie/.test(e.txt || '') || (e.cond && /\{serie/.test(e.cond.f || ''))));
function rowsOf(list, c) {
  const a = Math.max(1, +c.across || 1), rows = [];
  for (let i = 0; i < list.length; i += a) { const r = list.slice(i, i + a); if (c.fill) while (r.length < a && r.length) r.push(r[r.length - 1]); rows.push(r); }
  return rows;
}
// ---- modo rápido: letras y códigos propios de la impresora (trabajos mucho más chicos) ----
const ZB = { code128: 'BC', code39: 'B3', code93: 'BA', ean13: 'BE', ean8: 'B8', upca: 'BU', upce: 'B9', interleaved2of5: 'B2', itf14: 'B2', codabar: 'BK', qrcode: 'BQ', datamatrix: 'BX', pdf417: 'B7' };
const zesc = s => String(s).replace(/[_^~\\]/g, ch => '_' + ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
function elBitmap(e, it, c) { // un elemento solo, como imagen recortada
  const el = { ...e, x: 0, y: 0 }, cv = render({ els: [el] }, it, c), b = el._bb || [0, 0, cv.width, cv.height];
  const w = Math.max(1, Math.min(cv.width, b[2] + 1)), h = Math.max(1, Math.min(cv.height, b[3] + 1)), out = document.createElement('canvas'); out.width = w; out.height = h; out.getContext('2d').drawImage(cv, 0, 0);
  return out;
}
function zplNative(d, it, c, ox) {
  const dpm = c.dpi / 25.4; let z = '';
  for (const e of d.els) {
    if (!visible(e, it)) continue;
    const x = ox + Math.round(e.x * dpm), y = Math.round(e.y * dpm), w = Math.max(2, Math.round((e.w || 10) * dpm)), h = Math.max(1, Math.round((e.h || 3) * dpm));
    const rot = ((+e.rot || 0) % 360 + 360) % 360, o = { 0: 'N', 90: 'R', 180: 'I', 270: 'B' }[rot] || 'N';
    const bitmap = () => { const cv = elBitmap(e, it, c); z += `^FO${x},${y}${toGF(cv)}^FS`; };
    if (e.t === 'text' && !e.inv && !e.it && !e.ul && !e.ls && !(+e.sx && +e.sx !== 100) && !e.frame && !e.pad && !e.bh && !e.font) {
      const v = textOf(e, it); if (!v) continue; const ph = Math.max(10, Math.round((e.pt || 10) / 72 * c.dpi));
      let fh = ph; const lines = Math.max(1, e.lines || 1);
      if (e.fit) { const cw = fh * 0.55, need = String(v).length * cw / lines; if (need > w) fh = Math.max(10, Math.floor(ph * w / need)); }
      const fw = Math.round(fh * (e.b ? 0.95 : 0.8));
      z += `^FO${x},${y}^A0${o},${fh},${fw}^FB${w},${lines},0,${{ l: 'L', c: 'C', r: 'R' }[e.al || 'l']},0^FH_^FD${zesc(v)}^FS`;
      if (e.b) z += `^FO${x + 1},${y}^A0${o},${fh},${fw}^FB${w},${lines},0,${{ l: 'L', c: 'C', r: 'R' }[e.al || 'l']},0^FH_^FD${zesc(v)}^FS`;
      continue;
    }
    if (e.t === 'bar' && ZB[e.bcid || 'code128'] && !e.mod) {
      const v = fill(e.txt, it); if (!v) continue; const id = e.bcid || 'code128', r = barCanvas(id, v, e); if (r.err) { bitmap(); continue; }
      const mods = r.cv.width, rows2 = r.cv.height, is2 = BC_2D.has(id);
      if (is2) {
        const mag = clamp(Math.floor(Math.min(w / mods, h / rows2)), 1, 10), dw = mods * mag, bx = e.al === 'r' ? x + w - dw : e.al === 'c' ? x + Math.round((w - dw) / 2) : x, by = y + Math.round((h - rows2 * mag) / 2);
        if (id === 'qrcode') z += `^FO${bx},${by}^BQ${o},2,${mag}^FH_^FD${e.ecl || 'M'}A,${zesc(v)}^FS`;
        else if (id === 'datamatrix') z += `^FO${bx},${by}^BX${o},${mag},200^FH_^FD${zesc(v)}^FS`;
        else { bitmap(); }
        continue;
      }
      const hrH = e.hr && e.hr !== 'none' ? Math.round((e.hrPt || 8) / 72 * c.dpi * 1.15) : 0, mod = Math.max(1, Math.floor(w / mods)), dw = mods * mod, bh = Math.max(4, h - hrH);
      const bx = e.al === 'r' ? x + w - dw : e.al === 'l' ? x : x + Math.round((w - dw) / 2), by = e.hr === 'above' ? y + hrH : y;
      const f = hrH ? 'Y' : 'N', g = e.hr === 'above' ? 'Y' : 'N', code = ZB[id];
      const tail = code === 'BC' ? `^BC${o},${bh},${f},${g},N,A` : code === 'B3' ? `^B3${o},N,${bh},${f},${g}` : code === 'B2' ? `^B2${o},${bh},${f},${g},N` : code === 'BK' ? `^BK${o},N,${bh},${f},${g}` : `^${code}${o},${bh},${f},${g}`;
      z += `^FO${bx},${by}^BY${mod},3,${bh}${tail}^FH_^FD${zesc(v)}^FS`;
      continue;
    }
    if (e.t === 'line' && !rot) { const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm)); z += e.vert ? `^FO${x},${y}^GB${lw},${h},${lw}^FS` : `^FO${x},${y}^GB${w},${lw},${lw}^FS`; continue; }
    if (e.t === 'ell' && !rot) { const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm)); z += `^FO${x},${y}^GE${w},${h},${e.fillBox ? Math.min(w, h) : lw},B^FS`; continue; }
    if (e.t === 'box' && !rot) { const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm)); z += `^FO${x},${y}^GB${w},${h},${e.fillBox ? Math.min(w, h) : lw},B,${clamp(Math.round((e.rad || 0) * 2), 0, 8)}^FS`; continue; }
    bitmap();
  }
  return z;
}
// Filas iguales seguidas se mandan una sola vez con ^PQ (cantidad): mucho menos que enviar
function juntarPQ(filas) { const out = []; let i = 0;
  while (i < filas.length) { let k = 1; while (i + k < filas.length && filas[i + k] === filas[i] && k < 9999) k++;
    out.push(k > 1 ? filas[i].replace(/(\^PQ\d+)?\^XZ\s*$/, `^PQ${k},0,1,Y^XZ\n`) : filas[i]); i += k; }
  return out; }
function zplRow(row, c) {
  const dpm = c.dpi / 25.4, PW = Math.round((c.head || 104) * dpm), LL = Math.round(c.h * dpm);
  // El corrimiento vertical va con ^LT (mueve toda la etiqueta sin recortar el dibujo)
  const LT = clamp(Math.round((+c.dy || 0) * dpm), -120, 120);
  let z = `^XA^CI28^PW${PW}^LL${LL}^LH0,0^LT${LT}^MD${clamp(Math.round(+c.md || 0), -30, 30)}^PR${clamp(Math.round(+c.pr || 4), 2, 14)}` + (c.xMN ? `^MN${c.xMN}` : '') + (c.xMT ? `^MT${c.xMT}` : '') + (c.xMM ? `^MM${c.xMM}` : '') + (c.xTA ? `^TA${clamp(Math.round(+c.xTA * dpm), -120, 120)}` : '') + (c.xPO ? '^POI' : '^PON');
  row.forEach((it, i) => { const ox = Math.max(0, Math.round(((+c.ml || 0) + i * ((+c.w) + (+c.gap || 0)) + (+c.dx || 0)) * dpm));
    if (c.modo === 'rapido') z += zplNative(designFor(it), it, c, ox);
    else { const cv = render(designFor(it), it, c); z += `^FO${ox},0${toGF(cv)}^FS`; } });
  return z + '^PQ1^XZ\n';
}
function rowImage(row, c) {
  const dpm = c.dpi / 25.4, W = Math.round(((+c.ml || 0) + row.length * (+c.w) + (row.length - 1) * (+c.gap || 0)) * dpm) + 2, H = Math.round(c.h * dpm);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
  row.forEach((it, i) => g.drawImage(render(designFor(it), it, c), Math.round(((+c.ml || 0) + i * ((+c.w) + (+c.gap || 0))) * dpm), 0));
  return cv;
}

async function send(data) {
  const c = S.cfg;
  if (c.con === 'pdf') { (S.pdfBuf = S.pdfBuf || []).push(data); return 'OK'; }
  if (!X) { (window.__sent = window.__sent || []).push(data); return 'OK'; }
  if (c.con === 'red') return X.imprimirRed(c.ip, c.port, data, false);
  if (!c.name) throw new Error('Elige la impresora en la pestaña Impresora');
  return X.imprimirUsb(c.name, data);
}

// ---- historial ----
async function histAdd(job) { job.pc = job.pc || S.pcName || 'PC'; job.by = job.by || S.cfg.who || ''; S.hist = S.hist || []; S.hist.unshift(job); histUp(job); if (S.hist.length > 2000) S.hist.length = 2000; if (X) await X.guardar('historial', S.hist); else localStorage.setItem('historial', JSON.stringify(S.hist)); if (!$('t-historial').classList.contains('hide')) renderHist(); }
function packItems(list) { const m = new Map(); for (const it of list) { const k = [it.c, it.d, it.loc, it.q, it.qd || '', it.serie || ''].join('\u0001'); const v = m.get(k); if (v) v.n++; else m.set(k, { c: it.c, d: it.d || '', loc: it.loc || '', q: it.q ?? '', sku: it.sku || '', by: it.by || '', qd: it.qd || '', img: it.img || '', serie: it.serie || '', n: 1 }); } return [...m.values()]; }

// La base de cada impresión: el inventario de los registros (si vienen de la app) o la base elegida en esta PC
function baseTag() { const v = S.src === 'app' && S.app.inv ? 'inv:' + S.app.inv : (S.cfg.baseSel || '');
  if (v.startsWith('inv:')) { const m = (S.app.invs || []).find(i => i.id === v.slice(4)); return { base: v, baseN: m ? (m.nombre || m.id) : v.slice(4) }; }
  if (v === 'xls' && S.baseLocal) return { base: 'xls:' + S.baseLocal.name, baseN: 'Excel: ' + S.baseLocal.name };
  return { base: '', baseN: '' }; }
const curBase = () => { const v = S.cfg.baseSel || ''; return v.startsWith('inv:') ? v : v === 'xls' && S.baseLocal ? 'xls:' + S.baseLocal.name : ''; };
async function printList(list, { onDone, label, base, by, equipo } = {}) {
  const c = S.cfg; if (!list.length) return msg('No hay etiquetas seleccionadas.', 'bad');
  if (c.con === 'usb' && !c.name && X) { showTab('impresora'); return msg('Primero elige la impresora (pestaña Impresora).', 'bad'); }
  await Promise.all([...new Set(list.map(designFor))].map(preloadImgs));
  const rows = rowsOf(list, c), batch = c.con === 'driver' ? 10 : c.modo === 'rapido' ? 40 : 20;   // tandas chicas: Detener reacciona rápido
  const prog = $('prog'), bar = prog.firstElementChild; prog.classList.remove('hide'); S.stop = false;
  const btn = $('goPrint'); btn.textContent = 'Detener'; btn.onclick = () => { S.stop = true; btn.textContent = 'Deteniendo…'; };
  let sent = 0, ok = false, err = '', done = 0; if (c.con === 'pdf') S.pdfBuf = [];
  const ser = usesSerie(list), d0 = designFor(list[0]), bt = base && base.base ? base : baseTag();
  try {
    for (let i = 0; i < rows.length; i += batch) {
      if (S.stop) { err = 'detenido';
        // Lo que la impresora ya tenía en espera también se borra (~JA), para que no siga sacando etiquetas
        let vacio = false; if (c.con === 'usb' || c.con === 'red') { try { await send('~JA'); vacio = true; } catch (e) { } }
        msg(`Detenido: se enviaron ${sent} de ${rows.length} filas` + (vacio ? '; se pidió a la impresora borrar lo que tenía en espera.' : '.'), 'bad'); break; }
      const part = rows.slice(i, i + batch);
      if (c.con === 'driver') { const pages = part.map(r => rowImage(r, c).toDataURL('image/png')); const wmm = (+c.ml || 0) + c.across * c.w + (c.across - 1) * (c.gap || 0); await X.imprimirDriver(c.name, pages, wmm, c.h); }
      else await send(juntarPQ(part.map(r => zplRow(r, c))).join(''));
      sent += part.length; bar.style.width = Math.round(sent / rows.length * 100) + '%';
      msg(`Imprimiendo… ${sent} de ${rows.length} filas`);
      await new Promise(r => setTimeout(r, 30));
    }
    if (!err) { ok = true; msg(`✓ Enviadas ${list.length} etiquetas (${rows.length} filas) a la impresora.`, 'ok'); if (onDone) await onDone(); }
  } catch (e) { err = e.message || String(e); msg('No se pudo imprimir: ' + err, 'bad'); }
  finally {
    done = Math.min(list.length, sent * Math.max(1, +c.across || 1));
    if (ser && done) { S.cfg.serie = { ...(S.cfg.serie || {}), next: (+(S.cfg.serie || {}).next || 1) + done * (+(S.cfg.serie || {}).step || 1) }; save(); serieUI(); }
    if (sent || err) histAdd({ id: uid(), t: Date.now(), srcT: /^(Reimpresión|Lo que faltó): /.test(label || '') ? '' : /^Teléfono/.test(label || '') ? 'app' : S.src, src: label || srcLabel(), dis: d0 ? d0.name : '', disId: d0 ? d0.id : '', els: list.some(i => i.qd) ? null : (d0 ? JSON.parse(JSON.stringify(d0.els.map(({ _bb, _hid, ...e }) => e))) : null), total: list.length, sent: done, ok, err, items: packItems(list), size: `${c.w}×${c.h}`, ask: S.askVals || null, base: bt.base, baseN: bt.baseN, by: nomFmt(by || S.cfg.who || ''), equipo: equipo || '' });
    setTimeout(() => prog.classList.add('hide'), 1200); bar.style.width = '0'; btn.textContent = 'Imprimir'; btn.onclick = doPrint; refreshTotals();
  }
  if (c.con === 'pdf' && S.pdfBuf && S.pdfBuf.length) await pdfPrueba(S.pdfBuf.join(''), c);
  return { ok, err, sent: done };
}
const srcLabel = () => S.src === 'excel' ? (S.xls ? S.xls.name : 'Excel') : S.src === 'manual' ? 'Códigos escritos' : S.src === 'app' ? 'Registros de la app' : S.src === 'hist' ? 'Reimpresión' : S.src === 'base' ? `Base (líneas ${S.bx ? S.bx.a + '–' + S.bx.b : ''})` : 'Etiqueta suelta';
async function askBefore(list) {
  const fields = [...new Set([...new Set(list.map(designFor))].flatMap(d => d ? askFields(d) : []))];
  const vals = { ...(S.askVals || {}) };
  for (const f of fields) { const v = await ask(`Dato para esta impresión: ${f}`, vals[f] ?? ''); if (v === null) return false; vals[f] = v; }
  S.askVals = vals; return true;
}
// “Imprimir en”: mandar el trabajo a otra PC del evento (p. ej. la de otra bodega). Solo aparece si hay 2 o más PC recibiendo trabajos.
async function destLoad() { if (!S.app.db) return $('prDestBox').classList.add('hide'); try { const sn = await S.app.db.collection(usrPath()).get(); const lim = Date.now() - 10 * 60000; // solo PC conectadas
  S.pcsRecv = sn.docs.map(d => d.data()).filter(u => u.tipo === 'PC' && u.recibe && u.dev !== evDev() && (u.t || 0) > lim).sort((a, b) => String(a.equipo).localeCompare(String(b.equipo), 'es')); } catch (e) { S.pcsRecv = S.pcsRecv || []; }
  const v = $('prDest').value, on = (S.pcsRecv || []).length > 0; $('prDestBox').classList.toggle('hide', !on);
  $('prDest').innerHTML = `<option value="">Esta PC${S.pcName ? ' (' + esc(S.pcName) + ')' : ''}</option>` + (S.pcsRecv || []).map(u => `<option value="${esc(u.dev)}">PC ${esc(u.equipo || 'sin nombre')}${u.invN ? ' · ' + esc(u.invN) : ''}</option>`).join(''); $('prDest').value = (S.pcsRecv || []).some(u => u.dev === v) ? v : ''; destUI(); }
function destUI() { const o = $('prDest').value; $('goPrint').textContent = o ? 'Mandar a ' + $('prDest').selectedOptions[0].textContent.replace(' (inactiva)', '') : 'Imprimir'; }
async function sendToPc(dev, list) { const u = (S.pcsRecv || []).find(x => x.dev === dev), nom = 'PC ' + ((u && u.equipo) || ''), d0 = designFor(list[0]);
  if (!(await ask(`¿Mandar ${list.length} etiqueta${list.length === 1 ? '' : 's'} a la ${nom}?\n\nSale en la impresora de esa PC, con el diseño de esta.`, undefined, 'Mandar', 'Cancelar'))) return;
  const items = packItems(list).map(o => ({ c: String(o.c || ''), d: o.d || '', loc: o.loc || '', q: o.q ?? '', n: Math.max(1, +o.n || 1), ...(o.qd === '__txt' ? { noBar: 1 } : String(o.qd || '').startsWith('__bc:') ? { bc: o.qd.slice(5) } : {}) }));
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6), bt = baseTag();
  try { await S.app.db.doc(shPath('/trabajos/' + id)).set({ id, t: Date.now(), by: nomFmt(S.cfg.who || ''), estado: 'pendiente', items, pcEls: d0 && !list.some(i => i.qd) ? JSON.stringify(d0.els.map(({ _bb, _hid, ...e }) => e)) : null, de: 'pc', deN: S.pcName || '', para: dev, base: bt.base || '', baseN: bt.baseN || '' });
    msg(`✓ ${list.length} etiquetas mandadas a la ${nom}. Se ve en su lista de trabajos y en el Historial.`, 'ok'); } catch (e) { msg('No se pudo mandar: ' + (e.message || e), 'bad'); } }
async function doPrint() {
  let list = labelsList(); if (!list.length) return;
  if ($('prDest') && $('prDest').value) { if (!(await askBefore(list))) return; return sendToPc($('prDest').value, labelsList()); }
  if (!(await askBefore(list))) return; list = labelsList();
  // Confirmación para no imprimir de más por error (Imprimir › Confirmar antes de imprimir)
  const lim = S.cfg.confN ?? 10;
  if (lim > 0 && list.length >= lim) { const c = S.cfg, filas = rowsOf(list, c).length, d = designFor(list[0]);
    const prn = c.con === 'pdf' ? 'PDF de prueba' : c.con === 'red' ? `Red ${c.ip || ''}` : c.con === 'driver' ? `Windows · ${c.name || ''}` : `USB · ${c.name || 'sin elegir'}`;
    const t = `¿Imprimir ${list.length} etiqueta${list.length === 1 ? '' : 's'} (${filas} fila${filas === 1 ? '' : 's'})?\n\nImpresora: ${prn}\nDiseño: ${d ? d.name : ''}\n` + (list.length > 1 ? `Del ${list[0].c} al ${list[list.length - 1].c}` : `Código: ${list[0].c}`);
    if (!(await ask(t, undefined, `Imprimir ${list.length}`, 'Cancelar'))) return msg('Impresión cancelada: no se envió nada.'); }
  const fromApp = S.src === 'app' && S.cfg.fbMark;
  await printList(list, { onDone: fromApp ? markPrinted : null });

}

// ---------------- vista previa ----------------
let prevT;
function moreBadge() { const n = (S.cfg.sort ? 1 : 0) + (S.cfg.dedupe ? 1 : 0) + (S.cfg.rFrom || S.cfg.rTo ? 1 : 0); const b = $('moreBadge'); b.textContent = n; b.classList.toggle('hide', !n); }
// ¿La última etiqueta de la fila cabe en el cabezal? Lo que pase de su ancho no se imprime
function fueraCabezal() { const c = S.cfg, n = Math.max(1, +c.across || 1), fin = (+c.ml || 0) + (+c.dx || 0) + n * (+c.w || 0) + (n - 1) * (+c.gap || 0), sobra = fin - (+c.head || 104);
  const el = $('eFuera'); if (!el) return sobra;
  if (sobra > 0.15 && S.cfg.con !== 'pdf') { const k = n > 1 ? `la etiqueta ${n === 2 ? 'de la derecha' : 'número ' + n}` : 'la etiqueta';
    el.textContent = `Ojo: ${k} termina a ${fin.toFixed(1)} mm y el cabezal imprime ${(+c.head || 104)} mm: sus últimos ${sobra.toFixed(1)} mm no se imprimen. Deja ese margen libre en el diseño, o baja el margen izquierdo o la separación si la etiqueta de verdad queda más a la izquierda.`;
    el.classList.remove('hide'); } else el.classList.add('hide');
  return sobra; }
function refreshTotals() { moreBadge(); try { fueraCabezal(); } catch (e) { }
  const list = labelsList(), rows = rowsOf(list, S.cfg);
  $('totN').textContent = list.length.toLocaleString('es'); $('totF').textContent = rows.length.toLocaleString('es'); $('totNl').textContent = list.length === 1 ? 'etiqueta' : 'etiquetas'; $('totFl').textContent = rows.length === 1 ? 'fila' : 'filas';
  $('goPrint').textContent = list.length ? `Imprimir ${list.length.toLocaleString('es')} ${list.length === 1 ? 'etiqueta' : 'etiquetas'}` : 'Imprimir'; $('goPrint').disabled = !list.length; $('goTest').disabled = !list.length;
  clearTimeout(prevT); prevT = setTimeout(async () => {
    const show = rows.slice(0, 6); await Promise.all([...new Set(show.flat().map(designFor))].map(preloadImgs));
    const box = $('prev'); box.innerHTML = ''; const warns = new Set();
    for (const r of show) { const cv = rowImage(r, S.cfg); box.appendChild(cv); r.forEach(it => (render(designFor(it), it, S.cfg)._warns || []).forEach(w => warns.add(w))); }
    if (rows.length > show.length) box.insertAdjacentHTML('beforeend', `<div class="more">…y ${rows.length - show.length} filas más</div>`);
    if (!rows.length) box.innerHTML = '<div class="more">Elige etiquetas a la izquierda</div>';
    if (warns.size) box.insertAdjacentHTML('beforeend', `<div class="more" style="color:var(--bad)">⚠ ${[...warns].slice(0, 3).map(esc).join('<br>⚠ ')}</div>`);
  }, 120);
}

// ---------------- tabla de etiquetas ----------------
// Paginación de listados (Imprimir, Historial): página que toca y botones debajo del listado
var PGR = {}, PGH = {}; S.pgs = {};
['input', 'change'].forEach(t => document.addEventListener(t, e => { const sec = e.target.closest && e.target.closest('main.tab'); if (!sec) return; for (const k in PGH) { const h = PGH[k]; if (h && sec.contains(h) && !h.contains(e.target)) S.pgs[k] = 1; } }, true));
function paginar(key, list, el, size, rerender) { S.pgs = S.pgs || {}; size = size || 100; const n = list.length, pages = Math.max(1, Math.ceil(n / size)); const p = Math.min(Math.max(1, S.pgs[key] || 1), pages); S.pgs[key] = p; const a = (p - 1) * size; PGR[key] = rerender;
  const host = el.closest('.tblwrap') || el.closest('table') || el; PGH[key] = host; let bar = document.querySelector(`.pager[data-pgk="${key}"]`);
  if (!bar) { bar = document.createElement('div'); bar.className = 'pager row'; bar.style.cssText = 'justify-content:center;align-items:center;gap:6px;margin-top:8px'; bar.dataset.pgk = key; host.after(bar);
    bar.onclick = e => { const b = e.target.closest('[data-p]'); if (!b || b.disabled) return; S.pgs[key] = +b.dataset.p; try { PGR[key] && PGR[key](); } catch (er) { } const w = el.closest('.tblwrap'); if (w) w.scrollTop = 0; try { host.scrollIntoView({ block: 'nearest' }); } catch (er) { } }; }
  bar.innerHTML = n > size ? `<button type="button" data-p="1" ${p === 1 ? 'disabled' : ''} title="Primera">«</button><button type="button" data-p="${p - 1}" ${p === 1 ? 'disabled' : ''}>‹ Anterior</button><span class="small" style="padding:0 10px"><b>${(a + 1).toLocaleString('es')}–${Math.min(a + size, n).toLocaleString('es')}</b> de ${n.toLocaleString('es')}</span><button type="button" data-p="${p + 1}" ${p === pages ? 'disabled' : ''}>Siguiente ›</button><button type="button" data-p="${pages}" ${p === pages ? 'disabled' : ''} title="Última">»</button>` : '';
  return list.slice(a, a + size); }
// Nombres siempre como “Kevin Portillo”
function nomFmt(v) { return String(v || '').trim().replace(/\s+/g, ' ').toLowerCase().replace(/(^|[\s\-'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()); }
function renderTable() {
  // El filtro de áreas solo cuenta si la lista tiene áreas (si no, quedaría vacía por un filtro de antes)
  const q = $('fq').value.trim().toUpperCase(), aset = S.items.some(it => String(it.loc || '').trim()) ? areaSet() : null;
  let vis = 0;
  const suelta = S.src === 'suelta';   // etiqueta suelta: lo escrito se imprime tal cual (sin filtros de áreas ni búsqueda)
  for (const it of S.items) { it.hidden = !suelta && ((aset && !aset(it.loc)) || (q && !(`${it.c} ${it.d} ${it.loc} ${it.sku || ''}`.toUpperCase().includes(q)))); if (suelta) it.sel = true; if (!it.hidden) vis++; }
  const rows = paginar('tbl', ordenar(S.items.filter(it => !it.hidden)), $('tbl'), 100, renderTable);
  $('tbl').tBodies[0].innerHTML = rows.map(it => `<tr data-i="${it._i}" class="${it.sel ? '' : 'off'}"><td><input type="checkbox" ${it.sel ? 'checked' : ''} aria-label="Imprimir ${esc(it.c)}"></td>
    <td><code>${esc(it.c)}</code>${it.alt ? `<span class="alt">${esc(it.alt)}</span>` : ''}</td><td>${esc(it.d || '')}</td><td>${esc(it.loc || '')}</td><td>${esc(it.q ?? '')}</td>
    <td><input type="number" min="0" max="999" value="${it.n}" aria-label="Etiquetas de ${esc(it.c)}"></td></tr>`).join('') || `<tr><td colspan="6" class="muted" style="padding:24px;text-align:center">${S.items.length ? 'Nada con ese filtro.' : 'Aún no hay etiquetas: carga un Excel, escribe códigos o trae los registros de la app.'}</td></tr>`;
  const sel = S.items.filter(i => i.sel && !i.hidden).length;
  $('tblInfo').textContent = S.items.length ? `${vis.toLocaleString('es')} de ${S.items.length.toLocaleString('es')} filas · ${sel.toLocaleString('es')} seleccionadas` : '';
  $('fSel').checked = vis > 0 && S.items.every(i => i.hidden || i.sel);
  const tries = S.items.slice(0, 30); $('dTry').innerHTML = (tries.length ? tries : [SAMPLE]).map((it, i) => `<option value="${i}">${esc(it.c)}${it.d ? ' — ' + esc(it.d) : ''}</option>`).join('');
  refreshTotals();
}
// Áreas: "1-5, 8, 12-20" (rangos y sueltas); compara sin los ceros de adelante
function areaSet() { const t = $('fArea').value.trim(); if (!t) return null; const parts = t.replace(/\s*-\s*/g, '-').split(/[,;\s]+/).filter(Boolean), sets = [];
  for (const p of parts) { const m = p.match(/^([0-9A-Z]+)\s*-\s*([0-9A-Z]+)$/i); if (m && /^\d+$/.test(m[1]) && /^\d+$/.test(m[2])) { const a = +m[1], b = +m[2]; sets.push(v => { const n = +String(v).replace(/\D/g, ''); return /\d/.test(v) && n >= Math.min(a, b) && n <= Math.max(a, b); }); } else { const k = K(p); sets.push(v => K(v) === k); } }
  return v => v != null && v !== '' && sets.some(f => f(String(v))); }
function areaList() { const cnt = new Map(); for (const it of S.items) if (it.loc) cnt.set(it.loc, (cnt.get(it.loc) || 0) + 1); const f = areaSet();
  $('apList').innerHTML = [...cnt].sort((a, b) => String(a[0]).localeCompare(String(b[0]), 'es', { numeric: true })).map(([a, n]) => `<label><input type="checkbox" value="${esc(a)}" ${f && f(a) ? 'checked' : ''}> ${esc(a)} <small>${n}</small></label>`).join('') || '<span class="muted small">No hay áreas en estos datos</span>'; }
// Pasa las áreas marcadas a texto corto con rangos: 00001-00005, 00008
function areaText(list) { const nums = list.filter(a => /^\d+$/.test(a)).sort((a, b) => +a - +b), other = list.filter(a => !/^\d+$/.test(a)), out = [];
  for (let i = 0; i < nums.length; i++) { let j = i; while (j + 1 < nums.length && +nums[j + 1] === +nums[j] + 1) j++; out.push(j > i ? `${nums[i]}-${nums[j]}` : nums[i]); i = j; }
  return [...out, ...other].join(', '); }
// Cuántas etiquetas sale de cada código: 1, o lo que diga la columna Cantidad (u otra columna con números)
const numOf = v => { if (typeof v === 'number') return v; const t = String(v ?? '').trim().replace(/\s/g, ''); if (!t) return NaN; const n = /,\d{1,2}$/.test(t) && !/\./.test(t) ? t.replace(',', '.') : t.replace(/,/g, ''); return parseFloat(n); };
function qtyOf(it) { const pf = S.cfg.porFila || '1'; if (pf === '1') return 1;
  const v = pf === 'q' ? numOf(it.q) : numOf(it.raw ? it.raw[pf.slice(4)] : NaN);
  let n = isFinite(v) && v > 0 ? Math.ceil(v - 1e-9) : (S.cfg.qZero ? 0 : 1);
  const mx = +S.cfg.qMax || 0; if (mx && n > mx) n = mx; return n; }
function porFilaOpts() { const sel = $('porFila'), cur = S.cfg.porFila || '1'; let o = '<option value="1">1 de cada código</option><option value="q">Según la columna Cantidad</option>';
  if (S.src === 'excel' && S.xls) { const used = ['mQ', 'mC', 'mC2', 'mL', 'mD'].map(id => +$(id).value); S.xls.head.forEach((h, i) => { if (used.includes(i) || !h || /area|área|ubic|code|c[oó]d|sku|barra|fecha|time|hora|date/i.test(h)) return; const vals = S.xls.data.slice(0, 200).map(r => r[i]).filter(v => String(v ?? '').trim() !== ''); const nums = vals.map(numOf).filter(isFinite); if (vals.length && nums.length / vals.length > 0.8 && !vals.some(v => /^0\d/.test(String(v).trim())) && Math.max(...nums) < 100000) o += `<option value="col:${esc(h)}">Según la columna «${esc(h)}»</option>`; }); }
  sel.innerHTML = o; sel.value = [...sel.options].some(x => x.value === cur) ? cur : '1'; $('qOpts').classList.toggle('hide', sel.value === '1'); }
function applyQty() { S.items.forEach(it => { if (!it._fixN) it.n = qtyOf(it); }); renderTable(); refreshTotals();
  if (S.cfg.porFila && S.cfg.porFila !== '1') { const vis = S.items.filter(i => i.sel && !i.hidden), tot = vis.reduce((a, b) => a + (+b.n || 0), 0), z = vis.filter(i => !i.n).length;
    msg(`${tot.toLocaleString('es')} etiquetas según la cantidad de ${vis.length.toLocaleString('es')} códigos${z ? ` · ${z} con cantidad 0 no se imprimen` : ''}.`, 'ok'); } }
// Solo lo que sirve para cada fuente: sin lista en Etiqueta suelta, áreas solo si hay áreas, cantidad solo si viene de una columna
function listUI() { const suelta = S.src === 'suelta', hayArea = S.items.some(it => String(it.loc || '').trim()), hayCol = (S.src === 'excel' || S.src === 'app') && S.items.some(it => it.q !== '' && it.q != null);
  $('listCard').classList.toggle('hide', suelta);
  // Registros de la app: lo que guardan es la ubicación (no el área del detallado)
  const ub = S.src === 'app', L = ub ? ['Ubicación', 'ubicación', 'ubicaciones'] : ['Área', 'área', 'áreas'];
  $('thLoc').textContent = L[0]; $('apSum').textContent = 'Elegir ' + L[2]; $('fArea').placeholder = ub ? 'Ubicaciones: A01, B02…' : 'Áreas: 1-5, 8, 12-20';
  $('fq').placeholder = `Filtrar: código, descripción o ${L[1]}`; const so = $('fSort').querySelector('option[value="loc"]'); if (so) so.textContent = 'Por ' + L[1];
  // La base solo sirve para los registros (de qué inventario salen) y para los códigos escritos (completar descripciones)

  // En Etiqueta suelta con texto, QR o imagen no se usa el diseño ni el contador (solo con "Mi diseño elegido")
  const propio = suelta && $('sDis').value !== '__dis'; $('pDisL').classList.toggle('hide', propio); $('seBox').classList.toggle('hide', propio);
  document.querySelectorAll('#listCard .aOnly').forEach(el => el.classList.toggle('hide', !hayArea));
  $('porFilaL').classList.toggle('hide', !hayCol); if (!hayCol) $('qOpts').classList.add('hide'); else $('qOpts').classList.toggle('hide', $('porFila').value !== 'q'); }
function setItems(list) {
  S.items = list.map((it, i) => ({ sel: true, ...it, _i: i, _fixN: it.n != null, n: it.n ?? qtyOf(it) }));
  porFilaOpts();
  areaList();
  try { listUI(); } catch (e) { }
  renderTable();
}
$('tbl').addEventListener('input', e => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; const it = S.items[+tr.dataset.i];
  if (e.target.type === 'checkbox') { it.sel = e.target.checked; tr.classList.toggle('off', !it.sel); } else { it.n = Math.max(0, +e.target.value || 0); it._fixN = true; }
  const sel = S.items.filter(i => i.sel && !i.hidden).length; $('tblInfo').textContent = $('tblInfo').textContent.replace(/[\d.,]+ seleccionadas/, sel.toLocaleString('es') + ' seleccionadas'); refreshTotals(); });
$('fq').oninput = renderTable;
let faT; $('fArea').oninput = () => { clearTimeout(faT); faT = setTimeout(() => { renderTable(); areaList(); }, 250); };
$('apList').onchange = () => { const on = [...$('apList').querySelectorAll('input:checked')].map(x => x.value), all = $('apList').querySelectorAll('input').length; $('fArea').value = on.length === all ? '' : areaText(on); renderTable(); };
$('apAll').onclick = () => { $('fArea').value = ''; renderTable(); areaList(); };
$('apNone').onclick = () => { $('fArea').value = '-'; $('apList').querySelectorAll('input').forEach(x => x.checked = false); renderTable(); };
document.addEventListener('click', e => { document.querySelectorAll('.apick').forEach(d => { if (d.open && !d.contains(e.target)) d.open = false; }); });
// Los menús se abren junto a su botón pero siempre dentro de la ventana (antes ensanchaban la pantalla y quedaban cortados)
function apAcomoda(d) { const b = d.querySelector('.apbox'), s = d.querySelector('summary'); if (!d.open || !b || !s) return;
  b.classList.add('fijo'); b.style.maxHeight = 'none'; const r = s.getBoundingClientRect(), W = document.documentElement.clientWidth, H = window.innerHeight, m = 8, top0 = (document.querySelector('header.top') || s).getBoundingClientRect().bottom;
  if (r.bottom < top0 || r.top > H) { d.open = false; return; }
  b.style.width = Math.min(340, W - 2 * m) + 'px'; const h = Math.min(b.scrollHeight + 2, 380), abajo = H - r.bottom - 4 - m, arriba = r.top - 4 - top0 - 4;
  const sube = abajo < Math.min(h, 200) && arriba > abajo, alto = Math.max(120, Math.min(h, sube ? arriba : abajo)); b.style.maxHeight = alto + 'px';
  b.style.left = Math.max(m, Math.min(r.left, W - m - b.offsetWidth)) + 'px'; b.style.top = (sube ? r.top - 4 - Math.min(alto, b.offsetHeight) : r.bottom + 4) + 'px'; }
const apTodos = () => document.querySelectorAll('details.apick[open]').forEach(apAcomoda);
document.querySelectorAll('details.apick').forEach(d => d.addEventListener('toggle', () => apAcomoda(d)));
window.addEventListener('resize', apTodos); document.addEventListener('scroll', e => { if (!(e.target.closest && e.target.closest('.apbox'))) apTodos(); }, true);
document.addEventListener('keydown', e => { if (e.key === 'Escape') document.querySelectorAll('details.apick[open]').forEach(d => { d.open = false; d.querySelector('summary').focus(); }); });
$('fSel').onchange = () => { const v = $('fSel').checked; S.items.forEach(i => { if (!i.hidden) i.sel = v; }); renderTable(); };
$('porFila').onchange = () => { S.cfg.porFila = $('porFila').value; save(); $('qOpts').classList.toggle('hide', S.cfg.porFila === '1'); applyQty(); };
$('qMax').oninput = () => { S.cfg.qMax = $('qMax').value; save(); applyQty(); }; $('qZero').onchange = () => { S.cfg.qZero = $('qZero').checked; save(); applyQty(); };

// ---------------- fuente: Excel ----------------
const HDR = { c: /^(barcode|codigo|código|code|cod|c[oó]digo de barras|part ?no|n[uú]mero de parte)$/i, c2: /^(sku|codigo sistema|item|articulo|artículo)$/i, d: /^(descripcion|descripción|description|desc|nombre)$/i, q: /^(cantidad|qty|cant|existencia|conteo|unidades)$/i, l: /^(area|área|ubicacion|ubicación|location|loc|bodega)$/i , t: /^(time ?stamp|fecha( ?y)? ?hora|fecha de ingreso|hora de ingreso|hora|date ?time|ingreso)$/i };
function loadXls(buf, name) {
  try {
    const wb = XLSX.read(buf, { type: 'array', raw: true, cellDates: false });
    const ws = wb.Sheets[wb.SheetNames[0]]; const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    let h = 0; for (let i = 0; i < Math.min(15, rows.length); i++) if (rows[i].filter(v => String(v).trim()).length >= 2) { h = i; break; }
    const head = rows[h].map((v, i) => String(v).trim() || `Columna ${i + 1}`);
    // La hora de ingreso, con todos sus decimales (el texto de Excel la redondea a casi un segundo)
    const ti = head.findIndex(x => HDR.t.test(x));
    // Fecha y hora tal como vienen. Si Excel la guarda como número (el reporte de RGIS), el lector la corre según la zona horaria de la PC: se corrige
    if (ti >= 0) { const raw = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' }), tz = new Date().getTimezoneOffset() / 1440;
      rows.forEach((r, i) => { const v = raw[i] && raw[i][ti]; if (i > h && typeof v === 'number' && /^\d+(\.\d+)?$/.test(String(r[ti]).trim())) r[ti] = fechaTxt(v - tz); }); }
    const data = rows.slice(h + 1).filter(r => r.some(v => String(v).trim()));
    loadTable(name, head, data);
  } catch (e) { msg('No se pudo leer el Excel: ' + e.message, 'bad'); }
}
// Reporte PDF (Detallado de Área de RGIS u otro con las mismas columnas)
async function loadPdf(buf, name) {
  try { msg('Leyendo el PDF…');
    if (!window.pdfjsLib) throw new Error('falta el lector de PDF'); pdfjsLib.GlobalWorkerOptions.workerSrc = '../node_modules/pdfjs-dist/build/pdf.worker.min.js';
    const rows = await parsePdfReport(pdfjsLib, buf);
    if (!rows.length) throw new Error('no encontré la tabla (Area · Barcode · SKU · Descripción · Qty)');
    const head = ['Area', 'barcode', 'SKU', 'Descripcion', 'Cantidad', 'Precio', 'Total'];
    loadTable(name, head, rows.map(r => head.map(k => r[k] ?? '')));
  } catch (e) { msg('No se pudo leer el PDF: ' + e.message, 'bad'); }
}
function loadFile(buf, name) { return /\.pdf$/i.test(name) ? loadPdf(buf, name) : loadXls(buf, name); }
function loadTable(name, head, data) {
  try {
    // Cargar un archivo deja la fuente en Excel (los registros de los teléfonos ya no tocan esta lista)
    if (S.src !== 'excel') { S.src = 'excel'; document.querySelectorAll('.srcs button').forEach(b => b.classList.toggle('on', b.dataset.src === 'excel')); document.querySelectorAll('.card.src').forEach(c => c.classList.toggle('hide', c.id !== 's-excel')); }
    S.xls = { name, head, data };
    const opt = (sel, allowNone) => (allowNone ? '<option value="-1">— ninguna —</option>' : '') + head.map((x, i) => `<option value="${i}">${esc(x)}</option>`).join('');
    const pick = re => head.findIndex(x => re.test(x));
    $('mC').innerHTML = opt(false); $('mC2').innerHTML = opt(true); $('mD').innerHTML = opt(true); $('mQ').innerHTML = opt(true); $('mL').innerHTML = opt(true);
    const c = pick(HDR.c), c2 = pick(HDR.c2);
    $('mC').value = c >= 0 ? c : (c2 >= 0 ? c2 : 0); $('mC2').value = c >= 0 && c2 >= 0 ? c2 : -1;
    $('mD').value = pick(HDR.d); $('mQ').value = pick(HDR.q); $('mL').value = pick(HDR.l); S.xls.ti = pick(HDR.t);
    $('xlsMap').classList.remove('hide'); $('xlsName').textContent = `${name} · ${data.length.toLocaleString('es')} filas${/\.pdf$/i.test(name) ? ' (del PDF)' : ''}`;
    buildXls();
  } catch (e) { msg('No se pudo leer el Excel: ' + e.message, 'bad'); }
}
// Hora de ingreso: número de Excel (días desde 1900), "12/21/2026 10:39:42 AM" (mes/día) o ISO. Devuelve ms o null
// Número de fecha de Excel → "12/28/2026 9:38:56 AM" (como lo muestra el reporte)
function fechaTxt(serial) { const d = new Date(Math.round((serial - 25569) * 86400) * 1000); let h = d.getUTCHours(); const ap = h < 12 ? 'AM' : 'PM'; h = h % 12 || 12;
  const p2 = n => String(n).padStart(2, '0'); return `${d.getUTCMonth() + 1}/${d.getUTCDate()}/${d.getUTCFullYear()} ${h}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())} ${ap}`; }
function parseTs(v) { const t = String(v ?? '').trim(); if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) { const n = parseFloat(t); return n > 20000 && n < 80000 ? Math.round((n - 25569) * 864e5) : null; }
  let m = t.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]\.?\s?M\.?)?$/i);
  if (m) { let h = +m[4]; const pm = m[7] && /p/i.test(m[7]); if (m[7]) { if (h === 12) h = 0; if (pm) h += 12; } return Date.UTC(+m[3], +m[1] - 1, +m[2], h, +m[5], +(m[6] || 0)); }
  const d = Date.parse(t); return isNaN(d) ? null : d; }
function buildXls() {
  if (!S.xls) return; const { head, data } = S.xls, ix = id => +$(id).value;
  const c = ix('mC'), c2 = ix('mC2'), d = ix('mD'), q = ix('mQ'), l = ix('mL'), tc = S.xls.ti ?? -1;
  const list = []; S.base = new Map([...S.base].filter(([, v]) => v._src !== 'xls'));
  for (const r of data) {
    const a = String(r[c] ?? '').trim(), b = c2 >= 0 ? String(r[c2] ?? '').trim() : '';
    let code = a, alt = '';
    // El “barcode” es lo que se leyó o escribió; si no corresponde al código del sistema (SKU), se imprime el del sistema
    if (b && (!a || K(a) !== K(b))) { code = b; alt = a ? `leído: ${a}` : ''; }
    if (!code) continue;
    const raw = {}; head.forEach((hh, i) => raw[hh] = r[i]);
    const it = { c: code, sku: b, d: d >= 0 ? String(r[d] ?? '').trim() : '', q: q >= 0 ? String(r[q] ?? '').trim() : '', loc: l >= 0 ? String(r[l] ?? '').trim() : '', alt, raw, ts: tc >= 0 ? parseTs(r[tc]) : null };
    if (!it.d) { const bb = S.base.get(K(code)); if (bb) it.d = bb.d; }
    list.push(it); if (it.d) S.base.set(K(code), { c: code, d: it.d, _src: 'xls' });
  }
  setItems(list); try { sortUI(); } catch (e) { }
  const alts = list.filter(i => i.alt).length;
  msg(`${list.length.toLocaleString('es')} filas listas${alts ? ` · ${alts} usan el código del sistema porque el leído no coincidía` : ''}.`, 'ok');
}
['mC', 'mC2', 'mD', 'mQ', 'mL'].forEach(id => $(id).onchange = () => { buildXls(); sortUI(); });
// Ordenar: las opciones de siempre y, si cargaste un Excel, cualquier otra de sus columnas (por ejemplo TimeStamp)
const SORT_FIJAS = [['', 'Como viene'], ['loc', 'Por área'], ['c', 'Por código'], ['d', 'Por descripción']];   // "Por área" dice "Por ubicación" con los registros de la app (listUI)
function sortUI() { const sel = $('fSort'); if (!sel) return; const cols = [];
  if (S.src === 'excel' && S.xls) { const ix = id => +$(id).value, usadas = new Set(['mC', 'mC2', 'mD', 'mQ', 'mL'].map(ix).filter(v => v >= 0));
    S.xls.head.forEach((h, i) => { if (!usadas.has(i)) cols.push(h); }); }
  let v = S.cfg.sort || ''; if (v === 't') v = S.xls && S.xls.ti >= 0 ? 'col:' + S.xls.head[S.xls.ti] : '';
  sel.innerHTML = SORT_FIJAS.map(([k, t]) => `<option value="${k}">${t}</option>`).join('') + cols.map(h => `<option value="${esc('col:' + h)}">Por ${esc(h)}</option>`).join('');
  sel.value = [...sel.options].some(o => o.value === v) ? v : ''; if (S.src === 'app') { const o = sel.querySelector('option[value="loc"]'); if (o) o.textContent = 'Por ubicación'; } }
$('xlsBtn').onclick = () => $('xlsIn').click();
$('xlsIn').onchange = async e => { const f = e.target.files[0]; e.target.value = ''; if (f) loadFile(new Uint8Array(await f.arrayBuffer()), f.name); };
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('drop'); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('drop'); });
document.addEventListener('drop', async e => { e.preventDefault(); document.body.classList.remove('drop'); const f = e.dataTransfer.files[0]; if (!f) return;
  if (/\.(xlsx|xls|csv|pdf)$/i.test(f.name)) { showTab('imprimir'); setSrc('excel'); loadFile(new Uint8Array(await f.arrayBuffer()), f.name); } });

// ---------------- fuente: escritos ----------------
function buildManual() {
  const list = [];
  for (const line of $('manTxt').value.split(/\n/)) { const m = line.trim().match(/^(.+?)(?:\s*[,;\t]\s*(\d+))?$/); if (!m || !m[1].trim()) continue;
    const code = m[1].trim(), n = m[2] ? +m[2] : null, b = S.base.get(K(code));
    list.push({ c: b && K(b.c) === K(code) ? (code.replace(/[^0-9A-Z]/gi, '') === b.c.replace(/[^0-9A-Z]/gi, '') ? code : b.c) : code, d: b ? b.d : '', q: n ?? '', n: n ?? 1, alt: b ? '' : (S.base.size ? 'no está en la base' : '') }); }
  setItems(list);
}
let manT; $('manTxt').oninput = () => { clearTimeout(manT); manT = setTimeout(buildManual, 300); };

// ---------------- fuente: códigos de la base, por número de línea ----------------
const BX_MAX = 5000;
function buildBase() {
  const all = [...S.base.values()].filter(v => v._src !== 'xls'), tot = all.length;
  const a = Math.max(1, parseInt($('bxFrom').value, 10) || 1), b0 = parseInt($('bxTo').value, 10), b = Math.min(tot, b0 > 0 ? b0 : tot);
  if (!tot) { S.bx = null; $('bxInfo').textContent = 'Elige arriba un inventario con base.'; setItems([]); return; }
  let rows = []; for (let i = a - 1; i < b; i++) { const v = all[i]; if ($('bxStock').checked && !(+v.q > 0)) continue; rows.push({ c: v.c, d: v.d || '', q: '', n: 1, ln: i + 1 }); }
  const corto = rows.length > BX_MAX; if (corto) rows = rows.slice(0, BX_MAX);
  S.bx = { a, b: corto ? rows[rows.length - 1].ln : b };
  $('bxInfo').textContent = a > b ? `La base tiene ${tot.toLocaleString('es')} líneas.` : `Líneas ${a.toLocaleString('es')} a ${S.bx.b.toLocaleString('es')} de ${tot.toLocaleString('es')}${corto ? ` · máximo ${BX_MAX.toLocaleString('es')} códigos a la vez` : ''}.`;
  setItems(rows);
}
let bxT; $('bxFrom').oninput = $('bxTo').oninput = () => { clearTimeout(bxT); bxT = setTimeout(buildBase, 300); }; $('bxStock').onchange = buildBase;

// ---------------- fuente: etiqueta suelta ----------------
function buildSuelta() {
  const kind = $('sDis').value, n = Math.max(1, +$('sN').value || 1);
  $('sImgBtn').classList.toggle('hide', kind !== '__img');
  let list;
  if (kind === '__img') list = S.sImg ? [{ c: 'IMAGEN', d: '', qd: '__img', img: S.sImg, n }] : [];
  else list = $('sTxt').value.split(/\n/).map(t => t.trim()).filter(Boolean).map(t => ({ c: t, d: '', qd: kind === '__dis' ? null : kind, n }));
  setItems(list);
}
$('sTxt').oninput = buildSuelta; $('sDis').onchange = buildSuelta; $('sN').oninput = buildSuelta;
$('sImgBtn').onclick = () => $('sImg').click();
$('sImg').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const rd = new FileReader(); rd.onload = async () => { S.sImg = await shrinkImg(rd.result); await loadImg(S.sImg); buildSuelta(); }; rd.readAsDataURL(f); };
function shrinkImg(src) { return new Promise(r => { const im = new Image(); im.onload = () => { const k = Math.min(1, 1200 / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas'); cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k); const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(im, 0, 0, cv.width, cv.height); r(cv.toDataURL('image/png')); }; im.onerror = () => r(src); im.src = src; }); }

// ---------------- fuente: registros de la app (Firebase) ----------------
const dec = v => { if (Array.isArray(v)) return v.map(dec); if (v && typeof v === 'object') { const ks = Object.keys(v); if (ks.length === 1 && ks[0] === '__json' && typeof v.__json === 'string') return JSON.parse(v.__json); const o = {}; for (const k of ks) o[k] = dec(v[k]); return o; } return v; };
const teamKey = t => { t = String(t || '').trim().toUpperCase().replace(/\s+/g, ''); return t.length >= 12 ? t : `INVENTARIO-${t}`; }; // igual que en el teléfono
const invPath = (p = '') => (S.cfg.team && S.cfg.team.trim() ? `equipos/${teamKey(S.cfg.team)}/inventarios` : 'inventarios') + p;
function cambioWatchPc() { try { if (S.app.unsubCambio) S.app.unsubCambio(); S.app.unsubCambio = S.app.db.doc(invPath('/_pc/cfg/cambio_' + evDev())).onSnapshot(sn => { if (!sn.exists) return; const d = sn.data() || {}; if (!(d.t > (+S.cfg.cambioT || 0))) return; S.cfg.cambioT = d.t; save(true);
      if (!d.id || S.cfg.baseSel === 'inv:' + d.id) return; if (!(S.app.invs || []).some(i => i.id === d.id)) return msg(`${d.por || 'Un supervisor'} quiso cambiar esta PC a “${d.nombre || d.id}”, pero esa base ya no existe.`, 'bad');
      baseSelect('inv:' + d.id, ''); msg(`${nomFmt(d.por) || 'Un supervisor'} cambió la base de esta PC a “${d.nombre || d.id}”.`, 'ok'); }, () => { }); } catch (e) { } }
async function fbConnect() {
  const st = $('fbSt'); if (!String(S.cfg.team || '').trim()) { S.app.db = null; st.textContent = 'Inicia sesión con el Auth y el CCode del evento.'; return; } st.textContent = 'Conectando…';
  try {
    let cfg = window.FIREBASE_CONFIG; if (S.cfg.fbCfg.trim()) { const o = {}; for (const m of S.cfg.fbCfg.matchAll(/["']?(\w+)["']?\s*:\s*["']([^"']+)["']/g)) o[m[1]] = m[2]; if (o.apiKey) cfg = o; }
    if (!window.firebase || !cfg || !cfg.apiKey) throw new Error('Falta la configuración de Firebase');
    if (!firebase.apps.length) firebase.initializeApp(cfg);
    const auth = firebase.auth(); if (!auth.currentUser) await auth.signInAnonymously();
    S.app.db = firebase.firestore();
    const snap = await S.app.db.collection(invPath()).get();
    S.app.invs = snap.docs.map(d => ({ id: d.id, ...dec(d.data()) })).sort((a, b) => (b.creado || 0) - (a.creado || 0));
    $('aInv').innerHTML = S.app.invs.length ? S.app.invs.map(i => `<option value="${esc(i.id)}">${esc(i.nombre || i.id)}</option>`).join('') : '<option value="">No hay inventarios (revisa el código de equipo)</option>';
    st.textContent = `✓ Conectado · ${S.app.invs.length} inventarios`; st.style.color = 'var(--ok)';
    // Bases en vivo: si un teléfono sube, borra o renombra una base, la PC lo ve sin reconectar
    try { if (S.app.unsubInvs) S.app.unsubInvs(); S.app.unsubInvs = S.app.db.collection(invPath()).onSnapshot(sn => { const nu = sn.docs.map(d => ({ id: d.id, ...dec(d.data()) })).sort((a, b) => (b.creado || 0) - (a.creado || 0));
      const v = $('aInv').value; S.app.invs = nu; $('aInv').innerHTML = nu.length ? nu.map(i => `<option value="${esc(i.id)}">${esc(i.nombre || i.id)}</option>`).join('') : '<option value="">No hay inventarios</option>'; if (nu.some(i => i.id === v)) $('aInv').value = v;
      try { baseUI(); } catch (e) { } try { if (!$('t-historial').classList.contains('hide')) renderHist(); } catch (e) { } try { if (!$('t-usuarios').classList.contains('hide')) renderUsr(); } catch (e) { } }, () => { }); } catch (e) { }
    // Un supervisor puede cambiarle la base a esta PC desde Usuarios (en otra PC o en un teléfono)
    cambioWatchPc();
    shList(); histSync(); setTimeout(() => presUpPc(true), 3000); setTimeout(calibPull, 3500); try { evStart(); } catch (e) { } try { evWatchSesPc(); } catch (e) { }
    const keep = S.cfg.baseSel && S.cfg.baseSel.startsWith('inv:') && S.app.invs.some(i => i.id === S.cfg.baseSel.slice(4));
    // Sin base elegida (o ya no existe): la misma que tiene abierta Validar; si no hay, la primera
    let mv = ''; try { mv = JSON.parse(localStorage.getItem('curInv') || '""'); } catch (e) { }
    if (S.app.invs.some(i => i.id === mv) && S.cfg.baseSel !== 'inv:' + mv) { S.cfg.baseSel = 'inv:' + mv; S.cfg.baseBod = ''; save(); }   // un solo inventario: el de Validar
    else if (!keep && S.app.invs.length) { S.cfg.baseSel = 'inv:' + S.app.invs[0].id; S.cfg.baseBod = ''; save(); }
    baseUI(); if (S.app.invs.length) { S.app.inv = S.cfg.baseSel.slice(4); $('aInv').value = S.app.inv; if (S.app.baseFor !== S.app.inv) await baseSelect(S.cfg.baseSel); await appLoad(); }
  } catch (e) { st.textContent = 'No se pudo conectar: ' + (e.message || e); st.style.color = 'var(--bad)'; }
}
async function appBase(id) { if (!S.cfg.fbBase || S.cfg.baseSel === 'inv:' + id) return; await baseSelect('inv:' + id, ''); }
async function appLoad() {
  if (!S.app.db) return msg('Primero conecta en “Conexión con la app”.', 'bad');
  const id = S.app.inv || $('aInv').value; if (!id) return; S.app.inv = id; S.app.regFor = id;
  msg('Trayendo registros…');
  try {
    const w = await appWatch(id); if (w instanceof Error) throw w;
    appOpts();
    await appBods(id); if (S.cfg.aBod != null) $('aBod').value = [...$('aBod').options].some(o => o.value === S.cfg.aBod) ? S.cfg.aBod : ''; appFilter();
  } catch (e) { msg('No se pudieron traer los registros: ' + e.message, 'bad'); }
}
const regDay = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function appOpts() { const days = [...new Set(S.app.reg.map(r => regDay(r.t || 0)))].sort().reverse(), whos = [...new Set(S.app.reg.map(r => nomFmt(r.by) || 'Sin nombre'))].sort((a, b) => a.localeCompare(b, 'es'));
  const dv = $('aDay').value, wv = $('aWho').value;
  $('aDay').innerHTML = '<option value="">Todos</option>' + days.map(d => `<option ${d === dv ? 'selected' : ''}>${d}</option>`).join('');
  $('aWho').innerHTML = '<option value="">Todos</option>' + whos.map(w => `<option ${w === wv ? 'selected' : ''}>${esc(w)}</option>`).join(''); }
// Los registros que pasan los filtros (día, quién, sin imprimir y bodega de la base elegida), los más nuevos primero
function appList() { const dv = $('aDay').value, wv = $('aWho').value, ni = $('aNoImp').checked, bv = $('aBod').value, inB = r => { if (!bv) return true; const s = S.app.bodOf && S.app.bodOf.get(K(r.c)); return !!(s && s.has(bv)); };
  return S.app.reg.filter(r => (!dv || regDay(r.t || 0) === dv) && (!wv || (nomFmt(r.by) || 'Sin nombre') === wv) && (!ni || !r.imp) && inB(r)).sort((a, b) => (b.t || 0) - (a.t || 0))
    .map(r => ({ c: r.c, d: r.d, loc: r.loc, q: r.q ?? '', by: r.by, n: Math.max(1, +r.n || 1), _nReg: Math.max(1, +r.n || 1), _reg: r._id })); }
// Solo toca la lista si la fuente elegida son los registros: si cargaste un Excel, los registros no lo reemplazan
function appFilter() { if (S.src !== 'app' || S.histLoad) return; const list = appList(), ni = $('aNoImp').checked;
  setItems(list); msg(`${list.length} registros${ni ? ' sin imprimir' : ''}.`, 'ok');
}
// Registros de la app en vivo: lo que registran los teléfonos aparece solo en la lista, sin quitar lo que ya marcaste o cambiaste
function appUnwatch() { if (S.app.unsubReg) S.app.unsubReg(); S.app.unsubReg = null; S.app.watchFor = ''; S.app.watchTeam = ''; }
function appWatch(id) { if (S.app.unsubReg && S.app.watchFor === id && S.app.watchTeam === S.cfg.team) return Promise.resolve(false);
  appUnwatch(); const team = S.cfg.team; S.app.watchFor = id; S.app.watchTeam = team; let first = true;
  return new Promise(res => { S.app.unsubReg = S.app.db.collection(invPath(`/${id}/reg`)).onSnapshot(snap => {
      if (S.app.watchFor !== id || S.cfg.team !== team) { appUnwatch(); if (first) { first = false; res(new Error('se cambió de inventario')); } return; }
      S.app.reg = snap.docs.map(d => ({ _id: d.id, ...dec(d.data()) })).filter(r => r.st !== 'nc');
      if (first) { first = false; res(true); return; }
      if (S.app.regFor === id) { try { appOpts(); if (S.src === 'app') appMerge(); } catch (e) { } }
    }, e => { appUnwatch(); if (first) { first = false; res(e instanceof Error ? e : new Error(String(e))); } }); }); }
function appMerge() { if (S.src !== 'app' || S.histLoad) return; const list = appList(), have = new Map(S.items.filter(i => i._reg).map(i => [i._reg, i])), keep = new Set(list.map(x => x._reg)); let nuevos = 0, cambio = false;
  const out = list.map(it => { const ex = have.get(it._reg);
    if (!ex) { nuevos++; return { sel: true, ...it, _fixN: true }; }
    for (const k of ['c', 'd', 'loc', 'q', 'by']) if (ex[k] !== it[k]) { ex[k] = it[k]; cambio = true; }
    if (ex.n === ex._nReg && it._nReg !== ex._nReg) { ex.n = it._nReg; cambio = true; } ex._nReg = it._nReg; return ex; });
  const otros = S.items.filter(i => !i._reg), quitados = S.items.filter(i => i._reg && !keep.has(i._reg)).length;
  if (!nuevos && !quitados && !cambio) return;
  S.items = [...out, ...otros].map((it, i) => Object.assign(it, { _i: i })); porFilaOpts(); areaList(); renderTable(); refreshTotals();
  if (nuevos) msg(`${nuevos} ${nuevos === 1 ? 'registro nuevo' : 'registros nuevos'} de los teléfonos en la lista.`, 'ok'); }
async function markPrinted() {
  const ids = [...new Set(S.items.filter(i => i.sel && !i.hidden && i._reg).map(i => i._reg))]; if (!ids.length || !S.app.db) return;
  let ok = 0; for (const id of ids) { try { await S.app.db.doc(invPath(`/${S.app.inv}/reg/${id}`)).update({ imp: true, impT: Date.now(), impBy: S.cfg.who || '' }); ok++; } catch (e) { } }
  msg(`✓ Impresas y marcadas en la app (${ok}).`, 'ok'); const r = S.app.reg; ids.forEach(id => { const x = r.find(y => y._id === id); if (x) x.imp = true; }); if ($('aNoImp').checked) appFilter();
}
$('aLoad').onclick = appLoad; $('aInv').onchange = appLoad; $('aDay').onchange = appFilter; $('aWho').onchange = appFilter; $('aNoImp').onchange = appFilter;
$('fbGo').onclick = () => { const c = $('fbTeam').value.trim().toUpperCase().replace(/\s+/g, ''), k = $('fbKey').value.trim();
  if (!c || !/^[A-Z0-9-]{6,40}$/.test(c)) return msg('Escribe el Auth del inventario (ej. T00012345).', 'bad');
  if (k && !/^\d{6}$/.test(k)) return msg('La clave son 6 números.', 'bad');
  if (/^T\d+$/.test(c) && !k) return msg('Escribe también la clave de 6 dígitos del inventario.', 'bad');
  if ((c ? (k ? `${c}-${k}` : c) : '') !== S.cfg.team) S.ev.adoptSes = true; S.cfg.team = c ? (k ? `${c}-${k}` : c) : ''; S.cfg.fbCfg = $('fbCfg').value; save(); if (S.unsubJobs) { S.unsubJobs(); S.unsubJobs = null; } S.app.db = null; fbConnect().then(() => { if (S.cfg.pcRecv) pcRecvStart(); }); };
$('fbMark').onchange = () => { S.cfg.fbMark = $('fbMark').checked; save(); }; $('cfConf').onchange = () => { S.cfg.confN = +$('cfConf').value; save(); }; $('fbBase').onchange = () => { S.cfg.fbBase = $('fbBase').checked; save(); };


// ---------------- vínculo con los teléfonos: diseños compartidos e impresiones desde el teléfono ----------------
// Teléfono: {t, f:'c'|'d'|'loc'|'q'|'date'|'by'|'fix'|'tpl', txt}  ·  PC: {t, txt:'{c}'}
const PH2PC = { c: '{c}', d: '{d}', loc: '{loc}', q: 'Exist. {q}', date: '{fecha}', by: '{by}' };
function fromPhone(els) { return (els || []).map(e => { const o = { ...e }; delete o._bb; if (e.t === 'text' || e.t === 'bar') { o.txt = e.f === 'fix' || e.f === 'tpl' ? (e.txt || '') : (e.t === 'bar' && e.f === 'q' ? '{q}' : PH2PC[e.f] || '{c}'); if (e.t === 'bar') o.bcid = e.bcid || 'code128'; } delete o.f; return o; }); }
function toPhone(els) { const back = { '{c}': 'c', '{d}': 'd', '{loc}': 'loc', 'Exist. {q}': 'q', '{q}': 'q', '{fecha}': 'date', '{by}': 'by' };
  return (els || []).map(({ _bb, _hid, ...e }) => { if (e.t === 'text' || e.t === 'bar') { const t = String(e.txt ?? ''); e.f = back[t.trim()] || (/\{[^}]+\}/.test(t) ? 'tpl' : 'fix'); if (e.f !== 'fix' && e.f !== 'tpl') delete e.txt; } return e; }); }
const shPath = (p = '') => invPath('/_pc' + p);
// Diseños compartidos: por cliente (designator) si hay uno, así sirven en todas sus tiendas; si no, por sesión. Igual que en el teléfono.
const dsPath = (p = '') => S.cfg.cliente ? `equipos/CLIENTE-${S.cfg.cliente}-CONFIG/inventarios/_cliente/disenos${p}` : shPath('/disenos' + p);
async function fbReady() { if (S.app.db) return true; await fbConnect(); return !!S.app.db; }
async function shareDesign() { const d = cur(); if (!(await fbReady())) return msg('Primero conecta con la app.', 'bad');
  const rotOrCond = d.els.some(e => e.rot || (e.cond && e.cond.op));
  try { await S.app.db.doc(dsPath(`/${d.id}`)).set({ id: d.id, nombre: d.name, w: S.cfg.w, h: S.cfg.h, els: JSON.stringify(toPhone(d.els)), pc: JSON.stringify(d.els.map(({ _bb, _hid, ...e }) => e)), t: Date.now(), de: S.cfg.who || 'PC' });
    msg(`✓ “${d.name}” guardado en todos los equipos (en la app: Diseño de etiqueta › Diseños guardados).${rotOrCond ? ' Nota: el teléfono no gira elementos ni usa “mostrar solo si”.' : ''}`, 'ok'); shList(); } catch (e) { msg('No se pudo compartir: ' + e.message, 'bad'); } }
async function shList() { const box = $('shList'); if (!S.app.db) { box.innerHTML = '<p class="muted">Conecta primero.</p>'; return; }
  try { const sn = await S.app.db.collection(dsPath()).get(); S.shared = sn.docs.map(x => x.data()).sort((a, b) => (b.t || 0) - (a.t || 0));
    box.innerHTML = S.shared.length ? S.shared.map((x, i) => `<div class="row" style="justify-content:space-between;border-bottom:1px solid var(--line);padding:6px 0"><span><b>${esc(nameFix(x.nombre) || 'Diseño')}</b> <span class="muted small">· ${esc(x.de || '')} · ${esc(x.w || '?')}×${esc(x.h || '?')} mm · ${new Date(x.t || 0).toLocaleDateString('es-SV')}</span></span><span class="row" style="flex-wrap:nowrap"><button type="button" data-sh="use" data-i="${i}">Usar</button><button type="button" data-sh="ren" data-i="${i}">Renombrar</button><button type="button" data-sh="del" data-i="${i}">Borrar</button></span></div>`).join('') : '<p class="muted">Todavía no hay diseños guardados.</p>';
  } catch (e) { box.innerHTML = `<p class="muted">No se pudo leer: ${esc(e.message)}</p>`; } }
$('shList').onclick = async ev => { const b = ev.target.closest('[data-sh]'); if (!b) return; const x = S.shared[+b.dataset.i]; if (!x) return;
  if (b.dataset.sh === 'use') { let els; try { els = x.pc ? JSON.parse(x.pc) : fromPhone(JSON.parse(x.els)); } catch (e) { return msg('El diseño compartido está dañado.', 'bad'); }
    const ex = S.designs.find(d => d.id === x.id); if (ex) { if (!(await ask(`Ya tienes “${ex.name}”. ¿Reemplazarlo con el compartido?`))) return; ex.els = els; ex.name = x.nombre || ex.name; } else S.designs.push({ id: x.id || uid(), name: x.nombre || 'Del teléfono', els });
    S.edit = x.id; save(); fillDesignSel(); showTab('diseno'); msg(`✓ Diseño “${x.nombre}” traído.${x.w && (+x.w !== +S.cfg.w || +x.h !== +S.cfg.h) ? ` Ojo: se hizo para ${x.w}×${x.h} mm y tu etiqueta es ${S.cfg.w}×${S.cfg.h} mm.` : ''}`, 'ok'); }
  if (b.dataset.sh === 'ren') { const nm = String(await ask('Nuevo nombre para el diseño', nameFix(x.nombre)) || '').trim(); if (!nm || nm === x.nombre) return; try { await S.app.db.doc(dsPath(`/${x.id}`)).set({ ...x, nombre: nm, t: Date.now(), edBy: S.cfg.who || '' }); shList(); msg(`Renombrado: ${nm}.`, 'ok'); } catch (e) { msg('No se pudo renombrar: ' + e.message, 'bad'); } }
  if (b.dataset.sh === 'del' && await ask(`¿Borrar el diseño guardado “${nameFix(x.nombre)}” en todos los equipos? El diseño que usas ahora no cambia.`)) { await S.app.db.doc(dsPath(`/${x.id}`)).delete(); shList(); } };
$('shSend').onclick = shareDesign; $('dShare').onclick = shareDesign; $('shRefresh').onclick = async () => { if (await fbReady()) shList(); };
// Impresiones que mandan los teléfonos: la PC las imprime y avisa al teléfono
S.jobs = []; S.jobBusy = false; S.jobSeen = new Set();
function pcRecvUI() { const on = !!S.cfg.pcRecv; $('pcRecv').checked = on; $('pcSt').textContent = on ? (S.unsubJobs ? '● Esperando impresiones…' : 'Conectando…') : 'Apagado'; $('pcSt').style.color = on && S.unsubJobs ? 'var(--ok)' : '';
  const pend = jobPend(); const ST = { pendiente: 'En cola', imprimiendo: 'Imprimiendo…', impreso: 'Impreso', error: 'Error', cancelado: 'Cancelado' };
  $('pcJobs').innerHTML = paginar('jobs', S.jobs, $('pcJobs'), 20, pcRecvUI).map(j => { const pi = pend.findIndex(x => x._id === j._id); const col = j.estado === 'impreso' ? 'var(--ok)' : j.estado === 'error' ? 'var(--bad)' : j.estado === 'cancelado' ? 'var(--mute)' : 'var(--ink)';
    const acts = j.estado === 'pendiente' ? `${pi > 0 ? `<button type="button" data-jup="${esc(j._id)}" title="Subir">↑</button><button type="button" data-jnow="${esc(j._id)}">Primero</button>` : ''}<button type="button" data-jcan="${esc(j._id)}">Cancelar</button>`
      : (j.estado === 'error' || j.estado === 'cancelado') ? `<button type="button" data-jre="${esc(j._id)}">${j.estado === 'error' ? 'Reintentar' : 'Volver a la cola'}</button>` : j.estado === 'impreso' ? `<button type="button" data-jre="${esc(j._id)}">Reimprimir</button>` : '';
    return `<tr><td>${new Date(j.t || 0).toLocaleTimeString('es-SV', { timeStyle: 'short' })}</td><td>${esc(nomFmt(j.by) || 'Sin nombre')}<div class="small muted">📱 Teléfono${j.equipo ? ' ' + esc(j.equipo) : ''}</div></td><td>${(j.items || []).reduce((a, b) => a + (+b.n || 1), 0)}</td><td style="color:${col}">${ST[j.estado] || esc(j.estado || '')}${pi >= 0 ? ` · ${pi + 1}º` : ''}${j.recT && j.t ? `<span class="muted small" title="Llegó desde el teléfono · se imprimió"> · llegó en ${Math.max(0, (j.recT - j.t) / 1000).toFixed(1)} s${j.impT ? `, impreso en ${Math.max(0, (j.impT - j.recT) / 1000).toFixed(1)} s` : ''}</span>` : ''}${j.err ? `<div class="small">${esc(j.err)}</div>` : ''}</td><td>${acts}</td></tr>`; }).join('');
  $('qPause').checked = !!S.cfg.qPause; if (on && S.cfg.qPause && pend.length) $('pcSt').textContent = `En pausa · ${pend.length} en cola`;
  $('pcJobsT').classList.toggle('hide', !on && !S.jobs.length); document.body.classList.toggle('recv', on && !!S.unsubJobs); }
const jobOrd = j => (j.orden ?? j.t ?? 0);
function jobPend() { return (S.jobs || []).filter(x => x.estado === 'pendiente').sort((a, b) => jobOrd(a) - jobOrd(b)); }
async function jobSet(id, o) { try { await S.app.db.doc(shPath(`/trabajos/${id}`)).set(o, { merge: true }); } catch (e) { msg('No se pudo cambiar el trabajo: ' + e.message, 'bad'); } }
$('pcJobs').onclick = async ev => { const b = ev.target.closest('button'); if (!b) return; const pend = jobPend();
  if (b.dataset.jcan) { if (await ask('¿Cancelar este trabajo? No se imprime.')) await jobSet(b.dataset.jcan, { estado: 'cancelado' }); return; }
  if (b.dataset.jre) { S.jobSeen.delete(b.dataset.jre); await jobSet(b.dataset.jre, { estado: 'pendiente', err: null, orden: Date.now() }); return; }
  if (b.dataset.jnow) { await jobSet(b.dataset.jnow, { orden: (pend[0] ? jobOrd(pend[0]) : Date.now()) - 1 }); return; }
  if (b.dataset.jup) { const i = pend.findIndex(x => x._id === b.dataset.jup); if (i > 0) { const a2 = pend[i - 1], c2 = pend[i]; await jobSet(c2._id, { orden: jobOrd(a2) - 0.5 }); } } };
$('qPause').onchange = () => { S.cfg.qPause = $('qPause').checked; save(); pcRecvUI(); if (!S.cfg.qPause) pcRecvRun(); };
async function pcRecvStart() { if (S.unsubJobs) return; if (!(await fbReady())) { pcRecvUI(); return; }
  const old = Date.now() - 3 * 864e5;
  S.unsubJobs = S.app.db.collection(shPath('/trabajos')).onSnapshot(sn => {
    S.jobs = sn.docs.map(x => ({ _id: x.id, ...dec(x.data()) })).sort((a, b) => (b.t || 0) - (a.t || 0));
    for (const j of S.jobs) if ((j.t || 0) < old) S.app.db.doc(shPath(`/trabajos/${j._id}`)).delete().catch(() => { });
    pcRecvUI(); pcRecvRun();
  }, e => { $('pcSt').textContent = 'Se perdió la conexión: ' + e.message; S.unsubJobs = null; });
  pcRecvUI(); }
function pcRecvStop() { if (S.unsubJobs) S.unsubJobs(); S.unsubJobs = null; pcRecvUI(); }
async function pcRecvRun() {
  if (S.jobBusy || !S.cfg.pcRecv || S.cfg.qPause) return; const miInv = String(S.cfg.baseSel || '').startsWith('inv:') ? S.cfg.baseSel : '', j = jobPend().filter(x => !S.jobSeen.has(x._id) && (!x.para || x.para === evDev() || (miInv && x.para === miInv)))[0]; if (!j) return;
  S.jobBusy = true; S.jobSeen.add(j._id); const ref = S.app.db.doc(shPath(`/trabajos/${j._id}`));
  // Trabajo sin PC elegida: solo una PC lo toma (las demás lo ven ya tomado y no lo imprimen)
  if (j.para !== evDev()) { let mio = false; try { await S.app.db.runTransaction(async tx => { const d = await tx.get(ref); if (!d.exists || (d.data() || {}).estado !== 'pendiente') return; tx.update(ref, { estado: 'imprimiendo', pc: S.pcName || 'PC', pcDev: evDev(), recT: Date.now() }); mio = true; }); } catch (e) { mio = false; }
    if (!mio) { S.jobBusy = false; setTimeout(pcRecvRun, 50); return; } }
  // Órdenes de un supervisor desde Usuarios: prueba de alineación o calibrar el papel de esta impresora
  if (j.cmd) { let err = ''; try { if (j.cmd === 'prueba') { await new Promise(r => { $('eTest').click(); setTimeout(r, 1500); }); } else if (j.cmd === 'calibrar') { await send('~JC\n'); } else err = 'Orden desconocida'; } catch (e) { err = e.message || String(e); }
    try { await ref.set({ estado: err ? 'error' : 'impreso', err, pc: S.pcName || 'PC', impT: Date.now() }, { merge: true }); } catch (e) { }
    msg(err ? `No se pudo hacer la orden de ${nomFmt(j.by) || 'un supervisor'}: ${err}` : `${nomFmt(j.by) || 'Un supervisor'} mandó ${j.cmd === 'prueba' ? 'una prueba de alineación' : 'calibrar el papel'} a esta impresora.`, err ? 'bad' : 'ok');
    S.jobBusy = false; setTimeout(pcRecvRun, 50); return; }
  try {
    // Se imprime de una vez; el aviso "imprimiendo" va a la nube en paralelo (antes se esperaba la nube primero)
    const recT = Date.now(); ref.set({ estado: 'imprimiendo', pc: S.pcName || 'PC', recT }, { merge: true }).catch(() => { });
    let els = null; try { if (j.pcEls) els = typeof j.pcEls === 'string' ? JSON.parse(j.pcEls) : j.pcEls; else if (j.els) els = fromPhone(typeof j.els === 'string' ? JSON.parse(j.els) : j.els); } catch (e) { }
    const items = (j.items || []).flatMap(it => Array.from({ length: Math.max(1, Math.min(500, +it.n || 1)) }, () => ({ c: String(it.c || ''), d: it.d || '', loc: it.loc || '', q: it.q ?? '', by: j.by || '', n: 1, ...(it.noBar ? { qd: '__txt' } : it.bc ? { qd: '__bc:' + it.bc } : els ? { _els: els } : {}) })));
    const list = items.map((it, i) => ({ ...it, idx: i + 1, tot: items.length, ask: null, serie: '' }));
    if (!list.length) throw new Error('sin etiquetas');
    msg(`Imprimiendo lo que mandó ${j.by || 'un teléfono'} (${list.length})…`);
    const r = await withPrinter(S.cfg.pcPrn, () => printList(list, { label: j.de === 'pc' ? `PC ${j.deN || ''}: ${nomFmt(j.by) || 'sin nombre'}`.replace('PC : ', 'PC: ') : `Teléfono: ${nomFmt(j.by) || 'sin nombre'}`, by: nomFmt(j.by) || '', equipo: j.equipo || '', base: j.base ? { base: j.base, baseN: j.baseN || '' } : null }));
    await ref.set(r && r.ok ? { estado: 'impreso', impT: Date.now(), recT } : { estado: 'error', err: (r && r.err) || 'no se imprimió', recT }, { merge: true });
  } catch (e) { try { await ref.set({ estado: 'error', err: e.message || String(e) }, { merge: true }); } catch (x) { } }
  S.jobBusy = false; setTimeout(pcRecvRun, 300);
}
$('pcRecv').onchange = () => { S.cfg.pcRecv = $('pcRecv').checked; save(); S.cfg.pcRecv ? pcRecvStart() : pcRecvStop(); presUpPc(true); };

// ---------------- ajustes del evento: el mismo diseño, tamaño y opciones que los teléfonos con la misma sesión ----------------
// Nube del evento: _pc/ajustes/{diseno,etiqueta,pc,sesion}. diseno y etiqueta se comparten con los teléfonos; pc solo entre PCs;
// sesion guarda el designator y la tienda de este Auth y CCode. La impresora de cada PC y la base de cada bodega no se comparten.
const EV_SEC = ['diseno', 'etiqueta', 'pc'];
const EV_PCK = ['porFila', 'qZero', 'fbMark', 'fbBase'];
// Solo lo del rollo de etiquetas. Resolución, cabezal, oscuridad, velocidad y corrimiento son de cada impresora: no se comparten
const EV_ETQ = ['across', 'gap', 'ml', 'fill'];
const evEq = (a, b) => typeof a === 'number' || typeof b === 'number' ? Math.abs((+a || 0) - (+b || 0)) < 0.001 && (a == null) === (b == null) : String(a ?? '') === String(b ?? '');
const EV_PCDEF = { porFila: '1', qZero: true, fbMark: true, fbBase: true };
const EV_PCTXT = { porFila: 'etiquetas por código', qZero: 'existencia en cero', fbMark: 'marcar impresas', fbBase: 'usar la base del inventario' };
S.ev = { unsub: null, team: '', sig: {}, applying: false, tSeen: {}, t: null, ready: false };
const evOn = () => S.cfg.evSync !== false && !!S.cfg.team;
const evP = (d = '') => shPath('/ajustes' + (d ? '/' + d : ''));
function evDev() { if (!S.cfg.evDev) S.cfg.evDev = 'p' + uid() + uid(); return S.cfg.evDev; }
const evClean = els => (els || []).map(({ _bb, _hid, ...e }) => e);
function evLocal() { const d = S.designs.find(x => x.id === S.cfg.dis) || S.designs[0];
  const pc = {}; EV_PCK.forEach(k => pc[k] = S.cfg[k] ?? EV_PCDEF[k]);
  return { diseno: { id: d ? d.id : '', nombre: d ? d.name : '', pc: JSON.stringify(evClean(d ? d.els : [])) }, etiqueta: { w: +S.cfg.w, h: +S.cfg.h, ...Object.fromEntries(EV_ETQ.filter(k => S.cfg[k] != null && S.cfg[k] !== '').map(k => [k, S.cfg[k]])) }, pc }; }
const evSig = o => JSON.stringify(o);
function evQueue() { if (!evOn() || S.ev.applying || !S.ev.ready) return; clearTimeout(S.ev.t); S.ev.t = setTimeout(() => evPush(), 1500); }
async function evPush(which, force) { if (!evOn() || !S.app.db) return 0; const L = evLocal(); let n = 0;
  for (const k of which || EV_SEC) { const s = evSig(L[k]); if (!force && S.ev.sig[k] === s) continue; let d = { ...L[k] };
    if (k === 'diseno') { if (!d.id) continue; let els = []; try { els = JSON.parse(d.pc); } catch (e) { }
      d.els = JSON.stringify(toPhone(els)); d.usar = true; d.opt = 'design'; if (d.pc.length + d.els.length > 900000) { msg('El diseño es muy grande para pasarlo a los teléfonos: usa imágenes más pequeñas.', 'bad'); continue; } }
    S.ev.sig[k] = s;
    try { await S.app.db.doc(evP(k)).set({ ...d, t: Date.now(), dev: evDev(), de: S.cfg.who || S.pcName || 'PC', equipo: S.pcName || '' }); n++; } catch (e) { S.ev.sig[k] = null; } }
  evUI(); return n; }
// Aplica lo que llegó de un teléfono o de otra PC. Devuelve qué cambió.
function evApply(id, d) { if (!d || d.dev === evDev()) return []; const ch = []; S.ev.applying = true;
  try {
    if (id === 'diseno' && d.usar !== false && (d.pc || d.els)) { let els = null; try { els = d.pc ? JSON.parse(d.pc) : fromPhone(JSON.parse(d.els)); } catch (e) { }
      if (Array.isArray(els)) { const did = String(d.id || 'evento'); let x = S.designs.find(z => z.id === did);
        const same = !!x && JSON.stringify(evClean(x.els)) === JSON.stringify(evClean(els)) && (!d.nombre || x.name === d.nombre);
        if (!x) { x = { id: did, name: d.nombre || 'Diseño del evento', els }; S.designs.push(x); } else if (!same) { x.els = els; if (d.nombre) x.name = d.nombre; }
        if (!same || S.cfg.dis !== did) { S.cfg.dis = did; S.edit = did; ch.push(`el diseño “${x.name}”`); } } }
    if (id === 'etiqueta') { let m = false; for (const k of ['w', 'h']) { const v = +d[k]; if (v > 0 && Math.abs(v - (+S.cfg[k] || 0)) > 0.2) { S.cfg[k] = Math.round(v * 100) / 100; m = true; } }
      if (m) ch.push(`la etiqueta de ${S.cfg.w}×${S.cfg.h} mm`);
      let o = false; for (const k of EV_ETQ) { if (d[k] === undefined || d[k] === null) continue; if (!evEq(d[k], S.cfg[k])) { S.cfg[k] = d[k]; o = true; } } if (o) ch.push('las opciones de la etiqueta'); }
    if (id === 'pc') for (const k of EV_PCK) if (d[k] !== undefined && d[k] !== (S.cfg[k] ?? EV_PCDEF[k])) { S.cfg[k] = d[k]; ch.push(EV_PCTXT[k]); }
  } finally { S.ev.applying = false; }
  S.ev.sig[id] = evSig(evLocal()[id]); return ch; }
function evStop() { if (S.ev.unsub) S.ev.unsub(); S.ev.unsub = null; S.ev.team = ''; S.ev.ready = false; S.ev.tamReady = false; S.ev.tSeen = {}; S.ev.sig = {}; evUI(); }
function evStart() { if (!evOn() || !S.app.db) { evStop(); return; } if (S.ev.unsub && S.ev.team === S.cfg.team) return; evStop(); S.ev.team = S.cfg.team;
  S.ev.unsub = S.app.db.collection(evP()).onSnapshot(sn => { const have = new Map(sn.docs.map(x => [x.id, dec(x.data())])), ch = []; let de = '';
    for (const [id, d] of have) { if (!EV_SEC.includes(id)) continue; const t = +d.t || 0; if (t <= (S.ev.tSeen[id] || 0)) continue; S.ev.tSeen[id] = t; const c = evApply(id, d); if (c.length) { ch.push(...c); de = d.de || de; } }
    const tam = have.get('tamanos'); if (S.ev.ready && S.ev.tamReady && tam && tam.dev !== evDev() && (+tam.t || 0) > (S.ev.tSeen.tamanos || 0)) tamSync(tam);
    if (tam) S.ev.tSeen.tamanos = Math.max(S.ev.tSeen.tamanos || 0, +tam.t || 0);
    if (!S.ev.ready) { S.ev.ready = true; S.ev.tamReady = false; tamSync(); const L = evLocal(); EV_SEC.forEach(k => { if (S.ev.sig[k] === undefined) S.ev.sig[k] = evSig(L[k]); });
      const ses = have.get('sesion');
      if (ses && ses.cliente && (!S.cfg.cliente || S.ev.adoptSes) && (ses.cliente !== S.cfg.cliente || (ses.tienda || '') !== (S.cfg.tienda || ''))) { S.cfg.cliente = ses.cliente; S.cfg.tienda = ses.tienda || ''; ch.push('el cliente del evento'); }
      else if (!ses && S.cfg.cliente && !S.ev.adoptSes) S.app.db.doc(evP('sesion')).set({ cliente: S.cfg.cliente, tienda: S.cfg.tienda || '', t: Date.now(), de: S.cfg.who || 'PC' }).catch(() => { }); }
    S.ev.adoptSes = false;
    if (ch.length) { save(true); try { fillDesignSel(); cfgToUI(); stocksUI(); } catch (e) { } S.bcCache && S.bcCache.clear(); S.zoomSet = false; try { refreshTotals(); } catch (e) { }
      try { if (!$('t-diseno').classList.contains('hide')) dDraw(); } catch (e) { }
      msg(`Ajustes del evento actualizados${de ? ' desde ' + de : ''}: ${ch.join(', ')}.`, 'ok'); }
    evUI();
  }, () => { S.ev.unsub = null; S.ev.ready = false; evUI(); }); evUI(); }
function evUI() { const st = $('evSt'); if (!st) return; $('evSync').checked = S.cfg.evSync !== false;
  st.textContent = !S.cfg.team ? 'Inicia sesión con el Auth y el CCode' : S.cfg.evSync === false ? 'Apagado: esta PC usa sus propios ajustes' : S.ev.unsub ? (S.ev.ready ? '● Compartiendo con los teléfonos de esta sesión' : 'Conectando…') : 'Sin conexión';
  st.style.color = S.ev.unsub && S.ev.ready && evOn() ? 'var(--ok)' : ''; }
$('evSync').onchange = async () => { S.cfg.evSync = $('evSync').checked; save(true); try { localStorage.setItem('evSync', JSON.stringify(S.cfg.evSync)); } catch (e) { }
  if (S.cfg.evSync) { if (await fbReady()) evStart(); msg('Esta PC usa el diseño y los ajustes del evento.', 'ok'); } else { evStop(); msg('Esta PC ahora usa sus propios ajustes.', 'ok'); } };
$('evSend').onclick = async () => { if (!evOn()) return msg(S.cfg.team ? 'Enciende “Usar el mismo diseño y ajustes que los teléfonos”.' : 'Primero inicia sesión.', 'bad'); if (!(await fbReady())) return msg('Sin conexión a la nube.', 'bad');
  if (!(await ask('¿Pasar el diseño y los ajustes de esta PC a los teléfonos y a las demás PC de esta sesión?'))) return;
  evStart(); const n = await evPush(EV_SEC, true); msg(n ? '✓ Listo: los teléfonos y las demás PC usan ahora los ajustes de esta PC.' : 'No se pudo mandar: revisa el internet.', n ? 'ok' : 'bad'); };
// Designator y tienda de un Auth y CCode (se guardan la primera vez que alguien inicia sesión con ellos)
async function fbRaw() { let cfg = window.FIREBASE_CONFIG; if ((S.cfg.fbCfg || '').trim()) { const o = {}; for (const m of S.cfg.fbCfg.matchAll(/["']?(\w+)["']?\s*:\s*["']([^"']+)["']/g)) o[m[1]] = m[2]; if (o.apiKey) cfg = o; }
  if (!window.firebase || !cfg || !cfg.apiKey) throw new Error('Falta la configuración de Firebase');
  if (!firebase.apps.length) firebase.initializeApp(cfg); const auth = firebase.auth(); if (!auth.currentUser) await auth.signInAnonymously(); return firebase.firestore(); }
const sesDocPath = (c, k) => `equipos/${teamKey(`${c}-${k}`)}/inventarios/_pc/ajustes/sesion`;
const tmo = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('tiempo')), ms))]);
async function lgLinkGet(c, k) { try { const db = await tmo(fbRaw(), 10000); const sn = await tmo(db.doc(sesDocPath(c, k)).get(), 8000); return sn.exists ? dec(sn.data()) : null; } catch (e) { return undefined; } }
async function lgLinkSave(c, k, des, st, who) { try { const db = await fbRaw(); await db.doc(sesDocPath(c, k)).set({ cliente: des, tienda: st || '', t: Date.now(), de: who || 'PC' }); } catch (e) { } }


// Ajustes avanzados de la impresora (solo se mandan si se eligen)
['xMN', 'xMT', 'xMM', 'xTA'].forEach(id => $(id).onchange = $(id).oninput = () => { S.cfg[id] = $(id).value; save(); });
$('xPO').onchange = () => { S.cfg.xPO = $('xPO').checked; save(); };
const rawCmd = async (z, ok) => { try { await send(z); msg(ok, 'ok'); } catch (e) { msg('No se pudo: ' + (e.message || e), 'bad'); } };
$('xCal').onclick = () => rawCmd((S.cfg.xMN ? `^XA^MN${S.cfg.xMN}^XZ` : '') + '~JC', 'Calibrando: la impresora va a sacar algunas etiquetas en blanco.');
$('xCfg').onclick = () => rawCmd('~WC', 'Imprimiendo la configuración de la impresora.');
$('xFeed').onclick = () => rawCmd(`^XA^LL${Math.round(S.cfg.h * S.cfg.dpi / 25.4)}^FS^XZ`, 'Avanzó una etiqueta.');


// ---------------- bases: de qué inventario salen las descripciones y existencias ----------------
// La base puede ser un inventario de la nube (de cualquier cliente, con su bodega) o un Excel de esta PC.
const bodegasOf = m => { if (!m) return []; if (Array.isArray(m.bodegas)) return m.bodegas; return m.stockChunks ? [{ b: m.stockNombre || 'Existencias', pre: '', chunks: m.stockChunks }] : []; };
S.baseLocal = null;
function baseUI() { const sel = $('bSel'), cur = S.cfg.baseSel || '';
  let o = '<option value="">Sin base</option>';
  if (S.baseLocal) o += `<option value="xls">Excel: ${esc(S.baseLocal.name)} (${S.baseLocal.map.size.toLocaleString('es')})</option>`;
  if (S.app.invs && S.app.invs.length) o += '<optgroup label="Inventarios de la nube">' + S.app.invs.map(i => `<option value="inv:${esc(i.id)}">${esc(i.nombre || i.id)}</option>`).join('') + '</optgroup>';
  else o += '<option value="__con">Conectar para ver los inventarios…</option>';
  sel.innerHTML = o; sel.value = [...sel.options].some(x => x.value === cur) ? cur : '';
  const meta = cur.startsWith('inv:') && S.app.invs ? S.app.invs.find(i => i.id === cur.slice(4)) : null, bods = bodegasOf(meta);
  $('bBod').innerHTML = '<option value="">Todas (suma)</option>' + bods.map(b => `<option value="${esc(b.pre || '_')}">${esc(b.b)}</option>`).join('');
  $('bBod').value = S.cfg.baseBod || ''; $('bBodL').classList.toggle('hide', bods.length < 2);
  $('bInfo').dataset.ex = bods.length === 1 ? `Existencias: ${bods[0].b}` : bods.length > 1 ? `Existencias: ${S.cfg.baseBod ? (bods.find(b => (b.pre || '_') === S.cfg.baseBod) || {}).b || '' : 'suma de ' + bods.length + ' bodegas'}` : 'Sin base de existencias';
  try { if (!$('t-historial').classList.contains('hide')) renderHist(); } catch (e) { }
  { const nm = cur === 'xls' && S.baseLocal ? 'Excel: ' + S.baseLocal.name : meta ? (meta.nombre || meta.id) : ''; $('baseChip').textContent = nm ? `Inventario: ${nm}` : 'Elegir inventario'; $('baseChip').title = nm ? `Inventario (base) de todo el programa: ${nm}` : 'Elige el inventario (base) para Validar, Buscar e Imprimir'; }
  $('bInfo').textContent = S.base.size ? `${[...S.base.values()].filter(v => v._src !== 'xls').length.toLocaleString('es')} códigos en la base${cur.startsWith('inv:') && $('bInfo').dataset.ex ? ' · ' + $('bInfo').dataset.ex : ''}` : ''; }
async function baseSelect(v, bod) {
  if (v === '__con') { if (!(await fbReady())) { msg('No se pudo conectar. Revisa el código de equipo en “Conexión con la app”.', 'bad'); } baseUI(); return; }
  S.cfg.baseSel = v; S.cfg.baseBod = bod ?? S.cfg.baseBod ?? ''; save();
  // Un solo inventario para todo: Validar (la app incrustada) usa el mismo
  if (v.startsWith('inv:')) { const id = v.slice(4); try { localStorage.setItem('curInv', JSON.stringify(id)); } catch (e) { } try { if ($('movilF').src) $('movilF').contentWindow.postMessage({ app: 'programa', tipo: 'inv', id }, '*'); } catch (e) { } }
  try { $('baseBox').open = false; } catch (e) { } setTimeout(() => presUpPc(true), 1500);
  const keep = new Map([...S.base].filter(([, x]) => x._src === 'xls')); const m = new Map();
  try {
    if (v === 'xls' && S.baseLocal) for (const [k, x] of S.baseLocal.map) m.set(k, x);
    if (v.startsWith('inv:')) { if (!(await fbReady())) throw new Error('sin conexión'); const id = v.slice(4), meta = S.app.invs.find(i => i.id === id); if (!meta) throw new Error('ese inventario ya no existe');
      msg(`Cargando la base “${meta.nombre || id}”…`);
      for (let n = 0; n < (meta.chunks || 0); n++) { const sn = await S.app.db.doc(invPath(`/${id}/chunks/c${String(n).padStart(4, '0')}`)).get(); if (sn.exists) for (const [c, d, q] of dec(sn.data()).r) m.set(K(c), { c, d, q }); }
      // Existencias: igual que en la app. Con una sola base de existencias se usa esa; con varias bodegas, “Todas” suma las existencias.
      const allB = bodegasOf(meta), useB = S.cfg.baseBod ? allB.filter(x => (x.pre || '_') === S.cfg.baseBod) : allB; const seenQ = new Set();
      for (const b of useB) { msg(`Cargando existencias${useB.length > 1 ? ' de ' + b.b : ''}…`); for (let n = 0; n < (b.chunks || 0); n++) { const sn = await S.app.db.doc(invPath(`/${id}/stock/${b.pre || ''}c${String(n).padStart(4, '0')}`)).get(); if (sn.exists) for (const [c, d, q] of dec(sn.data()).r) { const k = K(c), o = m.get(k), prev = seenQ.has(k) ? (+(o && o.q) || 0) : 0; seenQ.add(k); m.set(k, { c: o ? o.c : c, d: (o && o.d) || d, q: prev + (+q || 0) }); } } }
      S.app.baseFor = id; S.app.inv = id; $('aInv').value = id;
      const bn = (bodegasOf(meta).find(x => (x.pre || '_') === S.cfg.baseBod) || {}).b || ''; S.cfg.aBod = bn; }
    S.base = new Map([...m, ...keep]); msg(v ? `✓ Base lista: ${m.size.toLocaleString('es')} códigos.` : 'Sin base: las descripciones no se completan.', v ? 'ok' : '');
  } catch (e) { msg('No se pudo cargar la base: ' + (e.message || e), 'bad'); }
  baseUI(); if (S.histLoad) refreshTotals(); else if (S.src === 'manual') buildManual(); else if (S.src === 'base') buildBase(); else if (S.src === 'app' && v.startsWith('inv:') && S.app.regFor !== v.slice(4)) appLoad(); else if (S.src === 'app' && S.app.reg.length) { $('aBod').value = S.cfg.aBod || ''; appFilter(); } else refreshTotals();
}
$('bSel').onchange = () => baseSelect($('bSel').value, ''); $('bBod').onchange = () => baseSelect(S.cfg.baseSel || '', $('bBod').value);
$('bFileBtn').onclick = () => $('bFile').click();
$('bFile').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return;
  try { const wb = XLSX.read(new Uint8Array(await f.arrayBuffer()), { type: 'array' }), rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
    let hi = rows.findIndex(r => r.some(x => HDR.c.test(String(x).trim()) || HDR.c2.test(String(x).trim()))); if (hi < 0) hi = 0; const head = rows[hi].map(x => String(x).trim());
    const col = re => head.findIndex(h => re.test(h)); let ci = col(HDR.c2); if (ci < 0) ci = col(HDR.c); if (ci < 0) ci = 0; const di = col(HDR.d), qi = col(HDR.q);
    const map = new Map(); for (const r of rows.slice(hi + 1)) { const c = String(r[ci] ?? '').trim(); if (!c) continue; map.set(K(c), { c, d: di >= 0 ? String(r[di] ?? '').trim() : '', q: qi >= 0 ? r[qi] : '' }); }
    if (!map.size) throw new Error('no encontré códigos'); S.baseLocal = { name: f.name, map }; await baseSelect('xls', ''); }
  catch (e) { msg('No se pudo leer la base: ' + (e.message || e), 'bad'); } };


// ---------------- inicio de sesión (mismo código del inventario y clave que en los teléfonos) ----------------
function lgShow() { const m = String(S.cfg.team || S.cfg.lastTeam || '').match(/^(.*?)(?:-(\d{6}))?$/); $('lgCode').value = m ? m[1] : ''; $('lgWho').value = ''; { const lw = String(S.cfg.who || '').trim(); $('lgWhoLast').textContent = lw ? `Soy ${lw}` : ''; $('lgWhoLast').classList.toggle('hide', !lw); } $('lgDes').value = ''; $('lgStore').value = ''; $('lgKey').value = ''; $('lgMsg').textContent = ''; S.lgLink = null; S.lgEdit = false; $('lgDesRow').classList.add('hide'); $('lgLink').classList.add('hide'); $('login').classList.remove('hide'); lgMode(false); setTimeout(() => ($('lgCode').value ? $('lgKey') : $('lgCode')).focus(), 50); }
['lgDes', 'lgCode', 'lgStore', 'fbTeam'].forEach(id => $(id).addEventListener('input', e => { const i = e.target, p = i.selectionStart, v = i.value.toUpperCase().replace(/\s+/g, ''); if (v !== i.value) { i.value = v; try { i.setSelectionRange(p, p); } catch (x) { } } }));
// El designator y la tienda van con el Auth y el CCode: la primera vez se escriben y después se llenan solos
let lgLk = 0;
async function lgLinkCheck() { const c = $('lgCode').value.trim().toUpperCase().replace(/\s+/g, ''), k = $('lgKey').value.trim();
  if (!/^[A-Z0-9-]{6,40}$/.test(c) || !/^\d{6}$/.test(k)) return; if (S.lgLink && S.lgLink.c === c && S.lgLink.k === k) return;
  const my = ++lgLk; $('lgLink').textContent = 'Buscando el cliente de este Auth…'; $('lgLink').classList.remove('hide');
  const [r, reg] = await Promise.all([lgLinkGet(c, k), authReg(c)]); if (my !== lgLk) return; S.lgLink = { c, k, r, reg }; lgLinkUI(); }
// Registro aparte por Auth: solo dice que ese Auth ya tiene un evento (sin clave, tienda ni datos del evento).
const AREG = c => `equipos/AUTHREG-${String(c).toUpperCase()}/inventarios/_auth`;
async function authReg(c) { try { const db = await tmo(fbRaw(), 10000); const sn = await tmo(db.doc(AREG(c)).get(), 8000); return !!(sn.exists && sn.data().existe !== false); } catch (e) { return undefined; } }
async function authRegSet(c, on) { try { const db = await tmo(fbRaw(), 10000); await tmo(db.doc(AREG(c)).set({ existe: on !== false, t: Date.now() }), 6000); } catch (e) { } }
// «Nuevo evento» pide designator, tienda, Auth, CCode y nombre juntos; la entrada normal solo Auth, CCode y nombre.
function lgMode(nw) { S.lgNew = !!nw; $('lgT').textContent = nw ? 'Nuevo evento' : 'Validador Etiquetas';
  $('lgSub').textContent = nw ? 'Escribe todos los datos del evento (los del correo de RGIS). Solo se hace una vez por evento.' : 'Inicia sesión con los datos del evento (los del correo de RGIS)';
  $('lgDesRow').classList.toggle('hide', !nw && !S.lgEdit); $('lgGo').textContent = nw ? 'Crear evento' : 'Entrar'; $('lgNew').classList.toggle('hide', !!nw); $('lgBack').classList.toggle('hide', !nw); $('lgKeep').classList.toggle('hide', !!nw); $('lgMsg').textContent = ''; lgLinkUI();
  setTimeout(() => { const f = ['lgDes', 'lgStore', 'lgWho', 'lgCode', 'lgKey'].filter(id => nw || !['lgDes', 'lgStore'].includes(id)).find(id => !$(id).value.trim()); if (f) $(f).focus(); }, 60); }
function lgLinkUI() { const L = S.lgLink, r = L && L.r, el = $('lgLink'); if (!L) { el.classList.add('hide'); return; }
  if (!(r && r.cliente) && L.reg) { el.textContent = S.lgNew ? 'Ese Auth ya tiene un evento con otra clave. Revisa el CCode: no se crea otro evento.' : 'La clave no corresponde a ese Auth. Revisa el CCode.'; el.classList.remove('hide'); return; }
  if (S.lgNew) { el.innerHTML = r && r.cliente ? `Este evento ya está creado: Cliente <b>${esc(r.cliente)}</b>${r.tienda ? ` · Tienda <b>${esc(r.tienda)}</b>` : ''}. Al tocar Crear evento te pregunta si entras a ese evento; sus datos no se cambian.` : r === undefined ? 'Sin internet no se puede revisar este Auth.' : 'Auth nuevo: se guarda con este designator y tienda.'; el.classList.remove('hide'); return; }
  if (r && r.cliente) { if (!S.lgEdit) { $('lgDes').value = r.cliente; $('lgStore').value = r.tienda || ''; $('lgDesRow').classList.add('hide'); }
    el.innerHTML = `Cliente <b>${esc(r.cliente)}</b>${r.tienda ? ` · Tienda <b>${esc(r.tienda)}</b>` : ''}, guardados con este Auth.${S.lgEdit ? '' : ' <a href="#" id="lgLinkEdit">Cambiar</a>'}`; }
  else el.innerHTML = r === undefined ? 'No se pudo revisar el Auth (sin internet).' : 'Este Auth con esa clave no está creado. Revisa la clave, o toca <a href="#" id="lgLinkNew">Nuevo evento</a> si es un evento nuevo.';
  el.classList.remove('hide'); }
$('lgLink').addEventListener('click', e => { if (e.target.id === 'lgLinkNew') { e.preventDefault(); lgMode(true); return; } if (e.target.id !== 'lgLinkEdit') return; e.preventDefault(); S.lgEdit = true; $('lgDesRow').classList.remove('hide'); lgLinkUI(); $('lgDes').focus(); });
$('lgNew').onclick = () => lgMode(true); $('lgBack').onclick = () => lgMode(false);
['lgCode', 'lgKey'].forEach(id => $(id).addEventListener('input', () => { const c = $('lgCode').value.trim().toUpperCase(), k = $('lgKey').value.trim(); if (S.lgLink && (S.lgLink.c !== c || S.lgLink.k !== k)) { S.lgLink = null; lgLk++; if (!S.lgEdit && !S.lgNew) $('lgDesRow').classList.add('hide'); $('lgLink').classList.add('hide'); } if (/^\d{6}$/.test(k)) lgLinkCheck(); }));
$('lgCode').addEventListener('blur', lgLinkCheck);
$('lgForm').onsubmit = async e => { e.preventDefault(); const c = $('lgCode').value.trim().toUpperCase().replace(/\s+/g, ''), k = $('lgKey').value.trim(); let des = $('lgDes').value.trim().toUpperCase().replace(/\s+/g, ''), st = $('lgStore').value.trim().toUpperCase().replace(/\s+/g, '');
  const who = $('lgWho').value.trim(), m = t => { $('lgMsg').textContent = t; };
  if (S.lgNew && !/^[A-Z0-9_-]{2,30}$/.test(des)) return m('Escribe el designator del cliente (ej. TRADESVNG).');
  if (S.lgNew && !/^[A-Z0-9-]{1,12}$/.test(st)) return m('Escribe el número de tienda.');
  if (!who) return m('Escribe tu nombre: así se sabe quién registró e imprimió.');
  if (!/^[A-Z0-9-]{6,40}$/.test(c)) return m('Escribe el Auth del inventario (ej. T00012345).');
  if (!/^\d{6}$/.test(k)) return m('El CCode son 6 números.');
  const btn = $('lgGo'), txt = btn.textContent; btn.disabled = true; btn.textContent = 'Revisando…';
  if (!S.lgLink || S.lgLink.c !== c || S.lgLink.k !== k) await lgLinkCheck();
  btn.disabled = false; btn.textContent = txt; const lk = S.lgLink && S.lgLink.r;
  const enter = async (d, t, save1) => { if (save1) await lgLinkSave(c, k, d, t, who); await authRegSet(c, true); S.cfg.movidoMsg = ''; S.cfg.team = `${c}-${k}`; if (S.unsubJobs) { S.unsubJobs(); S.unsubJobs = null; } S.app.db = null; S.app.invs = []; S.cfg.baseSel = '';
    S.cfg.lastTeam = c; S.cfg.cliente = d; S.cfg.tienda = t; S.cfg.who = who; S.cfg.sinAcceso = false; save(); await fbConnect(); if ($('movilF').src) movilCargar(true); cfgToUI(); $('login').classList.add('hide'); if (S.cfg.pcRecv) pcRecvStart(); baseUI(); };
  if (S.lgNew) {
    if (lk === undefined) return m('Sin internet no se puede crear el evento. Intenta otra vez con señal.');
    if (lk && lk.cliente) { const dif = lk.cliente !== des || String(lk.tienda || '') !== st;
      if (!(await ask(`Este evento ya existe: Cliente ${lk.cliente}${lk.tienda ? ' · Tienda ' + lk.tienda : ''}.${dif ? ` Escribiste ${des} · Tienda ${st}, pero esos datos no se cambian.` : ''} ¿Entras a ese evento o corriges los datos?`, undefined, 'Entrar a ese evento', 'Corregir los datos'))) { $('lgCode').focus(); return m('Corrige el Auth o el CCode si querías crear otro evento.'); }
      return enter(lk.cliente, String(lk.tienda || ''), false); }
    if (S.lgLink && S.lgLink.reg) { let n0 = -1; try { const db = await tmo(fbRaw(), 10000); n0 = (await tmo(db.collection(`equipos/${teamKey(`${c}-${k}`)}/inventarios`).get(), 8000)).size; } catch (x) { } if (!(n0 > 0)) return m('Ese Auth ya tiene un evento con otra clave. Revisa el CCode: no se crea otro evento.'); }
    return enter(des, st, true); }
  if (lk && lk.cliente) { if (S.lgEdit && /^[A-Z0-9_-]{2,30}$/.test(des) && (des !== lk.cliente || st !== String(lk.tienda || ''))) return enter(des, st, true); return enter(lk.cliente, String(lk.tienda || ''), false); }
  const mine = S.cfg.team === `${c}-${k}` && S.cfg.cliente;
  if (lk === undefined) { if (mine) return enter(S.cfg.cliente, S.cfg.tienda || '', false); return m('Sin internet no se puede revisar este Auth. Intenta otra vez con señal.'); }
  let n = -1; try { const db = await tmo(fbRaw(), 10000); n = (await tmo(db.collection(`equipos/${teamKey(`${c}-${k}`)}/inventarios`).get(), 8000)).size; } catch (x) { }
  if (n > 0 && mine) return enter(S.cfg.cliente, S.cfg.tienda || '', true);
  if (n > 0) { lgMode(true); return m('Este evento tiene inventarios pero no su cliente guardado. Escribe el designator y la tienda una vez y toca Crear evento.'); }
  if (S.lgLink && S.lgLink.reg) return m('La clave no corresponde a ese Auth. Revisa el CCode.');
  m('Ese Auth con esa clave no está creado. Revisa la clave, o toca «Nuevo evento» si es un evento nuevo.'); };
$('fbOut').onclick = async () => { if (!(await ask('¿Cerrar sesión en esta PC?'))) return; try { evStop(); appUnwatch(); } catch (e) { } S.cfg.lastTeam = (String(S.cfg.team || '').match(/^(.*?)(?:-\d{6})?$/) || [])[1] || ''; S.cfg.team = ''; S.cfg.sinAcceso = false; S.cfg.baseSel = ''; save(); movilSesion(); if ($('movilF').src) movilCargar(true); if (S.unsubJobs) { S.unsubJobs(); S.unsubJobs = null; } S.app.db = null; S.app.invs = []; cfgToUI(); baseUI(); lgShow(); };


// ---------------- sesión siempre a mano (arriba a la derecha) ----------------
function sesRender() { const c = S.cfg, m = String(c.team || '').match(/^(.*?)(?:-\d{6})?$/), auth = m ? m[1] : '';
  $('sesChip').textContent = c.team ? '👤 ' + ([c.cliente, c.tienda ? 'Tienda ' + c.tienda : ''].filter(Boolean).join(' · ') || auth) : '👤 Sin sesión'; $('sesChip').title = c.team ? `Sesión: ${[c.cliente, c.tienda && 'Tienda ' + c.tienda, auth].filter(Boolean).join(' · ')} (clic para cambiar o cerrar)` : 'Iniciar sesión';
  $('sesInfo').innerHTML = c.team ? `${c.who ? `<span>Persona: <b>${esc(c.who)}</b></span>` : ''}${c.cliente ? `<span>Cliente: <b>${esc(c.cliente)}</b></span>` : ''}${c.tienda ? `<span>Tienda: <b>${esc(c.tienda)}</b></span>` : ''}<span>Auth: <b>${esc(auth)}</b></span>` : '<span>No has iniciado sesión.</span>';
  $('sesOut').classList.toggle('hide', !c.team); $('sesSwitch').textContent = c.team ? 'Cambiar de inventario' : 'Iniciar sesión';
  $('sesLine').innerHTML = c.team ? `Sesión: ${c.cliente ? `<b>${esc(c.cliente)}</b> · ` : ''}${c.tienda ? `Tienda <b>${esc(c.tienda)}</b> · ` : ''}Auth <b>${esc(auth)}</b>` : 'No has iniciado sesión.'; $('sesSwitch2').textContent = $('sesSwitch').textContent; $('fbOut').classList.toggle('hide', !c.team); }
$('sesSwitch2').onclick = () => lgShow();
$('lgWhoLast').onclick = () => { $('lgWho').value = String(S.cfg.who || '').trim(); $('lgWhoLast').classList.add('hide'); };
// Quién usa la PC: se pide al iniciar sesión y se puede cambiar sin volver a escribir el Auth. Lo ya registrado se queda como estaba.
async function setWhoPc(force) { for (let i = 0; i < 20; i++) { const v = String(await ask(force ? '¿Quién usa esta PC? Escribe tu nombre: queda en todo lo que imprimas y guardes.' : 'Nombre de quien va a usar la PC. Lo ya registrado se queda con el nombre que tenía.', '') || '').trim().slice(0, 60);
    if (v) { S.cfg.who = v; save(true); presUpPc(true); movilSesion(); try { if ($('movilF').src) $('movilF').contentWindow.postMessage({ app: 'programa', tipo: 'persona', who: v }, '*'); } catch (e) { } sesRender(); msg(`Ahora se registra como ${v}.`, 'ok'); return v; }
    if (!force) return null; } return null; }
$('sesWhoPc').onclick = () => { $('sesBox').open = false; setWhoPc(false); };
// ---------------- corregir los datos del evento (designator y tienda, o la llave Auth + CCode) ----------------
// La clave no se escribe en avisos ni registros: solo es parte de la ruta del evento.
const EV_SUBS = ['chunks', 'stock', 'reg', 'conteo', 'recuento', 'aprend', 'borrados', 'cfg'], PC_SUBS = ['ajustes', 'trabajos', 'historial', 'disenos', 'cfg', 'respaldo'], EV_NOCOPY = new Set(['migracion', 'migrando', 'movido']);
const keyBase = t => `equipos/${teamKey(t)}/inventarios`, cliBase = d => `equipos/CLIENTE-${d}-CONFIG/inventarios/_cliente`;
const srv = q => tmo(q.get({ source: 'server' }), 20000);
async function evRead(db, base) { const m = new Map(), ids = new Set(['_pc']);
  for (const d of (await srv(db.collection(base))).docs) { ids.add(d.id); m.set(`/${d.id}`, d.data()); }
  for (const id of ids) for (const sub of id === '_pc' ? PC_SUBS : EV_SUBS) for (const d of (await srv(db.collection(`${base}/${id}/${sub}`))).docs) { if (id === '_pc' && sub === 'ajustes' && EV_NOCOPY.has(d.id)) continue; m.set(`/${id}/${sub}/${d.id}`, d.data()); }
  return m; }
async function cliCopy(db, from, to) { if (!from || !to || from === to) return 'igual'; const subs = ['cfg', 'aprend', 'disenos'];
  for (const sub of subs) if ((await srv(db.collection(`${cliBase(to)}/${sub}`))).size) return 'tenia';
  let n = 0; for (const sub of subs) for (const d of (await srv(db.collection(`${cliBase(from)}/${sub}`))).docs) { await tmo(db.doc(`${cliBase(to)}/${sub}/${d.id}`).set(d.data()), 20000); n++; } return n ? 'copiado' : 'vacio'; }
const sesSave = (db, base, des, st, extra = {}) => tmo(db.doc(`${base}/_pc/ajustes/sesion`).set({ cliente: des, tienda: st, t: Date.now(), de: S.cfg.who || 'PC', antes: { cliente: S.cfg.cliente || '', tienda: S.cfg.tienda || '' }, ...extra }), 20000);
async function evMove(na, nk, des, st, prog) { const db = await tmo(fbRaw(), 10000), m0 = String(S.cfg.team).match(/^(.*?)-(\d{6})$/) || [0, S.cfg.team, ''], oa = m0[1], O = keyBase(S.cfg.team), N = keyBase(`${na}-${nk}`), who = S.cfg.who || 'PC';
  const mg = await srv(db.doc(`${O}/_pc/ajustes/migracion`)), md = mg.exists ? mg.data() : null; let id = md && md.estado !== 'hecho' && md.a === na ? md.id : null;
  const [nSes, nInv, nMig] = await Promise.all([srv(db.doc(`${N}/_pc/ajustes/sesion`)), srv(db.collection(N)), srv(db.doc(`${N}/_pc/ajustes/migrando`))]);
  const sigue = !!(id && nMig.exists && nMig.data().id === id); if ((nSes.exists || nInv.size) && !sigue) throw Object.assign(new Error('ocupada'), { ocupada: true });
  if (!id) id = Date.now().toString(36) + uid().slice(0, 4);
  await tmo(db.doc(`${O}/_pc/ajustes/migracion`).set({ id, a: na, t: Date.now(), por: who, estado: 'copiando' }), 20000);
  await tmo(db.doc(`${N}/_pc/ajustes/migrando`).set({ id, t: Date.now(), por: who, estado: 'copiando' }), 20000);
  const A = await evRead(db, O); let i = 0; for (const [p, d] of A) { await tmo(db.doc(N + p).set(d), 20000); if (++i % 20 === 0) prog(`Copiando… ${i} de ${A.size}`); }
  prog('Comprobando la copia…'); const B = await evRead(db, N), falta = [...A.keys()].filter(p => !B.has(p)); if (falta.length) throw new Error(`faltan ${falta.length} datos en la copia`);
  prog('Copiando lo que llegó durante el cambio…'); const C = await evRead(db, O); let extra = 0;
  for (const [p, d] of C) if (JSON.stringify(d) !== JSON.stringify(A.get(p))) { await tmo(db.doc(N + p).set(d), 20000); extra++; }
  await sesSave(db, N, des, st, { desde: na === oa ? 'el mismo Auth con otra clave' : `el Auth ${oa}` });
  await tmo(db.doc(`${N}/_pc/ajustes/migrando`).set({ id, t: Date.now(), por: who, estado: 'hecho' }), 20000);
  await tmo(db.doc(`${O}/_pc/ajustes/movido`).set({ a: na, mismaAuth: na === oa, t: Date.now(), por: who }), 20000);
  await tmo(db.doc(`${O}/_pc/ajustes/migracion`).set({ id, a: na, t: Date.now(), por: who, estado: 'hecho' }), 20000);
  await authRegSet(na, true); if (na !== oa) await authRegSet(oa, false); return { n: A.size, extra }; }
['eeDes', 'eeStore', 'eeAuth'].forEach(id => $(id).addEventListener('input', e => { const i = e.target, v = i.value.toUpperCase().replace(/\s+/g, ''); if (v !== i.value) i.value = v; }));
$('sesEditPc').onclick = () => { $('sesBox').open = false; if (!S.cfg.team) return lgShow(); const m0 = String(S.cfg.team).match(/^(.*?)-(\d{6})$/) || [0, S.cfg.team, ''];
  $('eeDes').value = S.cfg.cliente || ''; $('eeStore').value = S.cfg.tienda || ''; $('eeAuth').value = m0[1]; $('eeKey').value = ''; $('eeMsg').textContent = ''; $('evEditDlg').showModal(); };
$('eeCancel').onclick = () => $('evEditDlg').close();
$('eeSave').onclick = async () => { const m0 = String(S.cfg.team).match(/^(.*?)-(\d{6})$/) || [0, S.cfg.team, ''], des = $('eeDes').value.trim(), st = $('eeStore').value.trim(), na = $('eeAuth').value.trim(), nk = $('eeKey').value.trim() || m0[2], m = t => $('eeMsg').textContent = t;
  if (!/^[A-Z0-9_-]{2,30}$/.test(des)) return m('Escribe el designator (ej. TRADESVNG).'); if (!/^[A-Z0-9-]{1,12}$/.test(st)) return m('Escribe la tienda.');
  if (!/^[A-Z0-9-]{6,40}$/.test(na)) return m('Escribe el Auth (ej. T00012345).'); if (!/^\d{6}$/.test(nk)) return m('El CCode son 6 números.');
  const keyCh = na !== m0[1] || nk !== m0[2], oldDes = S.cfg.cliente || '', oldSt = S.cfg.tienda || ''; $('evEditDlg').close(); if (!keyCh && des === oldDes && st === oldSt) return;
  if (!(await pcPin())) return msg('Sin el PIN del encargado no se cambió nada.', 'bad');
  let db; try { db = await tmo(fbRaw(), 10000); } catch (e) { return msg('Sin conexión a la nube: no se cambió nada.', 'bad'); }
  if (!keyCh) { if (!(await ask(`¿Corregir los datos del evento a Cliente ${des} · Tienda ${st}?${des !== oldDes ? ` Las reglas, códigos aprendidos y diseños de ${oldDes || 'antes'} se quedan como están; si ${des} no tiene, se copian.` : ''} Se cambia en todos los equipos del evento.`, undefined, 'Corregir', 'Cancelar'))) return;
    try { msg('Guardando…'); const r = des !== oldDes ? await cliCopy(db, oldDes, des) : 'igual'; await sesSave(db, keyBase(S.cfg.team), des, st); S.cfg.cliente = des; S.cfg.tienda = st; save(true); sesRender(); movilSesion(); if ($('movilF').src) movilCargar(true);
      msg(`Datos del evento corregidos: Cliente ${des} · Tienda ${st}.${r === 'tenia' ? ` ${des} ya tenía sus propias reglas y diseños: se usan esos.` : r === 'copiado' ? ` Se copiaron las reglas y diseños a ${des}.` : ''}`, 'ok'); shList();
    } catch (e) { msg('No se pudo guardar (sin internet). No se cambió nada.', 'bad'); } return; }
  if (!(await ask(`Vas a pasar este evento ${na === m0[1] ? 'a otra clave' : 'al Auth ' + na}. Se copian todos los inventarios, registros, conteos, impresiones y ajustes a la llave nueva, se comprueba que esté todo y solo entonces cambia. Lo de antes no se borra. Los otros equipos verán un aviso para entrar con los datos nuevos. ¿Seguir?`, undefined, 'Pasar el evento', 'Cancelar'))) return;
  S.moving = true; try { msg('Revisando la llave nueva…'); const r = await evMove(na, nk, des, st, t => msg(t)); if (des !== oldDes) try { await cliCopy(db, oldDes, des); } catch (e) { }
    try { evStop(); appUnwatch(); if (S.sesUnsub) S.sesUnsub.forEach(f => f()); S.sesUnsub = null; } catch (e) { }
    S.cfg.team = `${na}-${nk}`; S.cfg.lastTeam = na; S.cfg.cliente = des; S.cfg.tienda = st; save(true); if (S.unsubJobs) { S.unsubJobs(); S.unsubJobs = null; } S.app.db = null; S.app.invs = [];
    await fbConnect(); movilSesion(); if ($('movilF').src) movilCargar(true); sesRender(); S.moving = false;
    msg(`Listo: el evento pasó a la llave nueva (${r.n} datos${r.extra ? `, ${r.extra} llegaron durante el cambio` : ''}).`, 'ok');
  } catch (e) { S.moving = false; msg(e.ocupada ? 'Esa llave ya tiene otro evento: no se mezclan y no se cambió nada. Revisa el Auth y el CCode.' : `Se cortó el cambio (${e.message || e}). No se cambió de llave; vuelve a intentarlo con internet y sigue donde quedó.`, 'bad'); } };
// PIN del encargado (el mismo de los teléfonos) de los inventarios del evento que lo tengan
async function pcPin() { if (!S.app.db) return true; for (const inv of S.app.invs || []) { let pin = null; try { const d = await S.app.db.doc(invPath(`/${inv.id}/cfg/seguridad`)).get(); pin = d.exists ? d.data().pin : null; } catch (e) { }
    if (!pin) continue; let ok = false; for (let i = 0; i < 3 && !ok; i++) { const p = await ask(`${i ? 'PIN incorrecto. ' : ''}PIN del encargado de “${inv.nombre || inv.id}”:`, ''); if (p == null) return false;
      const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('validador:' + String(p).trim())); ok = [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('') === pin; }
    if (!ok) return false; } return true; }
// Avisos: datos corregidos o evento pasado a otra llave desde otro equipo
function evWatchSesPc() { if (S.sesUnsub) S.sesUnsub.forEach(f => f()); S.sesUnsub = null; if (!S.app.db || !S.cfg.team) return; const team = S.cfg.team;
  { const a = String(team).replace(/-\d{6}$/, ''); authReg(a).then(r => { if (r === false) authRegSet(a, true); }); }
  S.sesUnsub = [S.app.db.doc(shPath('/ajustes/sesion')).onSnapshot(sn => { const d = sn.exists ? dec(sn.data()) : null; if (!d || !d.cliente || S.cfg.team !== team) return;
    if (d.cliente === S.cfg.cliente && String(d.tienda || '') === (S.cfg.tienda || '')) return; S.cfg.cliente = d.cliente; S.cfg.tienda = String(d.tienda || ''); save(true); sesRender(); movilSesion(); shList();
    msg(`${d.de || 'El encargado'} corrigió los datos del evento: Cliente ${d.cliente}${d.tienda ? ' · Tienda ' + d.tienda : ''}.`, 'ok'); }, () => { }),
  S.app.db.doc(shPath('/ajustes/movido')).onSnapshot(sn => { const d = sn.exists ? dec(sn.data()) : null; if (!d || S.moving || S.cfg.team !== team) return;
    const t = `${d.por || 'El encargado'} pasó este evento ${d.mismaAuth ? 'a otra clave' : 'al Auth ' + d.a}. Pide la clave nueva e inicia sesión otra vez. Lo que tienes en esta PC no se borra.`;
    try { evStop(); appUnwatch(); } catch (e) { } S.cfg.lastTeam = d.a || S.cfg.lastTeam; S.cfg.team = ''; S.cfg.baseSel = ''; S.cfg.movidoMsg = t; save(true); if (S.unsubJobs) { S.unsubJobs(); S.unsubJobs = null; } S.app.db = null; S.app.invs = []; movilSesion(); cfgToUI(); baseUI(); lgShow(); $('lgOld').textContent = t; $('lgOld').classList.remove('hide'); }, () => { })]; }
$('sesSwitch').onclick = () => { $('sesBox').open = false; lgShow(); };
$('sesOut').onclick = () => { $('sesBox').open = false; $('fbOut').click(); };
// Menús de arriba (inventario, sesión): se cierran al tocar fuera, al tocar dentro de Validar u otra vista incrustada, o con Esc
const cerrarMenus = (fuera) => document.querySelectorAll('details.ses[open]').forEach(d => { if (!fuera || !d.contains(fuera)) d.open = false; });
document.addEventListener('pointerdown', e => cerrarMenus(e.target));
addEventListener('blur', () => setTimeout(() => { if (document.activeElement && document.activeElement.tagName === 'IFRAME') cerrarMenus(); }, 0));
document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrarMenus(); });
document.querySelectorAll('details.ses').forEach(d => d.addEventListener('toggle', () => { if (d.open) document.querySelectorAll('details.ses[open]').forEach(o => { if (o !== d) o.open = false; }); }));


// ---------------- usuarios: quién usa cada equipo y qué inventario tiene abierto ----------------
const usrPath = (p = '') => invPath('/_pc/usuarios' + p);
let presPcT = 0; async function presUpPc(force) { if (!S.app.db) return; const now = Date.now(); if (!force && now - presPcT < 60000) return; presPcT = now;
  const v = S.cfg.baseSel || '', id = v.startsWith('inv:') ? v.slice(4) : '', meta = (S.app.invs || []).find(i => i.id === id);
  try { await S.app.db.doc(usrPath('/' + evDev())).set({ dev: evDev(), tipo: 'PC', who: S.cfg.who || '', equipo: S.pcName || '', recibe: !!S.cfg.pcRecv, etq: { w: +S.cfg.w || 0, h: +S.cfg.h || 0, across: +S.cfg.across || 1, gap: +S.cfg.gap || 0, ml: +S.cfg.ml || 0, dx: +S.cfg.dx || 0, dy: +S.cfg.dy || 0, head: +S.cfg.head || 104, dpi: +S.cfg.dpi || 203, prn: String(S.cfg.name || S.cfg.ip || '').slice(0, 60) }, ver: S.pcVer || '', inv: id, invN: meta ? (meta.nombre || meta.id) : (v === 'xls' && S.baseLocal ? 'Excel: ' + S.baseLocal.name : ''), t: now }); } catch (e) { } }
setInterval(() => presUpPc(), 180000);
const hace = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'ahora' : m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.round(m / 60)} h` : `hace ${Math.round(m / 1440)} d`; };
// Ajustes de etiqueta de otra PC, marcando en rojo lo que es distinto a esta PC
function etqTxt(e) { const c = S.cfg, dif = (k, v) => String(+v) !== String(+(c[k] ?? (k === 'head' ? 104 : k === 'dpi' ? 203 : k === 'across' ? 1 : 0))), f = (k, t) => `<span${dif(k, e[k]) ? ' style="color:var(--bad,#dc2626);font-weight:700" title="Distinto a esta PC"' : ''}>${t}</span>`;
  return `<div class="small muted" style="margin-top:2px">${f('w', e.w)}×${f('h', e.h)} mm · ${f('across', e.across + ' por fila')} · sep. ${f('gap', e.gap)} · margen izq. ${f('ml', e.ml)} · ↔ ${f('dx', e.dx)} · ↕ ${f('dy', e.dy)} · cabezal ${f('head', e.head)} · ${f('dpi', e.dpi + ' dpi')}</div>`; }
$('uTbl').addEventListener('click', async e => { const b = e.target.closest('[data-cmd]'); if (!b || !S.app.db) return; const eq = b.dataset.eq || 'esa PC', qu = b.dataset.cmd === 'prueba' ? 'una prueba de alineación' : 'calibrar el papel (la impresora avanza etiquetas para medirlas)';
  if (!(await ask(`¿Mandar ${qu} a la impresora de la PC ${eq}?`))) return; const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  try { await S.app.db.doc(shPath('/trabajos/' + id)).set({ id, t: Date.now(), by: nomFmt(S.cfg.who || ''), estado: 'pendiente', items: [], cmd: b.dataset.cmd, para: b.dataset.dev, de: 'pc', deN: S.pcName || '' }); msg(`✓ Enviado a la PC ${eq}. Sale en su impresora en unos segundos (si el programa está abierto).`, 'ok'); } catch (er) { msg('No se pudo mandar: ' + (er.message || er), 'bad'); } });
async function renderUsr() { const tb = $('uTbl').tBodies[0];
  if (!S.app.db) { tb.innerHTML = '<tr><td colspan="5" class="muted">Inicia sesión del evento para ver los usuarios.</td></tr>'; $('uSum').textContent = ''; return; }
  try { const sn = await S.app.db.collection(usrPath()).get(); S.usr = sn.docs.map(d => d.data()); } catch (e) { $('uSum').textContent = 'No se pudo cargar: ' + (e.message || e); return; }
  // Teléfonos con la app vieja no se reportan: se ven por lo que registran o imprimen (últimas 12 h)
  { const ya = new Set((S.usr || []).map(u => normNom(u.who)).filter(Boolean)), extra = new Map(), lim = Date.now() - 12 * 3600e3, nomInv = id => { const m = (S.app.invs || []).find(i => i.id === id); return m ? (m.nombre || m.id) : ''; };
    const add = (who, t, inv) => { const k = normNom(who); if (!k || ya.has(k) || !(t > lim)) return; const o = extra.get(k); if (!o || t > o.t) extra.set(k, { dev: 'reg:' + k, tipo: 'Teléfono', who: String(who).trim(), inv: inv || '', invN: nomInv(inv), t, viejo: true }); };
    if (S.app.regFor) for (const r of S.app.reg || []) add(r.by, +r.t || 0, S.app.regFor);
    for (const j of S.hist || []) if (j.pc === 'Teléfono' || /^Teléfono/.test(j.src || '')) add(j.by, +j.t || 0, String(j.base || '').startsWith('inv:') ? j.base.slice(4) : '');
    S.usr = [...(S.usr || []), ...extra.values()]; }
  for (const u of S.usr || []) { const m = u.inv && (S.app.invs || []).find(i => i.id === u.inv); if (m && m.nombre) u.invN = m.nombre; }
  const ACT = 10 * 60000, now = Date.now(), all = (S.usr || []).sort((a, b) => (b.t || 0) - (a.t || 0)), act = all.filter(u => now - (u.t || 0) < ACT);
  const rows = all.filter(u => now - (u.t || 0) < 7 * 864e5), porInv = {}; for (const u of act) { const k = u.invN || 'Sin inventario'; porInv[k] = (porInv[k] || 0) + 1; }
  $('uSum').textContent = act.length ? `${act.length} ${act.length === 1 ? 'equipo activo' : 'equipos activos'} · ` + Object.entries(porInv).map(([k, n]) => `${k}: ${n}`).join(' · ') : 'Ningún equipo activo en los últimos 10 minutos.';
  await supLoad(); const sup = new Set(S.sup || []);
  // Agrupado por bodega (base): primero las que tienen más equipos activos; dentro, los más recientes primero
  const gk = u => u.invN || 'Sin inventario', gs = [...new Set(rows.map(gk))].sort((a, b) => (porInv[b] || 0) - (porInv[a] || 0) || a.localeCompare(b, 'es'));
  rows.sort((a, b) => gs.indexOf(gk(a)) - gs.indexOf(gk(b)) || (b.t || 0) - (a.t || 0)); let gPrev = null;
  const pageRows = paginar('usr', rows, tb, 50, renderUsr); gPrev = null;
  tb.innerHTML = pageRows.map(u => { const g = gk(u), hd = gs.length > 1 && g !== gPrev ? `<tr><td colspan="5" style="background:var(--soft,#f1f5f9);font-weight:700;padding-top:10px">${esc(g)} <span class="small muted" style="font-weight:500">· ${porInv[g] || 0} ${porInv[g] === 1 ? 'activo' : 'activos'} de ${rows.filter(x => gk(x) === g).length}</span></td></tr>` : ''; gPrev = g; return hd + (() => { const on = now - (u.t || 0) < ACT, yo = u.dev === evDev();
    return `<tr${on ? '' : ' style="opacity:.55"'}><td><b>${esc(nomFmt(u.who) || 'Sin nombre')}</b>${yo ? ' <span class="small muted">(esta PC)</span>' : ''}${u.viejo ? '<div class="small" style="color:var(--warn,#b45309)">Visto por sus registros: actualiza la app de ese teléfono</div>' : ''}</td><td>${esc(u.tipo === 'PC' ? 'PC' + (u.equipo ? ' · ' + u.equipo : '') : 'Teléfono' + (u.equipo ? ' · ' + u.equipo : ''))}${u.ver ? `<div class="small muted">versión ${esc(u.ver)}</div>` : ''}${u.tipo === 'PC' && u.etq ? etqTxt(u.etq) : ''}${u.tipo === 'PC' && !yo ? `<div class="row" style="gap:6px;margin-top:4px;flex-wrap:nowrap"><button type="button" data-cmd="prueba" data-dev="${esc(u.dev)}" data-eq="${esc(u.equipo || '')}">Prueba de alineación</button><button type="button" data-cmd="calibrar" data-dev="${esc(u.dev)}" data-eq="${esc(u.equipo || '')}">Calibrar papel</button></div>` : ''}</td><td>${!yo && !u.viejo && (S.app.invs || []).length > 1 ? `<select data-cinv="${esc(u.dev)}" data-who="${esc(u.who || '')}" style="max-width:100%">${u.inv ? '' : '<option value="">Sin inventario</option>'}${S.app.invs.map(i => `<option value="${esc(i.id)}"${i.id === u.inv ? ' selected' : ''}>${esc(i.nombre || i.id)}</option>`).join('')}</select>${u.pend && u.pend !== u.inv ? '<div class="small muted">Cambio enviado, esperando al teléfono…</div>' : ''}` : u.invN ? esc(u.invN) : '<span class="muted">Sin inventario</span>'}</td><td style="color:${on ? 'var(--ok)' : 'var(--mute)'}">${on ? '● ' + esc(hace(u.t || 0)) : `Inactivo<div class="small">${esc(hace(u.t || 0))}</div>`}</td><td>${u.tipo === 'PC' ? '<span class="muted small">—</span>' : normNom(u.who) ? `<label class="chk"><input type="checkbox" data-sup="${esc(u.who)}"${sup.has(normNom(u.who)) ? ' checked' : ''}> Sí</label>` : '<span class="muted small">Sin nombre</span>'}</td></tr>`; })(); }).join('') || `<tr><td colspan="5" class="muted">${all.length ? 'No hay equipos en los últimos 7 días.' : 'Aún no hay equipos. Aparecen cuando abren la app con la sesión del evento.'}</td></tr>`; }
const normNom = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const rolesPath = () => invPath('/_pc/cfg/roles');
async function supLoad() { try { const sn = await S.app.db.doc(rolesPath()).get(); const d = sn.exists ? sn.data() : {}; S.sup = Array.isArray(d.sup) ? d.sup : []; S.supN = d.nom || {}; } catch (e) { S.sup = S.sup || []; S.supN = S.supN || {}; } supChips(); }
function supOpts() { const sup = new Set(S.sup || []), seen = new Set(), ops = [];
  for (const u of (S.usr || []).slice().sort((a, b) => (b.t || 0) - (a.t || 0))) { const k = normNom(u.who); if (!k || u.tipo === 'PC' || sup.has(k) || seen.has(k)) continue; seen.add(k); ops.push(nomFmt(u.who)); }
  ops.sort((a, b) => a.localeCompare(b, 'es')); $('supNew').innerHTML = ops.length ? '<option value="">Elegir usuario…</option>' + ops.map(n => `<option>${esc(n)}</option>`).join('') : '<option value="">No hay más usuarios</option>'; $('supAdd').disabled = !ops.length; }
function supChips() { const n = S.supN || {}; $('supChips').innerHTML = (S.sup || []).map(k => `<span class="chip">${esc(nomFmt(n[k] || k))} <button type="button" data-supx="${esc(k)}" title="Quitar" style="padding:0 6px;min-height:0;border:0;background:none">×</button></span>`).join('') || '<span class="muted small">Aún no hay supervisores: en los teléfonos todos ven solo lo de trabajo.</span>'; supOpts(); }
async function supSave(add, quitar) { if (!S.app.db) return msg('Inicia sesión del evento primero.', 'bad'); await supLoad(); const set = new Set(S.sup), nom = { ...(S.supN || {}) };
  if (add) { const k = normNom(add); if (!k) return; set.add(k); nom[k] = String(add).trim(); } if (quitar) { set.delete(quitar); delete nom[quitar]; }
  try { await S.app.db.doc(rolesPath()).set({ sup: [...set], nom, t: Date.now(), por: S.cfg.who || S.pcName || 'PC' }); S.sup = [...set]; S.supN = nom; msg(add ? `✓ ${String(add).trim()} ahora es supervisor.` : '✓ Quitado de supervisores.', 'ok'); } catch (e) { msg('No se pudo guardar: ' + (e.message || e), 'bad'); }
  renderUsr(); }
$('uTbl').addEventListener('change', async e => { const sel = e.target.closest('[data-cinv]'); if (!sel) return; const dev = sel.dataset.cinv, id = sel.value, meta = (S.app.invs || []).find(i => i.id === id); if (!id || !meta) return;
  const nom = meta.nombre || id, quien = sel.dataset.who || 'ese teléfono';
  if (!(await ask(`¿Cambiar a ${quien} al inventario “${nom}”?`))) return renderUsr();
  try { await S.app.db.doc(invPath('/_pc/cfg/cambio_' + dev)).set({ id, nombre: nom, por: S.cfg.who || S.pcName || 'El supervisor', t: Date.now() }); const u = (S.usr || []).find(x => x.dev === dev); if (u) u.pend = id; msg(`✓ Enviado: ${quien} pasa a “${nom}” en cuanto tenga abierta la app o el programa.`, 'ok'); } catch (err) { msg('No se pudo enviar: ' + (err.message || err), 'bad'); } });
$('uTbl').addEventListener('change', e => { const c = e.target.closest('[data-sup]'); if (!c) return; c.checked ? supSave(c.dataset.sup) : supSave(null, normNom(c.dataset.sup)); });
$('supChips').onclick = e => { const b = e.target.closest('[data-supx]'); if (b) supSave(null, b.dataset.supx); };
$('supAdd').onclick = () => { const v = $('supNew').value.trim(); if (!v) return $('supNew').focus(); $('supNew').value = ''; supSave(v); };
$('uRef').onclick = () => { presUpPc(true); renderUsr(); }; $('uAll').onchange = renderUsr;
setInterval(() => { if (!$('t-usuarios').classList.contains('hide')) renderUsr(); }, 30000);

// ---------------- historial compartido (la PC lo guarda en la sesión; el teléfono y otras PC lo ven) ----------------
const histPath = (p = '') => invPath('/_pc/historial' + p);
function histDoc(j) { const items = JSON.stringify(j.items || []), els = j.els ? JSON.stringify(j.els) : null; const big = items.length + (els ? els.length : 0) > 800000;
  return { id: j.id, t: j.t, src: j.src || '', dis: j.dis || '', base: j.base || '', baseN: j.baseN || '', total: j.total || 0, sent: j.sent || 0, ok: !!j.ok, err: j.err || '', size: j.size || '', pc: j.pc || 'PC', equipo: j.equipo || '', srcT: j.srcT || '', by: j.by || '', items: big ? '[]' : items, els: big ? null : els, ask: j.ask ? JSON.stringify(j.ask) : null, corto: big }; }
async function histUp(j) { try { if (S.app.db) await S.app.db.doc(histPath(`/${j.id}`)).set(histDoc(j)); } catch (e) { } }
function histMerge(remote) { const have = new Map((S.hist || []).map(j => [j.id, j]));
  for (const r of remote) { if (have.has(r.id)) { const l = have.get(r.id); if (r.by && l.by !== r.by) l.by = r.by; continue; } let items = [], els = null, ask = null; try { items = JSON.parse(r.items || '[]'); els = r.els ? JSON.parse(r.els) : null; ask = r.ask ? JSON.parse(r.ask) : null; } catch (e) { } have.set(r.id, { ...r, items, els, ask, _remoto: true }); }
  S.hist = [...have.values()].sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 2000); if (!$('t-historial').classList.contains('hide')) renderHist(); }
// En vivo: lo que imprimen los teléfonos y las otras PC aparece solo en el historial
let histUnsub = null; async function histSync() { if (!S.app.db) return; if (histUnsub) { try { histUnsub(); } catch (e) { } }
  let first = true; histUnsub = S.app.db.collection(histPath()).onSnapshot(sn => { histMerge(sn.docs.map(d => d.data())); if (X) X.guardar('historial', S.hist);
    if (first) { first = false; const mine = new Set(sn.docs.map(d => d.id)); for (const j of (S.hist || []).filter(j => !j._remoto && !mine.has(j.id)).slice(0, 50)) histUp(j); } }, () => { }); }
// ---------------- bodega de cada código (para filtrar los registros por bodega) ----------------
async function appBods(id) { const meta = (S.app.invs || []).find(i => i.id === id), bods = bodegasOf(meta), sel = $('aBod'), cur = sel.value;
  sel.innerHTML = '<option value="">Todas</option>' + bods.map(b => `<option value="${esc(b.b)}">${esc(b.b)}</option>`).join(''); sel.value = bods.some(b => b.b === cur) ? cur : ''; sel.closest('label').classList.add('hide');
  if (bods.length < 2) { S.app.bodOf = null; return; } if (S.app.bodFor === id) return;
  const m = new Map(); try { for (const b of bods) for (let n = 0; n < (b.chunks || 0); n++) { const sn = await S.app.db.doc(invPath(`/${id}/stock/${b.pre || ''}c${String(n).padStart(4, '0')}`)).get(); if (sn.exists) for (const [c, , q] of dec(sn.data()).r) { if (!(+q > 0) && q !== undefined && q !== '') continue; const k = K(c); if (!m.has(k)) m.set(k, new Set()); m.get(k).add(b.b); } }
    S.app.bodOf = m; S.app.bodFor = id; } catch (e) { msg('No se pudieron leer las bodegas: ' + e.message, 'bad'); } }
$('aBod').onchange = () => { S.cfg.aBod = $('aBod').value; save(); appFilter(); };


// ---------------- pestaña “Validador”: la misma app del teléfono dentro del programa ----------------
// Usa la misma sesión (Designator, Tienda, Auth, CCode y nombre) y los mismos datos que los teléfonos.
// Validar cambió de inventario: el programa usa el mismo
addEventListener('message', e => { const m = e.data || {}; if (m.app === 'movil' && m.tipo === 'inv' && m.id && S.cfg.baseSel !== 'inv:' + m.id && S.app.invs && S.app.invs.some(i => i.id === m.id)) baseSelect('inv:' + m.id, ''); });
function movilSesion() { const c = S.cfg; try {
  const set = (k, v) => localStorage.setItem(k, JSON.stringify(v));
  set('equipo', c.team || ''); set('cliente', c.cliente || ''); set('tienda', c.tienda || ''); if (c.who) set('who', c.who); set('sinAcceso', !c.team && !!c.sinAcceso);
} catch (e) { } }
/* Apariencia: automático (Windows), claro u oscuro; también para la app incrustada */
let TEMA = (() => { try { return JSON.parse(localStorage.getItem('tema') || '"auto"'); } catch (e) { return 'auto'; } })();
const temaOscuro = () => TEMA === 'dark' || (TEMA === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
function aplicarTema() { const d = temaOscuro(); document.documentElement.dataset.theme = d ? 'dark' : 'light';
  document.querySelectorAll('#themeSeg button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.t === TEMA)));
  try { $('movilF').contentWindow.postMessage({ app: 'programa', tipo: 'tema', v: d ? 'dark' : 'light' }, '*'); } catch (e) { } }
document.querySelectorAll('#themeSeg button').forEach(b => b.onclick = () => { TEMA = b.dataset.t; localStorage.setItem('tema', JSON.stringify(TEMA)); aplicarTema(); });
try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (TEMA === 'auto') aplicarTema(); }); } catch (e) { }
aplicarTema();
function movilCargar(force) { const f = $('movilF'); const want = S.vista || 'validar'; f.onload = () => { setTimeout(() => { f.dataset.cargando = ''; aplicarTema(); try { f.contentWindow.postMessage({ app: 'programa', tipo: 'ir', vista: S.vista || want }, '*'); } catch (e) { } }, 300); }; movilSesion(); const c = S.cfg;
  const ses = btoa(unescape(encodeURIComponent(JSON.stringify({ equipo: c.team || '', cliente: c.cliente || '', tienda: c.tienda || '', who: c.who || '', sinAcceso: !c.team && !!c.sinAcceso }))));
  if (force || !f.src) { f.dataset.cargando = '1'; f.src = 'movil/index.html?pc=1&tema=' + (temaOscuro() ? 'dark' : 'light') + '#ses=' + encodeURIComponent(ses); } }
function movilSync(d) { if (!d) return; const v = d.equipo || ''; if (v === (S.cfg.team || '')) { if (d.who && d.who !== S.cfg.who) { S.cfg.who = d.who; save(); } return; }
  S.cfg.team = v; S.cfg.cliente = d.cliente || ''; S.cfg.tienda = d.tienda || ''; S.cfg.who = d.who || S.cfg.who; save(); cfgToUI();
  if (S.unsubJobs) { S.unsubJobs(); S.unsubJobs = null; } S.app.db = null; S.app.invs = []; if (v) fbConnect().then(() => { if (S.cfg.pcRecv) pcRecvStart(); baseUI(); }); else baseUI(); }
window.addEventListener('message', async e => { const m = e.data || {}; if (m.app !== 'validador' || e.source !== $('movilF').contentWindow) return;
  if (m.tipo === 'sesion') return movilSync(m.datos);
  if (m.tipo === 'tecla') { atajo(m.k, m.shift); return; }
  if (m.tipo === 'vista') { if ($('movilF').dataset.cargando) return; S.vista = m.datos; if (!$('t-movil').classList.contains('hide')) { document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === 'movil' && b.dataset.vista === m.datos)); const on = document.querySelector('.tabs button.on'); $('pgTitle').textContent = on ? on.textContent.trim() : 'Validador'; } return; }
  if (m.tipo === 'imprimir') { let r, error; try { r = await window.pcLocalPrint(m.datos); } catch (x) { error = x.message || String(x); } e.source.postMessage({ id: m.id, r, error }, '*'); } });
// La app de la pestaña Validador imprime directo en la impresora de esta PC
window.pcLocalPrint = async job => {
  let els = null; try { if (job.els) els = fromPhone(JSON.parse(job.els)); } catch (e) { }
  const items = (job.items || []).flatMap(it => Array.from({ length: Math.max(1, Math.min(500, +it.n || 1)) }, () => ({ c: String(it.c || ''), d: it.d || '', loc: it.loc || '', q: it.q ?? '', by: job.by || '', n: 1, ...(it.noBar ? { qd: '__txt' } : it.bc ? { qd: '__bc:' + it.bc } : els ? { _els: els } : {}) })));
  if (!items.length) return { ok: false, err: 'sin etiquetas' };
  const list = items.map((it, i) => ({ ...it, idx: i + 1, tot: items.length, ask: null, serie: '' }));
  const r = await printList(list, { label: 'Validador (esta PC)', by: job.by || S.cfg.who || '', base: job.base ? { base: job.base, baseN: job.baseN || '' } : null }); return r || { ok: false, err: 'no se imprimió' }; };


// ---------------- PDF de prueba: lo que saldría en la impresora, sacado del mismo ZPL ----------------
async function pdfPrueba(zpl, c) {
  const res = zplSim(zpl, c.dpi), dpm = c.dpi / 25.4; if (!res.length) return msg('No hubo nada que simular.', 'bad');
  const W = res[0].cv.width, H = res[0].cv.height, wmm = W / dpm, hmm = H / dpm;
  // Cada página es una fila de etiquetas, del ancho del cabezal; se marcan en gris los bordes de cada etiqueta para ver si el dibujo cae dentro
  const pages = res.map(r => { const t = document.createElement('canvas'); t.width = r.cv.width; t.height = r.cv.height; const g = t.getContext('2d'); g.drawImage(r.cv, 0, 0);
    if (S.cfg.pdfGuias !== false) { g.save(); g.strokeStyle = '#9ca3af'; g.setLineDash([6, 4]); g.lineWidth = 1; for (let i = 0; i < c.across; i++) { const x = Math.round(((+c.ml || 0) + i * ((+c.w) + (+c.gap || 0))) * dpm); g.strokeRect(x + .5, .5, Math.round(c.w * dpm) - 1, H - 1); } g.restore(); }
    return t.toDataURL('image/png'); });
  const warns = [...new Set(res.flatMap(r => r.warns))];
  const total = (+c.ml || 0) + (+c.dx || 0) + c.across * (+c.w) + (c.across - 1) * (+c.gap || 0);
  if (total > (+c.head || 104) + 0.05) warns.unshift(`La fila mide ${total.toFixed(2)} mm y el cabezal ${(+c.head || 104)} mm: los últimos ${(total - (+c.head || 104)).toFixed(2)} mm de la etiqueta de la derecha no se imprimen (revisa “Margen izquierdo” o “Izquierda (−) o derecha (+)”).`);
  window.__pdfPrueba = { pages, wmm, hmm, warns };
  if (!X) return msg(`PDF de prueba listo (${pages.length} filas).`, 'ok');
  const ok = await X.guardarPdf(pages, wmm, hmm, `Prueba de impresion ${new Date().toLocaleDateString('es-SV').replace(/\//g, '-')}.pdf`);
  if (ok) msg(`✓ PDF de prueba guardado: ${pages.length} ${pages.length === 1 ? 'fila' : 'filas'}, ${wmm.toFixed(1)} × ${hmm.toFixed(1)} mm por página (ancho del cabezal). Las líneas grises son los bordes de cada etiqueta.${warns.length ? ' Ojo: ' + warns.slice(0, 2).join(' ') : ''}`, warns.length ? 'bad' : 'ok');
}

// ---------------- pestañas y fuentes ----------------
function showTab(t, vista) { if (!/…$/.test($('msg').textContent)) $('msg').classList.remove('on'); if (t === 'movil') { vista = vista || S.vista || 'validar'; S.vista = vista; } document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t && (!b.dataset.vista || b.dataset.vista === vista))); const on = document.querySelector('.tabs button.on'); $('pgTitle').textContent = on ? on.textContent.trim() : ''; document.querySelectorAll('main.tab').forEach(m => m.classList.toggle('hide', m.id !== 't-' + t));
  if (t === 'movil') { movilCargar(false); const f = $('movilF'); try { f.contentWindow.postMessage({ app: 'programa', tipo: 'ir', vista }, '*'); } catch (e) { } } if (t === 'diseno') { if (!S.dTabOn) { S.dBase = {}; try { lastSnap = snapOf(); } catch (e) { } } dDraw(); } S.dTabOn = t === 'diseno'; if (t === 'historial') renderHist(); if (t === 'imprimir') destLoad(); if (t === 'usuarios') renderUsr(); if (t === 'impresora') stocksUI(); if (t === 'imprimir') { fillDesignSel(); refreshTotals(); } }
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab, b.dataset.vista));
document.querySelectorAll('.tabs button').forEach(b => { b.title = b.textContent.trim(); });
function setSrc(s) { S.histLoad = false; if (S.src !== s) $('fArea').value = ''; S.src = s; try { sortUI(); } catch (e) { } document.querySelectorAll('.srcs button').forEach(b => b.classList.toggle('on', b.dataset.src === s)); document.querySelectorAll('.card.src').forEach(c => c.classList.toggle('hide', c.id !== 's-' + s));
  if (s === 'excel') S.xls ? buildXls() : setItems([]); if (s === 'manual') buildManual(); if (s === 'suelta') buildSuelta(); if (s === 'base') buildBase(); if (s === 'app') S.app.reg.length ? appFilter() : (S.app.db ? appLoad() : (setItems([]), msg('Conecta con la app en la pestaña “Conexión con la app”.'))); }
document.querySelectorAll('.srcs button').forEach(b => b.onclick = () => { setSrc(b.dataset.src); try { listUI(); } catch (e) { } });
function fillDesignSel() { const o = S.designs.map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join(''); $('pDis').innerHTML = o; $('pDis').value = S.cfg.dis; $('dSel').innerHTML = o; $('dSel').value = S.edit; }
$('pDis').onchange = () => { S.cfg.dis = $('pDis').value; S.edit = S.cfg.dis; save(); refreshTotals(); };
$('goPrint').onclick = doPrint; $('prDest').onchange = destUI; setInterval(() => { if (!$('t-imprimir').classList.contains('hide')) destLoad(); }, 60000);
$('goTest').onclick = () => { const l = labelsList(); if (l.length) printList([l[0]]); };
$('goZpl').onclick = () => { const l = labelsList(); if (!l.length) return; const z = zplRow(rowsOf(l, S.cfg)[0], S.cfg); $('zplTxt').value = z.length > 20000 ? z.slice(0, 20000) + '\n… (' + z.length.toLocaleString('es') + ' caracteres)' : z; $('zplDlg').showModal(); };
$('zplCopy').onclick = () => navigator.clipboard.writeText($('zplTxt').value);

// ---------------- impresora ----------------
function cfgToUI() { const c = S.cfg;
  document.querySelectorAll('input[name=con]').forEach(r => r.checked = r.value === c.con);
  $('pIp').value = c.ip; $('pPort').value = c.port; $('eW').value = c.w; $('eH').value = c.h; $('eA').value = c.across; $('eG').value = c.gap; $('eML').value = c.ml; $('eHead').value = c.head;
  $('eDpi').value = c.dpi; $('eDx').value = c.dx; $('eDy').value = c.dy; $('eMD').value = c.md; $('ePR').value = c.pr; $('eFill').checked = !!c.fill; $('porFila').value = c.porFila;
  ['xMN', 'xMT', 'xMM', 'xTA'].forEach(id => $(id).value = c[id] || ''); $('xPO').checked = !!c.xPO;
  $('qMax').value = c.qMax || ''; $('qZero').checked = c.qZero !== false; try { sortUI(); } catch (e) { } $('fDup').checked = !!c.dedupe; $('rFrom').value = c.rFrom || ''; $('rTo').value = c.rTo || ''; document.querySelectorAll('input[name=modo]').forEach(r => r.checked = r.value === (c.modo || 'exacto'));
  { const m = String(c.team || '').match(/^(.*)-(\d{6})$/); $('fbTeam').value = m ? m[1] : (c.team || ''); $('fbKey').value = m ? m[2] : ''; } $('fbCfg').value = c.fbCfg || ''; $('cfConf').value = String(c.confN ?? 10); $('fbMark').checked = c.fbMark !== false; $('fbBase').checked = c.fbBase !== false;
  conUI(); chip(); }
function conUI() { const c = S.cfg.con; $('cUsb').classList.toggle('hide', c === 'red' || c === 'pdf'); $('cRed').classList.toggle('hide', c !== 'red');
  $('cHelp').textContent = c === 'pdf' ? 'PDF de prueba: no imprime nada. Hace el mismo ZPL que iría a la impresora y lo dibuja en un PDF (una página por fila, del ancho del cabezal, con los bordes de cada etiqueta en gris) para revisar tamaño, márgenes y corrimiento antes de gastar etiquetas.' : c === 'usb' ? 'USB: los comandos ZPL van directo a la cola de Windows (modo RAW), sin pasar por otro programa. Elige la Honeywell de la lista.' : c === 'red' ? 'Red: se conecta a la impresora por su IP en el puerto 9100.' : 'Driver: cada fila se manda como imagen al driver de Windows. Úsalo solo si el modo USB no imprime; configura en el driver el tamaño de la página igual al de la fila.'; }
function chip() { try { sesRender(); } catch (e) { } try { printersUI(); } catch (e) { } const c = S.cfg; $('prnChip').title = 'Impresora elegida'; $('prnChip').textContent = c.con === 'pdf' ? 'PDF de prueba (no imprime)' : c.con === 'red' ? `Red · ${c.ip}` : (c.name ? (c.con === 'driver' ? 'Driver · ' : 'USB · ') + c.name : 'Sin impresora elegida'); }
// Resolución según el nombre o el driver de la impresora: "(203 dpi)", "300dpi" o el modelo conocido
function dpiDe(t) { t = String(t || ''); const m = t.match(/(203|300|600)\s*-?\s*dpi/i); if (m) return +m[1];
  if (/\b(pc42|pc23d|pd43|ZD2[23]0|ZD4[12]1|GK420|GC420|GX420|TLP\s?2844|LP\s?2844)/i.test(t) && !/300/.test(t)) return 203;
  return 0; }
function dpiAuto(p) { if (!p || S.cfg.con === 'red' || S.cfg.con === 'pdf') return; const d = dpiDe(p.nombre + ' ' + (p.driver || ''));
  if (d && d !== +S.cfg.dpi) { S.cfg.dpi = d; save(); calibPush(); try { $('eDpi').value = d; } catch (e) { } S.bcCache.clear(); refreshTotals(); msg(`Resolución puesta en ${d} dpi: es la de "${p.nombre}".`, 'ok'); } }
async function loadPrinters() {
  if (!X) { $('pName').innerHTML = '<option>(solo en Windows)</option>'; return; }
  $('pName').innerHTML = '<option>Buscando…</option>';
  try { const ps = await X.impresoras(); const pick = S.cfg.name || (ps.find(p => /honeywell|intermec|pc42|zebra|zdesigner/i.test(p.nombre + p.driver)) || {}).nombre || '';
    $('pName').innerHTML = '<option value="">— elige —</option>' + ps.map(p => `<option value="${esc(p.nombre)}" ${p.nombre === pick ? 'selected' : ''}>${esc(p.nombre)} · ${esc(p.puerto || '')}</option>`).join('');
    if (pick && !S.cfg.name) { S.cfg.name = pick; save(); chip(); }
    S.prnList = ps; dpiAuto(ps.find(p => p.nombre === (S.cfg.name || pick)));
  } catch (e) { $('pName').innerHTML = '<option value="">No se pudo leer la lista</option>'; msg('No se pudo leer la lista de impresoras: ' + e.message, 'bad'); }
}
document.querySelectorAll('input[name=con]').forEach(r => r.onchange = () => { S.cfg.con = r.value; save(); conUI(); chip(); });
$('pName').onchange = () => { S.cfg.name = $('pName').value; save(); chip(); dpiAuto((S.prnList || []).find(p => p.nombre === S.cfg.name)); };
$('pRef').onclick = loadPrinters;
const num = (id, k) => $(id).oninput = () => { const v = parseFloat($(id).value); if (!isNaN(v)) { S.cfg[k] = v; save(); S.bcCache.clear(); refreshTotals(); } };
[['eW', 'w'], ['eH', 'h'], ['eA', 'across'], ['eG', 'gap'], ['eML', 'ml'], ['eHead', 'head'], ['eDx', 'dx'], ['eDy', 'dy'], ['eMD', 'md'], ['ePR', 'pr']].forEach(([a, b]) => num(a, b));
$('eDpi').onchange = () => { S.cfg.dpi = +$('eDpi').value; save(); refreshTotals();
  const p = (S.prnList || []).find(x => x.nombre === S.cfg.name), d = p && S.cfg.con !== 'red' && S.cfg.con !== 'pdf' ? dpiDe(p.nombre + ' ' + (p.driver || '')) : 0;
  if (d && d !== S.cfg.dpi) msg(`Ojo: "${p.nombre}" es de ${d} dpi. Con ${S.cfg.dpi} dpi todo sale de otro tamaño.`, 'bad'); };
$('eFill').onchange = () => { S.cfg.fill = $('eFill').checked; save(); refreshTotals(); };
$('pIp').oninput = () => { S.cfg.ip = $('pIp').value.trim(); save(); chip(); }; $('pPort').oninput = () => { S.cfg.port = +$('pPort').value || 9100; save(); };
// Calibración de impresora (resolución, cabezal, corrimiento, oscuridad, velocidad): igual en todos los equipos del evento.
// La conexión (USB, red, Bluetooth) y la base sí son de cada bodega y no se comparten.
const CALIB = ['dpi', 'head', 'dx', 'dy', 'md', 'pr']; let calibTm = null;
function calibPush() { clearTimeout(calibTm); calibTm = setTimeout(async () => { if (!S.app.db) return; const c = S.cfg, t = Date.now(), d = {}; for (const k of CALIB) d[k] = c[k] === '' || c[k] == null ? null : +c[k];
  try { await S.app.db.doc(invPath('/_pc/cfg/calib')).set({ ...d, t, por: S.cfg.who || S.pcName || 'PC', dev: evDev() }); S.cfg.calibT = t; save(true); } catch (e) { } }, 1500); }
['eDpi', 'eHead', 'eDx', 'eDy', 'eMD', 'ePR'].forEach(id => $(id).addEventListener('change', calibPush));
// Otra PC pasó su calibración: esta PC también la toma (todos con la misma configuración)
let calibUnsub = null; function calibPull() { if (!S.app.db) return; if (calibUnsub) calibUnsub(); calibUnsub = S.app.db.doc(invPath('/_pc/cfg/calib')).onSnapshot(sn => calibApply(sn), () => { }); }
async function calibApply(sn) { try { if (!sn.exists) return calibPush(); const d = sn.data(); if (!(d.t > (+S.cfg.calibT || 0)) || d.dev === evDev()) return;
  S.cfg.calibT = d.t; for (const k of ['dpi', 'dx', 'dy', 'head', 'md', 'pr']) if (k in d) S.cfg[k] = d[k] == null ? '' : d[k]; save(true); try { cfgToUI(); } catch (e) { } msg(`${d.por || 'Otro equipo'} cambió la calibración de la impresora: ${d.dpi} dpi, izquierda/derecha ${d.dx} mm, subir/bajar ${d.dy} mm.`, 'ok'); } catch (e) { } }
$('eTest').onclick = () => { const c = S.cfg, M = 1.5, test = { id: '__t', els: [{ t: 'box', x: M, y: M, w: c.w - 2 * M, h: c.h - 2 * M, lw: 0.3 }, { t: 'line', x: c.w / 2, y: M, h: c.h - 2 * M, lw: 0.2, vert: 1 }, { t: 'line', x: M, y: c.h / 2, w: c.w - 2 * M, lw: 0.2 }, { t: 'text', txt: 'PRUEBA {n}', x: M + 0.5, y: M + 0.8, w: c.w - 2 * M - 1, pt: 9, b: 1, al: 'c' }, { t: 'text', txt: `${c.w}×${c.h} mm · dx ${c.dx} · dy ${c.dy}`, x: M + 0.5, y: c.h - M - 3.3, w: c.w - 2 * M - 1, pt: 6, al: 'c' }] };
  const its = Array.from({ length: c.across }, (_, i) => ({ c: 'PRUEBA', d: '', idx: i + 1, _test: 1 }));
  window.__test = test; printList(its.map(i => ({ ...i, qd: '__test' })));
};
$('pEstado').onclick = async () => { if (!X) return; try { const r = await X.imprimirRed(S.cfg.ip, S.cfg.port, '~HS', true); const a = r.split(/\x03|\r?\n/).map(l => l.replace(/[\x02\x03]/g, '').split(','));
  const f = []; if (a[0] && a[0][1] === '1') f.push('sin papel'); if (a[0] && a[0][2] === '1') f.push('en pausa'); if (a[1] && a[1][2] === '1') f.push('cabezal abierto'); if (a[1] && a[1][3] === '1') f.push('sin cinta');
  msg(f.length ? '⚠ La impresora está ' + f.join(', ') : '✓ Impresora lista' + (a[0] && +a[0][4] ? ` · ${a[0][4]} etiquetas en cola` : ''), f.length ? 'bad' : 'ok'); } catch (e) { msg(e.message, 'bad'); } };

// ---------------- editor de diseño ----------------
const SAMPLE = { c: '64711H37200', d: 'EJE RUEDA TRAS', q: '4', loc: 'B03I0806', sku: '64711H37200', idx: 1, tot: 1 };
const cur = () => S.designs.find(d => d.id === S.edit) || S.designs[0];
let dK = 7; // píxeles de pantalla por mm
function dTryItem() { const i = +$('dTry').value || 0; const it = S.items[i] || SAMPLE; return { ...SAMPLE, ...it, idx: 1, tot: 1 }; }
async function dDraw() {
  const d = cur(); if (!d) return; await preloadImgs(d);
  const c = S.cfg, dpm = c.dpi / 25.4, lab = render(d, dTryItem(), c, { editor: true }), cv = $('dCv');
  if (!S.zoomSet) { const st = document.querySelector('.stage'); const fit = Math.max(3, Math.floor(Math.min((((st && st.clientWidth) || 800) - 60) / c.w, Math.max(140, window.innerHeight - 430) / c.h))); $('dZoom').max = Math.max(12, Math.ceil(fit)); $('dZoom').value = Math.max(3, Math.min(fit, 18)); }
  dK = +$('dZoom').value; document.querySelector('#t-diseno .stage').title = `Arrastra para mover · Esquina azul para cambiar tamaño · Flechas mueven 0.5 mm (Mayús: 2 mm) · Supr quita · Ctrl+D duplica. Lo que ves es lo que sale: blanco y negro a ${c.dpi} dpi, ${c.w} × ${c.h} mm.`; const W = Math.round(c.w * dK), H = Math.round(c.h * dK); const dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = false; g.drawImage(lab, 0, 0, W, H);
  if ($('dGrid').checked) { g.strokeStyle = '#3b82f622'; g.lineWidth = 1; g.beginPath(); for (let x = 0; x <= c.w; x++) { g.moveTo(x * dK + .5, 0); g.lineTo(x * dK + .5, H); } for (let y = 0; y <= c.h; y++) { g.moveTo(0, y * dK + .5); g.lineTo(W, y * dK + .5); } g.stroke();
    g.strokeStyle = '#3b82f655'; g.beginPath(); for (let x = 0; x <= c.w; x += 5) { g.moveTo(x * dK + .5, 0); g.lineTo(x * dK + .5, H); } for (let y = 0; y <= c.h; y += 5) { g.moveTo(0, y * dK + .5); g.lineTo(W, y * dK + .5); } g.stroke(); }
  d.els.forEach((e, i) => { if (!e._bb) return; const [x, y, w, h] = e._bb.map(v => v / dpm * dK);
    if (i !== S.sel && S.msel.has(i)) { g.strokeStyle = '#1d4ed8'; g.lineWidth = 2; g.setLineDash([3, 3]); g.strokeRect(x, y, w, h); g.setLineDash([]); return; }
    if (i === S.sel) { g.strokeStyle = '#1d4ed8'; g.lineWidth = 2; g.setLineDash([6, 4]); g.strokeRect(x, y, w, h); g.setLineDash([]); g.fillStyle = '#1d4ed8'; g.fillRect(x + w - 6, y + h - 6, 12, 12); }
    else { g.strokeStyle = '#94a3b855'; g.lineWidth = 1; g.strokeRect(x + .5, y + .5, w, h); } });
  dLayers(); dProps(); const w = lab._warns || []; if (w.length) msg('⚠ ' + w[0], 'bad');
}
function elName(e) { return e.t === 'text' ? (e.txt === '{c}' ? 'Código' : e.txt === '{d}' ? 'Descripción' : e.txt === '{loc}' ? 'Ubicación' : e.txt === '{q}' ? 'Cantidad' : e.txt === '{fecha}' ? 'Fecha' : 'Texto') : e.t === 'bar' ? bcName(e.bcid) : e.t === 'img' ? 'Imagen' : e.t === 'line' ? 'Línea' : e.t === 'ell' ? 'Círculo / óvalo' : 'Recuadro'; }
function dLayers() { const d = cur(); $('dLayers').innerHTML = `<b>Elementos</b><div class="layers">${d.els.map((e, i) => `<button type="button" data-l="${i}" class="${i === S.sel || S.msel.has(i) ? 'on' : ''}">${e.rot ? '⟳ ' : ''}${e.cond && e.cond.op ? '◐ ' : ''}${esc(elName(e))}<span>${esc(e.t === 'text' || e.t === 'bar' ? e.txt : '')}</span></button>`).join('') || '<span class="muted small">Sin elementos: agrega uno abajo.</span>'}</div>`; }
$('dLayers').onclick = e => { const b = e.target.closest('[data-l]'); if (b) { S.sel = +b.dataset.l; dDraw(); } };
const FIELDS = [['{c}', 'Código'], ['{d}', 'Descripción'], ['{loc}', 'Ubicación / Área'], ['{q}', 'Cantidad'], ['{sku}', 'SKU'], ['{fecha}', 'Fecha'], ['{serie}', 'Serie'], ['{tienda}', 'Tienda'], ['{pedir:Lote}', 'Pedir al imprimir'], ['{hora}', 'Hora'], ['{by}', 'Quién'], ['{n}', 'Número de etiqueta'], ['{total}', 'Total']];
function dProps() {
  const d = cur(), e = d.els[S.sel], P = $('dProps');
  if (!e) { P.innerHTML = `<b>Propiedades</b><p class="muted small">Toca un elemento en la etiqueta o en la lista para cambiarlo.</p><details class="help"><summary class="small">Campos y fórmulas que puedes usar</summary><p class="muted small">En textos, barras y QR: ${FIELDS.map(f => `<code>${f[0]}</code> ${f[1]}`).join(' · ')}<br><br><b>Fechas:</b> <code>{fecha:dd-MMM-aa}</code> · <code>{fecha+30}</code> (dentro de 30 días)<br><b>Cambiar el texto:</b> <code>{d|upper}</code> mayúsculas · <code>{c|left:6}</code> primeros 6 · <code>{c|right:4}</code> últimos 4 · <code>{c|sin0}</code> sin ceros al inicio · <code>{n|pad:4}</code> 0001<br><b>Unir:</b> escribe varios, ej. <code>{c} · {loc}</code>${S.xls ? ` · y cualquier columna del Excel: ${S.xls.head.slice(0, 8).map(h => `<code>{col:${esc(h)}}</code>`).join(' ')}` : ''}</p></details>`; return; }
  const n = (k, lab, step = 0.5, min = 0, max = 999) => `<label>${lab}<input type="number" data-k="${k}" step="${step}" min="${min}" max="${max}" value="${e[k] ?? ''}"></label>`;
  const ck = (k, lab) => `<label class="chk"><input type="checkbox" data-k="${k}" ${e[k] ? 'checked' : ''}> ${lab}</label>`;
  const al = `<label>Alinear<select data-k="al">${[['l', 'Izquierda'], ['c', 'Centro'], ['r', 'Derecha']].map(([v, t]) => `<option value="${v}" ${(e.al || 'l') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const content = `<label class="full">Contenido<input data-k="txt" value="${esc(e.txt ?? '')}"></label><div class="full row wrap">${FIELDS.slice(0, 8).map(f => `<button type="button" data-ins="${f[0]}" style="min-height:28px;padding:2px 8px;font-size:12px">${f[1]}</button>`).join('')}</div>`;
  let h = `<b>${esc(elName(e))}</b><div class="props">`;
  const sel = (k, lab, opts, def) => `<label>${lab}<select data-k="${k}">${opts.map(([v, t]) => `<option value="${v}" ${String(e[k] ?? def) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const txtIn = (k, lab, ph = '') => `<label>${lab}<input data-k="${k}" value="${esc(e[k] ?? '')}" placeholder="${ph}"></label>`;
  const adv = inner => `<details class="full adv" ${S.advOpen ? 'open' : ''}><summary class="small">Más ajustes</summary><div class="props">${inner}</div></details>`;
  if (e.t === 'text') h += content + n('pt', 'Tamaño (pt)', 1, 4, 120) + n('lines', 'Líneas', 1, 1, 10) + al + ck('b', 'Negrita') + ck('fit', 'Achicar si no cabe')
    + adv(`<label>Letra<select data-k="font">${['Arial', 'Arial Narrow', 'Calibri', 'Consolas', 'Courier New', 'Impact', 'Tahoma', 'Times New Roman', 'Verdana'].map(f => `<option ${(e.font || 'Arial') === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>`
      + sel('tc', 'Mayúsculas', [['', 'Como viene'], ['up', 'TODO MAYÚSCULAS'], ['low', 'todo minúsculas']], '')
      + txtIn('pre', 'Antes del texto', 'Ej. Lote: ') + txtIn('suf', 'Después del texto', 'Ej.  uds')
      + n('ls', 'Espacio entre letras (pt)', 0.5, -5, 30) + n('lh', 'Espacio entre líneas (×)', 0.05, 0.7, 3) + n('sx', 'Ancho de letra (%)', 5, 40, 250)
      + n('bh', 'Alto del cuadro (mm, 0 = auto)', 0.5, 0, 300) + sel('va', 'Vertical en el cuadro', [['t', 'Arriba'], ['m', 'Centro'], ['b', 'Abajo']], 't')
      + n('pad', 'Margen interior (mm)', 0.25, 0, 20) + n('frame', 'Borde (mm, 0 = sin)', 0.1, 0, 5)
      + ck('it', 'Cursiva') + ck('ul', 'Subrayado') + ck('inv', 'Blanco sobre negro'));
  if (e.t === 'bar') h += `<label class="full">Tipo de código<select data-k="bcid">${BC_TYPES.map(([v, t]) => `<option value="${v}" ${e.bcid === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` + content + n('h', 'Alto (mm)') + n('mod', 'Grosor de barra (puntos, 0 = auto)', 1, 0, 20) + al
    + (BC_2D.has(e.bcid) ? '' : adv(ck('ck', 'Agregar dígito verificador (Code 39, 93, I2of5, Codabar)') + n('quiet', 'Zona libre a los lados (módulos)', 1, 0, 30)))
    + (BC_2D.has(e.bcid) ? (e.bcid.includes('qr') ? `<label>Corrección de errores<select data-k="ecl">${['L', 'M', 'Q', 'H'].map(v => `<option ${(e.ecl || 'M') === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : '') : `<label>Texto legible<select data-k="hr">${[['none', 'No'], ['below', 'Abajo'], ['above', 'Arriba']].map(([v, t]) => `<option value="${v}" ${(e.hr || 'none') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` + n('hrPt', 'Tamaño texto (pt)', 1, 4, 30));
  if (e.t === 'img') h += n('h', 'Alto (mm)') + n('th', 'Contraste (40–220)', 5, 40, 220) + ck('dith', 'Foto (tramado)') + ck('inv', 'Invertir') + `<button type="button" class="full" id="dImgRep">Cambiar imagen…</button>`;
  if (e.t === 'line') h += n('lw', 'Grosor (mm)', 0.1, 0.1, 10) + ck('vert', 'Vertical') + (e.vert ? n('h', 'Largo (mm)') : '');
  if (e.t === 'ell') h += n('h', 'Alto (mm)') + n('lw', 'Grosor (mm)', 0.1, 0.1, 10) + ck('fillBox', 'Relleno negro');
  if (e.t === 'box') h += n('h', 'Alto (mm)') + n('lw', 'Grosor (mm)', 0.1, 0.1, 10) + n('rad', 'Esquinas redondas (mm)', 0.5, 0, 10) + ck('fillBox', 'Relleno negro');
  let h2 = '';
  h2 += `<label>Girar<select data-k="rot">${[0, 90, 180, 270].map(v => `<option value="${v}" ${(+e.rot || 0) === v ? 'selected' : ''}>${v ? v + '°' : 'Sin girar'}</option>`).join('')}</select></label>`;
  const cd = e.cond || {}; h2 += `<div class="full"><b class="small">Mostrar solo si</b><div class="row" style="flex-wrap:nowrap;margin-top:6px"><select data-c="f" style="flex:1">${[['', '— siempre —'], ...FIELDS.slice(0, 5)].map(([v, t]) => `<option value="${v}" ${(cd.op ? cd.f : '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select><select data-c="op" style="flex:1">${[['dato', 'tiene dato'], ['vacio', 'está vacío'], ['=', 'es igual a'], ['!=', 'no es'], ['>', 'mayor que'], ['<', 'menor que'], ['contiene', 'contiene']].map(([v, t]) => `<option value="${v}" ${(cd.op || 'dato') === v ? 'selected' : ''}>${t}</option>`).join('')}</select><input data-c="v" value="${esc(cd.v ?? '')}" placeholder="valor" style="width:80px"></div></div>`;
  h2 += ck('lock', 'Bloquear (no se mueve al arrastrar)');
  h += n('x', 'X (mm)', 0.1, -50, 300) + n('y', 'Y (mm)', 0.1, -50, 300) + (e.t === 'line' && e.vert ? '' : n('w', 'Ancho (mm)', 0.5, 1, 300));
  h += `<details class="full adv2" ${S.adv2Open || e.rot || (e.cond && e.cond.op) || e.lock ? 'open' : ''}><summary class="small">Girar, mostrar solo si, bloquear</summary><div class="props">${h2}</div></details>`;
  h += `</div><div class="row"><button type="button" data-act="up">Subir</button><button type="button" data-act="down">Bajar</button><button type="button" data-act="dup">Duplicar</button><button type="button" data-act="del">Quitar</button></div>`;
  P.innerHTML = h;
}
$('dProps').addEventListener('input', ev => { const t = ev.target;
  if (t.dataset.c) { const e = cur().els[S.sel]; if (!e) return; const P = $('dProps'), f = P.querySelector('[data-c="f"]').value; e.cond = f ? { f, op: P.querySelector('[data-c="op"]').value, v: P.querySelector('[data-c="v"]').value } : null; save(); clearTimeout(dpT); dpT = setTimeout(dDraw, 250); return; }
  const k = t.dataset.k; if (!k) return; const e = cur().els[S.sel]; if (!e) return;
  e[k] = t.type === 'checkbox' ? (t.checked ? 1 : 0) : (t.type === 'number' || k === 'rot') ? (t.value === '' ? null : +t.value) : t.value;
  if (k === 'bcid' && BC_2D.has(e.bcid) && (e.h || 0) < 8) { e.h = Math.min(S.cfg.h - 2, 20); e.w = Math.min(e.w, e.h); }
  save(); clearTimeout(dpT); dpT = setTimeout(() => { const keep = document.activeElement && document.activeElement.dataset.k; dDraw().then(() => { if (keep) { const el = $('dProps').querySelector(`[data-k="${keep}"]`); if (el && el !== document.activeElement) { el.focus(); if (el.setSelectionRange && el.type === 'text') el.setSelectionRange(el.value.length, el.value.length); } } }); }, ['txt', 'x', 'y', 'w', 'h', 'pt'].includes(k) ? 250 : 0); });
let dpT;
$('dProps').addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; const d = cur(), e = d.els[S.sel]; if (!e) return;
  if (b.dataset.ins) { e.txt = (e.txt && e.t === 'text' && !/^\{[^}]+\}$/.test(e.txt) ? e.txt + ' ' : '') + b.dataset.ins; save(); dDraw(); return; }
  if (b.id === 'dImgRep') { S.imgReplace = S.sel; $('dImg').click(); return; }
  const a = b.dataset.act; if (!a) return;
  if (a === 'del') { d.els.splice(S.sel, 1); S.sel = -1; } if (a === 'dup') { const c2 = JSON.parse(JSON.stringify(e)); delete c2._bb; c2.x += 2; c2.y += 2; d.els.push(c2); S.sel = d.els.length - 1; }
  if (a === 'up' && S.sel < d.els.length - 1) { [d.els[S.sel], d.els[S.sel + 1]] = [d.els[S.sel + 1], d.els[S.sel]]; S.sel++; }
  if (a === 'down' && S.sel > 0) { [d.els[S.sel], d.els[S.sel - 1]] = [d.els[S.sel - 1], d.els[S.sel]]; S.sel--; }
  save(); dDraw(); });
$('dAdd').onclick = ev => { const b = ev.target.closest('[data-add]'); if (!b) return; const [t, v] = b.dataset.add.split(/:(.*)/s); const d = cur(), W = S.cfg.w, H = S.cfg.h; let e;
  if (t === 'img') { S.imgReplace = -1; return $('dImg').click(); }
  if (t === 'text') e = { t, txt: v, x: 1, y: 1, w: W - 2, pt: v === '{d}' ? 8 : 11, al: 'c', lines: v === '{d}' ? 2 : 1, fit: 1 };
  if (t === 'bar') e = BC_2D.has(v) ? { t, bcid: v, txt: '{c}', x: 1, y: 1, w: Math.min(H - 2, 20), h: Math.min(H - 2, 20), al: 'l', ecl: 'M' } : { t, bcid: v, txt: v === 'ean13' ? '7501234567893' : '{c}', x: 1, y: 6, w: W - 2, h: 10, al: 'c', hr: 'none', hrPt: 8 };
  if (t === 'line') e = { t, x: 1, y: H / 2, w: W - 2, h: H - 2, lw: 0.3 };
  if (t === 'box') e = { t, x: 0.5, y: 0.5, w: W - 1, h: H - 1, lw: 0.3 };
  if (t === 'ell') e = { t, x: 2, y: 2, w: Math.min(W, H) - 4, h: Math.min(W, H) - 4, lw: 0.3 };
  d.els.push(e); S.sel = d.els.length - 1; save(); dDraw(); };
$('dImg').onchange = ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; const rd = new FileReader(); rd.onload = async () => { const src = await shrinkImg(rd.result); await loadImg(src); const d = cur();
  if (S.imgReplace >= 0 && d.els[S.imgReplace]) d.els[S.imgReplace].src = src; else { d.els.push({ t: 'img', src, x: 1, y: 1, w: 15, h: 12, th: 140, dith: 0 }); S.sel = d.els.length - 1; }
  save(); dDraw(); }; rd.readAsDataURL(f); };
// arrastrar, cambiar tamaño, varias selecciones (Mayús+clic) e imán
S.msel = new Set();
const selIdx = () => (S.msel.size ? [...S.msel] : (S.sel >= 0 ? [S.sel] : [])).filter(i => cur().els[i]);
(() => { const cv = $('dCv'); let drag = null;
  const pt = ev => { const r = cv.getBoundingClientRect(); return [(ev.clientX - r.left) / dK, (ev.clientY - r.top) / dK]; };
  const bbMm = e => { const dpm = S.cfg.dpi / 25.4; return e._bb ? e._bb.map(v => v / dpm) : null; };
  const snap = v => { const s = +$('dSnap').value || 0; return s ? Math.round(v / s) * s : Math.round(v * 10) / 10; };
  cv.addEventListener('pointerdown', ev => { cv.focus(); const [mx, my] = pt(ev), d = cur(); let hit = -1, mode = 'move';
    const s = d.els[S.sel], sb = s && bbMm(s); if (!ev.shiftKey && sb && Math.abs(mx - (sb[0] + sb[2])) < 8 / dK && Math.abs(my - (sb[1] + sb[3])) < 8 / dK) { hit = S.sel; mode = 'size'; }
    if (hit < 0) for (let i = d.els.length - 1; i >= 0; i--) { const b = bbMm(d.els[i]); if (b && mx >= b[0] - .5 && mx <= b[0] + b[2] + .5 && my >= b[1] - .5 && my <= b[1] + b[3] + .5) { hit = i; break; } }
    if (ev.shiftKey && hit >= 0) { if (!S.msel.size && S.sel >= 0) S.msel.add(S.sel); S.msel.has(hit) ? S.msel.delete(hit) : S.msel.add(hit); S.sel = hit; dDraw(); return; }
    if (hit < 0 || !S.msel.has(hit)) S.msel.clear();
    S.sel = hit;
    if (hit >= 0 && d.els[hit].lock) { dDraw(); return; }
    if (hit >= 0) { const e = d.els[hit]; drag = { mx, my, mode, w: e.w || 10, h: e.h || 3, pt: e.pt, start: selIdx().map(i => [i, d.els[i].x, d.els[i].y]) }; cv.setPointerCapture(ev.pointerId); }
    dDraw(); });
  cv.addEventListener('pointermove', ev => { const [mx, my] = pt(ev), d = cur(), e = d.els[S.sel];
    if (!drag) { const sb = e && bbMm(e); cv.style.cursor = sb && Math.abs(mx - (sb[0] + sb[2])) < 8 / dK && Math.abs(my - (sb[1] + sb[3])) < 8 / dK ? 'nwse-resize' : 'default'; return; }
    if (!e) return; const dx = mx - drag.mx, dy = my - drag.my, r = v => Math.round(v * 10) / 10;
    if (drag.mode === 'move') { const [i0, x0, y0] = drag.start.find(s => s[0] === S.sel) || drag.start[0]; const nx = snap(x0 + dx) - x0, ny = snap(y0 + dy) - y0;
      for (const [i, x, y] of drag.start) { d.els[i].x = r(x + nx); d.els[i].y = r(y + ny); } }
    else { e.w = Math.max(1, snap(drag.w + dx)); if (e.t === 'text') { if (drag.pt) e.pt = Math.max(4, Math.round(drag.pt * Math.max(.2, (drag.h + dy) / drag.h))); } else { e.h = Math.max(1, snap(drag.h + dy)); if (e.t === 'bar' && BC_2D.has(e.bcid)) e.w = e.h = Math.max(e.w, e.h); } }
    dDraw(); });
  const end = () => { if (drag) { drag = null; save(); } }; cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('keydown', ev => { const d = cur(), idx = selIdx(); if (!idx.length) return; const st = ev.shiftKey ? 2 : 0.5;
    const mv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[ev.key];
    if (mv) { for (const i of idx) { d.els[i].x = Math.round((d.els[i].x + mv[0]) * 10) / 10; d.els[i].y = Math.round((d.els[i].y + mv[1]) * 10) / 10; } ev.preventDefault(); save(); dDraw(); }
    if (ev.key === 'Delete') { d.els = d.els.filter((_, i) => !idx.includes(i)); S.sel = -1; S.msel.clear(); save(); dDraw(); }
    if (ev.key.toLowerCase() === 'd' && ev.ctrlKey) { ev.preventDefault(); for (const i of idx) { const c2 = JSON.parse(JSON.stringify(d.els[i])); delete c2._bb; c2.x += 2; c2.y += 2; d.els.push(c2); } S.sel = d.els.length - 1; S.msel.clear(); save(); dDraw(); } });
})();
// deshacer / rehacer (por diseño)
S.undo = []; S.redo = []; let lastSnap = null;
const snapOf = () => JSON.stringify(cur().els, (k, v) => (k === '_bb' || k === '_hid') ? undefined : v);
S.dBase = {}; // cómo estaba cada diseño al abrir la pestaña Diseño (para Descartar cambios)
function trackUndo() { const s2 = snapOf(); if (lastSnap !== null && s2 !== lastSnap && !(S.edit in S.dBase)) S.dBase[S.edit] = lastSnap; if (lastSnap !== null && s2 !== lastSnap) { S.undo.push(lastSnap); if (S.undo.length > 100) S.undo.shift(); S.redo = []; } lastSnap = s2; }
function undoRedo(back) { const from = back ? S.undo : S.redo, to = back ? S.redo : S.undo; if (!from.length) return msg(back ? 'Nada que deshacer.' : 'Nada que rehacer.'); to.push(snapOf()); cur().els = JSON.parse(from.pop()); lastSnap = snapOf(); S.sel = -1; S.msel.clear(); save(true); dDraw(); }
// alinear y repartir
function alignTool(t) {
  const d = cur(), idx = selIdx(), dpm = S.cfg.dpi / 25.4; if (!idx.length) return msg('Elige uno o varios elementos (Mayús+clic).');
  const bb = i => { const b = d.els[i]._bb; return b ? b.map(v => v / dpm) : [d.els[i].x, d.els[i].y, d.els[i].w || 10, d.els[i].h || 3]; };
  const boxes = idx.map(i => [i, ...bb(i)]); const one = idx.length === 1 || t === 'center-l';
  const L = one ? 0 : Math.min(...boxes.map(b => b[1])), T = one ? 0 : Math.min(...boxes.map(b => b[2])), R = one ? S.cfg.w : Math.max(...boxes.map(b => b[1] + b[3])), B = one ? S.cfg.h : Math.max(...boxes.map(b => b[2] + b[4]));
  const r = v => Math.round(v * 10) / 10;
  for (const [i, x, y, w, h] of boxes) { const e = d.els[i], ox = e.x - x, oy = e.y - y;
    if (t === 'al-l') e.x = r(L + ox); if (t === 'al-r') e.x = r(R - w + ox); if (t === 'al-c' || t === 'center-l') e.x = r((L + R - w) / 2 + ox);
    if (t === 'al-t') e.y = r(T + oy); if (t === 'al-b') e.y = r(B - h + oy); if (t === 'al-m' || t === 'center-l') e.y = r((T + B - h) / 2 + oy); }
  if (t === 'dist-h' || t === 'dist-v') { if (boxes.length < 3) return msg('Para repartir elige 3 o más elementos.');
    const k = t === 'dist-h' ? 1 : 2, sz = t === 'dist-h' ? 3 : 4, s2 = [...boxes].sort((a, b) => a[k] - b[k]), tot = s2.reduce((a, b) => a + b[sz], 0), span = (s2[s2.length - 1][k] + s2[s2.length - 1][sz]) - s2[0][k], gap = (span - tot) / (s2.length - 1);
    let p = s2[0][k]; for (const b of s2) { const e = d.els[b[0]]; if (k === 1) e.x = r(p + (e.x - b[1])); else e.y = r(p + (e.y - b[2])); p += b[sz] + gap; } }
  save(); dDraw(); }
function dDiscard() { const base = S.dBase[S.edit]; if (base == null || base === snapOf()) return msg('No hay cambios que descartar.');
  S.undo.push(snapOf()); if (S.undo.length > 100) S.undo.shift(); S.redo = []; cur().els = JSON.parse(base); lastSnap = snapOf(); delete S.dBase[S.edit]; S.sel = -1; S.msel.clear(); save(true); dDraw(); msg('Se descartaron los cambios: el diseño quedó como al abrir Diseño. Deshacer los recupera.', 'ok'); }
$('dTools').onclick = ev => { const b = ev.target.closest('[data-tool]'); if (!b) return; const t = b.dataset.tool; if (t === 'undo') return undoRedo(true); if (t === 'redo') return undoRedo(false); if (t === 'discard') return dDiscard(); alignTool(t); };
document.addEventListener('keydown', ev => { if ($('t-diseno').classList.contains('hide') || !ev.ctrlKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
  if (ev.key.toLowerCase() === 'z') { ev.preventDefault(); undoRedo(!ev.shiftKey); } if (ev.key.toLowerCase() === 'y') { ev.preventDefault(); undoRedo(false); } });
$('dZoom').oninput = () => { S.zoomSet = true; dDraw(); }; $('dGrid').onchange = dDraw; $('dTry').onchange = dDraw;
$('dSel').onchange = () => { S.edit = $('dSel').value; S.sel = -1; S.msel.clear(); S.undo = []; S.redo = []; lastSnap = snapOf(); dDraw(); };
$('dNew').onclick = async () => { const nm = await ask('Nombre del diseño nuevo', 'Mi etiqueta'); if (!nm) return; const d = { id: uid(), name: nm, els: [] }; S.designs.push(d); S.edit = d.id; S.sel = -1; save(); fillDesignSel(); dDraw(); };
$('dDup').onclick = () => { const s = cur(), d = JSON.parse(JSON.stringify(s)); d.id = uid(); d.name = s.name + ' (copia)'; S.designs.push(d); S.edit = d.id; save(); fillDesignSel(); dDraw(); };
$('dRen').onclick = async () => { const d = cur(), nm = await ask('Nuevo nombre', d.name); if (!nm) return; d.name = nm; save(); fillDesignSel(); };
$('dDel').onclick = async () => { if (S.designs.length < 2) return msg('Debe quedar al menos un diseño.', 'bad'); const d = cur(); if (!(await ask(`¿Eliminar el diseño “${d.name}”?`))) return; S.designs = S.designs.filter(x => x !== d); S.edit = S.designs[0].id; if (S.cfg.dis === d.id) S.cfg.dis = S.edit; save(); fillDesignSel(); dDraw(); };
$('dExp').onclick = () => { const d = cur(), t = JSON.stringify({ tipo: 'diseno-etiqueta', medidas: { w: S.cfg.w, h: S.cfg.h }, ...d, els: d.els.map(({ _bb, ...e }) => e) }, null, 1); X ? X.exportar(d.name + '.json', t) : navigator.clipboard.writeText(t); };
$('dImpBtn').onclick = () => $('dImp').click();
$('dImp').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; try { const o = JSON.parse(await f.text()); if (!Array.isArray(o.els)) throw new Error('no es un diseño'); const d = { id: uid(), name: o.name || f.name.replace(/\.json$/i, ''), els: o.els }; S.designs.push(d); S.edit = d.id; save(); fillDesignSel(); dDraw(); msg(`Diseño “${d.name}” importado.`, 'ok'); } catch (e) { msg('No se pudo importar: ' + e.message, 'bad'); } };

// ---------------- actualizaciones ----------------
// Actualización obligatoria: al tenerla descargada, se instala sola en 60 s (espera si está imprimiendo)
let updTm = null;
function updForzar(a) { if (updTm) return; const b = $('upd'); let n = 60; b.classList.remove('hide');
  const ocupado = () => /Deten/.test($('goPrint').textContent) || S.jobBusy;
  const tick = () => { if (ocupado()) { b.innerHTML = `La versión ${esc(a.version)} está lista. Se instala al terminar de imprimir.`; return; }
    if (n <= 0) { clearInterval(updTm); b.innerHTML = 'Instalando la actualización… el programa se abre solo.'; X.instalarActualizacion(); return; }
    b.innerHTML = `Versión ${esc(a.version)} lista: el programa se actualiza en ${n} s. <button type="button" class="pri" id="updGo">Actualizar ahora</button>`; $('updGo').onclick = () => { n = 0; tick(); }; n--; };
  tick(); updTm = setInterval(tick, 1000); }
async function checkUpdate() {
  const v = X ? await X.version() : '0'; S.pcVer = v; $('ver').innerHTML = `versión ${esc(v)}`; $('ver').title = 'Clic para buscar actualizaciones'; $('ver').style.cursor = 'pointer';
  if (!X || !X.actualizacion) return;
  const show = a => { const b = $('upd'); if (!a) return;
    if (a.estado === 'descargando') { b.innerHTML = `Descargando la versión ${esc(a.version)}… ${a.progreso || 0}%`; b.classList.remove('hide'); }
    else if (a.estado === 'lista') { updForzar(a); }
    else if (a.estado === 'lista-viejo') { b.innerHTML = `La versión ${esc(a.version)} ya se descargó. Se instala sola al cerrar el programa. <button type="button" class="pri" id="updGo">Reiniciar y actualizar ahora</button>`; b.classList.remove('hide'); $('updGo').onclick = () => X.instalarActualizacion(); }
    else if (a.estado === 'disponible') { b.innerHTML = `Hay una versión nueva (${esc(a.version)}). ${a.instalado ? '' : 'Este programa es la versión portátil: instala el programa para que se actualice solo. '}<button type="button" class="pri" id="updGo">${a.instalado ? 'Descargar' : 'Descargar el instalador'}</button>`; b.classList.remove('hide'); $('updGo').onclick = () => X.abrir(a.url); }
    else if (a.estado === 'instalando') { b.innerHTML = 'Instalando la actualización…'; b.classList.remove('hide'); }
    else b.classList.add('hide'); };
  X.onActualizacion(show); show(await X.actualizacion());
  $('ver').onclick = async () => { $('ver').textContent = 'Buscando…'; const a = await X.buscarActualizacion(); $('ver').innerHTML = `versión ${esc(v)}`; show(a);
    if (a.estado === 'al-dia') msg(`Tienes la versión más nueva (${v}).`, 'ok'); else if (a.estado === 'error') msg('No se pudo buscar la actualización: ' + a.error, 'bad'); };
}

// ---------------- contador / serie ----------------
function serieUI() { const se = S.cfg.serie || (S.cfg.serie = { pre: '', next: 1, dig: 4, step: 1 });
  $('sePre').value = se.pre || ''; $('seNext').value = se.next ?? 1; $('seDig').value = se.dig ?? 4; $('seStep').value = se.step ?? 1;
  $('seNow').textContent = '· próximo ' + (se.pre || '') + String(+se.next || 1).padStart(+se.dig || 0, '0'); }
['sePre', 'seNext', 'seDig', 'seStep'].forEach(id => $(id).oninput = () => { const se = S.cfg.serie; se.pre = $('sePre').value; se.next = Math.max(0, +$('seNext').value || 0); se.dig = clamp(+$('seDig').value || 0, 0, 12); se.step = Math.max(1, +$('seStep').value || 1); save(); serieUI(); refreshTotals(); });
// ---------------- orden, repetidos, rango ----------------
$('fSort').onchange = () => { S.cfg.sort = $('fSort').value; save(); renderTable(); };
$('fDup').onchange = () => { S.cfg.dedupe = $('fDup').checked; save(); refreshTotals(); };
$('rFrom').oninput = $('rTo').oninput = () => { S.cfg.rFrom = $('rFrom').value; S.cfg.rTo = $('rTo').value; save(); refreshTotals(); };
// ---------------- tamaños guardados ----------------
// Cada equipo guarda su lista y la lleva al evento que abre; de un evento a otro solo pasan las medidas.
// Al borrar o renombrar queda una marca (nombre + medidas + hora) para que el tamaño viejo no vuelva desde otro equipo u otro evento.
const STK = ['w', 'h', 'across', 'gap', 'ml', 'head', 'dx', 'dy'], STG = ['w', 'h', 'across', 'gap', 'ml'];
const tamN = v => Math.round((+v || 0) * 100) / 100;
const tamSig = it => [nameFix(it.name), tamN(it.w), tamN(it.h), tamN(it.across || 1)].join('|');
const tamGeo = (a, b) => STG.every(k => Math.abs((+(a[k] ?? (k === 'across' ? 1 : 0)) || 0) - (+(b[k] ?? (k === 'across' ? 1 : 0)) || 0)) < 0.011);
const tamClean = it => { const o = { name: (nameFix(String(it && it.name || '').trim()) || 'Tamaño').slice(0, 60), t: +(it && it.t) || 0 }; for (const k of STK) if (it && it[k] != null && it[k] !== '' && !isNaN(+it[k])) o[k] = +it[k]; if (it && it.by) o.by = String(it.by).slice(0, 60); return o; };
const tamFree = (list, nm) => { if (!list.some(x => x.name === nm)) return nm; for (let i = 2; ; i++) { const n = `${nm} (${i})`; if (!list.some(x => x.name === n)) return n; } };
function tamDelMerge(a, b) { const m = new Map(); for (const d of [...(a || []), ...(b || [])]) { if (!d || !d.s) continue; const o = m.get(String(d.s)); if (!o || (+d.t || 0) > o.t) m.set(String(d.s), { s: String(d.s), t: +d.t || 0 }); } return [...m.values()].sort((x, y) => y.t - x.t).slice(0, 300); }
function tamMerge(local, ldel, remote, rdel, sameEv, syncT) {
  const del = tamDelMerge(ldel, rdel), live = it => !del.some(d => d.s === tamSig(it) && (+it.t || 0) <= d.t);
  const out = (remote || []).map(tamClean).filter(live);
  for (const l of (local || []).map(tamClean).filter(live)) {
    if (sameEv && (+l.t || 0) <= syncT) continue;
    if (out.some(x => x.name === l.name && tamGeo(x, l))) continue;
    if (!sameEv && out.some(x => tamGeo(x, l))) continue;
    out.push({ ...l, name: tamFree(out, l.name) }); }
  const norm = a => JSON.stringify(a.map(x => [...STK, 'name'].map(k => x[k] ?? null)));
  const push = remote == null ? !!(out.length || del.length) : (norm(out) !== norm((remote || []).map(tamClean)) || JSON.stringify(del) !== JSON.stringify(tamDelMerge([], rdel)));
  return { items: out, del, push }; }
async function tamSync(doc) { // doc: lo que hay en la nube del evento (undefined = leerlo del servidor)
  if (!evOn() || !S.app.db) { try { stocksUI(); } catch (e) { } return; }
  try { if (doc === undefined) { const r = S.app.db.doc(evP('tamanos')); let sn; try { sn = await r.get({ source: 'server' }); } catch (e) { sn = await r.get(); } doc = sn.exists ? dec(sn.data()) : null; }
    const sy = S.cfg.tamSync || {}, m = tamMerge(S.cfg.stocks, S.cfg.tamDel, doc && Array.isArray(doc.items) ? doc.items : null, doc && doc.del, sy.ev === S.cfg.team, +sy.t || 0);
    S.cfg.stocks = m.items; S.cfg.tamDel = m.del; S.cfg.tamSync = { ev: S.cfg.team, t: Date.now() }; S.ev.tamReady = true; save(true);
    if (m.push) await S.app.db.doc(evP('tamanos')).set({ items: m.items, del: m.del, t: Date.now(), dev: evDev(), de: S.cfg.who || S.pcName || 'PC' });
  } catch (e) { msg('No se pudo guardar en la nube del evento: ' + e.message, 'bad'); }
  try { stocksUI(); } catch (e) { } tamFix(); }
// Una vez por PC: el tamaño con las medidas que hoy imprime bien guarda también su posición; si la lista está vacía, se agrega.
function tamFix() { if (S.cfg.tamFix || (evOn() && S.app.db && !S.ev.tamReady)) return; S.cfg.tamFix = true;
  const c = S.cfg, list = (S.cfg.stocks || []).map(tamClean), it = list.find(x => tamGeo(x, c));
  if (it) { if (it.dx != null && it.dy != null) { save(true); return; } it.dx = +c.dx || 0; it.dy = +c.dy || 0; it.head = it.head ?? (+c.head || 104); it.t = Date.now(); }
  else if (list.length) { save(true); return; } // ya hay tamaños: no se agrega nada por su cuenta
  else list.push(tamClean({ name: tamFree(list, `${tamN(c.w)} × ${tamN(c.h)} mm · ${c.across || 1} por fila`), ...Object.fromEntries(STK.map(k => [k, c[k]])), t: Date.now() }));
  S.cfg.stocks = list; save(true); tamSync(); }
async function tamChange(list, tombs) { S.cfg.stocks = list.map(tamClean); S.cfg.tamDel = tamDelMerge(S.cfg.tamDel, tombs || []); save(true); await tamSync(); }
function stocksUI() { if (!Array.isArray(S.cfg.stocks)) S.cfg.stocks = [];
  const curName = (S.cfg.stocks.find(s => STK.every(k => s[k] == null || Math.abs(+s[k] - +S.cfg[k]) < 0.001)) || {}).name || '';
  const o = (curName ? '' : `<option value="">${S.cfg.stocks.length ? '(medidas sin guardar)' : '(no hay tamaños guardados)'}</option>`) + S.cfg.stocks.map(s => `<option ${s.name === curName ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
  $('stSel').innerHTML = o; $('pStock').innerHTML = o; }
function useStock(name) { const s = S.cfg.stocks.find(x => x.name === name); if (!s) return; STK.forEach(k => { if (s[k] != null && !isNaN(+s[k])) S.cfg[k] = +s[k]; }); save(); cfgToUI(); S.zoomSet = false; refreshTotals(); stocksUI(); msg(`Etiqueta: ${name}`, 'ok'); }
$('stSel').onchange = () => useStock($('stSel').value); $('pStock').onchange = () => useStock($('pStock').value);
$('stSave').onclick = async () => { const c = S.cfg, nm = String(await ask('Nombre para este tamaño', `${tamN(c.w)} × ${tamN(c.h)} mm · ${c.across || 1} por fila`) || '').trim(); if (!nm) return;
  const old = S.cfg.stocks.filter(s => s.name === nm); if (old.length && !(await ask(`Ya hay un tamaño “${nm}”. ¿Reemplazarlo?`))) return; const now = Date.now();
  await tamChange([...S.cfg.stocks.filter(s => s.name !== nm), { name: nm, ...Object.fromEntries(STK.map(k => [k, +c[k]])), t: now, by: S.cfg.who || '' }], old.map(x => ({ s: tamSig(x), t: now - 1 })));
  msg(`Guardado: ${nm} (queda en esta PC para otros eventos${evOn() ? ' y en los equipos de este evento' : ''}).`, 'ok'); };
$('stRen').onclick = async () => { const old = $('stSel').value; if (!old) return; const nm = String(await ask(`Nuevo nombre para “${old}”`, old) || '').trim(); if (!nm || nm === old) return;
  if (S.cfg.stocks.some(s => s.name === nm)) return msg(`Ya hay un tamaño “${nm}”.`, 'bad'); const now = Date.now();
  await tamChange(S.cfg.stocks.map(s => s.name === old ? { ...s, name: nm, t: now + 1 } : s), S.cfg.stocks.filter(s => s.name === old).map(x => ({ s: tamSig(x), t: now }))); msg(`Renombrado: ${nm}.`, 'ok'); };
$('stDel').onclick = async () => { const nm = $('stSel').value; if (!nm) return; if (!(await ask(`¿Borrar el tamaño guardado “${nm}” de la lista de esta PC${evOn() ? ' y de los equipos del evento' : ''}? Lo que tienes puesto ahora no cambia.`))) return; const now = Date.now();
  await tamChange(S.cfg.stocks.filter(s => s.name !== nm), S.cfg.stocks.filter(s => s.name === nm).map(x => ({ s: tamSig(x), t: now }))); msg(`Borrado: ${nm}.`, 'ok'); };
// ---------------- impresoras guardadas ----------------
const PRK = ['con', 'name', 'ip', 'port', 'modo', 'dx', 'dy', 'md', 'pr', 'fill', 'w', 'h', 'across', 'gap', 'ml', 'head', 'dpi'];
const prMatch = p => PRK.every(k => String(p[k] ?? '') === String(S.cfg[k] ?? ''));
function printersUI() { const ps = Array.isArray(S.cfg.printers) ? S.cfg.printers : []; const cur = (ps.find(prMatch) || {}).nombre || '';
  const o = (cur ? '' : '<option value="">(sin guardar)</option>') + ps.map(p => `<option ${p.nombre === cur ? 'selected' : ''}>${esc(p.nombre)}</option>`).join('');
  $('prSel').innerHTML = o || '<option value="">(ninguna guardada)</option>'; $('prQuick').innerHTML = o; $('prQuickL').classList.toggle('hide', ps.length < 2);
  $('pcPrn').innerHTML = '<option value="">La impresora elegida en esta PC</option>' + ps.map(p => `<option ${p.nombre === S.cfg.pcPrn ? 'selected' : ''}>${esc(p.nombre)}</option>`).join(''); $('prDel').disabled = $('prRen').disabled = !cur; }
function usePrinter(name) { const p = (S.cfg.printers || []).find(x => x.nombre === name); if (!p) return; PRK.forEach(k => { if (p[k] !== undefined) S.cfg[k] = p[k]; }); save(); cfgToUI(); S.bcCache && S.bcCache.clear(); refreshTotals(); printersUI(); msg(`Impresora: ${name}`, 'ok'); }
async function withPrinter(name, fn) { const p = name && (S.cfg.printers || []).find(x => x.nombre === name); if (!p || prMatch(p)) return fn();
  const bak = Object.fromEntries(PRK.map(k => [k, S.cfg[k]])); PRK.forEach(k => { if (p[k] !== undefined) S.cfg[k] = p[k]; }); S.bcCache && S.bcCache.clear();
  try { return await fn(); } finally { PRK.forEach(k => S.cfg[k] = bak[k]); S.bcCache && S.bcCache.clear(); } }
$('prSel').onchange = () => usePrinter($('prSel').value); $('prQuick').onchange = () => usePrinter($('prQuick').value);
$('pcPrn').onchange = () => { S.cfg.pcPrn = $('pcPrn').value; save(); };
$('prSave').onclick = async () => { const c = S.cfg; const def = c.con === 'red' ? `Red ${c.ip}` : c.con === 'pdf' ? 'PDF de prueba' : (c.name || 'Impresora'); const nm = await ask('Nombre para esta impresora (por ejemplo, Bodega 1)', def); if (!nm) return;
  S.cfg.printers = (S.cfg.printers || []).filter(p => p.nombre !== nm); S.cfg.printers.push({ ...Object.fromEntries(PRK.map(k => [k, c[k]])), nombre: nm }); save(); printersUI(); msg(`Impresora guardada: ${nm}`, 'ok'); };
$('prRen').onclick = async () => { const old = $('prSel').value; if (!old) return; const nm = String(await ask(`Nuevo nombre para “${old}”`, old) || '').trim(); if (!nm || nm === old) return;
  if ((S.cfg.printers || []).some(p => p.nombre === nm)) return msg(`Ya hay una impresora “${nm}”.`, 'bad'); S.cfg.printers.forEach(p => { if (p.nombre === old) p.nombre = nm; }); if (S.cfg.pcPrn === old) S.cfg.pcPrn = nm; save(); printersUI(); };
$('prDel').onclick = async () => { const nm = $('prSel').value; if (!nm) return; if (await ask(`¿Eliminar la impresora guardada “${nm}”? No borra nada de Windows.`)) { S.cfg.printers = (S.cfg.printers || []).filter(p => p.nombre !== nm); if (S.cfg.pcPrn === nm) S.cfg.pcPrn = ''; save(); printersUI(); } };
// ---------------- modo de impresión ----------------
document.querySelectorAll('input[name=modo]').forEach(r => r.onchange = () => { S.cfg.modo = r.value; save(); });
// ---------------- historial ----------------
// Origen: si lo mandó un teléfono o una PC (y en cuál PC se imprimió)
function histEquipo(j) { { const m = String(j.src || '').match(/^PC ([^:]+): /); if (m) return `🖥 PC ${esc(m[1])} · impreso en la PC${j.pc && j.pc !== 'PC' ? ' ' + esc(j.pc) : ''}`; } const tel = j.pc === 'Teléfono' || /^Teléfono/.test(j.src || '');
  if (j.pc === 'Teléfono') return '📱 Teléfono' + (j.equipo ? ' ' + esc(j.equipo) : ''); if (tel) return `📱 Teléfono${j.equipo ? ' ' + esc(j.equipo) : ''} · impreso en la PC${j.pc && j.pc !== 'PC' ? ' ' + esc(j.pc) : ''}`; return `🖥 PC${j.pc && j.pc !== 'PC' ? ' · ' + esc(j.pc) : ''}`; }
// Áreas (o ubicaciones) que se imprimieron en un trabajo del historial
function histAreas(j) { const set = [...new Set((j.items || []).map(i => String(i.loc || '').trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
  if (!set.length) return '<span class="muted">—</span>'; const tx = set.length <= 6 ? set.join(', ') : set.slice(0, 5).join(', ') + '…';
  return `${esc(tx)}${set.length > 1 ? `<div class="small muted">${set.length} ${/Registros de la app|Teléfono/.test(j.src || '') ? 'ubicaciones' : 'áreas'}</div>` : ''}`; }
// Errores de impresión en palabras simples (el detalle completo queda al pasar el ratón)
function errCorto(e) { e = String(e || ''); if (!e) return 'Incompleto'; let m;
  if ((m = e.match(/connect to \/?([\d.]+)/i)) || /ECONNREFUSED|EHOSTUNREACH|ETIMEDOUT|timed? ?out/i.test(e)) return `No se conectó a la impresora${m ? ' (' + m[1] + ')' : ''}`;
  if (/detenido/i.test(e)) return 'Detenido'; if (/bluetooth|socket/i.test(e)) return 'No se conectó a la impresora (Bluetooth)';
  return e.length > 60 ? e.slice(0, 57) + '…' : e; }
// De qué fuente de Imprimir salió un trabajo del historial (para “Elegir…”)
function histFuente(j) { if (j.srcT && j.srcT !== 'hist') return j.srcT; const t = String(j.src || '').replace(/^(Reimpresión|Lo que faltó): /, '');
  if (/^Registros de la app|^Teléfono/.test(t)) return 'app'; if (/^Códigos escritos/.test(t)) return 'manual'; if (/^Etiqueta suelta/.test(t)) return 'suelta'; if (/^Base \(/.test(t)) return 'base'; return 'excel'; }
function renderHist() {
  const q = $('hq').value.trim().toUpperCase(), cur = curBase(), all = (S.hist || []).filter(j => !q || (j.src + ' ' + j.dis + ' ' + (j.baseN || '') + ' ' + j.items.map(i => i.c).join(' ')).toUpperCase().includes(q));
  // Una base por bodega: cada una tiene su historial. Con una sola base (lo normal) es un solo historial.
  const invs = S.app.invs || [], varias = invs.length > 1; $('hVer').classList.toggle('hide', !varias);
  if (varias) { const v = S.hView || ''; $('hVer').innerHTML = `<option value="">Esta base${cur ? ' (' + esc((invs.find(i => 'inv:' + i.id === cur) || {}).nombre || 'actual') + ')' : ''}</option>` + invs.filter(i => 'inv:' + i.id !== cur).map(i => `<option value="inv:${esc(i.id)}">${esc(i.nombre || i.id)}</option>`).join('') + '<option value="*">Todas las bases</option>'; $('hVer').value = [...$('hVer').options].some(o => o.value === v) ? v : ''; }
  const ver = !varias ? '*' : ($('hVer').value || cur || '*'); S.histAll = ver === '*';
  // Filtro por usuario (quién imprimió)
  { const base0 = ver === '*' ? all : all.filter(j => j.base === ver), us = new Map(); for (const j of base0) { const k = normNom(j.by) || '_'; us.set(k, (us.get(k) || 0) + 1); }
    const v = S.hUsr || '', h = '<option value="">Todos los usuarios</option>' + [...us].sort((a, b) => b[1] - a[1]).map(([k, n]) => `<option value="${esc(k)}">${esc(k === '_' ? 'Sin nombre' : nomFmt((base0.find(j => (normNom(j.by) || '_') === k) || {}).by))} (${n})</option>`).join('');
    if ($('hUsr').dataset.h !== h) { $('hUsr').innerHTML = h; $('hUsr').dataset.h = h; } $('hUsr').value = us.has(v) ? v : ''; S.hUsr = $('hUsr').value; $('hUsr').classList.toggle('hide', us.size < 2 && !S.hUsr); }
  const rows = (ver === '*' ? all : all.filter(j => j.base === ver)).filter(j => !S.hUsr || (normNom(j.by) || '_') === S.hUsr), otras = 0, bn = ver === '*' ? 'todas las bases' : ((invs.find(i => 'inv:' + i.id === ver) || {}).nombre || 'esta base'); S.histRows = rows;
  { const k = `${rows.length} ${rows.length === 1 ? 'impresión' : 'impresiones'}`; $('hBase').textContent = varias ? (ver === '*' ? `${k} de todas las bases.` : `${k} de “${bn}”.`) : `${k}.`; }
  $('hTbl').tBodies[0].innerHTML = paginar('hist', rows, $('hTbl'), 50, renderHist).map(j => `<tr data-h="${esc(j.id)}"><td>${esc(new Date(j.t).toLocaleString('es-SV', { dateStyle: 'short', timeStyle: 'short' }))}</td><td>${j.by ? `<b>${esc(nomFmt(j.by))}</b><div class="small">${esc(j.src)}</div>` : esc(j.src)}<div class="muted small">${histEquipo(j)}${S.histAll && varias ? ` · ${j.base || j.baseN ? 'Base: ' + esc(((invs.find(i => 'inv:' + i.id === j.base) || {}).nombre) || j.baseN) : 'sin base guardada'}` : ''}</div></td><td>${histAreas(j)}</td><td>${esc(nameFix(j.dis) || '—')}</td><td>${j.sent === j.total ? j.total : `${j.sent} de ${j.total}`}</td>
    <td style="color:${j.ok ? 'var(--ok)' : 'var(--bad)'}">${j.ok ? '✓ Impreso' : `<span title="${esc(j.err || '')}">⚠ ${esc(errCorto(j.err))}</span>`}</td>
    <td><div class="row" style="flex-wrap:nowrap"><button type="button" data-ha="re">Reimprimir</button>${j.sent < j.total ? '<button type="button" data-ha="rest">Lo que faltó</button>' : ''}<button type="button" data-ha="load">Elegir…</button></div></td></tr>`).join('') || `<tr><td colspan="7" class="muted" style="padding:24px;text-align:center">${cur && !S.histAll && (S.hist || []).length ? 'No hay impresiones con esta base.' : 'Aún no hay impresiones.'}</td></tr>`;
}
function jobList(j, from = 0) { const out = []; for (const it of j.items) for (let i = 0; i < it.n; i++) out.push({ ...it, n: 1, _els: j.els || undefined, ask: j.ask || null }); return out.slice(from).map((it, i, a) => ({ ...it, idx: i + 1, tot: a.length })); }
$('hTbl').onclick = async ev => { const b = ev.target.closest('[data-ha]'); if (!b) return; const j = (S.hist || []).find(x => x.id === b.closest('tr').dataset.h); if (!j) return;
  if (b.dataset.ha === 're') { if (await ask(`¿Reimprimir las ${j.total} etiquetas del ${new Date(j.t).toLocaleString('es-SV')}?`)) printList(jobList(j), { label: 'Reimpresión: ' + j.src, base: j.base ? { base: j.base, baseN: j.baseN || '' } : null }); }
  if (b.dataset.ha === 'rest' && await ask(`¿Imprimir las ${j.total - j.sent} etiquetas que faltaron del ${new Date(j.t).toLocaleString('es-SV')}?`)) printList(jobList(j, j.sent), { label: 'Lo que faltó: ' + j.src, base: j.base ? { base: j.base, baseN: j.baseN || '' } : null });
  if (b.dataset.ha === 'load') { const ft = histFuente(j); $('fArea').value = ''; S.src = ft; S.histLoad = true; try { sortUI(); } catch (e) { }
    document.querySelectorAll('.srcs button').forEach(x => x.classList.toggle('on', x.dataset.src === ft)); document.querySelectorAll('.card.src').forEach(c => c.classList.toggle('hide', c.id !== 's-' + ft)); setItems(j.items.map(it => ({ ...it }))); showTab('imprimir'); try { listUI(); } catch (e) { } msg(`Cargadas en “${document.querySelector('.srcs button.on b') ? document.querySelector('.srcs button.on b').textContent : 'Imprimir'}” las ${j.total} etiquetas del ${new Date(j.t).toLocaleString('es-SV')} (${j.src}): elige cuáles y toca Imprimir.`, 'ok'); }
};
$('hq').oninput = renderHist; $('hVer').onchange = () => { S.hView = $('hVer').value; renderHist(); }; $('hUsr').onchange = () => { S.hUsr = $('hUsr').value; renderHist(); }; $('hBase').onclick = e => { const a = e.target.closest('[data-hall]'); if (!a) return; e.preventDefault(); S.histAll = a.dataset.hall === '1'; renderHist(); };
$('hClear').onclick = async () => { renderHist(); const rows = S.histRows || [], todas = S.histAll, n = rows.length; if (!n) return msg('No hay impresiones que borrar.', 'bad');
  const nom = $('hVer').classList.contains('hide') ? '' : todas ? ' de todas las bases' : ` de “${$('hVer').selectedOptions[0] ? $('hVer').selectedOptions[0].textContent : 'esta base'}”`;
  if (!(await ask(`¿Borrar ${n} ${n === 1 ? 'impresión' : 'impresiones'} del historial${nom}?\n\nSe borran en esta PC y en los demás equipos. No se puede deshacer.`))) return;
  const ids = new Set(rows.map(r => r.id)); S.hist = (S.hist || []).filter(j => !ids.has(j.id)); if (X) await X.guardar('historial', S.hist); else localStorage.setItem('historial', JSON.stringify(S.hist));
  if (S.app.db) for (const id of ids) S.app.db.doc(histPath('/' + id)).delete().catch(() => { });
  renderHist(); msg(`✓ ${n} ${n === 1 ? 'impresión borrada' : 'impresiones borradas'}.`, 'ok'); };
// ---------------- guardar como PDF ----------------
$('goPdf').onclick = async () => { let list = labelsList(); if (!list.length) return; if (!(await askBefore(list))) return; list = labelsList(); const c = S.cfg;
  if (list.length > 2000) return msg('Para PDF usa hasta 2,000 etiquetas (filtra o usa el rango).', 'bad');
  await Promise.all([...new Set(list.map(designFor))].map(preloadImgs)); msg('Armando el PDF…');
  const rows = rowsOf(list, c), pages = rows.map(r => rowImage(r, c).toDataURL('image/png')), wmm = (+c.ml || 0) + c.across * c.w + (c.across - 1) * (c.gap || 0);
  if (!X) { window.__pdf = pages.length; return msg(`PDF listo (${pages.length} páginas).`, 'ok'); }
  try { const r = await X.guardarPdf(pages, wmm, c.h, `Etiquetas ${new Date().toLocaleDateString('es-SV').replace(/\//g, '-')}.pdf`); if (r) msg(`✓ PDF guardado (${pages.length} filas).`, 'ok'); } catch (e) { msg('No se pudo guardar el PDF: ' + e.message, 'bad'); } };

// ---------------- arranque ----------------
(async () => {
  await loadAll(); if (S.cfg.who && S.cfg.who !== nomFmt(S.cfg.who)) { S.cfg.who = nomFmt(S.cfg.who); save(true); }
  // Una vez (2.5.64): todas las PC reciben las impresiones de los teléfonos (cada trabajo va a la PC de su bodega, sin duplicar)
  if (!S.cfg.migRecv) { S.cfg.pcRecv = true; S.cfg.migRecv = true; save(true); }
  S.hist = (X ? await X.leer('historial') : JSON.parse(localStorage.getItem('historial') || 'null')) || [];
  cfgToUI(); serieUI(); stocksUI(); try { tamFix(); } catch (e) { } fillDesignSel(); setSrc('excel'); loadPrinters(); checkUpdate(); renderHist(); lastSnap = snapOf(); baseUI(); if (X && X.equipo) X.equipo().then(n => { S.pcName = n; }).catch(() => { }); if (!S.cfg.team) { lgShow(); if (S.cfg.movidoMsg) { $('lgOld').textContent = S.cfg.movidoMsg; $('lgOld').classList.remove('hide'); } else if (S.cfg.sinAcceso) { $('lgOld').textContent = 'Esta versión ya no se usa sin iniciar sesión. Entra con el Auth y el CCode del evento. Lo que se guardó antes no se borra.'; $('lgOld').classList.remove('hide'); } } else if (!String(S.cfg.who || '').trim()) setTimeout(() => setWhoPc(true), 800); if (S.cfg.team && !S.cfg.pcRecv) fbConnect().then(() => baseUI()).catch(() => { }); pcRecvUI(); if (S.cfg.pcRecv) pcRecvStart();
  if (S.cfg.team || !S.cfg.fbCfg) { /* conexión bajo demanda */ }
  window.__S = S; // para pruebas
})();
document.querySelectorAll('#t-diseno details.apick .apbox button').forEach(b => b.addEventListener('click', () => b.closest('details').open = false));

document.addEventListener('toggle', ev => { if (ev.target.classList && ev.target.classList.contains('adv')) S.advOpen = ev.target.open; if (ev.target.classList && ev.target.classList.contains('adv2')) S.adv2Open = ev.target.open; }, true);

window.addEventListener('resize', () => { if (!S.zoomSet && !$('t-diseno').classList.contains('hide')) dDraw(); });
// Al agregar un elemento se cierra el menú “Agregar”
$('dAdd').addEventListener('click', e => { if (e.target.closest('[data-add]')) $('dAddBox').open = false; });

/* ---------- atajos de teclado ---------- */
function atajo(k, shift) { k = String(k).toLowerCase(); const vis = id => !$(id).classList.contains('hide');
  const tabs = [['movil', 'validar'], ['movil', 'registro'], ['movil', 'buscar'], ['movil', 'reportes'], ['imprimir'], ['diseno'], ['historial'], ['impresora']];
  if (/^[1-8]$/.test(k)) { const [t, v] = tabs[+k - 1]; showTab(t, v); return true; }
  if (k === 'p') { if (!vis('t-imprimir')) { showTab('imprimir'); return true; } $(shift ? 'goTest' : 'goPrint').click(); return true; }
  if (k === 'o') { showTab('imprimir'); try { setSrc('excel'); } catch (e) { } $('xlsIn').click(); return true; }
  if (k === 'f') { if (vis('t-imprimir')) { $('fq').focus(); $('fq').select(); } else if (vis('t-historial')) { $('hq').focus(); } else showTab('movil', 'buscar'); return true; }
  if (k === '/') { showTab('look'); $('kbCard').scrollIntoView({ block: 'nearest' }); return true; }
  return false; }
document.addEventListener('keydown', ev => { if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return; if (ev.key.toLowerCase() === 'z' || ev.key.toLowerCase() === 'y') return;
  if (!$('login').classList.contains('hide')) return; if (atajo(ev.key, ev.shiftKey)) ev.preventDefault(); });

/* ---------- respaldo de configuración ---------- */
const BK_NO = ['team', 'fbCfg', 'sinAcceso', 'movidoMsg', 'who', 'lastTeam', 'cliente', 'tienda', 'pcRecv', 'baseSel', 'baseBod'];
$('bkExp').onclick = () => { const cfg = Object.fromEntries(Object.entries(S.cfg).filter(([k]) => !BK_NO.includes(k)));
  const o = { app: 'Validador Etiquetas (PC)', tipo: 'configuracion-pc', v: 1, fecha: new Date().toISOString(), pc: S.pcName || '', cfg, disenos: S.designs, tema: TEMA };
  const d = new Date(), f = `Configuracion PC ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(o, null, 1)], { type: 'application/json' })); a.download = f; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  $('bkInfo').textContent = `Exportado: ${S.designs.length} diseños, ${(S.cfg.stocks || []).length} tamaños y ${(S.cfg.printers || []).length} impresoras guardadas.`; };
$('bkImpB').onclick = () => $('bkImp').click();
$('bkImp').onchange = async () => { const f = $('bkImp').files[0]; $('bkImp').value = ''; if (!f) return; let o;
  try { o = JSON.parse(await f.text()); } catch (e) { msg('El archivo no es una configuración válida.', 'bad'); return; }
  if (!o || o.tipo !== 'configuracion-pc' || !o.cfg) { msg(o && o.tipo === 'configuracion' ? 'Ese respaldo es de la app del teléfono: impórtalo en Más opciones › Respaldo de configuración.' : 'Ese archivo no es una configuración del programa.', 'bad'); return; }
  if (!(await ask(`¿Importar ${(o.disenos || []).length} diseños, ${(o.cfg.stocks || []).length} tamaños, ${(o.cfg.printers || []).length} impresoras y los ajustes? Reemplaza lo de esta PC (la sesión se queda igual).`))) return;
  for (const [k, v] of Object.entries(o.cfg)) if (!BK_NO.includes(k)) S.cfg[k] = v;
  if (Array.isArray(o.disenos) && o.disenos.length) S.designs = o.disenos;
  if (o.tema) { TEMA = o.tema; localStorage.setItem('tema', JSON.stringify(TEMA)); aplicarTema(); }
  await save(true); cfgToUI(); try { fillDesignSel(); stocksUI(); printersUI(); refreshTotals(); } catch (e) { }
  msg('Configuración importada.', 'ok'); $('bkInfo').textContent = `Importado de ${o.pc || 'otra PC'} (${new Date(o.fecha || Date.now()).toLocaleDateString('es-SV')}).`; };
