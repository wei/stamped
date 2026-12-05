<div align="center">

<img src="https://socialify.git.ci/wei/stamped/image?description=1&descriptionEditable=Permit%20review%20that%20learns%20from%20the%20city%27s%20own%20past%20letters%2C%20gated%20on%20held-out%20permits.&font=Inter&language=1&logo=https%3A%2F%2Fraw.githubusercontent.com%2Fwei%2Fstamped%2Fmaster%2Fdocs%2Flogo.png&name=1&pattern=Plus&theme=Light" alt="Stamped" width="640">

**An AI software factory that builds, verifies, and ships city permit review—cutting multi-week resubmission delays and reviewer workload.**

[![Built at c0mpiled-15](https://img.shields.io/badge/built%20at-c0mpiled--15-0f172a)](#)
[![Mastra 1.87](https://img.shields.io/badge/Mastra-1.87-2563eb)](https://mastra.ai)
[![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776ab?logo=python&logoColor=white)](https://www.python.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![OpenAI](https://img.shields.io/badge/OpenAI-gpt--6.2--astra-111?logo=openai&logoColor=white)](https://platform.openai.com)
[![Data: Seattle open data](https://img.shields.io/badge/data-Seattle%20open%20data-15803d)](https://data.seattle.gov)
[![Gate receipts](https://img.shields.io/badge/gate%20receipts-in%20repo-d97706)](receipts/)

</div>

Every extra permit review round costs a building applicant **30 to 45 days** of waiting and forces city staff to re-read an entire packet. Most second correction letters ask for the exact same items the first letter raised—because a reply deferred, pointed to the wrong sheet, or missed a required detail.

**Stamped** tackles both the engineering bottleneck and the permitting bottleneck with two connected parts built at c0mpiled-15 on public Seattle records:

- **The software factory (`master`, this branch):** Autonomous Mastra agent workflows that onboard a new city and continuously improve the product. Agents plan, build, review, and fix changes in isolated worktrees—and nothing merges unless a guarded evaluation gate passes on held-out past permits.
- **The permitting app (`app` branch):** An applicant and city-reviewer portal powered by a parallel review pipeline that catches incomplete replies before submission and lets city reviewers read only what is weak or missing.

## Impact: less waiting, less manual review

| Who | Bottleneck today | With Stamped |
|---|---|---|
| **Applicants** | Wait 30–45 days per cycle only to get a repeat correction letter for a missed detail or wrong plan sheet. | Instant pre-submission checks scan plan-set PDFs in the browser and flag vague or ungrounded replies before filing. |
| **City reviewers** | Re-read every reply across disciplines and draft routine round-one comments from scratch. | Round-one drafts start from past city comments and municipal code clauses; resubmission triage surfaces only weak or missing items, with clean packets eligible for auto-approval. |
| **Engineering / Ops** | Weeks of manual work to adapt permitting rules to a new city or verify whether a prompt/rule change actually helps. | The software factory onboards cities and tests every proposed improvement against sealed historical permits before it can ship. |

## How the software factory works (`master`)

Instead of trusting agents to ship code directly to production, Stamped separates the **factory** (`master`) from the **product** (`app`). Every city onboarding or improvement runs as a job in [`jobs/`](jobs/) through an automated loop (`planner` → `implementer` → `reviewer` → `fixer`), followed by a hard code guard and an independent gate ([`gate/`](gate/)).

### 1. Onboard a city (`onboard-city`)

To bring a new city live, `seal/` downloads public permit records, splits them by date into a training snapshot and a sealed holdout outside the repo, and pauses for a human to confirm the data sources. From there, factory agents generate the city's configuration, per-permit-type rules, and draft comments in an isolated worktree—blocked from touching the gate or other cities—and merge only after the holdout gate passes.

<img src="docs/flows/onboard-city.svg" alt="Onboard a city: seal a hidden test set, a person checks the sources, AI agents plan, build, review and fix, a guard blocks edits to the gate, the gate scores held-out permits; the first try fails and retries, the second passes and the city goes live" width="100%">

### 2. Continuous improvement (`improve`)

When new correction letters arrive or someone proposes a change (such as stricter reply rules or adding municipal code citations), `improve` replays the live app against the gate. Any failure or new proposal opens a job that agents build in a fresh branch; the guard and held-out gate decide whether it merges or gets rejected.

<img src="docs/flows/improve.svg" alt="Improve: a new quarter of letters is scored on the live app, each miss opens a job, AI agents build the change, the guard and the gate decide, and the change goes live on a pass" width="100%">

- **Caught before shipping:** When a stricter-marking prompt made reply triage less reliable on held-out permits, the gate rejected it automatically (`improve-seattle-fix-check-*`). When an agent run tried to modify files outside its city scope, the guard blocked it before gating.
- **Shipped autonomously:** When asked to surface the governing Seattle Municipal Code clause and verbatim text beside each drafted correction, the factory built, tested, passed the gate, and merged the change to `app` (`improve-seattle-round-one-*`).
- **Full audit trail:** Every attempt—passes, rejections, guard blocks, and human overrides—writes a JSON receipt in [`receipts/`](receipts/), a line in [`ledger.md`](ledger.md), and updates the live receipts panel in [`board/`](board/).

## Inside the app: parallel permit review (`app`)

When an applicant replies to a correction letter, the app routes each item through the `review-panel` Mastra workflow (`app:panel/`): discipline-specific AI reviewers and deterministic code checks run in parallel, and code verifies every cited quote before anything is marked complete.

<img src="docs/flows/permit-factory.svg" alt="Permit factory: a permit application and the city rules go to sort by discipline; eight AI checks and two code checks run in parallel; merge; code verifies every quote; a city reviewer reads only weak and missing items, or the permit is approved automatically" width="100%">

Blue: AI. Grey: code. Amber: the city reviewer. Red puffs: a quote not found word for word in the reply, automatically demoted to weak. *Required text* checks the uploaded plan-set PDF for wording a correction asks for; *Sheet changed* verifies that a referenced sheet was actually updated in the new plan version.

## Why the factory stays safe

- **Agents cannot grade their own homework.** Holdout permits live outside the repo (`~/.stamped/holdout/`), stripped from agent environments. A code guard rejects any diff touching `gate/`, `seal/`, `factory/`, or another city, and merges are refused if `app` moved since the job branched.
- **Grounded in real city history.** Trained on public Seattle records (1,524 land use PDFs plus building permit letters and replies). Drafted corrections cite the historical permit and municipal code clause they came from; "answered" replies without a verbatim quote are automatically demoted.
- **Proof that can fail.** The gate runs a built-in self-test (`S0`) to ensure random answers always fail, plus a PII scan (`S1`) so phone numbers and emails never leak. On held-out Seattle permits, tailoring round-one drafts by application kind beats a single city-wide checklist, and replies flagged by Stamped correlate with real second correction letters.
- **Reviewers stay in control.** Auto-approval is a per-permit switch controlled by the city, and reviewers can always open the full packet. When the factory hits its retry limit or needs a policy call, it suspends into a human decision inbox rather than guessing.

## Repository layout

Two branches in one repo. The software factory and its receipts live on `master`; the permitting product lives on `app` (an orphan branch, checked out at `.worktrees/app`).

```
master (software factory)
├── factory/     Mastra workflows and agents: onboard-city, improve, planner/implementer/reviewer/fixer
├── seal/        Downloads a city's public permits, seals the holdout, writes the training snapshot
├── gate/        Scores the app on held-out permits; writes receipts (checks A1, A4R, R1, S0, S1)
├── labels/      Lint rules learned from past review comments, exported to the app
├── board/       Receipts panel: live view of jobs, gate runs, and counters
├── jobs/        One JSON file per factory job
├── receipts/    One JSON receipt per gate run
├── docs/flows/  Animated flow charts (build_flows.py regenerates them)
├── ledger.md    Append-only log of every try, gate result, and human decision
└── CONTRACTS.md Interfaces every part agrees on

app (product)
├── web/         Applicant and city-reviewer portal (HTML/CSS/JS + in-browser PDF checks)
├── panel/       Mastra review-panel workflow
├── stamped/     Python core: predict, marker, screen, markserver
├── cities/      Per-city config and rules (cities/seattle/)
└── tests/
```

## Quickstart

Needs Node 22+, pnpm, [uv](https://docs.astral.sh/uv/), and an `OPENAI_API_KEY`.

```sh
git clone https://github.com/wei/stamped && cd stamped
git worktree add .worktrees/app app

# Gate self-test (no key, no data)
uv run --project gate stamped-gate selftest

# Software factory: Mastra Studio on :4111, then run a job
cd factory && pnpm install && echo "OPENAI_API_KEY=..." > .env && pnpm dev
pnpm run job <job-id>

# Permitting app: review panel on :4112, portal on :4310
cd ../.worktrees/app && uv sync
cd panel && pnpm install && pnpm dev
cd ../web && python3 -m http.server 4310
```

To rebuild the Seattle dataset (~1 GB of public PDFs): `uv run --project seal stamped-seal --city seattle`. The holdout writes to `~/.stamped/holdout/`, outside the repo.

## Known limits

We report what the gate said, including when it said no.

- **Live fix-check gate status.** The reply check passed the held-out gate on GLM-5.3 (receipts 2–4), but has not yet re-cleared the gate after switching to `gpt-6.2-astra` (receipts 5–6). The demo's multi-discipline review panel (`fc-4`) was merged to `app` by a human decision without a passing gate, recorded in [`ledger.md`](ledger.md).
- **Reply-level flagging.** Stamped's verified flag operates at the reply-letter level; per-item marks show reviewers where to read rather than claiming item-level precision (receipt 1).
- **Seattle only so far.** Seattle is the one city found that publishes applicant replies alongside correction letters; other cities hold replies inside their internal permitting systems.
- **Partial agent sandbox.** File tools are confined to the job worktree, though `python` and `node` commands are not yet OS-sandboxed against reading files from code.

## Contributing

Open an issue first. Changes to the app go through a factory job so the gate scores them; changes to `gate/` and `seal/` are made by people only. See [`CONTRACTS.md`](CONTRACTS.md) for the interfaces.

## License

Not chosen yet.
