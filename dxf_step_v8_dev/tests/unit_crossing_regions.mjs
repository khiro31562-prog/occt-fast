// 単体テスト（ブラウザ不要）: 線が交わる図・T 字でつながる図から「図の外形 S#」「領域 R#」を見つける（V8.14）
//   T 字の突き当たり・交差で線を区切る / 図の外形（いちばん外側）/ 領域 / L# と同じ形は返さない /
//   すき間をふさぐ（closedGaps）/ 図枠・表・寸法線の箱を外形にしない / 線が多すぎるときは探さずに知らせる / 指示文に入る内容
// 使い方: node unit_crossing_regions.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dxf_step_v8");
const G = await import(path.join(APP, "geometry_utils.js"));
const BR = await import(path.join(APP, "copilot_bridge.js"));

let ng = 0;
const ok = (name, cond, extra = "") => { if (!cond) ng++; console.log(cond ? "PASS" : "FAIL", name, typeof extra === "string" ? extra : JSON.stringify(extra)); };
const near = (a, b, t = 1e-6) => Math.abs(a - b) <= t;

let seq = 0;
const line = (x1, y1, x2, y2, extra = {}) => ({ entityId: "e" + (++seq), rawType: "LINE", layer: "0", geometry: { start: { x: x1, y: y1 }, end: { x: x2, y: y2 } }, ...extra });
const rect = (x, y, w, h) => [line(x, y, x + w, y), line(x + w, y, x + w, y + h), line(x + w, y + h, x, y + h), line(x, y + h, x, y)];
const arc = (cx, cy, r, a0, a1) => ({ entityId: "e" + (++seq), rawType: "ARC", layer: "0", geometry: { center: { x: cx, y: cy }, radius: r, startAngleDeg: a0, endAngleDeg: a1 } });
const text = (x, y, s, h = 40) => ({ entityId: "e" + (++seq), rawType: "TEXT", layer: "0", geometry: { position: { x, y } }, text: { value: s, height: h } });
const dims = (r) => [Math.round(r.widthRaw * 100) / 100, Math.round(r.heightRaw * 100) / 100];
const isSimple = (r) => {
  const P = r.loop.map((s) => s.start), n = P.length;
  const o = (p, q, c) => (q.x - p.x) * (c.y - p.y) - (q.y - p.y) * (c.x - p.x);
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const a = P[i], b = P[(i + 1) % n], c = P[j], d = P[(j + 1) % n];
    const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
    if (((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9))) return false;
  }
  return true;
};
const closedLoop = (r) => r.loop.every((s, i) => { const nx = r.loop[(i + 1) % r.loop.length]; return near(s.end.x, nx.start.x) && near(s.end.y, nx.start.y); });

// 架空の正面図: 台（閉じた四角）の上に、T 字で立つ本体・仕切り・斜めのダクト
const frontView = (ox = 0, oy = 0) => [
  ...rect(ox, oy, 2000, 100),
  line(ox + 100, oy + 100, ox + 100, oy + 1100), line(ox + 1700, oy + 100, ox + 1700, oy + 1100), line(ox + 100, oy + 1100, ox + 1700, oy + 1100),
  line(ox + 900, oy + 100, ox + 900, oy + 1100),
  line(ox + 1700, oy + 300, ox + 2000, oy + 300), line(ox + 2000, oy + 300, ox + 2000, oy + 700), line(ox + 2000, oy + 700, ox + 1700, oy + 1000)
];

// 架空の図: 台（閉じた四角）の上に 2 つの箱。箱のあいだに幅 10 のすき間
const gapView = (ox = 0) => [...rect(ox, -50, 800, 50), line(ox, 0, ox, 300), line(ox, 300, ox + 400, 300), line(ox + 400, 300, ox + 400, 0), line(ox + 410, 0, ox + 410, 300), line(ox + 410, 300, ox + 800, 300), line(ox + 800, 300, ox + 800, 0)];

