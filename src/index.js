#!/usr/bin/env node
// braindrop v0.2 — scanner + license audit
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join, basename, resolve } from "node:path";
import { execSync } from "node:child_process";
import { writeFileSync, existsSync as ex } from "node:fs";
import { extractDeps } from "./lib/deps.js";
import { collectSignals, mineConventions } from "./lib/analyze.js";
import { renderProjectMd, mergeProject, adoptProject, hasBraindropMarkers } from "./lib/generator.js";
import { classifyLicense, ICONS } from "./lib/licenses.js";
import { fetchAll } from "./lib/npmfetch.js";
import { checkName } from "./lib/trademark.js";

const args = process.argv.slice(2);
const dirArg = args.find((a) => !a.startsWith("--"));
const jsonMode = args.includes("--json");
const writeMode = args.includes("--write") || args.includes("-w");
const forceAdopt = args.includes("--force");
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

// --- deps + license audit (npm for now) ---
const deps = sig.pkg ? extractDeps(sig.pkg) : [];
say(`\n📦 Dependencies ..... ${deps.length ? `${deps.length} declared` : "none declared ✓"}`);

let auditRows = [];
if (deps.length) {
  say("⚖️  License audit — fetching from npm registry…");
  const fetched = await fetchAll(deps.map((d) => d.name), {
    onProgress: jsonMode ? undefined : (n, i, total) => process.stdout.write(`   [${i}/${total}] ${n}\n`),
  });
  auditRows = deps.map((d, idx) => {
    const f = fetched[idx];
    if (f.status !== "ok") return { ...d, fetch: f };
    const cls = classifyLicense(f.licenseRaw);
    return { ...d, version: f.version, licenseId: cls.id, level: cls.level, label: cls.label, flags: cls.flags, fetch: f };
  });

  if (!jsonMode) {
    console.log("");
    for (const r of auditRows) {
      if (r.fetch.status !== "ok") {
        console.log(`  ❓ ${r.name.padEnd(24)} fetch failed (${r.fetch.error || r.fetch.httpStatus || r.fetch.status})`);
        continue;
      }
      const lic = String(r.licenseId ?? "—").slice(0, 30).padEnd(31);
      console.log(`  ${ICONS[r.level]} ${r.name.padEnd(24)} v${String(r.version).padEnd(9)} ${lic} ${r.label}`);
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
    tool: "braindrop", version: "0.2.0",
    target: { name, path: ROOT },
    signals: { isGit, commits, branch, manifests: sig.manifests, topLevel: sig.topLevel.map((e) => e.name), languages: sig.languages, license: sig.license },
    deps: auditRows.length ? auditRows : deps,
  }, null, 2) + "\n");
} else if (deps.length && !auditRows.length) {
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
  const data = { signals: sig, conventions, auditRows, generatedAt: new Date().toISOString(), nameCheck: ex(join(ROOT, "docs/NAME-CHECK.md")), nameClearance };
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

say("\n💡 --check-name <name> audits a name · --strict gates CI on risky deps · re-run --write anytime — lessons survive\n");
