# How Braindrop works

[Quick start](../README.md) · [Generated example](../PROJECT.md) · [Release checklist](PLAN.md)

These diagrams describe the code in this branch. Each section includes a command you can run in this checkout.

## 1. Trace a change back to its callers

Suppose you want to change how Braindrop reads files. Run `node src/index.js impact src/lib/inventory.js`. The scanner resolves literal imports against the files in the inventory. Impact analysis follows those edges in reverse. The paths below are selected examples from this repository.

```mermaid
flowchart TD
    A["src/lib/inventory.js"] -->|Used by| B["src/lib/project.js"]
    A -->|Used by| C["src/lib/models.js"]
    A -->|Used by| D["src/lib/envscan.js"]
    B --> E["src/index.js"]
    B --> F["test/cli.test.js"]
    C --> G["test/scanners.test.js"]
    D --> G
    A --> H["test/inventory.test.js"]
    classDef edit fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef test fill:#dcfce7,stroke:#16a34a,color:#14532d
    class A edit
    class F,G,H test
```

Here, an arrow means “a change may affect this caller.” The import diagram in `PROJECT.md` points in the opposite direction, from each importer to its dependencies. The CLI returns direct dependents, all reachable dependents, candidate tests, affected route declarations and cycles. It does not execute those tests.

Try `node src/index.js workspaces` for a breakdown by component directory. Each record includes its manifests, entry points, services, routes, module count, direct dependency count and direct risks. Run a scan against a component directory to generate a separate report for that component. A root scan gives the broadest view of cross-package relationships.

## 2. Resolve versions and decide whether CI passes

```mermaid
flowchart TD
    A[Declarations and lockfiles] --> B{Deep scan?}
    B -->|Yes| C[Include all locked versions]
    B -->|No| D[Direct declarations]
    C --> E[Resolve and deduplicate versions]
    D --> E
    E --> F{Exact version known?}
    F -->|No| G[Mark gaps or latest estimates]
    F -->|Yes| H[Read license from lock or cache]
    H --> I{Metadata available?}
    I -->|Yes| J[Classify the expression]
    I -->|No| K{Online lookup succeeds?}
    K -->|Yes| J
    K -->|No| L[Count as unknown]
    G --> M[Compute audit coverage]
    J --> M
    L --> M
    M --> N{Selected gate failed?}
    N -->|Yes| O[Exit 1 with report]
    N -->|No| P[Exit 0 with report]
    classDef review fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef fail fill:#ffe4e6,stroke:#e11d48,color:#881337
    classDef pass fill:#dcfce7,stroke:#16a34a,color:#14532d
    class G,L review
    class O fail
    class P pass
```

```sh
node src/index.js --deep --strict --fail-unknown --offline --json
```

A direct dependency and a nested copy may have different licenses. Inspect `deps` for declarations and `lockStats.deep.rows` for each resolved version. The two lists overlap. Use `risks` for the deduplicated set. The CLI regression fixture includes two versions of one child package, a single high-risk result and one unknown lookup.

- `--strict` fails when any requested dependency is classified as a risk.
- `--fail-unknown` fails for coverage gaps, including unsupported input, unresolved lookups and scan truncation.
- A watch-level license requests human review. Availability checks and model-card findings are separate from the dependency gate.
- `--verify-models` checks up to 16 explicit public Hugging Face repository IDs. A verified result means that matching public metadata declares one license. Check the installed revision and license text separately.

## 3. Keep knowledge under review

```mermaid
flowchart TD
    A[Git fix or revert] --> B[Pending suggestions]
    C[AgentMemory import] --> B
    D[MCP lesson proposal] --> B
    B --> E{Human review}
    E -->|Reject| F[Keep an ID to avoid reimport]
    E -->|Approve| G[Approved local knowledge]
    H[Explicit lesson add] --> G
    G --> I[Write managed Knowledge section]
    J[Handwritten Lessons section] --> K[Read shared project context]
    I --> K
    K --> L[Fresh checkout or MCP client]
    classDef pending fill:#fef3c7,stroke:#d97706,color:#78350f
    classDef approved fill:#dcfce7,stroke:#16a34a,color:#14532d
    class B,E pending
    class G,I,K approved
```

```sh
node src/index.js lesson add "Preserve the lessons block during regeneration." --kind decision
node src/index.js lesson suggest
node src/index.js lesson pending
node src/index.js lesson approve RECORD_ID
node src/index.js lesson reject OTHER_RECORD_ID
node src/index.js --write --offline
```

Suggestions are bounded to ten recent conventional fix or revert subjects from the last hundred commits. Review them as proposed notes. Approved records include their source and date, with a commit reference when available. Inspect `PROJECT.md` before sharing. Review queues, rejected IDs and original local records stay in `.braindrop/knowledge.json`.

