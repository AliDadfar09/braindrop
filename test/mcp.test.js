import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable, Writable } from "node:stream";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createScanner } from "../src/lib/project.js";
import { listKnowledge } from "../src/lib/knowledge.js";
import { serveMcp } from "../src/lib/mcp.js";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "bd-mcp-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, "package.json"), JSON.stringify({
    name: "app", main: "index.js", dependencies: { demo: "1.0.0" },
  }));
  writeFileSync(join(root, "package-lock.json"), JSON.stringify({
    lockfileVersion: 3, packages: { "node_modules/demo": { version: "1.0.0", license: "GPL-3.0-only" } },
  }));
  writeFileSync(join(root, "index.js"), 'import "./logic.js";');
  writeFileSync(join(root, "logic.js"), 'export const fn = () => "NEVER_SEND_RAW_SOURCE";');
  writeFileSync(join(root, "logic.test.js"), 'import "./index.js";');
  writeFileSync(join(root, ".env"), "KEY=NEVER_SEND_SECRETS");
  return root;
}

const request = (id, method, params) => ({ jsonrpc: "2.0", id, method, params });
const call = (id, name, args = {}) => request(id, "tools/call", { name, arguments: args });
const init = (version = "2025-11-25") => [
  request(1, "initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "fixture", version: "1" } }),
  request(undefined, "notifications/initialized"),
];

async function run(root, messages, extra = {}) {
  const text = messages.map(m => typeof m === "string" ? m : JSON.stringify(m)).join("\n") + "\n";
  const input = Readable.from([text.slice(0, 18), text.slice(18)]);
  let outputText = "";
  const output = new Writable({ write(bytes, encoding, done) { outputText += bytes.toString(); done(); } });
  await serveMcp({ root, version: "1.2.3", scan: createScanner(root, { offline: true, deep: true }), input, output, ...extra });
  assert.doesNotMatch(outputText, /NEVER_SEND_|ERROR_INTERNAL/);
  return outputText.trim().split("\n").map(line => JSON.parse(line));
}

test("MCP negotiates stdio and runs read-only tools against one local project", async (t) => {
  const root = fixture(t);
  const responses = await run(root, [
    ...init(), request(2, "ping"), request(3, "tools/list"), call(4, "get_project_overview"),
    call(5, "get_architecture", { limit: 1 }), call(6, "find_entrypoints"),
    call(7, "get_dependencies", { locked: true }), call(8, "get_risk_report"), call(9, "get_lessons"),
    call(10, "analyze_impact", { path: "logic.js" }), call(11, "find_related_tests", { path: "logic.js" }),
    call(12, "get_recent_changes"), call(13, "record_lesson", { content: "do not store" }),
    call(14, "get_architecture", { offset: 1, limit: 1 }),
  ]);
  const byId = Object.fromEntries(responses.map(r => [r.id, r]));
  const data = id => byId[id].result.structuredContent;
  assert.equal(responses.length, 14);
  assert.equal(byId[1].result.protocolVersion, "2025-11-25");
  assert.deepEqual(byId[2].result, {});
  assert.equal(byId[3].result.tools.length, 9);
  assert.equal(data(4).modules, 3);
  assert.equal(data(5).nodes.length, 1);
  assert.equal(data(5).pagination.nextOffset, 1);
  assert.notEqual(data(5).nodes[0].path, data(14).nodes[0].path);
  assert.equal(data(6).entrypoints[0].path, "index.js");
  assert.equal(data(7).dependencies[0].version, "1.0.0");
  assert.equal(data(8).risks[0].name, "demo");
  assert.deepEqual(data(9).knowledge, []);
  assert.deepEqual(data(10).affected, ["index.js", "logic.test.js"]);
  assert.deepEqual(data(11).tests, ["logic.test.js"]);
  assert.equal(data(12).baseline, false);
  assert.equal(byId[13].error.code, -32602);
  assert.equal(existsSync(join(root, ".braindrop")), false);
});

test("MCP write tool is opt-in and only queues pending suggestions", async (t) => {
  const root = fixture(t);
  const responses = await run(root, [
    ...init(), request(2, "tools/list"),
    call(undefined, "record_lesson", { content: "Notification is not a request" }),
    call(3, "record_lesson", { kind: "decision", content: "A proposed change" }),
    call(4, "record_lesson", { pending: false, content: "Bypass approval" }),
    call(5, "get_lessons"),
  ], { allowRecord: true });
  assert.equal(responses[1].result.tools.length, 10);
  assert.equal(responses[2].result.structuredContent.status, "pending");
  assert.equal(responses[3].error.code, -32602);
  assert.deepEqual(responses[4].result.structuredContent.knowledge, []);
  const pending = listKnowledge(root, { pending: true });
  assert.equal(pending.length, 1);
  assert.equal(pending[0].source, "mcp");
  assert.equal(pending[0].kind, "decision");
});

test("MCP recovers from malformed requests and suppresses internal errors", async (t) => {
  const root = fixture(t);
  const responses = await run(root, [
    "{bad", [], request(0, "tools/list"), ...init("2024-11-05"), request(2, "unknown"),
    call(3, "analyze_impact", { path: "../outside" }), call(4, "get_architecture", { limit: 101 }),
    call(5, "get_lessons"), request(6, "ping"),
  ], { scan: async () => { throw new Error("ERROR_INTERNAL"); } });
  assert.deepEqual(responses.map(r => r.error?.code), [-32700, -32600, -32002, undefined, -32601, -32602, -32602, undefined, undefined]);
  assert.equal(responses[3].result.protocolVersion, "2024-11-05");
  assert.equal(responses[7].result.isError, true);
  assert.deepEqual(responses[8].result, {});
});

test("MCP legacy clients receive JSON text without structuredContent", async (t) => {
  const root = fixture(t);
  const [, callResult] = await run(root, [...init("2025-03-26"), call(2, "get_project_overview")]);
  assert.equal(callResult.result.structuredContent, undefined);
  assert.equal(JSON.parse(callResult.result.content[0].text).modules, 3);
});
