package lector

import android.graphics.BitmapFactory
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import com.torogozstudio.validador.LectorFino
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class Comparar {
    @Test fun medir() {
        val ins = InstrumentationRegistry.getInstrumentation(); val ctx = ins.targetContext; val a = ins.context.assets
        fun sacar(n: String) = File(ctx.cacheDir, n).also { f -> a.open(n).use { i -> f.outputStream().use { i.copyTo(it) } } }.absolutePath
        val ml = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS); val mk = JSONObject(); val fi = JSONObject()
        val fotos = a.list("sint")!!.filter { it.endsWith(".jpg") }.sorted()
        LectorFino(sacar("det.onnx"), sacar("rec.onnx"), 4).use { l ->
            for (n in fotos) {
                val b = a.open("sint/$n").use { BitmapFactory.decodeStream(it) }
                var t = System.nanoTime(); val r = Tasks.await(ml.process(InputImage.fromBitmap(b, 0)))
                mk.put(n, JSONObject().put("ms", (System.nanoTime() - t) / 1000000).put("lineas", JSONArray(r.textBlocks.flatMap { x -> x.lines }.map { x -> JSONObject().put("t", x.text) })))
                // Al segundo lector le llega solo la zona del marco
                val w = 660; val h = 420; val px = IntArray(w * h); b.getPixels(px, 0, w, 30, 430, w, h)
                t = System.nanoTime(); val q = l.leer(LectorFino.Imagen(px, w, h), 10)
                fi.put(n, JSONObject().put("ms", (System.nanoTime() - t) / 1000000).put("lineas", JSONArray(q.map { x -> JSONObject().put("t", x.texto).put("p", x.conf).put("ub", x.ubic).put("ud", x.dudaUbic).put("alts", JSONArray(x.otras.map { o -> JSONArray(listOf(o.first, o.second)) })) })))
            }
        }
        val s = File(ctx.getExternalFilesDir(null), "prueba").apply { mkdirs() }
        File(s, "mlkit.json").writeText(mk.toString()); File(s, "fino.json").writeText(fi.toString())
    }
}
