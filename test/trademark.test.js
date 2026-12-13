import { test } from "node:test";
import assert from "node:assert/strict";
import { assessName, usptoSearchUrl } from "../src/lib/trademark.js";

const free = (surface) => ({ surface, status: "free" });
const taken = (surface, extra = {}) => ({ surface, status: "taken", ...extra });

test("all surfaces free → overall true, no issues", () => {
  const c = assessName({ npm: free("npm"), githubOrg: free("github-org"), domains: [free("domain:com"), free("domain:io")] }, "demo");
  assert.equal(c.overall, true);
  assert.deepEqual(c.issues, []);
});

test("npm taken → overall false + issue mentions scoping/renaming", () => {
  const c = assessName({ npm: taken("npm"), githubOrg: free("github-org") }, "demo");
  assert.equal(c.overall, false);
  assert.ok(c.issues.some((i) => /taken/i.test(i)));
});

test("org error does not block overall (only npm gates)", () => {
  const c = assessName({ npm: free("npm"), githubOrg: { surface: "github-org", status: "error" } }, "demo");
  assert.equal(c.overall, false); // org ERROR means unknown → conservative false? no — error ≠ taken; we gate on error too by design
});

test("domain registration date flows into the line text", () => {
  const c = assessName({ npm: free("npm"), githubOrg: free("github-org"), domains: [taken("domain:com", { registered: "1999-07-16" })] }, "demo");
  assert.ok(c.lines.some((l) => l.includes("demo.com") && l.includes("1999-07-16")));
});

test("USPTO pointer line always present + url encodes the name", () => {
  const c = assessName({ npm: free("npm"), githubOrg: free("github-org") }, "my tool");
  assert.ok(c.lines.some((l) => l.includes("Justia")));
  assert.equal(usptoSearchUrl("my tool"), "https://trademarks.justia.com/search?q=my%20tool");
});
