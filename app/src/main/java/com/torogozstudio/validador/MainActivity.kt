package com.torogozstudio.validador

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.provider.Settings
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.UUID
import android.content.ContentUris
import android.app.PendingIntent
import android.content.pm.PackageInstaller
import android.content.ContentValues
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.media.ToneGenerator
import android.net.Uri
import android.os.Build
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import android.os.Bundle
import android.os.Environment
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.os.Handler
import android.os.Looper
import android.util.Size
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.provider.MediaStore
import android.util.Base64
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.FocusMeteringAction
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.core.ExperimentalGetImage
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import com.google.android.gms.tasks.Tasks
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Contenedor de la app web (assets/www) con funciones del teléfono:
 * escáner de barras en vivo, lectura de texto, guardar archivos en Descargas y compartir.
 */
// Consejos de la cámara (medidos con etiquetas de prueba: nítidas ≥ 0,7; donde el lector empieza a fallar < 0,45)
private const val BORROSO = .40f      // nitidez de los bordes
private const val QUEMADO = .06f      // parte del marco quemada de blanco (el ruido de una foto muy borrosa llega a 0,05)
private const val OSCURO = 55f        // brillo medio (0..255)
private const val LETRA_CHICA = .04   // alto de la letra respecto al marco

class MainActivity : AppCompatActivity() {

    private lateinit var web: WebView
    private lateinit var panel: View
    private lateinit var vista: PreviewView
    private lateinit var marco: Marco
    private lateinit var titulo: TextView
    private lateinit var ubic: TextView
    private lateinit var codigo: TextView
    private lateinit var desc: TextView
    private lateinit var extra: TextView
    private lateinit var franja: View
    private lateinit var contador: TextView
    private lateinit var pista: TextView
    private lateinit var btnLuz: Button
    private val principal = Handler(Looper.getMainLooper())
    private var nTotal = 0; private var nOk = 0; private var nWarn = 0; private var nBad = 0
    @Volatile private var ultimaDeteccion = 0L
    private var avisoFuera = 0L
    /** Cómo se ve la etiqueta en el marco, para dar un consejo concreto (se mide unas 2 veces por segundo) */
    private class Vista(val brillo: Float, val quemado: Float, val contraste: Float, val nitidez: Float, val t: Long)
    @Volatile private var aspecto: Vista? = null
    @Volatile private var letraChica = 0L   // cuándo el segundo lector vio la letra muy pequeña
    @Volatile private var ultimoVisto = 0L
    @Volatile private var candidato = ""
    /** Filtro: no tomar como código los QR/barras con enlaces, correos, teléfonos, Wi-Fi o textos largos */
    @Volatile private var filtroCodigos = true
    /** Sonido y vibración (Más › Escaneo, pistola y sonido) */
    @Volatile private var sonidoNivel = "normal"
    @Volatile private var tonosDistintos = true
    @Volatile private var vibraOn = true
    @Volatile private var avisoIgnorado = 0L
    @Volatile private var candidatoTiempo = 0L

    private var proveedor: ProcessCameraProvider? = null
    private var camara: Camera? = null
    private var linterna = false
    private lateinit var hilo: ExecutorService