// ===== 1. T 字でつながる正面図 =====
{
  const ents = frontView();
  const st = G.detectV6Structure(ents, 0.05, true, {});
  ok("これまでの輪郭 L# は、端点どうしがつながった台だけ（本体・ダクトは T 字なので拾えない）", st.loops.length === 1 && dims(st.loops[0]).join() === "2000,100", st.loops.map(dims));
  ok("図の外形 S1 を 1 つ見つける（2000 × 1100）", st.outlines.length === 1 && st.outlines[0].id === "S1" && dims(st.outlines[0]).join() === "2000,1100", st.outlines.map(dims));
  const s1 = st.outlines[0];
  ok("S1 は 12 辺（台・本体・斜めのダクトをなぞる）で、面積 1,965,000", s1.segmentCount === 12 && near(s1.areaRaw, 1965000, 1), [s1.segmentCount, s1.areaRaw]);
  ok("S1 は kind LOOP で、線だけの閉じた輪郭（押し出しにそのまま使える）", s1.kind === "LOOP" && s1.outline === true && s1.loop.every((s) => s.type === "LINE") && closedLoop(s1) && isSimple(s1));
  ok("S1 に斜めの辺（ダクトの上面）がある", s1.loop.some((s) => !near(s.start.x, s.end.x) && !near(s.start.y, s.end.y)));
  ok("S1 は反時計回り", s1.loop.reduce((a, s) => a + s.start.x * s.end.y - s.end.x * s.start.y, 0) > 0);
  const rs = st.regions.map((r) => dims(r).join("x")).sort();
  ok("領域 R# は 3 つ（本体の左・右、ダクト）。台は L1 と同じ形なので返さない", st.regions.length === 3 && rs.join() === "300x700,800x1000,800x1000", rs);
  const duct = st.regions.find((r) => near(r.widthRaw, 300));
  ok("ダクトの領域は 4 辺で、面積 165,000（斜めの面を含む台形）", duct.segmentCount === 4 && near(duct.areaRaw, 165000, 1), [duct.segmentCount, duct.areaRaw]);
  ok("領域は、どの外形の中にあるか（outlineId）を持つ", st.regions.every((r) => r.outlineId === "S1" && r.region === true));
  ok("番号の札を置く点は、形の内側", st.regions.concat(st.outlines).every((r) => r.labelPoint && r.labelPoint.x > r.bbox.minX && r.labelPoint.x < r.bbox.maxX && r.labelPoint.y > r.bbox.minY && r.labelPoint.y < r.bbox.maxY));
  ok("これまでの番号（L# / N# / T#）は、外形・領域を探さないときと同じ", JSON.stringify(G.detectV6Structure(ents, 0.05, true, { crossingRegions: false }).loops.map((l) => [l.id, l.bbox])) === JSON.stringify(st.loops.map((l) => [l.id, l.bbox])));
  ok("crossingRegions: false なら、外形・領域は空", G.detectV6Structure(ents, 0.05, true, { crossingRegions: false }).outlines.length === 0);
}

// ===== 2. 交差する線（十字）で区切る =====
{
  const ents = [...rect(0, 0, 400, 300), line(200, -50, 200, 350), line(-50, 150, 450, 150)];
  const r = G.detectCrossingRegions(ents, 0.05, {});
  ok("四角を十字の線で区切ると、領域が 4 つ（200 × 150）", r.regions.length === 4 && r.regions.every((x) => dims(x).join() === "200,150"), r.regions.map(dims));
  ok("はみ出した線の先（ひげ）は、外形に入らない（400 × 300）", r.outlines.length === 1 && dims(r.outlines[0]).join() === "400,300" && r.outlines[0].segmentCount === 4, r.outlines.map((o) => [dims(o), o.segmentCount]));
}

// ===== 3. 同じ形の L# があるときは返さない =====
{
  const ents = rect(0, 0, 500, 300);
  const st = G.detectV6Structure(ents, 0.05, true, {});
  ok("閉じた四角だけの図では、L1 だけ（同じ形の S# / R# は作らない）", st.loops.length === 1 && st.outlines.length === 0 && st.regions.length === 0, [st.loops.length, st.outlines.length, st.regions.length]);
}

