# Stamped app

Product branch. Built first by hand, then by the factory on master.
Contracts: see CONTRACTS.md on master.

## Review panel (letter replies)

"Check my replies" runs the Mastra workflow `review-panel` in `panel/`: each correction goes to its
discipline's reviewer (`reviewers:` in `cities/<city>/fixcheck.yaml`), all at once, plus two code checks on
the plan set; then merge, a quote check (an `answered` quote must be in the reply), and approve or send to
the city reviewer. Marking and the quote check call `stamped/panel.py`, which uses `stamped/marker.py`,
the same code the gate scores through `stamped-predict`.

    uv sync                                   # app root: the panel calls .venv/bin/python
    cd panel && cp ../../../wei-ops/secrets/openai.env .env   # or any file with OPENAI_API_KEY
    pnpm install && pnpm dev                  # Studio and API on :4112 (the factory uses :4111)
    cd ../web && python3 -m http.server 4310  # portal; open index.html

Demo options on the letter screen: **Recorded** replays saved marks from `cities/seattle/panel-recorded/`
(no API calls, about 2 s), **Live** calls OpenAI. Reply sets: All complete, One vague, One unanswered.
To re-record after a prompt change, run the reply sets live with `marker.CACHE` pointed at
`cities/seattle/panel-recorded/marks` (see the worklog for the script).
