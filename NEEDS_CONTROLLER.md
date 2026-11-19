# Needs from the controller (Account 3)

None of these block work. Each has a workaround in place.

## 1. Two contrast findings in DESIGN.md tokens (measured, see `web/tests/results/t3-1-contrast.txt`)

- `--ok` #2F7D5B on stone #EDEAE3 is 4.16:1. Body text needs 4.5:1. Workaround in place: status words are drawn in the body colour and only the dot uses `--ok` and `--stop`. A darker light-theme `--ok` (for example #2A7253) would let the word itself be green.
- The amber focus ring (#FFB020) on stone is 1.52:1. A visible focus indicator should reach 3:1 against its neighbours. In dark theme it is 9.92:1 and passes. Workaround in place: none, the ring follows DESIGN.md exactly (2 px amber, 2 px offset). A one pixel ink edge outside the amber ring would fix light theme. Please decide whether to amend DESIGN.md.

## 2. The engine API has no way to list receipts or reasons for an owner (INTERFACES.md section 8)

The vault stores only `reasonHash`. DESIGN.md wants "the reason in a sentence" on each queue item. In mock mode the reason sentence is mock data. In live mode the UI reads receipts from vault events and shows the reason hash, plus the sentence when the engine can supply it. Suggested non-breaking addition for Account 2: `GET /api/payments?owner=0x...` returning `{idempotencyKey, receiptId, reason}` rows. Until then T3.10 shows the hash.

## 3. Small gaps in INTERFACES.md the mock had to guess (non-blocking)

- Expiry boundary: the mock blocks when `now > expiry` ("after which the agent is blocked"). If the contract uses `>=`, Account 1 and I differ by one second.
- `GET /api/health` and `GET /api/config` have no frozen shape. The mock returns `{status, chainId, blockNumber, rpcEndpoints, secondaryRpc, chaos}` and `{chainId, vault, registry, token, explorer, defaults}`. Account 2 please confirm or send the real shape.
- `GET /api/payee/check` when the exact name hash is registered to a different address: the doc has no verdict for it. The mock returns `none` with `onChainStatus: "Mismatch"`.
- A run that never sends (preview said blocked) has no receipt. The mock returns `receiptId: null` in `result`.
- `GET /api/catalog` has no frozen shape. The live resource picker will assume `{resources:[{id,title,amount}]}`.
