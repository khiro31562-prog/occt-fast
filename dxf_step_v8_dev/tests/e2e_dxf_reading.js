// 画面テスト: DXF の読み取り・規格マスター取込・復旧（V8.3 の修正 #10〜#23）。使い方: node e2e_dxf_reading.js <port>
const { chromium } = require('playwright');
const { installUi, openCards } = require('./_ui_helper.js');
const fs = require('fs');
const path = require('path');
const FX = path.join(__dirname, '..', 'fixtures');
const OUT = path.join(__dirname, '..', 'out');
fs.mkdirSync(OUT, { recursive: true });
const PORT = process.argv[2] || '8773';
const results = [];
const ok = (name, cond, extra = '') => { results.push(cond); console.log(cond ? 'PASS' : 'FAIL', name, String(extra).slice(0, 150)); };
(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true });
  let blockCad = false, lastPrompt = '';
  const ext = [];
  await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { ext.push(r.request().url()); r.abort(); });
  await ctx.route('**/vendor/replicad.js', (r) => ((typeof blockCad !== 'undefined' && blockCad) ? r.abort() : r.continue()));
  await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'fake', clipboardAvailable: true } }));
  await ctx.route('**/api/clipboard', (r) => {
    if (r.request().method() === 'POST') { lastPrompt = JSON.parse(r.request().postData()).text; return r.fulfill({ json: { ok: true } }); }
    r.fulfill({ json: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } });
  });
  const page = await ctx.newPage();
  const dialogs = [];
  page.on('dialog', async (d) => { dialogs.push(d.message()); await d.accept(); });
  await installUi(page, dialogs);
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|Failed to load/.test(m.text())) console.log('CONSOLE', m.text().slice(0, 200)); });
  const txt = (id) => page.locator('#' + id).innerText();
  const waitStatus = (re, t = 120000) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('status-bar').textContent), re.source, { timeout: t });

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.setInputFiles('#fileInput', path.join(FX, 'test2.dxf'));
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });
  const badge = await txt('dxf-struct-badge'), note = await txt('dxf-struct-note');
  console.log('BADGE', badge, '|', note);
  const q = (sel) => page.locator(sel).count();
  const vis = (sel) => page.evaluate((s) => [...document.querySelectorAll(s)].filter((e) => e.style.display !== 'none').length, sel);

  // #10 BYLAYER: outline visible, loop detected
  ok('#10 BYLAYER指定の外周が表示・輪郭検出される', /L:[1-9]/.test(badge) && (await vis('#svg-entities-root [data-rtype="LWPOLYLINE"]')) === 1, badge);
  const outline = await page.evaluate(() => { const e = document.querySelector('#svg-entities-root [data-rtype="LWPOLYLINE"]'); return [e.tagName, e.dataset.lt, e.dataset.color, e.getAttribute('d')?.slice(0, 80)]; });
  ok('#10 線種・色がレイヤー定義へ解決', outline[1] === 'CONTINUOUS' && outline[2] === '5', outline.join(' '));
  ok('#16 円弧付きポリラインを円弧(A)で描画', outline[0] === 'path' && / A /.test(outline[3]), outline[3]);
  // #11 mirror
  const circ = await page.evaluate(() => [...document.querySelectorAll('#svg-entities-root circle[data-rtype="CIRCLE"]')].map((e) => [+e.getAttribute('cx'), +e.getAttribute('cy'), +e.getAttribute('r')]));
  ok('#11 鏡像(230=-1)の円が正しい位置 x=+150', circ.some((c) => Math.abs(c[0] - 150) < 1e-6 && Math.abs(c[1] + 40) < 1e-6), JSON.stringify(circ));
  // #13 insert array: polyline + text expanded twice
  const insPl = await q('#svg-entities-root [data-id*="::"][data-rtype="POLYLINE"]');
  const tags = await page.evaluate(() => [...document.querySelectorAll('#svg-entities-root text')].map((e) => e.textContent));
  ok('#13 ブロック内POLYLINE・文字を配列分(2個)展開', insPl === 2 && tags.filter((t) => t === 'TAG9').length === 2, `pl=${insPl} tags=${tags.join('|')}`);
  // #12 dimensions
  ok('#12 寸法値(42=3360 / ブロック内1400)が文字として出る', tags.includes('3360') && tags.includes('1400'), tags.join('|'));
  ok('#12 楕円・スプラインを折れ線近似で表示', (await q('#svg-entities-root [data-rtype="ELLIPSE"]')) === 1 && (await q('#svg-entities-root [data-rtype="SPLINE"]')) === 1);
  // #19 text normalisation
  ok('#19 MTEXT書式コード除去・%%c→φ', tags.includes('φ355'), tags.join('|'));
  // #14 OFF/frozen layers hidden by default
  ok('#14 OFF/フリーズのレイヤーは既定で非表示', (await vis('#svg-entities-root [data-layer="SECRET"]')) === 0 && (await vis('#svg-entities-root [data-layer="FRZ"]')) === 0 && /CAD側で/.test(note), note);
  // #15 paper space excluded
  const far = await page.evaluate(() => [...document.querySelectorAll('#svg-entities-root line')].some((e) => +e.getAttribute('x2') === 5000));
  ok('#15 ペーパー空間の線は除外', !far);
  // #17 arc-composed circle from mirrored arcs & bulge polyline circles -> nozzles
  const nzN = Number((badge.match(/N:(\d+)/) || [])[1]);
  ok('#17 2円弧の円・bulge円がノズル候補(N#)になる', nzN >= 4, badge);

  // prompt content (#12 #14 #19 #20)
  await page.click('#btnCopyV8Prompt');
  await page.waitForFunction(() => /コピー完了|ファイル保存/.test(document.getElementById('prompt-copy-status').textContent), null, { timeout: 15000 });
  const payload = JSON.parse(lastPrompt.slice(lastPrompt.lastIndexOf('【DXF抽出サマリJSON】')).match(/```json\n([\s\S]*?)\n```/)[1]);
  const pts = payload.drawingTexts.map((t) => t.text);
  ok('AI用データに寸法値・φ・タグが入り、OFFレイヤーの文字は入らない', pts.includes('3360') && pts.includes('1400') && pts.includes('φ355') && pts.includes('TAG9') && !lastPrompt.includes('CUSTOMER_SECRET'), pts.join('|'));
  const L1 = payload.bodyLoops[0];
  ok('#18 円弧付き外周の寸法 224 × 93.33', Math.abs(L1.wRaw - 224) < 0.01 && Math.abs(L1.hRaw - 93.33) < 0.01, JSON.stringify(L1));
  console.log('NOZZLES', JSON.stringify(payload.nozzleGroups.map((n) => [n.id, n.cx, n.cy, n.diaRaw, n.isArcComposed, n.nearbyLabels])));
  // PNG generation
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownloadPng')]);
  await dl.saveAs(path.join(OUT, 'out3.png'));
  ok('#16 PNG生成(円弧描画)が成功', fs.statSync(path.join(OUT, 'out3.png')).size > 5000);

  // #23 worker load failure then recovery
  blockCad = true;
  const recipe = '```json\n' + JSON.stringify({ schema: 'v8_recipe', unit: 'mm', scale: 15, originLoopId: 'L1', bodies: [{ name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: 0, heightMm: 925 }], flanges: [] }) + '\n```';
  await openCards(page); await page.fill('#txtAiReply', recipe); await page.click('#btnParseManualReply');
  await page.waitForFunction(() => /エラー/.test(document.getElementById('pinned-gate-note').textContent), null, { timeout: 60000 });
  ok('#23 3Dエンジン読込失敗をエラー表示', /3D生成エンジン|読み込めません|接続/.test(await txt('pinned-gate-note')) && !(await page.locator('#btnBuild3D').isDisabled()), (await txt('pinned-gate-note')).slice(0, 80));
  blockCad = false;
  await page.click('#btnBuild3D');
  await waitStatus(/3D ができました/);
  const dims = await txt('dims-readout-box');
  ok('#23 再実行で復旧し、角R付き外周を3D化 (3,360×1,400×925)', /3,360 × 1,400 × 925/.test(dims), dims);

  // #22 CSV import
  const csv = 'standard,rating,nominalSize,facing,od,pcd,boltCount,boltHoleDia,thickness,sourceRef,verifiedStatus\n' +
    'TEST,1K,100A,FF,225,185,8,23,24,"test, table",VERIFIED\n' +   // good
    'JIS,16K,80A,FF\n' +                                                  // short row
    'JIS,16K,50A,FF,,,,,,src,VERIFIED\n' +                                // blank numbers
    'JIS,5K,100A,FF,999,165,8,19,16,,VERIFIED\n';                         // unverified would replace verified built-in
  fs.writeFileSync(path.join(OUT, 'm.csv'), csv);
  const before = await page.evaluate(() => document.getElementById('flange-master-count').textContent);
  await page.setInputFiles('#flangeCsvInput', path.join(OUT, 'm.csv'));
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => document.getElementById('flange-master-count').textContent);
  const tbl = await page.evaluate(() => document.getElementById('flange-master-tbody').textContent);
  ok('#22 列不足・空欄の行は除外し、正しい行だけ取込', /追加 1 件/.test(await txt('status-bar')) && /不正で除外 2 件/.test(await txt('status-bar')) && /検証済み既存を維持 1 件/.test(await txt('status-bar')), `${before} -> ${after} | ${await txt('status-bar')}`);
  ok('#21 検証済みの同梱レコードは未検証データで置換されない', !/999/.test(tbl));
  // #21 JSON master with HTML payload + project JSON with bad values
  fs.writeFileSync(path.join(OUT, 'm.json'), JSON.stringify([{ standard: 'JIS', rating: '5K', nominalSize: '100A', facing: 'FF', od: '<img src=x onerror=window.__xss=1>', pcd: 165, boltCount: 8, boltHoleDia: 19, thickness: 16, verifiedStatus: 'VERIFIED' }]));
  await page.setInputFiles('#flangeCsvInput', path.join(OUT, 'm.json'));
  await page.waitForTimeout(500);
  fs.writeFileSync(path.join(OUT, 'p.json'), JSON.stringify({ v8Recipe: { unit: 'mm', scale: 15, originLoopId: 'L1', flanges: [], bodies: [{ name: '<img src=x onerror=window.__xss=1>', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: '"><img src=x onerror=window.__xss=1>', heightMm: 925, color: '"><img src=x onerror=window.__xss=1>' }] } }));
  await page.setInputFiles('#projectFileInput', path.join(OUT, 'p.json'));
  await page.waitForTimeout(500);
  ok('#21 規格JSON/プロジェクトJSON経由のHTML注入なし', !(await page.evaluate(() => window.__xss)) && (await q('#recipe-bodies-list img')) === 0 && (await q('#flange-master-tbody img')) === 0, await txt('status-bar'));
  fs.writeFileSync(path.join(OUT, 'p2.json'), JSON.stringify({ v8Recipe: { unit: 'mm', scale: 15 } }));
  await page.setInputFiles('#projectFileInput', path.join(OUT, 'p2.json'));
  await page.waitForTimeout(400);
  ok('#21 bodies配列の無いプロジェクトは拒否(画面は壊れない)', dialogs.some((d) => /形式が不正/.test(d)) && /本体|img/.test(await txt('recipe-bodies-list')));
  console.log('DIALOGS', dialogs.map((d) => d.slice(0, 60)));
  ok('外部への通信が0件', ext.length === 0, ext.join(' '));
  await browser.close();
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
