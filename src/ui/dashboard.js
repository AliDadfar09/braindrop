"use strict";
const $ = id => document.getElementById(id);
function el(tag, className = "", text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}
function group(className, ...children) {
  const div = el("div", className);
  div.append(...children);
  return div;
}
function button(className, title, action) {
  const b = el("button", className, title);
  b.type = "button";
  b.addEventListener("click", action);
  return b;
}
const badge = (text, color = "") => el("span", "badge " + color, text);
const locationOf = r => r.path + (r.line ? ":" + r.line : "");
const label = path => path.split("/").pop();
const matches = (items, q) => items.join(" ").toLowerCase().includes(q.trim().toLowerCase());

let data, selected, section = "Architecture", moduleQuery = "", moduleScope = "All";
let nodeIndex, imports, incoming;

function indexGraph(graph) {
  nodeIndex = new Map(graph.nodes.map(n => [n.path, n]));
  imports = new Map();
  incoming = new Map();
  for (const { from, to } of graph.edges) {
    if (!imports.has(from)) imports.set(from, []);
    if (!incoming.has(to)) incoming.set(to, []);
    imports.get(from).push(to);
    incoming.get(to).push(from);
  }
  if (!nodeIndex.has(selected)) {
    selected = graph.entrypoints.find(e => nodeIndex.has(e.path))?.path ??
      graph.nodes.find(n => n.scope !== "test" && imports.has(n.path))?.path ?? graph.nodes[0]?.path;
  }
}
function search(placeholder, initial, onInput) {
  const input = el("input");
  input.type = "search";
  input.setAttribute("aria-label", placeholder);
  input.placeholder = placeholder;
  input.value = initial;
  input.addEventListener("input", () => onInput(input.value));
  return input;
}
function filter(title, values, current, onChange) {
  const select = el("select");
  select.setAttribute("aria-label", title);
  for (const value of values) select.append(el("option", "", value));
  select.value = current;
  select.addEventListener("change", () => onChange(select.value));
  return select;
}
function pathButton(path, action, text = label(path)) {
  const b = button("file", text, () => action(path));
  b.title = path;
  b.setAttribute("aria-label", "Inspect " + path);
  return b;
}

