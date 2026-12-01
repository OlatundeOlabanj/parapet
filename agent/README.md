# Agent runner

Buys one resource from a merchant on behalf of the owner. Part of Parapet. Spec: `docs/INTERFACES.md` 8.2 and 1.2.

Flow of one run: `fetch_invoice`, `decide`, `payee_check`, `preview`, `send`, `wait`, `redeem`.

## What protects the money

**The contract.** The vault only pays an allowlisted payee that is registered under the matching name hash, inside the owner's caps and daily budget, once per idempotency key. Nothing in this folder is a security boundary.

- `src/guard.js` is an injection **filter only**. It flags memo text that looks like an attempt to steer the agent. A careful attacker can get past any filter.
- `src/llm.js` asks a language model for one word, `pay` or `refuse`. The model never picks the payee, the amount or the token. The runner builds the payment from the invoice.
- In red team mode (`hostile: true`) the run keeps going after the guard, the payee check and the preview say stop, so that the vault's refusal is what you see on chain.

## Language model key

Only the environment variable `GROQ_API_KEY` is read. It is never logged, never written to a run record, and never put in an error message. Optional: `GROQ_MODEL` (default `openai/gpt-oss-120b`). One live check: `cd agent && node live-check.mjs` (prints decisions, never the key).

Without a key, or if the call fails, the run uses a fixed rule (pay a clean invoice within the per-purchase limit) and the `decide` step says so.

## Not tested

The real Groq call has not run from the build sandbox (no network route). Run `node live-check.mjs` once with a key and record the result in docs/DEPLOYMENTS.md.

## Gasless mode (T2.18)

`POST /api/agent/runs` accepts `"gasless": true`, or set `AGENT_GASLESS=1` on the engine for every run. The agent then signs an EIP-712 payment intent and the engine's relayer sends it and pays the gas, so the agent wallet needs no tQDAY. It needs `RELAYER_KEY` to be set (the mock stack always has one). Without a relayer the run is refused with `gasless_unavailable`. A payment the vault would block is stopped at the relayer's dry run and the run ends `blocked_preview`, with no gas spent.
