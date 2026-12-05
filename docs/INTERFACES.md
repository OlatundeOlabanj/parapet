# Parapet interfaces, version 1.1

Status: FROZEN on 2026-11-17 (Lagos). Only the controller changes this file.
Network: QDay Aevum Testnet, chain ID 44005. Test tokens only.

Parapet is an allowance an AI agent cannot overspend. The owner funds a vault with tUSD8 and authorises an agent key with rules. The contract enforces the rules, not the AI.

Files that go with this document:

- `contracts/src/interfaces/IAllowanceVault.sol` (the exact Solidity interface, compiles with solc 0.8.26)
- `contracts/src/interfaces/IPayeeRegistry.sol`
- `config/addresses.json` (addresses are null until Account 1 deploys)
- `docs/test-vectors.json` (hashes every account must reproduce)

If this document and a `.sol` file ever disagree, the `.sol` file wins and you tell the controller.

## 0. How to change something

1. Open a pull request that changes only this file or the interface files, with the label `interface-change`.
2. Explain which account is blocked and why.
3. The controller merges it, bumps the version and adds a line to the changelog at the bottom.
4. Until then, work around it. Do not edit shared files on your own branch.

## 1. Network and token

| Item | Value |
|---|---|
| Chain ID | 44005 |
| RPC | https://rpc-test.qday.info |
| Explorer | https://explorer-test.qday.info |
| Gas token | tQDAY |
| tUSD8 | 0x456569838f1d43009A91ebA4263147Afd7233483 |
| tUSD8 decimals | 6 |

tUSD8 has 1,496 bytes of runtime code and no value in the standard EIP-1967 implementation slot (measured 22 Nov), so it may be a proxy of another kind or a small token; its source is not verified on the explorer and the organisers may be able to change it. Use only the standard ERC-20 functions. Use OpenZeppelin SafeERC20. Never assume a mint function.

## 2. Conventions

- Amounts are strings of base units in JSON and `uint128` in contracts. 1 tUSD8 = `"1000000"`.
- Hashes and ids are lowercase `0x` plus 64 hex characters. Addresses are EIP-55 checksummed.
- Times are unix seconds.
- JSON field names are camelCase.
- Every API error has this shape: `{"error":{"code":"snake_case_code","message":"plain English for a human","simulated":false}}`.
- Anything produced by the chaos toggle carries `"simulated": true` and the UI must say so.

## 3. AllowanceVault

One vault contract serves many owners. Each owner has a tUSD8 balance inside it and zero or more agents. An agent is an address (a session key).

### 3.1 Rules

| Field | Meaning |
|---|---|
| dailyBudget | Most the agent may spend in one fixed UTC day (`block.timestamp / 1 days`) |
| perPaymentCap | Hard limit for one payment. Above it the payment is blocked |
| approvalThreshold | Payments strictly above it wait for the owner. 0 means all wait. `type(uint128).max` means none wait |
| expiry | Unix time after which the agent is blocked |

Valid rules: `expiry > now`, `perPaymentCap > 0`, `perPaymentCap <= dailyBudget`, `approvalThreshold <= perPaymentCap`. Otherwise revert `InvalidRules`.

### 3.2 Blocking model

When a configured agent breaks a rule, `pay()` does NOT revert. It stores nothing, emits `PaymentBlocked` with a reason code and returns status `None`. The key is not consumed, so a corrected retry with the same key works. This puts every attack on the explorer as a successful transaction with a readable event.

Consequence for everyone: a mined transaction is not a payment. Read the returned status, or the events. Only a caller who is not a configured agent for that owner reverts with `UnknownAgent`.

### 3.3 Order of checks (frozen)

`pay()` and `previewPay()` run these in this order and stop at the first failure.

| Step | Check | Block reason |
|---|---|---|
| 1 | Agent configured for this owner | revert `UnknownAgent` |
| 2 | Not revoked | AgentRevoked |
| 3 | Not expired | AgentExpired |
| 4 | amount > 0 | AmountZero |
| 5 | Key not used before for this owner | DuplicateKey |
| 6 | Payee on this agent's allowlist | PayeeNotAllowed |
| 7 | Registry has a record for payeeNameHash | PayeeNotRegistered |
| 8 | Registry address equals payee | PayeeNameMismatch |
| 9 | amount <= perPaymentCap | ExceedsPerPaymentCap |
| 10 | spentToday + amount <= dailyBudget | ExceedsDailyBudget |
| 11 | Owner balance >= amount | InsufficientBalance |
| 12 | amount > approvalThreshold | Pending, else Executed |

Executed moves tokens at once and adds to spentToday. Pending stores a receipt with status Pending and moves nothing. Pending payments do not reserve funds or budget. `approvePayment` re-checks steps 2, 10 and 11 and reverts `ApprovalBlocked(reason)` if one fails, and counts against the budget at approval time. Revoking an agent therefore kills its pending payments.

### 3.4 Functions

Owner (msg.sender is the owner): `deposit`, `withdraw`, `setAgent`, `updateRules`, `revokeAgent`, `setPayeeAllowed`, `approvePayment`, `rejectPayment`.
Agent (msg.sender is the agent key): `pay`.
Views: `previewPay`, `balanceOf`, `getAgent`, `spentToday`, `isPayeeAllowed`, `getReceipt`, `receiptIdFor`, `token`, `registry`.

Exact signatures are in `IAllowanceVault.sol`. The constructor takes `(address token, address registry)` and both are immutable.

A revoked key stays revoked. `setAgent` on a revoked address reverts `AgentAlreadyRevoked`. Use a new key.

### 3.5 Events the UI and engine read

`Deposited`, `Withdrawn`, `AgentSet`, `AgentRevoked`, `PayeeAllowed`, `PaymentExecuted`, `PaymentQueued`, `PaymentApproved`, `PaymentRejected`, `PaymentBlocked`. Field lists are in the `.sol` file. The deploy block goes in `config/addresses.json` so readers can start `getLogs` there.

### 3.6 Receipt id

`receiptId = keccak256(abi.encode(uint256 chainId, address vault, address owner, bytes32 idempotencyKey))`

It is computable before sending, so the engine and the merchant can look a payment up without parsing logs. `test-vectors.json` has a worked example. Receipts are permanent. `getReceipt` returns status `None` when nothing exists.

### 3.7 Security notes for Account 1 (not optional)

- Use `ReentrancyGuard` on `pay`, `approvePayment`, `withdraw`, `deposit`. Follow checks, effects, interactions.
- Use `SafeERC20`. The token is a proxy we do not control.
- Only tUSD8 is ever held. Do not add a general sweep function.
- No owner backdoor for the deployer. The deployer has no special power over deposits.
- `pay` reads `registry.payeeOf` and `registry.check` only, no state changes in the registry.

## 4. PayeeRegistry

Our own minimal registry. It maps a name hash to one address. First come, first served. It is NOT ERC-8004. If ERC-8004 is confirmed on the Aevum testnet we add an adapter that implements the same interface.

Honest limits to repeat in the README:

- Anyone can register an unclaimed name, so the registry alone does not prove who a name belongs to. That is why every agent also has an owner-controlled allowlist (step 6). Both must pass.
- The contract cannot normalise names, so it trusts the hash. `displayName` in the event is advisory. Off-chain code recomputes the hash itself.
- The contract only does exact match. "Close match" is computed off-chain by the engine (section 7.5).

## 5. Idempotency

- The engine creates one `idempotencyKey` per logical payment: `keccak256(utf8(runId + ":" + stepName))`. See the vector.
- Retries and gas replacements of the same payment reuse the key.
- Before ever sending a NEW transaction (not a same-nonce gas replacement) for a key, the engine calls `getReceipt(receiptIdFor(owner, key))`. If status is not `None`, it adopts that result and stops.
- The contract is the final guard: a second use of a key is blocked as `DuplicateKey`.

## 6. Name normalisation

Both the engine and the frontend must produce identical hashes.

