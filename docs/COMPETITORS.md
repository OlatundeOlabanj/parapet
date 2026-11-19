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
