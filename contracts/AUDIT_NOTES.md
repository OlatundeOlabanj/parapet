# Contract self-audit (Builder 1)

Author's own review of `PayeeRegistry` and `AllowanceVault`. It is not an external audit and says nothing about the engine, the web app or the agent. Commit base: main `e5e6701`.

## What was run

| Check | Result |
|---|---|
| `forge test` | **159 passed, 0 failed** (155 on main plus 4 new in `AuditNotes.t.sol`). Same number with `--use /tmp/solc` (solc 0.8.26+commit.8a97fa7a) and from an empty cache. Full list: `contracts/TEST_INDEX.md` |
| Slither 0.11.6, 102 detectors, `contracts/src` | 0 high, 0 medium, **2 low**, 0 informational, 0 optimization. Both lows are the `timestamp` detector (see finding 7) |
| `node tools/check-opcodes.mjs contracts/out` | 34 artifacts, 0 with Cancun-only opcodes |
| `make -C contracts check-opcodes` | creation code scan 34 artifacts, evmVersion metadata 63 artifacts, 0 problems, everything compiled for shanghai |
| `forge lint contracts/src` | 3 notes, no warnings: two "immutables should be SCREAMING_SNAKE_CASE" (`_token`, `_registry`) and one "use inline assembly for keccak256". Style only |
| Source grep, `contracts/src` | no `delegatecall`, `selfdestruct`, `tx.origin`, raw `.call{`, or inline assembly |

Earlier mutation checks (daily budget removed, duplicate key removed, registry always Match, `nonReentrant` removed, transfer before debit) each turned the matching tests red. They are logged in `acc1-LOG.md`, and the integration tester's own mutation checks are in `integration/README.md`.

Gas (forge gas report, median over the test runs): `pay` 211k (up to 288k for the first payment of a day, when storage slots are cold), `approvePayment` 41k, `deposit` 85k, `withdraw` 39k, `setAgent` 95k, `setPayeeAllowed` 49k, `revokeAgent` 29k, `register` 47k. Deploy on a local chain: PayeeRegistry 264,084 gas, AllowanceVault 1,901,273 gas.

## Test count reconciliation

155 is the number on main `9aff4f6` and on `e5e6701`, counting exactly these suites:

| Suite | Tests |
|---|---|
| AllowanceVaultTest | 40 |
| AllowanceVaultApprovalTest | 24 |
| AllowanceVaultPayTest | 41 |
| DeployScriptTest | 6 |
| VaultInvariantTest | 3 |
| PayeeRegistryTest | 20 |
| SecurityTest | 21 |
| **Total** | **155** |

On this branch `AuditNotesTest` adds 4, so 159. Reproduce with `bash contracts/script/count-tests.sh` (per suite), `--names` (every test name) or `FORGE_ARGS="--use /tmp/solc" bash contracts/script/count-tests.sh`. I could not reproduce a count of 153 by any route I tried: default solc, `--use /tmp/solc`, empty `contracts/out` and `contracts/cache`. I also counted test functions at every commit that touched `contracts/test` on main: 20, 60, 101, 125, 149, 155. No commit ever had 153. If your run shows 153, compare the `Ran N tests for ...` lines per suite with the table above; the suite that differs is the answer.

## What I would change before a real deploy

None of these blocks the testnet deploy or the submission. Severity is my own judgement for a deploy with real money. "Interface" says whether the fix changes the frozen ABI and therefore needs the controller.

