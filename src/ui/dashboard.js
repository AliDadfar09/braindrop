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
const matches = (items, q) => !q || items.map(cell => cell?.text ?? cell).join(" ").toLowerCase().includes(q.trim().toLowerCase());

let data, selected, section = "Overview", moduleQuery = "", moduleScope = "All";
let nodeIndex, imports, incoming;

function indexGraph(graph) {
  nodeIndex = new Map(graph.nodes.map(n => [n.path, n]));
  imports = new Map();
  incoming = new Map();
  for (const { from, to } of graph.edges) {
    if (!imports.has(from)) imports.set(from, new Set());
    if (!incoming.has(to)) incoming.set(to, new Set());
    imports.get(from).add(to);
    incoming.get(to).add(from);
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


function navigate(name) {
  section = name;
  drawView();
}
function inspectModule(path) {
  selected = path;
  moduleQuery = "";
  moduleScope = "All";
  navigate("Architecture");
}

function sourceLink(path, line, text = locationOf({ path, line })) {
  const parts = path?.split("/") ?? [];
  if (data.sourceBase && parts.length && parts.every(part => part && ![".", ".."].includes(part) && !part.includes("\\"))) {
    const link = el("a", "source", text);
    link.href = data.sourceBase + parts.map(encodeURIComponent).join("/") + (Number.isInteger(line) && line > 0 ? "#L" + line : "");
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = "View committed source on GitHub. Local changes may differ.";
    return link;
  }
  if (nodeIndex.has(path)) return pathButton(path, inspectModule, text);
  return el("span", "", text);
}
function reference({ path, line }) {
  return { text: locationOf({ path, line }), render: () => sourceLink(path, line) };
}

const explanations = new Map();
function explanation(file) {
  const box = el("section", "explanation");
  const title = el("h3", "", file ? "Module explanation" : "How this project works");
  if (!data.canExplain) {
    box.append(title, el("p", "", "To enable local explanations, start the dashboard with"),
      el("code", "", "braindrop serve --deep --llm --model MODEL_ID"));
    return box;
  }
  const output = el("p", "answer", explanations.get(file) || "Uses scan metadata and import evidence. Check the result against the source.");
  output.setAttribute("role", "status");
  const action = button("explain", "Explain with LM Studio", async () => {
    const snapshot = data;
    action.disabled = true;
    output.textContent = "Waiting for the local model…";
    try {
      const response = await fetch("/api/explain" + (file ? "?file=" + encodeURIComponent(file) : ""), {
        method: "POST", headers: { "X-Braindrop": "explain" },
      });
      if (response.status === 429) {
        output.textContent = "Another explanation is running. Try again when it finishes.";
        return;
      }
      const result = await response.json();
      if (snapshot !== data) return;
      if (response.ok && result.ok) {
        const answer = result.model + " · AI generated\n\n" + result.text;
        explanations.set(file, answer);
        output.textContent = answer;
      } else output.textContent = [result.error, result.hint].join(" ");
    } catch {
      output.textContent = "Could not explain this scan. Check LM Studio and try again.";
    } finally {
      action.disabled = false;
    }
  });
  box.append(group("answer-heading", title, action), output);
  return box;
}

function overviewView() {
  const { architecture: graph, lockSummary, envInfo, changes, deps } = data;
  // A direct package with the same locked version contributes one verdict.
  const counts = level => data.auditCoverage?.summary?.[level] ?? deps.filter(d => d.level === level).length;
  const licenseScope = lockSummary ? deps.length + " declared · " + lockSummary.total + " locked" : "Direct dependencies only";
  const review = counts("watch"), risk = counts("risk"), unknown = counts("unknown");
  const cards = group("health-cards");
  function card(title, status, detail, tab, tone) {
    const item = button("health-item", "", () => navigate(tab));
    item.append(el("span", "meta", title + " ↗"), badge(status, tone), el("span", "detail", detail));
    cards.append(item);
  }
  card("Imports", graph.unresolved.length + " unresolved", graph.cycles.length + " circular groups",
    "Architecture", graph.unresolved.length || graph.cycles.length ? "watch" : "ok");
  card("Licenses", risk + " risk · " + review + " watch", licenseScope + " · " + unknown + " unknown",
    "Licenses", risk ? "risk" : review || unknown || data.auditCoverage?.complete === false ? "watch" : "ok");
  card("Environment", envInfo.missing.length + " missing", "From scanned env files · " + envInfo.used.length + " names used",
    "Environment", envInfo.missing.length ? "watch" : "ok");
  card("PROJECT.md", !changes.baseline ? "No baseline" : changes.stale ? "Out of date" : "Current",
    changes.baseline ? "Compare with the last write" : "Save a baseline with --write", "Changes",
    !changes.baseline ? "" : changes.stale ? "watch" : "ok");
  const paths = group("overview-list", el("h3", "", "Entry points"));
  for (const e of graph.entrypoints.slice(0, 5)) {
    paths.append(group("overview-row", nodeIndex.has(e.path) ? pathButton(e.path, inspectModule, e.path) : el("code", "", e.path),
      sourceLink(e.source, e.line, e.kind + (e.line ? " · L" + e.line : ""))));
  }
  if (!graph.entrypoints.length) paths.append(el("p", "", "No entry points detected."));
  const hubs = group("overview-list", el("h3", "", "Most imported modules"));
  const popular = [...incoming].map(([path, files]) => [path, files.size])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  for (const [path, count] of popular) hubs.append(group("overview-row", pathButton(path, inspectModule, path),
    el("small", "", count + (count === 1 ? " importer" : " importers"))));
  if (!popular.length) hubs.append(el("p", "", "No internal imports detected."));
  return group("stack",
    group("sheet", group("panel-title", el("h2", "", "Repository health"), button("", "Explore graph", () => navigate("Graph"))), cards),
    group("sheet", group("overview-lists", paths, hubs), explanation()));
}
function graphView() {
  const host = el("section");
  globalThis.BraindropGraph.mount(host, data.architecture, { selected, onSelect: inspectModule });
  return host;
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
    const before = [...(incoming.get(selected) ?? [])], after = [...(imports.get(selected) ?? [])];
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
      el("p", "", affected.length + (affected.length === 1 ? " module depends" : " modules depend") +
        " on this file directly or indirectly, including " + tests.length +
        (tests.length === 1 ? " related test." : " related tests.") + " Select a file to trace its imports."));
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
    const links = group("module-links", badge(node.language));
    if (data.sourceBase) links.append(sourceLink(selected, null, "GitHub ↗"));
    const evidence = graph.edges.filter(e => e.from === selected || e.to === selected);
    if (evidence.length) {
      const box = el("details");
      box.append(el("summary", "", "Import locations · " + evidence.length));
      const locations = group("locations");
      let shown = 0;
      function more() {
        for (const e of evidence.slice(shown, shown + 50))
          locations.append(group("location", sourceLink(e.from, e.line), el("span", "", "imports"), pathButton(e.to, choose, e.to)));
        shown += 50;
        if (shown < evidence.length) locations.append(button("more", "Show more", event => { event.target.remove(); more(); }));
      }
      more();
      box.append(locations);
      details.append(box);
    }
    panel.replaceChildren(group("panel-title", heading, links), map, details, explanation(selected));
  }
  const controls = group("controls", search("Search modules", moduleQuery, q => { moduleQuery = q; limit = 100; drawList(); }),
    filter("Module type", ["All", "Source", "Tests"], moduleScope, s => { moduleScope = s; limit = 100; drawList(); }));
  sidebar.append(group("panel-title", el("h2", "", "Modules"), count), controls, list);
  drawList();
  drawGraph();
  const observations = [
    ...graph.entrypoints.map(e => ["Entry point", e.kind, e.path, reference({ path: e.source, line: e.line })]),
    ...graph.services.map(s => ["Service", s.kind, s.name, reference(s)]),
    ...graph.routes.map(r => ["Route", r.method, r.route, reference(r)]),
    ...graph.frameworks.map(f => ["Framework", "Import", f.name, reference(f)]),
    ...graph.databases.map(d => ["Database", "Import", d.name, reference(d)]),
    ...graph.unresolved.map(u => ["Unresolved", "Local import", u.specifier, reference(u)]),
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
        else if (value?.render) field.append(value.render());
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

function packageCell(d) {
  const title = d.name + "@" + (d.version || "?");
  if (!d.variants) return title;
  return {
    text: [title, ...d.variants].join(" "),
    render() {
      const box = el("details", "variants");
      box.append(el("summary", "", title + " · " + d.variants.length + " packages"));
      for (const name of d.variants) box.append(el("div", "", name));
      return box;
    },
  };
}
function riskView() {
  const rows = [...data.deps.map(d => ({ ...d, origin: "Declared" })), ...data.locked.map(d => ({ ...d, origin: "Locked" }))];
  const rank = { risk: 0, unknown: 1, watch: 2, ok: 3 };
  rows.sort((a, b) => rank[a.level] - rank[b.level]);
  return table("Dependency licenses", ["Verdict", "Package", "License", "Evidence", "Reason"],
    rows.map(d => [d.level, packageCell(d), d.licenseId, {
      text: [d.origin, d.source, d.resolution].filter(Boolean).join(" · "),
      render: () => group("evidence", el("small", "", [d.origin, d.resolution].filter(Boolean).join(" · ")),
        d.source ? sourceLink(d.source) : el("span", "", "—")),
    }, d.label]),
    "No dependencies in the scanned manifests.", "Overview counts each audited version once. A version can appear in both lists below. Expand grouped platform builds to see all names.");
}
function modelsView() {
  return table("AI references", ["Evidence", "Kind", "Reference", "Scope", "Source"],
    data.modelRefs.references.map(r => [r.confidence, r.kind, r.id, r.scope, reference(r)]),
    "No recognized models or datasets.", "High confidence indicates a likely code or configuration reference. Mentions include examples, tests and documentation.");
}
function envView() {
  const missing = new Set(data.envInfo.missing);
  return table("Environment variables", ["Status", "Name", "Scope", "Source"],
    data.envInfo.references.map(r => [r.scope !== "runtime" ? "mention" : missing.has(r.name) ? "missing" : "present", r.name, r.scope, reference(r)]),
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
  const history = table("Most changed files", ["History", "Path"], (data.gitFacts?.churn ?? []).map(f => [f.commits + " commits", reference({ path: f.file })]), "No Git history.");
  return group("stack", compare, history);
}
const views = {
  Overview: overviewView, Graph: graphView, Architecture: architectureView, Licenses: riskView, "AI references": modelsView,
  Environment: envView, Knowledge: () => table("Project knowledge", ["Kind", "Date", "Content"],
    data.knowledge.map(n => [n.kind, n.date, n.content]), "No approved lessons or decisions."),
  Changes: changesView,
};
function drawView() {
  for (const tab of $("nav").children) tab.setAttribute("aria-current", String(tab.textContent === section));
  $("view").replaceChildren(views[section]());
}
for (const name of Object.keys(views)) {
  $("nav").append(button("", name, () => navigate(name)));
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
    explanations.clear();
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
