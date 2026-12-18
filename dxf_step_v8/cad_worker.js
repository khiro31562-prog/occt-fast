// cad_worker.js — Phase 2: 2D DXF検証済みフィーチャ群 → OpenCASCADE (WASM) 3Dソリッド構築 & STEP出力
// 採用ライブラリ（vendor フォルダに同梱・バージョン固定・外部通信なし）:
//   replicad@1.2.2 + replicad-opencascadejs@1.1.0 （ライセンスは vendor/THIRD_PARTY_NOTICES.txt）
// STEP出力単位: mm（図面単位が cm/m/inch の場合は mm へ換算係数適用・ログ明示）

import * as replicad from "./vendor/replicad.js";
import initOpenCascade from "./vendor/replicad_single.js";

const WASM_URL = new URL("./vendor/replicad_single.wasm", import.meta.url).href;

const UNIT_TO_MM = {
  mm: 1.0,
  cm: 10.0,
  m: 1000.0,
  inch: 25.4
};

let ocInitialized = false;

function postLog(message, level = "info") {
  self.postMessage({ type: "log", level, message });
}

async function ensureOC() {
  if (ocInitialized) return;
  postLog("OpenCASCADE (WASM) を同梱ファイルから読込中...");
  const t0 = performance.now();
  const OC = await initOpenCascade({
    locateFile: () => WASM_URL
  });
  replicad.setOC(OC);
  ocInitialized = true;
  postLog(`WASM初期化完了 (${((performance.now() - t0) / 1000).toFixed(2)} 秒)`);
}

function toMMFactor(unit) {
  const f = UNIT_TO_MM[unit];
  if (!f) throw new Error(`未対応または未確定の単位です: '${unit}'`);
  return f;
}

function toUVmm(pt, origin, scale, mmFactor, mirror = null) {
  const k = scale * mmFactor;
  return {
    // mirror: 図の左右を裏返して使う場合（左側面図・背面図の輪郭）。輪郭を囲む四角の幅 spanRaw の中で左右を入れ替える
    u: mirror ? (origin.x + mirror.spanRaw - pt.x) * k : (pt.x - origin.x) * k,
    v: (pt.y - origin.y) * k
  };
}

function computeArcMidRaw(seg) {
  if (seg.mid && Number.isFinite(seg.mid.x) && Number.isFinite(seg.mid.y)) {
    return seg.mid;
  }
  const sDeg = seg.startAngleDeg;
  const eDeg = seg.endAngleDeg;
  const delta = seg.cw
    ? -(((sDeg - eDeg) % 360 + 360) % 360)
    : (((eDeg - sDeg) % 360 + 360) % 360);
  const midRad = ((sDeg + delta / 2) * Math.PI) / 180;
  return {
    x: seg.center.x + seg.radius * Math.cos(midRad),
    y: seg.center.y + seg.radius * Math.sin(midRad)
  };
}

/**
 * 順序付け済み2D閉ループ（LINE / ARC / CIRCLE）から replicad の Drawing を構築（単位: mm）
 */
function buildDrawingFromLoop(loop, origin, scale, mmFactor, mirror = null) {
  if (!Array.isArray(loop) || loop.length === 0) {
    throw new Error("輪郭ループが空です。");
  }

  // 単一CIRCLE
  if (loop.length === 1 && loop[0].type === "CIRCLE") {
    const c = loop[0];
    const center = toUVmm(c.center, origin, scale, mmFactor, mirror);
    const radius = c.radius * scale * mmFactor;
    if (!(radius > 1e-6)) throw new Error("円の半径が0以下です。");
    return replicad.drawCircle(radius).translate([center.u, center.v]);
  }

  // LINE / ARC 連結ループ
  const firstStart = toUVmm(loop[0].snappedStart || loop[0].start, origin, scale, mmFactor, mirror);
  let pen = replicad.draw([firstStart.u, firstStart.v]);

  for (let i = 0; i < loop.length; i++) {
    const seg = loop[i];
    const isLast = i === loop.length - 1;
    const endPt = toUVmm(seg.snappedEnd || seg.end, origin, scale, mmFactor, mirror);

    if (seg.type === "LINE") {
      if (isLast) {
        // 最後の線分は close() で始点へ厳密結合
        const dClose = Math.hypot(endPt.u - firstStart.u, endPt.v - firstStart.v);
        if (dClose > 1e-4) {
          pen = pen.lineTo([endPt.u, endPt.v]);
        }
      } else {
        pen = pen.lineTo([endPt.u, endPt.v]);
      }
    } else if (seg.type === "ARC") {
      const midRaw = computeArcMidRaw(seg);
      const midPt = toUVmm(midRaw, origin, scale, mmFactor, mirror);
      const targetPt = isLast ? firstStart : endPt;
      pen = pen.threePointsArcTo([targetPt.u, targetPt.v], [midPt.u, midPt.v]);
    } else {
      throw new Error(`輪郭内に未対応のセグメント種別 '${seg.type}' が含まれています。`);
    }
  }

  return pen.close();
}

/**
 * 押し出し（Extrude）フィーチャのソリッド生成
 * 座標系規約（右手系Z-up、検算済み変換行列）:
 *   XY: (u, v) -> (u + Ox, v + Oy, Oz + startPos .. + length)
 *   XZ: (u, v) -> (u + Ox, Oy + startPos .. + length, v + Oz)
 *   YZ: (u, v) -> (Ox + startPos .. + length, u + Oy, v + Oz)
 */
