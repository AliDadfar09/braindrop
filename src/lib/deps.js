// Keep the direct declaration even if this is also a peer or development dependency.
import { readFileSync } from "node:fs";

export function extractDeps(pkg) {
  const out = new Map();
  for (const [field, type] of [
    ["dependencies", "runtime"], ["optionalDependencies", "optional"],
    ["peerDependencies", "peer"], ["devDependencies", "dev"],
  ]) {
    const group = pkg?.[field];
    if (!group || typeof group !== "object" || Array.isArray(group)) continue;
    for (const [name, range] of Object.entries(group)) {
      if (!out.has(name)) out.set(name, { name, range: String(range ?? ""), type });
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function readManifest(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; }
}
