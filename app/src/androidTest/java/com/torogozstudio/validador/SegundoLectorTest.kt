package com.torogozstudio.validador

import android.Manifest
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.SystemClock
import android.webkit.WebView
import androidx.camera.core.ImageInfo
import androidx.camera.core.ImageProxy
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.rule.GrantPermissionRule
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/** La app de verdad en un emulador (sin nube): descarga el segundo lector, lee una foto y mira por la cámara. */
@RunWith(AndroidJUnit4::class)
class SegundoLectorTest {
    @get:Rule val permisos: GrantPermissionRule = GrantPermissionRule.grant(Manifest.permission.CAMERA)
    private val ins = InstrumentationRegistry.getInstrumentation()
    private val salida = File(ins.targetContext.getExternalFilesDir(null), "prueba").apply { mkdirs() }

    private fun foto(n: String) { ins.uiAutomation.takeScreenshot()?.let { b -> File(salida, "$n.png").outputStream().use { b.compress(Bitmap.CompressFormat.PNG, 90, it) } } }
    private fun js(s: ActivityScenario<MainActivity>, c: String): String {
        var r = ""; val l = CountDownLatch(1)
        s.onActivity { it.findViewById<WebView>(R.id.web).evaluateJavascript(c) { v -> r = v; l.countDown() } }
        l.await(20, TimeUnit.SECONDS); return r
    }
    private fun esperar(seg: Int, f: () -> Boolean): Boolean { val t = SystemClock.elapsedRealtime(); while (SystemClock.elapsedRealtime() - t < seg * 1000L) { if (f()) return true; SystemClock.sleep(500) }; return false }

    /** Imita lo que entrega CameraX: YUV, acostado como sale del sensor */
    @android.annotation.SuppressLint("RestrictedApi")
    private fun cuadro(derecha: Bitmap, giro: Int): ImageProxy {
        val b = if (giro == 0) derecha else Bitmap.createBitmap(derecha, 0, 0, derecha.width, derecha.height, android.graphics.Matrix().apply { postRotate(-giro.toFloat()) }, true)
        val w = b.width; val h = b.height; val px = IntArray(w * h); b.getPixels(px, 0, w, 0, 0, w, h)
        val y = ByteBuffer.allocateDirect(w * h); val u = ByteBuffer.allocateDirect(w * h / 4); val v = ByteBuffer.allocateDirect(w * h / 4)
        for (j in 0 until h) for (i in 0 until w) {
            val p = px[j * w + i]; val r = p shr 16 and 255; val g = p shr 8 and 255; val a = p and 255
            y.put(j * w + i, ((66 * r + 129 * g + 25 * a + 128 shr 8) + 16).toByte())
            if (j % 2 == 0 && i % 2 == 0) { val k = j / 2 * (w / 2) + i / 2; u.put(k, ((-38 * r - 74 * g + 112 * a + 128 shr 8) + 128).toByte()); v.put(k, ((112 * r - 94 * g - 18 * a + 128 shr 8) + 128).toByte()) }
        }
        fun plano(bb: ByteBuffer, fila: Int) = object : ImageProxy.PlaneProxy { override fun getRowStride() = fila; override fun getPixelStride() = 1; override fun getBuffer() = bb }
        val planos = arrayOf(plano(y, w), plano(u, w / 2), plano(v, w / 2))
        val info = java.lang.reflect.Proxy.newProxyInstance(ImageInfo::class.java.classLoader, arrayOf(ImageInfo::class.java)) { _, m, _ -> when (m.name) { "getRotationDegrees" -> giro; "getTimestamp" -> 0L; else -> null } } as ImageInfo
        return object : ImageProxy {
            override fun close() {}
            override fun getCropRect() = android.graphics.Rect(0, 0, w, h)
            override fun setCropRect(r: android.graphics.Rect?) {}
            override fun getFormat() = android.graphics.ImageFormat.YUV_420_888
            override fun getHeight() = h
            override fun getWidth() = w
            override fun getPlanes(): Array<ImageProxy.PlaneProxy> = arrayOf(planos[0], planos[1], planos[2])
            override fun getImageInfo() = info
            @androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class) override fun getImage(): android.media.Image? = null
        }
    }

    @Test fun descargaLeeYMira() {
        val s = ActivityScenario.launch(MainActivity::class.java); val notas = JSONObject()
        assertTrue("la página no cargó", esperar(40) { js(s, "typeof window.nativeFine") == "\"function\"" })
        assertEquals("\"none\"", js(s, "Android.fineState()"))
        js(s, "window.__d=[]; window.__n0=window.nativeFineDown; window.nativeFineDown=d=>{__d.push(d);__n0(d)}; Android.fineDownload()")
        assertTrue("no terminó la descarga: " + js(s, "JSON.stringify(__d.slice(-2))"), esperar(240) { js(s, "Android.fineState()") == "\"ok\"" })
        // Leer una foto
        val nombres = ins.context.assets.list("etiquetas")!!.sorted()
        js(s, "window.__f=[]; window.nativeFine=d=>{__f.push(d)}")
        val campo = MainActivity::class.java.getDeclaredField("ultimaFoto").apply { isAccessible = true }
        val lecturas = JSONArray()
        nombres.forEachIndexed { i, n ->
            val b = ins.context.assets.open("etiquetas/$n").use { BitmapFactory.decodeStream(it) }
            s.onActivity { campo.set(it, b) }; js(s, "Android.finePhoto()")
            assertTrue("no respondió con $n", esperar(60) { js(s, "__f.length") == "${i + 1}" })
            lecturas.put(JSONObject().put("f", n).put("r", js(s, "JSON.stringify(__f[$i])")))
        }
        notas.put("fotos", lecturas)
        // Cámara en vivo, modo texto
        js(s, "__f.length=0; S0=1")
        s.onActivity { a -> a.findViewById<android.widget.Button>(R.id.btnTexto).performClick() }
        js(s, "Android.openScanner()")
        val vivo = esperar(60) { (js(s, "__f.filter(d=>d.src==='vivo').length").toIntOrNull() ?: 0) >= 2 }
        foto("camara"); notas.put("vivo", js(s, "JSON.stringify(__f.slice(0,4))"))
        File(salida, "notas.json").writeText(notas.toString(1))
        assertTrue("la cámara en vivo no llamó al segundo lector", vivo)
        js(s, "Android.closeScanner()")
        // Cuadros como los de la cámara (acostados, girados 90°) con una etiqueta en el marco
        val lf = LecturaFina(ins.targetContext); lf.estado(); val cuadros = JSONArray()
        for (n in nombres) for (giro in intArrayOf(90, 0)) {
            val b = ins.context.assets.open("etiquetas/$n").use { BitmapFactory.decodeStream(it) }
            val l = CountDownLatch(1); var r: JSONObject? = null
            repeat(5) { lf.mirar(cuadro(b, giro), true, android.graphics.Rect(30, 430, 690, 850)) { j -> r = j; l.countDown() } }
            assertTrue("cuadro sin respuesta $n $giro", l.await(40, TimeUnit.SECONDS)); SystemClock.sleep(80)
            cuadros.put(JSONObject().put("f", n).put("giro", giro).put("r", r))
        }
        lf.cerrar()
        File(salida, "cuadros.json").writeText(cuadros.toString(1))
        js(s, "Android.fineDelete()")
        assertTrue("no se borró", esperar(10) { js(s, "Android.fineState()") == "\"none\"" })
        s.close()
    }
}