function buildExtrudeSolid(feat, mmFactor) {
  const lengthMm = feat.params.length * mmFactor;
  const startPosMm = feat.params.startPos * mmFactor;
  const ox = (feat.offset?.x || 0) * mmFactor;
  const oy = (feat.offset?.y || 0) * mmFactor;
  const oz = (feat.offset?.z || 0) * mmFactor;

  if (!Number.isFinite(lengthMm) || Math.abs(lengthMm) <= 1e-6) {
    throw new Error(`押し出し長さが不正です (${feat.params.length})`);
  }

  const absLen = Math.abs(lengthMm);
  const actualStart = lengthMm >= 0 ? startPosMm : startPosMm + lengthMm;

  const mirror = feat.mirrorU && Number.isFinite(feat.mirrorSpanRaw) ? { spanRaw: feat.mirrorSpanRaw } : null;
  const drawing = buildDrawingFromLoop(feat.loop, feat.origin, feat.scale, mmFactor, mirror);
  const sketch = drawing.sketchOnPlane("XY", 0);
  let solid = sketch.extrude(absLen);
  sketch.delete();

  if (feat.workPlane === "XY") {
    const moved = solid.translate([ox, oy, oz + actualStart]);
    solid.delete();
    return moved;
  }

  if (feat.workPlane === "XZ") {
    // (u, v, w in [0, L]) -> translate(0,0,-L) -> rotX(+90) -> (u, y in [0, L], v)
    const s1 = solid.translate([0, 0, -absLen]);
    solid.delete();
    const s2 = s1.rotate(90, [0, 0, 0], [1, 0, 0]);
    s1.delete();
    const s3 = s2.translate([ox, oy + actualStart, oz]);
    s2.delete();
    return s3;
  }

  if (feat.workPlane === "YZ") {
    // (u, v, w in [0, L]) -> rotX(+90) -> rotZ(+90) -> (x in [0, L], u, v)
    const s1 = solid.rotate(90, [0, 0, 0], [1, 0, 0]);
    solid.delete();
    const s2 = s1.rotate(90, [0, 0, 0], [0, 0, 1]);
    s1.delete();
    const s3 = s2.translate([ox + actualStart, oy, oz]);
    s2.delete();
    return s3;
  }

  throw new Error(`未対応の作業平面: ${feat.workPlane}`);
}

/**
 * 円筒／ノズル（Cylinder）フィーチャのソリッド生成
 */
function buildCylinderSolid(feat, mmFactor) {
  if (!feat.loop || feat.loop.length !== 1 || feat.loop[0].type !== "CIRCLE") {
    throw new Error("円筒/ノズルには単一の円 (CIRCLE) が必要です。");
  }
  const c = feat.loop[0];
  const centerUV = toUVmm(c.center, feat.origin, feat.scale, mmFactor);
  const diameterOverride = feat.params.diameterOverride;
  const radiusMm =
    Number.isFinite(diameterOverride) && diameterOverride > 0
      ? (diameterOverride / 2) * mmFactor
      : c.radius * feat.scale * mmFactor;

  const lengthMm = feat.params.length * mmFactor;
  const startPosMm = feat.params.startPos * mmFactor;
  const ox = (feat.offset?.x || 0) * mmFactor;
  const oy = (feat.offset?.y || 0) * mmFactor;
  const oz = (feat.offset?.z || 0) * mmFactor;

  if (!(radiusMm > 1e-6)) throw new Error("円筒の半径が0以下です。");
  if (!(lengthMm > 1e-6)) throw new Error("円筒の長さには正の値を指定してください。");

  let basePt;
  if (feat.workPlane === "XY") basePt = [centerUV.u + ox, centerUV.v + oy, oz];
  else if (feat.workPlane === "XZ") basePt = [centerUV.u + ox, oy, centerUV.v + oz];
  else if (feat.workPlane === "YZ") basePt = [ox, centerUV.u + oy, centerUV.v + oz];
  else throw new Error(`未対応の作業平面: ${feat.workPlane}`);

  const dirMap = {
    "+Z": [0, 0, 1],
    "-Z": [0, 0, -1],
    "+X": [1, 0, 0],
    "-X": [-1, 0, 0],
    "+Y": [0, 1, 0],
    "-Y": [0, -1, 0]
  };
  const dir = dirMap[feat.params.axisDir || "+Z"];
  if (!dir) throw new Error(`未対応の軸方向: ${feat.params.axisDir}`);

  const loc = [
    basePt[0] + dir[0] * startPosMm,
    basePt[1] + dir[1] * startPosMm,
    basePt[2] + dir[2] * startPosMm
  ];

  return replicad.makeCylinder(radiusMm, lengthMm, loc, dir);
}

/**
 * 回転体（Revolve）フィーチャのソリッド生成（任意2D軸対応・検算済み回転行列）
 * 前提条件: 半断面が軸の片側のみに存在すること（軸上は0へスナップ）。
 */
