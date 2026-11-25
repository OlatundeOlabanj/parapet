# Parapet

**Confirmation of Payee for stablecoin payments: check who you are paying before the money moves, then cap how much.**

In practice: **an allowance an AI agent cannot overspend.** You put a small amount of tUSD8 in a vault, give an agent a key with rules (a daily budget, a most-per-payment, an amount above which you must approve, a time limit, a list of payees), and a smart contract enforces those rules. The agent can be tricked, confused or hostile. The contract still refuses anything outside your rules.

Test network and test tokens only. QDay Aevum testnet, chain 44005. Built for the QDay Aevum Builder Challenge. Made by TJS Code.

**Proof page: [`web/proof.html`](web/proof.html)** reads the vault straight from the chain over HTTPS, no wallet needed, and lets anyone verify a blocked attack or a receipt. It says "Not deployed yet" until the contracts are on chain 44005. Open `web/proof.html?demo=1` to see it on labelled demo data.

**Status in one line: not deployed to the testnet yet.** Everything below says what is proven today and what is waiting for the deploy. Nothing is claimed that cannot be checked with a link or a command.

## What is live, mocked or not integrated

| Piece | State today | Evidence |
|---|---|---|
| `AllowanceVault`, `PayeeRegistry` | Built, tested locally on the Shanghai EVM. **Not deployed to chain 44005.** | 155 Foundry tests passed in Account 1's run (`acc1-LOG.md`); `docs/DEPLOYMENTS.md` says "NOT DEPLOYED YET" |
| Engine, agent runner, merchant | Built, 151 tests pass against a fake chain. **Never run against the real RPC.** No one command start yet. | `cd engine && npm ci && npm test` |
| Owner app, mock mode | Complete and tested. Every screen. Labelled "Demo data". | `cd web/tests && npm run browser` |
| Owner app, live mode | Built. Only run against a fake node and a fake wallet, **not a real chain**. | `web/tests/results/t3-10-live.txt` |
| Wallet connect | Tested with a fake wallet that records every call. No real wallet app tried. | `web/tests/results/t3-4-connect.txt` |
| Log reader (explorer first, RPC fallback) | Built. Tested against a fake explorer: 1,250+ events in 2 explorer calls, the newest blocks filled over RPC, fallback when the explorer is down, empty, broken or off. The real explorer's response shape and CORS are **assumed, not verified**. | `web/tests/results/t3-17-explorer.txt` |
| Proof page | Built. Tested against a fake node. It shows "Not deployed yet" on the real chain until the deploy. | `web/tests/results/t3-13-proof.txt` |
| Guided tour | Built: `web/tour.html`, six steps, no wallet, ends with the feedback questions. The feedback link is empty until the owner sets `feedbackUrl` in `web/config.js`. | `web/tests/results/t3-14-tour.txt` |
| Payee Shield (`web/`, screen "Shield") | Built. The pure logic (flags lookalike, zero_value_poison, unknown, registry_match, verdict safe, caution or block) is tested with fixtures. Live mode asks the engine's Shield (T2.19, **not on main yet**, so its answer shape is assumed) and falls back to the in-page check, which says transfer history was **not checked**. The zero value transfer history shown on the mock is demo data. | `web/tests/results/t3-18-shield.txt` |
| Gasless payments (relayer) | **Simulated.** A toggle on the mock Home screen shows a labelled "Simulated" relayer step. Nothing gasless runs on the chain, and live mode hides the toggle. | `web/tests/results/t3-3-home.txt` |
| Hosted demo | Built as a recipe, **not deployed anywhere**: `web/` is plain files for any static host, with no secrets (a lint test enforces it). If the engine is unreachable the app switches to a labelled **Read only** mode that still shows the vault from the chain, and `?owner=0x...` shows one vault without a wallet. I could not reach Netlify or GitHub Pages. | `web/HOSTING.md`, `web/tests/results/t3-15-hosted.txt` |
| Explorer source verification | Not available (QDay says it does not work yet). A bytecode match check is the replacement, after the deploy. | `docs/DEPLOYMENTS.md`, `docs/QDAY_FEEDBACK.md` item 6 |
| Language model step of the agent | Never run (tested with a fake `fetch`). Without a key the agent uses a fixed rule. | `agent/README.md` |
| ERC-4337, x402, post-quantum signatures, gasless payments | **Not integrated.** Roadmap only, see the end. | |

