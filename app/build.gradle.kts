plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.torogozstudio.validador"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.torogozstudio.validadoretiquetas"
        minSdk = 26
        targetSdk = 35
        versionCode = 150
        versionName = "9.8.35"
        // Solo procesadores de celulares (quita los de emulador): el APK pesa mucho menos
        // (-Pemulador=1 agrega el del emulador, solo para las pruebas)
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") + (if (project.hasProperty("emulador")) listOf("x86_64") else emptyList()) }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // Llave de firma: firma/validador.p12 (protegida con contraseña). La contraseña viene de la variable KS_PASS
    // (en GitHub es el secreto KEYSTORE_PASSWORD). Sin ella, el release se firma con la llave de depuración.
    val llave = rootProject.file("firma/validador.p12")
    val claveLlave: String? = System.getenv("KS_PASS")
    signingConfigs {
        create("validador") {
            if (llave.exists() && !claveLlave.isNullOrEmpty()) {
                storeFile = llave
                storeType = "PKCS12"
                storePassword = claveLlave
                keyAlias = "validador"
                keyPassword = claveLlave
            }
        }
    }

    buildTypes {
        release {
            signingConfig = if (llave.exists() && !claveLlave.isNullOrEmpty()) signingConfigs.getByName("validador")
                            else signingConfigs.getByName("debug")
            isMinifyEnabled = false
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    buildFeatures {
        buildConfig = true
    }
    packaging {
        // Las librerías van comprimidas (el APK pesa menos) y el segundo lector solo en teléfonos de 64 bits
        jniLibs { useLegacyPackaging = true; excludes += "lib/armeabi-v7a/libonnxruntime*.so" }
    }
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")

    val camerax = "1.4.1"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-view:$camerax")

    // ML Kit en el teléfono, sin internet: códigos de barras y texto impreso
    // ML Kit por Google Play services: los modelos no van dentro del APK (unos 26 MB menos); el teléfono los baja una vez
    implementation("com.google.android.gms:play-services-mlkit-barcode-scanning:18.3.1")
    implementation("com.google.android.gms:play-services-mlkit-text-recognition:19.0.1")
    implementation("com.google.android.gms:play-services-tasks:18.2.0")
    // Motor del segundo lector de texto (borroso o a mano). Los modelos no van en el APK: se descargan una vez.
    // 1.22: las versiones nuevas pesan más y mandan datos de uso a Microsoft; no subirla sin revisar eso
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")

    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:rules:1.6.1")
}
