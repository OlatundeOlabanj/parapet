# Payment state machine: every path and the test that covers it

States: `created`, `signed`, `broadcast`, `pending`, `replaced`, `mined`, `confirmed`, `failed`. A payment record also carries attempts, each one `signed`, `broadcast`, `pending`, `replaced`, `mined`, `failed` or `abandoned`.
Tests are in `test/engine.test.js` (E), `test/exactly-once.test.js` (X), `test/failure-paths.test.js` (F), `test/finality.test.js` (N), `test/chaos.test.js` (C).

## Before anything is signed

| Path | Result | Test |
| --- | --- | --- |
| Bad input | `invalid_request`, nothing queued | E input validation |
| Same key, different payment | `idempotency_conflict` 409 | E same key different payment |
| `estimateGas` reverts (not an agent) | `failed`, `vault_reverted`, nothing sent | E key not an agent |
| RPC timeouts on `estimateGas`, `getFeeData`, `getTransactionCount`, a few times | retried, paid once | F RPC timeouts on ... before signing (3 tests) |
| Same three down for good | `failed`, `rpc_unreachable`, nothing sent, no nonce used, a retry works | F ... down for good (3 tests) |
| Node reports no gas price | `failed`, `no_fee_data` | F no gas price |
| Signing throws | `failed`, `engine_error`, nonce given back | F signing failure (**bug fixed**) |
| Any other exception inside the engine | that payment fails, process keeps going, no unhandled rejection | F unexpected exception |

## Sending

| Path | Result | Test |
| --- | --- | --- |
| Normal send | `signed`, `broadcast`, `pending` | E happy path |
| Node says "already known" (recovered `signed` attempt the node already has) | treated as sent, one payment | F restart signed, node already has it |
| Lost response after the node took it / before it did | receipt lookup, then same bytes resent, one payment | X lost response (3 tests), C chaos |
| Node refuses for gas (insufficient funds) | `failed`, `insufficient_gas`, nonce freed | E rejected for gas |
| Node refuses for another reason (intrinsic gas, size, gas limit) | `failed`, `rejected_by_node`, nonce freed | F definitive refusal (**bug fixed**) |
| A refused payment while a later nonce is live or reserved | a zero value self transfer fills the hole so the later payment is not stranded | F refused payment with a later one pending (**bug fixed**) |
| Send keeps failing (`rpc_unreachable`) with the signed transaction possibly in the pool | attempt `abandoned`, a cancel (self transfer, fee 25 percent above) replaces it or fills the hole, a retry pays once | F sending keeps failing, F may be in the pool (**bug fixed**) |
| Retry whose nonce is still held by an abandoned transaction | outbids it like a replacement | F outbids (**bug fixed**) |
| Nonce too low, our own original mined first | confirmed, replacement shown `replaced` | F nonce too low original mined |
| Nonce too low, someone else used it | `failed`, `nonce_conflict`, a resubmit takes the next free nonce | F nonce_conflict |
| Receipt for the key already on chain | adopted, nothing sent (`adopted`) | X adopt (3 tests) |
| Receipt for the key belongs to a different payment | `failed`, `key_in_use` | X key already used for a DIFFERENT payment |
| Two engines race on one key | the vault blocks the second as `DuplicateKey`, money moves once | X contract is the final guard |

## Waiting and replacing

| Path | Result | Test |
| --- | --- | --- |
| Stuck: replaced at the same nonce, 12 percent or more higher | `replaced`, then `mined` | E stuck (legacy, eip1559, gas spike) |
| Node wants a bigger bump | fee raised again from the rejected one until accepted | F bigger replacement bump |
| Node never accepts the bump | `failed`, `replacement_rejected`, four tries | F never accepts the bump |
| Replacement cannot be paid for, or is refused | original keeps waiting, nonce NOT freed | F replacement that cannot be paid for (**bug fixed**), F replacement refused |
| Too many replacements | `failed`, `gave_up` | E keeps raising the fee up to the limit |
| Too long without mining | `failed`, `gave_up` ("not mined in time") | F stuck longer than giveUpAfterMs |
| Evicted from the pool | replaced when stale, still pays once | F evicted from the pool |
| Timeouts on `getTransactionReceipt`, `getTransaction`, `getBlockNumber`, `getBlock` | retried, no resend | F transient timeouts (4 tests) |
| Dead RPC while waiting | `failed`, `rpc_unreachable`, "may or may not have been sent" | X dead RPC |
| Resubmit of a payment that failed while waiting, transaction still live | the same transaction is resumed, fresh give-up and stuck clocks | X resubmitting resumes, F resumed with a fresh clock (**bug fixed**) |

## After it is mined

| Path | Result | Test |
| --- | --- | --- |
| Executed, Pending, Blocked | read from the vault event, cross-checked with `getReceipt` | E, X |
| Mined but reverted | `failed`, `tx_reverted`, attempt shown `mined` | F reverted |
| Mined, no payment event | `failed`, `no_payment_event` | F no payment event |
| Event and receipt disagree | `failed`, `state_mismatch` | F event and receipt disagree |
| Finality: tag moves, tag missing, tag stuck, fallback configurable, fallback 0 | `seen` then `final` | N (9 tests) |

## Restarts

| State at the crash | Result | Test |
| --- | --- | --- |
| `created` | signed and sent once | F restart created |
| `signed`, not sent | same bytes sent, one payment | E crash between signing and broadcasting |
| `signed`, node already has it | "already known", one payment | F restart signed, node has it |
| `broadcast` / `pending` | waits for the same transaction | E restart (3 tests) |
| `replaced` | waits for both attempts | F restart replaced |
| `mined`, waiting for finality, Executed or Blocked | finished from the mined receipt, **no second transaction** | F restart mined, 2 tests (**bug fixed**) |
| `mined` but the receipt is gone (reorg) | treated as sent again | F reorg |
| A hole left below a live transaction | filled on `recover()` | F hole left by a crash |
| `confirmed` or `failed` | ignored by `recover()` | F recover ignores |

## Known limits

- The cancel and hole fillers are best effort: if the process dies in the second between deciding and sending one, the next `recover()` looks for holes and fills them, but a payment above a hole waits until then.
- A transaction that was mined but whose attempt was abandoned is found by resubmitting the same key (the engine reads the vault receipt first). A **Blocked** payment leaves no vault receipt, so a blocked one is simply resubmitted as a new attempt.
- Nothing here has run against a real node. The mock models common node behaviour. Error wording for "already known", "nonce too low" and "underpriced" is matched by pattern.
