import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeImpact, buildArchitecture, renderArchitecture } from "../src/lib/architecture.js";

const file = (path, text, scope = "runtime") => ({ path, text, scope });
const graphOf = (...files) => buildArchitecture(".", files);
const node = (graph, path) => graph.nodes.find(n => n.path === path);

test("explicit CSS imports resolve to stylesheet leaves with reverse impact", () => {
  const g = graphOf(
    file("app.tsx", 'import "./theme.css";\nimport "./missing.css";\nimport "./unused";'),
    file("theme.css", '@import "./other.css"; /* require("pg") */'),
    file("other.css", "body { color: red }"), file("unused.css", ""),
    file("missing.css.js", ""),
  );
  assert.deepEqual(node(g, "theme.css"), { path: "theme.css", scope: "asset", language: "CSS", exports: [] });
  assert.equal(node(g, "other.css"), undefined);
  assert.equal(node(g, "unused.css"), undefined);
  assert.deepEqual(g.edges, [{ from: "app.tsx", to: "theme.css", line: 1, kind: "import" }]);
  assert.deepEqual(analyzeImpact(g, "theme.css").dependents, ["app.tsx"]);
  assert.deepEqual(g.unresolved.map(r => r.specifier), ["./missing.css", "./unused"]);
  assert.deepEqual(g.databases, []);
});

test("relative imports into skipped node_modules are separate from missing local files", () => {
  const g = graphOf(file("tools/test.mjs", 'import "../ui/node_modules/playwright/index.mjs";\nimport "./node_modules-backup/demo.js";'));
  assert.deepEqual(g.excludedImports, [{ path: "tools/test.mjs", line: 1,
    specifier: "../ui/node_modules/playwright/index.mjs", reason: "Excluded dependency directory" }]);
  assert.deepEqual(g.edges, []);
  assert.deepEqual(g.unresolved.map(r => r.specifier), ["./node_modules-backup/demo.js"]);
  assert.match(renderArchitecture(g), /Excluded imports[\s\S]*playwright\/index.mjs[\s\S]*tools\/test.mjs:1/);
});

test("JSON imports become data leaves with reverse impact and no retained values", () => {
  const g = graphOf(
    file("package.json", '{"name":"example","version":"1.0.0","privateValue":"omit-me"}', "config"),
    file("src/cli.ts", 'const require = createRequire(import.meta.url);\nconst version = require("../package.json").version;'),
    file("test/cli.test.ts", 'import "../src/cli.js";', "test"),
    file("tsconfig.json", "{}", "config"),
    file("package-lock.json", "{}", "config"),
  );
  assert.deepEqual(g.unresolved, []);
  assert.equal(g.nodes.length, 3);
  assert.deepEqual(node(g, "package.json"), { path: "package.json", scope: "config", language: "JSON", exports: [] });
  assert.deepEqual(g.services.map(s => s.name), ["example"]);
  assert.deepEqual(g.edges[0], { from: "src/cli.ts", to: "package.json", line: 2, kind: "require" });
  const impact = analyzeImpact(g, "./package.json");
  assert.equal(impact.found, true);
  assert.deepEqual(impact.dependents, ["src/cli.ts"]);
  assert.deepEqual(impact.affected, ["src/cli.ts", "test/cli.test.ts"]);
  assert.deepEqual(impact.tests, ["test/cli.test.ts"]);
  assert.doesNotMatch(JSON.stringify(g), /omit-me|tsconfig\.json|package-lock\.json/);
});

