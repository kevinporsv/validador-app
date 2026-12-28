// Corre el mismo lector de la app en una PC, para medirlo con fotos sin necesidad de un teléfono.
//   gradle run --args="det.onnx rec.onnx salida.json foto1.jpg foto2.png …"
plugins { kotlin("jvm") version "2.0.21"; application }
repositories { mavenCentral() }
dependencies { implementation("com.microsoft.onnxruntime:onnxruntime:1.32.0"); implementation("org.json:json:20240303") }
kotlin { jvmToolchain(21); sourceSets.main { kotlin.srcDir("../../../app/src/main/java/com/torogozstudio/validador"); kotlin.include("**/LectorFino.kt", "**/Main.kt") } }
application { mainClass.set("MainKt") }
