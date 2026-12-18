# braindrop — build plan & agent brief

> This file is the handoff brief. Read it first, then execute.

## Vision
A zero-dependency CLI that scans any repo and generates `PROJECT.md` for AI agents:
architecture + conventions + lessons + an **AI-era legal risk report** (dep licenses, model/dataset provenance, trademark check on project name).

## v1 scope (target)
1. Scanner: git signals, manifests, folder structure ✅ (v0.1 skeleton exists in src/index.js)
2. License detection per dependency (npm registry metadata via fetch; PyPI later)
3. Trademark sanity check for the repo's own name (GitHub search + USPTO TESS API)
4. PROJECT.md generation from `templates/project-md.hbs`-style template (hand-rolled, no deps)
5. Idempotent: re-running updates generated sections between markers

## Mission status
- [x] #1 Name sanity check → docs/NAME-CHECK.md — verdict: KEEP (flag: USPTO 99308890 pending)
- [x] #2 License detection → src/lib/{licenses,deps,npmfetch}.js + tests — dogfooded: ffmpeg-static caught as GPL-3.0-or-later
- [x] #3 PROJECT.md generator → src/lib/{analyze,generator}.js — heuristic mining (languages, commit style, test framework), surgical marker merging, lessons preservation, --force adoption
- [x] #4 Name clearance → src/lib/trademark.js + --check-name + auto-run on --write + --strict CI gate

- [x] #5 Multi-ecosystem audit → manifests.js/pypi.js/crates.js: pyproject+requirements+Cargo parsing, PyPI classifier→PEP639 chain with AND-compounds, crates.io version-endpoint fallback
- [x] #6 LLM narrative pass (--llm) → llm.js pure buildPrompt + Anthropic/OpenAI fetch; optional Analysis section (merge keeps block without fresh output); hints engine for language/manifest gaps

## Field reports (real-repo dogfooding)
- openhop-mac — no git/manifests: honest thin output ✓ (gap noted: non-npm manifests unparsed)
- ATS (88 commits, 36 deps) — found MIT-0 false positive, dual-license over-flagging, npm case-sensitivity miss → all fixed in v0.4.2
- v1.1 dogfood on ATS `--deep`: 634 unique transitive packages licensed (✅603 🟡31 🔴0 — every flag is sharp's LGPL libvips platform binaries, a finding nobody sees below the declared-dep line); env cross-ref: 94 vars referenced in code, 93 missing from .env.local; models scan caught claude/gpt/deepseek/qwen refs incl. dated versions
- v1.0 live test on ATS `--llm`: full pipeline verified end-to-end — discovery → prompt → API call. The repo's `.env.local` held a literal `ANTHROPIC_API_KEY=***` placeholder, so the provider rejected it gracefully → added looksLikePlaceholder guard + fall-through key resolution (73 tests)
- v0.5 dogfood: numpy PEP-639 AND-compound flagged wrongly → compound classifier; crates.io license field moved to version entries → fallback fetcher; both repos now get hints (Python files, no manifests)

## v2 ideas
- Lessons section that agents append to (`<!-- LESSONS -->` marker block)
- Model/dataset provenance detection (OLLAMA models dir refs, HF dataset URLs in code)
- `--strict` mode → exit 1 on risky licenses / name collisions (CI integration)
- Publish to npm as `braindrop`

## Rules for building this repo
- **Zero runtime dependencies** if possible (Node ≥20 has fetch; use node:test for tests)
- ES modules, plain JS first — no build step
- Commit after every working increment
- Name check before we grow more on "braindrop" (npm/GitHub/USPTO collision scan = mission #1)

## File map
- `src/index.js` — CLI entry + scanner skeleton (v0.1: signals report only)
- `src/lib/` — future modules: gitinfo, deps, licenses, trademark, generator
- `templates/` — PROJECT.md template sections