function buildRevolveSolid(feat, mmFactor) {
  const axis = feat.revolveAxis;
  if (!axis || !axis.start || !axis.end) {
    throw new Error("回転軸 (LINE) が指定されていません。");
  }

  const A = toUVmm(axis.start, feat.origin, feat.scale, mmFactor);
  const B = toUVmm(axis.end, feat.origin, feat.scale, mmFactor);
  const dx = B.u - A.u;
  const dy = B.v - A.v;
  const axisLen = Math.hypot(dx, dy);
  if (axisLen <= 1e-6) throw new Error("回転軸の長さが0です。");

  const tx = dx / axisLen;
  const ty = dy / axisLen;
  const nx = -ty;
  const ny = tx;
  const epsMm = Math.max(1e-4, (feat.toleranceRaw || 0.05) * feat.scale * mmFactor);

  // まず全点の符号付き半径を確認して片側符号を統一（常に r >= 0 へ写像）
  function signedRH(rawPt) {
    const p = toUVmm(rawPt, feat.origin, feat.scale, mmFactor);
    const du = p.u - A.u;
    const dv = p.v - A.v;
    return {
      r: du * nx + dv * ny,
      h: du * tx + dv * ty
    };
  }

  let hasPos = false;
  let hasNeg = false;
  let maxR = 0;
  let minH = Infinity;
  let maxH = -Infinity;

  const checkPt = (rawPt) => {
    const rh = signedRH(rawPt);
    if (Math.abs(rh.r) > maxR) maxR = Math.abs(rh.r);
    if (rh.h < minH) minH = rh.h;
    if (rh.h > maxH) maxH = rh.h;
    if (rh.r > epsMm) hasPos = true;
    if (rh.r < -epsMm) hasNeg = true;
  };

  for (const seg of feat.loop) {
    if (seg.type === "CIRCLE") {
      throw new Error("回転体モードでは単一円ではなく半断面ループ（LINE/ARC）を使用してください。");
    }
    checkPt(seg.snappedStart || seg.start);
    checkPt(seg.snappedEnd || seg.end);
    if (seg.type === "ARC") checkPt(computeArcMidRaw(seg));
  }

  if (hasPos && hasNeg) {
    throw new Error("断面が回転軸をまたいでいるため回転体を生成できません。");
  }
  if (!(maxR > epsMm)) {
    throw new Error("断面の最大回転半径が0です。");
  }

  const sign = hasNeg ? -1 : 1;
  const toLocalRH = (rawPt) => {
    const rh = signedRH(rawPt);
    let r = rh.r * sign;
    if (Math.abs(r) <= epsMm || r < 0) r = 0;
    return [r, rh.h];
  };

  // XZ平面上に半断面 (r >= 0, h) を描いて Z軸 [0, 0, 1] 周りに360°回転
  const p0 = toLocalRH(feat.loop[0].snappedStart || feat.loop[0].start);
  let pen = replicad.draw(p0);

  for (let i = 0; i < feat.loop.length; i++) {
    const seg = feat.loop[i];
    const isLast = i === feat.loop.length - 1;
    const pEnd = toLocalRH(seg.snappedEnd || seg.end);

    if (seg.type === "LINE") {
      if (isLast) {
        if (Math.hypot(pEnd[0] - p0[0], pEnd[1] - p0[1]) > 1e-4) {
          pen = pen.lineTo(pEnd);
        }
      } else {
        pen = pen.lineTo(pEnd);
      }
    } else if (seg.type === "ARC") {
      const pMid = toLocalRH(computeArcMidRaw(seg));
      const target = isLast ? p0 : pEnd;
      pen = pen.threePointsArcTo(target, pMid);
    }
  }

  const drawing = pen.close();
  const sketch = drawing.sketchOnPlane("XZ", 0);
  let solid = sketch.revolve([0, 0, 1]);
  sketch.delete();

  // 部分角度 (0 < angleDeg < 360) の場合、不要な扇形ソリッドをくり抜く（API差異を完全回避）
  const angleDeg = Number(feat.params.revolveAngleDeg ?? 360);
  if (Number.isFinite(angleDeg) && angleDeg > 0 && angleDeg < 359.99) {
    const cutR = maxR * 2.5 + 20;
    const hStart = minH - 20;
    const hLen = (maxH - minH) + 40;
    const remAngle = 360 - angleDeg;
    const aStartRad = (angleDeg * Math.PI) / 180;
    const aMidRad = ((angleDeg + remAngle / 2) * Math.PI) / 180;
    const aEndRad = (360 * Math.PI) / 180;

    let wedgePen = replicad
      .draw([0, 0])
      .lineTo([cutR * Math.cos(aStartRad), cutR * Math.sin(aStartRad)]);

    if (remAngle >= 359.9) {
      throw new Error("回転角度が小さすぎます。");
    }
    wedgePen = wedgePen.threePointsArcTo(
      [cutR * Math.cos(aEndRad), cutR * Math.sin(aEndRad)],
      [cutR * Math.cos(aMidRad), cutR * Math.sin(aMidRad)]
    );
    const wedgeSketch = wedgePen.close().sketchOnPlane("XY", hStart);
    const wedge = wedgeSketch.extrude(hLen);
    wedgeSketch.delete();

    const cutted = solid.cut(wedge);
    solid.delete();
    wedge.delete();
    solid = cutted;
  }

  // ローカル (+Z軸) を 2D平面上の軸 A->B (angle = atan2(ty, tx)) へ配置
  // 検算済み: rotX(-90) -> rotZ(axisAngleDeg - 90) -> translate(A.u, A.v, 0)
  const axisAngleDeg = (Math.atan2(ty, tx) * 180) / Math.PI;
  let s = solid.rotate(-90, [0, 0, 0], [1, 0, 0]);
  solid.delete();
  let s2 = s.rotate(axisAngleDeg - 90, [0, 0, 0], [0, 0, 1]);
  s.delete();
  let s3 = s2.translate([A.u, A.v, 0]);
  s2.delete();

  // 作業平面変換 (XY / XZ / YZ) + オフセット (Ox, Oy, Oz)
  const ox = (feat.offset?.x || 0) * mmFactor;
  const oy = (feat.offset?.y || 0) * mmFactor;
  const oz = (feat.offset?.z || 0) * mmFactor;

  if (feat.workPlane === "XY") {
    const out = s3.translate([ox, oy, oz]);
    s3.delete();
    return out;
  }
  if (feat.workPlane === "XZ") {
    const r1 = s3.rotate(90, [0, 0, 0], [1, 0, 0]);
    s3.delete();
    const out = r1.translate([ox, oy, oz]);
    r1.delete();
    return out;
  }
  if (feat.workPlane === "YZ") {
    const r1 = s3.rotate(90, [0, 0, 0], [1, 0, 0]);
    s3.delete();
    const r2 = r1.rotate(90, [0, 0, 0], [0, 0, 1]);
    r1.delete();
    const out = r2.translate([ox, oy, oz]);
    r2.delete();
    return out;
  }
  throw new Error(`未対応の作業平面: ${feat.workPlane}`);
}