test("JSON import attributes, assertions, dynamic literals and workspace paths resolve once", () => {
  const g = graphOf(
    file("entry.mjs", `import config from "./config.json" with { type: "json" };
import "./config.json" assert { type: "json" };
import data from "./data.json" assert { type: "json" };
const table = import("./table.json", { with: { type: "json" } });
export { default as pkg } from "@app/lib/package.json" with { type: "json" };
import("./" + key + ".json");`),
    file("config.json", "{}", "config"), file("data.json", "{}", "config"),
    file("table.json", '{"fake":"require(\\"pg\\")"}', "config"),
    file("lib/package.json", '{"name":"@app/lib"}', "config"),
  );
  assert.deepEqual(g.unresolved, []);
  assert.deepEqual(g.edges.map(e => [e.to, e.kind, e.line]), [
    ["config.json", "import", 1], ["data.json", "import", 3],
    ["table.json", "dynamic", 4], ["lib/package.json", "re-export", 5],
  ]);
  assert.deepEqual(g.databases, []);
  assert.deepEqual(g.cycles, []);
  assert.match(renderArchitecture(g), /5 modules\*\* and \*\*4 internal imports/);
});

test("a workspace can declare a JSON entry point without adding its entire manifest", () => {
  const files = [
    file("lib/package.json", '{"name":"@app/lib","exports":"./config.json"}', "config"),
    file("lib/config.json", "{}", "config"),
  ];
  const declared = graphOf(...files);
  assert.deepEqual(declared.nodes.map(n => n.path), ["lib/config.json"]);
  assert.deepEqual(declared.entrypoints.map(e => e.path), ["lib/config.json"]);
  const imported = graphOf(...files, file("run.js", 'require("@app/lib");'));
  assert.deepEqual(imported.edges.map(e => e.to), ["lib/config.json"]);
  assert.match(renderArchitecture(imported), /2 modules\*\* and \*\*1 internal import\*\*/);
});

test("missing and excluded JSON targets stay unresolved across cached scans", () => {
  const fileWithImports = file("run.js", 'require("./missing.json");\nimport "./docs/help.json";\nimport "../external.json";');
  const skipped = [file("docs/help.json", "{}", "docs"), file("../external.json", "{}"), file("missing.json.ts", "")];
  const g = graphOf(fileWithImports, ...skipped);
  assert.deepEqual(g.edges, []);
  assert.deepEqual(g.unresolved.map(r => r.specifier), ["./missing.json", "./docs/help.json", "../external.json"]);
  const found = graphOf(fileWithImports, ...skipped, file("missing.json", "{}", "config"));
  assert.deepEqual(found.edges.map(e => e.to), ["missing.json"]);
  assert.equal(graphOf(fileWithImports, ...skipped).unresolved.length, 3);
  assert.match(renderArchitecture(graphOf(file("entry.js", 'require("./absent.json")'))), /1 module\*\* and \*\*0 internal imports.*1 local reference could not be resolved/);
});

test("only CommonJS infers JSON extensions and JavaScript files keep priority", () => {
  const g = graphOf(
    file("entry.cjs", 'require("./one"); require("./two"); require("./three");'),
    file("other.mjs", 'import "./two";'),
    file("one.js", ""), file("one.json", "{}"), file("two.json", "{}"), file("three/index.json", "{}"),
  );
  assert.deepEqual(g.edges.map(e => e.to), ["one.js", "two.json", "three/index.json"]);
  assert.equal(node(g, "one.json"), undefined);
  assert.deepEqual(g.unresolved, [{ path: "other.mjs", line: 1, specifier: "./two" }]);
});

test("workspace entry points, literal routes and framework/driver imports carry line evidence", () => {
  const g = graphOf(
    file("apps/api/package.json", `{
  "name": "api",
  "bin": { "api": "./src/start.ts" },
  "scripts": { "start": "tsx src/start.ts" }
}`, "config"),
    file("apps/api/src/start.ts", `import express from "express";
import {
  connect
} from "@workspace/data";
const app = express();
app.get("/users/:id", connect);
app.listen(3000);
`),
    file("packages/data/package.json", '{"name":"@workspace/data","exports":{".":{"import":"./src/index.js"}}}', "config"),
    file("packages/data/src/index.ts", 'export { load as connect } from "./db.js";'),
    file("packages/data/src/db.ts", 'import { Client } from "pg"; export async function load() {}'),
  );
  assert.deepEqual(g.entrypoints.map(e => [e.kind, e.line]), [["bin", 3], ["start", 4], ["exports", 1], ["listen", 7]]);
  assert.deepEqual(g.edges.map(e => [e.to, e.line, e.kind]), [
    ["packages/data/src/index.ts", 2, "import"], ["packages/data/src/db.ts", 1, "re-export"],
  ]);
  assert.deepEqual(node(g, "packages/data/src/index.ts").exports, ["connect"]);
  assert.deepEqual(node(g, "packages/data/src/db.ts").exports, ["load"]);
  assert.deepEqual(g.databases, [{ name: "PostgreSQL", path: "packages/data/src/db.ts", line: 1 }]);
  assert.deepEqual(g.frameworks, [{ name: "Express", path: "apps/api/src/start.ts", line: 1 }]);
  assert.deepEqual(g.routes, [{ method: "GET", route: "/users/:id", path: "apps/api/src/start.ts", line: 6 }]);
  assert.equal(g.services.length, 2);
  assert.deepEqual(g.unresolved, []);
  assert.deepEqual(JSON.parse(JSON.stringify(g)), g);
});

