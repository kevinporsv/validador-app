package com.torogozstudio.validador

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.util.AttributeSet
import android.view.View

/**
 * Capa sobre la cámara: oscurece fuera del marco, dibuja el marco de lectura con esquinas,
 * una línea que recorre el marco mientras busca y un recuadro sobre la barra detectada.
 * El color cambia según el resultado (verde, ámbar, rojo, azul).
 */
class Marco @JvmOverloads constructor(ctx: Context, attrs: AttributeSet? = null) : View(ctx, attrs) {

    private val dp = resources.displayMetrics.density
    private val sombra = Paint().apply { color = Color.parseColor("#80000000") }
    private val esquina = Paint(Paint.ANTI_ALIAS_FLAG).apply {
        style = Paint.Style.STROKE; strokeWidth = 5 * dp; strokeCap = Paint.Cap.ROUND; color = Color.WHITE
    }
    private val linea = Paint(Paint.ANTI_ALIAS_FLAG).apply { strokeWidth = 2 * dp; color = Color.parseColor("#FF5252") }
    private val caja = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 4 * dp }
    private val cajaRelleno = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL }

    private val marco = RectF()
    private var colorMarco = Color.WHITE
    private var detectada: RectF? = null
    private var hastaCaja = 0L
    private var hastaColor = 0L
    private var buscando = true
    private var avance = 0f
    private val anim = ValueAnimator.ofFloat(0f, 1f).apply {
        duration = 1600; repeatCount = ValueAnimator.INFINITE; repeatMode = ValueAnimator.REVERSE
        addUpdateListener { avance = it.animatedValue as Float; invalidate() }
    }

    /** Tamaño de la imagen ya enderezada que analiza ML Kit, para pasar sus coordenadas a la pantalla. */
    @Volatile var anchoImg = 0
    @Volatile var altoImg = 0

    override fun onAttachedToWindow() { super.onAttachedToWindow(); anim.start() }
    override fun onDetachedFromWindow() { anim.cancel(); super.onDetachedFromWindow() }

    private var zonaArriba = 0f
    private var zonaAbajo = 0f

    override fun onSizeChanged(w: Int, h: Int, ow: Int, oh: Int) { calcular() }

    /** Espacio libre entre la tarjeta de arriba y los botones de abajo: el marco se centra ahí. */
    fun setZona(arriba: Float, abajo: Float) {
        // Solo crece hacia abajo: así el marco no salta cada vez que cambia el largo de la tarjeta
        if (arriba > zonaArriba || abajo != zonaAbajo) { zonaArriba = maxOf(zonaArriba, arriba); zonaAbajo = abajo; calcular(); invalidate() }
    }

    fun reiniciarZona() { zonaArriba = 0f; zonaAbajo = 0f }

    private fun calcular() {
        val w = width.toFloat(); val h = height.toFloat()
        if (w == 0f || h == 0f) return
        val top = if (zonaArriba > 0) zonaArriba + 8 * dp else 0f
        val bot = if (zonaAbajo > 0 && zonaAbajo > top) zonaAbajo - 8 * dp else h
        val alto = bot - top
        val mw = w * 0.86f
        val mh = (alto * 0.8f).coerceAtMost(mw * 0.45f).coerceAtLeast(minOf(70 * dp, alto))
        val cy = top + alto / 2
        marco.set((w - mw) / 2, cy - mh / 2, (w + mw) / 2, cy + mh / 2)
    }

    /** Recuadro de la barra leída, en coordenadas de la imagen analizada. */
    fun mostrarBarra(r: Rect?) {
        if (r == null || anchoImg == 0 || altoImg == 0 || width == 0) return
        // PreviewView usa FILL_CENTER: escala para cubrir y recorta al centro
        val esc = maxOf(width.toFloat() / anchoImg, height.toFloat() / altoImg)
        val dx = (width - anchoImg * esc) / 2f
        val dy = (height - altoImg * esc) / 2f
        detectada = RectF(r.left * esc + dx, r.top * esc + dy, r.right * esc + dx, r.bottom * esc + dy).apply { inset(-8 * dp, -8 * dp) }
        hastaCaja = System.currentTimeMillis() + 1800
        postInvalidate()
    }

    /** ¿El centro de este recuadro (coordenadas de la imagen) cae dentro del marco de lectura? */
    fun dentro(r: Rect?): Boolean {
        if (r == null || anchoImg == 0 || altoImg == 0 || width == 0) return true
        val esc = maxOf(width.toFloat() / anchoImg, height.toFloat() / altoImg)
        val dx = (width - anchoImg * esc) / 2f
        val dy = (height - altoImg * esc) / 2f
        val x = r.exactCenterX() * esc + dx
        val y = r.exactCenterY() * esc + dy
        return x >= marco.left - 12 * dp && x <= marco.right + 12 * dp && y >= marco.top - 12 * dp && y <= marco.bottom + 12 * dp
    }

    /** Zona del marco en coordenadas de una imagen de w×h, con un poco de aire alrededor (null si aún no se dibuja) */
    fun zona(w: Int, h: Int): Rect? {
        if (w == 0 || h == 0 || width == 0 || marco.isEmpty) return null
        val esc = maxOf(width.toFloat() / w, height.toFloat() / h); val dx = (width - w * esc) / 2f; val dy = (height - h * esc) / 2f
        val aire = marco.height() * 0.2f
        val r = Rect(((marco.left - aire - dx) / esc).toInt(), ((marco.top - aire - dy) / esc).toInt(), ((marco.right + aire - dx) / esc).toInt(), ((marco.bottom + aire - dy) / esc).toInt())
        return if (r.intersect(0, 0, w, h) && r.width() > 40 && r.height() > 40) r else null
    }

    /** tipo: ok | warn | bad | loc | info */
    fun resultado(tipo: String) {
        colorMarco = colorDe(tipo)
        hastaColor = System.currentTimeMillis() + 1800
        postInvalidate()
    }

    fun setBuscando(b: Boolean) { buscando = b; postInvalidate() }

    override fun onDraw(c: Canvas) {
        val ahora = System.currentTimeMillis()
        val col = if (ahora < hastaColor) colorMarco else Color.WHITE
        // oscurecer fuera del marco
        c.drawRect(0f, 0f, width.toFloat(), marco.top, sombra)
        c.drawRect(0f, marco.bottom, width.toFloat(), height.toFloat(), sombra)
        c.drawRect(0f, marco.top, marco.left, marco.bottom, sombra)
        c.drawRect(marco.right, marco.top, width.toFloat(), marco.bottom, sombra)
        // esquinas
        esquina.color = col
        val l = 26 * dp
        val p = Path()
        p.moveTo(marco.left, marco.top + l); p.lineTo(marco.left, marco.top); p.lineTo(marco.left + l, marco.top)
        p.moveTo(marco.right - l, marco.top); p.lineTo(marco.right, marco.top); p.lineTo(marco.right, marco.top + l)
        p.moveTo(marco.right, marco.bottom - l); p.lineTo(marco.right, marco.bottom); p.lineTo(marco.right - l, marco.bottom)
        p.moveTo(marco.left + l, marco.bottom); p.lineTo(marco.left, marco.bottom); p.lineTo(marco.left, marco.bottom - l)
        c.drawPath(p, esquina)
        if (ahora < hastaColor) {
            cajaRelleno.color = (col and 0x00FFFFFF) or 0x22000000
            c.drawRect(marco, cajaRelleno)
        } else if (buscando) {
            val y = marco.top + 10 * dp + (marco.height() - 20 * dp) * avance
            c.drawLine(marco.left + 14 * dp, y, marco.right - 14 * dp, y, linea)
        }
        // barra detectada
        val d = detectada
        if (d != null && ahora < hastaCaja) {
            caja.color = col
            cajaRelleno.color = (col and 0x00FFFFFF) or 0x33000000
            c.drawRoundRect(d, 8 * dp, 8 * dp, cajaRelleno)
            c.drawRoundRect(d, 8 * dp, 8 * dp, caja)
        }
    }

    companion object {
        fun colorDe(tipo: String): Int = when (tipo) {
            "ok" -> Color.parseColor("#2ECC71")
            "warn" -> Color.parseColor("#FFB300")
            "bad" -> Color.parseColor("#FF3B30")
            "loc" -> Color.parseColor("#4D7CFF")
            else -> Color.WHITE
        }
    }
}
