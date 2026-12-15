#!/usr/bin/env node
// braindrop · scanner + license audit (npm/pypi/cargo) + optional LLM narrative pass
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join, basename, resolve } from "node:path";
import { execSync } from "node:child_process";
import { writeFileSync, existsSync as ex } from "node:fs";
import { collectEcosystemDeps } from "./lib/manifests.js";
import { fetchLicense, fetchAllWith } from "./lib/npmfetch.js";
import { fetchPyPi } from "./lib/pypi.js";
import { fetchCrate } from "./lib/crates.js";
import { buildPrompt, callLLM } from "./lib/llm.js";
import { collectSignals, mineConventions } from "./lib/analyze.js";
import { renderProjectMd, mergeProject, adoptProject, hasBraindropMarkers } from "./lib/generator.js";
import { classifyLicense, ICONS } from "./lib/licenses.js";
import { checkName } from "./lib/trademark.js";

const args = process.argv.slice(2);
const dirArg = args.find((a) => !a.startsWith("--"));
const jsonMode = args.includes("--json");
const writeMode = args.includes("--write") || args.includes("-w");
const forceAdopt = args.includes("--force");
const llmModelIdx = args.indexOf("--model");
const llmModelArg = llmModelIdx !== -1 && args[llmModelIdx + 1] && !args[llmModelIdx + 1].startsWith("--") ? args[llmModelIdx + 1] : null;
const ROOT = resolve(dirArg || ".");
const name = basename(ROOT);
// single source of truth for the banner — read at runtime, never hardcoded again
let VERSION = "0.0.0";
try { VERSION = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version; } catch {}

const say = (s = "") => { if (!jsonMode) console.log(s); }; // stdout stays pure JSON in --json mode

// --- standalone name clearance: braindrop --check-name [name] ---
if (args.includes("--check-name")) {
  const i2 = args.indexOf("--check-name");
  const target = args[i2 + 1] && !args[i2 + 1].startsWith("--") ? args[i2 + 1] : name;
  console.log(`\n⚖️  braindrop — name clearance for "${target}"`);
  const c = await checkName(target);
  for (const l of c.lines) console.log("  " + l.replace(/\*\*/g, ""));
  console.log(c.issues.length ? "\n  Issues:\n" + c.issues.map((i) => "   • " + i).join("\n") : "\n  No blocking issues ✓");
  process.exit(0);
}

function sh(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return ""; }
}

// --- signals (via lib/analyze) ---
const sig = collectSignals(ROOT);
const { isGit, commits, branch, lastCommit } = sig;

say(`\n🧠 braindrop v${VERSION} — scanning "${name}"${dirArg ? ` (${ROOT})` : ""}\n`);
say("📡 Detected signals:");
say(`  git repo ......... ${isGit ? `yes (${commits} commits on '${branch}')` : "no"}`);
if (lastCommit) say(`  last commit ...... ${lastCommit}`);
say(`  manifests ........ ${sig.manifests.length ? sig.manifests.join(", ") : "none found"}`);
say(`  top-level items .. ${sig.topLevel.map((e) => e.name).join(", ") || "(empty)"}`);

// --- deps + license audit across ecosystems (npm / pypi / cargo) ---
const fetchers = { npm: (n) => fetchLicense(n, AbortSignal.timeout(25_000)), pypi: fetchPyPi, cargo: fetchCrate };
const ecosystems = collectEcosystemDeps(ROOT);
const allDeps = ecosystems.flatMap((b) => b.deps.map((d) => ({ ...d, ecosystem: b.ecosystem })));
const totalDeps = ecosystems.reduce((n, b) => n + b.deps.length, 0);
say(`\n📦 Dependencies ..... ${totalDeps ? `${totalDeps} declared (${ecosystems.map((b) => `${b.ecosystem}: ${b.deps.length}`).join(", ")})` : "none declared ✓"}`);

