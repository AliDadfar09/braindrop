// braindrop · PROJECT.md rendering + idempotent marker-block merging. Pure functions.
import { existsSync } from "node:fs";
import { join } from "node:path";

const start = (id) => `<!-- braindrop:start:${id} -->`;
const end = (id) => `<!-- braindrop:end:${id} -->`;

// preserve:true → re-runs keep whatever is between the markers (agent lessons, notes)
export const SECTIONS = [
  { id: "_meta", title: null },
  { id: "overview" },
  { id: "structure" },
  { id: "commands" },
  { id: "conventions" },
  { id: "analysis", optional: true }, // only rendered when data.analysis exists (--llm runs); merge keeps an existing block otherwise
  { id: "risk" },
  { id: "lessons", preserve: true },
];

export function renderSection(id, body) {
  return `${start(id)}\n${body.trimEnd()}\n${end(id)}`;
}

function buildSections(data) {
  const s = data.signals;
  const c = data.conventions || {};
  const rows = data.auditRows || [];
  const L = []; // section bodies by id

  L._meta = [
    `> Generated and maintained by **braindrop** · last run: ${data.generatedAt}`,
    "> Managed sections live between `braindrop:start/end` markers. Re-running updates them;",
    "> content you add inside the lessons block (or anywhere outside blocks) is never touched.",
    "> The Analysis section only changes on runs with `--llm`.",
  ].join("\n");

  L.overview = [
    `# ${s.name}`, "",
    s.description || "_No description declared — add one to the manifest or README lead paragraph._", "",
    "| | |", "|---|---|",
    `| Languages | ${(s.languages || []).map((l) => `${l.lang} (${l.files})`).join(", ") || "—"} |`,
    `| License (this project) | ${s.license || "not detected"} |`,
    s.isGit ? `| Git | branch \`${s.branch}\` · ${s.commits} commits${data.gitFacts?.firstCommitDate ? ` · since ${data.gitFacts.firstCommitDate}${data.gitFacts.contributors > 1 ? ` · ${data.gitFacts.contributors} contributors` : ""}` : ""} |` : "| Git | not a git repo |",
    ...(data.stack ? [`| Stack (detected) | ${data.stack} |`] : []),
  ].join("\n");

  const entriesAll = s.topLevel || [];
  const dirs = entriesAll.filter((e) => e.name.endsWith("/"));
  const files = entriesAll.filter((e) => !e.name.endsWith("/"));
  const CAP = 30;
  let shown = [...dirs, ...files];
  let truncNote = "";
  if (shown.length > CAP) { shown = [...dirs, ...files.slice(0, Math.max(CAP - dirs.length, 5))]; truncNote = `\n_…and ${entriesAll.length - shown.length} more file(s) — run \`braindrop --json\` for the full listing._`; }
  L.structure = [
    "Top-level layout (annotated):", "",
    ...shown.map((e) => `- **${e.name}**${e.purpose ? ` — ${e.purpose}` : ""}`),
    truncNote,
  ].join("\n");

  const scripts = s.pkg?.scripts || {};
  L.commands = [
    "How to run / verify:", "",
    ...Object.entries(scripts).map(([k, v]) => `- \`npm run ${k}\` → \`${v}\``),
    ...(c.testFramework ? [`- Test framework: **${c.testFramework}**`] : []),
    ...(data.envInfo?.used?.length ? [
      "",
      `**Environment variables referenced in code** (${data.envInfo.used.length}${data.envInfo.filesScanned ? `, scanned ${data.envInfo.filesScanned} files` : ""}):`,
      ...data.envInfo.used.slice(0, 24).map((u) => `- \`${u.name}\`${u.count > 1 ? ` (×${u.count})` : ""}${data.envInfo.provided.includes(u.name) ? " ✓ in env file" : data.envInfo.envFileFound ? " — **missing from " + data.envInfo.envFileFound + "**" : " — no .env* file found"}`),
      ...(data.envInfo.used.length > 24 ? [`- _…and ${data.envInfo.used.length - 24} more_`] : []),
    ] : []),
  ].join("\n") || "- (no scripts declared)";

  L.conventions = [
    c.commitTotal != null && c.commitTotal > 0
      ? `Commit style: ${c.conventionalPct >= 60 ? "conventional commits" : c.conventionalPct >= 25 ? "mixed conventional/plain messages" : "plain descriptive messages"} — ${c.conventionalPct}% of last ${c.commitTotal} use prefixes${c.topTypes?.length ? ` (top: ${c.topTypes.join(", ")})` : ""}.`
      : "Commit style: no history available.",
    "",
    c.testFramework ? `Tests run via **${c.testFramework}**.` : "No test script declared — add one and agents will find it here.",
    ...(data.gitFacts?.churn?.length ? [`Churn hotspots (most-changed files): ${data.gitFacts.churn.slice(0, 3).map((c) => `\`${c.file}\` (${c.commits})`).join(", ")}`] : []),
    ...(data.hints?.length ? ["", "**Notes:**", ...data.hints.map((h) => `- ${h}`)] : []),
  ].join("\n");

  const riskLines = [];
  if (!rows.length) {
    riskLines.push("No declared dependencies ✓", "", "⚖️ AI-era checks: nothing to audit yet. Name clearance: see `docs/NAME-CHECK.md`." + (data.nameCheck ? "" : " (run braindrop --write in repo root to refresh.)"));
  } else {
    riskLines.push("| | Dependency | Version | License | Verdict |", "|---|---|---|---|---|");
    const ICONS = { ok: "✅", watch: "🟡", risk: "🔴" };
    for (const r of rows) {
      if (!r.level) { riskLines.push(`| ❓ | ${r.name} | — | fetch failed | unknown |`); continue; }
      const flagCodes = (r.flags || []).map((f) => `\`${f.code}\``).join(" ");
      riskLines.push(`| ${ICONS[r.level]} | ${r.name} | ${r.version ?? "—"} | \`${String(r.licenseId ?? "?").slice(0, 28)}\` | ${r.label}${flagCodes ? ` — ${flagCodes}` : ""} |`);
    }
    const flagged = rows.filter((r) => r.level !== "ok");
    riskLines.push("", flagged.length
      ? `**${flagged.length}/${rows.length} deps carry flags.** Flags explain *why* (e.g. \`COPYLEFT_STRONG\` = AGPL network clause; \`REVENUE_THRESHOLD\` = Mistral-style cap). Full texts: run \`braindrop --json\`.`
      : "All dependencies permissive ✓ — clean bill of health.");
  }
  L.risk = riskLines.join("\n");

  if (data.lockStats) {
    const ls = data.lockStats;
    L.risk += `\n\n**Transitive inventory:** \`${ls.file}\` resolves **${ls.total} packages** (${ls.devCount} dev / ${ls.prodCount} prod) vs the ${ls.directAudited} direct deps audited above.` + (ls.deep ? ` Deep audit: ✅ ${ls.deep.ok} · 🟡 ${ls.deep.watch} · 🔴 ${ls.deep.risk}` : "") + (ls.deep?.flagged?.length ? `\n${[...ls.deep.flagged].slice(0, 12).map((f) => `- ${f.level === "risk" ? "🔴" : "🟡"} \`${f.name}\` — ${f.label}`).join("\n")}` : "") + (ls.deep ? "" : "\n_Run `braindrop --write --deep` to license-audit every transitive package._");
  }

  if (data.modelRefs?.families?.length || data.modelRefs?.datasets?.length) {
    const mr = data.modelRefs;
    L.risk += `\n\n**🤖 Models & datasets referenced in code** (${mr.filesScanned} files scanned):`;
    for (const f of mr.families.slice(0, 8)) L.risk += `\n- **${f.family}** — \`${f.ids.slice(0, 5).join("`, `")}\` · license: ${f.license}${f.note ? ` · ⚠ ${f.note}` : ""}`;
    if (mr.families.length > 8) L.risk += `\n- _…and ${mr.families.length - 8} more families_`;
    for (const d of mr.datasets.slice(0, 6)) L.risk += `\n- **Dataset** \`${d}\` — license unknown by default; read the dataset card before redistributing`;
  }

  if (data.nameClearance) {
    L.risk += `\n\n**Name clearance (${String(data.nameClearance.checkedAt).slice(0, 10)}, automated):**\n` + data.nameClearance.lines.map((l) => `- ${l}`).join("\n");
    if (data.nameClearance.issues?.length) L.risk += "\n\n⚠ Issues:\n" + data.nameClearance.issues.map((i) => `- ${i}`).join("\n");
  }

  if (data.analysis) L.analysis = String(data.analysis).trim();

  L.lessons = [
    "> **How agents use this block:** append dated lessons below the line (gotchas, decisions,",
    "> corrections). braindrop preserves everything between these markers on every re-run.",
    "> You may also write anywhere outside managed blocks — it is never touched.", "",
    "<!-- agent-lessons: newest at bottom -->",
  ].join("\n");

  return L;
}

