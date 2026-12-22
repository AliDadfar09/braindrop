// Read common static manifest forms without executing a package manager.
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { extractDeps } from "./deps.js";

function dedupe(deps) {
  const bySpec = new Map();
  for (const dep of deps) {
    const key = JSON.stringify([dep.name, dep.range]);
    if (!bySpec.has(key) || dep.type === "runtime") bySpec.set(key, dep);
  }
  return [...bySpec.values()];
}

function stripComment(line) {
  return line.replace(/"(?:[^"\\]|\\.)*"|'[^']*'|#.*/g, match => match[0] === "#" ? "" : match);
}

export function splitTomlSections(text) {
  const sections = new Map();
  let current = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = stripComment(raw);
    const h = /^\s*\[([^\]]+)\]\s*$/.exec(line);
    if (h) { current = h[1]; if (!sections.has(current)) sections.set(current, ""); continue; }
    if (current != null) sections.set(current, sections.get(current) + line + "\n");
  }
  return sections;
}

// Read bracketed dependency arrays while leaving quoted extras like flask[async] intact.
function tomlArrays(body) {
  return body.matchAll(/^\s*([\w.-]+)\s*=\s*\[((?:[^\]"']|"(?:[^"\\]|\\.)*"|'[^']*')*)\]/gm);
}

function pythonDep(spec, type, issue) {
  // Separate the condition *before* parsing. A trailing ; used to backtrack
  // into the last character of the distribution name.
  const clean = spec.split(";")[0].trim().replace(/\s+--hash=.*$/, "");
  const m = /^([\w.\-]+)(?:\[[^\]]*\])?\s*([<>=~!].*|\(.*\))?$/.exec(clean);
  if (!m) { issue("Skipped an unsupported or direct URL requirement"); return null; }
  return { name: m[1], range: (m[2] || "").replace(/^\((.*)\)$/, "$1").trim(), type };
}

export function parseRequirements(text, issue = () => {}) {
  const deps = [];
  for (const raw of String(text).replace(/\\\r?\n/g, " ").split(/\r?\n/)) {
    const line = raw.split("#")[0].trim();
    if (!line) continue;
    if (line.startsWith("-")) { issue("Skipped a requirements option, include or editable reference"); continue; }
    const dep = pythonDep(line, "runtime", issue);
    if (dep) deps.push(dep);
  }
  return dedupe(deps);
}

// Cargo and Poetry both use dependency tables with string and inline-table values.
function tableDeps(body, type, cargo, issue) {
  const deps = [];
  for (const line of body.split("\n")) {
    if (!line.trim()) continue;
    const kv = /^\s*["']?([\w.-]+)["']?\s*=\s*(.+?)\s*$/.exec(line);
    if (!kv) { issue("Unsupported dependency table entry"); continue; }
    const [, key, value] = kv;
    if (cargo && key.endsWith(".workspace") && value === "true") {
      deps.push({ name: key.slice(0, -10), range: "workspace:*", type });
      continue;
    }
    if (!cargo && key.toLowerCase() === "python") continue;
    const name = /\bpackage\s*=\s*["']([\w.-]+)["']/.exec(value)?.[1] || key;
    const local = /\b(?:git|path|url|registry|source)\s*=/.test(value);
    const version = /(?:^|\bversion\s*=\s*)["']([^"']+)["']/.exec(value)?.[1];
    const workspace = /\bworkspace\s*=\s*true/.test(value);
    if (!version && !workspace && !local && !value.startsWith("{")) issue("Unrecognized dependency version");
    const range = local ? "local-or-custom" : workspace ? "workspace:*" : version || "*";
    deps.push({ name, range, type });
  }
  return deps;
}

export function parsePyprojectToml(text, issue = () => {}) {
  const out = [];
  for (const [section, body] of splitTomlSections(text)) {
    if (["project", "project.optional-dependencies", "dependency-groups"].includes(section)) {
      const type = section === "project" ? "runtime" : section === "dependency-groups" ? "dev" : "optional";
      let runtimeArrayFound = false;
      for (const [, key, contents] of tomlArrays(body)) {
        if (section === "project" && key !== "dependencies") continue;
        if (key === "dependencies") runtimeArrayFound = true;
        // A dependency group can include another group by name. The included
        // group's declarations are already inspected in its own array.
        const specs = contents.replace(/\{\s*include-group\s*=\s*["'][^"']+["']\s*\}/g, "");
        for (const q of specs.matchAll(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g)) {
          const dep = pythonDep(q[1] ?? q[2], type, issue);
          if (dep) out.push(dep);
        }
      }
      if (section === "project" && !runtimeArrayFound && /^\s*dependencies\s*=/m.test(body)) issue("Unsupported Python dependencies array");
      if (/^\s*dynamic\s*=.*dependencies/m.test(body)) issue("Dynamic Python dependencies require build-time evaluation");
    }
    if (/^tool\.poetry(?:\.group\.[^.]+)?\.(?:dev-)?dependencies$/.test(section)) {
      out.push(...tableDeps(body, /\.group\.|\.dev-/.test(section) ? "dev" : "runtime", false, issue));
    }
  }
  return dedupe(out);
}

export function parseCargoToml(text, issue = () => {}) {
  const out = [];
  for (const [section, body] of splitTomlSections(text)) {
    const table = /(?:^|\.)(dev-|build-)?dependencies(?:\.([\w-]+))?$/.exec(section);
    if (!table) continue;
    const source = table[2] ? table[2] + " = { " + body.replace(/\n/g, " ") + " }" : body;
    out.push(...tableDeps(source, table[1] ? "dev" : "runtime", true, issue));
  }
  return dedupe(out);
}

export function parseGoMod(text, issue = () => {}) {
  let block = false;
  const out = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.split("//")[0].trim();
    if (!line) continue;
    if (/^require\s*\($/.test(line)) { block = true; continue; }
    if (line === ")") { block = false; continue; }
    if (/^(replace|exclude)\b/.test(line)) issue("Go replacements and exclusions require module resolution");
    if (!block && !/^require\s+/.test(line)) continue;
    const [name, range] = line.replace(/^require\s+/, "").split(/\s+/);
    if (name && range) out.push({ name, range, type: /\/\/\s*indirect/.test(raw) ? "indirect" : "runtime" });
    else issue("Unsupported Go require entry");
  }
  return dedupe(out);
}

export function parseManifest(file, text, issue = () => {}) {
  const base = basename(file);
  if (base === "package.json") {
    const pkg = JSON.parse(text);
    if (!pkg || typeof pkg !== "object" || Array.isArray(pkg)) throw new Error("Invalid manifest");
    for (const key of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      if (key in pkg && (!pkg[key] || typeof pkg[key] !== "object" || Array.isArray(pkg[key]))) issue("Invalid dependency table");
    }
    return { ecosystem: "npm", deps: extractDeps(pkg), name: pkg.name, version: pkg.version, license: pkg.license };
  }
  if (base === "go.mod") return { ecosystem: "go", deps: parseGoMod(text, issue) };
  if (base === "Cargo.toml") return { ecosystem: "cargo", deps: parseCargoToml(text, issue) };
  if (base === "pyproject.toml") return { ecosystem: "pypi", deps: parsePyprojectToml(text, issue) };
  if (/^requirements.*\.txt$/i.test(base)) {
    const deps = parseRequirements(text, issue);
    if (/dev|test/i.test(base)) for (const d of deps) d.type = "dev";
    return { ecosystem: "pypi", deps };
  }
  return null;
}

// Compatibility helper for callers interested only in root-level declarations.
export function collectEcosystemDeps(root) {
  const groups = new Map();
  for (const name of ["package.json", "pyproject.toml", "requirements.txt", "requirements-dev.txt", "Cargo.toml", "go.mod"]) {
    const path = join(root, name);
    if (!existsSync(path)) continue;
    try {
      const { ecosystem, deps } = parseManifest(name, readFileSync(path, "utf8"));
      if (!groups.has(ecosystem)) groups.set(ecosystem, []);
      groups.get(ecosystem).push(...deps);
    } catch { /* auditProject provides structured parse diagnostics */ }
  }
  return [...groups].map(([ecosystem, items]) => ({ ecosystem, deps: dedupe(items) }));
}
