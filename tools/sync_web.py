#!/usr/bin/env python3
"""Copia la app web (carpeta web/) a los assets de Android y cambia lo que se carga de internet por archivos locales.
Uso:  python3 tools/sync_web.py   (desde la carpeta del proyecto)"""
import pathlib, re, shutil, sys
root = pathlib.Path(__file__).resolve().parent.parent
src, dst = root / 'web', root / 'app/src/main/assets/www'
html = (src / 'index.html').read_text(encoding='utf-8')
def sub(pat, rep):
    global html
    new, n = re.subn(pat, rep, html)
    if not n: sys.exit(f'No encontré: {pat}')
    html = new
sub(r'<link rel="preconnect" href="https://fonts\.googleapis\.com">\s*', '')
sub(r'<link href="https://fonts\.googleapis\.com/css2[^"]*" rel="stylesheet">', '<link rel="stylesheet" href="fonts/fonts.css">')
sub(r'<script src="https://cdnjs\.cloudflare\.com/ajax/libs/jsbarcode/[^"]*"></script>', '<script src="vendor/JsBarcode.all.min.js"></script>')
sub(r'<script src="https://cdn\.jsdelivr\.net/npm/bwip-js@[^"]*"></script>', '<script src="vendor/bwip-js-min.js"></script>')
sub(r'<script src="engine\.js"></script>',
    '<script src="firebase-config.js"></script>\n<script src="vendor/firebase-app-compat.js"></script>\n'
    '<script src="vendor/firebase-auth-compat.js"></script>\n<script src="vendor/firebase-firestore-compat.js"></script>\n'
    '<script src="native.js"></script>\n<script src="engine.js"></script>')
html = re.sub(r'<script type="module">const h=self\.claude\?\.hot[\s\S]*?</script>\s*', '', html)
(dst / 'index.html').write_text(html, encoding='utf-8')
shutil.copy(src / 'engine.js', dst / 'engine.js')
# La misma app va dentro del programa de escritorio (pestaña “Validador”), con los mismos datos
desk = root / 'desktop/renderer/movil'
if desk.exists(): shutil.rmtree(desk)
shutil.copytree(dst, desk)
print('Listo: assets/www y desktop/renderer/movil actualizados')
