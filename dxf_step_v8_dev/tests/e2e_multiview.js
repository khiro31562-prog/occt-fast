// 画面テスト: タンク以外の図面（多面図の箱など）への対応（V8.12〜V8.13）。使い方: node e2e_multiview.js <port>
//   図面は _dxf_writer.js の multiViewBoxDxf()（架空の箱。図枠・表題欄も本体と同じレイヤー "0"）。
//   確かめること:
//     K1 表題欄らしい範囲を見つけて外す（文字が指示文・画面に出ない）／戻すときは確かめる／読み直しても外れたまま
//     K2 図枠の四角に番号を付けない／利用者が切り替えられる
//     K3 番号の付け方（平面図の外形が L1、小さな四角は後ろ）と、指示文の文言（タンク前提でない）
//     K4 範囲を指定して外す（2 か所クリック・Esc でやめる・確かめてから外す）
//     K5 正面図・側面図の輪郭を立てて押し出す（位置と大きさ・裏返し）／足りない値では止まる
//     K6 作業の保存 → 開き直しで、外した範囲と部品の指定が保たれる
//     L1 AI に渡す件数（標準・少なめ・多め）／番号は変わらない　L2 番号付きの図に全部の札があり、重ならない（V8.13）
//     L3 上限の外の番号を 2D で確かめられる／密集した図面では札の重なりを知らせる／中身が変わらないなら渡し直しを求めない
const { chromium } = require('playwright');
const { installUi, openCards } = require('./_ui_helper.js');
const { multiViewBoxDxf, manyShapesDxf } = require('./_dxf_writer.js');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'out', 'multiview');
fs.mkdirSync(OUT, { recursive: true });
const PORT = process.argv[2] || '8773';
const results = [];
const ok = (name, cond, extra = '') => { results.push([cond ? 'PASS' : 'FAIL', name]); console.log(cond ? 'PASS' : 'FAIL', name, String(extra).replace(/\s+/g, ' ').slice(0, 260)); };
const BOX_DXF = path.join(OUT, 'multiview_box.dxf');
fs.writeFileSync(BOX_DXF, multiViewBoxDxf().toString());
const BOX_SPLIT_DXF = path.join(OUT, 'multiview_box_split.dxf');
fs.writeFileSync(BOX_SPLIT_DXF, multiViewBoxDxf({ splitFrame: true }).toString());
const MANY_DXF = path.join(OUT, 'many_shapes.dxf');
fs.writeFileSync(MANY_DXF, manyShapesDxf().toString());
const DENSE_DXF = path.join(OUT, 'many_shapes_dense.dxf');
fs.writeFileSync(DENSE_DXF, manyShapesDxf({ dense: true }).toString());
const recipeOf = (o) => '```json\n' + JSON.stringify(Object.assign({ schema: 'v8_recipe', unit: 'mm', scale: 1, scaleBasis: '平面図の幅 500 ÷ L1.wRaw 500 = 1.0', originLoopId: 'L1' }, o)) + '\n```';

