import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { inventory } from "./inventory.js";
import { collectSignals, gitFacts, mineConventions } from "./analyze.js";
import { describeArchitecture, assessHealth } from "./insights.js";
import { analyzeComplexity } from "./complexity.js";
import { analyzeUnused } from "./unused.js";
import { buildArchitecture } from "./architecture.js";
import { auditProject } from "./audit.js";
import { fingerprintStack } from "./stack.js";
import { scanEnvVars } from "./envscan.js";
import { scanModelRefs } from "./models.js";
import { listKnowledge } from "./knowledge.js";
import { checkName } from "./trademark.js";
import { buildPrompt, callLLM, redactSecrets } from "./llm.js";
import { adoptProject, hasBraindropMarkers, mergeProject, renderProjectMd } from "./generator.js";
import { atomicWrite, compare, readOrdinary, saveSnapshot, sealReport, snapshot, stateDir } from "./state.js";

export const version = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")).version;

function components(manifestPaths, graph, deps) {
  const roots = new Set(manifestPaths.map((p) => posix.dirname(p)));
  for (const s of graph.services) roots.add(posix.dirname(s.path));
  function owner(path) {
    let dir = posix.dirname(path);
    while (!roots.has(dir) && dir !== ".") dir = posix.dirname(dir);
    return dir;
  }
  const summaries = new Map(
    [...roots]
      .sort()
      .map((path) => [
        path,
        { path, manifests: [], entrypoints: [], services: [], routes: [], modules: 0, dependencies: 0, risks: 0 },
      ]),
  );
  for (const p of manifestPaths) summaries.get(owner(p)).manifests.push(p);
  for (const key of ["entrypoints", "services", "routes"])
    for (const e of graph[key]) summaries.get(owner(e.path))?.[key].push(e);
  for (const n of graph.nodes) {
    const summary = summaries.get(owner(n.path));
    if (summary) summary.modules++;
  }
  for (const row of deps)
    for (const dir of new Set((row.sources || [row.source]).map(owner))) {
      const summary = summaries.get(dir);
      if (summary) {
        summary.dependencies++;
        if (row.level === "risk") summary.risks++;
      }
    }
  return [...summaries.values()];
}

function subjects(root) {
  try {
    return execFileSync("git", ["log", "-n", "100", "--format=%s"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
}

// A scan session reuses unchanged file objects and per-file scanner results in memory.
// Raw source, provider credentials and environment values never enter the exported report.
export function createScanner(root, options = {}) {
  let previous;
  return async function scan() {
    const tree = inventory(root, { previous });
    previous = new Map(tree.files.map((f) => [f.path, f]));
    const signals = collectSignals(root, tree);
    const architecture = buildArchitecture(root, tree.files);
    const cache = join(stateDir(root, options.write && !options.offline), "licenses.json");
    const useCache = options.offline ? existsSync(cache) : options.write;
    const audit = await auditProject(root, {
      files: tree.files,
      manifestPaths: tree.manifestPaths,
      offline: options.offline,
      deep: options.deep,
      cacheFile: useCache ? cache : undefined,
    });
    if (tree.coverage.truncated) {
      audit.coverage.complete = false;
      audit.coverage.issues.push({ file: ".", reason: "Incomplete file inventory" });
    }
    const languages = new Set(signals.languages.map((l) => l.lang));
    const hints = [];
    if (
      languages.has("Python") &&
      !tree.manifestPaths.some((p) => /pyproject\.toml|requirements[^/]*\.txt/.test(p))
    )
      hints.push("Python files detected without a supported dependency manifest.");
    if (languages.has("Rust") && !tree.manifestPaths.some((p) => p.endsWith("Cargo.toml")))
      hints.push("Rust files detected without Cargo.toml.");
    const envInfo = scanEnvVars(root, tree);
    const modelRefs = scanModelRefs(root, tree);
    if (options.verifyModels) {
      const { verifyModelCards } = await import("./modelcards.js");
      modelRefs.cards = await verifyModelCards(modelRefs, { offline: !!options.offline });
    }
    const data = {
      version,
      signals,
      architecture,
      envInfo,
      modelRefs,
      hints,
      gitFacts: signals.isGit ? gitFacts(root) : null,
      conventions: mineConventions(signals.isGit ? subjects(root) : [], signals.pkg),
      stack: fingerprintStack({
        depNames: audit.deps.map((d) => d.name),
        topLevelNames: signals.topLevel.map((e) => e.name),
      }),
      workspaces: components(tree.manifestPaths, architecture, audit.deps),
      auditRows: audit.deps,
      auditCoverage: audit.coverage,
      coverage: tree.coverage,
      risks: audit.risks,
      lockStats: audit.lockStats,
      knowledge: listKnowledge(root),
      generatedAt: new Date().toISOString(),
    };
    data.guide = describeArchitecture(architecture, tree.coverage, signals.description);
    data.complexity = analyzeComplexity(tree.files, architecture);
    data.unused = analyzeUnused(tree.files, architecture);
    data.health = assessHealth(data);
    const path = join(root, "PROJECT.md");
    const existing = readOrdinary(path);
    const current = snapshot(tree.files, data);
    data.fingerprint = current.fingerprint;
    const changes = compare(root, current, existing);
    const { pkg, root: unused, ...publicSignals } = signals;
    publicSignals.lastCommit = redactSecrets(signals.lastCommit);
    const report = {
      tool: "braindrop",
      version,
      target: { name: signals.name, path: root },
      signals: {
        ...publicSignals,
        description: redactSecrets(signals.description || "") || null,
        topLevel: signals.topLevel.map((e) => e.name),
      },
      gitFacts: data.gitFacts,
      conventions: data.conventions,
      hints,
      stack: data.stack,
      coverage: tree.coverage,
      architecture,
      workspaces: data.workspaces,
      guide: data.guide,
      complexity: data.complexity,
      unused: data.unused,
      health: data.health,
      envInfo: { ...envInfo, used: envInfo.used.map((u) => u.name) },
      modelRefs,
      deps: audit.deps,
      lockStats: audit.lockStats,
      auditCoverage: audit.coverage,
      risks: audit.risks,
      knowledge: data.knowledge,
      changes,
    };
    if (options.preview) report.prompt = buildPrompt(data);
    if (!options.write || (options.watch && !changes.stale)) return report;

    if (existing !== null && !hasBraindropMarkers(existing) && !options.force)
      throw Error("PROJECT.md has no managed sections. Use --force to preserve it as Notes.");
    if (!options.offline && !options.skipName)
      data.nameClearance = report.nameCheck = await checkName(signals.name);
    if (options.llm) {
      const result = await callLLM(buildPrompt(data), process.env, { ...options, rootDir: root });
      if (result.ok) {
        data.analysis = result.text;
        report.narrative = { ok: true, provider: result.provider, model: result.model };
      } else report.narrative = result;
    }
    const next =
      existing === null
        ? renderProjectMd(data)
        : hasBraindropMarkers(existing)
          ? mergeProject(existing, data)
          : adoptProject(existing, data);
    if (readOrdinary(path) !== existing)
      throw Error("PROJECT.md changed during the scan. Retry to merge the latest notes.");
    atomicWrite(path, sealReport(next));
    saveSnapshot(root, current);
    report.written = path;
    return report;
  };
}
