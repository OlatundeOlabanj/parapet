# Commit and reveal for hash lock codes (fix for the front-running limit)

**Status: implemented and tested in the contract source on branch `feat/commit-reveal`. Not deployed.** The deployed vault, the 187 attack corpus and the proof page all belong to the current vault (`main`), and a redeploy would start that evidence again, so the change is kept on its own branch until after the challenge.

## The problem (found by the authors and in two AI reviews (fresh Claude sessions, not human auditors))
A hash lock code is a bearer token. When the owner sends a transaction that reveals a code, someone who holds the owner key and watches the network can copy the code and use it first, for any action, for example `withdrawWithCode(balance, code)`.

## The fix
1. **Commit.** Before any `...WithCode` call the owner calls `commitCode(commitment)`. The commitment is `keccak256(vault, chainId, owner, code, action)`, where `action` is a hash of the function name and its exact arguments (`actionWithdraw(amount)`, `actionApprove(receiptId)`, `actionSetAgent(...)`, `actionUpdateRules(...)`, `actionSetPayeeAllowed(...)`, `actionSetHashLock(...)`). It reveals nothing about the code.
2. **Wait.** The commitment must be at least `COMMIT_MIN_AGE` (10 blocks, about 10 seconds on the QDay testnet) old.
3. **Reveal.** The `...WithCode` call checks the commitment for that code and that exact action, deletes it, then runs as before.

## Why it works
- Someone who copies the code from a pending reveal has no commitment for his own action: `NoCommit`.
- If he commits after seeing the code, his commitment is too young: `CommitTooYoung`. The owner's reveal is mined first and spends the code, so his later reveal fails with `BadHashCode`.
- The commitment is bound to one exact action, so the owner's code cannot be reused for another amount or another function.
- Replacing the lock (`setHashLock`) needs its own commitment, so a copied code cannot be used to swap in the thief's lock.

## Tests
`contracts/test/HashLock.t.sol`: 52 tests, 7 of them new (`test_fix_*`), covering the copied code, the late commit, the bound action, the age boundary, commit spent and not repeatable, the lock takeover and a commit made by someone else. The full contract suite: 324 tests pass (Foundry 1.9.0, solc 0.8.26).

## Limits that remain
- If the owner's reveal stays unmined for more than `COMMIT_MIN_AGE` blocks, a thief who committed after seeing the code could reveal first. The owner should resend with a higher fee.
- The owner now sends two transactions and waits about 10 blocks for each code use.
- The engine, SDK and web app are not updated for the extra commit step, and the vault is not redeployed.
