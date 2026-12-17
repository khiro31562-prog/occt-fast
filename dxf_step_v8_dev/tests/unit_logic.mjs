// 単体テスト（ブラウザ不要）: 文字の正規化・輪郭検出・件数上限の通知・AI回答の読み取り
// 使い方: node unit_logic.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dxf_step_v8");
const G = await import(path.join(APP, "geometry_utils.js"));
const BR = await import(path.join(APP, "copilot_bridge.js"));
const { buildV8PromptPackage, parseV8RecipeText } = BR;

let ng = 0;
const ok = (name, cond, extra = "") => { if (!cond) ng++; console.log(cond ? "PASS" : "FAIL", name, extra); };
const eq = (name, got, want) => ok(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));

// --- #19 文字の正規化（%%c → φ、MTEXT 書式コードの除去）
const n = G.normalizeDxfText;
eq("#19 文字の正規化",
  [n("\\A1;{\\fMS Gothic|b0|i0|c128|p49;①}", true), n("%%c355", false), n("H=100%%d %%p0.5", false), n("L1\\Pline2 \\H2.5x;big \\S1^2; \\{x\\}", true), n("C:\\Path", false), n("\\U+03C6500", false)],
  ["①", "φ355", "H=100° ±0.5", "L1 line2 big 1/2 {x}", "C:\\Path", "φ500"]);

// --- V8.7 \M+nXXXX（古い AutoCAD の多バイト文字表記。n=1 は Shift_JIS）
eq("V8.7 \\M+1XXXX を Shift_JIS として復号（復号できないものは原文のまま）",
  [n("\\M+1835E\\M+18393\\M+1834E", false), n("\\M+18370\\M+18343 100A", true), n("\\M+1FFFF", false), n("\\M+9835E", false)],
  ["タンク", "パイ 100A", "\\M+1FFFF", "\\M+9835E"]);

// --- V8.9 レイヤー名の \U+ / \M+ 表記（英語版 CAD が日本語レイヤー名を旧形式へ書いた形）
eq("V8.9 レイヤー名の \\U+XXXX・\\M+1XXXX を復号（空白や % はそのまま）",
  [G.decodeDxfNameEscapes("\\U+56F3\\U+67a0"), G.decodeDxfNameEscapes("\\M+1907D\\M+196CA 50%"), G.decodeDxfNameEscapes("A B %%c"), G.decodeDxfNameEscapes("0")],
  ["図枠", "図面 50%", "A B %%c", "0"]);

// --- #17 #18 円弧を含む輪郭
const arcs = [0, 120, 240].map((a, i) => ({ entityId: "A" + i, rawType: "ARC", geometry: { center: { x: 0, y: 0 }, radius: 50, startAngleDeg: a, endAngleDeg: a + 120 } }));
let r = G.detectAutoLoopsAndCircles(arcs, 0.05);
eq("#18 円弧3本の円: 100×100・面積 7854.0", r.loops.map((l) => [l.widthRaw.toFixed(2), l.heightRaw.toFixed(2), l.areaRaw.toFixed(1)]), [["100.00", "100.00", "7854.0"]]);

const pl = [{ entityId: "P", rawType: "LWPOLYLINE", geometry: { closed: true, vertices: [{ x: 0, y: 0, bulge: 1 }, { x: 100, y: 0, bulge: 1 }] } }];
r = G.detectV6Structure(pl, 0.05);
eq("#17 bulge の円が輪郭になる", r.loops.map((l) => [l.widthRaw.toFixed(2), l.heightRaw.toFixed(2), l.areaRaw.toFixed(1)]), [["100.00", "100.00", "7854.0"]]);
ok("#17 bulge の円がノズル候補 N1 になる", r.nozzles.length === 1 && r.nozzles[0].id === "N1" && Math.abs(r.nozzles[0].diameterRaw - 100) < 0.01, JSON.stringify(r.nozzles.map((z) => [z.id, z.diameterRaw])));
eq("#18 bulge を含む外接範囲", G.getEntityBBox(pl[0]), { minX: 0, minY: -50, maxX: 100, maxY: 50 });

