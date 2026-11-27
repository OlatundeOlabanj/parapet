# Finals playbook (live demo, questions, payout)

Internal. Remove this file before the repository is made public (see INTERFACES.md 1.14).

## What the organisers confirmed (Discord #dev-support, screenshot saved 23 Nov 2026)

- Judging runs 12 to 14 December. Winners are announced **15 December, 14:00 HKT (06:00 UTC, 07:00 Lagos)**.
- Prizes are paid in **USDT**: 1st 800, 2nd 500, 3rd 200.
- **No third-party KYC.** Before payout winners complete and sign a standard Prize Claim and Release Form that confirms the **wallet address**, the **team prize split** (if any) and **basic eligibility**.
- **Nigeria: participants based in Nigeria are fully eligible** to take part and receive USDT prizes.
- **The finals demo is live, not pre-recorded.** Judges ask live questions and may ask to see specific parts of the project in real time.
- Their tip: join from the most reliable network you can, have the app already deployed and open in a tab, and keep a teammate ready to share their screen as a backup presenter.

Keep the screenshot with its date and the message link. It is the written answer we wanted before relying on any prize. The prize is still only paid after judging and the form, so do not spend it before it arrives.

Still unknown (ask only in private): which USDT network and wallet type the form wants, and whether a solo entry needs a second person present. Neither blocks anything now.

## Seven days before (8 December)

1. Hosted demo is live on a public address (T3.15) and loads in under 3 seconds on mobile data.
2. Contracts deployed, verified on the explorer, addresses in `config/addresses.json`. The proof page shows real receipts.
3. The demo preflight (T2.25) prints all green on the machine you will present from.
4. Vault funded for **three takes** (1.00 tUSD8 allows two a day, see `docs/DEMO_SCRIPT.md`). Faucet claimed each day.
5. A **backup presenter** is named, has the link, and has done one screen share with you.
6. First full rehearsal, timed, recorded for yourself.

## Two days before (13 December)

1. Second rehearsal with the backup presenter listening for questions.
2. Run the red team once on the live chain and keep the page open in a tab (it is the fallback).
3. Charge laptop and phone. Test the video call app, camera, microphone and screen share. Decide the network: wired or the best Wi-Fi, with a phone hotspot on a different carrier ready.
4. Update the browser, close everything else, a clean browser profile, notifications off, zoom 100 percent.
5. Sleep. The call is at 07:00 in Lagos.

## On the day (15 December)

| Time (Lagos) | What |
|---|---|
| 05:30 | Wake, power and network check, run the preflight, open the tab set below |
| 06:15 | Join the call early, test sound and screen share |
| 06:45 | Last look at the proof page and the explorer link, then stop touching anything |
| 07:00 | Present |

**Tabs, in this order:** 1 the hosted app in live mode, 2 the Red team page with last results, 3 the proof page, 4 the explorer on the vault address, 5 the explorer on one blocked transaction (link saved), 6 the GitHub repo and README, 7 `docs/ARCHITECTURE.md` diagrams. Bookmark them in a folder called Finals.

## Run of show (about 4 minutes; cut to 3 by dropping the hash lock)

Say only what is on the screen. The words are suggestions. Items marked (if built) are skipped, and called roadmap in one sentence, if they are not merged and tested by 10 December.

| Time | Screen | What to say |
|---|---|---|
| 0:00 | Home | "Software and AI agents can pay. The risk is paying the wrong account or too much. Parapet checks who you are paying before the money moves, then caps how much." |
| 0:25 | Home, run the task | "The agent holds no money. A normal payment within its rules goes through. Here is the receipt." |
| 0:55 | Payee check | "The name is checked against a registry and the address against my own list. This name has a look-alike address. Parapet says no before anything is sent." |
| 1:30 | Red team page, run all | "These are five real attacks on the real chain. Each one is refused by the contract and leaves an event." |
| 2:10 | Explorer, one blocked transaction | "A mined transaction is not a payment. This one is a recorded refusal with its reason." |
| 2:40 | Queue | "Large payments wait for me. (if built) With the hash lock on, an attacker who steals only my signature key still cannot approve a large one." |
| 3:15 | Proof page | "Anyone can check this without a wallet. Receipts, reasons and links come straight from the chain." |
| 3:40 | Close | "Test network, test tokens, not audited. What is built, what is only planned, is written plainly in the README." |

## If a judge asks to see something

