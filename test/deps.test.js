import { test } from "node:test";
import assert from "node:assert/strict";
import { extractDeps } from "../src/lib/deps.js";

test("extracts and merges runtime + dev deps", () => {
  const out = extractDeps({ dependencies: { a: "^1" }, devDependencies: { a: "*", b: "^2" } });
  assert.equal(out.length, 2);
  assert.deepEqual(out.map((d) => d.name), ["a", "b"]); // sorted
  assert.equal(out[0].type, "runtime"); // 'a' wins runtime over dev
  assert.equal(out[1].type, "dev");
});

test("empty / junk manifests → []", () => {
  assert.deepEqual(extractDeps({}), []);
  assert.deepEqual(extractDeps(null), []);
});
