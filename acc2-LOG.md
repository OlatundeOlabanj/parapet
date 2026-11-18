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
