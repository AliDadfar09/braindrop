#!/usr/bin/env node
// braindrop v0.1 — scanner skeleton
// Scans a repo and reports the signals that will feed PROJECT.md generation.
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join, basename } from "node:path";
import { execSync } from "node:child_process";

const ROOT = process.cwd();
const name = basename(ROOT);

function sh(cmd) {
  try { return execSync(cmd, { cwd: ROOT, encoding: "utf8", stdio: ["ignore","pipe","ignore"] }).trim(); }
  catch { return ""; }
}

console.log(`\n🧠 braindrop v0.1 — scanning "${name}"\n`);

// --- git signals ---
const isGit = existsSync(join(ROOT, ".git"));
let commits = "", branch = "", lastCommit = "";
if (isGit) {
  commits = sh("git rev-list --count HEAD");
  branch  = sh("git branch --show-current");
  lastCommit = sh('git log -1 --format="%h %s (%cr)"');
}

// --- manifests found ---
const manifests = [
  ["package.json", "npm"], ["package-lock.json", "npm lockfile"],
  ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"],
  ["requirements.txt", "pip"], ["pyproject.toml", "python (poetry/pdm)"],
  ["Cargo.toml", "cargo"], ["go.mod", "go modules"],
].filter(([f]) => existsSync(join(ROOT, f)));

// --- top-level structure ---
const entries = readdirSync(ROOT).filter(e => !e.startsWith(".") && e !== "node_modules");

console.log("📡 Detected signals:");
console.log(`  git repo ......... ${isGit ? `yes (${commits} commits on '${branch}')` : "no"}`);
if (lastCommit) console.log(`  last commit ...... ${lastCommit}`);
console.log(`  manifests ........ ${manifests.length ? manifests.map(m => m[1]).join(", ") : "none found"}`);
console.log(`  top-level items .. ${entries.join(", ") || "(empty)"}`);

// --- dep count (npm only for now) ---
if (existsSync(join(ROOT, "package.json"))) {
  try {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    const deps = Object.keys(pkg.dependencies || {}).length;
    console.log(`  runtime deps ..... ${deps}`);
  } catch {}
}

console.log("\n⏭️  Next (v0.2+): license detection per dep → trademark check on name");
console.log("   → LLM pass over git log + structure → generate PROJECT.md\n");
