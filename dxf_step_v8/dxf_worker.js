// dxf_worker.js — V4準拠 DXF解析・独立グループコード走査・欠落照合 Web Worker
// DXFデータはブラウザ内ローカルメモリのみで処理し、外部サーバーへ送信しない。

import { normalizeDxfText, decodeDxfNameEscapes } from "./geometry_utils.js";

const APP_VERSION = "V8.13.0";
const DXF_PARSER_CDN = "./vendor/dxf-parser.js"; // 同梱（外部通信なし）
const DXF_PARSER_VERSION = "dxf-parser@1.1.2";

const INSUNITS_MAP = {
  0: { code: 0, label: "不明（単位未指定: $INSUNITS=0）", known: false },
  1: { code: 1, label: "inch", known: true },
  2: { code: 2, label: "feet", known: true },
  3: { code: 3, label: "miles", known: true },
  4: { code: 4, label: "mm", known: true },
  5: { code: 5, label: "cm", known: true },
  6: { code: 6, label: "m", known: true },
  7: { code: 7, label: "km", known: true },
  8: { code: 8, label: "microinches", known: true },
  9: { code: 9, label: "mils", known: true },
  10: { code: 10, label: "yards", known: true },
  11: { code: 11, label: "angstroms", known: true },
  12: { code: 12, label: "nanometers", known: true },
  13: { code: 13, label: "microns", known: true },
  14: { code: 14, label: "decimeters", known: true },
  15: { code: 15, label: "decameters", known: true },
  16: { code: 16, label: "hectometers", known: true },
  17: { code: 17, label: "gigameters", known: true }
};

function postProgress(percent, message) {
  self.postMessage({ type: "progress", percent, message });
}

async function computeSha256Hex(arrayBuffer) {
  try {
    if (self.crypto && self.crypto.subtle) {
      const digest = await self.crypto.subtle.digest("SHA-256", arrayBuffer);
      const arr = Array.from(new Uint8Array(digest));
      return arr.map((b) => b.toString(16).padStart(2, "0")).join("");
    }
    return "不明（WebCrypto利用不可）";
  } catch (err) {
    return `計算不可（${err?.message || String(err)}）`;
  }
}

// dxf-parser 1.1.2 が要素として読む種別（vendor/dxf-parser.js の ForEntityName の一覧）。
// これ以外（ATTRIB・LEADER・MULTILEADER・HATCH 等）は dxf-parser 側が常に 0 件になるため、
// 件数照合で「不一致」と誤警告しない。
const DXF_PARSER_ENTITY_TYPES = new Set([
  "3DFACE", "ARC", "ATTDEF", "CIRCLE", "DIMENSION", "ELLIPSE", "INSERT", "LINE", "LWPOLYLINE",
  "MTEXT", "POINT", "POLYLINE", "SOLID", "SPLINE", "TEXT", "VERTEX"
]);

function detectBinaryDxf(uint8) {
  // AutoCAD Binary DXF starts with "AutoCAD Binary DXF\r\n\x1a\x00"
  const prefixLen = Math.min(uint8.length, 22);
  let prefix = "";
  for (let i = 0; i < prefixLen; i++) {
    prefix += String.fromCharCode(uint8[i]);
  }
  if (prefix.startsWith("AutoCAD Binary DXF")) {
    return { isBinary: true, reason: "ヘッダが 'AutoCAD Binary DXF' であるためバイナリDXFと判定" };
  }
  // 先頭 4096 バイトに NUL バイトが含まれる場合もバイナリ疑い
  const checkLen = Math.min(uint8.length, 4096);
  let nulCount = 0;
  for (let i = 0; i < checkLen; i++) {
    if (uint8[i] === 0) nulCount++;
  }
  if (nulCount > 0) {
    return { isBinary: true, reason: `先頭${checkLen}バイト内にNULバイトが${nulCount}個検出されたためバイナリ形式と判定` };
  }
  return { isBinary: false, reason: "ASCIIテキスト形式候補" };
}

// DXFヘッダの $DWGCODEPAGE（R2004以前の文字コード宣言）→ TextDecoder の名前
const DWG_CODEPAGE_MAP = {
  ANSI_932: "shift_jis", DOS932: "shift_jis",
  ANSI_936: "gbk", ANSI_949: "euc-kr", ANSI_950: "big5", ANSI_874: "windows-874",
  ANSI_1250: "windows-1250", ANSI_1251: "windows-1251", ANSI_1252: "windows-1252", ANSI_1253: "windows-1253",
  ANSI_1254: "windows-1254", ANSI_1255: "windows-1255", ANSI_1256: "windows-1256", ANSI_1257: "windows-1257", ANSI_1258: "windows-1258"
};
function findDeclaredCodePage(uint8) {
  // HEADER は先頭付近にある。先頭 256KB を 1バイト=1文字として走査する（ASCII部分だけを見るため文字化けは無関係）
  let head = "";
  const n = Math.min(uint8.length, 262144);
  for (let i = 0; i < n; i += 8192) head += String.fromCharCode.apply(null, uint8.subarray(i, Math.min(n, i + 8192)));
  const m = /\$DWGCODEPAGE\s*\r?\n\s*3\s*\r?\n\s*([^\r\n]+)/i.exec(head);
  return m ? m[1].trim().toUpperCase() : null;
}
// Shift_JIS として読んだ文字列に、かな・漢字が2文字以上続く箇所があるか（日本語の文字列である強い手掛かり）
const JP_RUN_RE = /[\u3040-\u30ff\u4e00-\u9fff]{2,}/;

function decodeTextWithAudit(uint8, requestedEncoding) {
  const issues = [];
  let hasNonAscii = false;
  for (let i = 0; i < uint8.length; i++) {
    if (uint8[i] >= 0x80) {
      hasNonAscii = true;
      break;
    }
  }

  let usedEncoding = requestedEncoding;
  let detectedNote = "";
  let text = "";

  if (requestedEncoding === "utf-8") {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(uint8);
      detectedNote = "ユーザー指定: UTF-8（エラーなし）";
    } catch (_) {
      text = new TextDecoder("utf-8", { fatal: false }).decode(uint8);
      detectedNote = "ユーザー指定: UTF-8（不正バイト列あり・置換文字発生）";
      issues.push({
        code: "ENC_UTF8_INVALID",
        severity: "warn",
        message: "UTF-8として不正なバイト列が含まれています。Shift_JIS (CP932) への切替を確認してください。",
        entityId: null
      });
    }
  } else if (requestedEncoding === "shift_jis") {
    text = new TextDecoder("shift_jis", { fatal: false }).decode(uint8);
    detectedNote = "ユーザー指定: Shift_JIS (CP932)";
  } else {
    // auto
    if (!hasNonAscii) {
      text = new TextDecoder("ascii").decode(uint8);
      usedEncoding = "ascii";
      detectedNote = "自動判定: 純粋ASCII（非ASCII文字なし）";
    } else {
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(uint8);
        usedEncoding = "utf-8";
        detectedNote = "自動判定: UTF-8（厳格デコード成功）";
      } catch (_) {
        try {
          // UTF-8 ではない（R2004 以前の形式）。$DWGCODEPAGE の宣言を見る。
          //   宣言なし・ANSI_932            → Shift_JIS（従来どおり）
          //   それ以外（ANSI_1252 など）     → Shift_JIS として読めない、または読めても日本語らしい並びが無ければ宣言どおりに読む
          //                                   （例: 欧文図面の Ø ° ± が半角カナに化けるのを防ぐ）。
          //                                   日本語らしい並びがあれば、宣言の誤りとみなして Shift_JIS で読む。
          const declared = findDeclaredCodePage(uint8);
          const declEnc = declared ? DWG_CODEPAGE_MAP[declared] : null;
          let useDeclared = false;
          if (declEnc && declEnc !== "shift_jis") {
            let sjisStrict = null;
            try { sjisStrict = new TextDecoder("shift_jis", { fatal: true }).decode(uint8); } catch (_e) { sjisStrict = null; }
            useDeclared = sjisStrict === null || !JP_RUN_RE.test(sjisStrict);
            if (!useDeclared) {
              issues.push({
                code: "ENC_CODEPAGE_OVERRIDDEN",
                severity: "warn",
                message: `DXFヘッダの文字コード宣言は ${declared} ですが、日本語（Shift_JIS）の文字列が含まれるため Shift_JIS で読みました。文字化けしている場合は文字コードの設定を確認してください。`,
                entityId: null
              });
            }
          }
          if (useDeclared) {
            text = new TextDecoder(declEnc, { fatal: false }).decode(uint8);
            usedEncoding = declEnc;
            detectedNote = `自動判定: ${declEnc}（DXFヘッダの $DWGCODEPAGE=${declared} に従う）`;
            issues.push({
              code: "ENC_DECLARED_CODEPAGE",
              severity: "info",
              message: `DXFヘッダの文字コード宣言 ${declared} に従って ${declEnc} で読みました。日本語が文字化けしている場合は、文字コードを「Shift_JIS」にして再解析してください。`,
              entityId: null
            });
          } else {
            text = new TextDecoder("shift_jis", { fatal: false }).decode(uint8);
            usedEncoding = "shift_jis";
            detectedNote = "自動判定: Shift_JIS (CP932)（UTF-8厳格デコード失敗のため切替）";
          }
        } catch (err) {
          text = new TextDecoder("utf-8", { fatal: false }).decode(uint8);
          usedEncoding = "unknown";
          detectedNote = `判定不能（デコードエラー: ${err?.message || String(err)}）`;
          issues.push({
            code: "ENC_UNKNOWN",
            severity: "error",
            message: "文字コードを確定できませんでした。",
            entityId: null
          });
        }
      }
    }
  }

  // 文字化け候補（U+FFFD）カウント
  let replacementCount = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 0xfffd) replacementCount++;
  }
  if (replacementCount > 0) {
    issues.push({
      code: "ENC_REPLACEMENT_CHAR",
      severity: "warn",
      message: `置換文字 (U+FFFD) が ${replacementCount} 箇所検出されました。文字コード設定を見直してください。`,
      entityId: null
    });
  }

  return { text, usedEncoding, detectedNote, replacementCount, hasNonAscii, issues };
}

/**
 * SPLINE の表示用折れ線（de Boor法）。評価できない場合はフィット点 → 制御点列で代用する。
 * 表示専用であり、輪郭検出・3D化には使わない。
 */