// Neighbors are interactive. The impact list follows every reverse edge, including tests.
function architectureView() {
  const graph = data.architecture;
  const sidebar = el("aside"), list = el("div", "file-list"), panel = el("section", "panel");
  const count = el("small");
  let limit = 100;
  function choose(path) {
    selected = path;
    drawList();
    drawGraph();
    panel.querySelector("h2").focus({ preventScroll: true });
    panel.scrollIntoView({ block: "nearest" });
  }
  function drawList() {
    const nodes = graph.nodes.filter(n => matches([n.path, n.language], moduleQuery) &&
      (moduleScope === "All" || (moduleScope === "Tests" ? n.scope === "test" : n.scope !== "test")));
    count.textContent = nodes.length;
    list.replaceChildren();
    for (const n of nodes.slice(0, limit)) {
      const b = pathButton(n.path, choose, n.path);
      if (n.scope === "test") b.classList.add("test");
      if (n.path === selected) b.setAttribute("aria-current", "true");
      list.append(b);
    }
    if (nodes.length > limit) list.append(button("more", "Show more modules", () => { limit += 100; drawList(); }));
    if (!nodes.length) list.append(el("p", "empty", "No matching modules."));
  }

  function drawGraph() {
    const node = nodeIndex.get(selected);
    if (!node) {
      panel.replaceChildren(el("p", "empty", "No JS, TS, Python, Rust or Go modules were found."));
      return;
    }
    const before = incoming.get(selected) ?? [], after = imports.get(selected) ?? [];
    const reachable = new Set([selected]);
    for (const file of reachable) for (const next of incoming.get(file) ?? []) reachable.add(next);
    reachable.delete(selected);
    const affected = [...reachable], tests = affected.filter(path => nodeIndex.get(path)?.scope === "test");
    const routes = graph.routes.filter(r => r.path === selected || reachable.has(r.path));
    const cycle = graph.cycles.find(c => c.includes(selected));
    const heading = el("h2", "", selected);
    heading.tabIndex = -1;
    const map = el("div", "map");
    function neighbors(caption, paths, type) {
      const links = el("ul", "links");
      for (const path of paths.slice(0, 4)) {
        const li = el("li");
        li.append(pathButton(path, choose));
        links.append(li);
      }
      if (!paths.length) links.append(el("li", "none", "None"));
      const name = caption + " · " + paths.length + (paths.length > 4 ? " (first 4)" : "");
      return group("column " + type, el("div", "meta", name), links);
    }
    map.append(neighbors("Imported by", before, "left"),
      group("focus", el("span", "meta", node.scope), el("strong", "", label(selected))),
      neighbors("Imports", after, "right"));
    const details = group("details", el("h3", "", "Change impact"),
      el("p", "", affected.length + " modules depend on this file directly or indirectly, including " +
        tests.length + " related tests. Select a file to trace its imports."));
    function files(title, paths, open = false, interactive = true) {
      const box = el("details");
      box.open = open && Boolean(paths.length);
      const buttons = group("files");
      let shown = 0;
      function more() {
        for (const path of paths.slice(shown, shown + 50))
          buttons.append(interactive ? pathButton(path, choose, path) : el("code", "", path));
        shown += 50;
        if (paths.length > shown) buttons.append(button("more", "Show more", e => { e.target.remove(); more(); }));
      }
      more();
      box.append(el("summary", "", title + " · " + paths.length), buttons);
      if (paths.length) details.append(box);
    }
    files("Related tests", tests, true);
    files("Affected modules", affected);
    files("Direct imports", after);
    files("Circular import group", cycle ?? []);
    files("Routes", routes.map(r => r.method + " " + r.route + " · " + locationOf(r)), false, false);
    files("Exports", node.exports, false, false);
    panel.replaceChildren(group("panel-title", heading, badge(node.language)), map, details);
  }
  const controls = group("controls", search("Search modules", moduleQuery, q => { moduleQuery = q; limit = 100; drawList(); }),
    filter("Module type", ["All", "Source", "Tests"], moduleScope, s => { moduleScope = s; limit = 100; drawList(); }));
  sidebar.append(group("panel-title", el("h2", "", "Modules"), count), controls, list);
  drawList();
  drawGraph();
  const observations = [
    ...graph.entrypoints.map(e => ["Entry point", e.kind, e.path, e.source + ":" + e.line]),
    ...graph.services.map(s => ["Service", s.kind, s.name, locationOf(s)]),
    ...graph.routes.map(r => ["Route", r.method, r.route, locationOf(r)]),
    ...graph.frameworks.map(f => ["Framework", "Import", f.name, locationOf(f)]),
    ...graph.databases.map(d => ["Database", "Import", d.name, locationOf(d)]),
    ...graph.unresolved.map(u => ["Unresolved", "Local import", u.specifier, locationOf(u)]),
    ...graph.cycles.map(c => ["Cycle", "Import group", c.length + " modules", c.join(", ")]),
  ];
  return group("stack", group("explorer", sidebar, panel),
    table("Architecture evidence", ["Category", "Kind", "Finding", "Source"], observations, "No declarations found."));
}

function table(title, columns, rows, empty, note = "") {
  let query = "", category = "All", limit = 80;
  const count = el("small");
  const options = [...new Set(rows.map(row => row[0]))];
  const controls = group("controls", search("Filter " + title.toLowerCase(), "", s => { query = s; draw(); }));
  if (options.length > 1 && options.length <= 24)
    controls.append(filter(columns[0], ["All", ...options], category, s => { category = s; draw(); }));
  const head = el("tr");
  for (const col of columns) head.append(el("th", "", col));
  const grid = el("table"), thead = el("thead"), body = el("tbody");
  thead.append(head);
  grid.append(thead, body);
  const emptyLabel = el("p", "empty");
  const more = button("more", "Show more", () => { limit += 80; draw(); });
  function draw() {
    const found = rows.filter(row => (category === "All" || category === row[0]) && matches(row, query));
    count.textContent = found.length;
    body.replaceChildren();
    for (const row of found.slice(0, limit)) {
      const tr = el("tr");
      for (const [i, value] of row.entries()) {
        const field = el("td");
        if (i === 0) field.append(badge(value, ["risk", "missing", "watch", "unknown", "ok"].includes(value) ? value : ""));
        else field.textContent = value || "—";
        tr.append(field);
      }
      body.append(tr);
    }
    grid.hidden = !found.length;
    emptyLabel.hidden = Boolean(found.length);
    emptyLabel.textContent = rows.length ? "No matches. Try another filter." : empty;
    more.hidden = found.length <= limit;
  }
  draw();
  return group("sheet", group("sheet-top", group("sheet-name", el("h2", "", title), count), controls),
    ...(note ? [el("p", "note", note)] : []), group("scroll", grid), emptyLabel, more);
}

