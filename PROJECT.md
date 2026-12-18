<!-- braindrop header (managed blocks below) -->



<!-- braindrop:start:_meta -->
> Generated and maintained by **braindrop** · last run: 2026-12-18T14:53:36.195Z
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
| Languages | JavaScript (25), Markdown (4), JSON (data) (2), YAML (config) (1) |
| License (this project) | MIT |
| Git | branch `main` · 17 commits · since 2026-12-13 |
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

**Environment variables referenced in code** (6, scanned 25 files):
- `DATABASE_URL` — no .env* file found
- `SESSION_SECRET` — no .env* file found
- `ANTHROPIC_API_KEY` — no .env* file found
- `NOT_SET_ANYWHERE` — no .env* file found
- `REDIS_URL` — no .env* file found
- `OPENAI_API_KEY` — no .env* file found
<!-- braindrop:end:commands -->

## Conventions

<!-- braindrop:start:conventions -->
Commit style: conventional commits — 88% of last 17 use prefixes (top: feat×6, docs×5, fix×3, ci×1).

Tests run via **node:test (built-in runner)**.
Churn hotspots (most-changed files): `README.md` (11), `package.json` (9), `docs/PLAN.md` (9)
<!-- braindrop:end:conventions -->

## Risk

<!-- braindrop:start:risk -->
No declared dependencies ✓

⚖️ AI-era checks: nothing to audit yet. Name clearance: see `docs/NAME-CHECK.md`.

**🤖 Models & datasets referenced in code** (34 files scanned):
- **Claude (Anthropic)** — `claude-sonnet-4-5`, `claude-opus-4-1` · license: Anthropic Commercial Terms of Use · ⚠ commercial usage terms apply to outputs — check current ToU
- **GPT (OpenAI)** — `gpt-5-mini`, `gpt-4o` · license: OpenAI Terms of Use / API Terms · ⚠ output ownership + usage terms per tier
- **Llama (Meta)** — `llama-3.3-70b-instruct`, `meta-llama/llama-3.3-70b-instruct` · license: Llama Community License / Meta Developer Terms · ⚠ community-license commercial terms + acceptable use — verify current text
- **Mistral** — `mistral-style`, `mistral-small-latest` · license: varies per model (Apache-2.0 / research / commercial) · ⚠ some tiers carry revenue caps — read the specific model's license
- **DeepSeek** — `deepseek` · license: MIT (most open-weight releases) — verify per model
- **Qwen (Alibaba)** — `qwen` · license: Apache-2.0 / custom license on larger models · ⚠ verify the specific checkpoint
- **Dataset** `timdettmers/openassistant-guanaco` — license unknown by default; read the dataset card before redistributing

**Name clearance (2026-12-18, automated):**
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