/**
 * 【Step 3-2】厳格フランジ＋管台（FLANGE_NOZZLE）ソリッド生成（単位: mm）
 * 再現範囲（取り合い優先）:
 *   管台外径(pipeOD) + フランジ外径(od)・厚み(thickness) + RF段差(rfDia/rfHeight)
 *   ※ thicknessIncludesRf=true（JIS）のときは、厚み(thickness) の内側に RF 段差を取る（全厚 = thickness）。
 *      false（JPI / ASME）のときは、厚み(thickness) の上に RF 段差を足す（全厚 = thickness + rfHeight）。
 *   + 等配ボルト穴貫通(pcd, boltCount, boltHoleDia, 開始角θ0) + 閉止フランジ(hasBlindFlange)
 *   閉止フランジ（ブラインドフランジ）:
 *     - 厚さは blindThickness（規格マスターの閉止フランジ厚さ、または利用者が規格票から入力した値）。
 *       無い場合は thickness を使う。その場合は呼び出し側が「仮定」として表示し、確定 STEP を止める。
 *     - 座が RF のときは、閉止フランジ側にも同じ径・高さの座を相手フランジ向きに付ける。
 *       厚さの意味は thickness と同じ（thicknessIncludesRf=true なら全厚 = 厚さ、false なら全厚 = 厚さ + 座の高さ）。
 *     - ガスケットの厚さは図面・規格マスターに無いため含めない（座面どうしを密着させる）。
 * 前提条件:
 *   - すべての寸法は VERIFIED 規格マスターから供給された正の値であること。
 *   - 軸方向は ±X / ±Y / ±Z の直交6方向。
 */
