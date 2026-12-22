// braindrop · repo analysis — signals, languages, conventions. Pure where possible.
import { existsSync } from "node:fs";
import { join, basename } from "node:path";
import { execSync } from "node:child_process";
import { inventory } from "./inventory.js";

const LANG_BY_EXT = {
  ".js": "JavaScript",
  ".mjs": "JavaScript",
  ".cjs": "JavaScript",
  ".ts": "TypeScript",
  ".tsx": "TypeScript (React)",
  ".jsx": "JavaScript (React)",
  ".py": "Python",
  ".rs": "Rust",
  ".go": "Go",
  ".rb": "Ruby",
  ".java": "Java",
  ".kt": "Kotlin",
  ".swift": "Swift",
  ".c": "C",
  ".cpp": "C++",
  ".cs": "C#",
  ".sh": "Shell",
  ".md": "Markdown",
  ".json": "JSON (data)",
  ".yml": "YAML (config)",
  ".yaml": "YAML (config)",
};

const DIR_PURPOSE = {
  src: "source code",
  lib: "library code",
  test: "tests",
  tests: "tests",
  __tests__: "tests",
  e2e: "end-to-end tests",
  docs: "documentation",
  bin: "executables",
  scripts: "scripts",
  templates: "templates",
  examples: "examples",
  example: "examples",
  dist: "build output (generated)",
  build: "build output (generated)",
  ".github": "GitHub config / CI workflows",
  public: "static assets",
  fixtures: "test fixtures",
  app: "application code",
  components: "UI components",
  server: "server code",
  data: "data files",
};

// Pattern-based annotation for dirs the static map doesn't know — mostly generated artifacts.
export function classifyDirName(name) {
  const n = String(name).toLowerCase().replace(/\/+$/, "");
  if (/^(test[-_]?results?|screenshots?|coverage|htmlcov|\.next|\.nuxt|out)$/.test(n))
    return "generated output (artifacts)";
  if (/(^|-)(output|artifacts?)($|-)|-(run|report)-\d{4}/.test(n)) return "generated output (timestamped run)";
  if (/^(dist|build|target)$/.test(n)) return "build output (generated)";
  return null;
}

// First meaningful paragraph of the README — fallback when package.json has no description.
function readmeLead(files) {
  for (const f of ["README.md", "readme.md", "README.rst", "README.txt"]) {
    for (const para of (files.get(f) || "").split(/\n\s*\n/)) {
      const c = para.trim();
      if (!c || /^(?:#|\[!|<|[-*>|`]|!\[)/.test(c)) continue;
      return c
        .replace(/<[^>]+>/g, "")
        .replace(/\s+/g, " ")
        .slice(0, 280);
    }
  }
  return null;
}

function sh(cmd, cwd) {
  try {
    return execSync(cmd, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function totals(tree) {
  const counts = new Map();
  for (const [ext, n] of tree.languages)
    if (LANG_BY_EXT[ext]) {
      const lang = LANG_BY_EXT[ext];
      counts.set(lang, (counts.get(lang) || 0) + n);
    }
  return [...counts].map(([lang, files]) => ({ lang, files })).sort((a, b) => b.files - a.files);
}
export function countLanguages(root, maxFiles = 5000) {
  return totals(inventory(root, { maxFiles }));
}

export function detectLicense(root, pkg, files = new Map(inventory(root).files.map((f) => [f.path, f.text]))) {
  for (const f of ["LICENSE", "LICENSE.md", "LICENCE", "COPYING"]) {
    if (!files.has(f)) continue;
    const head = files.get(f).slice(0, 4000);
    for (const [re, id] of [
      [/MIT License|Permission is hereby granted/i, "MIT"],
      [/Apache License/i, "Apache-2.0"],
      [/GNU GENERAL PUBLIC LICENSE/i, /Version 3/.test(head) ? "GPL-3.0" : "GPL-2.0"],
      [/ISC License/i, "ISC"],
    ])
      if (re.test(head)) return id;
    return "custom (" + f + ")";
  }
  return pkg?.license || null;
}

export function collectSignals(root, tree = inventory(root)) {
  const files = new Map(tree.files.map((f) => [f.path, f.text]));
  const isGit = existsSync(join(root, ".git"));
  let commits = "",
    branch = "",
    lastCommit = "";
  if (isGit) {
    commits = sh("git rev-list --count HEAD", root);
    branch = sh("git branch --show-current", root);
    lastCommit = sh('git log -1 --format="%h %s (%cr)"', root);
  }
  const manifests = [
    ["package.json", "npm"],
    ["pnpm-lock.yaml", "pnpm"],
    ["yarn.lock", "yarn"],
    ["requirements.txt", "pip"],
    ["pyproject.toml", "python (poetry/pdm)"],
    ["Cargo.toml", "cargo"],
    ["go.mod", "go modules"],
  ].filter(([f]) => files.has(f));
  const names = new Set([...files.keys()].map((p) => p.split(/(?<=\/)/, 1)[0]));
  const topLevel = [...names].sort().map((name) => {
    const dir = name.endsWith("/") ? name.slice(0, -1) : null;
    return { name, purpose: dir ? DIR_PURPOSE[dir] || classifyDirName(dir) : null };
  });
  let pkg = null;
  try {
    if (files.has("package.json")) pkg = JSON.parse(files.get("package.json"));
  } catch {}
  const description = (typeof pkg?.description === "string" && pkg.description.trim()) || readmeLead(files);
  return {
    name: basename(root),
    root,
    isGit,
    commits,
    branch,
    lastCommit,
    manifests: manifests.map((m) => m[1]),
    topLevel,
    languages: totals(tree),
    license: detectLicense(root, pkg, files),
    description,
    pkg,
  };
}

// Git extras for the overview table — all best-effort (empty strings on failure).
export function gitFacts(root) {
  const firstCommitDate = sh("git log --reverse --format=%ci", root).split("\n")[0]?.slice(0, 10) || null;
  let contributors = 0;
  try {
    contributors = parseInt(sh(`git shortlog -sn HEAD | wc -l`, root), 10) || 0;
  } catch {}
  const churn = sh(
    "git log --name-only --pretty=format: | grep -v '^$' | sort | uniq -c | sort -rn | head -3",
    root,
  )
    .split("\n")
    .filter(Boolean)
    .map((l) => {
      const m = /^\s*(\d+)\s+(.+)$/.exec(l);
      return m ? { file: m[2], commits: +m[1] } : null;
    })
    .filter(Boolean);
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
    if (m) {
      conventional++;
      const t = m[1].toLowerCase();
      typeCounts.set(t, (typeCounts.get(t) || 0) + 1);
    }
  }
  const topTypes = [...typeCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([t, n]) => `${t}×${n}`);

  let testFramework = null;
  if (pkg?.scripts?.test) {
    const t = pkg.scripts.test;
    if (/--test|node --?test/.test(t)) testFramework = "node:test (built-in runner)";
    else if (/vitest/.test(t)) testFramework = "Vitest";
    else if (/jest/.test(t)) testFramework = "Jest";
    else if (/mocha/.test(t)) testFramework = "Mocha";
  }

  return {
    commitTotal: total,
    conventionalPct: total ? Math.round((conventional / total) * 100) : null,
    topTypes,
    testFramework,
  };
}
