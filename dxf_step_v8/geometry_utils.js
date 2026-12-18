// geometry_utils.js — 縮尺検証(X/Y独立)・閉ループ検証・投影図クラスタリング・外形整合・寸法/表抽出
// すべての数値計算は前提条件と適用範囲を明示した上で実行する（無断補完・自動補正なし）

export const UNIT_TO_MM = {
  mm: 1.0,
  cm: 10.0,
  m: 1000.0,
  inch: 25.4
};

export function dist2D(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * 2点キャリブレーションによる縮尺係数 k の算出
 * 前提条件: XY等倍の直交投影ビュー内であること
 * 適用範囲: 単一尺度で描かれた領域内
 */
export function calcScaleFromTwoPoints(p1, p2, actualLength) {
  if (!p1 || !p2) return { ok: false, error: "2点が未指定です。" };
  const rawDist = dist2D(p1, p2);
  if (!(rawDist > 0)) return { ok: false, error: "2点の図面距離が0です。" };
  if (!(actualLength > 0) || !Number.isFinite(actualLength)) {
    return { ok: false, error: "実寸には正の数値を入力してください。" };
  }
  return {
    ok: true,
    rawDist,
    dx: Math.abs(p2.x - p1.x),
    dy: Math.abs(p2.y - p1.y),
    scale: actualLength / rawDist
  };
}

/**
 * X/Y 独立スケール検証（Non-Scale監査）
 * 計算式: δ(%) = |kx - ky| / max(kx, ky) * 100
 * 前提条件: 同一ビュー内の水平基準寸法(X)と垂直基準寸法(Y)がそれぞれ正の図面距離・実寸を持つこと
 * 適用範囲: 直交投影ビュー内の等倍性確認。許容差(tolPercent)が空欄/nullの場合は合否判定を行わず数値のみ返す。
 */
export function calcScaleXYCheck(kx, ky, tolPercent = null) {
  if (!(kx > 0) || !(ky > 0) || !Number.isFinite(kx) || !Number.isFinite(ky)) {
    return {
      ready: false,
      status: "INCOMPLETE",
      diffPercent: null,
      ratio: null,
      message: "X方向・Y方向の両方のスケール測定が完了していません。"
    };
  }
  const maxK = Math.max(kx, ky);
  const diffPercent = (Math.abs(kx - ky) / maxK) * 100;
  const ratio = kx / ky;

  if (tolPercent === null || tolPercent === undefined || !Number.isFinite(tolPercent) || tolPercent < 0) {
    return {
      ready: true,
      status: "MEASURED_NO_THRESHOLD",
      diffPercent,
      ratio,
      message: `X/Y比率差 δ=${diffPercent.toFixed(3)}% (kx=${kx.toFixed(6)}, ky=${ky.toFixed(6)}, 比=${ratio.toFixed(5)}) ※許容差未指定のため合否判定なし`
    };
  }

  const passed = diffPercent <= tolPercent;
  return {
    ready: true,
    status: passed ? "UNIFORM_OK" : "NON_UNIFORM_WARN",
    diffPercent,
    ratio,
    passed,
    tolPercent,
    message: passed
      ? `等倍性OK: δ=${diffPercent.toFixed(3)}% <= 許容差 ${tolPercent}% (kx=${kx.toFixed(6)}, ky=${ky.toFixed(6)})`
      : `非等倍警告(Non-Scale疑い): δ=${diffPercent.toFixed(3)}% > 許容差 ${tolPercent}% (kx=${kx.toFixed(6)}, ky=${ky.toFixed(6)})。等倍前提の変換は寸法誤差を生じます。`
  };
}

/**
 * Polylineのbulge値を円弧パラメータへ変換
 */
export function bulgeToArc(p1, p2, bulge) {
  const chord = dist2D(p1, p2);
  if (chord <= 1e-12) return null;
  const theta = 4 * Math.atan(bulge);
  const sinHalf = Math.sin(theta / 2);
  if (Math.abs(sinHalf) < 1e-12) return null;
  const radius = Math.abs(chord / (2 * sinHalf));
  const mx = (p1.x + p2.x) / 2;
  const my = (p1.y + p2.y) / 2;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const nx = -dy / chord;
  const ny = dx / chord;
  const h = (chord / 2) * (1 / Math.tan(theta / 2));
  const cx = mx + nx * h;
  const cy = my + ny * h;
  const startAngleDeg = (Math.atan2(p1.y - cy, p1.x - cx) * 180) / Math.PI;
  const endAngleDeg = (Math.atan2(p2.y - cy, p2.x - cx) * 180) / Math.PI;
  return {
    center: { x: cx, y: cy },
    radius,
    startAngleDeg: (startAngleDeg + 360) % 360,
    endAngleDeg: (endAngleDeg + 360) % 360,
    cw: bulge < 0
  };
}

/**
 * ARCセグメント上の正確な中点を算出
 */
export function computeArcMidPoint(arcSeg) {
  const startDeg = arcSeg.startAngleDeg;
  const endDeg = arcSeg.endAngleDeg;
  const delta = arcSeg.cw
    ? -(((startDeg - endDeg) % 360 + 360) % 360)
    : (((endDeg - startDeg) % 360 + 360) % 360);
  const midRad = ((startDeg + delta / 2) * Math.PI) / 180;
  return {
    x: arcSeg.center.x + arcSeg.radius * Math.cos(midRad),
    y: arcSeg.center.y + arcSeg.radius * Math.sin(midRad)
  };
}

/** 円弧セグメントの掃引角 [deg]（0 < θ <= 360）。cw は start→end が時計回りであることを示す */
export function arcSweepDeg(arcSeg) {
  const s = arcSeg.startAngleDeg, e = arcSeg.endAngleDeg;
  const d = arcSeg.cw ? (((s - e) % 360) + 360) % 360 : (((e - s) % 360) + 360) % 360;
  return d < 1e-9 ? 360 : d;
}

/** 円弧セグメントが通過する軸極値点（0/90/180/270°）を列挙する（bbox算出用） */
export function arcExtremePoints(arcSeg) {
  const sweep = arcSweepDeg(arcSeg);
  const from = (((arcSeg.cw ? arcSeg.endAngleDeg : arcSeg.startAngleDeg) % 360) + 360) % 360; // 反時計回り区間の始角
  const pts = [];
  for (const deg of [0, 90, 180, 270]) {
    const off = (((deg - from) % 360) + 360) % 360;
    if (off <= sweep + 1e-6) {
      const rad = (deg * Math.PI) / 180;
      pts.push({ x: arcSeg.center.x + arcSeg.radius * Math.cos(rad), y: arcSeg.center.y + arcSeg.radius * Math.sin(rad) });
    }
  }
  return pts;
}

/**
 * 線分・円弧セグメント列を SVG パス文字列へ変換する（Y軸反転: y → -y）。
 * 各セグメントは start→end（reversed=true のときは end→start）の向きでたどる。
 * usesSnapped=true のときは snappedStart / snappedEnd（たどる向きに並び替え済み）を端点に使う。
 */
export function segmentsToSvgPathD(segs, closed = false, usesSnapped = false) {
  if (!Array.isArray(segs) || segs.length === 0) return "";
  const f = (n) => n.toFixed(4);
  let d = "";
  let pen = null;
  for (const seg of segs) {
    const rev = Boolean(seg.reversed);
    const a = usesSnapped && seg.snappedStart ? seg.snappedStart : (rev ? seg.end : seg.start);
    const b = usesSnapped && seg.snappedEnd ? seg.snappedEnd : (rev ? seg.start : seg.end);
    if (!pen || Math.hypot(pen.x - a.x, pen.y - a.y) > 1e-9) d += `${d ? " " : ""}M ${f(a.x)} ${f(-a.y)}`;
    if (seg.type === "ARC" && seg.radius > 0) {
      const sweep = arcSweepDeg(seg);
      const travCcw = Boolean(seg.cw) === rev; // たどる向きが反時計回りか
      d += ` A ${f(seg.radius)} ${f(seg.radius)} 0 ${sweep > 180 ? 1 : 0} ${travCcw ? 0 : 1} ${f(b.x)} ${f(-b.y)}`;
    } else {
      d += ` L ${f(b.x)} ${f(-b.y)}`;
    }
    pen = b;
  }
  if (closed) d += " Z";
  return d;
}

/**
 * 線分・円弧セグメント列を Canvas のパスへ追加する（beginPath / stroke は呼び出し側）。
 * toCanvas(x, y) → [px, py]（Y軸反転込み）、pxPerUnit は半径の拡大率。
 */
export function traceSegmentsOnCanvas(ctx, segs, toCanvas, pxPerUnit, usesSnapped = false) {
  let pen = null;
  for (const seg of segs || []) {
    const rev = Boolean(seg.reversed);
    const a = usesSnapped && seg.snappedStart ? seg.snappedStart : (rev ? seg.end : seg.start);
    const b = usesSnapped && seg.snappedEnd ? seg.snappedEnd : (rev ? seg.start : seg.end);
    const [ax, ay] = toCanvas(a.x, a.y);
    if (!pen || Math.hypot(pen.x - a.x, pen.y - a.y) > 1e-9) ctx.moveTo(ax, ay);
    if (seg.type === "ARC" && seg.radius > 0) {
      const [cx, cy] = toCanvas(seg.center.x, seg.center.y);
      const travCcw = Boolean(seg.cw) === rev;
      const sweepRad = (arcSweepDeg(seg) * Math.PI) / 180;
      const angA = Math.atan2(a.y - seg.center.y, a.x - seg.center.x);
      const angB = travCcw ? angA + sweepRad : angA - sweepRad;
      // 画面はY軸が下向きのため角度の符号を反転する（図面上の反時計回り = Canvas の anticlockwise）
      ctx.arc(cx, cy, seg.radius * pxPerUnit, -angA, -angB, travCcw);
    } else {
      const [bx, by] = toCanvas(b.x, b.y);
      ctx.lineTo(bx, by);
    }
    pen = b;
  }
}

/**
 * DXF文字列の正規化（表示・AI送信用）。
 * - %%c → φ, %%d → °, %%p → ±, %%u / %%o（下線・上線の切替）は除去, %%nnn は文字コード
 * - \U+XXXX は該当文字へ
 * - \M+nXXXX（古いAutoCADの多バイト文字表記。n=1 は Shift_JIS）は該当文字へ。復号できないものは原文のまま残す
 * - MTEXT のみ: \P（改行）→ 空白、\A1; \C1; \f...; \H...; \W...; \Q...; \T...; \p...; 等の書式コードと { } を除去、
 *               \S上^下; の分数は「上/下」へ
 */
const MBCS_ESCAPE_ENCODINGS = { 1: "shift_jis", 2: "big5", 3: "euc-kr", 5: "gbk" };
const mbcsDecoders = {};
function decodeMbcsEscape(n, hex) {
  const enc = MBCS_ESCAPE_ENCODINGS[n];
  if (!enc || typeof TextDecoder === "undefined") return null;
  try {
    if (!mbcsDecoders[enc]) mbcsDecoders[enc] = new TextDecoder(enc, { fatal: true });
    const v = parseInt(hex, 16);
    return mbcsDecoders[enc].decode(new Uint8Array([(v >> 8) & 0xff, v & 0xff]));
  } catch (_) {
    return null;
  }
}

/**
 * レイヤー名などの名前に含まれる \U+XXXX / \M+nXXXX を文字へ直す（名前の空白や % は変えない）。
 * 英語版のCADが日本語のレイヤー名を旧形式のDXFへ書くと「\U+56F3\U+67A0」（図枠）のような表記になる。
 */
export function decodeDxfNameEscapes(raw) {
  const t = String(raw ?? "");
  if (!t.includes("\\")) return t;
  return t
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\M\+([1-5])([0-9A-Fa-f]{4})/g, (m, n, h) => decodeMbcsEscape(n, h) ?? m);
}

export function normalizeDxfText(raw, isMText = false) {
  let t = String(raw ?? "");
  t = t.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  t = t.replace(/\\M\+([1-5])([0-9A-Fa-f]{4})/g, (m, n, h) => decodeMbcsEscape(n, h) ?? m);
  if (isMText) {
    const KEEP_BS = "\u0001", KEEP_LB = "\u0002", KEEP_RB = "\u0003";
    t = t.replace(/\\\\/g, KEEP_BS).replace(/\\\{/g, KEEP_LB).replace(/\\\}/g, KEEP_RB);
    t = t.replace(/\\S([^;]*);/g, (_, body) => body.replace(/\^/g, "/").replace(/#/g, "/"));
    t = t.replace(/\\[PNX]/g, " ").replace(/\\~/g, " ");
    t = t.replace(/\\[ACcFfHQTWp][^;\\{}]*;/g, "");
    t = t.replace(/\\[LlOoKk]/g, "");
    t = t.replace(/[{}]/g, "");
    t = t.split(KEEP_BS).join("\\").split(KEEP_LB).join("{").split(KEEP_RB).join("}");
  }
  t = t.replace(/%%[cC]/g, "φ").replace(/%%[dD]/g, "°").replace(/%%[pP]/g, "±").replace(/%%[uUoOkK]/g, "");
  t = t.replace(/%%(\d{3})/g, (_, n) => String.fromCharCode(parseInt(n, 10))).replace(/%%%/g, "%");
  return t.replace(/\s+/g, " ").trim();
}

/**
 * 単一エンティティの2D軸平行バウンディングボックスを算出
 */
export function getEntityBBox(ent) {
  if (!ent) return null;
  if (ent.bbox && Number.isFinite(ent.bbox.minX)) return ent.bbox;
  const g = ent.geometry;
  if (!g) return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  };

  if (ent.rawType === "LINE" && g.start && g.end) {
    add(g.start.x, g.start.y);
    add(g.end.x, g.end.y);
  } else if (ent.rawType === "CIRCLE" && g.center && g.radius > 0) {
    add(g.center.x - g.radius, g.center.y - g.radius);
    add(g.center.x + g.radius, g.center.y + g.radius);
  } else if (ent.rawType === "ARC" && g.center && g.radius > 0) {
    const a1 = (g.startAngleDeg * Math.PI) / 180;
    const a2 = (g.endAngleDeg * Math.PI) / 180;
    add(g.center.x + g.radius * Math.cos(a1), g.center.y + g.radius * Math.sin(a1));
    add(g.center.x + g.radius * Math.cos(a2), g.center.y + g.radius * Math.sin(a2));
    // 円弧が通過する軸極値(0, 90, 180, 270度)も考慮
    const s = ((g.startAngleDeg % 360) + 360) % 360;
    const e = ((g.endAngleDeg % 360) + 360) % 360;
    const span = ((e - s) % 360 + 360) % 360;
    for (const deg of [0, 90, 180, 270]) {
      const off = ((deg - s) % 360 + 360) % 360;
      if (off <= span + 1e-6) {
        const rad = (deg * Math.PI) / 180;
        add(g.center.x + g.radius * Math.cos(rad), g.center.y + g.radius * Math.sin(rad));
      }
    }
  } else if ((ent.rawType === "LWPOLYLINE" || ent.rawType === "POLYLINE") && Array.isArray(g.vertices)) {
    for (const v of g.vertices) add(v.x, v.y);
    // bulge（円弧）区間のふくらみも含める
    if (g.vertices.some((v) => Math.abs(v.bulge || 0) > 1e-9)) {
      for (const prim of extractPrimitivesFromEntity(ent)) {
        if (prim.type === "ARC") for (const q of arcExtremePoints(prim)) add(q.x, q.y);
      }
    }
  } else if (Array.isArray(g.previewPath) && g.previewPath.length > 0) {
    for (const v of g.previewPath) add(v.x, v.y);
  } else if (ent.rawType === "SPLINE" && Array.isArray(g.controlPoints)) {
    for (const v of g.controlPoints) add(v.x, v.y);
  } else if (g.position) {
    add(g.position.x, g.position.y);
  }

  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY };
}

/**
 * 表題欄らしい範囲を探す（図枠・表題欄が、本体の線と同じレイヤーに描かれている図面のため）。
 *
 * 考え方・前提・適用範囲:
 *   1. 表題欄の見出し語（図番・尺度・承認・検図・名称・日付 など）の短い文字を集める。
 *   2. 見出し語が 3 種類以上（うち「図番・尺度・承認・検図」の類が 1 つ以上）近くに集まっている所を表題欄の候補にする。
 *   3. その文字の集まりを囲む、いちばん小さい「罫線の四角」（水平線・垂直線で 4 辺が閉じた長方形）を範囲にする。
 *   4. 範囲が図面全体の 30% を超える場合・四角が見つからない場合は「見つからなかった」として何も返さない
 *      （本体の図まで外してしまうおそれがあるため。その場合は利用者が範囲を指定して外す）。
 *   罫線が斜め・曲線の表題欄、見出し語の無い表題欄、見出し語がばらばらの位置にある図面は対象外。
 *   見出し語の無い行（社名だけの行など）が四角の外にある場合は、その行は範囲に入らない。
 *
 *   範囲の中に尺度の記載（「1:50」「NTS」など、決まった形の短い文字）が 1 通りだけあれば scaleText に入れて返す
 *   （社名などと違い、尺度は外へ出して困る情報ではなく、AI が縮尺を確かめる手がかりになるため）。
 *
 * @returns {null | {bbox:{minX,minY,maxX,maxY}, keywords:string[], hitCount:number, scaleText:string}}
 */
