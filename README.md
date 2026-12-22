# Braindrop

[![CI](https://github.com/AliDadfar09/braindrop/actions/workflows/ci.yml/badge.svg)](https://github.com/AliDadfar09/braindrop/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/braindrop.svg)](https://www.npmjs.com/package/braindrop)
![Node 20 or newer](https://img.shields.io/badge/node-20%2B-276749)
![MIT license](https://img.shields.io/badge/license-MIT-205d8b)

**Explore a repository without an AI model or API key.** Braindrop traces imports, identifies entry points, finds related tests and writes a shared [PROJECT.md](PROJECT.md). Run it locally with Node.js 20 or newer. No build step, account or runtime dependencies are required.

[Workflow diagrams](docs/WORKFLOWS.md) · [Implementation checklist](docs/PLAN.md) · [Example report](PROJECT.md)

## Quick start

From your project directory, run a read-only scan with a pinned release or start the dashboard.

```sh
npx braindrop@2.0.0 --offline
npx braindrop@2.0.0 serve --deep
```

To try the 2.2 preview from this checkout, run the CLI directly. The commands pinned to 2.0.0 above use the published release.

```sh
node src/index.js --offline
node src/index.js impact src/lib/inventory.js
node src/index.js --write --deep --offline
node src/index.js serve --deep
```

Open the printed loopback URL. In the 2.2 preview, **Overview** shows unresolved imports, circular groups, license verdicts, environment gaps and report freshness. Select a card to review the findings. Use **Graph** to search, zoom and pan, then **Inspect module** to see callers, imports, affected tests and import locations. Stop the server with Ctrl+C.

For repositories with a recognized GitHub origin, source links open the committed version at the scanned HEAD. Uncommitted edits can shift line numbers, and unpushed files may be unavailable on GitHub. With other remotes, module references stay in the local explorer. The server has no file-reading route.

### Explore another project without AI

From this checkout, replace the example directories with your own.

```sh
node src/index.js serve ../web-app ../api --deep --offline
node src/index.js explain ../web-app
node src/index.js explain ../web-app --file src/index.js
node src/index.js export ../web-app --deep --output web-app.html
```

- **Switch repository** changes the active project. **Add folder** opens the desktop folder chooser on the computer running Braindrop. A session accepts up to eight projects. On a headless computer, pass directories at startup. Linux uses Zenity or KDialog, macOS uses its native dialog and Windows uses PowerShell with Windows Forms.
- **Overview** includes a reading guide, entry points and a health score. Expand the score to see every deduction. The guide uses manifest declarations, import locations and routes. It can trace a declared TypeScript build output back to a unique source when `tsconfig.json` specifies both `rootDir` and `outDir`.
- **Code review** highlights large files and complex functions, links to the evidence and lists possible unused JavaScript and TypeScript code. Review suggestions before removing anything. [See the scoring rules and coverage limits](docs/WORKFLOWS.md#8-interpret-a-health-score).
- **Export HTML** downloads the selected scan as an interactive file. The CLI writes `braindrop-report.html` in the current directory unless you specify `--output`. Existing files require `--force`. Open the saved HTML in a browser without Node, a server or an internet connection. It includes repository metadata, paths, environment variable names and source links. It excludes other projects, project notes, source bodies, script bodies, environment values and model responses. Review the file before sharing it. Following a GitHub link uses the network.

### Scan a public GitHub repository

```sh
node src/index.js https://github.com/AliDadfar09/braindrop
node src/index.js serve https://github.com/AliDadfar09/braindrop --deep
node src/index.js export https://github.com/AliDadfar09/braindrop --output braindrop.html
```

Git downloads a temporary checkout of the latest default-branch commit. Project scripts, dependency installation and submodule downloads are skipped. History is limited to one commit. The CLI removes the checkout after the command finishes or the dashboard stops. A URL requires network access and an installed Git client. Use a local copy for private repositories, other hosts, `--offline` or `--write`. URL scans use local audit evidence after checkout. Missing metadata can yield unknown verdicts.

### Optional LM Studio explanations

`explain` uses static analysis by default and leaves `PROJECT.md` untouched. To add a local model, start LM Studio and opt in with `--llm` or an explicit model setting. With a single available model you can omit `--model` when using `--llm`.

```sh
node src/index.js explain . --preview-prompt
node src/index.js explain . --llm --model MODEL_ID
node src/index.js serve . --deep --llm --model MODEL_ID
```

In the dashboard, only clicking **Explain with LM Studio** starts inference. Check generated claims against the cited locations. [Read the graph and explanation workflow](docs/WORKFLOWS.md#6-explore-a-repository-and-explain-a-module).

To inspect a different project, pass its directory after the command. Use `node src/index.js --help` for the full command list. Examples below use the executable provided by a local install such as `npm link`.

## How a scan works

```mermaid
flowchart TD
    A[Repository and Git history] --> B[Build a file inventory]
    B --> C[Trace imports and routes]
    B --> D[Resolve package versions]
    B --> E[Find model and environment references]
    D --> F{Local license available?}
    F -->|Yes| G[Classify the license]
    F -->|No| H{Registry access enabled?}
    H -->|Yes| I[Look up package metadata]
    I --> G
    H -->|No| J[Mark the lookup unknown]
    C --> K[Assemble findings with sources]
    G --> K
    J --> K
    E --> K
    K --> L[Terminal or JSON]
    K --> M[Managed PROJECT.md]
    K --> N[Dashboard or MCP]
    classDef source fill:#e0f2fe,stroke:#0284c7,color:#0c4a6e
    classDef result fill:#dcfce7,stroke:#16a34a,color:#14532d
    classDef gap fill:#fef3c7,stroke:#d97706,color:#78350f
    class A,B source
    class K,L,M,N result
    class J gap
```

See [the workflow guide](docs/WORKFLOWS.md) for the audit decision tree, the change-impact example, the knowledge review process and the MCP session diagram.

## Everyday commands

| Task | Command |
|---|---|
| Inspect a project without external requests | `braindrop --offline ./project` |
| Refresh the report and local baseline | `braindrop -w --offline --deep` |
| Inspect a package or service inside a monorepo | `braindrop workspaces` |
| Find modules and tests affected by a change | `braindrop impact src/lib/audit.js` |
| Review changes since the last local write | `braindrop diff --deep` |
| Check a committed report for drift | `braindrop check --deep` |
| Refresh context as files change | `braindrop watch --deep` |
| Start the read-only dashboard | `braindrop serve --port 4173 --deep` |
| Inspect public naming signals | `braindrop --check-name example-name` |
| Inspect exact public model and dataset IDs | `braindrop --verify-models --json` |

`--write` refreshes marked sections and preserves handwritten lessons and surrounding notes. If a pre-existing report has no markers, `--force` adopts it into Notes. Review the diff before committing. Add `.braindrop/` to the target repository's Git ignore rules to keep local snapshots, review queues and caches private. Approved lessons are included in the shared report.

## Audit dependencies in CI

The 2.2 preview recognizes MPL-2.0 as file-level copyleft with a `watch` verdict. The terminal, dashboard and generated report group matching optional npm platform builds under their parent. Expand the package in **Licenses** to inspect the names. The JSON audit keeps every version, and the policy checks use the full set. Overview uses `auditCoverage.summary` so a direct dependency with a matching lockfile version counts once.

```sh
braindrop --deep --strict --fail-unknown --json > braindrop-report.json
```

| Exit | Meaning |
|---|---|
| `0` | Requested checks passed |
| `1` | A selected gate failed, a report is stale, or an impact target is absent |
| `2` | Invalid arguments or execution failure |

`--strict` checks risk-level dependencies in the selected scope. Add `--deep` to include locked versions. `--fail-unknown` additionally fails when lookup or parsing coverage is incomplete. An estimated latest release is labeled explicitly. Use `--offline` to rely on local metadata and an existing cache.

The parsers handle common npm, pnpm, Yarn, Python, Poetry, uv and Cargo formats. Go modules are inventoried without an external license resolver. Static analysis can miss dynamic loading, aliases, complex manifest syntax and execution-time routing. A model mention alone cannot identify its exact terms. These findings are for review. The name check looks at npm, GitHub organizations and selected domains and supplies a manual trademark search link.

## Give an agent context

```sh
braindrop init --agent all
braindrop lesson add "Run the CLI regression suite after changing option parsing."
braindrop lesson suggest
braindrop lesson pending
braindrop lesson approve RECORD_ID
braindrop --write --offline
```

`init` adds pointers to `AGENTS.md`, `CLAUDE.md` and `.cursor/rules/braindrop.mdc`, preserving existing instructions. You can select `codex`, `claude` or `cursor` individually. Suggestions come from recent Git fix and revert subjects. Review each suggestion before approval.

For MCP clients, replace the two paths with the absolute paths to Braindrop and your target project.

```json
{
  "mcpServers": {
    "braindrop": {
      "command": "node",
      "args": ["/path/to/braindrop/src/index.js", "mcp", "/path/to/project", "--deep"]
    }
  }
}
```

The server offers nine read-only tools. Add `--allow-record` to let agents propose lessons for review. [The integration guide](docs/WORKFLOWS.md) lists the tools and covers AgentMemory transfers.

## Optional AI analysis

```sh
braindrop --preview-prompt
braindrop --write --offline --llm --provider lmstudio --model MODEL_ID
braindrop --write --offline --llm --provider ollama --model MODEL_ID
braindrop --write --llm --provider custom --base-url https://example.org/v1 --model MODEL_ID
```

LM Studio defaults to `http://127.0.0.1:1234/v1`. Ollama uses `http://127.0.0.1:11434`. Hosted OpenAI and Anthropic providers accept their respective API keys. Custom endpoints use `BRAINDROP_CUSTOM_API_KEY`, and local providers can use `BRAINDROP_LOCAL_API_KEY`. A successful narrative updates only the Analysis block. Other scans preserve its previous content, which can become stale.

### What leaves the machine?

Ordinary online scans can send package names and versions to public registries. An online write also checks the project directory name unless you specify `--no-trademark`. Exact Hugging Face metadata requests require `--verify-models`. Hosted inference sends a bounded summary that may include paths, descriptions, scripts and dependency findings. Review it first. The offline preview can differ from an online run when registry findings change.

`--offline` disables external lookups and hosted inference. Explicitly selected loopback inference remains available. The dashboard, MCP, change tracking and impact commands use local data. Treat repository text and suggested commands as untrusted input.

## Development

```sh
npm test
node src/index.js --offline --deep --strict --fail-unknown
```

[CI](.github/workflows/ci.yml) tests the npm archive in desktop and mobile Chromium. The [connected checks](.github/workflows/connected.yml) run local models on disposable runners and query public package registries and Hugging Face. They use a temporary sample project. Run an individual check locally with a configured provider and its model ID.

```sh
node test/e2e/connected.mjs metadata
node test/e2e/connected.mjs lmstudio --model MODEL_ID
node test/e2e/connected.mjs ollama --model MODEL_ID
```

See the [MIT license](LICENSE).
