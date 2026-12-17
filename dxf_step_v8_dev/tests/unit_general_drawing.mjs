// 単体テスト（ブラウザ不要）: タンク以外の図面（多面図の箱・盤など）への対応（V8.12）
//   表題欄らしい範囲の検出 / 図枠の扱い / 輪郭の番号の付け方 / 指示文の文言 / 正面図・側面図の輪郭の押し出し指定
// 使い方: node unit_general_drawing.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
const APP = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "dxf_step_v8");
const G = await import(path.join(APP, "geometry_utils.js"));
const { buildV8PromptPackage, parseV8RecipeText, looksLikeV8Prompt, V8_EXAMPLE_SCALE_BASIS, V8_EXAMPLE_BODY_REASON } = await import(path.join(APP, "copilot_bridge.js"));

let ng = 0;
const ok = (name, cond, extra = "") => { if (!cond) ng++; console.log(cond ? "PASS" : "FAIL", name, extra); };

// ---- 図形を作る補助 ----
let seq = 0;
const line = (x1, y1, x2, y2) => ({ entityId: "e" + (++seq), rawType: "LINE", layer: "0", geometry: { start: { x: x1, y: y1 }, end: { x: x2, y: y2 } } });
const rect = (x, y, w, h) => [line(x, y, x + w, y), line(x + w, y, x + w, y + h), line(x + w, y + h, x, y + h), line(x, y + h, x, y)];
const circle = (x, y, r) => ({ entityId: "e" + (++seq), rawType: "CIRCLE", layer: "0", geometry: { center: { x, y }, radius: r } });
const text = (x, y, s, h = 40) => ({ entityId: "e" + (++seq), rawType: "TEXT", layer: "0", geometry: { position: { x, y } }, text: { value: s, height: h } });

// 図枠 4200×2970 と、右下の表題欄（下辺・右辺は図枠と共用）
const frame = () => rect(0, 0, 4200, 2970);
const titleBlock = () => [
  line(3000, 420, 4200, 420), line(3000, 0, 3000, 420), line(3000, 210, 4200, 210), line(3600, 0, 3600, 420),
  text(3020, 330, "図番"), text(3620, 330, "DWG-SECRET-001"), text(3020, 120, "尺度"), text(3300, 120, "1:1"),
  text(3020, 30, "名称"), text(3200, 30, "SECRET-BOX"), text(3620, 120, "承認"), text(3620, 30, "SECRET株式会社")
];
const views = () => [
  ...rect(500, 1700, 500, 600), circle(850, 1850, 17), text(650, 2400, "平面図"), text(720, 2320, "500"), text(380, 2000, "600"),
  ...rect(1500, 1700, 500, 700), text(1650, 2560, "正面図"), text(2040, 2000, "700"),
  ...rect(2600, 1700, 600, 700), text(2800, 2560, "側面図"), text(3230, 2000, "700")
];

