import com.torogozstudio.validador.LectorFino
import org.json.JSONArray
import org.json.JSONObject
import java.awt.image.BufferedImage
import java.io.File
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import javax.imageio.ImageIO

fun main(a: Array<String>) {
    val res = java.util.TreeMap<String, JSONObject>(); val votos = java.util.TreeMap<String, JSONObject>(); val n = Runtime.getRuntime().availableProcessors()
    val grupo = Executors.newFixedThreadPool(n); val cola = java.util.concurrent.ConcurrentLinkedQueue(a.drop(3).filter { !Regex("_c\\d+\\.jpg$").containsMatchIn(it) })
    repeat(n) { grupo.execute {
        LectorFino(a[0], a[1], 1).use { l -> while (true) {
            val f = File(cola.poll() ?: break); var im = ImageIO.read(f)
            // La app baja las fotos a 2400 px por lado como máximo
            val b = BufferedImage(im.width, im.height, BufferedImage.TYPE_INT_RGB); b.graphics.drawImage(im, 0, 0, null)
            val t = System.nanoTime(); val r = l.leer(LectorFino.Imagen(b.getRGB(0, 0, b.width, b.height, null, 0, b.width), b.width, b.height)); val ms = (System.nanoTime() - t) / 1000000
            val o = JSONObject().put("ms", ms).put("lineas", JSONArray(r.map { JSONObject().put("t", it.texto).put("p", it.conf).put("ub", it.ubic).put("ud", it.dudaUbic).put("x", it.caja.cx / b.width).put("y", it.caja.cy / b.height).put("h", it.caja.alto / b.height).put("alts", JSONArray(it.otras.map { x -> JSONArray(listOf(x.first, x.second)) })) }))
            synchronized(res) { res[f.name] = o }
            // VOTAR: también los otros cuadros de la misma etiqueta (nombre_c1.jpg, nombre_c2.jpg…), y el resultado de votar
            val n = (System.getenv("VOTAR") ?: "1").toInt()
            if (n > 1 && !f.name.contains("_c")) {
                val lecturas = arrayListOf(r)
                for (c in 1 until n) { val g = File(f.parentFile, f.name.removeSuffix(".jpg") + "_c$c.jpg"); if (!g.exists()) continue
                    val im2 = ImageIO.read(g); val b2 = BufferedImage(im2.width, im2.height, BufferedImage.TYPE_INT_RGB); b2.graphics.drawImage(im2, 0, 0, null)
                    lecturas.add(l.leer(LectorFino.Imagen(b2.getRGB(0, 0, b2.width, b2.height, null, 0, b2.width), b2.width, b2.height))) }
                // Como en la cámara: el más reciente al final, votando con los anteriores
                val v = l.votar(lecturas.reversed(), b.width, b.height)
                val ov = JSONObject().put("ms", ms).put("lineas", JSONArray(v.map { JSONObject().put("t", it.texto).put("p", it.conf).put("ub", it.ubic).put("ud", it.dudaUbic).put("alts", JSONArray(it.otras.map { x -> JSONArray(listOf(x.first, x.second)) })) }))
                synchronized(votos) { votos[f.name] = ov }
            }
        } }
    } }
    grupo.shutdown(); grupo.awaitTermination(10, TimeUnit.MINUTES)
    File(a[2]).writeText(JSONObject(res as Map<*, *>).toString(1)); if (votos.isNotEmpty()) File(a[2].removeSuffix(".json") + "-votado.json").writeText(JSONObject(votos as Map<*, *>).toString(1)); println("${res.size} imágenes, ${res.values.sumOf { it.getLong("ms") } / res.size} ms por imagen (1 hilo)")
}
