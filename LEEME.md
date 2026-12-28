# Validador de etiquetas · app Android

App híbrida: la misma app del validador (carpeta `web/`) dentro de Android, más:

- **Escáner en vivo** con la cámara (ML Kit, sin internet). Apuntas y lee; pita y vibra según el resultado.
- **Leer texto**: lee el texto impreso de la etiqueta (código y ubicación). La ubicación escrita a mano casi siempre hay que escribirla.
- **Texto borroso o escrito a mano**: un segundo lector (PP-OCRv6, 36 MB, se descarga una vez desde Más › Escaneo) entra solo cuando el normal no encuentra el código. Si hay duda propone y no registra. Se mide con `pruebas/lector` (solo códigos inventados: este repositorio es público).
- **Archivos** en `Descargas › Validador`. El archivo de LabelMatrix siempre se reemplaza con el mismo nombre, y al guardar puedes compartirlo a la PC.
- **Funciona sin internet**. Con Firebase configurado, el avance se sincroniza entre celulares cuando vuelve la señal.

---

## 1. Abrir y probar

1. Android Studio › **Open** › elige la carpeta `ValidadorEtiquetas`.
2. Espera a que termine **Gradle Sync**. Si Studio ofrece actualizar AGP o Gradle, puedes aceptar.
3. En el teléfono activa **Opciones de desarrollador › Depuración USB**, conéctalo y dale **Run ▶**.

Sin Firebase la app ya funciona, pero los datos quedan solo en ese teléfono.

## 2. Configurar Firebase (para compartir el avance)

1. Entra a <https://console.firebase.google.com> › **Agregar proyecto** (Analytics no hace falta).
2. **Authentication › Comenzar › Método de acceso › Anónimo › Habilitar**.
3. **Firestore Database › Crear base de datos** (modo producción, región `us-central` o la más cercana).
4. En **Firestore › Reglas**, pega el contenido de `firestore.rules` y **Publicar**.
5. **Configuración del proyecto (⚙) › Tus apps › agregar app Web (`</>`)**. Copia el bloque `firebaseConfig`.
6. Pega esos valores en `app/src/main/assets/www/firebase-config.js` y vuelve a instalar.

> Se usa la configuración **Web** (no `google-services.json`) porque la base de datos la maneja la parte web de la app.

**Costo:** el plan gratis (Spark) permite 50 000 lecturas al día. Cada celular, al abrir la app, lee todo el registro del inventario. Con varios celulares y un registro grande (miles de códigos) se puede pasar del límite al final del inventario. Si pasa, la app sigue funcionando en el teléfono y sincroniza al día siguiente; o cambia a plan **Blaze** (pago por uso, son centavos).

## 3. Instalar en los demás teléfonos

**Build › Build App Bundle(s) / APK(s) › Build APK(s)**. El APK queda en `app/build/outputs/apk/debug/`. Pásalo por WhatsApp o cable e instálalo (hay que permitir "instalar apps desconocidas").

Para Play Store (cuenta Torogoz Studio): **Build › Generate Signed App Bundle**.

## 4. Funciones del teléfono

- **Modo Contar piezas** (Validar): cada lectura suma al total del código; el inventario no usa ubicación. En *Registro › Conteo y variaciones* sale el **Reporte de Variaciones** en PDF y Excel.
- **Etiquetar exige ubicación** (se puede apagar en *Más*). Si falta, el código queda en espera y se registra solo al escanear o escribir la ubicación.
- **Etiquetas de ubicación** (*Más*): PDF, archivo para LabelMatrix o impresión directa de un rango (A01A0001…A01A0050).
- **Pistola Bluetooth**: emparéjala en modo teclado (HID). Las lecturas entran solas aunque no haya casilla activa.
- **Impresora directa** (*Más*): ZPL (Zebra) o TSPL (TSC, Xprinter…) por red (IP, puerto 9100) o Bluetooth emparejado. Usa *Imprimir prueba* para ajustar tamaño y resolución.
- **PIN del encargado** por inventario: protege confirmar/descartar, quitar registros, reglas y borrar bases.
- **Firebase desde la app** (*Más*): pega el bloque `firebaseConfig` sin recompilar.

## 5. Publicar una actualización para los demás teléfonos

1. Sube `versionCode` (y `versionName`) en `app/build.gradle.kts`.
2. `./gradlew assembleDebug` **siempre en la misma PC** (las actualizaciones deben ir firmadas con la misma llave; la de debug está en `~/.android/debug.keystore`).
3. Sube el APK a un lugar con enlace directo (por ejemplo, una *Release* de GitHub) y un archivo `version.json`:

```json
{ "versionCode": 2, "versionName": "1.1", "url": "https://github.com/USUARIO/REPO/releases/download/v1.1/app-debug.apk", "notas": "Conteo y variaciones" }
```

4. En cada teléfono, *Más › Actualizaciones*: pega la dirección "raw" de `version.json` una vez. Desde entonces la app avisa sola al abrirse.

## 6. Actualizar la parte web

La interfaz está en `web/index.html` y `web/engine.js`. Después de cambiarlas:

```bash
python3 tools/sync_web.py
```

Eso copia a `app/src/main/assets/www/` y cambia las librerías de internet por las locales (`vendor/`, `fonts/`). No edites directamente `assets/www/index.html`.

## Notas

- La versión en Claude (artifact) y la app Android **no comparten datos**: la del artifact usa la base de Claude y la Android usa tu Firebase.
- Lo que se escanea sin señal se guarda en el teléfono y se sube solo al volver internet. **Subir una base nueva sí necesita internet.**
- Para depurar la parte web: Chrome en la PC › `chrome://inspect` con el teléfono conectado (solo en versión debug).
