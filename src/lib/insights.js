import { redactSecrets } from "./llm.js";

const label = path => redactSecrets(path).slice(0, 160);
const list = values => values.slice(0, 3).map(label).join(", ") +
  (values.length > 3 ? " and " + (values.length - 3) + " more" : "");
const count = (n, word) => n + " " + word + (n === 1 ? "" : "s");

// Produce the same evidence-based reading guide in the CLI, report and dashboard.
// Keep each module's work local to its own edges, even for large graphs.
export function describeArchitecture(graph, coverage, description) {
  const modules = new Map(graph.nodes.map(n => [n.path, { node: n, imports: [], callers: [], routes: [] }]));
  const entries = new Map();
  for (const e of graph.entrypoints) if (!entries.has(e.path)) entries.set(e.path, e);
  for (const e of graph.edges) {
    modules.get(e.from)?.imports.push(e);
    modules.get(e.to)?.callers.push(e.from);
  }
  for (const r of graph.routes) modules.get(r.path)?.routes.push(r);
  const runtime = graph.nodes.filter(n => n.scope === "runtime");
  const popular = runtime.filter(n => modules.get(n.path).callers.length)
    .sort((a, b) => modules.get(b.path).callers.length - modules.get(a.path).callers.length);
  const overview = [];
  if (description) overview.push("Project description — " + redactSecrets(description).slice(0, 300));
  const first = [...entries.values()].find(e => e.kind === "bin") ??
    [...entries.values()].find(e => modules.get(e.path)?.imports.length) ??
    entries.values().next().value;
  if (first) {
    const origin = label(first.source) + ":" + first.line;
    const role = { bin: "command-line entry", main: "package entry", listen: "server listener",
      "HTML script": "browser script" }[first.kind] ?? label(first.kind) + " entry";
    overview.push("Start with " + label(first.path) + ". The " + role + " is declared at " + origin +
      (first.inferredFrom ? " and mapped back to source using " + label(first.inferredFrom) : "") + ".");
  } else if (runtime.length) {
    overview.push("No explicit entry point was detected. Start by inspecting " + label((popular[0] ?? runtime[0]).path) + ".");
  } else {
    overview.push("No supported runtime modules were detected. Check the file types and scan limits.");
  }
  const start = modules.get(first?.path) ?? modules.get(popular[0]?.path);
  if (start?.imports.length) {
    const mostConnected = edges => edges.reduce((best, e) =>
      !best || modules.get(e.to).imports.length > modules.get(best.to).imports.length ? e : best, null);
    const edge = mostConnected(start.imports);
    const second = mostConnected(modules.get(edge.to).imports.filter(e => e.to !== edge.from && e.to !== edge.to));
    overview.push(label(edge.from) + ":" + edge.line + " imports " + label(edge.to) +
      (second ? ", which imports " + label(second.to) + " at line " + second.line : "") +
      ". Runtime order may differ.");
  }
  if (popular.length) {
    const hub = modules.get(popular[0].path);
    overview.push("Changes to " + label(hub.node.path) + " can affect " + count(hub.callers.length, "direct importer") +
      ", including " + list(hub.callers) + ".");
  }
  if (graph.routes.length) {
    const route = graph.routes[0];
    overview.push("The scan found " + count(graph.routes.length, "route declaration") + ". Inspect " +
      label(route.method) + " " + label(route.route) + " in " + label(route.path) + ":" + route.line + ".");
  }
  if (graph.databases.length) overview.push("Database imports include " + list([...new Set(graph.databases.map(d => d.name))]) + ".");
  if (graph.unresolved.length || coverage.truncated)
    overview.push("This map is incomplete. Review scan limits and unresolved imports before changing shared modules.");
  return {
    overview,
    modules: [...modules.values()].map(({ node, imports, callers, routes }) => {
      const role = entries.has(node.path) ? "an entry point" : node.language === "JSON" ? "a data file" :
        node.language === "CSS" ? "a stylesheet" : node.scope === "test" ? "a test module" :
        routes.length ? "a route handler module" : "a " + node.language + " module";
      const lines = [label(node.path) + " is " + role + "."];
      if (node.exports.length) lines.push("It exports " + list(node.exports) + ".");
      if (imports.length) lines.push("It imports " + list(imports.map(e => e.to)) + ".");
      lines.push(callers.length ? "Direct importers include " + list(callers) + "." :
        "The scan found no internal importers. External or dynamic callers are still possible.");
      return { path: node.path, text: lines.join(" ") };
    }),
  };
}

// A triage aid with bounded, visible deductions. Inferred dead code and deployment
// variables are deliberately excluded. Neither the score nor its weights gate CI.
export function assessHealth({ architecture, coverage, auditCoverage, complexity }) {
  const tests = architecture.nodes.filter(n => n.scope === "test").length;
  const supported = architecture.nodes.some(n => n.scope === "runtime" && n.language !== "JSON");
  const rules = [];
  function add(label, occurrences, weight, cap, section) {
    rules.push({ label, occurrences, weight, cap, points: Math.min(occurrences * weight, cap), section });
  }
  add("Unresolved local imports", architecture.unresolved.length, 3, 15, "Architecture");
  add("Circular import groups", architecture.cycles.length, 5, 15, "Architecture");
  add("Risk-level dependencies", auditCoverage.summary.risk, 10, 20, "Licenses");
  const affected = new Set(complexity.findings.map(f => f.path)).size;
  const measured = complexity.files.length;
  rules.push({ label: "Files over size or complexity limits", occurrences: affected, total: measured, cap: 20,
    points: measured ? Math.ceil(20 * affected / measured) : 0, section: "Code review" });
  add("No test modules detected", Number(!tests), 10, 10, "Architecture");
  add("Partial file inventory", Number(coverage.truncated), 10, 10, "Code review");
  const gaps = auditCoverage.unknown > 0 || auditCoverage.issues.some(i => i.reason !== "Incomplete file inventory");
  add("Gaps in license evidence", Number(gaps), 10, 10, "Licenses");
  const score = supported ? 100 - rules.reduce((sum, rule) => sum + rule.points, 0) : null;
  return { score, rules, tests, partial: !auditCoverage.complete || coverage.truncated };
}