## Innovation and originality

**Claim.** The contract is the guard, not the agent. The agent key holds no tUSD8 and can only ask the vault to pay. The vault applies twelve ordered checks, including a payee registry that defeats lookalike names, an approval queue above a threshold you set, and a daily budget that resets on a fixed UTC day.

**Tested.**
- The checks, their order and the ten plain messages: `docs/INTERFACES.md` sections 3 and 9. See them on the Red team screen or `web/messages.html`.
- **Payee Shield** checks an address, not a name: lookalike addresses (same first 4 and last 4 digits), zero value transfer poisoning, unknown addresses and registry matches, with a plain verdict. Fixtures: `web/tests/unit/shield.test.mjs`. Screen: `web/tests/results/t3-18-shield.txt`.
- Lookalike defence: names are lowercased, NFKC folded and trimmed before hashing, so a Cyrillic "А" gives a different hash. The five frozen vectors reproduce with `cd web/tests && npm test` (`core.test.mjs`, "all five name vectors reproduce exactly").
- Hostile merchant: a poisoned invoice memo tries to redirect the agent and the vault refuses it. Home, "Hostile merchant" ticked. Result: `web/tests/results/t3-3-home.txt`.
- Exactly once payment when a connection drops: `engine/test/exactly-once.test.js`, `engine/test/chaos.test.js`.

**Simulated.** The "dropped connection" and "timeout" cases are simulations inside our own engine and are labelled "Simulated" wherever they appear. The gasless relayer step on the Home screen is a labelled simulation, no relayer exists yet. On the mock, the vault is a JavaScript model that is checked against the `.sol` files, not the real contract.

**Not done.** No on-chain evidence yet, because nothing is deployed. We have not measured how this compares with other entries, and we do not claim to be first.

## UX and presentation

**Claim.** A first time owner can see what the agent may do, what it did and why it was stopped, in plain words, on a phone.

**Tested.**
- Design rules and the character: `docs/DESIGN.md`. Screenshots at 360 and 1100 px, light and dark, in `web/screens/` (for example `home-blocked-360-dark.png`, `payee-lookalike-360-light.png`, `redteam-360-dark.png`, `queue-sheet-360-light.png`).
- In every browser suite: no sideways scroll at 360, 768 and 1100 px, every tap target at least 44 px, no console errors, light and dark, reduced motion shows the final pose, a visible focus ring.
- Contrast measured on the real tokens (`web/tests/results/t3-1-contrast.txt`): body text 15.10:1, secondary text 6.86:1, Paid word 4.81:1, Blocked word 4.61:1, text on amber 9.92:1 in the light theme. The amber focus ring alone is 1.52:1 on stone, so it carries a 1 px ink outer edge (15.10:1).
- Every confirmation says the effect in tUSD8 before the button. No emoji, one icon set, no gradients (lint test `unit/lint.test.mjs`).

**Simulated.** Every screen runs on "Demo data" until the contracts are deployed, and says so at the top. Live mode has only been shown against a fake node.

**Not done.** No test on a real phone, Safari, Firefox or a screen reader. No usability test with real people. The hosted demo is a recipe in `web/HOSTING.md` and has not been deployed or opened on a real phone.

## Technical quality and platform integration

**Claim.** The code is written against a frozen interface and checked by machines, and it respects what the QDay chain does: Shanghai EVM, legacy transactions, HTTPS polling only, log reads in chunks of at most 1,000 blocks.

