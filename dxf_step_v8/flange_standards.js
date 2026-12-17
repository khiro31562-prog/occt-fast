// flange_standards.js — JIS / JPI / ASME フランジ規格マスター管理・厳格照合・CSV/JSON入出力
// 原則:
//   1. 未登録の規格・呼び径に対して近似値への自動補完を行わない（nullを返し未登録として停止）。
//   2. 全レコードに出典(sourceRef)と検証状態(VERIFIED / UNVERIFIED)を保持する。
//   3. 同梱データは、出典の寸法表から機械的に転記し、別資料と突き合わせて矛盾が無いことを確認したものだけ。
//      （値を記憶や推測で書いたものは無い。突き合わせの範囲は各出典の説明と CHANGES_v8_12.txt の V8.5・V8.6 の項を参照）
//   4. 規格票そのものとの最終照合は利用者が行うこと。規格の改正にも注意すること。
//
// 閉止フランジ（ブラインドフランジ）の厚さは blindThickness に持つ（意味は thickness と同じ。JIS は座の高さを含む）。
//   出典で確認できた規格だけ登録してあり、未登録（null）の規格では閉止板を「仮定」として扱い、確定 STEP を止める。
//   - JIS 5K / 16K / 20K : wermac.org の JIS 表の T1 列（"Thickness min of blind flange"）。20K の 600A だけフランジ厚さと異なる（56、t=54）
//   - JIS 10K        : 未登録（同サイトの表に誤記が多く不採用）
//   - JPI 150 / 300  : 厚さ Q（表の見出し「厚さ(最小) 遊合形以外」。図にブラインド形あり）
//   - ASME 150 / 300 : 厚さ T（出典ページの定義で、閉止フランジに当たる列は T）
//
// 厚さ(thickness)の意味は規格で異なるため、レコードごとに thicknessIncludesRf で明示する:
//   - JIS B 2220      : 厚さ t は平面座の高さ f を「含む」（出典の図による）            → thicknessIncludesRf = true
//   - JPI-7S-15 / ASME: 厚さ Q / T は平面座（RF）の高さを「含まない」（出典の図・表による） → thicknessIncludesRf = false

const NICHIAS = "ニチアス「ガスケット 寸法編」カタログ P02（2026年1月発行）https://nichias.co.jp/cms/nichias/pdf/catalog/P02.pdf";
const SRC_JIS = {
  "5K": `${NICHIAS} p.156「JIS管フランジ寸法表 c. 5Kフランジの基準寸法」（JIS B 2220:2012）／照合: 同カタログ英語版 E04・wermac.org JIS 5K 表・座寸法表（全サイズ一致）`,
  "10K": `${NICHIAS} p.157「JIS管フランジ寸法表 d. 10K並形フランジの基準寸法」（JIS B 2220:2012）／照合: 同カタログ英語版 E04（全項目一致）・wermac.org 座寸法表（g, f 一致）。wermac.org JIS 10K 表とは 17 か所で不一致（同表の誤記とみられるが、規格票での確認を優先のこと）`,
  "16K": `${NICHIAS} p.159「JIS管フランジ寸法表 f. 16Kフランジの基準寸法」（JIS B 2220:2012）／照合: 同カタログ英語版 E04（全項目一致）・wermac.org JIS 16K 表（外径・厚さ・中心円径・穴数・穴径が全サイズ一致）・同 座寸法表（g, f 一致）`,
  "20K": `${NICHIAS} p.160「JIS管フランジ寸法表 g. 20Kフランジの基準寸法」（JIS B 2220:2012）／照合: 同カタログ英語版 E04（全項目一致）・wermac.org JIS 20K 表（外径・厚さ・中心円径・穴数・穴径が全サイズ一致）・同 座寸法表（g, f 一致）`
};
const SRC_JPI = {
  "150": `${NICHIAS} p.168「JPI管フランジ寸法表 b. クラス150フランジ寸法表（平面座）」（JPI-7S-15-2011 付表2と同寸法と明記）・平面座高さ 2mm は p.167 の図／照合: 同カタログ英語版 E04（全項目一致）・ASME inch 表との比較（穴数一致、中心円径・厚さ・座径の差 0.2mm 以下）`,
  "300": `${NICHIAS} p.170「JPI管フランジ寸法表 c. クラス300フランジ寸法表（平面座）」（JPI-7S-15-2011）・平面座高さ 2mm は p.167 の図／照合: 同カタログ英語版 E04（全項目一致）・ASME inch 表との比較（穴数一致、中心円径・厚さ・座径の差 0.2mm 以下）`
};
const SRC_ASME = {
  "150": "https://texasflange.com/products/flange-dims-weights/ansi-b16-5-forged-flanges/class-150/ （ASME B16.5 Class 150、inch 表の値×25.4 を 0.1mm に丸め）・RF 高さ 1.6mm(0.06in) は wermac.org の ASME B16.5 公差表の記載／照合: wermac.org ASME B16.5 Class 150 inch 表（外径・厚さ・中心円径・穴数・穴径 全サイズ一致）",
  "300": "https://texasflange.com/products/flange-dims-weights/ansi-b16-5-forged-flanges/class-300/ （ASME B16.5 Class 300、inch 表の値×25.4 を 0.1mm に丸め）・RF 高さ 1.6mm(0.06in) は wermac.org の ASME B16.5 公差表の記載／照合: ニチアス P02 の JPI-7S-15 クラス300表（穴数一致、中心円径・厚さ・座径の差 0.2mm 以下。ASME の資料どうしの照合はできていない）"
};

