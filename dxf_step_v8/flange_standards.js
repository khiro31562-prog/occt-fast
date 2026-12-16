// flange_standards.js — JIS / JPI / ASME フランジ規格マスター管理・厳格照合・CSV/JSON入出力
// 原則:
//   1. 未登録の規格・呼び径に対して近似値への自動補完を行わない（nullを返し未登録として停止）。
//   2. 全レコードに出典(sourceRef)と検証状態(VERIFIED / UNVERIFIED)を保持する。
//   3. 初期同梱データは検索照合済みの代表サイズのみ。全JPI/JIS/ASMEクラスはCSV/JSONインポートで拡張可能。

const SRC_JIS5K = "https://www.tescoflanges.com/jis-5k-slip-on-flange (JIS B 2220 5K)";
const SRC_JIS10K = "https://www.onk-net.co.jp/libs/product/valve/download/scs14/pdf/12_N-215_SCS14_202506.pdf (JIS B 2220 10K)";
const SRC_ASME150 = "https://texasflange.com/products/flange-dims-weights/ansi-b16-5-forged-flanges/class-150/ (ASME B16.5 Class 150, 1in=25.4mm)";

function mkRec(standard, standardCode, edition, rating, nominalSize, facing, pipeOD, od, pcd, boltCount, boltHoleDia, boltSize, thickness, rfDia, rfHeight, sourceRef) {
  return {
    id: `${standard}_${rating}_${nominalSize}_${facing}`,
    standard,
    standardCode,
    edition,
    rating,
    nominalSize,
    facing,
    pipeOD,
    od,
    pcd,
    boltCount,
    boltHoleDia,
    boltSize,
    thickness,
    rfDia: facing === "FF" ? 0 : rfDia,
    rfHeight: facing === "FF" ? 0 : rfHeight,
    sourceRef,
    verifiedStatus: "VERIFIED"
  };
}

// 初期同梱マスター（出典照合済みデータのみ）
export const INITIAL_FLANGE_MASTER = [
  // --- JIS B 2220 5K (FF / RF) ---
  mkRec("JIS", "JIS B 2220", "2012", "5K", "15A", "FF", 21.7, 80, 60, 4, 12, "M10", 9, 44, 1, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "20A", "FF", 27.2, 85, 65, 4, 12, "M10", 10, 49, 1, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "25A", "FF", 34.0, 95, 75, 4, 12, "M10", 10, 59, 1, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "32A", "FF", 42.7, 115, 90, 4, 15, "M12", 12, 70, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "40A", "FF", 48.6, 120, 95, 4, 15, "M12", 12, 75, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "50A", "FF", 60.5, 130, 105, 4, 15, "M12", 14, 85, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "65A", "FF", 76.3, 155, 130, 4, 15, "M12", 14, 110, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "80A", "FF", 89.1, 180, 145, 4, 19, "M16", 14, 121, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "100A", "FF", 114.3, 200, 165, 8, 19, "M16", 16, 141, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "100A", "RF", 114.3, 200, 165, 8, 19, "M16", 16, 141, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "125A", "FF", 139.8, 235, 200, 8, 19, "M16", 16, 176, 2, SRC_JIS5K),
  mkRec("JIS", "JIS B 2220", "2012", "5K", "150A", "FF", 165.2, 265, 230, 8, 19, "M16", 18, 206, 2, SRC_JIS5K),

  // --- JIS B 2220 10K (代表サイズ) ---
  mkRec("JIS", "JIS B 2220", "2012", "10K", "100A", "FF", 114.3, 210, 175, 8, 19, "M16", 18, 151, 2, SRC_JIS10K),
  mkRec("JIS", "JIS B 2220", "2012", "10K", "100A", "RF", 114.3, 210, 175, 8, 19, "M16", 18, 151, 2, SRC_JIS10K),

  // --- ASME B16.5 Class 150 (RF, inch->mm = x25.4, RF height = 1.6mm) ---
  mkRec("ASME", "ASME B16.5", "2020", "150#", "1/2B", "RF", 21.3, 88.9, 60.5, 4, 15.7, "1/2in", 11.2, 35.1, 1.6, SRC_ASME150),
  mkRec("ASME", "ASME B16.5", "2020", "150#", "3/4B", "RF", 26.7, 98.6, 69.9, 4, 15.7, "1/2in", 12.7, 42.9, 1.6, SRC_ASME150),
  mkRec("ASME", "ASME B16.5", "2020", "150#", "1B", "RF", 33.4, 108.0, 79.2, 4, 15.7, "1/2in", 14.2, 50.8, 1.6, SRC_ASME150),
  mkRec("ASME", "ASME B16.5", "2020", "150#", "2B", "RF", 60.3, 152.4, 120.7, 4, 19.1, "5/8in", 19.1, 91.9, 1.6, SRC_ASME150),
  mkRec("ASME", "ASME B16.5", "2020", "150#", "3B", "RF", 88.9, 190.5, 152.4, 4, 19.1, "5/8in", 23.9, 127.0, 1.6, SRC_ASME150),
  mkRec("ASME", "ASME B16.5", "2020", "150#", "4B", "RF", 114.3, 228.6, 190.5, 8, 19.1, "5/8in", 23.9, 157.2, 1.6, SRC_ASME150),
  mkRec("ASME", "ASME B16.5", "2020", "150#", "6B", "RF", 168.3, 279.4, 241.3, 8, 22.4, "3/4in", 25.4, 215.9, 1.6, SRC_ASME150),
  mkRec("ASME", "ASME B16.5", "2020", "150#", "8B", "RF", 219.1, 342.9, 298.5, 8, 22.4, "3/4in", 28.4, 269.7, 1.6, SRC_ASME150)
];

