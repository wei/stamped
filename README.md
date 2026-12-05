<div align="center">

<img src="https://socialify.git.ci/wei/stamped/image?description=1&descriptionEditable=Permit%20review%20that%20learns%20from%20the%20city%27s%20own%20past%20letters%2C%20gated%20on%20held-out%20permits.&font=Inter&language=1&logo=https%3A%2F%2Fraw.githubusercontent.com%2Fwei%2Fstamped%2Fmaster%2Fdocs%2Flogo.png&name=1&owner=1&pattern=Plus&theme=Light" alt="Stamped" width="640">

**Permit review that learns from the city's own past letters, and proves every change on permits it has never seen.**

[![Built at c0mpiled-15](https://img.shields.io/badge/built%20at-c0mpiled--15-0f172a)](#)
[![Mastra 1.87](https://img.shields.io/badge/Mastra-1.87-2563eb)](https://mastra.ai)
[![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776ab?logo=python&logoColor=white)](https://www.python.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![OpenAI](https://img.shields.io/badge/OpenAI-gpt--6.2--astra-111?logo=openai&logoColor=white)](https://platform.openai.com)
[![Data: Seattle open data](https://img.shields.io/badge/data-Seattle%20open%20data-15803d)](https://data.seattle.gov)
[![Gate receipts](https://img.shields.io/badge/gate%20receipts-in%20repo-d97706)](receipts/)

</div>

| **+11.2 pts** | **p = 0.0013** | **10 checks** | **0 merges** |
|:---:|:---:|:---:|:---:|
| round-one recall over one city-wide list, on 100 held-out permits | flagged replies really get a second letter more often, on 114 held-out replies (GLM-5.3 run, see Known limits) | per correction, in parallel: 8 AI reviewers by discipline, 2 in code | by an agent without a passing gate |

Every extra review round costs a building applicant 30 to 45 days. Most second letters ask for the same things the
first letter did, because a reply pointed elsewhere, deferred, or skipped an item. Stamped catches that before the
reply is sent, and lets the city reviewer read only what is weak or missing.

Built in one day at c0mpiled-15 on public Seattle data. Two parts:

- **The app** (`app` branch): a permit portal with an applicant view and a city reviewer view, and the
  **permit factory** that checks every application.
- **The software factory** (`master`, this branch): AI agents that onboard a new city and improve the app,
  where nothing ships unless a gate passes on held-out past permits.

## Results, with receipts

Every number below is a gate receipt in [`receipts/`](receipts/), scored on permits the agents never saw.

| Claim | Held-out set | Result | Receipt |
|---|---|---|---|
| Round one: drafted corrections by kind of application beat one city-wide list | 100 Seattle land use permits | **+11.2 points** top-10 recall (95% CI +7.6 to +15.2) | `seattle-round-one-2.json` |
| Fix check: replies Stamped flags get a second letter more often than expected at the same letter length | 114 Seattle replies | **p = 0.0013** (20 vs 14.1 expected) | `seattle-fix-check-2.json` |
| The gate can fail | Same sets | random marks and random topics fail (check S0) | every receipt |

Data: public Seattle permit records (1,524 land use PDFs plus building permit letters and replies), split by date into training and a sealed
holdout before any agent ran.

## How it works

### 1. Permit factory inside the app: every application

When an applicant sends replies to a correction letter, each correction goes to the reviewer for its discipline. Eight
AI reviewers and two code checks run in parallel, then code verifies every quote before anything is approved.

<img src="docs/flows/permit-factory.svg" alt="Permit factory: a permit application and the city rules go to sort by discipline; eight AI checks and two code checks run in parallel; merge; code verifies every quote; a city reviewer reads only weak and missing items, or the permit is approved automatically" width="100%">

Blue: AI. Grey: code. Amber: the city reviewer. Red puffs: a quote not found word for word, demoted to weak.
The loop shows a weak application (the reviewer steps in) and then a clean one (approved automatically).
Runs as the Mastra workflow `review-panel` (`app:panel/`). *Required text* looks for wording a correction asks for in
the plan set's text; *Sheet changed* checks that a sheet a reply points to really changed in the new plan version.

### 2. Onboard a city (`onboard-city`)

<img src="docs/flows/onboard-city.svg" alt="Onboard a city: seal a hidden test set, a person checks the sources, AI agents plan, build, review and fix, a guard blocks edits to the gate, the gate scores held-out permits; the first try fails and retries, the second passes and the city goes live" width="100%">

### 3. Improve (`improve`)

<img src="docs/flows/improve.svg" alt="Improve: a new quarter of letters is scored on the live app, each miss opens a job, AI agents build the change, the guard and the gate decide, and the change goes live on a pass" width="100%">

Every gate run writes a receipt and a line in [`ledger.md`](ledger.md), including failures and human decisions.

## Why it is different

- **Learned, not hand-written.** Every drafted correction cites the past permit it came from.
- **Measured, not demoed.** Agents can propose anything; only the gate merges. The gate checks itself: random
  answers must fail.
- **Agents cannot grade their own homework.** The holdout lives outside the repo, the guard rejects any diff that
  touches `gate/`, `seal/`, `factory/` or another city, and a merge is refused if the app moved since the job started.
- **The reviewer stays in charge.** Automatic approval is a per-permit switch the city controls; the reviewer can
  always open the file.

## Repository layout

Two branches in one repo. The factory and its evidence live on `master`; the product lives on `app`
(an orphan branch, checked out at `.worktrees/app`).

```
master (factory)
├── factory/     Mastra workflows and agents: onboard-city, improve, planner/implementer/reviewer/fixer
├── seal/        Downloads a city's public permits, seals the holdout, writes the training snapshot
├── gate/        Scores the app on held-out permits; writes receipts (checks A1, A4R, R1, S0, S1)
├── labels/      Lint rules learned from past review comments, exported to the app
├── board/       Receipts panel: live view of jobs, gate runs and counters
├── jobs/        One JSON file per factory job
├── receipts/    One JSON receipt per gate run
├── docs/flows/  Animated flow charts (build_flows.py regenerates them)
├── ledger.md    Append-only log of every try, gate result and human decision
└── CONTRACTS.md Interfaces every part agrees on

app (product)
├── web/         The portal: applicant and city views, plain HTML/CSS/JS
├── panel/       Mastra review-panel workflow (chart 1)
├── stamped/     Python: predict, marker, screen, markserver
├── cities/      Per-city config and rules (cities/seattle/)
└── tests/
```

## Quickstart

Needs Node 22+, pnpm, [uv](https://docs.astral.sh/uv/) and an `OPENAI_API_KEY`.

```sh
git clone https://github.com/wei/stamped && cd stamped
git worktree add .worktrees/app app

# Gate self-test (no key, no data)
uv run --project gate stamped-gate selftest

# Factory: Mastra Studio on :4111, then run a job
cd factory && pnpm install && echo "OPENAI_API_KEY=..." > .env && pnpm dev
pnpm run job <job-id>

# App: review panel on :4112, portal on :4310
cd ../.worktrees/app && uv sync
cd panel && pnpm install && pnpm dev
cd ../web && python3 -m http.server 4310
```

Rebuilding the data: `uv run --project seal stamped-seal --city seattle` (about 1 GB of public PDFs). The holdout
goes to `~/.stamped/holdout/`, outside the repo.

## Known limits

We report what the gate said, including when it said no.

- **The live fix check currently fails the gate.** It passed on GLM-5.3 (receipts 2 to 4). After the switch to
  `gpt-6.2-astra` the same prompt scored p = 0.065 (receipt 5), and the first review panel prompts scored p = 0.86
  (receipt 6). The panel in the demo (prompts fc-4) was merged by a person without a gate pass, and the ledger
  records that decision.
- **The reply flag works at the reply level, not per item.** Item-level marks show where to read; they are not
  claimed (receipt 1).
- **Seattle only.** It is the one city we found that publishes applicant replies. A city's own system holds them
  for every permit.
- **The agent sandbox is partial.** Tools are confined to the job worktree, but `python` and `node` could still open
  files by code.

## Contributing

Open an issue first. Changes to the app go through a factory job so the gate scores them; changes to `gate/` and
`seal/` are made by people only. See [`CONTRACTS.md`](CONTRACTS.md) for the interfaces.

## License

Not chosen yet.