// 閉止フランジ厚さの出典
const WERMAC_T1 = (k) => `wermac.org「Dimensions JIS B2220 ${k} flanges」表の T1 列（Thickness min of blind flange） https://www.wermac.org/societies/jis_flg_dim_${k.toLowerCase()}.html ／同表の外径・厚さ・中心円径・穴数・穴径は 600A 以下の全サイズでニチアスの表と一致`;
const SRC_BLIND = {
  "JIS_5K": WERMAC_T1("5K"),
  "JIS_16K": WERMAC_T1("16K"),
  "JIS_20K": WERMAC_T1("20K"),
  "JPI": "ニチアス カタログ P02 の JPI 管フランジ寸法表: 厚さ(最小) Q の「遊合形以外」の列（p.169 の図にブラインド形があり、厚さは Q）",
  "ASME": "texasflange.com の Class 150 / 300 寸法表: ページ内の定義で、閉止フランジ(blind)に当たる厚さの列は T（遊合形 lap-joint だけが TJ）"
};

function mkRec(standard, standardCode, edition, rating, nominalSize, facing, pipeOD, od, pcd, boltCount, boltHoleDia, boltSize, thickness, rfDia, rfHeight, thicknessIncludesRf, sourceRef, blindThickness = null, blindSourceRef = "") {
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
    thicknessIncludesRf: facing === "FF" ? false : Boolean(thicknessIncludesRf),
    sourceRef,
    // 閉止フランジの厚さ（未登録は null。近い値で補わない）
    blindThickness: blindThickness > 0 ? blindThickness : null,
    blindSourceRef: blindThickness > 0 ? blindSourceRef : "",
    verifiedStatus: "VERIFIED"
  };
}

// ---- 出典の寸法表の転記（表の並びのまま。規格票と見比べて確認できる形にしてある） ----
// JIS は呼び径 600A まで、JPI / ASME は 24B まで（出典の表にはそれ以上もあるが収録していない）。
// JIS B 2220:2012 呼び圧力 5K  [呼び径A, 鋼管外径, 外径D, 厚さt, 座高さf, 座径g, 中心円径C, 穴数, 穴径h, ボルト]
const JIS_5K_ROWS = [
  [10, 17.3, 75, 9, 1, 39, 55, 4, 12, "M10"],
  [15, 21.7, 80, 9, 1, 44, 60, 4, 12, "M10"],
  [20, 27.2, 85, 10, 1, 49, 65, 4, 12, "M10"],
  [25, 34.0, 95, 10, 1, 59, 75, 4, 12, "M10"],
  [32, 42.7, 115, 12, 2, 70, 90, 4, 15, "M12"],
  [40, 48.6, 120, 12, 2, 75, 95, 4, 15, "M12"],
  [50, 60.5, 130, 14, 2, 85, 105, 4, 15, "M12"],
  [65, 76.3, 155, 14, 2, 110, 130, 4, 15, "M12"],
  [80, 89.1, 180, 14, 2, 121, 145, 4, 19, "M16"],
  [90, 101.6, 190, 14, 2, 131, 155, 4, 19, "M16"],
  [100, 114.3, 200, 16, 2, 141, 165, 8, 19, "M16"],
  [125, 139.8, 235, 16, 2, 176, 200, 8, 19, "M16"],
  [150, 165.2, 265, 18, 2, 206, 230, 8, 19, "M16"],
  [175, 190.7, 300, 18, 2, 232, 260, 8, 23, "M20"],
  [200, 216.3, 320, 20, 2, 252, 280, 8, 23, "M20"],
  [225, 241.8, 345, 20, 2, 277, 305, 12, 23, "M20"],
  [250, 267.4, 385, 22, 2, 317, 345, 12, 23, "M20"],
  [300, 318.5, 430, 22, 3, 360, 390, 12, 23, "M20"],
  [350, 355.6, 480, 24, 3, 403, 435, 12, 25, "M22"],
  [400, 406.4, 540, 24, 3, 463, 495, 16, 25, "M22"],
  [450, 457.2, 605, 24, 3, 523, 555, 16, 25, "M22"],
  [500, 508.0, 655, 24, 3, 573, 605, 20, 25, "M22"],
  [550, 558.8, 720, 26, 3, 630, 665, 20, 27, "M24"],
  [600, 609.6, 770, 26, 3, 680, 715, 20, 27, "M24"]
];

