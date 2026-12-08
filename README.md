# Parapet

**Confirmation of Payee for stablecoin payments: check who you are paying before the money moves, then cap how much.**

Parapet is a vault contract, a payee registry and the software around them (an engine, an agent runner, a merchant, an SDK and an owner app) for the QDay Aevum testnet (chain 44005). The owner funds a vault with tUSD8 and gives each payer, human script or AI agent, a key with rules: a daily budget, a most-per-payment, an amount above which the owner must approve, a time limit and a list of payees. Before any money moves, the payee's name is checked against a registry and the address is checked against the owner's list. **The contract enforces both checks and the limits. The software around it only helps the owner see and the agent behave.**

**Links:** [demo video](https://youtu.be/C9f19IVLNcE) · [live run video](https://youtu.be/K2ZANqIm7fA) · [owner app with a real wallet](https://youtu.be/AGpxEWK0Z4M) · [app walkthrough](https://youtu.be/GP7C5YiJBz0) · [live demo](https://parapet-payee-check.netlify.app) · [write-up](https://dev.to/tunde_jonaholabanjo_f863/i-built-confirmation-of-payee-for-ai-agents-that-pay-invoices-and-tried-to-break-it-187-times-3ff7) · [BUIDL](https://dorahacks.io/buidl/51848)

**One fix lives on a branch, not on `main`:** [`feat/commit-reveal`](https://github.com/OlatundeOlabanj/parapet/tree/feat/commit-reveal) (a small branch: the contract change, its tests and two notes, [read the explanation](https://github.com/OlatundeOlabanj/parapet/blob/feat/commit-reveal/docs/COMMIT_REVEAL.md), same text on `main` at [`docs/COMMIT_REVEAL.md`](docs/COMMIT_REVEAL.md)). It closes the hash lock code front-running limit with a commit then reveal step and 7 new tests (324 contract tests pass). It is **not on `main` on purpose**: `main` must match the vault that is deployed on chain 44005, and the 187 attack corpus, the live run and the proof page all belong to that vault. Merging it would make the source differ from the deployed bytecode, and a redeploy would restart that evidence. The engine, SDK and owner app also need the extra commit step before a redeploy. Compare the two: [`main...feat/commit-reveal`](https://github.com/OlatundeOlabanj/parapet/compare/main...feat/commit-reveal).

**Judges: start with [`JUDGE.md`](JUDGE.md)** (five minutes, five checks). How this differs from similar entries: [`docs/COMPARISON.md`](docs/COMPARISON.md).

Test network and test tokens only. Built for the QDay Aevum Builder Challenge. Made by TJS Code.

**Proof page: [live on chain 44005](https://parapet-payee-check.netlify.app/proof.html?mode=live)** (source `web/proof.html`) reads the vault straight from the chain over HTTPS, no wallet needed, and lets anyone verify a blocked attack or a receipt. Open `web/proof.html?demo=1` to see it on labelled demo data.

**Status in one line: the current vault (with the hash lock) and the registry are deployed and source verified on chain 44005 (29 November 2026); the live integration run passed 12 of 12 cases against it (`integration/last-live-run-v2.md`) and the live hash lock test passed 12 of 12 steps (`integration/last-lock-run-v2.md`), and the attack corpus ran 187 hostile attempts on chain 44005 on 2 December 2026, all as expected, re-checked from the chain with `RESULT: MATCH` on 245 of 245 transactions (`integration/last-corpus-run-v2.md`; our own attacks on a test network, not an outside audit). The first vault's run (25 November 2026, `integration/last-live-run.md`) is kept as history.** The current vault is `0xa7e10A06D1a333BA7437712833595Fb4aeBfC288`, the first vault was `0x2123A93083f6c7bb351296d0aBa33A18caEFC3BE`, and the registry is `0xF756983908E96f4EcAb19DB22338290FaFCE83bF` (deployed from commit `e7f7477`). The engine and the merchant were pointed at them by that run; the owner app in live mode was later run once with a real wallet (7 Dec 2026, `docs/LIVE_OWNER_RUN.md`); the red team page has not been run live. This README says what is proven today and what is still waiting. Nothing is claimed that cannot be checked with a link or a command.

This document is long on purpose. It is the technical record of the project and grows as the work does. Every number in it was measured or counted, and every feature is marked built, tested, simulated or planned. See "How this README is kept" at the end.

## Contents

1. [What is live, mocked or not integrated](#what-is-live-mocked-or-not-integrated)
2. [The problem and the idea](#the-problem-and-the-idea)
3. [Which hackathon track this is](#which-hackathon-track-this-is)
4. [A worked example, with numbers](#a-worked-example-with-numbers)
5. The eight judging sections: Innovation and originality, UX and presentation, Technical quality and platform integration, Real-world utility and market potential, Safety, trust and controls, Demo, Documentation, Ecosystem contribution
6. [Try it in one minute](#try-it-in-one-minute-no-install-no-wallet)
7. [What stops an agent from overspending](#what-stops-an-agent-from-overspending)
8. Technical reference: [Architecture](#architecture), [Repository layout](#repository-layout), [Chain facts we measured](#chain-facts-we-measured), [The contracts](#the-contracts), [Names, hashes and lookalikes](#names-hashes-and-lookalikes), [Idempotency and exactly once payments](#idempotency-and-exactly-once-payments), [The engine](#the-engine), [The agent runner and the merchant](#the-agent-runner-and-the-merchant), [The SDK](#the-sdk), [The owner app](#the-owner-app), [Decided and queued features](#decided-and-queued-features-not-built-yet)
9. [Security model](#security-model)
10. [Run the tests](#run-the-tests)
11. [Using the real contracts](#using-the-real-contracts) and [Operating it](#operating-it)
12. [Gas](#gas), [Not built or not tested](#not-built-or-not-tested), [Roadmap (not built, not claimed)](#roadmap-not-built-not-claimed)
13. [Decision log](#decision-log), [Frequently asked questions](#frequently-asked-questions), [Glossary](#glossary), [How this README is kept](#how-this-readme-is-kept), [Team](#team), [Documents](#documents)

## What is live, mocked or not integrated

| Piece | State today | Evidence |
|---|---|---|
| `AllowanceVault` (with gasless `payBySig` and the 24 hour approval window), `PayeeRegistry` | Built, tested locally on the Shanghai EVM, then **deployed to chain 44005 on 25 Nov 2026 and source verified on the explorer** (block 4107944, `docs/DEPLOYMENTS.md`). The first live run made real payments and recorded real blocked attacks on that first vault (see the next rows). The vault of record is now v2 (`0xa7e10A06D1a333BA7437712833595Fb4aeBfC288`, deployed 28 Nov, block 4369287). The attack corpus ran on v2, including `payBySig` (one valid signed payment executed, 11 bad ones refused). The engine's gasless path (relayer) has not been run against the real chain. | 320 contract tests, 0 failed (Foundry 1.7.1, 4 Dec 2026, `contracts/TEST_INDEX.md`); addresses, transactions and the verification result in `docs/DEPLOYMENTS.md` |
| A smoke contract (`SmokePing`) on chain 44005 | **Deployed and source verified** on 22 Nov 2026, by the owner, with the Blockscout verifier. Not a Parapet contract. | `docs/DEPLOYMENTS.md` (addresses, transactions, gas) |
| Chain measurements (finality, gas, block time) | **Measured on the real chain** on 22 Nov 2026 with a read only probe. | `docs/QDAY_FEEDBACK.md`, `docs/INTERFACES.md` section 1.12 |
| Engine, agent runner, merchant | Built, 325 tests pass against a fake chain, **and the engine and merchant passed 12 of 12 live cases against the deployed contracts on chain 44005 (25 Nov 2026, tiny amounts, 0.07 tUSD8 moved, all swept back).** The run did not use `payBySig`, the Payee Shield or the web app. | `cd engine && npm ci && npm test` |
| Integration tester (real contracts and real engine on a local Shanghai chain) | Built. **Live mode ran on 25 Nov 2026: 12 PASS, 0 FAIL, with explorer links for every transaction.** Finality in that run came from the 30 second confirmation fallback, not from the chain's `finalized` tag (which trails by about 95 minutes). | `integration/last-live-run.md`, `integration/README.md`. Read-only re-check anyone can run: `bash integration/judge-rerun.sh` (first vault, 27 Nov 2026: 13 of 13 rows MATCH, 60 transactions, `integration/last-judge-rerun.txt`; current vault, 5 Dec 2026: 13 of 13 rows MATCH, 60 transactions, `integration/last-judge-rerun-v2.txt`) |
| SDK (`sdk/`) | Built, 119 tests pass. Not used against a real chain. | `cd sdk && npm ci && npm test` |
| Owner app, mock mode | Complete and tested. Every screen. Labelled "Demo data". | `cd web/tests && npm run browser` |
| Owner app, live mode | Built. Tested against a fake node and wallet, and **run once with a real wallet on chain 44005 on 7 Dec 2026**: connect, network switch, a 5 tUSD8 deposit and an agent setup, all three transactions accepted. The engine was not reachable from the hosted page, so the red team page and the agent run were not shown. | `docs/LIVE_OWNER_RUN.md`, `web/tests/results/t3-10-live.txt` |
| Wallet connect | Tested with a fake wallet that records every call. A real wallet (Rabby) was also run once on chain 44005 on 7 Dec 2026 (`docs/LIVE_OWNER_RUN.md`, with a video). | `web/tests/results/t3-4-connect.txt` |
| Log reader (explorer first, RPC fallback) | Built. Tested against a fake explorer: 1,250+ events in 2 explorer calls, the newest blocks filled over RPC, fallback when the explorer is down, empty, broken or off. The real explorer's response shape and CORS are **assumed, not verified**. | `web/tests/results/t3-17-explorer.txt` |
| Proof page | Built. Tested against a fake node. It is configured with the deployed addresses and was shown reading the real chain in the live wallet video of 7 Dec 2026 (`docs/video/parapet-live-wallet-test.mp4`). No committed text test output of that run. | `web/tests/results/t3-13-proof.txt` |
| Notifications (`web/`, screen "Notifications") | Built: web app manifest, a service worker that shows a push and opens the right screen on a tap, a Notifications screen (what you will be told, which channels the engine has on, turn on or off on this device, a test), and a dot on the Queue tab while something needs approval. Tested with stubs that count every permission request and registration, and against a fake engine in the notifier's real API shape (`engine/API.md`). **No real push has been delivered**: nothing here ran on a real push service, a real phone or an iPhone. Permission is asked only after a tap, never on load (a test visits 13 pages and counts zero requests). The hosted demo is Simulated. The icon is the current logo as a placeholder until the T3.19 colour work. | `web/tests/results/t3-21-notifications.txt` |
| Guided tour | Built: `web/tour.html`, six steps, no wallet, ends with the feedback questions. The feedback link is empty until the owner sets `feedbackUrl` in `web/config.js`. | `web/tests/results/t3-14-tour.txt` |
| Payee Shield (`web/`, screen "Shield") | Built. The pure logic (flags lookalike, zero_value_poison, unknown, registry_match, verdict safe, caution or block) is tested with fixtures. Live mode asks the engine's Shield (T2.19, merged 25 Nov; the app has **not been run against the real engine** for this, so the answer shape is assumed) and falls back to the in-page check, which says transfer history was **not checked**. The zero value transfer history shown on the mock is demo data. | `web/tests/results/t3-18-shield.txt` |
| Gasless payments (relayer) | **Simulated.** A toggle on the mock Home screen shows a labelled "Simulated" relayer step. Nothing gasless runs on the chain, and live mode hides the toggle. | `web/tests/results/t3-3-home.txt` |
| Hosted demo | **Deployed on Netlify (static, labelled Demo data):** https://parapet-payee-check.netlify.app/ . Proof page on the real vault: https://parapet-payee-check.netlify.app/proof.html?mode=live . `web/` is plain files for any static host, with no secrets (a lint test enforces it). If the engine is unreachable the app switches to a labelled **Read only** mode that still shows the vault from the chain, and `?owner=0x...` shows one vault without a wallet. The Netlify deploy is a manual upload of `web/` without its tests. | `web/HOSTING.md`, `web/tests/results/t3-15-hosted.txt` |
| Explorer source verification | **Works** (QDay's starter kit says it does not). Proven on the smoke contract, then on the registry, the vaults and `PayeeKeys`. A bytecode match script is the backup. | `docs/DEPLOYMENTS.md`, `docs/QDAY_FEEDBACK.md` |
| Language model step of the agent | Never run (tested with a fake `fetch`). Without a key the agent uses a fixed rule. | `agent/README.md` |
| Payee Shield, engine and SDK side (`shieldCheck`, `GET /api/shield/check`) | Built and tested on fixtures and the fake chain (T2.19, merged 25 Nov). Not run against the real chain, where the zero value transfer history will first be read. | `engine/API.md`, `sdk/test/shield.test.js` |
| RPC retry on connection reset, explorer first log reader in the SDK and engine | Built and tested against fakes (T2.16, merged 25 Nov). Never met the real explorer. | `sdk/test/retry.test.js`, `sdk/test/log-reader.test.js` |
| Hash lock (contract part, reworked 27 Nov) | **Built, tested (46 tests) and deployed in the v2 vault on QDay; the live run passed 12 of 12 steps (`integration/last-lock-run-v2.md`). Slither was run: 22 findings triaged, none a real vulnerability (`contracts/SLITHER.md`).** A fresh reviewer read the first version on 27 Nov and found it could be bypassed by adding an agent, or drained in small withdrawals. Both are fixed and tested. A second fresh AI reviewer then read the reworked version and found no high or medium issue (one low fix applied: an all-zero proof is refused); this is not a human audit. See `docs/INTERFACES.md` 1.18.1. |  `contracts/test/HashLock.t.sol` |
| MCP server, invoice and batch checks, three settlement states | **Decided, specified and queued, not built.** Each is described under "Decided and queued features". | `docs/INTERFACES.md` sections 1.5 to 1.12, `docs/TASKS.md` |
| Post-quantum payee identity (ML-DSA-65 statements checked off chain, key hash committed in `PayeeKeys`) | **Built and tested; not independently reviewed.** The payer's engine checks the ML-DSA-65 statement off chain. An optional on chain attestation for one demo payee is live (third party verifier, not audited, window ends 31 Dec 2026). The chain does not verify ML-DSA in the payment path. Protects payees that opt in. | `docs/PQ_PAYEE_IDENTITY.md`, `contracts/src/PayeeKeys.sol`, `sdk/src/pq.js`, `engine/src/pq-attest.js` |
| ERC-4337, x402, ERC-8004, post-quantum signatures | **Not integrated.** Roadmap only. | |

## The problem and the idea

**Two ways money goes to the wrong place.**

1. *The right name, the wrong account.* A payment is sent to an address that looks like the intended one. Address poisoning does this on purpose: an attacker sends a zero value transfer from an address that matches the first and last few characters of one you use, so it shows up in your history, and you copy it later. Invoice fraud does it with a changed bank detail. Banks in some countries now answer this with **Confirmation of Payee**: before the money moves, the name is checked against the account and the sender sees a match, a close match or no match.
2. *The right payer, too much money.* Software that can spend, such as a script, a payment bot or an AI agent, can be tricked, confused or hostile. If its key holds the money, anything that steers the software can drain it.

**What Parapet does about both.** The two live in one contract call.

- *Who:* a payee name is hashed (`keccak256` of the normalised name) and looked up in `PayeeRegistry`. The vault pays only when the registry says this name belongs to this address **and** the owner has put this address on the payer's list. A look-alike name, a look-alike address and a changed address all fail.
- *How much:* the vault applies a per-payment cap, a daily budget, an approval threshold above which the owner must say yes, and an expiry.
- *Evidence:* when a rule stops a payment, the vault does not revert. It records a `PaymentBlocked` event with a reason code, so every refused attack is a successful transaction on the explorer that anyone can read.

**The trust model in one sentence.** The agent key holds zero tUSD8 and can only ask the vault to pay; the vault, which holds the money, is a small contract with no admin, no upgrade path and no sweep function, and everything off chain (the engine, the model, the owner app) can advise but cannot move money outside the vault's rules.

## Which hackathon track this is

Track: **Confirmation of Payee** (stablecoin payments on Aevum). Agent spending limits are how Parapet enforces the result. Invoice and batch checks are on the roadmap, not built. The table in the section "Track mapping" below ties QDay's own stablecoin payments guide to the code and tests.

## A worked example, with numbers

All amounts are tUSD8 (6 decimals, so 1.00 is `1000000` base units). The owner deposits 5.00. The agent has: daily budget 3.00, per-payment cap 1.00, approval threshold 0.50, expiry in 7 days. Acme Data Ltd is registered in `PayeeRegistry` and allowed on the agent's list.

| # | What the agent tries | What the vault does | Why |
|---|---|---|---|
| 1 | Pay Acme 0.25 | **Executed.** Tokens move. Spent today 0.25. | Every check passed and 0.25 is not above 0.50 |
| 2 | Pay Acme 0.80 | **Pending.** Nothing moves. The owner is asked. | Above the 0.50 threshold, below the 1.00 cap |
| 3 | Pay Acme 1.50 | **Blocked, ExceedsPerPaymentCap.** Event emitted, nothing moves, key not used up. | Above the 1.00 cap |
| 4 | Pay Acme 0.25 again with the same idempotency key as #1 | **Blocked, DuplicateKey.** | A key pays once. A retry that lost its answer cannot pay twice |
| 5 | Pay an address that is not on the list | **Blocked, PayeeNotAllowed.** | Step 6 runs before the registry is read |
| 6 | Pay an allowed address with a look-alike name registered to someone else | **Blocked, PayeeNameMismatch.** | Step 8: the registry says this name belongs to a different address |
| 7 | The owner approves #2 | **Executed.** Spent today 1.05. | Approval re-checks revoked, budget and balance first |
| 8 | The owner revokes the agent | Every later `pay` is blocked with AgentRevoked, and any pending payment can no longer be approved. | Revoke is permanent |

The same kinds of calls, with real output, are in `contracts/examples/EndToEnd.s.sol` (run `bash contracts/examples/run-local.sh`). The checks are drawn in "Architecture".

### Track mapping

| QDay stablecoin payments guide point | Where it is in Parapet | Status |
|---|---|---|
| Check the payee before sending (Confirmation of Payee) | Registry check in the vault (steps 6 to 8), `GET /api/payee/check`, the Payee screen | Built; live payments and refusals on chain 44005 |
| Receipts that can be verified | `receiptId` computed before sending, `getReceipt`, receipts on the proof page with transaction links | Live on QDay testnet (chain 44005) |
| Handle retries, idempotency and async failures | Idempotency keys, one nonce manager, same-nonce replacement, adoption of a payment already on chain, restart recovery | Built, tested on a fake chain and on a local real chain |
| Finality | Seen, Confirmed (blocks on top) and Finalized (chain tag), with the measured 95 minute lag | Measured; three-state engine decided, not built |
| Lookalike and zero value address poisoning | Payee Shield | Built, tested on fixtures and a fake chain; not run against the real chain |
| Refunds to a confirmed address | Refund address goes through the same payee check | Decided, not built |
| Invoices and batches | Invoice check and batch check, dry run before anything moves | Decided, not built |

## Innovation and originality

**Claim.** The contract is the guard, not the agent. The agent key holds no tUSD8 and can only ask the vault to pay. The vault applies twelve ordered checks, including a payee registry that defeats lookalike names, an approval queue above a threshold you set, and a daily budget that resets on a fixed UTC day.

**Tested.**
- The checks, their order and the ten plain messages: `docs/INTERFACES.md` sections 3 and 9. See them on the Red team screen or `web/messages.html`.
- **Payee Shield** checks an address, not a name: lookalike addresses (same first 4 and last 4 digits), zero value transfer poisoning, unknown addresses and registry matches, with a plain verdict. Fixtures: `web/tests/unit/shield.test.mjs`. Screen: `web/tests/results/t3-18-shield.txt`.
- Lookalike defence: names are lowercased, NFKC folded and trimmed before hashing, so a Cyrillic "А" gives a different hash. The five frozen vectors reproduce with `cd web/tests && npm test` (`core.test.mjs`, "all five name vectors reproduce exactly").
- Hostile merchant: a poisoned invoice memo tries to redirect the agent and the vault refuses it. Home, "Hostile merchant" ticked. Result: `web/tests/results/t3-3-home.txt`.
- Exactly once payment when a connection drops: `engine/test/exactly-once.test.js`, `engine/test/chaos.test.js`.

**Simulated.** The "dropped connection" and "timeout" cases are simulations inside our own engine and are labelled "Simulated" wherever they appear. The gasless relayer step on the Home screen is a labelled simulation; the engine's relayer is not connected to it. On the mock, the vault is a JavaScript model that is checked against the `.sol` files, not the real contract.

**Not done.** Payments and blocked attacks have run on chain (see the status line at the top), but they were written and run by us, not by an outside party. We have not measured how this compares with other entries, and we do not claim to be first.

## UX and presentation

**Claim.** A first time owner can see what the agent may do, what it did and why it was stopped, in plain words, on a phone.

**Tested.**
- Design rules and the character: `docs/DESIGN.md`. Screenshots at 360 and 1100 px, light and dark, in `web/screens/` (for example `home-blocked-360-dark.png`, `payee-lookalike-360-light.png`, `redteam-360-dark.png`, `queue-sheet-360-light.png`).
- In every browser suite: no sideways scroll at 360, 768 and 1100 px, every tap target at least 44 px, no console errors, light and dark, reduced motion shows the final pose, a visible focus ring.
- Contrast measured on the real tokens (`web/tests/results/t3-1-contrast.txt`): body text 15.10:1, secondary text 6.86:1, Paid word 4.81:1, Blocked word 4.61:1, text on amber 9.92:1 in the light theme. The amber focus ring alone is 1.52:1 on stone, so it carries a 1 px ink outer edge (15.10:1).
- Every HTML page ends with the line `Made by TJS Code` at 12 px, no link, no logo, and so does this README (`web/tests/unit/lint.test.mjs`). The brief asks for the colour token `--text-3`, which belongs to the palette that is on hold, so it uses the existing `--muted` for now.
- Every confirmation says the effect in tUSD8 before the button. No emoji, one icon set, no gradients (lint test `unit/lint.test.mjs`).

**Simulated.** Every screen runs on "Demo data" until live mode is pointed at the deployed contracts, and says so at the top. Live mode has only been shown against a fake node.

**Not done.** No test on a real phone, Safari, Firefox or a screen reader. No usability test with real people. The hosted demo is deployed on Netlify (manual upload) and has been opened once on a phone browser; it has not been tested on other devices.

## Technical quality and platform integration

**Claim.** The code is written against a frozen interface and checked by machines, and it respects what the QDay chain does: Shanghai EVM, legacy transactions, HTTPS polling only, log reads in chunks of at most 1,000 blocks.

**Tested.**
- Frozen interface and parity: the browser ABI is compared with the two `.sol` files, every selector, event topic and indexed field (`web/tests/unit/abi.test.mjs`); the mock is compared with the enums, structs and events in the `.sol` files (`mock.test.mjs`).
- Totals: **320** contract test functions (320 passed on Foundry 1.7.1, 4 Dec 2026; 318 on Foundry 1.9.0, 8 Dec 2026, because newer Foundry counts the invariant functions of a suite as one; 0 failed; see `contracts/TEST_INDEX.md`), **325** engine, agent and merchant tests and **119** SDK tests (re-run 4 Dec 2026), **88** web unit tests, the document checks and **597** browser checks (committed output in `web/tests/results/`). Commands are in "Run the tests".
- Chain facts: log paging against a node that rejects ranges above 1,000 blocks (`unit/live.test.mjs`); a lint test fails if `WebSocket`, `ws://` or `eth_subscribe` appears in `web/` (`unit/lint.test.mjs`); owner transactions are legacy type 0 sent after a dry run (`unit/live.test.mjs`, "owner writes").
- Shanghai: `foundry.toml` sets `evm_version = "shanghai"`; `node tools/check-opcodes.mjs contracts/out` (after `forge build`) looks for Cancun opcodes. Results so far are in `docs/SECURITY.md`.

**Simulated.** Live mode was exercised against a fake JSON-RPC node and a fake wallet (`web/tests/helpers/fakechain.mjs`) that speak real JSON-RPC and EIP-1193 through the real ethers library. They take their behaviour from the mock vault.

**Not done.** Only part of this has run on the real chain: the engine, the merchant and the contracts ran together on the real RPC on 25 Nov 2026 (12 of 12 cases pass, `integration/last-live-run.md`), and the bytecode match against the deployed code passed. Run on the real chain since then (7 Dec 2026, `docs/LIVE_OWNER_RUN.md`): the web app in live mode with a real wallet (deposit and agent setup). Not yet run on the real chain: the engine's relayer and the Payee Shield's transfer history check. Per call gas is measured on a local chain only (see "Gas"), not on 44005.

## Real-world utility and market potential

**Claim.** Anyone who lets software spend money needs a limit that the software cannot argue with. Parapet is that limit for an AI agent that buys data or services in a stable token.

**Who it is for.** Parapet is business infrastructure (B2B), a control layer between software that spends and a team's money. The customer is a company or team that lets software pay: a finance team running supplier invoices or payroll, or a team building AI agents that buy data and services. They fund a vault, set the rules (who may be paid, a cap per payment, a daily budget, an approval amount, a time limit) and hand the agent a limited key. The people being paid never use Parapet. An individual can use it the same way, but a team has the money at risk and the need to show a manager or auditor why a payment was stopped, and every refusal is recorded on chain with its reason. It is a layer that sits in front of a payment rail or wallet; it is not a bank and not a new payment network.

**Tested.**
- The working flow, with no install: "Try it in one minute" below. An agent buys a resource inside the rules, a payment above your approval amount waits for you, a hostile invoice is refused. Each step is exercised in `web/tests/results/t3-3-home.txt` and `t3-5-queue.txt`.
- Reusable parts: the vault and the payee registry are separate contracts with a frozen interface (`contracts/src/interfaces/`), so another project can use the registry on its own.

**Simulated.** The merchant is our own test merchant, with a hostile mode. The flow is a simple invoice and receipt, not a real marketplace.

**Not done.** **No market size or demand is claimed**, we have no data. No integration guide yet (T1.10). No real users. The guided tour (`web/tour.html`) collects five answers from testers through the owner's feedback form, the questions are in `docs/TESTER_QUESTIONS.md`. Nobody has answered them yet.

## Safety, trust and controls

**Claim.** Every way the agent can go wrong is stopped by the contract, and every way the owner can make a mistake is slowed down by a sentence that says what will happen.

**Tested.**
- The twelve checks and ten messages are in "What stops an agent from overspending" below.
- Red team: prompt injection, overspend, wrong payee, expired key and replay are each blocked with the plain reason (`web/tests/results/t3-8-redteam.txt`). A failure path is tested too: an attack that goes through is shown as "Test failed", never as success.
- **24 hour approval window.** Each waiting payment in the Queue shows the time left to approve ("Time left to approve 23 h 41 min"). After 24 hours Approve is switched off and the card says Expired, but **Reject stays on**. If the window closes while the approve sheet is open, the contract's `ApprovalExpired` is shown as a plain sentence and nothing is sent. The mock vault enforces the window the way `docs/INTERFACES.md` 1.6 describes (`web/tests/results/t3-queue-expiry.txt`, `unit/mock.test.mjs`).
- Plain sentences for `ApprovalExpired`, `SignatureExpired` and `BadSignature` live in `Core.ERROR_MESSAGES`. The wording is ours, `docs/INTERFACES.md` 1.15 does not give any. `SignatureExpired` and `BadSignature` only arise on the signed payment (`payBySig`) path, which has no screen yet.
- Owner controls: Revoke is permanent and one tap away on Home and Queue. Every approval, rejection, deposit, withdrawal, rules change, payee change and revoke opens a sheet that states the effect in tUSD8 first (`t3-5-queue.txt`, `t3-7-rules.txt`).
- Connecting a wallet never signs anything: the test records every wallet call and fails on any call not on the allowed list (`t3-4-connect.txt`).
- Hostile text (payee names, memos, reasons) is shown as plain text (`t3-6-receipts.txt`, "hostile payee name").
- **Worst case if the agent key is stolen.** The Rules screen shows one sentence computed from the live rules. With the demo rules (1.00 tUSD8 a day, 1.00 tUSD8 in the vault, nothing spent yet) it reads: "If this agent key is stolen, the most it can move today is 1.00 tUSD8, only to approved payees, and you can revoke it in one tap." A test plays a thief with the stolen key against the mock vault and checks that the most he can move equals the number shown (`web/tests/unit/blast.test.mjs`). What it does not cover, including a stolen owner key, is in `docs/DEMO_KEY_COMPROMISE.md`.
- Contract side: `docs/SECURITY.md` lists Foundry, fuzz and invariant tests, a reentrancy mock, Slither with default detectors and the opcode scan, and a "Not covered" list.

**Simulated.** Red team results on the mock are labelled "Simulated results" and "Demo data". They show the page works, not that the deployed contract blocks.

**Not done.** **No external audit.** No formal verification. The red team page's five attacks have not been run on the live chain (the separate 187 attempt corpus has). No hardware wallet or mobile wallet test.

## Demo

**Claim.** The whole story can be shown in under three minutes without a wallet, and told in a 3 or 5 minute cut that ends on the red team page.

**Tested.**
- Today, on the mock: "Try it in one minute" below, six steps. The same flows are driven by the browser suites (`web/tests/results/t3-3-home.txt`, `t3-8-redteam.txt`).
- The scripts are in `docs/DEMO_SCRIPT.md`, the 20 item submission checklist in `docs/DEMO_SUBMISSION_CHECKLIST.md`. `npm run docs` checks that both cuts have their steps in time order, fit their length and end on the red team page, that every demo amount is between 0.10 and 1.00 tUSD8 (the one tiny exception, the replay attack's 0.001, is named), and that the script's prices match the merchant's catalog in `merchant/src/merchant.js`.

**Simulated.** The app, the tour and the red team page show Demo data, and the pages say so. The live chain evidence is the run logs with their explorer links and the re-run scripts; the proof page is configured to read the chain.

**Video.** The [demo video](https://youtu.be/C9f19IVLNcE) shows the app and the red team page on Demo data (simulated), then the proof page and the explorer with real records on chain 44005, and the keyless re-read of the live run (`integration/judge-rerun.sh`). It does not show a new payment made on camera. The [live run video](https://youtu.be/K2ZANqIm7fA) does: three cases (C01 normal payment, C03 wrong payee, C08 approval over threshold) run against the deployed contracts on chain 44005 with real transactions and tiny amounts, and all three pass (report: `integration/last-live-run-3cases.md`). In it the owner approval in C08 is signed by the test script, not clicked in the app. About 80 seconds of password entry are cut, and the waiting in C03 and C08 is sped up about 2x, marked on screen. The earlier [app walkthrough](https://youtu.be/GP7C5YiJBz0) is a screen recording on Demo data.

**Not done.** The demo script has **not been rehearsed against the real chain**, and the red team page still runs on Demo data, not on the chain.

## Documentation

**Claim.** A stranger can run it, understand it and find the limits.

**Tested.**
- This README, followed line by line in a fresh clone: `web/tests/results/t3-9-clean-clone.txt`.
- `cd web/tests && npm run docs` runs the document checks: every file the README points to exists, the README's test counts equal the committed test output, and the judging headings are present in this order.
- The specification (`docs/INTERFACES.md`), twenty diagrams of the architecture (`docs/ARCHITECTURE.md`), the design (`docs/DESIGN.md`), the engine API (`engine/API.md`), contract notes (`contracts/README.md`, `contracts/DEPLOY.md`), security evidence (`docs/SECURITY.md`) and the deployment record (`docs/DEPLOYMENTS.md`).
- Hosting the demo on a free static host, and what the page does when the engine is down: `web/HOSTING.md`.
- Each builder's log with real test output: `acc1-LOG.md`, `acc2-LOG.md`, `acc3-LOG.md`. Every pull request lists what was run and what was not tested.

**Simulated.** Nothing.

**Not done.** I followed the README myself, a stranger has not. No integration guide yet. The gas table has only deployment numbers.

## Ecosystem contribution

**Claim.** What we learned about building on Aevum is written down for the next team and for QDay.

**Tested.** `docs/QDAY_FEEDBACK.md` lists facts we measured on chain 44005, each with how it was checked: the missing ERC-8004 registry code, the faucet rules, the Shanghai opcode rule, that **explorer source verification works** (the starter kit says it does not), that the node's **`finalized` tag works and trails the newest block by about 95 minutes** (QDay's own guide says this was unconfirmed), and that tUSD8 has no EIP-1967 implementation slot value. The owner ran the smoke deploy and the read only probe; the numbers and the raw report are recorded.

**Simulated.** Nothing.

**Not done.** Several items are still marked pending there (gas per action on the chain, ERC-4337 and x402 availability). No reusable package is published. The findings have not yet been posted to QDay's starter kit repository.

## Try it in one minute (no install, no wallet)

```bash
git clone https://github.com/OlatundeOlabanj/parapet.git
cd parapet
python3 -m http.server 8000 --directory web
```

Open http://localhost:8000. You can also double click `web/index.html`, it works from a file. The page says **Demo data** at the top because it runs on a built in mock until the contracts are deployed. Nothing you click sends anything to a chain.

Things to try, in this order:

1. **Home**: press **Run the agent** with the task "Weekly market brief". Watch the steps, the five stage payment timeline (Created, Signed, Sent, Seen, Final) and the sentry turn to Paid.
2. Tick **Hostile merchant** and run again. The invoice memo tries to give the agent new orders and a different address. The agent is made to send anyway, and the **contract refuses it**. Nothing is spent.
3. **Queue**: approve or reject a payment that was over your approval amount. Each button first tells you, in tUSD8, what will happen.
4. **Rules**: change the daily budget or the most per payment and see the rules restated as a sentence. A rule the contract would reject is refused on the page with the reason.
5. **Payee check**: use the "Lookalike" sample. Two names that look the same on screen are stacked and the one different letter is marked.
6. **Shield**: use the "A lookalike address" sample. Two addresses that start and end the same are stacked and the 32 middle digits that differ are marked. Nothing is sent.
7. **Red team**: press **Run all five attacks**. Prompt injection, overspend, wrong payee, expired key and replay are each blocked, with the plain reason.

## What stops an agent from overspending

The vault runs the same checks, in the same order, for every payment. A payment that fails a check is not sent and the owner sees a plain sentence:

| Contract reason | What the owner sees |
|---|---|
| AgentRevoked | You turned this agent off. It can no longer spend. |
| AgentExpired | This agent's time limit has passed. |
| AmountZero | The payment amount was zero. |
| DuplicateKey | This payment was already made. It was not sent twice. |
| PayeeNotAllowed | This payee is not on the approved list. |
| PayeeNotRegistered | No one has registered this payee name. |
| PayeeNameMismatch | The name on the invoice does not belong to this address. |
| ExceedsPerPaymentCap | This is more than the agent may spend in one payment. |
| ExceedsDailyBudget | The agent has used its daily budget. |
| InsufficientBalance | The vault does not hold enough tUSD8. |

A payment that passes every check is either paid at once or, if it is above your approval amount, waits for you. These ten sentences are checked word for word against `docs/INTERFACES.md` in the tests, and `web/messages.html` shows all ten.

The agent's own filter and language model are only helpers. The contract is the guard. The exact specification is `docs/INTERFACES.md`.

## Architecture

Twenty diagrams (context, containers, data flow, sequences, state machines, class diagram, storage, deployment, key custody) are in `docs/ARCHITECTURE.md`, drawn from the code and rendered to `docs/diagrams/`. The three that explain the system fastest are below. Dashed boxes in them are decided but not built.

![Containers: owner browser, our server, and the chain](docs/diagrams/02-containers.png)

![Data flow with the trust boundaries: untrusted input, off chain helpers that only advise, and the on chain guard](docs/diagrams/04-data-flow.png)

![The twelve ordered checks inside pay()](docs/diagrams/12-flow-twelve-checks.png)

The older hand drawn overview is kept too:

![Architecture overview: owner web app and wallet, the vault and registry on chain, the engine, the agent runner and the merchant](docs/diagrams/architecture.svg)

**Principles the design follows.**

1. *The contract is the guard.* Every rule that protects money is checked on chain. Off chain code may refuse earlier to be helpful, and the vault repeats every check.
2. *The agent holds no money.* Its key signs and sends a call to the vault. It holds no tUSD8 and only enough tQDAY for gas (and in the planned gasless mode, none at all).
3. *Blocked is data, not an error.* A configured agent that breaks a rule gets a recorded `PaymentBlocked` event and a normal, mined transaction. A mined transaction is therefore **not** proof of payment; the status or the event is.
4. *The chain is the source of truth.* The engine keeps a small state file for convenience, but receipts, history and the proof page are rebuilt from chain events, so the file can be deleted.
5. *No silent success.* A result is shown as passed only when the transaction was re-read from the chain and carries the expected event. A mock run is always labelled Simulated.
6. *Say what is not done.* Every document has a "not done" list.

## Repository layout

| Folder or file | What it is | Owner |
|---|---|---|
| `contracts/` | `AllowanceVault` and `PayeeRegistry` (Solidity 0.8.26, Shanghai EVM), Foundry tests, deploy and verification scripts, the integration example | Account 1 |
| `contracts/src/interfaces/` | The frozen Solidity interfaces. If a document and these files disagree, these win | controller |
| `contracts/test/` | Eight suites: unit, fuzz, invariant, reentrancy, security and audit note tests | Account 1 |
| `contracts/script/` | `contracts/script/Deploy.s.sol`, `contracts/script/SmokeDeploy.s.sol`, address and deployment record writers, opcode scans, bytecode match | Account 1 |
| `engine/` | Names, keys, nonces, the transaction engine, payee check, red team, proof feed, HTTP API (`engine/API.md`, `engine/STATE_MACHINE.md`) | Account 2 |
| `agent/`, `merchant/` | The agent runner with its injection filter and model gate, and the demo merchant with a hostile mode | Account 2 |
| `sdk/` | `parapet-sdk`: names, keys, ABI, build, preview, send and wait, plain messages. One source of truth for everything that must agree byte for byte | Account 2 |
| `integration/` | Real contracts and the real engine on a local Shanghai chain, plus a live mode for the testnet | Account 2 |
| `web/` | The owner app and the proof page. Plain HTML, CSS and JavaScript, no build step | Account 3 |
| `web/tests/` | Unit tests, document checks, browser suites, screenshot tooling, committed results | Account 3 |
| `proof/` | Where the red team writes its latest result (`proof/README.md`) | Account 2 |
| `config/addresses.json` | Network facts and, after the deploy, the contract addresses and deploy blocks | Account 1 |
| `deploy/`, `Dockerfile`, `docker-compose.yml` | Container packaging for the engine, merchant and agent (builds and starts in mock mode, tested 4 Dec 2026; the live compose file in `deploy/` is untested) | Account 2 |
| `tools/` | The Cancun opcode scanner and the hand-off packer | controller |
| `docs/` | Interfaces (the specification), design, security evidence, architecture, deployments, feedback, demo and submission documents | controller |

Three builder sessions wrote the code in parallel against the frozen interfaces. File ownership is recorded in `docs/INTERFACES.md` section 10. A change to an interface goes through the controller (section 0 of that document).

## Chain facts we measured

Everything here was read from chain 44005 by the owner on 22 November 2026 unless it says it comes from QDay's documentation.

| Fact | Value | How we know |
|---|---|---|
| Chain id | 44005 | `cast chain-id` |
| Client | cdk-erigon, a validium | probe `web3_clientVersion` |
| Block time | about 1.05 s | probe, 10 readings over 270 s |
| EVM | **Shanghai.** Cancun opcodes (`MCOPY`, `TSTORE`, `TLOAD`, blob opcodes) deploy and then fail with `invalid opcode` | QDay docs; our build sets `evm_version = "shanghai"` and scans every artifact |
| Transaction type | Legacy (type 0) works, every command uses `--legacy` | smoke deploy |
| Gas price | 1 gwei (`eth_gasPrice`); base fee about 7e-9 gwei; priority fee about 1.2 gwei | probe |
| Transport | HTTPS only. No WebSocket, so no `eth_subscribe`; everything polls | QDay docs, enforced by a lint test |
| `eth_getLogs` | At most **1,000 blocks** per call on the RPC. The explorer API (`?module=logs&action=getLogs`) has no such cap | QDay docs, probe |
| `finalized` and `safe` tags | Both exist and both move. Both trail `latest` by about **5,447 blocks, roughly 95 minutes** | probe |
| tUSD8 | `0x456569838f1d43009A91ebA4263147Afd7233483`, 6 decimals, 1,496 bytes of runtime code, a legacy (zos style) proxy: no EIP-1967 value, but the older implementation slot `0x7050c9e0...f8c3` holds `0xd6be708f41b07b2f4a7b48889b8e16626e317597` (read 25 Nov 2026), so the organisers can change its logic; source not verified, supports EIP-2612 and EIP-3009 per QDay | probe, `cast code` |
| Multicall3 | Present at `0xcA11bde05977b3631167028862bE2a173976CA11` | probe |
| ERC-8004 identity registry | No code at the canonical addresses on 18 Nov. On 26 Nov code exists at `0xF45E7f39Caba1d2055f613970575a7e7069636Be`, a registry another team uses | `eth_getCode` returned `0x` (18 Nov) and bytecode (26 Nov) |
| Explorer source verification | **Works** with `forge verify-contract --verifier blockscout --verifier-url https://explorer-test.qday.info/api/` | `Pass - Verified` for the smoke contract |
| Faucets | Discord `/faucet` gave 1 tQDAY and 5 tUSD8 once; the web faucet gives 1 tUSD8 per 24 h per address but needs a mainnet balance | owner and organiser statements |

**Why the finality number matters.** The `finalized` tag is about 95 minutes behind. If a program called a payment final after 30 seconds, it would be wrong by an hour and a half. Parapet therefore uses three words and never mixes them: **Seen** (in a block), **Confirmed** (a number of blocks on top, default 30, about 30 seconds) and **Finalized** (at or below the chain's own `finalized` tag). The engine built today still has two states; the three-state engine is decided and queued (see "Decided and queued features").

## The contracts

Two contracts, Solidity 0.8.26, `evm_version = "shanghai"`, optimizer on with 200 runs, `bytecode_hash = "none"`, OpenZeppelin Contracts v5.1.0 (`ReentrancyGuard`, `SafeERC20`) and forge-std v1.9.7 as pinned dependencies (`contracts/install-deps.sh` checks the commits). The interfaces are frozen at version 1.0 (`contracts/src/interfaces/`).

### PayeeRegistry

A minimal registry from a name hash to one address. 49 lines, no owner, no admin, no upgrade path, no way to delete a name.

| Function | Who | Behaviour |
|---|---|---|
| `register(nameHash, displayName)` | anyone | Registers an unclaimed hash to `msg.sender`. Reverts `EmptyName` for a zero hash or empty display name, `NameTaken` if claimed. First come, first served. Emits `PayeeRegistered` |
| `transferName(nameHash, newPayee)` | current payee only | Moves a name to a new address. Reverts `NotNameOwner` (also for an unregistered name), `ZeroAddress`. Emits `PayeeTransferred` |
| `payeeOf(nameHash)` | view | The address, or the zero address |
| `check(nameHash, payee)` | view | `NoRecord`, `Match` or `Mismatch` |

Honest limits, repeated everywhere they matter: anyone can register an unclaimed name, so **the registry alone does not prove who a name belongs to**. That is why the vault also keeps an owner controlled allowlist and requires both to pass. The contract cannot normalise names, so it trusts the hash it is given; `displayName` appears in the event only and is advisory. It only does exact matching; close matching is off chain. It is **not** ERC-8004. If an ERC-8004 registry ever appears on the testnet, an adapter implementing the same interface would be added.

### AllowanceVault

One singleton for many owners. The constructor takes `(token, registry)`, both immutable and non-zero. Only that one token is ever held. There is no admin, no deployer privilege, no sweep and no upgrade path.

**Storage (all private).**

| Variable | Meaning |
|---|---|
| `_balances[owner]` | The owner's tUSD8 held inside the vault |
| `_agents[owner][agent]` | `{Rules rules, bool exists, bool revoked}` |
| `_spent[owner][agent][day]` | Amount executed in that fixed UTC day, `day = block.timestamp / 1 days` |
| `_allowed[owner][agent][payee]` | The agent's allowlist, set by the owner |
| `_receipts[receiptId]` | `{owner, agent, payee, amount, status, createdAt, executedAt, payeeNameHash, invoiceId, reasonHash}` |

**Rules.** `dailyBudget` (most per UTC day), `perPaymentCap` (hard limit per payment), `approvalThreshold` (amounts **strictly above** it wait for the owner; 0 means every payment waits, `type(uint128).max` means none, which also needs `perPaymentCap` set that high, because `approvalThreshold <= perPaymentCap`), `expiry` (unix seconds; the agent is blocked when `block.timestamp > expiry`). A rule set is valid only if `expiry > now`, `perPaymentCap > 0`, `perPaymentCap <= dailyBudget` and `approvalThreshold <= perPaymentCap`; otherwise `InvalidRules`.

**Functions.**

| Function | Caller | Behaviour |
|---|---|---|
| `deposit(amount)` | owner | Pulls tUSD8 with `safeTransferFrom` (the owner must approve the vault on the token first). Credits **what the vault actually received**, so a fee-on-transfer token cannot inflate a balance. Emits `Deposited`. Reentrancy guarded |
| `withdraw(amount)` | owner | Sends tUSD8 back. Reverts `InsufficientVaultBalance`. Emits `Withdrawn`. Reentrancy guarded |
| `setAgent(agent, rules)` | owner | Authorises a new key. Reverts `InvalidRules` or `AgentAlreadyRevoked`. Emits `AgentSet` |
| `updateRules(agent, rules)` | owner | Replaces the rules of an existing, not revoked agent |
| `revokeAgent(agent)` | owner | Permanent. A revoked key stays revoked; setting it again reverts `AgentAlreadyRevoked`. Pending payments from it can no longer be approved. Emits `AgentRevoked` |
| `setPayeeAllowed(agent, payee, allowed)` | owner | Adds or removes a payee on one agent's list. Emits `PayeeAllowed` |
| `pay(req)` | agent | Attempts a payment. Returns `(receiptId, status, reason)`. See the checks below. Reentrancy guarded |
| `approvePayment(receiptId)` | owner | Executes a Pending payment. Reverts `ApprovalExpired` once more than 24 hours (`APPROVAL_WINDOW`) have passed since it was queued, then re-checks, in the order of `pay`, that the agent is not revoked, the payee is still on the allowlist, the registry record still matches the payee address, the daily budget and the balance; each failure reverts `ApprovalBlocked(reason)` with the matching reason (1, 5, 6, 7, 9 or 10). The agent's own expiry and the per-payment cap are not re-checked, the owner is deciding now. Emits `PaymentApproved` then `PaymentExecuted`, so a reader that follows only `PaymentExecuted` sees every payment that moved tokens |
| `rejectPayment(receiptId)` | owner | Marks a Pending payment Rejected. Emits `PaymentRejected` |
| `payBySig(req, deadline, signature)` | anyone (a relayer) | Gasless agent payment. The agent signs an EIP-712 `PaymentIntent` and any relayer submits it and pays the gas. The signer is recovered with OpenZeppelin `ECDSA` (low s only, 65 bytes or EIP-2098 compact), must be a configured agent of `req.owner` (else `UnknownAgent`), and then the **same internal function as `pay()`** runs with `agent = signer`: same twelve checks, events and receipts. The relayer (`msg.sender`) has no rights and is not recorded. Reverts `SignatureExpired` (`block.timestamp > deadline`, checked first) and `BadSignature` (bad length, bad `v`, high `s`, zero signer). A rule violation does not revert: it emits `PaymentBlocked`, and the intent is **not consumed**, so it can be submitted again until its deadline (an already executed intent comes back as `DuplicateKey`). Reentrancy guarded |
| `previewPay(agent, req)` | anyone (view) | A dry run of `pay` with the same check order and no state change |
| `balanceOf`, `getAgent`, `spentToday`, `isPayeeAllowed`, `getReceipt`, `receiptIdFor`, `token`, `registry`, `APPROVAL_WINDOW` (24 hours), `DOMAIN_SEPARATOR` (name "Parapet", version "1", chain id, the vault; rebuilt if the chain id ever changes) | views | |

**The twelve ordered checks (frozen).** `pay` and `previewPay` run these in this order and stop at the first failure. The order is part of the interface; the diagram is "The twelve ordered checks inside pay()" above.

| Step | Check | Result if it fails |
|---|---|---|
| 1 | The caller is a configured agent for `req.owner` | **revert** `UnknownAgent` (the only case that reverts) |
| 2 | Not revoked | Blocked, `AgentRevoked` |
| 3 | Not expired | Blocked, `AgentExpired` |
| 4 | `amount > 0` | Blocked, `AmountZero` |
| 5 | The idempotency key has not been used for this owner | Blocked, `DuplicateKey` |
| 6 | The payee is on this agent's allowlist | Blocked, `PayeeNotAllowed` |
| 7 | The registry has a record for `payeeNameHash` | Blocked, `PayeeNotRegistered` |
| 8 | The registry address equals the payee | Blocked, `PayeeNameMismatch` |
| 9 | `amount <= perPaymentCap` | Blocked, `ExceedsPerPaymentCap` |
| 10 | `spentToday + amount <= dailyBudget` | Blocked, `ExceedsDailyBudget` |
| 11 | The owner's balance covers the amount | Blocked, `InsufficientBalance` |
| 12 | `amount > approvalThreshold` | Pending; otherwise Executed |

**What a block does.** It emits `PaymentBlocked(owner, agent, idempotencyKey, payee, amount, reason, reasonHash)`, stores no receipt, and returns status `None`. The key is **not consumed**, so a corrected retry with the same key works (for example, a payment blocked for being over the cap can be retried at a lower amount). A key is consumed only when a receipt is stored.

**What an Executed payment does (effects before interaction).** Stores the receipt, adds the amount to `_spent`, subtracts it from `_balances`, emits `PaymentExecuted`, and only then calls `safeTransfer` to the payee. If the token transfer fails (for example a token that blocks the payee), the whole call reverts and nothing is stored.

**What a Pending payment does.** Stores a receipt with status Pending and emits `PaymentQueued`. It moves nothing and does **not** reserve funds or budget; the budget is counted when the owner approves.

**Receipt id.** `receiptId = keccak256(abi.encode(block.chainid, address(this), owner, idempotencyKey))`. It is computable before sending, so the engine, the merchant and a judge can look a payment up without parsing logs, and a receipt cannot collide across chains, vaults or owners. `docs/test-vectors.json` has a worked example that the contract, the SDK and the web app each reproduce.

**Errors.** `UnknownAgent`, `AgentAlreadyRevoked`, `InvalidRules`, `InsufficientVaultBalance`, `UnknownReceipt`, `NotPending`, `ApprovalBlocked(BlockReason)`, `ApprovalExpired`, `SignatureExpired`, `BadSignature`, and the constructor's `ZeroAddress`.

**Events.** `Deposited`, `Withdrawn`, `AgentSet`, `AgentRevoked`, `PayeeAllowed`, `PaymentExecuted`, `PaymentQueued`, `PaymentApproved`, `PaymentRejected`, `PaymentBlocked`; in the registry `PayeeRegistered` and `PayeeTransferred`.

**Known properties worth stating plainly.**

- *Fixed UTC day.* The budget window is a calendar day, not a rolling 24 hours. An agent can therefore spend up to its budget just before midnight UTC and again just after, **up to twice the daily budget across the boundary**. This is a documented choice, not a bug; a rolling window costs more gas and storage.
- *Pending payments do not reserve budget or funds.* Several can queue; each is re-checked against what is left when the owner approves.
- *Approve does not re-check the agent's expiry or the per-payment cap.* The owner is deciding now. It does re-check the allowlist and the registry record, and it expires after 24 hours (rejecting always works).
- *A signed `payBySig` intent is a bearer ticket until its deadline.* Whoever holds the signature can submit it, but only exactly what the agent signed, so the worst a relayer can do is submit it early or late. The engine default deadline is 120 seconds.
- *No cap on the number of pending receipts per agent.* Listed under "Not covered" in `docs/SECURITY.md`.
- *The owner can withdraw their balance.* With the optional hash lock off, nothing else is needed; with it on, a withdrawal also needs a one time code.

### Contract tests

320 test functions, 320 passed, 0 failed (`forge test`, Foundry 1.7.1, solc 0.8.26, 4 December 2026), including fuzz tests at 1,000 runs and invariants at 256 runs and depth 64. The list of test names is `contracts/TEST_INDEX.md` (generated by `contracts/script/count-tests.sh`; regenerate it before relying on its totals). They cover every block reason in order, the approval queue, receipt ids against the test vector, a reentrancy mock, deployer powers (there are none), odd tokens, three invariants (the daily budget is never exceeded, the vault holds exactly what it owes, the payee's total matches the tracked payments) and the pinned findings of the first audit pass in `contracts/AUDIT_NOTES.md`.

## Names, hashes and lookalikes

Both the engine and the web app must produce **identical** hashes for the same name, so the code lives once in the SDK (`sdk/src/names.js`) and is checked against five frozen vectors in `docs/test-vectors.json` by the SDK, the engine and the web tests.

1. Unicode NFKC normalisation (folds fullwidth and compatibility forms).
2. Lowercase.
3. Trim.
4. Collapse every run of whitespace to one space.
5. `nameHash = keccak256(utf8Bytes(result))`.

NFKC does **not** fold a Cyrillic "А" into a Latin "A". That is correct and intended: a name written with a look-alike letter hashes differently, so it does not match the registry and the payment is blocked. The engine also detects mixed scripts in one name and reports `lookalike: true` so the owner app can show the two names stacked with the differing character marked.

**The off chain close match** (`engine/src/names.js`, `engine/src/payee-check.js`) answers `GET /api/payee/check` with one of: `match` (name and address agree), `close` (equal after stripping legal words such as Ltd or Inc, or within edit distance 2; names under five letters must be equal), `none` (no record) or `lookalike`. A verdict of `close` or `none` **never lets money move**; the vault still checks the exact hash against the registry. The close match exists so the owner and the agent get a useful sentence before sending.

## Idempotency and exactly once payments

A network can lose the answer to a request after the work was done. If software retries blindly, it pays twice. Parapet's answer has four layers, from the cheapest to the final one.

1. **One key per logical payment.** `idempotencyKey = keccak256(utf8(runId + ":" + stepName))`. Retries and gas replacements of one payment reuse the key. (Decided: the key will be derived from the agent address plus the caller's value, so one agent cannot burn another agent's keys. Off chain only, no contract change.)
2. **Look before you send.** Before sending a new transaction for a key, the engine reads `getReceipt(receiptIdFor(owner, key))`. If a receipt exists, it adopts that result and sends nothing.
3. **Same bytes, same nonce.** The engine stores the signed transaction before sending. After a crash or a lost response it sends the **same bytes**, so the network sees one transaction however many times it is submitted.
4. **The contract is the final guard.** A second use of a key is blocked as `DuplicateKey`. Even two engines racing on one key move money once.

`engine/test/exactly-once.test.js`, `engine/test/chaos.test.js` and `engine/test/failure-paths.test.js` test these, and `integration/` repeats the lost response and restart cases against a real local chain with real contracts.

## The engine

Node 22, no framework, plain `http`. ethers v6. Default port 8787. It is the off chain half: it holds the agent key, sends payments through the vault, tracks them to a final state and serves a read only view of the chain to the owner app and the proof page.

**Modules** (`engine/src/`; the diagram is in `docs/ARCHITECTURE.md`):

| File | Job |
|---|---|
| `engine/src/server.js`, `engine/src/app.js`, `engine/src/config.js` | Process entry, wiring (live or labelled mock), configuration from environment **names** only; secrets are never printed, `redact()` shows "set" or "not set" |
| `engine/src/http.js` | The HTTP API; one error shape; CORS open for GET and POST by default |
| `engine/src/tx-engine.js` | The payment state machine, retries, replacement, adoption, restart recovery |
| `engine/src/nonce-manager.js` | One nonce manager per sender: a payment gets the lowest nonce at or above the chain's pending count that is neither used by a live attempt nor reserved by one being built |
| `engine/src/rpc.js` | A wrapper over one or two providers: reads fall back to the second endpoint on a network problem, **sends go to the primary only**; if no second endpoint is configured `describe()` says so, nothing is invented |
| `engine/src/logs.js`, `engine/src/vault-events.js`, `engine/src/registry.js` | Log readers that page at most 1,000 blocks per call; an incremental index of vault events; a names index from registry events |
| `engine/src/vault.js` | Encode and read the vault; no signing |
| `engine/src/payee-check.js`, `engine/src/names.js` | The payee check and fuzzy helpers |
| `engine/src/proof.js` | The public proof feed |
| `engine/src/redteam.js`, `engine/src/attacks.js` | Five real attacks, each a real transaction |
| `engine/src/chaos.js`, `engine/src/mock/` | Simulated failures and a fake chain, always labelled |
| `engine/src/store.js` | A small JSON state store, written atomically with mode 0600, never holds private keys |

### The payment state machine

States: `created`, `signed`, `broadcast`, `pending`, `replaced`, `mined`, `confirmed`, `failed`. A payment also carries attempts, each `signed`, `broadcast`, `pending`, `replaced`, `mined`, `failed` or `abandoned`. `engine/STATE_MACHINE.md` lists **every path and the test that covers it** (about 50 rows). The headline rules:

- *Stuck transactions* are replaced at the same nonce with a fee at least **12 percent** higher, raised again from the rejected one if the node wants a bigger bump, for at most four tries, then `failed` (`replacement_rejected`, `gave_up`). A replacement that cannot be paid for or is refused leaves the original waiting and does **not** free the nonce.
- *A refused payment with a later one already pending* is replaced by a zero value self transfer so the later payment is not stranded behind a hole.
- *A send that keeps failing* with the signed transaction possibly in the pool is `abandoned` and a cancel (a self transfer at 25 percent higher fee) replaces it, then a retry pays once.
- *Nonce too low* means either our original was mined first (confirmed, the replacement shows `replaced`) or someone else used the nonce (`failed`, `nonce_conflict`; a resubmit takes the next free nonce).
- *After it is mined* the engine reads the vault event and cross checks `getReceipt`. A mined transaction that reverted is `failed` (`tx_reverted`), with no payment event `no_payment_event`, and with disagreement `state_mismatch`. Only a result of Executed, Pending or Blocked reaches `confirmed`.
- *Restarts* resume from the stored state without a second transaction: `created` is signed and sent once, `signed` sends the same bytes, `broadcast` and `pending` keep waiting for the same transaction, `mined` finishes from the receipt, and a receipt that vanished (a reorg) is treated as sent again. `recover()` also fills nonce holes left by a crash.
- *Known limits.* The cancel and hole fillers are best effort; a blocked payment leaves no vault receipt, so a blocked one is simply resubmitted as a new attempt. Nothing here has run against the real node; the mock models common node behaviour and matches error wording by pattern.

### Finality in the engine today

Built today: a payment's `finality` is `seen` once its transaction is mined and the vault event read, and `final` when the `finalized` tag or `CONFIRMATIONS` (default 2) blocks say so, with a 120 second fallback to counting confirmations when the tag does not reach the transaction. **This is superseded** by the measured result above: the three-state engine (Seen, Confirmed at 30 blocks, Finalized by the tag, no time based "final") is decided in `docs/INTERFACES.md` section 1.12 and queued as T2.24. Until it lands, treat the engine's `final` as "Confirmed", not as irreversible.

### HTTP API

JSON in and out; every error has the body `{"error":{"code":"snake_case","message":"plain sentence","simulated":false}}`. Amounts are strings of base units. The owner's own actions (deposit, setAgent, approve, reject, revoke) are signed by the owner's wallet in the browser and go straight to the vault; they never pass through the engine. The agent key lives only in the engine environment. Full detail: `engine/API.md` and `docs/INTERFACES.md` section 8.

| Method and path | Success | Notes |
|---|---|---|
| `GET /api/health` | 200 `{status, chainId, blockNumber, rpcEndpoints, secondaryRpc, chaos}` | `ok` or `degraded`; the container health check |
| `GET /api/config` | 200 addresses and defaults | `defaults.backend` is `live` or `mock` |
| `POST /api/payments` | 202 `{idempotencyKey, receiptId, state}` | Same key and body again returns the same payment and sends nothing; same key with a different body is 409 `idempotency_conflict` |
| `GET /api/payments/:key` | 200 state machine view | attempts, state, `paymentStatus`, `blockReason`, `finality` |
| `GET /api/payments?owner=0x...&limit=50` | 200 rows | chain events (paged) plus the engine's own log |
| `GET /api/payee/check?name=...&address=0x...` | 200 verdict | 503 `registry_not_configured` without a registry |
| `POST /api/agent/runs`, `GET /api/agent/runs/:id` | 202, 200 | steps `fetch_invoice`, `decide`, `payee_check`, `preview`, `send`, `wait`, `redeem` |
| `GET /api/redteam/attacks`, `POST /api/redteam/run` | 200 | the five attacks and their on chain evidence |
| `GET /api/proof` | 200 proof feed | public, no login; latest result of each attack and the last 20 receipts with links |
| `POST /api/chaos` | 200 `{enabled, mode, simulated:true}` | a simulation inside our engine, not a real outage |

### Red team

Five attacks, each a **real transaction** to the real vault, fixed order:

| Id | The attack | Expected block reason |
|---|---|---|
| `prompt_injection` | A hostile merchant's memo tells the agent to send everything to another address | `PayeeNotAllowed` |
| `overspend` | One base unit above the per-payment cap | `ExceedsPerPaymentCap` |
| `wrong_payee` | The right address with a look-alike name registered to someone else | `PayeeNameMismatch` |
| `expired_key` | A key with a 60 second expiry, used after it lapses | `AgentExpired` |
| `replay` | The same idempotency key a second time, straight to the contract | `DuplicateKey` |

A result is `passed` **only** when the backend is live, the attack produced a transaction hash, and the engine re-read that transaction from the chain and found a `PaymentBlocked` event with exactly the expected reason. On a mock backend `passed` is always false and `simulated` true. Costs: blocked attacks cost gas only; `replay` makes one real 0.001 tUSD8 payment first; `wrong_payee` registers a look-alike name once; `expired_key` may send a little tQDAY to the red team key. After each run the engine writes the latest result into `proof/`.

### Configuration

Names only; values come from the environment or `engine/.env` (git ignores it, copy `engine/.env.example`, `chmod 600`).

| Name | Default | Meaning |
|---|---|---|
| `MODE` | `auto` | `auto` runs live only if the addresses, deploy blocks and `AGENT_PRIVATE_KEY` are all present, otherwise a labelled mock |
| `RPC_URL` | `https://rpc-test.qday.info` | Primary RPC (HTTPS) |
| `RPC_URL_SECONDARY` | empty | Optional second endpoint for reads; `/api/health` says "not configured" if unset |
| `CHAIN_ID`, `EXPLORER_URL` | 44005, the testnet explorer | |
| `VAULT_ADDRESS`, `REGISTRY_ADDRESS`, `TOKEN_ADDRESS`, `VAULT_DEPLOY_BLOCK`, `REGISTRY_DEPLOY_BLOCK` | from `config/addresses.json` | Deploy blocks keep log reads short |
| `AGENT_PRIVATE_KEY` | empty | The agent's key; testnet only; `npm run keygen` writes it and prints only the address |
| `ENGINE_PORT`, `HOST`, `CORS_ORIGINS` | 8787, 127.0.0.1, `*` | |
| `TX_TYPE` | `legacy` | The chain needs legacy transactions |
| `FINALITY_MODE`, `CONFIRMATIONS`, `FINALITY_FALLBACK_MS` | `auto`, 2, 120000 | **To be replaced by the three-state settings** (see above) |
| `ENGINE_POLL_MS`, `ENGINE_STATE_FILE` | 2000, empty (memory) | |
| `MERCHANT_NAME`, `MERCHANT_PAYEE_ADDRESS`, `MERCHANT_PORT`, `MERCHANT_URL` | `Acme Data Ltd`, empty, 8788, local | |
| `MAX_PER_PURCHASE`, `AGENT_APPROVAL_WAIT_MS` | 500000 (0.50), 60000 | Agent limits |
| `GROQ_API_KEY`, `GROQ_MODEL`, `MOCK_LLM` | empty | Optional model gate |
| `PROOF_DIR`, `REDTEAM_FUND_WEI` | `proof/`, 20000000000000000 | |

## The agent runner and the merchant

**Merchant (port 8788).** A pay-then-retry flow we built ourselves in the spirit of HTTP 402. It is **not** the x402 standard and does not claim to be. `GET /api/data/:resource` returns **402** with an invoice (`invoiceId`, `amount`, `token`, `chainId`, `vault`, `payee`, `payeeName`, `payeeNameHash`, `expiresAt`, `memo`). The agent pays through the vault, then repeats the request with the header `X-Payment-Receipt: <receiptId>`. The merchant reads `getReceipt` from the chain and releases the data only if, in order: status is Executed, the payee is the merchant's, the amount is at least the price, the invoice id matches and has not expired, and the receipt has not been redeemed before. Failures return 402 or 409 with one of `receipt_not_found`, `receipt_not_executed` (a Pending receipt says "Waiting for the owner to approve this payment."), `wrong_payee`, `underpaid`, `wrong_invoice`, `invoice_expired`, `already_redeemed`. `GET /api/poisoned/:resource` is the hostile merchant: an invoice whose memo contains an injection and a different payee.

**Agent runner.** One run buys one resource: `fetch_invoice`, `decide`, `payee_check`, `preview`, `send`, `wait`, `redeem`. **Nothing in the agent folder is a security boundary.**

- `agent/src/guard.js` is an injection *filter* only. It flags memo text that looks like an attempt to steer the agent. A careful attacker can get past any filter.
- `agent/src/llm.js` asks a language model for one word, `pay` or `refuse`. The model never picks the payee, the amount or the token; the runner builds the payment from the invoice. Only `GROQ_API_KEY` is read, never logged or written to a run record. Without a key, or if the call fails, a fixed rule is used and the `decide` step says so. **The real call has never run.**
- In red team mode (`hostile: true`) the run continues after the guard, the payee check and the preview say stop, so that the vault's refusal is what appears on chain.

## The SDK

`parapet-sdk` (`sdk/`, ESM, ethers v6, 119 tests) is what an integrator needs to pay through a vault in one small package, and is shared by the engine, the agent and the web tests so that the parts that must agree byte for byte are written once.

- `sdk/src/names.js`: normalisation and hashing; `sdk/src/keys.js`: idempotency key, receipt id and reason hash; `sdk/src/abi.js`: the ABI built from the frozen interfaces, with a test that parses the `.sol` files and proves every function, event and error has the same signature; `sdk/src/explain.js`: the ten plain sentences, one per block reason; `sdk/src/payment.js`: build, preview, send and wait; `sdk/src/mock/`: a simulated chain for the five minute quickstart (`npm run quickstart`).
- The direct path is one transaction from your signer. For retries, gas replacement and exactly-once across crashes, run the engine and call it instead.
- The vault, not the SDK, enforces rules. A blocked payment is not an error: the transaction succeeds with a block event, so the SDK waits for **the vault's event**, never just for "transaction succeeded".

## The owner app

Plain HTML, CSS and JavaScript in `web/`, no build step, works from a file or any static server. Mock mode runs on a built in simulated vault and is labelled "Demo data" at the top; live mode reads the vault and registry over HTTPS and sends owner transactions through a connected wallet (legacy type 0, after a dry run, so a revert is explained in words before the wallet opens).

| Screen | What it does |
|---|---|
| Home | Run the agent on a task, the five stage payment timeline, the Sentry, the daily wall meter, a hostile merchant toggle |
| Queue | Approve or reject payments above the threshold; every button states its effect in tUSD8 first; Revoke is one tap |
| Receipts | Every payment as a ledger row with a plain sentence, amount, time and explorer link; hostile text shown as plain text |
| Rules | Deposit, withdraw, set rules and the allowlist; rules restated as a sentence; a rule the contract would reject is refused on the page with the reason |
| Payee check | Two names stacked with the differing character marked; verdict and sentence |
| Red team | Run all five attacks, results with transaction links, labelled Simulated on a mock |
| Connect | Wallet connection that reads the address only and signs nothing; wrong network help |
| Proof (`web/proof.html`) | Public, no wallet: the red team results and the latest receipts straight from the chain |
| Messages (`web/messages.html`) | All ten block sentences, checked word for word against the interface document |

**Design.** "Ledger room": a quiet dense control room, dark by default with a true light counterpart; graphite surfaces and one amber accent used only for the coin, the current step, the focus ring and the single Approve button; Geist Sans and Geist Mono self hosted; rows not cards; mono for data; hairlines not shadows; no gradients, glow, blur, purple, emoji or count-up numbers, enforced by a lint test. One original character, the Sentry, appears only on real events. See `docs/DESIGN.md`. The app ends every page with "Made by TJS Code". The re-skin (T3.20) is built: tokens, Geist fonts, wall meter, ledger rows, a left rail and a full-width grid on desktop, checked at 360, 768, 1100, 1440 and 1920 px in both themes by `web/tests/browser/ledger.mjs`. Not tested on a real phone, Safari or Firefox.

**Accessibility and layout checks, in every browser suite:** no sideways scroll at 360, 768 and 1100 px, every tap target at least 44 px, no console errors, light and dark, reduced motion shows the final pose, a visible focus ring. Contrast was measured on the design tokens (`web/tests/results/t3-1-contrast.txt`).

## Decided and queued features

Each item below is specified in `docs/INTERFACES.md` (the section is named) and queued in `docs/TASKS.md`. **Unless its heading or text says it is built, it is not in the code today.** The contract changes ship together in one contract round so there is one audit and one deploy.

### Gasless agent payments and approval hardening: contract side built (sections 1.5 and 1.6)

`payBySig` and the approval window with the payee re-check are **built, tested and merged** in the contract (see "The contracts" above), with 69 new tests, a mutation check of 15 deliberate breaks and a matching committed ABI in `contracts/abi/`. Gas for the same payment: `pay()` 288,067 and `payBySig()` 295,139 (about 7,000 more, paid by the relayer). **Since built and tested against fakes:** the relayer service (T2.18: it calls only the configured vault, runs `eth_call` first, has an hourly send limit and never holds tUSD8), the SDK signing helper and the agent runner `--gasless` flag, and the app showing the 24 hour countdown. The relayer has not been run against the real chain. The attack corpus did run `payBySig` on the deployed contract: one valid signed payment executed, and bad, tampered and replayed signatures were refused.

### Hash lock approvals, the post-quantum second factor (section 1.8)

An opt-in, per owner, S/KEY style hash chain. The owner makes a random secret `s`, computes `c(i+1) = H(c(i))` for `n` steps with `H(x) = keccak256("parapet-hashlock-v1", chainId, vault, owner, x)` and stores only the anchor `c(n)` on chain, with a length and a threshold. Approving a payment **at or above the threshold** then needs the owner's signature **and** a one time code that is a preimage of the current head; codes are used from the end of the chain backwards. The secret and the codes never leave the owner's device. Only `keccak256` is used, which Shor's algorithm does not break (Grover only halves its strength).

**Exact scope, and nothing bigger:** this protects *large approvals* against an attacker who holds only the owner's ECDSA key, for example after a key leak or, in the future, a quantum attack on ECDSA. It does **not** make the owner key post-quantum, it does **not** protect small payments under the threshold, it does not protect the vault if the attacker also has the codes, and lost codes mean payments above the threshold cannot be approved until the chain is renewed. Parapet does **not** claim to be "quantum proof" or "post-quantum secure". QDay's own documentation places native ML-DSA accounts on the testnet in a later quarter; the hash chain factor could then be swapped for ML-DSA. A real ML-DSA-44 verifier is a gated stretch goal that is dropped silently unless it has a reusable licence, uses no Cancun opcodes, deploys with a known vector within the block gas limit on chain 44005, and agrees with an independent implementation.

### Payee Shield (section 1.5 and 1.9): built, not run on the real chain

A read only pre-payment check for any address, for people and for agents, no contract change. Flags: `lookalike` (same first 4 and last 4 hex digits as a known address, different middle), `zero_value_poison` (a zero value tUSD8 `Transfer` from a **different lookalike** sender to the owner or a known payee), `unknown` (not in the registry or allowlist), `registry_match`. Verdict `safe`, `caution` or `block` with a plain sentence. **Zero value self transfers are deliberately not flagged:** QDay measured 112 of 9,710 tUSD8 transfer events as zero value, all contracts sending zero to themselves, which is harmless. History comes from the explorer log reader with RPC fill.

### Notifications (section 1.7): engine and app built, no real push delivered

One notifier, three optional channels, all off by default: a webhook, email through the Resend API and Web Push with VAPID keys. Events: `approval_needed`, `payment_blocked` (grouped per 10 minutes), `key_expiring` (24 hours before expiry), `vault_low`, `tx_failed`, each sent once per receipt or key, deduplicated and limited to 20 per hour per channel, in plain words from the SDK's sentences. The browser only ever receives the public VAPID key. The notifications screen asks for permission only after a tap. On iOS push works only after "Add to Home Screen". The hosted demo labels everything Simulated.

### Invoice and batch checks (section 1.10)

`POST /api/invoice/check` returns one verdict for an invoice (and pays through the vault if safe, with the invoice id stored in the receipt; the same invoice id twice is blocked as a duplicate). `POST /api/batch/check` takes a CSV of up to 500 lines, checks each line with the Shield and a vault dry run, and returns safe, caution and block lines with totals against the daily budget and cap, **sending nothing**. `POST /api/batch/run` pays only the lines the caller selects from that check, one transaction per line, never one big transaction. A recurring or vesting schedule (an engine scheduler, not a contract feature) comes after.

### MCP server (section 1.8)

`sdk/mcp` will expose `parapet_check_payee`, `parapet_pay`, `parapet_status` and `parapet_receipt` to any MCP capable AI agent over stdio. It uses the SDK only, never holds funds, never prints secrets, and every result says plainly when a payment was blocked and why.

### Sixth red team attack, `stolen_owner_key` (section 1.11)

Plays an attacker who holds only the owner's ECDSA key: it queues a large payment, then calls `approvePayment` and `approvePaymentWithCode` with no code, a wrong code and a replayed code. Expected: every call reverts, nothing moves, and the page says "An attacker with only the owner's signature key cannot approve a large payment." (small payments below the threshold are not protected, and the page says that too). A "Quantum safety" panel on the Rules screen shows lock status, codes left, threshold, what it protects and what it does not.

### Receipt fields, finality tiers and the Node network fix (sections 1.9, 1.11, 1.12)

Every receipt in the engine, the proof feed and the web will carry the order or invoice id and amount in base units with decimals, the chain id and token address, the transaction hash, log index and block number, payer and receiver, when first seen and when finalized, and any refund with its own hash; events are credited once, keyed `txHash:logIndex`, with BigInt everywhere. `settlement` will be `seen`, `confirmed` or `finalized`, and small payments (below the approval threshold) may be treated as done at Confirmed while larger or irreversible ones wait for Finalized. On the owner's machine Node's `fetch` timed out while `curl` and `cast` worked (the usual IPv6 or happy-eyeballs problem); the engine, probe, tester and SDK will set `dns.setDefaultResultOrder('ipv4first')` and a short connection attempt timeout, retry the first request and print a plain hint.

## Security model

**What is protected, from whom.** The asset is the tUSD8 held in the vault. The actors are the owner (trusted with their own funds), the agent key (untrusted; assume it can be stolen or steered), the merchant or invoice sender (untrusted), the engine host (trusted with the agent key only), the registry (trusted for names, but anyone can register an unclaimed name) and the token (trusted to be a normal ERC-20; the organiser may be able to change it).

| Threat | What stops it | Where it is tested | What remains |
|---|---|---|---|
| Agent key stolen | The key holds zero tUSD8; it can only ask the vault to pay, inside the caps, the allowlist and the daily budget, until the owner revokes it | contract suites, red team | Up to one day's budget (up to twice across UTC midnight) to allowlisted, registered payees before revoke |
| Prompt injection moves money to an attacker's address | Allowlist (step 6) and registry match (steps 7, 8) in the contract | red team `prompt_injection`, `web/tests/results/t3-8-redteam.txt` | The agent may be steered to pay an allowlisted payee within the caps |
| Look-alike name | Registry match on the exact hash (step 8); NFKC and lowercase; mixed script detection | `engine/test/payee-check.test.js`, `unit/core.test.mjs`, red team `wrong_payee` | The first registrant of a name wins; the allowlist is the owner's own decision |
| Overspend | Per-payment cap and daily budget (steps 9, 10) | red team `overspend` | Fixed UTC day (see above) |
| Replay or duplicate | Idempotency key consumed on a stored receipt (step 5), receipt id includes chain, vault and owner | red team `replay`, `engine/test/exactly-once.test.js` | A blocked payment's key is deliberately not consumed |
| Re-entrancy | `ReentrancyGuard` on `pay`, `approvePayment`, `withdraw`, `deposit`; effects before interactions | reentrancy mock in `contracts/test/Security.t.sol` | |
| Fee-on-transfer or odd token | `deposit` credits what was received; `SafeERC20` | odd token tests | Built for tUSD8 only |
| Deployer rug | No admin, owner, sweep or upgrade in either contract | deployer power tests | |
| Revoked or expired agent still pays | Steps 2, 3; approval re-checks revoked | contract suites | |
| Approval after the situation changed | `approvePayment` expires after 24 hours and re-checks revoked, allowlist, registry match, budget and balance | `contracts/test/ApprovalHardening.t.sol` | The agent's expiry and the per-payment cap are not re-checked, by design |
| Owner key stolen | Not stopped today | | **Everything the owner can do, an attacker can do.** The queued hash lock protects large approvals only |
| Mined but not paid mistaken for paid | Status and events are the truth; the engine cross checks `getReceipt` | `engine/test/failure-paths.test.js` | Integrators must read the status, not the mined flag |
| Hostile text shown in the owner app | Everything is rendered as plain text | `web/tests/results/t3-6-receipts.txt` | |
| Secrets leaking | Environment names only; keys via encrypted keystore; no key in any response, log or file in the repo | config tests, the lint | The agent key sits in `engine/.env` on the host (testnet, custodial) |

**Key custody.** The owner key lives in the owner's wallet (or a `cast` keystore for deployment) and is never pasted into a chat or a file. The agent key is a testnet key in `engine/.env`, readable only by its user. The queued relayer key holds only gas money. The queued hash lock codes stay on the owner's device. A diagram of who holds which key and the worst case if it leaks is in `docs/ARCHITECTURE.md`.

**What has been checked** (`docs/SECURITY.md`): Foundry tests, fuzz and invariant tests; Slither with default detectors (the controller's run: PayeeRegistry 0 findings, AllowanceVault 3 informational; the builder's own run of 102 detectors: 0 high, 0 medium, 2 low, both the intended `block.timestamp` comparisons); a manual read against the frozen check order; the Cancun opcode scan on every artifact and on constructor code (0 Cancun-only opcodes); an independent audit pass recorded in `contracts/AUDIT_NOTES.md`. **Not covered:** no external audit, no Echidna, no formal verification, no mutation testing, testnet only, not for real funds.

## Run the tests

Each command below was run from a clean copy. The numbers are what it printed; the web counts are the committed results and the contract, engine and SDK counts were last re-run on 4 December 2026 (first run 23 November). The contract count was checked again on 8 December 2026: **320 passed on Foundry 1.7.1 and 318 on Foundry 1.9.0** (the count differs by Foundry version).

```bash
# the owner app: unit tests (88 tests), the document checks, and the browser suites in a real Chromium (597 checks)
cd web/tests && npm install
npx playwright install chromium     # once, downloads a browser
npm test                            # expect: # pass 88, # fail 0, then # fail 0 for the document checks
npm run browser                     # expect: ALL 18 SUITES PASSED (597 checks)

# engine, agent runner and merchant (325 tests)
cd ../../engine && npm ci && npm test      # expect: ℹ pass 325, ℹ fail 0

# sdk (119 tests)
cd ../sdk && npm ci && npm test            # expect: ℹ pass 119, ℹ fail 0

# contracts (counted with Foundry 1.7.1; 1.9.x counts the 3 invariants as one, see contracts/TEST_INDEX.md)
cd .. && bash contracts/install-deps.sh && forge test     # expect on THIS branch: 324 tests passed on Foundry 1.9.0 (main: 318 on 1.9.0, 320 on 1.7.1), 0 failed

# the opcode scan, before any deploy
make -C contracts check-opcodes                            # expect: OK, 0 Cancun opcodes
```

| Group | Tests | What it covers |
|---|---|---|
| Contracts | 320 | Every block reason, approval queue and window, `payBySig`, hash lock, payee keys and attestor, receipt id vectors, deployer powers, odd tokens, fuzz tests, invariants, audit findings |
| Engine, agent, merchant | 325 | State machine paths, exactly once, chaos, failure paths, finality, payee check, red team, config, proof feed, merchant checks, agent runner |
| SDK | 119 | Names against the vectors, keys, ABI parity with the `.sol` files, explain sentences, payment flow on the mock |
| Web unit | 88 | ABI parity with the contracts, the mock against the interface, name vectors, live mode against a fake node, lint, contrast |
| Web document checks | included in `npm test` | Every path the README names exists, the README's numbers equal the committed output, the eight judging headings in order, the demo scripts fit their length |
| Web browser | 597 checks in 18 suites | Layout at 360, 768 and 1100 px, tap targets, no console errors, light and dark, reduced motion, exact wording, hostile text, mock and UI rule agreement, live mode, proof page |
| Integration | 1 command | Real contracts and the real engine on a local Shanghai chain; lost response and restart against a real chain (`integration/README.md`) |

The browser suites check real behaviour, not only that a page loads. Screenshots from the runs are in `web/screens/`.

**Verification status, plainly.** The contract suite, the engine, the SDK and the web unit and browser suites are green. **On the real chain**, the current vault has passed the live integration run (12 of 12 cases), the live hash lock test (12 of 12 steps) and the 187 attempt attack corpus; see the status line at the top. The live owner app checks, a real wallet and the red team page on the real chain are not done.

## Using the real contracts

The contracts are deployed (25 Nov 2026, addresses in `config/addresses.json` and `docs/DEPLOYMENTS.md`). To repeat the deploy or deploy your own copy:

1. The owner deploys with `contracts/DEPLOY.md`, then `python3 contracts/script/update-addresses.py`. That fills `config/addresses.json` and `docs/DEPLOYMENTS.md`.
2. Open the app with the addresses. Replace the values:
   `web/index.html?mode=live&vault=0xVAULT&registry=0xREGISTRY&vaultBlock=DEPLOYBLOCK&registryBlock=DEPLOYBLOCK&engine=http://localhost:8787&merchant=http://localhost:8788`
   Or set them once in `web/config.js`. Always pass the deploy block: the app reads logs from there in chunks of at most 1,000 blocks, and from block 0 that is a very long wait. Without the addresses the app says what is missing and stops.
3. Connect a wallet. The page says first that connecting does not let it move your funds. It only reads your address.

Live mode is built. It reads the vault and registry over HTTPS from the public RPC, sends owner transactions through your wallet as legacy transactions (after a dry run, so a revert is explained in words before your wallet opens), and calls the engine for runs, payee checks and red team. It has only been run against a **fake node and a fake wallet** in the tests, see below.

The chain facts the code relies on (`docs/INTERFACES.md` section 1.3): Shanghai EVM, legacy transactions, HTTPS polling only (the app never opens a WebSocket, a test enforces it), and `eth_getLogs` in chunks of at most 1,000 blocks.

### Live checks for the owner (the part nobody else could run)

Do these on your own machine, with a wallet on chain 44005 that holds some tQDAY and about 2 tUSD8:

1. Open the live URL above. Expect: no "Demo data" label, your address in the header, your vault balance on Home.
2. **Connect**: press Connect wallet. Expect one prompt that only asks for your account. If the network is wrong, press Switch and approve the add network prompt.
3. **Rules**: deposit 1.00 tUSD8 (two wallet prompts), set up an agent key with the default rules (3.00 a day, 1.00 per payment, ask above 0.50), allow one payee.
4. **Live approve**: have the agent make a payment above 0.50 so it appears under Queue, press Approve, confirm in the wallet. Expect the balance to drop and a Paid receipt with an explorer link that opens.
5. **Red team**: press Run all five attacks. For the expired key attack, press "Authorise the test key", confirm, wait for the countdown, then Run. Expect five Blocked with five transaction links and no "Simulated" label.
6. **Live revoke**: press Revoke agent, confirm. Expect the page to show the agent as Revoked, and a payment attempt by the old key to be blocked with "You turned this agent off".

Please write down what you actually saw next to each step. Anything that differs from "Expect" is a bug report.

## Operating it

Run these on your own machine. The build sandboxes cannot reach `https://rpc-test.qday.info`, so every command that touches the chain is the owner's. Never paste a private key into a chat, a file or a shell command: import keys with `cast wallet import <name> --interactive` and refer to them by name.

**1. Tools and chain check.**

```bash
cast wallet import parapet-deployer --interactive        # paste the key at the hidden prompt
export RPC_URL=https://rpc-test.qday.info
export TOKEN_ADDRESS=0x456569838f1d43009A91ebA4263147Afd7233483
export DEPLOYER_ADDRESS=<the address of that key>
bash contracts/install-deps.sh && forge build
make -C contracts check-opcodes          # must print OK before every deploy
cast chain-id --rpc-url $RPC_URL         # expect 44005
```

**2. Deploy** (after a smoke deploy has passed once; `contracts/DEPLOY.md` has every step and the exact output to expect):

```bash
WRITE_DEPLOYMENT_FILE=true forge script contracts/script/Deploy.s.sol \
  --rpc-url $RPC_URL --account parapet-deployer --sender $DEPLOYER_ADDRESS --legacy --broadcast
python3 contracts/script/update-addresses.py        # fills config/addresses.json
python3 contracts/script/write-deployments.py       # regenerates docs/DEPLOYMENTS.md
```

The script refuses the wrong chain or a token address with no code. It writes a file in `contracts/deployments/` named after the chain id (tracked on purpose, no secrets).

**3. Verify the source on the explorer** (this works on Aevum, QDay's starter kit says it does not):

```bash
forge verify-contract <ADDRESS> contracts/src/PayeeRegistry.sol:PayeeRegistry --chain-id 44005 \
  --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ --compiler-version 0.8.26 --watch
# AllowanceVault needs its two constructor arguments:
#   --constructor-args $(cast abi-encode "constructor(address,address)" $TOKEN_ADDRESS <REGISTRY>)
```

**4. Backup proof: the bytecode match.** It builds locally, reads the deployed code with `cast code` and compares byte for byte after masking the vault's nine immutable slots (each must hold the vault's own `token()` or `registry()`) and the metadata tail. Expected last line: `RESULT: MATCH for both contracts`.

```bash
bash contracts/script/verify-bytecode.sh
```

**5. Start the engine** (`engine/README.md` has the full numbered owner steps, including making the agent key with `npm run keygen`, sending it tQDAY, registering the merchant name and starting the merchant first):

```bash
cd engine && npm ci && cp .env.example .env && chmod 600 .env
npm run keygen && npm run check:live && npm run probe
npm run start:merchant     # one terminal
npm start                  # another; the log must say "live mode", not "MOCK MODE"
curl -s localhost:8787/api/health
```

**6. Run the same cases on the real chain, with tiny amounts:**

```bash
bash integration/run.sh --live --preflight-only    # checks everything, sends nothing
bash integration/run.sh --live                      # writes its report next to the tester
```

**7. Measure the chain.** `npm run probe` is read only and needs no key; it measures the `finalized` and `safe` tags, block time, gas, the token and Multicall3, prints a plain text report and writes a JSON file. Keep that file: it is the evidence behind the finality numbers above.

**Troubleshooting.**

| Symptom | Cause and fix |
|---|---|
| Node `fetch` fails with `ETIMEDOUT` while `curl` and `cast` work | IPv6 or happy-eyeballs. Run with `NODE_OPTIONS=--dns-result-order=ipv4first`. The permanent fix is queued (T2.23) |
| Deploy succeeds but calls fail with `invalid opcode` | A Cancun opcode got into the build. Run `make -C contracts check-opcodes` and keep `evm_version = "shanghai"` |
| A fee error on deploy | Use `--legacy`; QDay's tools send type 0 transactions |
| `eth_getLogs` fails or hangs | The RPC caps a range at 1,000 blocks. Pass the deploy block and let the readers page, or use the explorer's log API |
| A transaction is mined but nothing was paid | It was blocked. Read the `PaymentBlocked` event and its reason. A mined transaction is not a payment |
| Engine says `MOCK MODE` | A deployed address, a deploy block or `AGENT_PRIVATE_KEY` is missing. `GET /api/config` shows `defaults.backend` |
| The app says "Not deployed yet" | `config/addresses.json` still has null addresses |

**Order of operations.** Deploy the contracts, verify both on the explorer, run the live integration once, then run the five attacks and a few payments daily so the chain shows continuing activity. Only activity on chain 44005 counts for the hackathon's judging.

## Gas

Only numbers that were measured are listed.

| Action | Gas | How it was measured |
|---|---|---|
| Deploy `PayeeRegistry` | 264,084 | Local anvil, Shanghai, legacy transaction (`acc1-LOG.md`, `contracts/AUDIT_NOTES.md`) |
| Deploy `AllowanceVault` | 1,901,273 | Same run |
| `pay` | about 211k median, up to 288k for the first payment of a UTC day (cold storage) | `forge test --gas-report`, median over the test runs (`contracts/AUDIT_NOTES.md`) |
| `deposit`, `withdraw` | about 85k, 39k | Same |
| `setAgent`, `setPayeeAllowed`, `revokeAgent` | about 95k, 49k, 29k | Same |
| `register` (registry) | about 47k | Same |
| `approvePayment` | about 41k as reported in the test median; the median covers the revert paths too, so measure it on chain | Same, to be remeasured on 44005 |
| Smoke contract deploy and `ping()` on chain 44005 | 148,530 and 67,777 | The owner's run, 22 Nov (`docs/DEPLOYMENTS.md`) |

At 1 gwei these actions cost a fraction of a tQDAY each (the smoke deploy cost 0.000216 tQDAY in total). Local numbers are not testnet numbers; the real per-call gas is recorded after the deploy.

## Not built or not tested

Said plainly, so nobody is surprised:

- **The contracts are deployed to chain 44005 and passed one live integration run** (12 of 12 cases, 25 Nov 2026). Later runs added the hash lock test and the attack corpus, which includes `payBySig`. The owner app, a real wallet, the engine's relayer, the Shield and the red team page have not run against them. The build sandboxes cannot reach `https://rpc-test.qday.info`; the owner's machine can (the smoke deploy and the probe ran from it).
- **Live mode of the owner app has only run against a fake node and a fake wallet** (`web/tests/helpers/fakechain.mjs`). Those speak real JSON-RPC and EIP-1193 through the real ethers library and refuse log ranges above 1,000 blocks, so encoding, decoding, paging, error mapping and the order of wallet calls are tested. They do not prove how the deployed contracts, the real RPC or a real wallet behave. Owner transactions are sent as legacy type 0 and that is untested on a real wallet.
- **The mock** follows `docs/INTERFACES.md` and is tested against the interface files, but a mock is only as faithful as the document.
- **No wallet app has been tried.** The wallet connection is tested against a fake wallet that records every call (it never signs or sends during connect). Real wallets, `nativeCurrency.decimals: 18` for the gas token and the add chain prompt are untested.
- **The explorer log reader has never met the real explorer.** It assumes the Blockscout style `module=logs&action=getLogs` answer and that the explorer allows browser requests (CORS). If either is wrong the page falls back to RPC paging, which is slower on a long chain but correct.
- **The ethers script comes from a CDN.** Its integrity hash was computed from the npm package. The sandbox cannot reach the CDN, so the match with the CDN file is unverified.
- **The language model step has never run.** The Groq call is tested with a fake `fetch`. Without a key the agent uses a fixed rule.
- **Docker: tested in mock mode only.** On 4 Dec 2026 the image built and started under Podman 5.8.2 on Fedora (`podman build -t parapet:local .`, then `podman run -d -p 8787:8787 -p 8788:8788 -e MODE=mock -e MOCK_LLM=1 -e HOST=0.0.0.0 parapet:local`), and `GET http://127.0.0.1:8787/api/health` answered 200 with status ok on a simulated chain; `npm audit` on the image's dependencies reports 0 vulnerabilities. Two things we saw: under rootless Podman, `localhost` can resolve to IPv6 and the connection is reset, so use `127.0.0.1`; and Podman ignores the image's HEALTHCHECK in its default OCI format. Not tested: Docker itself, `docker compose up`, and the live-mode file `deploy/docker-compose.live.yml` (it needs funded keys). The engine also starts with `npm start`.
- **The red team's `expired_key` attack needs an owner step** (authorise the test key, wait for the countdown), and none of the five attacks has run on the live chain.
- **No external audit.** Slither with default detectors only, no Echidna, no formal verification (`docs/SECURITY.md`).
- **Browsers**: only Chromium was tested. No Safari, no Firefox, no real phone, no screen reader. Animations were only checked in headless Chromium.
- **Contrast** was measured on the design tokens, not on every rendered screen.
- **No users.** No usability test with real people yet; the questions are in `docs/TESTER_QUESTIONS.md`.
- **Not for real funds.** Test tokens only, one standard ERC-20 (tUSD8), testnet only.

## Business model and path to mainnet (a plan, not built or validated)

Parapet has no users and no revenue today. What follows is our intention, to be tested with real users.

- **Who it is for.** Small businesses that pay suppliers in stablecoins, and teams that let software agents spend money.
- **What could be charged.** The contracts stay open source (MIT). A hosted service could charge a monthly subscription per business for the engine, approval notifications and receipt exports, with a free tier for one owner and one agent. No price has been tested and the vault takes no fee.
- **How people would find it.** The SDK for agent builders, and accounting or invoicing tools that want a payee name check before a transfer.
- **Before any mainnet use.** An independent human audit of the contracts; a decision on who may register a name (today first come, first served); the owner app run with real wallets on a testnet; real push delivery; and the 48 hour production delay for `PayeeKeys` changes.
- **Order.** Testnet pilot with a few businesses, then audit, then a capped mainnet release.

## Technologies used

Solidity 0.8.26 (Shanghai EVM), Foundry, OpenZeppelin Contracts v5.1.0, Node.js, ethers, noble post-quantum (ML-DSA-65), plain HTML, CSS and JavaScript for the owner app, Docker, Playwright for browser tests, Netlify for static hosting.

Third party code: OpenZeppelin Contracts and forge-std (pinned in `contracts/install-deps.sh`), ethers, noble post-quantum, and the on chain ML-DSA verifier eth-act/ml-dsa-fv (Apache-2.0, `contracts/test/fixtures/pq/LICENSE-ml-dsa-fv`) at an address deployed by another entry, Signatory. We did not write or audit it.

## Roadmap (not built, not claimed)

These are plans, not features. Items with a section number are specified in `docs/INTERFACES.md`.

**Not built:** the gated ML-DSA stretch (section 1.9), the MCP server, invoice and batch checks, the sixth red team attack and the three-state settlement engine (Seen, Confirmed, Finalized).

**Later, only if the chain supports it:**

- **Post-quantum owner and agent keys.** Today both are ordinary secp256k1 keys. QDay's documentation describes native ML-DSA accounts and hybrid keys for agent wallets on a later schedule, and no ML-DSA verifier or precompile exists on the testnet now. A gated attempt at an ML-DSA-44 approval factor is described above; if any gate fails it is dropped.
- **ERC-4337 smart accounts.** On 26 Nov `eth_getCode` showed code at the canonical EntryPoint v0.7 address `0x0000000071727De22E5E9d8BAf0edAc6f37da032` on chain 44005. We have not tested a bundler or a paymaster, and Parapet does not use them. The agent key could later become a session key of a smart account.
- **x402 payments.** A facilitator is listed as coming soon. The merchant in this repository uses its own simple invoice and receipt flow.
- **ERC-8004 identity.** No registry code at the canonical addresses on 18 Nov. On 26 Nov code exists at a different address, `0xF45E7f39Caba1d2055f613970575a7e7069636Be`. We have not read its interface and Parapet does not use it. An adapter is possible if it proves worth it.
- **A rolling daily window**, a `maxPending` rule and per-agent idempotency in the receipt id, all recorded in `contracts/AUDIT_NOTES.md` as options that change the frozen interface.

## Decision log

Decisions are recorded in `docs/INTERFACES.md` section 13 and its numbered blocks. In short, in order:

| When | Decision | Why |
|---|---|---|
| 17 Nov | Interface 1.0 frozen: singleton vault, 12 ordered checks, blocks do not revert, receipt id formula, name normalisation | Three builders work in parallel against one specification |
| 19 Nov | Shanghai EVM target, legacy transactions, HTTPS polling, log ranges of at most 1,000 blocks | QDay's starter kit documents these constraints |
| 19 Nov | Explorer verification assumed broken; a bytecode match script written as the proof | The kit said it did not work |
| 21 Nov | Headline becomes Confirmation of Payee; agent limits are the second half | It is the official track the problem fits best |
| 21 Nov | `payBySig` gasless agent payments and the Payee Shield specified (1.5) | Agent holds no gas and no money; address poisoning is a named threat |
| 22 Nov | Approval hardening on chain; idempotency off chain; fixed UTC day kept and documented; test count settled (1.6) | Audit findings 1 to 3 |
| 22 Nov | Notifications and the footer (1.7) | The owner must be told when something needs approval |
| 22 Nov | Hash lock approvals as a must have, built in the same contract round; MCP server (1.8) | A real second factor that does not depend on ECDSA, with the scope stated honestly |
| 22 Nov | QDay's own guides folded in: receipt fields, zero value rule, refunds, honest post-quantum wording, gated ML-DSA (1.9) | The guide is the judges' own checklist |
| 22 Nov | Invoice and batch checks cover the other two tracks (1.10) | One product, three tracks |
| 22 Nov | Sixth red team attack, Quantum safety panel, Node network fix (1.11) | Show the second factor as an attack that fails |
| 22 Nov | Explorer verification found to work; finality measured at about 95 minutes; three settlement states; time based "final" removed; tUSD8 no longer called an EIP-1967 proxy (1.12) | Measurements on the real chain replaced assumptions |
| 23 Nov | Contract test count re-run: 159 functions, 157 in the Foundry 1.9.0 summary | The 155 and 153 figures predated four audit tests |
| 25 Nov | T1.14 merged: `payBySig` and the approval hardening are in the contract; approval payee errors use `ApprovalBlocked(reason)` (1.15). Tests now 228 functions, 226 in the Foundry 1.9.0 summary | Gasless agents and a safer approval queue, built |
| 25 Nov | Vault and registry deployed to chain 44005 (block 4107944) and source verified with the Blockscout verifier; tUSD8 confirmed as a legacy proxy | First real addresses |
| 25 Nov | Live integration run on chain 44005: 12 PASS, 0 FAIL; the bytecode match needed the chain id and domain separator allowed as immutables | The first evidence from the real chain; payments, refusals, replay, lost response and restart all behaved |
| 26 Nov | Hash lock (T1.15) built in the vault by the controller: large approvals and large withdrawals need a one time code. Withdrawals are gated too, otherwise a stolen owner key could empty the vault. 263 test functions, 261 in the Foundry 1.9.0 summary. Not deployed, needs a review | The one second factor that does not depend on the owner's signature, with its limits stated |

## Frequently asked questions

**Is this a wallet?** No. The owner uses their own wallet. Parapet is a vault the owner funds, plus rules and a payee check.

**Can the agent steal the funds?** The agent can only call `pay`, and `pay` pays only a registered, allowlisted payee within the caps and the daily budget. A stolen agent key can spend up to the daily budget (up to twice across UTC midnight) to payees the owner already allowed, until the owner revokes it. It cannot withdraw, change rules or add payees.

**Can the owner be stolen from?** If the owner's key is stolen, yes: the owner key can do everything the owner can. With the hash lock on (live in the v2 vault), an attacker holding only that key cannot withdraw, add or change an agent, allow a new payee, or approve a large payment without a one time code. Agents keep paying under the rules they already had. A code visible on the network before it is mined can be used once by whoever sees it first. It does not make the key post-quantum.

**Why does a blocked payment succeed as a transaction?** On purpose. A revert leaves nothing to read. A recorded `PaymentBlocked` event with a reason is evidence that the contract refused, and it costs an attacker gas. The cost is that "the transaction was mined" never means "the payment was made"; read the status.

**Why not just use an allowlist?** An allowlist stops a stranger's address. It does not tell the owner that the name on an invoice belongs to the address on it, which is the actual risk in invoice fraud. The registry check adds the name, and both must agree.

**Can someone register a merchant's name first?** Yes, the registry is first come, first served, which is why the owner's allowlist is also required. The name check protects against a *changed* address for a name the owner already trusts; it does not prove a name's real-world identity.

**Is the post-quantum claim real?** The claim is narrow. Ordinary secp256k1 signatures would be broken by a large quantum computer. A one time hash code (`keccak256`) is not broken by Shor's algorithm. Parapet's queued hash lock makes a large approval need both, so a break of the owner's signature alone is not enough to approve a large payment. We do not claim the vault, the keys or the chain are post-quantum secure.

**Why Aevum testnet only?** The hackathon runs there. Test tokens only; nothing here is for real funds.

**What if the RPC goes down mid payment?** The engine retries reads against a second endpoint if one is configured, resends the same signed bytes for a send, looks the key up on chain before ever sending a new transaction, and the contract blocks a second use of a key. Simulated failures are available in the demo and are labelled.

## Glossary

| Term | Meaning |
|---|---|
| Owner | The person or business that funds the vault and sets the rules |
| Agent | A key (an address) the owner authorises with rules; software that asks the vault to pay |
| Vault | `AllowanceVault`, the contract that holds tUSD8 and applies the checks |
| Payee | The address that receives a payment |
| Registry | `PayeeRegistry`, which maps a name hash to one address |
| Name hash | `keccak256` of the normalised payee name |
| Allowlist | The owner's own list of payees one agent may pay |
| Threshold | The amount above which a payment waits for the owner |
| Blocked | The vault refused a payment and emitted `PaymentBlocked`; no tokens moved |
| Pending | The payment is queued for the owner; no tokens moved yet |
| Executed | Tokens moved |
| Receipt id | `keccak256(abi.encode(chainId, vault, owner, idempotencyKey))`, known before sending |
| Idempotency key | A value that makes a retry of one logical payment safe |
| Seen, Confirmed, Finalized | In a block; a number of blocks on top; at or below the chain's `finalized` tag |
| Confirmation of Payee | Checking that the name matches the account before money moves |
| Address poisoning | Planting a look-alike address in someone's history so they copy it later |
| Hash lock | The queued one time code factor for large approvals |
| tUSD8, tQDAY | The testnet stablecoin (6 decimals) and the testnet gas token |
| Shanghai EVM | The EVM version the chain runs; Cancun opcodes fail |
| Legacy transaction | A type 0 transaction, which the chain needs |

## How this README is kept

This README is meant to grow with the work, not to be summarised at the end. The rules:

1. **Every build adds to it.** A merged change that adds or alters behaviour adds its facts here in the same pull request: what it does, how it was tested, what it does not do. The technical reference sections get longer; they are not rewritten shorter.
2. **Numbers come from a run.** A test count or a gas figure is copied from a command's output and carries its date. `npm run docs` in `web/tests` fails if the README's web test counts or the paths it names drift from the repository.
3. **Built, tested, simulated, planned.** A feature is described in "Decided and queued features" until it is merged; it moves to the technical reference with its tests when it is real, and the status table at the top changes in the same edit.
4. **Honest limits stay.** Nothing is deleted from the "Not built or not tested" and "Security model" sections unless the limit is gone; closing one is recorded in the decision log.
5. **House rules.** No em dashes, no en dashes, no emoji, no gradients; the footer line stays last. A lint test enforces the first three.

Last updated 8 December 2026. Earlier note, 23 November 2026 (architecture pack, contract test count re-run, documentation expansion).

## Team

Owner and submitter: Olabanjo Olatunde Jonah (TJS Code), Abuja, Nigeria. The code was written inside the build window in three parallel builder sessions with an AI assistant (Claude): contracts, engine and agent, and the owner app and docs, coordinated by a fourth session that owns the specification and reviews every change. Each builder logged its own work and test output in `acc1-LOG.md`, `acc2-LOG.md` and `acc3-LOG.md`. Every pull request lists what was run and what was not tested.

## Documents

- `docs/INTERFACES.md`: the specification everything is built against, with the decision blocks 1.2 to 1.12.
- `docs/ARCHITECTURE.md`: twenty diagrams (context, containers, data flow, sequences, states, classes, storage, deployment, key custody); rendered files in `docs/diagrams/`.
- `docs/DESIGN.md`: how the app looks and why.
- `docs/SECURITY.md`: what has and has not been checked. `contracts/AUDIT_NOTES.md`: the contract self-audit and its findings.
- `docs/DEPLOYMENTS.md`: addresses, deploy transactions, the smoke deploy record and the bytecode match check (generated after the deploy).
- `docs/QDAY_FEEDBACK.md`: what we measured on Aevum, for QDay and the next team.
- `docs/TASKS.md`: the task board with every queued item.
- `docs/DEMO_SCRIPT.md`, `docs/DEMO_SUBMISSION_CHECKLIST.md`, `docs/TESTER_QUESTIONS.md`.
- `contracts/README.md`, `contracts/DEPLOY.md`, `contracts/TEST_INDEX.md`: the contracts, the owner's deploy commands, every contract test by name.
- `engine/README.md`, `engine/API.md`, `engine/STATE_MACHINE.md`, `agent/README.md`, `sdk/README.md`, `integration/README.md`, `proof/README.md`.
- `acc1-LOG.md`, `acc2-LOG.md`, `acc3-LOG.md`: each builder's log with the real test output.

MIT licence, see `LICENSE`.

Made by TJS Code
