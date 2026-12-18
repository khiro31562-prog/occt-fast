# dxf_step_v8_dev — 開発用（テスト・規格マスターの照合ツール・確認用の資料）

配布物は `../dxf_step_v8/`（zip にするのはこのフォルダだけ）。ここは配布しない。

```
dxf_step_v8_dev/
  run_tests.sh        テストの一括実行
  tests/              単体テスト（unit_*.mjs）と画面テスト（e2e_*.js）
  fixtures/           テスト用の合成 DXF と、その作成スクリプト
  master/             規格マスターの値を出典から読み取り、突き合わせるスクリプトと結果
  docs/               実機確認チェックリスト、意地悪試験計画、規格マスター照合シート（Excel）、
                      取扱説明書の原稿（docs/manual/）、画面の精査と改善案
  out/                テストの出力（Git 管理外）
```

## テストの実行

必要なもの: Node.js、Python 3、Playwright（`npm i playwright` と `npx playwright install chromium`）。

```bash
./run_tests.sh                       # ../dxf_step_v8 を対象に全テスト
./run_tests.sh /path/to/展開したzip   # 配布物そのものを対象に画面テスト
```

| テスト | 内容 |
|---|---|
| `tests/unit_logic.mjs` | 文字の正規化、円弧を含む輪郭の検出・面積、件数上限の通知、AI 回答の読み取り |
| `tests/unit_general_drawing.mjs` | タンク以外の図面（V8.12）。表題欄らしい範囲の検出（見つける場合・見つけない場合）、図枠の四角の扱い、番号の付け方、指示文の文面（タンク前提でないこと）、正面図・側面図の輪郭（XZ / YZ・裏返し・押し出す長さ）の読み取り。V8.13: 表と詳細図の枠の見分け（表のままにすべき場合を含む） |
| `tests/unit_crossing_regions.mjs` | 線が交わる図・T 字でつながる図（V8.14）。交点で線を区切って「図の外形 S#」「領域 R#」を見つける処理（`detectCrossingRegions`）。すき間をふさぐ・ふさがない、図枠・表・寸法線を外形にしない、線が多すぎる図、指示文に入る内容 |
| `tests/unit_ai_shapes.mjs` | ファイルを添付できる AI 向け（V8.15）。AI が座標で答えた形 P# を図面の線と照らす処理（`createDrawingMatcher` / `buildAiShapeItem`）、回答の `shapes` の読み取り、添付用の図面データ（.txt）と指示文の中身（レイヤー名・ファイル名・非表示の図形が入らないこと）。V8.16: 指示文の「作る部品の範囲」と横向きの部品の書き方、薄い板のような部品の数え方（`summarizeThinBodies`） V8.17: エルボ（`elbowGeometry`。向きの組み合わせ 24 通り・作れない値）、ELBOW の回答の読み取り（補わない・空欄のまま）、指示文の ELBOW の書き方と例の値の検算、肉厚の条件（`pipeWallProblem`）、ELBOW でない部品の曲げの値 |
| `tests/unit_flange_master.mjs` | 同梱マスター 304 件を `master/extracted.json` と全項目照合（閉止フランジ厚さを含む）。表記ゆれ、未登録の扱い、CSV 往復 |
| `tests/e2e_recipe_gate.js` | レシピの検証と停止条件（V8.2 の修正 #1〜#9）、外部通信が無いこと |
| `tests/e2e_dxf_reading.js` | DXF 読み取り（V8.3 の修正 #10〜#23）、マスター取込、HTML 注入が無いこと |
| `tests/e2e_flange_master.js` | 拡充したマスターで 3D 生成し、STEP 上のフランジ寸法を出典の値と照合 |
| `tests/e2e_blind_flange.js` | 閉止フランジの厚さ（登録済み・未登録・利用者入力・CSV 登録）と、確定 STEP の停止条件、STEP 上の形状 |
| `tests/e2e_cad_like_dxf.js` | CAD が出す形に近い DXF（`fixtures/cad/`）の読み取り。DXF の版 7 種で同じ結果になること、非表示レイヤーに配置したブロックの中身・属性や非表示フラグ付きの要素が画面にも AI 用データにも出ないこと、引出線・マルチ引出線・表オブジェクト・`\M+` 表記・文字コード宣言 |
| `tests/e2e_sample_manual.js` | 同梱の練習用サンプルと取扱説明書。説明書の「練習」の手順どおりに操作して、書いてある結果（全体寸法、仮定の件数、確定 STEP の保存）になること。説明書が 1 ファイルで開けること、並列表示で 3D がはみ出さないこと |
| `tests/e2e_multiview.js` | 多面図の箱（架空。`_dxf_writer.js` の `multiViewBoxDxf()`。図枠・表題欄も本体と同じレイヤー）。表題欄の範囲を外す・戻す・読み直しても外れたまま、範囲を指定して外す、図枠の切り替え、正面図・側面図の輪郭から作った部品の位置と大きさ（3D の頂点で確認）、作業の保存と開き直し。V8.13: 輪郭 100 個・円 200 個の架空の図面（`manyShapesDxf()`）で、AI に渡す件数の 3 段階、番号と照合番号が変わらないこと、番号付きの図の札（全部あること・重ならないこと）、保存領域の壊れた値。V8.15（N）: Ⓐ 図面データ・Ⓑ 添付用の指示文、P# を使う部品の 3D・確定／仮定・黄色い点線、使えない形で止まること、作業の保存と開き直し。O（V8.16）: 横向きのフランジ・円筒の位置（xMm / yMm を使う）と、薄い板ばかりの回答の知らせ P（V8.17）: エルボを回答から作る（頂点の範囲・外形の表示・STEP の円環の面）、続きの管とのつながり、足りない値では止める、欄で直す、向きを変えたら仮定、手で足す、作業の保存と開き直し、厚すぎる肉厚では止める、Tab・クリックで欄を移っても入力が消えない（本物のキーボード）、向きの 24 通りの 3D |