// ===== 4. すき間をふさぐ =====
{
  // 台（閉じた四角）の上に 2 つの箱が立つ。箱のあいだに幅 10 のすき間（ほかの部品の陰で線が切れた所、の代わり）
  const ents = gapView(0);
  const st = G.detectV6Structure(ents, 0.05, true, {});
  const s1 = st.outlines[0];
  ok("すき間（幅 10）をまっすぐ結んで、外形 S1 を 800 × 350 の四角にする（面積 280,000）", st.outlines.length === 2 && dims(s1).join() === "800,350" && s1.segmentCount === 6 && near(s1.areaRaw, 280000, 1), st.outlines.map((o) => [dims(o), o.segmentCount, o.areaRaw]));
  const s2 = st.outlines[1];
  ok("ふさぐ前の形（図面の線どおり。8 辺・面積 277,000）も、別の番号 S2 で残す（S1 のふさぐ前、と分かる）", Boolean(s2) && s2.id === "S2" && s2.beforeClosingOf === "S1" && s2.segmentCount === 8 && near(s2.areaRaw, 277000, 1) && !s2.closedGaps && !s2.loop.some((s) => s.gapClose) && isSimple(s2), s2 && [s2.id, s2.beforeClosingOf, s2.segmentCount, s2.areaRaw]);
  ok("領域は、ふさいだ外形 S1 の中にある、と示す（ふさぐ前の形 S2 ではなく）", st.regions.every((r) => r.outlineId === "S1"), st.regions.map((r) => r.outlineId));
  ok("ふさいだ数（closedGaps = 1）と、ふさいだ辺の印（gapClose）を持つ", s1.closedGaps === 1 && s1.loop.filter((s) => s.gapClose).length === 1, [s1.closedGaps, s1.loop.filter((s) => s.gapClose).length]);
  const gseg = s1.loop.find((s) => s.gapClose);
  ok("ふさいだ辺は、図面の線ではない（entityId が無い）。場所は、箱の上端のあいだ (400,300)-(410,300)", Boolean(gseg) && gseg.entityId === null && near(gseg.start.y, 300) && near(gseg.end.y, 300) && [gseg.start.x, gseg.end.x].sort().join() === "400,410", gseg);
  ok("領域は 2 つの箱（400 × 300 と 390 × 300）。細いすき間は領域にしない", st.regions.map((r) => dims(r).join("x")).sort().join() === "390x300,400x300", st.regions.map(dims));
  const off = G.detectCrossingRegions(ents, 0.05, { closeGaps: false });
  ok("closeGaps: false なら、ふさがない（外形はすき間に入り込んだ形のまま）", off.outlines.length === 1 && !off.outlines[0].closedGaps && off.outlines[0].segmentCount === 8, off.outlines.map((o) => o.segmentCount));
  // 広いすき間（幅 100）はふさがない
  const wide = [...rect(0, -50, 800, 50), line(0, 0, 0, 300), line(0, 300, 350, 300), line(350, 300, 350, 0), line(450, 0, 450, 300), line(450, 300, 800, 300), line(800, 300, 800, 0)];
  const w = G.detectCrossingRegions(wide, 0.05, {});
  ok("広いすき間（幅 100）は、ふさがない", w.outlines.length === 1 && !w.outlines[0].closedGaps, w.outlines.map((o) => [o.closedGaps, o.segmentCount]));
  ok("どの外形・領域も、自分自身と交わらない", [...st.outlines, ...st.regions, ...w.outlines, ...w.regions].every(isSimple));
}

// ===== 5. 図枠・表・寸法線の箱 =====
{
  const view = frontView(1000, 800);
  const frame = rect(0, 0, 4200, 2970);
  const st = G.detectV6Structure([...frame, ...view], 0.05, false, {});
  ok("図枠の四角は、外形にしない（図の外形は 1 つ）", st.outlines.length === 1 && dims(st.outlines[0]).join() === "2000,1100", st.outlines.map(dims));
  // 線に分解された寸法線（細長い箱）: 外形にも領域にもならない
  const dimBox = [line(1000, 600, 3000, 600), line(1000, 560, 1000, 640), line(3000, 560, 3000, 640), line(1000, 640, 3000, 640), line(1000, 560, 3000, 560)];
  const st2 = G.detectV6Structure([...view, ...dimBox], 0.05, false, {});
  ok("細長い箱（線に分解された寸法線など）は、図の外形にしない", st2.outlines.every((o) => Math.min(o.widthRaw, o.heightRaw) >= Math.max(o.widthRaw, o.heightRaw) * 0.2), st2.outlines.map(dims));
  // 寸法（DIMENSION）から作った線は使わない
  const dimLine = [line(1000, 500, 3000, 500, { fromDimension: true }), line(1000, 450, 1000, 780, { fromDimension: true }), line(3000, 450, 3000, 780, { fromDimension: true })];
  const st3 = G.detectV6Structure([...view, ...dimLine], 0.05, false, {});
  ok("寸法の線（fromDimension）は、外形・領域に使わない", st3.outlines.length === 1 && dims(st3.outlines[0]).join() === "2000,1100" && st3.regions.length === 3, [st3.outlines.map(dims), st3.regions.length]);
  // 表（罫線と文字）: ます目を領域にしない
  const table = [...rect(3000, 2000, 900, 300), line(3000, 2100, 3900, 2100), line(3000, 2200, 3900, 2200), line(3300, 2000, 3300, 2300), line(3600, 2000, 3600, 2300),
    ...["番号", "名称", "数量", "1", "本体", "1", "2", "ダクト", "1"].map((s, i) => text(3020 + (i % 3) * 300, 2230 - Math.floor(i / 3) * 100, s))];
  const st4 = G.detectV6Structure([...view, ...table], 0.05, false, {});
  const inTb = (r) => r.center.x >= 3000 && r.center.x <= 3900 && r.center.y >= 2000 && r.center.y <= 2300;
  ok("表のます目は、外形・領域にしない", st4.tables.length === 1 && !st4.outlines.some(inTb) && !st4.regions.some(inTb), [st4.tables.length, st4.outlines.map(dims), st4.regions.map(dims)]);
}

