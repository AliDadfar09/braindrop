#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { redactSecrets } from "./lib/llm.js";
import { parseArgs } from "node:util";
import { realpathSync, statSync, writeFileSync } from "node:fs";
import { resolve, relative, basename, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { createScanner, version } from "./lib/project.js";
import { buildArchitecturePrompt, explainArchitecture } from "./lib/explain.js";
import { analyzeImpact } from "./lib/architecture.js";
import { platformSummary, reviewFindings } from "./lib/licenses.js";
import { checkName } from "./lib/trademark.js";
import { initAgents } from "./lib/agents.js";
import {
  listKnowledge,
  addKnowledge,
  reviewKnowledge,
  importAgentMemory,
  exportAgentMemory,
} from "./lib/knowledge.js";
import { checkoutGithub, isRemote } from "./lib/github.js";
import { atomicWrite, readOrdinary } from "./lib/state.js";

const HELP = `Braindrop ${version} · repository context and dependency reports

Usage
  braindrop [scan] [dir|GitHub URL]      Inspect local code or a public GitHub repo
  braindrop export [dir|GitHub URL]      Save a standalone interactive HTML report
  braindrop explain [dir] [--file path]  Describe architecture locally. Add --llm for LM Studio
  braindrop impact <file> [dir]          Find dependent modules, routes and tests
  braindrop workspaces [dir]             Summarize each service and package
  braindrop diff [dir]                   Compare with the last local write
  braindrop check [dir]                  Exit 1 for a missing or stale report
  braindrop watch [dir] [--interval ms]  Refresh changed project context locally
  braindrop init [dir] --agent <name>    Add pointers for codex, claude, cursor or all
  braindrop lesson list|pending [dir]    Read approved or proposed knowledge
  braindrop lesson add "text" [dir]      Save a lesson or use --kind decision
  braindrop lesson suggest [dir]         Queue recent fixes and reverts for review
  braindrop lesson approve|reject ID [dir]
  braindrop memory import file [dir] --project ID
  braindrop memory export [dir] --project ID
  braindrop mcp [dir] [--allow-record]   Start a local stdio server
  braindrop serve [dir ...] [--port N]   Switch between up to eight repositories
  braindrop --check-name [name]          Check public names and domain records

Options
  -w, --write          Refresh PROJECT.md and save a local snapshot
  --output FILE.html   Export path (default braindrop-report.html in the current directory)\n  --force              Adopt unmanaged PROJECT.md or replace an existing HTML export
  --json               Emit machine-readable output
  --deep               Audit resolved lockfile versions, including transitive packages
  --verify-models      Check declared licenses of explicit Hugging Face IDs
  --strict             Exit 1 for risk-level dependencies in the requested scan
  --fail-unknown       Also exit 1 for an incomplete audit or truncated scan
  --offline            Skip external APIs. Explicit local model requests are allowed
  --no-trademark       Skip automatic name lookups on write
  --llm                Add a narrative with --write or enable LM Studio in explain or serve
  --file PATH          Focus explain on a project-relative module
  --provider NAME      openai | anthropic | lmstudio | ollama | custom
  --model ID           Select a model
  --base-url URL       Explicit inference endpoint for local or custom providers
  --preview-prompt     Preview a redacted prompt offline without writing
  -h, --help           Show usage
  -v, --version        Show version

Regular scans may query package registries. Use --offline for private repositories.`;

function parse(args) {
  const flags = [
    "json",
    "force",
    "deep",
    "strict",
    "offline",
    "no-trademark",
    "llm",
    "preview-prompt",
    "fail-unknown",
    "verify-models",
    "allow-record",
    "check-name",
  ];
  const strings = ["provider", "model", "base-url", "agent", "project", "kind", "port", "interval", "file", "output"];
  const options = Object.fromEntries([
    ...flags.map((k) => [k, { type: "boolean" }]),
    ...strings.map((k) => [k, { type: "string" }]),
  ]);
  Object.assign(options, {
    write: { type: "boolean", short: "w" },
    help: { type: "boolean", short: "h" },
    version: { type: "boolean", short: "v" },
  });
  return parseArgs({ args, options, allowPositionals: true });
}
const print = (value) => {
  const text = typeof value === "string" ? value.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, "") : JSON.stringify(value, null, 2);
  process.stdout.write(text + "\n");
};
function number(value, min, max) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw Error("Expected a number between " + min + " and " + max);
  return n;
}

