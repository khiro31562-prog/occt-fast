import sys, math
o=[]
def g(*kv):
    for i in range(0,len(kv),2): o.extend([str(kv[i]), str(kv[i+1])])
# HEADER
g(0,"SECTION",2,"HEADER",9,"$ACADVER",1,"AC1015",9,"$INSUNITS",70,4,0,"ENDSEC")
# TABLES
g(0,"SECTION",2,"TABLES",0,"TABLE",2,"LAYER",70,4)
for name,col,fl,lt in (("0",7,0,"CONTINUOUS"),("OUT",5,0,"CONTINUOUS"),("SECRET",-3,0,"CONTINUOUS"),("FRZ",2,1,"CONTINUOUS")):
    g(0,"LAYER",2,name,70,fl,62,col,6,lt)
g(0,"ENDTAB",0,"ENDSEC")
# BLOCKS
g(0,"SECTION",2,"BLOCKS")
g(0,"BLOCK",8,"0",2,"NZ",70,0,10,0,20,0,30,0)
g(0,"POLYLINE",8,"0",66,1,70,1); g(0,"VERTEX",8,"0",10,-4,20,0,42,1); g(0,"VERTEX",8,"0",10,4,20,0,42,1); g(0,"SEQEND",8,"0")
g(0,"TEXT",8,"0",10,5,20,5,40,2,1,"TAG9")
g(0,"ENDBLK",8,"0")
g(0,"BLOCK",8,"0",2,"*D1",70,1,10,0,20,0,30,0)
g(0,"LINE",8,"0",10,100,20,-10,11,324,21,-10)
g(0,"MTEXT",8,"0",10,200,20,-8,40,3,1,"\\A1;1400")
g(0,"ENDBLK",8,"0")
g(0,"ENDSEC")
# ENTITIES
g(0,"SECTION",2,"ENTITIES")
# rounded rect outline 224 x 93.3333 at (100,0) r=7.3333, LWPOLYLINE with BYLAYER
x0,y0,W,H,r=100.0,0.0,224.0,1400/15,110/15
b=math.tan(math.pi/8)
V=[(x0+r,y0,0),(x0+W-r,y0,b),(x0+W,y0+r,0),(x0+W,y0+H-r,b),(x0+W-r,y0+H,0),(x0+r,y0+H,b),(x0,y0+H-r,0),(x0,y0+r,b)]
g(0,"LWPOLYLINE",8,"OUT",62,256,6,"BYLAYER",90,8,70,1)
for x,y,bu in V: g(10,x,20,y,42,bu)
# mirrored circle: OCS (-150, 40) with normal -Z -> WCS (150, 40); plus 8 bolt-hole? keep simple big circle r=11.83
g(0,"CIRCLE",8,"OUT",10,-150,20,40,40,355/30,210,0,220,0,230,-1)
# mirrored arc pair forming circle at WCS (250,50) r=5 : OCS center (-250,50)
g(0,"ARC",8,"OUT",10,-250,20,50,40,5,50,0,51,180,210,0,220,0,230,-1)
g(0,"ARC",8,"OUT",10,-250,20,50,40,5,50,180,51,360,210,0,220,0,230,-1)
# INSERT array 2 cols spacing 30 at (180,70)
g(0,"INSERT",8,"OUT",2,"NZ",10,180,20,70,70,2,71,1,44,30,45,0)
# DIMENSION without block, measurement 3360
g(0,"DIMENSION",8,"OUT",2,"*D_NONE",10,100,20,110,11,212,21,112,70,0,13,100,23,93,14,324,24,93,42,3360.0)
# DIMENSION with block (R12 style)
g(0,"DIMENSION",8,"OUT",2,"*D1",10,100,20,-10,11,200,21,-8,70,0)
# MTEXT with formatting and %%c
g(0,"MTEXT",8,"OUT",10,140,20,60,40,3,1,"\\A1;{\\fMS Gothic|b0|i0|c128|p49;%%c355}")
# secret text on OFF layer, frozen layer line crossing the outline
g(0,"TEXT",8,"SECRET",10,110,20,20,40,3,1,"CUSTOMER_SECRET")
g(0,"LINE",8,"FRZ",10,100,20,0,11,324,21,93)
# paper space frame
g(0,"LINE",8,"OUT",67,1,10,0,20,0,11,5000,21,5000)
# ellipse + spline
g(0,"ELLIPSE",8,"OUT",10,300,20,20,30,0,11,10,21,0,31,0,40,0.5,41,0,42,6.283185307)
g(0,"SPLINE",8,"OUT",70,8,71,3,72,8,73,4,40,0,40,0,40,0,40,0,40,1,40,1,40,1,40,1,10,120,20,20,30,0,10,125,20,30,30,0,10,135,20,10,30,0,10,140,20,20,30,0)
g(0,"ENDSEC",0,"EOF")
open(sys.argv[1],"w").write("\n".join(o)+"\n")
