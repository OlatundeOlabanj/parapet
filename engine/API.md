# Engine HTTP API

Default port 8787. JSON in and out. The contract for every shape is `docs/INTERFACES.md` section 8 and the 1.2 changelog. This file only lists what is extra and how to try it.

Every error has the same body:

```json
{ "error": { "code": "invalid_request", "message": "plain sentence", "simulated": false } }
```

`simulated` is `true` only for errors from `POST /api/chaos`.

| Method and path | Success | Notes |
|---|---|---|
| `GET /api/health` (also `/health`) | 200 `{status, chainId, blockNumber, rpcEndpoints, secondaryRpc, chaos}` | `status` is `ok`, or `degraded` when the RPC does not answer (then `blockNumber` is `null`). `secondaryRpc` is `configured` or `not configured`. We never invent a second endpoint. Use as the container health check. |
| `GET /api/config` | 200 `{chainId, vault, registry, token, explorer, defaults}` | `defaults` holds `backend` (`live` or `mock`), `agent` (public address only), `merchantUrl`, `txType`, and `finality` (which method decides "final" and a note that it is unconfirmed). |
| `POST /api/payments` | 202 `{idempotencyKey, receiptId, state}` | Same key and same body again returns the same payment and sends nothing. Same key with a different body is 409 `idempotency_conflict`. |
| `GET /api/payments/:idempotencyKey` | 200 state machine view | 404 `not_found`, 400 `invalid_request`. |
| `GET /api/payments?owner=0x...&limit=50` | 200 array of rows | Chain events (read in chunks of at most 1,000 blocks) plus the engine's own log. |
| `GET /api/payee/check?name=...&address=0x...` | 200 verdict | 503 `registry_not_configured` when no registry is set. May carry `recentlyMoved`, see "Name moved recently" below. |
| `GET /api/receipts.csv?owner=0x...&limit=500` | 200 `text/csv` | The audit CSV, one row per receipt, header exactly as in `docs/INTERFACES.md` 1.25. `limit` default 500, at most 1,000. 400 `invalid_request` for a bad owner. See "Audit CSV" below. |
| `POST /api/chaos` | 200 `{enabled, mode, simulated: true}` | Simulation inside our engine. Not a real outage. |
| `GET /api/proof` | 200 proof feed | Public, no login. Latest result of each of the five attacks plus the last 20 executed and blocked receipts with transaction hashes and explorer links. Receipts are read from chain events in chunks of at most 1,000 blocks, so they survive engine restarts. See below. |
| `GET /api/revocation?agent=0x...` | 200 `{agent, vault, status, revoked, laterBlocked, laterMined, counts, readBlocks, verdict}` | Read only. `status` is `revoked` or `not_revoked`. `revoked` has `owner`, `blockNumber`, `time`, `txHash`, `explorerUrl`. `verdict` is one plain line, see the engine README. 400 for a bad agent address, 502 `chain_unreachable`. |
| `GET /api/notify/config` | 200 `{channels:{webhook,email,push}, vapidPublicKey}` | Private. Booleans and the public VAPID key only. |
| `POST /api/notify/subscribe` | 200 `{ok:true}` | Private. Body is the browser's `PushSubscription` JSON. 503 `push_not_enabled` without VAPID settings. |
| `DELETE /api/notify/subscribe` | 200 `{ok:true}` | Private. Body `{"endpoint":"..."}`. |
| `POST /api/notify/test` | 200 `{sent, failed, results}` | Private. One test message on every enabled channel. |
| `GET /api/shield/check?address=&owner=&name=` | 200 shield result | Payee Shield, read only. `owner` and `name` are optional. See below. |
| `GET /api/redteam/attacks` | 200 `{attacks:[{id,title,description,expectedReason,simulated}]}` | Fixed order. |
| `POST /api/redteam/run` | 200 result | See `docs/INTERFACES.md` 8.7. 501 `not_available` if the runner is not attached. |
| `POST /api/agent/runs` | 202 `{runId, status}` | 501 `not_available` if the runner is not attached. |
| `GET /api/agent/runs/:runId` | 200 run | 404 `not_found`. |

## Fields beyond the doc (additive)