// ===== 6. 円弧のある形・線が多すぎる図 =====
{
  // 角の丸い箱が、台（線 1 本を共用）の上に立つ
  const ents = [line(0, 0, 600, 0), line(100, 0, 100, 300), arc(200, 300, 100, 90, 180), line(200, 400, 500, 400), line(500, 400, 500, 0), line(0, 0, 0, -50), line(0, -50, 600, -50), line(600, -50, 600, 0)];
  const st = G.detectV6Structure(ents, 0.05, true, {});
  const top = st.regions.concat(st.outlines).find((r) => near(r.widthRaw, 400, 0.5) && near(r.heightRaw, 400, 0.5));
  ok("円弧は短い直線に分けて、領域に入れる（角の丸い箱 400 × 400）", Boolean(top) && top.segmentCount > 6 && top.loop.every((s) => s.type === "LINE") && isSimple(top), st.regions.concat(st.outlines).map((r) => [dims(r), r.segmentCount]));
  const many = [];
  for (let i = 0; i < 60; i++) { many.push(line(0, i * 10, 1000, i * 10)); many.push(line(i * 10, 0, i * 10, 1000)); }
  const sk = G.detectCrossingRegions(many, 0.05, { maxSegments: 100 });
  ok("線が上限より多い図では、探さずに理由を返す（止まらない）", sk.outlines.length === 0 && sk.regions.length === 0 && /多/.test(sk.skipped), sk.skipped);
  const t0 = Date.now();
  const big = G.detectCrossingRegions(many, 0.05, {});
  ok("格子 60 × 60（交点 3,600・ます目 3,481）でも 3 秒以内で終わる。外形は 590 × 590 の 1 つ", Date.now() - t0 < 3000 && big.outlines.length === 1 && dims(big.outlines[0]).join() === "590,590" && big.stats.faces > 3400, [Date.now() - t0, big.outlines.map(dims), big.stats.faces]);
}