### AgentMemory exchange

Use an existing project-scoped AgentMemory JSON export. Replace the project ID with the exact ID in the export.

```sh
node src/index.js memory import /path/to/export.json --project braindrop
node src/index.js lesson pending
node src/index.js memory export --project braindrop
```

Import reads `memories` and `lessons` arrays and filters by project. Imported entries await approval. Export prints proposed `memory_save` tool arguments for review. It skips entries previously imported from AgentMemory. No background synchronization or automatic remote writes take place.

## 4. Ask Braindrop from an agent

```mermaid
sequenceDiagram
    participant C as Coding agent
    participant M as Braindrop MCP
    participant S as Local scanner
    participant Q as Review queue
    C->>M: Initialize session
    M-->>C: Protocol version and capabilities
    C->>M: List tools
    M-->>C: Nine readers and optional proposal tool
    C->>M: Analyze impact for a relative path
    M->>S: Scan the configured repository
    S-->>M: Import graph and source evidence
    M-->>C: Affected modules and tests
    opt Recording explicitly enabled
        C->>M: Propose a lesson
        M->>Q: Save pending record
        M-->>C: Return ID and review status
    end
```

Run `node src/index.js mcp --deep` through an MCP client. The client exchanges newline-delimited JSON-RPC messages over standard input and output. The server works against one repository. Include `--allow-record` to opt into proposals.

| Tool | Use |
|---|---|
| `get_project_overview` | Languages, structure, stack and coverage |
| `get_architecture` | Imports, services, routes, cycles and unresolved references |
| `find_entrypoints` | Startup targets with file and line evidence |
| `get_dependencies` | Direct versions, or locked versions with `{"locked":true}` and a deep scan |
| `analyze_impact` | Reverse import relationships for `{"path":"src/lib/inventory.js"}` |
| `find_related_tests` | Tests reachable from a relative module path |
| `get_risk_report` | License findings, model references and gaps |
| `get_recent_changes` | Differences since the last local write |
| `get_lessons` | Approved decisions and handwritten lessons |
| `record_lesson` | Queue a suggestion with `{"kind":"lesson","content":"Review this note."}` |

Read tools support `offset` and `limit` for lists, defaulting to 25 results per list with a maximum of 100.

## 5. Refresh the report

```mermaid
flowchart TD
    A[Scan current inputs] --> B{Report or inputs changed?}
    B -->|No| C[Watch waits for the next poll]
    B -->|Yes| D[Recompute affected evidence]
    D --> E{Valid managed sections?}
    E -->|Yes| F[Merge refreshed sections]
    E -->|Unmanaged| G{Explicit adoption?}
    G -->|Yes| H[Retain original as Notes]
    H --> F
    G -->|No| I[Leave original untouched]
    E -->|Damaged| I
    F --> J{Another writer changed the file?}
    J -->|Yes| I
    J -->|No| K[Replace report and save baseline]
    K --> C
    classDef stop fill:#ffe4e6,stroke:#e11d48,color:#881337
    classDef save fill:#dcfce7,stroke:#16a34a,color:#14532d
    class I stop
    class K save
```

`watch` polls every two seconds by default. It reuses unchanged files and parsed source facts, then recalculates relationships across the inventory. It works offline and writes only when the report is missing or stale. Use `--deep` consistently to preserve locked-version coverage.

`check` uses the source fingerprint and managed section digest embedded in the report. Handwritten lessons and notes can change without triggering a refresh. A fresh checkout can check the report immediately. File-by-file `diff` and local configuration comparisons need a local baseline from `--write`. Git history, online provider results and the optional narrative can change independently of those fingerprints.

The scanner skips symlinks, selected build directories, generated reports and Git-ignored files in a Git worktree. The default budgets are 10,000 supported files, 64 MiB total and a depth of 32 directories. Individual files have a 1 MiB limit, raised to 16 MiB for recognized manifests and lockfiles. Inspect `coverage.skipped` and `auditCoverage.issues` when results seem incomplete.

## 6. Explore a repository and explain a module

Run `node src/index.js serve --deep`. The dashboard uses a local scan. Arrows in **Graph** point from the importing file to the dependency. Literal imports such as `require("../package.json")` and `import "./theme.css"` link to data and stylesheet files. Only referenced assets and declared entry points appear. Braindrop does not follow imports inside CSS. Relative imports into `node_modules` within the repository appear as **Excluded** in **Architecture** and carry no score deduction.

