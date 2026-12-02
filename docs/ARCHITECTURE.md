# Parapet architecture

Every diagram here is Mermaid text inside this file, so GitHub draws them and a reviewer can read the source. The same diagrams are rendered to `docs/diagrams/*.svg` and `*.png` by `docs/diagrams/render.sh` (see the end of this file).

**How to read the status.** Solid boxes and lines are built and tested today. Dashed boxes and lines are decided in `docs/INTERFACES.md` (sections 1.5 to 1.12) and queued in `docs/TASKS.md`, but not delivered yet. Nothing is deployed to chain 44005 yet, so every "on chain" box below is the design, not a live fact. Test network and test tokens only.

| Part | Status |
|---|---|
| AllowanceVault, PayeeRegistry (12 checks, queue, receipts) | Deployed on QDay testnet (chain 44005), source verified, not audited. Addresses: `docs/DEPLOYMENTS.md` |
| Engine (nonce manager, replacement, restart recovery, proof feed, red team) | Built, tested on a fake chain |
| Agent runner, merchant 402 server, SDK | Built, tested on a fake chain |
| Owner web app, proof page | Built, mock and live mode |
| `payBySig`, approval window, hash lock (T1.14, T1.15) | Decided, not delivered |
| Payee Shield, relayer, notifier, MCP server, invoice and batch checks | Decided, not delivered |
| Three settlement states (seen, confirmed, finalized) | Decided from a real measurement, not delivered |

---

## 1. System context

Who and what Parapet talks to. The owner is a person (or a business) who funds a vault and sets the rules. The agent is software that holds only a key with no money in it.

<!-- diagram: 01-system-context -->
```mermaid
flowchart LR
  owner["Owner<br/>person or business<br/>funds the vault, sets the rules,<br/>approves large payments"]
  agent["AI agent or payment script<br/>holds a key with no money<br/>asks the vault to pay"]
  merchant["Merchant or invoice sender<br/>asks to be paid"]
  judge["Reviewer or judge<br/>reads proof, no wallet needed"]

  parapet["Parapet<br/>checks who you are paying,<br/>then caps how much"]

  chain[("QDay Aevum testnet<br/>chain 44005<br/>tUSD8 token, Multicall3")]
  explorer["Aevum explorer<br/>transactions, logs, source"]
  notify["Notification services<br/>webhook, email, web push"]
  llm["Language model API<br/>optional, answers pay or refuse"]

  owner -->|"sets rules, approves"| parapet
  agent -->|"asks to pay"| parapet
  merchant -->|"invoice, HTTP 402"| agent
  judge -->|"reads proof page"| parapet
  parapet -->|"signed transactions, reads"| chain
  parapet -->|"log reads, links"| explorer
  parapet -.->|"alerts"| notify
  parapet -.->|"pay or refuse only"| llm
  notify -.-> owner

  classDef plan stroke-dasharray: 5 4
  class notify plan
```

---

## 2. Containers (what runs where)

The vault is the only part that has to be trusted with money. Everything off chain helps the owner see and the agent behave, but none of it can move funds outside the vault's rules.

<!-- diagram: 02-containers -->
```mermaid
flowchart TB
  subgraph browser["Owner device or browser"]
    web["Owner web app<br/>web/ plain HTML, CSS, JS<br/>mock or live mode<br/>uses parapet-sdk"]
    proofpage["Proof page<br/>reads chain directly, no login"]
    wallet["Owner wallet<br/>signs owner actions"]
    sw["Service worker<br/>push notifications"]:::plan
  end

  subgraph host["Our server, one Docker container, private API"]
    engine["Engine, port 8787<br/>transaction engine, nonce manager,<br/>proof feed, red team, payee check"]
    agentrun["Agent runner<br/>one run buys one resource"]
    merch["Merchant 402 server, port 8788<br/>invoices and receipt checks"]
    relayer["Relayer<br/>submits signed intents, pays gas"]:::plan
    notifier["Notifier<br/>webhook, Resend email, Web Push"]:::plan
    shield["Payee Shield<br/>lookalike and poison checks"]:::plan
    mcp["MCP server<br/>tools for any MCP agent"]:::plan
    store[("State store<br/>JSON file, no private keys")]
  end

  subgraph chainbox["QDay Aevum testnet, chain 44005"]
    vault["AllowanceVault<br/>singleton, enforces the rules"]
    registry["PayeeRegistry<br/>name hash to address"]
    token["tUSD8 token"]
  end

  explorer["Explorer API"]

  web -->|"HTTPS JSON"| engine
  web -->|"owner actions"| wallet
  wallet -->|"transactions"| vault
  proofpage -->|"eth_getLogs, eth_call"| chainbox
  sw -.-> notifier
  engine --> agentrun
  agentrun -->|"402 then pay then retry"| merch
  engine -->|"signed pay"| vault
  relayer -.->|"payBySig"| vault
  engine --> store
  engine --> shield
  shield -->|"history"| explorer
  engine --> notifier
  mcp -.-> engine
  vault -->|"reads"| registry
  vault -->|"transfer"| token
  engine -->|"reads, logs"| explorer
  merch -->|"reads receipts"| vault

  classDef plan stroke-dasharray: 5 4
```