(async () => {
  const browser = await chromium.launch();
  async function open() {
    const ctx = await browser.newContext({ acceptDownloads: true, viewport: { width: 1600, height: 1000 } });
    const S = { lastPrompt: '', ext: [], ui: [], errors: [] };
    await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { S.ext.push(r.request().url()); r.abort(); });
    await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'fake', version: 'V-test', clipboardAvailable: true } }));
    await ctx.route('**/api/clipboard', (r) => {
      if (r.request().method() === 'POST') { S.lastPrompt = JSON.parse(r.request().postData()).text; return r.fulfill({ json: { ok: true } }); }
      return r.fulfill({ json: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } });
    });
    const page = await ctx.newPage();
    await page.addInitScript(() => {
      // 3D の結果（部品ごとの頂点の範囲）を記録する
      const W = window.Worker; window.__done = [];
      window.Worker = function (...a) {
        const w = new W(...a);
        w.addEventListener('message', (e) => {
          if (!(e.data && e.data.type === 'done' && Array.isArray(e.data.meshBodies))) return;
          const sh = e.data.appliedShift || { x: 0, y: 0, z: 0 };
          window.__done.push(e.data.meshBodies.map((b) => {
            const v = b.vertices; const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
            const pts = [];
            for (let i = 0; i < v.length; i += 3) {
              const p = [v[i] - sh.x, v[i + 1] - sh.y, v[i + 2] - sh.z];
              pts.push(p);
              for (let k = 0; k < 3; k++) { if (p[k] < mn[k]) mn[k] = p[k]; if (p[k] > mx[k]) mx[k] = p[k]; }
            }
            const r = (n) => Math.round(n * 10) / 10;
            const midY = (mn[1] + mx[1]) / 2;
            // 手前半分（Y が小さい側）と奥半分で、いちばん高い点を比べる（段付きの形の向きを見分ける）
            const topFront = Math.max(...pts.filter((p) => p[1] < midY - 1).map((p) => p[2]));
            const topBack = Math.max(...pts.filter((p) => p[1] > midY + 1).map((p) => p[2]));
            return { name: b.name, min: mn.map(r), max: mx.map(r), topFront: r(topFront), topBack: r(topBack), assumed: b.isAssumed };
          }));
        });
        return w;
      };
    });
    await installUi(page, S.ui);
    page.on('pageerror', (e) => { S.errors.push(e.message); console.log('PAGEERROR', e.message); });
    const T = {
      page, ctx, S,
      txt: (id) => page.locator('#' + id).innerText(),
      note: async () => (await page.locator('#dxf-struct-note').innerText()).replace(/\s+/g, ' '),
      loadDxf: async (file) => {
        await page.setInputFiles('#fileInput', file);
        await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent) && !document.getElementById('btnCopyV8Prompt').disabled, null, { timeout: 60000 });
        await page.waitForTimeout(400);
        await openCards(page);
      },
      copyPrompt: async () => {
        await openCards(page);
        await page.evaluate(() => { document.getElementById('prompt-copy-status').textContent = ''; });
        await page.click('#btnCopyV8Prompt');
        await page.waitForFunction(() => /コピー完了|ファイル保存/.test(document.getElementById('prompt-copy-status').textContent), null, { timeout: 15000 });
        const p = S.lastPrompt;
        const payload = JSON.parse(p.slice(p.lastIndexOf('【DXF抽出サマリJSON】')).match(/```json\n([\s\S]*?)\n```/)[1]);
        return { prompt: p, head: p.slice(0, p.lastIndexOf('【DXF抽出サマリJSON】')), payload, xid: payload.meta.extractionId };
      },
      paste: async (text) => { await openCards(page); await page.fill('#txtAiReply', text); await page.click('#btnParseManualReply'); await page.waitForTimeout(500); },
      bodies: async () => (await page.locator('#recipe-bodies-list .item-row').allInnerTexts()).map((s) => s.replace(/\s+/g, ' ')),
      status: () => page.locator('#status-bar').innerText(),
      waitBuilt: () => page.waitForFunction(() => /3D ができました/.test(document.getElementById('status-bar').textContent), null, { timeout: 180000 }),
      // 画面に出ている（非表示でない）文字の一覧
      shownTexts: () => page.evaluate(() => [...document.querySelectorAll('#svg-container [data-rtype="TEXT"]')].filter((el) => el.style.display !== 'none').map((el) => el.textContent.trim())),
      // 図面の文字の、画面上の位置
      textBox: (s) => page.evaluate((str) => { const el = [...document.querySelectorAll('#svg-container [data-rtype="TEXT"]')].find((x) => x.textContent.trim() === str); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }, s)
    };
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    return T;
  }
  const section = async (name, fn) => { try { await fn(); } catch (e) { ok(`${name}: 試験が最後まで動く`, false, e.message); } };

  // =====================================================================================
  // K1〜K3: 読み込んだ直後の状態
  // =====================================================================================
  await section('K1-K3', async () => {
    const T = await open(); const { page, S } = T;
    await T.loadDxf(BOX_DXF);
    const note = await T.note();
    ok('K1 表題欄らしい範囲を見つけて外し、「外しているもの」に出す（戻す・場所を見るのボタン付き）', /表題欄らしい範囲（見出し: /.test(note) && /図形 12 個・うち文字 8 個/.test(note) && await page.locator('[data-restore-region="0"]').count() === 1 && await page.locator('[data-show-region="0"]').count() === 1, note.slice(0, 260));
    ok('K1 表題欄の尺度の記載だけを AI に伝えることを、画面で知らせる', /尺度の記載「1:1」だけは/.test(note), note.slice(note.indexOf('表題欄らしい範囲は'), note.indexOf('表題欄らしい範囲は') + 200));
    const shown = await T.shownTexts();
    ok('K1 表題欄の文字（図番・社名など）は 2D 画面に出ていない。各図の文字は出ている', !shown.some((t) => /SECRET|図番|承認|尺度/.test(t)) && ['平面図', '正面図', '側面図', '500'].every((t) => shown.includes(t)), JSON.stringify(shown));
    let p = await T.copyPrompt();
    ok('K1 表題欄の文字は指示文に 1 つも入らない', !/SECRET|DWG-|図番|承認/.test(p.prompt.slice(p.prompt.lastIndexOf('【DXF抽出サマリJSON】'))), JSON.stringify(p.prompt.match(/[A-Z-]*SECRET[^"]*/g)));
    ok('K1 尺度の記載は readNotes で伝える（参考である旨つき）', /表題欄の尺度の記載は「1:1」です（参考/.test(p.payload.meta.readNotes || ''), p.payload.meta.readNotes);
    ok('K2 図面全体を囲む四角（図枠）には番号を付けず、そのことを画面と AI に知らせる', /図枠 図面全体を囲む四角（1 個）は、図枠とみなして輪郭の番号を付けていません/.test(note) && !p.payload.bodyLoops.some((l) => l.wRaw > 4000) && p.payload.tables.length === 0 && /図枠）には番号を付けていません/.test(p.payload.meta.readNotes || ''), JSON.stringify(p.payload.bodyLoops.map((l) => [l.id, l.wRaw, l.hRaw])));
    const L = p.payload.bodyLoops;
    ok('K3 平面図の外形（円あり）が L1。小さな四角（円 2 個入り）は最後', L[0].wRaw === 500 && L[0].hRaw === 600 && L[0].innerCircles === 1 && L.slice(-2).every((l) => l.wRaw === 30), JSON.stringify(L.map((l) => [l.id, l.wRaw, l.hRaw, l.innerCircles || 0])));
    ok('K3 大きい輪郭は面積の大きい順（側面の本体 → 正面の本体 → 段付きの台 → 屋根 → 脚）', JSON.stringify(L.slice(1, 7).map((l) => [l.wRaw, l.hRaw])) === JSON.stringify([[600, 700], [500, 700], [600, 400], [520, 70], [50, 390], [50, 390]]), JSON.stringify(L.slice(1, 7).map((l) => [l.wRaw, l.hRaw])));
    ok('K3 指示文にタンク前提の言葉が無く、複数の図の見分けと XZ / YZ の説明がある', !/タンク全体|プラント・タンク|溢れ防止槽|躯体/.test(p.head) && /平面図（上から見た図）・正面図・側面図/.test(p.head) && /workPlane \\"XZ\\"|workPlane "XZ"/.test(p.head) && /L1 が本体とは限りません/.test(p.head));
    ok('K3 図名の文字（平面図・正面図・側面図）が AI 用データに入っている', ['平面図', '正面図', '側面図'].every((t) => p.payload.drawingTexts.some((x) => x.text === t)));
    // AI 用の図の見出し
    const ft = [];
    await page.exposeFunction('__ftSink', (t) => ft.push(t));
    await page.evaluate(() => { const o = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.__ftSink(String(t)); return o.call(this, t, ...a); }; });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownloadPng')]);
    await dl.saveAs(path.join(OUT, 'ai.png'));
    await page.waitForTimeout(300);
    ok('K1 AI 用の図にも、表題欄の文字を描いていない（図名は描いている）', !ft.some((t) => /SECRET|図番|承認/.test(t)) && ft.includes('平面図'), JSON.stringify(ft.filter((t) => /SECRET|図番|平面図/.test(t))));
    ok('K3 AI 用の図の見出しは、表が無いとき「表: なし」（T1〜T0 と書かない）', ft.some((t) => /輪郭: L1〜L9 \/ 円: N1〜N\d+ \/ 表: なし/.test(t)) && !ft.some((t) => /T1〜T0/.test(t)), JSON.stringify(ft.filter((t) => /輪郭:/.test(t))));

    // --- K2 図枠に番号を付ける（利用者の切り替え）
    await page.click('[data-keep-frame="1"]'); await page.waitForTimeout(900);
    let note2 = await T.note();
    p = await T.copyPrompt();
    ok('K2 「この四角にも番号を付ける」で、図枠の四角が輪郭に入る（表にはならない）', p.payload.bodyLoops.some((l) => l.wRaw === 4200) && p.payload.tables.length === 0 && /図面全体を囲む四角にも、輪郭の番号を付けています/.test(note2), JSON.stringify(p.payload.bodyLoops.map((l) => [l.id, l.wRaw])));
    await page.click('[data-keep-frame="0"]'); await page.waitForTimeout(900);
    p = await T.copyPrompt();
    ok('K2 「図枠として番号から外す」で元に戻る', !p.payload.bodyLoops.some((l) => l.wRaw === 4200) && p.payload.bodyLoops[0].wRaw === 500);

    // --- K1 戻す（確かめてから）
    await page.evaluate(() => { window.__dlgAnswer = false; });
    await page.click('[data-restore-region="0"]'); await page.waitForTimeout(500);
    ok('K1 ［戻す］で「やめる」を選ぶと、外れたまま', !(await T.shownTexts()).some((t) => /SECRET/.test(t)) && /表題欄らしい範囲（/.test(await T.note()));
    await page.evaluate(() => { window.__dlgAnswer = true; });
    const u0 = S.ui.length;
    await page.click('[data-restore-region="0"]'); await page.waitForTimeout(1200);
    ok('K1 ［戻す］は「図形 12 個（うち文字 8 個）が AI に渡る」ことを確かめてから', S.ui.slice(u0).some((d) => /図形 12 個/.test(d) && /文字 8 個/.test(d) && /AI に渡す指示文と図に入ります/.test(d)), S.ui.slice(u0).join(' ').slice(0, 200));
    p = await T.copyPrompt();
    ok('K1 戻したあとは、表題欄の文字が画面と指示文に入る（利用者が選んだ結果）', (await T.shownTexts()).some((t) => /SECRET/.test(t)) && /DWG-SECRET-001/.test(p.prompt) && !/表題欄の尺度の記載/.test(p.payload.meta.readNotes || ''));
    // 同じ図面を開き直すと、もう一度見つけて外す
    await page.setInputFiles('#fileInput', BOX_DXF); await page.waitForTimeout(2000);
    await openCards(page);
    p = await T.copyPrompt();
    ok('K1 同じ図面を開き直すと、表題欄の範囲をもう一度外す（戻した状態を持ち越さない）', !/SECRET/.test(p.prompt.slice(p.prompt.lastIndexOf('【DXF抽出サマリJSON】'))) && /表題欄らしい範囲（/.test(await T.note()));
    ok('K1-K3 ページのエラー 0 件・外部への通信 0 件', S.errors.length === 0 && S.ext.length === 0, S.errors.concat(S.ext).join(' | '));
    await T.ctx.close();

    // 図枠の線が表題欄の角で切れている図面でも、表題欄を見つける
    const T2 = await open();
    await T2.loadDxf(BOX_SPLIT_DXF);
    const p2 = await T2.copyPrompt();
    ok('K1 図枠の線が表題欄の角で切れている図面でも、表題欄の範囲を外す', /表題欄らしい範囲（/.test(await T2.note()) && !/SECRET/.test(p2.prompt.slice(p2.prompt.lastIndexOf('【DXF抽出サマリJSON】'))) && p2.payload.bodyLoops[0].wRaw === 500, (await T2.note()).slice(0, 200));
    await T2.ctx.close();

    // 「文字」のチェックを外したまま図面を開いても、表題欄は探す（あとで文字を表示にしても、表題欄の文字が渡らない）
    const T3 = await open();
    await T3.page.uncheck('#chkShowText');
    await T3.loadDxf(BOX_DXF);
    const n3 = await T3.note();
    ok('K1 「文字」のチェックを外したまま開いても、表題欄らしい範囲を見つけて外す', /表題欄らしい範囲（見出し: /.test(n3) && /文字が非表示/.test(n3), n3.slice(0, 200));
    await T3.page.check('#chkShowText'); await T3.page.waitForTimeout(1200);
    const p3 = await T3.copyPrompt();
    ok('K1 そのあとで「文字」を表示にしても、表題欄の文字は指示文に入らない（図名の文字は入る）', !/SECRET|DWG-/.test(p3.prompt.slice(p3.prompt.lastIndexOf('【DXF抽出サマリJSON】'))) && p3.payload.drawingTexts.some((x) => x.text === '平面図'), JSON.stringify(p3.prompt.match(/[A-Z-]*SECRET[^"]*/g)));
    // 「AI に渡す内容を確かめる…」の窓に、外している範囲が出る
    const u3 = T3.S.ui.length;
    await T3.page.click('#btnPreviewHandoff'); await T3.page.waitForTimeout(1500);
    const dlg3 = T3.S.ui.slice(u3).join(' ');
    ok('K1 「AI に渡す内容を確かめる…」の窓に、外している範囲と、伝える尺度の記載が出る。表題欄の文字は出ない', /外している範囲（その中にすっぽり入る線と文字は渡らない）: 表題欄らしい範囲/.test(dlg3) && /表題欄の尺度の記載（参考として ② の指示文に入る）: 1:1/.test(dlg3) && /範囲を指定して外す/.test(dlg3) && !/SECRET|DWG-/.test(dlg3), dlg3.slice(0, 260));
    ok('K1 ページのエラー 0 件', T3.S.errors.length === 0, T3.S.errors.join(' | '));
    await T3.ctx.close();
  });

  // =====================================================================================
  // K4: 範囲を指定して外す
  // =====================================================================================
  await section('K4', async () => {
    const T = await open(); const { page, S } = T;
    await T.loadDxf(BOX_DXF);
    const clickAt = async (x, y) => { await page.mouse.move(x, y); await page.mouse.click(x, y); await page.waitForTimeout(200); };
    // 「ステンレスボックス（架空）」の文字を囲む範囲を外す
    const tb = await T.textBox('ステンレスボックス（架空）');
    ok('（前提）外す対象の文字が画面にある', Boolean(tb) && tb.w > 5, JSON.stringify(tb));
    // Esc でやめる
    await page.click('[data-pick-region]');
    ok('K4 範囲指定を始めると、やり方を案内する', /角を、2D 画面で 2 か所クリック/.test(await T.status()) && /外したい範囲の角を 2 か所クリック/.test(await T.txt('mode-indicator')), await T.status());
    await clickAt(tb.x - 12, tb.y - 12);
    ok('K4 1 か所目のあと、向かい側の角を求める', /向かい側の角/.test(await T.status()));
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);
    ok('K4 Esc でやめられる（何も外れない）', /やめました/.test(await T.status()) && (await T.shownTexts()).includes('ステンレスボックス（架空）') && await page.locator('#region-pick-rect').count() === 0);
    // 何も入らない範囲
    await page.click('[data-pick-region]');
    await clickAt(tb.x - 12, tb.y + tb.h + 40); await clickAt(tb.x + 20, tb.y + tb.h + 70);
    await page.waitForTimeout(400);
    ok('K4 何も入らない範囲では、何も外さずに知らせる', /すっぽり入る線・文字はありませんでした/.test(await T.status()), await T.status());
    // 確認で「やめる」
    await page.evaluate(() => { window.__dlgAnswer = false; });
    await page.click('[data-pick-region]');
    let u0 = S.ui.length;
    await clickAt(tb.x - 12, tb.y - 12); await clickAt(tb.x + tb.w + 12, tb.y + tb.h + 12);
    await page.waitForTimeout(600);
    ok('K4 外す前に、入っている図形の数を見せて確かめる', S.ui.slice(u0).some((d) => /図形 1 個/.test(d) && /文字 1 個/.test(d) && /この範囲を外します/.test(d)), S.ui.slice(u0).join(' ').slice(0, 200));
    ok('K4 確認で「やめる」を選ぶと、外れない', (await T.shownTexts()).includes('ステンレスボックス（架空）') && /やめました/.test(await T.status()));
    // 外す
    await page.evaluate(() => { window.__dlgAnswer = true; });
    const before = await T.copyPrompt();
    await page.click('[data-pick-region]');
    await clickAt(tb.x - 12, tb.y - 12); await clickAt(tb.x + tb.w + 12, tb.y + tb.h + 12);
    await page.waitForTimeout(1200);
    const stPicked = await T.status();
    const after = await T.copyPrompt();
    const note = await T.note();
    ok('K4 外すと、その文字が画面・指示文から消え、「外しているもの」に「指定した範囲」が出る', !(await T.shownTexts()).includes('ステンレスボックス（架空）') && !/ステンレスボックス/.test(after.prompt) && /ステンレスボックス/.test(before.prompt) && /指定した範囲（図形 1 個・うち文字 1 個）/.test(note), note.slice(0, 300));
    ok('K4 外したあと、外した数と番号を付け直したことを知らせる', /指定した範囲の図形 1 個（うち文字 1 個）を外し、番号 \(L# \/ N# \/ T#\) を付け直しました/.test(stPicked), stPicked);
    ok('K4 ほかの文字や輪郭は残っている', after.payload.bodyLoops.length === before.payload.bodyLoops.length && after.payload.drawingTexts.length === before.payload.drawingTexts.length - 1);
    // 読み直しても外れたまま
    await page.evaluate(() => document.getElementById('btnReparse').click());
    await page.waitForFunction(() => /読み直しのため/.test(document.getElementById('status-bar').textContent), null, { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(600);
    const again = await T.copyPrompt();
    ok('K4 「読み直す」を押しても、指定して外した範囲は外れたまま', !/ステンレスボックス/.test(again.prompt) && /指定した範囲（/.test(await T.note()), (await T.status()).slice(0, 120));
    // 保存 → 別の画面で開く
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveWork')]);
    const pj = path.join(OUT, 'work_region.json'); await dl.saveAs(pj);
    const saved = JSON.parse(fs.readFileSync(pj, 'utf8'));
    ok('K6 作業ファイルに、外した範囲（表題欄・指定した範囲）が入る', Array.isArray(saved.viewFilters?.hiddenRegions) && saved.viewFilters.hiddenRegions.length === 2, JSON.stringify(saved.viewFilters?.hiddenRegions));
    ok('K6 作業ファイルに、表題欄の中の文字は入っていない', !/SECRET/.test(fs.readFileSync(pj, 'utf8')));
    ok('K4 ページのエラー 0 件', S.errors.length === 0, S.errors.join(' | '));
    await T.ctx.close();
    const T2 = await open();
    await T2.loadDxf(BOX_DXF);
    await T2.paste(recipeOf({ bodies: [{ name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: 400, heightMm: 700, isAssumed: false }], flanges: [] }));
    await T2.page.evaluate(() => { window.__dlgAnswer = true; });
    await T2.page.setInputFiles('#projectFileInput', pj); await T2.page.waitForTimeout(1500);
    await openCards(T2.page);
    const stOpened = (await T2.status()) + ' ' + T2.S.ui.join(' ');
    const p3 = await T2.copyPrompt();
    ok('K6 作業を開くと、保存時に外していた範囲がもう一度外れる', !/ステンレスボックス/.test(p3.prompt) && /指定した範囲（/.test(await T2.note()) && /範囲 1 か所を外しました/.test(stOpened), stOpened.slice(0, 300));
    await T2.ctx.close();
  });

  // =====================================================================================
  // K5: 正面図・側面図の輪郭を立てて押し出す
  // =====================================================================================
  await section('K5', async () => {
    const T = await open(); const { page, S } = T;
    await T.loadDxf(BOX_DXF);
    const p = await T.copyPrompt();
    const idOf = (w, h) => p.payload.bodyLoops.find((l) => l.wRaw === w && l.hRaw === h).id;
    const roofId = idOf(520, 70), baseId = idOf(600, 400);
    const BODY = { name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: 400, heightMm: 700, isAssumed: false };
    const ROOF = { name: '屋根', kind: 'EXTRUDE_LOOP', sourceId: roofId, workPlane: 'XZ', xMm: -10, yMm: -20, zStartMm: 1100, extrudeMm: 640, mirror: false, isAssumed: false };
    const BASE = { name: '台', kind: 'EXTRUDE_LOOP', sourceId: baseId, workPlane: 'YZ', xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 500, mirror: false, isAssumed: false };
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, ROOF, BASE], flanges: [] }));
    await T.waitBuilt();
    const rows = await T.bodies();
    ok('K5 部品の行に、どの図の輪郭をどちらへ押し出すかを書く', /輪郭 L\d+（正面図として奥へ）/.test(rows[1]) && /輪郭 L\d+（側面図として右へ）/.test(rows[2]) && /押し出す長さ/.test(rows[1]) && /置く位置 X/.test(rows[1]) && !/このツールでは作れません/.test(rows.join(' ')), rows.map((r) => r.slice(0, 70)).join(' | '));
    const dims = await T.txt('dims-readout-box');
    ok('K5 3D の外形 = 520 × 640 × 1,170 mm（屋根の出を含む）', /520 × 640 × 1,170/.test(dims), dims.replace(/\s+/g, ' ').slice(0, 80));
    let done = (await page.evaluate(() => window.__done)).pop();
    const by = (n) => done.find((b) => b.name === n);
    ok('K5 本体（平面図の輪郭を上へ）: X 0〜500 / Y 0〜600 / Z 400〜1100', JSON.stringify([by('本体').min, by('本体').max]) === JSON.stringify([[0, 0, 400], [500, 600, 1100]]), JSON.stringify([by('本体').min, by('本体').max]));
    ok('K5 屋根（正面図の輪郭を奥へ）: X -10〜510 / Y -20〜620 / Z 1100〜1170', JSON.stringify([by('屋根').min, by('屋根').max]) === JSON.stringify([[-10, -20, 1100], [510, 620, 1170]]), JSON.stringify([by('屋根').min, by('屋根').max]));
    ok('K5 台（側面図の輪郭を右へ）: X 0〜500 / Y 0〜600 / Z 0〜400。図の左（高い側）が手前', JSON.stringify([by('台').min, by('台').max]) === JSON.stringify([[0, 0, 0], [500, 600, 400]]) && by('台').topFront === 400 && by('台').topBack === 200, JSON.stringify(by('台')));
    ok('K5 すべて確定の部品なので、仮定は 0 件', /仮定モデル: 0件|仮定モデル: なし|確定/.test(dims + (await T.txt('recipe-status-badge'))), await T.txt('recipe-status-badge'));
    // 裏返し
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, ROOF, Object.assign({}, BASE, { mirror: true })], flanges: [] }));
    await page.waitForFunction(() => window.__done.length >= 2, null, { timeout: 180000 });
    await page.waitForTimeout(500);
    done = (await page.evaluate(() => window.__done)).pop();
    ok('K5 mirror: true で左右が入れ替わる（高い側が奥。大きさと位置は同じ）', JSON.stringify([by('台').min, by('台').max]) === JSON.stringify([[0, 0, 0], [500, 600, 400]]) && by('台').topFront === 200 && by('台').topBack === 400 && /裏返し/.test((await T.bodies())[2]), JSON.stringify(by('台')));
    // 位置を画面で変える
    await page.locator('[data-b-y="1"]').fill('-50'); await page.locator('[data-b-y="1"]').dispatchEvent('change');
    await page.click('#btnBuild3D');
    await page.waitForFunction(() => window.__done.length >= 3, null, { timeout: 180000 });
    await page.waitForTimeout(500);
    done = (await page.evaluate(() => window.__done)).pop();
    ok('K5 置く位置 Y を画面で変えると、その位置から押し出す', by('屋根').min[1] === -50 && by('屋根').max[1] === 590, JSON.stringify([by('屋根').min, by('屋根').max]));
    await page.locator('[data-b-ext="1"]').fill('0'); await page.locator('[data-b-ext="1"]').dispatchEvent('change');
    ok('K5 押し出す長さに 0 を入れても採用しない（元の値に戻す）', (await page.locator('[data-b-ext="1"]').inputValue()) === '640' && /0 より大きく/.test(await T.status()), await T.status());

    // --- 足りない値・使えない指定では止まる
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, { name: '屋根', kind: 'EXTRUDE_LOOP', sourceId: roofId, workPlane: 'XZ', xMm: 0, yMm: 0, zStartMm: 1100, heightMm: 640, isAssumed: false }], flanges: [] }));
    await page.waitForTimeout(1200);
    ok('K5 押し出す長さが無い（高さしか書いていない）と、3D を作らずに止まる', /3D にできない部品/.test(await T.status()) && await page.locator('#btnSaveAssumedStep').isDisabled(), await T.status());
    await page.click('#btnBuild3D'); await page.waitForTimeout(800);
    ok('K5 止まった理由に「押し出す長さが未入力」と出る', S.ui.some((d) => /押し出す長さが未入力/.test(d)), S.ui.slice(-1).join(' ').slice(0, 160));
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, { name: '箱', kind: 'BOX', workPlane: 'YZ', xMm: 0, yMm: 0, zStartMm: 0, widthMm: 10, depthMm: 10, heightMm: 10, isAssumed: false }, Object.assign({}, BODY, { name: '平面の裏返し', mirror: true })], flanges: [] }));
    await page.waitForTimeout(1000);
    const rows2 = await T.bodies();
    ok('K5 直方体への XZ / YZ 指定・平面図の輪郭への裏返し指定は「このツールでは作れません」で止める', /このツールでは作れません/.test(rows2[1]) && /このツールでは作れません/.test(rows2[2]) && !/作れません/.test(rows2[0]), rows2.map((r) => r.slice(0, 60)).join(' | '));

    // --- 保存 → 開き直し
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, ROOF, Object.assign({}, BASE, { mirror: true })], flanges: [] }));
    await page.waitForFunction(() => window.__done.length >= 4, null, { timeout: 180000 });
    await page.waitForTimeout(500);
    const rowsSaved = (await T.bodies()).join('|');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveWork')]);
    const pj = path.join(OUT, 'work_xz.json'); await dl.saveAs(pj);
    ok('K5 ページのエラー 0 件', S.errors.length === 0, S.errors.join(' | '));
    await T.ctx.close();
    const T2 = await open();
    await T2.loadDxf(BOX_DXF);
    await T2.page.setInputFiles('#projectFileInput', pj); await T2.page.waitForTimeout(1500);
    await openCards(T2.page);
    ok('K6 作業を開くと、正面図・側面図の輪郭の部品（平面・位置・長さ・裏返し）が保存時と同じ', (await T2.bodies()).join('|') === rowsSaved, (await T2.bodies()).join('|').slice(0, 200));
    await T2.page.click('#btnBuild3D');
    await T2.page.waitForFunction(() => window.__done.length >= 1, null, { timeout: 180000 });
    await T2.page.waitForTimeout(500);
    const d2 = (await T2.page.evaluate(() => window.__done)).pop();
    const base2 = d2.find((b) => b.name === '台');
    ok('K6 開き直して作った 3D も同じ形（裏返しのまま）', base2.topFront === 200 && base2.topBack === 400 && /520 × 640 × 1,170/.test(await T2.txt('dims-readout-box')), JSON.stringify(base2));
    ok('K6 ページのエラー 0 件', T2.S.errors.length === 0, T2.S.errors.join(' | '));
    await T2.ctx.close();
  });

  // =====================================================================================
  // L: AI に渡す件数と、番号付きの図の札（V8.13）。図面は 輪郭 100 個（大 4・小 96）・円 200 個
  // =====================================================================================
  await section('L', async () => {
    const T = await open(); const { page, S } = T;
    // 番号付きの図に描いた札（黒い枠の四角）と文字を記録する
    await page.addInitScript(() => {
      window.__badges = []; window.__ft = [];
      const sr = CanvasRenderingContext2D.prototype.strokeRect, ft = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.strokeRect = function (x, y, w, h) { if (String(this.strokeStyle).toLowerCase() === '#000000') window.__badges.push([x, y, w, h]); return sr.call(this, x, y, w, h); };
      CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.__ft.push(String(t)); return ft.call(this, t, ...a); };
    });
    await page.reload(); await page.waitForTimeout(800);
    ok('L1 最初の設定は「標準（輪郭 80・円 150・文字 300 まで）」', await page.locator('#selAiAmount').inputValue() === 'standard' && /標準（輪郭 80・円 150・文字 300 まで）/.test(await page.locator('#selAiAmount option:checked').innerText()));
    await T.loadDxf(MANY_DXF);
    ok('（前提）輪郭 100 個・円 200 個の図面', /L:100 \/ N:200 \/ T:0/.test(await T.txt('dxf-struct-badge')), await T.txt('dxf-struct-badge'));
    let note = await T.note();
    ok('L1 標準: 上限を超えていることと、増やし方を画面で知らせる', /件数上限 画面・図・AI 用データに出すのは、輪郭は L1〜L80（全部で 100 個）、円は N1〜N150（全部で 200 個）までです。下の「AI に渡す件数」を増やすか/.test(note), note.slice(note.indexOf('件数上限'), note.indexOf('件数上限') + 140));
    const pStd = await T.copyPrompt();
    const stStd = (await T.txt('prompt-copy-status')).replace(/\s+/g, ' ');
    ok('L1 標準: 輪郭 80・円 150 まで渡し、一部だけであることを AI にも伝える', pStd.payload.bodyLoops.length === 80 && pStd.payload.nozzleGroups.length === 150 && /件数上限のため一部のみ送信: 閉ループ 80\/100件 \/ 円 150\/200件/.test(pStd.payload.meta.truncated || '') && /件数上限のため一部のみ送信 閉ループ 80\/100件 \/ 円 150\/200件（下の「AI に渡す件数」を増やすか/.test(stStd), stStd.slice(0, 200));
    ok('L1 大きい輪郭 4 個が L1〜L4（全項目）。小さい輪郭は small: true で項目を減らす', pStd.payload.bodyLoops.slice(0, 4).every((l) => l.wRaw >= 700 && 'minX' in l && !l.small) && pStd.payload.bodyLoops.slice(4).every((l) => l.small === true && !('minX' in l) && l.wRaw <= 42), JSON.stringify(pStd.payload.bodyLoops.slice(0, 6)));
    ok('L1 コピーすると「渡し済み」の印が付く', /✓/.test(await page.locator('#btnCopyV8Prompt').innerText()));

    // --- 番号付きの図（標準）: 指示文に入れた L / N の札が全部あり、重ならない
    const pngCheck = async (nL, nN, tag) => {
      await page.evaluate(() => { window.__badges = []; window.__ft = []; });
      const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownloadPng')]);
      await dl.saveAs(path.join(OUT, `many_${tag}.png`));
      await page.waitForTimeout(300);
      const r = await page.evaluate(() => {
        const b = window.__badges; let ov = 0;
        for (let i = 0; i < b.length; i++) for (let j = i + 1; j < b.length; j++) {
          const w = Math.min(b[i][0] + b[i][2], b[j][0] + b[j][2]) - Math.max(b[i][0], b[j][0]);
          const h = Math.min(b[i][1] + b[i][3], b[j][1] + b[j][3]) - Math.max(b[i][1], b[j][1]);
          if (w > 0.5 && h > 0.5) ov++;
        }
        return { ft: window.__ft, n: b.length, ov };
      });
      const Ls = new Set(r.ft.filter((t) => /^L\d+$/.test(t))), Ns = new Set(r.ft.filter((t) => /^N\d+/.test(t)).map((t) => t.replace(/\(.*$/, '')));
      const allL = Array.from({ length: nL }, (_, i) => 'L' + (i + 1)).every((id) => Ls.has(id)) && Ls.size === nL;
      const allN = Array.from({ length: nN }, (_, i) => 'N' + (i + 1)).every((id) => Ns.has(id)) && Ns.size === nN;
      return { allL, allN, n: r.n, ov: r.ov, head: r.ft.find((t) => /^AI に渡す番号付きの図/.test(t)) || '' };
    };
    let pc = await pngCheck(80, 150, 'standard');
    ok('L2 標準: 番号付きの図に、L1〜L80・N1〜N150 の札が全部ある（小さい輪郭も。それ以外の番号は無い）', pc.allL && pc.allN && pc.n === 230, JSON.stringify(pc));
    ok('L2 標準: 札どうしが重ならない', pc.ov === 0, `重なり ${pc.ov} 組`);
    ok('L2 標準: 図の見出しに、全体の件数を書く', /輪郭: L1〜L80\(全100件中\) \/ 円: N1〜N150\(全200件中\) \/ 表: なし/.test(pc.head), pc.head);

    // --- 多め
    const u0 = S.ui.length;
    await page.selectOption('#selAiAmount', 'large'); await page.waitForTimeout(600);
    ok('L1 件数を変えると、渡し直しを促す（「渡し済み」の印が消える・番号はそのままと知らせる）', !/✓/.test(await page.locator('#btnCopyV8Prompt').innerText()) && /AI に渡す件数を変えました（輪郭 200・円 400・文字 600 まで）。番号はそのままです/.test(await T.status()) && S.ui.length === u0, await T.status());
    note = await T.note();
    const pLg = await T.copyPrompt();
    ok('L1 多め: 輪郭 100・円 200 が全部入り、「件数上限」の知らせが消える', pLg.payload.bodyLoops.length === 100 && pLg.payload.nozzleGroups.length === 200 && !pLg.payload.meta.truncated && !/件数上限/.test(note) && !/件数上限/.test(await T.txt('prompt-copy-status')), (await T.txt('prompt-copy-status')).slice(0, 120));
    ok('L1 件数を変えても、照合番号と番号の付き方は変わらない', pLg.xid === pStd.xid && JSON.stringify(pLg.payload.bodyLoops.slice(0, 80)) === JSON.stringify(pStd.payload.bodyLoops) && JSON.stringify(pLg.payload.nozzleGroups.slice(0, 150)) === JSON.stringify(pStd.payload.nozzleGroups));
    pc = await pngCheck(100, 200, 'large');
    ok('L2 多め: 番号付きの図に、L1〜L100・N1〜N200 の札が全部あり、重ならない', pc.allL && pc.allN && pc.ov === 0, JSON.stringify(pc));
    ok('L1 多め: 2D 画面にも N200 の番号が出る', await page.locator('g.auto-badge[data-autoid="N200"]').count() === 1 && await page.locator('g.auto-badge[data-autoid="N1"]').count() === 1);

    // --- 少なめ（V8.12 までの上限）
    await page.selectOption('#selAiAmount', 'small'); await page.waitForTimeout(600);
    const pSm = await T.copyPrompt();
    ok('L1 少なめ: 輪郭 25・円 45 まで', pSm.payload.bodyLoops.length === 25 && pSm.payload.nozzleGroups.length === 45 && /閉ループ 25\/100件 \/ 円 45\/200件/.test(pSm.payload.meta.truncated || '') && pSm.xid === pStd.xid);
    ok('L1 少なめ: 2D 画面の番号も N45 まで', await page.locator('g.auto-badge[data-autoid="N45"]').count() === 1 && await page.locator('g.auto-badge[data-autoid="N46"]').count() === 0);
    // 選んでいる番号は、上限の外でも 2D に出たまま（「多め」で N200 を選んでから「少なめ」にしても、見えない図形を選んだ状態にならない）
    await page.selectOption('#selAiAmount', 'large'); await page.waitForTimeout(400);
    await page.locator('g.auto-badge[data-autoid="N200"]').dispatchEvent('click'); await page.waitForTimeout(300);
    const popOpen = await page.locator('#balloonPopover.open').count();
    await page.selectOption('#selAiAmount', 'small'); await page.waitForTimeout(400);
    ok('L3 選んでいる番号（N200）は、件数を減らしても 2D に出たまま', popOpen === 1 && await page.locator('g.auto-badge[data-autoid="N200"]').count() === 1 && await page.locator('g.auto-badge[data-autoid="N199"]').count() === 0, String(popOpen));
    await page.keyboard.press('Escape'); await page.waitForTimeout(200);
    // 上限の外の番号（L90）を使った回答でも、同じ図形を指して 3D を作れる
    await T.paste(recipeOf({ extractionId: pSm.xid, scaleBasis: '寸法 1200 ÷ L1.wRaw 1200 = 1.0', bodies: [
      { name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: 0, heightMm: 500, isAssumed: false },
      { name: '金具', kind: 'EXTRUDE_LOOP', sourceId: 'L90', zStartMm: 500, heightMm: 20, isAssumed: false }], flanges: [] }));
    await T.waitBuilt();
    const l90 = pLg.payload.bodyLoops[89];
    const done = (await page.evaluate(() => window.__done)).pop();
    const kg = done.find((b) => b.name === '金具');
    const rowsSm = await T.bodies();
    ok('L3 上限の外の番号を使う部品には「AI に渡していない番号 L90」と出し、その図形を 2D に出す（上限内の L1 には出さない）', /AI に渡していない番号 L90/.test(rowsSm[1] || '') && !/AI に渡していない番号/.test(rowsSm[0] || '') && await page.locator('g.auto-badge[data-autoid="L90"]').count() === 1 && await page.locator('g.auto-badge[data-autoid="L89"]').count() === 0, (rowsSm[1] || '').slice(0, 120));
    ok('L1 件数を減らしたあとでも、上限の外の番号（L90）は同じ図形を指す（位置と大きさが合う）', Boolean(kg) && Math.abs((kg.max[0] - kg.min[0]) - l90.wRaw) < 0.2 && Math.abs((kg.min[0] + kg.max[0]) / 2 - (l90.cx - pLg.payload.bodyLoops[0].minX)) < 0.2 && kg.min[2] === 500 && kg.max[2] === 520, JSON.stringify([kg, l90]));

    // --- 設定を覚える／でたらめな設定は無視する
    await page.reload(); await page.waitForTimeout(800);
    ok('L2 件数の設定を、この PC に覚えている（開き直しても「少なめ」）', await page.locator('#selAiAmount').inputValue() === 'small');
    await page.evaluate(() => localStorage.setItem('v8_ai_amount', '__proto__'));
    await page.reload(); await page.waitForTimeout(800);
    const v1 = await page.locator('#selAiAmount').inputValue();
    await page.evaluate(() => localStorage.setItem('v8_ai_amount', '<img src=x onerror=alert(1)>'));
    await page.reload(); await page.waitForTimeout(800);
    const v2 = await page.locator('#selAiAmount').inputValue();
    await T.loadDxf(MANY_DXF);
    const pBad = await T.copyPrompt();
    ok('L2 保存領域にでたらめな設定があっても、無視して「標準」で動く', v1 === 'standard' && v2 === 'standard' && pBad.payload.bodyLoops.length === 80 && pBad.payload.nozzleGroups.length === 150, `${v1} / ${v2}`);
    await page.evaluate(() => localStorage.removeItem('v8_ai_amount'));

    // --- 図形が密集した図面: 札を置く場所が足りないときは、重ねて置いた枚数を図の見出しと画面で知らせる（黙って重ねない）
    await page.selectOption('#selAiAmount', 'large'); await page.waitForTimeout(300);
    await T.loadDxf(DENSE_DXF);
    const pd = await pngCheck(200, 200, 'dense');
    const stD = await T.status();
    const mH = /番号の札 (\d+) 枚が重なっています（図形が密集）/.exec(pd.head), mS = /番号の札 (\d+) 枚が、ほかの札と重なっています（図形が密集）。.*「いま見えている範囲だけ」.*「少なめ」/.exec(stD);
    ok('L3 密集した図面: 札は全部描き、重ねて置いた枚数を図の見出しと画面で知らせる', pd.allL && pd.allN && pd.ov > 0 && Boolean(mH) && Boolean(mS) && mH[1] === mS[1] && Number(mH[1]) > 0, JSON.stringify([pd.ov, pd.head.slice(-40), stD.slice(-150)]));
    // 密集部を拡大して「いま見えている範囲だけ」の図にすれば、重ならない
    await page.selectOption('#selPngScope', 'VIEWPORT');
    await page.locator('#chkShowSmallLoops').check(); await page.waitForTimeout(300);
    const bb = await page.locator('path.auto-shape[data-autoid="L50"]').boundingBox();
    await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
    for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, -300); await page.waitForTimeout(80); }
    await page.waitForTimeout(300);
    const pv = await pngCheck(0, 0, 'dense_zoom');
    ok('L3 密集部を拡大して「いま見えている範囲だけ」の図にすると、札は重ならず、知らせも出ない', pv.ov === 0 && pv.n >= 4 && !/重なっています/.test(pv.head) && !/重なっています/.test(await T.status()), JSON.stringify([pv.n, pv.ov, pv.head.slice(-30)]));
    await page.selectOption('#selPngScope', { index: 0 });
    await page.evaluate(() => localStorage.removeItem('v8_ai_amount'));

    // --- 上限に収まっている図面では、件数を変えても渡し直しを求めない
    await page.reload(); await page.waitForTimeout(800);
    await T.loadDxf(BOX_DXF);
    await T.copyPrompt();
    await page.selectOption('#selAiAmount', 'large'); await page.waitForTimeout(500);
    ok('L3 上限に収まっている図面では、件数を変えても「渡し済み」の印を消さない（渡し直しは不要と知らせる）', /✓/.test(await page.locator('#btnCopyV8Prompt').innerText()) && /この図面では、AI に渡す中身は変わりません（渡し直しは不要です）/.test(await T.status()), await T.status());
    await page.evaluate(() => localStorage.removeItem('v8_ai_amount'));
    ok('L ページのエラー 0 件・外部への通信 0 件', S.errors.length === 0 && S.ext.length === 0, S.errors.concat(S.ext).join(' | '));
    await T.ctx.close();
  });

  await browser.close();
  const fails = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n結果: PASS ${results.length - fails} / FAIL ${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
