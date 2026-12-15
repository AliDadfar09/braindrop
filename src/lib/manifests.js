// braindrop · non-npm manifest parsing. Pure string→deps functions where possible;
// collectEcosystemDeps() is the thin fs glue used by the CLI. Zero deps.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extractDeps as extractNpmDeps } from "./deps.js";

function dedupeByName(deps) {
  const m = new Map();
  for (const d of deps) {
    if (!m.has(d.name)) m.set(d.name, { ...d });
    else if (d.type === "runtime") m.get(d.name).type = "runtime"; // runtime wins over dev
  }
  return [...m.values()];
}

// Minimal TOML section splitter: [header] → body lines. Good enough for dependency tables.
export function splitTomlSections(text) {
  const sections = new Map();
  let current = null;
  for (const line of String(text).split(/\r?\n/)) {
    const h = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (h) { current = h[1]; if (!sections.has(current)) sections.set(current, ""); continue; }
    if (current != null) sections.set(current, sections.get(current) + line + "\n");
  }
  return sections;
}

// Returns the raw contents of `key = [ … ]` with depth tracking, skipping quoted spans. null if absent.
function tomlArrayAfter(body, key) {
  const m = new RegExp(`^\\s*${key}\\s*=\\s*\\[`, "m").exec(body);
  if (!m) return null;
  let i = m.index + m[0].length, depth = 1, out = "";
  while (i < body.length && depth > 0) {
    const ch = body[i];
    if (ch === '"' || ch === "'") {           // copy the whole quoted string verbatim — brackets inside are inert
      out += ch; i++;
      while (i < body.length && body[i] !== ch) { out += body[i++]; }
      if (i < body.length) { out += body[i]; i++; } // closing quote
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") { depth--; if (depth === 0) break; }
    out += ch; i++;
  }
  return out;
}

function pep508Name(spec) {
  const m = /^\s*["']?([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(String(spec).trim());
  return m ? m[1] : null;
}

export function parseRequirements(text) {
  const out = [];
  for (const raw of String(text).split(/\r?\n/)) {
    let line = raw.trim().replace(/#.*$/, "").trim();
    if (!line || line.startsWith("-")) continue;                          // -r, -e, --index-url…
    if (/^https?:\/\//i.test(line) || /\s@\s/.test(line)) continue;       // direct URL refs
    const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)\s*(\[[^\]]*\])?\s*([^;\s].*)?$/.exec(line);
    if (!m) continue;
    out.push({ name: m[1], range: (m[3] || "").trim(), type: "runtime" });
  }
  return dedupeByName(out);
}

export function parsePyprojectToml(text) {
  const sections = splitTomlSections(text);
  const out = [];
  const proj = sections.get("project");
  if (proj) {
    // [project].dependencies — bracket-balanced scan: extras like flask[async] contain "]" that would fool a lazy regex
    const arrBody = tomlArrayAfter(proj, "dependencies");
    if (arrBody != null) for (const q of arrBody.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)) {
      const spec = q[1] ?? q[2];
      const name = pep508Name(spec);
      if (name) out.push({ name, range: String(spec).slice(name.length).trim(), type: "runtime" });
    }
  }
  // poetry: [tool.poetry.dependencies] (runtime-ish) and group.dev.dependencies (dev)
  for (const [secName, body] of sections) {
    const m = /^tool\.poetry(\.group\.(?<g>[^.]+))?\.dependencies$/.exec(secName);
    if (!m) continue;
    const type = m.groups.g === "dev" ? "dev" : "runtime";
    for (const line of body.split(/\r?\n/)) {
      const l = line.replace(/#.*$/, "").trim();
      if (!l || l.startsWith("[")) continue;
      const kv = /^"?([A-Za-z0-9_.\-]+)"?\s*=\s*(.+)$/.exec(l);
      if (!kv) continue;
      const name = kv[1];
      if (name.toLowerCase() === "python") continue; // the interpreter pin, not a package
      let range = "*";
      const v = /version\s*=\s*"([^"]*)"/.exec(kv[2]);
      if (v) range = v[1];
      else if (/^["']/.test(kv[2].trim())) range = kv[2].trim().replace(/^["']|["']$/g, "");
      out.push({ name, range, type });
    }
  }
  return dedupeByName(out);
}

export function parseCargoToml(text) {
  const sections = splitTomlSections(text);
  const out = [];
  for (const [secName, body] of sections) {
    let type = null;
    if (/^dependencies$/.test(secName)) type = "runtime";
    else if (/^(dev-dependencies|build-dependencies)$/.test(secName)) type = "dev";
    else if (/\.dependencies$/.test(secName)) type = "runtime";            // [target.'cfg(unix)'.dependencies]
    else if (/\.dev-dependencies$/.test(secName)) type = "dev";
    if (!type) continue;
    for (const line of body.split(/\r?\n/)) {
      const l = line.replace(/#.*$/, "").trim();
      if (!l || l.startsWith("[")) continue;
      const kv = /^"?([A-Za-z0-9_\-]+)"?\s*=\s*(.+)$/.exec(l);
      if (!kv) continue;
      let range = "*";
      const v = /version\s*=\s*"([^"]*)"/.exec(kv[2]);                      // table form: { version = "1", features=[…] }
      if (v) range = v[1];
      else if (/^["']/.test(kv[2].trim())) range = kv[2].trim().replace(/^["']|["']$/g, "");
      out.push({ name: kv[1], range, type });
    }
  }
  return dedupeByName(out);
}

// fs glue — what the CLI calls. Returns [{ ecosystem, deps }] for every manifest family present.
export function collectEcosystemDeps(root) {
  const out = [];
  let pkg = null;
  try { if (existsSync(join(root, "package.json"))) pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")); } catch {}
  if (pkg) out.push({ ecosystem: "npm", deps: extractNpmDeps(pkg) });

  const pypiDeps = [];
  try { const pp = join(root, "pyproject.toml"); if (existsSync(pp)) pypiDeps.push(...parsePyprojectToml(readFileSync(pp, "utf8"))); } catch {}
  try {
    for (const [rf, type] of [["requirements.txt", null], ["requirements-dev.txt", "dev"]]) {
      const p = join(root, rf);
      if (!existsSync(p)) continue;
      for (const d of parseRequirements(readFileSync(p, "utf8"))) pypiDeps.push(type ? { ...d, type } : d);
    }
  } catch {}
  const py = dedupeByName(pypiDeps);
  if (py.length) out.push({ ecosystem: "pypi", deps: py });

  try {
    const ct = join(root, "Cargo.toml");
    if (existsSync(ct)) { const d = parseCargoToml(readFileSync(ct, "utf8")); if (d.length) out.push({ ecosystem: "cargo", deps: d }); }
  } catch {}
  return out;
}
