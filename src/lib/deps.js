// braindrop · dependency extraction from manifests. Pure, no fs.
export function extractDeps(pkg) {
  if (!pkg || typeof pkg !== "object") return [];
  const out = new Map();
  const add = (name, range, type) => {
    if (!out.has(name)) out.set(name, { name, range: String(range ?? ""), types: [type] });
    else if (!out.get(name).types.includes(type)) out.get(name).types.push(type);
  };
  for (const [name, range] of Object.entries(pkg.dependencies || {})) add(name, range, "runtime");
  for (const [name, range] of Object.entries(pkg.devDependencies || {})) add(name, range, "dev");
  return [...out.values()]
    .map((d) => ({ ...d, type: d.types.includes("runtime") ? "runtime" : "dev", types: undefined }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function readManifest(path) {
  // tiny helper used by the CLI; kept here so tests can import without fs mocking
  const { existsSync } = require("node:fs");
  if (!existsSync(path)) return null;
  try { return JSON.parse(require("node:fs").readFileSync(path, "utf8")); } catch { return null; }
}
