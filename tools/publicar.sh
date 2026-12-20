#!/usr/bin/env bash
# Publica una versión nueva para que los teléfonos se actualicen solos.
# Uso:  ./tools/publicar.sh "Qué cambió en esta versión"
# Antes: subir versionCode y versionName en app/build.gradle.kts
set -euo pipefail
cd "$(dirname "$0")/.."
REPO=kevinporsv/validador-app
CODE=$(grep -oP 'versionCode\s*=\s*\K\d+' app/build.gradle.kts)
NAME=$(grep -oP 'versionName\s*=\s*"\K[^"]+' app/build.gradle.kts)
NOTAS=${1:-"Versión $NAME"}
echo "Compilando $NAME ($CODE)…"
./gradlew -q assembleDebug
APK=app/build/outputs/apk/debug/app-debug.apk
echo "Creando release v$NAME…"
gh release create "v$NAME" "$APK" --repo "$REPO" --title "$NAME" --notes "$NOTAS"
cat > version.json <<JSON
{
  "versionCode": $CODE,
  "versionName": "$NAME",
  "url": "https://github.com/$REPO/releases/download/v$NAME/app-debug.apk",
  "notas": $(python3 -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$NOTAS")
}
JSON
git add version.json && git commit -qm "Versión $NAME" && git push -q
echo "Listo: los teléfonos verán la versión $NAME al abrir la app."
