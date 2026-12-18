// 取扱説明書の画面写真を撮り直す（V8.17 の画面用）。画面を変えたら、これを実行してから build_manual.py を実行する。
//   使い方: node make_manual_shots.js <port> [出力先=./shots]
//   先に、別の端末で  python3 ../../../dxf_step_v8/server.py <port>  を起動しておく。
// 画面は Windows で start_v8.bat から起動したときと同じ見え方（自動受信 ON）にするため、
// /api/health と /api/clipboard だけ差し替えている。外部への通信は遮断する。
//   - 画面内の窓（お知らせ・確認）は、撮るとき以外は自動で閉じる（tests/_ui_helper.js と同じ仕組み）。
//   - ブラウザの確認窓（置き換えてよいか、など）は自動で「OK」にする。
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { installUi } = require('../../tests/_ui_helper.js');
const PORT = process.argv[2] || '8773';
const OUT = path.resolve(process.argv[3] || path.join(__dirname, 'shots'));
const APP = path.join(__dirname, '..', '..', '..', 'dxf_step_v8');
const SAMPLE = path.join(APP, 'sample');
fs.mkdirSync(OUT, { recursive: true });
const W = 1366, H = 768;
const VERSION = (fs.readFileSync(path.join(APP, 'dxf_worker.js'), 'utf8').match(/APP_VERSION = "([^"]+)"/) || [])[1] || '';

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, acceptDownloads: true });
  // 差し替える応答（途中で切り替える）
  const fake = { healthFail: false, clip: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } };
  await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => r.abort());
  await ctx.route('**/api/health', (r) => (fake.healthFail ? r.abort()
    : r.fulfill({ json: { ok: true, server: 'dxf_step_v8', version: VERSION, python: '3.13', clipboardAvailable: true } })));
  await ctx.route('**/api/clipboard', (r) => {
    if (r.request().method() === 'GET') return r.fulfill({ json: fake.clip });
    try { fake.lastPrompt = JSON.parse(r.request().postData()).text; } catch (e) { /* 写真には使わない */ }
    return r.fulfill({ json: { ok: true } });
  });
  const page = await ctx.newPage();
  page.on('dialog', async (d) => { console.log('BROWSER DIALOG', d.message().replace(/\s+/g, ' ').slice(0, 120)); await d.accept(); });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  const notices = await installUi(page, []);

  // 番号札を重ねる: marks = [[セレクタ, 番号, 横位置(0〜1), 縦位置(0〜1), 横ずらし px, 縦ずらし px], ...]
  const mark = (marks) => page.evaluate((ms) => {
    document.querySelectorAll('.__mk').forEach((e) => e.remove());
    const host = document.getElementById('appDialog').open ? document.getElementById('appDialog') : document.body;
    for (const [sel, n, fx = 0, fy = 0, dx = 0, dy = 0] of ms) {
      const el = typeof sel === 'string' ? document.querySelector(sel) : null;
      if (!el) { console.log('no element', sel); continue; }
      const r = el.getBoundingClientRect();
      const d = document.createElement('div');
      d.className = '__mk'; d.textContent = String(n);
      d.style.cssText = `position:fixed;z-index:99999;left:${r.left + r.width * fx - 12 + dx}px;top:${r.top + r.height * fy - 12 + dy}px;width:24px;height:24px;border-radius:50%;` +
        'background:#e11d48;color:#fff;font:bold 14px/20px Arial,sans-serif;text-align:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.6);pointer-events:none;';
      host.appendChild(d);
    }
  }, marks);
  const unmark = () => mark([]);
  page.on('console', (m) => { if (/^no element/.test(m.text())) console.log('WARN', m.text()); });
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
  const banner = () => page.locator('#next-action-banner').innerText();
  const waitBuilt = async () => {
    await page.waitForFunction(() => /生成中/.test(document.getElementById('next-action-banner').textContent), null, { timeout: 15000 }).catch(() => {});
    await page.waitForFunction(() => !/生成中/.test(document.getElementById('next-action-banner').textContent) &&
      /完成|そろいました|作れませんでした/.test(document.getElementById('next-action-banner').textContent), null, { timeout: 180000 });
    await page.waitForTimeout(1200);
  };
  const openCard = (id, open = true) => page.evaluate(([cid, want]) => {
    const c = document.getElementById(cid);
    if (c.classList.contains('collapsed') === want) c.querySelector(':scope > h3').click();
  }, [id, open]);
  const dlgAuto = (on) => page.evaluate((v) => { window.__dlgAuto = v; }, on);
  const dlgOpen = () => page.waitForFunction(() => document.getElementById('appDialog').open, null, { timeout: 15000 });
  const paste = async (text) => { await openCard('card-step2'); await page.fill('#txtAiReply', text); await page.click('#btnParseManualReply'); };
  const start = async () => { await page.goto(`http://127.0.0.1:${PORT}/index.html`); await page.waitForTimeout(1500); };
  const loadDxf = async (file) => {
    await page.setInputFiles('#fileInput', file);
    await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });
    await page.waitForTimeout(900);
  };
  const ans = fs.readFileSync(path.join(SAMPLE, 'sample_ai_answer.txt'), 'utf8');
  const sampleDxf = path.join(SAMPLE, 'sample_tank.dxf');

  // ---- 1. 起動直後（最初は 2D だけの表示）
  await start();
  await mark([['#btnOpenFile', 1, 0.5, 1, 0, 9], ['#btnSaveWork', 2, 1, 1, 4, 9], ['#next-action-banner', 3, 0.5, 1, 0, 9], ['#step-strip', 4, 1, 0.5, -12, 0],
    ['#card-step2 > h3', 5, 0.55, 0.5], ['#btnTrySample', 6, 1, 0.5, 14, 0], ['#pinned-action-bar', 7, 1, 0.3, -4, 0], ['#btnClipWatchToggle', 8, 0.5, 1, 0, 9],
    ['#btnLayoutSplit', 9, 0.5, 1, 0, 9], ['#btnFontSize', 10, 0.5, 1, 0, 9], ['#btnToggleAdmin', 11, 0.5, 1, 0, 9], ['#btnManual', 12, 0.5, 1, 0, 9]]);
  await shot('01_start'); await unmark();

  // ---- 2. 練習用の図面を開いた直後
  await page.click('#btnTrySample');
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(900);
  await mark([['#dxf-struct-badge', 1, 0, 0.5, -16, 0], ['#dxf-struct-note', 2, 1, 0.5, -6, 0], ['g.auto-badge[data-autoid="L1"]', 3, 0.5, 1, 0, 16], ['g.auto-badge[data-autoid="N1"]', 4, 0, 0, -8, -10],
    ['g.auto-badge[data-autoid="T1"]', 5, 0, 0.5, -16, 0], ['#step-strip', 6, 1, 0.5, -12, 0], ['#chkShowText', 7, 0.5, 1, 0, 14]]);
  await shot('02_loaded'); await unmark();

  // ---- 3. 番号をクリック
  await page.locator('g.auto-badge[data-autoid="N1"]').first().click({ force: true });
  await page.waitForTimeout(500);
  await shot('03_balloon', '#svg-container', 0);
  await page.click('#popFitAll'); await page.waitForTimeout(400);

  // ---- 19. 「文字」のチェックを外したときの注意（外すと少しして番号を付け直す）
  await page.uncheck('#chkShowText');
  await page.waitForFunction(() => /文字が非表示/.test(document.getElementById('dxf-struct-note').textContent), null, { timeout: 15000 }).catch(() => console.log('WARN: 「文字が非表示」の注意が出ない'));
  await page.waitForTimeout(400);
  await shot('19_text_off', '#card-step1', 14);
  await page.check('#chkShowText');
  await page.waitForFunction(() => /L:7/.test(document.getElementById('dxf-struct-badge').textContent) && !/文字が非表示/.test(document.getElementById('dxf-struct-note').textContent), null, { timeout: 15000 });
  await page.waitForTimeout(400);

  // ---- 4. AI に渡す
  await mark([['#btnCopyV8Prompt', 1, 0.04, 0.5], ['#selPngScope', 2, 1, 0, -8, -4], ['#btnDownloadPng', 3, 1, 0, -6, -4], ['#btnCopyPng', 4, 1, 0, -6, -4], ['#btnPreviewHandoff', 5, 1, 0.5, 14, 0]]);
  await shot('04_send', '#card-step1', 14); await unmark();
  await dlgAuto(false);
  await page.click('#btnPreviewHandoff'); await dlgOpen(); await page.waitForTimeout(900);
  await shot('04b_preview', '#appDialog', 6);
  await page.click('#dlgOk'); await dlgAuto(true);
  await page.click('#btnCopyV8Prompt'); await page.waitForTimeout(700);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownloadPng')]);
  console.log('図のファイル名:', dl.suggestedFilename());
  await dl.saveAs(path.join(OUT, '05_idpng.png'));
  await page.waitForTimeout(300);

  // ---- 6. 回答を貼る（手で貼ったところ。fill では貼り付けの合図が出ないので、まだ読み込まれない）
  await openCard('card-step1', false);
  await page.fill('#txtAiReply', ans);
  await page.locator('#txtAiReply').evaluate((el) => { el.scrollTop = 0; });
  await mark([['#clip-watcher-note', 1, 1, 1, -8, -6], ['#chkAutoBuildOnReceive', 2, 0, 0.5, -16, 0], ['#txtAiReply', 3, 1, 0.5, -8, 0], ['#btnParseManualReply', 4, 0.04, 0.5], ['#btnClearReply', 5, 0.5, 1, 0, 8]]);
  await shot('06_receive', '#card-step2', 14); await unmark();
  await page.click('#btnParseManualReply');
  await waitBuilt();

  // ---- 7. 3D 完成（全体。3D ができると自動で「2D+3D」になる）
  await page.locator('#left-scroll').evaluate((el) => { el.scrollTop = 0; });
  await page.waitForTimeout(500);
  await shot('07c_built_plain');   // 番号札なし（改善提案の資料用）
  await mark([['#next-action-banner', 1, 0.5, 1, 0, 9], ['#step-strip', 2, 1, 0.5, -12, 0], ['#three-container', 3, 0.5, 0.3], ['#dims-readout-box', 4, 1, 0.5, -10, 0],
    ['#gate-checklist', 5, 1, 0.3, -10, 0], ['#btnSaveAssumedStep', 6, 0.06, 0, 0, -2], ['#btnSaveVerifiedStep', 7, 0.06, 0, 0, -2]]);
  await shot('07_built'); await unmark();
  await page.click('#btnLayout3D'); await page.waitForTimeout(900);
  await page.click('#btnFit3D'); await page.waitForTimeout(600);
  await shot('07b_3d', '#three-container', 0);
  await page.click('#btnLayoutSplit'); await page.waitForTimeout(600);

  // ---- 8. 内容の確認（背の高い画面にして、カード 3 の全体を撮る）
  await page.setViewportSize({ width: W, height: 2500 }); await page.waitForTimeout(600);
  await mark([['#recipe-assumptions-box', 1, 1, 0, -4, 4], ['#recipe-unknowns-box', 2, 1, 0, -4, 4], ['#scale-basis-box', 3, 1, 0.5, -4, 0], ['#recipe-bodies-list', 4, 1, 0, 0, 4],
    ['#recipe-flanges-list', 5, 1, 0, 0, 4], ['#btnBatchConfirmAssumed', 6, 0, 0.5, -16, 0], ['#btnAddBodyManual', 7, 0, 0.5, -16, 0]]);
  await shot('08_recipe', '#card-step3', 14); await unmark();
  const row = '#recipe-flanges-list .item-row:nth-of-type(1)';
  await mark([[`${row} [data-f-chk="0"]`, 1, 0.5, 0, 0, -14], [`${row} .badge-info`, 2, 0.5, 0, 0, -14], [`${row} .badge-ok`, 3, 0.5, 0, 0, -14], [`${row} [data-f-ass="0"]`, 4, 0.5, 0, 0, -14], [`${row} [data-f-hi]`, 5, 0.5, 0, 0, -14], [`${row} [data-f-del="0"]`, 6, 0.5, 0, 0, -14],
    [`${row} [data-f-z="0"]`, 7, 0.88, 0.5], [`${row} [data-f-proj="0"]`, 8, 0.88, 0.5], [`${row} [data-f-dir="0"]`, 9, 0.6, 0.5], [`${row} [data-f-bf="0"]`, 10, 1, 0.5, 96, 0], [`${row} [data-cross="0"]`, 11, 1, 0.5, -14, 0]]);
  await shot('09_flange_row', row, 30); await unmark();
  await page.setViewportSize({ width: W, height: H }); await page.waitForTimeout(600);

  // ---- 10. 左下の条件の一覧（仮定が残っている状態）
  await shot('10_gate_assumed', '#pinned-action-bar', 4);

  // ---- 仮定をまとめて確定（確認の窓）→ 作り直し → ④ のチェック
  await dlgAuto(false);
  await page.click('#btnBatchConfirmAssumed'); await dlgOpen(); await page.waitForTimeout(400);
  await shot('10a_batch_dialog', '#appDialog', 6);
  await page.click('#dlgOk'); await dlgAuto(true); await page.waitForTimeout(500);
  await shot('10b_gate_rebuild', '#pinned-action-bar', 4);
  await shot('10e_stale', '#three-container', 0);
  await page.click('#btnBuild3D'); await waitBuilt();
  await shot('10c_gate_check', '#pinned-action-bar', 4);
  await page.check('#chkHumanApproved'); await page.waitForTimeout(400);
  await shot('10d_gate_ok', '#pinned-action-bar', 4);
  const [dlStep] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveVerifiedStep')]);
  console.log('確定 STEP のファイル名:', dlStep.suggestedFilename());
  await page.waitForTimeout(400);
  await page.locator('#left-scroll').evaluate((el) => { el.scrollTop = 0; });
  await shot('11_all_clear');

  // ---- 18. × で消したあとの「元に戻す」
  await openCard('card-step2', false);
  await page.locator('#left-scroll').evaluate((el) => { el.scrollTop = 0; });
  await page.locator('#recipe-bodies-list [data-b-del]').last().click(); await page.waitForTimeout(400);
  await page.locator('#left-scroll').evaluate((el) => { el.scrollTop = 0; });
  await shot('18_undo', ['#card-step3 > h3', '#undo-bar'], 8);
  await page.click('#btnUndoDelete'); await page.waitForTimeout(300);

  // ---- 12. 規格の表に無いフランジ（3D に入らない）・閉止板の厚さが表に無いフランジ
  const bad = ans.replace('"rating": "10K", "nominalSize": "100A"', '"rating": "30K", "nominalSize": "100A"')
    .replace('"nominalSize": "50A", "facing": "FF",\n      "hasBlindFlange": false', '"nominalSize": "50A", "facing": "FF",\n      "hasBlindFlange": true');
  if (bad === ans) console.log('WARN: 「規格の表に無い例」の置き換えに失敗');
  await paste(bad); await waitBuilt();
  await openCard('card-step2', false);
  await page.setViewportSize({ width: W, height: 2500 }); await page.waitForTimeout(600);
  await shot('12_flange_ng', ['#recipe-flanges-list .item-row:nth-of-type(1)', '#recipe-flanges-list .item-row:nth-of-type(3)'], 10);
  await page.setViewportSize({ width: W, height: H }); await page.waitForTimeout(600);
  await shot('12b_gate_ng', '#pinned-action-bar', 4);

  // ---- 20. 図面の円と規格が合わない例・同じ円にフランジが 2 件
  const cross = ans.replace('"nominalSize": "100A", "facing": "FF"', '"nominalSize": "50A", "facing": "FF"').replace('"nozzleId": "N3"', '"nozzleId": "N2"');
  if (cross === ans) console.log('WARN: 「見比べの例」の置き換えに失敗');
  await paste(cross); await waitBuilt();
  await openCard('card-step2', false);
  await page.setViewportSize({ width: W, height: 2500 }); await page.waitForTimeout(600);
  await shot('20_cross_ng', ['#recipe-flanges-list .item-row:nth-of-type(1)', '#recipe-flanges-list .item-row:nth-of-type(2)'], 10);
  await page.setViewportSize({ width: W, height: H }); await page.waitForTimeout(600);
  await paste(ans); await waitBuilt();

  // ---- 13〜16. 設定・記録
  await page.click('#btnToggleAdmin'); await page.waitForTimeout(500);
  await shot('13_admin_audit', '#adminDrawer', 0);
  for (const [n, t] of [['14_admin_filters', 'dp-filters'], ['15_admin_master', 'dp-flange'], ['16_admin_tools', 'dp-tools']]) {
    await page.click(`.drawer-tab[data-dpane="${t}"]`); await page.waitForTimeout(400);
    await shot(n, '#adminDrawer', 0);
  }

  // ---- 17. 規格マスターの取り込み: 確認済の寸法が変わるときの確認（差の一覧）。撮ったあと「取り込まない」
  await page.click('.drawer-tab[data-dpane="dp-flange"]'); await page.waitForTimeout(300);
  const [dlCsv] = await Promise.all([page.waitForEvent('download'), page.click('#btnExportFlangeCsv')]);
  const csvPath = path.join(OUT, '_master.csv');
  await dlCsv.saveAs(csvPath);
  const csvLines = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/);
  const target = csvLines.find((l) => l.startsWith('JIS,JIS B 2220,2012,10K,100A,FF,114.3,210,'));
  if (!target) console.log('WARN: 規格マスターの CSV に JIS 10K 100A FF の行が見つからない');
  else {
    fs.writeFileSync(path.join(OUT, '_master_changed.csv'), '\uFEFF' + [csvLines[0], target.replace('10K,100A,FF,114.3,210,', '10K,100A,FF,114.3,215,')].join('\r\n'));
    await dlgAuto(false);
    await page.setInputFiles('#flangeCsvInput', path.join(OUT, '_master_changed.csv'));
    await dlgOpen(); await page.waitForTimeout(400);
    await shot('17_master_diff', '#appDialog', 6);
    await page.click('#dlgCancel'); await dlgAuto(true);
  }
  await page.click('#btnCloseAdmin'); await page.waitForTimeout(300);

  // ---- 12c. 黒い窓が閉じられたときの赤い帯（/api/health に応答しないようにして再現）
  fake.healthFail = true;
  await page.waitForFunction(() => document.getElementById('server-down-bar').classList.contains('show'), null, { timeout: 30000 });
  await page.waitForTimeout(600);
  await shot('12c_server_down', ['header', '#server-down-bar', '#step-strip'], 0);
  fake.healthFail = false;
  await page.waitForFunction(() => !document.getElementById('server-down-bar').classList.contains('show'), null, { timeout: 30000 });

  // ---- 12e. 図面を開く前からコピーしてあった回答（自動では読み込まず、ボタンで知らせる）
  fake.clip = { ok: true, hash: 'hPending', isRecipeCandidate: true, text: ans };
  await start();
  await loadDxf(sampleDxf);
  await page.waitForSelector('#btnLoadPendingClip', { timeout: 15000 }).catch(() => console.log('WARN: 「これを読み込む」が出ない'));
  await openCard('card-step1', false); await page.waitForTimeout(300);
  await shot('12e_pending_clip', '#card-step2', 14);
  fake.clip = { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' };

  // ---- 12f. 別の図面への回答（照合番号が違う）
  await start();
  await loadDxf(sampleDxf);
  await dlgAuto(false);
  await paste(ans.replace('"schema": "v8_recipe",', '"schema": "v8_recipe",\n  "extractionId": "X123abc-0000aaaa",'));
  await dlgOpen(); await page.waitForTimeout(400);
  await shot('12f_other_drawing', '#appDialog', 6);
  await page.click('#dlgOk'); await dlgAuto(true);

  // ---- 12d. 読み取りエラーのある DXF（練習用の図面の終わりを切り落としたもの）
  const cutPath = path.join(OUT, '_cut_sample.dxf');
  fs.writeFileSync(cutPath, fs.readFileSync(sampleDxf).subarray(0, 60000));
  await start();
  await page.setInputFiles('#fileInput', cutPath);
  await page.waitForFunction(() => /読み取りエラー/.test(document.getElementById('dxf-struct-note').textContent), null, { timeout: 30000 })
    .then(async () => { await page.waitForTimeout(600); await shot('12d_read_error', '#card-step1', 14); })
    .catch(() => console.log('WARN: 読み取りエラーの表示が出ない（12d_read_error は撮れていない）'));

  // ---- 22〜24. タンク以外の図面（架空の多面図の箱。tests/_dxf_writer.js の multiViewBoxDxf）
  const { multiViewBoxDxf } = require('../../tests/_dxf_writer.js');
  const boxPath = path.join(OUT, '_multiview_box.dxf');
  fs.writeFileSync(boxPath, multiViewBoxDxf().toString());
  await start();
  await loadDxf(boxPath);
  await shot('22_region_hidden', '#card-step1', 14);
  await page.click('#btnCopyV8Prompt');
  await page.waitForFunction(() => /コピー完了|ファイル保存/.test(document.getElementById('prompt-copy-status').textContent), null, { timeout: 15000 });
  {
    const pr = fake.lastPrompt || '';
    const payload = JSON.parse(pr.slice(pr.lastIndexOf('【DXF抽出サマリJSON】')).match(/```json\n([\s\S]*?)\n```/)[1]);
    const idOf = (w, h) => payload.bodyLoops.find((l) => l.wRaw === w && l.hRaw === h).id;
    const recipe = {
      schema: 'v8_recipe', extractionId: payload.meta.extractionId, unit: 'mm', scale: 1,
      scaleBasis: '平面図の幅の寸法 500 ÷ L1 の図面上の幅 500 = 1.0（奥行 600 ÷ 600 = 1.0 で一致）', originLoopId: 'L1',
      bodies: [
        { name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: 400, heightMm: 700, isAssumed: false, reason: '平面図の外形 L1 を、正面図の本体高さ 700 で押し出し' },
        { name: '屋根', kind: 'EXTRUDE_LOOP', sourceId: idOf(520, 70), workPlane: 'XZ', xMm: -10, yMm: -20, zStartMm: 1100, extrudeMm: 640, mirror: false, isAssumed: false, reason: '正面図の屋根の輪郭を、奥へ 640（本体の奥行 600 + 前後の出 20）' },
        { name: '台', kind: 'EXTRUDE_LOOP', sourceId: idOf(600, 400), workPlane: 'YZ', xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 500, mirror: false, isAssumed: true, reason: '側面図の台の輪郭を、右へ 500。台の幅は図面に寸法が無いため本体の幅と同じと仮定' }
      ],
      flanges: []
    };
    await paste('```json\n' + JSON.stringify(recipe, null, 2) + '\n```');
    await waitBuilt();
    await shot('23_multiview_3d');
    await openCard('card-step3');
    await page.locator('#recipe-bodies-list .item-row').nth(1).scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const row = await page.locator('#recipe-bodies-list .item-row').nth(1).boundingBox();
    await page.screenshot({ path: path.join(OUT, '24_elevated_row.png'), clip: { x: Math.max(0, row.x - 8), y: Math.max(0, row.y - 8), width: row.width + 16, height: row.height + 16 } });
    console.log('shot 24_elevated_row');
  }

  // ---- 26〜27. 平面図の無い外形図（架空。線が T 字でつながる。tests/_dxf_writer.js の crossViewDxf）
  {
    const { crossViewDxf } = require('../../tests/_dxf_writer.js');
    const crossPath = path.join(OUT, '_cross_views.dxf');
    fs.writeFileSync(crossPath, crossViewDxf().toString());
    await start();
    await loadDxf(crossPath);
    await page.click('#btnLayout2D'); await page.waitForTimeout(700);
    await page.click('#btnFitView').catch(() => {}); await page.waitForTimeout(500);
    await shot('26_cross_views_2d');
    await page.click('#btnLayoutSplit'); await page.waitForTimeout(500);
    await page.click('#btnCopyV8Prompt');
    await page.waitForFunction(() => /コピー完了|ファイル保存/.test(document.getElementById('prompt-copy-status').textContent), null, { timeout: 15000 });
    const pr = fake.lastPrompt || '';
    const payload = JSON.parse(pr.slice(pr.lastIndexOf('【DXF抽出サマリJSON】')).match(/```json\n([\s\S]*?)\n```/)[1]);
    const stub = payload.regions.find((r) => r.wRaw === 200 && r.hRaw === 300).id;
    const recipe = {
      schema: 'v8_recipe', extractionId: payload.meta.extractionId, unit: 'mm', scale: 1,
      scaleBasis: '正面図の全長の寸法 2000 ÷ S1 の図面上の幅 2000 = 1.0', originLoopId: 'S1',
      bodies: [
        { name: '本体とダクト（正面図の外形）', kind: 'EXTRUDE_LOOP', sourceId: 'S1', workPlane: 'XZ', xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 800, color: '#cbd5e1', isAssumed: false, reason: '正面図の外形 S1 を、側面図の本体の幅 800 だけ奥へ押し出し' },
        { name: '側面の箱', kind: 'EXTRUDE_LOOP', sourceId: stub, workPlane: 'YZ', xMm: 500, yMm: 800, zStartMm: 600, extrudeMm: 300, color: '#94a3b8', isAssumed: true, reason: '側面図の箱の領域を右へ 300。左右の位置と幅は図面に寸法が無いため仮定' }
      ],
      flanges: []
    };
    await paste('```json\n' + JSON.stringify(recipe, null, 2) + '\n```');
    await waitBuilt();
    await shot('27_cross_views_3d');

    // ---- 28〜29. ファイルを添付できる AI 向け（V8.15）: Ⓐ Ⓑ のボタンと、AI が座標で答えた形 P#
    await openCard('card-step1');
    await page.locator('#attach-box').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot('28_attach_box', '#attach-box', 10);
    const recipeP = {
      schema: 'v8_recipe', extractionId: payload.meta.extractionId, unit: 'mm', scale: 1,
      scaleBasis: '正面図の全長の寸法 2000 ÷ S1 の図面上の幅 2000 = 1.0', originLoopId: 'S1',
      shapes: [
        { id: 'P1', points: [[100, 100], [1700, 100], [1700, 1100], [100, 1100]], note: '本体（正面図）' },
        { id: 'P2', points: [[1700, 300], [2000, 300], [2000, 700], [1700, 1000]], note: '斜めのダクト（正面図）' },
        { id: 'P3', points: [[100, 100], [900, 100], [900, 600], [100, 600]], note: '本体の下半分（上の辺は図面に無い）' }
      ],
      bodies: [
        { name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'P1', workPlane: 'XZ', xMm: 100, yMm: 0, zStartMm: 100, extrudeMm: 800, color: '#cbd5e1', isAssumed: false, reason: '正面図の本体の形 P1 を、側面図の幅 800 だけ奥へ' },
        { name: 'ダクト', kind: 'EXTRUDE_LOOP', sourceId: 'P2', workPlane: 'XZ', xMm: 1700, yMm: 200, zStartMm: 300, extrudeMm: 400, color: '#94a3b8', isAssumed: false, reason: '正面図のダクトの形 P2 を奥へ 400' },
        { name: '下半分', kind: 'EXTRUDE_LOOP', sourceId: 'P3', workPlane: 'XZ', xMm: 100, yMm: 900, zStartMm: 100, extrudeMm: 100, color: '#fde68a', isAssumed: false, reason: '説明用。上の辺が図面に無い形' }
      ],
      flanges: []
    };
    await paste('```json\n' + JSON.stringify(recipeP, null, 2) + '\n```');
    await waitBuilt();
    await page.locator('#chkShowRegions').uncheck().catch(() => {});
    await page.click('#btnLayout2D'); await page.waitForTimeout(700);
    await page.click('#btnFitView').catch(() => {}); await page.waitForTimeout(500);
    await shot('29_ai_shapes_2d');
    await page.locator('#chkShowRegions').check().catch(() => {});
    await page.click('#btnLayoutSplit'); await page.waitForTimeout(300);

    // ---- 30. 薄い板ばかりの回答の知らせ（V8.16）
    const recipeThin = Object.assign({}, recipeP, {
      bodies: [
        { name: '本体の正面の板', kind: 'EXTRUDE_LOOP', sourceId: 'P1', workPlane: 'XZ', xMm: 100, yMm: 0, zStartMm: 100, extrudeMm: 3, color: '#cbd5e1', isAssumed: false, reason: '正面図の本体の形を、板の厚さ 3 だけ押し出し' },
        { name: 'ダクトの正面の板', kind: 'EXTRUDE_LOOP', sourceId: 'P2', workPlane: 'XZ', xMm: 1700, yMm: 200, zStartMm: 300, extrudeMm: 3, color: '#94a3b8', isAssumed: false, reason: '正面図のダクトの形を、板の厚さ 3 だけ押し出し' },
        { name: '側面の板', kind: 'BOX', xMm: 100, yMm: 0, zStartMm: 100, widthMm: 3, depthMm: 800, heightMm: 1000, color: '#cbd5e1', isAssumed: false, reason: '側面の板 t3' },
        { name: '脚', kind: 'BOX', xMm: 0, yMm: 0, zStartMm: 0, widthMm: 100, depthMm: 800, heightMm: 100, color: '#a8a29e', isAssumed: false, reason: '脚 100×800×100' }
      ]
    });
    await paste('```json\n' + JSON.stringify(recipeThin, null, 2) + '\n```');
    await waitBuilt();
    await openCard('card-step3');
    await page.locator('#recipe-thin-box').scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await shot('30_thin_warn', '#recipe-thin-box', 10);

    // ---- 31. エルボ（曲がった丸い管）の行と 3D（V8.17）
    const recipeElbow = Object.assign({}, recipeP, {
      bodies: [
        { name: '本体', kind: 'BOX', xMm: 0, yMm: 0, zStartMm: 0, widthMm: 1600, depthMm: 800, heightMm: 1000, color: '#cbd5e1', isAssumed: false, reason: '外形 1600×800×1000' },
        { name: '排気管（横）', kind: 'CYLINDER', xMm: 1600, yMm: 400, zStartMm: 700, diameterMm: 60, heightMm: 200, axisDir: '+X', isAssumed: false, reason: '右の面から右へ 200' },
        { name: '排気管のエルボ', kind: 'ELBOW', xMm: 1800, yMm: 400, zStartMm: 700, diameterMm: 60, bendRadiusMm: 150, angleDeg: 90, axisDir: '+X', turnDir: '+Z', isAssumed: true, reason: '曲げ半径は仮（図面に寸法なし）' },
        { name: '排気管（立ち上がり）', kind: 'CYLINDER', xMm: 1950, yMm: 400, zStartMm: 850, diameterMm: 60, heightMm: 400, axisDir: '+Z', isAssumed: false, reason: 'エルボの上の口から上へ 400' }
      ]
    });
    await paste('```json\n' + JSON.stringify(recipeElbow, null, 2) + '\n```');
    await waitBuilt();
    await openCard('card-step3');
    await page.locator('[data-row="b2"]').scrollIntoViewIfNeeded();
    await page.waitForTimeout(500);
    await shot('31_elbow_row');
  }

  // ---- 21. index.html を直接開いたときの案内（黒い窓を通さない file:// で開く）
  const ctx2 = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const page2 = await ctx2.newPage();
  await page2.goto('file://' + path.join(APP, 'index.html')); await page2.waitForTimeout(800);
  await page2.screenshot({ path: path.join(OUT, '21_file_proto.png'), clip: { x: 0, y: 0, width: 880, height: 230 } });
  console.log('shot 21_file_proto');

  console.log('画面内の窓:', notices.length, '件');
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