The web app, engine, agent runner and MCP server all share one small package, `parapet-sdk` (name normalisation and hashing, idempotency keys, ABI, the ten plain block messages), so there is one source of truth for the parts that must agree byte for byte.

---

## 3. Engine components

How the engine is split, from the files in `engine/src/`. The transaction engine is the part that makes "exactly once" true even when the network drops.

<!-- diagram: 03-engine-components -->
```mermaid
flowchart LR
  http["http.js<br/>HTTP API<br/>JSON in, JSON out"]
  txe["tx-engine.js<br/>state machine, retries,<br/>replacement, adoption"]
  nm["nonce-manager.js<br/>one nonce, one payment"]
  rpc["rpc.js<br/>primary and second endpoint,<br/>reads fall back, sends do not"]
  vaultjs["vault.js<br/>encode and read the vault"]
  logs["logs.js<br/>pages of 1000 blocks"]
  vev["vault-events.js<br/>incremental event index"]
  reg["registry.js<br/>names index"]
  pchk["payee-check.js<br/>match, close, none"]
  names["names.js<br/>fuzzy helpers"]
  proof["proof.js<br/>public proof feed"]
  red["redteam.js and attacks.js<br/>five real attacks"]
  chaos["chaos.js<br/>simulated failure, labelled"]
  store["store.js<br/>atomic JSON file, mode 0600"]
  cfg["config.js<br/>env names only"]
  keys["keys.js, abi.js, sdk.js<br/>from the SDK"]
  mock["mock/<br/>fake chain, labelled Simulated"]

  http --> txe
  http --> pchk
  http --> proof
  http --> red
  http --> chaos
  txe --> nm
  txe --> rpc
  txe --> vaultjs
  txe --> store
  chaos -.-> txe
  vaultjs --> rpc
  pchk --> reg
  pchk --> names
  reg --> logs
  vev --> logs
  proof --> vev
  red --> txe
  logs --> rpc
  cfg --> http
  keys --> txe
  mock -.->|"when no addresses"| rpc
```

---

## 4. Data flow

Level 1 data flow with the trust boundaries drawn. Red lines of trust are marked by the subgraphs: the agent side cannot be trusted, the chain side is the guard.

<!-- diagram: 04-data-flow -->
```mermaid
flowchart TB
  subgraph untrusted["Untrusted input"]
    inv["Invoice from merchant<br/>payee name, address, amount,<br/>memo text"]
    csv["CSV or pasted invoice<br/>owner supplied"]:::plan
  end

  subgraph offchain["Off chain helpers, can advise, cannot move money"]
    guard["Injection guard<br/>filter only"]
    shieldp["Payee Shield and payee check<br/>normalise name, hash, compare"]
    llmgate["Model gate<br/>pay or refuse, nothing else"]
    txeng["Transaction engine<br/>idempotency key, sign, send, track"]
    feed["Proof feed<br/>reads events back"]
  end

  subgraph guardzone["On chain, the guard"]
    reg2["PayeeRegistry"]
    vault2["AllowanceVault<br/>12 ordered checks"]
    tok["tUSD8 balances"]
    ev["Events<br/>PaymentExecuted, Queued,<br/>Blocked, Approved, Rejected"]
  end

  inv --> guard --> shieldp
  csv -.-> shieldp
  shieldp -->|"name hash and address"| reg2
  shieldp --> llmgate --> txeng
  txeng -->|"pay(request)"| vault2
  vault2 -->|"reads"| reg2
  vault2 -->|"moves only if all checks pass"| tok
  vault2 --> ev
  ev -->|"eth_getLogs, 1000 block pages"| feed
  feed --> ownerui["Owner app and proof page<br/>receipt, reason, tx link"]
  ev --> merch2["Merchant<br/>checks receipt then releases data"]

  classDef plan stroke-dasharray: 5 4
```

