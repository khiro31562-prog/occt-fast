# 資料から寸法表を機械的に読み取り extracted.json にする（値の手入力はしない）
# 使い方: python3 -I extract.py   （資料は sources/ に置く。README.md 参照）
import re, json, sys, os
HERE=os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from htmltab import tables
SRC=os.path.join(HERE,'sources','')
def lines(f): return open(SRC+f,encoding='utf-8').read().replace('\f','\n').split('\n')
def num(s):
    s=s.strip('（）()')
    return float(s) if '.' in s else int(s)

def region(ls, start_pat, end_pat):
    i=next(k for k,l in enumerate(ls) if re.search(start_pat,l))
    j=next(k for k in range(i+1,len(ls)) if re.search(end_pat,ls[k]))
    return ls[i+1:j]

TOK=re.compile(r'[（(]\d+[）)]|\d+(?:\.\d+)?|M\d+(?:[×x]\d+)?|[─—]')
def jis_table(ls, start_pat):
    reg=region(ls,start_pat,r'^\s*[※*]')
    toks=[]
    for l in reg:
        l=re.sub(r'[（(]\d+[×x]\d+[）)]','',l)       # 角形の寸法 (75×45)
        l=re.sub(r'[（(]2[）)]','',l)                 # 角形のボルト穴数 (2)
        l=l.replace('®','')
        # 行の中の表データ以外（見出し・タブ文字）を除く: 数字/M/ダッシュ/括弧数字のみ拾う
        if not re.search(r'\d',l): continue
        if re.search(r'[A-Za-zぁ-んァ-ヶ一-龥]',re.sub(r'M\d+(?:[×x]\d+)?','',l)): continue
        toks+=TOK.findall(l)
    assert len(toks)%11==0,(start_pat,len(toks),toks[:30])
    rows={}
    for k in range(0,len(toks),11):
        a,pod,D,t,tci,f,g,C,n,h,bolt=toks[k:k+11]
        assert bolt.startswith('M'),toks[k:k+11]
        assert '.' in pod,toks[k:k+11]
        rows[str(num(a))]=dict(paren=a[0] in '（(',pipeOD=num(pod),od=num(D),t=num(t),f=num(f),g=num(g),pcd=num(C),n=num(n),h=num(h),bolt=bolt.replace('x','×'))
    return rows

def jpi_table(ls, start_pat):
    i=next(k for k,l in enumerate(ls) if re.search(start_pat,l))
    j=next(k for k in range(i+1,len(ls)) if re.search(r'^\s*[※*]',ls[k]))
    reg0=ls[i+1:j]
    reg=[]; k=0
    while k<len(reg0):
        l=reg0[k]
        if k+1<len(reg0) and reg0[k+1].strip().startswith('／') and re.fullmatch(r'\s*[（(]?\d+[）)]?\s+\d+\s*',l):
            l=l.rstrip()+' '+reg0[k+1].strip(); k+=1
        reg.append(l); k+=1
    top={}; bot={}; phase=0
    for idx,l in enumerate(reg):
        if re.search(r'中心円|BCD',l): phase=1
        t=l.split()
        if len(t)<6: continue
        a=t[0]
        if not re.fullmatch(r'[（(]?\d+[）)]?',a): continue
        A=str(num(a))
        nums=[x for x in t if re.fullmatch(r'\d+(?:\.\d+)?',x)]
        if phase==0:
            # 右から Y, Y2, Y1, Q(遊合), Q, R, H, X ; 左から A, (B), O
            if len(nums)<10: continue
            # O は B(呼び径インチ) の次。B は分数 or 整数。行頭2トークンを除いた最初の整数トークン
            rest=t[2:] if not re.fullmatch(r'\d+(?:\.\d+)?',t[1]) or True else t[1:]
            O=next(x for x in t[2:] if re.fullmatch(r'\d+',x))
            top[A]=dict(paren=a[0] in '（(',od=num(O),Y=num(nums[-1]),Qlap=num(nums[-4]),Q=num(nums[-5]),R=num(nums[-6]),H=num(nums[-7]),X=num(nums[-8]))
        else:
            ci=next((k for k,x in enumerate(t) if k>=2 and re.fullmatch(r'\d+\.\d',x)),None)
            if ci is None: continue
            m=re.search(r'M\d+×[\d.]+',l) or (re.search(r'M\d+×[\d.]+',reg[idx+1]) if idx+1<len(reg) and ('UN' in reg[idx+1] and not re.search(r'\d+\.\d',reg[idx+1].split('UN')[0])) else None)
            bot[A]=dict(pcd=num(t[ci]),n=num(t[ci+1]),d=num(t[ci+2]),boltM=m.group(0) if m else None)
    assert set(top)==set(bot),(sorted(top),sorted(bot))
    return {A:{**top[A],**bot[A]} for A in top}

