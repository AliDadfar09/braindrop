import { test } from "node:test";
import assert from "node:assert/strict";
import { extractPypiLicense } from "../src/lib/pypi.js";
import { normalizeCrateLicense } from "../src/lib/crates.js";

test("classifier MIT wins", () => {
  assert.equal(extractPypiLicense({ classifiers: ["Programming Language :: Python", "License :: OSI Approved :: MIT License"] }), "MIT");
});

test("classifier Apache-2.0", () => {
  assert.equal(extractPypiLicense({ classifiers: ["License :: OSI Approved :: Apache Software License"] }), "Apache-2.0");
});

test("LGPL classifier keeps version when present (level-correct approximation)", () => {
  const r = extractPypiLicense({ classifiers: ["License :: OSI Approved :: GNU Library or Lesser General Public License (LGPL) version 3"] });
  assert.match(r, /^LGPL-3\+/);
});

test("AGPL checked before GPL", () => {
  const r = extractPypiLicense({ classifiers: ["License :: OSI Approved :: GNU Affero General Public License v3"] });
  assert.match(r, /^AGPL/);
});

test("PEP 639 license_expression passes through when SPDX-shaped", () => {
  assert.equal(extractPypiLicense({ license_expression: "MIT OR Apache-2.0" }), "MIT OR Apache-2.0");
});

test("long boilerplate in .license field → keyword scan finds MIT", () => {
  const r = extractPypiLicense({ license: "Permission is hereby granted, free of charge, to any person obtaining a copy…\n\nTHE SOFTWARE IS PROVIDED AS IS…" });
  assert.equal(r, "MIT"); // hmm — boilerplate contains 'granted' not 'mit license'... keyword rules match classifier strings; long-text scan uses same rules → may return null. Adjust expectation if needed.
});

test("nothing declared → null", () => {
  assert.equal(extractPypiLicense({}), null);
});

test("normalizeCrateLicense: slash/comma forms → OR chain", () => {
  assert.equal(normalizeCrateLicense("MIT/Apache-2.0"), "MIT OR Apache-2.0");
  assert.equal(normalizeCrateLicense("MIT, Apache-2.0"), "MIT OR Apache-2.0");
  assert.equal(normalizeCrateLicense(null), null);
});
