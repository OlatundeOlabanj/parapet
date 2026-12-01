# Builder 1 (contracts, integration): current tasks, 1 Dec 2026

Read first: `docs/INTERFACES.md` (sections 1.19 to 1.25), `integration/README.md`, `contracts/AUDIT_NOTES.md`, `docs/PQ_ONCHAIN_SPIKE.md`. You own `contracts/`, `integration/`, `tools/`. Do NOT edit `contracts/src/AllowanceVault.sol` (deployed, v2 is the vault of record); read it, test it, never change it.
Work on branch names exactly as given. Commit and push after every task (usage limits can cut you off). Open one small PR per task, wait for green CI, do not merge (the controller merges). Never print keys, passwords or lock codes. No em dashes. Say "not tested" for anything you did not run.

## Task 1 (most important): 100+ attack corpus against vault v2. Branch `acc1/corpus`
Goal: a script the owner runs ONCE with their keystore that fires at least 100 distinct hostile attempts at the live vault v2 (`0xa7e10A06D1a333BA7437712833595Fb4aeBfC288`, chain 44005), each mined (legacy tx, 1 gwei, explicit gas limit so a revert is MINED, not rejected at estimation) and each classified by the vault's recorded reason or revert error, plus a report listing every tx hash with its explorer link.
Categories, at least 10 attempts each where possible: payments to non-allowlisted payees (prompt-injection style), overspend per payment, overspend daily budget, wrong name hash for an allowed address, lookalike names (Cyrillic, digit swap, trailing space gives a different hash), expired agent key, revoked agent, replay with the same idempotency key, unregistered payee, owner-only calls from the agent key, hash-lock attacks while locked (reuse `integration/src/lock-live.mjs`; the end state MUST be unlocked with funds intact), zero amount, amount above the approval threshold without approval, double approval.
Reuse `integration/src/chain.mjs`, `lock-live.mjs`, `config/addresses.v2.json`, and the `run.sh` env pattern (owner keystore `parapet-deployer`, `AGENT_PRIVATE_KEY` in `integration/.env`). Budget: total tQDAY gas under 0.05, tUSD8 spent under 0.5.
Rehearse the full corpus on local anvil (`startAnvil`, `deployAll` in `integration/src/chain.mjs`). Deliver: `integration/attack-corpus.sh` (installs deps like `lock-live.sh`), `integration/corpus-rerun.sh` (read only: re-reads every tx hash in the report and checks the revert reason or event matches), tests in the existing style, a section in `integration/README.md`, and `NEEDS_OWNER_CORPUS.md` at the repo root with the exact owner commands, one at a time, fully spelled out.

## Task 2: Slither. Branch `acc1/slither`
`pip install slither-analyzer` (use `--break-system-packages`), run it on `contracts/src/` with the repo's solc 0.8.26 and shanghai target. Write `contracts/SLITHER.md`: every finding, severity, a plain-English verdict (real, false positive, informational) with the reason. Fix nothing in `AllowanceVault.sol`. Fixes are allowed only in files not yet deployed (`PayeeKeyAttestor.sol`); otherwise just report. If Slither cannot run, say exactly why and what you tried.

## Task 3: small fixes. Branch `acc1/count-tests`
`tools/count-tests.sh` fails with a JSON error. Fix it, and make it print per-folder totals (contracts, engine, sdk, web unit, web browser, integration) so `README.md` and `JUDGE.md` numbers can be checked by one command.

Finish with a 5 line report: done, broken, next, blocked, files touched.
