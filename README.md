<div align="center">

<img src="https://socialify.git.ci/wei/stamped/image?description=1&descriptionEditable=Unlock%20%2416B%20stuck%20in%20permit%20review.&font=Inter&logo=https%3A%2F%2Fraw.githubusercontent.com%2Fwei%2Fstamped%2Fmaster%2Fdocs%2Flogo.png&name=1&owner=1&pattern=Plus&theme=Light" alt="Stamped" width="640">

AI for City Hall, built and improved by an AI software factory, gated on real past permits.

[![Demo video](https://img.shields.io/badge/demo-YouTube-ff0000?logo=youtube&logoColor=white)](https://youtu.be/SlBGt4XBmfI)
[![Built at c0mpiled-15](https://img.shields.io/badge/built%20at-c0mpiled--15-0f172a)](https://luma.com/tptokyo2026_c0mpiled15)
[![Mastra 1.87](https://img.shields.io/badge/Mastra-1.87-2563eb)](https://mastra.ai)
[![Python 3.12+](https://img.shields.io/badge/python-3.12%2B-3776ab?logo=python&logoColor=white)](https://www.python.org)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![OpenAI](https://img.shields.io/badge/OpenAI-gpt--6.2--astra-111?logo=openai&logoColor=white)](https://platform.openai.com)
[![Data: Seattle open data](https://img.shields.io/badge/data-Seattle%20open%20data-15803d)](https://data.seattle.gov)

</div>

Every extra permit review round costs an applicant 30 to 45 days and forces city staff to re-read the whole packet. Most second correction letters ask for the same items again because a reply pointed to the wrong sheet, deferred, or missed a requirement.

Stamped cuts those cycles from both sides. Applicants catch missing or vague replies before filing, and city reviewers only read what is still weak or missing.

Built in a day at c0mpiled-15 on public Seattle records, in two parts:

- **The software factory (`master`, this branch):** Mastra agents that onboard a city and ship improvements to the app. Changes run in isolated branches and only merge if a guarded gate passes on held-out permits.
- **The app (`app` branch):** An applicant and city-reviewer portal where parallel checks catch bad replies early and draft round-one corrections from past city letters and code clauses.

## Impact

<img src="docs/flows/impact.svg" alt="Impact of Stamped: before Stamped, applicants wait 30 to 45 days per cycle and city staff re-read full packets on repeat letters; with Stamped, browser pre-checks and parallel review catch weak replies early so reviewers read only what needs attention or clean packets auto-approve; the software factory automates city onboarding and rule updates behind a held-out gate" width="100%">

## How the software factory works (`master`)

Every job in [`jobs/`](jobs/) runs through `planner`, `implementer`, `reviewer`, and `fixer` in its own worktree, then hits a path guard and an independent gate ([`gate/`](gate/)).

### 1. Onboard a city (`onboard-city`)

`seal/` downloads public permit records and splits out a hidden holdout outside the repo. A person confirms the sources, then agents generate the city config, rules, and drafts until the gate passes.

<img src="docs/flows/onboard-city.svg" alt="Onboard a city: seal a hidden test set, a person checks the sources, AI agents plan, build, review and fix, a guard blocks edits to the gate, the gate scores held-out permits; the first try fails and retries, the second passes and the city goes live" width="100%">

### 2. Improve the app (`improve`)

Replays new letters or a proposed change against the live app. If the gate fails or a change is requested, agents build it in a fresh branch and the guard and gate decide whether it merges.

<img src="docs/flows/improve.svg" alt="Improve: a new quarter of letters is scored on the live app, each miss opens a job, AI agents build the change, the guard and the gate decide, and the change goes live on a pass" width="100%">

When a job asked to show Seattle Municipal Code clauses beside each draft, the factory built and merged it after passing the gate. When a stricter prompt did worse on held-out permits, the gate rejected it, and when a run touched files outside its city, the guard blocked it before gating. Every run writes a receipt in [`receipts/`](receipts/) and a line in [`ledger.md`](ledger.md), shown live in [`board/`](board/).

## Inside the app: parallel review (`app`)

When an applicant sends replies, `review-panel` (`app:panel/`) sorts each correction by discipline, runs eight AI reviewers and two code checks in parallel, and checks every quoted phrase word for word before anything can pass.

<img src="docs/flows/permit-factory.svg" alt="Permit factory: a permit application and the city rules go to sort by discipline; eight AI checks and two code checks run in parallel; merge; code verifies every quote; a city reviewer reads only weak and missing items, or the permit is approved automatically" width="100%">

Blue: AI. Grey: code. Amber: the city reviewer. Red puffs: a quote not found in the reply, demoted to weak. *Required text* checks the plan-set PDF for wording a correction asks for; *Sheet changed* checks that a cited sheet changed in the new plan version.

## Guardrails

- **No self-grading.** Holdout permits sit outside the repo (`~/.stamped/holdout/`), hidden from agents. The guard blocks edits to `gate/`, `seal/`, `factory/`, or another city, and merges fail if `app` moved since the job branched.
- **Grounded in real records.** Trained on 1,524 Seattle land use PDFs plus building letters and replies. Drafts cite the source permit and code clause; "answered" replies without a verbatim quote are demoted to weak.
- **Sanity checks built in.** The gate fails random outputs (`S0`) and blocks phone/email leaks (`S1`).
- **People keep the final call.** Auto-approval is a per-permit switch controlled by the city, and reviewers can always open the full packet. After three failed tries, the factory stops and asks a person to retry or drop the job.

## Repository layout

Two branches in one repo: the software factory lives on `master`, and the product lives on `app` (an orphan branch, checked out at `.worktrees/app`).

```
master (software factory)
├── factory/     Mastra workflows and agents: onboard-city, improve, planner/implementer/reviewer/fixer
├── seal/        Downloads a city's public permits, seals the holdout, writes the training snapshot
├── gate/        Scores the app on held-out permits; writes receipts (A1, A4R, R1, S0, S1)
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

- **Live fix check:** Passed on GLM-5.3 (receipts 2–4), not yet passing after switching to `gpt-6.2-astra` (receipts 5–6). The demo's review panel (`fc-4`) was merged by a person without a gate pass, logged in [`ledger.md`](ledger.md).
- **Reply-level flag:** Reliable at the reply-letter level; item marks point reviewers where to read rather than claiming item-level accuracy (receipt 1).
- **Seattle only:** The only city found that publishes applicant replies alongside correction letters.
- **Partial sandbox:** File tools stay inside the job worktree, but `python` and `node` processes are not OS-sandboxed.

## Contributing

Open an issue first. Changes to the app go through a factory job so the gate scores them; changes to `gate/` and `seal/` are made by people only. See [`CONTRACTS.md`](CONTRACTS.md) for the interfaces.

## License

Not chosen yet.
