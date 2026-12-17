#!/usr/bin/env python3
"""
server.py — DXF -> 3D STEP V8 Local Server & Windows Clipboard Bridge
- Uses Python standard library ONLY (no external pip packages required).
- Strictly bound to 127.0.0.1 (localhost only).
- Enables automatic detection when user copies an AI (Copilot / Claude) 3D recipe.
"""

import ctypes
import hashlib
import json
import mimetypes
import os
import platform
import re
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PROMPT_MARKER = "__V8_DXF_PROMPT_MARKER__"
CLIPBOARD_LOCK = threading.Lock()
LAST_PROMPT_HASH = ""
APP_VERSION = "unknown"  # filled in main() from dxf_worker.js (single source of the version text)
CLIP_CACHE = (0, "")  # (sequence number, text): last clipboard text, reused while Windows says it is unchanged
# Windows device names: opening a "file" with one of these names can block a handler thread forever.
RESERVED_NAMES = {"CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"} | {f"COM{i}" for i in range(10)} | {f"LPT{i}" for i in range(10)}


def say(jp, en):
    """Print a Japanese message; fall back to plain English when the console cannot show it."""
    try:
        print(jp, flush=True)
    except Exception:
        print(en, flush=True)


def read_app_version():
    try:
        here = os.path.dirname(os.path.abspath(__file__))
        with open(os.path.join(here, "dxf_worker.js"), "r", encoding="utf-8") as fh:
            head = fh.read(4000)
        m = re.search(r'APP_VERSION\s*=\s*"([^"]{1,40})"', head)
        return m.group(1) if m else "unknown"
    except Exception:
        return "unknown"

# Ensure proper MIME types on Windows registry-impaired machines
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("application/javascript", ".mjs")
mimetypes.add_type("application/wasm", ".wasm")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("application/json", ".json")

IS_WINDOWS = (os.name == "nt")

if IS_WINDOWS:
    CF_UNICODETEXT = 13
    GMEM_MOVEABLE = 0x0002

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32

    user32.OpenClipboard.argtypes = [ctypes.c_void_p]
    user32.OpenClipboard.restype = ctypes.c_bool
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = ctypes.c_bool
    user32.EmptyClipboard.argtypes = []
    user32.EmptyClipboard.restype = ctypes.c_bool
    user32.IsClipboardFormatAvailable.argtypes = [ctypes.c_uint]
    user32.IsClipboardFormatAvailable.restype = ctypes.c_bool
    user32.GetClipboardData.argtypes = [ctypes.c_uint]
    user32.GetClipboardData.restype = ctypes.c_void_p
    user32.SetClipboardData.argtypes = [ctypes.c_uint, ctypes.c_void_p]
    user32.SetClipboardData.restype = ctypes.c_void_p
    user32.GetClipboardSequenceNumber.argtypes = []
    user32.GetClipboardSequenceNumber.restype = ctypes.c_uint

    kernel32.GlobalLock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [ctypes.c_void_p]
    kernel32.GlobalUnlock.restype = ctypes.c_bool
    kernel32.GlobalAlloc.argtypes = [ctypes.c_uint, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = ctypes.c_void_p
    kernel32.GlobalFree.argtypes = [ctypes.c_void_p]
    kernel32.GlobalFree.restype = ctypes.c_void_p


def read_clipboard_text():
    """Read Unicode text from Windows clipboard safely (returns (ok, text, error))."""
    if not IS_WINDOWS:
        return False, "", "Non-Windows platform"

    with CLIPBOARD_LOCK:
        opened = False
        for _ in range(5):
            if user32.OpenClipboard(None):
                opened = True
                break
            time.sleep(0.03)  # other apps may hold the clipboard briefly
        if not opened:
            return False, "", "Clipboard busy"

        try:
            if not user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
                return True, "", None
            handle = user32.GetClipboardData(CF_UNICODETEXT)
            if not handle:
                return True, "", None
            ptr = kernel32.GlobalLock(handle)
            if not ptr:
                return False, "", "GlobalLock failed"
            try:
                text = ctypes.wstring_at(ptr)
                return True, text, None
            finally:
                kernel32.GlobalUnlock(handle)
        except Exception as exc:
            return False, "", str(exc)
        finally:
            user32.CloseClipboard()


def write_clipboard_text(text):
    """Write Unicode text into Windows clipboard safely (returns (ok, error))."""
    if not IS_WINDOWS:
        return False, "Non-Windows platform"

    with CLIPBOARD_LOCK:
        opened = False
        for _ in range(5):
            if user32.OpenClipboard(None):
                opened = True
                break
            time.sleep(0.03)  # other apps may hold the clipboard briefly
        if not opened:
            return False, "Clipboard busy"

        hmem = None
        try:
            user32.EmptyClipboard()
            encoded = (text + "\0").encode("utf-16-le")
            hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(encoded))
            if not hmem:
                return False, "GlobalAlloc failed"
            ptr = kernel32.GlobalLock(hmem)
            if not ptr:
                kernel32.GlobalFree(hmem)
                hmem = None
                return False, "GlobalLock failed"
            try:
                ctypes.memmove(ptr, encoded, len(encoded))
            finally:
                kernel32.GlobalUnlock(hmem)

            if not user32.SetClipboardData(CF_UNICODETEXT, hmem):
                kernel32.GlobalFree(hmem)
                hmem = None
                return False, "SetClipboardData failed"
            # Ownership transferred to OS on success
            hmem = None
            return True, None
        except Exception as exc:
            if hmem:
                kernel32.GlobalFree(hmem)
            return False, str(exc)
        finally:
            user32.CloseClipboard()


