// 画面テスト: 壊れた DXF・意地悪な DXF・読み違えやすい図面の読み取り（V8.11 レビューB の指摘 B2/B4/B5/B7〜B10/B12〜B15/B20）。
// 使い方: node e2e_hostile_dxf.js <port>
//   - 図面はすべてこのファイルの中で文字列として作る（外部の DXF は使わない）。
//   - 多くの確認は、画面を経由せずに dxf_worker.js（Web Worker）と geometry_utils.js を直接呼ぶ。
//     画面の作り（index.html）が変わっても、読み取り部分の約束だけを確かめられるようにするため。
//   - 画面が固まる不具合の確認は、1 件ごとに新しいタブで行い、時間切れを FAIL として扱う。
const { chromium } = require('playwright');
const { installUi } = require('./_ui_helper.js');
const fs = require('fs');
const path = require('path');
const OUT = path.join(__dirname, '..', 'out', 'hostile');
fs.mkdirSync(OUT, { recursive: true });
const PORT = process.argv[2] || '8773';
const results = [];
const ok = (name, cond, extra = '') => { results.push(!!cond); console.log(cond ? 'PASS' : 'FAIL', name, String(extra).replace(/\s+/g, ' ').slice(0, 220)); };

// ---- 最小の DXF 書き出し ----
class Dxf {
  constructor() { this.header = []; this.layers = []; this.blocks = []; this.ents = []; }
  hv(name, code, val) { this.header.push(9, name, code, val); return this; }
  layer(name, { color = 7, flags = 0, lt = 'CONTINUOUS' } = {}) { this.layers.push({ name, color, flags, lt }); return this; }
  static g(arr) { const out = []; for (let i = 0; i < arr.length; i += 2) { out.push(String(arr[i])); out.push(String(arr[i + 1])); } return out.join('\n'); }
  static line(l, x1, y1, x2, y2) { return [0, 'LINE', 8, l, 10, x1, 20, y1, 11, x2, 21, y2]; }
  static circle(l, x, y, r) { return [0, 'CIRCLE', 8, l, 10, x, 20, y, 40, r]; }
  static text(l, x, y, h, s) { return [0, 'TEXT', 8, l, 10, x, 20, y, 40, h, 1, s]; }
  static rect(l, x, y, w, h) { return [...Dxf.line(l, x, y, x + w, y), ...Dxf.line(l, x + w, y, x + w, y + h), ...Dxf.line(l, x + w, y + h, x, y + h), ...Dxf.line(l, x, y + h, x, y)]; }
  add(...arrs) { for (const a of arrs) for (const q of a) this.ents.push(q); return this; }
  block(name, arr, base = [0, 0]) { this.blocks.push({ name, arr, base }); return this; }
  toString({ eof = true, endsec = true } = {}) {
    const p = [];
    p.push(0, 'SECTION', 2, 'HEADER', ...this.header, 0, 'ENDSEC');
    p.push(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, this.layers.length);
    for (const l of this.layers) p.push(0, 'LAYER', 2, l.name, 70, l.flags, 62, l.color, 6, l.lt);
    p.push(0, 'ENDTAB', 0, 'ENDSEC');
    p.push(0, 'SECTION', 2, 'BLOCKS');
    for (const b of this.blocks) p.push(0, 'BLOCK', 8, '0', 2, b.name, 70, 0, 10, b.base[0], 20, b.base[1], 30, 0, ...b.arr, 0, 'ENDBLK');
    p.push(0, 'ENDSEC');
    p.push(0, 'SECTION', 2, 'ENTITIES'); for (const q of this.ents) p.push(q);
    if (endsec) p.push(0, 'ENDSEC');
    if (eof) p.push(0, 'EOF');
    return Dxf.g(p) + '\n';
  }
}
const flange = (d, l, x, y, k = 1) => { d.add(Dxf.circle(l, x, y, 105 * k), Dxf.circle(l, x, y, 50 * k)); for (let i = 0; i < 4; i++) d.add(Dxf.circle(l, x + 87 * k * Math.cos(i * Math.PI / 2 + 0.3), y + 87 * k * Math.sin(i * Math.PI / 2 + 0.3), 9 * k)); };
// 外形レイヤーが「図面の端から端まで届く線」と誤認されないよう、離れた位置に目印の文字を置く
const far = (d) => d.add(Dxf.text('NOTE', -2000, -2000, 40, 'far-1'), Dxf.text('NOTE', 9000, 9000, 40, 'far-2'));
const base3 = () => new Dxf().layer('0').layer('OUTLINE').layer('NOTE');

