// テスト用の最小 DXF 書き出し（意地悪試験で、その場で図面を作るために使う）。
// 客先情報の代わりに "SECRET" を含む文字を置き、それが外へ出ないことを確かめる。
class Dxf {
  constructor() { this.header = []; this.layers = []; this.blocks = []; this.ents = []; }
  layer(name, { color = 7, flags = 0, lt = 'CONTINUOUS' } = {}) { this.layers.push({ name, color, flags, lt }); return this; }
  static line(l, x1, y1, x2, y2) { return [0, 'LINE', 8, l, 10, x1, 20, y1, 11, x2, 21, y2]; }
  static circle(l, x, y, r) { return [0, 'CIRCLE', 8, l, 10, x, 20, y, 40, r]; }
  static text(l, x, y, h, s) { return [0, 'TEXT', 8, l, 10, x, 20, y, 40, h, 1, s]; }
  static rect(l, x, y, w, h) {
    return [...Dxf.line(l, x, y, x + w, y), ...Dxf.line(l, x + w, y, x + w, y + h), ...Dxf.line(l, x + w, y + h, x, y + h), ...Dxf.line(l, x, y + h, x, y)];
  }
  // フランジ（外径の円・管の円・ボルト穴 n 個）
  static flange(l, x, y, od, pipe, pcd, n, hole) {
    const out = [...Dxf.circle(l, x, y, od / 2), ...Dxf.circle(l, x, y, pipe / 2)];
    for (let k = 0; k < n; k++) out.push(...Dxf.circle(l, x + (pcd / 2) * Math.cos((2 * Math.PI * k) / n + 0.3), y + (pcd / 2) * Math.sin((2 * Math.PI * k) / n + 0.3), hole / 2));
    return out;
  }
  add(...arrs) { for (const a of arrs) this.ents.push(...a); return this; }
  toString({ eof = true } = {}) {
    const p = [];
    p.push(0, 'SECTION', 2, 'HEADER', ...this.header, 0, 'ENDSEC');
    p.push(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, this.layers.length);
    for (const l of this.layers) p.push(0, 'LAYER', 2, l.name, 70, l.flags, 62, l.color, 6, l.lt);
    p.push(0, 'ENDTAB', 0, 'ENDSEC');
    p.push(0, 'SECTION', 2, 'BLOCKS', 0, 'ENDSEC');
    p.push(0, 'SECTION', 2, 'ENTITIES', ...this.ents, 0, 'ENDSEC');
    if (eof) p.push(0, 'EOF');
    const out = [];
    for (let i = 0; i < p.length; i += 2) { out.push(String(p[i])); out.push(String(p[i + 1])); }
    return out.join('\n') + '\n';
  }
}

/** 実寸の平面図（1 単位 = 1 mm）: 3000×1500 の本体、JIS 10K 100A 相当のフランジ 1 個、
 *  客先レイヤー KYAKU に表題欄（文字 9 個の枠）とノズル近くのラベル。 */
function secretTankDxf() {
  const d = new Dxf();
  d.layer('0').layer('OUTLINE').layer('KYAKU', { color: 3 }).layer('NOTE');
  d.add(Dxf.rect('OUTLINE', 0, 0, 3000, 1500));
  d.add(Dxf.flange('OUTLINE', 800, 800, 210, 114.3, 175, 8, 19));
  d.add(Dxf.text('NOTE', 100, 2600, 40, 'TANK PLAN 3000x1500'));
  d.add(Dxf.text('KYAKU', 820, 930, 30, 'ACME-SECRET'));
  d.add(Dxf.rect('KYAKU', 3500, 0, 1200, 400));
  const cells = ['CUSTOMER', 'SECRET-CORP', 'PRJ-SECRET-77', 'DWG NO', 'X-SECRET-001', 'REV', 'DRAWN', 'TANAKA-SECRET', 'DATE'];
  for (let i = 0; i < 9; i++) d.add(Dxf.text('KYAKU', 3520 + (i % 3) * 380, 330 - Math.floor(i / 3) * 110, 30, cells[i]));
  // 表題欄の罫線（表として読まれるように）と、図枠の自動判定に掛からないための短い線
  d.add(Dxf.line('KYAKU', 3500, 290, 4700, 290), Dxf.line('KYAKU', 3500, 180, 4700, 180), Dxf.line('KYAKU', 3880, 0, 3880, 400), Dxf.line('KYAKU', 4260, 0, 4260, 400));
  for (let i = 0; i < 30; i++) d.add(Dxf.line('KYAKU', 3500 + i * 10, -100, 3505 + i * 10, -100));
  return d;
}