**Tested.**
- Frozen interface and parity: the browser ABI is compared with the two `.sol` files, every selector, event topic and indexed field (`web/tests/unit/abi.test.mjs`); the mock is compared with the enums, structs and events in the `.sol` files (`mock.test.mjs`).
- Totals: **155** contract tests (Account 1's run, `acc1-LOG.md`, not rerun by Account 3), **151** engine, agent and merchant tests, **57** web unit tests, the document checks and **472** browser checks. The last three groups were run in a clean clone (`web/tests/results/t3-9-clean-clone.txt`). Commands are in "Run the tests".
- Chain facts: log paging against a node that rejects ranges above 1,000 blocks (`unit/live.test.mjs`); a lint test fails if `WebSocket`, `ws://` or `eth_subscribe` appears in `web/` (`unit/lint.test.mjs`); owner transactions are legacy type 0 sent after a dry run (`unit/live.test.mjs`, "owner writes").
- Shanghai: `foundry.toml` sets `evm_version = "shanghai"`; `node tools/check-opcodes.mjs contracts/out` (after `forge build`) looks for Cancun opcodes. Results so far are in `docs/SECURITY.md`.

**Simulated.** Live mode was exercised against a fake JSON-RPC node and a fake wallet (`web/tests/helpers/fakechain.mjs`) that speak real JSON-RPC and EIP-1193 through the real ethers library. They take their behaviour from the mock vault.

**Not done.** Nothing has run on the real RPC, the deployed contracts, a real wallet app or the real engine over HTTP. Per call gas is not measured. The deployed bytecode match is not run, because nothing is deployed.

## Real-world utility and market potential

**Claim.** Anyone who lets software spend money needs a limit that the software cannot argue with. Parapet is that limit for an AI agent that buys data or services in a stable token.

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
- Owner controls: Revoke is permanent and one tap away on Home and Queue. Every approval, rejection, deposit, withdrawal, rules change, payee change and revoke opens a sheet that states the effect in tUSD8 first (`t3-5-queue.txt`, `t3-7-rules.txt`).
- Connecting a wallet never signs anything: the test records every wallet call and fails on any call not on the allowed list (`t3-4-connect.txt`).
- Hostile text (payee names, memos, reasons) is shown as plain text (`t3-6-receipts.txt`, "hostile payee name").
- **Worst case if the agent key is stolen.** The Rules screen shows one sentence computed from the live rules. With the demo rules (1.00 tUSD8 a day, 1.00 tUSD8 in the vault, nothing spent yet) it reads: "If this agent key is stolen, the most it can move today is 1.00 tUSD8, only to approved payees, and you can revoke it in one tap." A test plays a thief with the stolen key against the mock vault and checks that the most he can move equals the number shown (`web/tests/unit/blast.test.mjs`). What it does not cover, including a stolen owner key, is in `docs/DEMO_KEY_COMPROMISE.md`.
- Contract side: `docs/SECURITY.md` lists Foundry, fuzz and invariant tests, a reentrancy mock, Slither with default detectors and the opcode scan, and a "Not covered" list.

**Simulated.** Red team results on the mock are labelled "Simulated results" and "Demo data". They show the page works, not that the deployed contract blocks.

**Not done.** **No external audit.** No formal verification. The five attacks have not been run on the live chain. No hardware wallet or mobile wallet test.

## Demo

**Claim.** The whole story can be shown in under three minutes without a wallet, and told in a 3 or 5 minute cut that ends on the red team page.

**Tested.**
- Today, on the mock: "Try it in one minute" below, six steps. The same flows are driven by the browser suites (`web/tests/results/t3-3-home.txt`, `t3-8-redteam.txt`).
- The scripts are in `docs/DEMO_SCRIPT.md`, the 20 item submission checklist in `docs/DEMO_SUBMISSION_CHECKLIST.md`. `npm run docs` checks that both cuts have their steps in time order, fit their length and end on the red team page, that every demo amount is between 0.10 and 1.00 tUSD8 (the one tiny exception, the replay attack's 0.001, is named), and that the script's prices match the merchant's catalog in `merchant/src/merchant.js`.

**Simulated.** Everything you can show today is Demo data. The page says so.

**Not done.** No video is recorded. No take on the live chain, so the script has **not been rehearsed against the real chain**. The red team ending on the real chain waits for the deploy.

## Documentation

**Claim.** A stranger can run it, understand it and find the limits.

**Tested.**
- This README, followed line by line in a fresh clone: `web/tests/results/t3-9-clean-clone.txt`.
- `cd web/tests && npm run docs` runs the document checks: every file the README points to exists, the README's test counts equal the committed test output, and the judging headings are present in this order.
- The specification (`docs/INTERFACES.md`), the design (`docs/DESIGN.md`), the engine API (`engine/API.md`), contract notes (`contracts/README.md`, `contracts/DEPLOY.md`), security evidence (`docs/SECURITY.md`) and the deployment record (`docs/DEPLOYMENTS.md`).
- Hosting the demo on a free static host, and what the page does when the engine is down: `web/HOSTING.md`.
- Each builder's log with real test output: `acc1-LOG.md`, `acc2-LOG.md`, `acc3-LOG.md`. Every pull request lists what was run and what was not tested.

**Simulated.** Nothing.

**Not done.** I followed the README myself, a stranger has not. No integration guide yet. The gas table has only deployment numbers.

## Ecosystem contribution

**Claim.** What we learned about building on Aevum is written down for the next team and for QDay.

**Tested.** `docs/QDAY_FEEDBACK.md` lists facts we measured, each with how it was checked (the missing ERC-8004 registry code, the faucet rules, the Shanghai opcode rule, the unverified tUSD8 proxy, explorer verification). Account 3 did not repeat those measurements.

**Simulated.** Nothing.

**Not done.** Several items are still marked pending there (gas per action, ERC-4337 and x402 availability). No reusable package is published. Nobody at QDay has been sent the feedback yet that we know of.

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

## How it fits together

![Architecture: owner web app and wallet, the vault and registry on chain, the engine, the agent runner and the merchant](docs/diagrams/architecture.svg)

| Folder | What it is | Owner |
|---|---|---|
| `contracts/` | `AllowanceVault` and `PayeeRegistry` (Solidity 0.8.26, Shanghai EVM), Foundry tests, deploy scripts | Account 1 |
| `engine/` | Names, keys, nonces, exactly once payments, payee check, red team, HTTP API (`engine/API.md`) | Account 2 |
| `agent/`, `merchant/` | The agent runner and a merchant with a hostile mode | Account 2 |
| `web/` | The owner app. Plain HTML, CSS and JavaScript, no build step | Account 3 |
| `docs/` | Specification, design, security evidence, diagrams | all |

## Run the tests

Each command below was run from a clean copy of this branch. The numbers are what it printed.

```bash
# the owner app: unit tests (57 tests), the document checks, and the browser suites in a real Chromium (472 checks)
cd web/tests && npm install
npx playwright install chromium     # once, downloads a browser
npm test                            # expect: # pass 57, # fail 0, then # fail 0 for the document checks
npm run browser                     # expect: ALL 14 SUITES PASSED (472 checks)

# engine, agent runner and merchant (151 tests)
cd ../../engine && npm ci && npm test      # expect: ℹ pass 151, ℹ fail 0

# contracts (needs Foundry)
bash contracts/install-deps.sh && forge test
```

The contract suite (155 tests at the time of Account 1's last report) was **not run by Account 3**: Foundry is not installed in this build sandbox. Run `forge test` yourself and compare with `acc1-LOG.md`.

The browser suites check real behaviour, not only that a page loads: layout at 360, 768 and 1100 px, tap targets of at least 44 px, no console errors, light and dark theme, reduced motion, the exact wording of each confirmation, a hostile payee name shown as plain text, and that the UI's rule checks and the mock vault agree on the same inputs. Screenshots from the runs are in `web/screens/`.

## Using the real contracts

The contracts are not deployed to the testnet yet. When they are:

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

## Gas

Only numbers that were measured are listed.

| Action | Gas | How it was measured |
|---|---|---|
| Deploy `PayeeRegistry` | 264,084 | Account 1, local anvil, Shanghai, legacy transaction (`acc1-LOG.md`) |
| Deploy `AllowanceVault` | 1,901,273 | Same run |
| `pay` executed, `pay` blocked, approve, reject, revoke, deposit | not measured yet | Run `forge test --gas-report` in `contracts/` and paste the table here |

These are local numbers. The testnet may charge differently.

## Not built or not tested

Said plainly, so nobody is surprised:

- **The contracts are not deployed to chain 44005**, so nothing here has run against the real testnet. The build sandboxes cannot reach `https://rpc-test.qday.info`.
- **Live mode of the owner app has only run against a fake node and a fake wallet** (`web/tests/helpers/fakechain.mjs`). Those speak real JSON-RPC and EIP-1193 through the real ethers library and refuse log ranges above 1,000 blocks, so encoding, decoding, paging, error mapping and the order of wallet calls are tested. They do not prove how the deployed contracts, the real RPC or a real wallet behave. Owner transactions are sent as legacy type 0 and that is untested on a real wallet.
- **The mock** follows `docs/INTERFACES.md` and is tested against the interface files, but a mock is only as faithful as the document.
- **No wallet app has been tried.** The wallet connection is tested against a fake wallet that records every call (it never signs or sends during connect). Real wallets, `nativeCurrency.decimals: 18` for the gas token and the add chain prompt are untested.
- **The explorer log reader has never met the real explorer.** It assumes the Blockscout style `module=logs&action=getLogs` answer and that the explorer allows browser requests (CORS). If either is wrong the page falls back to RPC paging, which is slower on a long chain but correct.
- **The ethers script comes from a CDN.** Its integrity hash was computed from the npm package. The sandbox cannot reach the CDN, so the match with the CDN file is unverified.
- **The language model step has never run.** The Groq call is tested with a fake `fetch` (`agent/README.md`). Without a key the agent uses a fixed rule.
- **The engine has no one command start yet**, and its Docker packaging is not done.
- **No external audit.** Slither with default detectors only, no Echidna, no formal verification (`docs/SECURITY.md`).
- **Browsers**: only Chromium was tested. No Safari, no Firefox, no real phone, no screen reader. Animations were only checked in headless Chromium.
- **Contrast** was measured on the design tokens (`web/tests/results/t3-1-contrast.txt`), not on every rendered screen.
- **Not for real funds.** Test tokens only, one standard ERC-20 (tUSD8), testnet only.

## Roadmap (not built, not claimed)

These are plans, not features. None of them is in the code today.

- **Post-quantum path:** Aevum is positioned around post-quantum security. Owner and agent keys are ordinary secp256k1 keys today. A post-quantum signature path would need chain support that we have not seen.
- **ERC-4337 smart accounts:** QDay lists EntryPoint, bundler and paymaster as coming soon (`docs/QDAY_FEEDBACK.md`, item 8). If they go live, the agent key could be a session key of a smart account. Parapet does not use them.
- **x402 style payments:** a facilitator is listed as coming soon. The merchant in this repo uses a simple invoice and receipt flow instead.
- **Gasless payments:** tUSD8 is said to support EIP-3009, so a gasless `pay` path is a possible add-on. Untested.
- **Integration guide and example script** for the vault (T1.10).

## Team

Owner and submitter: Olabanjo Olatunde Jonah (TJS Code). The code was written inside the build window in three parallel builder sessions with an AI assistant (Claude): contracts, engine and agent, and the owner app and docs. Each session logged its own work and test output in `acc1-LOG.md`, `acc2-LOG.md` and `acc3-LOG.md`. The owner decides the final wording of this section.

## Documents

- `docs/INTERFACES.md`: the specification everything is built against.
- `docs/DESIGN.md`: how the app looks and why.
- `docs/SECURITY.md`: what has and has not been checked.
- `docs/DEPLOYMENTS.md`: addresses, deploy transactions and the bytecode match check (generated after the deploy).
- `docs/DEMO_SCRIPT.md`, `docs/DEMO_SUBMISSION_CHECKLIST.md`, `docs/TESTER_QUESTIONS.md`, `docs/QDAY_FEEDBACK.md`, `docs/COMPETITORS.md`.
- `acc1-LOG.md`, `acc2-LOG.md`, `acc3-LOG.md`: each builder's log with the real test output.

MIT licence, see `LICENSE`. Made by TJS Code.