| # | Severity | Finding | Evidence | Proposed change | Interface |
|---|---|---|---|---|---|
| 1 | Medium | **Pending payments never expire, and approval ignores what changed since queueing.** Approving does not re-check the allowlist or the registry. A year later the owner can still approve, and the money goes to the address that was checked at queue time even if the owner has since removed that payee or the name moved. | `AuditNotes.t.sol`: `test_audit_approveIgnoresAllowlistChangedAfterQueueing`, `..RegistryChangedAfterQueueing`, `test_audit_pendingPaymentNeverExpires` | Add an approval window (reverts `Expired` after N days) and re-run the allowlist and registry checks at approval. Short of that: the app shows the age of each pending item and the current registry holder before the owner confirms | Yes: new error, a rule or a constant |
| 2 | Low to Medium | **Idempotency keys are one namespace per owner, not per agent.** A buggy or compromised agent can burn the keys another agent of the same owner will use, so those payments come back `DuplicateKey`. Keys like `run-0001:step-1` are guessable. | `test_key_isSharedAcrossAgentsOfSameOwner` (T1.4) | Derive keys with the agent address included (off chain, no contract change). For production put the agent into `receiptId` | Off chain: no. On chain: yes, it changes the frozen receiptId formula and `docs/test-vectors.json` |
| 3 | Low | **Fixed UTC day budget allows up to twice the budget in two seconds** (spend all of it at 23:59:59, again at 00:00:00). | `test_budget_isFixedDayNotRolling` (T1.4) | Say so in the UI ("per UTC day"), or move to a rolling window | Window change: yes |
| 4 | Low | **No limit on pending receipts per agent.** A compromised agent can queue many (it pays the gas) and the owner clears them one by one. `revokeAgent` stops any approval (`AgentRevoked`), so the loss stays bounded. | `test_approve_afterRevokeFails` (T1.5) | UI: show the pending count and offer "revoke and reject all". Optionally a `maxPending` rule | Optional: yes |
| 5 | Low | **Registry names are first come and `displayName` is not bound to the hash.** Anyone can register the hash of a known merchant first, or register an unrelated hash under a lookalike display name. The vault's allowlist and the hash check are the real protection. | `test_audit_registryDisplayNameIsNotBoundToTheHash` | UI must never show `displayName` as proof of identity. For real money use a registry with attestation (ERC-8004 or a trusted attester) | Registry swap: no, the vault only calls `check` |
| 6 | Low | **Token assumptions.** Only standard ERC-20s are safe. Fee-on-transfer is handled on deposit. Rebasing or elastic supply tokens can break the rule "the vault holds what it owes". A token that blocks a payee makes `pay` revert as a whole, not return `PayeeBlocked`. tUSD8 sits behind an upgradeable proxy owned by the organisers, so its behaviour can change. | `Security.t.sol` odd token tests | Pin one immutable, well known token and say so. Make sure the engine reports a reverting `pay` as a failed payment and not as a block (I did not check that here) | No |
| 7 | Info | **Time comes from `block.timestamp`** (expiry, day boundaries). That is what Slither's two lows say. It is intended. A chain whose block times can be skewed by many seconds weakens a short expiry. | Slither output | Keep. Know the chain's timestamp rules | No |
| 8 | Info | `deposit(0)`, `withdraw(0)` and `setAgent(address(0), ...)` are accepted and do nothing useful. | Reading the code | Optionally reject zero amounts and the zero agent | No (new revert only) |
| 9 | Info | `AgentData` takes three storage slots where two would do, about 20k gas more on `setAgent`. `_token` and `_registry` trip a naming lint. | Gas report, `forge lint` | Pack the struct, rename the immutables | No |

## Checks and process before real money

- An external audit and a fuzzing campaign with Echidna or Medusa. My invariant suite uses one owner, one agent and one plain token; it does not interleave several owners.
- Check the Solidity known bugs list for 0.8.26 and the OpenZeppelin advisories for 5.1.0 (the code uses `ReentrancyGuard`, `SafeERC20`, `Address`). I could not reach those pages from the sandbox and did not verify either. Consider moving to the latest OpenZeppelin patch release and rerunning everything.
- There is no pause and no admin by design. The only emergency tools are the owner's `revokeAgent` and `withdraw`. State that in the product text.
- Deploy only from a clean checkout of a commit on main, then run `make -C contracts verify-bytecode` and keep `docs/DEPLOYMENTS.md` (the explorer does not verify source yet).

## What is NOT covered by any of the above

The real QDay chain (nothing was deployed or run there from my sandbox), the real tUSD8 proxy, the engine's and merchant's own bugs, front-end handling of the registry, and anything about key management.

Made by TJS Code
