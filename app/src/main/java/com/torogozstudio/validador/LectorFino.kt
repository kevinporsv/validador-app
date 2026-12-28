package com.torogozstudio.validador

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.nio.FloatBuffer
import kotlin.math.abs
import kotlin.math.atan2
import kotlin.math.ceil
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

/**
 * Segundo lector de texto, para lo que el lector normal no entiende: letra borrosa, gastada o escrita a mano.
 * Usa PP-OCRv6 (PaddleOCR, Apache 2.0) con ONNX Runtime, todo dentro del teléfono:
 *  1) un modelo encuentra los renglones, también inclinados o de lado;
 *  2) otro lee cada renglón y da varias lecturas posibles con su probabilidad.
 * No usa clases de Android: así se prueba igual en la PC (pruebas/lector).
 */
class LectorFino(rutaDet: String, rutaRec: String, hilos: Int = 4) : AutoCloseable {

    /** Imagen en 0xAARRGGBB, por filas */
    class Imagen(val px: IntArray, val ancho: Int, val alto: Int)

    /** Rectángulo girado: centro, largo (en la dirección del texto), alto y ángulo en radianes */
    class Caja(val cx: Float, val cy: Float, val largo: Float, val alto: Float, val ang: Float)

    /**
     * texto: lo leído. conf: 0..1. otras: lecturas posibles del código (mayúsculas, sin espacios) con su probabilidad.
     * ubic: la ubicación (A02D0803) que mejor cuadra con lo escrito; dudaUbic: cuánto se aparta de lo leído (0 = nada; más de 10 = no confiar)
     */
    class Renglon(val texto: String, val conf: Float, val otras: List<Pair<String, Float>>, val ubic: String, val dudaUbic: Float, val caja: Caja)

    private val env = OrtEnvironment.getEnvironment()
    private val det: OrtSession
    private val rec: OrtSession
    private val letras: CharArray          // letras[0] es el "blanco"
    private val deCodigo: IntArray         // índices permitidos en un código
    private val idx = HashMap<Char, Int>()

    init {
        OrtSession.SessionOptions().use { o ->
            o.setIntraOpNumThreads(hilos)
            o.setSessionLogLevel(ai.onnxruntime.OrtLoggingLevel.ORT_LOGGING_LEVEL_ERROR)
            det = env.createSession(rutaDet, o)
            rec = try { env.createSession(rutaRec, o) } catch (e: Exception) { det.close(); throw e }
        }
        letras = charArrayOf('\u0000') + (rec.metadata.customMetadata["character"] ?: throw IllegalStateException("El modelo no trae su alfabeto")).toCharArray()
        letras.forEachIndexed { i, c -> if (i > 0) idx[c] = i }
        deCodigo = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-".mapNotNull { idx[it] }.toIntArray()
    }

    override fun close() { det.close(); rec.close() }

    /** zona: solo renglones cuyo centro caiga dentro (fracciones 0..1 de la imagen: izquierda, arriba, derecha, abajo) */
    fun leer(im: Imagen, maxRenglones: Int = 24, limiteMs: Long = 8000): List<Renglon> {
        val t0 = System.currentTimeMillis()
        val cajas = buscar(im)
        // Primero lo más grande y cercano al centro: si se acaba el tiempo, lo importante ya está leído
        val orden = cajas.sortedByDescending { it.alto * (1.4f - hypot(it.cx / im.ancho - .5f, it.cy / im.alto - .5f)) }.take(maxRenglones)
        val out = ArrayList<Renglon>()
        for (c in orden) {
            if (System.currentTimeMillis() - t0 > limiteMs) break
            leerCaja(im, c)?.let { out.add(it) }
        }
        // De arriba hacia abajo, como se lee
        return out.sortedWith(compareBy({ it.caja.cy }, { it.caja.cx }))
    }