// ===== 1. 表題欄らしい範囲 =====
{
  const ents = [...frame(), ...titleBlock(), ...views()];
  const tb = G.detectTitleBlockRegion(ents);
  ok("表題欄: 見出し語と罫線の四角から範囲を見つける", Boolean(tb) && tb.bbox.minX === 3000 && tb.bbox.maxX === 4200 && tb.bbox.minY === 0 && tb.bbox.maxY === 420, JSON.stringify(tb && tb.bbox));
  ok("表題欄: 見出し語の種類を返す", Boolean(tb) && ["図番", "尺度", "承認"].every((k) => tb.keywords.includes(k)), JSON.stringify(tb && tb.keywords));
  const inside = ents.filter((e) => G.isEntityInsideRegion(e, tb.bbox));
  const insideTexts = inside.filter((e) => e.rawType === "TEXT").map((e) => e.text.value);
  ok("表題欄: 範囲の中の文字 8 個がすべて入る（SECRET を含む）", insideTexts.length === 8 && insideTexts.filter((s) => /SECRET/.test(s)).length === 3, JSON.stringify(insideTexts));
  ok("表題欄: 図枠の線（範囲からはみ出す）と、各図の線・文字は入らない", inside.filter((e) => e.rawType === "LINE").length === 4 && !insideTexts.some((s) => /平面図|正面図|側面図|500|700/.test(s)), String(inside.length));
  // 線が交点で切れていても（古い形式の DXF に多い）、つないで四角とみなす
  const split = [line(0, 0, 3000, 0), line(3000, 0, 3600, 0), line(3600, 0, 4200, 0), line(4200, 0, 4200, 210), line(4200, 210, 4200, 420), line(4200, 420, 4200, 2970), line(4200, 2970, 0, 2970), line(0, 2970, 0, 0),
    line(3000, 420, 3600, 420), line(3600, 420, 4200, 420), line(3000, 0, 3000, 210), line(3000, 210, 3000, 420), line(3000, 210, 3600, 210), line(3600, 210, 4200, 210), line(3600, 0, 3600, 210), line(3600, 210, 3600, 420),
    ...titleBlock().filter((e) => e.rawType === "TEXT"), ...views()];
  const tb2 = G.detectTitleBlockRegion(split);
  ok("表題欄: 罫線が交点で切れていても見つける", Boolean(tb2) && tb2.bbox.minX === 3000 && tb2.bbox.maxY === 420, JSON.stringify(tb2 && tb2.bbox));
}
{
  // 見つけてはいけない場合（本体の図まで外さないため）
  const noStrong = [...frame(), ...rect(3000, 0, 1200, 420), text(3020, 330, "名称"), text(3400, 330, "材質"), text(3020, 120, "日付"), text(3400, 120, "型式"), ...views()];
  ok("表題欄: 「図番・尺度・承認・検図」の類が 1 つも無ければ見つけない（ノズル表などを外さない）", G.detectTitleBlockRegion(noStrong) === null);
  const scattered = [...frame(), text(100, 2800, "図番"), text(4000, 100, "尺度"), text(100, 100, "承認"), text(2000, 1500, "名称"), ...views()];
  ok("表題欄: 見出し語がばらばらの位置にあれば見つけない", G.detectTitleBlockRegion(scattered) === null);
  const noBox = [text(3020, 330, "図番"), text(3020, 120, "尺度"), text(3620, 120, "承認"), ...views()];
  ok("表題欄: 罫線の四角が無ければ見つけない", G.detectTitleBlockRegion(noBox) === null);
  // 見出し語を囲む四角が図枠しか無い（= 図面全体）場合は採用しない
  const onlyFrame = [...frame(), text(3020, 330, "図番"), text(3020, 120, "尺度"), text(3620, 120, "承認"), ...views()];
  ok("表題欄: 囲む四角が図面全体（図枠）しか無ければ見つけない", G.detectTitleBlockRegion(onlyFrame) === null);
  const longNote = [...frame(), ...rect(3000, 0, 1200, 420), text(3020, 330, "この図面の尺度は現場で確認すること。承認図と図番を照合すること。検図済み。名称は別紙。"), ...views()];
  ok("表題欄: 長い注記の中の語は見出し語に数えない", G.detectTitleBlockRegion(longNote) === null);
  ok("表題欄: 図形が無い・引数が配列でない場合も落ちない", G.detectTitleBlockRegion([]) === null && G.detectTitleBlockRegion(null) === null);
}

// ===== 2. 図枠と番号の付け方 =====
{
  const bolts = [...rect(2200, 600, 30, 30), circle(2209, 615, 4), circle(2221, 615, 4), ...rect(2300, 600, 30, 30), circle(2309, 615, 4), circle(2321, 615, 4)];
  const ents = [...frame(), ...views(), ...bolts, text(600, 500, "箱"), text(900, 500, "注記")];
  const st = G.detectV6Structure(ents, 0.05, true);
  ok("図枠: 図面全体を囲み、各図から離れた四角は、輪郭の番号を付けない（frames に入る）", (st.frames || []).length === 1 && !st.loops.some((l) => l.widthRaw > 4000) && st.tables.length === 0, JSON.stringify([st.frames?.length, st.loops.map((l) => [l.id, l.widthRaw, l.heightRaw]), st.tables.length]));
  ok("番号: 円のある平面図の外形が L1（小さな四角は、円を 2 個含んでいても後ろ）", st.loops[0].widthRaw === 500 && st.loops[0].heightRaw === 600 && st.loops.slice(-2).every((l) => l.widthRaw === 30 && l.isMinor), JSON.stringify(st.loops.map((l) => [l.id, l.widthRaw, l.heightRaw, l.insideCircleCount])));
  const st2 = G.detectV6Structure(ents, 0.05, true, { keepFrameLoops: true });
  ok("図枠: 利用者が「番号を付ける」にすると、輪郭に戻る（表にはしない）", (st2.frames || []).length === 0 && st2.loops.some((l) => l.widthRaw > 4000) && st2.tables.length === 0, JSON.stringify(st2.loops.map((l) => [l.id, l.widthRaw])));
  // 本体の外形を図枠と取り違えない: 寸法の文字が外側にある四角は、全体を囲んでいても輪郭のまま
  const tank = [...rect(0, 0, 3000, 1500), ...rect(300, 300, 800, 600), ...rect(1700, 300, 800, 600), text(1400, 1600, "3000"), text(-200, 700, "1500"), text(100, 1700, "平面図"), text(3100, 100, "注1"), text(3100, 300, "注2"), text(400, 400, "A室")];
  const st3 = G.detectV6Structure(tank, 0.05, true);
  ok("図枠: 文字（寸法）が外側にある四角は、図枠とみなさない", (st3.frames || []).length === 0 && st3.loops.some((l) => l.widthRaw === 3000), JSON.stringify(st3.loops.map((l) => [l.id, l.widthRaw])));
  // 輪郭より大きい円（詳細図を囲む円）は「輪郭の中の円」に数えない
  const det = [...rect(0, 0, 1000, 800), ...rect(2000, 0, 100, 100), circle(2050, 50, 300), circle(2025, 30, 10), text(0, 900, "a"), text(1200, 900, "b")];
  const st4 = G.detectV6Structure(det, 0.05, true);
  const small = st4.loops.find((l) => l.widthRaw === 100);
  ok("円: 輪郭より大きい円は、その輪郭の中の円に数えない", Boolean(small) && small.insideCircleCount === 1, JSON.stringify(st4.loops.map((l) => [l.id, l.widthRaw, l.insideCircleCount])));
}

