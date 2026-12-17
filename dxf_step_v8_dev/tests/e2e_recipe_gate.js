// 画面テスト: レシピの検証と停止条件（V8.2 の修正 #1〜#9）。使い方: node e2e_recipe_gate.js <port>
const { chromium } = require('playwright');
const { installUi, openCards } = require('./_ui_helper.js');
const fs = require('fs');
const path = require('path');
const FX = path.join(__dirname, '..', 'fixtures');
const OUT = path.join(__dirname, '..', 'out');
fs.mkdirSync(OUT, { recursive: true });
const PORT = process.argv[2] || '8773';
const results = [];
const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name, extra]); console.log(cond ? 'PASS' : 'FAIL', name, extra); };
const recipe = (o) => '```json\n' + JSON.stringify(Object.assign({ schema: 'v8_recipe', unit: 'mm', scale: 15, scaleBasis: 't', originLoopId: 'L1' }, o)) + '\n```';
const BODY = { name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: 100, heightMm: 925, isAssumed: false };
const FLG = (n, id, extra = {}) => Object.assign({ tagNo: String(n), name: 'F' + n, nozzleId: id, standard: 'JIS', rating: '5K', nominalSize: '100A', facing: 'FF', zBaseMm: 1025, projectionLengthMm: 150, isAssumed: true }, extra);

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true });
  let clip = { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' };
  const ext = [];
  await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { ext.push(r.request().url()); r.abort(); });
  await ctx.route('**/vendor/replicad.js', (r) => ((typeof blockCad !== 'undefined' && blockCad) ? r.abort() : r.continue()));
  await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'fake', clipboardAvailable: true } }));
  await ctx.route('**/api/clipboard', (r) => r.fulfill({ json: clip }));
  const page = await ctx.newPage(); await page.addInitScript(() => { const W = window.Worker; window.__done = []; window.Worker = function (...a) { const w = new W(...a); w.addEventListener('message', (e) => { if (e.data && e.data.type === 'done' && Array.isArray(e.data.meshBodies)) window.__done.push(e.data.meshBodies.map((b) => [b.name, b.isAssumed])); }); return w; }; });
  const dialogs = [];
  page.on('dialog', async (d) => { dialogs.push(d.type() + ': ' + d.message()); await d.accept(); });
  await installUi(page, dialogs);
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  const txt = (id) => page.locator('#' + id).innerText();
  const status = () => txt('status-bar');
  const setClip = (text, cand = true) => { clip = { ok: true, hash: 'h' + Math.random(), isRecipeCandidate: cand, text }; };
  const waitStatus = (re, t = 120000) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('status-bar').textContent), re.source, { timeout: t });
  const manual = async (text) => { await openCards(page); await page.fill('#txtAiReply', text); await page.click('#btnParseManualReply'); };

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.setInputFiles('#fileInput', path.join(FX, 'test.dxf'));
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });
  const badge = await txt('dxf-struct-badge');
  ok('DXF読込・構造抽出', /L:1 \/ N:3/.test(badge), badge);

  // --- #4: 存在しないループ → 停止
  await manual(recipe({ bodies: [Object.assign({}, BODY, { sourceId: 'L9' })], flanges: [FLG(1, 'N1')] }));
  await page.waitForTimeout(800);
  ok('#4 存在しない輪郭L9で生成停止', /3D化できない有効パーツ/.test(await status()), (await status()).slice(0, 60));
  ok('#4 STEP保存ボタンは無効', await page.locator('#btnSaveAssumedStep').isDisabled());

  // --- #5: 存在しないノズルID・座標なし → 停止
  await manual(recipe({ bodies: [BODY], flanges: [FLG(1, 'N50')] }));
  await page.waitForTimeout(800);
  ok('#5 存在しないN50で生成停止', /3D化できない有効パーツ/.test(await status()) && /位置未解決/.test(await txt('recipe-flanges-list')), (await txt('pinned-gate-note')).slice(0, 90));

  // --- #1/#6: スキーマどおり(workPlaneなし)＋突出長省略 → 生成でき、仮定扱い
  const dl0 = dialogs.length;
  await manual(recipe({ bodies: [BODY], flanges: [FLG(1, 'N1', { projectionLengthMm: undefined, isAssumed: undefined }), FLG(2, 'N2')] }));
  // --- #3: 生成中に高さを変更
  await page.waitForFunction(() => /生成中/.test(document.getElementById('next-action-banner').textContent), null, { timeout: 10000 });
  await page.locator('[data-b-h="0"]').fill('1200');
  await page.locator('[data-b-h="0"]').dispatchEvent('change');
  await waitStatus(/生成中にレシピが変更されました|3Dモデル完成/);
  const st3 = await status();
  ok('#3 生成中の変更で古い結果を破棄', /生成中にレシピが変更されました/.test(st3), st3.slice(0, 50));
  ok('#3 破棄後はSTEP保存無効', await page.locator('#btnSaveAssumedStep').isDisabled());
  ok('#6 突出長省略フランジは仮定モデル', /仮定2件/.test(await txt('recipe-status-badge')), await txt('recipe-status-badge'));

  await page.locator('[data-b-h="0"]').fill('925');
  await page.locator('[data-b-h="0"]').dispatchEvent('change');
  await page.click('#btnBuild3D');
  await waitStatus(/3Dモデル完成/);
  const dims = await txt('dims-readout-box');
  ok('#1 workPlane省略レシピで3D生成成功', /3,360 × 1,400/.test(dims), dims);
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveAssumedStep')]);
  const stepPath = path.join(OUT, 'out.step'); await download.saveAs(stepPath);
  ok('確定STEPは仮定ありで無効', await page.locator('#btnSaveVerifiedStep').isDisabled());

  const fl = (await page.evaluate(() => window.__done)).pop(); ok('#9 仮定フラグが3Dボディへ届く', fl.length === 3 && fl[0][1] === false && fl[1][1] === true && fl[2][1] === true, JSON.stringify(fl));
  // (index.html はモジュールスコープのため、ログ経由では確認不可 → STEPとは別にワーカー単体テストで確認)

  // --- #8: 既存レシピがある状態の自動受信は保留
  const before = await txt('recipe-bodies-list');
  setClip('縮尺は15、高さ: 1.2 m、L1は平面図');
  await page.waitForTimeout(2200);
  ok('#8 日本語文の自動受信は保留', /保留/.test(await txt('ai-parse-status')) && (await txt('recipe-bodies-list')) === before, (await txt('ai-parse-status')).slice(0, 40));
  setClip(recipe({ bodies: [Object.assign({}, BODY, { heightMm: 500 })], flanges: [] }));
  await page.waitForTimeout(2200);
  ok('#8 JSONでも既存レシピは自動上書きしない', /保留/.test(await txt('ai-parse-status')) && (await txt('flange-count')) === '2', (await txt('ai-parse-status')).slice(0, 50));
  ok('#8 保留後もSTEPは有効のまま', !(await page.locator('#btnSaveAssumedStep').isDisabled()));

  // --- #7: 指紋が合わないプロジェクト読込 → 停止
  const pj = { v8Recipe: { unit: 'mm', scale: 15, scaleBasis: '', originLoopId: 'L1', assumptions: [], unknowns: [], flanges: [],
    bodies: [Object.assign({ id: 'B1', enabled: true, color: '#e8dcb5', workPlane: 'XY', booleanOp: 'ADD_SEPARATE', refSig: { kind: 'LOOP', cx: 10, cy: 10, w: 5, h: 5 } }, BODY)] } };
  fs.writeFileSync(path.join(OUT, 'pj.json'), JSON.stringify(pj));
  await page.setInputFiles('#projectFileInput', path.join(OUT, 'pj.json'));
  await page.waitForTimeout(800);
  ok('#7 参照図形が変わったレシピを検知', /一致しません/.test(await status()) && /再抽出で変化/.test(await txt('recipe-bodies-list')), (await status()).slice(0, 60));
  await page.click('#btnBuild3D'); await page.waitForTimeout(600);
  ok('#7 その状態では生成停止', /3D化できない有効パーツ/.test(await status()));

  console.log('DIALOGS', dialogs.length, dialogs.map((d) => d.slice(0, 70)));
  ok('外部への通信が0件', ext.length === 0, ext.join(' '));
  await browser.close();
  process.exit(results.some((r) => r[0] === 'FAIL') ? 1 : 0);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