/** 多面図の箱（架空・1 単位 = 1 mm）。図枠・表題欄も本体と同じレイヤー "0" に描く（レイヤーで分けられない図面）。
 *  - 図枠 4200×2970、右下に表題欄（図番・尺度・承認・名称・社名。SECRET を含む文字は外へ出てはいけない）
 *  - 平面図 500×600（円 1 個）／正面図: 本体 500×700・脚 2 本・屋根（切妻の輪郭 520×70）／
 *    側面図: 本体 600×700・段付きの台（左 400 高・右 200 高）
 *  - 円を 2 個ずつ含む小さな四角（ボルト）2 個。小さな輪郭が L1 にならないことの確認用
 *  opts.splitFrame: 図枠の下辺・右辺を表題欄の角で切って描く（線が交点で切れている CAD の出力） */
function multiViewBoxDxf(opts = {}) {
  const d = new Dxf();
  d.layer('0');
  const L = '0';
  const poly = (pts) => { const out = []; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; out.push(...Dxf.line(L, a[0], a[1], b[0], b[1])); } return out; };
  // 図枠
  if (opts.splitFrame) {
    d.add(Dxf.line(L, 0, 0, 3000, 0), Dxf.line(L, 3000, 0, 4200, 0), Dxf.line(L, 4200, 0, 4200, 420), Dxf.line(L, 4200, 420, 4200, 2970), Dxf.line(L, 4200, 2970, 0, 2970), Dxf.line(L, 0, 2970, 0, 0));
  } else {
    d.add(Dxf.rect(L, 0, 0, 4200, 2970));
  }
  // 表題欄（図枠の右下。上辺・左辺と中の罫線だけを描き、下辺・右辺は図枠の線と共用）
  d.add(Dxf.line(L, 3000, 420, 4200, 420), Dxf.line(L, 3000, 0, 3000, 420), Dxf.line(L, 3000, 210, 4200, 210), Dxf.line(L, 3600, 0, 3600, 420));
  d.add(Dxf.text(L, 3020, 330, 40, '図番'), Dxf.text(L, 3620, 330, 40, 'DWG-SECRET-001'));
  d.add(Dxf.text(L, 3020, 120, 40, '尺度'), Dxf.text(L, 3300, 120, 40, '1:1'), Dxf.text(L, 3020, 30, 40, '名称'), Dxf.text(L, 3200, 30, 40, 'SECRET-BOX'));
  d.add(Dxf.text(L, 3620, 120, 40, '承認'), Dxf.text(L, 3620, 30, 40, 'SECRET株式会社'));
  // 平面図
  d.add(Dxf.rect(L, 500, 1700, 500, 600), Dxf.circle(L, 850, 1850, 17));
  d.add(Dxf.text(L, 650, 2400, 50, '平面図'), Dxf.text(L, 720, 2320, 40, '500'), Dxf.text(L, 380, 2000, 40, '600'));
  // 正面図: 脚 2 本・本体・屋根
  d.add(Dxf.rect(L, 1500, 1300, 50, 390), Dxf.rect(L, 1950, 1300, 50, 390), Dxf.rect(L, 1500, 1700, 500, 700));
  d.add(poly([[1490, 2410], [2010, 2410], [2010, 2430], [1750, 2480], [1490, 2430]]));
  d.add(Dxf.text(L, 1650, 2560, 50, '正面図'), Dxf.text(L, 2040, 2000, 40, '700'), Dxf.text(L, 2040, 1480, 40, '400'), Dxf.text(L, 1700, 2500, 40, '520'));
  // 側面図: 本体・段付きの台（図の左が手前）
  d.add(Dxf.rect(L, 2600, 1700, 600, 700));
  d.add(poly([[2600, 1280], [3200, 1280], [3200, 1480], [2900, 1480], [2900, 1680], [2600, 1680]]));
  d.add(Dxf.text(L, 2800, 2560, 50, '側面図'), Dxf.text(L, 3230, 2000, 40, '700'), Dxf.text(L, 2850, 1200, 40, '600'), Dxf.text(L, 3230, 1360, 40, '200'));
  // ボルト（小さな四角に円 2 個ずつ）
  for (const bx of [2200, 2300]) d.add(Dxf.rect(L, bx, 600, 30, 30), Dxf.circle(L, bx + 9, 615, 4), Dxf.circle(L, bx + 21, 615, 4));
  d.add(Dxf.text(L, 600, 500, 60, 'ステンレスボックス（架空）'));
  return d;
}

/** 図形の多い図面（架空）: 大きい輪郭 4 個・小さい四角 96 個（輪郭 計 100 個）・円 200 個・文字 5 個。
 *  「AI に渡す件数」の上限（標準 80 / 150、少なめ 25 / 45、多め 200 / 400）を確かめるためのもの。 */