function buildFlangeNozzleSolid(feat) {
  const p = feat.params || {};
  const od = Number(p.od);
  const pcd = Number(p.pcd);
  const thickness = Number(p.thickness);
  const boltCount = Math.round(Number(p.boltCount));
  const boltHoleDia = Number(p.boltHoleDia);
  // 【安全】管の外径が無い規格レコードでは作らない（外径の比などで勝手に決めない）
  const pipeOD = Number(p.pipeOD);
  if (!(pipeOD > 0)) throw new Error(`フランジ '${feat.name || ""}' の規格レコードに管の外径 (pipeOD) がありません。規格マスターに登録してください。`);
  const projLen = Number(p.projectionLengthMm);
  const rfDia = p.facing === "RF" ? Number(p.rfDia || 0) : 0;
  const rfHeight = p.facing === "RF" ? Number(p.rfHeight || 0) : 0;
  const hasBlind = Boolean(p.hasBlindFlange);

  if (!(od > 0) || !(thickness > 0) || !(projLen > 0)) {
    throw new Error(`フランジ寸法が不正です (OD=${od}, t=${thickness}, L=${projLen})`);
  }
  if (!(boltCount >= 4) || !(pcd > 0) || !(boltHoleDia > 0)) {
    throw new Error(`ボルト穴仕様が不正です (PCD=${pcd}, N=${boltCount}, d=${boltHoleDia})`);
  }

  // 規格の「厚さ」が平面座(RF)の高さを含む場合（JIS B 2220 の t）は、円盤部の厚さ = 厚さ − 座の高さ とする。
  // 含まない場合（JPI / ASME の Q・T）は、円盤部の厚さ = 厚さ とし、その上に座を足す。
  const rfInThickness = Boolean(p.thicknessIncludesRf) && rfDia > 0 && rfHeight > 0;
  const plateT = rfInThickness ? thickness - rfHeight : thickness;
  if (!(plateT > 0)) {
    throw new Error(`フランジ寸法が不正です (t=${thickness} が座の高さ f=${rfHeight} 以下)`);
  }

  // ローカル +Z 軸方向に構築: z=0 (取付基準) -> z=projLen (フランジ座面)
  const flangeBaseZ = Math.max(0, projLen - plateT - rfHeight);
  let solid = null;

  // 1. 管台（z=0 .. flangeBaseZ + thickness/2）
  if (flangeBaseZ > 0.5) {
    solid = replicad.makeCylinder(pipeOD / 2, flangeBaseZ + Math.min(plateT * 0.5, 5), [0, 0, 0], [0, 0, 1]);
  }

  // 2. フランジ本体円盤
  const plate = replicad.makeCylinder(od / 2, plateT, [0, 0, flangeBaseZ], [0, 0, 1]);
  if (solid) {
    const f1 = solid.fuse(plate);
    solid.delete(); plate.delete(); solid = f1;
  } else {
    solid = plate;
  }

  // 3. RF（平面座）段差
  if (rfDia > 0 && rfHeight > 0) {
    const rf = replicad.makeCylinder(rfDia / 2, rfHeight, [0, 0, flangeBaseZ + plateT], [0, 0, 1]);
    const f2 = solid.fuse(rf);
    solid.delete(); rf.delete(); solid = f2;
  }

  // 4. 閉止フランジ（ブラインドフランジ, BF）: [相手向きの座 rfDia × rfHeight] + [円盤 od × blindPlateT]
  let totalFlangeTopZ = flangeBaseZ + plateT + rfHeight;
  if (hasBlind) {
    const blindT = Number(p.blindThickness) > 0 ? Number(p.blindThickness) : thickness;
    const blindPlateT = rfInThickness ? blindT - rfHeight : blindT;
    if (!(blindPlateT > 0)) {
      throw new Error(`閉止フランジ寸法が不正です (厚さ=${blindT} が座の高さ f=${rfHeight} 以下)`);
    }
    if (rfDia > 0 && rfHeight > 0) {
      const brf = replicad.makeCylinder(rfDia / 2, rfHeight, [0, 0, totalFlangeTopZ], [0, 0, 1]);
      const f3a = solid.fuse(brf);
      solid.delete(); brf.delete(); solid = f3a;
      totalFlangeTopZ += rfHeight;
    }
    const bf = replicad.makeCylinder(od / 2, blindPlateT, [0, 0, totalFlangeTopZ], [0, 0, 1]);
    const f3 = solid.fuse(bf);
    solid.delete(); bf.delete(); solid = f3;
    totalFlangeTopZ += blindPlateT;
  }

  // 5. 等配ボルト穴の貫通くり抜き
  // 計算式: u_i = (PCD/2)*cos(theta0 + 2*pi*i/N), v_i = (PCD/2)*sin(theta0 + 2*pi*i/N)
  // 注意: Number(null) は 0 になるため、null / undefined / 空文字は「未指定」として明示的に除外する
  const hasStartAngle = p.boltStartAngleDeg !== null && p.boltStartAngleDeg !== undefined &&
    p.boltStartAngleDeg !== "" && Number.isFinite(Number(p.boltStartAngleDeg));
  const theta0Deg = hasStartAngle
    ? Number(p.boltStartAngleDeg)
    : (180 / boltCount); // 既定: 中心線振り分け
  const holeZStart = flangeBaseZ - 2;
  const holeLen = (totalFlangeTopZ - flangeBaseZ) + 4;

  for (let i = 0; i < boltCount; i++) {
    const angRad = ((theta0Deg + (360 * i) / boltCount) * Math.PI) / 180;
    const hx = (pcd / 2) * Math.cos(angRad);
    const hy = (pcd / 2) * Math.sin(angRad);
    const hole = replicad.makeCylinder(boltHoleDia / 2, holeLen, [hx, hy, holeZStart], [0, 0, 1]);
    const cutted = solid.cut(hole);
    solid.delete();
    hole.delete();
    solid = cutted;
  }

  // 6. 軸方向へ回転（ローカル+Z -> axisDir）
  const dir = p.axisDir || "+Z";
  if (dir === "-Z") {
    const r = solid.rotate(180, [0, 0, 0], [1, 0, 0]); solid.delete(); solid = r;
  } else if (dir === "+X") {
    const r = solid.rotate(90, [0, 0, 0], [0, 1, 0]); solid.delete(); solid = r;
  } else if (dir === "-X") {
    const r = solid.rotate(-90, [0, 0, 0], [0, 1, 0]); solid.delete(); solid = r;
  } else if (dir === "+Y") {
    const r = solid.rotate(-90, [0, 0, 0], [1, 0, 0]); solid.delete(); solid = r;
  } else if (dir === "-Y") {
    const r = solid.rotate(90, [0, 0, 0], [1, 0, 0]); solid.delete(); solid = r;
  }

  // 7. 3D位置へ平行移動（mm）
  const ox = Number(feat.offset?.x || 0);
  const oy = Number(feat.offset?.y || 0);
  const oz = Number(feat.offset?.z || 0);
  const moved = solid.translate([ox, oy, oz]);
  solid.delete();
  return moved;
}

/**
 * 【V8】パラメトリック直方体（BOX: 脚部・基礎・ブラケット等）ソリッド生成（単位: mm）
 * 前提条件: widthMm > 0, depthMm > 0, heightMm > 0
 * 配置: offset = (xMm, yMm, zMm) を最小隅 (minX, minY, minZ) として生成
 */
function buildBoxSolid(feat) {
  const p = feat.params || {};
  const w = Number(p.widthMm);
  const d = Number(p.depthMm);
  const h = Number(p.heightMm);
  if (!(w > 0) || !(d > 0) || !(h > 0)) {
    throw new Error(`BOX寸法が不正です (W=${w}, D=${d}, H=${h})`);
  }
  const ox = Number(feat.offset?.x || 0);
  const oy = Number(feat.offset?.y || 0);
  const oz = Number(feat.offset?.z || 0);
  const sk = replicad.drawRectangle(w, d).translate([ox + w / 2, oy + d / 2]).sketchOnPlane("XY", oz);
  const solid = sk.extrude(h);
  sk.delete();
  return solid;
}