test("reverse impact follows direct and transitive imports through a cycle and tests", () => {
  const g = graphOf(
    file("app.js", 'const data = require("./db"); app.post("/save", data.save);'),
    file("db/index.js", 'export * from "./store.js";'),
    file("db/store.js", 'const util = import("../util"); export function save() {}'),
    file("util.js", 'require("./db"); module.exports.later = () => {};'),
    file("test/app.test.js", 'import "../app.js"; app.post("/fake", test); require("sqlite3");', "test"),
    file("test/other.test.js", 'import "node:test";', "test"),
  );
  assert.deepEqual(g.cycles, [["db/index.js", "db/store.js", "util.js"]]);
  assert.deepEqual(node(g, "util.js").exports, ["later"]);
  assert.deepEqual(g.databases, []);
  const result = analyzeImpact(g, "./db/store.js");
  assert.equal(result.found, true);
  assert.deepEqual(result.dependents, ["db/index.js"]);
  assert.deepEqual(result.affected, ["app.js", "db/index.js", "test/app.test.js", "util.js"]);
  assert.deepEqual(result.tests, ["test/app.test.js"]);
  assert.deepEqual(result.routes.map(r => r.route), ["/save"]);
  assert.deepEqual(result.cycles, g.cycles);
  assert.equal(analyzeImpact(g, "absent.js").found, false);
  assert.deepEqual(analyzeImpact(g, "absent.js").affected, []);
});

test("Python src layout, package members, relative imports, CLI scripts and decorated routes", () => {
  const g = graphOf(
    file("api/pyproject.toml", '[project]\nname = "shop"\n[project.scripts]\nshop = "shop.app:main"', "config"),
    file("api/src/shop/app.py", `"""Example:
from shop.never import start
"""
from fastapi import FastAPI
from . import (
  orders,
)
app = FastAPI()
@app.get("/orders")
async def orders_list():
    return orders.fetch()
if __name__ == "__main__":
    main()`),
    file("api/src/shop/orders.py", `from .store import client
import os, psycopg as pg
def fetch():
    return client.query()
class Response:
    def private_method(self):
        pass`),
    file("api/src/shop/store.py", "client = None"),
    file("api/tests/test_orders.py", "from shop.app import orders_list", "test"),
  );
  assert.deepEqual(g.edges.map(e => e.to), ["api/src/shop/orders.py", "api/src/shop/store.py", "api/src/shop/app.py"]);
  assert.deepEqual(node(g, "api/src/shop/app.py").exports, ["orders_list"]);
  assert.deepEqual(node(g, "api/src/shop/orders.py").exports, ["Response", "fetch"]);
  assert.deepEqual(g.entrypoints.map(e => [e.kind, e.line]), [["Python script", 4], ["Python main guard", 12]]);
  assert.equal(g.frameworks[0].name, "FastAPI");
  assert.equal(g.databases[0].name, "PostgreSQL");
  assert.equal(g.routes[0].line, 9);
  assert.deepEqual(analyzeImpact(g, "api/src/shop/store.py").tests, ["api/tests/test_orders.py"]);
});