function summary(report) {
  const { target, signals, coverage, architecture, envInfo, modelRefs, lockStats, auditCoverage, risks } = report;
  const lines = [
    "Braindrop " + version + " · " + target.name,
    [signals.branch && signals.branch + " · " + signals.commits + " commits", report.stack]
      .filter(Boolean)
      .join(" · "),
    coverage.scanned +
      " files · " +
      architecture.nodes.length +
      " modules · " +
      architecture.edges.length +
      " resolved imports · " +
      architecture.cycles.length +
      " cycles · " + architecture.unresolved.length + " unresolved" +
      (architecture.excludedImports.length ? " · " + architecture.excludedImports.length + " excluded" : ""),
    report.health.score === null ? "Health        No supported runtime modules to score." :
      "Health        " + report.health.score + "/100" + (report.health.partial ? " · partial coverage" : "") +
      report.health.rules.filter(r => r.points).map(r => " · " + r.label + " −" + r.points).join(""),
    "Code review   " + report.complexity.findings.length + " size or complexity findings · " +
      report.unused.files.length + " possibly unused files · " + report.unused.exports.length + " possibly unused exports",
    ...report.complexity.findings.slice(0, 3).map(f => "  " + f.path + ":" + f.line + " · " +
      (f.kind === "file" ? f.score + " lines" : f.name + " · estimated complexity " + f.score)),
    ...[...report.unused.files, ...report.unused.exports].slice(0, 3).map(f => "  Review " + f.path +
      (f.name ? ":" + f.line + " · " + f.name : "") + " · " + f.reason),
    ...coverage.warnings,
    ...report.hints,
    "Entry points  " + ([...new Set(architecture.entrypoints.map((e) => e.path))].join(", ") || "none identified"),
    "Environment   " +
      envInfo.used.length +
      " referenced names · " +
      envInfo.missing.length +
      " absent from scanned env files",
    "AI references " +
      (modelRefs.families.map((f) => f.family).join(", ") || "no likely model IDs") +
      " · " +
      modelRefs.datasets.length +
      " datasets",
    "Manifests     " + (auditCoverage.manifests.join(", ") || "none"),
    "Dependencies  " + report.deps.length + " direct · " + (lockStats?.total || 0) + " locked versions",
    ...report.deps.map(
      (d) =>
        "  " +
        d.level.padEnd(8) +
        " " +
        d.name +
        "@" +
        (d.version || "?") +
        " · " +
        (d.licenseId || d.label) +
        " · " +
        d.resolution +
        " · " +
        d.source,
    ),
  ];
  if (lockStats?.deep) {
    const { ok, watch, risk, unknown, flagged } = lockStats.deep;
    lines.push("Deep audit    " + ok + " OK · " + watch + " watch · " + risk + " risk · " + unknown + " unknown");
    const findings = reviewFindings(flagged);
    for (const d of findings.slice(0, 20))
      lines.push("  " + d.level + " · " + d.name + "@" + d.version + platformSummary(d) +
        " · " + (d.licenseId ? d.licenseId + " · " : "") + d.label);
    if (findings.length > 20)
      lines.push("  Showing 20 of " + findings.length + " findings. Use --json for the full list.");
  }
  if (!auditCoverage.complete)
    lines.push(
      "Incomplete audit · " + auditCoverage.unknown + " unknown lookups",
      ...auditCoverage.issues.map((i) => "  " + i.file + " · " + i.reason),
    );
  if (risks.length) lines.push("Risks         " + risks.map((r) => r.name + "@" + r.version).join(", "));
  for (const f of modelRefs.licenseEvidence) for (const flag of f.flags) lines.push(f.path + " · " + flag.note);
  for (const card of report.modelRefs.cards || [])
    lines.push("  " + card.id + " · " + card.status + " · " + (card.license || card.reason));
  if (report.narrative)
    lines.push(
      report.narrative.ok
        ? "Analysis from " + report.narrative.model
        : "Analysis skipped · " + report.narrative.error + " · " + report.narrative.hint,
    );
  if (report.written) lines.push("Updated " + report.written);
  return lines.filter(Boolean).join("\n");
}

