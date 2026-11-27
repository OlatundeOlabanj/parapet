# Contract self-audit (Builder 1)

Author's own review of `PayeeRegistry` and `AllowanceVault`. It is not an external audit and says nothing about the engine, the web app or the agent. First written against main `e5e6701`, updated in T1.14 (gasless `payBySig`, approval window and approval re-checks) and again in T1.15 (the optional hash lock on large approvals, INTERFACES 1.8) against main `c5fc711` plus that change.

## What was run (after T1.15)

| Check | Result |
|---|---|
| `forge test` | **277 test functions, all pass.** Foundry 1.5.1 prints 277. Foundry 1.9.0 prints 275 (it counts the 3 invariant functions as one test). I ran both binaries on the same code. Full list and the reconciliation: `contracts/TEST_INDEX.md` |
| Slither 0.11.6, 102 detectors, `contracts/src` | 0 high, **0 medium**, **4 low**, **4 informational**, 0 optimization. Lows: the `timestamp` detector in `payBySig`, `_approve`, `_validate`, `_evaluate` (see finding 7). Informational: the names `DOMAIN_SEPARATOR` and `APPROVAL_WINDOW` (in the vault and in the interface), which the EIP-712 convention and INTERFACES 1.6 dictate, and one `cyclomatic-complexity` on `_approve` (14, the detector's limit is 11), see below. The `unused-return` on `ECDSA.tryRecover` is switched off inline with a comment |
| `node tools/check-opcodes.mjs contracts/out` | 39 artifacts, 0 with Cancun-only opcodes |
| `make -C contracts check-opcodes` | creation code 39 artifacts, evmVersion metadata 68 artifacts, 0 problems, everything compiled for shanghai |
| `forge lint contracts/src` | 10 notes, no warnings: immutables not in SCREAMING_SNAKE_CASE (4), `keccak256` could be assembly (5), and `DOMAIN_SEPARATOR` is not mixedCase (1). Style only. The two linters disagree about immutable names, I followed Slither |
| Source grep, `contracts/src` | no `delegatecall`, `selfdestruct`, `tx.origin`, raw `.call{`, or inline assembly |
| Runtime size | AllowanceVault 11,293 bytes (limit 24,576). It was 10,127 before T1.15 and 8,434 before T1.14 |
| Integration tester against the new contracts | C00, C01, C08 PASS with the unchanged engine, merchant and SDK (C08 is an approval over the threshold). Owners without a lock approve exactly as before, and all 228 earlier tests pass untouched |

**The one Slither medium.** `unused-return` on `ECDSA.tryRecover` in `payBySig`: its third return value only names the bad length or bad s for the library's own revert messages. The vault reverts `BadSignature` for every failure, so the value is deliberately not read. This is marked in the code with `// slither-disable-next-line unused-return` and a comment on the line above. It is the only inline disable in the contracts.

**The Slither `cyclomatic-complexity` note.** `_approve` scores 14. It is one flat, ordered list of guarded reverts, one per rule in INTERFACES 1.6 and 1.8 (receipt, pending, window, hash lock, revoked, allowlist, two registry results, budget, balance). The order is part of the specification and has its own tests; splitting the function would not remove a rule or change the count of paths, and the code in its present form is the one the 19 mutation checks below were run on. Left as is.

**An earlier scanner false alarm, fixed.** The first version of the ethers signature vector test stored the 65 byte signature as a `hex"..."` literal. The compiler keeps such literals as raw data in the code, and `tools/check-opcodes.mjs` read two of its bytes (`0x5d`, `0x4a`) as `TSTORE` and `BLOBBASEFEE`. The finding was in a test contract, never in the vault or the registry. I checked this by locating the flagged offsets inside the blob and by scanning the production bytecode separately (clean), then wrote the signature as three constants. Anything that stores a long byte literal in a contract will trip the scanner the same way.

Gas, same payment: `pay()` 288,067, `payBySig()` 295,139 (about 7,000 more, paid by the relayer). Hash lock: an approval with a code costs about 16,300 gas more than one without (55,825 against 39,509 in the test, same receipt size, warm storage), and the first `setHashLock` costs about 61,600.

## Does the new code fail its tests when it is broken?

Fifteen deliberate breaks of the new logic, each applied alone to the vault source, the full suite run, then the source restored:

| Break | Tests that went red |
|---|---|
| M1 payBySig deadline check removed | 6 (expiry, the boundary, expiry before signature, replay after the deadline, a blocked intent dying with its deadline, and the fuzz test) |
| M2 raw `ecrecover` instead of the library | 1: the high-s test, and only that one |
| M3 deadline left out of the signed struct | 29 (every signature made by the test's own encoding stops matching) |
| M4 idempotencyKey left out of the signed struct | 29 |
| M5 amount left out of the signed struct | 29 |
| M6 domain separator without the chain id | 32 |
| M7 domain separator without the vault address | 33 |
| M8 payBySig without the reentrancy guard | 3 (the three reentrancy tests) |
| M9 payBySig pays as `msg.sender` instead of the signer | 29 |
| M10 approval window removed | 6 (including the fuzz test) |
| M11 approval window 48 hours | 5 |
| M12 approval does not re-check the allowlist | 5 |
| M13 approval does not re-check the registry match | 3 |
| M14 approval does not re-check that a record exists | 1 (`test_registry_recordGone_reverts_PayeeNotRegistered`, the only test using the toggle registry) |
| M15 reject blocked after the window | 3 |

The counts are the number of failing test functions, taken from the runner output (fuzz failures included; my first parser missed them and I reran everything after fixing it). M3 to M7 and M9 show up in many tests because the tests sign with their own encoding, which is the point: the vault must agree with an independent implementation on every field.

## Hash lock (T1.15): does it fail its tests when it is broken?

Nineteen deliberate breaks of the hash lock logic, each applied alone, the full suite run, the source restored after each. Counts are failing test functions from the runner output.

| Break | Tests that went red |
|---|---|
| L1 approval accepts any code | 14 |
| L2 head not updated after a code is spent | 16 |
| L3 remaining not decremented | 15 |
| L4 hash step without the chain id | 25 |
| L5 hash step without the vault address | 25 |
| L6 hash step without the owner | 25 |
| L7 threshold compared with `>` instead of `>=` | 2 |
| L8 `approvePayment` without a code ignores the lock | 6 |
| L9 an exhausted lock still gates approvals | 38 |
| L10 replacing the lock needs no code | 5 |
| L11 disabling the lock needs no code | 2 |
| L12 length 1001 allowed | 1 |
| L13 length 0 allowed | 1 |
| L14 reject needs a code while a lock is active | 4 |
| L15 renewal after exhaustion needs a code | 1 |
| L16 `HashLockUsed` reports the wrong remaining | 1 |
| L17 disabling leaves the threshold and head behind | 1 |
| L18 `approvePaymentWithCode` works without any lock | 3 |
| L19 the lock check runs before the window check | 1 |

L4 to L6 turn every lock test red because the tests build their chains with their own hash, so the vault must agree with an independent implementation on chain id, vault and owner. L7 (the threshold edge) was caught by one test only at first, because the fuzz test almost never produced a threshold exactly equal to the amount; I changed it to hit the edge in three quarters of its runs and the break is now caught by two. L9 shows up in 38 tests because an exhausted-lock check that ignores `remaining` gates every approval of every owner.

## Test count reconciliation

| Commit | Test functions |
|---|---|
| main `9aff4f6` | 155 |
| main `cd66b79` (with the audit suite from the previous PR) | 159 |
| T1.14 | 228 = 159 + 24 (`ApprovalHardeningTest`) + 45 (`PayBySigTest`) |
| main `c5fc711` (T1.14 merged) | 228 |
| this change (T1.15) | **277** = 228 + 49 (`HashLockTest`) |

Foundry 1.9.0 prints two fewer than the function count (275 here, 226 on `c5fc711`, 153 on `9aff4f6`), because it counts a suite's invariant functions as one test. This is the explanation in INTERFACES 1.6 and I confirmed it by running 1.9.0 on this code. Reproduce with `bash contracts/script/count-tests.sh` (per suite) or `--names` (every name).

## Findings and what I would change before a real deploy

None of these blocks the testnet deploy. Severity is my own judgement for a deploy with real money. "Interface" says whether the fix changes the ABI and so needs the controller.

| # | Severity | Finding | Evidence | Proposed change | Interface |
|---|---|---|---|---|---|
| 1 | ~~Medium~~ **Closed in T1.14** | Pending payments never expired and approval ignored the allowlist and registry changes made after queueing. | Now pinned the other way: `AuditNotes.t.sol` (3 tests) and `ApprovalHardening.t.sol` (24 tests) | Done: `APPROVAL_WINDOW` 24 hours, `ApprovalExpired`, allowlist and registry re-checked at approval as `ApprovalBlocked(reason)` | Done (INTERFACES 1.6) |
| 2 | Low to Medium | **Idempotency keys are one namespace per owner, not per agent.** One agent can burn keys another agent of the same owner will use (`DuplicateKey`). Keys like `run-0001:step-1` are guessable. | `test_key_isSharedAcrossAgentsOfSameOwner` | Put the agent address into the key derivation off chain. For production put it into `receiptId` | Off chain: no. On chain: yes |
| 3 | Low | **Fixed UTC day budget allows up to twice the budget in two seconds** across midnight. | `test_budget_isFixedDayNotRolling` | Say so in the UI, or use a rolling window | Window change: yes |
| 4 | Low | **No limit on pending receipts per agent.** Since T1.14 a pending receipt cannot be approved after 24 hours, but it stays `Pending` in storage until rejected, and a compromised agent can still queue many. `revokeAgent` blocks every approval. | `test_window_oneSecondAfter_reverts_ApprovalExpired` | UI treats an old pending receipt as expired and offers "reject all". Optionally a `maxPending` rule | Optional: yes |
| 5 | Low | **Registry names are first come and `displayName` is not bound to the hash.** | `test_audit_registryDisplayNameIsNotBoundToTheHash` | UI never shows `displayName` as proof of identity. For real money use an attested registry | Registry swap: no |
| 6 | Low | **Token assumptions.** Only standard ERC-20s are safe. tUSD8 is an upgradeable proxy owned by the organisers. A token that blocks a payee makes `pay`, `payBySig` and `approvePayment` revert as a whole. | `Security.t.sol` odd token tests | Pin one immutable, well known token. Make sure the engine reports a reverting payment as failed (not checked here) | No |
| 7 | Info | **Time comes from `block.timestamp`** (agent expiry, day boundaries, the signature deadline, the approval window). That is Slither's four lows. Intended. | Slither | Keep. Know the chain's timestamp rules | No |
| 8 | Info | `deposit(0)`, `withdraw(0)`, `setAgent(address(0), ...)` accepted and useless. | Code | Optionally reject | No |
| 9 | Info | `AgentData` uses three storage slots where two would do. Names trip a lint. | Gas report, lint | Pack the struct, rename | No |
| 10 | Low to Medium (new) | **A signed intent is a bearer authorisation until its deadline.** Anyone who sees it can submit it, and the relayer chooses when. An intent that was blocked is not consumed, so if the owner later raises a cap or re-allows a payee, an old signed intent can suddenly become valid and pay. Revoking the agent kills every outstanding intent. | `test_blockedIntent_isNotConsumed_andWorksAfterTheRuleIsFixed`, `test_revokedAfterSigning_theOldSignatureIsDead` | Keep deadlines at 2 minutes or less (engine default). Optionally add `cancelIntent(...)` for the agent or owner | Optional: yes |
| 11 | Info (new) | **No ERC-1271.** A smart contract agent cannot use `payBySig`, only an EOA can. A contract agent can still call `pay()`. | `test_noContractSignatures_ECDSAOnly` | Accept | No |
| 12 | Info (new) | **Approval failures reuse `ApprovalBlocked(reason)`** for the allowlist and registry re-checks. I read "reverts with the existing payee errors" in INTERFACES 1.6 that way: the existing error is `ApprovalBlocked`, the existing payee reasons are `PayeeNotAllowed`, `PayeeNotRegistered`, `PayeeNameMismatch`. The controller should confirm this reading before the ABI is announced. | `ApprovalHardening.t.sol` | None if confirmed | If another form is wanted |
| 13 | Info (new) | **Approval now makes one external call to the registry** before any state change. The registry is an immutable, trusted, view-only contract, and the function is `nonReentrant`. | `test_registry_recordGone_reverts_PayeeNotRegistered` | None | No |
| 14 | **Medium for real money (new, T1.15)** | **The hash lock gates one thing: `approvePayment` on large receipts.** An attacker who holds only the owner's signing key still needs no code to `withdraw` the whole balance, to raise an agent's `approvalThreshold` (so its payments never wait for an approval), to add payees to the allowlist, to register a new agent, or to revoke agents. So on its own the lock is not protection for the owner's funds. | `test_scope_theLockGatesOnlyLargeApprovals`, `test_scope_lostCodes_largeApprovalsAreStuck_butRejectAndWithdrawWork` | Gate `withdraw` above a limit and every change that weakens limits (`updateRules`, `setAgent`, `setPayeeAllowed`) behind the same code. Without that, do not describe the lock as protecting the vault | Yes |
| 15 | Low to Medium (new) | **Lost codes cannot be recovered from.** If every code is lost the lock never exhausts and can never be replaced or disabled (replacing needs a valid code). Large approvals stay blocked for good. Funds are not trapped (`withdraw` and `rejectPayment` need no code). INTERFACES 1.8 says lost codes block large approvals "until the owner uses the exhausted-chain renewal"; renewal needs the chain to be exhausted, which needs codes, so that sentence understates it. The same happens if the owner sets an anchor they have no codes for. | `test_domain_aChainMadeForAnotherOwner_doesNotWork` (owner2 is locked out), `test_scope_lostCodes_...` | Keep a paper copy of the codes. Check the first code against `H` before calling `setHashLock`. Optionally add a delayed recovery path (it would reopen a key-only path after the delay, a trade-off for the controller) | Optional: yes |
| 16 | Low (new) | **A code is public the moment it is broadcast, including in a transaction that fails.** A revert undoes the state change, not the calldata. Anyone who also holds the owner key and watches the pending pool could use a revealed code, on a different pending receipt or to replace the lock, before the owner's transaction is mined. The code is not bound to a receipt. | `test_order_aBlockedApprovalDoesNotSpendTheCode` (a failed approval leaves the code valid) | Always dry-run first (rule 1 in `contracts/abi/CHANGES.md`), prefer a private route to the node. Binding the code to the receipt (for example `H(code, receiptId)`) would close the replay on another receipt and changes the scheme | Binding: yes |
| 17 | Low (new) | **An exhausted lock gates nothing, silently.** At `remaining == 0` large approvals need no code. An attacker who holds only the key can also renew an exhausted lock without a code, which changes nothing since an exhausted lock gates nothing. | `test_exhaustion_thenALargeApprovalNeedsNoCode`, `test_renewal_afterExhaustion_needsNoCode_andTheOldCodesAreDead` | The SDK and app warn when `remaining` is low and renew early (renewal while codes remain needs the next code and spends none) | No |
| 18 | Info (new) | **Literal readings of 1.8, so please confirm:** `approvePaymentWithCode` always spends a valid code, also below the threshold, and reverts when no lock is active; `HashLockRequired` covers every code failure (missing, wrong, replayed, skipped, other chain, vault or owner, lock not active), per INTERFACES 1.15 "no separate errors"; a bad `length` reuses `InvalidRules`. | `HashLock.t.sol` | None if confirmed | If separate errors are wanted |
| 19 | Info (new) | **No claim is made about the strength of the owner key.** The lock is made of keccak256 hashes only. The owner key stays an ECDSA key and everything it can do apart from large approvals is unchanged. | n/a | None | No |

## Checks and process before real money

- An external audit and a fuzzing campaign with Echidna or Medusa. My invariant suite uses one owner, one agent and one plain token. It does not interleave several owners and it does not use `payBySig`.
- The hash chain is only as good as the secret behind it. Generate it from a random 32 byte value on a device the owner key is not on (the SDK should refuse to derive it on the server that holds the signing key).
- Check the Solidity known bugs list for 0.8.26 and the OpenZeppelin advisories for 5.1.0 (now also `ECDSA`). I could not reach those pages from the sandbox and did not verify either.
- `payBySig` relies on OpenZeppelin's `ECDSA.tryRecover` for length, v, high-s and zero-signer handling. I wrote tests for each of those cases and one vector from a separate implementation (ethers), but did not read the library line by line for this audit.
- There is no pause and no admin by design. The emergency tools are the owner's `revokeAgent` (which also kills outstanding signed intents and pending approvals) and `withdraw`.
- Deploy only from a clean checkout of a commit on main, then run `make -C contracts verify-bytecode` and keep `docs/DEPLOYMENTS.md`.

## What is NOT covered

Whether the hash lock stops a real attacker (the tests show what the contract accepts and refuses, not how an owner or an attacker behaves), the real QDay chain (nothing was deployed or run there from my sandbox), the real tUSD8 proxy, the engine's and merchant's own bugs, a relayer implementation, front-end handling of the registry, and anything about key management.

Made by TJS Code
