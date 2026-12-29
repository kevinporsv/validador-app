package com.torogozstudio.validador

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Matrix
import android.graphics.Rect
import android.os.Build
import android.util.Log
import androidx.camera.core.ImageProxy
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Cuándo y con qué imagen trabaja el segundo lector (LectorFino).
 * En la cámara en vivo entra solo si pasan unos segundos sin encontrar un código, y usa el cuadro más nítido de varios seguidos.
 */
class LecturaFina(ctx: Context) {
    companion object {
        private const val DET = "textodet"
        private const val REC = "textorec"
        private const val TAG = "LecturaFina"
        val CATALOGO = mapOf(
            DET to ModelStore.Modelo("Encontrar texto", "ppocrv6/ppocrv6_det_small.onnx", "be0afc58e0ae9528c6acdfeedcca3be2dfdfae56ae4714e47bc7157801670d5b", 4959952L),
            REC to ModelStore.Modelo("Leer texto borroso y a mano", "ppocrv6/ppocrv6_rec_medium_latin.onnx", "7fe44d41bb32ccb76e207288f04232a8ba75e46b50b3148c41d23d7842f89b83", 31099194L)
        )
        private const val PRIMERA = 2500L
        private const val CUADROS = 5
        private const val DESCANSO = 90L
    }

    private val modelos = ModelStore(ctx, CATALOGO)
    private val hilo = Executors.newSingleThreadScheduledExecutor()
    private var lector: LectorFino? = null          // solo se toca en "hilo"
    private var usado = 0L
    @Volatile private var fallo = false
    private val bajando = AtomicBoolean(false)
    private val ocupado = AtomicBoolean(false)
    @Volatile private var listo = false
    @Volatile private var desde = 0L                 // no mirar antes de esta hora
    private var vacias = 0
    // Cuadro más nítido del grupo que se está juntando (hilo de la cámara)
    private var mejor: Bitmap? = null; private var mejorNitidez = -1.0; private var juntados = 0; private var pedido = false

    fun estado(): String = when {
        fallo || Build.SUPPORTED_64_BIT_ABIS.isEmpty() -> "no"
        bajando.get() -> "bajando"
        CATALOGO.keys.all { modelos.estado(it) == "ok" } -> { listo = true; "ok" }
        CATALOGO.keys.any { modelos.estado(it) == "old" } -> "old"
        else -> "none"
    }

    fun descargar(avisar: (JSONObject) -> Unit) {
        if (estado() == "ok") { avisar(JSONObject().put("ok", true)); return }
        if (!bajando.compareAndSet(false, true)) return
        Thread {
            try {
                val total = CATALOGO.values.sumOf { it.bytes }; var antes = 0L
                for ((k, m) in CATALOGO) {
                    if (modelos.estado(k) != "ok") modelos.descargar(k) { b, _ -> avisar(JSONObject().put("pct", (antes + b) * 100 / total)) }
                    antes += m.bytes
                }
                bajando.set(false); listo = true
                avisar(JSONObject().put("ok", true))
            } catch (e: Exception) {
                bajando.set(false)
                avisar(JSONObject().put("err", e.message ?: "No se pudo descargar"))
            }
        }.start()
    }

    fun borrar() { listo = false; hilo.execute { lector?.close(); lector = null; CATALOGO.keys.forEach { modelos.borrar(it) } } }
    fun cerrar() { listo = false; hilo.execute { lector?.close(); lector = null }; hilo.shutdown() }

    /** Cada vez que se abre o se cierra la cámara: lo de antes no sirve (otra etiqueta) */
    @Volatile private var sesion = 0
    /** Se abrió la cámara: se olvidan los cuadros juntados y lo que se estaba leyendo de la vez anterior */
    fun reiniciar() { estado(); sesion++; soltar(); vacias = 0; desde = System.currentTimeMillis() + PRIMERA }
    /** Se cerró la cámara */
    fun parar() { sesion++; soltar() }
    fun esperar(ms: Long) { desde = maxOf(desde, System.currentTimeMillis() + ms) }

