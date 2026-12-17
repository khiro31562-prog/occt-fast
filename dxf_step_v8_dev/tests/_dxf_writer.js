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

module.exports = { Dxf, secretTankDxf };
