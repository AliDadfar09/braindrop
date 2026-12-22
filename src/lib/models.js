// braindrop · model/dataset provenance scan — regex over source files + a known-license table. Zero deps.
import { inventory } from "./inventory.js";
import { flagAIera } from "./licenses.js";
import { basename, extname } from "node:path";

const SCAN_EXT = new Set([
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".jsx",
  ".py",
  ".md",
  ".json",
  ".toml",
  ".yaml",
  ".yml",
]);
export const MODEL_FAMILIES = [
  {
    id: "claude",
    re: /\bclaude-(?:opus|sonnet|haiku)[a-z0-9.\-]*/i,
    family: "Claude (Anthropic)",
    license: "Anthropic Commercial Terms of Use",
    note: "commercial usage terms apply to outputs — check current ToU",
  },
  {
    id: "gpt",
    re: /\bgpt-[2345][a-z0-9.\-]*/i,
    family: "GPT (OpenAI)",
    license: "OpenAI Terms of Use / API Terms",
    note: "output ownership + usage terms per tier",
  },
  {
    id: "gemini",
    re: /\bgemini-(?:1|2)[a-z0-9.\-]*/i,
    family: "Gemini (Google)",
    license: "Google Gemini Terms of Service",
    note: "check API vs consumer terms",
  },
  {
    id: "llama",
    re: /(?:meta[- ])?llama[ -]?[234][a-z0-9.\-]*|meta-llama\/[A-Za-z0-9._\-]+/i,
    family: "Llama (Meta)",
    license: "Llama Community License / Meta Developer Terms",
    note: "community-license commercial terms + acceptable use — verify current text",
  },
  {
    id: "mistral",
    re: /\bmistral[- ](?:[a-z0-9.\-]+)\b/i,
    family: "Mistral",
    license: "varies per model (Apache-2.0 / research / commercial)",
    note: "some tiers carry revenue caps — read the specific model's license",
  },
  {
    id: "deepseek",
    re: /\bdeepseek[- ]?[a-z0-9.\-]*/i,
    family: "DeepSeek",
    license: "MIT (most open-weight releases) — verify per model",
    note: "",
  },
  {
    id: "qwen",
    re: /\bqwen[0-9a-z.\-]*\b/i,
    family: "Qwen (Alibaba)",
    license: "Apache-2.0 / custom license on larger models",
    note: "verify the specific checkpoint",
  },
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

const cached = new WeakMap();
function modelMatches(file) {
  if (cached.has(file)) return cached.get(file);
  const hits = [];
  file.text.split(/\r?\n/).forEach((line, idx) => {
    // Literal model assignments and loader calls are stronger signals than prose.
    if (
      !/claude|gpt-|gemini-|llama|mistral|deepseek|qwen|datasets\/|load_dataset|from_pretrained|huggingface\.co|model|repo_id/i.test(
        line,
      )
    )
      return;
    const { families, datasets } = scanTextForModels(line);
    const code = ["runtime", "config"].includes(file.scope) && !/^\s*(?:\/\/|#|\*)/.test(line);
    const use =
      code &&
      /(?:\b(?:[\w-]*model[\w-]*|checkpoint|repo_id|load_dataset|from_pretrained)\b["']?\s*[:=(]|\b(?:ollama run|--model)\s|["'](?:claude-|gpt-|meta-llama\/|llama-|qwen\d|gemini-|deepseek-|mistral-(?!style)))/i.test(
        line,
      );
    const location = { path: file.path, line: idx + 1, scope: file.scope, confidence: use ? "high" : "mention" };
    // Only explicit loader calls and Hugging Face URLs establish a repository ID.
    // Preserve spelling for network lookups. Never infer a publisher from a family.
    const exact = new Map();
    for (const match of line.matchAll(
      /(?:from_pretrained\s*\(\s*["']|["\x27](?=meta-llama\/)|huggingface\.co\/(?:models\/)?(?!datasets\/|spaces\/))([\w.-]+\/[\w.-]+)(?=["'/\s?#]|$)/gi,
    )) {
      const id = match[1];
      exact.set(id, {
        ...location,
        kind: "model",
        id,
        exact: true,
        confidence: code && (use || /from_pretrained|model|repo_id/.test(line)) ? "high" : "mention",
      });
    }
    for (const family of families)
      for (const id of family.ids) {
        const full = [...exact.values()].find((h) => h.id.toLowerCase().includes(id));
        if (full) full.family = family.family;
        else
          hits.push({
            ...location,
            kind: "model",
            family: family.family,
            id,
            confidence: id.includes("/") ? "mention" : location.confidence,
          });
      }
    hits.push(...exact.values());
    for (const id of datasets) hits.push({ ...location, kind: "dataset", id });
  });
  cached.set(file, hits);
  return hits;
}

export function scanModelRefs(root, options = {}) {
  const files = options.files || inventory(root, options).files;
  const sources = files.filter(
    (f) =>
      SCAN_EXT.has(extname(f.path).toLowerCase()) &&
      !/(?:^|\/)(?:package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml)$/.test(f.path),
  );
  const references = sources.flatMap(modelMatches);
  const active = references.filter((r) => r.confidence === "high");
  const families = MODEL_FAMILIES.flatMap(({ re, ...f }) => {
    const ids = [...new Set(active.filter((r) => r.family === f.family).map((r) => r.id))];
    return ids.length ? [{ ...f, ids }] : [];
  });
  const datasets = [...new Set(active.filter((r) => r.kind === "dataset").map((r) => r.id))];
  const licenseEvidence = [];
  for (const f of files) {
    if (
      !/^(?:LICEN[CS]E|COPYING|MODEL[_-]?CARD|DATASET[_-]?CARD)(?:[.-]|$)/i.test(basename(f.path)) &&
      !(/README\.md$/i.test(f.path) && /^---\s*\n[\s\S]{0,2000}^license:/m.test(f.text))
    )
      continue;
    const license = /^license:\s*([a-z0-9+._-]{1,90})\s*$/im.exec(f.text)?.[1] || null;
    const flags = flagAIera(f.text).map((flag) => ({
      ...flag,
      line:
        f.text.split(/\r?\n/).findIndex((line) => flagAIera(line).some((x) => x.code === flag.code)) + 1 || null,
    }));
    licenseEvidence.push({ path: f.path, scope: f.scope, license, flags });
  }
  return { families, datasets, filesScanned: sources.length, references, licenseEvidence };
}
