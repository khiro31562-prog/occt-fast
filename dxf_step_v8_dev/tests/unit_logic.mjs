// 単体テスト（ブラウザ不要）: 文字の正規化・輪郭検出・件数上限の通知・AI回答の読み取り
// 使い方: node unit_logic.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dxf_step_v8");
const G = await import(path.join(APP, "geometry_utils.js"));
const { buildV8PromptPackage, parseV8RecipeText } = await import(path.join(APP, "copilot_bridge.js"));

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
  const pkg = buildV8PromptPackage({ v6Struct: { loops, nozzles, tables: [] }, visibleTexts: texts, flangeMaster: [] });
  eq("#20 上限超過の種類を通知", pkg.truncatedKinds, ["ノズル・円群 45/60件", "図面文字 180/300件"]);
  ok("#20 数字を含む文字（3,360）を優先して残す", pkg.promptText.includes('"3,360"'));
  ok("#20 AI 用データに truncated を入れる", /"truncated":"件数上限/.test(pkg.promptText));
}

// --- #1 #6 #8 AI 回答の読み取り（省略値の補完は「仮定モデル」にする）
{
  const r1 = parseV8RecipeText('```json\n{"schema":"v8_recipe","scale":15,"originLoopId":"L1","bodies":[{"kind":"EXTRUDE_LOOP","sourceId":"L1","zStartMm":100,"heightMm":925},{"kind":"CYLINDER","nozzleId":"N7","diameterMm":355,"heightMm":300},{"kind":"BOX","widthMm":1,"depthMm":2,"heightMm":3,"xMm":null}],"flanges":[{"tagNo":"1","nozzleId":"N2","standard":"JIS","rating":"5K","nominalSize":"100A"},{"tagNo":"2","nozzleId":"N3","standard":"JIS","rating":"5K","nominalSize":"100A","facing":"FF","zBaseMm":1025,"projectionLengthMm":150,"isAssumed":false,"xMm":null}]}\n```').recipe;
  eq("#1 workPlane 省略は XY、#6 省略値を補ったボディは仮定モデル", r1.bodies.map((b) => [b.kind, b.workPlane, b.booleanOp, b.zStartMm, b.xMm, b.isAssumed, b.reason]),
    [["EXTRUDE_LOOP", "XY", "ADD_SEPARATE", 100, null, true, " 【ツール補完: isAssumed の記載なし】"], ["CYLINDER", "XY", "ADD_SEPARATE", 0, null, true, " 【ツール補完: Z開始=0、isAssumed の記載なし】"], ["BOX", "XY", "ADD_SEPARATE", 0, null, true, " 【ツール補完: Z開始=0、X/Y位置=0、isAssumed の記載なし】"]]);
  eq("#6 省略値を補ったフランジは仮定モデル", r1.flanges.map((f) => [f.facing, f.zBaseMm, f.projectionLengthMm, f.xMm, f.isAssumed, f.reason]),
    [["FF", 0, 150, null, true, " 【ツール補完: 座面=FF、取付Z=0、突出長=150mm、isAssumed の記載なし】"], ["FF", 1025, 150, null, false, ""]]);
  ok("#6 補った内容を assumptions に書く（単位の省略も書く）", r1.assumptions.length === 5 && /unit/.test(r1.assumptions[0]) && r1.assumptions.slice(1).every((a) => /ツールが補完/.test(a)), JSON.stringify(r1.assumptions));
  ok("V8.11 縮尺の根拠が無い・単位を補った回答は「縮尺は仮定」", r1.scaleAssumed === true);
  const r2 = parseV8RecipeText("縮尺: 15 高さ: 1.2 m L2は正面図").recipe;
  ok("#8 日本語文の高さ 1.2 m を 1200 mm に換算", r2.parseMode === "JAPANESE_TEXT" && r2.bodies[0]?.heightMm === 1200, `${r2.parseMode} ${r2.bodies[0]?.heightMm}`);
}

console.log(ng === 0 ? "ALL OK" : `NG ${ng} 件`);
process.exit(ng === 0 ? 0 : 1);
