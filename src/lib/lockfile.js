// Lockfile inventory. Keep install paths until each direct declaration has been
// joined to its own resolution, then deduplicate the audit by package version.
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";

function npmPackages(doc, issue) {
  const entries = [];
  const owners = new Map();
  if (!doc?.packages || typeof doc.packages !== "object" || Array.isArray(doc.packages)) {
    issue("Expected the packages map from an npm v2/v3 lockfile");
    return entries;
  }
  for (const [path, pkg] of Object.entries(doc.packages)) {
    const name = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(path)?.[1];
    if (!name || pkg?.link) continue;
    if (typeof pkg?.version !== "string") { issue("Skipped an npm install without a version"); continue; }
    if (!/^\d[\w.+-]*$/.test(pkg.version)) {
      issue("Skipped a non-registry npm install version");
      continue;
    }
    const custom = pkg.resolved && !/^https:\/\/registry\.npmjs\.org\//i.test(pkg.resolved);
    const actual = typeof pkg.name === "string" && pkg.name ? pkg.name : name;
    entries.push({ name: actual, path, version: pkg.version, dev: !!pkg.dev, license: pkg.license, custom });
    if (!custom && pkg.optionalDependencies && typeof pkg.optionalDependencies === "object") {
      for (const [child, spec] of Object.entries(pkg.optionalDependencies)) {
        if (spec !== pkg.version || !child.startsWith(actual + "-")) continue;
        const key = child + "@" + spec;
        owners.set(key, owners.has(key) && owners.get(key) !== actual ? null : actual);
      }
    }
  }
  // Verify the declared platform against the suffix as well as the parent's exact pin.
  for (const entry of entries) {
    const owner = owners.get(entry.name + "@" + entry.version);
    if (!owner || entry.custom) continue;
    const { os, cpu } = doc.packages[entry.path];
    const suffix = entry.name.slice(owner.length + 1).split("-");
    if ([os, cpu].some(list => Array.isArray(list) && list.some(tag => suffix.includes(tag))))
      entry.platformFor = owner;
  }
  return entries;
}

export function parsePackageLock(doc) {
  const out = new Map();
  for (const { name, version, dev } of npmPackages(doc, () => {})) {
    const key = name + "@" + version;
    if (!out.has(key) || !dev) out.set(key, { name, version, dev });
  }
  return [...out.values()];
}

function unquote(s) {
  return s?.trim().replace(/^["']|["']$/g, "");
}

// Classic and Berry lockfiles have top-level descriptor lists and an indented
// version field. Match the whole descriptor rather than the first name seen.
function yarn(text, issue) {
  let descriptors = [];
  const entries = [];
  const finish = () => {
    if (descriptors.length) issue("Skipped an unsupported Yarn descriptor");
    descriptors = [];
  };
  for (const line of text.split(/\r?\n/)) {
    if (/^[^\s#].*:$/.test(line)) {
      finish();
      if (line === "__metadata:") continue;
      descriptors = unquote(line.slice(0, -1)).split(/,\s+/).map(unquote);
      if (descriptors.some(d => d.includes("@workspace:"))) descriptors = [];
    }
    const version = /^\s+version:?\s+(\S+)/.exec(line);
    if (!version || !descriptors.length) continue;
    const name = /^((?:@[^/]+\/)?[^@]+)@/.exec(descriptors[0])?.[1];
    if (name) entries.push({ name, version: unquote(version[1]), descriptors,
      custom: descriptors.some(d => /@(file|link|patch|git|https?):/.test(d)) });
    else issue("Skipped a malformed Yarn package");
    descriptors = [];
  }
  finish();
  return entries;
}

// pnpm v5–v9 package keys. Peer context suffixes do not change the audited
// package version. Importers disambiguate direct declarations in workspaces.
function pnpm(text, issue, importers) {
  const entries = [];
  let section, importer, group, dep;
  const record = (value) => {
    const version = unquote(value).split(/[(_]/)[0];
    if (dep && /^\d/.test(version)) importers.set(importer + "/" + dep, version);
  };
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^\S/.test(line)) { section = line.split(":")[0]; continue; }
    if (section === "packages" && /^  \S/.test(line)) {
      const key = unquote(line.trim().replace(/:\s*(?:\{.*\})?$/, "")).replace(/^\//, "");
      const m = /^((?:@[^/]+\/)?[^@/]+)[@/](\d[^(_\s]*)/.exec(key);
      if (m) entries.push({ name: m[1], version: m[2] });
      else issue("Skipped an unsupported pnpm package key");
    }
    if (section !== "importers") continue;
    if (/^  \S/.test(line)) { importer = unquote(line.trim().slice(0, -1)); group = dep = null; }
    if (/^    \S/.test(line)) { group = /^    (?:devDependencies|dependencies|optionalDependencies):/.test(line); dep = null; }
    if (!group) continue;
    const kv = /^      (\S+?):(?:\s+(.*))?$/.exec(line);
    if (kv) { dep = unquote(kv[1]); if (kv[2]) record(kv[2]); }
    const version = /^        version:\s+(.+)$/.exec(line);
    if (version) record(version[1]);
  }
  return entries;
}

function tomlLock(text, issue, base) {
  const entries = [];
  for (const block of text.split(/^\s*\[\[package\]\]\s*$/m).slice(1)) {
    const header = block.split(/^[ \t]*\[/m)[0];
    const name = /^name\s*=\s*["']([^"']+)["']/m.exec(header)?.[1];
    const version = /^version\s*=\s*["']([^"']+)["']/m.exec(header)?.[1];
    if (!name || !version) { issue("Skipped a package without a name or version"); continue; }
    const source = /^source\s*=\s*(.+)$/m.exec(header)?.[1];
    if (base === "Cargo.lock" && !source) continue; // workspace member
    if (base === "uv.lock" && /\b(?:virtual|editable)\s*=/.test(source)) continue;
    const custom = base === "Cargo.lock" ? !/crates\.io-index|index\.crates\.io/.test(source)
      : base === "poetry.lock" ? /\[package\.source\]/.test(block) : !/pypi\.org\/simple/.test(source);
    entries.push({ name, version, custom });
  }
  return entries;
}

export const lockNames = new Set(["package-lock.json", "npm-shrinkwrap.json", "yarn.lock", "pnpm-lock.yaml",
  "uv.lock", "poetry.lock", "Cargo.lock"]);

export function parseLockfile(file, text, issue) {
  const base = basename(file);
  const importers = new Map();
  let ecosystem = "npm", entries;
  if (base === "yarn.lock") entries = yarn(text, issue);
  else if (base === "pnpm-lock.yaml") entries = pnpm(text, issue, importers);
  else if (base.endsWith(".json")) entries = npmPackages(JSON.parse(text), issue);
  else {
    ecosystem = base === "Cargo.lock" ? "cargo" : "pypi";
    entries = tomlLock(text, issue, base);
  }
  if (!entries.length && !base.endsWith(".json")) issue("No external packages recognized in lockfile");
  return { ecosystem, entries, importers };
}

export function readLockDeps(root) {
  for (const f of ["npm-shrinkwrap.json", "package-lock.json"]) {
    try { return parsePackageLock(JSON.parse(readFileSync(join(root, f), "utf8"))); } catch {}
  }
  return null;
}