/**
 * 厳格照合: standard / rating / nominalSize / facing が完全一致するレコードのみ返す
 */
export function findFlangeSpec(master, { standard, rating, nominalSize, facing }) {
  const norm = (s) => String(s ?? "").trim().toUpperCase();
  const s = norm(standard);
  const r = norm(rating);
  const n = norm(nominalSize);
  const f = norm(facing);
  return (
    master.find(
      (m) =>
        norm(m.standard) === s &&
        norm(m.rating) === r &&
        norm(m.nominalSize) === n &&
        norm(m.facing) === f
    ) || null
  );
}

/**
 * 仕様文字列（例: "100A JIS5K FF/BF", "φ355、H=300"）から取り合い点の下書きを生成
 * 注意: 常に verifiedStatus="UNVERIFIED" で生成し、自動承認・自動補完は行わない。
 */
export function parseNozzleSpecDraft(noText, nameText, specText, materialText) {
  const spec = String(specText || "").trim();
  const upper = spec.toUpperCase();

  let kind = "OTHER";
  let standard = "";
  let rating = "";
  let nominalSize = "";
  let facing = "";
  let hasBlindFlange = false;

  const sizeA = upper.match(/(\d+)\s*A\b/);
  const sizeB = upper.match(/(\d+(?:\/\d+)?)\s*B\b/);
  if (sizeA) nominalSize = `${sizeA[1]}A`;
  else if (sizeB) nominalSize = `${sizeB[1]}B`;

  if (upper.includes("JIS")) standard = "JIS";
  else if (upper.includes("JPI")) standard = "JPI";
  else if (upper.includes("ASME") || upper.includes("ANSI")) standard = "ASME";

  const rateK = upper.match(/(\d+)\s*K\b/);
  const rateLb = upper.match(/(\d+)\s*(?:#|LB|CLASS)/);
  if (rateK) rating = `${rateK[1]}K`;
  else if (rateLb) rating = `${rateLb[1]}#`;

  if (upper.includes("FF")) facing = "FF";
  else if (upper.includes("RF")) facing = "RF";
  else if (upper.includes("RTJ")) facing = "RTJ";

  if (upper.includes("BF") || upper.includes("BLIND")) hasBlindFlange = true;

  if (standard && rating) {
    kind = "FLANGE_NOZZLE";
  } else if (spec.includes("ネジ") || spec.includes("ねじ") || upper.includes("PT") || upper.includes("NPT")) {
    kind = "THREADED_NOZZLE";
  } else if (upper.includes("M12") || upper.includes("M16") || upper.includes("M20") || spec.includes("ボルト") || spec.includes("接地")) {
    kind = "MOUNTING_BOLT";
  } else if (/[φΦ]/.test(spec)) {
    kind = "MANHOLE_OR_BOX";
  }

  // 図面表に明記されている φ径・H高さ（例: "φ355、H=300", "100Aネジ、H=100"）を抽出（推測なし）
  const explicitDiaMatch = spec.match(/[φΦ⌀∅]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
  const explicitDiaMm = explicitDiaMatch ? parseFloat(explicitDiaMatch[1].replace(/,/g, "")) : null;
  const explicitHMatch = spec.match(/H\s*[=:：]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
  const explicitHeightMm = explicitHMatch ? parseFloat(explicitHMatch[1].replace(/,/g, "")) : null;

  return {
    id: `IF_${Date.now()}_${Math.floor(Math.random() * 10000)}`,
    tagNo: String(noText || "").trim(),
    name: String(nameText || "").trim() || `Nozzle_${noText || "?"}`,
    rawSpecText: spec,
    material: String(materialText || "").trim(),
    kind,
    standard,
    rating,
    nominalSize,
    facing,
    hasBlindFlange,
    explicitDiaMm,
    explicitHeightMm,
    position3D: { x: 0, y: 0, z: 0, specified: false },
    axisDir: "+Z",
    projectionLengthMm: 150,
    boltStartAngleMode: "STRADDLE", // STRADDLE = 180/N, ON_CENTER = 0, CUSTOM
    boltStartAngleDeg: null,
    flangeMasterId: null,
    sourceRef: "",
    verifiedStatus: "UNVERIFIED", // 必須: ユーザーが検証・根拠確認後に VERIFIED へ変更
    notes: ""
  };
}

export const FLANGE_CSV_HEADERS = [
  "standard",
  "standardCode",
  "edition",
  "rating",
  "nominalSize",
  "facing",
  "pipeOD",
  "od",
  "pcd",
  "boltCount",
  "boltHoleDia",
  "boltSize",
  "thickness",
  "rfDia",
  "rfHeight",
  "sourceRef",
  "verifiedStatus"
];

export function exportFlangeMasterCsvString(master) {
  const esc = (v) => {
    const s = String(v ?? "");
    return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [FLANGE_CSV_HEADERS.join(",")];
  for (const m of master) {
    lines.push(FLANGE_CSV_HEADERS.map((h) => esc(m[h])).join(","));
  }
  return "\uFEFF" + lines.join("\r\n");
}

/**
 * 規格マスター1件の検証・正規化（CSV / JSON 取込共通）。
 * - 規格キー（standard / rating / nominalSize / facing）は必須
 * - od / pcd / boltCount / boltHoleDia / thickness は正の数であること（空欄・0・非数は拒否）
 * - 出典 (sourceRef) が空欄の場合は強制的に UNVERIFIED とする
 * 戻り値: { ok: true, record } または { ok: false, error }
 */
export function normalizeFlangeMasterRecord(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "レコードがオブジェクトではありません" };
  const s = (v) => String(v ?? "").trim();
  const n = (v) => {
    if (v === null || v === undefined || (typeof v === "string" && v.trim() === "")) return NaN;
    return Number(v);
  };
  const standard = s(raw.standard).toUpperCase();
  const rating = s(raw.rating).toUpperCase();
  const nominalSize = s(raw.nominalSize).toUpperCase();
  const facing = s(raw.facing).toUpperCase();
  if (!standard || !rating || !nominalSize || !facing) {
    return { ok: false, error: "standard / rating / nominalSize / facing のいずれかが空欄です" };
  }
  const od = n(raw.od), pcd = n(raw.pcd), boltCount = n(raw.boltCount), boltHoleDia = n(raw.boltHoleDia), thickness = n(raw.thickness);
  const bad = [];
  if (!(od > 0)) bad.push("od");
  if (!(pcd > 0)) bad.push("pcd");
  if (!(boltCount >= 2) || !Number.isInteger(boltCount)) bad.push("boltCount");
  if (!(boltHoleDia > 0)) bad.push("boltHoleDia");
  if (!(thickness > 0)) bad.push("thickness");
  if (bad.length > 0) return { ok: false, error: `必須寸法が空欄または不正です (${bad.join(", ")})` };
  if (!(pcd < od)) return { ok: false, error: `pcd (${pcd}) が od (${od}) 以上です` };
  const opt = (v) => { const x = n(v); return Number.isFinite(x) && x > 0 ? x : 0; };
  const pipeOD = opt(raw.pipeOD);
  if (pipeOD > 0 && !(pipeOD < pcd)) return { ok: false, error: `pipeOD (${pipeOD}) が pcd (${pcd}) 以上です` };
  const sourceRef = s(raw.sourceRef);
  const verifiedStatus = s(raw.verifiedStatus).toUpperCase() === "VERIFIED" && sourceRef !== "" ? "VERIFIED" : "UNVERIFIED";
  return {
    ok: true,
    record: {
      id: `${standard}_${rating}_${nominalSize}_${facing}`,
      standard,
      standardCode: s(raw.standardCode) || standard,
      edition: s(raw.edition) || "不明",
      rating,
      nominalSize,
      facing,
      pipeOD,
      od,
      pcd,
      boltCount,
      boltHoleDia,
      boltSize: s(raw.boltSize),
      thickness,
      rfDia: facing === "FF" ? 0 : opt(raw.rfDia),
      rfHeight: facing === "FF" ? 0 : opt(raw.rfHeight),
      sourceRef,
      verifiedStatus
    }
  };
}

/** CSV全文を行×列へ分解する（引用符内のカンマ・改行・"" に対応） */
function splitCsvRows(csvText) {
  const text = csvText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows = [];
  let row = [], cur = "", inQ = false, lineNo = 1, rowStartLine = 1;
  const pushRow = () => {
    row.push(cur.trim());
    if (row.some((c) => c !== "")) rows.push({ cells: row, line: rowStartLine });
    row = []; cur = "";
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else { if (ch === "\n") lineNo++; cur += ch; }
    } else if (ch === '"') inQ = true;
    else if (ch === ",") { row.push(cur.trim()); cur = ""; }
    else if (ch === "\n") { pushRow(); lineNo++; rowStartLine = lineNo; }
    else cur += ch;
  }
  pushRow();
  return rows;
}

/**
 * フランジ規格マスターCSVを読み込む。
 * 戻り値: { records: 検証済みレコード[], errors: ["行 n: 理由", ...] }（不正な行は取り込まず理由を返す）
 */
export function parseFlangeMasterCsvDetailed(csvText) {
  const rows = splitCsvRows(String(csvText ?? ""));
  if (rows.length < 2) throw new Error("CSVにヘッダ行またはデータ行がありません。");
  const headers = rows[0].cells;
  const required = ["standard", "rating", "nominalSize", "facing", "od", "pcd", "boltCount", "boltHoleDia", "thickness"];
  for (const r of required) {
    if (headers.indexOf(r) < 0) throw new Error(`必須列 '${r}' がCSVヘッダに見つかりません。`);
  }
  const records = [], errors = [];
  for (let r = 1; r < rows.length; r++) {
    const obj = {};
    headers.forEach((h, i) => { if (h) obj[h] = rows[r].cells[i] ?? ""; }); // 列が足りない行は空欄として扱う
    const res = normalizeFlangeMasterRecord(obj);
    if (res.ok) records.push(res.record);
    else errors.push(`行 ${rows[r].line}: ${res.error}`);
  }
  return { records, errors };
}

/** 互換用: 検証を通過したレコードのみ返す */
export function parseFlangeMasterCsv(csvText) {
  return parseFlangeMasterCsvDetailed(csvText).records;
}

/** 規格マスターJSON（配列）を検証付きで読み込む。戻り値は parseFlangeMasterCsvDetailed と同じ形 */
export function parseFlangeMasterJsonDetailed(jsonText) {
  const data = JSON.parse(jsonText);
  const list = Array.isArray(data) ? data : (Array.isArray(data?.flangeMaster) ? data.flangeMaster : null);
  if (!list) throw new Error("JSONが規格レコードの配列ではありません。");
  const records = [], errors = [];
  list.forEach((raw, i) => {
    const res = normalizeFlangeMasterRecord(raw);
    if (res.ok) records.push(res.record);
    else errors.push(`${i + 1}件目: ${res.error}`);
  });
  return { records, errors };
}
