# Slither report

Tool: Slither 0.11.6, 102 detectors, 15 contracts analysed (`contracts/src/`, interfaces included; `contracts/lib`, tests and scripts excluded).
Compiler: solc 0.8.26 (static binary from the ethereum/solidity release), `evm_version = "shanghai"` from `foundry.toml`.
Command, from the repo root after `forge build`:

```
pip install slither-analyzer --break-system-packages
slither . --foundry-out-directory contracts/out --filter-paths "contracts/lib|contracts/test|contracts/script"
```

Result: **22 findings, 1 High, 5 Medium, 10 Low, 6 Informational. 0 are real vulnerabilities.** Nothing was changed in any contract. `AllowanceVault.sol` is untouched. `PayeeKeyAttestor.sol` is not deployed and could be changed, but no finding needs it (see 7).

Verdict words: **false positive** = the detector's pattern is there but the risk is not; **informational** = true statement, by design, no action; **real, minor** = true and worth knowing, harmless today.

## Findings

| # | Detector | Severity | Where | Verdict | Why |
|---|---|---|---|---|---|
| 1 | encode-packed-collision | High | `PayeeKeyAttestor._verify` L119-122 | **false positive** | `abi.encodePacked(publicKey, signature, digest)` is the collision pattern only when the boundary between two dynamic values can move. Here `attest` rejects any input whose lengths are not exactly 1952 and 3309 bytes (`BadLength`, L89) before `_verify` can run, and `_verify` is private. The boundary is fixed. The raw concatenation is also the exact input layout the ML-DSA-65 verifier expects, so a padded encoding would break it. |
| 2 | incorrect-equality | Medium | `PayeeKeyAttestor.attestationOf` L132 `att.keyHash == bytes32(0)` | **false positive** | The detector warns about strict equality on balances or time, where an attacker can nudge a value. This compares a hash to the zero "not set" marker. |
| 3 | incorrect-equality | Medium | `PayeeKeyAttestor.attestationOf` L134-135 `active == att.keyHash && ...` | **false positive** | Equality of two key hashes is exactly the intended check ("the key in force is still the key that was attested"). Not a balance or a time. The time part uses `>=` and `<`. |
| 4 | uninitialized-local | Medium | `PayeeKeyAttestor.attest` L93 `n` | **false positive** | `n` is a memory struct. Solidity zero-initialises it, and `payee`, `keyHash`, `notBefore`, `notAfter`, `attestedAtBlock`, `attestedAt` are all set before it is stored (L93-110). |
| 5 | unused-return | Medium | `PayeeKeyAttestor._checkCommitted` L114 | **informational** | `keyOf` returns five values; only `active` is needed. The ignored ones are `pending`, `pendingAt`, `committedAt`, `locked`, which this check does not depend on. |
| 6 | unused-return | Medium | `PayeeKeyAttestor.attestationOf` L133 | **informational** | Same call, same reason. |
| 7 | missing-zero-check | Low | `PayeeKeyAttestor` constructor `verifier_` L63-66 | **real, minor** | A zero verifier address is accepted. It fails closed: a staticcall to address 0 succeeds with empty output, `out.length != 32` then reverts `SignatureRejected`, so no attestation can ever be stored. It cannot be used to forge one. It would only waste a deployment. A one line `require` could be added in the not yet deployed file; not done because it changes bytecode and the deploy script passes a real address. |
| 8 | timestamp | Low | `AllowanceVault._evaluate` L490-524 (`block.timestamp > a.rules.expiry`) | **informational** | Agent expiry is meant to use chain time. A validator can move a timestamp by seconds. Expiries are set in hours. |
| 9 | timestamp | Low | `AllowanceVault._approve` L339-365 (`block.timestamp > createdAt + APPROVAL_WINDOW`) | **informational** | 24 hour approval window. A seconds-scale shift does not matter. |
| 10 | timestamp | Low | `AllowanceVault._withdraw` L112-120 (`amount > bal`) | **false positive** | The flagged comparison is a balance check, not a time check. The detector's "dangerous comparisons" list can include any comparison it finds near time use in the call tree; this one is `amount > bal`, which does not depend on time. |
| 11 | timestamp | Low | `AllowanceVault._validate` L480-485 (`rules.expiry <= block.timestamp`) | **informational** | Rejects rules already expired when set. Intended. |
| 12 | timestamp | Low | `AllowanceVault.payBySig` L208-220 (`block.timestamp > deadline`) | **informational** | Signature deadline. Intended. |
| 13 | timestamp | Low | `PayeeKeyAttestor.attestationOf` L132-135 | **informational** | Validity window of an attestation. Intended. |
| 14 | timestamp | Low | `PayeeKeys._settle` L112-118 (`block.timestamp >= k.pendingAt`) | **informational** | Key change delay (`CHANGE_DELAY`). Long, so seconds do not matter. |
| 15 | timestamp | Low | `PayeeKeys.keyOf` L98-110 | **informational** | Same delay check, in the view. |
| 16 | timestamp | Low | `PayeeKeyAttestor.attest` L82-111 (`block.timestamp < notBefore || >= notAfter`) | **informational** | Statement must be current when submitted. Intended. |
| 17 | low-level-calls | Informational | `PayeeKeyAttestor._verify` L120 `verifier.staticcall` | **informational** | The ML-DSA-65 verifier is called by raw staticcall because it takes raw bytes, not an ABI call. The result is checked: `ok`, output length 32 and value 1, else `SignatureRejected`. It is a staticcall, so it cannot change state or re-enter. |
| 18 | missing-inheritance | Informational | `PayeeKeys` should inherit `IPayeeKeysView` | **informational** | `PayeeKeys` has the same `keyOf` signature but does not declare the interface. Works (the attestor reads it), only a style point. |
| 19 | naming-convention | Informational | `IAllowanceVault.DOMAIN_SEPARATOR()` L265 | **informational** | Name fixed by EIP-712 convention, tools expect it. |
| 20 | naming-convention | Informational | `AllowanceVault.DOMAIN_SEPARATOR()` L434-436 | **informational** | Same. |
| 21 | naming-convention | Informational | `PayeeKeys.CHANGE_DELAY` L24 | **informational** | Constant in upper case, normal. |
| 22 | naming-convention | Informational | `IAllowanceVault.APPROVAL_WINDOW()` L262 | **informational** | Constant getter in upper case, normal. |

Numbering follows the order Slither printed them. All 22 are listed.

## What this does and does not show

- No reentrancy, unchecked transfer, arbitrary send, delegatecall, selfdestruct, or access control findings were reported for `AllowanceVault`.
- A clean Slither run is not an audit. It does not know the business rules (allowlists, budgets, hash lock); the 187 attempt corpus (`integration/attack-corpus.sh`) and the Foundry tests cover those.
- The two findings that are true but minor are 5 and 6 (ignored return values) and 7 (zero verifier address, fails closed).

Made by TJS Code