export function renderProjectMd(data) {
  const sections = buildSections(data);
  const parts = [`<!-- braindrop header (managed blocks below) -->`, ""];
  for (const sec of SECTIONS) {
    if (!sections[sec.id]) continue; // optional section with no body this run → omit entirely
    if (sec.id === "_meta") { parts.push(renderSection("_meta", sections._meta)); continue; }
    parts.push(`## ${sec.id[0].toUpperCase() + sec.id.slice(1)}\n\n${renderSection(sec.id, sections[sec.id])}`);
  }
  return parts.join("\n\n") + "\n";
}

// Surgical merge: replace managed bodies in place; never touch unmanaged text.
export function mergeProject(existing, data) {
  const sections = buildSections(data);
  let out = existing;
  for (const sec of SECTIONS) {
    if (!sections[sec.id]) continue; // optional section absent this run → keep whatever the file has between its markers
    const s = start(sec.id), e = end(sec.id);
    const si = out.indexOf(s);
    if (si === -1) continue; // missing → appended at end below
    const ei = out.indexOf(e, si + s.length);
    if (ei === -1) continue;
    if (!sec.preserve) {
      out = out.slice(0, si + s.length) + "\n" + sections[sec.id].trimEnd() + "\n" + out.slice(ei);
    } // preserve: keep existing body as-is (agent lessons live here)
  }
  for (const sec of SECTIONS) {
    if (!sections[sec.id] || out.includes(start(sec.id))) continue;
    const heading = sec.id === "_meta" ? "" : `\n\n## ${sec.id[0].toUpperCase() + sec.id.slice(1)}\n`;
    const block = `${heading}\n${renderSection(sec.id, sections[sec.id])}`;
    // analysis belongs before Risk when that section exists (keeps canonical order); everything else appends at end
    if (sec.id === "analysis") {
      const riskIdx = out.indexOf("\n## Risk");
      if (riskIdx !== -1) { out = out.slice(0, riskIdx + 1) + block.trimStart() + "\n" + out.slice(riskIdx + 1); continue; }
    }
    out += block;
  }
  return out;
}

// --force adoption: wrap an existing non-braindrop file into a preserved 'notes' section.
export function adoptProject(existingContent, data) {
  const base = renderProjectMd(data);
  // inject notes section (preserve:true) right before lessons block
  const marker = start("lessons");
  const idx = base.indexOf(marker);
  const headingIdx = base.lastIndexOf("\n## ", idx === -1 ? undefined : idx);
  const notesBlock = `\n\n## Notes\n\n${renderSection("notes", existingContent.trimEnd())}`;
  if (idx !== -1 && headingIdx !== -1) return base.slice(0, headingIdx + 1) + notesBlock + "\n" + base.slice(headingIdx + 1);
  return base + notesBlock + "\n";
}

export function hasBraindropMarkers(content) {
  return typeof content === "string" && content.includes("<!-- braindrop:start:");
}
