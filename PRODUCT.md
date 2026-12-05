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

Two independent apps (`app.html?role=applicant|city`), shown side by side by `index.html`: applicant on paper, city in ink. They share one live case through localStorage.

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
approval (reviewer; "approve automatically if every correction is addressed" is on by default and the reviewer can switch it off per permit).
Seattle first. Shown in the c0mpiled-15 demo video at 1080p, so it must read
at recording size while still working as a real portal.

## Capabilities and Constraints

- Static app: hash routes, JSON in `web/data/`, nothing sent anywhere. Case state
  lives in the browser (localStorage), one live case, with a reset.
- Emails and phone numbers are masked in every rendered string.
- Screen JSON shape is fixed in `CONTRACTS.md` on master.
- The factory edits this app later; keep the code plain HTML/CSS/JS.

## Evidence on Hand

- `web/data/seattle/case-3043024-LU.json`: the live case. Real plan sheets, seven
  draft corrections, and the applicant's real cycle 1 replies with the marks
  `stamped/marker.py` gave them.
- Scores and gate receipts live in the factory (`receipts/` on master), not in
  the app.
- No logos, testimonials, customers or pricing. Do not invent them.

## Product Principles

1. The person decides. Drafts are suggestions; nothing sends or approves itself
   unless the city opts in.
2. Show the source. Every suggestion points to the past permit or real note it
   came from.
3. No reporting in the portal. It is a tool for the case at hand; scores stay in the factory.
4. One idea per screen, plain sentences.

## Accessibility & Inclusion

Status marks (answered / weak / missing) must not rely on color alone.
Legible at video size.
