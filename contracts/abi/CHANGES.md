# ABI changes in T1.14 (AllowanceVault)

Computed by building main (`cd66b79`) and this branch and diffing the two ABIs: **39 entries became 45. Six were added. Nothing was removed and nothing that existed changed** (same signatures, same events, same return types, same check order, same receipt format and receipt id). `PayeeRegistry` is unchanged.

Regenerate or verify the files in this folder with `bash contracts/script/export-abi.sh` and `bash contracts/script/export-abi.sh --check`.

## The six additions, in the format sdk/src/abi.js and web/js/abi.js use

`REQ` is the same constant both files already have: `(address owner,address payee,uint128 amount,bytes32 payeeNameHash,bytes32 invoiceId,bytes32 reasonHash,bytes32 idempotencyKey)`.

```js
`function payBySig(${REQ} req, uint256 deadline, bytes signature) returns (bytes32 receiptId, uint8 status, uint8 reason)`,
`function DOMAIN_SEPARATOR() view returns (bytes32)`,
`function APPROVAL_WINDOW() view returns (uint256)`,
`error SignatureExpired()`,
`error BadSignature()`,
`error ApprovalExpired()`,
```

(`web/js/abi.js` writes the same strings with `' + REQ + '` instead of `${REQ}`.) The engine re-exports the SDK's lists, so it needs no edit of its own. The ready-made lines for every entry are in `AllowanceVault.human.txt`, the JSON ABI is `AllowanceVault.json`.

## Behaviour changes that are not ABI changes

`approvePayment(receiptId)` now checks, in this order: receipt exists and belongs to the caller (`UnknownReceipt`), is pending (`NotPending`), is not older than 24 hours (**`ApprovalExpired`**, new), agent not revoked, payee still on the allowlist, registry record still matches the payee address, daily budget, balance.

- `ApprovalBlocked(uint8 reason)` can now carry reason **5** (`PayeeNotAllowed`), **6** (`PayeeNotRegistered`) and **7** (`PayeeNameMismatch`) as well as 1, 9 and 10 as before. Any message table that maps approval failures only to those three needs the other three. The existing `BLOCK_MESSAGES` already have text for them.
- The 24 hours run from the receipt's `createdAt`, which `getReceipt` already returns. A pending payment can be approved while `block.timestamp <= createdAt + APPROVAL_WINDOW()`.
- `rejectPayment` is unchanged and is never blocked by the window or by any of the new checks.
- `pay()` and `previewPay()` are unchanged.

## payBySig, for the SDK and engine (Account 2)

- The agent signs; any relayer submits and pays the gas. The relayer (`msg.sender`) has no rights and is not recorded. The receipt's `agent` and the events' `agent` are the signer.
- Typed data: `payment-intent.eip712.json` in this folder. Domain `name "Parapet"`, `version "1"`, the chain id, `verifyingContract` = the vault. Message fields in this order: owner, payee, amount (uint128), payeeNameHash, invoiceId, reasonHash, idempotencyKey, deadline (uint256). With ethers: `wallet.signTypedData(domain, types, value)`. The signature must be 65 bytes (r, s, v) with a low s. ethers produces that.
- `deadline` is a Unix time in seconds. `block.timestamp > deadline` reverts `SignatureExpired`. Use a short deadline (the engine default of 120 seconds is fine). Anyone who holds a signed intent can submit it until then.
- Reverts (the relayer should `eth_call` first so it never pays for these): `SignatureExpired`, `BadSignature` (wrong length, bad v, zero signer, high s), `UnknownAgent` (the signature is valid but the signer is not a configured agent of `req.owner`, **which is also what any changed field or a wrong chain or vault looks like**, because the changed data recovers a different, unknown address).
- Not reverts: a rule violation by a configured agent returns `status None` with a reason and emits `PaymentBlocked`, exactly like `pay()`. The intent is **not consumed**: the same signature can be submitted again until its deadline, for example after the owner raises a cap. An already executed intent submitted again comes back `DuplicateKey` (blocked, no second payment).
- Gas: for the same payment `payBySig` used 295,139 gas against 288,067 for `pay()` in the test run, paid by the relayer.
- Idempotency keys are still one namespace per owner. Put the agent address into the key derivation (audit finding 2).

## Suggested plain messages for the new errors (Account 2 SDK, Account 3 web)

| Error | Message for a person |
|---|---|
| `ApprovalExpired` | This payment waited more than 24 hours for approval, so it can no longer be approved. Reject it, and ask the agent to pay again if it is still needed. |
| `SignatureExpired` | The agent's signed payment request ran out of time before it was sent. The agent has to sign a new one. |
| `BadSignature` | The signature on the payment request is not valid. Nothing was sent. |

## For the web app (Account 3)

- Show a countdown from `createdAt + 24 hours` on each pending payment. After it, hide or disable Approve, keep Reject.
- An approval can now fail because the payee was removed from the allowlist or the name changed hands after the payment was queued (`ApprovalBlocked` with reason 5 or 7). Say which, and offer Reject.
- `DOMAIN_SEPARATOR()` and `APPROVAL_WINDOW()` are views, no need to hard code 24 hours.


## 27 Nov 2026: hash lock rework (branch t1-15-hash-lock)

Added: `setAgentWithCode`, `updateRulesWithCode`, `setPayeeAllowedWithCode`, errors `LastCodeReserved`, `AnchorReused`, `BadHashProof`. Changed: `setHashLock` has a fifth argument `bytes32 proof`. Behaviour: with a lock on, `withdraw`, `setAgent`, `updateRules` and `setPayeeAllowed(true)` revert `HashLockRequired`. See docs/INTERFACES.md 1.18.1.
