// 画面テスト: タンク以外の図面（多面図の箱など）への対応（V8.12〜V8.17）。使い方: node e2e_multiview.js <port>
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
//     M1 線が T 字でつながる図から、図の外形 S#・領域 R# を見つけて、2D・指示文・図に出す（V8.14）
//     M2 S# / R# を正面図・側面図として押し出す（斜めの面がそのまま出る）　M3 すき間をふさいだ形は仮定モデル
//     M4 2D で選んだ S# / R# を、手で部品にする／押し出す向きを画面で変える
//     N1 Ⓐ 図面データ（.txt）・Ⓑ 添付用の指示文（V8.15）　N2 AI が座標で答えた形 P# を押し出す（図面の線どおりなら確定のまま）
//     N3 図面に無い辺のある P# は仮定モデル　N4 使えない形・書き方の誤りで止まる　N5 作業の保存と開き直し
//     N6 受け取ったときに使えなかった P# が、あとで使えるようになっても止まる　N7 原点にした P# の注意
//   O（V8.16）: 横向き（±X / ±Y）のフランジ・円筒の位置（N# は正面図・側面図の円なので、xMm / yMm を使う）、
//     薄い板ばかりの回答の知らせ、横向きで X・Y の無い部品は仮定、向きを変えたときの扱い、V8.15 以前の作業ファイル
//   P（V8.17）: エルボ（曲がった丸い管）。回答から作る（位置・大きさ・STEP の面）、続きの管とつながる、足りない値では止める、
//     画面の欄で直す、向きを変えたら仮定、まとめて確定の窓、作業の保存と開き直し、手で足す、作れない指定
const { chromium } = require('playwright');
const { installUi, openCards } = require('./_ui_helper.js');
const { multiViewBoxDxf, manyShapesDxf, crossViewDxf } = require('./_dxf_writer.js');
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
const CROSS_DXF = path.join(OUT, 'cross_views.dxf');
fs.writeFileSync(CROSS_DXF, crossViewDxf().toString());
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
            // 右端（X がいちばん大きい所）での、いちばん高い点（斜めの面が出ているかを見分ける）
            const zAtMaxX = Math.max(...pts.filter((p) => p[0] > mx[0] - 1).map((p) => p[2]));
            return { name: b.name, min: mn.map(r), max: mx.map(r), topFront: r(topFront), topBack: r(topBack), zAtMaxX: r(zAtMaxX), assumed: b.isAssumed };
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
  // 開発中に 1 つの区分だけを動かすとき: ONLY_SECTION=N node e2e_multiview.js <port>
  const ONLY = process.env.ONLY_SECTION || '';
  const section = async (name, fn) => { if (ONLY && name !== ONLY) return; try { await fn(); } catch (e) { ok(`${name}: 試験が最後まで動く`, false, e.message); } };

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

  // =====================================================================================
  // M. 線が交わる図・T 字でつながる図（平面図の無い外形図）: 図の外形 S#・領域 R#（V8.14）
  // =====================================================================================
  await section('M', async () => {
    const T = await open(); const { page, S } = T;
    await page.addInitScript(() => {
      window.__ft = [];
      const ft = CanvasRenderingContext2D.prototype.fillText;
      CanvasRenderingContext2D.prototype.fillText = function (t, ...a) { window.__ft.push(String(t)); return ft.call(this, t, ...a); };
    });
    await page.reload(); await page.waitForTimeout(800);
    await T.loadDxf(CROSS_DXF);
    ok('（前提）端点どうしがつながった輪郭は、台の 3 個だけ', /L:3 \/ N:0 \/ T:0/.test(await T.txt('dxf-struct-badge')), await T.txt('dxf-struct-badge'));
    let note = await T.note();
    ok('M1 カード 1 に、図の外形 S1〜S4 と領域 R1〜R7 を見つけたことを書く', /図の外形 S1〜S4（赤い破線） \/ 領域 R1〜R7（紫）/.test(note) && /正面図・側面図として押し出して作れます/.test(note), note.slice(0, 260));
    ok('M1 すき間をふさいだ外形を知らせる（S3・1 か所。この形から作る部品は仮定モデル）', /すき間をふさぎました S3（1 か所） は、線の切れ目をまっすぐ結んでふさいだ形です/.test(note) && /黄色い点線/.test(note) && /仮定モデルになります/.test(note) && /実物でも開いている所（切り欠き・溝など）なら、ふさぐ前の形 S4（S3 のふさぐ前） を使ってください/.test(note), note.slice(note.indexOf('すき間'), note.indexOf('すき間') + 240));
    const cnt = (sel) => page.locator(sel).count();
    ok('M1 2D に S1〜S4 の外形と札、R1〜R7 の領域と札、ふさいだ所の印を描く', await cnt('path.auto-shape[data-autoid^="S"]') === 4 && await cnt('g.auto-badge[data-autoid^="S"]') === 4 && await cnt('path.auto-shape[data-autoid^="R"]') === 7 && await cnt('g.auto-badge[data-autoid^="R"]') === 7 && await cnt('line[data-gap-close="S3"]') === 1,
      JSON.stringify([await cnt('path.auto-shape[data-autoid^="S"]'), await cnt('path.auto-shape[data-autoid^="R"]'), await cnt('line[data-gap-close="S3"]')]));
    await page.uncheck('#chkShowRegions'); await page.waitForTimeout(200);
    ok('M1 「外形・領域 (S/R)」のチェックを外すと、S# / R# を隠す（L# は残る）', await cnt('[data-autoid^="S"]') === 0 && await cnt('[data-autoid^="R"]') === 0 && await cnt('path.auto-shape[data-autoid^="L"]') === 3);
    await page.check('#chkShowRegions'); await page.waitForTimeout(200);

    const p = await T.copyPrompt();
    const vo = p.payload.viewOutlines || [], rg = p.payload.regions || [];
    ok('M1 指示文のデータ: 図の外形 4 個（正面図 2000×1100・側面図 1050×1100・詳細図 800×350 と、そのふさぐ前の形）', vo.length === 4 && vo.map((o) => `${o.id}:${o.wRaw}x${o.hRaw}`).join() === 'S1:2000x1100,S2:1050x1100,S3:800x350,S4:800x350' && vo[3].beforeClosingOf === 'S3' && !('closedGaps' in vo[3]), JSON.stringify(vo));
    ok('M1 指示文のデータ: S1 は 12 辺・fill 0.89（四角でない）。S3 は closedGaps 1', vo[0].segs === 12 && vo[0].fill === 0.89 && vo[2].closedGaps === 1 && !('closedGaps' in vo[0]), JSON.stringify([vo[0], vo[2]]));
    const duct = rg.find((r) => r.wRaw === 300 && r.hRaw === 700), stub = rg.find((r) => r.wRaw === 200 && r.hRaw === 300);
    ok('M1 指示文のデータ: 領域 7 個。斜めのダクト（300×700・fill 0.79・S1 の中）と、側面の箱（200×300・S2 の中）がある', rg.length === 7 && Boolean(duct) && duct.fill === 0.79 && duct.in === 'S1' && duct.minX === 1700 && duct.minY === 300 && Boolean(stub) && stub.in === 'S2', JSON.stringify(rg));
    ok('M1 すき間をふさいだ外形のことを、AI にも伝える（readNotes）', /S3 は、線のすき間をツールがまっすぐ結んでふさいだ外形です（使う部品は isAssumed を true にすること）/.test(p.payload.meta.readNotes || ''), p.payload.meta.readNotes);
    ok('M1 指示文: S# / R# の説明と、直方体だけで組まないことを書く', /viewOutlines の S# は「図の外形」/.test(p.head) && /sourceId に L# \/ S# \/ R# のどれかを指定/.test(p.head) && /直方体を積み上げるだけの回答にしないこと/.test(p.head));
    await page.evaluate(() => { window.__ft = []; });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#btnDownloadPng')]);
    await dl.saveAs(path.join(OUT, 'cross_views_ai.png'));
    await page.waitForTimeout(300);
    const ft = await page.evaluate(() => window.__ft);
    const sBox = async (id) => page.locator(`g.auto-badge[data-autoid="${id}"] rect`).boundingBox();
    const b3 = await sBox('S3'), b4 = await sBox('S4');
    ok('M1 ふさいだ外形 S3 と、ふさぐ前の形 S4 の札は、重ならない（S4 は S3 の右どなり）', b3 && b4 && b4.x >= b3.x + b3.width && Math.abs(b4.y - b3.y) < 1, JSON.stringify([b3, b4]));
    ok('M1 番号付きの図に、S1〜S4 と R1〜R7 の札がある。見出しにも書く', ['S1', 'S2', 'S3', 'S4', 'R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'].every((id) => ft.includes(id)) && ft.some((t) => /図の外形\(赤の破線\): S1〜S4 \/ 領域\(紫\): R1〜R7/.test(t)), ft.filter((t) => /^[SR]\d|AI に渡す/.test(t)).join(' , ').slice(0, 240));

    // --- M2: S# / R# を、正面図・側面図として押し出す
    const WHOLE = { name: '全体', kind: 'EXTRUDE_LOOP', sourceId: 'S1', workPlane: 'XZ', xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 800, isAssumed: false };
    const DUCT = { name: 'ダクト', kind: 'EXTRUDE_LOOP', sourceId: duct.id, workPlane: 'XZ', xMm: 1700, yMm: 200, zStartMm: 300, extrudeMm: 400, isAssumed: false };
    const STUB = { name: '側面の箱', kind: 'EXTRUDE_LOOP', sourceId: stub.id, workPlane: 'YZ', xMm: 500, yMm: 800, zStartMm: 600, extrudeMm: 300, isAssumed: false };
    const cross = (o) => recipeOf(Object.assign({ scaleBasis: '正面図の全長 2,000 ÷ S1.wRaw 2000 = 1.0', originLoopId: 'S1', extractionId: p.xid, flanges: [] }, o));
    await T.paste(cross({ bodies: [WHOLE, DUCT, STUB] }));
    await T.waitBuilt();
    let rows = await T.bodies();
    ok('M2 部品の行に「輪郭 S1（正面図として奥へ）」などと書く。確定のまま（すき間の無い形）', /輪郭 S1（正面図として奥へ）/.test(rows[0]) && new RegExp(`輪郭 ${duct.id}（正面図として奥へ）`).test(rows[1]) && new RegExp(`輪郭 ${stub.id}（側面図として右へ）`).test(rows[2]) && rows.every((r) => /確定/.test(r) && !/仮定モデル|すき間をふさいだ形|輪郭なし/.test(r)), rows.map((r) => r.slice(0, 70)).join(' | '));
    const dims = await T.txt('dims-readout-box');
    ok('M2 3D の外形 = 2,000 × 1,000 × 1,100 mm', /2,000 × 1,000 × 1,100/.test(dims), dims.replace(/\s+/g, ' ').slice(0, 90));
    let done = (await page.evaluate(() => window.__done)).pop();
    const by = (n) => done.find((b) => b.name === n);
    const ext = (n) => JSON.stringify([by(n).min, by(n).max]);
    ok('M2 全体（正面図の外形 S1 を奥へ 800）: X 0〜2000 / Y 0〜800 / Z 0〜1100。右端の高さは 700（斜めのダクトの形がそのまま出る。箱ではない）', ext('全体') === JSON.stringify([[0, 0, 0], [2000, 800, 1100]]) && by('全体').zAtMaxX === 700, ext('全体') + ' zAtMaxX=' + by('全体').zAtMaxX);
    ok('M2 ダクト（領域を奥へ 400）: X 1700〜2000 / Y 200〜600 / Z 300〜1000。右端の高さは 700', ext('ダクト') === JSON.stringify([[1700, 200, 300], [2000, 600, 1000]]) && by('ダクト').zAtMaxX === 700, ext('ダクト') + ' zAtMaxX=' + by('ダクト').zAtMaxX);
    ok('M2 側面の箱（側面図の領域を右へ 300）: X 500〜800 / Y 800〜1000 / Z 600〜900', ext('側面の箱') === JSON.stringify([[500, 800, 600], [800, 1000, 900]]), ext('側面の箱'));
    ok('M2 使っている S# / R# は、「外形・領域」のチェックを外しても 2D に残る', await (async () => { await page.uncheck('#chkShowRegions'); await page.waitForTimeout(200); const n = [await cnt('path.auto-shape[data-autoid="S1"]'), await cnt(`path.auto-shape[data-autoid="${duct.id}"]`), await cnt('path.auto-shape[data-autoid="S2"]')]; await page.check('#chkShowRegions'); return n.join() === '1,1,0'; })());

    // --- M3: すき間をふさいだ形は、AI が確定と答えても仮定モデル
    const n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(cross({ bodies: [WHOLE, { name: '詳細図の箱', kind: 'EXTRUDE_LOOP', sourceId: 'S3', workPlane: 'XZ', xMm: 0, yMm: 1000, zStartMm: 0, extrudeMm: 200, isAssumed: false }] }));
    await page.waitForFunction((n) => window.__done.length > n, n0, { timeout: 180000 });
    await page.waitForTimeout(500);
    rows = await T.bodies();
    const card3 = (await T.txt('card-step3')).replace(/\s+/g, ' ');
    ok('M3 すき間をふさいだ外形 S3 から作る部品は、仮定モデルにして札を付ける（S1 の部品は確定のまま）', /すき間をふさいだ形/.test(rows[1]) && /仮定モデル/.test(rows[1]) && !/仮定モデル/.test(rows[0]), rows.map((r) => r.slice(0, 80)).join(' | '));
    ok('M3 仮定の理由を画面に書く／確定 STEP は保存できない', /線のすき間をツールがまっすぐ結んでふさいだ形を使っている部品があります/.test(card3) && await page.locator('#btnSaveVerifiedStep').isDisabled() && !(await page.locator('#btnSaveAssumedStep').isDisabled()));
    done = (await page.evaluate(() => window.__done)).pop();
    ok('M3 ふさいだ形（800×350 の四角）で 3D になる: X 0〜800 / Y 1000〜1200 / Z 0〜350', ext('詳細図の箱') === JSON.stringify([[0, 1000, 0], [800, 1200, 350]]) && by('詳細図の箱').assumed === true, ext('詳細図の箱'));
    // ふさぐ前の形（図面の線どおり）は、仮定にしない
    const n0b = (await page.evaluate(() => window.__done)).length;
    await T.paste(cross({ bodies: [WHOLE, { name: '詳細図の箱', kind: 'EXTRUDE_LOOP', sourceId: 'S3', workPlane: 'XZ', xMm: 0, yMm: 1000, zStartMm: 0, extrudeMm: 200, isAssumed: false }, { name: 'ふさぐ前', kind: 'EXTRUDE_LOOP', sourceId: 'S4', workPlane: 'XZ', xMm: 0, yMm: 1500, zStartMm: 0, extrudeMm: 200, isAssumed: false }] }));
    await page.waitForFunction((n) => window.__done.length > n, n0b, { timeout: 180000 });
    await page.waitForTimeout(500);
    rows = await T.bodies();
    ok('M3 ふさぐ前の形 S4（図面の線どおり）から作る部品は、確定のまま（札も付かない）', /輪郭 S4（正面図として奥へ）/.test(rows[2]) && /確定/.test(rows[2]) && !/仮定モデル|すき間をふさいだ形/.test(rows[2]) && /仮定モデル/.test(rows[1]), rows.map((r) => r.slice(0, 60)).join(' | '));
    await page.locator('[data-b-del="2"]').click(); await page.waitForTimeout(300);
    await page.locator('[data-b-ass="1"]').click(); await page.waitForTimeout(300);
    ok('M3 人が確かめて「確定」に切り替えることはできる', /確定/.test((await T.bodies())[1]) && !/仮定モデル/.test((await T.bodies())[1]));

    // --- M4: 2D で選んだ S# / R# を手で部品にする・押し出す向きを変える
    await page.locator(`g.auto-badge[data-autoid="${duct.id}"]`).dispatchEvent('click'); await page.waitForTimeout(400);
    ok('M4 領域の札を押すと、説明と「＋ 上へ押し出す／正面図として奥へ／側面図として右へ」が出る', new RegExp(`領域 ${duct.id}`).test(await T.txt('popTitle')) && /線で囲まれた領域です（S1 の中）/.test(await T.txt('popBody')) && await cnt('#popActions [data-pop-add]') === 3, await T.txt('popBody'));
    await page.click('#popActions [data-pop-add="XZ"]'); await page.waitForTimeout(400);
    rows = await T.bodies();
    const iNew = rows.length - 1;
    ok('M4 ほかの部品を手で足しても、人が確定にした「すき間をふさいだ形」の部品は、確定のまま', /確定/.test(rows[1]) && !/仮定モデル/.test(rows[1]) && /すき間をふさいだ形/.test(rows[1]), rows[1].slice(0, 90));
    ok('M4 「正面図として奥へ」で、仮定モデルの部品が増える。置く位置は、その図の外形の左下からの位置（X 1700 / Z 300）', rows.length === 3 && new RegExp(`輪郭 ${duct.id}（正面図として奥へ）`).test(rows[iNew]) && /仮定モデル/.test(rows[iNew]) && await page.locator(`[data-b-x="${iNew}"]`).inputValue() === '1700' && await page.locator(`[data-b-z="${iNew}"]`).inputValue() === '300' && await page.locator(`[data-b-ext="${iNew}"]`).inputValue() === '', rows[iNew].slice(0, 200));
    await page.click('#btnBuild3D'); await page.waitForTimeout(900);
    ok('M4 押し出す長さを入れるまでは、3D を作らずに止まる', /押し出す長さが未入力/.test(S.ui.join(' ') + (await T.status())), (await T.status()).slice(0, 120));
    await page.locator(`[data-b-ext="${iNew}"]`).fill('500'); await page.locator(`[data-b-ext="${iNew}"]`).dispatchEvent('change');
    const n1 = (await page.evaluate(() => window.__done)).length;
    await page.click('#btnBuild3D');
    await page.waitForFunction((n) => window.__done.length > n, n1, { timeout: 180000 });
    await page.waitForTimeout(500);
    done = (await page.evaluate(() => window.__done)).pop();
    const added = done[done.length - 1];
    ok('M4 手で足した部品が 3D になる: X 1700〜2000 / Y 0〜500 / Z 300〜1000', JSON.stringify([added.min, added.max]) === JSON.stringify([[1700, 0, 300], [2000, 500, 1000]]) && added.assumed === true, JSON.stringify(added));
    await page.selectOption(`[data-b-wp="${iNew}"]`, 'YZ'); await page.waitForTimeout(300);
    rows = await T.bodies();
    ok('M4 部品の行で、押し出す向きを「右へ（側面図の形）」に変えられる', new RegExp(`輪郭 ${duct.id}（側面図として右へ）`).test(rows[iNew]) && /仮定モデル/.test(rows[iNew]), rows[iNew].slice(0, 120));
    await page.selectOption('[data-b-wp="0"]', 'XY'); await page.waitForTimeout(300);
    rows = await T.bodies();
    ok('M4 確定の部品の向きを変えると、仮定モデルに戻る（人が確かめ直す）', /輪郭 S1 /.test(rows[0] + ' ') && !/正面図として奥へ/.test(rows[0]) && /仮定モデル/.test(rows[0]) && /高さ \/ 長さ/.test(rows[0]), rows[0].slice(0, 120));
    ok('M4 向きを「上へ」に変えても、押し出す長さ（800）を高さに流用しない（高さは空欄。入れるまで 3D を作らない）', await page.locator('[data-b-h="0"]').inputValue() === '' && /押し出す向きを画面で変更/.test(rows[0]), await page.locator('[data-b-h="0"]').inputValue());
    await page.click('#btnBuild3D'); await page.waitForTimeout(900);
    ok('M4 高さが空欄のままでは、3D を作らずに止まる', /高さが未入力/.test(S.ui.join(' ') + (await T.status())), (await T.status()).slice(0, 120));
    await page.selectOption('[data-b-wp="0"]', 'XZ'); await page.waitForTimeout(300);
    ok('M4 「上へ」から「奥へ」に戻しても、前の値は戻さない（押し出す長さは空欄。入れるまで 3D を作らない）', await page.locator('[data-b-ext="0"]').inputValue() === '' && await page.locator('[data-b-x="0"]').inputValue() === '0');
    // 「奥へ」（長さ 800・位置 X 300 / Y 50・裏返し）→「右へ」: 奥行の長さを幅に流用しない。位置と裏返しも引き継がない
    await page.fill('[data-b-ext="0"]', '800'); await page.locator('[data-b-ext="0"]').dispatchEvent('change');
    await page.fill('[data-b-x="0"]', '300'); await page.locator('[data-b-x="0"]').dispatchEvent('change');
    await page.fill('[data-b-y="0"]', '50'); await page.locator('[data-b-y="0"]').dispatchEvent('change');
    await page.locator('[data-b-mir="0"]').check(); await page.waitForTimeout(300);
    await page.selectOption('[data-b-wp="0"]', 'YZ'); await page.waitForTimeout(300);
    ok('M4 「奥へ」から「右へ」に変えると、押し出す長さは空欄・位置は仮の値（X 0 / Y 0）・裏返しは外れる', await page.locator('[data-b-ext="0"]').inputValue() === '' && await page.locator('[data-b-x="0"]').inputValue() === '0' && await page.locator('[data-b-y="0"]').inputValue() === '0' && !(await page.locator('[data-b-mir="0"]').isChecked()), [await page.locator('[data-b-ext="0"]').inputValue(), await page.locator('[data-b-x="0"]').inputValue(), await page.locator('[data-b-y="0"]').inputValue()].join());
    await page.click('#btnBuild3D'); await page.waitForTimeout(900);
    ok('M4 その状態では 3D を作らずに止まる（押し出す長さが未入力）', /押し出す長さが未入力/.test(S.ui.join(' ') + (await T.status()) + (await T.bodies())[0]), (await T.status()).slice(0, 120));

    // --- M5: 部品が使っている外形の形が変わったら、止まる（囲む四角が同じでも）
    await T.paste(cross({ bodies: [WHOLE] }));
    await page.waitForTimeout(1500);
    ok('（前提）S1 を使う確定の部品が 1 つ', /確定/.test((await T.bodies())[0]) && !/指す図形が変わりました/.test((await T.bodies())[0]));
    const pjPath = path.join(OUT, 'cross_work.json');
    const [dlWork] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveWork')]);
    await dlWork.saveAs(pjPath);
    const work = JSON.parse(fs.readFileSync(pjPath, 'utf8'));
    const sig = work.v8Recipe.bodies[0].refSig;
    ok('M5 作業ファイルに、外形の指紋として 囲む四角のほかに 面積・辺の数・ふさいだ数 を残す', sig && sig.kind === 'LOOP' && sig.w === 2000 && sig.h === 1100 && sig.a === 1965000 && sig.n === 12 && sig.g === 0, JSON.stringify(sig));
    const loadWork = async (mut, name) => {
      const w = JSON.parse(JSON.stringify(work)); mut(w.v8Recipe.bodies[0].refSig);
      const f = path.join(OUT, name); fs.writeFileSync(f, JSON.stringify(w));
      await page.setInputFiles('#projectFileInput', f); await page.waitForTimeout(1200);
      return (await T.bodies())[0] || '';
    };
    let row0 = await loadWork(() => {}, 'cross_work_same.json');
    ok('M5 そのまま開き直せば、止まらない', !/指す図形が変わりました/.test(row0) && /確定/.test(row0), row0.slice(0, 100));
    row0 = await loadWork((s) => { s.a = 2200000; s.n = 4; }, 'cross_work_shape.json');
    ok('M5 囲む四角は同じでも、形（面積・辺の数）が違えば「指す図形が変わりました」で止まる', /指す図形が変わりました/.test(row0), row0.slice(0, 120));
    await page.click('#btnBuild3D'); await page.waitForTimeout(900);
    ok('M5 その状態では 3D を作らない', /3D にできない部品/.test(await T.status()), (await T.status()).slice(0, 100));
    row0 = await loadWork((s) => { s.g = 1; }, 'cross_work_gap.json');
    ok('M5 形は同じでも、ふさいだすき間の数が違えば止まる（確定のまま すき間をふさいだ形にすり替わらない）', /指す図形が変わりました/.test(row0), row0.slice(0, 120));
    row0 = await loadWork((s) => { s.a = 'x'; }, 'cross_work_broken.json');
    ok('M5 面積などの項目が壊れた指紋は、合わないものとして止まる（囲む四角だけの照合に落とさない）', /指す図形が変わりました/.test(row0), row0.slice(0, 120));
    row0 = await loadWork((s) => { delete s.a; delete s.n; delete s.g; }, 'cross_work_old.json');
    ok('M5 古い作業ファイル（指紋が囲む四角だけ）は、これまでどおり開ける', !/指す図形が変わりました/.test(row0), row0.slice(0, 100));
    await page.locator('g.auto-badge[data-autoid="S3"]').dispatchEvent('click'); await page.waitForTimeout(400);
    ok('M4 すき間をふさいだ外形の札を押すと、ふさいだ数と場所の見方を書く', /図の外形 S3/.test(await T.txt('popTitle')) && /すき間をふさぎました/.test(await T.txt('popBody')) && /線の切れ目 1 か所/.test(await T.txt('popBody')), await T.txt('popBody'));
    ok('M ページのエラー 0 件・外部への通信 0 件', S.errors.length === 0 && S.ext.length === 0, S.errors.concat(S.ext).join(' | '));
    await T.ctx.close();
  });

  // =====================================================================================
  // N: ファイルを添付できて、プログラムを実行できる AI 向け（V8.15）
  //    Ⓐ 図面データ（.txt）／Ⓑ 添付用の指示文／AI が座標で答えた形 P#
  // =====================================================================================
  await section('N', async () => {
    const T = await open(); const { page, S } = T;
    await T.loadDxf(CROSS_DXF);
    const base = await T.copyPrompt();
    const xid = base.xid;

    // --- N1: Ⓐ 図面データ
    const [dlData] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveAiData')]);
    const dataPath = path.join(OUT, 'cross_data.txt'); await dlData.saveAs(dataPath);
    const raw = fs.readFileSync(dataPath, 'utf8');
    const data = JSON.parse(raw);
    ok('N1 Ⓐ のファイル名は drawing_data_<照合用の番号>.txt（図面のファイル名を含めない。本物の .txt）', dlData.suggestedFilename() === `drawing_data_${xid}.txt`, dlData.suggestedFilename());
    ok('N1 図面データは 1 つの JSON。形式の名前・照合用の番号・項目の説明が入る', data.format === 'dxf_step_v8_drawing_data' && data.version === 1 && data.meta.extractionId === xid && /lines=\[x1,y1,x2,y2/.test(data.meta.note));
    ok('N1 表示中の線の全部（31 本）が、座標で入る', Array.isArray(data.lines) && data.lines.length === 31 && data.lines.every((l) => l.length === 5 && l.slice(0, 4).every(Number.isFinite)), data.lines.length);
    ok('N1 斜めのダクトの線 (2000,700)-(1700,1000) が入っている', data.lines.some((l) => l[0] === 2000 && l[1] === 700 && l[2] === 1700 && l[3] === 1000));
    const s1 = data.viewOutlines.find((o) => o.id === 'S1');
    ok('N1 ツールが見つけた輪郭（L# / S# / R#）は、頂点 pts 付きで入る（S1 は 12 点）', data.bodyLoops.length === 3 && data.viewOutlines.length === 4 && data.regions.length === 7 && s1.pts.length === 12 && data.regions.every((r) => r.pts.length >= 4) && data.bodyLoops.every((l) => l.pts.length === 4), JSON.stringify(s1));
    ok('N1 図面の文字は、位置付きで入る', data.drawingTexts.some((t) => t.text === '正面図' && Number.isFinite(t.x)) && data.drawingTexts.some((t) => t.text === '2000'));
    ok('N1 レイヤー名・図面のファイル名は入れない', !/_cross_views|cross_views\.dxf/.test(raw) && !('layers' in data));
    ok('N1 画面に、ファイル名・大きさ・件数を出す', /保存しました/.test(await T.txt('attach-status')) && /線 31/.test(await T.txt('attach-status')) && /L:3, S:4, R:7/.test(await T.txt('attach-status')), await T.txt('attach-status'));

    // --- N1: Ⓑ 添付用の指示文
    await page.click('#btnCopyAttachPrompt');
    await page.waitForFunction(() => /コピー完了/.test(document.getElementById('attach-status').textContent), null, { timeout: 15000 });
    const ap = S.lastPrompt;
    ok('N1 Ⓑ を押すと、Ⓑ に済み印が付く', /✓/.test(await page.locator('#btnCopyAttachPrompt').innerText()), await page.locator('#btnCopyAttachPrompt').innerText());
    ok('N1 Ⓑ の指示文に、ファイルの件数を書く（AI が、最後まで読めたかを数で確かめる）', /lines 31 本・arcs 0 本・circles 0 個/.test(ap) && /合わないときは、ファイルを最後まで読めていません/.test(ap));
    ok('N1 Ⓑ の指示文: プログラムで読むこと・読めなければ作らないこと・進め方・自分で形を決める書き方（P#）が入る', /必ずプログラム（Python など）で読み込んで解析/.test(ap) && /レシピを作らずに、そのことだけを答えてください/.test(ap) && /【進め方（プログラムで、この順に）】/.test(ap) && /A-2\. 自分で形を決める（shapes の P#）/.test(ap) && /"shapes": \[/.test(ap) && ap.includes(`drawing_data_${xid}.txt`));
    ok('N1 Ⓑ の指示文に、図面のデータは入れない（短い）。照合用の番号と、ツールの指示文の目印は入る', !/【DXF抽出サマリJSON】/.test(ap) && !/"bodyLoops"/.test(ap) && ap.length < 14000 && ap.includes(`"extractionId": "${xid}"`) && /__V8_DXF_PROMPT_MARKER__/.test(ap), ap.length);
    ok('N1 これまでの ① の指示文は変わらない（添付用の説明は入らない）', !/A-2\. 自分で形を決める/.test(base.prompt) && !/"shapes"/.test(base.prompt) && /【DXF抽出サマリJSON】/.test(base.prompt));
    await T.paste(ap);
    ok('N1 添付用の指示文そのものを貼っても、回答としては読み込まない', /ツールが作った指示文です/.test(await T.txt('ai-parse-status')), await T.txt('ai-parse-status'));

    // --- N2: AI が座標で答えた形 P#（辺が全部、図面の線の上）
    const rec = (o) => recipeOf(Object.assign({ scaleBasis: '正面図の全長 2,000 ÷ S1.wRaw 2000 = 1.0', originLoopId: 'S1', extractionId: xid, flanges: [] }, o));
    const P_BODY = { id: 'P1', points: [[100, 100], [1700, 100], [1700, 1100], [100, 1100], [100, 100]], note: '本体' };
    const P_DUCT = { id: 'P2', points: [[1700, 300], [2000, 300], [2000, 700], [1700, 1000]], note: '斜めのダクト' };
    const B_BODY = { name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'P1', workPlane: 'XZ', xMm: 100, yMm: 0, zStartMm: 100, extrudeMm: 800, isAssumed: false };
    const B_DUCT = { name: 'ダクト', kind: 'EXTRUDE_LOOP', sourceId: 'P2', workPlane: 'XZ', xMm: 1700, yMm: 200, zStartMm: 300, extrudeMm: 400, isAssumed: false };
    let n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(rec({ shapes: [P_BODY, P_DUCT], bodies: [B_BODY, B_DUCT] }));
    await page.waitForFunction((n) => window.__done.length > n, n0, { timeout: 180000 });
    await page.waitForTimeout(500);
    let done = (await page.evaluate(() => window.__done)).pop();
    let rows = await T.bodies();
    ok('N2 P# を使う部品が、指定の位置・長さで 3D になる（本体 X100〜1700 / Z100〜1100、ダクト X1700〜2000 / Y200〜600 / Z300〜1000）', done.length === 2 && JSON.stringify([done[0].min, done[0].max]) === JSON.stringify([[100, 0, 100], [1700, 800, 1100]]) && JSON.stringify([done[1].min, done[1].max]) === JSON.stringify([[1700, 200, 300], [2000, 600, 1000]]), JSON.stringify(done));
    ok('N2 斜めの面が、座標どおりに出る（ダクトの右端の高さは 700）', done[1].zAtMaxX === 700, done[1].zAtMaxX);
    ok('N2 辺が全部、図面の線の上にある P# の部品は、AI の答えどおり確定（札「AI が座標で答えた形」が付く）', rows.every((r) => /AI が座標で答えた形/.test(r) && /確定/.test(r) && !/仮定モデル|図面に無い辺/.test(r)), rows.map((r) => r.slice(0, 70)).join(' | '));
    const cnt = (sel) => page.locator(sel).count();
    ok('N2 2D に、P1・P2 の形（緑）と札を描く。黄色い点線は無い', await cnt('path.auto-shape[data-autoid="P1"]') === 1 && await cnt('path.auto-shape[data-autoid="P2"]') === 1 && await cnt('g.auto-badge[data-autoid="P2"]') === 1 && await cnt('line[data-gap-close="P1"]') === 0 && await cnt('line[data-gap-close="P2"]') === 0);
    await page.locator('g.auto-badge[data-autoid="P2"]').dispatchEvent('click'); await page.waitForTimeout(400);
    ok('N2 P# の札を押すと、AI が座標で答えた形であること・図面の線と照らした結果を書く', /AI が座標で答えた形 P2/.test(await T.txt('popTitle')) && /斜めのダクト/.test(await T.txt('popBody')) && /全部の辺が図面の線の上/.test(await T.txt('popBody')), await T.txt('popBody'));

    // --- N3: 図面の線に乗っていない辺のある P#
    const P_HALF = { id: 'P3', points: [[100, 100], [900, 100], [900, 600], [100, 600]], note: '本体の下半分（上の辺は図面に無い）' };
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(rec({ shapes: [P_BODY, P_HALF], bodies: [B_BODY, { name: '下半分', kind: 'EXTRUDE_LOOP', sourceId: 'P3', workPlane: 'XZ', xMm: 100, yMm: 900, zStartMm: 100, extrudeMm: 100, isAssumed: false }] }));
    await page.waitForFunction((n) => window.__done.length > n, n0, { timeout: 180000 });
    await page.waitForTimeout(500);
    rows = await T.bodies();
    ok('N3 【安全】図面の線に乗っていない辺のある P# の部品は、AI が確定と答えても仮定モデルにする（札「図面に無い辺 1 本」）', /確定/.test(rows[0]) && !/仮定モデル/.test(rows[0]) && /仮定モデル/.test(rows[1]) && /図面に無い辺 1 本/.test(rows[1]), rows.map((r) => r.slice(0, 80)).join(' | '));
    ok('N3 理由を「仮定」の一覧に書く。2D では、その辺を黄色い点線で示す', /図面の線に乗っていない辺のあるもの/.test(await T.txt('recipe-notes-box').catch(() => '') + (await page.locator('#card-step3').innerText())) && await cnt('line[data-gap-close="P3"]') === 1 && await cnt('line[data-gap-close="P1"]') === 0);
    ok('N3 確定 STEP は保存できない（仮定の部品があるため）', await page.locator('#btnSaveVerifiedStep').isDisabled());
    await page.locator('g.auto-badge[data-autoid="P3"]').dispatchEvent('click'); await page.waitForTimeout(400);
    ok('N3 札を押すと、図面に無い辺の数と、確かめ方を書く', /図面に無い辺 1 本/.test(await T.txt('popBody')) && /黄色い点線/.test(await T.txt('popBody')), await T.txt('popBody'));

    // --- N4: 使えない形・書き方の誤り
    const tryBad = async (shapes, bodies) => { await T.paste(rec({ shapes, bodies })); await page.waitForTimeout(600); await page.click('#btnBuild3D'); await page.waitForTimeout(900); return { st: await T.status(), parse: await T.txt('ai-parse-status'), rows: await T.bodies(), ui: S.ui.join(' ') }; };
    let r = await tryBad([{ id: 'P1', points: [[100, 100], [1700, 1100], [1700, 100], [100, 1100]] }], [B_BODY]);
    ok('N4 辺どうしが交わる形は使わない: 理由を出して、3D を作らない', /3D にできない部品/.test(r.st) && /AI が座標で答えた形 P1 は使えません: 辺どうしが交わっています/.test(r.ui + r.rows.join(' ')), (r.rows[0] || '').slice(0, 160));
    r = await tryBad([{ id: 'P1', points: [[100, 100], [99999, 100], [100, 1100]] }], [B_BODY]);
    ok('N4 図面の範囲の外に出る形は使わない', /3D にできない部品/.test(r.st) && /図面の範囲の外/.test(r.ui + r.rows.join(' ')), (r.rows[0] || '').slice(0, 160));
    r = await tryBad([{ id: 'P1', points: [[100, 100], ['1700', 100], [100, 1100]] }], [B_BODY]);
    ok('N4 頂点が数値でない形は使わない', /3D にできない部品/.test(r.st) && /数値でないものがあります/.test(r.ui + r.rows.join(' ')), (r.rows[0] || '').slice(0, 160));
    r = await tryBad([P_BODY], [Object.assign({}, B_BODY, { sourceId: 'P9' })]);
    ok('N4 shapes に無い P# を指す部品は、3D を作らない', /3D にできない部品/.test(r.st) && /形 P9 が、AI の回答の shapes にありません/.test(r.ui + r.rows.join(' ')), (r.rows[0] || '').slice(0, 160));
    const before = (await T.bodies()).join('|');
    await T.paste(rec({ shapes: [{ id: 'Q1', points: [[0, 0], [1, 0], [0, 1]] }], bodies: [B_BODY] }));
    ok('N4 id の書き方が違う shapes は、回答ごと読み込まない（理由を出す。いまの内容は変えない）', /shapes の id "Q1" は使えません/.test(await T.txt('ai-parse-status')) && (await T.bodies()).join('|') === before, await T.txt('ai-parse-status'));
    await T.paste(rec({ shapes: [P_BODY, P_BODY], bodies: [B_BODY] }));
    ok('N4 同じ id が 2 つある shapes は、回答ごと読み込まない', /同じ id（P1）が 2 つあります/.test(await T.txt('ai-parse-status')), await T.txt('ai-parse-status'));

    // --- N5: 作業を保存して開き直しても、P# の形はそのまま
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(rec({ shapes: [P_BODY, P_DUCT, P_HALF], bodies: [B_BODY, B_DUCT, { name: '下半分', kind: 'EXTRUDE_LOOP', sourceId: 'P3', workPlane: 'XZ', xMm: 100, yMm: 900, zStartMm: 100, extrudeMm: 100, isAssumed: true }] }));
    await page.waitForFunction((n) => window.__done.length > n, n0, { timeout: 180000 });
    await page.waitForTimeout(500);
    const rowsSaved = (await T.bodies()).join('|');
    const [dlW] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveWork')]);
    const wPath = path.join(OUT, 'cross_work_shapes.json'); await dlW.saveAs(wPath);
    const work = JSON.parse(fs.readFileSync(wPath, 'utf8'));
    ok('N5 作業ファイルに、shapes（P# の頂点）と、その形の指紋（図面に無い辺の数を含む）を残す', work.v8Recipe.shapes.length === 3 && work.v8Recipe.shapes[1].points.length === 4 && work.v8Recipe.bodies[2].refSig.g === 1 && work.v8Recipe.bodies[0].refSig.g === 0, JSON.stringify(work.v8Recipe.bodies.map((b) => b.refSig)));
    await page.setInputFiles('#projectFileInput', wPath); await page.waitForTimeout(1500);
    ok('N5 開き直しても、部品の行は保存したときと同じ（止まらない）', (await T.bodies()).join('|') === rowsSaved && !/指す図形が変わりました/.test(rowsSaved), (await T.bodies()).join('|').slice(0, 200));
    // 形の頂点が書き換えられた作業ファイル: 指紋が合わないので止まる
    const tam = JSON.parse(JSON.stringify(work)); tam.v8Recipe.shapes[1].points[2] = [2000, 500];
    const tPath = path.join(OUT, 'cross_work_shapes_tampered.json'); fs.writeFileSync(tPath, JSON.stringify(tam));
    await page.setInputFiles('#projectFileInput', tPath); await page.waitForTimeout(1500);
    rows = await T.bodies();
    ok('N5 P# の頂点が変わった作業ファイルは、「指す図形が変わりました」で止まる', /指す図形が変わりました/.test(rows[1]) && !/指す図形が変わりました/.test(rows[0]), (rows[1] || '').slice(0, 120));

    // --- N6: 【見直しの指摘】受け取ったときには使えなかった P# が、あとで使えるようになっても、黙って確定で作らない
    {
      const { crossViewDxf: mk, Dxf } = require('./_dxf_writer.js');
      const d2 = mk(); d2.layer('OTHER');
      d2.add(Dxf.rect('OTHER', 7000, 0, 300, 500));
      const p2 = path.join(OUT, 'cross_views_other.dxf'); fs.writeFileSync(p2, d2.toString());
      await T.loadDxf(p2);
      await page.evaluate(() => { const c = [...document.querySelectorAll('.chk-layer')].find((x) => x.dataset.layer === 'OTHER'); c.checked = false; c.dispatchEvent(new Event('change')); });
      await page.evaluate(() => document.getElementById('btnApplyFilterRedetect').click()); await page.waitForTimeout(900);
      await page.click('#btnCopyAttachPrompt');
      await page.waitForFunction(() => /コピー完了/.test(document.getElementById('attach-status').textContent), null, { timeout: 15000 });
      ok('N6 Ⓑ だけを押したとき、① の済み印は付かない（① の指示文はコピーしていない）', !/✓/.test(await page.locator('#btnCopyV8Prompt').innerText()) && /✓/.test(await page.locator('#btnCopyAttachPrompt').innerText()), await page.locator('#btnCopyV8Prompt').innerText());
      ok('N6 非表示にしたレイヤーの線は、Ⓑ の指示文の件数にも入らない（線 31 本のまま）', /lines 31 本/.test(S.lastPrompt));
      const xid2 = (await T.copyPrompt()).xid;
      // 非表示のレイヤーの線が無い所を囲む形（図面の範囲の外）を、確定として答える
      const P_FAR = { id: 'P1', points: [[7100, 0], [7250, 0], [7250, 400], [7100, 400]], note: '離れた箱（線は一部だけ）' };
      await T.paste(recipeOf({ scaleBasis: '正面図の全長 2,000 ÷ S1.wRaw 2000 = 1.0', originLoopId: 'S1', extractionId: xid2, flanges: [], shapes: [P_FAR], bodies: [{ name: '離れた箱', kind: 'EXTRUDE_LOOP', sourceId: 'P1', workPlane: 'XZ', xMm: 7100, yMm: 0, zStartMm: 0, extrudeMm: 100, isAssumed: false }] }));
      await page.waitForTimeout(800);
      let rw = await T.bodies();
      ok('N6 図面の範囲の外の P# は、受け取ったときは使えない（3D を作らない）', /AI が座標で答えた形 P1 は使えません/.test(rw.join(' ') + S.ui.join(' ')), (rw[0] || '').slice(0, 160));
      // レイヤーを表示に戻す → P1 は使える形になるが、辺の 2 本は図面に線が無い
      await page.evaluate(() => { const c = [...document.querySelectorAll('.chk-layer')].find((x) => x.dataset.layer === 'OTHER'); c.checked = true; c.dispatchEvent(new Event('change')); });
      await page.evaluate(() => document.getElementById('btnApplyFilterRedetect').click()); await page.waitForTimeout(1200);
      rw = await T.bodies();
      ok('N6 【安全】レイヤーを戻して P# が使えるようになっても、その部品は「指す図形が変わりました」で止まる（確定のまま 3D にしない）', /指す図形が変わりました/.test(rw[0]), (rw[0] || '').slice(0, 200));
      await page.click('#btnBuild3D'); await page.waitForTimeout(900);
      ok('N6 【安全】そのまま「3D を作る」を押しても、作らない', /3D にできない部品/.test(await T.status()), await T.status());
      // 【見直し 2】ほかの部品を手で足しても、止まっている部品の「止まり」は消えない
      await page.locator('g.auto-badge[data-autoid="L1"]').dispatchEvent('click'); await page.waitForTimeout(400);
      await page.locator('#popActions [data-pop-add="XY"], [data-pop-add="XY"]').first().click(); await page.waitForTimeout(700);
      rw = await T.bodies();
      ok('N6 【安全】ほかの部品を手で足しても、止まっている P# の部品は止まったまま（指紋を付け直さない）', rw.length === 2 && /指す図形が変わりました/.test(rw[0]) && !/指す図形が変わりました/.test(rw[1]), rw.map((x) => x.slice(0, 80)).join(' | '));
      // 指紋を消した作業ファイル（手で書き換えたもの）も、同じく止まる
      const [dlW2] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveWork')]);
      const w2 = path.join(OUT, 'cross_work_nosig.json'); await dlW2.saveAs(w2);
      const wk = JSON.parse(fs.readFileSync(w2, 'utf8'));
      wk.v8Recipe.bodies.forEach((b) => { delete b.refSig; b.isAssumed = false; });
      fs.writeFileSync(w2, JSON.stringify(wk));
      await page.setInputFiles('#projectFileInput', w2); await page.waitForTimeout(1500);
      rw = await T.bodies();
      ok('N6 【安全】指紋（refSig）を消して「確定」に書き換えた作業ファイルの部品は、止まる', /指す図形が変わりました/.test(rw[0]), (rw[0] || '').slice(0, 200));
    }

    // --- N7: 【見直しの指摘】原点にした P# に、図面に無い辺がある → 仮定の一覧に書く
    {
      await T.loadDxf(CROSS_DXF);
      const xid3 = (await T.copyPrompt()).xid;
      const n1 = (await page.evaluate(() => window.__done)).length;
      await T.paste(recipeOf({ scaleBasis: '正面図の全長 2,000 ÷ S1.wRaw 2000 = 1.0', originLoopId: 'P1', extractionId: xid3, flanges: [], shapes: [{ id: 'P1', points: [[50, 100], [900, 100], [900, 600], [50, 600]], note: '左に 50 はみ出した形' }], bodies: [{ name: '本体', kind: 'EXTRUDE_LOOP', sourceId: 'P1', workPlane: 'XZ', xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 100, isAssumed: false }] }));
      await page.waitForFunction((n) => window.__done.length > n, n1, { timeout: 180000 });
      await page.waitForTimeout(400);
      ok('N7 原点にした P# に図面に無い辺があるとき、仮定の一覧に「原点にした形…」を書く。部品は仮定モデル', /原点にした形（AI が座標で答えた形）に、図面の線に乗っていない辺があります/.test(await page.locator('#card-step3').innerText()) && /仮定モデル/.test((await T.bodies())[0]), (await T.bodies())[0].slice(0, 120));
    }
    ok('N ページのエラー 0 件・外部への通信 0 件', S.errors.length === 0 && S.ext.length === 0, S.errors.concat(S.ext).join(' | '));
    await T.ctx.close();
  });

  // =====================================================================================
  // O（V8.16）: 横向きのフランジ・円筒の位置、薄い板ばかりの回答の知らせ
  // =====================================================================================
  await section('O', async () => {
    const T = await open(); const { page, S } = T;
    await T.loadDxf(BOX_DXF);
    const p = await T.copyPrompt();
    // 平面図の中の円（直径 34）。原点（L1 の左下）から X 350 / Y 150 の位置
    const nz = p.payload.nozzleGroups.find((n) => Math.abs(n.diaRaw - 34) < 0.01);
    ok('（前提）平面図の円（直径 34）に N# が付いている', Boolean(nz), JSON.stringify(p.payload.nozzleGroups.slice(0, 3)));
    const BODY = { name: '本体', kind: 'BOX', xMm: 0, yMm: 0, zStartMm: 0, widthMm: 500, depthMm: 600, heightMm: 700, isAssumed: false };
    const FL = { tagNo: '1', name: '接続口', nozzleId: nz.id, standard: 'JIS', rating: '10K', nominalSize: '20A', facing: 'FF', hasBlindFlange: false, zBaseMm: 300, projectionLengthMm: 60, isAssumed: true };
    const flRows = async () => (await page.locator('#recipe-flanges-list .item-row').allInnerTexts()).map((s) => s.replace(/\s+/g, ' '));
    const last = async () => (await page.evaluate(() => window.__done)).pop();
    const waitNext = async (n) => { await page.waitForFunction((k) => window.__done.length > k, n, { timeout: 180000 }); await page.waitForTimeout(400); };
    const fl = (done) => done.find((b) => /接続口/.test(b.name));

    // --- O1: 横向き（-Y）で xMm / yMm があるフランジ: N# の位置ではなく、xMm / yMm に置く
    let n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY], flanges: [Object.assign({}, FL, { axisDir: '-Y', xMm: 250, yMm: 0 })] }));
    await waitNext(n0);
    let d = fl(await last());
    ok('O1 【不具合の修正】横向き（-Y）のフランジは、回答の xMm / yMm に置く（本体の手前へ 60 出る。N# の位置 X 350 / Y 150 には置かない）',
      Boolean(d) && d.min[1] === -60 && d.max[1] === 0 && d.min[0] === 200 && d.max[0] === 300 && d.min[2] === 250 && d.max[2] === 350, JSON.stringify(d));
    let rows = await flRows();
    ok('O1 フランジの行に、位置の出どころ（X 250 / Y 0）と、X・Y の欄が出る', await page.locator('#recipe-flanges-list [data-pos-via="XY_SIDE"]').count() === 1 && /位置 X 250 \/ Y 0/.test(rows[0]) && await page.locator('[data-f-x="0"]').inputValue() === '250' && await page.locator('[data-f-y="0"]').inputValue() === '0', rows[0].slice(0, 200));
    ok('O1 記録に、横向きのため xMm / yMm を使ったことが残る', /横向き（-Y）のため、位置は xMm\/yMm \(250, 0\) を使います/.test(await T.txt('cad-log')), (await T.txt('cad-log')).slice(-300));
    ok('O1 規格の寸法との見比べ（N# の円の径）は、これまでどおり出る', new RegExp(nz.id).test(rows[0]) && /規格一致/.test(rows[0]), rows[0].slice(0, 200));

    // --- O2: 上向き（+Z）のフランジは、これまでどおり N# の位置（xMm / yMm があっても）
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY], flanges: [Object.assign({}, FL, { axisDir: '+Z', zBaseMm: 700, xMm: 250, yMm: 0 })] }));
    await waitNext(n0);
    d = fl(await last());
    ok('O2 上向き（+Z）のフランジは、これまでどおり N# の位置（X 350 / Y 150）に置く', Boolean(d) && d.min[0] === 300 && d.max[0] === 400 && d.min[1] === 100 && d.max[1] === 200 && d.min[2] === 700 && d.max[2] === 760, JSON.stringify(d));
    ok('O2 上向きのフランジの行には、X・Y の欄も、位置の札も出ない', await page.locator('[data-f-x="0"]').count() === 0 && await page.locator('#recipe-flanges-list [data-pos-via]').count() === 0);

    // --- O3: 横向きなのに xMm / yMm が無い: これまでどおり N# の位置に置くが、知らせる。欄に入れると直る
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY], flanges: [Object.assign({}, FL, { axisDir: '+X' })] }));
    await waitNext(n0);
    d = fl(await last());
    rows = await flRows();
    ok('O3 横向きなのに xMm / yMm が無いフランジ: N# の位置に置き（これまでどおり）、「位置を確かめてください」と知らせる', Boolean(d) && d.min[0] === 350 && d.max[0] === 410 && await page.locator('#recipe-flanges-list [data-pos-via="SIDE_NO_XY"]').count() === 1 && /横向き: 位置を確かめてください/.test(rows[0]) && /横向き（\+X）なのに xMm\/yMm が無い/.test(await T.txt('cad-log')), JSON.stringify(d) + rows[0].slice(0, 120));
    ok('O3 X・Y の欄は空で出る', await page.locator('[data-f-x="0"]').inputValue() === '' && await page.locator('[data-f-y="0"]').inputValue() === '');
    await page.locator('[data-f-x="0"]').fill('500'); await page.locator('[data-f-x="0"]').dispatchEvent('change');
    ok('O3 X だけ入れた時点では、まだ N# の位置（両方そろうまで切り替えない）', await page.locator('#recipe-flanges-list [data-pos-via="SIDE_NO_XY"]').count() === 1);
    // 数値として読めない入力（「12e」）: ブラウザは空として返す。「空にした」と取り違えず、元の値（X 500）に戻して知らせる
    await page.locator('[data-f-x="0"]').fill(''); await page.locator('[data-f-x="0"]').pressSequentially('12e'); await page.locator('[data-f-x="0"]').dispatchEvent('change');
    ok('O3 【見直しの指摘】X の欄に「12e」（数値として読めない）を入れても、X を消さない（元の 500 に戻して知らせる）', await page.locator('[data-f-x="0"]').inputValue() === '500' && /取付面の中心 X は数値で入れてください/.test(await T.status()), (await page.locator('[data-f-x="0"]').inputValue()) + ' / ' + (await T.status()));
    await page.locator('[data-f-y="0"]').fill('300'); await page.locator('[data-f-y="0"]').dispatchEvent('change');
    n0 = (await page.evaluate(() => window.__done)).length;
    await page.click('#btnBuild3D');
    await waitNext(n0);
    d = fl(await last());
    ok('O3 欄に X 500 / Y 300 を入れて作り直すと、本体の右の面から右へ 60 出る', Boolean(d) && d.min[0] === 500 && d.max[0] === 560 && d.min[1] === 250 && d.max[1] === 350 && await page.locator('#recipe-flanges-list [data-pos-via="XY_SIDE"]').count() === 1, JSON.stringify(d));
    // 向きを上向きに戻すと、N# の位置に戻る（欄は消える）
    await page.locator('[data-f-dir="0"]').selectOption('+Z');
    ok('O3 向きを +Z に戻すと、X・Y の欄と札が消える（N# の位置を使う）', await page.locator('[data-f-x="0"]').count() === 0 && await page.locator('#recipe-flanges-list [data-pos-via]').count() === 0);
    // 欄に、数値でない・大きすぎる値
    await page.locator('[data-f-dir="0"]').selectOption('-Y');
    await page.locator('[data-f-x="0"]').fill('99999999'); await page.locator('[data-f-x="0"]').dispatchEvent('change');
    ok('O3 大きすぎる値は採用せず、元の値に戻して知らせる', await page.locator('[data-f-x="0"]').inputValue() === '500' && /取付面の中心 X は数値で入れてください/.test(await T.status()), await T.status());
    await page.locator('[data-f-x="0"]').fill(''); await page.locator('[data-f-x="0"]').dispatchEvent('change');
    ok('O3 欄を空にすると、N# の位置に戻り、もう一度知らせる', await page.locator('#recipe-flanges-list [data-pos-via="SIDE_NO_XY"]').count() === 1);

    // --- O4: 横向きの円筒（nozzleId と xMm / yMm の両方）: xMm / yMm から、向きの方向へ伸びる
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, { name: '横管', kind: 'CYLINDER', nozzleId: nz.id, xMm: 100, yMm: 600, zStartMm: 500, diameterMm: 40, heightMm: 80, axisDir: '+Y', isAssumed: false }, { name: '立管', kind: 'CYLINDER', nozzleId: nz.id, xMm: 100, yMm: 600, zStartMm: 700, diameterMm: 40, heightMm: 80, axisDir: '+Z', isAssumed: false }], flanges: [] }));
    await waitNext(n0);
    let done = await last();
    const by = (n) => done.find((b) => b.name === n);
    // 円筒の表示用の網目は、円周を多角形にしているので、0.5 mm までの差は同じとみなす
    const boxNear = (b, mn, mx) => Boolean(b) && [...b.min, ...b.max].every((v, i) => Math.abs(v - [...mn, ...mx][i]) <= 0.5);
    ok('O4 横向き（+Y）の円筒は、xMm / yMm（X 100 / Y 600）から奥へ 80 伸びる', boxNear(by('横管'), [80, 600, 480], [120, 680, 520]), JSON.stringify(by('横管')));
    ok('O4 上向きの円筒は、これまでどおり N# の位置（X 350 / Y 150）', boxNear(by('立管'), [330, 130, 700], [370, 170, 780]), JSON.stringify(by('立管')));
    const bRows = await T.bodies();
    ok('O4 横向きの円筒の行にだけ、位置の出どころの札が出る', /位置 X 100 \/ Y 600/.test(bRows[1]) && !/位置 X/.test(bRows[2]), bRows[1].slice(0, 160));
    ok('O4 薄い板の知らせは出ない（立体の部品だけ）', await page.locator('#thin-warn').count() === 0);

    // --- O5: 薄い板ばかりの回答 → 知らせる（3D は作る）。立体の部品が十分あれば出ない
    const plates = [
      { name: '板1', kind: 'BOX', xMm: 0, yMm: 0, zStartMm: 0, widthMm: 500, depthMm: 3, heightMm: 700, isAssumed: false },
      { name: '板2', kind: 'BOX', xMm: 0, yMm: 0, zStartMm: 0, widthMm: 3, depthMm: 600, heightMm: 700, isAssumed: false },
      { name: '板3', kind: 'EXTRUDE_LOOP', sourceId: 'L1', workPlane: 'XZ', xMm: 0, yMm: 597.7, zStartMm: 0, extrudeMm: 2.3, isAssumed: false }
    ];
    const smallBase = { name: '台', kind: 'BOX', xMm: 0, yMm: 0, zStartMm: -50, widthMm: 100, depthMm: 100, heightMm: 50, isAssumed: false };
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [smallBase, ...plates], flanges: [] }));
    await waitNext(n0);
    const tw = (await page.locator('#thin-warn').innerText().catch(() => '')).replace(/\s+/g, ' ');
    ok('O5 薄い部品が 3 個以上で、立体の部品がほとんど無いとき、「薄い板のような部品が多い回答です」と知らせる（数・名前・板の面積・立体の体積つき）', /薄い板のような部品が多い回答です/.test(tw) && /ON の部品 4 個のうち 3 個が、厚さ 10 mm 未満/.test(tw) && /板1、板2、板3/.test(tw) && /いちばん大きい板は 約 0\.42 m²/.test(tw) && /立体の部品は、合わせて 約 0(\.001)? m³ しか/.test(tw) && /3D の作成は止めません/.test(tw), tw.slice(0, 260));
    ok('O5 知らせるだけで、3D はできている（部品 4 個）', (await last()).length === 4 && /3D ができました/.test(await T.status()), await T.status());
    // 【見直しの指摘】寸法を画面で変えたら、すぐ数え直す（台の高さ 50 → 5000 で、立体が十分になる）
    await page.locator('[data-b-h="0"]').fill('5000'); await page.locator('[data-b-h="0"]').dispatchEvent('change');
    ok('O5 【見直しの指摘】台の高さを 5000 にすると、知らせがすぐ消える（数え直す）', await page.locator('#thin-warn').count() === 0);
    await page.locator('[data-b-h="0"]').fill('50'); await page.locator('[data-b-h="0"]').dispatchEvent('change');
    ok('O5 高さを 50 に戻すと、もう一度出る', await page.locator('#thin-warn').count() === 1);
    await page.locator('[data-b-chk="1"]').uncheck();
    ok('O5 板を 1 枚 OFF にすると（薄い部品 2 個）、知らせが消える', await page.locator('#thin-warn').count() === 0);
    await page.locator('[data-b-chk="1"]').check();
    ok('O5 ON に戻すと、もう一度出る', await page.locator('#thin-warn').count() === 1);
    // 正しい回答（本体が立体で、扉が薄い板）では出ない
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, ...plates, Object.assign({}, plates[0], { name: '板4', yMm: -3 })], flanges: [] }));
    await waitNext(n0);
    ok('O5 【見直しの指摘】本体（立体）+ 薄い板 4 枚（扉のつもり）の回答では、知らせない（指示文どおりの正しい回答）', await page.locator('#thin-warn').count() === 0 && (await last()).length === 5);

    // --- O6: 【見直しの指摘】横向きなのに xMm / yMm が無い部品は、AI が確定と答えても仮定モデルにする
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, { name: '横管', kind: 'CYLINDER', nozzleId: nz.id, zStartMm: 500, diameterMm: 40, heightMm: 80, axisDir: '-X', isAssumed: false }], flanges: [Object.assign({}, FL, { axisDir: '+X', isAssumed: false })] }));
    await waitNext(n0);
    rows = await flRows();
    let bRows2 = await T.bodies();
    const card3 = async () => (await page.locator('#card-step3').innerText()).replace(/\s+/g, ' ');
    ok('O6 【安全】横向きで X・Y の無いフランジ・円筒は、AI が確定と答えても「仮定モデル」にし、仮定の一覧に理由を書く', /仮定モデル/.test(rows[0]) && /仮定モデル/.test(bRows2[1]) && /横向き: 位置を確かめてください/.test(bRows2[1]) && /横向きの部品のうち、X・Y の値が無く、円 N# の図面上の位置に置いているものがあります/.test(await card3()), rows[0].slice(0, 100) + ' | ' + bRows2[1].slice(0, 100));
    // まとめて確定の窓に、置く位置とその出どころが出る
    await page.evaluate(() => { window.__dlgAnswer = false; });
    let u0 = S.ui.length;
    await page.click('#btnBatchConfirmAssumed'); await page.waitForTimeout(500);
    const dlgB = S.ui.slice(u0).join(' ').replace(/\s+/g, ' ');
    ok('O6 【見直しの指摘】「仮定をまとめて確定」の窓に、円筒・フランジの置く位置と、その出どころ（横向きの注意つき）が出る', /向き -X \/ 置く位置 X 350・Y 150 mm（円 N1 の図面上の位置。横向きなので、位置が違う可能性があります）/.test(dlgB) && /向き \+X \/ 置く位置 X 350・Y 150 mm（円 N1 の図面上の位置。横向きなので/.test(dlgB), dlgB.slice(0, 400));
    await page.evaluate(() => { window.__dlgAnswer = true; });

    // --- O7: 【見直しの指摘】確定のフランジの向きを変えて、置く位置が動くときは、仮定に戻す
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY], flanges: [Object.assign({}, FL, { axisDir: '+Z', zBaseMm: 700, xMm: 0, yMm: 300, isAssumed: false })] }));
    await waitNext(n0);
    rows = await flRows();
    ok('（前提）上向きで確定のフランジ（回答に xMm 0 / yMm 300 もある）', /確定/.test(rows[0]) && !/仮定モデル/.test(rows[0]), rows[0].slice(0, 120));
    await page.locator('[data-f-dir="0"]').selectOption('-Z');
    ok('O7 向きを -Z にしても（置く位置は変わらない）、確定のまま', !/仮定モデル/.test((await flRows())[0]));
    await page.locator('[data-f-dir="0"]').selectOption('-X');
    rows = await flRows();
    ok('O7 【安全】向きを -X にすると、置く位置が N# の位置から X 0 / Y 300 に変わるので、仮定に戻して知らせる', /仮定モデル/.test(rows[0]) && /位置 X 0 \/ Y 300/.test(rows[0]) && /置く位置が X 350 \/ Y 150 から X 0 \/ Y 300 に変わりました/.test(await T.status()) && /\[仮定に戻す\] No\.1 接続口: 向きを -X に変えたため/.test(await T.txt('cad-log')), rows[0].slice(0, 140) + ' / ' + (await T.status()));
    await page.evaluate(() => { window.__dlgAnswer = false; });
    u0 = S.ui.length;
    await page.click('#btnBatchConfirmAssumed'); await page.waitForTimeout(500);
    ok('O7 まとめて確定の窓に「置く位置 X 0・Y 300 mm（X・Y の値）」と出る', /向き -X \/ 置く位置 X 0・Y 300 mm（X・Y の値）/.test(S.ui.slice(u0).join(' ').replace(/\s+/g, ' ')), S.ui.slice(u0).join(' ').replace(/\s+/g, ' ').slice(0, 300));
    await page.evaluate(() => { window.__dlgAnswer = true; });

    // --- O8: 作業の保存 → 開き直し。V8.15 以前の作業ファイル（posRule なし）は、位置が変わる横向きの部品を仮定に戻す
    await page.locator('[data-f-ass="0"]').click(); // 人が確かめて確定にする
    ok('（前提）横向き（X・Y あり）のフランジを、人が確定にした', !/仮定モデル/.test((await flRows())[0]));
    const [dlW] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveWork')]);
    const wf = path.join(OUT, 'side_work.json'); await dlW.saveAs(wf);
    const wj = JSON.parse(fs.readFileSync(wf, 'utf8'));
    ok('O8 作業ファイルに、置く位置の決め方の版（posRule: 2）と、フランジの X・Y が入る', wj.posRule === 2 && wj.v8Recipe.flanges[0].xMm === 0 && wj.v8Recipe.flanges[0].yMm === 300 && wj.v8Recipe.flanges[0].axisDir === '-X', JSON.stringify([wj.posRule, wj.v8Recipe.flanges[0].xMm, wj.v8Recipe.flanges[0].yMm]));
    await page.setInputFiles('#projectFileInput', wf); await page.waitForTimeout(1500);
    await openCards(page);
    rows = await flRows();
    ok('O8 同じ版で保存した作業を開き直すと、確定のまま・同じ位置', !/仮定モデル/.test(rows[0]) && /位置 X 0 \/ Y 300/.test(rows[0]) && await page.locator('[data-f-x="0"]').inputValue() === '0', rows[0].slice(0, 140));
    const wOld = JSON.parse(JSON.stringify(wj)); delete wOld.posRule;
    const wfOld = path.join(OUT, 'side_work_old.json'); fs.writeFileSync(wfOld, JSON.stringify(wOld));
    await page.setInputFiles('#projectFileInput', wfOld); await page.waitForTimeout(1500);
    await openCards(page);
    rows = await flRows();
    ok('O8 【安全】【見直しの指摘】V8.15 以前の作業ファイル（posRule なし）では、確定にしてあっても仮定に戻し、仮定の一覧と記録に理由を書く', /仮定モデル/.test(rows[0]) && /V8\.15 以前に保存した作業です。横向きの部品のうち/.test(await card3()) && /V8\.15 以前の作業ファイルのため、横向きの部品 1 個の置く位置が変わりました/.test(await T.txt('cad-log')), rows[0].slice(0, 140));
    // 上向きの部品だけの古い作業ファイルは、そのまま（位置は変わらないので、確定を外さない）
    const wUp = JSON.parse(JSON.stringify(wOld)); wUp.v8Recipe.flanges[0].axisDir = '+Z'; wUp.v8Recipe.flanges[0].isAssumed = false; wUp.v8Recipe.flanges[0].confirmedByUser = true;
    const wfUp = path.join(OUT, 'side_work_old_up.json'); fs.writeFileSync(wfUp, JSON.stringify(wUp));
    await page.setInputFiles('#projectFileInput', wfUp); await page.waitForTimeout(1500);
    await openCards(page);
    rows = await flRows();
    ok('O8 上向きの部品だけの古い作業ファイルは、確定のまま（位置の決め方は変わっていない）', !/仮定モデル/.test(rows[0]) && !/V8\.15 以前に保存した作業です/.test(await card3()), rows[0].slice(0, 140));
    // --- O9: 【2 巡目の見直し】古い作業ファイルで、円 N# がいまの抽出に無い状態（レイヤーを非表示にしていた、など）でも、仮定に戻す
    //   （あとで見えるように戻したとき、確定のまま、置く位置だけが変わるのを防ぐ）
    //   ここでは、抽出に無い番号（N99）を指す作業ファイルで確かめる（表示の設定を変えると、あとの試験の番号が変わるため）
    const wHid = JSON.parse(JSON.stringify(wOld));
    wHid.v8Recipe.flanges[0].nozzleId = 'N99';
    const wfHid = path.join(OUT, 'side_work_old_hidden.json'); fs.writeFileSync(wfHid, JSON.stringify(wHid));
    await page.setInputFiles('#projectFileInput', wfHid); await page.waitForTimeout(1500);
    await openCards(page);
    rows = await flRows();
    ok('（前提）フランジは、いまの抽出に無い円（N99）を指している', /N99/.test(rows[0]) && !p.payload.nozzleGroups.some((n) => n.id === 'N99'), rows[0].slice(0, 200));
    ok('O9 【安全】【2 巡目の見直し】古い作業ファイルは、円 N# が見えない状態で開いても、横向き（X・Y あり）の確定の部品を仮定に戻す', /仮定モデル/.test(rows[0]) && /V8\.15 以前に保存した作業です。横向きの部品のうち/.test(await card3()), rows[0].slice(0, 200));

    // --- O10: 【2 巡目の見直し】確定の横向きフランジの X・Y を画面で変える・空にする → 置く位置が動くので、仮定に戻す
    await page.setInputFiles('#projectFileInput', wf); await page.waitForTimeout(1500);
    await openCards(page);
    ok('（前提）確定の横向きフランジ（X 0 / Y 300）', !/仮定モデル/.test((await flRows())[0]) && await page.locator('[data-f-x="0"]').inputValue() === '0');
    await page.locator('[data-f-y="0"]').fill('200'); await page.locator('[data-f-y="0"]').dispatchEvent('change');
    rows = await flRows();
    ok('O10 【安全】確定のフランジの Y を 300 → 200 に変えると、仮定に戻して知らせる（記録にも残る）', /仮定モデル/.test(rows[0]) && /位置 X 0 \/ Y 200/.test(rows[0]) && /取付面の中心 Y を変えたため、置く位置が X 0 \/ Y 300 から X 0 \/ Y 200 に変わりました/.test(await T.status()) && /\[仮定に戻す\] No\.1 接続口: 取付面の中心 Y を変えたため/.test(await T.txt('cad-log')), rows[0].slice(0, 140) + ' / ' + (await T.status()));
    await page.locator('[data-f-ass="0"]').click();
    ok('（前提）もう一度、人が確定にした', !/仮定モデル/.test((await flRows())[0]));
    await page.locator('[data-f-y="0"]').fill('200'); await page.locator('[data-f-y="0"]').dispatchEvent('change');
    ok('O10 同じ値を入れ直しただけ（置く位置は変わらない）なら、確定のまま', !/仮定モデル/.test((await flRows())[0]));
    await page.locator('[data-f-x="0"]').fill(''); await page.locator('[data-f-x="0"]').dispatchEvent('change');
    rows = await flRows();
    ok('O10 【安全】確定のフランジの X を空にすると、円 N# の位置（X 350 / Y 150）へ動くので、仮定に戻して知らせる', /仮定モデル/.test(rows[0]) && /横向き: 位置を確かめてください/.test(rows[0]) && /取付面の中心 X を空にしたため、置く位置が X 0 \/ Y 200 から X 350 \/ Y 150 に変わりました/.test(await T.status()), rows[0].slice(0, 140) + ' / ' + (await T.status()));

    // --- O11: 【2 巡目の見直し】縮尺が未設定のとき（座標を比べられない）でも、向きを変えて置く位置の決め方が変わるなら、仮定に戻す
    await T.paste(recipeOf({ extractionId: p.xid, scale: null, scaleBasis: '', bodies: [BODY], flanges: [Object.assign({}, FL, { axisDir: '+Z', zBaseMm: 700, xMm: 0, yMm: 300, isAssumed: false })] }));
    rows = await flRows();
    const scaleEmpty = await page.locator('#inpScale').inputValue();
    ok('（前提）縮尺が未設定の回答（上向きで確定のフランジ。xMm 0 / yMm 300 もある）', scaleEmpty === '' && rows.length === 1 && !/仮定モデル/.test(rows[0]), scaleEmpty + ' / ' + (rows[0] || '').slice(0, 140));
    await page.locator('[data-f-dir="0"]').selectOption('-Z');
    ok('O11 縮尺が未設定でも、向きを -Z にしただけ（決め方は円 N# のまま）なら、確定のまま', !/仮定モデル/.test((await flRows())[0]));
    await page.locator('[data-f-dir="0"]').selectOption('-X');
    rows = await flRows();
    ok('O11 【安全】縮尺が未設定でも、向きを -X にして決め方が「円の位置 → X・Y の値」に変わるときは、仮定に戻して知らせる', /仮定モデル/.test(rows[0]) && /向きを -X に変えたため、置く位置の決め方（円の位置 \/ X・Y の値）が変わりました/.test(await T.status()), rows[0].slice(0, 140) + ' / ' + (await T.status()));

    // --- O12: 【2 巡目の見直し】単位を変えたら、薄い板の知らせを数え直す。同じ輪郭の重なりは、いまの部品の状態から知らせる
    const bigBase = Object.assign({}, smallBase, { heightMm: 5000 });
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [bigBase, ...plates], flanges: [] }));
    await waitNext(n0);
    ok('（前提）単位 mm では、立体の部品（台）が十分あるので、薄い板の知らせは出ない', await page.locator('#thin-warn').count() === 0);
    await page.locator('#selUnit').selectOption('m');
    ok('O12 【2 巡目の見直し】単位を m に変えると（図面の輪郭の板が 100 万倍の面積になる）、すぐ数え直して知らせる', await page.locator('#thin-warn').count() === 1, (await page.locator('#recipe-thin-box').innerText()).slice(0, 160));
    await page.locator('#selUnit').selectOption('mm');
    ok('O12 単位を mm に戻すと、知らせが消える', await page.locator('#thin-warn').count() === 0);
    const LEG = { name: '脚1', kind: 'EXTRUDE_LOOP', sourceId: 'L1', zStartMm: 0, heightMm: 100, isAssumed: false };
    n0 = (await page.evaluate(() => window.__done)).length;
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [LEG, Object.assign({}, LEG, { name: '脚2', xMm: 2000 }), Object.assign({}, LEG, { name: '上段', zStartMm: 100, heightMm: 50 }), Object.assign({}, LEG, { name: 'くり抜き', booleanOp: 'CUT', zStartMm: 20, heightMm: 30 })], flanges: [] }));
    await waitNext(n0);
    const dw = (await page.locator('#dup-warn').innerText().catch(() => '')).replace(/\s+/g, ' ');
    ok('O12 平面図の同じ輪郭を、同じ高さで 2 回使う回答 → 「同じ場所に、同じ形が重なっています」と知らせる（積み重ね・くり抜きは数えない）', /同じ場所に、同じ形が重なっています/.test(dw) && /「脚1」と「脚2」は、同じ輪郭 L1 を、重なる高さの範囲で使っています/.test(dw) && !/上段/.test(dw) && !/くり抜き/.test(dw), dw.slice(0, 300));
    ok('O12 読み込み時の注意（黄色の枠）には、同じ文を二重に出さない', !/同じ輪郭 L1/.test(await page.locator('#recipe-unknowns-box').innerText().catch(() => '')));
    await page.locator('[data-b-chk="1"]').uncheck();
    ok('O12 【2 巡目の見直し】片方（脚2）を OFF にすると、知らせがすぐ消える', await page.locator('#dup-warn').count() === 0);
    await page.locator('[data-b-chk="1"]').check();
    ok('O12 ON に戻すと、もう一度出る', await page.locator('#dup-warn').count() === 1);
    await page.locator('[data-b-h="1"]').fill('100'); await page.locator('[data-b-h="1"]').dispatchEvent('change');
    ok('O12 高さを入れ直しても（重なったまま）、知らせは出たまま', await page.locator('#dup-warn').count() === 1);
    ok('O ページのエラー 0 件・外部への通信 0 件', S.errors.length === 0 && S.ext.length === 0, S.errors.concat(S.ext).join(' | '));
    await T.ctx.close();
  });

  // ===================================================================================
  // P: 【V8.17】エルボ（曲がった丸い管）— 回答から作る・終わりの位置・足りない値では止める・画面で直す・手で足す
  // ===================================================================================
  await section('P', async () => {
    const T = await open(); const { page, S } = T;
    await T.loadDxf(BOX_DXF);
    const p = await T.copyPrompt();
    ok('P0 指示文に、ELBOW の書き方が入っている', /E\. ELBOW … 曲がった丸い管/.test(p.head) && /kind は EXTRUDE_LOOP \/ BOX \/ CYLINDER \/ ELBOW の4種類だけ/.test(p.head));
    const BODY = { name: '本体', kind: 'BOX', xMm: 0, yMm: 0, zStartMm: 0, widthMm: 500, depthMm: 600, heightMm: 700, isAssumed: false };
    const EL = (o = {}) => Object.assign({ name: 'E1', kind: 'ELBOW', xMm: 100, yMm: 600, zStartMm: 300, diameterMm: 60, bendRadiusMm: 150, angleDeg: 90, axisDir: '+Y', turnDir: '+Z', isAssumed: false }, o);
    const last = async () => (await page.evaluate(() => window.__done)).pop();
    const nDone = async () => (await page.evaluate(() => window.__done)).length;
    const waitNext = async (n) => { await page.waitForFunction((k) => window.__done.length > k, n, { timeout: 180000 }); await page.waitForTimeout(400); };
    // 曲面は、表示用の網目（多角形）で測るので、1 mm までの差は同じとみなす
    const near = (b, mn, mx) => Boolean(b) && [...b.min, ...b.max].every((v, i) => Math.abs(v - [...mn, ...mx][i]) <= 1.0);
    const rowOf = async (name) => (await T.bodies()).find((s) => s.startsWith(name + ' ')) || '';
    const card3 = async () => (await page.locator('#card-step3').innerText()).replace(/\s+/g, ' ');

    // --- P1: 4 種類のエルボ（90°・中空・180°・45°）を回答から作る。位置と大きさが式どおり
    let n0 = await nDone();
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, EL(),
      EL({ name: 'E2', xMm: 300, yMm: 0, zStartMm: 200, diameterMm: 40, bendRadiusMm: 100, axisDir: '-Y', turnDir: '+X', wallThicknessMm: 5 }),
      EL({ name: 'E3', xMm: 500, yMm: 300, zStartMm: 500, diameterMm: 30, bendRadiusMm: 80, angleDeg: 180, axisDir: '+X', turnDir: '-Z' }),
      EL({ name: 'E4', xMm: 250, yMm: 300, zStartMm: 700, diameterMm: 50, bendRadiusMm: 100, angleDeg: 45, axisDir: '+Z', turnDir: '+X' })], flanges: [] }));
    await waitNext(n0);
    let done = await last();
    const by = (n) => done.find((b) => b.name === n);
    ok('P1 エルボ 4 個と本体で、3D ができる（部品 5 個）', done.length === 5 && /3D ができました（部品 5 個）/.test(await T.status()), await T.status());
    ok('P1 90° のエルボ（+Y へ出て +Z へ曲がる）: 始まりの口（Y 600・高さ 300）から、Y 750・高さ 450 の上向きの口まで', near(by('E1'), [70, 600, 270], [130, 780, 450]), JSON.stringify(by('E1')));
    ok('P1 中空のエルボ（-Y へ出て +X へ曲がる）: 外形は、肉厚に関係なく外径どおり', near(by('E2'), [280, -120, 180], [400, 0, 220]), JSON.stringify(by('E2')));
    ok('P1 180° のエルボ（+X へ出て下へ折り返す）: 終わりの口は、始まりの 160 下で、-X を向く', near(by('E3'), [500, 285, 325], [595, 315, 515]), JSON.stringify(by('E3')));
    ok('P1 45° のエルボ（+Z へ出て +X の側へ曲がる）: 終わりの口は、ななめ', near(by('E4'), [225, 275, 700], [297, 325, 788.4]), JSON.stringify(by('E4')));
    ok('P1 できた 3D の外形が、エルボの曲面まで含めて正しい（595 × 900 × 788.39）', /595 × 900 × 788\.39 mm/.test((await page.locator('#dims-readout-box').innerText()).replace(/\s+/g, ' ')), (await page.locator('#dims-readout-box').innerText()).replace(/\s+/g, ' ').slice(0, 120));
    let r1 = await rowOf('E1');
    ok('P1 行に、外径・曲げ半径・角度・向き・終わりの面の中心が出る', /エルボ Φ60 \/ 曲げ半径 150 \/ 90°/.test(r1) && /向き \+Y → \+Z/.test(r1) && /始まりの面の中心 X 100 \/ Y 600 \/ Z 300 mm から \+Y へ出て、\+Z の側へ 90° 曲がります。終わりの面の中心は X 100 \/ Y 750 \/ Z 450 mm（\+Z 向き）/.test(r1) && /確定/.test(r1) && !/仮定モデル/.test(r1), r1.slice(0, 300));
    ok('P1 45° の行は「ななめ向き」、中空の行は「肉厚 5」と出る', /終わりの面の中心は X 279\.29 \/ Y 300 \/ Z 770\.71 mm（ななめ向き）/.test(await rowOf('E4')) && /肉厚 5/.test(await rowOf('E2')));
    ok('P1 記録に、エルボの始まりと終わりの位置が残る', /\[INFO\] E1: エルボ（外径 60 \/ 曲げ半径 150 \/ 90°）。始まりの中心 \(100, 600, 300\) から \+Y へ出て \+Z の側へ曲がり、終わりの中心は \(100, 750, 450\) です/.test(await T.txt('cad-log')));
    ok('P1 薄い板の知らせ・重なりの知らせは出ない', await page.locator('#thin-warn').count() === 0 && await page.locator('#dup-warn').count() === 0);
    // STEP に、円環の面（曲がった管の面）として入る（多角形の近似ではない）
    const [dlS] = await Promise.all([page.waitForEvent('download', { timeout: 120000 }), page.click('#btnSaveAssumedStep')]);
    const stepFile = path.join(OUT, 'elbow_assumed.step'); await dlS.saveAs(stepFile);
    const stepTxt = fs.readFileSync(stepFile, 'utf8');
    ok('P1 確認用 STEP に、エルボが円環の面（TOROIDAL_SURFACE）として入る（中実 3 個 × 1 面 + 中空 1 個 × 2 面 = 5 面以上）', (stepTxt.match(/TOROIDAL_SURFACE/g) || []).length >= 5 && /E1/.test(stepTxt) && /E4/.test(stepTxt), String((stepTxt.match(/TOROIDAL_SURFACE/g) || []).length));

    // --- P2: エルボの終わりの口から、続きの管（CYLINDER）がつながる
    n0 = await nDone();
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, EL(), { name: '立管', kind: 'CYLINDER', xMm: 100, yMm: 750, zStartMm: 450, diameterMm: 60, heightMm: 100, axisDir: '+Z', isAssumed: false }], flanges: [] }));
    await waitNext(n0);
    done = await last();
    ok('P2 エルボの終わりの口（X 100 / Y 750 / 高さ 450・上向き）に、続きの管がすき間なくつながる', near(by('立管'), [70, 720, 450], [130, 780, 550]) && Math.abs(by('E1').max[2] - by('立管').min[2]) <= 0.5 && Math.abs(by('E1').max[1] - by('立管').max[1]) <= 1, JSON.stringify([by('E1'), by('立管')]));

    // 【見直しの指摘】指示文の「続きの管・フランジは、終わりの面の中心を xMm / yMm / zStartMm（フランジは zBaseMm）に書く。
    //   上・下向きでも同じ。下向きの管は zStartMm が上の端」のとおりに書いた回答が、そのとおりにつながる
    n0 = await nDone();
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY,
      { name: '横管', kind: 'CYLINDER', xMm: 500, yMm: 300, zStartMm: 600, diameterMm: 60, heightMm: 200, axisDir: '+X', isAssumed: false },
      EL({ name: '下向きのエルボ', xMm: 700, yMm: 300, zStartMm: 600, bendRadiusMm: 90, axisDir: '+X', turnDir: '-Z' }),
      { name: '下り管', kind: 'CYLINDER', xMm: 790, yMm: 300, zStartMm: 510, diameterMm: 60, heightMm: 300, axisDir: '-Z', isAssumed: false },
      EL({ name: '上向きのエルボ', xMm: 100, yMm: 600, zStartMm: 300 })],
      flanges: [{ tagNo: '1', name: '上の口', standard: 'JIS', rating: '10K', nominalSize: '20A', facing: 'FF', hasBlindFlange: false, axisDir: '+Z', xMm: 100, yMm: 750, zBaseMm: 450, projectionLengthMm: 60, isAssumed: true }] }));
    await waitNext(n0);
    done = await last();
    ok('P2 【見直しの指摘】右の面 → 横管 → 下向きのエルボ → 下り管（-Z。zStartMm は上の端）が、すき間なくつながる', near(by('横管'), [500, 270, 570], [700, 330, 630]) && near(by('下向きのエルボ'), [700, 270, 510], [820, 330, 630]) && near(by('下り管'), [760, 270, 210], [820, 330, 510]), JSON.stringify([by('下向きのエルボ'), by('下り管')]));
    const flUp = done.find((b) => /上の口/.test(b.name));
    ok('P2 【見直しの指摘】上向きのエルボの終わりの口に、円 N# を使わずに X・Y・zBaseMm で書いたフランジが付く（高さ 450 から上へ 60）', Boolean(flUp) && near(flUp, [50, 700, 450], [150, 800, 510]), JSON.stringify(flUp));

    // --- P3: 【安全】足りない値は補わない（止める）。画面の欄で入れると作れる
    n0 = await nDone();
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, EL({ bendRadiusMm: undefined, turnDir: undefined })], flanges: [] }));
    await page.waitForTimeout(1500);
    r1 = await rowOf('E1');
    ok('P3 【安全】曲げ半径・曲がる先の向きの無いエルボ: 3D を作らない（90° の向きや半径を、ツールが決めない）', await nDone() === n0 && /3D にできない部品が 1 件あります/.test(await T.status()) && /E1: 曲げ半径が未入力です \/ 曲がる先の向き \(turnDir\) が未指定です/.test(await T.txt('cad-log')), await T.status());
    ok('P3 行に「エルボの値を確かめてください (停止)」と、足りない値が出る。仮定モデルになる', /エルボの値を確かめてください \(停止\)/.test(r1) && /作れません: 曲げ半径が未入力です \/ 曲がる先の向き \(turnDir\) が未指定です/.test(r1) && /仮定モデル/.test(r1) && /曲げ半径 \(bendRadiusMm\) の記載なし→空欄/.test(await card3()), r1.slice(0, 300));
    ok('P3 欄は空欄で出る（0 や +Z が入っていない）', await page.locator('[data-b-r="1"]').inputValue() === '' && await page.locator('[data-b-td="1"]').inputValue() === '' && await page.locator('[data-b-ad="1"]').inputValue() === '+Y');
    ok('P3 曲がる先の向きの選択肢は、出ていく向き（+Y）と同じ軸（+Y / -Y）を選べない', (await page.locator('[data-b-td="1"]').evaluate((el) => [...el.options].filter((o) => o.disabled).map((o) => o.value).join(','))) === '+Y,-Y');
    // 欄に、使えない値
    await page.locator('[data-b-r="1"]').fill('0'); await page.locator('[data-b-r="1"]').dispatchEvent('change');
    ok('P3 曲げ半径に 0 → 採用せず、元（空欄）に戻して知らせる', await page.locator('[data-b-r="1"]').inputValue() === '' && /曲げ半径は 0 より大きく/.test(await T.status()), await T.status());
    await page.locator('[data-b-ang="1"]').fill('200'); await page.locator('[data-b-ang="1"]').dispatchEvent('change');
    ok('P3 曲げ角度に 200 → 採用せず、元の 90 に戻して知らせる', await page.locator('[data-b-ang="1"]').inputValue() === '90' && /曲げ角度は 0\.1 以上 180 以下/.test(await T.status()), await T.status());
    await page.locator('[data-b-ang="1"]').fill(''); await page.locator('[data-b-ang="1"]').pressSequentially('9e'); await page.locator('[data-b-ang="1"]').dispatchEvent('change');
    ok('P3 曲げ角度に「9e」（数値として読めない）→ 元の 90 に戻す', await page.locator('[data-b-ang="1"]').inputValue() === '90');
    // 曲げ半径が、管の半径以下
    await page.locator('[data-b-r="1"]').fill('30'); await page.locator('[data-b-r="1"]').dispatchEvent('change');
    await page.locator('[data-b-td="1"]').selectOption('+Z');
    r1 = await rowOf('E1');
    ok('P3 【安全】曲げ半径 30 が、管の半径 30 以下 → 作れない、と行に出る（形を変えて作らない）', /曲げ半径 30 mm が、管の半径 30 mm 以下のため作れません/.test(r1) && /エルボの値を確かめてください \(停止\)/.test(r1), r1.slice(0, 300));
    n0 = await nDone();
    await page.click('#btnBuild3D'); await page.waitForTimeout(1200);
    ok('P3 その状態で「3D を作る」を押しても、作らずに理由を出す', await nDone() === n0 && /曲げ半径 30 mm が、管の半径 30 mm 以下のため作れません/.test(S.ui.join(' ')), S.ui.slice(-1).join(' ').slice(0, 200));
    await page.locator('[data-b-r="1"]').fill('150'); await page.locator('[data-b-r="1"]').dispatchEvent('change');
    n0 = await nDone();
    await page.click('#btnBuild3D');
    await waitNext(n0);
    done = await last();
    r1 = await rowOf('E1');
    ok('P3 曲げ半径 150・曲がる先 +Z を入れると作れる（仮定モデルのまま。人が確定にする）', near(by('E1'), [70, 600, 270], [130, 780, 450]) && /仮定モデル/.test(r1) && !/停止/.test(r1), JSON.stringify(by('E1')) + r1.slice(0, 120));

    // --- P4: 「仮定をまとめて確定」の窓に、エルボの確かめる値が出る
    await page.evaluate(() => { window.__dlgAnswer = false; });
    let u0 = S.ui.length;
    await page.click('#btnBatchConfirmAssumed'); await page.waitForTimeout(500);
    const dlg = S.ui.slice(u0).join(' ').replace(/\s+/g, ' ');
    ok('P4 「仮定をまとめて確定」の窓に、エルボの位置・外径・曲げ半径・角度・向き・終わりの位置が出る', /エルボ \/ 始まりの中心 X 100・Y 600・Z 300 mm \/ 外径 60 mm \/ 曲げ半径 150 mm \/ 曲げ角度 90° \/ 向き \+Y → \+Z \/ 終わりの中心 X 100・Y 750・Z 450 mm/.test(dlg), dlg.slice(0, 400));
    await page.evaluate(() => { window.__dlgAnswer = true; });

    // --- P5: 【安全】確定のエルボの向きを画面で変えると、形が変わるので仮定に戻す
    await page.locator('[data-b-ass="1"]').click();
    ok('（前提）エルボを、人が確定にした', !/仮定モデル/.test(await rowOf('E1')));
    await page.locator('[data-b-td="1"]').selectOption('-Z');
    r1 = await rowOf('E1');
    ok('P5 【安全】曲がる先を -Z に変えると、仮定に戻して知らせる。終わりの位置の表示も変わる', /仮定モデル/.test(r1) && /終わりの面の中心は X 100 \/ Y 750 \/ Z 150 mm（-Z 向き）/.test(r1) && /曲がる先の向きを -Z にしました。形が変わるので「仮定」に戻しました/.test(await T.status()) && /\[エルボの向きを変更\] E1: 曲がる先の向き = -Z（仮定モデルに戻しました）/.test(await T.txt('cad-log')), r1.slice(0, 300) + ' / ' + (await T.status()));
    n0 = await nDone();
    await page.click('#btnBuild3D');
    await waitNext(n0);
    done = await last();
    ok('P5 作り直すと、下へ曲がる（高さ 330 から 150 まで）', near(by('E1'), [70, 600, 150], [130, 780, 330]), JSON.stringify(by('E1')));
    await page.locator('[data-b-ad="1"]').selectOption('+Z');
    r1 = await rowOf('E1');
    ok('P5 出ていく向きを +Z に変えると（曲がる先 -Z と同じ軸になる）、曲がる先を空欄に戻して、選び直しを求める', await page.locator('[data-b-td="1"]').inputValue() === '' && /曲がる先の向き \(turnDir\) が未指定です/.test(r1) && /曲がる先の向きは、選び直してください/.test(await T.status()), r1.slice(0, 300) + ' / ' + (await T.status()));
    await page.locator('[data-b-ad="1"]').selectOption('+Y'); await page.locator('[data-b-td="1"]').selectOption('+Z');
    // 数値の欄（高さ Z・X・外径）を変えると、終わりの位置の表示がすぐ変わる
    await page.locator('[data-b-z="1"]').fill('400'); await page.locator('[data-b-z="1"]').dispatchEvent('change');
    await page.locator('[data-b-x="1"]').fill('200'); await page.locator('[data-b-x="1"]').dispatchEvent('change');
    ok('P5 高さ Z・X の欄を変えると、終わりの面の中心の表示がすぐ変わる', /終わりの面の中心は X 200 \/ Y 750 \/ Z 550 mm/.test(await rowOf('E1')), (await rowOf('E1')).slice(0, 300));
    await page.locator('[data-b-dia="1"]').fill('-5'); await page.locator('[data-b-dia="1"]').dispatchEvent('change');
    ok('P5 外径に負の値 → 採用せず、元の 60 に戻して知らせる', await page.locator('[data-b-dia="1"]').inputValue() === '60' && /外径は 0 より大きく/.test(await T.status()));
    await page.locator('[data-b-z="1"]').fill('300'); await page.locator('[data-b-z="1"]').dispatchEvent('change');
    await page.locator('[data-b-x="1"]').fill('100'); await page.locator('[data-b-x="1"]').dispatchEvent('change');

    // --- P6: 作業の保存 → 開き直し（値・確定がそのまま戻る）
    await page.locator('[data-b-ass="1"]').click();
    ok('（前提）エルボを、もう一度確定にした', !/仮定モデル/.test(await rowOf('E1')));
    const [dlW] = await Promise.all([page.waitForEvent('download'), page.click('#btnSaveWork')]);
    const wf = path.join(OUT, 'elbow_work.json'); await dlW.saveAs(wf);
    const wj = JSON.parse(fs.readFileSync(wf, 'utf8'));
    const we = wj.v8Recipe.bodies[1];
    ok('P6 作業ファイルに、エルボの値がすべて入る', we.kind === 'ELBOW' && we.bendRadiusMm === 150 && we.angleDeg === 90 && we.axisDir === '+Y' && we.turnDir === '+Z' && we.xMm === 100 && we.zStartMm === 300 && we.isAssumed === false, JSON.stringify(we).slice(0, 300));

    // --- P7: 手でエルボを足す（値はすべて空欄。入れるまで作らない）
    await page.click('#btnAddElbowManual');
    let rM = await rowOf('エルボ_1');
    ok('P7 「＋ エルボを追加」: 空欄のエルボ（まだ使っていない最初の番号の名前 エルボ_1）が、仮定モデルとして 1 行増える（値を入れるまで止まる）', /エルボの値を確かめてください \(停止\)/.test(rM) && /仮定モデル/.test(rM) && /画面から手で追加/.test(rM) && await page.locator('[data-b-z="2"]').inputValue() === '' && await page.locator('[data-b-dia="2"]').inputValue() === '' && await page.locator('[data-b-ad="2"]').inputValue() === '', rM.slice(0, 300));
    n0 = await nDone();
    await page.click('#btnBuild3D'); await page.waitForTimeout(1200);
    ok('P7 空欄のまま「3D を作る」→ 作らない（足りない値を挙げる）', await nDone() === n0 && /エルボ_1: 始まりの面の中心（X・Y）が未入力です/.test(S.ui.join(' ')), S.ui.slice(-1).join(' ').slice(0, 300));
    for (const [sel, v] of [['data-b-x', '500'], ['data-b-y', '300'], ['data-b-z', '100'], ['data-b-dia', '40'], ['data-b-r', '60'], ['data-b-ang', '90']]) {
      await page.locator(`[${sel}="2"]`).fill(v); await page.locator(`[${sel}="2"]`).dispatchEvent('change');
    }
    await page.locator('[data-b-ad="2"]').selectOption('+X'); await page.locator('[data-b-td="2"]').selectOption('+Y');
    n0 = await nDone();
    await page.click('#btnBuild3D');
    await waitNext(n0);
    done = await last();
    rM = await rowOf('エルボ_1');
    ok('P7 値を全部入れると作れる（右の面から +X へ出て、奥へ曲がる）。仮定モデルのまま', near(by('エルボ_1'), [500, 280, 80], [580, 360, 120]) && /仮定モデル/.test(rM) && /終わりの面の中心は X 560 \/ Y 360 \/ Z 100 mm（\+Y 向き）/.test(rM), JSON.stringify(by('エルボ_1')) + rM.slice(0, 200));
    ok('P7 仮定のエルボがあるあいだ、確定 STEP は保存できない', await page.locator('#btnSaveVerifiedStep').isDisabled());

    // --- P6 の続き: 保存した作業を開き直す
    await page.setInputFiles('#projectFileInput', wf); await page.waitForTimeout(1500);
    await openCards(page);
    r1 = await rowOf('E1');
    ok('P6 作業を開き直すと、エルボは確定のまま・同じ値（手で足した分は、保存の後なので無い）', (await T.bodies()).length === 2 && !/仮定モデル/.test(r1) && /エルボ Φ60 \/ 曲げ半径 150 \/ 90°/.test(r1) && /終わりの面の中心は X 100 \/ Y 750 \/ Z 450 mm（\+Z 向き）/.test(r1) && await page.locator('[data-b-td="1"]').inputValue() === '+Z', r1.slice(0, 300));
    n0 = await nDone();
    await page.click('#btnBuild3D');
    await waitNext(n0);
    done = await last();
    ok('P6 開き直して作った 3D も、同じ位置・大きさ', near(by('E1'), [70, 600, 270], [130, 780, 450]), JSON.stringify(by('E1')));

    // --- P8: 作れない指定・読めない値
    n0 = await nDone();
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, EL({ axisDir: '+X', turnDir: '-X' }), EL({ name: 'E9', angleDeg: 270, bendRadiusMm: 'R150' })], flanges: [] }));
    await page.waitForTimeout(1500);
    const log8 = await T.txt('cad-log');
    ok('P8 【安全】直角でない向きの組・180 を超える角度・数値でない曲げ半径 → 3D を作らず、部品ごとに理由を出す', await nDone() === n0 && /3D にできない部品が 2 件あります/.test(await T.status()) && /E1: 出ていく向き \+X と、曲がる先の向き -X が、直角になっていません/.test(log8) && /E9: 曲げ半径が未入力です \/ 曲げ角度が未入力です/.test(log8), (await T.status()));
    ok('P8 読めなかった値の、元の記載が残る（仮定の一覧）', /曲げ半径 "R150" は数値として読めません/.test(await card3()) && /曲げ角度 270 は使えません（0 より大きく 180 以下）/.test(await card3()));
    // 名前に HTML を入れても、行にそのまま文字として出る
    n0 = await nDone();
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, EL({ name: '<img src=x onerror=window.__xss=1>', axisDir: '+Y', turnDir: '"><b>Z' })], flanges: [] }));
    await page.waitForTimeout(1200);
    ok('P8 エルボの名前・向きに HTML を入れても、実行されない（文字として出る・向きは空欄になる）', await page.evaluate(() => window.__xss === undefined && document.querySelectorAll('#recipe-bodies-list img, #recipe-bodies-list b').length === 0) && await page.locator('[data-b-td="1"]').inputValue() === '');
    // --- P9: 【見直しの指摘】厚すぎる肉厚を、黙って中実に置き換えない（エルボも円筒も止める。欄で直せる）
    n0 = await nDone();
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, EL({ wallThicknessMm: 40 }),
      { name: '太い管', kind: 'CYLINDER', xMm: 250, yMm: 300, zStartMm: 700, diameterMm: 60, heightMm: 100, wallThicknessMm: 40, isAssumed: false }], flanges: [] }));
    await page.waitForTimeout(1500);
    r1 = await rowOf('E1');
    let rC = await rowOf('太い管');
    ok('P9 【安全】肉厚 40（外径 60）のエルボと円筒: 3D を作らない（黙って中実にしない）。部品ごとに理由を出す', await nDone() === n0 && /3D にできない部品が 2 件あります/.test(await T.status()) && /E1: 肉厚 40 mm が、外径 60 mm の管には厚すぎます/.test(await T.txt('cad-log')) && /太い管: 肉厚 40 mm が、外径 60 mm の管には厚すぎます/.test(await T.txt('cad-log')), await T.status());
    ok('P9 行に「停止」と理由が出る（エルボ・円筒）。肉厚の欄に 40 が出る', /エルボの値を確かめてください \(停止\)/.test(r1) && /作れません: 肉厚 40 mm が/.test(r1) && /肉厚を確かめてください \(停止\)/.test(rC) && /作れません: 肉厚 40 mm が/.test(rC) && await page.locator('[data-b-wall="1"]').inputValue() === '40' && await page.locator('[data-b-wall="2"]').inputValue() === '40', r1.slice(0, 200) + ' | ' + rC.slice(0, 200));
    await page.locator('[data-b-wall="1"]').fill('-1'); await page.locator('[data-b-wall="1"]').dispatchEvent('change');
    ok('P9 肉厚の欄に負の値 → 採用せず、元の 40 に戻して知らせる', await page.locator('[data-b-wall="1"]').inputValue() === '40' && /肉厚は 0 以上/.test(await T.status()), await T.status());
    await page.locator('[data-b-wall="1"]').fill('5'); await page.locator('[data-b-wall="1"]').dispatchEvent('change');
    await page.locator('[data-b-wall="2"]').fill('0'); await page.locator('[data-b-wall="2"]').dispatchEvent('change');
    r1 = await rowOf('E1'); rC = await rowOf('太い管');
    ok('P9 肉厚を 5（エルボ）・0（円筒＝中実）に直すと、停止が消える（確定のまま。数値を人が直しただけ）', !/停止/.test(r1) && /肉厚 5/.test(r1) && !/停止/.test(rC) && !/肉厚 40/.test(rC) && !/仮定モデル/.test(r1), r1.slice(0, 200) + ' | ' + rC.slice(0, 200));
    n0 = await nDone();
    await page.click('#btnBuild3D');
    await waitNext(n0);
    done = await last();
    ok('P9 直したあとは作れる（部品 3 個）', done.length === 3 && near(by('E1'), [70, 600, 270], [130, 780, 450]) && near(by('太い管'), [220, 270, 700], [280, 330, 800]), JSON.stringify(done.map((b) => b.name)));
    // 確定のエルボの数値（曲げ角度）を人が変えても、仮定には戻さない（向きの変更だけが仮定に戻す）。終わりの面の表示はすぐ変わる
    await page.locator('[data-b-ang="1"]').fill('180'); await page.locator('[data-b-ang="1"]').dispatchEvent('change');
    r1 = await rowOf('E1');
    ok('P9 確定のエルボの曲げ角度を 90 → 180 に変える: 確定のまま（人が入れた値）。終わりの面は Z 600・-Y 向きに変わり、3D は作り直しになる', !/仮定モデル/.test(r1) && /終わりの面の中心は X 100 \/ Y 600 \/ Z 600 mm（-Y 向き）/.test(r1) && await page.locator('#btnSaveVerifiedStep').isDisabled(), r1.slice(0, 300));
    // ごく小さい角度・曲げ半径と管の半径の差がごく小さい → 止める（CAD の計算が、1 周の輪や、つぶれた形を作るため）
    await page.locator('[data-b-ang="1"]').fill('0.05'); await page.locator('[data-b-ang="1"]').dispatchEvent('change');
    ok('P9 【安全】曲げ角度の欄に 0.05 → 採用せず、元の 180 に戻して知らせる（0.1 以上）', await page.locator('[data-b-ang="1"]').inputValue() === '180' && /曲げ角度は 0\.1 以上 180 以下/.test(await T.status()), await T.status());
    // 【2 回目の見直し】肉厚の欄: 空・読めない入力（「-」など）を、0（中実）と取り違えない
    await page.locator('[data-b-wall="1"]').click(); await page.keyboard.press('Control+A'); await page.keyboard.type('-'); await page.keyboard.press('Tab');
    ok('P9 【安全】肉厚の欄に「-」だけ → 0（中実）にせず、元の 5 に戻して知らせる', await page.locator('[data-b-wall="1"]').inputValue() === '5' && /肉厚 5/.test(await rowOf('E1')) && /肉厚は 0 以上/.test(await T.status()), await T.status());
    await page.locator('[data-b-wall="1"]').fill(''); await page.locator('[data-b-wall="1"]').dispatchEvent('change');
    ok('P9 【安全】肉厚の欄を空にする → 0（中実）にせず、元の 5 に戻す', await page.locator('[data-b-wall="1"]').inputValue() === '5' && /肉厚 5/.test(await rowOf('E1')));
    // 中実にした円筒にも、肉厚の欄が残る（あとから中空に戻せる）。一覧を作り直しても消えない
    await page.locator('[data-b-chk="2"]').uncheck(); await page.locator('[data-b-chk="2"]').check();
    ok('P9 中実（肉厚 0）の円筒の行にも、肉厚の欄がある（一覧を作り直しても消えない）', await page.locator('[data-b-wall="2"]').count() === 1 && await page.locator('[data-b-wall="2"]').inputValue() === '0');
    await page.locator('[data-b-wall="2"]').fill('4'); await page.locator('[data-b-wall="2"]').dispatchEvent('change');
    ok('P9 円筒の肉厚を 0 → 4 にすると、中空として表示される（肉厚 4）', /肉厚 4/.test(await rowOf('太い管')) && !/停止/.test(await rowOf('太い管')), (await rowOf('太い管')).slice(0, 200));
    await page.locator('[data-b-ass="2"]').click();
    await page.evaluate(() => { window.__dlgAnswer = false; });
    u0 = S.ui.length;
    await page.click('#btnBatchConfirmAssumed'); await page.waitForTimeout(500);
    const dlg9 = S.ui.slice(u0).join(' ').replace(/\s+/g, ' ');
    ok('P9 「仮定をまとめて確定」の窓に、円筒の外径と肉厚が出る', /外径 60 mm \/ 肉厚 4 mm/.test(dlg9), dlg9.slice(0, 300));
    await page.evaluate(() => { window.__dlgAnswer = true; });
    await page.locator('[data-b-ass="2"]').click();
    await page.locator('[data-b-ang="1"]').fill('90'); await page.locator('[data-b-ang="1"]').dispatchEvent('change');
    await page.locator('[data-b-r="1"]').fill('30.000001'); await page.locator('[data-b-r="1"]').dispatchEvent('change');
    ok('P9 【安全】曲げ半径 30.000001（管の半径 30）→ 差が小さすぎて作れない、と行に出る', /差が小さすぎて作れません/.test(await rowOf('E1')), (await rowOf('E1')).slice(0, 300));
    await page.locator('[data-b-r="1"]').fill('150'); await page.locator('[data-b-r="1"]').dispatchEvent('change');

    // --- P10: 【見直しの指摘】本物のキーボードで続けて入れる（Tab で次の欄へ移っても、打った文字が消えない）
    await page.click('#btnAddElbowManual');
    const iM = (await T.bodies()).length - 1;
    const nameM = (await T.bodies())[iM].split(' ')[0];
    await page.locator(`[data-b-z="${iM}"]`).click();
    for (const v of ['100', '60', '500', '300', '90', '40']) { await page.keyboard.type(v); await page.keyboard.press('Tab'); }
    const vals = await page.evaluate((i) => ['z', 'r', 'x', 'y', 'ang', 'dia'].map((k) => document.querySelector(`[data-b-${k}="${i}"]`).value).join(','), iM);
    ok('P10 Z → 曲げ半径 → X → Y → 曲げ角度 → 外径 を、Tab で移りながら続けて打てる（1 つも消えない）', vals === '100,60,500,300,90,40', vals);
    ok('P10 6 つ入れ終わると、次の欄（出ていく向き）にフォーカスがある', await page.evaluate((i) => document.activeElement === document.querySelector(`[data-b-ad="${i}"]`), iM));
    await page.locator(`[data-b-ad="${iM}"]`).selectOption('+X');
    ok('P10 向きを選んだあとも、同じ欄にフォーカスが残る（続けて Tab で移れる）', await page.evaluate((i) => document.activeElement === document.querySelector(`[data-b-ad="${i}"]`), iM));
    await page.locator(`[data-b-td="${iM}"]`).selectOption('+Y');
    ok('P10 キーボードで入れた値で、終わりの面の位置が出る', /終わりの面の中心は X 560 \/ Y 360 \/ Z 100 mm（\+Y 向き）/.test(await rowOf(nameM)), (await rowOf(nameM)).slice(0, 300));
    // クリックで欄を移る
    await page.locator(`[data-b-z="${iM}"]`).click(); await page.keyboard.press('Control+A'); await page.keyboard.type('120');
    await page.locator(`[data-b-r="${iM}"]`).click(); await page.keyboard.press('Control+A'); await page.keyboard.type('70');
    await page.locator(`[data-b-x="${iM}"]`).click();
    ok('P10 欄をクリックで移っても、打った値が入る（Z 120・曲げ半径 70）', await page.locator(`[data-b-z="${iM}"]`).inputValue() === '120' && await page.locator(`[data-b-r="${iM}"]`).inputValue() === '70' && /終わりの面の中心は X 570 \/ Y 370 \/ Z 120 mm/.test(await rowOf(nameM)), (await rowOf(nameM)).slice(0, 300));
    // 欄に打った直後に、そのまま「仮定モデル」のボタンを押す（ボタンが作り直されて、押せなくならない）
    await page.locator(`[data-b-dia="${iM}"]`).click(); await page.keyboard.press('Control+A'); await page.keyboard.type('50');
    await page.locator(`[data-b-ass="${iM}"]`).click();
    ok('P10 欄に打った直後に「仮定モデル」を押すと、1 回で確定に切り替わる（外径 50 も入っている）', (await page.locator(`[data-b-ass="${iM}"]`).innerText()).trim() === '確定' && /エルボ Φ50/.test(await rowOf(nameM)), (await rowOf(nameM)).slice(0, 200));
    // 手で足したエルボの名前が重ならない
    await page.click('#btnAddElbowManual');
    await page.click('#btnAddElbowManual');
    let names = (await T.bodies()).map((s) => s.split(' ')[0]);
    const iDel = names.indexOf('エルボ_2');
    await page.locator(`[data-b-del="${iDel}"]`).click();
    await page.click('#btnAddElbowManual');
    names = (await T.bodies()).map((s) => s.split(' ')[0]).filter((s) => /^エルボ_/.test(s));
    ok('P10 エルボを消してから足しても、同じ名前が並ばない', new Set(names).size === names.length && names.length === 3, names.join(','));

    // --- P11: 向きの 24 通りすべてを、実際の 3D で確かめる（位置と大きさが式どおり。向きの取り違えが無い）
    {
      const V = { '+X': [1, 0, 0], '-X': [-1, 0, 0], '+Y': [0, 1, 0], '-Y': [0, -1, 0], '+Z': [0, 0, 1], '-Z': [0, 0, -1] };
      const P0 = [2000, 2000, 2000], R = 150, rr = 30;
      const pairs = [];
      for (const a of Object.keys(V)) for (const t of Object.keys(V)) if (a[1] !== t[1]) pairs.push([a, t]);
      // 90° のエルボの外形: 出ていく向きには 始まりの面 〜 R + r、曲がる先には −r 〜 R、残りの軸には ±r
      const expect = ([a, t]) => {
        const mn = [0, 0, 0], mx = [0, 0, 0];
        for (let i = 0; i < 3; i++) {
          const lo = [], hi = [];
          if (V[a][i] !== 0) { lo.push(0, V[a][i] * (R + rr)); } else if (V[t][i] !== 0) { lo.push(-V[t][i] * rr, V[t][i] * R); } else { lo.push(-rr, rr); }
          mn[i] = P0[i] + Math.min(...lo); mx[i] = P0[i] + Math.max(...lo);
        }
        return [mn, mx];
      };
      n0 = await nDone();
      await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, ...pairs.map(([a, t], k) => EL({ name: `D${k}`, xMm: P0[0], yMm: P0[1], zStartMm: P0[2], axisDir: a, turnDir: t }))], flanges: [] }));
      await waitNext(n0);
      done = await last();
      const wrong = pairs.map((pr, k) => { const [mn, mx] = expect(pr); return near(by(`D${k}`), mn, mx) ? '' : `${pr.join('→')}: ${JSON.stringify(by(`D${k}`))} / 期待 ${JSON.stringify([mn, mx])}`; }).filter(Boolean);
      ok('P11 出ていく向き × 曲がる先の向きの 24 通りすべてで、3D の位置と大きさが式どおり', pairs.length === 24 && done.length === 25 && wrong.length === 0, wrong.slice(0, 3).join(' | '));
    }
    // 【2 回目の見直し】正面図の輪郭の行: Z の欄を変えると、行の説明（置く位置）もすぐ変わる
    await T.paste(recipeOf({ extractionId: p.xid, bodies: [BODY, { name: '立てた形', kind: 'EXTRUDE_LOOP', sourceId: 'L1', workPlane: 'XZ', xMm: 0, yMm: 0, zStartMm: 100, extrudeMm: 50, isAssumed: false }], flanges: [] }));
    await page.waitForTimeout(1500);
    await page.locator('[data-b-z="1"]').fill('250'); await page.locator('[data-b-z="1"]').dispatchEvent('change');
    ok('P12 正面図の輪郭の行で Z を 100 → 250 に変えると、行の説明の「Z 250 mm」がすぐ変わる', /輪郭の左下を X 0 \/ Z 250 mm に置き/.test(await rowOf('立てた形')), (await rowOf('立てた形')).slice(0, 300));
    ok('P ページのエラー 0 件・外部への通信 0 件', S.errors.length === 0 && S.ext.length === 0, S.errors.concat(S.ext).join(' | '));
    await T.ctx.close();
  });

  await browser.close();
  const fails = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\n結果: PASS ${results.length - fails} / FAIL ${fails}`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