| `tests/server_adversarial.py` | 意地悪試験（黒い窓側）。server.py を本物のまま読み込み、クリップボードだけ偽物に差し替えて、宛先（Host）の確認、フォルダ一覧の禁止、不正な POST、自動受信の判定（無関係な文章を渡さない）、二重起動の扱いを確かめる |
| `tests/e2e_adversarial.js` | 意地悪試験（画面側）。計画は `docs/意地悪試験計画.md`。わざと間違った順番・値・データを与えても、①非表示レイヤーの内容が出ない ②勝手に補わない ③人が確かめるまで確定 STEP 不可 ④確認なしに作業を消さない、が破れないこと |
| `tests/e2e_hostile_dxf.js` | 壊れた DXF・意地悪な DXF（途中で切れたファイル、自分自身を参照するブロック、巨大な座標、大文字小文字の違うレイヤー名など）で固まらず、エラーを表示すること |

`tests/_ui_helper.js` は画面内の確認窓を自動で閉じる補助、`tests/_dxf_writer.js` は試験の中で小さな DXF を作る補助。
`run_tests.sh` は、ログに `FAIL` の行が 1 つでもあれば失敗として扱う。

画面テストは合成 DXF（`fixtures/`）を使う。実際の DXF、Windows、Edge、クリップボード、社内 Copilot は対象外
（`docs/実機確認チェックリスト.md` で人が確認する）。

`fixtures/cad/*.dxf` は DXF ライブラリ ezdxf（1.4.5）で作った、CAD の出力に近い構造の DXF。リポジトリに入れてあるので
テストの実行に ezdxf は要らない。作り直すときだけ `pip install ezdxf` して `python3 fixtures/make_cad_like_dxf.py` を実行する。
見えてはいけない文字には `SECRET` を含めてあり、テストはこの文字列が画面・AI 用データに出ないことを確認する。
実際の CAD が書き出した DXF そのものではない（CAD ごとの癖までは再現していない）。

V8.9 では、これとは別に、公開パッケージに含まれる実際の CAD・機器由来の DXF 38 個でも確認した
（ezdxf 1.4.5 のソース配布物 `integration_tests/data/`、dxfgrabber 1.0.1、three-dxf 1.3.1 の試験用データ）。
他者の著作物なのでリポジトリには入れていない。再確認するときは PyPI / npm から各パッケージのソースを取得し、
DXF を取り出して 1 個ずつ画面に読み込ませる（結果は `../dxf_step_v8/CHANGES_v8_17.txt` の V8.9 の項）。

GitHub に push すると、`.github/workflows/dxf-step-v8-tests.yml` が `run_tests.sh` を自動で実行する。

## 規格マスターの値の出どころ（master/）

`../dxf_step_v8/flange_standards.js` の `*_ROWS` の値は、手入力ではなく次の手順で作っている。