const TITLE_BLOCK_KEYWORDS = [
  ["図番", /図\s*番|図面\s*番号|DWG\.?\s*NO|DRAWING\s*NO/i, true],
  ["尺度", /尺\s*度|縮\s*尺|\bSCALE\b/i, true],
  ["承認", /承\s*認|APPROVED|APPD|APP'D/i, true],
  ["検図", /検\s*図|照\s*査|CHECKED|CHKD|CHK'D/i, true],
  ["名称", /名\s*称|図\s*名|表\s*題|TITLE/i, false],
  ["設計", /設\s*計(?!\s*(?:圧力|温度|条件|仕様|基準|荷重|値|流量|容量))|製\s*図|作\s*製|担\s*当|\bDRAWN\b|\bDESIGNED\b|\bDSGN\b/i, false],
  ["日付", /日\s*付|作成日|年月日|\bDATE\b/i, false],
  ["客先", /客\s*先|顧\s*客|納入先|工事名|CUSTOMER|CLIENT|PROJECT/i, false],
  ["型式", /型\s*式|形\s*式|品\s*名|品\s*番|MODEL/i, false],
  ["社名", /株式会社|有限会社|（株）|\(株\)|㈱|CO\.?\s*,?\s*LTD|\bINC\b|\bCORP/i, false]
];

export function detectTitleBlockRegion(visibleEntities) {
  const ents = Array.isArray(visibleEntities) ? visibleEntities : [];
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const e of ents) {
    const bb = getEntityBBox(e);
    if (!bb) continue;
    if (bb.minX < minX) minX = bb.minX;
    if (bb.minY < minY) minY = bb.minY;
    if (bb.maxX > maxX) maxX = bb.maxX;
    if (bb.maxY > maxY) maxY = bb.maxY;
  }
  if (!Number.isFinite(minX)) return null;
  const W = maxX - minX, H = maxY - minY;
  if (!(W > 0) || !(H > 0)) return null;

  // 1. 見出し語の文字（短い文字だけ。長い注記の中の語は数えない）
  const hits = [];
  for (const e of ents) {
    if (e.rawType !== "TEXT" && e.rawType !== "MTEXT") continue;
    const p = e.geometry?.position;
    const raw = e.text?.value;
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y) || typeof raw !== "string") continue;
    const s = raw.replace(/\\P/g, " ").replace(/[{}]/g, "").trim();
    if (!s || s.length > 24) continue;
    for (const [name, re, strong] of TITLE_BLOCK_KEYWORDS) {
      if (re.test(s)) { hits.push({ x: p.x, y: p.y, name, strong }); break; }
    }
  }
  if (hits.length < 3) return null;

  // 2. いちばん見出し語の種類が多い集まり（幅は図面の 50%、高さは 22% までの窓）
  //    見出し語が 3 種類以上で、うち「図番・尺度・承認・検図」が 2 種類以上。
  //    または、見出し語が 4 種類以上で、うち「図番・尺度・承認・検図」が 1 種類以上
  //    （「名称・型式・図番」だけの部品表の見出しや、仕様の表を取り違えないため）。
  //    見出し語の文字が極端に多い図面では、起点にする文字を間引く（画面が固まらないように）。
  let best = null;
  const seedStep = Math.max(1, Math.ceil(hits.length / 400));
  for (let si = 0; si < hits.length; si += seedStep) {
    const seed = hits[si];
    const grp = hits.filter((h) => Math.abs(h.x - seed.x) <= W * 0.5 && Math.abs(h.y - seed.y) <= H * 0.22);
    const kinds = new Set(grp.map((h) => h.name));
    const strongN = new Set(grp.filter((h) => h.strong).map((h) => h.name)).size;
    if (!((kinds.size >= 3 && strongN >= 2) || (kinds.size >= 4 && strongN >= 1))) continue;
    if (!best || kinds.size > best.kinds.size || (kinds.size === best.kinds.size && grp.length > best.grp.length)) best = { grp, kinds };
  }
  if (!best) return null;
  let box = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  for (const h of best.grp) {
    if (h.x < box.minX) box.minX = h.x;
    if (h.x > box.maxX) box.maxX = h.x;
    if (h.y < box.minY) box.minY = h.y;
    if (h.y > box.maxY) box.maxY = h.y;
  }

  // 3. 罫線（水平・垂直の直線）を、位置ごとにまとめる
  const tol = Math.max(W, H) * 1e-5;
  const q = (v) => Math.round(v / (tol * 4));
  const hMap = new Map(), vMap = new Map(); // 位置キー → { at, iv: [[lo, hi]] }
  const push = (map, at, lo, hi) => {
    if (!(hi - lo > tol)) return;
    const k = q(at);
    let rec = map.get(k);
    if (!rec) { rec = { at, iv: [] }; map.set(k, rec); }
    rec.iv.push([lo, hi]);
  };
  for (const e of ents) {
    if (e.rawType !== "LINE" && e.rawType !== "LWPOLYLINE" && e.rawType !== "POLYLINE") continue;
    for (const prim of extractPrimitivesFromEntity(e)) {
      if (prim.type !== "LINE" || !prim.start || !prim.end) continue;
      const a = prim.start, b = prim.end;
      if (Math.abs(a.y - b.y) <= tol) push(hMap, (a.y + b.y) / 2, Math.min(a.x, b.x), Math.max(a.x, b.x));
      else if (Math.abs(a.x - b.x) <= tol) push(vMap, (a.x + b.x) / 2, Math.min(a.y, b.y), Math.max(a.y, b.y));
    }
  }
  const hLines = [...hMap.values()].sort((a, b) => a.at - b.at);
  const vLines = [...vMap.values()].sort((a, b) => a.at - b.at);
  // その位置の線が、区間 [lo, hi] の 97% 以上を覆っているか（線が交点で切れていても、つないで数える）
  const covers = (rec, lo, hi) => {
    const span = hi - lo;
    if (!(span > 0)) return true;
    const iv = rec.iv.map(([a, b]) => [Math.max(a, lo), Math.min(b, hi)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
    let covered = 0, cur = lo;
    for (const [a, b] of iv) { const s = Math.max(a, cur); if (b > s) { covered += b - s; cur = b; } }
    return covered >= span * 0.97;
  };
  const pad = Math.max(W, H) * 2e-4;
  // b を囲む罫線の四角（いちばん近いもの）。囲めなければ null
  const enclose = (b0) => {
    let b = b0;
    for (let iter = 0; iter < 40; iter++) {
      const top = hLines.find((r) => r.at >= b.maxY - pad && covers(r, b.minX, b.maxX));
      let bottom = null; for (let i = hLines.length - 1; i >= 0; i--) { const r = hLines[i]; if (r.at <= b.minY + pad && covers(r, b.minX, b.maxX)) { bottom = r; break; } }
      const right = vLines.find((r) => r.at >= b.maxX - pad && covers(r, b.minY, b.maxY));
      let left = null; for (let i = vLines.length - 1; i >= 0; i--) { const r = vLines[i]; if (r.at <= b.minX + pad && covers(r, b.minY, b.maxY)) { left = r; break; } }
      if (!top || !bottom || !right || !left) return null;
      const next = { minX: left.at, maxX: right.at, minY: bottom.at, maxY: top.at };
      const same = Math.abs(next.minX - b.minX) <= pad && Math.abs(next.maxX - b.maxX) <= pad &&
        Math.abs(next.minY - b.minY) <= pad && Math.abs(next.maxY - b.maxY) <= pad;
      b = next;
      if (same) return b;
    }
    return null;
  };
  box = enclose(box);
  if (!box) return null;

  // 3b. 見出しの欄だけでなく、値の欄（図番の番号・社名・氏名など）まで範囲を広げる。
  //     見出しの文字から作った四角は、「見出しの列」だけ・「見出しの行」だけで止まることがある。次の 2 つで広げる:
  //       (1) 四角の辺の途中を横切って外へ伸びている罫線がある → 表が続いているので、その罫線の端まで広げて囲み直す
  //           （四角の角を通る線＝図枠の線や表の外枠は数えない）
  //       (2) 右隣・下隣の 1 欄だけ: 上下（左右）の辺の線がどちらも先へ続き、その先に仕切りの線がある
  //           （1 行だけ・1 列だけの表題欄の、最後の値の欄）
  //     広げた先を罫線で囲めないとき・大きくなりすぎるときは、中途半端に外さず「見つからなかった」ことにする。
  const merged = (rec) => {
    if (rec.m) return rec.m;
    const iv = rec.iv.slice().sort((x, y) => x[0] - y[0]);
    const out = [];
    for (const [a, b] of iv) {
      if (out.length > 0 && a <= out[out.length - 1][1] + pad) { if (b > out[out.length - 1][1]) out[out.length - 1][1] = b; }
      else out.push([a, b]);
    }
    rec.m = out;
    return out;
  };
  const minOut = pad * 10;
  const tooBig = (b) => (b.maxX - b.minX) * (b.maxY - b.minY) > W * H * 0.3;
  const growCross = (b) => {
    const n = { ...b };
    for (const r of hLines) {
      if (r.at <= b.minY + pad || r.at >= b.maxY - pad) continue;
      for (const [a, z] of merged(r)) {
        if (!(z > b.minX + pad && a < b.maxX - pad)) continue; // 四角の中を通っていない
        if (z > b.maxX + minOut && z > n.maxX) n.maxX = z;
        if (a < b.minX - minOut && a < n.minX) n.minX = a;
      }
    }
    for (const r of vLines) {
      if (r.at <= b.minX + pad || r.at >= b.maxX - pad) continue;
      for (const [a, z] of merged(r)) {
        if (!(z > b.minY + pad && a < b.maxY - pad)) continue;
        if (z > b.maxY + minOut && z > n.maxY) n.maxY = z;
        if (a < b.minY - minOut && a < n.minY) n.minY = a;
      }
    }
    return (n.minX < b.minX || n.maxX > b.maxX || n.minY < b.minY || n.maxY > b.maxY) ? n : null;
  };
  // 辺の線（位置 at の線）が、区間 [lo, hi] を覆ったうえで、どこまで続いているか
  const reach = (lines, at, lo, hi) => {
    let ext = null;
    for (const r of lines) {
      if (Math.abs(r.at - at) > pad) continue;
      for (const [a, z] of merged(r)) {
        if (a <= lo + pad && z >= hi - pad) ext = ext ? [Math.min(ext[0], a), Math.max(ext[1], z)] : [a, z];
      }
    }
    return ext;
  };
  for (let g = 0; g < 20; g++) {
    const n = growCross(box);
    if (!n) break;
    if (tooBig(n)) return null;
    const nb = enclose(n);
    if (!nb) return null;
    box = nb;
  }
  { // (2) 右隣の 1 欄
    const t = reach(hLines, box.maxY, box.minX, box.maxX), bt = reach(hLines, box.minY, box.minX, box.maxX);
    if (t && bt && Math.min(t[1], bt[1]) > box.maxX + minOut) {
      const lim = Math.min(t[1], bt[1]) + pad;
      const nx = vLines.find((r) => r.at > box.maxX + minOut && r.at <= lim && covers(r, box.minY, box.maxY));
      if (nx) box = { ...box, maxX: nx.at };
    }
  }
  { // (2) 下隣の 1 欄
    const l = reach(vLines, box.minX, box.minY, box.maxY), rt = reach(vLines, box.maxX, box.minY, box.maxY);
    if (l && rt && Math.max(l[0], rt[0]) < box.minY - minOut) {
      const lim = Math.max(l[0], rt[0]) - pad;
      let nx = null;
      for (let i = hLines.length - 1; i >= 0; i--) { const r = hLines[i]; if (r.at < box.minY - minOut && r.at >= lim && covers(r, box.minX, box.maxX)) { nx = r; break; } }
      if (nx) box = { ...box, minY: nx.at };
    }
  }
  for (let g = 0; g < 20; g++) { // 隣の欄を足したあと、もう一度 (1)
    const n = growCross(box);
    if (!n) break;
    if (tooBig(n)) return null;
    const nb = enclose(n);
    if (!nb) return null;
    box = nb;
  }

  // 4. 大きすぎる範囲（図枠そのもの）は採用しない
  if (tooBig(box)) return null;
  if (!(box.maxX - box.minX > 0) || !(box.maxY - box.minY > 0)) return null;
  // 尺度の記載（決まった形の短い文字だけ。1 通りに決まらなければ渡さない）。
  //   「1:50」「S=1/50」「尺度 1/50」は尺度として読む。「1/3」だけの文字は、枚数（1/3 葉）かもしれないので読まない。
  const scaleSet = new Set();
  for (const e of ents) {
    if (e.rawType !== "TEXT" && e.rawType !== "MTEXT") continue;
    if (!isEntityInsideRegion(e, box)) continue;
    const s = String(e.text?.value ?? "").replace(/\\P/g, " ").replace(/[{}]/g, "").trim();
    if (s.length > 24) continue;
    let m = s.match(/^1\s*[:：]\s*(\d{1,4}(?:\.\d{1,2})?)$/);
    if (!m) m = s.match(/^(?:S|尺\s*度|縮\s*尺|SCALE)\s*[=＝:：]?\s*1\s*[:：\/／]\s*(\d{1,4}(?:\.\d{1,2})?)$/i);
    if (m) scaleSet.add(`1:${m[1]}`);
    else if (/^(?:(?:尺\s*度|縮\s*尺|SCALE)\s*[=＝:：]?\s*)?(?:NTS|N\.T\.S\.?|NON[-\s]?SCALE)$/i.test(s)) scaleSet.add("NTS（尺度なし）");
  }
  return { bbox: box, keywords: [...best.kinds], hitCount: best.grp.length, scaleText: scaleSet.size === 1 ? [...scaleSet][0] : "" };
}

/**
 * 範囲（長方形）の中に、図形がすっぽり入っているか。文字・点は、基準点が入っていれば「中」とみなす。
 */
export function isEntityInsideRegion(ent, region, tolRatio = 0.002) {
  if (!ent || !region) return false;
  const t = Math.max(region.maxX - region.minX, region.maxY - region.minY) * tolRatio;
  const g = ent.geometry;
  if ((ent.rawType === "TEXT" || ent.rawType === "MTEXT" || ent.rawType === "POINT") && g?.position) {
    return g.position.x >= region.minX - t && g.position.x <= region.maxX + t && g.position.y >= region.minY - t && g.position.y <= region.maxY + t;
  }
  const bb = getEntityBBox(ent);
  if (!bb) return false;
  return bb.minX >= region.minX - t && bb.maxX <= region.maxX + t && bb.minY >= region.minY - t && bb.maxY <= region.maxY + t;
}

/**
 * エンティティから線分・円弧セグメント配列を抽出（閉ループ構築用）
 */
export function extractPrimitivesFromEntity(ent) {
  const prims = [];
  if (!ent || !ent.geometry) return prims;
  const g = ent.geometry;
  const t = ent.rawType;

  if (t === "LINE" && g.start && g.end) {
    if (dist2D(g.start, g.end) > 1e-12) {
      prims.push({
        entityId: ent.entityId,
        type: "LINE",
        start: { x: g.start.x, y: g.start.y },
        end: { x: g.end.x, y: g.end.y }
      });
    }
  } else if (t === "ARC" && g.center && Number.isFinite(g.radius) && g.radius > 0) {
    const a1 = (g.startAngleDeg * Math.PI) / 180;
    const a2 = (g.endAngleDeg * Math.PI) / 180;
    const arcObj = {
      entityId: ent.entityId,
      type: "ARC",
      center: { x: g.center.x, y: g.center.y },
      radius: g.radius,
      startAngleDeg: g.startAngleDeg,
      endAngleDeg: g.endAngleDeg,
      cw: false,
      start: {
        x: g.center.x + g.radius * Math.cos(a1),
        y: g.center.y + g.radius * Math.sin(a1)
      },
      end: {
        x: g.center.x + g.radius * Math.cos(a2),
        y: g.center.y + g.radius * Math.sin(a2)
      }
    };
    arcObj.mid = computeArcMidPoint(arcObj);
    prims.push(arcObj);
  } else if ((t === "LWPOLYLINE" || t === "POLYLINE") && Array.isArray(g.vertices) && g.vertices.length >= 2) {
    const verts = g.vertices;
    const count = g.closed ? verts.length : verts.length - 1;
    for (let i = 0; i < count; i++) {
      const p1 = verts[i];
      const p2 = verts[(i + 1) % verts.length];
      if (dist2D(p1, p2) <= 1e-12) continue;
      if (p1.bulge && Math.abs(p1.bulge) > 1e-9) {
        const arc = bulgeToArc(p1, p2, p1.bulge);
        if (arc) {
          const arcObj = {
            entityId: ent.entityId,
            type: "ARC",
            center: arc.center,
            radius: arc.radius,
            startAngleDeg: arc.startAngleDeg,
            endAngleDeg: arc.endAngleDeg,
            cw: arc.cw,
            start: { x: p1.x, y: p1.y },
            end: { x: p2.x, y: p2.y }
          };
          arcObj.mid = computeArcMidPoint(arcObj);
          prims.push(arcObj);
          continue;
        }
      }
      prims.push({
        entityId: ent.entityId,
        type: "LINE",
        start: { x: p1.x, y: p1.y },
        end: { x: p2.x, y: p2.y }
      });
    }
  }
  return prims;
}

/**
 * エンティティから特徴点（端点・中心点・POINT位置）を取得（スナップ用）
 */
export function getSnapPoints(ent) {
  const pts = [];
  if (!ent || !ent.geometry) return pts;
  const g = ent.geometry;
  const t = ent.rawType;

  if (t === "LINE" && g.start && g.end) {
    pts.push({ x: g.start.x, y: g.start.y, kind: "端点" });
    pts.push({ x: g.end.x, y: g.end.y, kind: "端点" });
    pts.push({ x: (g.start.x + g.end.x) / 2, y: (g.start.y + g.end.y) / 2, kind: "中点" });
  } else if (t === "CIRCLE" && g.center) {
    pts.push({ x: g.center.x, y: g.center.y, kind: "円中心" });
    if (g.radius > 0) {
      pts.push({ x: g.center.x + g.radius, y: g.center.y, kind: "四半円点" });
      pts.push({ x: g.center.x - g.radius, y: g.center.y, kind: "四半円点" });
      pts.push({ x: g.center.x, y: g.center.y + g.radius, kind: "四半円点" });
      pts.push({ x: g.center.x, y: g.center.y - g.radius, kind: "四半円点" });
    }
  } else if (t === "ARC" && g.center && g.radius > 0) {
    pts.push({ x: g.center.x, y: g.center.y, kind: "円弧中心" });
    const a1 = (g.startAngleDeg * Math.PI) / 180;
    const a2 = (g.endAngleDeg * Math.PI) / 180;
    pts.push({ x: g.center.x + g.radius * Math.cos(a1), y: g.center.y + g.radius * Math.sin(a1), kind: "円弧端点" });
    pts.push({ x: g.center.x + g.radius * Math.cos(a2), y: g.center.y + g.radius * Math.sin(a2), kind: "円弧端点" });
  } else if ((t === "LWPOLYLINE" || t === "POLYLINE") && Array.isArray(g.vertices)) {
    for (const v of g.vertices) pts.push({ x: v.x, y: v.y, kind: "頂点" });
  } else if (t === "POINT" && g.position) {
    pts.push({ x: g.position.x, y: g.position.y, kind: "POINT" });
  }
  return pts;
}

/**
 * 選択エンティティ群に対して許容誤差 eps で重複除去・端点スナップ・閉ループ検証を実行
 */
export function validateAndBuildLoop(selectedEntities, eps) {
  if (!Number.isFinite(eps) || eps < 0) {
    return {
      valid: false,
      status: "INVALID_TOLERANCE",
      message: "許容誤差 ε は0以上の数値を明示指定してください。",
      primitives: [],
      duplicatesRemoved: 0,
      openEndpoints: [],
      branchEndpoints: [],
      orderedLoops: []
    };
  }

  if (selectedEntities.length === 1 && selectedEntities[0].rawType === "CIRCLE") {
    const c = selectedEntities[0];
    const item = {
      entityId: c.entityId,
      type: "CIRCLE",
      center: { x: c.geometry.center.x, y: c.geometry.center.y },
      radius: c.geometry.radius
    };
    return {
      valid: true,
      status: "CLOSED_CIRCLE",
      message: "単一の円（閉じた輪郭）として有効です。",
      primitives: [item],
      duplicatesRemoved: 0,
      openEndpoints: [],
      branchEndpoints: [],
      orderedLoops: [[item]]
    };
  }

  const rawPrims = [];
  for (const ent of selectedEntities) {
    rawPrims.push(...extractPrimitivesFromEntity(ent));
  }

  if (rawPrims.length === 0) {
    return {
      valid: false,
      status: "NO_PRIMITIVES",
      message: "輪郭構築に使用できる LINE / ARC / POLYLINE が選択されていません。",
      primitives: [],
      duplicatesRemoved: 0,
      openEndpoints: [],
      branchEndpoints: [],
      orderedLoops: []
    };
  }

  const uniquePrims = [];
  let duplicatesRemoved = 0;

  for (const p of rawPrims) {
    let isDup = false;
    for (const q of uniquePrims) {
      if (p.type !== q.type) continue;
      const sameDir = dist2D(p.start, q.start) <= eps && dist2D(p.end, q.end) <= eps;
      const revDir = dist2D(p.start, q.end) <= eps && dist2D(p.end, q.start) <= eps;
      if (!sameDir && !revDir) continue;
      if (p.type === "ARC") {
        if (dist2D(p.center, q.center) <= eps && Math.abs(p.radius - q.radius) <= eps) {
          isDup = true;
          break;
        }
      } else {
        isDup = true;
        break;
      }
    }
    if (isDup) duplicatesRemoved++;
    else uniquePrims.push(p);
  }

  const nodes = [];
  function getOrCreateNode(pt, primIndex, endName) {
    for (let i = 0; i < nodes.length; i++) {
      if (dist2D(nodes[i], pt) <= eps) {
        nodes[i].refs.push({ primIndex, endName });
        return i;
      }
    }
    const idx = nodes.length;
    nodes.push({ x: pt.x, y: pt.y, refs: [{ primIndex, endName }] });
    return idx;
  }

  const primNodes = uniquePrims.map((p, idx) => {
    const nStart = getOrCreateNode(p.start, idx, "start");
    const nEnd = getOrCreateNode(p.end, idx, "end");
    return { nStart, nEnd, prim: p };
  });

  const openEndpoints = [];
  const branchEndpoints = [];
  for (const n of nodes) {
    if (n.refs.length === 1) openEndpoints.push({ x: n.x, y: n.y, degree: 1 });
    else if (n.refs.length > 2) branchEndpoints.push({ x: n.x, y: n.y, degree: n.refs.length });
  }

  if (openEndpoints.length > 0 || branchEndpoints.length > 0) {
    const reasons = [];
    if (openEndpoints.length > 0) reasons.push(`未閉合の端点: ${openEndpoints.length} 箇所`);
    if (branchEndpoints.length > 0) reasons.push(`分岐（3本以上の合流）: ${branchEndpoints.length} 箇所`);
    return {
      valid: false,
      status: "OPEN_OR_BRANCHED",
      message: `閉ループ未成立（${reasons.join(" / ")}）。許容誤差 ε=${eps} での検証結果です。`,
      primitives: uniquePrims,
      duplicatesRemoved,
      openEndpoints,
      branchEndpoints,
      orderedLoops: []
    };
  }

  const visited = new Set();
  const orderedLoops = [];

  for (let i = 0; i < primNodes.length; i++) {
    if (visited.has(i)) continue;
    const loop = [];
    let currPrimIdx = i;
    let currFromNode = primNodes[i].nStart;
    let currToNode = primNodes[i].nEnd;
    const startNode = currFromNode;

    let guard = 0;
    while (guard++ <= primNodes.length + 2) {
      visited.add(currPrimIdx);
      const item = primNodes[currPrimIdx];
      const reversed = item.nStart !== currFromNode;
      loop.push({
        ...item.prim,
        reversed,
        snappedStart: { x: nodes[currFromNode].x, y: nodes[currFromNode].y },
        snappedEnd: { x: nodes[currToNode].x, y: nodes[currToNode].y }
      });

      if (currToNode === startNode) break;
      const nextRef = nodes[currToNode].refs.find((r) => !visited.has(r.primIndex));
      if (!nextRef) break;
      currPrimIdx = nextRef.primIndex;
      const nextItem = primNodes[currPrimIdx];
      currFromNode = currToNode;
      currToNode = nextItem.nStart === currFromNode ? nextItem.nEnd : nextItem.nStart;
    }
    orderedLoops.push(loop);
  }

  return {
    valid: orderedLoops.length === 1,
    status: orderedLoops.length === 1 ? "CLOSED_OK" : "MULTI_LOOP",
    message:
      orderedLoops.length === 1
        ? `閉ループ成立（セグメント数: ${uniquePrims.length}, 重複除外: ${duplicatesRemoved}, 許容誤差 ε=${eps}）`
        : `独立した閉ループが ${orderedLoops.length} 個検出されました（1パーツにつき1輪郭を選択してください）。`,
    primitives: uniquePrims,
    duplicatesRemoved,
    openEndpoints: [],
    branchEndpoints: [],
    orderedLoops
  };
}

/**
 * 1本クリックから許容差 eps 以内で連結する表示中要素をBFS自動追跡
 */
export function autoChainEntities(seedEntity, candidateEntities, eps) {
  if (!Number.isFinite(eps) || eps < 0) return [seedEntity.entityId];
  const seedPrims = extractPrimitivesFromEntity(seedEntity);
  if (seedPrims.length === 0) return [seedEntity.entityId];

  const entries = [];
  for (const ent of candidateEntities) {
    const prims = extractPrimitivesFromEntity(ent);
    if (prims.length === 0) continue;
    const endpoints = [];
    for (const p of prims) endpoints.push(p.start, p.end);
    entries.push({ entityId: ent.entityId, endpoints });
  }

  const visited = new Set([seedEntity.entityId]);
  const queue = [];
  const seedEntry = entries.find((e) => e.entityId === seedEntity.entityId);
  if (seedEntry) queue.push(seedEntry);

  while (queue.length > 0) {
    const curr = queue.shift();
    for (const other of entries) {
      if (visited.has(other.entityId)) continue;
      let connected = false;
      for (const pA of curr.endpoints) {
        for (const pB of other.endpoints) {
          if (dist2D(pA, pB) <= eps) {
            connected = true;
            break;
          }
        }
        if (connected) break;
      }
      if (connected) {
        visited.add(other.entityId);
        queue.push(other);
      }
    }
  }
  return Array.from(visited);
}

/**
 * 回転体（Revolve）の半断面検証
 * 前提条件: 軸は長さ>0のLINEであること。全頂点が軸の片側（|距離| <= eps は許容）に存在すること。
 */
export function validateRevolveHalfSection(loopResult, axisEntity, eps) {
  if (!axisEntity || axisEntity.rawType !== "LINE" || !axisEntity.geometry?.start || !axisEntity.geometry?.end) {
    return { valid: false, message: "回転軸として有効な LINE 要素が未選択です。" };
  }
  const p1 = axisEntity.geometry.start;
  const p2 = axisEntity.geometry.end;
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  const len = Math.hypot(dx, dy);
  if (len <= 1e-12) {
    return { valid: false, message: "選択された回転軸の長さが0です。" };
  }

  const signedDist = (pt) => ((pt.x - p1.x) * (-dy) + (pt.y - p1.y) * dx) / len;
  const samplePts = [];
  for (const prim of loopResult.primitives || []) {
    if (prim.type === "LINE") {
      samplePts.push(prim.start, prim.end);
    } else if (prim.type === "ARC") {
      samplePts.push(prim.start, prim.end);
      let delta = ((prim.endAngleDeg - prim.startAngleDeg) % 360 + 360) % 360;
      if (prim.cw) delta = -(((prim.startAngleDeg - prim.endAngleDeg) % 360 + 360) % 360);
      for (let k = 1; k < 8; k++) {
        const ang = ((prim.startAngleDeg + (delta * k) / 8) * Math.PI) / 180;
        samplePts.push({
          x: prim.center.x + prim.radius * Math.cos(ang),
          y: prim.center.y + prim.radius * Math.sin(ang)
        });
      }
    } else if (prim.type === "CIRCLE") {
      for (let k = 0; k < 16; k++) {
        const ang = (2 * Math.PI * k) / 16;
        samplePts.push({
          x: prim.center.x + prim.radius * Math.cos(ang),
          y: prim.center.y + prim.radius * Math.sin(ang)
        });
      }
    }
  }

  let hasPos = false;
  let hasNeg = false;
  let maxDist = 0;
  for (const pt of samplePts) {
    const d = signedDist(pt);
    if (Math.abs(d) > maxDist) maxDist = Math.abs(d);
    if (d > eps) hasPos = true;
    if (d < -eps) hasNeg = true;
  }

  if (hasPos && hasNeg) {
    return {
      valid: false,
      message: "エラー: 選択された断面が回転軸をまたいでいます。回転体には片側（半断面）のみを選択してください。"
    };
  }
  if (!hasPos && !hasNeg) {
    return {
      valid: false,
      message: "エラー: 断面の全頂点が回転軸上にあります（回転半径0）。"
    };
  }
  return {
    valid: true,
    side: hasPos ? "POSITIVE" : "NEGATIVE",
    maxRadiusRaw: maxDist,
    message: `半断面チェックOK（軸の片側のみ、最大図面半径=${maxDist.toFixed(4)}）`
  };
}

/**
 * 【B1】表示中幾何要素のBBoxをマージン m で膨張・Union-Findクラスタリングしてビュー候補枠を自動検出
 * 前提条件: 図枠・表題欄のレイヤーが事前にOFFになっていること。
 * 適用範囲: 異なる投影図間に 2*m 以上の余白があること。役割(role)は自動で確定せず常に CANDIDATE を返す。
 */
export function detectViewClusters(visibleEntities, margin, minEntityCount = 5) {
  if (!Number.isFinite(margin) || margin < 0) return [];
  const geomTypes = new Set(["LINE", "ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE", "SPLINE"]);
  const items = [];
  for (const ent of visibleEntities) {
    if (!geomTypes.has(ent.rawType)) continue;
    const b = getEntityBBox(ent);
    if (!b) continue;
    items.push({
      ent,
      minX: b.minX - margin,
      minY: b.minY - margin,
      maxX: b.maxX + margin,
      maxY: b.maxY + margin,
      rawBox: b
    });
  }
  const n = items.length;
  if (n === 0) return [];

  // Union-Find
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]];
      x = parent[x];
    }
    return x;
  };
  const unite = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  // X座標ソートによるスイープライン交差判定（O(n log n) 近くで高速動作）
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => items[a].minX - items[b].minX);
  for (let i = 0; i < n; i++) {
    const idxA = order[i];
    const A = items[idxA];
    for (let j = i + 1; j < n; j++) {
      const idxB = order[j];
      const B = items[idxB];
      if (B.minX > A.maxX) break;
      if (A.maxY >= B.minY && B.maxY >= A.minY) {
        unite(idxA, idxB);
      }
    }
  }

  const groups = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    let g = groups.get(r);
    if (!g) {
      g = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity, count: 0 };
      groups.set(r, g);
    }
    const rb = items[i].rawBox;
    if (rb.minX < g.minX) g.minX = rb.minX;
    if (rb.minY < g.minY) g.minY = rb.minY;
    if (rb.maxX > g.maxX) g.maxX = rb.maxX;
    if (rb.maxY > g.maxY) g.maxY = rb.maxY;
    g.count++;
  }

  // 見出し候補テキストを近傍（上端＋margin*2以内）から収集（あくまで参考ヒント、role自動確定はしない）
  const textEnts = visibleEntities.filter((e) => (e.rawType === "TEXT" || e.rawType === "MTEXT") && e.geometry?.position && e.text?.value);
  const titleHintsRe = /(平面図|正面図|側面図|上面図|底面図|背面図|断面|一覧|仕様|詳細|PLAN|FRONT|SIDE|SECTION|ELEVATION)/i;

  const clusters = [];
  for (const g of groups.values()) {
    if (g.count < minEntityCount) continue;
    const width = g.maxX - g.minX;
    const height = g.maxY - g.minY;
    const pad = Math.max(margin * 1.5, 8);
    const nearbyHints = [];
    for (const te of textEnts) {
      const p = te.geometry.position;
      if (p.x >= g.minX - pad && p.x <= g.maxX + pad && p.y >= g.minY - pad && p.y <= g.maxY + pad * 2.5) {
        const val = te.text.value.trim();
        if (titleHintsRe.test(val) && !nearbyHints.includes(val)) {
          nearbyHints.push(val);
        }
      }
    }
    clusters.push({
      bbox: { minX: g.minX, minY: g.minY, maxX: g.maxX, maxY: g.maxY, width, height },
      entityCount: g.count,
      area: width * height,
      titleHints: nearbyHints.slice(0, 3)
    });
  }

  clusters.sort((a, b) => b.area - a.area);
  return clusters;
}

/**
 * 指定ビュー枠内にある幾何要素の実寸バウンディングボックスを算出（mm換算）
 */