const d = [{ entityId: "A", rawType: "ARC", geometry: { center: { x: 0, y: 0 }, radius: 10, startAngleDeg: 0, endAngleDeg: 180 } }, { entityId: "L", rawType: "LINE", geometry: { start: { x: -10, y: 0 }, end: { x: 10, y: 0 } } }];
r = G.detectAutoLoopsAndCircles(d, 0.05);
ok("#17 D形（半円＋弦）: 面積 157.08", r.loops.length === 1 && r.loops[0].areaRaw.toFixed(2) === (Math.PI * 50).toFixed(2) && r.unclosed.length === 0, JSON.stringify(r.loops.map((l) => l.areaRaw.toFixed(2))));

const two = [{ entityId: "A1", rawType: "ARC", geometry: { center: { x: 0, y: 0 }, radius: 10, startAngleDeg: 0, endAngleDeg: 180 } }, { entityId: "A2", rawType: "ARC", geometry: { center: { x: 0, y: 0 }, radius: 10, startAngleDeg: 180, endAngleDeg: 360 } }, { entityId: "A3", rawType: "ARC", geometry: { center: { x: 0, y: 0 }, radius: 10, startAngleDeg: 180, endAngleDeg: 0 } }];
r = G.detectAutoLoopsAndCircles(two, 0.05);
eq("#17 半円2本＋重複: 2線分の輪郭1つ・面積 314.16", r.loops.map((l) => [l.segmentCount, l.areaRaw.toFixed(2)]), [[2, "314.16"]]);

const rr = { entityId: "R", rawType: "LWPOLYLINE", geometry: { closed: true, vertices: [{ x: 10, y: 0, bulge: 0 }, { x: 90, y: 0, bulge: 0.41421356 }, { x: 100, y: 10, bulge: 0 }, { x: 100, y: 40, bulge: 0.41421356 }, { x: 90, y: 50, bulge: 0 }, { x: 10, y: 50, bulge: 0.41421356 }, { x: 0, y: 40, bulge: 0 }, { x: 0, y: 10, bulge: 0.41421356 }] } };
r = G.detectAutoLoopsAndCircles([rr], 0.05);
eq("#18 角R付き長方形: 100×50・面積 4914.16", r.loops.map((l) => [l.widthRaw.toFixed(2), l.heightRaw.toFixed(2), l.areaRaw.toFixed(2)]), [["100.00", "50.00", (100 * 50 - (4 - Math.PI) * 100).toFixed(2)]]);
ok("#16 円弧を SVG の A で描く", /^M 10\.0000 0\.0000 L 90\.0000 0\.0000 A 10\.0000 10\.0000 0 0 0 100\.0000 -10\.0000/.test(G.segmentsToSvgPathD(G.extractPrimitivesFromEntity(rr), true)));

// --- #24 端点照合の速度（線分 20,000 本）
const lines = []; for (let i = 0; i < 20000; i++) { const x = (i % 200) * 3, y = Math.floor(i / 200) * 3; lines.push({ entityId: "l" + i, rawType: "LINE", geometry: { start: { x, y }, end: { x: x + 2, y: y + 1 } } }); }
const t0 = Date.now(); r = G.detectAutoLoopsAndCircles(lines, 0.05); const ms = Date.now() - t0;
ok("#24 線分 20,000 本を 5 秒以内に処理", ms < 5000 && r.unclosed.length === 20000, `${ms} ms`);

