# 実際の CAD が出す形に近い DXF を、DXF ライブラリ ezdxf で作る（テスト用。寸法は 1:1 の mm）。
# 使い方: python3 make_cad_like_dxf.py [出力フォルダ]   （既定はこのファイルと同じ場所の cad/。ezdxf 1.4.5 で作成）
#   → cad_R12.dxf, cad_R2000.dxf, cad_R2004.dxf, cad_R2007.dxf, cad_R2010.dxf, cad_R2013.dxf, cad_R2018.dxf（基本の図面）
#   → cad_T12.dxf, cad_T2000.dxf, cad_T2010.dxf（読み違い・情報漏れが起きやすい形を集めた図面。make_tricky を参照）
#   → cad_BIN.dxf（バイナリ形式。未対応として止まることの確認用）
# 手書きの最小 DXF（test.dxf）と違い、HEADER / TABLES / BLOCKS / OBJECTS を備え、次を含む:
#   日本語レイヤー名（R2004 以前は Shift_JIS、R2007 以降は UTF-8）、OFF・フリーズのレイヤー、
#   ブロック参照（回転・入れ子・非一様縮尺）、鏡像（押し出し方向 -Z）の円と円弧、ふくらみ付きポリライン、
#   寸法（無名ブロック付き）、MTEXT の書式コード、ペーパー空間の図枠、ハッチング・楕円・スプライン
import sys, os, math
import ezdxf
from ezdxf import units

VERSIONS = ["R12", "R2000", "R2004", "R2007", "R2010", "R2013", "R2018"]
X0, Y0, W, D, C = 1000.0, 2000.0, 3360.0, 1400.0, 110.0   # タンク平面（角を 110 落とした八角形）
# フランジ付きノズル（ブロック参照）の中心と回転角
FLANGES = [(1800.0, 2900.0, 0.0), (2600.0, 2900.0, 22.5), (3400.0, 2900.0, 0.0)]
MANHOLE = (1500.0, 2450.0, 177.5)      # 鏡像（押し出し方向 -Z）の円
ARC_CIRCLE = (3900.0, 2400.0, 100.0)   # 半円 2 本で描いた円
BULGE_CIRCLE = (2300.0, 2350.0, 80.0)  # ふくらみ 1 のポリラインで描いた円
FRONT = (1000.0, 600.0, 3360.0, 925.0) # 正面図（LINE 4 本の長方形）


def poly(msp, version, pts, layer, closed=True):
    """pts: (x, y, bulge) の列。R12 は POLYLINE、以降は LWPOLYLINE。"""
    if version == "R12":
        return msp.add_polyline2d(pts, format="xyb", close=closed, dxfattribs={"layer": layer})
    return msp.add_lwpolyline(pts, format="xyb", close=closed, dxfattribs={"layer": layer})


