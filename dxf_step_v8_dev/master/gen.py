# extracted.json から flange_standards.js に貼る表（*_ROWS）を生成して out/rows.js に書く
# 使い方: python3 -I gen.py
import json,os
from fractions import Fraction
HERE=os.path.dirname(os.path.abspath(__file__))
d=json.load(open(os.path.join(HERE,'extracted.json'),encoding='utf-8'))
N=d['nichias_jp']; E=d['nichias_en']; T=d['texasflange_in']; WI=d['wermac_in']['150']
def f1(x): return ('%.1f'%x) if isinstance(x,float) else str(x)
out=[]
JIS_MAX=600
for K in ['5K','10K','16K','20K']:
    out.append(f'// JIS B 2220:2012 呼び圧力 {K}  [呼び径A, 鋼管外径, 外径D, 厚さt, 座高さf, 座径g, 中心円径C, 穴数, 穴径h, ボルト]')
    out.append(f'const JIS_{K}_ROWS = [')
    rows=[]
    for A,r in N['JIS'+K].items():
        if int(A)>JIS_MAX: continue
        rows.append(f'  [{A}, {f1(r["pipeOD"])}, {r["od"]}, {r["t"]}, {r["f"]}, {r["g"]}, {r["pcd"]}, {r["n"]}, {r["h"]}, "{r["bolt"]}"]')
    out.append(',\n'.join(rows)); out.append('];'); out.append('')
A2B={'15':'1/2','20':'3/4','25':'1','32':'1-1/4','40':'1-1/2','50':'2','65':'2-1/2','80':'3','90':'3-1/2','100':'4','125':'5','150':'6','200':'8','250':'10','300':'12','350':'14','400':'16','450':'18','500':'20','600':'24'}
for cl in ['150','300']:
    out.append(f'// JPI-7S-15-2011 クラス{cl}（平面座）  [呼び径A, 呼び径B, ハブ先の径H(鋼管外径), 外径O, 厚さQ(遊合形以外), 平面座の径R, 中心円径C, 穴数N, 穴径d, ボルト(メートルねじ)]')
    out.append(f'const JPI_{cl}_ROWS = [')
    rows=[]
    for A,r in N['JPI'+cl].items():
        rows.append(f'  [{A}, "{A2B[A]}", {f1(r["H"])}, {r["od"]}, {f1(r["Q"])}, {f1(r["R"])}, {f1(r["pcd"])}, {r["n"]}, {r["d"]}, "{E["JPI"+cl][A]["boltM"]}"]')
    out.append(',\n'.join(rows)); out.append('];'); out.append('')
def boltstr(h):
    b=Fraction(round((h-0.125)*8),8)   # 出典注記: ボルト穴径はボルト径より 1/8 in 大きい
    w=b.numerator//b.denominator; fr=b-w
    return (f'{w}-{fr.numerator}/{fr.denominator}in' if w and fr else (f'{w}in' if w else f'{fr.numerator}/{fr.denominator}in'))
NPS2KEY={'1 1/4':'1-1/4','1 1/2':'1-1/2','2 1/2':'2-1/2','3 1/2':'3-1/2'}
for cl in ['150','300']:
    out.append(f'// ASME B16.5 Class {cl}（inch 表の値そのまま）  [NPS, ハブ先の径H, 外径O, 厚さT, RF径R, 中心円径, 穴数, 穴径, ボルト]')
    out.append(f'const ASME_{cl}_ROWS_INCH = [')
    rows=[]
    for nps,r in T[cl].items():
        if nps=='22': continue    # 照合できる第2資料が無いため収録しない
        bs=boltstr(r['h'])
        if cl=='150':
            w=WI[nps]['stud'].replace('.','-')+'in'
            assert w==bs,(nps,w,bs)
        rows.append(f'  ["{NPS2KEY.get(nps,nps)}", {r["pipeOD"]:.2f}, {r["od"]:.2f}, {r["t"]:.2f}, {r["R"]:.2f}, {r["pcd"]:.2f}, {r["n"]}, {r["h"]:.2f}, "{bs}"]')
    out.append(',\n'.join(rows)); out.append('];'); out.append('')
os.makedirs(os.path.join(HERE,'..','out'),exist_ok=True)
open(os.path.join(HERE,'..','out','rows.js'),'w',encoding='utf-8').write('\n'.join(out))
print('wrote out/rows.js', len(out), 'lines')