// JIS B 2220:2012 呼び圧力 10K  [呼び径A, 鋼管外径, 外径D, 厚さt, 座高さf, 座径g, 中心円径C, 穴数, 穴径h, ボルト]
const JIS_10K_ROWS = [
  [10, 17.3, 90, 12, 1, 46, 65, 4, 15, "M12"],
  [15, 21.7, 95, 12, 1, 51, 70, 4, 15, "M12"],
  [20, 27.2, 100, 14, 1, 56, 75, 4, 15, "M12"],
  [25, 34.0, 125, 14, 1, 67, 90, 4, 19, "M16"],
  [32, 42.7, 135, 16, 2, 76, 100, 4, 19, "M16"],
  [40, 48.6, 140, 16, 2, 81, 105, 4, 19, "M16"],
  [50, 60.5, 155, 16, 2, 96, 120, 4, 19, "M16"],
  [65, 76.3, 175, 18, 2, 116, 140, 4, 19, "M16"],
  [80, 89.1, 185, 18, 2, 126, 150, 8, 19, "M16"],
  [90, 101.6, 195, 18, 2, 136, 160, 8, 19, "M16"],
  [100, 114.3, 210, 18, 2, 151, 175, 8, 19, "M16"],
  [125, 139.8, 250, 20, 2, 182, 210, 8, 23, "M20"],
  [150, 165.2, 280, 22, 2, 212, 240, 8, 23, "M20"],
  [175, 190.7, 305, 22, 2, 237, 265, 12, 23, "M20"],
  [200, 216.3, 330, 22, 2, 262, 290, 12, 23, "M20"],
  [225, 241.8, 350, 22, 2, 282, 310, 12, 23, "M20"],
  [250, 267.4, 400, 24, 2, 324, 355, 12, 25, "M22"],
  [300, 318.5, 445, 24, 3, 368, 400, 16, 25, "M22"],
  [350, 355.6, 490, 26, 3, 413, 445, 16, 25, "M22"],
  [400, 406.4, 560, 28, 3, 475, 510, 16, 27, "M24"],
  [450, 457.2, 620, 30, 3, 530, 565, 20, 27, "M24"],
  [500, 508.0, 675, 30, 3, 585, 620, 20, 27, "M24"],
  [550, 558.8, 745, 32, 3, 640, 680, 20, 33, "M30"],
  [600, 609.6, 795, 32, 3, 690, 730, 24, 33, "M30"]
];

// JIS B 2220:2012 呼び圧力 16K  [呼び径A, 鋼管外径, 外径D, 厚さt, 座高さf, 座径g, 中心円径C, 穴数, 穴径h, ボルト]
const JIS_16K_ROWS = [
  [10, 17.3, 90, 12, 1, 46, 65, 4, 15, "M12"],
  [15, 21.7, 95, 12, 1, 51, 70, 4, 15, "M12"],
  [20, 27.2, 100, 14, 1, 56, 75, 4, 15, "M12"],
  [25, 34.0, 125, 14, 1, 67, 90, 4, 19, "M16"],
  [32, 42.7, 135, 16, 2, 76, 100, 4, 19, "M16"],
  [40, 48.6, 140, 16, 2, 81, 105, 4, 19, "M16"],
  [50, 60.5, 155, 16, 2, 96, 120, 8, 19, "M16"],
  [65, 76.3, 175, 18, 2, 116, 140, 8, 19, "M16"],
  [80, 89.1, 200, 20, 2, 132, 160, 8, 23, "M20"],
  [90, 101.6, 210, 20, 2, 145, 170, 8, 23, "M20"],
  [100, 114.3, 225, 22, 2, 160, 185, 8, 23, "M20"],
  [125, 139.8, 270, 22, 2, 195, 225, 8, 25, "M22"],
  [150, 165.2, 305, 24, 2, 230, 260, 12, 25, "M22"],
  [200, 216.3, 350, 26, 2, 275, 305, 12, 25, "M22"],
  [250, 267.4, 430, 28, 2, 345, 380, 12, 27, "M24"],
  [300, 318.5, 480, 30, 3, 395, 430, 16, 27, "M24"],
  [350, 355.6, 540, 34, 3, 440, 480, 16, 33, "M30×3"],
  [400, 406.4, 605, 38, 3, 495, 540, 16, 33, "M30×3"],
  [450, 457.2, 675, 40, 3, 560, 605, 20, 33, "M30×3"],
  [500, 508.0, 730, 42, 3, 615, 660, 20, 33, "M30×3"],
  [550, 558.8, 795, 44, 3, 670, 720, 20, 39, "M36×3"],
  [600, 609.6, 845, 46, 3, 720, 770, 24, 39, "M36×3"]
];