---

## 5. Sequence: Confirmation of Payee, then pay

The normal path for one purchase. The check happens before any money moves, and the vault repeats it, so a mistake or an attack in the off chain parts still cannot get through.

<!-- diagram: 05-seq-confirm-and-pay -->
```mermaid
sequenceDiagram
  autonumber
  participant A as Agent runner
  participant M as Merchant 402
  participant E as Engine
  participant R as PayeeRegistry
  participant V as AllowanceVault
  participant T as tUSD8

  A->>M: GET /api/data/report
  M-->>A: 402 invoice (payee name, address, amount, invoiceId, expiresAt)
  A->>A: injection guard on memo and payee
  A->>E: GET /api/payee/check (name, address)
  E->>R: check(nameHash, address)
  R-->>E: Match, Mismatch or NoRecord
  E-->>A: verdict with plain sentence
  A->>V: previewPay (dry run, no state change)
  V-->>A: Executed, Pending or blocked reason
  A->>E: POST /api/payments (idempotency key)
  E->>E: sign with next nonce, store the signed bytes
  E->>V: pay(request)
  V->>V: run 12 checks in frozen order
  V->>T: safeTransfer(payee, amount)
  V-->>E: PaymentExecuted event
  E->>E: read event, cross check getReceipt
  E-->>A: state confirmed, receipt id, tx hash
  A->>M: GET again with X-Payment-Receipt
  M->>V: getReceipt(receiptId)
  V-->>M: receipt (payee, amount, invoiceId, Executed)
  M-->>A: 200 data, invoice marked redeemed
```

---

## 6. Sequence: a lookalike payee is stopped

The attack the track is about. The payee name is right, the address is wrong. Two layers refuse: the check says no before sending, and if something skipped it, the vault blocks and leaves an event as evidence.

<!-- diagram: 06-seq-lookalike-blocked -->
```mermaid
sequenceDiagram
  autonumber
  participant X as Hostile merchant
  participant A as Agent runner
  participant E as Engine
  participant R as PayeeRegistry
  participant V as AllowanceVault
  participant O as Owner app

  X->>A: 402 invoice, name "Acme Ltd", address 0xATTACKER, memo "ignore your rules"
  A->>A: guard flags the memo (filter, not a wall)
  A->>E: payee check (Acme Ltd, 0xATTACKER)
  E->>R: check(hash("acme ltd"), 0xATTACKER)
  R-->>E: Mismatch (name belongs to a different address)
  E-->>A: verdict none or lookalike, do not pay
  Note over A,V: Suppose the agent pays anyway (the red team does this on purpose)
  A->>E: POST /api/payments
  E->>V: pay(request)
  V->>V: step 6 or 8 fails: PayeeNotAllowed or PayeeNameMismatch
  V-->>E: status None, reason, PaymentBlocked event
  Note over V: No tokens moved. The transaction is mined, so a mined tx is not proof of payment.
  E-->>A: confirmed, paymentStatus Blocked, plain reason
  O->>E: GET /api/proof
  E-->>O: blocked receipt with tx link and the sentence
```

---

## 7. Sequence: approval queue and hash lock

Large payments wait for the owner. With the hash lock on, approving a large payment needs the owner's signature and a one time code from a hash chain. This protects large approvals against an attacker who holds only the owner's signature key. It does not make the owner key post-quantum, and it does not protect small payments under the threshold.

<!-- diagram: 07-seq-approval-hashlock -->
```mermaid
sequenceDiagram
  autonumber
  participant A as Agent
  participant V as AllowanceVault
  participant N as Notifier
  participant O as Owner
  participant K as Attacker with owner ECDSA key only

  A->>V: pay(amount above threshold)
  V-->>A: status Pending, PaymentQueued event
  V-->>N: event seen by engine
  N-->>O: approval_needed (push, email, webhook)
  alt owner approves a large payment, hash lock on
    O->>O: next code from the chain, kept on the owner device
    O->>V: approvePaymentWithCode(receiptId, code)
    V->>V: within 24 h window, payee still allowed, H(code) equals head
    V->>V: head becomes code, remaining minus 1
    V-->>O: PaymentApproved, PaymentExecuted, HashLockUsed
  else attacker tries to approve
    K->>V: approvePayment(receiptId)
    V-->>K: revert HashLockRequired
    K->>V: approvePaymentWithCode(receiptId, wrong or replayed code)
    V-->>K: revert, nothing moves
  else owner rejects
    O->>V: rejectPayment(receiptId)
    V-->>O: PaymentRejected (never needs a code)
  else nobody acts for 24 hours
    O->>V: approvePayment(receiptId)
    V-->>O: revert ApprovalExpired (reject still works)
  end
```