| They ask | Open |
|---|---|
| The contract | Tab 4, Contract tab, verified source. Read `pay()` and the twelve checks (`docs/diagrams/12-flow-twelve-checks.png`) |
| A blocked attack | Tab 5 then the Red team page, run one attack live |
| A real payment | Receipts screen, click the explorer link |
| How exactly once works | `docs/diagrams/10-state-payment.png`, then `engine/STATE_MACHINE.md` |
| The tests | A terminal in the repo: `cd contracts && forge test`, then `cd ../engine && npm test` (have both already run once so the output is warm) |
| The architecture | `docs/ARCHITECTURE.md` containers and data flow diagrams |
| The code | Repo on GitHub, `contracts/src/AllowanceVault.sol` |
| What is not done | README "Not built or not tested" |

## Questions to expect, and honest answers

1. **How is this different from an allowlist?** An allowlist stops a stranger's address. It does not show that the name on an invoice belongs to the address on it. The registry check adds the name and both must agree.
2. **Anyone can register a name. What does the registry prove?** Not who a name belongs to in real life. It stops a changed address for a name you already trust, and the owner's allowlist is the real decision.
3. **What if the agent key is stolen?** It holds no tUSD8. It can spend up to the daily budget (up to twice across UTC midnight) to approved payees until I revoke it.
4. **What if your owner key is stolen?** Today an attacker could do what the owner can. The hash lock protects large approvals if only the signature key is stolen. It does not protect small payments. (if the hash lock is not built: say it is next.)
5. **Is it post-quantum?** No, and we do not claim it. The hash lock uses `keccak256` codes, which Shor's algorithm does not break, but the keys are ordinary. QDay's own ML-DSA accounts come later.
6. **Why does a blocked payment succeed as a transaction?** On purpose. A revert leaves nothing to read. The event is the evidence, and the attacker pays the gas.
7. **What if the RPC goes down mid payment?** Same signed bytes, same nonce, look up the key on chain before sending, and the contract blocks a second use of a key.
8. **How long until a payment is final?** The chain's finalized tag trails by about 95 minutes (we measured it). We show Seen, Confirmed and Finalized and never call a payment final earlier. (if T2.24 is not built: the engine treats 2 blocks as final today, say so.)
9. **Why not x402, ERC-4337 or ERC-8004?** MEASURED 26 Nov: code exists at the canonical EntryPoint v0.7 address and at the ERC-8004 registry 0xF45E7f39Caba1d2055f613970575a7e7069636Be, so do NOT say "not live". Say: we did not integrate them in this build, they were not there when we started, and the payee registry we built is ours and says so. Background: another team (Clerk) uses an ERC-8004 registry at 0xF45E7f39Caba1d2055f613970575a7e7069636Be and a Kernel v3.1 account on EntryPoint v0.7 on chain 44005, so "not live" may be wrong. Only say what we measured, with the date. Original answer, from 18 Nov: not live on the testnet when we measured. The canonical ERC-8004 registry address has no code. We built our own registry with the same idea and say so.
10. **Who audited it?** Nobody external. Foundry tests, fuzz and invariants, Slither, a self audit with its findings, all listed in `docs/SECURITY.md`.
11. **What did you write and what did AI write?** Say it plainly: the project was built with AI coding assistants under my direction, the specification and decisions are in the repo, and every pull request lists what was tested. (Owner decides the exact words.)
12. **What is tUSD8 and can it block you?** A Circle style stablecoin clone on the testnet. If it blacklists a payee the payment reverts as a whole and the engine reports it as failed. (Confirmed 25 Nov: tUSD8 is a legacy proxy, so the organisers could change it. Whether it can blacklist is not yet checked.)
13. **Does it scale, what is the gas?** One storage write per payment; `pay` is about 211k gas on a local chain, to be remeasured on 44005. At 1 gwei it is a fraction of a tQDAY.
14. **Business model and next steps?** Owner decides. Suggested honest frame: a checked payee layer that wallets, payroll tools and agent frameworks can call, starting with the SDK and MCP server.
15. **Show me the worst case.** Rules page: "If this agent key is stolen, the most it can move today is X, only to approved payees."

## Never say

"Quantum proof", "post-quantum secure", "audited", "production ready", "unhackable", "zero risk", "ERC-4337 / x402 / ERC-8004 supported", "live on mainnet", or any number you did not run. If you do not know, say "I do not know, it is not in the repo, I would test it."

## If something goes wrong

| Problem | Do |
|---|---|
| RPC slow or down | Say so in one sentence. Use the Red team results tab from the earlier run, which is labelled with its time, and the explorer links |
| Wallet will not connect | Use the mock mode, labelled Demo data, and say it is the simulated vault |
| Network drops | Backup presenter shares their screen; you speak |
| A judge asks something you cannot answer | Answer the part you know, say what you would test, offer the repo path |
| Time runs out | Skip to the Red team page and the proof page, then the close |

## After the call

1. Keep the explorer and proof pages untouched until winners are announced.
2. Have ready for the Prize Claim and Release Form: your USDT wallet address and network (ask which), your full name, and the solo or team split.
3. Do not spend a prize before it is received.
