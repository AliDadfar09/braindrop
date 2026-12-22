import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const script = readFileSync(new URL("../src/ui/graph.js", import.meta.url), "utf8");

// Exercise the standalone asset through the same DOM boundary as the dashboard.
function mount(graph, options) {
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.children = [];
      this.className = "";
    }
    setAttribute(key, value) { this[key === "class" ? "className" : key] = String(value); }
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    all() { return [this, ...this.children.flatMap(n => n.all())]; }
    addEventListener(type, fn) { this[type] = fn; }
    focus() { document.activeElement = this; }
    hasPointerCapture(id) { return this.capture === id; }
    setPointerCapture(id) { this.capture = id; }
    getScreenCTM() { return { a: 1, d: 1 }; }
  }
  const document = { createElement: tag => new Element(tag), createElementNS: (_, tag) => new Element(tag) };
  const context = { document };
  runInNewContext(script, context);
  const root = new Element("div");
  context.BraindropGraph.mount(root, graph, options);
  const find = cls => root.all().filter(n => n.className.split(" ").includes("repo-" + cls));
  const label = name => root.all().find(n => n["aria-label"] === name);
  return { document, root, find, label };
}

const key = key => ({ key, preventDefault() {}, stopPropagation() {} });
const file = path => ({ path, scope: "runtime" });
const link = (from, to) => ({ from, to });
const sample = {
  nodes: [file("app.js"), file("lib/a.js"), file("lib/b.js"), file("orphan.js"), { path: "unit.js", scope: "test" }],
  edges: [link("unit.js", "app.js"), link("app.js", "lib/a.js"), link("app.js", "lib/a.js"),
    link("lib/a.js", "lib/b.js"), link("lib/b.js", "lib/a.js"), link("orphan.js", "missing.js")],
  cycles: [["lib/a.js", "lib/b.js"]],
};

test("graph keeps isolated modules and cycles, deduplicates edges and safely renders paths", () => {
  const path = '<img src=x>.js';
  const { root, find, label } = mount({
    ...sample, nodes: [...sample.nodes, file(path)], edges: [...sample.edges, link(path, path)],
  }, { selected: "lib/a.js" });
  assert.doesNotMatch(script, /innerHTML|insertAdjacentHTML/);
  assert.equal(root.all().some(n => n.tag === "img"), false);
  assert.equal(label(path).children[0].textContent, path);
  assert.equal(find("node").length, 6);
  assert.equal(new Set(find("node").map(n => n.transform)).size, 6);
  assert.equal(find("edge").length, 5);
  for (const edge of find("edge")) assert.doesNotMatch(edge.d, /undefined|NaN|Infinity/);
  assert.equal(find("edge").filter(n => n.className.includes("active")).length, 3);
  assert.match(label("lib/b.js").className, /is-cycle/);
  assert.match(label("unit.js").className, /is-test/);
  assert.match(find("degree")[0].textContent, /Circular import/);
  assert.equal(label("lib/a.js")["aria-pressed"], "true");
  const before = find("node").map(n => n.transform);
  label("orphan.js").click();
  assert.deepEqual(find("node").map(n => n.transform), before);
  label("Neighbors").click();
  assert.equal(find("node").length, 1);
  assert.equal(find("edge").length, 0);
  label("Neighbors").click();
  assert.equal(find("node").length, 6);
});

test("search, keyboard navigation and inspection follow the current module", () => {
  let selected;
  const { document, find, label } = mount(sample, { onSelect: path => { selected = path; } });
  const search = label("Find a module");
  search.value = "LIB/";
  search.input();
  assert.equal(find("current")[0].textContent, "lib/a.js");
  assert.equal(find("result")[0].textContent, "1 / 2");
  search.keydown(key("Enter"));
  label("Inspect module").click();
  assert.equal(selected, "lib/b.js");
  search.value = "unmatched";
  search.input();
  assert.equal(find("result")[0].textContent, "No matches");
  assert.equal(label("Next match").disabled, true);
  label("lib/b.js").keydown(key("ArrowRight"));
  assert.equal(document.activeElement, label("orphan.js"));
  document.activeElement.keydown(key("Enter"));
  assert.equal(document.activeElement, label("orphan.js"));
  assert.equal(find("current")[0].textContent, "orphan.js");
  assert.equal(search.value, "");
});