/**
 * 【V8】簡易円筒／中空円筒ノズル・溢れ防止槽・マンホール（SIMPLE_NOZZLE）ソリッド生成（単位: mm）
 * 前提条件: diameterMm > 0 かつ projectionLengthMm > 0。
 *          wallThicknessMm > 0 のときは中空円筒（パイプ/溢れ槽枠）。肉厚は diameterMm/2 − 0.5 より小さいこと
 *          （厚すぎるときは、中実に置き換えずに止める。画面側の pipeWallProblem と同じ条件）。
 */
function buildSimpleNozzleSolid(feat) {
  const p = feat.params || {};
  const dia = Number(p.diameterMm);
  const len = Number(p.projectionLengthMm);
  const wall = Number(p.wallThicknessMm || 0);
  if (!(dia > 0) || !(len > 0)) {
    throw new Error(`簡易円筒寸法が不正です (Dia=${dia}, L=${len})`);
  }
  const dirMap = {
    "+Z": [0, 0, 1], "-Z": [0, 0, -1],
    "+X": [1, 0, 0], "-X": [-1, 0, 0],
    "+Y": [0, 1, 0], "-Y": [0, -1, 0]
  };
  const dir = dirMap[p.axisDir || "+Z"] || [0, 0, 1];
  const ox = Number(feat.offset?.x || 0);
  const oy = Number(feat.offset?.y || 0);
  const oz = Number(feat.offset?.z || 0);

  // 厚すぎる肉厚を、黙って中実に置き換えない（画面側の pipeWallProblem と同じ条件。ここは二重の守り）
  if (!Number.isFinite(wall) || wall < 0) throw new Error(`円筒の肉厚が不正です (${p.wallThicknessMm})`);
  if (wall > 0 && !(wall < dia / 2 - 0.5)) throw new Error(`円筒の肉厚 ${p.wallThicknessMm} mm が、外径 ${dia} mm の管には厚すぎるため作れません`);
  let solid = replicad.makeCylinder(dia / 2, len, [ox, oy, oz], dir);
  if (wall > 0) {
    const innerR = dia / 2 - wall;
    const innerLoc = [ox - dir[0] * 1, oy - dir[1] * 1, oz - dir[2] * 1];
    const inner = replicad.makeCylinder(innerR, len + 2, innerLoc, dir);
    const hollowed = solid.cut(inner);
    solid.delete();
    inner.delete();
    solid = hollowed;
  }
  return solid;
}

/**
 * 【V8.17】エルボ（曲がった丸い管）のソリッド生成（単位: mm）
 * 作り方: 始まりの面の円（外径 diameterMm。中空なら輪）を、円弧の中心 C を通る軸のまわりに angleDeg だけ回す。
 *   始まりの面の中心 P = offset。管は axisDir (= d) の向きへ出て、turnDir (= t) の向きへ曲がる。
 *   円弧の中心 C = P + R·t。回す軸の向き n = d × t（右ねじの向きに回すと、P が d の向きへ進む）。
 * 前提条件: diameterMm > 0、bendRadiusMm >= diameterMm / 2 + 0.01（同じか小さいと内側が重なる）、0.1 <= angleDeg <= 180、d と t は直角。
 *          wallThicknessMm > 0 のときは中空。肉厚は diameterMm/2 − 0.5 より小さいこと（厚すぎるときは、中実に置き換えずに止める）。
 *          値の検査は、画面側（copilot_bridge.js の elbowGeometry）と同じ条件。ここは、その二重の守り。
 * 適用範囲外: 断面が円でない曲がり、径の変わる管、2 つ以上の円弧の曲がり。
 */