    /**
     * Junta lo leído en varios cuadros seguidos de la misma etiqueta (los más recientes al final).
     * Cada renglón del último cuadro se compara con el mismo renglón de los anteriores (cerca y parecido)
     * y cada lectura posible suma su probabilidad en todos: un 8 que en un cuadro salió 0 se corrige con los otros.
     */
    fun votar(cuadros: List<List<Renglon>>, ancho: Int, alto: Int): List<Renglon> {
        val actual = cuadros.lastOrNull() ?: return emptyList(); if (cuadros.size < 2) return actual
        val diag = hypot(ancho.toFloat(), alto.toFloat())
        fun lim(t: String) = t.uppercase().filter { it.isLetterOrDigit() }
        return actual.map { r ->
            val mio = lim(r.texto); if (mio.length < 4) return@map r
            // El mismo renglón en cada cuadro anterior: el más cercano que se parezca
            val pares = ArrayList<Renglon>(); pares.add(r)
            for (q in cuadros.dropLast(1)) q.filter { o -> hypot(o.caja.cx - r.caja.cx, o.caja.cy - r.caja.cy) < diag * .12f && parecido(lim(o.texto), mio) >= .55f }
                .minByOrNull { o -> hypot(o.caja.cx - r.caja.cx, o.caja.cy - r.caja.cy) }?.let { pares.add(it) }
            if (pares.size < 2) return@map r
            val votos = HashMap<String, Float>()
            for (o in pares) {
                val v = HashMap<String, Float>(); v[lim(o.texto)] = o.conf
                for ((s, p) in o.otras) v[s] = max(v[s] ?: 0f, p)
                for ((s, p) in v) votos[s] = (votos[s] ?: 0f) + p / pares.size
            }
            val (gana, pg) = votos.maxByOrNull { it.value } ?: return@map r
            val lista = votos.entries.filter { it.value >= .004f }.sortedByDescending { it.value }.take(10).map { it.key to it.value }
            val texto = if (gana == mio) r.texto else gana
            Renglon(texto, if (gana == mio) max(r.conf, pg) else pg, lista, r.ubic, r.dudaUbic, r.caja)
        }
    }

    /** 0..1: qué tanto se parecen dos textos (1 = iguales) */
    private fun parecido(a: String, b: String): Float {
        if (a.isEmpty() || b.isEmpty()) return 0f
        var p = IntArray(b.length + 1) { it }
        for (i in 1..a.length) { val q = IntArray(b.length + 1); q[0] = i; for (j in 1..b.length) q[j] = minOf(p[j] + 1, q[j - 1] + 1, p[j - 1] + if (a[i - 1] == b[j - 1]) 0 else 1); p = q }
        return 1f - p[b.length].toFloat() / max(a.length, b.length)
    }

    /* ---------------- 1) encontrar renglones ---------------- */

    private fun buscar(im: Imagen): List<Caja> {
        val r = min(1.5f, LADO.toFloat() / max(im.ancho, im.alto))
        val w = max(32, (im.ancho * r / 32).roundToInt() * 32); val h = max(32, (im.alto * r / 32).roundToInt() * 32)
        val x = FloatArray(3 * w * h); val n = w * h
        val fx = im.ancho.toFloat() / w; val fy = im.alto.toFloat() / h
        val k = max(1, ceil(max(fx, fy)).toInt().coerceAtMost(4)); val rgb = FloatArray(3)
        for (j in 0 until h) for (i in 0 until w) {
            var a = 0f; var b = 0f; var c = 0f
            for (v in 0 until k) for (u in 0 until k) {
                punto(im, (i + (u + .5f) / k) * fx - .5f, (j + (v + .5f) / k) * fy - .5f, rgb); a += rgb[0]; b += rgb[1]; c += rgb[2]
            }
            val q = 1f / (k * k * 255f); val p = j * w + i
            // El modelo espera azul, verde, rojo
            x[p] = (c * q - .485f) / .229f; x[n + p] = (b * q - .456f) / .224f; x[2 * n + p] = (a * q - .406f) / .225f
        }
        val mapa = correr(det, x, longArrayOf(1, 3, h.toLong(), w.toLong())) { t -> FloatArray(n).also { t.get(it) } }
        return cajasDe(mapa, w, h, fx, fy)
    }

