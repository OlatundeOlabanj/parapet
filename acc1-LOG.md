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
