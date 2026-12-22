// braindrop · environment variable inventory — what code references vs what .env* files provide. Zero deps.
import { readFileSync, lstatSync } from "node:fs";
import { inventory, regular } from "./inventory.js";
import { join, extname } from "node:path";

const CODE_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py"]);
const JS_RE =
  /(?:process|import\.meta)\.env(?:\.([A-Z][A-Z0-9_]{1,63})|\[\s*["']([A-Z][A-Z0-9_]{1,63})["']\s*\])/g;
const PY_RE = /(?:os\.environ(?:\[|\.get\()|(?:^|[^.\w])(?:os\.)?getenv\(\s*)["']?([A-Z][A-Z0-9_]{1,63})/gm;

// Pure: text → referenced var names (both JS and Python styles).
export function scanTextForEnvVars(text) {
  const vars = new Set();
  let m;
  for (const re of [JS_RE, PY_RE]) {
    const r2 = new RegExp(re.source, "g" + (re.flags.includes("m") ? "m" : ""));
    while ((m = r2.exec(String(text))) !== null) vars.add(m[1] || m[2]);
  }
  return [...vars];
}

// Any K=V line parser (the generalization of llm.js's key-filtered parseEnvLines).
export function parseEnvFile(text) {
  const out = {};
  for (const raw of String(text).split(/\r?\n/)) {
    const t = raw.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i < 1) continue;
    let v = t.slice(i + 1).trim();
    if (/^["'].*["']$/.test(v)) v = v.slice(1, -1);
    const key = t
      .slice(0, i)
      .trim()
      .replace(/^export\s+/, "");
    if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(key)) out[key] = v;
  }
  return out;
}

const cached = new WeakMap();
function envMatches(file) {
  if (cached.has(file)) return cached.get(file);
  const matches = [];
  const aliases = [...file.text.matchAll(/\b([a-zA-Z_$][\w$]*)\s*=\s*process\.env\b(?![.\[])/g)].map((m) => m[1]);
  file.text.split(/\r?\n/).forEach((line, index) => {
    if (/^\s*(?:\/\/|#|\*)/.test(line)) return;
    let source = line;
    if (aliases.length)
      source = line.replace(/\b([a-zA-Z_$][\w$]*)(?=\.|\[)/g, (id) => (aliases.includes(id) ? "process.env" : id));
    const names = new Set(scanTextForEnvVars(source));
    const destructure = /\{([^{}]+)\}\s*=\s*process\.env/.exec(source);
    if (destructure)
      for (const part of destructure[1].split(",")) {
        const m = /^\s*([A-Z][A-Z0-9_]+)\b/.exec(part);
        if (m) names.add(m[1]);
      }
    for (const name of names) matches.push({ name, path: file.path, line: index + 1, scope: file.scope });
  });
  cached.set(file, matches);
  return matches;
}
export function scanEnvVars(root, options = {}) {
  const files = (options.files || inventory(root, options).files).filter((f) =>
    CODE_EXT.has(extname(f.path).toLowerCase()),
  );
  const references = files.flatMap(envMatches);
  const usage = new Map();
  for (const ref of references) {
    if (ref.scope !== "runtime") continue;
    if (!usage.has(ref.name)) usage.set(ref.name, []);
    usage.get(ref.name).push(ref);
  }
  const envFiles = {};
  for (const f of [".env.local", ".env.production", ".env"]) {
    const path = join(root, f);
    if (!regular(path)) continue;
    try {
      if (lstatSync(path).size > 1_000_000) continue;
      envFiles[f] = Object.keys(parseEnvFile(readFileSync(path, "utf8"))).sort();
    } catch {}
  }
  const provided = [...new Set(Object.values(envFiles).flat())];
  const used = [...usage]
    .map(([name, evidence]) => ({ name, count: evidence.length, evidence }))
    .sort((a, b) => b.count - a.count);
  return {
    used,
    provided,
    envFiles,
    envFileFound: Object.keys(envFiles)[0] || null,
    missing: used.filter((u) => !provided.includes(u.name)).map((u) => u.name),
    references,
    filesScanned: files.length,
  };
}