// JIS B 2220:2012 呼び圧力 20K  [呼び径A, 鋼管外径, 外径D, 厚さt, 座高さf, 座径g, 中心円径C, 穴数, 穴径h, ボルト]
const JIS_20K_ROWS = [
  [10, 17.3, 90, 14, 1, 46, 65, 4, 15, "M12"],
  [15, 21.7, 95, 14, 1, 51, 70, 4, 15, "M12"],
  [20, 27.2, 100, 16, 1, 56, 75, 4, 15, "M12"],
  [25, 34.0, 125, 16, 1, 67, 90, 4, 19, "M16"],
  [32, 42.7, 135, 18, 2, 76, 100, 4, 19, "M16"],
  [40, 48.6, 140, 18, 2, 81, 105, 4, 19, "M16"],
  [50, 60.5, 155, 18, 2, 96, 120, 8, 19, "M16"],
  [65, 76.3, 175, 20, 2, 116, 140, 8, 19, "M16"],
  [80, 89.1, 200, 22, 2, 132, 160, 8, 23, "M20"],
  [90, 101.6, 210, 24, 2, 145, 170, 8, 23, "M20"],
  [100, 114.3, 225, 24, 2, 160, 185, 8, 23, "M20"],
  [125, 139.8, 270, 26, 2, 195, 225, 8, 25, "M22"],
  [150, 165.2, 305, 28, 2, 230, 260, 12, 25, "M22"],
  [200, 216.3, 350, 30, 2, 275, 305, 12, 25, "M22"],
  [250, 267.4, 430, 34, 2, 345, 380, 12, 27, "M24"],
  [300, 318.5, 480, 36, 3, 395, 430, 16, 27, "M24"],
  [350, 355.6, 540, 40, 3, 440, 480, 16, 33, "M30×3"],
  [400, 406.4, 605, 46, 3, 495, 540, 16, 33, "M30×3"],
  [450, 457.2, 675, 48, 3, 560, 605, 20, 33, "M30×3"],
  [500, 508.0, 730, 50, 3, 615, 660, 20, 33, "M30×3"],
  [550, 558.8, 795, 52, 3, 670, 720, 20, 39, "M36×3"],
  [600, 609.6, 845, 54, 3, 720, 770, 24, 39, "M36×3"]
];

// JPI-7S-15-2011 クラス150（平面座）  [呼び径A, 呼び径B, ハブ先の径H(鋼管外径), 外径O, 厚さQ(遊合形以外), 平面座の径R, 中心円径C, 穴数N, 穴径d, ボルト(メートルねじ)]
const JPI_150_ROWS = [
  [15, "1/2", 21.7, 90, 9.6, 34.9, 60.3, 4, 16, "M14×2"],
  [20, "3/4", 27.2, 100, 11.2, 42.9, 69.9, 4, 16, "M14×2"],
  [25, "1", 34.0, 110, 12.7, 50.8, 79.4, 4, 16, "M14×2"],
  [32, "1-1/4", 42.7, 115, 14.3, 63.5, 88.9, 4, 16, "M14×2"],
  [40, "1-1/2", 48.6, 125, 15.9, 73.0, 98.4, 4, 16, "M14×2"],
  [50, "2", 60.5, 150, 17.5, 92.1, 120.7, 4, 19, "M16×2"],
  [65, "2-1/2", 76.3, 180, 20.7, 104.8, 139.7, 4, 19, "M16×2"],
  [80, "3", 89.1, 190, 22.3, 127.0, 152.4, 4, 19, "M16×2"],
  [90, "3-1/2", 101.6, 215, 22.3, 139.7, 177.8, 8, 19, "M16×2"],
  [100, "4", 114.3, 230, 22.3, 157.2, 190.5, 8, 19, "M16×2"],
  [125, "5", 139.8, 255, 22.3, 185.7, 215.9, 8, 22, "M20×2.5"],
  [150, "6", 165.2, 280, 23.9, 215.9, 241.3, 8, 22, "M20×2.5"],
  [200, "8", 216.3, 345, 27.0, 269.9, 298.5, 8, 22, "M20×2.5"],
  [250, "10", 267.4, 405, 28.6, 323.8, 362.0, 12, 26, "M24×3"],
  [300, "12", 318.5, 485, 30.2, 381.0, 431.8, 12, 26, "M24×3"],
  [350, "14", 355.6, 535, 33.4, 412.8, 476.3, 12, 29, "M27×3"],
  [400, "16", 406.4, 595, 35.0, 469.9, 539.8, 16, 29, "M27×3"],
  [450, "18", 457.2, 635, 38.1, 533.4, 577.9, 16, 32, "M30×3"],
  [500, "20", 508.0, 700, 41.3, 584.2, 635.0, 20, 32, "M30×3"],
  [600, "24", 609.6, 815, 46.1, 692.2, 749.3, 20, 35, "M33×3"]
];

// JPI-7S-15-2011 クラス300（平面座）  [呼び径A, 呼び径B, ハブ先の径H(鋼管外径), 外径O, 厚さQ(遊合形以外), 平面座の径R, 中心円径C, 穴数N, 穴径d, ボルト(メートルねじ)]
const JPI_300_ROWS = [
  [15, "1/2", 21.7, 95, 12.7, 34.9, 66.7, 4, 16, "M14×2"],
  [20, "3/4", 27.2, 115, 14.3, 42.9, 82.6, 4, 19, "M16×2"],
  [25, "1", 34.0, 125, 15.9, 50.8, 88.9, 4, 19, "M16×2"],
  [32, "1-1/4", 42.7, 135, 17.5, 63.5, 98.4, 4, 19, "M16×2"],
  [40, "1-1/2", 48.6, 155, 19.1, 73.0, 114.3, 4, 22, "M20×2.5"],
  [50, "2", 60.5, 165, 20.7, 92.1, 127.0, 8, 19, "M16×2"],
  [65, "2-1/2", 76.3, 190, 23.9, 104.8, 149.2, 8, 22, "M20×2.5"],
  [80, "3", 89.1, 210, 27.0, 127.0, 168.3, 8, 22, "M20×2.5"],
  [90, "3-1/2", 101.6, 230, 28.6, 139.7, 184.2, 8, 22, "M20×2.5"],
  [100, "4", 114.3, 255, 30.2, 157.2, 200.0, 8, 22, "M20×2.5"],
  [125, "5", 139.8, 280, 33.4, 185.7, 235.0, 8, 22, "M20×2.5"],
  [150, "6", 165.2, 320, 35.0, 215.9, 269.9, 12, 22, "M20×2.5"],
  [200, "8", 216.3, 380, 39.7, 269.9, 330.2, 12, 26, "M24×3"],
  [250, "10", 267.4, 445, 46.1, 323.8, 387.4, 16, 29, "M27×3"],
  [300, "12", 318.5, 520, 49.3, 381.0, 450.8, 16, 32, "M30×3"],
  [350, "14", 355.6, 585, 52.4, 412.8, 514.4, 20, 32, "M30×3"],
  [400, "16", 406.4, 650, 55.6, 469.9, 571.5, 20, 35, "M33×3"],
  [450, "18", 457.2, 710, 58.6, 533.4, 628.6, 24, 35, "M33×3"],
  [500, "20", 508.0, 775, 62.0, 584.2, 685.8, 24, 35, "M33×3"],
  [600, "24", 609.6, 915, 68.3, 692.2, 812.8, 24, 42, "M39×3"]
];

