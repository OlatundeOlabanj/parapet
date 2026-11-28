# parapet-sdk

Small ESM package (ethers v6) for paying through a Parapet vault. Hash names, build and preview a payment, send it, wait for the real outcome, and explain a block in plain words.

The vault, not this package, enforces the rules. A payment that breaks a rule is not an error: the vault records a block with a reason and the transaction still succeeds. That is why you wait for the **vault's event**, not for "transaction succeeded".

## Install

```
npm install parapet-sdk ethers
```

Inside this repository: `cd sdk && npm install`.

## Five minute quickstart

Runs against the SDK's simulated chain, nothing is sent anywhere:

```
npm run quickstart
```

```js
import { Wallet } from 'ethers';
import { MockProvider } from 'parapet-sdk/mock';
import { buildPayment, previewPay, pay, waitForReceipt } from 'parapet-sdk';

// 1. Build: checks the input, hashes the name and the reason, makes an idempotency key.
const payment = buildPayment({ owner, payee, amount: '250000', payeeName: 'Acme Data Ltd', reason: 'market brief' });

// 2. Preview: ask the vault what it would do. Free, sends nothing.
const preview = await previewPay({ provider, vault, agent: agent.address, payment });
console.log(preview.allowed, preview.explanation);

// 3. Pay: one transaction from the agent key.
const sent = await pay({ signer: agent, vault, chainId, payment });

// 4. Wait: Executed, Pending (needs the owner) or Blocked, read from the vault's own event.
const result = await waitForReceipt({ provider, vault, chainId, txHash: sent.txHash, payment });
console.log(result.outcome, result.explanation);
```

The full runnable version is `examples/quickstart.js`. It pays a registered merchant, then tries a look-alike name and an amount over the cap, and prints the plain explanation of each block.

To use a real network swap `new MockProvider()` for `new JsonRpcProvider(RPC_URL)`. The owner's setup (deposit, agent rules, allowlist) is done by the owner in the Parapet app.

## API

All amounts are whole base units as strings or bigints (tUSD8 has 6 decimals, `"250000"` is 0.25). Floats are refused.

| Function | What it does |
| --- | --- |
| `normalizeName(name)`, `nameHash(name)` | The shared name rule: NFKC, lowercase, trim, collapse spaces, then keccak256 of the UTF-8 bytes. Cyrillic look-alikes are NOT folded, on purpose. |
| `buildPayment(input)` | Validates and completes a payment. Returns a `Payment`. Throws `ParapetError` (`invalid_request`). No network. |
| `previewPay({provider, vault, agent, payment})` | Dry run. Returns `{status, reason, allowed, needsApproval, explanation}`. Throws `agent_not_set_up` if the key is not an agent of the owner. |
| `pay({signer, vault, chainId, payment})` | Sends the payment. Returns `{txHash, receiptId, idempotencyKey}`. |
| `waitForReceipt({provider, vault, chainId, txHash, payment})` | Waits to be mined, reads the outcome from the event, cross checks the receipt. Returns `{outcome, blockReason, explanation, receiptId, txHash, blockNumber}`. |
| `getReceipt({provider, vault, receiptId})` | Reads a receipt by id. |
| `explainBlock(reason)` | The plain sentence for one of the ten block reasons. |
| `idempotencyKeyFor(runId, step)`, `receiptIdFor(...)`, `reasonHash(text)` | Key helpers. The receipt id is known before anything is sent. |
| `VAULT_ABI`, `REGISTRY_ABI`, `BLOCK_REASON`, `PAYMENT_STATUS` | ABIs and enum names, checked against the Solidity interface files by the tests. |
| `parapet-sdk/mock` | `MockProvider`, `MockVault`, `MockRegistry`: a simulated chain for tests and demos. Not a chain. |

## Retries and reading logs

- `previewPay`, `getReceipt` and `waitForReceipt` retry a connection reset on their reads (up to 4 tries, backoff 250, 500, 1000 ms). Pass `retry: false` to turn it off or `retry: {attempts, baseMs, sleep}` to tune it. **`pay` is never retried**: a cut-off send is ambiguous, and a blind second send is a second transaction. Reuse the idempotency key instead.
- `retryingProvider(provider)` wraps any ethers provider so every read retries and sends pass through untouched. `retry(fn, opts)` and `isTransientError(e)` are exported.
- `new LogReader({rpc, explorerUrl})` reads long log histories from the explorer first, the newest blocks over RPC, and falls back to RPC in chunks of at most 1,000 blocks. See `engine/API.md` for the exact rules.

## Payee Shield

`shieldCheck(address, context)` is a pure, synchronous check of an address before money moves. Give it what you know (`registry`, `allowlist`, `known`, `history`, `owner`, `name`) and it returns `{verdict, flags, sentence, lookalikeOf, poison, coverage, notes}`. Flags: `registry_match`, `lookalike`, `zero_value_poison`, `unknown` (plus `name_mismatch`, `zero_address`). A source you leave out is reported in `coverage` and `notes`, never assumed. `explainShield(key)` and `SHIELD_MESSAGES` hold the ten plain sentences, `diffDigits` and `isLookalike` are exported for showing two addresses side by side, and `parapet-sdk/mock` has `lookalikeAddress` and `transferLog` fixtures. The engine serves it at `GET /api/shield/check` (see `engine/API.md`).

## Notification words

`notificationText(kind, data)` returns `{title, body, screen}` in plain words for `approval_needed`, `payment_blocked`, `key_expiring`, `vault_low`, `tx_failed` and `test`. Amounts are tUSD8 with the payee's name, block reasons come from `explainBlock`, and a title never contains a hash or a full address.

## One key per logical payment

The idempotency key is how the vault refuses to pay twice. Keep the key from `buildPayment` and reuse it if you retry. If you build a payment again without a key you have made a **new** payment. For crash safety, gas replacement and "exactly once" across restarts, use the Parapet engine (`engine/`), which is built on this package.

## Tests

```
npm test
```
