# Account 3 log (frontend and docs)

Branches: one per task, `acc3/t3-N`, each stacked on the one before it. Pull requests are titled `[T3.N] ...`.
Real test output for each task is committed under `web/tests/results/`.

## Environment facts (first session)

- `eth_chainId` against https://rpc-test.qday.info from this sandbox: not reachable (curl returned no HTTP status). Live checks must be run on the owner's machine. Exact commands are in README.md (section "Live checks") once T3.9 lands.
- cdnjs and jsDelivr are not reachable from this sandbox either. The pinned ethers script is checked in the browser tests by serving the same file from the npm package (ethers 6.13.4).
- GitHub clone worked on the second attempt (the first token had no Contents permission).
- Headless Chromium (Playwright 1.63.0) is available, so screenshots and browser tests are real.

## T3.0 Sentry template (done)

- `web/css/sentry.css`: extracted from `docs/design/sentry-reference.html` with awk, not retyped. Only two size classes added (`sm` 48 px, `md` 96 px).
- `web/js/sentry.js`: shared template. `Sentry.markup(state, size)` returns the SVG, `Sentry.set(svg, state)` changes only `data-state` and the aria label.
- `web/css/tokens.css`: tokens from DESIGN.md section 2 for light and dark, plus a manual `data-theme` override. One extra neutral `--muted` for secondary text, to be contrast checked in T3.1.
- `web/sentry.html`: preview page. Its state buttons exist only for the preview.
- Test: `node web/tests/browser/sentry.mjs` checks 5 states, computed animation names, reduced motion final pose, console errors. Result: 47 PASS, 0 FAIL (`web/tests/results/t3-0-sentry.txt`).
- Lint: `npm test` in `web/tests` checks for em dashes, en dashes, spaced double hyphens and emoji in every file this account owns.
- Not tested: Safari and Firefox rendering. Animations only checked in headless Chromium, as DESIGN.md section 9 already says.

## T3.1 Static shell (done)

