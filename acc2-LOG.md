# acc2 log (Builder 2: engine, agent, merchant)

Running log of what was done and the real test output. Newest last.

## Environment facts (first session)

- Node v22.23.5, npm 10.9.9, ethers 6.17.0.
- GitHub clone and push: working.
- Testnet RPC `https://rpc-test.qday.info`: NOT reachable from this sandbox (the domain is not on the sandbox allowlist, curl returned HTTP 000). `eth_chainId` was not answered from here. Everything runs on mocks. The owner runs the live commands, see `engine/README.md` once T2.11 lands.

## T2.1 name normalisation and hash

- Added `engine/src/names.js` (`normalizeName`, `nameHash`) and `engine/test/names.test.js`.
- All five vectors in `docs/test-vectors.json` are reproduced. Output is in the pull request.

## T2.2 key helpers

- Added `engine/src/keys.js` (`idempotencyKeyFor`, `receiptIdFor`, `reasonHash`, `asBytes32`) and `engine/test/keys.test.js`.
- Idempotency key, receiptId and reasonHash vectors reproduced exactly.

## T2.3 transaction engine on a mock RPC

- `engine/src/abi.js`: ABI for the vault and registry. `engine/test/abi.test.js` parses the two frozen `.sol` files and proves every function, event and error has an identical signature (so identical selectors and topics).
- `engine/src/mock/*`: SIMULATED registry, vault (frozen check order) and RPC. The RPC really parses signed transactions, enforces nonce order, the 10 percent same-nonce replacement rule and base fee inclusion. Not a chain.
- `engine/src/nonce-manager.js`, `engine/src/tx-engine.js`, `engine/src/store.js`, `engine/src/rpc.js`, `engine/src/vault.js`.
- The signed transaction is stored before it is broadcast, so restart rebroadcasts the same bytes.
- Tests: stuck transaction replaced (12 percent or more), twelve concurrent payments never share a nonce, restart recovers pending state (3 variants incl. file store), nonce released on gas failure, legacy gas chains, blocked and pending outcomes.
- Real output is in the pull request. Suite ran 5 times in a row, 40 of 40 each time.

## T2.4 exactly once

- Engine reads `getReceipt(receiptIdFor(owner, key))` before building any NEW transaction, before the first send of a signed transaction, and after any ambiguous result. If a receipt exists the engine adopts it (`adopted: true`) and sends nothing. Same-nonce gas replacements skip the lookup.
- Contract stays the final guard: a race between two engines ends with the second blocked as DuplicateKey (tested).
- Failed payments resubmitted with the same key are looked up first.
- 51 of 51 tests pass (3 consecutive runs).

## T2.5 chaos switch

- `engine/src/chaos.js`: modes `drop_after_broadcast` (the transaction IS sent, the engine pretends it never heard back) and `timeout_before_broadcast` (nothing sent, the engine pretends the send timed out). Applied once, on the first send of each payment.
- Every chaos state and error carries `simulated: true`. Payments that had an injected failure carry `simulatedFailures[]` (each with `simulated: true`) and `simulated: true`.
- This is a simulation inside our own engine. It is not a real RPC outage and the docs say so.
- 59 of 59 tests pass.

## T2.6 merchant 402 API

- `merchant/src/merchant.js`: GET `/api/data/:resource` (402 with invoice, then data on `X-Payment-Receipt`), `/api/catalog`, `/api/merchant/info`, hostile `/api/poisoned/:resource`. Plain Node http, CORS open for GET.
- Receipt checks in the frozen order, reading `getReceipt` from the chain. All seven error codes tested (402 and 409), including check order and a parallel redeem race (exactly one wins).
- `engine/src/eth.js` re-exports ethers so merchant and agent need no install of their own.
- This is our own pay-then-retry flow, not the x402 standard.
- 75 of 75 tests pass.

## Sync with main (19 Nov, controller decisions 1.2 and 1.3)

