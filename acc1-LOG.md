# acc1-LOG (Builder 1, contracts)

Newest entries at the bottom. Real output only.

## Environment (session 1, 2026-11-18)

- Sandbox cannot reach the testnet RPC (`https://rpc-test.qday.info`, curl returned no HTTP response). Deploy and live steps are written as owner commands.
- Foundry 1.5.1-stable, solc 0.8.26 (static binary from the Solidity GitHub release), OpenZeppelin v5.1.0, forge-std v1.9.7.
- Dependencies live in `contracts/lib` (git ignored). Install with `bash contracts/install-deps.sh`.

## T1.1 Foundry project

`foundry.toml` at repo root: solc 0.8.26, evm_version paris, optimizer 200 runs, remappings for OpenZeppelin and forge-std.

```
$ forge build
Compiling 2 files with Solc 0.8.26
Solc 0.8.26 finished in 8.74ms
Compiler run successful!
```

## T1.2 PayeeRegistry

`contracts/src/PayeeRegistry.sol`, tests in `contracts/test/PayeeRegistry.t.sol`.
Choices not fixed by the interface: EmptyName is raised for a zero hash or an empty displayName; NotNameOwner is checked before ZeroAddress; transfer to self is allowed and harmless.

```
$ forge test --match-contract PayeeRegistryTest
Suite result: ok. 20 passed; 0 failed; 0 skipped; finished in 54.97ms (54.49ms CPU time)

Ran 1 test suite in 58.45ms (54.97ms CPU time): 20 tests passed, 0 failed, 0 skipped (20 total tests)
```

## T1.3 AllowanceVault part 1

`contracts/src/AllowanceVault.sol`: deposit, withdraw, setAgent, updateRules, revokeAgent, setPayeeAllowed, all views, previewPay. `pay`, `approvePayment`, `rejectPayment` are stubs that revert NotImplemented in this PR (the contract must be concrete for tests). Tests: `contracts/test/AllowanceVault.t.sol`, fixture `contracts/test/VaultBase.sol`, mock `contracts/test/mocks/MockERC20.sol`.
Choices the interface leaves open: expiry blocks when now is strictly greater than expiry; setAgent on a live agent replaces its rules; setPayeeAllowed needs an existing agent; constructor rejects zero addresses with a ZeroAddress error that is not in the interface.
The receiptId test vector from test-vectors.json passes (vault code etched at the fake vault address, chain id 44005).

```
$ forge test --match-contract AllowanceVaultTest
Suite result: ok. 40 passed; 0 failed; 0 skipped; finished in 2.69ms (1.49ms CPU time)
Ran 1 test suite in 4.65ms (2.69ms CPU time): 40 tests passed, 0 failed, 0 skipped (40 total tests)
```

## T1.4 pay()

`pay()` implemented with the frozen order (shared `_evaluate` with previewPay). 41 tests in `contracts/test/AllowanceVaultPay.t.sol`: all 10 block reasons, UnknownAgent revert, 9 order-precedence tests, key not consumed by a block, Pending moves nothing and reserves nothing, UTC day reset (exact midnight, last second, fixed not rolling, per agent), expiry boundary, receiptId vector produced by a real pay() at the vector's fake vault address on chain id 44005.
Test fixture bug found and fixed: a literal `1_795_000_000 / 1 days` is exact rational maths in Solidity, so the first fixture did not start at 00:00 UTC. VaultBase now uses a variable and asserts alignment. (T1.3 branch still has the old fixture, it has no day-sensitive tests.)

```
$ forge test
Suite result: ok. 40 passed; 0 failed; 0 skipped; finished in 5.64ms (4.47ms CPU time)
Suite result: ok. 41 passed; 0 failed; 0 skipped; finished in 17.06ms (16.16ms CPU time)
Suite result: ok. 20 passed; 0 failed; 0 skipped; finished in 102.48ms (102.12ms CPU time)
Ran 3 test suites in 129.52ms (125.18ms CPU time): 101 tests passed, 0 failed, 0 skipped (101 total tests)
```

## T1.5 Approval queue

`approvePayment` and `rejectPayment` implemented, NotImplemented stub error removed. approve re-checks revoked, daily budget, balance (in that order) and reverts ApprovalBlocked(reason); it counts against the budget of the UTC day of approval. Expiry and the per-payment cap are not re-checked (frozen text lists steps 2, 10, 11 only). approve emits PaymentApproved then PaymentExecuted. A receipt that does not exist, or belongs to another owner, reverts UnknownReceipt. 24 tests in `AllowanceVaultApproval.t.sol` including a fuzz test (1000 runs).

```
$ forge test
Suite result: ok. 40 passed; 0 failed; 0 skipped; finished in 2.92ms (2.03ms CPU time)
Suite result: ok. 24 passed; 0 failed; 0 skipped; finished in 452.46ms (451.94ms CPU time)
Suite result: ok. 41 passed; 0 failed; 0 skipped; finished in 8.64ms (8.01ms CPU time)
Suite result: ok. 20 passed; 0 failed; 0 skipped; finished in 63.89ms (63.68ms CPU time)
Ran 4 test suites in 529.47ms (527.90ms CPU time): 125 tests passed, 0 failed, 0 skipped (125 total tests)
```
