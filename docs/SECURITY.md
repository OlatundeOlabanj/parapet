# Security evidence (owner: controller)

Rows whose "Who" is Builder 1 were produced by the contract author in T1.14 and have not been re-run by the controller. Details and the findings list: `contracts/AUDIT_NOTES.md`.

Honest record of what has been checked on the contracts. Update it when something changes. Nothing here is an external audit.

## Checked so far

| Check | Who | Result | Date |
| --- | --- | --- | --- |
| Foundry tests on branch acc1/t1-5: per-reason block tests, approval queue, vector checks | Controller ran them | 125 passed, 0 failed (correction: this run did not yet include the fuzz, invariant and reentrancy tests, which arrived later in T1.6) | 18 Nov 2026 |
| Foundry tests after T1.6, T1.7 (shanghai), T1.9: adds reentrancy mock, deployer-power tests, odd tokens, invariants | Controller ran them | 153 passed, 0 failed on evm_version shanghai (Builder 1 reports 155, the difference is not explained yet) | 19 Nov 2026 |
| Full contract suite after the audit notes (PR 46) and the architecture pack, Foundry 1.9.0, solc 0.8.26, shanghai | Controller ran them | 157 passed, 0 failed in the Foundry 1.9.0 summary, which is 159 test functions (it counts the three invariant functions as one). Resolves the earlier 155 versus 153: they predate the four tests in `AuditNotes.t.sol` | 23 Nov 2026 |
| Slither 0.11.x, default detectors, on `AllowanceVault.sol` and `PayeeRegistry.sol` (OpenZeppelin excluded) | Controller | PayeeRegistry: 0 findings. AllowanceVault: 2 informational (block.timestamp comparisons for expiry, intentional and safe at second scale) and 1 informational (inline assembly inside OpenZeppelin SafeERC20) | 19 Nov 2026 |
| Manual read of `AllowanceVault.sol` against the frozen check order in INTERFACES.md 3.3 | Controller | Order matches. State is updated before the token transfer. Deposit credits only what the vault received. No function lets the deployer move owner funds | 18 Nov 2026 |
| Cancun-opcode scan (`tools/check-opcodes.mjs`), first on artifacts compiled for paris, then again on shanghai artifacts after T1.7 | Controller | paris: 21 artifacts, shanghai: 33 artifacts, 0 Cancun-only opcodes in both. Scanner tested: it flags MCOPY and ignores PUSH data. Builder 1 added a second scan for constructor code | 19 Nov 2026 |
| Foundry tests after T1.14 (payBySig, approval window, approval re-checks) | Builder 1 | **228 test functions pass.** Foundry 1.5.1 prints 228, Foundry 1.9.0 prints 226 because it counts a suite's 3 invariant functions as one test (both binaries run on the same code; this also explains the earlier 155 versus 153). 69 are new: 45 in `PayBySig.t.sol`, 24 in `ApprovalHardening.t.sol`. Four existing tests changed on purpose: the three pinned audit tests now assert the fixed behaviour, and `test_approve_afterExpiryStillWorks_ownerDecidesNow` approves inside the window | 24 Nov 2026 |
| Mutation checks of the T1.14 logic: 15 deliberate breaks, each applied alone to the vault source | Builder 1 | Every break turned between 1 and 33 tests red, none went unnoticed (deadline, high-s, each signed field, chain id, vault address, reentrancy guard, signer, window length, allowlist, registry, reject). Table in `contracts/AUDIT_NOTES.md`. Done by hand, not by a mutation tool | 24 Nov 2026 |
| Slither 0.11.6, 102 detectors, `contracts/src`, after T1.14 | Builder 1 | 0 high, 0 medium, 4 low (the `timestamp` detector in `payBySig`, `approvePayment`, `_validate`, `_evaluate`: deadlines and windows are time rules by definition), 3 informational (the names `DOMAIN_SEPARATOR` and `APPROVAL_WINDOW`, which the EIP-712 convention and INTERFACES 1.6 dictate). One `unused-return` on `ECDSA.tryRecover` is switched off in the code with a comment: its third value only feeds the library's own revert messages | 24 Nov 2026 |
| Cancun-opcode scan after T1.14 (controller tool plus the creation-code and evmVersion companion) | Builder 1 | 38 artifacts, 0 with Cancun-only opcodes, 67 artifacts compiled for shanghai. A first run flagged a test contract: its ethers signature was stored as a raw byte literal and two of those data bytes looked like `TSTORE` and `BLOBBASEFEE`. The offsets were inside the blob, the production bytecode was scanned separately and is clean, and the test now uses constants | 24 Nov 2026 |
| Integration tester against the new contracts (cases C00, C01, C08) | Builder 1 | 3 PASS with the unchanged engine, merchant and SDK. `payBySig` itself is not yet used by the engine, so it has no integration case | 24 Nov 2026 |

## Design choices that reduce risk

- Revoke is permanent. A revoked key cannot be set again.
- `pay()` never reverts for rule violations by a configured agent. It records a block reason instead, so an attacker gains no retry information from reverts.
- The registry and token addresses are immutable.
- Approval is possible for 24 hours after a payment was queued (`APPROVAL_WINDOW`). After that it reverts `ApprovalExpired`, and the owner can still reject. At approval the vault re-checks revocation, the payee allowlist, the registry record, the daily budget and the balance. Rejecting is never blocked.
- `payBySig` lets the agent sign a payment (EIP-712, domain name "Parapet", version 1, chain id and vault address) and any relayer submit it. The relayer has no rights. Wrong signer, wrong chain or vault, any changed field, an expired deadline, a malformed or high-s signature: all refused. A signature is checked against the same rules as `pay()`, and a blocked intent is not consumed. A signed intent is a bearer authorisation until its deadline, so deadlines should be short; revoking the agent ends every outstanding one.

## Not covered

- No external audit.
- Slither default detectors only. No Echidna, no formal verification, no automated mutation testing (Builder 1 did mutation checks by hand: the 15 breaks above, and earlier ones on the budget, duplicate-key, registry and reentrancy logic). No external audit of `ECDSA` or any OpenZeppelin code used by `payBySig`.
- Fee-on-transfer and rebasing tokens are only partly handled (deposit credits the received amount). The vault is built for tUSD8 only.
- Testnet only. Not for real funds.

## Reproduce Slither

Copy `contracts/src` and the OpenZeppelin folder into a clean folder with no `foundry.toml`, then run Slither with `--compile-force-framework solc --solc <solc 0.8.26> --solc-args "--evm-version shanghai" --exclude-dependencies`.

Builder 1 ran it a simpler way on the real project layout (Foundry mode): `slither . --compile-force-framework foundry --foundry-out-directory contracts/out --filter-paths "contracts/lib|contracts/test|contracts/script|contracts/examples"`.
