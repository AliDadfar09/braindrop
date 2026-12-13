#!/usr/bin/env node
// braindrop v0.2 — scanner + license audit
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join, basename, resolve } from "node:path";
import { execSync } from "node:child_process";
import { extractDeps } from "./lib/deps.js";
import { classifyLicense, ICONS } from "./lib/licenses.js";
import { fetchAll } from "./lib/npmfetch.js";

const args = process.argv.slice(2);
const dirArg = args.find((a) => !a.startsWith("--"));
const jsonMode = args.includes("--json");
const ROOT = resolve(dirArg || ".");
const name = basename(ROOT);
const say = (s = "") => { if (!jsonMode) console.log(s); }; // stdout stays pure JSON in --json mode

function sh(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return ""; }
}

// --- signals ---
const isGit = existsSync(join(ROOT, ".git"));
let commits = "", branch = "", lastCommit = "";
if (isGit) {
  commits = sh("git rev-list --count HEAD");
  branch = sh("git branch --show-current");
  lastCommit = sh('git log -1 --format="%h %s (%cr)"');
}
const manifests = [
  ["package.json", "npm"], ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"],
  ["requirements.txt", "pip"], ["pyproject.toml", "python (poetry/pdm)"],
  ["Cargo.toml", "cargo"], ["go.mod", "go modules"],
].filter(([f]) => existsSync(join(ROOT, f)));
const entries = readdirSync(ROOT).filter((e) => !e.startsWith(".") && e !== "node_modules");

say(`\n🧠 braindrop v0.2 — scanning "${name}"${dirArg ? ` (${ROOT})` : ""}\n`);
say("📡 Detected signals:");
say(`  git repo ......... ${isGit ? `yes (${commits} commits on '${branch}')` : "no"}`);
if (lastCommit) say(`  last commit ...... ${lastCommit}`);
say(`  manifests ........ ${manifests.length ? manifests.map((m) => m[1]).join(", ") : "none found"}`);
say(`  top-level items .. ${entries.join(", ") || "(empty)"}`);

// --- deps + license audit (npm for now) ---
let deps = [];
const pkgPath = join(ROOT, "package.json");
if (existsSync(pkgPath)) {
  try { deps = extractDeps(JSON.parse(readFileSync(pkgPath, "utf8"))); } catch {}
}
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
    signals: { isGit, commits, branch, manifests: manifests.map((m) => m[1]), topLevel: entries },
    deps: auditRows.length ? auditRows : deps,
  }, null, 2) + "\n");
} else if (deps.length && !auditRows.length) {
  console.log("   (no table — unexpected; try --json for raw output)");
}

console.log = say === undefined ? console.log : console.log; // no-op keeps linters quiet
say("\n⏭️  Next (v0.3+): PROJECT.md generation with idempotent marker blocks\n");
