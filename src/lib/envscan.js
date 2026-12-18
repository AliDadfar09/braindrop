// braindrop · environment variable inventory — what code references vs what .env* files provide. Zero deps.
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, extname } from "node:path";

const CODE_EXT = new Set([".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py"]);
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", "__pycache__", "target", ".next", "test-results"]);
const JS_RE = /process\.env(?:\.([A-Z][A-Z0-9_]{1,63})|\[\s*["']([A-Z][A-Z0-9_]{1,63})["']\s*\])/g;
const PY_RE = /(?:os\.environ(?:\[|\.get\()|(?:^|[^.\w])getenv\(\s*)["']?([A-Z][A-Z0-9_]{1,63})/gm;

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
    out[t.slice(0, i)] = v;
  }
  return out;
}

export function scanEnvVars(root, { maxFiles = 600 } = {}) {
  let seen = 0;
  const usage = new Map(); // name → count of references
  (function walk(dir, depth) {
    if (depth > 4 || seen >= maxFiles) return;
    let entries; try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (seen >= maxFiles) return;
      const p = join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, depth + 1); continue; }
      if (!CODE_EXT.has(extname(e.name).toLowerCase())) continue;
      let text; try { if (statSync(p).size > 300_000) continue; text = readFileSync(p, "utf8"); } catch { continue; }
      seen++;
      for (const v of scanTextForEnvVars(text)) usage.set(v, (usage.get(v) || 0) + 1);
    }
  })(root, 0);

  const provided = {}; let envFileFound = null;
  for (const f of [".env.local", ".env.production", ".env"]) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    try { Object.assign(provided, parseEnvFile(readFileSync(p, "utf8"))); envFileFound ??= f; } catch {}
  }
  const used = [...usage.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  const missing = used.filter((u) => !(u.name in provided)).map((u) => u.name);
  return { used, provided: Object.keys(provided), envFileFound, missing, filesScanned: seen };
}