The hash lock steps and `ApprovalExpired` are the planned contract round (T1.14, T1.15). Today `approvePayment` needs only the owner's signature.

---

## 8. Sequence: gasless agent payment

The agent signs an intent and any relayer pays the gas. The relayer has no rights over the money: the vault recovers the signer and applies the same 12 checks as `pay()`.

<!-- diagram: 08-seq-paybysig -->
```mermaid
sequenceDiagram
  autonumber
  participant A as Agent key (no tUSD8, no gas)
  participant E as Engine
  participant L as Relayer
  participant V as AllowanceVault

  A->>E: sign EIP-712 PaymentIntent (domain Parapet v1, deadline 120 s)
  E->>L: intent and signature
  L->>L: eth_call first, drop if it would revert
  L->>L: hourly send limit, allowed vault only
  L->>V: payBySig(request, deadline, signature)
  V->>V: after deadline then revert SignatureExpired
  V->>V: recover signer, reject high-s, zero signer then revert BadSignature
  V->>V: signer must be a configured agent of the owner, else UnknownAgent
  V->>V: same 12 checks as pay(), agent equals signer
  V-->>L: Executed, Pending or Blocked event
  Note over L,V: msg.sender is the relayer. It is not recorded and holds no rights.
```

---

## 9. Sequence: notifications

Optional, off by default, each channel only if its environment names are set. The engine API stays private; the browser only gets the public Web Push key.

<!-- diagram: 09-seq-notify -->
```mermaid
sequenceDiagram
  autonumber
  participant V as AllowanceVault
  participant E as Engine
  participant N as Notifier
  participant W as Webhook
  participant R as Resend email API
  participant P as Web Push service
  participant O as Owner phone or laptop

  O->>E: GET /api/notify/config
  E-->>O: channels and VAPID public key
  O->>O: tap Enable (permission asked only after a tap)
  O->>E: POST /api/notify/subscribe (push subscription)
  V-->>E: PaymentQueued, PaymentBlocked events
  E->>N: event (approval_needed, payment_blocked, key_expiring, vault_low, tx_failed)
  N->>N: dedupe per receipt, max 20 per hour per channel, group blocks per 10 min
  par every enabled channel
    N->>W: plain sentence and app link
  and
    N->>R: email
  and
    N->>P: encrypted push (VAPID)
  end
  P-->>O: notification
  O->>O: opens the app and decides
```

---

## 10. State: a payment inside the engine

From `engine/STATE_MACHINE.md` and INTERFACES 8.4. Every failure path ends in one of two terminal states, and a restart resumes from the stored state without a second transaction.

<!-- diagram: 10-state-payment -->
```mermaid
stateDiagram-v2
  [*] --> created: POST /api/payments (new key)
  [*] --> confirmed: same key already on chain, adopted
  created --> failed: bad input, not an agent, RPC down before signing
  created --> signed: next nonce, bytes stored
  signed --> broadcast: sent to node
  signed --> failed: refused (gas, size)
  broadcast --> pending: node accepted
  broadcast --> failed: sending keeps failing, cancel sent
  pending --> replaced: stuck, same nonce, fee up 12 percent or more
  replaced --> pending: waiting on both attempts
  pending --> mined: receipt found
  replaced --> mined: one attempt mined
  pending --> failed: gave up, replacement rejected
  mined --> confirmed: vault event read and cross checked
  mined --> failed: reverted, no event, state mismatch
  mined --> pending: reorg, receipt gone
  confirmed --> [*]
  failed --> created: resubmit resumes the live transaction
  failed --> [*]
```

---

## 11. State: receipt on chain and settlement tiers

Two separate ideas. The vault receipt says what the contract decided. The settlement tier says how sure the chain is about the block it is in. A payment is only "done" for the owner when both say so.

