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
