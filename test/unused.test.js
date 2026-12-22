import { test } from "node:test";
import assert from "node:assert/strict";
import { analyzeUnused } from "../src/lib/unused.js";
import { buildArchitecture } from "../src/lib/architecture.js";
import { scopeFor } from "../src/lib/inventory.js";

const file = (path, text) => ({ path, text, scope: scopeFor(path) });
const check = (...files) => analyzeUnused(files, buildArchitecture(".", files));

test("reports orphan JS/TS modules and named exports once with line evidence", () => {
  const result = check(
    file("src/main.ts", 'import { active as rename } from "./helpers.js";'),
    file("src/helpers.ts", [
      "export function active() {}",
      "// export function commented() {}",
      'const sample = "export const fake = 0";',
      "export async function leftover() {}",
      "export function internal() {}",
      "internal();",
      "export type Options = {};",
    ].join("\n")),
    file("src/obsolete.ts", "export const a = 1; export const b = 2;"),
    file("src/script.js", "console.log('standalone');"),
  );
  assert.deepEqual(result.files.map(f => f.path), ["src/obsolete.ts"]);
  assert.deepEqual(result.exports.map(({ path, name, line }) => [path, name, line]), [["src/helpers.ts", "leftover", 4]]);
  assert.equal(result.checkedFiles, 2);
  assert.equal(result.checkedExports, 2);
  assert.doesNotMatch(JSON.stringify(result), /standalone|commented|fake|internal|Options/);
});

test("aliases, multiline and repeated imports, tests and mixed path suffixes count as consumers", () => {
  const result = check(
    file("main.ts", 'import {\n  first as renamed,\n  second,\n} from "./api.js";\nimport { third } from "./api";'),
    file("api.ts", ["first", "second", "third", "fourth"].map(n => "export const " + n + " = 1;").join("\n")),
    file("api.test.ts", 'import { fourth } from "./api.js"; export const helper = 1;'),
  );
  assert.equal(result.checkedExports, 4);
  assert.deepEqual(result.files, []);
  assert.deepEqual(result.exports, []);
});

test("opaque imports, re-exports and CommonJS calls prevent speculative export findings", () => {
  for (const source of [
    'import * as api from "./internal";',
    'await import("./internal");',
    'require("./internal");',
    'export { live as publicName } from "./internal";',
    'export * from "./internal";',
    'import { live } from "./internal";\nimport * as api from "./internal.js";',
  ]) {
    const result = check(
      file("index.js", source),
      file("internal.js", "export const live = 1; export const maybe = 2;"),
    );
    assert.deepEqual(result.exports, [], source);
    assert.deepEqual(result.files, [], source);
  }
});

test("recognizes public entry points, package subpaths, launch scripts, tests and framework conventions", () => {
  const result = check(
    file("package.json", JSON.stringify({
      main: "entry-code.js",
      exports: { "./api": { import: "./dist/api.js", require: "./legacy.cjs" } },
      scripts: { cleanup: "node jobs/cleanup.js" },
    })),
    file("index.html", '<script src="./boot.js"></script>'),
    file("src/main.ts", 'import { one } from "./api.js";'),
    file("src/api.ts", "export const one = 1; export const two = 2;"),
    file("entry-code.js", "export function publicEntry() {}"),
    file("boot.js", "export const started = true;"),
    file("legacy.cjs", "module.exports = {};"),
    file("jobs/cleanup.js", "export const cleanup = true;"),
    file("custom-launch.js", "#!/usr/bin/env node\nexport const cli = 1;"),
    file("custom-routes.js", 'app.get("/orders", handler); export const handler = 1;'),
    file("nested/pages/orphan.ts", "export default function Page() {}"),
    file("server/app/dashboard/page.tsx", "export const metadata = {};"),
    file("vitest.config.ts", "export default {};"),
    file("src/icons.stories.tsx", "export const Blue = 1;"),
    file("tests/fixture.ts", "export const unused = 1;"),
    file("src/billing.py", "def exposed():\n  pass"),
    file("src/orders.go", "func Orders() {}"),
    file("src/settings.rs", "pub fn unused() {}"),
  );
  assert.deepEqual(result.files, []);
  assert.deepEqual(result.exports, []);
});

test("unknown dynamic loading suppresses suggestions in that workspace only", () => {
  for (const source of [
    'import("./" + plugin);',
    'require(config.path);',
    'import.meta.glob("./*.ts");',
    'require.context("./");',
    'import(`./${name}.js`);',
  ]) {
    const result = check(
      file("a/package.json", '{"name":"a"}'),
      file("a/index.js", source),
      file("a/provider.js", "export const plugin = true;"),
      file("b/package.json", '{"name":"b"}'),
      file("b/unlinked.ts", "export const unused = 1;"),
    );
    assert.equal(result.skippedDynamic, 1, source);
    assert.deepEqual(result.files.map(row => row.path), ["b/unlinked.ts"]);
  }
});

test("file hints protect aliases, JSON globs stay separate and unresolved references remain uncertain", () => {
  const result = check(
    file("index.ts", [
      'import { login } from "@/auth";',
      'import "./unresolved/billing.ts";',
      'const evidence = import.meta.glob<Report>("../docs/*.json");',
      'const sample = "import(fake)";',
      '// require(dynamic);',
    ].join("\n")),
    file("src/auth.ts", "export const login = true;"),
    file("src/billing.ts", "export const possible = true;"),
    file("src/spare.ts", "export const unused = 1;"),
  );
  assert.equal(result.skippedDynamic, 0);
  assert.deepEqual(result.files.map(f => f.path), ["src/spare.ts"]);
});

test("watch scans reuse lexical facts but recompute suggestions when importers change", () => {
  const helpers = file("helpers.js", "export const f = 1; export const g = 2;");
  assert.equal(check(helpers).files.length, 1);
  assert.deepEqual(check(file("main.js", 'import { f } from "./helpers";'), helpers).exports.map(e => e.name), ["g"]);
  assert.deepEqual(check(file("main.js", 'import { g } from "./helpers";'), helpers).exports.map(e => e.name), ["f"]);
  assert.equal(check(helpers).files.length, 1);
});

test("separates same-line imports by target and suppresses only ambiguous basename matches", () => {
  const result = check(
    file("main.ts", 'import * as fs from "node:fs"; import { x } from "./utils.js"; import { a } from "./one/other.js"; import { b } from "./two/other.js";'),
    file("utils.ts", "export const x = 1; export const z = 3;"),
    file("one/other.ts", "export const a = 1; export const z = 3;"),
    file("two/other.ts", "export const b = 2; export const y = 4;"),
  );
  assert.deepEqual(result.exports.map(e => [e.path, e.name]), [["utils.ts", "z"]]);
});

test("wildcard package exports, asset entry points and aliases remain protected", () => {
  const result = check(
    file("lib/package.json", '{"exports":{"./*":"./src/*.js"}}'),
    file("lib/src/api.ts", "export const publish = 1;"),
    file("src/auth.ts", "export const login = true; export const logout = false;"),
    file("src/main.ts", 'import { login } from "@/auth";'),
    file("src/test.ts", 'import { logout } from "./auth";'),
    file("src/ui.vue", '<script>import { Sidebar } from "./sidebar";</script>'),
    file("src/sidebar.ts", "export const Sidebar = 1;"),
    file("index.html", '<script type="module" src="/shell.js"></script>'),
    file("src/shell.ts", "export const Shell = 1;"),
  );
  assert.deepEqual(result.files, []);
  assert.deepEqual(result.exports, []);
  assert.equal(result.skippedDynamic, 1);
});