function manyShapesDxf(opt = {}) {
  const d = new Dxf();
  d.layer('0');
  const L = '0';
  // 大きい輪郭 4 個（大きさを変えて、番号の順が決まるようにする）
  d.add(Dxf.rect(L, 0, 2000, 1200, 800), Dxf.rect(L, 1500, 2000, 1000, 800), Dxf.rect(L, 2800, 2000, 900, 700), Dxf.rect(L, 4000, 2000, 700, 700));
  // 小さい四角 96 個（12 列 × 8 行。大きさを少しずつ変える）
  //   opt.dense: ごく小さい四角 300 個（20 列 × 15 行）を狭い所に詰める（番号の札を置く場所が足りなくなる図面）
  if (opt.dense) for (let i = 0; i < 300; i++) { const sz = 6 + (i % 12) * 0.25; d.add(Dxf.rect(L, (i % 20) * 11, 1700 - Math.floor(i / 20) * 11, sz, sz)); }
  else for (let i = 0; i < 96; i++) { const sz = 30 + (i % 12); d.add(Dxf.rect(L, (i % 12) * 150, 1700 - Math.floor(i / 12) * 100, sz, sz)); }
  // 円 200 個（20 列 × 10 行。径を少しずつ変える。間隔は、ボルト穴の並びと取り違えない広さ）
  for (let i = 0; i < 200; i++) d.add(Dxf.circle(L, 100 + (i % 20) * 230, 700 - Math.floor(i / 20) * 75, 6 + (i % 7)));
  d.add(Dxf.text(L, 0, 2900, 50, '平面図'), Dxf.text(L, 500, 2830, 40, '1200'), Dxf.text(L, -150, 2400, 40, '800'), Dxf.text(L, 1900, 2830, 40, '1000'), Dxf.text(L, 0, 1850, 40, '金具'));
  return d;
}

/** 平面図の無い外形図（架空。1 単位 = 1 mm）。線は T 字で突き当たっていて、端点どうしではつながっていない。
 *  正面図: 台 2000×100 の上に本体 1600×1000（仕切り 1 本）と、右へ出る斜めのダクト（300×700 の台形）
 *  側面図: 台 900×100 の上に本体 800×1000 と、右へ出る箱 200×300
 *  詳細図: 台 800×50 の上に箱 2 個。箱のあいだに幅 10 のすき間（線が切れている所） */
function crossViewDxf() {
  const d = new Dxf();
  d.layer('0');
  const L = '0';
  // 正面図
  d.add(Dxf.rect(L, 0, 0, 2000, 100));
  d.add(Dxf.line(L, 100, 100, 100, 1100), Dxf.line(L, 1700, 100, 1700, 1100), Dxf.line(L, 100, 1100, 1700, 1100), Dxf.line(L, 900, 100, 900, 1100));
  d.add(Dxf.line(L, 1700, 300, 2000, 300), Dxf.line(L, 2000, 300, 2000, 700), Dxf.line(L, 2000, 700, 1700, 1000));
  d.add(Dxf.text(L, 800, 1250, 60, '正面図'), Dxf.text(L, 900, -120, 50, '2000'), Dxf.text(L, -220, 550, 50, '1100'), Dxf.text(L, 2050, 480, 50, '400'));
  // 側面図
  d.add(Dxf.rect(L, 2950, 0, 900, 100));
  d.add(Dxf.line(L, 3000, 100, 3000, 1100), Dxf.line(L, 3800, 100, 3800, 1100), Dxf.line(L, 3000, 1100, 3800, 1100));
  d.add(Dxf.line(L, 3800, 600, 4000, 600), Dxf.line(L, 4000, 600, 4000, 900), Dxf.line(L, 4000, 900, 3800, 900));
  d.add(Dxf.text(L, 3250, 1250, 60, '側面図'), Dxf.text(L, 3350, -120, 50, '800'), Dxf.text(L, 4050, 730, 50, '300'));
  // 詳細図（すき間のある図）
  d.add(Dxf.rect(L, 5000, 0, 800, 50));
  d.add(Dxf.line(L, 5000, 50, 5000, 350), Dxf.line(L, 5000, 350, 5400, 350), Dxf.line(L, 5400, 350, 5400, 50));
  d.add(Dxf.line(L, 5410, 50, 5410, 350), Dxf.line(L, 5410, 350, 5800, 350), Dxf.line(L, 5800, 350, 5800, 50));
  d.add(Dxf.text(L, 5200, 480, 60, '詳細図'), Dxf.text(L, 5300, -120, 50, '800'));
  d.add(Dxf.text(L, 0, -400, 60, '発電装置の箱（架空）'));
  return d;
}

module.exports = { Dxf, secretTankDxf, multiViewBoxDxf, manyShapesDxf, crossViewDxf };
