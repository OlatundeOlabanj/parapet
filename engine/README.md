# Parapet engine, agent and merchant

Node 22, no framework. Three folders share one install: `engine/` (this one), `../agent/`, `../merchant/`.
Interfaces and shapes: `../docs/INTERFACES.md`. HTTP endpoints: `API.md`. Agent details: `../agent/README.md`.

## Try it with no chain (mock mode)

```
npm ci
npm start
```

With no deployed addresses or no `AGENT_PRIVATE_KEY`, `npm start` runs a **simulated chain** and says so in the log, in `GET /api/config` (`defaults.backend: "mock"`) and on every red team result (`simulated: true`, `passed: false`). The mock engine hosts a mock merchant on port 8788. Nothing in mock mode touches the Aevum testnet.

```
curl -s localhost:8787/api/health
curl -s -X POST localhost:8787/api/agent/runs -H 'content-type: application/json' \
  -d '{"owner":"0x2222222222222222222222222222222222222222","merchantUrl":"http://127.0.0.1:8788","resource":"price-feed","hostile":false}'
curl -s localhost:8787/api/agent/runs/run-0001
```

## Run it for real on the testnet (owner steps, Fedora 42)

Run these one at a time. Real money rule: testnet only, tiny amounts. The live path has **not** been run by the builder (the build sandbox cannot resolve the RPC host), so the first run is also the first test. Paste back any output that looks wrong.

1. Install tools. `node --version` must print v22 or higher.
   ```
   sudo dnf install -y nodejs npm git
   ```
2. Get the code the way you normally clone this private repo, then:
   ```
   cd parapet/engine
   npm ci
   ```
3. Make your settings file, readable only by you:
   ```
   cp .env.example .env
   chmod 600 .env
   ```
4. Make the agent key. This writes `AGENT_PRIVATE_KEY` into `.env` and prints only the address:
   ```
   npm run keygen
   ```
5. Send that address tQDAY from the faucet (the agent pays gas). Nothing else needs to be sent to it.
6. Check the testnet facts this build could not measure. Both send nothing and need no key:
   ```
   npm run check:live
   npm run probe
   ```
   `npm run probe` takes about 15 seconds. It measures the `finalized` and `safe` tags (do they exist, how far behind, do they move), block time, gas price and fee history, the tUSD8 token and Multicall3, prints a plain text report and writes `probe-report.json`. Paste the text back. It ends with suggested `FINALITY_*` settings. For a longer look at whether the finalized tag moves: `npm run probe -- --samples 10 --interval 30`.
   It reports chain id, block time, gas price, whether the contracts have code, whether the `finalized` tag works and whether log queries are limited to 1,000 blocks. If it prints `"ok": false` anywhere, paste the whole output back.
7. After Account 1 deploys, `config/addresses.json` holds the vault and registry addresses and deploy blocks. If not, put them in `.env` (`VAULT_ADDRESS`, `REGISTRY_ADDRESS`, `VAULT_DEPLOY_BLOCK`, `REGISTRY_DEPLOY_BLOCK`).
8. Register the merchant name. Use a separate wallet for the merchant. Type its key at the prompt (it is not echoed and not saved to history), run, then forget it:
   ```
   read -rs PAYEE_PRIVATE_KEY
   export PAYEE_PRIVATE_KEY
   npm run register-payee
   unset PAYEE_PRIVATE_KEY
   ```
   Then put that wallet's public address in `.env` as `MERCHANT_PAYEE_ADDRESS`. `MERCHANT_NAME` defaults to `Acme Data Ltd`.
9. In the web app, as the owner: deposit a little tUSD8, set up the agent address from step 4 (small daily budget, per-payment cap, approval threshold), and allowlist the merchant address.
10. Start the merchant in one terminal:
    ```
    npm run start:merchant
    ```
11. Start the engine in a second terminal. The log should say `live mode`, not `MOCK MODE`:
    ```
    npm start
    ```