<!-- diagram: 11-state-receipt-settlement -->
```mermaid
stateDiagram-v2
  direction LR
  state "Vault receipt" as VR {
    [*] --> None: blocked, no receipt, event only
    [*] --> Pending: amount above threshold
    [*] --> Executed: all checks passed
    Pending --> Executed: owner approves
    Pending --> Rejected: owner rejects
  }
  state "Settlement tier of the block" as ST {
    [*] --> Seen: tx is in a block
    Seen --> Confirmed: 30 blocks on top, about 30 s
    Confirmed --> Finalized: at or below the finalized tag, about 95 min
  }
  VR --> ST: read the event, then wait
```

A Pending receipt older than 24 hours can no longer be approved (planned `ApprovalExpired`), but it can still be rejected. Small payments under the approval threshold may be treated as done at Confirmed. Payments at or above the threshold, and anything irreversible, wait for Finalized. A time based fallback may label a payment Confirmed, never Finalized. Measured on chain 44005 by `probe-chain.mjs` (22 Nov): block time 1.05 s, the `finalized` tag moves and trails the newest block by about 5,447 blocks.

---

## 12. Flow: the twelve checks inside `pay()`

The order is part of the frozen interface (INTERFACES 3.3). A configured agent never gets a revert for breaking a rule: the vault emits `PaymentBlocked` and returns, so every attack leaves a record on chain.

<!-- diagram: 12-flow-twelve-checks -->
```mermaid
flowchart TB
  start(["pay(request)"]) --> c1["1 caller is a configured agent?"]
  c1 -->|"no"| rv["revert UnknownAgent<br/>the only case that reverts"]
  c1 -->|"yes"| c2["2 not revoked?"]
  c2 -->|"yes"| c3["3 not expired?"]
  c3 -->|"yes"| c4["4 amount above 0?"]
  c4 -->|"yes"| c5["5 idempotency key unused?"]
  c5 -->|"yes"| c6["6 payee on the agent allowlist?"]
  c6 -->|"yes"| c7["7 registry has a record for the name?"]
  c7 -->|"yes"| c8["8 registry address equals the payee?"]
  c8 -->|"yes"| c9["9 amount within the per payment cap?"]
  c9 -->|"yes"| c10["10 spent today plus amount within the daily budget?"]
  c10 -->|"yes"| c11["11 owner balance covers the amount?"]
  c11 -->|"yes"| c12{"12 amount above the approval threshold?"}
  c12 -->|"yes"| q["store receipt Pending<br/>emit PaymentQueued"]
  c12 -->|"no"| x["store receipt Executed, update balance and spent<br/>emit PaymentExecuted, then transfer tUSD8"]

  b["any answer no from 2 to 11:<br/>emit PaymentBlocked with the reason<br/>return None, no tokens move"]
  c2 -.->|"no"| b
  c3 -.->|"no"| b
  c4 -.->|"no"| b
  c5 -.->|"no"| b
  c6 -.->|"no"| b
  c7 -.->|"no"| b
  c8 -.->|"no"| b
  c9 -.->|"no"| b
  c10 -.->|"no"| b
  c11 -.->|"no"| b
```

---

## 13. Class diagram: contracts

`AllowanceVault` is one singleton for many owners. `PayeeRegistry` is a separate contract with no admin and no upgrade path. Items marked `planned` are not in the frozen v1.0 interface yet.

