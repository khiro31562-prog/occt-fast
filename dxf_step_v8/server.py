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
import sys
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

PROMPT_MARKER = "__V8_DXF_PROMPT_MARKER__"
CLIPBOARD_LOCK = threading.Lock()
LAST_PROMPT_HASH = ""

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


def looks_like_ai_recipe(text):
    """Lightweight pre-filter so polling only sends potential AI answers."""
    if not text or len(text) < 20:
        return False
    if PROMPT_MARKER in text or "【DXF抽出サマリJSON】" in text:
        return False
    low = text.lower()
    if '"v8_recipe"' in low or '"bodies"' in low or '"flanges"' in low or '"scaleproposal"' in low:
        return True
    if ("縮尺" in text or "スケール" in text) and ("高さ" in text or "外形" in text or "l1" in low or "l2" in low):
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
        is_cad_worker = self.path.split("?", 1)[0] == "/cad_worker.js"
        self.send_header("Content-Security-Policy", CSP_POLICY_CAD_WORKER if is_cad_worker else CSP_POLICY)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        # Suppress noisy /api/clipboard polling logs
        if args and "/api/clipboard" in str(args[0]):
            return
        super().log_message(format, *args)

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

        if path.startswith("/api/") and not self.api_guard():
            return

        if path == "/api/health":
            self.send_json(200, {
                "ok": True,
                "server": "dxf_step_v8",
                "python": platform.python_version(),
                "clipboardAvailable": IS_WINDOWS
            })
            return

        if path == "/api/clipboard":
            ok, text, err = read_clipboard_text()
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
                text = str(data.get("text", ""))
                is_prompt = bool(data.get("isPrompt", False))
            except Exception as exc:
                self.send_json(400, {"ok": False, "error": f"Invalid JSON: {exc}"})
                return

            ok, err = write_clipboard_text(text)
            if ok and is_prompt:
                LAST_PROMPT_HASH = hashlib.sha256(text.encode("utf-8", errors="replace")).hexdigest()[:16]
            self.send_json(200, {"ok": ok, "error": err, "length": len(text)})
            return

        self.send_json(404, {"ok": False, "error": "Unknown API endpoint"})


def main():
    port = 8773
    if len(sys.argv) >= 2:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass
    os.chdir(os.path.dirname(os.path.abspath(__file__)))
    ALLOWED_HOSTS.update({f"127.0.0.1:{port}", f"localhost:{port}"})
    server = ThreadingHTTPServer(("127.0.0.1", port), V8RequestHandler)
    print(f"V8 Server running at http://127.0.0.1:{port}/index.html (ClipboardBridge={'ON' if IS_WINDOWS else 'OFF'})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nServer stopped.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
