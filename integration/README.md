# Integration tester

One command starts a local chain, deploys the real contracts, and runs the real engine and the real merchant against them.

```bash
bash integration/run.sh              # all cases, about 4 minutes
bash integration/run.sh C07 C09      # only these cases
```

Needs Foundry (`forge`, `anvil`), Node 20 or newer, and npm. Local chain only, throwaway keys made at run time, fake data. Exit code 0 means every row is PASS.

For the same cases against the real testnet, see "Live mode" below.

## What is real and what is not

Real: `anvil --hardfork shanghai` with 1 second blocks; the contracts built from `contracts/src` and deployed with `contracts/script/Deploy.s.sol` (after `check-opcodes.sh`); the engine (`TxEngine`, its HTTP API, vault events, registry client); the merchant server; legacy (type 0) transactions.

Stand-ins: a 6 decimal `MockERC20` for tUSD8 (the real tUSD8 sits behind a proxy on QDay, this one does not); two test knobs on the provider (`integration/src/probe.mjs`) that lose the answer to a broadcast or freeze the process, so "lost response" and "restart" happen against a real chain, not a mock.

Every case checks the result on the chain itself (token balances, vault events, `getReceipt`, the agent's nonce), using the ABI from the compiled contracts, not only what the engine reports.

## Live mode: the same cases on QDay, tiny amounts

```bash
bash integration/run.sh --live --preflight-only    # checks everything, sends nothing
bash integration/run.sh --live                      # the run, writes integration/last-live-run.md
```

**What you need once**

1. The contracts deployed and `config/addresses.json` filled in (`contracts/DEPLOY.md`, steps 2 and 3). The tester reads addresses and deploy blocks only from that file.
2. The owner as an encrypted keystore: `cast wallet import parapet-owner --interactive`. This must be the account that owns the vault balance.
3. The agent key in `integration/.env` (git ignores it). Copy `integration/.env.example` and fill in `AGENT_PRIVATE_KEY` (make one with `cd engine && npm run keygen`) and `OWNER_KEYSTORE`.
4. A few tUSD8 in the vault (`deposit`) and a little native gas money in the owner wallet. The preflight tells you exactly how much.

Names the tool reads (real environment variables win over the file):

| Name | Meaning |
|---|---|
| `OWNER_KEYSTORE` | Keystore name (looked up in `~/.foundry/keystores`) or a file path. Required. |
| `OWNER_KEYSTORE_PASSWORD_FILE` | File holding only the password. If unset, you are asked in the terminal and nothing is echoed. |
| `AGENT_PRIVATE_KEY` | The agent key, testnet only. Required. |
| `RPC_URL` | Optional, defaults to the config file. |
| `LIVE_UNIT` | Base amount every case is built from, default `2000` (0.002 tUSD8). |
| `LIVE_FINALITY_FALLBACK_MS` | How long the engine waits for the `finalized` tag before counting confirmations, default 30000. See the note on finality below. |
| `LIVE_MAX_NATIVE_FUND_WEI` | Safety cap on the gas money sent to any one throwaway wallet. |

**It refuses to run (exit code 2, nothing sent) when**

- `config/addresses.json` has no deployed addresses or deploy blocks (checked first, before any key is read);
- the RPC reports a different chain id than the config;
- there is no code at an address, or the vault points at another token or registry than the config says;
- the code on chain does not match this checkout (it runs `contracts/script/verify-bytecode.sh`; `--no-bytecode-check` skips it);
- the keys are missing, the keystore password is wrong, or the agent and owner are the same address;
- the agent key was revoked earlier (a revoked key never works again);
- the planned requests are not under 1 tUSD8, the owner's vault balance is below the plan, or the owner's gas money looks too low.

**What a run does**

- Prints the plan first: the most it may send in payment requests (counting the ones that will be blocked), what is expected to leave the vault, per case. With the default unit that is at most **0.182 tUSD8**, of which about **0.070 tUSD8** actually moves. A guard inside the run stops it if requests would pass the plan by more than 20 percent.
- Uses the `AGENT_PRIVATE_KEY` agent for most cases. Cases that need an exact daily budget (C02), a short expiry (C05) or burn a key by revoking it (C06) use a throwaway agent key, funded with a little gas by the owner. C05 uses a real 60 second expiry and a real wait. The "paid before expiry" step of C05 is local only.
- Registers a throwaway merchant with a unique name for this run (`Acme Data xxxxx Ltd`), because names cannot be unregistered and the real merchant name is not ours to burn.
- Sends only legacy (type 0) transactions, reads logs in pages of at most 1,000 blocks, and runs the engine with the fallback above.

**Cleanup, even after a failed case or Ctrl-C**

- the tokens the throwaway merchant received go back to the owner wallet;
- the allowlist entries made for the run are removed;
- the shared agent gets its old rules back (if it was new to the vault it keeps the test rules, and the report says so);
- leftover gas money in the throwaway wallets is swept back (best effort).

**The report**

`integration/last-live-run.md` has the result table, the money before and after, every transaction hash as an explorer link, the code check line, the commit, and the cleanup notes. If the RPC host is a local node the title says REHEARSAL and no explorer links are made, so a rehearsal can never be mistaken for a live run. Copy the file into the pull request or hand it to the controller.

**Keys**

The owner is only ever an encrypted keystore. The tool never prints, logs or writes a key, a password or keystore content: every key it holds is registered with a filter that replaces it with `[redacted]` on screen and in the report. Throwaway keys exist only in memory for the length of the run, so an interrupted run can leave them holding a few cents of gas money.

**Finality.** `finalityFallbackMs` is set to 30 s here so a run takes roughly 15 minutes (the rehearsal with a 3 s fallback took 5). INTERFACES 1.4 keeps the engine default at 120 s until T2.15 has measured QDay's `finalized` tag. If the tag does not advance on QDay, every payment spends the whole fallback in the `seen` state.

**How this was tested without QDay.** The sandbox that built it cannot reach QDay. The live mode was rehearsed end to end against a local anvil started with chain id 44005: the real `Deploy.s.sol`, `update-addresses.py`, a real encrypted keystore, the agent key in `.env`, the bytecode check. Results: all 12 cases PASS; the cleanup swept back exactly the 0.070000 tUSD8 that left the vault; an agent that already existed got its exact old rules back; every refusal above fired with exit code 2 (except the gas money check, which was not triggered); no key or password appeared in any output or report. That proves the tooling. It does not prove how QDay's node behaves.

## Judge re-run: read only, no keys

Anyone can re-check our live run without a wallet. This reads the transaction hashes in `last-live-run.md`, fetches each receipt from the chain, decodes the vault events and prints MATCH or MISMATCH per case.

```
bash integration/judge-rerun.sh
```

It sends nothing and needs no key. Exit code 0 only if every case matches. Cases C01 to C10 are checked for the event the report claims (for example C02 must show `PaymentBlocked` with `ExceedsDailyBudget` and `ExceedsPerPaymentCap`); setup, cleanup and C00 and C11 are checked only for a receipt with success status. It also checks the chain id is 44005 and ignores logs from any other contract. It re-reads what happened; it does not re-run the cases (that is `run.sh --live`, which needs the owner keystore).

Tested offline with a fake chain (`node --test integration/test/judge-rerun.test.mjs`, 6 tests: parsing the real report, a full match, a missing receipt, a wrong reason, a foreign contract, a wrong chain id and failed transactions). **Live read, 27 Nov 2026: RESULT: MATCH, 13 of 13 rows, 60 transactions read from the real RPC** (output saved in `integration/last-judge-rerun.txt`). If Node times out, the command already applies the network fix.

## Cases (the same in both modes)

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

## Live hash lock test (second vault)

```bash
bash integration/lock-live.sh        # config/addresses.v2.json, writes integration/last-lock-run-v2.md
```

Needs the same owner keystore as the live run, and at least 0.00001 tUSD8 in the owner's balance in the vault. Sends about 10 small transactions (gas plus 0.000001 tUSD8 that is put back). It locks the owner with a fresh code chain, sends four attacks WITHOUT the right code that are mined as Reverted, spends one code correctly, shows a replayed code fail, then disables the lock with the next code. The codes go to a 0600 temp file that is deleted at the end and are never printed. Rehearsed on a local anvil with the real contracts (12 PASS); the testnet run is the owner's.
