# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Applicant**: a person, architect or builder preparing a Seattle land use or
  construction permit. Job: see the corrections the city usually sends before
  submitting, then answer each correction in the first letter.
- **City plan reviewer**: opens a submission and its plan sheets. Job: accept,
  edit or remove drafted corrections, then check each applicant reply and approve.

Both work the same permit case. One portal, a role switch (Applicant / City).

## Product Purpose

Make permit review faster for the city and for applicants by cutting extra
review rounds. Each extra round costs the applicant 30 to 45 days. Success: fewer
second letters, and the reviewer spends time only on weak or missing fixes.

## Positioning

Checks are learned from the city's own past reviews (first-round letters and
second letters), not from generic rules. Every draft correction cites the past
permit it came from, and every score is measured on held-out permits.

## Operating Context

Flow: pre-check (applicant) -> draft corrections (reviewer) -> reply
(applicant) -> check each fix, marked answered / weak / missing (reviewer) ->
approval (reviewer; automatic approval is a city opt-in, off by default).
Seattle first. Shown in the c0mpiled-15 demo video at 1080p, so it must read
at recording size while still working as a real portal.

## Capabilities and Constraints

- Static app: hash routes, JSON in `web/data/`, nothing sent anywhere. Drafts
  and approvals are demo-only and must say so.
- Emails and phone numbers are masked in every rendered string.
- Screen JSON shape is fixed in `CONTRACTS.md` on master.
- The factory edits this app later; keep the code plain HTML/CSS/JS.

## Evidence on Hand

- `web/data/round-one.json`: permit 3040123-LU (sample), six draft topics with
  source permits, reviewers' real notes, measured score (69% of reviewer topics
  vs 59% for one list for every permit, 100 held-out permits).
- `web/data/fix-check.json`: 7004518-CN tree review (sample), four corrections
  with replies and marks, usual second-letter rate 46%, clean-reply error rate
  about 1 in 6.
- No logos, testimonials, customers or pricing. Do not invent them.

## Product Principles

1. The person decides. Drafts are suggestions; nothing sends or approves itself
   unless the city opts in.
2. Show the source. Every suggestion points to the past permit or real note it
   came from.
3. Honest numbers. Show measured rates and their limits; mark sample data.
4. One idea per screen, plain sentences.

## Accessibility & Inclusion

Status marks (answered / weak / missing) must not rely on color alone.
Legible at video size.
