#!/usr/bin/env python3
"""Fabrica etiquetas de prueba con códigos inventados, impresas y escritas a mano, desde nítidas hasta muy borrosas.
Uso: python3 etiquetas.py CARPETA_FUENTES CARPETA_SALIDA [cuántas por grupo]
Cada imagen mide 720×1280, como los cuadros que analiza la cámara. Los códigos NO son de ningún cliente."""
import sys, os, io, json, glob, random, string
import numpy as np, cv2
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont

IMPRESAS = ['roboto-mono-latin-400', 'inconsolata-latin-700', 'share-tech-mono-latin-400', 'arimo-latin-400', 'arimo-latin-700', 'barlow-condensed-latin-700', 'courier-prime-latin-700', 'dotgothic16-latin-400', 'oswald-latin-400']
A_MANO = ['permanent-marker-latin-400', 'caveat-latin-700', 'patrick-hand-latin-400', 'indie-flower-latin-400', 'shadows-into-light-latin-400', 'kalam-latin-700', 'covered-by-your-grace-latin-400', 'gochi-hand-latin-400', 'nanum-pen-script-latin-400', 'architects-daughter-latin-400', 'coming-soon-latin-400']
NIVEL = ['nítida', 'algo borrosa', 'borrosa', 'muy borrosa']

def fuentes(carpeta):
    out = {}
    for f in glob.glob(carpeta + '/*/package/files/*-normal.woff2'):
        k = os.path.basename(f)[:-len('-normal.woff2')]
        if k in IMPRESAS + A_MANO:
            t = TTFont(f); t.flavor = None; b = io.BytesIO(); t.save(b); out[k] = b.getvalue()
    return out

def codigo(r):
    d = lambda n: ''.join(r.choice(string.digits) for _ in range(n))
    L = lambda: r.choice('ABCDEFGHJKLMNPRST')
    return r.choice([
        lambda: f'{d(5)}-{d(5)}', lambda: f'{d(5)}-{d(2)}{L()}{d(2)}', lambda: f'{d(5)}{L()}{d(2)}{L()}{d(2)}',
        lambda: d(9), lambda: d(10), lambda: d(13), lambda: f'20A{d(5)}H{d(5)}', lambda: f'{d(5)}-{d(3)}Z-{d(5)}',
        lambda: f'{d(5)}H{d(5)}', lambda: f'P16{L()}{d(6)}'])()

def disco(n):
    y, x = np.mgrid[-n:n + 1, -n:n + 1]; k = (x * x + y * y <= n * n + .3).astype(np.float32); return k / k.sum()

def movimiento(n, ang):
    k = np.zeros((2 * n + 1, 2 * n + 1), np.float32); c, s = np.cos(ang), np.sin(ang)
    for t in np.linspace(-n, n, 8 * n + 1): k[int(round(n + t * s)), int(round(n + t * c))] = 1
    return k / k.sum()