Main already holds my T2.1 to T2.5. Changes that touch my work:
- 1.2: `/api/catalog` is now `{resources:[{id,title,amount}]}` with amounts as decimal tUSD8 strings. Merchant updated. Default prices are 0.25, 0.10 and 0.50 tUSD8 (test money rule: nothing above 1).
- 1.2: expiry is blocked when `now > expiry`. My mock already did this; the real `AllowanceVault.sol` does too (read it).
- 1.2: `/api/health`, `/api/config`, `GET /api/payments?owner=` shapes, preview-blocked run result (`receiptId: null`, `status: blocked_preview`). Used in T2.8 and T2.9.
- 1.3: legacy (type 0) transactions by default with `eip1559` as an option, seen and final states, getLogs paged at 1000 blocks, no WebSocket. My merged T2.3 does not do the first two yet. Follow-up pull request "T2.3 follow-up" below.
- New tasks for my account: T2.12 SDK, T2.13 Docker and deploy, T2.14 proof feed. T1.10, T3.11 and T3.12 belong to other accounts and are not touched.

## T2.3 follow-up (INTERFACES 1.3): legacy tx default, seen and final

- `txType` option: `legacy` (type 0, default, QDay's proven path) or `eip1559`. Replacement stays 12 percent or more in both.
- Finality: after a transaction is mined the engine reads the vault event and sets `finality: "seen"` (state `mined`). It sets `finality: "final"` and state `confirmed` when the `finalized` block tag reaches the mined block (auto mode), otherwise after N confirmations (`confirmations`, default 2). If the tag is unsupported, or has not advanced after `finalityFallbackMs` (default 120 s), it counts confirmations instead, so a payment never hangs on an unverified tag.
- `engine.finalityInfo()` reports which method is in use and says the finalized tag is unconfirmed. It will be shown in `/api/config`.
- The mock RPC gained `getBlock` with a configurable finalized lag.
- Revert message now also mentions a failing token transfer, which the real vault can cause.
- Engine suite: 68 of 68.

## T2.7 payee check

- `engine/src/payee-check.js`, `engine/src/registry.js`, `engine/src/logs.js`, fuzzy helpers in `engine/src/names.js`.
- Verdicts as in INTERFACES 8.5 and 1.2: `match`, `close`, `none`. Exact name hash registered to a different address is `none` with `onChainStatus: "Mismatch"` and the real owner in `registered`.
- Lookalike flag: a word mixing alphabets (Latin plus Cyrillic or Greek), or a whole word written only with Latin look-alike letters. The small confusables table is not complete. The hash is the real check.
- Registry index is built from `PayeeRegistered` and `PayeeTransferred` events, read in chunks of at most 1,000 blocks (the mock refuses bigger ranges like the real node), and incrementally after the first read.
- Choice not in the spec: names whose stripped form is under 5 characters must be equal to count as close, so two short unrelated names are never called close.
- Engine suite: 98 of 98.

## T2.8 engine HTTP API

- `engine/src/http.js` (router and server), `engine/src/vault-events.js` (incremental, paged index of vault events), `engine/src/attacks.js`, `engine/API.md`.
- Endpoints: health, config, POST and GET payments, `GET /api/payments?owner=`, payee check, chaos, red team attacks list. Agent runs and red team run are routed to services that T2.9 and T2.10 attach; until then they return 501 `not_available`. The HTTP layer is tested with fake services for those two, and the real ones get end to end tests in their own tasks.
- `/api/health` and `/api/config` have exactly the 1.2 shapes.
- Engine suite: 111 of 111.

## T2.9 agent runner

- `agent/src/runner.js`, `guard.js`, `llm.js`, `agent/README.md`. Runs are stored with the engine store, and the run counter is persisted so run ids (and the idempotency keys derived from them) never repeat.
- Normal mode stops before sending on a guard flag, a close or unmatched payee, or a blocked preview. A blocked preview ends with `{receiptId: null, status: "blocked_preview"}` as INTERFACES 1.2 says. Red team mode (`hostile: true`) keeps going so the contract refuses on chain.
- Language model: only `GROQ_API_KEY`, only pay or refuse. Falls back to a fixed rule. The real Groq call is NOT tested (no network route from the sandbox).
- Engine safety fix found while writing this: `_adoptIfOnChain` now refuses (`key_in_use`) when a receipt exists for the key but belongs to a different payment, instead of reporting someone else's receipt as ours.
- Suite: 135 of 135.

## T2.10 red team

- `engine/src/redteam.js`: the five attacks against the vault. `passed` is true only on a live backend, with a transaction hash, and after the engine re-reads that transaction from the chain and finds a `PaymentBlocked` event with exactly the expected reason. A mock backend never passes and is labelled simulated.
- prompt_injection runs the agent against the hostile merchant in red team mode. overspend pays cap plus one base unit. wrong_payee registers the look-alike name "Acme Data Limited" to the agent key (once), then pays the merchant address under it. expired_key uses a second key derived from the agent key, funded with a little tQDAY for gas, after the owner authorises it with a 60 second expiry. replay makes one real 0.001 tUSD8 payment, then sends the same key straight to the contract with the engine lookup deliberately bypassed.
- Bug found and fixed while building it: the nonce manager and `recover()` looked at every payment in the store regardless of sender, which would corrupt nonces once a second key shared the store. They now filter by agent address (tested with two keys).
- Needs owner action (not something the engine can do): authorise the red team key as an agent with a 60 second expiry (see `ephemeralAgent` in `GET /api/redteam/attacks`). Recorded for the controller in NEEDS_CONTROLLER.md.
- Suite: 151 of 151.

## T2.11 config, live wiring, owner commands

- `engine/src/config.js` (env names plus `config/addresses.json`, secrets only from env, `redact()`), `engine/src/app.js` (live or mock composition), `engine/src/server.js` (`npm start`), `merchant/src/server.js` (`npm run start:merchant`), `engine/scripts/{gen-agent-key,register-payee,live-check}.js`, `engine/.env.example`, `engine/README.md`.
- `config/addresses.json` on main still has `address: null` for the vault and registry (Account 1 has not deployed). Until it does, auto mode is a mock and says why. Once it holds addresses and deploy blocks plus `AGENT_PRIVATE_KEY`, auto becomes live.
- Real output from this sandbox: `npm start` in mock mode ran a full seven step agent run over HTTP. `npm run check:live` fails with `getaddrinfo ENOTFOUND rpc-test.qday.info`: the sandbox cannot resolve the RPC host at all (so no RPC call has ever been made by me).
- Suite: 160 of 160.

## T2.12 SDK

- New package `sdk/` (`parapet-sdk`, ESM, ethers v6 as a peer dependency): `normalizeName`, `nameHash`, `buildPayment`, `previewPay`, `pay`, `waitForReceipt`, `getReceipt`, `explainBlock` (the ten plain messages), key helpers, ABIs, plus a simulated chain at `parapet-sdk/mock`. Typed JSDoc, `sdk/README.md` with install and a five minute quickstart, `sdk/examples/quickstart.js`, 25 tests.
- Moved (git mv, history kept) from the engine into the SDK: names (the two hash functions), keys, abi, and the mock vault, registry and RPC. The engine keeps one line re-exports and now validates payments with the SDK's `buildPayment` and explains blocks with `explainBlock`. Engine-only fuzzy name helpers (`stripLegal`, lookalike checks) stay in the engine.
- The engine installs the SDK as a local copy (`file:../sdk` with `install-links=true`, see `engine/.npmrc`) so its `ethers` peer resolves to one install. After editing `sdk/`, run `npm install` in `engine/` to refresh the copy.
- The Solidity interface check (`abi.test.js`) moved to `sdk/test` because the SDK now owns the ABI.

## T2.13 Docker and deployment

- `Dockerfile` (repo root, node:22-slim, non-root, `/data` volume, HEALTHCHECK on `/api/health`), `.dockerignore`, `docker-compose.yml` (mock stack: engine plus embedded mock merchant), `deploy/docker-compose.live.yml` (engine and merchant as two services), `deploy/.env.example` (fake values), `deploy/DEPLOY.md`, `deploy/dockerless-check.sh`.
- `PORT` is honoured when `ENGINE_PORT` is not set (hosts inject it).
- **Docker is not installed in the build sandbox, so `docker compose up` was NOT run.** What was run: both compose files parse as YAML, and `deploy/dockerless-check.sh` reproduced the image build steps (copy only what the Dockerfile copies, `npm ci --omit=dev`, start, run the Dockerfile's HEALTHCHECK command, a full agent run). Output is in the pull request.
- The engine API has no login. Written down in `deploy/DEPLOY.md`. Recorded in NEEDS_CONTROLLER.md as a decision.

## T2.14 proof feed

- `engine/src/proof.js`, `GET /api/proof`, `proof/README.md`, `proof/.gitignore`. Latest result of each of the five attacks (`passed`, `failed`, `simulated` or `never_run`) plus the last 20 executed and blocked receipts with transaction hashes and explorer links. Receipts come from vault events read in chunks of at most 1,000 blocks over HTTPS, so they survive restarts. Red team results are kept in the state store and in a public file.
- `proof/redteam-latest.json` is written after every live red team run. A mock engine writes `redteam-latest.mock.json` instead (git-ignored, labelled simulated) so a committed live proof can never be overwritten by a simulation.
- Found while testing: the app test would have written a mock proof file into the repo. Tests now use a temp directory, and `proof/.gitignore` covers the rest.
- `PROOF_DIR` setting (`/data/proof` in the Docker image).
- Suite: engine 168 of 168, SDK 25 of 25.

## Final state of Account 2 (19 to 20 Nov)

All of T2.1 to T2.14 are done on mocks. Nothing has run against the real testnet: the sandbox cannot resolve the RPC host and has no Docker. See NEEDS_CONTROLLER.md.

## T2.15 chain probe, configurable finality fallback (21 Nov)

- `engine/scripts/probe-chain.mjs` (`npm run probe`): read only, no key. Every request goes through one function that allows only ten read methods, so a transaction cannot be sent from the file (tested, and the report lists the exact methods used). Checks chain id, latest block, block time, `finalized` and `safe` tags (exist, lag in blocks and seconds, and whether they MOVE across several readings), gas price, base fee, `eth_maxPriorityFeePerGas`, `eth_feeHistory`, tUSD8 name, symbol, decimals, totalSupply, code length and EIP-1967 implementation slot, and Multicall3. Prints plain text and writes `probe-report.json`. RPC URL paths are never printed (host only).
- It ends with suggested `FINALITY_*` and `TX_TYPE` settings derived by stated rules.
- `FINALITY_FALLBACK_MS` is now a setting (default 120000, 0 means never wait for the tag). Documented in `engine/API.md` (section Finality), `engine/README.md`, `engine/.env.example`, `deploy/.env.example`.
- **Not measured.** The sandbox cannot resolve `rpc-test.qday.info`. Real run from the sandbox: exit 1, "the RPC could not be reached", `probe-report.json` written with `fatal: true`. So the default stays 120 s per INTERFACES 1.4, and nothing in the engine was tuned from invented numbers.
- Suite: 186 of 186.

## Hardening of the payment state machine (21 Nov)

- Audited every failure path of `tx-engine.js` against the tests. `engine/STATE_MACHINE.md` maps each path to its test. 41 new tests in `engine/test/failure-paths.test.js`.
- Bugs found and fixed: signing failure leaked a nonce; a node refusal leaked a nonce and was reported as "Unexpected error"; a refused payment with a later payment already reserved stranded it behind a hole; a replacement that could not be paid for freed the nonce while the original was still live; a crash while waiting for finality re-sent an already mined Blocked payment; a failed unsent send left a hole; a resumed attempt kept a stale stuck clock.
- Nonce rule replaced by one simple one: lowest nonce at or above the chain's pending count that is not live in the store and not reserved in flight. Holes heal themselves. Cancel and gap fillers (self transfer, 25 percent higher) are best effort.
- Found in my own work: a patch script duplicated half of `tx-engine.js` (later definitions silently overrode earlier ones, tests still passed). Repaired and checked for duplicate methods.
- Found in my own work: `npm install` does NOT refresh the engine's copy of the SDK (install-links). My T2.12 note was wrong. `scripts/sync-sdk.mjs` now runs before every `npm test`.
- Suite: 227 of 227 (three runs).

## T2.16 RPC retry on reset, explorer-first log reader (INTERFACES 1.5)

- `sdk/src/retry.js`: `retry`, `isTransientError`, `retryingProvider`. Bounded (4 tries), backoff 250, 500, 1000 ms with jitter, reads only, sends never retried. `previewPay`, `getReceipt`, `waitForReceipt` use it by default.
- Measured: with real ethers and Node sockets a retry after 10 or 50 ms does NOT recover from a reset, 250 ms does. The default base is 250 ms for that reason.
- `engine/src/rpc.js`: the same retry inside the wrapper, before the second endpoint is tried. `RPC_RETRY_ATTEMPTS` (default 4, 1 = off), `RPC_RETRY_BASE_MS`. Probe script retries too and reports the count.
- `sdk/src/log-reader.js` (`LogReader`): explorer first for history, newest `EXPLORER_FILL_BLOCKS` (default 50) over RPC, RPC chunks of at most 1,000 blocks as fallback, paging by block with de-duplication, a dense single block read over RPC, filters re-checked client side. Used by `/api/payments`, `/api/proof` and the registry index. `EXPLORER_LOGS=on|off`.
- Not verified live: the real explorer's response shape and lag. Nothing here reached a real node or explorer.
- Suites: engine 239 of 239, SDK 57 of 57.

## T2.19 Payee Shield (INTERFACES 1.5)

- `sdk/src/shield.js`: pure, synchronous `shieldCheck(address, context)` with flags registry_match, lookalike, zero_value_poison, unknown (plus additive name_mismatch and zero_address), verdict safe, caution or block, ten plain messages (`SHIELD_MESSAGES`, `explainShield`) in the style of `explainBlock`, `diffDigits` and `isLookalike` for side by side display, `coverage` and `notes` so a source that could not be read is never assumed. Fixtures in `parapet-sdk/mock` (`lookalikeAddress`, `transferLog`).
- `engine/src/shield.js` and `GET /api/shield/check?address=&owner=&name=`: gathers the registry, the approved list (replayed from PayeeAllowed events) and the token Transfer history to and from the owner through the explorer first reader, then calls the pure function. `SHIELD_HISTORY_BLOCKS` (default 500000, a guess). Mock mode seeds a demo world and serves examples in `/api/config`.
- Interpretation notes: "ten plain messages file updated" is the SDK's `explain.js` style. The block messages stay ten, the Shield adds its own ten beside them. `docs/INTERFACES.md` section 9 is outside my folders and not edited.
- Suites: engine 251 of 251, SDK 77 of 77.

## T2.17 notifier (INTERFACES 1.7)

- `engine/src/notify.js`: `Notifier` (webhook for Telegram, Discord or generic JSON, email through Resend, Web Push through the `web-push` library) and `NotifyWatcher`. Five events: approval_needed, payment_blocked (grouped, one message per 10 minutes), key_expiring (24 h before expiry), vault_low (once per drop, re-armed by a refill), tx_failed (engine hook). Dedupe key kept in the state file, 20 per hour per channel, a failing channel never stops the others, errors carry a status only.
- Routes (private): `GET /api/notify/config`, `POST` and `DELETE /api/notify/subscribe`, `POST /api/notify/test` (own limit of 5 per channel per hour). Push endpoints must be public https URLs (no SSRF), at most 20 subscriptions.
- `sdk/src/notify-messages.js`: `notificationText`, plain words, amount and payee name, no hash in a title.
- `npm run vapid-keys` (0600 `.env`, prints only the public key). New settings in `engine/.env.example` and `deploy/.env.example`.
- Tests include an HTTPS push stub with a run-time certificate (openssl) and an independent receiver-side RFC 8291 decryptor plus VAPID JWT verification, so the delivered words are proven. A secrets scan covers logs, the state file, API responses and error text.
- Found on the way: a failing test could hang the whole suite by leaving a server open (now force-closed in `finally`), and the vault_low dedupe key used the clock (now an episode counter).
- T2.18 (relayer) is blocked: `payBySig` is not in the frozen interface or the vault on main (T1.14 not merged). Nothing started.
- Suites: engine 277 of 277 (two runs), SDK 85 of 85.
- T2.18 relayer built on acc2/t2-18: engine 304/304, SDK 115/115. Agent --gasless flag left for agent/ owner.
- 1 Dec: name-moved-csv PR 82, revocation-proof PR 83, agent-docs PR 84 (see PR list). Engine 316 and 317, SDK 119.
