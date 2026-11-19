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

## T2.3 follow-up (INTERFACES 1.3): legacy tx default, seen and final

- `txType` option: `legacy` (type 0, default, QDay's proven path) or `eip1559`. Replacement stays 12 percent or more in both.
- Finality: after a transaction is mined the engine reads the vault event and sets `finality: "seen"` (state `mined`). It sets `finality: "final"` and state `confirmed` when the `finalized` block tag reaches the mined block (auto mode), otherwise after N confirmations (`confirmations`, default 2). If the tag is unsupported, or has not advanced after `finalityFallbackMs` (default 120 s), it counts confirmations instead, so a payment never hangs on an unverified tag.
- `engine.finalityInfo()` reports which method is in use and says the finalized tag is unconfirmed. It will be shown in `/api/config`.
- The mock RPC gained `getBlock` with a configurable finalized lag.
- Revert message now also mentions a failing token transfer, which the real vault can cause.
- Engine suite: 68 of 68.
