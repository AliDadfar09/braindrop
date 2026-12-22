// Resolve declarations against the nearest lockfile before any network call.
// A package version is the unit of work, even when multiple services use it.
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, posix, relative, resolve } from "node:path";
import { atomicWrite } from "./state.js";
import { inventory } from "./inventory.js";
import { parseManifest } from "./manifests.js";
import { lockNames, parseLockfile } from "./lockfile.js";
import { fetchLicense, fetchAllWith } from "./npmfetch.js";
import { fetchPyPi } from "./pypi.js";
import { fetchCrate } from "./crates.js";
import { satisfiesNpm } from "./version.js";
import { classifyLicense, normalizeLicenseField, summarize } from "./licenses.js";

function identity(d) {
  const key = [d.ecosystem, d.name, d.version || null, d.version ? null : d.range];
  if (d.conflictingLicense !== undefined) key.push(d.conflictingLicense);
  return JSON.stringify(key);
}
const normalize = (ecosystem, name) => ecosystem === "pypi" ? name.toLowerCase().replace(/[-_.]+/g, "-") : name;

function pin(ecosystem, spec) {
  if (ecosystem === "go") return spec;
  if (ecosystem === "pypi") return /^(?:===?\s*)?(\d[\w.+!-]*)$/.exec(spec)?.[1];
  const m = /^(=?)\s*v?(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)$/.exec(spec);
  return m && (ecosystem !== "cargo" || m[1]) ? m[2] : null;
}

// Resolve npm installs like Node: start at the workspace, then ascend to its
// parent. A nested copy used only by another package cannot be a direct match.
function lockedVersion(lock, component, name, spec, pinned, alias) {
  const candidates = lock.byName.get(name);
  if (!candidates?.length) return;
  let relative = posix.relative(lock.dir, component) || ".";
  if (candidates[0].path) {
    while (true) {
      const path = posix.join(relative, "node_modules", alias || name);
      const found = candidates.find(entry => entry.path === path);
      if (found) return found;
      if (relative === ".") return;
      relative = posix.dirname(relative);
    }
  }
  if (candidates[0].descriptors) {
    return candidates.find(entry => entry.descriptors.some(d => d === name + "@" + spec || d === name + "@npm:" + spec));
  }
  const target = lock.importers.get(relative + "/" + name) || pinned;
  if (target) return candidates.find(entry => entry.version === target);
  if (new Set(candidates.map(entry => entry.version)).size === 1) return candidates[0];
}

function readProject(root, manifestPaths, files, report) {
  const texts = new Map(files?.map(f => [f.path, f.text]));
  const manifests = [], locks = [];
  for (const file of manifestPaths) {
    const issue = reason => report(file, reason);
    try {
      let text = texts.get(file);
      if (text == null) {
        const path = resolve(root, file);
        const stat = lstatSync(path);
        if (!path.startsWith(join(root, "/")) || realpathSync(path) !== path || !stat.isFile() || stat.size > 16 * 1024 * 1024) {
          issue("Skipped path outside the scan or file size limit");
          continue;
        }
        text = readFileSync(path, "utf8");
      }
      const dir = posix.dirname(file);
      if (!lockNames.has(posix.basename(file))) {
        const project = parseManifest(file, text, issue);
        if (project) {
          const spec = project.ecosystem === "npm" && JSON.parse(text).workspaces;
          const workspaces = Array.isArray(spec) ? spec : spec?.packages;
          manifests.push({ file, dir, ...project, workspaces: Array.isArray(workspaces) ? workspaces : [] });
        }
        else issue("Unsupported manifest");
        continue;
      }
      const lock = parseLockfile(file, text, issue);
      const byName = new Map();
      for (const entry of lock.entries) {
        entry.name = normalize(lock.ecosystem, entry.name);
        if (!byName.has(entry.name)) byName.set(entry.name, []);
        byName.get(entry.name).push(entry);
      }
      locks.push({ file, dir, ...lock, byName });
    } catch { issue("Could not read or parse manifest or lockfile"); }
  }
  locks.sort((a,b) => b.dir.length - a.dir.length);
  return { manifests, locks };
}

