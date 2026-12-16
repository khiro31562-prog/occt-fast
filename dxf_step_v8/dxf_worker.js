// dxf_worker.js — V4準拠 DXF解析・独立グループコード走査・欠落照合 Web Worker
// DXFデータはブラウザ内ローカルメモリのみで処理し、外部サーバーへ送信しない。

const APP_VERSION = "V8.0.0";
const DXF_PARSER_CDN = "https://esm.sh/dxf-parser@1.1.2";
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
          text = new TextDecoder("shift_jis", { fatal: false }).decode(uint8);
          usedEncoding = "shift_jis";
          detectedNote = "自動判定: Shift_JIS (CP932)（UTF-8厳格デコード失敗のため切替）";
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

  function commitLayerRec() {
    if (currentLayerRec && currentLayerRec.name) {
      layers[currentLayerRec.name] = {
        name: currentLayerRec.name,
        colorIndex: currentLayerRec.colorIndex ?? 7,
        linetype: currentLayerRec.linetype || "CONTINUOUS",
        flags: currentLayerRec.flags ?? 0
      };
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
      const cx = firstNum(10), cy = firstNum(20), cz = firstNum(30) ?? 0;
      const r = firstNum(40);
      if (cx !== null && cy !== null && r !== null && r > 0) {
        ent.geometry = { center: { x: cx, y: cy, z: cz }, radius: r };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "ARC") {
      const cx = firstNum(10), cy = firstNum(20), cz = firstNum(30) ?? 0;
      const r = firstNum(40);
      const a1 = firstNum(50), a2 = firstNum(51);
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
          curV.bulge = parseFloat(g.value) || 0;
        }
      }
      if (curV) verts.push(curV);
      if (verts.length >= 2) {
        ent.geometry = { vertices: verts, closed: (flags & 1) === 1 };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else if (t === "TEXT" || t === "ATTRIB" || t === "ATTDEF") {
      const x = firstNum(10), y = firstNum(20);
      const h = firstNum(40) ?? 2.5;
      const rot = firstNum(50) ?? 0;
      const str = firstStr(1) ?? "";
      ent.text = { value: str, height: h, rotationDeg: rot, semanticMapping: "未確定" };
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
      ent.text = { value: str, height: h, rotationDeg: rot, semanticMapping: "未確定" };
      if (x !== null && y !== null) {
        ent.geometry = { position: { x, y } };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "partial";
      }
    } else if (t === "DIMENSION") {
      const blockName = firstStr(2);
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
      const blockName = firstStr(2) || "";
      const x = firstNum(10) ?? 0, y = firstNum(20) ?? 0, z = firstNum(30) ?? 0;
      const sx = firstNum(41) ?? 1, sy = firstNum(42) ?? 1, sz = firstNum(43) ?? 1;
      const rot = firstNum(50) ?? 0;
      ent.insertInfo = { blockName, position: { x, y, z }, scale: { x: sx, y: sy, z: sz }, rotationDeg: rot };
      ent.geometry = { position: { x, y, z } };
      ent.parseStatus = "partial";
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
        ent.parseStatus = "partial";
      } else {
        ent.parseStatus = "unsupported";
      }
    } else if (t === "SPLINE") {
      const ctrlPts = [];
      let curP = null;
      for (const g of groups) {
        if (g.code === 10) {
          if (curP) ctrlPts.push(curP);
          curP = { x: parseFloat(g.value), y: 0 };
        } else if (g.code === 20 && curP) {
          curP.y = parseFloat(g.value);
        }
      }
      if (curP) ctrlPts.push(curP);
      ent.geometry = { controlPoints: ctrlPts };
      ent.parseStatus = "partial";
    } else if (t === "POINT") {
      const x = firstNum(10), y = firstNum(20);
      if (x !== null && y !== null) {
        ent.geometry = { position: { x, y } };
        ent.parseStatus = "parsed";
      } else {
        ent.parseStatus = "failed";
      }
    } else {
      ent.parseStatus = "unsupported";
    }
  }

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
      rawEntities.push(currentEnt);
    } else if (t === "VERTEX") {
      if (activePolyline) {
        let vx = null, vy = null, vz = 0, bulge = 0;
        for (const g of currentEnt.rawGroups) {
          if (g.code === 10) vx = parseFloat(g.value);
          else if (g.code === 20) vy = parseFloat(g.value);
          else if (g.code === 30) vz = parseFloat(g.value);
          else if (g.code === 42) bulge = parseFloat(g.value) || 0;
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
      activePolyline = null;
    } else {
      finalizeEntityGeometry(currentEnt);
      rawEntities.push(currentEnt);
    }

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
      currentBlock.entityCount++;
      currentBlock.entityTypes[currentBlockEnt.rawType] =
        (currentBlock.entityTypes[currentBlockEnt.rawType] || 0) + 1;
      if (currentBlockEnt.rawType === "INSERT") {
        currentBlock.hasNestedInsert = true;
      }
      finalizeEntityGeometry(currentBlockEnt);
      currentBlock.entities.push(currentBlockEnt);
    }
    currentBlockEnt = null;
  }

  let lastProgressLine = 0;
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
    const code = parseInt(codeStr, 10);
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
      break;
    }

    if (code === 0 && valTrim === "SECTION") {
      commitEntity();
      commitLayerRec();
      commitBlockEnt();
      // 次のペアが (2, SECTION_NAME)
      if (i + 1 < totalLines && parseInt(lines[i].trim(), 10) === 2) {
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
          if (code === 2) currentLayerRec.name = valTrim;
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
        } else {
          if (code === 5) {
            currentBlockEnt.entityId = valTrim;
            currentBlockEnt.handleMissing = false;
          } else if (code === 8) currentBlockEnt.layer = valTrim;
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
        } else if (code === 8) currentEnt.layer = valTrim;
        else if (code === 62) currentEnt.colorIndex = parseInt(valTrim, 10);
        else if (code === 6) currentEnt.linetype = valTrim;
        currentEnt.rawGroups.push({ code, value: valStr });
      }
    }
  }

  commitEntity();
  commitLayerRec();
  commitBlockEnt();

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