test("Go package imports, Rust modules and Compose services preserve their boundaries", () => {
  const g = graphOf(
    file("go.mod", "module example.org/orders", "config"),
    file("main.go", 'package main\nimport (\n db "example.org/orders/db"\n "github.com/lib/pq"\n)\nfunc main() {}'),
    file("db/read.go", "package db\nfunc Find() {}"),
    file("db/write.go", "package db\nfunc Save() {}"),
    file("db/write_test.go", "package db\nfunc Test() {}", "test"),
    file("worker/Cargo.toml", '[package]\nname = "worker"', "config"),
    file("worker/src/main.rs", "mod queue;\nfn main() {}"),
    file("worker/src/queue/mod.rs", "pub fn publish() {}"),
    file("worker/Dockerfile", "FROM scratch"),
    file("compose.yaml", "services:\n  worker:\n    build: ./worker\n    environment:\n      FLAG: 1\n  db:\n    image: postgres\nvolumes:\n  dbData:", "config"),
  );
  assert.deepEqual(g.edges.map(e => e.to), ["db/read.go", "db/write.go", "worker/src/queue/mod.rs"]);
  assert.deepEqual(g.entrypoints.map(e => e.kind), ["Go main", "Rust main"]);
  assert.deepEqual(node(g, "db/read.go").exports, ["Find"]);
  assert.deepEqual(node(g, "worker/src/queue/mod.rs").exports, ["publish"]);
  assert.equal(g.databases[0].name, "PostgreSQL");
  assert.deepEqual(g.services.map(s => s.name), ["example.org/orders", "worker", "worker/Dockerfile", "worker", "db"]);
  assert.equal(g.services.at(-1).line, 6);
});

test("ignore comments, strings, computed paths, third-party imports and excluded inputs", () => {
  const g = graphOf(
    file("app.js", `// import x from './bad'
/* require('./bad') */
const sample = "app.get('/bad', foo)";
const doc = \`import "./bad"\`;
const pattern = /require("evil")/;
import("./prefix/" + name);
require(unknown);
import "react";
import "./not-found";
map.get("/bad");
app.get("/api/" + suffix, run);`),
    file("bad.js", "", "generated"), file("example.js", "", "example"),
    file("docs/help.ts", "", "docs"), file("../external.js", ""),
    file("package.json", "malformed", "config"),
  );
  assert.equal(g.nodes.length, 1);
  assert.deepEqual(g.routes, []);
  assert.deepEqual(g.edges, []);
  assert.deepEqual(g.unresolved, [{ path: "app.js", line: 9, specifier: "./not-found" }]);
  assert.deepEqual(g.frameworks.map(f => f.name), ["React"]);
});

test("reports sanitize untrusted names and cap the generated diagram", () => {
  const names = Array.from({ length: 45 }, (_, i) => "module" + i);
  const source = names.map(n => 'import "./' + n + '.js";').join("\n");
  const label = "bad\`\`\`<!-- braindrop:end:architecture -->";
  const g = graphOf(
    file(label + ".js", source + '\napp.listen(3000)'),
    file("package.json", JSON.stringify({ name: label }), "config"),
    ...names.map(n => file(n + ".js", "export const value = 0;")),
  );
  const md = renderArchitecture(g);
  assert.match(md, /```mermaid\nflowchart TD/);
  assert.equal(md.match(/```/g).length, 2);
  assert.ok(!md.includes("<!--"));
  assert.ok(md.match(/ --> /g).length <= 10);
  assert.doesNotMatch(renderArchitecture(graphOf()), /mermaid/);
});

test("long chains and self-imports terminate, with no recursion on graph depth", () => {
  const files = Array.from({ length: 2400 }, (_, i) => file(i + ".js", 'import "./' + Math.max(0, i - 1) + '.js";'));
  const g = graphOf(...files);
  assert.deepEqual(g.cycles, [["0.js"]]);
  assert.equal(analyzeImpact(g, "0.js").affected.length, 2399);
});

