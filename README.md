# 🧠 braindrop

[![CI](https://github.com/AliDadfar09/braindrop/actions/workflows/ci.yml/badge.svg)](https://github.com/AliDadfar09/braindrop/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/braindrop.svg)](https://www.npmjs.com/package/braindrop)

![braindrop demo — scanning a repo with a GPL dep](assets/demo.gif)


**Drop a brain into any repo.** One command scans your project and writes `PROJECT.md` — the file every AI agent (Claude Code, Codex, Cursor, OpenCode…) already reads — so agents stop flailing and start knowing *your* codebase.

```bash
npx braindrop --write          # drop a brain into the repo you're standing in
npx braindrop --check-name X   # audit any project/product name before building on it
```

## What goes into PROJECT.md

- **Architecture** — how the project is structured, entry points, how to run/test/build
- **Conventions** — patterns detected from real history ("we use X not Y", gotchas mined from commit messages)
- **Lessons** — a section agents append to after mistakes (cross-harness memory)
- **⚖️ Provenance & Risk Report** — the differentiator:
  - license of every dependency, model, and dataset
  - AI-era flags: Modified-MIT revenue caps, MaaS clauses, community-license traps
  - trademark collision check on your project/product name (USPTO)

## Why

Agents fail at projects for one reason: they don't know the repo. DESIGN.md fixes design, skills fix process — braindrop fixes *context*. And in an era where AI builders are getting sued over names and model licenses, the risk report lives exactly where agents read.

## Status

✅ **v1.0 — stable.** Multi-ecosystem license audit (npm + PyPI + crates.io: copyleft tiers, dual-license resolution,
AI-era traps like revenue caps & MaaS clauses), name clearance with case-insensitive npm matching, an optional `--llm`
narrative Analysis pass (key from env, the repo's `.env.local`, or `BRAINDROP_API_KEY` — placeholder detection included),
a hints engine for language/manifest gaps, and idempotent marker-block merging that preserves agent lessons across re-runs.
73 tests green; CI runs the audit on itself.

```bash
npx braindrop --write          # drop a brain into the repo you're standing in
npx braindrop --check-name X   # audit any project/product name before building on it
node src/index.js [dir]        # human report
node src/index.js --json       # machine-readable (CI-ready)
npm test                       # node --test
node src/index.js --strict     # CI gate: exit 1 on risk-level deps
```

See [docs/PLAN.md](docs/PLAN.md) for the roadmap and [docs/NAME-CHECK.md](docs/NAME-CHECK.md) for our own name clearance audit.

## License

MIT