12. Health, from a third terminal. `secondaryRpc` says `not configured` unless you set `RPC_URL_SECONDARY`:
    ```
    curl -s localhost:8787/api/health
    ```
13. One agent run (replace the owner with your wallet address), then read it:
    ```
    curl -s -X POST localhost:8787/api/agent/runs -H 'content-type: application/json' -d '{"owner":"0xYOUR_OWNER_ADDRESS","merchantUrl":"http://localhost:8788","resource":"price-feed","hostile":false}'
    curl -s localhost:8787/api/agent/runs/run-0001
    ```
14. Red team. `expired_key` needs one owner action first: `GET /api/redteam/attacks` shows its `ephemeralAgent` address; authorise it in the web app with an expiry about 60 seconds ahead, wait, then run it.
    ```
    curl -s localhost:8787/api/redteam/attacks
    curl -s -X POST localhost:8787/api/redteam/run -H 'content-type: application/json' -d '{"attack":"overspend","owner":"0xYOUR_OWNER_ADDRESS"}'
    ```
    A result with `"passed": true` has a real transaction hash that the engine re-read from the chain.

## Revocation proof (read only)

Shows from the vault's own events that a turned-off agent key could not pay afterwards. It needs no key and sends nothing.

```
cd engine
node scripts/revocation-proof.mjs 0xAgentAddress          # plain text
node scripts/revocation-proof.mjs 0xAgentAddress --json   # the same data as JSON
curl -s "http://localhost:8787/api/revocation?agent=0xAgentAddress"
```

It reads the vault's `AgentRevoked` event for that agent, then every later `PaymentBlocked` with reason `AgentRevoked` for it, and every later `PaymentExecuted` (and any later approval of a payment it queued). Reads are in chunks of at most 1,000 blocks. It ends with one plain line, for example:

```
Revoked at block 123456, 3 later attempts were blocked, 0 later payments mined.
```

Each transaction comes with an explorer link. If a payment were ever mined after the revocation the line says so and lists it under `laterMined`. An agent that was never revoked gets "No revocation of this agent was found on this vault in blocks A to B." If one agent key was revoked by several owners, the earliest revocation is the one reported, and only that owner's later events count. The script uses the same vault, RPC and explorer settings as the engine (`ADDRESSES_FILE` points it at another addresses file) and exits 2 with a plain message when there is no vault to read. Tested on the mock chain only, not on the live testnet.

## Settings

Everything is an environment variable name, listed with comments in `.env.example`. Real secrets (`AGENT_PRIVATE_KEY`, optional `GROQ_API_KEY`) live only in your `.env` or your shell, never in the repo, logs, state files or API responses. Logs and `/api/health` show RPC hosts only, never URL paths.

- Legacy (type 0) transactions by default (`TX_TYPE=eip1559` to change). Stuck transactions are replaced at the same nonce with a fee at least 12 percent higher.
- Log queries are paged at 1,000 blocks. HTTPS polling only, no WebSocket.
- "final" means the `finalized` block tag reached the transaction, or, if the node does not support it or it is slow, `CONFIRMATIONS` blocks (default 2). The "slow" limit is `FINALITY_FALLBACK_MS` (default 120000 = 120 s). What the testnet's `finalized` tag really means is unconfirmed until `npm run probe` has been run. See `API.md`, section Finality.
- State (unfinished payments, run counter) is kept in `~/.parapet/engine-state.json` (mode 0600). A restart resumes unfinished payments without ever sending a second transaction for the same payment.

## Tests

```
npm test
```

`npm test` first runs `scripts/sync-sdk.mjs`, because the engine installs `../sdk` as a copy and npm does **not** refresh that copy when `sdk/` changes (not even with `npm install --force`). To refresh by hand: `npm run refresh-sdk`. Every failure path of the payment state machine and the test that covers it: `STATE_MACHINE.md`.