1. 出典の資料を `master/sources/` に置く（著作物なのでリポジトリには入れていない）

   | ファイル名 | 取得元 |
   |---|---|
   | `p02.txt` | https://nichias.co.jp/cms/nichias/pdf/catalog/P02.pdf を `pdftotext -layout` で変換 |
   | `e04.txt` | https://nichias.co.jp/cms/nichias/pdf/catalog/E04.pdf を `pdftotext -layout` で変換 |
   | `wermac_5k.html` | https://www.wermac.org/societies/jis_flg_dim_5k.html |
   | `wermac_10k.html` / `wermac_16k.html` / `wermac_20k.html` | 同じ場所の `jis_flg_dim_10k.html` / `…16k.html` / `…20k.html`（取得できたものだけ置く） |
   | `wm_dimensions_weldneck_in_asme-b16-5.html` | https://www.wermac.org/flanges/dimensions_weldneck_in_asme-b16-5.html |
   | `tx150.html` / `tx300.html` | https://texasflange.com/products/flange-dims-weights/ansi-b16-5-forged-flanges/class-150/ と class-300/ |

2. `python3 -I master/extract.py` … 資料の表を読み取り `master/extracted.json` を作る
3. `python3 -I master/crosscheck.py [旧版の flange_standards.js]` … 資料どうしを突き合わせる
4. `python3 -I master/gen.py` … `out/rows.js`（`flange_standards.js` に貼る表）を作る
5. `node tests/unit_flange_master.mjs` … 貼った結果を `extracted.json` と全件照合する

閉止フランジの厚さ（`JIS_*_BLIND_T`）は wermac.org の JIS 表の T1 列から作る。`gen.py` は、そのページの
外径・厚さ・中心円径・穴数・穴径が 600A 以下の全サイズでニチアスの表と一致する場合だけ T1 列を採用する
（一致しないページ・取得できなかったページの呼び圧力は、閉止厚さ未登録のままにする）。
wermac.org は自動取得を待機ページで止めることがある。その場合は回避せず、取得できた資料だけで進める。

`extracted.json` はリポジトリに入れてあるので、資料が無くても 3〜5 は実行できる。
資料の版が変わると表の位置や体裁が変わり、`extract.py` の読み取りが失敗することがある（その場合は止まる）。

突き合わせの結果と、裏付けが1社・1サイトだけの範囲は `../dxf_step_v8/CHANGES_v8_17.txt` に書いてある。

## 照合シートの作り直し（docs/）

```bash
node docs/dump_master.mjs > out/master.json
python3 -I docs/make_check_sheet.py     # docs/規格マスター照合シート.xlsx
```

## 取扱説明書と練習用サンプルの作り直し（docs/manual/）

配布物の `../dxf_step_v8/manual.html` と `../dxf_step_v8/sample/` は、ここから作る。

```bash
# 練習用の図面（ezdxf が必要）
python3 fixtures/make_sample_dxf.py
# 画面写真を撮り直す（別の端末で  python3 ../dxf_step_v8/server.py 8773  を起動しておく）
node docs/manual/make_manual_shots.js 8773 /tmp/shots
# 説明書を作る（Pillow が必要。写真は減色して HTML に埋め込む）
python3 docs/manual/build_manual.py /tmp/shots
```

- 本文は `docs/manual/manual_src.html`。`{{img:名前|説明|幅}}` が画面写真に置き換わる。
- **画面の文言・配置を変えたら、写真を撮り直して作り直す。** 版の番号は `dxf_worker.js` の `APP_VERSION` から入る。
- `sample/sample_ai_answer.txt` は手書き。図面を変えて番号（L1・N1 など）が変わったら、合わせて直す。
- `docs/画面の精査と改善案.html` は、V8.10 の時点の画面を見て書いた資料（原稿は `docs/manual/uiux_src.html`）。
  画面のイメージ図は絵で、作り直しの手順には入れていない。

## 配布用 zip の作り方

`dxf_step_v8` を `dxf_step_v8_<版>` という名前でコピーして zip にする（これまでの zip と同じ形）。

```bash
cp -r dxf_step_v8 /tmp/dxf_step_v8_17 && (cd /tmp && zip -qr dxf_step_v8_17.zip dxf_step_v8_17 -x '*/__pycache__/*')
# zip の中のファイル名は、すべて半角英数字であること（展開ソフトによる文字化けを避けるため）
unzip -Z1 /tmp/dxf_step_v8_17.zip | LC_ALL=C grep -n '[^ -~]' && echo "NG: 半角英数字でない名前があります"
```

作ったら、展開したフォルダーに対してテストを流す（`./run_tests.sh /展開先/dxf_step_v8_17`）。