(async () => {
  const browser = await chromium.launch();
  const ext = [];
  const pageErrors = [];
  async function newPage() {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
    const st = { lastPrompt: '', dialogs: [] };
    await ctx.route((url) => !url.href.startsWith('http://127.0.0.1'), (r) => { ext.push(r.request().url()); r.abort(); });
    await ctx.route('**/api/health', (r) => r.fulfill({ json: { ok: true, python: 'fake', clipboardAvailable: true } }));
    await ctx.route('**/api/clipboard', (r) => {
      if (r.request().method() === 'POST') { st.lastPrompt = JSON.parse(r.request().postData()).text; return r.fulfill({ json: { ok: true } }); }
      r.fulfill({ json: { ok: true, hash: 'h0', isRecipeCandidate: false, text: '' } });
    });
    const page = await ctx.newPage();
    page.on('dialog', async (d) => { st.dialogs.push(d.message()); await d.accept(); });
    await installUi(page, st.dialogs);
    page.on('pageerror', (e) => { pageErrors.push(e.message); console.log('PAGEERROR', e.message); });
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    // 読み取り部分を直接呼ぶための補助（画面のコードとは別に Worker とモジュールを読み込む）
    await page.evaluate(async () => {
      window.__G = await import('./geometry_utils.js');
      window.__R = {};
      window.__parse = (key, text, timeoutMs = 20000) => new Promise((resolve) => {
        const w = new Worker('./dxf_worker.js', { type: 'module' });
        const t0 = performance.now();
        const timer = setTimeout(() => { w.terminate(); resolve({ timeout: true, ms: Math.round(performance.now() - t0) }); }, timeoutMs);
        w.onmessage = (e) => {
          const m = e.data;
          if (m.type === 'progress') return;
          clearTimeout(timer); w.terminate();
          if (m.type === 'done') { window.__R[key] = m.result; resolve({ ok: true, ms: Math.round(performance.now() - t0) }); } else resolve({ error: m.message || String(m.fatalCode), ms: Math.round(performance.now() - t0) });
        };
        const buf = new TextEncoder().encode(text).buffer;
        w.postMessage({ cmd: 'parse_dxf', fileName: key + '.dxf', fileSize: buf.byteLength, arrayBuffer: buf, encoding: 'auto' }, [buf]);
      });
      // 画面と同じ考え方で「見えている要素」を作る（CAD 側で OFF・フリーズのレイヤーと hide で指定したレイヤーを外す）
      window.__visible = (key, hide = []) => {
        const r = window.__R[key];
        const hidden = new Set(hide);
        for (const l of r.layers) if (l.isOff || l.isFrozen) hidden.add(l.name);
        return r.entities.filter((e) => !hidden.has(e.layer) && !(e.ownerLayers || []).some((l) => hidden.has(l)) &&
          !((e.fromDimension || e.annotationOnly) && e.rawType !== 'TEXT' && e.rawType !== 'MTEXT'));
      };
      window.__struct = (key, eps = 0.05, hide = []) => window.__G.detectV6Structure(window.__visible(key, hide), eps, true);
      window.__issues = (key) => window.__R[key].issues.map((i) => ({ code: i.code, severity: i.severity, message: i.message }));
      window.__sug = (key) => {
        const s = window.__G.suggestSmartFilterDefaults(window.__R[key]);
        return { hideLayers: [...s.hideLayers], hideLinetypes: [...s.hideLinetypes], reasons: s.reasons, notHidden: s.notHidden || null, suspects: s.suspects || null };
      };
    });
    return { page, ctx, st };
  }
  // 1 つの確認グループを新しいタブで実行する。固まったら時間切れで FAIL にして次へ進む。
  async function group(name, ms, fn) {
    const h = await newPage();
    let timer;
    const res = await Promise.race([
      fn(h.page, h).then(() => 'ok').catch((e) => 'ERR ' + String(e && e.message || e).slice(0, 300)),
      new Promise((r) => { timer = setTimeout(() => r('TIMEOUT'), ms); })
    ]);
    clearTimeout(timer);
    if (res !== 'ok') ok(`${name}: 最後まで実行できる（固まらない・例外なし）`, false, res);
    if (res !== 'TIMEOUT') await h.ctx.close().catch(() => {}); // 固まったタブは閉じるのを待たない（最後にブラウザごと終了する）
  }
  const parse = (page, key, text, timeoutMs) => page.evaluate(([k, t, ms]) => window.__parse(k, t, ms), [key, text, timeoutMs || 20000]);
  const issues = (page, key) => page.evaluate((k) => window.__issues(k), key);
  const has = (iss, code, sev) => iss.some((i) => i.code === code && (!sev || i.severity === sev));
  const msgOf = (iss, code) => (iss.find((i) => i.code === code) || {}).message || '';
  const save = (name, text) => { const f = path.join(OUT, name); fs.writeFileSync(f, text); return f; };
  // 画面経由で読み込む（L/N/T の表示が出るまで待つ）
  async function uiLoad(page, file, timeout = 30000) {
    const t0 = Date.now();
    await page.setInputFiles('#fileInput', file);
    try { await page.waitForFunction(() => /L:\d/.test(document.getElementById('dxf-struct-badge').textContent), null, { timeout }); } catch (_) { return { failed: true, ms: Date.now() - t0 }; }
    return { ms: Date.now() - t0, badge: await page.locator('#dxf-struct-badge').innerText() };
  }
  async function uiPrompt(page, st) {
    await page.evaluate(() => { document.getElementById('prompt-copy-status').textContent = ''; });
    await page.click('#btnCopyV8Prompt');
    await page.waitForFunction(() => /コピー完了|ファイル保存/.test(document.getElementById('prompt-copy-status').textContent), null, { timeout: 15000 });
    return st.lastPrompt;
  }

  // ================= B2: レイヤー名の大文字・小文字 =================
  const fxB2 = (() => {
    const d = new Dxf().layer('0').layer('OUTLINE').layer('Kyakusaki', { flags: 1 }).layer('Customer', { color: -7 }).layer('NOTE');
    far(d);
    d.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500)); flange(d, 'OUTLINE', 800, 800);
    d.add(Dxf.text('NOTE', 100, 2600, 40, 'TANK PLAN'));
    d.add(Dxf.text('KYAKUSAKI', 100, 2000, 40, 'FROZEN-CASE-SECRET'));
    d.add(Dxf.text('CUSTOMER', 100, 1900, 40, 'OFF-CASE-SECRET'));
    d.add(Dxf.text('Kyakusaki', 100, 1800, 40, 'FROZEN-SAMECASE-SECRET'));
    // ブロックの中の要素が、綴り違いの非表示レイヤーに載っている
    d.block('BK', [...Dxf.text('kyakusaki', 0, 0, 40, 'BLOCK-CASE-SECRET'), ...Dxf.text('0', 0, 100, 40, 'BLOCK-VISIBLE')]);
    d.add([0, 'INSERT', 8, 'OUTLINE', 2, 'BK', 10, 3500, 20, 500]);
    // 配置（INSERT）が、綴り違いの非表示レイヤーに載っている（中身は表示レイヤー）
    d.block('BK2', Dxf.text('NOTE', 0, 0, 40, 'OWNER-CASE-SECRET'));
    d.add([0, 'INSERT', 8, 'cUSTOMER', 2, 'BK2', 10, 3500, 20, 900]);
    // レイヤー表に無いレイヤー（綴り違いで 2 回）
    d.add(Dxf.text('Undeclared', 100, 2300, 40, 'IMPLICIT-A'), Dxf.text('UNDECLARED', 100, 2400, 40, 'IMPLICIT-B'));
    return d.toString();
  })();
  await group('B2', 60000, async (page, h) => {
    const r = await parse(page, 'b2', fxB2);
    if (!r.ok) throw new Error('parse ' + JSON.stringify(r));
    const info = await page.evaluate(() => {
      const r = window.__R.b2;
      const sec = r.entities.filter((e) => e.text && /SECRET/.test(e.text.value)).map((e) => ({ t: e.text.value, layer: e.layer, owners: e.ownerLayers || [] }));
      const visTexts = window.__visible('b2').filter((e) => e.text).map((e) => e.text.value);
      return { layers: r.layers.map((l) => ({ name: l.name, off: !!l.isOff, frz: !!l.isFrozen, implicit: !!l.implicit, count: l.count })), sec, visTexts, entLayers: [...new Set(r.entities.map((e) => e.layer))] };
    });
    const lk = info.layers.filter((l) => /^kyakusaki$/i.test(l.name)), lc = info.layers.filter((l) => /^customer$/i.test(l.name));
    ok('B2 綴り違いのレイヤーを 1 つにまとめ、レイヤー表の綴りで表示する', lk.length === 1 && lk[0].name === 'Kyakusaki' && lk[0].frz && lc.length === 1 && lc[0].name === 'Customer' && lc[0].off, JSON.stringify(info.layers.map((l) => l.name)));
    ok('B2 要素の layer / ownerLayers がレイヤー表の綴りになる（ブロック内・配置元を含む）',
      info.sec.length === 5 && info.sec.every((s) => ['Kyakusaki', 'Customer'].includes(s.layer) || s.owners.includes('Customer')) &&
      !info.entLayers.some((n) => ['KYAKUSAKI', 'CUSTOMER', 'kyakusaki', 'cUSTOMER'].includes(n)) && !info.sec.some((s) => s.owners.some((o) => /^customer$/i.test(o) && o !== 'Customer')), JSON.stringify(info.sec));
    ok('B2 フリーズ・OFF のレイヤー（綴り違い）の文字は表示対象に入らない', !info.visTexts.some((t) => /SECRET/.test(t)) && info.visTexts.includes('BLOCK-VISIBLE') && info.visTexts.includes('TANK PLAN'), info.visTexts.join('|'));
    const iss = await issues(page, 'b2');
    const lu = info.layers.filter((l) => /^undeclared$/i.test(l.name));
    ok('B2 レイヤー表に無いレイヤーは表示のまま、名前を挙げて警告する', lu.length === 1 && lu[0].implicit && lu[0].count === 2 && has(iss, 'LAYER_NOT_IN_TABLE', 'warn') && /Undeclared/.test(msgOf(iss, 'LAYER_NOT_IN_TABLE')) && !/'0'/.test(msgOf(iss, 'LAYER_NOT_IN_TABLE')), msgOf(iss, 'LAYER_NOT_IN_TABLE') + JSON.stringify(lu));
    // 画面経由: 画面にも AI 用の指示文にも出ない
    const u = await uiLoad(page, save('b2.dxf', fxB2));
    if (u.failed) throw new Error('画面で読み込めない');
    const shown = await page.evaluate(() => [...document.querySelectorAll('#svg-entities-root text')].filter((e) => e.style.display !== 'none').map((e) => e.textContent));
    const prompt = await uiPrompt(page, h.st);
    ok('B2 画面・AI 用の指示文に、綴り違いの非表示レイヤーの文字が出ない', !shown.some((t) => /SECRET/.test(t)) && !/SECRET/.test(prompt) && /TANK PLAN/.test(prompt), `${shown.filter((t) => /SECRET/.test(t)).join('|')} / ${(prompt.match(/[A-Z-]*SECRET/g) || []).join('|')}`);
  });

  // ================= B4 / B20: 途中で切れたファイル・不正なグループコード =================
  await group('B4', 60000, async (page) => {
    const d = base3(); far(d);
    d.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500)); flange(d, 'OUTLINE', 800, 800); flange(d, 'OUTLINE', 2000, 800);
    d.add(Dxf.text('NOTE', 100, 2600, 40, 'H=925'), Dxf.text('NOTE', 100, 2700, 40, 'W=3360'));
    const full = d.toString();
    await parse(page, 'full', full);
    let iss = await issues(page, 'full');
    ok('B4 完全なファイルでは DXF_TRUNCATED を出さない', !has(iss, 'DXF_TRUNCATED'), iss.map((i) => i.code).join(','));
    // 2 個目のフランジの途中で切る
    const cut = full.slice(0, full.lastIndexOf('CIRCLE', full.lastIndexOf('CIRCLE', full.lastIndexOf('H=925')) - 200) + 20);
    await parse(page, 'cut', cut);
    iss = await issues(page, 'cut');
    ok('B4 途中で切れたファイルは error の DXF_TRUNCATED を出す', has(iss, 'DXF_TRUNCATED', 'error') && /途中で切れています/.test(msgOf(iss, 'DXF_TRUNCATED')) && /読み取れた分だけを表示しています/.test(msgOf(iss, 'DXF_TRUNCATED')), msgOf(iss, 'DXF_TRUNCATED') || iss.map((i) => i.code).join(','));
    // EOF はあるが ENDSEC が無い
    await parse(page, 'nosec', d.toString({ endsec: false }));
    iss = await issues(page, 'nosec');
    ok('B4 セクションが閉じていないファイルも DXF_TRUNCATED', has(iss, 'DXF_TRUNCATED', 'error') && /ENTITIES/.test(msgOf(iss, 'DXF_TRUNCATED')), msgOf(iss, 'DXF_TRUNCATED'));
    // 閉じたポリラインの途中で切れた場合、頂点が足りない形をそれらしく出さない
    const d2 = base3(); far(d2);
    d2.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500));
    d2.add([0, 'LWPOLYLINE', 8, 'OUTLINE', 90, 6, 70, 1, 10, 4000, 20, 0, 10, 5000, 20, 0, 10, 5000, 20, 800, 10, 4700, 20, 800, 10, 4700, 20, 1500, 10, 4000, 20, 1500]);
    const f2 = d2.toString();
    const cut2 = f2.slice(0, f2.indexOf('4700') - 4); // 3 頂点目まで
    await parse(page, 'cutpl', cut2);
    iss = await issues(page, 'cutpl');
    const plCount = await page.evaluate(() => window.__R.cutpl.entities.filter((e) => e.rawType === 'LWPOLYLINE').length);
    const loops = await page.evaluate(() => window.__struct('cutpl').loops.map((l) => [l.widthRaw, l.heightRaw]));
    ok('B4 途中で切れた最後の要素は捨てる（三角形などの別の形にしない）', plCount === 0 && loops.length === 1 && loops[0][0] === 3000 && has(iss, 'DXF_TRUNCATED', 'error') && /LWPOLYLINE/.test(msgOf(iss, 'DXF_TRUNCATED')), `pl=${plCount} loops=${JSON.stringify(loops)} ${msgOf(iss, 'DXF_TRUNCATED')}`);
    // グループコードが整数でない
    const bad = full.replace('\n0\nTEXT\n8\nNOTE\n10\n100\n20\n2600', '\n0.0\nTEXT\n8\nNOTE\n10abc\n100\n20\n2600');
    if (bad === full) throw new Error('fixture replace failed');
    await parse(page, 'badcode', bad);
    iss = await issues(page, 'badcode');
    const mal = iss.filter((i) => i.code === 'MALFORMED_GROUP_CODE').map((i) => i.message).join(' ');
    ok('B20 グループコード "0.0" "10abc" は不正として扱う（数字の頭だけ読んで受け入れない）', /'0\.0'/.test(mal) && /'10abc'/.test(mal), mal || iss.map((i) => i.code).join(','));
  });

  // ================= B14: ブロック配置（INSERT）の展開 =================
  const fxL = (() => { // 30×30 の配列の中に 200×200 の配列（展開すると 7,200 万要素）
    const d = new Dxf().layer('0').layer('OUTLINE');
    d.block('LEAF', [...Dxf.line('0', 0, 0, 1, 0), ...Dxf.circle('0', 0, 0, 0.3)]);
    d.block('MID', [0, 'INSERT', 8, '0', 2, 'LEAF', 10, 0, 20, 0, 70, 200, 71, 200, 44, 1, 45, 1]);
    d.add([0, 'INSERT', 8, 'OUTLINE', 2, 'MID', 10, 0, 20, 0, 70, 30, 71, 30, 44, 300, 45, 300]);
    d.add(Dxf.rect('OUTLINE', -5000, 0, 3000, 1500));
    return d.toString();
  })();
  const fxM = (() => { // 自分自身を 12 個含むブロック
    const d = new Dxf().layer('0').layer('OUTLINE');
    const ins = []; for (let i = 0; i < 12; i++) ins.push(0, 'INSERT', 8, '0', 2, 'SELF', 10, i, 20, 0);
    d.block('SELF', [...Dxf.line('0', 0, 0, 1, 0), ...ins]);
    d.add([0, 'INSERT', 8, 'OUTLINE', 2, 'SELF', 10, 0, 20, 0]);
    d.add(Dxf.rect('OUTLINE', -5000, 0, 3000, 1500));
    return d.toString();
  })();
  await group('B14', 120000, async (page) => {
    let r = await parse(page, 'L', fxL, 30000);
    let iss = r.ok ? await issues(page, 'L') : [];
    const nL = r.ok ? await page.evaluate(() => window.__R.L.entities.length) : -1;
    ok('B14 入れ子の巨大配列は数秒以内に止まり、error の INSERT_BUDGET_EXCEEDED を出す', r.ok && r.ms < 8000 && has(iss, 'INSERT_BUDGET_EXCEEDED', 'error'), `${JSON.stringify(r)} n=${nL} ${msgOf(iss, 'INSERT_BUDGET_EXCEEDED')}`);
    ok('B14 上限を超えた配置は途中までの中身を出さない（他の図形は残る）', r.ok && nL < 1000 && (await page.evaluate(() => window.__struct('L').loops.length)) === 1, `n=${nL}`);
    r = await parse(page, 'M', fxM, 30000);
    iss = r.ok ? await issues(page, 'M') : [];
    ok('B14 自分自身を含むブロックは数秒以内に止まり、error の INSERT_CYCLE を出す', r.ok && r.ms < 5000 && has(iss, 'INSERT_CYCLE', 'error') && /SELF/.test(msgOf(iss, 'INSERT_CYCLE')), `${JSON.stringify(r)} ${msgOf(iss, 'INSERT_CYCLE')}`);
    // 間接の循環（A→B→A）
    const dc = new Dxf().layer('0').layer('OUTLINE');
    dc.block('A', [...Dxf.line('0', 0, 0, 1, 0), 0, 'INSERT', 8, '0', 2, 'B', 10, 0, 20, 0, 0, 'INSERT', 8, '0', 2, 'B', 10, 5, 20, 0]);
    dc.block('B', [...Dxf.circle('0', 0, 0, 2), 0, 'INSERT', 8, '0', 2, 'A', 10, 0, 20, 0, 0, 'INSERT', 8, '0', 2, 'A', 10, 5, 20, 0]);
    dc.add([0, 'INSERT', 8, 'OUTLINE', 2, 'A', 10, 0, 20, 0]);
    r = await parse(page, 'cyc2', dc.toString(), 30000);
    iss = r.ok ? await issues(page, 'cyc2') : [];
    const nc = r.ok ? await page.evaluate(() => window.__R.cyc2.entities.filter((e) => e.rawType === 'CIRCLE').length) : -1;
    ok('B14 間接の循環（A→B→A）も INSERT_CYCLE。循環しない分（線 1・円 2）は展開する', r.ok && has(iss, 'INSERT_CYCLE', 'error') && nc === 2, `${JSON.stringify(r)} circles=${nc}`);
    // 循環ではない入れ子・同じブロックの複数配置は、これまでどおり展開する
    const dn = new Dxf().layer('0').layer('OUTLINE');
    dn.block('LEAF', Dxf.circle('0', 0, 0, 5));
    dn.block('TOP', [0, 'INSERT', 8, '0', 2, 'LEAF', 10, 0, 20, 0, 0, 'INSERT', 8, '0', 2, 'LEAF', 10, 50, 20, 0]);
    dn.add([0, 'INSERT', 8, 'OUTLINE', 2, 'TOP', 10, 0, 20, 0], [0, 'INSERT', 8, 'OUTLINE', 2, 'TOP', 10, 0, 20, 100], [0, 'INSERT', 8, 'OUTLINE', 2, 'LEAF', 10, 0, 20, 200]);
    r = await parse(page, 'nest', dn.toString());
    iss = await issues(page, 'nest');
    const nn = await page.evaluate(() => window.__R.nest.entities.filter((e) => e.rawType === 'CIRCLE').length);
    ok('B14 循環でない入れ子・同じブロックの複数配置は誤検知しない', nn === 5 && !has(iss, 'INSERT_CYCLE') && !has(iss, 'INSERT_BUDGET_EXCEEDED') && !has(iss, 'INSERT_ARRAY_CLIPPED'), `circles=${nn} ${iss.map((i) => i.code).join(',')}`);
    // 配列の行・列の切り詰め
    const d2 = new Dxf().layer('0').layer('OUTLINE');
    d2.block('LEAF', Dxf.circle('0', 0, 0, 0.3));
    d2.add([0, 'INSERT', 8, 'OUTLINE', 2, 'LEAF', 10, 0, 20, 0, 70, 250, 71, 2, 44, 1, 45, 1]); // 500 個のはずが 400 個になる
    r = await parse(page, 'L2', d2.toString());
    iss = await issues(page, 'L2');
    const n2 = await page.evaluate(() => window.__R.L2.entities.filter((e) => e.rawType === 'CIRCLE').length);
    ok('B14 配列の列・行を 200 で切り詰めたら warn で個数を知らせる', n2 === 400 && has(iss, 'INSERT_ARRAY_CLIPPED', 'warn') && /100/.test(msgOf(iss, 'INSERT_ARRAY_CLIPPED')) && /250/.test(msgOf(iss, 'INSERT_ARRAY_CLIPPED')), `n=${n2} ${msgOf(iss, 'INSERT_ARRAY_CLIPPED')}`);
    // 画面経由でも数秒で読み終わる
    const uL = await uiLoad(page, save('L.dxf', fxL), 20000);
    ok('B14 画面: 入れ子の巨大配列の DXF が 10 秒以内に読み終わる', !uL.failed && uL.ms < 10000, JSON.stringify(uL));
    const uM = await uiLoad(page, save('M.dxf', fxM), 20000);
    ok('B14 画面: 自己参照ブロックの DXF が 10 秒以内に読み終わる', !uM.failed && uM.ms < 10000, JSON.stringify(uM));
  });

  // ================= B13 / B20: 異常な数値 =================
  await group('B13 異常な数値（Worker）', 60000, async (page) => {
    const d = base3(); far(d);
    d.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500)); flange(d, 'OUTLINE', 800, 800);
    d.add(Dxf.line('OUTLINE', '1e308', 0, 100, 100), Dxf.line('OUTLINE', '1e15', 0, 100, 100), Dxf.circle('OUTLINE', 500, 500, '1e308'));
    d.add([0, 'LWPOLYLINE', 8, 'OUTLINE', 90, 3, 70, 1, 10, 4000, 20, 0, 42, '1e9', 10, 4100, 20, 0, 42, '-1e-7', 10, 4100, 20, 100]); // ふくらみ 1e9
    d.add([0, 'LWPOLYLINE', 8, 'OUTLINE', 90, 3, 70, 1, 10, 5000, 20, 0, 42, 'x', 10, 5100, 20, 0, 10, 5100, 20, 100]);             // ふくらみが数字でない
    d.add([0, 'LWPOLYLINE', 8, 'OUTLINE', 90, 3, 70, 1, 10, 6000, 20, 0, 10, 6100, 20, 0, 10, 6100, 20, 'NaN']);                    // 座標が数字でない
    d.block('Z', Dxf.circle('0', 10, 10, 5));
    d.add([0, 'INSERT', 8, 'OUTLINE', 2, 'Z', 10, 1500, 20, 700, 41, 0, 42, 0], [0, 'INSERT', 8, 'OUTLINE', 2, 'Z', 10, 1600, 20, 700, 41, '1e300', 42, '1e300'], [0, 'INSERT', 8, 'OUTLINE', 2, 'Z', 10, 1700, 20, 700, 41, 2, 42, 2]);
    const r = await parse(page, 'num', d.toString());
    if (!r.ok) throw new Error('parse ' + JSON.stringify(r));
    const iss = await issues(page, 'num');
    const info = await page.evaluate(() => {
      const r = window.__R.num;
      let bad = 0;
      const chk = (o) => { if (typeof o === 'number') { if (!Number.isFinite(o) || Math.abs(o) > 1e12) bad++; } else if (o && typeof o === 'object') for (const k in o) chk(o[k]); };
      for (const e of r.entities) chk(e.geometry);
      const s = window.__struct('num');
      return { bad, bbox: r.bbox, pl: r.entities.filter((e) => e.rawType === 'LWPOLYLINE').length, insCircles: r.entities.filter((e) => e.rawType === 'CIRCLE' && /::/.test(e.entityId)).map((e) => e.geometry.radius), loops: s.loops.map((l) => [l.widthRaw, l.heightRaw]), noz: s.nozzles.map((n) => [n.diameterRaw, n.boltHoleCount]) };
    });
    ok('B13 桁あふれ・数字でない座標／半径／ふくらみの要素は下流へ渡さない', info.bad === 0 && info.pl === 0 && Math.abs(info.bbox.maxX) < 1e6 && Math.abs(info.bbox.minX) < 1e6, JSON.stringify(info));
    ok('B13 読み飛ばした件数と要素 ID を warn の BAD_NUMBER_DROPPED で知らせる', has(iss, 'BAD_NUMBER_DROPPED', 'warn') && /8 件/.test(msgOf(iss, 'BAD_NUMBER_DROPPED')), msgOf(iss, 'BAD_NUMBER_DROPPED') || iss.map((i) => i.code).join(','));
    ok('B13 正常な図形（外形 3000×1500・フランジ 4 穴・倍率 2 のブロックの円）はそのまま残る', info.loops.length === 1 && info.loops[0][0] === 3000 && info.loops[0][1] === 1500 && info.noz.some((n) => n[0] === 210 && n[1] === 4) && info.insCircles.length === 1 && info.insCircles[0] === 10, JSON.stringify(info));
  });
  await group('B13 巨大座標で輪郭検出が固まらない', 20000, async (page) => {
    const n = await page.evaluate(() => {
      const L = (id, x1, y1, x2, y2) => ({ entityId: id, rawType: 'LINE', layer: 'A', geometry: { start: { x: x1, y: y1 }, end: { x: x2, y: y2 } } });
      const ents = [L('a', 0, 0, 100, 0), L('b', 100, 0, 100, 50), L('c', 100, 50, 0, 50), L('d', 0, 50, 0, 0), L('big', 1e308, 0, 100, 100), L('nan', NaN, 0, 5, 5), L('inf', Infinity, 0, 7, 7)];
      const r = window.__G.detectAutoLoopsAndCircles(ents, 0.05, true);
      return { loops: r.loops.map((l) => [l.widthRaw, l.heightRaw]), unclosed: r.unclosed.length };
    });
    ok('B13 x=1e308・NaN・Infinity の線が混ざっても輪郭検出が返る（正常な矩形は検出）', n.loops.length === 1 && n.loops[0][0] === 100 && n.loops[0][1] === 50, JSON.stringify(n));
  });
  const fxEps0 = (() => {
    const d = base3(); const X = 35000000, Y = 12000000;
    d.add(Dxf.rect('OUTLINE', X, Y, 3000, 1500), Dxf.text('NOTE', X - 2000, Y - 2000, 40, 'a'), Dxf.text('NOTE', X + 9000, Y + 9000, 40, 'b'));
    return d.toString();
  })();
  await group('B13 許容誤差 0 ＋ 世界座標で固まらない', 30000, async (page) => {
    await parse(page, 'eps0', fxEps0);
    const s = await page.evaluate(() => [0, 0.05, 1e-7].map((eps) => window.__struct('eps0', eps).loops.map((l) => [l.widthRaw, l.heightRaw])));
    ok('B13 X=35,000,000 の図面を許容誤差 0 / 0.05 / 1e-7 で輪郭検出できる', s.every((x) => x.length === 1 && x[0][0] === 3000 && x[0][1] === 1500), JSON.stringify(s));
  });
  await group('B13 画面: 許容誤差 0 で再抽出しても固まらない', 40000, async (page) => {
    const u = await uiLoad(page, save('eps0.dxf', fxEps0));
    if (u.failed) throw new Error('画面で読み込めない');
    const badge = await page.evaluate(() => { document.getElementById('inpAutoEps').value = '0'; document.getElementById('btnApplyFilterRedetect').click(); return document.getElementById('dxf-struct-badge').textContent; });
    ok('B13 画面: 世界座標の図面を許容誤差 0 で再抽出できる', /L:1/.test(badge), badge);
  });

  // ================= B15: 寸法文字 =================
  await group('B15', 60000, async (page) => {
    const mk = (lfac) => {
      const d = new Dxf(); if (lfac !== null) d.hv('$DIMLFAC', 40, lfac); d.hv('$DIMSCALE', 40, 1);
      d.layer('0').layer('OUTLINE').layer('DIM'); far2(d);
      d.add(Dxf.rect('OUTLINE', 0, 0, 224, 93.33));
      d.add([0, 'DIMENSION', 8, 'DIM', 2, '*D1', 10, 0, 20, -20, 11, 112, 21, -20, 70, 0, 1, '', 13, 0, 23, 0, 14, 224, 24, 0, 42, 224.0]); // ブロック名はあるが定義が無い
      d.add([0, 'DIMENSION', 8, 'DIM', 10, 250, 20, 0, 11, 250, 21, 46, 70, 0, 1, '<> TYP', 13, 224, 23, 0, 14, 224, 24, 93.33, 42, 93.33, 50, 90]);
      d.add([0, 'DIMENSION', 8, 'DIM', 10, 300, 20, 0, 11, 300, 21, 46, 70, 0, 1, 'REF ONLY', 13, 224, 23, 0, 14, 224, 24, 93.33, 42, 93.33, 50, 90]); // 上書き文字のみ（実測値は使わない）
      d.add([0, 'DIMENSION', 8, 'DIM', 10, 400, 20, 0, 11, 400, 21, 46, 70, 2, 1, '', 13, 224, 23, 0, 14, 224, 24, 93.33, 42, 1.5708]); // 角度寸法（実測値は角度。長さの倍率は掛けない）
      return d.toString();
    };
    function far2(d) { d.add(Dxf.text('DIM', -500, -500, 3, 'far-1'), Dxf.text('DIM', 900, 900, 3, 'far-2')); }
    await parse(page, 'dim15', mk(15));
    await parse(page, 'dim1', mk(null));
    const get = (k) => page.evaluate((key) => window.__R[key].entities.filter((e) => e.fromDimension && e.text).map((e) => [e.text.value, e.derivedFromMeasurement === true]), k);
    const t15 = await get('dim15'), t1 = await get('dim1');
    const iss = await issues(page, 'dim15');
    ok('B15 実測値から作る寸法文字に $DIMLFAC を掛ける（224×15=3360 / 93.33×15=1399.95）', t15.some((t) => t[0] === '3360') && t15.some((t) => t[0] === '1399.95 TYP') && t1.some((t) => t[0] === '224') && t1.some((t) => t[0] === '93.33 TYP'), JSON.stringify(t15) + JSON.stringify(t1));
    ok('B15 角度寸法の実測値には $DIMLFAC を掛けない', t15.some((t) => t[0] === '1.5708' && t[1]), JSON.stringify(t15));
    ok('B15 実測値から作った文字にだけ derivedFromMeasurement: true を付ける', t15.filter((t) => t[1]).length === 3 && t15.some((t) => t[0] === 'REF ONLY' && !t[1]), JSON.stringify(t15));
    ok('B15 実測値から作った件数を warn で知らせる', has(iss, 'DIMENSION_TEXT_FROM_MEASUREMENT', 'warn') && /3 件/.test(msgOf(iss, 'DIMENSION_TEXT_FROM_MEASUREMENT')) && /実測値から作りました/.test(msgOf(iss, 'DIMENSION_TEXT_FROM_MEASUREMENT')) && /CAD の表示と違うことがあります/.test(msgOf(iss, 'DIMENSION_TEXT_FROM_MEASUREMENT')), msgOf(iss, 'DIMENSION_TEXT_FROM_MEASUREMENT') || iss.map((i) => i.code).join(','));
  });

  // ================= B7: 外形レイヤーを「図面の外周枠」として外さない =================
  await group('B7', 60000, async (page) => {
    // 枠の無い図面: 外形レイヤー（20 要素以下）の上下の線が図面の端から端まで届く
    const d = base3();
    d.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500)); flange(d, 'OUTLINE', 800, 800);
    d.add(Dxf.text('NOTE', 100, 700, 40, 'TANK PLAN'));
    await parse(page, 'b7a', d.toString());
    let s = await page.evaluate(() => window.__sug('b7a'));
    ok('B7 円を含む外形レイヤーは「外周枠」として自動で外さず、理由を返す', !s.hideLayers.includes('OUTLINE') && Array.isArray(s.notHidden) && s.notHidden.some((n) => n.layer === 'OUTLINE' && n.why === 'HAS_CIRCLES' && /OUTLINE/.test(n.message)), JSON.stringify(s));
    // 円は無いが、外すと輪郭が 1 つも残らない
    const d2 = base3();
    d2.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500), Dxf.text('NOTE', 100, 700, 40, 'SIDE VIEW'));
    await parse(page, 'b7b', d2.toString());
    s = await page.evaluate(() => window.__sug('b7b'));
    ok('B7 外すと輪郭が 0 件になるレイヤーは外さず、理由を返す', !s.hideLayers.includes('OUTLINE') && Array.isArray(s.notHidden) && s.notHidden.some((n) => n.layer === 'OUTLINE' && n.why === 'WOULD_LEAVE_NO_LOOP'), JSON.stringify(s));
    // 本物の外周枠（別レイヤーに本体の輪郭がある）は、これまでどおり外す
    const d3 = new Dxf().layer('0').layer('OUTLINE').layer('WK1').layer('NOTE');
    d3.add(Dxf.rect('WK1', -200, -200, 6000, 4000));
    d3.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500)); flange(d3, 'OUTLINE', 800, 800);
    d3.add(Dxf.text('NOTE', 100, 2600, 40, 'TANK PLAN'));
    await parse(page, 'b7c', d3.toString());
    s = await page.evaluate(() => window.__sug('b7c'));
    ok('B7 本物の外周枠レイヤーはこれまでどおり自動で外す', s.hideLayers.includes('WK1') && !s.hideLayers.includes('OUTLINE') && s.reasons.some((x) => x.includes("'WK1'") && /外周枠/.test(x)), JSON.stringify(s));
  });

  // ================= B5: 図枠・表題欄の検出 =================
  await group('B5', 60000, async (page) => {
    const hideNames = ['標題欄', 'WAKU', 'ZUWAKU', 'T-BLOCK', 'TBLOCK', '客先', 'SHEET', 'A1-SHEET', 'FORMAT', 'タイトル', '社名', '改訂', 'Title', '図面枠'];
    const keepNames = ['TB', 'REVISION', 'TUBESHEET', 'KYAKUSAKI', 'STAMP', 'OUTLETBLOCK'];
    const d = base3(); far(d);
    d.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500));
    [...hideNames, ...keepNames].forEach((n, i) => { d.layer(n); d.add(Dxf.text(n, 100, 3000 + i * 100, 40, `T-${i}`)); for (let k = 0; k < 22; k++) d.add(Dxf.line(n, 4000 + k * 10, 3000 + i * 100, 4005 + k * 10, 3000 + i * 100)); });
    await parse(page, 'names', d.toString());
    let s = await page.evaluate(() => window.__sug('names'));
    ok('B5 図枠・表題欄らしいレイヤー名（標題・WAKU・T-BLOCK・客先・社名・SHEET・FORMAT・タイトル・改訂）を外す', hideNames.every((n) => s.hideLayers.includes(n)), 'not hidden: ' + hideNames.filter((n) => !s.hideLayers.includes(n)).join(','));
    ok('B5 紛らわしい名前（TB・REVISION・TUBESHEET など）は外さない', keepNames.every((n) => !s.hideLayers.includes(n)) && !s.hideLayers.includes('OUTLINE'), 'hidden: ' + keepNames.filter((n) => s.hideLayers.includes(n)).join(','));
    // 表題欄がブロック（名前に TITLE・図枠）としてレイヤー "0" に配置されている
    const p = base3();
    const blk = [...Dxf.rect('0', 0, 0, 6000, 4000), ...Dxf.rect('0', 4500, 0, 1500, 600), ...Dxf.text('0', 4550, 450, 40, 'CUSTOMER: SECRET-CORP'), ...Dxf.text('0', 4550, 300, 40, 'PRJ-SECRET-77')];
    p.block('TITLE_図枠_A1', blk);
    p.add([0, 'INSERT', 8, '0', 66, 1, 2, 'TITLE_図枠_A1', 10, -200, 20, -200], [0, 'ATTRIB', 8, '0', 10, 4350, 20, -50, 40, 40, 1, 'DWG-SECRET-001', 2, 'DWGNO', 70, 0], [0, 'SEQEND', 8, '0']);
    for (let i = 0; i < 30; i++) p.add(Dxf.line('0', 100 + i * 10, 3600, 105 + i * 10, 3600));
    p.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500)); flange(p, 'OUTLINE', 800, 800);
    for (let i = 0; i < 25; i++) p.add(Dxf.line('OUTLINE', 100 + i * 10, 3500, 105 + i * 10, 3500));
    await parse(page, 'p23', p.toString());
    s = await page.evaluate(() => window.__sug('p23'));
    ok('B5 図枠らしい名前のブロックが共有レイヤーに表示されていたら suspects で知らせる（レイヤーは外さない）',
      !s.hideLayers.includes('0') && Array.isArray(s.suspects) && s.suspects.some((x) => x.kind === 'block' && x.name === 'TITLE_図枠_A1' && x.count >= 10), JSON.stringify(s.suspects) + ' ' + s.hideLayers.join(','));
    let loops = await page.evaluate(() => window.__struct('p23').loops.map((l) => [l.id, l.widthRaw, l.heightRaw, l.maybeFrame]));
    ok('B5 図面全体を囲む 4 辺の矩形に maybeFrame: true を付ける（番号・件数は変えない）', loops.some((l) => l[1] === 6000 && l[2] === 4000 && l[3] === true) && loops.some((l) => l[1] === 3000 && l[2] === 1500 && l[3] === false), JSON.stringify(loops));
    // 図枠の線がレイヤー "0" に直接描かれている
    const q = base3();
    q.add(Dxf.rect('0', -200, -200, 6000, 4000), Dxf.rect('0', 4300, -200, 1500, 600));
    for (let i = 0; i < 30; i++) q.add(Dxf.line('0', 100 + i * 10, 3600, 105 + i * 10, 3600));
    q.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500)); flange(q, 'OUTLINE', 800, 800); flange(q, 'OUTLINE', 2000, 800);
    q.add(Dxf.text('NOTE', 100, 2600, 40, 'TANK PLAN'));
    await parse(page, 'frame0', q.toString());
    loops = await page.evaluate(() => window.__struct('frame0').loops.map((l) => [l.id, l.widthRaw, l.heightRaw, l.maybeFrame]));
    ok('B5 レイヤー "0" に直接描かれた図枠も maybeFrame: true', loops.some((l) => l[1] === 6000 && l[2] === 4000 && l[3] === true) && loops.filter((l) => l[3] === true).length === 1, JSON.stringify(loops));
    // 枠の無い図面の本体は maybeFrame にしない
    const t = base3(); far(t);
    t.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500), Dxf.rect('OUTLINE', 1000, 500, 600, 400)); flange(t, 'OUTLINE', 400, 800);
    await parse(page, 'noframe', t.toString());
    loops = await page.evaluate(() => window.__struct('noframe').loops.map((l) => [l.id, l.widthRaw, l.heightRaw, l.maybeFrame]));
    ok('B5 図面の一部でしかない本体の矩形は maybeFrame: false', loops.length === 2 && loops.every((l) => l[3] === false), JSON.stringify(loops));
  });

  // ================= B8: ラベルの多い正面図を表にしない =================
  await group('B8', 60000, async (page) => {
    const d = base3(); far(d);
    d.add(Dxf.rect('OUTLINE', 0, 3000, 3360, 1400)); flange(d, 'OUTLINE', 800, 3700);
    d.add(Dxf.rect('OUTLINE', 0, 0, 3360, 925)); // 正面図
    ['HHL', 'HL', 'LL', 'LLL', 'N1', 'N2', 'MH', 'DRAIN'].forEach((s, i) => d.add(Dxf.text('NOTE', 200 + (i % 4) * 700, 700 - Math.floor(i / 4) * 400, 40, s)));
    // 罫線のある本物の表（見出し語なし・文字 8 個）
    d.add(Dxf.rect('OUTLINE', 5000, 0, 2800, 800));
    d.add(Dxf.line('OUTLINE', 5000, 400, 7800, 400), Dxf.line('OUTLINE', 5700, 0, 5700, 800), Dxf.line('OUTLINE', 6400, 0, 6400, 800), Dxf.line('OUTLINE', 7100, 0, 7100, 800));
    ['A1', 'B1', 'C1', 'D1', 'A2', 'B2', 'C2', 'D2'].forEach((s, i) => d.add(Dxf.text('NOTE', 5100 + (i % 4) * 700, 550 - Math.floor(i / 4) * 400, 40, s)));
    // 見出し語のある表（罫線なし・文字 4 個）
    d.add(Dxf.rect('OUTLINE', 5000, 2000, 2800, 800));
    ['No.', '名称', '1', 'INLET'].forEach((s, i) => d.add(Dxf.text('NOTE', 5100 + (i % 2) * 1400, 2550 - Math.floor(i / 2) * 400, 40, s)));
    // 文字が 16 個入った罫線なしの矩形（側面図）
    d.add(Dxf.rect('OUTLINE', 0, -2000, 3360, 925));
    for (let i = 0; i < 16; i++) d.add(Dxf.text('NOTE', 100 + (i % 8) * 400, -1300 - Math.floor(i / 8) * 400, 40, `L${i}`));
    // 液面線（全幅の横線 3 本）とラベル 8 個のある正面図
    d.add(Dxf.rect('OUTLINE', 0, -4000, 3360, 925));
    for (const y of [-3300, -3500, -3700]) d.add(Dxf.line('OUTLINE', 0, y, 3360, y));
    ['HHL', 'HL', 'LL', 'LLL', 'N1', 'N2', 'MH', 'DRAIN'].forEach((s, i) => d.add(Dxf.text('NOTE', 200 + (i % 4) * 700, -3250 - Math.floor(i / 4) * 300, 40, s)));
    await parse(page, 'b8', d.toString());
    const s = await page.evaluate(() => { const s = window.__struct('b8'); return { loops: s.loops.map((l) => [l.id, l.bbox.minX, l.bbox.minY, l.widthRaw, l.heightRaw, l.tableCandidate === true]), tables: s.tables.map((t) => [t.id, t.bbox.minX, t.bbox.minY, t.parsedTable.rowCount]) }; });
    const front = s.loops.find((l) => l[1] === 0 && l[2] === 0), side = s.loops.find((l) => l[1] === 0 && l[2] === -2000), plan = s.loops.find((l) => l[2] === 3000);
    ok('B8 ラベルが 8 個入った正面図の矩形は本体候補（L#）のまま、tableCandidate: true', !!front && front[3] === 3360 && front[4] === 925 && front[5] === true && !s.tables.some((t) => t[1] === 0 && t[2] === 0), JSON.stringify(s));
    ok('B8 文字が 16 個入った罫線なしの矩形も本体候補のまま、tableCandidate: true', !!side && side[5] === true && !s.tables.some((t) => t[2] === -2000), JSON.stringify(s));
    const level = s.loops.find((l) => l[1] === 0 && l[2] === -4000);
    ok('B8 横線（液面線）だけが入った正面図は表にしない（本体候補のまま、tableCandidate: true）', !!level && level[5] === true && !s.tables.some((t) => t[2] === -4000), JSON.stringify(s));
    ok('B8 罫線（縦・横の全幅の線）のある矩形・見出し語のある矩形は表（T#）にする', s.tables.some((t) => t[1] === 5000 && t[2] === 0 && t[3] === 2) && s.tables.some((t) => t[1] === 5000 && t[2] === 2000) && s.tables.length === 2, JSON.stringify(s.tables));
    ok('B8 文字の少ない本体には tableCandidate を付けない', !!plan && plan[5] === false, JSON.stringify(plan));
  });

  // ================= B9: 丸いタンクのノズルを飲み込まない =================
  await group('B9', 60000, async (page) => {
    const nz = (k) => page.evaluate((key) => window.__struct(key).nozzles.map((n) => ({ id: n.id, x: Math.round(n.center.x), y: Math.round(n.center.y), dia: Math.round(n.diameterRaw * 100) / 100, holes: n.boltHoleCount, conc: n.concentricCount, labels: n.nearbyLabels })), k);
    // F: r=1000 のタンクに、ほぼ同じ半径上の φ120 ノズル 4 個
    const f = base3();
    f.add(Dxf.circle('OUTLINE', 0, 0, 1000));
    [[700, 0], [0, 650], [-720, 100], [100, -690]].forEach(([x, y]) => f.add(Dxf.circle('OUTLINE', x, y, 60)));
    f.add(Dxf.circle('OUTLINE', 300, 300, 100));
    f.add(Dxf.text('NOTE', -900, 1200, 40, 'ROUND TANK D2000'));
    await parse(page, 'f', f.toString());
    let n = await nz('f');
    ok('B9 タンクの円に載った 4 個のノズルをボルト穴として吸収しない', n.length === 6 && n.find((x) => x.dia === 2000).holes === 0 && n.filter((x) => x.dia === 120).length === 4, JSON.stringify(n));
    // F2: r=1500 のタンクの中心から 36 ずれた位置にフランジ付きノズル
    const g = base3(); far(g);
    g.add(Dxf.circle('OUTLINE', 0, 0, 1500)); flange(g, 'OUTLINE', 30, 20); flange(g, 'OUTLINE', 900, 0);
    g.add(Dxf.text('NOTE', 60, 160, 40, 'N1 100A'));
    await parse(page, 'f2', g.toString());
    n = await nz('f2');
    const tank = n.find((x) => x.dia === 3000), c1 = n.find((x) => x.x === 30 && x.y === 20), c2 = n.find((x) => x.x === 900 && x.y === 0);
    ok('B9 タンク中心付近のフランジはタンクと別のノズル（4 穴）として残る', n.length === 3 && !!tank && tank.holes === 0 && tank.conc === 1 && !!c1 && c1.dia === 210 && c1.holes === 4 && !!c2 && c2.holes === 4, JSON.stringify(n));
    ok('B9 近くのラベルは、タンクではなく近いほうのフランジに付く', !!c1 && c1.labels.includes('N1 100A'), JSON.stringify(n.map((x) => [x.id, x.labels])));
    // これまでどおり読めるもの: 穴あきフランジ / 閉止フランジ（内側の円なし）/ 一部の穴が隠れたフランジ / 二重に描かれた穴 / タンク上のフランジ付きノズル 4 個
    const c = base3(); far(c);
    flange(c, 'OUTLINE', 0, 0);
    c.add(Dxf.circle('OUTLINE', 1000, 0, 100)); for (let i = 0; i < 8; i++) c.add(Dxf.circle('OUTLINE', 1000 + 80 * Math.cos(i * Math.PI / 4), 80 * Math.sin(i * Math.PI / 4), 9));
    c.add(Dxf.circle('OUTLINE', 2000, 0, 100), Dxf.circle('OUTLINE', 2000, 0, 50)); for (let i = 0; i < 8; i++) if (i !== 2 && i !== 3) c.add(Dxf.circle('OUTLINE', 2000 + 80 * Math.cos(i * Math.PI / 4), 80 * Math.sin(i * Math.PI / 4), 9));
    c.add(Dxf.circle('OUTLINE', 3000, 0, 100), Dxf.circle('OUTLINE', 3000, 0, 50)); for (let i = 0; i < 4; i++) for (let k = 0; k < 2; k++) c.add(Dxf.circle('OUTLINE', 3000 + 80 * Math.cos(i * Math.PI / 2), 80 * Math.sin(i * Math.PI / 2), 9));
    c.add(Dxf.circle('OUTLINE', 0, 5000, 2000)); for (let i = 0; i < 4; i++) flange(c, 'OUTLINE', 1400 * Math.cos(i * Math.PI / 2), 5000 + 1400 * Math.sin(i * Math.PI / 2));
    await parse(page, 'ctl', c.toString());
    n = await nz('ctl');
    const at = (x, y) => n.find((q) => q.x === x && q.y === y);
    ok('B9 穴あきフランジ 4 穴・閉止フランジ 8 穴・穴が一部隠れたフランジ 6 穴・二重描きの穴 4 穴は、これまでどおり',
      at(0, 0).holes === 4 && at(1000, 0).holes === 8 && at(2000, 0).holes === 6 && at(3000, 0).holes === 4, JSON.stringify(n.map((q) => [q.x, q.y, q.dia, q.holes])));
    ok('B9 タンクに等間隔で載ったフランジ付きノズル 4 個は、タンクのボルト穴にしない', at(0, 5000).holes === 0 && [0, 1, 2, 3].every((i) => { const q = at(Math.round(1400 * Math.cos(i * Math.PI / 2)), Math.round(5000 + 1400 * Math.sin(i * Math.PI / 2))); return q && q.dia === 210 && q.holes === 4; }), JSON.stringify(n.map((q) => [q.x, q.y, q.dia, q.holes])));
  });

  // ================= B10: 許容差を図面の大きさに合わせる =================
  await group('B10', 60000, async (page) => {
    const d = new Dxf().hv('$INSUNITS', 70, 6).layer('0').layer('OUTLINE').layer('NOTE'); // メートル単位の図面
    d.add(Dxf.rect('OUTLINE', 0, 0, 3.36, 1.4));
    d.add(Dxf.circle('OUTLINE', 0.8, 0.7, 0.105), Dxf.circle('OUTLINE', 0.8, 0.7, 0.05));
    for (let k = 0; k < 4; k++) d.add(Dxf.circle('OUTLINE', 0.8 + 0.087 * Math.cos(k * Math.PI / 2 + 0.3), 0.7 + 0.087 * Math.sin(k * Math.PI / 2 + 0.3), 0.009));
    d.add(Dxf.circle('OUTLINE', 0.83, 0.72, 0.02)); // フランジ中心から 36 mm 離れた別の小さなノズル
    d.add(Dxf.rect('OUTLINE', 0, 3, 3, 1.3));
    for (let i = 0; i < 4; i++) d.add(Dxf.text('NOTE', 0.1, 4.1 - i * 0.3, 0.1, ['No.', '1', '2', '3'][i]), Dxf.text('NOTE', 1.5, 4.1 - i * 0.3, 0.1, ['名称', 'INLET 100A', 'OUTLET 50A', 'DRAIN 25A'][i]));
    d.add(Dxf.text('NOTE', 0, 2, 0.1, 'far label A'), Dxf.text('NOTE', 3, 2.5, 0.1, 'far label B'), Dxf.text('NOTE', 0.95, 0.85, 0.1, 'N1'));
    await parse(page, 'h', d.toString());
    const s = await page.evaluate(() => { const s = window.__struct('h'); return { tw: s.toleranceWarning, tables: s.tables.map((t) => t.parsedTable.rows.map((r) => r.cells.map((c) => c.text))), dyTol: s.tables.map((t) => t.parsedTable.dyTol), noz: s.nozzles.map((n) => [Math.round(n.diameterRaw * 1000), n.boltHoleCount, n.nearbyLabels]) }; });
    ok('B10 メートル単位の図面の表を、文字の高さに合わせた行間で 4 行に分ける', s.tables.length === 1 && s.tables[0].length === 4 && s.tables[0][1].join('|') === '1|INLET 100A' && Math.abs(s.dyTol[0] - 0.06) < 1e-9, JSON.stringify(s.tables) + ' dyTol=' + s.dyTol);
    const fl = s.noz.find((n) => n[0] === 210);
    ok('B10 メートル単位の図面でも、フランジのボルト穴 4 個と、近くの別ノズルを取り違えない', !!fl && fl[1] === 4 && s.noz.some((n) => n[0] === 40 && n[1] === 0) && s.noz.length === 2, JSON.stringify(s.noz));
    ok('B10 近くのラベルを探す範囲を文字の高さに合わせる（遠くのラベルを拾わない）', !!fl && fl[2].includes('N1') && !fl[2].includes('far label A'), JSON.stringify(s.noz));
    ok('B10 許容誤差が図面の大きさに対して粗いとき toleranceWarning（文字列）を返す', typeof s.tw === 'string' && s.tw.length > 10, String(s.tw));
    // mm 単位の普通の図面では警告しない・行分けも変わらない
    const m = base3(); far(m);
    m.add(Dxf.rect('OUTLINE', 0, 0, 3360, 1400)); flange(m, 'OUTLINE', 800, 700);
    m.add(Dxf.rect('OUTLINE', 0, 3000, 3000, 1300));
    for (let i = 0; i < 4; i++) m.add(Dxf.text('NOTE', 100, 4100 - i * 300, 100, ['No.', '1', '2', '3'][i]), Dxf.text('NOTE', 1500, 4100 - i * 300, 100, ['名称', 'INLET 100A', 'OUTLET 50A', 'DRAIN 25A'][i]));
    await parse(page, 'mm', m.toString());
    const s2 = await page.evaluate(() => { const s = window.__struct('mm'); return { tw: s.toleranceWarning, rows: s.tables.map((t) => t.parsedTable.rowCount) }; });
    ok('B10 mm 単位の普通の図面では toleranceWarning は null', s2.tw === null && s2.rows.length === 1 && s2.rows[0] === 4, JSON.stringify(s2));
    // 文字が 1 つも無いときは従来の固定値へ戻る（表が無いので落ちないことだけ確認）
    const e = base3(); e.add(Dxf.rect('OUTLINE', 0, 0, 100, 50));
    await parse(page, 'notext', e.toString());
    const s3 = await page.evaluate(() => { const s = window.__struct('notext'); return [s.loops.length, s.tables.length, s.toleranceWarning]; });
    ok('B10 文字の無い図面でも抽出できる', s3[0] === 1 && s3[1] === 0, JSON.stringify(s3));
  });

  // ================= B12: 辺を共有する輪郭 =================
  await group('B12', 60000, async (page) => {
    const d = base3(); far(d);
    d.add(Dxf.rect('OUTLINE', 0, 0, 2000, 1000), Dxf.rect('OUTLINE', 2000, 0, 800, 1000));       // 壁を共有する 2 室
    d.add(Dxf.rect('OUTLINE', 0, 3000, 2000, 1000));                                             // 単独の矩形
    d.add(Dxf.rect('OUTLINE', 5000, 0, 1000, 1000), Dxf.line('OUTLINE', 6000, 1000, 6500, 1500)); // 外へ伸びるひげ線付き
    await parse(page, 'g', d.toString());
    const loops = await page.evaluate(() => window.__struct('g').loops.map((l) => [l.bbox.minX, l.bbox.minY, l.widthRaw, l.heightRaw, l.segmentCount, l.loopType, l.droppedInnerEdges]));
    const merged = loops.find((l) => l[0] === 0 && l[1] === 0), single = loops.find((l) => l[1] === 3000), whisk = loops.find((l) => l[0] === 5000);
    ok('B12 壁を共有する 2 室は従来どおり 1 つの外周（2800×1000）で、droppedInnerEdges: 1 を持つ', !!merged && merged[2] === 2800 && merged[3] === 1000 && merged[4] === 6 && merged[6] === 1, JSON.stringify(loops));
    ok('B12 単独の矩形・外へ伸びる線が付いただけの矩形は droppedInnerEdges: 0', !!single && single[6] === 0 && !!whisk && whisk[6] === 0, JSON.stringify(loops));
  });

  ok('外部への通信が 0 件', ext.length === 0, ext.join(' '));
  ok('画面のスクリプトエラーが 0 件', pageErrors.length === 0, pageErrors.join(' | '));
  await browser.close();
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error('ERR', e); process.exit(2); });
