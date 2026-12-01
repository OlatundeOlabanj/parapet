# Competitor watch (owner: controller)

Public repositories found by web search on 19 Nov 2026, read from their README pages only. We do not copy code or ideas verbatim. Claims below are what each README says, not independently tested. Counts and deployment state change daily, so recheck before the demo.

| Entry | What it is | Deployed on 44005 | Tests (README) | Hosted demo | Agent controls | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| [AevumPay](https://github.com/Chichuzxy/aevum-pay) | Metered agent payments, per merchant session cards, x402 style flow, SDK | Yes, addresses and tx hashes listed | 20 Foundry, 5 SDK | Yes (GitHub Pages) | Cap, expiry, merchant and spender binding, revoke, an ERC-4337 session key account, EIP-3009 gasless | Strongest rival so far. Strong honest README with evidence tables |
| [AgentEscrow](https://github.com/catalysdrop/agent-escrow) | Escrow for paying agents, silent client timeout, refund | Yes, v2 after an audit finding | 29 | Yes (Netlify) plus 2 minute video | Escrow rules only, no spend caps | Polished, small scope |
| [PayStream](https://github.com/LBCron/aevum-tusd8-paystream) | Streams, invoice factoring, escrow, payee registry, agent session keys | Addresses not in README | Not shown | No (local, Docker, CLI) | Per payment limit, 24 hour cap, expiry, revoke | Wide scope, no hosted demo |
| [PayShield](https://github.com/charry99/aevum-payshield) | Confirmation of payee plus escrow link | No ("not yet deployed") | Not shown | No | None | Closest to our payee check, not live |
| Others seen | PayLink (payment request links), AutoTasker Hub, SealPay, StablePay, Aevum Invoices (built on the starter kit) | Unknown | Unknown | Unknown | Unknown | Not read yet |

## What this tells us

1. Several teams are already deployed with evidence tables and hosted demos, three days into the window. Being undeployed is now our biggest gap, not our idea.
2. "Agent with a budget" is crowded. AevumPay is close on session keys and adds ERC-4337 and gasless. We must win on the points they do not show: payee lookalike check, approval queue above a threshold, daily budget by UTC day, exactly once delivery under failure, the red team page with real transaction links, and a proof page a judge can use without a wallet.
3. Evidence tables with real transaction hashes are now normal. Ours must be better: one proof page, one command that reproduces it, bytecode match proof, and honest limits.
4. Honest "limits" sections are common and read well. Keep ours specific.

## Our answers to the criteria others may claim

- Smart accounts and scoped session keys: the agent key holds zero tUSD8. It can only call `pay()` on our vault, and the vault enforces every rule. A leaked key moves nothing outside the owner's rules. We do not claim ERC-4337, because no bundler is live on Aevum. A minimal scoped account is a Tier 2 option only.
- Gasless: not in Tier 1. tUSD8 supports EIP-3009, so a gasless pay path is a possible Tier 2 add-on.

## How not to lose (from public judge notes, JetBrains judging table, 2026)

Lead with the problem. Show something working within 90 seconds. One clear flow. Be direct about limits. Remove points of failure in the demo (pre-fill, pre-fund, no slow calls). Do not talk around features that do not exist. Do not add features late. Rehearse out loud and time it.

## 26 Nov 2026 update: the X roundup, and a deep read of Clerk

Source for the list: a Grok search of posts tagging @QDayOfficial from 15 to 26 Nov, plus QDay's own roundup posts. Details are from the posts, not tested by us. Contract addresses were mostly not in the posts.

Entries seen: Float, Leash (two teams), Warrant, ImmuneVault (says ML-DSA-65 seal), Brake (cancelAuthorization, 25 email injection suite), Folio (Invoice Payments), Aevify, Clerk, AgentPay v3 (says Confirmation of Payee), PaySure Agent (says verified payee name), PayGuard, ForgeLattice Pay (ML-DSA-65 checked off chain), AevumPay. Not found in the window: MoneySwitch, Aegis Pay.

Name or address checks stated in their own posts: PaySure Agent, AgentPay v3, Clerk (ERC-8004 identity), Parapet. So the Confirmation of Payee track is NOT empty. We lead on the points below, not on being the only one.

### Clerk (github.com/swiftbotlabs/clerk), the strongest direct rival, read 26 Nov from its README overview, ARCHITECTURE.md and TESTNET-EVAL.md (not its code line by line)

- AP agent: an LLM reads invoices, deterministic checks decide. MIT, 61 commits, 0 stars.
- Payee identity is the vendor's ERC-8004 identity wallet, read on chain with getAgentWallet at stage and again at execute. Registry used: 0xF45E7f39Caba1d2055f613970575a7e7069636Be on 44005 (not the canonical 0x8004A818 address we checked on 18 Nov). Look-alike vendor names are held for a human.
- Payee change hold: PayRunV2 holds a new or changed wallet (default 24 hours, 1 hour to 3 days) until the owner confirms that exact wallet, or the window passes.
- ERC-4337: Kernel v3.1 smart account on EntryPoint v0.7. The clerk key can only call stage, inside a policy contract. The owner approves and executes. This contradicts our note that 4337 is not live on Aevum. VERIFY with eth_getCode before saying either.
- Evidence: 160 invoices in 8 attack families, run on testnet: 247 transactions, 0 wrong payments, every transaction linked. `make judge-rerun` re-reads the chain read only, checks bytecode, prints MATCH or MISMATCH per row. Mutation scripts (14 mutants), fork tests, 57 contract tests plus 21 policy tests, 18 and 7 Python tests.
- Demos: approval page, attack sandbox, 3:01 video. No post-quantum claim. No audit claim.
- Their limits, from their own docs: the hold can lapse after the window, amount tampering inside a real vendor invoice is caught only with a purchase order or amount bands, testnet only, no external audit.

### What this means for us

1. We cannot win on "we have a payee check". We win on what Clerk does not show: name hash match with look-alike and mixed script detection, Payee Shield (address poisoning), a hash lock second factor, an approval window, gasless payBySig, exactly-once delivery under failure, a proof page anyone can open without a wallet, and an owner who needs only an ordinary wallet.
2. We must match their evidence style: a large attack corpus run against the deployed vault, every transaction linked, and a read only `judge-rerun` command. Task: build `integration/judge-rerun.sh` (read only, no keys) and a corpus of at least 100 payee attack cases run on the second vault. Owner: controller.
3. Never repeat the line that ERC-4337 or ERC-8004 is "not live" until checked. Say what we measured and when.
4. Consider an optional ERC-8004 identity read in the payee check, only after the registry address is verified on chain and the claim wording is cleared. Not now.


## 27 Nov 2026: six rival repos read from the zips (Brake, Aevify, Leash, PaySure, ForgeLattice, Clerk)

What each one has that we do not, and what we have that they do not. Private file, remove before the repo goes public.

| Rival | Track | What they show | Their stated limits or gaps | What it means for us |
|---|---|---|---|---|
| Leash (ElTanque81) | Confirmation of Payee, Invoice, AI | PayeeRegistry with 48 h payout-change cooldown (120 s in demo), one payment per (payee, invoice) so a re-sent invoice is rejected, veto window, ERC-8004 link, EN/DE UI, deploy from the browser, live app on Netlify, YouTube video, 29 tests with 3 invariants | Source NOT verified on explorer (says verify fails). Lookalike defence is only "exact match among vendors you allowed". In-memory logs. | Same track, closest idea. We beat them on: verified source, 263 tests, homoglyph and mixed-script detection, hash lock, gasless payBySig, exactly-once engine. We lack: a payout-change hold, a hosted live app, a video, one-payment-per-invoice-reference. |
| Clerk | Confirmation of Payee, Invoice | ERC-8004 identity check, 24 h payee-change hold, 160-invoice attack run on testnet, `make judge-rerun`, hosted approval page | Hold can lapse, testnet only, no audit | judge-rerun built (PR 60). Corpus of 100+ attacks still to do. |
| Brake | Invoice Payments | Pre-signed cancelAuthorization, live app, 3 min video, JUDGE.md, COMPARISON.md, evidence/ JSON folder, 12 honest limits, 131 tests, CodeQL, gitleaks, dev.to article, X post | Needs a signal before payday; cannot claw back; server holds signatures | Different track. Copy its packaging: JUDGE.md, COMPARISON.md, evidence folder, honest limits list. |
| PaySure | Invoice/CoP | Registry re-checked at pay time, exact amount, per-payee daily cap, gasless EIP-3009, static live page that reads the chain, 42 tests, 2:46 video | Source not verified, UTC-day window, relayer mode not built | We cover the same ground with more tests and a verified contract. Per-payee daily cap is a small idea worth a look. |
| Aevify | Checkout gateway | Stripe-style gateway, npm packages, hosted checkout, webhooks, 3% fee, live app | Different problem | Not a CoP rival. |
| ForgeLattice | PQ signing | ML-DSA-65 checked off chain, contract commits to key hash | Chain cannot verify it | Our honest scope sentence on quantum is stronger than their claim. Keep it. |

### Gaps this reading exposed (ranked)
1. Every serious rival has a hosted live app and a YouTube video. We have neither yet. Highest priority after the contracts.
2. Payout-change hold: our registry `transferName` has no delay, and the engine reads PayeeTransferred but does not flag "this name moved to a new address N hours ago". The vault itself is safe against it (it pays only addresses the owner allowed, so a moved name does not move money), but we have not said so loudly, and Leash and Clerk make the hold their headline. Fix without a contract change: engine and web flag `recentlyChanged` using block time of the PayeeTransferred event, and the doc line "a moved name cannot move money because the owner's allowlist is by address".
3. A one-page JUDGE.md and COMPARISON.md (Brake has both).
4. An evidence/ folder with machine-readable results (Brake) plus the large attack corpus (Clerk).
5. One payment per invoice reference regardless of amount (Leash). We have idempotency keys; check whether an invoice-reference guard is worth adding on the second vault.
6. Optional: per-payee daily cap (PaySure); ERC-8004 identity link (Leash, Clerk, Brake).

## Signatory (found 29 Nov 2026, Discord #hackathon-chat; Invoice Payments track)
Repo github.com/a252937166/signatory (1 commit, MIT). BUIDL dorahacks.io/buidl/52124 (page not fetchable by us). Live demo signatory.axiqo.xyz/app.
- What: business payment account whose spending key is ML-DSA-65, verified ON CHAIN (eth-act/ml-dsa-fv verifier, unmodified), via ERC-1271 on tUSD8. One PQ signature approves a Merkle root of bills; each line settles later. Pins to the starter-kit Checkout. ECDSA "brake" key can only stop. "100x amount test": original passes simulation, contract rejects higher charge.
- Claims: 40 contract tests, 6 fork tests, 22 TS tests, 19 recorded txs, gas ~3.71M per ML-DSA check, ~24M for a 96-line run.
- Their stated limits: only spending authority is PQ; verifier is third party; explorer verification not working for them; no audit.
- Where we differ: they prove WHO SIGNED a batch (authority); they do not check WHO IS BEING PAID (no payee registry, no name-to-address match, no per-agent caps/expiry, no hash lock). Different track (Invoice Payments vs Confirmation of Payee).
- Where they beat us: real on-chain post-quantum verification (our ML-DSA check is off chain in the engine) and a polished guided demo. QDay's theme is post-quantum, so this is the sharpest threat.
- Our answer: keep the CoP frame; show that approving a bill does not prove the address is the supplier (payee check closes that gap); consider on-chain ML-DSA verification of PayeeKeys statements using the same verifier (spike, gas permitting).
