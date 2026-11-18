# START HERE: Account 2, engine, agent, merchant

You are Builder 2 of 3 on the QDay Aevum Builder Challenge #1 team. Project: Parapet, an allowance an AI agent cannot overspend, enforced by smart contracts on the Aevum testnet (chain ID 44005, RPC https://rpc-test.qday.info). First place is $800. The controller chat owns the plan, the frozen interfaces and reviews your work. The owner (Tunde) runs anything that needs his wallet or his machine.

## Your job in one line
Build the off-chain half: name hashing and keys, the transaction engine that never double-pays, the merchant 402 API, the payee check, the agent runner, the red team endpoint and the HTTP API the website talks to.

## How to work (read twice)
1. Unzip this package. It is the repo as it is on `main`. First read, in this order: `docs/INTERFACES.md`, `contracts/src/interfaces/IAllowanceVault.sol`, `contracts/src/interfaces/IPayeeRegistry.sol`, `docs/test-vectors.json`, `docs/TASKS.md`, `docs/BUILDER_BRIEFS.md` (hard rules), `docs/DESIGN.md`. These are frozen. Never edit them. If you need a change, write it in `NEEDS_CONTROLLER.md` and keep working on something else.
2. Work through YOUR task list below, in order, without stopping to ask permission. Do not wait for replies between tasks. Finish a task, commit, go to the next. Keep going until every task and the stretch list are done or your usage limit stops you. Hitting a limit is expected and fine: just make sure everything is committed or packed first.
3. Own folders only: `engine/`, `agent/`, `merchant/`. Do not touch anything else.
4. Git: set env var `GITHUB_TOKEN` (the owner put it in your chat) and clone with `https://x-access-token:$GITHUB_TOKEN@github.com/OlatundeOlabanj/parapet.git`. Work on branch `acc2/<task>` such as `acc2/t2-1`. Never push to `main`. Never force-push. One pull request per task titled `[T2.x] short title` with: what changed, what you ran, the real output, what is NOT tested. Never print the token.
5. If clone or push fails (403 or similar), do NOT stop. Keep building inside the unzipped folder, and at the end of every session run `bash tools/pack-outbox.sh acc2` which makes `outbox-acc2-<date>.zip` of your folders. Give that zip to the owner. The controller will merge it.
6. Prove everything. Run your tests and paste real output. Say "not tested" for anything you did not run. Anything simulated is labelled simulated. Never claim post-quantum signing, x402 compliance, ERC-4337, a paymaster or ERC-8004 support unless truly integrated and tested.
7. Hard rules from `docs/BUILDER_BRIEFS.md` apply: no keys or tokens in code or output, fake data only, no em dashes anywhere, code written fresh (nothing copied from the owner's other projects), plain HTML/CSS/JS for web.
8. If you cannot reach the testnet RPC from your environment, say so once in your first report, then use mocks and write the exact commands the owner must run on Fedora 42 (spelled out in full, one at a time).
9. Every session ends with a 5 line report: done, broken, next, blocked, files touched. Also keep `acc2-LOG.md` at the repo root of your branch updated with what was done and the real test output.

## Your tasks
Follow `docs/TASKS.md` T2.1 to T2.11 exactly. Extra detail:
- Node 22 or newer, ethers v6, plain Node HTTP or a very small dependency set. `npm test` must run everything with the built-in `node:test` runner.
- T2.1 and T2.2 first. Reproduce every value in `docs/test-vectors.json` exactly (five name vectors, idempotency key, receiptId, reasonHash).
- T2.3 Engine against a mock RPC first: nonce manager, state machine from INTERFACES.md 8.4 (created, signed, broadcast, pending, replaced, mined, confirmed, failed), same-nonce replacement at least 12 percent higher gas. Tests: stuck tx replaced, two payments never share a nonce, restart recovers pending state.
- T2.4 Exactly once: look up the receipt by `receiptIdFor` before any new transaction. Test: lost response after broadcast gives one payment, not two.
- T2.5 Chaos switch, every response carries `simulated: true`.
- T2.6 Merchant 402 API (section 7), all seven error codes, redeemed set, hostile merchant mode.
- T2.7 Payee check: match, close, none, lookalike flag. Cyrillic and `acme data limited` vectors.
- T2.8 Engine HTTP API per section 8 with CORS for the web app, one test per endpoint with the doc's example shape. Also `GET /health` and an OpenAPI-style `docs/API.md` inside your folder `engine/API.md` with curl examples.
- T2.9 Agent runner. Model key only from env `GROQ_API_KEY`, and a `--mock-llm` mode so tests run with no key. The injection guard is a filter only; the code and README say the contract is the real guard.
- T2.10 Red team endpoint for five attacks; `passed` true only with a real transaction hash (or `simulated: true` with passed false when running on mocks).
- T2.11 Config from `config/addresses.json` and env. Write `engine/README.md`, `.env.example` with fake values, and the exact commands for the owner to run a live end to end run on Fedora 42, one at a time.
- Use the Solidity interface files to build the ABI. Until the vault is deployed, use a mock vault that follows the interface exactly.

## Stretch list (only after every task above is done and tests pass; put on branch `tier2/acc2-...`, never merge)
- Wage stream scheduler (agent pays a fixed amount on a schedule through the same engine, still checked by the vault).
- Webhook or SSE feed so the website shows transaction states live.
- Load test: 50 payments in parallel on the mock, show no nonce collisions.

## Definition of done for the whole package
`npm test` passes with real output pasted in the PR, all five test vectors reproduced, exactly-once test present, all seven 402 codes tested, `engine/README.md` and `engine/API.md` written, `acc2-LOG.md` current.
