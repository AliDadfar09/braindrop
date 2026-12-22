// Resolve literal imports exclusively against the in-memory scan. Unscanned files,
// dynamic module names and aliases unknown to this analysis never become inferred edges.
import { posix as path } from "node:path";
import { analyzeSource } from "./graph-source.js";

// The scanner reuses file identities between watch ticks. Parsed literals can be
// reused, but resolution must run again if a different module appeared or moved.
const parsedFiles = new WeakMap();

const JS_EXT = [".js", ".ts", ".tsx", ".jsx", ".mjs", ".mts", ".cjs", ".cts"];
const REQUIRE_EXT = [...JS_EXT, ".json"];
const LANGUAGE = new Map([
  ...JS_EXT.map(ext => [ext, ext.includes("t") ? "TypeScript" : "JavaScript"]),
  [".py", "Python"], [".rs", "Rust"], [".go", "Go"], [".json", "JSON"], [".css", "CSS"],
]);
const LEAVES = new Set(["JSON", "CSS"]);
const FRAMEWORKS = new Map(Object.entries({
  express: "Express", fastify: "Fastify", koa: "Koa", next: "Next.js", react: "React",
  vue: "Vue", "@nestjs/core": "NestJS", fastapi: "FastAPI", django: "Django",
  flask: "Flask", "github.com/gin-gonic/gin": "Gin",
}));
const DATABASES = new Map(Object.entries({
  pg: "PostgreSQL", postgres: "PostgreSQL", psycopg: "PostgreSQL", psycopg2: "PostgreSQL",
  asyncpg: "PostgreSQL", sqlite3: "SQLite", "node:sqlite": "SQLite", "better-sqlite3": "SQLite",
  mysql: "MySQL", mysql2: "MySQL", pymysql: "MySQL", mongoose: "MongoDB", mongodb: "MongoDB",
  pymongo: "MongoDB", redis: "Redis", ioredis: "Redis", "@prisma/client": "Prisma",
  sqlalchemy: "SQLAlchemy", "github.com/lib/pq": "PostgreSQL",
}));

function findJs(mod, nodes, kind) {
  if (nodes.has(mod)) return mod;
  const ext = path.extname(mod);
  if (LEAVES.has(LANGUAGE.get(ext))) return;
  if ([".js", ".mjs", ".cjs", ".jsx"].includes(ext)) {
    const ts = mod.slice(0, -ext.length) + ext.replace("j", "t");
    return [ts, ts + "x"].find(p => nodes.has(p));
  }
  const extensions = kind === "require" ? REQUIRE_EXT : JS_EXT;
  for (const suffix of extensions) if (nodes.has(mod + suffix)) return mod + suffix;
  for (const suffix of extensions) {
    const index = path.join(mod, "index" + suffix);
    if (nodes.has(index)) return index;
  }
}

function pythonRoots(directory) {
  const roots = [];
  for (let dir = directory; ; dir = path.dirname(dir)) {
    roots.push(dir, path.join(dir, "src"));
    if (dir === ".") return roots;
  }
}

function findPy(specifier, members, directory, nodes) {
  const dots = /^\.+/.exec(specifier)?.[0].length ?? 0;
  const mod = specifier.slice(dots).replaceAll(".", "/");
  const roots = dots ? [path.join(directory, "../".repeat(dots - 1))] : pythonRoots(directory);
  const find = file => [file + ".py", path.join(file, "__init__.py")].find(p => nodes.has(p));
  for (const root of roots) {
    const base = path.join(root, mod);
    const found = [find(base), ...members.map(name => find(path.join(base, name)))].filter(Boolean);
    if (found.length) return found;
  }
  return [];
}