    private fun cajasDe(m: FloatArray, w: Int, h: Int, fx: Float, fy: Float): List<Caja> {
        val visto = BooleanArray(w * h); val pila = IntArray(w * h); val out = ArrayList<Caja>()
        for (s in 0 until w * h) {
            if (visto[s] || m[s] <= UMBRAL) continue
            var n = 0; var fin = 0; pila[fin++] = s; visto[s] = true; var suma = 0f
            // extremos de cada fila: bastan para la envolvente
            val izq = HashMap<Int, Int>(); val der = HashMap<Int, Int>()
            while (n < fin) {
                val p = pila[n++]; val x = p % w; val y = p / w; suma += m[p]
                val a = izq[y]; if (a == null || x < a) izq[y] = x
                val b = der[y]; if (b == null || x > b) der[y] = x
                for (dy in -1..1) for (dx in -1..1) {
                    val xx = x + dx; val yy = y + dy
                    if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue
                    val q = yy * w + xx
                    if (!visto[q] && m[q] > UMBRAL) { visto[q] = true; pila[fin++] = q }
                }
            }
            if (fin < 12 || suma / fin < SEGURO) continue
            val pts = ArrayList<FloatArray>()
            for ((y, x) in izq) { pts.add(floatArrayOf(x * fx, y * fy)); pts.add(floatArrayOf(der[y]!! * fx, y * fy)) }
            val c = rectangulo(envolvente(pts)) ?: continue
            if (min(c.largo / fx, c.alto / fy) < 3) continue
            val d = c.largo * c.alto * AGRANDAR / (2 * (c.largo + c.alto))
            out.add(Caja(c.cx, c.cy, c.largo + 2 * d, c.alto + 2 * d, c.ang))
        }
        return out
    }

