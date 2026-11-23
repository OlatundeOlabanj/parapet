# Security evidence (owner: controller)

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

## Design choices that reduce risk

- Revoke is permanent. A revoked key cannot be set again.
- `pay()` never reverts for rule violations by a configured agent. It records a block reason instead, so an attacker gains no retry information from reverts.
- The registry and token addresses are immutable.
- Approval re-checks revocation, budget and balance at approval time.

## Not covered

- No external audit.
- Slither default detectors only. No Echidna, no formal verification, no mutation testing.
- Fee-on-transfer and rebasing tokens are only partly handled (deposit credits the received amount). The vault is built for tUSD8 only.
- Testnet only. Not for real funds.

## Reproduce Slither

Copy `contracts/src` and the OpenZeppelin folder into a clean folder with no `foundry.toml`, then run Slither with `--compile-force-framework solc --solc <solc 0.8.26> --solc-args "--evm-version paris" --exclude-dependencies`.