async function main() {
  const { values: v, positionals: args } = parse(process.argv.slice(2));
  if (v.help) return print(HELP);
  if (v.version) return print(version);
  if (v["check-name"]) {
    if (v.offline) throw Error("Name checks require external lookups.");
    const name = args.shift() || basename(process.cwd());
    if (args.length || !/^(?:@[\w.-]+\/)?[\w.-]+$/.test(name))
      throw Error("Provide a single package or domain name.");
    const result = await checkName(name);
    print(v.json ? result : [...result.lines, ...result.issues].join("\n"));
    if (v.strict && !result.overall) process.exitCode = 1;
    return;
  }
  const commands = [
    "scan",
    "export",
    "diff",
    "check",
    "watch",
    "impact",
    "explain",
    "workspaces",
    "init",
    "lesson",
    "memory",
    "mcp",
    "serve",
  ];
  const cmd = commands.includes(args[0]) ? args.shift() : "scan";
  const action = ["lesson", "memory"].includes(cmd) ? args.shift() : null;
  const arg = cmd === "impact" || ["add", "approve", "reject", "import"].includes(action) ? args.shift() : null;
  if (args.length > (cmd === "serve" ? 8 : 1)) throw Error("Expected one directory or up to eight with serve.");
  if (v.output !== undefined && (cmd !== "export" || !/\.html$/i.test(v.output)))
    throw Error("Use export --output with an HTML filename ending in .html.");
  const inputs = args.length ? args : ["."];
  const remote = inputs.some(isRemote);
  if (remote && v.offline) throw Error("A GitHub URL needs network access. Use a local directory with --offline.");
  if (remote && (v.write || !["scan", "impact", "explain", "workspaces", "serve", "export"].includes(cmd)))
    throw Error("Remote checkouts are temporary. Use a read-only scan or export, or clone locally to write.");
  const preview = v["preview-prompt"];
  if (v.file !== undefined && cmd !== "explain") throw Error("Use --file with explain.");
  if ((cmd === "explain" || (cmd === "serve" && v.llm)) && v.provider && v.provider !== "lmstudio")
    throw Error("Architecture explanations use local LM Studio only.");
  if ((v.write && cmd !== "scan") || (preview && (v.write || !["scan", "explain"].includes(cmd))) ||
      (v.llm && !(v.write || preview || cmd === "serve" || cmd === "explain")))
    throw Error("Use --write [--llm] with scan, or --preview-prompt on its own.");
  if (remote && preview) throw Error("Prompt previews require a local directory.");
  const checkouts = [];
  const cleanup = () => { for (const checkout of checkouts) checkout.cleanup(); };
  if (remote) {
    for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"])
      process.once(signal, () => process.exit(0)); // checkoutGithub registers synchronous exit cleanup.
  }
  let serving = false;
  try {
    const targets = [];
    for (const input of inputs) {
      if (isRemote(input)) {
        const checkout = await checkoutGithub(input);
        checkouts.push(checkout);
        targets.push(checkout);
      } else {
        const root = realpathSync(resolve(input));
        if (!statSync(root).isDirectory()) throw Error("Expected a project directory. See --help.");
        targets.push({ root, name: basename(root) || root });
      }
    }
    const server = await execute({ v, cmd, action, arg, preview, targets });
    if (cmd === "serve") {
      server.once("close", cleanup);
      serving = true;
    }
  } finally {
    if (!serving) cleanup();
  }
}

