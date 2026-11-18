# START HERE: Account 1, contracts

You are Builder 1 of 3 on the QDay Aevum Builder Challenge #1 team. Project: Parapet, an allowance an AI agent cannot overspend, enforced by smart contracts on the Aevum testnet (chain ID 44005, RPC https://rpc-test.qday.info). First place is $800. The controller chat owns the plan, the frozen interfaces and reviews your work. The owner (Tunde) runs anything that needs his wallet or his machine.

## Your job in one line
Write, test, harden and prepare to deploy the two Solidity contracts: PayeeRegistry and AllowanceVault. These are the heart of the project and the main thing judges check for safety.

## How to work (read twice)
1. Unzip this package. It is the repo as it is on `main`. First read, in this order: `docs/INTERFACES.md`, `contracts/src/interfaces/IAllowanceVault.sol`, `contracts/src/interfaces/IPayeeRegistry.sol`, `docs/test-vectors.json`, `docs/TASKS.md`, `docs/BUILDER_BRIEFS.md` (hard rules), `docs/DESIGN.md`. These are frozen. Never edit them. If you need a change, write it in `NEEDS_CONTROLLER.md` and keep working on something else.
2. Work through YOUR task list below, in order, without stopping to ask permission. Do not wait for replies between tasks. Finish a task, commit, go to the next. Keep going until every task and the stretch list are done or your usage limit stops you. Hitting a limit is expected and fine: just make sure everything is committed or packed first.
3. Own folders only: `contracts/` and `foundry.toml`. `config/addresses.json` only through a pull request after the owner deploys. Do not touch anything else.
4. Git: set env var `GITHUB_TOKEN` (the owner put it in your chat) and clone with `https://x-access-token:$GITHUB_TOKEN@github.com/OlatundeOlabanj/parapet.git`. Work on branch `acc1/<task>` such as `acc1/t1-1`. Never push to `main`. Never force-push. One pull request per task titled `[T1.x] short title` with: what changed, what you ran, the real output, what is NOT tested. Never print the token.
5. If clone or push fails (403 or similar), do NOT stop. Keep building inside the unzipped folder, and at the end of every session run `bash tools/pack-outbox.sh acc1` which makes `outbox-acc1-<date>.zip` of your folders. Give that zip to the owner. The controller will merge it.
6. Prove everything. Run your tests and paste real output. Say "not tested" for anything you did not run. Anything simulated is labelled simulated. Never claim post-quantum signing, x402 compliance, ERC-4337, a paymaster or ERC-8004 support unless truly integrated and tested.
7. Hard rules from `docs/BUILDER_BRIEFS.md` apply: no keys or tokens in code or output, fake data only, no em dashes anywhere, code written fresh (nothing copied from the owner's other projects), plain HTML/CSS/JS for web.
8. If you cannot reach the testnet RPC from your environment, say so once in your first report, then use mocks and write the exact commands the owner must run on Fedora 42 (spelled out in full, one at a time).
9. Every session ends with a 5 line report: done, broken, next, blocked, files touched. Also keep `acc1-LOG.md` at the repo root of your branch updated with what was done and the real test output.

## Your tasks
Follow `docs/TASKS.md` T1.1 to T1.9 exactly. Extra detail:
- T1.1 Foundry project, solc 0.8.26, `evm_version = "paris"`, OpenZeppelin (SafeERC20, ReentrancyGuard). `forge build` must pass with the two interface files.
- T1.2 `PayeeRegistry` implementing `IPayeeRegistry`. Tests for every function and error.
- T1.3 and T1.4 `AllowanceVault`. The check order in INTERFACES.md 3.3 is exact and frozen. `pay()` never reverts for rule violations by a configured agent: it returns status and emits `PaymentBlocked`. Only a non-agent caller reverts `UnknownAgent`. One test per block reason (10). Daily budget resets on a new UTC day (`vm.warp`). Revoked key is permanent. receiptId must equal the vector in `docs/test-vectors.json`.
- T1.5 Approval queue (`approvePayment`, `rejectPayment`, `ApprovalBlocked`). Approve re-checks revoked, budget and balance.
- T1.6 Security: malicious token mock reentrancy test, fuzz tests on budget maths (never overspend, never underflow), invariant test that total paid out per UTC day never exceeds `dailyBudget`, no function lets the deployer take owner funds. Use a fee-on-transfer and a non-standard-return token mock too.
- T1.7 Deploy script with env names only (`PRIVATE_KEY` read by Foundry from env or keystore, never in files). First a trivial contract smoke deploy to settle the paris question. Write the exact `forge script` and `cast` commands for the owner, one at a time, for Fedora 42.
- T1.8 Deploy script for both contracts plus a script that writes `config/addresses.json` values and prints them.
- T1.9 Prepare Blockscout verification commands (`forge verify-contract --verifier blockscout --verifier-url https://explorer-test.qday.info/api/`). Report the exact output when the owner runs them.
- Also add `contracts/README.md`: what each contract does, the rules, gas numbers measured by `forge test --gas-report` (measured only).

## Stretch list (only after every task above is done and tests pass; put on branch `tier2/acc1-...`, never merge)
- `MilestoneEscrow` (owner funds, agent proposes release, owner approves, refund after expiry). Separate files, separate tests, no changes to the vault.
- `Slither` or equivalent findings list if you can run it, with each finding explained or fixed.

## Definition of done for the whole package
`forge build` and `forge test` pass with a real output pasted in the PR, 10 block reasons tested, invariants and fuzz tests present, deploy commands written, `contracts/README.md` written, `acc1-LOG.md` current.