    /** Llega cada cuadro de la cámara. zona: el marco de lectura en la imagen derecha. */
    fun mirar(proxy: ImageProxy, manual: Boolean, zona: Rect?, responder: (JSONObject) -> Unit) {
        if (!listo || fallo || ocupado.get()) return
        if (manual) pedido = true
        if (juntados == 0 && !pedido && System.currentTimeMillis() < desde) return
        try {
            val n = nitidez(proxy)
            if (mejor == null || n > mejorNitidez) { mejor = proxy.toBitmap(); mejorNitidez = n }
            if (++juntados < CUADROS) return
            val b = mejor!!; val giro = proxy.imageInfo.rotationDegrees; val m = pedido; val ses = sesion
            soltar(); ocupado.set(true)
            hilo.execute {
                try {
                    var img = if (giro == 0) b else Bitmap.createBitmap(b, 0, 0, b.width, b.height, Matrix().apply { postRotate(giro.toFloat()) }, true)
                    if (zona != null) { val z = Rect(zona); if (z.intersect(0, 0, img.width, img.height)) img = Bitmap.createBitmap(img, z.left, z.top, z.width(), z.height()) }
                    val r = leer(img, 10)
                    if (r.getJSONArray("lines").length() == 0) vacias++ else vacias = 0
                    // Si no hay texto a la vista, mira cada vez menos seguido para no gastar batería
                    desde = maxOf(desde, System.currentTimeMillis() + minOf(6000L, 1500L + 1500L * vacias))
                    // Si la cámara se cerró o se volvió a abrir mientras se leía, esta lectura es de otra etiqueta: no se usa
                    if (ses == sesion) responder(r.put("src", "vivo").put("manual", m))
                } catch (e: Throwable) { falla(e) } finally { ocupado.set(false) }
            }
        } catch (e: Throwable) { soltar(); falla(e) }
    }

    fun foto(b: Bitmap, responder: (JSONObject) -> Unit) = hilo.execute {
        try { responder(leer(b, 24).put("src", "foto")) }
        catch (e: Throwable) { falla(e); responder(JSONObject().put("src", "foto").put("err", e.message ?: "No se pudo leer")) }
    }

    private fun soltar() { mejor = null; mejorNitidez = -1.0; juntados = 0; pedido = false }

    /** Sin memoria o un teléfono que no puede con el lector: se apaga y la app sigue como siempre */
    private fun falla(e: Throwable) { Log.e(TAG, "segundo lector", e); if (e is LinkageError || e is OutOfMemoryError) fallo = true else esperar(8000) }

    private fun leer(b: Bitmap, max: Int): JSONObject {
        val l = lector ?: LectorFino(modelos.ruta(DET) ?: throw IllegalStateException("Falta descargar el lector"),
            modelos.ruta(REC) ?: throw IllegalStateException("Falta descargar el lector"), minOf(4, maxOf(2, Runtime.getRuntime().availableProcessors() / 2))).also { lector = it }
        val src = if (b.config == Bitmap.Config.ARGB_8888) b else b.copy(Bitmap.Config.ARGB_8888, false)
        val px = IntArray(src.width * src.height); src.getPixels(px, 0, src.width, 0, 0, src.width, src.height)
        val t = System.currentTimeMillis(); usado = t
        // Si no se usa en un rato, se suelta la memoria (unos 150 MB); se vuelve a cargar solo
        hilo.schedule({ if (System.currentTimeMillis() - usado >= DESCANSO * 1000 - 500) { lector?.close(); lector = null } }, DESCANSO, TimeUnit.SECONDS)
        return aJson(l.leer(LectorFino.Imagen(px, src.width, src.height), max), src.width, src.height).put("ms", System.currentTimeMillis() - t)
    }

    /** x, y: centro del renglón (0..1); h: alto de la letra respecto al alto de la imagen */
    private fun aJson(r: List<LectorFino.Renglon>, w: Int, h: Int) = JSONObject().put("lines", JSONArray().apply {
        r.forEach { x -> put(JSONObject().put("t", x.texto).put("p", x.conf.toDouble()).put("ub", x.ubic).put("ud", x.dudaUbic.toDouble())
            .put("x", x.caja.cx.toDouble() / w).put("y", x.caja.cy.toDouble() / h).put("h", x.caja.alto.toDouble() / h)
            .put("alts", JSONArray().apply { x.otras.forEach { (s, p) -> put(JSONArray().put(s).put(p.toDouble())) } })) }
    })

    /** Nitidez del centro de la imagen: cuánto cambia el brillo entre píxeles vecinos */
    private fun nitidez(p: ImageProxy): Double {
        val y = p.planes[0]; val b = y.buffer; val fila = y.rowStride; val paso = y.pixelStride; var s = 0.0; var n = 0
        var j = p.height * 3 / 10
        while (j < p.height * 7 / 10) {
            var i = p.width * 3 / 10
            while (i < p.width * 7 / 10 - 2) {
                val o = j * fila + i * paso
                val c = (b.get(o).toInt() and 255); val d = (b.get(o + 2 * paso).toInt() and 255) - c; val e = (b.get(o + 2 * fila).toInt() and 255) - c
                s += d * d + e * e; n++; i += 3
            }
            j += 3
        }
        return if (n == 0) 0.0 else s / n
    }
}
