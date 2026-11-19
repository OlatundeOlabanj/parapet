# Security evidence (owner: controller)

Honest record of what has been checked on the contracts. Update it when something changes. Nothing here is an external audit.

## Checked so far

| Check | Who | Result | Date |
| --- | --- | --- | --- |
| Foundry tests (125 on branch acc1/t1-5) including per-reason block tests, fuzz, invariants, reentrancy mock | Controller ran them | 125 passed, 0 failed | 18 Nov 2026 |
| Slither 0.11.x, default detectors, on `AllowanceVault.sol` and `PayeeRegistry.sol` (OpenZeppelin excluded) | Controller | PayeeRegistry: 0 findings. AllowanceVault: 2 informational (block.timestamp comparisons for expiry, intentional and safe at second scale) and 1 informational (inline assembly inside OpenZeppelin SafeERC20) | 19 Nov 2026 |
| Manual read of `AllowanceVault.sol` against the frozen check order in INTERFACES.md 3.3 | Controller | Order matches. State is updated before the token transfer. Deposit credits only what the vault received. No function lets the deployer move owner funds | 18 Nov 2026 |
| Cancun-opcode scan (`tools/check-opcodes.mjs`) on all Foundry artifacts compiled for paris | Controller | 21 artifacts, 0 Cancun-only opcodes. Scanner tested: it flags MCOPY and ignores PUSH data | 19 Nov 2026 |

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
