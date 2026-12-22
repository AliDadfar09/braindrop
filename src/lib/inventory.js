// One bounded file inventory shared by all scanners. Never follow repository symlinks.
import { openSync, closeSync, readSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

const SKIP = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  ".braindrop",
  ".next",
  ".nuxt",
  ".cache",
  ".venv",
  "venv",
  ".tox",
  "__pycache__",
  "dist",
  "build",
  "coverage",
  "target",
  "vendor",
  "test-results",
  ".idea",
  ".vscode",
  ".terraform",
  ".gradle",
  ".aws",
  ".ssh",
  ".codex",
  ".claude",
  ".agents",
]);
const MANIFEST =
  /^(?:package\.json|package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|requirements[^/]*\.txt|pyproject\.toml|poetry\.lock|uv\.lock|Cargo\.toml|Cargo\.lock|go\.mod)$/i;
const SOURCE =
  /\.(?:[cm]?[jt]sx?|pyi?|rs|go|java|kt|rb|swift|cpp|c|cs|sh|json|toml|ya?ml|mdx?|rst|sql|vue|svelte|graphql|ini|html|css)$/i;
const SPECIAL =
  /^(?:Dockerfile(?:\..*)?|Makefile|Procfile|README(?:\.txt)?|LICEN[CS]E(?:[.-].*)?|COPYING(?:\..*)?|\.gitignore)$/i;
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export function regular(path) {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}
export function scopeFor(path) {
  if (
    /(^|\/)(__tests__|__mocks__|tests?|specs?|fixtures?|e2e|mocks?)(\/|$)|[._-](?:test|spec)\.|(^|\/)test_[^/]+\.py$/i.test(
      path,
    )
  )
    return "test";
  if (/(^|\/)(examples?|samples?|demos?)(\/|$)/i.test(path)) return "example";
  if (/(^|\/)docs?(\/|$)|\.(?:mdx?|rst)$/i.test(path)) return "docs";
  if (/\.generated\.|(^|\/)(generated|__generated__)(\/|$)|\.min\.[cm]?js$/.test(path)) return "generated";
  if (/\.(?:toml|json|ya?ml|ini|lock)$/.test(path) || MANIFEST.test(basename(path))) return "config";
  return "runtime";
}

function gitPaths(root, warnings) {
  if (!regular(join(root, ".git")) && !regular(join(root, ".git", "HEAD"))) return null;
  try {
    const paths = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
    return new Set(paths.split("\0"));
  } catch {
    warnings.push("Git exclusions unavailable. Used built-in exclusions.");
    return null;
  }
}

function generatedHtml(path) {
  const header = "<!doctype html>\n<!-- braindrop:offline-report -->";
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(header.length);
    return readSync(fd, buffer, 0, buffer.length, 0) === header.length && buffer.toString() === header;
  } finally { closeSync(fd); }
}

export function inventory(root, { maxFiles = 10000, maxBytes = 64 * 1024 * 1024, previous } = {}) {
  const files = [],
    warnings = [],
    manifestPaths = [];
  const skipped = {
    directories: 0,
    ignored: 0,
    generated: 0,
    symlink: 0,
    unsupported: 0,
    binary: 0,
    unreadable: 0,
    oversized: 0,
    limit: 0,
  };
  const allowed = gitPaths(root, warnings);
  const counts = {},
    languages = new Map();
  let bytes = 0,
    reused = 0;
  function walk(dir, depth) {
    let entries;
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch (err) {
      if (!depth) throw err;
      skipped.unreadable++;
      return;
    }
    for (const entry of entries) {
      const name = entry.name;
      const path = dir ? dir + "/" + name : name;
      if (entry.isSymbolicLink()) {
        skipped.symlink++;
        continue;
      }
      if (entry.isDirectory()) {
        if (SKIP.has(name)) {
          skipped.directories++;
          continue;
        }
        if (depth >= 32) {
          skipped.limit++;
          continue;
        }
        walk(path, depth + 1);
        continue;
      }
      if (!entry.isFile() || /^\.env(?:$|\.)/.test(name) || (allowed && !allowed.has(path))) {
        skipped.ignored++;
        continue;
      }
      const scope = scopeFor(path);
      if (/^PROJECT\.md$/i.test(name) || scope === "generated") {
        skipped.generated++;
        continue;
      }
      const manifest = MANIFEST.test(name) && !["test", "example", "docs"].includes(scope);
      if (!manifest && !SOURCE.test(name) && !SPECIAL.test(name)) {
        skipped.unsupported++;
        continue;
      }
      if (files.length >= maxFiles) {
        skipped.limit++;
        continue;
      }
      const full = join(root, path);
      try {
        const stat = lstatSync(full);
        if (!stat.isFile()) {
          skipped.symlink++;
          continue;
        }
        if (/\.html$/i.test(name) && generatedHtml(full)) {
          skipped.generated++;
          continue;
        }
        if (stat.size > (manifest ? 16 * 1024 * 1024 : 1024 * 1024)) {
          skipped.oversized++;
          continue;
        }
        if (stat.size + bytes > maxBytes) {
          skipped.limit++;
          continue;
        }
        const stamp = [stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
        let file = previous?.get(path);
        if (file && file.stamp === stamp) reused++;
        else {
          const text = readFileSync(full, "utf8");
          if (text.includes("\0")) {
            skipped.binary++;
            continue;
          }
          file = { path, scope, text, stamp, digest: hash(text) };
        }
        if (manifest) manifestPaths.push(path);
        files.push(file);
        counts[scope] = (counts[scope] || 0) + 1;
        const ext = extname(name).toLowerCase();
        languages.set(ext, (languages.get(ext) || 0) + 1);
        bytes += stat.size;
      } catch {
        skipped.unreadable++;
      }
    }
  }
  walk("", 0);
  const truncated = Boolean(skipped.limit || skipped.oversized || skipped.unreadable);
  if (truncated) warnings.push("Partial scan. Some files exceeded the budget or could not be read.");
  return {
    files,
    manifestPaths,
    languages,
    coverage: { scanned: files.length, counts, bytes, reused, skipped, warnings, truncated },
  };
}
