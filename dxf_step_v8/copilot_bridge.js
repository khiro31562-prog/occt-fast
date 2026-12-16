// copilot_bridge.js — V8 AI全体3Dレシピ連携（Copilot / Claude共通）＆ クリーンID付PNG生成
// 外部API通信ゼロ・すべてローカルブラウザ内で完結。

import { extractPrimitivesFromEntity, traceSegmentsOnCanvas } from "./geometry_utils.js";

export const V8_PROMPT_MARKER = "__V8_DXF_PROMPT_MARKER__";
export const V8_MAX_LOOPS = 25;
export const V8_MAX_NOZZLES = 45;
export const V8_MAX_TEXTS = 180;

export const LOOP_PALETTE = [
  "#16a34a", "#2563eb", "#9333ea", "#0891b2", "#d97706",
  "#e11d48", "#4f46e5", "#65a30d", "#0d9488", "#c026d3"
];

/**
 * V8 AI全体3Dレシピ作成用 超軽量図面パック＋厳格プロンプト生成
 * - 非表示レイヤー（図枠・表題欄・客先名など）は一切含めない
 * - 各ノズルの相対座標 (L1左下基準の relXRaw, relYRaw) と円弧構成マンホールも含めてAIへ提供
 */
/**
 * 検証済み規格マスターの登録キー一覧を、プロンプト用に短くまとめる。
 * 例: "JIS 10K (FF/RF): 10A, 15A, ..., 600A"（規格・呼び圧力ごとに1行。面の種類で呼び径が違う場合は面ごとに分ける）
 */
export function summarizeFlangeMasterKeys(flangeMaster) {
  const groups = new Map(); // "JIS 10K" -> Map(facing -> [sizes])
  for (const m of flangeMaster || []) {
    if (m.verifiedStatus !== "VERIFIED") continue;
    const g = `${m.standard} ${m.rating}`;
    if (!groups.has(g)) groups.set(g, new Map());
    const byFacing = groups.get(g);
    if (!byFacing.has(m.facing)) byFacing.set(m.facing, []);
    byFacing.get(m.facing).push(m.nominalSize);
  }
  const lines = [];
  for (const [g, byFacing] of groups) {
    const bySizes = new Map(); // sizes文字列 -> [facing]
    for (const [facing, sizes] of byFacing) {
      const key = sizes.join(", ");
      if (!bySizes.has(key)) bySizes.set(key, []);
      bySizes.get(key).push(facing);
    }
    for (const [sizes, facings] of bySizes) lines.push(`${g} (${facings.join("/")}): ${sizes}`);
  }
  return lines;
}

