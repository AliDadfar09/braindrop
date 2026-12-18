import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanTextForModels, scanModelRefs } from "../src/lib/models.js";
import { scanTextForEnvVars, parseEnvFile, scanEnvVars } from "../src/lib/envscan.js";

// ---------- models ----------
test("scanTextForModels: families + HF datasets detected", () => {
  const r = scanTextForModels(`const m1 = "claude-sonnet-4-5";\nmodel: gpt-4o\nllama-3.3-70b-instruct via meta-llama/Llama-3.3-70B-Instruct\nds = load_dataset("timdettmers/openassistant-guanaco")`);
  const fams = Object.fromEntries(r.families.map((f) => [f.id, f]));
  assert.ok(fams.claude && fams.gpt && fams.llama, `expected claude/gpt/llama, got ${r.families.map((f) => f.id).join(",")}`);
  assert.match(r.datasets.join(","), /timdettmers\/openassistant-guanaco/);
});

test("scanTextForModels: plain prose → nothing", () => {
  const r = scanTextForModels("# My App\nA Next.js todo app with express and sqlite. Nothing to see here.");
  assert.equal(r.families.length, 0);
  assert.equal(r.datasets.length, 0);
});

test("scanModelRefs: walks a tmpdir fixture (depth cap + ext filter)", () => {
  const dir = mkdtempSync(join(tmpdir(), "bd-models-"));
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(join(dir, "src", "ai.ts"), 'const model = "mistral-small-latest"; // llm\n');
  writeFileSync(join(dir, "notes.txt"), "claude-opus-4-1 mentioned in a non-scanned ext");
  const r = scanModelRefs(dir);
  assert.equal(r.filesScanned, 1, "only .ts counts");
  assert.ok(r.families.some((f) => f.id === "mistral"));
});

// ---------- envscan ----------
test("scanTextForEnvVars: JS dot/bracket + Python forms", () => {
  const js = scanTextForEnvVars(`const a = process.env.DATABASE_URL;\nconst b = process.env["SESSION_SECRET"];\nprocess.env.lowercase_ignored`);
  assert.deepEqual(js.sort(), ["DATABASE_URL", "SESSION_SECRET"]);
  const py = scanTextForEnvVars(`import os\nx = os.environ["REDIS_URL"]\ny = getenv("OPENAI_API_KEY")`);
  assert.deepEqual(py.sort(), ["OPENAI_API_KEY", "REDIS_URL"]);
});

test("parseEnvFile: comments, quotes, junk lines", () => {
  const out = parseEnvFile(`# comment\nA=1\nB="quoted value"\nBAD LINE NO EQUALS\nC='single'\n`);
  assert.deepEqual(out, { A: "1", B: "quoted value", C: "single" });
});

test("scanEnvVars: cross-reference missing vs provided (tmpdir fixture)", () => {
  const dir = mkdtempSync(join(tmpdir(), "bd-env-"));
  writeFileSync(join(dir, ".env.local"), `ANTHROPIC_API_KEY=sk-real\n`);
  writeFileSync(join(dir, "app.ts"), `const db = process.env.DATABASE_URL;\nconst k = process.env.ANTHROPIC_API_KEY;\nconst n = process.env.NOT_SET_ANYWHERE;`);
  const r = scanEnvVars(dir);
  assert.equal(r.envFileFound, ".env.local");
  assert.deepEqual([...r.provided].sort(), ["ANTHROPIC_API_KEY"]);
  assert.ok(r.missing.includes("DATABASE_URL") && r.missing.includes("NOT_SET_ANYWHERE"));
  assert.ok(!r.missing.includes("ANTHROPIC_API_KEY"), "provided var must not be missing");
});

// ---------- lockfile + stack live in parsers.test.js; gitFacts smoke here (needs real repo) ----------
test("gitFacts: age date, contributors count, churn shape on this very repo", async () => {
  const { gitFacts } = await import("../src/lib/analyze.js");
  const root = new URL("..", import.meta.url).pathname;
  const f = gitFacts(root);
  assert.match(f.firstCommitDate || "", /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(f.contributors >= 1);
  assert.ok(Array.isArray(f.churn)); // may be empty on a fresh clone — shape only
});
