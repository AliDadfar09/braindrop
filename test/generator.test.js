import { test } from "node:test";
import assert from "node:assert/strict";
import { renderProjectMd, mergeProject, adoptProject, hasBraindropMarkers, SECTIONS } from "../src/lib/generator.js";

// analysis is an OPTIONAL section — only expected when the run carried --llm output
const expectedSections = (d) => SECTIONS.filter((sec) => sec.id !== "analysis" || d.analysis);

const signals = {
  name: "demo", root: "/tmp/demo", isGit: true, commits: "12", branch: "main", lastCommit: "abc x (2d ago)",
  manifests: ["npm"], topLevel: [{ name: "src/", purpose: "source code" }, { name: "docs/", purpose: "documentation" }],
  languages: [{ lang: "JavaScript", files: 3 }], license: "MIT", pkg: { description: "Demo project.", scripts: { test: "node --test test/" } },
};
const data = () => ({ signals, conventions: { commitTotal: 12, conventionalPct: 83, topTypes: ["feat×5"], testFramework: "node:test (built-in runner)" }, auditRows: [], generatedAt: "2026-12-13T00:00:00Z", nameCheck: false });

test("renderProjectMd contains every section's markers in order", () => {
  const d = data();
  const md = renderProjectMd(d);
  for (const sec of expectedSections(d)) assert.ok(md.includes(`<!-- braindrop:start:${sec.id} -->`), `missing start marker ${sec.id}`);
  const idxs = expectedSections(d).map((s) => md.indexOf(`braindrop:start:${s.id}`));
  assert.deepEqual(idxs, [...idxs].sort((a, b) => a - b), "sections out of order");
});

test("renderProjectMd is deterministic for same input", () => {
  assert.equal(renderProjectMd(data()), renderProjectMd(data()));
});

test("merge replaces managed bodies in place (risk section refreshes)", () => {
  const first = renderProjectMd({ ...data(), auditRows: [] });
  const second = mergeProject(first, { ...data(), auditRows: [{ name: "express", version: "5.0.0", licenseId: "MIT", level: "ok", label: "MIT", flags: [], types: ["runtime"] }] });
  assert.match(second, /express/);
  // section order preserved after merge (no duplication): every start marker appears exactly once
  const starts = [...second.matchAll(/braindrop:start:(\w+)/g)].map((m) => m[1]);
  assert.equal(starts.length, new Set(starts).size, "duplicate sections appeared");
  assert.equal(starts.length, expectedSections(data()).length);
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
  const d2 = data(); // no analysis this run → optional section correctly stays out
  const merged = mergeProject(md, d2);
  for (const sec of expectedSections(d2)) assert.ok(merged.includes(`braindrop:start:${sec.id}`), `missing after merge: ${sec.id}`);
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

// ---------- v0.5: optional analysis section lifecycle ----------
test("analysis omitted when no data.analysis; present when provided", () => {
  const without = renderProjectMd(data());
  assert.ok(!without.includes("braindrop:start:analysis"), "should not appear unprompted");
  const withA = renderProjectMd({ ...data(), analysis: "**What this is**\n\nAppears to be a demo." });
  assert.match(withA, /## Analysis/);
  assert.match(withA, /braindrop:start:analysis/);
});

test("merge keeps an existing analysis block when the run has no fresh --llm output", () => {
  let md = renderProjectMd({ ...data(), analysis: "Fresh narrative from last week." });
  const merged = mergeProject(md, data()); // no analysis in this run's data
  assert.match(merged, /Fresh narrative from last week\./);
});

test("merge replaces the analysis block when fresh output arrives", () => {
  let md = renderProjectMd({ ...data(), analysis: "Old narrative." });
  const merged = mergeProject(md, { ...data(), analysis: "Brand new narrative." });
  assert.match(merged, /Brand new narrative\./);
  assert.ok(!/Old narrative/.test(merged));
});

test("structure section truncates long listings with a note", () => {
  const many = [...Array.from({ length: 20 }, (_, i) => ({ name: `dir${i}/`, purpose: null })), ...Array.from({ length: 40 }, (_, i) => ({ name: `file${i}.txt`, purpose: null }))];
  const md = renderProjectMd({ ...data(), signals: { ...signals, topLevel: many } });
  assert.match(md, /and \d+ more file\(s\)/);
});

test("hints render inside conventions", () => {
  const md = renderProjectMd({ ...data(), hints: ["Python present but no manifest found."] });
  assert.match(md, /\*\*Notes:\*\*/);
  assert.match(md, /Python present but no manifest found\./);
});
