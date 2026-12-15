<!-- braindrop header (managed blocks below) -->



<!-- braindrop:start:_meta -->
> Generated and maintained by **braindrop** · last run: 2026-12-15T16:27:45.459Z
> Managed sections live between `braindrop:start/end` markers. Re-running updates them;
> content you add inside the lessons block (or anywhere outside blocks) is never touched.
> The Analysis section only changes on runs with `--llm`.
<!-- braindrop:end:_meta -->

## Overview

<!-- braindrop:start:overview -->
# braindrop

Drop a brain into any repo — one command gives every AI agent a PROJECT.md: architecture, conventions, lessons + an AI-era legal risk report.

| | |
|---|---|
| Languages | JavaScript (19), Markdown (4), JSON (data) (2), YAML (config) (1) |
| License (this project) | MIT |
| Git | branch `main` · 14 commits |
<!-- braindrop:end:overview -->

## Structure

<!-- braindrop:start:structure -->
Top-level layout (annotated):

- **assets/**
- **docs/** — documentation
- **src/** — source code
- **templates/** — templates
- **test/** — tests
- **LICENSE**
- **PROJECT.md**
- **README.md**
- **package.json**
<!-- braindrop:end:structure -->

## Commands

<!-- braindrop:start:commands -->
How to run / verify:

- `npm run start` → `node src/index.js`
- `npm run test` → `node --test test/*.test.js`
- Test framework: **node:test (built-in runner)**
<!-- braindrop:end:commands -->

## Conventions

<!-- braindrop:start:conventions -->
Commit style: conventional commits — 86% of last 14 use prefixes (top: feat×5, docs×3, fix×3, ci×1).

Tests run via **node:test (built-in runner)**.
<!-- braindrop:end:conventions -->

## Risk

<!-- braindrop:start:risk -->
No declared dependencies ✓

⚖️ AI-era checks: nothing to audit yet. Name clearance: see `docs/NAME-CHECK.md`.

**Name clearance (2026-12-15, automated):**
- **npm**: `braindrop` — taken ⚠
- **GitHub org**: `braindrop` — free ✓
- **braindrop.com**: taken ⚠ (since 1999-07-16)
- **braindrop.io**: free ✓
- **braindrop.dev**: taken ⚠ (since 2025-11-23)
- **USPTO** (manual): [Justia search](https://trademarks.justia.com/search?q=braindrop) — scan classes 9/35/42 for live marks

⚠ Issues:
- npm name "braindrop" is taken — scope it (@you/braindrop) or rename
<!-- braindrop:end:risk -->

## Lessons

<!-- braindrop:start:lessons -->
> **How agents use this block:** append dated lessons below the line (gotchas, decisions,
> corrections). braindrop preserves everything between these markers on every re-run.
> You may also write anywhere outside managed blocks — it is never touched.

<!-- agent-lessons: newest at bottom -->

- 2026-12-13 (agent): GPL regex needs optional leading l — `l?gpl` not `lg?pl`. Tests caught it.
<!-- braindrop:end:lessons -->