export function computeViewGeometryBoundsMm(viewDef, entities, filterFn) {
  if (!viewDef || !viewDef.bbox || !viewDef.unit || !(viewDef.scale > 0)) return null;
  const mmFactor = UNIT_TO_MM[viewDef.unit];
  if (!mmFactor) return null;

  const vb = viewDef.bbox;
  const geomTypes = new Set(["LINE", "ARC", "CIRCLE", "LWPOLYLINE", "POLYLINE"]);
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let count = 0;

  for (const ent of entities) {
    if (!geomTypes.has(ent.rawType)) continue;
    if (filterFn && !filterFn(ent)) continue;
    const eb = getEntityBBox(ent);
    if (!eb) continue;
    // 要素の中心がビュー枠内にあるものを対象
    const cx = (eb.minX + eb.maxX) / 2;
    const cy = (eb.minY + eb.maxY) / 2;
    if (cx < vb.minX || cx > vb.maxX || cy < vb.minY || cy > vb.maxY) continue;

    if (eb.minX < minX) minX = eb.minX;
    if (eb.minY < minY) minY = eb.minY;
    if (eb.maxX > maxX) maxX = eb.maxX;
    if (eb.maxY > maxY) maxY = eb.maxY;
    count++;
  }

  if (count === 0 || !Number.isFinite(minX)) return null;
  const kMm = viewDef.scale * mmFactor;
  return {
    count,
    rawWidth: maxX - minX,
    rawHeight: maxY - minY,
    widthMm: (maxX - minX) * kMm,
    heightMm: (maxY - minY) * kMm
  };
}

/**
 * 【B2】複数ビュー間の外形寸法整合チェック（XY平面 / XZ正面 / YZ側面）
 * 計算式: ΔW = |W_XY - W_XZ|, ΔD = |D_XY - D_YZ|, ΔH = |H_XZ - H_YZ|
 * 前提条件: 各ビューの単位・縮尺が確定し、直交投影であること。自動補正は行わない。
 */
export function checkMultiViewConsistency(views, entities, filterFn, toleranceMm = null) {
  const byRole = { XY: null, XZ: null, YZ: null };
  for (const v of views) {
    if ((v.role === "XY" || v.role === "XZ" || v.role === "YZ") && !byRole[v.role]) {
      byRole[v.role] = v;
    }
  }

  const bounds = {
    XY: byRole.XY ? computeViewGeometryBoundsMm(byRole.XY, entities, filterFn) : null,
    XZ: byRole.XZ ? computeViewGeometryBoundsMm(byRole.XZ, entities, filterFn) : null,
    YZ: byRole.YZ ? computeViewGeometryBoundsMm(byRole.YZ, entities, filterFn) : null
  };

  const pairs = [
    {
      key: "W",
      label: "幅 W (XY水平 vs XZ水平)",
      v1Name: byRole.XY?.name || "XY未確定",
      v2Name: byRole.XZ?.name || "XZ未確定",
      val1: bounds.XY ? bounds.XY.widthMm : null,
      val2: bounds.XZ ? bounds.XZ.widthMm : null
    },
    {
      key: "D",
      label: "奥行 D (XY垂直 vs YZ水平)",
      v1Name: byRole.XY?.name || "XY未確定",
      v2Name: byRole.YZ?.name || "YZ未確定",
      val1: bounds.XY ? bounds.XY.heightMm : null,
      val2: bounds.YZ ? bounds.YZ.widthMm : null
    },
    {
      key: "H",
      label: "高さ H (XZ垂直 vs YZ垂直)",
      v1Name: byRole.XZ?.name || "XZ未確定",
      v2Name: byRole.YZ?.name || "YZ未確定",
      val1: bounds.XZ ? bounds.XZ.heightMm : null,
      val2: bounds.YZ ? bounds.YZ.heightMm : null
    }
  ];

  const results = pairs.map((p) => {
    if (p.val1 === null || p.val2 === null) {
      return { ...p, diffMm: null, status: "UNAVAILABLE" };
    }
    const diffMm = Math.abs(p.val1 - p.val2);
    if (toleranceMm === null || toleranceMm === undefined || !Number.isFinite(toleranceMm) || toleranceMm < 0) {
      return { ...p, diffMm, status: "MEASURED" };
    }
    return { ...p, diffMm, status: diffMm <= toleranceMm ? "PASS" : "FAIL" };
  });

  return { bounds, results };
}

/**
 * 【B3】指定ビュー枠内（パディング込み）の TEXT/MTEXT から寸法・口径候補を抽出（未確定フラグ付き）
 */
