"""練習用サンプル図面（架空の角形タンク）を作る。

  使い方: python3 make_sample_dxf.py [出力先]   既定: ../../dxf_step_v8/sample/sample_tank.dxf

取扱説明書の「練習」で使う図面。実在の設備・会社とは関係ない。
図は実寸（1 図面単位 = 1 mm、縮尺倍率 1）。フランジの円は、ツール同梱の規格マスター
（JIS B 2220 10K 並形 FF）の値で描いている（この図は絵であり、3D の寸法はツールがマスターから作る）。
ノズルの突出長は、わざと図面に書いていない（「仮定モデル」の練習用）。
"""
import math
import os
import sys

import ezdxf
from ezdxf import units

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "..", "..", "dxf_step_v8", "sample", "sample_tank.dxf")

W, D, C = 3000.0, 1500.0, 100.0          # 平面: 幅・奥行・面取り
BODY_H, LEG_H = 1200.0, 100.0            # 正面: 本体高さ・脚高さ
LEGS = [(400.0, 200.0), (2400.0, 200.0)]  # 脚の左端 x・幅（奥行は 1300、手前から 100）
# 記号, x, y, 呼び径, 外径, 中心円径, 穴数, 穴径, 管外径, 用途
NOZZLES = [
    ("A", 500.0, 750.0, "100A", 210.0, 175.0, 8, 19.0, 114.3, "入口"),
    ("B", 1100.0, 750.0, "80A", 185.0, 150.0, 8, 19.0, 89.1, "出口"),
    ("C", 1700.0, 750.0, "50A", 155.0, 120.0, 4, 19.0, 60.5, "予備"),
]
MANHOLE = ("MH", 2450.0, 750.0, 500.0, 150.0)   # 記号, x, y, 径, 高さ
FY = -2300.0                                     # 正面図の床の y