test("zoom, keyboard and drag panning, and fitting update the SVG camera", () => {
  const { find, label } = mount(sample);
  const view = find("viewport")[0];
  const initial = view.viewBox;
  label("Zoom in").click();
  const zoomed = view.viewBox;
  assert.notEqual(initial, zoomed);
  assert.equal(find("scale")[0].textContent, "135%");
  view.keydown(key("ArrowRight"));
  assert.notEqual(zoomed, view.viewBox);
  view.keydown(key("0"));
  assert.equal(view.viewBox, initial);
  const down = { isPrimary: true, button: 0, pointerId: 1, clientX: 75, clientY: 120 };
  view.pointerdown(down);
  view.pointermove({ ...down, clientX: 125 });
  const moved = view.viewBox;
  view.lostpointercapture({ ...down, target: find("node")[0] });
  view.pointermove({ ...down, clientX: 145 });
  view.pointerup(down);
  assert.notEqual(view.viewBox, moved);
  assert.notEqual(view.viewBox, initial);
  label("Fit graph").click();
  assert.equal(view.viewBox, initial);
  for (let i = 0; i < 10; i++) label("Zoom out").click();
  assert.equal(label("Zoom out").disabled, true);
});

test("large maps cap drawing, group every folder and keep every module searchable", () => {
  const nodes = Array.from({ length: 552 }, (_, i) => file("dir" + i + "/index.js"));
  const edges = nodes.slice(1).map(n => link(nodes[0].path, n.path));
  const { find, label } = mount({ nodes, edges });
  assert.equal(find("node").length, 500);
  assert.equal(find("edge").length, 499);
  label("Folder overview").click();
  assert.equal(find("node").length, 40);
  assert.equal(find("edge").length, 39);
  assert.match(find("counts")[0].textContent, /552 modules in 40 groups/);
  assert.ok(label("Other folders · 513"));
  const search = label("Find a module");
  search.value = "dir551/";
  search.input();
  assert.equal(find("current")[0].textContent, nodes[551].path);
  assert.equal(find("node").length, 2);
  assert.equal(find("edge").length, 1);
});

test("dense maps preserve selected links within the edge budget, even without cycle data", () => {
  const nodes = Array.from({ length: 50 }, (_, i) => file(i + ".js"));
  const edges = nodes.flatMap(a => nodes.filter(b => a !== b).map(b => link(a.path, b.path)));
  const { find } = mount({ nodes, edges }, { selected: "49.js" });
  assert.equal(find("edge").length, 2000);
  assert.equal(find("edge").filter(n => n.className.includes("active")).length, 98);
  assert.equal(find("node").length, 50);
});

test("long chains wrap across rows and search zooms to a readable node on a phone", () => {
  const nodes = Array.from({ length: 90 }, (_, i) => file(i + ".js"));
  const edges = nodes.slice(1).map((n, i) => link(nodes[i].path, n.path));
  const { find, label } = mount({ nodes, edges });
  const view = find("viewport")[0];
  const [, , width, height] = view.viewBox.split(" ").map(Number);
  assert.ok(width / height < 4);
  assert.equal(new Set(find("node").map(n => n.transform)).size, 90);
  assert.equal(find("edge").length, 89);
  view.clientWidth = 320;
  view.clientHeight = 360;
  const search = label("Find a module");
  search.value = "89.js";
  search.input();
  assert.ok(Number(view.viewBox.split(" ")[2]) <= 321);
  assert.equal(find("current")[0].textContent, "89.js");
});

test("empty scans show an explanation without a graph", () => {
  const { find, root } = mount({ nodes: [], edges: [] });
  assert.equal(find("viewport").length, 0);
  assert.ok(root.all().some(n => /No modules/.test(n.textContent)));
});
