// 同梱の規格マスターを JSON で書き出す（照合シート作成用）。使い方: node dump_master.mjs > ../out/master.json
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url));
const { INITIAL_FLANGE_MASTER } = await import(path.join(HERE, "..", "..", "dxf_step_v8", "flange_standards.js"));
process.stdout.write(JSON.stringify(INITIAL_FLANGE_MASTER));
