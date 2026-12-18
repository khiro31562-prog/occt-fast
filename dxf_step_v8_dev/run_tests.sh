#!/usr/bin/env bash
# dxf_step_v8 のテストを一括実行する。
#   使い方: ./run_tests.sh [対象フォルダ] [ポート]
#   対象フォルダの既定は ../dxf_step_v8。zip を展開したフォルダを渡せば、配布物そのものを確認できる
#   （単体テストは常に ../dxf_step_v8 を対象にする）。
set -u
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "${1:-$HERE/../dxf_step_v8}" && pwd)"
PORT="${2:-8791}"
mkdir -p "$HERE/out"
fail=0
export PYTHONDONTWRITEBYTECODE=1
run() { # 名前, コマンド...
  local name="$1"; shift
  local log="$HERE/out/${name}.log"
  if "$@" > "$log" 2>&1 && ! grep -q '^FAIL' "$log"; then st=OK; else st=NG; fail=1; fi
  printf '%-4s %-22s PASS=%s FAIL=%s  (%s)\n' "$st" "$name" "$(grep -c '^PASS' "$log")" "$(grep -c '^FAIL' "$log")" "out/${name}.log"
  grep '^FAIL\|^NG \|^ERR\|^PAGEERROR' "$log" | cut -c1-200
}

echo "== 単体テスト（ブラウザ不要）"
run unit_logic          node "$HERE/tests/unit_logic.mjs"
run unit_flange_master  node "$HERE/tests/unit_flange_master.mjs"
run unit_general_drawing node "$HERE/tests/unit_general_drawing.mjs"
run unit_crossing_regions node "$HERE/tests/unit_crossing_regions.mjs"
run unit_ai_shapes      node "$HERE/tests/unit_ai_shapes.mjs"

echo "== 意地悪試験: 黒い窓 (server.py) 側（Python 標準ライブラリのみ）"
run server_adversarial python3 "$HERE/tests/server_adversarial.py" "$APP" "$((PORT + 1))"

echo "== 画面テスト（Chromium） 対象: $APP"
PYTHONDONTWRITEBYTECODE=1 python3 "$APP/server.py" "$PORT" > "$HERE/out/server.log" 2>&1 &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null' EXIT
for i in $(seq 1 50); do
  curl -s -o /dev/null "http://127.0.0.1:$PORT/api/health" && break
  sleep 0.2
done
run e2e_recipe_gate     node "$HERE/tests/e2e_recipe_gate.js" "$PORT"
run e2e_dxf_reading     node "$HERE/tests/e2e_dxf_reading.js" "$PORT"
run e2e_flange_master   node "$HERE/tests/e2e_flange_master.js" "$PORT"
run e2e_blind_flange    node "$HERE/tests/e2e_blind_flange.js" "$PORT"
run e2e_cad_like_dxf    node "$HERE/tests/e2e_cad_like_dxf.js" "$PORT"
run e2e_sample_manual   node "$HERE/tests/e2e_sample_manual.js" "$PORT" "$APP"
run e2e_multiview       node "$HERE/tests/e2e_multiview.js" "$PORT"
echo "== 意地悪試験: 画面側（docs/意地悪試験計画.md）"
run e2e_adversarial     node "$HERE/tests/e2e_adversarial.js" "$PORT" "$APP"
[ -f "$HERE/tests/e2e_hostile_dxf.js" ] && run e2e_hostile_dxf     node "$HERE/tests/e2e_hostile_dxf.js" "$PORT"

if [ "$fail" = 0 ]; then echo "すべて通過"; else echo "失敗あり"; fi
exit "$fail"