async function execute({ v, cmd, action, arg, preview, targets }) {
  const { root, url } = targets[0];
  if (cmd === "init") return print(initAgents(root, v.agent));
  if (cmd === "lesson") {
    if (action === "list" || action === "pending")
      return print(listKnowledge(root, { pending: action === "pending" }));
    if (action === "suggest") {
      if (!statSync(resolve(root, ".git"), { throwIfNoEntry: false }))
        throw Error("Git history is required for suggestions.");
      const output = execFileSync("git", ["log", "-n", "100", "--format=%H%x09%s"], {
        cwd: root,
        encoding: "utf8",
      });
      const proposed = [];
      for (const line of output.split("\n")) {
        const found = /^([0-9a-f]{40,64})\t((?:fix|revert)(?:\([^)]+\))?!?: .+)$/i.exec(line);
        if (!found || /<!--\s*braindrop:/i.test(line)) continue;
        const row = addKnowledge(root, {
          source: "git",
          pending: true,
          commit: found[1],
          content: redactSecrets(found[2]).slice(0, 500),
        });
        if (row.status === "pending") proposed.push(row);
        if (proposed.length === 10) break;
      }
      return print(proposed);
    }
    if (action === "add") return print(addKnowledge(root, { content: arg, kind: v.kind }));
    if (action === "approve" || action === "reject")
      return print(reviewKnowledge(root, arg, action === "approve"));
    throw Error("Use lesson list, pending, suggest, add, approve or reject.");
  }
  if (cmd === "memory") {
    const opts = { project: v.project };
    if (action === "import" && arg)
      return print(importAgentMemory(root, JSON.parse(readOrdinary(resolve(arg))), opts));
    if (action === "export") return print(exportAgentMemory(root, opts));
    throw Error("Use memory import <file> or export with --project.");
  }
  const scan = createScanner(root, {
    offline: Boolean(url) || v.offline || preview || cmd !== "scan",
    skipName: v["no-trademark"],
    write: v.write || cmd === "watch",
    watch: cmd === "watch",
    force: v.force,
    deep: v.deep,
    llm: v.llm,
    verifyModels: v["verify-models"],
    preview: preview && cmd === "scan",
    provider: v.provider,
    model: v.model,
    baseUrl: v["base-url"],
  });
  if (cmd === "mcp") {
    const { serveMcp } = await import("./lib/mcp.js");
    return serveMcp({ root, version, scan, allowRecord: v["allow-record"] });
  }
  const explain = (report, file) => explainArchitecture(report, { file, model: v.model, baseUrl: v["base-url"] });
  if (cmd === "serve") {
    const { serveDashboard, githubSourceBase } = await import("./lib/dashboard.js");
    const { chooseFolder } = await import("./lib/picker.js");
    const project = ({ root, name, url }) => ({
      root, name: url ? url.slice("https://github.com/".length) : name,
      sourceBase: () => githubSourceBase(root),
      scan: async () => {
        if (realpathSync(root) !== root) throw Error("Project path changed. Reopen the directory.");
        return createScanner(root, { offline: true, deep: v.deep })();
      },
    });
    const projects = [...new Map(targets.map(t => [t.root, project(t)])).values()];
    const server = await serveDashboard({
      port: number(v.port ?? 4173, 0, 65535), projects, explain: v.llm ? explain : undefined,
      chooseFolder: async () => {
        const path = await chooseFolder();
        if (!path) return null;
        const root = realpathSync(path);
        if (!statSync(root).isDirectory()) throw Error("Choose a directory.");
        return project({ root, name: basename(root) || "Project" });
      },
    });
    print("http://127.0.0.1:" + server.address().port);
    return server;
  }
  if (cmd === "watch") {
    const interval = number(v.interval ?? 2000, 250, 3600000);
    let initial = true;
    while (true) {
      const report = await scan();
      if (initial || report.written)
        print(v.json ? JSON.stringify(report) : summary(report) + "\nWatching for changes…");
      initial = false;
      await wait(interval);
    }
  }
  const report = await scan();
  if (url) {
    report.target = { name: targets[0].name, url };
    report.hints.push("Temporary GitHub checkout. History covers the latest commit only.");
  }
  if (
    (v.strict && report.risks.length) ||
    (v["fail-unknown"] && (!report.auditCoverage.complete || report.coverage.truncated))
  )
    process.exitCode = 1;
  if (cmd === "export") {
    const { exportHtml, githubSourceBase } = await import("./lib/dashboard.js");
    const output = resolve(v.output || "braindrop-report.html");
    const html = exportHtml(report, () => githubSourceBase(root));
    if (v.force) atomicWrite(output, html);
    else {
      try { writeFileSync(output, html, { flag: "wx", mode: 0o600 }); }
      catch (e) {
        if (e.code === "EEXIST") throw Error("HTML export exists. Choose another --output or use --force.");
        throw e;
      }
    }
    return print(v.json ? { output, name: report.target.name, health: report.health.score } : "Saved " + output);
  }
  if (cmd === "explain") {
    const file = v.file === undefined ? undefined : relative(root, resolve(root, v.file)).split(sep).join("/");
    if (preview) {
      const prompt = buildArchitecturePrompt(report, file);
      return print(v.json ? { prompt } : prompt);
    }
    if (!(v.llm || v.model || v.provider || v["base-url"])) {
      const text = file === undefined ? report.guide.overview.join("\n\n") :
        report.guide.modules.find(m => m.path === file)?.text;
      if (!text) throw Error("Choose a module included in the scan with --file.");
      return print(v.json ? { ok: true, provider: "static", file, text } : text);
    }
    const result = await explain(report, file);
    if (!result.ok) process.exitCode = 1;
    return print(v.json ? result : result.ok ? result.text : result.error + ". " + result.hint);
  }
  if (cmd === "impact") {
    if (!arg) throw Error("Supply a module path relative to the project.");
    const impact = analyzeImpact(report.architecture, relative(root, resolve(root, arg)));
    if (!impact.found) process.exitCode = 1;
    return print(impact);
  }
  if (cmd === "workspaces") return print(report.workspaces);
  if (cmd === "check" || cmd === "diff") {
    if (cmd === "check" && report.changes.stale) process.exitCode = 1;
    return print(
      v.json || cmd === "diff"
        ? report.changes
        : report.changes.stale
          ? "PROJECT.md is stale or missing. Run braindrop --write."
          : "PROJECT.md is current.",
    );
  }
  if (preview) return print(v.json ? { prompt: report.prompt } : report.prompt);
  print(v.json ? report : summary(report));
}

main().catch((err) => {
  const error = err.message || String(err);
  if (process.argv.includes("--json")) print({ error });
  else console.error("braindrop: " + error);
  process.exitCode = 2;
});
