import { test } from "node:test";
import assert from "node:assert/strict";
import { buildPrompt, callLLM, parseEnvLines } from "../src/lib/llm.js";

const hostedKeys = { ANTHROPIC_API_KEY: "sk-ant-hosted-anthropic", OPENAI_API_KEY: "sk-hosted-openai" };
const completed = { choices: [{ message: { content: " Completed " } }] };
const ok = (body) => ({ ok: true, json: async () => body });

test("preview includes actual module evidence and no raw env, source or embedded example credentials", () => {
  const prompt = buildPrompt({
    signals: { name: "app", pkg: { scripts: {
      start: 'TOKEN=embeddedSecret node app.js --password "not visible"',
      deploy: "curl -H 'Authorization: Bearer ghp_1234567890123' https://u:password@example.org",
    } } },
    architecture: {
      entrypoints: [{ path: "app.js", source: "package.json", line: 3 }],
      edges: [{ from: "app.js", to: "routes.js", line: 5 }],
      routes: [{ method: "GET", route: "/hello", path: "routes.js", line: 2 }],
      nodes: [{ path: "app.js", text: "source-is-private" }],
    },
    envInfo: { values: { KEY: "env-not-shared" }, missing: ["SECRET"] },
  });
  assert.match(prompt, /app.js via package.json:3/);
  assert.match(prompt, /app.js:5 → routes.js/);
  assert.match(prompt, /GET \/hello in routes.js:2/);
  assert.doesNotMatch(prompt, /embeddedSecret|not visible|ghp_123456|u:password|source-is-private|env-not-shared/);
  assert.ok(buildPrompt({ hints: Array(1000).fill("a".repeat(5000)) }).length < 13_000);
  assert.equal(parseEnvLines(' export OPENAI_API_KEY = "hello"').OPENAI_API_KEY, "hello");
});

test("LM Studio discovers a single model offline and receives only the previewed prompt", async () => {
  const calls = [];
  const result = await callLLM("preview", hostedKeys, {
    provider: "lmstudio", offline: true,
    fetchImpl: async (url, opts) => {
      calls.push([url, opts]);
      return ok(url.endsWith("/models") ? { data: [{ id: "local-model" }] } : completed);
    },
  });
  assert.equal(result.text, "Completed");
  assert.equal(result.provider, "lmstudio");
  assert.equal(result.model, "local-model");
  assert.deepEqual(calls.map(([url]) => url), ["http://127.0.0.1:1234/v1/models", "http://127.0.0.1:1234/v1/chat/completions"]);
  assert.ok(calls.every(([, opts]) => opts.redirect === "error"));
  assert.doesNotMatch(JSON.stringify(calls), /hosted|x-api-key|authorization/);
  assert.deepEqual(JSON.parse(calls[1][1].body).messages, [{ role: "user", content: "preview" }]);
});

test("Ollama uses its native non-streaming endpoint, custom provider sends only dedicated credentials", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push([url, opts]);
    return ok(url.endsWith("/api/chat") ? { message: { content: "local" } } : completed);
  };
  const ollama = await callLLM("prompt", hostedKeys, { provider: "ollama", model: "demo", offline: true, fetchImpl });
  assert.equal(ollama.text, "local");
  assert.equal(calls[0][0], "http://127.0.0.1:11434/api/chat");
  assert.equal(JSON.parse(calls[0][1].body).stream, false);
  const custom = await callLLM("prompt", { ...hostedKeys, BRAINDROP_CUSTOM_API_KEY: "separate" },
    { provider: "custom", model: "demo", baseUrl: "https://example.org/v1/", fetchImpl });
  assert.equal(custom.text, "Completed");
  assert.equal(calls[1][0], "https://example.org/v1/chat/completions");
  assert.equal(calls[1][1].headers.authorization, "Bearer separate");
  assert.doesNotMatch(JSON.stringify(calls), /hosted|x-api-key/);
});

test("offline and provider constraints refuse ambiguous endpoints before fetch", async () => {
  let calls = 0;
  for (const config of [
    { provider: "custom", baseUrl: "http://example.org/v1" },
    { provider: "lmstudio", baseUrl: "https://localhost.example.org/" },
    { provider: "custom", baseUrl: "https://example.org/v1", offline: true },
    { provider: "custom", baseUrl: "https://user:secret@example.org" },
    { provider: "openai", baseUrl: "https://example.org" },
    { provider: "anthropic", offline: true }, { offline: true }, { provider: "__proto__" },
  ]) {
    const response = await callLLM("sample", hostedKeys, { ...config, model: "demo", fetchImpl: async () => { calls++; } });
    assert.equal(response.ok, false);
    assert.doesNotMatch(JSON.stringify(response), /secret|hosted-openai/);
  }
  assert.equal(calls, 0);
});

test("explicit hosted selection isolates keys and provider errors never expose payloads", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push([url, opts]);
    return ok(url.includes("anthropic") ? { content: [{ text: "Anthropic" }] } : completed);
  };
  assert.equal((await callLLM("hello", hostedKeys, { fetchImpl })).text, "Anthropic");
  assert.equal((await callLLM("hello", hostedKeys, { provider: "openai", fetchImpl })).text, "Completed");
  assert.equal(calls[0][1].headers["x-api-key"], hostedKeys.ANTHROPIC_API_KEY);
  assert.equal(calls[1][1].headers.authorization, "Bearer " + hostedKeys.OPENAI_API_KEY);
  const result = await callLLM("hello", hostedKeys, { fetchImpl: async () => { throw new Error("revealed-token"); } });
  assert.equal(result.ok, false);
  assert.doesNotMatch(JSON.stringify(result), /revealed-token/);
  const bad = await callLLM("hello", hostedKeys, { fetchImpl: async () => ok({ content: [{ text: "<!-- braindrop:end:risk -->" }] }) });
  assert.equal(bad.reason, "invalid-output");
});