    private fun envolvente(p: List<FloatArray>): List<FloatArray> {
        val s = p.sortedWith(compareBy({ it[0] }, { it[1] })); if (s.size < 3) return s
        fun cruz(o: FloatArray, a: FloatArray, b: FloatArray) = (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
        val h = ArrayList<FloatArray>()
        for (q in s) { while (h.size >= 2 && cruz(h[h.size - 2], h[h.size - 1], q) <= 0) h.removeAt(h.size - 1); h.add(q) }
        val t = h.size + 1
        for (q in s.asReversed()) { while (h.size >= t && cruz(h[h.size - 2], h[h.size - 1], q) <= 0) h.removeAt(h.size - 1); h.add(q) }
        h.removeAt(h.size - 1); return h
    }

    /** Rectángulo de menor área que encierra los puntos, con el largo en la dirección del texto */
    private fun rectangulo(h: List<FloatArray>): Caja? {
        if (h.size < 3) return null
        var mejor = Float.MAX_VALUE; var res: Caja? = null
        for (i in h.indices) {
            val a = h[i]; val b = h[(i + 1) % h.size]; val l = hypot(b[0] - a[0], b[1] - a[1]); if (l < 1e-3f) continue
            val ux = (b[0] - a[0]) / l; val uy = (b[1] - a[1]) / l
            var u0 = Float.MAX_VALUE; var u1 = -Float.MAX_VALUE; var v0 = Float.MAX_VALUE; var v1 = -Float.MAX_VALUE
            for (p in h) { val u = p[0] * ux + p[1] * uy; val v = -p[0] * uy + p[1] * ux; u0 = min(u0, u); u1 = max(u1, u); v0 = min(v0, v); v1 = max(v1, v) }
            val area = (u1 - u0) * (v1 - v0); if (area >= mejor) continue
            mejor = area
            val cu = (u0 + u1) / 2; val cv = (v0 + v1) / 2
            var ang = atan2(uy, ux); var lw = u1 - u0; var lh = v1 - v0
            // El texto va por el lado largo; si es casi cuadrado, por el más horizontal
            val girar = if (max(lw, lh) >= 1.5f * min(lw, lh)) lh > lw else abs(sin(ang)) > abs(cos(ang))
            if (girar) { ang += (Math.PI / 2).toFloat(); val z = lw; lw = lh; lh = z }
            while (ang > Math.PI / 2) ang -= Math.PI.toFloat()
            while (ang <= -Math.PI / 2) ang += Math.PI.toFloat()
            res = Caja(cu * ux - cv * uy, cu * uy + cv * ux, lw, lh, ang)
        }
        return res
    }

    /* ---------------- 2) leer cada renglón ---------------- */

    private class Lectura(val p: Array<FloatArray>, val texto: String, val conf: Float, val cortes: List<Int>)

    private fun leerCaja(im: Imagen, c: Caja): Renglon? {
        var l = leerGirada(im, c, false); var caja = c
        // Texto muy inclinado o dudoso: puede estar de cabeza
        if (abs(c.ang) > 0.9f || l.conf < .75f) { val o = leerGirada(im, c, true); if (o.conf > l.conf) { l = o; caja = Caja(c.cx, c.cy, c.largo, c.alto, c.ang + Math.PI.toFloat()) } }
        val limpio = l.texto.filter { it.isLetterOrDigit() }
        if (limpio.isEmpty() || l.conf < .4f) return null
        val digitos = limpio.count { it.isDigit() }
        val otras = LinkedHashMap<String, Float>()
        if (limpio.length >= 5 && digitos >= 3) {
            // Renglón entero sin espacios, y cada palabra con números por aparte (16101-139Z-00001 filtro)
            for ((s, p) in posibles(l.p)) otras[s] = max(otras[s] ?: 0f, p)
            if (l.cortes.isNotEmpty()) {
                val lim = listOf(-1) + l.cortes + listOf(l.p.size)
                for (i in 0 until lim.size - 1) {
                    val seg = l.p.sliceArray(lim[i] + 1 until lim[i + 1]); if (seg.size < 5) continue
                    val v = posibles(seg); if ((v.firstOrNull()?.first ?: "").count { it.isDigit() } < 5) continue
                    for ((s, p) in v) otras[s] = max(otras[s] ?: 0f, p)
                }
            }
        }
        var ub = ""; var duda = 99f
        if (limpio.length in 5..10 && digitos >= 4) {
            molde(l.p)?.let { ub = it.first; duda = it.second }
            // Falta la primera o la última letra (el plástico brilla justo ahí): se mira un poco más a los lados
            if (duda > 9f && limpio.length < 8) for (lado in intArrayOf(-1, 1)) {
                val mas = caja.alto * 1.1f; val d = lado * mas / 2
                val c2 = Caja(caja.cx + d * cos(caja.ang), caja.cy + d * sin(caja.ang), caja.largo + mas, caja.alto, caja.ang)
                val l2 = leerGirada(im, c2, false); if (l2.conf < .6f) continue
                molde(l2.p)?.let { if (it.second < duda) { ub = it.first; duda = it.second } }
            }
        }
        val lista = otras.entries.filter { it.value >= .004f }.sortedByDescending { it.value }.take(10).map { it.key to it.value }
        return Renglon(l.texto.trim(), l.conf, lista, ub, duda, caja)
    }

    private fun leerGirada(im: Imagen, c: Caja, alReves: Boolean): Lectura {
        val w = (c.largo * ALTO / max(1f, c.alto)).roundToInt().coerceIn(16, 1600); val ancho = max(w, 160)
        val x = FloatArray(3 * ALTO * ancho); val n = ALTO * ancho
        val a = c.ang + if (alReves) Math.PI.toFloat() else 0f; val ux = cos(a); val uy = sin(a)
        val paso = c.alto / ALTO; val pasoX = c.largo / w; val k = ceil(max(paso, pasoX)).toInt().coerceIn(1, 4); val rgb = FloatArray(3)
        for (j in 0 until ALTO) for (i in 0 until w) {
            var r = 0f; var g = 0f; var b = 0f
            for (v in 0 until k) for (u in 0 until k) {
                val s = (i + (u + .5f) / k) * pasoX - c.largo / 2; val t = (j + (v + .5f) / k) * paso - c.alto / 2
                punto(im, c.cx + s * ux - t * uy, c.cy + s * uy + t * ux, rgb); r += rgb[0]; g += rgb[1]; b += rgb[2]
            }
            val q = 1f / (k * k * 127.5f); val p = j * ancho + i
            x[p] = b * q - 1; x[n + p] = g * q - 1; x[2 * n + p] = r * q - 1
        }
        val m = letras.size
        val f = correr(rec, x, longArrayOf(1, 3, ALTO.toLong(), ancho.toLong())) { t -> val z = FloatArray(t.remaining()); t.get(z); Array(z.size / m) { z.copyOfRange(it * m, it * m + m) } }
        val sb = StringBuilder(); var suma = 0f; var cu = 0; var antes = 0; val cortes = ArrayList<Int>()
        for ((t, p) in f.withIndex()) {
            var b = 0; for (i in 1 until m) if (p[i] > p[b]) b = i
            if (b != 0 && b != antes) {
                val c = letras[b]
                // Corte entre palabras: un espacio, o una minúscula pegada a un número (00001filtro)
                if (c == ' ' || c.isLowerCase() && sb.isNotEmpty() && sb.last().isDigit()) cortes.add(t)
                sb.append(c); suma += p[b]; cu++
            }
            antes = b
        }
        return Lectura(f, sb.toString(), if (cu > 0) suma / cu else 0f, cortes)
    }

    /** Las lecturas más probables si el renglón es un código: números, mayúsculas y guion */
    private fun posibles(p: Array<FloatArray>, cuantas: Int = 8, ancho: Int = 14): List<Pair<String, Float>> {
        class V(var b: Double, var n: Double)
        var haz = LinkedHashMap<String, V>().apply { put("", V(1.0, 0.0)) }
        for (f in p) {
            val nuevo = LinkedHashMap<String, V>(); val cand = deCodigo.filter { f[it] > 1e-3f }; val bl = f[0] + 1e-9
            fun v(s: String) = nuevo.getOrPut(s) { V(0.0, 0.0) }
            for ((s, x) in haz) {
                val tot = x.b + x.n; v(s).b += tot * bl
                val ult = if (s.isEmpty()) '\u0000' else s[s.length - 1]
                if (s.isNotEmpty()) v(s).n += x.n * f[idx[ult]!!]
                for (j in cand) { val c = letras[j]; v(s + c).n += (if (c == ult) x.b else tot) * f[j] }
            }
            val top = nuevo.entries.sortedByDescending { it.value.b + it.value.n }.take(ancho); val z = top.sumOf { it.value.b + it.value.n }.let { if (it > 0) it else 1.0 }
            haz = LinkedHashMap<String, V>().apply { for (e in top) put(e.key, V(e.value.b / z, e.value.n / z)) }
        }
        return haz.entries.map { it.key.trim('-') to (it.value.b + it.value.n).toFloat() }.filter { it.first.isNotEmpty() }.sortedByDescending { it.second }.take(cuantas)
    }

    /** La mejor lectura con forma de ubicación (letra, 2 números, letra, 4 números) y cuánto se aparta de lo leído */
    private fun molde(p: Array<FloatArray>): Pair<String, Float>? {
        val nP = MOLDE.length; val lp = Array(p.size) { t -> FloatArray(letras.size) { ln(p[t][it] + 1e-9f) } }
        val sets = MOLDE.map { m -> (if (m == 'L') 'A'..'Z' else '0'..'9').map { idx[it]!! }.toIntArray() }
        val inf = -1e18f; val m = letras.size
        var bl = FloatArray(nP + 1) { inf }; bl[0] = 0f; var blT = Array(nP + 1) { "" }
        var ch = Array(nP) { FloatArray(m) { inf } }; var chT = Array(nP) { Array(m) { "" } }
        for (t in p.indices) {
            val nb = FloatArray(nP + 1) { inf }; val nbT = Array(nP + 1) { "" }
            val nc = Array(nP) { FloatArray(m) { inf } }; val ncT = Array(nP) { Array(m) { "" } }
            for (k in 0..nP) {
                var v = bl[k]; var q = blT[k]
                if (k > 0) for (s in sets[k - 1]) if (ch[k - 1][s] > v) { v = ch[k - 1][s]; q = chT[k - 1][s] }
                nb[k] = v + lp[t][0]; nbT[k] = q
            }
            for (k in 0 until nP) for (s in sets[k]) {
                var v = bl[k]; var q = blT[k] + letras[s]
                if (k > 0) for (a in sets[k - 1]) if (a != s && ch[k - 1][a] > v) { v = ch[k - 1][a]; q = chT[k - 1][a] + letras[s] }
                if (ch[k][s] > v) { v = ch[k][s]; q = chT[k][s] }
                nc[k][s] = v + lp[t][s]; ncT[k][s] = q
            }
            bl = nb; blT = nbT; ch = nc; chT = ncT
        }
        var v = bl[nP]; var q = blT[nP]
        for (s in sets[nP - 1]) if (ch[nP - 1][s] > v) { v = ch[nP - 1][s]; q = chT[nP - 1][s] }
        if (v < -1e17f || q.length != nP) return null
        var libre = 0f; for (f in lp) libre += f.max()
        return q to max(0f, libre - v)
    }

    /* ---------------- ayudas ---------------- */

    private fun <T> correr(s: OrtSession, x: FloatArray, forma: LongArray, f: (FloatBuffer) -> T): T =
        OnnxTensor.createTensor(env, FloatBuffer.wrap(x), forma).use { t -> s.run(mapOf(s.inputNames.first() to t)).use { r -> f((r[0] as OnnxTensor).floatBuffer) } }

    /** Color en un punto entre píxeles (0..255) */
    private fun punto(im: Imagen, x: Float, y: Float, o: FloatArray) {
        val xx = x.coerceIn(0f, im.ancho - 1f); val yy = y.coerceIn(0f, im.alto - 1f)
        val x0 = xx.toInt(); val y0 = yy.toInt(); val x1 = min(x0 + 1, im.ancho - 1); val y1 = min(y0 + 1, im.alto - 1)
        val a = xx - x0; val b = yy - y0; val f0 = y0 * im.ancho; val f1 = y1 * im.ancho
        val p = im.px[f0 + x0]; val q = im.px[f0 + x1]; val r = im.px[f1 + x0]; val s = im.px[f1 + x1]
        val w0 = (1 - a) * (1 - b); val w1 = a * (1 - b); val w2 = (1 - a) * b; val w3 = a * b
        o[0] = (p shr 16 and 255) * w0 + (q shr 16 and 255) * w1 + (r shr 16 and 255) * w2 + (s shr 16 and 255) * w3
        o[1] = (p shr 8 and 255) * w0 + (q shr 8 and 255) * w1 + (r shr 8 and 255) * w2 + (s shr 8 and 255) * w3
        o[2] = (p and 255) * w0 + (q and 255) * w1 + (r and 255) * w2 + (s and 255) * w3
    }

    companion object {
        private const val LADO = 960
        private const val ALTO = 48
        private const val UMBRAL = .2f
        private const val SEGURO = .45f
        private const val AGRANDAR = 1.8f
        private const val MOLDE = "LDDLDDDD"
    }
}
