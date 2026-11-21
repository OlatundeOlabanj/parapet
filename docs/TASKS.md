# Parapet task board

Owner of this file: controller. Builders do their tasks in order. One pull request per task. Read `docs/INTERFACES.md`, both `.sol` files and `docs/test-vectors.json` first. They are frozen.

Dates are Lagos time. Today is 18 Nov. Feature freeze is Thu 3 Dec. Submission target is Thu 10 Dec.

## Rules for every task

- Branch: your own branch only (`acc1-contracts`, `acc2-engine`, `acc3-frontend`). Branch per task is fine, named `acc1/t1-registry` and so on. Never push to `main`.
- Open a pull request into `main` titled `[T1.2] short title`. In the description write: what changed, what you ran, the real output, what is NOT tested.
- Done means the acceptance line is true and the tests you list pass. Say so only if you ran them.
- Stuck or out of room? Commit what you have, push it, and write the 5 line report: done, broken, next, blocked, files touched.
- Extra features beyond Tier 1 go on a branch named `tier2/...` and are never merged until the controller says so.
- Test money is scarce: the Discord faucet gives 5 tUSD8 once per person (organiser statement, 16 Nov). Every live demo, red team and test amount must be small (for example 0.10 to 1.00 tUSD8, daily budget 3, per-payment cap 1, approval threshold 0.50). Blocked attacks cost nothing, so use them for the red team. Never write a default amount above 1 tUSD8 in the live config.

## Account 1: contracts (folder `contracts/`)

