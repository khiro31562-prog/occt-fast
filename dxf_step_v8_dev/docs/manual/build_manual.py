"""取扱説明書（1 つの HTML ファイル）を作る。

  使い方: python3 build_manual.py [画面写真のフォルダー=./shots] [出力先=../../../dxf_step_v8/manual.html] [原稿=manual_src.html]

manual_src.html の {{img:名前|説明|幅}} を、画面写真（減色して埋め込み）に置き換える。
画面写真は make_manual_shots.js で撮る。写真は説明書の中に埋め込むので、配布物は manual.html だけでよい。
"""
import base64
import datetime
import html
import io
import os
import re
import sys

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SHOTS = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "shots")
OUT = sys.argv[2] if len(sys.argv) > 2 else os.path.join(HERE, "..", "..", "..", "dxf_step_v8", "manual.html")
SRC = sys.argv[3] if len(sys.argv) > 3 else os.path.join(HERE, "manual_src.html")
MAX_W = 2000   # これより幅の広い写真は縮める（画面の 2 倍の解像度で撮っているため）


def app_version():
    src = open(os.path.join(HERE, "..", "..", "..", "dxf_step_v8", "dxf_worker.js"), encoding="utf-8").read()
    m = re.search(r'APP_VERSION = "V(\d+)\.(\d+)\.\d+"', src)
    return f"V{m.group(1)}.{m.group(2)}"


def data_uri(name):
    im = Image.open(os.path.join(SHOTS, name + ".png")).convert("RGB")
    if im.width > MAX_W:
        im = im.resize((MAX_W, round(im.height * MAX_W / im.width)), Image.LANCZOS)
    q = im.quantize(colors=160, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    buf = io.BytesIO()
    q.save(buf, "PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii"), im.width, im.height, len(buf.getvalue())


def main():
    src = open(SRC, encoding="utf-8").read()
    total = 0

    def repl(m):
        nonlocal total
        parts = m.group(1).split("|")
        name, cap, cls = parts[0], (parts[1] if len(parts) > 1 else ""), (parts[2] if len(parts) > 2 else "")
        uri, w, h, n = data_uri(name)
        total += n
        figcap = f"<figcaption>{html.escape(cap)}</figcaption>" if cap else ""
        return (f'<figure class="{cls}"><img src="{uri}" width="{w // 2}" height="{h // 2}" style="height:auto" '
                f'alt="{html.escape(cap or name)}">{figcap}</figure>')

    out = re.sub(r"\{\{img:([^}]+)\}\}", repl, src)
    out = out.replace("{{version}}", app_version()).replace("{{date}}", datetime.date.today().isoformat())
    left = re.findall(r"\{\{[^}]*\}\}", out)
    if left:
        raise SystemExit(f"置き換え残り: {left[:5]}")
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(out)
    print(f"wrote {os.path.abspath(OUT)}  {os.path.getsize(OUT) / 1024:.0f} KB（写真 {total / 1024:.0f} KB）")


if __name__ == "__main__":
    main()
