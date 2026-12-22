# Braindrop 2.0 implementation checklist

[Quick start](../README.md) · [Workflow diagrams](WORKFLOWS.md) · [Generated repository report](../PROJECT.md)

This branch combines the reliability, architecture, local AI and agent integration milestones into one 2.0 change set. The checkboxes track implemented behavior. Publication and external service checks are listed separately.

## Reliability and coverage

- [x] Resolve pinned and locked package versions before falling back to an explicitly labeled latest estimate.
- [x] Keep multiple installed versions distinct. Record the source manifest, lockfile and lookup origin.
- [x] Count failed lookups as unknown. Report scan exclusions, budgets and incomplete coverage.
- [x] Apply `--strict` to direct and deep findings. Add `--fail-unknown` for incomplete audits.
- [x] Keep JSON output parseable when risks appear and the process exits with status 1.
- [x] Parse grouped license expressions and common conditional Python requirements.
- [x] Scan local license and model-card text for possible usage conditions.
- [x] Check exact public Hugging Face IDs on request and surface missing or ambiguous metadata.
- [x] Repair `-w` and `--model` parsing. Add help, version and invalid-argument handling.
- [x] Exclude generated reports and links. Keep runtime matches separate from tests, docs and examples.
- [x] Preserve notes and lessons, reject damaged markers and guard against concurrent report edits.

Verified by [audit tests](../test/audit.test.js), [CLI regressions](../test/cli.test.js), [inventory tests](../test/inventory.test.js) and [model metadata tests](../test/modelcards.test.js).

## Repository intelligence

- [x] Discover nested manifests and group modules, routes, entry points and direct dependency counts by workspace.
- [x] Read common npm, pnpm, Yarn, Python, uv, Poetry, Cargo and Go declarations and supported lockfiles.
- [x] Identify package, Python, HTML, Go, Rust, Dockerfile and Compose signals where supported.
- [x] Trace literal JavaScript, TypeScript and Python imports plus common Rust module and Go package relationships.
- [x] Report exported names, unresolved local imports, framework and database imports, endpoint evidence and cycles.
- [x] Generate an import diagram and a reverse change-impact report with candidate tests.
- [x] Track file, declaration, lock version and risk changes against a local baseline.
- [x] Detect stale reports on a fresh checkout. Reuse unchanged file and parser results in watch mode.

Verified by [architecture tests](../test/architecture.test.js) and [CLI tests](../test/cli.test.js).

## Local models and project knowledge

- [x] Support LM Studio, Ollama, explicit OpenAI-compatible endpoints, OpenAI and Anthropic.
- [x] Isolate provider credentials and preview a bounded, redacted summary.
- [x] Offer offline scans and reuse cached exact package metadata.
- [x] Store lessons and decisions with dates, sources and Git references where available.
- [x] Queue Git fix subjects, agent suggestions and imported memories for review.
- [x] Recover shared approved records from `PROJECT.md` on a fresh checkout.
- [x] Import project-scoped AgentMemory JSON and export reviewable `memory_save` arguments.

Verified by [provider tests](../test/providers.test.js), [agent pointer tests](../test/agents.test.js) and [knowledge tests](../test/knowledge.test.js).

## Interfaces and documentation

- [x] Add instruction pointers for Codex, Claude Code and Cursor without replacing existing instructions.
- [x] Expose nine read tools over MCP stdio and an optional proposal tool.
- [x] Serve a read-only dashboard with module navigation, impact, licenses, AI, environment, knowledge and change views.
- [x] Add a GitHub overview diagram, five workflow diagrams and the generated example import graph.
- [x] Configure CI for Node 20, 22 and 24 with offline audit, JSON and report-generation checks.

Verified by [MCP tests](../test/mcp.test.js), [dashboard tests](../test/dashboard.test.js) and the [CI workflow](../.github/workflows/ci.yml).

## Boundaries and remaining release checks

- [ ] Exercise live hosted and local inference, registry and public model metadata requests in a connected environment. Automated tests use controlled responses.
- [ ] Confirm dashboard layout in a desktop and mobile browser. DOM interaction tests cover filtering, navigation and refresh behavior.
- [ ] Validate a real AgentMemory export selected by its owner. The integration uses explicit file exchange without automatic synchronization.
- [ ] Review and merge the branch, then publish the npm package when ready.

Static extraction covers common syntax. Dynamic imports with computed names, custom aliases and framework-specific routing can produce gaps. Go dependencies currently have inventory coverage only. A successful metadata match describes a public repository declaration. It does not establish that a local checkpoint matches that revision.
