# Branch `feat/commit-reveal`

This branch is `main` plus one change: commit then reveal for hash lock codes (`contracts/src/AllowanceVault.sol`, `contracts/test/HashLock.t.sol`). Read `docs/COMMIT_REVEAL.md` first.

**Why it is not on `main`.** `main` has to match the vault deployed on chain 44005. The 187 attack corpus, the live run, the proof page and the owner app run all belong to that vault. This change adds functions and a commit step, so merging it would make the source differ from the deployed bytecode, and redeploying would start the evidence again. The engine, SDK and owner app would also need the extra commit step first.

**Run its tests (this branch is main plus the change, merged up to date on 8 Dec 2026).** `bash contracts/install-deps.sh`, then `cd contracts && forge test` (Foundry 1.9 or newer). Expected: 324 tests pass, 52 of them in `HashLock.t.sol`, 7 new `test_fix_*` ones that replay the front-running attack and show it fails.

**Compare with `main`:** https://github.com/OlatundeOlabanj/parapet/compare/main...feat/commit-reveal
