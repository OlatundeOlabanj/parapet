# Parapet

**An allowance an AI agent cannot overspend.** You put a small amount of tUSD8 in a vault, give an agent a key with rules (a daily budget, a most-per-payment, an amount above which you must approve, a time limit, a list of payees), and a smart contract enforces those rules. The agent can be tricked, confused or hostile. The contract still refuses anything outside your rules.

Test network and test tokens only. QDay Aevum testnet, chain 44005. Built for the QDay Aevum Builder Challenge. Made by TJS Code.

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
6. **Red team**: press **Run all five attacks**. Prompt injection, overspend, wrong payee, expired key and replay are each blocked, with the plain reason.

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
# the owner app: unit tests (37 tests) and the browser suites in a real Chromium (329 checks)
cd web/tests && npm install
npx playwright install chromium     # once, downloads a browser
npm test                            # expect: # pass 37, # fail 0
npm run browser                     # expect: ALL 10 SUITES PASSED (329 checks)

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
- **The ethers script comes from a CDN.** Its integrity hash was computed from the npm package. The sandbox cannot reach the CDN, so the match with the CDN file is unverified.
- **The language model step has never run.** The Groq call is tested with a fake `fetch` (`agent/README.md`). Without a key the agent uses a fixed rule.
- **The engine has no one command start yet**, and its Docker packaging is not done.
- **No external audit.** Slither with default detectors only, no Echidna, no formal verification (`docs/SECURITY.md`).
- **Browsers**: only Chromium was tested. No Safari, no Firefox, no real phone, no screen reader. Animations were only checked in headless Chromium.
- **Contrast** was measured on the design tokens (`web/tests/results/t3-1-contrast.txt`), not on every rendered screen.
- **Not for real funds.** Test tokens only, one standard ERC-20 (tUSD8), testnet only.

## Documents

- `docs/INTERFACES.md`: the specification everything is built against.
- `docs/DESIGN.md`: how the app looks and why.
- `docs/SECURITY.md`: what has and has not been checked.
- `docs/DEPLOYMENTS.md`: addresses, deploy transactions and the bytecode match check (generated after the deploy).
- `docs/TESTER_QUESTIONS.md`, `docs/QDAY_FEEDBACK.md`, `docs/COMPETITORS.md`.
- `acc1-LOG.md`, `acc2-LOG.md`, `acc3-LOG.md`: each builder's log with the real test output.

MIT licence, see `LICENSE`. Made by TJS Code.
