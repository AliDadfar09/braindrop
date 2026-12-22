// The graph receives the read-only architecture projection. All labels are text.
(() => {
  "use strict";
  const WIDTH = 184, HEIGHT = 38, DX = 250, DY = 62;
  const NODE_LIMIT = 500, LINK_LIMIT = 2000;
  let instance = 0;

  function html(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function svg(tag, attrs, text) {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // Keep one arrow per pair even when the importer references several symbols.
  function index(graph) {
    const files = new Map(), names = new Map();
    for (const { path, scope } of graph.nodes) {
      if (typeof path !== "string" || !path) continue;
      const name = path.split("/").pop();
      names.set(name, (names.get(name) || 0) + 1);
      files.set(path, { path, scope, name, inputs: new Set(), outputs: new Set() });
    }
    for (const f of files.values()) if (names.get(f.name) > 1) f.name = f.path.split("/").slice(-2).join("/");
    let count = 0;
    for (const { from, to } of graph.edges) {
      const a = files.get(from), b = files.get(to);
      if (!a || !b || a.outputs.has(b)) continue;
      a.outputs.add(b);
      b.inputs.add(a);
      count++;
    }
    for (const group of graph.cycles ?? []) {
      for (const path of group) if (files.has(path)) files.get(path).cycle = group;
    }
    return { files, count };
  }

  // Forty groups bound even a fully connected overview to 1,560 arrows.
  // Keep the largest folders separate and account for every remaining module.
  function groupFolders(files) {
    const dirs = new Map();
    for (const n of files) {
      const dir = n.path.slice(0, n.path.lastIndexOf("/") + 1) || "./";
      if (!dirs.has(dir)) dirs.set(dir, []);
      dirs.get(dir).push(n);
    }
    const sorted = [...dirs].sort((a, b) => b[1].length - a[1].length);
    if (sorted.length > 40) sorted.push(["Other folders", sorted.splice(39).flatMap(([, nodes]) => nodes)]);
    const membership = new Map();
    const nodes = sorted.map(([path, members]) => {
      const group = { path, members, name: path + " · " + members.length, inputs: new Set(), outputs: new Set() };
      for (const n of members) membership.set(n, group);
      return group;
    });
    for (const n of files) {
      const a = membership.get(n);
      for (const to of n.outputs) {
        const b = membership.get(to);
        if (a === b) continue;
        a.outputs.add(b);
        b.inputs.add(a);
      }
    }
    return { nodes, membership };
  }

  // Pack importers before dependencies. Ignore cycle-internal constraints while
  // ranking, then draw those edges as usual. No recursion on long import chains.
  function layout(nodes, links) {
    const rows = Math.ceil(Math.sqrt(nodes.length * 1.65));
    const columns = [], ready = [], tests = [], isolated = [];
    for (const n of nodes) Object.assign(n, { col: 0, pending: 0, next: [], previous: [] });
    for (const [a, b] of links) {
      if (a.cycle && a.cycle === b.cycle) continue;
      a.next.push(b);
      b.previous.push(a);
      b.pending++;
    }
    function enqueue(n) {
      (n.scope === "test" ? tests : ready).push(n);
    }
    for (const n of nodes) {
      if (!n.pending && !n.next.length) isolated.push(n);
      else if (!n.pending) enqueue(n);
    }
    const placed = new Set();
    function put(n) {
      while (columns[n.col]?.length >= rows) n.col++;
      (columns[n.col] ??= []).push(n);
      placed.add(n);
    }
    while (ready.length || tests.length) {
      const n = ready.shift() ?? tests.shift();
      put(n);
      for (const to of n.next) {
        to.col = Math.max(to.col, n.col + 1);
        if (!--to.pending) enqueue(to);
      }
    }
    for (const n of isolated) put(n);
    // Retain every file even when a partial report lacks cycle metadata.
    for (const n of nodes) if (!placed.has(n)) put(n);

    // Fold unusually long import chains instead of fitting a single tiny row.
    const span = Math.max(3, Math.ceil(nodes.length / rows));
    const folded = columns.length > 2 * span;
    if (folded) {
      const ordered = columns.flat();
      columns.length = 0;
      ordered.forEach((n, i) => {
        n.col = Math.floor(i / span) % 2 ? span - 1 - i % span : i % span;
        (columns[n.col] ??= []).push(n);
      });
    }
    // Two ordering passes reduce crossings without a force simulation.
    const height = Math.max(...columns.map(col => col.length)) * DY;
    function place(col, side) {
      if (side) {
        for (const n of col) {
          n.order = n[side].length ? n[side].reduce((sum, f) => sum + f.y, 0) / n[side].length : n.y;
        }
        col.sort((a, b) => a.order - b.order);
      }
      col.forEach((n, i) => {
        n.x = n.col * DX;
        n.y = Math.floor((height / DY - col.length) / 2 + i) * DY;
      });
    }
    for (const col of columns) place(col);
    if (!folded) {
      for (const col of [...columns].reverse()) place(col, "next");
      for (const col of columns) place(col, "previous");
    }
    return { width: (columns.length - 1) * DX + WIDTH, height: height - DY + HEIGHT };
  }

  function route(a, b) {
    const x = a.x + WIDTH, y = a.y + HEIGHT / 2, end = b.y + HEIGHT / 2;
    if (a === b) return `M${x} ${y - 8} c36 -12 36 28 0 16`;
    if (a.col === b.col) return `M${x} ${y} C${x + 34} ${y} ${x + 34} ${end} ${x} ${end}`;
    const dir = a.col < b.col ? 1 : -1;
    const start = dir === 1 ? x : a.x, target = dir === 1 ? b.x : b.x + WIDTH;
    const p = start + dir * 30, q = target - dir * 30;
    if (Math.abs(a.col - b.col) === 1) return `M${start} ${y} C${p} ${y} ${q} ${end} ${target} ${end}`;
    // Skip intermediate columns through the open lane between two rows.
    const lane = y + (end < y ? -1 : 1) * DY / 2;
    return `M${start} ${y} Q${p} ${y} ${p} ${lane} H${q} C${q} ${lane} ${q} ${end} ${target} ${end}`;
  }

  function mount(container, graph, { selected, onSelect } = {}) {
    const { files, count } = index(graph);
    const root = html("section", "repo-graph");
    container.replaceChildren(root);
    if (!files.size) {
      root.append(html("p", "empty", "No modules to map in this scan."));
      return;
    }

    const id = "repo-map-" + ++instance;
    const all = [...files.values()];
    let current = files.get(selected) ?? all[0], matches = all;
    const large = files.size > NODE_LIMIT || count > LINK_LIMIT;
    let local = large, folders;
    const toolbar = html("div", "repo-toolbar");
    const find = html("div", "repo-find");
    const search = html("input", "repo-search");
    search.type = "search";
    search.placeholder = "Find a module";
    search.setAttribute("aria-label", search.placeholder);
    const result = html("small", "repo-result");
    result.setAttribute("role", "status");
    function button(text, title, click) {
      const b = html("button", "", text);
      b.type = "button";
      b.title = title;
      b.setAttribute("aria-label", title);
      b.addEventListener("click", click);
      return b;
    }
    const previous = button("‹", "Previous match", () => step(-1));
    const next = button("›", "Next match", () => step(1));
    find.append(search, result, previous, next);
    const controls = html("div", "repo-controls");
    const focus = button(large ? "Folders" : "Neighbors", large ? "Folder overview" : "Neighbors", () => {
      local = !local;
      draw();
    });
    controls.append(focus);
    const scale = html("small", "repo-scale");
    const minus = button("−", "Zoom out", () => zoom(1 / 1.35));
    const plus = button("+", "Zoom in", () => zoom(1.35));
    controls.append(minus, scale, plus, button("Fit", "Fit graph", fit));
    toolbar.append(find, controls);

    const summary = html("div", "repo-caption");
    const counts = html("span", "repo-counts");
    const legend = html("span", "", "Arrows point to imports");
    summary.append(counts, legend);
    const viewport = svg("svg", {
      class: "repo-viewport", role: "group", tabindex: 0,
      "aria-label": "Repository dependency graph", "aria-describedby": id + "-help"
    });
    const help = html("p", "repo-hint", "Drag or use arrow keys to pan. Use + and − to zoom or 0 to fit. Tab to a node, then use left and right to browse and Enter to select.");
    help.id = id + "-help";
    const details = html("div", "repo-details");
    const selectedInfo = html("div", "repo-selection");
    selectedInfo.setAttribute("role", "status");
    const path = html("strong", "repo-current");
    const degree = html("small", "repo-degree");
    selectedInfo.append(path, degree);
    details.append(selectedInfo);
    if (onSelect) details.append(button("Inspect module", "Inspect module", () => onSelect(current.path)));
    root.append(toolbar, summary, viewport, details, help);

    const defs = svg("defs", {});
    for (const type of ["regular", "active"]) {
      const marker = svg("marker", { id: id + type, markerWidth: 7, markerHeight: 7,
        refX: 7, refY: 3.5, orient: "auto", markerUnits: "userSpaceOnUse" });
      marker.append(svg("path", { class: "repo-tip " + type, d: "M0 0L7 3.5L0 7Z" }));
      defs.append(marker);
    }
    const scene = svg("g", {});
    viewport.append(defs, scene);

    let width, height, cx, cy, mag, max;
    function camera() {
      const w = width / mag, h = height / mag;
      cx = Math.max(0, Math.min(bounds.width, cx));
      cy = Math.max(0, Math.min(bounds.height, cy));
      viewport.setAttribute("viewBox", [cx - w / 2, cy - h / 2, w, h].join(" "));
      scale.textContent = Math.round(mag * 100) + "%";
      minus.disabled = mag <= 0.5;
      plus.disabled = mag >= max;
    }
    function fit() {
      mag = 1;
      cx = bounds.width / 2;
      cy = bounds.height / 2;
      camera();
    }
    function zoom(factor) {
      mag = Math.min(max, Math.max(0.5, mag * factor));
      camera();
    }
    function reveal(node) {
      cx = node.x + WIDTH / 2;
      cy = node.y + HEIGHT / 2;
      const w = Math.min(730, viewport.clientWidth || 730), h = Math.min(320, viewport.clientHeight || 320);
      mag = Math.min(max, Math.max(mag, width / w, height / h));
      camera();
    }
    let bounds, selectedNode;
    function draw(reset = true) {
      const overview = large && !local;
      if (overview) folders ??= groupFolders(all);
      focus.setAttribute("aria-pressed", String(large ? overview : local));
      const subject = overview ? folders.membership.get(current) : current;
      const near = new Set([subject, ...subject.inputs, ...subject.outputs]);
      const nodes = overview ? folders.nodes : local ? [...near].slice(0, NODE_LIMIT) : all;
      const visible = new Set(nodes);
      const links = [], active = [];
      for (const a of nodes) {
        for (const b of a.outputs) {
          if (!visible.has(b)) continue;
          if (a === subject || b === subject) active.push([a, b]);
          else if (links.length < LINK_LIMIT) links.push([a, b]);
        }
      }
      const edges = links.slice(0, LINK_LIMIT - active.length).concat(active);
      // Selecting a file in the full map should never rearrange the layout.
      if (reset) bounds = layout(nodes, edges);
      const marks = [];
      for (const [a, b] of edges) {
        const type = a === subject || b === subject ? "active" : "regular";
        marks.push(svg("path", { class: "repo-edge " + type, d: route(a, b),
          "marker-end": `url(#${id}${type})` }));
      }
      const buttons = nodes.map((n, i) => {
        const node = svg("g", {
          class: "repo-node" + (n.scope === "test" ? " is-test" : "") +
            (n.cycle ? " is-cycle" : "") + (near.has(n) ? " is-near" : ""),
          transform: `translate(${n.x} ${n.y})`, role: "button",
          tabindex: n === subject ? 0 : -1, "aria-label": overview ? n.name : n.path,
          "aria-pressed": n === subject, "data-path": n.path,
        });
        const label = n.name.length > 19 ? n.name.slice(0, 9) + "…" + n.name.slice(-9) : n.name;
        node.append(svg("title", {}, n.path), svg("rect", { width: WIDTH, height: HEIGHT, rx: 7 }),
          svg("rect", { class: "repo-dot", x: 11, y: 15, width: 8, height: 8, rx: n.scope === "test" ? 4 : 1 }),
          svg("text", { x: 27, y: 23 }, label));
        if (n === subject) selectedNode = node;
        function activate() {
          const module = overview ? (n === subject ? current : n.members[0]) : n;
          choose(module, viewport.clientWidth < 560);
        }
        node.addEventListener("click", activate);
        node.addEventListener("keydown", e => {
          if (e.key === "Enter" || e.key === " ") {
            activate();
            selectedNode.focus({ preventScroll: true });
          } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            const next = (i + (e.key === "ArrowLeft" ? -1 : 1) + nodes.length) % nodes.length;
            reveal(nodes[next]);
            buttons[next].focus({ preventScroll: true });
          } else return;
          e.preventDefault();
          e.stopPropagation();
        });
        return node;
      });
      scene.replaceChildren(...marks, ...buttons);
      path.textContent = current.path;
      degree.textContent = [current.scope, current.cycle && "Circular import", "Imported by " + current.inputs.size,
        "Imports " + current.outputs.size].filter(Boolean).join(" · ");
      counts.textContent = overview
        ? files.size + " modules in " + nodes.length + " groups · Select a folder to explore"
        : (local ? "Neighbors · " : "") + nodes.length + " of " + files.size +
          " modules · " + edges.length + " of " + count + " links" + (large ? " · Search all modules" : "");
      legend.textContent = "Arrows point to imports" + (nodes.some(n => n.cycle) ? " · Dashed borders mark cycles" : "");
      result.textContent = matches.length ? (matches.indexOf(current) + 1) + " / " + matches.length : "No matches";
      previous.disabled = next.disabled = matches.length < 2;
      width = Math.max(730, bounds.width + 88);
      height = Math.max(320, bounds.height + 88);
      max = Math.max(4, width / 200, height / 150);
      if (reset) fit();
    }
    function choose(node, center) {
      if (large) local = true;
      current = node;
      if (!matches.includes(current)) {
        search.value = "";
        matches = all;
      }
      draw(local);
      if (center) reveal(current);
    }
    function step(dir) {
      if (matches.length) choose(matches[(matches.indexOf(current) + dir + matches.length) % matches.length], true);
    }
    search.addEventListener("input", () => {
      const q = search.value.trim().toLowerCase();
      matches = q ? all.filter(n => n.path.toLowerCase().includes(q)) : all;
      if (!matches.length) {
        result.textContent = "No matches";
        previous.disabled = next.disabled = true;
      } else choose(q ? matches[0] : current, Boolean(q));
    });
    search.addEventListener("keydown", e => {
      if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? -1 : 1); }
    });
    viewport.addEventListener("keydown", e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case "+": case "=": zoom(1.35); break;
        case "-": zoom(1 / 1.35); break;
        case "0": fit(); break;
        case "ArrowLeft": cx -= width / mag / 8; break;
        case "ArrowRight": cx += width / mag / 8; break;
        case "ArrowUp": cy -= height / mag / 8; break;
        case "ArrowDown": cy += height / mag / 8; break;
        default: return;
      }
      e.preventDefault();
      camera();
    });

    let drag;
    viewport.addEventListener("pointerdown", e => {
      if (!e.isPrimary || e.button !== 0) return;
      drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, cx, cy };
    });
    viewport.addEventListener("pointermove", e => {
      if (drag?.pointer !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!viewport.hasPointerCapture(e.pointerId)) {
        if (Math.hypot(dx, dy) < 4) return;
        viewport.setPointerCapture(e.pointerId);
      }
      const matrix = viewport.getScreenCTM();
      if (!matrix?.a) return;
      cx = drag.cx - dx / matrix.a;
      cy = drag.cy - dy / matrix.d;
      camera();
    });
    for (const name of ["pointerup", "pointercancel", "pointerleave", "lostpointercapture"]) {
      viewport.addEventListener(name, e => {
        // A touch can transfer implicit capture from a node to the viewport.
        if (name === "lostpointercapture" && e.target !== viewport) return;
        if (e.pointerId === drag?.pointer) drag = null;
      });
    }
    draw();
  }

  globalThis.BraindropGraph = { mount };
})();
