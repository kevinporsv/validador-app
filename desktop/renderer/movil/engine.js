// Motor de conversión y búsqueda de códigos.
// Funciona en el navegador (window.Engine) y en Node (module.exports) para pruebas.
(function (root) {
  const norm = s => String(s ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const key = s => norm(s).replace(/^0+/, '');
  const foldTxt = s => String(s ?? '').toUpperCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/#/g, 'N').replace(/Ñ/g, 'N').replace(/[^0-9A-Z ]+/g, ' ');

  const DEFAULT_RULES = {
    prefixes: [['P16', '20B'], ['P16', ''], ['P06', ''], ['20A', ''], ['20B', ''], ['', '20B']],
    dropLastBlock: true,   // quita el último bloque tras guion (-000, -001)
    trimZeros: true,       // 0000 -> 000, 00001 -> 001
    drop000: true,         // Suzuki pegado: ...00000 -> ...00
    haojueColorH: true,    // 12151H23400H0E0 -> 12151H234000E0
    haojueAddH: true,      // 42211-36504 -> 42211H36504
    maxDepth: 3,
    regex: [],
    // Tipos de código: [patrón (regex, sin distinguir mayúsculas), nombre]. Se prueba sobre el código tal cual y sin guiones.
    types: [
      ['SL[IJ]F', 'Keeway SLJF/SLIF'],
      ['LS30M', 'Keeway LS30M'],
      ['^(P16|20B|20A)', 'Keeway'],
      ['^\\d{5}H[0-9A-Z]{5,}$', 'Haojue'],
      ['^\\d{5}-\\d{5}(-[0-9A-Z]{3})?$', 'Haojue o Suzuki numérico'],
      ['^\\d{5}-?[A-Z]{3}-?[0-9A-Z]{3}', 'Honda'],
      ['^\\d{5}-?[0-9A-Z]{2,3}[A-Z][0-9A-Z]{2}', 'Suzuki SGP'],
      ['^(BKR|BPR|BPMR|BR|CR|CPR|DR|DPR|DCPR|LKAR|LMAR|IMR|MR|BP|C\\d+HSA|D\\d+EA)', 'NGK (bujía)'],
      ['^\\d{9}-\\d{4}$', 'Formato 9-4 (lleva guion)'],
      ['^1M1JCT', '1M1JCT (lleva guion)']
    ]
  };
  const PRESETS = {
    generico: { types: [], prefixes: [], regex: [], dropLastBlock: true, trimZeros: true, drop000: false, haojueColorH: false, haojueAddH: false, maxDepth: 3 },
    moto: DEFAULT_RULES
  };

  // Cada transformación: [nombre legible, función que devuelve variantes]
  function transforms(rules) {
    const T = [];
    if (rules.prefixes?.length) T.push(['prefijo', s => rules.prefixes
      .filter(([a, b]) => a ? s.startsWith(a) : (b && !s.startsWith(b)))
      .map(([a, b]) => [(b || '') + s.slice(a.length), !a ? `agregar "${b}" al inicio` : b ? `cambiar "${a}" por "${b}" al inicio` : `quitar "${a}" del inicio`])]);
    if (rules.dropLastBlock) T.push(['bloque', s => {
      const p = s.split('-'); return p.length > 1 && p[0] ? [[p.slice(0, -1).join('-'), `quitar "-${p[p.length - 1]}" del final`]] : [];
    }]);
    if (rules.trimZeros) T.push(['ceros', s => {
      const p = s.split('-'); const last = p[p.length - 1];
      if (p.length > 1 && /^0{2,}\d*$/.test(last)) { p[p.length - 1] = last.slice(1); return [[p.join('-'), `quitar un cero a "${last}"`]]; }
      return [];
    }]);
    if (rules.drop000) T.push(['000', s => {
      const n = s.replace(/-/g, '');
      return /^[0-9A-Z]{10,}000$/.test(n) && !s.includes('-') ? [[n.slice(0, -3), 'quitar "000" del final']] : [];
    }]);
    if (rules.haojueColorH) T.push(['colorH', s => {
      const n = s.replace(/-/g, ''); const m = n.match(/^(\d{5}H\w{5})H(\w{3})$/);
      return m ? [[m[1] + m[2], 'quitar la H antes del color']] : [];
    }]);
    if (rules.haojueAddH) T.push(['addH', s => {
      const n = s.replace(/-/g, '');
      return /^\d{6}/.test(n) ? [[n.slice(0, 5) + 'H' + n.slice(5), 'agregar H después de los 5 primeros dígitos']] : [];
    }]);
    for (const [pat, rep] of rules.regex || []) {
      let re; try { re = new RegExp(pat); } catch { continue; }
      T.push(['regex', s => { const v = s.replace(re, rep ?? ''); return v !== s ? [[v, `regla: ${pat} → ${rep || 'nada'}`]] : []; }]);
    }
    return T;
  }

  // Compara etiqueta y código confirmado y propone una regla de prefijo o de final
  function suggestRule(label, code) {
    const a = norm(label), b = norm(code);
    if (!a || !b || key(a) === key(b)) return null;
    for (let i = 0; i <= 4; i++) for (let j = 0; j <= 4; j++) {
      if ((i || j) && a.length - i >= 6 && a.slice(i, i + 6) === b.slice(j, j + 6) && a.slice(0, i) !== b.slice(0, j))
        return { type: 'prefix', from: a.slice(0, i), to: b.slice(0, j) };
    }
    let p = 0; while (p < a.length && p < b.length && a[p] === b[p]) p++;
    const sa = a.slice(p), sb = b.slice(p);
    if (p >= 5 && sa.length <= 5 && !sb) return { type: 'suffix', from: sa, to: '' };
    return null;
  }

  function variants(raw, rules) {
    const s0 = String(raw).toUpperCase().trim().replace(/\s+/g, '').replace(/^\*|\*$/g, '');
    const seen = new Map([[s0, []]]);
    let frontier = [s0];
    const T = transforms(rules);
    for (let d = 0; d < (rules.maxDepth || 3); d++) {
      const next = [];
      for (const s of frontier) for (const [, fn] of T) for (const [v, why] of fn(s)) {
        if (v && !seen.has(v) && seen.size < 500) { seen.set(v, [...seen.get(s), why]); next.push(v); }
      }
      frontier = next;
    }
    return seen;
  }

  function lev(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }

  // rows: [{c, d, q, u}]
  function buildIndex(rows) {
    const byKey = new Map(), byFam = new Map(), byTail = new Map();
    rows.forEach((r, i) => {
      const k = key(r.c); if (!k) return;
      (byKey.get(k) || byKey.set(k, []).get(k)).push(i);
      const f = k.slice(0, 5); (byFam.get(f) || byFam.set(f, []).get(f)).push(i);
      if (k.length >= 7) { const t = k.slice(-5); (byTail.get(t) || byTail.set(t, []).get(t)).push(i); }
      r._t = foldTxt(r.d);
    });
    return { rows, byKey, byFam, byTail };
  }

  function similar(ix, raw, rules, limit = 8) {
    const vs = [...variants(raw, rules).keys()].map(key).filter(Boolean);
    const out = new Map();
    for (const v of new Set(vs)) {
      // La familia son los 5 primeros caracteres; también se busca saltando un prefijo de 1 a 4 (P06…, P16…, 20B…)
      for (let k = 0; k <= 6 && v.length - k >= 7; k++) {
        for (const i of ix.byFam.get(v.slice(k, k + 5)) || []) {
          const c = key(ix.rows[i].c);
          let d = lev(v, c);
          if (k) d = Math.min(d, lev(v.slice(k), c) + 1); // prefijo de marca delante (70U33… → 97004…)
          if (k && v.slice(k) === c) d = Math.min(d, 1); // la etiqueta es el código con algo delante
          if (d <= Math.max(3, Math.ceil(v.length * 0.3)) && (!out.has(i) || out.get(i) > d)) out.set(i, d);
        }
      }
      // Error al inicio (letra a mano mal leída: 294206125 por 214206125): se busca por los 5 últimos
      if (ix.byTail && v.length >= 7) for (const i of ix.byTail.get(v.slice(-5)) || []) {
        const d = lev(v, key(ix.rows[i].c));
        if (d <= 2 && (!out.has(i) || out.get(i) > d)) out.set(i, d);
      }
    }
    return [...out].sort((a, b) => a[1] - b[1]).slice(0, limit).map(([i, d]) => ({ row: ix.rows[i], dist: d }));
  }

  // Otros códigos con existencia que llevan el mismo número de parte que la etiqueta (P16E034001-SLIF-00030 → 20BE034001SLIF y 034001SLIF0030)
  function rivals(ix, input, row, map) {
    const K = x => map ? map(key(x)) : key(x);
    const ik = K(input), mk = K(row.c);
    let core = '';
    for (let i = 0; i < mk.length; i++) for (let j = mk.length; j - i > core.length; j--) { if (ik.includes(mk.slice(i, j))) { core = mk.slice(i, j); break; } }
    const core2 = (core.replace(/^[A-Z]+/, '').replace(/^0+/, '').length >= 7 ? core.replace(/^[A-Z]+/, '') : core).replace(/^0+/, '');
    const list = [];
    if (core2.length >= 7 && /\d{4}/.test(core2)) for (const r of ix.rows) { if (r === row || !(+r.q > 0)) continue; const rk = K(r.c); if (rk.includes(core2) && Math.abs(rk.length - ik.length) <= 8) list.push(r); if (list.length > 4) break; }
    return { core: core2, list };
  }
  function validate(ix, raw, rules = DEFAULT_RULES, learned) {
    const input = String(raw || '').trim();
    if (!input) return null;
    const lk = learned && learned.get(key(input));
    if (lk) {
      const idx = ix.byKey.get(key(lk.c)) || [];
      const row = idx.map(i => ix.rows[i]).find(r => r.c === lk.c) || ix.rows[idx[0]];
      if (row) return { input, status: row.c.toUpperCase() === input.toUpperCase() ? 'ok' : 'conv', learned: true, matches: [{ row, steps: ['equivalencia confirmada antes por el equipo'] }], others: [], notes: [], similar: [] };
    }
    let vs = variants(input, rules);
    const hits = new Map(); // rowIndex -> steps
    const collect = () => { for (const [v, steps] of vs) {
      for (const i of ix.byKey.get(key(v)) || []) {
        if (!hits.has(i) || hits.get(i).length > steps.length) hits.set(i, steps);
      }
    } };
    collect();
    // Si las reglas guardadas del inventario no lo encuentran, se prueba con las reglas de motos (P16→20B, P06, -000…)
    let viaMoto = false;
    if (!hits.size && rules !== DEFAULT_RULES) { vs = variants(input, DEFAULT_RULES); collect(); viaMoto = hits.size > 0; if (viaMoto) rules = DEFAULT_RULES; }
    // La etiqueta trae solo el número del fabricante y el sistema le antepone la marca (3397004917-HSG → 70U3397004917)
    if (!hits.size) {
      const ik = key(input), keys = [...new Set([ik, ik.replace(/[A-Z]{2,4}$/, '')])].filter(k => k.length >= 8 && /\d{6}/.test(k));
      const found = new Map();
      for (const k of keys) for (const i of ix.byTail.get(k.slice(-5)) || []) { const rk = key(ix.rows[i].c); if (rk !== k && rk.endsWith(k) && rk.length - k.length <= 4 && /^(?=.*[A-Z])[0-9A-Z]{2,4}$/.test(rk.slice(0, rk.length - k.length))) found.set(i, [`agregar "${rk.slice(0, rk.length - k.length)}" al inicio (prefijo de la marca en el sistema)`, ...(k !== ik ? [`quitar "${ik.slice(k.length)}" del final`] : [])]); }
      if (found.size) {
        const ms = [...found].map(([i, steps]) => ({ row: ix.rows[i], steps }));
        return { input, status: ms.length > 1 ? 'multi' : 'conv', matches: ms, others: [], notes: ['la etiqueta no trae el prefijo de la marca que usa el sistema'], similar: [] };
      }
      return { input, status: 'none', matches: [], similar: similar(ix, input, rules) };
    }
    const min = Math.min(...[...hits.values()].map(s => s.length));
    const matches = [...hits].filter(([, s]) => s.length === min).map(([i, steps]) => ({ row: ix.rows[i], steps }));
    const others = [...hits].filter(([, s]) => s.length > min).map(([i, steps]) => ({ row: ix.rows[i], steps }));
    const exact = matches.some(m => String(m.row.c).toUpperCase() === input.toUpperCase());
    const sameChars = matches.some(m => norm(m.row.c) === norm(input));
    let status = matches.length > 1 ? 'multi' : exact ? 'ok' : 'conv';
    const notes = [];
    // Mismo número de parte en otro código de la base (P16E034001-SLIF-00030 → 20BE034001SLIF y 034001SLIF0030):
    // si el otro tiene existencia, no se elige solo; se muestran los dos para escoger por la descripción
    if (status === 'conv') {
      const rv = rivals(ix, input, matches[0].row);
      if (rv.list.length) { for (const r of rv.list) matches.push({ row: r, steps: [`mismo número de parte (${rv.core}) en otro código`] }); status = 'multi'; notes.push('Este número de parte está en más de un código con existencia: elige por la descripción'); }
    }
    if (!exact && sameChars) notes.push('mismo código con otros guiones, puntos o espacios');
    if (!exact && !sameChars && key(matches[0].row.c) === key(input)) notes.push('diferencia de ceros al inicio');
    if (viaMoto) notes.push('encontrado con las reglas de motos (este inventario tiene otras reglas guardadas)');
    return { input, status, matches, others, notes, similar: status === 'ok' ? [] : similar(ix, input, rules, 6).filter(s => !matches.some(m => m.row === s.row)) };
  }

  // Descripción en inglés de las etiquetas → palabras de la base en español (abreviadas como en el sistema)
  const DESC_ES = {HORN:['BOCINA','PITO'],CHAIN:['CADENA','CUBRECADENA'],COVER:['TAPA','TAP','TOLVA','CUBIERTA','CUBRE'],FUEL:['GASOLI','COMBUST'],TANK:['TANQUE'],PISTON:['PISTON'],RING:['ANILLO'],GASKET:['EMPAQ','EMPAQUE'],GRIP:['MANGUILLO','PUNO'],HANDLE:['MANUBRIO','MANGUILLO'],SWITCH:['SWITCH','INTERRUP'],MIRROR:['ESPEJO','RETROV'],BULB:['AMPOLLETA','BOMBILLO','FOCO'],LAMP:['FAROL','LAMPARA','LUZ'],LIGHT:['FAROL','LUZ'],HEAD:['FAROL','CULATA'],TAIL:['STOP','COLA','TRASER'],CABLE:['CABLE','GUAYA'],FILTER:['FILTRO'],PLUG:['BUJIA'],SPARK:['BUJIA'],BEARING:['BALERO','RODAMIENTO'],SEAL:['RETENEDOR','SELLO','RETEN'],OIL:['ACEITE','ACE'],BOLT:['TORNILLO','PERNO'],SCREW:['TORNILLO'],NUT:['TUERCA'],WASHER:['ARANDELA','RONDANA'],SPRING:['RESORTE'],SENSOR:['SENSOR'],FENDER:['GUARDAFANGO','LODERA'],BRAKE:['FRENO'],CLUTCH:['CLUTCH','EMBRAGUE'],SPROCKET:['PINON','CATARINA','SPROCKET'],PAD:['PASTILLA','ZAPATA'],SHOE:['ZAPATA'],CYLINDER:['CILINDRO'],VALVE:['VALVULA'],BATTERY:['BATERIA'],RELAY:['RELAY','RELE'],FUSE:['FUSIBLE'],PUMP:['BOMBA'],WATER:['AGUA'],RADIATOR:['RADIADOR'],CARB:['CARBUR'],CARBURETOR:['CARBUR'],SEAT:['ASIENTO','SILLIN'],WHEEL:['RIN','RUEDA'],TIRE:['LLANTA'],TUBE:['TUBO','NEUMAT'],MUFFLER:['MOFLE','SILENCIADOR'],EXHAUST:['ESCAPE','MOFLE'],SHOCK:['AMORTIG'],ABSORBER:['AMORTIG'],LEVER:['PALANCA','MANECILLA'],PEDAL:['PEDAL'],STAND:['PATA','PARAL'],KEY:['LLAVE','LLAVIN'],LOCK:['LLAVIN','CHAPA'],METER:['VELOCIM','TABLERO'],SPEEDOMETER:['VELOCIM'],WIRE:['ARNES','CABLE'],HARNESS:['ARNES'],REGULATOR:['REGULADOR'],RECTIFIER:['REGULADOR','RECTIF'],COIL:['BOBINA'],IGNITION:['ENCEND','BOBINA'],STARTER:['ARRANQ','MOTOR'],MOTOR:['MOTOR'],ROTOR:['ROTOR'],STATOR:['ESTATOR','BOBINA'],SHAFT:['EJE','ARBOL'],AXLE:['EJE'],GEAR:['ENGRAN','PINON'],BELT:['FAJA','BANDA'],DISC:['DISCO'],DISK:['DISCO'],HOSE:['MANGUERA'],PIPE:['TUBO'],PIN:['PIN','PASADOR'],CLIP:['CLIP','GRAPA'],BRACKET:['SOPORTE','BASE'],GUARD:['PROTECTOR','GUARDA'],CAP:['TAPON','TAPA'],LEFT:['LH','IZQ'],RIGHT:['RH','DER'],FRONT:['DEL'],REAR:['TRAS']};
  // Grupos de sinónimos: inglés ↔ español (HORN ↔ BOCINA ↔ PITO)
  const SYN = new Map();
  for (const [en, es] of Object.entries(DESC_ES)) {
    const g = [en, ...es];
    for (const w of g) SYN.set(w, [...new Set([...(SYN.get(w) || [w]), ...g])]);
  }
  function searchDesc(ix, q, limit = 60) {
    const toks = foldTxt(q).split(/\s+/).filter(Boolean);
    // Cada palabra vale si aparece ella o un sinónimo (horn → BOCINA/PITO; bocina → PITO)
    const alts = toks.map(t => (SYN.get(t) || [t]));
    const nq = norm(q);
    if (!toks.length) return [];
    const res = [];
    for (const r of ix.rows) {
      const codeHit = nq.length >= 4 && norm(r.c).includes(nq);
      if (codeHit || alts.every(a => a.some(w => r._t.includes(w)))) { res.push(r); if (res.length >= limit) break; }
    }
    return res;
  }

  function codeType(code, rules) {
    const raw = String(code ?? '').toUpperCase().trim(), n = norm(raw);
    for (const [p, name] of (rules?.types || [])) {
      try { const re = new RegExp(p, 'i'); if (re.test(raw) || re.test(n)) return name; } catch (e) {}
    }
    const gtin = d => { const a = d.split('').map(Number), chk = a.pop(); let sum = 0; a.reverse().forEach((x, i) => sum += x * (i % 2 ? 1 : 3)); return (10 - sum % 10) % 10 === chk; };
    if (/^\d{13}$/.test(raw) && gtin(raw)) return 'EAN-13';
    if (/^\d{12}$/.test(raw) && gtin(raw)) return 'UPC-A';
    if (/^\d{8}$/.test(raw) && gtin(raw)) return 'EAN-8';
    if (/^\d+$/.test(n)) return 'Numérico';
    return n ? 'Alfanumérico' : '';
  }
  const api = { rivals, codeType, PRESETS, suggestRule, norm, key, foldTxt, DEFAULT_RULES, variants, validate, buildIndex, searchDesc, similar, lev, DESC_ES };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Engine = api;
})(typeof self !== 'undefined' ? self : this);