- Payment view: `finality` (`seen` after the vault event is read, `final` when the `finalized` tag or N confirmations say so), `adopted: true` when the engine found the payment already on chain and sent nothing, `simulated: true` when a chaos failure was injected, `error` when `failed`.
- `paymentStatus` can also be `Rejected` (the owner rejected a pending payment) for an adopted receipt.
- Payment list rows: `txHash` (for explorer links). `status` is `Executed`, `Pending`, `Blocked`, `Rejected`, or for payments only the engine knows about `InFlight` or `Failed` (then `reason` carries the error). `idempotencyKey` is `null` for an Executed row the engine has no record of, because the vault event does not carry the key.
- `GET /api/redteam/attacks`: each attack has `simulated: true` on a mock backend.

## Name moved recently (INTERFACES 1.25)

`GET /api/payee/check` adds `recentlyMoved` when the registered name's payee changed within `MOVED_WINDOW_HOURS` (default 72) of the latest block time. The source is the registry's `PayeeTransferred` event (the contract has no re-register, a taken name stays taken). It never changes `verdict` or `message`, and it is absent, not null, when nothing moved. Event reads use the existing index, at most 1,000 blocks per read.

```
GET /api/payee/check?name=Demo%20Moved%20Name%20Ltd%20(simulated)&address=0x7a3b9c01d4e85f6a2b9c0d1e3f4a5b6c7d8e9f02
{ "verdict": "match", "onChainStatus": "Match", "lookalike": false, "message": "The name and address match the registry.",
  "recentlyMoved": { "movedAt": "2026-11-18T07:06:48Z", "hoursAgo": 4, "previousPayee": "0x7A3b9c01d4E85F6a2B9C0D1e3F4a5B6c7D8E9F01" } }
```

On the mock backend a clearly labelled demo name, "Demo Moved Name Ltd (simulated)", moved to a new address about 4 hours before start. `GET /api/config` shows it under `defaults.movedExample` (`name`, `oldPayee`, `newPayee`, `note`). The SDK has `recentlyMovedFrom({transfers, nowSeconds, windowHours})` for the same rule without a network call.

## Audit CSV (INTERFACES 1.25)

```
GET /api/receipts.csv?owner=0x2222222222222222222222222222222222222222
time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url
2026-11-18T11:06:40Z,Executed,0.25,Acme Data Ltd,0x3333...3333,,,0xabab...,https://explorer-test.qday.info/tx/0xabab...
2026-11-18T11:07:40Z,Blocked,9.999999,Acme Data Ltd,0x3333...3333,ExceedsPerPaymentCap,This is more than the agent may spend in one payment.,0xcdcd...,https://explorer-test.qday.info/tx/0xcdcd...
```

Times are UTC. The amount has at least two decimals and at most six. `payee_name` is the name the engine recorded for the payment, else the registry name of that address, else empty. Any value that starts with `=`, `+`, `-` or `@` gets a single quote in front so a spreadsheet does not run it as a formula, and values with a comma, quote or newline are quoted. The SDK has `receiptsToCsv(receipts, {explorer})` with the same output.

## Try it on the mock

```
npm start            # arrives with T2.11 (process entry and env config). Until then the tests start the server
curl -s localhost:8787/api/health
curl -s localhost:8787/api/config
```

Browsers: CORS is open for GET and POST (`Access-Control-Allow-Origin: *` by default, set `CORS_ORIGINS` to restrict). There are no cookies and no secrets in any response.

## Red team notes

- `passed` is `true` only when the backend is live, the attack produced a transaction hash, and the engine re-read that transaction from the chain and found a `PaymentBlocked` event with exactly the expected reason. On a mock backend `passed` is always `false` and `simulated` is `true`.
- Each result may carry a `note` (plain words) and, if the attack could not complete, an `error {code, message}` with `result` fields set to `null`.
- Setup the owner must do first returns HTTP 409: `setup_required` (agent not set up, or for `expired_key` the red team key is not authorised yet; `error` says which address) and `not_expired_yet` (with the seconds left). `GET /api/redteam/attacks` lists the red team key as `ephemeralAgent` on the `expired_key` attack.
- Cost: blocked attacks cost gas only. `replay` makes one real 0.001 tUSD8 payment first. `wrong_payee` registers a look-alike name to the agent key once. `expired_key` may send a small amount of tQDAY to the red team key for gas.

## Proof feed

`GET /api/proof` returns `{generatedAt, backend, simulated, chainId, vault, explorer, chainReadable, redTeam, receipts}`.

