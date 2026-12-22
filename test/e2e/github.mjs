// Opt-in live check of the packed CLI against the public repository's default branch.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli = resolve(process.env.BRAINDROP_CLI || "src/index.js");
const url = "https://github.com/AliDadfar09/braindrop";
const temp = mkdtempSync(join(realpathSync(tmpdir()), "bd-remote-test-"));
try {
  const run = spawnSync(process.execPath, [cli, "scan", url, "--json"], {
    cwd: temp, env: { ...process.env, TMPDIR: temp }, encoding: "utf8",
    timeout: 120_000, maxBuffer: 16 * 1024 * 1024,
  });
  assert.ifError(run.error);
  assert.deepEqual(readdirSync(temp), [], "The CLI left files or a checkout behind");
  assert.doesNotMatch(run.stderr, /(?:^|\n)\s+at |fatal:|Traceback/);
  assert.equal(run.status, 0, run.stderr || run.stdout.slice(0, 300));
  const report = JSON.parse(run.stdout);
  assert.equal(report.target.url, url);
  assert.equal(report.target.name, "braindrop");
  assert.equal(Object.hasOwn(report.target, "path"), false);
  assert.ok(!run.stdout.includes(temp), "A temporary checkout path leaked into the report");
  assert.ok(report.coverage.scanned > 0 && report.architecture.edges.length > 0);
  assert.ok(report.architecture.nodes.some(node => node.path === "src/index.js"));
  console.log("GitHub URL scan passed for", report.coverage.scanned, "files. Temporary checkout removed.");
} finally {
  rmSync(temp, { recursive: true, force: true });
}
