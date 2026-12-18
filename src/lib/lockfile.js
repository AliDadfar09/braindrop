// braindrop · package-lock.json → full transitive inventory. Pure parse + thin fs glue. Zero deps.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function parsePackageLock(json) { // v2/v3 lockfile → [{name, version, dev}] unique by name@version; root "" skipped
  const out = new Map();
  for (const [key, pkg] of Object.entries(json?.packages || {})) {
    if (!key.startsWith("node_modules/")) continue;
    // nested deps: "node_modules/a/node_modules/b" → the LAST segment is the actual package
    const seg = key.slice("node_modules/".length).split("/node_modules/").pop();
    if (!seg || !pkg?.version) continue;
    const k = `${seg}@${pkg.version}`;
    if (!out.has(k)) out.set(k, { name: seg, version: pkg.version, dev: !!pkg.dev });
  }
  return [...out.values()];
}

export function readLockDeps(root) { // returns [{name,version,dev}] or null when no lockfile present
  for (const f of ["package-lock.json", "npm-shrinkwrap.json"]) {
    const p = join(root, f);
    if (!existsSync(p)) continue;
    try { return parsePackageLock(JSON.parse(readFileSync(p, "utf8"))); } catch {}
  }
  return null;
}
