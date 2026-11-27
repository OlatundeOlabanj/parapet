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

## T1.6 Security tests

Files: `contracts/test/Security.t.sol` (21 tests), `contracts/test/Invariants.t.sol` (3 invariants, 256 runs x depth 64), mocks `ReentrantToken.sol` (token plus attacker contract that is both owner and agent) and `OddTokens.sol` (fee on transfer, no return value, blockable or returns false).
- Reentrancy: 10 attempts from inside the token callback (withdraw, pay, approve, deposit crossing each other). All stopped by the guard, accounting debited once, vault holds exactly what it owes, and the callback sees the balance already debited (checks effects interactions).
- Deployer has no power: every state changing function called by the deployer reverts or touches only its own space; 10 admin style selectors (owner, sweep, upgradeTo, ...) all rejected; ether and fallback calls rejected.
- Odd tokens: fee on transfer (credit what arrived, vault stays solvent), no return value token works, a token that blocks the payee or returns false makes pay revert whole with nothing stored and the same key still usable afterwards.
- Fuzz: pay never overspends, extreme uint128 values never overflow or revert, strangers cannot withdraw, fixed UTC day counter.
- Mutation checks I ran by hand (source restored after each): removing nonReentrant from withdraw and pay fails 8 reentrancy tests; sending tokens before debiting fails the CEI test; removing the daily budget check fails the invariant (108.98 paid in one day vs 100).
- Source grep for delegatecall, selfdestruct, tx.origin, raw call, assembly in contracts/src: none.

```
$ forge test
Suite result: ok. 40 passed; 0 failed; 0 skipped; finished in 4.61ms (3.63ms CPU time)
Suite result: ok. 24 passed; 0 failed; 0 skipped; finished in 462.21ms (461.64ms CPU time)
Suite result: ok. 41 passed; 0 failed; 0 skipped; finished in 8.81ms (8.21ms CPU time)
Suite result: ok. 3 passed; 0 failed; 0 skipped; finished in 4.74s (4.74s CPU time)
Suite result: ok. 20 passed; 0 failed; 0 skipped; finished in 65.71ms (65.41ms CPU time)
Suite result: ok. 21 passed; 0 failed; 0 skipped; finished in 1.08s (1.08s CPU time)
Ran 6 test suites in 6.36s (6.36s CPU time): 149 tests passed, 0 failed, 0 skipped (149 total tests)
```

## T1.7 Deploy scripts

Files: `contracts/script/SmokePing.sol`, `SmokeDeploy.s.sol` (step 1, trivial contract plus one ping), `Deploy.s.sol` (step 2, registry then vault), `contracts/DEPLOY.md` (exact owner commands), `contracts/.env.example` (fake values), `contracts/test/DeployScript.t.sol` (6 tests). foundry.toml now lets scripts write `contracts/deployments/`.
Env names read by Deploy: TOKEN_ADDRESS (required), EXPECTED_CHAIN_ID (default 44005), WRITE_DEPLOYMENT_FILE. The signer comes from forge flags (keystore account), no private key is read or stored. The script refuses the wrong chain, a zero token and a token address with no code.
Not run against chain 44005: the sandbox cannot reach rpc-test.qday.info. The answer to "does paris deploy on 44005" is therefore still open until the owner runs the smoke deploy.
Local rehearsal on anvil (chain id 31337, paris): smoke deploy and ping succeeded; real deploy succeeded; PayeeRegistry 269,219 gas, AllowanceVault 1,928,881 gas; vault.token() and vault.registry() read back correct. Wrong chain and no-code token are refused.
```
$ forge test
Ran 7 test suites in 6.60s (6.59s CPU time): 155 tests passed, 0 failed, 0 skipped (155 total tests)
```

## T1.8 Addresses into config