- `redTeam`: five entries in the fixed attack order, each with `attack`, `title`, `description`, `expectedReason`, `status` (`passed`, `failed`, `simulated` for a mock run, or `never_run`) and, once run, `ranAt`, `passed`, `simulated`, `result {paymentStatus, blockReason, txHash, explorerUrl}` and any `note` or `error`.
- `receipts`: up to 20, newest first, only `Executed` and `Blocked`: `receiptId`, `status`, `blockReason`, `reason` (plain sentence for blocks), `owner`, `payee`, `amount`, `amountDisplay`, `txHash`, `explorerUrl`, `blockNumber`, `createdAt`.
- If the chain cannot be read, the route still answers with the red team results and `chainReadable: false`.
- After every red team run the engine writes `proof/redteam-latest.json` (live) or `proof/redteam-latest.mock.json` (simulated, git-ignored). `PROOF_DIR` changes the folder. See `proof/README.md`.

## Finality: "seen" and "final"

A payment's `finality` field is `seen` once its transaction is mined and the vault event has been read, and `final` when the engine considers the block final. State `confirmed` is reached at `final`. `GET /api/config` shows how this is decided under `defaults.finality`: `{mode, method, confirmations, fallbackAfterMs, note}`.

| Setting | Default | Meaning |
| --- | --- | --- |
| `FINALITY_MODE` | `auto` | `auto` tries the `finalized` block tag first. `confirmations` never asks for the tag. |
| `CONFIRMATIONS` | `2` | Blocks on top of the mined block that count as final when the tag is not used. |
| `FINALITY_FALLBACK_MS` | `120000` | In `auto` mode, how long to wait for the `finalized` tag to reach the transaction before counting `CONFIRMATIONS` instead. `0` means never wait for the tag. |

**Why 120 s.** INTERFACES 1.4: the default stays 120 s until QDay's `finalized` tag has been measured. If the node does not support the tag, the engine notices on the first read and counts confirmations at once, so the fallback only matters when the tag exists but is slow or stuck. A payment never hangs on the tag.

**Setting it from a measurement.** Run `npm run probe` (read only, no key) and paste the text back. Its last block is "SUGGESTED ENGINE SETTINGS". The rules, so they can be checked:

- finalized tag missing: `FINALITY_MODE=confirmations` and `CONFIRMATIONS` = the number of blocks that take about 12 s at the measured block time (at least 2, at most 12).
- finalized tag present and seen to move: keep `auto` and set `FINALITY_FALLBACK_MS` to 3 times the measured lag in seconds, between 30 s and 300 s.
- finalized tag present but not seen to move in the probe window: inconclusive. Keep 120 s and run `npm run probe -- --samples 10 --interval 30`.

Status: **not measured yet.** The build sandbox cannot reach `rpc-test.qday.info`, so the 120 s default is the documented default, not a measured one.

## RPC retries and the explorer first log reader

