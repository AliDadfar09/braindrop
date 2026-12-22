// Review suggestions only. A missing static edge cannot prove a module is safe to delete.
import { posix as path } from "node:path";
import { tokens } from "./graph-source.js";

const cache = new WeakMap();
const code = /\.[cm]?[jt]sx?$/i;
const conventions = /^(?:index|main|entry|app|server|client|cli|middleware|instrumentation|service-worker|worker|page|layout|route|not-found|error|loading|template|global-error|default|favicon|sitemap|robots|manifest|proxy|vite-env|setupTests)$|(?:^|[.-])(?:config|setup|stories|story|spec|test|worker|cli)(?:[.-]|$)/i;
const specialDir = /(?:^|\/)(?:pages|routes|scripts|bin|workers|plugins|migrations|public|static|__tests__|__mocks__|tests?|fixtures?|\.storybook)(?:\/|$)/i;
const declarations = new Set(["const", "let", "var", "class", "function", "enum"]);
const stem = file => file.replace(code, "");

// A literal JSON glob cannot load source modules. Any other computed selector
// makes it unsafe to suggest unused code in the same package.
function uncertainGlob(t, i) {
  for (let j = i + 4; j < t.length && j - i < 50; j++) {
    if (t[j].value === "(")
      return !(t[j + 1]?.literal?.endsWith(".json") && [")", ","].includes(t[j + 2]?.value));
  }
  return true;
}

function importClause(t, start) {
  const names = [];
  let all = t[start].word === "export";
  for (let j = start + 1; j < t.length && j - start < 1024; j++) {
    const token = t[j];
    if (token.value === "from" && t[j + 1]?.literal) return { id: t[j + 1].literal, all, names };
    if ([";", "import", "export"].includes(token.value)) break;
    if (token.value === "*") all = true;
    // Including local aliases favors a missed suggestion over a false alert.
    if (token.word) names.push(token.word);
  }
}

function moduleRef(t, i) {
  const next = t[i + 1];
  if (next?.value === "(") {
    if (t[i + 2]?.literal && [")", ","].includes(t[i + 3]?.value)) return { id: t[i + 2].literal, all: true };
    return { dynamic: true };
  }
  if (next?.value === ".") {
    if (t[i + 2]?.word === "context") return { dynamic: true };
    if (t[i + 2]?.word === "meta" && t[i + 4]?.word?.startsWith("glob")) return { dynamic: uncertainGlob(t, i) };
    return;
  }
  if (t[i].word === "require") return;
  if (next?.literal) return { id: next.literal };
  return importClause(t, i);
}

// Preserve original imported names, including aliases. Group repeated imports of
// the same specifier because the graph deliberately collapses parallel edges.
function recordRef(result, refs, line, { id, all, names = [] }) {
  if (!id.startsWith(".")) result.aliases.add(stem(path.basename(id)));
  const target = stem(path.normalize(id)).replace(/\/index$/, "");
  if (!refs.has(target)) refs.set(target, { all: false, names: new Set() });
  const ref = refs.get(target);
  if (all) ref.all = true;
  for (const name of names) ref.names.add(name);
  if (!result.lines.has(line)) result.lines.set(line, new Map());
  const row = result.lines.get(line), key = path.basename(target);
  // The graph preserves line numbers, but not columns. A collision between
  // two different modules with the same basename is ambiguous.
  row.set(key, row.has(key) && row.get(key) !== ref ? null : ref);
}

function exportDeclaration(t, i, symbols) {
  const j = i + (t[i + 1]?.value === "async" ? 2 : 1);
  if (declarations.has(t[j]?.value) && t[j + 1]?.word) symbols.push({ name: t[j + 1].word, line: t[i].line });
  return !["*", "{", "type"].includes(t[j]?.value);
}

function usage(file, language) {
  if (cache.has(file)) return cache.get(file);
  const t = tokens(file.text, language), refs = new Map(), words = new Map();
  const result = { lines: new Map(), symbols: [], hints: new Set(), aliases: new Set(), dynamic: false };
  for (let i = 0; i < t.length; i++) {
    const { word, line, literal } = t[i];
    if (word) words.set(word, (words.get(word) ?? 0) + 1);
    if (literal && code.test(literal)) result.hints.add(stem(path.basename(literal)));
    if (t[i - 1]?.value === "." || !["import", "export", "require"].includes(word)) continue;
    if (word === "export" && exportDeclaration(t, i, result.symbols)) continue;
    const ref = moduleRef(t, i);
    if (ref?.dynamic) result.dynamic = true;
    if (ref?.id) recordRef(result, refs, line, ref);
  }
  // Do not suggest removing a function which is also referenced in its own file.
  result.symbols = result.symbols.filter(e => words.get(e.name) === 1);
  cache.set(file, result);
  return result;
}

