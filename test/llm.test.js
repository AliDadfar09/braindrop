import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, pickProvider } from "../src/lib/llm.js";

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
  const r = await callLLM("prompt", {}); // env injected, empty
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no-key");
});
