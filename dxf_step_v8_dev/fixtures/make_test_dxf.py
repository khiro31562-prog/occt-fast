import math,sys
out=[]
def ent(t,**kv):
    out.extend(["0",t,"8","0"])
    for k,v in kv.items(): out.extend([k[1:],str(v)])
def line(x1,y1,x2,y2): ent("LINE",_10=x1,_20=y1,_11=x2,_21=y2)
def circle(x,y,r): ent("CIRCLE",_10=x,_20=y,_40=r)
x0,y0,W,H,c=147.4239,326.9453,224.0,1400/15,110/15
P=[(x0+c,y0),(x0+W-c,y0),(x0+W,y0+c),(x0+W,y0+H-c),(x0+W-c,y0+H),(x0+c,y0+H),(x0,y0+H-c),(x0,y0+c)]
for i in range(8): line(*P[i],*P[(i+1)%8])
def flange(cx,cy):
    circle(cx,cy,200/30); circle(cx,cy,114.3/30)
    for i in range(8):
        a=math.radians(22.5+45*i); circle(cx+165/30*math.cos(a),cy+165/30*math.sin(a),19/30)
flange(x0+40,y0+30); flange(x0+80,y0+60)
circle(x0+150,y0+46,355/30)
txt="\n".join(["0","SECTION","2","ENTITIES"]+out+["0","ENDSEC","0","EOF",""])
open(sys.argv[1],"w").write(txt)
