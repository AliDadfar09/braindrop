import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { existsSync, realpathSync, mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createScanner, version } from "../src/lib/project.js";

const cli = fileURLToPath(new URL("../src/index.js", import.meta.url));
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "bd-cli-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const put = (path, body) =>
    writeFileSync(join(dir, path), typeof body === "string" ? body : JSON.stringify(body));
  const get = (path) => readFileSync(join(dir, path), "utf8");
  const run = (...args) =>
    spawnSync(process.execPath, [cli, ...args], { encoding: "utf8", cwd: dir, env: { PATH: process.env.PATH } });
  const json = (status, ...args) => {
    const result = run(...args, "--json");
    assert.equal(result.status, status, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
  return { dir, put, get, run, json };
}
test("deep strict checks the locked child, emits one JSON document and accounts for missing results", (t) => {
  const { put, json } = fixture(t);
  put("package.json", { dependencies: { parent: "1.0.0" } });
  put("package-lock.json", {
    lockfileVersion: 3,
    packages: {
      "node_modules/parent": { version: "1.0.0", license: "MIT" },
      "node_modules/child": { version: "2.0.0", license: "GPL-3.0-only" },
      "node_modules/parent/node_modules/child": { version: "1.0.0", license: "MIT" },
      "node_modules/unknown": { version: "1.0.0" },
    },
  });
  const direct = json(0, "--offline", "--strict");
  assert.equal(direct.deps[0].version, "1.0.0");
  const deep = json(1, "--offline", "--deep", "--strict");
  assert.equal(deep.risks[0].name, "child");
  assert.equal(deep.lockStats.deep.rows.length, 4);
  assert.equal(deep.lockStats.deep.unknown, 1);
  assert.equal(deep.lockStats.deep.ok, 2);
  json(1, "--deep", "--offline", "--fail-unknown");
});
test("deep summaries group verified platform variants while JSON retains every finding", (t) => {
  const { put, get, run, json } = fixture(t);
  const pkg = { version: "1.33.0", license: "MPL-2.0" };
  const platform = { ...pkg, os: ["linux"], cpu: ["x64"], optional: true };
  put("package.json", { name: "demo" });
  put("package-lock.json", {
    lockfileVersion: 3,
    packages: {
      "node_modules/lightningcss-linux-x64-gnu": platform,
      "node_modules/lightningcss": { ...pkg, optionalDependencies: {
        "lightningcss-linux-x64-gnu": pkg.version,
        "lightningcss-linux-x64-musl": pkg.version,
        "lightningcss-plugins": pkg.version,
        "lightningcss-linux-custom": pkg.version,
        "lightningcss-linux-metadata": pkg.version,
        "lightningcss-linux-range": "^1.33.0",
      } },
      "node_modules/lightningcss-linux-x64-musl": platform,
      "node_modules/lightningcss-linux-custom": { ...platform, license: "GPL-3.0-only" },
      "node_modules/lightningcss-plugins": platform,
      "node_modules/lightningcss-linux-metadata": pkg,
      "node_modules/lightningcss-linux-range": platform,
      "node_modules/lightningcss-linux-lookalike": platform,
    },
  });
  const args = ["--offline", "--deep", "--strict", "--fail-unknown"];
  const result = run(...args, "--write");
  assert.equal(result.status, 1);
  for (const text of [result.stdout, get("PROJECT.md")]) {
    assert.match(text, /lightningcss@1\.33\.0.*2 platform variants.*MPL-2\.0.*file-level copyleft/);
    assert.doesNotMatch(text, /lightningcss-linux-x64-/);
    assert.match(text, /lightningcss-plugins@/);
    assert.match(text, /lightningcss-linux-lookalike@/);
    assert.match(text, /lightningcss-linux-custom@/);
    assert.match(text, /lightningcss-linux-metadata@/);
    assert.match(text, /lightningcss-linux-range@/);
  }
  const report = json(1, ...args);
  assert.equal(report.lockStats.deep.rows.length, 8);
  assert.equal(report.lockStats.deep.flagged.length, 8);
  assert.equal(report.lockStats.deep.watch, 7);
  assert.equal(report.lockStats.deep.risk, 1);
  assert.equal(report.risks[0].name, "lightningcss-linux-custom");
});

test("help, version, option parsing and offline prompt preview are side-effect free", (t) => {
  const { dir, put, run, json } = fixture(t);
  assert.equal(run("-v").stdout.trim(), version);
  assert.match(run("--help").stdout, /Usage/);
  put("package.json", { scripts: { start: "node app.js --token SECRET_TEST_STRING" } });
  put(".env", "TOKEN=PRIVATE_VALUE");
  const { prompt } = json(0, "--model", "example-model", "--preview-prompt");
  assert.doesNotMatch(prompt, /PRIVATE_VALUE|SECRET_TEST_STRING/);
  assert.ok(!existsSync(join(dir, "PROJECT.md")));
  assert.ok(!existsSync(join(dir, ".braindrop")));
  assert.equal(run("--bad-flag").status, 2);
  const result = json(0, "-w", "--offline", "--model", "example-model", "--llm");
  assert.equal(result.narrative.ok, false);
  assert.ok(result.written);
});
test("managed writes, changes, stale detection and user notes survive multiple scans", (t) => {
  const { dir, put, get, json } = fixture(t);
  put("app.js", 'const model="gpt-4o";');
  put("PROJECT.md", "# Original");
  json(2, "-w", "--offline");
  assert.equal(get("PROJECT.md"), "# Original");
  json(0, "--offline", "-w", "--force");
  assert.match(get("PROJECT.md"), /gpt-4o/);
  put(
    "PROJECT.md",
    get("PROJECT.md").replace("<!-- braindrop:end:lessons -->", "- Lesson here\n<!-- braindrop:end:lessons -->"),
  );
  assert.equal(json(0, "check").stale, false);
  put("app.js", "export const run = 1");
  put("test.js", "import './app.js'");
  assert.equal(json(1, "check").stale, true);
  const diff = json(0, "diff");
  assert.deepEqual(diff.modified, ["app.js"]);
  assert.deepEqual(diff.added, ["test.js"]);
  json(0, "--write", "--offline");
  const md = get("PROJECT.md");
  assert.match(md, /Lesson here/);
  assert.match(md, /# Original/);
  assert.doesNotMatch(md, /gpt-4o/);
  assert.match(md, /```mermaid/);
  assert.deepEqual(json(0, "impact", "app.js").dependents, ["test.js"]);
  assert.equal(json(0, "check").stale, false);
  put(
    "PROJECT.md",
    md.replace("## Architecture", "## My custom heading").replace("Static analysis", "Stale result"),
  );
  assert.equal(json(1, "check").changedReport, true);
  rmSync(join(dir, ".braindrop"), { recursive: true });
  put("PROJECT.md", md);
  assert.equal(json(0, "check").baseline, false);
});
test("watch reuses unchanged inputs and rewrites after a source change", async (t) => {
  const { dir, put } = fixture(t);
  put("main.js", "export const run = () => true;");
  const scan = createScanner(dir, { offline: true, write: true, watch: true });
  assert.ok((await scan()).written);
  const unchanged = await scan();
  assert.equal(unchanged.coverage.reused, 1);
  assert.equal(unchanged.written, undefined);
  put("main.js", "export const run = () => 42;");
  assert.ok((await scan()).written);
});
test("workspace summaries and imports work without querying registries", (t) => {
  const { dir, put, json } = fixture(t);
  mkdirSync(join(dir, "web"));
  put("web/package.json", { name: "web", main: "index.js", dependencies: { express: "4.0.0" } });
  put("web/index.js", "import express from 'express';");
  const web = json(0, "workspaces").find((w) => w.path === "web");
  assert.equal(web.dependencies, 1);
  assert.equal(web.modules, 1);
  assert.equal(web.entrypoints[0].path, "web/index.js");
});
test("invalid markers and symlinks are refused without overwriting the destination", (t) => {
  const { dir, put, get, json } = fixture(t);
  const broken = "<!-- braindrop:start:lessons -->\nKeep me";
  put("PROJECT.md", broken);
  json(2, "-w", "--offline", "--force");
  assert.equal(get("PROJECT.md"), broken);
  rmSync(join(dir, "PROJECT.md"));
  put("other.md", "original");
  symlinkSync(join(dir, "other.md"), join(dir, "PROJECT.md"));
  json(2, "-w", "--offline", "--force");
  assert.equal(get("other.md"), "original");
});
test("depth, locked version changes and managed edits are visible in a fresh checkout", (t) => {
  const { put, json, dir, get } = fixture(t);
  const lock = (version) =>
    put("package-lock.json", {
      lockfileVersion: 3,
      packages: { "node_modules/child": { version, license: "GPL-3.0-only" } },
    });
  lock("1.0.0");
  json(0, "-w", "--offline");
  assert.equal(json(1, "check", "--deep").scopeMissing, true);
  json(0, "-w", "--deep", "--offline");
  assert.equal(json(0, "check", "--deep").stale, false);
  lock("2.0.0");
  const changes = json(0, "diff", "--deep");
  assert.deepEqual(changes.lockedRemoved, ["npm:child@1.0.0"]);
  assert.deepEqual(changes.lockedAdded, ["npm:child@2.0.0"]);
  lock("1.0.0");
  rmSync(join(dir, ".braindrop"), { recursive: true });
  put("PROJECT.md", get("PROJECT.md").replace("GPL", "Modified"));
  assert.equal(json(1, "check").changedReport, true);
});

test("Git ignores apply to descriptions and scripts, proposed fixes require approval and survive a clone", (t) => {
  const { dir, put, get, json } = fixture(t);
  const git = (...args) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Tests",
        "-c",
        "user.email=tests@example.invalid",
        "-c",
        "commit.gpgsign=false",
        "-c",
        "core.hooksPath=/dev/null",
        ...args,
      ],
      { cwd: dir },
    );
  git("init", "--quiet");
  put(".gitignore", "package.json\n.braindrop/\n");
  put("package.json", { description: "private marker", scripts: { test: "ignored task" } });
  git("add", ".gitignore");
  git("commit", "-qm", "fix: use resolved versions");
  const [{ id }] = json(0, "lesson", "suggest");
  assert.doesNotMatch(json(0, "--preview-prompt").prompt, /private marker|ignored task/);
  json(0, "-w", "--offline");
  assert.doesNotMatch(get("PROJECT.md"), /private marker|ignored task|use resolved versions/);
  json(0, "lesson", "approve", id);
  json(0, "-w", "--offline");
  rmSync(join(dir, ".braindrop"), { recursive: true });
  assert.equal(json(0, "lesson", "list")[0].id, id);
  json(0, "-w", "--offline");
  assert.match(get("PROJECT.md"), /use resolved versions/);
});

test("explain previews import evidence without writing or contacting a model", t => {
  const { put, json, dir } = fixture(t);
  put("package.json", { name: "application", scripts: { start: "hidden-command" } });
  put("index.js", 'const pkg = require("./package.json");');
  const { prompt } = json(0, "explain", ".", "--file", "./package.json", "--preview-prompt");
  assert.match(prompt, /index\.js:1 imports package\.json/);
  assert.doesNotMatch(prompt, /hidden-command/);
  assert.equal(existsSync(join(dir, "PROJECT.md")), false);
  assert.match(json(2, "explain", "--file", "../missing.js", "--preview-prompt").error, /Choose a module/);
  assert.match(json(2, "explain", "--provider", "openai").error, /local LM Studio/);
  assert.match(json(2, "serve", "--llm", "--provider", "custom").error, /local LM Studio/);
  assert.equal(json(1, "explain", "--base-url", "https://example.org/v1").ok, false);
});

test("static explanations work without keys, providers, or writes, including with --file", t => {
  const { dir, put, get, json, run } = fixture(t);
  put("package.json", { main: "index.js", description: "Simple calculator." });
  put("index.js", 'import { add } from "./math.js";');
  put("math.js", "export const add = (a,b) => a+b;");
  const whole = json(0, "explain");
  assert.equal(whole.provider, "static");
  assert.match(whole.text, /Simple calculator.*\n.*\nStart with index.js/);
  const focus = json(0, "explain", "--file", "./math.js", "--offline");
  assert.match(focus.text, /exports add.*index.js/);
  assert.equal(run("explain", "--file", "../outside").status, 2);
  assert.equal(existsSync(join(dir, "PROJECT.md")), false);
  assert.equal(existsSync(join(dir, ".braindrop")), false);
  const report = json(0, "--offline", "--write");
  assert.match(get("PROJECT.md"), /Reading guide/);
  assert.ok(get("PROJECT.md").includes(report.health.score + "/100"));
  assert.ok(report.complexity && report.unused);
});

test("standalone exports escape script data, skip private values and keep a report current", t => {
  const { dir, put, get, json, run } = fixture(t);
  put("package.json", { description: "</script><script>alert('unsafe')</script> $&", scripts: { start: "hidden-command" } });
  put("main.js", "const message = 'private-source'; const a = process.env.TEST_TOKEN;");
  put(".env", "TEST_TOKEN=private-value");
  json(0, "--write", "--offline");
  const exported = json(0, "export", "--output", "project.html");
  assert.equal(exported.output, join(realpathSync(dir), "project.html"));
  const html = get("project.html");
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /private-value|private-source|hidden-command|<script>alert|<script src=|<link rel="stylesheet"/);
  assert.ok(!html.includes(dir));
  const snapshot = JSON.parse(html.match(/id="snapshot">([^<]+)<\/script>/)[1]);
  assert.equal(snapshot.canExplain, false);
  assert.equal(snapshot.canPick, false);
  assert.equal(snapshot.projects, undefined);
  assert.match(snapshot.signals.description, /<script>alert.*\$&/);
  assert.equal(run("check").status, 0);
  assert.equal(run("export", "--output", "project.html").status, 2);
  assert.equal(run("export", "--force", "--output", "project.html").status, 0);
  assert.equal(run("export", "--force", "--output", "main.js").status, 2);
  symlinkSync("main.js", join(dir, "trap.html"));
  assert.equal(run("export", "--force", "--output", "trap.html").status, 2);
  assert.match(get("main.js"), /private-source/);
});

test("remote operations reject invalid URLs, offline requests and writes before checkout", t => {
  const { json } = fixture(t);
  const url = "https://github.com/owner/repo";
  for (const args of [[url, "--offline"], ["serve", url, "--offline"], ["export", url, "--offline"]])
    assert.match(json(2, ...args).error, /network access/);
  for (const args of [[url, "--write"], ["watch", url], ["lesson", "list", url]])
    assert.match(json(2, ...args).error, /temporary/);
  assert.match(json(2, "https://github.com/team/repo/tree/main").error, /public repository URL/);
  assert.match(json(2, "serve", ...Array(9).fill(".")).error, /eight/);
});