function riskView() {
  const rows = [...data.deps.map(d => ({ ...d, origin: "Declared" })), ...data.locked.map(d => ({ ...d, origin: "Locked" }))];
  const rank = { risk: 0, unknown: 1, watch: 2, ok: 3 };
  rows.sort((a, b) => rank[a.level] - rank[b.level]);
  return table("Dependency licenses", ["Verdict", "Package", "License", "Evidence", "Reason"],
    rows.map(d => [d.level, d.name + "@" + (d.version || "?"), d.licenseId, [d.origin, d.source, d.resolution].filter(Boolean).join(" · "), d.label]),
    "No dependencies in the scanned manifests.", "The same version may appear in both the manifest and lockfile. Unknown means the license could not be checked.");
}
function modelsView() {
  return table("AI references", ["Evidence", "Kind", "Reference", "Scope", "Source"],
    data.modelRefs.references.map(r => [r.confidence, r.kind, r.id, r.scope, locationOf(r)]),
    "No recognized models or datasets.", "High confidence indicates a likely code or configuration reference. Mentions include examples, tests and documentation.");
}
function envView() {
  const missing = new Set(data.envInfo.missing);
  return table("Environment variables", ["Status", "Name", "Scope", "Source"],
    data.envInfo.references.map(r => [r.scope !== "runtime" ? "mention" : missing.has(r.name) ? "missing" : "present", r.name, r.scope, locationOf(r)]),
    "No environment references.", "Missing means absent from the checked environment files. A deployment can supply these values separately.");
}
function changesView() {
  const c = data.changes;
  const kinds = {added:"Added",modified:"Modified",removed:"Removed",dependenciesAdded:"New dependency",
    dependenciesRemoved:"Removed dependency",lockedAdded:"New locked version",lockedRemoved:"Removed locked version",risksAdded:"New risk",risksRemoved:"Resolved risk"};
  const changes = Object.entries(kinds).flatMap(([key, title]) => (c[key] ?? []).map(value => [title, value]));
  const compare = table("Changes since the last write", ["Change", "File or dependency"], changes,
    c.baseline ? "No file or dependency changes detected." : "Run braindrop --write to save a baseline.",
    c.baseline && !c.riskComparisonComplete ? "Incomplete license coverage limits risk comparisons." : "");
  const history = table("Most changed files", ["History", "Path"], (data.gitFacts?.churn ?? []).map(f => [f.commits + " commits", f.file]), "No Git history.");
  return group("stack", compare, history);
}
const views = {
  Architecture: architectureView, Licenses: riskView, "AI references": modelsView,
  Environment: envView, Knowledge: () => table("Project knowledge", ["Kind", "Date", "Content"],
    data.knowledge.map(n => [n.kind, n.date, n.content]), "No approved lessons or decisions."),
  Changes: changesView,
};
function drawView() {
  for (const tab of $("nav").children) tab.setAttribute("aria-current", String(tab.textContent === section));
  $("view").replaceChildren(views[section]());
}
for (const name of Object.keys(views)) {
  $("nav").append(button("", name, () => { section = name; drawView(); }));
}

async function refresh() {
  $("reload").disabled = true;
  $("status").textContent = "Scanning repository…";
  $("error").hidden = true;
  try {
    const response = await fetch("/api/report");
    if (!response.ok) throw new Error("Scan failed");
    data = await response.json();
    const { target, signals, architecture, coverage, auditCoverage } = data;
    indexGraph(architecture);
    document.title = target.name + " · Braindrop";
    $("name").textContent = target.name;
    $("version").textContent = "v" + data.version;
    $("description").textContent = data.stack || signals.description || "";
    $("branch").textContent = signals.branch ? signals.branch + " · " + signals.commits + " commits" : "Local repository";
    const stats = [["Scanned files", coverage.scanned], ["Modules", architecture.nodes.length],
      ["Imports", architecture.edges.length], ["Cycles", architecture.cycles.length]];
    $("stats").replaceChildren(...stats.map(([title, count]) => group("metric", el("dt", "", title), el("dd", "", count))));
    drawView();
    $("report").hidden = false;
    $("status").textContent = "Updated " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (coverage.truncated || auditCoverage?.complete === false) {
      $("error").textContent = [coverage.truncated ? "Some files were skipped due to scan limits." : "",
        auditCoverage?.complete === false ? "License coverage is incomplete. See the CLI report for details." : ""].filter(Boolean).join(" ");
      $("error").hidden = false;
    }
  } catch {
    $("error").hidden = false;
    $("error").textContent = "Unable to load the repository. Check the terminal and try another scan.";
    $("status").textContent = "Scan failed";
  } finally {
    $("reload").disabled = false;
  }
}
$("reload").addEventListener("click", refresh);
refresh();
