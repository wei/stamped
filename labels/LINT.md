# Plan lint: from city letters to the app's pre-check

**For Wei.** A proposal for where lint rules live and how they reach the app. Nothing in
CONTRACTS.md changed; the clause at the end is a draft for us to agree.

## What it is

Rules written from Seattle's past correction letters. Each rule says which kinds of application it
applies to, what text a plan set must contain (or that a person must look at the drawing), and the
past comments it came from (permit, cycle, sheet page, redacted quote, link to the letter), plus the
code section when seal's code list has it. A check is a regex on the plan set's text: it finds
whether the plan says something, not whether the drawing is right.

## Where things live

| What | Branch | Path |
|---|---|---|
| Rules as written (edit this) | master | `labels/lint/<city>/rules.yaml` |
| Kinds of application | master | `labels/lint/<city>/kinds.yaml` (same wording as the app's `city.json`) |
| Rules with sources resolved | master | `labels/lint/<city>/rules.json` (`stamped-labels lint-build`) |
| Rules the app runs | app | `web/data/<city>/lint.json` (`stamped-labels lint-export --out ...`) |
| A case item's rule | app | `drafts[].rule` in `web/data/<city>/case-*.json`: a rule id, nothing else |

The app loads `lint.json` next to the case; for an item with a `rule`, the rule's `check` replaces the
item's own and its sources show under the item ("learned from N past comments"). An item without a
`rule` works as before.

## Delivering a change (by hand until a factory job does it)

```sh
cd labels
uv run stamped-labels lint-build                      # rules.yaml -> rules.json, fails if a source is not found
uv run stamped-labels lint-export --out ../.worktrees/app/web/data/seattle/lint.json
# commit lint.json on app
```

A factory job could do the same: run the two commands on master, write `lint.json` into the app
worktree, gate it (S1 scan on quotes), merge.

## Draft clause for CONTRACTS.md

> **Lint rules.** `web/data/<city>/lint.json` = `{city, made_by, rules: [{id, title, discipline,
> kinds, message, check: {find, what} | null, by_eye: string | null, code, code_url, code_title,
> sources: [{permit, cycle, discipline, sheet_page, date, quote, url}]}]}`. Exactly one of `check`,
> `by_eye` is set. `find` is a regex run case-insensitively on each page's text. Quotes are redacted
> (names, phones, emails, street addresses). A case item may carry `rule: <id>`. Made by
> `labels lint-export`; the app only reads it.

## Known limits

- Rules are hand-written from 4 permits' letters; agreement with those permits is in-sample.
- On 24 permits the rules never saw, 6 failures, 2 to 3 of them also raised by the city.
- The filed plan set's results in the case file (`plan_set.results`) are computed in advance with
  the same rules; uploads are checked live in the browser.
