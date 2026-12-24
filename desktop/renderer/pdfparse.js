'use strict';
// Lee reportes PDF tipo "Detallado de Área" (RGIS): Area · Barcode · SKU · Descripción · RGIS $ · RGIS Qty · RGIS Ext $
// Arma las filas por la posición de cada texto en la página (columnas según el encabezado).
async function parsePdfReport(pdfjsLib, data) {
  const doc = await pdfjsLib.getDocument({ data }).promise;
  const rows = []; let area = '', cols = null;
  const num = s => /^-?[\d,]+(\.\d+)?$/.test(String(s).trim());
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    const items = tc.items.filter(i => i.str && i.str.trim()).map(i => ({ s: i.str.trim(), x: i.transform[4], y: i.transform[5], w: i.width }));
    // encabezado de columnas de esta página
    const hb = items.find(i => /^barcode$/i.test(i.s)), hs = items.find(i => /^sku$/i.test(i.s) && hb && Math.abs(i.y - hb.y) < 3);
    if (hb && hs) {
      const at = re => (items.find(i => re.test(i.s) && Math.abs(i.y - hb.y) < 3) || {}).x;
      const dX = at(/^descripci/i) ?? hs.x + 25, prX = at(/^RGIS \$$|^precio|^\$$/i) ?? dX + 250, qX = at(/qty|cantidad|cant\.?$/i) ?? prX + 90, eX = at(/ext/i) ?? qX + 95;
      cols = { b: hb.x, mid: (hb.x + dX) / 2, d: dX, pr: prX, q: qX, e: eX, hy: hb.y };
    }
    if (!cols) continue;
    const lines = new Map();
    for (const it of items) { if (it.y >= cols.hy - 2) continue; const k = [...lines.keys()].find(y => Math.abs(y - it.y) < 2.5); const key = k ?? it.y; if (!lines.has(key)) lines.set(key, []); lines.get(key).push(it); }
    const ys = [...lines.keys()].sort((a, b) => b - a);
    let skuPre = '';
    for (const y of ys) {
      const r = { area: '', b: '', sku: '', d: [], pr: '', q: '', e: '' };
      for (const it of lines.get(y).sort((a, b) => a.x - b.x)) {
        if (it.x < cols.b - 3) r.area += it.s;
        else if (it.x < cols.mid) r.b += it.s;
        else if (it.x < cols.d - 3) r.sku += it.s;
        else if (it.x < cols.pr - 12) r.d.push(it.s);
        else if (it.x < cols.q - 12) r.pr += it.s;
        else if (it.x < cols.e - 12) r.q += it.s;
        else r.e += it.s;
      }
      const txt = [r.area, r.b, r.sku, ...r.d].join(' ');
      if (/^(subtotal|total)/i.test(r.area) || /subtotal|total área|total area/i.test(txt)) { skuPre = ''; continue; }
      // SKU largo partido en dos renglones: el primero viene solo
      if (r.sku && !r.b && !r.d.length && !r.q) { skuPre = r.sku; continue; }
      if (!r.b && !r.sku) continue;
      if (!num(r.q) && !num(r.pr)) continue;
      if (/^\d{3,}$/.test(r.area)) area = r.area;
      rows.push({ Area: r.area && /^\w+$/.test(r.area) ? r.area : area, barcode: r.b, SKU: skuPre + r.sku, Descripcion: r.d.join(' '), Cantidad: r.q, Precio: r.pr, Total: r.e });
      skuPre = '';
    }
  }
  return rows;
}
if (typeof module !== 'undefined') module.exports = { parsePdfReport };