test("new files resolve cached modules without duplicate entry points or package self-imports", () => {
  const initial = [
    file("web/index.html", '<!-- <script src="gone.js"></script> -->\n<script src="./start.js" defer></script>'),
    file("web/start.js", 'import "./later";'),
    file("web/gone.js", ""),
    file("app/__main__.py", "from . import task"),
    file("app/__init__.py", "from . import task"),
    file("app/task.py", "pass"),
  ];
  const before = graphOf(...initial);
  const after = graphOf(...initial, file("web/later.js", "export const ready = true;"));
  assert.equal(before.unresolved.length, 1);
  assert.equal(after.unresolved.length, 0);
  assert.deepEqual(after.entrypoints, before.entrypoints);
  assert.deepEqual(after.entrypoints.map(e => [e.path, e.line]), [["web/start.js", 2], ["app/__main__.py", 1]]);
  assert.deepEqual(after.cycles, []);
});

test("TypeScript entry points map explicit package-local output directories and retain declaration lines", () => {
  const g = graphOf(
    file("pkg/package.json", `{
  "name": "library",
  "main": "./dist/index.js",
  "bin": { "run": "./dist/tasks/cli.js" },
  "exports": { ".": { "import": "./dist/public.mjs" } },
  "module": "./dist/node.cjs"
}`, "config"),
    file("pkg/tsconfig.json", '{"compilerOptions":{"rootDir":"./src/","outDir":"./dist/"}}', "config"),
    file("pkg/src/index.ts", "export const ready = 1;"),
    file("pkg/src/tasks/cli.ts", "import '../index.js';"),
    file("pkg/src/public.mts", "export * from './index.js';"),
    file("pkg/src/node.cts", ""),
    file("caller.ts", 'import "library";'),
  );
  assert.deepEqual(g.entrypoints.map(e => [e.kind, e.path, e.line]), [
    ["exports", "pkg/src/public.mts", 5],
    ["main", "pkg/src/index.ts", 3],
    ["module", "pkg/src/node.cts", 6],
    ["bin", "pkg/src/tasks/cli.ts", 4],
  ]);
  assert.ok(g.entrypoints.every(e => e.source === "pkg/package.json" && e.inferredFrom === "pkg/tsconfig.json"));
  assert.ok(g.edges.some(e => e.from === "caller.ts" && e.to === "pkg/src/public.mts"));
  assert.match(renderArchitecture(g), /inferred from .pkg\/tsconfig\.json/);
});

test("entry inference requires unambiguous current source, a matching output path and explicit local options", () => {
  const pkg = file("pkg/package.json", '{"main":"./dist/boot.js"}', "config");
  const config = file("pkg/tsconfig.json", '{"compilerOptions":{"rootDir":"src","outDir":"dist"}}', "config");
  const source = file("pkg/src/boot.ts", "");
  assert.equal(graphOf(pkg, config, source).entrypoints[0].path, source.path);
  for (const fixture of [
    [pkg, source], [pkg, config], [pkg, config, source, file("pkg/src/boot.tsx", "")],
    [pkg, config, file(source.path, "", "test")],
    [pkg, file("tsconfig.json", config.text), source],
    [pkg, file(config.path, "{bad json"), source],
    [pkg, file(config.path, '{"compilerOptions":{"outDir":"dist"}}'), source],
    [pkg, file(config.path, '{"compilerOptions":{"rootDir":"src","outDir":"lib"}}'), source],
    [pkg, file(config.path, '{"compilerOptions":{"rootDir":"src","outDir":"dist","noEmit":true}}'), source],
    [pkg, file(config.path, '{"compilerOptions":{"rootDir":"../src","outDir":"dist"}}'), file("src/boot.ts", "")],
    [file(pkg.path, '{"main":"../dist/boot.js"}'), config, file("dist/boot.js", "")],
    [file(pkg.path, '{"main":"./dist-other/boot.js"}'), config, source],
  ]) assert.deepEqual(graphOf(...fixture).entrypoints, []);
  const existing = graphOf(pkg, config, source, file("pkg/dist/boot.js", ""));
  assert.deepEqual(existing.entrypoints, [{ path: "pkg/dist/boot.js", source: pkg.path, kind: "main", line: 1 }]);
});