export function extractDimensionCandidates(viewDef, entities, pad = 10) {
  if (!viewDef || !viewDef.bbox) return [];
  const vb = viewDef.bbox;
  const out = [];

  for (const ent of entities) {
    if ((ent.rawType !== "TEXT" && ent.rawType !== "MTEXT") || !ent.geometry?.position || !ent.text) continue;
    const p = ent.geometry.position;
    if (p.x < vb.minX - pad || p.x > vb.maxX + pad || p.y < vb.minY - pad || p.y > vb.maxY + pad) continue;

    const rawText = ent.text.value.replace(/\\P/g, " ").replace(/\{|\}/g, "").trim();
    if (!rawText) continue;

    // 数値・口径パターンの簡易分類（あくまで候補抽出、意味的対応は未確定）
    const numOnlyMatch = rawText.replace(/,/g, "").match(/^([+-]?\d+(?:\.\d+)?)$/);
    const diaMatch = rawText.match(/[φΦ⌀∅]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
    const nominalMatch = rawText.match(/(\d+(?:\.\d+)?)\s*(A|B|mm)\b/i);
    const threadMatch = rawText.match(/\bM(\d+(?:\.\d+)?)\b/);

    let kind = "TEXT";
    let numericValue = null;
    if (numOnlyMatch) {
      kind = "NUM";
      numericValue = parseFloat(numOnlyMatch[1]);
    } else if (diaMatch) {
      kind = "DIA";
      numericValue = parseFloat(diaMatch[1].replace(/,/g, ""));
    } else if (nominalMatch) {
      kind = "SPEC";
      numericValue = parseFloat(nominalMatch[1]);
    } else if (threadMatch) {
      kind = "BOLT";
      numericValue = parseFloat(threadMatch[1]);
    }

    out.push({
      entityId: ent.entityId,
      layer: ent.layer,
      rawText,
      kind,
      numericValue,
      position: { x: p.x, y: p.y },
      status: "UNCONFIRMED"
    });
  }

  // 上→下、左→右で整列
  out.sort((a, b) => (Math.abs(b.position.y - a.position.y) > 2 ? b.position.y - a.position.y : a.position.x - b.position.x));
  return out;
}

/**
 * 【B3】表領域（例: タンクノズル一覧表）内のTEXTを Y行クラスタ・X列順で構造化テーブル化
 * 前提条件: 行ごとにY座標が dyTol 以上離れていること。セル結合や空セルの勝手な推測補完は行わない。
 */
export function parseTableRegionTexts(viewDef, entities, dyTol = 3.0) {
  if (!viewDef || !viewDef.bbox || !(dyTol >= 0)) return { rows: [], totalTexts: 0 };
  const vb = viewDef.bbox;
  const items = [];

  for (const ent of entities) {
    if ((ent.rawType !== "TEXT" && ent.rawType !== "MTEXT") || !ent.geometry?.position || !ent.text) continue;
    const p = ent.geometry.position;
    if (p.x < vb.minX || p.x > vb.maxX || p.y < vb.minY || p.y > vb.maxY) continue;
    const txt = ent.text.value.replace(/\\P/g, " ").replace(/\{|\}/g, "").trim();
    if (!txt) continue;
    items.push({ entityId: ent.entityId, text: txt, x: p.x, y: p.y });
  }

  // Y降順（上→下）にソートして dyTol 以内を同一行へグルーピング
  items.sort((a, b) => b.y - a.y);
  const rows = [];
  for (const it of items) {
    let placed = false;
    for (const row of rows) {
      if (Math.abs(row.refY - it.y) <= dyTol) {
        row.cells.push(it);
        // 基準Yは平均ではなく先頭または移動平均（ここでは平均Yで安定化）
        row.refY = row.cells.reduce((acc, c) => acc + c.y, 0) / row.cells.length;
        placed = true;
        break;
      }
    }
    if (!placed) {
      rows.push({ refY: it.y, cells: [it] });
    }
  }

  rows.sort((a, b) => b.refY - a.refY);
  for (const row of rows) {
    row.cells.sort((a, b) => a.x - b.x);
  }

  return {
    viewId: viewDef.id,
    viewName: viewDef.name,
    dyTol,
    totalTexts: items.length,
    rowCount: rows.length,
    rows: rows.map((r, idx) => ({
      rowIndex: idx + 1,
      y: Number(r.refY.toFixed(3)),
      cells: r.cells.map((c) => ({
        entityId: c.entityId,
        text: c.text,
        x: Number(c.x.toFixed(3)),
        y: Number(c.y.toFixed(3))
      }))
    }))
  };
}


/**
 * 【Phase 4】ワンクリック整理用のおすすめ除外候補を推定（あくまで候補、ユーザーが手動変更可）
 */
export function suggestSmartFilterDefaults(parsedData) {
  const hideLayers = new Set();
  const hideLinetypes = new Set();
  const hideColors = new Set();
  const reasons = [];
  // 「外周枠らしい」条件には当たったが、外さなかったレイヤーとその理由（{ layer, why, message }）
  const notHidden = [];
  // 図枠・表題欄らしいが、レイヤー単位では外せないもの（共有レイヤーに配置されたブロックなど。{ kind, name, count, layers }）
  const suspects = [];

  if (!parsedData) return { hideLayers, hideLinetypes, hideColors, reasons, notHidden, suspects };

  const totalW = Math.max(parsedData.bbox?.width || 1, 1);
  const totalH = Math.max(parsedData.bbox?.height || 1, 1);
  // 英字の SHEET / T-BLOCK は、前が英字でないときだけ（TUBESHEET＝管板、OUTLETBLOCK などを巻き込まない）。
  // 「REV」「TB」単独は、REVOLVE・STB などに当たりやすいので入れていない。
  const frameNameRe = /(付図|図枠|表題|標題|タイトル|枠|客先|社名|改訂|TITLE|BORDER|FRAME|LOGO|HATCH|WAKU|FORMAT|(?:^|[^A-Z])(?:T-?BLOCK|SHEET))/i;

  for (const l of parsedData.layers || []) {
    if (frameNameRe.test(l.name)) {
      hideLayers.add(l.name);
      reasons.push(`レイヤー '${l.name}' (図枠/付図系名称)`);
    }
  }

  const layerSpanCount = new Map();
  const layersWithCircle = new Set();
  for (const ent of parsedData.entities || []) {
    if (ent.rawType === "CIRCLE" && ent.geometry?.center) layersWithCircle.add(ent.layer);
    if (ent.rawType !== "LINE" || !ent.geometry?.start || !ent.geometry?.end) continue;
    const dx = Math.abs(ent.geometry.end.x - ent.geometry.start.x);
    const dy = Math.abs(ent.geometry.end.y - ent.geometry.start.y);
    if (dx >= totalW * 0.88 || dy >= totalH * 0.88) {
      layerSpanCount.set(ent.layer, (layerSpanCount.get(ent.layer) || 0) + 1);
    }
  }

  for (const lt of parsedData.linetypes || []) {
    if (lt.linetype !== "CONTINUOUS") {
      hideLinetypes.add(lt.linetype);
    }
  }

  // 画面側の既定の表示条件（名前で外したレイヤー・CAD 側で OFF/フリーズのレイヤー・実線以外の線種を外す）に合わせて、
  // 「さらに extraHidden のレイヤーを外したとき」に表示される要素を求める。
  const cadHidden = new Set((parsedData.layers || []).filter((l) => l.isOff || l.isFrozen).map((l) => l.name));
  const visibleWith = (extraHidden) => (parsedData.entities || []).filter((e) => {
    const off = (name) => hideLayers.has(name) || cadHidden.has(name) || extraHidden.has(name);
    if (off(e.layer) || (e.ownerLayers || []).some(off)) return false;
    if (hideLinetypes.has(e.effectiveLinetype)) return false;
    return true;
  });
  const loopCountWith = (extraHidden) => detectAutoLoopsAndCircles(
    visibleWith(extraHidden).filter((e) => !(e.fromDimension || e.annotationOnly)), 0.05, true).loops.length;

  // 「図面の端から端まで届く線が 2 本以上ある、要素の少ないレイヤー」は外周枠とみなして外す。ただし次の場合は外さない:
  //   - そのレイヤーに円がある（枠ではなく、ノズル付きの本体外形である可能性が高い）
  //   - 外すと閉じた輪郭が 1 つも残らなくなる（枠の無い図面で、本体外形そのものを外してしまう）
  // 外さなかった場合は notHidden に理由を残す（黙って判断を変えない）。
  const spanHidden = new Set();
  for (const l of parsedData.layers || []) {
    if (!(l.count <= 20 && (layerSpanCount.get(l.name) || 0) >= 2 && !hideLayers.has(l.name))) continue;
    if (cadHidden.has(l.name)) continue; // CAD 側ですでに非表示。画面側で「CAD側でOFF/フリーズ」として外される
    if (layersWithCircle.has(l.name)) {
      notHidden.push({
        layer: l.name,
        why: "HAS_CIRCLES",
        message: `レイヤー '${l.name}' には図面の端から端まで届く線がありますが、円（ノズルなど）もあるため、外周枠としては外していません。`
      });
      continue;
    }
    const trial = new Set(spanHidden);
    trial.add(l.name);
    if (loopCountWith(trial) === 0 && loopCountWith(spanHidden) > 0) {
      notHidden.push({
        layer: l.name,
        why: "WOULD_LEAVE_NO_LOOP",
        message: `レイヤー '${l.name}' には図面の端から端まで届く線がありますが、外すと閉じた輪郭が 1 つも残らないため、外周枠としては外していません。`
      });
      continue;
    }
    spanHidden.add(l.name);
    reasons.push(`レイヤー '${l.name}' (図面外周枠と推定)`);
  }
  for (const name of spanHidden) hideLayers.add(name);

  // 図枠・表題欄らしい名前のブロックが、外されないレイヤーに配置されて表示される場合。
  // 外すかどうかはレイヤー単位なので、ほかの図形と共有しているレイヤーごと外すことはしない。
  // 代わりに suspects で知らせ、画面で「図枠らしいブロックが表示されています」と示せるようにする。
  const blockHits = new Map();
  for (const e of visibleWith(new Set())) {
    if (!Array.isArray(e.blockPath) || e.blockPath.length === 0) continue;
    for (const seg of e.blockPath) {
      // blockPath の要素は「ブロック名(配置した要素のID)」
      const cut = String(seg).lastIndexOf("(");
      const bName = cut > 0 ? String(seg).slice(0, cut) : String(seg);
      if (bName.startsWith("*") || !frameNameRe.test(bName)) continue; // *D# / *T# などの無名ブロックは対象外
      const hit = blockHits.get(bName) || { kind: "block", name: bName, count: 0, layers: new Set() };
      hit.count++;
      hit.layers.add(e.layer);
      blockHits.set(bName, hit);
      break;
    }
  }
  for (const hit of blockHits.values()) suspects.push({ kind: hit.kind, name: hit.name, count: hit.count, layers: Array.from(hit.layers) });

  return { hideLayers, hideLinetypes, hideColors, reasons, notHidden, suspects };
}

/**
 * 【Phase 4】表示中の線分・円弧・ポリライン・円から、
 *   [1] 完全閉ループ (L1, L2...) : 単純閉ループ(次数=2) ＋ 分岐あり成分の2-core外周サイクル
 *   [2] 単一円 (C1, C2...)       : CIRCLE要素
 *   [3] 未閉合・要確認 (U1, U2...) : 閉ループを形成しない線分群（未閉合端点座標付き）
 * を自動検出する。
 *
 * 前提条件: 端点スナップ許容誤差 eps >= 0（図面座標系・ユーザー明示指定）
 * 適用範囲: 図枠・寸法線・ハッチングが非表示になっている状態で最大の検出精度を発揮する
 */
export function detectAutoLoopsAndCircles(visibleEntities, eps = 0.05, includeBranchedOuter = true) {
  const result = {
    eps,
    loops: [],
    circles: [],
    unclosed: [],
    stats: { simpleCount: 0, outerBoundaryCount: 0, circleCount: 0, unclosedCount: 0 }
  };
  if (!Number.isFinite(eps) || eps < 0 || !Array.isArray(visibleEntities)) return result;

  const prims = [];
  const rawCircles = [];

  // 座標・半径が数字でない／無限大の要素は、節点を作れないので使わない
  //（通常は DXF 読み取り側で除かれている。ここでも守るのは、1 件混ざるだけで検出が終わらなくなるため）。
  const finitePt = (q) => Boolean(q) && Number.isFinite(q.x) && Number.isFinite(q.y);
  let maxAbsCoord = 0;
  for (const ent of visibleEntities) {
    if (ent.rawType === "CIRCLE" && ent.geometry?.center && ent.geometry?.radius > 0) {
      if (finitePt(ent.geometry.center) && Number.isFinite(ent.geometry.radius)) rawCircles.push(ent);
    } else if (["LINE", "ARC", "LWPOLYLINE", "POLYLINE"].includes(ent.rawType)) {
      for (const p of extractPrimitivesFromEntity(ent)) {
        if (!finitePt(p.start) || !finitePt(p.end)) continue;
        if (p.type === "ARC" && (!finitePt(p.center) || !Number.isFinite(p.radius))) continue;
        prims.push(p);
        maxAbsCoord = Math.max(maxAbsCoord, Math.abs(p.start.x), Math.abs(p.start.y), Math.abs(p.end.x), Math.abs(p.end.y));
      }
    }
  }

  rawCircles.sort((a, b) => (b.geometry.radius - a.geometry.radius) || (a.geometry.center.x - b.geometry.center.x));
  rawCircles.forEach((ent, idx) => {
    const c = ent.geometry.center;
    const r = ent.geometry.radius;
    result.circles.push({
      id: `C${idx + 1}`,
      kind: "CIRCLE",
      entityIds: [ent.entityId],
      center: { x: c.x, y: c.y },
      radiusRaw: r,
      diameterRaw: r * 2,
      bbox: { minX: c.x - r, minY: c.y - r, maxX: c.x + r, maxY: c.y + r, width: r * 2, height: r * 2 },
      layer: ent.layer,
      color: ent.effectiveColor,
      loop: [{
        entityId: ent.entityId,
        type: "CIRCLE",
        center: { x: c.x, y: c.y },
        radius: r
      }]
    });
  });
  result.stats.circleCount = result.circles.length;

  if (prims.length === 0) return result;

  // 端点の同一視（距離 eps 以内）: 格子ハッシュで近傍セルだけを調べる（全ノード総当たりの O(n²) を回避）。
  // 従来と同じく「eps 以内で最も先に登録されたノード」へ合流させる。
  const nodes = [];
  // 格子の大きさは eps 以上、かつ「最大座標の 10 億分の 1」以上にする。
  // 格子番号（座標 ÷ 格子の大きさ）が 2^53 を超えると ±1 が区別できなくなり、隣のセルを調べられない
  //（例: 世界座標 X=35,000,000 の図面で eps=0）。格子が eps より大きくても、隣接セルまで調べるので eps 以内の節点は必ず見つかる。
  const cellSize = Math.max(eps, 1e-9 * maxAbsCoord) || 1e-9;
  const nodeGrid = new Map();
  const NODE_CELL_OFFSETS = [-1, 0, 1];
  function getOrCreateNode(pt) {
    const ix = Math.floor(pt.x / cellSize), iy = Math.floor(pt.y / cellSize);
    let best = -1;
    // 「gx++」で回すと、格子番号が巨大なとき（1e308 ÷ eps など）に値が変わらず永久に終わらない。固定の差分で回す。
    for (const ox of NODE_CELL_OFFSETS) {
      for (const oy of NODE_CELL_OFFSETS) {
        const bucket = nodeGrid.get(`${ix + ox}_${iy + oy}`);
        if (!bucket) continue;
        for (const ni of bucket) {
          if ((best === -1 || ni < best) && dist2D(nodes[ni], pt) <= eps) best = ni;
        }
      }
    }
    if (best !== -1) return best;
    const idx = nodes.length;
    nodes.push({ x: pt.x, y: pt.y });
    const key = `${ix}_${iy}`;
    const bucket = nodeGrid.get(key);
    if (bucket) bucket.push(idx); else nodeGrid.set(key, [idx]);
    return idx;
  }

  // 重複エッジの除去。同じ2ノード間でも「別の円弧」（半円2本で円、弦＋弧のD形など）は残す。
  // 円弧の同一判定: 半径差と円弧中点の距離がともに許容差以内（＝二重作図）。
  const edges = [];
  const edgesByPair = new Map();
  for (const p of prims) {
    const u = getOrCreateNode(p.start);
    const v = getOrCreateNode(p.end);
    if (u === v) continue;
    const pairKey = `${Math.min(u, v)}_${Math.max(u, v)}`;
    const list = edgesByPair.get(pairKey) || [];
    let dup = false;
    for (const q of list) {
      if (p.type !== q.type) continue;
      if (p.type === "LINE") { dup = true; break; }
      const tol = Math.max(eps * 2, Math.min(p.radius, q.radius) * 0.01);
      if (Math.abs(p.radius - q.radius) <= tol && p.mid && q.mid && dist2D(p.mid, q.mid) <= tol) { dup = true; break; }
    }
    if (dup) continue;
    list.push(p);
    edgesByPair.set(pairKey, list);
    edges.push({ u, v, prim: p });
  }

  const adj = Array.from({ length: nodes.length }, () => []);
  edges.forEach((e, ei) => {
    adj[e.u].push({ nb: e.v, ei });
    adj[e.v].push({ nb: e.u, ei });
  });

  const visitedEdge = new Uint8Array(edges.length);
  const detectedLoopEntries = [];
  const unclosedEntries = [];

  function normAngle(rad) {
    const twoPi = Math.PI * 2;
    return ((rad % twoPi) + twoPi) % twoPi;
  }

  function traceOuterBoundary(coreNodesSet, coreAdj) {
    const coreNodes = Array.from(coreNodesSet);
    if (coreNodes.length < 3) return null;
    let start = coreNodes[0];
    for (const nn of coreNodes) {
      if (
        nodes[nn].x < nodes[start].x - 1e-9 ||
        (Math.abs(nodes[nn].x - nodes[start].x) <= 1e-9 && nodes[nn].y < nodes[start].y)
      ) {
        start = nn;
      }
    }

    const firstNbrs = coreAdj.get(start) || [];
    if (firstNbrs.length < 2) return null;

    let bestFirst = null;
    let bestAng = Infinity;
    for (const item of firstNbrs) {
      const a = Math.atan2(nodes[item.nb].y - nodes[start].y, nodes[item.nb].x - nodes[start].x);
      const key = normAngle(a + Math.PI / 2);
      if (key < bestAng) {
        bestAng = key;
        bestFirst = item;
      }
    }
    if (!bestFirst) return null;

    const pathEdges = [bestFirst.ei];
    let prev = start;
    let curr = bestFirst.nb;
    const visitedDir = new Set([`${start}_${bestFirst.ei}`]);
    const maxSteps = coreNodes.length * 4 + 20;

    for (let step = 0; step < maxSteps; step++) {
      if (curr === start) return pathEdges;
      const backAng = Math.atan2(nodes[prev].y - nodes[curr].y, nodes[prev].x - nodes[curr].x);
      const nbrs = coreAdj.get(curr) || [];
      if (nbrs.length === 0) return null;

      let chosen = null;
      let bestCcw = Infinity;
      for (const item of nbrs) {
        const a = Math.atan2(nodes[item.nb].y - nodes[curr].y, nodes[item.nb].x - nodes[curr].x);
        let ccw = normAngle(a - backAng);
        if (ccw < 1e-7) ccw = Math.PI * 2;
        if (ccw < bestCcw) {
          bestCcw = ccw;
          chosen = item;
        }
      }
      if (!chosen) return null;
      const dKey = `${curr}_${chosen.ei}`;
      if (visitedDir.has(dKey)) return null;
      visitedDir.add(dKey);
      pathEdges.push(chosen.ei);
      prev = curr;
      curr = chosen.nb;
    }
    return null;
  }

  function buildLoopRecordFromEdgeIndices(edgeIdxList, loopType) {
    const entIdSet = new Set();
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

    for (const ei of edgeIdxList) {
      const e = edges[ei];
      entIdSet.add(e.prim.entityId);
      for (const p of [nodes[e.u], nodes[e.v]]) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      if (e.prim.type === "ARC") {
        // 円弧が通過する軸極値点（0/90/180/270°）まで含めて外形寸法を求める
        for (const m of arcExtremePoints(e.prim)) {
          if (m.x < minX) minX = m.x;
          if (m.y < minY) minY = m.y;
          if (m.x > maxX) maxX = m.x;
          if (m.y > maxY) maxY = m.y;
        }
      }
    }

    const localAdj = new Map();
    for (const ei of edgeIdxList) {
      const e = edges[ei];
      if (!localAdj.has(e.u)) localAdj.set(e.u, []);
      if (!localAdj.has(e.v)) localAdj.set(e.v, []);
      localAdj.get(e.u).push({ nb: e.v, ei });
      localAdj.get(e.v).push({ nb: e.u, ei });
    }
    for (const arr of localAdj.values()) {
      if (arr.length !== 2) return null;
    }

    const orderedLoop = [];
    const used = new Set();
    const startEdgeIdx = edgeIdxList[0];
    let currFrom = edges[startEdgeIdx].u;
    let currTo = edges[startEdgeIdx].v;
    const startNode = currFrom;
    let currEi = startEdgeIdx;

    let guard = 0;
    while (guard++ <= edgeIdxList.length + 2) {
      used.add(currEi);
      const e = edges[currEi];
      const reversed = e.u !== currFrom;
      orderedLoop.push({
        ...e.prim,
        reversed,
        snappedStart: { x: nodes[currFrom].x, y: nodes[currFrom].y },
        snappedEnd: { x: nodes[currTo].x, y: nodes[currTo].y }
      });
      if (currTo === startNode) break;
      const next = (localAdj.get(currTo) || []).find((x) => !used.has(x.ei));
      if (!next) return null;
      currEi = next.ei;
      currFrom = currTo;
      currTo = next.nb;
    }

    if (used.size !== edgeIdxList.length) return null;
    // 2セグメントの閉図形は、少なくとも一方が円弧の場合のみ有効（半円2本の円・弦＋弧のD形）
    if (orderedLoop.length < 2 || (orderedLoop.length === 2 && !orderedLoop.some((sg) => sg.type === "ARC"))) return null;

    const widthRaw = maxX - minX;
    const heightRaw = maxY - minY;
    // 面積 = 弦でつないだ多角形（靴ひも公式）＋ 各円弧の弓形部分 r²(θ - sinθ)/2（向き付き）
    let area2 = 0;
    for (const seg of orderedLoop) {
      area2 += seg.snappedStart.x * seg.snappedEnd.y - seg.snappedEnd.x * seg.snappedStart.y;
      if (seg.type === "ARC" && seg.radius > 0) {
        const th = (arcSweepDeg(seg) * Math.PI) / 180;
        const travCcw = Boolean(seg.cw) === Boolean(seg.reversed);
        area2 += (travCcw ? 1 : -1) * seg.radius * seg.radius * (th - Math.sin(th));
      }
    }
    const areaRaw = Math.abs(area2) / 2;

    return {
      kind: "LOOP",
      loopType,
      entityIds: Array.from(entIdSet),
      segmentCount: orderedLoop.length,
      bbox: { minX, minY, maxX, maxY, width: widthRaw, height: heightRaw },
      center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
      widthRaw,
      heightRaw,
      areaRaw,
      // 外周にまとめたとき使わなかった内側の辺の本数（区画線・共有している壁など）。単純な閉ループでは 0。
      droppedInnerEdges: 0,
      loop: orderedLoop
    };
  }

  for (let ei = 0; ei < edges.length; ei++) {
    if (visitedEdge[ei]) continue;
    const compEdges = [];
    const compNodes = new Set();
    const q = [ei];
    visitedEdge[ei] = 1;

    while (q.length > 0) {
      const ce = q.pop();
      compEdges.push(ce);
      const { u, v } = edges[ce];
      compNodes.add(u);
      compNodes.add(v);
      for (const nn of [u, v]) {
        for (const item of adj[nn]) {
          if (!visitedEdge[item.ei]) {
            visitedEdge[item.ei] = 1;
            q.push(item.ei);
          }
        }
      }
    }

    const degrees = Array.from(compNodes).map((nn) => adj[nn].length);
    const allDeg2 = degrees.every((d) => d === 2);

    if (allDeg2 && compEdges.length >= 2) {
      const rec = buildLoopRecordFromEdgeIndices(compEdges, "SIMPLE_CLOSED");
      if (rec) {
        detectedLoopEntries.push(rec);
        result.stats.simpleCount++;
        continue;
      }
    }

    let extractedOuter = false;
    if (includeBranchedOuter && compEdges.length >= 3) {
      const coreAdj = new Map();
      const degMap = new Map();
      for (const nn of compNodes) {
        const list = adj[nn].map((x) => ({ ...x }));
        coreAdj.set(nn, list);
        degMap.set(nn, list.length);
      }
      const pruneQ = [];
      for (const [nn, d] of degMap.entries()) {
        if (d <= 1) pruneQ.push(nn);
      }
      const removedNodes = new Set();
      while (pruneQ.length > 0) {
        const nn = pruneQ.pop();
        if (removedNodes.has(nn)) continue;
        removedNodes.add(nn);
        for (const item of coreAdj.get(nn) || []) {
          if (removedNodes.has(item.nb)) continue;
          const nd = (degMap.get(item.nb) || 0) - 1;
          degMap.set(item.nb, nd);
          if (nd <= 1) pruneQ.push(item.nb);
        }
      }

      const activeCoreNodes = new Set();
      const filteredAdj = new Map();
      for (const nn of compNodes) {
        if (removedNodes.has(nn)) continue;
        const kept = (coreAdj.get(nn) || []).filter((x) => !removedNodes.has(x.nb));
        if (kept.length >= 2) {
          activeCoreNodes.add(nn);
          filteredAdj.set(nn, kept);
        }
      }

      if (activeCoreNodes.size >= 3) {
        const obEdges = traceOuterBoundary(activeCoreNodes, filteredAdj);
        if (obEdges && obEdges.length >= 3) {
          const rec = buildLoopRecordFromEdgeIndices(obEdges, "OUTER_BOUNDARY");
          if (rec) {
            // 枝を払った後に残った辺のうち、外周に使わなかったもの＝外周の内側にある区画線など。
            // どの輪郭を出すかは変えず、「内側に線がある」ことだけを記録する（画面で「区画線あり」と示せるように）。
            const coreEdges = new Set();
            for (const list of filteredAdj.values()) for (const item of list) coreEdges.add(item.ei);
            rec.droppedInnerEdges = Math.max(0, coreEdges.size - new Set(obEdges).size);
            detectedLoopEntries.push(rec);
            result.stats.outerBoundaryCount++;
            extractedOuter = true;
          }
        }
      }
    }

    if (!extractedOuter) {
      const entIds = Array.from(new Set(compEdges.map((x) => edges[x].prim.entityId)));
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      const openEndpoints = [];
      for (const nn of compNodes) {
        const p = nodes[nn];
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
        if (adj[nn].length === 1) openEndpoints.push({ x: p.x, y: p.y });
      }
      unclosedEntries.push({
        kind: "UNCLOSED",
        entityIds: entIds,
        segmentCount: compEdges.length,
        openEndpoints,
        bbox: { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY },
        center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
        widthRaw: maxX - minX,
        heightRaw: maxY - minY
      });
    }
  }

  detectedLoopEntries.sort((a, b) => (b.areaRaw - a.areaRaw) || (b.widthRaw * b.heightRaw - a.widthRaw * a.heightRaw));
  detectedLoopEntries.forEach((item, idx) => { item.id = `L${idx + 1}`; });
  result.loops = detectedLoopEntries;

  unclosedEntries.sort((a, b) => (b.segmentCount * (b.widthRaw + b.heightRaw)) - (a.segmentCount * (a.widthRaw + a.heightRaw)));
  unclosedEntries.forEach((item, idx) => { item.id = `U${idx + 1}`; });
  result.unclosed = unclosedEntries;
  result.stats.unclosedCount = unclosedEntries.length;

  return result;
}

/**
 * 【Phase 4】表示中TEXTから代表的な寸法・高さ数値の候補ボタン一覧を重複除去して抽出
 */
export function extractQuickNumericCandidates(entities) {
  const map = new Map();
  for (const ent of entities || []) {
    if ((ent.rawType !== "TEXT" && ent.rawType !== "MTEXT") || !ent.text?.value) continue;
    const raw = ent.text.value.replace(/\\P/g, " ").replace(/\{|\}/g, "").trim();
    if (!raw) continue;

    const matches = [];
    const cleanNum = raw.replace(/,/g, "");
    if (/^\d+(?:\.\d+)?$/.test(cleanNum)) {
      matches.push({ val: parseFloat(cleanNum), label: raw });
    } else {
      const hMatch = raw.match(/(?:H|高さ|長さ|幅)\s*[=:：]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/i);
      if (hMatch) matches.push({ val: parseFloat(hMatch[1].replace(/,/g, "")), label: raw.slice(0, 18) });
      const dMatch = raw.match(/[φΦ⌀]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
      if (dMatch) matches.push({ val: parseFloat(dMatch[1].replace(/,/g, "")), label: raw.slice(0, 18) });
    }

    for (const m of matches) {
      if (!Number.isFinite(m.val) || m.val <= 0 || m.val > 100000) continue;
      const key = String(m.val);
      if (!map.has(key)) {
        map.set(key, { value: m.val, sourceText: m.label, count: 1, entityId: ent.entityId });
      } else {
        map.get(key).count++;
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => b.value - a.value)
    .slice(0, 32);
}



/**
 * 【V6】同心円およびフランジボルト穴リングを1つのノズル/円グループ (N1, N2...) へ統合
 *
 * 計算ロジック・前提条件:
 *   1. 同心判定: 中心距離 d <= max(2*eps, 0.08 * min(R_parent, R_child)) を同一中心リングとして統合。
 *      （小さい方の半径で判定する。大きい方で判定すると、丸いタンク(R=1500)の中心から 36 ずれたノズルまで「同心」になる）
 *   2. ボルト穴リング判定: R_child <= 0.25 * R_parent かつ 0.45*R_parent <= d <= 0.96*R_parent の小円群のうち、
 *      半径・中心距離がともに ±18% 以内で一致する小円が 4個以上 揃う場合のみ「フランジのボルト穴群」として統合する。
 *      さらに次をすべて満たすこと（丸いタンクに載ったノズルをボルト穴と読まないため）:
 *        a. PCD 半径が中央値の ±3%、穴の半径が中央値の ±5% にそろっている（そろわない円は穴に数えない）
 *        b. 穴とみなす円が、自分と同心の別の円（ノズルの内径など）を持たない
 *        c. 角度の間隔が等間隔（最小間隔の整数倍。欠けた穴は許す。ずれは間隔の ±10% まで）で、1 周分の穴数の半分以上が描かれている
 *        d. 穴とみなす円が、親より小さい別の円（同心でない）のボルト穴位置に載っていない（その小さい円の穴として扱う）
 *   3. 許容差に使う eps は、円の半径の 20% で頭打ちにする（メートル単位の図面で eps=0.05 が円より大きくなる場合の誤統合を防ぐ）。
 *   適用範囲: 溢れ防止槽(φ355等)の内部に置かれた異径の独立ノズル(100A/50A/32A等)は4個以上の等径リングを作らないため、
 *            誤統合されず独立した N グループとして保持される。
 */
export function clusterNozzleCircles(rawCircles, eps = 0.05) {
  if (!Array.isArray(rawCircles) || rawCircles.length === 0) return [];

  // 【V7修正】重複作図された同一円（中心距離・半径差がともに許容差以内）を事前に1個へ統合し、ボルト穴の過剰カウント(例: 8穴→9穴)を防止
  // eps は図面単位の絶対値。円が小さい図面（メートル単位など）では eps の方が円より大きくなり、
  // 「同じ円」「同心」の判定が別の円まで巻き込む。円の半径の 20% を上限にして使う（mm 単位の通常の図面では従来と同じ値になる）。
  const epsFor = (r) => Math.min(eps * 2, r * 0.2);
  const uniqueCircles = [];
  for (const c of rawCircles) {
    const cc = c.geometry?.center;
    const cr = c.geometry?.radius;
    if (!cc || !(cr > 0) || !Number.isFinite(cr) || !Number.isFinite(cc.x) || !Number.isFinite(cc.y)) continue;
    let isDup = false;
    for (const u of uniqueCircles) {
      const minR = Math.min(cr, u.geometry.radius);
      const tol = Math.max(epsFor(minR), minR * 0.03);
      // 半径か X 座標が許容差より離れていれば別の円（円が多い図面で距離計算の大半を省く。判定結果は変わらない）
      if (Math.abs(cr - u.geometry.radius) > tol || Math.abs(cc.x - u.geometry.center.x) > tol) continue;
      if (dist2D(cc, u.geometry.center) <= tol && Math.abs(cr - u.geometry.radius) <= tol) {
        isDup = true;
        break;
      }
    }
    if (!isDup) uniqueCircles.push(c);
  }

  const sorted = [...uniqueCircles].sort(
    (a, b) => (b.geometry.radius - a.geometry.radius) || (a.geometry.center.x - b.geometry.center.x)
  );
  const used = new Uint8Array(sorted.length);
  const groups = [];
  // 「自分と同心の別の円を持つか」（ボルト穴の確認 b 用）。同じ円を何度も調べないよう結果を覚えておく
  // 全部の円を総当たりしないよう、中心の X 座標順に並べた一覧から近い円だけを調べる（許容差は最大でも半径の 20%）
  const ownConcentricMemo = new Map();
  let circlesByX = null;
  const hasOwnConcentric = (bEnt) => {
    if (ownConcentricMemo.has(bEnt)) return ownConcentricMemo.get(bEnt);
    if (!circlesByX) circlesByX = [...sorted].sort((a, b) => a.geometry.center.x - b.geometry.center.x);
    const bc = bEnt.geometry.center;
    const reach = bEnt.geometry.radius * 0.2;
    let lo = 0, hi = circlesByX.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (circlesByX[mid].geometry.center.x < bc.x - reach) lo = mid + 1; else hi = mid;
    }
    let found = false;
    for (let q = lo; q < circlesByX.length && circlesByX[q].geometry.center.x <= bc.x + reach; q++) {
      const o = circlesByX[q];
      if (o === bEnt) continue;
      const minR = Math.min(o.geometry.radius, bEnt.geometry.radius);
      if (dist2D(o.geometry.center, bc) <= Math.max(epsFor(minR), minR * 0.08)) { found = true; break; }
    }
    ownConcentricMemo.set(bEnt, found);
    return found;
  };
  // 円 bEnt が「ボルト穴の位置」に載っている円の一覧（確認 d 用）。親より小さい別の円のボルト穴位置にある円は、
  // その小さい円（タンク上のノズルのフランジ）の穴であって、大きい円（タンク本体）の穴ではない。
  const hostMemo = new Map();
  const boltHostsOf = (bEnt) => {
    if (hostMemo.has(bEnt)) return hostMemo.get(bEnt);
    const br = bEnt.geometry.radius;
    const hosts = [];
    // sorted は半径の大きい順。穴の 4 倍以上の半径を持つ円（先頭側）だけが対象
    for (let q = 0; q < sorted.length && sorted[q].geometry.radius * 0.25 >= br; q++) {
      const qr = sorted[q].geometry.radius;
      const dq = dist2D(sorted[q].geometry.center, bEnt.geometry.center);
      if (dq >= qr * 0.45 && dq <= qr * 0.96 && dq + br <= qr + Math.max(epsFor(br), qr * 0.05)) hosts.push(sorted[q]);
    }
    hostMemo.set(bEnt, hosts);
    return hosts;
  };

  for (let i = 0; i < sorted.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const parent = sorted[i];
    const pc = parent.geometry.center;
    const pr = parent.geometry.radius;

    const concentric = [parent];
    const candBolts = [];

    for (let j = i + 1; j < sorted.length; j++) {
      if (used[j]) continue;
      const ch = sorted[j];
      const cc = ch.geometry.center;
      const cr = ch.geometry.radius;
      // 同心: 小さい方の円（cr <= pr）の半径を基準にする
      const concTol = Math.max(epsFor(cr), cr * 0.08);
      // 同心にもボルト穴候補にもなり得ない円は、距離を計算せずに飛ばす（判定結果は変わらない）
      if (cr > pr * 0.25 && Math.abs(cc.x - pc.x) > concTol) continue;
      const d = dist2D(pc, cc);

      if (d <= concTol) {
        used[j] = 1;
        concentric.push(ch);
      } else if (
        cr <= pr * 0.25 &&
        d >= pr * 0.45 &&
        d <= pr * 0.96 &&
        d + cr <= pr + Math.max(eps * 2, pr * 0.05)
      ) {
        candBolts.push({ j, ent: ch, d, r: cr });
      }
    }

    // ボルト穴リング（4個以上のほぼ同径・同PCD円群）のみを親フランジへ吸収＋同一角度重複(5度以内)を除外
    const bolts = [];
    const localUsed = new Set();
    const triedTight = new Set(); // 確認 a〜d で不合格になった集まりの円。同じ集まりを起点を変えて何度も調べ直さない
    for (let a = 0; a < candBolts.length; a++) {
      if (localUsed.has(a) || triedTight.has(a)) continue;
      const ca = candBolts[a];
      const ring = [a];
      for (let b = a + 1; b < candBolts.length; b++) {
        if (localUsed.has(b)) continue;
        const cb = candBolts[b];
        if (
          Math.abs(cb.r - ca.r) <= Math.max(eps, ca.r * 0.18) &&
          Math.abs(cb.d - ca.d) <= Math.max(eps * 2, ca.d * 0.18)
        ) {
          ring.push(b);
        }
      }
      if (ring.length < 4) continue;

      // --- ボルト穴らしさの確認（a〜d。満たさなければ吸収せず、それぞれ独立した円として残す）---
      // a. 本物のボルト穴は同じ PCD 上の同じ径。中央値にそろっている円だけを穴の候補にする
      const median = (vals) => { const sv = [...vals].sort((x, y) => x - y); return sv[Math.floor(sv.length / 2)]; };
      const dMed = median(ring.map((k) => candBolts[k].d));
      const rMed = median(ring.map((k) => candBolts[k].r));
      const dTol = Math.max(epsFor(rMed), dMed * 0.03);
      const rTol = Math.max(epsFor(rMed) * 0.5, rMed * 0.05);
      // b. 自分と同心の別の円を持つ円は、それ自体がノズル（内径＋フランジ外径など）なので穴ではない
      // d. この親より小さい、同心でない別の円のボルト穴位置にある円は、その小さい円の穴なので取らない
      const belongsToSmaller = (bEnt) => boltHostsOf(bEnt).some((q) =>
        q.geometry.radius < pr && dist2D(q.geometry.center, pc) > Math.max(epsFor(q.geometry.radius), q.geometry.radius * 0.08));
      const tight = ring.filter((k) => Math.abs(candBolts[k].d - dMed) <= dTol && Math.abs(candBolts[k].r - rMed) <= rTol);
      const members = tight.length >= 4 ? tight.filter((k) => !hasOwnConcentric(candBolts[k].ent) && !belongsToSmaller(candBolts[k].ent)) : [];
      if (members.length < 4) {
        for (const k of tight) triedTight.add(k);
        continue;
      }

      // 同一角度の重複(5度以内)を除外
      const seenAngles = [];
      const ringBolts = [];
      for (const k of members) {
        const bEnt = candBolts[k].ent;
        const ang = ((Math.atan2(bEnt.geometry.center.y - pc.y, bEnt.geometry.center.x - pc.x) * 180) / Math.PI + 360) % 360;
        const dupAng = seenAngles.some((ua) => Math.min(Math.abs(ang - ua), 360 - Math.abs(ang - ua)) < 5.0);
        if (!dupAng) {
          seenAngles.push(ang);
          ringBolts.push(candBolts[k]);
        }
      }
      // c. 等間隔か: 隣り合う角度の差が、最小の差から決まる間隔（360°/N）の整数倍になっていること
      //    （一部の穴が他の図形に隠れて欠けている場合は許す。不ぞろいに並んだ円は穴ではない）
      const angs = [...seenAngles].sort((x, y) => x - y);
      const gaps = angs.map((av, idx) => (idx + 1 < angs.length ? angs[idx + 1] - av : angs[0] + 360 - av));
      //    さらに、その間隔で 1 周したときの穴数 N の半分以上が実際に描かれていること（まばらな円の偶然の一致を除く）
      const minGap = gaps.reduce((m, gp) => Math.min(m, gp), 360);
      const holeCountFull = Math.max(1, Math.round(360 / minGap));
      const pitch = 360 / holeCountFull;
      const evenPitch = angs.length >= 3 && angs.length * 2 >= holeCountFull &&
        gaps.every((gp) => Math.abs(gp - Math.max(1, Math.round(gp / pitch)) * pitch) <= pitch * 0.1);
      if (!evenPitch) {
        for (const k of tight) triedTight.add(k);
        continue;
      }

      for (const k of members) {
        localUsed.add(k);
        used[candBolts[k].j] = 1;
      }
      for (const rb of ringBolts) bolts.push(rb);
    }

    const memberEnts = [...concentric, ...bolts.map((b) => b.ent)];
    const boltHoleCount = bolts.length;
    const pcdRaw = boltHoleCount > 0
      ? (bolts.reduce((acc, b) => acc + b.d, 0) / boltHoleCount) * 2
      : null;
    const boltDiaRaw = boltHoleCount > 0
      ? (bolts.reduce((acc, b) => acc + b.r, 0) / boltHoleCount) * 2
      : null;

    groups.push({
      kind: "NOZZLE_GROUP",
      center: { x: pc.x, y: pc.y },
      radiusRaw: pr,
      diameterRaw: pr * 2,
      concentricCount: concentric.length,
      boltHoleCount,
      pcdRaw,
      boltDiaRaw,
      totalCircleCount: memberEnts.length,
      entityIds: memberEnts.map((e) => e.entityId),
      parentEntityId: parent.entityId,
      layer: parent.layer,
      color: parent.effectiveColor,
      bbox: {
        minX: pc.x - pr,
        minY: pc.y - pr,
        maxX: pc.x + pr,
        maxY: pc.y + pr,
        width: pr * 2,
        height: pr * 2
      },
      loop: [{
        entityId: parent.entityId,
        type: "CIRCLE",
        center: { x: pc.x, y: pc.y },
        radius: pr
      }]
    });
  }

  groups.sort((a, b) => (b.boltHoleCount - a.boltHoleCount) || (b.diameterRaw - a.diameterRaw) || (a.center.x - b.center.x));
  groups.forEach((g, idx) => { g.id = `N${idx + 1}`; });
  return groups;
}

/**
 * 【V8】複数の円弧 (ARC) から構成された円（ヒンジ等で一部切れたマンホール φ500 等）を検出する
 * 計算ロジック・前提条件:
 *   - 中心距離および半径差がともに tol = max(2*eps, 0.03*r) 以内の ARC を同一グループ化
 *   - 全円弧の角度区間を 0°〜360° で統合し、合計被覆角が 270° 以上なら「円弧構成円」として採用
 * 適用範囲: コーナーR (90°程度) は除外され、2分割/多分割されたマンホールやノズル円のみを抽出する
 */
export function extractArcComposedCircles(visibleEntities, eps = 0.05) {
  // ARC 要素に加え、ポリラインの bulge（円弧）区間も対象にする。角度は反時計回り区間 [startAngleDeg → endAngleDeg] に正規化。
  const arcs = [];
  for (const e of visibleEntities || []) {
    if (e.rawType === "ARC" && e.geometry?.center && e.geometry?.radius > 0) {
      arcs.push(e);
    } else if ((e.rawType === "LWPOLYLINE" || e.rawType === "POLYLINE") && Array.isArray(e.geometry?.vertices) &&
      e.geometry.vertices.some((v) => Math.abs(v.bulge || 0) > 1e-9)) {
      for (const prim of extractPrimitivesFromEntity(e)) {
        if (prim.type !== "ARC" || !(prim.radius > 0)) continue;
        arcs.push({
          entityId: e.entityId,
          rawType: "ARC",
          layer: e.layer,
          effectiveColor: e.effectiveColor,
          effectiveLinetype: e.effectiveLinetype,
          geometry: {
            center: prim.center,
            radius: prim.radius,
            startAngleDeg: prim.cw ? prim.endAngleDeg : prim.startAngleDeg,
            endAngleDeg: prim.cw ? prim.startAngleDeg : prim.endAngleDeg
          }
        });
      }
    }
  }
  if (arcs.length < 2) return [];

  const groups = [];
  for (const arc of arcs) {
    const c = arc.geometry.center;
    const r = arc.geometry.radius;
    let placed = false;
    for (const g of groups) {
      const tol = Math.max(eps * 2, Math.min(r, g.r) * 0.03);
      if (dist2D(c, g.c) <= tol && Math.abs(r - g.r) <= tol) {
        g.arcs.push(arc);
        placed = true;
        break;
      }
    }
    if (!placed) groups.push({ c, r, arcs: [arc] });
  }

  const composed = [];
  let seq = 1;
  for (const g of groups) {
    if (g.arcs.length < 2) continue;
    const intervals = [];
    for (const a of g.arcs) {
      const s = ((a.geometry.startAngleDeg % 360) + 360) % 360;
      const e = ((a.geometry.endAngleDeg % 360) + 360) % 360;
      const span = ((e - s) % 360 + 360) % 360;
      if (span < 1e-6) {
        intervals.push([0, 360]);
      } else if (s + span <= 360) {
        intervals.push([s, s + span]);
      } else {
        intervals.push([s, 360]);
        intervals.push([0, s + span - 360]);
      }
    }
    intervals.sort((a, b) => a[0] - b[0]);
    const merged = [intervals[0].slice()];
    for (let i = 1; i < intervals.length; i++) {
      const [s, e] = intervals[i];
      if (s <= merged[merged.length - 1][1] + 1.5) {
        merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
      } else {
        merged.push([s, e]);
      }
    }
    const coverageDeg = merged.reduce((acc, iv) => acc + (iv[1] - iv[0]), 0);
    if (coverageDeg >= 270) {
      composed.push({
        entityId: `ARC_CIRCLE_${seq++}`,
        rawType: "CIRCLE",
        layer: g.arcs[0].layer,
        effectiveColor: g.arcs[0].effectiveColor,
        effectiveLinetype: g.arcs[0].effectiveLinetype,
        isArcComposed: true,
        coverageDeg: Number(coverageDeg.toFixed(1)),
        memberArcIds: Array.from(new Set(g.arcs.map((x) => x.entityId))),
        geometry: {
          center: { x: g.c.x, y: g.c.y },
          radius: g.r
        }
      });
    }
  }
  return composed;
}

/**
 * 【V8】DXF構造抽出（本体ループ L1〜 / ノズル円群 N1〜 [円弧構成円含む] / 表領域 T1〜）
 */
export function detectV6Structure(visibleEntities, eps = 0.05, includeBranchedOuter = true, opts = {}) {
  // opts.keepFrameLoops: true のとき、図枠とみなした四角にも輪郭の番号を付ける（利用者が「本体の外形だ」と指定した場合）
  const keepFrameLoops = Boolean(opts && opts.keepFrameLoops);
  const base = detectAutoLoopsAndCircles(visibleEntities, eps, includeBranchedOuter);
  const rawCircles = visibleEntities.filter(
    (e) => e.rawType === "CIRCLE" && e.geometry?.center && e.geometry?.radius > 0
  );
  const arcCircles = extractArcComposedCircles(visibleEntities, eps);
  const allCircles = [...rawCircles, ...arcCircles];

  const visibleTexts = visibleEntities.filter(
    (e) => (e.rawType === "TEXT" || e.rawType === "MTEXT") && e.geometry?.position && e.text?.value
  );

  // ノズル/円グループ N1, N2...（重複円除外＋ボルト穴リング統合＋円弧構成マンホール対応）
  const nozzles = clusterNozzleCircles(allCircles, eps);
  const arcCircleIdSet = new Set(arcCircles.map((a) => a.entityId));
  for (const nz of nozzles) {
    nz.isArcComposed = arcCircleIdSet.has(nz.parentEntityId);
  }

  // --- 図面の大きさの目安（許容差を図面単位の固定値にしないため）---
  // 文字の高さの中央値: 表の行分け・近くのラベル探しの基準にする（メートル単位の図面でも、文字 100 の図面でも同じ考え方で働く）
  const medianOf = (vals) => {
    const sv = vals.filter((v) => Number.isFinite(v) && v > 0).sort((x, y) => x - y);
    return sv.length > 0 ? sv[Math.floor(sv.length / 2)] : null;
  };
  const medianTextH = medianOf(visibleTexts.map((te) => te.text.height));
  // 表示中の要素全体の外接矩形
  let visMinX = Infinity, visMinY = Infinity, visMaxX = -Infinity, visMaxY = -Infinity;
  for (const e of visibleEntities) {
    const bb = getEntityBBox(e);
    if (!bb) continue;
    if (bb.minX < visMinX) visMinX = bb.minX;
    if (bb.minY < visMinY) visMinY = bb.minY;
    if (bb.maxX > visMaxX) visMaxX = bb.maxX;
    if (bb.maxY > visMaxY) visMaxY = bb.maxY;
  }
  const visW = Number.isFinite(visMinX) ? visMaxX - visMinX : 0;
  const visH = Number.isFinite(visMinY) ? visMaxY - visMinY : 0;
  const visDiag = Math.hypot(visW, visH);

  // 表の罫線判定用: 水平・垂直の線分（LINE とポリラインの直線区間）。必要になったときだけ集める
  let axisLines = null;
  const getAxisLines = () => {
    if (axisLines) return axisLines;
    axisLines = { h: [], v: [] };
    for (const e of visibleEntities) {
      if (e.rawType !== "LINE" && e.rawType !== "LWPOLYLINE" && e.rawType !== "POLYLINE") continue;
      for (const pr of extractPrimitivesFromEntity(e)) {
        if (pr.type !== "LINE") continue;
        const dx = Math.abs(pr.end.x - pr.start.x), dy = Math.abs(pr.end.y - pr.start.y);
        if (dy <= dx * 1e-3) axisLines.h.push({ at: (pr.start.y + pr.end.y) / 2, a: Math.min(pr.start.x, pr.end.x), b: Math.max(pr.start.x, pr.end.x) });
        else if (dx <= dy * 1e-3) axisLines.v.push({ at: (pr.start.x + pr.end.x) / 2, a: Math.min(pr.start.y, pr.end.y), b: Math.max(pr.start.y, pr.end.y) });
      }
    }
    return axisLines;
  };
  // 矩形 b の内側を端から端まで横切る罫線の本数（h: 水平, v: 垂直）。同じ高さで途切れ途切れに描かれた線は合算して 1 本と数える。
  const countInteriorRulings = (b) => {
    const lines = getAxisLines();
    const count = (list, lo, hi, from, to) => {
      const span = to - from;
      const edgeTol = (hi - lo) * 0.02; // 枠線そのもの（上下・左右の辺）は数えない
      const cover = new Map();
      for (const ln of list) {
        if (ln.at <= lo + edgeTol || ln.at >= hi - edgeTol) continue;
        const len = Math.min(ln.b, to) - Math.max(ln.a, from);
        if (len <= 0) continue;
        const key = Math.round((ln.at - lo) / ((hi - lo) * 0.005));
        cover.set(key, (cover.get(key) || 0) + len);
      }
      let n = 0, full = 0, total = 0;
      for (const len of cover.values()) { total += len; if (len >= span * 0.9) { n++; full += len; } }
      return { n, full, total };
    };
    if (!(b.width > 0) || !(b.height > 0)) return { h: 0, v: 0, rulingRatio: 0 };
    const ch = count(lines.h, b.minY, b.maxY, b.minX, b.maxX), cv = count(lines.v, b.minX, b.maxX, b.minY, b.maxY);
    // rulingRatio: 四角の内側にある水平・垂直の線のうち、端から端までの罫線が占める長さの割合。
    //   表なら大半が罫線。詳細図・拡大図の枠なら、短い線（図の線）が大半で、罫線はわずか。
    const total = ch.total + cv.total;
    return { h: ch.n, v: cv.n, rulingRatio: total > 0 ? (ch.full + cv.full) / total : 0 };
  };

  // 四角の中に「図」らしい線（斜めの線・円弧・円）が、形の違うものとして何種類あるか。
  // 詳細図・拡大図を囲む枠は、文字が多く罫線のような線もあるため、表と取り違えやすい。
  // 表の中にも斜めの線や丸はある（空欄の斜線・改訂の △・丸数字）が、同じ形の繰り返しになる。
  // 図の線は長さ・向きがまちまちなので、「大きさの違う形が何種類あるか」で数える（同じ形は何本あっても 1 種類）。
  let drawingLikeCache = null;
  const countDrawingLikeInside = (b) => {
    if (!drawingLikeCache) {
      drawingLikeCache = [];
      for (const e of visibleEntities) {
        if (e.fromAcadTable || e.rawType === "TEXT" || e.rawType === "MTEXT" || e.rawType === "POINT") continue;
        if (e.rawType === "CIRCLE" && e.geometry?.center && Number.isFinite(e.geometry.radius)) {
          const c = e.geometry.center, r = e.geometry.radius;
          drawingLikeCache.push({ minX: c.x - r, maxX: c.x + r, minY: c.y - r, maxY: c.y + r, size: r * 2, kind: "C" });
          continue;
        }
        let prims = [];
        try { prims = extractPrimitivesFromEntity(e) || []; } catch (_) { prims = []; }
        for (const pr of prims) {
          if (pr.type === "LINE" && pr.start && pr.end) {
            const dx = Math.abs(pr.end.x - pr.start.x), dy = Math.abs(pr.end.y - pr.start.y), len = Math.hypot(dx, dy);
            if (!(len > 0) || Math.min(dx, dy) < len * 0.08) continue; // 水平・垂直（±約 5°）の線は数えない
            drawingLikeCache.push({ minX: Math.min(pr.start.x, pr.end.x), maxX: Math.max(pr.start.x, pr.end.x), minY: Math.min(pr.start.y, pr.end.y), maxY: Math.max(pr.start.y, pr.end.y), size: len, kind: "L" });
          } else if (pr.type === "ARC" && pr.center && Number.isFinite(pr.radius)) {
            // 円弧は、描かれている部分だけの範囲で判定する（扉の開き角のような、中心が枠の外にある円弧も数える）
            let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
            let pts = [];
            try { pts = [pr.start, pr.end, ...arcExtremePoints(pr)]; } catch (_) { pts = [pr.start, pr.end]; }
            for (const q of pts) { if (!q) continue; if (q.x < x0) x0 = q.x; if (q.x > x1) x1 = q.x; if (q.y < y0) y0 = q.y; if (q.y > y1) y1 = q.y; }
            if (Number.isFinite(x0)) drawingLikeCache.push({ minX: x0, maxX: x1, minY: y0, maxY: y1, size: Math.hypot(x1 - x0, y1 - y0), kind: "A" });
          } else if (pr.type === "CIRCLE" && pr.center && Number.isFinite(pr.radius)) {
            drawingLikeCache.push({ minX: pr.center.x - pr.radius, maxX: pr.center.x + pr.radius, minY: pr.center.y - pr.radius, maxY: pr.center.y + pr.radius, size: pr.radius * 2, kind: "C" });
          }
        }
      }
    }
    // ごく短いもの（矢印の先・文字の飾りなど）は数えない: 短い辺の 5%、細長い四角では長い辺の 2% より短いもの
    const minSize = Math.max(Math.min(b.width, b.height) * 0.05, Math.max(b.width, b.height) * 0.02);
    const q = minSize * 0.4; // この幅より近い大きさは「同じ形」とみなす
    const shapes = new Set();
    for (const d of drawingLikeCache) {
      if (d.size >= minSize && d.minX >= b.minX && d.maxX <= b.maxX && d.minY >= b.minY && d.maxY <= b.maxY) {
        shapes.add(`${d.kind}:${Math.round((d.maxX - d.minX) / q)}:${Math.round((d.maxY - d.minY) / q)}`);
      }
    }
    return shapes.size;
  };

  // 表枠 T1, T2... と 本体ループ L1, L2... の堅牢分離
  const tableHeaderRe = /(No\.|名称|仕様・規格|材質|タンク仕様|躯体寸法|内空寸法|容積：|容量：)/i;
  const bodyLoops = [];
  const tables = [];
  const frames = [];
  // 図面全体を囲む四角（図枠らしい輪郭）:
  //   4 辺の矩形で、表示中の図形全体の幅・高さの 85% 以上を占め、ほかの輪郭を内側に含むもののうち、
  //   「図枠」とみなして番号を付けない（表としても読まない）のは、次をすべて満たすものだけ（本体の外形を取り違えないため）:
  //     - 文字が 5 個以上あり、その 90% 以上が四角の内側にある（外形なら、寸法の文字はふつう外側にある）
  //     - 内側に、互いに入れ子でない大きめの輪郭（四角の面積の 1% 以上）が 2 つ以上あり、どれも四角の辺から離れている
  //   とみなした四角は frames に入れて画面で知らせ、利用者が「番号を付ける」に切り替えられる（opts.keepFrameLoops）。
  const frameSet = new Set();
  if (visW > 0 && visH > 0) {
    const within = (o, b) => o.minX >= b.minX && o.maxX <= b.maxX && o.minY >= b.minY && o.maxY <= b.maxY;
    // 図面全体を囲む四角の候補（二重の図枠では 2 つある。内側の枠を「中の輪郭」として数えないために先に集める）
    const sheetRects = new Set(base.loops.filter((lp) => {
      const b = lp.bbox;
      const rr = (b.width * b.height) > 0 ? lp.areaRaw / (b.width * b.height) : 0;
      return lp.segmentCount === 4 && rr >= 0.98 && b.width >= visW * 0.85 && b.height >= visH * 0.85;
    }));
    for (const lp of sheetRects) {
      const b = lp.bbox;
      const inner = base.loops.filter((o) => o !== lp && !sheetRects.has(o) && within(o.bbox, b) && (o.bbox.width < b.width || o.bbox.height < b.height));
      if (inner.length === 0) continue;
      const txIn = visibleTexts.filter((te) => { const q = te.geometry.position; return q.x >= b.minX && q.x <= b.maxX && q.y >= b.minY && q.y <= b.maxY; }).length;
      if (visibleTexts.length < 5 || txIn < visibleTexts.length * 0.9) continue;
      const big = inner.filter((o) => (o.areaRaw || 0) >= lp.areaRaw * 0.01);
      const top = big.filter((o) => !big.some((x) => x !== o && within(o.bbox, x.bbox) && (x.areaRaw || 0) > (o.areaRaw || 0)));
      const gapX = b.width * 0.01, gapY = b.height * 0.01;
      const apart = top.every((o) => o.bbox.minX - b.minX >= gapX && b.maxX - o.bbox.maxX >= gapX && o.bbox.minY - b.minY >= gapY && b.maxY - o.bbox.maxY >= gapY);
      if (top.length >= 2 && apart) frameSet.add(lp);
    }
  }
  // 表オブジェクト（ACAD_TABLE）の罫線だけでできた輪郭は、文字数などの条件によらず表として扱う
  const acadTableIds = new Set(visibleEntities.filter((e) => e.fromAcadTable).map((e) => e.entityId));

  for (const lp of base.loops) {
    const b = lp.bbox;
    if (frameSet.has(lp) && !keepFrameLoops) { frames.push({ ...lp, kind: "FRAME" }); continue; }
    const insideTextValues = [];
    let insideNozzleCount = 0;
    let insideFlangeCount = 0;

    for (const te of visibleTexts) {
      const p = te.geometry.position;
      if (p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY) {
        insideTextValues.push(te.text.value);
      }
    }
    for (const nz of nozzles) {
      // 輪郭より大きい円（詳細図を囲む円・引出しの円など）は、中心が内側にあっても「輪郭の中の円」に数えない
      if (nz.diameterRaw > Math.max(b.width, b.height) * 1.02) continue;
      if (nz.center.x >= b.minX && nz.center.x <= b.maxX && nz.center.y >= b.minY && nz.center.y <= b.maxY) {
        insideNozzleCount++;
        if (nz.boltHoleCount >= 4) insideFlangeCount++;
      }
    }

    const rectRatio = (b.width * b.height) > 0 ? lp.areaRaw / (b.width * b.height) : 0;
    const hasTableKeyword = insideTextValues.some((v) => tableHeaderRe.test(v));
    const isAcadTable = acadTableIds.size > 0 && Array.isArray(lp.entityIds) && lp.entityIds.length > 0 &&
      lp.entityIds.every((id) => acadTableIds.has(id));
    // 4 辺の矩形を「文字が多い」だけで表にすると、ラベルの多い正面図・側面図（HHL / N1 / DRAIN …）が
    // 本体候補から消えて高さを参照できなくなる。表とみなすのは、見出し語があるか、内側に罫線（端から端までの線）が
    // 縦・横の両方向にある（合わせて 2 本以上）場合だけにする。横線だけ（タンクの液面線など）では表にしない。
    // どちらも無ければ本体候補のまま残し、tableCandidate で「表かもしれない」と示す。
    const manyTexts = insideNozzleCount === 0 && (insideTextValues.length >= 15 || (lp.segmentCount === 4 && insideTextValues.length >= 8));
    const looksLikeTextBox = rectRatio >= 0.92 && insideFlangeCount === 0 && manyTexts;
    const needsRulings = lp.segmentCount === 4;
    const rulings = looksLikeTextBox && needsRulings ? countInteriorRulings(b) : { h: 0, v: 0, rulingRatio: 0 };
    const hasRulings = rulings.h >= 1 && rulings.v >= 1;
    // 文字が多いだけで表とみなす場合（見出し語が無い場合）は、中に図らしい線があれば表にしない（詳細図の枠）
    const tableByTexts = manyTexts && (!needsRulings || hasRulings);
    //   図らしい線 = 形の違う斜めの線・円弧・円が 4 種類以上、または、内側の線の大半が罫線でない短い線（罫線の割合が 3 割未満）
    const drawingInside = tableByTexts && !(hasTableKeyword && insideTextValues.length >= 4)
      ? (countDrawingLikeInside(b) >= 4 || (needsRulings && rulings.rulingRatio < 0.3))
      : false;
    const isTableFrame = isAcadTable ||
      !frameSet.has(lp) &&
      rectRatio >= 0.92 &&
      insideFlangeCount === 0 &&
      (
        (hasTableKeyword && insideTextValues.length >= 4) ||
        (tableByTexts && !drawingInside)
      );

    if (isTableFrame) {
      tables.push({
        ...lp,
        kind: "TABLE_FRAME",
        insideTextCount: insideTextValues.length
      });
    } else {
      bodyLoops.push({
        ...lp,
        insideTextCount: insideTextValues.length,
        insideCircleCount: insideNozzleCount,
        insideFlangeCount,
        tableCandidate: looksLikeTextBox && !frameSet.has(lp) && !drawingInside,
        ...(drawingInside ? { viewFrame: true } : {}),
        maybeFrame: false
      });
    }
  }

  // 図枠かもしれない輪郭の目印（目印だけ。除外も番号の付け替えもしない）:
  // 4 辺の矩形で、ほかの輪郭を内側に含み、表示中の図形全体の幅・高さの 85% 以上を占めるもの。
  if (visW > 0 && visH > 0) {
    for (const lp of bodyLoops) {
      const b = lp.bbox;
      const rectRatio = (b.width * b.height) > 0 ? lp.areaRaw / (b.width * b.height) : 0;
      if (lp.segmentCount !== 4 || rectRatio < 0.98) continue;
      if (b.width < visW * 0.85 || b.height < visH * 0.85) continue;
      lp.maybeFrame = base.loops.some((o) => o.bbox !== b &&
        o.bbox.minX >= b.minX && o.bbox.maxX <= b.maxX && o.bbox.minY >= b.minY && o.bbox.maxY <= b.maxY &&
        (o.bbox.width < b.width || o.bbox.height < b.height));
    }
  }

  // L1, L2... の採番:
  //   まず「大きな輪郭」（いちばん大きい輪郭の面積の 2% 以上。図枠らしい四角は基準にしない）を先に並べ、
  //   その中は「フランジ包含数 → 円の包含数 → 面積」の順（円のある平面図の外形が L1 に来やすい）。
  //   それより小さい輪郭（ボルト・金具・小部品など）は、円を含んでいても後ろへ回し、面積の大きい順に並べる。
  //   （小さな金具が L1 になり、件数上限で大きな外形が AI に渡らなくなるのを防ぐ）
  const refArea = bodyLoops.reduce((m, lp) => (lp.maybeFrame ? m : Math.max(m, lp.areaRaw || 0)), 0) ||
    bodyLoops.reduce((m, lp) => Math.max(m, lp.areaRaw || 0), 0);
  const isMajor = (lp) => (lp.areaRaw || 0) >= refArea * 0.02;
  for (const lp of bodyLoops) lp.isMinor = !isMajor(lp);
  bodyLoops.sort(
    (a, b) =>
      (Number(isMajor(b)) - Number(isMajor(a))) ||
      (isMajor(a)
        ? (b.insideFlangeCount - a.insideFlangeCount) || (b.insideCircleCount - a.insideCircleCount)
        : 0) ||
      (b.areaRaw - a.areaRaw)
  );
  bodyLoops.forEach((lp, idx) => { lp.id = `L${idx + 1}`; });

  tables.sort((a, b) => (b.insideTextCount - a.insideTextCount) || (b.areaRaw - a.areaRaw));
  tables.forEach((tb, idx) => {
    tb.id = `T${idx + 1}`;
    // 行分けの許容差 = その表の中の文字高さの中央値 × 0.6（無ければ図面全体の中央値、それも無ければ従来の固定値 3.0）。
    // 固定値 3.0 のままだと、メートル単位の図面では全行が 1 行にまとまり、文字 100 の図面では少しのずれで行が割れる。
    const tbb = tb.bbox;
    const tableTextH = medianOf(visibleTexts
      .filter((te) => { const q = te.geometry.position; return q.x >= tbb.minX && q.x <= tbb.maxX && q.y >= tbb.minY && q.y <= tbb.maxY; })
      .map((te) => te.text.height)) ?? medianTextH;
    tb.parsedTable = parseTableRegionTexts(
      { id: tb.id, name: tb.id, bbox: tb.bbox },
      visibleTexts,
      tableTextH ? tableTextH * 0.6 : 3.0
    );
  });

  // 各ノズルグループの近傍テキストを参考ヒントとして抽出
  // 探す範囲 = 円の直径、または文字高さの 4.5 倍（文字 3 mm 程度の図面で従来の固定値 14 に相当）の大きい方
  const labelPadMin = medianTextH ? medianTextH * 4.5 : 14;
  for (const nz of nozzles) {
    const pad = Math.max(nz.radiusRaw * 2.0, labelPadMin);
    const near = [];
    for (const te of visibleTexts) {
      const p = te.geometry.position;
      const d = dist2D(nz.center, p);
      if (d <= pad) {
        const val = te.text.value.replace(/\\P/g, " ").replace(/\{|\}/g, "").trim();
        if (val && val.length <= 12) near.push({ text: val, d });
      }
    }
    near.sort((a, b) => a.d - b.d);
    nz.nearbyLabels = near.slice(0, 3).map((x) => x.text);
  }

  // 許容誤差 eps が図面の大きさに対して粗すぎる場合の注意（メートル単位の図面に既定の 0.05 を使った場合など）。
  // 端点の同一視・二重線の判定は eps をそのまま使うので、小さな段差や近接した線がつぶれるおそれがある。
  const toleranceWarning = eps > 0 && visDiag > 0 && eps > visDiag * 1e-3
    ? `端点をつなぐ許容誤差（${eps}）が、表示中の図面の大きさ（対角 約 ${Number(visDiag.toPrecision(3))}）に対して大きすぎます。` +
      `小さな段差や近い線が 1 つにつぶれて、輪郭を読み違えるおそれがあります。許容誤差を ${Number((visDiag * 1e-5).toPrecision(1))} 程度まで小さくして再抽出してください。`
    : null;

  // 【V8.14】交点・T 字で線を区切って見つけた「図の外形（S#）」と「線で囲まれた領域（R#）」。
  // 図枠・表の線は使わない。表の中の領域（ます目）は返さない。L# と同じ形のものは返さない。
  let outlines = [], regions = [], crossingNote = "";
  if (opts.crossingRegions !== false) {
    const skipIds = new Set();
    for (const f of frames) for (const id of f.entityIds || []) skipIds.add(id);
    try {
      const cr = detectCrossingRegions(visibleEntities, eps, {
        existingLoops: [...bodyLoops, ...tables, ...frames], excludeEntityIds: skipIds,
        excludeBoxes: tables.map((tb) => tb.bbox), keepFrameLoops: Boolean(opts.keepFrameLoops)
      });
      outlines = cr.outlines;
      regions = cr.regions;
      // どの図の外形の中にある領域か: 領域の中の点を含む外形のうち、いちばん小さいもの（すき間をふさぐ前の形は除く）
      const inside = (o, pt) => {
        let c = false;
        for (const sg of o.loop) {
          const a = sg.start, b = sg.end;
          if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < a.x + (b.x - a.x) * (pt.y - a.y) / (b.y - a.y)) c = !c;
        }
        return c;
      };
      for (const r of regions) {
        const pt = r.labelPoint || r.center;
        const parent = outlines.filter((o) => !o.beforeClosingOf && o.areaRaw >= r.areaRaw * 0.999 && inside(o, pt)).sort((a, b) => a.areaRaw - b.areaRaw)[0];
        r.outlineId = parent ? parent.id : null;
      }
      for (const r of [...outlines, ...regions]) delete r.comp;
      crossingNote = [cr.skipped, ...(cr.notes || [])].filter(Boolean).join(" / ");
    } catch (_) { outlines = []; regions = []; crossingNote = "交点で区切った領域を探す処理に失敗しました（輪郭 L# はこれまでどおり使えます）"; }
  }

  return {
    eps,
    toleranceWarning,
    loops: bodyLoops,
    outlines,
    regions,
    crossingNote,
    nozzles,
    tables,
    frames,
    circles: base.circles,
    arcCircleCount: arcCircles.length,
    unclosed: base.unclosed,
    stats: {
      loopCount: bodyLoops.length,
      nozzleCount: nozzles.length,
      rawCircleCount: rawCircles.length,
      arcCircleCount: arcCircles.length,
      tableCount: tables.length,
      unclosedCount: base.unclosed.length
    }
  };
}

const CIRCLED_NUM_MAP = {
  "①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5",
  "⑥": "6", "⑦": "7", "⑧": "8", "⑨": "9", "⑩": "10",
  "⑪": "11", "⑫": "12", "⑬": "13", "⑭": "14", "⑮": "15",
  "⑯": "16", "⑰": "17", "⑱": "18", "⑲": "19", "⑳": "20"
};

/**
 * テキストから丸数字（①〜⑳）またはノズル番号（1〜30）を抽出
 */
export function extractNozzleTagNumber(rawText) {
  const s = String(rawText || "").replace(/\\P/g, " ").replace(/\{|\}/g, "").trim();
  if (!s) return null;
  for (const [ch, num] of Object.entries(CIRCLED_NUM_MAP)) {
    if (s.includes(ch)) return num;
  }
  const m = s.match(/^[\(\[（]?(\d{1,2})[\)\]）]?$/);
  if (m) {
    const v = parseInt(m[1], 10);
    if (v >= 1 && v <= 30) return String(v);
  }
  return null;
}

/**
 * 【V7】ワンクリック自動認識エンジン（仮定モデル生成）
 *
 * 計算ロジック・前提条件・適用範囲:
 *   1. 平面図外周(planLoop): 内部にノズル円を含む最大面積の本体ループ（無ければ最大ループ）を選択。
 *   2. 正面図外周(frontLoop): planLoop と図面幅(wRaw)が ±3% 以内で一致する別ループを探索。
 *   3. 縮尺自動照合: 平面図近傍・仕様表の寸法数値候補に対し k = L_dim / wRaw を算出し、
 *      hRaw * k も別の寸法数値と ±1.5% 以内で同時一致する交差検証済み倍率を優先採用。
 *      ※前提: 対象ビューが XY等倍の直交投影であること。
 *   4. 本体高さ自動抽出: 仕様表の「躯体/本体高さ」記載、または frontLoop.heightRaw * k と近傍寸法数値の一致から抽出。
 *      ※根拠が見つからない場合は null（不明）とし、固定値を勝手に入れない。
 *   5. フランジ・ノズル自動一括照合: planLoop 内の全ノズル円群(N1〜)について、最も近い番号TEXT(①〜⑳ / 1〜30)を
 *      ユークリッド距離で探索し、ノズル一覧表(T1等)の該当行および VERIFIED フランジ規格マスターへ厳格照合する。
 *      ※前提: 平面図上のノズルは天板上向き(+Z)取付の仮定モデル。突出長が図面に未記載のフランジは
 *             仮定突出長 150mm (isAssumedProjection=true) として明示し、確認・変更可能とする。
 */
export function autoRecognizeV7Model(v6Struct, visibleTexts, flangeMaster, findFlangeSpecFn, parseNozzleSpecDraftFn) {
  const out = {
    isAssumedModel: true,
    planLoop: null,
    frontLoop: null,
    unit: "mm",
    unitBasis: "図面寸法表記から mm と仮定（未確定時は要確認）",
    scale: null,
    scaleBasis: "自動照合不可（手動または2点クリックで設定してください）",
    bodyHeightMm: null,
    bodyHeightBasis: "自動認識不可（図面数値チップから選択または手入力してください）",
    footHeightMm: null,
    nozzleTableId: null,
    scheduleRows: [],
    nozzleMatches: [],
    warnings: []
  };

  if (!v6Struct || !Array.isArray(v6Struct.loops) || v6Struct.loops.length === 0) {
    out.warnings.push("閉ループが1件も検出されませんでした。「設定・記録 → 表示する線」で、外形の線が外れていないかを確認してください。");
    return out;
  }

  // 1. 平面図(planLoop) & 正面図(frontLoop) の自動選定
  const loopsWithCircles = v6Struct.loops.filter((l) => (l.insideCircleCount || 0) > 0);
  const planLoop = loopsWithCircles.length > 0 ? loopsWithCircles[0] : v6Struct.loops[0];
  out.planLoop = planLoop;

  const frontLoop = v6Struct.loops.find(
    (l) =>
      l.id !== planLoop.id &&
      Math.abs(l.widthRaw - planLoop.widthRaw) / Math.max(planLoop.widthRaw, 1) <= 0.03 &&
      Math.abs(l.center.y - planLoop.center.y) > planLoop.heightRaw * 0.5
  ) || null;
  out.frontLoop = frontLoop;

  // 2. 図面全体・平面図近傍の数値テキストを収集
  const allTexts = (visibleTexts || []).map((t) => ({
    entityId: t.entityId,
    raw: t.text.value.replace(/\\P/g, " ").replace(/\{|\}/g, "").trim(),
    x: t.geometry?.position?.x ?? 0,
    y: t.geometry?.position?.y ?? 0
  })).filter((t) => t.raw !== "");

  const planPad = Math.max(planLoop.widthRaw, planLoop.heightRaw) * 0.45;
  const planDimNums = new Set();
  const allDimNums = new Set();

  for (const t of allTexts) {
    const clean = t.raw.replace(/,/g, "");
    const numMatches = [];
    if (/^\d+(?:\.\d+)?$/.test(clean)) {
      numMatches.push(parseFloat(clean));
    } else {
      const m1 = t.raw.match(/(?:長さ|幅|高さ|躯体|全高)\s*[：:=]?\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
      if (m1) numMatches.push(parseFloat(m1[1].replace(/,/g, "")));
    }
    for (const v of numMatches) {
      if (!(v > 0) || v > 100000) continue;
      allDimNums.add(v);
      if (
        t.x >= planLoop.bbox.minX - planPad &&
        t.x <= planLoop.bbox.maxX + planPad &&
        t.y >= planLoop.bbox.minY - planPad &&
        t.y <= planLoop.bbox.maxY + planPad
      ) {
        planDimNums.add(v);
      }
    }
  }

  // 仕様表内の数値も追加
  const specNums = [];
  for (const tb of v6Struct.tables || []) {
    for (const row of tb.parsedTable?.rows || []) {
      const joined = row.cells.map((c) => c.text).join(" ");
      const mLen = joined.match(/長さ\s*[：:=]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
      if (mLen) {
        const v = parseFloat(mLen[1].replace(/,/g, ""));
        planDimNums.add(v); allDimNums.add(v); specNums.push({ kind: "length", val: v, raw: joined });
      }
      const mWid = joined.match(/幅\s*[：:=]\s*(\d+(?:,\d{3})*(?:\.\d+)?)/);
      if (mWid) {
        const v = parseFloat(mWid[1].replace(/,/g, ""));
        planDimNums.add(v); allDimNums.add(v); specNums.push({ kind: "width", val: v, raw: joined });
      }
      const mHei = joined.match(/高さ\s*[：:=]\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?:\s*\+\s*脚部\s*(\d+(?:,\d{3})*(?:\.\d+)?))?/);
      if (mHei) {
        const hv = parseFloat(mHei[1].replace(/,/g, ""));
        allDimNums.add(hv);
        specNums.push({ kind: "height", val: hv, foot: mHei[2] ? parseFloat(mHei[2].replace(/,/g, "")) : null, raw: joined });
      }
    }
  }

  // 3. 縮尺倍率 k の交差検証（幅 wRaw * k と 奥行 hRaw * k が同時に図面数値と一致）
  const stdScales = [1, 2, 2.5, 3, 4, 5, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 100, 150, 200];
  const candNums = Array.from(planDimNums.size > 0 ? planDimNums : allDimNums).sort((a, b) => b - a);
  let bestScale = null;

  for (const wNum of candNums) {
    const kRaw = wNum / planLoop.widthRaw;
    if (!(kRaw >= 0.01 && kRaw <= 1000)) continue;
    const predH = planLoop.heightRaw * kRaw;
    let matchedH = null;
    for (const hNum of candNums) {
      if (hNum === wNum && Math.abs(planLoop.widthRaw - planLoop.heightRaw) > planLoop.widthRaw * 0.05) continue;
      if (Math.abs(hNum - predH) / Math.max(hNum, 1) <= 0.015) {
        matchedH = hNum;
        break;
      }
    }
    if (matchedH !== null) {
      let kClean = Number(kRaw.toFixed(4));
      for (const ss of stdScales) {
        if (Math.abs(kRaw - ss) / ss <= 0.005) { kClean = ss; break; }
      }
      const errPct = (Math.abs(predH - matchedH) / Math.max(matchedH, 1)) * 100;
      const score = 100 - errPct + (wNum >= 500 ? 10 : 0);
      if (!bestScale || score > bestScale.score) {
        bestScale = { scale: kClean, wDim: wNum, hDim: matchedH, score };
      }
    }
  }

  if (bestScale) {
    out.scale = bestScale.scale;
    out.scaleBasis = `自動交差照合: ${bestScale.wDim.toLocaleString()} ÷ ${planLoop.widthRaw.toFixed(1)} = ${bestScale.scale}倍（奥行 ${bestScale.hDim.toLocaleString()} も一致）`;
  } else {
    out.warnings.push("縮尺を自動照合できませんでした。縮尺倍率を入力するか「2点クリック校正」で確定してください。");
  }

  // 4. 本体高さの自動抽出（仕様表の躯体高さ または 正面図 frontLoop * scale）
  // 仕様表に複数の「高さ」（内部寸法593.5 と 躯体寸法925）がある場合は、脚部付き または 最大の躯体高さを優先
  const heightSpecs = specNums.filter((s) => s.kind === "height");
  const bodySpecH = heightSpecs.find((s) => s.foot !== null) || (heightSpecs.length > 0 ? heightSpecs.sort((a, b) => b.val - a.val)[0] : null);

  if (frontLoop && out.scale > 0) {
    const predFrontH = frontLoop.heightRaw * out.scale;
    // 図面内の数値で predFrontH と ±2% 以内で一致するものを探す
    let matchedFrontH = null;
    for (const num of allDimNums) {
      if (Math.abs(num - predFrontH) / Math.max(num, 1) <= 0.02) {
        matchedFrontH = num;
        break;
      }
    }
    if (matchedFrontH !== null) {
      out.bodyHeightMm = matchedFrontH;
      out.bodyHeightBasis = `正面図 ${frontLoop.id} (${frontLoop.heightRaw.toFixed(1)} × ${out.scale}倍) と寸法文字 ${matchedFrontH} が一致`;
    } else if (bodySpecH) {
      out.bodyHeightMm = bodySpecH.val;
      out.bodyHeightBasis = `仕様表記載 (${bodySpecH.raw})`;
    } else {
      out.bodyHeightMm = Number(predFrontH.toFixed(1));
      out.bodyHeightBasis = `正面図 ${frontLoop.id} の図面高 × ${out.scale}倍（仮定値・要目視確認）`;
    }
  } else if (bodySpecH) {
    out.bodyHeightMm = bodySpecH.val;
    out.bodyHeightBasis = `仕様表記載 (${bodySpecH.raw})`;
  }
  if (bodySpecH && bodySpecH.foot) {
    out.footHeightMm = bodySpecH.foot;
  }

  // 5. ノズル一覧表（T1等）を自動特定して全行パース
  let nozzleTable = null;
  for (const tb of v6Struct.tables || []) {
    const firstRowTxt = (tb.parsedTable?.rows?.[0]?.cells || []).map((c) => c.text).join(" ");
    if (/No|名称|仕様|規格/i.test(firstRowTxt)) {
      nozzleTable = tb;
      break;
    }
  }
  if (!nozzleTable && (v6Struct.tables?.length || 0) > 0) {
    nozzleTable = v6Struct.tables[0];
  }

  const scheduleByTag = new Map();
  if (nozzleTable && nozzleTable.parsedTable?.rows?.length >= 2) {
    out.nozzleTableId = nozzleTable.id;
    for (let i = 1; i < nozzleTable.parsedTable.rows.length; i++) {
      const cells = nozzleTable.parsedTable.rows[i].cells;
      if (!cells || cells.length < 2) continue;
      const rawNo = String(cells[0]?.text || "").replace(/[^\d]/g, "");
      if (!rawNo) continue;
      const draft = parseNozzleSpecDraftFn(rawNo, cells[1]?.text || "", cells[2]?.text || "", cells[3]?.text || "");
      out.scheduleRows.push(draft);
      scheduleByTag.set(rawNo, draft);
    }
  }

  // 6. 平面図(planLoop)内部のノズル円群(N1〜) と 近傍番号TEXT(①〜⑳/1〜30) を自動照合
  const pb = planLoop.bbox;
  const tagTextsInPlan = [];
  for (const t of allTexts) {
    if (t.x < pb.minX - 15 || t.x > pb.maxX + 15 || t.y < pb.minY - 15 || t.y > pb.maxY + 15) continue;
    const tagNo = extractNozzleTagNumber(t.raw);
    if (tagNo) tagTextsInPlan.push({ ...t, tagNo });
  }

  const nozzlesInPlan = (v6Struct.nozzles || []).filter(
    (nz) => nz.center.x >= pb.minX - 2 && nz.center.x <= pb.maxX + 2 && nz.center.y >= pb.minY - 2 && nz.center.y <= pb.maxY + 2
  );

  for (const nz of nozzlesInPlan) {
    // 最も近い番号テキストを探索（探索半径: max(radius*3.2, 22)）
    const maxDist = Math.max(nz.radiusRaw * 3.2, 22);
    let bestTag = null;
    let bestDist = maxDist;
    for (const tt of tagTextsInPlan) {
      const d = dist2D(nz.center, tt);
      // フランジ(穴あり)ならフランジ行をわずかに優先、近いものを採用
      if (d < bestDist) {
        bestDist = d;
        bestTag = tt;
      }
    }

    const tagNo = bestTag ? bestTag.tagNo : "";
    const sched = tagNo ? scheduleByTag.get(tagNo) : null;

    if (sched && sched.kind === "FLANGE_NOZZLE") {
      const spec = findFlangeSpecFn(flangeMaster, sched);
      const isMatched = Boolean(spec && spec.verifiedStatus === "VERIFIED");
      out.nozzleMatches.push({
        id: `AUTO_NZ_${nz.id}`,
        enabled: isMatched, // 規格一致フランジは既定ON！未登録は安全のためOFF
        nozzleId: nz.id,
        boltHoleCount: nz.boltHoleCount,
        diameterRaw: nz.diameterRaw,
        tagNo: sched.tagNo,
        tagTextRaw: bestTag ? bestTag.raw : "",
        tagDistRaw: bestTag ? Number(bestDist.toFixed(2)) : null,
        name: sched.name,
        rawSpecText: sched.rawSpecText,
        kind: "FLANGE_NOZZLE",
        standard: sched.standard,
        rating: sched.rating,
        nominalSize: sched.nominalSize,
        facing: sched.facing,
        hasBlindFlange: sched.hasBlindFlange,
        flangeMasterId: isMatched ? spec.id : null,
        sourceRef: isMatched ? spec.sourceRef : "",
        matchStatus: isMatched ? "MASTER_MATCHED" : "MASTER_UNREGISTERED",
        axisDir: "+Z",
        zMode: "TOP_OF_BODY",
        projectionLengthMm: sched.explicitHeightMm || 150,
        isAssumedProjection: !sched.explicitHeightMm,
        diameterMm: isMatched ? spec.od : (out.scale ? Number((nz.diameterRaw * out.scale).toFixed(1)) : null),
        verifiedStatus: isMatched ? "MASTER_READY" : "UNREGISTERED"
      });
    } else if (sched) {
      // ねじ込みノズル・溢れ防止槽・取付ボルト等（簡易円筒として任意ON/OFF可能）
      const diaMm = sched.explicitDiaMm || (out.scale ? Number((nz.diameterRaw * out.scale).toFixed(1)) : null);
      const projMm = sched.explicitHeightMm || 100;
      const isBoxOrExplicit = Boolean(sched.explicitDiaMm || sched.explicitHeightMm);
      out.nozzleMatches.push({
        id: `AUTO_NZ_${nz.id}`,
        enabled: isBoxOrExplicit, // 明記寸法(φ355 H=300, H=100等)があるものは既定ON、その他は任意
        nozzleId: nz.id,
        boltHoleCount: nz.boltHoleCount,
        diameterRaw: nz.diameterRaw,
        tagNo: sched.tagNo,
        tagTextRaw: bestTag ? bestTag.raw : "",
        tagDistRaw: bestTag ? Number(bestDist.toFixed(2)) : null,
        name: sched.name,
        rawSpecText: sched.rawSpecText,
        kind: sched.kind,
        standard: "",
        rating: "",
        nominalSize: sched.nominalSize || "",
        facing: "",
        hasBlindFlange: false,
        flangeMasterId: null,
        sourceRef: `表 ${out.nozzleTableId || ""} No.${sched.tagNo} (${sched.rawSpecText})`,
        matchStatus: "SIMPLE_CYLINDER",
        axisDir: "+Z",
        zMode: "TOP_OF_BODY",
        projectionLengthMm: projMm,
        isAssumedProjection: !sched.explicitHeightMm,
        diameterMm: diaMm,
        verifiedStatus: "ASSUMED_SIMPLE"
      });
    } else {
      // 表と自動紐付けできなかった円（特にボルト穴付きなら要確認として必ず表示）
      out.nozzleMatches.push({
        id: `AUTO_NZ_${nz.id}`,
        enabled: false,
        nozzleId: nz.id,
        boltHoleCount: nz.boltHoleCount,
        diameterRaw: nz.diameterRaw,
        tagNo: tagNo || "",
        tagTextRaw: bestTag ? bestTag.raw : "",
        tagDistRaw: bestTag ? Number(bestDist.toFixed(2)) : null,
        name: nz.boltHoleCount >= 4 ? `未紐付フランジ (${nz.id})` : `未紐付円 (${nz.id})`,
        rawSpecText: "表番号の自動紐付け未確定",
        kind: nz.boltHoleCount >= 4 ? "FLANGE_NOZZLE" : "OTHER",
        standard: "",
        rating: "",
        nominalSize: "",
        facing: "",
        hasBlindFlange: false,
        flangeMasterId: null,
        sourceRef: "",
        matchStatus: "UNMATCHED",
        axisDir: "+Z",
        zMode: "TOP_OF_BODY",
        projectionLengthMm: 150,
        isAssumedProjection: true,
        diameterMm: out.scale ? Number((nz.diameterRaw * out.scale).toFixed(1)) : null,
        verifiedStatus: "UNVERIFIED"
      });
    }
  }

  // 見やすくソート: 規格一致フランジ → 簡易円筒(表一致) → 未登録/未紐付（番号順）
  const orderRank = { MASTER_MATCHED: 0, SIMPLE_CYLINDER: 1, MASTER_UNREGISTERED: 2, UNMATCHED: 3 };
  out.nozzleMatches.sort(
    (a, b) =>
      (orderRank[a.matchStatus] - orderRank[b.matchStatus]) ||
      ((parseInt(a.tagNo, 10) || 999) - (parseInt(b.tagNo, 10) || 999))
  );

  return out;
}

/**
 * 【V8.14】線が交わる所・T 字に突き当たる所で線を区切り、線で囲まれた領域を見つける。
 *
 * detectAutoLoopsAndCircles は「端と端がつながった線」だけをたどるので、機械の外形図に多い
 * 「長い線に別の線が突き当たっている（T 字）」「線どうしが交差している」図では、形を拾えない。
 * ここでは、すべての線を交点で区切って平面グラフにし、
 *   outlines … つながった線のかたまり（＝ 1 つの図）ごとの、いちばん外側の輪郭（図の外形）
 *   regions  … その内側の、線で囲まれた領域（面）
 * を返す。円弧は短い直線に分けて扱う（輪郭は直線だけでできた多角形になる）。
 *
 * 前提: 寸法線・引出線・ハッチング・表題欄・図枠は、呼び出し側で除いてある（opts.excludeEntityIds でも除ける）。
 * 適用範囲: 線分の数が opts.maxSegments（既定 15,000）を超える図面では、時間がかかるので何もしない（skipped に理由）。
 * 既にある輪郭（opts.existingLoops）と同じ形のものは返さない。
 */
export function detectCrossingRegions(visibleEntities, eps = 0.05, opts = {}) {
  const out = { outlines: [], regions: [], skipped: "", stats: { segments: 0, nodes: 0, edges: 0, components: 0, faces: 0 } };
  const earlyNotes = [];
  if (!Array.isArray(visibleEntities) || !Number.isFinite(eps) || eps < 0) return out;
  const maxSegments = Number.isFinite(opts.maxSegments) ? opts.maxSegments : 15000;
  const exclude = opts.excludeEntityIds instanceof Set ? opts.excludeEntityIds : new Set();
  const existing = Array.isArray(opts.existingLoops) ? opts.existingLoops : [];
  const maxRegions = Number.isFinite(opts.maxRegions) ? opts.maxRegions : 60;
  const fin = (q) => Boolean(q) && Number.isFinite(q.x) && Number.isFinite(q.y);

  // ---- 1. 線分を集める（円弧は 12° 以下の弦に分ける）
  const tooMany = `線が多すぎるため（${maxSegments.toLocaleString()} 本を超える）、交点で区切った領域は探していません`;
  const segs = [];
  const arcs = [];
  for (const ent of visibleEntities) {
    if (!ent || ent.fromDimension || ent.annotationOnly || ent.fromAcadTable) continue;
    if (!["LINE", "ARC", "LWPOLYLINE", "POLYLINE"].includes(ent.rawType)) continue;
    if (exclude.has(ent.entityId)) continue;
    let prims = [];
    try { prims = extractPrimitivesFromEntity(ent) || []; } catch (_) { prims = []; }
    for (const p of prims) {
      if (!fin(p.start) || !fin(p.end)) continue;
      if (p.type === "ARC" && fin(p.center) && p.radius > 0) {
        const sweep = arcSweepDeg(p);
        if (!(sweep > 0)) continue;
        arcs.push({ p, id: ent.entityId, sw: (sweep * Math.PI) / 180, dir: p.cw ? -1 : 1, a0: Math.atan2(p.start.y - p.center.y, p.start.x - p.center.x) });
      } else if (p.type === "LINE") {
        segs.push({ ax: p.start.x, ay: p.start.y, bx: p.end.x, by: p.end.y, id: ent.entityId });
      }
    }
    if (segs.length + arcs.length > maxSegments) { out.skipped = tooMany; return out; }
  }
  if (arcs.length > 0) {
    // 円弧を弦に分ける前に、「必ず頂点にする点」を決める:
    //   - 上下左右の端（弦で切り落とすと、囲む四角の大きさが変わってしまう）
    //   - ほかの線の端点が、円弧の上に乗っている所（円弧への T 字の突き当たり）
    //   - 直線が円弧を横切る所
    // こうしておくと、弦に分けたあとも、突き当たり・交差が同じ点でつながる。
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of segs) { x0 = Math.min(x0, s.ax, s.bx); x1 = Math.max(x1, s.ax, s.bx); y0 = Math.min(y0, s.ay, s.by); y1 = Math.max(y1, s.ay, s.by); }
    for (const a of arcs) { x0 = Math.min(x0, a.p.center.x - a.p.radius); x1 = Math.max(x1, a.p.center.x + a.p.radius); y0 = Math.min(y0, a.p.center.y - a.p.radius); y1 = Math.max(y1, a.p.center.y + a.p.radius); }
    const tolA = Math.max(eps, Math.hypot(x1 - x0, y1 - y0) * 1e-7);
    const TWO_PI = Math.PI * 2;
    const paramOf = (a, x, y) => { // 円弧の上での位置（0 = 始点, 1 = 終点）。円弧の範囲の外なら null
      let d = (Math.atan2(y - a.p.center.y, x - a.p.center.x) - a.a0) * a.dir;
      d = ((d % TWO_PI) + TWO_PI) % TWO_PI;
      const u = d / a.sw;
      return u > 0 && u < 1 ? u : null;
    };
    const searchPoints = arcs.length * (segs.length + arcs.length) <= 100000000; // 多すぎる図では、端点・交点は探さない（上下左右の端だけ）
    if (!searchPoints) earlyNotes.push("円弧が多すぎるため、円弧の途中に突き当たる線・円弧と交わる線は、つながっていないものとして扱っています（不要なレイヤー・範囲を外すと、探せることがあります）");
    for (const a of arcs) {
      const c = a.p.center, r = a.p.radius;
      const must = [];
      const add = (x, y) => { const u = paramOf(a, x, y); if (u !== null && u * a.sw * r > tolA && (1 - u) * a.sw * r > tolA) must.push({ u, x, y }); };
      for (let q = 0; q < 4; q++) add(c.x + r * Math.cos(q * Math.PI / 2), c.y + r * Math.sin(q * Math.PI / 2));
      if (searchPoints) {
        const onArc = (x, y) => { if (Math.abs(Math.hypot(x - c.x, y - c.y) - r) <= tolA) add(x, y); };
        for (const s of segs) {
          if (Math.max(s.ax, s.bx) < c.x - r - tolA || Math.min(s.ax, s.bx) > c.x + r + tolA || Math.max(s.ay, s.by) < c.y - r - tolA || Math.min(s.ay, s.by) > c.y + r + tolA) continue;
          onArc(s.ax, s.ay); onArc(s.bx, s.by);
          // 直線と円の交点（線分の途中にあるもの）
          const dx = s.bx - s.ax, dy = s.by - s.ay, fx = s.ax - c.x, fy = s.ay - c.y;
          const A = dx * dx + dy * dy; if (!(A > 0)) continue;
          const B = 2 * (fx * dx + fy * dy), C = fx * fx + fy * fy - r * r, D = B * B - 4 * A * C;
          if (D < -4 * A * (2 * r * tolA + tolA * tolA)) continue; // 円から許容差より離れている
          if (D <= 0) { // 接している（計算の誤差で、わずかに負になることがある）: 接点を、円の上に置く
            const t = -B / (2 * A);
            if (t > 0 && t < 1) { const px = s.ax + dx * t - c.x, py = s.ay + dy * t - c.y, pl = Math.hypot(px, py); if (pl > 0) add(c.x + px * r / pl, c.y + py * r / pl); }
            continue;
          }
          const sq = Math.sqrt(D);
          for (const t of [(-B - sq) / (2 * A), (-B + sq) / (2 * A)]) if (t > 0 && t < 1) add(s.ax + dx * t, s.ay + dy * t);
        }
        for (const b of arcs) { if (b === a) continue; onArc(b.p.start.x, b.p.start.y); onArc(b.p.end.x, b.p.end.y); }
      }
      must.sort((m, n) => m.u - n.u);
      const stops = [{ u: 0, x: a.p.start.x, y: a.p.start.y }];
      for (const m of must) if ((m.u - stops[stops.length - 1].u) * a.sw * r > tolA) stops.push(m);
      stops.push({ u: 1, x: a.p.end.x, y: a.p.end.y });
      for (let k = 1; k < stops.length; k++) {
        const s0 = stops[k - 1], s1 = stops[k];
        const n = Math.max(1, Math.ceil(((s1.u - s0.u) * a.sw * 180 / Math.PI) / 12 - 1e-9));
        let prev = { x: s0.x, y: s0.y };
        for (let i = 1; i <= n; i++) {
          const ang = a.a0 + a.dir * a.sw * (s0.u + (s1.u - s0.u) * (i / n));
          const cur = i === n ? { x: s1.x, y: s1.y } : { x: c.x + r * Math.cos(ang), y: c.y + r * Math.sin(ang) };
          segs.push({ ax: prev.x, ay: prev.y, bx: cur.x, by: cur.y, id: a.id });
          prev = cur;
        }
      }
      if (segs.length > maxSegments) { out.skipped = tooMany; return out; }
    }
  }
  out.stats.segments = segs.length;
  if (segs.length < 3) return out;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of segs) {
    minX = Math.min(minX, s.ax, s.bx); maxX = Math.max(maxX, s.ax, s.bx);
    minY = Math.min(minY, s.ay, s.by); maxY = Math.max(maxY, s.ay, s.by);
  }
  const W = maxX - minX, H = maxY - minY, diag = Math.hypot(W, H);
  if (!(diag > 0)) return out;
  const tol = Math.max(eps, diag * 1e-7);

  // ---- 2. 節点（近い点は 1 つにまとめる）
  const nodes = [];
  const nodeGrid = new Map();
  const ncell = Math.max(tol * 2, diag * 1e-6);
  const getNode = (x, y) => {
    const gx = Math.floor(x / ncell), gy = Math.floor(y / ncell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const list = nodeGrid.get((gx + dx) + ":" + (gy + dy));
      if (!list) continue;
      for (const ni of list) if (Math.hypot(nodes[ni].x - x, nodes[ni].y - y) <= tol) return ni;
    }
    const ni = nodes.length; nodes.push({ x, y });
    const key = gx + ":" + gy;
    if (!nodeGrid.has(key)) nodeGrid.set(key, []);
    nodeGrid.get(key).push(ni);
    return ni;
  };

  // ---- 3. 交点・突き当たりを探す（格子で近い線分だけを調べる）
  //   ます目の大きさは、ふつうは対角の 1/400。短い線が大半の図（広い図面の中の細かい詳細図など）では、
  //   線の長さ（中央値）に合わせて細かくする（1 つのます目に線が集まりすぎないように）。
  const tooDense = "線が込み入りすぎているため、交点で区切った領域は探していません（不要なレイヤー・範囲を外すと、探せることがあります）";
  for (const s of segs) { s.len = Math.hypot(s.bx - s.ax, s.by - s.ay); s.splits = []; }
  const lens = segs.map((s) => s.len).filter((l) => l > tol).sort((a, b) => a - b);
  const medLen = lens.length ? lens[Math.floor(lens.length / 2)] : diag;
  const regCount = (c) => { let n = 0; for (const l of lens) n += Math.ceil(l / (c * 0.5)) * 2 + 2; return n; };
  let cell = Math.max(tol * 8, Math.min(diag / 400, Math.max(medLen * 2, diag / 4000)));
  const coarse = Math.max(diag / 400, tol * 8);
  while (regCount(cell) > 3000000 && cell < coarse) cell = Math.min(cell * 2, coarse); // 細かすぎるときは、少しずつ粗くする
  if (regCount(cell) > 3000000) { out.skipped = tooDense; return out; }
  const grid = new Map();
  segs.forEach((s, i) => {
    if (!(s.len > tol)) return;
    const steps = Math.max(1, Math.ceil(s.len / (cell * 0.5)));
    const seen = new Set();
    for (let k = 0; k < steps; k++) {
      // 線を短く区切り、その区間を囲む四角（許容差の分だけ広げる）にかかるます目に入れる。取りこぼしは無い
      const xa = s.ax + (s.bx - s.ax) * (k / steps), ya = s.ay + (s.by - s.ay) * (k / steps);
      const xb = s.ax + (s.bx - s.ax) * ((k + 1) / steps), yb = s.ay + (s.by - s.ay) * ((k + 1) / steps);
      const gx0 = Math.floor((Math.min(xa, xb) - tol - minX) / cell), gx1 = Math.floor((Math.max(xa, xb) + tol - minX) / cell);
      const gy0 = Math.floor((Math.min(ya, yb) - tol - minY) / cell), gy1 = Math.floor((Math.max(ya, yb) + tol - minY) / cell);
      for (let gx = gx0; gx <= gx1; gx++) for (let gy = gy0; gy <= gy1; gy++) {
        const key = gx * 100003 + gy;
        if (seen.has(key)) continue;
        seen.add(key);
        if (!grid.has(key)) grid.set(key, []);
        grid.get(key).push(i);
      }
    }
  });
  const projT = (s, x, y) => ((x - s.ax) * (s.bx - s.ax) + (y - s.ay) * (s.by - s.ay)) / (s.len * s.len);
  const distTo = (s, x, y) => {
    const t = Math.max(0, Math.min(1, projT(s, x, y)));
    return Math.hypot(s.ax + (s.bx - s.ax) * t - x, s.ay + (s.by - s.ay) * t - y);
  };
  const addSplit = (s, x, y) => {
    const t = projT(s, x, y);
    if (t <= 0 || t >= 1) return;
    if (t * s.len <= tol || (1 - t) * s.len <= tol) return; // 端点とみなせる
    s.splits.push({ t, node: getNode(x, y) });
  };
  const pairSeen = new Set();
  const N = segs.length;
  // 調べる組み合わせ・区切る点が多すぎる図は、途中でやめる（画面が固まらないように。数で決めるので、同じ図面ではいつも同じ結果）
  let pairBudget = 0, splitCount = 0;
  for (const list of grid.values()) pairBudget += list.length * (list.length - 1) / 2;
  if (pairBudget > 6000000) { out.skipped = tooDense; return out; }
  for (const list of grid.values()) {
    for (let a = 0; a < list.length; a++) {
      const i = list[a], s1 = segs[i];
      for (let b = a + 1; b < list.length; b++) {
        const j = list[b], s2 = segs[j];
        const pk = i < j ? i * N + j : j * N + i;
        if (pairSeen.has(pk)) continue;
        pairSeen.add(pk);
        // 囲む四角が離れていれば交わらない
        if (Math.max(s1.ax, s1.bx) < Math.min(s2.ax, s2.bx) - tol || Math.max(s2.ax, s2.bx) < Math.min(s1.ax, s1.bx) - tol ||
            Math.max(s1.ay, s1.by) < Math.min(s2.ay, s2.by) - tol || Math.max(s2.ay, s2.by) < Math.min(s1.ay, s1.by) - tol) continue;
        // 端点が相手の線に乗っている（T 字・重なり）
        let touched = false;
        for (const [px, py] of [[s1.ax, s1.ay], [s1.bx, s1.by]]) if (distTo(s2, px, py) <= tol) { addSplit(s2, px, py); touched = true; }
        for (const [px, py] of [[s2.ax, s2.ay], [s2.bx, s2.by]]) if (distTo(s1, px, py) <= tol) { addSplit(s1, px, py); touched = true; }
        if (touched) continue;
        // 途中どうしで交差している
        const d1x = s1.bx - s1.ax, d1y = s1.by - s1.ay, d2x = s2.bx - s2.ax, d2y = s2.by - s2.ay;
        const den = d1x * d2y - d1y * d2x;
        if (Math.abs(den) <= 1e-12 * s1.len * s2.len) continue;
        const t = ((s2.ax - s1.ax) * d2y - (s2.ay - s1.ay) * d2x) / den;
        const u = ((s2.ax - s1.ax) * d1y - (s2.ay - s1.ay) * d1x) / den;
        if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
        const x = s1.ax + d1x * t, y = s1.ay + d1y * t;
        const ni = getNode(x, y);
        s1.splits.push({ t, node: ni });
        s2.splits.push({ t: u, node: ni });
        if (++splitCount > 120000) { out.skipped = tooDense; return out; }
      }
    }
  }

  // ---- 4. 区切った線分を辺にする（同じ辺は 1 本にまとめる）
  const edgeKey = new Map();
  const edges = []; // { u, v, id }
  for (const s of segs) {
    if (!(s.len > tol)) continue;
    const pts = [{ t: 0, node: getNode(s.ax, s.ay) }, ...s.splits, { t: 1, node: getNode(s.bx, s.by) }].sort((p, q) => p.t - q.t);
    for (let k = 1; k < pts.length; k++) {
      const u = pts[k - 1].node, v = pts[k].node;
      if (u === v) continue;
      const key = u < v ? u + ":" + v : v + ":" + u;
      if (edgeKey.has(key)) continue;
      edgeKey.set(key, edges.length);
      edges.push({ u, v, id: s.id, alive: true });
    }
  }
  out.stats.nodes = nodes.length; out.stats.edges = edges.length;
  if (edges.length < 3) return out;

  // ---- 5. 面をたどる。行き止まりの線・橋（両側が同じ面の線）は外して、たどり直す
  const adj = nodes.map(() => []);
  edges.forEach((e, ei) => { adj[e.u].push(ei); adj[e.v].push(ei); });
  const other = (ei, n) => (edges[ei].u === n ? edges[ei].v : edges[ei].u);
  const pruneDangling = () => {
    const deg = nodes.map((_, n) => adj[n].reduce((c, ei) => c + (edges[ei].alive ? 1 : 0), 0));
    const q = [];
    deg.forEach((d, n) => { if (d === 1) q.push(n); });
    while (q.length) {
      const n = q.pop();
      if (deg[n] !== 1) continue;
      const ei = adj[n].find((x) => edges[x].alive);
      if (ei === undefined) continue;
      edges[ei].alive = false; deg[n] = 0;
      const m = other(ei, n);
      deg[m]--; if (deg[m] === 1) q.push(m);
    }
  };
  let faces = [];
  for (let iter = 0; iter < 12; iter++) {
    pruneDangling();
    // 各節点から出る辺を、角度の順に並べる
    const outList = nodes.map(() => []);
    edges.forEach((e, ei) => {
      if (!e.alive) return;
      outList[e.u].push({ he: ei * 2, to: e.v, ang: Math.atan2(nodes[e.v].y - nodes[e.u].y, nodes[e.v].x - nodes[e.u].x) });
      outList[e.v].push({ he: ei * 2 + 1, to: e.u, ang: Math.atan2(nodes[e.u].y - nodes[e.v].y, nodes[e.u].x - nodes[e.v].x) });
    });
    const posOf = new Map();
    outList.forEach((list) => { list.sort((a, b) => a.ang - b.ang); list.forEach((o, k) => posOf.set(o.he, k)); });
    const faceOf = new Int32Array(edges.length * 2).fill(-1);
    faces = [];
    for (let ei = 0; ei < edges.length; ei++) {
      if (!edges[ei].alive) continue;
      for (const he0 of [ei * 2, ei * 2 + 1]) {
        if (faceOf[he0] >= 0) continue;
        const fi = faces.length; const walk = [];
        let he = he0, guard = 0;
        while (faceOf[he] < 0 && guard++ < edges.length * 2 + 5) {
          faceOf[he] = fi;
          const e = edges[he >> 1];
          const from = (he & 1) ? e.v : e.u, to = (he & 1) ? e.u : e.v;
          walk.push({ from, ei: he >> 1 });
          // to から出る辺のうち、来た向きの逆（to→from）から時計回りに 1 つ隣
          const list = outList[to];
          const k = posOf.get(he ^ 1);
          he = list[(k - 1 + list.length) % list.length].he;
        }
        faces.push(walk);
      }
    }
    let bridges = 0;
    for (let ei = 0; ei < edges.length; ei++) {
      if (edges[ei].alive && faceOf[ei * 2] === faceOf[ei * 2 + 1]) { edges[ei].alive = false; bridges++; }
    }
    if (bridges === 0) break;
  }

  // ---- 6. 面を多角形にする（同じ節点を 2 度通る面は、単純な輪に分ける）
  const signedArea = (ns) => { let a = 0; for (let i = 0; i < ns.length; i++) { const p = nodes[ns[i]], q = nodes[ns[(i + 1) % ns.length]]; a += p.x * q.y - q.x * p.y; } return a / 2; };
  const splitSimple = (walk) => {
    const cycles = [], path = [], at = new Map();
    for (const w of walk) {
      if (at.has(w.from)) {
        const k = at.get(w.from);
        const cyc = path.splice(k);
        for (const c of cyc) at.delete(c.from);
        if (cyc.length >= 3) cycles.push(cyc);
      }
      at.set(w.from, path.length); path.push(w);
    }
    if (path.length >= 3) cycles.push(path);
    return cycles;
  };
  // 節点ごとの、つながったかたまりの番号
  const comp = new Int32Array(nodes.length).fill(-1);
  let nComp = 0;
  for (let n = 0; n < nodes.length; n++) {
    if (comp[n] >= 0 || !adj[n].some((ei) => edges[ei].alive)) continue;
    const st = [n]; comp[n] = nComp;
    while (st.length) { const c = st.pop(); for (const ei of adj[c]) { if (!edges[ei].alive) continue; const m = other(ei, c); if (comp[m] < 0) { comp[m] = nComp; st.push(m); } } }
    nComp++;
  }
  out.stats.components = nComp; out.stats.faces = faces.length;

  const makeRecord = (cyc) => recordFromPoints(cyc.map((w) => ({ x: nodes[w.from].x, y: nodes[w.from].y, id: edges[w.ei].id })));
  const recordFromPoints = (ptsIn) => {
    // 一直線に並んだ点を間引く（T 字で区切っただけの点を消す）
    let pts = ptsIn.slice();
    const collinear = (a, b, c) => Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) <= tol * Math.hypot(c.x - a.x, c.y - a.y) &&
      ((b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y)) > 0;
    for (let changed = true; changed && pts.length > 3;) {
      changed = false;
      for (let i = 0; i < pts.length && pts.length > 3; i++) {
        const a = pts[(i - 1 + pts.length) % pts.length], b = pts[i], c = pts[(i + 1) % pts.length];
        // すき間をふさいだ辺（a.gap = a→b がふさいだ辺 / b.gap = b→c がふさいだ辺）の両端は残す（どこをふさいだかを示すため）
        if (!a.gap && !b.gap && collinear(a, b, c)) { pts.splice(i, 1); i--; changed = true; }
      }
    }
    if (pts.length < 3) return null;
    let a2 = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      a2 += p.x * q.y - q.x * p.y;
      if (p.x < x0) x0 = p.x; if (p.x > x1) x1 = p.x; if (p.y < y0) y0 = p.y; if (p.y > y1) y1 = p.y;
    }
    const areaRaw = Math.abs(a2) / 2;
    if (!(areaRaw > 0)) return null;
    if (a2 < 0) {
      // 反時計回りにそろえる。点 i の id / gap は「点 i から次の点への辺」のものなので、向きを変えたら 1 つずらす
      pts.reverse();
      const own = pts.map((p) => ({ id: p.id, gap: p.gap }));
      pts = pts.map((p, i) => { const o = own[(i + 1) % pts.length]; const q = { x: p.x, y: p.y, id: o.id }; if (o.gap) q.gap = true; return q; });
    }
    // 番号の札を置く点: 形の内側にある点（へこんだ形でも外へ出ないように、横線で切って、いちばん広い所の真ん中を使う）
    let labelPoint = { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
    {
      let bestW = -1;
      for (const f of [0.5, 0.35, 0.65, 0.2, 0.8]) {
        const yy = y0 + (y1 - y0) * f;
        const xs = [];
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          if ((p.y > yy) !== (q.y > yy)) xs.push(p.x + (q.x - p.x) * (yy - p.y) / (q.y - p.y));
        }
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const w = xs[i + 1] - xs[i];
          if (w > bestW * 1.15) { bestW = w; labelPoint = { x: (xs[i] + xs[i + 1]) / 2, y: yy }; }
        }
      }
    }
    const loop = pts.map((p, i) => {
      const q = pts[(i + 1) % pts.length];
      return { entityId: p.id, type: "LINE", start: { x: p.x, y: p.y }, end: { x: q.x, y: q.y }, reversed: false, snappedStart: { x: p.x, y: p.y }, snappedEnd: { x: q.x, y: q.y }, ...(p.gap ? { gapClose: true } : {}) };
    });
    return {
      kind: "LOOP", loopType: "CROSSING_REGION",
      entityIds: Array.from(new Set(pts.map((p) => p.id).filter((id) => id !== null && id !== undefined))),
      segmentCount: loop.length,
      bbox: { minX: x0, minY: y0, maxX: x1, maxY: y1, width: x1 - x0, height: y1 - y0 },
      center: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 },
      widthRaw: x1 - x0, heightRaw: y1 - y0, areaRaw, droppedInnerEdges: 0, labelPoint, loop
    };
  };
  /**
   * 外形の「入り江」をふさぐ: 外形の線が小さなすき間（g 以下。線の延長上なら 4g まで）から内側へ入り込んでいる所を、すき間の両端を直線でつないで閉じる。
   * 外形図では、手前の部品に隠れた線が描かれず、本体の壁が外とつながって見えることが多い。
   * つないだ所は推測なので、gapClose の印を付け、ふさいだ数（closedGaps）を記録する（画面と AI に知らせるため）。
   * pts は反時計回り。戻り値 { pts, bays: [点の列…], closed }
   */
  // 線分 a-b と c-d が、端点以外で交わるか
  const properCross = (a, b, c, d) => {
    const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
    const t = 1e-9 * (Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(d.x - c.x, d.y - c.y) + 1e-30);
    return ((d1 > t && d2 < -t) || (d1 < -t && d2 > t)) && ((d3 > t && d4 < -t) || (d3 < -t && d4 > t));
  };
  // 多角形が、自分自身と交わっていないか（押し出しで面が欠けるのを防ぐ）
  const isSimplePolygon = (pts) => {
    const n = pts.length;
    if (n > 1200) return true; // 点が多すぎるものは調べない
    for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (properCross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return false;
    }
    return true;
  };
  const closeBays = (ptsIn, g, minBayArea) => {
    let pts = ptsIn.map((p) => ({ ...p }));
    const bays = [];
    if (pts.length > 1500 || !(g > 0)) return { pts, bays, closed: 0 };
    const cross = (p, q) => p.x * q.y - q.x * p.y;
    // つなぐ線が、ほかの辺を横切るすき間はふさがない（外形が自分自身と交わってしまうため）
    const crossesAny = (i, j, n) => {
      for (let k = 0; k < n; k++) {
        const k2 = (k + 1) % n;
        if (k === i || k2 === i || k === j || k2 === j) continue;
        if (properCross(pts[i], pts[j], pts[k], pts[k2])) return true;
      }
      return false;
    };
    for (let guard = 0; guard < 40; guard++) {
      const n = pts.length;
      if (n < 5) break;
      const S = new Float64Array(n + 1);
      for (let k = 0; k < n; k++) S[k + 1] = S[k] + cross(pts[k], pts[(k + 1) % n]);
      const total = S[n];
      let best = null;
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
          if (d > g * 4 || !(d > 0)) continue;
          // g を超えるすき間（4g まで）は、つなぐ線が、隣の辺のまっすぐな延長になっているときだけふさぐ
          if (d > g) {
            const ux = (pts[j].x - pts[i].x) / d, uy = (pts[j].y - pts[i].y) / d;
            const par = (p, q) => { const l = Math.hypot(q.x - p.x, q.y - p.y); return l > 0 && Math.abs(((q.x - p.x) * uy - (q.y - p.y) * ux) / l) < 0.02; };
            if (!(par(pts[(i - 1 + n) % n], pts[i]) || par(pts[i], pts[(i + 1) % n]) || par(pts[(j - 1 + n) % n], pts[j]) || par(pts[j], pts[(j + 1) % n]))) continue;
          }
          // i → … → j を切り離したときの面積（負 = 外側の空間を囲んでいる = 入り江）
          const a1 = (S[j] - S[i] + cross(pts[j], pts[i])) / 2;
          const a2 = (total - (S[j] - S[i]) + cross(pts[i], pts[j])) / 2;
          const cand = a1 < -minBayArea ? { i, j, area: -a1, inner: true } : (a2 < -minBayArea ? { i, j, area: -a2, inner: false } : null);
          if (cand && (!best || cand.area > best.area) && !crossesAny(i, j, n)) best = cand;
        }
      }
      if (!best) break;
      const { i, j } = best;
      // 入り江の形: 最後の点から最初の点へ戻る辺が、ふさいだ辺（図面に無い線）
      const bayOf = (arr) => arr.map((p, k) => (k === arr.length - 1 ? { x: p.x, y: p.y, id: null, gap: true } : { ...p }));
      if (best.inner) {
        bays.push(bayOf(pts.slice(i, j + 1)));
        pts = [...pts.slice(0, i), { ...pts[i], gap: true, id: null }, ...pts.slice(j)];
      } else {
        bays.push(bayOf([...pts.slice(j), ...pts.slice(0, i + 1)]));
        pts = [...pts.slice(i, j), { ...pts[j], gap: true, id: null }];
      }
    }
    return { pts, bays, closed: bays.length };
  };

  const sameShape = (r, l) => {
    const b = l.bbox; if (!b) return false;
    const t = Math.max(tol * 4, Math.max(r.widthRaw, r.heightRaw) * 0.01);
    return Math.abs(b.minX - r.bbox.minX) <= t && Math.abs(b.minY - r.bbox.minY) <= t && Math.abs(b.maxX - r.bbox.maxX) <= t && Math.abs(b.maxY - r.bbox.maxY) <= t &&
      Math.abs((l.areaRaw || 0) - r.areaRaw) <= r.areaRaw * 0.02;
  };

  const outlineRecs = [], faceRecs = [];
  for (const walk of faces) {
    if (walk.length < 3) continue;
    const isOuter = signedArea(walk.map((w) => w.from)) < 0;
    const c = comp[walk[0].from];
    for (const cyc of splitSimple(walk)) {
      const rec = makeRecord(cyc);
      if (!rec) continue;
      rec.comp = c;
      (isOuter ? outlineRecs : faceRecs).push(rec);
    }
  }
  // 図面全体を囲む「四角い」かたまりで、中にほかの図があるものは、図枠とみて使わない
  // （四角でない外形や、ほかの図を囲んでいない外形は、図そのものなので使う。利用者が「図枠にも番号を付ける」にしたときは外さない）
  const frameComps = new Set();
  if (nComp > 1 && !opts.keepFrameLoops) {
    for (const r of outlineRecs) {
      if (!(r.widthRaw >= W * 0.85 && r.heightRaw >= H * 0.85)) continue;
      if (r.areaRaw < r.widthRaw * r.heightRaw * 0.98) continue; // 四角でない
      if (existing.some((l) => /^L\d+$/.test(String(l.id || "")) && sameShape(r, l))) continue; // 部品の輪郭（L#）として番号の付いた四角は、図枠ではない
      const t = tol * 4;
      const enclosesOther = outlineRecs.some((o) => o.comp !== r.comp && o.bbox.minX >= r.bbox.minX - t && o.bbox.maxX <= r.bbox.maxX + t && o.bbox.minY >= r.bbox.minY - t && o.bbox.maxY <= r.bbox.maxY + t);
      if (enclosesOther) frameComps.add(r.comp);
    }
  }
  const notes = [...earlyNotes];
  if (frameComps.size > 0) notes.push("図面全体を囲む四角いかたまりは、図枠とみて、外形・領域にしていません");
  // 表の中（ます目）は、はじめから数えない
  const boxes = Array.isArray(opts.excludeBoxes) ? opts.excludeBoxes : [];
  const inBox = (r) => boxes.some((b) => r.center.x >= b.minX && r.center.x <= b.maxX && r.center.y >= b.minY && r.center.y <= b.maxY);
  const faceCount = new Map();
  for (const r of faceRecs) faceCount.set(r.comp, (faceCount.get(r.comp) || 0) + 1);
  let outlines = outlineRecs.filter((r) => !frameComps.has(r.comp) && !inBox(r)).sort((a, b) => b.areaRaw - a.areaRaw);
  const maxOutline = outlines.length ? outlines[0].areaRaw : 0;
  // 大きい外形は、小さなすき間から入り込んだ「入り江」をふさぐ（ふさいだ所は、領域としても返す）
  // ふさぐ前の形（図面の線どおりの形）も、別の番号の外形として残す（切り欠きなど、実物でも開いている所かもしれないため）
  const beforeClosing = [];
  if (opts.closeGaps !== false) {
    outlines = outlines.map((r) => {
      if (r.areaRaw < maxOutline * 0.02) return r;
      const g = Math.max(tol * 4, Math.max(r.widthRaw, r.heightRaw) * 0.015);
      const res = closeBays(r.loop.map((sg) => ({ x: sg.start.x, y: sg.start.y, id: sg.entityId })), g, Math.max(g * g, r.areaRaw * 0.002));
      if (res.closed === 0) return r;
      const rec = recordFromPoints(res.pts);
      // ふさいだ結果が自分自身と交わる形になったら、ふさぐ前の形を使う
      if (!rec || !isSimplePolygon(rec.loop.map((sg) => sg.start))) return r;
      rec.comp = r.comp; rec.closedGaps = res.closed;
      for (const bay of res.bays) { const br = recordFromPoints(bay); if (br) { br.comp = r.comp; br.fromGap = true; faceRecs.push(br); } }
      r.unclosedOf = rec; beforeClosing.push(r);
      return rec;
    });
    outlines = outlines.concat(beforeClosing).sort((a, b) => b.areaRaw - a.areaRaw);
  }
  const compOutlineArea = new Map();
  for (const r of outlines) compOutlineArea.set(r.comp, Math.max(compOutlineArea.get(r.comp) || 0, r.areaRaw));
  // 細長い長方形だけのかたまり（線に分解された寸法線・引出線の箱など）は、図の外形として扱わない
  const thinComps = new Set();
  for (const r of outlines) {
    const lo = Math.min(r.widthRaw, r.heightRaw), hi = Math.max(r.widthRaw, r.heightRaw);
    // 中が仕切られているもの（補強のある梁など）は、部品の図なので残す
    if (r.segmentCount <= 4 && lo < hi * 0.2 && (faceCount.get(r.comp) || 0) <= 1) thinComps.add(r.comp);
  }
  const maxOutlines = Math.max(1, Number(opts.maxOutlines) || 12);
  const simple = (r) => isSimplePolygon(r.loop.map((sg) => sg.start));
  const allOutlines = outlines
    .filter(simple)
    .filter((r) => !thinComps.has(r.comp) && r.areaRaw >= maxOutline * 0.02 && !existing.some((l) => sameShape(r, l)));
  const keptOutlines = allOutlines.slice(0, maxOutlines);
  if (allOutlines.length > keptOutlines.length) notes.push(`図の外形は、大きい順に ${keptOutlines.length} 個だけ番号を付けています（全部で ${allOutlines.length} 個）`);
  const allRegions = faceRecs
    .filter((r) => !thinComps.has(r.comp) && !inBox(r))
    .filter((r) => !frameComps.has(r.comp) && r.areaRaw >= (compOutlineArea.get(r.comp) || 0) * 0.015 && r.areaRaw >= maxOutline * 0.003)
    // ごく細長い領域（よろい戸の羽根・二重線のすき間など）は、部品の形としては使いにくいので返さない
    .filter((r) => Math.min(r.widthRaw, r.heightRaw) >= Math.max(r.widthRaw, r.heightRaw) * 0.05)
    .filter((r) => !existing.some((l) => sameShape(r, l)) && !outlines.some((o) => sameShape(r, o)))
    .sort((a, b) => b.areaRaw - a.areaRaw)
    .filter(simple);
  const keptRegions = allRegions.slice(0, maxRegions);
  if (allRegions.length > keptRegions.length) notes.push(`領域は、大きい順に ${keptRegions.length} 個だけ番号を付けています（全部で ${allRegions.length} 個）`);
  keptOutlines.forEach((r, i) => { r.id = `S${i + 1}`; r.outline = true; });
  keptRegions.forEach((r, i) => { r.id = `R${i + 1}`; r.region = true; });
  // ふさぐ前の形には、ふさいだあとの外形の番号を持たせる（番号が付かなかったときは持たせない）
  for (const r of keptOutlines) {
    if (!r.unclosedOf) continue;
    const parent = r.unclosedOf; delete r.unclosedOf;
    if (keptOutlines.includes(parent)) r.beforeClosingOf = parent.id;
  }
  for (const r of beforeClosing) delete r.unclosedOf;
  out.outlines = keptOutlines;
  out.regions = keptRegions;
  out.notes = notes;
  return out;
}