// ===== 3. 指示文 =====
{
  const loops = [{ id: "L1", widthRaw: 500, heightRaw: 600, bbox: { minX: 500, minY: 1700, maxX: 1000, maxY: 2300 }, center: { x: 750, y: 2000 }, segmentCount: 4, insideCircleCount: 1, insideFlangeCount: 0 },
    { id: "L2", widthRaw: 600, heightRaw: 700, bbox: { minX: 2600, minY: 1700, maxX: 3200, maxY: 2400 }, center: { x: 2900, y: 2050 }, segmentCount: 4 }];
  const nozzles = [{ id: "N1", center: { x: 850, y: 1850 }, diameterRaw: 34, boltHoleCount: 0, nearbyLabels: [] }];
  const pkg = buildV8PromptPackage({ v6Struct: { loops, nozzles, tables: [] }, visibleTexts: [], flangeMaster: [], extractionId: "X1-abc" });
  const head = pkg.promptText.slice(0, pkg.promptText.indexOf("【DXF抽出サマリJSON】"));
  ok("指示文: タンク専用の語（タンク・溢れ防止槽・躯体・脚部）が入っていない", !/タンク全体|プラント・タンク|溢れ防止槽|躯体|脚部/.test(head), (head.match(/タンク全体|プラント・タンク|溢れ防止槽|躯体|脚部/) || [""])[0]);
  ok("指示文: 図面の種類を決めつけず、複数の図（平面図・正面図・側面図）の見分けを求めている", /箱・盤/.test(head) && /平面図（上から見た図）・正面図・側面図/.test(head) && /L1 が本体とは限りません/.test(head));
  ok("指示文: 正面図・側面図の輪郭の押し出し（XZ / YZ / extrudeMm / mirror）と、BOX を使う場面（どの図でも四角い部品だけ）を説明している", /workPlane \\"XZ\\"|workPlane "XZ"/.test(head) && /workPlane \\"YZ\\"|workPlane "YZ"/.test(head) && /extrudeMm/.test(head) && /mirror/.test(head) && /どの図で見ても四角い部品と、使える輪郭 \(L# \/ S# \/ R#\) が無い部分だけに使う/.test(head) && !/平面図が無い図面は、寸法値から BOX/.test(head));
  ok("指示文: 安全の決まり（フランジ寸法を暗記で書かない・仮定は isAssumed・照合番号）は残っている", /絶対に暗記で書かないこと/.test(head) && /"isAssumed": true|\\"isAssumed\\": true/.test(head) && /X1-abc/.test(head) && /flanges を空の配列/.test(head));
  ok("指示文: 見本であることを明記し、見本の文は定数と同じ", head.includes("書式の見本") && head.includes(V8_EXAMPLE_SCALE_BASIS) && head.includes(V8_EXAMPLE_BODY_REASON));
  const payload = JSON.parse(pkg.promptText.slice(pkg.promptText.indexOf("{", pkg.promptText.indexOf("【DXF抽出サマリJSON】")), pkg.promptText.lastIndexOf("```")));
  ok("指示文のデータ: L1 基準の相対座標は渡さず、値の無い項目は省く", !("relXFromL1" in payload.nozzleGroups[0]) && !("boltHoles" in payload.nozzleGroups[0]) && payload.bodyLoops[0].innerCircles === 1 && !("innerCircles" in payload.bodyLoops[1]), JSON.stringify([payload.nozzleGroups[0], payload.bodyLoops[1]]));
  ok("指示文かどうかの判定は、新しい指示文でも働く（目印の行を消しても）", looksLikeV8Prompt(pkg.promptText) && looksLikeV8Prompt(pkg.promptText.split("\n").slice(1).join("\n")));
  ok("指示文をそのまま貼ったら読み込まない", parseV8RecipeText(pkg.promptText).ok === false);
  // 見本だけを切り出して貼った場合（新旧どちらの見本でも）は読み込まない
  const ex = head.slice(head.indexOf("```json"));
  const r1 = parseV8RecipeText(ex);
  ok("見本（新しい文面）だけを貼ったら読み込まない", r1.ok === false && /見本/.test(r1.error), r1.error || "");
  const oldEx = "```json\n" + JSON.stringify({ schema: "v8_recipe", unit: "mm", scale: 15, scaleBasis: "仕様表・外周寸法 3,360 ÷ L1.wRaw(224.0) = 15.0 (奥行 1,400 ÷ 93.33 = 15.0 一致)", originLoopId: "L1", bodies: [{ name: "タンク躯体本体", kind: "EXTRUDE_LOOP", sourceId: "L1", zStartMm: 100, heightMm: 925, isAssumed: false, reason: "平面図外周L1を仕様表の躯体高さ925mmで押し出し（脚部100mmの上）" }], flanges: [] }) + "\n```";
  const r2 = parseV8RecipeText(oldEx);
  ok("見本（V8.11 までの文面）だけを貼っても読み込まない", r2.ok === false && /見本/.test(r2.error), r2.error || "");
}

// ===== 4. 正面図・側面図の輪郭の押し出し指定 =====
{
  const J = (bodies) => "```json\n" + JSON.stringify({ schema: "v8_recipe", unit: "mm", scale: 1, scaleBasis: "寸法 500 ÷ L1.wRaw 500", originLoopId: "L1", bodies, flanges: [] }) + "\n```";
  const P = (b) => parseV8RecipeText(J([b])).recipe.bodies[0];
  const a = P({ name: "屋根", kind: "EXTRUDE_LOOP", sourceId: "L5", workPlane: "XZ", xMm: -10, yMm: -20, zStartMm: 1100, extrudeMm: 640, mirror: false, isAssumed: false });
  ok("XZ: 正面図の輪郭の押し出しを受け付ける（作れない扱いにしない・確定のまま）", a.unsupported === "" && a.workPlane === "XZ" && a.extrudeMm === 640 && a.xMm === -10 && a.yMm === -20 && a.zStartMm === 1100 && a.mirror === false && a.isAssumed === false, JSON.stringify(a));
  const b = P({ name: "台", kind: "EXTRUDE_LOOP", sourceId: "L4", workPlane: "yz", xMm: 0, yMm: 0, zStartMm: 0, widthMm: 500, mirror: "true", isAssumed: false });
  ok("YZ: 小文字の指定・文字の true を読む。幅 (widthMm) を押し出す長さとして読んだときは、そのことを書いて仮定にする", b.unsupported === "" && b.workPlane === "YZ" && b.extrudeMm === 500 && b.mirror === true && b.isAssumed === true && /ツール補完: 押し出す長さ=幅 \(widthMm\) の値 500（extrudeMm の記載なし）/.test(b.reason), JSON.stringify(b));
  const b2 = P({ name: "屋根", kind: "EXTRUDE_LOOP", sourceId: "L5", workPlane: "XZ", xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 640, depthMm: 999, isAssumed: false });
  ok("XZ: extrudeMm があれば depthMm は使わない（確定のまま）", b2.extrudeMm === 640 && b2.isAssumed === false, JSON.stringify(b2));
  const c = P({ name: "屋根", kind: "EXTRUDE_LOOP", sourceId: "L5", workPlane: "XZ", xMm: 0, yMm: 0, zStartMm: 0, heightMm: 640, isAssumed: false });
  ok("XZ: 高さ (heightMm) しか無い場合、押し出す長さとして読まない（空欄のまま＝画面で止まる）", c.extrudeMm === null && c.unsupported === "", JSON.stringify([c.extrudeMm, c.heightMm]));
  const d = P({ name: "屋根", kind: "EXTRUDE_LOOP", sourceId: "L5", workPlane: "XZ", zStartMm: 0, extrudeMm: 100, isAssumed: false });
  ok("XZ: 置く位置 (xMm / yMm) が無ければ 0 を補い、仮定にする", d.xMm === 0 && d.yMm === 0 && d.isAssumed === true && /X\/Y位置=0/.test(d.reason), JSON.stringify([d.xMm, d.yMm, d.isAssumed, d.reason]));
  const e = P({ name: "屋根", kind: "EXTRUDE_LOOP", sourceId: "L5", workPlane: "XZ", xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: -5, isAssumed: false });
  ok("XZ: 0 以下の長さは使わない（空欄にして仮定にする）", e.extrudeMm === null && e.isAssumed === true, JSON.stringify([e.extrudeMm, e.isAssumed]));
  const f = P({ name: "箱", kind: "BOX", workPlane: "XZ", xMm: 0, yMm: 0, widthMm: 1, depthMm: 1, heightMm: 1, isAssumed: false });
  ok("XZ: 直方体・円筒への指定は「作れない」で止める", /輪郭の押し出し（EXTRUDE_LOOP）だけ/.test(f.unsupported), f.unsupported);
  const g = P({ name: "本体", kind: "EXTRUDE_LOOP", sourceId: "L1", zStartMm: 0, heightMm: 10, mirror: true, isAssumed: false });
  ok("mirror: 平面図の輪郭（XY）への指定は「作れない」で止める", /裏返し/.test(g.unsupported), g.unsupported);
  const h = P({ name: "台", kind: "EXTRUDE_LOOP", sourceId: "L4", workPlane: "YZ", xMm: 0, yMm: 0, zStartMm: 0, extrudeMm: 500, mirror: "たぶん", isAssumed: false });
  ok("mirror: 読めない値は「作れない」で止める（黙って false にしない）", /mirror/.test(h.unsupported), h.unsupported);
  const i0 = P({ name: "本体", kind: "EXTRUDE_LOOP", sourceId: "L1", zStartMm: 0, heightMm: 10, isAssumed: false });
  ok("XY: これまでどおり（作業平面の省略は XY、mirror は false、押し出す長さは空）", i0.workPlane === "XY" && i0.mirror === false && i0.extrudeMm === null && i0.unsupported === "" && i0.isAssumed === false);
  // 作業の保存 → 読み直しで内容が変わらない
  const rec = parseV8RecipeText(J([{ name: "屋根", kind: "EXTRUDE_LOOP", sourceId: "L5", workPlane: "XZ", xMm: -10, yMm: -20, zStartMm: 1100, extrudeMm: 640, isAssumed: false }, { name: "台", kind: "EXTRUDE_LOOP", sourceId: "L4", workPlane: "YZ", zStartMm: 0, extrudeMm: 500, mirror: true }])).recipe;
  const again = parseV8RecipeText(JSON.stringify(rec), { fromSavedWork: true }).recipe;
  const again2 = parseV8RecipeText(JSON.stringify(again), { fromSavedWork: true }).recipe;
  ok("XZ / YZ: 作業ファイルの読み直しで、平面・長さ・裏返し・仮定の状態が変わらない", JSON.stringify(again2) === JSON.stringify(again) && again.bodies[0].workPlane === "XZ" && again.bodies[0].extrudeMm === 640 && again.bodies[1].mirror === true && again.bodies[0].isAssumed === false && again.bodies[1].isAssumed === true, JSON.stringify(again.bodies.map((x) => [x.workPlane, x.extrudeMm, x.mirror, x.isAssumed])));
}


// ===== 5. 見直しで見つかった穴の再発防止（V8.12 の検査） =====
{
  // 5-1 見出しの列と値の列に分かれた表題欄（2 列 × 4 行）: 値の列まで範囲に入れる
  const tbl = [
    ...rect(3000, 0, 1200, 400), line(3250, 0, 3250, 400), line(3000, 100, 4200, 100), line(3000, 200, 4200, 200), line(3000, 300, 4200, 300),
    text(3020, 330, "図番"), text(3270, 330, "DWG-SECRET-9"), text(3020, 230, "尺度"), text(3270, 230, "1:50"),
    text(3020, 130, "承認"), text(3270, 130, "SECRET太郎"), text(3020, 30, "客先"), text(3270, 30, "SECRET工業")
  ];
  const ents = [...frame(), ...tbl, ...views()];
  const tb = G.detectTitleBlockRegion(ents);
  const hid = tb ? ents.filter((e) => e.rawType === "TEXT" && G.isEntityInsideRegion(e, tb.bbox)).map((e) => e.text.value) : [];
  ok("表題欄: 見出しの列だけで止まらず、値の列（図番の番号・氏名・客先名）まで範囲に入れる", Boolean(tb) && tb.bbox.minX === 3000 && tb.bbox.maxX === 4200 && hid.filter((x) => /SECRET/.test(x)).length === 3 && hid.length === 8, JSON.stringify([tb && tb.bbox, hid]));
  ok("表題欄: 尺度の記載 1:50 を読む", Boolean(tb) && tb.scaleText === "1:50", tb && tb.scaleText);

  // 5-2 見出しの行と値の行に分かれた表題欄（上の行が見出し、下の行が値）
  const tbl2 = [
    ...rect(3000, 0, 1200, 200), line(3000, 100, 4200, 100), line(3400, 0, 3400, 200), line(3800, 0, 3800, 200),
    text(3020, 130, "図番"), text(3420, 130, "尺度"), text(3820, 130, "承認"),
    text(3020, 30, "DWG-SECRET-9"), text(3420, 30, "NTS"), text(3820, 30, "SECRET太郎")
  ];
  const ents2 = [...frame(), ...tbl2, ...views()];
  const tb2 = G.detectTitleBlockRegion(ents2);
  const hid2 = tb2 ? ents2.filter((e) => e.rawType === "TEXT" && G.isEntityInsideRegion(e, tb2.bbox)).map((e) => e.text.value) : [];
  ok("表題欄: 見出しの行だけで止まらず、下の値の行まで範囲に入れる", Boolean(tb2) && tb2.bbox.minY === 0 && tb2.bbox.maxY === 200 && hid2.filter((x) => /SECRET/.test(x)).length === 2, JSON.stringify([tb2 && tb2.bbox, hid2]));

  // 5-3 1 行だけの表題欄（見出し | 値 | 見出し | 値 …）: 最後の値の欄まで入れる。図枠の下辺に沿って左へは広げない
  const tbl3 = [
    line(1800, 100, 4200, 100), line(1800, 0, 1800, 100), line(2200, 0, 2200, 100), line(2600, 0, 2600, 100), line(3000, 0, 3000, 100), line(3400, 0, 3400, 100), line(3800, 0, 3800, 100),
    text(1820, 30, "図番"), text(2220, 30, "DWG-SECRET-9"), text(2620, 30, "尺度"), text(3020, 30, "1:20"), text(3420, 30, "承認"), text(3820, 30, "SECRET太郎")
  ];
  const ents3 = [...frame(), ...tbl3, ...views()];
  const tb3 = G.detectTitleBlockRegion(ents3);
  const hid3 = tb3 ? ents3.filter((e) => e.rawType === "TEXT" && G.isEntityInsideRegion(e, tb3.bbox)).map((e) => e.text.value) : [];
  ok("表題欄: 1 行だけの表題欄で、最後の値の欄（氏名）まで範囲に入れる。左へは広げない", Boolean(tb3) && tb3.bbox.minX === 1800 && tb3.bbox.maxX === 4200 && hid3.includes("SECRET太郎") && hid3.length === 6, JSON.stringify([tb3 && tb3.bbox, hid3]));

  // 5-4 枚数の「1/3」を尺度として読まない。「尺度 1/50」「S=1/50」は読む
  const sc = (texts) => { const e = [...frame(), ...rect(3000, 0, 1200, 400), line(3000, 200, 4200, 200), ...texts, ...views()]; const t = G.detectTitleBlockRegion(e); return t ? t.scaleText : null; };
  const base4 = [text(3020, 330, "図番"), text(3620, 330, "承認"), text(3020, 130, "尺度")];
  ok("尺度: 「1/3」だけの文字は、枚数かもしれないので尺度として伝えない", sc([...base4, text(3300, 130, "A3"), text(3620, 130, "1/3")]) === "", String(sc([...base4, text(3300, 130, "A3"), text(3620, 130, "1/3")])));
  ok("尺度: 「S=1/50」は 1:50 と読む", sc([...base4, text(3300, 130, "S=1/50")]) === "1:50");
  ok("尺度: 「尺度 1/20」（見出しと同じ文字の中）は 1:20 と読む", sc([text(3020, 330, "図番"), text(3620, 330, "承認"), text(3020, 130, "尺度 1/20")]) === "1:20");
  ok("尺度: 2 通りあるときは伝えない", sc([...base4, text(3300, 130, "1:50"), text(3620, 130, "1:20")]) === "");

  // 5-5 仕様の表・部品表・図名の「SCALE 1:20」を表題欄と取り違えない（強い見出し語が 2 種類そろわない）
  const spec = [...rect(3000, 0, 1200, 400), line(3000, 200, 4200, 200), text(3020, 330, "名称 貯槽"), text(3020, 230, "型式 T-1"), text(3020, 130, "設計圧力 0.5MPa"), text(3020, 30, "SCALE 1:20")];
  ok("表題欄ではない: 名称・型式・設計圧力・SCALE だけの仕様の表は外さない", G.detectTitleBlockRegion([...frame(), ...spec, ...views()]) === null);
  const parts = [...rect(3000, 0, 1200, 100), line(3400, 0, 3400, 100), line(3800, 0, 3800, 100), text(3020, 30, "名称"), text(3420, 30, "型式"), text(3820, 30, "図番")];
  ok("表題欄ではない: 部品表の見出し（名称・型式・図番）は外さない", G.detectTitleBlockRegion([...frame(), ...parts, ...views()]) === null);
  ok("表題欄ではない: UPDATE・設計温度 などの語を見出しに数えない", G.detectTitleBlockRegion([...frame(), ...rect(3000, 0, 1200, 400), text(3020, 330, "UPDATE"), text(3020, 230, "設計温度"), text(3020, 130, "図番"), text(3020, 30, "名称"), ...views()]) === null);

  // 5-5b 英語の表題欄（DWG NO・CUSTOMER・DRAWN・DATE。尺度・承認の欄が無い）: 見出しの語 4 種類・うち強い語 1 種類で見つける
  const en = [...rect(3000, 0, 1200, 300), line(3000, 100, 4200, 100), line(3000, 200, 4200, 200), line(3400, 0, 3400, 300),
    text(3020, 230, "CUSTOMER"), text(3420, 230, "SECRET-CORP"), text(3020, 130, "DWG NO"), text(3420, 130, "X-SECRET-001"), text(3020, 30, "DRAWN"), text(3420, 30, "TANAKA-SECRET"), text(3800, 30, "DATE")];
  const entsEn = [...frame(), ...en, ...views()];
  const tbEn = G.detectTitleBlockRegion(entsEn);
  const hidEn = tbEn ? entsEn.filter((e) => e.rawType === "TEXT" && G.isEntityInsideRegion(e, tbEn.bbox)).map((e) => e.text.value) : [];
  ok("表題欄: 英語の見出し（DWG NO・CUSTOMER・DRAWN・DATE）の表題欄を、値の欄ごと見つける", Boolean(tbEn) && hidEn.filter((x) => /SECRET/.test(x)).length === 3 && tbEn.bbox.minX === 3000 && tbEn.bbox.maxX === 4200, JSON.stringify([tbEn && tbEn.bbox, hidEn]));

  // 5-6 見出し語の文字が 1 万個あっても、すぐに終わる
  const many = []; for (let i = 0; i < 10000; i++) many.push(text((i % 100) * 40, Math.floor(i / 100) * 29, ["図番", "尺度", "承認", "名称"][i % 4]));
  const t0 = Date.now(); G.detectTitleBlockRegion([...frame(), ...many]); const ms = Date.now() - t0;
  ok("表題欄: 見出し語の文字が 1 万個あっても 1.5 秒以内に終わる", ms < 1500, ms + "ms");

  // 5-7 二重の図枠: 外側の枠も内側の枠も「図枠」とみなし、どちらにも番号を付けない
  const dbl = [...rect(-100, -100, 4400, 3170), ...frame(), ...titleBlock().filter((e) => e.rawType !== "TEXT"), ...views(), text(100, 100, "注記 1"), text(100, 200, "注記 2")];
  const st = G.detectV6Structure(dbl, 0.05, true, {});
  ok("図枠: 二重の図枠は 2 つとも番号を付けない（外側の枠が L1 にならない）", st.frames.length === 2 && st.loops[0].widthRaw === 500 && !st.loops.some((l) => l.widthRaw > 4000), JSON.stringify([st.frames.length, st.loops.map((l) => [l.id, l.widthRaw, l.heightRaw])]));
}

// ===== 6. 詳細図・拡大図を囲む枠と、表の見分け（V8.13） =====
{
  const arc = (cx, cy, r, a0, a1) => ({ entityId: "e" + (++seq), rawType: "ARC", layer: "0", geometry: { center: { x: cx, y: cy }, radius: r, startAngleDeg: a0, endAngleDeg: a1 } });
  // 幅 1000 × 高さ 600 の四角に、文字 10 個
  const boxTexts = (x, y) => Array.from({ length: 10 }, (_, i) => text(x + 30 + (i % 2) * 500, y + 40 + Math.floor(i / 2) * 110, ["SUS304", "t=3", "M12", "4 箇所", "溶接", "仕上げ", "扉", "ちょうつがい", "パッキン", "取手"][i], 30));
  const grid = (x, y) => [line(x + 500, y, x + 500, y + 600), ...[110, 220, 330, 440, 550].map((d) => line(x, y + d, x + 1000, y + d))];
  const other = () => [...rect(0, 2000, 3000, 1500), circle(1500, 2700, 200)]; // 本体の図（表・枠より大きい）
  const find = (st, w) => ({ loop: st.loops.find((l) => l.widthRaw === w), table: st.tables.find((t) => t.widthRaw === w) });

  // 6-1 罫線（端から端までの線）がそろった四角は、これまでどおり表
  let st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0)], 0.05, true, {});
  let r = find(st, 1000);
  ok("見分け: 罫線のそろった四角（文字 10 個）は表として読む", Boolean(r.table) && !r.loop, JSON.stringify([st.loops.map((l) => [l.id, l.widthRaw]), st.tables.length]));

  // 6-2 同じ罫線があっても、中に斜めの線が 4 本以上あれば、詳細図の枠（輪郭のまま・viewFrame の印・「表かもしれない」は付けない）
  const diag = (x, y) => [line(x + 100, y + 100, x + 300, y + 250), line(x + 300, y + 250, x + 450, y + 120), line(x + 600, y + 100, x + 800, y + 300), line(x + 800, y + 300, x + 900, y + 150)];
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...diag(0, 0)], 0.05, true, {});
  r = find(st, 1000);
  ok("見分け: 中に斜めの線が 4 本ある四角は、表にしない（詳細図の枠として輪郭に残す）", !r.table && Boolean(r.loop) && r.loop.viewFrame === true && r.loop.tableCandidate === false, JSON.stringify(r.loop && [r.loop.id, r.loop.viewFrame, r.loop.tableCandidate]));
  // 斜めの線が 3 本までなら表のまま（表の中の引出線・斜線 1〜2 本で取り違えない）
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...diag(0, 0).slice(0, 3)], 0.05, true, {});
  ok("見分け: 斜めの線が 3 本までなら、表のまま", Boolean(find(st, 1000).table));
  // ごく短い斜めの線（矢印の先など。短辺の 5% 未満）は数えない
  const tiny = Array.from({ length: 12 }, (_, i) => line(50 + i * 70, 50, 60 + i * 70, 62));
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...tiny], 0.05, true, {});
  ok("見分け: ごく短い斜めの線（矢印の先など）が多くても、表のまま", Boolean(find(st, 1000).table));

  // 表の中の「同じ形の繰り返し」（空欄の斜線・改訂の △）は、図の線に数えない（別の視点の見直しで見つかった取り違え）
  const slashes = [0, 110, 220, 330, 440].map((d) => line(500, d, 1000, d + 110)); // 右の列の空欄 5 つに斜線
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...slashes], 0.05, true, {});
  ok("見分け: 空欄の斜線（同じ形が 5 本）がある表は、表のまま", Boolean(find(st, 1000).table));
  const tri = (x, y) => [line(x, y, x + 60, y), line(x, y, x + 30, y + 52), line(x + 30, y + 52, x + 60, y)];
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...tri(400, 20), ...tri(400, 130), ...tri(400, 240)], 0.05, true, {});
  ok("見分け: 改訂の △ が 3 個（斜めの線 6 本・同じ形）ある表は、表のまま", Boolean(find(st, 1000).table));
  // 細長い表（2000×140）の中の、小さな斜めの線（長さ 12）は数えない
  {
    const thinTexts = Array.from({ length: 10 }, (_, i) => text(20 + i * 200, 30 + (i % 2) * 70, "A" + i, 25));
    const thinGrid = [line(0, 70, 2000, 70), ...[200, 400, 600, 800, 1000, 1200, 1400, 1600, 1800].map((x) => line(x, 0, x, 140))];
    const small4 = [line(150, 20, 160, 27), line(550, 90, 558, 99), line(950, 20, 961, 25), line(1350, 90, 1356, 100)];
    const st2 = G.detectV6Structure([...other(), ...rect(0, 0, 2000, 140), ...thinGrid, ...thinTexts, ...small4], 0.05, true, {});
    ok("見分け: 細長い表の中の、小さな斜めの線 4 本は数えない（表のまま）", Boolean(st2.tables.find((t) => t.widthRaw === 2000)), JSON.stringify([st2.tables.length, st2.loops.map((l) => [l.id, l.widthRaw, l.viewFrame])]));
  }

  // 6-3 円弧: 中心が枠の外でも、描かれている部分が枠の中なら数える（扉の開き角など）
  const arcs = [arc(500, -700, 900, 80, 100), arc(500, -700, 1000, 80, 100), arc(500, -700, 1100, 80, 100), arc(500, -700, 1200, 82, 98)];
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...arcs], 0.05, true, {});
  r = find(st, 1000);
  ok("見分け: 中心が枠の外にある円弧 4 本（描かれた部分は枠の中）でも、詳細図の枠とみなす", !r.table && Boolean(r.loop) && r.loop.viewFrame === true, JSON.stringify([Boolean(r.table), r.loop && r.loop.viewFrame]));
  // 枠の外にある斜めの線・円弧は数えない
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...diag(1500, 0)], 0.05, true, {});
  ok("見分け: 枠の外にある斜めの線は数えない（表のまま）", Boolean(find(st, 1000).table));

  // 6-4 罫線が縦横 1 本ずつあっても、内側の線の大半が短い線（図の線）なら、詳細図の枠
  const shortLines = [];
  for (let i = 0; i < 12; i++) { shortLines.push(line(80 + i * 70, 60 + (i % 5) * 90, 80 + i * 70 + 240, 60 + (i % 5) * 90)); shortLines.push(line(70 + i * 75, 100 + (i % 3) * 120, 70 + i * 75, 100 + (i % 3) * 120 + 200)); }
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), line(500, 0, 500, 600), line(0, 300, 1000, 300), ...boxTexts(0, 0), ...shortLines], 0.05, true, {});
  r = find(st, 1000);
  ok("見分け: 水平・垂直の線だけでも、短い線が大半なら表にしない（罫線の割合が 3 割未満）", !r.table && Boolean(r.loop) && r.loop.viewFrame === true, JSON.stringify([Boolean(r.table), r.loop && r.loop.viewFrame]));

  // 6-5 見出し語（No. / 名称 / 材質 …）がある四角は、斜めの線があっても表（これまでどおり）
  const kw = [text(30, 560, "No.", 30), text(300, 560, "名称", 30), text(600, 560, "材質", 30)];
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...grid(0, 0), ...boxTexts(0, 0), ...kw, ...diag(0, 0)], 0.05, true, {});
  ok("見分け: 表の見出し語がある四角は、斜めの線があっても表として読む", Boolean(find(st, 1000).table));

  // 6-6 罫線の無い、文字の多い四角は、これまでどおり輪郭（「表かもしれない」の印。viewFrame ではない）
  st = G.detectV6Structure([...other(), ...rect(0, 0, 1000, 600), ...boxTexts(0, 0)], 0.05, true, {});
  r = find(st, 1000);
  ok("見分け: 罫線の無い、文字の多い四角は、輪郭のまま「表かもしれない」と示す（これまでどおり）", !r.table && Boolean(r.loop) && r.loop.tableCandidate === true && !r.loop.viewFrame, JSON.stringify(r.loop && [r.loop.tableCandidate, r.loop.viewFrame]));
}

console.log(ng === 0 ? "ALL PASS" : `NG ${ng} 件`);
process.exit(ng === 0 ? 0 : 1);
