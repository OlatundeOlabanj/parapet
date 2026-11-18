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