// Restrict implicit workspace matches to declared npm workspace members.
// An unrelated package.json in another subtree is not a local resolution.
function member(root, directory) {
  if (directory === root.dir) return true;
  const parts = posix.relative(root.dir, directory).split("/");
  if (parts[0] === "..") return false;
  return root.workspaces.some(pattern => {
    if (typeof pattern !== "string") return false;
    const segments = posix.normalize(pattern).replace(/\/$/, "").split("/");
    return segments.length === parts.length && segments.every((s, i) => s === "*" || s === parts[i]);
  });
}

function declarations(manifests, locks, report) {
  const rows = [];
  const roots = manifests.filter(m => m.workspaces.length).sort((a, b) => b.dir.length - a.dir.length);
  const locals = new Map();
  for (const m of manifests) if (m.name) {
    if (!locals.has(m.name)) locals.set(m.name, []);
    locals.get(m.name).push(m);
  }
  for (const manifest of manifests) {
    const { ecosystem, file, dir } = manifest;
    const workspaceRoot = ecosystem === "npm" && roots.find(root => member(root, dir));
    const nearby = locks.filter(l => l.ecosystem === ecosystem &&
      (l.dir === "." || dir === l.dir || dir.startsWith(l.dir + "/")));
    const lock = nearby[0];
    if (lock && nearby[1]?.dir === lock.dir) report(file, "Multiple lockfiles for the same manager family. Verify the active lockfile");
    for (const dep of manifest.deps) {
      const alias = ecosystem === "npm" && /^npm:((?:@[\w.-]+\/)?[\w.-]+)(?:@(.*))?$/.exec(dep.range);
      const name = normalize(ecosystem, alias ? alias[1] : dep.name);
      const range = alias ? alias[2] || "*" : dep.range;
      const pinned = pin(ecosystem, range);
      const explicit = ecosystem === "npm" && range.startsWith("workspace:");
      const candidates = ecosystem === "npm" ? locals.get(name) : null;
      const linked = /^(?:file:|link:|workspace:|git|https?:|local-or-custom|npm:|[./])|\//i.test(range);
      // A registry install can coexist with a local package of the same name.
      // Keep that install for deep scans, never as the target of workspace:.
      let match = !explicit && lock && lockedVersion(lock, dir, name, range, pinned, alias && dep.name);
      let incompatible = false;
      if (match && !pinned && ecosystem === "npm" && !linked) {
        const compatible = satisfiesNpm(match.version, range);
        if (compatible == null) report(file, "Cannot verify the declared range for " + name);
        if (compatible === false) {
          report(file, "Locked version falls outside the declared range for " + name);
          match = null;
          incompatible = true;
        }
      }
      if (match && pinned && match.version !== pinned) {
        report(file, `Pin and lock disagree for ${name}. Auditing the declared pin separately`);
        match = null;
      }
      let local;
      if (!match && candidates && (!linked || explicit)) {
        const available = candidates.filter(m => m !== manifest &&
          (workspaceRoot ? member(workspaceRoot, m.dir) : explicit));
        const spec = explicit ? range.slice("workspace:".length) : range;
        const compatible = available.filter(m => (explicit && /^[*~^]$/.test(spec)) ||
          (pinned ? pinned === m.version : satisfiesNpm(m.version, spec) === true));
        if (compatible.length === 1) local = compatible[0];
        else if (available.length) {
          report(file, "No unambiguous compatible workspace version for " + name);
          incompatible = true;
        }
      }
      const localProject = !!local;
      const inherited = match && ecosystem === "cargo" && range === "workspace:*";
      const custom = !!(incompatible || localProject || match?.custom || (linked && !inherited) || ecosystem === "go");
      const version = match?.version || pinned || (localProject && local.version) || null;
      const resolution = match ? "locked" : localProject ? "workspace" : pinned ? "pinned" : custom ? "unresolved" : "latest";
      if (resolution === "latest") report(file, "No exact match for one or more ranges. Latest metadata is an estimate");
      if (ecosystem === "go") report(file, "Go inventory only. License lookup unavailable");
      rows.push({ name, alias: alias ? dep.name : undefined, type: dep.type, range: linked && !range.startsWith("workspace:") ? "custom source" : range,
        ecosystem, version, source: file, resolution, custom,
        license: localProject ? local.license : match?.license,
        lockfile: match ? lock.file : undefined, workspace: localProject ? local.file : undefined });
    }
  }
  return rows;
}

