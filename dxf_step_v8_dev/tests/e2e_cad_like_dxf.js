// 画面テスト: CAD が出す形に近い DXF（fixtures/cad/。ezdxf で作成）の読み取り（V8.7〜）。
//   使い方: node e2e_cad_like_dxf.js <port>
//   ・基本の図面 cad_R*.dxf: DXF の版 7 種（R12〜R2018。R2004 以前は Shift_JIS）で同じ結果になること
//   ・読み違い・情報漏れが起きやすい図面 cad_T*.dxf: 非表示レイヤーに配置したブロックの中身・属性、
//     非表示属性が画面にも AI 用データにも出ないこと。引出線・マルチ引出線・\M+ 表記の文字が読めること
//   ・表オブジェクト（ACAD_TABLE）が表 (T#) として AI 用データに入ること（V8.9〜）
//   ・英語版 CAD の形（文字コード宣言 ANSI_1252、日本語は \U+ 表記）と、宣言の誤った日本語図面（V8.9〜）
//   ・バイナリ DXF は未対応として止まること
const { chromium } = require('playwright');
const { installUi, openCards } = require('./_ui_helper.js');
const fs = require('fs');
const path = require('path');
const FX = path.join(__dirname, '..', 'fixtures', 'cad');
const PORT = process.argv[2] || '8773';
const results = [];
const ok = (name, cond, extra = '') => { results.push(!!cond); console.log(cond ? 'PASS' : 'FAIL', name, String(extra).slice(0, 220)); };
const near = (a, b, tol = 0.01) => Math.abs(a - b) <= tol;

