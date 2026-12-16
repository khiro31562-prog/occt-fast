// 単体テスト（ブラウザ不要）: 同梱の規格マスター全件を、出典から読み取った値 (master/extracted.json) と突き合わせる
// 使い方: node unit_flange_master.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = path.join(HERE, "..", "..", "dxf_step_v8");
const fsx = await import(dir + "/flange_standards.js");
const cb = await import(dir + "/copilot_bridge.js").catch((e) => ({ err: e }));
const M = fsx.INITIAL_FLANGE_MASTER;
const ex = JSON.parse(fs.readFileSync(path.join(HERE, "..", "master", "extracted.json"), "utf8"));
let ng = 0; const fail = (m) => { ng++; console.log("NG", m); };
const cnt = {};
for (const m of M) { const k = `${m.standard} ${m.rating} ${m.facing}`; cnt[k] = (cnt[k] || 0) + 1; }
console.log("件数", M.length, JSON.stringify(cnt));
const pass = (name, ng0) => console.log(ng === ng0 ? "PASS" : "FAIL", name);
let mark = ng;
// 1) ID 重複なし・全件が取込検証を通る・VERIFIED
const ids = new Set();
for (const m of M) {
  if (ids.has(m.id)) fail("dup " + m.id); ids.add(m.id);
  const r = fsx.normalizeFlangeMasterRecord(m);
  if (!r.ok) fail(m.id + " " + r.error);
  else for (const k of Object.keys(m)) if (JSON.stringify(r.record[k]) !== JSON.stringify(m[k])) fail(`${m.id} 正規化で変化 ${k}: ${m[k]} -> ${r.record[k]}`);
  if (m.verifiedStatus !== "VERIFIED" || !m.sourceRef) fail(m.id + " status");
  if (!(m.rfDia < m.pcd - m.boltHoleDia) && m.facing === "RF") fail(m.id + " rfDia がボルト穴に掛かる");
  if (!(m.pcd + m.boltHoleDia < m.od)) fail(m.id + " ボルト穴が外径からはみ出す");
  if (!(m.pipeOD < m.rfDia) && m.facing === "RF") fail(m.id + " pipeOD >= rfDia");
}
pass("全件: ID 重複なし・取込検証を通る・VERIFIED・寸法の整合", mark);
// 2) JIS: 抽出値と全項目一致
const eq = (a, b, what) => { if (Number(a) !== Number(b)) fail(`${what}: master ${a} / 出典 ${b}`); };
for (const K of ["5K", "10K", "16K", "20K"]) {
  const src = ex.nichias_jp["JIS" + K]; let n = 0; mark = ng;
  for (const [A, r] of Object.entries(src)) {
    if (Number(A) > 600) { if (fsx.findFlangeSpec(M, { standard: "JIS", rating: K, nominalSize: A + "A", facing: "FF" })) fail("600A超が登録されている " + A); continue; }
    for (const facing of ["FF", "RF"]) {
      const m = fsx.findFlangeSpec(M, { standard: "JIS", rating: K, nominalSize: A + "A", facing });
      if (!m) { fail(`JIS ${K} ${A}A ${facing} なし`); continue; }
      n++;
      eq(m.pipeOD, r.pipeOD, m.id + " pipeOD"); eq(m.od, r.od, m.id + " od"); eq(m.pcd, r.pcd, m.id + " pcd"); eq(m.boltCount, r.n, m.id + " n");
      eq(m.boltHoleDia, r.h, m.id + " h"); eq(m.thickness, r.t, m.id + " t"); if (m.boltSize !== r.bolt) fail(m.id + " bolt");
      if (facing === "RF") { eq(m.rfDia, r.g, m.id + " g"); eq(m.rfHeight, r.f, m.id + " f"); if (m.thicknessIncludesRf !== true) fail(m.id + " tir"); }
      else { eq(m.rfDia, 0, m.id + " g"); eq(m.rfHeight, 0, m.id + " f"); if (m.thicknessIncludesRf !== false) fail(m.id + " tir"); }
    }
  }
  pass(`JIS ${K}: 出典の値と全項目一致（${n} 件）`, mark);
}
// 3) JPI: A呼称・B呼称とも抽出値と一致
const A2B = { 15: "1/2", 20: "3/4", 25: "1", 32: "1-1/4", 40: "1-1/2", 50: "2", 65: "2-1/2", 80: "3", 90: "3-1/2", 100: "4", 125: "5", 150: "6", 200: "8", 250: "10", 300: "12", 350: "14", 400: "16", 450: "18", 500: "20", 600: "24" };
for (const cl of ["150", "300"]) {
  let n = 0; mark = ng;
  for (const [A, r] of Object.entries(ex.nichias_jp["JPI" + cl])) {
    for (const size of [A + "A", A2B[A] + "B"]) {
      const m = fsx.findFlangeSpec(M, { standard: "JPI", rating: cl + "#", nominalSize: size, facing: "RF" });
      if (!m) { fail(`JPI ${cl} ${size} なし`); continue; }
      n++;
      eq(m.pipeOD, r.H, m.id + " H"); eq(m.od, r.od, m.id + " O"); eq(m.pcd, r.pcd, m.id + " C"); eq(m.boltCount, r.n, m.id + " N"); eq(m.boltHoleDia, r.d, m.id + " d");
      eq(m.thickness, r.Q, m.id + " Q"); eq(m.rfDia, r.R, m.id + " R"); eq(m.rfHeight, 2, m.id + " rf"); if (m.thicknessIncludesRf !== false) fail(m.id + " tir");
      if (m.boltSize !== ex.nichias_en["JPI" + cl][A].boltM) fail(m.id + " bolt");
    }
  }
  pass(`JPI クラス${cl}: 出典の値と全項目一致（${n} 件、A 呼称・B 呼称）`, mark);
}
// 4) ASME: inch 値 ×25.4（0.1mm 丸め）と一致
const r1 = (v) => Math.round(v * 254) / 10;
for (const cl of ["150", "300"]) {
  let n = 0; mark = ng;
  for (const [nps, r] of Object.entries(ex.texasflange_in[cl])) {
    const size = nps.replace(" ", "-") + "B";
    const m = fsx.findFlangeSpec(M, { standard: "ASME", rating: cl + "#", nominalSize: size, facing: "RF" });
    if (nps === "22") { if (m) fail("NPS22 が登録されている"); continue; }
    if (!m) { fail(`ASME ${cl} ${size} なし`); continue; }
    n++;
    eq(m.pipeOD, r1(r.pipeOD), m.id + " H"); eq(m.od, r1(r.od), m.id + " O"); eq(m.pcd, r1(r.pcd), m.id + " C"); eq(m.boltCount, r.n, m.id + " n"); eq(m.boltHoleDia, r1(r.h), m.id + " hole");
    eq(m.thickness, r1(r.t), m.id + " T"); eq(m.rfDia, r1(r.R), m.id + " R"); eq(m.rfHeight, 1.6, m.id + " rf");
  }
  pass(`ASME Class ${cl}: 出典の inch 値×25.4 と一致（${n} 件）`, mark);
}
// 5) 表記ゆれ・厳格照合
mark = ng;
const F = (standard, rating, nominalSize, facing) => fsx.findFlangeSpec(M, { standard, rating, nominalSize, facing })?.id ?? null;
const cases = [
  [["ASME", "150#", "1 1/2B", "RF"], "ASME_150#_1-1/2B_RF"], [["ASME", "150LB", "1.1/2 B", "RF"], "ASME_150#_1-1/2B_RF"], [["asme", "Class 300", "１／２Ｂ", "rf"], "ASME_300#_1/2B_RF"],
  [["ASME", "150#", "1/2B", "RF"], "ASME_150#_1/2B_RF"], [["JIS", "10 K", "100 A", "FF"], "JIS_10K_100A_FF"], [["JPI", "150#", "100A", "RF"], "JPI_150#_100A_RF"], [["JPI", "150#", "4B", "RF"], "JPI_150#_4B_RF"],
  [["JIS", "10K", "110A", "FF"], null], [["JIS", "30K", "100A", "RF"], null], [["ASME", "150#", "22B", "RF"], null], [["ASME", "150#", "4B", "FF"], null], [["JPI", "150#", "4B", "FF"], null],
  [["JIS", "16K", "175A", "RF"], null], [["JIS", "10K", "4B", "FF"], null], [["ASME", "600#", "4B", "RF"], null], [["JIS", "10K", "1000A", "FF"], null], [["ASME", "150#", "11/2B", "RF"], null]
];
for (const [a, want] of cases) { const got = F(...a); if (got !== want) fail(`照合 ${a.join(" ")} → ${got}（期待 ${want}）`); }
pass(`表記ゆれの吸収と、未登録の規格・呼び径が照合されないこと（${cases.length} 件）`, mark);
mark = ng;
// 6) CSV 往復
const csv = fsx.exportFlangeMasterCsvString(M);
const back = fsx.parseFlangeMasterCsvDetailed(csv);
if (back.errors.length || back.records.length !== M.length) fail("CSV 往復 " + back.errors.length + " / " + back.records.length);
for (let i = 0; i < M.length; i++) for (const k of Object.keys(M[i])) if (JSON.stringify(back.records[i][k]) !== JSON.stringify(M[i][k])) { fail(`CSV 往復で変化 ${M[i].id} ${k}`); break; }
// 旧形式 CSV（thicknessIncludesRf 列なし）は false 扱い
const oldCsv = "standard,rating,nominalSize,facing,od,pcd,boltCount,boltHoleDia,thickness,rfDia,rfHeight,sourceRef,verifiedStatus\nJIS,10K,100A,RF,210,175,8,19,18,151,2,src,VERIFIED\n";
const o = fsx.parseFlangeMasterCsvDetailed(oldCsv); if (o.records[0].thicknessIncludesRf !== false) fail("旧CSV tir");
pass(`CSV 書き出し→取り込みで値が変わらない（${back.records.length} 件）・旧形式 CSV の扱い`, mark);
if (cb.summarizeFlangeMasterKeys) { const ks = cb.summarizeFlangeMasterKeys(M); console.log(ks.join("\n")); console.log("キー一覧 文字数", ks.join("\n").length); }
else console.log("copilot_bridge import 不可（ブラウザ専用 API のため）:", String(cb.err).slice(0, 120));
console.log(ng === 0 ? "ALL OK" : `NG ${ng} 件`);
process.exit(ng === 0 ? 0 : 1);
