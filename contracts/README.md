# Parapet contracts

Two small contracts that let an AI agent spend money from a vault without being able to break the owner's rules. The contract enforces the rules, not the agent.

- `PayeeRegistry`: maps a hash of a normalised payee name to one address. First come, first served. Not ERC-8004.
- `AllowanceVault`: one vault for many owners. Each owner holds a token balance and gives each agent key a daily budget, a per-payment cap, an approval threshold, an expiry and an allowlist of payees.

Honest limits: testnet only, no external audit, built for one standard ERC-20 (tUSD8 on QDay Aevum, chain 44005). The registry cannot prove who a name belongs to, which is why the vault also keeps an owner controlled allowlist. See `docs/SECURITY.md` for what has and has not been checked.

## Integrate Parapet in 10 minutes

You need [Foundry](https://getfoundry.sh) and Python 3. Nothing else, and no network is needed after the first install.

### 1. See it work (2 minutes)

```bash
git clone <this repo> && cd parapet
bash contracts/examples/run-local.sh
```

It starts a local chain, deploys everything, funds a vault, gives an agent rules and makes six payments. Real output:

```
small payment (0.10)                      result:  Executed (tokens moved)
above the approval threshold (0.80)       result:  Pending (waits for owner)
above the per payment cap (1.50)          result:  None (blocked) ExceedsPerPaymentCap
corrected retry of k3 (0.30), same key    result:  Executed (tokens moved)
same key again (duplicate)                result:  None (blocked) DuplicateKey
name that nobody registered               result:  None (blocked) PayeeNotRegistered
payee received 1200000    vault balance 3800000    spent today 1200000
```

The Solidity version is `contracts/examples/EndToEnd.s.sol`. The same flow with plain `cast` calls, so you can copy each call into your own app, is `bash contracts/examples/cast-walkthrough.sh`.

### 2. Deploy your own (3 minutes)

The vault needs the address of the ERC-20 it holds and the registry. The deploy script does both and refuses the wrong chain:

```bash
TOKEN_ADDRESS=<your erc20> EXPECTED_CHAIN_ID=<your chain id> \
forge script contracts/script/Deploy.s.sol --rpc-url $RPC_URL --account <keystore name> --legacy --broadcast
```

For the QDay testnet follow `contracts/DEPLOY.md` (smoke test first). The chain runs the Shanghai EVM, so the project compiles for `shanghai`; run `make -C contracts check-opcodes` before any deploy. The token must be a normal ERC-20. Amounts are in base units, tUSD8 has 6 decimals, so 1 token is `1000000`.

### 3. The three roles

| Role | What they do | Calls |
|---|---|---|
| Payee | Registers its name once | `registry.register(nameHash, displayName)` |
| Owner | Funds the vault, sets the agent's rules, approves big payments, can turn the agent off | `deposit`, `setAgent`, `setPayeeAllowed`, `approvePayment`, `rejectPayment`, `revokeAgent`, `withdraw` |
| Agent | Pays, inside the rules | `pay`, or signs a payment for a relayer to send with `payBySig`, and the free read `previewPay` |

**Name hash.** Normalise the name off chain (Unicode NFKC, lowercase, trim, collapse whitespace) and take `keccak256` of the UTF-8 bytes. The contract trusts the hash. Test vectors are in `docs/test-vectors.json`.

**Rules** (all amounts in base units, set with `setAgent(agent, rules)`):

| Field | Meaning |
|---|---|
| `dailyBudget` | Most the agent may spend per fixed UTC day (`block.timestamp / 1 days`). Pending payments do not count until the owner approves them. |
| `perPaymentCap` | Most in one payment. |
| `approvalThreshold` | Payments strictly above this wait for the owner. `0` = everything waits. `type(uint128).max` = nothing waits. |
| `expiry` | Unix seconds. The agent is blocked once `block.timestamp` is greater than this. |

Valid rules: `expiry` in the future, `perPaymentCap` above zero, `perPaymentCap <= dailyBudget`, `approvalThreshold <= perPaymentCap`. Otherwise `InvalidRules`.

### 4. Make a payment (agent side)

```solidity
IAllowanceVault.PaymentRequest memory req = IAllowanceVault.PaymentRequest({
    owner: ownerAddress,          // whose vault to draw from
    payee: payeeAddress,
    amount: 100_000,              // 0.10 token
    payeeNameHash: nameHash,      // the name on the invoice
    invoiceId: invoiceId,
    reasonHash: keccak256("why the agent is paying"),
    idempotencyKey: keccak256(bytes("run-0001:step-1")) // one key per logical payment, reuse it on retries
});
(bytes32 receiptId, IAllowanceVault.PaymentStatus status, IAllowanceVault.BlockReason reason) = vault.pay(req);
```

Important: **`pay` does not revert when a rule is broken.** It stores nothing, emits `PaymentBlocked` and returns `status == None` with a reason. Always read the returned status. It only reverts with `UnknownAgent` when the caller is not set up for that owner. A blocked key is not used up, so you can fix the request and retry with the same key.

`previewPay(agent, req)` runs the same checks as a free read, returning `(status, reason)`, and changes nothing.

#### Gasless payment: the agent signs, anyone sends

`payBySig(req, deadline, signature)` lets an agent key that holds no gas money pay. The agent signs an EIP-712 `PaymentIntent` (the same fields as `req`, plus `deadline`), and any relayer submits it and pays the gas. The vault recovers the signer and treats it as the agent: same rules, same events, same receipt, the receipt's `agent` is the signer and the relayer has no rights and is not recorded.

- Typed data: domain name `Parapet`, version `1`, the chain id, and the vault address as `verifyingContract`. Fields in this order: `owner, payee, amount (uint128), payeeNameHash, invoiceId, reasonHash, idempotencyKey, deadline (uint256)`. A ready definition is in `contracts/abi/payment-intent.eip712.json`.
- The signature is 65 bytes (r, s, v) with a low `s`. ethers' `signTypedData` makes exactly that. A high-s or malformed signature reverts `BadSignature`.
- `block.timestamp > deadline` reverts `SignatureExpired`. Keep deadlines short (the engine uses 120 seconds): until then anyone who holds the signed intent can send it.
- A signer that is not a configured agent of `req.owner` reverts `UnknownAgent`. This is also what a changed field, a wrong chain or a wrong vault looks like, because the changed data recovers a different address. Nobody can alter an intent without it being refused.
- Like `pay`, a rule violation does not revert: `PaymentBlocked`, status `None`, and the intent is **not consumed**, so the same signature can be sent again before the deadline (for example after the owner raises a cap). An intent that already executed comes back `DuplicateKey`.
- Cost: about 7,000 gas more than `pay` for the same payment, paid by the relayer. A smart contract cannot be the agent through `payBySig` (no ERC-1271), it can call `pay` itself.

### 5. Read receipts

```bash
ID=$(cast call $VAULT "receiptIdFor(address,bytes32)(bytes32)" $OWNER $KEY --rpc-url $RPC_URL)
cast call $VAULT "getReceipt(bytes32)((address,address,address,uint128,uint8,uint64,uint64,bytes32,bytes32,bytes32))" $ID --rpc-url $RPC_URL
```

Receipt fields in order: owner, agent, payee, amount, status, createdAt, executedAt, payeeNameHash, invoiceId, reasonHash. Status: `0 None`, `1 Executed`, `2 Pending`, `3 Rejected`. Before sending a new transaction for a key, call `getReceipt` first: if status is not `None`, that payment already happened.

The receipt id is `keccak256(abi.encode(chainId, vaultAddress, owner, idempotencyKey))`. Keys are per owner, so two agents of one owner share the same key space.

### 6. Approve or reject (owner side)

`approvePayment(receiptId)` works for **24 hours** after the payment was queued (`APPROVAL_WINDOW()`, counted from the receipt's `createdAt`). After that it reverts `ApprovalExpired` and the receipt stays `Pending` until you reject it. Inside the window it re-checks, in this order, that the agent is not revoked, the payee is still on the agent's allowlist, the registry record still matches the payee address, the daily budget still has room and the balance is enough, then pays. A failed re-check reverts `ApprovalBlocked(reason)` with the matching reason (`AgentRevoked`, `PayeeNotAllowed`, `PayeeNotRegistered`, `PayeeNameMismatch`, `ExceedsDailyBudget`, `InsufficientBalance`). `rejectPayment(receiptId)` closes it for good and is never blocked: not by the window, not by anything else.

### 7. Optional: a one-time code on large approvals (hash lock)

An owner can ask the vault for a second factor on **large approvals**, made only of `keccak256` hashes and separate from the owner's signing key. It is off until the owner calls `setHashLock`; nothing changes for owners who do not.

1. Off chain, the owner makes a secret `s` and a chain of `length` links: `c0 = s`, `c(i+1) = H(c(i))` with `H(x) = keccak256(abi.encodePacked("parapet-hashlock-v1", chainId, vault, owner, x))`. The last link is the **anchor**. The codes are `c(length-1)`, `c(length-2)`, ... `c0`, spent in that order. Keep them somewhere an attacker who has the signing key cannot reach.
2. `setHashLock(anchor, length, threshold, code)`: `length` is 1 to 1,000, `threshold` is the amount at or above which an approval needs a code. `hashLockOf(owner)` returns `(head, remaining, threshold)`.
3. A pending payment at or above the threshold now reverts `HashLockRequired` on `approvePayment`. The owner calls `approvePaymentWithCode(receiptId, nextCode)` instead: same checks as `approvePayment`, plus the code must be the next one. The code is spent, `HashLockUsed` is emitted. Replayed, skipped, wrong or other-chain, other-vault, other-owner codes are refused. `rejectPayment` never needs a code.
4. Replacing or disabling an active lock needs the next valid code (`anchor == 0` disables). An exhausted lock (`remaining == 0`) can be renewed without a code, and **an exhausted lock gates nothing**.

**Honest scope.** The hash lock protects large approvals only against an attacker who has just the owner's signing key. It does not protect the vault if the attacker also has the codes, and a code is public the moment it is sent in a transaction, even a failing one, so always dry-run (`eth_call`) before sending one. It is not a statement about the strength of the owner key. If every code is lost, large approvals stay blocked and the lock can never be replaced (the funds are not trapped: `withdraw` and `rejectPayment` need no code). **It does not gate `withdraw`, `updateRules`, `setAgent`, `setPayeeAllowed` or `revokeAgent`**, so on its own it is not protection for the funds. Chain test vectors made with ethers are in `contracts/abi/hashlock-vectors.json`.

## Reference

### Block reasons (returned by `pay` and `previewPay`, checked in this order)

| Code | Reason | Plain message for a person |
|---|---|---|
| 1 | AgentRevoked | You turned this agent off. It can no longer spend. |
| 2 | AgentExpired | This agent's time limit has passed. |
| 3 | AmountZero | The payment amount was zero. |
| 4 | DuplicateKey | This payment was already made. It was not sent twice. |
| 5 | PayeeNotAllowed | This payee is not on the approved list. |
| 6 | PayeeNotRegistered | No one has registered this payee name. |
| 7 | PayeeNameMismatch | The name on the invoice does not belong to this address. |
| 8 | ExceedsPerPaymentCap | This is more than the agent may spend in one payment. |
| 9 | ExceedsDailyBudget | The agent has used its daily budget. |
| 10 | InsufficientBalance | The vault does not hold enough tUSD8. |

Only after all ten pass: `amount > approvalThreshold` gives `Pending`, otherwise `Executed`.

### Reverts

| Error | When |
|---|---|
| `UnknownAgent` | `pay` or `previewPay` called by a key that is not configured for that owner. Also `updateRules`, `revokeAgent`, `setPayeeAllowed` for an agent the owner never set. |
| `InvalidRules` | The rules fail the checks in section 3. |
| `AgentAlreadyRevoked` | Revoke is permanent. A revoked key cannot be set again, use a new key. |
| `InsufficientVaultBalance` | `withdraw` more than your balance. |
| `UnknownReceipt` | The receipt does not exist or belongs to another owner. |
| `NotPending` | Approve or reject a receipt that is not waiting. |
| `ApprovalExpired` | `approvePayment` more than 24 hours after the payment was queued. Reject it instead. |
| `HashLockRequired` | The owner's hash lock needs the next valid code here: `approvePayment` at or above the lock's threshold, or a missing, wrong, replayed or skipped code on `approvePaymentWithCode`, `setHashLock` or when the lock is not active. |
| `ApprovalBlocked(reason)` | `approvePayment` re-check failed: `AgentRevoked`, `PayeeNotAllowed`, `PayeeNotRegistered`, `PayeeNameMismatch`, `ExceedsDailyBudget` or `InsufficientBalance`. |
| `SignatureExpired` | `payBySig` after its `deadline`. |
| `BadSignature` | `payBySig` signature is malformed, has a high `s`, or recovers to the zero address. |

A token that refuses a transfer (for example one that blocks the payee) makes `pay` revert as a whole. Nothing is stored and the key stays free.

### Events

| Event | Emitted when |
|---|---|
| `Deposited(owner, amount)` | Owner deposits. `amount` is what the vault actually received. |
| `Withdrawn(owner, amount)` | Owner withdraws. |
| `AgentSet(owner, agent, dailyBudget, perPaymentCap, approvalThreshold, expiry)` | `setAgent` or `updateRules`. |
| `AgentRevoked(owner, agent)` | Agent turned off. |
| `PayeeAllowed(owner, agent, payee, allowed)` | Allowlist changed. |
| `PaymentExecuted(receiptId, owner, agent, payee, amount, invoiceId, reasonHash)` | Tokens moved: an instant `pay`, or an approval. |
| `PaymentQueued(receiptId, owner, agent, payee, amount, invoiceId, reasonHash)` | Payment waits for the owner. |
| `PaymentApproved(receiptId, owner)` | Owner approved (always followed by `PaymentExecuted`). |
| `PaymentRejected(receiptId, owner)` | Owner rejected. |
| `PaymentBlocked(owner, agent, idempotencyKey, payee, amount, reason, reasonHash)` | A rule stopped the payment. Nothing stored. |
| `HashLockSet(owner, anchor, length, threshold)` | An owner set, replaced or (anchor 0) disabled their hash lock. |
| `HashLockUsed(owner, receiptId, remaining)` | An approval spent the next code. Emitted before `PaymentApproved`. |
| `PayeeRegistered(nameHash, payee, displayName)` / `PayeeTransferred(nameHash, from, to)` | Registry changes. |

### Things to know before you build on it

- No admin, no owner, no upgrade path. Token and registry are fixed at deploy. Nobody, including the deployer, can move an owner's funds.
- Pending payments neither reserve budget nor funds. The budget is counted when the payment executes. A pending payment can be approved for 24 hours only. The optional hash lock (section 7) never gates `rejectPayment`, `withdraw` or an agent's own payments.
- The daily budget is per owner and per agent, on fixed UTC days, not a rolling 24 hours.
- Only the token set at deploy is held. Tokens sent to the vault directly are not credited to anyone and cannot be withdrawn.
- Close name matching (lookalikes) is an off-chain job. The contract only does exact hash matching.

## Tests

```bash
bash contracts/install-deps.sh
forge test
```

The suite covers every block reason, the check order, daily reset with `vm.warp`, the approval queue, reentrancy with a malicious token, odd tokens (fee on transfer, no return value, blocking), fuzz tests and invariants (daily spend never above budget, vault holds exactly what it owes), the signed payment (`payBySig`: every field, the domain, high-s and malformed signatures, replay, reentrancy, an ethers-made vector) the 24 hour approval window and the hash lock (every code failure, the domain, the threshold edges, exhaustion and renewal, an ethers-made chain, reentrancy, fuzz). `contracts/TEST_INDEX.md` lists every test, `contracts/AUDIT_NOTES.md` has the self-audit, `contracts/abi/` has the ABI files.

Made by TJS Code