def make(version, path):
    doc = ezdxf.new(version, setup=True)
    old = version in ("R12", "R2000", "R2004")
    if old:
        doc.encoding = "cp932"                       # 日本語版 CAD の旧形式は Shift_JIS
        doc.header["$DWGCODEPAGE"] = "ANSI_932"
    if version != "R12":
        doc.units = units.MM
    msp = doc.modelspace()
    for name, color in [("外形", 7), ("ノズル", 3), ("寸法", 2), ("文字", 4), ("補助", 8)]:
        doc.layers.add(name, color=color)
    doc.layers.add("図枠", color=1).freeze()         # 図枠・表題欄: フリーズ
    doc.layers.add("客先", color=6).off()            # 客先名: OFF

    # --- ブロック: JIS 10K 100A 相当のフランジ（外径 210・管 114.3・8-φ19・中心円径 175）
    blk = doc.blocks.new("FLG100A")
    blk.add_circle((0, 0), 105.0, dxfattribs={"layer": "0"})      # レイヤー 0 → 参照側のレイヤーに従う
    blk.add_circle((0, 0), 57.15, dxfattribs={"layer": "0"})
    for i in range(8):
        a = math.radians(22.5 + 45 * i)
        blk.add_circle((87.5 * math.cos(a), 87.5 * math.sin(a)), 9.5, dxfattribs={"layer": "0"})
    blk.add_line((-120, 0), (120, 0), dxfattribs={"layer": "補助"})  # 中心線
    blk.add_line((0, -120), (0, 120), dxfattribs={"layer": "補助"})
    asm = doc.blocks.new("NOZ_ASSY")                  # 入れ子（ブロックの中のブロック参照）
    asm.add_blockref("FLG100A", (0, 0), dxfattribs={"layer": "0"})
    asm.add_text("N3", dxfattribs={"layer": "文字", "height": 40}).set_placement((130, 60))
    sq = doc.blocks.new("OVAL")                       # 非一様縮尺で参照する円（展開しない想定）
    sq.add_circle((0, 0), 50.0)

    # --- 外形: 平面図（八角形のポリライン）
    P = [(X0 + C, Y0), (X0 + W - C, Y0), (X0 + W, Y0 + C), (X0 + W, Y0 + D - C),
         (X0 + W - C, Y0 + D), (X0 + C, Y0 + D), (X0, Y0 + D - C), (X0, Y0 + C)]
    poly(msp, version, [(x, y, 0) for x, y in P], "外形")
    # --- 外形: 正面図（LINE 4 本。端点は一致）
    fx, fy, fw, fh = FRONT
    R = [(fx, fy), (fx + fw, fy), (fx + fw, fy + fh), (fx, fy + fh)]
    for i in range(4):
        msp.add_line(R[i], R[(i + 1) % 4], dxfattribs={"layer": "外形"})
    # --- 外形: かまぼこ形（直線 3 本 + 鏡像の円弧）。円弧は押し出し方向 (0,0,-1)
    #     世界座標で中心 (5200, 2600)・半径 300 の上半円。OCS では x が反転し、角度も反転する
    cx, cy, r = 5200.0, 2600.0, 300.0
    msp.add_line((cx - r, cy), (cx - r, cy - 400), dxfattribs={"layer": "外形"})
    msp.add_line((cx - r, cy - 400), (cx + r, cy - 400), dxfattribs={"layer": "外形"})
    msp.add_line((cx + r, cy - 400), (cx + r, cy), dxfattribs={"layer": "外形"})
    msp.add_arc((-cx, cy), r, 0, 180, dxfattribs={"layer": "外形", "extrusion": (0, 0, -1)})

    # --- ノズル
    msp.add_blockref("FLG100A", FLANGES[0][:2], dxfattribs={"layer": "ノズル"})
    msp.add_blockref("FLG100A", FLANGES[1][:2], dxfattribs={"layer": "ノズル", "rotation": FLANGES[1][2]})
    msp.add_blockref("NOZ_ASSY", FLANGES[2][:2], dxfattribs={"layer": "ノズル"})
    mx, my, mr = MANHOLE
    msp.add_circle((-mx, my), mr, dxfattribs={"layer": "ノズル", "extrusion": (0, 0, -1)})   # 鏡像の円
    ax, ay, ar = ARC_CIRCLE
    msp.add_arc((ax, ay), ar, 0, 180, dxfattribs={"layer": "ノズル"})
    msp.add_arc((ax, ay), ar, 180, 360, dxfattribs={"layer": "ノズル"})
    bx, by, br = BULGE_CIRCLE
    poly(msp, version, [(bx - br, by, 1), (bx + br, by, 1)], "ノズル")
    msp.add_blockref("OVAL", (4500, 3100), dxfattribs={"layer": "ノズル", "xscale": 1.0, "yscale": 2.0})

    # --- 文字
    def text(s, x, y, layer="文字", h=50):
        msp.add_text(s, dxfattribs={"layer": layer, "height": h}).set_placement((x, y))
    text("N1 100A JIS10K RF", 1650, 3050)
    text("N2 100A JIS10K RF", 2450, 3050)
    text("MH %%c355", 1350, 2200)
    text("タンク平面図 S=1/1", 1000, 3500, h=80)
    text("株式会社テスト客先 御中", 1000, 3700, layer="客先", h=80)       # OFF のレイヤー
    text("図番 SECRET-123", 4000, 300, layer="図枠", h=60)                 # フリーズのレイヤー
    if version != "R12":
        msp.add_mtext("\\A1;{\\fMS Gothic|b0|i0|c128|p49;正面図}\\P{\\H0.7x;H=925}", dxfattribs={"layer": "文字", "char_height": 60, "insert": (1000, 1650)})
    # 図枠（フリーズ）: モデル空間全体を囲む長方形
    poly(msp, version, [(500, 100, 0), (6000, 100, 0), (6000, 4000, 0), (500, 4000, 0)], "図枠")

    # --- 寸法（無名ブロック *D… が作られる）
    dim = msp.add_linear_dim(base=(X0, Y0 - 250), p1=(X0, Y0), p2=(X0 + W, Y0), dimstyle="EZDXF", override={"dimtxt": 60, "dimasz": 40, "dimlfac": 1}, dxfattribs={"layer": "寸法"})
    dim.render()
    dim2 = msp.add_linear_dim(base=(X0 - 250, Y0), p1=(X0, Y0), p2=(X0, Y0 + D), angle=90, dimstyle="EZDXF", override={"dimtxt": 60, "dimasz": 40, "dimlfac": 1}, dxfattribs={"layer": "寸法"})
    dim2.render()
    dim3 = msp.add_linear_dim(base=(fx + fw + 250, fy), p1=(fx + fw, fy), p2=(fx + fw, fy + fh), angle=90, text="H=<>", dimstyle="EZDXF", override={"dimtxt": 60, "dimasz": 40, "dimlfac": 1}, dxfattribs={"layer": "寸法"})
    dim3.render()

    # --- 表示だけの図形（輪郭・3D には使わない想定）
    msp.add_point((5200, 3300), dxfattribs={"layer": "補助"})
    if version != "R12":
        msp.add_ellipse((5200, 3500), major_axis=(200, 0), ratio=0.5, dxfattribs={"layer": "補助"})
        msp.add_spline([(4800, 1500), (5000, 1700), (5300, 1400), (5600, 1600)], dxfattribs={"layer": "補助"})
        h = msp.add_hatch(color=8, dxfattribs={"layer": "補助"})
        h.paths.add_polyline_path([(4800, 700), (5400, 700), (5400, 1100), (4800, 1100)], is_closed=True)

    # --- ペーパー空間（図枠と表題欄。モデルの抽出に混ざってはいけない）
    psp = doc.layout("Layout1") if version != "R12" else doc.layout()
    psp.add_line((0, 0), (420, 0)); psp.add_line((420, 0), (420, 297)); psp.add_line((420, 297), (0, 297)); psp.add_line((0, 297), (0, 0))
    psp.add_circle((300, 100), 30.0)
    psp.add_text("PAPER-ONLY 表題欄", dxfattribs={"height": 5}).set_placement((300, 20))
    doc.saveas(path)


