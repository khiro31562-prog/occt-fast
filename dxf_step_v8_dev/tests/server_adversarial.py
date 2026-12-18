#!/usr/bin/env python3
"""意地悪試験（黒い窓 = server.py 側）。使い方: python3 server_adversarial.py <アプリのフォルダ> <ポート>

server.py を「本物のまま」読み込み、Windows のクリップボードだけを偽物（メモリ上の変数）に差し替えて、
/api/clipboard の本物の判定（自分の指示文かどうか・回答らしいかどうか）と、アクセス制限を確かめる。
Windows 固有の部分（実際のクリップボード API・ポートの排他）は、ここでは確かめられない。
"""
import http.client
import importlib.util
import json
import os
import re
import socket
import subprocess
import sys
import threading

APP = os.path.abspath(sys.argv[1])
PORT = int(sys.argv[2])
results = []


def ok(name, cond, extra=""):
    results.append(bool(cond))
    print("PASS" if cond else "FAIL", name, str(extra)[:160], flush=True)


spec = importlib.util.spec_from_file_location("v8server", os.path.join(APP, "server.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


class FakeUser32:
    """クリップボードの「変更番号」だけを持つ偽物。"""
    seq = 1

    def GetClipboardSequenceNumber(self):
        return FakeUser32.seq


clip = {"text": "", "reads": 0}


def fake_read():
    clip["reads"] += 1
    return True, clip["text"], None


def fake_write(text):
    clip["text"] = text
    FakeUser32.seq += 1
    return True, None


def set_clip(text):
    clip["text"] = text
    FakeUser32.seq += 1


m.IS_WINDOWS = True
m.user32 = FakeUser32()
m.read_clipboard_text = fake_read
m.write_clipboard_text = fake_write
os.chdir(APP)
m.APP_VERSION = m.read_app_version()
m.ALLOWED_HOSTS.update({f"127.0.0.1:{PORT}", f"localhost:{PORT}"})
server = m.V8Server(("127.0.0.1", PORT), m.V8RequestHandler)
threading.Thread(target=server.serve_forever, daemon=True).start()


def req(method, path, headers=None, body=None, host=None):
    c = http.client.HTTPConnection("127.0.0.1", PORT, timeout=10)
    h = dict(headers or {})
    c.putrequest(method, path, skip_host=True)
    c.putheader("Host", host or f"127.0.0.1:{PORT}")
    data = body.encode("utf-8") if isinstance(body, str) else body
    if data is not None:
        c.putheader("Content-Length", str(len(data)))
    for k, v in h.items():
        c.putheader(k, v)
    c.endheaders()
    if data is not None:
        c.send(data)
    r = c.getresponse()
    raw = r.read()
    c.close()
    try:
        js = json.loads(raw.decode("utf-8"))
    except Exception:
        js = None
    return r.status, js, raw, dict(r.getheaders())


JSONH = {"Content-Type": "application/json"}

# ---- G5/G6: アクセス制限
st, js, raw, hd = req("GET", "/index.html")
ok("G 正しい宛先なら index.html を返す", st == 200 and b"<html" in raw[:2000].lower())
ok("G ページに外部通信を禁じる設定 (CSP) が付く", "connect-src 'self'" in hd.get("Content-Security-Policy", ""))
st, js, raw, _ = req("GET", "/index.html", host="evil.example")
ok("G5 よその名前 (Host) では、ページも返さない (403)", st == 403, st)
st, js, raw, _ = req("GET", "/vendor/replicad.js", host=f"evil.example:{PORT}")
ok("G5 よその名前では、部品のファイルも返さない (403)", st == 403, st)
st, js, raw, _ = req("HEAD", "/index.html", host="evil.example")
ok("G5 HEAD でも同じ (403)", st == 403, st)
st, js, raw, _ = req("GET", "/api/health", headers={"Origin": "http://evil.example"})
ok("G5 よそのサイトからの API 呼び出しは 403", st == 403, st)
for d in ("/vendor/", "/sample/", "/vendor"):
    st, js, raw, _ = req("GET", d)
    ok(f"G6 フォルダの一覧は出さない ({d})", st in (301, 404) and b"Directory listing" not in raw, st)
st, js, raw, _ = req("GET", "/%2e%2e/%2e%2e/%2e%2e/etc/passwd")
ok("G フォルダの外のファイルは返さない", st == 404 and b"root:" not in raw, st)
st, js, raw, _ = req("GET", "/api/health")
ver = re.search(r'APP_VERSION\s*=\s*"([^"]+)"', open(os.path.join(APP, "dxf_worker.js"), encoding="utf-8").read(4000)).group(1)
ok("G /api/health が版を返す（dxf_worker.js と同じ）", st == 200 and js and js.get("version") == ver and js.get("server") == "dxf_step_v8", js)

# ---- 二巡目の検査で見つかった点
st, js, raw, _ = req("GET", "/favicon.ico")
ok("G Edge が毎回たずねる /favicon.ico には静かに答える (204)", st == 204, st)
for name in ("/con", "/NUL", "/vendor/aux.js", "/com1.txt", "/sample/LPT1"):
    st, js, raw, _ = req("GET", name)
    ok(f"G Windows の装置名 ({name}) は開かない (404)", st == 404, st)
for bad in (b"\x16\x03\x01 foo bar\r\n\r\n", b"GARBAGE\r\n\r\n", b"GET /" + b"a" * 70000 + b" HTTP/1.1\r\n\r\n"):
    sk = socket.create_connection(("127.0.0.1", PORT), timeout=5)
    sk.sendall(bad)
    try:
        resp = sk.recv(4000)
    except Exception:
        resp = b""
    sk.close()
    ok("G 壊れた通信を受けても、エラー応答を返して動き続ける", resp.startswith(b"HTTP/") and b"Content-Security-Policy" in resp, resp[:40])
st, js, raw, _ = req("GET", "/api/health")
ok("G その後もふつうに応答する", st == 200)

# ---- G7: 不正な POST
before = clip["text"]
st, js, raw, _ = req("POST", "/api/clipboard", headers={"Content-Type": "text/plain"}, body='{"text":"x"}')
ok("G7 JSON でない POST は 415", st == 415, st)
st, js, raw, _ = req("POST", "/api/clipboard", headers=JSONH, body='["a","b"]')
ok("G7 配列の POST は 400", st == 400, st)
st, js, raw, _ = req("POST", "/api/clipboard", headers=JSONH, body='{"text": 123}')
ok("G7 text が文字列でない POST は 400", st == 400, st)
st, js, raw, _ = req("POST", "/api/clipboard", headers=JSONH, body='{"text": null}')
ok("G7 text が null の POST は 400（\"None\" と書き込まない）", st == 400, st)
st, js, raw, _ = req("POST", "/api/clipboard", headers=JSONH, body="{broken")
ok("G7 壊れた JSON は 400", st == 400, st)
st, js, raw, _ = req("POST", "/api/other", headers=JSONH, body="{}")
ok("G7 知らない API は 404", st == 404, st)
st, js, raw, _ = req("POST", "/api/clipboard", headers=dict(JSONH, Origin="http://evil.example"), body='{"text":"x"}')
ok("G7 よそのサイトからの POST は 403", st == 403, st)
ok("G7 不正な POST ではクリップボードが変わらない", clip["text"] == before)

# ---- C4/C5: 自動受信の判定（本物のロジック）
set_clip("打合せメモ: 縮尺は 1/15。高さ 925、外形 3360。L1 は平面図。担当: 山田（客先: ○○工業）")
st, js, raw, _ = req("GET", "/api/clipboard")
ok("C4 「縮尺」「高さ」を含むだけの無関係な文章は、画面に渡さない", js["ok"] and js["isRecipeCandidate"] is False and js["text"] == "", js)
recipe = '```json\n{"schema":"v8_recipe","unit":"mm","scale":15,"bodies":[],"flanges":[]}\n```'
set_clip(recipe)
st, js, raw, _ = req("GET", "/api/clipboard")
ok("C AI の回答（JSON レシピ）は渡す", js["isRecipeCandidate"] is True and js["text"] == recipe)
set_clip("ご依頼の【DXF抽出サマリJSON】を確認しました。\n" + recipe)
st, js, raw, _ = req("GET", "/api/clipboard")
ok("B11 見出しの語を引用した回答も渡す", js["isRecipeCandidate"] is True)
prompt = "<!-- " + m.PROMPT_MARKER + " -->\n指示文 \"bodies\" \"flanges\" 【DXF抽出サマリJSON】"
st, js, raw, _ = req("POST", "/api/clipboard", headers=JSONH, body=json.dumps({"text": prompt, "isPrompt": True}))
ok("C 指示文をクリップボードへ書ける", st == 200 and js["ok"] and clip["text"] == prompt)
st, js, raw, _ = req("GET", "/api/clipboard")
ok("C5 ツール自身の指示文は回答として扱わない", js["isSelfPrompt"] is True and js["isRecipeCandidate"] is False and js["text"] == "", js)
set_clip("はい。\n" + prompt + "\n" + recipe)
st, js, raw, _ = req("GET", "/api/clipboard")
ok("C5 指示文ごとコピーした文章（目印入り）は渡さない", js["isRecipeCandidate"] is False and js["text"] == "")
# 二巡目: 目印の行が消えた指示文（貼り付け先やコピーのしかたで消えることがある）
set_clip("【厳守ルール】\n1. ...\n【出力JSONスキーマ】\n```json\n{\"schema\": \"v8_recipe\", \"bodies\": [], \"flanges\": []}\n```\n【DXF抽出サマリJSON】\n```json\n{\"meta\": {\"availableFlangeMasterKeys\": [\"JIS 5K FF\"]}, \"bodyLoops\": []}\n```")
st, js, raw, _ = req("GET", "/api/clipboard")
ok("C5 目印の行が消えた指示文も、回答として画面に渡さない", js["isRecipeCandidate"] is False and js["text"] == "", js)
quoting = "【厳守ルール（安全原則）】2-1 に従い、\"availableFlangeMasterKeys\" に無い規格は書いていません。\n" + recipe
set_clip(quoting)
st, js, raw, _ = req("GET", "/api/clipboard")
ok("C5 指示文のルールを引用しただけの回答は、回答として渡す", js["isRecipeCandidate"] is True and js["text"] == quoting, js)

# ---- C6: クリップボードが変わっていなければ開き直さない
set_clip(recipe)
r0 = clip["reads"]
for _ in range(5):
    st, js, raw, _ = req("GET", "/api/clipboard")
ok("C6 変更が無いあいだは、クリップボードを 1 回しか開かない", clip["reads"] - r0 == 1 and js["text"] == recipe, clip["reads"] - r0)
set_clip(recipe + "\n ")
st, js, raw, _ = req("GET", "/api/clipboard")
ok("C6 変わったら読み直す", clip["reads"] - r0 == 2 and js["text"] == recipe + "\n ")

# ---- G2〜G4: 二重起動
env = dict(os.environ, PYTHONDONTWRITEBYTECODE="1", PYTHONIOENCODING="utf-8")


def launch(port):
    p = subprocess.run([sys.executable, os.path.join(APP, "server.py"), str(port)], capture_output=True, timeout=20, env=env)
    return p.returncode, (p.stdout + p.stderr).decode("utf-8", "replace")


rc, out = launch(PORT)
ok("G2 同じ版がすでに動いているとき、2 つ目は案内を出して正常終了", rc == 0 and "すでに" in out, f"{rc} {out[:120]}")
m.APP_VERSION = "V8.9.0"
rc, out = launch(PORT)
ok("G3 別の版が動いているときは起動せず、その版を閉じるよう案内", rc == 2 and "V8.9.0" in out and "閉じて" in out, f"{rc} {out[:120]}")
m.APP_VERSION = ver
s = socket.socket()
s.bind(("127.0.0.1", 0))
s.listen(1)
other_port = s.getsockname()[1]
rc, out = launch(other_port)
ok("G4 ほかのソフトがポートを使っているときは起動せず、その旨を表示", rc == 3 and "ほかのソフト" in out, f"{rc} {out[:120]}")
s.close()

server.shutdown()
server.server_close()
print(f"SUMMARY PASS={sum(results)} FAIL={len(results) - sum(results)}")
sys.exit(0 if all(results) else 1)