export function buildV8PromptPackage({
  v6Struct,
  visibleTexts,
  flangeMaster,
  maxLoops = V8_MAX_LOOPS,
  maxNozzles = V8_MAX_NOZZLES,
  maxTexts = V8_MAX_TEXTS
}) {
  const r2 = (n) => (Number.isFinite(n) ? Number(n.toFixed(2)) : null);
  const planRef = (v6Struct?.loops || [])[0] || null;
  const ox = planRef ? planRef.bbox.minX : 0;
  const oy = planRef ? planRef.bbox.minY : 0;

  const loopsSummary = (v6Struct?.loops || []).slice(0, maxLoops).map((l) => ({
    id: l.id,
    wRaw: r2(l.widthRaw),
    hRaw: r2(l.heightRaw),
    minX: r2(l.bbox.minX),
    minY: r2(l.bbox.minY),
    cx: r2(l.center.x),
    cy: r2(l.center.y),
    segs: l.segmentCount,
    innerNozzles: l.insideCircleCount || 0,
    innerFlanges: l.insideFlangeCount || 0
  }));

  const nozzlesSummary = (v6Struct?.nozzles || []).slice(0, maxNozzles).map((n) => ({
    id: n.id,
    cx: r2(n.center.x),
    cy: r2(n.center.y),
    relXFromL1: r2(n.center.x - ox),
    relYFromL1: r2(n.center.y - oy),
    diaRaw: r2(n.diameterRaw),
    boltHoles: n.boltHoleCount,
    isArcComposed: Boolean(n.isArcComposed),
    nearbyLabels: n.nearbyLabels || []
  }));

  const tablesSummary = (v6Struct?.tables || []).map((t) => ({
    id: t.id,
    rows: (t.parsedTable?.rows || []).map((r) => r.cells.map((c) => c.text))
  }));

  const tableRects = (v6Struct?.tables || []).map((t) => t.bbox);
  const outsideTexts = (visibleTexts || []).filter((t) => {
    const p = t.geometry?.position;
    if (!p) return false;
    return !tableRects.some((b) => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY);
  });

  // 文字が上限を超える場合は「黙って先頭から切る」のではなく、縮尺・寸法の根拠になりやすいものを優先して残す。
  //   優先度: 数字を含む（寸法・高さ・径など） > 平面図本体(L1)の近く > その他。採用後はDXF内の出現順へ戻す。
  const cleanedTexts = outsideTexts
    .map((t, order) => ({ order, text: String(t.text.value || "").replace(/\\P/g, " ").trim(), x: t.geometry.position.x, y: t.geometry.position.y }))
    .filter((x) => x.text !== "");
  let pickedTexts = cleanedTexts;
  if (cleanedTexts.length > maxTexts) {
    const pb = planRef ? planRef.bbox : null;
    const padX = pb ? (pb.maxX - pb.minX) * 0.35 : 0, padY = pb ? (pb.maxY - pb.minY) * 0.35 : 0;
    const score = (x) => {
      let sc = 0;
      if (/[0-9０-９]/.test(x.text)) sc += 2;
      if (pb && x.x >= pb.minX - padX && x.x <= pb.maxX + padX && x.y >= pb.minY - padY && x.y <= pb.maxY + padY) sc += 1;
      return sc;
    };
    pickedTexts = cleanedTexts
      .map((x) => ({ ...x, sc: score(x) }))
      .sort((a, b) => (b.sc - a.sc) || (a.order - b.order))
      .slice(0, maxTexts)
      .sort((a, b) => a.order - b.order);
  }
  const textsSummary = pickedTexts.map((x) => ({ text: x.text, x: r2(x.x), y: r2(x.y) }));

  // 上限超過で送らなかった件数（AIにも画面にも明示する）
  const totalLoops = (v6Struct?.loops || []).length;
  const totalNozzles = (v6Struct?.nozzles || []).length;
  const truncation = {
    loops: { sent: loopsSummary.length, total: totalLoops },
    nozzles: { sent: nozzlesSummary.length, total: totalNozzles },
    texts: { sent: textsSummary.length, total: cleanedTexts.length }
  };
  const truncatedKinds = [];
  if (totalLoops > loopsSummary.length) truncatedKinds.push(`閉ループ ${loopsSummary.length}/${totalLoops}件`);
  if (totalNozzles > nozzlesSummary.length) truncatedKinds.push(`ノズル・円群 ${nozzlesSummary.length}/${totalNozzles}件`);
  if (cleanedTexts.length > textsSummary.length) truncatedKinds.push(`図面文字 ${textsSummary.length}/${cleanedTexts.length}件`);

  const masterKeys = summarizeFlangeMasterKeys(flangeMaster);

  const payload = {
    meta: {
      note: "表示中レイヤーのみ抽出（図枠・表題欄は除外済）。各L#/N#の厳密頂点・中心座標はローカルツール側がDXFから保持済。",
      ...(truncatedKinds.length > 0
        ? { truncated: `件数上限のため一部のみ送信: ${truncatedKinds.join(" / ")}。送信されていない要素がある前提で、根拠が足りない項目は unknowns に記載すること。` }
        : {})
    },
    bodyLoops: loopsSummary,
    nozzleGroups: nozzlesSummary,
    tables: tablesSummary,
    drawingTexts: textsSummary,
    availableFlangeMasterKeys: masterKeys
  };

  const promptText = [
    `<!-- ${V8_PROMPT_MARKER} -->`,
    "あなたはプラント・タンク設備の2D図面から3Dモデル構成を設計するエンジニアリングAIです。",
    "添付の「ID番号付き2D図面画像（PNG）」と下記の「DXF抽出サマリJSON」を照合し、タンク全体（本体・脚部・溢れ防止槽・マンホール・全フランジ・ねじ込みノズル等）を1回で3D構築するための「V8 3DレシピJSON」を出力してください。",
    "",
    "【重要前提】",
    "- 各閉ループ (L1, L2...) の正確な頂点座標と、各ノズル円群 (N1, N2...) の正確な中心座標は、ローカルツール側がDXF生データからすでに完全保持しています。",
    "- したがって『頂点座標が未確定』として停止せず、IDと高さ・取付位置・規格タグを紐付けた完全なレシピJSONを出力してください。",
    "- 座標原点は originLoopId (通常 L1) の左下 (minX, minY) を (X=0, Y=0)、床面を Z=0 とする mm 座標系です。",
    "",
    "【厳守ルール（安全原則）】",
    "1. 縮尺 scale は必ず「外周実寸 ÷ 対象ループの wRaw（および hRaw の交差確認）」の根拠を scaleBasis に明記すること（部分ピッチ寸法と誤認しないこと）。",
    "2. フランジの詳細寸法（OD・PCD・ボルト穴等）は絶対に暗記で書かないこと。flanges 配列に standard / rating / nominalSize / facing / hasBlindFlange と nozzleId (N#等) だけを指定すれば、ローカルツールが検証済み規格マスターから厳密生成します。",
    "2-1. standard / rating / nominalSize / facing は availableFlangeMasterKeys にある表記（例: \"JIS\" / \"10K\" / \"100A\" / \"FF\"、\"JPI\" / \"150#\" / \"4B\" / \"RF\"）に合わせること。図面の規格・呼び径が一覧に無い場合は、近い規格・近い呼び径に置き換えず、図面の記載どおりに書いて unknowns に「規格マスター未登録」と記載すること。",
    "3. 図面に明記されていない数値（例：フランジ突出長など）を便宜上設定する場合は、必ず該当パーツに \"isAssumed\": true を付け、assumptions 配列に「仮定モデルとして設定した理由」を明記すること。",
    "4. 脚部（例：H=100）が正面図・側面図・仕様表にある場合は、脚部を Z=0..100 の BOX として配置し、タンク本体を zStartMm=100, heightMm=925（天板 Z=1025）のように積み上げ整合させること。",
    "5. 返答の最後に必ず ```json ... ``` コードブロックで schema:\"v8_recipe\" のJSONを1つだけ出力してください。",
    "",
    "【出力JSONスキーマ】",
    "```json",
    "{",
    '  "schema": "v8_recipe",',
    '  "unit": "mm",',
    '  "scale": 15.0,',
    '  "scaleBasis": "仕様表・外周寸法 3,360 ÷ L1.wRaw(224.0) = 15.0 (奥行 1,400 ÷ 93.33 = 15.0 一致)",',
    '  "originLoopId": "L1",',
    '  "bodies": [',
    "    {",
    '      "name": "タンク躯体本体",',
    '      "kind": "EXTRUDE_LOOP",',
    '      "sourceId": "L1",',
    '      "zStartMm": 100,',
    '      "heightMm": 925,',
    '      "color": "#e8dcb5",',
    '      "isAssumed": false,',
    '      "reason": "平面図外周L1を仕様表の躯体高さ925mmで押し出し（脚部100mmの上）"',
    "    },",
    "    {",
    '      "name": "脚部(左)",',
    '      "kind": "BOX",',
    '      "xMm": 540, "yMm": 140, "zMm": 0,',
    '      "widthMm": 190, "depthMm": 1120, "heightMm": 100,',
    '      "color": "#a8a29e",',
    '      "isAssumed": false,',
    '      "reason": "正面図・側面図の脚部寸法 190×1120×H100"',
    "    },",
    "    {",
    '      "name": "No.5 溢れ防止槽",',
    '      "kind": "CYLINDER",',
    '      "nozzleId": "N7",',
    '      "zStartMm": 1025,',
    '      "diameterMm": 355,',
    '      "heightMm": 300,',
    '      "wallThicknessMm": 4.5,',
    '      "axisDir": "+Z",',
    '      "color": "#93c5fd",',
    '      "isAssumed": false,',
    '      "reason": "表T1 No.5 φ355 H=300、N7位置へ配置"',
    "    }",
    "  ],",
    '  "flanges": [',
    "    {",
    '      "tagNo": "1",',
    '      "name": "液面計口",',
    '      "nozzleId": "N2",',
    '      "standard": "JIS",',
    '      "rating": "5K",',
    '      "nominalSize": "100A",',
    '      "facing": "FF",',
    '      "hasBlindFlange": false,',
    '      "axisDir": "+Z",',
    '      "zBaseMm": 1025,',
    '      "projectionLengthMm": 150,',
    '      "isAssumed": true,',
    '      "reason": "表T1 No.1 と ①近傍 N2 を紐付（突出長150mmは図面未記載のため仮定モデル）"',
    "    }",
    "  ],",
    '  "assumptions": ["フランジ突出長150mmは図面未記載のため仮定モデルとして設定"],',
    '  "unknowns": ["図面から読み取れなかった項目があれば記載"]',
    "}",
    "```",
    "",
    "【DXF抽出サマリJSON】",
    "```json",
    JSON.stringify(payload),
    "```"
  ].join("\n");

  return {
    promptText,
    truncation,
    truncatedKinds,
    charCount: promptText.length,
    summaryCounts: {
      loops: loopsSummary.length,
      nozzles: nozzlesSummary.length,
      tables: tablesSummary.length,
      texts: textsSummary.length
    }
  };
}

