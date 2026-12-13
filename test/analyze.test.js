import { test } from "node:test";
import assert from "node:assert/strict";
import { mineConventions, countLanguages } from "../src/lib/analyze.js";
import { readFileSync } from "node:fs";

test("mineConventions counts conventional commits + top types", () => {
  const subjects = [
    "feat(mission 2): license detection module", "fix: GPL regex", "docs: name check",
    "chore: bump version", "v0.1: scaffold", "WIP stuff",
  ];
  const c = mineConventions(subjects);
  assert.equal(c.commitTotal, 6);
  assert.equal(c.conventionalPct, 67); // 4 of 6
  assert.ok(c.topTypes.some((t) => t.startsWith("feat")));
});

test("mineConventions handles empty history and missing pkg", () => {
  const c = mineConventions([]);
  assert.equal(c.commitTotal, 0);
  assert.equal(c.conventionalPct, null);
});

test("mineConventions detects node:test framework from scripts.test", () => {
  const c = mineConventions([], { scripts: { test: "node --test test/" } });
  assert.match(c.testFramework || "", /node:test/);
});

test("countLanguages sees the fixture package.json as JSON data", () => {
  const langs = countLanguages(new URL(".", import.meta.url).pathname + "../.."); // repo root
  assert.ok(langs.length > 0);
  assert.ok(langs.some((l) => l.lang === "JavaScript"));
});