// Preserve disagreements even when two lockfiles resolve the same name and version.
function distinguishLicenses(rows, report) {
  const first = new Map(), conflicts = new Set();
  for (const row of rows) {
    const id = normalizeLicenseField(row.license)?.id.toLowerCase();
    if (!id) continue;
    const key = identity(row);
    if (!first.has(key)) first.set(key, id);
    else if (first.get(key) !== id) conflicts.add(key);
  }
  for (const row of rows) if (conflicts.has(identity(row))) {
    row.conflictingLicense = normalizeLicenseField(row.license)?.id.toLowerCase() || null;
    report(row.lockfile || row.source, "Conflicting license declarations for " + row.name + "@" + row.version);
  }
}

function unique(rows) {
  const out = new Map();
  for (const row of rows) {
    const key = identity(row);
    const prev = out.get(key);
    const sources = row.sources || [row.source];
    if (!prev) { out.set(key, { ...row, sources: [...sources] }); continue; }
    for (const source of sources) if (!prev.sources.includes(source)) prev.sources.push(source);
    if (prev.type === "dev") prev.type = row.type;
    if (!prev.license) prev.license = row.license;
    if (prev.platformFor !== row.platformFor) delete prev.platformFor;
    if (row.custom) prev.custom = true;
  }
  return [...out.values()];
}

// Cache only successful, exact metadata lookups in a real directory below
// the target root. Never follow a cache symlink or overwrite its target.
function metadataCache(root, file, report) {
  const entries = new Map();
  let writable = false, dirty = false;
  if (file) {
    try {
      const base = realpathSync(root);
      file = resolve(base, relative(root, file));
      if (file.startsWith(join(base, "/")) && realpathSync(dirname(file)) === dirname(file)) {
        writable = true;
        const stat = lstatSync(file, { throwIfNoEntry: false });
        if (stat && (!stat.isFile() || stat.size > 8 * 1024 * 1024)) writable = false;
        else if (stat) {
          const data = JSON.parse(readFileSync(file, "utf8"));
          if (data.schema === 1) for (const [k, v] of data.entries) entries.set(k, v);
        }
      }
    } catch (error) {
      if (error.code !== "ENOENT") report(".braindrop", "License cache unavailable");
    }
  }
  return {
    get(row) { return row.version && entries.get(identity(row)); },
    set(row, value) { if (writable && row.version) { entries.set(identity(row), value); dirty = true; } },
    save() {
      if (!dirty) return;
      try {
        const text = JSON.stringify({ schema: 1, entries: [...entries] });
        if (Buffer.byteLength(text) <= 8 * 1024 * 1024) atomicWrite(file, text);
        else report(".braindrop", "License cache would exceed 8 MiB");
      } catch { report(".braindrop", "Could not save the license cache"); }
    },
  };
}