def make_tricky(version, path, crlf=False):
    """読み違い・情報漏れが起きやすい形を集めた図面。
    見えてはいけない文字は「…SECRET」、見えるべき文字は「…OK」等で区別する。"""
    from ezdxf.enums import TextEntityAlignment
    doc = ezdxf.new(version, setup=True)
    if version in ("R12", "R2000", "R2004"):
        doc.encoding = "cp932"
        doc.header["$DWGCODEPAGE"] = "ANSI_932"
    if version != "R12":
        doc.units = units.MM
    msp = doc.modelspace()
    for name, color in [("外形", 7), ("ノズル", 3), ("文字", 4)]:
        doc.layers.add(name, color=color)
    doc.layers.add("図枠", color=1).freeze()
    doc.layers.add("客先", color=6).off()
    doc.layers.add("HIDDEN_IN_BLOCK", color=5).off()

    # --- 外形: 端点が 0.0001 ずれた LINE 4 本（3000 × 1500）
    R = [(0, 0), (3000, 0), (3000, 1500), (0, 1500)]
    eps = 1e-4
    for i in range(4):
        a, b = R[i], R[(i + 1) % 4]
        msp.add_line((a[0] + eps, a[1]), (b[0], b[1] + eps), dxfattribs={"layer": "外形"})

    # --- ノズルのブロック: 属性（ノズル番号）・非対称の目印の円・OFF レイヤーの文字・非表示属性・定数属性
    blk = doc.blocks.new("NOZ")
    blk.add_circle((0, 0), 105.0)
    blk.add_circle((0, 0), 57.15)
    for i in range(4):
        a = math.radians(45 + 90 * i)
        blk.add_circle((87.5 * math.cos(a), 87.5 * math.sin(a)), 9.5)
    blk.add_circle((200, 0), 20.0)                     # 鏡像の確認用（x=+200 側だけにある円）
    blk.add_attdef("NO", (120, 80), dxfattribs={"height": 40, "layer": "文字"})
    inv = blk.add_attdef("MEMO", (120, 20), dxfattribs={"height": 40, "layer": "文字"})
    inv.is_invisible = True                            # 非表示属性（CAD 画面には出ない）
    cst = blk.add_attdef("KIND", (120, -60), text="CONST-ATTR-OK", dxfattribs={"height": 40, "layer": "文字"})
    cst.is_const = True                                # 定数属性（値はブロック定義側。常に表示される）
    blk.add_text("BLOCK-HIDDEN-SECRET", dxfattribs={"height": 30, "layer": "HIDDEN_IN_BLOCK"}).set_placement((0, -200))
    r1 = msp.add_blockref("NOZ", (800, 800), dxfattribs={"layer": "ノズル"})
    r1.add_auto_attribs({"NO": "N9-ATTR", "MEMO": "INVISIBLE-ATTR-SECRET"})
    r2 = msp.add_blockref("NOZ", (2000, 800), dxfattribs={"layer": "ノズル", "xscale": -1.0})   # 鏡像の配置
    r2.add_auto_attribs({"NO": "N10-MIRROR", "MEMO": "INVISIBLE-ATTR-SECRET"})

    # --- 表題欄のブロックをフリーズのレイヤーに配置。中身は表示レイヤー（文字・外形）にも置いてある
    tb = doc.blocks.new("TITLE")
    frame = [(0, 0), (800, 0), (800, 300), (0, 300)]
    if version == "R12":
        tb.add_polyline2d(frame, close=True, dxfattribs={"layer": "外形"})
    else:
        tb.add_lwpolyline(frame, close=True, dxfattribs={"layer": "外形"})
    tb.add_attdef("CUSTOMER", (20, 200), dxfattribs={"height": 40})
    tb.add_text("TITLE-STATIC-SECRET", dxfattribs={"height": 40}).set_placement((20, 100))
    tb.add_text("TITLE-LAYERED-SECRET", dxfattribs={"height": 40, "layer": "文字"}).set_placement((20, 30))
    t = msp.add_blockref("TITLE", (3200, -600), dxfattribs={"layer": "図枠"})
    t.add_auto_attribs({"CUSTOMER": "ACME-ATTR-SECRET"})
    lg = doc.blocks.new("LOGO")
    lg.add_text("LOGO-SECRET", dxfattribs={"height": 50, "layer": "0"}).set_placement((0, 0))
    msp.add_blockref("LOGO", (3200, 1800), dxfattribs={"layer": "客先"})

    # --- 入れ子: ブロックの中のブロック参照に属性が付く。表示レイヤーと OFF レイヤーの両方へ配置
    tag = doc.blocks.new("TAGBOX")
    tag.add_attdef("T", (0, 0), dxfattribs={"height": 40, "layer": "文字"})
    for name, val in (("WRAP_OK", "NESTED-ATTR-OK"), ("WRAP_NG", "NESTED-ATTR-SECRET")):
        w = doc.blocks.new(name)
        w.add_blockref("TAGBOX", (0, 0)).add_auto_attribs({"T": val})
    msp.add_blockref("WRAP_OK", (1300, 400), dxfattribs={"layer": "文字"})
    msp.add_blockref("WRAP_NG", (1300, 1900), dxfattribs={"layer": "客先"})

    # --- 文字: 位置合わせ・制御コード
    def text(s, x, y, **kw):
        return msp.add_text(s, dxfattribs={"layer": "文字", "height": 50, **kw}).set_placement((x, y))
    msp.add_text("CENTERED", dxfattribs={"layer": "文字", "height": 50}).set_placement((1500, 1300), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_text("RIGHT", dxfattribs={"layer": "文字", "height": 50}).set_placement((2900, 100), align=TextEntityAlignment.RIGHT)
    text("\\U+30BF\\U+30F3\\U+30AF \\U+2205200", 100, 100)       # \U+XXXX → タンク ∅200
    text("\\M+1835E\\M+18393\\M+1834E", 100, 200)                # \M+1XXXX（Shift_JIS）→ タンク
    text("%%uUNDER%%u 45%%d %%p0.5", 100, 300)
    text("ROT90", 2950, 600, rotation=90)

    # --- 引出線（LEADER + MTEXT）とマルチ引出線（文字 / 記号ブロック）
    if version != "R12":
        msp.add_leader([(800, 905), (1000, 1100), (1200, 1100)], dxfattribs={"layer": "文字"})
        msp.add_mtext("LEADER-NOTE N9\\P100A JIS10K", dxfattribs={"layer": "文字", "char_height": 40, "insert": (1210, 1120)})
    if version not in ("R12", "R2000", "R2004", "R2007"):
        from ezdxf.math import Vec2
        from ezdxf.render import ConnectionSide
        ml = msp.add_multileader_mtext("Standard", dxfattribs={"layer": "文字"})
        ml.set_content("MLEADER-TEXT N10", char_height=40)
        ml.add_leader_line(ConnectionSide.left, [Vec2(2000, 905)])
        ml.build(insert=Vec2(2200, 1150))
        bal = doc.blocks.new("BALLOON")
        bal.add_circle((0, 0), 40.0)
        bal.add_attdef("TAG", (0, 0), dxfattribs={"height": 40})
        mb = msp.add_multileader_block("Standard", dxfattribs={"layer": "文字"})
        mb.set_content(name="BALLOON")
        mb.set_attribute("TAG", "BALLOON-7")
        mb.add_leader_line(ConnectionSide.right, [Vec2(2600, 1400)])
        mb.build(insert=Vec2(2400, 1700))
        mh = msp.add_multileader_mtext("Standard", dxfattribs={"layer": "客先"})   # OFF レイヤーのマルチ引出線
        mh.set_content("MLEADER-SECRET", char_height=40)
        mh.add_leader_line(ConnectionSide.left, [Vec2(500, 1400)])
        mh.build(insert=Vec2(600, 1800))
    doc.saveas(path)
    if crlf:   # Windows の CAD と同じ CR+LF 改行にする
        b = open(path, "rb").read().replace(b"\r\n", b"\n").replace(b"\n", b"\r\n")
        open(path, "wb").write(b)


if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(os.path.abspath(__file__)), "cad")
    os.makedirs(out, exist_ok=True)
    for v in VERSIONS:
        p = os.path.join(out, f"cad_{v}.dxf")
        make(v, p)
        print(v, os.path.getsize(p), "bytes")
    for v, crlf in (("R12", False), ("R2000", True), ("R2010", True)):
        p = os.path.join(out, f"cad_T{v[1:]}.dxf")
        make_tricky(v, p, crlf=crlf)
        print("T" + v[1:], os.path.getsize(p), "bytes")
    doc = ezdxf.new("R2010")
    doc.modelspace().add_circle((0, 0), 10)
    doc.saveas(os.path.join(out, "cad_BIN.dxf"), fmt="bin")
    print("BIN", os.path.getsize(os.path.join(out, "cad_BIN.dxf")), "bytes")
