import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initAgents } from "../src/lib/agents.js";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bd-init-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("init preserves existing instructions and respects Cursor frontmatter", (t) => {
  const root = fixture(t);
  writeFileSync(join(root, "AGENTS.md"), "# Instructions\r\nRun tests.");
  assert.deepEqual(initAgents(root), [
    { path: "AGENTS.md", action: "updated" }, { path: "CLAUDE.md", action: "created" },
    { path: ".cursor/rules/braindrop.mdc", action: "created" },
  ]);
  const read = (file) => readFileSync(join(root, file), "utf8");
  const original = read("AGENTS.md");
  assert.match(original, /^# Instructions\r\nRun tests\.\r\n\r\n/);
  assert.match(original, /PROJECT\.md/);
  assert.match(read("CLAUDE.md"), /PROJECT\.md/);
  assert.match(read(".cursor/rules/braindrop.mdc"), /^---\n[\s\S]*alwaysApply: true\n---/);
  assert.ok(initAgents(root).every((r) => r.action === "unchanged"));
  assert.equal(read("AGENTS.md"), original);
});

test("one selected agent only, reject unknown agents", (t) => {
  const root = fixture(t);
  assert.throws(() => initAgents(root, "__proto__"), /Choose/);
  assert.deepEqual(initAgents(root, "claude"), [{ path: "CLAUDE.md", action: "created" }]);
  assert.equal(existsSync(join(root, "AGENTS.md")), false);
});

test("init refuses symlink instruction files and ancestors before editing anything", (t) => {
  const root = fixture(t);
  const external = fixture(t);
  writeFileSync(join(external, "file"), "keep");
  symlinkSync(join(external, "file"), join(root, "CLAUDE.md"));
  symlinkSync(external, join(root, ".cursor"), "dir");
  assert.throws(() => initAgents(root), /Unsafe/);
  assert.throws(() => initAgents(root, "cursor"), /Unsafe/);
  assert.equal(existsSync(join(root, "AGENTS.md")), false);
  assert.equal(readFileSync(join(external, "file"), "utf8"), "keep");
  assert.equal(existsSync(join(external, "rules")), false);
});
