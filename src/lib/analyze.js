// braindrop · repo analysis — signals, languages, conventions. Pure where possible.
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { join, basename, extname } from "node:path";
import { execSync } from "node:child_process";
import { regular } from "./inventory.js";

const LANG_BY_EXT = {
  ".js": "JavaScript", ".mjs": "JavaScript", ".cjs": "JavaScript",
  ".ts": "TypeScript", ".tsx": "TypeScript (React)", ".jsx": "JavaScript (React)",
  ".py": "Python", ".rs": "Rust", ".go": "Go", ".rb": "Ruby", ".java": "Java",
  ".kt": "Kotlin", ".swift": "Swift", ".c": "C", ".cpp": "C++", ".cs": "C#",
  ".sh": "Shell", ".md": "Markdown", ".json": "JSON (data)", ".yml": "YAML (config)", ".yaml": "YAML (config)",
};

const DIR_PURPOSE = {
  src: "source code", lib: "library code", test: "tests", tests: "tests", __tests__: "tests", e2e: "end-to-end tests",
  docs: "documentation", bin: "executables", scripts: "scripts", templates: "templates",
  examples: "examples", example: "examples", dist: "build output (generated)", build: "build output (generated)",
  ".github": "GitHub config / CI workflows", public: "static assets", fixtures: "test fixtures",
  app: "application code", components: "UI components", server: "server code", data: "data files",
};

// Pattern-based annotation for dirs the static map doesn't know — mostly generated artifacts.
export function classifyDirName(name) {
  const n = String(name).toLowerCase().replace(/\/+$/, "");
  if (/^(test[-_]?results?|screenshots?|coverage|htmlcov|\.next|\.nuxt|out)$/.test(n)) return "generated output (artifacts)";
  if (/(^|-)(output|artifacts?)($|-)|-(run|report)-\d{4}/.test(n)) return "generated output (timestamped run)";
  if (/^(dist|build|target)$/.test(n)) return "build output (generated)";
  return null;
}

