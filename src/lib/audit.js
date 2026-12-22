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
import { classifyLicense, summarize } from "./licenses.js";

const identity = (d) => JSON.stringify([d.ecosystem, d.name, d.version || null, d.version ? null : d.range]);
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
        if (project) manifests.push({ file, dir, ...project });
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

function declarations(manifests, locks, report) {
  const rows = [];
  const locals = new Map(manifests.filter(m => m.name).map(m => [m.name, m]));
  for (const manifest of manifests) {
    const { ecosystem, file, dir } = manifest;
    const nearby = locks.filter(l => l.ecosystem === ecosystem &&
      (l.dir === "." || dir === l.dir || dir.startsWith(l.dir + "/")));
    const lock = nearby[0];
    if (lock && nearby[1]?.dir === lock.dir) report(file, "Multiple lockfiles for the same manager family. Verify the active lockfile");
    for (const dep of manifest.deps) {
      const alias = ecosystem === "npm" && /^npm:((?:@[\w.-]+\/)?[\w.-]+)(?:@(.*))?$/.exec(dep.range);
      const name = normalize(ecosystem, alias ? alias[1] : dep.name);
      const range = alias ? alias[2] || "*" : dep.range;
      const pinned = pin(ecosystem, range);
      const local = ecosystem === "npm" && locals.get(name);
      const workspace = local && (dep.range.startsWith("workspace:") || (!pinned || pinned === local.version));
      const linked = /^(?:file:|link:|workspace:|git|https?:|local-or-custom|npm:|[./])|\//i.test(range);
      let match = lock && lockedVersion(lock, dir, name, range, pinned, alias && dep.name);
      if (match && pinned && match.version !== pinned) {
        report(file, `Pin and lock disagree for ${name}. Auditing the declared pin separately`);
        match = null;
      }
      const localProject = workspace && !match;
      const inherited = match && ecosystem === "cargo" && range === "workspace:*";
      const custom = !!(localProject || match?.custom || (linked && !inherited) || ecosystem === "go");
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

function verdict({ license, custom, ...row }, result) {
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
  const direct = unique(declarations(manifests, locks, report));
  const locked = unique(locks.flatMap(lock => lock.entries.map(entry => ({
    name: entry.name, version: entry.version, ecosystem: lock.ecosystem, type: entry.dev === undefined ? "unspecified" : entry.dev ? "dev" : "runtime",
    custom: entry.custom, license: entry.license, source: lock.file, resolution: "locked",
  }))));
  const requested = deep ? unique([...direct, ...locked]) : direct;
  const cache = metadataCache(root, cacheFile, report);
  const results = await fetchAllWith(row => lookup(row, offline, fetchImpl, cache), requested, { concurrency: 6 });
  cache.save();
  const byKey = new Map(requested.map((r, i) => [identity(r), results[i]]));
  const classify = row => verdict(row, byKey.get(identity(row)));
  const deps = direct.map(classify);
  const all = requested.map(classify);
  const unknown = all.filter(r => r.level === "unknown").length;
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
  const coverage = { manifests: manifestPaths, issues: [...issues.values()], direct: { total: deps.length, ...summarize(deps) },
    unknown, complete: !issues.size && !unknown };
  return { deps, lockStats, coverage, risks: all.filter(r => r.level === "risk") };
}
