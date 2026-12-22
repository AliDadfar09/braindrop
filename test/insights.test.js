import { test } from "node:test";
import assert from "node:assert/strict";
import { assessHealth, describeArchitecture } from "../src/lib/insights.js";
import { buildArchitecture } from "../src/lib/architecture.js";

const source = (path, text, scope = "runtime") => ({ path, text, scope });
const graph = buildArchitecture(".", [
  source("package.json", '{"bin":"entry.js"}', "config"),
  source("entry.js", 'import {run} from "./lib.js";'),
  source("lib.js", 'import "./config.json"; export function run() {}'),
  source("config.json", '{"secret":"private"}', "config"),
  source("test/lib.js", 'import "../lib.js";', "test"),
]);
function scan() {
  return {
    architecture: graph, coverage: { truncated: false },
    auditCoverage: { complete: true, unknown: 0, issues: [], summary: { risk: 0, watch: 15 } },
    complexity: { files: [{ path: "entry.js" }, { path: "lib.js" }], findings: [] },
    unused: { exports: ["review only"] }, envInfo: { missing: ["OTHER"] },
  };
}
test("reading guide cites declarations and import paths without execution claims or source contents", () => {
  const guide = describeArchitecture(graph, {}, "Application TOKEN=private");
  assert.match(guide.overview.join(" "), /entry.js.*package.json:1/);
  assert.match(guide.overview.join(" "), /entry.js:1 imports lib.js.*config.json/);
  assert.match(guide.overview.join(" "), /2 direct importers/);
  assert.match(guide.modules.find(m => m.path === "lib.js").text, /exports run.*test\/lib.js/);
  assert.doesNotMatch(JSON.stringify(guide), /private/);
  assert.deepEqual(guide, describeArchitecture(graph, {}, "Application TOKEN=private"));
});
test("health counts each affected file once and never treats watch or review suggestions as defects", () => {
  const baseline = scan();
  assert.equal(assessHealth(baseline).score, 100);
  baseline.complexity.findings.push({ path: "entry.js" }, { path: "entry.js" });
  assert.equal(assessHealth(baseline).score, 90);
  baseline.complexity.files.push({ path: "third.js" });
  assert.equal(assessHealth(baseline).score, 93);
  baseline.auditCoverage.complete = false;
  baseline.coverage.truncated = true;
  baseline.auditCoverage.issues = [{ reason: "Incomplete file inventory" }];
  assert.equal(assessHealth(baseline).score, 83);
  baseline.auditCoverage.unknown = 4;
  baseline.auditCoverage.summary.risk = 20;
  const result = assessHealth(baseline);
  assert.equal(result.score, 53);
  assert.equal(result.partial, true);
  assert.equal(result.score, 100 - result.rules.reduce((sum, r) => sum + r.points, 0));
});
test("unmeasurable projects get no score and extreme findings cannot reduce the score below zero", () => {
  const baseline = scan();
  baseline.architecture = buildArchitecture(".", []);
  assert.equal(assessHealth(baseline).score, null);
  baseline.architecture = buildArchitecture(".", [source("a.js", 'import "./b.js";'), source("b.js", 'import "./a.js";')]);
  assert.equal(assessHealth(baseline).score, 85);
  baseline.architecture.unresolved = Array(100);
  baseline.architecture.cycles = Array(100);
  baseline.coverage.truncated = true;
  baseline.auditCoverage.summary.risk = 100;
  baseline.auditCoverage.unknown = 1;
  baseline.complexity.findings = baseline.complexity.files;
  assert.equal(assessHealth(baseline).score, 0);
});
