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
        versionCode = 10
        versionName = "1.9"
        // Solo procesadores de celulares (quita los de emulador): el APK pesa mucho menos
        ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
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
    lint {
        checkReleaseBuilds = false
        abortOnError = false
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")

    val camerax = "1.4.1"
    implementation("androidx.camera:camera-core:$camerax")
    implementation("androidx.camera:camera-camera2:$camerax")
    implementation("androidx.camera:camera-lifecycle:$camerax")
    implementation("androidx.camera:camera-view:$camerax")

    // ML Kit en el teléfono, sin internet: códigos de barras y texto impreso
    implementation("com.google.mlkit:barcode-scanning:17.3.0")
    implementation("com.google.mlkit:text-recognition:16.0.1")
    implementation("com.google.android.gms:play-services-tasks:18.2.0")
}
