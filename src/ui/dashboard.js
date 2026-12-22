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
const snapshotElement = $("snapshot");
const repositoryQuery = id => id ? "?repo=" + id : "";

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
  const lines = file ? [data.guide?.modules.find(m => m.path === file)?.text] : data.guide?.overview;
  box.append(group("answer-heading", title, badge("Static analysis", "ok")));
  for (const line of lines ?? []) if (line && (!line.startsWith("Project description — ") || data.stack)) box.append(el("p", "reading", line));
  if (!data.canExplain) return box;
  const output = el("p", "answer", explanations.get(file) || "Uses scan metadata and import evidence. Check the result against the source.");
  output.setAttribute("role", "status");
  const action = button("explain", "Explain with LM Studio", async () => {
    const snapshot = data;
    action.disabled = true;
    output.textContent = "Waiting for the local model…";
    try {
      const query = repositoryQuery(snapshot.repo);
      const response = await fetch("/api/explain" + query + (file ? (query ? "&" : "?") + "file=" + encodeURIComponent(file) : ""), {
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
  box.append(group("answer-heading optional", el("h3", "", "Optional local model"), action), output);
  return box;
}

function scorePanel() {
  const { score, rules, partial } = data.health;
  const box = el("details", "score");
  const heading = el("summary");
  heading.append(el("strong", "score-value", score === null ? "Unscored" : score + "/100"),
    el("span", "", score === null ? "No supported runtime code" :
      (partial ? "Partial scan · " : "") + "How the score works"));
  box.append(heading);
  if (score === null) return box;
  box.append(el("p", "", "Start at 100. Each finding costs the listed points up to its limit. This score helps prioritize reviews. It cannot certify correctness or security."));
  for (const rule of rules) {
    const row = button("deduction", "", () => {
      if (rule.section === "Architecture") {
        moduleQuery = "";
        moduleScope = rule.label.startsWith("No test") ? "Tests" : "All";
      }
      navigate(rule.section);
    });
    const detail = rule.total !== undefined ?
      rule.total ? rule.occurrences + " / " + rule.total + " × 20 · round up" : "No measured files" :
      rule.occurrences + " × " + rule.weight + " · limit " + rule.cap;
    row.append(el("span", "", rule.label), el("small", "", detail),
      badge(rule.points ? "−" + rule.points : "0", rule.points ? "watch" : "ok"));
    box.append(row);
  }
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
      sourceLink(e.source, e.line, e.kind + (e.inferredFrom ? " (inferred)" : "") + (e.line ? " · L" + e.line : ""))));
  }
  if (!graph.entrypoints.length) paths.append(el("p", "", "No entry points detected."));
  const hubs = group("overview-list", el("h3", "", "Most imported modules"));
  const popular = [...incoming].map(([path, files]) => [path, files.size])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 5);
  for (const [path, count] of popular) hubs.append(group("overview-row", pathButton(path, inspectModule, path),
    el("small", "", count + (count === 1 ? " importer" : " importers"))));
  if (!popular.length) hubs.append(el("p", "", "No internal imports detected."));
  return group("stack",
    group("sheet", group("panel-title", el("h2", "", "Repository health"), button("", "Explore graph", () => navigate("Graph"))),
      ...(data.health ? [scorePanel()] : []), cards,
      ...(data.complexity ? [button("review-link", "Review code · " + data.complexity.findings.length +
        " size and complexity findings · " + (data.unused.files.length + data.unused.exports.length) +
        " unused code candidates →", () => navigate("Code review"))] : [])),
    group("sheet", explanation(), group("overview-lists", paths, hubs)));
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
    ...graph.entrypoints.map(e => ["Entry point", e.kind + (e.inferredFrom ? " via " + e.inferredFrom : ""), e.path, reference({ path: e.source, line: e.line })]),
    ...graph.services.map(s => ["Service", s.kind, s.name, reference(s)]),
    ...graph.routes.map(r => ["Route", r.method, r.route, reference(r)]),
    ...graph.frameworks.map(f => ["Framework", "Import", f.name, reference(f)]),
    ...graph.databases.map(d => ["Database", "Import", d.name, reference(d)]),
    ...graph.unresolved.map(u => ["Unresolved", "Local import", u.specifier, reference(u)]),
    ...(graph.excludedImports ?? []).map(u => ["Excluded", u.reason, u.specifier, reference(u)]),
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
function reviewView() {
  const { complexity, unused, coverage } = data;
  if (!complexity || !unused) return table("Code review", ["Status"], [], "Unavailable for this report.");
  const large = complexity.thresholds.file, complex = complexity.thresholds.function;
  const note = "Review files over " + large + " lines and functions above " + complex +
    " estimated complexity. A function starts at one and gains points for branches. Runtime modules only.";
  const usage = "Static JavaScript and TypeScript review covered " + unused.checkedFiles + " eligible modules and " +
    unused.checkedExports + " named exports. " + unused.skippedDynamic + " modules skipped for uncertain loading. " +
    "Check external callers and dynamic imports before removing anything.";
  const skipped = Object.entries(coverage.skipped ?? {}).filter(([, n]) => n).map(([kind, n]) => n + " " + kind);
  return group("stack",
    table("Size and complexity", ["Finding", "Name", "Measured", "Limit", "Source"],
      complexity.findings.map(f => [f.kind === "file" ? "Oversized file" : "Complex function", f.name,
        f.score + (f.kind === "file" ? " lines" : " points"), f.threshold, reference(f)]),
      "No findings in the measured code.", note),
    table("Potentially unused code", ["Kind", "Candidate", "Evidence", "Source"], [
      ...unused.files.map(f => ["File", label(f.path), f.reason, reference(f)]),
      ...unused.exports.map(f => ["Export", f.name, f.reason, reference(f)]),
    ], unused.checkedFiles ? "No candidates among eligible modules." : "No eligible JavaScript or TypeScript modules to check.", (coverage.truncated ? "Partial inventory. " : "") + usage),
    table("Measured files", ["Scope", "Module", "Lines", "Functions", "Highest estimate"],
      complexity.files.map(f => ["Runtime", reference(f), String(f.lines), String(f.functions), f.functions ? f.maxComplexity : "—"]),
      "No supported runtime files.", coverage.scanned + " files scanned." + (skipped.length ? " Skipped " + skipped.join(", ") + "." : "")));
}
const views = {
  Overview: overviewView, Graph: graphView, Architecture: architectureView, "Code review": reviewView, Licenses: riskView, "AI references": modelsView,
  Environment: envView, Knowledge: () => table("Project knowledge", ["Kind", "Date", "Content"],
    data.knowledge.map(n => [n.kind, n.date, n.content]), snapshotElement ? "Project notes are excluded from HTML exports." : "No approved lessons or decisions."),
  Changes: changesView,
};
function drawView() {
  for (const tab of $("nav").children) tab.setAttribute("aria-current", String(tab.textContent === section));
  $("view").replaceChildren(views[section]());
}
for (const name of Object.keys(views)) {
  $("nav").append(button("", name, () => navigate(name)));
}

function showProjects() {
  if (snapshotElement || !data.projects) return;
  const picker = $("repository");
  picker.replaceChildren(...data.projects.map((name, index) => {
    const option = el("option", "", (index + 1) + " · " + name);
    option.value = String(index);
    return option;
  }));
  picker.value = String(data.repo);
  $("choose").hidden = !data.canPick;
  $("download").href = "/api/export" + repositoryQuery(data.repo);
  $("projects").hidden = false;
}
function showError(message) {
  $("error").hidden = false;
  $("error").textContent = message;
}

async function projectAction(run) {
  if ($("reload").disabled) return;
  const controls = [$("reload"), $("repository"), $("choose")];
  for (const control of controls) control.disabled = true;
  // The picker may already show a new repository while the export still points to the previous one.
  $("download").hidden = true;
  try {
    await run();
  } finally {
    for (const control of controls) control.disabled = false;
    $("download").hidden = Boolean(snapshotElement) || !data;
  }
}

async function refresh(repo = data?.repo ?? 0) {
  $("status").textContent = "Scanning repository…";
  $("error").hidden = true;
  try {
    let next;
    if (snapshotElement) next = JSON.parse(snapshotElement.textContent);
    else {
      const response = await fetch("/api/report" + repositoryQuery(repo));
      if (!response.ok) throw new Error("Scan failed");
      next = await response.json();
    }
    if (repo !== data?.repo) {
      selected = undefined;
      moduleQuery = "";
      moduleScope = "All";
      section = "Overview";
    }
    data = next;
    showProjects();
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
    $("status").textContent = snapshotElement ? "Offline snapshot" : "Updated " + new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    if (coverage.truncated || auditCoverage?.complete === false) {
      $("error").textContent = [coverage.truncated ? "Some files were skipped due to scan limits." : "",
        auditCoverage?.complete === false ? "License coverage is incomplete. See the CLI report for details." : ""].filter(Boolean).join(" ");
      $("error").hidden = false;
    }
  } catch {
    if (data) $("repository").value = String(data.repo);
    showError("Unable to load the repository. Check the terminal and try another scan.");
    $("status").textContent = "Scan failed";
  }
}

async function chooseFolder() {
  $("choose").textContent = "Choosing…";
  try {
    const response = await fetch("/api/folder", { method: "POST", headers: { "X-Braindrop": "choose-folder" } });
    if (response.status === 204) return;
    if (!response.ok) return showError(await response.text());
    await refresh((await response.json()).repo);
  } catch {
    showError("Could not open the folder chooser. Pass directories to braindrop serve.");
  } finally {
    $("choose").textContent = "Add folder";
  }
}

$("reload").hidden = Boolean(snapshotElement);
$("reload").addEventListener("click", () => projectAction(refresh));
$("repository").addEventListener("change", () => projectAction(() => refresh(Number($("repository").value))));
$("choose").addEventListener("click", () => projectAction(chooseFolder));
projectAction(refresh);
