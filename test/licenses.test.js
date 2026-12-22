import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyLicense, flagAIera, groupLicenseFindings, normalizeLicenseField } from "../src/lib/licenses.js";

test("MIT → ok", () => {
  const r = classifyLicense("MIT");
  assert.equal(r.level, "ok");
});

test("legacy object shape { type: 'ISC' } → ok", () => {
  const r = classifyLicense({ type: "ISC", url: "https://…" });
  assert.equal(r.level, "ok");
});

test("Apache-2.0 → ok", () => {
  assert.equal(classifyLicense("Apache-2.0").level, "ok");
});

test("dual license '(MIT OR CC0-1.0)' → ok", () => {
  const r = classifyLicense("(MIT OR CC0-1.0)");
  assert.equal(r.level, "ok");
  assert.match(r.label, /dual-licensed/i);
});

test("GPL-3.0 → risk + COPYLEFT flag", () => {
  const r = classifyLicense("GPL-3.0");
  assert.equal(r.level, "risk");
  assert.ok(r.flags.some((f) => f.code === "COPYLEFT"));
});

test("AGPL-3.0-only → risk + COPYLEFT_STRONG (network clause)", () => {
  const r = classifyLicense("AGPL-3.0-only");
  assert.equal(r.level, "risk");
  assert.ok(r.flags.some((f) => f.code === "COPYLEFT_STRONG"));
});

test("LGPL-2.1 → watch + WEAK_COPYLEFT", () => {
  const r = classifyLicense("LGPL-2.1");
  assert.equal(r.level, "watch");
  assert.ok(r.flags.some((f) => f.code === "WEAK_COPYLEFT"));
});

test("MPL-2.0 is a recognized file-level review, including in license expressions", () => {
  for (const id of ["MPL-2.0", "mpl-2.0", "Mozilla Public License 2.0", "MIT AND MPL-2.0"]) {
    const r = classifyLicense(id);
    assert.equal(r.level, "watch");
    assert.match(r.label, /file-level copyleft/);
    assert.deepEqual(r.flags.map(f => f.code), ["FILE_COPYLEFT"]);
  }
  assert.equal(classifyLicense("MIT OR MPL-2.0").level, "ok");
  assert.equal(classifyLicense("MPL-2.0 AND GPL-3.0-only").level, "risk");
  assert.equal(classifyLicense("MPL-2.0-custom").flags[0].code, "CUSTOM_LICENSE");
});

test("only equivalent platform reviews with the same locked parent are grouped", () => {
  const base = { name: "@org/engine", ecosystem: "npm", source: "package-lock.json", resolution: "locked",
    type: "dev", version: "2.0.0", licenseId: "MPL-2.0", level: "watch", label: "file-level copyleft",
    flags: [{ code: "FILE_COPYLEFT" }] };
  const variant = { ...base, name: "@org/engine-linux-arm64", platformFor: base.name };
  const separate = [
    { name: "@org/engine-lookalike", platformFor: undefined },
    { version: "2.1.0" }, { licenseId: "LGPL-2.1" }, { source: "tools/package-lock.json" },
    { flags: [{ code: "COMMERCIAL_RESTRICTION" }] }, { type: "runtime" }, { ecosystem: "pypi" },
    { resolution: "pinned" }, { level: "risk" }, { level: "unknown" },
  ].map((differences, i) => ({ ...variant, name: base.name + "-other-" + i, ...differences }));
  const rows = [variant, base, ...separate];
  const copy = structuredClone(rows);
  assert.deepEqual(groupLicenseFindings(rows), [{ ...base, variants: [base.name, variant.name] }, ...separate]);
  assert.deepEqual(rows, copy);
  assert.deepEqual(groupLicenseFindings([variant]), [variant]);
  for (const level of ["unknown", "risk", "ok"]) {
    const pair = [{ ...base, level }, { ...variant, level }];
    assert.deepEqual(groupLicenseFindings(pair), pair);
  }
});

test("'SEE LICENSE IN LICENSE.md' → watch + NO_LICENSE_DECLARED", () => {
  const r = classifyLicense("SEE LICENSE IN LICENSE.md");
  assert.equal(r.level, "watch");
  assert.ok(r.flags.some((f) => f.code === "NO_LICENSE_DECLARED"));
});

test("missing / empty license field → watch + NO_LICENSE", () => {
  for (const v of [undefined, null, "", "   "]) {
    const r = classifyLicense(v);
    assert.equal(r.level, "watch");
    assert.ok(r.flags.some((f) => f.code === "NO_LICENSE"), `expected NO_LICENSE for ${JSON.stringify(v)}`);
  }
});

test("unknown custom id → watch + CUSTOM_LICENSE", () => {
  const r = classifyLicense("Some-Weird-Commercial");
  assert.equal(r.level, "watch");
  assert.ok(r.flags.some((f) => f.code === "CUSTOM_LICENSE"));
});

test("normalizeLicenseField handles all shapes", () => {
  assert.deepEqual(normalizeLicenseField("MIT"), { id: "MIT", text: "" });
  assert.deepEqual(normalizeLicenseField({ type: "ISC" }), { id: "ISC", text: "" });
  assert.equal(normalizeLicenseField(null), null);
});

test("flagAIera catches revenue cap, MaaS clause and AUP in license text", () => {
  const text = `If Licensee's global consolidated monthly revenue exceeded US$20 million in the preceding month, no rights are granted.
Model-as-a-Service businesses require a separate commercial license. Subject to the Acceptable Use Policy.`;
  const codes = flagAIera(text).map((f) => f.code);
  assert.ok(codes.includes("REVENUE_THRESHOLD"));
  assert.ok(codes.includes("MAAS_CLAUSE"));
  assert.ok(codes.includes("AUP"));
});

test("flagAIera on clean text → no flags", () => {
  assert.deepEqual(flagAIera("Permission is hereby granted, free of charge…"), []);
});

test("MIT-0 (no attribution) → ok, not custom", () => {
  assert.equal(classifyLicense("MIT-0").level, "ok");
});

test("dual license with a permissive option stays ok — you pick that side", () => {
  const r = classifyLicense("(MIT OR GPL-3.0-or-later)");
  assert.equal(r.level, "ok");
  assert.match(r.label, /dual-licensed/i);
  assert.ok(r.flags.some((f) => f.code === "DUAL_LICENSE"));
});

test("dual license where every option is copyleft still escalates to worst", () => {
  const r = classifyLicense("LGPL-2.1-only OR AGPL-3.0");
  assert.equal(r.level, "risk");
  assert.ok(r.flags.some((f) => f.code === "COPYLEFT_STRONG"));
});

test("AND compound expression, all permissive (numpy-style) → ok", () => {
  const r = classifyLicense("BSD-3-Clause AND 0BSD AND MIT");
  assert.equal(r.level, "ok");
  assert.match(r.label, /compound expression/);
});

test("AND compound with a copyleft part escalates to worst (comply with ALL grants)", () => {
  const r = classifyLicense("MIT AND GPL-2.0-only");
  assert.equal(r.level, "risk");
  assert.ok(r.flags.some((f) => f.code === "COPYLEFT"));
});

test("OR branch that is itself an AND compound still picks the permissive side", () => {
  const r = classifyLicense("(MIT OR GPL-2.0 AND MIT)"); // weird but legal shape: branches classified, best wins
  assert.ok(["ok", "risk"].includes(r.level)); // must not crash; MIT branch is ok → expect ok
  assert.equal(r.level, "ok");
});
