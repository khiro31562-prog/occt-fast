# extracted.json の中で、資料どうしを突き合わせる
# 使い方: python3 -I crosscheck.py [旧版の flange_standards.js]
#   旧版を渡すと、V8.4 までの同梱値（mkRec(...) の行）とも照合する
import json,re,os,sys
HERE=os.path.dirname(os.path.abspath(__file__))
d=json.load(open(os.path.join(HERE,'extracted.json'),encoding='utf-8'))
N=d['nichias_jp']; W=d['wermac']
print('== 1. JIS 5K: ニチアス vs wermac（外径・厚さ・PCD・穴数・穴径）')
c=0;bad=[]
for A,w in W['JIS5K'].items():
    n=N['JIS5K'].get(A)
    if not n: bad.append((A,'ニチアスに無し')); continue
    c+=1
    for a,b in [('od','od'),('t','t'),('pcd','pcd'),('n','n'),('h','h')]:
        if n[a]!=w[b]: bad.append((A,a,n[a],w[b]))
print('  照合サイズ数',c,'不一致',bad)
print('== 2. 座寸法 g,f: ニチアス vs wermac')
for K in ['5K','10K','16K','20K']:
    c=0;bad=[]
    for A,w in W['facing'].items():
        if K not in w: continue
        n=N['JIS'+K].get(A)
        if not n: bad.append((A,'ニチアスに無し')); continue
        c+=1
        if (n['g'],n['f'])!=(w[K]['g'],w[K]['f']): bad.append((A,(n['g'],n['f']),(w[K]['g'],w[K]['f'])))
    print('  ',K,'照合',c,'不一致',bad)
print('== 3. 既存マスター(V8.4) vs ニチアス')
src=open(sys.argv[1],encoding='utf-8').read() if len(sys.argv)>1 else ''
old=re.findall(r'mkRec\("(\w+)", "[^"]+", "\d+", "([^"]+)", "([^"]+)", "(\w+)", ([\d.]+), ([\d.]+), ([\d.]+), (\d+), ([\d.]+), "([^"]+)", ([\d.]+), ([\d.]+), ([\d.]+),',src)
bad=[];c=0
for std,rt,ns,fc,pod,od,pcd,n,h,bolt,t,g,f in old:
    if std!='JIS': continue
    r=N['JIS'+rt][ns[:-1]]; c+=1
    for k,v in [('pipeOD',pod),('od',od),('pcd',pcd),('n',n),('h',h),('t',t),('g',g),('f',f)]:
        if float(r[k])!=float(v): bad.append((rt,ns,k,r[k],v))
    if r['bolt']!=bolt: bad.append((rt,ns,'bolt',r['bolt'],bolt))
print('  JIS 既存',c,'件 不一致',bad)
print('== 4. ASME 150: texasflange vs wermac (inch)')
T=d['texasflange_in']; WI=d['wermac_in']['150']
bad=[];c=0
for nps,w in WI.items():
    t=T['150'][nps]; c+=1
    for k in ['od','t','pcd','n','pipeOD']:
        if abs(t[k]-w[k])>1e-9: bad.append((nps,k,t[k],w[k]))
    if abs(t['h']-w['h'])>0.006: bad.append((nps,'h',t['h'],w['h']))
print('  照合',c,'不一致',bad)
print('== 5. ASME(texasflange inch×25.4) vs JPI(ニチアス mm)')
A2B={'15':'1/2','20':'3/4','25':'1','32':'1 1/4','40':'1 1/2','50':'2','65':'2 1/2','80':'3','90':'3 1/2','100':'4','125':'5','150':'6','200':'8','250':'10','300':'12','350':'14','400':'16','450':'18','500':'20','600':'24'}
for cl in ['150','300']:
    J=N['JPI'+cl]; mx={k:(0,None) for k in ['od','pcd','t','R','h','pipeOD']}; nbad=[]
    for A,j in J.items():
        t=T[cl][A2B[A]]
        if t['n']!=j['n']: nbad.append((A,t['n'],j['n']))
        for k,jk in [('od','od'),('pcd','pcd'),('t','Q'),('R','R'),('h','d'),('pipeOD','H')]:
            dv=abs(t[k]*25.4-j[jk])
            if dv>mx[k][0]: mx[k]=(round(dv,2),A)
    print('  Class',cl,'サイズ',len(J),'穴数不一致',nbad,'最大差(mm)',mx)
print('== 6. 既存 ASME150 レコード vs texasflange 現在値')
for std,rt,ns,fc,pod,od,pcd,n,h,bolt,t,g,f in old:
    if std!='ASME': continue
    x=T['150'][ns[:-1]]
    print('  ',ns,'旧: od',od,'pcd',pcd,'h',h,'t',t,'R',g,'| 現: od',round(x['od']*25.4,1),'pcd',round(x['pcd']*25.4,1),'h',round(x['h']*25.4,1),'T',round(x['t']*25.4,1),'TJ',round(x['tj']*25.4,1),'R',round(x['R']*25.4,1))
print('== 7. JIS 10K / 16K / 20K: ニチアス vs wermac（外径・厚さ・PCD・穴数・穴径、600A 以下）')
for K in ['10K','16K','20K']:
    if 'JIS'+K not in W: print('  ',K,'wermac の資料なし'); continue
    c=0;bad=[]
    for A,w in W['JIS'+K].items():
        n=N['JIS'+K].get(A)
        if not n or int(A)>600: continue
        c+=1
        for a in ['od','t','pcd','n','h']:
            if n[a]!=w[a]: bad.append((A,a,n[a],w[a]))
    print('  ',K,'照合サイズ数',c,'不一致',len(bad),bad)
print('== 8. 閉止フランジの厚さ: wermac T1 vs ニチアス t（600A 以下）')
for K in ['5K','10K','16K','20K']:
    if 'JIS'+K not in W: print('  ',K,'wermac の資料なし'); continue
    c=0;diff=[];none=[]
    for A,w in W['JIS'+K].items():
        n=N['JIS'+K].get(A)
        if not n or int(A)>600: continue
        c+=1
        if w['t1'] is None: none.append(A)
        elif w['t1']!=n['t']: diff.append((A,'t',n['t'],'T1',w['t1']))
    print('  ',K,'サイズ数',c,'T1 の記載なし',none,'t と異なる',diff)
print('== 9. texasflange: 閉止フランジ(blind)に当たる列')
for cl,v in d['texasflange_types'].items(): print('  Class',cl,'blind =',v['blind'],'/ lap-joint の厚さ列 =',v['lap-joint'][0])