// ASME B16.5 Class 150（inch 表の値そのまま）  [NPS, ハブ先の径H, 外径O, 厚さT, RF径R, 中心円径, 穴数, 穴径, ボルト]
const ASME_150_ROWS_INCH = [
  ["1/2", 0.84, 3.50, 0.38, 1.38, 2.38, 4, 0.62, "1/2in"],
  ["3/4", 1.05, 3.88, 0.44, 1.69, 2.75, 4, 0.62, "1/2in"],
  ["1", 1.32, 4.25, 0.50, 2.00, 3.12, 4, 0.62, "1/2in"],
  ["1-1/4", 1.66, 4.62, 0.56, 2.50, 3.50, 4, 0.62, "1/2in"],
  ["1-1/2", 1.90, 5.00, 0.62, 2.88, 3.88, 4, 0.62, "1/2in"],
  ["2", 2.38, 6.00, 0.69, 3.62, 4.75, 4, 0.75, "5/8in"],
  ["2-1/2", 2.88, 7.00, 0.81, 4.12, 5.50, 4, 0.75, "5/8in"],
  ["3", 3.50, 7.50, 0.88, 5.00, 6.00, 4, 0.75, "5/8in"],
  ["3-1/2", 4.00, 8.50, 0.88, 5.50, 7.00, 8, 0.75, "5/8in"],
  ["4", 4.50, 9.00, 0.88, 6.19, 7.50, 8, 0.75, "5/8in"],
  ["5", 5.56, 10.00, 0.88, 7.31, 8.50, 8, 0.88, "3/4in"],
  ["6", 6.63, 11.00, 0.94, 8.50, 9.50, 8, 0.88, "3/4in"],
  ["8", 8.63, 13.50, 1.06, 10.62, 11.75, 8, 0.88, "3/4in"],
  ["10", 10.75, 16.00, 1.12, 12.75, 14.25, 12, 1.00, "7/8in"],
  ["12", 12.75, 19.00, 1.19, 15.00, 17.00, 12, 1.00, "7/8in"],
  ["14", 14.00, 21.00, 1.31, 16.25, 18.75, 12, 1.12, "1in"],
  ["16", 16.00, 23.50, 1.38, 18.50, 21.25, 16, 1.12, "1in"],
  ["18", 18.00, 25.00, 1.50, 21.00, 22.75, 16, 1.25, "1-1/8in"],
  ["20", 20.00, 27.50, 1.62, 23.00, 25.00, 20, 1.25, "1-1/8in"],
  ["24", 24.00, 32.00, 1.81, 27.25, 29.50, 20, 1.38, "1-1/4in"]
];

// ASME B16.5 Class 300（inch 表の値そのまま）  [NPS, ハブ先の径H, 外径O, 厚さT, RF径R, 中心円径, 穴数, 穴径, ボルト]
const ASME_300_ROWS_INCH = [
  ["1/2", 0.84, 3.75, 0.50, 1.38, 2.62, 4, 0.63, "1/2in"],
  ["3/4", 1.05, 4.62, 0.56, 1.69, 3.25, 4, 0.75, "5/8in"],
  ["1", 1.32, 4.88, 0.62, 2.00, 3.50, 4, 0.75, "5/8in"],
  ["1-1/4", 1.66, 5.25, 0.69, 2.50, 3.88, 4, 0.75, "5/8in"],
  ["1-1/2", 1.90, 6.12, 0.75, 2.88, 4.50, 4, 0.88, "3/4in"],
  ["2", 2.38, 6.50, 0.81, 3.62, 5.00, 8, 0.75, "5/8in"],
  ["2-1/2", 2.88, 7.50, 0.94, 4.12, 5.88, 8, 0.88, "3/4in"],
  ["3", 3.50, 8.25, 1.06, 5.00, 6.62, 8, 0.88, "3/4in"],
  ["3-1/2", 4.00, 9.00, 1.12, 5.50, 7.25, 8, 0.88, "3/4in"],
  ["4", 4.50, 10.00, 1.19, 6.19, 7.88, 8, 0.88, "3/4in"],
  ["5", 5.56, 11.00, 1.31, 7.31, 9.25, 8, 0.88, "3/4in"],
  ["6", 6.63, 12.50, 1.38, 8.50, 10.62, 12, 0.88, "3/4in"],
  ["8", 8.63, 15.00, 1.56, 10.62, 13.00, 12, 1.00, "7/8in"],
  ["10", 10.75, 17.50, 1.81, 12.75, 15.25, 16, 1.12, "1in"],
  ["12", 12.75, 20.50, 1.94, 15.00, 17.75, 16, 1.25, "1-1/8in"],
  ["14", 14.00, 23.00, 2.06, 16.25, 20.25, 20, 1.25, "1-1/8in"],
  ["16", 16.00, 25.50, 2.19, 18.50, 22.50, 20, 1.38, "1-1/4in"],
  ["18", 18.00, 28.00, 2.31, 21.00, 24.75, 24, 1.38, "1-1/4in"],
  ["20", 20.00, 30.50, 2.44, 23.00, 27.00, 24, 1.38, "1-1/4in"],
  ["24", 24.00, 36.00, 2.69, 27.25, 32.00, 24, 1.63, "1-1/2in"]
];

