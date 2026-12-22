import { join } from "node:path";
import { lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { hash } from "./inventory.js";

function stat(path) {
  try {
    return lstatSync(path);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
export function stateDir(root, create = false) {
  const dir = join(root, ".braindrop");
  const s = stat(dir);
  if (s && !s.isDirectory()) throw Error("Refusing to use a non-directory or symlink at .braindrop");
  if (!s && create) mkdirSync(dir, { mode: 0o700 });
  return dir;
}
export function readOrdinary(path) {
  const s = stat(path);
  if (!s) return null;
  if (!s.isFile()) throw Error("Expected a regular file at " + path);
  return readFileSync(path, "utf8");
}
export function atomicWrite(path, text) {
  const existing = stat(path);
  if (existing && !existing.isFile()) throw Error("Refusing to replace " + path);
  const temp = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(temp, text, { flag: "wx", mode: existing ? existing.mode & 0o777 : 0o600 });
    renameSync(temp, path);
  } finally {
    try {
      unlinkSync(temp);
    } catch {}
  }
}

export function snapshot(files, data) {
  const hashes = Object.fromEntries(
    files.map((f) => [f.path, f.digest]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  const id = (r) => r.ecosystem + ":" + r.name + "@" + (r.version || r.range || "?");
  const deps = data.auditRows.map((r) => r.ecosystem + ":" + r.name + "@" + r.range);
  const locked = data.lockStats?.deep?.rows.map(id).sort() || [];
  const fingerprint = hash(JSON.stringify([data.version, hashes]));
  // Use only names, never values. A fresh checkout can check source freshness without private state.
  const local = hash(
    JSON.stringify([
      data.envInfo.envFiles,
      data.knowledge.filter((k) => k.source !== "PROJECT.md").map((k) => k.id),
    ]),
  );
  return {
    schema: 1,
    files: hashes,
    fingerprint,
    local,
    locked,
    dependencies: [...new Set(deps)].sort(),
    risks: data.risks.map(id).sort(),
    deep: !!data.lockStats?.deep,
    complete: data.auditCoverage.complete,
  };
}

const minus = (a, b) => {
  const old = new Set(b);
  return a.filter((x) => !old.has(x));
};
export function compare(root, current, report) {
  const content = readOrdinary(join(stateDir(root), "snapshot.json"));
  const old = content ? JSON.parse(content) : null;
  if (old && (old.schema !== 1 || !old.files))
    throw Error("Unsupported snapshot. Move .braindrop/snapshot.json aside and regenerate.");
  const stored = /<!-- braindrop:inputs:([a-f0-9]{64}) -->/.exec(report || "")?.[1];
  const now = Object.keys(current.files);
  const before = Object.keys(old?.files || {});
  const comparable = old && old.deep === current.deep && current.complete && old.complete;
  const localChanged = !!old && old.local !== current.local;
  const sourcesChanged = stored !== current.fingerprint;
  const scopeMissing = current.deep && !report?.includes("<!-- braindrop:scope:deep -->");
  const expected = /<!-- braindrop:managed:([a-f0-9]{64}) -->/.exec(report || "")?.[1];
  const changedReport = expected !== managedDigest(report);
  const bothDeep = old?.deep && current.deep;
  return {
    baseline: !!old,
    stale: !stored || sourcesChanged || localChanged || changedReport || scopeMissing,
    scopeMissing,
    sourcesChanged,
    localChanged,
    changedReport,
    added: old ? minus(now, before) : [],
    removed: minus(before, now),
    modified: now.filter((k) => old && Object.hasOwn(old.files, k) && current.files[k] !== old.files[k]),
    dependenciesAdded: old ? minus(current.dependencies, old.dependencies) : [],
    dependenciesRemoved: old ? minus(old.dependencies, current.dependencies) : [],
    lockedAdded: bothDeep ? minus(current.locked, old.locked || []) : [],
    lockedRemoved: bothDeep ? minus(old.locked || [], current.locked) : [],
    risksAdded: old ? minus(current.risks, old.risks) : [],
    risksRemoved: comparable ? minus(old.risks, current.risks) : [],
    riskComparisonComplete: !!comparable,
  };
}
function managedDigest(report) {
  const normalized = (report || "").replace(/\n<!-- braindrop:managed:[a-f0-9]{64} -->/g, "");
  const managed = [...normalized.matchAll(/<!-- braindrop:start:(\w+) -->[\s\S]*?<!-- braindrop:end:\1 -->/g)]
    .filter((m) => !["lessons", "notes"].includes(m[1]))
    .map((m) => m[0]);
  return hash(managed.join("\n"));
}
export function sealReport(report) {
  return report.replace(
    "<!-- braindrop:end:_meta -->",
    "<!-- braindrop:managed:" + managedDigest(report) + " -->\n<!-- braindrop:end:_meta -->",
  );
}
export function saveSnapshot(root, current) {
  atomicWrite(join(stateDir(root, true), "snapshot.json"), JSON.stringify(current, null, 2) + "\n");
}