| Id | Task | Acceptance |
| --- | --- | --- |
| T1.1 | Foundry project, `foundry.toml` with `solc = "0.8.26"` and `evm_version = "shanghai"` (official Aevum target, see INTERFACES 1.3), OpenZeppelin installed, CI-free local `forge build` | `forge build` passes with the two interface files |
| T1.2 | `PayeeRegistry` implementing `IPayeeRegistry` | Tests: register, NameTaken, transferName, NotNameOwner, check returns NoRecord, Match, Mismatch |
| T1.3 | `AllowanceVault` implementing `IAllowanceVault`: deposit, withdraw, setAgent, updateRules, revokeAgent, setPayeeAllowed, previewPay | Tests for InvalidRules cases, permanent revoke, withdraw limit |
| T1.4 | `pay()` with the exact check order in INTERFACES.md section 3.3, `PaymentBlocked` event, receipts, budget by UTC day | One test per block reason (10), UnknownAgent revert, daily reset on a new UTC day using `vm.warp`, receiptId equals the vector in `test-vectors.json` |
| T1.5 | Approval queue: `approvePayment`, `rejectPayment`, `ApprovalBlocked` | Tests: approve, reject, approve after revoke fails, approve over budget fails, approve with low balance fails |
| T1.6 | Security tests | Reentrancy attempt with a malicious token mock; no function lets the deployer take owner funds |
| T1.7 | Switch `foundry.toml` to shanghai and rerun all tests. Add `make check-opcodes` or a script step that runs `node tools/check-opcodes.mjs contracts/out`. Deploy script reading addresses from env names only; testnet smoke test deploy of a trivial contract first (the owner runs it, commands must use `--legacy` and the keystore `cast wallet import`) | Tests pass on shanghai, opcode scan reports 0, the smoke contract deploys on chain 44005 |
| T1.8 | Deploy both contracts (owner runs the command), write addresses and deploy blocks into `config/addresses.json` by pull request | Addresses open on the explorer |
| T1.9 | QDay says explorer verification does not work yet. Try `forge verify-contract` once and report the exact output. Then write `docs/DEPLOYMENTS.md`: both addresses, explorer links, deploy transaction hashes, the exact commit SHA, and a bytecode match proof script `contracts/script/verify-bytecode.sh` that compares `cast code <address>` with `forge inspect <Contract> deployedBytecode` (the metadata hash tail may differ, say how it is handled) | A stranger can run the script and see MATCH for both contracts |
| T1.10 | Reuse kit: `contracts/README.md` gets an "Integrate Parapet in 10 minutes" section (deploy, set an agent, call pay, read receipts, error and event table), plus an `examples/` Foundry script that does it end to end. The vault must stay usable by any app, not only ours | A stranger can follow it against the mock token locally |
| T1.11 | Integration tester (new folder `integration/`, owned by Account 1, read-only use of everyone else's code): one command starts anvil on the shanghai hardfork, deploys the real contracts plus a 6 decimal mock token that behaves like tUSD8, then runs the real engine and merchant against them. Cases: normal payment, over budget, wrong payee, lookalike payee, expired key, revoked key, replay, approval over threshold, lost response (exactly once), restart mid payment. Print a table of PASS or FAIL. Anything that fails goes into `NEEDS_CONTROLLER.md` with the exact output and the owner (Account 2 or 3). Do not edit other accounts' folders | `bash integration/run.sh` ends with all rows PASS, or each FAIL has an owner and the output |
| T1.12 | Live mode for the integration tester: `bash integration/run.sh --live` runs the same cases against chain 44005 using the owner keys from environment names (keystore for the owner, `.env` for the agent), with tiny amounts only (total under 1 tUSD8 per run, printed up front, and a refusal to run if the owner balance is below that). Cases that need chain clock control (C05) use a real 60 second expiry. Prints the same PASS or FAIL table and writes `integration/last-live-run.md` with the explorer links. Never prints keys | The owner can run one command daily and paste the table to the controller |

## Account 2: engine, agent, merchant (folders `engine/`, `agent/`, `merchant/`)

| Id | Task | Acceptance |
| --- | --- | --- |
| T2.1 | Node 22 project with ethers v6. `normalizeName` and `nameHash` functions | A test reproduces all five name vectors in `test-vectors.json` exactly |
| T2.2 | Key helpers: idempotency key, receiptId, reasonHash | A test reproduces the vector values exactly |
| T2.3 | Transaction engine on a mock RPC: nonce manager, state machine from INTERFACES.md 8.4, same-nonce gas replacement at least 12 percent higher. Default `TX_TYPE=legacy` (type 0) with `eip1559` as an option. "seen" and "final" states, final by the `finalized` block tag when supported, else N confirmations from config | Tests: stuck transaction replaced; two payments never share a nonce |
| T2.4 | Exactly-once logic: look up the receipt by `receiptIdFor` before any new transaction | Test: simulated lost response leads to one payment, not two |
| T2.5 | Chaos switch (`drop_after_broadcast`, `timeout_before_broadcast`) | Every response carries `simulated: true` |
| T2.6 | Merchant 402 API per INTERFACES.md section 7 including the redeemed set and the hostile merchant | Tests for all seven error codes |
| T2.7 | Payee check endpoint with match, close and none verdicts and the lookalike flag | The `acme data limited` and Cyrillic vectors give `close` and `lookalike: true` |
| T2.8 | Engine HTTP API per section 8 | Each endpoint has a test with the example shape from the doc |
| T2.9 | Agent runner. Language model key only from env `GROQ_API_KEY`. Injection guard is a filter only and the code says the contract is the real guard | Runs end to end against a mock vault |
| T2.10 | Red team endpoint for the five attacks | `passed` is true only with a real transaction hash |
| T2.11 | Point everything at the deployed testnet addresses | A live run produces a receipt on the explorer (owner runs it) |
| T2.12 | Reusable SDK in `sdk/`: small ESM package `parapet-sdk` (ethers v6) with `normalizeName`, `nameHash`, `buildPayment`, `previewPay`, `pay`, `waitForReceipt`, `explainBlock` (the ten plain messages), typed JSDoc, `sdk/README.md` with install and 5 minute quickstart, tests | `npm test` passes; the quickstart runs against the mock; the engine imports the SDK helpers instead of duplicating them |
| T2.13 | Live deployment: `Dockerfile` and `docker-compose.yml` for engine plus merchant (env names only, `.env.example` fake values), `deploy/DEPLOY.md` with owner commands for a free host, `GET /api/health` used as the health check | `docker compose up` runs the mock stack from a clean clone (report real output) |
| T2.14 | Proof feed (all log reads paged in chunks of at most 1,000 blocks, HTTPS polling, no WebSocket): `GET /api/proof` returns the latest result of each of the five red team attacks and the last 20 receipts (executed and blocked) with transaction hashes and explorer links, read from chain events so it survives engine restarts. Also `proof/redteam-latest.json` written after every red team run | A judge can read the proof with no wallet and no login |
| T2.15 | Chain probe script `engine/scripts/probe-chain.mjs` (read only, sends nothing, no key needed): prints chainId, latest block, whether the `finalized` and `safe` tags exist and how far behind latest they are, gas price and base fee, whether `eth_feeHistory` and `eth_maxPriorityFeePerGas` answer, the tUSD8 name, symbol, decimals and total supply, `eth_getCode` length at the tUSD8 address, and Multicall3 presence. Output as plain text the owner can paste back | The owner runs it once and the controller can settle the finalized-tag question |

## Account 3: frontend and docs (folders `web/`, `README.md`, `docs/diagrams/`)

Full visual spec: `docs/DESIGN.md` (it wins over this line). Design rules (all must hold): one accent colour `#FFB020`, ink `#12161C`, stone `#EDEAE3`. No gradients, glow, emoji or decorative blur. Inline SVG icons from one set. Cards only for items you can act on. Every status is a word first and a colour second. Footer text: Made by TJS Code. Phone first.

| Id | Task | Acceptance |
| --- | --- | --- |
| T3.0 | Read `docs/DESIGN.md` and open `docs/design/sentry-reference.html`. Put the sentry in the shared template | Sentry shows all 5 states from a `data-state` attribute |
| T3.1 | Static shell, design tokens in CSS variables, light and dark themes, no framework, ethers v6 from a pinned CDN version | Opens from `file://` or a static server with no console errors |
| T3.2 | Mock data layer that follows INTERFACES.md exactly | Every screen works against the mock |
| T3.3 | Home screen: balance, today's spend against budget, agent state, anything waiting | Works at 360 px width with no sideways scroll |
| T3.4 | Wallet connect, network check, add chain 44005 | The words "connecting does not let this app move your funds" are on screen |
| T3.5 | Approval queue with approve, reject and a large revoke button | Confirmation text states the effect in tUSD8 |
| T3.6 | Receipts list with executed and blocked items, explorer links, the ten plain messages from section 9 | All ten messages appear in a test page |
| T3.7 | Agent setup screen with rules in plain sentences | Rules validate the same way as the contract |
| T3.8 | Red team page for five attacks with live status and explorer links | Labels anything simulated |
| T3.9 | README a stranger can run, architecture diagram, "not tested" list, gas table with measured numbers only | A person who has never seen the project follows the README |
| T3.10 | Switch from mock to the live contracts and engine | A live approve and a live revoke work (owner runs it) |
| T3.11 | README as a rubric answer sheet: one heading per judging criterion in this order: Innovation and originality, Technical quality and platform integration, Safety trust and controls, Real-world utility and market potential, UX and presentation, Demo, Documentation, Ecosystem contribution. Under each: the claim, then the proof (test counts, explorer links, addresses, screenshots). Also a table "What is live / mocked / not integrated" and the roadmap (post-quantum path, ERC-4337, x402) marked as roadmap | Every claim has a link or a command that proves it |
| T3.12 | Two demo scripts in `docs/DEMO_SCRIPT.md`: a 3 minute cut and a 5 minute cut, each ending with the red team page blocking all five attacks on the live chain. Plus `docs/SUBMISSION_CHECKLIST.md`: repo public and opens logged out, no secrets in history, verified source, addresses, live link, video link, team listed | Checklist is complete and every item is testable |
| T3.13 | Proof page `web/proof.html` (reads logs in chunks of at most 1,000 blocks over HTTPS, no WebSocket): read-only, no wallet needed, opens straight from the repo URL. Shows the deployed addresses, the five attacks with their blocked transaction links, the last receipts, and a "Verify a receipt" box (paste a receipt id or key, see the on-chain record). Linked from the README top line | A stranger with no wallet can verify a blocked attack in under 60 seconds |
| T3.14 | Guided tour `web/tour.html`: five steps a first-time tester can finish in 5 minutes on a phone (see the rules, watch one allowed payment, watch one blocked payment, try the payee check, read the proof page), ending with a 5 question feedback link read from `web/config.js` (`feedbackUrl`, owner fills it). Question text lives in `docs/TESTER_QUESTIONS.md` | Tour works on the mock and live; no wallet needed to finish it |
| T3.15 | Hosted demo and graceful degrade: the static `web/` runs from a free static host (owner drags the folder to Netlify Drop or uses GitHub Pages, no environment variables, no secrets). When the engine is unreachable the app switches to a clearly labelled read-only mode that still shows balances, rules, receipts and the proof page straight from the chain over HTTPS. A "Demo data" label stays visible whenever mock data is on | The deployed page loads logged out on a phone and shows live chain data with the engine switched off |

## Edge backlog (added 21 Nov, from Discord and X research; open to more, the plan is never locked)

| ID | Task | Done when |
|---|---|---|
| T2.16 | RPC retry on connection reset (rpc-test resets sometimes, a retry works): bounded retries with backoff in the engine and sdk, tested with a fake that resets. Plus an explorer first log reader: `https://explorer-test.qday.info/api?module=logs&action=getLogs&fromBlock=N&toBlock=latest&address=A` (no block range cap, pages of 1,000), then fill the newest blocks over RPC because the explorer can lag a few blocks. Fall back to RPC chunks if the explorer is down | Tests for reset, explorer lag and explorer down |
| T2.17 | Optional alert webhook: when a payment is blocked or pending, the engine posts a short plain message to a URL from an environment name (works with a Telegram or Discord webhook). Off by default, never logs the URL | Test with a local receiver |
| T3.16 | Worst case line: on Rules and in the README show "If this agent key is stolen, the most it can move today is X tUSD8, only to approved payees, and you can revoke it in one tap" computed from the live rules. Add `docs/KEY_COMPROMISE.md` (blast radius reasoning, honest: owner key compromise is not covered). No post-quantum claim | Number matches the contract rules in a test |
| T3.17 | Use the explorer log reader from T2.16 in `web/js/live.js` and the proof page. README headline uses "Confirmation of Payee" (the organisers' own term for the name to address check) | Proof page loads full history in a few calls |
| T1.13 | After the smoke deploy: try explorer verification with `forge verify-contract --chain-id 44005 --verifier blockscout --verifier-url https://explorer-test.qday.info/api/ --compiler-version 0.8.26 --watch` (another team reports it works, the kit says it does not). Report the exact output either way | Result recorded in docs/QDAY_FEEDBACK.md |

| T1.14 | `payBySig` gasless agent payment exactly as INTERFACES.md section 1.5. Shared internal function, `pay()` unchanged, all 153 existing tests still pass. New tests: valid signature by relayer, wrong signer, unknown agent, expired deadline, high-s signature, wrong chainId or vault in the domain, tampered field by the relayer (each field), replay of an executed intent, blocked intent re-submitted after the rule is fixed, revoked and expired agent, reentrancy through the token, fuzz on amounts and deadlines. Update the ABI files and `docs/SECURITY.md`. Slither and the opcode scan must pass. Do not deploy | Tests pass, Slither clean or explained, ABI published for Accounts 2 and 3 |
| T2.18 | Relayer: `relayer/` service or `POST /api/relay/pay` on the engine (private, same rules as section 1.5). SDK `signPaymentIntent`, agent runner `--gasless` flag, relayer refuses any target other than the configured vault, `eth_call` dry run, hourly send limit, key from `RELAYER_KEY` name, no key in logs. Works against the fake chain in tests. Depends on T1.14 | Agent with zero tQDAY pays through the relayer in the integration test |
| T2.19 | Payee Shield engine and SDK: `shieldCheck(address, context)` pure functions per section 1.5, `GET /api/shield/check?address=` on the engine, history from the T2.16 log reader. Fixtures include a real looking poison pair, a zero value transfer, a registry match and an unknown address. Plain sentences in the same style as `sdk/src/explain.js` | Fixture tests pass; ten plain messages file updated |
| T3.18 | Shield screen in the web app (paste or pick an address, see the verdict, the two addresses stacked with the differing digits marked, the sentence), a Shield step in the guided tour, and the new README and home headline from section 1.5. Gasless toggle in the Home demo ("Agent holds 0 tQDAY, the relayer paid the gas") labelled Simulated until live. Depends on T2.19 and T1.14 for live mode | Works on mock; live mode reads the engine API when present |
