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
  - **transitive tree audit** — `--deep` licenses every package in the lockfile, not just declared deps
  - **model & dataset references** — Claude/GPT/Llama/Mistral/… ids and HuggingFace datasets found in source, with license notes

## Why

Agents fail at projects for one reason: they don't know the repo. DESIGN.md fixes design, skills fix process — braindrop fixes *context*. And in an era where AI builders are getting sued over names and model licenses, the risk report lives exactly where agents read.

## Status

✅ **v1.1** — everything from v1.0 (multi-ecosystem audit: npm + PyPI + crates.io · name clearance · optional `--llm` narrative pass with placeholder-key detection), plus: deep transitive license audit (`--deep`), model/dataset provenance scanning, env-var inventory cross-referenced against `.env*`, stack fingerprinting, repo age/contributors and churn hotspots. 86 tests green; CI runs the audit on itself.

```bash
npx braindrop --write          # drop a brain into the repo you're standing in
npx braindrop --check-name X   # audit any project/product name before building on it
node src/index.js [dir]        # human report
node src/index.js --json       # machine-readable (CI-ready)
npm test                       # node --test
node src/index.js --strict     # CI gate: exit 1 on risk-level deps
npx braindrop --write --deep   # also license-audit every transitive package from the lockfile
```

See [docs/PLAN.md](docs/PLAN.md) for the roadmap and [docs/NAME-CHECK.md](docs/NAME-CHECK.md) for our own name clearance audit.

## License

MIT