function recordTarget(value, hints) {
  for (const match of value.matchAll(/[\w$.-]+/g)) if (code.test(match[0])) hints.add(stem(match[0]));
  if (/^[\w@./-]+$/.test(value)) hints.add(stem(path.basename(value)));
}

function packageHints(file, hints, uncertain) {
  let pkg;
  try { pkg = JSON.parse(file.text); } catch { return; }
  if (!pkg || typeof pkg !== "object") return;
  const queue = [pkg.exports, pkg.imports, pkg.main, pkg.module, pkg.bin, pkg.browser, pkg.scripts];
  while (queue.length) {
    const value = queue.pop();
    if (value && typeof value === "object") {
      for (const entry of Object.values(value)) queue.push(entry);
    } else if (typeof value === "string") {
      if (value.startsWith("./") && value.includes("*")) uncertain.add(path.dirname(file.path));
      recordTarget(value, hints);
    }
  }
}

function workspaces(files, external, uncertain) {
  const owners = new Set([".", "/"]);
  for (const file of files) {
    if (typeof file.text !== "string" || ["test", "docs", "example", "generated"].includes(file.scope)) continue;
    if (/\.(?:html|vue|svelte)$/i.test(file.path)) {
      for (const match of file.text.matchAll(/(?:src\s*=\s*|from\s*|import\s*)["']([\w@./$-]+)["']/g))
        external.add(stem(path.basename(match[1])));
    }
    if (path.basename(file.path) !== "package.json") continue;
    owners.add(path.dirname(file.path));
    packageHints(file, external, uncertain);
  }
  return function owner(file) {
    let dir = path.dirname(file);
    while (!owners.has(dir)) dir = path.dirname(dir);
    return dir;
  };
}

function evidence(files, graph) {
  const sources = new Map(files.map(f => [f.path, f]));
  const protectedPaths = new Set([...graph.entrypoints, ...graph.routes].map(entry => entry.path));
  const facts = new Map(), hints = new Set(), external = new Set(), uncertain = new Set();
  const owner = workspaces(files, external, uncertain);
  for (const node of graph.nodes) {
    if (!["JavaScript", "TypeScript"].includes(node.language)) continue;
    const file = sources.get(node.path);
    if (typeof file?.text !== "string") continue;
    const info = usage(file, node.language);
    facts.set(node.path, info);
    for (const hint of info.hints) hints.add(hint);
    for (const alias of info.aliases) external.add(alias);
    if (info.dynamic) uncertain.add(owner(node.path));
    if (file.text.startsWith("#!")) protectedPaths.add(node.path);
  }
  for (const ref of graph.unresolved) external.add(stem(path.basename(ref.specifier)));
  return { facts, hints, external, uncertain, owner, protectedPaths };
}

function collectImports(edges, facts, protectedPaths) {
  const incoming = new Map();
  for (const { from, to, line, kind } of edges) {
    if (!incoming.has(to)) incoming.set(to, new Set());
    const refs = facts.get(from)?.lines.get(line);
    const ref = refs?.get(stem(path.basename(to)));
    if (kind !== "import" || !ref || ref.all) { protectedPaths.add(to); continue; }
    for (const name of ref.names) incoming.get(to).add(name);
  }
  return incoming;
}

function eligible(node, scan, used) {
  const file = node.path, base = stem(path.basename(file));
  return scan.facts.has(file) && node.scope === "runtime" && node.exports.length &&
    !scan.protectedPaths.has(file) && !conventions.test(base) && !specialDir.test(file) &&
    !scan.external.has(base) && (used || !scan.hints.has(base));
}

export function analyzeUnused(files, graph) {
  const scan = evidence(files, graph);
  const incoming = collectImports(graph.edges, scan.facts, scan.protectedPaths);
  const result = { files: [], exports: [], checkedFiles: 0, checkedExports: 0, skippedDynamic: 0 };
  for (const node of graph.nodes) {
    const file = node.path, used = incoming.get(file);
    if (!eligible(node, scan, used)) continue;
    if (scan.uncertain.has(scan.owner(file))) { result.skippedDynamic++; continue; }
    result.checkedFiles++;
    if (!used) {
      result.files.push({ path: file, reason: "No static importer or recognized entry point in this scan." });
      continue;
    }
    for (const { line, name } of scan.facts.get(file).symbols) {
      result.checkedExports++;
      if (!used.has(name)) result.exports.push({ path: file, line, name, reason: "No named import found in this scan." });
    }
  }
  return result;
}