// First meaningful paragraph of the README — fallback when package.json has no description.
function readmeLead(root) {
  for (const f of ["README.md", "readme.md", "README.rst", "README.txt"]) {
    try {
      const p = join(root, f);
      if (!regular(p)) continue;
      for (const para of readFileSync(p, "utf8").split(/\n\s*\n/)) {
        const c = para.trim();
        if (!c || c.startsWith("#") || c.startsWith("[!") || c.startsWith("<") || /^[-*>|`]/.test(c) || /^!\[/.test(c)) continue;
        return c.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").slice(0, 280);
      }
    } catch {}
  }
  return null;
}

const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "coverage", ".next", "__pycache__", "target"]);

function sh(cmd, cwd) {
  try { return execSync(cmd, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return ""; }
}

export function countLanguages(root, maxFiles = 5000) {
  const counts = new Map();
  let seen = 0;
  (function walk(dir, depth) {
    if (depth > 3 || seen >= maxFiles) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (seen >= maxFiles) return;
      const p = join(dir, e.name);
      if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(p, depth + 1); }
      else if (e.isFile()) { seen++; const ext = extname(e.name).toLowerCase(); if (LANG_BY_EXT[ext]) counts.set(LANG_BY_EXT[ext], (counts.get(LANG_BY_EXT[ext]) || 0) + 1); }
    }
  })(root, 0);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([lang, n]) => ({ lang, files: n }));
}

export function detectLicense(root, pkg) {
  for (const f of ["LICENSE", "LICENSE.md", "LICENCE", "COPYING"]) {
    const p = join(root, f);
    if (!regular(p)) continue;
    try {
      const head = readFileSync(p, "utf8").slice(0, 4000);
      for (const [re, id] of [[/MIT License|Permission is hereby granted/i, "MIT"], [/Apache License/i, "Apache-2.0"], [/GNU GENERAL PUBLIC LICENSE/i, /Version 3/.test(head) ? "GPL-3.0" : "GPL-2.0"], [/ISC License/i, "ISC"]])
        if (re.test(head)) return id;
      return `custom (${f})`;
    } catch {}
  }
  return pkg?.license || null; // package.json fallback
}

export function collectSignals(root, inventory) {
  const isGit = existsSync(join(root, ".git"));
  let commits = "", branch = "", lastCommit = "";
  if (isGit) {
    commits = sh("git rev-list --count HEAD", root);
    branch = sh("git branch --show-current", root);
    lastCommit = sh('git log -1 --format="%h %s (%cr)"', root);
  }
  const manifests = [
    ["package.json", "npm"], ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"],
    ["requirements.txt", "pip"], ["pyproject.toml", "python (poetry/pdm)"],
    ["Cargo.toml", "cargo"], ["go.mod", "go modules"],
  ].filter(([f]) => existsSync(join(root, f)));

  let topLevel = [];
  try {
    topLevel = readdirSync(root, { withFileTypes: true })
      .filter((e) => !e.name.startsWith(".") && e.name !== "node_modules" && e.name !== "tsconfig.tsbuildinfo")
      .map((e) => ({ name: e.name + (e.isDirectory() ? "/" : ""), purpose: (e.isDirectory() ? DIR_PURPOSE[e.name] || classifyDirName(e.name) : null) }));
  } catch {}

  let pkg = null;
  try { if (regular(join(root, "package.json"))) pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")); } catch {}

  const description = (pkg && typeof pkg.description === "string" && pkg.description.trim()) || readmeLead(root);
  let languages;
  if (inventory) {
    const counts = new Map();
    for (const [ext,n] of inventory.languages) if (LANG_BY_EXT[ext]) {
      const lang = LANG_BY_EXT[ext];
      counts.set(lang,(counts.get(lang)||0)+n);
    }
    languages = [...counts].map(([lang,files])=>({lang,files})).sort((a,b)=>b.files-a.files);
  } else languages = countLanguages(root);
  return { name: basename(root), root, isGit, commits, branch, lastCommit, manifests: manifests.map((m) => m[1]), topLevel, languages, license: detectLicense(root, pkg), description, pkg };
}

// Git extras for the overview table — all best-effort (empty strings on failure).
export function gitFacts(root) {
  const firstCommitDate = sh("git log --reverse --format=%ci", root).split("\n")[0]?.slice(0, 10) || null;
  let contributors = 0;
  try { contributors = parseInt(sh(`git shortlog -sn HEAD | wc -l`, root), 10) || 0; } catch {}
  const churn = sh("git log --name-only --pretty=format: | grep -v '^$' | sort | uniq -c | sort -rn | head -3", root)
    .split("\n").filter(Boolean).map((l) => { const m = /^\s*(\d+)\s+(.+)$/.exec(l); return m ? { file: m[2], commits: +m[1] } : null; }).filter(Boolean);
  return { firstCommitDate, contributors, churn };
}

// Pure: takes commit subjects + package.json. No fs, no git → fully testable.
export function mineConventions(commitSubjects = [], pkg = null) {
  const CONN = /^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\([^)]*\))?!?:/i;
  const total = commitSubjects.length;
  let conventional = 0;
  const typeCounts = new Map();
  for (const s of commitSubjects) {
    const m = CONN.exec(s.trim());
    if (m) { conventional++; const t = m[1].toLowerCase(); typeCounts.set(t, (typeCounts.get(t) || 0) + 1); }
  }
  const topTypes = [...typeCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([t, n]) => `${t}×${n}`);

  let testFramework = null;
  if (pkg?.scripts?.test) {
    const t = pkg.scripts.test;
    if (/--test|node --?test/.test(t)) testFramework = "node:test (built-in runner)";
    else if (/vitest/.test(t)) testFramework = "Vitest";
    else if (/jest/.test(t)) testFramework = "Jest";
    else if (/mocha/.test(t)) testFramework = "Mocha";
  }

  return { commitTotal: total, conventionalPct: total ? Math.round((conventional / total) * 100) : null, topTypes, testFramework };
}
