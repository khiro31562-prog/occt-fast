// 画面テスト: 同梱の練習用サンプルと取扱説明書（V8.11）。使い方: node e2e_sample_manual.js <port> [対象フォルダ]
// 取扱説明書「4. 練習」の手順 1〜7 のとおりに操作して、説明書に書いた表示・数値になることを確かめる。
// 説明書（manual.html）に書いてある文言・数値と、画面に実際に出たものを突き合わせる（どちらかがずれたら FAIL）。
const { chromium } = require('playwright');
const { installUi } = require('./_ui_helper.js');
const fs = require('fs');
const path = require('path');
const PORT = process.argv[2] || '8773';
const APP = path.resolve(process.argv[3] || path.join(__dirname, '..', '..', 'dxf_step_v8'));
const SAMPLE = path.join(APP, 'sample');
let failed = 0;
const ok = (name, cond, extra = '') => { if (!cond) failed++; console.log(cond ? 'PASS' : 'FAIL', name, extra); };
const one = (s) => String(s || '').replace(/\s+/g, ' ').trim();

(async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  const ext = []; let copied = '';
  // Windows のクリップボードは無いので差し替える。clip を入れ替えると「AI の回答をコピーした」ことになる。
  let clip = { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' };
  await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { ext.push(r.request().url()); r.abort(); });
  await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, server: 'dxf_step_v8', python: 'fake', clipboardAvailable: true } }));
  await ctx.route('**/api/clipboard', (r) => {
    if (r.request().method() === 'POST') { try { copied = JSON.parse(r.request().postData() || '{}').text || ''; } catch (_) {} return r.fulfill({ json: { ok: true } }); }
    return r.fulfill({ json: clip });
  });
  const page = await ctx.newPage();
  const errors = [];
  const nativeDialogs = [];
  page.on('dialog', (d) => { nativeDialogs.push(d.message()); d.accept(); });
  const notices = await installUi(page, []);
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  const txt = async (id) => one(await page.locator('#' + id).innerText());
  const strip = () => page.evaluate(() => [...document.querySelectorAll('#step-strip .st')].map((e) => (e.classList.contains('done') ? 'done' : e.classList.contains('now') ? 'now' : '-')).join(' '));
  const collapsed = (id) => page.evaluate((c) => document.getElementById(c).classList.contains('collapsed'), id);
  const layoutOn = (id) => page.evaluate((b) => document.getElementById(b).classList.contains('active-mode'), id);
  const openCard = (id) => page.evaluate((cid) => { const c = document.getElementById(cid); if (c.classList.contains('collapsed')) c.querySelector(':scope > h3').click(); }, id);
  const gate = async (n) => one(await page.locator('#gate-row-' + n).innerText());
  const waitBuilt = async () => {
    await page.waitForFunction(() => /生成中/.test(document.getElementById('next-action-banner').textContent), null, { timeout: 15000 }).catch(() => {});
    await page.waitForFunction(() => !/生成中/.test(document.getElementById('next-action-banner').textContent) &&
      /完成|そろいました|作れませんでした/.test(document.getElementById('next-action-banner').textContent), null, { timeout: 180000 });
    await page.waitForTimeout(800);
  };

  // ===== 取扱説明書そのもの
  const res = await page.request.get(`http://127.0.0.1:${PORT}/manual.html`);
  const man = res.ok() ? await res.text() : '';
  const manText = one(man.replace(/<img[^>]*>/g, ' ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  const inManual = (s) => manText.includes(one(s));
  ok('manual.html が配信される', res.ok() && /取扱説明書/.test(man), String(res.status()));
  ok('説明書は 1 ファイルで完結（外部の画像・スクリプトを参照しない）', !/<script/i.test(man) && !/(src|href)="https?:/i.test(man) && !/src="(?!data:)/.test(man));
  ok('説明書に置き換え残りが無い', !/\{\{/.test(man));
  const worker = fs.readFileSync(path.join(APP, 'dxf_worker.js'), 'utf8');
  const ver = (worker.match(/APP_VERSION = "V(\d+\.\d+)\./) || [])[1];
  ok('説明書の版がツールの版と同じ', man.includes('対象: V' + ver), 'V' + ver);
  ok('説明書に古い画面の呼び名が残っていない', !/詳細・管理|ID付PNG|PJ JSON|プロンプトコピー|はじめに\.txt/.test(manText));
  ok('説明書が README.txt（はじめに）を案内している', inManual('README.txt（はじめに）') && fs.existsSync(path.join(APP, 'README.txt')));

  // ===== 起動直後の画面（3 章）
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForTimeout(1200);
  const head = one(await page.locator('header').innerText());
  ok('起動直後: 上の段に説明書どおりのボタンがある', ['DXF を開く', '作業を保存', '作業を開く', '自動受信 ON', '2Dのみ', '2D+3D', '3Dのみ', '文字: 標準', '設定・記録', '？ 使い方'].every((s) => head.includes(s)), head.slice(0, 120));
  ok('起動直後: 進みぐあいは 1 がいまの段階', (await strip()) === 'now - - - -', await strip());
  ok('起動直後: 表示は「2Dのみ」', await layoutOn('btnLayout2D'));
  ok('起動直後: 進みぐあいの 5 つの名前が説明書と同じ', one(await page.locator('#step-strip').innerText()) === '1 図面を開く 2 AIに渡す 3 回答を受取 4 確認・3D 5 保存' && inManual('2 AIに渡す') && inManual('3 回答を受取'), one(await page.locator('#step-strip').innerText()));
  const [pop] = await Promise.all([ctx.waitForEvent('page'), page.click('#btnManual')]);
  await pop.waitForLoadState('load');
  ok('「？ 使い方」で説明書が別のタブに開く', /manual\.html$/.test(pop.url()) && /取扱説明書/.test(await pop.title()), pop.url());
  const man1 = await pop.evaluate(() => ({
    imgs: [...document.images].map((i) => i.complete && i.naturalWidth > 0),
    badLinks: [...document.querySelectorAll('a[href^="#"]')].filter((a) => !document.getElementById(a.getAttribute('href').slice(1))).map((a) => a.getAttribute('href')),
    h2: document.querySelectorAll('h2').length,
    over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  ok('説明書の画面写真がすべて表示される', man1.imgs.length >= 30 && man1.imgs.every(Boolean), `${man1.imgs.filter(Boolean).length}/${man1.imgs.length}`);
  ok('説明書の章は「全体の流れ」と 1〜12、章へのリンクはすべてつながる', man1.h2 === 13 && man1.badLinks.length === 0, `h2=${man1.h2} ${man1.badLinks.join(' ')}`);
  ok('説明書は 1366 幅で横にはみ出さない', man1.over <= 0, String(man1.over));
  await pop.setViewportSize({ width: 420, height: 800 }); await pop.waitForTimeout(300);
  const over2 = await pop.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    return { over: document.documentElement.scrollWidth - vw, wide: [...document.querySelectorAll('img, table')].filter((e) => e.getBoundingClientRect().right > vw + 1).length };
  });
  ok('説明書は狭い幅（420）でも図・表がはみ出さない', over2.over <= 0 && over2.wide === 0, JSON.stringify(over2));
  await pop.close();

  // ===== 練習 1: 図面を開く（「練習用の図面で試す」）
  await page.click('#btnTrySample');
  await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout: 60000 });
  await page.waitForTimeout(900);
  const badge = await txt('dxf-struct-badge');
  ok('練習1: 「練習用の図面で試す」で L:7 / N:4 / T:1', badge === 'L:7 / N:4 / T:1' && inManual('「L:7 / N:4 / T:1」'), badge);
  const note = await txt('dxf-struct-note');
  ok('練習1: 「見つけたもの」「外しているもの」が出て、レイヤー「図枠」を自動で外す', /見つけたもの/.test(note) && /外しているもの/.test(note) && /図枠/.test(note) && /戻す/.test(note), note.slice(0, 90));
  ok('練習1: 進みぐあいは 1 が済み、2 がいまの段階', (await strip()) === 'done now - - -', await strip());
  const labels = await page.evaluate(() => [...document.querySelectorAll('g.auto-badge')].filter((g) => g.getBoundingClientRect().width > 0).map((g) => g.textContent.trim()));
  ok('練習1: 2D 画面に L1・L2・N1(8穴)・T1 の番号が出る（L3〜L7 は最初は出ない）', ['L1', 'L2', 'N1(8穴)', 'N2(8穴)', 'N3(4穴)', 'N4', 'T1'].every((s) => labels.includes(s)) && !labels.includes('L3'), labels.join(' '));
  ok('練習1: 「文字」のチェックは入っている', await page.isChecked('#chkShowText'));

  // ===== 練習 2: 番号をクリックする
  await page.locator('g.auto-badge[data-autoid="N1"]').first().click({ force: true });
  await page.waitForTimeout(500);
  const popTxt = one(await page.locator('#popTitle').innerText()) + ' | ' + one(await page.locator('#popBody').innerText()) + ' | ' + one(await page.locator('#popActions').innerText());
  ok('練習2: N1 をクリックすると 図面径 Φ210・近くの文字 A・「全体表示へ戻る」が出る', /N1/.test(popTxt) && /Φ210/.test(popTxt) && /近傍文字: A/.test(popTxt) && /全体表示へ戻る/.test(popTxt), popTxt);
  await page.click('#popFitAll'); await page.waitForTimeout(300);

  // ===== 練習 3: AI に渡すものを作る
  await page.click('#btnCopyV8Prompt'); await page.waitForTimeout(700);
  const b1 = one(await page.locator('#btnCopyV8Prompt').innerText());
  ok('練習3: ① を押すとボタンに ✓ が付き「コピー完了」と出る', /✓/.test(b1) && /コピー完了/.test(await txt('card-step1')), b1);
  ok('練習3: ① のあと、進みぐあいは 3 がいまの段階', (await strip()) === 'done done now - -', await strip());
  ok('練習3: 指示文に表題欄の文字（外したレイヤー）が入らない', copied.length > 1000 && !/SAMPLE-001|架空タンク製作所/.test(copied), `${copied.length}文字`);
  ok('練習3: 指示文にノズル表の中身と寸法 3000・1500・1200 が入る', /JIS 10K FF/.test(copied) && /マンホール/.test(copied) && ['3000', '1500', '1200'].every((v) => copied.includes(v)));
  const exId = (copied.match(/X[0-9a-f]{6}-[0-9a-f]{8}/) || [])[0] || '';
  ok('練習3: 指示文に照合番号が入っていて、説明書の例と同じ', !!exId && inManual(exId), exId);
  ok('練習3: 図の範囲の選び方は「図面全体（表を含む）」「いま見えている範囲だけ」', /図面全体（表を含む）/.test(await txt('selPngScope')) && /いま見えている範囲だけ/.test(await txt('selPngScope')) && inManual('いま見えている範囲だけ'));
  const [png] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownloadPng')]);
  ok('練習3: ② の図のファイル名は V8_drawing_照合番号.png（DXF の名前は入らない）', png.suggestedFilename() === `V8_drawing_${exId}.png` && inManual(`V8_drawing_${exId}.png`), png.suggestedFilename());
  await page.waitForTimeout(300);
  ok('練習3: ② を押すとボタンに ✓ が付く', /✓/.test(await page.locator('#btnDownloadPng').innerText()));
  await page.evaluate(() => { window.__dlgAuto = false; });
  await page.click('#btnPreviewHandoff');
  await page.waitForFunction(() => document.getElementById('appDialog').open, null, { timeout: 15000 });
  const pv = one(await page.locator('#dlgTitle').innerText()) + ' | ' + one(await page.locator('#dlgBody').innerText());
  ok('練習3: 「AI に渡す内容を確かめる…」で、渡るレイヤー・渡らないレイヤー（図枠）・文字・指示文・図が見られる',
    /AI に渡す内容/.test(pv) && /表示にしているレイヤー（渡る）/.test(pv) && /外しているレイヤー（渡らない）[^①]*図枠/.test(pv) && /① 図面の文字/.test(pv) && /② 指示文の全文/.test(pv) && /③ 番号付きの図/.test(pv) && !/SAMPLE-001|架空タンク製作所/.test(pv), pv.slice(0, 110));
  await page.click('#dlgOk');
  await page.evaluate(() => { window.__dlgAuto = true; });

  // ===== 練習 4: AI の回答を受け取る（見本をコピー → 自動受信）
  const ans = fs.readFileSync(path.join(SAMPLE, 'sample_ai_answer.txt'), 'utf8');
  ok('練習4: 見本の 1 行目が、いまの画面の呼び名（「2. AI の回答を受け取る」）になっている', ans.split('\n')[0].includes('「2. AI の回答を受け取る」') && /2\. AI の回答を受け取る/.test(await page.locator('#card-step2 > h3').innerText()));
  ok('練習4: 見本には照合番号を入れていない', !/extractionId/.test(ans));
  ok('練習4: カード 2 に「自動受信 ON」と「すぐ 3D を作る」のチェック（最初から入っている）がある', /自動受信 ON/.test(await txt('clip-watcher-note')) && await page.isChecked('#chkAutoBuildOnReceive'));
  clip = { ok: true, hash: 'hSampleAnswer', isRecipeCandidate: true, text: ans };   // メモ帳で全部選んでコピーした
  await waitBuilt();
  ok('練習4: 自動受信が ON なら、コピーしただけで読み込まれる', /自動で受け取りました/.test(await txt('ai-parse-status')) && /本体など:4 \/ フランジ:3/.test(await txt('ai-parse-status')), (await txt('ai-parse-status')).slice(0, 70));

  // ===== 練習 5: 3D ができる
  ok('練習5: 表示が自動で「2D+3D」に切り替わる', await layoutOn('btnLayoutSplit'));
  ok('練習5: カード 1・2 がたたまれ、カード 3 が開く', (await collapsed('card-step1')) && (await collapsed('card-step2')) && !(await collapsed('card-step3')));
  const bn = one(await page.evaluate(() => document.getElementById('next-action-banner').textContent));
  ok('練習5: 案内は「3D 完成。「確認用 STEP」は保存できます…」', bn.startsWith('3D 完成。「確認用 STEP」は保存できます') && inManual('3D 完成。「確認用 STEP」は保存できます'), bn);
  ok('練習5: 進みぐあいは 4 まで済み、5 がいまの段階', (await strip()) === 'done done done done now', await strip());
  const dims = await txt('dims-readout-box');
  ok('練習5: 「3,000 × 1,500 × 1,450 mm | 部品: 7 | 仮定モデル: 6件」（説明書と同じ）', dims.includes('3,000 × 1,500 × 1,450 mm | 部品: 7 | 仮定モデル: 6件') && inManual('「3,000 × 1,500 × 1,450 mm | 部品: 7 | 仮定モデル: 6件」'), dims);
  ok('練習5: 条件の一覧は ①② が ✓、③ が ×「「仮定」のままの部品が 6 件あります」', /^✓.*①/.test(await gate('built')) && /^✓.*②/.test(await gate('master')) && /^×.*「仮定」のままの部品が 6 件あります/.test(await gate('assumed')) && inManual('「仮定」のままの部品が 6 件あります'), `${await gate('built')} / ${await gate('master')} / ${await gate('assumed')}`);
  ok('練習5: ④ はまだチェックできない', await page.isDisabled('#chkHumanApproved'));
  ok('練習5: 確認用 STEP は保存でき、確定 STEP はまだ保存できない', !(await page.isDisabled('#btnSaveAssumedStep')) && await page.isDisabled('#btnSaveVerifiedStep'));
  await openCard('card-step2');
  await page.click('#btnParseManualReply'); await page.waitForTimeout(400);
  ok('練習4: もう一度「貼り付けた回答を読み込む」を押すと「読み込み済み」（内容は変わらない）', /読み込み済み/.test(await txt('ai-parse-status')) && nativeDialogs.length === 0 && /仮定モデル: 6件/.test(await txt('dims-readout-box')), (await txt('ai-parse-status')).slice(0, 60));

  // ===== 練習 6: 内容を確認する
  const ass = await txt('recipe-assumptions-box');
  const unk = await txt('recipe-unknowns-box');
  const cnt = (s) => (s.match(/・/g) || []).length;
  ok('練習6: オレンジの枠「仮定」に 3 件と「この説明は残ります」', /仮定（図面に書かれていないため、AI が仮に決めたこと）/.test(ass) && cnt(ass.replace(/A・B・C/g, 'ABC')) === 3 && /この説明は残ります/.test(ass), ass.slice(0, 60));
  ok('練習6: 黄色の枠「AI が読み取れなかったことと、このツールからの注意」に 2 件。2 つ目は照合番号が無いという注意', /AI が読み取れなかったことと、このツールからの注意/.test(unk) && cnt(unk.replace(/有無・形状|図面・番号付け/g, '')) === 2 && /AI の回答に照合番号 \(extractionId\) がありません。/.test(unk) && inManual('AI の回答に照合番号 (extractionId) がありません。'), unk.slice(0, 80));
  ok('練習6: ④ の「注意書き 5 件」は 3 件 + 2 件', /注意書き 5 件/.test(await gate('human')) && inManual('注意書き 5 件'), (await gate('human')).slice(0, 80));
  ok('練習6: 縮尺根拠が出る', /縮尺根拠: 平面図の寸法 3000 ÷ L1 の幅 3000 = 1.0/.test(await txt('scale-basis-box')));
  const bodies = await txt('recipe-bodies-list');
  ok('練習6: 本体・脚・マンホールなど 4 件（本体は確定、ほか 3 件は仮定モデル）', (bodies.match(/仮定モデル/g) || []).length === 3 && /輪郭 L1/.test(bodies) && /円筒 Φ500 \(N4\)/.test(bodies), bodies.slice(0, 80));
  const fl = await txt('recipe-flanges-list');
  ok('練習6: フランジ 3 本とも「規格一致」で、図面の円とも一致', (fl.match(/規格一致/g) || []).length === 3 && !/未登録/.test(fl) && /図面の円 N1: Φ210 → 外径と一致 \/ 穴 8 個 一致/.test(fl) && inManual('図面の円 N1: Φ210 → 外径と一致 / 穴 8 個 一致'), fl.slice(0, 80));

  // ===== 練習 7: 仮定を確定にして、確定 STEP を保存する
  // a. 「仮定をまとめて確定…」→ 確認の窓 → 「確かめたので 6 件を確定にする」
  await page.evaluate(() => { window.__dlgAuto = false; });
  await page.click('#btnBatchConfirmAssumed');
  await page.waitForFunction(() => document.getElementById('appDialog').open, null, { timeout: 15000 });
  const dl1 = { title: one(await page.locator('#dlgTitle').innerText()), okBtn: one(await page.locator('#dlgOk').innerText()), cancel: one(await page.locator('#dlgCancel').innerText()), rows: await page.locator('#dlgBody table tr').count() };
  ok('練習7a: 確認の窓に 6 件の一覧と「やめる」「確かめたので 6 件を確定にする」', /「仮定」の部品 6 件を「確定」にします/.test(dl1.title) && dl1.okBtn === '確かめたので 6 件を確定にする' && dl1.cancel === 'やめる' && dl1.rows === 7 && inManual('「確かめたので 6 件を確定にする」'), JSON.stringify(dl1));
  await page.click('#dlgOk');
  await page.evaluate(() => { window.__dlgAuto = true; });
  await page.waitForTimeout(400);
  // b. ① が × になり、保存できなくなる。3D は「古い内容」
  ok('練習7b: 内容を変えると ① が × になり、どちらの STEP も保存できない', /^×.*①/.test(await gate('built')) && await page.isDisabled('#btnSaveAssumedStep') && await page.isDisabled('#btnSaveVerifiedStep'), await gate('built'));
  ok('練習7b: 3D の画面に「この 3D は古い内容です」と出る', await page.evaluate(() => { const e = document.getElementById('three-stale-note'); return e.classList.contains('show') && /この 3D は古い内容です/.test(e.textContent); }) && inManual('「この 3D は古い内容です」'));
  ok('練習7b: オレンジの枠（AI が書いた仮定の説明）は残っている', /仮定（図面に書かれていないため/.test(await txt('recipe-assumptions-box')));
  await page.click('#btnBuild3D');
  await waitBuilt();
  // c. ①②③ が ✓、「仮定なし」。④ にチェックできる
  const dims2 = await txt('dims-readout-box');
  ok('練習7c: 作り直すと ①②③ が ✓ で「仮定なし」', /^✓/.test(await gate('built')) && /^✓/.test(await gate('master')) && /^✓/.test(await gate('assumed')) && /仮定なし/.test(dims2) && /3,000 × 1,500 × 1,450 mm/.test(dims2), dims2);
  ok('練習7c: ④ にチェックする前は、確定 STEP を保存できない', !(await page.isDisabled('#chkHumanApproved')) && await page.isDisabled('#btnSaveVerifiedStep'));
  await page.check('#chkHumanApproved'); await page.waitForTimeout(300);
  // d. 確定 STEP を保存
  ok('練習7d: ④ にチェックすると「確定 STEP を保存」が押せる', !(await page.isDisabled('#btnSaveVerifiedStep')));
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveVerifiedStep')]);
  const tmp = path.join(__dirname, '..', 'out', 'sample_verified.step');
  await dl.saveAs(tmp);
  const step = fs.readFileSync(tmp, 'utf8');
  ok('練習7d: 保存名は sample_tank_VERIFIED.step', dl.suggestedFilename() === 'sample_tank_VERIFIED.step' && inManual('sample_tank_VERIFIED.step'), dl.suggestedFilename());
  ok('練習7d: STEP ファイルの形をしている', step.startsWith('ISO-10303-21') && /MANIFOLD_SOLID_BREP/.test(step), `${step.length}文字`);
  await page.waitForTimeout(400);
  ok('練習7d: 進みぐあいが 5 つとも済みになる', (await strip()) === 'done done done done done', await strip());
  ok('練習: 途中でブラウザーの確認（OK / キャンセル）は出ない', nativeDialogs.length === 0, nativeDialogs.join(' | ').slice(0, 80));
  ok('練習: お知らせ・エラーの窓は出ない（確かめる窓 2 つだけ）', notices.filter((n) => !/AI に渡す内容|「仮定」の部品 6 件/.test(n)).length === 0, notices.map((n) => n.slice(0, 40)).join(' | '));

  // ===== 並べて表示したとき、3D が枠に収まる
  await page.setViewportSize({ width: 1280, height: 900 });   // 3D の枠が縦長になる大きさ
  await page.click('#btnLayoutSplit'); await page.waitForTimeout(500);
  await page.click('#btnFit3D'); await page.waitForTimeout(600);
  const cv = page.locator('#three-container canvas');
  const shot = await cv.screenshot();
  const edge = await page.evaluate(async ({ b64 }) => {
    const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode();
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0);
    // 本体の色（明るいベージュ系）の画素が、右端・左端の列に無いこと
    const isBody = (x, y) => { const d = g.getImageData(x, y, 1, 1).data; return d[0] > 140 && d[1] > 120 && d[2] > 80 && d[0] - d[2] > 25; };
    let left = 0, right = 0, mid = 0;
    for (let y = 0; y < img.height; y += 2) { if (isBody(2, y)) left++; if (isBody(img.width - 3, y)) right++; if (isBody(Math.floor(img.width / 2), y)) mid++; }
    return { left, right, mid };
  }, { b64: shot.toString('base64') });
  ok('2D+3D 表示で 3D が左右にはみ出さない', edge.left === 0 && edge.right === 0 && edge.mid > 10, JSON.stringify(edge));

  ok('外部への通信なし', ext.length === 0, ext.slice(0, 3).join(' '));
  ok('画面でエラーが起きていない', errors.length === 0, errors.slice(0, 2).join(' | '));
  await browser.close();
  console.log(`結果: FAIL ${failed} 件`);
  process.exit(failed > 0 ? 1 : 0);
})().catch((e) => { console.log('FAIL 例外', e.message); process.exit(1); });
