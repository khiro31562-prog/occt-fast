// 画面テスト: 同梱の規格マスターで 3D 生成し、STEP の寸法を出典の値と照合（V8.5〜）。使い方: node e2e_flange_master.js <port>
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
const FLG = (n, id, standard, rating, nominalSize, facing, extra = {}) => Object.assign({ tagNo: String(n), name: 'F' + n, nozzleId: id, standard, rating, nominalSize, facing, zBaseMm: 1025, projectionLengthMm: 150, isAssumed: true }, extra);

function stepInfo(file) {
  const t = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '');
  const pts = new Map(); for (const m of t.matchAll(/#(\d+)\s*=\s*CARTESIAN_POINT\s*\(\s*'[^']*'\s*,\s*\(([^)]*)\)\s*\)/g)) pts.set(m[1], m[2].split(',').map(Number));
  const ax = new Map(); for (const m of t.matchAll(/#(\d+)\s*=\s*AXIS2_PLACEMENT_3D\s*\(\s*'[^']*'\s*,\s*#(\d+)/g)) ax.set(m[1], m[2]);
  const circles = []; for (const m of t.matchAll(/CIRCLE\s*\(\s*'[^']*'\s*,\s*#(\d+)\s*,\s*([0-9.Ee+\-]+)\s*\)/g)) { const p = pts.get(ax.get(m[1])); if (p && p.length === 3) circles.push({ c: p, r: Number(m[2]) }); }
  return circles;
}
const near = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;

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
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 200)); });
  const txt = (id) => page.locator('#' + id).innerText();
  const waitStatus = (re, t = 180000) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('status-bar').textContent), re.source, { timeout: t });
  const manual = async (text) => { await openCards(page); await page.fill('#txtAiReply', text); await page.click('#btnParseManualReply'); };

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  const cnt = await txt('flange-master-count');
  ok('規格マスター件数 304/304', cnt === '304/304件', cnt);
  await page.setInputFiles('#fileInput', path.join(FX, 'test.dxf'));
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });

  // プロンプトの規格一覧
  await page.click('#btnCopyPrompt').catch(() => {});

  // 未登録の規格・呼び径は停止（近い物に置き換えない）
  await manual(recipe({ bodies: [BODY], flanges: [FLG(1, 'N1', 'JIS', '10K', '110A', 'FF'), FLG(2, 'N2', 'ASME', '150#', '22B', 'RF'), FLG(3, 'N3', 'JIS', '30K', '100A', 'RF')] }));
  await page.waitForTimeout(1000);
  const l0 = await txt('recipe-flanges-list');
  ok('未登録（JIS 10K 110A / ASME 150# 22B / JIS 30K 100A）は「規格未登録」と表示', (l0.match(/規格未登録（3D に入れません）/g) || []).length === 3, (l0.match(/規格未登録（3D に入れません）/g) || []).length + '件');

  // JIS 10K 100A RF / JPI 150# 4B RF / ASME 300# "1 1/2B"（表記ゆれ）RF
  await manual(recipe({ bodies: [BODY], flanges: [FLG(1, 'N1', 'JIS', '10K', '100A', 'RF'), FLG(2, 'N2', 'JPI', '150#', '4B', 'RF'), FLG(3, 'N3', 'ASME', '300LB', '1 1/2B', 'RF')] }));
  await page.waitForTimeout(500);
  if (!/3D ができました/.test(await txt('status-bar'))) { await page.click('#btnBuild3D').catch(() => {}); }
  await waitStatus(/3D ができました/);
  const l1 = await txt('recipe-flanges-list');
  ok('3件とも規格一致', (l1.match(/規格一致/g) || []).length === 3, l1.replace(/\s+/g, ' ').slice(0, 200));
  ok('バッジの寸法（外径210/8穴・外径230/8穴・外径155.4/4穴）', /外径210\/8穴/.test(l1) && /外径230\/8穴/.test(l1) && /外径155\.4\/4穴/.test(l1));
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveAssumedStep')]);
  const stepPath = path.join(OUT, 'out5.step'); await download.saveAs(stepPath);
  const circles = stepInfo(stepPath);
  const zs = (r) => [...new Set(circles.filter((c) => near(c.r, r)).map((c) => Math.round(c.c[2] * 100) / 100))].sort((a, b) => a - b);
  const holes = (r, pcd) => circles.filter((c) => near(c.r, r)).map((c) => c.c);
  // 期待値（座面 z = 1025 + 150 = 1075。ツールの自動原点合わせで全体が -100 され、STEP 上は 1075）
  // JIS 10K 100A RF: D=210, t=18(座2を含む), g=151, C=175, 8-19 → 円盤 1057..1073、座 1073..1075
  const zJisOd = zs(105), zJisRf = zs(75.5);
  ok('JIS 10K 100A RF: 外径φ210 の円盤が z=1057〜1073（厚さ t=18 に座 f=2 を含む）', zJisOd.length === 2 && near(zJisOd[0], 1057) && near(zJisOd[1], 1073), JSON.stringify(zJisOd));
  ok('JIS 10K 100A RF: 座φ151 が z=1073〜1075', zJisRf.includes(1075) && zJisRf.includes(1073), JSON.stringify(zJisRf));
  // JPI 150# 4B RF: O=230, Q=22.3(座を含まない), R=157.2, 座2, C=190.5, 8-19 → 円盤 1050.7..1073、座 ..1075
  const zJpiOd = zs(115), zJpiRf = zs(78.6);
  ok('JPI 150# 4B RF: 外径φ230 の円盤が z=1050.7〜1073（厚さ Q=22.3 ＋ 座 2）', zJpiOd.length === 2 && near(zJpiOd[0], 1050.7) && near(zJpiOd[1], 1073), JSON.stringify(zJpiOd));
  ok('JPI 150# 4B RF: 座φ157.2 が z=1073〜1075', zJpiRf.includes(1075) && zJpiRf.includes(1073), JSON.stringify(zJpiRf));
  // ASME 300# 1-1/2B RF: O=6.12in→155.4, T=0.75in→19.1, R=2.88in→73.2, 座1.6, C=4.50in→114.3, 4-0.88in→22.4
  const zAsOd = zs(77.7), zAsRf = zs(36.6);
  ok('ASME 300# 1-1/2B RF: 外径φ155.4 の円盤が z=1054.3〜1073.4（厚さ 19.1 ＋ 座 1.6）', zAsOd.length === 2 && near(zAsOd[0], 1054.3) && near(zAsOd[1], 1073.4), JSON.stringify(zAsOd));
  ok('ASME 300# 1-1/2B RF: 座φ73.2 が z=1073.4〜1075', zAsRf.includes(1075) && zAsRf.includes(1073.4), JSON.stringify(zAsRf));
  // ボルト穴: 個数と中心円径
  const holeCheck = (label, r, pcd, n) => {
    const cs = circles.filter((c) => near(c.r, r));
    const groups = new Map();
    for (const c of cs) { // フランジ中心の推定はできないので、同一 z の円を数える
      const k = Math.round(c.c[2] * 100) / 100; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(c.c);
    }
    const g = [...groups.values()].find((a) => a.length === n);
    if (!g) return ok(label, false, 'z別個数 ' + JSON.stringify([...groups].map(([k, v]) => [k, v.length])));
    const cx = g.reduce((s, p) => s + p[0], 0) / n, cy = g.reduce((s, p) => s + p[1], 0) / n;
    const rr = g.map((p) => Math.hypot(p[0] - cx, p[1] - cy) * 2);
    ok(label, rr.every((d) => near(d, pcd, 0.05)), `穴 ${n}個 / 中心円径 ${rr[0].toFixed(2)}`);
  };
  holeCheck('ASME 300# 1-1/2B: ボルト穴 4-φ22.4 / 中心円径 114.3', 11.2, 114.3, 4);
  // JIS(8-φ19, C=175) と JPI(8-φ19, C=190.5) は穴径が同じなので、中心円径で分ける
  {
    const cs = circles.filter((c) => near(c.r, 9.5) && near(c.c[2], 1073));
    const byX = [...cs].sort((a, b) => a.c[0] - b.c[0]);
    ok('JIS 10K 100A・JPI 150# 4B: φ19 の穴が合計16個', cs.length === 16, String(cs.length));
    // 2つのフランジ中心にクラスタ分け
    const cl = []; for (const c of cs) { let g = cl.find((q) => Math.hypot(q.sx / q.n - c.c[0], q.sy / q.n - c.c[1]) < 200); if (!g) { g = { sx: 0, sy: 0, n: 0, p: [] }; cl.push(g); } g.sx += c.c[0]; g.sy += c.c[1]; g.n++; g.p.push(c.c); }
    const pcds = cl.map((g) => { const cx = g.sx / g.n, cy = g.sy / g.n; const d = g.p.map((p) => Math.hypot(p[0] - cx, p[1] - cy) * 2); return [g.n, Math.round(d[0] * 100) / 100, d.every((x) => near(x, d[0], 0.05))]; }).sort((a, b) => a[1] - b[1]);
    ok('JIS 10K 100A: 8穴・中心円径 175 ／ JPI 150# 4B: 8穴・中心円径 190.5', pcds.length === 2 && pcds[0][0] === 8 && near(pcds[0][1], 175, 0.05) && pcds[0][2] && pcds[1][0] === 8 && near(pcds[1][1], 190.5, 0.05) && pcds[1][2], JSON.stringify(pcds));
  }
  // 規格マスター CSV の書き出し→そのまま取り込み（全件置換・除外なし）
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.evaluate(() => document.getElementById('btnExportFlangeCsv').click())]);
  const csvPath = path.join(OUT, 'master85.csv'); await dl2.saveAs(csvPath);
  const csvText = fs.readFileSync(csvPath, 'utf8');
  ok('CSV に thicknessIncludesRf 列がある・305行', /thicknessIncludesRf/.test(csvText.split('\r\n')[0]) && csvText.trim().split('\r\n').length === 305, String(csvText.trim().split('\r\n').length));
  await page.setInputFiles('#flangeCsvInput', csvPath);
  await page.waitForFunction(() => /規格マスター取込/.test(document.getElementById('status-bar').textContent), null, { timeout: 15000 });
  const st = await txt('status-bar');
  ok('CSV 再取込（同じ内容）: 変更なし 304 件・置換 0 件・除外なし', /追加 0 件 \/ 置換 0 件 \/ 変更なし 304 件/.test(st) && !/除外/.test(st) && !/未確認/.test(st), st.slice(0, 80));
  ok('同じ内容の再取込では「取込データ」の印が付かない', !/取込データ/.test(await txt('recipe-flanges-list')));
  ok('再取込後も 304/304件', (await txt('flange-master-count')) === '304/304件');
  console.log('DIALOGS', dialogs.length, dialogs.map((d) => d.slice(0, 80)));
  ok('外部への通信が0件', ext.length === 0, ext.join(' '));
  await browser.close();
  process.exit(results.some((r) => r[0] === 'FAIL') ? 1 : 0);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
