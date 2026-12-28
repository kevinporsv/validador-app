#!/bin/bash
# Lo que corre dentro del emulador (lo llama el flujo «Probar lector de texto»)
mkdir -p /tmp/res; R="androidx.test.runner.AndroidJUnitRunner"
adb install -r -g app/build/outputs/apk/debug/app-debug.apk && adb install -r -g app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb emu virtualscene-image wall "$PWD/app/src/androidTest/assets/etiquetas/impresa_0_000.jpg" || true
adb logcat -c
adb shell am instrument -w com.torogozstudio.validadoretiquetas.test/$R | tee /tmp/res/app.txt
adb logcat -d | grep -E "LecturaFina|AndroidRuntime|onnxruntime" | tail -60 > /tmp/res/logcat.txt
adb pull /sdcard/Android/data/com.torogozstudio.validadoretiquetas/files/prueba /tmp/res/app || true
P=pruebas/lector/mlkit/build/outputs/apk
adb install -r $P/debug/mlkit-debug.apk || adb install -r $P/debug/*.apk; adb install -r $P/androidTest/debug/*.apk
adb shell am instrument -w lector.prueba.test/$R | tee /tmp/res/mlkit.txt
adb pull /sdcard/Android/data/lector.prueba/files/prueba /tmp/res/mlkit || true
grep -q "^OK" /tmp/res/app.txt && grep -q "^OK" /tmp/res/mlkit.txt