function expandInsertEntities(rawEntities, blocks, issues) {
  const expanded = [];
  const MAX_DEPTH = 8;

  function walkInsert(insEnt, parentPath, depth) {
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
    if (depth > MAX_DEPTH) {
      issues.push({
        code: "INSERT_MAX_DEPTH",
        severity: "error",
        message: `INSERT (${insEnt.entityId}) の入れ子深度が上限(${MAX_DEPTH})を超えました。展開を停止します。`,
        entityId: insEnt.entityId
      });
      return;
    }

    const nonUniform = Math.abs(Math.abs(info.scale.x) - Math.abs(info.scale.y)) > 1e-6;
    const mirrored = info.scale.x < 0 || info.scale.y < 0;
    const nextPath = [...parentPath, `${info.blockName}(${insEnt.entityId})`];

    let childIdx = 0;
    for (const child of blk.entities) {
      childIdx++;
      const cid = `${insEnt.entityId}::${child.entityId}_${childIdx}`;
      const childLayer = child.layer === "0" ? insEnt.layer : child.layer;

      if (child.rawType === "INSERT") {
        // 入れ子INSERTは非一様スケールや反転がある場合は未対応として明示
        if (nonUniform || mirrored) {
          issues.push({
            code: "INSERT_NESTED_NONUNIFORM",
            severity: "warn",
            message: `入れ子INSERT (${cid}) は非一様縮尺または反転を含むため自動展開を保留しました。`,
            entityId: insEnt.entityId
          });
          continue;
        }
        const subPos = transformPoint2D(child.insertInfo.position, blk.basePoint, info.scale, info.rotationDeg, info.position);
        const subIns = {
          ...child,
          entityId: cid,
          layer: childLayer,
          insertInfo: {
            blockName: child.insertInfo.blockName,
            position: { x: subPos.x, y: subPos.y, z: 0 },
            scale: {
              x: info.scale.x * child.insertInfo.scale.x,
              y: info.scale.y * child.insertInfo.scale.y,
              z: info.scale.z * child.insertInfo.scale.z
            },
            rotationDeg: info.rotationDeg + child.insertInfo.rotationDeg
          }
        };
        walkInsert(subIns, nextPath, depth + 1);
      } else if (child.rawType === "LINE" && child.geometry?.start && child.geometry?.end) {
        expanded.push({
          ...child,
          entityId: cid,
          layer: childLayer,
          blockPath: nextPath,
          transformNote: `INSERT展開(pos=${info.position.x.toFixed(2)},${info.position.y.toFixed(2)}, rot=${info.rotationDeg}, scale=${info.scale.x},${info.scale.y})`,
          geometry: {
            start: transformPoint2D(child.geometry.start, blk.basePoint, info.scale, info.rotationDeg, info.position),
            end: transformPoint2D(child.geometry.end, blk.basePoint, info.scale, info.rotationDeg, info.position)
          },
          parseStatus: "parsed"
        });
      } else if ((child.rawType === "CIRCLE" || child.rawType === "ARC") && child.geometry?.center) {
        if (nonUniform || mirrored) {
          issues.push({
            code: "INSERT_ARC_NONUNIFORM",
            severity: "warn",
            message: `ブロック '${info.blockName}' 内の ${child.rawType} (${cid}) は非一様縮尺または反転のため展開未対応です。`,
            entityId: insEnt.entityId
          });
          continue;
        }
        const nc = transformPoint2D(child.geometry.center, blk.basePoint, info.scale, info.rotationDeg, info.position);
        const nr = child.geometry.radius * Math.abs(info.scale.x);
        const g = child.rawType === "CIRCLE"
          ? { center: nc, radius: nr }
          : {
              center: nc,
              radius: nr,
              startAngleDeg: (child.geometry.startAngleDeg + info.rotationDeg + 360) % 360,
              endAngleDeg: (child.geometry.endAngleDeg + info.rotationDeg + 360) % 360
            };
        expanded.push({
          ...child,
          entityId: cid,
          layer: childLayer,
          blockPath: nextPath,
          transformNote: `INSERT展開(rot=${info.rotationDeg}, scale=${info.scale.x})`,
          geometry: g,
          parseStatus: "parsed"
        });
      } else if ((child.rawType === "LWPOLYLINE" || child.rawType === "POLYLINE") && child.geometry?.vertices) {
        expanded.push({
          ...child,
          entityId: cid,
          layer: childLayer,
          blockPath: nextPath,
          transformNote: `INSERT展開(rot=${info.rotationDeg}, scale=${info.scale.x},${info.scale.y})`,
          geometry: {
            closed: child.geometry.closed,
            vertices: child.geometry.vertices.map((v) => {
              const tv = transformPoint2D(v, blk.basePoint, info.scale, info.rotationDeg, info.position);
              return { x: tv.x, y: tv.y, bulge: mirrored ? -(v.bulge || 0) : (v.bulge || 0) };
            })
          },
          parseStatus: "parsed"
        });
      } else {
        issues.push({
          code: "INSERT_CHILD_UNSUPPORTED",
          severity: "info",
          message: `ブロック '${info.blockName}' 内の ${child.rawType} はPhase 1展開対象外です。`,
          entityId: insEnt.entityId
        });
      }
    }
  }

  for (const ent of rawEntities) {
    if (ent.rawType === "INSERT") {
      walkInsert(ent, [], 1);
    }
  }
  return expanded;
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
    postProgress(65, `${DXF_PARSER_VERSION} をCDNから読み込み・照合解析中...`);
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
    for (const ent of raw.rawEntities) {
      if (ent.handleMissing) handleMissingCount++;
      if (ent.parseStatus === "unsupported" || ent.parseStatus === "failed") {
        unsupportedByType[ent.rawType] = (unsupportedByType[ent.rawType] || 0) + 1;
      }
      // エンティティが使うレイヤーがTABLESに無い場合も補完登録
      if (!raw.layers[ent.layer]) {
        raw.layers[ent.layer] = { name: ent.layer, colorIndex: 7, linetype: "CONTINUOUS", flags: 0, implicit: true };
      }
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
    const expandedFromInserts = expandInsertEntities(raw.rawEntities, raw.blocks, allIssues);
    const allEntities = [...raw.rawEntities, ...expandedFromInserts];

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
      const effColor = ent.colorIndex !== null && ent.colorIndex !== undefined
        ? Math.abs(ent.colorIndex)
        : (lDef ? Math.abs(lDef.colorIndex ?? 7) : 7);
      const cKey = String(effColor);
      if (!colorStats[cKey]) colorStats[cKey] = { colorIndex: effColor, count: 0 };
      colorStats[cKey].count++;
      ent.effectiveColor = effColor;

      const effLt = (ent.linetype || (lDef ? lDef.linetype : null) || "CONTINUOUS").toUpperCase();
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