def hacer(r, F, mano, nivel, cuadro=0):
    rn = np.random.default_rng(r.randrange(1 << 30))
    cod = codigo(r); ubic = f"{r.choice('AB')}{r.choice(['01','02','03','04'])}{r.choice('ABCDEFGHI')}{r.randrange(1, 13):02d}{r.randrange(1, 13):02d}" if mano or r.random() < .3 else ''
    fondo = r.choice([(236, 234, 228), (205, 195, 175), (190, 160, 125), (245, 245, 245), (215, 220, 222)])
    im = np.zeros((1280, 720, 3), np.float32) + np.array(r.choice([(60, 58, 55), (95, 80, 65), (40, 45, 52)]), np.float32)
    im += cv2.resize(rn.normal(0, 14, (40, 24, 3)).astype(np.float32), (720, 1280))
    # etiqueta en el centro, donde cae el marco de la cámara
    W, H = 620, 270 if ubic else 190
    et = Image.new('RGB', (W * 2, H * 2), fondo); g = ImageDraw.Draw(et)
    k = r.choice(A_MANO if mano else IMPRESAS)
    tinta = r.choice([(20, 20, 24), (25, 25, 30), (35, 50, 140)] if mano else [(20, 20, 22), (45, 45, 48)])
    def escribir(txt, y, alto, x0=None):
        s = alto
        while True:
            f = ImageFont.truetype(io.BytesIO(F[k]), s); w = g.textlength(txt, font=f)
            if w <= W * 2 * .88: break
            s = int(s * .94)
        x = x0 if x0 is not None else (W * 2 - w) / 2 + r.uniform(-30, 30)
        if mano:   # cada letra con su propio tamaño, altura e inclinación
            for ch in txt:
                f2 = ImageFont.truetype(io.BytesIO(F[k]), max(8, int(s * r.uniform(.9, 1.08))))
                g.text((x, y + r.uniform(-.05, .05) * s), ch, font=f2, fill=tinta, stroke_width=r.choice([0, 1])); x += g.textlength(ch, font=f2) + r.uniform(-.01, .04) * s
        else: g.text((x, y), txt, font=f, fill=tinta)
    escribir(cod, H * (.12 if ubic else .3), r.choice([90, 110, 130]) if not mano else r.choice([130, 150, 170]))
    if ubic: escribir(ubic, H * 1.0, r.choice([110, 130, 150]))
    if not mano: 
        if not ubic: escribir(r.choice(['MADE IN JAPAN', 'QTY: 1PC', 'GENUINE PARTS']), H * 1.35, 46)
    a = np.asarray(et).astype(np.float32)
    a = cv2.resize(a, (W, H), interpolation=cv2.INTER_AREA)
    # letra gastada: contraste bajo y manchas
    if nivel: 
        cont = [1, .85, .65, .45][nivel]; base = np.array(fondo, np.float32); a = base + (a - base) * cont
        a += cv2.resize(rn.normal(0, 5 * nivel, (12, 28, 1)).astype(np.float32), (W, H))[..., None]
    ang = r.uniform(-1, 1) * [3, 8, 12, 15][nivel]; esc = r.uniform(.8, 1.05) * [1, 1, .9, .75][nivel]
    borroso = r.random() < .6; mang = r.uniform(0, np.pi); semilla = r.randrange(1 << 30)
    if cuadro:   # otro cuadro de la misma etiqueta: cambian el ruido, la luz y un poco la posición; el desenfoque sigue igual
        r = random.Random(semilla + cuadro); rn = np.random.default_rng(semilla + cuadro); ang += r.uniform(-1.5, 1.5); mang += r.uniform(-.25, .25)
    M = cv2.getRotationMatrix2D((W / 2, H / 2), ang, esc); M[:, 2] += [360 - W / 2 + r.uniform(-15, 15), 640 - H / 2 + r.uniform(-15, 15)]
    masc = cv2.warpAffine(np.ones((H, W), np.float32), M, (720, 1280)); pegado = cv2.warpAffine(a, M, (720, 1280))
    im = im * (1 - masc[..., None]) + pegado
    if nivel:
        if borroso: im = cv2.filter2D(im, -1, disco([0, 2, 4, 5][nivel]))
        else: im = cv2.filter2D(im, -1, movimiento([0, 3, 6, 8][nivel], mang))
    luz = cv2.resize(rn.uniform(.72, 1.05, (4, 3)).astype(np.float32), (720, 1280)); im *= luz[..., None]
    im += rn.normal(0, [2, 4, 7, 9][nivel], im.shape)
    im = np.clip(im, 0, 255).astype(np.uint8)
    return im, cod, ubic, k

if __name__ == '__main__':
    F = fuentes(sys.argv[1]); sal = sys.argv[2]; n = int(sys.argv[3]) if len(sys.argv) > 3 else 30
    faltan = set(IMPRESAS + A_MANO) - set(F); assert not faltan, faltan
    os.makedirs(sal, exist_ok=True); lista = []
    for mano in (0, 1):
        for nivel in range(4):
            for i in range(n):
                for cu in range(int(os.environ.get('CUADROS', '1'))):
                    r = random.Random(f'{os.environ.get("SEMILLA", "")}{mano}-{nivel}-{i}'); im, cod, ubic, k = hacer(r, F, mano, nivel, cu)
                    f = f"{'mano' if mano else 'impresa'}_{nivel}_{i:03d}" + (f"_c{cu}" if cu else "") + ".png"
                    cv2.imwrite(f'{sal}/{f}', im[..., ::-1])
                    if not cu: lista.append(dict(f=f, mano=mano, nivel=nivel, cod=cod, ubic=ubic, fuente=k))
    json.dump(lista, open(sal + '/lista.json', 'w'), ensure_ascii=False, indent=0); print(len(lista), 'etiquetas')