    private val lectorBarras = BarcodeScanning.getClient()
    private val lectorTexto = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)

    /** Segundo lector (texto borroso o a mano): se descarga una vez y entra solo cuando el normal no encuentra el código */
    private val fino by lazy { LecturaFina(this) }
    private var ultimaFoto: Bitmap? = null
    private val pedirTexto = AtomicBoolean(false)
    @Volatile private var textoAuto = false
    private var giroOcr = 0
    @Volatile private var modoLectura = 0 // 0 barras/QR, 1 texto, 2 los dos
    private val NOMBRE_MODO = arrayOf("Modo: Barras", "Modo: Texto", "Barras+Texto")
    @Volatile private var ultimoOcr = 0L
    @Volatile private var ultimoValor = ""
    @Volatile private var ultimoTiempo = 0L

    private var tono: ToneGenerator? = null
    private var callbackArchivo: ValueCallback<Array<Uri>>? = null

    private val elegirArchivo =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            callbackArchivo?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
            callbackArchivo = null
        }

    private val permisoCamara =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
            if (ok) iniciarCamara() else {
                mostrarPanel(false)
                Toast.makeText(this, "Sin permiso de cámara no se puede escanear", Toast.LENGTH_LONG).show()
            }
        }

    private val permisoBt =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
            if (!ok) Toast.makeText(this, "Sin permiso de Bluetooth no se puede usar la impresora", Toast.LENGTH_LONG).show()
        }
    private var apkPendiente: File? = null

    // ---- Leer desde foto (cámara o galería) con los mismos lectores de la cámara en vivo ----
    private var fotoUri: Uri? = null
    private val tomarFoto =
        registerForActivityResult(ActivityResultContracts.TakePicture()) { ok -> val u = fotoUri; if (ok && u != null) leerFoto(u) else js("window.nativePhoto && window.nativePhoto(null)") }
    private val elegirFoto =
        registerForActivityResult(ActivityResultContracts.GetContent()) { u -> if (u != null) leerFoto(u) else js("window.nativePhoto && window.nativePhoto(null)") }

    // Con el permiso CAMERA declarado, la app de cámara solo se puede abrir con el permiso concedido
    private val permisoFoto =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { ok -> if (ok) abrirCamaraFoto() else js("window.nativePhoto && window.nativePhoto(${JSONObject().put("err", "Sin permiso de cámara")})") }
    private fun abrirCamaraFoto() {
        val f = File(cacheDir, "foto_etiqueta.jpg")
        val u = FileProvider.getUriForFile(this, "$packageName.files", f)
        fotoUri = u; tomarFoto.launch(u)
    }

    private fun cargarFoto(u: Uri): Bitmap {
        val bmp = if (Build.VERSION.SDK_INT >= 28) {
            ImageDecoder.decodeBitmap(ImageDecoder.createSource(contentResolver, u)) { dec, info, _ ->
                val lado = maxOf(info.size.width, info.size.height)
                if (lado > 2400) { val f = 2400f / lado; dec.setTargetSize((info.size.width * f).toInt(), (info.size.height * f).toInt()) }
                dec.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
        } else {
            val op = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            contentResolver.openInputStream(u)?.use { BitmapFactory.decodeStream(it, null, op) }
            var m = 1; while (maxOf(op.outWidth, op.outHeight) / m > 2400) m *= 2
            contentResolver.openInputStream(u)!!.use { BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = m })!! }
        }
        return bmp
    }

    private fun leerFoto(u: Uri) {
        hilo.execute {
            val res = JSONObject()
            try {
                val bmp = cargarFoto(u); ultimaFoto = bmp
                val barras = JSONArray()
                for (b in Tasks.await(lectorBarras.process(InputImage.fromBitmap(bmp, 0)), 20, TimeUnit.SECONDS)) {
                    val v = b.rawValue ?: continue
                    if (v.isNotBlank()) barras.put(JSONObject().put("v", v.trim()).put("fmt", formato(b.format)))
                }
                // Texto: se prueba derecho y, si casi no hay texto, girado (etiquetas de lado)
                var mejor = listOf<String>(); var giro = 0
                for (rot in intArrayOf(0, 90, 270, 180)) {
                    val t = Tasks.await(lectorTexto.process(InputImage.fromBitmap(bmp, rot)), 20, TimeUnit.SECONDS)
                    val lineas = t.textBlocks.flatMap { it.lines }.sortedWith(compareBy({ it.boundingBox?.top ?: 0 }, { it.boundingBox?.left ?: 0 })).map { it.text.trim() }.filter { it.isNotEmpty() }
                    if (lineas.sumOf { l -> l.count { it.isLetterOrDigit() } } > mejor.sumOf { l -> l.count { it.isLetterOrDigit() } }) { mejor = lineas; giro = rot }
                    if (mejor.sumOf { l -> l.count { it.isLetterOrDigit() } } >= 25 && rot == 0) break
                }
                res.put("barcodes", barras).put("lines", JSONArray(mejor)).put("rot", giro)
            } catch (e: Exception) { res.put("err", e.message ?: e.toString()) }
            js("window.nativePhoto && window.nativePhoto(${res})")
        }
    }

    private val permisoAlmacen =
        registerForActivityResult(ActivityResultContracts.RequestPermission()) { }

    @SuppressLint("SetJavaScriptEnabled")
    /** La pantalla de inicio del sistema se queda hasta que la de carga de la app ya se dibujó (máx. 3 s) */
    @Volatile private var cargaLista = false
    @Volatile private var webArriba = 0

    override fun onCreate(savedInstanceState: Bundle?) {
        val inicio = installSplashScreen()
        super.onCreate(savedInstanceState)
        val t0 = System.currentTimeMillis()
        inicio.setKeepOnScreenCondition { !cargaLista && System.currentTimeMillis() - t0 < 3000 }
        setContentView(R.layout.activity_main)
        // Sin foto en Recientes: al volver a abrir, Android no muestra la pantalla vieja antes de la de carga
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        hilo = Executors.newSingleThreadExecutor()
        tono = try { ToneGenerator(AudioManager.STREAM_NOTIFICATION, 90) } catch (e: Exception) { null }

        web = findViewById(R.id.web)
        web.setBackgroundColor(Color.parseColor("#0B1F3A"))
        web.viewTreeObserver.addOnGlobalLayoutListener { val l = IntArray(2); web.getLocationOnScreen(l); webArriba = l[1] }
        panel = findViewById(R.id.panelCamara)
        vista = findViewById(R.id.vista)
        marco = findViewById(R.id.marco)
        titulo = findViewById(R.id.titulo)
        ubic = findViewById(R.id.ubic)
        codigo = findViewById(R.id.codigo)
        desc = findViewById(R.id.desc)
        extra = findViewById(R.id.extra)
        franja = findViewById(R.id.franja)
        contador = findViewById(R.id.contador)
        pista = findViewById(R.id.pista)
        btnLuz = findViewById(R.id.btnLuz)
        configurarGestos()
        val tarjeta = findViewById<View>(R.id.tarjeta)
        val barra = findViewById<View>(R.id.barraAbajo)
        val zona = View.OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
            marco.setZona(tarjeta.bottom.toFloat(), barra.top.toFloat())
        }
        tarjeta.addOnLayoutChangeListener(zona)
        barra.addOnLayoutChangeListener(zona)

        // Respeta barra de estado, barra de navegación y teclado (Android 15 dibuja de borde a borde)
        val raiz = findViewById<View>(R.id.raiz)
        ViewCompat.setOnApplyWindowInsetsListener(raiz) { v, insets ->
            val b = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            v.setPadding(b.left, b.top, b.right, b.bottom)
            WindowInsetsCompat.CONSUMED
        }

        findViewById<Button>(R.id.btnCerrar).setOnClickListener { mostrarPanel(false) }
        btnLuz.setOnClickListener {
            linterna = !linterna
            camara?.cameraControl?.enableTorch(linterna)
            btnLuz.text = if (linterna) "Linterna ✓" else "Linterna"
        }
        findViewById<Button>(R.id.btnAyuda).setOnClickListener { ayuda() }
        findViewById<Button>(R.id.btnAmpliar).setOnClickListener { b ->
            // Cámara a pantalla completa: oculta la página; otra vez la muestra
            val completa = web.visibility == View.VISIBLE
            web.visibility = if (completa) View.GONE else View.VISIBLE
            (b as Button).text = if (completa) "⤡" else "⤢"
        }
        ubic.setOnClickListener { pedirUbicacion() }
        findViewById<Button>(R.id.btnMenos).setOnClickListener { js("window.nativeQty && window.nativeQty(-1)") }
        findViewById<Button>(R.id.btnMas).setOnClickListener { js("window.nativeQty && window.nativeQty(1)") }
        val btnTexto = findViewById<Button>(R.id.btnTexto)
        // Toque: enciende o apaga la lectura automática de códigos escritos. Mantener presionado: lee una sola vez.
        // Modo de lectura: Barras/QR · Texto (escrito o impreso) · Los dos. Cada toque pasa al siguiente.
        btnTexto.setOnClickListener {
            modoLectura = (modoLectura + 1) % 3
            textoAuto = modoLectura != 0
            btnTexto.text = NOMBRE_MODO[modoLectura]
            getSharedPreferences("escaner", MODE_PRIVATE).edit().putInt("modoLectura", modoLectura).apply()
            ponerEstado(when (modoLectura) { 1 -> "Modo TEXTO: apunta al código escrito o impreso (también de lado)"; 2 -> "Barras y texto a la vez"; else -> "Modo BARRAS / QR" }, "info")
        }
        btnTexto.setOnLongClickListener {
            pedirTexto.set(true)
            ponerEstado("Leyendo texto… mantén quieto el teléfono", "info")
            true
        }
        val pref = getSharedPreferences("escaner", MODE_PRIVATE)
        modoLectura = if (pref.contains("modoLectura")) pref.getInt("modoLectura", 0) else if (pref.getBoolean("textoAuto", false)) 2 else 0
        textoAuto = modoLectura != 0
        btnTexto.text = NOMBRE_MODO[modoLectura]

        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)
        val cargador = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()
        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            setSupportZoom(false)
        }
        web.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                cargador.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val u = request.url
                if (u.host == "appassets.androidplatform.net") return false
                // Enlaces externos se abren en el navegador
                return try { startActivity(Intent(Intent.ACTION_VIEW, u)); true } catch (e: Exception) { true }
            }
        }
        web.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(
                webView: WebView, filePathCallback: ValueCallback<Array<Uri>>, params: FileChooserParams
            ): Boolean {
                callbackArchivo?.onReceiveValue(null)
                callbackArchivo = filePathCallback
                val esImagen = params.acceptTypes.any { it.startsWith("image") }
                if (esImagen) {
                    val img = Intent(Intent.ACTION_GET_CONTENT).apply { addCategory(Intent.CATEGORY_OPENABLE); type = "image/*" }
                    return try { elegirArchivo.launch(Intent.createChooser(img, "Elige la imagen")); true }
                    catch (e: Exception) { callbackArchivo = null; false }
                }
                val i = Intent(Intent.ACTION_GET_CONTENT).apply {
                    addCategory(Intent.CATEGORY_OPENABLE)
                    type = "*/*"
                    putExtra(
                        Intent.EXTRA_MIME_TYPES, arrayOf(
                            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
                            "application/vnd.ms-excel", "text/csv", "text/comma-separated-values",
                            "text/plain", "application/pdf", "application/octet-stream"
                        )
                    )
                }
                return try { elegirArchivo.launch(Intent.createChooser(i, "Elige el archivo")); true }
                catch (e: Exception) { callbackArchivo = null; false }
            }
        }
        web.addJavascriptInterface(Puente(), "Android")
        // Para que la pistola Bluetooth (teclado) escriba en la página aunque no haya casilla activa
        web.isFocusable = true
        web.isFocusableInTouchMode = true
        web.requestFocus()
        if (savedInstanceState == null) web.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
        else web.restoreState(savedInstanceState)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (panel.visibility == View.VISIBLE) { mostrarPanel(false); return }
                // Primero la página cierra lo que tenga abierto encima (diseño, avisos, Sesión); si no había nada, se vuelve atrás o se sale
                web.evaluateJavascript("(function(){try{return !!(window.appBack&&window.appBack())}catch(e){return false}})()") { r ->
                    if (r == "true") return@evaluateJavascript
                    if (web.canGoBack()) web.goBack() else finish()
                }
            }
        })

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED
        ) permisoAlmacen.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
    }

    override fun onConfigurationChanged(c: android.content.res.Configuration) {
        super.onConfigurationChanged(c)
        js("window.__sysTheme && window.__sysTheme()")
    }

    private fun esOscuro() = (resources.configuration.uiMode and android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES

    override fun onResume() {
        super.onResume()
        // Volvió de dar permiso para instalar apps: sigue con la actualización
        apkPendiente?.let { if (packageManager.canRequestPackageInstalls()) { apkPendiente = null; instalarApk(it) } }
    }

    /* ---------------- impresora ---------------- */

    private val spp: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")

    private fun imprimirRed(ip: String, puerto: Int, datos: ByteArray) {
        require(ip.isNotBlank()) { "falta la IP de la impresora" }
        Socket().use { s ->
            s.connect(InetSocketAddress(ip, puerto), 5000)
            s.soTimeout = 10000
            s.getOutputStream().apply { write(datos); flush() }
            Thread.sleep(300)
        }
    }

    /** Pide el estado a la impresora (~HS en ZPL) y devuelve lo que conteste, o "" si no contesta. */
    private fun consultarRed(ip: String, puerto: Int, orden: ByteArray): String {
        require(ip.isNotBlank()) { "falta la IP de la impresora" }
        Socket().use { s ->
            s.connect(InetSocketAddress(ip, puerto), 4000)
            s.soTimeout = 2500
            s.getOutputStream().apply { write(orden); flush() }
            val entrada = s.getInputStream(); val buf = ByteArray(1024); val out = StringBuilder(); var etx = 0
            try {
                while (etx < 3) {
                    val n = entrada.read(buf); if (n <= 0) break
                    for (i in 0 until n) { if (buf[i].toInt() == 3) etx++; out.append((buf[i].toInt() and 0xFF).toChar()) }
                }
            } catch (e: java.net.SocketTimeoutException) { /* contestó a medias o no contesta */ }
            return out.toString()
        }
    }

    @SuppressLint("MissingPermission")
    private fun imprimirBt(direccion: String, datos: ByteArray) {
        require(direccion.isNotBlank()) { "elige la impresora Bluetooth" }
        val ad = (getSystemService(BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
            ?: throw IllegalStateException("este teléfono no tiene Bluetooth")
        if (!ad.isEnabled) throw IllegalStateException("enciende el Bluetooth")
        val sock = ad.getRemoteDevice(direccion).createRfcommSocketToServiceRecord(spp)
        sock.use {
            it.connect()
            it.outputStream.write(datos)
            it.outputStream.flush()
            // Si se cierra enseguida algunas impresoras cortan el último trabajo
            Thread.sleep(800)
        }
    }

    /* ---------------- actualizaciones ---------------- */

    private fun archivoActualizacion() = File(cacheDir, "actualizacion.apk")

    /**
     * Instala con PackageInstaller. En Android 12 o más nuevo, una vez que la app se actualizó a sí misma
     * la primera vez, las siguientes actualizaciones se instalan sin preguntar.
     */
    private fun instalarApk(f: File) {
        if (!packageManager.canRequestPackageInstalls()) {
            apkPendiente = f
            Toast.makeText(this, "Permite instalar apps de esta fuente y vuelve atrás", Toast.LENGTH_LONG).show()
            startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:$packageName")))
            return
        }
        try {
            val pi = packageManager.packageInstaller
            val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
            params.setAppPackageName(packageName)
            if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            val id = pi.createSession(params)
            pi.openSession(id).use { sesion ->
                f.inputStream().use { entrada ->
                    sesion.openWrite("validador.apk", 0, f.length()).use { salida ->
                        entrada.copyTo(salida)
                        sesion.fsync(salida)
                    }
                }
                val aviso = PendingIntent.getBroadcast(
                    this, id, Intent(this, Instalacion::class.java),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
                )
                sesion.commit(aviso.intentSender)
            }
        } catch (e: Exception) {
            // Si PackageInstaller falla, se usa el instalador de siempre
            val uri = FileProvider.getUriForFile(this, "$packageName.files", f)
            startActivity(
                Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            )
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        web.saveState(outState)
    }

    override fun onDestroy() {
        super.onDestroy()
        proveedor?.unbindAll()
        lectorBarras.close()
        lectorTexto.close()
        fino.cerrar()
        tono?.release()
        hilo.shutdown()
    }

    /* ---------------- cámara ---------------- */

    private fun mostrarPanel(ver: Boolean) {
        if (ver) {
            panel.visibility = View.VISIBLE
            ultimaDeteccion = System.currentTimeMillis()
            ultimoValor = ""; ultimoVisto = 0L; candidato = ""; candidatoTiempo = 0L
            fino.reiniciar()
            ponerEstado("Apunta a la barra dentro del marco", "info")
            principal.removeCallbacks(vigilante); principal.postDelayed(vigilante, 2000)
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) iniciarCamara()
            else permisoCamara.launch(Manifest.permission.CAMERA)
        } else {
            proveedor?.unbindAll()
            camara = null
            linterna = false
            btnLuz.text = "Linterna"
            principal.removeCallbacks(vigilante)
            fino.parar(); candidato = ""
            pista.visibility = View.GONE
            panel.visibility = View.GONE
            web.visibility = View.VISIBLE
            findViewById<Button>(R.id.btnAmpliar).text = "⤢"
            web.requestFocus()
            js("window.nativeScanClosed && window.nativeScanClosed()")
        }
    }

    private fun iniciarCamara() {
        val futuro = ProcessCameraProvider.getInstance(this)
        futuro.addListener({
            val p = futuro.get()
            proveedor = p
            val preview = Preview.Builder().build().also { it.setSurfaceProvider(vista.surfaceProvider) }
            // 1280x720 lee mejor las barras pequeñas o lejanas que la resolución por defecto
            val resolucion = ResolutionSelector.Builder()
                .setResolutionStrategy(ResolutionStrategy(Size(1280, 720), ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER))
                .build()
            val analisis = ImageAnalysis.Builder()
                .setResolutionSelector(resolucion)
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build()
                .also { it.setAnalyzer(hilo) { img -> analizar(img) } }
            try {
                p.unbindAll()
                camara = p.bindToLifecycle(this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analisis)
            } catch (e: Exception) {
                ponerEstado("No se pudo abrir la cámara: ${e.message}", "bad")
            }
        }, ContextCompat.getMainExecutor(this))
    }

    @androidx.annotation.OptIn(ExperimentalGetImage::class)
    private fun analizar(proxy: ImageProxy) {
        val media = proxy.image
        if (media == null) { proxy.close(); return }
        val imagen = InputImage.fromMediaImage(media, proxy.imageInfo.rotationDegrees)
        val rot = proxy.imageInfo.rotationDegrees
        val ancho = if (rot == 90 || rot == 270) proxy.height else proxy.width
        val alto = if (rot == 90 || rot == 270) proxy.width else proxy.height
        marco.anchoImg = ancho; marco.altoImg = alto

        val ahoraA = System.currentTimeMillis()
        val manual = pedirTexto.getAndSet(false)
        if (ahoraA - (aspecto?.t ?: 0L) > 450) try { aspecto = medirVista(proxy, rot, marco.zona(ancho, alto)) } catch (e: Exception) { }
        if (textoAuto || manual) fino.mirar(proxy, manual, marco.zona(ancho, alto)) { json ->
            // Letra muy pequeña en el marco: hay que acercar la cámara
            try { val ls = JSONObject(json.toString()).getJSONArray("lines"); var h = 0.0; for (i in 0 until ls.length()) h = maxOf(h, ls.getJSONObject(i).optDouble("h", 0.0))
                  if (ls.length() > 0 && h < LETRA_CHICA) letraChica = System.currentTimeMillis() else if (ls.length() > 0) letraChica = 0L } catch (e: Exception) { }
            js("window.nativeFine && window.nativeFine($json)") }
        // Texto automático: solo cuando no se ha visto una barra en el último segundo y medio, una vez por segundo
        val soloTexto = modoLectura == 1
        val auto = !manual && textoAuto && (soloTexto && ahoraA - ultimoOcr > 450 || !soloTexto && ahoraA - ultimaDeteccion > 1500 && ahoraA - ultimoOcr > 700)
        if (manual || auto) {
            ultimoOcr = ahoraA
            // Lo escrito de lado también se lee: cada lectura automática prueba otra orientación (derecho, girado a un lado y al otro)
            val extra = if (manual) 0 else listOf(0, 90, 270)[(giroOcr++) % 3]
            val img = if (extra == 0) imagen else InputImage.fromMediaImage(media, (rot + extra) % 360)
            lectorTexto.process(img)
                .addOnSuccessListener { t ->
                    val lineas = JSONArray()
                    // Derecho: solo el texto dentro del marco. Girado: todo lo leído (el marco no aplica a la imagen girada)
                    // Solo lo que está dentro del marco. En la imagen girada se devuelve cada renglón a su lugar en la imagen derecha
                    fun enMarco(bb: android.graphics.Rect?): Boolean {
                        if (bb == null) return false
                        if (extra == 0) return marco.dentro(bb)
                        val cx = bb.exactCenterX(); val cy = bb.exactCenterY()
                        val (x, y) = if (extra == 90) Pair(cy, alto - cx) else Pair(ancho - cy, cx)
                        return marco.dentro(android.graphics.Rect(x.toInt() - 1, y.toInt() - 1, x.toInt() + 1, y.toInt() + 1))
                    }
                    t.textBlocks.forEach { b -> b.lines.forEach { if (enMarco(it.boundingBox)) lineas.put(it.text) } }
                    if (manual) {
                        if (lineas.length() == 0) ponerEstado("No se ve texto dentro del marco: acércate y vuelve a intentar", "bad")
                        else js("window.nativeText && window.nativeText($lineas)")
                    } else if (lineas.length() > 0) js("window.nativeTextAuto && window.nativeTextAuto($lineas)")
                }
                .addOnFailureListener { if (manual) ponerEstado("No se pudo leer el texto", "bad") }
                .addOnCompleteListener { proxy.close() }
            return
        }
        // Modo texto: no se buscan barras (no se cambia lo leído por una barra cercana)
        if (soloTexto) { proxy.close(); return }

        lectorBarras.process(imagen)
            .addOnSuccessListener { lista ->
                // Solo cuentan las barras dentro del marco: una etiqueta de al lado no se lee por error
                // (si no hay ninguna dentro, se sigue leyendo el texto de la etiqueta). Si hay varias, la más cercana al centro
                val todas = lista.filter { !it.rawValue.isNullOrBlank() }
                val validas = todas.filter { marco.dentro(it.boundingBox) }
                if (validas.isEmpty() && todas.any { esCodigo(it) }) {
                    val ahora = System.currentTimeMillis()
                    if (ahora - avisoFuera > 4000) { avisoFuera = ahora; ponerEstado("Hay una barra fuera del marco: no se lee. Pon dentro del marco la etiqueta que quieres validar", "info") }
                }
                val b = validas.filter { esCodigo(it) }.minByOrNull { bc ->
                    val r = bc.boundingBox ?: return@minByOrNull Float.MAX_VALUE
                    val dx = r.exactCenterX() - ancho / 2f
                    val dy = r.exactCenterY() - alto / 2f
                    dx * dx + dy * dy
                }
                if (b == null && validas.isNotEmpty()) {
                    // Solo había QR/barras que no son códigos (enlaces, Wi-Fi, textos): se ignoran con un aviso
                    val ahora = System.currentTimeMillis()
                    if (ahora - avisoIgnorado > 3000) { avisoIgnorado = ahora; ponerEstado("Se ignoró un QR o barra que no es código (enlace o texto)", "info") }
                }
                if (b != null) {
                    ultimaDeteccion = System.currentTimeMillis()
                    val v = b.rawValue!!.trim().removePrefix("*").removeSuffix("*")
                    val ahora = System.currentTimeMillis()
                    // La misma etiqueta sigue frente a la cámara: no se vuelve a leer hasta que salga de la vista
                    if (v == ultimoValor && ahora - ultimoVisto < 1500) {
                        ultimoVisto = ahora
                        marco.mostrarBarra(b.boundingBox)
                        return@addOnSuccessListener
                    }
                    // Se acepta cuando dos cuadros seguidos leen lo mismo: evita lecturas falsas de barras dañadas
                    if (v == candidato && ahora - candidatoTiempo < 1200) {
                        candidato = ""
                        if (recibido(v, formato(b.format))) marco.mostrarBarra(b.boundingBox)
                    } else {
                        candidato = v; candidatoTiempo = ahora
                        marco.mostrarBarra(b.boundingBox)
                    }
                }
            }
            .addOnCompleteListener { proxy.close() }
    }

    private fun esCodigo(b: Barcode): Boolean {
        if (!filtroCodigos) return true
        val v = b.rawValue?.trim() ?: return false
        val tiposNo = setOf(Barcode.TYPE_URL, Barcode.TYPE_EMAIL, Barcode.TYPE_PHONE, Barcode.TYPE_SMS, Barcode.TYPE_WIFI,
            Barcode.TYPE_GEO, Barcode.TYPE_CONTACT_INFO, Barcode.TYPE_CALENDAR_EVENT, Barcode.TYPE_DRIVER_LICENSE)
        if (b.valueType in tiposNo) return false
        if (v.contains("://") || v.startsWith("www.", true) || v.contains('\n') || v.contains('\t')) return false
        if (v.length > 48 || v.count { it == ' ' } > 3) return false
        return true
    }

    private fun recibido(valor: String, fmt: String): Boolean {
        val ahora = System.currentTimeMillis()
        if (ahora - ultimoTiempo < 700) return false
        ultimoValor = valor
        ultimoTiempo = ahora
        ultimoVisto = ahora
        tono?.startTone(ToneGenerator.TONE_PROP_BEEP, 120)
        runOnUiThread { pista.visibility = View.GONE }
        ponerEstado("Leído: $valor · validando…", "info")
        js("window.nativeScan && window.nativeScan(${JSONObject.quote(valor)}, ${JSONObject.quote(fmt)})")
        return true
    }

    /** Si pasan unos segundos sin ver ninguna barra, da una pista. */
    private val vigilante = object : Runnable {
        override fun run() {
            if (panel.visibility != View.VISIBLE) return
            val quieto = System.currentTimeMillis() - ultimaDeteccion > 6000
            if (quieto) {
                val t = consejo()
                if (pista.visibility != View.VISIBLE || pista.text != t) { pista.text = t; pista.visibility = View.VISIBLE }
            } else pista.visibility = View.GONE
            marco.setBuscando(true)
            principal.postDelayed(this, 2000)
        }
    }

    /** El consejo que más ayuda según cómo se ve la etiqueta: reflejo, oscuridad, desenfoque o letra pequeña */
    private fun consejo(): String {
        val v = aspecto?.takeIf { System.currentTimeMillis() - it.t < 3000 }
        val hayAlgo = v != null && v.contraste > 40f
        return when {
            v != null && hayAlgo && v.quemado > QUEMADO -> "Hay reflejo en la etiqueta: inclina un poco el teléfono" + if (linterna) " o apaga la linterna" else ""
            v != null && v.brillo < OSCURO -> if (linterna) "Está oscuro: acerca la etiqueta a la linterna" else "Está oscuro: enciende la linterna"
            System.currentTimeMillis() - letraChica < 6000 -> "La letra se ve pequeña: acerca más la cámara"
            v != null && hayAlgo && v.nitidez < BORROSO -> "Se ve borroso: toca la etiqueta para enfocar y no muevas el teléfono"
            linterna -> "No veo una barra: acércala al marco o toca para enfocar"
            else -> "No veo una barra: acércala al marco, toca para enfocar o usa la linterna"
        }
    }

    /**
     * Mide el marco en la imagen de la cámara (plano de brillo): brillo medio, cuánto está quemado de blanco,
     * contraste y nitidez de los bordes. La nitidez no depende del ruido: se promedia de 2 en 2 antes de medir.
     */
    private fun medirVista(p: ImageProxy, rot: Int, zona: android.graphics.Rect?): Vista {
        val pl = p.planes[0]; val buf = pl.buffer; val fila = pl.rowStride; val paso = pl.pixelStride; val W = p.width; val H = p.height
        // Zona (en la imagen derecha) llevada a la imagen del sensor
        val uw = if (rot == 90 || rot == 270) H else W; val uh = if (rot == 90 || rot == 270) W else H
        val z = zona ?: android.graphics.Rect(uw * 3 / 10, uh * 3 / 10, uw * 7 / 10, uh * 7 / 10)
        fun sx(u: Int, v: Int) = when (rot) { 90 -> v; 270 -> W - 1 - v; 180 -> W - 1 - u; else -> u }
        fun sy(u: Int, v: Int) = when (rot) { 90 -> H - 1 - u; 270 -> u; 180 -> H - 1 - v; else -> v }
        val x0 = minOf(sx(z.left, z.top), sx(z.right - 1, z.bottom - 1)).coerceIn(0, W - 2); val x1 = maxOf(sx(z.left, z.top), sx(z.right - 1, z.bottom - 1)).coerceIn(x0 + 2, W)
        val y0 = minOf(sy(z.left, z.top), sy(z.right - 1, z.bottom - 1)).coerceIn(0, H - 2); val y1 = maxOf(sy(z.left, z.top), sy(z.right - 1, z.bottom - 1)).coerceIn(y0 + 2, H)
        // Promedio de 2×2 (cada 2 px): quita el ruido del sensor
        val ew = (x1 - x0) / 2; val eh = (y1 - y0) / 2; if (ew < 8 || eh < 8) return Vista(128f, 0f, 0f, 1f, System.currentTimeMillis())
        val e = IntArray(ew * eh); val hist = IntArray(256); var suma = 0L; var quem = 0
        for (j in 0 until eh) for (i in 0 until ew) {
            val o = (y0 + 2 * j) * fila + (x0 + 2 * i) * paso
            val a = buf.get(o).toInt() and 255; val b = buf.get(o + paso).toInt() and 255; val c = buf.get(o + fila).toInt() and 255; val d = buf.get(o + fila + paso).toInt() and 255
            val m = (a + b + c + d) / 4; e[j * ew + i] = m; hist[m]++; suma += m; if (maxOf(maxOf(a, b), maxOf(c, d)) >= 250) quem++
        }
        val n = ew * eh
        fun pct(h: IntArray, tot: Int, q: Float): Int { var acc = 0; val lim = (tot * q).toInt(); for (k in h.indices) { acc += h[k]; if (acc > lim) return k }; return h.size - 1 }
        val cont = (pct(hist, n, .95f) - pct(hist, n, .05f)).toFloat()
        // Bordes: el 1 % de los cambios más fuertes (a 4 px), comparado con el contraste
        val hg = IntArray(256); var tg = 0
        for (j in 0 until eh) for (i in 0 until ew) { val v = e[j * ew + i]
            if (i + 2 < ew) { hg[kotlin.math.abs(e[j * ew + i + 2] - v)]++; tg++ }
            if (j + 2 < eh) { hg[kotlin.math.abs(e[(j + 2) * ew + i] - v)]++; tg++ } }
        val fuerte = pct(hg, tg, .99f).toFloat()
        return Vista(suma.toFloat() / n, quem.toFloat() / n, cont, fuerte / (cont + 8f), System.currentTimeMillis())
    }

    /** Tocar enfoca en ese punto; pellizcar hace zoom. */
    @SuppressLint("ClickableViewAccessibility")
    private fun configurarGestos() {
        val zoom = ScaleGestureDetector(this, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(d: ScaleGestureDetector): Boolean {
                val c = camara ?: return true
                val actual = c.cameraInfo.zoomState.value?.zoomRatio ?: 1f
                c.cameraControl.setZoomRatio(actual * d.scaleFactor)
                return true
            }
        })
        marco.setOnTouchListener { v, e ->
            zoom.onTouchEvent(e)
            if (e.action == MotionEvent.ACTION_UP && !zoom.isInProgress) {
                val c = camara
                if (c != null) {
                    val punto = vista.meteringPointFactory.createPoint(e.x, e.y)
                    c.cameraControl.startFocusAndMetering(
                        FocusMeteringAction.Builder(punto).setAutoCancelDuration(4, TimeUnit.SECONDS).build()
                    )
                }
                v.performClick()
            }
            true
        }
    }

    /** Tocar la ubicación arriba a la derecha permite escribirla sin salir de la cámara. */
    private fun pedirUbicacion() {
        val campo = android.widget.EditText(this).apply {
            hint = "Ej. A02B0517"
            inputType = android.text.InputType.TYPE_CLASS_TEXT or android.text.InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS
            setSingleLine()
            val actual = ubic.text.toString().removePrefix("📍").trim()
            if (actual.isNotEmpty() && actual != "Sin ubicación") setText(actual)
        }
        val contenedor = android.widget.FrameLayout(this).apply {
            val p = (20 * resources.displayMetrics.density).toInt()
            setPadding(p, p / 2, p, 0); addView(campo)
        }
        AlertDialog.Builder(this)
            .setTitle("Ubicación")
            .setView(contenedor)
            .setPositiveButton("Aceptar") { _, _ ->
                val v = campo.text.toString().trim().uppercase()
                if (v.isNotEmpty()) js("window.nativeSetLoc && window.nativeSetLoc(${JSONObject.quote(v)})")
            }
            .setNegativeButton("Cancelar", null)
            .show()
        campo.requestFocus()
    }

    private fun ayuda() {
        AlertDialog.Builder(this)
            .setTitle("Cómo escanear")
            .setMessage(
                "• Pon la barra dentro del marco, a 10–20 cm. Cuando la ve, aparece un recuadro sobre ella.\n" +
                "• Pita al leer. Luego el marco y la tarjeta cambian de color:\n" +
                "   Verde: existe (registrado o convertido)\n" +
                "   Ámbar: hay que elegir abajo, o ya estaba en otra ubicación\n" +
                "   Rojo: no está en la base o la etiqueta impresa está mal\n" +
                "   Azul: se tomó como ubicación\n" +
                "• Toca la pantalla para enfocar y pellizca para acercar. ⤢ pone la cámara en pantalla completa.\n" +
                "• Toca la ubicación (arriba a la derecha) para escribirla sin salir de la cámara.\n" +
                "• Con poca luz usa Linterna.\n" +
                "• Botón de modo (toca para cambiar): Barras = solo barras y QR · Texto = solo códigos escritos o impresos, también de lado · Barras+Texto = los dos. Mantén presionado para leer el texto una sola vez.\n" +
                "• En modo Texto acerca el código para que llene el marco y usa buena luz; la letra a mano clara se lee mejor.\n" +
                "• Si el texto está borroso o escrito a mano, espera unos segundos con la etiqueta en el marco: entra el segundo lector (se descarga una vez en Más › Escaneo).\n" +
                "• Una etiqueta se lee una sola vez mientras siga frente a la cámara. Para volver a leerla, sácala de la vista un segundo."
            )
            .setPositiveButton("Entendido", null)
            .show()
    }

    private fun formato(f: Int): String = when (f) {
        Barcode.FORMAT_CODE_128 -> "code_128"
        Barcode.FORMAT_CODE_39 -> "code_39"
        Barcode.FORMAT_CODE_93 -> "code_93"
        Barcode.FORMAT_CODABAR -> "codabar"
        Barcode.FORMAT_EAN_13 -> "ean_13"
        Barcode.FORMAT_EAN_8 -> "ean_8"
        Barcode.FORMAT_UPC_A -> "upc_a"
        Barcode.FORMAT_UPC_E -> "upc_e"
        Barcode.FORMAT_ITF -> "itf"
        Barcode.FORMAT_QR_CODE -> "qr_code"
        Barcode.FORMAT_DATA_MATRIX -> "data_matrix"
        Barcode.FORMAT_PDF417 -> "pdf417"
        Barcode.FORMAT_AZTEC -> "aztec"
        else -> ""
    }

    private fun ponerEstado(texto: String, tipo: String) = runOnUiThread {
        titulo.text = texto
        codigo.visibility = View.GONE; desc.visibility = View.GONE; extra.visibility = View.GONE
        franja.setBackgroundColor(Marco.colorDe(tipo))
        if (tipo != "info") marco.resultado(tipo)
    }

    /** Tarjeta completa del resultado que manda la página. */
    private fun mostrarTarjeta(j: JSONObject) = runOnUiThread {
        val tipo = j.optString("kind", "info")
        titulo.text = j.optString("title")
        fun poner(t: TextView, v: String) { t.text = v; t.visibility = if (v.isBlank()) View.GONE else View.VISIBLE }
        poner(codigo, j.optString("code"))
        poner(desc, j.optString("desc"))
        poner(extra, j.optString("extra"))
        val ex = findViewById<TextView>(R.id.existencia)
        if (j.has("exist") && !j.isNull("exist") && j.optString("code").isNotBlank()) {
            val n = j.optDouble("exist", 0.0)
            ex.text = "Exist. " + (if (n % 1.0 == 0.0) n.toLong().toString() else n.toString())
            ex.background.mutate().setTint(Color.parseColor(if (n > 0) "#E60B6B35" else "#E6B3261E"))
            ex.visibility = View.VISIBLE
        } else ex.visibility = View.GONE
        findViewById<View>(R.id.filaCantidad).visibility = if (j.optString("code").isNotBlank() && tipo != "loc" && tipo != "bad") View.VISIBLE else View.GONE
        val l = j.optString("loc")
        ubic.text = if (l.isBlank()) "Sin ubicación" else "📍 $l"
        franja.setBackgroundColor(Marco.colorDe(tipo))
        marco.resultado(tipo)
        if (j.optBoolean("count", true)) {
            nTotal++
            when (tipo) { "ok" -> nOk++; "warn" -> nWarn++; "bad" -> nBad++ }
            contador.text = "$nTotal escaneados · ✓ $nOk · ! $nWarn · ✗ $nBad"
        }
        avisarResultado(tipo)
    }

    /** Sonido y vibración de cada resultado, según los ajustes */
    private fun avisarResultado(tipo: String) {
        when (tipo) {
            "bad" -> { vibrar(longArrayOf(0, 120, 80, 120)); tono?.startTone(ToneGenerator.TONE_PROP_NACK, 250) }
            "warn" -> { vibrar(longArrayOf(0, 200)); if (tonosDistintos) tono?.startTone(ToneGenerator.TONE_PROP_PROMPT, 200) }
            "ok" -> { vibrar(longArrayOf(0, 40)); if (tonosDistintos) tono?.startTone(ToneGenerator.TONE_PROP_ACK, 150) }
            "loc" -> vibrar(longArrayOf(0, 30, 60, 30))
        }
    }

    @Suppress("DEPRECATION")
    private fun vibrador(): Vibrator? =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S)
            (getSystemService(VIBRATOR_MANAGER_SERVICE) as? VibratorManager)?.defaultVibrator
        else getSystemService(VIBRATOR_SERVICE) as? Vibrator

    private fun vibrar(patron: LongArray) {
        if (!vibraOn) return
        try { vibrador()?.vibrate(VibrationEffect.createWaveform(patron, -1)) } catch (e: Exception) { }
    }

    private fun js(codigo: String) = runOnUiThread { web.evaluateJavascript(codigo, null) }

    /* ---------------- archivos ---------------- */

    private fun guardar(nombre: String, bytes: ByteArray, mime: String): Uri {
        val limpio = nombre.replace(Regex("[\\\\/:*?\"<>|]"), "_")
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val carpeta = Environment.DIRECTORY_DOWNLOADS + "/Validador/"
            val col = MediaStore.Downloads.EXTERNAL_CONTENT_URI
            // Si ya existe un archivo con ese nombre (hecho por esta app) se reemplaza: así LabelMatrix siempre abre el mismo
            val existente = contentResolver.query(
                col, arrayOf(MediaStore.MediaColumns._ID),
                "${MediaStore.MediaColumns.DISPLAY_NAME}=? AND ${MediaStore.MediaColumns.RELATIVE_PATH}=?",
                arrayOf(limpio, carpeta), null
            )?.use { c -> if (c.moveToFirst()) ContentUris.withAppendedId(col, c.getLong(0)) else null }
            val uri = existente ?: contentResolver.insert(col, ContentValues().apply {
                put(MediaStore.MediaColumns.DISPLAY_NAME, limpio)
                put(MediaStore.MediaColumns.MIME_TYPE, mime)
                put(MediaStore.MediaColumns.RELATIVE_PATH, carpeta)
            }) ?: throw IllegalStateException("No se pudo crear el archivo")
            contentResolver.openOutputStream(uri, "wt")?.use { it.write(bytes) }
                ?: throw IllegalStateException("No se pudo escribir el archivo")
            uri
        } else {
            @Suppress("DEPRECATION")
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Validador")
            dir.mkdirs()
            val f = File(dir, limpio)
            f.writeBytes(bytes)
            FileProvider.getUriForFile(this, "$packageName.files", f)
        }
    }

    private fun ofrecerArchivo(uri: Uri, nombre: String, mime: String) = runOnUiThread {
        AlertDialog.Builder(this)
            .setTitle("Archivo guardado")
            .setMessage("Está en Descargas › Validador › $nombre\n\nPuedes compartirlo para pasarlo a la PC de LabelMatrix (WhatsApp, correo, Drive…).")
            .setPositiveButton("Compartir") { _, _ ->
                val i = Intent(Intent.ACTION_SEND).apply {
                    type = mime
                    putExtra(Intent.EXTRA_STREAM, uri)
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
                startActivity(Intent.createChooser(i, "Compartir $nombre"))
            }
            .setNeutralButton("Abrir") { _, _ ->
                try {
                    startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                } catch (e: Exception) {
                    Toast.makeText(this, "No hay una app para abrir este archivo", Toast.LENGTH_LONG).show()
                }
            }
            .setNegativeButton("Listo", null)
            .show()
    }

    /* ---------------- puente con la página ---------------- */

    inner class Puente {
        /** La pantalla de carga de la app ya está dibujada: se quita la del sistema */
        @JavascriptInterface fun splashReady() { cargaLista = true }

        /** Altura (en px de la página) del centro de la pantalla completa: ahí pone Android el logo de inicio */
        @JavascriptInterface fun splashCenter(): Float {
            val alto = if (Build.VERSION.SDK_INT >= 30) windowManager.currentWindowMetrics.bounds.height() else resources.displayMetrics.heightPixels
            return (alto / 2f - webArriba) / resources.displayMetrics.density
        }

        /** Si el teléfono está en modo oscuro (para la Apariencia: Automático) */
        @JavascriptInterface fun isDark(): Boolean = esOscuro()

        /** Leer una foto: fuente = "camara" | "galeria". Responde en window.nativePhoto({barcodes,lines}) */
        @JavascriptInterface fun photoRead(fuente: String) = runOnUiThread {
            try {
                if (fuente == "camara") {
                    if (ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) abrirCamaraFoto()
                    else permisoFoto.launch(Manifest.permission.CAMERA)
                } else elegirFoto.launch("image/*")
            } catch (e: Exception) { js("window.nativePhoto && window.nativePhoto(${JSONObject().put("err", e.message ?: e.toString())})") }
        }
        /** Segundo lector: "ok" (listo), "none" (falta descargarlo), "old" (hay uno nuevo), "bajando" o "no" (este teléfono no puede) */
        @JavascriptInterface fun fineState(): String = fino.estado()
        /** Descarga el segundo lector. Avisa en window.nativeFineDown({pct} | {ok} | {err}) */
        @JavascriptInterface fun fineDownload() = fino.descargar { j -> js("window.nativeFineDown && window.nativeFineDown($j)") }
        @JavascriptInterface fun fineDelete() = fino.borrar()
        /** La página ya encontró el código: el segundo lector espera este tiempo antes de volver a mirar */
        @JavascriptInterface fun fineHold(ms: Int) = fino.esperar(ms.toLong())
        /** Lee otra vez, con el segundo lector, la última foto tomada o elegida. Responde en window.nativeFine */
        @JavascriptInterface fun finePhoto() {
            val b = ultimaFoto
            if (b == null) js("window.nativeFine && window.nativeFine({src:'foto',err:'No hay foto'})")
            else fino.foto(b) { json -> js("window.nativeFine && window.nativeFine($json)") }
        }

        @JavascriptInterface fun openScanner() = runOnUiThread { mostrarPanel(true) }
        @JavascriptInterface fun setScanFilter(on: Boolean) { filtroCodigos = on }
        @JavascriptInterface fun setSound(nivel: String, distintos: Boolean, vibra: Boolean) = runOnUiThread {
            sonidoNivel = nivel; tonosDistintos = distintos; vibraOn = vibra
            try { tono?.release() } catch (e: Exception) { }
            val vol = when (nivel) { "high" -> 100; "low" -> 35; "off" -> 0; else -> 80 }
            tono = if (vol == 0) null else try { ToneGenerator(AudioManager.STREAM_NOTIFICATION, vol) } catch (e: Exception) { null }
        }
        @JavascriptInterface fun testSound(tipo: String) = runOnUiThread { avisarResultado(tipo) }
        @JavascriptInterface fun setKeepScreen(on: Boolean) = runOnUiThread {
            if (on) window.addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            else window.clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
        @JavascriptInterface fun closeScanner() = runOnUiThread { mostrarPanel(false) }

        /** Mensaje del resultado sobre la cámara. tipo: ok | warn | bad | loc | info */
        @JavascriptInterface fun scanStatus(texto: String, tipo: String) {
            ponerEstado(texto, tipo)
            if (tipo != "info") avisarResultado(tipo)
        }

        /** Resultado completo: {kind,title,code,desc,extra,loc,count} */
        @JavascriptInterface fun scanResult(json: String) {
            try { mostrarTarjeta(JSONObject(json)) } catch (e: Exception) { }
        }

        @JavascriptInterface fun setLocation(loc: String) = runOnUiThread {
            ubic.text = if (loc.isBlank()) "Sin ubicación" else "📍 $loc"
        }

        @JavascriptInterface fun saveFile(nombre: String, base64: String, mime: String): String = try {
            val bytes = Base64.decode(base64, Base64.DEFAULT)
            val uri = guardar(nombre, bytes, mime)
            ofrecerArchivo(uri, nombre, mime)
            "OK"
        } catch (e: Exception) {
            "ERROR:" + (e.message ?: "desconocido")
        }

        @JavascriptInterface fun shareText(texto: String) = runOnUiThread {
            val i = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_TEXT, texto) }
            startActivity(Intent.createChooser(i, "Compartir resumen"))
        }

        /** Pitido corto cuando la página acepta un código leído como texto. */
        @JavascriptInterface fun beep() { tono?.startTone(ToneGenerator.TONE_PROP_BEEP, 120) }

        /** Sonido de impresión generado aquí (el audio de la página no suena en todos los teléfonos). kind: sent, done, err */
        @JavascriptInterface fun printSound(kind: String) {
            if (sonidoNivel == "off") return
            val amp = when (sonidoNivel) { "high" -> 0.95; "low" -> 0.3; else -> 0.75 }
            Thread {
                try {
                    val notas = when (kind) {
                        "done" -> listOf(784.0 to 110, 988.0 to 110, 1319.0 to 260)
                        "err" -> listOf(330.0 to 230, 220.0 to 420)
                        else -> listOf(660.0 to 100, 990.0 to 160)
                    }
                    val sr = 44100
                    val pcm = ArrayList<Short>()
                    for ((f, ms) in notas) {
                        val n = sr * ms / 1000
                        for (i in 0 until n) {
                            val ataque = minOf(1.0, i / (sr * 0.008))
                            val caida = Math.pow(1.0 - i.toDouble() / n, 1.6)
                            var v = Math.sin(2 * Math.PI * f * i / sr)
                            if (kind == "err") v = if (v >= 0) 0.6 else -0.6
                            pcm.add((v * ataque * caida * amp * Short.MAX_VALUE).toInt().toShort())
                        }
                        repeat(sr * 25 / 1000) { pcm.add(0.toShort()) }
                    }
                    val datos = pcm.toShortArray()
                    val pista = AudioTrack.Builder()
                        .setAudioAttributes(AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                        .setAudioFormat(AudioFormat.Builder().setSampleRate(sr)
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                        .setTransferMode(AudioTrack.MODE_STATIC)
                        .setBufferSizeInBytes(datos.size * 2).build()
                    pista.write(datos, 0, datos.size)
                    pista.play()
                    Thread.sleep(datos.size * 1000L / sr + 150)
                    pista.release()
                } catch (e: Exception) {
                    // Respaldo: el mismo tono del escáner, que sí suena
                    val t = when (kind) { "err" -> ToneGenerator.TONE_PROP_NACK; "done" -> ToneGenerator.TONE_PROP_ACK; else -> ToneGenerator.TONE_PROP_BEEP2 }
                    tono?.startTone(t, 400)
                }
            }.start()
        }

        @JavascriptInterface fun version(): String = BuildConfig.VERSION_NAME
        @JavascriptInterface fun versionCode(): String = BuildConfig.VERSION_CODE.toString()
        // Marca y modelo del teléfono (p. ej. "Honor X7c"), para mostrar en qué equipo se hizo cada cosa
        @JavascriptInterface fun deviceName(): String { val f = Build.MANUFACTURER.orEmpty().trim(); val m = Build.MODEL.orEmpty().trim()
            val marca = f.lowercase().replaceFirstChar { it.uppercase() }
            return if (m.lowercase().startsWith(f.lowercase())) m else "$marca $m".trim() }

        /** Impresoras emparejadas: {"devices":[{name,address}]} o {"error":"..."} */
        @SuppressLint("MissingPermission")
        @JavascriptInterface fun btDevices(): String {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S &&
                ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED
            ) {
                runOnUiThread { permisoBt.launch(Manifest.permission.BLUETOOTH_CONNECT) }
                return JSONObject().put("error", "Acepta el permiso de Bluetooth y vuelve a tocar “Buscar Bluetooth”.").toString()
            }
            val ad = (getSystemService(BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
                ?: return JSONObject().put("error", "Este teléfono no tiene Bluetooth.").toString()
            if (!ad.isEnabled) return JSONObject().put("error", "Enciende el Bluetooth y vuelve a tocar “Buscar Bluetooth”.").toString()
            val lista = JSONArray()
            return try {
                ad.bondedDevices.forEach { d -> lista.put(JSONObject().put("name", d.name ?: d.address).put("address", d.address)) }
                JSONObject().put("devices", lista).toString()
            } catch (e: SecurityException) {
                JSONObject().put("error", "Falta el permiso de Bluetooth.").toString()
            }
        }

        /** Manda texto ZPL/TSPL a la impresora en segundo plano y avisa con nativePrintDone(id, "OK" | "ERROR:...") */
        @JavascriptInterface fun printRaw(id: String, conexion: String, datos: String) {
            Thread {
                val res = try {
                    val c = JSONObject(conexion)
                    val bytes = datos.toByteArray(Charsets.UTF_8)
                    if (c.optString("conn") == "bt") imprimirBt(c.optString("bt"), bytes)
                    else imprimirRed(c.optString("ip"), c.optInt("port", 9100), bytes)
                    "OK"
                } catch (e: Exception) {
                    "ERROR:" + (e.message ?: e.javaClass.simpleName)
                }
                js("window.nativePrintDone && window.nativePrintDone(${JSONObject.quote(id)}, ${JSONObject.quote(res)})")
            }.start()
        }

        /** Estado de la impresora por red: responde en window.nativePrintStatus(id, texto). */
        @JavascriptInterface fun printerStatus(id: String, conexion: String) {
            Thread {
                val res = try {
                    val c = JSONObject(conexion)
                    if (c.optString("conn") == "bt") "ERROR:solo por red"
                    else "OK:" + consultarRed(c.optString("ip"), c.optInt("port", 9100), "~HS".toByteArray(Charsets.US_ASCII))
                } catch (e: Exception) { "ERROR:" + (e.message ?: e.javaClass.simpleName) }
                js("window.nativePrintStatus && window.nativePrintStatus(${JSONObject.quote(id)}, ${JSONObject.quote(res)})")
            }.start()
        }

        /** Lee un archivo de internet (el JSON de versión). Corre fuera del hilo principal. */
        @JavascriptInterface fun httpGet(url: String): String = try {
            val c = URL(url).openConnection() as HttpURLConnection
            c.connectTimeout = 8000; c.readTimeout = 8000
            c.setRequestProperty("Cache-Control", "no-cache")
            c.inputStream.bufferedReader().use { it.readText() }
        } catch (e: Exception) {
            "ERROR:" + (e.message ?: "sin conexión")
        }

        /** Descarga el APK nuevo en segundo plano y avisa con nativeUpdateReady() cuando está listo. */
        @JavascriptInterface fun installUpdate(url: String) {
            Thread {
                try {
                    val f = archivoActualizacion()
                    val prefs = getSharedPreferences("actualizacion", MODE_PRIVATE)
                    // Si ya se había descargado esta misma versión, no se baja otra vez
                    if (!(f.exists() && prefs.getString("url", "") == url && prefs.getLong("bytes", -1) == f.length())) {
                        val tmp = File(cacheDir, "actualizacion.tmp")
                        val c = URL(url).openConnection() as HttpURLConnection
                        c.instanceFollowRedirects = true
                        c.connectTimeout = 15000; c.readTimeout = 60000
                        c.inputStream.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
                        if (!tmp.renameTo(f)) { tmp.copyTo(f, true); tmp.delete() }
                        prefs.edit().putString("url", url).putLong("bytes", f.length()).apply()
                    }
                    js("window.nativeUpdateReady && window.nativeUpdateReady()")
                } catch (e: Exception) {
                    js("window.nativeUpdate && window.nativeUpdate(${JSONObject.quote("No se pudo descargar la actualización: " + (e.message ?: ""))}, 'bad')")
                }
            }.start()
        }

        /** Instala la actualización ya descargada (la app se cierra y queda la versión nueva). */
        @JavascriptInterface fun applyUpdate() = runOnUiThread {
            val f = archivoActualizacion()
            if (f.exists()) instalarApk(f)
            else js("window.nativeUpdate && window.nativeUpdate('No hay actualización descargada', 'bad')")
        }
    }
}
