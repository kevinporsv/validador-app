// Simulador de impresora ZPL: dibuja el ZPL que se le mandaría a la impresora, para revisarlo en un PDF antes de gastar etiquetas.
// Entiende lo que genera este programa: ^XA ^PW ^LL ^LH ^LT ^FO ^GFA ^GB ^GE ^A0 ^FB ^FH ^FD ^FS ^BY ^BC ^B3 ^BA ^BE ^B8 ^BU ^B9 ^B2 ^BK ^BQ ^BX ^POI ^PQ ^XZ
(function () {
  const BW = { BC: 'code128', B3: 'code39', BA: 'code93', BE: 'ean13', B8: 'ean8', BU: 'upca', B9: 'upce', B2: 'interleaved2of5', BK: 'rationalizedCodabar' };
  function unhex(s, ch) { if (!ch) return s; const re = new RegExp('\\' + ch + '([0-9A-Fa-f]{2})', 'g'); try { return decodeURIComponent(s.replace(re, '%$1')); } catch (e) { return s.replace(re, (m, h) => String.fromCharCode(parseInt(h, 16))); } }
  function labels(zpl) { const out = []; let i = 0; for (;;) { const a = zpl.indexOf('^XA', i); if (a < 0) break; const b = zpl.indexOf('^XZ', a); if (b < 0) break; out.push(zpl.slice(a + 3, b)); i = b + 3; } return out; }
  function cmds(body) { const out = []; const re = /\^([A-Z][A-Z0-9@])/g; let m, last = null;
    while ((m = re.exec(body))) { if (last) last.arg = body.slice(last.end, m.index); last = { c: m[1], end: re.lastIndex }; out.push(last);
      if (m[1] === 'FD') { const fs = body.indexOf('^FS', re.lastIndex); last.arg = body.slice(re.lastIndex, fs < 0 ? body.length : fs); last.done = true; re.lastIndex = fs < 0 ? body.length : fs; last = null; } }
    if (last) last.arg = body.slice(last.end); for (const o of out) if (o.arg === undefined) o.arg = ''; return out; }
  function draw(body, dpi) {
    const C = cmds(body); let pw = 812, ll = 200; for (const o of C) { if (o.c === 'PW') pw = +o.arg || pw; if (o.c === 'LL') ll = +o.arg || ll; }
    const cv = document.createElement('canvas'); cv.width = pw; cv.height = ll; const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, pw, ll); g.fillStyle = '#000';
    let lh = [0, 0], lt = 0, fo = [0, 0], by = 2, font = null, fb = null, fh = null, bar = null, inv = false; const warns = [];
    const P = s => s.split(',');
    for (const o of C) {
      const a = P(o.arg);
      switch (o.c) {
        case 'LH': lh = [+a[0] || 0, +a[1] || 0]; break;
        case 'LT': lt = +a[0] || 0; break;
        case 'PO': inv = /I/.test(o.arg); break;
        case 'FO': fo = [(+a[0] || 0) + lh[0], (+a[1] || 0) + lh[1] + lt]; font = null; fb = null; fh = null; bar = null; break;
        case 'BY': by = +a[0] || by; break;
        case 'A0': case 'A@': font = { o: (a[0] || 'N')[0], h: +a[1] || 20, w: +a[2] || +a[1] || 20 }; break;
        case 'FB': fb = { w: +a[0] || pw, lines: +a[1] || 1, al: a[3] || 'L' }; break;
        case 'FH': fh = a[0] || '_'; break;
        case 'GF': { const bpr = +a[3], hex = a.slice(4).join(',').replace(/[^0-9A-Fa-f]/g, ''); if (!bpr) break; const rows = Math.floor(hex.length / 2 / bpr), img = g.createImageData(bpr * 8, rows || 1);
          for (let y = 0; y < rows; y++) for (let b = 0; b < bpr; b++) { const v = parseInt(hex.substr((y * bpr + b) * 2, 2), 16); for (let i = 0; i < 8; i++) { const p = (y * bpr * 8 + b * 8 + i) * 4, on = v & (128 >> i); img.data[p] = img.data[p + 1] = img.data[p + 2] = on ? 0 : 255; img.data[p + 3] = on ? 255 : 0; } }
          const t = document.createElement('canvas'); t.width = bpr * 8; t.height = rows || 1; t.getContext('2d').putImageData(img, 0, 0); g.drawImage(t, fo[0], fo[1]); break; }
        case 'GB': { const w = +a[0] || 1, h = +a[1] || 1, th = Math.min(+a[2] || 1, w, h); if (th >= Math.min(w, h)) g.fillRect(fo[0], fo[1], w, h); else { g.fillRect(fo[0], fo[1], w, th); g.fillRect(fo[0], fo[1] + h - th, w, th); g.fillRect(fo[0], fo[1], th, h); g.fillRect(fo[0] + w - th, fo[1], th, h); } break; }
        case 'GE': { const w = +a[0] || 1, h = +a[1] || 1, th = +a[2] || 1; g.beginPath(); g.ellipse(fo[0] + w / 2, fo[1] + h / 2, Math.max(1, w / 2 - th / 2), Math.max(1, h / 2 - th / 2), 0, 0, 7); if (th >= Math.min(w, h)) g.fill(); else { g.lineWidth = th; g.stroke(); } break; }
        case 'BQ': bar = { t: 'qrcode', mag: +a[2] || 3 }; break;
        case 'BX': bar = { t: 'datamatrix', mag: +a[1] || 3 }; break;
        default: if (BW[o.c]) { const hi = o.c === 'BC' || o.c === 'BA' || o.c === 'B2' || o.c === 'BK' ? +a[1] : o.c === 'B3' ? +a[2] : +a[1]; const f = o.c === 'B3' ? a[3] : a[2], gg = o.c === 'B3' ? a[4] : a[3]; bar = { t: BW[o.c], h: hi || 50, hr: f !== 'N', above: gg === 'Y' }; }
      }
      if (o.c !== 'FD') continue;
      let v = unhex(o.arg, fh);
      if (bar) {
        try { let text = v; if (bar.t === 'qrcode') text = v.replace(/^[HQML]A,/, ''); const c2 = document.createElement('canvas');
          const opt = { bcid: bar.t, text, scale: bar.mag || by, includetext: !!bar.hr && !/qrcode|datamatrix/.test(bar.t), textyoffset: 1 };
          if (!/qrcode|datamatrix/.test(bar.t)) { opt.scaleY = 1; opt.height = Math.max(1, bar.h / (by || 1)) * 25.4 / 72; opt.scaleX = by; delete opt.scale; }
          bwipjs.toCanvas(c2, opt); g.drawImage(c2, fo[0], fo[1]); } catch (e) { warns.push(`No se pudo dibujar la barra “${v}”: ${e.message || e}`); g.strokeRect(fo[0], fo[1], 120, 40); }
      } else if (font) {
        const fhpx = font.h, scaleX = (font.w / fhpx) / 0.82; g.save(); g.font = `bold ${fhpx}px "Arial Narrow", Arial, sans-serif`; g.textBaseline = 'top';
        const W = fb ? fb.w : pw - fo[0], words = String(v).split(/\s+/), lines = []; let cur = '';
        const mw = s => g.measureText(s).width * scaleX;
        for (const w2 of words) { const t = cur ? cur + ' ' + w2 : w2; if (mw(t) > W && cur) { lines.push(cur); cur = w2; } else cur = t; } if (cur) lines.push(cur);
        const maxL = fb ? fb.lines : 1; lines.slice(0, maxL).forEach((ln, i) => { const lw = mw(ln), al = fb ? fb.al : 'L', x0 = al === 'C' ? fo[0] + (W - lw) / 2 : al === 'R' ? fo[0] + W - lw : fo[0];
          g.setTransform(scaleX, 0, 0, 1, x0, fo[1] + i * fhpx); g.fillText(ln, 0, 0); g.setTransform(1, 0, 0, 1, 0, 0); });
        if (lines.length > maxL) warns.push(`Texto cortado: “${v}” no cabe en ${maxL} línea(s).`);
        g.restore();
      }
    }
    if (inv) { const t = document.createElement('canvas'); t.width = pw; t.height = ll; const tg = t.getContext('2d'); tg.translate(pw, ll); tg.rotate(Math.PI); tg.drawImage(cv, 0, 0); return { cv: t, warns }; }
    return { cv, warns };
  }
  window.zplSim = function (zpl, dpi) { return labels(zpl).map(b => draw(b, dpi)); };
})();
