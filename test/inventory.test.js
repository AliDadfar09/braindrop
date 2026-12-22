import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inventory } from "../src/lib/inventory.js";
import { scanEnvVars } from "../src/lib/envscan.js";
import { scanModelRefs } from "../src/lib/models.js";

function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "bd-files-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const name of ["test", "src", "docs", "services/api"]) mkdirSync(join(dir, name), { recursive: true });
  const put = (name, contents) => writeFileSync(join(dir, name), contents);
  put("test/mock.js", 'const m="gpt-4o"; load_dataset("test/demo"); x=process.env.TEST_VAR');
  put("test/package.json", "{}");
  put("services/api/pyproject.toml", "[project]");
  put("src/run.ts", 'const env=process.env;\nconsole.log(env.DATA_URL); const model="qwen3";');
  put(".env.local", "export DATA_URL=NeverIncludeMe");
  put("PROJECT.md", "claude-opus-4-1");
  put("docs/example.md", "gpt-4o");
  put("LICENSE", "Terms\nNon-commercial use only");
  return dir;
}
test("separate runtime matches from docs, generated output and tests", (t) => {
  const root = setup(t);
  const scan = inventory(root);
  assert.deepEqual(scan.manifestPaths, ["services/api/pyproject.toml"]);
  assert.equal(scan.coverage.skipped.generated, 1);
  const models = scanModelRefs(root, scan);
  assert.deepEqual(models.datasets, []);
  assert.deepEqual(
    models.families.map((f) => f.id),
    ["qwen"],
  );
  assert.equal(models.licenseEvidence[0].flags[0].line, 2);
  assert.ok(models.references.some((r) => r.scope === "docs"));
  assert.ok(!models.references.some((r) => r.path === "PROJECT.md"));
  const vars = scanEnvVars(root, scan);
  assert.deepEqual(
    vars.used.map((r) => r.name),
    ["DATA_URL"],
  );
  assert.deepEqual(vars.used[0].evidence[0], { path: "src/run.ts", line: 2, name: "DATA_URL", scope: "runtime" });
  assert.deepEqual(vars.missing, []);
  assert.ok(!JSON.stringify(vars).includes("NeverIncludeMe"));
});
test("scan limits, symlinks and file reuse are visible", (t) => {
  const root = setup(t);
  symlinkSync(join(root, ".env.local"), join(root, "fake.js"));
  assert.equal(inventory(root, { maxFiles: 1 }).coverage.truncated, true);
  const { files } = inventory(root);
  const { coverage } = inventory(root, { previous: new Map(files.map((f) => [f.path, f])) });
  assert.equal(coverage.reused, files.length);
  assert.equal(coverage.skipped.symlink, 1);
});

test("exact Hugging Face loader IDs retain case and stay out of example matches", (t) => {
  const root = setup(t);
  writeFileSync(join(root, "src", "model.py"), 'from_pretrained("Team/Qwen3-Example")\nload_dataset("Org/Data")');
  const refs = scanModelRefs(root).references;
  assert.ok(refs.some((r) => r.id === "Team/Qwen3-Example" && r.confidence === "high"));
  assert.ok(refs.some((r) => r.id === "Org/Data" && r.kind === "dataset"));
  assert.ok(!refs.some((r) => r.id === "qwen3-example"));
});