**Connection resets.** `rpc-test.qday.info` sometimes resets a connection and a retry works. Every RPC **read** the engine makes (including the probe) is retried on a connection error: up to `RPC_RETRY_ATTEMPTS` tries in total (default 4, so 3 retries), waiting about 250, 500, 1000 ms (`RPC_RETRY_BASE_MS`, doubling, capped at 4 s, plus or minus 20 percent jitter), and only then does the engine try a second endpoint if one is configured. `RPC_RETRY_ATTEMPTS=1` turns retrying off. Reverts and bad requests are never retried. **Sends are never retried by the wrapper**: if a send is cut off after the node took it, a blind second send is a second transaction. Sends are resolved by the idempotency key and a receipt lookup (see `STATE_MACHINE.md`).
Measured while building this, with a real ethers provider and a server that resets connections: retries after 10 ms or 50 ms did **not** recover (Node's pooled socket is still dead), 250 ms did. That is why the default base is 250 ms. `GET /api/config` shows `defaults.rpc {retries, exhausted, readFallbacks, attempts, secondary}`.

**Explorer first logs.** `eth_getLogs` is capped at 1,000 blocks per call, so a long history needs many calls. With `EXPLORER_LOGS=on` (default in live mode) `/api/payments`, `/api/proof` and the payee registry read like this:
1. Up to (latest minus `EXPLORER_FILL_BLOCKS`, default 50) from the explorer: `GET {EXPLORER_URL}/api?module=logs&action=getLogs&fromBlock=..&toBlock=..&address=..&topic0=..` in pages of 1,000 logs, paged by block.
2. The newest `EXPLORER_FILL_BLOCKS` blocks over RPC, because the explorer can lag a few blocks behind the chain.
3. If the explorer is down, answers badly, or fails half way, the rest is read over RPC in chunks of at most 1,000 blocks. Nothing is lost and nothing is read twice (results are de-duplicated).
A block with more than 1,000 logs is read over RPC for that one block. The result says where it came from: `source` is `explorer+rpc` or `rpc`, with `fellBack` and `explorerError`. `GET /api/config` shows `defaults.logs {mode, fillBlocks, explorerHost}`.
Assumptions to check live: the explorer speaks the Etherscan and Blockscout `module=logs` shape, and it lags by fewer than `EXPLORER_FILL_BLOCKS` blocks. If it lags more, raise `EXPLORER_FILL_BLOCKS`.

## Payee Shield

`GET /api/shield/check?address=0x..&owner=0x..&name=..` checks an address before money moves. Read only, for people and for agents. `address` is required. `owner` adds the approved list and the token history. `name` checks the name against the registry.

```json
{ "address": "0x3f9a...77d2", "verdict": "block", "flags": ["lookalike", "zero_value_poison", "unknown"],
  "messageKey": "poison", "sentence": "This looks like an address poisoning trick: ...",
  "lookalikeOf": [{ "address": "0x3F9a...77d2", "label": "Acme Data Ltd", "source": "registry", "differingDigits": [4, 5, 6] }],
  "matched": null, "poison": { "count": 1, "lastBlock": 9001, "txHash": "0x..." },
  "coverage": { "registry": true, "allowlist": true, "history": true }, "notes": [],
  "owner": "0x2222...", "checkedAt": 1795000000, "lookedBack": { "fromBlock": 8500, "toBlock": 9001, "blocks": 502 },
  "sources": { "registry": "registry", "allowlist": "explorer+rpc", "history": "explorer+rpc" } }
```

- **verdict**: `safe`, `caution` or `block`, with one plain `sentence` (ten of them, in `parapet-sdk` as `SHIELD_MESSAGES`).
- **flags**: `registry_match` (registered, and the name agrees), `lookalike` (first 4 and last 4 hex digits match a known address, the rest differs), `zero_value_poison` (the address sent the owner a zero value tUSD8 transfer), `unknown` (not in the registry and not on the approved list). Two additive flags: `name_mismatch` (the name belongs to another address, or this address to another name) and `zero_address`.
- **How the verdict is chosen**: block for a name mismatch, a look-alike that is not itself known, a zero value transfer from a look-alike (the poisoning pair) or the zero address. Caution for a zero value transfer alone, a registered address that resembles another known one, an unknown address, or nothing to check against. Safe for a registry match or an approved address.
- **differingDigits** are the positions (0 to 39, after the 0x) where the look-alike and the address it imitates differ, so a page can show them stacked with the differences marked.
- **coverage** says what was actually available. A source that could not be read is left out and named in `notes`; a check never claims more than it looked at. With no `owner` the history and approved list are not checked.
- **History** is read from tUSD8 `Transfer` logs to and from the owner over the last `SHIELD_HISTORY_BLOCKS` blocks (default 500000, a guess at a few weeks: set it from the real block time), through the explorer first reader. A zero value transfer older than that window is not seen, and `lookedBack` says how far it looked. Plain token transfers out of the owner (not deposits into the vault) and executed vault payments count as "paid before" for look-alike checks.
- In mock mode `GET /api/config` returns `defaults.shield.examples` (a registered merchant, a simulated imitation that sent a zero value transfer, and an unknown address) so a page can demo all three verdicts.
- The pure function behind it is `shieldCheck(address, context)` in `parapet-sdk`.

## Notifications

Five events, three channels, plain words. Off until a channel is configured. These four endpoints are **private**, like the rest of the live engine (no login, see `deploy/DEPLOY.md`).

| Event | When | Sent once per |
| --- | --- | --- |
| `approval_needed` | a payment is waiting for the owner (above the approval threshold) | receipt |
| `payment_blocked` | the vault blocked a payment | block event, **grouped**: at most one message per 10 minutes |
| `key_expiring` | an agent key expires within 24 hours | agent and expiry |
| `vault_low` | the vault balance fell under the largest active daily budget | drop (alerts again only after a refill) |
| `tx_failed` | the engine could not send a payment | failed payment |

Every message says what happened in words, with the amount and the payee's name: "Your agent wants to pay 0.25 tUSD8 to Acme Data Ltd. It waits for your approval." A title never has a hash. Blocked payments use the same plain reasons as the rest of the app (`explainBlock`). The words are `notificationText` in `parapet-sdk`.

**Safety rules.** Each event is sent once (the key is kept in the state file, so a restart does not repeat it). At most `NOTIFY_RATE_PER_HOUR` (20) messages per channel per hour, the rest are dropped and counted. A failing channel never stops the others. Errors carry a status or a reason (`HTTP 500`, `timed out`), never a response body, a URL or a key. Secrets come from the environment and are never logged or returned. The first look at the chain only sets a starting point: old events are not replayed. The watcher polls (`NOTIFY_POLL_MS`, default 30 s), no WebSocket.

**Channels.** Each is on only when all of its settings are present (see `.env.example`).
- **Webhook** (`NOTIFY_WEBHOOK_URL`): Telegram (`https://api.telegram.org/bot<TOKEN>/sendMessage?chat_id=<ID>`, or add `NOTIFY_TELEGRAM_CHAT_ID`), Discord (the webhook URL from channel settings) or any JSON receiver. The format is picked from the host (`NOTIFY_WEBHOOK_FORMAT` overrides: `discord`, `telegram`, `generic`). The URL contains a token, so it is treated as a secret.
- **Email** through Resend (`RESEND_API_KEY`, `NOTIFY_EMAIL_FROM`, `NOTIFY_EMAIL_TO` up to 5 addresses). Each message carries an idempotency key, so a retry cannot send twice.
- **Web Push** (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`). Make the pair with `npm run vapid-keys` (writes them to a 0600 `.env`, prints only the public key) and set `VAPID_SUBJECT=mailto:you@example.com`. The web app subscribes with the public key from `GET /api/notify/config` and posts the subscription to `POST /api/notify/subscribe`. A subscription whose push service answers 404 or 410 is removed. Endpoints must be public https URLs, so a subscription cannot make the engine call an internal address. At most 20 subscriptions.

`link` in each message is `NOTIFY_APP_URL` plus `/` plus the screen name (`queue`, `activity`, `agents`, `vault`, `notifications`). The push payload also carries `screen` so the page can open the right view. The web app decides how those paths route.

`POST /api/notify/test` has its own limit of 5 per channel per hour, so it cannot be used to flood a channel. A channel that fails shows up in `failed` with its reason.


## Gasless relay (T2.18)

Private, same rules as the rest of the API. Off unless `RELAYER_KEY` is set (mock mode always has a throwaway one, labelled `simulated: true`).

- `POST /api/relay/pay` body `{ "intent": { owner, payee, amount, payeeNameHash, invoiceId, reasonHash, idempotencyKey, deadline }, "signature": "0x..65 bytes" }`. The agent signs the EIP-712 `PaymentIntent` (SDK `signPaymentIntent`, or `relayPay` to sign and post in one call). `vault` and `chainId` are optional and must equal the configured ones.
- Order of checks, nothing is sent until all pass: shape, target (any `to`, `target`, `data`, `calldata`, `value` or other vault is refused with `wrong_target`), deadline on chain time (at most `RELAYER_MAX_DEADLINE_SECONDS` ahead), signer recovery, signer is a live agent of the owner, receipt not already on chain (a replay returns `status: "duplicate"`, `sent: false`), hourly limits, `eth_call` dry run from the relayer address, gas balance.
- A payment the vault would block is dropped at the dry run with `422 blocked_preview` and the plain reason. No gas is spent and the intent is not consumed.
- 200 `{ status: "ok", outcome: "Executed" | "Pending" | "Blocked", receiptId, txHash, signer, relayer, gasPaidBy: "relayer" }`. 202 `status: "pending"` when the transaction is not mined within `RELAYER_WAIT_MS`: look it up by receipt id, never sign again for the same payment.
- Errors: 400 `invalid_request`, `bad_signature`; 403 `wrong_target`, `unknown_agent`; 422 `intent_expired`, `deadline_too_far`, `blocked_preview`; 429 `relay_limit`; 502 `rpc_unavailable`, `relay_failed`, `tx_reverted`; 503 `relayer_unfunded`.
- `GET /api/relay/status`: address, vault, limits, sends in the last hour, gas balance, and `holdsToken` with a warning if the relayer wallet holds the payment token (it should hold gas only).
- The key is read from `RELAYER_KEY` only, never logged, never in a response or the state file. Send limits are kept in the state file.
- Not verified live: nothing here reached the real vault or RPC. The fake chain implements `payBySig` with the same check order as the contract (expiry, then signature, then the same rules as `pay`).
