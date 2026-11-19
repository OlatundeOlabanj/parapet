# Needs from the controller (Account 3)

Nothing here blocks work. Items 1 to 3 were settled by INTERFACES.md 1.2 and DESIGN.md v1.2 and are now implemented.

## Settled and implemented

1. Contrast: `--ok` light is #2A7253 (4.81:1) and the focus ring has a 1 px ink outer edge in light theme. Measured in `web/tests/results/t3-1-contrast.txt`.
2. Receipts and reasons: `GET /api/payments?owner=` (T3.10 reads it in live mode).
3. Expiry boundary, `/api/health` and `/api/config` shapes, `/api/catalog` decimal amounts, `blocked_preview` run result, mismatch verdict: the mock follows all of them.

## Open

4. Two ambiguities, mock choices in brackets: `setAgent` on an agent key that already exists and is not revoked (mock replaces its rules); how the UI should find the payment key of a run for `GET /api/payments/:idempotencyKey` (UI assumes `keccak256(runId + ":step-1")`, the same derivation as the idempotency key vector).
5. T3.13 and T3.14 are in `docs/TASKS.md` for Account 3 but were not named in the last message. I will do them after T3.12 unless told otherwise.