// --- #20 件数上限の通知
{
  const loops = [{ id: "L1", widthRaw: 224, heightRaw: 93, bbox: { minX: 0, minY: 0, maxX: 224, maxY: 93 }, center: { x: 112, y: 46 }, segmentCount: 8 }];
  const nozzles = Array.from({ length: 60 }, (_, i) => ({ id: "N" + (i + 1), center: { x: i, y: i }, diameterRaw: 5, boltHoleCount: 0 }));
  const texts = Array.from({ length: 300 }, (_, i) => ({ text: { value: i === 290 ? "3,360" : "注記" + String.fromCharCode(65 + (i % 26)) }, geometry: { position: { x: 1000 + i, y: 1000 } } }));
  // 「少なめ」（V8.12 までの上限: 輪郭 25・円 45・文字 180）
  const SM = BR.V8_AI_AMOUNTS.small;
  const pkg = buildV8PromptPackage({ v6Struct: { loops, nozzles, tables: [] }, visibleTexts: texts, flangeMaster: [], maxLoops: SM.loops, maxNozzles: SM.nozzles, maxTexts: SM.texts });
  eq("#20 上限超過の種類を通知（少なめ）", pkg.truncatedKinds, ["円 45/60件", "図面文字 180/300件"]);
  // 既定（標準: 輪郭 80・円 150・文字 300）では、同じ図面が全部入る
  const pkgStd = buildV8PromptPackage({ v6Struct: { loops, nozzles, tables: [] }, visibleTexts: texts, flangeMaster: [] });
  eq("V8.13 既定の件数（標準）では、円 60 個・文字 300 個が全部入る", [pkgStd.truncatedKinds, pkgStd.summaryCounts.nozzles, pkgStd.summaryCounts.texts, /"truncated"/.test(pkgStd.promptText)], [[], 60, 300, false]);
  eq("V8.13 件数の 3 段階", [BR.V8_AI_AMOUNTS.small, BR.V8_AI_AMOUNTS.standard, BR.V8_AI_AMOUNTS.large], [{ loops: 25, nozzles: 45, texts: 180, regions: 20 }, { loops: 80, nozzles: 150, texts: 300, regions: 40 }, { loops: 200, nozzles: 400, texts: 600, regions: 60 }]);
  // L1〜L3 は大きい輪郭（100×60）。L4 以降は面積の小さい輪郭（isMinor）。そのうち L7 だけは細長い板（90×1）
  const manyL = Array.from({ length: 100 }, (_, i) => {
    const w = i < 3 ? 100 : (i === 6 ? 90 : 10), h = i < 3 ? 60 : (i === 6 ? 1 : 6);
    return { id: "L" + (i + 1), widthRaw: w, heightRaw: h, bbox: { minX: i * 200, minY: 0, maxX: i * 200 + w, maxY: h }, center: { x: i * 200 + w / 2, y: h / 2 }, segmentCount: 4, isMinor: i >= 3, insideCircleCount: i === 5 ? 2 : 0 };
  });
  const manyN = Array.from({ length: 200 }, (_, i) => ({ id: "N" + (i + 1), center: { x: i, y: i }, diameterRaw: 5, boltHoleCount: 0 }));
  const pkgMany = buildV8PromptPackage({ v6Struct: { loops: manyL, nozzles: manyN, tables: [] }, visibleTexts: texts.concat(texts), flangeMaster: [] });
  eq("V8.13 標準の上限を超えたら、その旨を通知", pkgMany.truncatedKinds, ["閉ループ 80/100件", "円 150/200件", "図面文字 300/600件"]);
  const payMany = JSON.parse(pkgMany.promptText.slice(pkgMany.promptText.lastIndexOf("【DXF抽出サマリJSON】")).match(/```json\n([\s\S]*?)\n```/)[1]);
  eq("V8.13 大きい輪郭は全項目、小さい輪郭は項目を減らして渡す（small: true。中心は囲む四角の中心）", [payMany.bodyLoops[0], payMany.bodyLoops[5]],
    [{ id: "L1", wRaw: 100, hRaw: 60, minX: 0, minY: 0, cx: 50, cy: 30, segs: 4 }, { id: "L6", wRaw: 10, hRaw: 6, cx: 1005, cy: 3, small: true, innerCircles: 2 }]);
  eq("V8.13 面積は小さいが細長い板（長い辺が、いちばん長い辺の 1/4 以上）は、小さい輪郭にしない（全項目）", payMany.bodyLoops[6], { id: "L7", wRaw: 90, hRaw: 1, minX: 1200, minY: 0, cx: 1245, cy: 0.5, segs: 4 });
  eq("V8.13 小さい輪郭の見分け（isSmallLoopForAi）", [BR.isSmallLoopForAi({ isMinor: true, widthRaw: 24.9, heightRaw: 3 }, 100), BR.isSmallLoopForAi({ isMinor: true, widthRaw: 3, heightRaw: 25 }, 100), BR.isSmallLoopForAi({ isMinor: false, widthRaw: 3, heightRaw: 3 }, 100), BR.isSmallLoopForAi(null, 100), BR.maxLoopLongSide(manyL), BR.maxLoopLongSide(null)], [true, false, false, false, 100, 0]);
  ok("V8.13 小さい輪郭の省略と、「要らない部品という意味ではない」ことを、AI 用データの説明に書く", /\\"small\\":true は、面積も長さも小さい輪郭という印で、minX\/minY\/segs を省いている/.test(pkgMany.promptText) && /要らない部品という意味ではない/.test(pkgMany.promptText));
  const pkgLg = buildV8PromptPackage({ v6Struct: { loops: manyL, nozzles: manyN, tables: [] }, visibleTexts: texts.concat(texts), flangeMaster: [], maxLoops: BR.V8_AI_AMOUNTS.large.loops, maxNozzles: BR.V8_AI_AMOUNTS.large.nozzles, maxTexts: BR.V8_AI_AMOUNTS.large.texts });
  eq("V8.13 「多め」では、輪郭 100 個・円 200 個・文字 600 個が全部入る", pkgLg.truncatedKinds, []);
  ok("#20 数字を含む文字（3,360）を優先して残す", pkg.promptText.includes('"3,360"'));
  ok("#20 AI 用データに truncated を入れる", /"truncated":"件数上限/.test(pkg.promptText));
}

// --- #1 #6 #8 AI 回答の読み取り（省略値の補完は「仮定モデル」にする）
{
  const r1 = parseV8RecipeText('```json\n{"schema":"v8_recipe","scale":15,"originLoopId":"L1","bodies":[{"kind":"EXTRUDE_LOOP","sourceId":"L1","zStartMm":100,"heightMm":925},{"kind":"CYLINDER","nozzleId":"N7","diameterMm":355,"heightMm":300},{"kind":"BOX","widthMm":1,"depthMm":2,"heightMm":3,"xMm":null}],"flanges":[{"tagNo":"1","nozzleId":"N2","standard":"JIS","rating":"5K","nominalSize":"100A"},{"tagNo":"2","nozzleId":"N3","standard":"JIS","rating":"5K","nominalSize":"100A","facing":"FF","zBaseMm":1025,"projectionLengthMm":150,"isAssumed":false,"xMm":null}]}\n```').recipe;
  eq("#1 workPlane 省略は XY、#6 省略値を補ったボディは仮定モデル", r1.bodies.map((b) => [b.kind, b.workPlane, b.booleanOp, b.zStartMm, b.xMm, b.isAssumed, b.reason]),
    [["EXTRUDE_LOOP", "XY", "ADD_SEPARATE", 100, null, true, " 【ツール補完: isAssumed の記載なし】"], ["CYLINDER", "XY", "ADD_SEPARATE", 0, null, true, " 【ツール補完: Z開始=0、isAssumed の記載なし】"], ["BOX", "XY", "ADD_SEPARATE", 0, 0, true, " 【ツール補完: Z開始=0、X/Y位置=0、isAssumed の記載なし】"]]);
  eq("#6 省略値を補ったフランジは仮定モデル", r1.flanges.map((f) => [f.facing, f.zBaseMm, f.projectionLengthMm, f.xMm, f.isAssumed, f.reason]),
    [["FF", 0, 150, null, true, " 【ツール補完: 座面=FF、取付Z=0、突出長=150mm、isAssumed の記載なし】"], ["FF", 1025, 150, null, false, ""]]);
  ok("#6 補った内容を assumptions に書く（単位の省略も書く）", r1.assumptions.length === 5 && /unit/.test(r1.assumptions[0]) && r1.assumptions.slice(1).every((a) => /ツールが補完/.test(a)), JSON.stringify(r1.assumptions));
  ok("V8.11 縮尺の根拠が無い・単位を補った回答は「縮尺は仮定」", r1.scaleAssumed === true);
  const r2 = parseV8RecipeText("縮尺: 15 高さ: 1.2 m L2は正面図").recipe;
  ok("#8 日本語文の高さ 1.2 m を 1200 mm に換算", r2.parseMode === "JAPANESE_TEXT" && r2.bodies[0]?.heightMm === 1200, `${r2.parseMode} ${r2.bodies[0]?.heightMm}`);
}

// --- V8.11 二巡目の見直しで見つかった穴の再発防止
{
  const J = (o) => "```json\n" + JSON.stringify(o) + "\n```";
  const base = { schema: "v8_recipe", unit: "mm", scale: 1, scaleBasis: "x", bodies: [], flanges: [] };
  const box = { name: "A", kind: "BOX", widthMm: 1, depthMm: 1, heightMm: 1, xMm: 0, yMm: 0, isAssumed: false };
  // 作れない指定は、保存して読み直しても作れないまま
  const u1 = parseV8RecipeText(J({ ...base, bodies: [{ name: "立面", kind: "EXTRUDE_LOOP", sourceId: "L1", workPlane: "ZZ", heightMm: 10, isAssumed: false }, { ...box, workPlane: "XZ" }, { ...box, booleanOp: "XOR" }, { name: "球", kind: "SPHERE", heightMm: 1 }] })).recipe;
  const u2 = parseV8RecipeText(JSON.stringify(u1), { fromSavedWork: true }).recipe;
  ok("作れない指定（知らない作業平面・直方体の XZ・知らない組み合わせ方・知らない種類）は、読み直しても「作れない」のまま", u1.bodies.every((b) => b.unsupported) && u2.bodies.every((b) => b.unsupported), JSON.stringify(u2.bodies.map((b) => b.unsupported)));
  const u3 = parseV8RecipeText(JSON.stringify(u2), { fromSavedWork: true }).recipe;
  ok("作業ファイルの読み直しは、何度やっても内容が変わらない", JSON.stringify(u3) === JSON.stringify(u2));
  // 利用者が確定にした「くり抜き」は、読み直しで仮定に戻さない。確定にしていなければ仮定のまま
  const c1 = parseV8RecipeText(J({ ...base, bodies: [{ name: "穴", kind: "CYLINDER", nozzleId: "N1", booleanOp: "CUT", heightMm: 5, isAssumed: false }] })).recipe;
  const cs = JSON.parse(JSON.stringify(c1)); cs.bodies[0].isAssumed = false; cs.bodies[0].confirmedByUser = true;
  const c2 = parseV8RecipeText(JSON.stringify(cs), { fromSavedWork: true }).recipe;
  const c3 = parseV8RecipeText(JSON.stringify(c1), { fromSavedWork: true }).recipe;
  ok("AI の回答の「くり抜き」は仮定。利用者が確定にして保存したものは確定のまま、していないものは仮定のまま", c1.bodies[0].isAssumed === true && c2.bodies[0].isAssumed === false && c3.bodies[0].isAssumed === true && c2.assumptions.length === c1.assumptions.length && c3.assumptions.length === c1.assumptions.length, JSON.stringify([c1.bodies[0].isAssumed, c2.bodies[0].isAssumed, c3.bodies[0].isAssumed, c1.assumptions.length, c2.assumptions.length, c3.assumptions.length]));
  // 直径 0・負を、黙って図面の円に置き換えない
  const d1 = parseV8RecipeText(J({ ...base, bodies: [{ name: "C", kind: "CYLINDER", nozzleId: "N1", heightMm: 10, diameterMm: 0, isAssumed: false }, { name: "D", kind: "CYLINDER", nozzleId: "N1", heightMm: 10, diameterMm: -5, wallThicknessMm: -1, isAssumed: false }] })).recipe;
  ok("直径 0・負の円柱は「確定」にしない（仮定にして理由を書く）", d1.bodies.every((b) => b.isAssumed && /は使えません/.test(b.reason)), JSON.stringify(d1.bodies.map((b) => [b.isAssumed, b.reason])));
  // 単位
  eq("単位 constructor / __proto__ / toString は受け付けない（mm・IN は受け付ける）", ["constructor", "__proto__", "toString", "mm", "IN"].map((u) => parseV8RecipeText(J({ ...base, unit: u })).ok), [false, false, false, true, true]);
  // 囲みの書き方
  const one = { ...base, bodies: [box] };
  const fenceCases = [["jsonc", "```jsonc\n" + JSON.stringify(one) + "\n```"], ["javascript", "```javascript\n" + JSON.stringify(one) + "\n```"], ["別の囲みの後ろに裸の JSON", "```text\nhello {x}\n```\n以下です\n" + JSON.stringify(one)], ["余分な ```", "はい ``` です\n" + JSON.stringify(one)], ["囲みなし", JSON.stringify(one)]];
  eq("```jsonc・```javascript・囲みの外の JSON・余分な ``` でも読める", fenceCases.map(([, t]) => { const r = parseV8RecipeText(t); return r.ok ? r.recipe.bodies.length : r.error; }), [1, 1, 1, 1, 1]);
  ok("途中で切れた回答は、今までどおり止める", parseV8RecipeText('```json\n{"schema":"v8_recipe","bodies":[{"name":"A"').ok === false);
  // 自分の指示文
  const pkg = buildV8PromptPackage({ v6Struct: { loops: [], nozzles: [], tables: [] }, visibleTexts: [], flangeMaster: [], extractionId: "Xabc123-0000beef" });
  const noMarker = pkg.promptText.split("\n").filter((l) => !l.includes("__V8_DXF_PROMPT_MARKER__")).join("\n");
  ok("目印の行が消えた指示文も、回答として読み込まない", pkg.promptText.includes("__V8_DXF_PROMPT_MARKER__") && !noMarker.includes("__V8_DXF_PROMPT_MARKER__") && parseV8RecipeText(noMarker).ok === false && /ツールが作った指示文/.test(parseV8RecipeText(noMarker).error));
  const exBasis = (pkg.promptText.match(/"scaleBasis": "([^"]+)"/) || [])[1];
  const exReason = (pkg.promptText.match(/"reason": "([^"]+)"/) || [])[1];
  ok("縮尺の根拠が見本と同じでも、自分の部品を持つ回答は読み込む", Boolean(exBasis) && parseV8RecipeText(J({ ...one, scaleBasis: exBasis })).ok === true);
  const exAns = parseV8RecipeText(J({ ...one, scaleBasis: exBasis, bodies: [{ ...box, reason: exReason }] }));
  ok("縮尺の根拠も部品の説明も見本と同じ回答は、見本の写しとして読み込まない", Boolean(exReason) && exAns.ok === false && /見本/.test(exAns.error), `${exReason} / ${exAns.error}`);
  ok("指示文のルールや項目名を引用した回答は読み込める", parseV8RecipeText('【厳守ルール（安全原則）】2-1 に従い、"availableFlangeMasterKeys" に無い規格は書いていません。\n' + J(one)).ok === true);
  ok("見出しの語を引用しただけの回答は読み込める", parseV8RecipeText("【厳守ルール】に従いました。【DXF抽出サマリJSON】を読みました。\n" + J(one)).ok === true);
}

console.log(ng === 0 ? "ALL OK" : `NG ${ng} 件`);
process.exit(ng === 0 ? 0 : 1);