function buildElbowSolid(feat) {
  const p = feat.params || {};
  const dia = Number(p.diameterMm);
  const R = Number(p.bendRadiusMm);
  const ang = Number(p.angleDeg);
  const wall = Number(p.wallThicknessMm || 0);
  if (!(dia > 0) || !(R > 0) || !(ang >= 0.1 && ang <= 180)) {
    throw new Error(`エルボの寸法が不正です (Dia=${dia}, R=${R}, 角度=${ang})`);
  }
  if (!(R - dia / 2 >= 0.01)) throw new Error(`エルボの曲げ半径 ${R} mm が、管の半径 ${dia / 2} mm 以下（または差が小さすぎる）ため作れません`);
  if (!Number.isFinite(wall) || wall < 0) throw new Error(`エルボの肉厚が不正です (${p.wallThicknessMm})`);
  if (wall > 0 && !(wall < dia / 2 - 0.5)) throw new Error(`エルボの肉厚 ${p.wallThicknessMm} mm が、外径 ${dia} mm の管には厚すぎるため作れません`);
  const dirMap = {
    "+Z": [0, 0, 1], "-Z": [0, 0, -1],
    "+X": [1, 0, 0], "-X": [-1, 0, 0],
    "+Y": [0, 1, 0], "-Y": [0, -1, 0]
  };
  const d = dirMap[p.axisDir];
  const t = dirMap[p.turnDir];
  if (!d || !t) throw new Error(`エルボの向きが不正です (axisDir=${p.axisDir}, turnDir=${p.turnDir})`);
  if (d[0] * t[0] + d[1] * t[1] + d[2] * t[2] !== 0) throw new Error(`エルボの出ていく向き ${p.axisDir} と曲がる先の向き ${p.turnDir} が直角ではありません`);
  const P0 = [Number(feat.offset?.x || 0), Number(feat.offset?.y || 0), Number(feat.offset?.z || 0)];
  const C = [P0[0] + R * t[0], P0[1] + R * t[1], P0[2] + R * t[2]];
  const n = [d[1] * t[2] - d[2] * t[1], d[2] * t[0] - d[0] * t[2], d[0] * t[1] - d[1] * t[0]];

  let drawing = replicad.drawCircle(dia / 2);
  if (wall > 0) drawing = drawing.cut(replicad.drawCircle(dia / 2 - wall));
  // 始まりの面: P を通り、d に直角な平面（面の中の X 軸を t の向きにとる）
  const plane = new replicad.Plane(P0, t, d);
  let sketch = null;
  try {
    sketch = drawing.sketchOnPlane(plane); // 平面は、中で写しを作って使う
    return sketch.revolve(n, { origin: C, angle: ang });
  } finally {
    try { plane.delete(); } catch (_) { /* 解放済み */ }
    // 中実の断面は revolve の中で解放済み。輪（中空）の断面は、ここで解放する
    if (wall > 0 && sketch && typeof sketch.delete === "function") { try { sketch.delete(); } catch (_) { /* 解放済み */ } }
  }
}

function buildFeatureSolid(feat) {
  if (feat.featureType === "FLANGE_NOZZLE") return buildFlangeNozzleSolid(feat);
  if (feat.featureType === "ELBOW") return buildElbowSolid(feat);
  if (feat.featureType === "SIMPLE_NOZZLE") return buildSimpleNozzleSolid(feat);
  if (feat.featureType === "BOX") return buildBoxSolid(feat);
  const mmFactor = toMMFactor(feat.unit);
  if (feat.featureType === "EXTRUDE") return buildExtrudeSolid(feat, mmFactor);
  if (feat.featureType === "CYLINDER") return buildCylinderSolid(feat, mmFactor);
  if (feat.featureType === "REVOLVE") return buildRevolveSolid(feat, mmFactor);
  throw new Error(`未対応のフィーチャ種別: ${feat.featureType}`);
}

/**
 * 複数ボディからSTEP Blobを生成（exportSTEP -> makeCompound -> fuse フォールバック）
 */
function exportBodiesToStepBlob(bodies) {
  if (bodies.length === 0) throw new Error("出力対象の3Dボディがありません。");

  if (bodies.length === 1) {
    return bodies[0].shape.blobSTEP();
  }

  if (typeof replicad.exportSTEP === "function") {
    const items = bodies.map((b) => ({
      shape: b.shape,
      name: b.name,
      color: b.color
    }));
    const res = replicad.exportSTEP(items);
    if (res instanceof Blob) return res;
  }

  if (typeof replicad.makeCompound === "function") {
    const comp = replicad.makeCompound(bodies.map((b) => b.shape));
    const blob = comp.blobSTEP();
    comp.delete();
    return blob;
  }

  // 最終フォールバック: 全ボディをfuseして単一STEP化
  let merged = bodies[0].shape.clone();
  for (let i = 1; i < bodies.length; i++) {
    const next = merged.fuse(bodies[i].shape);
    merged.delete();
    merged = next;
  }
  const blob = merged.blobSTEP();
  merged.delete();
  return blob;
}

