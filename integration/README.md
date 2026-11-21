# Integration tester

One command starts a local chain, deploys the real contracts, and runs the real engine and the real merchant against them.

```bash
bash integration/run.sh              # all cases, about 4 minutes
bash integration/run.sh C07 C09      # only these cases
```

Needs Foundry (`forge`, `anvil`), Node 20 or newer, and npm. Local chain only, throwaway keys made at run time, fake data. Exit code 0 means every row is PASS.

## What is real and what is not

Real: `anvil --hardfork shanghai` with 1 second blocks; the contracts built from `contracts/src` and deployed with `contracts/script/Deploy.s.sol` (after `check-opcodes.sh`); the engine (`TxEngine`, its HTTP API, vault events, registry client); the merchant server; legacy (type 0) transactions.

Stand-ins: a 6 decimal `MockERC20` for tUSD8 (the real tUSD8 sits behind a proxy on QDay, this one does not); two test knobs on the provider (`integration/src/probe.mjs`) that lose the answer to a broadcast or freeze the process, so "lost response" and "restart" happen against a real chain, not a mock.

Every case checks the result on the chain itself (token balances, vault events, `getReceipt`, the agent's nonce), using the ABI from the compiled contracts, not only what the engine reports.

## Cases

| ID | Case | What it proves |
|---|---|---|
| C00 | engine ABI and name hash | Every function, event and error the engine knows exists on the deployed contracts; the engine's name hash equals an independent `keccak256("acme data ltd")` and the registry agrees |
| C01 | normal payment | Merchant 402, engine pays, type 0 tx, finality `final`, tokens moved, `PaymentExecuted`, merchant releases the data |
| C02 | over budget, over cap | `ExceedsDailyBudget` and `ExceedsPerPaymentCap`, event on chain, nothing moved, only the executed payment counts |
| C03 | wrong payee | `PayeeNotAllowed`; then after the owner allows the address, `PayeeNameMismatch`; payee check says Mismatch |
| C04 | lookalike payee | Cyrillic "a" and "Acme Data Limited" are `PayeeNotRegistered` on chain and `close` in the payee check |
| C05 | expired key | Works before expiry, `AgentExpired` after the chain clock moves 120 s |
| C06 | revoked key | `AgentRevoked`; setAgent on the same key still reverts |
| C07 | replay | Engine sends no second tx, 409 on a changed body, a direct contract call says `DuplicateKey`, merchant says `already_redeemed` |
| C08 | approval | `Pending`, nothing moved, merchant refuses, owner approves, paid once, merchant releases, second approval reverts |
| C09 | lost response | Answer lost after the send, and request lost before the send: exactly one transaction and one payment each |
| C10 | restart mid payment | Process dies after the broadcast, and before it: a new engine with the same disk store resumes with the same signed transaction hash, one payment |
| C11 | log paging | After 2,600 extra blocks the payment list still reaches block 0, in 3 getLogs calls, none wider than 1,000 blocks |

## Does the suite fail when it should?

Passing proves little unless the cases can fail. Each of these temporary changes was made, the cases were run, and the change was undone (nothing is committed):

| Change | Cases that went red |
|---|---|
| vault: daily budget check removed | C02 |
| vault: duplicate key check removed | C07 |
| vault: registry check always Match | C03, C04 (payment `Executed`) |
| engine: network errors never recognised | C09 (`state failed`) |
| engine: stored signed tx dropped on restart | C10 (`no second transaction was built`) |

## Not covered

- The real QDay chain: its `finalized` tag, fee market, rate limits and block time. On anvil the `finalized` tag reports block 0 forever, so the engine falls back to counting confirmations after `finalityFallbackMs` (set to 5 s here, the engine default is 120 s). Whether QDay's tag advances is still unknown.
- Stuck transaction replacement (anvil mines every second, so nothing gets stuck).
- The LLM agent (`agent/`), the web app, and prompt injection. The merchant's hostile `/api/poisoned` route is not used here.
- Several owners or several agents racing the same nonce.

Made by TJS Code