/**
 * 日本語箇条書き回答（JSON無しの場合）からのフォールバック抽出
 */
function parseJapaneseFallback(rawText) {
  const scaleM = rawText.match(/(?:縮尺|スケール|scale)\s*[：:=]\s*([0-9]+(?:\.[0-9]+)?)/i);
  const basisM = rawText.match(/根拠\s*[：:=]\s*([^\n]+)/);
  const loopM =
    rawText.match(/(?:平面図|外周|適用範囲|輪郭|対象)[^\n]{0,20}(?<![A-Za-z0-9])(L\d+)(?![A-Za-z0-9])/i) ||
    rawText.match(/(?<![A-Za-z0-9])(L\d+)(?![A-Za-z0-9])/i);
  const heightM = rawText.match(
    /(?:躯体高さ|本体高さ|タンク高さ|押し出し長さ|全高|高さ)\s*[：:=]\s*([0-9,]+(?:\.[0-9]+)?)\s*(mm|cm|m|inch)?/i
  );

  const scaleVal = scaleM ? parseFloat(scaleM[1]) : null;
  const refLoopId = loopM ? loopM[1].toUpperCase() : "";
  const heightUnit = heightM && heightM[2] ? heightM[2].toLowerCase() : "mm";
  const heightFactor = heightUnit === "m" ? 1000 : (heightUnit === "cm" ? 10 : (heightUnit === "inch" ? 25.4 : 1));
  const bodyHeight = heightM ? parseFloat(heightM[1].replace(/,/g, "")) * heightFactor : null;
  if (!scaleVal && !bodyHeight) return null;

  const bodies = [];
  if (refLoopId && bodyHeight > 0) {
    bodies.push({
      id: "BODY_JP_1",
      enabled: true,
      name: "タンク本体（日本語回答から抽出）",
      kind: "EXTRUDE_LOOP",
      sourceId: refLoopId,
      zStartMm: 0,
      heightMm: bodyHeight,
      color: "#e8dcb5",
      isAssumed: true,
      reason: "Copilotの日本語回答から自動抽出（仮定モデル・要確認）"
    });
  }

  return {
    parseMode: "JAPANESE_TEXT",
    unit: "mm",
    scale: scaleVal,
    scaleBasis: basisM ? basisM[1].trim() : "日本語回答より抽出",
    originLoopId: refLoopId,
    bodies,
    flanges: [],
    assumptions: ["JSONコードブロックが無かったため日本語テキストから簡易抽出しました（仮定モデル）"],
    unknowns: []
  };
}

