// report_exporter.js — V8: 監査JSON/CSV/HTML・プロジェクト保存・抽出テーブル出力

export function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escCsv(v) {
  const s = String(v ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n") || s.includes("\r")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportAuditJson(data, userState, consistencyResult) {
  const payload = {
    meta: data.meta,
    sourceFile: data.sourceFile,
    encoding: data.encoding,
    unitFromDxf: data.unit,
    views: userState.views,
    multiViewConsistency: consistencyResult || null,
    extractedTables: userState.extractedTables || {},
    interfacePoints: userState.interfacePoints || [],
    sections: data.sections,
    unknownSections: data.unknownSections,
    reconciliation: data.reconciliation,
    layers: data.layers,
    colors: data.colors,
    linetypes: data.linetypes,
    blocksSummary: data.blocksSummary,
    issues: data.issues,
    features: userState.features,
    entitySummary: {
      rawEntityCount: data.rawEntityCount,
      expandedInsertEntityCount: data.expandedInsertEntityCount,
      renderSummary: userState.renderSummary
    }
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const base = (data.sourceFile.name || "dxf").replace(/\.[^.]+$/, "");
  triggerDownload(blob, `${base}_audit_report_v8.json`);
}

export function exportEntitiesCsv(data) {
  const headers = [
    "entityId",
    "handleMissing",
    "rawType",
    "layer",
    "effectiveColor",
    "effectiveLinetype",
    "blockPath",
    "parseStatus",
    "renderStatus",
    "textOrDim",
    "lineStart"
  ];
  const rows = [headers.join(",")];
  for (const ent of data.entities) {
    let txt = "";
    if (ent.text) txt = ent.text.value;
    else if (ent.dimension) txt = `${ent.dimension.overrideText} (meas=${ent.dimension.actualMeasurement ?? "不明"})`;
    else if (ent.insertInfo) txt = `BLOCK:${ent.insertInfo.blockName}`;

    rows.push([
      ent.entityId,
      ent.handleMissing ? "true" : "false",
      ent.rawType,
      ent.layer,
      ent.effectiveColor ?? "",
      ent.effectiveLinetype ?? "",
      (ent.blockPath || []).join(" > "),
      ent.parseStatus,
      ent.renderStatus,
      txt,
      ent.lineStart ?? ""
    ].map(escCsv).join(","));
  }
  const blob = new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const base = (data.sourceFile.name || "dxf").replace(/\.[^.]+$/, "");
  triggerDownload(blob, `${base}_entities.csv`);
}

export function exportTableCsv(tableObj, dxfName) {
  if (!tableObj || !Array.isArray(tableObj.rows)) return;
  const maxCols = tableObj.rows.reduce((m, r) => Math.max(m, r.cells.length), 0);
  const header = ["rowIndex", "yCoord"];
  for (let i = 1; i <= maxCols; i++) header.push(`col_${i}`);

  const lines = [header.join(",")];
  for (const r of tableObj.rows) {
    const vals = [r.rowIndex, r.y];
    for (let i = 0; i < maxCols; i++) {
      vals.push(r.cells[i] ? r.cells[i].text : "");
    }
    lines.push(vals.map(escCsv).join(","));
  }
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const base = (dxfName || "dxf").replace(/\.[^.]+$/, "");
  const safeView = (tableObj.viewName || "table").replace(/[\\/:*?"<>|]/g, "_");
  triggerDownload(blob, `${base}_${safeView}_table.csv`);
}

export function exportTableJson(tableObj, dxfName) {
  if (!tableObj) return;
  const blob = new Blob([JSON.stringify(tableObj, null, 2)], { type: "application/json;charset=utf-8" });
  const base = (dxfName || "dxf").replace(/\.[^.]+$/, "");
  const safeView = (tableObj.viewName || "table").replace(/[\\/:*?"<>|]/g, "_");
  triggerDownload(blob, `${base}_${safeView}_table.json`);
}

export function exportAuditHtml(data, userState, stepGate, consistencyResult) {
  const recRows = data.reconciliation.map((r) => `
    <tr>
      <td>${escapeHtml(r.type)}</td>
      <td style="text-align:right">${r.rawCount}</td>
      <td style="text-align:right">${r.parserCount === null ? "N/A" : r.parserCount}</td>
      <td>${escapeHtml(r.status)}</td>
      <td>${escapeHtml(r.note)}</td>
    </tr>
  `).join("");

  const viewRows = (userState.views || []).map((v, idx) => `
    <tr>
      <td>${idx + 1}</td>
      <td>${escapeHtml(v.name)}</td>
      <td>${escapeHtml(v.role)}</td>
      <td>${escapeHtml(v.unit || "未確定")}</td>
      <td>${v.scale ?? "未確定"}</td>
      <td>${escapeHtml(v.xyCheck?.message || "未検証")}</td>
    </tr>
  `).join("");

  const consRows = (consistencyResult?.results || []).map((r) => `
    <tr>
      <td>${escapeHtml(r.label)}</td>
      <td style="text-align:right">${r.val1 === null ? "-" : r.val1.toFixed(2)}</td>
      <td style="text-align:right">${r.val2 === null ? "-" : r.val2.toFixed(2)}</td>
      <td style="text-align:right">${r.diffMm === null ? "-" : r.diffMm.toFixed(2)}</td>
      <td>${escapeHtml(r.status)}</td>
    </tr>
  `).join("");

  const html = `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8" />
  <title>DXF→STEP 監査レポート (V8) - ${escapeHtml(data.sourceFile.name)}</title>
  <style>
    body { font-family: "Meiryo", sans-serif; margin: 24px; color: #222; font-size: 13px; }
    h1 { font-size: 18px; border-bottom: 2px solid #2b7de9; padding-bottom: 6px; }
    h2 { font-size: 15px; margin-top: 22px; color: #1a4f96; }
    table { border-collapse: collapse; width: 100%; margin-top: 8px; }
    th, td { border: 1px solid #ccc; padding: 6px 8px; text-align: left; }
    th { background: #f0f4f8; }
    .meta-grid { display: grid; grid-template-columns: 180px 1fr; gap: 4px 12px; background: #fafafa; padding: 12px; border: 1px solid #ddd; }
    .ok { color: #15803d; font-weight: bold; }
    .warn { color: #b45309; font-weight: bold; }
  </style>
</head>
<body>
  <h1>DXF → 3D STEP 監査・投影図認識レポート（V8）</h1>
  <div class="meta-grid">
    <div><strong>対象ファイル名</strong></div><div>${escapeHtml(data.sourceFile.name)}</div>
    <div><strong>サイズ / SHA-256</strong></div><div>${data.sourceFile.size.toLocaleString()} bytes / <code>${escapeHtml(data.sourceFile.sha256)}</code></div>
    <div><strong>DXFバージョン / 文字コード</strong></div><div>${escapeHtml(data.sourceFile.acadVer)} / ${escapeHtml(data.encoding.used)}</div>
    <div><strong>DXF単位 ($INSUNITS)</strong></div><div>${escapeHtml(data.unit.label)}</div>
    <div><strong>アプリ版 / 解析エンジン</strong></div><div>${escapeHtml(data.meta.appVersion)} / ${escapeHtml(data.meta.engine)}</div>
    <div><strong>STEP出力ゲート判定</strong></div><div class="${stepGate.allowed ? "ok" : "warn"}">${escapeHtml(stepGate.reason)}</div>
  </div>

  <h2>1. 原始レコード vs パーサー件数照合</h2>
  <table>
    <thead><tr><th>要素種別</th><th>原始走査件数</th><th>dxf-parser件数</th><th>照合状態</th><th>備考</th></tr></thead>
    <tbody>${recRows}</tbody>
  </table>

  <h2>2. 投影図ビュー領域・X/Yスケール検証</h2>
  <table>
    <thead><tr><th>#</th><th>ビュー名</th><th>役割</th><th>単位</th><th>縮尺 k</th><th>X/Y等倍検証</th></tr></thead>
    <tbody>${viewRows || '<tr><td colspan="6">ビュー未登録</td></tr>'}</tbody>
  </table>

  <h2>3. 3ビュー間 外形寸法整合チェック (mm)</h2>
  <table>
    <thead><tr><th>比較軸</th><th>ビュー1 (mm)</th><th>ビュー2 (mm)</th><th>差異 Δ (mm)</th><th>判定</th></tr></thead>
    <tbody>${consRows || '<tr><td colspan="5">未実施</td></tr>'}</tbody>
  </table>
</body>
</html>`;

  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const base = (data.sourceFile.name || "dxf").replace(/\.[^.]+$/, "");
  triggerDownload(blob, `${base}_audit_report_v8.html`);
}

export function exportProjectJson(data, userState, extra = null) {
  const payload = {
    schema: "dxf-step-step3_1-project/v1",
    exportedAt: new Date().toISOString(),
    sourceFile: data
      ? { name: data.sourceFile.name, sha256: data.sourceFile.sha256, acadVer: data.sourceFile.acadVer }
      : null,
    views: userState.views,
    extractedTables: userState.extractedTables || {},
    interfacePoints: userState.interfacePoints || [],
    v8Recipe: userState.v8Recipe || null,
    features: userState.features,
    ...(extra && typeof extra === "object" ? extra : {})
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
  const base = (data?.sourceFile?.name || "project").replace(/\.[^.]+$/, "");
  triggerDownload(blob, `${base}_v8_project.json`);
}