self.onmessage = async (e) => {
  const { cmd, features, autoOriginMode = 'GLOBAL_MIN_ZERO' } = e.data || {};
  if (cmd !== "build_3d") return;

  const bodies = []; // { id, name, color, shape }
  try {
    await ensureOC();

    const activeFeatures = (features || []).filter((f) => f.enabled !== false);
    if (activeFeatures.length === 0) {
      throw new Error("有効な3Dパーツが1件もありません。");
    }

    const tBuild = performance.now();
    postLog(`3Dビルド開始: 有効フィーチャ ${activeFeatures.length} 件（STEP出力単位: mm）`);

    for (let i = 0; i < activeFeatures.length; i++) {
      const feat = activeFeatures[i];
      const mmFactor = toMMFactor(feat.unit);
      postLog(
        `[${i + 1}/${activeFeatures.length}] '${feat.name}' (${feat.featureType} / ${feat.booleanOp} / ${feat.workPlane}, 単位:${feat.unit}×${mmFactor}→mm)`
      );

      const newSolid = buildFeatureSolid(feat);

      if (feat.booleanOp === "CUT") {
        if (bodies.length === 0) {
          newSolid.delete();
          throw new Error(`'${feat.name}' はくり抜き (CUT) ですが、対象となる既存ソリッドがありません。先に追加 (ADD) パーツを配置してください。`);
        }
        // 全既存ボディからくり抜きを実行
        for (let bIdx = 0; bIdx < bodies.length; bIdx++) {
          const cutted = bodies[bIdx].shape.cut(newSolid);
          bodies[bIdx].shape.delete();
          bodies[bIdx].shape = cutted;
        }
        newSolid.delete();
      } else if (feat.booleanOp === "ADD_FUSE") {
        if (bodies.length === 0) {
          bodies.push({ id: feat.id, name: feat.name, color: feat.color || "#e8dcb5", isAssumed: Boolean(feat.isAssumed), shape: newSolid });
        } else {
          // 最後のボディへ結合（Fuse）
          const targetIdx = bodies.length - 1;
          const fused = bodies[targetIdx].shape.fuse(newSolid);
          bodies[targetIdx].shape.delete();
          newSolid.delete();
          bodies[targetIdx].shape = fused;
          bodies[targetIdx].name = `${bodies[targetIdx].name} + ${feat.name}`;
          bodies[targetIdx].isAssumed = Boolean(bodies[targetIdx].isAssumed) || Boolean(feat.isAssumed);
        }
      } else {
        // ADD_SEPARATE (独立ボディとして保持：パーツ別色・透過・干渉回避に有効)
        bodies.push({ id: feat.id, name: feat.name, color: feat.color || "#93c5fd", isAssumed: Boolean(feat.isAssumed), shape: newSolid });
      }
    }

    postLog(`全ソリッド演算完了 (${((performance.now() - tBuild) / 1000).toFixed(2)} 秒) / ボディ数: ${bodies.length}`);

    // --- 【V8】自動原点合わせ（全ボディ統合BBox基準の GLOBAL_MIN_ZERO 対応）---
    let appliedShift = { x: 0, y: 0, z: 0 };
    const computeGlobalBounds = (bodyList) => {
      let minX = Infinity, minY = Infinity, minZ = Infinity;
      let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
      for (const b of bodyList) {
        const bb = b.shape.boundingBox;
        if (bb && Array.isArray(bb.bounds) && bb.bounds.length === 2) {
          const [bMin, bMax] = bb.bounds;
          if (bMin[0] < minX) minX = bMin[0];
          if (bMin[1] < minY) minY = bMin[1];
          if (bMin[2] < minZ) minZ = bMin[2];
          if (bMax[0] > maxX) maxX = bMax[0];
          if (bMax[1] > maxY) maxY = bMax[1];
          if (bMax[2] > maxZ) maxZ = bMax[2];
        }
      }
      if (!Number.isFinite(minX)) return null;
      return {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        width: Number((maxX - minX).toFixed(2)),
        depth: Number((maxY - minY).toFixed(2)),
        height: Number((maxZ - minZ).toFixed(2))
      };
    };

    if (bodies.length > 0 && autoOriginMode && autoOriginMode !== "NONE") {
      try {
        const refBB = (autoOriginMode === "FIRST_CENTER_ZERO" || autoOriginMode === "FIRST_MIN_ZERO")
          ? computeGlobalBounds([bodies[0]])
          : computeGlobalBounds(bodies);
        if (refBB) {
          if (autoOriginMode === "FIRST_CENTER_ZERO") {
            appliedShift = {
              x: -((refBB.min[0] + refBB.max[0]) / 2),
              y: -((refBB.min[1] + refBB.max[1]) / 2),
              z: -refBB.min[2]
            };
          } else {
            appliedShift = { x: -refBB.min[0], y: -refBB.min[1], z: -refBB.min[2] };
          }
          if (Math.abs(appliedShift.x) > 1e-4 || Math.abs(appliedShift.y) > 1e-4 || Math.abs(appliedShift.z) > 1e-4) {
            for (let i = 0; i < bodies.length; i++) {
              const shifted = bodies[i].shape.translate([appliedShift.x, appliedShift.y, appliedShift.z]);
              bodies[i].shape.delete();
              bodies[i].shape = shifted;
            }
            postLog(
              `自動原点合わせ (${autoOriginMode}): 全ボディを (${appliedShift.x.toFixed(2)}, ${appliedShift.y.toFixed(2)}, ${appliedShift.z.toFixed(2)}) mm シフト`
            );
          }
        }
      } catch (err) {
        postLog(`自動原点合わせをスキップ: ${err?.message || err}`);
      }
    }

    const overallBoundsMm = computeGlobalBounds(bodies);
    if (overallBoundsMm) {
      postLog(`生成モデル全体実寸: W=${overallBoundsMm.width} × D=${overallBoundsMm.depth} × H=${overallBoundsMm.height} mm`);
    }

    // メッシュ化（ボディ個別）
    postLog("表示用メッシュ＆エッジを生成中...");
    const meshBodies = [];
    for (const b of bodies) {
      const mesh = b.shape.mesh({ tolerance: 0.5, angularTolerance: 0.5 });
      const edges = b.shape.meshEdges({ tolerance: 0.5, angularTolerance: 0.5 });
      meshBodies.push({
        id: b.id,
        name: b.name,
        color: b.color,
        isAssumed: Boolean(b.isAssumed),
        vertices: mesh.vertices,
        normals: mesh.normals,
        triangles: mesh.triangles,
        edgeLines: edges.lines
      });
    }

    // STEP生成
    postLog("STEP (.step) ファイルを生成中...");
    const stepBlob = exportBodiesToStepBlob(bodies);
    const stepBuffer = await stepBlob.arrayBuffer();
    postLog(`STEP生成完了: ${(stepBuffer.byteLength / 1024).toFixed(1)} KB`);

    self.postMessage(
      {
        type: "done",
        meshBodies,
        appliedShift,
        overallBoundsMm,
        stepBuffer
      },
      [stepBuffer]
    );
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err?.message || String(err)
    });
  } finally {
    for (const b of bodies) {
      try {
        b.shape.delete();
      } catch (_) {}
    }
  }
};
