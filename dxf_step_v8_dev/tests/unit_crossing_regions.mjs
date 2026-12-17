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
  ok("すき間（幅 10）をまっすぐ結んで、外形を 800 × 350 の四角にする（面積 280,000）", st.outlines.length === 1 && dims(s1).join() === "800,350" && s1.segmentCount === 6 && near(s1.areaRaw, 280000, 1), st.outlines.map((o) => [dims(o), o.segmentCount, o.areaRaw]));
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
  ok("格子 60 × 60（交点 3,600）でも 3 秒以内で終わる。領域は上限（60）まで", Date.now() - t0 < 3000 && big.regions.length <= 60, [Date.now() - t0, big.regions.length]);
}

// ===== 7. 指示文に入る内容 =====
{
  const ents = [...frontView(), ...gapView(3000)];
  const st = G.detectV6Structure(ents, 0.05, true, {});
  const pkg = BR.buildV8PromptPackage({ v6Struct: st, visibleTexts: [], flangeMaster: [], extractionId: "X1-abc" });
  const head = pkg.promptText.slice(0, pkg.promptText.indexOf("【DXF抽出サマリJSON】"));
  const payload = JSON.parse(pkg.promptText.slice(pkg.promptText.lastIndexOf("【DXF抽出サマリJSON】")).match(/```json\n([\s\S]*?)\n```/)[1]);
  ok("指示文のデータに viewOutlines（S#）と regions（R#）が入る", Array.isArray(payload.viewOutlines) && payload.viewOutlines.length === 2 && Array.isArray(payload.regions) && payload.regions.length === 5, [payload.viewOutlines?.length, payload.regions?.length]);
  const s1 = payload.viewOutlines[0];
  ok("S1 のデータ: 大きさ・左下・辺の数・fill（囲む四角に対する割合）", s1.id === "S1" && s1.wRaw === 2000 && s1.hRaw === 1100 && s1.minX === 0 && s1.minY === 0 && s1.segs === 12 && s1.fill === 0.89, s1);
  ok("すき間をふさいだ外形には closedGaps が付く", payload.viewOutlines[1].closedGaps === 1, payload.viewOutlines[1]);
  ok("領域には、どの外形の中か（in）が付く。四角い領域には fill を付けない", payload.regions.every((r) => /^S\d+$/.test(r.in)) && payload.regions.filter((r) => r.fill !== undefined).length === 1, payload.regions);
  ok("指示文: S# / R# の説明と、sourceId に使えること", /viewOutlines の S# は「図の外形」/.test(head) && /sourceId に L# \/ S# \/ R# のどれかを指定/.test(head));
  ok("指示文: 斜めの面・段は、見えている図の輪郭を押し出す（BOX に置き換えない）", /斜めの面・段・切り欠き・曲がりのある形は、その形が見えている図の輪郭/.test(head) && /直方体（BOX）に置き換えないこと/.test(head) && /直方体を積み上げるだけの回答にしないこと/.test(head));
  ok("指示文: 平面図が無い図面は、正面図の外形 S# を奥行だけ押し出す／二重に作らない", /正面図の外形 S#（または領域 R#）を workPlane \\"XZ\\"|正面図の外形 S#（または領域 R#）を workPlane "XZ"/.test(head) && /同じ場所を二重に作らない/.test(head));
  ok("指示文: すき間をふさいだ形は isAssumed を true にする", /closedGaps/.test(head) && /fromGap/.test(head) && /ツールがまっすぐ結んでふさいだ形/.test(head));
  ok("指示文: 「斜めの面は作れない」とは書いていない", !/円錐・球・斜めの面・くり抜き/.test(head));
  ok("件数: 送った外形・領域の数を返す", pkg.summaryCounts.outlines === 2 && pkg.summaryCounts.regions === 5 && pkg.truncation.regions.sent === 5 && pkg.truncation.regions.total === 5, pkg.summaryCounts);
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
