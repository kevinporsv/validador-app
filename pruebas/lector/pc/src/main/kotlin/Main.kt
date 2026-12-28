import com.torogozstudio.validador.LectorFino
import org.json.JSONArray
import org.json.JSONObject
import java.awt.image.BufferedImage
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.imageio.ImageIO

fun main(a: Array<String>) {
    val res = java.util.TreeMap<String, JSONObject>(); val n = Runtime.getRuntime().availableProcessors()
    val grupo = Executors.newFixedThreadPool(n); val cola = java.util.concurrent.ConcurrentLinkedQueue(a.drop(3))
    repeat(n) { grupo.execute {
        LectorFino(a[0], a[1], 1, System.getenv("REC2")?.ifBlank { null }, System.getenv("MEJORA")?.ifBlank { null }, (System.getenv("AYUDAS") ?: "").split(",").filter { it.isNotBlank() }.toSet()).use { l -> while (true) {
            val f = File(cola.poll() ?: break); var im = ImageIO.read(f)
            // La app baja las fotos a 2400 px por lado como máximo
            val b = BufferedImage(im.width, im.height, BufferedImage.TYPE_INT_RGB); b.graphics.drawImage(im, 0, 0, null)
            val t = System.nanoTime(); val r = l.leer(LectorFino.Imagen(b.getRGB(0, 0, b.width, b.height, null, 0, b.width), b.width, b.height)); val ms = (System.nanoTime() - t) / 1000000
            val o = JSONObject().put("ms", ms).put("lineas", JSONArray(r.map { JSONObject().put("t", it.texto).put("p", it.conf).put("ub", it.ubic).put("ud", it.dudaUbic).put("x", it.caja.cx / b.width).put("y", it.caja.cy / b.height).put("h", it.caja.alto / b.height).put("alts", JSONArray(it.otras.map { x -> JSONArray(listOf(x.first, x.second)) })) }))
            synchronized(res) { res[f.name] = o }
        } }
    } }
    grupo.shutdown(); grupo.awaitTermination(10, TimeUnit.MINUTES)
    File(a[2]).writeText(JSONObject(res as Map<*, *>).toString(1)); println("${res.size} imágenes, ${res.values.sumOf { it.getLong("ms") } / res.size} ms por imagen (1 hilo)")
}