def main():
    doc = ezdxf.new("R2010", setup=True)
    doc.units = units.MM
    msp = doc.modelspace()
    for name, color in [("外形", 7), ("ノズル", 3), ("寸法", 2), ("文字", 4), ("表", 6), ("図枠", 1)]:
        doc.layers.add(name, color=color)
    doc.styles.add("JP", font="msgothic.ttc")

    def text(s, x, y, h=60, layer="文字", align="LEFT"):
        t = msp.add_text(s, dxfattribs={"layer": layer, "height": h, "style": "JP"})
        t.set_placement((x, y), align=getattr(ezdxf.enums.TextEntityAlignment, align))
        return t

    def rect(x, y, w, h, layer):
        msp.add_lwpolyline([(x, y), (x + w, y), (x + w, y + h), (x, y + h)], close=True, dxfattribs={"layer": layer})

    # ---- 平面図
    P = [(C, 0), (W - C, 0), (W, C), (W, D - C), (W - C, D), (C, D), (0, D - C), (0, C)]
    msp.add_lwpolyline(P, close=True, dxfattribs={"layer": "外形"})
    text("平面図", W / 2, D + 330, 90, align="MIDDLE_CENTER")
    for tag, x, y, size, od, pcd, n, hole, pipe, use in NOZZLES:
        msp.add_circle((x, y), od / 2, dxfattribs={"layer": "ノズル"})
        msp.add_circle((x, y), pipe / 2, dxfattribs={"layer": "ノズル"})
        for i in range(n):
            a = math.radians(180.0 / n + 360.0 / n * i)
            msp.add_circle((x + pcd / 2 * math.cos(a), y + pcd / 2 * math.sin(a)), hole / 2, dxfattribs={"layer": "ノズル"})
        text(tag, x, y + od / 2 + 90, 80, align="MIDDLE_CENTER")
    tag, mx, my, md, mh = MANHOLE
    msp.add_circle((mx, my), md / 2, dxfattribs={"layer": "ノズル"})
    text(tag, mx, my + md / 2 + 90, 80, align="MIDDLE_CENTER")

    dim = {"dimtxt": 60, "dimasz": 50, "dimexe": 25, "dimexo": 25, "dimdec": 0, "dimtxsty": "JP", "dimgap": 20, "dimlfac": 1}
    msp.add_linear_dim(base=(0, -250), p1=(0, 0), p2=(W, 0), override=dim, dxfattribs={"layer": "寸法"}).render()
    msp.add_linear_dim(base=(-250, 0), p1=(0, 0), p2=(0, D), angle=90, override=dim, dxfattribs={"layer": "寸法"}).render()

    # ---- 正面図
    rect(0, FY + LEG_H, W, BODY_H, "外形")
    for lx, lw in LEGS:
        rect(lx, FY, lw, LEG_H, "外形")
    msp.add_line((-200, FY), (W + 200, FY), dxfattribs={"layer": "外形"})      # 床
    top = FY + LEG_H + BODY_H
    for tag, x, y, size, od, pcd, n, hole, pipe, use in NOZZLES:              # ノズルの立ち上がり（長さは無記入）
        msp.add_line((x - pipe / 2, top), (x - pipe / 2, top + 132), dxfattribs={"layer": "ノズル"})
        msp.add_line((x + pipe / 2, top), (x + pipe / 2, top + 132), dxfattribs={"layer": "ノズル"})
        msp.add_line((x - od / 2, top + 132), (x + od / 2, top + 132), dxfattribs={"layer": "ノズル"})
        msp.add_line((x - od / 2, top + 150), (x + od / 2, top + 150), dxfattribs={"layer": "ノズル"})
        msp.add_line((x - od / 2, top + 132), (x - od / 2, top + 150), dxfattribs={"layer": "ノズル"})
        msp.add_line((x + od / 2, top + 132), (x + od / 2, top + 150), dxfattribs={"layer": "ノズル"})
    msp.add_line((mx - md / 2, top), (mx - md / 2, top + mh), dxfattribs={"layer": "ノズル"})
    msp.add_line((mx + md / 2, top), (mx + md / 2, top + mh), dxfattribs={"layer": "ノズル"})
    msp.add_line((mx - md / 2, top + mh), (mx + md / 2, top + mh), dxfattribs={"layer": "ノズル"})
    text("正面図", W / 2, FY - 420, 90, align="MIDDLE_CENTER")
    msp.add_linear_dim(base=(W + 300, 0), p1=(W, FY + LEG_H), p2=(W, top), angle=90, override=dim, dxfattribs={"layer": "寸法"}).render()
    msp.add_linear_dim(base=(W + 300, 0), p1=(W, FY), p2=(W, FY + LEG_H), angle=90, override=dim, dxfattribs={"layer": "寸法"}).render()
    msp.add_linear_dim(base=(0, FY - 200), p1=(LEGS[0][0], FY), p2=(LEGS[0][0] + LEGS[0][1], FY), override=dim, dxfattribs={"layer": "寸法"}).render()
    msp.add_linear_dim(base=(0, FY - 200), p1=(0, FY), p2=(LEGS[0][0], FY), override=dim, dxfattribs={"layer": "寸法"}).render()

    # ---- ノズル表（線と文字で作った表）
    tx, ty = 3900.0, 1600.0
    cols = [300.0, 400.0, 700.0, 500.0]
    rows = [["記号", "呼び径", "規格", "用途"]]
    rows += [[t, s, "JIS 10K FF", u] for t, _, _, s, *_, u in NOZZLES]
    rows += [[MANHOLE[0], "φ500", "H=150 ふた無し", "マンホール"]]
    rh = 150.0
    tw = sum(cols)
    for i in range(len(rows) + 1):
        msp.add_line((tx, ty - rh * i), (tx + tw, ty - rh * i), dxfattribs={"layer": "表"})
    x = tx
    for wcol in [0.0] + cols:
        x += wcol
        msp.add_line((x, ty), (x, ty - rh * len(rows)), dxfattribs={"layer": "表"})
    for r, row in enumerate(rows):
        x = tx
        for c, cell in enumerate(row):
            text(cell, x + 30, ty - rh * r - 105, 60, layer="表")
            x += cols[c]
    text("ノズル表", tx, ty + 60, 80)

    # ---- 注記
    notes = ["注記", "1. 単位は mm。尺度 1/1。", "2. 材質 SUS304、板厚 6。", "3. 脚は 200×1300×H100、2 か所。", "4. ノズルは天板（上面）に取り付ける。"]
    for i, s in enumerate(notes):
        text(s, tx, 300 - 110 * i, 60)

    # ---- 図枠・表題欄（レイヤー名「図枠」。ツールが自動で除外するはずの部分）
    fx0, fy0, fx1, fy1 = -900.0, -3100.0, 6300.0, 2300.0
    msp.add_lwpolyline([(fx0, fy0), (fx1, fy0), (fx1, fy1), (fx0, fy1)], close=True, dxfattribs={"layer": "図枠"})
    bx, by, bw, bh = fx1 - 2200, fy0, 2200.0, 500.0
    msp.add_lwpolyline([(bx, by), (bx + bw, by), (bx + bw, by + bh), (bx, by + bh)], close=True, dxfattribs={"layer": "図枠"})
    msp.add_line((bx, by + 250), (bx + bw, by + 250), dxfattribs={"layer": "図枠"})
    text("架空タンク製作所（練習用・実在しません）", bx + 40, by + 320, 70, layer="図枠")
    text("図番 SAMPLE-001  角形タンク 外形図", bx + 40, by + 80, 70, layer="図枠")

    os.makedirs(os.path.dirname(os.path.abspath(OUT)), exist_ok=True)
    doc.saveas(OUT)
    print("wrote", OUT, os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    main()