/**
 * 【V8.15】AI が座標で答えた形（P#）を、図面の線と照らし合わせるための索引を作る。
 *
 * 前提と適用範囲:
 *   - 照らし合わせる相手は、表示中の直線・円弧・円・ポリライン（寸法・表の線は除く）。
 *   - 「図面の線に乗っている」とは、許容差 tol（eps の 2 倍と、図面の対角の 0.02% の大きい方）以内にあること。
 *   - 円弧・円は、弦に分けずに、そのままの形で距離を測る。
 */
export function createDrawingMatcher(visibleEntities, eps = 0.05) {
  const prims = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  const fin = (q) => Boolean(q) && Number.isFinite(q.x) && Number.isFinite(q.y);
  const exX = [], exY = []; // 線の端点（図の大きさを、外れ値に引きずられずに見積もるため）
  const mark = (x, y) => { grow(x, y); exX.push(x); exY.push(y); };
  for (const ent of Array.isArray(visibleEntities) ? visibleEntities : []) {
    if (!ent || ent.fromDimension || ent.annotationOnly || ent.fromAcadTable || !ent.geometry) continue;
    if (ent.rawType === "CIRCLE") {
      const g = ent.geometry;
      if (fin(g.center) && g.radius > 0 && Number.isFinite(g.radius)) {
        prims.push({ t: 1, cx: g.center.x, cy: g.center.y, r: g.radius, a0: 0, sw: Math.PI * 2, dir: 1, full: true });
        mark(g.center.x - g.radius, g.center.y - g.radius); mark(g.center.x + g.radius, g.center.y + g.radius);
      }
      continue;
    }
    if (!["LINE", "ARC", "LWPOLYLINE", "POLYLINE"].includes(ent.rawType)) continue;
    let ps = [];
    try { ps = extractPrimitivesFromEntity(ent) || []; } catch (_) { ps = []; }
    for (const p of ps) {
      if (!fin(p.start) || !fin(p.end)) continue;
      if (p.type === "ARC" && fin(p.center) && p.radius > 0) {
        const sweep = arcSweepDeg(p);
        if (!(sweep > 0)) continue;
        const sw = (sweep * Math.PI) / 180;
        // 一周とみなすのは、切れ目の長さが 0 のときだけ（半径の大きい円弧の、わずかな角度の切れ目を、線があるものとしない）
        prims.push({ t: 1, cx: p.center.x, cy: p.center.y, r: p.radius, a0: Math.atan2(p.start.y - p.center.y, p.start.x - p.center.x), sw, dir: p.cw ? -1 : 1, full: (Math.PI * 2 - sw) * p.radius <= 1e-9,
          sx: p.start.x, sy: p.start.y, ex: p.end.x, ey: p.end.y });
        // 囲む四角は、円全体ではなく円弧そのもの（半径の大きい浅い円弧 1 本で、図の大きさを大きく見積もらない）
        let ext = [];
        try { ext = arcExtremePoints(p) || []; } catch (_) { ext = []; }
        for (const q of [p.start, p.end, ...ext]) if (fin(q)) mark(q.x, q.y);
      } else if (p.type === "LINE") {
        prims.push({ t: 0, ax: p.start.x, ay: p.start.y, bx: p.end.x, by: p.end.y });
        mark(p.start.x, p.start.y); mark(p.end.x, p.end.y);
      }
    }
  }
  const empty = prims.length === 0;
  if (empty) { x0 = y0 = 0; x1 = y1 = 1; }
  const diag = Math.hypot(x1 - x0, y1 - y0) || 1;
  // 図の大きさの見積もり: 端点の 1%〜99% の範囲（遠く離れた図形が少しあっても、引きずられない）
  let extent = diag;
  if (exX.length >= 200) {
    const span = (arr) => { const s = Float64Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.ceil(s.length * 0.99) - 1)] - s[Math.floor(s.length * 0.01)]; };
    const e2 = Math.hypot(span(exX), span(exY));
    if (e2 > 0) extent = Math.min(diag, e2);
  }
  // 許容差: 線をつなぐ許容差の 2 倍。ただし図の大きさの 0.02% を超えない
  // （図の大きさに合わせて広げない: 離れた所に図形が 1 つあるだけで、形を太らせた答えが通ってしまうため）。
  const tol = Math.min(Math.max((Number.isFinite(eps) && eps > 0 ? eps : 0.05) * 2, 1e-3), Math.max(extent * 2e-4, 2e-4));
  let cell = Math.max(extent / Math.max(50, Math.min(1000, Math.sqrt(prims.length) * 2)), tol * 4);
  let grid = new Map();
  const TWO_PI = Math.PI * 2;
  // ます目の索引を作る。登録の数が budget を超えたら、途中でやめて -1 を返す（ます目が細かすぎる）
  const budget = Math.max(6e6, prims.length * 12);
  const buildGrid = () => {
    grid = new Map();
    let total = 0;
    const reg = (x, y, i) => {
      const gx = Math.floor((x - x0) / cell), gy = Math.floor((y - y0) / cell);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        const k = (gx + dx) * 100003 + (gy + dy);
        let a = grid.get(k); if (!a) { a = []; grid.set(k, a); }
        if (a[a.length - 1] !== i) { a.push(i); total++; }
      }
    };
    for (let i = 0; i < prims.length; i++) {
      const p = prims[i];
      if (p.t === 0) {
        const len = Math.hypot(p.bx - p.ax, p.by - p.ay), n = Math.max(1, Math.ceil(len / (cell * 0.5)));
        if (total + n > budget) return -1;
        for (let k = 0; k <= n; k++) reg(p.ax + (p.bx - p.ax) * (k / n), p.ay + (p.by - p.ay) * (k / n), i);
      } else {
        const n = Math.max(2, Math.ceil((p.r * p.sw) / (cell * 0.5)));
        if (total + n > budget) return -1;
        for (let k = 0; k <= n; k++) { const a = p.a0 + p.dir * p.sw * (k / n); reg(p.cx + p.r * Math.cos(a), p.cy + p.r * Math.sin(a), i); }
      }
      if (total > budget) return -1;
    }
    return total;
  };
  // ます目の大きさを決める。必ず「いまの cell で作った索引」で終わること（cell だけ変えて索引を作り直さないと、何も見つからなくなる）
  let gridTotal = buildGrid();
  // とても長い線がある図（遠くまで延びる線など）: 登録が多すぎたら、ます目を粗くする
  for (let it = 0; gridTotal < 0 && it < 40; it++) { cell *= 4; gridTotal = buildGrid(); }
  // 線が 1 か所に集まっている図（線に分解された文字・ロゴなど）: ます目を細かくする
  // （1 つのます目に線が多すぎると、照らし合わせに時間がかかり、画面が固まる）
  for (let it = 0; it < 8 && gridTotal >= 0; it++) {
    if (gridTotal / Math.max(1, grid.size) <= 40 || cell / 2 < tol * 4 || gridTotal * 4 > 5e6) break;
    const prevCell = cell;
    cell /= 2;
    const t2 = buildGrid();
    if (t2 < 0) { cell = prevCell; gridTotal = buildGrid(); break; }
    gridTotal = t2;
  }
  const distTo = (p, x, y) => {
    if (p.t === 0) {
      const dx = p.bx - p.ax, dy = p.by - p.ay, L2 = dx * dx + dy * dy;
      let t = L2 > 0 ? ((x - p.ax) * dx + (y - p.ay) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
      return Math.hypot(x - (p.ax + dx * t), y - (p.ay + dy * t));
    }
    const d = Math.hypot(x - p.cx, y - p.cy);
    if (p.full) return Math.abs(d - p.r);
    let u = (Math.atan2(y - p.cy, x - p.cx) - p.a0) * p.dir; u = ((u % TWO_PI) + TWO_PI) % TWO_PI;
    if (u <= p.sw) return Math.abs(d - p.r);
    return Math.min(Math.hypot(x - p.sx, y - p.sy), Math.hypot(x - p.ex, y - p.ey));
  };
  /** (x, y) から許容差以内にある線の番号（内部の通し番号）の一覧 */
  const near = (x, y) => {
    const out = [];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return out;
    const a = grid.get(Math.floor((x - x0) / cell) * 100003 + Math.floor((y - y0) / cell));
    if (a) for (const i of a) if (distTo(prims[i], x, y) <= tol) out.push(i);
    return out;
  };
  // 辺 a + s·d（0 ≤ s ≤ len）のうち、図面の線 p から許容差以内にある範囲 [s0, s1] の一覧
  const coverBy = (p, a, dx, dy, len, out) => {
    const push = (s0, s1) => { s0 = Math.max(0, s0); s1 = Math.min(len, s1); if (s1 >= s0) out.push([s0, s1]); };
    // 点 (qx, qy) を中心とする半径 rr の円の中にある範囲
    const disc = (qx, qy, rr) => {
      const wx = a.x - qx, wy = a.y - qy, bq = wx * dx + wy * dy, D = bq * bq - (wx * wx + wy * wy - rr * rr);
      if (D < 0) return null;
      const sq = Math.sqrt(D); return [-bq - sq, -bq + sq];
    };
    if (p.t === 0) {
      const ex = p.bx - p.ax, ey = p.by - p.ay, L = Math.hypot(ex, ey);
      let lo = Infinity, hi = -Infinity;
      const add = (iv) => { if (iv) { lo = Math.min(lo, iv[0]); hi = Math.max(hi, iv[1]); } };
      if (L > 0) {
        const ux = ex / L, uy = ey / L;
        const cn = dx * -uy + dy * ux; // 辺と線のなす角の sin
        // 辺を横切るだけの線（なす角が 30° を超える線）は、数えない。
        // 角度をこれより厳しくはしない: 板厚を表す 2 本の平行線（間隔が許容差より狭い）のあいだを、
        // 外形が斜めに渡る短い辺がある（ずれは許容差の中）。沿っているかどうかは、下の「線から許容差以内」で決まる。
        if (Math.abs(cn) > 0.5) return;
        const ce = dx * ux + dy * uy;
        const u0 = (a.x - p.ax) * ux + (a.y - p.ay) * uy, v0 = (a.x - p.ax) * -uy + (a.y - p.ay) * ux;
        let s0 = -Infinity, s1 = Infinity, okRect = true;
        // 線の端の先へは、許容差の 1/4 だけ延ばす（線をつなぐ許容差の半分。端どうしがその許容差でつながる線は、切れ目なしとみなす）。
        // これより大きく延ばさない: 短い線が、すき間を空けて並んでいる所（破線のように描かれた線・目盛り）を、線があるものとしないため
        for (const [f0, c, lo2, hi2] of [[u0, ce, -tol / 4, L + tol / 4], [v0, cn, -tol, tol]]) {
          if (Math.abs(c) < 1e-12) { if (f0 < lo2 || f0 > hi2) okRect = false; continue; }
          const t0 = (lo2 - f0) / c, t1 = (hi2 - f0) / c;
          s0 = Math.max(s0, Math.min(t0, t1)); s1 = Math.min(s1, Math.max(t0, t1));
        }
        if (okRect && s1 >= s0) add([s0, s1]);
      }
      if (hi >= lo) push(lo, hi);
      return;
    }
    // 円弧・円: 半径 ±許容差 の帯の中にある範囲を求め、その中を細かく調べる（円弧の範囲の外は数えない）
    const outer = disc(p.cx, p.cy, p.r + tol);
    if (!outer) return;
    const inner = p.r > tol ? disc(p.cx, p.cy, p.r - tol) : null;
    const spans = inner ? [[outer[0], inner[0]], [inner[1], outer[1]]] : [outer];
    for (const sp of spans) {
      const s0 = Math.max(0, sp[0]), s1 = Math.min(len, sp[1]);
      if (!(s1 >= s0)) continue;
      const n = Math.max(2, Math.min(512, Math.ceil((s1 - s0) / tol)));
      let runStart = null, prev = null;
      for (let k = 0; k <= n; k++) {
        const s = s0 + (s1 - s0) * (k / n);
        const hit = distTo(p, a.x + dx * s, a.y + dy * s) <= tol;
        if (hit) { if (runStart === null) runStart = s; prev = s; }
        if ((!hit || k === n) && runStart !== null) { out.push([runStart, prev]); runStart = null; }
      }
    }
  };
  let stamp = new Int32Array(prims.length), stampNo = 0;
  /**
   * 2 点を結ぶ辺が、図面の線に乗っているか。
   * 辺の全長が、辺に沿った図面の線（または円弧・円）から許容差以内にあること。
   * 線の無い所の長さの合計が、許容差を超えたら「乗っていない」。
   * （割合では見ない: 長い辺なら、扉の開口や切り欠きをまたいでも通ってしまうため）
   */
  const edgeOnDrawing = (a, b) => {
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) return false;
    const na = near(a.x, a.y), nb = near(b.x, b.y);
    if (len <= tol) return na.length > 0 || nb.length > 0;
    // 図面の円弧・円の上の 2 点を結ぶ短い弦（中心角 15° 以下）は、その円弧をなぞったものとみなす
    for (const i of na) {
      const p = prims[i];
      if (p.t !== 1 || len > 2 * p.r * Math.sin((15.5 * Math.PI) / 360)) continue;
      // 同じ円の上にある円弧（中心・半径が許容差の中で同じ）を集める。b も、そのどれかの上にあること
      const grp = [];
      let bOn = false;
      for (const j of new Set([...na, ...nb])) {
        const q = prims[j];
        if (q.t !== 1 || Math.hypot(q.cx - p.cx, q.cy - p.cy) > tol || Math.abs(q.r - p.r) > tol) continue;
        grp.push(q); if (nb.includes(j)) bOn = true;
      }
      if (!bOn) continue;
      // a から b へ、円の上を近い方へ回る角度の範囲 [0, span] のうち、円弧のある範囲を足し合わせる
      const ta = Math.atan2(a.y - p.cy, a.x - p.cx), tb = Math.atan2(b.y - p.cy, b.x - p.cx);
      let dth = tb - ta; while (dth > Math.PI) dth -= TWO_PI; while (dth <= -Math.PI) dth += TWO_PI;
      const span = Math.abs(dth), ds = dth >= 0 ? 1 : -1;
      const av = [];
      let whole = false;
      for (const q of grp) {
        if (q.full) { whole = true; break; }
        // q のある範囲を、a からの回る向きで測った角度 u にする
        const c0 = q.dir === 1 ? q.a0 : q.a0 - q.sw; // 反時計回りで見た始まり
        let u0 = ds === 1 ? c0 - ta : ta - (c0 + q.sw);
        u0 = ((u0 % TWO_PI) + TWO_PI) % TWO_PI;
        for (const s of [u0, u0 - TWO_PI]) { const lo = Math.max(0, s), hi = Math.min(span, s + q.sw); if (hi >= lo) av.push([lo, hi]); }
      }
      if (whole) return true;
      av.sort((m, n) => m[0] - n[0]);
      let cov = 0, e = 0;
      for (const [s0, s1] of av) { if (s1 <= e) continue; cov += s1 - Math.max(s0, e); e = s1; }
      // 円弧の無い所の長さが、許容差以内（円弧の切れ目をまたいでいない）
      if ((span - cov) * p.r <= tol) return true;
    }
    // 両端が、図面の線の上にあること
    if (na.length === 0 || nb.length === 0) return false;
    const dx = (b.x - a.x) / len, dy = (b.y - a.y) / len;
    // 辺の近くを通る線を集める（ます目を、辺に沿ってたどる）
    if (++stampNo > 2e9) { stamp = new Int32Array(prims.length); stampNo = 1; }
    const ivs = [];
    const n = Math.max(1, Math.ceil(len / (cell * 0.5)));
    for (let k = 0; k <= n; k++) {
      const x = a.x + (b.x - a.x) * (k / n), y = a.y + (b.y - a.y) * (k / n);
      const lst = grid.get(Math.floor((x - x0) / cell) * 100003 + Math.floor((y - y0) / cell));
      if (!lst) continue;
      for (const i of lst) { if (stamp[i] === stampNo) continue; stamp[i] = stampNo; coverBy(prims[i], a, dx, dy, len, ivs); }
    }
    if (ivs.length === 0) return false;
    ivs.sort((p, q) => p[0] - q[0]);
    let covered = 0, end = 0;
    for (const [s0, s1] of ivs) { if (s1 <= end) continue; covered += s1 - Math.max(s0, end); end = s1; }
    return len - covered <= tol;
  };
  return { tol, diag, empty, bbox: { minX: x0, minY: y0, maxX: x1, maxY: y1 }, primCount: prims.length, near, edgeOnDrawing };
}

