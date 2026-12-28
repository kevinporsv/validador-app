# Cuántas etiquetas de prueba lee bien cada variante.  Uso: python3 puntaje.py lista.json resultado1.json …
import json,sys,collections
L=json.load(open(sys.argv[1]))
def norm(s): return ''.join(ch for ch in s.upper() if ch.isalnum())
def score(R,name):
  g=collections.defaultdict(lambda:[0,0,0,0])
  for e in L:
    k=e['f'][:-4]+'.jpg'; r=R.get(k)
    if r is None: continue
    lines=[x['t'] for x in r['lineas']]; alts=[a[0] for x in r['lineas'] for a in x.get('alts',[])]
    key=('mano' if e['mano'] else 'impresa',e['nivel'])
    c=norm(e['cod']); s=g[key]; s[0]+=1
    if any(norm(t)==c for t in lines): s[1]+=1
    elif any(norm(t)==c for t in alts): s[2]+=1
    if e['ubic']:
      s[3]+= any(norm(x.get('ub') or x['t'])==norm(e['ubic']) or norm(x['t'])==norm(e['ubic']) for x in r['lineas'])
  print(f'== {name}  (exacto | entre opciones)')
  tot=[0,0,0]
  for k in sorted(g): s=g[k]; tot[0]+=s[0];tot[1]+=s[1];tot[2]+=s[2]; print(f'{k[0]:8} nivel {k[1]}: {s[1]:3}/{s[0]}  +{s[2]} opc')
  print(f'TOTAL {tot[1]}/{tot[0]} = {100*tot[1]/tot[0]:.0f}%  (+opciones {100*(tot[1]+tot[2])/tot[0]:.0f}%)')
for f in sys.argv[2:]: score(json.load(open(f)),f.split('/')[-1])
