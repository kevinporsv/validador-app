package com.torogozstudio.validador

import android.Manifest
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.SystemClock
import android.webkit.WebView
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
        js(s, "Android.closeScanner()"); js(s, "Android.fineDelete()")
        assertTrue("no se borró", esperar(10) { js(s, "Android.fineState()") == "\"none\"" })
        s.close()
    }
}