Status: NOT DONE, blocked on the owner. A builder cannot deploy: the sandbox cannot resolve rpc-test.qday.info or explorer-test.qday.info (curl: "Could not resolve host"), and a builder never holds a deployer key. config/addresses.json still has null addresses and was not changed.
Delivered instead: `contracts/script/update-addresses.py` and step 3 in `contracts/DEPLOY.md`. After the owner deploys, one command fills address, deployBlock and deployTx for both contracts and refuses a chain id mismatch, a missing or failed receipt, or a vault block earlier than the registry block. Rehearsed against a local anvil deploy with a temp copy of the config: the two contracts were written with block 2 and 3, every other field was unchanged, a wrong chain id was refused.
Note for the controller: `deployTx` is a new optional field next to `address` and `deployBlock`. Readers that ignore unknown keys are unaffected. schemaVersion is unchanged.

## T1.9 Verification on Blockscout

Status: NOT DONE against the explorer. explorer-test.qday.info does not resolve from the sandbox ("Could not resolve host"), and the contracts are not deployed yet (T1.8).
Delivered: `contracts/script/verify.sh` (forge verify-contract with the blockscout verifier, then a fallback path), `contracts/script/make-standard-input.py` (offline standard JSON with 13 source files), step 4 in `contracts/DEPLOY.md`.
Evidence I could produce offline, with a local anvil deploy of the real deploy script:
- Compiling `standard-input.json` with the plain solc 0.8.26 binary gives exactly the same creation bytecode as `forge build` for PayeeRegistry (1031 bytes) and AllowanceVault (8868 bytes).
- Deployed runtime code read back with `cast code` equals the compiled runtime code for both contracts (the vault's 9 immutable slots masked on both sides).
So the upload to the explorer should match byte for byte, but that is not the same as the explorer accepting it.
Exact output of `forge verify-contract` from this sandbox (it fails before reaching the explorer):
```
Start verifying contract `0xe7f1...0512` deployed on 44005
EVM version: paris
Compiler version: v0.8.26+commit.8a97fa7a
Optimizations:    200
Error: error sending request for url (https://binaries.soliditylang.org/bin/list.txt)
Context:
- Error #0: client error (Connect)
- Error #1: dns error
- Error #2: failed to lookup address information: Name or service not known
exit code: 1
```
That error is the sandbox, not the explorer. The owner's run will give the real answer.

## T1.10 Reuse kit

`contracts/README.md`: "Integrate Parapet in 10 minutes" (see it work, deploy, three roles, make a payment, read receipts, approve), plus reference tables for the 10 block reasons with the plain messages, reverts, events, and a list of things to know.
`contracts/examples/`: `EndToEnd.s.sol` (Foundry script, local only, chain 31337 enforced), `ExampleToken.sol`, `run-local.sh` (one command: anvil, script, on-chain read-back), `cast-walkthrough.sh` (same flow with plain cast calls). Keys come from the public anvil mnemonic at run time, no key is written in any file.
Run for real: the Solidity path ends with payee received 1.2, vault 3.8, spent 1.2, and `cast call` read-back 3800000. The cast path shows preview 1/0, blocked payment returns status 0 reason 8, receipts and five event types read back.
The vault needs nothing from our engine or UI: any app that can call the interface can use it.

## T1.7 (changed) Shanghai target, opcode scan, legacy transactions

Per INTERFACES 1.3 and the changed T1.7 row:
- `foundry.toml`: `evm_version = "shanghai"`, and `out = "contracts/out"`, `cache_path = "contracts/cache"` so the controller's command `node tools/check-opcodes.mjs contracts/out` works as written.
- All 155 tests pass on shanghai. Compiled code now contains PUSH0 (PayeeRegistry 25, AllowanceVault 135 occurrences), which shows the target really changed.
- `contracts/script/check-opcodes.sh` (also `make -C contracts check-opcodes`): checks foundry.toml, runs `forge build`, runs `tools/check-opcodes.mjs contracts/out` (33 artifacts, 0 Cancun-only opcodes), then `contracts/script/check-creation-opcodes.mjs`, which scans the creation (constructor) bytecode too and checks every artifact's metadata says shanghai (62 checked, 0 problems). The controller's tool scans deployed bytecode only, hence the companion.
- Negative tests: a contract using `mcopy` compiled for cancun fails both scanners (MCOPY x2), the wrapper refuses a foundry.toml set to cancun, and on a local anvil the same contract deploys and then fails with `EVM error NotActivated` on `--hardfork shanghai` and works on `--hardfork cancun`.
- Deploy commands in `contracts/DEPLOY.md` and the README now use `--legacy`; keystore import via `cast wallet import` was already the method. The examples run on `anvil --hardfork shanghai`.
- Rehearsal on anvil (shanghai, legacy type 0 confirmed in the broadcast file): smoke deploy and ping succeeded, real deploy succeeded, PayeeRegistry 264,084 gas, AllowanceVault 1,901,273 gas. Both examples still pass.
- Still open: the acceptance line "the smoke contract deploys on chain 44005" needs the owner. The sandbox cannot resolve rpc-test.qday.info.
- For the controller: `docs/SECURITY.md` line 12 says "compiled for paris". That row should be rerun and reworded now.

## T1.9 (changed) Bytecode match proof and DEPLOYMENTS.md

- `contracts/script/verify-bytecode.sh` (also `make -C contracts verify-bytecode`) with its comparer `contracts/script/bytecode_match.py`: `cast code <address>` against `forge inspect <Contract> deployedBytecode`. Needs only a read-only RPC. Prints MATCH or MISMATCH per contract and exits 0 only if both match.
- Immutables: the vault has 9 zero holes in the compiled code. The script requires each on-chain slot to hold the vault's own `token()` or `registry()` (read from the chain), masks them, then compares the rest byte for byte.
- Metadata tail: with `bytecode_hash = "none"` the tail is the 12 byte solc version block, so a correct build is identical. If only the tail differs (different length allowed) it prints MATCH with both tails shown and says the executable code is identical; `--strict-metadata` makes that a failure.
- Tested on a local anvil deploy (shanghai, legacy): honest deploy gives MATCH x2, exit 0. Five failure cases give MISMATCH, exit 1: addresses swapped, an address with no code, source changed after deploy (`>` to `>=`, caught by length), a wrong expected immutable address; a different metadata hash setting gives MATCH with the tails shown and fails under `--strict-metadata`. Source and foundry.toml restored after each, then honest MATCH again.
- `docs/DEPLOYMENTS.md` is generated by `contracts/script/write-deployments.py` from `config/addresses.json`: addresses, explorer links, deploy transactions, exact commit, build settings, pinned dependency commits, how to run the proof, the explorer verification note. It currently says NOT DEPLOYED YET because nothing is deployed. Rendering with addresses was checked from a temp config.
- `contracts/install-deps.sh` now verifies the exact dependency commits (OpenZeppelin 69c8def5..., forge-std 77041d2c...) and fails on a mismatch.
- `forge verify-contract` was already tried once (T1.9 first PR): it failed in the sandbox on DNS before reaching the explorer. The owner's attempt is still open.
- Acceptance "a stranger can run the script and see MATCH for both" cannot be shown on chain 44005 until the owner deploys. It is shown on a local chain.

## T1.11 Integration tester

`integration/` (run.sh, README, src/chain.mjs, world.mjs, probe.mjs, cases.mjs, main.mjs). One command: anvil on shanghai with 1 s blocks, real contracts deployed with Deploy.s.sol after check-opcodes, MockERC20 (6 decimals), real merchant and real engine (own HTTP API per agent key). 12 cases C00 to C11, all PASS in 246 s. Checks use the compiled contracts' own ABI and read the chain (balances, events, getReceipt, nonce).
Mutation checks (temporary, undone): daily budget removed -> C02 red; duplicate key removed -> C07 red; registry always Match -> C03 and C04 red; engine network errors fatal -> C09 red; engine forgets signed tx on restart -> C10 red.
No case failed, so NEEDS_CONTROLLER.md was not touched. Observation, not a failure: anvil's `finalized` tag is block 0, so the engine always waits for its fallback (here 5 s, default 120 s) before it counts confirmations. If QDay's tag behaves the same, every payment takes the full fallback time to reach `final`. Account 2 should decide the default once QDay's behaviour is measured.
No file outside integration/ and acc1-LOG.md was changed. `integration/node_modules` is a symlink to `engine/node_modules` (ignored by git) so there is a single ethers in the process.

## T1.12 Live mode for the integration tester

`bash integration/run.sh --live` runs the same 12 cases against the deployed contracts, with tiny amounts, and writes `integration/last-live-run.md`. `--preflight-only` checks everything and sends nothing.
- Refuses (exit 2, nothing sent, no key read) when config/addresses.json has no deployed addresses or deploy blocks. Checked first. Also refuses on a chain id mismatch, no code at an address, wrong token or registry in the vault, code on chain that does not match this checkout (verify-bytecode.sh), missing or wrong keys, agent equal to owner, a revoked agent key, a plan of 1 tUSD8 or more, a vault balance below the plan, or too little gas money.
- Keys: owner is an encrypted Foundry keystore (OWNER_KEYSTORE, password file or hidden prompt). Agent key is AGENT_PRIVATE_KEY from integration/.env. A redaction filter replaces every key and the password on screen and in the report.
- Amounts: every case is built from one unit (live 0.002 tUSD8). Plan printed first: at most 0.182 tUSD8 in requests (counting blocked ones), 0.070 tUSD8 expected to leave the vault. A run-time guard stops the run at 120 percent of the plan.
- Throwaway keys: C02 (exact budget), C05 (short expiry, real 60 s wait) and C06 (burns the key by revoking) use throwaway agents funded by the owner. The merchant is a throwaway with a unique name per run. Cleanup (also on failure and Ctrl-C): merchant tokens swept back, allowlist entries removed, shared agent rules restored, leftover gas money swept back.
- Shared changes: legacy-only wallets, event reads paged at 1,000 blocks, per-case transaction tracking for explorer links.
- Rehearsed against a local anvil with chain id 44005 (real Deploy.s.sol, update-addresses.py, real encrypted keystore, .env agent): 12 of 12 PASS, 0.070000 tUSD8 swept back exactly, pre-registered agent restored to its exact old rules, 10 refusals checked, no secret in any output or report. Local mode still 12 of 12. The sandbox restarted once during rehearsal and killed a run; the rerun passed.
- Bugs found by the rehearsal and fixed: a BigInt and Number mix in the gas estimate; run.sh did not reinstall engine packages after the SDK was merged (it now reinstalls when the lockfile is newer).
- Not done: a run against QDay itself (no access from the sandbox). The report for that run is the owner's to produce.

## T1.14 One contract round: payBySig and approval hardening

Not deployed. Changes only in `contracts/` plus `docs/SECURITY.md` and this log.
- `payBySig(req, deadline, signature)` exactly as INTERFACES 1.5: EIP-712 domain "Parapet"/"1"/chainId/vault, 8 field PaymentIntent, OpenZeppelin `ECDSA.tryRecover` (rejects high-s, bad length, bad v, zero signer as `BadSignature`), `SignatureExpired` when `block.timestamp > deadline`, then the shared private `_pay(signer, req)` that `pay()` also calls. pay() unchanged. Domain separator is rebuilt if the chain id changes.
- Approval hardening as INTERFACES 1.6: `APPROVAL_WINDOW = 24 hours` public constant, `ApprovalExpired`, and at approval the allowlist and the registry match are re-checked as `ApprovalBlocked(reason)` (my reading of "the existing payee errors", flagged in AUDIT_NOTES finding 12). Rejecting is never blocked.
- ABI: 39 entries became 45, six added, none removed or changed (diffed against a build of main). `contracts/abi/` has the JSON ABI, the human-readable lines, the EIP-712 type definition, and `CHANGES.md` for Accounts 2 and 3. `export-abi.sh --check` verifies the files are current.
- Tests: 228 test functions (159 before). New: `PayBySig.t.sol` 45, `ApprovalHardening.t.sol` 24. Changed on purpose: the three pinned audit tests (renamed, now assert the fix) and `test_approve_afterExpiryStillWorks_ownerDecidesNow` (it approved 31 days late, so it now expires the agent inside the window). Foundry 1.5.1 summary 228, Foundry 1.9.0 summary 226 (counts a suite's 3 invariants as one). Both run.
- Mutation checks: 15 deliberate breaks of the new logic, all caught (table in AUDIT_NOTES). My first failure parser missed fuzz failures, I fixed it and reran all 15. Several counts I first wrote from memory were wrong, the table has the measured ones.
- Slither: 0 high, 0 medium, 4 low (timestamp), 3 informational (spec-dictated names). One inline disable for `unused-return` on `tryRecover`, with the reason.
- Opcode scan: 38 artifacts, 0 Cancun-only. A false alarm on a test contract (raw signature literal) was fixed by using constants; production bytecode was always clean.
- Bugs in my own tests found along the way: `memory t = req` aliases the struct (7 tamper tests passed the wrong object), fixed with a real copy; a fuzz `assume` that could skip into a false failure, rewritten.
- Integration tester C00, C01, C08 PASS against the new contracts with the unchanged engine, merchant and SDK. `payBySig` has no integration case yet.
- Not done: nothing deployed, no ABI file of Account 2 or 3 edited, T1.13 (needs a deployed contract) not touched.

## T1.15 The optional hash lock on large approvals

Not deployed. Changes only in `contracts/`, `docs/SECURITY.md` and this log.
- As INTERFACES 1.8: `setHashLock(anchor, length, threshold, code)`, `approvePaymentWithCode(receiptId, code)`, `hashLockOf(owner)`, the error `HashLockRequired`, the events `HashLockSet` and `HashLockUsed`. `H(x) = keccak256(abi.encodePacked("parapet-hashlock-v1", chainId, vault, owner, x))`. `approvePayment` and `approvePaymentWithCode` share one private `_approve`. The lock check sits after the window check and before the re-checks, so an expired receipt says `ApprovalExpired`, not "needs a code".
- Choices where 1.8 was silent, following 1.15 ("no separate errors"): `HashLockRequired` covers every code failure; a bad length reuses `InvalidRules`; `approvePaymentWithCode` always spends a valid code (also below the threshold) and reverts when no lock is active. Flagged in AUDIT_NOTES finding 18 for confirmation.
- ABI: 45 entries became 51, six added, none removed or changed. `contracts/abi/` regenerated (`export-abi.sh`, the script is in `contracts/script/`, not `scripts/`), `CHANGES.md` has the T1.15 section, `hashlock-vectors.json` has three chains made with ethers.
- Tests: 277 test functions (228 before), 49 new in `HashLock.t.sol`. Foundry 1.5.1 prints 277, Foundry 1.9.0 prints 275. All 228 earlier tests pass untouched.
- Mutation checks: 19 deliberate breaks, all caught. My own gap found on the way: the threshold edge was caught by one test only because the fuzz seldom produced equality; I made it hit the edge deliberately.
- Slither: 0 high, 0 medium, 4 low (timestamp), 4 informational (3 spec-dictated names, one cyclomatic-complexity note on `_approve`, explained). Opcode scan: 39 artifacts, 0 Cancun-only.
- Gas: an approval with a code costs about 16,300 more than one without; first `setHashLock` about 61,600. Contract size 11,293 bytes.
- Test bugs I made and fixed: two "other owner / other vault" controls tried to replace a lock without a valid code (the contract was right to refuse), an unsigned underflow in the gas test and in the fuzz index.
- Honest scope, written everywhere the lock is described: it protects large approvals only against an attacker who has just the owner's signing key. No claim is made about the strength of the owner key or about resistance to any particular attack. Findings I want the controller to see: (14) the lock does not gate withdraw, updateRules, setAgent, setPayeeAllowed or revokeAgent, so on its own it is not protection for the funds; (15) if all codes are lost, the lock can never be replaced, which 1.8 understates; (16) a code is public once broadcast, even in a failing transaction.
- Not done: nothing deployed, no ABI file of Account 2 or 3 edited, T1.16 not started.