out={}
jp=lines('p02.txt'); en=lines('e04.txt')
out['nichias_jp']={
 'JIS5K': jis_table(jp,r'c . 5 Kフランジ の 基 準 寸 法'),
 'JIS10K': jis_table(jp,r'd . 1 0 K 並 形フランジ の 基 準 寸 法'),
 'JIS16K': jis_table(jp,r'f . 1 6 Kフランジ の 基 準 寸 法'),
 'JIS20K': jis_table(jp,r'g . 2 0 Kフランジ の 基 準 寸 法'),
 'JPI150': jpi_table(jp,r'b . クラス 1 5 0フランジ 寸 法 表'),
 'JPI300': jpi_table(jp,r'c . クラス 3 0 0フランジ 寸 法 表'),
}
out['nichias_en']={
 'JIS5K': jis_table(en,r'c\. 5K flange standard dimension.*Unit'),
 'JIS10K': jis_table(en,r'd\. 10K flange standard dimension.*Unit'),
 'JIS16K': jis_table(en,r'f\. 16K flange standard dimension.*Unit'),
 'JIS20K': jis_table(en,r'g\. 20K flange standard dimension.*Unit'),
 'JPI150': jpi_table(en,r'b\. Class 150 Flange dimension.*Unit'),
 'JPI300': jpi_table(en,r'c\. Class 300 Flange dimension.*Unit'),
}
# wermac JIS 5K + 座寸法
w=tables(SRC+'wermac_5k.html')
w5={}
for r in w[1][1:]:
    if len(r)>=11 and r[0].isdigit(): w5[r[0]]=dict(od=num(r[2]),t=num(r[3]),pcd=num(r[8]),n=num(r[9]),h=num(r[10]))
wf={}
for r in w[2]:
    if len(r)>=9 and r[0].isdigit():
        d={}
        for k,name in enumerate(['5K','10K','16K','20K']):
            g,f=r[1+2*k],r[2+2*k]
            if g and f: d[name]=dict(g=num(g),f=num(f))
        wf[r[0]]=d
out['wermac']={'JIS5K':w5,'facing':wf}
# texasflange ASME (inch)
FR={'½':'1/2','¾':'3/4','1¼':'1 1/4','1½':'1 1/2','2½':'2 1/2','3½':'3 1/2'}
def tx(f):
    t=tables(SRC+f)[0]; hd=t[0]; res={}
    ix={h:k for k,h in enumerate(hd)}
    for r in t[1:]:
        nps=FR.get(r[0],r[0])
        n,hd_=r[ix['#/Dia of Holes a']].split('-')
        res[nps]=dict(od=float(r[ix['O']]),t=float(r[ix['T']]),tj=float(r[ix['T J']]),R=float(r[ix['R']]),n=int(n),h=float(hd_),pcd=float(r[ix['Bolt Circle Dia']]),pipeOD=float(r[ix['H']]))
    return res
out['texasflange_in']={'150':tx('tx150.html'),'300':tx('tx300.html')}
# wermac ASME 150 (inch)
wt=tables(SRC+'wm_dimensions_weldneck_in_asme-b16-5.html')
def frac(s):
    s=s.replace('.',' ',1) if re.fullmatch(r'\d+\.\d+/\d+',s) else s
    tot=0
    for p in s.split():
        if '/' in p: a,b=p.split('/'); tot+=int(a)/int(b)
        else: tot+=float(p)
    return tot
wa={}
for r in wt[1][1:]:
    if len(r)>=8: wa[r[0].replace('.',' ')]=dict(od=float(r[1]),t=float(r[2]),pipeOD=float(r[4]),pcd=float(r[6]),h=frac(r[7]))
for r in wt[2][1:]:
    if len(r)>=4 and r[0].replace('.',' ') in wa: wa[r[0].replace('.',' ')].update(n=int(r[1]),stud=r[2])
out['wermac_in']={'150':wa}
json.dump(out,open(os.path.join(HERE,'extracted.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=1)
for s in out:
    for k in out[s]: print(s,k,len(out[s][k]))