def read_clipboard_text_cached():
    """Same as read_clipboard_text(), but does not open the clipboard again while Windows reports
    that its content has not changed (the page polls about once a second; opening the clipboard
    that often can get in the way of other applications)."""
    global CLIP_CACHE
    seq = 0
    if IS_WINDOWS:
        try:
            seq = int(user32.GetClipboardSequenceNumber())
        except Exception:
            seq = 0
    cached_seq, cached_text = CLIP_CACHE  # one read of the pair (handlers run on several threads)
    if seq != 0 and seq == cached_seq:
        return True, cached_text, None
    # The number is read BEFORE the text: if the clipboard changes in between, the next poll sees a
    # newer number and reads again, so a stale text can never be served under a current number.
    ok, text, err = read_clipboard_text()
    if ok and seq != 0:
        CLIP_CACHE = (seq, text)
    return ok, text, err


def looks_like_ai_recipe(text):
    """Lightweight pre-filter so polling only hands over text that is shaped like an AI answer
    (a JSON recipe). Ordinary text that merely contains words such as "scale" or "height" is NOT
    handed to the page: unrelated clipboard contents must stay out of the tool."""
    if not text or len(text) < 20:
        return False
    if PROMPT_MARKER in text:
        return False
    # The marker line can get lost when the prompt is copied back out of a chat window: also treat
    # text that carries words only the prompt itself contains as "our own prompt", not as an answer.
    if ('"availableFlangeMasterKeys"' in text and '"bodyLoops"' in text and "【DXF抽出サマリJSON】" in text
            and ("【厳守ルール" in text or "【出力JSONスキーマ】" in text)):
        return False
    low = text.lower()
    if '"v8_recipe"' in low or '"bodies"' in low or '"flanges"' in low or '"scaleproposal"' in low:
        return True
    return False


def build_csp(script_src):
    return "; ".join([
        "default-src 'self'",
        script_src,
        "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:",
        "connect-src 'self'",
        "worker-src 'self' blob:",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'none'",
        "frame-ancestors 'none'",
    ])


# 通常のページ・スクリプト: 読み込み元も通信先も自分自身 (127.0.0.1) だけ。
CSP_POLICY = build_csp("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'")
# 3D生成ワーカー (cad_worker.js) のみ: 同梱の OpenCASCADE(WASM) の接続コードが内部で new Function を使うため
# 'unsafe-eval' を許可する。読み込み元・通信先の制限（自分自身のみ）は同じ。
CSP_POLICY_CAD_WORKER = build_csp("script-src 'self' 'wasm-unsafe-eval' 'unsafe-eval'")

ALLOWED_HOSTS = set()  # filled in main(): "127.0.0.1:<port>", "localhost:<port>"