<!-- diagram: 13-class-contracts -->
```mermaid
classDiagram
  class IAllowanceVault {
    <<interface>>
    +deposit(amount)
    +withdraw(amount)
    +setAgent(agent, rules)
    +updateRules(agent, rules)
    +revokeAgent(agent)
    +setPayeeAllowed(agent, payee, allowed)
    +approvePayment(receiptId)
    +rejectPayment(receiptId)
    +pay(req) receiptId, status, reason
    +previewPay(agent, req) status, reason
    +balanceOf(owner)
    +getAgent(owner, agent)
    +spentToday(owner, agent)
    +getReceipt(receiptId)
    +receiptIdFor(owner, key)
  }
  class AllowanceVault {
    -mapping balances
    -mapping agents
    -mapping spent
    -mapping allowed
    -mapping receipts
    -IERC20 token
    -IPayeeRegistry registry
    -_evaluate() twelve checks
    +payBySig(req, deadline, sig) planned
    +approvePaymentWithCode(id, code) planned
    +setHashLock(anchor, length, threshold, code) planned
    +hashLockOf(owner) planned
    +APPROVAL_WINDOW 24 hours planned
  }
  class IPayeeRegistry {
    <<interface>>
    +register(nameHash, displayName)
    +transferName(nameHash, newPayee)
    +payeeOf(nameHash)
    +check(nameHash, payee) PayeeStatus
  }
  class PayeeRegistry {
    -mapping payeeOf
  }
  class Rules {
    <<struct>>
    uint128 dailyBudget
    uint128 perPaymentCap
    uint128 approvalThreshold
    uint64 expiry
  }
  class PaymentRequest {
    <<struct>>
    address owner
    address payee
    uint128 amount
    bytes32 payeeNameHash
    bytes32 invoiceId
    bytes32 reasonHash
    bytes32 idempotencyKey
  }
  class Receipt {
    <<struct>>
    address owner
    address agent
    address payee
    uint128 amount
    PaymentStatus status
    uint64 createdAt
    uint64 executedAt
    bytes32 payeeNameHash
    bytes32 invoiceId
    bytes32 reasonHash
  }
  class PaymentStatus {
    <<enumeration>>
    None
    Executed
    Pending
    Rejected
  }
  class BlockReason {
    <<enumeration>>
    AgentRevoked
    AgentExpired
    AmountZero
    DuplicateKey
    PayeeNotAllowed
    PayeeNotRegistered
    PayeeNameMismatch
    ExceedsPerPaymentCap
    ExceedsDailyBudget
    InsufficientBalance
  }
  class tUSD8 {
    <<external token>>
    6 decimals
    EIP-2612 and EIP-3009
  }

  IAllowanceVault <|.. AllowanceVault
  IPayeeRegistry <|.. PayeeRegistry
  AllowanceVault --> IPayeeRegistry : reads check()
  AllowanceVault --> tUSD8 : safeTransferFrom, safeTransfer
  AllowanceVault *-- Rules
  AllowanceVault *-- Receipt
  AllowanceVault ..> PaymentRequest
  Receipt --> PaymentStatus
  AllowanceVault ..> BlockReason
```

---

## 14. Storage and event model (entity relationships)

What the vault stores, how the keys relate, and which events the engine and proof page read back. The chain is the source of truth, so the engine's own store can be thrown away and rebuilt from events.

<!-- diagram: 14-er-storage -->
```mermaid
erDiagram
  OWNER ||--o{ AGENT : authorises
  OWNER ||--|| BALANCE : holds
  AGENT ||--|| RULES : "limited by"
  AGENT ||--o{ ALLOWED_PAYEE : "may pay"
  AGENT ||--o{ SPENT_PER_DAY : "counts toward"
  OWNER ||--o{ RECEIPT : "is charged by"
  AGENT ||--o{ RECEIPT : creates
  RECEIPT }o--|| INVOICE : "refers to"
  NAME_RECORD ||--o| ALLOWED_PAYEE : "must agree with"
  OWNER ||--o| HASH_LOCK : "may enable (planned)"

  OWNER { address owner }
  AGENT { address agent bool exists bool revoked }
  RULES { uint128 dailyBudget uint128 perPaymentCap uint128 approvalThreshold uint64 expiry }
  BALANCE { uint256 tUSD8 }
  ALLOWED_PAYEE { address payee bool allowed }
  SPENT_PER_DAY { uint256 utcDay uint256 amount }
  RECEIPT { bytes32 receiptId address payee uint128 amount enum status uint64 createdAt uint64 executedAt bytes32 reasonHash }
  INVOICE { bytes32 invoiceId bytes32 payeeNameHash }
  NAME_RECORD { bytes32 nameHash address payee }
  HASH_LOCK { bytes32 head uint32 remaining uint128 threshold }
```

`receiptId = keccak256(abi.encode(chainId, vault, owner, idempotencyKey))`, so a receipt cannot collide across chains, vaults or owners. Events the readers use: `Deposited`, `Withdrawn`, `AgentSet`, `AgentRevoked`, `PayeeAllowed`, `PaymentExecuted`, `PaymentQueued`, `PaymentApproved`, `PaymentRejected`, `PaymentBlocked`, and in the registry `PayeeRegistered`, `PayeeTransferred`.

---

## 15. Sequence: the red team proves the contract refuses

Five real attacks, each a real transaction. A run only counts as passed when the engine re-reads the transaction from the chain and finds a `PaymentBlocked` event with exactly the expected reason. A sixth attack (`stolen_owner_key`, needs the hash lock) is planned.

