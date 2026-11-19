# Agent runner

Buys one resource from a merchant on behalf of the owner. Part of Parapet. Spec: `docs/INTERFACES.md` 8.2 and 1.2.

Flow of one run: `fetch_invoice`, `decide`, `payee_check`, `preview`, `send`, `wait`, `redeem`.

## What protects the money

**The contract.** The vault only pays an allowlisted payee that is registered under the matching name hash, inside the owner's caps and daily budget, once per idempotency key. Nothing in this folder is a security boundary.

- `src/guard.js` is an injection **filter only**. It flags memo text that looks like an attempt to steer the agent. A careful attacker can get past any filter.
- `src/llm.js` asks a language model for one word, `pay` or `refuse`. The model never picks the payee, the amount or the token. The runner builds the payment from the invoice.
- In red team mode (`hostile: true`) the run keeps going after the guard, the payee check and the preview say stop, so that the vault's refusal is what you see on chain.

## Language model key

Only the environment variable `GROQ_API_KEY` is read. It is never logged, never written to a run record, and never put in an error message. Optional: `GROQ_MODEL` (default `llama-3.3-70b-versatile`, a guess that has not been run live).

Without a key, or if the call fails, the run uses a fixed rule (pay a clean invoice within the per-purchase limit) and the `decide` step says so.

## Not tested

The real Groq call has never run: the build sandbox has no route to it. It is tested with a fake `fetch` for the request shape, the answer parsing and the fallback. Run one live run with a key before relying on the model step.