// JIS B 2220 呼び圧力 5K 閉止フランジの厚さ  {呼び径A: 厚さ}（wermac.org JIS 5K 表の T1 列。同表の他の列は 24 サイズすべてニチアスの表と一致）
const JIS_5K_BLIND_T = { 10: 9, 15: 9, 20: 10, 25: 10, 32: 12, 40: 12, 50: 14, 65: 14, 80: 14, 90: 14, 100: 16, 125: 16, 150: 18, 175: 18, 200: 20, 225: 20, 250: 22, 300: 22, 350: 24, 400: 24, 450: 24, 500: 24, 550: 26, 600: 26 };

// JIS 10K: wermac.org の表はニチアスの表と 17 か所で一致しないため、閉止フランジ厚さ T1 は採用しない（未登録）

// JIS B 2220 呼び圧力 16K 閉止フランジの厚さ  {呼び径A: 厚さ}（wermac.org JIS 16K 表の T1 列。同表の他の列は 22 サイズすべてニチアスの表と一致）
const JIS_16K_BLIND_T = { 10: 12, 15: 12, 20: 14, 25: 14, 32: 16, 40: 16, 50: 16, 65: 18, 80: 20, 90: 20, 100: 22, 125: 22, 150: 24, 200: 26, 250: 28, 300: 30, 350: 34, 400: 38, 450: 40, 500: 42, 550: 44, 600: 46 };

// JIS B 2220 呼び圧力 20K 閉止フランジの厚さ  {呼び径A: 厚さ}（wermac.org JIS 20K 表の T1 列。同表の他の列は 22 サイズすべてニチアスの表と一致）
const JIS_20K_BLIND_T = { 10: 14, 15: 14, 20: 16, 25: 16, 32: 18, 40: 18, 50: 18, 65: 20, 80: 22, 90: 24, 100: 24, 125: 26, 150: 28, 200: 30, 250: 34, 300: 36, 350: 40, 400: 46, 450: 48, 500: 50, 550: 52, 600: 56 };

const JIS_BLIND_T = { "5K": JIS_5K_BLIND_T, "16K": JIS_16K_BLIND_T, "20K": JIS_20K_BLIND_T };

const inchToMm = (v) => Math.round(v * 254) / 10;

function buildInitialFlangeMaster() {
  const out = [];
  // JIS B 2220: 全面座(FF) と 大平面座(RF) の両方を登録。厚さ t は座の高さ f を含む。
  for (const [rating, rows] of [["5K", JIS_5K_ROWS], ["10K", JIS_10K_ROWS], ["16K", JIS_16K_ROWS], ["20K", JIS_20K_ROWS]]) {
    for (const [a, pipeOD, D, t, f, g, C, n, h, bolt] of rows) {
      const tb = JIS_BLIND_T[rating]?.[a] ?? null; // 閉止フランジの厚さ（資料の無い呼び圧力・呼び径は未登録）
      const tbSrc = tb ? SRC_BLIND[`JIS_${rating}`] : "";
      out.push(mkRec("JIS", "JIS B 2220", "2012", rating, `${a}A`, "FF", pipeOD, D, C, n, h, bolt, t, 0, 0, false, SRC_JIS[rating], tb, tbSrc));
      out.push(mkRec("JIS", "JIS B 2220", "2012", rating, `${a}A`, "RF", pipeOD, D, C, n, h, bolt, t, g, f, true, SRC_JIS[rating], tb, tbSrc));
    }
  }
  // JPI-7S-15: 平面座(RF)。出典の表が A 呼称・B 呼称を併記しているので両方の呼称で登録（寸法は同じ行）。
  for (const [cls, rows] of [["150", JPI_150_ROWS], ["300", JPI_300_ROWS]]) {
    for (const [a, b, H, O, Q, R, C, N, d, bolt] of rows) {
      for (const size of [`${a}A`, `${b}B`]) {
        out.push(mkRec("JPI", "JPI-7S-15", "2011", `${cls}#`, size, "RF", H, O, C, N, d, bolt, Q, R, 2, false, SRC_JPI[cls], Q, SRC_BLIND.JPI));
      }
    }
  }
  // ASME B16.5: 平面座(RF)。inch 表の値を mm に換算（×25.4、0.1mm 丸め）。
  for (const [cls, rows] of [["150", ASME_150_ROWS_INCH], ["300", ASME_300_ROWS_INCH]]) {
    for (const [nps, H, O, T, R, C, n, hole, bolt] of rows) {
      out.push(mkRec("ASME", "ASME B16.5", "版の記載なし", `${cls}#`, `${nps}B`, "RF", inchToMm(H), inchToMm(O), inchToMm(C), n, inchToMm(hole), bolt, inchToMm(T), inchToMm(R), 1.6, false, SRC_ASME[cls], inchToMm(T), SRC_BLIND.ASME));
    }
  }
  return out;
}

