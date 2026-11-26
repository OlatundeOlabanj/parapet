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

