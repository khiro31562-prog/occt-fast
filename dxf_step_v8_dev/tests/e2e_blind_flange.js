// 画面テスト: 閉止フランジ（BF）の厚さの扱い（V8.6〜。V8.8 で JIS 20K を登録）。使い方: node e2e_blind_flange.js <port>
//   - 規格マスターに閉止フランジ厚さがある規格は、その値で閉止板を作る
//   - 無い規格は、フランジ厚さで仮に作って「仮定」と表示し、確定 STEP を止める
//   - 利用者が規格票の値を入力すれば、その値で作り直して確定 STEP を出せる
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
const FLG = (n, id, standard, rating, nominalSize, facing, extra = {}) => Object.assign({ tagNo: String(n), name: 'F' + n, nozzleId: id, standard, rating, nominalSize, facing, zBaseMm: 1025, projectionLengthMm: 150, isAssumed: false, hasBlindFlange: true }, extra);

function stepCircles(file) {
  const t = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '');
  const pts = new Map(); for (const m of t.matchAll(/#(\d+)\s*=\s*CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(([^)]*)\)\s*\)/g)) pts.set(m[1], m[2].split(',').map(Number));
  const ax = new Map(); for (const m of t.matchAll(/#(\d+)\s*=\s*AXIS2_PLACEMENT_3D\s*\(\s*'[^']*'\s*,\s*#(\d+)/g)) ax.set(m[1], m[2]);
  const circles = []; for (const m of t.matchAll(/CIRCLE\s*\(\s*'[^']*'\s*,\s*#(\d+)\s*,\s*([0-9.Ee+\-]+)\s*\)/g)) { const p = pts.get(ax.get(m[1])); if (p && p.length === 3) circles.push({ c: p, r: Number(m[2]) }); }
  return circles;
}
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;
const sameList = (a, b) => a.length === b.length && a.every((v, i) => near(v, b[i]));

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ acceptDownloads: true });
  const ext = [];
  await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { ext.push(r.request().url()); r.abort(); });
  await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'fake', clipboardAvailable: true } }));
  await ctx.route('**/api/clipboard', (r) => r.fulfill({ json: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } }));
  const page = await ctx.newPage();
  const dialogs = [];
  page.on('dialog', async (d) => { dialogs.push(d.type() + ': ' + d.message()); await d.accept(); });
  await installUi(page, dialogs);
  page.on('pageerror', (e) => { console.log('PAGEERROR', e.message); results.push(['FAIL', 'pageerror', e.message]); });
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  const txt = (id) => page.locator('#' + id).innerText();
  const manual = async (text) => { await openCards(page); await page.fill('#txtAiReply', text); await page.click('#btnParseManualReply'); };
  const built = () => page.waitForFunction(() => !document.getElementById('btnSaveAssumedStep').disabled, null, { timeout: 180000 });
  const build = async () => { await page.waitForTimeout(500); if (await page.locator('#btnSaveAssumedStep').isDisabled()) { await page.click('#btnBuild3D').catch(() => {}); } await built(); };
  const rebuild = async () => { await page.click('#btnBuild3D'); await built(); };
  const setVal = async (sel, v) => { await page.locator(sel).fill(String(v)); await page.locator(sel).dispatchEvent('change'); };
  const saveStep = async (btn, name) => { const [d] = await Promise.all([page.waitForEvent('download'), page.click(btn)]); const p = path.join(OUT, name); await d.saveAs(p); return { file: d.suggestedFilename(), circles: stepCircles(p) }; };
  const zs = (circles, r) => [...new Set(circles.filter((c) => near(c.r, r)).map((c) => Math.round(c.c[2] * 100) / 100))].sort((a, b) => a - b);
  const rows = async () => (await page.locator('#recipe-flanges-list .item-row').allInnerTexts()).map((s) => s.replace(/\s+/g, ' '));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.setInputFiles('#fileInput', path.join(FX, 'test.dxf'));
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });

  // ---- 1. 閉止厚さが登録済み（JIS 16K・ASME 150#）と未登録（JIS 10K）を混ぜる
  await manual(recipe({ bodies: [BODY], flanges: [FLG(1, 'N1', 'JIS', '16K', '100A', 'RF'), FLG(2, 'N2', 'JIS', '10K', '100A', 'RF'), FLG(3, 'N3', 'ASME', '150#', '4B', 'RF')] }));
  await build();
  let r = await rows();
  ok('JIS 16K 100A: 規格マスターの閉止厚さ t22 を表示', /閉止板 t22(?!\.)/.test(r[0]) && !/未登録/.test(r[0]), r[0].slice(0, 120));
  ok('JIS 10K 100A: 閉止厚さ未登録 → t18 で仮定・確定STEP不可と表示', /閉止板 厚さ未登録→t18で仮定 \(確定STEP不可\)/.test(r[1]), r[1].slice(0, 140));
  ok('ASME 150# 4B: 規格マスターの閉止厚さ t22.4 を表示', /閉止板 t22\.4/.test(r[2]), r[2].slice(0, 120));
  ok('入力欄は未登録のフランジだけに出る', (await page.locator('[data-f-bt]').count()) === 1 && (await page.locator('[data-f-bt="1"]').count()) === 1);
  ok('未登録の行は仮定の色分け（assumed）', /assumed/.test(await page.locator('#recipe-flanges-list .item-row').nth(1).getAttribute('class')) && /confirmed/.test(await page.locator('#recipe-flanges-list .item-row').nth(0).getAttribute('class')));
  ok('未解決（閉止厚さ未登録）があるあいだは「見比べて確認した」にチェックできない', await page.locator('#chkHumanApproved').isDisabled());
  ok('確定STEPは無効', await page.locator('#btnSaveVerifiedStep').isDisabled());
  ok('チェック表の ② が × で、該当の行へ移動できる', /ng/.test(await page.locator('#gate-row-master').getAttribute('class')) && await page.locator('#gateJumpMaster').isVisible());
  const note1 = await txt('pinned-gate-note');
  ok('理由の表示（閉止フランジの厚さが規格マスターに無い 1 件）', /確定 STEP は出せません/.test(note1) && /閉止フランジの厚さが規格マスターに無いフランジが 1 件/.test(note1), note1.slice(0, 80));
  const log1 = await page.evaluate(() => document.getElementById('cad-log').textContent);
  ok('3D 生成ログに仮定の警告', /閉止フランジの厚さが規格マスター未登録のため、フランジ厚さ t=18 で仮に作成/.test(log1), log1.slice(-120).replace(/\s+/g, ' '));
  const s1 = await saveStep('#btnSaveAssumedStep', 'bf1.step');
  ok('確認/仮定 STEP は保存できる（ファイル名 ASSUMED）', /ASSUMED/.test(s1.file), s1.file);
  // 座面 z = 1025 + 150 = 1175。自動原点合わせで -100 → 1075
  // JIS 16K 100A RF: D=225, t=22(座2を含む), 閉止 22 → 円盤 1053..1073 / 座 ..1075 / 閉止側の座 ..1077 / 閉止円盤 1077..1097
  ok('JIS 16K 100A RF+BF: 外径φ225 の面が z=1053, 1073, 1077, 1097', sameList(zs(s1.circles, 112.5), [1053, 1073, 1077, 1097]), JSON.stringify(zs(s1.circles, 112.5)));
  ok('JIS 16K 100A RF+BF: 座φ160 が z=1073〜1077（相手側と閉止側の座が向かい合う）', zs(s1.circles, 80).includes(1073) && zs(s1.circles, 80).includes(1077) && Math.max(...zs(s1.circles, 80)) === 1077, JSON.stringify(zs(s1.circles, 80)));
  // JIS 10K 100A RF（仮定）: D=210, t=18, 閉止は t=18 で仮 → 1057, 1073, 1077, 1093
  ok('JIS 10K 100A RF+BF（仮定）: 外径φ210 の面が z=1057, 1073, 1077, 1093', sameList(zs(s1.circles, 105), [1057, 1073, 1077, 1093]), JSON.stringify(zs(s1.circles, 105)));
  // ASME 150# 4B RF: O=9.00in→228.6, T=0.88in→22.4(座を含まない), 座1.6 → 円盤 1051..1073.4 / 閉止側の座 1075..1076.6 / 閉止円盤 1076.6..1099
  ok('ASME 150# 4B RF+BF: 外径φ228.6 の面が z=1051, 1073.4, 1076.6, 1099', sameList(zs(s1.circles, 114.3), [1051, 1073.4, 1076.6, 1099]), JSON.stringify(zs(s1.circles, 114.3)));
  const holeTop = Math.max(...s1.circles.filter((c) => near(c.r, 9.5)).map((c) => c.c[2]));
  ok('ボルト穴φ19 が閉止板の上面まで貫通（JIS 10K: z=1093）', near(holeTop, 1093), String(holeTop));

  // ---- 2. 利用者が規格票の値を入力 → その値で作り直し、確定 STEP が出せる
  await setVal('[data-f-bt="1"]', 24);
  ok('入力直後は作り直しが必要（STEP保存は無効）', await page.locator('#btnSaveAssumedStep').isDisabled());
  r = await rows();
  ok('入力値の表示（閉止板 t24 (入力値)）', /閉止板 t24 \(入力値\)/.test(r[1]) && !/未登録/.test(r[1]), r[1].slice(0, 120));
  await rebuild();
  ok('確認前は確定STEP無効', await page.locator('#btnSaveVerifiedStep').isDisabled());
  await page.check('#chkHumanApproved');
  ok('目視確認チェック後は確定STEPが有効', !(await page.locator('#btnSaveVerifiedStep').isDisabled()), (await txt('pinned-gate-note')).slice(0, 60));
  const s2 = await saveStep('#btnSaveVerifiedStep', 'bf2.step');
  ok('確定 STEP のファイル名 VERIFIED', /VERIFIED/.test(s2.file), s2.file);
  ok('JIS 10K 100A RF+BF（入力値 24）: 外径φ210 の面が z=1057, 1073, 1077, 1099', sameList(zs(s2.circles, 105), [1057, 1073, 1077, 1099]), JSON.stringify(zs(s2.circles, 105)));

  // 座の高さ以下の値は受け付けない（JIS は厚さに座 f=2 を含む）
  await setVal('[data-f-bt="1"]', 2);
  r = await rows();
  ok('座の高さ以下の入力（2）は採用せず、未登録の扱いに戻る', /厚さ未登録→t18で仮定/.test(r[1]), r[1].slice(0, 140));
  await setVal('[data-f-bt="1"]', 24);

  // ---- 3. プロジェクト保存 → 読込で入力値が残る
  const [pd] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('btnSaveProject').click())]);
  const pjPath = path.join(OUT, 'bf_project.json'); await pd.saveAs(pjPath);
  const pj = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
  ok('プロジェクト JSON に入力値が保存される', pj.v8Recipe && pj.v8Recipe.flanges[1].blindThicknessMm === 24 && pj.v8Recipe.flanges[1].hasBlindFlange === true, JSON.stringify(pj.v8Recipe && pj.v8Recipe.flanges[1].blindThicknessMm));
  await setVal('[data-f-bt="1"]', '');
  ok('入力を消すと未登録の扱いに戻る', /厚さ未登録/.test((await rows())[1]));
  await page.setInputFiles('#projectFileInput', pjPath);
  await page.waitForTimeout(1000);
  ok('プロジェクト読込で入力値 24 が復元される', (await page.locator('[data-f-bt="1"]').inputValue()) === '24' && /閉止板 t24 \(入力値\)/.test((await rows())[1]), (await rows())[1].slice(0, 120));

  // ---- 4. 閉止板のチェックを外す → 閉止板なし・確定 STEP 可
  await setVal('[data-f-bt="1"]', '');
  await page.uncheck('[data-f-bf="1"]');
  r = await rows();
  ok('閉止板を外すと、閉止板の表示と入力欄が消える', !/閉止板 (t|厚さ)/.test(r[1]) && (await page.locator('[data-f-bt]').count()) === 0, r[1].slice(0, 120));
  await rebuild();
  await page.check('#chkHumanApproved');
  ok('閉止板なしなら確定STEPが有効', !(await page.locator('#btnSaveVerifiedStep').isDisabled()));
  const s3 = await saveStep('#btnSaveVerifiedStep', 'bf3.step');
  ok('JIS 10K 100A RF（閉止板なし）: 外径φ210 の面が z=1057, 1073 だけ', sameList(zs(s3.circles, 105), [1057, 1073]), JSON.stringify(zs(s3.circles, 105)));

  // ---- 5. 全面座 (FF) の閉止板・規格マスターへ閉止厚さを CSV で登録
  //      JIS 20K 600A はフランジ厚さ t=54 に対し閉止厚さ 56（登録値がフランジ厚さと異なる唯一の行）
  await manual(recipe({ bodies: [BODY], flanges: [FLG(1, 'N1', 'JIS', '5K', '100A', 'FF'), FLG(2, 'N2', 'JIS', '10K', '100A', 'RF'), FLG(3, 'N3', 'JIS', '20K', '600A', 'RF')] }));
  await build();
  r = await rows();
  ok('JIS 5K 100A FF: 閉止板 t16 ／ JIS 10K 100A RF: 未登録', /閉止板 t16/.test(r[0]) && /厚さ未登録→t18で仮定/.test(r[1]), r.map((x) => x.slice(0, 90)).join(' | '));
  ok('JIS 20K 600A RF: 規格マスターの閉止厚さ t56 を表示（フランジ厚さ 54 とは別の値）', /閉止板 t56/.test(r[2]) && !/未登録/.test(r[2]), r[2].slice(0, 120));
  const s4 = await saveStep('#btnSaveAssumedStep', 'bf4.step');
  // JIS 5K 100A FF: D=200, t=16 → 円盤 1059..1075、閉止円盤 1075..1091（座なし・密着）
  const z5 = zs(s4.circles, 100);
  ok('JIS 5K 100A FF+BF: 外径φ200 が z=1059〜1091（フランジ 16 + 閉止板 16）', near(z5[0], 1059) && near(z5[z5.length - 1], 1091), JSON.stringify(z5));
  // JIS 20K 600A RF: D=845, t=54(座 f=3 を含む) → 円盤 z=1021..1072（取付面 1075 の手前 3 が座）、閉止フランジは全厚 56 → 円盤 1078..1131
  const z20 = zs(s4.circles, 422.5);
  ok('JIS 20K 600A RF+BF: 外径φ845 の面の間隔がフランジ 51・座 3+3・閉止板 53（全厚 56）', z20.length === 4 && near(z20[1] - z20[0], 51) && near(z20[2] - z20[1], 6) && near(z20[3] - z20[2], 53), JSON.stringify(z20));
  // 規格マスターに JIS 10K 100A RF の閉止厚さを CSV で登録（値はテスト用の仮の数字。出典欄つき）
  const [dl] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('btnExportFlangeCsv').click())]);
  const csvPath = path.join(OUT, 'master86.csv'); await dl.saveAs(csvPath);
  const lines = fs.readFileSync(csvPath, 'utf8').replace(/^\uFEFF/, '').trim().split('\r\n');
  const head = lines[0].split(',');
  ok('CSV に blindThickness・blindSourceRef 列がある・305行', head.includes('blindThickness') && head.includes('blindSourceRef') && lines.length === 305, String(lines.length));
  const iBt = head.indexOf('blindThickness'), iBs = head.indexOf('blindSourceRef');
  const target = lines.find((l) => l.startsWith('JIS,JIS B 2220,2012,10K,100A,RF,'));
  // sourceRef にカンマを含まない前提で末尾側から位置を決める（列: …,sourceRef,blindThickness,blindSourceRef,verifiedStatus）
  const cells = target.split(',');
  ok('書き出した CSV では JIS 10K 100A RF の閉止厚さが空欄', cells[cells.length - 3] === '' && cells[cells.length - 2] === '' && iBt === head.length - 3 && iBs === head.length - 2, cells.slice(-3).join('|'));
  cells[cells.length - 3] = '30'; cells[cells.length - 2] = 'テスト用の仮の値（規格票ではない）';
  const csv2 = path.join(OUT, 'master86_edit.csv'); fs.writeFileSync(csv2, '\uFEFF' + [lines[0], cells.join(',')].join('\r\n'));
  await page.setInputFiles('#flangeCsvInput', csv2);
  await page.waitForFunction(() => /規格マスター取込/.test(document.getElementById('status-bar').textContent), null, { timeout: 15000 });
  r = await rows();
  ok('CSV で登録すると、規格マスターの値（閉止板 t30）になり入力欄が消える', /閉止板 t30/.test(r[1]) && !/未登録/.test(r[1]) && (await page.locator('[data-f-bt]').count()) === 0, r[1].slice(0, 120));
  ok('確認済の表の値が変わる取込は、差を見せて確認を求める', dialogs.some((d) => /規格の表の寸法が 1 件 変わります/.test(d) && /閉止板の厚さ: なし → 30/.test(d)), dialogs.slice(-2).join(' || ').slice(0, 200));
  ok('取り込んだ値で作るフランジには「取込データ」の印が付く', /取込データ/.test(r[1]) && !/取込データ/.test(r[0]), r[1].slice(0, 160));
  if (await page.locator('#btnSaveAssumedStep').isDisabled()) await rebuild();
  await page.check('#chkHumanApproved');
  ok('登録後は確定STEPが有効', !(await page.locator('#btnSaveVerifiedStep').isDisabled()), (await txt('pinned-gate-note')).slice(0, 60));

  console.log('DIALOGS', dialogs.length, dialogs.map((d) => d.slice(0, 80)));
  ok('外部への通信が0件', ext.length === 0, ext.join(' '));
  await browser.close();
  process.exit(results.some((x) => x[0] === 'FAIL') ? 1 : 0);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
