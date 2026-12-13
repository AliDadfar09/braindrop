<!-- braindrop header (managed blocks below) -->



<!-- braindrop:start:_meta -->
> Generated and maintained by **braindrop** · last run: 2026-12-13T19:17:07.362Z
> Managed sections live between `braindrop:start/end` markers. Re-running updates them;
> content you add inside the lessons block (or anywhere outside blocks) is never touched.
<!-- braindrop:end:_meta -->

## Overview

<!-- braindrop:start:overview -->
# braindrop

Drop a brain into any repo — one command gives every AI agent a PROJECT.md: architecture, conventions, lessons + an AI-era legal risk report.

| | |
|---|---|
| Languages | JavaScript (10), Markdown (4), JSON (data) (2) |
| License (this project) | MIT |
| Git | branch `main` · 3 commits |
<!-- braindrop:end:overview -->

## Structure

<!-- braindrop:start:structure -->
Top-level layout (annotated):

- **LICENSE**
- **PROJECT.md**
- **README.md**
- **docs/** — documentation
- **package.json**
- **src/** — source code
- **templates/** — templates
- **test/** — tests
<!-- braindrop:end:structure -->

## Commands

<!-- braindrop:start:commands -->
How to run / verify:

- `npm run start` → `node src/index.js`
- `npm run test` → `node --test test/`
- Test framework: **node:test (built-in runner)**
<!-- braindrop:end:commands -->

## Conventions

<!-- braindrop:start:conventions -->
Commit style: conventional commits — 67% of last 3 use prefixes (top: feat×1, docs×1).

Tests run via **node:test (built-in runner)**.
<!-- braindrop:end:conventions -->

## Risk

<!-- braindrop:start:risk -->
No declared dependencies ✓

⚖️ AI-era checks: nothing to audit yet. Name clearance: see `docs/NAME-CHECK.md`.
<!-- braindrop:end:risk -->

## Lessons

<!-- braindrop:start:lessons -->
> **How agents use this block:** append dated lessons below the line (gotchas, decisions,
> corrections). braindrop preserves everything between these markers on every re-run.
> You may also write anywhere outside managed blocks — it is never touched.

<!-- agent-lessons: newest at bottom -->

- 2026-12-13 (agent): GPL regex needs optional leading l — `l?gpl` not `lg?pl`. Tests caught it.
<!-- braindrop:end:lessons -->
