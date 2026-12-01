# Builder 3 (web, README, docs): current tasks, 1 Dec 2026

Read first: `docs/DESIGN.md` (type roles were updated 29 Nov: Unbounded for big headlines only, Instrument Serif italic once per page, Geist Mono for addresses and amounts), `docs/INTERFACES.md` (1.23 to 1.25), `web/` structure. You own `web/`, `README.md`, `docs/` except `docs/INTERFACES.md` (controller owns it). Branch names exactly as given. Commit and push after every task (usage limits can cut you off). One small PR per task, wait for green CI, do not merge (the controller merges). Never claim audit, quantum safety of the chain, or AP2/x402/MPP support. No em dashes. Say "not tested" for anything you did not run. Keep all existing tests and screenshot tests green; regenerate only the screenshots you changed.

## Task 1: finish PR 77 (notifications). Branch `acc3/t3-21` (already exists)
PR 77 is from 29 Nov and `main` has moved a lot (new fonts, home hero, attack strip, quantum page, proof page). Merge `origin/main` into your branch, resolve conflicts by keeping both sides, make `web/tests` fully green (unit and browser), then push. Do not open a new PR; the existing PR 77 is updated by your push.

## Task 2: web side of the new fields. Branch `acc3/moved-csv`
1. In the payee check result (home hero card `web/js/cop.js` and `web/js/payeeview.js`), if `recentlyMoved` is present (see INTERFACES 1.25) show an amber line "This name moved to a new address N hours ago. Check with the payee by another route." It never changes the verdict colour. Add one labelled "Demo" example chip using the mock.
2. Receipts view: an "Export CSV" button that builds the CSV client side from the receipts already on screen, with the exact header and formula-injection guard in INTERFACES 1.25. Works in demo and hosted read-only mode. Browser test that downloads the file and checks the header and one row.

## Task 3: tester-readiness pass. Branch `acc3/tester-pass`
Three outside people will open https://parapet-payee-check.netlify.app/ cold. Walk the site yourself on a 360 px phone and a 1440 px desktop as a stranger would. Fix, in the smallest possible way: any word a non-technical person would not know (add a one-line plain explanation or a tooltip), any dead end, any button with no feedback, any low-contrast text. List every change in the PR body. Do not redesign.

Finish with a 5 line report: done, broken, next, blocked, files touched.