/** null / undefined / 空文字 / 非数 を null として扱う数値化（Number(null)===0 の罠を避ける） */
function numOrNull(v) {
  if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function pickEnum(v, allowed, defVal) {
  const up = String(v ?? "").trim().toUpperCase();
  return allowed.includes(up) ? up : defVal;
}

/**
 * AI（Copilot / Claude）の回答テキストから V8 3Dレシピを安全に抽出・正規化する
 * 【安全原則】AIが省略した値をツール側で補った場合は、その部品を必ず isAssumed=true（仮定モデル）にし、
 *            補った内容を reason / assumptions に明記する（黙って「確定」扱いにしない）。
 */
export function parseV8RecipeText(rawText) {
  if (!rawText || !rawText.trim()) {
    return { ok: false, error: "AIの回答テキストが空です。" };
  }
  if (rawText.includes(V8_PROMPT_MARKER) || rawText.includes("【DXF抽出サマリJSON】")) {
    return { ok: false, error: "ツール自身が生成したプロンプト文です。AIの回答をコピーしてください。" };
  }

  const candidates = [];
  const codeBlockRe = /```(?:json)?\s*([\s\S]*?)```/gi;
  let m;
  while ((m = codeBlockRe.exec(rawText)) !== null) {
    candidates.push(m[1].trim());
  }
  candidates.reverse();

  const fb = rawText.indexOf("{");
  const lb = rawText.lastIndexOf("}");
  if (fb >= 0 && lb > fb) candidates.push(rawText.slice(fb, lb + 1));

  let parsed = null;
  for (const cand of candidates) {
    try {
      const obj = JSON.parse(cand);
      if (obj && typeof obj === "object" && !Array.isArray(obj)) {
        parsed = obj;
        break;
      }
    } catch (_) {}
  }

  if (!parsed) {
    const jp = parseJapaneseFallback(rawText);
    if (jp) return { ok: true, recipe: jp };
    return { ok: false, error: "有効なJSONレシピが見つかりませんでした。AI回答の ```json ... ``` を含めてコピーしてください。" };
  }

  const unit = ["mm", "cm", "m", "inch"].includes(String(parsed.unit || "")) ? String(parsed.unit) : "mm";
  const scale = Number(parsed.scale ?? parsed.scaleProposal?.scale) > 0
    ? Number(parsed.scale ?? parsed.scaleProposal?.scale)
    : null;
  const scaleBasis = String(parsed.scaleBasis || parsed.scaleProposal?.basis || "AI回答記載なし");
  const originLoopId = String(parsed.originLoopId || parsed.scaleProposal?.refLoopId || "").trim().toUpperCase();

  // Support both V8 `bodies` and legacy V6 `parts`
  const rawBodies = Array.isArray(parsed.bodies) ? parsed.bodies : (Array.isArray(parsed.parts) ? parsed.parts : []);
  const autoAssumptions = [];
  const bodies = rawBodies.map((b, idx) => {
    const rawKind = String(b.kind || b.featureType || "EXTRUDE_LOOP").toUpperCase();
    let kind = "EXTRUDE_LOOP";
    if (rawKind === "BOX") kind = "BOX";
    else if (rawKind === "CYLINDER" || rawKind === "SIMPLE_NOZZLE") kind = "CYLINDER";

    const name = String(b.name || `Body_${idx + 1}`);
    const filled = []; // ツール側で補った項目
    let zStartMm = numOrNull(b.zStartMm ?? b.zMm ?? b.startPos);
    if (zStartMm === null) { zStartMm = 0; filled.push("Z開始=0"); }
    const xMm = numOrNull(b.xMm);
    const yMm = numOrNull(b.yMm);
    if (kind === "BOX" && (xMm === null || yMm === null)) filled.push("X/Y位置=0");
    if (filled.length > 0) autoAssumptions.push(`${name}: AI回答に無い値をツールが補完（${filled.join("、")}）→ 仮定モデル`);

    return {
      id: `BODY_${idx + 1}`,
      enabled: true,
      name,
      kind,
      sourceId: String(b.sourceId || "").trim().toUpperCase(),
      nozzleId: String(b.nozzleId || b.circleId || "").trim().toUpperCase(),
      workPlane: pickEnum(b.workPlane, ["XY", "XZ", "YZ"], "XY"),
      booleanOp: pickEnum(b.booleanOp, ["ADD_SEPARATE", "ADD_FUSE", "CUT"], "ADD_SEPARATE"),
      xMm,
      yMm,
      zStartMm,
      widthMm: numOrNull(b.widthMm),
      depthMm: numOrNull(b.depthMm),
      diameterMm: numOrNull(b.diameterMm),
      wallThicknessMm: numOrNull(b.wallThicknessMm) ?? 0,
      heightMm: numOrNull(b.heightMm ?? b.lengthMm ?? b.length),
      axisDir: ["+Z", "-Z", "+X", "-X", "+Y", "-Y"].includes(String(b.axisDir || "+Z")) ? String(b.axisDir || "+Z") : "+Z",
      color: typeof b.color === "string" && /^#[0-9a-fA-F]{6}$/.test(b.color) ? b.color : (kind === "BOX" ? "#a8a29e" : (kind === "CYLINDER" ? "#93c5fd" : "#e8dcb5")),
      isAssumed: Boolean(b.isAssumed) || filled.length > 0,
      reason: String(b.reason || "") + (filled.length > 0 ? ` 【ツール補完: ${filled.join("、")}】` : "")
    };
  });

  // Support both V8 `flanges` and legacy V6 `interfaceProposals`
  const rawFlanges = Array.isArray(parsed.flanges) ? parsed.flanges : (Array.isArray(parsed.interfaceProposals) ? parsed.interfaceProposals : []);
  const flanges = rawFlanges.map((f, idx) => {
    const tagNo = String(f.tagNo ?? idx + 1);
    const name = String(f.name || `Nozzle_${idx + 1}`);
    const filled = [];
    let facing = String(f.facing || "").trim().toUpperCase();
    if (!facing) { facing = "FF"; filled.push("座面=FF"); }
    let zBaseMm = numOrNull(f.zBaseMm);
    if (zBaseMm === null) { zBaseMm = 0; filled.push("取付Z=0"); }
    let projectionLengthMm = numOrNull(f.projectionLengthMm);
    if (!(projectionLengthMm > 0)) { projectionLengthMm = 150; filled.push("突出長=150mm"); }
    if (filled.length > 0) autoAssumptions.push(`No.${tagNo} ${name}: AI回答に無い値をツールが補完（${filled.join("、")}）→ 仮定モデル`);

    return {
      id: `FLG_${idx + 1}`,
      enabled: true,
      tagNo,
      name,
      nozzleId: String(f.nozzleId || f.circleId || "").trim().toUpperCase(),
      xMm: numOrNull(f.xMm),
      yMm: numOrNull(f.yMm),
      standard: String(f.standard || "").trim().toUpperCase(),
      rating: String(f.rating || "").trim().toUpperCase(),
      nominalSize: String(f.nominalSize || "").trim().toUpperCase(),
      facing,
      hasBlindFlange: Boolean(f.hasBlindFlange),
      axisDir: ["+Z", "-Z", "+X", "-X", "+Y", "-Y"].includes(String(f.axisDir || "+Z")) ? String(f.axisDir || "+Z") : "+Z",
      zBaseMm,
      projectionLengthMm,
      isAssumed: Boolean(f.isAssumed) || filled.length > 0,
      reason: String(f.reason || "") + (filled.length > 0 ? ` 【ツール補完: ${filled.join("、")}】` : "")
    };
  });

  return {
    ok: true,
    recipe: {
      parseMode: "JSON",
      unit,
      scale,
      scaleBasis,
      originLoopId,
      bodies,
      flanges,
      assumptions: (Array.isArray(parsed.assumptions) ? parsed.assumptions.map(String) : []).concat(autoAssumptions),
      unknowns: Array.isArray(parsed.unknowns) ? parsed.unknowns.map(String) : []
    }
  };
}

/**
 * V8 クリーンID番号付き高解像度2D PNG生成（円弧構成マンホール等も N# 表示）
 */
export async function renderAnnotatedPngBlob({
  visibleEntities,
  v6Struct,
  bbox,
  lightBg = true,
  widthPx = 2400
}) {
  if (!bbox || !(bbox.width > 0) || !(bbox.height > 0)) {
    throw new Error("描画対象の図面範囲が空です。");
  }

  const padWorld = Math.max(bbox.width, bbox.height) * 0.04;
  const minX = bbox.minX - padWorld;
  const maxX = bbox.maxX + padWorld;
  const minY = bbox.minY - padWorld;
  const maxY = bbox.maxY + padWorld;
  const worldW = maxX - minX;
  const worldH = maxY - minY;

  const scale = widthPx / worldW;
  const heightPx = Math.max(600, Math.min(3600, Math.round(worldH * scale)));
  const finalScale = Math.min(widthPx / worldW, heightPx / worldH);
  const offX = (widthPx - worldW * finalScale) / 2;
  const offY = (heightPx - worldH * finalScale) / 2;

  const toCanvas = (x, y) => [offX + (x - minX) * finalScale, offY + (maxY - y) * finalScale];
  const inView = (x, y) => x >= minX && x <= maxX && y >= minY && y <= maxY;

  const canvas = document.createElement("canvas");
  canvas.width = widthPx;
  canvas.height = heightPx;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = lightBg ? "#ffffff" : "#0f1116";
  ctx.fillRect(0, 0, widthPx, heightPx);

  const baseLineColor = lightBg ? "#475569" : "#94a3b8";
  const textColor = lightBg ? "#0f172a" : "#e2e8f0";
  ctx.lineWidth = 1.25;

  for (const ent of visibleEntities) {
    const g = ent.geometry;
    if (!g) continue;
    ctx.strokeStyle = baseLineColor;

    if (ent.rawType === "LINE" && g.start && g.end) {
      const [x1, y1] = toCanvas(g.start.x, g.start.y);
      const [x2, y2] = toCanvas(g.end.x, g.end.y);
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    } else if (ent.rawType === "CIRCLE" && g.center && g.radius > 0) {
      const [cx, cy] = toCanvas(g.center.x, g.center.y);
      ctx.beginPath(); ctx.arc(cx, cy, g.radius * finalScale, 0, Math.PI * 2); ctx.stroke();
    } else if (ent.rawType === "ARC" && g.center && g.radius > 0) {
      const [cx, cy] = toCanvas(g.center.x, g.center.y);
      ctx.beginPath();
      ctx.arc(cx, cy, g.radius * finalScale, -(g.startAngleDeg * Math.PI) / 180, -(g.endAngleDeg * Math.PI) / 180, true);
      ctx.stroke();
    } else if ((ent.rawType === "LWPOLYLINE" || ent.rawType === "POLYLINE") && Array.isArray(g.vertices) && g.vertices.length >= 2) {
      // bulge（円弧）区間は折れ線ではなく実際の円弧で描く
      ctx.beginPath();
      traceSegmentsOnCanvas(ctx, extractPrimitivesFromEntity(ent), toCanvas, finalScale);
      ctx.stroke();
    } else if (Array.isArray(g.previewPath) && g.previewPath.length >= 2) {
      // ELLIPSE / SPLINE の表示用近似
      ctx.beginPath();
      g.previewPath.forEach((v, i) => {
        const [vx, vy] = toCanvas(v.x, v.y);
        if (i === 0) ctx.moveTo(vx, vy); else ctx.lineTo(vx, vy);
      });
      ctx.stroke();
    } else if ((ent.rawType === "TEXT" || ent.rawType === "MTEXT") && g.position && ent.text?.value) {
      if (!inView(g.position.x, g.position.y)) continue;
      const [tx, ty] = toCanvas(g.position.x, g.position.y);
      const pxH = Math.max(10, Math.min(34, (ent.text.height || 3) * finalScale));
      const clean = ent.text.value.replace(/\\P/g, " ").replace(/\{|\}/g, "").trim();
      ctx.save();
      ctx.translate(tx, ty);
      ctx.rotate(-((ent.text.rotationDeg || 0) * Math.PI) / 180);
      ctx.font = `${pxH.toFixed(1)}px Meiryo, sans-serif`;
      ctx.fillStyle = textColor;
      ctx.fillText(clean, 0, 0);
      ctx.restore();
    }
  }

  function drawBadge(cx, cy, text, bgColor, fgColor = "#ffffff", fontSize = 15) {
    ctx.font = `bold ${fontSize}px Consolas, Meiryo, sans-serif`;
    const m = ctx.measureText(text);
    const bw = m.width + 10;
    const bh = fontSize + 6;
    ctx.fillStyle = bgColor;
    ctx.fillRect(cx - bw / 2, cy - bh / 2, bw, bh);
    ctx.strokeStyle = "#000000";
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - bw / 2, cy - bh / 2, bw, bh);
    ctx.fillStyle = fgColor;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, cx, cy + 1);
  }

  // 1. Tables T1..
  (v6Struct?.tables || []).forEach((tb) => {
    const [x1, y1] = toCanvas(tb.bbox.minX, tb.bbox.maxY);
    const [x2, y2] = toCanvas(tb.bbox.maxX, tb.bbox.minY);
    ctx.save();
    ctx.strokeStyle = "#64748b";
    ctx.setLineDash([8, 5]);
    ctx.lineWidth = 2;
    ctx.strokeRect(x1, y1, x2 - x1, y2 - y1);
    ctx.restore();
    if (inView(tb.bbox.minX, tb.bbox.maxY)) drawBadge(x1 + 24, y1 - 12, tb.id, "#475569", "#ffffff", 14);
  });

  // 2. Major body loops L1.. (skip tiny clutter < 4% of L1 area)
  const maxArea = v6Struct?.loops?.[0]?.areaRaw || 1;
  (v6Struct?.loops || []).slice(0, V8_MAX_LOOPS).forEach((lp, idx) => {
    if (lp.areaRaw < maxArea * 0.04) return;
    const col = LOOP_PALETTE[idx % LOOP_PALETTE.length];
    ctx.beginPath();
    traceSegmentsOnCanvas(ctx, lp.loop, toCanvas, finalScale, true);
    ctx.closePath();
    ctx.fillStyle = col + "18";
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 3.0;
    ctx.stroke();
    if (inView(lp.center.x, lp.center.y)) {
      const [lx, ly] = toCanvas(lp.center.x, lp.center.y);
      drawBadge(lx, ly, lp.id, col, "#ffffff", 17);
    }
  });

  // 3. Nozzle / Circle groups N1.. (including arc-composed manhole!)
  (v6Struct?.nozzles || []).slice(0, V8_MAX_NOZZLES).forEach((nz) => {
    if (!inView(nz.center.x, nz.center.y)) return;
    const [cx, cy] = toCanvas(nz.center.x, nz.center.y);
    const cr = Math.max(4, nz.radiusRaw * finalScale);
    ctx.beginPath();
    ctx.arc(cx, cy, cr, 0, Math.PI * 2);
    ctx.strokeStyle = nz.isArcComposed ? "#0284c7" : "#ea580c";
    ctx.lineWidth = 2.6;
    ctx.stroke();
    const label = nz.boltHoleCount > 0 ? `${nz.id}(${nz.boltHoleCount}穴)` : nz.id;
    drawBadge(cx, cy - cr - 12, label, nz.isArcComposed ? "#0284c7" : "#ea580c", "#ffffff", 13);
  });

  ctx.fillStyle = lightBg ? "rgba(255,255,255,0.92)" : "rgba(15,17,22,0.92)";
  ctx.fillRect(12, 12, 680, 34);
  ctx.strokeStyle = "#64748b";
  ctx.lineWidth = 1;
  ctx.strokeRect(12, 12, 680, 34);
  ctx.font = "bold 14px Meiryo, sans-serif";
  ctx.fillStyle = lightBg ? "#0f172a" : "#f8fafc";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(
    `V8 AI設計用ID付2D図 | 本体: L1〜 / ノズル・円群: N1〜N${Math.min(V8_MAX_NOZZLES, v6Struct?.nozzles?.length || 0)}${(v6Struct?.nozzles?.length || 0) > V8_MAX_NOZZLES ? `(全${v6Struct.nozzles.length}件中)` : ""} / 表: T1〜T${v6Struct?.tables?.length || 0}`,
    22,
    29
  );

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error("PNG画像の生成に失敗しました。"));
    }, "image/png");
  });
}