async function lookup(row, offline, fetchImpl, cache) {
  const { ecosystem, name, version, license, custom } = row;
  if (license) return { status: "ok", origin: "local", version, licenseRaw: license };
  if (custom || row.resolution === "unresolved") return { status: "unsupported" };
  const hit = cache.get(row);
  if (hit && hit.version === version && hit.licenseRaw) {
    return { status: "ok", origin: "cache", version, licenseRaw: hit.licenseRaw, licenseText: hit.licenseText };
  }
  if (offline) return { status: "offline" };
  const f = ecosystem === "npm" ? await fetchLicense(name, AbortSignal.timeout(25000), version, fetchImpl)
    : ecosystem === "cargo" ? await fetchCrate(name, version, fetchImpl) : await fetchPyPi(name, version, fetchImpl);
  if (f.status === "ok" && f.licenseRaw && (!f.licenseText || f.licenseText.length <= 16000)) {
    cache.set(row, { version, licenseRaw: f.licenseRaw, licenseText: f.licenseText });
  }
  return { ...f, origin: "registry" };
}

function verdict({ license, custom, conflictingLicense, ...row }, result) {
  const { licenseText, ...fetch } = result;
  const { id: licenseId, ...classification } = classifyLicense(fetch.licenseRaw, licenseText);
  if (fetch.status !== "ok") {
    if (row.resolution === "latest") row.resolution = "unresolved";
    classification.level = "unknown";
    classification.label = "License lookup " + fetch.status;
    classification.flags = [{ code: "LOOKUP_UNKNOWN", note: classification.label }];
  }
  return { ...row, version: fetch.version || row.version, fetch, licenseId, ...classification };
}

export async function auditProject(root, { deep = false, offline = false, manifestPaths, files, fetchImpl = fetch, cacheFile } = {}) {
  if (!manifestPaths) ({ manifestPaths, files } = inventory(root));
  manifestPaths = [...new Set(manifestPaths)].sort();
  const issues = new Map();
  const report = (file, reason) => issues.set(file + "\0" + reason, { file, reason });
  const canonicalRoot = realpathSync(root);
  const { manifests, locks } = readProject(canonicalRoot, manifestPaths, files, report);
  const declarationsFound = declarations(manifests, locks, report);
  const installs = locks.flatMap(lock => lock.entries.map(entry => ({
    name: entry.name, version: entry.version, ecosystem: lock.ecosystem, type: entry.dev === undefined ? "unspecified" : entry.dev ? "dev" : "runtime",
    platformFor: entry.platformFor,
    custom: entry.custom, license: entry.license, source: lock.file, resolution: "locked",
  })));
  distinguishLicenses(deep ? [...declarationsFound, ...installs] : declarationsFound, report);
  const direct = unique(declarationsFound);
  const locked = unique(installs);
  const requested = deep ? unique([...direct, ...locked]) : direct;
  const cache = metadataCache(root, cacheFile, report);
  const results = await fetchAllWith(row => lookup(row, offline, fetchImpl, cache), requested, { concurrency: 6 });
  cache.save();
  const byKey = new Map(requested.map((r, i) => [identity(r), results[i]]));
  const classify = row => verdict(row, byKey.get(identity(row)));
  const deps = direct.map(classify);
  const all = requested.map(classify);
  const summary = { total: all.length, ...summarize(all) };
  const { unknown } = summary;
  const devCount = locked.filter(r => r.type === "dev").length;
  const prodCount = locked.filter(r => r.type === "runtime").length;
  const lockStats = !locks.length ? null : {
    file: locks[0].file, files: locks.map(l => l.file), total: locked.length, devCount,
    prodCount, unspecifiedCount: locked.length - devCount - prodCount, directAudited: deps.length,
  };
  if (lockStats && deep) {
    const rows = locked.map(classify);
    lockStats.deep = { ...summarize(rows), rows, flagged: rows.filter(r => r.level !== "ok") };
  }
  const coverage = { manifests: manifestPaths, issues: [...issues.values()], summary, direct: { total: deps.length, ...summarize(deps) },
    unknown, complete: !issues.size && !unknown };
  return { deps, lockStats, coverage, risks: all.filter(r => r.level === "risk") };
}
