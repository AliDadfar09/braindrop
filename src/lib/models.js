// braindrop · model/dataset provenance scan — regex over source files + a known-license table. Zero deps.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const SCAN_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".md", ".json", ".toml", ".yaml", ".yml"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", "__pycache__", "target", ".next", "test-results", "vendor-openhop-windows"]);

export const MODEL_FAMILIES = [
  { id: "claude", re: /\bclaude-(?:opus|sonnet|haiku)[a-z0-9.\-]*/i, family: "Claude (Anthropic)", license: "Anthropic Commercial Terms of Use", note: "commercial usage terms apply to outputs — check current ToU" },
  { id: "gpt", re: /\bgpt-[2345][a-z0-9.\-]*/i, family: "GPT (OpenAI)", license: "OpenAI Terms of Use / API Terms", note: "output ownership + usage terms per tier" },
  { id: "gemini", re: /\bgemini-(?:1|2)[a-z0-9.\-]*/i, family: "Gemini (Google)", license: "Google Gemini Terms of Service", note: "check API vs consumer terms" },
  { id: "llama", re: /(?:meta[- ])?llama[ -]?[234][a-z0-9.\-]*|meta-llama\/[A-Za-z0-9._\-]+/i, family: "Llama (Meta)", license: "Llama Community License / Meta Developer Terms", note: "community-license commercial terms + acceptable use — verify current text" },
  { id: "mistral", re: /\bmistral[- ](?:[a-z0-9.\-]+)\b/i, family: "Mistral", license: "varies per model (Apache-2.0 / research / commercial)", note: "some tiers carry revenue caps — read the specific model's license" },
  { id: "deepseek", re: /\bdeepseek[- ]?[a-z0-9.\-]*/i, family: "DeepSeek", license: "MIT (most open-weight releases) — verify per model", note: "" },
  { id: "qwen", re: /\bqwen[0-9a-z.\-]*\b/i, family: "Qwen (Alibaba)", license: "Apache-2.0 / custom license on larger models", note: "verify the specific checkpoint" },
];

const HF_DATASET_RE = /\b(?:datasets\/|load_dataset\(\s*["'])([A-Za-z0-9_.\-]+\/[A-Za-z0-9_.\-]+)/g;

// Pure core: text → hits. families carry up to 12 ids each (regexes are global-state safe via fresh construction).
export function scanTextForModels(text) {
  const families = [];
  for (const f of MODEL_FAMILIES) {
    const re = new RegExp(f.re.source, "gi");
    const ids = new Set();
    let m;
    while ((m = re.exec(String(text))) !== null && ids.size < 12) ids.add(m[0].toLowerCase());
    if (ids.size) families.push({ id: f.id, family: f.family, license: f.license, note: f.note, ids: [...ids] });
  }
  const dre = new RegExp(HF_DATASET_RE.source, "g");
  const datasets = new Set();
  let dm;
  while ((dm = dre.exec(String(text))) !== null && datasets.size < 12) datasets.add(dm[1]);
  return { families, datasets: [...datasets] };
}

export function scanModelRefs(root, { maxFiles = 600, maxBytes = 400_000 } = {}) {
  let seen = 0;
  const merged = new Map(); // family id → aggregated hit
  const datasetSet = new Set();
  (function walk(dir, depth) {
    if (depth > 3 || seen >= maxFiles) return;
    let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (seen >= maxFiles) return;
      const p = join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, depth + 1); continue; }
      if (!SCAN_EXT.has(extname(e.name).toLowerCase())) continue;
      let text; try { if (statSync(p).size > maxBytes) continue; text = readFileSync(p, "utf8"); } catch { continue; }
      if (text.includes("\0")) continue; // binary-ish guard
      seen++;
      const hits = scanTextForModels(text);
      for (const fam of hits.families) {
        if (!merged.has(fam.id)) merged.set(fam.id, { ...fam, ids: new Set() });
        for (const id of fam.ids) merged.get(fam.id).ids.add(id);
      }
      for (const d of hits.datasets) datasetSet.add(d);
    }
  })(root, 0);
  return { families: [...merged.values()].map((f) => ({ ...f, ids: [...f.ids] })), datasets: [...datasetSet], filesScanned: seen };
}