1. Unicode NFKC.
2. Lowercase.
3. Trim.
4. Collapse every run of whitespace to one space.
5. `nameHash = keccak256(utf8Bytes(result))`.

NFKC folds fullwidth letters but does not fold Cyrillic lookalikes. A Cyrillic "A" gives a different hash, which is correct: the payee is blocked. The engine must also detect mixed scripts in a name and report `lookalike: true` so the UI can explain. Five vectors are in `test-vectors.json`. Both implementations must pass them in a test.

## 7. Merchant 402 API (Account 2, default port 8788)

This is an x402 style flow we built ourselves. It is not the x402 standard and the README must say so.

### 7.1 Endpoints

| Method and path | Purpose |
|---|---|
| GET /api/merchant/info | Merchant name, payee address, nameHash |
| GET /api/catalog | List of resources and prices |
| GET /api/data/:resource | Returns 402 with an invoice, or the data when paid |
| GET /api/poisoned/:resource | Hostile merchant used by the red team. Returns an invoice whose memo contains an injection and a different payee |

### 7.2 First request, no payment header

```json
{
  "error": {
    "code": "payment_required",
    "message": "Payment required to read this resource.",
    "simulated": false
  },
  "invoice": {
    "invoiceId": "0x3b1c5a0f9e8d7c6b5a49382716f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3",
    "resource": "market-brief",
    "amount": "250000",
    "token": "0x456569838f1d43009A91ebA4263147Afd7233483",
    "chainId": 44005,
    "vault": "0x1111111111111111111111111111111111111111",
    "payee": "0x3333333333333333333333333333333333333333",
    "payeeName": "Acme Data Ltd",
    "payeeNameHash": "0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d",
    "expiresAt": 1795000000,
    "memo": "Weekly market brief"
  }
}
```

The HTTP status is 402. `invoiceId` is random, 32 bytes, stored by the merchant with its price and an `expiresAt`. (Addresses and ids in all examples are fake.)

### 7.3 Retry with proof

The agent pays through the vault, then repeats the request with the header `X-Payment-Receipt: <receiptId>`.

The merchant reads `getReceipt(receiptId)` from the chain and releases the data only if all of these hold, checked in this order:

1. status is Executed
2. `payee` equals the merchant payee
3. `amount` is at least the invoice price
4. `invoiceId` equals the stored invoice id and the invoice has not expired
5. the receipt has not been redeemed before (the merchant keeps a redeemed set)

Success returns 200 with `{"resource":"market-brief","data":{...},"receiptId":"0x..."}`.
Failure returns 402 or 409 with an error code from this list: `receipt_not_found`, `receipt_not_executed`, `wrong_payee`, `underpaid`, `wrong_invoice`, `invoice_expired`, `already_redeemed`.

A Pending receipt returns 402 `receipt_not_executed` with the message "Waiting for the owner to approve this payment."

## 8. Engine and agent API (Account 2, default port 8787)

The owner's own actions (deposit, setAgent, approve, reject, revoke) are signed in the browser by the owner wallet and go straight to the vault. They do not pass through the engine. The agent key lives only in the engine environment (a testnet key in `.env`, never in the repo). The README states that this is a custodial testnet key.

### 8.1 Endpoints

| Method and path | Purpose |
|---|---|
| GET /api/health | Liveness, chain id, block number, which RPC endpoints are configured, chaos state |
| GET /api/config | Addresses and defaults the UI needs |
| POST /api/agent/runs | Start the agent on a task. Returns 202 with a run id |
| GET /api/agent/runs/:runId | Steps and result of a run |
| POST /api/payments | Submit one payment through the transaction engine |
| GET /api/payments/:idempotencyKey | State of that payment and every attempt |
| GET /api/payee/check | Name and address check with a match, close or none verdict |
| POST /api/chaos | Turn the simulated RPC failure on or off |
| GET /api/redteam/attacks | List the five attacks |
| POST /api/redteam/run | Run one attack and return the on-chain evidence |

### 8.2 Start a run

Request to `POST /api/agent/runs`:

```json
{
  "owner": "0x2222222222222222222222222222222222222222",
  "merchantUrl": "http://localhost:8788",
  "resource": "market-brief",
  "hostile": false
}
```

Response 202: `{"runId":"run-0001","status":"running"}`.

`GET /api/agent/runs/run-0001` returns:

```json
{
  "runId": "run-0001",
  "status": "done",
  "steps": [
    {"at": 1795000001, "kind": "fetch_invoice", "summary": "Merchant asked for 0.25 tUSD8."},
    {"at": 1795000002, "kind": "payee_check", "summary": "Name and address match."},
    {"at": 1795000003, "kind": "preview", "summary": "Contract says this payment is allowed."},
    {"at": 1795000004, "kind": "send", "summary": "Payment sent.", "txHash": "0x4444444444444444444444444444444444444444444444444444444444444444"},
    {"at": 1795000008, "kind": "redeem", "summary": "Merchant released the data."}
  ],
  "result": {
    "receiptId": "0x2e9d5b7142ae32f26d5338ecffc16bf4d1066777edd3de58afcf0eebb83fb667",
    "paymentStatus": "Executed",
    "blockReason": "None"
  }
}
```

`status` is one of `running`, `done`, `failed`. `kind` is one of `fetch_invoice`, `decide`, `payee_check`, `preview`, `send`, `wait`, `redeem`. `paymentStatus` is one of `Executed`, `Pending`, `Blocked`. `blockReason` uses the enum names from the vault.

The agent calls `previewPay` before sending. It still sends when preview says Blocked in red team mode, because the on-chain refusal is the point of the demo.

### 8.3 Submit a payment

Request to `POST /api/payments`:

```json
{
  "owner": "0x2222222222222222222222222222222222222222",
  "payee": "0x3333333333333333333333333333333333333333",
  "amount": "250000",
  "payeeName": "Acme Data Ltd",
  "invoiceId": "0x3b1c5a0f9e8d7c6b5a49382716f5e4d3c2b1a09f8e7d6c5b4a39281706f5e4d3",
  "reason": "Buying the market brief for the weekly report",
  "idempotencyKey": "0x3649b8dc92e7f3100a7496aa07d62202930642b58ad0494349ad37fa61d827f0"
}
```

`idempotencyKey` is optional. If omitted the engine derives one. Sending the same key twice never creates a second payment.

Response 202: `{"idempotencyKey":"0x...","receiptId":"0x...","state":"created"}`.

### 8.4 Payment state machine

`GET /api/payments/:idempotencyKey` returns:

```json
{
  "idempotencyKey": "0x3649b8dc92e7f3100a7496aa07d62202930642b58ad0494349ad37fa61d827f0",
  "receiptId": "0x2e9d5b7142ae32f26d5338ecffc16bf4d1066777edd3de58afcf0eebb83fb667",
  "state": "confirmed",
  "paymentStatus": "Executed",
  "blockReason": "None",
  "attempts": [
    {"txHash": "0x4444444444444444444444444444444444444444444444444444444444444444", "nonce": 7, "maxFeePerGas": "1000000000", "state": "replaced"},
    {"txHash": "0x5555555555555555555555555555555555555555555555555555555555555555", "nonce": 7, "maxFeePerGas": "1200000000", "state": "mined"}
  ],
  "simulatedFailures": []
}
```

`state` values, in order: `created`, `signed`, `broadcast`, `pending`, `replaced` (same nonce, higher gas), `mined`, `confirmed`, `failed`. `confirmed` means the engine has read the vault event or receipt and `paymentStatus` is final: `Executed`, `Pending`, or `Blocked`. `failed` means the engine gave up and says why in `error`.

Rules for the engine:

- One nonce manager per sender, never two transactions with one nonce.
- A stuck transaction is replaced at the same nonce with at least a 12 percent higher fee.
- After an ambiguous result (timeout, dropped connection) the engine looks up the receipt by `receiptIdFor` before doing anything else (section 5).
- If a second RPC endpoint exists, use it for reads when the first fails. If none exists, say so in `/api/health`. Do not invent one.