function evalSplinePreview(ctrl, knots, weights, degree, fitPts) {
  const n = ctrl.length;
  const p = degree;
  const valid = n >= 2 && p >= 1 && n > p && knots.length === n + p + 1 &&
    knots.every((k) => Number.isFinite(k)) && ctrl.every((c) => Number.isFinite(c.x) && Number.isFinite(c.y));
  if (!valid) {
    if (fitPts.length >= 2) return fitPts;
    return n >= 2 ? ctrl.map((c) => ({ x: c.x, y: c.y })) : [];
  }
  const w = weights.length === n ? weights : null;
  const out = [];
  const uMin = knots[p], uMax = knots[n];
  const samples = Math.min(600, Math.max(24, (n - p) * 12));
  for (let sIdx = 0; sIdx <= samples; sIdx++) {
    const u = sIdx === samples ? uMax : uMin + ((uMax - uMin) * sIdx) / samples;
    let k = p;
    while (k < n - 1 && u >= knots[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= p; j++) {
      const c = ctrl[j + k - p];
      const wt = w ? w[j + k - p] : 1;
      d.push({ x: c.x * wt, y: c.y * wt, w: wt });
    }
    for (let r = 1; r <= p; r++) {
      for (let j = p; j >= r; j--) {
        const i0 = j + k - p;
        const den = knots[i0 + p - r + 1] - knots[i0];
        const a = den === 0 ? 0 : (u - knots[i0]) / den;
        d[j] = {
          x: (1 - a) * d[j - 1].x + a * d[j].x,
          y: (1 - a) * d[j - 1].y + a * d[j].y,
          w: (1 - a) * d[j - 1].w + a * d[j].w
        };
      }
    }
    const ww = d[p].w || 1;
    out.push({ x: d[p].x / ww, y: d[p].y / ww });
  }
  return out;
}

/**
 * 独立した原始DXFグループコード走査器
 * 仕様書 Section 4, 5 に基づき、パーサーに依存せず全セクション・全エンティティを計数・記録する。
 */
function scanRawDxf(text) {
  const lines = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const totalLines = lines.length;
  const issues = [];

  const sections = {
    HEADER: { present: false, recordCount: 0 },
    CLASSES: { present: false, recordCount: 0 },
    TABLES: { present: false, recordCount: 0 },
    BLOCKS: { present: false, recordCount: 0 },
    ENTITIES: { present: false, recordCount: 0 },
    OBJECTS: { present: false, recordCount: 0 }
  };
  const unknownSections = {};

  const headerVars = {};
  const layers = {};
  // レイヤー名は DXF の仕様で大文字・小文字を区別しない。大文字にそろえた名前 → 表示に使う綴り（レイヤー表の綴り）。
  // これが無いと、表では「Kyakusaki」（フリーズ）、図形では「KYAKUSAKI」と書かれた図面で、非表示のはずの内容が表示・AI用データへ出てしまう。
  const layerCanon = new Map();
  const layerCaseDup = [];
  const blocks = {};
  const rawEntities = [];
  const rawTypeCounts = {};

  let i = 0;
  let currentSection = null;
  let pairCount = 0;
  let malformedPairCount = 0;

  // HEADER state
  let currentHeaderVar = null;

  // TABLES state
  let currentTable = null;
  let currentLayerRec = null;

  // BLOCKS state
  let currentBlock = null;
  let currentBlockEnt = null;

  // ENTITIES state
  let currentEnt = null;
  let activePolyline = null; // POLYLINE + VERTEX + SEQEND 集約用
  // INSERT の直後に続く ATTRIB（ブロック属性の値）を、その INSERT に結び付けるための参照。
  // 属性は INSERT とは別レイヤー（多くは "0"）に置かれるため、結び付けないと
  // 「非表示レイヤー上の表題欄ブロックの属性（客先名など）」が表示・AI用データへ出てしまう。
  let activeInsert = null;
  let extrusionUnsupportedCount = 0;
  let activePolylineGroups = null;
  let activeBlockPolyline = null; // BLOCKS内の POLYLINE 集約用

  function commitLayerRec() {
    if (currentLayerRec && currentLayerRec.name) {
      const rec = {
        name: currentLayerRec.name,
        colorIndex: currentLayerRec.colorIndex ?? 7,
        linetype: currentLayerRec.linetype || "CONTINUOUS",
        flags: currentLayerRec.flags ?? 0,
        // DXF仕様: 色番号が負 = レイヤーOFF / flags bit0(1) = フリーズ
        isOff: (currentLayerRec.colorIndex ?? 7) < 0,
        isFrozen: ((currentLayerRec.flags ?? 0) & 1) === 1
      };
      const key = rec.name.toUpperCase();
      const known = layerCanon.get(key);
      if (known === undefined) {
        layerCanon.set(key, rec.name);
        layers[rec.name] = rec;
      } else if (known === rec.name) {
        layers[rec.name] = rec; // 同じ綴りの重複は従来どおり後の定義を使う
      } else {
        // 綴り（大文字・小文字）だけが違う定義が表に重複している。CAD では同じレイヤーなので 1 つにまとめる。
        // OFF・フリーズはどちらかに付いていれば有効にする（勝手に「表示」の側へ倒さない）。
        layers[known].isOff = layers[known].isOff || rec.isOff;
        layers[known].isFrozen = layers[known].isFrozen || rec.isFrozen;
        layerCaseDup.push(`'${known}' と '${rec.name}'`);
      }
    }
    currentLayerRec = null;
  }

  function finalizeEntityGeometry(ent) {
    const groups = ent.rawGroups;
    const t = ent.rawType;
    const firstNum = (code) => {
      for (const g of groups) {
        if (g.code === code) {
          const n = parseFloat(g.value);
          if (Number.isFinite(n)) return n;
        }
      }
      return null;
    };
    const firstStr = (code) => {
      for (const g of groups) {
        if (g.code === code) return g.value;
      }
      return null;
    };

    // --- 押し出し方向 (210/220/230): OCS座標で定義される要素の鏡像対応 ---
    // 法線 (0,0,-1) は AutoCAD の MIRROR 等で生じる。任意軸アルゴリズムにより WCS = (-x, y)。
    // それ以外の傾いた法線は2D平面図として扱えないため警告のみ（座標は変換しない）。
    const exN = { x: firstNum(210) ?? 0, y: firstNum(220) ?? 0, z: firstNum(230) ?? 1 };
    const exLen = Math.hypot(exN.x, exN.y, exN.z) || 1;
    const exFlat = Math.abs(exN.x / exLen) < 1e-6 && Math.abs(exN.y / exLen) < 1e-6;
    const flipX = exFlat && exN.z < 0;
    const OCS_TYPES = ["CIRCLE", "ARC", "LWPOLYLINE", "POLYLINE", "TEXT", "ATTRIB", "ATTDEF", "INSERT", "SOLID", "TRACE"];
    if (!exFlat && OCS_TYPES.includes(t)) {
      ent.extrusionUnsupported = true;
      extrusionUnsupportedCount++;
      if (extrusionUnsupportedCount <= 5) { // 3Dモデル由来の図面では数百件になるため、個別表示は先頭5件まで
        issues.push({
          code: "EXTRUSION_UNSUPPORTED",
          severity: "warn",
          message: `${t} (${ent.entityId}) は押し出し方向 (${exN.x}, ${exN.y}, ${exN.z}) が XY平面に垂直ではありません。2D位置が実際と異なる可能性があります。`,
          entityId: ent.entityId
        });
      }
    }
    if (flipX && OCS_TYPES.includes(t)) ent.mirroredByExtrusion = true;
    const fx = (x) => (flipX && x !== null ? -x : x);

    if (t === "POLYLINE") {
      // 頂点は VERTEX から集約済み（ここでは鏡像のみ適用）
      if (flipX && ent.geometry?.vertices) {
        ent.geometry.vertices = ent.geometry.vertices.map((v) => ({ ...v, x: -v.x, bulge: -(v.bulge || 0) }));
      }
      return;
    }

    if (t === "LINE") {
      const x1 = firstNum(10), y1 = firstNum(20), z1 = firstNum(30) ?? 0;
      const x2 = firstNum(11), y2 = firstNum(21), z2 = firstNum(31) ?? 0;
      if (x1 !== null && y1 !== null && x2 !== null && y2 !== null) {
        ent.geometry = { start: { x: x1, y: y1, z: z1 }, end: { x: x2, y: y2, z: z2 } };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "CIRCLE") {
      const cx = fx(firstNum(10)), cy = firstNum(20), cz = firstNum(30) ?? 0;
      const r = firstNum(40);
      if (cx !== null && cy !== null && r !== null && r > 0) {
        ent.geometry = { center: { x: cx, y: cy, z: cz }, radius: r };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "ARC") {
      const cx = fx(firstNum(10)), cy = firstNum(20), cz = firstNum(30) ?? 0;
      const r = firstNum(40);
      let a1 = firstNum(50), a2 = firstNum(51);
      if (flipX && a1 !== null && a2 !== null) {
        // 鏡像: 角度θ → 180-θ、回転方向が反転するため始点・終点を入れ替える
        const m1 = (((180 - a2) % 360) + 360) % 360;
        const m2 = (((180 - a1) % 360) + 360) % 360;
        a1 = m1; a2 = m2;
      }
      if (cx !== null && cy !== null && r !== null && r > 0 && a1 !== null && a2 !== null) {
        ent.geometry = {
          center: { x: cx, y: cy, z: cz },
          radius: r,
          startAngleDeg: a1,
          endAngleDeg: a2
        };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "LWPOLYLINE") {
      const verts = [];
      let curV = null;
      let flags = 0;
      for (const g of groups) {
        if (g.code === 70) flags = parseInt(g.value, 10) || 0;
        else if (g.code === 10) {
          if (curV) verts.push(curV);
          curV = { x: parseFloat(g.value), y: 0, bulge: 0 };
        } else if (g.code === 20 && curV) {
          curV.y = parseFloat(g.value);
        } else if (g.code === 42 && curV) {
          // 数字でないふくらみを 0（直線）とみなして読み進めない。目印を付け、後段で要素ごと読み飛ばして知らせる。
          const b = parseFloat(g.value);
          if (Number.isFinite(b)) curV.bulge = b; else ent.badNumber = true;
        }
      }
      if (curV) verts.push(curV);
      if (flipX) for (const v of verts) { v.x = -v.x; v.bulge = -(v.bulge || 0); }
      if (verts.length >= 2) {
        ent.geometry = { vertices: verts, closed: (flags & 1) === 1 };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "TEXT" || t === "ATTRIB" || t === "ATTDEF") {
      const x = fx(firstNum(10)), y = firstNum(20);
      const h = firstNum(40) ?? 2.5;
      const rot = firstNum(50) ?? 0;
      const str = firstStr(1) ?? "";
      // value は制御コード（%%c 等）を変換した表示・AI送信用の文字列。rawValue にDXF原文を保持する。
      ent.text = { value: normalizeDxfText(str, false), rawValue: str, height: h, rotationDeg: rot, semanticMapping: "未確定" };
      if (t === "ATTRIB" || t === "ATTDEF") {
        // 属性フラグ(70): 1=非表示, 2=定数。非表示属性はCAD画面に出ない情報なので、表示・AI用データへ出さない。
        const aFlags = Math.round(firstNum(70) ?? 0);
        ent.attribInvisible = (aFlags & 1) === 1;
        ent.attribConstant = (aFlags & 2) === 2;
      }
      if (x !== null && y !== null) {
        ent.geometry = { position: { x, y } };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "partial";
      }
    } else if (t === "MTEXT") {
      const x = firstNum(10), y = firstNum(20);
      const h = firstNum(40) ?? 2.5;
      const rot = firstNum(50) ?? 0;
      let str = "";
      for (const g of groups) {
        if (g.code === 3 || g.code === 1) str += g.value;
      }
      ent.text = { value: normalizeDxfText(str, true), rawValue: str, height: h, rotationDeg: rot, semanticMapping: "未確定" };
      // 基準点の位置（71: 1=左上 … 5=中央 … 9=右下）。表のセルや寸法値は中央基準が多く、無視すると文字が右上へずれて表示される。
      const att = Math.round(firstNum(71) ?? 1);
      if (att >= 1 && att <= 9) {
        ent.text.hAlign = ["start", "middle", "end"][(att - 1) % 3];
        ent.text.vAlign = ["top", "middle", "bottom"][Math.floor((att - 1) / 3)];
      }
      if (x !== null && y !== null) {
        ent.geometry = { position: { x, y } };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "partial";
      }
    } else if (t === "DIMENSION") {
      const blockName = (firstStr(2) ?? "").trim() || null; // 名前の前後の空白は BLOCKS 側（trim 済み）と揃える
      const overrideText = firstStr(1);
      const meas = firstNum(42);
      const dimType = firstNum(70);
      const x10 = firstNum(10), y10 = firstNum(20);
      const x11 = firstNum(11), y11 = firstNum(21);
      const x13 = firstNum(13), y13 = firstNum(23);
      const x14 = firstNum(14), y14 = firstNum(24);
      ent.dimension = {
        blockName: blockName || null,
        overrideText: overrideText ?? "",
        actualMeasurement: meas,
        dimType: dimType,
        semanticMapping: "未確定"
      };
      ent.geometry = {
        defPoint: x10 !== null && y10 !== null ? { x: x10, y: y10 } : null,
        textMidPoint: x11 !== null && y11 !== null ? { x: x11, y: y11 } : null,
        ext1: x13 !== null && y13 !== null ? { x: x13, y: y13 } : null,
        ext2: x14 !== null && y14 !== null ? { x: x14, y: y14 } : null
      };
      ent.parseStatus = "partial";
    } else if (t === "INSERT") {
      const blockName = (firstStr(2) || "").trim();
      let x = firstNum(10) ?? 0;
      const y = firstNum(20) ?? 0, z = firstNum(30) ?? 0;
      let sx = firstNum(41) ?? 1;
      const sy = firstNum(42) ?? 1, sz = firstNum(43) ?? 1;
      let rot = firstNum(50) ?? 0;
      if (flipX) { x = -x; sx = -sx; rot = -rot; } // M·R(θ)·S = R(-θ)·(M·S)
      const cols = Math.max(1, Math.round(firstNum(70) ?? 1));
      const rows = Math.max(1, Math.round(firstNum(71) ?? 1));
      const colSpacing = firstNum(44) ?? 0, rowSpacing = firstNum(45) ?? 0;
      ent.insertInfo = {
        blockName, position: { x, y, z }, scale: { x: sx, y: sy, z: sz }, rotationDeg: rot,
        array: (cols > 1 || rows > 1) ? { cols, rows, colSpacing: flipX ? -colSpacing : colSpacing, rowSpacing } : null
      };
      ent.geometry = { position: { x, y, z } };
      ent.parseStatus = "partial";
    } else if (t === "ACAD_TABLE") {
      // 表オブジェクト。見た目（罫線・セルの文字）は無名ブロック (*T#) に入っているので、ブロック参照として展開する。
      const blockName = (firstStr(2) || "").trim();
      const x = firstNum(10), y = firstNum(20);
      const dirX = firstNum(11) ?? 1, dirY = firstNum(21) ?? 0;
      if (blockName && x !== null && y !== null) {
        ent.insertInfo = { blockName, position: { x, y, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotationDeg: 0, array: null };
        ent.geometry = { position: { x, y, z: 0 } };
        ent.parseStatus = "partial";
        if (Math.abs(dirY) > 1e-9 || dirX < 0) {
          issues.push({
            code: "TABLE_ROTATED",
            severity: "warn",
            message: `表 ACAD_TABLE (${ent.entityId}) は回転して配置されています。表の位置・向きが実際と異なる可能性があります。`,
            entityId: ent.entityId
          });
        }
      } else {
        ent.parseStatus = "unsupported";
      }
    } else if (t === "SOLID" || t === "TRACE") {
      // 塗りつぶしの三角形・四角形（古い図面の矢印など）。表示のみで輪郭検出には使わない。頂点の並びは 1,2,4,3。
      const P = [[10, 20], [11, 21], [13, 23], [12, 22]].map(([cx, cy]) => ({ x: fx(firstNum(cx)), y: firstNum(cy) })).filter((q) => q.x !== null && q.y !== null);
      if (P.length >= 3) {
        ent.geometry = { previewPath: [...P, P[0]] };
        ent.annotationOnly = true;
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "ELLIPSE") {
      const cx = firstNum(10), cy = firstNum(20);
      const mx = firstNum(11), my = firstNum(21);
      const ratio = firstNum(40);
      const pStart = firstNum(41) ?? 0;
      const pEnd = firstNum(42) ?? Math.PI * 2;
      if (cx !== null && cy !== null && mx !== null && my !== null && ratio !== null) {
        ent.geometry = {
          center: { x: cx, y: cy },
          majorAxis: { x: mx, y: my },
          axisRatio: ratio,
          startParam: pStart,
          endParam: pEnd
        };
        // 表示用の折れ線近似（輪郭検出・3D化には使わない）
        const eRatio = firstNum(230) !== null && firstNum(230) < 0 ? -ratio : ratio; // 法線が-Zなら副軸が反転
        let pe = pEnd;
        if (pe <= pStart) pe += Math.PI * 2;
        const nSeg = Math.max(12, Math.ceil(((pe - pStart) / (Math.PI * 2)) * 72));
        const pv = [];
        for (let k = 0; k <= nSeg; k++) {
          const tt = pStart + ((pe - pStart) * k) / nSeg;
          pv.push({
            x: cx + mx * Math.cos(tt) - my * eRatio * Math.sin(tt),
            y: cy + my * Math.cos(tt) + mx * eRatio * Math.sin(tt)
          });
        }
        ent.geometry.previewPath = pv;
        ent.parseStatus = "partial";
      } else {
        ent.parseStatus = "unsupported";
      }
    } else if (t === "SPLINE") {
      const ctrlPts = [], fitPts = [], knots = [], weights = [];
      let curP = null, curF = null;
      for (const g of groups) {
        if (g.code === 10) {
          if (curP) ctrlPts.push(curP);
          curP = { x: parseFloat(g.value), y: 0 };
        } else if (g.code === 20 && curP) {
          curP.y = parseFloat(g.value);
        } else if (g.code === 11) {
          if (curF) fitPts.push(curF);
          curF = { x: parseFloat(g.value), y: 0 };
        } else if (g.code === 21 && curF) {
          curF.y = parseFloat(g.value);
        } else if (g.code === 40) {
          knots.push(parseFloat(g.value));
        } else if (g.code === 41) {
          weights.push(parseFloat(g.value));
        }
      }
      if (curP) ctrlPts.push(curP);
      if (curF) fitPts.push(curF);
      const degree = Math.round(firstNum(71) ?? 3);
      ent.geometry = { controlPoints: ctrlPts, previewPath: evalSplinePreview(ctrlPts, knots, weights, degree, fitPts) };
      ent.parseStatus = "partial";
    } else if (t === "POINT") {
      const x = firstNum(10), y = firstNum(20);
      if (x !== null && y !== null) {
        ent.geometry = { position: { x, y } };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "LEADER") {
      // 引出線（線のみ。注記文字は別の MTEXT / TEXT 要素として存在する）。表示のみで輪郭検出には使わない。
      const pts = [];
      let cur = null;
      for (const g of groups) {
        if (g.code === 10) {
          if (cur) pts.push(cur);
          cur = { x: parseFloat(g.value), y: 0 };
        } else if (g.code === 20 && cur) {
          cur.y = parseFloat(g.value);
        }
      }
      if (cur) pts.push(cur);
      const ok = pts.filter((q) => Number.isFinite(q.x) && Number.isFinite(q.y));
      if (ok.length >= 2) {
        ent.geometry = { previewPath: ok };
        ent.annotationOnly = true;
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "MULTILEADER" || t === "MLEADER") {
      // マルチ引出線: 文字（または記号ブロックの属性文字）と引出線が1要素に入っている。
      // 300 CONTEXT_DATA{ … 302 LEADER{ … 304 LEADER_LINE{ … 305 } … 303 } … 301 } の入れ子を走査する。
      const ml = {
        text: "", textPos: null, height: null, rotationDeg: 0, lines: [],
        hasBlockContent: false, blockHandle: null, blockPos: null, blockScale: { x: 1, y: 1 }, blockRotationDeg: 0, blockAttribs: []
      };
      let lastAttdefHandle = null;
      let depth = 0; // 0=外側, 1=CONTEXT_DATA, 2=LEADER, 3=LEADER_LINE
      let seenContext = false;
      let leaderEnd = null, curLine = null, curPt = null;
      const pushPt = () => { if (curPt && curLine && Number.isFinite(curPt.x) && Number.isFinite(curPt.y)) curLine.push(curPt); curPt = null; };
      for (const g of groups) {
        const v = String(g.value).trim();
        if (g.code === 300 && v.startsWith("CONTEXT_DATA")) { depth = 1; seenContext = true; continue; }
        if (g.code === 301 && depth >= 1) { depth = 0; continue; }
        if (g.code === 302 && depth === 1 && v.startsWith("LEADER")) { depth = 2; leaderEnd = null; continue; }
        if (g.code === 303 && depth >= 2) { depth = 1; continue; }
        if (g.code === 304 && depth === 2 && v.startsWith("LEADER_LINE")) { depth = 3; curLine = []; curPt = null; continue; }
        if (g.code === 305 && depth === 3) {
          pushPt();
          if (leaderEnd && Number.isFinite(leaderEnd.x) && Number.isFinite(leaderEnd.y)) curLine.push(leaderEnd);
          if (curLine.length >= 2) ml.lines.push(curLine);
          curLine = null;
          depth = 2;
          continue;
        }
        const num = parseFloat(v);
        if (depth === 1) {
          if (g.code === 304) ml.text += g.value;
          else if (g.code === 12) ml.textPos = { x: num, y: 0 };
          else if (g.code === 22 && ml.textPos) ml.textPos.y = num;
          else if (g.code === 41 && Number.isFinite(num)) ml.height = num;
          else if (g.code === 42 && Number.isFinite(num)) ml.rotationDeg = (num * 180) / Math.PI;
          else if (g.code === 15) ml.blockPos = { x: num, y: 0 };
          else if (g.code === 25 && ml.blockPos) ml.blockPos.y = num;
          else if (g.code === 296 && parseInt(v, 10) === 1) ml.hasBlockContent = true;
          else if (g.code === 341) ml.blockHandle = v.toUpperCase();
          else if (g.code === 16 && Number.isFinite(num)) ml.blockScale.x = num;
          else if (g.code === 26 && Number.isFinite(num)) ml.blockScale.y = num;
          else if (g.code === 46 && Number.isFinite(num)) ml.blockRotationDeg = (num * 180) / Math.PI;
        } else if (depth === 2) {
          if (g.code === 10) leaderEnd = { x: num, y: 0 };
          else if (g.code === 20 && leaderEnd) leaderEnd.y = num;
        } else if (depth === 3) {
          if (g.code === 10) { pushPt(); curPt = { x: num, y: 0 }; }
          else if (g.code === 20 && curPt) curPt.y = num;
        } else if (seenContext && g.code === 330) {
          lastAttdefHandle = v.toUpperCase(); // 続く 302 がどの属性定義(ATTDEF)の値かを示す
        } else if (seenContext && g.code === 302) {
          // CONTEXT_DATA の外側の 302 は記号ブロックの属性文字（風船の番号など）
          if (v !== "") ml.blockAttribs.push({ attdefHandle: lastAttdefHandle, raw: g.value });
          lastAttdefHandle = null;
        }
      }
      ent.mleader = ml;
      ent.annotationOnly = true;
      if (ml.lines.length > 0) ent.geometry = { previewPath: ml.lines[0] };
      ent.parseStatus = seenContext ? "parsed" : "failed";
    } else {
      ent.parseStatus = "unsupported";
    }
  }

  // ATTRIB を配置元 INSERT へ結び付ける（レイヤー "0" は INSERT のレイヤーを継承。ownerLayers は表示判定用）
  function linkAttribToInsert(att, ins) {
    att.ownerInsertId = ins.entityId;
    att.ownerLayers = [ins.layer];
    if (att.layer === "0") att.layer = ins.layer;
    if (ins.inPaperSpace) att.inPaperSpace = true;
    if (ins.invisible) att.invisible = true;
  }
  let activeBlockInsert = null;

  let tempIdSeq = 1;
  function commitEntity() {
    if (!currentEnt) return;
    const t = currentEnt.rawType;
    rawTypeCounts[t] = (rawTypeCounts[t] || 0) + 1;

    if (t === "POLYLINE") {
      let flags = 0;
      for (const g of currentEnt.rawGroups) {
        if (g.code === 70) flags = parseInt(g.value, 10) || 0;
      }
      currentEnt.geometry = { vertices: [], closed: (flags & 1) === 1, is3D: (flags & 8) === 8 };
      currentEnt.parseStatus = "parsed";
      activePolyline = currentEnt;
      activePolylineGroups = currentEnt.rawGroups.slice();
      rawEntities.push(currentEnt);
    } else if (t === "VERTEX") {
      if (activePolyline) {
        let vx = null, vy = null, vz = 0, bulge = 0;
        for (const g of currentEnt.rawGroups) {
          if (g.code === 10) vx = parseFloat(g.value);
          else if (g.code === 20) vy = parseFloat(g.value);
          else if (g.code === 30) vz = parseFloat(g.value);
          else if (g.code === 42) {
            bulge = parseFloat(g.value);
            if (!Number.isFinite(bulge)) { bulge = 0; activePolyline.badNumber = true; } // 数字でないふくらみ: 要素ごと読み飛ばす（後段で警告）
          }
        }
        if (vx !== null && vy !== null) {
          activePolyline.geometry.vertices.push({ x: vx, y: vy, z: vz, bulge });
        }
      } else {
        issues.push({
          code: "ORPHAN_VERTEX",
          severity: "warn",
          message: `親POLYLINEを持たないVERTEXが行 ${currentEnt.lineStart} に存在します。`,
          entityId: currentEnt.entityId
        });
      }
    } else if (t === "SEQEND") {
      if (activePolyline) {
        const keep = activePolyline.rawGroups;
        activePolyline.rawGroups = activePolylineGroups || keep;
        finalizeEntityGeometry(activePolyline); // 鏡像(押し出し方向)の適用
        activePolyline.rawGroups = keep;
      }
      activePolyline = null;
    } else {
      activePolyline = null; // SEQENDの無いPOLYLINEへ後続要素の頂点が混ざらないようにする
      finalizeEntityGeometry(currentEnt);
      if (t === "ATTRIB" && activeInsert) linkAttribToInsert(currentEnt, activeInsert);
      rawEntities.push(currentEnt);
    }
    if (t === "INSERT") activeInsert = currentEnt;
    else if (t !== "ATTRIB") activeInsert = null; // SEQEND・他の要素で属性の並びは終わる

    // rawGroupsの肥大化防止（先頭60ペアまで保持＋総数記録）
    if (currentEnt.rawGroups.length > 60) {
      currentEnt.rawGroupTotalCount = currentEnt.rawGroups.length;
      currentEnt.rawGroups = currentEnt.rawGroups.slice(0, 60);
      currentEnt.rawGroupsTruncated = true;
    } else {
      currentEnt.rawGroupTotalCount = currentEnt.rawGroups.length;
      currentEnt.rawGroupsTruncated = false;
    }

    currentEnt = null;
  }

  function commitBlockEnt() {
    if (currentBlock && currentBlockEnt) {
      const bt = currentBlockEnt.rawType;
      currentBlock.entityCount++;
      currentBlock.entityTypes[bt] = (currentBlock.entityTypes[bt] || 0) + 1;
      if (bt === "INSERT") {
        currentBlock.hasNestedInsert = true;
      }
      if (bt === "POLYLINE") {
        // ENTITIESセクションと同じく、後続の VERTEX を親 POLYLINE へ集約する
        let flags = 0;
        for (const g of currentBlockEnt.rawGroups) {
          if (g.code === 70) flags = parseInt(g.value, 10) || 0;
        }
        currentBlockEnt.geometry = { vertices: [], closed: (flags & 1) === 1, is3D: (flags & 8) === 8 };
        currentBlockEnt.parseStatus = "parsed";
        activeBlockPolyline = currentBlockEnt;
        currentBlock.entities.push(currentBlockEnt);
      } else if (bt === "VERTEX") {
        if (activeBlockPolyline) {
          let vx = null, vy = null, bulge = 0;
          for (const g of currentBlockEnt.rawGroups) {
            if (g.code === 10) vx = parseFloat(g.value);
            else if (g.code === 20) vy = parseFloat(g.value);
            else if (g.code === 42) {
              bulge = parseFloat(g.value);
              if (!Number.isFinite(bulge)) { bulge = 0; activeBlockPolyline.badNumber = true; }
            }
          }
          if (vx !== null && vy !== null) activeBlockPolyline.geometry.vertices.push({ x: vx, y: vy, bulge });
        }
      } else if (bt === "SEQEND") {
        if (activeBlockPolyline) finalizeEntityGeometry(activeBlockPolyline);
        activeBlockPolyline = null;
      } else {
        activeBlockPolyline = null;
        finalizeEntityGeometry(currentBlockEnt);
        if (bt === "ATTRIB" && activeBlockInsert) linkAttribToInsert(currentBlockEnt, activeBlockInsert);
        currentBlock.entities.push(currentBlockEnt);
      }
      if (bt === "INSERT") activeBlockInsert = currentBlockEnt;
      else if (bt !== "ATTRIB") activeBlockInsert = null;
    }
    currentBlockEnt = null;
  }

  let lastProgressLine = 0;
  let sawEof = false;             // 終わりの印 (0 / EOF) を読んだか
  const unclosedSections = [];    // ENDSEC が無いまま終わった（または次の SECTION が始まった）セクション名
  while (i + 1 < totalLines) {
    if (i - lastProgressLine >= 40000) {
      lastProgressLine = i;
      const pct = Math.min(55, Math.round((i / totalLines) * 55));
      postProgress(pct, `原始DXF走査中... (${i.toLocaleString()} / ${totalLines.toLocaleString()} 行)`);
    }

    const codeStr = lines[i].trim();
    const valStr = lines[i + 1] ?? "";
    const lineNum = i + 1;
    i += 2;

    if (codeStr === "" && i >= totalLines) break;
    // グループコードは整数だけを受け入れる。parseInt は "0.0" や "10abc" の頭の数字だけを読んでしまい、
    // 行がずれたファイル（値の行をコードとして読む状態）を、もっともらしい別の図形として読み進めてしまう。
    const code = /^[+-]?\d+$/.test(codeStr) ? parseInt(codeStr, 10) : NaN;
    if (!Number.isInteger(code)) {
      malformedPairCount++;
      if (malformedPairCount <= 10) {
        issues.push({
          code: "MALFORMED_GROUP_CODE",
          severity: "error",
          message: `行 ${lineNum}: グループコードが整数ではありません ('${codeStr.slice(0, 30)}')`,
          entityId: null
        });
      }
      continue;
    }
    pairCount++;
    const valTrim = valStr.trim();

    if (code === 0 && valTrim === "EOF") {
      commitEntity();
      commitLayerRec();
      commitBlockEnt();
      sawEof = true;
      if (currentSection) unclosedSections.push(currentSection);
      break;
    }

    if (code === 0 && valTrim === "SECTION") {
      commitEntity();
      commitLayerRec();
      commitBlockEnt();
      if (currentSection) unclosedSections.push(currentSection);
      // 次のペアが (2, SECTION_NAME)
      if (i + 1 < totalLines && lines[i].trim() === "2") {
        const secName = lines[i + 1].trim().toUpperCase();
        i += 2;
        pairCount++;
        currentSection = secName;
        if (sections[secName]) {
          sections[secName].present = true;
        } else {
          unknownSections[secName] = { present: true, recordCount: 0 };
        }
      }
      continue;
    }

    if (code === 0 && valTrim === "ENDSEC") {
      commitEntity();
      commitLayerRec();
      commitBlockEnt();
      currentSection = null;
      currentHeaderVar = null;
      currentTable = null;
      currentBlock = null;
      continue;
    }

    if (currentSection) {
      if (sections[currentSection]) sections[currentSection].recordCount++;
      else if (unknownSections[currentSection]) unknownSections[currentSection].recordCount++;
    }

    // --- HEADER ---
    if (currentSection === "HEADER") {
      if (code === 9) {
        currentHeaderVar = valTrim;
        if (!headerVars[currentHeaderVar]) headerVars[currentHeaderVar] = {};
      } else if (currentHeaderVar) {
        headerVars[currentHeaderVar][code] = valTrim;
      }
      continue;
    }

    // --- TABLES ---
    if (currentSection === "TABLES") {
      if (code === 0 && valTrim === "TABLE") {
        commitLayerRec();
        currentTable = "__PENDING__";
      } else if (currentTable === "__PENDING__" && code === 2) {
        currentTable = valTrim.toUpperCase();
      } else if (code === 0 && valTrim === "ENDTAB") {
        commitLayerRec();
        currentTable = null;
      } else if (currentTable === "LAYER") {
        if (code === 0 && valTrim === "LAYER") {
          commitLayerRec();
          currentLayerRec = { name: "", colorIndex: 7, linetype: "CONTINUOUS", flags: 0 };
        } else if (currentLayerRec) {
          if (code === 2) currentLayerRec.name = decodeDxfNameEscapes(valTrim);
          else if (code === 62) currentLayerRec.colorIndex = parseInt(valTrim, 10);
          else if (code === 6) currentLayerRec.linetype = valTrim;
          else if (code === 70) currentLayerRec.flags = parseInt(valTrim, 10);
        }
      }
      continue;
    }

    // --- BLOCKS ---
    if (currentSection === "BLOCKS") {
      if (code === 0 && valTrim === "BLOCK") {
        commitBlockEnt();
        currentBlock = {
          name: "",
          basePoint: { x: 0, y: 0, z: 0 },
          entityCount: 0,
          entityTypes: {},
          hasNestedInsert: false,
          entities: []
        };
      } else if (code === 0 && valTrim === "ENDBLK") {
        commitBlockEnt();
        activeBlockPolyline = null;
        activeBlockInsert = null;
        if (currentBlock && currentBlock.name) {
          blocks[currentBlock.name] = currentBlock;
        }
        currentBlock = null;
      } else if (currentBlock) {
        if (code === 0) {
          commitBlockEnt();
          const tmpId = `BLK_${currentBlock.name}_${currentBlock.entityCount + 1}`;
          currentBlockEnt = {
            entityId: tmpId,
            handleMissing: true,
            rawType: valTrim.toUpperCase(),
            layer: "0",
            colorIndex: null,
            linetype: null,
            lineStart: lineNum,
            rawGroups: []
          };
        } else if (!currentBlockEnt) {
          if (code === 2) currentBlock.name = valTrim;
          else if (code === 10) currentBlock.basePoint.x = parseFloat(valTrim) || 0;
          else if (code === 20) currentBlock.basePoint.y = parseFloat(valTrim) || 0;
          else if (code === 30) currentBlock.basePoint.z = parseFloat(valTrim) || 0;
          else if (code === 70) currentBlock.flags = parseInt(valTrim, 10) || 0; // 4=外部参照(XREF), 8=外部参照(オーバーレイ)
          else if (code === 330 && !currentBlock.recordHandle) currentBlock.recordHandle = valTrim.toUpperCase(); // BLOCK_RECORD のハンドル（マルチ引出線の記号ブロック参照用）
        } else {
          if (code === 5) {
            currentBlockEnt.entityId = valTrim;
            currentBlockEnt.handleMissing = false;
          } else if (code === 8) currentBlockEnt.layer = decodeDxfNameEscapes(valTrim);
          else if (code === 100) currentBlockEnt.subclassCount = (currentBlockEnt.subclassCount || 0) + 1;
          else if (code === 60 && parseInt(valTrim, 10) === 1 && (currentBlockEnt.subclassCount || 0) <= 1) currentBlockEnt.invisible = true;
          else if (code === 62) currentBlockEnt.colorIndex = parseInt(valTrim, 10);
          else if (code === 6) currentBlockEnt.linetype = valTrim;
          currentBlockEnt.rawGroups.push({ code, value: valStr });
        }
      }
      continue;
    }

    // --- ENTITIES ---
    if (currentSection === "ENTITIES") {
      if (code === 0) {
        commitEntity();
        currentEnt = {
          entityId: `TMP_${String(tempIdSeq++).padStart(6, "0")}`,
          handleMissing: true,
          rawType: valTrim.toUpperCase(),
          layer: "0",
          colorIndex: null,
          linetype: null,
          blockPath: [],
          lineStart: lineNum,
          rawGroups: [],
          geometry: null,
          text: null,
          dimension: null,
          insertInfo: null,
          parseStatus: "unsupported",
          renderStatus: "skipped"
        };
      } else if (currentEnt) {
        if (code === 5) {
          currentEnt.entityId = valTrim;
          currentEnt.handleMissing = false;
        } else if (code === 8) currentEnt.layer = decodeDxfNameEscapes(valTrim);
        else if (code === 62) currentEnt.colorIndex = parseInt(valTrim, 10);
        else if (code === 6) currentEnt.linetype = valTrim;
        else if (code === 67 && parseInt(valTrim, 10) === 1) currentEnt.inPaperSpace = true;
        else if (code === 100) currentEnt.subclassCount = (currentEnt.subclassCount || 0) + 1;
        // 要素の非表示フラグ（60=1。共通グループなので、要素固有のサブクラス(2つ目の100)より前にあるものだけを見る）
        else if (code === 60 && parseInt(valTrim, 10) === 1 && (currentEnt.subclassCount || 0) <= 1) currentEnt.invisible = true;
        currentEnt.rawGroups.push({ code, value: valStr });
      }
    }
  }

  // --- 途中で切れたファイル（EOF が無い／セクションが閉じていない）---
  // 切れた位置で読みかけだった最後の要素は、頂点や半径が足りないまま「別の形」として出てしまうことがあるため捨てる
  //（例: 6 頂点の閉じたポリラインが 3 頂点の三角形になる）。捨てたこと・切れていることは必ず知らせる。
  let truncatedTail = null;
  if (!sawEof) {
    const tail = currentEnt || currentBlockEnt;
    if (tail && tail.rawType !== "SEQEND") {
      truncatedTail = `${tail.rawType}（行 ${tail.lineStart} から）`;
      currentEnt = null;
      currentBlockEnt = null;
      // 頂点 (VERTEX) を読んでいる途中だった POLYLINE も、頂点が足りないので捨てる
      //（ブロック定義の途中で切れた場合は、ENDBLK が無いブロックごと登録されないので対処不要）
      if (tail.rawType === "VERTEX" && activePolyline && rawEntities[rawEntities.length - 1] === activePolyline) {
        rawEntities.pop();
        truncatedTail = `POLYLINE（行 ${activePolyline.lineStart} から）`;
        activePolyline = null;
      }
    }
    if (currentSection) unclosedSections.push(currentSection);
  }

  commitEntity();
  commitLayerRec();
  commitBlockEnt();

  if (!sawEof || unclosedSections.length > 0) {
    const why = [];
    if (!sawEof) why.push("ファイルの終わりの印（EOF）がありません");
    if (unclosedSections.length > 0) why.push(`${unclosedSections.join("・")} セクションが閉じていません`);
    if (truncatedTail) why.push(`最後の要素 ${truncatedTail} は途中までしか無いため捨てました`);
    issues.push({
      code: "DXF_TRUNCATED",
      severity: "error",
      message: `DXF ファイルが途中で切れています（${why.join("／")}）。読み取れた分だけを表示しています。図形や文字が欠けている可能性があります。CAD から DXF を書き出し直してください。`,
      entityId: null
    });
  }

  // --- レイヤー名の綴り（大文字・小文字）をレイヤー表の綴りにそろえる ---
  // 要素本体・ブロック内の要素・配置元レイヤー (ownerLayers) のすべてを対象にする。
  // 表に無いレイヤーは、最初に出てきた綴りにそろえる（表への追加と警告は呼び出し側で、実際に使われた分だけ行う）。
  const canonLayer = (name) => {
    const key = String(name).toUpperCase();
    const disp = layerCanon.get(key);
    if (disp !== undefined) return disp;
    layerCanon.set(key, name);
    return name;
  };
  const fixLayerNames = (ent) => {
    ent.layer = canonLayer(ent.layer);
    if (ent.ownerLayers) ent.ownerLayers = ent.ownerLayers.map(canonLayer);
  };
  for (const ent of rawEntities) fixLayerNames(ent);
  for (const b of Object.values(blocks)) for (const ent of b.entities) fixLayerNames(ent);
  if (layerCaseDup.length > 0) {
    issues.push({
      code: "LAYER_NAME_CASE_DUPLICATE",
      severity: "warn",
      message: `レイヤー表に、大文字・小文字だけが違う同じ名前のレイヤーがあります（${layerCaseDup.slice(0, 5).join("、")}${layerCaseDup.length > 5 ? ` ほか ${layerCaseDup.length - 5} 組` : ""}）。CAD では同じレイヤーなので 1 つにまとめました。どちらかが OFF・フリーズなら非表示として扱います。`,
      entityId: null
    });
  }

  if (extrusionUnsupportedCount > 5) {
    issues.push({
      code: "EXTRUSION_UNSUPPORTED_SUMMARY",
      severity: "warn",
      message: `押し出し方向が XY平面に垂直でない要素が合計 ${extrusionUnsupportedCount} 件あります（先頭5件のみ個別表示）。3Dモデルから作った図面の可能性があります。2D位置が実際と異なる可能性があります。`,
      entityId: null
    });
  }
  if (malformedPairCount > 10) {
    issues.push({
      code: "MALFORMED_GROUP_CODE_SUMMARY",
      severity: "error",
      message: `不正グループコードが合計 ${malformedPairCount} 箇所あります（先頭10件のみ個別表示）。`,
      entityId: null
    });
  }

  return {
    totalLines,
    pairCount,
    malformedPairCount,
    sections,
    unknownSections,
    headerVars,
    layers,
    blocks,
    rawEntities,
    rawTypeCounts,
    issues
  };
}

/**
 * 2Dアフィン変換（INSERTの基点・縮尺・回転・配置点適用）
 */
function transformPoint2D(pt, basePt, scale, rotDeg, insPos) {
  const bx = (pt.x - basePt.x) * scale.x;
  const by = (pt.y - basePt.y) * scale.y;
  const rad = (rotDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  return {
    x: bx * c - by * s + insPos.x,
    y: bx * s + by * c + insPos.y
  };
}

// ブロック展開で作ってよい要素数の上限（1 ファイルあたり）。
// 数百バイトの DXF でも「配列の中の配列」「自分を何個も含むブロック」で何千万要素にも膨らみ、解析が終わらなくなるため。
const INSERT_EXPAND_BUDGET = 500000;
const INSERT_ARRAY_MAX = 200; // 配列配置 (MINSERT) の列・行の上限

function expandInsertEntities(rawEntities, blocks, issues, headerVars = {}) {
  const expanded = [];
  const MAX_DEPTH = 8;
  const blockStack = [];            // 展開中のブロック名（外側 → 内側）。同じ名前が再び現れたら循環
  const cycleAgg = new Map();       // 循環していたブロック名 -> { count, entityId }
  const arrayClipAgg = new Map();   // `${block}|${cols}x${rows}` -> { count, entityId, cols, rows }
  let budgetExceeded = false;
  const unsupportedAgg = new Map(); // `${block}|${type}` -> count（1件ずつ課題を出すと台帳が埋まるため集計）
  const xrefWarned = new Set();
  let hiddenAttribCount = 0;
  let hiddenEntityCount = 0;
  let mleaderBlockCount = 0;
  const blockByRecordHandle = new Map();
  for (const b of Object.values(blocks)) {
    if (b.recordHandle) blockByRecordHandle.set(b.recordHandle, b);
  }

  const isByBlockColor = (c) => c === 0;
  const isByBlockLt = (lt) => String(lt || "").toUpperCase() === "BYBLOCK";

  /**
   * ブロック定義の子要素を、配置情報 info（位置・縮尺・回転）で変換して expanded へ追加する。
   * owner: 展開元の要素（INSERT または DIMENSION）。extra: 追加で付与するプロパティ。
   */
  function emitBlockChildren(blk, info, owner, parentPath, depth, extra) {
    if (budgetExceeded) return;
    // 自分自身を（直接または間接に）含むブロックは、内側の配置を展開しない（INSERT 以外の経路＝寸法・マルチ引出線の記号ブロックも同じ）
    if (blockStack.includes(blk.name)) {
      const c = cycleAgg.get(blk.name) || { count: 0, entityId: owner.entityId };
      c.count++;
      cycleAgg.set(blk.name, c);
      return;
    }
    blockStack.push(blk.name);
    try {
      emitBlockChildrenUnchecked(blk, info, owner, parentPath, depth, extra);
    } finally {
      blockStack.pop();
    }
  }

  function emitBlockChildrenUnchecked(blk, info, owner, parentPath, depth, extra) {
    const nonUniform = Math.abs(Math.abs(info.scale.x) - Math.abs(info.scale.y)) > 1e-6;
    const det = info.scale.x * info.scale.y;
    const reflected = det < 0; // 片軸のみ反転（鏡像）。両軸反転は180°回転と同じで鏡像ではない
    const nextPath = [...parentPath, `${info.blockName}(${owner.entityId})`];
    const tp = (pt) => transformPoint2D(pt, blk.basePoint, info.scale, info.rotationDeg, info.position);
    const noteTxt = `${owner.rawType}展開(pos=${info.position.x.toFixed(2)},${info.position.y.toFixed(2)}, rot=${info.rotationDeg}, scale=${info.scale.x},${info.scale.y})`;

    let childIdx = 0;
    for (const child of blk.entities) {
      childIdx++;
      if (expanded.length >= INSERT_EXPAND_BUDGET) { budgetExceeded = true; return; } // 上限。呼び出し元（最上位の配置）で後始末する
      if (child.invisible) { hiddenEntityCount++; continue; } // 非表示フラグ付きの要素は出さない
      const cid = `${owner.entityId}::${child.entityId}_${childIdx}${info.arrayTag || ""}`;
      const base = {
        ...child,
        entityId: cid,
        layer: child.layer === "0" ? owner.layer : child.layer,
        // BYBLOCK は配置元(INSERT)の色・線種を継承する
        colorIndex: isByBlockColor(child.colorIndex) ? (owner.colorIndex ?? null) : child.colorIndex,
        linetype: isByBlockLt(child.linetype) ? (owner.linetype ?? null) : child.linetype,
        blockPath: nextPath,
        transformNote: noteTxt,
        // 配置元（INSERT / DIMENSION）のレイヤーをさかのぼって保持する。
        // いずれかが非表示なら、子要素が別レイヤーでも表示・AI用データへ出さない（index.html 側で判定）。
        ownerLayers: [...(owner.ownerLayers || []), owner.layer, ...((child.ownerLayers || []).filter((l) => l !== "0"))],
        ...extra
      };

      if (child.rawType === "INSERT") {
        if (!child.insertInfo) continue;
        if (nonUniform) {
          issues.push({
            code: "INSERT_NESTED_NONUNIFORM",
            severity: "warn",
            message: `入れ子INSERT (${cid}) は非一様縮尺を含むため自動展開を保留しました。`,
            entityId: owner.entityId
          });
          continue;
        }
        const subPos = tp(child.insertInfo.position);
        const subIns = {
          ...base,
          insertInfo: {
            blockName: child.insertInfo.blockName,
            position: { x: subPos.x, y: subPos.y, z: 0 },
            scale: {
              x: info.scale.x * child.insertInfo.scale.x,
              y: info.scale.y * child.insertInfo.scale.y,
              z: info.scale.z * child.insertInfo.scale.z
            },
            rotationDeg: reflected
              ? info.rotationDeg - child.insertInfo.rotationDeg
              : info.rotationDeg + child.insertInfo.rotationDeg,
            array: child.insertInfo.array || null
          }
        };
        walkInsert(subIns, nextPath, depth + 1, extra);
      } else if (child.rawType === "LINE" && child.geometry?.start && child.geometry?.end) {
        expanded.push({
          ...base,
          geometry: { start: tp(child.geometry.start), end: tp(child.geometry.end) },
          parseStatus: "parsed"
        });
      } else if ((child.rawType === "CIRCLE" || child.rawType === "ARC") && child.geometry?.center) {
        if (nonUniform) {
          issues.push({
            code: "INSERT_ARC_NONUNIFORM",
            severity: "warn",
            message: `ブロック '${info.blockName}' 内の ${child.rawType} (${cid}) は非一様縮尺（楕円化）のため展開未対応です。`,
            entityId: owner.entityId
          });
          continue;
        }
        const nc = tp(child.geometry.center);
        const nr = child.geometry.radius * Math.abs(info.scale.x);
        let g;
        if (child.rawType === "CIRCLE") {
          g = { center: nc, radius: nr };
        } else {
          // 角度θの点は縮尺(符号付き)→回転で atan2(sy·sinθ, sx·cosθ) + rot へ移る。鏡像時は回転方向が反転する。
          const mapAng = (deg) => {
            const r = (deg * Math.PI) / 180;
            const a = (Math.atan2(Math.sign(info.scale.y) * Math.sin(r), Math.sign(info.scale.x) * Math.cos(r)) * 180) / Math.PI;
            return (((a + info.rotationDeg) % 360) + 360) % 360;
          };
          const sA = mapAng(child.geometry.startAngleDeg), eA = mapAng(child.geometry.endAngleDeg);
          g = { center: nc, radius: nr, startAngleDeg: reflected ? eA : sA, endAngleDeg: reflected ? sA : eA };
        }
        expanded.push({ ...base, geometry: g, parseStatus: "parsed" });
      } else if ((child.rawType === "LWPOLYLINE" || child.rawType === "POLYLINE") && child.geometry?.vertices?.length >= 2) {
        const hasBulge = child.geometry.vertices.some((v) => Math.abs(v.bulge || 0) > 1e-12);
        if (nonUniform && hasBulge) {
          issues.push({
            code: "INSERT_ARC_NONUNIFORM",
            severity: "warn",
            message: `ブロック '${info.blockName}' 内の円弧付き ${child.rawType} (${cid}) は非一様縮尺のため展開未対応です。`,
            entityId: owner.entityId
          });
          continue;
        }
        expanded.push({
          ...base,
          geometry: {
            closed: child.geometry.closed,
            vertices: child.geometry.vertices.map((v) => {
              const tv = tp(v);
              return { x: tv.x, y: tv.y, bulge: reflected ? -(v.bulge || 0) : (v.bulge || 0) };
            })
          },
          parseStatus: "parsed"
        });
      } else if ((child.rawType === "TEXT" || child.rawType === "MTEXT") && child.geometry?.position && child.text) {
        expanded.push({
          ...base,
          geometry: { position: tp(child.geometry.position) },
          text: {
            ...child.text,
            height: (child.text.height || 2.5) * Math.abs(info.scale.y),
            rotationDeg: (child.text.rotationDeg || 0) + info.rotationDeg
          },
          parseStatus: "parsed"
        });
      } else if (child.rawType === "POINT" && child.geometry?.position) {
        expanded.push({ ...base, geometry: { position: tp(child.geometry.position) }, parseStatus: "parsed" });
      } else if (child.rawType === "ATTRIB" && child.attribConstant && !child.attribInvisible) {
        // 定数属性は ATTDEF 側から展開する。重複させない
      } else if (child.rawType === "ATTRIB" || (child.rawType === "ATTDEF" && child.attribConstant)) {
        // ブロック内の入れ子 INSERT に付く属性値 / 定数属性（値がブロック定義側にあり、常に表示される）
        if (child.attribInvisible) {
          hiddenAttribCount++;
        } else if (child.geometry?.position && child.text && String(child.text.value || "").trim() !== "") {
          expanded.push({
            ...base,
            rawType: "TEXT",
            derivedFrom: child.rawType,
            geometry: { position: tp(child.geometry.position) },
            text: {
              ...child.text,
              height: (child.text.height || 2.5) * Math.abs(info.scale.y),
              rotationDeg: (child.text.rotationDeg || 0) + info.rotationDeg
            },
            parseStatus: "parsed"
          });
        }
      } else if (child.rawType === "ATTDEF") {
        // 属性定義（実際の値は INSERT に続く ATTRIB 側にある）は展開しない
      } else if ((child.rawType === "LEADER" || child.rawType === "SOLID" || child.rawType === "TRACE") && Array.isArray(child.geometry?.previewPath)) {
        expanded.push({ ...base, geometry: { previewPath: child.geometry.previewPath.map(tp) }, parseStatus: "parsed" });
      } else if ((child.rawType === "MULTILEADER" || child.rawType === "MLEADER") && child.mleader) {
        emitMLeader(child, base, tp, Math.abs(info.scale.y), info.rotationDeg, depth + 1);
      } else {
        const key = `${info.blockName}|${child.rawType}`;
        unsupportedAgg.set(key, (unsupportedAgg.get(key) || 0) + 1);
      }
    }
  }

  // マルチ引出線の文字と2本目以降の引出線を、通常の文字・線として出す（1本目は元要素の geometry.previewPath）
  function emitMLeader(src, base, tp, scl, rotAdd, depth = 1) {
    const ml = src.mleader;
    const h = (ml.height && ml.height > 0 ? ml.height : dimTextHeight) * scl;
    const common = { ...base, mleader: null, dimension: null, insertInfo: null, annotationOnly: true, parseStatus: "parsed" };
    if (base !== src && ml.lines.length > 0) {
      expanded.push({ ...common, geometry: { previewPath: ml.lines[0].map(tp) } });
    }
    for (let k = 1; k < ml.lines.length; k++) {
      expanded.push({ ...common, entityId: `${base.entityId}::ML${k + 1}`, rawType: "LEADER", derivedFrom: "MULTILEADER", geometry: { previewPath: ml.lines[k].map(tp) } });
    }
    const label = normalizeDxfText(ml.text, true);
    if (label !== "" && ml.textPos && Number.isFinite(ml.textPos.x) && Number.isFinite(ml.textPos.y)) {
      expanded.push({
        ...common,
        entityId: `${base.entityId}::MLTEXT`,
        rawType: "MTEXT",
        derivedFrom: "MULTILEADER",
        geometry: { position: tp(ml.textPos) },
        text: { value: label, rawValue: ml.text, height: h, rotationDeg: ml.rotationDeg + rotAdd, semanticMapping: "未確定" }
      });
    }
    if (!ml.hasBlockContent && ml.blockAttribs.length === 0) return;
    // --- 記号ブロック付き（風船など）: ブロックの図形と属性文字を、配置位置・縮尺・回転に合わせて出す
    const blk = ml.blockHandle ? blockByRecordHandle.get(ml.blockHandle) : null;
    const bp = ml.blockPos && Number.isFinite(ml.blockPos.x) && Number.isFinite(ml.blockPos.y) ? ml.blockPos : null;
    if (blk && bp && depth > MAX_DEPTH) {
      // 記号ブロックが自分自身を含むマルチ引出線を持つ等、入れ子が深すぎる場合は展開を打ち切る（無限ループ防止）
      issues.push({ code: "INSERT_MAX_DEPTH", severity: "error", message: `マルチ引出線 (${base.entityId}) の記号ブロックの入れ子深度が上限(${MAX_DEPTH})を超えました。展開を停止します。`, entityId: base.entityId });
    } else if (blk && bp) {
      const info = { blockName: blk.name, position: tp(bp), scale: { x: ml.blockScale.x * scl, y: ml.blockScale.y * scl, z: 1 }, rotationDeg: ml.blockRotationDeg + rotAdd };
      const owner = { entityId: `${base.entityId}::MLBLK`, rawType: "MULTILEADER", layer: base.layer, ownerLayers: base.ownerLayers, colorIndex: base.colorIndex, linetype: base.linetype };
      emitBlockChildren(blk, info, owner, base.blockPath || [], depth, { annotationOnly: true });
      ml.blockAttribs.forEach((a, k) => {
        const def = blk.entities.find((c) => c.rawType === "ATTDEF" && String(c.entityId).toUpperCase() === a.attdefHandle);
        const val = normalizeDxfText(a.raw, false);
        if (val === "" || (def && def.attribInvisible)) return;
        const local = def?.geometry?.position || { x: blk.basePoint.x, y: blk.basePoint.y - k * h * 1.5 };
        expanded.push({
          ...common,
          entityId: `${base.entityId}::MLATTR${k + 1}`,
          rawType: "TEXT",
          derivedFrom: "MULTILEADER",
          layer: def && def.layer !== "0" ? def.layer : base.layer,
          ownerLayers: [...(base.ownerLayers || []), base.layer],
          geometry: { position: transformPoint2D(local, blk.basePoint, info.scale, info.rotationDeg, info.position) },
          text: { value: val, rawValue: a.raw, height: (def?.text?.height || h) * Math.abs(info.scale.y), rotationDeg: (def?.text?.rotationDeg || 0) + info.rotationDeg, semanticMapping: "未確定" }
        });
      });
    } else {
      // ブロック定義を特定できない場合は、属性文字だけを配置位置へ出す（記号の図形は出せない）
      mleaderBlockCount++;
      const at = bp || ml.textPos;
      ml.blockAttribs.forEach((a, k) => {
        const val = normalizeDxfText(a.raw, false);
        if (val === "" || !at) return;
        expanded.push({
          ...common,
          entityId: `${base.entityId}::MLATTR${k + 1}`,
          rawType: "TEXT",
          derivedFrom: "MULTILEADER",
          geometry: { position: tp({ x: at.x, y: at.y - k * h * 1.5 }) },
          text: { value: val, rawValue: a.raw, height: h, rotationDeg: rotAdd, semanticMapping: "未確定" }
        });
      });
    }
  }

  function walkInsert(insEnt, parentPath, depth, extra = {}) {
    const info = insEnt.insertInfo;
    if (!info || !info.blockName) {
      issues.push({
        code: "INSERT_NO_BLOCKNAME",
        severity: "warn",
        message: `INSERT (${insEnt.entityId}) にブロック名がありません。`,
        entityId: insEnt.entityId
      });
      return;
    }
    const blk = blocks[info.blockName];
    if (!blk) {
      issues.push({
        code: "INSERT_MISSING_BLOCK",
        severity: "warn",
        message: `INSERT (${insEnt.entityId}) が参照するブロック '${info.blockName}' がBLOCKSセクションに見つかりません。`,
        entityId: insEnt.entityId
      });
      return;
    }
    if (((blk.flags || 0) & 12) !== 0 && blk.entities.length === 0) {
      // 外部参照（XREF）: 中身は別ファイルにあり、このDXFには入っていない
      if (!xrefWarned.has(info.blockName)) {
        xrefWarned.add(info.blockName);
        issues.push({
          code: "XREF_NOT_INCLUDED",
          severity: "warn",
          message: `外部参照（XREF）'${info.blockName}' の中身はこのDXFに含まれていないため、表示・抽出されません。必要な場合は、CADで外部参照をバインド（結合）してからDXFを書き出してください。`,
          entityId: insEnt.entityId
        });
      }
      return;
    }
    if (depth > MAX_DEPTH) {
      issues.push({
        code: "INSERT_MAX_DEPTH",
        severity: "error",
        message: `INSERT (${insEnt.entityId}) の入れ子深度が上限(${MAX_DEPTH})を超えました。展開を停止します。`,
        entityId: insEnt.entityId
      });
      return;
    }

    if (blockStack.includes(info.blockName)) {
      const c = cycleAgg.get(info.blockName) || { count: 0, entityId: insEnt.entityId };
      c.count++;
      cycleAgg.set(info.blockName, c);
      return;
    }

    // 配列配置 (MINSERT: 70=列数, 71=行数, 44=列間隔, 45=行間隔)
    const arr = info.array;
    const cols = arr ? Math.min(arr.cols, INSERT_ARRAY_MAX) : 1;
    const rows = arr ? Math.min(arr.rows, INSERT_ARRAY_MAX) : 1;
    if (arr && (arr.cols > cols || arr.rows > rows)) {
      // 上限で切り詰めた分は表示されない。黙って減らさず、何個分が出ていないかを知らせる（同じ配置の繰り返しは集計）
      const key = `${info.blockName}|${arr.cols}x${arr.rows}`;
      const c = arrayClipAgg.get(key) || { count: 0, entityId: insEnt.entityId, blockName: info.blockName, cols: arr.cols, rows: arr.rows, dropped: arr.cols * arr.rows - cols * rows };
      c.count++;
      arrayClipAgg.set(key, c);
    }
    const rad = (info.rotationDeg * Math.PI) / 180;
    for (let ci = 0; ci < cols; ci++) {
      for (let ri = 0; ri < rows; ri++) {
        if (budgetExceeded) return;
        const dx = arr ? ci * arr.colSpacing : 0;
        const dy = arr ? ri * arr.rowSpacing : 0;
        const cellInfo = {
          ...info,
          array: null,
          arrayTag: arr ? `@c${ci}r${ri}` : "",
          position: {
            x: info.position.x + dx * Math.cos(rad) - dy * Math.sin(rad),
            y: info.position.y + dx * Math.sin(rad) + dy * Math.cos(rad),
            z: info.position.z || 0
          }
        };
        emitBlockChildren(blk, cellInfo, insEnt, parentPath, depth, extra);
      }
    }
  }

  const fmtMeas = (v) => String(Number(v.toFixed(4)));
  const dimTxtH = parseFloat(headerVars["$DIMTXT"]?.[40]);
  const dimScale = parseFloat(headerVars["$DIMSCALE"]?.[40]);
  const dimTextHeight = (Number.isFinite(dimTxtH) && dimTxtH > 0 ? dimTxtH : 2.5) * (Number.isFinite(dimScale) && dimScale > 0 ? dimScale : 1);
  // $DIMLFAC: 寸法値に掛ける倍率（例: 1/15 で描いた図面なら 15）。CAD は「実測値 × DIMLFAC」を寸法文字として表示する。
  // 負の値は「ペーパー空間の寸法にだけ掛ける」という指定なので、モデル空間では掛けない。
  const dimLfacRaw = parseFloat(headerVars["$DIMLFAC"]?.[40]);
  const dimLfac = Number.isFinite(dimLfacRaw) && dimLfacRaw > 0 ? dimLfacRaw : 1;
  let dimMeasuredCount = 0;        // 寸法文字を実測値から作った件数
  let dimMissingBlockCount = 0;    // そのうち、寸法ブロック (*D#) の名前はあるのに定義が無かった件数
  let dimMeasuredFirstId = null;
  const budgetSkipped = { INSERT: 0, ACAD_TABLE: 0, DIMENSION: 0 };
  let budgetHitId = null;

  for (const ent of rawEntities) {
    const isBlockRef = ent.rawType === "INSERT" || (ent.rawType === "ACAD_TABLE" && ent.insertInfo) || ent.rawType === "DIMENSION";
    if (budgetExceeded && isBlockRef) {
      // 上限に達した後のブロック参照は展開しない（件数は下でまとめて知らせる）
      budgetSkipped[ent.rawType]++;
      continue;
    }
    const lenBefore = expanded.length;
    if (ent.rawType === "INSERT") {
      walkInsert(ent, [], 1);
    } else if (ent.rawType === "ACAD_TABLE" && ent.insertInfo) {
      // fromAcadTable: 罫線でできた輪郭を、本体候補 (L#) ではなく表 (T#) として扱うための目印
      walkInsert(ent, [], 1, { fromAcadTable: true });
    } else if (ent.rawType === "DIMENSION") {
      // 寸法の見た目（寸法線・矢印・寸法文字）は無名ブロック (*D#) に入っている。
      // ブロックはWCS座標で定義されているため恒等変換で展開する。fromDimension を付け、輪郭検出には使わない。
      const dim = ent.dimension || {};
      const blk = dim.blockName ? blocks[dim.blockName] : null;
      const before = expanded.length;
      if (blk) {
        emitBlockChildren(
          blk,
          { blockName: dim.blockName, position: { x: blk.basePoint.x, y: blk.basePoint.y, z: 0 }, scale: { x: 1, y: 1, z: 1 }, rotationDeg: 0 },
          ent, [], 1, { fromDimension: true }
        );
      }
      const gotText = expanded.slice(before).some((x) => (x.rawType === "TEXT" || x.rawType === "MTEXT") && String(x.text?.value || "").trim() !== "");
      if (!gotText && !budgetExceeded) {
        // ブロックが無い／文字が無い場合は、上書き文字(1) または 実測値(42) を寸法文字位置へ出す
        const ov = String(dim.overrideText || "").trim();
        // 角度寸法（種別 2・5）の実測値は角度なので、長さの倍率 $DIMLFAC は掛けない
        const isAngularDim = [2, 5].includes(Math.round(dim.dimType ?? 0) & 7);
        const meas = Number.isFinite(dim.actualMeasurement) ? fmtMeas(dim.actualMeasurement * (isAngularDim ? 1 : dimLfac)) : "";
        let label = "";
        if (ov && ov !== "<>") label = normalizeDxfText(ov.includes("<>") ? ov.replace(/<>/g, meas) : ov, true);
        else label = meas;
        // 実測値を使って文字を作ったか（上書き文字だけで出来ている場合は「読んだ」文字なので対象外）
        const usedMeas = meas !== "" && (!ov || ov.includes("<>"));
        const pos = ent.geometry?.textMidPoint || ent.geometry?.defPoint;
        if (label && pos) {
          if (usedMeas) {
            dimMeasuredCount++;
            if (dim.blockName && !blk) dimMissingBlockCount++;
            if (dimMeasuredFirstId === null) dimMeasuredFirstId = ent.entityId;
          }
          expanded.push({
            ...ent,
            entityId: `${ent.entityId}::DIMTEXT`,
            rawType: "TEXT",
            derivedFrom: "DIMENSION",
            fromDimension: true,
            // CAD が表示していた文字そのものではなく、図形の実測値から作った文字であることの目印（AI用データで区別できるようにする）
            ...(usedMeas ? { derivedFromMeasurement: true } : {}),
            dimension: null,
            geometry: { position: { x: pos.x, y: pos.y } },
            text: { value: label, height: dimTextHeight, rotationDeg: 0, semanticMapping: "寸法値" },
            parseStatus: "parsed"
          });
        } else {
          issues.push({
            code: "DIMENSION_NO_TEXT",
            severity: "warn",
            message: `DIMENSION (${ent.entityId}) の寸法値を取得できませんでした（ブロック・実測値(42)・上書き文字のいずれも無し）。この寸法は画面・AI用データに出ません。`,
            entityId: ent.entityId
          });
        }
      }
    } else if ((ent.rawType === "MULTILEADER" || ent.rawType === "MLEADER") && ent.mleader) {
      emitMLeader(ent, ent, (q) => q, 1, 0);
    } else if (ent.rawType === "ATTRIB" && ent.attribInvisible) {
      hiddenAttribCount++;
    } else if (ent.rawType === "ATTRIB" && ent.attribConstant) {
      // 定数属性はブロック定義（ATTDEF）側から展開済み。重複させない
    } else if (ent.rawType === "ATTRIB" && ent.geometry?.position && ent.text && String(ent.text.value || "").trim() !== "") {
      // ブロック属性の値（ノズル番号タグ等）を通常の文字として扱えるようにする
      expanded.push({
        ...ent,
        entityId: `${ent.entityId}::ATTR`,
        rawType: "TEXT",
        derivedFrom: "ATTRIB",
        parseStatus: "parsed"
      });
    }
    if (budgetExceeded && budgetHitId === null) {
      // 上限に達したときに展開していた配置は、途中までの中身を出さない（一部だけの図形を「全部」と見せないため）
      expanded.length = lenBefore;
      budgetHitId = ent.entityId;
      if (isBlockRef) budgetSkipped[ent.rawType]++;
    }
  }

  if (budgetExceeded) {
    issues.push({
      code: "INSERT_BUDGET_EXCEEDED",
      severity: "error",
      message: `ブロックを展開した要素の数が上限（${INSERT_EXPAND_BUDGET.toLocaleString()} 個）を超えたため、展開を途中で止めました。` +
        `要素 ${budgetHitId} 以降のブロック配置 ${budgetSkipped.INSERT} 件・表 ${budgetSkipped.ACAD_TABLE} 件・寸法 ${budgetSkipped.DIMENSION} 件の中身は、画面・AI用データに出ていません。` +
        `図面の一部が欠けています。CAD で不要な配列・ブロックを減らしてから DXF を書き出し直してください。`,
      entityId: budgetHitId
    });
  }
  for (const [bName, c] of cycleAgg) {
    issues.push({
      code: "INSERT_CYCLE",
      severity: "error",
      message: `ブロック '${bName}' が、自分自身を（直接または他のブロック経由で）含んでいます。循環している内側の配置（延べ ${c.count} 箇所）は展開していません。図面の一部が欠けている可能性があります。`,
      entityId: c.entityId
    });
  }
  for (const c of arrayClipAgg.values()) {
    issues.push({
      code: "INSERT_ARRAY_CLIPPED",
      severity: "warn",
      message: `ブロック '${c.blockName}' の配列配置（${c.cols} 列 × ${c.rows} 行）は、列・行それぞれ ${INSERT_ARRAY_MAX} までしか展開していません。1 配置あたり ${c.dropped.toLocaleString()} 個分が画面・AI用データに出ていません${c.count > 1 ? `（同じ配置が延べ ${c.count} 回）` : ""}。`,
      entityId: c.entityId
    });
  }
  if (dimMeasuredCount > 0) {
    issues.push({
      code: "DIMENSION_TEXT_FROM_MEASUREMENT",
      severity: "warn",
      message: `寸法 ${dimMeasuredCount} 件は、CAD が表示していた寸法文字が DXF に入っていないため、寸法文字は図形の実測値から作りました` +
        `${dimLfac !== 1 ? `（実測値に寸法の倍率 $DIMLFAC=${dimLfac} を掛けています）` : ""}。CAD の表示と違うことがあります（丸め・公差・単位の書き方など）。` +
        `${dimMissingBlockCount > 0 ? `うち ${dimMissingBlockCount} 件は、寸法の図形（ブロック）の定義が DXF にありません。` : ""}`,
      entityId: dimMeasuredFirstId
    });
  }

  if (hiddenAttribCount > 0) {
    issues.push({
      code: "INVISIBLE_ATTRIB_EXCLUDED",
      severity: "info",
      message: `非表示設定のブロック属性 ${hiddenAttribCount} 件は、CAD画面に表示されない情報のため、表示・AI用データから除外しました。`,
      entityId: null
    });
  }
  if (hiddenEntityCount > 0) {
    issues.push({
      code: "INVISIBLE_ENTITY_EXCLUDED",
      severity: "info",
      message: `ブロック内の非表示設定の要素（延べ ${hiddenEntityCount} 件）は、CAD画面に表示されないため、表示・AI用データから除外しました。`,
      entityId: null
    });
  }
  if (mleaderBlockCount > 0) {
    issues.push({
      code: "MLEADER_BLOCK_CONTENT",
      severity: "warn",
      message: `記号ブロック付きのマルチ引出線 ${mleaderBlockCount} 件で、記号のブロック定義を特定できませんでした。引出線と属性文字は表示しますが、記号の図形（風船の円など）は表示されません。`,
      entityId: null
    });
  }
  for (const [key, cnt] of unsupportedAgg) {
    const [bName, cType] = key.split("|");
    issues.push({
      code: "INSERT_CHILD_UNSUPPORTED",
      severity: "warn",
      message: `ブロック '${bName}' 内の ${cType} は展開未対応のため表示されません（延べ ${cnt} 件）。`,
      entityId: null
    });
  }
  return expanded;
}

// これを超える座標・半径は図面として意味を持たない（桁あふれ・画面が固まる原因になる）。
// ふくらみ (bulge) は tan(中心角/4) なので、359.99° の円弧でも約 2.3 万。100 万を超える値は壊れたデータとみなす。
const COORD_ABS_LIMIT = 1e12;
const BULGE_ABS_LIMIT = 1e6;

/** 座標・半径・ふくらみ・文字高さに、数字でない値（NaN・無限大）や桁の大きすぎる値を含む要素か */
function hasBadNumbers(ent) {
  if (ent.badNumber) return true;
  const bad = (v, lim) => typeof v === "number" && (!Number.isFinite(v) || Math.abs(v) > lim);
  const walk = (o) => {
    if (typeof o === "number") return bad(o, COORD_ABS_LIMIT);
    if (o === null || typeof o !== "object") return false;
    if (Array.isArray(o)) {
      for (const q of o) if (walk(q)) return true;
      return false;
    }
    for (const k in o) {
      if (k === "bulge" ? bad(o[k], BULGE_ABS_LIMIT) : walk(o[k])) return true;
    }
    return false;
  };
  if (walk(ent.geometry)) return true;
  // 半径 0 以下の円・円弧（縮尺 0 のブロック配置などで生じる）も、後段で黙って消えるのでここで数える
  if ((ent.rawType === "CIRCLE" || ent.rawType === "ARC") && ent.geometry && ent.geometry.center && !(ent.geometry.radius > 0)) return true;
  if (ent.text && bad(ent.text.height, COORD_ABS_LIMIT)) return true;
  return false;
}

self.onmessage = async (e) => {
  const { cmd, fileName, fileSize, arrayBuffer, encoding } = e.data || {};
  if (cmd !== "parse_dxf") return;

  try {
    const t0 = performance.now();
    postProgress(5, "ファイル形式・ハッシュ検証中...");
    const uint8 = new Uint8Array(arrayBuffer);
    const sha256 = await computeSha256Hex(arrayBuffer);

    const binCheck = detectBinaryDxf(uint8);
    if (binCheck.isBinary) {
      self.postMessage({
        type: "error",
        fatalCode: "BINARY_DXF_UNSUPPORTED",
        message: `未対応形式（バイナリDXFまたは非テキスト）: ${binCheck.reason}。ASCII形式のDXFを使用してください。`,
        sourceFile: { name: fileName, size: fileSize, sha256, format: "BINARY" }
      });
      return;
    }

    postProgress(12, "文字コード判定・テキストデコード中...");
    const dec = decodeTextWithAudit(uint8, encoding || "auto");

    postProgress(20, "独立DXFグループコード走査器を実行中...");
    const raw = scanRawDxf(dec.text);

    const allIssues = [...dec.issues, ...raw.issues];

    // HEADERメタデータ整理
    const acadVer = raw.headerVars["$ACADVER"]?.[1] || "不明";
    const dwgCodePage = raw.headerVars["$DWGCODEPAGE"]?.[3] || "不明";
    const insUnitsRaw = raw.headerVars["$INSUNITS"]?.[70];
    let unitInfo;
    if (insUnitsRaw === undefined) {
      unitInfo = { code: null, label: "不明（$INSUNITS未定義）", known: false };
      allIssues.push({
        code: "UNIT_UNDEFINED",
        severity: "warn",
        message: "DXFヘッダに $INSUNITS が存在しないため、図面単位は「不明」として扱います（mm等へ自動補完しません）。",
        entityId: null
      });
    } else {
      const uCode = parseInt(insUnitsRaw, 10);
      unitInfo = INSUNITS_MAP[uCode] || { code: uCode, label: `不明（未定義コード: ${uCode}）`, known: false };
      if (!unitInfo.known) {
        allIssues.push({
          code: "UNIT_UNKNOWN",
          severity: "warn",
          message: `図面単位が未指定または未定義です（$INSUNITS=${uCode}）。手動で単位を確定してください。`,
          entityId: null
        });
      }
    }

    const extMin = raw.headerVars["$EXTMIN"]
      ? { x: parseFloat(raw.headerVars["$EXTMIN"][10]), y: parseFloat(raw.headerVars["$EXTMIN"][20]) }
      : null;
    const extMax = raw.headerVars["$EXTMAX"]
      ? { x: parseFloat(raw.headerVars["$EXTMAX"][10]), y: parseFloat(raw.headerVars["$EXTMAX"][20]) }
      : null;

    // 一次パーサー (dxf-parser@1.1.2) のCDNロードと照合
    postProgress(65, `${DXF_PARSER_VERSION}（同梱）で照合解析中...`);
    let dxfParserStatus = "ok";
    let dxfParserError = null;
    const parserTypeCounts = {};

    try {
      const mod = await import(DXF_PARSER_CDN);
      const DxfParser = mod.default || mod.DxfParser || mod;
      const parser = new DxfParser();
      const parsedObj = parser.parseSync(dec.text);
      if (parsedObj && Array.isArray(parsedObj.entities)) {
        for (const pe of parsedObj.entities) {
          const pt = String(pe.type || "UNKNOWN").toUpperCase();
          parserTypeCounts[pt] = (parserTypeCounts[pt] || 0) + 1;
        }
      } else {
        dxfParserStatus = "partial";
        dxfParserError = "dxf-parserの戻り値にentities配列が含まれていません。";
        allIssues.push({
          code: "PARSER_EMPTY_RESULT",
          severity: "warn",
          message: dxfParserError,
          entityId: null
        });
      }
    } catch (err) {
      dxfParserStatus = "failed";
      dxfParserError = err?.message || String(err);
      allIssues.push({
        code: "CDN_PARSER_FAILED",
        severity: "error",
        message: `${DXF_PARSER_VERSION} の読込または解析に失敗しました（${dxfParserError}）。独立走査器の結果のみを表示します。`,
        entityId: null
      });
    }

    // 欠落照合（Raw Scanner vs dxf-parser）
    // 注: VERTEX / SEQEND は dxf-parser では親 POLYLINE に統合されるため比較備考を明示
    postProgress(80, "原始レコード件数とパーサー件数を照合中...");
    const allTypes = new Set([
      ...Object.keys(raw.rawTypeCounts),
      ...Object.keys(parserTypeCounts)
    ]);
    const reconciliation = [];
    for (const t of Array.from(allTypes).sort()) {
      const rawCount = raw.rawTypeCounts[t] || 0;
      const parserCount = dxfParserStatus === "failed" ? null : (parserTypeCounts[t] || 0);
      let status = "MATCH";
      let note = "";

      if (t === "VERTEX" || t === "SEQEND") {
        status = "FOLDED_IN_POLYLINE";
        note = "POLYLINE構成サブ要素（親POLYLINEへ集約）";
      } else if (dxfParserStatus === "failed") {
        status = "PARSER_UNAVAILABLE";
        note = "dxf-parser失敗のため比較不能";
      } else if (parserCount === 0 && !DXF_PARSER_ENTITY_TYPES.has(t)) {
        // dxf-parser が元々扱わない要素種別。件数の食い違いではないので警告にしない
        //（このツールも読めない種別は、別途 UNSUPPORTED_ENTITY_TYPE として警告する）。
        status = "RAW_SCANNER_ONLY";
        note = `${DXF_PARSER_VERSION} が扱わない要素種別（独立走査器のみで集計）`;
      } else if (rawCount !== parserCount) {
        status = "MISMATCH";
        note = `件数不一致（原始:${rawCount} vs parser:${parserCount}）`;
        allIssues.push({
          code: "COUNT_MISMATCH",
          severity: "warn",
          message: `要素 '${t}' で原始件数(${rawCount})と ${DXF_PARSER_VERSION} 抽出件数(${parserCount})が一致しません。`,
          entityId: null
        });
      }

      reconciliation.push({ type: t, rawCount, parserCount, status, note });
    }

    // 未対応要素の集計とIssue登録
    const unsupportedByType = {};
    let handleMissingCount = 0;
    const implicitLayerNames = []; // レイヤー表に無いのに図形が使っているレイヤー（"0" は必ず存在するレイヤーなので数えない）
    const registerImplicitLayer = (lName) => {
      if (raw.layers[lName]) return;
      raw.layers[lName] = { name: lName, colorIndex: 7, linetype: "CONTINUOUS", flags: 0, isOff: false, isFrozen: false, implicit: true };
      if (lName !== "0") implicitLayerNames.push(lName);
    };
    for (const ent of raw.rawEntities) {
      if (ent.handleMissing) handleMissingCount++;
      // ペーパー空間の要素（VIEWPORT 等）は表示・抽出の対象外なので、未対応の警告にも数えない
      if ((ent.parseStatus === "unsupported" || ent.parseStatus === "failed") && !ent.inPaperSpace && !ent.invisible) {
        unsupportedByType[ent.rawType] = (unsupportedByType[ent.rawType] || 0) + 1;
      }
      // エンティティが使うレイヤーがTABLESに無い場合も補完登録
      registerImplicitLayer(ent.layer);
    }

    if (handleMissingCount > 0) {
      allIssues.push({
        code: "HANDLE_MISSING",
        severity: "info",
        message: `DXFハンドル(グループコード5)を持たない要素が ${handleMissingCount} 件あるため一時IDを付与しました（AC1009等では一般的）。`,
        entityId: null
      });
    }

    for (const [uType, uCount] of Object.entries(unsupportedByType)) {
      allIssues.push({
        code: "UNSUPPORTED_ENTITY_TYPE",
        severity: "warn",
        message: `未対応または解析失敗の要素種別 '${uType}' が ${uCount} 件検出されました。`,
        entityId: null
      });
    }

    // INSERT展開（検証付き）
    postProgress(90, "ブロック(INSERT)参照を検査・展開中...");
    // ペーパー空間（レイアウト）の要素 (67=1) はモデル空間と座標系が別のため、表示・抽出対象から除外する
    // 非表示フラグ (60=1) 付きの要素は CAD 画面に表示されないため、同じく除外する
    const invisibleCount = raw.rawEntities.filter((en) => !en.inPaperSpace && en.invisible).length;
    const modelEntities = raw.rawEntities.filter((en) => !en.inPaperSpace && !en.invisible);
    const paperSpaceCount = raw.rawEntities.filter((en) => en.inPaperSpace).length;
    if (invisibleCount > 0) {
      allIssues.push({
        code: "INVISIBLE_ENTITY_EXCLUDED",
        severity: "info",
        message: `非表示設定の要素 ${invisibleCount} 件は、CAD画面に表示されないため、表示・AI用データから除外しました。`,
        entityId: null
      });
    }
    if (paperSpaceCount > 0) {
      allIssues.push({
        code: "PAPER_SPACE_EXCLUDED",
        severity: "info",
        message: `ペーパー空間（レイアウト）の要素 ${paperSpaceCount} 件は、モデル空間と座標系が異なるため表示・抽出対象から除外しました。`,
        entityId: null
      });
    }
    const expandedFromInserts = expandInsertEntities(modelEntities, raw.blocks, allIssues, raw.headerVars);

    // ブロック内の要素・配置元 (ownerLayers) が使うレイヤーも、表に無ければ登録する。
    // 登録しないと、画面のレイヤー一覧に出ないレイヤーが原因で要素が「戻せない非表示」になる。
    for (const ent of expandedFromInserts) {
      registerImplicitLayer(ent.layer);
      if (ent.ownerLayers) for (const lName of ent.ownerLayers) registerImplicitLayer(lName);
    }
    if (implicitLayerNames.length > 0) {
      allIssues.push({
        code: "LAYER_NOT_IN_TABLE",
        severity: "warn",
        message: `レイヤー表に定義の無いレイヤーが ${implicitLayerNames.length} 個、図形で使われています（${implicitLayerNames.slice(0, 8).map((n) => `'${n}'`).join("、")}${implicitLayerNames.length > 8 ? ` ほか ${implicitLayerNames.length - 8} 個` : ""}）。` +
          `CAD 側の表示・非表示の設定が分からないため、表示したままにしています。出したくない内容なら「設定・記録 → 表示する線」でレイヤーのチェックを外してください。`,
        entityId: null
      });
    }

    // 座標・半径などが数字でない／桁が大きすぎる要素は、後段（輪郭検出・画面・PNG・AI用データ）へ渡さない。
    // 1 件でも混ざると、輪郭検出が終わらない・1 つの円がすべてのノズルを飲み込む・PNG が作れない、といった壊れ方をする。
    const allEntities = [];
    const badNumberIds = [];
    for (const list of [modelEntities, expandedFromInserts]) {
      for (const en of list) {
        if (hasBadNumbers(en)) badNumberIds.push(en.entityId); else allEntities.push(en);
      }
    }
    if (badNumberIds.length > 0) {
      allIssues.push({
        code: "BAD_NUMBER_DROPPED",
        severity: "warn",
        message: `座標・半径などの数値が異常な要素（数字でない、桁が大きすぎる、半径が 0 以下）${badNumberIds.length} 件を読み飛ばしました（${badNumberIds.slice(0, 5).join("、")}${badNumberIds.length > 5 ? " ほか" : ""}）。これらは画面・AI用データに出ません。`,
        entityId: badNumberIds[0]
      });
    }

    // 表示のみ（輪郭検出・3D化の対象外）となる要素種別を明示
    const previewOnly = {};
    for (const en of allEntities) {
      if (en.rawType === "ELLIPSE" || en.rawType === "SPLINE") previewOnly[en.rawType] = (previewOnly[en.rawType] || 0) + 1;
    }
    for (const [pType, pCount] of Object.entries(previewOnly)) {
      allIssues.push({
        code: "PREVIEW_ONLY_ENTITY",
        severity: "warn",
        message: `${pType} が ${pCount} 件あります。2D画面とPNGには折れ線近似で表示しますが、輪郭(L#)検出・3D化の対象外です。`,
        entityId: null
      });
    }

    // レイヤーごとの件数集計
    const layerStats = {};
    for (const lName of Object.keys(raw.layers)) {
      layerStats[lName] = { ...raw.layers[lName], count: 0 };
    }
    for (const ent of allEntities) {
      if (!layerStats[ent.layer]) {
        layerStats[ent.layer] = { name: ent.layer, colorIndex: 7, linetype: "CONTINUOUS", count: 0 };
      }
      layerStats[ent.layer].count++;
    }

    // 色番号(ACI)別・線種別の統計集計（Step 3-1 フィルタ用）
    const colorStats = {};
    const linetypeStats = {};
    for (const ent of allEntities) {
      const lDef = raw.layers[ent.layer];
      // 62: 256=BYLAYER / 0=BYBLOCK（展開時に解決済み。残った場合はレイヤー色）→ レイヤー定義へ解決する
      const ownColor = ent.colorIndex !== null && ent.colorIndex !== undefined && Number.isFinite(ent.colorIndex) &&
        ent.colorIndex !== 256 && ent.colorIndex !== 0;
      const effColor = ownColor
        ? Math.abs(ent.colorIndex)
        : (lDef ? Math.abs(lDef.colorIndex ?? 7) : 7);
      const cKey = String(effColor);
      if (!colorStats[cKey]) colorStats[cKey] = { colorIndex: effColor, count: 0 };
      colorStats[cKey].count++;
      ent.effectiveColor = effColor;

      // 6: BYLAYER / BYBLOCK はレイヤー定義の線種へ解決する
      const ownLt = String(ent.linetype || "").trim().toUpperCase();
      const useOwnLt = ownLt !== "" && ownLt !== "BYLAYER" && ownLt !== "BYBLOCK";
      const effLt = (useOwnLt ? ownLt : String((lDef ? lDef.linetype : null) || "CONTINUOUS")).toUpperCase();
      if (!linetypeStats[effLt]) linetypeStats[effLt] = { linetype: effLt, count: 0 };
      linetypeStats[effLt].count++;
      ent.effectiveLinetype = effLt;
    }

    // 全体の描画バウンディングボックス計算
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    function expandBBox(x, y) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }

    for (const ent of allEntities) {
      const g = ent.geometry;
      if (!g) continue;
      if (g.start && g.end) {
        expandBBox(g.start.x, g.start.y);
        expandBBox(g.end.x, g.end.y);
      } else if (g.center && Number.isFinite(g.radius)) {
        expandBBox(g.center.x - g.radius, g.center.y - g.radius);
        expandBBox(g.center.x + g.radius, g.center.y + g.radius);
      } else if (Array.isArray(g.vertices)) {
        for (const v of g.vertices) expandBBox(v.x, v.y);
      } else if (Array.isArray(g.previewPath)) {
        for (const v of g.previewPath) expandBBox(v.x, v.y);
      } else if (g.position) {
        expandBBox(g.position.x, g.position.y);
      }
    }

    const bbox = Number.isFinite(minX)
      ? { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY }
      : { minX: 0, minY: 0, maxX: 100, maxY: 100, width: 100, height: 100 };

    const elapsedMs = Math.round(performance.now() - t0);
    postProgress(100, `解析完了 (${elapsedMs} ms)`);

    self.postMessage({
      type: "done",
      result: {
        meta: {
          appVersion: APP_VERSION,
          engine: `${DXF_PARSER_VERSION} + IndependentRawGroupScanner`,
          dxfParserStatus,
          dxfParserError,
          parsedAt: new Date().toISOString(),
          elapsedMs
        },
        sourceFile: {
          name: fileName,
          size: fileSize,
          sha256,
          format: "ASCII",
          acadVer,
          dwgCodePage,
          extMin,
          extMax,
          totalLines: raw.totalLines,
          pairCount: raw.pairCount
        },
        encoding: {
          requested: encoding || "auto",
          used: dec.usedEncoding,
          note: dec.detectedNote,
          replacementCount: dec.replacementCount
        },
        unit: unitInfo,
        sections: raw.sections,
        unknownSections: raw.unknownSections,
        blocksSummary: Object.values(raw.blocks).map((b) => ({
          name: b.name,
          basePoint: b.basePoint,
          entityCount: b.entityCount,
          hasNestedInsert: b.hasNestedInsert,
          entityTypes: b.entityTypes
        })),
        layers: Object.values(layerStats),
        colors: Object.values(colorStats).sort((a, b) => b.count - a.count),
        linetypes: Object.values(linetypeStats).sort((a, b) => b.count - a.count),
        reconciliation,
        entities: allEntities,
        rawEntityCount: raw.rawEntities.length,
        expandedInsertEntityCount: expandedFromInserts.length,
        issues: allIssues,
        bbox
      }
    });
  } catch (err) {
    self.postMessage({
      type: "error",
      fatalCode: "UNEXPECTED_ERROR",
      message: err?.message || String(err)
    });
  }
};