(async () => {
  const browser = await chromium.launch();
  const ext = [];
  // 1 ファイルごとに新しい画面で開く。戻り値: バッジ・AI 用データ・画面上の文字など
  async function load(file, after) {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    let lastPrompt = '';
    await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { ext.push(r.request().url()); r.abort(); });
    await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'fake', clipboardAvailable: true } }));
    await ctx.route('**/api/clipboard', (r) => {
      if (r.request().method() === 'POST') { lastPrompt = JSON.parse(r.request().postData()).text; return r.fulfill({ json: { ok: true } }); }
      r.fulfill({ json: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } });
    });
    const page = await ctx.newPage();
    const dialogs = [];
    page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept(); });
    await installUi(page, dialogs);
    page.on('pageerror', (e) => console.log('PAGEERROR', file, e.message));
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    await page.setInputFiles('#fileInput', path.join(FX, file));
    const res = { dialogs, page };
    try {
      await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 30000 });
    } catch (_) { res.failed = true; if (after) await after(page, res); await ctx.close(); return res; }
    res.badge = await page.locator('#dxf-struct-badge').innerText();
    res.issues = await page.locator('#audit-issues-list').innerText();
    // 画面に見えている文字（display:none でないもの）
    res.shown = () => page.evaluate(() => [...document.querySelectorAll('#svg-entities-root text')].filter((e) => e.style.display !== 'none').map((e) => e.textContent));
    res.shownTexts = await res.shown();
    res.shownCircles = await page.evaluate(() => [...document.querySelectorAll('#svg-entities-root circle')].filter((e) => e.style.display !== 'none').map((e) => [+e.getAttribute('cx'), -e.getAttribute('cy'), +e.getAttribute('r')]));
    res.shownLeaders = await page.evaluate(() => [...document.querySelectorAll('#svg-entities-root [data-rtype="LEADER"], #svg-entities-root [data-rtype="MULTILEADER"]')].filter((e) => e.style.display !== 'none').length);
    await page.click('#btnCopyV8Prompt');
    await page.waitForFunction(() => /コピー完了|ファイル保存/.test(document.getElementById('prompt-copy-status').textContent), null, { timeout: 15000 });
    res.prompt = lastPrompt;
    res.payload = JSON.parse(lastPrompt.slice(lastPrompt.lastIndexOf('【DXF抽出サマリJSON】')).match(/```json\n([\s\S]*?)\n```/)[1]);
    res.texts = res.payload.drawingTexts.map((t) => t.text);
    res.loops = res.payload.bodyLoops.map((l) => [l.id, l.cx, l.cy, l.wRaw, l.hRaw]);
    res.noz = res.payload.nozzleGroups.map((z) => [z.id, z.cx, z.cy, z.diaRaw, (z.nearbyLabels || []).join('/')]);
    res.tables = res.payload.tables || [];
    res.shownSolids = await page.evaluate(() => [...document.querySelectorAll('#svg-entities-root [data-rtype="SOLID"]')].filter((e) => e.style.display !== 'none').length);
    if (after) await after(page, res);
    await ctx.close();
    return res;
  }
  const hasLoop = (r, cx, cy, w, h) => r.loops.some((l) => near(l[1], cx) && near(l[2], cy) && near(l[3], w) && near(l[4], h));
  const noz = (r, cx, cy, dia) => r.noz.find((z) => near(z[1], cx) && near(z[2], cy) && near(z[3], dia));

  // ===== 1. 基本の図面: DXF の版 7 種で同じ結果
  let first = null;
  for (const v of ['R12', 'R2000', 'R2004', 'R2007', 'R2010', 'R2013', 'R2018']) {
    const r = await load(`cad_${v}.dxf`);
    if (r.failed) { ok(`${v}: 読み込める`, false, r.dialogs.join(' ')); continue; }
    ok(`${v}: 輪郭 5・ノズル 6 を検出`, /L:5 \/ N:6/.test(r.badge), r.badge);
    ok(`${v}: 外形（八角形 3360×1400・正面図 3360×925・鏡像の円弧を含むかまぼこ形 600×700）`,
      hasLoop(r, 2680, 2700, 3360, 1400) && hasLoop(r, 2680, 1062.5, 3360, 925) && hasLoop(r, 5200, 2550, 600, 700), JSON.stringify(r.loops));
    const n3 = noz(r, 3400, 2900, 210), mh = noz(r, 1500, 2450, 355);
    ok(`${v}: ブロック参照（そのまま・回転・入れ子）のフランジ φ210 と、鏡像の円 φ355`,
      noz(r, 1800, 2900, 210) && noz(r, 2600, 2900, 210) && n3 && /N3/.test(n3[4]) && mh && /MH φ355/.test(mh[4]), JSON.stringify(r.noz));
    const wantTexts = ['N1 100A JIS10K RF', 'MH φ355', 'タンク平面図 S=1/1', '3360', '1400', 'H=925'].concat(v === 'R12' ? [] : ['正面図 H=925']);
    ok(`${v}: 日本語・寸法値・φ が AI 用データに入る`, wantTexts.every((t) => r.texts.includes(t)), r.texts.join(' | '));
    ok(`${v}: OFF・フリーズのレイヤーとペーパー空間の文字は、画面にも AI 用データにも出ない`,
      !/テスト客先|SECRET|PAPER-ONLY/.test(r.prompt) && !r.shownTexts.some((t) => /テスト客先|SECRET|PAPER-ONLY/.test(t)), r.shownTexts.join(' | '));
    ok(`${v}: 件数の食い違いの誤警告なし`, !/COUNT_MISMATCH/.test(r.issues), r.issues.replace(/\s+/g, ' '));
    const key = JSON.stringify([r.loops, r.noz, r.texts.filter((t) => t !== '正面図 H=925')]);
    if (!first) first = key; else ok(`${v}: R12 と同じ抽出結果`, key === first);
  }

  // ===== 2. 読み違い・情報漏れが起きやすい図面
  for (const v of ['T12', 'T2000', 'T2010']) {
    let toggled = null;
    const r = await load(`cad_${v}.dxf`, async (page, res) => {
      if (res.failed) return;
      // レイヤー「客先」(OFF) を利用者が ON にしたときだけ、そのレイヤーに配置したブロックの中身が見える
      //（レイヤー一覧は別タブにあり画面上は隠れているため、チェックボックスの変更イベントを直接起こす）
      const setLayer = (v) => page.evaluate((val) => { const c = document.querySelector('.chk-layer[data-layer="客先"]'); c.checked = val; c.dispatchEvent(new Event('change', { bubbles: true })); }, v);
      await setLayer(true);
      const on = await res.shown();
      await setLayer(false);
      const off = await res.shown();
      toggled = { on, off };
    });
    if (r.failed) { ok(`${v}: 読み込める`, false, r.dialogs.join(' ')); continue; }
    ok(`${v}: 輪郭 1（端点が 0.0001 ずれた線 4 本）・ノズル 4`, /L:1 \/ N:4/.test(r.badge) && hasLoop(r, 1500, 750, 3000, 1500), r.badge + ' ' + JSON.stringify(r.loops));
    if (v !== 'T12') { // R12 形式には非表示フラグ(60)が無い
      ok(`${v}: 非表示フラグ付きの要素（文字・円・ブロック内の文字）は出さず、除外したことを知らせる`,
        !noz(r, 1500, 400, 120) && r.texts.includes('BLK-VISIBLE-OK') && /INVISIBLE_ENTITY_EXCLUDED/.test(r.issues), JSON.stringify(r.noz));
    }
    ok(`${v}: 外部参照（XREF）は中身が無いことを知らせる`, /XREF_NOT_INCLUDED/.test(r.issues) && /XREF_FRAME/.test(r.issues), r.issues.replace(/\s+/g, ' ').slice(0, 200));
    ok(`${v}: 塗りつぶしの三角形（矢印）は表示するが、輪郭にはしない`, r.shownSolids === 1 && r.loops.length === 1, `solids=${r.shownSolids}`);
    if (v !== 'T12') {
      ok(`${v}: 表オブジェクト（ACAD_TABLE）を表 T1 として読み、行・列のまま AI 用データに入れる（本体候補にはしない）`,
        /T:1/.test(r.badge) && JSON.stringify(r.tables.map((t) => t.rows)) === JSON.stringify([[['TBL-NOZ', 'TBL-SIZE'], ['TBL-N9', 'TBL-100A JIS10K']]]), r.badge + ' ' + JSON.stringify(r.tables));
    }
    const n1 = noz(r, 800, 800, 210), n2 = noz(r, 2000, 800, 210);
    ok(`${v}: ブロック属性の値がノズルの近傍ラベルになる`, n1 && /N9-ATTR/.test(n1[4]) && n2 && /N10-MIRROR/.test(n2[4]), JSON.stringify(r.noz));
    ok(`${v}: 鏡像配置（X 縮尺 -1）のブロックの円が反転した位置に出る`, noz(r, 1000, 800, 40) && noz(r, 1800, 800, 40), JSON.stringify(r.noz));
    ok(`${v}: \\U+・\\M+・%%u %%d %%p の文字を復号`, ['タンク ∅200', 'タンク', 'UNDER 45° ±0.5'].every((t) => r.texts.includes(t)), r.texts.join(' | '));
    ok(`${v}: 定数属性は 1 配置につき 1 回だけ出る・入れ子の属性も出る`, r.texts.filter((t) => t === 'CONST-ATTR-OK').length === 2 && r.texts.includes('NESTED-ATTR-OK'), r.texts.join(' | '));
    ok(`${v}: 非表示レイヤーに配置したブロックの中身・属性、非表示属性が AI 用データに出ない`, !/SECRET/.test(r.prompt), (r.prompt.match(/[A-Z-]*SECRET/g) || []).join(' '));
    ok(`${v}: 同じものが画面にも出ない`, !r.shownTexts.some((t) => /SECRET/.test(t)), r.shownTexts.filter((t) => /SECRET/.test(t)).join(' | '));
    ok(`${v}: 非表示属性を除外したことを知らせる・誤警告なし`, /INVISIBLE_ATTRIB_EXCLUDED/.test(r.issues) && !/COUNT_MISMATCH|UNSUPPORTED_ENTITY_TYPE/.test(r.issues), r.issues.replace(/\s+/g, ' '));
    ok(`${v}: レイヤー「客先」を ON にするとそのブロックの中身が見え、OFF に戻すと消える`,
      toggled && toggled.on.includes('LOGO-SECRET') && toggled.on.includes('NESTED-ATTR-SECRET') && !toggled.on.some((t) => /TITLE|ACME|INVISIBLE|BLOCK-HIDDEN/.test(t)) && !toggled.off.some((t) => /SECRET/.test(t)),
      JSON.stringify(toggled && toggled.on.filter((t) => /SECRET/.test(t))));
    if (v !== 'T12') {
      ok(`${v}: 引出線（LEADER）を表示し、注記文字を読む`, r.shownLeaders >= 1 && r.texts.includes('LEADER-NOTE N9 100A JIS10K'), `leaders=${r.shownLeaders}`);
    }
    if (v === 'T2010') {
      ok(`${v}: マルチ引出線の文字・記号ブロック（風船）の属性文字を読む`, r.texts.includes('MLEADER-TEXT N10') && r.texts.includes('BALLOON-7') && r.shownLeaders >= 3, r.texts.join(' | '));
      ok(`${v}: 風船の円は表示するが、ノズル候補にはしない`, r.shownCircles.some((c) => near(c[0], 2400) && near(c[1], 1700) && near(c[2], 40)) && !noz(r, 2400, 1700, 80), JSON.stringify(r.noz));
    }
  }

  // ===== 3. 文字コード宣言（$DWGCODEPAGE）
  const w = await load('cad_W2000.dxf');
  ok('W2000: 宣言 ANSI_1252 の Ø ± ° を正しく読む（半角カナに化けない）', !w.failed && w.texts.includes('Ø200 ±0.5 45°'), (w.texts || []).join(' | '));
  ok('W2000: \\U+ 表記の日本語の文字・レイヤー名を復号し、「図枠」レイヤーを名前で自動除外する',
    !w.failed && w.texts.includes('タンク平面図') && !/SECRET/.test(w.prompt) && !w.shownTexts.some((t) => /SECRET/.test(t)) && /L:1 \/ N:1/.test(w.badge), w.badge + ' ' + (w.shownTexts || []).join(' | '));
  ok('W2000: 宣言どおりに読んだことを知らせる', /ENC_DECLARED_CODEPAGE/.test(w.issues || ''), (w.issues || '').replace(/\s+/g, ' '));
  const j = await load('cad_J2000.dxf');
  ok('J2000: 宣言が ANSI_1252 でも中身が日本語（Shift_JIS）なら Shift_JIS で読み、知らせる',
    !j.failed && j.texts.includes('タンク平面図') && /ENC_CODEPAGE_OVERRIDDEN/.test(j.issues) && !/SECRET/.test(j.prompt), (j.texts || []).join(' | ') + ' ' + (j.issues || '').replace(/\s+/g, ' '));

  // ===== 4. バイナリ DXF は未対応として止まる
  const b = await load('cad_BIN.dxf', async (page) => { await page.waitForTimeout(1500); });
  ok('バイナリ DXF は理由を示して止まる', b.failed && b.dialogs.some((d) => /バイナリDXF/.test(d) && /ASCII形式/.test(d)), b.dialogs.join(' '));

  ok('外部への通信が0件', ext.length === 0, ext.join(' '));
  await browser.close();
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