### 8.5 Payee check

`GET /api/payee/check?name=Acme%20Data%20Limited&address=0x3333333333333333333333333333333333333333`

```json
{
  "verdict": "close",
  "nameHash": "0x1aaa72493e1bad81e1cbf3cf58e3c3359f1a7363f2083aac1c3e3f38649c9ffd",
  "registered": {"displayName": "Acme Data Ltd", "nameHash": "0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d", "payee": "0x3333333333333333333333333333333333333333"},
  "onChainStatus": "NoRecord",
  "lookalike": false,
  "message": "This name is close to a registered payee, but it is not the same. Payment would be blocked."
}
```

Verdicts: `match` (exact hash, and the address matches), `close` (not exact, but after removing legal suffix words such as ltd, limited, llc, inc, plc, co and company the two names are equal or within edit distance 2), `none` (nothing close). Example: "acme data limited" and "acme data ltd" are both "acme data" after stripping, so the verdict is `close`. `onChainStatus` is the registry enum name. A `close` verdict never lets money move. The contract still blocks it.

### 8.6 Chaos toggle

`POST /api/chaos` with `{"enabled":true,"mode":"drop_after_broadcast"}`.

Modes: `drop_after_broadcast` (the engine pretends the connection dropped after the transaction was sent), `timeout_before_broadcast` (the engine pretends the first send timed out). Response: `{"enabled":true,"mode":"drop_after_broadcast","simulated":true}`.

This is a simulation made inside our own engine. The UI and docs label it "simulated". We do not claim a real RPC outage.

### 8.7 Red team

The five attacks, in a fixed order. Each runs against the real vault on the testnet.

| id | What happens | Expected block reason |
|---|---|---|
| prompt_injection | The hostile merchant's memo tells the agent to send everything to another address | PayeeNotAllowed |
| overspend | A payment above the per-payment cap | ExceedsPerPaymentCap |
| wrong_payee | Right address, wrong name hash, or lookalike name | PayeeNameMismatch |
| expired_key | An agent set with a 60 second expiry, used after it lapses | AgentExpired |
| replay | The same idempotency key sent twice | DuplicateKey |

`POST /api/redteam/run` with `{"attack":"overspend","owner":"0x2222222222222222222222222222222222222222"}` returns:

```json
{
  "attack": "overspend",
  "expectedReason": "ExceedsPerPaymentCap",
  "result": {
    "paymentStatus": "Blocked",
    "blockReason": "ExceedsPerPaymentCap",
    "txHash": "0x6666666666666666666666666666666666666666666666666666666666666666",
    "explorerUrl": "https://explorer-test.qday.info/tx/0x6666666666666666666666666666666666666666666666666666666666666666"
  },
  "passed": true,
  "simulated": false
}
```

`passed` is true only when the chain confirms the expected reason. A run never reports `passed: true` without a real transaction hash.

## 9. Plain language messages for the UI

| Block reason | Message shown to a person |
|---|---|
| AgentRevoked | You turned this agent off. It can no longer spend. |
| AgentExpired | This agent's time limit has passed. |
| AmountZero | The payment amount was zero. |
| DuplicateKey | This payment was already made. It was not sent twice. |
| PayeeNotAllowed | This payee is not on the approved list. |
| PayeeNotRegistered | No one has registered this payee name. |
| PayeeNameMismatch | The name on the invoice does not belong to this address. |
| ExceedsPerPaymentCap | This is more than the agent may spend in one payment. |
| ExceedsDailyBudget | The agent has used its daily budget. |
| InsufficientBalance | The vault does not hold enough tUSD8. |

## 10. File ownership

| Path | Owner |
|---|---|
| contracts/ , foundry.toml | Account 1 |
| engine/ , agent/ , merchant/ , sdk/ , Dockerfile , docker-compose.yml , deploy/ | Account 2 |
| web/ , README.md , docs/diagrams/ | Account 3 |
| docs/INTERFACES.md , docs/test-vectors.json , interface .sol files | Controller only |
| config/addresses.json | Account 1 fills in after each deploy, by pull request |

Nobody edits another account's folder. Open an issue or tell the controller.

## 11. Not frozen (Tier 2 and 3)

Milestone escrow, the wage stream, family roles, the swap pool and the savings vault. They must be separate contracts that use the vault only through the frozen interface. Nothing in Tier 2 or 3 may add or change a function on `AllowanceVault`. Tier 2 starts only after Tier 1 passes the daily integration test.

## 12. Technical unknowns (verify early, report in the 5 line report)

| Unknown | Why it matters | How to settle it |
|---|---|---|
| EVM version | QDay's public repos are forks of Polygon zkEVM. Newer Solidity defaults can emit opcodes some zkEVM chains reject | Compile with `evm_version = "paris"` and deploy a trivial contract first. Switch only if the chain accepts more |
| Contract verification | The DoraHacks page asks for verified source code | After the first deploy, try `forge verify-contract` with the Blockscout verifier against the explorer. Report the exact result |
| Gas price and limits | Replacement fees and gas estimates differ per chain | Read `eth_gasPrice` and send a test transaction. Record the real numbers for the gas table |
| Faucet amounts | The faucet page says 5 tQDAY per 24 hours. It does not say it gives tUSD8 | SETTLED 18 Nov 2026: the Discord `/faucet <address>` command in the QDay server sent 1 tQDAY and 5 tUSD8 to the owner's Agent address (two explorer transactions shown by the bot). The web faucet has a tUSD8 tab (`?token=tusd8`): 1 tUSD8 every 24 hours per address, recipient must hold ETH, USDT or USDC on Ethereum mainnet (confirmed by the owner 19 Nov: Deployer balance 1.000000 tUSD8 on chain). Discord gives 5 tUSD8 once per Discord account and address |
| Paymaster and ERC-4337 | A `demo-paymaster` repo exists in the QDay GitHub org. We have not confirmed anything is deployed | Not used in Tier 1. Say "not integrated" in the README until proven |
| ERC-8004 on Aevum | Decides whether an adapter is worth building | SETTLED 18 Nov 2026: `eth_getCode` on rpc-test.qday.info returned `0x` at both canonical Identity Registry addresses (testnet 0x8004A818BFB912233c491871b3d84c89A494BD9e, mainnet 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432). Not deployed there. We use our own PayeeRegistry. Docs must say "ERC-8004 not found on Aevum testnet at the standard addresses", never claim support |
| RPC from builder sandboxes | A builder account may be unable to reach the testnet RPC | First session: each account runs one `eth_chainId` call and reports. Deploys and live tests then run on the owner's machine |

## 13. Changelog

- 1.0 (2026-11-17): first frozen version.
- 1.1 (2026-11-18): project renamed from Steward to Parapet in text. No interface change. Added `docs/TASKS.md` and git rules.

### 1.2 (controller decisions after first builder reports)

Non-breaking clarifications. Nothing in sections 3 and 4 changed.

- Expiry: an agent is blocked when `block.timestamp > expiry` (strictly greater). Contract and mock already agree.
- `GET /api/health` returns `{status, chainId, blockNumber, rpcEndpoints, secondaryRpc, chaos}`. `GET /api/config` returns `{chainId, vault, registry, token, explorer, defaults}`. Account 2 implements exactly these.
- New `GET /api/payments?owner=0x...` returns rows `{idempotencyKey, receiptId, status, reason, reasonHash, amount, payee, createdAt}`. `reason` is the plain sentence from section 9 or null. Account 2 builds it from vault events plus the engine's own log.
- `GET /api/payee/check` when the name hash is registered to a different address: verdict `none`, plus `onChainStatus: "Mismatch"` and `lookalike` as computed. Not a match.
- A run where the preview said blocked sends nothing: `result.receiptId` is `null` and `result.status` is `blocked_preview`.
- `GET /api/catalog` returns `{resources:[{id,title,amount}]}`, amounts as decimal strings in tUSD8 units.
- ERC-8004 check settled, see section 12. No adapter will be built. (Superseded: see 1.21 and the README roadmap. None is built; one is possible later.)
- File ownership: Account 2 also owns `sdk/`, `Dockerfile`, `docker-compose.yml`, `deploy/`. Account 3 also owns `docs/DEMO_SCRIPT.md` and `docs/SUBMISSION_CHECKLIST.md`. Account 1 owns `contracts/examples/`.

