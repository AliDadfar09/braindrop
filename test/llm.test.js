import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, pickProvider, callLLM } from "../src/lib/llm.js";

const data = () => ({
  description: "A demo ATS.",
  signals: { name: "demo", languages: [{ lang: "TypeScript", files: 100 }], topLevel: [{ name: "app/", purpose: "application code" }], pkg: { scripts: { test: "vitest run" } } },
  conventions: { commitTotal: 88, conventionalPct: 40, topTypes: ["feat×3"], testFramework: "Vitest" },
  auditRows: [{ name: "jszip", level: "ok", flags: [] }, { name: "ffmpeg-static", level: "risk", flags: [{ code: "COPYLEFT" }] }],
  hints: ["Python files present but no manifest"],
});

test("buildPrompt includes every signal class + the output contract", () => {
  const p = buildPrompt(data());
  assert.match(p, /Repo: demo/);
  assert.match(p, /TypeScript \(100\)/);
  assert.match(p, /app\/ — application code/);
  assert.match(p, /vitest run/);
  assert.match(p, /Commit style: 40% conventional over last 88/);
  assert.match(p, /Dependency audit: 2 deps, 1 flagged \(ffmpeg-static: COPYLEFT\)/);
  assert.match(p, /Python files present but no manifest/);
  assert.match(p, /Watch-outs/);
});

test("buildPrompt survives empty data without throwing", () => {
  const p = buildPrompt({});
  assert.match(p, /Repo: undefined|Repo:/); // name absent — must not crash; contract lines still present
  assert.match(p, /What this is/);
});

test("pickProvider precedence + model overrides (env injected)", () => {
  assert.equal(pickProvider({}), null); // no keys → null provider (callLLM turns this into a graceful skip)
  assert.equal(pickProvider({ OPENAI_API_KEY: "k" }).model, "gpt-5-mini");
  const a = pickProvider({ ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" });
  assert.equal(a.provider, "anthropic"); // anthropic wins when both set
  assert.equal(pickProvider({ ANTHROPIC_API_KEY: "a", BRAINDROP_LLM_MODEL: "custom-model-9" }).model, "custom-model-9");
});

test("callLLM without a key → graceful no-key result (no throw)", async () => {
  const { callLLM } = await import("../src/lib/llm.js");
  const r = await callLLM("prompt", {}, { rootDir: "/definitely/not/a/repo" }); // no keys anywhere
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no-key");
});

import { parseEnvLines, resolveKey } from "../src/lib/llm.js";

test("parseEnvLines: keys only, quotes stripped", () => {
  const out = parseEnvLines('# comment\nDATABASE_URL=postgres://x\nANTHROPIC_API_KEY="sk-test-anthropic"\nOPENAI_API_KEY=sk-test-openai');
  assert.equal(out.ANTHROPIC_API_KEY, "sk-test-anthropic");
  assert.equal(out.OPENAI_API_KEY, "sk-test-openai");
  assert.ok(!("DATABASE_URL" in out), "non-key vars ignored");
});

test("resolveKey: explicit BRAINDROP_API_KEY wins over env (when not a placeholder)", () => {
  const r = resolveKey("/tmp/nowhere", { BRAINDROP_API_KEY: "explicit-win-key", ANTHROPIC_API_KEY: "sk-ant-x" });
  assert.deepEqual({ key: r.key, source: r.source }, { key: "explicit-win-key", source: "BRAINDROP_API_KEY" });
});

test("resolveKey: falls back to env vars when no explicit key", () => {
  const r = resolveKey("/tmp/nowhere", { OPENAI_API_KEY: "sk-test-openai" });
  assert.equal(r.key, "sk-test-openai"); // verbatim passthrough — input equals output
  assert.equal(r.source, "env OPENAI_API_KEY");
  assert.equal(r.provider, "openai");
});

test("resolveKey: missing dir + empty env → null (no throw)", () => {
  assert.equal(resolveKey("/definitely/not/a/repo", {}), null);
});

test("callLLM with key-less fake provider returns no-key skip", async () => {
  const r = await callLLM("x", {}, { rootDir: "/definitely/not/a/repo" });
  assert.equal(r.ok, false);
  assert.match(r.hint || "", /BRAINDROP_API_KEY/);
});

test("--model override does not crash the no-key path", async () => {
  const r = await callLLM("x", {}, { rootDir: "/definitely/not/a/repo", model: "custom-9" });
  assert.equal(r.ok, false); // skip happens before any request; --model must be inert there
});

import { looksLikePlaceholder } from "../src/lib/llm.js";

test("looksLikePlaceholder catches *** / your_key_here / ellipsis endings", () => {
  assert.equal(looksLikePlaceholder("***"), true);
  assert.equal(looksLikePlaceholder("your-key-here"), true);
  assert.equal(looksLikePlaceholder("sk-ant-api03-..."), true);
  assert.equal(looksLikePlaceholder(""), true);
  for (const ok of ["openai-env-key", "sk-test-openai", "explicit"]) assert.equal(looksLikePlaceholder(ok), false, `false positive: ${ok}`);
});

test("resolveKey skips a *** placeholder and returns null when nothing else exists", () => {
  // the exact ATS field-report case: .env-style value that is just asterisks
  const r = resolveKey("/tmp/nowhere", { ANTHROPIC_API_KEY: "***" });
  assert.equal(r, null);
});

test("resolveKey falls through a placeholder explicit key to a real one", () => {
  const r = resolveKey("/tmp/nowhere", { BRAINDROP_API_KEY: "***", OPENAI_API_KEY: "sk-***" });
  assert.deepEqual({ key: r.key, source: r.source }, { key: "sk-***", source: "env OPENAI_API_KEY" });
});
