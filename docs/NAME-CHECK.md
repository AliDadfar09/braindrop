# Name Clearance Audit — "braindrop"

**Date:** 2026-12-13 · **Method:** npm registry, PyPI, crates.io, GitHub API (users/orgs/repos), RDAP domains, USPTO records via aggregators + web. Not legal advice — this is a clearance *sanity check*, the same one braindrop will automate for other projects.

## Verdict: KEEP THE NAME ✅ (with one documented flag)

npm unscoped `braindrop` is free, GitHub org free, no live identical mark in our lane.
**Flag:** pending USPTO application 99308890 (Nivaron LLC) — see below. Revisit trigger defined at the bottom.

---

## Registry availability

| Surface | Status | Notes |
|---|---|---|
| npm `braindrop` | ✅ FREE | The one that matters (`npx braindrop`) |
| PyPI `braindrop` | ⚠️ taken | v1.1.2 — just a raindrop.io terminal client, not a competitor; irrelevant unless we ship Python later |
| crates.io `braindrop` | ✅ FREE | Rust escape hatch open |
| GitHub user `braindrop` | ⚠️ taken | Dormant personal account since 2013 |
| **GitHub org `braindrop`** | ✅ FREE | → claim it; repo can be `github.com/braindrop/braindrop` |

## Domains (RDAP)

| Domain | Status | Notes |
|---|---|---|
| braindrop.com | ⚠️ taken | Registered 1999 — old domain, owner unknown |
| **braindrop.io** | ✅ FREE | Best available for docs/site |
| braindrop.dev | ⚠️ taken | Registered Nov 2025 (recent squatter or project?) |

## GitHub repos named "braindrop" — 47 total matches

Top by stars: `davep/braindrop` (176★, raindrop.io client), `Attilio81/BrainDrop` (6★, Telegram second-brain bot), rest ≤2★ hobby projects.
**None generate project context / PROJECT.md for coding agents.** No functional collision on GitHub.

## Existing products named BrainDrop (web search)

| Product | Category | Threat level |
|---|---|---|
| getbraindrop.app | Voice capture/to-do app (iOS/Android) | Low — consumer productivity, different category |
| braindrop.app ("Better Than Good") | Mac thought-capture app, public beta | Low-Medium — most commercial of the bunch |
| trybraindrop.com "bRAINdrop" | Enterprise collective-intelligence platform | Low — B2B meeting tooling |
| Whop BrainDrop / Japanese task app (Dreht) / Devpost hackathon project | Notes auto-sort / AI to-do | Negligible — indie/hobby scale |

All are **note-capture & task management** — none is a developer CLI or repo-context tool. Category adjacency: moderate; goods overlap with ours: weak.

## ⚖️ USPTO trademarks (the important part)

| Mark | Serial | Owner | Classes | Status | Relevance |
|---|---|---|---|---|---|
| **BRAINDROP** | 99308890 | Nivaron LLC, Leesburg VA | 35, 41, 42 | 🟡 **PUBLISHED FOR OPPOSITION Oct 20, 2026** (filed Jul 29, 2025; no first-use claim yet) | ⚠️ **THE FLAG.** Class 42 = "SaaS for business management"; class 35 covers AI-driven decision-support consulting incl. *compliance documentation* & knowledge mgmt — uncomfortably adjacent to our risk-report angle. But: consulting/SaaS lane, not dev-tool CLI; no first-use dates claimed yet |
| BRAINDROP | 88412383 | LaunchPath Innovation LLC | 42 (PaaS for innovation project mgmt) | ⚫ Abandoned Jan 2020 | Dead — clear ✓ |
| BRAINDROPS | 79324451 | Nordic Brain Health ApS | 5 (pharmaceuticals/dietetic foods) | ✅ Registered 2022 | Different class, unrelated goods — no confusion path ✓ |

## Backup names (pre-checked, in case we ever rename)

| Candidate | npm | GitHub repos w/ name | Verdict |
|---|---|---|---|
| **briefmd** | ✅ FREE | 1 | 🥇 Cleanest fallback — descriptive ("it writes the brief") |
| contextdrop | ✅ FREE | 23 | Decent, more crowded on GH |
| repo-brief | ✅ FREE | — | Fine but bland |
| projectbrain | ✅ FREE | 89 | Crowded |
| repobrain / agentbrief | ❌ taken | 50 / 23 | Out |

---

## Decision & revisit triggers

1. **Now → v1.0 (OSS):** keep `braindrop`. Publish to npm early — establishing real commerce use in the dev-tool lane creates our own common-law rights and makes Nivaron's no-first-use application weaker against us in any overlap dispute.
2. **Claim** GitHub org `github.com/braindrop` + register `braindrop.io` when we have a docs site.
3. **Revisit trigger:** before ANY paid/commercial launch under the name (SaaS, hosted dashboard), re-check serial 99308890 status at tmsearch.uspto.gov:
   - Still pending/opposable → consider filing an extension of opposition or just proceeding (different goods)
   - Registered & we want SaaS in class 42 → options: differentiate brand for the paid tier, seek consent/license from Nivaron, or rename to **briefmd** (all surfaces still free as of today — re-verify then).

*This document is also mission #1's proof-of-concept: braindrop will one day generate this file automatically.*