// ===== 8. 別の視点での見直しで見つかった穴（再発防止） =====
{
  // (1) 図の中に、離れた閉じた四角（窓・銘板）があっても、図の外形を図枠と取り違えない
  const win = G.detectV6Structure([...frontView(), ...rect(300, 400, 200, 150)], 0.05, true, {});
  ok("図の中に離れた四角（窓など）があっても、図の外形 S1 と領域を返す（図枠と取り違えない）", win.outlines.length === 1 && dims(win.outlines[0]).join() === "2000,1100" && win.regions.length === 3 && !/図枠/.test(win.crossingNote), [win.outlines.map(dims), win.regions.length, win.crossingNote]);
  // 図枠（四角で、中にほかの図を囲む。表題欄の線が T 字で付いている）は外形にしない。その旨を知らせる
  const framed = [...rect(-500, -500, 3000, 2100), line(1500, -500, 1500, -200), line(1500, -200, 2500, -200), ...frontView()];
  const fr = G.detectCrossingRegions(framed, 0.05, {});
  ok("図面全体を囲む四角いかたまり（中にほかの図がある）は、図枠とみて外形にしない。その旨を返す", fr.outlines.length === 1 && dims(fr.outlines[0]).join() === "2000,1100" && fr.notes.some((n) => /図枠とみて/.test(n)), [fr.outlines.map(dims), fr.notes]);
  const frKeep = G.detectCrossingRegions(framed, 0.05, { keepFrameLoops: true });
  ok("利用者が「図枠にも番号を付ける」にしたときは、外形にする", frKeep.outlines.some((o) => dims(o).join() === "3000,2100"), frKeep.outlines.map(dims));

  // (2) 円弧への T 字の突き当たり・円弧の上下左右の端
  //     胴（四角）の上に半円の鏡板（半径 500）。鏡板の外から、ノズルの線 2 本が円弧に突き当たる
  const yAt = (x) => 1000 + Math.sqrt(500 * 500 - (x - 500) * (x - 500));
  const head = [line(0, 0, 1000, 0), line(1000, 0, 1000, 1000), line(0, 1000, 0, 0), line(0, 1000, 1000, 1000), arc(500, 1000, 500, 0, 180),
    line(700, yAt(700), 700, 1700), line(800, yAt(800), 800, 1700), line(700, 1700, 800, 1700)];
  const hd = G.detectV6Structure(head, 0.05, true, {});
  const all = hd.outlines.concat(hd.regions, hd.loops);
  const nozzle = hd.regions.find((r) => near(r.widthRaw, 100, 0.01) && r.bbox.maxY > 1699);
  ok("円弧に外から突き当たる線（ノズル）も、領域になる（円弧を弦に分けても、突き当たりがつながる）", Boolean(nozzle) && near(nozzle.bbox.minX, 700, 0.01) && near(nozzle.bbox.maxY, 1700, 0.01), hd.regions.map((r) => [dims(r), r.segmentCount]));
  const outer = hd.outlines[0];
  ok("図の外形に、ノズルが含まれる（高さ 1700）", Boolean(outer) && near(outer.heightRaw, 1700, 0.01) && near(outer.widthRaw, 1000, 0.01), hd.outlines.map(dims));
  const dome = all.find((r) => near(r.widthRaw, 1000, 0.01) && near(r.bbox.minY, 1000, 0.01) && r.bbox.maxY < 1501);
  ok("半円の高さは、ちょうど半径（500）。弦で頂点を切り落とさない", Boolean(dome) && near(dome.heightRaw, 500, 1e-6), all.map((r) => [r.id, dims(r)]));

  // (3) 上の辺に切り欠き（幅 50・深さ 150）のある板。線は角ではみ出している（端点どうしではつながらない）
  const slot = [line(-20, 0, 1020, 0), line(0, -20, 0, 1020), line(1000, -20, 1000, 1020), line(-20, 1000, 475, 1000), line(525, 1000, 1020, 1000), line(475, 1000, 475, 850), line(475, 850, 525, 850), line(525, 850, 525, 1000)];
  const sl = G.detectV6Structure(slot, 0.05, true, {});
  const closed = sl.outlines.find((o) => o.closedGaps > 0), before = sl.outlines.find((o) => o.beforeClosingOf);
  ok("切り欠きをふさいだ外形（面積 1,000,000）と、ふさぐ前の形（面積 992,500・切り欠きあり）の両方を選べる", Boolean(closed) && Boolean(before) && near(closed.areaRaw, 1000000, 1) && near(before.areaRaw, 992500, 1) && before.beforeClosingOf === closed.id && before.segmentCount === 8, sl.outlines.map((o) => [o.id, o.areaRaw, o.segmentCount, o.closedGaps, o.beforeClosingOf]));

  // (4) 線が込み入りすぎた図: 止まらずに、探さなかったことを返す
  const lots = [];
  for (let i = 0; i < 1000; i++) { lots.push(line(0, i, 999, i)); lots.push(line(i, 0, i, 999)); }
  let t1 = Date.now();
  const dense = G.detectCrossingRegions(lots, 0.05, {});
  {
    const g400 = [];
    for (let i = 0; i < 400; i++) { g400.push(line(0, i, 399, i)); g400.push(line(i, 0, i, 399)); }
    const t2 = Date.now(), r400 = G.detectCrossingRegions(g400, 0.05, {});
    ok("400 × 400 本の格子（交点 16 万）も、探さずに理由を返す（3 秒以内。画面を固めない）", Date.now() - t2 < 3000 && /込み入りすぎ/.test(r400.skipped), [Date.now() - t2, r400.skipped]);
  }
  ok("1000 × 1000 本の格子（交点 100 万）は、探さずに理由を返す（3 秒以内）", Date.now() - t1 < 3000 && dense.outlines.length === 0 && /込み入りすぎ/.test(dense.skipped), [Date.now() - t1, dense.skipped]);
  // 広い図面の隅に、短い線 12,000 本が集まっている（細かい詳細図）
  const tiny = [...rect(0, 0, 100000, 70000), ...frontView(20000, 20000)];
  for (let i = 0; i < 12000; i++) { const x = 500 + (i % 120) * 1.5, y = 500 + Math.floor(i / 120) * 1.5; tiny.push(line(x, y, x + 1, y + 0.7)); }
  t1 = Date.now();
  let tinyRes = null, threw = "";
  try { tinyRes = G.detectCrossingRegions(tiny, 0.05, {}); } catch (e) { threw = String(e && e.message); }
  ok("短い線 12,000 本が 1 か所に集まった図でも、例外を出さずに終わり（10 秒以内）、ほかの図の外形は見つかる", threw === "" && Date.now() - t1 < 10000 && tinyRes.outlines.some((o) => dims(o).join() === "2000,1100"), [threw, Date.now() - t1, tinyRes && tinyRes.outlines.map(dims), tinyRes && tinyRes.skipped]);

  // 長い線 4,000 本 ＋ 1 か所に集まった短い線 5,000 本（文字やロゴが線に分解された図）: 込み入りすぎと取り違えない
  {
    let sd = 12345; const rnd = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
    const mix = [...rect(1000, 1000, 20000, 1000), line(2000, 2000, 2000, 12000), line(18000, 2000, 18000, 12000), line(2000, 12000, 18000, 12000), line(10000, 2000, 10000, 12000)];
    for (let i = 0; i < 4000; i++) { const x = rnd() * 37500, y = 14000 + rnd() * 11500; mix.push(i % 2 ? line(x, y, x + 2500, y) : line(x, y, x, y + 2500)); }
    for (let i = 0; i < 5000; i++) { const x = 30000 + rnd() * 90, y = 2000 + rnd() * 90, a = rnd() * Math.PI; mix.push(line(x, y, x + 1.5 * Math.cos(a), y + 1.5 * Math.sin(a))); }
    const t2 = Date.now(), mx = G.detectCrossingRegions(mix, 0.05, {});
    ok("長い線 4,000 本 ＋ 1 か所に集まった短い線 5,000 本の図は、ふつうに探せる（込み入りすぎとしない。10 秒以内）", mx.skipped === "" && Date.now() - t2 < 10000 && mx.outlines.some((o) => dims(o).join() === "20000,11000") && mx.regions.length >= 3, [Date.now() - t2, mx.skipped, mx.outlines.map(dims)]);
  }
  // 円弧 1,000 本 ＋ 線 3,000 本がほかにある図でも、鏡板に突き当たるノズルの線はつながる
  {
    const R = 1000, hx = R * Math.cos(Math.PI / 6), hy = R * Math.sin(Math.PI / 6), pt = (deg) => [R * Math.cos(deg * Math.PI / 180), R * Math.sin(deg * Math.PI / 180)];
    const [ax, ay] = pt(80), [bx, by] = pt(100);
    const ves = [arc(0, 0, R, 30, 150), line(-hx, hy, -hx, -800), line(-hx, -800, hx, -800), line(hx, -800, hx, hy), line(ax, ay, ax, 1200), line(bx, by, bx, 1200), line(ax, 1200, bx, 1200)];
    for (let i = 0; i < 1000; i++) ves.push(arc(5000 + (i % 50) * 100, Math.floor(i / 50) * 100, 20, 0, 90));
    for (let i = 0; i < 3000; i++) { const x = 5000 + (i % 50) * 100, y = 3000 + Math.floor(i / 50) * 100; ves.push(line(x, y, x + 60, y + 30)); }
    const vr = G.detectCrossingRegions(ves, 0.05, {});
    const s1 = vr.outlines.find((o) => o.bbox.maxX < 2000);
    ok("ほかに円弧 1,000 本・線 3,000 本がある図でも、鏡板に突き当たるノズルがつながる（外形の高さ 2000。ノズルの領域あり）", Boolean(s1) && near(s1.heightRaw, 2000, 0.01) && vr.regions.some((r) => r.bbox.maxX < 2000 && near(r.bbox.maxY, 1200, 0.01)), [s1 && dims(s1), vr.notes]);
  }
  // 円に接する線（斜め）: 接点でつながる（計算の誤差で、つながったり切れたりしない）
  {
    let conn = 0, tot = 0; const bad = [];
    for (let deg = 1; deg < 360; deg += 7) {
      const R = 100, th = deg * Math.PI / 180, cx = 1234.5, cy = 987.6, tx = cx + R * Math.cos(th), ty = cy + R * Math.sin(th), dx = -Math.sin(th), dy = Math.cos(th);
      const r = G.detectCrossingRegions([arc(cx, cy, R, 0, 360), line(tx - 300 * dx, ty - 300 * dy, tx + 300 * dx, ty + 300 * dy), line(0, 0, 1, 0), line(1, 0, 1, 1)], 0.05, {});
      tot++; if (r.stats.edges >= 36) conn++; else bad.push(deg);
    }
    ok("円に接する斜めの線 52 通り: どの角度でも、接点で区切られる", conn === tot, bad.join());
  }
  // 中に浮いた小さい図（島）がある領域: 親は、自分を囲む外形（島ではない）
  {
    const inner = [...rect(300, 450, 400, 200), line(400, 650, 400, 800), line(400, 800, 600, 800), line(600, 800, 600, 650)];
    const isl = G.detectV6Structure([...frontView(), ...inner, ...frontView(3000, 0)], 0.05, true, {});
    const big = isl.regions.filter((r) => r.bbox.maxX < 2500 && near(r.areaRaw, 800000, 1));
    const island = isl.outlines.find((o) => dims(o).join() === "400,350");
    ok("中に島のある領域の「どの外形の中か」は、その領域を囲む外形（島を親にしない）", big.length === 2 && Boolean(island) && big.every((r) => r.outlineId === "S1"), isl.regions.map((r) => [dims(r), r.outlineId]));
  }
  // 全体が四角い図（台と本体が同じ幅）で、中に離れた四角（扉）がある: 図枠と取り違えない
  {
    const sq = [...rect(0, 0, 2000, 100), line(0, 100, 0, 1100), line(0, 1100, 2000, 1100), line(2000, 1100, 2000, 100), line(900, 100, 900, 1100), ...rect(300, 400, 200, 300)];
    const sr = G.detectV6Structure(sq, 0.05, true, {});
    ok("全体が四角い図（輪郭 L1 として番号が付く）の中に離れた四角があっても、中の領域 3 つを返す（図枠としない）", sr.loops.some((l) => dims(l).join() === "2000,1100") && sr.regions.length === 3 && !/図枠/.test(sr.crossingNote), [sr.loops.map(dims), sr.regions.map(dims), sr.crossingNote]);
  }

  // (5) 件数の上限で切ったときは、知らせる
  const g8 = [];
  for (let i = 0; i <= 8; i++) { g8.push(line(0, i * 100, 800, i * 100)); g8.push(line(i * 100, 0, i * 100, 800)); }
  const cap = G.detectV6Structure(g8, 0.05, true, {});
  ok("8 × 8 の格子（ます目 64 個）: 領域は 60 個まで。全部で 64 個あることを知らせる", cap.regions.length === 60 && /領域は、大きい順に 60 個だけ番号を付けています（全部で 64 個）/.test(cap.crossingNote), [cap.regions.length, cap.crossingNote]);

  // (6) 角 1 点でつながった 2 つの図: 領域が、自分の入っている外形を指す
  const pin = [...rect(0, 0, 400, 400), line(200, 0, 200, 400), ...rect(400, 400, 600, 600), line(700, 400, 700, 1000)];
  const pn = G.detectV6Structure(pin, 0.05, true, {});
  const inPoly = (o, pt) => { let c = false; for (const sg of o.loop) { const a = sg.start, b = sg.end; if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < a.x + (b.x - a.x) * (pt.y - a.y) / (b.y - a.y)) c = !c; } return c; };
  ok("角 1 点でつながった図でも、領域の「どの外形の中か」が正しい", pn.regions.length === 4 && pn.regions.every((r) => { const o = pn.outlines.concat(pn.loops).find((x) => x.id === r.outlineId); return r.outlineId === null || (o && inPoly(o, r.labelPoint)); }) && pn.regions.filter((r) => r.outlineId).every((r) => inPoly(pn.outlines.find((x) => x.id === r.outlineId), r.labelPoint)), pn.regions.map((r) => [dims(r), r.outlineId]).concat(pn.outlines.map((o) => [o.id, dims(o)])));

  // (7) 細長い梁（3000 × 300）に補強の線 2 本: 領域を捨てない
  const beam = [line(0, 0, 3000, 0), line(0, 300, 3000, 300), line(0, -20, 0, 320), line(3000, -20, 3000, 320), line(1000, 0, 1000, 300), line(2000, 0, 2000, 300)];
  const bm = G.detectV6Structure(beam, 0.05, true, {});
  ok("細長い梁でも、中が仕切られていれば、外形と領域 3 つを返す（寸法線の箱と取り違えない）", bm.outlines.length === 1 && dims(bm.outlines[0]).join() === "3000,300" && bm.regions.length === 3, [bm.outlines.map(dims), bm.regions.map(dims)]);

  // (8) 辺ごとの「元の線」が、その辺と重なる線になっている／ふさいだ辺だけが「線なし」
  const fv = frontView();
  const s1 = G.detectV6Structure(fv, 0.05, true, {}).outlines[0];
  const onEnt = (sg) => { const e = fv.find((x) => x.entityId === sg.entityId); if (!e) return false; const a = e.geometry.start, b = e.geometry.end; const d = (p) => Math.abs((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / Math.hypot(b.x - a.x, b.y - a.y); return d(sg.start) < 1e-6 && d(sg.end) < 1e-6; };
  ok("外形の辺ごとの entityId は、その辺と重なる線のもの", s1.loop.every(onEnt), s1.loop.filter((sg) => !onEnt(sg)).length);
  const gp = G.detectCrossingRegions([...gapView(0)], 0.05, {});
  const bayLike = gp.outlines.concat(gp.regions).filter((r) => r.loop.some((s) => s.gapClose));
  ok("ふさいだ辺（gapClose）は entityId が無く、ほかの辺は線の entityId を持つ", bayLike.length >= 1 && bayLike.every((r) => r.loop.every((s) => (s.gapClose ? s.entityId === null : typeof s.entityId === "string"))), bayLike.map((r) => r.loop.map((s) => [s.gapClose ? "G" : "", s.entityId])));
}

// ===== 7. 指示文に入る内容 =====
{
  const ents = [...frontView(), ...gapView(3000)];
  const st = G.detectV6Structure(ents, 0.05, true, {});
  const pkg = BR.buildV8PromptPackage({ v6Struct: st, visibleTexts: [], flangeMaster: [], extractionId: "X1-abc" });
  const head = pkg.promptText.slice(0, pkg.promptText.indexOf("【DXF抽出サマリJSON】"));
  const payload = JSON.parse(pkg.promptText.slice(pkg.promptText.lastIndexOf("【DXF抽出サマリJSON】")).match(/```json\n([\s\S]*?)\n```/)[1]);
  ok("指示文のデータに viewOutlines（S#）と regions（R#）が入る", Array.isArray(payload.viewOutlines) && payload.viewOutlines.length === 3 && Array.isArray(payload.regions) && payload.regions.length === 5, [payload.viewOutlines?.length, payload.regions?.length]);
  const s1 = payload.viewOutlines[0];
  ok("S1 のデータ: 大きさ・左下・辺の数・fill（囲む四角に対する割合）", s1.id === "S1" && s1.wRaw === 2000 && s1.hRaw === 1100 && s1.minX === 0 && s1.minY === 0 && s1.segs === 12 && s1.fill === 0.89, s1);
  ok("すき間をふさいだ外形には closedGaps が付く。ふさぐ前の形には beforeClosingOf が付く", payload.viewOutlines[1].closedGaps === 1 && payload.viewOutlines[2].beforeClosingOf === "S2" && !("closedGaps" in payload.viewOutlines[2]), payload.viewOutlines.slice(1));
  ok("指示文: ふさぐ前の形の使い分け（実物でも開いている所なら、こちら。両方では作らない）", /beforeClosingOf/.test(head) && /すき間をふさぐ前の形（図面の線どおりの形）/.test(head) && /両方で作らないこと/.test(head));
  ok("領域には、どの外形の中か（in）が付く。四角い領域には fill を付けない", payload.regions.every((r) => /^S\d+$/.test(r.in)) && payload.regions.filter((r) => r.fill !== undefined).length === 1, payload.regions);
  ok("指示文: S# / R# の説明と、sourceId に使えること", /viewOutlines の S# は「図の外形」/.test(head) && /sourceId に L# \/ S# \/ R# のどれかを指定/.test(head));
  ok("指示文: 斜めの面・段は、見えている図の輪郭を押し出す（BOX に置き換えない）", /斜めの面・段・切り欠き・曲がりのある形は、その形が見えている図の輪郭/.test(head) && /直方体（BOX）に置き換えないこと/.test(head) && /直方体を積み上げるだけの回答にしないこと/.test(head));
  ok("指示文: 平面図が無い図面は、正面図の外形 S# を奥行だけ押し出す／二重に作らない", /正面図の外形 S#（または領域 R#）を workPlane \\"XZ\\"|正面図の外形 S#（または領域 R#）を workPlane "XZ"/.test(head) && /同じ場所を二重に作らない/.test(head));
  ok("指示文: すき間をふさいだ形は isAssumed を true にする", /closedGaps/.test(head) && /fromGap/.test(head) && /ツールがまっすぐ結んでふさいだ形/.test(head));
  ok("指示文: 「斜めの面は作れない」とは書いていない", !/円錐・球・斜めの面・くり抜き/.test(head));
  ok("件数: 送った外形・領域の数を返す", pkg.summaryCounts.outlines === 3 && pkg.summaryCounts.regions === 5 && pkg.truncation.regions.sent === 5 && pkg.truncation.regions.total === 5, pkg.summaryCounts);
  const cut = BR.buildV8PromptPackage({ v6Struct: st, visibleTexts: [], flangeMaster: [], maxRegions: 2 });
  ok("領域が上限を超えたら、大きい順に上限まで渡して、その旨を知らせる", cut.summaryCounts.regions === 2 && cut.truncatedKinds.includes("領域 2/5件") && /"truncated"/.test(cut.promptText), cut.truncatedKinds);
  const none = BR.buildV8PromptPackage({ v6Struct: G.detectV6Structure(rect(0, 0, 500, 300), 0.05, true, {}), visibleTexts: [], flangeMaster: [] });
  ok("外形・領域の無い図面では、データに viewOutlines / regions の項目を入れない", !/"viewOutlines"|"regions"/.test(none.promptText.slice(none.promptText.lastIndexOf("【DXF抽出サマリJSON】"))));
  ok("件数の 3 段階に、領域の上限（20 / 40 / 60）がある", [BR.V8_AI_AMOUNTS.small.regions, BR.V8_AI_AMOUNTS.standard.regions, BR.V8_AI_AMOUNTS.large.regions].join() === "20,40,60");
  // 回答の読み取り: sourceId に S# / R# を書ける
  const rec = BR.parseV8RecipeText("```json\n" + JSON.stringify({ schema: "v8_recipe", unit: "mm", scale: 1, scaleBasis: "全長 2,000 ÷ S1.wRaw 2000 = 1.0", originLoopId: "s1",
    bodies: [{ name: "本体", kind: "EXTRUDE_LOOP", sourceId: "s1", workPlane: "XZ", xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 800, isAssumed: false }, { name: "ダクト", kind: "EXTRUDE_LOOP", sourceId: "R3", workPlane: "XZ", xMm: 1700, yMm: 200, zStartMm: 300, extrudeMm: 400, isAssumed: false }], flanges: [] }) + "\n```");
  ok("回答の sourceId / originLoopId に S# / R# を書ける（大文字にそろえる）", rec.ok && rec.recipe.originLoopId === "S1" && rec.recipe.bodies[0].sourceId === "S1" && rec.recipe.bodies[1].sourceId === "R3" && rec.recipe.bodies[0].workPlane === "XZ", rec.ok ? rec.recipe.bodies.map((b) => b.sourceId) : rec.error);
}

console.log(ng === 0 ? "ALL OK" : `NG ${ng} 件`);
process.exit(ng === 0 ? 0 : 1);
