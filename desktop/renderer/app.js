'use strict';
// Etiquetas TRADER — diseño e impresión de etiquetas en ZPL.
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
function msg(t, kind = '') { const m = $('msg'); m.textContent = t; m.className = 'msg ' + kind; clearTimeout(msgT); if (kind === 'ok') msgT = setTimeout(() => { if (m.textContent === t) m.textContent = ''; }, 7000); }
function ask(t, def) {
  return new Promise(r => { const d = $('askDlg'); $('askTxt').textContent = t; const inp = $('askIn'); inp.classList.toggle('hide', def === undefined); inp.value = def ?? '';
    d.onclose = () => r(d.returnValue === 'si' ? (def === undefined ? true : inp.value) : null); d.showModal(); if (def !== undefined) inp.focus(); });
}

// ---------------- ajustes ----------------
const LM = { w: 50.01, h: 25.02, across: 2, gap: 2.56, ml: 2.01, head: 104, dpi: 203, dx: 0, dy: 0, md: 0, pr: 4, fill: true };
const DEF_CFG = { con: 'usb', name: '', ip: '192.168.1.104', port: 9100, ...LM, dis: '', porFila: '1', team: '', fbCfg: '', fbMark: true, fbBase: true };

const DEF_DESIGNS = () => [
  { id: 'lm', name: 'Como LabelMatrix', els: [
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
  S.designs = Array.isArray(d) && d.length ? d : DEF_DESIGNS();
  if (!S.designs.some(x => x.id === S.cfg.dis)) S.cfg.dis = S.designs[0].id;
  S.edit = S.cfg.dis;
}
let saveT;
function save() { clearTimeout(saveT); saveT = setTimeout(() => {
  if (X) { X.guardar('ajustes', S.cfg); X.guardar('disenos', S.designs); }
  else { localStorage.setItem('ajustes', JSON.stringify(S.cfg)); localStorage.setItem('disenos', JSON.stringify(S.designs)); }
}, 300); }

// ---------------- datos de cada etiqueta ----------------
const hoy = () => new Date().toLocaleDateString('es-SV', { day: '2-digit', month: '2-digit', year: 'numeric' });
function fill(tpl, it) {
  return String(tpl ?? '').replace(/\{(col:)?([^{}]+)\}/g, (m, col, k) => {
    if (col) return it.raw && it.raw[k] != null ? String(it.raw[k]) : '';
    switch (k) {
      case 'c': return it.c ?? ''; case 'd': return it.d ?? ''; case 'q': return it.q ?? ''; case 'loc': return it.loc ?? '';
      case 'sku': return it.sku ?? ''; case 'fecha': return hoy(); case 'hora': return new Date().toLocaleTimeString('es-SV', { hour: '2-digit', minute: '2-digit' });
      case 'n': return it.idx ?? ''; case 'total': return it.tot ?? ''; case 'by': return it.by ?? '';
      default: return m;
    }
  });
}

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
  const key = [bcid, text, e.ecl || '', e.cols || ''].join('\u0001');
  if (S.bcCache.has(key)) return S.bcCache.get(key);
  const cv = document.createElement('canvas');
  const o = { bcid, text, scale: 1, includetext: false, paddingwidth: 0, paddingheight: 0, backgroundcolor: 'FFFFFF' };
  if (!BC_2D.has(bcid)) o.height = 4;
  if ((bcid === 'qrcode' || bcid === 'gs1qrcode') && e.ecl) o.eclevel = e.ecl;
  if (bcid === 'pdf417' && e.cols) o.columns = +e.cols;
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
function render(d, it, c, opt = {}) {
  const dpm = c.dpi / 25.4, W = Math.round(c.w * dpm), H = Math.round(c.h * dpm);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'; g.strokeStyle = '#000'; g.imageSmoothingEnabled = false;
  g.save(); if (opt.dy) g.translate(0, Math.round(opt.dy * dpm));
  const warns = [];
  for (const e of d.els) {
    const x = Math.round(e.x * dpm), y = Math.round(e.y * dpm), w = Math.max(2, Math.round((e.w || 10) * dpm)), h = Math.max(1, Math.round((e.h || 3) * dpm));
    if (e.t === 'text') {
      const v = fill(e.txt, it); let px = Math.max(5, Math.round((e.pt || 10) / 72 * c.dpi)); const maxL = Math.max(1, e.lines || 1);
      const fnt = p => `${e.it ? 'italic ' : ''}${e.b ? 700 : 400} ${p}px ${e.font || 'Arial'}, Inter, sans-serif`;
      const wrap = p => { g.font = fnt(p); const out = []; for (const par of String(v).split(/\n/)) { let cur = ''; for (const word of par.split(/\s+/)) { if (!word) continue; const t = cur ? cur + ' ' + word : word; if (g.measureText(t).width <= w || !cur) cur = t; else { out.push(cur); cur = word; } } out.push(cur); } return out; };
      let L = wrap(px);
      if (e.fit) while (px > 6 && (L.length > maxL || L.some(l => g.measureText(l).width > w))) { px--; L = wrap(px); }
      L = L.slice(0, maxL); g.font = fnt(px); g.textBaseline = 'top'; g.textAlign = e.al === 'r' ? 'right' : e.al === 'c' ? 'center' : 'left';
      const lh = Math.round(px * (e.lh || 1.1)), tx = e.al === 'r' ? x + w : e.al === 'c' ? x + w / 2 : x, th = Math.max(px, L.length * lh);
      if (e.inv) { g.fillRect(x - 2, y - 2, w + 4, th + 4); g.fillStyle = '#fff'; }
      L.forEach((l, i) => g.fillText(l, tx, y + i * lh, w));
      g.fillStyle = '#000'; e._bb = [x, y, w, th];
    } else if (e.t === 'bar') {
      e._bb = [x, y, w, h]; const v = fill(e.txt, it); if (!v) continue;
      const r = barCanvas(e.bcid || 'code128', v, e);
      if (r.err) { warns.push(`${bcName(e.bcid)}: ${r.err}`); g.save(); g.setLineDash([6, 4]); g.lineWidth = 2; g.strokeRect(x + 1, y + 1, w - 2, h - 2); g.font = `${Math.max(12, Math.round(h / 6))}px Arial`; g.textBaseline = 'top'; g.fillText('No válido para ' + bcName(e.bcid), x + 6, y + 6, w - 12); g.restore(); continue; }
      const bc = r.cv, is2 = BC_2D.has(e.bcid);
      const hrH = e.hr && e.hr !== 'none' && !is2 ? Math.round((e.hrPt || 8) / 72 * c.dpi * 1.15) : 0;
      let f, dw, dh;
      if (is2) { f = +e.mod > 0 ? +e.mod : Math.max(1, Math.floor(Math.min(w / bc.width, h / bc.height))); dw = bc.width * f; dh = bc.height * f; }
      else { f = +e.mod > 0 ? +e.mod : Math.max(1, Math.floor(w / bc.width)); dw = bc.width * f; dh = Math.max(4, h - hrH); }
      if (dw > w + 1) warns.push(`${bcName(e.bcid)} no cabe en ${(e.w).toFixed(1)} mm: hazlo más ancho`);
      const bx = e.al === 'r' ? x + w - dw : e.al === 'l' ? x : x + Math.round((w - dw) / 2);
      const by = e.hr === 'above' ? y + hrH : y;
      g.drawImage(bc, 0, 0, bc.width, bc.height, bx, by, dw, dh);
      if (hrH) { g.font = `${Math.round((e.hrPt || 8) / 72 * c.dpi)}px Arial, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top'; g.fillText(v, bx + dw / 2, e.hr === 'above' ? y : y + dh + 1, w); }
    } else if (e.t === 'img') {
      e._bb = [x, y, w, h]; const bw = imgBW(e, w, h);
      if (bw) g.drawImage(bw, x + Math.round((w - bw.width) / 2), y + Math.round((h - bw.height) / 2));
      else if (opt.editor) { g.save(); g.setLineDash([5, 4]); g.strokeRect(x, y, w, h); g.restore(); }
    } else if (e.t === 'line') {
      const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm));
      if (e.vert) { g.fillRect(x, y, lw, h); e._bb = [x - 4, y, lw + 8, h]; } else { g.fillRect(x, y, w, lw); e._bb = [x, y - 4, w, lw + 8]; }
    } else if (e.t === 'box') {
      const lw = Math.max(1, Math.round((e.lw || 0.3) * dpm)); e._bb = [x, y, w, h];
      if (e.fillBox) g.fillRect(x, y, w, h); else { g.lineWidth = lw; if (e.rad) { const rr = Math.round(e.rad * dpm); g.beginPath(); g.roundRect(x + lw / 2, y + lw / 2, w - lw, h - lw, rr); g.stroke(); } else g.strokeRect(x + lw / 2, y + lw / 2, w - lw, h - lw); }
    }
  }
  g.restore();
  // Blanco y negro puro, igual que la impresora
  const id = g.getImageData(0, 0, W, H), px = id.data;
  for (let i = 0; i < px.length; i += 4) { const k = px[i] + px[i + 1] + px[i + 2] < 500 ? 0 : 255; px[i] = px[i + 1] = px[i + 2] = k; px[i + 3] = 255; }
  g.putImageData(id, 0, 0);
  cv._warns = warns; return cv;
}
function toGF(cv) {
  const W = cv.width, H = cv.height, d = cv.getContext('2d').getImageData(0, 0, W, H).data, bpr = Math.ceil(W / 8);
  const parts = new Array(H);
  for (let y = 0; y < H; y++) { let s = ''; for (let b = 0; b < bpr; b++) { let v = 0; for (let i = 0; i < 8; i++) { const x = b * 8 + i; if (x < W && d[(y * W + x) * 4] === 0) v |= 128 >> i; } s += (v < 16 ? '0' : '') + v.toString(16).toUpperCase(); } parts[y] = s; }
  return `^GFA,${bpr * H},${bpr * H},${bpr},${parts.join('')}`;
}

// ---------------- diseños fijos de “etiqueta suelta” ----------------
function quickDesign(kind, c, img) {
  const W = c.w, H = c.h, m = 1;
  if (kind === '__txt') return { els: [{ t: 'text', txt: '{c}', x: m, y: m, w: W - 2 * m, pt: 40, b: 1, al: 'c', lines: 3, fit: 1 }] };
  if (kind === '__qr') return { els: [{ t: 'bar', bcid: 'qrcode', txt: '{c}', x: m, y: m, w: W - 2 * m, h: H - 2 * m, al: 'c' }] };
  if (kind === '__qrt') return { els: [{ t: 'bar', bcid: 'qrcode', txt: '{c}', x: m, y: m, w: H - 2 * m, h: H - 2 * m, al: 'l' }, { t: 'text', txt: '{c}', x: H, y: m, w: W - H - m, pt: 14, b: 1, al: 'l', lines: 4, fit: 1 }] };
  if (kind === '__bar') return { els: [{ t: 'text', txt: '{c}', x: m, y: 1.5, w: W - 2 * m, pt: 12, al: 'c', lines: 1, fit: 1 }, { t: 'bar', bcid: 'code128', txt: '{c}', x: m, y: 7, w: W - 2 * m, h: H - 9, al: 'c' }] };
  if (kind === '__test') return window.__test;
  if (kind === '__img') return { els: [{ t: 'img', src: img || '', x: m, y: m, w: W - 2 * m, h: H - 2 * m, dith: 1, th: 140 }] };
  return null;
}
function designFor(it) {
  if (it.qd) return quickDesign(it.qd, S.cfg, it.img);
  return S.designs.find(d => d.id === S.cfg.dis) || S.designs[0];
}

// ---------------- armar el ZPL ----------------
function labelsList() {
  const out = []; for (const it of S.items) { if (!it.sel || it.hidden) continue; const n = Math.max(0, Math.round(+it.n || 0)); for (let i = 0; i < n; i++) out.push(it); }
  return out.map((it, i) => ({ ...it, idx: i + 1, tot: out.length }));
}
function rowsOf(list, c) {
  const a = Math.max(1, +c.across || 1), rows = [];
  for (let i = 0; i < list.length; i += a) { const r = list.slice(i, i + a); if (c.fill) while (r.length < a && r.length) r.push(r[r.length - 1]); rows.push(r); }
  return rows;
}
function zplRow(row, c) {
  const dpm = c.dpi / 25.4, PW = Math.round((c.head || 104) * dpm), LL = Math.round(c.h * dpm);
  // El corrimiento vertical va con ^LT (mueve toda la etiqueta sin recortar el dibujo)
  const LT = clamp(Math.round((+c.dy || 0) * dpm), -120, 120);
  let z = `^XA^PW${PW}^LL${LL}^LH0,0^LT${LT}^MD${clamp(Math.round(+c.md || 0), -30, 30)}^PR${clamp(Math.round(+c.pr || 4), 2, 14)}`;
  row.forEach((it, i) => { const ox = Math.max(0, Math.round(((+c.ml || 0) + i * ((+c.w) + (+c.gap || 0)) + (+c.dx || 0)) * dpm));
    const cv = render(designFor(it), it, c); z += `^FO${ox},0${toGF(cv)}^FS`; });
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
  if (!X) { console.log(data.slice(0, 200)); return 'OK'; }
  if (c.con === 'red') return X.imprimirRed(c.ip, c.port, data, false);
  if (!c.name) throw new Error('Elige la impresora en la pestaña Impresora');
  return X.imprimirUsb(c.name, data);
}

async function printList(list, { onDone } = {}) {
  const c = S.cfg; if (!list.length) return msg('No hay etiquetas seleccionadas.', 'bad');
  if (c.con === 'usb' && !c.name && X) { showTab('impresora'); return msg('Primero elige la impresora (pestaña Impresora).', 'bad'); }
  await Promise.all([...new Set(list.map(designFor))].map(preloadImgs));
  const rows = rowsOf(list, c), batch = c.con === 'driver' ? 20 : 60;
  const prog = $('prog'), bar = prog.firstElementChild; prog.classList.remove('hide'); S.stop = false;
  const btn = $('goPrint'); btn.textContent = 'Detener'; btn.onclick = () => { S.stop = true; };
  let sent = 0;
  try {
    for (let i = 0; i < rows.length; i += batch) {
      if (S.stop) { msg(`Detenido: se enviaron ${sent} de ${rows.length} filas.`, 'bad'); return; }
      const part = rows.slice(i, i + batch);
      if (c.con === 'driver') { const pages = part.map(r => rowImage(r, c).toDataURL('image/png')); const wmm = (+c.ml || 0) + c.across * c.w + (c.across - 1) * (c.gap || 0); await X.imprimirDriver(c.name, pages, wmm, c.h); }
      else await send(part.map(r => zplRow(r, c)).join(''));
      sent += part.length; bar.style.width = Math.round(sent / rows.length * 100) + '%';
      msg(`Imprimiendo… ${sent} de ${rows.length} filas`);
      await new Promise(r => setTimeout(r, 30));
    }
    msg(`✓ Enviadas ${list.length} etiquetas (${rows.length} filas) a la impresora.`, 'ok');
    if (onDone) await onDone();
  } catch (e) { msg('No se pudo imprimir: ' + (e.message || e), 'bad'); }
  finally { setTimeout(() => prog.classList.add('hide'), 1200); bar.style.width = '0'; btn.textContent = 'Imprimir'; btn.onclick = doPrint; refreshTotals(); }
}
async function doPrint() {
  const list = labelsList();
  if (list.length > 300 && !(await ask(`Se van a imprimir ${list.length} etiquetas (${rowsOf(list, S.cfg).length} filas). ¿Continuar?`))) return;
  const fromApp = S.src === 'app' && S.cfg.fbMark;
  await printList(list, { onDone: fromApp ? markPrinted : null });
}

// ---------------- vista previa ----------------
let prevT;
function refreshTotals() {
  const list = labelsList(), rows = rowsOf(list, S.cfg);
  $('totN').textContent = list.length.toLocaleString('es'); $('totF').textContent = rows.length.toLocaleString('es');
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
function renderTable() {
  const q = $('fq').value.trim().toUpperCase(), aset = areaSet();
  let vis = 0;
  for (const it of S.items) { it.hidden = (aset && !aset(it.loc)) || (q && !(`${it.c} ${it.d} ${it.loc} ${it.sku || ''}`.toUpperCase().includes(q))); if (!it.hidden) vis++; }
  const rows = S.items.filter(it => !it.hidden).slice(0, 3000);
  $('tbl').tBodies[0].innerHTML = rows.map(it => `<tr data-i="${it._i}" class="${it.sel ? '' : 'off'}"><td><input type="checkbox" ${it.sel ? 'checked' : ''} aria-label="Imprimir ${esc(it.c)}"></td>
    <td><code>${esc(it.c)}</code>${it.alt ? `<span class="alt">${esc(it.alt)}</span>` : ''}</td><td>${esc(it.d || '')}</td><td>${esc(it.loc || '')}</td><td>${esc(it.q ?? '')}</td>
    <td><input type="number" min="0" max="999" value="${it.n}" aria-label="Etiquetas de ${esc(it.c)}"></td></tr>`).join('') || `<tr><td colspan="6" class="muted" style="padding:24px;text-align:center">${S.items.length ? 'Nada con ese filtro.' : 'Aún no hay etiquetas: carga un Excel, escribe códigos o trae los registros de la app.'}</td></tr>`;
  const sel = S.items.filter(i => i.sel && !i.hidden).length;
  $('tblInfo').textContent = S.items.length ? `${vis.toLocaleString('es')} de ${S.items.length.toLocaleString('es')} filas · ${sel.toLocaleString('es')} seleccionadas${rows.length < vis ? ' · se muestran las primeras 3,000 (usa el filtro)' : ''}` : '';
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
function setItems(list) {
  const pf = S.cfg.porFila;
  S.items = list.map((it, i) => ({ sel: true, ...it, _i: i, n: it.n ?? (pf === 'q' ? Math.max(1, Math.round(+it.q || 1)) : 1) }));
  areaList();
  renderTable();
}
$('tbl').addEventListener('input', e => { const tr = e.target.closest('tr[data-i]'); if (!tr) return; const it = S.items[+tr.dataset.i];
  if (e.target.type === 'checkbox') { it.sel = e.target.checked; tr.classList.toggle('off', !it.sel); } else it.n = Math.max(0, +e.target.value || 0);
  const sel = S.items.filter(i => i.sel && !i.hidden).length; $('tblInfo').textContent = $('tblInfo').textContent.replace(/[\d.,]+ seleccionadas/, sel.toLocaleString('es') + ' seleccionadas'); refreshTotals(); });
$('fq').oninput = renderTable;
let faT; $('fArea').oninput = () => { clearTimeout(faT); faT = setTimeout(() => { renderTable(); areaList(); }, 250); };
$('apList').onchange = () => { const on = [...$('apList').querySelectorAll('input:checked')].map(x => x.value), all = $('apList').querySelectorAll('input').length; $('fArea').value = on.length === all ? '' : areaText(on); renderTable(); };
$('apAll').onclick = () => { $('fArea').value = ''; renderTable(); areaList(); };
$('apNone').onclick = () => { $('fArea').value = '-'; $('apList').querySelectorAll('input').forEach(x => x.checked = false); renderTable(); };
document.addEventListener('click', e => { const d = document.querySelector('.apick'); if (d && d.open && !d.contains(e.target)) d.open = false; });
$('fSel').onchange = () => { const v = $('fSel').checked; S.items.forEach(i => { if (!i.hidden) i.sel = v; }); renderTable(); };
$('porFila').onchange = () => { S.cfg.porFila = $('porFila').value; save(); S.items.forEach(it => { it.n = S.cfg.porFila === 'q' ? Math.max(1, Math.round(+it.q || 1)) : 1; }); renderTable(); };

// ---------------- fuente: Excel ----------------
const HDR = { c: /^(barcode|codigo|código|code|cod|c[oó]digo de barras|part ?no|n[uú]mero de parte)$/i, c2: /^(sku|codigo sistema|item|articulo|artículo)$/i, d: /^(descripcion|descripción|description|desc|nombre)$/i, q: /^(cantidad|qty|cant|existencia|conteo|unidades)$/i, l: /^(area|área|ubicacion|ubicación|location|loc|bodega)$/i };
function loadXls(buf, name) {
  try {
    const wb = XLSX.read(buf, { type: 'array', raw: true, cellDates: false });
    const ws = wb.Sheets[wb.SheetNames[0]]; const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    let h = 0; for (let i = 0; i < Math.min(15, rows.length); i++) if (rows[i].filter(v => String(v).trim()).length >= 2) { h = i; break; }
    const head = rows[h].map((v, i) => String(v).trim() || `Columna ${i + 1}`), data = rows.slice(h + 1).filter(r => r.some(v => String(v).trim()));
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
    S.xls = { name, head, data };
    const opt = (sel, allowNone) => (allowNone ? '<option value="-1">— ninguna —</option>' : '') + head.map((x, i) => `<option value="${i}">${esc(x)}</option>`).join('');
    const pick = re => head.findIndex(x => re.test(x));
    $('mC').innerHTML = opt(false); $('mC2').innerHTML = opt(true); $('mD').innerHTML = opt(true); $('mQ').innerHTML = opt(true); $('mL').innerHTML = opt(true);
    const c = pick(HDR.c), c2 = pick(HDR.c2);
    $('mC').value = c >= 0 ? c : (c2 >= 0 ? c2 : 0); $('mC2').value = c >= 0 && c2 >= 0 ? c2 : -1;
    $('mD').value = pick(HDR.d); $('mQ').value = pick(HDR.q); $('mL').value = pick(HDR.l);
    $('xlsMap').classList.remove('hide'); $('xlsName').textContent = `${name} · ${data.length.toLocaleString('es')} filas${/\.pdf$/i.test(name) ? ' (del PDF)' : ''}`;
    buildXls();
  } catch (e) { msg('No se pudo leer el Excel: ' + e.message, 'bad'); }
}
function buildXls() {
  if (!S.xls) return; const { head, data } = S.xls, ix = id => +$(id).value;
  const c = ix('mC'), c2 = ix('mC2'), d = ix('mD'), q = ix('mQ'), l = ix('mL');
  const list = []; S.base = new Map([...S.base].filter(([, v]) => v._src !== 'xls'));
  for (const r of data) {
    const a = String(r[c] ?? '').trim(), b = c2 >= 0 ? String(r[c2] ?? '').trim() : '';
    let code = a, alt = '';
    // El “barcode” es lo que se leyó o escribió; si no corresponde al código del sistema (SKU), se imprime el del sistema
    if (b && (!a || K(a) !== K(b))) { code = b; alt = a ? `leído: ${a}` : ''; }
    if (!code) continue;
    const raw = {}; head.forEach((hh, i) => raw[hh] = r[i]);
    const it = { c: code, sku: b, d: d >= 0 ? String(r[d] ?? '').trim() : '', q: q >= 0 ? String(r[q] ?? '').trim() : '', loc: l >= 0 ? String(r[l] ?? '').trim() : '', alt, raw };
    if (!it.d) { const bb = S.base.get(K(code)); if (bb) it.d = bb.d; }
    list.push(it); if (it.d) S.base.set(K(code), { c: code, d: it.d, _src: 'xls' });
  }
  setItems(list);
  const alts = list.filter(i => i.alt).length;
  msg(`${list.length.toLocaleString('es')} filas listas${alts ? ` · ${alts} usan el código del sistema porque el leído no coincidía` : ''}.`, 'ok');
}
['mC', 'mC2', 'mD', 'mQ', 'mL'].forEach(id => $(id).onchange = buildXls);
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
const invPath = (p = '') => (S.cfg.team ? `equipos/${S.cfg.team.trim()}/inventarios` : 'inventarios') + p;
async function fbConnect() {
  const st = $('fbSt'); st.textContent = 'Conectando…';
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
    if (S.app.invs.length) { S.app.inv = S.app.invs[0].id; await appLoad(); }
  } catch (e) { st.textContent = 'No se pudo conectar: ' + (e.message || e); st.style.color = 'var(--bad)'; }
}
async function appBase(id) {
  if (!S.cfg.fbBase || S.app.baseFor === id) return; const meta = S.app.invs.find(i => i.id === id); if (!meta || !meta.chunks) return;
  msg('Cargando la base del inventario para las descripciones…');
  try { for (let n = 0; n < meta.chunks; n++) { const s = await S.app.db.doc(invPath(`/${id}/chunks/c${String(n).padStart(4, '0')}`)).get(); if (!s.exists) continue; for (const [c, d, q] of dec(s.data()).r) S.base.set(K(c), { c, d, q }); }
    S.app.baseFor = id; msg(`Base cargada: ${S.base.size.toLocaleString('es')} códigos.`, 'ok'); } catch (e) { msg('No se pudo cargar la base: ' + e.message, 'bad'); }
}
async function appLoad() {
  if (!S.app.db) return msg('Primero conecta en “Conexión con la app”.', 'bad');
  const id = $('aInv').value || S.app.inv; if (!id) return; S.app.inv = id;
  msg('Trayendo registros…');
  try {
    const snap = await S.app.db.collection(invPath(`/${id}/reg`)).get();
    S.app.reg = snap.docs.map(d => ({ _id: d.id, ...dec(d.data()) })).filter(r => r.st !== 'nc');
    const day = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
    const days = [...new Set(S.app.reg.map(r => day(r.t || 0)))].sort().reverse(), whos = [...new Set(S.app.reg.map(r => r.by || 'Sin nombre'))].sort();
    const dv = $('aDay').value, wv = $('aWho').value;
    $('aDay').innerHTML = '<option value="">Todos</option>' + days.map(d => `<option ${d === dv ? 'selected' : ''}>${d}</option>`).join('');
    $('aWho').innerHTML = '<option value="">Todos</option>' + whos.map(w => `<option ${w === wv ? 'selected' : ''}>${esc(w)}</option>`).join('');
    appFilter(); appBase(id);
  } catch (e) { msg('No se pudieron traer los registros: ' + e.message, 'bad'); }
}
function appFilter() {
  const day = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const dv = $('aDay').value, wv = $('aWho').value, ni = $('aNoImp').checked;
  const list = S.app.reg.filter(r => (!dv || day(r.t || 0) === dv) && (!wv || (r.by || 'Sin nombre') === wv) && (!ni || !r.imp)).sort((a, b) => (b.t || 0) - (a.t || 0))
    .map(r => ({ c: r.c, d: r.d, loc: r.loc, q: r.q ?? '', by: r.by, n: Math.max(1, +r.n || 1), _reg: r._id }));
  setItems(list); msg(`${list.length} registros${ni ? ' sin imprimir' : ''}.`, 'ok');
}
async function markPrinted() {
  const ids = [...new Set(S.items.filter(i => i.sel && !i.hidden && i._reg).map(i => i._reg))]; if (!ids.length || !S.app.db) return;
  let ok = 0; for (const id of ids) { try { await S.app.db.doc(invPath(`/${S.app.inv}/reg/${id}`)).update({ imp: true, impT: Date.now() }); ok++; } catch (e) { } }
  msg(`✓ Impresas y marcadas en la app (${ok}).`, 'ok'); const r = S.app.reg; ids.forEach(id => { const x = r.find(y => y._id === id); if (x) x.imp = true; }); if ($('aNoImp').checked) appFilter();
}
$('aLoad').onclick = appLoad; $('aInv').onchange = appLoad; $('aDay').onchange = appFilter; $('aWho').onchange = appFilter; $('aNoImp').onchange = appFilter;
$('fbGo').onclick = () => { S.cfg.team = $('fbTeam').value.trim(); S.cfg.fbCfg = $('fbCfg').value; save(); fbConnect(); };
$('fbMark').onchange = () => { S.cfg.fbMark = $('fbMark').checked; save(); }; $('fbBase').onchange = () => { S.cfg.fbBase = $('fbBase').checked; save(); };

// ---------------- pestañas y fuentes ----------------
function showTab(t) { document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); document.querySelectorAll('main.tab').forEach(m => m.classList.toggle('hide', m.id !== 't-' + t));
  if (t === 'diseno') dDraw(); if (t === 'imprimir') { fillDesignSel(); refreshTotals(); } }
document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));
function setSrc(s) { S.src = s; document.querySelectorAll('.srcs button').forEach(b => b.classList.toggle('on', b.dataset.src === s)); document.querySelectorAll('.card.src').forEach(c => c.classList.toggle('hide', c.id !== 's-' + s));
  if (s === 'excel') S.xls ? buildXls() : setItems([]); if (s === 'manual') buildManual(); if (s === 'suelta') buildSuelta(); if (s === 'app') S.app.reg.length ? appFilter() : (S.app.db ? appLoad() : (setItems([]), msg('Conecta con la app en la pestaña “Conexión con la app”.'))); }
document.querySelectorAll('.srcs button').forEach(b => b.onclick = () => setSrc(b.dataset.src));
function fillDesignSel() { const o = S.designs.map(d => `<option value="${esc(d.id)}">${esc(d.name)}</option>`).join(''); $('pDis').innerHTML = o; $('pDis').value = S.cfg.dis; $('dSel').innerHTML = o; $('dSel').value = S.edit; }
$('pDis').onchange = () => { S.cfg.dis = $('pDis').value; S.edit = S.cfg.dis; save(); refreshTotals(); };
$('goPrint').onclick = doPrint;
$('goTest').onclick = () => { const l = labelsList(); if (l.length) printList([l[0]]); };
$('goZpl').onclick = () => { const l = labelsList(); if (!l.length) return; const z = zplRow(rowsOf(l, S.cfg)[0], S.cfg); $('zplTxt').value = z.length > 20000 ? z.slice(0, 20000) + '\n… (' + z.length.toLocaleString('es') + ' caracteres)' : z; $('zplDlg').showModal(); };
$('zplCopy').onclick = () => navigator.clipboard.writeText($('zplTxt').value);

// ---------------- impresora ----------------
function cfgToUI() { const c = S.cfg;
  document.querySelectorAll('input[name=con]').forEach(r => r.checked = r.value === c.con);
  $('pIp').value = c.ip; $('pPort').value = c.port; $('eW').value = c.w; $('eH').value = c.h; $('eA').value = c.across; $('eG').value = c.gap; $('eML').value = c.ml; $('eHead').value = c.head;
  $('eDpi').value = c.dpi; $('eDx').value = c.dx; $('eDy').value = c.dy; $('eMD').value = c.md; $('ePR').value = c.pr; $('eFill').checked = !!c.fill; $('porFila').value = c.porFila;
  $('fbTeam').value = c.team || ''; $('fbCfg').value = c.fbCfg || ''; $('fbMark').checked = c.fbMark !== false; $('fbBase').checked = c.fbBase !== false;
  conUI(); chip(); }
function conUI() { const c = S.cfg.con; $('cUsb').classList.toggle('hide', c === 'red'); $('cRed').classList.toggle('hide', c !== 'red');
  $('cHelp').textContent = c === 'usb' ? 'USB: los comandos ZPL van directo a la cola de Windows (modo RAW), sin pasar por LabelMatrix. Elige la Honeywell de la lista.' : c === 'red' ? 'Red: se conecta a la impresora por su IP en el puerto 9100.' : 'Driver: cada fila se manda como imagen al driver de Windows. Úsalo solo si el modo USB no imprime; configura en el driver el tamaño de la página igual al de la fila.'; }
function chip() { const c = S.cfg; $('prnChip').textContent = c.con === 'red' ? `Red · ${c.ip}` : (c.name ? (c.con === 'driver' ? 'Driver · ' : 'USB · ') + c.name : 'Sin impresora elegida'); }
async function loadPrinters() {
  if (!X) { $('pName').innerHTML = '<option>(solo en Windows)</option>'; return; }
  $('pName').innerHTML = '<option>Buscando…</option>';
  try { const ps = await X.impresoras(); const pick = S.cfg.name || (ps.find(p => /honeywell|intermec|pc42|zebra|zdesigner/i.test(p.nombre + p.driver)) || {}).nombre || '';
    $('pName').innerHTML = '<option value="">— elige —</option>' + ps.map(p => `<option value="${esc(p.nombre)}" ${p.nombre === pick ? 'selected' : ''}>${esc(p.nombre)} · ${esc(p.puerto || '')}</option>`).join('');
    if (pick && !S.cfg.name) { S.cfg.name = pick; save(); chip(); }
  } catch (e) { $('pName').innerHTML = '<option value="">No se pudo leer la lista</option>'; msg('No se pudo leer la lista de impresoras: ' + e.message, 'bad'); }
}
document.querySelectorAll('input[name=con]').forEach(r => r.onchange = () => { S.cfg.con = r.value; save(); conUI(); chip(); });
$('pName').onchange = () => { S.cfg.name = $('pName').value; save(); chip(); };
$('pRef').onclick = loadPrinters;
const num = (id, k) => $(id).oninput = () => { const v = parseFloat($(id).value); if (!isNaN(v)) { S.cfg[k] = v; save(); S.bcCache.clear(); refreshTotals(); } };
[['eW', 'w'], ['eH', 'h'], ['eA', 'across'], ['eG', 'gap'], ['eML', 'ml'], ['eHead', 'head'], ['eDx', 'dx'], ['eDy', 'dy'], ['eMD', 'md'], ['ePR', 'pr']].forEach(([a, b]) => num(a, b));
$('eDpi').onchange = () => { S.cfg.dpi = +$('eDpi').value; save(); refreshTotals(); };
$('eFill').onchange = () => { S.cfg.fill = $('eFill').checked; save(); refreshTotals(); };
$('pIp').oninput = () => { S.cfg.ip = $('pIp').value.trim(); save(); chip(); }; $('pPort').oninput = () => { S.cfg.port = +$('pPort').value || 9100; save(); };
$('eLM').onclick = () => { Object.assign(S.cfg, LM); save(); cfgToUI(); msg('Medidas de LabelMatrix puestas: 50.01 × 25.02 mm, 2 por fila.', 'ok'); };
$('eTest').onclick = () => { const c = S.cfg, test = { id: '__t', els: [{ t: 'box', x: 0.3, y: 0.3, w: c.w - 0.6, h: c.h - 0.6, lw: 0.3 }, { t: 'line', x: c.w / 2, y: 0.3, h: c.h - 0.6, lw: 0.2, vert: 1 }, { t: 'line', x: 0.3, y: c.h / 2, w: c.w - 0.6, lw: 0.2 }, { t: 'text', txt: 'PRUEBA {n}', x: 1, y: 1.5, w: c.w - 2, pt: 9, b: 1, al: 'c' }, { t: 'text', txt: `${c.w}×${c.h} mm · dx ${c.dx} · dy ${c.dy}`, x: 1, y: c.h - 5, w: c.w - 2, pt: 6, al: 'c' }] };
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
  if (!S.zoomSet) { const st = document.querySelector('.stage'); const fit = Math.max(3, Math.floor(Math.min((((st && st.clientWidth) || 800) - 60) / c.w, (window.innerHeight * 0.42) / c.h))); $('dZoom').max = Math.max(12, Math.ceil(fit)); $('dZoom').value = Math.max(3, Math.min(fit, 18)); }
  dK = +$('dZoom').value; document.querySelector('#t-diseno .canvasbox p').textContent = `Arrastra para mover · Esquina azul para cambiar tamaño · Flechas mueven 0.5 mm (Mayús: 2 mm) · Supr quita · Ctrl+D duplica. Lo que ves es lo que sale: blanco y negro a ${c.dpi} dpi, ${c.w} × ${c.h} mm.`; const W = Math.round(c.w * dK), H = Math.round(c.h * dK); const dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr; cv.style.width = W + 'px'; cv.style.height = H + 'px';
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.imageSmoothingEnabled = false; g.drawImage(lab, 0, 0, W, H);
  if ($('dGrid').checked) { g.strokeStyle = '#3b82f622'; g.lineWidth = 1; g.beginPath(); for (let x = 0; x <= c.w; x++) { g.moveTo(x * dK + .5, 0); g.lineTo(x * dK + .5, H); } for (let y = 0; y <= c.h; y++) { g.moveTo(0, y * dK + .5); g.lineTo(W, y * dK + .5); } g.stroke();
    g.strokeStyle = '#3b82f655'; g.beginPath(); for (let x = 0; x <= c.w; x += 5) { g.moveTo(x * dK + .5, 0); g.lineTo(x * dK + .5, H); } for (let y = 0; y <= c.h; y += 5) { g.moveTo(0, y * dK + .5); g.lineTo(W, y * dK + .5); } g.stroke(); }
  d.els.forEach((e, i) => { if (!e._bb) return; const [x, y, w, h] = e._bb.map(v => v / dpm * dK);
    if (i === S.sel) { g.strokeStyle = '#1d4ed8'; g.lineWidth = 2; g.setLineDash([6, 4]); g.strokeRect(x, y, w, h); g.setLineDash([]); g.fillStyle = '#1d4ed8'; g.fillRect(x + w - 6, y + h - 6, 12, 12); }
    else { g.strokeStyle = '#94a3b855'; g.lineWidth = 1; g.strokeRect(x + .5, y + .5, w, h); } });
  dLayers(); dProps(); const w = lab._warns || []; if (w.length) msg('⚠ ' + w[0], 'bad');
}
function elName(e) { return e.t === 'text' ? (e.txt === '{c}' ? 'Código' : e.txt === '{d}' ? 'Descripción' : e.txt === '{loc}' ? 'Ubicación' : e.txt === '{q}' ? 'Cantidad' : e.txt === '{fecha}' ? 'Fecha' : 'Texto') : e.t === 'bar' ? bcName(e.bcid) : e.t === 'img' ? 'Imagen' : e.t === 'line' ? 'Línea' : 'Recuadro'; }
function dLayers() { const d = cur(); $('dLayers').innerHTML = `<b>Elementos</b><div class="layers">${d.els.map((e, i) => `<button type="button" data-l="${i}" class="${i === S.sel ? 'on' : ''}">${esc(elName(e))}<span>${esc(e.t === 'text' || e.t === 'bar' ? e.txt : '')}</span></button>`).join('') || '<span class="muted small">Sin elementos: agrega uno abajo.</span>'}</div>`; }
$('dLayers').onclick = e => { const b = e.target.closest('[data-l]'); if (b) { S.sel = +b.dataset.l; dDraw(); } };
const FIELDS = [['{c}', 'Código'], ['{d}', 'Descripción'], ['{loc}', 'Ubicación / Área'], ['{q}', 'Cantidad'], ['{sku}', 'SKU'], ['{fecha}', 'Fecha'], ['{hora}', 'Hora'], ['{by}', 'Quién'], ['{n}', 'Número de etiqueta'], ['{total}', 'Total']];
function dProps() {
  const d = cur(), e = d.els[S.sel], P = $('dProps');
  if (!e) { P.innerHTML = `<b>Propiedades</b><p class="muted small">Toca un elemento en la etiqueta o en la lista para cambiarlo.</p><p class="muted small">Campos que puedes usar en textos, barras y QR: ${FIELDS.map(f => `<code>${f[0]}</code> ${f[1]}`).join(' · ')}${S.xls ? ` · y cualquier columna del Excel: ${S.xls.head.slice(0, 8).map(h => `<code>{col:${esc(h)}}</code>`).join(' ')}` : ''}</p>`; return; }
  const n = (k, lab, step = 0.5, min = 0, max = 999) => `<label>${lab}<input type="number" data-k="${k}" step="${step}" min="${min}" max="${max}" value="${e[k] ?? ''}"></label>`;
  const ck = (k, lab) => `<label class="chk"><input type="checkbox" data-k="${k}" ${e[k] ? 'checked' : ''}> ${lab}</label>`;
  const al = `<label>Alinear<select data-k="al">${[['l', 'Izquierda'], ['c', 'Centro'], ['r', 'Derecha']].map(([v, t]) => `<option value="${v}" ${(e.al || 'l') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
  const content = `<label class="full">Contenido<input data-k="txt" value="${esc(e.txt ?? '')}"></label><div class="full row wrap">${FIELDS.slice(0, 6).map(f => `<button type="button" data-ins="${f[0]}" style="min-height:28px;padding:2px 8px;font-size:12px">${f[1]}</button>`).join('')}</div>`;
  let h = `<b>${esc(elName(e))}</b><div class="props">`;
  if (e.t === 'text') h += content + n('pt', 'Tamaño (pt)', 1, 4, 120) + n('lines', 'Líneas', 1, 1, 10) + al + `<label>Letra<select data-k="font">${['Arial', 'Arial Narrow', 'Calibri', 'Consolas', 'Courier New', 'Impact', 'Tahoma', 'Times New Roman', 'Verdana'].map(f => `<option ${(e.font || 'Arial') === f ? 'selected' : ''}>${f}</option>`).join('')}</select></label>` + ck('b', 'Negrita') + ck('it', 'Cursiva') + ck('fit', 'Achicar si no cabe') + ck('inv', 'Blanco sobre negro');
  if (e.t === 'bar') h += `<label class="full">Tipo de código<select data-k="bcid">${BC_TYPES.map(([v, t]) => `<option value="${v}" ${e.bcid === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` + content + n('h', 'Alto (mm)') + n('mod', 'Grosor de barra (puntos, 0 = auto)', 1, 0, 20) + al
    + (BC_2D.has(e.bcid) ? (e.bcid.includes('qr') ? `<label>Corrección de errores<select data-k="ecl">${['L', 'M', 'Q', 'H'].map(v => `<option ${(e.ecl || 'M') === v ? 'selected' : ''}>${v}</option>`).join('')}</select></label>` : '') : `<label>Texto legible<select data-k="hr">${[['none', 'No'], ['below', 'Abajo'], ['above', 'Arriba']].map(([v, t]) => `<option value="${v}" ${(e.hr || 'none') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>` + n('hrPt', 'Tamaño texto (pt)', 1, 4, 30));
  if (e.t === 'img') h += n('h', 'Alto (mm)') + n('th', 'Contraste (40–220)', 5, 40, 220) + ck('dith', 'Foto (tramado)') + ck('inv', 'Invertir') + `<button type="button" class="full" id="dImgRep">Cambiar imagen…</button>`;
  if (e.t === 'line') h += n('lw', 'Grosor (mm)', 0.1, 0.1, 10) + ck('vert', 'Vertical') + (e.vert ? n('h', 'Largo (mm)') : '');
  if (e.t === 'box') h += n('h', 'Alto (mm)') + n('lw', 'Grosor (mm)', 0.1, 0.1, 10) + n('rad', 'Esquinas redondas (mm)', 0.5, 0, 10) + ck('fillBox', 'Relleno negro');
  h += n('x', 'X (mm)', 0.1, -50, 300) + n('y', 'Y (mm)', 0.1, -50, 300) + (e.t === 'line' && e.vert ? '' : n('w', 'Ancho (mm)', 0.5, 1, 300));
  h += `</div><div class="row"><button type="button" data-act="up">Subir</button><button type="button" data-act="down">Bajar</button><button type="button" data-act="dup">Duplicar</button><button type="button" data-act="del">Quitar</button></div>`;
  P.innerHTML = h;
}
$('dProps').addEventListener('input', ev => { const t = ev.target, k = t.dataset.k; if (!k) return; const e = cur().els[S.sel]; if (!e) return;
  e[k] = t.type === 'checkbox' ? (t.checked ? 1 : 0) : t.type === 'number' ? (t.value === '' ? null : +t.value) : t.value;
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
  d.els.push(e); S.sel = d.els.length - 1; save(); dDraw(); };
$('dImg').onchange = ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; const rd = new FileReader(); rd.onload = async () => { const src = await shrinkImg(rd.result); await loadImg(src); const d = cur();
  if (S.imgReplace >= 0 && d.els[S.imgReplace]) d.els[S.imgReplace].src = src; else { d.els.push({ t: 'img', src, x: 1, y: 1, w: 15, h: 12, th: 140, dith: 0 }); S.sel = d.els.length - 1; }
  save(); dDraw(); }; rd.readAsDataURL(f); };
// arrastrar y cambiar tamaño
(() => { const cv = $('dCv'); let drag = null;
  const pt = ev => { const r = cv.getBoundingClientRect(); return [(ev.clientX - r.left) / dK, (ev.clientY - r.top) / dK]; };
  const bbMm = e => { const dpm = S.cfg.dpi / 25.4; return e._bb ? e._bb.map(v => v / dpm) : null; };
  cv.addEventListener('pointerdown', ev => { cv.focus(); const [mx, my] = pt(ev), d = cur(); let hit = -1, mode = 'move';
    const s = d.els[S.sel], sb = s && bbMm(s); if (sb && Math.abs(mx - (sb[0] + sb[2])) < 8 / dK && Math.abs(my - (sb[1] + sb[3])) < 8 / dK) { hit = S.sel; mode = 'size'; }
    if (hit < 0) for (let i = d.els.length - 1; i >= 0; i--) { const b = bbMm(d.els[i]); if (b && mx >= b[0] - .5 && mx <= b[0] + b[2] + .5 && my >= b[1] - .5 && my <= b[1] + b[3] + .5) { hit = i; break; } }
    S.sel = hit; if (hit >= 0) { const e = d.els[hit]; drag = { mx, my, x: e.x, y: e.y, w: e.w || 10, h: e.h || 3, pt: e.pt, mode }; cv.setPointerCapture(ev.pointerId); } dDraw(); });
  cv.addEventListener('pointermove', ev => { const [mx, my] = pt(ev), d = cur(), e = d.els[S.sel];
    if (!drag) { const sb = e && bbMm(e); cv.style.cursor = sb && Math.abs(mx - (sb[0] + sb[2])) < 8 / dK && Math.abs(my - (sb[1] + sb[3])) < 8 / dK ? 'nwse-resize' : 'default'; return; }
    if (!e) return; const r = v => Math.round(v * 10) / 10, dx = mx - drag.mx, dy = my - drag.my;
    if (drag.mode === 'move') { e.x = r(drag.x + dx); e.y = r(drag.y + dy); }
    else { e.w = Math.max(1, r(drag.w + dx)); if (e.t === 'text') { if (drag.pt) e.pt = Math.max(4, Math.round(drag.pt * Math.max(.2, (drag.h + dy) / drag.h))); } else { e.h = Math.max(1, r(drag.h + dy)); if (e.t === 'bar' && BC_2D.has(e.bcid) && ev.shiftKey === false) e.w = e.h = Math.max(e.w, e.h); } }
    dDraw(); });
  const end = () => { if (drag) { drag = null; save(); } }; cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);
  cv.addEventListener('keydown', ev => { const d = cur(), e = d.els[S.sel]; if (!e) return; const st = ev.shiftKey ? 2 : 0.5;
    const mv = { ArrowLeft: [-st, 0], ArrowRight: [st, 0], ArrowUp: [0, -st], ArrowDown: [0, st] }[ev.key];
    if (mv) { e.x = Math.round((e.x + mv[0]) * 10) / 10; e.y = Math.round((e.y + mv[1]) * 10) / 10; ev.preventDefault(); save(); dDraw(); }
    if (ev.key === 'Delete') { d.els.splice(S.sel, 1); S.sel = -1; save(); dDraw(); }
    if (ev.key.toLowerCase() === 'd' && ev.ctrlKey) { ev.preventDefault(); const c2 = JSON.parse(JSON.stringify(e)); delete c2._bb; c2.x += 2; c2.y += 2; d.els.push(c2); S.sel = d.els.length - 1; save(); dDraw(); } });
})();
$('dZoom').oninput = () => { S.zoomSet = true; dDraw(); }; $('dGrid').onchange = dDraw; $('dTry').onchange = dDraw;
$('dSel').onchange = () => { S.edit = $('dSel').value; S.sel = -1; dDraw(); };
$('dNew').onclick = async () => { const nm = await ask('Nombre del diseño nuevo', 'Mi etiqueta'); if (!nm) return; const d = { id: uid(), name: nm, els: [] }; S.designs.push(d); S.edit = d.id; S.sel = -1; save(); fillDesignSel(); dDraw(); };
$('dDup').onclick = () => { const s = cur(), d = JSON.parse(JSON.stringify(s)); d.id = uid(); d.name = s.name + ' (copia)'; S.designs.push(d); S.edit = d.id; save(); fillDesignSel(); dDraw(); };
$('dRen').onclick = async () => { const d = cur(), nm = await ask('Nuevo nombre', d.name); if (!nm) return; d.name = nm; save(); fillDesignSel(); };
$('dDel').onclick = async () => { if (S.designs.length < 2) return msg('Debe quedar al menos un diseño.', 'bad'); const d = cur(); if (!(await ask(`¿Eliminar el diseño “${d.name}”?`))) return; S.designs = S.designs.filter(x => x !== d); S.edit = S.designs[0].id; if (S.cfg.dis === d.id) S.cfg.dis = S.edit; save(); fillDesignSel(); dDraw(); };
$('dExp').onclick = () => { const d = cur(), t = JSON.stringify({ tipo: 'diseno-etiqueta', medidas: { w: S.cfg.w, h: S.cfg.h }, ...d, els: d.els.map(({ _bb, ...e }) => e) }, null, 1); X ? X.exportar(d.name + '.json', t) : navigator.clipboard.writeText(t); };
$('dImpBtn').onclick = () => $('dImp').click();
$('dImp').onchange = async ev => { const f = ev.target.files[0]; ev.target.value = ''; if (!f) return; try { const o = JSON.parse(await f.text()); if (!Array.isArray(o.els)) throw new Error('no es un diseño'); const d = { id: uid(), name: o.name || f.name.replace(/\.json$/i, ''), els: o.els }; S.designs.push(d); S.edit = d.id; save(); fillDesignSel(); dDraw(); msg(`Diseño “${d.name}” importado.`, 'ok'); } catch (e) { msg('No se pudo importar: ' + e.message, 'bad'); } };

// ---------------- actualizaciones ----------------
async function checkUpdate() {
  try { const v = X ? await X.version() : '0'; $('ver').textContent = 'versión ' + v;
    const r = await fetch('https://api.github.com/repos/kevinporsv/validador-app/releases?per_page=40'); if (!r.ok) return; const rel = await r.json();
    const cmp = (a, b) => { const pa = a.split('.').map(Number), pb = b.split('.').map(Number); for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0); return 0; };
    const last = rel.filter(x => /^escritorio-v/.test(x.tag_name)).map(x => ({ v: x.tag_name.replace('escritorio-v', ''), x })).sort((a, b) => cmp(b.v, a.v))[0];
    if (last && cmp(last.v, v) > 0) { const a = last.x.assets.find(z => /\.exe$/i.test(z.name)); const b = $('upd'); b.innerHTML = `Hay una versión nueva del programa (${esc(last.v)}). <button type="button" class="pri" id="updGo">Descargar</button>`; b.classList.remove('hide'); $('updGo').onclick = () => X && X.abrir(a ? a.browser_download_url : last.x.html_url); }
  } catch (e) { }
}

// ---------------- arranque ----------------
(async () => {
  await loadAll(); cfgToUI(); fillDesignSel(); setSrc('excel'); loadPrinters(); checkUpdate();
  if (S.cfg.team || !S.cfg.fbCfg) { /* conexión bajo demanda */ }
  window.__S = S; // para pruebas
})();
