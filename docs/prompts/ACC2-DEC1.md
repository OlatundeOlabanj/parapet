# Builder 2 (engine, sdk, agent): current tasks, 1 Dec 2026

Read first: `docs/INTERFACES.md` (especially 1.23 and the new 1.25), `engine/README.md`, `engine/API.md`. You own `engine/`, `agent/`, `merchant/`, `sdk/`. Branch names exactly as given. Commit and push after every task (usage limits can cut you off). One small PR per task, wait for green CI, do not merge (the controller merges). Never print keys or secrets. No em dashes. Say "not tested" for anything you did not run. Nothing here may claim audit, post-quantum safety of the chain, or AP2/x402/MPP support.

## Task 1: name moved recently + audit CSV. Branch `acc2/name-moved-csv`
Implement INTERFACES section 1.25 exactly:
1. `recentlyMoved` in the engine payee check and the SDK `check()`: read the registry's name transfer / re-register events (see `contracts/src/PayeeRegistry.sol`), window `MOVED_WINDOW_HOURS` default 72, chunked log reads of at most 1,000 blocks. It never changes the verdict. Tests with a mock chain that has one moved name; add a labelled demo example in the mock.
2. `GET /api/receipts.csv` (engine) and `receiptsToCsv()` (SDK) with the exact header and the formula-injection guard from 1.25. Tests including a payee name that starts with `=`.
3. Update `engine/API.md` and the OpenAPI-style examples.

## Task 2: revocation proof. Branch `acc2/revocation-proof`
A read-only script `engine/scripts/revocation-proof.mjs <agentAddress>`: reads the vault's `AgentRevoked` event and every later `PaymentBlocked` with reason AgentRevoked for that agent, prints tx hashes with explorer links and a short plain verdict ("revoked at block N, K later attempts were blocked, 0 later payments mined"). Also expose it as `GET /api/revocation?agent=0x...`. Tests on the mock chain. Add a section to `engine/README.md`.

## Task 3: agent live check. Branch `acc2/agent-docs`
The owner ran `agent/live-check.mjs` live with Groq model `openai/gpt-oss-120b` (clean invoice paid, injected memo refused, over-limit refused, all from the model). Update `agent/README.md` with that result (date 29 Nov 2026), the exact run commands, and the rule that the model only answers pay or refuse while the contract decides. Run `docker compose up --build` check is still undone: if Docker is not available, say so in one line in `NEEDS_CONTROLLER.md` and skip it.

Finish with a 5 line report: done, broken, next, blocked, files touched.
