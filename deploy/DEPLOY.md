# Deploying the engine and merchant

One image runs everything: `Dockerfile` at the repository root. `GET /api/health` is the health check (the image and both compose files use it). Settings are environment variable **names**, listed in `engine/.env.example` and `deploy/.env.example`. No secret is in the image or the repo.

## Two stacks

| | File | Chain | When |
| --- | --- | --- | --- |
| Mock | `docker-compose.yml` | Simulated. Every result is labelled `simulated`. | Demos, judges, trying the API. Safe to expose. |
| Live | `deploy/docker-compose.live.yml` | The Aevum testnet | After the contracts are deployed and the owner has set up the agent. |

## Try the mock stack on your own machine

```
docker compose up --build
```

In another terminal:

```
curl -s localhost:8787/api/health
curl -s localhost:8787/api/config
```

`/api/config` shows `"backend": "mock"`. Stop with `Ctrl+C`, remove with `docker compose down`.

Fedora 42 needs Docker or Podman first. One option:

```
sudo dnf install -y docker-compose podman-docker
```

`podman compose up --build` works the same way. If you have neither, `bash deploy/dockerless-check.sh` runs the same steps the image runs, without Docker.

## Go live on the testnet (any Linux host with Docker)

Do these one at a time. Testnet only, small amounts only.

1. Get the code onto the host the way you normally clone this private repo.
2. Make the settings file (git-ignored):
   ```
   cp deploy/.env.example deploy/.env
   chmod 600 deploy/.env
   ```
3. Edit `deploy/.env`: the addresses and deploy blocks (or leave them empty if `config/addresses.json` already has them), `MERCHANT_PAYEE_ADDRESS`, and `AGENT_PRIVATE_KEY`.
   To make the agent key on the host without printing it, from `engine/`: `npm ci` then `npm run keygen -- ../deploy/.env`. It appends the key and prints only the address. Fund that address from the faucet.
4. Start:
   ```
   docker compose -f deploy/docker-compose.live.yml up -d --build
   ```
5. Check. `secondaryRpc` says `not configured` unless you set `RPC_URL_SECONDARY`:
   ```
   curl -s localhost:8787/api/health
   curl -s localhost:8787/api/config
   ```
   `/api/config` must show `"backend": "live"`. If it says `mock`, read the start log: it says which setting is missing.
   ```
   docker compose -f deploy/docker-compose.live.yml logs engine
   ```
6. In the web app, set the engine URL to the host, and set `CORS_ORIGINS` in `deploy/.env` to the web app's exact origin, then `docker compose -f deploy/docker-compose.live.yml up -d`.
7. Logs, stop, update:
   ```
   docker compose -f deploy/docker-compose.live.yml logs -f
   docker compose -f deploy/docker-compose.live.yml down
   git pull && docker compose -f deploy/docker-compose.live.yml up -d --build
   ```
   State (unfinished payments, the run counter) is in the `parapet-data` volume. Keep it between updates. If it is lost, the chain is still the source of truth and the engine refuses to reuse an old key (`key_in_use`) rather than guess.

## Free hosts

Free tiers change often. Check the current limits before you rely on one.

**Option A: an always-free virtual machine (for example Oracle Cloud Always Free).** A real VM that stays on and keeps the data volume, so it suits the live stack. Create an Ubuntu VM, then:

```
sudo apt-get update
sudo apt-get install -y docker.io docker-compose-v2 git
sudo usermod -aG docker $USER
```

Log out and in, then follow "Go live" above. Open port 8787 in **both** the VM's firewall and the cloud network rules, or put HTTPS in front with a domain you own:

```
sudo apt-get install -y caddy
sudo caddy reverse-proxy --from api.your-domain.example --to localhost:8787
```

**Option B: a free container web service (for example Render, free web service from a Dockerfile).** Easy, but it sleeps when idle and has no persistent disk, so use it for the **mock** stack only (a public demo for judges).
- New web service from this repository, runtime Docker, Dockerfile path `Dockerfile`, health check path `/api/health`.
- Environment: `MODE=mock`, `MOCK_LLM=1`, `HOST=0.0.0.0`. The host injects `PORT` and the engine uses it.
- Only one port is public. That is fine: the mock merchant is reached by the agent from inside the container.

## Read this before exposing a live engine

The engine API has **no login**. Anyone who can reach `POST /api/payments`, `POST /api/agent/runs` or `POST /api/redteam/run` can make the agent key spend. What limits the damage is the owner's rules in the vault: allowlisted payees only, per-payment cap, daily budget, expiry. Those are enforced by the contract, not by this API. Even so:
- Keep the live engine on a private address or behind your own access control, and expose the **mock** stack publicly.
- `POST /api/chaos` is a global switch. Anyone reaching it can turn the simulated failures on.
- Never put `AGENT_PRIVATE_KEY` in a compose file, an image, an issue or a chat. Use `deploy/.env` on the host (mode 600) or the platform's secret settings.
- Use a testnet key with testnet funds only.
