import { test } from "node:test";
import assert from "node:assert/strict";
import { buildArchitecturePrompt, explainArchitecture } from "../src/lib/explain.js";
import { buildArchitecture } from "../src/lib/architecture.js";

const architecture = buildArchitecture(".", [
  { path: "index.js", text: 'import "./db.js";\napp.listen(8080);', scope: "runtime" },
  { path: "db.js", text: 'export const connect = "private-source";', scope: "runtime" },
  { path: "test.js", text: 'import "./index.js";', scope: "test" },
]);
const report = {
  target: { name: "example", path: "/private/root" },
  signals: { description: "DB_PASSWORD=private-value", pkg: { scripts: { start: "private-command" } } },
  architecture, knowledge: [{ content: "private-note" }], envInfo: { used: ["private-env"] },
};
test("architecture evidence excludes raw content and uses the focus module's reverse impact", () => {
  const overview = buildArchitecturePrompt(report);
  assert.match(overview, /index\.js:1 imports db\.js/);
  assert.match(overview, /Most imported source modules.*db\.js/);
  assert.doesNotMatch(overview, /private|test\.js/);
  const prompt = buildArchitecturePrompt(report, "db.js");
  assert.match(prompt, /Focus: db\.js/);
  assert.match(prompt, /Dependent modules: 2/);
  assert.match(prompt, /Related tests.*test\.js/);
  assert.doesNotMatch(prompt, /private/);
  assert.throws(() => buildArchitecturePrompt(report, "../db.js"), /Choose a module/);
});
test("architecture inference is loopback-only, redacted and never follows redirects", async () => {
  let requests = 0;
  const fetchImpl = async (url, init) => {
    requests++;
    assert.equal(url, "http://127.0.0.1:1234/v1/chat/completions");
    assert.equal(init.redirect, "error");
    assert.doesNotMatch(init.body, /private/);
    assert.match(JSON.parse(init.body).messages[0].content, /Focus: db.js/);
    return { ok: true, json: async () => ({ choices: [{ message: { content: "db.js provides storage." } }] }) };
  };
  const opts = { model: "local", file: "db.js", fetchImpl };
  const remote = await explainArchitecture(report, { ...opts, baseUrl: "https://example.org/v1" });
  assert.equal(remote.ok, false);
  assert.equal(requests, 0);
  const result = await explainArchitecture(report, opts);
  assert.equal(result.provider, "lmstudio");
  assert.equal(result.text, "db.js provides storage.");
  assert.equal(requests, 1);
});