let auditRows = [];
if (totalDeps) {
  say("⚖️  License audit — fetching from registries…");
  let done = 0;
  for (const b of ecosystems) {
    if (!b.deps.length) continue;
    const fetched = await fetchAllWith(fetchers[b.ecosystem], b.deps.map((d) => d.name), {
      concurrency: 4,
      onProgress: jsonMode ? undefined : (n) => process.stdout.write(`   [${++done}/${totalDeps}] ${n}\n`),
    });
    auditRows.push(...b.deps.map((d, idx) => {
      const f = fetched[idx];
      if (!f || f.status !== "ok") return { ...d, ecosystem: b.ecosystem, fetch: f };
      const cls = classifyLicense(f.licenseRaw);
      return { ...d, ecosystem: b.ecosystem, version: f.version, licenseId: cls.id, level: cls.level, label: cls.label, flags: cls.flags, fetch: f };
    }));
  }

  if (!jsonMode) {
    console.log("");
    for (const r of auditRows) {
      const tag = r.ecosystem && r.ecosystem !== "npm" ? ` [${r.ecosystem}]` : "";
      if (r.fetch?.status !== "ok") {
        console.log(`  ❓ ${r.name.padEnd(24)} fetch failed (${r.fetch?.error || r.fetch?.httpStatus || r.fetch?.status})`);
        continue;
      }
      const lic = String(r.licenseId ?? "—").slice(0, 30).padEnd(31);
      console.log(`  ${ICONS[r.level]} ${r.name.padEnd(24)} v${String(r.version).padEnd(9)} ${lic} ${r.label}${tag}`);
      for (const fl of r.flags) console.log(`       ↳ ⚠ ${fl.code}: ${fl.note}`);
    }
    const flagged = auditRows.filter((r) => r.level !== "ok");
    const codes = new Map();
    for (const r of flagged) for (const f of r.flags || []) { if (!codes.has(f.code)) codes.set(f.code, []); codes.get(f.code).push(r.name); }
    console.log("\n⚖️  Provenance summary:");
    if (!flagged.length) console.log("   all dependencies permissive ✓ — clean bill of health");
    else for (const [code, pkgs] of codes) console.log(`   ⚠ ${code}: ${pkgs.join(", ")}`);
  }
}

if (jsonMode) {
  process.stdout.write(JSON.stringify({
    tool: "braindrop", version: VERSION,
    target: { name, path: ROOT },
    signals: { isGit, commits, branch, description: sig.description ?? null, manifests: sig.manifests, topLevel: sig.topLevel.map((e) => e.name), languages: sig.languages, license: sig.license },
    deps: auditRows.length ? auditRows : allDeps,
  }, null, 2) + "\n");
} else if (totalDeps && !auditRows.length) {
  console.log("   (no table — unexpected; try --json for raw output)");
}

// --- strict CI gate: exit 1 on risk-level deps (works with or without --write) ---
if (args.includes("--strict")) {
  const risky = auditRows.filter((r) => r.level === "risk");
  if (risky.length) say(`\n🚨 --strict: ${risky.length} risk-level dependency(ies): ${risky.map((r) => r.name).join(", ")}`);
  process.exitCode = risky.length ? 1 : process.exitCode;
}

// --- PROJECT.md generation (--write) ---
if (writeMode && !jsonMode) {
  let nameClearance = null;
  if (!args.includes("--no-trademark")) { try { nameClearance = await checkName(name); } catch {} }
  const conventions = mineConventions(isGit ? sh("git log -n 100 --format=%s", ROOT).split("\n").filter(Boolean) : [], sig.pkg);

  // hints: languages present but no manifest declaring their deps → agents/auditors are blind there
  const langsPresent = new Set((sig.languages || []).map((l) => l.lang));
  const ecoHave = new Set(ecosystems.map((b) => b.ecosystem));
  const hints = [];
  if (langsPresent.has("Python") && !ecoHave.has("pypi")) hints.push("Python files present but no pyproject.toml/requirements.txt found — declare deps so agents and license audits can see them.");
  if ((langsPresent.has("Rust")) && !ecoHave.has("cargo")) hints.push("Rust files present but no Cargo.toml found at the repo root.");

  let data = { signals: sig, conventions, auditRows, hints, generatedAt: new Date().toISOString(), nameCheck: ex(join(ROOT, "docs/NAME-CHECK.md")), nameClearance };

  // optional LLM narrative pass (--llm): regenerates only when asked; merge keeps an existing block otherwise
  if (args.includes("--llm")) {
    const res = await callLLM(buildPrompt(data), process.env, { rootDir: ROOT, model: llmModelArg });
    if (res.ok) { data.analysis = res.text; say(`\n✨ Analysis written by ${res.provider}/${res.model} — key from ${res.source}`); }
    else if (!jsonMode) say(res.reason === "no-key" ? `\n⏭️  --llm skipped — no API key. ${res.hint}` : `\n⚠️  --llm failed (${res.error}) — ${res.hint}`);
  }
  const mdPath = join(ROOT, "PROJECT.md");
  let action;
  if (!ex(mdPath)) { writeFileSync(mdPath, renderProjectMd(data)); action = "created"; }
  else {
    const existing = readFileSync(mdPath, "utf8");
    if (hasBraindropMarkers(existing)) { writeFileSync(mdPath, mergeProject(existing, data)); action = "updated (managed sections refreshed, lessons preserved)"; }
    else if (forceAdopt) { writeFileSync(mdPath, adoptProject(existing, data)); action = "adopted existing file (--force: wrapped into notes section)"; }
    else action = null; // refuse
  }
  if (action) say(`\n🧠 PROJECT.md ${action} → ${mdPath}`);
  else { say(`\n⚠️  PROJECT.md exists but has no braindrop markers — left untouched. Re-run with --force to adopt it into a managed notes section.`); process.exitCode = 1; }
}

say("\n💡 --llm [--model X] writes a narrative Analysis (key: env, repo .env.local, or BRAINDROP_API_KEY) · --check-name audits names · --strict gates CI\n");
