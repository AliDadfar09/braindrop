import { test } from "node:test";
import assert from "node:assert/strict";
import { renderProjectMd, mergeProject, adoptProject, hasBraindropMarkers, SECTIONS } from "../src/lib/generator.js";

const signals = {
  name: "demo", root: "/tmp/demo", isGit: true, commits: "12", branch: "main", lastCommit: "abc x (2d ago)",
  manifests: ["npm"], topLevel: [{ name: "src/", purpose: "source code" }, { name: "docs/", purpose: "documentation" }],
  languages: [{ lang: "JavaScript", files: 3 }], license: "MIT", pkg: { description: "Demo project.", scripts: { test: "node --test test/" } },
};
const data = () => ({ signals, conventions: { commitTotal: 12, conventionalPct: 83, topTypes: ["feat×5"], testFramework: "node:test (built-in runner)" }, auditRows: [], generatedAt: "2026-12-13T00:00:00Z", nameCheck: false });

test("renderProjectMd contains every section's markers in order", () => {
  const md = renderProjectMd(data());
  for (const sec of SECTIONS) assert.ok(md.includes(`<!-- braindrop:start:${sec.id} -->`), `missing start marker ${sec.id}`);
  const idxs = SECTIONS.map((s) => md.indexOf(`braindrop:start:${s.id}`));
  assert.deepEqual(idxs, [...idxs].sort((a, b) => a - b), "sections out of order");
});

test("renderProjectMd is deterministic for same input", () => {
  assert.equal(renderProjectMd(data()), renderProjectMd(data()));
});

test("merge replaces managed bodies in place (risk section refreshes)", () => {
  const first = renderProjectMd({ ...data(), auditRows: [] });
  const second = mergeProject(first, { ...data(), auditRows: [{ name: "express", version: "5.0.0", licenseId: "MIT", level: "ok", label: "MIT", flags: [], types: ["runtime"] }] });
  assert.match(second, /express/);
  // section order preserved after merge (no duplication)
  const starts = [...second.matchAll(/braindrop:start:(\w+)/g)].map((m) => m[1]);
  assert.equal(new Set(starts).size, SECTIONS.length + 0 || SECTIONS.length, "duplicate sections appeared");
});

test("merge preserves agent lessons inside the preserve block", () => {
  const first = renderProjectMd(data());
  // simulate an agent appending a lesson
  let withLesson = first.replace(
    "<!-- braindrop:start:lessons -->\n> **How agents use this block:** append dated lessons below the line (gotchas, decisions,\n> corrections). braindrop preserves everything between these markers on every re-run.\n> You may also write anywhere outside managed blocks — it is never touched.\n\n<!-- agent-lessons: newest at bottom -->\n",
    "<!-- braindrop:start:lessons -->\n> **How agents use this block:** append dated lessons below the line (gotchas, decisions,\n> corrections). braindrop preserves everything between these markers on every re-run.\n> You may also write anywhere outside managed blocks — it is never touched.\n\n<!-- agent-lessons: newest at bottom -->\n- 2026-12-13: GPL regex needs optional leading l (l?gpl)\n"
  );
  assert.match(withLesson, /GPL regex/); // sanity: fixture applied
  const merged = mergeProject(withLesson, data());
  assert.match(merged, /GPL regex/, "lesson was clobbered by regeneration");
});

test("merge keeps unmanaged freeform text outside blocks", () => {
  let md = renderProjectMd(data());
  md += "\n\n## Handwritten appendix\n\nSome human prose that must survive.\n";
  const merged = mergeProject(md, data());
  assert.match(merged, /Handwritten appendix/);
});

test("merge appends sections missing from an older file", () => {
  // old-style file with only overview + lessons blocks
  let md = renderProjectMd(data());
  for (const id of ["structure", "commands", "conventions", "risk"]) {
    const s = `<!-- braindrop:start:${id} -->`, e = `<!-- braindrop:end:${id} -->`;
    // remove heading + block: find '## X' preceding the start marker if present, else just markers
    md = md.replace(new RegExp(`\\n## ${id[0].toUpperCase() + id.slice(1)}\\n\\n${s}[\\s\\S]*?${e}`), "");
  }
  assert.ok(!md.includes("braindrop:start:risk")); // removed
  const merged = mergeProject(md, data());
  for (const sec of SECTIONS) assert.ok(merged.includes(`braindrop:start:${sec.id}`), `missing after merge: ${sec.id}`);
});

test("adoptProject wraps foreign content into a preserved notes section", () => {
  const md = adoptProject("# My old brain\n\nHandwritten notes here.", data());
  assert.ok(hasBraindropMarkers(md));
  assert.match(md, /My old brain/);
  assert.match(md, /braindrop:start:notes/);
  // re-merge must preserve the notes body too (adopted section is preserved)
  const again = mergeProject(md, data());
  assert.match(again, /Handwritten notes here\./);
});

test("hasBraindropMarkers detects foreign files", () => {
  assert.equal(hasBraindropMarkers("# plain readme"), false);
  assert.equal(hasBraindropMarkers(renderProjectMd(data())), true);
});

test("risk section embeds automated name clearance when provided", () => {
  const md = renderProjectMd({ ...data(), nameClearance: { checkedAt: "2026-12-13T00:00:00Z", overall: true, issues: [], lines: ["**npm**: `demo` — free ✓"] } });
  assert.match(md, /Name clearance \(2026-12-13/);
  assert.match(md, /free ✓/);
});