/** AI が座標で答えた形（P#）の、点の数の上限 */
export const AI_SHAPE_MAX_POINTS = 600;

/**
 * 【V8.15】AI が座標で答えた多角形（図面上の座標。縮尺を掛ける前）から、輪郭（L# などと同じ形式）を作る。
 *
 * 安全の考え方:
 *   - 形そのものは AI の読み取りなので、辺の 1 本 1 本を図面の線と照らし合わせる。
 *     図面の線に乗っていない辺（offDrawing）は、図面に無い線。その数を offEdges に入れ、呼び出し側で仮定モデルにする。
 *   - 自分自身と交わる形・図面の範囲の外に出る形・点が少なすぎる／多すぎる形は、作らずに理由を返す（黙って直さない）。
 */
export function buildAiShapeItem(id, pointsIn, matcher) {
  const fail = (error) => ({ ok: false, error });
  if (!Array.isArray(pointsIn)) return fail("頂点の一覧（points）がありません");
  const raw = [];
  for (const q of pointsIn) {
    const x = Array.isArray(q) ? q[0] : q?.x, y = Array.isArray(q) ? q[1] : q?.y;
    if (typeof x !== "number" || typeof y !== "number" || !Number.isFinite(x) || !Number.isFinite(y)) return fail("頂点の座標に、数値でないものがあります");
    raw.push({ x, y });
  }
  const tol = matcher.tol;
  // 同じ点の繰り返し（始点を最後にもう一度書いたものを含む）は 1 つにまとめる
  let pts = [];
  for (const p of raw) if (pts.length === 0 || Math.hypot(p.x - pts[pts.length - 1].x, p.y - pts[pts.length - 1].y) > tol * 0.01) pts.push(p);
  while (pts.length > 1 && Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) <= tol * 0.01) pts.pop();
  if (pts.length < 3) return fail("頂点が 3 つ未満です");
  if (pts.length > AI_SHAPE_MAX_POINTS) return fail(`頂点が多すぎます（${pts.length} 個。上限 ${AI_SHAPE_MAX_POINTS} 個）`);
  const bb = matcher.bbox, pad = matcher.diag * 0.02 + tol;
  if (pts.some((p) => p.x < bb.minX - pad || p.x > bb.maxX + pad || p.y < bb.minY - pad || p.y > bb.maxY + pad)) return fail("頂点が、図面の範囲の外にあります（図面上の座標で答えているか確かめてください）");
  const n = pts.length;
  const o = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const cross = (a, b, c, d) => {
    const d1 = o(a, b, c), d2 = o(a, b, d), d3 = o(c, d, a), d4 = o(c, d, b);
    const t = 1e-9 * (Math.hypot(b.x - a.x, b.y - a.y) * Math.hypot(d.x - c.x, d.y - c.y) + 1e-30);
    return ((d1 > t && d2 < -t) || (d1 < -t && d2 > t)) && ((d3 > t && d4 < -t) || (d3 < -t && d4 > t));
  };
  // 同じ点を 2 回通る形・来た道を戻る形・2 周している形は作らない（辺どうしが重なるだけの形は、下の「交わる」では見つからない）
  let turnSum = 0;
  {
    const seen = new Set();
    const q = Math.max(tol * 0.01, 1e-9);
    for (const pt of pts) { const k = Math.round(pt.x / q) + "," + Math.round(pt.y / q); if (seen.has(k)) return fail("同じ点を 2 回通っています（1 周分の頂点を、1 回ずつ書いてください）"); seen.add(k); }
    let turn = 0;
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i + n - 1) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
      const ang = Math.atan2(o(p0, p1, p2), (p1.x - p0.x) * (p2.x - p1.x) + (p1.y - p0.y) * (p2.y - p1.y));
      if (Math.abs(ang) > Math.PI - 1e-6) return fail("来た道を戻る辺があります（頂点の順番を確かめてください）");
      turn += ang;
    }
    turnSum = turn;
  }
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    if (cross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return fail("辺どうしが交わっています（頂点の順番を確かめてください）");
  }
  if (Math.abs(Math.abs(turnSum) - Math.PI * 2) > 0.5) return fail("形が 1 周になっていません（2 周している形は使えません）");
  let a2 = 0;
  for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; a2 += p.x * q.y - q.x * p.y; }
  if (!(Math.abs(a2) / 2 > tol * tol)) return fail("面積がありません（頂点が 1 本の線の上に並んでいます）");
  if (a2 < 0) pts.reverse();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, per = 0, offLen = 0, offEdges = 0;
  const loop = [];
  for (let i = 0; i < n; i++) {
    const s = pts[i], e = pts[(i + 1) % n];
    minX = Math.min(minX, s.x); maxX = Math.max(maxX, s.x); minY = Math.min(minY, s.y); maxY = Math.max(maxY, s.y);
    const len = Math.hypot(e.x - s.x, e.y - s.y), on = !matcher.empty && matcher.edgeOnDrawing(s, e);
    per += len; if (!on) { offLen += len; offEdges++; }
    loop.push({ type: "LINE", start: { x: s.x, y: s.y }, end: { x: e.x, y: e.y }, entityId: null, ...(on ? {} : { gapClose: true, offDrawing: true }) });
  }
  // 札を置く点: 形の内側の点（三角形に分けたときの、いちばん大きい三角形の重心。内側に無ければ、囲む四角の中心）
  const inside = (pt) => { let c = false; for (let i = 0; i < n; i++) { const a = pts[i], b = pts[(i + 1) % n]; if ((a.y > pt.y) !== (b.y > pt.y) && pt.x < a.x + (b.x - a.x) * (pt.y - a.y) / (b.y - a.y)) c = !c; } return c; };
  let labelPoint = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, best = -1;
  for (let i = 0; i < n; i++) {
    const a = pts[(i + n - 1) % n], b = pts[i], c = pts[(i + 1) % n];
    const ar = o(a, b, c), g = { x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 };
    if (ar > best && inside(g)) { best = ar; labelPoint = g; }
  }
  return {
    ok: true,
    item: {
      id: String(id), kind: "LOOP", loopType: "AI_POLYGON", aiShape: true, entityIds: [], segmentCount: n,
      bbox: { minX, minY, maxX, maxY }, center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 },
      widthRaw: maxX - minX, heightRaw: maxY - minY, areaRaw: Math.abs(a2) / 2, droppedInnerEdges: 0,
      labelPoint, loop, offEdges, offRatio: per > 0 ? offLen / per : 0
    }
  };
}