```mermaid
flowchart TD
    A[Offline scan] --> B[Health overview]
    B --> C[Search dependency graph]
    B --> D[Review license findings]
    C --> E[Inspect module]
    E --> F[Trace affected tests]
    E --> G[Open import location]
    G --> H{GitHub origin?}
    H -->|Yes| I[Committed source line]
    H -->|No| J[Local module or path]
    E --> K{Local AI enabled?}
    K -->|Yes| L[Request explanation]
    L --> M[Select scan evidence]
    M --> N[Loopback LM Studio]
    N --> O[Compare answer with evidence]
    K -->|No| F
```

Search by path and press Enter to advance through matches. Drag to pan or focus the graph and use the arrow keys. Use `+` and `-` to zoom and `0` to fit. Select **Inspect module** to follow individual import locations. Above 500 modules or 2,000 distinct links, the initial view focuses on neighbors. **Folders** summarizes the whole graph in up to 40 groups. Search still covers every module.

To enable on-demand explanations, start `node src/index.js serve --deep --llm --model MODEL_ID`. **Overview** explains the project and **Architecture** explains the selected module. The browser can request a module already in the scan. The server controls the prompt, model and loopback endpoint. Only one explanation runs at a time. Rescanning clears displayed explanations.

Run `node src/index.js explain --file src/lib/project.js --preview-prompt` to inspect the evidence before inference. Replace `--preview-prompt` with `--llm` to use LM Studio. With neither option, the CLI explains the module using static evidence. File contents, script bodies, environment values and lesson text are excluded. Static imports can suggest relationships but cannot prove execution order.

## 7. Switch projects and export a report

Run `node src/index.js serve . ../another-repo --deep --offline`. Only the selected project is scanned. Each browser tab can choose independently. The browser can send a project ID or request the system chooser. It cannot supply a filesystem path to the server.

```mermaid
flowchart TD
    A[CLI inputs] --> B{Public GitHub URL?}
    B -->|Yes| C[Check out one commit]
    B -->|No| D[Resolve local folder]
    C --> E[Session project list]
    D --> E
    F[Add folder] --> G[Desktop chooser]
    G -->|Selected| D
    G -->|Cancelled| H[Keep current scan]
    E --> I[Choose project ID]
    I --> J[Local scan]
    J --> K[Explore findings]
    K -->|Switch| I
    K -->|Export| L[Embed selected report]
    L --> M[Offline HTML]
```

GitHub input accepts only `https://github.com/owner/repo` with an optional `.git` suffix. Git uses a temporary home and skips prompts, submodules, checkout hooks and LFS downloads. After a 60-second clone limit, the tree is checked before materializing files. The expansion limit is 25,000 paths or 256 MiB, with an 8 MiB tree listing limit. These limits apply to the working tree. The compressed download itself can have a different size. A forced termination such as SIGKILL can interrupt cleanup.

The HTML download uses the latest successful scan for the selected project. The CLI command `node src/index.js export . --deep --output report.html` performs a fresh scan. Both embed local assets and disable network requests from scripts. Generated exports are excluded from subsequent inventories. GitHub source links remain available if the reader chooses to open them.

## 8. Interpret a health score

Run `node src/index.js --offline --deep --json`. The `health.rules` array gives the exact point deductions, and `complexity` and `unused` hold the supporting records. The score starts at 100 and has no effect on CI exit codes. A project without supported runtime code remains unscored.

| Evidence | Deduction | Limit |
|---|---|---:|
| Unresolved local imports | 3 per reference | 15 |
| Circular import groups | 5 per group | 15 |
| Risk-level license verdicts | 10 per audited version | 20 |
| Size or complexity | 20 × affected files ÷ measured files, rounded up | 20 |
| No detected test modules | 10 | 10 |
| Partial inventory | 10 | 10 |
| Missing license evidence or audit issues | 10 | 10 |

A file contributes once to the size and complexity calculation even when several functions are flagged. For example, 7 affected files out of 18 cost 8 points. The scan measures runtime JavaScript, TypeScript, Python, Rust and Go files. A file above 500 physical lines or a function above 10 estimated complexity points triggers review. Functions start at one point. Recognized decisions, including branches, loops and short-circuit expressions, add points. Unusual syntax, generated code and framework conventions can affect estimates.

Unused code suggestions are limited to eligible JavaScript and TypeScript modules with exports and named runtime ESM declarations. Public entries, framework paths, namespace imports, re-exports and unresolved dynamic loading can suppress checks. The dashboard reports eligible and skipped counts. Review external consumers, runtime loading and tests before editing. Braindrop never removes files. Unused code suggestions, watch-level licenses and missing local environment names have no effect on the score. A high score cannot establish correctness, security or test coverage.
