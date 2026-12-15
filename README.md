# 🧠 braindrop

[![CI](https://github.com/AliDadfar09/braindrop/actions/workflows/ci.yml/badge.svg)](https://github.com/AliDadfar09/braindrop/actions/workflows/ci.yml) [![npm version](https://img.shields.io/npm/v/braindrop.svg)](https://www.npmjs.com/package/braindrop)


**Drop a brain into any repo.** One command scans your project and writes `PROJECT.md` — the file every AI agent (Claude Code, Codex, Cursor, OpenCode…) already reads — so agents stop flailing and start knowing *your* codebase.

```bash
npx braindrop        # scan this repo → writes PROJECT.md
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

🚧 **v0.5** — multi-ecosystem license audit: npm + PyPI (classifiers → PEP 639 expressions incl. AND-compounds) + crates.io (version-endpoint fallback for API drift). README description fallback, generated-artifact dir annotation, structure truncation, a hints engine that flags languages without dep manifests, and an optional `--llm` narrative pass (Anthropic/OpenAI via env keys — no key means a graceful skip) writing an Analysis section into PROJECT.md. 64 tests green.

```bash
npx braindrop --write        # drop a brain into the repo you're standing in
node src/index.js [dir]        # human report
node src/index.js --json       # machine-readable (CI-ready)
npm test                       # node --test
```

See [docs/PLAN.md](docs/PLAN.md) for the roadmap and [docs/NAME-CHECK.md](docs/NAME-CHECK.md) for our own name clearance audit.

## License

MIT