function readCompose(file, graph) {
  let inServices = false, indent;
  for (const [index, line] of file.text.split(/\r?\n/).entries()) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    if (/^\S/.test(line)) {
      inServices = /^services\s*:\s*(?:#.*)?$/.test(line);
      indent = undefined;
      continue;
    }
    if (!inServices) continue;
    const key = /^(\s+)["']?([\w.-]+)["']?\s*:/.exec(line);
    if (key && key[1].length === (indent ??= key[1].length))
      graph.services.push({ path: file.path, name: key[2], line: index + 1, kind: "Compose" });
  }
}

const localPath = value => typeof value === "string" && value.trim() && !path.isAbsolute(value) &&
  !/[\\:*?\x00-\x1f]/.test(value) && !value.split("/").includes("..");

// Only an explicit, local TypeScript output layout justifies reversing a build
// path. Never load inherited configs, run a compiler or read outside this scan.
function outputLayout(config) {
  if (!config) return;
  let options;
  try { options = JSON.parse(config.text)?.compilerOptions; } catch { return; }
  if (!localPath(options?.rootDir) || !localPath(options.outDir) ||
      options.noEmit || options.emitDeclarationOnly || options.outFile) return;
  const dir = path.dirname(config.path);
  return { config: config.path, root: path.join(dir, options.rootDir),
    prefix: path.join(dir, options.outDir, "/"), preserve: options.jsx === "preserve" };
}

function sourceOfOutput(target, layout, nodes) {
  const relative = target.slice(layout.prefix.length);
  const source = path.join(layout.root, relative);
  if (nodes.has(source)) return;
  const ext = path.extname(source);
  if (ext === ".jsx" && !layout.preserve) return;
  const suffixes = ext === ".js" ? (layout.preserve ? [".ts"] : [".ts", ".tsx"]) :
    ext === ".mjs" ? [".mts"] : ext === ".cjs" ? [".cts"] : [".tsx"];
  const candidates = suffixes.map(suffix => source.slice(0, -ext.length) + suffix).filter(p => nodes.has(p));
  if (candidates.length === 1 && nodes.get(candidates[0]).scope === "runtime") return candidates[0];
}

function registerProject(file, graph, nodes, packages, goModules, configs) {
  const source = file.path, dir = path.dirname(source), base = path.basename(source);
  if (/\.html$/i.test(base)) {
    const clean = file.text.replace(/<!--[\s\S]*?-->/g, comment => comment.replace(/[^\n]/g, " "));
    const script = /<script\b[^>]*?\ssrc\s*=\s*["']((?!\/)[\w@./-]+\.[cm]?[jt]sx?)["']/gi;
    let line = 1, offset = 0;
    for (const match of clean.matchAll(script)) {
      line += clean.slice(offset, match.index).split("\n").length - 1;
      offset = match.index;
      const target = path.join(dir, match[1]);
      if (nodes.has(target)) graph.entrypoints.push({ path: target, source, line, kind: "HTML script" });
    }
    return;
  }
  if (!/^(?:package\.json|go\.mod|pyproject\.toml|Cargo\.toml|(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml|Dockerfile(?:\..+)?)$/i.test(base)) return;
  const lines = file.text.split(/\r?\n/);
  const lineFor = term => Math.max(1, lines.findIndex(l => l.includes(term)) + 1);
  function service(name, kind, line = 1) {
    graph.services.push({ path: source, line, name, kind });
  }
  if (base === "package.json") {
    let pkg;
    try { pkg = JSON.parse(file.text); } catch { return; }
    if (!pkg || typeof pkg !== "object") return;
    const name = typeof pkg.name === "string" ? pkg.name : null;
    if (name) service(name, "npm package", lineFor('"name"'));
    const layout = outputLayout(configs.get(dir));
    const target = (kind, value) => {
      if (!localPath(value)) return;
      const output = path.join(dir, value);
      const mapped = layout && ["main", "module", "bin", "exports"].includes(kind) &&
        output.startsWith(layout.prefix) && /\.(?:[cm]?js|jsx)$/.test(output) && !nodes.has(output);
      const filePath = mapped ? sourceOfOutput(output, layout, nodes) : findJs(output, nodes);
      if (!filePath) return;
      const key = lines.findIndex(l => l.includes('"' + kind + '"') && l.includes(value));
      const entry = { path: filePath, source, kind, line: key < 0 ? lineFor(value) : key + 1 };
      if (mapped) entry.inferredFrom = layout.config;
      graph.entrypoints.push(entry);
      return filePath;
    };
    const declared = pkg.exports?.["."] ?? pkg.exports;
    const exported = target("exports", typeof declared === "string" ? declared : declared?.import ?? declared?.default ?? declared?.require);
    const main = target("main", pkg.main);
    const module = target("module", pkg.module);
    if (name) {
      const index = findJs(path.join(dir, "index"), nodes);
      // Duplicate workspace names are ambiguous. Don't connect either package.
      packages.set(name, packages.has(name) ? null : { dir, entry: exported ?? module ?? main ?? index });
    }
    for (const bin of typeof pkg.bin === "string" ? [pkg.bin] : Object.values(pkg.bin ?? {}).slice(0, 256)) target("bin", bin);
    for (const key of ["start", "dev"]) {
      const script = pkg.scripts?.[key];
      if (typeof script !== "string") continue;
      const match = /(?:^|\s)(?:node|tsx|ts-node|bun)\s+(?:--[\w-]+\s+)*["']?([\w@./-]+\.[cm]?[jt]sx?)\b/.exec(script);
      if (match) target(key, match[1]);
    }
  } else if (base === "go.mod") {
    const mod = /^module\s+([^\s]+)/m.exec(file.text)?.[1];
    if (mod) {
      goModules.set(mod, dir);
      service(mod, "Go module", lineFor(mod));
    }
  } else if (["pyproject.toml", "Cargo.toml"].includes(base)) {
    let section;
    for (const [i, line] of lines.entries()) {
      if (line.startsWith("[")) section = /^\[([^\]]+)\]/.exec(line)?.[1];
      const name = /^\s*name\s*=\s*["']([^"']+)["']/.exec(line)?.[1];
      if (name && ["project", "tool.poetry", "package"].includes(section))
        service(name, base === "Cargo.toml" ? "Rust crate" : "Python project", i + 1);
      if (section === "project.scripts" || section === "tool.poetry.scripts") {
        const specifier = /=\s*["']([\w.]+):/.exec(line)?.[1];
        const target = specifier && findPy(specifier, [], dir, nodes)[0];
        if (target) graph.entrypoints.push({ path: target, source, line: i + 1, kind: "Python script" });
      }
    }
  } else if (/^(?:docker-)?compose(?:\.[\w-]+)?\.ya?ml$/i.test(base)) {
    readCompose(file, graph);
  } else if (/^Dockerfile(?:\..+)?$/i.test(base)) {
    const from = lines.findIndex(l => /^\s*FROM\s+/i.test(l));
    if (from >= 0) service(source, "Dockerfile", from + 1);
  }
}

function adjacency(edges, reverse) {
  const map = new Map();
  for (const { from, to } of edges) {
    const key = reverse ? to : from;
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(reverse ? from : to);
  }
  return map;
}

// Two iterative DFS passes (Kosaraju). Components are groups, not ordered walks.
// Keep recursion out of the graph traversal so long import chains remain safe.
function cycleGroups(edges) {
  const forward = adjacency(edges, false), back = adjacency(edges, true);
  const seen = new Set(), order = [], cycles = [];
  for (const start of forward.keys()) {
    if (seen.has(start)) continue;
    const stack = [[start, false]];
    while (stack.length) {
      const [node, visited] = stack.pop();
      if (visited) { order.push(node); continue; }
      if (seen.has(node)) continue;
      seen.add(node);
      stack.push([node, true]);
      for (const next of forward.get(node) ?? []) if (!seen.has(next)) stack.push([next, false]);
    }
  }
  for (const start of order.reverse()) {
    if (!seen.delete(start)) continue;
    const group = [start];
    for (const node of group) for (const next of back.get(node) ?? []) if (seen.delete(next)) group.push(next);
    if (group.length > 1 || forward.get(start)?.has(start)) cycles.push(group.sort());
  }
  return cycles;
}

export function buildArchitecture(root, files) {
  const graph = {
    nodes: [], edges: [], entrypoints: [], routes: [], databases: [], frameworks: [],
    services: [], cycles: [], unresolved: [], excludedImports: [],
  };
  const projects = new Map(), goModules = new Map(), goSources = new Map(), nodes = new Map();
  // Deliberately use only caller-supplied relative paths. No reads outside the scan.
  const included = files.filter(f => typeof f.text === "string" && !["docs", "example", "generated"].includes(f.scope) &&
    f.path && !path.isAbsolute(f.path) && path.normalize(f.path) === f.path && !f.path.startsWith("../"));
  for (const { path: file, scope = "runtime" } of included) {
    const language = LANGUAGE.get(path.extname(file));
    if (!language || /\.d\.[cm]?ts$/.test(file)) continue;
    nodes.set(file, { path: file, scope: language === "CSS" ? "asset" : scope, language, exports: [] });
    if (language === "Go" && scope !== "test" && !file.endsWith("_test.go")) {
      const dir = path.dirname(file);
      if (!goSources.has(dir)) goSources.set(dir, []);
      goSources.get(dir).push(file);
    }
  }
  const configs = new Map(included.filter(f => path.basename(f.path) === "tsconfig.json" && f.scope !== "test")
    .map(f => [path.dirname(f.path), f]));
  for (const file of included) {
    if ((!nodes.has(file.path) || file.path.endsWith(".json")) && file.scope !== "test" && !file.path.endsWith(".lock"))
      registerProject(file, graph, nodes, projects, goModules, configs);
  }
  // Data and stylesheets are leaves. Only expose them if referenced by code or a package entry point.
  const referencedLeaves = new Set(graph.entrypoints.map(e => e.path));
  for (const file of included) {
    const from = file.path, node = nodes.get(from);
    if (!node || LEAVES.has(node.language)) continue;
    const directory = path.dirname(from), test = node.scope === "test";
    const parsed = parsedFiles.get(file) ?? analyzeSource(file.text, node.language);
    parsedFiles.set(file, parsed);
    node.exports = parsed.exports;
    if (!test) {
      for (const route of parsed.routes) graph.routes.push({ path: from, ...route });
      if (path.basename(from) === "__main__.py")
        graph.entrypoints.push({ path: from, source: from, line: 1, kind: "Python module entry" });
      for (const start of parsed.starts) graph.entrypoints.push({ path: from, source: from, ...start });
    }
    const links = new Set(), signals = new Set();
    for (const { specifier: id, line, kind, members } of parsed.refs) {
      let resolved = [], local = id.startsWith(".");
      const packageName = id.split("/").slice(0, id.startsWith("@") ? 2 : 1).join("/");
      if (node.language === "Python") {
        resolved = findPy(id, members, directory, nodes);
        if (members.length && path.basename(from) === "__init__.py") resolved = resolved.filter(p => p !== from);
      } else if (node.language === "Go") {
        let mod = id;
        while (!goModules.has(mod) && mod.includes("/")) mod = mod.slice(0, mod.lastIndexOf("/"));
        if (goModules.has(mod)) {
          local = true;
          resolved = goSources.get(path.join(goModules.get(mod), id.slice(mod.length))) ?? [];
        }
      } else if (node.language === "Rust") {
        local = true;
        const base = /^(main|lib|mod)\.rs$/.test(path.basename(from)) ? directory : from.slice(0, -3);
        const mod = path.join(base, id);
        resolved = [[mod + ".rs", path.join(mod, "mod.rs")].find(p => nodes.has(p))];
      } else if (local) {
        const target = path.join(directory, id);
        if (!target.startsWith("../") && target.split("/").includes("node_modules")) {
          graph.excludedImports.push({ path: from, line, specifier: id, reason: "Excluded dependency directory" });
          continue;
        }
        resolved = [findJs(target, nodes, kind)];
      } else if (projects.has(packageName)) {
        local = true;
        const pkg = projects.get(packageName);
        if (pkg) resolved = [id === packageName ? pkg.entry : findJs(path.join(pkg.dir, id.slice(packageName.length)), nodes, kind)];
      }
      resolved = resolved.filter(Boolean);
      for (const to of resolved) {
        if (links.has(to)) continue;
        links.add(to);
        if (LEAVES.has(nodes.get(to)?.language)) referencedLeaves.add(to);
        graph.edges.push({ from, to, line, kind });
      }
      if (!resolved.length && local) graph.unresolved.push({ path: from, line, specifier: id });
      if (!test && !local && !resolved.length) {
        const key = node.language === "Python" ? id.split(".")[0] : packageName;
        for (const [table, list] of [[DATABASES, graph.databases], [FRAMEWORKS, graph.frameworks]]) {
          const name = table.get(id) ?? table.get(key);
          if (name && !signals.has(name)) {
            signals.add(name);
            list.push({ path: from, line, name });
          }
        }
      }
    }
  }
  graph.nodes = [...nodes.values()].filter(n => !LEAVES.has(n.language) || referencedLeaves.has(n.path));
  graph.cycles = cycleGroups(graph.edges);
  return graph;
}

export function analyzeImpact(graph, relativeFile) {
  const file = path.normalize(relativeFile.replaceAll("\\", "/"));
  const found = graph.nodes.some(n => n.path === file);
  const back = adjacency(graph.edges, true);
  const visited = new Set([file]);
  for (const mod of visited) for (const next of back.get(mod) ?? []) visited.add(next);
  const dependents = [...(back.get(file) ?? [])].filter(p => p !== file).sort();
  const affected = [...visited].filter(p => p !== file).sort();
  const tests = graph.nodes.filter(n => n.scope === "test" && visited.has(n.path) && n.path !== file).map(n => n.path).sort();
  const routes = graph.routes.filter(r => visited.has(r.path));
  const cycles = graph.cycles.filter(group => group.some(p => visited.has(p)));
  return { path: file, found, dependents, affected, tests, routes, cycles };
}

function code(value) {
  const label = String(value).replace(/[`<>\x00-\x1f\x7f]/g, "_").slice(0, 140);
  return "`" + label + "`";
}

function moduleDiagram(graph) {
  const runtime = new Set(graph.nodes.filter(n => n.scope !== "test").map(n => n.path));
  const outgoing = adjacency(graph.edges.filter(e => runtime.has(e.from) && runtime.has(e.to)));
  if (!outgoing.size) return "";
  const labels = new Map(), links = [];
  const identify = p => {
    if (!labels.has(p)) labels.set(p, "M" + labels.size);
    return labels.get(p);
  };
  const starts = new Set([...graph.entrypoints.map(e => e.path), ...outgoing.keys()]);
  const queue = [], seen = new Set(), lines = [];
  for (const start of starts) {
    queue.push(start);
    while (queue.length && links.length < 10) {
      const from = queue.shift();
      if (seen.has(from)) continue;
      seen.add(from);
      for (const to of [...(outgoing.get(from) ?? [])].slice(0, 4)) {
        links.push("  " + identify(from) + " --> " + identify(to));
        queue.push(to);
        if (links.length >= 10) break;
      }
    }
    if (links.length >= 10) break;
  }
  for (const [file, id] of labels) {
    const label = file.replace(/[^a-zA-Z0-9_./@ -]/g, "_").slice(-58);
    lines.push('  ' + id + '["' + label + '"]');
  }
  return ["```mermaid", "flowchart TD", ...lines, ...links, "```"].join("\n");
}

export function renderArchitecture(graph) {
  if (!graph?.nodes?.length && !graph?.services?.length) return "No supported source modules or service declarations found in the scanned files.";
  const count = (items, name) => items.length + " " + name + (items.length === 1 ? "" : "s");
  const parts = [
    `Static analysis found **${count(graph.nodes, "module")}** and **${count(graph.edges, "internal import")}**, including tests. ` +
    `${count(graph.unresolved, "local reference")} could not be resolved. Dynamic names and project-specific aliases may be missed.`,
  ];
  const list = (title, values, format, limit = 6) => {
    if (!values.length) return;
    const rows = values.slice(0, limit).map(v => "- " + format(v));
    if (values.length > limit) rows.push(`- _${values.length - limit} more in the JSON report_`);
    parts.push("**" + title + "**\n\n" + rows.join("\n"));
  };
  const at = e => code(e.path + ":" + e.line);
  list("Entry points", graph.entrypoints, e => code(e.path) + " · " + e.kind + " in " + code(e.source + ":" + e.line) +
    (e.inferredFrom ? " · inferred from " + code(e.inferredFrom) : ""));
  const diagram = moduleDiagram(graph);
  if (diagram) parts.push("**Selected imports** · Arrows point from importer to dependency.\n\n" + diagram);
  list("Packages and services", graph.services, e => code(e.name) + " · " + e.kind + " in " + at(e));
  list("Route declarations", graph.routes, e => code(e.method + " " + e.route) + " in " + at(e));
  list("Framework imports", graph.frameworks, e => code(e.name) + " in " + at(e));
  list("Database and ORM imports", graph.databases, e => code(e.name) + " in " + at(e));
  list("Excluded imports", graph.excludedImports ?? [], e => code(e.specifier) + " in " + at(e) + " · " + e.reason);
  list("Circular import groups", graph.cycles, group => group.slice(0, 6).map(code).join(", ") +
    (group.length > 6 ? " and " + (group.length - 6) + " more" : ""), 4);
  return parts.join("\n\n");
}