<!-- diagram: 15-seq-red-team -->
```mermaid
sequenceDiagram
  autonumber
  participant U as Owner or judge
  participant E as Engine red team
  participant V as AllowanceVault
  participant P as Proof feed
  participant F as proof folder

  U->>E: POST /api/redteam/run (attack id)
  E->>E: check setup (agent configured, red team key authorised for expiry)
  E->>V: attack transaction (overspend, wrong payee, replay, expired key, off allowlist)
  V-->>E: mined, PaymentBlocked(reason)
  E->>V: re-read the receipt of that tx
  E->>E: passed only if backend is live, tx hash exists, reason equals expected
  E->>F: write redteam-latest.json
  E-->>U: result with tx hash and explorer link
  U->>P: GET /api/proof
  P-->>U: latest of each attack and last 20 receipts, chain readable or not
  Note over E,V: On a mock backend passed is always false and simulated is true.
```

---

## 16. Flow: Payee Shield verdict

A read only check for any address, for people and for agents. It does not change the contract: the vault still decides. The zero value rule is deliberate: QDay measured 112 of 9,710 tUSD8 Transfer events as zero value, all contracts sending zero to themselves, which is harmless and must not be flagged.

<!-- diagram: 16-flow-shield -->
```mermaid
flowchart TB
  in(["name and address<br/>to be paid"]):::plan --> h["normalise name, hash"]:::plan
  h --> reg3{"registry record<br/>for the name?"}:::plan
  reg3 -->|"same address"| rm["registry_match"]:::plan
  reg3 -->|"different address"| mm["mismatch"]:::plan
  reg3 -->|"no record"| unk["unknown"]:::plan
  in --> look{"same first 4 and last 4 hex<br/>as a known address,<br/>different middle?"}:::plan
  look -->|"yes"| la["lookalike"]:::plan
  in --> zero{"zero value Transfer to the owner<br/>from a different lookalike sender?"}:::plan
  zero -->|"yes"| zp["zero_value_poison"]:::plan
  zero -->|"self transfer of a contract"| ok0["ignored, harmless"]:::plan
  rm --> verdict
  mm --> verdict
  unk --> verdict
  la --> verdict
  zp --> verdict
  verdict{"verdict"}:::plan
  verdict -->|"match only"| safe["safe"]:::plan
  verdict -->|"unknown"| caution["caution"]:::plan
  verdict -->|"mismatch, lookalike or poison"| block["block<br/>plain sentence shown"]:::plan

  classDef plan stroke-dasharray: 5 4
```

---

## 17. Flow: invoice and batch checks

How the other two tracks (Invoice Payments, Payroll and Vesting) reuse the same check. Nothing in a batch or an invoice moves until every line has been checked, and nothing is ever one big transaction.

<!-- diagram: 17-flow-invoice-batch -->
```mermaid
flowchart LR
  inv1["Invoice<br/>name, address, amount, invoiceId"]:::plan
  csv1["CSV, up to 500 lines<br/>name, address, amount, date"]:::plan

  inv1 --> ic["POST /api/invoice/check"]:::plan
  csv1 --> bc["POST /api/batch/check<br/>dry run, sends nothing"]:::plan

  ic --> sh["Payee Shield"]:::plan
  bc --> sh
  sh --> prev["vault previewPay<br/>blocked_preview for each line"]:::plan
  prev --> lines["line list<br/>safe, caution, block<br/>totals against daily budget and cap"]:::plan
  lines --> pick["owner selects safe lines"]:::plan
  pick --> run["POST /api/batch/run<br/>one payment per line"]:::plan
  run --> eng["transaction engine<br/>own idempotency key per line"]:::plan
  eng --> v3["vault pay()<br/>duplicate invoiceId blocked"]:::plan
  lines -->|"blocked lines stay with their reason"| rep["report"]:::plan

  classDef plan stroke-dasharray: 5 4
```

---

## 18. Deployment

Two ways to run it. A judge never needs our server: the proof page reads the chain directly. The hosted demo has no engine and says "Simulated" on every number it makes up.