class V8RequestHandler(SimpleHTTPRequestHandler):
    def host_ok(self):
        """Every request (pages and files too, not only /api) must be addressed to this server by
        its own name. Blocks DNS-rebinding (evil.example -> 127.0.0.1) from reading anything."""
        host = (self.headers.get("Host") or "").lower()
        if host in ALLOWED_HOSTS:
            return True
        self.send_json(403, {"ok": False, "error": "Forbidden host"})
        return False

    def list_directory(self, path):
        # No folder listings: only the files the page asks for by name are served.
        self.send_error(404, "Not found")
        return None

    def reserved_name(self):
        """True (and a 404 is sent) when the path names a Windows device such as CON or NUL."""
        for seg in self.path.split("?", 1)[0].split("#", 1)[0].replace("\\", "/").split("/"):
            if seg.split(".", 1)[0].strip().upper() in RESERVED_NAMES:
                self.send_error(404, "Not found")
                return True
        return False

    def do_HEAD(self):
        if not self.host_ok() or self.reserved_name():
            return
        super().do_HEAD()

    def log_request(self, code="-", size="-"):
        # Keep the black window quiet: only problems (4xx / 5xx) are printed.
        try:
            if int(code) < 400:
                return
        except (TypeError, ValueError):
            pass
        super().log_request(code, size)

    def api_guard(self, require_json=False):
        """Reject requests to /api/* that do not come from this page itself.
        - Host check blocks DNS-rebinding (evil.example -> 127.0.0.1).
        - Origin check blocks other websites open in Edge.
        - POST must be application/json, which forces a CORS preflight that this
          server never answers, so cross-site 'simple' POSTs cannot overwrite the clipboard."""
        host = (self.headers.get("Host") or "").lower()
        if host not in ALLOWED_HOSTS:
            self.send_json(403, {"ok": False, "error": "Forbidden host"})
            return False
        origin = self.headers.get("Origin")
        if origin is not None and origin.lower() not in {"http://" + h for h in ALLOWED_HOSTS}:
            self.send_json(403, {"ok": False, "error": "Forbidden origin"})
            return False
        if require_json:
            ctype = (self.headers.get("Content-Type") or "").split(";", 1)[0].strip().lower()
            if ctype != "application/json":
                self.send_json(415, {"ok": False, "error": "Content-Type must be application/json"})
                return False
        return True

    def end_headers(self):
        # このツールは外部と一切通信しない。ブラウザ側でも強制する（スクリプト・通信先を自分自身に限定）。
        # self.path does not exist yet when a malformed request is rejected before parsing finishes
        is_cad_worker = (getattr(self, "path", "") or "").split("?", 1)[0] == "/cad_worker.js"
        self.send_header("Content-Security-Policy", CSP_POLICY_CAD_WORKER if is_cad_worker else CSP_POLICY)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def send_json(self, status, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        global LAST_PROMPT_HASH
        path = self.path.split("?", 1)[0]

        if not self.host_ok() or self.reserved_name():
            return
        if path == "/favicon.ico":
            # Edge asks for this on every page load; answer quietly instead of printing a 404.
            self.send_response(204)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        if path.startswith("/api/") and not self.api_guard():
            return

        if path == "/api/health":
            self.send_json(200, {
                "ok": True,
                "server": "dxf_step_v8",
                "version": APP_VERSION,
                "python": platform.python_version(),
                "clipboardAvailable": IS_WINDOWS
            })
            return

        if path == "/api/clipboard":
            ok, text, err = read_clipboard_text_cached()
            if not ok:
                self.send_json(200, {"ok": False, "error": err})
                return
            h = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()[:16] if text else ""
            is_self = (h != "" and h == LAST_PROMPT_HASH) or (PROMPT_MARKER in text)
            candidate = (not is_self) and looks_like_ai_recipe(text)
            self.send_json(200, {
                "ok": True,
                "hash": h,
                "length": len(text),
                "isSelfPrompt": is_self,
                "isRecipeCandidate": candidate,
                "text": text if candidate else ""
            })
            return

        super().do_GET()

    def do_POST(self):
        global LAST_PROMPT_HASH
        path = self.path.split("?", 1)[0]

        if not self.api_guard(require_json=True):
            return

        if path == "/api/clipboard":
            try:
                length = int(self.headers.get("Content-Length", "0"))
                if length < 0 or length > 8 * 1024 * 1024:
                    raise ValueError("payload too large")
                raw = self.rfile.read(length)
                data = json.loads(raw.decode("utf-8"))
                if not isinstance(data, dict) or not isinstance(data.get("text", ""), str):
                    raise ValueError("body must be an object with a text string")
                text = data.get("text", "")
                is_prompt = data.get("isPrompt", False) is True
            except Exception as exc:
                self.send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return

            ok, err = write_clipboard_text(text)
            if ok and is_prompt:
                LAST_PROMPT_HASH = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()[:16]
            self.send_json(200, {"ok": ok, "error": err, "length": len(text)})
            return

        self.send_json(404, {"ok": False, "error": "Unknown API endpoint"})


class V8Server(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows, SO_REUSEADDR would let a second copy of this server bind the same port silently
    # (the browser then talks to whichever copy answers - possibly an old version left running).
    allow_reuse_address = not IS_WINDOWS

    def server_bind(self):
        if IS_WINDOWS and hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            try:
                self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
            except OSError:
                pass
        super().server_bind()

    def handle_error(self, request, client_address):
        # The browser closing a connection early (tab closed, page reloaded) is not an error.
        exc = sys.exc_info()[1]
        if isinstance(exc, (ConnectionError, TimeoutError)):
            return
        super().handle_error(request, client_address)


def probe_existing(port):
    """Ask whatever already listens on the port whether it is this tool. Returns its version or None."""
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # never via a proxy
        with opener.open(f"http://127.0.0.1:{port}/api/health", timeout=2) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        if isinstance(data, dict) and data.get("server") == "dxf_step_v8":
            return str(data.get("version") or "<=V8.10")
    except Exception:
        pass
    return None


def open_edge(url):
    """Open the page in Microsoft Edge (same command start_v8.bat used before); fall back to the default browser."""
    try:
        if IS_WINDOWS:
            # cwd: cmd.exe complains when its working folder is a network share (UNC path)
            rc = subprocess.call([os.environ.get("COMSPEC") or "cmd.exe", "/c", "start", "", "msedge", url],
                                 cwd=os.environ.get("SystemRoot") or None, timeout=20)
            if rc == 0:
                return
    except Exception:
        pass
    try:
        import webbrowser
        webbrowser.open(url)
    except Exception:
        pass


def main():
    global APP_VERSION
    port = 8773
    want_open = False
    for arg in sys.argv[1:]:
        if arg == "--open-edge":
            want_open = True
            continue
        try:
            port = int(arg)
        except ValueError:
            pass
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    APP_VERSION = read_app_version()
    url = f"http://127.0.0.1:{port}/index.html"
    ALLOWED_HOSTS.update({f"127.0.0.1:{port}", f"localhost:{port}"})
    server = None
    other = None
    exc = None
    for attempt in range(6):
        try:
            server = V8Server(("127.0.0.1", port), V8RequestHandler)
            break
        except OSError as bind_exc:
            exc = bind_exc
            other = probe_existing(port)
            # On Windows the port can stay "in use" for a moment after the previous black window was
            # closed (the browser still holds a connection). Nobody answers the probe then: wait and retry.
            if other is not None or not IS_WINDOWS or attempt == 5:
                break
            if attempt == 0:
                say("前回の終了を待っています…（数秒かかることがあります）", "Waiting for the previous session to close...")
            time.sleep(1.0)
    if server is None:
        if other is not None and other == APP_VERSION:
            say(f"このツール ({APP_VERSION}) は、すでに別の黒い窓で動いています。そちらの画面を開きます。この窓は閉じてかまいません。",
                f"This tool ({APP_VERSION}) is already running in another window. Opening its page. You can close this window.")
            if want_open:
                open_edge(url)
            return 0
        if other is not None:
            say(f"[ERROR] 別の版 ({other}) の黒い窓が開いたままです。その黒い窓を閉じてから、もう一度 start_v8.bat を起動してください。（いま起動しようとした版: {APP_VERSION}）",
                f"[ERROR] Another version ({other}) of this tool is still running. Close its window, then start start_v8.bat again. (This version: {APP_VERSION})")
            return 2
        say(f"[ERROR] ポート {port} を、ほかのソフトが使っているため起動できません。（{exc}）",
            f"[ERROR] Port {port} is in use by another program. ({exc})")
        return 3

    print(f"V8 Server {APP_VERSION} running at {url} (ClipboardBridge={'ON' if IS_WINDOWS else 'OFF'})", flush=True)
    say("この黒い窓は、ツールを使っているあいだ閉じないでください（閉じるとツールが止まります）。終わるときは、この窓を閉じます。",
        "Keep this window open while you use the tool (closing it stops the tool). Close it when you have finished.")
    say(f"画面が自動で開かないときは、Microsoft Edge で {url} を開いてください。",
        f"If the page does not open by itself, open {url} in Microsoft Edge.")
    if want_open:
        # The port is already bound here, so the page cannot load before the server is ready.
        threading.Thread(target=open_edge, args=(url,), daemon=True).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
