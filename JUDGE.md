# For judges: Parapet in five minutes

**Parapet checks who you are paying before money moves, then caps how much.** Confirmation of Payee for stablecoin payments on the QDay Aevum testnet (chain 44005). An agent or a person can only pay a name that is registered to the exact address, to an address the owner allowed, within a daily budget, a per payment cap and an approval limit. The rules live in a vault contract, not in the agent.

**Who it is for:** teams that let software spend money, such as a finance team paying invoices or a team running AI agents that buy services. They set the rules, the contract enforces them, and a refused payment inside `pay()` is recorded on chain with its reason; some refusals (unknown agent, failed hash lock code, approval-time blocks) revert instead and leave no reason (B2B control layer, not a bank or a new payment rail). No customers or pilots yet.

Test network and test tokens only. Nothing here has had an external audit.

[Demo video](https://youtu.be/C9f19IVLNcE): the app on demo data, then real chain records and the keyless re-read. [Live run video](https://youtu.be/K2ZANqIm7fA): three cases run on chain 44005 with real transactions, all pass (the C08 approval is signed by the test script; password entry cut, waits sped up and marked). [Earlier app walkthrough](https://youtu.be/GP7C5YiJBz0) (demo data).

## Check it yourself, in this order

| # | Do this | What you should see | Time |
|---|---|---|---|
| 1 | Open the **proof page** (`web/proof.html`, hosted at https://parapet-payee-check.netlify.app/proof.html?mode=live) | Real vault receipts and blocked attempts read straight from chain 44005, each with an explorer link. No wallet needed. | 1 min |
| 2 | `bash integration/judge-rerun.sh` (Node 22, no key, sends nothing) | `RESULT: MATCH 13 of 13 rows, 60 transactions read`. It re-reads every transaction of our live run on the current vault (hash lock, `integration/last-live-run-v2.md`) and checks the vault events against what the report says (for example `PaymentBlocked(ExceedsDailyBudget)`). The committed output for the current vault is `integration/last-judge-rerun-v2.txt` (5 Dec); `integration/last-judge-rerun.txt` is the first vault's (27 Nov). The first vault's run is still checkable with `--file integration/last-live-run.md`. | 1 min |
| 2b | Read `integration/last-lock-run-v2.md` and open its transactions on the explorer | Four attacks with the owner key and no right code are **mined as Reverted** (`HashLockRequired`, `BadHashCode`), a replayed code fails, and the owner's own code works. 12 PASS, 0 FAIL. | 2 min |
| 2c | Read `integration/last-corpus-run-v2.md` (run `94k4o`, 2 Dec 2026) and open any of its transactions on the explorer | 187 hostile attempts in 15 categories, 10 or more each, all mined and all classified as expected; no tUSD8 lost; gas about 0.0124 tQDAY. `bash integration/corpus-rerun.sh` re-reads all 245 transactions from the chain with no key and ends `RESULT: MATCH`. The attacks were written and run by us on a test network, not by an outside party. | 3 min |
| 3 | `bash contracts/script/verify-bytecode.sh` | The deployed vault and registry bytecode match a clean build of this repository. The vault (`0xa7e10A06D1a333BA7437712833595Fb4aeBfC288`) and `PayeeKeys` are also source verified on the explorer. | 2 min |
| 4 | Open the **owner app** (`web/index.html`) and the guided tour (`web/tour.html`) | Plain words, no jargon: why a payment was blocked, what the owner can do. The Rules, Queue and Shield screens. Mock data is labelled "Demo data". | 3 min |
| 5 | Run the tests: `bash contracts/install-deps.sh` (pins OpenZeppelin and forge-std; Foundry 1.9 or newer), then `cd contracts && forge test`, `cd engine && npm ci && npm test` (Node 22 or newer), `cd sdk && npm ci && npm test`, `cd web/tests && npm ci && npm test` | Counts are in `README.md`. The contract count depends on the Foundry version: 318 passing on Foundry 1.9.0, 320 on 1.7.1. The contract suite includes fuzz and invariant tests. | 3 min |

## What is different about it

- **It blocks on chain.** The vault asks the registry at the moment of payment. A name that is close but not equal ("Acme Data Limited", a Cyrillic "А" for "A") is not the registered name, so it does not pay, and the app says why in plain words.
- **Payee Shield** flags lookalike addresses (same first and last digits), zero-value "poison" transfers and unknown addresses before an owner allows them.
- **Hash lock** (deployed on the current vault, tested live): while it is on, every withdrawal, adding or loosening an agent, allowing a payee and any approval at or above the threshold need a one-time code from a hash chain, so someone holding only the owner's wallet key cannot do them, until a code is revealed on the network (limit 5 below). The last code is reserved for renewing, and the lock never switches itself off. It had two independent AI reviews (no high or medium finding left); it has not had a human audit.
- **Post-quantum payee identity** (`PayeeKeys` deployed on the testnet with a 120 second change delay for demos, 48 hours is the production default; signatures are checked off chain by our engine): a payee can sign "this name pays to this address" with ML-DSA-65 and commit the key hash on chain. Our engine checks the signature off chain. See `docs/PQ_PAYEE_IDENTITY.md`.
- **Exactly once per idempotency key** (the same key never pays twice; a caller who sends a new key for the same invoice can pay it again, so the caller must reuse the key). Idempotency keys, one nonce manager and restart recovery in the engine, tested with injected failures.
- **Gasless approval path** (`payBySig`) and a 24 hour approval window with the allowlist and the registry re-checked at approval time.

## Honest limits (all of them are in the README too)

1. Testnet and test tokens only. No external audit. Slither was run (22 findings, none judged by us a real vulnerability, `contracts/SLITHER.md`); a static analyser is not an audit.
2. The chain has no post-quantum signature verifier today (QDay plans native ML-DSA-65 accounts for Q2 2027). Parapet does **not** make the chain, the vault or the owner's keys quantum safe. The hash lock and the payee statements are narrower, stated protections. Their scope is written in `docs/SECURITY.md` and `docs/PQ_PAYEE_IDENTITY.md`.
3. The vault pays only addresses the owner allowed, and checks the name hash with the registry. If the owner allows a wrong address, the vault cannot know.
4. The registry is first come, first served. We do not verify real-world identity of a name, and names cannot be deleted, so anyone can register a name first. The owner's allowlist does the real protection; what the registry adds is binding the exact name on an invoice to one address, so a lookalike name or a changed address does not match. Parapet is a check against a list, not a legal identity check, and claims no regulatory compliance.
5. Approvals below the hash lock threshold are not gated, and agents keep paying under the rules the owner set before the lock. A code seen on the network before it is mined can be used once by whoever sees it first. The code is not bound to the amount or call, so an attacker who holds the owner key and watches the network can spend a pending code on a withdrawal of their own choosing before the owner's transaction lands. The lock protects against a key-only attacker who cannot see the codes, not against one who can read the mempool.
6. A stolen owner key can do everything the owner can, except what the hash lock gates. Someone with only the key could also put their own lock, built on a code chain the owner does not know, on an owner who has none. Withdrawals then need codes the owner cannot produce, so the balance is frozen until the vault is replaced (a denial of service, not a theft; the funds cannot be moved by the attacker). Owners who want the lock should set it themselves first. There is no recovery path in this version.
7. The relayer for gasless payments is simulated in the app. Live mode hides it.
8. The token the vault pays in, tUSD8, is run by QDay and is an admin-upgradeable proxy (admin `0x6032e6e660d5c05846b7f305f8a186fa59c6fb88`, implementation `0xd6be708f41b07b2f4a7b48889b8e16626e317597`, read from chain on 29 Nov 2026). Whoever holds that admin key can change the token's code. The vault trusts the token it was deployed with.

## Post-quantum, plainly
The site has a page for it (`quantum.html`): the chain has no post-quantum verifier today; Parapet does not make the chain, vault or keys quantum safe; payees can publish an ML-DSA-65 identity statement that our engine checks off chain, shown as one word after a Match. For one demo payee an ML-DSA-65 identity statement was also verified ON CHAIN (30 Nov 2026) by a third party verifier contract and recorded in our `PayeeKeyAttestor`, tx `0x54a7278d99f31dbeb27ddb7cc0f184d8179bbb8aa368e443661456cc16055d8e`, about 3.9M gas, once per payee, not on the payment path. The chain itself still uses ECDSA, the verifier is third party code we did not audit, and the demo window ends 31 Dec 2026 (renewed 4 Dec, tx `0x07ab722802e380d6593fd9a6433ebe246d2cf3d1d12a12d2b4c6f592b3bcd370`).

## Business model and path to mainnet (a plan, not built or validated)
No users and no revenue today. Intended: open source contracts, with a possible paid hosted service (engine, notifications, receipt exports) for businesses that pay suppliers in stablecoins or run spending agents. Before mainnet: a human audit, a rule for who may register a name, real wallet testing. Details in the README.

## Third party code
OpenZeppelin Contracts v5.1.0 and forge-std (pinned in `contracts/install-deps.sh`), ethers, and noble post-quantum for ML-DSA in the SDK. The on chain ML-DSA verifier is eth-act/ml-dsa-fv (Apache-2.0, `contracts/test/fixtures/pq/LICENSE-ml-dsa-fv`), at an address deployed by another entry, Signatory. We did not write or audit it.

## Where things are
`contracts/` vault, registry, tests · `engine/` payment engine and HTTP API · `sdk/` JavaScript SDK · `agent/` and `merchant/` demo parties · `web/` owner app, proof page, tour · `integration/` live run and judge re-run · `docs/` interfaces, security, deployments, demo script · `docs/COMPARISON.md` how it differs from similar entries.

The owner app with a real wallet (video: https://youtu.be/AGpxEWK0Z4M): `docs/LIVE_OWNER_RUN.md` (7 Dec 2026, three transactions with explorer hashes: approve, deposit, setAgent).

**The hosted owner app is read only for the agent.** The agent run, the red team page and the name check need the engine, which is not hosted. To see them, run the one minute demo in the README (`python3 -m http.server 8000 --directory web`, mock data, nothing sent to a chain) or start the engine as described in the README section "Start the engine". The real wallet session on the live chain is in `docs/LIVE_OWNER_RUN.md`.

## Known security limits (found by the authors and in two AI reviews, which were fresh Claude sessions, not human auditors; none fixed in the deployed contracts this close to the deadline)

| Limit | What it means | Mitigation today |
|---|---|---|
| Hash-lock code is a bearer token | Someone holding the owner key who can see the network can copy a code from a pending transaction and use it first | **Fixed in source, not deployed:** branch [`feat/commit-reveal`](https://github.com/OlatundeOlabanj/parapet/tree/feat/commit-reveal) (kept off `main` so `main` matches the deployed vault) makes every code use commit then reveal, bound to one exact action (7 new tests replay the attack and show it fails; see `docs/COMMIT_REVEAL.md`). The deployed vault still has the limit: use it only against key theft, not against an attacker watching the mempool |
| Demo `PayeeKeys` change delay is 120 s | A payee wallet thief could change the payee key in two minutes on the testnet; the production default is 48 hours | Demo value only, stated above |
| Registry is first come, first served | Anyone can register a name first; the real payee then cannot | The owner allowlist is the real control |
| Blocked signed payments can be replayed until the deadline | A signed payment refused for budget could run later inside its deadline | Keep deadlines short (the engine default is 120 s) |
| Approval threshold is per payment | Several payments at the threshold can run without approval, up to the daily budget | Set the daily budget as the real ceiling |
| Lost hash-lock codes | The owner cannot withdraw or change rules; there is no recovery | Store codes safely; stated in the README |