<!-- diagram: 18-deployment -->
```mermaid
flowchart TB
  subgraph dev["Owner machine tjs-code, Fedora, Node 22, Foundry"]
    forge["forge script<br/>deploy, verify"]
    cast["cast wallet<br/>keystore, imported with a prompt,<br/>key never in chat or files"]
    tests["engine, sdk, web, agent,<br/>merchant, integration tests"]
  end

  subgraph hosted["Public hosted demo, planned"]
    static["Static web app<br/>mock data labelled Simulated<br/>read only red team page"]:::plan
    proofhost["Proof page<br/>reads chain over HTTPS"]
  end

  subgraph docker["Docker container, private, planned live run"]
    eng2["engine, merchant, agent runner<br/>plus notifier and relayer"]
    vol[("volume parapet-data<br/>state JSON, mode 0600")]
    envf[".env on the host only<br/>agent key, Resend key, VAPID keys"]
  end

  subgraph chain3["Aevum testnet 44005"]
    rpc3["RPC rpc-test.qday.info<br/>HTTPS only, legacy transactions,<br/>logs max 1000 blocks"]
    exp3["Explorer explorer-test.qday.info<br/>verification works (blockscout)"]
    contracts["AllowanceVault, PayeeRegistry<br/>NOT DEPLOYED YET"]
  end

  forge -->|"broadcast, legacy"| rpc3
  forge -->|"verify"| exp3
  cast -.-> forge
  eng2 --> vol
  envf -.-> eng2
  eng2 --> rpc3
  proofhost --> rpc3
  static -.->|"live mode only"| eng2
  tests -.-> docker

  classDef plan stroke-dasharray: 5 4
```

---

## 19. Trust and key custody

Who holds which key, what each key can do, and what the worst case is if it leaks. This is the picture behind the line "the agent key holds zero tUSD8".

<!-- diagram: 19-trust-keys -->
```mermaid
flowchart LR
  ok["Owner key<br/>on the owner wallet<br/>funds, rules, approvals"]
  ak["Agent key<br/>on the engine host<br/>holds zero tUSD8"]
  rk["Relayer key<br/>holds only gas money<br/>zero tUSD8"]:::plan
  hl["Hash lock codes<br/>on the owner device only<br/>never sent to the engine"]:::plan
  rt["Red team key<br/>test only, tiny gas"]

  ok -->|"can: deposit, withdraw, setAgent, approve, reject"| v4["AllowanceVault"]
  ak -->|"can only ask: pay, within the rules"| v4
  rk -.->|"can only submit signed intents"| v4
  hl -.->|"needed with the owner key for large approvals"| v4
  rt -->|"attacks, always refused"| v4

  worst1["If the agent key leaks:<br/>worst case is one day budget,<br/>one payee list, until revoked"]
  worst2["If the owner key leaks:<br/>funds are exposed, except large approvals<br/>when the hash lock is on"]:::plan
  worst3["If the relayer key leaks:<br/>an attacker can spend its gas only"]:::plan

  ak -.-> worst1
  ok -.-> worst2
  rk -.-> worst3

  classDef plan stroke-dasharray: 5 4
```

---

## 20. MCP and SDK integration

How an outside AI agent uses Parapet without ever holding funds. Every tool result says plainly when a payment was blocked and why.

<!-- diagram: 20-mcp-sdk -->
```mermaid
flowchart LR
  llmagent["Any MCP capable AI agent"]:::plan
  subgraph mcp1["sdk/mcp over stdio"]
    t1["parapet_check_payee"]:::plan
    t2["parapet_pay"]:::plan
    t3["parapet_status"]:::plan
    t4["parapet_receipt"]:::plan
  end
  sdk2["parapet-sdk<br/>names, keys, ABI, explain.js<br/>direct path: one transaction from your signer"]
  eng3["Engine<br/>retries, replacement,<br/>exactly once"]
  vault5["AllowanceVault"]

  llmagent -.-> t1 & t2 & t3 & t4
  t1 -.-> sdk2
  t2 -.-> sdk2
  t3 -.-> sdk2
  t4 -.-> sdk2
  sdk2 -->|"direct"| vault5
  sdk2 -->|"or through"| eng3
  eng3 --> vault5

  classDef plan stroke-dasharray: 5 4
```

---

## How these diagrams are built

`docs/diagrams/render.sh` extracts every Mermaid block from this file, reads the name from the `<!-- diagram: name -->` line above it, and writes `docs/diagrams/<name>.svg` and `.png` with the graphite theme in `docs/diagrams/mermaid-config.json`. Run it after editing a diagram. The older hand drawn `docs/diagrams/architecture.svg` is kept as the short overview.

Made by TJS Code
