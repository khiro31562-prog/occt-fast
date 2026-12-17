// 画面テスト: 同梱の練習用サンプルと取扱説明書（V8.10）。使い方: node e2e_sample_manual.js <port> [対象フォルダ]
// 取扱説明書の「練習」の手順どおりに操作して、説明書に書いた結果になることを確かめる。
const { chromium } = require('playwright');
const { installUi, openCards } = require('./_ui_helper.js');
const fs = require('fs');
const path = require('path');
const PORT = process.argv[2] || '8773';
const APP = path.resolve(process.argv[3] || path.join(__dirname, '..', '..', 'dxf_step_v8'));
const SAMPLE = path.join(APP, 'sample');
const ok = (name, cond, extra = '') => console.log(cond ? 'PASS' : 'FAIL', name, extra);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  const ext = []; let copied = '';
  await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { ext.push(r.request().url()); r.abort(); });
  await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'fake', clipboardAvailable: true } }));
  await ctx.route('**/api/clipboard', (r) => {
    if (r.request().method() === 'POST') { try { copied = JSON.parse(r.request().postData() || '{}').text || ''; } catch (_) {} return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } });
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('dialog', (d) => d.accept());
  const notices = await installUi(page, []);
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  const txt = (id) => page.locator('#' + id).innerText();

  // --- 取扱説明書
  const res = await page.request.get(`http://127.0.0.1:${PORT}/manual.html`);
  const man = res.ok() ? await res.text() : '';
  ok('manual.html が配信される', res.ok() && /取扱説明書/.test(man), String(res.status()));
  ok('説明書は 1 ファイルで完結（外部の画像・スクリプトを参照しない）', !/<script/i.test(man) && !/(src|href)="https?:/i.test(man) && !/src="(?!data:)/.test(man));
  ok('説明書に置き換え残りが無い', !/\{\{/.test(man));
  const worker = fs.readFileSync(path.join(APP, 'dxf_worker.js'), 'utf8');
  const ver = (worker.match(/APP_VERSION = "V(\d+\.\d+)\./) || [])[1];
  ok('説明書の版がツールの版と同じ', man.includes('V' + ver), 'V' + ver);

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForTimeout(800);
  const [pop] = await Promise.all([ctx.waitForEvent('page'), page.click('#btnManual')]);
  await pop.waitForLoadState('domcontentloaded');
  ok('「？ 使い方」で説明書が別のタブに開く', /manual\.html$/.test(pop.url()) && /取扱説明書/.test(await pop.title()), pop.url());
  const imgs = await pop.evaluate(() => [...document.images].map((i) => i.complete && i.naturalWidth > 0));
  ok('説明書の画面写真がすべて表示される', imgs.length >= 15 && imgs.every(Boolean), `${imgs.filter(Boolean).length}/${imgs.length}`);
  await pop.close();

  // --- 練習用の図面
  await page.setInputFiles('#fileInput', path.join(SAMPLE, 'sample_tank.dxf'));
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });
  const badge = await txt('dxf-struct-badge');
  ok('図面を開くと L:7 / N:4 / T:1', /L:7 \/ N:4 \/ T:1/.test(badge), badge);
  ok('レイヤー「図枠」を自動で外す', /図枠/.test(await txt('dxf-struct-note')));
  await page.click('#btnCopyV8Prompt'); await page.waitForTimeout(600);
  ok('指示文に表題欄の文字が入らない', copied.length > 1000 && !/SAMPLE-001|架空タンク製作所/.test(copied), `${copied.length}文字`);
  ok('指示文にノズル表の中身が入る', /JIS 10K FF/.test(copied) && /マンホール/.test(copied));
  ok('指示文に寸法 3000・1500・1200 が入る', ['3000', '1500', '1200'].every((v) => copied.includes(v)));

  // --- 回答の見本 → 3D
  const ans = fs.readFileSync(path.join(SAMPLE, 'sample_ai_answer.txt'), 'utf8');
  await openCards(page); await page.fill('#txtAiReply', ans); await page.click('#btnParseManualReply');
  const waitBuilt = () => page.waitForFunction(() => /3Dモデル完成/.test(document.getElementById('status-bar').textContent) && !/生成中/.test(document.getElementById('next-action-banner').textContent), null, { timeout: 180000 });
  await waitBuilt();
  const dims = await txt('dims-readout-box');
  ok('3D ができ、全体寸法が 3,000 × 1,500 × 1,450', /3,000 × 1,500 × 1,450 mm/.test(dims), dims.replace(/\s+/g, ' '));
  ok('仮定モデルは 6 件', /仮定モデル: 6件/.test(dims));
  const fl = (await txt('recipe-flanges-list')).replace(/\s+/g, ' ');
  ok('フランジ 3 本とも規格一致', (fl.match(/規格一致/g) || []).length === 3 && !/未登録/.test(fl), fl.slice(0, 80));
  ok('確認/仮定 STEP は保存でき、確定 STEP はまだ保存できない', !(await page.locator('#btnSaveAssumedStep').isDisabled()) && await page.locator('#btnSaveVerifiedStep').isDisabled());

  // --- 仮定を確定 → 作り直し → 目視確認 → 確定 STEP
  await page.click('#btnBatchConfirmAssumed'); await page.waitForTimeout(300);
  ok('内容を変えると保存できなくなる', await page.locator('#btnSaveAssumedStep').isDisabled());
  await page.click('#btnBuild3D');
  await page.waitForFunction(() => /仮定なし/.test(document.getElementById('dims-readout-box').textContent), null, { timeout: 180000 });
  ok('作り直すと「仮定なし」', true);
  ok('目視確認の前は確定 STEP を保存できない', await page.locator('#btnSaveVerifiedStep').isDisabled());
  await page.check('#chkHumanApproved'); await page.waitForTimeout(300);
  ok('目視確認のチェックで確定 STEP を保存できる', !(await page.locator('#btnSaveVerifiedStep').isDisabled()));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveVerifiedStep')]);
  const tmp = path.join(__dirname, '..', 'out', 'sample_verified.step');
  await dl.saveAs(tmp);
  const step = fs.readFileSync(tmp, 'utf8');
  ok('保存名は sample_tank_VERIFIED.step', dl.suggestedFilename() === 'sample_tank_VERIFIED.step', dl.suggestedFilename());
  ok('STEP ファイルの形をしている', step.startsWith('ISO-10303-21') && /MANIFOLD_SOLID_BREP/.test(step), `${step.length}文字`);

  // --- 並べて表示したとき、3D が枠に収まる
  await page.setViewportSize({ width: 1280, height: 900 });   // 3D の枠が縦長になる大きさ
  await page.click('#btnLayoutSplit'); await page.waitForTimeout(500);
  await page.click('#btnFit3D'); await page.waitForTimeout(600);
  const cv = page.locator('#three-container canvas');
  const box = await cv.boundingBox();
  const shot = await cv.screenshot();
  const edge = await page.evaluate(async ({ b64, w, h }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    // 本体の色（明るいベージュ系）の画素が、右端・左端の列に無いこと
    const isBody = (x, y) => { const d = g.getImageData(x, y, 1, 1).data; return d[0] > 140 && d[1] > 120 && d[2] > 80 && d[0] - d[2] > 25; };
    let left = 0, right = 0, mid = 0;
    for (let y = 0; y < img.height; y += 2) { if (isBody(2, y)) left++; if (isBody(img.width - 3, y)) right++; if (isBody(Math.floor(img.width / 2), y)) mid++; }
    return { left, right, mid };
  }, { b64: shot.toString('base64'), w: box.width, h: box.height });
  ok('2D+3D 表示で 3D が左右にはみ出さない', edge.left === 0 && edge.right === 0 && edge.mid > 10, JSON.stringify(edge));

  ok('外部への通信なし', ext.length === 0, ext.slice(0, 3).join(' '));
  ok('画面でエラーが起きていない', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
})().catch((e) => { console.log('FAIL 例外', e.message); process.exit(1); });