// 初期同梱マスター（出典照合済みデータのみ）
export const INITIAL_FLANGE_MASTER = buildInitialFlangeMaster();

/**
 * 呼び径の表記ゆれを吸収する（書式だけを揃える。数値の読み替え・近似は行わない）。
 *   "100 A" → "100A" / "1 1/2B"・"1.1/2B"・"1･1/2 B" → "1-1/2B" / 全角英数字 → 半角
 */
export function normalizeNominalSize(v) {
  let t = String(v ?? "").trim().toUpperCase();
  t = t.replace(/[０-９Ａ-Ｚ／．－]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  t = t.replace(/[‐‑–—―ー−]/g, "-").replace(/[･・]/g, " ");
  t = t.replace(/\s+/g, " ");
  let m = t.match(/^(\d+)[ .\-]+(\d+)\/(\d+) ?B$/);
  if (m) return `${m[1]}-${m[2]}/${m[3]}B`;
  m = t.match(/^(\d+(?:\/\d+)?) ?([AB])$/);
  if (m) return `${m[1]}${m[2]}`;
  return t;
}

/**
 * 呼び圧力・クラスの表記ゆれを吸収する（書式だけ）。
 *   "10 K" → "10K" / "150LB"・"150 #"・"CLASS 150"・"CL.150" → "150#"
 */
export function normalizeRating(v) {
  let t = String(v ?? "").trim().toUpperCase();
  t = t.replace(/[０-９Ａ-Ｚ＃．]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/\s+/g, " ");
  let m = t.match(/^(\d+) ?K$/);
  if (m) return `${m[1]}K`;
  m = t.match(/^(\d+) ?(?:#|LBS?)$/) || t.match(/^(?:CLASS|CL\.?) ?(\d+)$/);
  if (m) return `${m[1]}#`;
  return t;
}

/**
 * 厳格照合: standard / rating / nominalSize / facing が完全一致するレコードのみ返す
 */
export function findFlangeSpec(master, { standard, rating, nominalSize, facing }) {
  const norm = (s) => String(s ?? "").trim().toUpperCase();
  const s = norm(standard);
  const r = normalizeRating(rating);
  const n = normalizeNominalSize(nominalSize);
  const f = norm(facing);
  return (
    master.find(
      (m) =>
        norm(m.standard) === s &&
        normalizeRating(m.rating) === r &&
        normalizeNominalSize(m.nominalSize) === n &&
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
  const sizeB = upper.match(/(\d+[ .\-]+\d+\/\d+|\d+(?:\/\d+)?)\s*B\b/);
  if (sizeA) nominalSize = `${sizeA[1]}A`;
  else if (sizeB) nominalSize = normalizeNominalSize(`${sizeB[1]}B`);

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
  "thicknessIncludesRf",
  "sourceRef",
  "blindThickness",
  "blindSourceRef",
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
 * - 閉止フランジの厚さ (blindThickness) は任意。空欄は「未登録」（null）で、近い値では補わない。
 *   意味は thickness と同じ（thicknessIncludesRf=TRUE なら座の高さを含む）。出典 (blindSourceRef) が空欄なら sourceRef と同じ出典とみなす
 * 戻り値: { ok: true, record } または { ok: false, error }
 */
export function normalizeFlangeMasterRecord(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "レコードがオブジェクトではありません" };
  const s = (v) => String(v ?? "").trim();
  // 数は「ふつうの 10 進数」だけを受け付ける（Infinity・1e999・0x.. ・配列・真偽値を数として読まない）
  const n = (v) => {
    if (typeof v === "number") return Number.isFinite(v) ? v : NaN;
    if (typeof v !== "string") return NaN;
    const t = v.trim();
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) return NaN;
    return Number(t);
  };
  const MAX_MM = 100000; // フランジの寸法としてあり得ない大きさを弾く（100 m）
  const standard = s(raw.standard).toUpperCase();
  const rating = normalizeRating(raw.rating);
  const nominalSize = normalizeNominalSize(raw.nominalSize);
  const facing = s(raw.facing).toUpperCase();
  if (!standard || !rating || !nominalSize || !facing) {
    return { ok: false, error: "standard / rating / nominalSize / facing のいずれかが空欄です" };
  }
  const od = n(raw.od), pcd = n(raw.pcd), boltCount = n(raw.boltCount), boltHoleDia = n(raw.boltHoleDia), thickness = n(raw.thickness);
  const bad = [];
  if (!(od > 0)) bad.push("od");
  if (!(pcd > 0)) bad.push("pcd");
  if (!(boltCount >= 4) || !Number.isInteger(boltCount) || boltCount > 200) bad.push("boltCount");
  if (!(boltHoleDia > 0)) bad.push("boltHoleDia");
  if (!(thickness > 0)) bad.push("thickness");
  if (bad.length > 0) return { ok: false, error: `必須寸法が空欄または不正です (${bad.join(", ")})` };
  if ([od, pcd, boltHoleDia, thickness].some((x) => x > MAX_MM)) return { ok: false, error: `寸法が大きすぎます（${MAX_MM} mm を超える値があります）` };
  if (!(pcd < od)) return { ok: false, error: `pcd (${pcd}) が od (${od}) 以上です` };
  if (!(pcd + boltHoleDia < od)) return { ok: false, error: `ボルト穴が外径からはみ出します (pcd ${pcd} + boltHoleDia ${boltHoleDia} が od ${od} 以上)` };
  const opt = (v) => { const x = n(v); return Number.isFinite(x) && x > 0 ? x : 0; };
  const pipeOD = opt(raw.pipeOD);
  if (pipeOD > 0 && !(pipeOD < pcd)) return { ok: false, error: `pipeOD (${pipeOD}) が pcd (${pcd}) 以上です` };
  // 厚さが平面座(RF)の高さを含むか（JIS は含む）。空欄は「含まない」＝従来どおり座を厚さの上に足す
  const tirText = typeof raw.thicknessIncludesRf === "boolean" ? (raw.thicknessIncludesRf ? "TRUE" : "FALSE") : s(raw.thicknessIncludesRf).toUpperCase();
  // TRUE / FALSE として読める書き方だけを受け付ける（「はい」「○」などを黙って FALSE にしない）
  const tirKnown = ["TRUE", "1", "YES", "FALSE", "0", "NO"].includes(tirText);
  const tirRaw = ["TRUE", "1", "YES"].includes(tirText);
  const thicknessIncludesRf = facing !== "FF" && tirRaw;
  if (thicknessIncludesRf && !(opt(raw.rfHeight) < thickness)) return { ok: false, error: `rfHeight (${opt(raw.rfHeight)}) が thickness (${thickness}) 以上です（thicknessIncludesRf=TRUE）` };
  const sourceRef = s(raw.sourceRef);
  const btRaw = raw.blindThickness;
  const btBlank = btRaw === null || btRaw === undefined || s(btRaw) === "";
  const blindThickness = btBlank ? null : n(btRaw);
  if (!btBlank && !(blindThickness > 0)) return { ok: false, error: `blindThickness (${s(btRaw)}) が正の数ではありません（未登録なら空欄にする）` };
  if (blindThickness !== null && thicknessIncludesRf && !(opt(raw.rfHeight) < blindThickness)) return { ok: false, error: `rfHeight (${opt(raw.rfHeight)}) が blindThickness (${blindThickness}) 以上です（thicknessIncludesRf=TRUE）` };
  const blindSourceRef = blindThickness === null ? "" : (s(raw.blindSourceRef) || sourceRef);
  // 【安全】「確認済 (VERIFIED)」として使えるのは、3D を作るのに必要な寸法がすべて書かれ、出典があるレコードだけ。
  //   足りない寸法をツール側で作らない（管の外径を外径の比で決める・座を省く、などをしない）。
  const missing = [];
  if (sourceRef === "") missing.push("出典 (sourceRef) が空欄");
  if (!(pipeOD > 0)) missing.push("管の外径 (pipeOD) が空欄");
  if (facing !== "FF" && facing !== "RF") missing.push(`座面 "${facing}" はこのツールでは作れません（FF / RF のみ）`);
  if (facing !== "FF") {
    if (!(opt(raw.rfDia) > 0) || !(opt(raw.rfHeight) > 0)) missing.push("座の径・高さ (rfDia / rfHeight) が空欄");
    if (tirText === "") missing.push("厚さが座の高さを含むか (thicknessIncludesRf) が空欄");
    else if (!tirKnown) missing.push(`thicknessIncludesRf "${s(raw.thicknessIncludesRf).slice(0, 20)}" が TRUE / FALSE として読めません`);
    if (opt(raw.rfDia) > 0 && (!(opt(raw.rfDia) <= od) || (pipeOD > 0 && !(opt(raw.rfDia) > pipeOD)))) missing.push(`座の径 (rfDia ${opt(raw.rfDia)}) が、管の外径 ${pipeOD} より大きく外径 ${od} 以下の範囲にありません`);
  }
  const declaredVerified = s(raw.verifiedStatus).toUpperCase() === "VERIFIED";
  const verifiedStatus = declaredVerified && missing.length === 0 ? "VERIFIED" : "UNVERIFIED";
  const unverifiedReason = verifiedStatus === "VERIFIED" ? "" : (declaredVerified ? missing.join(" / ") : "verifiedStatus 列が VERIFIED ではありません");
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
      thicknessIncludesRf,
      sourceRef,
      blindThickness,
      blindSourceRef,
      verifiedStatus,
      ...(unverifiedReason ? { unverifiedReason } : {})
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
