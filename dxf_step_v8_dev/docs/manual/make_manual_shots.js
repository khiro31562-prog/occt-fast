// 取扱説明書の画面写真を撮り直す。画面を変えたら、これを実行してから build_manual.py を実行する。
//   使い方: node make_manual_shots.js <port> [出力先=./shots]
//   先に、別の端末で  python3 ../../../dxf_step_v8/server.py <port>  を起動しておく。
// 画面は Windows で start_v8.bat から起動したときと同じ見え方（自動受信 ON）にするため、
// /api/health と /api/clipboard だけ差し替えている。外部への通信は遮断する。
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const PORT = process.argv[2] || '8773';
const OUT = path.resolve(process.argv[3] || path.join(__dirname, 'shots'));
const SAMPLE = path.join(__dirname, '..', '..', '..', 'dxf_step_v8', 'sample');
fs.mkdirSync(OUT, { recursive: true });
const W = 1366, H = 768;

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, acceptDownloads: true });
  await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => r.abort());
  await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'manual', clipboardAvailable: true } }));
  await ctx.route('**/api/clipboard', (r) => (r.request().method() === 'GET'
    ? r.fulfill({ json: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } }) : r.fulfill({ json: { ok: true } })));
  const page = await ctx.newPage();
  page.on('dialog', async (d) => { console.log('DIALOG', d.message().slice(0, 200)); await d.accept(); });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));

  // 番号札を重ねる: marks = [[セレクタ, 番号, 横位置(0〜1), 縦位置(0〜1), 横ずらし px, 縦ずらし px], ...]
  const mark = (marks) => page.evaluate((ms) => {
    document.querySelectorAll('.__mk').forEach((e) => e.remove());
    for (const [sel, n, fx = 0, fy = 0, dx = 0, dy = 0] of ms) {
      const el = typeof sel === 'string' ? document.querySelector(sel) : null;
      if (!el) { console.log('no element', sel); continue; }
      const r = el.getBoundingClientRect();
      const d = document.createElement('div');
      d.className = '__mk'; d.textContent = String(n);
      d.style.cssText = `position:fixed;z-index:99999;left:${r.left + r.width * fx - 12 + dx}px;top:${r.top + r.height * fy - 12 + dy}px;width:24px;height:24px;border-radius:50%;` +
        'background:#e11d48;color:#fff;font:bold 14px/20px Arial,sans-serif;text-align:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.6);pointer-events:none;';
      document.body.appendChild(d);
    }
  }, marks);
  const unmark = () => mark([]);
  const shot = async (name, clipSel = null, pad = 8) => {
    const opt = { path: path.join(OUT, name + '.png') };
    if (clipSel) {
      const sels = Array.isArray(clipSel) ? clipSel : [clipSel];
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const s of sels) { const b = await page.locator(s).first().boundingBox(); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height); }
      const vp = page.viewportSize();
      x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(vp.width, x1 + pad); y1 = Math.min(vp.height, y1 + pad);
      opt.clip = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
    }
    await page.screenshot(opt);
    console.log('shot', name);
  };
  const waitBuilt = async () => {
    await page.waitForFunction(() => /生成中/.test(document.getElementById('next-action-banner').textContent), null, { timeout: 15000 }).catch(() => {});
    await page.waitForFunction(() => !/生成中/.test(document.getElementById('next-action-banner').textContent) && /完成|エラー|停止|できない/.test(document.getElementById('status-bar').textContent + document.getElementById('next-action-banner').textContent), null, { timeout: 180000 });
    await page.waitForTimeout(1200);
  };
  const paste = async (text) => { await page.fill('#txtAiReply', text); await page.click('#btnParseManualReply'); };

  // ---- 1. 起動直後
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForTimeout(1500);
  await mark([['#btnOpenFile', 1, 0.5, 1, 0, 9], ['#next-action-banner', 2, 0.5, 1, 0, 9], ['#left-scroll', 3, 1, 0.3, -4, 0], ['#svg-container', 4, 0.5, 0.25], ['#three-container', 5, 0.5, 0.25],
    ['#pinned-action-bar', 6, 1, 0.5, -4, 0], ['#btnClipWatchToggle', 7, 0.5, 1, 0, 9], ['#btnLayoutSplit', 8, 0.5, 1, 0, 9], ['#btnToggleAdmin', 9, 0.5, 1, 0, 9], ['#btnManual', 10, 0.5, 1, 0, 9]]);
  await shot('01_start'); await unmark();

  // ---- 2. 図面を開いた直後（2D のみ表示）
  await page.click('#btnLayout2D'); await page.waitForTimeout(300);
  await page.setInputFiles('#fileInput', path.join(SAMPLE, 'sample_tank.dxf'));
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(800);
  await mark([['#dxf-struct-badge', 1, 0, 0.5, -16, 0], ['#dxf-struct-note', 2, 1, 1, -6, -4], ['g.auto-badge[data-autoid="L1"]', 3, 0.5, 1, 0, 16], ['g.auto-badge[data-autoid="N1"]', 4, 0, 0, -8, -10], ['g.auto-badge[data-autoid="T1"]', 5, 0, 0.5, -16, 0]]);
  await shot('02_loaded'); await unmark();

  // ---- 3. 札をクリック
  await page.locator('g.auto-badge[data-autoid="N1"]').first().click({ force: true });
  await page.waitForTimeout(500);
  await shot('03_balloon', '#svg-container', 0);
  await page.click('#popFitAll'); await page.waitForTimeout(400);

  // ---- 4. AI へ渡す
  await page.click('#btnCopyV8Prompt'); await page.waitForTimeout(700);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownloadPng')]);
  await dl.saveAs(path.join(OUT, '05_idpng.png'));
  await page.waitForTimeout(300);
  const card1 = '#left-scroll .card:nth-of-type(1)', card2 = '#left-scroll .card:nth-of-type(2)', card3 = '#left-scroll .card:nth-of-type(3)';
  await mark([['#btnCopyV8Prompt', 1, 0.04, 0.5], ['#btnDownloadPng', 2, 0.5, 1, 0, 8], ['#btnCopyPng', 3, 0.5, 1, 0, 8], ['#selPngScope', 4, 0.5, 1, 0, 8]]);
  await shot('04_send', card1, 14); await unmark();

  // ---- 6. 回答を貼る（手動）
  const ans = fs.readFileSync(path.join(SAMPLE, 'sample_ai_answer.txt'), 'utf8');
  await page.fill('#txtAiReply', ans);
  await page.locator('#txtAiReply').evaluate((el) => { el.scrollTop = 0; });
  await mark([['#clip-watcher-note', 1, 1, 0.5, -6, 0], ['#chkAutoBuildOnReceive', 2, 0, 0.5, -16, 0], ['#txtAiReply', 3, 1, 0.5, -8, 0], ['#btnParseManualReply', 4, 0.04, 0.5]]);
  await shot('06_receive', card2, 14); await unmark();
  await page.click('#btnLayoutSplit'); await page.waitForTimeout(300);
  await page.click('#btnFitView'); await page.waitForTimeout(300);
  await page.click('#btnParseManualReply');
  await waitBuilt();

  // ---- 7. 3D 完成（全体）
  await page.locator('#left-scroll').evaluate((el) => { el.scrollTop = 0; });
  await page.click('#btnFitView'); await page.waitForTimeout(500);
  await shot('07c_built_plain');   // 番号札なし（改善提案の「いまの画面」用）
  await mark([['#next-action-banner', 1, 0.5, 1], ['#three-container', 2, 0.5, 0.2], ['#dims-readout-box', 3, 1, 0, -10, 0], ['#btnSaveAssumedStep', 4, 0.06, 0, 0, -2], ['#btnSaveVerifiedStep', 5, 0.06, 0, 0, -2]]);
  await shot('07_built'); await unmark();
  await page.click('#btnLayout3D'); await page.waitForTimeout(900);
  await shot('07b_3d', '#three-container', 0);
  await page.click('#btnLayoutSplit'); await page.waitForTimeout(600);

  // ---- 8. レシピ確認（背の高い画面にして、手順 3 の全体を撮る）
  await page.setViewportSize({ width: W, height: 2100 }); await page.waitForTimeout(600);
  await mark([['#scale-basis-box', 1, 1, 0.5, -4, 0], ['#recipe-assumptions-box', 2, 1, 0, -4, 4], ['#recipe-unknowns-box', 3, 1, 0, -4, 4], ['#recipe-bodies-list', 4, 1, 0, 0, 4], ['#recipe-flanges-list', 5, 1, 0, 0, 4], ['#btnBatchConfirmAssumed', 6, 0, 0.5, -16, 0]]);
  await shot('08_recipe', card3, 14); await unmark();
  const row = '#recipe-flanges-list .item-row:nth-of-type(1)';
  await mark([[`${row} [data-f-chk="0"]`, 1, 0.5, 0, 0, -14], [`${row} .badge-info`, 2, 0.5, 0, 0, -14], [`${row} .badge-ok`, 3, 0.5, 0, 0, -14], [`${row} [data-f-ass="0"]`, 4, 0.5, 0, 0, -14], [`${row} [data-f-hi]`, 5, 0.5, 0, 0, -14], [`${row} [data-f-del="0"]`, 6, 0.5, 0, 0, -14],
    [`${row} [data-f-z="0"]`, 7, 0.88, 0.5], [`${row} [data-f-proj="0"]`, 8, 0.88, 0.5], [`${row} [data-f-dir="0"]`, 9, 0.6, 0.5], [`${row} [data-f-bf="0"]`, 10, 1, 0.5, 96, 0]]);
  await shot('09_flange_row', row, 30); await unmark();
  await page.setViewportSize({ width: W, height: H }); await page.waitForTimeout(600);

  // ---- 10. 保存ボタンまわり（仮定が残っている状態）
  await shot('10_gate_assumed', '#pinned-action-bar', 4);

  // ---- 仮定をすべて確定に切り替え → 再生成 → 目視確認
  await page.click('#btnBatchConfirmAssumed'); await page.waitForTimeout(400);
  await shot('10b_gate_rebuild', '#pinned-action-bar', 4);
  await page.click('#btnBuild3D'); await waitBuilt();
  await shot('10c_gate_check', '#pinned-action-bar', 4);
  await page.check('#chkHumanApproved'); await page.waitForTimeout(400);
  await shot('10d_gate_ok', '#pinned-action-bar', 4);
  await page.click('#btnFitView'); await page.waitForTimeout(400);
  await shot('11_all_clear');

  // ---- 12. 止まる例: 規格マスターに無いフランジ・閉止板の厚さが無いフランジ
  const bad = ans.replace('"rating": "10K", "nominalSize": "100A"', '"rating": "30K", "nominalSize": "100A"')
    .replace('"nominalSize": "50A", "facing": "FF",\n      "hasBlindFlange": false', '"nominalSize": "50A", "facing": "FF",\n      "hasBlindFlange": true');
  if (bad === ans) console.log('WARN: 止まる例の置き換えに失敗');
  await paste(bad); await waitBuilt();
  await page.setViewportSize({ width: W, height: 2100 }); await page.waitForTimeout(600);
  await shot('12_flange_ng', ['#recipe-flanges-list .item-row:nth-of-type(1)', '#recipe-flanges-list .item-row:nth-of-type(3)'], 10);
  await page.setViewportSize({ width: W, height: H }); await page.waitForTimeout(600);
  await shot('12b_gate_ng', '#pinned-action-bar', 4);
  await paste(ans); await waitBuilt();

  // ---- 13. 詳細・管理
  await page.click('#btnToggleAdmin'); await page.waitForTimeout(500);
  await shot('13_admin_audit', '#adminDrawer', 0);
  for (const [n, t] of [['14_admin_filters', 'dp-filters'], ['15_admin_master', 'dp-flange'], ['16_admin_tools', 'dp-tools']]) {
    await page.click(`.drawer-tab[data-dpane="${t}"]`); await page.waitForTimeout(400);
    await shot(n, '#adminDrawer', 0);
  }
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
