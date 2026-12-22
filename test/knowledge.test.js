import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addKnowledge, listKnowledge, reviewKnowledge, importAgentMemory, exportAgentMemory } from "../src/lib/knowledge.js";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bd-knowledge-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("legacy Markdown lessons and structured project decisions remain available together", (t) => {
  const root = fixture(t);
  assert.deepEqual(listKnowledge(root), []);
  assert.equal(existsSync(join(root, ".braindrop")), false, "reading must not create state");
  const markdown = "<!-- braindrop:start:lessons -->\n> help\n<!-- agent-lessons -->\n- 2026-12-13: Verify imports.\n<!-- braindrop:end:lessons -->";
  writeFileSync(join(root, "PROJECT.md"), markdown);
  const decision = { content: "Use SQLite", kind: "decision", commit: "1234321" };
  const record = addKnowledge(root, decision);
  assert.equal(record.commit, decision.commit);
  assert.equal(record.status, "approved");
  assert.equal(record.source, "cli");
  assert.ok(Number.isFinite(Date.parse(record.date)));
  assert.deepEqual(addKnowledge(root, decision), record, "retry must not duplicate");
  const approved = listKnowledge(root);
  assert.equal(approved.length, 2);
  assert.equal(approved[0].date, "2026-12-13");
  assert.equal(approved[0].source, "PROJECT.md");
  assert.equal(readFileSync(join(root, "PROJECT.md"), "utf8"), markdown);
  assert.throws(() => addKnowledge(root, { content: "<!-- braindrop:start:lessons -->" }), /reserved/);
});

test("MCP suggestions require review and cannot overwrite an approved decision on retry", (t) => {
  const root = fixture(t);
  const data = { content: "Run local tests", pending: true, source: "mcp" };
  const a = addKnowledge(root, data);
  const b = addKnowledge(root, { ...data, content: "A rejected proposal" });
  assert.equal(listKnowledge(root).length, 0);
  assert.equal(listKnowledge(root, { pending: true }).length, 2);
  const approved = reviewKnowledge(root, a.id);
  assert.equal(approved.status, "approved");
  assert.equal(reviewKnowledge(root, b.id, false).status, "rejected");
  assert.throws(() => reviewKnowledge(root, a.id), /No pending/);
  assert.equal(addKnowledge(root, data).status, "approved");
  assert.deepEqual(listKnowledge(root), [approved]);
  assert.equal(listKnowledge(root, { pending: true }).length, 0);
});

test("project-scoped AgentMemory import filters stale, private and unrelated data and queues only new records", (t) => {
  const root = fixture(t);
  const opts = { project: "demo" };
  const sample = { id: "mem_1", project: "demo", type: "architecture", content: "Use local models", createdAt: "2026-12-02T00:00:00Z" };
  const archive = {
    memories: [
      sample, { ...sample, content: "private", agentId: "other" }, { ...sample, content: "wrong", project: "other-project" },
      { ...sample, content: "deleted", deleted: true }, { ...sample, content: "old", isLatest: false },
      { ...sample, content: "stale", forgetAfter: "2000-01-01T00:00:00Z" },
    ],
    lessons: [{ project: "demo", id: "lsn_1", content: "Keep this." }],
    observations: { demo: [{ content: "raw session data" }] },
  };
  assert.throws(() => importAgentMemory(root, archive, { project: "../other" }), /stable/);
  assert.throws(() => importAgentMemory(root, {}, opts), /AgentMemory/);
  assert.deepEqual(importAgentMemory(root, archive, opts), { imported: 2, skipped: 5 });
  assert.deepEqual(listKnowledge(root), []);
  const [a, b] = listKnowledge(root, { pending: true });
  assert.equal(a.kind, "decision");
  assert.equal(Date.parse(a.date), Date.parse(sample.createdAt));
  assert.equal(a.source, "agentmemory:demo:mem_1");
  assert.equal(b.kind, "lesson");
  reviewKnowledge(root, a.id, false);
  reviewKnowledge(root, b.id, true);
  assert.deepEqual(importAgentMemory(root, archive, opts), { imported: 0, skipped: 7 });
  assert.equal(listKnowledge(root).length, 1);
  assert.equal(listKnowledge(root, { pending: true }).length, 0);
  addKnowledge(root, { content: "Our local decision", kind: "decision" });
  addKnowledge(root, { content: "Our unreviewed lesson", pending: true });
  assert.deepEqual(exportAgentMemory(root, opts), [
    { name: "memory_save", arguments: { project: "demo", type: "architecture", content: "Our local decision" } },
  ]);
});

test("corrupt stores are left intact, locks are released, and linked state is refused", (t) => {
  const root = fixture(t), dir = join(root, ".braindrop");
  mkdirSync(dir);
  const store = join(dir, "knowledge.json");
  writeFileSync(store, "{broken");
  assert.throws(() => addKnowledge(root, { content: "Oops" }));
  assert.equal(readFileSync(store, "utf8"), "{broken");
  assert.equal(existsSync(join(dir, ".knowledge.lock")), false);
  rmSync(store);
  symlinkSync("elsewhere", store);
  assert.throws(() => addKnowledge(root, { content: "Oops" }), /regular/);
  const another = fixture(t);
  symlinkSync(dir, join(another, ".braindrop"), "dir");
  assert.throws(() => listKnowledge(another), /Unsafe/);
});
