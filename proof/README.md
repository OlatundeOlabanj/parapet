# Proof

`redteam-latest.json` is written by the engine after every red team run against the **live** testnet vault. It holds the latest result of each of the five attacks: the expected block reason, whether it passed, the transaction hash and the explorer link. `passed` is true only when the engine re-read that transaction from the chain and found a `PaymentBlocked` event with exactly the expected reason.

- Commit it after a live run so anyone can read it on GitHub with no wallet and no login. The same data is served live at `GET /api/proof` on a running engine, together with the last 20 receipts read from chain events.
- A mock (simulated) engine writes `redteam-latest.mock.json` instead. That file is git-ignored and labelled `simulated: true`. It is never evidence.
- Set `PROOF_DIR` to write somewhere else (the Docker image uses `/data/proof`).
- The file contains no keys. Addresses and transaction hashes are public chain data.