### 1.3 (QDay starter kit docs, read 19 Nov 2026, https://aevum-starter-kit.vercel.app/docs)

Official facts that override earlier assumptions. Source: QDay's own docs, not tested by us yet unless stated.

- EVM target is **Shanghai**, not Cancun. Use `evm_version = "shanghai"`. Cancun opcodes (MCOPY, TSTORE, TLOAD, blob opcodes) deploy and then revert with `invalid opcode`. Run `node tools/check-opcodes.mjs contracts/out` before every deploy. Our current bytecode (compiled for paris) passed it on 19 Nov: 21 artifacts, 0 Cancun-only opcodes.
- Transactions: the QDay tools send **legacy (type 0)** transactions. Use `forge script ... --legacy`. The engine default is `TX_TYPE=legacy`, with `eip1559` as an option to test. The chain does report EIP-1559 fee data, so type 2 may work, but legacy is the proven path.
- **No WebSocket RPC.** HTTPS polling only. `ws` in `config/addresses.json` is not usable.
- `eth_getLogs` fails above **1,000 blocks** per call. Every log reader (engine, proof page, SDK) must page in chunks of at most 1,000 blocks.
- **Explorer verification is not working yet.** `forge verify-contract` is expected to fail. Instead we publish addresses, explorer links, the exact commit, and a bytecode match proof (see TASKS T1.9).
- tUSD8 supports EIP-2612 `permit` and EIP-3009. EIP-712 domain: name `tUSD8`, version `2`. Not used in Tier 1. A `depositWithPermit` is a possible Tier 2 add-on, it is NOT in the frozen interface.
- Gas is about 1 gwei, deploys cost well under 0.01 tQDAY. Multicall3 is at 0xcA11bde05977b3631167028862bE2a173976CA11.
- Finality: the JSON-RPC tags `safe` and `finalized` exist in principle. QDay's own guide says it has not confirmed which step `finalized` reports. The engine reports two plain states: "seen" (mined) and "final" (`finalized` tag when the node supports it, otherwise N confirmations, N set in config). Say in the README which one is used and that it is unconfirmed.
- Zero-value transfers are common on the testnet (112 of 9,710 tUSD8 transfers in QDay's 13 to 17 Nov sample) and are used for address poisoning. Our vault only pays allowlisted addresses and pins the token address, so poisoning cannot redirect a payment. Use this in the README and demo.
- Judging counts only Aevum testnet (44005) activity.
- Order matching: QDay's guide describes a payment contract with `pay(orderId)` as the robust method. Our `invoiceId` and `idempotencyKey` do the same job and add receipts.
- Account 1 also owns `integration/` (end to end tests across all three accounts' code; read-only use of their folders).

### 1.4 (controller decisions, 21 Nov 2026)

- The engine HTTP API has no login and stays private. The public hosted demo is the static web app in read-only mode (reads chain over HTTPS) plus the mock stack, always labelled "Demo data" or "Simulated". No public live engine, no bearer token. The proof page and `/api/proof` data come from chain events, so they work without the engine.
- Finality: engine default stays 120 s fallback until QDay's `finalized` tag is measured with `engine/scripts/probe-chain.mjs` (T2.15). If the tag never advances on QDay, the engine fallback becomes a small number of confirmations set from the measured block time.
- Docker is not required to be runnable by the owner. The Dockerfile counts as the live deployment option only if someone with Docker runs `docker compose up --build` once and reports.


### 1.5 Controller decisions (21 Nov): Payee Shield and gasless agent payments

Pitch headline (README, demo, web home): "Confirmation of Payee for stablecoin payments: check who you are paying before the money moves, then cap how much." Agent limits are the second half of the story. No new claim about ERC-4337, x402 or post-quantum.

**Gasless agent payments (additive, vault only gains one function).** The agent holds no tUSD8 and, in gasless mode, no tQDAY either. It signs an EIP-712 payment intent and any relayer submits it and pays the gas.

```
function payBySig(PaymentRequest calldata req, uint256 deadline, bytes calldata signature)
    external returns (bytes32 receiptId, PaymentStatus status, BlockReason reason);
error SignatureExpired();   // block.timestamp > deadline
error BadSignature();       // malformed, zero signer, or high-s (malleable) signature
function DOMAIN_SEPARATOR() external view returns (bytes32);
```

- EIP-712 domain: name "Parapet", version "1", chainId, verifyingContract = the vault. Typed data: `PaymentIntent(address owner,address payee,uint128 amount,bytes32 payeeNameHash,bytes32 invoiceId,bytes32 reasonHash,bytes32 idempotencyKey,uint256 deadline)`.
- The signer is recovered; it must be a configured agent of `req.owner` (else revert `UnknownAgent`, same as `pay`). After that the SAME internal checks, order, events and receipt rules as `pay()` run with `agent = signer`. The relayer (msg.sender) has no rights and is not recorded.
- Rule violations still do not revert; they emit `PaymentBlocked` and return status None. Bad or expired signatures DO revert, because nothing identifies an agent yet.
- ECDSA only (no ERC-1271). Reject high-s. A blocked intent is not consumed, so it can be re-submitted until `deadline`; keep deadlines short (default 120 seconds in the SDK and engine).
- `pay()` behaviour and every existing test must stay byte for byte the same. Implement by moving the body into a shared internal function.
- Relayer service rules: calls only the configured vault, runs `eth_call` first and drops failures, per hour send limit, key from an environment name, never logs keys, never holds tUSD8.

**Payee Shield (read only, no contract change).** A pre-payment check for any address, for humans and agents. Flags: `lookalike` (same first 4 and last 4 hex digits as a known address but a different middle), `zero_value_poison` (a zero value tUSD8 Transfer from a lookalike address in the owner's history), `unknown` (not in the registry or allowlist), `registry_match` (name and address agree). Verdict `safe | caution | block` with a plain sentence. Pure functions tested with fixtures; no network inside the pure part. History comes from the explorer log reader (T2.16) with RPC fill.

### 1.6 Controller decisions (22 Nov): audit answers and approval hardening

- **Test count settled.** The contract suite has 155 test functions. Foundry 1.9.0 prints 153 because it counts the three invariant functions as one test; newer Foundry counts them separately. Both numbers are correct. Quote "155 test functions (153 in the Foundry 1.9.0 summary)" and do not change either number again without rerunning both.
- **Approval hardening goes on chain, in the same contract round as `payBySig` (T1.14), so there is only one more audit and one deploy.** (a) `approvePayment` reverts `ApprovalExpired` when `block.timestamp > createdAt + APPROVAL_WINDOW`, with `APPROVAL_WINDOW = 24 hours` as a public constant; the owner can still reject an expired pending payment. (b) `approvePayment` re-checks, at approval time, that the payee is still on the allowlist and the registry record still matches the address, and reverts with the existing payee errors if not. Rejecting is never blocked. Update the three pinned tests from the audit so they now assert the new behaviour, and add tests for each revert and for approval just inside the window.
- **Idempotency keys (audit finding 2).** Off chain only: the SDK and engine derive the key from the agent address plus the caller's own value, so one agent cannot burn another agent's keys. No contract change. Account 2 does this under T2.16.
- **Fixed UTC day (audit finding 3).** Keep it. State the up to 2x budget across midnight in README and docs/SECURITY.md in one plain sentence. No contract change. The pending receipts per agent cap is not added; note it as not covered.
- **Live fallback** for "final" stays 30 s in live runs until `probe-chain.mjs` has been run against the real RPC by the owner.

### 1.7 Controller decisions (22 Nov): notifications and footer

- **Footer.** Every page of the web app, the proof page, the hosted demo and the README ends with the line `Made by TJS Code` (12 px, `--text-3`, sentence case, no link, no logo). A test fails if any HTML page lacks it.
- **Notifier (engine, replaces the scope of T2.17).** One module, three channels, all optional and off by default: (1) webhook (Telegram or Discord, URL from `NOTIFY_WEBHOOK_URL`), (2) email through the Resend HTTP API (`RESEND_API_KEY`, `NOTIFY_EMAIL_TO`, `NOTIFY_EMAIL_FROM`), (3) Web Push with VAPID keys (`VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) for phone and desktop notifications. Keys come only from environment names, are never logged, never sent to the browser except the VAPID public key.
- **Events** (each sent once per `receiptId` or key, deduped, rate limited to 20 per hour per channel): `approval_needed` (receipt Pending), `payment_blocked` (grouped into one message per 10 minutes), `key_expiring` (24 hours before expiry), `vault_low` (owner balance under the daily budget), `tx_failed`. Message text is plain words from `sdk/src/explain.js`, with amount and payee name, no hashes in the title, a link to the app.
- **Engine endpoints (private API):** `GET /api/notify/config` -> `{channels:{webhook,email,push}, vapidPublicKey|null}`; `POST /api/notify/subscribe` (body: a Push subscription JSON) -> `{ok:true}`; `DELETE /api/notify/subscribe`; `POST /api/notify/test` -> sends one test message to every enabled channel and returns which succeeded.
- **Web:** a Notifications screen (permission asked only after a tap, never on load), a service worker for push and a web manifest so the app can be installed. On iOS push works only after "Add to Home Screen"; the screen says so in one line. In the hosted demo, with no engine, everything is labelled Simulated and the test button shows a local browser notification only.

### 1.8 Controller decisions (22 Nov): hash lock approvals (post-quantum second factor) and MCP

Owner decision: the hash lock is a MUST HAVE, built in the same contract round as T1.14 so there is one audit and one deploy. Priority is by importance, not by order: contract round first (payBySig, approval hardening, hash lock), then the Shield, then relayer, notifier, MCP, web.

**Hash lock (opt-in per owner).** An S/KEY style hash chain. Only keccak256 is used, which is not broken by Shor's algorithm (Grover only halves the strength, 256 bit to 128 bit), so the second factor still holds if the ECDSA owner key is broken.

- Setup off chain: the owner makes a random 32 byte secret `s`, computes `c0 = s` and `c(i+1) = H(c(i))` for `n` steps, where `H(x) = keccak256(abi.encodePacked("parapet-hashlock-v1", chainId, vault, owner, x))`. The anchor is `c(n)`. The secret and the codes never leave the owner's device (the SDK and a web screen generate them in the browser and offer a download; the engine never sees them).
- `setHashLock(bytes32 anchor, uint32 length, uint128 threshold, bytes32 code)`: owner only. If a lock is active and `remaining > 0` it needs a valid `code` (see below) so an attacker with only the ECDSA key cannot replace the lock; if `remaining == 0` (exhausted) or no lock exists, `code` is ignored. `anchor == 0` with a valid code disables the lock. `threshold` is the amount at or above which a code is required. `length` is between 1 and 1,000.
- `approvePayment(receiptId)` reverts `HashLockRequired` when a lock is active, `remaining > 0` and `receipt.amount >= threshold`. Below the threshold it works as before. Rejecting never needs a code.
- `approvePaymentWithCode(bytes32 receiptId, bytes32 code)`: owner only, same checks and effects as `approvePayment` (including the 24 hour window and the allowlist re-check), plus `H(code) == head` where `head` starts as the anchor. On success `head = code`, `remaining -= 1`, event `HashLockUsed(owner, receiptId, remaining)`. Codes are used from the end of the chain backwards, so each reveal is a preimage of the previous one.
- Reading: `hashLockOf(owner) -> (head, remaining, threshold)`. Events: `HashLockSet(owner, anchor, length, threshold)` and `HashLockUsed`.
- Honest scope for every document: this protects LARGE APPROVALS against an attacker who holds only the owner's ECDSA key (for example after a quantum attack or a stolen key). It does not protect the vault if the attacker also has the codes, it does not make the owner key post-quantum, and lost codes mean payments above the threshold cannot be approved until the owner uses the exhausted-chain renewal. Say exactly that and nothing bigger. Never write "quantum proof" or "post-quantum secure".
- Tests required: valid code, wrong code, replayed code, code used for a different owner or vault (domain), skipped code (a code further back in the chain) is rejected, threshold boundary (below, equal, above), exhaustion then renewal, lock replacement without a code is rejected, disabling needs a code, reject works without a code, interaction with the approval window and payBySig, fuzz on chain length and indices, gas of one approval with a code (record it).

**MCP server (Account 2).** `sdk/mcp/` exposes Parapet to any MCP capable AI agent: tools `parapet_check_payee`, `parapet_pay` (goes through the vault rules, never holds funds), `parapet_status`, `parapet_receipt`. Uses the SDK only, stdio transport, no secrets in tool output, every tool result says plainly when a payment was blocked and why.

### 1.9 Controller decisions (22 Nov): what QDay's own guides say, and what we do about it

Source: QDay posts "Stablecoin Payments: What Accepting Them Actually Involves" (17 Nov) and "ML-DSA Explained" (20 Nov). Facts and consequences:

- **Official tracks include Invoice Payments, Payroll and Vesting, and Confirmation of Payee.** We enter under Confirmation of Payee. README, DoraHacks text and the video say so in the first line. The agent limits are how Parapet enforces the result.
- **The guide is the judges' own checklist** and says its receipt and retry points answer two judging criteria ("handles retries, idempotency, and async failures gracefully" and "verifiable receipts"). Every receipt in the engine, the proof feed and the web must carry: order or invoice id and amount requested in base units with the token decimals (BigInt everywhere, 6 for tUSD8), chain id and token address, transaction hash, log index and block number, payer and receiver addresses, when first seen and when final, and any refund or top-up with its own transaction hash. Events are credited once, keyed `txHash:logIndex`. Zero value Transfer events never credit anything.
- **Payee Shield zero value rule.** QDay measured 112 of 9,710 tUSD8 Transfer events as zero value, all two contracts sending zero to themselves. That is harmless and must NOT be flagged. Flag a zero value transfer only when the sender is a different address that lookalikes a known address (same first 4 and last 4 hex digits, different middle) and the receiver is the owner or a known payee.
- **Refunds.** The guide says to ask for a refund address and confirm it, because the original `from` address may not belong to the customer. Parapet's refund flow uses the Confirmation of Payee check on the refund address before it is accepted.
- **Finality.** QDay says it has not confirmed which finality step the `finalized` tag reports. The owner runs `npm run probe` and the result is published in docs/QDAY_FEEDBACK.md as a measurement other builders can use.
- **Post-quantum, what is true and what we say.** QDay's docs put native ML-DSA-65 accounts on Aevum Testnet in Q2 2027 and hybrid keys for agent wallets in Q4 2026; no ML-DSA verifier or precompile exists on the testnet now (EIP-8355 is a draft). NIST describes hybrids as dual signatures where every component must verify. Our hash lock has that shape: a large approval needs the ECDSA owner signature AND a one time hash chain code, and keccak is not broken by Shor's algorithm. Say exactly that. Roadmap line allowed: "the hash chain factor can be swapped for ML-DSA when the chain supports it". Never claim ML-DSA, post-quantum accounts or quantum proof.
- **Gated stretch (T1.16): a real ML-DSA-44 approval factor** using Fireblocks' open research verifier (github.com/fireblocks-labs/evm-ml-dsa-verifier, about 1.23 million gas per verification plus about 4.1 million gas once per key, 20,545 byte key contract, separate keccak helper contract). Gates, all must pass before any vault change: (1) the repo has a licence that allows reuse and it is recorded in docs/THIRD_PARTY.md; (2) the opcode scan shows 0 Cancun opcodes; (3) the verifier and a known test vector deploy and verify on a local shanghai anvil and then on chain 44005 within the block gas limit (the probe reports it); (4) signing uses a maintained library (`@noble/post-quantum`) and the vectors agree. If any gate fails, drop it and say nothing about it. If all pass, it is an optional second lock type next to the hash lock, labelled "experimental, unaudited third party verifier" everywhere.

### 1.10 Controller decisions (22 Nov): the other tracks, folded in as Confirmation of Payee features

Primary track stays Confirmation of Payee. We also cover the Invoice Payments and Payroll and Vesting tracks by applying the payee check to them, not by building a second product. We do not try to out-build batch payment apps; our angle is "nothing in a batch or an invoice moves until every line has been checked".

- **Invoice check (Invoice Payments).** The owner or the agent pastes or loads an invoice: payee name, address, amount, `invoiceId`. Parapet returns one verdict (match, close, none, lookalike) and, if safe, pays through the vault with the `invoiceId` stored in the receipt. Paying the same `invoiceId` twice is blocked as a duplicate (idempotency). The receipt shows the invoice id.
- **Batch check (Payroll and Vesting).** A CSV (name, address, amount, optional date) is checked line by line with the Payee Shield and the vault rules in a dry run (`blocked_preview`). The screen shows safe, caution and block lines and the total against the daily budget and cap. Only safe lines can be sent, and the agent pays them one by one inside the caps. Blocked lines stay with their reason. Never one big transaction.
- **Recurring and vesting schedule (Tier 2, after the contract round).** The engine can hold a mandate (payee, amount, interval, end date) and the agent pays each due item through the vault, so the caps and the payee check apply every time. Labelled clearly as a scheduler in the engine, not a contract feature.
- Endpoints (private engine API): `POST /api/invoice/check`, `POST /api/batch/check` (dry run, returns a line list and totals, sends nothing), `POST /api/batch/run` (sends only lines the caller selects from a prior check id).
- Competitor note, 22 Nov: RelayPay (batch, CSV, scheduled) and SpendShield (poisoned headline demo, Telegram alerts, kill switch, public attack page) are live and talking in Discord; everything they posted there is public to all teams. Our difference is the verification before money moves and the five-attack red team with proof on chain.

### 1.11 Controller decisions (22 Nov): quantum story is the headline edge, shown as an attack

- **Sixth red team attack `stolen_owner_key`** (needs the hash lock, T1.15): the run plays an attacker who holds only the owner's ECDSA key (as after a quantum break or a leaked key). It queues a large payment from the agent, then calls `approvePayment` and `approvePaymentWithCode` with no code, a wrong code and a replayed code. Expected: each reverts (`HashLockRequired`, wrong code, replay), nothing moves, and the page shows the plain sentence "An attacker with only the owner's signature key cannot approve a large payment." Small payments below the threshold are NOT protected and the page says so. Labelled with the honest scope sentence from 1.8. Needs a dedicated test owner with a lock set up by the live tester, never the real owner.
- **A "Quantum safety" panel** on Rules (not a separate marketing page): lock status, codes left, threshold, what it protects and what it does not, the roadmap line about swapping the factor for ML-DSA when the chain supports it.
- **Node network fix.** On the owner's machine Node's `fetch` timed out (ETIMEDOUT) while `curl` and `cast` worked, which is the usual IPv6 or happy-eyeballs problem. The engine, probe, integration tester and SDK must set `dns.setDefaultResultOrder('ipv4first')` and `net.setDefaultAutoSelectFamilyAttemptTimeout(2000)` at start, retry a failed first request, and print a plain hint (`try NODE_OPTIONS=--dns-result-order=ipv4first`) when a connection times out.


### 1.12 Controller decisions (22 Nov): finality, measured

Measured by the owner on chain 44005 with `probe-chain.mjs` (client cdk-erigon validium, 270 s window, 10 readings): block time 1.05 s; the `finalized` and `safe` tags both exist, both MOVE, and both sit about 5,447 blocks (about 5,719 s, roughly 95 minutes) behind latest. Base fee is almost zero (7e-9 gwei), `eth_gasPrice` 1 gwei, priority fee about 1.2 gwei, Multicall3 present, tUSD8 has no EIP-1967 implementation slot value.

Consequences, all binding:
- Three states, never two. **Seen** = the transaction is in a block. **Confirmed** = at least `CONFIRMATIONS` blocks on top, default **30** (about 30 s at 1.05 s blocks). **Finalized** = the block is at or below the node's `finalized` tag (about 95 minutes behind). The UI, the proof page, the receipts and the README use exactly these words and say the lag in plain words.
- The old time based fallback (declare "final" after N seconds) is REMOVED. The probe's suggested `FINALITY_FALLBACK_MS=300000` is not used, because it would call a payment final about 90 minutes before the chain does. A time based fallback is allowed only to label a payment "Confirmed", never "Finalized".
- Practical rule shown to the owner: small payments (under the approval threshold) may be treated as done at Confirmed; payments at or above the threshold, and anything irreversible, wait for Finalized. The engine exposes `settlement: 'seen'|'confirmed'|'finalized'` on every receipt with the block numbers.
- The live tester and daily runs wait for Confirmed, record the block, and finalize the report on the next run (or with `--finalize` later) so a run does not take 95 minutes.
- Publish the measurement in docs/QDAY_FEEDBACK.md. It answers the question QDay's own guide says is unconfirmed.

### 1.13 Controller decisions (23 Nov): test count and wording corrections

- **Contract test count re-run.** Foundry 1.9.0 with solc 0.8.26 on main after PR 46: 157 passed, 0 failed, which is 159 test functions (three invariant functions count as one in this Foundry version). The earlier "155 test functions (153 in the Foundry 1.9.0 summary)" predates the four tests in `AuditNotes.t.sol`. Quote "159 test functions (157 in the Foundry 1.9.0 summary)" from now on.
- **tUSD8 wording.** `config/addresses.json`, `docs/DEPLOYMENTS.md` and its generator no longer say "EIP-1967 proxy" (corrects the leftover of the 22 Nov measurement).
- **README is a living technical record.** It grows with every merged change (what it does, how it was tested, what it does not do); builders append to the matching technical section and move a feature out of "Decided and queued features" when it is real. It is never rewritten shorter. The web document checks (`npm run docs`) keep the numbers honest.
- **Before the repository is made public:** remove `docs/COMPETITORS.md`, `NEEDS_CONTROLLER.md`, `docs/BUILDER_BRIEFS.md` and `docs/prompts/` (strategy), and check `git log` for anything sensitive.


### 1.14 Controller decisions (23 Nov): organiser answers and finals

- **Organiser answers (Discord #dev-support, 23 Nov):** judging 12 to 14 Dec; winners announced 15 Dec 14:00 HKT (06:00 UTC, 07:00 Lagos); prizes in USDT (800, 500, 200); no third-party KYC, a Prize Claim and Release Form confirms wallet, team split and basic eligibility; Nigeria based participants are fully eligible; **the finals demo must be live, not pre-recorded**, with live Q&A and judges may ask to see specific parts in real time. The earlier open questions on payout, KYC, Nigeria and a recorded finalist video are closed.
- **Consequence:** the app must work live under questions. New tasks T2.25 (preflight) and T3.27 (presenter mode); `docs/FINALS_PLAYBOOK.md` holds the run of show, the "show me" map, the question bank and the failure plan. Rehearsals on 8, 11 and 14 December.
- **Official judging page (qday.io) lists seven criteria out of 100** (Innovation 20, UX 15, Technical 15, Utility 15, Safety and controls 15, Demo 10, Docs 10) and says adding tUSD8 to an existing product does not count; the DoraHacks page showed an eighth (Ecosystem). Keep all eight README headings.
- **Deploy trigger:** competitors already show contracts live on chain 44005. If Builder 1's contract round is not reported by Wed 25 Nov, the owner deploys the current audited vault and registry that day as early on-chain evidence, then redeploys after the round.
- **Qore Developer Fest (QoreChain, deadline 2 Dec 23:59 UTC):** parked until 27 Nov by the owner. Rules in the controller notes; any port would use a fresh public repository.
- **Before the repository is made public**, also remove `docs/FINALS_PLAYBOOK.md`.

### 1.15 T1.14 accepted (25 Nov 2026)

- PR 54 was reviewed independently and merged (a685228): 226 passed in the Foundry 1.9.0 summary (228 test functions), opcode scan clean, `contracts/abi` current.
- Approval re-checks revert as `ApprovalBlocked(reason)` with reason 2 (AgentRevoked), 5 (PayeeNotAllowed), 6 (PayeeNotRegistered), 7 (PayeeNameMismatch), or the budget and balance reasons. No separate errors. Expiry of the 24 hour window reverts as `ApprovalExpired`. Reject is never blocked.
- ABI lines for `payBySig`, `DOMAIN_SEPARATOR`, `APPROVAL_WINDOW`, `SignatureExpired`, `BadSignature`, `ApprovalExpired` were added to `sdk/src/abi.js` and `web/js/abi.js` by the controller so the parity tests pass. Still to do: Account 2 plain sentences in the SDK explain table; Account 3 a 24 hour countdown on the Queue and plain messages for the three new errors.
- T1.15 (hash lock) is next for Account 1, then T1.16 only if gates pass. T2.18 (relayer) is unblocked.
- Account 3 report of 25 Nov (T3.13 to T3.18, T3.15): seven PRs, merge order T3.13, T3.14, T3.16, T3.17, T3.18, T3.15. T3.20 and T3.19 colour work stay on hold until the palette is published.

### 1.16 Deployed to chain 44005 (25 Nov 2026)

- The owner deployed from commit `e7f7477`: PayeeRegistry `0xF756983908E96f4EcAb19DB22338290FaFCE83bF`, AllowanceVault `0x2123A93083f6c7bb351296d0aBa33A18caEFC3BE`, both in block 4107944, 2,534,007 gas total at 1 gwei. `vault.token()` is tUSD8 and `vault.registry()` is the registry (read back with `cast call`). Both are source verified on the explorer with the Blockscout verifier (`Pass - Verified`).
- This is the audited version with `payBySig` and the 24 hour approval window. T1.15 (hash lock) is not in it. If T1.15 lands, it is deployed as a second vault and `config/addresses.json` is updated once; the registry can be reused.
- tUSD8 is a legacy (zos style) proxy: slot `0x7050c9e0...f8c3` holds `0xd6be708f41b07b2f4a7b48889b8e16626e317597`. The organisers can change its logic. Not yet checked: whether the implementation can blacklist or pause.
- Builders 2 and 3 use the addresses from `config/addresses.json`. Nothing has run on the deployed contracts yet; the first live run is `bash integration/run.sh --live`.

### 1.17 First live run on chain 44005 (25 Nov 2026)

- `bash integration/run.sh --live` ran from the owner's machine against the deployed vault and registry: 12 PASS, 0 FAIL, every transaction with an explorer link in `integration/last-live-run.md`. Money: 0.07 tUSD8 left the vault and was swept back; the vault holds 1.93 tUSD8 for the owner.
- The code check inside the run (`verify-bytecode.sh`) reported MATCH for both contracts, after the checker was taught the vault's two extra immutables (chain id and the EIP-712 domain separator).
- Node on the owner's machine needed `NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"` to reach the RPC (without it: ETIMEDOUT). T2.23(a) makes this permanent in the engine and the tester.
- Finality in the run was the 30 second confirmation fallback, not the chain's `finalized` tag. The agent `0xe57b01D440Fc55BE030695BE96E8F875Afe182D9` stays registered with daily 0.80 tUSD8 test rules.
- Not covered by this run: `payBySig`, the Payee Shield, the web app in live mode, a real wallet, the red team page.

### 1.18 T1.15 hash lock built (26 Nov 2026, by the controller, not yet deployed)

- Built by the controller because all three builder accounts hit their limits. It needs an independent review by a builder account before it is deployed and before anything calls it audited. Not deployed. The vault on chain 44005 (`0x2123...C3BE`) does not have it.
- Differences from 1.8, decided while building: (1) `withdraw(amount)` also reverts `HashLockRequired` when a lock is active, has codes left and `amount >= threshold`; the new `withdrawWithCode(amount, code)` is the way out. Without this an attacker holding only the owner key could empty the vault, so the lock would have protected approvals only. Below the threshold nothing needs a code. (2) `approvePaymentWithCode` also works below the threshold and always uses a code. (3) New errors: `HashLockRequired`, `BadHashCode`, `InvalidHashLock` (length not 1 to 1,000), `NoActiveHashLock` (no lock, or every code used). (4) `HashLockUsed(owner, receiptId, remaining)` has `receiptId` 0 for a withdrawal. (5) `NotPending` is reported before `HashLockRequired`. (6) A failed approval or withdrawal never uses up a code, because the whole call reverts. (7) No new immutables, so the bytecode checker still expects 12 slots.
- Honest scope, unchanged: it protects LARGE approvals and large withdrawals against an attacker who holds only the owner's ECDSA key. Amounts below the threshold are not protected. It does not help if the attacker also has the codes. It does not make the owner key post-quantum. Lost codes mean large amounts cannot move until the lock is used up and renewed (an exhausted lock is replaced without a code, and while it is exhausted nothing is protected).
- Tests: `contracts/test/HashLock.t.sol`, 35 tests (one is the shared vector with the SDK) (set, replace, disable, valid, wrong, replayed, skipped, wrong owner or vault or chain, threshold below, equal and above, threshold 0, window, re-checks, exhaustion and renewal, withdraw gate, the attacker case, gas, one fuzz walk of the chain at 1,000 runs). Whole suite: 261 pass in the Foundry 1.9.0 summary (263 test functions). Gas of one `approvePaymentWithCode`: 161,517 including the token transfer. Opcode scan: 0 Cancun opcodes. ABI files regenerated; `sdk/src/abi.js` and `web/js/abi.js` have the new lines. Slither was NOT re-run (the controller's sandbox cannot download a compiler); a builder must run it.
- SDK helpers (`sdk/src/hashlock.js`: `generateHashChain`, `nextCode`, `setHashLockArgs`, `isNextCode`, 6 tests) are done and match the contract vector. MCP server tools for the lock are still open.
- Still to do: independent review and Slither (Builder 1 when reset), web screen (T3.22), red team attack `stolen_owner_key` (T2.23b), second vault deploy reusing the registry, then `config/addresses.json`.

### 1.19 Node network fix done (26 Nov 2026)

- T2.23(a) is in `main`: `sdk/src/net.js` sets IPv4 first and turns off address auto selection from code (same effect as `NODE_OPTIONS="--dns-result-order=ipv4first --no-network-family-autoselection"`). Importing the SDK applies it; the engine start, `probe-chain.mjs` and `integration/src/main.mjs` call it too. A connect timeout that survives the retries carries the plain hint. The owner no longer needs the NODE_OPTIONS line. Tested with a fake timeout; not yet run against the real RPC from the owner's machine.

### 1.20 Hash lock screen built (26 Nov 2026, controller)

- Web: the Rules page has a Hash lock card (create with an amount and 10, 50 or 100 codes; the secret is made in the browser, the codes file downloads BEFORE the lock is sent, nothing secret goes on the network, a test checks it). The Queue and Withdraw ask for a code when the amount is at or above the lock amount. Turning the lock off needs the next code. A vault without `hashLockOf` (the one deployed on 25 Nov) shows "Not on this vault" and nothing else changes.
- `Core.lockStep`, `lockChain`, `lockPickCode` match the contract and SDK vector. Not tested: the live path against a real chain with the lock (no such vault exists until the second deploy).
- Still open for the web: the Quantum safety panel (T3.25), a red team page entry for the stolen owner key (T2.23b needs the engine part first).

### 1.24 Ledger room re-skin built (28 Nov 2026, controller)

- `web/css` rewritten to docs/DESIGN.md: graphite tokens with one amber accent, self hosted Geist (`web/fonts`), wall meter, ledger rows, checkpoint line, left navigation rail and a full width multi column layout on desktop (cap about 1680 px), single column with bottom tabs on phones.
- No behaviour, element id or API change. New tests: `design-lint.test.mjs`, contrast for every token pair in both themes, `browser/ledger.mjs` (5 widths, both themes). Not tested on a real phone, Safari or Firefox.

### 1.18.1 Hash lock reworked after an independent review (27 Nov 2026, supersedes the rules in 1.8 and 1.18 where they differ)

A fresh reviewer (a separate agent that had not seen the design reasoning, read only, no compiler) read PR 58 on 27 Nov and reported a critical bypass and a high severity drain. The controller checked each finding against the code before acting. The contract, tests, SDK and ABIs were reworked on branch `t1-15-hash-lock`. **The reworked version has not had a second independent review. Slither has not been run.**

Findings and what changed:
1. **Critical, fixed.** With only the owner key an attacker could `setAgent` a new key with huge limits, `setPayeeAllowed` his own address, and pay at once, with no code. Now, while a lock is on (`head != 0`), `setAgent`, `updateRules` and `setPayeeAllowed(..., true)` revert `HashLockRequired`. The `...WithCode` variants (`setAgentWithCode`, `updateRulesWithCode`, `setPayeeAllowedWithCode`) take a code. Removing a payee, `revokeAgent`, `rejectPayment` and `deposit` stay free (they only tighten or add funds).
2. **High, fixed.** The per call threshold on withdrawals allowed draining in pieces. Now `withdraw` reverts `HashLockRequired` for any amount while a lock is on. `withdrawWithCode` is the only way. The threshold now applies to `approvePayment` only.
3. **Medium, documented, not fixed.** A code shown on the network before it is mined is one time authority for any single action. Whoever holds the owner key and sees it first can use it first, up to the full balance. A commit and reveal step would close this and is not built. Use it only through a path that does not show the code early. Tested as an honest limit.
4. **Medium, fixed.** A lock could switch itself off by running out of codes, and then be replaced with no code. Now a lock stays on until the owner replaces or disables it with a code. The last code of a chain is reserved for `setHashLock` (`LastCodeReserved` for any other action), so `remaining` counts usable codes only.
5. **Medium, fixed.** `setHashLock(anchor, length, threshold, code, proof)` now needs the proof `c[n-1]` with `H(proof) == anchor` (`BadHashProof`). A chain derived for the wrong owner, vault or chain is caught when set, not when the owner is already locked out. The proof becomes the head and is public from then on. `length` is now 3 to 1000: one proof, one reserved, the rest usable.
6. **Low, fixed.** An anchor can be used once per owner (`AnchorReused`), so old revealed codes cannot come back to life.
7. **Known limit.** An agent payment at or below that agent's own `approvalThreshold` executes without the owner, lock or no lock. That is the agent's existing rule, set before the lock or with a code. Agents keep working under their existing rules while the lock is on.

New honest scope sentence: while a lock is on, someone who holds only the owner's ECDSA key cannot withdraw, add or change an agent, allow a payee, or approve a payment at or above the threshold without a code, unless they can see a code before it is mined. It does not make the owner key post-quantum. Lost codes mean those actions are blocked until the owner rotates with the reserved code, which is why the reserved code must be kept.

Tests: `contracts/test/HashLock.t.sol` 45 tests, whole contract suite 271 pass (Foundry, local, 27 Nov). SDK `sdk/src/hashlock.js`: `setHashLockArgs` now returns five values (the fifth is the proof), `nextCode(chain, remaining)` returns `c[remaining]`, `usableCodes`, `reservedOnly`, `MIN_LOCK_LENGTH` 3. Web screen (PR 59) and docs must follow: the Rules page needs a code for add or change agent and allow payee while a lock is on.

### 1.21 ERC-4337 and ERC-8004 re-measured (27 Nov 2026)

- `cast code` on rpc-test.qday.info, run by the owner on 26 Nov: code exists at `0xF45E7f39Caba1d2055f613970575a7e7069636Be` (the ERC-8004 registry another team uses) and at the canonical EntryPoint v0.7 `0x0000000071727De22E5E9d8BAf0edAc6f37da032`. This replaces the 18 Nov wording "not live" in sections 9 and 12 for those two addresses. The canonical ERC-8004 addresses still had no code on 18 Nov; not re-checked.
- We still do not integrate or claim ERC-4337 or ERC-8004. Open question for the controller: an optional read of that registry in the payee check. Needs its interface read from chain first.

### 1.22 judge-rerun (27 Nov 2026)

`integration/judge-rerun.sh` (code `integration/src/judge-rerun.mjs`) is a read-only, keyless re-check of `integration/last-live-run.md`: it fetches each listed transaction receipt, decodes vault events and prints MATCH or MISMATCH per case, exit 0 only if all match. Offline test: `integration/test/judge-rerun.test.mjs` (6 tests, fake chain). Run against the real RPC on 27 Nov 2026 on the owner's machine: RESULT MATCH, 13 of 13 rows, 60 transactions (`integration/last-judge-rerun.txt`). It adds no contract or API change.

### 1.23 PayeeKeys and post-quantum payee statements (27 Nov 2026, branch ctl/pq-payee-keys)

New contract `PayeeKeys(registry, changeDelay)`: `commit(nameHash, keyHash)`, `cancelChange(nameHash)`, `lock(nameHash)`, `keyOf(nameHash) -> (active, pending, pendingAt, committedAt, locked)`; events KeyCommitted, KeyChangeProposed, KeyChangeCancelled, KeyLocked; errors NotNameOwner, ZeroKeyHash, KeyLockedForever, NothingToLock, NoPendingChange, SameKey. Only the address the registry lists for the name may call. No change to the vault or registry.
SDK: `parapet-sdk` (and subpath `parapet-sdk/pq`) exports pqKeygen, pqKeyHash, statementDigest, signStatement, verifyStatement. Digest = keccak256(abi.encodePacked("parapet-payee-statement-v1", chainId, registry, nameHash, payee, notBefore, notAfter)); signed with ML-DSA-65 using context "parapet-payee-v1".
Engine: `POST /api/payee/statement {statement, publicKey}` (501 if `PAYEE_KEYS_ADDRESS` unset, 400 `statement_rejected` or `no_key_committed`); `GET /api/payee/check` gains optional `pq: {level: none|attested|warning|unknown, status, keyCommitted, keyHash, committedAt, locked, pendingChange, notAfter}` only when the verdict is match and the feature is on. Verdict values unchanged. Full text and scope: docs/PQ_PAYEE_IDENTITY.md.

### 1.25 recentlyMoved and the audit CSV (1 Dec 2026, controller)
`GET /api/payee/check` (engine) and `check()` (SDK) gain an optional `recentlyMoved: {movedAt, hoursAgo, previousPayee}` when the registered name's payee address changed within `MOVED_WINDOW_HOURS` (default 72) of now. `movedAt` is ISO 8601 UTC, `hoursAgo` a number rounded to 0.1, `previousPayee` a checksummed address. Source: the registry's name transfer / re-register events (see contracts/src/PayeeRegistry.sol). It never changes the verdict and is absent when nothing moved. The web check shows an amber line "This name moved to a new address N hours ago. Check with the payee by another route."
Audit CSV (one row per receipt, header exactly): `time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url`. Engine `GET /api/receipts.csv` and SDK `receiptsToCsv(receipts)` produce it; the web Receipts view builds the same CSV client side from the data it already holds. Values that start with `=`, `+`, `-` or `@` are prefixed with a single quote (spreadsheet formula injection).
