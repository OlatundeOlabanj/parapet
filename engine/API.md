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
| `GET /api/payee/check?name=...&address=0x...` | 200 verdict | 503 `registry_not_configured` when no registry is set. |
| `POST /api/chaos` | 200 `{enabled, mode, simulated: true}` | Simulation inside our engine. Not a real outage. |
| `GET /api/proof` | 200 proof feed | Public, no login. Latest result of each of the five attacks plus the last 20 executed and blocked receipts with transaction hashes and explorer links. Receipts are read from chain events in chunks of at most 1,000 blocks, so they survive engine restarts. See below. |
| `GET /api/redteam/attacks` | 200 `{attacks:[{id,title,description,expectedReason,simulated}]}` | Fixed order. |
| `POST /api/redteam/run` | 200 result | See `docs/INTERFACES.md` 8.7. 501 `not_available` if the runner is not attached. |
| `POST /api/agent/runs` | 202 `{runId, status}` | 501 `not_available` if the runner is not attached. |
| `GET /api/agent/runs/:runId` | 200 run | 404 `not_found`. |

## Fields beyond the doc (additive)

- Payment view: `finality` (`seen` after the vault event is read, `final` when the `finalized` tag or N confirmations say so), `adopted: true` when the engine found the payment already on chain and sent nothing, `simulated: true` when a chaos failure was injected, `error` when `failed`.
- `paymentStatus` can also be `Rejected` (the owner rejected a pending payment) for an adopted receipt.
- Payment list rows: `txHash` (for explorer links). `status` is `Executed`, `Pending`, `Blocked`, `Rejected`, or for payments only the engine knows about `InFlight` or `Failed` (then `reason` carries the error). `idempotencyKey` is `null` for an Executed row the engine has no record of, because the vault event does not carry the key.
- `GET /api/redteam/attacks`: each attack has `simulated: true` on a mock backend.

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