- `web/index.html`: skip link, header (brand, "Demo data" pill in mock mode, wallet chip, theme toggle), five-item nav (bottom bar under 768 px, top row from 768 px), main, footer "Made by TJS Code".
- `web/css/app.css`: tokens only, no gradients, no shadows, radius 12, 44 px targets, amber focus ring, reduced motion, 520 px column and 960 px at 1100 px.
- `web/js/config.js`: the one config file (mode, engine URL, chain, addresses). `?mode=live&vault=0x...&registry=0x...&engine=...` also works.
- `web/js/ui.js`: one inline SVG icon set, `esc()`, toasts, confirmation sheet. `web/js/app.js`: hash router, theme toggle kept in memory only, nav state.
- ethers 6.13.4 from jsDelivr with an SRI hash. The hash was computed from the npm tarball file. Not verified against the live CDN (not reachable from this sandbox), see "not tested".
- Test: `node web/tests/browser/shell.mjs`: 50 checks, all pass (file:// and static server, 360/768/1100 px). Output in `web/tests/results/t3-1-shell.txt`.
- Contrast: `node --test web/tests/unit/contrast.test.mjs`, output in `web/tests/results/t3-1-contrast.txt`. Two findings reported in NEEDS_CONTROLLER.md.
- Not tested: the real CDN download and SRI match, Safari and Firefox, screen reader behaviour.

## T3.2 Mock data layer (done)

- `web/js/core.js`: pure helpers (own keccak256, receipt id, idempotency key, reason hash, name normalisation and hash, close and lookalike detection, character diff, amounts, rules validation that mirrors the contract, the ten plain messages, EIP-55 checksum).
- `web/js/mock.js`: fake vault, registry and engine. 12 checks in the frozen order, blocked payments emit `PaymentBlocked` and do not consume the key, approval re-checks revoked, budget and balance, run steps and result as in INTERFACES 8.2, payment states 8.4, payee check 8.5, chaos 8.6 (every simulated step carries `simulated: true`), five red team attacks 8.7 (mock results are labelled `simulated: true`, because no real chain is involved).
- `web/js/api.js`: single door, mode comes from `config.js`. T3.10 adds the live backend behind the same methods.
- Tests: `npm test` in `web/tests`. They read the enums, struct fields and event fields out of `IAllowanceVault.sol` and `IPayeeRegistry.sol` and compare them with what the mock emits. Output in `web/tests/results/t3-2-unit.txt`.
- Decisions to confirm (also in NEEDS_CONTROLLER.md): expiry is treated as blocked when `now > expiry`; `setAgent` on an existing live agent just replaces its rules in the mock; a name registered to a different address gives verdict `none` with `onChainStatus: Mismatch`; shapes of `/api/health` and `/api/config` are not frozen, so the mock uses an assumed shape.
- Not tested: nothing here touches a real chain or engine.

## Controller decisions 1.2 adopted (new tasks T1.10, T2.12, T2.13, T2.14, T3.11 to T3.14 noted)

- `docs/TASKS.md` on main now lists new tasks. Mine: T3.11 and T3.12 (named in the message), and T3.13 and T3.14 (in the file). I do them after T3.10.
- DESIGN v1.2: `--ok` light is #2A7253 (4.81:1 measured). Focus ring now has a 1 px ink outer edge in light theme (done with a box-shadow ring plus an outline, ink edge 15.10:1). Both status words (Paid, Blocked) use their colour, both 4.5:1 or better in both themes.
- INTERFACES 1.2: mock follows the clarified shapes (`blocked_preview` run result with `receiptId: null`, catalog amounts as decimal strings).
- Small test money rule: mock and every default are now small (daily 3, per payment 1, approval threshold 0.50, vault 5.00 deposit, wallet 2.00). No default amount above 1 tUSD8.

## T3.3 Home screen (done)

- `web/js/store.js`: shared state, receipt rows built from vault events, run polling that keeps going when you change screen, Sentry state owner. The Sentry never replays Paid on page load, it changes only on a real event in the session (run result, approval, rejection, revoke).
- `web/js/views/home.js`: balance with count-up, spent today bar, agent status in words, rules as one sentence, waiting count, run panel (task, hostile merchant, simulated network problem), step list, five-dot payment timeline, recent activity.
- Fixes found by the tests: small links under 44 px, no h1 on Home.
- Test: `node web/tests/browser/home.mjs`: 42 checks, all pass. Output in `web/tests/results/t3-3-home.txt`. Screenshots `web/screens/home-*`.
- Not tested: live mode (T3.10), screen readers, Safari and Firefox.

## T3.4 Wallet connect (done)

- `web/js/wallet.js`: plain EIP-1193. Restores an already authorised wallet with `eth_accounts` (no prompt), connects with `eth_requestAccounts`, reads gas balance, switches to chain 44005 and adds it first when the wallet answers 4902. Reacts to `accountsChanged` and `chainChanged`. Never asks the wallet to sign or send anything.
- `web/js/views/connect.js`: "Connecting does not let this app move your funds" is the first thing before the button. Status in words (Connected, Wrong network). Plain messages for a closed request and a busy wallet.
- Header fix found by the test: at 360 px the header overflowed sideways once a wallet address showed. The brand word now hides under 480 px (the logo link keeps its aria-label).
- Test: `node web/tests/browser/connect.mjs` with a fake EIP-1193 wallet: 24 checks, all pass (`web/tests/results/t3-4-connect.txt`).
- Assumption: `nativeCurrency.decimals` is 18 for tQDAY. INTERFACES.md does not say. Not tested against a real wallet app.
- Not tested: MetaMask, Rabby, mobile wallet browsers, hardware wallets.

## T3.5 Approval queue (done)

- `web/js/views/queue.js`: pending payments as cards (the only place cards are used for items you can act on), Approve and Reject, a 56 px Revoke button, empty state with the sentry.
- `web/js/store.js` owner actions: `approve`, `reject`, `revoke`. Each opens a confirmation sheet that states the effect in tUSD8 first (balance before and after, effect on today's budget, "cannot be undone"), puts the safe button first and focuses it, closes on Escape, and has no sentry in it. The Sentry moves only after the real result (approved, rejected, revoked). A contract refusal (revoked, budget, balance) shows the plain section 9 message and leaves the payment waiting.
- Revoke is also on Home, so it is always reachable.
- Fixes found by the tests: long payee addresses caused sideways scroll at 360 px (new `addr` class).
- Test: `node web/tests/browser/queue.mjs`: 25 checks, all pass (`web/tests/results/t3-5-queue.txt`). Earlier suites re-run, all pass.
- Not tested: live approve and revoke (T3.10, owner runs it), real wallet prompts.

## T3.6 Receipts (done)

- `web/js/views/receipts.js`: every payment and blocked attempt, filters with counts (All, Paid, Blocked, Waiting, Rejected), rows with the plain section 9 message for blocked ones, expandable detail (why it was blocked with the code name, the agent's reason marked "not checked on chain", full payee address, receipt id or payment key, reason hash, transaction, sentry small 48 px), 20 at a time with "Show more".
- Explorer links: in live mode every transaction is a link to `https://explorer-test.qday.info/tx/<hash>` (new tab, `rel=noopener`). In mock mode the hashes are fake, so they are shown as text labelled "demo hash, no real page".
- `web/messages.html`: static test page showing all ten messages as receipt rows.
- Mock got `submitPayment` (mirrors `POST /api/payments`) so tests can produce every block reason.
- Test: `node web/tests/browser/receipts.mjs`: 22 checks, all pass (`web/tests/results/t3-6-receipts.txt`). It compares `messages.html` and the Receipts screen against the ten sentences parsed out of INTERFACES.md, produces all ten block reasons through the mock, and tries a hostile payee name and reason as text (no script runs).
- Not tested: live explorer pages (hashes are real only in live mode), screen readers.

## INTERFACES 1.3 adopted (first commit of the T3.7 branch)

- Log reads: `Core.pagedLogs` pages `eth_getLogs` in chunks of at most 1,000 blocks (inclusive ranges, no gap, no overlap, error not swallowed). The live layer (T3.10) and the proof page (T3.13) will use it. Unit-tested at 1,000 and 1,001 blocks, empty and single-block ranges, clamping of larger chunks.
- No WebSocket: a lint test fails if `WebSocket`, `ws://`, `wss://` or `eth_subscribe` appears anywhere under `web/` (tests excluded). The app uses HTTPS polling only.
- "Seen" and "final": the payment timeline now reads Created, Signed, Sent, Seen, Final, with one plain line under it. The mock reports a `finality` field like the engine (`seen` then `final`). The README must say which rule the engine uses for final and that QDay has not confirmed what its `finalized` tag means.
- Config moved to `web/config.js` (TASKS T3.14 names that path) with an empty `feedbackUrl` for the owner to fill.
- Shanghai, legacy transactions and the opcode scan are contract and engine matters (Builders 1 and 2). Nothing in `web/` sends a transaction type itself: wallet prompts are made by the wallet.

## T3.7 Agent setup, funds, allowlist, payee check (done)

- `web/js/views/rules.js`: vault funds (deposit asks the wallet twice when an allowance is needed, withdraw), the rules as inline sentences ("Spend up to [3.00] tUSD8 a day, [1.00] per payment. Ask me first above [0.50] tUSD8."), a "do not ask me" box, a time limit, a plain-words restatement, live validation that mirrors the contract, confirmation sheets with the effect, the payee allowlist, and a new-key form for a revoked agent. Defaults are small (3.00, 1.00, 0.50).
- `web/js/views/payee.js` (DESIGN screen 5): Match, Close or No match. A lookalike stacks the two names with the differing characters marked by highlight, underline and bold (not colour alone) and names the alphabet and code point of each.
- Test `node web/tests/browser/rules.mjs`: 45 checks, all pass. It includes five rule sets run through both the UI check and the mock vault, which must agree every time, and a check that removing a payee makes the vault block it (`PayeeNotAllowed`).
- Test `node web/tests/browser/payee.mjs`: 20 checks, all pass, using the frozen name vectors.
- Not tested: live vault calls (T3.10), screen readers.

## T3.8 Red team page (done)

- `web/js/views/redteam.js` and store support: five attack cards (prompt injection, overspend, wrong payee, expired key, replay), "Run all five" and "Run this attack", live status (Not run yet, Running, Blocked with Test passed), the plain section 9 message, expected reason next to the reason the contract gave, a transaction hash, a tally and a progress bar, a banner when all five are blocked. A small sentry per card (idle, watching, blocked) that moves only with the run.
- Honest about outcomes: an attack that goes through shows "Test failed" and says the rules did not stop it; a block for the wrong reason is not a pass; an engine error is shown on that card and the other attacks still run.
- Honest about cost: "A blocked attack moves no tUSD8. The agent pays a little gas for the transaction that records the refusal." The replay card says it pays a very small amount once. The expired key card says it takes about a minute on the real chain.
- Simulated is always labelled: mock results are `simulated: true`, shown as a header pill and a line on each card ("This is demo data. Nothing was sent to a chain.").
- Explorer links: real links in live mode, labelled demo hashes in mock mode.
- Test: `node web/tests/browser/redteam.mjs`: 24 checks, all pass (`web/tests/results/t3-8-redteam.txt`).
- Not tested: the five attacks on the live chain (T3.10, owner runs it), engine error shapes beyond a thrown message.

## T3.8 and T3.9 notes

- Merged `origin/main` into `acc3/t3-9` so the README matches the real tree (contracts, engine, agent, merchant, security docs). Merge was clean.
- T3.9: `README.md` (what it is, a one minute no install tour, the ten plain messages, architecture, how to run each test suite with the numbers printed, live setup, gas table, a long "Not built or not tested" list), `docs/diagrams/architecture.svg` (hand drawn, numbered arrows with a legend, own background so it reads on light and dark pages), `web/tests/browser/all.mjs` (`npm run browser` runs all nine suites).
- Followed the README in a clean clone: server answers, web unit tests 27 of 27, browser suites 299 checks, engine, agent and merchant 151 of 151 (`web/tests/results/t3-9-clean-clone.txt`).
- Gas: only Account 1's local anvil deployment numbers are listed (264,084 and 1,901,273). Per call gas is marked not measured yet. I could not run `forge test --gas-report` here (no Foundry).
- Not run by me: `forge test` (155 tests reported by Account 1).
- Still open for the README: T3.11 restructures it as a rubric answer sheet, T3.13 adds the proof page link on the top line, T3.10 changes the "live mode not built" lines.

## T3.10 Live mode (done, tested only against a fake chain)

- `web/js/abi.js`: browser ABI for the vault, registry and the three ERC-20 calls used. `unit/abi.test.mjs` parses both `.sol` files and checks every selector, event topic, error and indexed field, and that the browser ABI has nothing extra.
- `web/js/live.js`: the same methods as the mock, backed by ethers. Reads over HTTPS (`JsonRpcProvider`, static network, no batching). Logs paged through `Core.pagedLogs` (at most 1,000 blocks), incremental refresh, block times cached. Owner transactions: `eth_call` dry run first (a revert becomes a plain code before the wallet opens), then a legacy type 0 transaction. Errors mapped: closed request, wrong network, wrong account, no wallet, `ApprovalBlocked` with its reason, `InvalidRules`, and so on. Engine calls use the exact paths and bodies in `engine/API.md`; a missing engine gives a plain message and the UI falls back to the reason hash.
- Red team in live mode: the engine reports `needsOwnerAction` for the expired key attack, so the page asks the owner to authorise the engine's test key for 60 seconds through the wallet, shows a countdown, and only then enables the attack. Run all skips an attack that still needs the step and says so.
- `config.js` takes `rpc`, `vault`, `registry`, `vaultBlock`, `registryBlock`, `engine`, `merchant` from the page address.
- Bugs found by the live browser test and fixed: the wallet is restored after the first load, so Home stayed on "Connect your wallet" and never asked for the task list. Live mode now reloads when the connected account changes.
- Tests: `unit/abi.test.mjs` (2), `unit/live.test.mjs` (8, real ethers against a fake JSON-RPC node and wallet in `tests/helpers/fakechain.mjs`, including a node that rejects log ranges over 1,000 blocks), `browser/live.mjs` (30 checks: live Home, receipts with real explorer links, live approve and live revoke through the wallet bridge as legacy type 0 after a dry run, wrong network, closed request, revoked agent, missing addresses, engine down, red team owner step). Whole suite: 37 unit tests, 10 browser suites with 329 checks.
- NOT tested: the real RPC (blocked here), the deployed contracts, a real wallet app, type 0 transactions through a real wallet, the real engine over HTTP. The fake chain takes its behaviour from the mock vault, which is checked against the `.sol` files, so it can only be as right as that. The README has the steps for the owner's live approve and live revoke.
