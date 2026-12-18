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
// 旧形式 CSV（thicknessIncludesRf 列・blindThickness 列なし）は false / 未登録 扱い
const oldCsv = "standard,rating,nominalSize,facing,od,pcd,boltCount,boltHoleDia,thickness,rfDia,rfHeight,sourceRef,verifiedStatus\nJIS,10K,100A,RF,210,175,8,19,18,151,2,src,VERIFIED\n";
const o = fsx.parseFlangeMasterCsvDetailed(oldCsv); if (o.records[0].thicknessIncludesRf !== false) fail("旧CSV tir"); if (o.records[0].blindThickness !== null) fail("旧CSV 閉止厚さ");
pass(`CSV 書き出し→取り込みで値が変わらない（${back.records.length} 件）・旧形式 CSV の扱い`, mark);
// 7) 閉止フランジの厚さ（V8.6）: 出典で確認できた規格だけ登録され、それ以外は未登録（null）
mark = ng;
{
  let n = 0;
  for (const K of ["5K", "10K", "16K", "20K"]) {
    const w = ex.wermac["JIS" + K]; const nich = ex.nichias_jp["JIS" + K];
    // 採用条件: wermac の表が 600A 以下の全サイズでニチアスの表と一致すること
    const pairs = w ? Object.entries(w).filter(([A]) => nich[A] && Number(A) <= 600) : [];
    const clean = pairs.length > 0 && pairs.every(([A, r]) => ["od", "t", "pcd", "n", "h"].every((k) => r[k] === nich[A][k]) && r.t1 !== null);
    for (const m of M.filter((x) => x.standard === "JIS" && x.rating === K)) {
      const A = m.nominalSize.replace("A", "");
      if (clean) {
        n++;
        if (!w[A]) fail(`${m.id} wermac に行なし`);
        else eq(m.blindThickness, w[A].t1, m.id + " 閉止厚さ T1");
        if (!m.blindSourceRef) fail(m.id + " 閉止厚さの出典なし");
      } else if (m.blindThickness !== null || m.blindSourceRef !== "") fail(`${m.id} 出典が無い（または不一致のある）のに閉止厚さが登録されている: ${m.blindThickness}`);
    }
    console.log(`  JIS ${K}: wermac 表 ${w ? `あり（ニチアスと${clean ? "全一致" : "不一致あり"}）` : "なし"} → 閉止厚さ ${clean ? "登録" : "未登録"}`);
  }
  for (const cl of ["150", "300"]) {
    if (JSON.stringify(ex.texasflange_types[cl].blind) !== '["T"]') fail(`texasflange Class ${cl}: blind の列が T でない`);
    for (const m of M.filter((x) => (x.standard === "JPI" || x.standard === "ASME") && x.rating === cl + "#")) {
      n++; eq(m.blindThickness, m.thickness, m.id + " 閉止厚さ（= Q / T）"); if (!m.blindSourceRef) fail(m.id + " 閉止厚さの出典なし");
    }
  }
  const j10 = fsx.findFlangeSpec(M, { standard: "JIS", rating: "10K", nominalSize: "100A", facing: "RF" });
  const j20 = fsx.findFlangeSpec(M, { standard: "JIS", rating: "20K", nominalSize: "600A", facing: "RF" });
  if (j10.blindThickness !== null) fail("JIS 10K の閉止厚さは未登録のはず");
  // V8.8: JIS 20K を登録。600A だけフランジ厚さ（54）と閉止厚さ（56）が異なる
  if (j20.blindThickness !== 56 || j20.thickness !== 54) fail(`JIS 20K 600A の閉止厚さは 56・フランジ厚さは 54 のはず: ${j20.blindThickness} / ${j20.thickness}`);
  if (n !== 256) fail(`閉止厚さの登録件数は 256 のはず: ${n}`);
  pass(`閉止フランジの厚さ: 出典どおり（${n} 件登録）・JIS 10K は未登録・JIS 20K 600A は 56`, mark);
}
mark = ng;
{
  const base = { standard: "TEST", rating: "1K", nominalSize: "100A", facing: "RF", od: 210, pcd: 175, boltCount: 8, boltHoleDia: 19, thickness: 18, rfDia: 151, rfHeight: 2, thicknessIncludesRf: "TRUE", sourceRef: "src", verifiedStatus: "VERIFIED" };
  const N = (o) => fsx.normalizeFlangeMasterRecord({ ...base, ...o });
  let r = N({}); if (!r.ok || r.record.blindThickness !== null || r.record.blindSourceRef !== "") fail("閉止厚さ 列なし → 未登録(null)");
  r = N({ blindThickness: "" }); if (!r.ok || r.record.blindThickness !== null) fail("閉止厚さ 空欄 → 未登録(null)");
  r = N({ blindThickness: "20" }); if (!r.ok || r.record.blindThickness !== 20 || r.record.blindSourceRef !== "src") fail("閉止厚さ 20 → 登録・出典は sourceRef を引き継ぐ");
  r = N({ blindThickness: "20", blindSourceRef: "JIS B 2220 表X" }); if (!r.ok || r.record.blindSourceRef !== "JIS B 2220 表X") fail("閉止厚さの出典");
  for (const badv of ["0", "-3", "abc"]) { r = N({ blindThickness: badv }); if (r.ok) fail(`閉止厚さ '${badv}' は拒否されるべき`); }
  r = N({ blindThickness: "2" }); if (r.ok) fail("閉止厚さ ≦ 座の高さ（厚さが座を含む規格）は拒否されるべき");
  pass("閉止フランジの厚さ: CSV 取込の検証（空欄は未登録・不正値は拒否）", mark);
}
{ // V8.11 取り込みの検証を厳しくした点（数として読めるものだけ・TRUE / FALSE として読めるものだけ・形として成り立つものだけ）
  const mark = ng;
  const rf = M.find((x) => x.verifiedStatus === "VERIFIED" && x.facing === "RF");
  const N = (over) => fsx.normalizeFlangeMasterRecord({ ...rf, ...over });
  let bad = 0; for (const x of M) { const r = N.call(null, {}) && fsx.normalizeFlangeMasterRecord(x); if (!r.ok || r.record.verifiedStatus !== x.verifiedStatus) bad++; }
  if (bad !== 0) fail(`同梱の ${bad} 件が、新しい検証で不正または未確認になった`);
  for (const [label, over] of [["od Infinity", { od: "Infinity" }], ["od 1e999", { od: "1e999" }], ["od 0x10", { od: "0x100" }], ["od 配列", { od: [300] }], ["od true", { od: true }], ["boltCount 1000", { boltCount: 1000 }], ["od 20万", { od: 200000, pcd: 150000 }], ["穴が外径からはみ出す", { boltHoleDia: rf.od - rf.pcd }]]) {
    if (N(over).ok) fail(`${label} を受け付けた`);
  }
  for (const [label, over] of [["thicknessIncludesRf はい", { thicknessIncludesRf: "はい" }], ["thicknessIncludesRf ○", { thicknessIncludesRf: "○" }], ["座の径が外径より大きい", { rfDia: rf.od + 10 }], ["座の径が管より小さい", { rfDia: rf.pipeOD - 1 }]]) {
    const r = N(over);
    if (!r.ok || r.record.verifiedStatus === "VERIFIED") fail(`${label} が「確認済」のまま通った`);
  }
  for (const [label, over] of [["TRUE", { thicknessIncludesRf: "TRUE" }], ["false", { thicknessIncludesRf: "false" }], ["数字の文字列", { od: String(rf.od), pcd: ` ${rf.pcd} ` }]]) {
    const r = N(over);
    if (!r.ok || r.record.verifiedStatus !== "VERIFIED") fail(`正しい書き方 ${label} を通さなかった`);
  }
  pass("V8.11 取り込みの検証: おかしな数・読めない TRUE/FALSE・成り立たない寸法を「確認済」にしない", mark);
}
if (cb.summarizeFlangeMasterKeys) { const ks = cb.summarizeFlangeMasterKeys(M); console.log(ks.join("\n")); console.log("キー一覧 文字数", ks.join("\n").length); }
else console.log("copilot_bridge import 不可（ブラウザ専用 API のため）:", String(cb.err).slice(0, 120));
console.log(ng === 0 ? "ALL OK" : `NG ${ng} 件`);
process.exit(ng === 0 ? 0 : 1);
